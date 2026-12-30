'use strict';
/*
 * Bilt 카드가 Plaid 로 이어진 뒤, 카드 거래로 이번 주기 상태를 스스로 센다(지안 12-30, 재윤 규칙).
 * 규칙 파일(금액 있음)은 재윤 것이고 경로는 server/.data/bilt-config.json 의 ruleFile 에만 — 저장소·로그·화면에 금액을 옮기지 않는다.
 * 결과는 상태 값만 server/.data/bilt-auto.json 에 쓴다(금액 없음). bilt-status.json(재윤 확인)은 여기서 절대 쓰지 않는다.
 * 한 주기 동안은 화면이 재윤 값을 기준으로 하고, 두 값이 다르면 '다시 확인 필요'(bilt.js judge).
 */
const fs = require('node:fs');
const path = require('node:path');

const pad = n => String(n).padStart(2, '0');
const ymd = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };

// 오늘이 든 주기: startDay(예: 7)부터 다음 달 endDay(예: 6)까지, 양 끝 포함
// 은행 쉬는 날: 주말 + 연방 공휴일(일요일이면 월요일 대체). 날짜를 박지 않고 규칙으로 센다
const dow = s => new Date(`${s}T00:00:00Z`).getUTCDay();
function bankHoliday(s) {
  const [y, m, d] = s.split('-').map(Number), w = dow(s), nth = Math.ceil(d / 7), last = d + 7 > new Date(Date.UTC(y, m, 0)).getUTCDate();
  const fixed = [[1, 1], [6, 19], [7, 4], [11, 11], [12, 25]];
  if (fixed.some(([fm, fd]) => fm === m && (fd === d || (fd + 1 === d && w === 1)))) return true; // 그날 또는 일요일 대체 월요일
  if (w === 1 && ((m === 1 && nth === 3) || (m === 2 && nth === 3) || (m === 5 && last) || (m === 9 && nth === 1) || (m === 10 && nth === 2))) return true;
  return w === 4 && m === 11 && nth === 4;
}
const businessDay = s => dow(s) !== 0 && dow(s) !== 6 && !bankHoliday(s);
const addMonth = (s, k = 1) => { const [y, m, d] = s.split('-').map(Number); return ymd(y, m + k, d); };

// 집 대출 다음 예정(지안 12-30): 지난번 날짜들의 가장 이른 날(예: 매달 1일쯤)에서 그달이 쉬는 날이면 다음 영업일까지 범위
function nextHousing(seen, after) {
  const ds = [...new Set(seen)].filter(Boolean).sort();
  if (!ds.length) return null;
  const day = Math.min(...ds.map(x => Number(x.slice(8, 10))));
  let [y, m] = ds[ds.length - 1].split('-').map(Number);
  let from = ymd(y, m + 1, day);
  while (after && from <= after) { [y, m] = from.split('-').map(Number); from = ymd(y, m + 1, day); }
  let to = from;
  for (let k = 0; k < 7 && !businessDay(to); k++) to = addDaysUTC(to, 1);
  return { from, to };
}

// 카드값 다음 예정: 지난번 한 번 + 한 달. Plaid 날짜가 하루쯤 늦어 하루 앞까지 범위('쯤')
const nextCardPay = last => (last ? { from: addDaysUTC(addMonth(last), -1), to: addMonth(last) } : null);

// 집 대출 포인트 계단(재윤 규칙 tiers). 모양: [{ pct, multiplier }] 또는 { minPoints, steps: [{ pct, multiplier }] }
// (pct 대신 percent·at, multiplier 대신 x·mult 도 읽음). 틀리면 null — 계산을 멈추지 않고 칸만 숨긴다
function tierList(x) {
  const list = Array.isArray(x) ? x : Array.isArray(x?.steps) ? x.steps : Array.isArray(x?.items) ? x.items : null;
  if (!list || !list.length) return null;
  const steps = list.map(v => ({ pct: Number(v?.pct ?? v?.percent ?? v?.at), multiplier: Number(v?.multiplier ?? v?.x ?? v?.mult) }));
  if (steps.some(v => !(v.pct > 0) || !(v.multiplier > 0))) return null;
  const minPoints = Number(Array.isArray(x) ? NaN : x.minPoints ?? x.belowMinPoints ?? x.floorPoints);
  return { steps: steps.sort((a, b) => a.pct - b.pct), minPoints: minPoints >= 0 ? minPoints : null };
}

function cycleOf(rule, today) {
  const [y, m, d] = today.split('-').map(Number);
  const s = Number(rule.cycle.startDay), e = Number(rule.cycle.endDay);
  return d >= s ? { start: ymd(y, m, s), end: ymd(y, m + 1, e) } : { start: ymd(y, m - 1, s), end: ymd(y, m, e) };
}

const has = (t, list) => (list || []).some(w => `${t.name} ${t.merchant}`.toUpperCase().includes(String(w).toUpperCase()));
const NOT_ELIGIBLE = /VENMO|CASH APP|ZELLE|CASH ADVANCE|BALANCE TRANSFER|COINBASE|CRYPTO|LOTTERY|CASINO|IRS |TAX PAYMENT|GIFT ?CARD|PREPAID/i;
const NEEDS_REVIEW = /PAYPAL/i; // 일반 물건값일 수도 있어 애매 — 답이 갈리면 unknown

/*
 * rule: 재윤 규칙, txs: 이 카드 계좌 거래(앱 모양), today, conn: 'ok' | 'broken' | 'stale'
 * 돌려주는 것(금액 없음): { cycleStart, cycleEnd, checkedAt, living, housing, conn, housingEver }
 */
const r2 = x => Math.round(x * 100) / 100;
const up = x => (x > 0 ? Math.ceil(Math.round(x * 1000) / 10) / 100 : 0); // 모자란 돈은 센트에서 올림
// 매달 가게 목록 읽기: ['가게'] · [{ name, alsoMatch }] · { items: [{ name, alsoMatch }] }(재윤 12-30 형식). 없으면 [].
// 있는데 모양이 틀리면 RuleShapeError — 조용히 틀린 계산을 하지 않고 '다시 확인 필요'로
class RuleShapeError extends Error {}
function monthlyList(x) {
  if (x == null) return [];
  const list = Array.isArray(x) ? x : x && typeof x === 'object' && Array.isArray(x.items) ? x.items : null;
  if (!list) throw new RuleShapeError('monthlyMerchants');
  return list.map(v => {
    const name = String(typeof v === 'string' ? v : v?.name || '').trim();
    if (!name) throw new RuleShapeError('monthlyMerchants.name');
    const also = typeof v === 'object' && v ? [].concat(v.alsoMatch || []).map(a => String(a).trim()).filter(Boolean) : [];
    return { name, match: [name, ...also] };
  });
}
const RANK = { short: 0, unknown: 0, tight: 1, ok: 2 };
const worse = (a, b) => (RANK[a] <= RANK[b] ? a : b);

/*
 * 집 대출 줄 알아보기(지안 12-30: 이름만 보지 않는다 — Bilt 가 "Bilt Rewards" 같은 이름으로도 보냄).
 * + 줄이 ① 규칙의 집 대출 이름이거나 ② 분류가 RENT(예: RENT_AND_UTILITIES_RENT)이거나 ③ 전후 하루 안에 같은 크기의 음수 짝이 있으면 집 대출.
 * 그 음수 짝은 상계 줄이라 거른다. 짝 없는 음수 집 대출 줄은 수상한 것 — unknown 으로.
 */
function housingLines(txs, kinds) {
  const posted = txs.filter(t => !t.pending);
  const near = (a, b) => Math.abs(Date.parse(a.date) - Date.parse(b.date)) <= 864e5 && Math.abs(a.amount + b.amount) < 0.005;
  const rentCat = t => /_RENT$/i.test(t.category || ''); // RENT_AND_UTILITIES_RENT 만 — RENT_AND_UTILITIES_TELEPHONE(휴대폰) 같은 것은 아님
  const negHousingName = t => t.amount < 0 && (has(t, kinds.housing?.nameContains) || has(t, kinds.housingOffset?.nameContains) || /HOUSING/i.test(t.name || ''));
  const charge = new Set(), offset = new Set();
  for (const t of posted.filter(x => x.amount > 0)) {
    const pair = posted.find(n => n.amount < 0 && !offset.has(n.id) && near(t, n) && (negHousingName(n) || has(t, kinds.housing?.nameContains) || rentCat(t)));
    if (has(t, kinds.housing?.nameContains) || rentCat(t) || pair) { charge.add(t.id); if (pair) offset.add(pair.id); }
  }
  const orphan = new Set(posted.filter(t => negHousingName(t) && !offset.has(t.id)).map(t => t.id));
  return { charge, offset, orphan };
}

/*
 * rule: 재윤 규칙, txs: 이 카드 계좌 거래(앱 모양), today, conn: 'ok' | 'broken' | 'stale'
 * 돌려주는 것(금액 없음): { cycleStart, cycleEnd, checkedAt, living, housing, conn, housingEver, edge }
 *   edge: 주기 첫날에 찍힌 줄(Plaid 처리일이 하루 늦어 지난 주기 것일 수 있음) 때문에 답이 갈림 → 조심스러운 쪽을 보이고 표시
 */
function compute(rule, txs, today, conn = 'ok', at = new Date(), opts = {}) {
  const { start, end } = cycleOf(rule, today);
  const out = { cycleStart: start, cycleEnd: end, checkedAt: `${today}T${pad(at.getHours())}:${pad(at.getMinutes())}`, conn };
  const kinds = Object.fromEntries((rule.classifyInThisOrder || []).map(k => [k.kind, k]));
  const H = housingLines(txs, kinds);
  out.housingEver = H.charge.size > 0;
  if (conn !== 'ok') return { ...out, living: 'unknown', housing: 'unknown' };

  const th = rule.threshold || {};
  const expected = Number(th.expectedHousing || 0);
  const stableNames = rule.livingStatus?.stableMerchants || [];
  // 매달 나가는 가게(막대의 '매달 나가는 돈'): 재윤 규칙 파일에서 먼저, 없으면 이 PC 설정(server/.data/bilt-view.json) — 코드에 적지 않는다
  // 모양: ['가게', …] 또는 [{ name }] 또는 { items: [{ name }] }(재윤 12-30 형식)
  const monthly = [rule.monthlyMerchants, rule.livingStatus?.stableMerchants, opts.monthlyMerchants].map(monthlyList).find(l => l.length) || [];
  const monthlyOf = t => monthly.find(m => has(t, m.match))?.name || '';
  // 기다리는 환불(재윤 awaitingRefunds, status waiting 만). 재윤 규칙 carryOver: 산 주기와 상관없이 지금 주기 생활비에서 뺀다.
  // autoReceived: 같은 가게 환불이 구매일 뒤에 처리됐으면(어느 주기든, 이번 주기 마감까지) 그만큼 덜 뺀다 — 두 번 빼지 않게
  const awaiting = Array.isArray(rule.awaitingRefunds)
    ? rule.awaitingRefunds.filter(w => !w.status || w.status === 'waiting')
      .map(w => ({ name: String(w.merchant || w.name || ''), amount: Number(w.amount) || 0, from: String(w.purchasedOn || '') }))
      .filter(w => w.name && w.amount > 0)
      .map(w => {
        const got = txs.filter(t => !t.pending && t.amount < 0 && t.date <= end && (!w.from || t.date >= w.from) && has(t, [w.name])).reduce((s, t) => s - t.amount, 0);
        return { ...w, left: Math.max(0, w.amount - got), monthly: Boolean(monthly.find(m => has({ name: w.name, merchant: '' }, m.match) || m.match.some(x => has({ name: x, merchant: '' }, [w.name])))) };
      })
    : null;
  // excluded: 이 계산에서 뺀 줄(주기 첫날 줄을 뺀 계산). 산 줄이 거기 들었으면 그 환불도 이 계산에서는 안 뺀다(두 번 빠지지 않게)
  const tally = (list, excluded = []) => {
    let housing = 0, living = 0, stable = 0, review = 0, odd = false;
    const lines = [], hDates = [];
    const note = (t, kind) => lines.push({ date: t.date, name: t.merchant || t.name, amount: t.amount, kind, m: monthlyOf(t) });
    for (const t of list) {
      if (t.pending) { note(t, 'pending'); continue; }                                 // 처리 전은 생활비에도 집 대출에도 안 센다
      if (H.offset.has(t.id) || has(t, kinds.housingOffset?.nameContains)) { note(t, 'offset'); continue; } // 집 대출 상계 줄 — 환불로 빼지 않는다
      if (H.orphan.has(t.id)) { odd = true; note(t, 'odd'); continue; }                // 짝 없는 음수 집 대출 줄 — 수상함
      if (H.charge.has(t.id)) { housing += t.amount; hDates.push(t.date); note(t, 'housing'); continue; }
      if (has(t, kinds.feeOrInterest?.nameContains)) { note(t, 'fee'); continue; }     // 수수료·이자(면제 credit 포함) 안 셈
      // 카드값 납부 안 셈 — Plaid 에서는 이름이 그냥 "PAYMENT" 로 온다(12-30 실제 거래로 확인)
      if (t.amount < 0 && (has(t, kinds.cardPayment?.nameContains) || /^PAYMENT$/i.test(String(t.name || '').trim()))) { note(t, 'payment'); continue; }
      if (t.amount > 0 && NOT_ELIGIBLE.test(`${t.name} ${t.merchant}`)) { note(t, 'excluded'); continue; }
      if (t.amount > 0 && NEEDS_REVIEW.test(`${t.name} ${t.merchant}`)) { review += t.amount; note(t, 'review'); continue; }
      if (t.amount > 0 && expected > 0 && t.amount >= 0.8 * expected && !has(t, stableNames) && !monthlyOf(t)) odd = true; // 집 대출만큼 큰데 정체 모를 줄
      living += t.amount;                                                              // 나머지 사용(+)과 환불(-)
      if (has(t, stableNames) || monthlyOf(t)) stable += t.amount;
      note(t, t.amount < 0 ? 'refund' : 'living');
    }
    const minH = Number(rule.housingStatus?.minHousingAmount || 0);
    const posted = housing > 0 && housing >= minH;
    const base = posted ? housing : expected;
    const line = posted ? 0.25 * housing : Number(th.expectedLine || 0.25 * expected);
    const skip = w => excluded.some(t => t.amount > 0 && (!w.from || t.date >= w.from) && has(t, [w.name]));
    const counted = awaiting ? awaiting.filter(w => w.left > 0 && !skip(w)) : [];
    const awaitLeft = counted.reduce((s, w) => s + w.left, 0);
    const safe = awaiting ? living - awaitLeft : stable;
    const at = (lv, sf) => (lv < line ? 'short' : sf < line ? 'tight' : 'ok');
    const a = at(living, safe), b = at(living + review, awaiting ? safe + review : stable);
    const living_ = odd || !(line > 0) || a !== b ? 'unknown' : a;
    const need = living_ === 'short' ? up(line - living) : living_ === 'tight' ? up(line - safe) : 0;
    return { living: living_, housing: posted ? 'posted' : 'waiting',
      detail: { living: r2(living), safe: r2(safe), awaitLeft: r2(awaitLeft), awaitingList: Boolean(awaiting), review: r2(review),
        awaitItems: counted.map(w => ({ name: w.name, left: r2(w.left), monthly: w.monthly })),
        awaitMonthly: r2(counted.filter(w => w.monthly).reduce((s, w) => s + w.left, 0)), awaitOther: r2(counted.filter(w => !w.monthly).reduce((s, w) => s + w.left, 0)),
        housing: r2(housing), housingDates: hDates, base: r2(base), line: r2(line), pct: base > 0 ? r2((100 * living) / base) : null, need, lines } };
  };
  const inCycle = txs.filter(x => x.date >= start && x.date <= end);
  const all = tally(inCycle);
  // 주기 첫날 줄이 이 주기 것인지: 재윤이 Bilt 화면으로 적은 이번 주기 생활비(checkCases, 규칙 쓴 날까지)가
  // 그 줄을 넣은 합과 같으면 Bilt 화면도 이 주기로 센 것 — 확인된 것으로 보고 갈림으로 치지 않는다(12-30 실제 자료)
  const seen = (rule.checkCases || []).find(c => String(c.cycle || '').startsWith(start) && Number.isFinite(Number(c.living)));
  const upTo = String(rule.writtenAt || '').slice(0, 10) || today;
  // 재윤이 본 시각 뒤에 그날 찍힌 줄이 있을 수 있어, 그날까지 또는 그 전날까지 중 하나가 맞으면 된다
  const sumIf = keep => tally(inCycle.filter(keep)).detail.living;
  const edgeOk = Boolean(seen) && [x => x.date <= upTo, x => x.date < upTo].some(k => Math.abs(sumIf(k) - Number(seen.living)) < 0.01);
  const noEdge = edgeOk ? all : tally(inCycle.filter(x => x.date !== start), inCycle.filter(x => x.date === start));
  out.living = worse(all.living, noEdge.living);
  out.housing = all.housing === noEdge.housing ? all.housing : 'waiting';
  out.edge = out.living !== all.living || all.housing !== noEdge.housing;
  // 금액 — refresh 가 bilt-detail.json(git 제외)에만 따로 쓴다, bilt-auto.json 에는 안 들어감
  const prevStart = cycleOf(rule, addDaysUTC(start, -1)).start;
  out.detail = { cycleStart: start, cycleEnd: end, ...all.detail, view: splitView(all.detail, txs, monthly, { start, end }, prevStart), tiers: tierList(rule.tiers) };
  // 지난 집 대출이 한 번도 거래로 안 보이면 Plaid 가 이 줄을 안 주는 것 — waiting 이 아니라 unknown
  if (out.housing !== 'posted' && !out.housingEver) out.housing = 'unknown';
  return out;
}

/*
 * 막대 화면(대표 12-30 "막대, 누르면 목록")용 나눔 — 금액이라 bilt-detail.json(git 제외)에만 간다.
 * 매달 나가는 돈: 이번 주기에 찍힌 것(나감) + 지난 주기에 나갔는데 아직 안 찍힌 것(곧 나감, 지난번 날짜+한 달, 금액은 최근 세 주기 중 작은 쪽).
 * 곧 나갈 날이 마감 앞뒤 이틀 안이면 이번 주기에 못 들어올 수 있어 결론 계산에서 빼고 '마감에 걸릴 수 있음'.
 * 결론: 찍힌 돈만으로 넘으면 ok(여유 금액), 곧 나갈 돈까지 더해야 넘으면 afterMonthly, 아니면 more(따로 더 쓸 돈, 센트 올림).
 */
function splitView(d, txs, monthly, cycle, prevStart) {
  const counted = d.lines.filter(l => l.kind === 'living' || l.kind === 'refund');
  const paidM = r2(counted.filter(l => l.m).reduce((s, l) => s + l.amount, 0));
  const other = r2(d.living - paidM);
  const plusMonth = day => { const [y, m, dd] = day.split('-').map(Number); const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return ymd(y, m + 1, Math.min(dd, last)); };
  const days = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
  const upcoming = [];
  for (const { name: m, match } of monthly) {
    if (counted.some(l => l.m === m && l.amount > 0)) continue; // 이번 주기에 이미 찍힘
    const past = txs.filter(t => !t.pending && t.amount > 0 && t.date < cycle.start && t.date >= addDaysUTC(cycle.start, -100) && has(t, match));
    const prev = past.filter(t => t.date >= prevStart);
    if (!prev.length) continue; // 지난 주기에 없던 가게는 어림하지 않는다
    const lastDate = prev.map(t => t.date).sort().at(-1);
    const date = plusMonth(lastDate);
    if (days(date, cycle.end) > 2) continue; // 다음 주기 것
    upcoming.push({ name: m, date, amount: r2(Math.min(...past.map(t => t.amount))), edge: Math.abs(days(date, cycle.end)) <= 2 });
  }
  const upCounted = r2(upcoming.filter(u => !u.edge).reduce((s, u) => s + u.amount, 0));
  const safeM = r2(paidM - d.awaitMonthly), safeO = r2(other - d.awaitOther), safeNow = r2(safeM + safeO);
  const line = d.line;
  const say = safeNow >= line ? 'ok' : safeNow + upCounted >= line ? 'afterMonthly' : 'more';
  return { paidM, other, safeM, safeO, safeNow, upcoming, upCounted, say,
    margin: say === 'ok' ? r2(safeNow - line) : 0, more: say === 'more' ? up(line - safeNow - upCounted) : 0 };
}
function addDaysUTC(day, n) { const t = new Date(Date.parse(day) + n * 864e5); return t.toISOString().slice(0, 10); }

// 이 PC 의 은행 자료에서 Bilt 카드 계좌만 골라 계산하고 bilt-auto.json 에 쓴다. 규칙·카드가 없으면 아무것도 안 함
function refresh(dataDir, store, today) {
  let cfg, rule;
  try { cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'bilt-config.json'), 'utf8')); } catch { return null; } // 설정 없음 = Bilt 안 씀
  const ids = Object.entries(store.accounts || {}).filter(([, a]) => a.type === 'credit' && /bilt|cardless/i.test(`${a.institution} ${a.name}`)).map(([id]) => id);
  if (!ids.length) return null;
  const put = (n, v) => { const f = path.join(dataDir, n); fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); };
  const failed = why => {
    const at = new Date(), c = (() => { try { return cycleOf(rule || { cycle: { startDay: 7, endDay: 6 } }, today); } catch { return { start: '', end: '' }; } })();
    const out = { cycleStart: c.start, cycleEnd: c.end, checkedAt: `${today}T${pad(at.getHours())}:${pad(at.getMinutes())}`, conn: 'ok', living: 'unknown', housing: 'unknown', error: why };
    put('bilt-auto.json', out); put('bilt-detail.json', { cycleStart: c.start, cycleEnd: c.end, checkedAt: out.checkedAt, error: why });
    return out;
  };
  try { rule = JSON.parse(fs.readFileSync(cfg.ruleFile, 'utf8')); if (!rule?.cycle) throw new RuleShapeError('cycle'); } catch { return failed('rule'); }
  const items = (store.items || []).filter(i => ids.some(id => store.accounts[id].itemId === i.itemId));
  const old = !store.syncedAt || Date.parse(today) - Date.parse(store.syncedAt.slice(0, 10)) > 3 * 864e5;
  const conn = items.some(i => i.needsRelink) ? 'broken' : old ? 'stale' : 'ok';
  const all = Object.values(store.tx || {});
  let view = {};
  try { view = JSON.parse(fs.readFileSync(path.join(dataDir, 'bilt-view.json'), 'utf8')); } catch { /* 설정 없음 */ }
  let computed;
  try { computed = compute(rule, all.filter(t => ids.includes(t.accountId)), today, conn, new Date(), { monthlyMerchants: view.monthlyMerchants }); } catch { return failed('rule'); }
  const { detail, ...out } = computed;
  // 카드값: 통장에서 나간 Bilt 카드값(+)과 Bilt 쪽 납부 줄(−, 처리 중 포함) — 최근 45일, 새것부터
  const since = new Date(Date.parse(today) - 45 * 864e5).toISOString().slice(0, 10);
  const housingAmounts = [...housingLines(all.filter(t => ids.includes(t.accountId)), Object.fromEntries((rule.classifyInThisOrder || []).map(k => [k.kind, k]))).charge]
    .map(id => store.tx[id]?.amount).filter(x => x > 0).concat(Number(rule.threshold?.expectedHousing) || []);
  const kinds = Object.fromEntries((rule.classifyInThisOrder || []).map(k => [k.kind, k]));
  const payments = all.filter(t => t.date >= since && (ids.includes(t.accountId)
    ? t.amount < 0 && (has(t, kinds.cardPayment?.nameContains) || /^PAYMENT$/i.test(String(t.name || '').trim()))
    : t.amount > 0 && /\bBILT\b/i.test(t.name || '') && /CREDIT_CARD_PAYMENT/.test(t.category || '')))
    .map(t => ({ date: t.date, amount: Math.abs(t.amount), side: ids.includes(t.accountId) ? 'bilt' : 'bank', pending: Boolean(t.pending), from: ids.includes(t.accountId) ? '' : store.accounts[t.accountId]?.institution || '' }))
    // 통장에서 나간 'BILT CARD' 중 집 대출 줄과 같은 금액은 집 대출(카드값 아님, 지안 12-30)
    .map(p => ({ ...p, housing: p.side === 'bank' && housingAmounts.some(h => Math.abs(h - p.amount) < 0.005) }))
    .sort((a, b) => b.date.localeCompare(a.date))
    // 이 납부가 어느 기간에 쓴 돈인가: 납부일이 든 주기의 바로 앞 주기
    .map(p => { const c = cycleOf(rule, p.date); const f = cycleOf(rule, addDaysUTC(c.start, -1)); return { ...p, forStart: f.start, forEnd: f.end }; });
  // 집 대출이 나간 날들(통장 쪽, 없으면 Bilt 쪽) — 다음 예정일 어림용, 최근 120일
  const since120 = addDaysUTC(today, -120);
  const bankHome = all.filter(t => !ids.includes(t.accountId) && t.date >= since120 && !t.pending && t.amount > 0 && /\bBILT\b/i.test(t.name || '') && housingAmounts.some(h => Math.abs(h - t.amount) < 0.005)).map(t => t.date);
  const biltHome = (detail?.lines || []).filter(l => l.kind === 'housing').map(l => l.date);
  const housingNext = nextHousing(bankHome.length ? bankHome : biltHome, out.housing === 'posted' ? out.cycleEnd : null);
  const lastBank = payments.find(p => p.side === 'bank' && !p.housing && !p.pending);
  const cardNext = nextCardPay(lastBank?.date);
  put('bilt-auto.json', out); // 상태 값만
  put('bilt-detail.json', { cycleStart: out.cycleStart, cycleEnd: out.cycleEnd, checkedAt: out.checkedAt, ...(detail || {}), payments, housingNext, cardNext }); // 금액 — 대표 댁 화면 전용
  return out;
}

// 재윤 규칙 파일·화면 설정·은행 자료 파일이 지난 계산보다 새것이거나 날이 바뀌었으면 이미 받은 거래로 다시 계산(은행에서 새로 받지 않음).
// 화면을 열 때마다 불러도 바뀐 게 없으면 파일 시각만 보고 끝난다
function refreshIfChanged(dataDir, storeFile, today) {
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'bilt-config.json'), 'utf8')); } catch { return null; }
  const at = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  const det = path.join(dataDir, 'bilt-detail.json');
  let day = '';
  try { day = String(JSON.parse(fs.readFileSync(det, 'utf8')).checkedAt || '').slice(0, 10); } catch { /* 아직 없음 */ }
  const done = at(det);
  const changed = [cfg.ruleFile, path.join(dataDir, 'bilt-config.json'), path.join(dataDir, 'bilt-view.json'), storeFile].some(f => f && at(f) > done);
  if (!changed && day === today) return null;
  let store;
  try { store = JSON.parse(fs.readFileSync(storeFile, 'utf8')); } catch { return null; }
  return refresh(dataDir, store, today);
}

module.exports = { refreshIfChanged, compute, refresh, cycleOf, nextHousing, nextCardPay, businessDay, tierList };

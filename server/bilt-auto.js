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
function compute(rule, txs, today, conn = 'ok', at = new Date()) {
  const { start, end } = cycleOf(rule, today);
  const out = { cycleStart: start, cycleEnd: end, checkedAt: `${today}T${pad(at.getHours())}:${pad(at.getMinutes())}`, conn };
  const kinds = Object.fromEntries((rule.classifyInThisOrder || []).map(k => [k.kind, k]));
  const H = housingLines(txs, kinds);
  out.housingEver = H.charge.size > 0;
  if (conn !== 'ok') return { ...out, living: 'unknown', housing: 'unknown' };

  const th = rule.threshold || {};
  const expected = Number(th.expectedHousing || 0);
  const stableNames = rule.livingStatus?.stableMerchants || [];
  const tally = list => {
    let housing = 0, living = 0, stable = 0, review = 0, odd = false;
    for (const t of list) {
      if (t.pending) continue;                                                         // 처리 전은 생활비에도 집 대출에도 안 센다
      if (H.offset.has(t.id) || has(t, kinds.housingOffset?.nameContains)) continue;   // 집 대출 상계 줄 — 환불로 빼지 않는다(먼저 거름)
      if (H.orphan.has(t.id)) { odd = true; continue; }                                // 짝 없는 음수 집 대출 줄 — 수상함
      if (H.charge.has(t.id)) { housing += t.amount; continue; }
      if (has(t, kinds.feeOrInterest?.nameContains)) continue;                         // 수수료·이자(면제 credit 포함) 안 셈
      // 카드값 납부 안 셈 — Plaid 에서는 이름이 그냥 "PAYMENT" 로 온다(12-30 실제 거래로 확인)
      if (t.amount < 0 && (has(t, kinds.cardPayment?.nameContains) || /^PAYMENT$/i.test(String(t.name || '').trim()))) continue;
      if (t.amount > 0 && NOT_ELIGIBLE.test(`${t.name} ${t.merchant}`)) continue;
      if (t.amount > 0 && NEEDS_REVIEW.test(`${t.name} ${t.merchant}`)) { review += t.amount; continue; }
      if (t.amount > 0 && expected > 0 && t.amount >= 0.8 * expected && !has(t, stableNames)) odd = true; // 집 대출만큼 큰데 정체 모를 줄
      living += t.amount;                                                              // 나머지 사용(+)과 환불(-)
      if (has(t, stableNames)) stable += t.amount;
    }
    const minH = Number(rule.housingStatus?.minHousingAmount || 0);
    const posted = housing > 0 && housing >= minH;
    const line = posted ? 0.25 * housing : Number(th.expectedLine || 0.25 * expected);
    const at = (lv, st) => (lv < line ? 'short' : st < line ? 'tight' : 'ok');
    const a = at(living, stable), b = at(living + review, stable);
    return { living: odd || !(line > 0) || a !== b ? 'unknown' : a, housing: posted ? 'posted' : 'waiting' };
  };
  const inCycle = txs.filter(x => x.date >= start && x.date <= end);
  const all = tally(inCycle), noEdge = tally(inCycle.filter(x => x.date !== start));
  out.living = worse(all.living, noEdge.living);
  out.housing = all.housing === noEdge.housing ? all.housing : 'waiting';
  out.edge = out.living !== all.living || all.housing !== noEdge.housing;
  // 지난 집 대출이 한 번도 거래로 안 보이면 Plaid 가 이 줄을 안 주는 것 — waiting 이 아니라 unknown
  if (out.housing !== 'posted' && !out.housingEver) out.housing = 'unknown';
  return out;
}

// 이 PC 의 은행 자료에서 Bilt 카드 계좌만 골라 계산하고 bilt-auto.json 에 쓴다. 규칙·카드가 없으면 아무것도 안 함
function refresh(dataDir, store, today) {
  let cfg, rule;
  try { cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'bilt-config.json'), 'utf8')); rule = JSON.parse(fs.readFileSync(cfg.ruleFile, 'utf8')); } catch { return null; }
  const ids = Object.entries(store.accounts || {}).filter(([, a]) => a.type === 'credit' && /bilt|cardless/i.test(`${a.institution} ${a.name}`)).map(([id]) => id);
  if (!ids.length) return null;
  const items = (store.items || []).filter(i => ids.some(id => store.accounts[id].itemId === i.itemId));
  const old = !store.syncedAt || Date.parse(today) - Date.parse(store.syncedAt.slice(0, 10)) > 3 * 864e5;
  const conn = items.some(i => i.needsRelink) ? 'broken' : old ? 'stale' : 'ok';
  const out = compute(rule, Object.values(store.tx || {}).filter(t => ids.includes(t.accountId)), today, conn);
  const f = path.join(dataDir, 'bilt-auto.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify(out)); fs.renameSync(f + '.tmp', f);
  return out;
}

module.exports = { compute, refresh, cycleOf };

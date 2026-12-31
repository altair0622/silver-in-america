'use strict';
/*
 * 폰에서 보는 '이번 달 결과 한 장' — 공과금 이름과 나감/아직/안 나감, 그리고 앞으로 1년 예상 금액(묶음별 합계).
 * 계좌번호·거래 이름은 넣지 않는다. 금액은 1년 보기에만(Tailscale 안에서만 열리는 페이지라 괜찮음 — 지안 12-17).
 * 앱 목록(bills-copy.json, PC Chrome 앱이 보내 준 것) + 은행 거래로 계산한다. 앱 화면(app/app.js statusOf)과 같은 규칙.
 * 은행 서버(server.js)와 하루 확인(daily.js)이 만들고, 폰 알림 서버(push-server.js)는 이 결과 파일만 읽어 보여 준다.
 */
const L = require('../app/logic.js');

const dayLabel = d => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
const billName = b => b.label || (b.vendor && b.kind === L.kindGroup(b.kind).label ? `${b.kind} — ${b.vendor}` : b.kind);
const METHODS = { auto: '자동이체', card: '카드 자동결제', check: '수표', manual: '직접 냄' };
const HOW = { card: '카드라 PC 앱에서 명세서 보고 눌러 주세요', check: '수표라 빠져나가면 PC 앱에서 골라 주세요' };

/*
 * copy: { bills, accounts, payments, graceDays }  txs: 앱 모양 거래(mask 포함)  today: 'YYYY-MM-DD'
 * 돌려주는 것: { month, today, items: [{ name, vendor, group, key, label, detail }], later: [{ name, next }], counts }
 */
// 안 나감 카드에 붙일 가장 흔한 이유 한 줄(자세한 목록은 PC 앱 확인 화면의 REASONS) — 서연 12-17
const WHY = {
  auto: '자동이체가 풀렸거나 잔액이 모자랐을 수 있어요',
  card: '카드가 바뀌었거나 기한이 지났을 수 있어요',
  check: '받는 곳이 수표를 아직 은행에 안 넣었을 수 있어요',
  manual: '직접 내는 항목이에요 — 아직 안 내셨을 수 있어요',
};

function build(copy, txs, today, { dataThrough = {} } = {}) {
  const ym = today.slice(0, 7);
  const grace = Number(copy.graceDays ?? 3);
  const homeOf = b => (copy.homes || []).find(h => h.id === (b.home || 'me'))?.name || '';
  const homeId = b => b.home || 'me';
  const last4Of = id => (copy.accounts || []).find(a => a.id === id)?.last4 || '';
  const active = (copy.bills || []).filter(b => b.active !== false && (!b.since || b.since <= ym));
  const bills = active.filter(b => L.isDueMonth(b, ym));
  const payments = (copy.payments || []).filter(p => p.month === ym).map(p => ({ billId: p.billId, paidDate: p.paidDate, txId: p.txId, amount: p.amount }));

  // 앱에서 아직 안 눌렀어도 은행 거래가 맞으면 '나감'으로 본다(앱의 '은행에서 확인하기'와 같은 계산)
  const used = new Set((copy.payments || []).map(p => p.txId).filter(Boolean));
  const count = id => payments.filter(p => p.billId === id).length;
  for (const { bill, tx } of L.matchMonth(bills, ym, txs, { graceDays: grace, last4Of, paidCount: count, used })) {
    payments.push({ billId: bill.id, paidDate: tx.date, txId: tx.id, amount: tx.amount }); // 금액은 지난 기록 표에만
  }

  const items = bills.map(b => {
    const pays = payments.filter(p => p.billId === b.id).sort((x, y) => String(x.paidDate).localeCompare(String(y.paidDate)));
    const dates = L.dueDates(b, ym);
    const n = b.every ? dates.length : 1, k = Math.min(pays.length, n);
    const frac = n > 1 ? ` (${k}/${n})` : '';
    const base = { id: b.id, name: billName(b), vendor: b.vendor || '', group: L.kindGroup(b.kind).label, home: homeOf(b), homeId: homeId(b) };
    if (k >= n) return { ...base, key: 'paid', label: '✓ 나감', detail: `${dayLabel(pays[pays.length - 1].paidDate)} 나감${n > 1 ? ` (${n}번 모두)` : ''}` };
    // 2주마다: 앱에 넣기 전 회차는 건너뛰고 넣은 뒤 첫 회차로 본다(앱과 같게, 12-28 밤 점검). 남은 회차가 다 넣기 전이면 아래에서 '확인'
    const due = b.every ? (dates.slice(k).find(d => !b.addedOn || d >= b.addedOn) || dates[k]) : L.dueDate(b, ym);
    const wait = b.method === 'check' ? Math.max(grace, L.CHECK_WAIT_DAYS) : grace;
    const deadline = L.addDays(due, wait);
    if (b.method === 'check' && L.checkCandidates(b, ym, txs, { graceDays: grace, last4: last4Of(b.accountId) }).filter(t => !used.has(t.id)).length) {
      return { ...base, key: 'pick', label: '? 확인', detail: '수표가 빠져나간 것 같아요 · PC 앱에서 "이 수표 맞나요?" 골라 주세요' };
    }
    if (today > deadline) {
      // 평소 금액: 이 항목의 지난 기록 가운데 값(금액은 화면에 안 냄 — 비슷한지 보는 데만)
      const past = (copy.payments || []).filter(p => p.billId === b.id && Number(p.amount) > 0).map(p => Number(p.amount)).sort((x, y) => x - y);
      const look = b.method !== 'check' && L.lookalike(b, ym, txs, { graceDays: grace, last4: last4Of(b.accountId), due, used, usual: past.length ? past[Math.floor(past.length / 2)] : null });
      if (look) return { ...base, key: 'pick', label: '? 확인', detail: `${dayLabel(look.date)} 나간 출금이 이걸로 보여요 · 확인해 주세요` };
    }
    const how = HOW[b.method] && today >= L.addDays(due, -7) ? ` · ${HOW[b.method]}` : '';
    if (b.addedOn && due < b.addedOn) return { ...base, key: 'wait', before: true, label: `○ 확인해 주세요${frac}`, detail: `${dayLabel(due)} 예정 · 앱에 넣기 전 날짜예요 — PC 앱에서 나갔는지 봐 주세요` };
    if (today <= deadline) return { ...base, key: 'wait', label: `○ 아직${frac}`, detail: `${dayLabel(due)} 예정${how}` };
    const thr = dataThrough[last4Of(b.accountId)];
    if (thr && thr < deadline) return { ...base, key: 'wait', label: `○ 아직${frac}`, detail: `${dayLabel(due)} 예정 · 은행 자료가 ${dayLabel(thr)}까지예요` };
    return { ...base, key: 'missed', label: `! 안 나감${frac}`, detail: `${dayLabel(due)} 예정이었어요${how}`, reason: WHY[b.method] || WHY.auto };
  });
  // 지난 달에 안 나간 것(지안 12-29 AI 결정 — 되돌리려면 이 블록과 bills-page 의 prevMissed 줄 빼기).
  // 지난 달도 은행 거래로 먼저 맞춰 보고, 앱에 넣기 전 날짜·기다리는 중인 수표·수표 후보가 있는 것은 세지 않는다
  const pm = L.addMonths(ym, -1);
  const prevBills = (copy.bills || []).filter(b => b.active !== false && (!b.since || b.since <= pm) && L.isDueMonth(b, pm));
  const prevPays = (copy.payments || []).filter(p => p.month === pm).map(p => ({ billId: p.billId }));
  const pcount = id => prevPays.filter(p => p.billId === id).length;
  for (const { bill } of L.matchMonth(prevBills, pm, txs, { graceDays: grace, last4Of, paidCount: pcount, used })) prevPays.push({ billId: bill.id });
  const prevMissed = prevBills.filter(b => {
    const dates = L.dueDates(b, pm), k = pcount(b.id);
    if (k >= (b.every ? dates.length : 1)) return false;
    const due = b.every ? dates.slice(k).find(d => !b.addedOn || d >= b.addedOn) : L.dueDate(b, pm);
    if (!due || (b.addedOn && due < b.addedOn)) return false;
    if (b.method === 'check' && L.checkCandidates(b, pm, txs, { graceDays: grace, last4: last4Of(b.accountId) }).filter(t => !used.has(t.id)).length) return false;
    return today > L.addDays(due, b.method === 'check' ? Math.max(grace, L.CHECK_WAIT_DAYS) : grace);
  }).map(b => ({ name: billName(b), homeId: homeId(b) }));
  const order = { missed: 0, pick: 1, wait: 2, paid: 3 };
  items.sort((x, y) => order[x.key] - order[y.key]);

  const later = active.filter(b => b.months?.length && !L.isDueMonth(b, ym))
    .map(b => ({ name: billName(b), vendor: b.vendor || '', home: homeOf(b), homeId: homeId(b), next: L.nextDueMonth(b, ym) }))
    .sort((x, y) => x.next.localeCompare(y.next))
    .map(x => ({ name: x.name, vendor: x.vendor, home: x.home, homeId: x.homeId, next: `${x.next.slice(0, 4) > ym.slice(0, 4) ? '내년 ' : ''}${Number(x.next.slice(5))}월` }));
  const counts = { paid: 0, pick: 0, wait: 0, missed: 0 };
  for (const i of items) counts[i.key]++;
  // 집마다 앞으로 1년(PC 앱 '앞으로 1년'과 같은 계산 — logic.js yearPlan). 폰에는 묶음별 합계와 큰돈 이름만
  // amounts: false 면 그 집은 평소와 다른 돈에 금액 대신 '큰돈'(집마다 고르기 — 고르는 화면은 계정 바탕에서)
  const homes = (copy.homes || []).length ? copy.homes.map(h => ({ id: h.id, name: h.name, ...(h.amounts === false ? { amounts: false } : {}) })) : [{ id: 'me', name: '우리 집' }];
  const years = {};
  for (const h of homes) {
    const plan = L.yearPlan((copy.bills || []).filter(b => b.active !== false && homeId(b) === h.id), copy.payments, ym);
    years[h.id] = {
      avg: Math.round(plan.avg),
      rows: plan.rows.map(r => ({ ym: r.ym, g: Object.fromEntries(Object.entries(r.groups).map(([k, v]) => [k, Math.round(v)])), t: Math.round(Object.values(r.groups).reduce((s, v) => s + v, 0)), bigNames: r.big.map(x => billName(x.b)), bigs: r.big.map(x => ({ name: billName(x.b), v: Math.round(x.v) })) })),
      noAmt: plan.noAmt.map(billName),
    };
  }
  // 지난 기록 탭: 최근 여섯 달 항목별 나간 금액(PC 앱 '달별 금액'과 같은 칸). 폰 폭에 맞춰 여섯 달만
  const months = Array.from({ length: 6 }, (_, i) => L.addMonths(ym, i - 5));
  const allPays = (copy.payments || []).filter(p => p.month !== ym).concat(payments.map(p => ({ ...p, month: ym })));
  const amtOf = (pays, id) => pays.filter(p => p.billId === id && p.amount != null).reduce((t, p) => t + Number(p.amount), 0);
  const cell = (b, m) => {
    const pays = allPays.filter(p => p.billId === b.id && p.month === m);
    if ((b.since && b.since > m) || (b.active === false && !pays.length) || (!L.isDueMonth(b, m) && !pays.length)) return { t: '—', k: 'none' };
    if (pays.length) { const a = amtOf(pays, b.id); return a ? { t: '$' + Math.round(a).toLocaleString('en-US'), k: 'paid', v: a } : { t: '✓', k: 'paid' }; }
    if (m === ym) { const it = items.find(i => i.id === b.id); return it?.key === 'missed' ? { t: '! 안 나감', k: 'missed' } : it?.before ? { t: '확인', k: 'wait', chk: 1 } : { t: '아직', k: 'wait' }; }
    // 앱에 넣기 전 날짜는 나갔는지 모른다 — '안 나감'이 아니라 '확인'(지안 12-26)
    if (b.addedOn && L.dueDates(b, m)[0] < b.addedOn) return { t: '확인', k: 'wait', chk: 1 };
    return { t: '! 안 나감', k: 'missed' };
  };
  const history = {}, list = {};
  for (const h of homes) {
    const mine = (copy.bills || []).filter(b => homeId(b) === h.id
      && ((b.active !== false && (!b.since || b.since <= ym)) || (b.active === false && months.some(m => allPays.some(p => p.billId === b.id && p.month === m)))));
    const groups = [...L.KIND_GROUPS, L.OTHER_GROUP].map(g => ({ title: g.label,
      rows: mine.filter(b => L.kindGroup(b.kind).key === g.key).map(b => ({ name: billName(b), vendor: b.vendor || '', cells: months.map(m => cell(b, m)) })) }))
      .filter(g => g.rows.length);
    const totals = months.map((m, i) => Math.round(groups.reduce((t, g) => t + g.rows.reduce((u, r) => u + (r.cells[i].v || 0), 0), 0)));
    const checks = months.map((m, i) => groups.reduce((t, g) => t + g.rows.filter(r => r.cells[i].chk).length, 0));
    history[h.id] = { months, groups, totals, checks };
    // 목록 탭: 무엇을 언제 어떻게 내는지(보기만). 계좌번호는 안 보낸다
    const gi = b => [...L.KIND_GROUPS, L.OTHER_GROUP].indexOf(L.kindGroup(b.kind));
    const usd = v => '$' + Number(v).toLocaleString('en-US');
    list[h.id] = (copy.bills || []).filter(b => homeId(b) === h.id && b.active !== false).sort((x, y) => gi(x) - gi(y)).map(b => ({
      name: billName(b), vendor: b.vendor || '', group: L.kindGroup(b.kind).label, how: METHODS[b.method] || '',
      when: b.every ? `${b.every / 7}주마다` : b.months?.length ? `${b.months.join('·')}월 ${b.dueDay}일` : `매월 ${b.dueDay}일`,
      amount: b.amountMin == null || b.amountMin === '' ? '금액 정해지지 않음'
        : b.amountMax && Number(b.amountMax) !== Number(b.amountMin) ? `${usd(b.amountMin)} ~ ${usd(b.amountMax)}` : usd(b.amountMin),
    }));
  }
  return { month: ym, today, items, later, prevMissed, counts, homes, years, history, list };
}

// 앱이 보낸 목록에서 폰 결과에 필요한 것만 남긴다(메모·가족 한마디는 버린다. 나간 금액은 1년 예상에만 쓴다)
function slimCopy(db) {
  const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
  if (!db || !Array.isArray(db.bills) || db.sample) throw new Error('목록이 아니에요');
  return {
    graceDays: Number(db.graceDays ?? 3),
    bills: db.bills.slice(0, 200).map(b => pick(b, ['id', 'vendor', 'label', 'kind', 'method', 'dueDay', 'every', 'anchor', 'months',
      'accountId', 'bankMatch', 'category', 'amountMin', 'amountMax', 'since', 'addedOn', 'active', 'home'])),
    homes: (Array.isArray(db.homes) ? db.homes : []).slice(0, 10).map(h => pick(h, ['id', 'name', 'amounts'])),
    accounts: (db.accounts || []).slice(0, 50).map(a => pick(a, ['id', 'last4', 'home'])),
    payments: (db.payments || []).slice(-3000).map(p => pick(p, ['billId', 'month', 'paidDate', 'txId', 'amount'])),
  };
}

module.exports = { build, slimCopy };

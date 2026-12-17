'use strict';
/*
 * 폰에서 보는 '이번 달 결과 한 장' — 공과금 이름과 나감/아직/안 나감, 그리고 앞으로 1년 예상 금액(묶음별 합계).
 * 계좌번호·거래 이름은 넣지 않는다. 금액은 1년 보기에만(Tailscale 안에서만 열리는 페이지라 괜찮음 — 지안 12-17).
 * 앱 목록(bills-copy.json, PC Chrome 앱이 보내 준 것) + 은행 거래로 계산한다. 앱 화면(app/app.js statusOf)과 같은 규칙.
 * 은행 서버(server.js)와 하루 확인(daily.js)이 만들고, 폰 알림 서버(push-server.js)는 이 결과 파일만 읽어 보여 준다.
 */
const L = require('../app/logic.js');

const dayLabel = d => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
const billName = b => b.label || (b.kind === L.kindGroup(b.kind).label ? `${b.kind} — ${b.vendor}` : b.kind);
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

function build(copy, txs, today) {
  const ym = today.slice(0, 7);
  const grace = Number(copy.graceDays ?? 3);
  const homeOf = b => (copy.homes || []).find(h => h.id === (b.home || 'me'))?.name || '';
  const homeId = b => b.home || 'me';
  const last4Of = id => (copy.accounts || []).find(a => a.id === id)?.last4 || '';
  const active = (copy.bills || []).filter(b => b.active !== false && (!b.since || b.since <= ym));
  const bills = active.filter(b => L.isDueMonth(b, ym));
  const payments = (copy.payments || []).filter(p => p.month === ym).map(p => ({ billId: p.billId, paidDate: p.paidDate, txId: p.txId }));

  // 앱에서 아직 안 눌렀어도 은행 거래가 맞으면 '나감'으로 본다(앱의 '은행에서 확인하기'와 같은 계산)
  const used = new Set((copy.payments || []).map(p => p.txId).filter(Boolean));
  const count = id => payments.filter(p => p.billId === id).length;
  for (const { bill, tx } of L.matchMonth(bills, ym, txs, { graceDays: grace, last4Of, paidCount: count, used })) {
    payments.push({ billId: bill.id, paidDate: tx.date, txId: tx.id });
  }

  const items = bills.map(b => {
    const pays = payments.filter(p => p.billId === b.id).sort((x, y) => String(x.paidDate).localeCompare(String(y.paidDate)));
    const dates = L.dueDates(b, ym);
    const n = b.every ? dates.length : 1, k = Math.min(pays.length, n);
    const frac = n > 1 ? ` (${k}/${n})` : '';
    const base = { name: billName(b), vendor: b.vendor || '', group: L.kindGroup(b.kind).label, home: homeOf(b), homeId: homeId(b) };
    if (k >= n) return { ...base, key: 'paid', label: '✓ 나감', detail: `${dayLabel(pays[pays.length - 1].paidDate)} 나감${n > 1 ? ` (${n}번 모두)` : ''}` };
    const due = b.every ? dates[k] : L.dueDate(b, ym);
    const wait = b.method === 'check' ? Math.max(grace, L.CHECK_WAIT_DAYS) : grace;
    const deadline = L.addDays(due, wait);
    if (b.method === 'check' && L.checkCandidates(b, ym, txs, { graceDays: grace, last4: last4Of(b.accountId) }).filter(t => !used.has(t.id)).length) {
      return { ...base, key: 'pick', label: '? 확인', detail: '수표가 빠져나간 것 같아요 · PC 앱에서 "이 수표 맞나요?" 골라 주세요' };
    }
    const how = HOW[b.method] && today >= L.addDays(due, -7) ? ` · ${HOW[b.method]}` : '';
    if (today <= deadline) return { ...base, key: 'wait', label: `○ 아직${frac}`, detail: `${dayLabel(due)} 예정${how}` };
    return { ...base, key: 'missed', label: `! 안 나감${frac}`, detail: `${dayLabel(due)} 예정이었어요${how}`, reason: WHY[b.method] || WHY.auto };
  });
  const order = { missed: 0, pick: 1, wait: 2, paid: 3 };
  items.sort((x, y) => order[x.key] - order[y.key]);

  const later = active.filter(b => b.months?.length && !L.isDueMonth(b, ym))
    .map(b => ({ name: billName(b), vendor: b.vendor || '', home: homeOf(b), homeId: homeId(b), next: L.nextDueMonth(b, ym) }))
    .sort((x, y) => x.next.localeCompare(y.next))
    .map(x => ({ name: x.name, vendor: x.vendor, home: x.home, homeId: x.homeId, next: `${x.next.slice(0, 4) > ym.slice(0, 4) ? '내년 ' : ''}${Number(x.next.slice(5))}월` }));
  const counts = { paid: 0, pick: 0, wait: 0, missed: 0 };
  for (const i of items) counts[i.key]++;
  // 집마다 앞으로 1년(PC 앱 '앞으로 1년'과 같은 계산 — logic.js yearPlan). 폰에는 묶음별 합계와 큰돈 이름만
  const homes = (copy.homes || []).length ? copy.homes.map(h => ({ id: h.id, name: h.name })) : [{ id: 'me', name: '우리 집' }];
  const years = {};
  for (const h of homes) {
    const plan = L.yearPlan((copy.bills || []).filter(b => b.active !== false && homeId(b) === h.id), copy.payments, ym);
    years[h.id] = {
      avg: Math.round(plan.avg),
      rows: plan.rows.map(r => ({ ym: r.ym, g: Object.fromEntries(Object.entries(r.groups).map(([k, v]) => [k, Math.round(v)])), t: Math.round(Object.values(r.groups).reduce((s, v) => s + v, 0)), bigNames: r.big.map(x => billName(x.b)) })),
      noAmt: plan.noAmt.map(billName),
    };
  }
  return { month: ym, today, items, later, counts, homes, years };
}

// 앱이 보낸 목록에서 폰 결과에 필요한 것만 남긴다(메모·가족 한마디는 버린다. 나간 금액은 1년 예상에만 쓴다)
function slimCopy(db) {
  const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
  if (!db || !Array.isArray(db.bills) || db.sample) throw new Error('목록이 아니에요');
  return {
    graceDays: Number(db.graceDays ?? 3),
    bills: db.bills.slice(0, 200).map(b => pick(b, ['id', 'vendor', 'label', 'kind', 'method', 'dueDay', 'every', 'anchor', 'months',
      'accountId', 'bankMatch', 'category', 'amountMin', 'amountMax', 'since', 'active', 'home'])),
    homes: (Array.isArray(db.homes) ? db.homes : []).slice(0, 10).map(h => pick(h, ['id', 'name'])),
    accounts: (db.accounts || []).slice(0, 50).map(a => pick(a, ['id', 'last4'])),
    payments: (db.payments || []).slice(-3000).map(p => pick(p, ['billId', 'month', 'paidDate', 'txId', 'amount'])),
  };
}

module.exports = { build, slimCopy };

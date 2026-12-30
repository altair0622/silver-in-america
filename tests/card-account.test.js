'use strict';
// 신용카드 계좌(Bilt 등)가 연결돼도 기존 화면·알림이 깨지지 않는지 — 지어낸 카드 자료만(12-30)
const test = require('node:test');
const assert = require('node:assert');
const L = require('../app/logic.js');
const { runDaily } = require('../server/daily.js');

const tx = (id, date, name, amount, more = {}) => ({ id, accountId: 'chk', date, name, merchant: '', amount, pending: false, mask: '1111', category: '', ...more });
const card = (id, date, name, amount, more = {}) => tx(id, date, name, amount, { accountId: 'cc', mask: '9999', credit: true, ...more });
const bills = [
  { id: 'billpay', vendor: 'Bilt', kind: '카드값', method: 'auto', dueDay: 3, accountId: 'a' },   // 통장에서 카드값
  { id: 'phone', vendor: 'T-Mobile', kind: '휴대폰', method: 'card', dueDay: 20, accountId: 'c' }, // 카드로 냄
  { id: 'power', vendor: 'Georgia Power', kind: '전기', method: 'auto', dueDay: 5, accountId: 'a' },
];
const match = (txs, last4 = {}) => L.matchMonth(bills, '2026-12', txs, { last4Of: id => last4[id] || '' }).map(m => `${m.bill.id}:${m.tx.id}`).sort();

test('카드 쪽 줄은 통장에서 내는 항목에 안 잡히고, 카드값은 은행 쪽 한 번만', () => {
  const txs = [tx('b1', '2026-12-03', 'BILT CARD PAYMENT', 900),
    card('c1', '2026-12-02', 'BILT RENT PAYMENT', 2500), card('c2', '2026-12-03', 'PAYMENT THANK YOU BILT', -900), // 카드값 받은 줄은 음수
    card('c3', '2026-12-05', 'GEORGIA POWER', 120)]; // 전기는 통장 자동이체 항목 — 카드 줄로 '나감'이 되면 안 됨
  assert.deepEqual(match(txs), ['billpay:b1']);
});

test('카드로 내는 항목은 카드 거래로 맞추고, 대기 중·환불 줄은 안 쓴다', () => {
  assert.deepEqual(match([card('p1', '2026-12-20', 'T-MOBILE', 80, { pending: true })]), []);
  assert.deepEqual(match([card('r1', '2026-12-20', 'T-MOBILE REFUND', -80)]), []);
  assert.deepEqual(match([card('p2', '2026-12-21', 'T-MOBILE', 80)]), ['phone:p2']);
});

test('예전처럼 통장 거래(credit 표시 없음)는 그대로 맞춘다', () => {
  assert.deepEqual(match([tx('g1', '2026-12-05', 'GEORGIA POWER', 120), tx('g2', '2026-12-21', 'T-MOBILE', 80)]), ['phone:g2', 'power:g1']);
});

function world(list) {
  const w = { state: { ownNames: [], checked: ['b1'] }, today: '2026-12-30', sent: [], logs: [], list,
    sync: async () => ({ relink: [] }), bankUpdates: async () => ['2026-12-30T08:00:00Z'], transactions: () => w.list, phones: () => 1,
    save() {}, log: t => w.logs.push(t), send: async m => { w.sent.push(m.body); return { subs: 1, sent: 1 }; } };
  return w;
}
const oldChk = [tx('b1', '2026-06-01', 'POWER CO', 120)];

test('카드를 새로 이어도 카드 구매로 "평소와 다른 출금" 알림이 쏟아지지 않는다', async () => {
  const w = world([...oldChk, card('n1', '2026-12-28', 'BEST BUY', 1400), card('n2', '2026-12-29', 'ZELLE TO NEW MAN', 900), card('n3', '2026-12-29', 'APPLE.COM', 1200)]);
  await runDaily(w); await runDaily(w);
  assert.deepEqual(w.sent, []);
});

test('새로 이은 통장은 첫날 기준점만, 그다음 새 거래부터 알린다', async () => {
  const w = world([...oldChk, tx('d0', '2026-07-01', 'CITY WATER', 60, { accountId: 'dad', mask: '4321' }), tx('d1', '2026-12-28', 'ZELLE TO NEW MAN', 900, { accountId: 'dad', mask: '4321' })]);
  await runDaily(w);
  assert.deepEqual(w.sent, []);
  assert.ok(w.logs.some(l => /새 통장 1곳/.test(l)));
  w.list = [...w.list, tx('d2', '2026-12-30', 'ZELLE TO ANOTHER', 950, { accountId: 'dad', mask: '4321' })];
  await runDaily(w);
  assert.equal(w.sent.length, 1);
});

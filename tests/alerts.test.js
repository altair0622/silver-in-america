'use strict';
// 여기 거래는 모두 지어낸 것이다. "사기를 몇 % 잡는다"는 근거가 아니다.
const test = require('node:test');
const assert = require('node:assert');
const A = require('../server/alerts.js');

let n = 0;
const tx = (date, name, amount, more = {}) => ({ id: `t${++n}`, accountId: 'a', date, name, merchant: '', amount, pending: false, category: '', ...more });
const base = () => [tx('2026-01-01', 'POWER CO', 120), tx('2026-02-01', 'POWER CO', 130)];
const why = list => A.findUnusual([...base(), ...list]).map(h => h.reasons.join());

test('처음 보는 곳의 큰돈만 알린다', () => {
  assert.deepEqual(why([tx('2026-04-01', 'ZELLE TO NEW MAN ON 04/01 REF # X1', 500)]), ['new-big']);
  assert.deepEqual(why([tx('2026-04-01', 'ZELLE TO NEW MAN ON 04/01 REF # X1', 499)]), []);
  assert.deepEqual(why([tx('2026-04-01', 'POWER CO', 300)]), []);
});
test('배우는 60일 동안은 알리지 않는다', () => {
  assert.deepEqual(why([tx('2026-02-20', 'ZELLE TO NEW MAN', 5000)]), []);
});
test('기프트카드·코인으로 보이는 처음 보는 곳은 작아도 알린다', () => {
  assert.deepEqual(why([tx('2026-04-01', 'TARGET GIFT CARD', 50)]), ['risky']);
  assert.deepEqual(why([tx('2026-04-01', 'STEAMED BUNS CAFE', 50)]), []);
});
test('같은 새 곳으로 이어지는 송금', () => {
  const d = [tx('2026-04-01', 'ZELLE TO NEW MAN', 300), tx('2026-04-08', 'ZELLE TO NEW MAN', 300)];
  assert.deepEqual(why(d), ['repeat']);
  assert.deepEqual(why([d[0], tx('2026-04-20', 'ZELLE TO NEW MAN', 300)]), []);
});
test('Zelle 은 받는 사람마다 다른 곳으로 본다', () => {
  assert.notEqual(A.payeeKey(tx('2026-01-01', 'ZELLE TO AAA BBB ON 1/1 REF # Q2', 1)), A.payeeKey(tx('2026-01-01', 'ZELLE TO CCC BBB ON 1/1 REF # Q2', 1)));
  assert.equal(A.payeeKey(tx('2026-01-01', 'ZELLE TO AAA BBB ON 1/1 REF # Q2', 1)), A.payeeKey(tx('2026-01-01', 'ZELLE TO AAA BBB ON 2/9 REF # Z9', 1)));
});
test('늘 가던 곳인데 세 배로 커지면 알린다', () => {
  assert.deepEqual(why([tx('2026-04-01', 'POWER CO', 1200)]), ['spike']);
});
test('수표는 받는 곳을 모르니 큰 수표마다 알린다', () => {
  assert.deepEqual(why([tx('2026-04-01', 'Check #101 Cashed', 900), tx('2026-05-01', 'Check #102 Cashed', 900)]), ['new-big', 'new-big']);
});
test('자기 통장끼리 옮긴 돈과 아직 확정 안 된 거래는 뺀다', () => {
  assert.deepEqual(why([tx('2026-04-01', 'MOVE', 900), tx('2026-04-02', 'MOVE IN', -900, { accountId: 'b' })]), []);
  assert.deepEqual(why([tx('2026-04-01', 'NEW MAN', 900, { pending: true })]), []);
});
test('알림 글에는 건수만 있다', () => {
  assert.equal(A.messageFor(2).body, '평소와 다른 출금이 2건 있어요');
});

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

test('집이 둘 이상이면 끝 4자리로 은행 계좌의 집을 찾는다', () => {
  const copy = { homes: [{ id: 'me', name: '우리 집' }, { id: 'dad', name: '아버님 댁' }],
    accounts: [{ id: 'x', last4: '1111' }, { id: 'y', last4: '2222', home: 'dad' }, { id: 'z', last4: '3333', home: 'me' }, { id: 'w', last4: '3333', home: 'dad' }] };
  const bank = { b1: { mask: '1111' }, b2: { mask: '2222' }, b3: { mask: '3333' }, b4: { mask: '9999' } };
  assert.deepEqual(A.accountHomes(copy, bank), { b1: '우리 집', b2: '아버님 댁' }); // 겹치는 3333·모르는 9999 는 뺀다
  assert.deepEqual(A.accountHomes({ ...copy, homes: [copy.homes[0]] }, bank), {}); // 집이 하나면 붙이지 않는다
});
test('알림 글에 집마다 건수만 붙는다', () => {
  assert.equal(A.messageFor(3, { '아버님 댁': 2 }).body, '평소와 다른 출금이 3건 있어요 (아버님 댁 2건 · 다른 통장 1건)');
  assert.equal(A.messageFor(2, { '우리 집': 1, '아버님 댁': 1 }).body, '평소와 다른 출금이 2건 있어요 (우리 집 1건 · 아버님 댁 1건)');
  assert.equal(A.messageFor(2, {}).body, '평소와 다른 출금이 2건 있어요');
});

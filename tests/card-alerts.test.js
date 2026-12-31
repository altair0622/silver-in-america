'use strict';
// 카드에서 의심쩍은 것만(대표 12-31). 지어낸 자료만 — 진짜 가게·금액 없음
const test = require('node:test');
const assert = require('node:assert');
const { scoreCard, cardReasonText } = require('../server/card-alerts.js');
const sim = require('./card-sim.js');

test('보통 살림만 있는 집: 헛알림이 한 집 한 달 1건 아래 (확인용 집 21~40)', () => {
  let n = 0;
  for (let s = 21; s <= 40; s++) n += scoreCard(sim.household(s)).length;
  assert.ok(n / 20 / ((sim.DAYS - 30) / 30.4) < 1, String(n));
});

for (const kind of ['cardTest', 'dup', 'priceJump', 'newRecur', 'bigNew', 'risky'])
  test(`사기 장면 ${kind}: 확인용 집에서 다 잡는다`, () => {
    for (let s = 21; s <= 40; s++) {
      const { txs, ids } = sim.withScene(s, kind, 0);
      assert.ok(scoreCard(txs).some(a => ids.includes(a.id)), `${kind} 집 ${s}`);
    }
  });

test('처음 보는 가게 하나만으로는 안 울린다', () => {
  const txs = sim.household(5);
  txs.push({ id: 'x', date: '2026-05-10', name: 'MADEUP BRAND NEW PLACE', amount: 60 });
  assert.ok(!scoreCard(txs).some(a => a.id === 'x'));
});

test('처음 30일은 배우는 기간, 처리 중·환불은 안 본다', () => {
  const txs = [{ id: 'a', date: '2026-01-02', name: 'MADEUP GIFT CARD MALL', amount: 300 },
    { id: 'b', date: '2026-03-02', name: 'MADEUP GIFT CARD MALL', amount: -300 },
    { id: 'c', date: '2026-03-03', name: 'MADEUP GIFT CARD MALL', amount: 300, pending: true }];
  assert.deepStrictEqual(scoreCard(txs), []);
});

test('쉬운 말: 금액 없이, 처음 보는 가게는 다른 이유가 있으면 빼고', () => {
  const t = cardReasonText(['new', 'cardTest']);
  assert.equal(t.length, 1);
  assert.ok(!/\$|\d/.test(t.join('')));
  assert.ok(!/사기/.test(t.join('')) || /사기라는/.test(t.join('')));
});

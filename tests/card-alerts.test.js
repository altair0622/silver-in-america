'use strict';
// 카드에서 의심쩍은 것만(대표 12-31) — 두 번째 판(알림 + "이번 달 처음 본 가게" 목록). 지어낸 자료만
const test = require('node:test');
const assert = require('node:assert');
const { scoreCard, newShops, cardReasonText } = require('../server/card-alerts.js');
const sim = require('./card-sim.js');
const CHECK = Array.from({ length: 20 }, (_, i) => i + 21); // 확인용 집(기준 고를 때 안 본 집)

test('보통 살림(여행·선물철·가구·병원·같은 값 점심·게임 결제): 헛알림 사건이 한 집 한 달 1건 아래', () => {
  let n = 0;
  for (const s of CHECK) n += new Set(scoreCard(sim.household(s)).map(a => a.date)).size; // 날짜로 묶은 사건
  assert.ok(n / CHECK.length / ((sim.DAYS - 30) / 30.4) < 1, String(n));
});

for (const kind of ['cardTest', 'dup', 'priceJump', 'risky', 'new700', 'new1200', 'test450', 'test1x5d', 'trial49', 'usual300x2', 'sameDayBig'])
  test(`사기 장면 ${kind}: 확인용 집에서 알림으로 다 잡는다`, () => {
    for (const s of CHECK) {
      for (let v = 0; v < 3; v++) {
        const { txs, must } = sim.withScene(s, kind, v);
        assert.ok(scoreCard(txs).some(a => must.includes(a.id)), `${kind} 집 ${s}-${v}`); // 그 거래 자체가 결과에
      }
    }
  });

for (const kind of ['new250', 'trial1499', 'newRecur'])
  test(`${kind}: 알림이 없어도 '이번 달 처음 본 가게' 목록에는 보인다`, () => {
    for (const s of CHECK) {
      const { txs, ids } = sim.withScene(s, kind, 0);
      const ms = [...new Set(txs.filter(t => ids.includes(t.id)).map(t => t.date.slice(0, 7)))];
      const listed = ms.some(m => newShops(txs, m).items.some(i => ids.includes(i.id)));
      assert.ok(listed || scoreCard(txs).some(a => ids.includes(a.id)), `${kind} 집 ${s}`);
    }
  });

const day = (d, name, amount, extra) => ({ id: `${name}-${d}-${amount}`, date: `2026-${d}`, name, amount, ...extra });
const filler = () => { const t = []; for (let i = 1; i <= 28; i++) t.push(day(`01-${String(i).padStart(2, '0')}`, 'MADEUP GROCER', 40 + i)); return t; };

test('처음 보는 가게 하나(평소 크기)만으로는 안 울린다', () => {
  const txs = sim.household(5);
  txs.push({ id: 'x', date: '2026-05-10', name: 'MADEUP BRANDNEW PLACE', amount: 60 });
  assert.ok(!scoreCard(txs).some(a => a.id === 'x'));
});

test('헛알림 줄이기: 전에 쓰던 상품권 가게, 숙박의 같은 값, 전에도 같은 값 두 번이던 가게는 안 울린다', () => {
  const txs = [...filler(),
    day('01-10', 'MADEUP GIFT CARD MALL', 50), day('03-10', 'MADEUP GIFT CARD MALL', 50),
    day('03-11', 'MADEUP HOTEL', 180), day('03-12', 'MADEUP HOTEL', 180),
    day('01-13', 'MADEUP LUNCH', 22), day('01-14', 'MADEUP LUNCH', 22), day('03-20', 'MADEUP LUNCH', 22), day('03-21', 'MADEUP LUNCH', 22)];
  for (let i = 1; i <= 28; i++) txs.push(day(`02-${String(i).padStart(2, '0')}`, 'MADEUP GROCER', 50 + i));
  const hits = scoreCard(txs).map(a => a.signals).flat();
  assert.ok(!hits.includes('risky') && !hits.includes('dup'), JSON.stringify(hits));
});

test('하루에 여러 번 긁혀도 알림은 그날 한 번', () => {
  const txs = sim.household(7);
  for (let i = 0; i < 9; i++) txs.push({ id: 'b' + i, date: '2026-04-15', name: `MADEUP ${'ABCDEFGHI'[i]}X SHOP`, amount: 30 });
  assert.equal(scoreCard(txs).filter(a => a.date === '2026-04-15').length, 1);
});

test('처음 30일은 배우는 기간, 처리 중·환불은 안 본다', () => {
  const txs = [{ id: 'a', date: '2026-01-02', name: 'MADEUP GIFT CARD MALL', amount: 300 },
    { id: 'b', date: '2026-03-02', name: 'MADEUP COIN BITCOIN', amount: -300 },
    { id: 'c', date: '2026-03-03', name: 'MADEUP COIN BITCOIN', amount: 300, pending: true }];
  assert.deepStrictEqual(scoreCard(txs), []);
  assert.equal(newShops(txs, '2026-01').learning, true);
});

test('목록: 이번 달 처음 본 가게와 새로 생긴 매달 결제(1일~말일, 긁은 날)', () => {
  const txs = [...filler(), day('02-05', 'MADEUP NEWCLUB', 29.99), day('03-06', 'MADEUP NEWCLUB', 29.99), day('03-09', 'MADEUP FRESHPLACE', 12)];
  const feb = newShops(txs, '2026-02'), mar = newShops(txs, '2026-03');
  assert.equal(feb.learning, false);
  assert.deepStrictEqual(feb.items.map(i => [i.name, i.recur]), [['MADEUP NEWCLUB', false]]);
  assert.deepStrictEqual(mar.items.map(i => [i.name, i.recur]), [['MADEUP NEWCLUB', true], ['MADEUP FRESHPLACE', false]]);
});

test('쉬운 말: 금액 없이, 처음 보는 가게는 다른 이유가 있으면 빼고', () => {
  const t = cardReasonText(['new', 'cardTest']);
  assert.equal(t.length, 1);
  assert.ok(!/\$|\d/.test(t.join('')));
});

test('같은 날 두 번째가 더 큰돈이어도 가려지지 않는다(지안 12-31 재현): 처음 곳 $170 뒤 $1,900 — 둘 다 결과에', () => {
  const txs = filler();
  for (let i = 1; i <= 20; i++) txs.push(day(`02-${String(i).padStart(2, '0')}`, 'MADEUP GROCER', 30 + i));
  txs.push(day('03-05', 'MADEUP STRANGE STORE', 170), day('03-05', 'MADEUP OTHER STRANGE', 1900));
  const got = scoreCard(txs).filter(a => a.date === '2026-03-05').map(a => a.id);
  assert.ok(got.includes('MADEUP OTHER STRANGE-03-05-1900'), JSON.stringify(got));
});

test('늦게 들어온 같은 날 거래도 따로 결과에 나온다(앞서 본 것과 id 가 다르면 새로 울릴 수 있게)', () => {
  const base = filler();
  for (let i = 1; i <= 20; i++) base.push(day(`02-${String(i).padStart(2, '0')}`, 'MADEUP GROCER', 30 + i));
  const first = scoreCard([...base, day('03-05', 'MADEUP STRANGE STORE', 900)]).filter(a => a.date === '2026-03-05').map(a => a.id);
  const later = scoreCard([...base, day('03-05', 'MADEUP STRANGE STORE', 900), day('03-05', 'MADEUP OTHER STRANGE', 1900)]).filter(a => a.date === '2026-03-05').map(a => a.id);
  assert.deepStrictEqual(first, ['MADEUP STRANGE STORE-03-05-900']);
  assert.ok(later.includes('MADEUP OTHER STRANGE-03-05-1900') && later.includes('MADEUP STRANGE STORE-03-05-900'));
});

// 귀가 먹지 않게(지안 12-31): 거래가 적은 카드, 큰 정기 결제가 있는 카드, 오래 안 쓴 카드에서도 처음 가게 $900 이 울린다
const hit900 = (txs, date) => scoreCard([...txs, { id: 'big900', date, name: 'MADEUP STRANGE STORE', amount: 900 }]).some(a => a.id === 'big900');
test('거래 5건뿐인 카드: 처음 가게 $900 울림', () => {
  const txs = [1, 3, 5, 7, 9].map(i => day(`01-0${i}`, `MADEUP SHOP ${'ABCDE'[(i - 1) / 2]}X`, 20 + i));
  assert.ok(hit900(txs, '2026-01-12'));
});
test('큰 정기 결제가 있는 카드: 처음 가게 $900 울림, 정기 결제 자체는 안 울림', () => {
  const txs = filler();
  for (const m of ['01', '02', '03', '04']) txs.push(day(`${m}-05`, 'MADEUP RENT CO', 2400));
  for (let i = 1; i <= 25; i++) txs.push(day(`02-${String(i).padStart(2, '0')}`, 'MADEUP GROCER', 30 + i));
  assert.ok(hit900(txs, '2026-04-10'));
  assert.ok(!scoreCard(txs).some(a => a.id.startsWith('MADEUP RENT CO') && a.date > '2026-01-05')); // 첫 달은 처음 가게 $500↑이라 울림(실제로는 기준점이 덮음), 그 뒤 달은 안 울림
});
test('오래 안 쓴 카드: 반년 뒤 처음 가게 $900 울림', () => {
  assert.ok(hit900(filler(), '2026-07-20'));
});
test('늘 쓰던 가게 큰돈: 그 가게 최고의 3배이면서 $500 이상이면 울림, 아니면 안 울림', () => {
  const txs = filler();
  const got = x => scoreCard([...txs, day('03-01', 'MADEUP GROCER', x)]).some(a => a.id === `MADEUP GROCER-03-01-${x}`);
  assert.ok(got(600)); assert.ok(!got(480));
});

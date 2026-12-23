'use strict';
// 지어낸 거래로 하루 확인의 흐름만 시험한다(은행·폰에 닿지 않음)
const test = require('node:test');
const assert = require('node:assert');
const { runDaily } = require('../server/daily.js');

const tx = (id, date, name, amount, more = {}) => ({ id, accountId: 'a', date, name, merchant: '', amount, pending: false, ...more });
const base = [tx('b1', '2026-01-01', 'POWER CO', 120), tx('b2', '2026-03-25', 'POWER CO', 120)];
const odd = tx('odd', '2026-04-01', 'ZELLE TO NEW MAN', 900);
function world(over = {}) {
  const w = { state: { ownNames: [], checked: ['b1', 'b2'] }, today: '2026-04-02', sent: [], logs: [], list: base, subs: 1, ok: true,
    sync: async () => ({ relink: [] }), bankUpdates: async () => ['2026-04-02T08:00:00Z'],
    transactions: () => w.list, phones: () => w.subs, save: s => { w.saved = JSON.stringify(s); }, log: t => w.logs.push(t),
    send: async m => { if (w.ok && w.subs) w.sent.push(m.body); return { subs: w.subs, sent: w.ok ? w.subs : 0 }; }, ...over };
  return w;
}
const FAIL = '오늘은 확인하지 못했어요', ONE = '평소와 다른 출금이 1건 있어요';

test('첫 실행은 기준점만 잡고 조용하다', async () => {
  const w = world({ state: { ownNames: [] }, list: [...base, odd] });
  assert.equal((await runDaily(w)).code, 0);
  assert.equal((await runDaily(w)).code, 0);
  assert.deepEqual(w.sent, []);
});
test('새 거래는 한 번만 울리고, 아무 일 없으면 조용하다', async () => {
  const w = world();
  await runDaily(w); assert.deepEqual(w.sent, []);
  w.list = [...base, odd];
  await runDaily(w); await runDaily(w);
  assert.deepEqual(w.sent, [ONE]);
});
test('알림을 못 보냈으면 다음에 다시 보낸다', async () => {
  const w = world({ list: [...base, odd], ok: false });
  assert.equal((await runDaily(w)).code, 2);
  w.ok = true;
  assert.equal((await runDaily(w)).code, 0);
  assert.deepEqual(w.sent, [ONE]);
});
test('확정 안 된 거래는 확정된 뒤에 한 번 울린다', async () => {
  const w = world({ list: [...base, { ...odd, pending: true }] });
  await runDaily(w); assert.deepEqual(w.sent, []);
  w.list = [...base, { ...odd, id: 'odd2' }];
  await runDaily(w); assert.deepEqual(w.sent, [ONE]);
});
test('뒤늦게 들어온 오래된 거래로는 울리지 않는다', async () => {
  const w = world({ list: [...base, odd], today: '2026-04-30', bankUpdates: async () => ['2026-04-30T08:00:00Z'] });
  await runDaily(w); assert.deepEqual(w.sent, []);
});
test('은행에 닿지 않으면 하루 한 번만 알린다', async () => {
  const w = world({ sync: async () => { throw new Error('x'); } });
  assert.equal((await runDaily(w)).code, 1); await runDaily(w);
  assert.deepEqual(w.sent, [FAIL]);
  w.today = '2026-04-03'; await runDaily(w);
  assert.deepEqual(w.sent, [FAIL, FAIL]);
});
test('은행 한 곳이 끊기거나 자료가 멈춰도 알리고, 나머지 은행은 계속 본다', async () => {
  for (const over of [{ sync: async () => ({ relink: [{}] }) }, { bankUpdates: async () => ['2026-04-02T08:00:00Z', '2026-03-20T08:00:00Z'] }, { bankUpdates: async () => [null] }]) {
    const w = world({ ...over, list: [...base, odd] });
    assert.equal((await runDaily(w)).code, 1);
    assert.deepEqual(w.sent, [ONE, FAIL]);
  }
});
test('폰 등록이 사라지면 조용한 날에도 남긴다', async () => {
  const w = world({ subs: 0 });
  const r = await runDaily(w);
  assert.equal(r.code, 3); assert.equal(r.status.phones, 0);
  assert.ok(w.logs.some(t => t.includes('등록이 사라짐')));
});
test('기록에 금액·받는 곳이 남지 않는다', async () => {
  const w = world({ list: [...base, odd] });
  const r = await runDaily(w);
  assert.ok(!/900|NEW MAN|ZELLE/i.test(w.logs.join() + JSON.stringify(r.status)));
});
test('집을 아는 통장이면 알림에 집 이름과 건수를 붙인다', async () => {
  const w = world({ list: [...base, odd], accountHomes: () => ({ a: '아버님 댁' }) });
  await runDaily(w);
  assert.deepEqual(w.sent, ['평소와 다른 출금이 1건 있어요 (아버님 댁 1건)']);
});

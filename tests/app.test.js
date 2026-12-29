'use strict';
// PC 앱 화면 시험 — 12-28 밤 '처음 쓰는 길' 점검에서 찾은 버그들. 지어낸 자료만.
const test = require('node:test');
const assert = require('node:assert');
const H = require('./app-harness.js');
const P = require('../server/phone-status.js');

const base = "db=withHomes(emptyData()); db.accounts=[{id:'a',home:'me',name:'통장'}];";
const bill = o => `db.bills.push(Object.assign({id:'b',vendor:'X',kind:'전기',accountId:'a',home:'me',method:'auto',amountMin:'',amountMax:'',active:true},${JSON.stringify(o)}));`;

test('2주마다: "나감" 취소가 실제 기록을 지운다, 일부만 나간 달도 마지막 기록을 취소할 수 있다', () => {
  const a = H('2026-12-28');
  a.run(base + bill({ every: 14, anchor: '2026-12-01', dueDay: 1, since: '2026-12', addedOn: '2026-12-01' }));
  a.run("for (const d of ['2026-12-01','2026-12-15','2026-12-29']) db.payments.push({billId:'b',month:'2026-12',paidDate:d,amount:10})");
  a.run("screenCheck('b','2026-12')"); a.els.undo.onclick();
  assert.equal(a.run('db.payments.length'), 2);
  a.run("db.payments.length=1; screenCheck('b','2026-12')");
  assert.ok(a.els.view.innerHTML.includes('id="undo"'), '일부만 나간 달에도 취소 단추');
  a.els.undo.onclick();
  assert.equal(a.run('db.payments.length'), 0);
});

test('지난 기록: 말일 예정이 아직 기다리는 중이면 "모두 나감"이라고 하지 않는다', () => {
  const a = H('2027-01-02');
  a.run(base + bill({ dueDay: 31, since: '2026-12', addedOn: '2026-12-01' }) + 'screenHistory()');
  const row = a.view().match(/2026년 12월 나감.{0,40}/)[0];
  assert.ok(!row.includes('모두 나감'), row);
  assert.match(row, /아직 1/);
});

test('2주마다: 앱에 넣기 전 회차는 "확인", 넣은 뒤 회차가 지나면 "안 나감"(앱·폰 같게)', () => {
  const a = H('2026-12-28');
  a.run(base + bill({ every: 14, anchor: '2026-12-06', dueDay: 6, since: '2026-12', addedOn: '2026-12-10' }));
  assert.equal(a.run("statusOf(db.bills[0],'2026-12').key"), 'missed'); // 12-20 은 넣은 뒤인데 안 나감
  const b = H('2026-12-28');
  b.run(base + bill({ every: 14, anchor: '2026-12-12', dueDay: 12, since: '2026-12', addedOn: '2026-12-28' }));
  const s = JSON.parse(b.run("JSON.stringify(statusOf(db.bills[0],'2026-12'))"));
  assert.equal(s.before, true); assert.match(s.label, /확인/);
  const ph = P.build(JSON.parse(b.run('JSON.stringify(db)')), [], '2026-12-28').items[0];
  assert.equal(ph.before, true);
  const ph2 = P.build(JSON.parse(a.run('JSON.stringify(db)')), [], '2026-12-28').items[0];
  assert.equal(ph2.key, 'missed');
});

test('하나뿐인 항목을 목록에서 빼도 지난 기록은 남는다', () => {
  const a = H('2026-12-28');
  a.run(base + bill({ dueDay: 5, since: '2026-10', active: false }) + "db.payments.push({billId:'b',month:'2026-11',paidDate:'2026-11-05',amount:50}); screenHistory()");
  const v = a.view();
  assert.ok(!v.includes('아직 지난 기록이 없어요'), v.slice(0, 200));
  assert.match(v, /2026년 11월/);
  a.run("screenMonth('2026-11')");
  assert.match(a.view(), /전기/);
});

test('해마다 항목만 있고 이번 달 차례가 아니면 "등록한 항목이 없어요" 대신 "이번 달에 나갈 항목은 없어요"', () => {
  const a = H('2026-12-28');
  a.run(base + bill({ dueDay: 5, since: '2026-12', months: [3] }) + 'screenMonth(thisMonth())');
  const v = a.view();
  assert.ok(!v.includes('등록한 항목이 없어요') && !/나감 0/.test(v), v.slice(0, 200));
  assert.match(v, /이번 달에 나갈 항목은 없어요/);
});

test('지난 달 확인 화면에서 다음 달 초에 늦게 나간 날도 고를 수 있다', () => {
  const a = H('2027-01-02');
  a.run(base + bill({ dueDay: 31, since: '2026-12', addedOn: '2026-12-01' }) + "screenCheck('b','2026-12')");
  const opts = [...a.els.view.innerHTML.matchAll(/option value="(\d{4}-\d\d-\d\d)"/g)].map(m => m[1]);
  assert.equal(opts[0], '2027-01-02');
  assert.ok(opts.includes('2026-12-01'));
});

test('지난 달에 안 나간 것은 이번 달 화면에 한 줄 — 0건이면 안 보이고, 모르는 것·기다리는 수표는 세지 않는다', () => {
  const a = H('2027-01-05');
  a.run(base + bill({ dueDay: 31, since: '2026-12', addedOn: '2026-12-01' }) + 'screenMonth(thisMonth())');
  assert.match(a.view(), /지난 달 안 나감 1 — 눌러서 보기/);
  assert.ok(a.els.view.innerHTML.includes('href="#/month/2026-12"'));
  a.run("db.payments.push({billId:'b',month:'2026-12',paidDate:'2027-01-02',amount:null}); screenMonth(thisMonth())");
  assert.ok(!a.view().includes('지난 달 안 나감'), '나갔으면 줄이 없다');
  const b = H('2027-01-05'); // 앱에 넣기 전 날짜 → 모름
  b.run(base + bill({ dueDay: 3, since: '2026-12', addedOn: '2026-12-20' }) + 'screenMonth(thisMonth())');
  assert.ok(!b.view().includes('지난 달 안 나감'));
  const c = H('2027-01-05'); // 수표는 한 달 기다린다
  c.run(base + bill({ dueDay: 20, method: 'check', since: '2026-12', addedOn: '2026-12-01' }) + 'screenMonth(thisMonth())');
  assert.ok(!c.view().includes('지난 달 안 나감'));
});

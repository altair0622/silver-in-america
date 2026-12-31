'use strict';
// 폰 결과 한 장 — 지어낸 목록·거래로만 시험한다
const test = require('node:test');
const assert = require('node:assert');
const { build, slimCopy } = require('../server/phone-status.js');
const { render } = require('../server/bills-page.js');

const tx = (id, date, name, amount, more = {}) => ({ id, accountId: 'acc1', date, name, merchant: '', amount, pending: false, mask: '1111', category: '', ...more });
const copy = {
  graceDays: 3,
  accounts: [{ id: 'a1', last4: '1111' }],
  bills: [
    { id: 'pw', vendor: 'Georgia Power', kind: '전기', method: 'auto', dueDay: 5, accountId: 'a1', amountMin: 120 },
    { id: 'wt', vendor: 'City Water', kind: '수도', method: 'auto', dueDay: 2, accountId: 'a1' },
    { id: 'ph', vendor: 'T-Mobile', kind: '휴대폰', method: 'card', dueDay: 20 },
    { id: 'hoa', vendor: 'Oak HOA', kind: '집 관리', method: 'check', dueDay: 1, months: [12], accountId: 'a1', amountMin: 1000 },
    { id: 'tax', vendor: 'County Tax', kind: '집', method: 'check', dueDay: 15, months: [10] },
    { id: 'gas', vendor: 'Gas South', kind: '가스', method: 'auto', dueDay: 8, accountId: 'a1' },
  ],
  payments: [{ billId: 'gas', month: '2026-12', paidDate: '2026-12-08', txId: 'g1' }],
};
const txs = [
  tx('p1', '2026-12-05', 'GEORGIA POWER BILL', 131.2),
  tx('c1', '2026-12-09', 'Check #1201', 1050),
];

test('나감·아직·안 나감·수표 확인·가끔 돈을 가른다', () => {
  const r = build(copy, txs, '2026-12-16');
  const by = Object.fromEntries(r.items.map(i => [i.vendor, i.key]));
  assert.equal(by['Georgia Power'], 'paid');   // 은행 거래로 맞춤
  assert.equal(by['Gas South'], 'paid');       // 앱에서 누른 기록
  assert.equal(by['City Water'], 'missed');    // 12-02 + 3일 지남, 거래 없음
  assert.equal(by['T-Mobile'], 'wait');
  assert.match(r.items.find(i => i.vendor === 'T-Mobile').detail, /카드/);
  assert.equal(by['Oak HOA'], 'pick');         // 수표 출금이 보임 → 사람이 고름
  assert.deepEqual(r.later.map(x => [x.vendor, x.next]), [['County Tax', '내년 10월']]);
  assert.equal(r.items[0].key, 'missed');      // 안 나감이 맨 위
  assert.deepEqual(r.counts, { paid: 2, pick: 1, wait: 1, missed: 1 });
});

test('결과에는 계좌·거래 이름이 없고, 금액은 1년 보기에만 있다', () => {
  const r = build(copy, txs, '2026-12-16');
  const { years, history, list, ...rest } = r; // 금액은 1년·지난 기록·설정 탭에만
  const json = JSON.stringify(rest);
  for (const bad of ['1111', 'Check #', 'GEORGIA POWER BILL', 'acc1', '"p1"']) assert.ok(!JSON.stringify({ years, history, list }).includes(bad), bad);
  for (const bad of ['131', '1050', '1000', '1111', 'Check #', 'GEORGIA POWER BILL', '$', 'acc1', 'p1']) assert.ok(!json.includes(bad), bad);
  // 화면 글자(색 코드 같은 CSS 는 빼고)
  const text = render({ ...r, at: '2026-12-16T14:00:00Z', bankOk: true }).replace(/<style>[\s\S]*<\/style>/, '').split('id="year"')[0];
  for (const bad of ['131', '1050', '1111', 'Check #', 'GEORGIA POWER BILL', '$']) assert.ok(!text.includes(bad), bad);
});

test('앱 목록은 필요한 것만 남기고, 샘플은 받지 않는다', () => {
  const s = slimCopy({ ...copy, familyNote: '비밀 메모', bills: [{ ...copy.bills[0], memo: '메모' }], payments: [{ billId: 'pw', month: '2026-12', paidDate: '2026-12-05', amount: 131, note: 'GEORGIA', txId: 'p1' }] });
  assert.ok(!JSON.stringify(s).includes('메모'));
  assert.equal(s.payments[0].amount, 131); // 1년 예상에 씀
  assert.equal(s.payments[0].note, undefined);
  assert.throws(() => slimCopy({ ...copy, sample: true }));
});

test('결과가 없을 때와 은행 확인 실패를 알려 준다', () => {
  assert.match(render(null), /아직 결과가 없어요/);
  assert.match(render({ ...build(copy, txs, '2026-12-16'), bankOk: false, at: '2026-12-16T14:00:00Z' }), /확인하지 못했어요/);
  assert.ok(!render({ ...build({ ...copy, bills: [{ id: 'x', vendor: '<script>', kind: '기타', dueDay: 1 }] }, [], '2026-12-16'), bankOk: true }).includes('<script>'));
});

test('안 나간 것이 맨 위, 아직·나감은 접혀 있다', () => {
  const st = { ...build(copy, txs, '2026-12-16'), bankOk: true, at: '2026-12-16T14:00:00Z' };
  const html = render(st);
  const iAlert = html.indexOf('나갔어야 하는데 안 나감 1개');
  assert.ok(iAlert > 0 && iAlert < html.indexOf('<details>'));
  assert.ok(html.indexOf('확인해 주세요') < html.indexOf('<details>'));
  const calm = render({ ...st, items: st.items.filter(i => i.key !== 'missed'), counts: { ...st.counts, missed: 0 } });
  assert.match(calm, /늦은 것 없어요/);
});

test('안 나감 카드에 이유 한 줄, 시각은 오전·오후로', () => {
  const st = { ...build(copy, txs, '2026-12-16'), bankOk: true, at: '2026-12-17T14:00:00Z', bankAt: '2026-12-17T14:00:00Z' };
  assert.ok(st.items.find(i => i.key === 'missed').reason);
  const html = render(st);
  assert.match(html, /왜\? /);
  assert.match(html, /(오전|오후) \d+시/);
  assert.ok(!/\b[AP]M\b/.test(html));
});

test('집이 둘 이상이면 맨 위에서 고르고, 카드에는 집 이름을 안 붙인다', () => {
  const two = { ...copy, homes: [{ id: 'me', name: '우리 집' }, { id: 'dad', name: '아버님 댁' }],
    bills: copy.bills.map((b, i) => ({ ...b, home: i % 2 ? 'dad' : 'me' })) };
  const html = render({ ...build(two, txs, '2026-12-16'), bankOk: true, at: '2026-12-17T14:00:00Z' });
  assert.match(html, />아버님 댁<\/a>/);
  assert.ok(!html.includes('class="home"'));
  const one = render({ ...build({ ...two, bills: two.bills.map(b => ({ ...b, home: 'me' })) }, txs, '2026-12-16'), bankOk: true, at: '2026-12-17T14:00:00Z' });
  assert.ok(!one.includes('class="home"'));
  assert.deepEqual(slimCopy(two).homes, two.homes);
});

test('폰에도 집 고르기와 앞으로 6개월(전부 보기 기본 / 큰돈만)', () => {
  const two = { ...copy, homes: [{ id: 'me', name: '우리 집' }, { id: 'dad', name: '아버님 댁' }],
    bills: [...copy.bills, { id: 'd1', vendor: 'Dad Power', kind: '전기', method: 'auto', dueDay: 3, home: 'dad', amountMin: 80 }] };
  const st = { ...build(two, txs, '2026-12-16'), bankOk: true, at: '2026-12-16T14:00:00Z' };
  assert.equal(st.years.me.rows.length, 12);
  assert.equal(st.years.me.rows[0].g.big, 1000);           // 12월 HOA(가끔 큰돈)
  assert.equal(st.years.dad.rows[0].g.bills, 80);
  const me = render(st, new URLSearchParams(''));
  assert.match(me, /class="on" href="\?home=me/);         // 처음엔 첫 집
  assert.ok(!me.includes('Dad Power') && me.includes('City Water'));
  assert.match(render(st, new URLSearchParams('tab=history')), /<h2 id="year">앞으로 6개월<\/h2>/);
  const dad = render(st, new URLSearchParams('tab=history&home=dad'));
  assert.ok(render(st, new URLSearchParams('home=dad')).includes('Dad Power') && !dad.includes('City Water'));
  assert.match(dad, /<p class="m-head"><b>이번 달 \(12월\)<\/b><b>\$80<\/b>/);
  assert.ok(!render(st, new URLSearchParams('home=<x>&m=99')).includes('<x>'));
});

test('폰에도 아래 탭 셋 — 지난 기록 금액표, 설정은 보기만', () => {
  const pays = [...copy.payments, { billId: 'pw', month: '2026-11', paidDate: '2026-11-05', txId: 'x', amount: 140 }];
  const st = { ...build({ ...copy, payments: pays }, txs, '2026-12-16'), bankOk: true, at: '2026-12-16T14:00:00Z' };
  const now = render(st, new URLSearchParams(''));
  assert.match(now, /<nav class="tabs"/);
  assert.match(now, /aria-current="page">이번 달</);
  const hist = render(st, new URLSearchParams('tab=history'));
  assert.match(hist, /달별 금액/);
  assert.match(hist, /\$140/);                   // 11월 전기
  assert.match(hist, /aria-current="page">지난 기록</);
  const list = render(st, new URLSearchParams('tab=list'));
  assert.match(list, /보기만/);
  assert.match(list, /매월 5일 · 자동이체/);
  for (const bad of ['<form', '<input', '<button', '<script', '1111']) assert.ok(!(now + hist + list).includes(bad), bad);
});
test('등록하기 전 예정일은 빨강이 아니라 확인으로 (첫 항목이 바로 빨강이면 포기 — 서연 12-24)', () => {
  const c = { graceDays: 3, accounts: [], bills: [{ id: 'nw', vendor: 'New Power', kind: '전기', method: 'auto', dueDay: 1, addedOn: '2026-12-20' }], payments: [] };
  const it = build(c, [], '2026-12-24').items[0];
  assert.equal(it.key, 'wait');
  assert.match(it.label, /확인/);
  const old = build({ ...c, bills: [{ ...c.bills[0], addedOn: undefined }] }, [], '2026-12-24').items[0];
  assert.equal(old.key, 'missed'); // 날짜를 모르는 예전 항목은 그대로
  assert.equal(slimCopy({ bills: c.bills }).bills[0].addedOn, '2026-12-20');
});
test('회사 이름이 비어도 "보험 — "처럼 끊긴 이름이 안 나온다', () => {
  const c = { graceDays: 3, accounts: [], bills: [{ id: 'i', vendor: '', kind: '보험', method: 'auto', dueDay: 28 }], payments: [] };
  const it = build(c, [], '2026-12-10').items[0];
  assert.equal(it.name, '보험');
  assert.ok(!/—\s*$/.test(it.name));
});
test('모르는 것은 모른다고: 금액이 하나도 없으면 $0 대신 안내, 앱에 넣기 전 날짜는 "확인"으로 따로 센다 (태오 12-26)', () => {
  const c = { graceDays: 3, accounts: [], bills: [{ id: 'nw', vendor: '', kind: '전기', method: 'auto', dueDay: 1, addedOn: '2026-12-20' }], payments: [] };
  const st = { ...build(c, [], '2026-12-24'), bankOk: true, at: '2026-12-24T14:00:00Z' };
  assert.equal(st.items[0].before, true);
  const now = render(st), hist = render(st, { tab: 'history' });
  assert.match(now, /확인 1/);
  assert.match(hist, /보통 금액을 적으면/);
  assert.ok(!/매달 약 \$0/.test(hist));
  const some = { ...c, bills: [...c.bills, { id: 'w', vendor: '', kind: '수도', method: 'auto', dueDay: 9, amountMin: 50, amountMax: 50 }] };
  assert.match(render({ ...build(some, [], '2026-12-24'), bankOk: true, at: '2026-12-24T14:00:00Z' }, { tab: 'history' }), /적어 둔 것만 더해 매달 약 \$50/);
});
test('지난 기록: 금액이 없으면 "전부 보기" 막대·"합계 $0"을 안 그린다, 일부면 "적어 둔 것만" (지안 12-26)', () => {
  const none = { graceDays: 3, accounts: [], bills: [{ id: 'e', vendor: '', kind: '전기', method: 'auto', dueDay: 5, since: '2026-11', addedOn: '2026-11-20' }], payments: [] };
  const st = { ...build(none, [], '2026-12-24'), bankOk: true, at: '2026-12-24T14:00:00Z' };
  const all = render(st, { tab: 'history', y: 'all', m: '0' });
  assert.ok(!/\$0/.test(all) && !/class="m-col/.test(all), 'no bars / $0');
  assert.ok(!all.includes('전부 보기'), 'no toggle when nothing to toggle');
  const some = { ...none, bills: [...none.bills, { id: 'w', vendor: '', kind: '수도', method: 'auto', dueDay: 9, amountMin: 50, amountMax: 50 }] };
  const all2 = render({ ...build(some, [], '2026-12-24'), bankOk: true, at: '2026-12-24T14:00:00Z' }, { tab: 'history', y: 'all', m: '1' });
  assert.match(all2, /적어 둔 것만 더해 매달 약 \$\d+[\s\S]*앞으로 1년, 매달 나가는 항목의 한 달 평균/);
});
test('달별 금액 표: 앱에 넣기 전 날짜는 "확인", 합계는 $0 대신 "확인" (지안 12-26 재현: 11월에 넣은 전기)', () => {
  const c = { graceDays: 3, accounts: [], bills: [{ id: 'e', vendor: '', kind: '전기', method: 'auto', dueDay: 5, since: '2026-11', addedOn: '2026-11-20' }], payments: [] };
  const st = build(c, [], '2026-12-24');
  const hs = Object.values(st.history)[0];
  const nov = hs.months.indexOf('2026-11');
  assert.equal(hs.groups[0].rows[0].cells[nov].t, '확인');
  assert.equal(hs.checks[nov], 1);
  const page = render({ ...st, bankOk: true, at: '2026-12-24T14:00:00Z' }, { tab: 'history' });
  assert.ok(!page.includes('$0'), 'no $0 total');
  assert.match(page, /—<small class="chk">1개 확인<\/small>/);
});

test('폰에도 지난 달 안 나감 한 줄 — 은행에서 맞으면·넣기 전 날짜면·0건이면 안 보임', () => {
  const c = { graceDays: 3, accounts: [{ id: 'a1', last4: '1111' }], payments: [],
    bills: [{ id: 'pw', vendor: 'Georgia Power', kind: '전기', method: 'auto', dueDay: 31, accountId: 'a1', since: '2026-12', addedOn: '2026-12-01' },
      { id: 'wt', vendor: 'City Water', kind: '수도', method: 'auto', dueDay: 2, accountId: 'a1', since: '2026-12', addedOn: '2026-12-10' }] };
  const r = build(c, [], '2027-01-05');
  assert.deepEqual(r.prevMissed.map(i => i.name), ['전기']);
  const html = render({ ...r, bankOk: true, at: '2027-01-05T14:00:00Z' });
  assert.match(html, /지난 달 안 나감 1 — 눌러서 보기/);
  assert.equal(build(c, [tx('p9', '2026-12-31', 'GEORGIA POWER BILL', 120)], '2027-01-05').prevMissed.length, 0);
  assert.doesNotMatch(render({ ...build({ ...c, bills: [c.bills[1]] }, [], '2027-01-05'), bankOk: true, at: '2027-01-05T14:00:00Z' }), /지난 달 안 나감/);
});

// 12-30 수도: 은행 거래 이름은 그대로인데 Plaid 상호만 다른 이름으로 바뀐 달 — 지어낸 자료
test('상호가 바뀌어도 은행 이름(숫자 뺀 것)·분류가 같으면 같은 항목으로 나감', () => {
  const W = 'RENT_AND_UTILITIES_WATER';
  const c = { homes: [{ id: 'me', name: '우리 집' }], accounts: [{ id: 'a1', last4: '1111', home: 'me' }], payments: [],
    bills: [{ id: 'w', vendor: 'Town Water Works', bankMatch: 'town water works', category: W, kind: '수도', method: 'auto', dueDay: 21, accountId: 'a1', home: 'me' },
      { id: 'tax', vendor: 'Town Tax Office', bankMatch: 'town tax office', category: 'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT', kind: '세금', method: 'auto', dueDay: 21, accountId: 'a1', home: 'me' }] };
  const old = (id, d) => tx(id, d, `TOWN GOV WTRWORKS ${id}99 HOLDER`, 60, { merchant: 'Town Water Works', category: W });
  const list = [old('o1', '2026-10-21'), old('o2', '2026-11-20'),
    tx('n1', '2026-12-22', 'TOWN GOV WTRWORKS 123 HOLDER', 62, { merchant: 'Town Government', category: W }),
    // 같은 관청 다른 은행 이름·다른 분류는 수도로 안 잡힘
    tx('x1', '2026-12-21', 'TOWN GOV TAXOFFICE 555', 500, { merchant: 'Town Government', category: 'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT' })];
  const st = build(c, list, '2026-12-30');
  const w = st.items.find(i => i.id === 'w');
  assert.equal(w.key, 'paid'); assert.match(w.detail, /12월 22일/);
  assert.notEqual(st.items.find(i => i.id === 'tax').key, 'paid'); // 세금 항목은 이름이 안 맞아 그대로
});

test("'안 나감' 전에: 같은 분류에 금액 비슷한 출금이 있으면 '이걸로 보여요, 확인해 주세요'", () => {
  const W = 'RENT_AND_UTILITIES_WATER';
  const c = { homes: [{ id: 'me', name: '우리 집' }], accounts: [{ id: 'a1', last4: '1111', home: 'me' }],
    payments: [{ billId: 'w', month: '2026-11', paidDate: '2026-11-20', amount: 60 }],
    bills: [{ id: 'w', vendor: 'Town Water Works', bankMatch: 'town water works', category: W, kind: '수도', method: 'auto', dueDay: 21, accountId: 'a1', home: 'me' }] };
  const look = build(c, [tx('n1', '2026-12-22', 'SOMETHING NEW 1', 64, { category: W })], '2026-12-30').items[0];
  assert.deepEqual([look.key, /이걸로 보여요/.test(look.detail)], ['pick', true]);
  // 금액이 너무 다르거나 분류가 다르면 그대로 '안 나감'
  assert.equal(build(c, [tx('n1', '2026-12-22', 'SOMETHING NEW 1', 400, { category: W })], '2026-12-30').items[0].key, 'missed');
  assert.equal(build(c, [tx('n1', '2026-12-22', 'SOMETHING NEW 1', 64, { category: 'GENERAL_MERCHANDISE' })], '2026-12-30').items[0].key, 'missed');
});

test("은행 자료가 마감보다 앞에서 끊겼으면 '안 나감' 대신 '은행 자료가 ○일까지예요'", () => {
  const c = { homes: [{ id: 'me', name: '우리 집' }], accounts: [{ id: 'a1', last4: '1111', home: 'me' }], payments: [],
    bills: [{ id: 'car', vendor: 'Some Auto Loan', kind: '자동차', method: 'auto', dueDay: 26, accountId: 'a1', home: 'me' }] };
  const late = build(c, [], '2026-12-31', { dataThrough: { 1111: '2026-12-27' } }).items[0];
  assert.deepEqual([late.key, /은행 자료가 12월 27일까지예요/.test(late.detail)], ['wait', true]);
  assert.equal(build(c, [], '2026-12-31', { dataThrough: { 1111: '2026-12-30' } }).items[0].key, 'missed'); // 자료가 마감 뒤까지 있으면 그대로
  assert.equal(build(c, [], '2026-12-31').items[0].key, 'missed');
});

test("Bilt 칸: 'Bilt' 이름의 모기지 항목은 카드값이 아니라 '집 대출 (통장에서)'", () => {
  const { render } = require('../server/bills-page.js');
  const st = { ...build({ homes: [{ id: 'me', name: '우리 집' }], accounts: [], payments: [], bills: [] }, [], '2026-12-30'), bankOk: true, at: '2026-12-30T14:00:00Z' };
  st.items = [{ id: 'm', name: '모기지', vendor: 'Bilt Card', group: '집', key: 'paid', label: '✓ 나감', detail: '12월 1일 나감', homeId: 'me' }];
  const v = { recheck: false, source: 'auto', cycleEnd: '2027-01-06', daysLeft: 7, checked: '2026-12-30', living: 'ok', housing: 'waiting' };
  const h = render(st, { home: 'me' }, v);
  assert.match(h, /집 대출 \(통장에서\)<\/b><span class="d">12월 1일 나감/); assert.doesNotMatch(h.split('Bilt 카드')[1], /<b>카드값<\/b>/);
});

test('앞으로 6개월(B안): 전부 보기 기본·왼쪽, 위 상자 = 고른 달(합 = 합계), 여섯 달 세로 막대에 합계·큰돈 이름, 큰돈만은 큰돈만 + 그 뒤 한 줄', () => {
  const g = (big = 0, bills = 420) => ({ home: 2400, loan: 900, bills, big });
  const yms = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11'];
  const rows = yms.map(ym => ({ ym, g: g(), bigs: [] }));
  rows[0] = { ym: '2026-12', g: g(900), bigs: [{ name: 'TAXCO', v: 900 }] };
  rows[3] = { ym: '2027-03', g: g(400, 440), bigs: [{ name: 'HOA DUES LONG NAME', v: 260 }, { name: 'PEST', v: 140 }] }; // 큰돈 둘
  rows[8] = { ym: '2027-08', g: g(300), bigs: [{ name: 'LATERCO', v: 300 }] };              // 여섯 달 뒤
  const st = { ...build(copy, txs, '2026-12-16'), bankOk: true, at: '2026-12-16T14:00:00Z' };
  st.years = { me: { avg: 3722, rows, noAmt: [] } };
  const all = render(st, new URLSearchParams('tab=history'));
  assert.match(all, /<div class="seg"><a class="on" href="[^"]*">전부 보기<\/a><a class="" href="[^"]*y=big[^"]*">큰돈만<\/a>/);
  // 위 상자: 이번 달, 묶음 금액의 합 = 합계, 큰돈 이름, 없는 묶음은 줄 없음
  const box = all.split('<div class="m-box"')[1].split('<div class="m-cols">')[0];
  assert.match(box, /이번 달 \(12월\)<\/b><b>\$4,620/);
  const legs = [...box.matchAll(/<p class="m-leg yg-\w+"><span>.*?<\/span><span>\$([\d,]+)<\/span>/g)].map(m => Number(m[1].replace(/,/g, '')));
  assert.equal(legs.reduce((a, b) => a + b, 0), 4620);
  assert.match(box, /가끔 큰돈 · TAXCO/);
  assert.equal((all.match(/class="m-col[ "]/g) || []).length, 6);                  // 여섯 달만
  // 이름은 첫 낱말, 둘이면 '외 1' 아랫줄, 금액은 정확한 값과 칸이 좁을 때 쓸 짧은 값 둘 다(CSS 가 고름)
  assert.match(all, /<span class="m-name" title="HOA DUES LONG NAME, PEST">HOA<small>외 1<\/small><\/span><b class="m-amt a6"><span class="full">\$4,140<\/span><span class="short">\$4\.1k<\/span><\/b>/);
  assert.match(all, /<small>2027<\/small>1월/);                                // 해가 바뀌는 달
  assert.doesNotMatch(all, /그 뒤:/);
  // 막대를 누르면(m=3) 상자가 그 달로
  assert.match(render(st, new URLSearchParams('tab=history&m=3')), /<p class="m-head"><b>2027년 3월<\/b><b>\$4,140<\/b>/);
  const big = render(st, new URLSearchParams('tab=history&y=big'));
  assert.match(big, /<a class="" href="[^"]*">전부 보기<\/a><a class="on"/);
  assert.match(big, /<span class="full">\$900<\/span>/); assert.match(big, /<span class="full">\$400<\/span>/);
  assert.equal((big.match(/<b class="m-amt /g) || []).length, 2);
  assert.match(big, /그 뒤: 8월 LATERCO \$300/);
  assert.match(big, /한 달에 약 \$3,722[\s\S]*앞으로 1년 평균/);
  // 여섯 달에 큰돈이 없으면 안내 + 그 뒤 줄은 그대로
  st.years.me = { avg: 3720, rows: rows.map((r, i) => (i === 8 ? r : { ym: r.ym, g: g(), bigs: [] })), noAmt: [] };
  const none = render(st, new URLSearchParams('tab=history&y=big'));
  assert.match(none, /앞으로 6개월 동안 가끔 나가는 큰돈이 없어요[\s\S]*그 뒤: 8월 LATERCO \$300/);
});

test('귀 확인 실패면 폰 화면 확인 줄에 한 줄(금액·이름 없음), 평소에는 아무것도 안 더함(지안 12-31)', () => {
  const st = { ...build(copy, txs, '2026-12-16'), bankOk: true, at: '2026-12-16T14:00:00Z' };
  assert.ok(!render(st).includes('확인에 문제가 있어요'));
  const bad = render({ ...st, earOk: false });
  assert.match(bad, /카드·통장 확인에 문제가 있어요/);
});

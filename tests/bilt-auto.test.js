'use strict';
// Bilt 자동 확인 — 지어낸 규칙·거래만(실제 규칙 파일의 금액은 쓰지 않는다). 12-30
const test = require('node:test');
const assert = require('node:assert');
const A = require('../server/bilt-auto.js');
const B = require('../server/bilt.js');

const rule = { cycle: { startDay: 7, endDay: 6 },
  classifyInThisOrder: [
    { kind: 'housingOffset', nameContains: ['RENT CHARGE ADJ'] },
    { kind: 'housing', nameContains: ['HOUSING PAY'] },
    { kind: 'feeOrInterest', nameContains: ['LATE FEE', 'INTEREST'] },
    { kind: 'cardPayment', nameContains: ['PAYMENT THANK YOU'] }],
  threshold: { expectedHousing: 1000, expectedLine: 250 },
  livingStatus: { stableMerchants: ['PHONECO', 'GYMCO'] },
  housingStatus: { minHousingAmount: 100 } };
let n = 0;
const t = (date, name, amount, more = {}) => ({ id: `x${++n}`, accountId: 'cc', date, name, merchant: '', amount, pending: false, ...more });
const lastHousing = [t('2026-11-30', 'HOUSING PAYMENT', 1000), t('2026-11-30', 'RENT CHARGE ADJ', -1000)];

test('주기는 7일 ~ 다음 달 6일, 처리된 날로 나눈다', () => {
  assert.deepEqual(A.cycleOf(rule, '2026-12-30'), { start: '2026-12-07', end: '2027-01-06' });
  assert.deepEqual(A.cycleOf(rule, '2027-01-06'), { start: '2026-12-07', end: '2027-01-06' });
  assert.deepEqual(A.cycleOf(rule, '2027-01-07'), { start: '2027-01-07', end: '2027-02-06' });
  const r = A.compute(rule, [...lastHousing, t('2026-12-06', 'SHOP', 900)], '2026-12-30');
  assert.equal(r.living, 'short'); // 12-06 은 지난 주기
});

test('상계 줄은 환불로 안 빼고, 카드값·수수료·처리 전·송금은 안 센다', () => {
  const r = A.compute(rule, [...lastHousing,
    t('2026-12-10', 'HOUSING PAYMENT', 1000), t('2026-12-10', 'RENT CHARGE ADJ', -1000),
    t('2026-12-11', 'PHONECO', 150), t('2026-12-12', 'GYMCO', 120),
    t('2026-12-13', 'PAYMENT THANK YOU', -2000), t('2026-12-14', 'LATE FEE', 40), t('2026-12-15', 'ZELLE TO BOB', 500),
    t('2026-12-16', 'BIG STORE', 600, { pending: true })], '2026-12-30');
  assert.deepEqual([r.living, r.housing], ['ok', 'posted']); // 270 ≥ 250 (상계 줄을 뺐다면 마이너스)
});

test('Plaid 처럼 상계 줄이 집 대출 이름에 음수로 와도 환불로 빼지 않는다', () => {
  const r = A.compute(rule, [t('2026-12-01', 'HOUSING PAYMENT', 1000), t('2026-12-01', 'HOUSING PAYMENT', -1000),
    t('2026-12-10', 'HOUSING PAYMENT', 1000), t('2026-12-10', 'HOUSING PAYMENT', -1000), t('2026-12-11', 'PHONECO', 300)], '2026-12-30');
  assert.deepEqual([r.living, r.housing], ['ok', 'posted']);
});

test('Plaid 카드값 납부 줄 이름이 그냥 "PAYMENT" 여도 환불로 빼지 않는다', () => {
  const base = [...lastHousing, t('2026-12-10', 'HOUSING PAYMENT', 1000), t('2026-12-11', 'PHONECO', 300)];
  assert.equal(A.compute(rule, [...base, t('2026-12-12', 'PAYMENT', -900)], '2026-12-30').living, 'ok');
  assert.equal(A.compute(rule, [...base, t('2026-12-12', 'SHOP PAYMENT REFUND', -200)], '2026-12-30').living, 'short'); // 진짜 환불은 뺌
});

test('환불될 수 있는 지출만으로 넘기면 아슬, 환불은 처리된 주기에서 뺀다', () => {
  const base = [...lastHousing, t('2026-12-10', 'HOUSING PAYMENT', 1000), t('2026-12-11', 'PHONECO', 100)];
  assert.equal(A.compute(rule, [...base, t('2026-12-12', 'SHOES', 200)], '2026-12-30').living, 'tight');
  assert.equal(A.compute(rule, [...base, t('2026-12-12', 'SHOES', 200), t('2026-12-20', 'SHOES REFUND', -200)], '2026-12-30').living, 'short');
});

test('집 대출: 아직이면 waiting, 지난 집 대출이 한 번도 안 보이면 unknown, 작은 줄만이면 posted 아님', () => {
  assert.equal(A.compute(rule, [...lastHousing], '2026-12-30').housing, 'waiting');
  assert.equal(A.compute(rule, [...lastHousing, t('2026-12-28', 'HOUSING PAYMENT', 1000, { pending: true })], '2026-12-30').housing, 'waiting');
  assert.equal(A.compute(rule, [t('2026-12-11', 'PHONECO', 100)], '2026-12-30').housing, 'unknown');
  assert.equal(A.compute(rule, [...lastHousing, t('2026-12-10', 'HOUSING PAYMENT', 1)], '2026-12-30').housing, 'waiting');
});

test('PayPal 처럼 애매한 것 때문에 답이 갈리면 unknown, 연결이 끊기면 둘 다 unknown', () => {
  const base = [...lastHousing, t('2026-12-10', 'HOUSING PAYMENT', 1000), t('2026-12-11', 'PHONECO', 200)];
  assert.equal(A.compute(rule, [...base, t('2026-12-12', 'PAYPAL *STORE', 100)], '2026-12-30').living, 'unknown');
  const r = A.compute(rule, base, '2026-12-30', 'broken');
  assert.deepEqual([r.living, r.housing, r.conn], ['unknown', 'unknown', 'broken']);
  const { detail, ...plain } = A.compute(rule, base, '2026-12-30');
  assert.ok(!JSON.stringify(plain).match(/1000|200|PHONECO/), '상태 결과(bilt-auto.json 에 가는 것)에 금액·가게 없음');
  assert.equal(detail.living, 200); // 금액은 detail 에만
});


test('집 대출 이름이 바뀌어도: RENT 분류나 같은 크기 음수 짝이 있으면 집 대출, 생활비에 안 넣음', () => {
  const life = [t('2026-12-11', 'PHONECO', 100)];
  // 이름은 "BILT REWARDS", 분류 RENT, 음수 짝 — 생활비로 들어가면 ok 로 부풀었을 것
  const r1 = A.compute(rule, [...lastHousing, ...life, t('2026-12-10', 'BILT REWARDS', 1000, { category: 'RENT_AND_UTILITIES_RENT' }),
    t('2026-12-10', 'PAYMENT - BILT HOUSING', -1000, { category: 'RENT_AND_UTILITIES_RENT' })], '2026-12-30');
  assert.deepEqual([r1.living, r1.housing], ['short', 'posted']);
  // 분류도 이름도 모르지만 음수 짝이 집 대출 이름
  const r2 = A.compute(rule, [...lastHousing, ...life, t('2026-12-10', 'NEW NAME CO', 1000), t('2026-12-11', 'PAYMENT - BILT HOUSING', -1000)], '2026-12-30');
  assert.deepEqual([r2.living, r2.housing], ['short', 'posted']);
  // 휴대폰 분류(RENT_AND_UTILITIES_TELEPHONE)는 집 대출이 아님
  const r3 = A.compute(rule, [...lastHousing, t('2026-12-11', 'PHONECO', 300, { category: 'RENT_AND_UTILITIES_TELEPHONE' })], '2026-12-30');
  assert.deepEqual([r3.living, r3.housing], ['ok', 'waiting']);
});

test('짝 없는 음수 집 대출 줄, 집 대출만큼 큰 정체 모를 줄이 있으면 넘겼다고 하지 않는다(unknown)', () => {
  const base = [...lastHousing, t('2026-12-10', 'HOUSING PAYMENT', 1000), t('2026-12-11', 'PHONECO', 300)];
  assert.equal(A.compute(rule, base, '2026-12-30').living, 'ok');
  assert.equal(A.compute(rule, [...base, t('2026-12-15', 'PAYMENT - BILT HOUSING', -1000)], '2026-12-30').living, 'unknown');
  assert.equal(A.compute(rule, [...base, t('2026-12-15', 'MYSTERY LLC', 950)], '2026-12-30').living, 'unknown');
});

test('주기 첫날 줄 때문에 답이 갈리면 조심스러운 쪽 + 표시', () => {
  const r = A.compute(rule, [...lastHousing, t('2026-12-10', 'HOUSING PAYMENT', 1000), t('2026-12-07', 'GYMCO', 300)], '2026-12-30');
  assert.deepEqual([r.living, r.edge], ['short', true]);
  assert.equal(A.compute(rule, [...lastHousing, t('2026-12-10', 'HOUSING PAYMENT', 1000), t('2026-12-08', 'GYMCO', 300)], '2026-12-30').edge, false);
});

const SJ = (o = {}) => ({ cycleStart: '2026-12-07', cycleEnd: '2027-01-06', checkedAt: '2026-12-30T10:31', living: 'tight', housing: 'waiting', autopayDate: null, ...o });
const AU = o => ({ cycleStart: '2026-12-07', cycleEnd: '2027-01-06', checkedAt: '2027-01-02T09:00', living: 'tight', housing: 'waiting', conn: 'ok', edge: false, ...o });

test('화면은 자동 값 기준: 집 대출이 찍히면 재윤 파일이 옛 waiting 이어도 ✓, 재윤 로그인 없이', () => {
  const { build } = require('../server/phone-status.js');
  const { render } = require('../server/bills-page.js');
  const st = { ...build({ graceDays: 3, homes: [{ id: 'me', name: '우리 집' }], accounts: [], payments: [], bills: [] }, [], '2027-01-03'), bankOk: true, at: '2027-01-03T14:00:00Z' };
  const v = B.judge(SJ(), '2027-01-03', AU({ living: 'ok', housing: 'posted', checkedAt: '2027-01-03T09:00' }));
  assert.equal(v.recheck, false);
  const box = render(st, { home: 'me' }, v).split('Bilt 카드')[1];
  assert.match(box, /생활비<\/b><\/div><span class="badge">✓ 됨/); assert.match(box, /집 대출<\/b><\/div><span class="badge">✓ 찍힘/);
  assert.match(box, /자동 확인 1월 3일/);
  // 마감 3일 전(1/3) 알림도 자동 값으로 — 다 됐으면 안 보냄(재윤 확인은 4일 전이지만)
  assert.equal(B.alertFor(v, '2027-01-03'), null);
  assert.match(B.alertFor(B.judge(SJ(), '2027-01-03', AU({ checkedAt: '2027-01-03T09:00' })), '2027-01-03').body, /집 대출·생활비 아직이에요/);
});

test('재윤 값은 자동보다 나중일 때만 비교, 끊김·오래됨·주기 지남·경계는 다시 확인', () => {
  assert.equal(B.judge(SJ({ checkedAt: '2026-12-30T10:31', living: 'short' }), '2027-01-02', AU()).recheck, false); // 오래된 재윤 값과 다른 건 정상
  assert.match(B.judge(SJ({ checkedAt: '2027-01-02T12:00', living: 'short' }), '2027-01-02', AU()).reason, /나중에 본 재윤 확인과/);
  assert.equal(B.judge(SJ({ checkedAt: '2027-01-02T12:00' }), '2027-01-02', AU()).jaeyunAgree, '2027-01-02');
  assert.match(B.judge(SJ(), '2027-01-02', AU({ conn: 'broken' })).reason, /연결이 끊겼/);
  assert.match(B.judge(SJ(), '2027-01-05', AU()).reason, /이틀 넘게/);
  assert.match(B.judge(SJ(), '2027-01-07', AU({ checkedAt: '2027-01-07T09:00' })).reason, /주기는 끝났/);
  assert.match(B.judge(SJ(), '2027-01-02', AU({ edge: true })).reason, /주기 첫날/);
  const hv = B.judge(SJ({ housing: 'posted' }), '2027-01-02', AU({ housing: 'unknown' }));
  assert.deepEqual([hv.housing, hv.housingFrom], ['posted', 'jaeyun']); // 집 대출이 거래에 안 보이면 그 칸만 재윤
  assert.equal(B.judge({ missing: true }, '2027-01-02', AU()).recheck, false); // 재윤 파일 없어도 자동으로
});

// 12-30 금액 자세히·기다리는 환불(지어낸 값)
const ruleW = (list, more = {}) => ({ ...rule, awaitingRefunds: list, ...more });
const housed = [...lastHousing, t('2026-12-10', 'HOUSING PAYMENT', 1000)]; // 기준 250

test('기다리는 환불 목록: 안전한 돈 = 생활비 − 아직 안 들어온 환불, 일반 지출을 더하면 더 쓸 돈이 그만큼 준다', () => {
  const list = [{ merchant: 'SHOEMART', amount: 100, status: 'waiting' }, { merchant: 'CUSTOMCO', amount: 80, status: 'none' }];
  const base = [...housed, t('2026-12-11', 'SHOEMART', 100), t('2026-12-12', 'CUSTOMCO', 80), t('2026-12-13', 'GROCER', 100)];
  const a = A.compute(ruleW(list), base, '2026-12-30');
  assert.deepEqual([a.living, a.detail.living, a.detail.safe, a.detail.need], ['tight', 280, 180, 70]); // 'none' 은 환불 기다림 아님
  const b = A.compute(ruleW(list), [...base, t('2026-12-14', 'GROCER', 20.004)], '2026-12-30');
  assert.equal(b.detail.need, 50); // 20.004 더 씀 → 49.996, 센트에서 올려 50.00
  // 환불이 들어오면 두 번 빼지 않는다: 생활비에서 이미 빠졌고, 남은 기다림은 0
  const c = A.compute(ruleW(list), [...base, t('2026-12-20', 'SHOEMART REFUND', -100)], '2026-12-30');
  assert.deepEqual([c.detail.living, c.detail.awaitLeft, c.detail.safe, c.living], [180, 0, 180, 'short']);
  // 재윤 carryOver: 지난 주기에 산 것도 환불이 안 들어왔으면 지금 주기에서 뺀다
  const d = A.compute(ruleW(list), [...housed, t('2026-12-13', 'GROCER', 300)], '2026-12-30');
  assert.deepEqual([d.living, d.detail.awaitLeft], ['tight', 100]);
});

test('1월 7일 새 주기: 12월에 산 물건 환불이 아직이면 새 주기에서도 빼고, 구매일 뒤 같은 가게 환불이 들어오면 그만큼 덜 뺀다', () => {
  const list = [{ merchant: 'SHAKECO', amount: 90, status: 'waiting', purchasedOn: '2026-12-07' }];
  const jan = [t('2026-12-30', 'HOUSING PAYMENT', 1000), t('2026-12-30', 'RENT CHARGE ADJ', -1000), t('2026-12-08', 'SHAKECO', 90),
    t('2027-01-08', 'HOUSING PAYMENT', 1000), t('2027-01-10', 'GROCER', 300)]; // 새 주기 기준 250
  const r = A.compute(ruleW(list), jan, '2027-01-12');
  assert.deepEqual([r.cycleStart, r.detail.living, r.detail.awaitLeft, r.detail.safe, r.living], ['2027-01-07', 300, 90, 210, 'tight']);
  // 구매일 전의 같은 가게 환불은 이 물건 환불이 아니다
  assert.equal(A.compute(ruleW(list), [...jan, t('2026-12-01', 'SHAKECO REFUND', -90)], '2027-01-12').detail.awaitLeft, 90);
  // 구매일 뒤 일부 환불(지난 주기에 들어옴) → 남은 것만 뺌
  assert.equal(A.compute(ruleW(list), [...jan, t('2026-12-20', 'SHAKECO REFUND', -40)], '2027-01-12').detail.awaitLeft, 50);
  // 산 줄이 주기 첫날이라 첫날 줄을 뺀 계산에서 빠질 때는 그 계산에서 환불도 안 뺀다(두 번 빠지지 않게)
  const edge = A.compute(ruleW([{ merchant: 'SHAKECO', amount: 90, status: 'waiting', purchasedOn: '2027-01-07' }]),
    [...jan.slice(0, 2), t('2027-01-08', 'HOUSING PAYMENT', 1000), t('2027-01-07', 'SHAKECO', 90), t('2027-01-10', 'GROCER', 300)], '2027-01-12');
  assert.deepEqual([edge.living, edge.edge], ['ok', false]); // 넣으면 390−90=300, 빼면 300 — 같은 답
});

test('주기 첫날 줄은 재윤이 Bilt 화면으로 적은 합과 같으면 이 주기 것으로 확인', () => {
  const lines = [...housed, t('2026-12-07', 'GYMCO', 300)];
  assert.equal(A.compute(rule, lines, '2026-12-30').edge, true); // 적은 값 없으면 갈림
  const seen = { writtenAt: '2026-12-20T10:00', checkCases: [{ cycle: '2026-12-07~2027-01-06', living: 300 }] };
  const r = A.compute({ ...rule, ...seen }, [...lines, t('2026-12-25', 'GROCER', 5)], '2026-12-30'); // 재윤이 본 뒤 지출이 더 있어도
  assert.deepEqual([r.edge, r.living, r.detail.living], [false, 'ok', 305]);
  assert.equal(A.compute({ ...rule, ...seen, checkCases: [{ cycle: '2026-12-07~2027-01-06', living: 1 }] }, lines, '2026-12-30').edge, true);
});

test('막대 화면: 네 칸 합 = 25% 기준(더 쓸 돈이 있을 때), 결론 세 가지, 꺼져 있으면 금액 없음', () => {
  const { build } = require('../server/phone-status.js');
  const { render } = require('../server/bills-page.js');
  const st = { ...build({ graceDays: 3, homes: [{ id: 'me', name: '우리 집' }, { id: 'dad', name: '아버님 댁' }], accounts: [], payments: [], bills: [] }, [], '2026-12-30'), bankOk: true, at: '2026-12-30T14:00:00Z' };
  // 지어낸 거래: 기준 250(예상 집 대출 1000). 매달: PHONECO 찍힘, GYMCO 지난 주기에만(곧 나감), INSURECO 마감 무렵(계산에서 뺌)
  const monthly = ['PHONECO', 'GYMCO', 'INSURECO'];
  const txs = [...lastHousing, t('2026-11-12', 'GYMCO', 30), t('2026-11-20', 'GYMCO', 45), t('2026-12-05', 'INSURECO', 20),
    t('2026-12-10', 'PHONECO', 120), t('2026-12-12', 'SHOEMART', 100), t('2026-12-13', 'GROCER', 40), t('2026-12-29', 'CAFE', 4, { pending: true })];
  const r = A.compute({ ...rule, livingStatus: {}, awaitingRefunds: [{ merchant: 'SHOEMART', amount: 100, status: 'waiting' }] }, txs, '2026-12-30', 'ok', new Date(), { monthlyMerchants: monthly });
  const w = r.detail.view;
  assert.deepEqual([w.safeM, w.safeO, w.upCounted, w.say], [120, 40, 30, 'more']); // GYMCO 는 작은 쪽(30), INSURECO 는 1/5 예정 → 마감 이틀 안이라 뺌
  assert.ok(Math.abs(w.safeM + w.upCounted + w.safeO + w.more - r.detail.line) < 0.011, '네 칸 합 = 25% 기준');
  assert.equal(w.upcoming.find(u => u.name === 'INSURECO').edge, true);
  const v = { ...B.judge(SJ(), '2026-12-30', AU({ checkedAt: '2026-12-30T09:00' })), detail: { ...r.detail, payments: [{ date: '2026-12-28', amount: 50, side: 'bank', from: 'Some Bank' }, { date: '2026-12-28', amount: 50, side: 'bilt', pending: true }, { date: '2026-12-03', amount: 200, side: 'bank', from: 'Some Bank' }] }, money: true };
  const h = render(st, { home: 'me' }, v);
  // C안(대표 12-30): 제목 밑 '○일까지' 대신 날짜 줄(시작·마감·오늘), 그 아래 남은 날
  assert.doesNotMatch(h, /1월 6일까지 · 7일 남음/);
  assert.match(h, /오늘 12월 30일[\s\S]*12월 7일<small>시작<\/small>[\s\S]*<b>1월 6일<\/b><small>마감<\/small>[\s\S]*7일 남음/);
  assert.match(h, /따로 <span class="amt-blue">\$60\.00<\/span> 더 쓰면 안정권이에요/);
  assert.match(h, /<b>25%<\/b><small>안정권<\/small><small>\$250\.00<\/small>/); assert.match(h, /매달 나가는 돈 · 곧 나감<\/span><b class="">\$30\.00/);
  assert.match(h, /기다리는 환불 \$100\.00은 따로 쓴 돈에서 뺐어요/);
  // 목록: 환불 기다리는 줄은 흐리게 '안 셈', 따로 쓴 돈 줄들의 합 = 합계
  const own = h.split('내가 따로 쓴 돈 <span class="n">')[1];
  assert.match(own, /^\$40\.00/); assert.match(own, /SHOEMART <small>12월 12일 · 환불 기다림 · 안 셈<\/small><\/span><span class="n"><s>\$100\.00<\/s>/);
  const sum = [...own.split('</ul>')[0].matchAll(/<span class="n">(−?)\$([\d.,]+)<\/span>/g)].reduce((t, m) => t + (m[1] ? -1 : 1) * Number(m[2].replace(/,/g, '')), 0);
  assert.equal(sum, 40);
  // 카드값 최근 두 번
  assert.match(h, /집 대출<\/span><b>아직<\/b><small>지난번 \$1,000\.00로 계산/); assert.match(h, /카드값<\/span><b class="ok">✓ 12월 28일 \$50\.00/);
  assert.match(h, /<details><summary>가게마다 보기<\/summary>[\s\S]*GYMCO <small>12월 20일 예정[\s\S]*INSURECO <small>1월 5일 예정 · 마감에 걸릴 수 있음[\s\S]*처리 중이라 아직 안 센 것[\s\S]*CAFE/);
  assert.doesNotMatch(render(st, { home: 'dad' }, v), /Bilt 카드/);
  // 다시 확인 필요면 결론 숨김
  assert.doesNotMatch(render(st, { home: 'me' }, { ...v, recheck: true, reason: 'x' }), /더 쓰면 안정권|✓ 안정권/);
  // 다른 두 결론
  const ok = { ...v, living: 'ok', detail: { ...v.detail, view: { ...w, say: 'ok', margin: 12.5, more: 0 } } };
  assert.match(render(st, { home: 'me' }, ok), /✓ 안정권이에요<\/p><p class="muted">25%보다 \$12\.50 여유/);
  assert.match(render(st, { home: 'me' }, { ...v, detail: { ...v.detail, view: { ...w, say: 'afterMonthly', more: 0 } } }), /매달 나가는 돈이 다 나가면 안정권이에요/);
  // 설정 꺼짐(money false): 금액 없이 결론·집 대출·카드값 날짜만
  const off = render(st, { home: 'me' }, { ...ok, money: false }).split('Bilt 카드')[1];
  assert.match(off, /1월 6일까지 · 7일 남음/); assert.doesNotMatch(off, /오늘 12월 30일/);
  assert.match(off, /✓ 안정권이에요/); assert.match(off, /카드값<\/b><\/div><span class="badge">12월 28일 ✓ 나감/); assert.doesNotMatch(off, /\$\d/);
});

test('이 PC 자료에서 Bilt 카드 계좌만 골라 상태 값만 쓴다', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bauto-'));
  fs.writeFileSync(path.join(dir, 'rule.json'), JSON.stringify(rule));
  fs.writeFileSync(path.join(dir, 'bilt-config.json'), JSON.stringify({ statusFile: path.join(dir, 'none.json'), ruleFile: path.join(dir, 'rule.json') }));
  const store = { syncedAt: '2026-12-30T08:00:00Z', items: [{ itemId: 'i1' }, { itemId: 'i2' }],
    accounts: { cc: { itemId: 'i1', institution: 'Bilt Rewards', type: 'credit' }, chk: { itemId: 'i2', institution: 'Wells Fargo', type: 'depository' } },
    tx: Object.fromEntries([...lastHousing, t('2026-12-10', 'HOUSING PAYMENT', 1000), t('2026-12-11', 'PHONECO', 300),
      t('2026-12-11', 'HOUSING PAYMENT', 5000, { accountId: 'chk' })].map(x => [x.id, x])) };
  const r = A.refresh(dir, store, '2026-12-30');
  assert.deepEqual([r.living, r.housing, r.conn], ['ok', 'posted', 'ok']);
  const saved = fs.readFileSync(path.join(dir, 'bilt-auto.json'), 'utf8');
  assert.ok(!/1000|300|PHONECO|HOUSING/.test(saved), saved);
  assert.ok(!fs.existsSync(path.join(dir, 'none.json')), '재윤 파일은 안 씀');
  assert.equal(A.refresh(dir, { ...store, items: [{ itemId: 'i1', needsRelink: true }, { itemId: 'i2' }] }, '2026-12-30').conn, 'broken');
  assert.equal(A.refresh(dir, { ...store, accounts: { chk: store.accounts.chk } }, '2026-12-30'), null); // Bilt 안 이어짐
  fs.rmSync(dir, { recursive: true });
});

test("매달 가게 목록은 ['이름'] · [{ name }] · { items: [{ name }] } 모양 다 읽는다(재윤 규칙 12-30 형식)", () => {
  const txs = [...lastHousing, t('2026-12-10', 'PHONECO', 120), t('2026-12-12', 'GROCER', 40)];
  for (const m of [['PHONECO'], [{ name: 'PHONECO' }], { items: [{ name: 'PHONECO', what: '휴대폰' }], owner: 'x' }]) {
    const r = A.compute({ ...rule, livingStatus: {}, monthlyMerchants: m }, txs, '2026-12-30');
    assert.equal(r.detail.view.paidM, 120);
  }
});

test('매달 가게 alsoMatch(다른 이름으로 찍히는 같은 가게)도 같은 가게로 센다', () => {
  const txs = [...lastHousing, t('2026-12-10', 'AICO', 20), t('2026-12-11', 'AI CHAT SUBSCRIPTION', 25), t('2026-12-12', 'GROCER', 40)];
  const r = A.compute({ ...rule, livingStatus: {}, monthlyMerchants: { use: 'x', items: [{ name: 'AICO', what: '구독', alsoMatch: ['AI CHAT'] }] } }, txs, '2026-12-30');
  assert.equal(r.detail.view.paidM, 45);
  assert.deepEqual(r.detail.lines.filter(l => l.m).map(l => l.m), ['AICO', 'AICO']);
});

test('규칙 파일을 못 읽거나 모양이 틀려도 멈추지 않고 바로 다시 확인 필요', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bauto-'));
  fs.writeFileSync(path.join(dir, 'bilt-config.json'), JSON.stringify({ ruleFile: path.join(dir, 'rule.json') }));
  const store = { syncedAt: '2026-12-30T08:00:00Z', items: [{ itemId: 'i1' }], accounts: { cc: { itemId: 'i1', institution: 'Bilt Rewards', type: 'credit' } },
    tx: Object.fromEntries([...lastHousing, t('2026-12-11', 'PHONECO', 300)].map(x => [x.id, x])) };
  for (const bad of ['{ 깨진 json', JSON.stringify({ ...rule, monthlyMerchants: { items: 'PHONECO' } }), JSON.stringify({ ...rule, monthlyMerchants: 'PHONECO' })]) {
    fs.writeFileSync(path.join(dir, 'rule.json'), bad);
    const r = A.refresh(dir, store, '2026-12-30');
    assert.deepEqual([r.living, r.housing, r.error], ['unknown', 'unknown', 'rule']);
    const v = B.judge({ missing: true }, '2026-12-30', B.readAuto(dir));
    assert.deepEqual([v.recheck, /재윤 규칙 파일을 읽지 못했어요/.test(v.reason)], [true, true]);
    assert.equal(B.readDetail(dir).view, undefined); // 금액 화면 없이 '다시 확인 필요'만
  }
  fs.rmSync(dir, { recursive: true });
});

test('목록 맨 아래: 처리 중 물건값 / 생활비에 안 들어가는 것(우리말, 납부는 냈음), 할 일 없으면 "하실 일 없음"', () => {
  const { build } = require('../server/phone-status.js');
  const { render } = require('../server/bills-page.js');
  const st = { ...build({ homes: [{ id: 'me', name: '우리 집' }], accounts: [], payments: [], bills: [] }, [], '2026-12-30'), bankOk: true, at: '2026-12-30T14:00:00Z' };
  const lines = [{ date: '2026-12-07', name: 'Interest Charge', amount: 1, kind: 'fee' }, { date: '2026-12-28', name: 'Autopay Payment', amount: -3, kind: 'pending' },
    { date: '2026-12-29', name: 'CAFE', amount: 4, kind: 'pending' }, { date: '2026-12-10', name: 'GROCER', amount: 300, kind: 'living' }];
  const view = { paidM: 0, other: 300, safeM: 0, safeO: 300, safeNow: 300, upcoming: [], upCounted: 0, say: 'ok', margin: 50, more: 0 };
  const detail = { cycleStart: '2026-12-07', cycleEnd: '2027-01-06', living: 300, safe: 300, awaitLeft: 0, awaitMonthly: 0, awaitOther: 0, awaitItems: [], housing: 0, housingDates: [], base: 1000, line: 250, lines, payments: [], view };
  const v = { ...B.judge(SJ(), '2026-12-30', AU({ checkedAt: '2026-12-30T11:00', living: 'ok' })), detail, money: true }; // 자동이 재윤보다 나중
  const h = render(st, { home: 'me' }, v);
  assert.doesNotMatch(h, /아직 안 센 것<\/h3>[\s\S]*Interest/); // 예전 묶음 이름·영어 이름 없음
  assert.match(h, /처리 중이라 아직 안 센 것<\/h3><ul class="bl dim"><li class=""><span>CAFE <small>12월 29일 · 처리 중/);
  assert.match(h, /생활비에 안 들어가는 것<\/h3>[\s\S]*이자 <small>12월 7일 · 다음 카드값에 더해짐[\s\S]*카드값 자동 납부 <small>12월 28일 · 처리 중<\/small><\/span><span class="n">\$3\.00 냈음/);
  assert.match(h, /<p class="muted">하실 일 없음<\/p>/);
  // 연체료가 취소 안 됐으면 '하실 일 없음' 대신 확인 필요, 취소됐으면 우리말로 둘 다
  const late = render(st, { home: 'me' }, { ...v, detail: { ...detail, lines: [...lines, { date: '2026-12-08', name: 'LATE PAYMENT FEE', amount: 40, kind: 'fee' }] } });
  assert.match(late, /연체료가 취소되지 않았어요/); assert.doesNotMatch(late, /하실 일 없음/);
  const back = render(st, { home: 'me' }, { ...v, detail: { ...detail, lines: [...lines, { date: '2026-12-08', name: 'LATE PAYMENT FEE', amount: 40, kind: 'fee' }, { date: '2026-12-08', name: 'Late Fees Reversal', amount: -40, kind: 'fee' }] } });
  assert.match(back, /연체료 <small>12월 8일 · 카드값에 더해짐[\s\S]*연체료 취소 <small>12월 8일 · 돌려받음/); assert.match(back, /하실 일 없음/);
  // 연결이 끊겼으면 '하실 일 없음' 안 씀
  assert.doesNotMatch(render(st, { home: 'me' }, { ...v, recheck: true, reason: 'x' }), /하실 일 없음/);
});

test('집 대출 다음 예정: 지난 날짜로 매달 1일쯤, 쉬는 날이면 다음 영업일까지 범위', () => {
  assert.deepEqual(A.nextHousing(['2026-11-02', '2026-12-01'], null), { from: '2027-01-01', to: '2027-01-04' }); // 1/1 금 새해, 주말 → 월 4일
  assert.deepEqual(A.nextHousing(['2027-01-04', '2027-02-01'], null), { from: '2027-03-01', to: '2027-03-01' }); // 월요일 평일
  assert.deepEqual(A.nextHousing(['2027-07-01', '2027-08-02'], null), { from: '2027-09-01', to: '2027-09-01' });
  assert.deepEqual(A.nextHousing(['2026-08-03'], null), { from: '2026-09-03', to: '2026-09-03' });
  assert.deepEqual(A.nextHousing(['2026-11-02', '2026-12-01'], '2027-01-06'), { from: '2027-02-01', to: '2027-02-01' }); // 이번 주기에 이미 나갔으면 그다음
  assert.equal(A.nextHousing([], null), null);
  assert.equal(A.businessDay('2026-09-07'), false); // 노동절
  assert.deepEqual(A.nextCardPay('2026-12-28'), { from: '2027-01-27', to: '2027-01-28' });
});

test('카드값 두 줄·집 대출 날짜: 지난 것은 어느 기간에 쓴 돈, 다음 것은 쯤 예정과 지금까지 쌓인 돈(환불 빼고 이자 넣고 납부 안 셈)', () => {
  const { build } = require('../server/phone-status.js');
  const { render } = require('../server/bills-page.js');
  const st = { ...build({ homes: [{ id: 'me', name: '우리 집' }], accounts: [], payments: [], bills: [] }, [], '2026-12-30'), bankOk: true, at: '2026-12-30T14:00:00Z' };
  const lines = [{ date: '2026-12-07', name: 'Interest Charge', amount: 2, kind: 'fee' }, { date: '2026-12-10', name: 'GROCER', amount: 300, kind: 'living' },
    { date: '2026-12-12', name: 'SHOP', amount: -20, kind: 'refund' }, { date: '2026-12-28', name: 'Autopay Payment', amount: -50, kind: 'pending' },
    { date: '2026-12-20', name: 'CAFE', amount: 9, kind: 'pending' }, { date: '2026-12-02', name: 'HOME', amount: 1000, kind: 'housing' }];
  const view = { paidM: 0, other: 280, safeM: 0, safeO: 280, safeNow: 280, upcoming: [], upCounted: 0, say: 'ok', margin: 30, more: 0 };
  const detail = { cycleStart: '2026-12-07', cycleEnd: '2027-01-06', living: 280, safe: 280, awaitLeft: 0, awaitItems: [], housing: 0, housingDates: [], base: 1000, line: 250, lines, view,
    payments: [{ date: '2026-12-28', amount: 50, side: 'bank', forStart: '2026-11-07', forEnd: '2026-12-06' }, { date: '2026-11-03', amount: 200, side: 'bank', forStart: '2026-09-07', forEnd: '2026-10-06' }],
    housingNext: { from: '2027-01-01', to: '2027-01-04' }, cardNext: { from: '2027-01-27', to: '2027-01-28' } };
  const v = { ...B.judge(SJ(), '2026-12-30', AU({ checkedAt: '2026-12-30T11:00', living: 'ok', housing: 'waiting' })), detail, money: true };
  const h = render(st, { home: 'me' }, v);
  assert.match(h, /집 대출<\/span><b>1월 1~4일쯤 예정<\/b><small>지난번 \$1,000\.00로 계산<\/small><\/div>/);
  // 11월 3일 낸 돈은 그 주기 시작(11-07) 전이라 미리 낸 돈 아님 → 한 줄
  assert.match(h, /카드값<\/span><b class="ok">✓ 12월 28일 \$50\.00<\/b><small>11월 7일~12월 6일에 쓴 돈<\/small><\/div>/);
  // 주기 안에 미리 낸 돈이 있으면: 합계 + 미리 낸 돈 + 남은 금액, '쓴 돈의 전부'라고 하지 않음
  const pre = render(st, { home: 'me' }, { ...v, detail: { ...detail, payments: [detail.payments[0], { date: '2026-12-03', amount: 200, side: 'bank', forStart: '2026-10-07', forEnd: '2026-11-06' }, { date: '2026-12-02', amount: 70, side: 'bilt' }] } });
  assert.match(pre, /카드값<\/span><b class="ok">✓ 낸 돈 \$250\.00<\/b><small>11월 7일~12월 28일에 낸 돈<\/small><small>미리 낸 돈 · 12월 3일 \$200\.00<\/small><small>남은 금액 · 12월 28일 \$50\.00<\/small><\/div>/);
  assert.doesNotMatch(pre, /쓴 돈의 전부|에 쓴 돈의 남은/);
  assert.match(h, /<b>1월 27~28일쯤 예정 · 지금까지 \$282\.00<\/b><small>12월 7일~1월 6일에 쓴 돈<\/small>/); // 300 − 20 + 2
  assert.doesNotMatch(h, /마감 전에 확인해 주세요/);
  const late = render(st, { home: 'me' }, { ...v, daysLeft: 2 });
  assert.match(late, /<small class="bad">마감 전에 확인해 주세요<\/small>/);
  const done = render(st, { home: 'me' }, { ...v, housing: 'posted', detail: { ...detail, housing: 1000, housingDates: ['2027-01-04'] } });
  assert.match(done, /집 대출<\/span><b class="ok">✓ 1월 4일 \$1,000\.00/);
});

test('계단(tiers): 규칙 파일에서 읽고, 없거나 틀리면 숨김', () => {
  assert.equal(A.tierList(undefined), null);
  assert.equal(A.tierList({ steps: [{ pct: 'x', multiplier: 1 }] }), null);
  assert.deepEqual(A.tierList([{ percent: 50, x: 0.75 }, { pct: 25, multiplier: 0.5 }]).steps.map(s => s.pct), [25, 50]);
  assert.equal(A.tierList({ minPoints: 250, steps: [{ pct: 25, multiplier: 0.5 }] }).minPoints, 250);
});

test('계단 화면: 경계 24.99·25·49.99·50·100%, 집 대출 아직이면 예상, 다시 확인 필요면 숨김', () => {
  const { build } = require('../server/phone-status.js');
  const { render } = require('../server/bills-page.js');
  const st = { ...build({ homes: [{ id: 'me', name: '우리 집' }], accounts: [], payments: [], bills: [] }, [], '2026-12-30'), bankOk: true, at: '2026-12-30T14:00:00Z' };
  const tiers = A.tierList({ minPoints: 250, steps: [{ pct: 25, multiplier: 0.5 }, { pct: 50, multiplier: 0.75 }, { pct: 75, multiplier: 1 }, { pct: 100, multiplier: 1.25 }] });
  const page = (safe, extra = {}) => {
    const view = { paidM: 0, other: safe, safeM: 0, safeO: safe, safeNow: safe, upcoming: [], upCounted: 30, say: safe >= 500 ? 'ok' : 'more', margin: 0, more: 0 };
    const detail = { cycleStart: '2026-12-07', cycleEnd: '2027-01-06', living: safe, safe, awaitLeft: 0, awaitItems: [], housing: 2000, housingDates: ['2026-12-02'], base: 2000, line: 500, lines: [], payments: [], view, tiers };
    return render(st, { home: 'me' }, { ...B.judge(SJ(), '2026-12-30', AU({ checkedAt: '2026-12-30T11:00', living: safe >= 500 ? 'ok' : 'short', housing: 'posted' })), detail, money: true, ...extra });
  };
  const next = h => (h.match(/다음 계단 (\d+)%<\/b><b class="amt-blue">\$([\d,.]+) 더 쓰면/) || []).slice(1).join(' ');
  assert.equal(next(page(499.95)), '25 0.05');   // 24.99%: 아직 25% 아래 → 다음은 25%
  assert.match(page(499.95), /집 대출 포인트 250점 → 1,000점<\/small>/);
  assert.match(page(499.95), /25% 아래<\/b><span>250점<\/span><b class="ok">✓ 지금 여기/);
  // 25% 아래 + 집 대출 아직: 최소 점수는 찍혀야 나옴(재윤)
  assert.match(page(499.95, { housing: 'waiting' }), /집 대출 포인트 250점\(집 대출이 찍히면\) → 1,000점\(예상\)<\/small>/);
  assert.match(page(499.95, { housing: 'waiting' }), /25% 아래<\/b><span>250점\(집 대출이 찍히면\)<\/span>/);
  // 펼친 목록의 다음 계단은 한 줄에 맞게 '$○ 더'
  assert.match(page(500), /<li class="next"><b>50%<\/b><span>1,500점<\/span><b class="amt-blue">\$500\.00 더<\/b><\/li>/);
  assert.equal(next(page(500)), '50 500.00');    // 정확히 25% = 통과
  assert.match(page(500), /<li class="here"><b>25%<\/b><span>1,000점<\/span><b class="ok">✓ 지금 여기/);
  assert.match(page(500), /이 중 \$30\.00은 매달 나가는 돈이에요\(예상\)/);
  assert.equal(next(page(999.8)), '50 0.20');    // 49.99%
  assert.equal(next(page(1000)), '75 500.00');   // 50%
  assert.match(page(1000), /1,500점 → 2,000점<\/small>/);
  assert.match(page(2000), /가장 높은 계단이에요/); assert.doesNotMatch(page(2000), /다음 계단|계단 모두 보기/); // 100%
  assert.match(page(1000, { housing: 'waiting' }), /1,500점\(예상\) → 2,000점\(예상\)/);
  assert.doesNotMatch(page(1000, { recheck: true, reason: 'x' }), /계단/);
  assert.doesNotMatch(page(1000).replace(/계단 모두 보기/, ''), /쓰세요|써 보세요/); // 권하는 말 없음
});

test('규칙 파일이 바뀌면 화면을 열 때 이미 받은 거래로 다시 계산, 안 바뀌었으면 안 함', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bauto-'));
  const R = { ...rule, awaitingRefunds: [{ merchant: 'SHOEMART', amount: 100, purchasedOn: '2026-12-12', status: 'waiting' }] };
  fs.writeFileSync(path.join(dir, 'rule.json'), JSON.stringify(R));
  fs.writeFileSync(path.join(dir, 'bilt-config.json'), JSON.stringify({ ruleFile: path.join(dir, 'rule.json') }));
  const storeFile = path.join(dir, 'store.json');
  fs.writeFileSync(storeFile, JSON.stringify({ syncedAt: '2026-12-30T08:00:00Z', items: [{ itemId: 'i1' }], accounts: { cc: { itemId: 'i1', institution: 'Bilt Rewards', type: 'credit' } },
    tx: Object.fromEntries([...lastHousing, t('2026-12-12', 'SHOEMART', 100), t('2026-12-13', 'GROCER', 300)].map(x => [x.id, x])) }));
  const old = Date.now() / 1000 - 600;
  for (const f of ['rule.json', 'bilt-config.json', 'store.json']) fs.utimesSync(path.join(dir, f), old, old);
  assert.ok(A.refreshIfChanged(dir, storeFile, '2026-12-30'));                 // 처음: 계산
  assert.equal(B.readDetail(dir).awaitLeft, 100);
  assert.equal(A.refreshIfChanged(dir, storeFile, '2026-12-30'), null);        // 바뀐 것 없음: 안 함
  fs.writeFileSync(path.join(dir, 'rule.json'), JSON.stringify({ ...R, awaitingRefunds: [{ ...R.awaitingRefunds[0], status: 'none' }] }));
  fs.utimesSync(path.join(dir, 'rule.json'), Date.now() / 1000 + 5, Date.now() / 1000 + 5);
  assert.ok(A.refreshIfChanged(dir, storeFile, '2026-12-30'));                 // 규칙 바뀜: 다시 계산
  assert.equal(B.readDetail(dir).awaitLeft, 0);
  assert.equal(B.readDetail(dir).safe, B.readDetail(dir).living);
  assert.ok(A.refreshIfChanged(dir, storeFile, '2026-12-31'));                 // 날이 바뀜: 다시 계산
  fs.rmSync(dir, { recursive: true });
});

test('Bilt C안: 날짜 줄(오늘·집 대출 예정/찍힘·양 끝)과 쓴 돈 줄(지금 %는 내림, 눈금 25%·다음 계단, 다시 확인 필요면 숨김)', () => {
  const { build } = require('../server/phone-status.js');
  const { render } = require('../server/bills-page.js');
  const st = { ...build({ homes: [{ id: 'me', name: '우리 집' }], accounts: [], payments: [], bills: [] }, [], '2026-12-30'), bankOk: true, at: '2026-12-30T14:00:00Z' };
  const tiers = A.tierList({ minPoints: 250, steps: [{ pct: 25, multiplier: 0.5 }, { pct: 50, multiplier: 0.75 }, { pct: 75, multiplier: 1 }, { pct: 100, multiplier: 1.25 }] });
  // 지어낸 값: 25% 기준 = $500
  const page = ({ m = 0, o = 0, up = 0, posted = false, extra = {} }) => {
    const safe = m + o, say = safe >= 500 ? 'ok' : safe + up >= 500 ? 'afterMonthly' : 'more';
    const view = { paidM: m, other: o, safeM: m, safeO: o, safeNow: safe, upcoming: [], upCounted: up, say, margin: say === 'ok' ? safe - 500 : 0, more: say === 'more' ? 500 - safe - up : 0 };
    const detail = { cycleStart: '2026-12-07', cycleEnd: '2027-01-06', living: safe, safe, awaitLeft: 0, awaitItems: [], housing: posted ? 2000 : 0, housingDates: posted ? ['2027-01-02'] : [], base: 2000, line: 500, lines: [], payments: [], view, tiers,
      housingNext: posted ? null : { from: '2027-01-01', to: '2027-01-04' } };
    return render(st, { home: 'me' }, { ...B.judge(SJ(), '2026-12-30', AU({ checkedAt: '2026-12-30T11:00', living: say === 'ok' ? 'ok' : 'short', housing: posted ? 'posted' : 'waiting' })), detail, money: true, ...extra }).split('Bilt 카드')[1];
  };
  const labs = h => [...h.matchAll(/class="sl-lab"[^>]*><b>(\d+)%<\/b>((?:<small>[^<]*<\/small>)*)/g)].map(x => [x[1], ...[...x[2].matchAll(/<small>([^<]*)/g)].map(y => y[1])].join(' '));
  // 안정권(31%): 초록 '지금 31%', 눈금 25%(안정권 금액)·50%(다음 계단), 찍힌 돈 먼저·빗금 뒤
  const ok = page({ m: 360, o: 260, up: 100 });
  assert.match(ok, /class="ln-lab ok"[^>]*>지금 31%</);
  assert.deepEqual(labs(ok), ['25 안정권 $500.00', '50 다음 계단']);
  assert.match(ok, /seg s-paid[\s\S]*seg s-own[\s\S]*seg s-soon/);
  assert.match(ok, /오늘 12월 30일/); assert.match(ok, /7일 남음 · <span class="sw tl-sw"><\/span>집 대출 1월 1~4일쯤 예정/); assert.match(ok, /class="tl-home"/);
  // 곧 나갈 돈까지 더해야 안정권: 24.99% 는 25% 로 보이지 않게 내림, 보통 글자색, 빗금은 % 에 안 넣음
  const after = page({ m: 300, o: 199.95, up: 50 });
  assert.match(after, /class="ln-lab"[^>]*>지금 24%</); assert.deepEqual(labs(after), ['25 안정권 $500.00', '50 다음 계단']);
  // 더 써야 함(19%)
  assert.match(page({ m: 280, o: 100, up: 20 }), /class="ln-lab"[^>]*>지금 19%</);
  // 50% 넘음(65%): 눈금 25·50·75, 글자는 25%와 다음 계단 75%만(지나간 50%는 눈금만)
  const over = page({ m: 800, o: 500 });
  assert.deepEqual(labs(over), ['25 안정권 $500.00', '75 다음 계단']); assert.equal((over.match(/class="sl-tick"/g) || []).length, 3);
  // 100% 넘음: 꽉 찬 줄, 다음 계단 없음
  const top = page({ m: 1200, o: 1000 });
  assert.match(top, /지금 110%/); assert.doesNotMatch(top, /다음 계단<\/small>/); assert.match(top, /seg s-paid" style="width:[\d.]+%"><\/span><span class="seg s-own end" style="width:[\d.]+%/);
  // 집 대출 찍힘: 찍힌 날 표시, 노란 구간 없음
  const posted = page({ m: 360, o: 260, posted: true });
  assert.match(posted, /class="tl-hit"/); assert.match(posted, /✓ 집 대출 1월 2일/); assert.doesNotMatch(posted, /tl-home/);
  // 연결 끊김(다시 확인 필요): '지금 %'·'다음 계단' 숨김, 날짜 줄은 남음
  const broken = page({ m: 360, o: 260, extra: { recheck: true, reason: '은행 연결이 끊겼어요' } });
  assert.doesNotMatch(broken, /지금 \d+%/); assert.doesNotMatch(broken, /다음 계단/); assert.match(broken, /오늘 12월 30일/);
  // 오늘이 시작일·마감일: 동그라미가 양 끝(0%·100%), 마감일이면 '오늘 마감'
  assert.match(page({ m: 360, o: 260, extra: { daysLeft: 30 } }), /class="tl-dot" style="left:0\.0%/);
  const last = page({ m: 360, o: 260, extra: { daysLeft: 0 } });
  assert.match(last, /class="tl-dot" style="left:100\.0%/); assert.match(last, /오늘 마감/); assert.match(last, /오늘 1월 6일/);
});

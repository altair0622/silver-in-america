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
  assert.ok(!JSON.stringify(A.compute(rule, base, '2026-12-30')).match(/1000|200|PHONECO/), '결과에 금액·가게 없음');
});

const S = (o = {}) => ({ cycleStart: '2026-12-07', cycleEnd: '2027-01-06', checkedAt: '2026-12-30T10:31', living: 'tight', housing: 'waiting', autopayDate: null, ...o });
const auto = o => ({ cycleStart: '2026-12-07', cycleEnd: '2027-01-06', checkedAt: '2026-12-30T09:00', living: 'tight', housing: 'waiting', conn: 'ok', ...o });

test('화면: 재윤 값 기준, 자동과 같으면 표시, 다르거나 끊기거나 오래되면 다시 확인 필요', () => {
  const same = B.judge(S(), '2026-12-30', auto());
  assert.equal(same.recheck, false); assert.equal(same.autoAgree, '2026-12-30'); assert.equal(same.living, 'tight');
  assert.match(B.judge(S(), '2026-12-30', auto({ living: 'ok' })).reason, /자동 확인과 재윤 확인이 달라요/);
  assert.equal(B.judge(S(), '2026-12-30', auto({ housing: 'unknown' })).recheck, false); // 집 대출이 거래에 안 보이면 그 칸은 재윤 값
  assert.match(B.judge(S(), '2026-12-30', auto({ conn: 'broken' })).reason, /연결이 끊겼/);
  assert.match(B.judge(S(), '2026-12-30', auto({ checkedAt: '2026-12-25T09:00' })).reason, /자동 확인이 오래됐/);
  assert.equal(B.judge(S(), '2026-12-30', null).autoAgree, undefined); // 아직 안 이어짐 — 예전 그대로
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

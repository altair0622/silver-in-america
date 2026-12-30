'use strict';
// Bilt 한 칸(지안 12-30) — 지어낸 상태 파일만. 실제 상태·경로는 저장소에 안 들어간다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const B = require('../server/bilt.js');
const { build } = require('../server/phone-status.js');
const { render } = require('../server/bills-page.js');
const { runDaily } = require('../server/daily.js');

const S = (o = {}) => ({ cycleStart: '2026-12-07', cycleEnd: '2027-01-06', checkedAt: '2026-12-30T21:00', living: 'ok', housing: 'posted', autopayDate: '2027-01-03', ...o });

test('설정이 없으면 칸 없음, 설정은 있는데 파일이 없으면 다시 확인 필요', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bilt-'));
  assert.equal(B.read(dir), null);
  assert.equal(B.judge(B.read(dir), '2026-12-31'), null);
  fs.writeFileSync(path.join(dir, 'bilt-config.json'), JSON.stringify({ statusFile: path.join(dir, 'none.json') }));
  const v = B.judge(B.read(dir), '2026-12-31');
  assert.equal(v.recheck, true); assert.match(v.reason, /파일이 없/);
  fs.writeFileSync(path.join(dir, 'none.json'), JSON.stringify(S()));
  assert.equal(B.judge(B.read(dir), '2026-12-31').recheck, false);
  fs.rmSync(dir, { recursive: true });
});

test('오래된 확인·마감 가까운데 이틀 넘음·주기 지남은 다시 확인 필요', () => {
  assert.equal(B.judge(S(), '2026-12-31').recheck, false);
  assert.equal(B.judge(S(), '2026-12-31').daysLeft, 6);
  assert.equal(B.judge(S({ checkedAt: '2026-12-20T09:00' }), '2026-12-28').recheck, true); // 8일
  assert.equal(B.judge(S({ checkedAt: '2026-12-30T09:00' }), '2027-01-03').recheck, true); // 3일 남음, 4일 전 확인
  assert.equal(B.judge(S({ checkedAt: '2027-01-02T09:00' }), '2027-01-04').recheck, false); // 2일 남음, 2일 전 확인
  assert.equal(B.judge(S(), '2027-01-07').recheck, true); // 주기 지남
  assert.equal(B.judge(S({ living: 'weird' }), '2026-12-31').living, 'unknown');
});

test('알림: 마감 3일 전 아침에만, 끝났으면 없음, 금액 없음', () => {
  const day = '2027-01-03';
  assert.equal(B.alertFor(B.judge(S({ checkedAt: '2027-01-02T09:00' }), day), day), null); // 다 됨
  const m = B.alertFor(B.judge(S({ housing: 'waiting', checkedAt: '2027-01-02T09:00' }), day), day);
  assert.equal(m.title, 'Bilt 마감 3일 전'); assert.match(m.body, /집 대출 아직/); assert.ok(!/\$|\d{4}/.test(m.body));
  assert.match(B.alertFor(B.judge(S({ checkedAt: '2026-12-25T09:00' }), day), day).body, /다시 확인/);
  assert.equal(B.alertFor(B.judge(S({ housing: 'waiting' }), '2027-01-02'), '2027-01-02'), null); // 4일 전
  assert.equal(B.alertFor(B.judge({ missing: true }, day), day), null); // 마감일 모르면 알림 없음(화면에만)
});

const copy = { graceDays: 3, homes: [{ id: 'me', name: '우리 집' }, { id: 'dad', name: '아버님 댁' }], accounts: [{ id: 'a1', last4: '1111', home: 'me' }], payments: [],
  bills: [{ id: 'bc', vendor: 'Bilt', kind: '카드값', method: 'auto', dueDay: 3, accountId: 'a1', home: 'me' },
    { id: 'dw', vendor: 'City Water', kind: '수도', method: 'auto', dueDay: 20, home: 'dad' }] };
const st = { ...build(copy, [{ id: 't1', accountId: 'x', date: '2026-12-03', name: 'BILT CARD PAYMENT', merchant: '', amount: 900, pending: false, mask: '1111', category: '' }], '2026-12-31'), bankOk: true, at: '2026-12-31T14:00:00Z' };

test('폰: 대표 댁에만 Bilt 칸, 상태마다 글, 다시 확인 필요면 ✓ 없음, 금액 없음', () => {
  const ok = render(st, { home: 'me' }, B.judge(S(), '2026-12-31'));
  assert.match(ok, /Bilt 카드/); assert.match(ok, /마감 1월 6일 · 6일 남음/);
  assert.match(ok, /생활비<\/b><\/div><span class="badge">✓ 됨/); assert.match(ok, /집 대출<\/b><\/div><span class="badge">✓ 찍힘/);
  assert.match(ok, /재윤이 12월 30일에 확인 · 자동 결제 1월 3일/);
  assert.match(ok, /카드값.*은행 거래/); // 은행에서 빠져나간 카드값은 자동으로
  assert.ok(!/\$900|900\.|1111/.test(ok.split('Bilt 카드')[1].split('</div>')[0]));
  assert.match(render(st, { home: 'me' }, B.judge(S({ living: 'tight', housing: 'waiting' }), '2026-12-31')), /아슬[\s\S]*아직[\s\S]*환불이 들어오면/);
  assert.match(render(st, { home: 'me' }, B.judge(S({ living: 'short' }), '2026-12-31')), /모자람/);
  const old = render(st, { home: 'me' }, B.judge(S({ checkedAt: '2026-12-20T09:00' }), '2026-12-31'));
  const box = old.split('Bilt 카드')[1].split('</div>')[0];
  assert.match(box, /다시 확인 필요/); assert.ok(!box.includes('✓'), box);
  const none = render(st, { home: 'me' }, B.judge({ missing: true }, '2026-12-31'));
  assert.match(none, /다시 확인 필요<\/b> — 재윤의 확인 파일이 없어요/);
  assert.ok(!render(st, { home: 'dad' }, B.judge(S(), '2026-12-31')).includes('Bilt'), '아버님 댁엔 없음');
  assert.ok(!render(st, { home: 'me' }, null).includes('Bilt 카드'), '설정 없으면 없음');
});

test('9시 확인: 마감 3일 전 알림은 한 주기에 한 번', async () => {
  const sent = [];
  const w = { state: { ownNames: [], checked: [] }, today: '2027-01-03', sync: async () => ({ relink: [] }), bankUpdates: async () => ['2027-01-03T08:00:00Z'],
    transactions: () => [], phones: () => 1, save() {}, log() {}, send: async m => { sent.push(m.body); return { subs: 1, sent: 1 }; },
    bilt: () => ({ key: '2027-01-06', message: { title: 'Bilt 마감 3일 전', body: '1월 6일 마감 — 집 대출 아직이에요' } }) };
  await runDaily(w); await runDaily(w);
  assert.deepEqual(sent, ['1월 6일 마감 — 집 대출 아직이에요']);
});

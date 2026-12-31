'use strict';
// 알림이 온 돈 보기(12-31 지안) — 지어낸 거래로만. 알림 글에는 금액·가게가 없고, 폰 /bills 에만 보인다
const test = require('node:test');
const assert = require('node:assert');
const A = require('../server/alerts.js');
const { runDaily } = require('../server/daily.js');
const Page = require('../server/bills-page.js');

const tx = (id, date, name, amount, more = {}) => ({ id, accountId: 'a', date, name, merchant: '', amount, pending: false, ...more });
const base = [tx('b1', '2026-01-01', 'POWER CO', 120), tx('b2', '2026-03-25', 'POWER CO', 120)];
const odd = tx('odd', '2026-04-01', 'ZELLE TO NEW MAN', 820, { merchant: 'Made Up Home Service' });

test('까닭 글: 규칙마다 우리말 한 줄, 수표는 받는 곳이 안 보인다고', () => {
  assert.deepEqual(A.reasonText(['new-big'], false), ['처음 보는 곳으로 $500 넘게 나갔어요.']);
  assert.match(A.reasonText(['new-big'], true)[0], /^수표로 \$500 넘게.*안 보여요/);
  assert.deepEqual(A.reasonText(['new-big', 'repeat'], false, A.DEFAULTS, true), ['처음 보는 곳으로 큰돈이 나갔어요.', '처음 보는 곳으로 14일 안에 여러 번, 합쳐서 큰돈이 나갔어요.']);
  assert.equal(A.reasonText(['risky', 'spike'], false).length, 2);
});

test('하루 확인: 알림 글은 건수만, 자세한 줄(날짜·가게·금액·까닭·집)은 따로 남기고 누르면 갈 주소를 붙인다', async () => {
  let saved = null; const sent = [], logs = [];
  const w = { state: { ownNames: [], checked: ['b1', 'b2'] }, today: '2026-04-02', sync: async () => ({ relink: [] }), bankUpdates: async () => ['2026-04-02T08:00:00Z'],
    transactions: () => [...base, odd], phones: () => 1, save: () => {}, log: t => logs.push(t),
    accountHomeIds: () => ({ a: { id: 'dad', name: '아버님 댁' } }), saveAlerts: l => { saved = l; },
    send: async m => { sent.push(m); return { subs: 1, sent: 1 }; } };
  await runDaily(w);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body, '평소와 다른 출금이 1건 있어요 (아버님 댁 1건)');
  assert.equal(sent[0].url, 'bills?home=dad#alerts');
  assert.doesNotMatch(JSON.stringify(sent[0]) + logs.join('\n'), /820|Made Up|NEW MAN/);
  assert.deepEqual(saved.map(e => [e.id, e.date, e.name, e.amount, e.homeId, e.home, e.reasons]), [['odd', '2026-04-01', 'Made Up Home Service', 820, 'dad', '아버님 댁', ['new-big']]]);
  assert.equal(saved[0].why[0], '처음 보는 곳으로 $500 넘게 나갔어요.');
});

test('집을 모르거나 여러 집이면 주소에 집을 안 붙인다', () => {
  assert.equal(A.alertUrl([{ homeId: null }]), 'bills#alerts');
  assert.equal(A.alertUrl([{ homeId: 'me' }, { homeId: 'dad' }]), 'bills#alerts');
});

test('지난 목록과 합치기: 같은 거래 하나, 30일 지난 것 버림, 처음 찾은 날 유지', () => {
  const old = [{ id: 'x', date: '2026-01-01', found: '2026-01-02' }, { id: 'y', date: '2026-03-30', found: '2026-03-31' }];
  const m = A.mergeView(old, [{ id: 'y', date: '2026-03-30', found: '2026-04-02', amount: 1 }, { id: 'z', date: '2026-04-01', found: '2026-04-02' }], '2026-04-02');
  assert.deepEqual(m.map(e => [e.id, e.found]), [['z', '2026-04-02'], ['y', '2026-03-31']]);
});

const st = over => ({ month: '2026-04', today: '2026-04-02', items: [], later: [], prevMissed: [], counts: {}, bankOk: true, at: '2026-04-02T09:00:00Z',
  homes: [{ id: 'me', name: '우리 집' }, { id: 'dad', name: '아버님 댁' }],
  alerts: [{ id: 'odd', date: '2026-04-01', name: 'Made Up Home Service', amount: 820, check: false, reasons: ['new-big'], why: ['처음 보는 곳으로 $500 넘게 나갔어요.'], homeId: 'dad', home: '아버님 댁' },
    { id: 'old', date: '2026-03-01', name: 'Too Old Shop', amount: 900, why: ['x'], homeId: 'dad' }], ...over });

test('폰 /bills: 그 집 화면 맨 위에 어느 돈인지·왜, 14일 지난 것은 안 보임', () => {
  const h = Page.render(st(), { home: 'dad' });
  assert.match(h, /id="alerts"/);
  assert.match(h, /평소와 다른 돈 1건/);
  assert.match(h, /\$820\.00/);
  assert.match(h, /4월 1일 · Made Up Home Service/);
  assert.match(h, /왜 알려 드렸나<\/b><br>처음 보는 곳으로 \$500 넘게 나갔어요\.<br>사기라는 뜻은 아니에요/);
  assert.doesNotMatch(h, /Too Old Shop/);
});

test('다른 집 화면에는 한 줄 링크만, 금액을 안 보기로 한 집은 "큰돈"', () => {
  const me = Page.render(st(), { home: 'me' });
  assert.doesNotMatch(me, /Made Up|\$820/);
  assert.match(me, /href="\?home=dad[^"]*#alerts">아버님 댁에도 평소와 다른 돈 1건 — 보기/);
  const hid = Page.render(st({ homes: [{ id: 'me', name: '우리 집' }, { id: 'dad', name: '아버님 댁', amounts: false }] }), { home: 'dad' });
  assert.match(hid, /<p class="big">큰돈<\/p>/);
  assert.doesNotMatch(hid, /\$820/);
  assert.match(hid, /금액을 안 보기로 했어요/);
  assert.match(hid, /처음 보는 곳으로 큰돈이 나갔어요\./);
  assert.doesNotMatch(hid, /\$500/); // 까닭 글에도 금액이 남지 않게(지안 12-31)
});

test('알림이 없으면 칸도 없다', () => {
  assert.doesNotMatch(Page.render(st({ alerts: [] }), { home: 'dad' }), /id="alerts"/);
  assert.doesNotMatch(Page.render(st({ alerts: undefined }), {}), /id="alerts"/);
});

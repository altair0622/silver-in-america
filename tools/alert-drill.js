'use strict';
/*
 * 알림 소방 훈련: 가짜 큰 출금 한 건을 '기억 속에서만' 더해 매일 확인(runDaily)을 그대로 돌리고, 진짜 폰으로 알림을 보낸다.
 * 은행 자료(store)·알림 기록(alerts.json)·로그는 하나도 안 바꾼다 — 가짜 건은 이 프로그램이 끝나면 사라진다.
 * 알림 제목은 '시험 — 공과금 확인'. 실행: node tools/alert-drill.js   (대표 12-17 "문제를 만들어서 되는지 확인해보자")
 */
const fs = require('node:fs');
const path = require('node:path');
const { runDaily } = require('../server/daily.js');
const bank = require('../server/server.js');
const phone = require('../server/push-server.js');

(async () => {
  const today = new Date().toLocaleDateString('sv');
  const real = Object.values(bank.readStore().tx);
  const state = JSON.parse(fs.readFileSync(path.join(__dirname, '../server/.data/alerts.json'), 'utf8'));
  // 가장 오래 이어진 계좌(배우는 기간 60일이 지난 곳)에 가짜 건을 붙인다
  const first = {};
  for (const t of real) if (!first[t.accountId] || t.date < first[t.accountId]) first[t.accountId] = t.date;
  const accountId = Object.keys(first).sort((a, b) => first[a].localeCompare(first[b]))[0];
  const fake = { id: `drill-${Date.now()}`, accountId, date: today, amount: 1500, name: 'DRILL TEST PAYEE', merchant: 'Drill Test', pending: false, category: '' };

  const r = await runDaily({
    state: { ...state, checked: [...state.checked] }, today,
    sync: async () => ({ relink: [] }), bankUpdates: async () => [today],
    transactions: () => [...real, fake], phones: () => phone.readStore().subs.length,
    send: async m => { const subs = phone.readStore().subs.length; return { subs, ...(await phone.sendAll({ ...m, title: '시험 — 공과금 확인' })) }; },
    save: () => {}, log: t => console.log('  ' + t),
  });
  console.log(`결과: 코드 ${r.code} · 알린 건 ${r.status.alerted} · 폰 ${r.status.phones}대 (기록은 안 바뀜)`);
  process.exit(0);
})().catch(e => { console.error('훈련 실패:', e.message); process.exit(4); });

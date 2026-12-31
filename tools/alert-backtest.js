'use strict';
/*
 * 이 PC 에 받아 둔 거래로 알림이 한 달에 몇 번 울렸을지 거꾸로 세어 본다. 건수만 찍는다(금액·이름 없음).
 * 실행: node tools/alert-backtest.js
 */
const fs = require('node:fs');
const path = require('node:path');
const A = require('../server/alerts.js');
const s = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', '.data', 'store-production.json'), 'utf8'));
// --cards: 카드(신용) 거래에만 같은 규칙을 대 봄(지안 12-31 — 카드도 알림에 넣을지 정하기 전). 기본은 매일 확인과 같게 통장만
const isCard = a => Boolean(a && (a.type === 'credit' || /bilt|cardless/i.test(a.institution || ''))); // server/server.js 와 같은 규칙
const cardsOnly = process.argv.includes('--cards');
const txs = Object.values(s.tx).filter(t => !t.pending && isCard(s.accounts[t.accountId]) === cardsOnly);
const dates = txs.map(t => t.date).sort();
const months = ((Date.parse(dates.at(-1)) - Date.parse(dates[0])) / 864e5 - A.DEFAULTS.warmupDays) / 30.4;

let own = {};
try { own = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', '.data', 'alerts.json'), 'utf8')); } catch { /* 없으면 그냥 센다 */ }
function run(opts) {
  const hits = A.findUnusual(txs, { ownNames: own.ownNames, ...opts }), rules = {}, byMonth = {};
  for (const h of hits) {
    for (const r of h.reasons) rules[r] = (rules[r] || 0) + 1;
    (byMonth[h.date.slice(0, 7)] ??= new Set()).add(h.date);
  }
  const days = new Set(hits.map(h => h.date)).size;
  return { 걸린_건수: hits.length, 알림_횟수: days, 한달_평균: Number((days / months).toFixed(1)), 규칙별: JSON.stringify(rules),
    달별: JSON.stringify(Object.fromEntries(Object.entries(byMonth).map(([k, v]) => [k, v.size]))) };
}

console.log(`${cardsOnly ? '카드만' : '통장만'} · 거래 ${dates[0]} ~ ${dates.at(-1)} · 배우는 ${A.DEFAULTS.warmupDays}일 빼고 ${months.toFixed(1)}달`);
for (const v of [100, 200, 300, 500, 1000, 2000]) console.log(`처음 보는 곳 $${v} 이상:`, run({ newBig: v, repeatSum: v }));
for (const [times, min] of [[2, 1000], [3, 500], [5, 1000]]) console.log(`늘 가던 곳 ${times}배·$${min}:`, run({ spikeTimes: times, spikeMin: min }));
console.log('배우는 기간 30일:', run({ warmupDays: 30 }));

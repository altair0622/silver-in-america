'use strict';
/*
 * 카드 신호 재기 — 건수만 찍는다(금액·가게·날짜 없음).
 *   node tools/card-eval.js            지어낸 집 40곳: 1~20 은 기준 고르기용, 21~40 은 확인용(따로 센다)
 *   node tools/card-eval.js --real     + 대표 댁 카드 기록에 대면 한 달 몇 건(앞 절반/뒤 절반). 자료는 저장소 밖, 결과는 건수만
 *   --threshold 2.5, --base p95|norecur|median, --newAlways 500, --knownMin 500, --knownTimes 3, --medTimes 8 로 바꿔 볼 수 있다.
 * 장면마다 세 칸: 알림으로 잡음 / 알림은 없지만 "이번 달 처음 본 가게" 목록에는 보임 / 둘 다 놓침.
 * 헛알림은 사건 수(하루 한 번)로 센다. 지어낸 자료로 맞춘 숫자는 진짜 실력이 아니다.
 */
const { scoreCard, newShops } = require('../server/card-alerts.js');
const sim = require('../tests/card-sim.js');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const sarg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const opts = { threshold: arg('--threshold', 2), base: sarg('--base', 'norecur'), newAlways: arg('--newAlways', 500), knownMin: arg('--knownMin', 500), knownTimes: arg('--knownTimes', 3), medTimes: arg('--medTimes', 8) };
const MONTHS = (sim.DAYS - 30) / 30.4; // 처음 30일은 배우는 기간이라 안 울림

function listed(txs, ids) {
  const want = txs.filter(t => ids.includes(t.id));
  const months = [...new Set(want.map(t => t.date.slice(0, 7)))];
  return months.some(m => newShops(txs, m, opts).items.some(i => ids.includes(i.id)));
}
function run(seeds) {
  let fa = 0, shops = 0; const why = {};
  for (const s of seeds) {
    const h = sim.household(s);
    const hits = scoreCard(h, opts); fa += new Set(hits.map(x => x.date)).size; // 헛알림은 날짜로 묶어 '사건'으로 센다
    for (const x of hits) { const k = x.signals.filter(g => g !== 'new').join('+') || 'new'; why[k] = (why[k] || 0) + 1; }
    for (let m = 2; m <= 6; m++) shops += newShops(h, `2026-0${m}`, opts).items.length;
  }
  const row = { perMonth: fa / seeds.length / MONTHS, shopsPerMonth: shops / seeds.length / 5, why };
  for (const kind of sim.SCENES) {
    let alert = 0, list = 0, miss = 0;
    for (const s of seeds) for (let v = 0; v < 3; v++) {
      const { txs, ids, must } = sim.withScene(s, kind, v);
      if (scoreCard(txs, opts).some(a => must.includes(a.id))) alert++; // 그 거래 자체가 결과에 있어야(같은 날 다른 거래로는 안 침)
      else if (listed(txs, ids)) list++; else miss++;
    }
    row[kind] = [alert, list, miss];
  }
  return row;
}
const tune = run(Array.from({ length: 20 }, (_, i) => i + 1));
const check = run(Array.from({ length: 20 }, (_, i) => i + 21));
console.log(`기준 ${JSON.stringify(opts)} (지어낸 자료 — 진짜 실력 아님). 장면 칸: 알림/목록만/놓침 (60번 가운데)`);
console.log(`헛알림(사건)/집/달: 고르기용 ${tune.perMonth.toFixed(2)} · 확인용 ${check.perMonth.toFixed(2)}`);
console.log(`처음 본 가게 목록/집/달: 고르기용 ${tune.shopsPerMonth.toFixed(1)} · 확인용 ${check.shopsPerMonth.toFixed(1)}`);
console.log('헛알림 까닭(확인용):', JSON.stringify(check.why));
for (const k of sim.SCENES) console.log(`${k.padEnd(11)} 고르기 ${tune[k].join('/').padEnd(9)} 확인 ${check[k].join('/')}`);

if (process.argv.includes('--real')) {
  const path = require('path');
  const s = require(path.join(__dirname, '..', 'server', '.data', 'store-production.json'));
  const isCard = a => Boolean(a && (a.type === 'credit' || /bilt|cardless/i.test(a.institution || '')));
  const tx = Object.values(s.tx).filter(t => isCard(s.accounts[t.accountId]));
  const hits = scoreCard(tx, opts), events = new Set(hits.map(h => h.date)).size;
  const d = tx.map(t => t.date).sort(), start = Date.parse(d[0]), end = Date.parse(d.at(-1)), mid = (start + 30 * 864e5 + end) / 2;
  const months = Math.max(0.01, (end - start) / 864e5 - 30) / 30.4;
  const first = hits.filter(h => Date.parse(h.date) < mid).length;
  console.log(`대표 댁 카드: 거래 ${tx.length}건, 배운 뒤 ${months.toFixed(1)}달, 울린 거래 ${hits.length}건 · 사건(날짜) ${events}건 (앞 절반 ${first} / 뒤 절반 ${hits.length - first}) = 한 달 ${(events / months).toFixed(1)}건`);
  const sig = {}; for (const h of hits) for (const k of h.signals) sig[k] = (sig[k] || 0) + 1;
  console.log('울린 신호 수:', JSON.stringify(sig));
  // 귀 확인(지안 12-31): 카드마다 마지막 날에 지어낸 처음 가게를 메모리에서만 얹어 울리는지. 울림 여부만 찍는다
  const accs = [...new Set(tx.map(t => t.accountId))];
  for (const v of [300, 500, 900, 3000]) {
    const rang = accs.filter(a => { const mine = tx.filter(t => t.accountId === a), last = mine.map(t => t.date).sort().at(-1); return scoreCard([...mine, { id: 'canary', date: last, name: 'ZZCANARY QQTEST', amount: v }], opts).some(h => h.id === 'canary'); }).length;
    console.log(`처음 가게 $${v} 얹기: 카드 ${accs.length}곳 중 ${rang}곳 울림`);
  }
  const ms = [...new Set(d.map(x => x.slice(0, 7)))];
  console.log('달마다 처음 본 가게 수:', ms.map(m => { const r = newShops(tx, m, opts); return r.learning ? '배우는 중' : r.items.length; }).join(', '));
}

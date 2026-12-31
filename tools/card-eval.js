'use strict';
/*
 * 카드 신호 재기 — 건수만 찍는다(금액·가게·날짜 없음).
 *   node tools/card-eval.js            지어낸 집 40곳: 1~20 은 기준 고르기용, 21~40 은 확인용(따로 센다)
 *   node tools/card-eval.js --real     + 대표 댁 카드 기록에 대면 한 달 몇 건(앞 절반/뒤 절반 나눠). 자료는 저장소 밖, 결과는 건수만
 *   --threshold 2.5 처럼 기준을 바꿔 볼 수 있다.
 * 지어낸 자료로 맞춘 숫자는 진짜 실력이 아니다(규칙 만든 사람이 장면도 만들었다).
 */
const { scoreCard } = require('../server/card-alerts.js');
const sim = require('../tests/card-sim.js');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const opts = { threshold: arg('--threshold', 2) };
const MONTHS = (sim.DAYS - 30) / 30.4; // 처음 30일은 배우는 기간이라 안 울림

function run(seeds) {
  const row = { false: 0 };
  for (const s of seeds) row.false += scoreCard(sim.household(s), opts).length;
  row.perMonth = row.false / seeds.length / MONTHS;
  for (const kind of sim.SCENES) {
    let hit = 0, n = 0;
    for (const s of seeds) for (let v = 0; v < 3; v++) {
      const { txs, ids } = sim.withScene(s, kind, v); n++;
      if (scoreCard(txs, opts).some(a => ids.includes(a.id))) hit++;
    }
    row[kind] = `${hit}/${n}`;
  }
  return row;
}
const tune = run(Array.from({ length: 20 }, (_, i) => i + 1));
const check = run(Array.from({ length: 20 }, (_, i) => i + 21));
console.log(`기준 ${opts.threshold} (지어낸 자료 — 진짜 실력 아님)`);
console.log('묶음      헛알림/집/달  ' + sim.SCENES.join('  '));
for (const [nm, r] of [['고르기용', tune], ['확인용', check]])
  console.log(`${nm.padEnd(8)}  ${r.perMonth.toFixed(2).padStart(10)}    ` + sim.SCENES.map(k => r[k]).join('  '));

if (process.argv.includes('--real')) {
  const path = require('path');
  const s = require(path.join(__dirname, '..', 'server', '.data', 'store-production.json'));
  const isCard = a => Boolean(a && (a.type === 'credit' || /bilt|cardless/i.test(a.institution || '')));
  const tx = Object.values(s.tx).filter(t => isCard(s.accounts[t.accountId]));
  const hits = scoreCard(tx, opts);
  const d = tx.map(t => t.date).sort(), start = Date.parse(d[0]), end = Date.parse(d.at(-1)), mid = (start + 30 * 864e5 + end) / 2;
  const months = Math.max(0.01, (end - start) / 864e5 - 30) / 30.4;
  const first = hits.filter(h => Date.parse(h.date) < mid).length;
  console.log(`대표 댁 카드: 거래 ${tx.length}건, 배운 뒤 ${months.toFixed(1)}달, 울림 ${hits.length}건 (앞 절반 ${first} / 뒤 절반 ${hits.length - first}) = 한 달 ${(hits.length / months).toFixed(1)}건`);
  const sig = {}; for (const h of hits) for (const k of h.signals) sig[k] = (sig[k] || 0) + 1;
  console.log('울린 신호 수:', JSON.stringify(sig));
}

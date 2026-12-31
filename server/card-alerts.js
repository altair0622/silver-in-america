'use strict';
/*
 * 카드에서 의심쩍은 것만 골라내기(대표 12-31: "카드를 보고 있는데도 우리가 의심쩍은 부분만을 찾아내는 거지").
 * 순수 함수 — 파일·네트워크를 만지지 않는다. 사기라고 판정하지 않고, 한 번 물어볼 만한 것만 고른다.
 * 시험: tests/card-alerts.test.js · 재기: node tools/card-eval.js (지어낸 장면 + 대표 댁 카드 헛알림, 건수만)
 *
 * 두 층(지안 12-31 두 번째 판):
 *  A. 알림 scoreCard — 점수 합이 threshold(기본 2) 이상인 거래를 모두 내보낸다. '하루 여러 번 긁힘'·'처음 곳 여럿' 묶음만 그날 한 건.
 *     (지안 12-31: 하루 한 건만 내보내면 같은 날 뒤의 더 큰 사기가 가려진다.) 헛알림 '사건' 수는 재는 도구가 날짜로 묶어 센다.
 *  B. 목록 newShops — 이번 달 처음 본 가게를 모두(알림 없음). 사람이 "아는 곳이에요 / 모르겠어요"로 훑는다.
 *     $100~400 은 금액만으로 보통 장보기와 가를 수 없어서. 새로 생긴 매달 결제도 여기.
 *
 * A 의 신호(점수):
 *  new        처음 보는 가게                                            0.5
 *  bigNew     처음 보는 가게 $500 이상(배운 거래 수·평소와 상관없이, 통장 규칙과 같은 값) 또는 평소의 2.5배·$150 넘음  2  — 혼자서 울림
 *  knownBig   늘 쓰던 가게인데 그 가게 지금까지 최고의 3배이면서 $500 이상   2
 *  ('평소' = 매달 되풀이되는 가게를 뺀 금액의 95번째 백분위. 큰 정기 결제가 기준을 끌어올려 귀가 먹던 것을 막는다 — 지안 12-31)
 *  big        아는 가게인데 평소의 3배·$150 넘음 / 6배·$500 넘음             1 / 2
 *  burst      하루에 여러 번(4번↑, 그 집 하루 최다+2↑) / 6번↑ — 그날 한 번만  1.5 / 2
 *  newCluster 이틀 안에 처음 보는 가게 셋 이상, 합이 평소의 2배·$150 넘음   2
 *  cardTest   처음 보는 곳 $5 이하 뒤 7일 안 처음 보는 곳 $50 이상          2
 *  trialTrap  35일 안에 처음 본 가게가 $5 이하만 받다가 $20 넘게 오름(무료 체험 덫)  2
 *  dup        같은 가게 같은 금액 2일 안 두 번($20↑) — 전에도 그런 적 있는 곳·숙박은 뺌  2
 *  priceJump  매달 같던 결제가 25%↑ / 60%↑ 오름                         1 / 2
 *  risky      상품권·코인·해외 송금 이름 — 그 집이 전에 쓰던 곳은 뺌          2
 *  foreign    외국 돈(자료에 통화가 있을 때만)                             1
 * 못 보는 것: 시각이 없어 '몇 분 안에'는 하루 단위로만, 위치가 없어 '평소와 먼 곳'은 못 봄, 은행이 아직 안 보낸 거래.
 */
const DAY = 864e5;
const CARD_DEFAULTS = { threshold: 2, warmupDays: 30, newAlways: 500, knownTimes: 3, knownMin: 500, base: 'norecur', medTimes: 8, newTimes: 2.5, newMin: 150, bigTimes: 3, bigMin: 150, hugeTimes: 6, hugeMin: 500,
  burstN: 4, burstHuge: 6, testMax: 5, testBig: 50, testDays: 7, trialDays: 35, trialRise: 20, dupMin: 20, dupDays: 2,
  clusterN: 3, clusterDays: 2, clusterTimes: 2, clusterMin: 150, jump: 0.25, jumpHigh: 0.6, recurMin: 5 };
const RISKY = /gift ?card|vanilla (visa|gift)|razer gold|\bsteam\b|coinbase|crypto|bitcoin|\bbtc\b|kraken|binance|western union|moneygram|\bremitly\b|\bwire (transfer|out)\b/i;
const LODGING = /hotel|motel|\binn\b|resort|lodg|airbnb|vrbo|suites/i;
const NOISE = new Set(['ach', 'pmt', 'payment', 'web', 'pymt', 'ppd', 'id', 'the', 'inc', 'llc', 'on', 'ref', 'to', 'from', 'purchase', 'recurring', 'sq', 'tst', 'pos']);
const words = s => String(s || '').toLowerCase().replace(/[^a-z ]+/g, ' ').split(/\s+/).filter(w => w && !NOISE.has(w));
const key = t => words(t.merchant || t.name).slice(0, 2).join(' ') || '(이름 없음)';
const near = (a, b) => Math.abs(a - b) < 0.005;
function median(xs) { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }
function p95(xs) { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]; }
const usable = txs => txs.filter(t => t.amount > 0 && !t.pending).sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));

// txs: [{id, date, amount(+ 나감), name, merchant?, category?, pending?, iso_currency_code?}] — 카드 거래만.
// 날짜순으로 흘려보내며 그때까지 알던 것만 쓴다. 돌려주는 것: 울린 거래 [{id, date, score, signals}] — 걸린 거래 모두(묶음 신호만 그날 한 건)
function scoreCard(txs, opts = {}) {
  const o = { ...CARD_DEFAULTS, ...opts };
  const list = usable(txs);
  if (!list.length) return [];
  const start = Date.parse(list[0].date);
  const seen = new Map(), dupShops = new Set(); // 가게 → [{at, amount}], 전에 같은 값 두 번이 있던 가게
  const amounts = [], perDay = new Map(), smallNew = [], newAt = [], recur = new Set(); // recur: 매달 되풀이되는 가게(평소에서 뺌)
  let plain = []; // 되풀이 가게를 뺀 금액
  let maxDay = 0, curDay = '', clusterUntil = 0;
  const out = [], groupDays = new Set(); // 묶음 신호(burst·newCluster)가 이미 나온 날
  for (const t of list) {
    const at = Date.parse(t.date), k = key(t), past = seen.get(k) || [];
    if (t.date !== curDay) { if (curDay) maxDay = Math.max(maxDay, perDay.get(curDay) || 0); curDay = t.date; }
    const today = (perDay.get(t.date) || 0) + 1;
    perDay.set(t.date, today);
    const isNew = !past.length;
    const dupNow = t.amount >= o.dupMin && past.some(p => near(p.amount, t.amount) && at - p.at <= o.dupDays * DAY);
    const warm = at - start >= o.warmupDays * DAY;
    // 금액만으로 늘 울리는 것: 배우는 기간·거래 수와 상관없이(거의 안 쓰는 카드가 도둑맞을 때를 놓치지 않게)
    const always = {};
    if (isNew && t.amount >= o.newAlways) always.bigNew = 2;
    if (!isNew && t.amount >= Math.max(o.knownMin, o.knownTimes * Math.max(...past.map(p => p.amount)))) always.knownBig = 2;
    if (warm || Object.keys(always).length) {
      const sig = { ...always }, base = o.base === 'median' ? median(amounts) * o.medTimes / o.newTimes : p95(o.base === 'p95' ? amounts : plain.map(x => x.amount)), known = warm && amounts.length >= 20;
      if (isNew) sig.new = 0.5;
      if (sig.bigNew || sig.knownBig || !warm) { /* 이미 큰돈 신호 — 아래 상대 규칙은 건너뜀 */ }
      else if (known && isNew && t.amount >= Math.max(o.newMin, base * o.newTimes)) sig.bigNew = 2;
      else if (known && !isNew && !past.some(p => Math.abs(p.amount - t.amount) <= p.amount * 0.1)) { // 그 가게에 전에도 비슷한 돈이 나갔으면 평소 일
        if (t.amount >= Math.max(o.hugeMin, base * o.hugeTimes)) sig.big = 2;
        else if (t.amount >= Math.max(o.bigMin, base * o.bigTimes)) sig.big = 1;
      }
      if (warm) {
      if (today >= o.burstN && today >= maxDay + 2) sig.burst = today >= o.burstHuge ? 2 : 1.5;
      if (isNew) {
        const win = newAt.filter(n => at - n.at <= o.clusterDays * DAY);
        if (win.length + 1 >= o.clusterN && at > clusterUntil && win.reduce((s, n) => s + n.amount, t.amount) >= Math.max(o.clusterMin, base * o.clusterTimes)) { sig.newCluster = 2; clusterUntil = at + o.clusterDays * DAY; }
      }
      if (isNew && t.amount >= o.testBig && smallNew.some(s => at - s <= o.testDays * DAY && at >= s)) sig.cardTest = 2;
      // 무료 체험 덫: 이 가게는 35일 안에 처음 봤고, 지금까지 작은 돈($5 이하)만 나갔는데 크게 오름. (커피 뒤 식사 같은 보통 가게는 안 걸리게)
      if (past.length && past.every(p => p.amount <= o.testMax) && at - past[0].at <= o.trialDays * DAY && t.amount - past[0].amount > o.trialRise) sig.trialTrap = 2;
      if (dupNow && !dupShops.has(k) && !LODGING.test(`${t.name} ${t.merchant || ''} ${t.category || ''}`)) sig.dup = 2;
      if (past.length >= 2) {
        const [a, b] = past.slice(-2);
        const monthly = b.at - a.at >= 25 * DAY && b.at - a.at <= 35 * DAY && Math.abs(b.amount - a.amount) <= a.amount * 0.05;
        if (monthly && at - b.at >= 25 * DAY && at - b.at <= 35 * DAY && t.amount - b.amount >= 3) {
          const up = (t.amount - b.amount) / b.amount;
          if (up >= o.jumpHigh) sig.priceJump = 2; else if (up >= o.jump) sig.priceJump = 1;
        }
      }
      if (isNew && RISKY.test(`${t.name} ${t.merchant || ''}`)) sig.risky = 2;
      if (t.iso_currency_code && t.iso_currency_code !== 'USD') sig.foreign = 1;
      }
      const score = Object.values(sig).reduce((s, x) => s + x, 0);
      // 묶음 신호 없이도 걸리는 거래는 늘 내보낸다. 묶음 신호로만 걸리는 거래는 그날 첫 건만(같은 날 9번 긁혀도 한 줄)
      const own = score - (sig.burst || 0) - (sig.newCluster || 0);
      if (score >= o.threshold && (own >= o.threshold || !groupDays.has(t.date))) {
        if (own < o.threshold) groupDays.add(t.date);
        out.push({ id: t.id, date: t.date, score, signals: Object.keys(sig) });
      }
    }
    if (dupNow) dupShops.add(k);
    if (isNew) { newAt.push({ at, amount: t.amount }); if (t.amount <= o.testMax) smallNew.push(at); }
    past.push({ at, amount: t.amount }); seen.set(k, past);
    amounts.push(t.amount);
    if (!recur.has(k) && past.length >= 2) {
      const [a, b] = past.slice(-2), gap = b.at - a.at;
      if (gap >= 25 * DAY && gap <= 35 * DAY && Math.abs(b.amount - a.amount) <= Math.max(a.amount * 0.1, 1)) { recur.add(k); plain = plain.filter(x => x.k !== k); }
    }
    if (!recur.has(k)) plain.push({ k, amount: t.amount });
  }
  return out;
}

// B. 이번 달(ym = 'YYYY-MM', 1일~말일, 긁은 날 기준) 처음 본 가게. 배우는 기간(처음 30일) 안의 것은 뺀다.
// 새로 생긴 매달 결제: 같은 금액이 25~35일 간격으로 두 번째 나온 달에 recur 로 넣는다.
function newShops(txs, ym, opts = {}) {
  const o = { ...CARD_DEFAULTS, ...opts };
  const list = usable(txs);
  if (!list.length) return { learning: true, items: [] };
  const start = Date.parse(list[0].date), seen = new Map(), items = [];
  for (const t of list) {
    const k = key(t), past = seen.get(k) || [], at = Date.parse(t.date);
    if (t.date.startsWith(ym) && at - start >= o.warmupDays * DAY) {
      if (!past.length) items.push({ id: t.id, key: k, date: t.date, name: t.name, amount: t.amount, recur: false });
      else if (past.length === 1 && near(past[0].amount, t.amount) && at - past[0].at >= 25 * DAY && at - past[0].at <= 35 * DAY && t.amount >= o.recurMin)
        items.push({ id: t.id, key: k, date: t.date, name: t.name, amount: t.amount, recur: true });
    }
    past.push({ at, amount: t.amount }); seen.set(k, past);
  }
  // 그 달이 통째로 배우는 기간 안이면 learning(달 중간에 끝나면 끝난 뒤 것만 items 에)
  const [y, mo] = ym.split('-').map(Number), nextMonth = Date.UTC(y, mo, 1);
  return { learning: nextMonth - start <= o.warmupDays * DAY, items };
}

// 쉬운 말(부모님·자녀 화면용). 금액이 안 들어간다
const SAY = {
  new: '처음 보는 가게예요.',
  bigNew: '처음 보는 가게에서 이 집 평소보다 큰돈이 나갔어요.',
  big: '이 집 평소 카드 쓰임보다 훨씬 큰돈이에요.',
  burst: '하루에 여러 번 긁혔어요.',
  newCluster: '이틀 사이에 처음 보는 가게 여러 곳에서 돈이 나갔어요.',
  cardTest: '처음 보는 곳에서 아주 작은 돈이 나간 뒤 곧 큰돈이 나갔어요. 남이 카드를 시험해 볼 때 이렇게 해요.',
  trialTrap: '작은 돈(무료 체험)으로 시작한 곳에서 돈이 크게 올랐어요.',
  dup: '같은 가게에서 같은 금액이 두 번 나갔어요. 두 번 청구됐을 수 있어요.',
  priceJump: '매달 나가던 돈이 갑자기 올랐어요.',
  risky: '상품권·코인·해외 송금으로 보이는 이름이에요. 이런 곳으로 돈을 보내라는 전화가 많아요.',
  foreign: '외국 돈으로 결제됐어요.',
};
const cardReasonText = signals => signals.filter(s => s !== 'new' || signals.length === 1).map(s => SAY[s]).filter(Boolean);

module.exports = { CARD_DEFAULTS, scoreCard, newShops, cardReasonText, cardKey: key };

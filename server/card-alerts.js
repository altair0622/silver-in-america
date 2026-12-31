'use strict';
/*
 * 카드에서 의심쩍은 것만 골라내기(대표 12-31: "카드를 보고 있는데도 우리가 의심쩍은 부분만을 찾아내는 거지").
 * 순수 함수 — 파일·네트워크를 만지지 않는다. 사기라고 판정하지 않고, 한 번 물어볼 만한 것만 고른다.
 * 시험: tests/card-alerts.test.js · 재기: node tools/card-eval.js (지어낸 사기 장면 잡는 수 + 대표 댁 카드 헛알림 수, 건수만)
 *
 * 신호마다 점수를 더해 threshold(기본 2) 이상이면 알린다. "처음 보는 가게" 하나로는 울리지 않는다(0.5점).
 *  new        처음 보는 가게                                    +0.5
 *  big        그 집 평소(지난 카드 거래 95번째 백분위)의 3배·$150 넘게  +1 / 6배·$500 넘게 +2
 *  burst      하루에 여러 번(4번 이상이면서 그 집 하루 최다+2 이상)   +1.5 / 6번 이상 +2
 *  cardTest   처음 보는 곳의 아주 작은 돈($3 이하) 뒤 3일 안에 처음 보는 곳 큰돈($50 이상)  +2
 *  dup        같은 가게 같은 금액이 2일 안에 또($20 이상) — 두 번 청구    +2
 *  priceJump  매달 같은 금액이던 곳이 25% 넘게 오름 +1 / 60% 넘게 +2
 *  newRecur   처음 생긴 매달 결제의 두 번째 달($20 이상) — 무료 체험이 돈 내는 결제로 넘어가는 덫  +2
 *  risky      상품권·코인·해외 송금으로 보이는 이름                     +2
 *  foreign    외국 돈(자료에 통화가 있을 때만)                          +1
 * 못 보는 것: 시각이 없어 '몇 분 안에 여러 번'은 하루 단위로만, 위치가 없어 '평소와 먼 곳'은 못 봄, 은행이 아직 안 보낸 거래.
 */
const DAY = 864e5;
const CARD_DEFAULTS = { threshold: 2, warmupDays: 30, bigTimes: 3, bigMin: 150, hugeTimes: 6, hugeMin: 500, burstN: 4, burstHuge: 6, testMax: 3, testBig: 50, testDays: 3,
  dupMin: 20, dupDays: 2, jump: 0.25, jumpHigh: 0.6, recurMin: 20 };
const RISKY = /gift ?card|vanilla (visa|gift)|razer gold|\bsteam\b|coinbase|crypto|bitcoin|\bbtc\b|kraken|binance|western union|moneygram|\bremitly\b|\bwire (transfer|out)\b/i;
const NOISE = new Set(['ach', 'pmt', 'payment', 'web', 'pymt', 'ppd', 'id', 'the', 'inc', 'llc', 'on', 'ref', 'to', 'from', 'purchase', 'recurring', 'sq', 'tst', 'pos']);
const words = s => String(s || '').toLowerCase().replace(/[^a-z ]+/g, ' ').split(/\s+/).filter(w => w && !NOISE.has(w));
const key = t => words(t.merchant || t.name).slice(0, 2).join(' ') || '(이름 없음)';
const near = (a, b) => Math.abs(a - b) < 0.005;
function p95(xs) { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]; }

// txs: [{id, date, amount(+ 나감), name, merchant?, pending?, iso_currency_code?}] — 카드 거래만. 날짜순으로 흘려보내며 그때까지 알던 것만 쓴다.
function scoreCard(txs, opts = {}) {
  const o = { ...CARD_DEFAULTS, ...opts };
  const list = txs.filter(t => t.amount > 0 && !t.pending).sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  if (!list.length) return [];
  const start = Date.parse(list[0].date);
  const seen = new Map(); // 가게 → [{at, amount}]
  const amounts = [], perDay = new Map(), smallNew = [];
  let maxDay = 0, curDay = '';
  const out = [];
  for (const t of list) {
    const at = Date.parse(t.date), k = key(t), past = seen.get(k) || [];
    if (t.date !== curDay) { if (curDay) maxDay = Math.max(maxDay, perDay.get(curDay) || 0); curDay = t.date; }
    const today = (perDay.get(t.date) || 0) + 1;
    perDay.set(t.date, today);
    const isNew = !past.length;
    if (at - start >= o.warmupDays * DAY) {
      const sig = {};
      if (isNew) sig.new = 0.5;
      const base = p95(amounts);
      if (amounts.length >= 20) {
        if (t.amount >= Math.max(o.hugeMin, base * o.hugeTimes)) sig.big = 2;
        else if (t.amount >= Math.max(o.bigMin, base * o.bigTimes)) sig.big = 1;
      }
      if (today >= o.burstN && today >= maxDay + 2) sig.burst = today >= o.burstHuge ? 2 : 1.5;
      if (isNew && t.amount >= o.testBig && smallNew.some(s => at - s <= o.testDays * DAY && at >= s)) sig.cardTest = 2;
      if (t.amount >= o.dupMin && past.some(p => near(p.amount, t.amount) && at - p.at <= o.dupDays * DAY)) sig.dup = 2;
      // 매달 같은 금액이던 곳(앞 두 번이 25~35일 간격, 금액 5% 안)
      if (past.length >= 2) {
        const [a, b] = past.slice(-2);
        const monthly = b.at - a.at >= 25 * DAY && b.at - a.at <= 35 * DAY && Math.abs(b.amount - a.amount) <= a.amount * 0.05;
        if (monthly && at - b.at >= 25 * DAY && at - b.at <= 35 * DAY) {
          const up = (t.amount - b.amount) / b.amount;
          if (up >= o.jumpHigh && t.amount - b.amount >= 3) sig.priceJump = 2; else if (up >= o.jump && t.amount - b.amount >= 3) sig.priceJump = 1;
        }
      }
      // 처음 생긴 매달 결제: 이 가게의 첫 거래가 두 달 안, 바로 앞 거래가 25~35일 전·같은 금액
      if (past.length === 1 && at - past[0].at >= 25 * DAY && at - past[0].at <= 35 * DAY && near(past[0].amount, t.amount) && t.amount >= o.recurMin) sig.newRecur = 2;
      if (RISKY.test(`${t.name} ${t.merchant || ''}`)) sig.risky = 2;
      if (t.iso_currency_code && t.iso_currency_code !== 'USD') sig.foreign = 1;
      const score = Object.values(sig).reduce((s, x) => s + x, 0);
      if (score >= o.threshold) out.push({ id: t.id, date: t.date, score, signals: Object.keys(sig) });
    }
    if (isNew && t.amount <= o.testMax) smallNew.push(at);
    past.push({ at, amount: t.amount }); seen.set(k, past);
    amounts.push(t.amount);
  }
  return out;
}

// 쉬운 말(부모님·자녀 화면용). 금액을 끈 집도 금액이 안 들어간다
const SAY = {
  new: '처음 보는 가게예요.',
  big: '이 집 평소 카드 쓰임보다 훨씬 큰돈이에요.',
  burst: '하루에 여러 번 긁혔어요.',
  cardTest: '처음 보는 곳에서 아주 작은 돈이 나간 뒤 곧 큰돈이 나갔어요. 남이 카드를 시험해 볼 때 이렇게 해요.',
  dup: '같은 가게에서 같은 금액이 두 번 나갔어요. 두 번 청구됐을 수 있어요.',
  priceJump: '매달 나가던 돈이 갑자기 올랐어요.',
  newRecur: '새로 생긴 매달 결제예요. 신청하신 건지 확인해 보세요.',
  risky: '상품권·코인·해외 송금으로 보이는 이름이에요. 이런 곳으로 돈을 보내라는 전화가 많아요.',
  foreign: '외국 돈으로 결제됐어요.',
};
const cardReasonText = signals => signals.filter(s => s !== 'new' || signals.length === 1).map(s => SAY[s]).filter(Boolean);

module.exports = { CARD_DEFAULTS, scoreCard, cardReasonText, cardKey: key };

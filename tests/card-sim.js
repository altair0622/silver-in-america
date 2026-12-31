'use strict';
/*
 * 지어낸 카드 기록 — 한 집 6개월치 보통 살림 + 숨겨 둔 사기 장면. 이름·금액은 모두 지어낸 것(진짜 가게 아님).
 * 씨앗(seed)이 같으면 같은 기록이 나온다. 이 자료로 맞춘 숫자는 진짜 실력이 아니다 — 규칙을 만든 사람이 장면도 만들었으니까.
 */
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const START = Date.UTC(2026, 0, 1), DAY = 864e5, DAYS = 182;

function household(seed) {
  const r = rng(seed), pick = a => a[Math.floor(r() * a.length)], amt = (lo, hi) => Math.round((lo + r() * (hi - lo)) * 100) / 100;
  const txs = [];
  let n = 0;
  const add = (d, name, amount) => txs.push({ id: `s${seed}-${n++}`, date: iso(START + d * DAY), name, amount });
  const groceries = ['MADEUP GROCER', 'MADEUP MARKET'], dining = ['MADEUP DINER', 'MADEUP NOODLE', 'MADEUP CAFE', 'MADEUP PIZZA'];
  const subs = [['MADEUP STREAM', amt(9, 18)], ['MADEUP PHONE CO', amt(40, 80)]];
  for (let d = 0; d < DAYS; d++) {
    if (r() < 2 / 7) add(d, pick(groceries), amt(30, 140));
    if (r() < 1 / 7) add(d, 'MADEUP GAS', amt(30, 60));
    if (r() < 1.5 / 7) add(d, pick(dining), amt(12, 70));
    if (r() < 0.5 / 7) add(d, 'MADEUP PHARMACY', amt(8, 45));
    if (r() < 0.7 / 7) add(d, 'MADEUP ONLINE STORE', amt(10, 90));
    if (r() < 0.6 / 30) { add(d, 'MADEUP CAFE', 4.75); add(d, 'MADEUP CAFE', 4.75); } // 커피 두 잔 — 진짜 두 번이지만 $20 아래
    if (r() < 3 / 30) add(d, `MADEUP NEWSHOP ${seed}-${d}`, amt(10, 120)); // 한 달 3번쯤 처음 보는 가게(평범)
    if (r() < 0.5 / 30) add(d, `MADEUP BIGSTORE ${seed}-${d}`, amt(250, 900)); // 두 달에 한 번쯤 처음 보는 곳에서 큰 물건(평범)
    if (d % 30 === 12) for (const [nm, a] of subs) add(d, nm, a);
    if (seed % 3 === 0 && d >= 60 && d % 30 === 20) add(d, 'MADEUP NEW GYM', 35); // 세 집에 한 집은 석 달째부터 진짜로 새 매달 결제(헛알림 재기용)
  }
  return txs;
}

// 사기 장면: 넣은 거래 id 를 돌려준다. at = 장면이 시작하는 날(60일 넘어서)
const SCENES = {
  burst: (add, r, at) => { const k = 5 + Math.floor(r() * 4); return Array.from({ length: k }, (_, i) => add(at, `MADEUP ODD SHOP ${i}`, 20 + Math.round(r() * 70))); },
  cardTest: (add, r, at) => [add(at, 'MADEUP TINY CHARGE', 1.0), add(at + (r() < 0.5 ? 0 : 1), 'MADEUP ELECTRONICS', 250 + Math.round(r() * 650))],
  dup: (add, r, at) => { const a = 30 + Math.round(r() * 200) + 0.49; return [add(at, 'MADEUP HOTEL', a), add(at + 1, 'MADEUP HOTEL', a)]; },
  priceJump: (add, r, at, base) => { const s = base.find(t => t.name === 'MADEUP STREAM'); return [add(at, 'MADEUP STREAM', Math.round(s.amount * (1.7 + r()) * 100) / 100, true)]; },
  newRecur: (add, r, at) => { const a = 29.99; return [add(at, 'MADEUP TRIAL CLUB', a), add(at + 30, 'MADEUP TRIAL CLUB', a), add(at + 60, 'MADEUP TRIAL CLUB', a)]; },
  bigNew: (add, r, at) => [add(at, 'MADEUP JEWELRY', 1500 + Math.round(r() * 2500))],
  risky: (add, r, at) => [add(at, 'MADEUP GIFT CARD MALL', 100 + Math.round(r() * 400))],
};

// 장면 하나를 넣은 기록. priceJump 는 매달 결제일(12일 뒤)에 맞춰 그 달 원래 결제를 바꾼다
function withScene(seed, kind, variant) {
  const base = household(seed), r = rng(seed * 100 + variant + 7);
  const at = 75 + Math.floor(r() * 80);
  const ids = [];
  let n = 0;
  const add = (d, name, amount) => { const id = `f${seed}-${kind}-${n++}`; base.push({ id, date: iso(START + d * DAY), name, amount }); ids.push(id); return id; };
  if (kind === 'priceJump') {
    const day = Math.floor(at / 30) * 30 + 12, date = iso(START + day * DAY);
    const old = base.find(t => t.name === 'MADEUP STREAM' && t.date === date);
    old.amount = Math.round(old.amount * (1.7 + r()) * 100) / 100; ids.push(old.id);
  } else SCENES[kind](add, r, at, base);
  return { txs: base, ids };
}

module.exports = { household, withScene, SCENES: Object.keys(SCENES), DAYS };

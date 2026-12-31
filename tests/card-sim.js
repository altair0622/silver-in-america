'use strict';
/*
 * 지어낸 카드 기록 — 한 집 6개월치 보통 살림 + 숨겨 둔 사기 장면. 이름·금액은 모두 지어낸 것(진짜 가게 아님).
 * 씨앗(seed)이 같으면 같은 기록이 나온다. 이 자료로 맞춘 숫자는 진짜 실력이 아니다 — 규칙을 만든 사람이 장면도 만들었으니까.
 * 두 번째 판(지안 12-31): 지안이 따로 만들어 본 장면(처음 곳 $250~1,200, 처음 곳 셋, 작은 시험 돈의 여러 모양, 무료 체험 덫,
 * 평소 가게 두 번)을 더하고, 보통 살림에 여행·선물철·가구·병원비·같은 값 점심·게임 결제를 넣었다.
 */
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
// 가게 이름은 첫 두 낱말(숫자 빼고)로 가르므로, 처음 보는 가게마다 글자로 된 다른 낱말을 준다
const tag = n => { let w = ''; n = Math.abs(n) + 1; while (n) { w += 'bcdfghjklmnpqrstvwxz'[n % 20] + 'aeiou'[n % 5]; n = Math.floor(n / 20); } return 'Q' + w.toUpperCase(); };
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const START = Date.UTC(2026, 0, 1), DAY = 864e5, DAYS = 182;

function household(seed) {
  const r = rng(seed), pick = a => a[Math.floor(r() * a.length)], amt = (lo, hi) => Math.round((lo + r() * (hi - lo)) * 100) / 100;
  const txs = [];
  let n = 0;
  const add = (d, name, amount) => txs.push({ id: `s${seed}-${n++}`, date: iso(START + d * DAY), name, amount });
  const groceries = ['MADEUP GROCER', 'MADEUP MARKET'], dining = ['MADEUP DINER', 'MADEUP NOODLE', 'MADEUP CAFE', 'MADEUP PIZZA'];
  const subs = [['MADEUP STREAM', amt(9, 18)], ['MADEUP PHONE CO', amt(40, 80)]];
  const bigBill = amt(1200, 2500), lunch = amt(20, 26), game = [19.99, 24.99][seed % 2];
  // 한 번씩 있는 보통 일: 여행, 선물철, 가구, 병원
  const trip = 60 + Math.floor(r() * 100), gifts = 40 + Math.floor(r() * 120), furniture = seed % 2 ? 40 + Math.floor(r() * 130) : -1, clinic = 35 + Math.floor(r() * 140);
  for (let d = 0; d < DAYS; d++) {
    if (r() < 2 / 7) add(d, pick(groceries), amt(30, 140));
    if (r() < 1 / 7) add(d, 'MADEUP GAS', amt(30, 60));
    if (r() < 1.5 / 7) add(d, pick(dining), amt(12, 70));
    if (r() < 0.5 / 7) add(d, 'MADEUP PHARMACY', amt(8, 45));
    if (r() < 0.7 / 7) add(d, 'MADEUP ONLINE STORE', amt(10, 90));
    if (r() < 0.6 / 30) { add(d, 'MADEUP CAFE', 4.75); add(d, 'MADEUP CAFE', 4.75); } // 커피 두 잔
    if (r() < 3 / 30) add(d, `MADEUP ${tag(seed * 1000 + d)} SHOP`, amt(10, 120)); // 한 달 3번쯤 처음 보는 가게(평범)
    if (seed % 3 !== 2 && r() < 2 / 7) { add(d, 'MADEUP LUNCH SPOT', lunch); if (r() < 0.3) add(d + 1, 'MADEUP LUNCH SPOT', lunch); } // 같은 값 점심
    if (seed % 4 === 1 && r() < 1.5 / 7) add(d, 'MADEUP GAME STORE', game); // 게임 결제 되풀이
    if (d % 30 === 12) for (const [nm, a] of subs) add(d, nm, a);
    if (seed % 4 === 3 && d % 30 === 5) add(d, 'MADEUP RENT CO', bigBill); // 큰 정기 결제(대표 댁처럼 — 평소 기준을 끌어올리던 것, 지안 12-31)
    if (seed % 3 === 0 && d >= 60 && d % 30 === 20) add(d, 'MADEUP NEW GYM', 35); // 진짜로 새 매달 결제
    if (d === trip) { // 여행: 비행기, 호텔 밤마다 같은 값, 그 도시 처음 보는 식당들
      add(d, 'MADEUP AIRLINE', amt(250, 700));
      const night = amt(120, 260), nights = 3 + Math.floor(r() * 3);
      for (let k = 0; k < nights; k++) { add(d + k, 'MADEUP HOTEL DOWNTOWN', night); add(d + k, `MADEUP ${tag(seed * 1000 + 500 + k)} EATS`, amt(20, 80)); }
    }
    if (d >= gifts && d < gifts + 14 && r() < 0.4) add(d, `MADEUP ${tag(seed * 1000 + 700 + d)} PRESENTS`, amt(30, 150)); // 선물철
    if (d === furniture) add(d, 'MADEUP FURNITURE', amt(600, 1500));
    if (d === clinic || d === clinic + 20) add(d, 'MADEUP CLINIC', amt(100, 400));
  }
  return txs;
}

// 사기 장면. at = 장면이 시작하는 날(75~155일)
const SCENES = {
  // 도윤 첫 판 장면
  burst: (add, r, at) => { const k = 5 + Math.floor(r() * 4); for (let i = 0; i < k; i++) add(at, `MADEUP ${tag(90000 + i)} ODD`, 20 + Math.round(r() * 70)); },
  cardTest: (add, r, at) => { add(at, 'MADEUP TINY CHARGE', 1.0); add(at + (r() < 0.5 ? 0 : 1), 'MADEUP ELECTRONICS', 250 + Math.round(r() * 650)); },
  dup: (add, r, at) => { const a = 30 + Math.round(r() * 200) + 0.49; add(at, 'MADEUP ODD MERCHANT', a); add(at + 1, 'MADEUP ODD MERCHANT', a); },
  priceJump: null, // withScene 에서 따로
  risky: (add, r, at) => add(at, 'MADEUP GIFT CARD MALL', 100 + Math.round(r() * 400)),
  // 지안 장면(12-31)
  new250: (add, r, at) => add(at, 'MADEUP STRANGE STORE', 250),
  new400: (add, r, at) => add(at, 'MADEUP STRANGE STORE', 400),
  new700: (add, r, at) => add(at, 'MADEUP STRANGE STORE', 700),
  new1200: (add, r, at) => add(at, 'MADEUP STRANGE STORE', 1200),
  newSpread: (add, r, at) => add(at, 'MADEUP STRANGE STORE', Math.round(120 + r() * 1080)), // $120~1,200 고루
  three90: (add, r, at) => { add(at, 'MADEUP ALPHA ODD', 90); add(at, 'MADEUP BRAVO ODD', 90); add(at + 1, 'MADEUP CHARLIE ODD', 90); },
  test450: (add, r, at) => { add(at, 'MADEUP TINY SHOP', 4.5); add(at + 1, 'MADEUP BIG SHOP', 180); },
  test1x5d: (add, r, at) => { add(at, 'MADEUP TINY SHOP', 1); add(at + 5, 'MADEUP BIG SHOP', 180); },
  trial49: (add, r, at) => { add(at, 'MADEUP TRIAL APP', 1); add(at + 30, 'MADEUP TRIAL APP', 49); },
  trial1499: (add, r, at) => { add(at, 'MADEUP TRIAL APP', 1); add(at + 30, 'MADEUP TRIAL APP', 14.99); },
  usual300x2: (add, r, at) => { add(at, 'MADEUP GROCER', 300); add(at, 'MADEUP GROCER', 300); },
  newRecur: (add, r, at) => { add(at, 'MADEUP TRIAL CLUB', 29.99); add(at + 30, 'MADEUP TRIAL CLUB', 29.99); },
  // 지안 재현(12-31 두 번째): 처음 곳 $170 뒤 같은 날 $1,900 — 뒤의 큰돈이 결과에 있어야 잡은 것
  sameDayBig: (add, r, at) => { add(at, 'MADEUP STRANGE STORE', 170); return [add(at, 'MADEUP OTHER STRANGE', 1900)]; },
  // 지안 장면: 늘 쓰던 가게의 큰돈(목록에도 안 나온다 — 못 잡는 것)
  usual600: (add, r, at) => add(at, 'MADEUP GROCER', 600),
  new500: (add, r, at) => add(at, 'MADEUP STRANGE STORE', 500),
  new900: (add, r, at) => add(at, 'MADEUP STRANGE STORE', 900),
};

function withScene(seed, kind, variant) {
  const base = household(seed), r = rng(seed * 100 + variant + 7);
  const at = 75 + Math.floor(r() * 80);
  const ids = [];
  let n = 0;
  const add = (d, name, amount) => { const id = `f${seed}-${kind}-${n++}`; base.push({ id, date: iso(START + d * DAY), name, amount }); ids.push(id); return id; };
  if (kind === 'priceJump') {
    const date = iso(START + (Math.floor(at / 30) * 30 + 12) * DAY);
    const old = base.find(t => t.name === 'MADEUP STREAM' && t.date === date);
    old.amount = Math.round(old.amount * (1.7 + r()) * 100) / 100; ids.push(old.id);
    return { txs: base, ids, must: ids };
  }
  const must = SCENES[kind](add, r, at); // 장면이 '꼭 잡아야 할 거래'를 돌려주면 그것만으로 잡았다고 본다
  return { txs: base, ids, must: Array.isArray(must) ? must : ids };
}

module.exports = { household, withScene, SCENES: Object.keys(SCENES), DAYS, START };

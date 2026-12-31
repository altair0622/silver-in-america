'use strict';
/*
 * '평소와 다른 출금' 찾기 — 사기라고 판정하지 않는다. 가족이 한 번 물어볼 만한 출금만 고른다.
 * 파일·네트워크를 만지지 않는다. 시험: tests/alerts.test.js, 헛알림 세기: tools/alert-backtest.js
 *
 * 규칙 (한 거래에 하나라도 걸리면 알림)
 *  new-big  처음 보는 곳으로 큰돈 (수표는 받는 곳이 안 보이므로 늘 '처음 보는 곳'으로 친다)
 *  risky    처음 보는 곳인데 기프트카드·코인·해외 송금으로 보이는 이름 (금액 상관없이)
 *  repeat   처음 본 지 30일 안 된 곳으로 14일 안에 두 번 이상, 합쳐서 큰돈
 *  spike    늘 가던 곳인데 지금까지 가장 컸던 금액의 3배 이상이고 아주 큰돈 (Venmo 처럼 받는 사람이 안 보이는 곳 때문)
 *
 * 못 보는 것: 연결 안 된 카드로 산 것(기프트카드 대부분), Venmo 안에서 누구에게 보냈는지, 은행이 아직 안 알려 준 거래.
 */
const DAY = 864e5;
const DEFAULTS = {
  newBig: 500, // 처음 보는 곳 한 번에 $ — 근거는 tools/alert-backtest.js 의 금액별 표
  repeatSum: 500, // 처음 보는 곳에 이어서 보낸 합계 $
  repeatDays: 14, newDays: 30, // 추정(검증 안 됨): 2주 안에 이어지면 '이어지는 송금', 한 달은 아직 '새 곳'
  spikeTimes: 3, spikeMin: 1000, // 추정(검증 안 됨)
  warmupDays: 60, // 계좌마다 처음 60일은 '평소'를 배우기만 한다(매달 나가는 돈이 두 번은 보이게)
};
const RISKY = /gift ?card|vanilla (visa|gift)|razer gold|\bsteam\b|coinbase|crypto|bitcoin|\bbtc\b|kraken|binance|western union|moneygram|\bremitly\b|\bwire (transfer|out)\b/i;
const NOISE = new Set(['ach', 'pmt', 'payment', 'web', 'pymt', 'ppd', 'id', 'the', 'inc', 'llc', 'on', 'ref', 'to', 'from', 'withdrawal', 'purchase', 'recurring', 'transfer']);

const isCheck = t => /\bch(ec)?k\s*#?\s*\d+|\bcheck\b/i.test(t.name || '');
const tokens = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !/\d/.test(w));

// 받는 곳 열쇠. Zelle 은 받는 사람 이름까지, 나머지는 앞 두 단어.
function payeeKey(t) {
  if (isCheck(t)) return 'check';
  const name = String(t.name || '');
  const z = /^\s*zelle to\s+(.*)$/i.exec(name);
  if (z) return 'zelle ' + tokens(z[1].split(/\s(?:on\s+\d|ref\b|#)/i)[0]).slice(0, 4).join(' ');
  const w = tokens(t.merchant || name).filter(x => !NOISE.has(x));
  return w.slice(0, 2).join(' ') || tokens(name).slice(0, 3).join(' ') || '(이름 없음)';
}

// 자기 통장끼리: 연결된 다른 계좌에 같은 금액이 며칠 안에 들어왔거나, Capital One 이 가린 번호(XXXX)로 적는 내 계좌 이체
// ownNames: 연결 안 된 내 통장 이름 조각들 — 개인 정보라 server/.data/alerts.json 에만 둔다(사람이 확인하고 적는다)
function ownTransferIds(txs, ownNames = []) {
  const ids = new Set(), usedIn = new Set();
  const ins = txs.filter(t => t.amount < 0);
  for (const t of txs) {
    if (!(t.amount > 0)) continue;
    if (ownNames.some(n => n && String(t.name || '').toLowerCase().includes(n.toLowerCase()))) { ids.add(t.id); continue; }
    if (/^(withdrawal to|overdraft transfer to)\b.*x{4,}/i.test(t.name || '')) { ids.add(t.id); continue; }
    const hit = ins.find(u => !usedIn.has(u.id) && u.accountId !== t.accountId && Math.abs(u.amount + t.amount) < 0.005
      && Math.abs(Date.parse(u.date) - Date.parse(t.date)) <= 4 * DAY);
    if (hit) { usedIn.add(hit.id); ids.add(t.id); }
  }
  return ids;
}

// 날짜순으로 흘려보내며, 그날까지 알던 것만으로 판단한다(앞날을 미리 보지 않는다).
function findUnusual(txs, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const own = ownTransferIds(txs, o.ownNames);
  const start = {};
  for (const t of txs) if (!start[t.accountId] || t.date < start[t.accountId]) start[t.accountId] = t.date;
  const seen = new Map(); // 열쇠 → { first, max, list }
  const out = [];
  const list = txs.filter(t => t.amount > 0 && !t.pending && !own.has(t.id))
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  for (const t of list) {
    const key = payeeKey(t), at = Date.parse(t.date), p = seen.get(key);
    const reasons = [];
    if (at - Date.parse(start[t.accountId]) >= o.warmupDays * DAY) {
      const check = key === 'check';
      const young = !p || at - p.first <= o.newDays * DAY;
      if ((!p || check) && t.amount >= o.newBig) reasons.push('new-big');
      if (young && RISKY.test(`${t.name} ${t.merchant}`)) reasons.push('risky');
      if (p && young && !check) {
        const recent = p.list.filter(x => at - x.at <= o.repeatDays * DAY);
        if (recent.length && recent.reduce((s, x) => s + x.amount, t.amount) >= o.repeatSum) reasons.push('repeat');
      }
      if (p && !check && t.amount >= o.spikeMin && t.amount >= p.max * o.spikeTimes) reasons.push('spike');
    }
    if (reasons.length) out.push({ id: t.id, date: t.date, reasons });
    if (!p) seen.set(key, { first: at, max: t.amount, list: [{ at, amount: t.amount }] });
    else { p.max = Math.max(p.max, t.amount); p.list.push({ at, amount: t.amount }); }
  }
  return out;
}

/*
 * 은행 계좌 → 집 이름. 앱 계좌(끝 4자리·집)와 은행 계좌(끝 4자리)를 끝 4자리로 잇는다.
 * copy: 앱이 보낸 목록(bills-copy.json — homes, accounts[{last4, home}]), bankAccounts: {은행계좌id: {mask}}
 * 끝 4자리가 겹치거나 없으면 그 계좌는 집을 모르는 것으로 둔다(엉뚱한 집으로 알리지 않게).
 */
function accountHomeIds(copy, bankAccounts) {
  const homes = (copy && copy.homes) || [];
  if (homes.length < 2) return {};
  const by4 = {};
  for (const a of (copy.accounts || [])) if (a.last4) (by4[a.last4] = by4[a.last4] || new Set()).add(a.home || 'me');
  const out = {};
  for (const [id, a] of Object.entries(bankAccounts || {})) {
    const s = by4[a && a.mask];
    const h = s && s.size === 1 && homes.find(x => x.id === [...s][0]);
    if (h && h.name) out[id] = { id: h.id, name: h.name };
  }
  return out;
}
function accountHomes(copy, bankAccounts) {
  return Object.fromEntries(Object.entries(accountHomeIds(copy, bankAccounts)).map(([k, h]) => [k, h.name]));
}

/*
 * 폰 /bills 에서 '어느 돈인지·왜 알렸는지' 보일 한 줄(12-31 지안). 금액·가게는 이 자료와 그 화면에만 —
 * 알림 글과 기록(log)에는 넣지 않는다. 자료는 server/.data/alerts-view.json(git 제외)에 둔다.
 */
const won = n => `$${Number(n).toLocaleString('en-US')}`;
// plain: 금액을 안 보기로 한 집 — "$500 넘게" 대신 "큰돈이"(지안 12-31)
function reasonText(reasons, check, o = DEFAULTS, plain = false) {
  const over = n => (plain ? '큰돈이' : `${won(n)} 넘게`);
  const say = {
    'new-big': check ? `수표로 ${over(o.newBig)} 나갔어요. 수표는 받는 곳이 은행에 안 보여요.` : `처음 보는 곳으로 ${over(o.newBig)} 나갔어요.`,
    risky: '처음 보는 곳인데 기프트카드·코인·해외 송금으로 보이는 이름이에요.',
    repeat: `처음 보는 곳으로 ${o.repeatDays}일 안에 여러 번, 합쳐서 ${over(o.repeatSum)} 나갔어요.`,
    spike: `늘 가던 곳인데 지금까지 가장 많았던 때보다 ${o.spikeTimes}배 넘게 나갔어요.`,
  };
  return reasons.map(r => say[r]).filter(Boolean);
}
function viewEntries(hits, txs, homeOf = {}, today = '') {
  const by = new Map(txs.map(t => [t.id, t]));
  return hits.map(h => {
    const t = by.get(h.id) || {}, home = homeOf[t.accountId] || null;
    const check = payeeKey(t) === 'check';
    return { id: h.id, date: h.date, name: String(t.merchant || t.name || '').slice(0, 60), amount: Math.round(Number(t.amount) * 100) / 100,
      check, reasons: h.reasons, why: reasonText(h.reasons, check), homeId: home && home.id, home: home && home.name, found: today };
  });
}
// 지난 목록과 합친다: 같은 거래는 하나, found 가 keepDays 지난 것은 버림, 최근 것부터 max 개
function mergeView(old, add, today, keepDays = 30, max = 30) {
  const m = new Map();
  for (const e of [...(Array.isArray(old) ? old : []), ...add]) if (e && e.id) m.set(e.id, { ...m.get(e.id), ...e, found: m.get(e.id)?.found || e.found });
  return [...m.values()].filter(e => !today || !e.found || Date.parse(today) - Date.parse(e.found) <= keepDays * DAY)
    .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, max);
}

// 알림 글: 금액·계좌·가게 이름 없이 건수만. byHome({집 이름: 건수})이 있으면 집마다 건수를 붙인다.
function messageFor(n, byHome) {
  const parts = Object.entries(byHome || {}).filter(([h, c]) => h && c);
  const known = parts.reduce((s, [, c]) => s + c, 0);
  if (!parts.length) return { title: '공과금 확인', body: `평소와 다른 출금이 ${n}건 있어요` };
  const rest = n - known;
  const where = parts.map(([h, c]) => `${h} ${c}건`).concat(rest > 0 ? [`다른 통장 ${rest}건`] : []).join(' · ');
  return { title: '공과금 확인', body: `평소와 다른 출금이 ${n}건 있어요 (${where})` };
}

// 알림을 누르면 열 주소(폰 알림 서버 기준, 상대 주소). 한 집 거래만이면 그 집을 골라 둔다
function alertUrl(entries) {
  const ids = [...new Set(entries.map(e => e.homeId).filter(Boolean))];
  return `bills${ids.length === 1 && entries.every(e => e.homeId) ? `?home=${encodeURIComponent(ids[0])}` : ''}#alerts`;
}

module.exports = { DEFAULTS, payeeKey, ownTransferIds, findUnusual, accountHomes, accountHomeIds, messageFor, reasonText, viewEntries, mergeView, alertUrl };

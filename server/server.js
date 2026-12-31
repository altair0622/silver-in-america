'use strict';
/*
 * Plaid 연동 로컬 서버 — 외부 패키지 없음 (Node 22+)
 * - app/ 정적 파일을 같은 주소로 제공하고, /api/* 로 Plaid 를 부른다.
 * - Plaid 비밀키와 은행 접근 토큰은 이 PC 에만 있다: 키는 server/.env, 토큰은 server/.data/ (둘 다 git 제외).
 * - 접근 토큰은 TOKEN_KEY 로 AES-256-GCM 암호화해서 저장한다.
 * 실행: node server/server.js  →  http://localhost:8787
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fromPlaid, addDays } = require('../app/logic.js');
const PS = require('./phone-status.js');

const ROOT = path.join(__dirname, '..', 'app');
const DATA_DIR = path.join(__dirname, '.data');
const ENV_FILE = path.join(__dirname, '.env');
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const PORT = Number(process.env.PORT || 8787);
const PLAID_ENV = process.env.PLAID_ENV || 'sandbox';
const PLAID_HOST = { sandbox: 'https://sandbox.plaid.com', production: 'https://production.plaid.com' }[PLAID_ENV];
const CLIENT_ID = process.env.PLAID_CLIENT_ID || '';
const SECRET = process.env.PLAID_SECRET || '';
const TOKEN_KEY = process.env.TOKEN_KEY ? Buffer.from(process.env.TOKEN_KEY, 'hex') : null;
const configured = Boolean(PLAID_HOST && CLIENT_ID && SECRET && TOKEN_KEY && TOKEN_KEY.length === 32);

/* ---------- 저장 (이 PC 안) ---------- */

fs.mkdirSync(DATA_DIR, { recursive: true });
const STORE = path.join(DATA_DIR, `store-${PLAID_ENV}.json`);
// items: [{ itemId, institution, token(암호문), cursor }], accounts: {account_id: {name, mask, itemId}}, tx: {transaction_id: {...}}
function readStore() {
  try { return JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { return { items: [], accounts: {}, tx: {} }; }
}
// 쓰다가 꺼져도 깨지지 않게 옆에 쓰고 바꿔치기
function writeStore(s) { fs.writeFileSync(STORE + '.tmp', JSON.stringify(s, null, 1)); fs.renameSync(STORE + '.tmp', STORE); }

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', TOKEN_KEY, iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map(b => b.toString('base64')).join('.');
}
function decrypt(blob) {
  const [iv, tag, enc] = blob.split('.').map(s => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', TOKEN_KEY, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

/* ---------- Plaid 호출 ---------- */

async function plaid(endpoint, body) {
  const res = await fetch(PLAID_HOST + endpoint, {
    method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: CLIENT_ID, secret: SECRET, ...body }),
  });
  const json = await res.json();
  if (!res.ok) {
    const err = new Error(json.error_message || `Plaid ${endpoint} ${res.status}`);
    err.code = json.error_code;
    throw err;
  }
  return json;
}

async function saveItem(publicToken) {
  const { access_token, item_id } = await plaid('/item/public_token/exchange', { public_token: publicToken });
  const s = readStore();
  let institution = '';
  try {
    const { item } = await plaid('/item/get', { access_token });
    if (item.institution_id) {
      const { institution: ins } = await plaid('/institutions/get_by_id', { institution_id: item.institution_id, country_codes: ['US'] });
      institution = ins.name;
    }
  } catch { /* 은행 이름은 없어도 된다 */ }
  s.items = s.items.filter(i => i.itemId !== item_id);
  s.items.push({ itemId: item_id, institution, token: encrypt(access_token), cursor: null });
  writeStore(s);
  return { itemId: item_id, institution };
}

// /transactions/sync 로 바뀐 거래만 받아온다 (cursor 이어받기)
async function syncAll() {
  const s = readStore();
  let added = 0;
  for (const item of s.items) {
    const access_token = decrypt(item.token);
    try {
    let more = true;
    while (more) {
      const r = await plaid('/transactions/sync', { access_token, cursor: item.cursor || undefined, count: 500 });
      for (const a of r.accounts || []) s.accounts[a.account_id] = { name: a.name, mask: a.mask, itemId: item.itemId, institution: item.institution, type: a.type || '' }; // type: credit = 신용카드(12-30 Bilt)
      for (const t of [...r.added, ...r.modified]) {
        if (!s.tx[t.transaction_id]) added++;
        // 화면에 필요한 것만 남긴다 — 앱 샘플과 같은 변환(app/logic.js)
        const { mask, ...slim } = fromPlaid(t);
        s.tx[t.transaction_id] = slim;
      }
      for (const t of r.removed) delete s.tx[t.transaction_id];
      item.cursor = r.next_cursor;
      more = r.has_more;
    }
    item.needsRelink = false;
    // 은행이 Plaid 에 마지막으로 자료를 준 때(/item/get, 무료). 자료가 늦은 통장은 '안 나감' 대신 '은행 자료가 ○일까지예요'(12-30 수도·웰스파고)
    try { item.lastUpdate = (await plaid('/item/get', { access_token })).status?.transactions?.last_successful_update || item.lastUpdate || null; } catch { /* 못 봐도 동기화는 그대로 */ }
    } catch (e) {
      // 은행 비밀번호를 바꿨거나 동의 기간이 끝나면 Plaid 가 다시 로그인을 요구한다 → 표시만 하고 다른 은행은 계속
      if (!RELINK_CODES.has(e.code)) throw e;
      item.needsRelink = true;
    }
  }
  s.syncedAt = new Date().toISOString();
  writeStore(s);
  return { added, syncedAt: s.syncedAt, relink: relinkList(s) };
}

// 은행마다 마지막으로 새 자료를 준 때(없으면 null) — 오류 없이 멈춘 것을 알아채려고. /item/get 은 요금 없음
async function lastUpdates() {
  const out = [];
  for (const item of readStore().items) {
    if (item.needsRelink) continue; // 이미 '다시 로그인'으로 알린 곳
    const r = await plaid('/item/get', { access_token: decrypt(item.token) });
    out.push(r.status?.transactions?.last_successful_update || null);
  }
  return out;
}

const RELINK_CODES = new Set(['ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT']);
// 신용카드, 그리고 Bilt 쪽 계좌(포인트·집 납부 등 카드가 아닌 것도)는 공과금 짝 맞추기·'평소와 다른 출금'에 섞지 않는다(12-30)
const isCard = a => Boolean(a && (a.type === 'credit' || /bilt|cardless/i.test(a.institution || '')));
const relinkList = s => s.items.filter(i => i.needsRelink).map(i => ({ itemId: i.itemId, institution: i.institution || '은행' }));

function listTransactions(from, to) {
  const s = readStore();
  return Object.values(s.tx)
    .filter(t => t.date >= from && t.date <= to)
    .map(t => ({ ...t, mask: s.accounts[t.accountId]?.mask || '', accountName: s.accounts[t.accountId]?.name || '', ...(isCard(s.accounts[t.accountId]) ? { credit: true } : {}) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/* ---------- 폰에서 보는 결과 한 장 (server/phone-status.js) ---------- */

const COPY = path.join(DATA_DIR, 'bills-copy.json');
const PHONE = path.join(DATA_DIR, 'phone-status.json');
const putFile = (f, v) => { fs.writeFileSync(f + '.tmp', v); fs.renameSync(f + '.tmp', f); };
const localDay = () => new Date().toLocaleDateString('sv');
// 앱 목록이 아직 없으면(Chrome 앱을 한 번도 안 열었으면) 만들지 않는다. bankOk: 오늘 은행 확인이 됐는지(아니면 폰에 '어제 자료' 표시)
function refreshPhoneStatus(bankOk, earOk) {
  if (!fs.existsSync(COPY)) return null;
  let last = {}; try { last = JSON.parse(fs.readFileSync(PHONE, 'utf8')); } catch { /* 처음 */ }
  if (bankOk === undefined) bankOk = last.bankOk !== false;
  if (earOk === undefined) earOk = last.earOk !== false; // 9시 확인의 귀 확인 결과(평소와 다른 돈 규칙이 큰돈에 울리는지)
  const copy = JSON.parse(fs.readFileSync(COPY, 'utf8'));
  const today = localDay();
  // 400일: 상호가 바뀐 달이 이어져도 지난 거래의 은행 이름으로 같은 항목을 알아보게(logic.js bankSig, 12-30 수도)
  const txs = listTransactions(addDays(`${today.slice(0, 7)}-01`, -400), addDays(today, 45));
  const s = readStore();
  // 마지막 갱신 날의 하루 전까지를 '자료가 있는 날'로 본다(갱신이 새벽이면 그날 거래는 아직 없을 수 있어 조심스럽게)
  const dataThrough = {};
  for (const a of Object.values(s.accounts || {})) {
    const up = (s.items || []).find(i => i.itemId === a.itemId)?.lastUpdate;
    if (a.mask && up) dataThrough[a.mask] = addDays(new Date(up).toLocaleDateString('sv'), -1);
  }
  const out = { ...PS.build(copy, txs, today, { dataThrough }), at: new Date().toISOString(), bankAt: s.syncedAt || null, bankOk, ...(earOk ? {} : { earOk: false }) };
  // Bilt 카드가 이어져 있으면 이번 주기 상태도 스스로 센다(상태 값만, 금액 없음 — server/bilt-auto.js). 실패해도 폰 결과는 그대로
  try { require('./bilt-auto.js').refresh(DATA_DIR, s, today); } catch (e) { console.warn('Bilt 자동 확인 못 함', e.code || e.name); }
  putFile(PHONE, JSON.stringify(out));
  return out;
}

/* ---------- HTTP ---------- */

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 2e6) throw new Error('too large'); }
  return raw ? JSON.parse(raw) : {};
}

const routes = {
  'GET /api/status': () => {
    const s = readStore();
    return { configured, env: PLAID_ENV, banks: s.items.map(i => i.institution || '은행'),
      accounts: Object.values(s.accounts).map(a => ({ name: a.name, mask: a.mask, institution: a.institution })), syncedAt: s.syncedAt || null,
      relink: relinkList(s) };
  },
  // itemId 가 오면 '다시 연결'(update mode): 같은 은행 연결을 살린다. 새 토큰 교환은 필요 없다.
  'POST /api/link-token': async body => {
    const base = { user: { client_user_id: 'silver-local-user' }, client_name: '공과금 확인', country_codes: ['US'], language: 'en' };
    const item = body?.itemId ? readStore().items.find(i => i.itemId === body.itemId) : null;
    if (body?.itemId && !item) throw new Error('그 은행 연결을 찾지 못했어요');
    const r = await plaid('/link/token/create', item
      ? { ...base, access_token: decrypt(item.token) }
      : { ...base, products: ['transactions'], transactions: { days_requested: 180 } });
    return { link_token: r.link_token };
  },
  'POST /api/relinked': async body => {
    const s = readStore();
    const item = s.items.find(i => i.itemId === body?.itemId);
    if (!item) throw new Error('그 은행 연결을 찾지 못했어요');
    item.needsRelink = false;
    writeStore(s);
    return syncAll();
  },
  'POST /api/exchange': async body => saveItem(String(body.public_token || '')),
  'POST /api/sync': () => syncAll(),
  // Chrome 앱이 목록을 바꿀 때마다 보낸다 → 폰 결과를 새로 만든다(금액·메모는 여기서 버린다)
  'POST /api/bills-copy': body => {
    putFile(COPY, JSON.stringify(PS.slimCopy(body)));
    const r = refreshPhoneStatus();
    return { ok: true, items: r ? r.items.length : 0 };
  },
  'GET /api/transactions': (_, url) => {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) throw new Error('from/to 가 필요해요');
    return { transactions: listTransactions(from, to) };
  },
  // 시험용(sandbox)에서만: Plaid 가짜 은행을 화면 없이 연결한다
  'POST /api/sandbox-connect': async () => {
    if (PLAID_ENV !== 'sandbox') throw new Error('sandbox 전용');
    const r = await plaid('/sandbox/public_token/create', { institution_id: 'ins_109508', initial_products: ['transactions'] });
    return saveItem(r.public_token);
  },
  // 시험용(sandbox)에서만: '다시 로그인 필요' 상태를 일부러 만든다
  'POST /api/sandbox-break': async () => {
    if (PLAID_ENV !== 'sandbox') throw new Error('sandbox 전용');
    for (const i of readStore().items) await plaid('/sandbox/item/reset_login', { access_token: decrypt(i.token) });
    return syncAll();
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    // 다른 사이트가 이 PC 의 서버를 부르지 못하게 같은 주소에서 온 요청만 받는다
    const origin = req.headers.origin;
    if (origin && origin !== `http://localhost:${PORT}` && origin !== `http://127.0.0.1:${PORT}`) return send(res, 403, { error: 'forbidden' });
    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) return send(res, 404, { error: 'not found' });
    if (url.pathname !== '/api/status' && !configured) return send(res, 503, { error: 'server/.env 에 Plaid 키가 없어요' });
    try {
      const body = req.method === 'POST' ? await readBody(req) : null;
      return send(res, 200, await handler(body, url));
    } catch (e) {
      console.error(url.pathname, e.code || '', e.message);
      return send(res, 500, { error: e.message, code: e.code || null });
    }
  }
  // 정적 파일
  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// server/daily.js(하루 한 번 확인)가 같은 함수를 쓴다
module.exports = { isCard, syncAll, lastUpdates, readStore, refreshPhoneStatus, env: PLAID_ENV, storeFile: STORE };

// 이 PC 안에서만 열리게 127.0.0.1 에만 묶는다
if (require.main === module) server.listen(PORT, '127.0.0.1', () => {
  console.log(`공과금 확인 서버: http://localhost:${PORT}  (Plaid ${PLAID_ENV}${configured ? '' : ' — 키 없음, server/.env 확인'})`);
});

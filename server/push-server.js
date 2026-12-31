'use strict';
/*
 * 폰 알림 시험판 서버 — 은행 서버(server.js)와 따로 돈다. 거래 자료를 읽지도, 내주지도 않는다.
 * 내주는 것은 아래 FILES 목록과 /bills(결과 한 장 phone-status.json — 공과금 이름·나감/아직만, 금액 없음)뿐. 127.0.0.1 에서만 열고, 폰은 Tailscale(내 기기끼리만) 주소로 들어온다.
 * 실행: node server/push-server.js  (또는 폰알림-켜기.bat)
 */
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const P = require('./webpush.js');
const { messageFor } = require('./alerts.js');
const BillsPage = require('./bills-page.js');
const Bilt = require('./bilt.js');

const PORT = Number(process.env.PUSH_PORT || 8791);
const WEB = path.join(__dirname, 'push-web');
const DATA = process.env.PUSH_DATA_DIR || path.join(__dirname, '.data');
const STORE = path.join(DATA, 'push.json');
const PHONE_STATUS = path.join(DATA, 'phone-status.json');
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'], '/page.js': ['page.js', 'text/javascript; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'], '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon-192.png': ['icon-192.png', 'image/png'], '/icon-512.png': ['icon-512.png', 'image/png'],
};
const MAX_SUBS = 5;

function readStore() {
  if (!fs.existsSync(STORE)) return { vapid: null, subs: [] };
  return JSON.parse(fs.readFileSync(STORE, 'utf8')); // 깨졌으면 멈춘다 — 새 열쇠로 덮으면 폰 구독이 다 끊긴다
}
function writeStore(s) {
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  fs.writeFileSync(STORE + '.tmp', JSON.stringify(s, null, 1));
  fs.renameSync(STORE + '.tmp', STORE);
}

// 구독한 폰 모두에게. 알림을 끈 폰(404·410)은 목록에서 뺀다. sent = 푸시 회사가 받은 수(폰에 떴다는 뜻이 아님)
async function sendAll(message, only) {
  const s = readStore();
  let ok = 0, last = 0;
  const gone = new Set();
  for (const sub of s.subs) {
    if (only && sub.endpoint !== only) continue;
    const status = last = await P.sendPush(sub, message, s.vapid).catch(() => 0); // 한 대가 안 돼도 나머지는 보낸다
    console.log(new Date().toISOString(), '푸시 회사 응답', status);
    if (status >= 200 && status < 300) ok++;
    if (status === 404 || status === 410) gone.add(sub.endpoint);
  }
  if (gone.size) { const n = readStore(); n.subs = n.subs.filter(x => !gone.has(x.endpoint)); writeStore(n); }
  return { sent: ok, status: last };
}

function createServer() {
  const s = readStore();
  if (!s.vapid) { s.vapid = P.newVapid(); writeStore(s); }
  let lastTest = 0;
  const tests = new Map(); // 시험 알림 번호 → sent / arrived / shown / blocked (최근 20개만)
  return http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
      res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    try {
      const host = String(req.headers.host || '').replace(/:\d+$/, '');
      if (!/^(localhost|127\.0\.0\.1|[a-z0-9-]+\.[a-z0-9-]+\.ts\.net)$/.test(host)) return send(403, { error: 'forbidden' });
      const where = req.url.split('?')[0];
      if (req.method === 'GET' && where === '/key') return send(200, { key: readStore().vapid.publicKey });
      if (req.method === 'GET' && where === '/bills') {
        let st = null;
        try { st = JSON.parse(fs.readFileSync(PHONE_STATUS, 'utf8')); } catch { /* 아직 없음 */ }
        // 재윤 규칙 파일 등이 바뀌었으면 이미 받은 거래로 다시 계산(은행에서 새로 받지 않음, 12-30 지안)
        try { require('./bilt-auto.js').refreshIfChanged(DATA, process.env.BANK_STORE || path.join(DATA, 'store-production.json'), new Date().toLocaleDateString('sv')); } catch { /* 계산 실패 — 지난 결과로 판정 */ }
        const bilt = Bilt.judge(Bilt.read(DATA), new Date().toLocaleDateString('sv'), Bilt.readAuto(DATA)); // 열 때마다 새로 판정(오래된 확인이 ✓로 남지 않게)
        // 금액 화면은 server/.data/bilt-view.json 의 money 가 켜졌을 때만(기본 꺼짐, 12-30 대표가 시안 보고 고름). 꺼져 있으면 금액 없는 칸
        if (bilt) { bilt.detail = Bilt.readDetail(DATA); bilt.money = Bilt.readView(DATA).money === true; }
        // 평소와 다른 돈(알림 보낸 것)의 자세한 줄 — 하루 확인(daily.js)이 남김. 금액·가게는 이 화면에만(12-31 지안)
        if (st) { try { st.alerts = JSON.parse(fs.readFileSync(path.join(DATA, 'alerts-view.json'), 'utf8')); } catch { st.alerts = []; } }
        return send(200, Buffer.from(BillsPage.render(st, new URL(req.url, 'http://x').searchParams, bilt)), 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && Object.hasOwn(FILES, where)) return send(200, fs.readFileSync(path.join(WEB, FILES[where][0])), FILES[where][1]);
      if (req.method !== 'POST' || !['/subscribe', '/test', '/state', '/ack'].includes(where)) return send(404, { error: 'not found' });

      // 다른 사이트가 몰래 부르지 못하게: 같은 주소에서 온 JSON 만
      let origin = '';
      try { origin = new URL(req.headers.origin).hostname; } catch { /* 없음 */ }
      if (origin !== host || !/^application\/json/.test(req.headers['content-type'] || '')) return send(403, { error: 'forbidden' });
      let text = '';
      for await (const c of req) { text += c; if (text.length > 4000) return send(413, { error: 'too large' }); }
      const sub = JSON.parse(text);
      if (where === '/state') return send(200, { state: tests.get(sub?.id) || '' });
      if (where === '/ack') { // 폰의 서비스 워커가 알려 준다
        if (!tests.has(sub?.id) || !['arrived', 'shown', 'blocked'].includes(sub.state)) return send(404, { error: 'not found' });
        tests.set(sub.id, sub.state);
        console.log(new Date().toISOString(), '폰에서', sub.state);
        return send(200, { ok: true });
      }
      if (!P.validSubscription(sub)) return send(400, { error: '폰의 알림이 꺼져 있어요. "알림 켜기"를 다시 눌러 주세요' });
      const now = readStore();
      const known = now.subs.some(x => x.endpoint === sub.endpoint);

      if (where === '/subscribe') {
        if (!known && now.subs.length >= MAX_SUBS) return send(409, { error: '폰은 5대까지예요' });
        now.subs = now.subs.filter(x => x.endpoint !== sub.endpoint);
        now.subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
        writeStore(now);
        const ua = String(req.headers['user-agent'] || '');
        console.log(new Date().toISOString(), '구독', /SamsungBrowser/.test(ua) ? '삼성 인터넷' : /Edg/.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox' : 'Chrome', known ? '(그대로)' : '(새로)');
        return send(200, { ok: true });
      }
      if (!known) return send(404, { error: '먼저 알림을 켜 주세요' });
      if (Date.now() - lastTest < 5000) return send(429, { error: '조금 있다 다시 눌러 주세요' });
      lastTest = Date.now();
      const id = crypto.randomUUID();
      tests.set(id, 'sent');
      if (tests.size > 20) tests.delete(tests.keys().next().value);
      return send(200, { id, ...await sendAll({ ...messageFor(1), title: '시험 알림', id }, sub.endpoint) });
    } catch (e) {
      console.error(e.message);
      return send(500, { error: '안 됐어요' });
    }
  });
}

module.exports = { createServer, sendAll, readStore };
if (require.main === module) {
  createServer().listen(PORT, '127.0.0.1', () => console.log(`폰 알림 서버 켜짐: http://localhost:${PORT}`));
}

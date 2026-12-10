'use strict';
/*
 * 폰 알림 시험판 서버 — 은행 서버(server.js)와 따로 돈다. 거래 자료를 읽지도, 내주지도 않는다.
 * 내주는 것은 아래 FILES 목록뿐. 127.0.0.1 에서만 열고, 폰은 Tailscale(내 기기끼리만) 주소로 들어온다.
 * 실행: node server/push-server.js  (또는 폰알림-켜기.bat)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const P = require('./webpush.js');
const { messageFor } = require('./alerts.js');

const PORT = Number(process.env.PUSH_PORT || 8791);
const WEB = path.join(__dirname, 'push-web');
const STORE = path.join(process.env.PUSH_DATA_DIR || path.join(__dirname, '.data'), 'push.json');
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

// 구독한 폰 모두에게. 알림을 끈 폰(404·410)은 목록에서 뺀다. 돌려주는 것: 푸시 회사가 받은 수
async function sendAll(message, only) {
  const s = readStore();
  let ok = 0;
  const gone = new Set();
  for (const sub of s.subs) {
    if (only && sub.endpoint !== only) continue;
    const status = await P.sendPush(sub, message, s.vapid);
    console.log(new Date().toISOString(), '알림 보냄', status);
    if (status >= 200 && status < 300) ok++;
    if (status === 404 || status === 410) gone.add(sub.endpoint);
  }
  if (gone.size) { const n = readStore(); n.subs = n.subs.filter(x => !gone.has(x.endpoint)); writeStore(n); }
  return ok;
}

function createServer() {
  const s = readStore();
  if (!s.vapid) { s.vapid = P.newVapid(); writeStore(s); }
  let lastTest = 0;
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
      if (req.method === 'GET' && Object.hasOwn(FILES, where)) return send(200, fs.readFileSync(path.join(WEB, FILES[where][0])), FILES[where][1]);
      if (req.method !== 'POST' || !['/subscribe', '/test'].includes(where)) return send(404, { error: 'not found' });

      // 다른 사이트가 몰래 부르지 못하게: 같은 주소에서 온 JSON 만
      let origin = '';
      try { origin = new URL(req.headers.origin).hostname; } catch { /* 없음 */ }
      if (origin !== host || !/^application\/json/.test(req.headers['content-type'] || '')) return send(403, { error: 'forbidden' });
      let text = '';
      for await (const c of req) { text += c; if (text.length > 4000) return send(413, { error: 'too large' }); }
      const sub = JSON.parse(text);
      if (!P.validSubscription(sub)) return send(400, { error: '알림 정보가 이상해요' });
      const now = readStore();
      const known = now.subs.some(x => x.endpoint === sub.endpoint);

      if (where === '/subscribe') {
        if (!known && now.subs.length >= MAX_SUBS) return send(409, { error: '폰은 5대까지예요' });
        now.subs = now.subs.filter(x => x.endpoint !== sub.endpoint);
        now.subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
        writeStore(now);
        return send(200, { ok: true });
      }
      if (!known) return send(404, { error: '먼저 알림을 켜 주세요' });
      if (Date.now() - lastTest < 5000) return send(429, { error: '조금 있다 다시 눌러 주세요' });
      lastTest = Date.now();
      return send(200, { sent: await sendAll({ ...messageFor(1), title: '시험 알림' }, sub.endpoint) });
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

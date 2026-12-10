'use strict';
/*
 * 웹 푸시 보내기 — 외부 패키지 없음. VAPID(RFC 8292) 서명 + 글 암호화(RFC 8291, aes128gcm).
 * 중간에 있는 구글 등 푸시 서버는 알림 글을 읽지 못한다(폰만 푼다). 시험: tests/webpush.test.js (RFC 8291 예제 값)
 */
const crypto = require('node:crypto');
const b64 = b => Buffer.from(b).toString('base64url');
const raw = s => Buffer.from(String(s), 'base64url');

// 푸시 회사 주소로만 보낸다 — 구독 정보에 엉뚱한 주소를 넣어 이 PC 가 딴 곳을 부르게 하지 못하도록
const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/];
function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && HOSTS.some(h => h.test(u.hostname))
      && raw(s.keys.p256dh).length === 65 && raw(s.keys.auth).length === 16;
  } catch { return false; }
}

function newVapid() {
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  return { publicKey: b64(e.getPublicKey()), privateKey: b64(e.getPrivateKey()) };
}

function vapidHeader(endpoint, vapid, now = Date.now()) {
  const pub = raw(vapid.publicKey);
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: vapid.privateKey, x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
  // sub 는 푸시 회사의 연락처 칸. 개인 메일을 내보내지 않으려고 예시 주소를 쓴다.
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'mailto:push@example.com' };
  const body = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify(claims))}`;
  const sig = crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${body}.${b64(sig)}, k=${vapid.publicKey}`;
}

// test: RFC 예제처럼 salt·보내는 열쇠를 정해 둘 때만 쓴다
function encrypt(text, keys, test = {}) {
  const ua = raw(keys.p256dh), salt = test.salt || crypto.randomBytes(16);
  const e = crypto.createECDH('prime256v1');
  if (test.privateKey) e.setPrivateKey(test.privateKey); else e.generateKeys();
  const as = e.getPublicKey();
  const hkdf = (ikm, s, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, s, info, n));
  const ikm = hkdf(e.computeSecret(ua), raw(keys.auth), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32);
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const enc = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, enc]);
}

async function sendPush(sub, message, vapid) {
  if (!validSubscription(sub)) throw new Error('모르는 푸시 주소');
  const res = await fetch(sub.endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: vapidHeader(sub.endpoint, vapid), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
    body: encrypt(JSON.stringify(message), sub.keys),
  });
  return res.status; // 201 = 푸시 회사가 받음(폰에 떴다는 뜻은 아님), 404·410 = 폰에서 알림을 끔
}

module.exports = { validSubscription, newVapid, vapidHeader, encrypt, sendPush };

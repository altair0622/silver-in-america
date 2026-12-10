'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
process.env.PUSH_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'));
const P = require('../server/webpush.js');
const { createServer } = require('../server/push-server.js');

const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys };

test('RFC 8291 예제와 같은 암호문이 나온다', () => {
  const out = P.encrypt('When I grow up, I want to be a watermelon', keys, {
    salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), privateKey: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url') });
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('VAPID 서명이 공개키로 확인된다', () => {
  const v = P.newVapid(), [, t] = /t=([^,]+)/.exec(P.vapidHeader(sub.endpoint, v));
  const [h, c, s] = t.split('.'), pub = Buffer.from(v.publicKey, 'base64url');
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://fcm.googleapis.com');
});
test('푸시 회사가 아닌 주소는 거절한다', () => {
  assert.ok(P.validSubscription(sub));
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://evil.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:8443/x'])
    assert.ok(!P.validSubscription({ ...sub, endpoint }), endpoint);
});

function call(port, method, url, { headers = {}, body } = {}) {
  return new Promise((ok, no) => {
    const r = http.request({ port, host: '127.0.0.1', method, path: url, headers }, res => { let t = ''; res.on('data', d => { t += d; }); res.on('end', () => ok({ status: res.statusCode, text: t })); });
    r.on('error', no); r.end(body);
  });
}
test('알림 화면 말고는 아무것도 내주지 않는다', async () => {
  const s = createServer();
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  try {
    for (const u of ['/', '/page.js', '/sw.js', '/manifest.webmanifest', '/icon-192.png', '/key']) assert.equal((await call(port, 'GET', u)).status, 200, u);
    assert.ok(!(await call(port, 'GET', '/key')).text.includes('rivate'));
    for (const u of ['/api/transactions', '/api/status', '/.data/push.json', '/../.data/push.json', '/..%2f.data%2fpush.json', '/%2e%2e/.env', '/server.js', '/push.json', '/constructor', '/__proto__'])
      assert.equal((await call(port, 'GET', u)).status, 404, u);
    const json = { 'content-type': 'application/json' }, body = JSON.stringify(sub);
    assert.equal((await call(port, 'GET', '/', { headers: { host: 'evil.com' } })).status, 403);
    assert.equal((await call(port, 'POST', '/subscribe', { headers: { ...json, origin: 'https://evil.com' }, body })).status, 403);
    assert.equal((await call(port, 'POST', '/subscribe', { headers: json, body })).status, 403);
    assert.equal((await call(port, 'POST', '/test', { headers: { ...json, origin: 'http://127.0.0.1' }, body })).status, 404);
    const bad = JSON.stringify({ ...sub, endpoint: 'https://evil.com/x' });
    assert.equal((await call(port, 'POST', '/subscribe', { headers: { ...json, origin: 'http://127.0.0.1' }, body: bad })).status, 400);
    const same = { headers: { ...json, origin: 'http://127.0.0.1' } };
    const empty = await call(port, 'POST', '/test', { ...same, body: 'null' }); // 폰이 구독을 버린 경우(12-10 실제로 겪음)
    assert.equal(empty.status, 400); assert.match(empty.text, /알림 켜기/);
    assert.equal((await call(port, 'POST', '/ack', { ...same, body: '{"id":"없음","state":"shown"}' })).status, 404);
    assert.equal((await call(port, 'POST', '/ack', { ...same, body: 'null' })).status, 404);
    assert.equal(JSON.parse((await call(port, 'POST', '/state', { ...same, body: 'null' })).text).state, '');
    assert.equal((await call(port, 'POST', '/subscribe', { headers: { ...json, origin: 'http://127.0.0.1' }, body })).status, 200);
  } finally { s.close(); }
});

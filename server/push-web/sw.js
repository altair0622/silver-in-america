// 알림만 받는다. 화면을 저장해 두지 않으므로 캐시 버전이 없다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

// 폰까지 왔는지 PC 에 알린다: arrived = 폰에 도착, shown = 브라우저가 알림을 띄움, blocked = 띄우지 못함
const ack = (id, state) => id ? fetch('ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, state }) }).catch(() => {}) : null;

self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch { /* 글을 못 읽어도 알림은 띄운다 */ }
  e.waitUntil((async () => {
    const arrived = ack(m.id, 'arrived');
    let state = 'shown';
    try {
      await self.registration.showNotification(m.title || '공과금 확인', {
        body: m.body || '평소와 다른 출금이 있어요', icon: 'icon-192.png', lang: 'ko', requireInteraction: true, data: { url: m.url || '' },
      });
    } catch { state = 'blocked'; }
    await arrived;
    await ack(m.id, state);
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  // 알림에 주소가 있으면(평소와 다른 돈 → bills#alerts) 그리로 연다. 같은 서버 안 주소만
  let url = new URL('./', self.registration.scope).href;
  try { const u = new URL(e.notification.data?.url || './', self.registration.scope); if (u.origin === self.location.origin) url = u.href; } catch { /* 처음 페이지 */ }
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async list => {
    const c = list[0];
    if (c && c.navigate) { try { const n = await c.navigate(url); return (n || c).focus(); } catch { /* 새 창으로 */ } }
    return self.clients.openWindow(url);
  }));
});

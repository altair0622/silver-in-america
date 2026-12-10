// 알림만 받는다. 화면을 저장해 두지 않으므로 캐시 버전이 없다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch { /* 글을 못 읽어도 알림은 띄운다 */ }
  e.waitUntil(self.registration.showNotification(m.title || '공과금 확인', {
    body: m.body || '평소와 다른 출금이 있어요', icon: 'icon-192.png', lang: 'ko', requireInteraction: true,
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => (list[0] ? list[0].focus() : self.clients.openWindow('./'))));
});

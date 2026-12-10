'use strict';
const $ = id => document.getElementById(id);
function say(text, kind = '') { $('say').textContent = text; $('say').className = kind; }
const installed = matchMedia('(display-mode: standalone)').matches;

async function post(url, sub) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || '안 됐어요');
  return j;
}
const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function draw() {
  $('install').hidden = installed;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) { say('이 브라우저는 알림을 못 받아요. Chrome 으로 열어 주세요.', 'bad'); return; }
  await navigator.serviceWorker.register('sw.js');
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (Notification.permission === 'denied') { say('알림이 막혀 있어요. 폰 설정 → 앱 → 공과금 알림 → 알림을 켜 주세요.', 'bad'); return; }
  if (sub) await post('subscribe', sub); // PC 쪽 목록에서 빠졌어도 다시 넣는다
  $('on').hidden = Boolean(sub) || !installed;
  $('test').hidden = !sub;
  if (sub) say('✓ 알림이 켜져 있어요', 'ok');
}

$('on').onclick = async () => {
  $('on').disabled = true;
  try {
    if (await Notification.requestPermission() !== 'granted') throw new Error('"허용"을 눌러야 알림이 와요. 다시 눌러 주세요.');
    const reg = await navigator.serviceWorker.ready;
    const { key } = await (await fetch('key')).json();
    await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    await draw();
  } catch (e) { say(e.message, 'bad'); }
  $('on').disabled = false;
};
$('test').onclick = async () => {
  $('test').disabled = true;
  say('보내는 중…');
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    const { sent } = await post('test', sub);
    if (sent) say('✓ 보냈어요. 화면 위쪽에 알림이 떴는지 봐 주세요.', 'ok');
    else say('안 보내졌어요. 이 화면을 닫았다가 다시 열어 주세요.', 'bad');
  } catch (e) { say(e.message, 'bad'); }
  $('test').disabled = false;
};
draw().catch(() => say('PC 와 이어지지 않았어요. PC 가 켜져 있는지, 폰의 Tailscale 이 켜져 있는지 봐 주세요.', 'bad'));

'use strict';
const $ = id => document.getElementById(id);
function say(text, kind = '') { $('say').textContent = text; $('say').className = kind; }
const wait = ms => new Promise(r => setTimeout(r, ms));
const LOST = '이 폰이 알림을 꺼 버렸어요. "알림 켜기"를 다시 눌러 주세요. 또 꺼지면 다른 앱과 섞인 거예요.';
const BLOCKED = '이 폰에서 알림이 막혀 있어요. 이 화면을 연 앱의 알림을 폰 설정에서 켜 주세요.';

async function post(url, data) {
  let r;
  try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); }
  catch { throw new Error('PC 와 이어지지 않았어요. PC 가 켜져 있는지, 폰의 Tailscale 이 켜져 있는지 봐 주세요.'); }
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || '안 됐어요. 다시 눌러 주세요.');
  return j;
}
const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const registration = async () => { await navigator.serviceWorker.register('sw.js'); return navigator.serviceWorker.ready; };
const getSub = async () => (await registration()).pushManager.getSubscription();
function buttons(sub) { $('on').hidden = Boolean(sub); $('test').hidden = !sub; }

async function draw() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) { say('이 브라우저는 알림을 못 받아요. 다른 브라우저로 열어 주세요.', 'bad'); return; }
  const sub = await getSub();
  buttons(sub);
  if (Notification.permission === 'denied') { say(BLOCKED, 'bad'); return; }
  if (sub) { await post('subscribe', sub); say('준비됐어요. "시험 알림 받기"를 눌러 주세요.', 'ok'); }
}

$('on').onclick = async () => {
  $('on').disabled = true;
  try {
    const answer = await Notification.requestPermission();
    if (answer === 'denied') throw new Error(BLOCKED);
    if (answer !== 'granted') throw new Error('"허용"을 눌러야 알림이 와요. 다시 눌러 주세요.');
    const { key } = await (await fetch('key')).json();
    await (await registration()).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    await draw();
  } catch (e) { say(e.message, 'bad'); }
  $('on').disabled = false;
};

// '보냈다'와 '떴다'를 나눈다: 구글 등이 받음 → 폰에 도착 → 브라우저가 띄움
$('test').onclick = async () => {
  $('test').disabled = true;
  try {
    const sub = await getSub();
    if (!sub) { buttons(null); throw new Error(Notification.permission === 'denied' ? BLOCKED : LOST); }
    say('1/3 보내는 중…');
    const { sent, id, status } = await post('test', sub);
    if (!sent) throw new Error(`알림 회사가 받지 않았어요(${status}). "알림 켜기"부터 다시 해 주세요.`);
    say('2/3 보냈어요. 이 폰에 오기를 기다려요…');
    let state = '';
    for (let i = 0; i < 20 && !['shown', 'blocked'].includes(state); i++) {
      await wait(1000);
      state = (await post('state', { id })).state;
    }
    if (state === 'shown') say('3/3 이 폰이 알림을 띄웠다고 해요. 위쪽에 "시험 알림"이 보이나요? 안 보이면 폰 설정에서 이 앱의 알림이 꺼진 거예요.', 'ok');
    else if (state === 'blocked') say(BLOCKED, 'bad');
    else if (state === 'arrived') say('폰에는 왔는데 떴는지는 모르겠어요. 위쪽에 "시험 알림"이 있는지 봐 주세요.');
    else if (!await getSub()) { buttons(null); say(LOST, 'bad'); }
    else say('보냈지만 아직 이 폰에 안 왔어요. 1분쯤 기다려 주세요.', 'bad');
  } catch (e) { say(e.message, 'bad'); }
  $('test').disabled = false;
};
draw().catch(e => say(e.message, 'bad'));

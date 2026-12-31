'use strict';
/*
 * 하루 한 번: 은행 거래 받기 → 평소와 다른 출금(통장)·의심쩍은 카드 결제 찾기 → 있을 때만 폰 알림 한 통 → 폰 결과 한 장(phone-status.json) 새로 만들기.
 * 마른 실행: node server/daily.js --dry — 은행을 부르지 않고 저장된 자료로만 세어 건수만 찍는다(알림·파일 쓰기 없음).
 * 예약 작업(tools/install-daily.ps1)이 부른다. 손으로: node server/daily.js   시험: tests/daily.test.js
 * 돈이 드는 호출(/transactions/refresh 등)은 쓰지 않는다. 기록(daily-check.log, daily-status.json)에는 금액·가게·계좌를 적지 않는다.
 * 끝낼 때 값: 0 잘됨 · 1 은행 확인 실패 · 2 알림 보내기 실패 · 3 알림 받을 폰이 없음 · 4 프로그램 오류
 */
const fs = require('node:fs');
const path = require('node:path');
const A = require('./alerts.js');
const C = require('./card-alerts.js');

const DAY = 864e5;
const OLD_DAYS = 14;  // 이보다 오래된 거래가 뒤늦게 들어오면 알리지 않는다(은행을 새로 이을 때 쏟아지지 않게). 추정
const STALE_DAYS = 3; // 은행이 이만큼 새 자료를 못 주면 '확인 못 함'으로 본다(12-09 에 오류 없이 며칠 멈춘 적이 있어서). 추정
const FAIL_MESSAGE = { title: '공과금 확인', body: '오늘은 확인하지 못했어요' };

/*
 * d: { state, today, sync(), bankUpdates(), transactions(), send(message) → {sent, subs}, save(state), log(글) }
 * 돌려주는 것: { code, state, status }
 */
async function runDaily(d) {
  const state = d.state;
  let bankOk = true, alerted = 0, sendOk = true, noPhone = false;

  try {
    const { relink } = await d.sync();
    if (relink.length) { bankOk = false; d.log(`은행 ${relink.length}곳이 다시 로그인을 기다림`); }
    const late = (await d.bankUpdates()).filter(t => !t || Date.parse(d.today) - Date.parse(t) > STALE_DAYS * DAY).length;
    if (late) { bankOk = false; d.log(`은행 ${late}곳의 새 자료가 ${STALE_DAYS}일 넘게 안 들어옴`); }
  } catch (e) { bankOk = false; d.log(`은행 확인 실패 ${e.code || e.name || ''}`); }

  const push = async (message, what) => {
    const r = await d.send(message);
    if (!r.subs) { noPhone = true; d.log('알림 받을 폰이 없음(등록이 사라짐)'); return false; }
    d.log(`${what} — 폰 ${r.subs}대 중 ${r.sent}대로 보냄`);
    if (!r.sent) sendOk = false;
    return r.sent > 0;
  };

  // 한 거래는 한 번만 본다. 첫 실행은 지금까지의 거래를 모두 '본 것'으로만 해 둔다(기준점).
  // 신용카드 거래는 '평소와 다른 출금'으로 보지 않는다 — 가게가 매번 달라 새로 이으면 알림이 쏟아진다(12-30 Bilt). 통장 출금만
  const txs = d.transactions().filter(t => !t.pending && !t.credit);
  // 새로 이은 통장은 첫날 기준점만(지금까지 거래를 '본 것'으로) — 은행을 새로 이을 때 알림이 쏟아지지 않게
  if (state.checked) {
    const seenIds = new Set(state.checked);
    state.accountsSeen ??= [...new Set(txs.filter(t => seenIds.has(t.id)).map(t => t.accountId))];
    const fresh = [...new Set(txs.map(t => t.accountId))].filter(a => !state.accountsSeen.includes(a));
    if (fresh.length) {
      state.checked = [...state.checked, ...txs.filter(t => fresh.includes(t.accountId)).map(t => t.id)];
      state.accountsSeen = [...state.accountsSeen, ...fresh];
      d.log(`새 통장 ${fresh.length}곳 — 기준점만 잡음`);
    }
  }
  if (!state.checked) {
    state.checked = txs.map(t => t.id);
    state.accountsSeen = [...new Set(txs.map(t => t.accountId))];
    d.log(`첫 실행 — 기준점만 잡음(거래 ${txs.length}건)`);
    cardHits(d, state, {});
    d.save(state);
  } else {
    const seen = new Set(state.checked);
    const hits = A.findUnusual(txs, { ownNames: state.ownNames })
      .filter(h => !seen.has(h.id) && Date.parse(d.today) - Date.parse(h.date) <= OLD_DAYS * DAY);
    // 집이 둘 이상이면 어느 집 통장인지 건수만 붙인다(금액·가게·계좌는 여전히 안 씀)
    const homeIds = d.accountHomeIds ? d.accountHomeIds() : null;
    const homeOf = homeIds ? Object.fromEntries(Object.entries(homeIds).map(([k, h]) => [k, h.name])) : d.accountHomes ? d.accountHomes() : {};
    const acct = new Map(txs.map(t => [t.id, t.accountId]));
    const byHome = {};
    for (const h of hits) { const n = homeOf[acct.get(h.id)]; if (n) byHome[n] = (byHome[n] || 0) + 1; }
    // 폰 /bills 에 '어느 돈인지·왜'를 남긴다(12-31 지안). 금액·가게는 그 화면 자료에만, 알림 글·기록에는 건수만
    const entries = A.viewEntries(hits, txs, homeIds || Object.fromEntries(Object.entries(homeOf).map(([k, n]) => [k, { id: null, name: n }])), d.today);
    // 카드(지안 12-31 켬, 대표 "신용카드도 본다"): 켠 날 기준점, 그 뒤 새로 들어온 거래만. 통장과 같은 알림 한 통에 건수로
    const card = cardHits(d, state, homeIds || {});
    const all = [...entries, ...card.entries];
    if (all.length && d.saveAlerts) { try { d.saveAlerts(all); } catch (e) { d.log(`알림 자세히 못 남김 ${e.code || e.name}`); } }
    const n = hits.length + card.hits.length;
    const msg = A.messageFor(hits.length, byHome);
    if (card.hits.length) msg.body = hits.length ? `${msg.body.replace(/있어요/, '').trim()} · 카드 ${card.hits.length}건 있어요` : `카드에 평소와 다른 결제가 ${card.hits.length}건 있어요`;
    const done = n ? await push({ ...msg, url: A.alertUrl(all) }, `평소와 다른 출금 ${hits.length}건 · 카드 ${card.hits.length}건`) : true;
    if (n && done) alerted = n;
    // 알림을 못 보냈으면 그 거래는 '안 본 것'으로 남겨 다음에 다시 보낸다
    const keep = new Set(done ? [] : [...hits, ...card.hits].map(h => h.id));
    state.checked = [...seen, ...txs.map(t => t.id).filter(id => !seen.has(id) && !keep.has(id))];
    state.cardChecked = [...state.cardChecked, ...card.txs.map(t => t.id).filter(id => !card.seen.has(id) && !keep.has(id))];
    d.save(state);
  }

  // 귀 확인(지안 12-31): 통장·카드마다 지어낸 처음 가게 $500·$1,000 을 메모리에서만 얹어 울리는지. 울림 여부·건수만 남긴다
  const deaf = earCheck(d, state);
  if (!bankOk && state.failNotified !== d.today) {
    if (await push(FAIL_MESSAGE, '확인 못 함')) { state.failNotified = d.today; d.save(state); }
  }
  // Bilt 마감 3일 전 아침, 끝나지 않았으면 한 번(지안 12-30). 같은 주기에 두 번 보내지 않는다
  const bm = d.bilt ? d.bilt() : null;
  if (bm && state.biltNotified !== bm.key) {
    if (await push(bm.message, 'Bilt 마감 3일 전')) { state.biltNotified = bm.key; d.save(state); }
  }
  // 알릴 것이 없는 날에도 폰 등록이 살아 있는지 본다
  if (!noPhone && !d.phones()) { noPhone = true; d.log('알림 받을 폰이 없음(등록이 사라짐)'); }

  const code = noPhone ? 3 : !sendOk ? 2 : !bankOk ? 1 : 0;
  return { code, state, status: { date: d.today, code, bankOk, phones: d.phones(), alerted, deaf } };
}

// 귀가 먹지 않았나: 진짜 자료에 가짜 거래를 메모리에서만 더해 규칙에 넣어 본다(저장·알림 없음). 안 울린 곳 수를 돌려준다
const EAR = [500, 1000];
function earCheck(d, state) {
  const all = d.transactions().filter(t => !t.pending);
  const fake = (acc, v, card) => ({ id: `ear-${acc}-${v}`, accountId: acc, date: d.today, name: 'ZZEARCHECK QQPLACE', merchant: '', amount: v, pending: false, credit: card });
  let n = 0, miss = 0;
  for (const card of [false, true]) {
    const txs = all.filter(t => !!t.credit === card);
    for (const acc of new Set(txs.map(t => t.accountId))) {
      for (const v of EAR) {
        n++;
        const f = fake(acc, v, card);
        const rang = card ? C.scoreCard([...txs.filter(t => t.accountId === acc), f]).some(h => h.id === f.id)
          : A.findUnusual([...txs, f], { ownNames: state.ownNames }).some(h => h.id === f.id);
        if (!rang) miss++;
      }
    }
  }
  d.log(miss ? `!! 귀 확인 실패: 처음 가게 큰돈을 얹었는데 ${n}번 중 ${miss}번 안 울림 — 규칙을 봐야 함` : `귀 확인: 통장·카드에 처음 가게 큰돈을 얹으면 ${n}번 모두 울림`);
  return miss;
}

// 카드: 처음 보는 카드(또는 처음 켠 날)는 지금까지 거래를 '본 것'으로만. 점수는 그 카드 전체 기록으로 매기고, 새 거래만 알린다
function cardHits(d, state, homeIds) {
  const txs = d.transactions().filter(t => !t.pending && t.credit);
  if (!state.cardChecked) {
    state.cardChecked = txs.map(t => t.id); state.cardAccountsSeen = [...new Set(txs.map(t => t.accountId))]; state.cardFrom = d.today;
    d.log(`카드 알림 켬 — 기준점만 잡음(거래 ${txs.length}건)`);
    return { hits: [], entries: [], txs, seen: new Set(state.cardChecked) };
  }
  state.cardAccountsSeen ??= [];
  const fresh = [...new Set(txs.map(t => t.accountId))].filter(a => !state.cardAccountsSeen.includes(a));
  if (fresh.length) {
    state.cardChecked = [...state.cardChecked, ...txs.filter(t => fresh.includes(t.accountId)).map(t => t.id)];
    state.cardAccountsSeen = [...state.cardAccountsSeen, ...fresh];
    d.log(`새 카드 ${fresh.length}곳 — 기준점만 잡음`);
  }
  const seen = new Set(state.cardChecked), by = new Map(txs.map(t => [t.id, t]));
  const hits = [];
  // 카드마다 따로 잰다(카드마다 평소 금액이 다르다)
  for (const acc of new Set(txs.map(t => t.accountId)))
    hits.push(...C.scoreCard(txs.filter(t => t.accountId === acc)).filter(h => !seen.has(h.id) && Date.parse(d.today) - Date.parse(h.date) <= OLD_DAYS * DAY));
  const entries = hits.map(h => {
    const t = by.get(h.id), home = homeIds[t.accountId] || null;
    return { id: h.id, date: h.date, name: String(t.merchant || t.name || '').slice(0, 60), amount: Math.round(Number(t.amount) * 100) / 100,
      card: true, reasons: h.signals, why: C.cardReasonText(h.signals), homeId: home && home.id, home: home && home.name, found: d.today };
  });
  return { hits, entries, txs, seen };
}

module.exports = { runDaily, FAIL_MESSAGE };

/* ---------- 실제로 돌리기 ---------- */

async function main() {
  const DATA = path.join(__dirname, '.data');
  const file = n => path.join(DATA, n);
  const put = (n, v) => { fs.writeFileSync(file(n + '.tmp'), v); fs.renameSync(file(n + '.tmp'), file(n)); };
  let log = t => {
    let old = '';
    try { old = fs.readFileSync(file('daily-check.log'), 'utf8'); } catch { /* 처음 */ }
    put('daily-check.log', old.split('\n').filter(Boolean).slice(-400).concat(`${new Date().toLocaleString('sv')} ${t}`).join('\n') + '\n');
    console.log(t);
  };
  let status = { date: new Date().toLocaleDateString('sv'), code: 4 };
  try {
    const bank = require('./server.js');
    const phone = require('./push-server.js');
    if (bank.env !== 'production') throw new Error('진짜 은행 설정이 아님');
    const read = () => JSON.parse(fs.readFileSync(file('alerts.json'), 'utf8')); // 깨졌으면 멈춘다 — 새로 만들면 기준점이 사라진다
    // 노트북이 막 켜졌을 땐 인터넷이 늦게 잡힌다 → 1분씩 쉬며 다섯 번까지
    const sync = async () => {
      for (let i = 1; ; i++) {
        try { return await bank.syncAll(); } catch (e) {
          if (i >= 5) throw e;
          log(`은행에 닿지 않음, 1분 뒤 다시 (${i}/5)`);
          await new Promise(r => setTimeout(r, 60000));
        }
      }
    };
    const dry = process.argv.includes('--dry'); // 마른 실행: 은행·폰·파일 안 건드리고 건수만
    if (dry) log = t => console.log(t);
    const r = await runDaily({
      state: read(), today: status.date, sync: dry ? async () => ({ relink: [] }) : sync, bankUpdates: bank.lastUpdates,
      transactions: () => { const s = bank.readStore(); return Object.values(s.tx).map(t => (bank.isCard(s.accounts[t.accountId]) ? { ...t, credit: true } : t)); },
      accountHomeIds: () => { try { return A.accountHomeIds(JSON.parse(fs.readFileSync(file('bills-copy.json'), 'utf8')), bank.readStore().accounts); } catch { return {}; } },
      saveAlerts: dry ? list => console.log(`(마른) 자세히 남길 것 ${list.length}건 — 통장 ${list.filter(e => !e.card).length} · 카드 ${list.filter(e => e.card).length}`) : list => { let old = []; try { old = JSON.parse(fs.readFileSync(file('alerts-view.json'), 'utf8')); } catch { /* 처음 */ } put('alerts-view.json', JSON.stringify(A.mergeView(old, list, status.date))); },
      phones: () => phone.readStore().subs.length,
      bilt: () => { try { if (!dry) require('./bilt-auto.js').refresh(DATA, bank.readStore(), status.date); /* 마른 실행은 Bilt 파일도 안 씀(지안 12-31) */ } catch { /* 자동 확인 실패 — 아래 판정이 '이틀 넘게 없음'으로 본다 */ } const B = require('./bilt.js'), v = B.judge(B.read(DATA), status.date, B.readAuto(DATA)), m = B.alertFor(v, status.date); return m && { key: v.cycleEnd, message: m }; },
      send: dry ? async m => { console.log(`(마른) 보낼 알림 글: ${m.body.replace(/\(.*\)/, '(집 이름)')}`); return { subs: 1, sent: 1 }; } : async m => { const subs = phone.readStore().subs.length; return { subs, ...(await phone.sendAll(m)) }; },
      save: dry ? () => {} : s => put('alerts.json', JSON.stringify(s)), log,
    });
    status = r.status;
    if (dry) { console.log(`(마른) 끝 ${r.code} · 알릴 건수 ${r.status.alerted} · 카드 기준점 ${r.state.cardFrom || '없음'}`); process.exitCode = r.code; return; }
    // 폰 결과 페이지(이번 달 나감/아직)도 오늘 자료로 새로 만든다 — 실패해도 알림 확인 결과는 그대로
    try { if (bank.refreshPhoneStatus(status.bankOk, status.deaf === 0)) log('폰 결과 한 장 만듦'); } catch (e) { log(`폰 결과 못 만듦 ${e.code || e.name}`); }
    log(`끝 (${r.code})`);
  } catch (e) { log(`프로그램 오류 ${e.code || e.name}`); console.error(e.message); }
  put('daily-status.json', JSON.stringify({ ...status, at: new Date().toISOString() }));
  process.exitCode = status.code;
}
if (require.main === module) main();

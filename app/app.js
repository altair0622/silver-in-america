'use strict';
/*
 * 공과금 확인 — 1단계 (서버 없음, AI 없음)
 * 데이터는 이 기기의 localStorage 에만 저장한다. 계좌번호 전체·카드번호는 저장하지 않는다(끝 4자리만).
 * 화면: #/ 이번 달 · #/month/YYYY-MM · #/check/<billId>/<YYYY-MM> · #/bill/<id|new> · #/history · #/settings
 */

const STORE_KEY = 'silver-bills-v1';
const SAMPLE_VERSION = 3; // 2: Plaid 형식 거래에서 만든 4달치 샘플 · 3: 석 달마다(HOA)·해마다 수표(재산세) 예시

const KINDS = ['전기', '수도', '가스', '인터넷', '휴대폰', '보험', '쓰레기', '모기지', '집', '자동차', '대출', '카드값', '구독', '집 관리', '기타'];
const METHODS = { auto: '자동이체', card: '카드 자동결제', check: '수표', manual: '직접 냄' };

// '안 나감'일 때 보여주는 이유 후보. 납부 방식에 따라 다르게 보인다.
const REASONS = {
  auto: ['자동이체가 해제되었을 수 있어요', '통장 잔액이 부족했을 수 있어요', '이번 달 청구서가 아직 안 나왔을 수 있어요', '출금일이 바뀌었을 수 있어요'],
  card: ['카드 유효기간이 지났을 수 있어요', '카드를 새로 받아 번호가 바뀌었을 수 있어요', '이번 달 청구서가 아직 안 나왔을 수 있어요', '카드 한도가 찼을 수 있어요'],
  check: ['수표를 아직 안 보내셨을 수 있어요', '받는 곳이 수표를 아직 은행에 넣지 않았을 수 있어요 (며칠~몇 주 걸려요)', '우편이 늦거나 잘못 갔을 수 있어요'],
  manual: ['직접 내셔야 하는 항목이에요 — 아직 안 내셨을 수 있어요', '이번 달 청구서가 아직 안 왔을 수 있어요', '우편물이 다른 곳으로 갔을 수 있어요'],
};

/* ---------- 저장 ---------- */

// 가정 나누기(대표 12-17: "아버님 가정에 관한 모든 것은 상위 레벨을 하나 만들어 분리") — 항목·계좌는 가정 하나에 속한다
const defaultHomes = () => [{ id: 'me', name: '우리 집' }, { id: 'dad', name: '아버님 댁' }];
function withHomes(d) {
  if (!Array.isArray(d.homes) || !d.homes.length) d.homes = defaultHomes();
  if (!d.homes.some(h => h.id === d.home)) d.home = d.homes[0].id;
  for (const x of [...d.accounts, ...d.bills]) if (!x.home) x.home = 'me';
  return d;
}

function emptyData() {
  return { version: 1, sample: false, graceDays: 3, groupBy: 'kind', familyNote: '', familyName: '', accounts: [], bills: [], payments: [], todos: [],
    homes: defaultHomes(), home: 'me' };
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    // 예전 판 샘플이 남아 있으면 새 샘플로 바꾼다 (실제 자료는 건드리지 않는다)
    if (raw) { const d = JSON.parse(raw); if (!(d.sample && d.sampleVersion !== SAMPLE_VERSION)) return withHomes(Object.assign(emptyData(), d)); }
  } catch (e) { /* 읽지 못하면 샘플로 시작 */ }
  return withHomes(sampleData());
}

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); }
  catch (e) { alert('저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.'); }
  copyToPc();
}

// 이 PC 의 은행 서버가 있을 때만: 목록을 PC 에도 둬서 폰 결과 페이지(이번 달 나감/아직)를 만든다.
// 서버가 금액·메모는 버리고 공과금 이름·예정일·나감 기록만 쓴다. 샘플 자료는 보내지 않는다.
let copyTimer = null;
function copyToPc() {
  if (!bank || !bank.configured || db.sample) return;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => api('/api/bills-copy', db).catch(e => console.warn('PC 복사 실패', e.message)), 800);
}

let db; // 날짜 함수가 정의된 뒤 아래 '길 찾기'에서 불러온다

/* ---------- 날짜 (계산은 logic.js) ---------- */

const { pad, daysInMonth, addMonths, addDays, dueDate } = L;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const thisMonth = () => today().slice(0, 7);
function monthLabel(ym) { const [y, m] = ym.split('-'); return `${y}년 ${Number(m)}월`; }
function dayLabel(date) { const [, m, d] = date.split('-'); return `${Number(m)}월 ${Number(d)}일`; }
const shortMonth = ym => `${Number(ym.slice(5))}월`;

/* ---------- 상태 계산 ---------- */

function paymentFor(billId, ym) { return db.payments.find(p => p.billId === billId && p.month === ym); }
const paymentsFor = (billId, ym) => db.payments.filter(p => p.billId === billId && p.month === ym);
// 석 달마다·해마다 = 낼 달(months)이 있는 항목. 이번 달 화면에는 낼 달에만 나오고, 그 밖의 달은 '곧 나갈 가끔 돈'에 '다음: ○월'.
const MONTH_CADENCE = { 1: '해마다', 2: '반년마다', 4: '석 달마다' };
const monthsText = b => b.months.map(m => `${m}`).join('·');
const cadenceText = b => b.every ? `${b.every / 7}주마다`
  : b.months?.length ? `${MONTH_CADENCE[b.months.length] || ''} ${monthsText(b)}월 ${b.dueDay}일`.trim()
  : `매월 ${b.dueDay}일`;
const CADENCE_OPTS = { m: '매달', w2: '2주마다', q: '석 달마다', y: '해마다' };
const occasional = b => Boolean(b.months?.length);

// 상태는 세 가지만: paid(나감) / wait(아직) / missed(안 나감)
function statusOf(bill, ym) {
  if (bill.every) return statusOfRepeat(bill, ym);
  const p = paymentFor(bill.id, ym);
  if (p) return { key: 'paid', label: '✓ 나감', payment: p };
  const due = dueDate(bill, ym);
  // 수표는 은행에 들어가기까지 한 달쯤 기다린다
  const deadline = addDays(due, bill.method === 'check' ? Math.max(db.graceDays, L.CHECK_WAIT_DAYS) : db.graceDays);
  const now = today();
  // 카드·수표는 은행 통장으로 바로 확인되지 않아 직접 눌러야 한다 — 예정일 무렵에 한마디 알려 준다
  const how = bill.method === 'card' ? ' · 카드 명세서에서 보고 눌러 주세요' : bill.method === 'check' ? ' · 수표가 은행에서 빠져나가면 눌러서 골라 주세요' : '';
  // 등록한 날보다 앞선 예정일은 앱이 모른다 — 빨강 대신 '확인해 주세요'(서연 12-24: 첫 항목이 바로 빨강이면 포기)
  if (bill.addedOn && due < bill.addedOn) return { key: 'wait', label: '○ 확인해 주세요', before: true, detail: `${dayLabel(due)} 예정 · 앱에 넣기 전 날짜` };
  if (now < addDays(due, -7)) return { key: 'wait', label: '○ 아직', detail: `${dayLabel(due)} 예정` };
  if (now < due) return { key: 'wait', label: '○ 아직', detail: `${dayLabel(due)} 예정${how}` };
  if (now <= deadline) return { key: 'wait', label: '○ 아직', detail: `${dayLabel(due)} 예정 · ${dayLabel(deadline)}까지 기다려 봐요${how}` };
  return { key: 'missed', label: '! 안 나감', detail: `${dayLabel(due)} 예정이었어요${how}` };
}

// 2주마다: 그 달 회차(2~3번)가 다 나가야 '나감'. 아니면 상태를 먼저 "○ 아직 (1/3)", 날짜는 회차마다(서연 12-02)
function statusOfRepeat(bill, ym) {
  const dates = L.dueDates(bill, ym);
  const pays = paymentsFor(bill.id, ym).sort((a, b) => String(a.paidDate).localeCompare(String(b.paidDate)));
  const n = dates.length, k = Math.min(pays.length, n);
  if (k >= n) {
    const last = pays[pays.length - 1];
    const total = pays.reduce((s, p) => s + (Number(p.amount) || 0), 0);
    return { key: 'paid', label: '✓ 나감', payment: { ...last, amount: pays.some(p => p.amount != null) ? total : null },
      count: n > 1 ? `${n}번 모두` : '' };
  }
  const now = today();
  const frac = n > 1 ? ` (${k}/${n})` : '';
  const days = [...pays.slice(0, k).map(p => `${dayLabel(p.paidDate)} 나감`), ...dates.slice(k).map(d => `${dayLabel(d)} 예정`)].join(' · ');
  // 앱에 넣기 전 회차는 앱이 모른다 → 남은 회차가 다 그렇면 '확인', 아니면 넣은 뒤 첫 회차로 마감을 본다(12-28 밤 점검)
  const next = dates.slice(k).find(d => !bill.addedOn || d >= bill.addedOn);
  if (!next) return { key: 'wait', label: `○ 확인해 주세요${frac}`, before: true, detail: `${days} · 앱에 넣기 전 날짜` };
  const deadline = addDays(next, db.graceDays);
  if (now <= deadline) return { key: 'wait', label: `○ 아직${frac}`, detail: days };
  return { key: 'missed', label: `! 안 나감${frac}`, detail: `${dayLabel(next)} 예정이었어요 · ${days}` };
}

function amountText(bill) {
  if (bill.amountMin == null || bill.amountMin === '') return '금액 정해지지 않음';
  if (bill.amountMax && Number(bill.amountMax) !== Number(bill.amountMin)) return `$${bill.amountMin} ~ $${bill.amountMax}`;
  return `$${bill.amountMin}`;
}
function outOfRange(bill, amount) {
  if (amount == null || amount === '' || bill.amountMin == null || bill.amountMin === '') return false;
  const lo = Number(bill.amountMin), hi = Number(bill.amountMax || bill.amountMin);
  return amount < lo * 0.9 || amount > hi * 1.1; // 예상 범위에서 10% 넘게 벗어나면 알려준다
}

const accountOf = id => db.accounts.find(a => a.id === id);
const accountText = a => a ? `${a.name}${a.last4 ? ` (끝 ${a.last4})` : ''}` : '계좌 미지정';
const inHome = x => (x.home || 'me') === db.home;
const homeAccounts = () => db.accounts.filter(inHome);
const homeName = () => db.homes.find(h => h.id === db.home)?.name || '';
const activeBills = () => db.bills.filter(b => b.active !== false && inHome(b));
// 등록한 달(since) 이전은 기록 대상이 아니다 — '안 나감'으로 세지 않는다
// 석 달마다·해마다 항목은 낼 달에만 그 달 목록에 든다
// 목록에서 뺀 항목도 그 달에 나간 기록이 있으면 그 달에는 보인다("지난 기록은 남아요" — 12-28 밤 점검)
const billsIn = ym => db.bills.filter(b => inHome(b) && (b.active !== false ? (!b.since || b.since <= ym) && L.isDueMonth(b, ym) : paymentsFor(b.id, ym).length > 0));
const firstMonth = () => db.bills.filter(b => inHome(b) && (b.active !== false || db.payments.some(p => p.billId === b.id)))
  .reduce((m, b) => { const s = b.active !== false ? b.since : db.payments.filter(p => p.billId === b.id).map(p => p.month).sort()[0]; return s && s < m ? s : m; }, thisMonth());
const uid = () => Math.random().toString(36).slice(2, 10);

// 고른 묶음(통장·카드별 / 종류별)으로 나눈다. 묶음 안은 예정일 순.
// 화면에 크게 보이는 이름: 직접 붙인 이름(예: 엄마 휴대폰) → 없으면 종류(예: 모기지). 회사 이름은 작게.
// 종류가 묶음 이름과 같으면(예: 보험 묶음의 '보험') '무슨 돈'이 안 되므로 회사 이름을 붙인다(서연 12-02)
const billName = b => b.label || (b.vendor && b.kind === L.kindGroup(b.kind).label ? `${b.kind} — ${b.vendor}` : b.kind);
const whoName = b => b.vendor || billName(b); // 회사 이름을 모를 때(비워 둔 항목)
const catOf = b => L.kindGroup(b.kind).key;
const catHead = (title, key) => (key ? `<h3 class="cat-head cat-${key}"><i aria-hidden="true"></i>${esc(title)}</h3>` : `<h3>${esc(title)}</h3>`);

function groupBills(bills) {
  const byDue = (x, y) => x.dueDay - y.dueDay;
  if (db.groupBy === 'kind') {
    return [...L.KIND_GROUPS, L.OTHER_GROUP]
      .map(g => ({ title: g.label, key: g.key, items: bills.filter(b => L.kindGroup(b.kind).key === g.key).sort(byDue) }))
      .filter(g => g.items.length);
  }
  const groups = homeAccounts().map(a => ({
    title: `${accountText(a)}${a.bank ? ` · ${a.bank}` : ''}`, items: bills.filter(b => b.accountId === a.id).sort(byDue) }));
  const orphan = bills.filter(b => !accountOf(b.accountId));
  if (orphan.length) groups.push({ title: '계좌 미지정', items: orphan.sort(byDue) });
  return groups.filter(g => g.items.length);
}

function groupSwitchHtml() {
  const opt = (key, label) => `<button type="button" data-group="${key}" aria-pressed="${db.groupBy === key}">${label}</button>`;
  return `<div class="seg" role="group" aria-label="묶어 보기">${opt('account', '통장·카드별')}${opt('kind', '종류별')}</div>`;
}
function bindGroupSwitch(redraw) {
  view.querySelectorAll('[data-group]').forEach(btn => btn.onclick = () => {
    if (db.groupBy === btn.dataset.group) return;
    db.groupBy = btn.dataset.group; save(); redraw();
  });
}
const money = n => `$${Number(n).toFixed(2)}`;

/* ---------- 그리기 도움 ---------- */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = document.getElementById('view');
const titleEl = document.getElementById('title');

function homeSwitchHtml() {
  if (!db.homes || db.homes.length < 2) return '';
  // 처음 쓰는 사람에게 만들지 않은 "아버님 댁"이 보이지 않게(서연 12-24) — 둘째 집은 설정에서 골라 쓰기 시작하면 보인다
  const used = h => db.accounts.some(a => (a.home || 'me') === h.id) || db.bills.some(b => (b.home || 'me') === h.id);
  if (location.hash !== '#/settings' && db.home === db.homes[0].id && db.homes.filter(used).length < 2) return '';
  const b = h => `<button type="button" data-home="${esc(h.id)}" aria-pressed="${db.home === h.id}">${esc(h.name)}</button>`;
  return `<div class="seg home-switch" role="group" aria-label="어느 집">${db.homes.map(b).join('')}</div>`;
}

// 빈칸 경고를 한국어로(서연 12-24: 브라우저가 영어 "Please fill out this field." 를 띄움)
document.addEventListener('invalid', e => {
  const el = e.target, v = el.validity;
  el.setCustomValidity(v.valueMissing ? (el.tagName === 'SELECT' ? '하나 골라 주세요' : '여기를 적어 주세요')
    : v.patternMismatch ? '숫자 4개로 적어 주세요' : v.rangeUnderflow || v.badInput ? '0 이상의 숫자로 적어 주세요' : '');
}, true);
['input', 'change'].forEach(t => document.addEventListener(t, e => e.target.setCustomValidity?.(''), true));

function render(title, html, tab) {
  const listScreen = !/^#\/(check|bill)\//.test(location.hash);  // 항목 하나를 보는 화면엔 안 둔다
  if (listScreen) html = homeSwitchHtml() + html;
  titleEl.textContent = title;
  document.title = `${title} — 공과금 확인`;
  view.innerHTML = html;
  document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  view.querySelectorAll('[data-home]').forEach(btn => btn.onclick = () => {
    if (db.home === btn.dataset.home) return;
    db.home = btn.dataset.home; save();
    if (location.hash.startsWith('#/month/')) go('#/'); else route();
  });
  view.querySelectorAll('[data-clear-sample]').forEach(btn => btn.onclick = clearSample);
  window.scrollTo(0, 0);
  view.focus({ preventScroll: true });
}

function familyNoteHtml() {
  if (!db.familyNote) return '';
  // 샘플일 때는 진짜 내게 온 말로 읽히지 않게 '예시'라고 밝힌다(12-27 다시 보기)
  const ex = db.sample ? '<small class="ex">예시 — 가족이 설정에서 이런 한마디를 남길 수 있어요</small>' : '';
  return `<div class="family-note">${ex}${esc(db.familyNote)}${db.familyName ? `<small>— ${esc(db.familyName)}</small>` : ''}</div>`;
}
const sampleBanner = () => db.sample ? `<p class="sample-banner">지금은 연습용 샘플 자료예요. 다 둘러보셨으면 지우고 실제 항목을 넣으세요.
  <button type="button" class="btn ghost small-btn" data-clear-sample>샘플 지우고 시작하기</button></p>` : '';
function clearSample() {
  if (!confirm('샘플 자료를 모두 지울까요?')) return;
  db = withHomes(emptyData()); save(); go('#/');
}

/* ---------- 화면 1: 한 달 한눈에 ---------- */

const autoChecked = new Set();   // 이 창에서 이미 은행과 맞춰 본 달
const autoMsg = {};

function screenMonth(ym) {
  const isNow = ym === thisMonth();
  const bills = billsIn(ym);
  const counts = { paid: 0, wait: 0, missed: 0, check: 0 };
  // 앱에 넣기 전 날짜(before)는 "아직"이 아니라 "나갔는지 모름" — 따로 센다(태오 12-26)
  const st = new Map(bills.map(b => { const s = statusOf(b, ym); counts[s.before ? 'check' : s.key]++; return [b.id, s]; }));

  let html = sampleBanner() + familyNoteHtml(); // 샘플 안내가 먼저(12-27)
  html += `<div class="month-nav">
    ${ym > firstMonth() ? `<a class="btn ghost small-btn" href="#/month/${addMonths(ym, -1)}">◀ 이전</a>` : '<span class="spacer"></span>'}
    <strong>${monthLabel(ym)}</strong>
    ${isNow ? '<span class="spacer"></span>' : `<a class="btn ghost small-btn" href="#/month/${addMonths(ym, 1)}">다음 ▶</a>`}
  </div>`;
  // 아무것도 안 넣은 첫 화면엔 0 세 개 대신 무엇부터 할지(12-27 다시 보기)
  const empty = isNow && !activeBills().length;
  if (!empty && bills.length) html += `<div class="summary${counts.check ? ' four' : ''}">
    <span class="s-paid">✓ 나감 ${counts.paid}</span>
    <span class="s-wait">○ 아직 ${counts.wait}</span>
    ${counts.check ? `<span class="s-wait">○ 확인 ${counts.check}</span>` : ''}
    <span class="s-missed">! 안 나감 ${counts.missed}</span>
  </div>`;
  // 지난 달에 안 나간 것(말일 예정·수표가 다음 달로 넘어간 것)은 이번 달 화면에 한 줄로(지안 12-29 AI 결정 — 되돌리려면 이 줄 빼기)
  // 지난 달 화면과 같은 판정: 앱에 넣기 전 날짜·기다리는 중인 수표는 세지 않는다(모르는 것은 '안 나감'이라 하지 않음)
  const pm = addMonths(ym, -1);
  const prevMissed = isNow && pm >= firstMonth() ? billsIn(pm).filter(b => statusOf(b, pm).key === 'missed').length : 0;
  if (prevMissed) html += `<a class="btn ghost prev-missed" href="#/month/${pm}">! 지난 달 안 나감 ${prevMissed} — 눌러서 보기</a>`;
  if (counts.missed) html += '<p class="lead bad">빨간 항목을 눌러 이유를 보세요.</p>';
  else if (bills.length && counts.wait === 0 && counts.check === 0) html += '<p class="lead ok">이번 달 모두 나갔어요.</p>';
  if (isNow) html += relinkHtml() + todosHtml();
  // 은행 확인은 버튼 없이 화면을 열 때 저절로(대표 12-17: "9시에 가져오면 그냥 업데이트하면 되잖아")
  const autoNow = bankReady() && !db.sample && counts.paid < bills.length && !autoChecked.has(ym);
  if (autoNow) html += '<p id="bankmsg" class="hint" aria-live="polite">은행 거래를 맞춰 보는 중…</p>';
  else if (autoMsg[ym]) html += `<p id="bankmsg" class="hint" aria-live="polite">${esc(autoMsg[ym])}</p>`;
  if (bills.length) html += groupSwitchHtml();

  for (const g of groupBills(bills)) {
    html += catHead(g.title, g.key);
    for (const b of g.items) {
      const s = st.get(b.id);
      const sub = s.key === 'paid'
        ? `${dayLabel(s.payment.paidDate)} 나감${s.count ? ` (${s.count})` : ''}${s.payment.amount != null ? ` · ${money(s.payment.amount)}` : ''}${s.payment.txId ? ' · 은행 확인' : ''}`
        : s.detail;
      // 큰 글씨 = 무슨 돈(종류), 작은 글씨 = 회사 · (종류별로 볼 때) 어느 통장 · 상태. 왼쪽 색 띠 = 큰 묶음
      const where = db.groupBy === 'kind' ? ` · ${accountOf(b.accountId)?.name || '계좌 미지정'}` : '';
      html += `<a class="bill cat-${catOf(b)} ${s.key === 'missed' ? 'missed' : ''}" href="#/check/${b.id}/${ym}">
        <div class="who"><b>${esc(billName(b))}</b>${!b.vendor || billName(b).includes(b.vendor) ? '' : `<span class="co">${esc(b.vendor)}</span>`}<span>${esc(where.replace(/^ · /, ''))}${where ? ' · ' : ''}${esc(sub)}</span>${s.before ? `<span class="badge s-wait below">${s.label}</span>` : ''}</div>
        ${s.before ? '' : `<span class="badge s-${s.key}">${s.label}</span>`}</a>`;
    }
  }
  // 석 달마다·해마다 항목 중 이번 달 낼 차례가 아닌 것 — 언제 나갈지 미리 보이게(대표 12-02)
  const later = activeBills().filter(b => occasional(b) && !L.isDueMonth(b, ym) && (!b.since || b.since <= ym))
    .map(b => ({ b, next: L.nextDueMonth(b, ym) })).sort((x, y) => x.next.localeCompare(y.next));
  if (isNow && later.length) {
    html += '<h3>곧 나갈 가끔 돈</h3><p class="hint">석 달마다·해마다 나가는 돈이에요. 낼 달이 되면 위 목록에 나와요.</p>';
    for (const { b, next } of later) {
      html += `<a class="bill cat-${catOf(b)} later" href="#/bill/${b.id}">
        <div class="who"><b>${esc(billName(b))}</b>${b.vendor ? `<span class="co">${esc(b.vendor)}</span>` : ''}<span>${esc(cadenceText(b))}</span><span>${esc(METHODS[b.method] || '')}${b.amountMin !== '' && b.amountMin != null ? ` · ${esc(amountText(b))}` : ''}</span></div>
        <span class="badge s-later">다음: ${next.slice(0, 4) > ym.slice(0, 4) ? '내년 ' : ''}${shortMonth(next)}</span></a>`;
    }
  }
  if (empty) html += `<div class="card"><p class="lead">아직 넣은 공과금이 없어요.</p>
    <p>매달 나가는 돈(전기·수도·휴대폰 같은 것)을 하나씩 넣어 두면, 이 화면에서 나갔는지 한눈에 봐요.</p>
    <p class="hint">청구서나 은행 앱을 옆에 두면 쉬워요. 모르는 칸은 비워 둬도 돼요.</p></div>
    <a class="btn" href="#/bill/new">+ 첫 공과금 넣기</a>`;
  else {
    // 항목은 있는데 이번 달 낼 차례가 없을 때 '등록한 항목이 없어요'라고 하지 않는다(12-28 밤 점검)
    if (!bills.length) html += `<p class="muted">${isNow ? '이번 달에 나갈 항목은 없어요.' : '이 달에는 기록한 항목이 없어요.'}</p>`;
    html += '<a class="btn ghost" href="#/bill/new">+ 새 항목 등록</a>';
  }
  html += `<div class="scam"><b>잠깐!</b> "전기가 곧 끊긴다, 기프트카드로 지금 내라"는 전화는 <b>사기</b>예요.
    전화를 끊고 이 화면에서 "나감"인지 먼저 확인하세요. 진짜 회사는 기프트카드를 요구하지 않아요.</div>`;
  render(isNow ? '이번 달 한눈에' : monthLabel(ym), html, isNow ? 'home' : 'history');
  bindGroupSwitch(() => screenMonth(ym));
  bindRelink(() => screenMonth(ym));
  bindTodos(() => screenMonth(ym));

  if (autoNow) {
    autoChecked.add(ym);
    autoCheck(ym).then(marked => {
      autoMsg[ym] = marked.length ? `은행에서 찾아 "나감"으로 표시했어요: ${marked.join(', ')}` : '';
    }).catch(e => { autoMsg[ym] = `은행 거래를 가져오지 못했어요: ${e.message}`; })
      .then(() => { if (location.hash === '' || location.hash === '#/' || location.hash === `#/month/${ym}`) screenMonth(ym); });
  }
}

// 확인할 것: 아직 무엇인지 몰라 목록에 안 넣은 출금 등 — 가족이 알아보고 '알아봤어요'로 지운다(대표 12-02)
function todosHtml() {
  if (!db.todos?.length) return '';
  return `<div class="card todo"><b>확인할 것 ${db.todos.length}개</b><ul class="list-plain">
    ${db.todos.map((t, i) => `<li>${esc(t)} <button class="btn ghost small-btn" data-todo="${i}">알아봤어요</button></li>`).join('')}</ul></div>`;
}
function bindTodos(redraw) {
  view.querySelectorAll('[data-todo]').forEach(btn => btn.onclick = () => {
    db.todos.splice(Number(btn.dataset.todo), 1); save(); redraw();
  });
}

/* ---------- 화면 2: 확인 체크 ---------- */

function screenCheck(billId, ym) {
  const b = db.bills.find(x => x.id === billId);
  if (!b) return go('#/');
  const s = statusOf(b, ym);
  const p = s.payment;
  // 취소할 때 지울 '진짜' 기록 — 2주마다는 status 가 합친 사본을 주므로 그 달 마지막 기록을 찾는다(12-28 밤 점검)
  const recs = paymentsFor(b.id, ym).sort((x, y) => String(x.paidDate).localeCompare(String(y.paidDate)));
  const lastRec = recs[recs.length - 1];
  let html = `<p class="muted">${monthLabel(ym)} · ${esc(accountText(accountOf(b.accountId)))}</p>
    <h2>${esc(billName(b))} <span class="badge s-${s.key}">${s.label}</span></h2>
    <p>${b.vendor ? `${esc(b.vendor)} · ` : ''}${esc(L.kindGroup(b.kind).label)} · ${cadenceText(b)} · ${esc(amountText(b))} · ${METHODS[b.method] || ''}</p>`;

  // 등록하기 전 예정일 — 카드에서 본 "확인"이 여기서 무엇을 하라는 건지 알려 준다(12-25 다시 보기)
  if (s.before) {
    html += `<div class="card"><b>앱에 넣기 전 날짜라 나갔는지 한 번 봐 주세요</b>
      <p>은행 앱이나 명세서에서 이번 달 ${esc(whoName(b))} 출금이 있었는지 봐 주세요.</p>
      <ul><li>나갔으면 — 아래에서 나간 날을 고르고 "✓ 나갔어요"</li>
      <li>아직 안 나갔거나 모르겠으면 — 그냥 두셔도 돼요. 빨간 표시는 뜨지 않고, 다음 달부터는 저절로 챙겨요.</li></ul></div>`;
  }
  if (s.key === 'missed') {
    html += `<div class="card warn"><b>왜 안 나갔을까요? (가능한 이유)</b><ul>
      ${(REASONS[b.method] || REASONS.auto).map(r => `<li>${esc(r)}</li>`).join('')}</ul>
      <p class="small">먼저 은행 앱이나 명세서에서 출금이 있었는지 확인해 보세요. 그래도 없으면 회사 홈페이지나 청구서에 적힌 번호로 직접 확인하세요.</p></div>`;
  }

  if (p) {
    html += `<div class="card"><b>${dayLabel(p.paidDate)}에 나갔어요</b>
      ${p.amount != null ? `<p>금액: ${money(p.amount)}</p>` : ''}
      ${outOfRange(b, p.amount) ? '<p style="color:var(--bad)">평소 금액과 많이 달라요. 청구서를 한 번 확인해 보세요.</p>' : ''}
      ${p.note ? `<p>메모: ${esc(p.note)}</p>` : ''}</div>
      <button class="btn danger" id="undo">"나감" 취소하기</button>`;
  } else {
    if (lastRec) html += `<div class="card"><b>${Number(ym.slice(5))}월 나간 기록: ${recs.map(r => dayLabel(r.paidDate)).join(', ')}</b></div>
      <button class="btn ghost" id="undo">마지막 기록(${dayLabel(lastRec.paidDate)}) 취소하기</button>`;
    // 날짜를 미리 넣지 않는다 — 그냥 누르면 안 나간 것도 '나감'이 되므로(서연 12-24). 날짜는 "12월 5일" 모양으로
    // 지난 달 항목은 다음 달 초에 늦게 나가기도 한다(말일 예정·수표) → 그 달 1일부터 오늘까지(달 끝 뒤 40일까지)(12-28 밤 점검)
    const end = ym === thisMonth() ? today() : [today(), addDays(`${ym}-${String(daysInMonth(ym)).padStart(2, '0')}`, 40)].sort()[0];
    const dates = []; for (let d = end; d >= `${ym}-01`; d = addDays(d, -1)) dates.push(d);
    const dayOpts = dates.map(d => `<option value="${d}">${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일</option>`).join('');
    html += `<form id="f">
      <label for="d">언제 나갔나요?</label>
      <select id="d" required><option value="">날짜를 골라 주세요</option>${dayOpts}</select>
      <label for="a">얼마 나갔나요? (달러)</label>
      <input id="a" type="number" inputmode="decimal" step="0.01" min="0" placeholder="모르면 비워 두세요">
      ${b.amountMin !== '' && b.amountMin != null ? `<button type="button" class="btn ghost small-btn fill-amt" id="fillA">평소처럼 ${esc(money(b.amountMin))} 적기</button>` : ''}
      <label for="n">메모 (선택)</label>
      <input id="n" type="text" placeholder="예: 은행 앱에서 확인">
      <button class="btn" type="submit">✓ 나갔어요</button></form>`;
    if (b.method === 'card') html += '<p class="hint">카드로 나가는 돈은 은행 통장엔 "카드값"으로 한꺼번에 찍혀요. 카드 명세서나 카드 앱에서 이 회사 금액을 찾아 위에 적어 주세요.</p>';
    if (bankReady() && b.method !== 'card') html += `<h3>${b.method === 'check' ? '이 수표 맞나요?' : '은행 거래 중에 있나요?'}</h3><div id="cands" class="hint">은행 거래를 불러오는 중…</div>`;
  }
  html += `<a class="btn ghost" href="#/bill/${b.id}">항목 고치기</a>
    <a class="btn ghost" href="${ym === thisMonth() ? '#/' : `#/month/${ym}`}">← 돌아가기</a>`;
  render('확인하기', html, ym === thisMonth() ? 'home' : 'history');

  const f = document.getElementById('f');
  // 보통 금액은 미리 넣지 않는다 — 실제로 $311 이 나가도 $120 으로 남으면 '평소와 달라요'를 앱이 가린다(태오 12-25)
  const fillA = document.getElementById('fillA');
  if (fillA) fillA.onclick = () => { document.getElementById('a').value = b.amountMin; document.getElementById('a').focus(); };
  if (f) f.onsubmit = e => {
    e.preventDefault();
    const amt = document.getElementById('a').value;
    db.payments.push({ billId: b.id, month: ym, paidDate: document.getElementById('d').value,
      amount: amt === '' ? null : Number(amt), note: document.getElementById('n').value.trim() });
    save();
    go(ym === thisMonth() ? '#/' : `#/month/${ym}`);
  };
  const cands = document.getElementById('cands');
  if (cands) monthTransactions(ym).then(txs => {
    const used = new Set(db.payments.map(x => x.txId).filter(Boolean));
    // 수표: 은행엔 'Check #번호'로만 찍혀 이름으로 못 찾는다 → 예정일 앞뒤의 금액 비슷한 수표 출금만 보여 주고 사람이 고른다
    const isChk = b.method === 'check';
    const pool = isChk ? L.checkCandidates(b, ym, txs, { graceDays: db.graceDays, last4: accountOf(b.accountId)?.last4 || '' }) : candidates(b, ym, txs);
    const list = pool.filter(t => !used.has(t.id))
      .sort((x, y) => Number(nameMatches(b, y)) - Number(nameMatches(b, x)) || x.date.localeCompare(y.date));
    if (!list.length) { cands.textContent = isChk ? '예정일 앞뒤로 은행에서 빠져나간 수표가 없어요. 받는 곳이 아직 은행에 안 넣었을 수 있어요.' : '예정일 앞뒤로 은행에서 나간 돈이 없어요.'; return; }
    cands.className = '';
    cands.innerHTML = list.map(t => `<button class="bill" data-tx="${esc(t.id)}">
      <div class="who"><b>${esc(t.name)}</b><span>${dayLabel(t.date)} · $${t.amount.toFixed(2)}${t.mask ? ` · 끝 ${esc(t.mask)}` : ''}${t.pending ? ' · 처리 중' : ''}</span></div>
      ${isChk ? '<span class="badge s-later">수표</span>' : nameMatches(b, t) ? '<span class="badge s-paid">이름 비슷</span>' : ''}</button>`).join('')
      + `<p class="hint">${isChk ? '보내신 수표 번호·금액이 맞으면 눌러 주세요. 한 번 더 물어본 뒤 "나감" 처리돼요.' : '맞는 거래를 누르면 한 번 더 물어본 뒤 "나감" 처리돼요.'}</p>`;
    // 누르면 바로 확정하지 않고 한 번 묻는다(대표 12-17: 보려고 눌렀는데 나감 처리됨)
    cands.querySelectorAll('[data-tx]').forEach(btn => btn.onclick = () => {
      const t = list.find(x => x.id === btn.dataset.tx);
      const no = (t.name.match(/#\s*(\d+)/) || [])[1];
      cands.innerHTML = `<div class="card"><p class="big-q">${isChk && no ? `수표 <b>#${esc(no)}</b>` : `<b>${esc(t.name)}</b>`}<br>${dayLabel(t.date)} · <b>$${t.amount.toFixed(2)}</b></p>
        <p>이 ${isChk ? '수표' : '거래'}로 "나감" 처리할까요?</p>
        ${isChk ? `<p class="hint">확실하지 않으면 은행 앱에서 이 수표${no ? `(#${esc(no)})` : ''}를 눌러 사진을 보세요. 받는 곳 이름이 보여요. 수표책 기록의 번호와 맞춰 봐도 돼요.</p>` : ''}
        <button class="btn" id="yes">네, 맞아요</button><button class="btn ghost" id="no">아니요, 다시 볼래요</button></div>`;
      document.getElementById('yes').onclick = () => {
        db.payments.push({ billId: b.id, month: ym, paidDate: t.date, amount: t.amount, txId: t.id, note: `은행 거래: ${t.name}` });
        save(); go(ym === thisMonth() ? '#/' : `#/month/${ym}`);
      };
      document.getElementById('no').onclick = () => screenCheck(billId, ym);
    });
  }).catch(e => { cands.textContent = `은행 거래를 불러오지 못했어요: ${e.message}`; });

  const undo = document.getElementById('undo');
  if (undo) undo.onclick = () => {
    if (!confirm('"나감" 표시를 취소할까요?')) return;
    db.payments = db.payments.filter(x => x !== lastRec);
    save(); screenCheck(billId, ym);
  };
}

/* ---------- 화면 3: 항목 등록/수정 ---------- */

// 2주마다의 '최근에 나간 날': 오늘을 미리 넣지 않고(그냥 저장하면 날짜가 틀어짐), 최근 5주를 "12월 10일"로 고른다
function anchorOpts(cur) {
  const days = Array.from({ length: 35 }, (_, i) => addDays(today(), -i));
  if (cur && !days.includes(cur)) days.push(cur);
  const label = d => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일`;
  return (cur ? '' : '<option value="" selected>날짜를 골라 주세요</option>')
    + days.map(d => `<option value="${d}" ${d === cur ? 'selected' : ''}>${label(d)}</option>`).join('');
}

function screenBill(id) {
  const isNew = id === 'new';
  const b = isNew ? { vendor: '', kind: '전기', accountId: homeAccounts()[0]?.id || '', home: db.home, dueDay: 1, amountMin: '', amountMax: '', method: 'auto' }
                  : db.bills.find(x => x.id === id);
  if (!b) return go('#/');
  if (!homeAccounts().length) {
    render('항목 등록', `<p>${esc(homeName())}에 계좌가 아직 없어요. 돈이 나가는 통장이나 카드를 먼저 하나 적어 주세요. 적으면 바로 항목 등록으로 넘어가요.</p>
      <p class="hint">계좌번호 전체는 넣지 마세요. 은행과 끝 4자리는 안 적어도 돼요.</p>
      <form id="fa"><label for="an">어디서 나가나요? (통장이나 카드)</label><input id="an" required placeholder="예: 생활비 통장, Chase 카드">
      <label for="ab">은행 <span class="muted small">(안 적어도 돼요)</span></label><input id="ab" placeholder="예: Chase">
      <label for="a4">끝 4자리 <span class="muted small">(안 적어도 돼요)</span></label><input id="a4" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="1234">
      <button class="btn" type="submit">계좌 저장하고 항목 등록</button></form>
      <a class="btn ghost" href="#/">← 돌아가기</a>`, 'home');
    document.getElementById('fa').onsubmit = e => {
      e.preventDefault();
      const v = x => document.getElementById(x).value.trim();
      db.accounts.push({ id: uid(), home: db.home, name: v('an'), bank: v('ab'), last4: v('a4') });
      save(); screenBill(id);
    };
    return;
  }
  const cad = b.every ? 'w2' : b.months?.length === 4 ? 'q' : b.months?.length === 1 ? 'y' : 'm';
  const opt = (v, t, cur) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(t)}</option>`;
  // 새 항목은 앱이 대신 고르지 않는다 — 그냥 지나치면 수도가 전기로, 직접 내는 것이 자동이체로 남는다(태오 12-25)
  const pick = isNew ? '<option value="" selected>골라 주세요</option>' : '';
  const accts = homeAccounts();
  const html = `<form id="f">
    <label for="k">무엇을 내나요?</label>
    <select id="k" required>${pick}${KINDS.map(k => opt(k, k, isNew ? '' : b.kind)).join('')}</select>
    <label for="v">회사 이름 (영어 그대로)</label>
    <input id="v" value="${esc(b.vendor)}" placeholder="${esc(vendorExample(isNew ? '' : b.kind))}" autocomplete="off">
    <p class="hint">모르면 비워 두세요. 나중에 적어도 돼요.</p>
    ${accts.length > 1 || !isNew ? `<label for="ac">어느 계좌에서 나가나요?</label>
    <select id="ac" required>${isNew ? pick : ''}${accts.map(a => opt(a.id, accountText(a), isNew ? '' : b.accountId)).join('')}</select>`
    : `<input type="hidden" id="ac" value="${esc(accts[0].id)}"><p class="muted small">${esc(accountText(accts[0]))}에서 나가는 걸로 넣어요.</p>`}
    <label for="cad">얼마마다 나가나요?</label>
    <select id="cad">${Object.entries(CADENCE_OPTS).map(([k, t]) => opt(k, t, cad)).join('')}</select>
    <div id="w-mo"><label for="mo">${cad === 'q' ? '처음 나가는 달 (석 달마다 되풀이)' : '몇 월에 나가나요?'}</label>
    <select id="mo">${isNew ? '<option value="" selected>골라 주세요</option>' : ''}${Array.from({ length: 12 }, (_, i) => opt(i + 1, `${i + 1}월`, isNew ? '' : b.months?.[0] || 1)).join('')}</select></div>
    <div id="w-an"><label for="an2">최근에 나간 날 (여기서 2주씩 셉니다)</label>
    <select id="an2">${anchorOpts(b.anchor)}</select></div>
    <div id="w-dd"><label for="dd">며칠에 나가나요?</label>
    <select id="dd" required>${isNew ? '<option value="" selected>날짜를 골라 주세요</option>' : ''}${Array.from({ length: 31 }, (_, i) => opt(i + 1, `${i + 1}일`, isNew ? '' : b.dueDay)).join('')}</select></div>
    <label for="lo">보통 얼마쯤 나가나요? ($)</label>
    <input id="lo" type="number" step="0.01" min="0" inputmode="decimal" value="${esc(b.amountMin)}" placeholder="모르면 비워 두세요">
    <label for="m">어떻게 내나요?</label>
    <select id="m" required>${pick}${Object.entries(METHODS).map(([k, t]) => opt(k, t, isNew ? '' : b.method)).join('')}</select>
    <details class="more" ${b.amountMax || b.label || b.bankMatch ? 'open' : ''}><summary>더 적기 (안 적어도 돼요)</summary>
      <label for="hi">달마다 금액이 다르면 — 많을 때 ($)</label>
      <input id="hi" type="number" step="0.01" min="0" inputmode="decimal" value="${esc(b.amountMax)}">
      <label for="lb">화면에 보일 이름</label>
      <input id="lb" value="${esc(b.label || '')}" placeholder="비우면 종류 이름 (예: 엄마 휴대폰)" autocomplete="off">
      <label for="bm">은행 거래에 보이는 이름</label>
      <input id="bm" value="${esc(b.bankMatch || '')}" placeholder="예: GA POWER" autocomplete="off">
      <p class="hint">은행 내역에 회사 이름이 다르게 찍히면 적어 주세요. 비우면 회사 이름으로 찾아요.</p>
    </details>
    <button class="btn" type="submit">저장</button>
  </form>
  ${isNew ? '' : '<button class="btn danger" id="del">이 항목 그만 보기</button>'}
  <a class="btn ghost" href="#/">← 돌아가기</a>`;
  render(isNew ? '새 항목 등록' : '항목 고치기', html, 'home');
  const showCad = () => {
    const c = document.getElementById('cad').value;
    document.getElementById('w-mo').hidden = !(c === 'q' || c === 'y');
    document.getElementById('w-an').hidden = c !== 'w2';
    document.getElementById('w-dd').hidden = c === 'w2';
    document.getElementById('dd').required = c !== 'w2';
    document.getElementById('an2').required = c === 'w2';
    document.getElementById('mo').required = c === 'q' || c === 'y';
    document.querySelector('label[for="mo"]').textContent = c === 'q' ? '처음 나가는 달 (석 달마다 되풀이)' : '몇 월에 나가나요?';
  };
  document.getElementById('cad').onchange = showCad; showCad();
  document.getElementById('k').addEventListener('change', e => { document.getElementById('v').placeholder = vendorExample(e.target.value); });

  document.getElementById('f').onsubmit = e => {
    e.preventDefault();
    const val = x => document.getElementById(x).value;
    const lo = val('lo'), hi = val('hi');
    Object.assign(b, { vendor: val('v').trim(), kind: val('k'), accountId: val('ac'), dueDay: Number(val('dd')),
      amountMin: lo === '' ? '' : Number(lo), amountMax: hi === '' ? '' : Number(hi), method: val('m'), bankMatch: val('bm').trim(), label: val('lb').trim() });
    const c = val('cad'), mo = Number(val('mo'));
    delete b.every; delete b.anchor; delete b.months;
    if (c === 'w2') { b.every = 14; b.anchor = val('an2') || today(); b.dueDay = Number(b.anchor.slice(8)); }
    if (c === 'q') b.months = [0, 3, 6, 9].map(n => ((mo - 1 + n) % 12) + 1).sort((x, y) => x - y);
    if (c === 'y') b.months = [mo];
    if (!isNew) { save(); go('#/'); return; }
    b.id = uid(); b.active = true; b.since = thisMonth(); b.addedOn = today(); db.bills.push(b);
    save(); screenAdded(b);
  };
  const del = document.getElementById('del');
  // 지난 기록을 남기려고 지우지 않고 숨긴다
  if (del) del.onclick = () => { if (confirm(`${whoName(b)} 항목을 목록에서 뺄까요? 지난 기록은 남아요.`)) { b.active = false; save(); go('#/'); } };
}

// 회사 이름 칸 예시는 고른 종류에 맞춘다 — 보험을 넣는데 "Georgia Power"가 보이면 헷갈린다(12-26 다시 보기)
const VENDOR_EX = { 전기: 'Georgia Power', 수도: 'Gwinnett County Water', 가스: 'Atlanta Gas Light', 인터넷: 'Xfinity', 휴대폰: 'T-Mobile',
  보험: 'State Farm', 모기지: 'Chase Home Lending', 자동차: 'Toyota Financial', 카드값: 'Chase Card' };
const vendorExample = k => VENDOR_EX[k] ? `예: ${VENDOR_EX[k]} (청구서에 적힌 이름)` : '청구서에 적힌 회사 이름';

// 새 항목을 넣은 뒤: 들어갔는지와 다음에 할 일을 보여 준다(태오 12-25)
function screenAdded(b) {
  const when = b.every ? `${cadenceText(b)} · ${dayLabel(b.anchor)}부터` : cadenceText(b);
  const n = billName(b), last = n.charCodeAt(n.length - 1);
  const obj = last >= 0xac00 && last <= 0xd7a3 ? ((last - 0xac00) % 28 ? '을' : '를') : '을(를)'; // 받침 있으면 '을'
  render('넣었어요', `<div class="card"><b>✓ ${esc(n)}${obj} 넣었어요</b>
    <p>${esc(when)}${b.vendor ? ` · ${esc(b.vendor)}` : ''} · ${esc(METHODS[b.method] || '')}</p>
    <p class="muted">${esc(accountText(accountOf(b.accountId)))}에서 나가요</p>
    ${b.vendor ? '' : '<p class="hint">회사 이름은 나중에 "항목 고치기"에서 적어도 돼요.</p>'}</div>
    <button type="button" class="btn" id="more">+ 하나 더 넣기</button>
    <a class="btn ghost" href="#/">이번 달 보기</a>`, 'home');
  // 주소가 아직 #/bill/new 라 같은 주소 링크는 아무 일도 안 한다 → 직접 새 양식을 그린다
  document.getElementById('more').onclick = () => screenBill('new');
}

/* ---------- 화면 4: 지난 기록 ---------- */

// 아버님 피드백(11-18): 항목마다 달별 금액을 나란히, 한 달 합계도. 지난달과 많이 다르면 눈에 띄게만(판정은 사람이).
// 한 달에 여러 번 나가는 항목(2주마다)은 그 달 합계
const paidAmount = (b, ym) => { const ps = paymentsFor(b.id, ym).filter(p => p.amount != null); return ps.length ? ps.reduce((s, p) => s + Number(p.amount), 0) : null; };

function amountCell(b, ym) {
  if (b.since && b.since > ym) return '<td class="none">—</td>';
  if (b.active === false && !paymentFor(b.id, ym)) return '<td class="none">—</td>'; // 목록에서 뺀 항목은 기록만
  if (!L.isDueMonth(b, ym) && !paymentFor(b.id, ym)) return '<td class="none" title="낼 차례 아님">—</td>';
  const s = statusOf(b, ym);
  const link = inner => `<a href="#/check/${b.id}/${ym}">${inner}</a>`;
  if (s.before) return `<td class="wait">${link('확인')}</td>`; // 앱에 넣기 전 날짜 — 나갔는지 모름(태오·지안 12-26)
  if (s.key === 'wait') return `<td class="wait">${link('아직')}</td>`;
  if (s.key === 'missed') return `<td class="missed">${link('! 안 나감')}</td>`;
  const cur = paidAmount(b, ym);
  if (cur == null) return `<td>${link('✓')}</td>`;
  // 2주마다 항목은 달마다 나가는 횟수(2~3번)가 달라 합계가 출렁이므로 횟수가 같을 때만 비교한다
  const prev = addMonths(ym, -1);
  const sameCount = !b.every || paymentsFor(b.id, prev).length === paymentsFor(b.id, ym).length;
  const c = sameCount ? L.change(paidAmount(b, prev), cur) : null;
  if (!c || !c.flag) return `<td>${link(`${Math.round(cur)}`)}</td>`;
  const up = c.diff > 0;
  return `<td class="flag">${link(`${Math.round(cur)}<small>${up ? '▲' : '▼'}${Math.round(Math.abs(c.pct) * 100)}%</small>`)}</td>`;
}

function amountTableHtml(months) {
  // 목록에서 뺀 항목도 이 기간에 나간 기록이 있으면 보인다(예: 카드로 바꿔 더는 안 나가는 집값)
  const bills = db.bills.filter(b => (b.active !== false && (!b.since || b.since <= months[months.length - 1]))
    || (b.active === false && months.some(m => paymentFor(b.id, m))));
  const head = `<tr><th scope="col">항목 <small class="unit">(단위 $)</small></th>${months.map(m => `<th scope="col">${shortMonth(m)}</th>`).join('')}</tr>`;
  let body = '';
  for (const g of groupBills(bills)) {
    body += `<tr class="grp"><th colspan="${months.length + 1}" scope="rowgroup"${g.key ? ` class="cat-head cat-${g.key}"` : ''}>${g.key ? '<i aria-hidden="true"></i>' : ''}${esc(g.title)}</th></tr>`;
    for (const b of g.items) body += `<tr><th scope="row" class="cat-row cat-${catOf(b)}">${esc(billName(b))}<small>${esc(b.vendor)}</small></th>${months.map(m => amountCell(b, m)).join('')}</tr>`;
  }
  // 아직 아무것도 안 나간 이번 달은 $0 대신 '아직', 빠진 항목이 있는 달은 그 수를 같이(서연 12-02)
  const totalCell = m => {
    const t = bills.reduce((sum, b) => sum + (paidAmount(b, m) || 0), 0);
    const sts = billsIn(m).map(b => statusOf(b, m));
    const missed = sts.filter(x => x.key === 'missed').length, chk = sts.filter(x => x.before).length;
    // 모르는 칸이 있으면 0 이라고 하지 않는다: 이번 달은 '아직', 확인할 것만 있으면 '확인', 금액이 하나도 없으면 '—'(지안 12-26)
    const notes = `${missed ? `<small>${missed}개 빠짐</small>` : ''}${chk ? `<small class="chk">${chk}개 확인</small>` : ''}`;
    if (!t) return m === thisMonth() ? `<td class="wait">아직${notes}</td>` : `<td class="${chk ? 'wait' : 'none'}">—${notes}</td>`;
    return `<td>${Math.round(t).toLocaleString('en-US')}${notes}</td>`;
  };
  const foot = `<tr class="total"><th scope="row">합계</th>${months.map(totalCell).join('')}</tr>`;
  return `<div class="table-wrap"><table class="amounts"><caption class="sr-only">달별 나간 금액</caption>
    <thead>${head}</thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table></div>`;
}

// 앞으로 1년 막대(대표 12-17 "너무 좋아" → 서연 판정 reviews/silver-in-america/2026-12-17-1년보기-막대.md, 지안 12-17)
// 기본: 가끔 나가는 큰돈만 세로 막대 + 막대 위에 이름, 매달 나가는 돈은 그림 밖 한 줄.
// '전부 보기': x축 달 · y축 돈 · 항목별로 쌓는 세로 막대(대표 제안). 고른 모양은 기억한다.
let yearDetail = []; // 전부 보기: 달마다 묶음별 금액(막대를 누르면 보여 줌)
function yearBarsHtml() {
  const now = thisMonth();
  // 계산은 logic.js yearPlan(폰 페이지와 같은 숫자)
  const plan = L.yearPlan(activeBills(), db.payments, now);
  const rows = plan.rows;
  const noAmt = new Set(plan.noAmt.map(billName));
  const whole = n => `$${Math.round(n).toLocaleString('en-US')}`;
  // 12달이 폰 폭에 다 들어가게(대표 12-17 '스크롤 없이'): 달은 숫자만, 해가 바뀌는 1월에만 해를 위에 작게
  const mLabel = ym => `<small>${ym.endsWith('-01') && ym !== now ? ym.slice(0, 4) : '&nbsp;'}</small>${Number(ym.slice(5))}`;
  const short = n => n >= 1000 ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `$${Math.round(n)}`;
  // 막대 위 이름은 첫 낱말만(단어 중간에서 안 끊기게), 세로로 써서 좁은 칸에 들어가게
  const nm = b => esc(billName(b).split(/\s+/)[0]);
  const all = db.yearView === 'all';
  const seg = (k, t) => `<button type="button" data-yview="${k}" aria-pressed="${(db.yearView === 'all') === (k === 'all')}">${t}</button>`;
  // 금액이 하나도 없으면 두 모양이 똑같으니 고르는 단추를 안 보인다(12-27 다시 보기)
  let h = '<h2>앞으로 1년</h2>' + (rows.some(r => r.parts.length) ? `<div class="seg" role="group" aria-label="1년 보기 모양">${seg('big', '큰돈만')}${seg('all', '전부 보기')}</div>` : '');
  const H = 200; // 막대 최대 높이(px)
  // 금액을 하나도 안 적었으면 $0 이라고 하지 않는다. 일부만 적었으면 적은 것만 더했다고 밝힌다(태오 12-26)
  const anyAmt = rows.some(r => r.parts.length);
  const avgLead = (avg, full) => !anyAmt ? '<p class="lead">보통 금액을 적으면 한 달에 얼마인지 보여 드려요.</p>'
    : noAmt.size ? `<p class="lead">적어 둔 것만 더해 매달 약 <b>${whole(avg)}</b></p>` : `<p class="lead">${full}</p>`;

  if (!all) {
    const avg = rows.reduce((t, r) => t + r.usual, 0) / rows.length;
    h += avgLead(avg, `매달 약 <b>${whole(avg)}</b> 나가요 <span class="muted small">(매달 나가는 항목 합계)</span>`);
    const max = Math.max(1, ...rows.map(r => r.bigSum));
    if (!rows.some(r => r.bigSum)) h += anyAmt ? '<p class="muted">앞으로 1년 동안 가끔 나가는 큰돈이 없어요.</p>' : '';
    else {
      h += '<p class="hint">그 밖에 가끔 나가는 큰돈이 나가는 달이에요.</p><div class="ychart"><div class="ycols">';
      for (const r of rows) {
        h += `<div class="ycol"><div class="ybar-area" style="height:${H + 130}px">`;
        if (r.bigSum) h += `<span class="ylab"><span class="yname">${r.big.map(x => nm(x.b)).join(' · ')}</span><b>${short(r.bigSum)}</b></span><i class="yb big" style="height:${Math.max(4, Math.round(r.bigSum / max * H))}px"></i>`;
        h += `</div><span class="ym">${mLabel(r.ym)}</span></div>`;
      }
      h += '</div></div>';
    }
  } else {
    // 묶음 넷만, 아래부터 쌓는 순서(대표 12-17 "색 바꾸고 디자인 다시" — 항목별 얇은 조각 대신 묶음 덩어리).
    // 색은 dataviz 검사(validate_palette) 통과한 한 벌: 파랑·청록·보라 + 가끔 큰돈만 주황.
    const GROUPS = L.YEAR_GROUPS;
    const sums = rows.map(r => GROUPS.map(g => r.groups[g.key]));
    const tots = sums.map(a => a.reduce((t, v) => t + v, 0));
    const max = Math.max(1, ...tots);
    const top = tots.indexOf(Math.max(...tots));
    const avg = plan.avg;
    const used = GROUPS.filter((_, gi) => sums.some(a => a[gi] > 0));
    h += avgLead(avg, `매달 약 <b>${whole(avg)}</b> · 가장 많은 달 <b>${Number(rows[top].ym.slice(5))}월</b> ${whole(tots[top])}`);
    h += '<p class="ylegend">' + used.map(g => `<span class="yg-${g.key}"><i></i>${esc(g.label)}</span>`).join('') + '</p>';
    const sumWord = noAmt.size ? '적어 둔 것만 더해' : '합계';
    if (anyAmt) {
    h += '<div class="ychart"><div class="ycols">';
    rows.forEach((r, i) => {
      const segs = GROUPS.map((g, gi) => ({ g, v: sums[i][gi] })).filter(x => x.v > 0);
      const tip = segs.map(x => `${x.g.label} ${whole(x.v)}`).join(', ');
      h += `<button type="button" class="ycol" data-ym="${i}" aria-label="${Number(r.ym.slice(5))}월 ${sumWord} ${whole(tots[i])}: ${esc(tip)}"><span class="ybar-area" style="height:${H}px"><span class="ystack">`;
      segs.forEach(x => { h += `<i class="yb yg-${x.g.key}" style="height:${Math.max(3, Math.round(x.v / max * H))}px"></i>`; });
      h += `</span></span><span class="ym">${mLabel(r.ym)}</span></button>`;
    });
    h += '</div></div><div id="ydetail" class="ydetail" aria-live="polite">막대를 누르면 그 달 금액이 묶음별로 보여요.</div>';
    yearDetail = rows.map((r, i) => `<b>${monthLabel(r.ym)}</b> ${sumWord} ${whole(tots[i])}<br>`
      + GROUPS.map((g, gi) => sums[i][gi] > 0 ? `<span class="yg-${g.key}"><i></i>${esc(g.label)} ${whole(sums[i][gi])}</span>` : '').join(' ')
      + (r.big.length ? `<br><span class="muted">큰돈: ${esc(r.big.map(x => billName(x.b)).join(', '))}</span>` : ''));
    } else yearDetail = [];
  }
  if (anyAmt) h += '<p class="hint">막대 아래 숫자는 달이에요. 최근 세 번 나간 금액의 가운데 값으로 셈한 예상이에요(기록이 없으면 적어 둔 금액).</p>';
  if (noAmt.size) h += `<p class="hint">금액을 안 적어서 막대에 안 넣은 항목: ${esc([...noAmt].join(', '))}</p>`;
  return h;
}

function screenHistory() {
  const now = thisMonth();
  // 이번 달까지 최근 여섯 달을 나란히 (대표 12-02). 폰에서는 옆으로 밀어 보고, 항목 이름 칸은 고정.
  // 기본 여섯 달, '1년 보기'를 누르면 열두 달(서연 12-02: 줌 아웃 동작 대신 버튼). 고른 것은 기억한다.
  const span = db.historySpan === 12 ? 12 : 6;
  const months = Array.from({ length: span }, (_, i) => addMonths(now, i - span + 1)).filter(m => m >= firstMonth());
  const list = [];
  for (let ym = addMonths(now, -1); ym >= firstMonth(); ym = addMonths(ym, -1)) list.push(ym);

  let html = activeBills().length ? yearBarsHtml() : '';
  if (db.bills.some(b => inHome(b) && (b.active !== false || db.payments.some(p => p.billId === b.id))) && months.length > 1) {
    const sp = (n, t) => `<button type="button" data-span="${n}" aria-pressed="${span === n}">${t}</button>`;
    html += groupSwitchHtml() + '<h2>달별 금액</h2>'
      + `<div class="seg" role="group" aria-label="기간">${sp(6, '6개월 보기')}${sp(12, '1년 보기')}</div>`;
    // 옆으로 밀지 않게, 칸마다 $ 는 빼고 머리에 한 번(대표 12-17 "빈틈없이, 두 페이지 안에"): 표 하나에 여섯 달까지, 1년은 여섯 달씩 위아래 두 표
    if (months.length <= 6) html += amountTableHtml(months);
    else {
      const a = months.slice(0, months.length - 6), b = months.slice(-6);
      const cap = ms => `<h3 class="half">${shortMonth(ms[0])}${ms.length > 1 ? ` ~ ${shortMonth(ms[ms.length - 1])}` : ''}</h3>`;
      html += cap(a) + amountTableHtml(a) + cap(b) + amountTableHtml(b);
    }
    html += `<p class="hint">지난달보다 ${Math.round(L.CHANGE_PCT * 100)}% 넘게, $${L.CHANGE_USD} 넘게 달라진 금액은 노란 칸이에요.
      잘못 나간 건 아닌지 청구서와 맞춰 보세요. 회색 "—"는 낼 차례가 아닌 달이에요. ${shortMonth(now)} 합계는 아직 안 나간 항목을 빼고 셌어요. "확인"은 앱에 넣기 전 날짜라 나갔는지 모르는 칸이에요.</p>`;
  }
  html += '<h2>달마다 자세히</h2>';
  html += list.length ? '<p class="muted">달을 누르면 그 달 기록을 볼 수 있어요.</p>'
                      : '<p class="muted">아직 지난 기록이 없어요. 다음 달부터 여기에 쌓여요.</p>';
  for (const ym of list) {
    const c = { paid: 0, missed: 0, check: 0, wait: 0 };
    billsIn(ym).forEach(b => { const s = statusOf(b, ym); c[s.before ? 'check' : s.key]++; });
    // 확인할 것이나 아직 기다리는 것이 남은 달은 '모두 나감'이라고 하지 않는다(지안 12-26, 12-28 밤 점검: 말일 예정은 다음 달 초까지 '아직')
    const badge = c.missed ? '<span class="badge s-missed">! 확인 필요</span>' : c.check ? `<span class="badge s-wait">○ 확인 ${c.check}</span>`
      : c.wait ? `<span class="badge s-wait">○ 아직 ${c.wait}</span>` : '<span class="badge s-paid">✓ 모두 나감</span>';
    html += `<a class="bill ${c.missed ? 'missed' : ''}" href="#/month/${ym}">
      <div class="who"><b>${monthLabel(ym)}</b><span>나감 ${c.paid} · 안 나감 ${c.missed}${c.wait ? ` · 아직 ${c.wait}` : ''}${c.check ? ` · 확인 ${c.check}` : ''}</span></div>
      ${badge}</a>`;
  }
  render('지난 기록', html, 'history');
  bindGroupSwitch(screenHistory);
  const showMonth = btn => { view.querySelectorAll('.ycol[data-ym]').forEach(x => x.classList.toggle('on', x === btn)); const d = document.getElementById('ydetail'); if (d) d.innerHTML = yearDetail[Number(btn.dataset.ym)] || ''; };
  view.querySelectorAll('.ycol[data-ym]').forEach(btn => { btn.onclick = () => showMonth(btn); btn.onmouseenter = () => showMonth(btn); btn.onfocus = () => showMonth(btn); });
  view.querySelectorAll('[data-yview]').forEach(btn => btn.onclick = () => { db.yearView = btn.dataset.yview; save(); screenHistory(); });
  view.querySelectorAll('[data-span]').forEach(btn => btn.onclick = () => { db.historySpan = Number(btn.dataset.span); save(); screenHistory(); });
}

/* ---------- 설정: 계좌 · 가족 한마디 · 백업 ---------- */

function screenSettings() {
  let html = sampleBanner();
  html += `<h2>계좌 — ${esc(homeName())}</h2>` + '<p class="hint">계좌번호 전체는 넣지 마세요. 은행과 끝 4자리는 안 적어도 돼요.</p><ul class="list-plain">';
  for (const a of homeAccounts()) {
    const n = activeBills().filter(b => b.accountId === a.id).length;
    html += `<li><b>${esc(accountText(a))}</b> ${a.bank ? `· ${esc(a.bank)}` : ''}<br><span class="muted small">항목 ${n}개</span>
      ${n === 0 ? ` <button class="btn danger small-btn" data-del="${a.id}">지우기</button>` : ''}</li>`;
  }
  html += `</ul><form id="fa">
    <label for="an">어디서 나가나요? (통장이나 카드)</label><input id="an" required placeholder="예: 생활비 통장, Chase 카드">
    <label for="ab">은행 <span class="muted small">(안 적어도 돼요)</span></label><input id="ab" placeholder="예: Chase">
    <label for="a4">끝 4자리 <span class="muted small">(안 적어도 돼요)</span></label><input id="a4" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="1234">
    <button class="btn ghost" type="submit">+ 계좌 추가</button></form>

    ${bankSettingsHtml()}

    <h2>집 이름</h2><p class="hint">맨 위에서 고르는 이름이에요. 둘째 집(예: 부모님 댁)을 챙기려면 이 화면 맨 위에서 그 집을 고르고 계좌·항목을 넣으세요. 그러면 다른 화면에도 집 고르기가 보여요.</p>
    <form id="fh">${db.homes.map((h, i) => `<label for="hn${i}">${i + 1}번째 집</label><input id="hn${i}" required value="${esc(h.name)}">`).join('')}
    <button class="btn ghost" type="submit">집 이름 저장</button></form>

    <h2>가족 한마디</h2><p class="hint">첫 화면 맨 위에 보여요. 자녀가 직접 써 주세요.</p>
    <form id="fn"><label for="nt">한마디</label>
    <textarea id="nt" rows="2" placeholder="예: 엄마, 빨간 표시 뜨면 저한테 전화 주세요">${esc(db.familyNote)}</textarea>
    <label for="nm">쓴 사람</label><input id="nm" value="${esc(db.familyName)}" placeholder="예: 지원">
    <button class="btn ghost" type="submit">한마디 저장</button></form>

    <h2>확인할 것</h2><p class="hint">무엇인지 아직 모르는 출금 등을 적어 두면 이번 달 화면 위에 보여요.</p>
    ${todosHtml()}
    <form id="ft"><label for="td">새로 적기</label><input id="td" required placeholder="예: 매달 4일쯤 나가는 웹 결제 — 무슨 카드?">
    <button class="btn ghost" type="submit">+ 확인할 것 추가</button></form>

    <h2>기다리는 날짜</h2>
    <label for="g">예정일이 지나고 며칠까지 "아직"으로 볼까요?</label>
    <select id="g">${[0, 1, 2, 3, 5, 7].map(n => `<option value="${n}" ${n === db.graceDays ? 'selected' : ''}>${n}일</option>`).join('')}</select>
    <p class="hint">은행에 따라 출금이 하루이틀 늦게 보일 수 있어서 기본은 3일이에요.</p>

    <h2>백업</h2>
    <p class="hint">자료는 이 기기에만 있어요. 휴대폰을 바꾸기 전에 꼭 백업 파일을 저장하세요.</p>
    <button class="btn ghost" id="exp">백업 파일 저장</button>
    <label class="btn ghost" for="imp" style="margin:12px 0">백업 파일 불러오기</label>
    <input id="imp" type="file" accept="application/json,.json" hidden>
    ${db.sample ? '<button class="btn danger" id="clear">샘플 지우고 처음부터 시작</button>' : ''}
    <p class="muted small" style="margin-top:24px">AI 사용 없음 · ${bank
      ? '은행 거래내역은 Plaid 를 거쳐 이 컴퓨터에만 저장'
      : '서버로 보내는 자료 없음'}</p>`;
  render('설정', html, 'settings');

  const $ = id => document.getElementById(id);
  $('fa').onsubmit = e => {
    e.preventDefault();
    db.accounts.push({ id: uid(), home: db.home, name: $('an').value.trim(), bank: $('ab').value.trim(), last4: $('a4').value.trim() });
    save(); screenSettings();
  };
  view.querySelectorAll('[data-del]').forEach(btn => btn.onclick = () => {
    db.accounts = db.accounts.filter(a => a.id !== btn.dataset.del); save(); screenSettings();
  });
  const connect = async (btn, fn) => {
    btn.disabled = true;
    try { await fn(); bank = await api('/api/status'); screenSettings(); }
    catch (e) { btn.disabled = false; alert(`은행을 연결하지 못했어요: ${e.message}`); }
  };
  if ($('link')) $('link').onclick = () => connect($('link'), () => openPlaidLink());
  bindRelink(screenSettings);
  if ($('sbx')) $('sbx').onclick = () => connect($('sbx'), () => api('/api/sandbox-connect', {}));
  $('fh').onsubmit = e => { e.preventDefault(); db.homes.forEach((h, i) => { h.name = $(`hn${i}`).value.trim() || h.name; }); save(); screenSettings(); };
  $('fn').onsubmit = e => { e.preventDefault(); db.familyNote = $('nt').value.trim(); db.familyName = $('nm').value.trim(); save(); alert('저장했어요.'); };
  $('ft').onsubmit = e => { e.preventDefault(); (db.todos ||= []).push($('td').value.trim()); save(); screenSettings(); };
  bindTodos(screenSettings);
  $('g').onchange = () => { db.graceDays = Number($('g').value); save(); };
  $('exp').onclick = () => {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `silver-bills-${today()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('imp').onchange = async () => {
    const file = $('imp').files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.bills) || !Array.isArray(data.accounts) || !Array.isArray(data.payments)) throw new Error('형식');
      if (!confirm('지금 자료를 백업 파일 내용으로 바꿀까요?')) return;
      db = withHomes(Object.assign(emptyData(), data)); save(); go('#/');
    } catch (e) { alert('이 파일은 불러올 수 없어요. 이 앱에서 저장한 백업 파일인지 확인해 주세요.'); }
  };
  if ($('clear')) $('clear').onclick = clearSample;
}

/* ---------- 샘플 자료 (애틀랜타 근교 가정 예시) ---------- */

function sampleData() {
  const d = emptyData();
  d.sample = true;
  d.sampleVersion = SAMPLE_VERSION;
  d.familyNote = '엄마, 빨간 표시 뜨면 저한테 전화 주세요. 모르는 번호로 돈 내라는 전화는 끊으시고요!';
  d.familyName = '딸 지원';
  d.accounts = [
    { id: 'a1', name: '생활비 통장', bank: 'Chase', last4: '1234' },
    { id: 'a2', name: '연금 통장', bank: 'Bank of America', last4: '5678' },
    { id: 'a3', name: '카드', bank: 'Costco Citi', last4: '9012' },
  ];
  const since = addMonths(thisMonth(), -3);
  d.bills = [
    { id: 'b1', vendor: 'Georgia Power', kind: '전기', accountId: 'a1', dueDay: 5, amountMin: 90, amountMax: 180, method: 'auto', active: true, since },
    { id: 'b2', vendor: 'Gwinnett County Water', kind: '수도', accountId: 'a1', dueDay: 12, amountMin: 45, amountMax: 80, method: 'auto', active: true, since },
    { id: 'b3', vendor: 'Atlanta Gas Light', kind: '가스', accountId: 'a2', dueDay: 18, amountMin: 30, amountMax: 120, method: 'auto', active: true, since },
    { id: 'b4', vendor: 'Xfinity', kind: '인터넷', accountId: 'a3', dueDay: 8, amountMin: 70, amountMax: '', method: 'card', active: true, since },
    { id: 'b5', vendor: 'T-Mobile', kind: '휴대폰', accountId: 'a3', dueDay: 22, amountMin: 60, amountMax: '', method: 'card', active: true, since },
    { id: 'b6', vendor: 'State Farm', kind: '보험', label: '자동차 보험', accountId: 'a2', dueDay: 28, amountMin: 140, amountMax: '', method: 'auto', active: true, since },
    // 석 달마다(이번 달이 낼 달) · 해마다 수표(10월 — 이번 달이 아니면 '곧 나갈 가끔 돈'에)
    { id: 'b7', vendor: 'Sugarloaf HOA', kind: '집 관리', label: 'HOA 회비', accountId: 'a1', dueDay: 9, amountMin: 150, amountMax: '', method: 'auto', active: true, since,
      months: [0, 3, 6, 9].map(n => ((Number(thisMonth().slice(5)) - 1 + n) % 12) + 1).sort((x, y) => x - y) },
    { id: 'b8', vendor: 'Gwinnett County Tax', kind: '집', label: '재산세', accountId: 'a1', dueDay: 15, amountMin: 1240, amountMax: '', method: 'check', active: true, since,
      months: [Number(addMonths(thisMonth(), -2).slice(5))] },
  ];
  // '나감' 기록은 손으로 만들지 않고, Plaid 형식 가짜 거래를 실제 매칭 함수(L.matchMonth)에 통과시켜 만든다.
  const masks = { 'sample-acc-1234': '1234', 'sample-acc-5678': '5678', 'sample-acc-9012': '9012' };
  const txs = samplePlaidTransactions(d.bills).map(t => L.fromPlaid(t, masks));
  const used = new Set();
  for (let ym = since; ym <= thisMonth(); ym = addMonths(ym, 1)) {
    const matches = L.matchMonth(d.bills, ym, txs, {
      graceDays: d.graceDays, used,
      last4Of: id => d.accounts.find(a => a.id === id)?.last4 || '',
    });
    for (const { bill, tx } of matches) {
      d.payments.push({ billId: bill.id, month: ym, paidDate: tx.date, amount: tx.amount, txId: tx.id, auto: true,
        note: `은행 거래: ${tx.name}${tx.pending ? ' (처리 중)' : ''}` });
    }
  }
  // 수표는 자동으로 맞추지 않는다 — 예시에선 '이 수표 맞나요?'에서 이미 고른 것으로 둔다
  const chk = txs.find(t => t.id.startsWith('sample-b8-'));
  if (chk) d.payments.push({ billId: 'b8', month: chk.date.slice(0, 7), paidDate: chk.date, amount: chk.amount, txId: chk.id, note: `은행 거래: ${chk.name}` });
  return d;
}

// Plaid /transactions/sync 의 Transaction 과 같은 모양의 가짜 거래 (금액·이름은 지어낸 예시)
// 이번 달: Georgia Power 가 평소의 두 배 넘게 나감(눈에 띄어야 하는 예), 가스는 계절 따라 조금 오름(표시 안 됨).
// 지난달: T-Mobile 이 안 나감('안 나감' 예).
function samplePlaidTransactions(bills) {
  const m0 = thisMonth();
  const plan = { // 3달 전, 2달 전, 지난달, 이번 달
    b1: { name: 'GEORGIA POWER CO BILL PAY', merchant: 'Georgia Power', acc: 'sample-acc-1234', amt: [168.20, 142.55, 128.10, 311.40] },
    b2: { name: 'GWINNETT CNTY WATER RES', merchant: 'Gwinnett County', acc: 'sample-acc-1234', amt: [52.10, 58.40, 55.75, 61.30] },
    b3: { name: 'ATLANTA GAS LIGHT CO DEBIT', merchant: 'Atlanta Gas Light', acc: 'sample-acc-5678', amt: [34.20, 33.90, 41.80, 58.90] },
    b4: { name: 'COMCAST XFINITY 800-266-2278', merchant: 'Xfinity', acc: 'sample-acc-9012', amt: [70.00, 70.00, 70.00, 85.00] },
    b5: { name: 'T-MOBILE PCS SVC', merchant: 'T-Mobile', acc: 'sample-acc-9012', amt: [65.00, 65.00, null, 65.00] },
    b6: { name: 'STATE FARM RO 27 SFPP', merchant: 'State Farm', acc: 'sample-acc-5678', amt: [142.00, 142.00, 142.00, 142.00] },
    b7: { name: 'SUGARLOAF HOA DUES', merchant: 'Sugarloaf HOA', acc: 'sample-acc-1234', amt: [150, 150, 150, 150] },
    b8: { name: 'Check #1052 Cashed', merchant: '', acc: 'sample-acc-1234', amt: [1240, 1240, 1240, 1240] },
  };
  const out = [];
  const tx = (id, acc, date, amount, name, merchant, category) => out.push({
    transaction_id: id, account_id: acc, amount, iso_currency_code: 'USD', date, authorized_date: date,
    name, merchant_name: merchant, pending: date >= addDays(today(), -1), payment_channel: 'other',
    personal_finance_category: { primary: category, detailed: `${category}_OTHER` },
  });
  [-3, -2, -1, 0].forEach((off, i) => {
    const ym = addMonths(m0, off);
    for (const b of bills) {
      const p = plan[b.id];
      const date = addDays(dueDate(b, ym), b.id === 'b3' ? 1 : 0); // 가스는 하루 늦게 찍히는 예
      if (!p || p.amt[i] == null || date > today() || !L.isDueMonth(b, ym)) continue;
      tx(`sample-${b.id}-${ym}`, p.acc, date, p.amt[i], p.name, p.merchant, b.kind === '보험' ? 'LOAN_PAYMENTS' : 'RENT_AND_UTILITIES');
    }
    // 공과금이 아닌 거래도 섞어 둔다 (매칭에서 빠져야 한다)
    const shop = `${ym}-10`;
    if (shop <= today()) tx(`sample-kroger-${ym}`, 'sample-acc-1234', shop, 86.43, 'KROGER #1234', 'Kroger', 'FOOD_AND_DRINK');
  });
  return out;
}

/* ---------- 은행 연결 (Plaid, 로컬 서버가 있을 때만) ---------- */
// GitHub Pages 처럼 서버가 없는 곳에서는 bank 가 null 이고 은행 관련 버튼이 보이지 않는다.

let bank = null;

async function api(pathname, body) {
  const res = await fetch(pathname, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `오류 ${res.status}`);
  return json;
}

async function loadBank() {
  if (location.protocol === 'file:' || location.hostname.endsWith('github.io')) return;
  try { bank = await api('/api/status'); } catch { bank = null; }
}
const bankReady = () => bank && bank.configured && bank.banks.length > 0;
const needsRelink = () => Boolean(bank && bank.relink && bank.relink.length);

// 은행 비밀번호를 바꾸면 Plaid 가 다시 로그인을 요구한다 → 큰 안내와 '다시 연결하기' 버튼
function relinkHtml() {
  if (!needsRelink()) return '';
  return bank.relink.map(r => `<div class="relink" role="alert">
    <p><b>${esc(r.institution)}</b> 연결이 잠시 끊겼어요.</p>
    <p class="small">은행 비밀번호를 바꾸셨거나 은행이 다시 확인을 원할 때 이래요. 돈이나 기록에는 문제가 없어요.</p>
    <button class="btn" data-relink="${esc(r.itemId)}">다시 연결하기</button></div>`).join('');
}
function bindRelink(after) {
  view.querySelectorAll('[data-relink]').forEach(btn => btn.onclick = async () => {
    btn.disabled = true; btn.textContent = '연결 화면을 여는 중…';
    try { await openPlaidLink(btn.dataset.relink); bank = await api('/api/status'); after(); }
    catch (e) { btn.disabled = false; btn.textContent = '다시 연결하기'; alert(`다시 연결하지 못했어요: ${e.message}`); }
  });
}

const nameMatches = L.nameMatches;
const candidates = (bill, ym, txs) => L.candidates(bill, ym, txs, { graceDays: db.graceDays, last4: accountOf(bill.accountId)?.last4 || '' });

async function monthTransactions(ym) {
  const { transactions } = await api(`/api/transactions?from=${addDays(`${ym}-01`, -7)}&to=${addDays(`${ym}-${daysInMonth(ym)}`, 14)}`);
  return transactions;
}

// 은행 거래와 맞춰 '나감' 자동 체크. 이미 다른 항목에 쓴 거래는 다시 쓰지 않는다. (샘플 자료도 이 길을 지난다)
function applyMatches(ym, txs) {
  const matches = L.matchMonth(billsIn(ym), ym, txs, {
    graceDays: db.graceDays,
    last4Of: id => accountOf(id)?.last4 || '',
    paidCount: id => paymentsFor(id, ym).length,
    used: new Set(db.payments.map(p => p.txId).filter(Boolean)),
  });
  for (const { bill, tx } of matches) {
    db.payments.push({ billId: bill.id, month: ym, paidDate: tx.date, amount: tx.amount, txId: tx.id, auto: true,
      note: `은행 거래: ${tx.name}${tx.pending ? ' (처리 중)' : ''}` });
  }
  return matches;
}

async function autoCheck(ym) {
  await api('/api/sync', {});
  const txs = await monthTransactions(ym);
  const marked = applyMatches(ym, txs).map(m => whoName(m.bill));
  save();
  bank = await api('/api/status');
  return marked;
}

// itemId 를 주면 끊긴 연결을 되살린다(Plaid update mode) — 새 연결이 아니라 같은 은행
function openPlaidLink(itemId) {
  return new Promise((resolve, reject) => {
    const start = async () => {
      try {
        const { link_token } = await api('/api/link-token', itemId ? { itemId } : {});
        window.Plaid.create({
          token: link_token,
          onSuccess: async public_token => {
            try { resolve(await (itemId ? api('/api/relinked', { itemId }) : api('/api/exchange', { public_token }))); }
            catch (e) { reject(e); }
          },
          // 오류 코드를 같이 보여야 원인을 찾는다(비밀번호·계좌번호는 여기 오지 않는다)
          onEvent: (name, m) => console.info('[plaid]', name, m.view_name || '', m.error_code || '', m.institution_name || ''),
          onExit: err => err ? reject(new Error(`${err.display_message || err.error_message || '연결을 마치지 못했어요'} (${err.error_code || '코드 없음'})`)) : resolve(null),
        }).open();
      } catch (e) { reject(e); }
    };
    if (window.Plaid) return start();
    const s = document.createElement('script');
    s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
    s.onload = start;
    s.onerror = () => reject(new Error('Plaid 화면을 불러오지 못했어요'));
    document.head.appendChild(s);
  });
}

function bankSettingsHtml() {
  if (!bank) return '';
  let html = '<h2>은행 연결</h2>';
  if (!bank.configured) return html + '<p class="hint">서버에 Plaid 키가 아직 없어요. server/.env 를 채워 주세요.</p>';
  if (bank.env === 'sandbox') html += '<p class="sample-banner">지금은 Plaid 시험용(가짜 은행) 모드예요.</p>';
  html += relinkHtml();
  if (bank.accounts.length) {
    html += '<ul class="list-plain">' + bank.accounts.map(a =>
      `<li><b>${esc(a.institution || '은행')}</b> · ${esc(a.name)}${a.mask ? ` (끝 ${esc(a.mask)})` : ''}</li>`).join('') + '</ul>';
    html += `<p class="hint">마지막으로 가져온 때: ${bank.syncedAt ? esc(new Date(bank.syncedAt).toLocaleString('ko-KR')) : '아직 없음'}</p>`;
  } else html += '<p class="hint">연결된 은행이 없어요.</p>';
  html += '<button class="btn ghost" id="link">+ 은행 연결하기</button>';
  if (bank.env === 'sandbox') html += '<button class="btn ghost" id="sbx">시험 은행 바로 연결</button>';
  html += '<p class="hint">은행 로그인은 Plaid 화면에서 하고, 이 앱은 비밀번호를 보지 않아요. 거래내역은 이 컴퓨터에만 저장돼요.</p>';
  return html;
}

/* ---------- 길 찾기 ---------- */

function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const ymOk = s => /^\d{4}-\d{2}$/.test(s || '');
  switch (parts[0]) {
    case 'month': return ymOk(parts[1]) && parts[1] <= thisMonth() ? screenMonth(parts[1]) : screenMonth(thisMonth());
    case 'check': return screenCheck(parts[1], ymOk(parts[2]) ? parts[2] : thisMonth());
    case 'bill': return screenBill(parts[1] || 'new');
    case 'history': return screenHistory();
    case 'settings': return screenSettings();
    default: return screenMonth(thisMonth());
  }
}

db = load();
if (db.sample) save();
window.addEventListener('hashchange', route);
loadBank().then(() => { route(); copyToPc(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

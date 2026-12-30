'use strict';
/*
 * 화면과 상관없는 계산 — 브라우저(app.js)와 Node(server.js, tests/)가 같이 쓴다.
 * 여기 함수는 db·DOM 을 만지지 않는다. 필요한 값은 인자로 받는다.
 */
(function (root) {
  const pad = n => String(n).padStart(2, '0');

  function daysInMonth(ym) { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); }
  function addMonths(ym, n) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  }
  function addDays(date, n) {
    const [y, m, d] = date.split('-').map(Number);
    const t = new Date(y, m - 1, d + n);
    return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  }
  // 예정일이 31일인데 그 달이 30일까지면 말일로 본다
  function dueDate(bill, ym) {
    if (bill.every && bill.anchor) return dueDates(bill, ym)[0];
    return `${ym}-${pad(Math.min(bill.dueDay, daysInMonth(ym)))}`;
  }
  // 석 달마다·해마다 항목은 낼 달(months: [1, 4, 7, 10] 처럼 1~12월)에만 나간다. 그 밖의 달은 '낼 차례 아님'.
  const isDueMonth = (bill, ym) => !(bill.months && bill.months.length) || bill.months.includes(Number(ym.slice(5)));
  // ym 부터 앞으로 처음 낼 달 (그 달 포함). months 가 없으면 ym 그대로.
  function nextDueMonth(bill, ym) {
    for (let i = 0; i < 12; i++) { const m = addMonths(ym, i); if (isDueMonth(bill, m)) return m; }
    return null;
  }
  // 그 달에 나갈 날짜들. 보통은 한 번, '2주마다'(every: 14, anchor: 실제로 나간 한 날짜)는 두세 번, 낼 달이 아니면 없음.
  function dueDates(bill, ym) {
    if (!isDueMonth(bill, ym)) return [];
    if (!bill.every || !bill.anchor) return [dueDate(bill, ym)];
    const step = bill.every * 864e5, a = Date.parse(bill.anchor);
    const start = Date.parse(`${ym}-01`), end = Date.parse(`${ym}-${pad(daysInMonth(ym))}`);
    const out = [];
    for (let t = a + Math.ceil((start - a) / step) * step; t <= end; t += step) out.push(new Date(t).toISOString().slice(0, 10));
    return out;
  }

  /* ---------- 묶음 ---------- */

  // 아버님 피드백(11-18): 통장·카드별 말고 종류별(공과금·보험·통신)로도 보고 싶다
  // 대표 12-02: 회사 이름보다 '무슨 돈인지'가 먼저 보이게 — 큰 묶음마다 색을 하나씩(app/style.css --c-*)
  const KIND_GROUPS = [
    { key: 'home', label: '집', kinds: ['모기지', '집', '집 관리'] },
    { key: 'utility', label: '공과금', kinds: ['전기', '가스', '수도', '쓰레기'] },
    { key: 'loan', label: '대출·카드', kinds: ['자동차', '대출', '카드값'] },
    { key: 'insurance', label: '보험', kinds: ['보험'] },
    { key: 'telecom', label: '통신·구독', kinds: ['인터넷', '휴대폰', '구독'] },
  ];
  const OTHER_GROUP = { key: 'other', label: '기타', kinds: [] };
  function kindGroup(kind) { return KIND_GROUPS.find(g => g.kinds.includes(kind)) || OTHER_GROUP; }

  /* ---------- Plaid 거래 → 앱 거래 ---------- */

  // Plaid /transactions/sync 의 Transaction 한 건을 앱이 쓰는 모양으로 줄인다.
  // amount 는 Plaid 규칙 그대로: 양수 = 돈이 나감, 음수 = 들어옴.
  function fromPlaid(t, masks = {}) {
    return {
      id: t.transaction_id, accountId: t.account_id, date: t.date, amount: t.amount,
      name: t.name || '', merchant: t.merchant_name || '', pending: Boolean(t.pending),
      category: (t.personal_finance_category && t.personal_finance_category.detailed) || '',
      mask: masks[t.account_id] || '',
    };
  }

  /* ---------- 정기 출금 찾기 (부모님 화면 기본 항목을 정하려고) ---------- */

  // Plaid 분류(personal_finance_category.detailed) → 앱 종류. 분류가 없으면 이름 단어로 짐작한다.
  const CATEGORY_KIND = [
    [/GAS_AND_ELECTRICITY/, '전기·가스'], [/_WATER$/, '수도'], [/SEWAGE|WASTE/, '쓰레기'],
    [/TELEPHONE/, '휴대폰'], [/INTERNET_AND_CABLE/, '인터넷'], [/_RENT$/, '월세'],
    [/INSURANCE/, '보험'], [/CREDIT_CARD_PAYMENT/, '카드값'], [/^LOAN_PAYMENTS/, '대출'],
    [/TV_AND_MOVIES|MUSIC_AND_AUDIO/, '구독'], [/^MEDICAL/, '의료'], [/^HOME_IMPROVEMENT/, '집 관리'],
  ];
  const NAME_KIND = [
    [/\b(power|electric|energy|edison)\b/, '전기'], [/\bwater\b/, '수도'], [/\b(gas light|natural gas)\b/, '가스'],
    [/\b(waste|sanitation|trash)\b/, '쓰레기'], [/\b(t-?mobile|verizon|wireless|mobile)\b|at&t/, '휴대폰'],
    [/\b(xfinity|comcast|spectrum|internet)\b/, '인터넷'], [/\b(insurance|geico|state farm|allstate|progressive)\b/, '보험'],
    [/\b(netflix|spotify|hulu|disney|youtube|prime)\b/, '구독'],
  ];
  function kindOf(t) {
    const c = String(t.category || '');
    for (const [re, k] of CATEGORY_KIND) if (re.test(c)) return k;
    const n = `${t.name} ${t.merchant}`.toLowerCase();
    for (const [re, k] of NAME_KIND) if (re.test(n)) return k;
    return '기타';
  }

  // 같은 곳·같은 계좌로 일정한 간격을 두고 2번 이상 나간 출금을 정기 출금으로 본다. [간격 일수, 허용 오차, 이름]
  const CADENCES = [[7, 2, '매주'], [14, 3, '2주마다'], [30.4, 6, '매달'], [61, 8, '두 달마다'], [91, 10, '석 달마다'], [182, 15, '반년마다'], [365, 20, '해마다']];
  const payee = t => words(t.merchant || t.name).filter(w => !/\d/.test(w)).slice(0, 3).join(' ');
  function recurring(txs) {
    const groups = new Map();
    for (const t of txs) {
      // 내 다른 통장·앱으로 옮긴 돈(TRANSFER_OUT)은 공과금이 아니다
      if (!(t.amount > 0) || t.pending || !payee(t) || /^TRANSFER_/.test(t.category || '')) continue;
      const key = `${t.accountId}|${payee(t)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    const out = [];
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => a.date.localeCompare(b.date));
      const gaps = list.slice(1).map((t, i) => (Date.parse(t.date) - Date.parse(list[i].date)) / 864e5);
      const med = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
      const cad = CADENCES.find(([d, tol]) => Math.abs(med - d) <= tol);
      if (!cad || gaps.some(g => Math.abs(g - cad[0]) > cad[1])) continue;
      const days = list.map(t => Number(t.date.slice(8)));
      const amts = list.map(t => t.amount);
      out.push({
        kind: kindOf(list[list.length - 1]), cadence: cad[2], times: list.length,
        dayFrom: Math.min(...days), dayTo: Math.max(...days),
        fixed: Math.max(...amts) - Math.min(...amts) <= Math.max(1, 0.02 * Math.max(...amts)),
        label: payee(list[0]), accountId: list[0].accountId,
      });
    }
    return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.dayFrom - b.dayFrom);
  }

  /* ---------- 은행 거래 맞추기 ---------- */

  // 업체명을 은행 거래 이름과 비교할 단어로 나눈다 (짧거나 흔한 단어는 뺀다)
  const STOP = new Set(['the', 'inc', 'llc', 'co', 'corp', 'company', 'of', 'and', 'county', 'city', 'bill', 'pay', 'payment']);
  const words = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length >= 3 && !STOP.has(w));

  function nameMatches(bill, t) {
    const hay = ` ${words(`${t.name} ${t.merchant}`).join(' ')} `;
    const want = words(bill.bankMatch || bill.vendor);
    if (!want.length) return false;
    const hit = want.filter(w => hay.includes(` ${w} `)).length;
    // 은행 표시 이름(bankMatch)을 적었으면 그 단어가 다 맞아야 한다 — 'ONLINE PAYMENT …' 같은 흔한 말끼리 섞이지 않게.
    if (bill.bankMatch) return hit === want.length;
    return hit >= Math.min(2, want.length); // 두 단어 이상이면 두 개는 맞아야 한다 (예: Georgia + Power)
  }

  // 예정일 7일 전 ~ 예정일+유예+7일 사이의 출금(양수 금액). 계좌 끝 4자리가 둘 다 있으면 같아야 한다.
  // 2주마다 나가는 항목은 앞뒤 회차와 겹치지 않게 범위를 좁힌다(예정일 6일 전 ~ 6일 뒤).
  function candidates(bill, ym, txs, { graceDays = 3, last4 = '', due = dueDate(bill, ym) } = {}) {
    const wide = bill.every ? Math.floor(bill.every / 2) - 1 : 7;
    const from = addDays(due, -wide), to = addDays(due, bill.every ? Math.max(graceDays, wide) : graceDays + 7);
    // 은행 자료로 만든 항목은 Plaid 분류(category)도 같아야 한다 — 같은 은행 이름의 '내 계좌 이체'가 모기지로 잡히지 않게
    // 신용카드 거래(credit)는 '카드'로 내는 항목에만 쓴다 — 카드 쪽 'BILT …' 줄이 통장에서 내는 카드값 항목으로 잡히지 않게.
    // 카드 대기 중 거래는 금액·이름이 바뀌거나 사라지기도 해서 쓰지 않는다. 카드 결제(카드값 납부)·환불은 음수라 원래 빠진다(12-30 Bilt)
    return txs.filter(t => t.amount > 0 && !(t.credit && (bill.method !== 'card' || t.pending)) && t.date >= from && t.date <= to && !(last4 && t.mask && last4 !== t.mask)
      && !(bill.category && t.category && bill.category !== t.category));
  }

  // 은행 거래 이름 열쇠(숫자 든 단어 빼고 앞 네 단어). Plaid 가 붙이는 상호(merchant)는 같은 곳인데도 달마다 바뀔 때가 있어서
  // (12-30 수도: 은행 이름은 그대로인데 상호만 관청 이름으로 바뀌어 '안 나감'으로 나옴) 은행 이름으로도 같은 곳을 알아본다.
  const bankSig = t => words(t.name).filter(w => !/\d/.test(w)).slice(0, 4).join(' ');
  // 이 항목과 이름이 맞았던 지난 거래들의 은행 이름 열쇠 — 같은 분류일 때만(같은 관청의 세금 같은 다른 청구와 안 섞이게)
  function learnedSigs(bill, txs) {
    const out = new Set();
    for (const t of txs) {
      if (!(t.amount > 0) || !nameMatches(bill, t)) continue;
      if (bill.category && t.category !== bill.category) continue;
      const k = bankSig(t);
      if (k.split(' ').length >= 2) out.add(k);
    }
    return out;
  }
  const sameKind = (bill, t) => (bill.category ? t.category === bill.category : true);
  const matchesBill = (bill, t, sigs) => nameMatches(bill, t) || (sigs.has(bankSig(t)) && sameKind(bill, t));

  // 아직 기록이 없는 항목마다 이름이 맞는 거래 중 예정일에 가장 가까운 것 하나. 한 거래는 한 항목에만 쓴다.
  // 2주마다 항목은 회차마다 하나씩 찾는다(paidCount = 이미 기록된 회차 수).
  function matchMonth(bills, ym, txs, { graceDays = 3, last4Of = () => '', isPaid = () => false, paidCount = id => (isPaid(id) ? 99 : 0), used = new Set() } = {}) {
    const out = [];
    for (const b of bills) {
      if (b.method === 'check') continue; // 수표는 사람이 고른다(checkCandidates)
      const sigs = learnedSigs(b, txs);
      for (const day of dueDates(b, ym).slice(paidCount(b.id))) {
        const due = Date.parse(day);
        const hit = candidates(b, ym, txs, { graceDays, last4: last4Of(b.accountId), due: day })
          .filter(t => !used.has(t.id) && matchesBill(b, t, sigs))
          .sort((x, y) => Math.abs(Date.parse(x.date) - due) - Math.abs(Date.parse(y.date) - due))[0];
        if (!hit) continue;
        used.add(hit.id);
        out.push({ bill: b, tx: hit });
      }
    }
    return out;
  }

  // 수표로 내는 항목: 은행엔 'Check #123' 처럼만 찍혀 이름으로는 못 맞춘다 → 자동으로 표시하지 않고
  // 예정일 앞뒤의 수표 출금 중 금액이 비슷한 것(예상 금액이 없으면 전부)을 '이 수표 맞나요?'로 묻는다.
  const CHECK_WAIT_DAYS = 30;
  const isCheck = t => /\bch(ec)?k\s*#?\s*\d+|\bcheck\b/i.test(t.name || '');
  function checkCandidates(bill, ym, txs, opts = {}) {
    const lo = Number(bill.amountMin), hi = Number(bill.amountMax || bill.amountMin);
    const near = a => !(lo > 0) || (a >= lo * 0.75 && a <= hi * 1.25);
    // 우편으로 보낸 수표는 받는 곳이 은행에 넣기까지 몇 주 걸린다 → 예정일 뒤 한 달까지 본다(대표 12-03)
    return candidates({ ...bill, category: '' }, ym, txs, { ...opts, graceDays: Math.max(opts.graceDays || 0, CHECK_WAIT_DAYS) })
      .filter(t => isCheck(t) && near(t.amount));
  }

  // '안 나감'을 띄우기 전에: 예정일 앞뒤로 같은 분류(Plaid category)에 금액이 비슷한 출금이 있으면 그걸로 보인다고 묻는다.
  // 이름이 또 바뀌어도 '안 나감'으로 겁주지 않게(지안 12-30). 분류가 없는 항목은 이렇게 짐작하지 않는다.
  function lookalike(bill, ym, txs, { graceDays = 3, last4 = '', due = dueDate(bill, ym), used = new Set(), usual = null } = {}) {
    if (!bill.category) return null;
    const lo = Number(bill.amountMin) || usual, hi = Number(bill.amountMax || bill.amountMin) || usual;
    const near = a => !(lo > 0) || (a >= lo * 0.6 && a <= hi * 1.4);
    return candidates(bill, ym, txs, { graceDays, last4, due })
      .filter(t => !used.has(t.id) && !t.pending && t.category === bill.category && near(t.amount))
      .sort((x, y) => Math.abs(Date.parse(x.date) - Date.parse(due)) - Math.abs(Date.parse(y.date) - Date.parse(due)))[0] || null;
  }

  /* ---------- 지난달과 비교 ---------- */

  // 사람이 눈으로 잡아내도록 표시만 한다(자동 판정 아님).
  // 30% 이상 그리고 $20 이상 바뀌면 표시 — 공과금은 계절 따라 10~30% 움직이고(추정), 작은 요금의 몇 달러 차이는 빼려고. 시험 사용 후 조정.
  const CHANGE_PCT = 0.3, CHANGE_USD = 20;
  function change(prev, cur) {
    if (prev == null || cur == null || !(prev > 0)) return null;
    const diff = cur - prev;
    const pct = diff / prev;
    return { diff, pct, flag: Math.abs(pct) >= CHANGE_PCT && Math.abs(diff) >= CHANGE_USD };
  }

  /*
   * 앞으로 12달, 달마다 나갈 돈(PC 앱 '앞으로 1년'과 폰 페이지가 같이 쓴다).
   * 예상 금액: 최근 실제로 나간 세 번의 가운데 값 → 없으면 적어 둔 범위의 가운데 → 적어 둔 금액.
   * (12-17 대표 '의심스럽다': '많을 때' 값을 쓰니 한 번 크게 나간 적 있는 항목이 매달 그만큼으로 세어져 합계가 부풀었음)
   * 돌려주는 것: { rows: [{ ym, parts: [{ b, v, big }], usual, big, bigSum, groups: { home, loan, bills, big } }], avg, noAmt: [bill] }
   */
  const YEAR_GROUPS = [
    { key: 'home', label: '집' }, { key: 'loan', label: '대출·카드' }, { key: 'bills', label: '공과금·기타' }, { key: 'big', label: '가끔 큰돈' },
  ];
  function yearGroupOf(part) {
    if (part.big) return 'big';
    const g = kindGroup(part.b.kind).key;
    return g === 'home' || g === 'loan' ? g : 'bills';
  }
  function yearPlan(bills, payments, now) {
    const est = b => {
      const paid = (payments || []).filter(p => p.billId === b.id && p.amount != null && Number(p.amount) > 0)
        .sort((x, y) => String(x.paidDate).localeCompare(String(y.paidDate))).slice(-3).map(p => Number(p.amount)).sort((x, y) => x - y);
      if (paid.length) return paid[Math.floor((paid.length - 1) / 2)];
      const lo = Number(b.amountMin), hi = Number(b.amountMax);
      const v = lo > 0 && hi > 0 ? (lo + hi) / 2 : lo > 0 ? lo : hi;
      return v > 0 ? v : null;
    };
    const noAmt = new Set();
    const rows = Array.from({ length: 12 }, (_, i) => addMonths(now, i)).map(ym => {
      const parts = [];
      for (const b of bills.filter(x => isDueMonth(x, ym))) {
        const v = est(b);
        if (v == null) { noAmt.add(b); continue; }
        parts.push({ b, v: v * (dueDates(b, ym).length || 1), big: Boolean(b.months?.length) });
      }
      const groups = { home: 0, loan: 0, bills: 0, big: 0 };
      for (const p of parts) groups[yearGroupOf(p)] += p.v;
      const big = parts.filter(x => x.big);
      return { ym, parts, usual: parts.filter(x => !x.big).reduce((t, x) => t + x.v, 0), big, bigSum: groups.big, groups };
    });
    return { rows, avg: rows.reduce((t, r) => t + r.usual, 0) / rows.length, noAmt: [...noAmt] };
  }

  /*
   * 앞으로 1년을 '읽히게'(대표 12-30 "잘 읽히지가 않아. 전부 보기가 먼저 기본, 큰돈만이 선택").
   * rows: [{ ym, total(그 달 진짜 합계), groups: { home, loan, bills, big }, bigs: [{ name, v }] }]
   * 돌려주는 것: 가장 많은 달·보통 달(가운데 값)과의 차이·'매달 거의 비슷'인지, 매달 나가는 돈 상자(묶음별 한 달 평균, 반올림한 값끼리 더해 맞춤).
   * '거의 비슷': 가장 많은 달이 보통 달보다 5% 미만이거나 $50 미만으로 많을 때(공과금이 철마다 조금씩 오르내리는 정도).
   * 노란 칸 문턱(30%)은 한 항목이 지난달보다 튈 때용이라 여기엔 너무 높다 — $3,720 달에 $900 재산세(24%)도 '비슷'이 돼 버림.
   */
  const YEAR_SIMILAR_PCT = 0.05, YEAR_SIMILAR_USD = 50;
  function yearSummary(rows) {
    if (!rows || !rows.length) return null;
    const totals = rows.map(r => Number(r.total) || 0);
    const sorted = [...totals].sort((a, b) => a - b);
    const typical = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    const top = totals.indexOf(Math.max(...totals));
    const diff = totals[top] - typical;
    const similar = diff < YEAR_SIMILAR_USD || (typical > 0 && diff / typical < YEAR_SIMILAR_PCT);
    const box = {};
    let approx = false;
    for (const k of ['home', 'loan', 'bills']) {
      const vs = rows.map(r => Number(r.groups?.[k]) || 0);
      box[k] = Math.round(vs.reduce((t, v) => t + v, 0) / vs.length);
      if (Math.max(...vs) - Math.min(...vs) >= 1) approx = true; // 달마다 다르면 평균이라 '약'
    }
    box.total = box.home + box.loan + box.bills;
    return { totals, typical, top, diff, similar, box, approx, max: Math.max(1, ...totals), names: rows[top].bigs?.map(b => b.name) || [] };
  }
  // 가로 줄 그림. view: 'all'(기본) | 'big'(큰돈 있는 달만). esc 는 부르는 쪽의 HTML 이스케이프
  function yearRowsHtml(rows, view, esc, opt = {}) {
    const s = yearSummary(rows);
    if (!s) return '';
    const W = n => `$${Math.round(n).toLocaleString('en-US')}`;
    const sumWord = opt.partial ? '적어 둔 것만 더해 ' : '';
    let h = '';
    if (view !== 'big') {
      h += s.similar
        ? `<p class="y-head">매달 거의 비슷해요 · ${sumWord}약 ${W(s.typical)}</p><p class="y-sub">가장 많은 달도 보통 달과 ${W(Math.max(0, s.diff))} 차이예요</p>`
        : `<p class="y-head">${Number(rows[s.top].ym.slice(5))}월에 가장 많이 나가요 · ${W(s.totals[s.top])}</p><p class="y-sub">보통 달보다 ${W(s.diff)} 많아요${s.names.length ? ` (${esc(s.names.join(', '))})` : ''}</p>`;
      const parts = [['home', '집'], ['loan', '대출·카드'], ['bills', '공과금·기타']].filter(([k]) => s.box[k] > 0);
      if (parts.length) {
        h += `<div class="y-box"><p class="y-boxhead"><b>매달 나가는 돈</b><b>${s.approx ? '약 ' : ''}${W(s.box.total)}</b></p><div class="y-stack" role="img" aria-label="${parts.map(([k, t]) => `${t} ${W(s.box[k])}`).join(', ')}">`
          + parts.map(([k]) => `<i class="yg-${k}" style="flex-grow:${s.box[k]}"></i>`).join('') + '</div>'
          + parts.map(([k, t]) => `<p class="y-leg yg-${k}"><span><i></i>${t}</span><span>${W(s.box[k])}</span></p>`).join('') + '</div>';
      }
    }
    const pc = v => `${Math.max(0, (100 * v) / s.max).toFixed(2)}%`;
    let lastY = rows[0].ym.slice(0, 4);
    if (rows.some(r => Number(r.groups?.big) > 0)) h += '<p class="y-key"><span><i class="y-usual"></i>매달 나가는 돈</span><span><i class="y-bigbar"></i>가끔 큰돈</span></p>';
    h += '<ul class="y-rows">';
    rows.forEach((r, i) => {
      const big = Number(r.groups?.big) || 0;
      if (view === 'big' && !big) return;
      const y = r.ym.slice(0, 4), showY = y !== lastY; // 해가 바뀌는 줄에만 해를 작게
      lastY = y;
      const usual = Math.max(0, s.totals[i] - big);
      h += `<li><span class="y-m">${showY ? `<small>${y}</small>` : ''}${Number(r.ym.slice(5))}월</span>`
        + `<span class="y-bar" role="img" aria-label="${Number(r.ym.slice(5))}월 ${W(s.totals[i])}">${usual > 0 ? `<i class="y-usual" style="width:${pc(usual)}"></i>` : ''}${big > 0 ? `<i class="y-bigbar" style="width:${pc(big)}"></i>` : ''}</span>`
        + `<b class="y-t">${W(s.totals[i])}</b>`
        + (r.bigs?.length ? `<span class="y-bigs">${r.bigs.map(b => `+ ${esc(b.name)}${b.v != null ? ` ${W(b.v)}` : ''}`).join('<br>')}</span>` : '') + '</li>';
    });
    return h + '</ul>';
  }

  const api = { yearSummary, yearRowsHtml, pad, YEAR_GROUPS, yearPlan, daysInMonth, addMonths, addDays, dueDate, dueDates, isDueMonth, nextDueMonth, isCheck, checkCandidates, CHECK_WAIT_DAYS, KIND_GROUPS, OTHER_GROUP, kindGroup,
    fromPlaid, kindOf, recurring, words, nameMatches, bankSig, candidates, matchMonth, lookalike, CHANGE_PCT, CHANGE_USD, change };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.L = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

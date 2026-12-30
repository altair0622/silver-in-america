'use strict';
/*
 * 이 PC 에 받아 둔 은행 거래(server/.data/)의 정기 출금으로 앱 자료(공과금 목록 + 지난 '나감' 기록)를 만든다.
 * 결과 JSON 은 앱 '백업 파일 불러오기'와 같은 모양이다. 실제 금액·가맹점이 들어가므로 저장소 밖에만 쓴다.
 * 실행: node tools/bills-from-bank.js <저장할 경로(.json, 저장소 밖)> [--last4=1234] [--home=dad] [--store=<가짜 거래 파일>]
 *   --last4: 그 통장(끝 4자리) 거래만 본다 — 아버님 통장만 뽑을 때(2주 플랜 12-30)
 *   --home:  만든 계좌·항목을 그 집에 넣는다. dad 면 12-06 답(아버님 댁 기본 항목) 중 은행에 안 보이는 것도 표에 적는다
 *   같은 이름의 .html 확인표도 저장소 밖에 만든다 — 대표가 줄마다 맞다/아니다를 정하고, 맞다고 한 것만 앱에 넣는다(메모리 규칙)
 * 매달 나가는 것만 넣는다(앱이 매달 예정일 기준이라). 2주마다·두 달마다 등은 화면에 이름만 알려 준다.
 */
const fs = require('node:fs');
const path = require('node:path');
const L = require('../app/logic.js');

const args = process.argv.slice(2);
const opt = k => args.find(x => x.startsWith(`--${k}=`))?.slice(k.length + 3) || '';
const out = args.find(x => !x.startsWith('--'));
const root = path.join(__dirname, '..');
if (!out || path.resolve(out).startsWith(root)) { console.log('저장소 밖의 저장 경로를 주세요'); process.exit(1); }
const only4 = opt('last4'), home = opt('home');

const storePath = opt('store') || (() => {
  const env = /^PLAID_ENV=(\w+)/m.exec(fs.readFileSync(path.join(root, 'server', '.env'), 'utf8'))?.[1] || 'sandbox';
  return path.join(root, 'server', '.data', `store-${env}.json`);
})();
const store = JSON.parse(fs.readFileSync(storePath, 'utf8'));
const txs = Object.values(store.tx).map(t => ({ ...t, mask: store.accounts[t.accountId]?.mask || '' }))
  .filter(t => !only4 || t.mask === only4);
const payee = t => L.words(t.merchant || t.name).filter(w => !/\d/.test(w)).slice(0, 3).join(' ');
const title = s => s.replace(/\b\w/g, c => c.toUpperCase());
const KIND = { '전기·가스': null, '집 관리': '집 관리', 수도: '수도', 쓰레기: '쓰레기', 휴대폰: '휴대폰', 인터넷: '인터넷', 보험: '보험', 카드값: '카드값', 대출: '대출', 월세: '집', 구독: '구독' };
const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

const d = { version: 1, sample: false, graceDays: 3, groupBy: 'account', familyNote: '', familyName: '', accounts: [], bills: [], payments: [] };
const ids = {};
for (const [accountId, a] of Object.entries(store.accounts)) {
  if (only4 && a.mask !== only4) continue;
  ids[accountId] = `a${d.accounts.length + 1}`;
  d.accounts.push({ id: ids[accountId], name: (a.name || '계좌').replace(/\d/g, '').trim(), bank: a.institution || '', last4: a.mask || '' });
}

const skipped = [];
for (const r of L.recurring(txs)) {
  if (r.cadence !== '매달') { skipped.push(`${r.kind} · ${r.cadence}`); continue; }
  const list = txs.filter(t => t.amount > 0 && !t.pending && t.accountId === r.accountId && payee(t) === r.label);
  const merchant = list.map(t => t.merchant).filter(Boolean)[0];
  const n = `${r.label}`.toLowerCase();
  const kind = KIND[r.kind] ?? (r.kind === '전기·가스' ? (/gas/.test(n) ? '가스' : '전기') : '기타');
  const amts = list.map(t => t.amount);
  const cats = [...new Set(list.map(t => t.category).filter(Boolean))];
  d.bills.push({
    id: `b${d.bills.length + 1}`, vendor: merchant || title(r.label), bankMatch: r.label, kind,
    accountId: ids[r.accountId], dueDay: median(list.map(t => Number(t.date.slice(8)))),
    amountMin: Math.floor(Math.min(...amts)), amountMax: r.fixed ? '' : Math.ceil(Math.max(...amts)),
    method: 'auto', active: true, since: list.map(t => t.date).sort()[0].slice(0, 7),
    ...(cats.length === 1 ? { category: cats[0] } : {}),
  });
}

// 지난 달들의 '나감' 기록은 앱과 같은 매칭 함수로 만든다
const used = new Set();
const first = d.bills.map(b => b.since).sort()[0];
const now = new Date().toISOString().slice(0, 7);
for (let ym = first; ym && ym <= now; ym = L.addMonths(ym, 1)) {
  const bills = d.bills.filter(b => b.since <= ym);
  for (const { bill, tx } of L.matchMonth(bills, ym, txs, { graceDays: d.graceDays, used, last4Of: id => d.accounts.find(a => a.id === id)?.last4 || '' })) {
    d.payments.push({ billId: bill.id, month: ym, paidDate: tx.date, amount: tx.amount, txId: tx.id, auto: true, note: `은행 거래: ${tx.name}` });
  }
}

if (home) for (const x of [...d.accounts, ...d.bills]) x.home = home;
fs.writeFileSync(out, JSON.stringify(d, null, 1));

// 확인표(저장소 밖) — 줄마다 맞다/아니다. 12-06 답 중 은행에 안 보이는 것(카드로 내는 것·해마다)도 적어 빈 칸을 보이게
const DAD_0612 = [['전기', '매달'], ['가스', '매달'], ['수도', '매달'], ['집', '매달 (모기지·월세)'], ['대출', '매달'], ['쓰레기', '매달'],
  ['휴대폰', '매달 · 카드'], ['인터넷', '매달 · 카드'], ['보험', '매달 · 카드'], ['재산세', '해마다'], ['자동차', '해마다 (등록)'], ['보험', '해마다 (연납분)']];
const esc = x => String(x ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (lo, hi) => lo === '' ? '' : hi ? `$${lo} ~ $${hi}` : `$${lo}`;
const found = new Set(d.bills.map(b => b.kind));
const rows = d.bills.map(b => `<tr><td>${esc(b.kind)}</td><td>${esc(b.vendor)}</td><td>매월 ${b.dueDay}일</td><td>${money(b.amountMin, b.amountMax)}</td><td>${d.payments.filter(p => p.billId === b.id).length}번</td><td>☐ 맞다 ☐ 아니다</td></tr>`);
const missing = home === 'dad' ? DAD_0612.filter(([k, w]) => !found.has(k) || w.includes('해마다')) : []; // 해마다는 이 도구가 못 찾음
const miss = missing.map(([k, w]) => `<tr class="miss"><td>${esc(k)}</td><td colspan="4">은행에 안 보임 — 12-06 답: ${esc(w)}${w.includes('카드') ? ' (통장엔 카드값으로만 찍힘)' : ''}. 회사·며칠·몇 월을 알면 적기</td><td>☐ 넣기 ☐ 빼기</td></tr>`);
fs.writeFileSync(out.replace(/\.json$/, '') + '.html', `<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>정기 출금 확인표</title><style>body{font:17px/1.6 system-ui,"Malgun Gothic",sans-serif;max-width:760px;margin:0 auto;padding:16px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ccc;padding:6px 4px;text-align:left}.miss td{color:#8a5a00}</style>
<h1>정기 출금 확인표${home === 'dad' ? ' — 아버님 댁' : ''}</h1><p>은행 거래에서 매달 나가는 것을 찾았어요${only4 ? ` (끝 ${esc(only4)} 통장만)` : ''}. 줄마다 맞다/아니다만 골라 주세요. 맞다고 한 것만 앱에 넣어요. 이 파일은 PC 안에만 있어요.</p>
<table><tr><th>무엇</th><th>회사</th><th>언제</th><th>보통 금액</th><th>지난 기록</th><th>맞나요?</th></tr>${rows.join('')}${miss.join('')}</table>
${skipped.length ? `<p>매달이 아니라 표에 안 넣은 것: ${esc(skipped.join(', '))}</p>` : ''}</html>`);
console.log(`항목 ${d.bills.length}개 · 계좌 ${d.accounts.length}개 · 나감 기록 ${d.payments.length}건 → ${out}`);
for (const b of d.bills) console.log(`- ${b.kind} · 매월 ${b.dueDay}일 · ${d.payments.filter(p => p.billId === b.id).length}번 맞음`);
if (skipped.length) console.log(`매달이 아니라 뺀 것: ${skipped.join(', ')}`);

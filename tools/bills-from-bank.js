'use strict';
/*
 * 이 PC 에 받아 둔 은행 거래(server/.data/)의 정기 출금으로 앱 자료(공과금 목록 + 지난 '나감' 기록)를 만든다.
 * 결과 JSON 은 앱 '백업 파일 불러오기'와 같은 모양이다. 실제 금액·가맹점이 들어가므로 저장소 밖에만 쓴다.
 * 실행: node tools/bills-from-bank.js <저장할 경로(.json, 저장소 밖)>
 * 매달 나가는 것만 넣는다(앱이 매달 예정일 기준이라). 2주마다·두 달마다 등은 화면에 이름만 알려 준다.
 */
const fs = require('node:fs');
const path = require('node:path');
const L = require('../app/logic.js');

const out = process.argv[2];
const root = path.join(__dirname, '..');
if (!out || path.resolve(out).startsWith(root)) { console.log('저장소 밖의 저장 경로를 주세요'); process.exit(1); }

const env = /^PLAID_ENV=(\w+)/m.exec(fs.readFileSync(path.join(root, 'server', '.env'), 'utf8'))?.[1] || 'sandbox';
const store = JSON.parse(fs.readFileSync(path.join(root, 'server', '.data', `store-${env}.json`), 'utf8'));
const txs = Object.values(store.tx).map(t => ({ ...t, mask: store.accounts[t.accountId]?.mask || '' }));
const payee = t => L.words(t.merchant || t.name).filter(w => !/\d/.test(w)).slice(0, 3).join(' ');
const title = s => s.replace(/\b\w/g, c => c.toUpperCase());
const KIND = { '전기·가스': null, '집 관리': '집 관리', 수도: '수도', 쓰레기: '쓰레기', 휴대폰: '휴대폰', 인터넷: '인터넷', 보험: '보험', 카드값: '카드값', 대출: '대출', 월세: '집', 구독: '구독' };
const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

const d = { version: 1, sample: false, graceDays: 3, groupBy: 'account', familyNote: '', familyName: '', accounts: [], bills: [], payments: [] };
const ids = {};
for (const [accountId, a] of Object.entries(store.accounts)) {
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

fs.writeFileSync(out, JSON.stringify(d, null, 1));
console.log(`항목 ${d.bills.length}개 · 계좌 ${d.accounts.length}개 · 나감 기록 ${d.payments.length}건 → ${out}`);
for (const b of d.bills) console.log(`- ${b.kind} · 매월 ${b.dueDay}일 · ${d.payments.filter(p => p.billId === b.id).length}번 맞음`);
if (skipped.length) console.log(`매달이 아니라 뺀 것: ${skipped.join(', ')}`);

'use strict';
// 정기 출금 찾기 도구 — 아버님 통장만(--last4), 아버님 댁으로(--home=dad), 확인표. 지어낸 거래만, 결과는 임시 폴더(저장소 밖).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');

test('아버님 통장만 뽑아 아버님 댁 항목·확인표를 만든다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  const tx = {}; let n = 0;
  const add = (acc, date, name, amount, category = '') => { tx[`t${++n}`] = { id: `t${n}`, accountId: acc, date, name, merchant: '', amount, pending: false, category }; };
  for (const m of ['2026-09', '2026-10', '2026-11', '2026-12']) {
    add('dadacc', `${m}-05`, 'GEORGIA POWER BILL', 100 + Number(m.slice(5)), 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY');
    add('dadacc', `${m}-12`, 'GWINNETT WATER', 60, 'RENT_AND_UTILITIES_WATER');
    add('meacc', `${m}-03`, 'XFINITY INTERNET', 80);
  }
  const store = path.join(dir, 'store.json'), out = path.join(dir, 'dad.json');
  fs.writeFileSync(store, JSON.stringify({ tx, accounts: { dadacc: { name: 'Checking', mask: '4321' }, meacc: { name: 'Checking', mask: '1111' } } }));
  execFileSync(process.execPath, [path.join(__dirname, '../tools/bills-from-bank.js'), out, '--last4=4321', '--home=dad', `--store=${store}`]);
  const d = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(d.accounts.map(a => [a.last4, a.home]), [['4321', 'dad']]);
  assert.deepEqual(d.bills.map(b => b.kind).sort(), ['수도', '전기']);
  assert.ok(d.bills.every(b => b.home === 'dad'));
  assert.ok(!JSON.stringify(d).includes('XFINITY'), '대표 통장 거래는 안 들어감');
  const html = fs.readFileSync(path.join(dir, 'dad.html'), 'utf8');
  assert.match(html, /아버님 댁/); assert.match(html, /맞다/);
  assert.match(html, /휴대폰<\/td><td colspan="4">은행에 안 보임 — 12-06 답: 매달 · 카드/);
  assert.match(html, /재산세/);
  assert.ok(!/<td>전기<\/td><td colspan/.test(html), '은행에서 찾은 전기는 빈 칸 줄에 없음');
  fs.rmSync(dir, { recursive: true });
});

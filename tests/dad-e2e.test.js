'use strict';
// 아버님 댁 처음부터 끝까지(2주 플랜 12-30) — 지어낸 자료만.
// PC 앱 양식으로 아버님 댁 계좌·항목을 넣고 → 앱이 PC 서버로 보내는 목록(slimCopy) → 9시 확인이 만드는 결과(build)
// → 자녀 폰 /bills "아버님 댁" 화면(render)까지 이어지는지 본다. 은행 거래는 Plaid 모양 가짜.
const test = require('node:test');
const assert = require('node:assert');
const H = require('./app-harness.js');
const { build, slimCopy } = require('../server/phone-status.js');
const { render } = require('../server/bills-page.js');

const ev = { preventDefault() {} };
const set = (a, o) => { for (const [k, v] of Object.entries(o)) a.run(`document.getElementById(${JSON.stringify(k)}).value = ${JSON.stringify(String(v))}`); };
function fill(a, f) {
  const d = { k: '', v: '', ac: '', cad: 'm', mo: '', an2: '', dd: '', lo: '', m: '', hi: '', lb: '', bm: '', ...f };
  set(a, d);
  a.els.f.onsubmit(ev);
}

test('아버님 댁: 앱에서 처음 넣기 → 자녀 폰 화면까지', () => {
  const a = H('2027-01-06');
  // 대표 댁에 항목이 이미 있는 상태(섞이지 않는지 보려고)
  a.run("db=withHomes(emptyData()); db.accounts=[{id:'m1',home:'me',name:'생활비 통장',last4:'1111'}];"
    + "db.bills.push({id:'mb',vendor:'Xfinity',kind:'인터넷',accountId:'m1',home:'me',method:'auto',dueDay:3,amountMin:'',amountMax:'',active:true,since:'2027-01',addedOn:'2027-01-01'});");
  a.run("db.home='dad'; screenBill('new')"); // 설정에서 "아버님 댁"을 고른 것과 같음
  assert.match(a.view(), /아버님 댁에 계좌가 아직 없어요/);
  set(a, { an: '아버님 통장', ab: '', a4: '4321' });
  a.els.fa.onsubmit(ev);
  const ac = a.run("db.accounts.find(x => x.home === 'dad').id");
  // 12-06 답대로: 전기(매달·자동이체), 휴대폰(매달·카드), 재산세(해마다)
  fill(a, { k: '전기', v: 'Georgia Power', ac, dd: 5, lo: 120, m: 'auto' });
  a.run("screenBill('new')"); fill(a, { k: '휴대폰', v: 'T-Mobile', ac, dd: 20, m: 'card' });
  a.run("screenBill('new')"); fill(a, { k: '재산세', v: 'Gwinnett County', ac, cad: 'y', mo: 10, dd: 15, m: 'auto' });
  assert.equal(a.run("db.bills.filter(b => b.home === 'dad').length"), 3);

  // 아버님 댁 이번 달 화면(PC)
  a.run('screenMonth(thisMonth())');
  const pc = a.view();
  assert.match(pc, /전기/); assert.match(pc, /휴대폰/); assert.match(pc, /곧 나갈 가끔 돈/);
  assert.ok(!pc.includes('인터넷'), '대표 댁 항목이 아버님 댁에 섞이지 않음');

  // PC → 서버로 가는 목록 → 9시 확인 결과 (아버님 통장 끝 4321 에서 Georgia Power 가 나감)
  const copy = slimCopy(JSON.parse(a.run('JSON.stringify(db)')));
  const txs = [{ id: 't1', accountId: 'pa', date: '2027-01-05', name: 'GEORGIA POWER BILL PAY', merchant: '', amount: 118.4, pending: false, mask: '4321', category: '' }];
  const st = { ...build(copy, txs, '2027-01-06'), bankOk: true, at: '2027-01-06T14:00:00Z' };
  const dadItems = st.items.filter(i => i.homeId === 'dad');
  assert.deepEqual(dadItems.map(i => [i.name, i.key]).sort(), [['전기', 'paid'], ['휴대폰', 'wait']]);
  assert.ok(st.items.find(i => i.homeId === 'me').key !== 'paid', '대표 댁 인터넷은 아버님 거래로 나감이 되지 않음');

  // 자녀 폰 /bills ?home=dad
  const phone = render(st, { home: 'dad' });
  assert.match(phone, /아버님 댁/);
  assert.match(phone, /늦은 것 없어요/);
  assert.match(phone, /전기/); assert.match(phone, /휴대폰/); assert.match(phone, /재산세/);
  assert.ok(!/Xfinity|인터넷/.test(phone.replace(/<a [^>]*>[^<]*<\/a>/g, '')), '아버님 댁 화면에 대표 댁 항목 없음');
  assert.ok(!/4321|118/.test(phone), '폰 이번 달 화면에 계좌 끝자리·금액 없음');
});

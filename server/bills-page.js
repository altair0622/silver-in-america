'use strict';
/*
 * 폰 결과 페이지(/bills) — phone-status.json(server/phone-status.js 가 만든 것)을 큰 글씨 HTML 한 장으로.
 * 금액·계좌번호는 결과 파일에 처음부터 없다. 스크립트 없이 서버에서 그린다.
 */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// '12월 17일 오전 9시' — Node 의 ko-KR 은 'AM 9:00' 으로 나와 직접 만든다(서연 12-17)
const when = iso => {
  const d = new Date(iso); if (isNaN(d)) return '';
  const h = d.getHours(), m = d.getMinutes();
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`;
};

const STYLE = `:root { --bg:#fff; --surface:#f5f6f8; --text:#1b1d21; --muted:#5f6670; --accent:#2f6fde; --ok:#1e6b3a; --bad:#a1261b; --warn:#8a5a00; color-scheme: light dark; font-size:18px; }
@media (prefers-color-scheme: dark) { :root { --bg:#121316; --surface:#1c1e22; --text:#eceef2; --muted:#a3a9b3; --accent:#5b8ff0; --ok:#8fd6a4; --bad:#ff9b8f; --warn:#f0c674; } }
* { box-sizing:border-box; } body { margin:0; background:var(--bg); color:var(--text); font:1rem/1.6 system-ui, sans-serif; word-break:keep-all; }
main { max-width:560px; margin:0 auto; padding:24px 16px 40px; } h1 { font-size:1.6rem; line-height:1.3; margin:0 0 6px; } h2 { font-size:1.15rem; margin:28px 0 8px; }
p { margin:0 0 16px; } .muted { color:var(--muted); } .bad { color:var(--bad); } .ok { color:var(--ok); }
.sum { display:flex; gap:8px; flex-wrap:wrap; margin:0 0 16px; } .sum span { background:var(--surface); border-radius:8px; padding:6px 12px; font-weight:600; }
ul { list-style:none; margin:0; padding:0; } li { background:var(--surface); border-radius:12px; padding:14px 16px; margin:0 0 10px; display:flex; gap:12px; align-items:flex-start; justify-content:space-between; }
li b { display:block; font-size:1.15rem; } li .co { display:block; font-weight:600; } li .d { display:block; color:var(--muted); font-size:.95rem; }
.badge { white-space:nowrap; font-weight:700; } .k-paid .badge { color:var(--ok); } .k-wait .badge { color:var(--muted); } .k-missed .badge, .k-missed b { color:var(--bad); } .k-pick .badge { color:var(--warn); }
.alert { border:3px solid var(--bad); border-radius:14px; padding:16px; margin:0 0 20px; } .alert .big { color:var(--bad); }
.calm { border:2px solid var(--ok); border-radius:14px; padding:16px; margin:0 0 20px; } .calm .big { color:var(--ok); } .alert p:last-of-type, .calm p:last-child { margin-bottom:8px; }
.big { font-size:1.35rem; font-weight:800; margin:0 0 6px; }
details { margin:24px 0 0; } summary { font-size:1.1rem; font-weight:700; padding:12px 0; cursor:pointer; } details ul { margin-top:8px; }
.home { display:inline-block; font-size:.85rem; font-weight:700; color:var(--accent); margin-bottom:2px; }
.why { display:block; margin-top:4px; font-size:.95rem; }
.box { background:var(--surface); border-radius:12px; padding:14px 16px; } a { color:var(--accent); }`;

function page(title, body) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="icon" href="icon-192.png"><style>${STYLE}</style></head>
<body><main>${body}</main></body></html>`;
}

function render(st) {
  if (!st) {
    return page('이번 달 공과금', `<h1>이번 달 공과금</h1><p>아직 결과가 없어요.</p>
<p class="muted">PC의 Chrome에서 공과금 앱(은행 기능 켜진 것)을 한 번 열면 다음부터 여기에 보여요.</p><p><a href="./">← 알림 페이지</a></p>`);
  }
  const [y, m] = st.month.split('-');
  const c = st.counts;
  // 집이 둘 이상 섞여 있으면 카드마다 어느 집인지 작게(대표 12-17 가정 나누기)
  const many = new Set([...st.items, ...(st.later || [])].map(i => i.home || '')).size > 1;
  const tag = i => many && i.home ? `<span class="home">${esc(i.home)}</span>` : '';
  const row = i => `<li class="k-${esc(i.key)}"><div>${tag(i)}<b>${esc(i.name)}</b>${i.name.includes(i.vendor) ? '' : `<span class="co">${esc(i.vendor)}</span>`}<span class="d">${esc(i.detail)}</span>${i.reason ? `<span class="why">왜? ${esc(i.reason)}</span>` : ''}</div><span class="badge">${esc(i.label)}</span></li>`;
  const of = k => st.items.filter(i => i.key === k);
  let h = `<h1>${Number(y)}년 ${Number(m)}월 공과금</h1>`;
  if (!st.bankOk) h += '<p class="bad"><b>오늘은 은행을 확인하지 못했어요.</b> 아래는 마지막으로 받은 자료예요.</p>';
  // 제일 중요한 것: 나갔어야 하는데 안 나간 것 (12-16 대표)
  if (c.missed) {
    h += `<div class="alert"><p class="big">! 나갔어야 하는데 안 나감 ${c.missed}개</p><p>예정일이 지났는데 은행에서 안 보여요. 은행 앱이나 PC 앱에서 확인해 주세요.</p><ul>${of('missed').map(row).join('')}</ul></div>`;
  } else if (st.items.length) {
    h += '<div class="calm"><p class="big">✓ 늦은 것 없어요</p><p>예정일이 지났는데 안 나간 건 없어요.</p></div>';
  }
  if (c.pick) h += `<h2>확인해 주세요</h2><ul>${of('pick').map(row).join('')}</ul>`;
  const rest = [...of('wait'), ...of('paid')];
  if (rest.length) {
    h += `<details><summary>나머지 ${rest.length}개 보기 <span class="muted">(아직 ${c.wait} · 나감 ${c.paid})</span></summary><ul>${rest.map(row).join('')}</ul></details>`;
  }
  if (!st.items.length) h += '<p class="muted">이번 달에 낼 항목이 없어요.</p>';
  if (st.later?.length) {
    h += '<h2>곧 나갈 가끔 돈</h2><ul>' + st.later.map(i => `<li class="k-wait"><div>${tag(i)}<b>${esc(i.name)}</b>${i.name.includes(i.vendor) ? '' : `<span class="co">${esc(i.vendor)}</span>`}</div><span class="badge">다음: ${esc(i.next)}</span></li>`).join('') + '</ul>';
  }
  h += `<div class="box muted" style="margin-top:24px"><p>보기만 하는 페이지예요. 고치는 건 PC 앱에서 해요.</p>
<p>결과 만든 때: ${esc(when(st.at))} · 은행 자료 받은 때: ${esc(st.bankAt ? when(st.bankAt) : '모름')}</p><p>PC가 매일 오전 9시에 새로 만들어요. PC가 꺼져 있으면 이 페이지도 안 열려요.</p></div>`;
  h += '<p style="margin-top:16px"><a href="./">← 알림 페이지</a></p>';
  return page('이번 달 공과금', h);
}

module.exports = { render };

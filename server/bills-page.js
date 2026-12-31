'use strict';
const L = require('../app/logic.js');
const A = require('./alerts.js');
const C = require('./card-alerts.js');
/*
 * 폰 결과 페이지(/bills) — phone-status.json(server/phone-status.js 가 만든 것)을 큰 글씨 HTML 한 장으로.
 * 계좌번호·거래 이름은 결과 파일에 처음부터 없다. 금액은 '앞으로 1년'에만(Tailscale 안에서만 열림 — 지안 12-17).
 * 스크립트 없이 서버에서 그린다(보기만 하는 페이지). 고르기는 주소 뒤 ?home=…&y=…&m=… 링크로.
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
.bilt-say { font-size:1.6rem; font-weight:800; margin:12px 0 4px; line-height:1.3; } .bilt-say.k-paid { color:var(--ok); } .amt-blue { color:var(--accent); }
.bar-top { text-align:right; font-weight:700; margin:14px 0 4px; }
.bar { display:flex; height:28px; border-radius:8px; background:var(--surface); border:2px solid var(--muted); overflow:hidden; margin:0 0 12px; }
.bar .seg { display:block; height:100%; } .s-paid { background:var(--accent); } .s-own { background:var(--ok); } .s-rest { background:var(--surface); border:2px solid var(--muted); }
.s-soon { background:repeating-linear-gradient(135deg, var(--accent) 0 5px, transparent 5px 10px); opacity:.55; }
.ln-h { font-weight:700; margin:16px 0 2px; } .tl, .sl { margin:0 4px; } .ln-top, .sl-labs { position:relative; } .ln-top { height:1.7em; }
.ln-lab, .sl-lab { position:absolute; top:0; transform:translateX(calc(-1 * var(--p))); white-space:nowrap; font-weight:700; } .ln-lab.ok { color:var(--ok); }
.tl-track, .sl-track { position:relative; height:14px; border-radius:7px; background:color-mix(in srgb, var(--muted) 28%, transparent); }
.tl-past { position:absolute; left:0; top:0; bottom:0; border-radius:7px; background:var(--muted); }
.tl-home, .tl-sw { background:#e0a000; } .tl-home { position:absolute; top:3px; bottom:3px; border-radius:3px; } .tl-sw { display:inline-block; width:14px; height:14px; vertical-align:-2px; margin-right:4px; }
.tl-dot, .tl-hit { position:absolute; top:50%; width:22px; height:22px; margin-top:-11px; border-radius:50%; transform:translateX(calc(-1 * var(--p))); }
.tl-dot { background:var(--muted); border:4px solid var(--bg); box-shadow:0 0 0 2px var(--muted); } .tl-hit { width:14px; height:14px; margin-top:-7px; background:var(--ok); border:2px solid var(--bg); }
.tl-ends { display:flex; justify-content:space-between; margin-top:8px; line-height:1.25; } .tl-ends span { display:flex; flex-direction:column; } .tl-ends span:last-child { text-align:right; }
.tl-ends small, .sl-lab small { color:var(--muted); font-size:.85rem; font-weight:400; } .tl-note { margin:8px 0 4px; color:var(--muted); }
.sl-track { display:flex; gap:2px; overflow:visible; } .sl-track .seg { height:100%; border:0; border-radius:0; margin:0; overflow:visible; } .sl-track .seg:first-child { border-radius:7px 0 0 7px; } .sl-track .seg.end { border-radius:0 7px 7px 0; } .sl-track .seg:first-child.end { border-radius:7px; }
.sl-tick { position:absolute; top:-6px; bottom:-6px; width:3px; background:var(--text); border-radius:2px; transform:translateX(calc(-1 * var(--p))); }
.sl-labs { height:4.1em; margin:8px 0 10px; } .sl-lab { display:flex; flex-direction:column; align-items:center; line-height:1.2; font-size:.95rem; }
.leg { display:flex; align-items:center; gap:10px; font-size:1.1rem; margin:8px 0; } .leg b { margin-left:auto; white-space:nowrap; }
.sw { width:18px; height:18px; border-radius:4px; flex:none; }
.kv { border-top:1px solid var(--muted); margin-top:12px; padding-top:6px; } .kv div { display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; font-size:1.05rem; margin:8px 0; } .kv .ok { color:var(--ok); } .tier { border-top:1px solid var(--muted); margin-top:12px; padding-top:8px; } .tier .tier-next { display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; font-size:1.1rem; margin:6px 0; } .tier small { display:block; color:var(--muted); font-size:.92rem; } .tier .ok { color:var(--ok); } details.tiers summary { font-weight:700; margin:10px 0 4px; cursor:pointer; } details.tiers ul { list-style:none; padding:0; margin:0; } details.tiers li { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; border:1px solid var(--muted); border-radius:10px; padding:10px 12px; margin:8px 0; } details.tiers li.here { border:2px solid var(--ok); } details.tiers li.next { border:2px solid var(--accent); } .kv small { flex-basis:100%; color:var(--muted); font-size:.92rem; margin-top:-6px; } .kv small.bad { color:var(--bad); }
.bilt details { margin-top:12px; } .bilt summary { font-size:1.1rem; font-weight:700; cursor:pointer; padding:8px 0; }
.bilt h3 { display:flex; justify-content:space-between; font-size:1.05rem; margin:12px 0 4px; }
ul.bl { list-style:none; padding:0; margin:0; } ul.bl li { display:flex; justify-content:space-between; gap:10px; padding:6px 0 6px 12px; border-top:1px solid var(--muted); }
ul.bl li small { color:var(--muted); display:block; } .bilt .dim { color:var(--muted); } ul.bl li.soon { color:var(--muted); } ul.bl .n, .bilt h3 .n { white-space:nowrap; }
.bilt { border:2px solid var(--accent); border-radius:14px; padding:16px; margin:0 0 20px; background:var(--surface); } .bilt .big { font-size:1.15rem; } .bilt ul { margin:8px 0; }
details { margin:24px 0 0; } summary { font-size:1.1rem; font-weight:700; padding:12px 0; cursor:pointer; } details ul { margin-top:8px; }
.home { display:inline-block; font-size:.85rem; font-weight:700; color:var(--accent); margin-bottom:2px; }
.why { display:block; margin-top:4px; font-size:.95rem; }
.ask { border:2px solid #d9b25a; border-radius:14px; padding:16px; margin:0 0 20px; scroll-margin-top:12px; } .ask .w { color:var(--warn); font-weight:800; font-size:1.1rem; margin:0 0 6px; }
.ask-one + .ask-one { border-top:1px solid var(--muted); padding-top:12px; margin-top:12px; } .ask .big { font-size:1.7rem; margin:4px 0 0; } .ask .ad { font-size:1.1rem; font-weight:600; margin:0 0 8px; } .ask .why2 { margin:0; line-height:1.55; } .ask .why2 small { color:var(--muted); font-size:.92rem; }
.box { background:var(--surface); border-radius:12px; padding:14px 16px; } a { color:var(--accent); }
.seg { display:flex; gap:0; border:2px solid var(--accent); border-radius:12px; overflow:hidden; margin:0 0 14px; }
.seg a { flex:1; text-align:center; padding:12px 6px; font-weight:700; text-decoration:none; color:var(--accent); }
.seg a.on { background:var(--accent); color:var(--bg); }
.lead { font-size:1.1rem; font-weight:700; }
.ycols { display:grid; grid-template-columns:repeat(12, minmax(0, 1fr)); gap:2px; border-bottom:2px solid var(--muted); }
.ycol { display:flex; flex-direction:column; align-items:stretch; min-width:0; text-decoration:none; color:inherit; border-radius:4px; }
.ycol.on { outline:2px solid var(--accent); background:var(--surface); }
.ybar-area { display:flex; flex-direction:column; justify-content:flex-end; align-items:center; }
.ylab { display:flex; flex-direction:column; align-items:center; font-size:.72rem; line-height:1.15; margin-bottom:3px; white-space:nowrap; }
.yname { writing-mode:vertical-rl; text-orientation:mixed; font-weight:600; margin-bottom:3px; max-height:120px; overflow:hidden; }
.yb { display:block; width:78%; border-radius:4px 4px 0 0; background:var(--yc); }
.ystack { display:flex; flex-direction:column-reverse; width:78%; } .ystack .yb { width:100%; border-radius:0; border-top:2px solid var(--bg); } .ystack .yb:last-child { border-radius:4px 4px 0 0; }
.ym { text-align:center; font-weight:700; font-size:.9rem; padding-top:2px; line-height:1.15; white-space:nowrap; } .ym small { display:block; font-size:.7rem; font-weight:600; color:var(--muted); }
:root { --y-home:#257de0; --y-loan:#00b894; --y-bills:#6a4ce2; --y-big:#f47230; }
@media (prefers-color-scheme: dark) { :root { --y-home:#338ced; --y-loan:#00a888; --y-bills:#9887ef; --y-big:#e76624; } }
.yg-home { --yc:var(--y-home); } .yg-loan { --yc:var(--y-loan); } .yg-bills { --yc:var(--y-bills); } .yg-big { --yc:var(--y-big); }
.ylegend { display:flex; flex-wrap:wrap; gap:6px 14px; } .ylegend i, .ydetail i { display:inline-block; width:14px; height:14px; border-radius:3px; background:var(--yc); vertical-align:-2px; margin-right:4px; }
body { padding-bottom:84px; }
${L.SIX_CSS}
.tabs { position:fixed; left:0; right:0; bottom:0; display:flex; background:var(--surface); border-top:1px solid var(--muted); z-index:5; }
.tabs a { flex:1; text-align:center; padding:16px 4px 18px; font-size:1.05rem; font-weight:700; text-decoration:none; color:var(--muted); }
.tabs a.on { color:var(--accent); box-shadow:inset 0 3px 0 var(--accent); }
.twrap { overflow-x:auto; } table.amt { border-collapse:collapse; width:100%; font-size:.85rem; }
.amt th, .amt td { padding:6px 4px; border-bottom:1px solid var(--surface); text-align:right; white-space:nowrap; }
.amt th:first-child { text-align:left; white-space:normal; min-width:6.5em; position:sticky; left:0; background:var(--bg); z-index:1; } .amt th small { display:block; color:var(--muted); font-weight:400; } .amt td small { display:block; color:var(--muted); font-weight:400; font-size:.75rem; } .amt td small.chk { color:var(--warn); font-weight:700; }
.amt tr.grp th, .amt tr.grp td { background:var(--surface); text-align:left; padding-top:8px; } .amt tfoot td, .amt tfoot th { font-weight:800; border-top:2px solid var(--muted); }
.amt .c-none { color:var(--muted); } .amt .c-missed { color:var(--bad); font-weight:700; } .amt .c-wait { color:var(--muted); }
.ydetail { background:var(--surface); border-radius:10px; padding:10px 12px; margin:12px 0; line-height:1.7; } .ydetail span { white-space:nowrap; margin-right:10px; }`;

function page(title, body) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="icon" href="icon-192.png"><link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icon-192.png"><meta name="theme-color" content="#1f5e4b"><style>${STYLE}</style></head>
<body><main>${body}</main></body></html>`;
}

const GROUPS = [['home', '집'], ['loan', '대출·카드'], ['bills', '공과금·기타'], ['big', '가끔 큰돈']];
const whole = n => `$${Math.round(n).toLocaleString('en-US')}`;
const short = n => n >= 1000 ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `$${Math.round(n)}`;
const mLabel = (ym, first) => `<small>${ym.endsWith('-01') && ym !== first ? ym.slice(0, 4) : '&nbsp;'}</small>${Number(ym.slice(5))}`;

// 앞으로 6개월 — PC 앱 '지난 기록' 맨 위와 같은 그림(logic.js sixHtml). 전부 보기가 왼쪽·기본, 큰돈만은 선택(대표 12-30 B안).
// 위 상자 = 고른 달 자세히(처음엔 이번 달), 아래 = 여섯 달 세로 막대. 막대를 누르면(링크) 상자가 그 달로
function yearHtml(yr, link, view, pickM) {
  if (!yr || !yr.rows?.length) return '';
  if (!yr.rows.some(r => Object.values(r.g).some(v => v > 0)) && !yr.noAmt?.length) return '<h2 id="year">앞으로 6개월</h2><p class="muted">이 집에는 아직 항목이 없어요. PC 앱에서 넣으면 여기에도 보여요.</p>';
  // 금액을 하나도 안 적었으면 $0 대신 안내, 일부만이면 적은 것만 더했다고(태오 12-26)
  const anyAmt = yr.rows.some(r => (r.t ?? Object.values(r.g).reduce((t, v) => t + v, 0)) > 0);
  const big = view === 'big';
  let h = '<h2 id="year">앞으로 6개월</h2>' + (anyAmt ? `<div class="seg"><a class="${big ? '' : 'on'}" href="${link({ y: null, m: null })}#year">전부 보기</a><a class="${big ? 'on' : ''}" href="${link({ y: 'big', m: null })}#year">큰돈만</a></div>` : '');
  if (!anyAmt) return h + '<p class="lead">보통 금액을 적으면 한 달에 얼마인지 보여 드려요.</p>';
  if (yr.noAmt?.length) h += `<p class="lead">적어 둔 것만 더해 매달 약 ${whole(yr.avg)} <span class="muted" style="font-size:.85rem">(앞으로 1년, 매달 나가는 항목의 한 달 평균)</span></p>`;
  else if (big) h += `<p class="lead">매달 나가는 돈은 한 달에 약 ${whole(yr.avg)} <span class="muted" style="font-size:.85rem">(앞으로 1년 평균)</span></p>`;
  const rows = yr.rows.map(r => ({ ym: r.ym, g: r.g, bigs: r.bigs || (r.bigNames || []).map(name => ({ name })) }));
  const col = (i, inner, on, label) => `<a class="m-col${on ? ' on' : ''}" href="${link({ y: big ? 'big' : null, m: i })}#year" aria-label="${esc(label)}">${inner}</a>`;
  h += L.sixHtml(rows, view, esc, col, pickM ?? 0);
  h += '<p class="muted" style="font-size:.9rem;margin-top:8px">막대를 누르면 위 상자가 그 달로 바뀌어요. 최근 세 번 나간 금액의 가운데 값으로 셈한 예상이에요(기록이 없으면 적어 둔 금액).</p>';
  if (yr.noAmt?.length) h += `<p class="muted" style="font-size:.9rem">금액을 안 적어서 막대에 안 넣은 항목: ${esc(yr.noAmt.join(', '))}</p>`;
  return h;
}

// q: 주소 뒤 고르기(URLSearchParams 또는 {}) — home(집), y(big/all), m(전부 보기에서 고른 달 0~11)
function render(st, q, bilt) {
  const get = k => (q && typeof q.get === 'function' ? q.get(k) : q?.[k]) ?? null;
  if (!st) {
    return page('이번 달 공과금', `<h1>이번 달 공과금</h1><p>아직 결과가 없어요.</p>
<p class="muted">PC의 Chrome에서 공과금 앱(은행 기능 켜진 것)을 한 번 열면 다음부터 여기에 보여요.</p><p><a href="./">← 알림 페이지</a></p>`);
  }
  // (위 st 가 없을 때는 고르기도 없다)
  const [y, m] = st.month.split('-');
  // 우리 집 / 아버님 댁 고르기(대표 12-17 — PC 앱 맨 위와 같은 것). 옛 결과 파일(homes 없음)은 전부 한 번에
  const homes = Array.isArray(st.homes) ? st.homes : [];
  const home = homes.find(x => x.id === get('home'))?.id || homes[0]?.id || null;
  const view = get('y') === 'big' ? 'big' : 'all'; // 주소에 y 가 없으면 전부 보기(대표 12-30)
  const pickM = /^[0-5]$/.test(get('m') || '') ? Number(get('m')) : null; // 여섯 달 중 고른 달
  // 아래 탭 셋(대표 12-17 "PC 앱 아래 탭 3개, 폰에서도") — 이번 달 / 지난 기록 / 설정(보기만)
  const tab = ['history', 'list'].includes(get('tab')) ? get('tab') : 'now';
  const link = over => { const p = { tab: tab === 'now' ? null : tab, home, y: view, ...over }; return '?' + Object.entries(p).filter(([, v]) => v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&amp;'); };
  const mine = i => !home || !i.homeId || i.homeId === home;
  st = { ...st, items: st.items.filter(mine), later: (st.later || []).filter(mine), prevMissed: (st.prevMissed || []).filter(mine) };
  const c = { paid: 0, pick: 0, wait: 0, missed: 0, check: 0 };
  for (const i of st.items) c[i.before ? 'check' : i.key]++; // 앱에 넣기 전 날짜는 '아직'이 아니라 '확인'(태오 12-26)
  // 집이 둘 이상 섞여 있으면 카드마다 어느 집인지 작게(대표 12-17 가정 나누기)
  const many = !home && new Set([...st.items, ...(st.later || [])].map(i => i.home || '')).size > 1;
  const tag = i => many && i.home ? `<span class="home">${esc(i.home)}</span>` : '';
  const row = i => `<li class="k-${esc(i.key)}"><div>${tag(i)}<b>${esc(i.name)}</b>${i.name.includes(i.vendor) ? '' : `<span class="co">${esc(i.vendor)}</span>`}<span class="d">${esc(i.detail)}</span>${i.reason ? `<span class="why">왜? ${esc(i.reason)}</span>` : ''}</div><span class="badge">${esc(i.label)}</span></li>`;
  const of = k => st.items.filter(i => i.key === k);
  let h = '';
  if (homes.length > 1) h += '<div class="seg">' + homes.map(x => `<a class="${x.id === home ? 'on' : ''}" href="${link({ home: x.id, m: null })}">${esc(x.name)}</a>`).join('') + '</div>';
  if (tab === 'history') return page('지난 기록', h + historyHtml(st, home, link, view, pickM) + foot(st));
  if (tab === 'list') return page('설정', h + listHtml(st, home) + foot(st));
  h += `<h1>${Number(y)}년 ${Number(m)}월 공과금</h1>`;
  if (!st.bankOk) h += '<p class="bad"><b>오늘은 은행을 확인하지 못했어요.</b> 아래는 마지막으로 받은 자료예요.</p>';
  if (st.earOk === false) h += '<p class="bad"><b>카드·통장 확인에 문제가 있어요.</b> 평소와 다른 돈 알림이 제대로 울리는지 살펴보는 중이에요.</p>'; // 귀 확인 실패(지안 12-31), 평소에는 아무것도 안 더함
  h += alertsHtml(st, home, homes, link);
  // 제일 중요한 것: 나갔어야 하는데 안 나간 것 (12-16 대표)
  if (c.missed) {
    h += `<div class="alert"><p class="big">! 나갔어야 하는데 안 나감 ${c.missed}개</p><p>예정일이 지났는데 은행에서 안 보여요. 은행 앱이나 PC 앱에서 확인해 주세요.</p><ul>${of('missed').map(row).join('')}</ul></div>`;
  } else if (st.items.length) {
    h += '<div class="calm"><p class="big">✓ 늦은 것 없어요</p><p>예정일이 지났는데 안 나간 건 없어요.</p></div>';
  }
  // 지난 달 안 나감 한 줄(지안 12-29) — 0건이면 안 보임
  if (st.prevMissed.length) h += `<p class="bad"><a href="${link({ tab: 'history', m: null })}">! 지난 달 안 나감 ${st.prevMissed.length} — 눌러서 보기</a> <span class="muted">(${st.prevMissed.map(i => esc(i.name)).join(', ')})</span></p>`;
  // Bilt 카드 챙기기 — 대표 댁에만(지안 12-30). 아버님 댁·설정이 없으면 안 나옴
  if (bilt && (!home || home === homes[0]?.id)) h += biltHtml(bilt, st.items.filter(i => /bilt/i.test(`${i.vendor} ${i.name}`)));
  if (c.pick) h += `<h2>확인해 주세요</h2><ul>${of('pick').map(row).join('')}</ul>`;
  const rest = [...of('wait'), ...of('paid')];
  if (rest.length) {
    h += `<details><summary>나머지 ${rest.length}개 보기 <span class="muted">(아직 ${c.wait}${c.check ? ` · 확인 ${c.check}` : ''} · 나감 ${c.paid})</span></summary><ul>${rest.map(row).join('')}</ul></details>`;
  }
  if (!st.items.length) h += '<p class="muted">이번 달에 낼 항목이 없어요.</p>';
  if (st.later?.length) {
    h += '<h2>곧 나갈 가끔 돈</h2><ul>' + st.later.map(i => `<li class="k-wait"><div>${tag(i)}<b>${esc(i.name)}</b>${i.name.includes(i.vendor) ? '' : `<span class="co">${esc(i.vendor)}</span>`}</div><span class="badge">다음: ${esc(i.next)}</span></li>`).join('') + '</ul>';
  }
  if (st.years && home) h += `<p class="muted" style="margin-top:20px">앞으로 6개월·달별 금액은 아래 <a href="${link({ tab: 'history', m: null })}">지난 기록</a>에 있어요.</p>`;
  return page('이번 달 공과금', h + foot(st));

  function foot(st) {
    let h = `<div class="box muted" style="margin-top:24px"><p>보기만 하는 페이지예요. 고치는 건 PC 앱에서 해요. 목록은 PC 앱을 열 때 새로 보내져요.</p>
<p>결과 만든 때: ${esc(when(st.at))} · 은행 자료 받은 때: ${esc(st.bankAt ? when(st.bankAt) : '모름')}</p><p>PC가 매일 오전 9시에 새로 만들어요. PC가 꺼져 있으면 이 페이지도 안 열려요.</p></div>`;
    h += '<p style="margin-top:16px"><a href="./">← 알림 페이지</a></p>';
    // 아래 탭(PC 앱과 같은 이름·순서). 링크라 스크립트가 없어도 된다
    const t = (k, label) => `<a class="${tab === k ? 'on' : ''}" href="${link({ tab: k === 'now' ? null : k, m: null })}"${tab === k ? ' aria-current="page"' : ''}>${label}</a>`;
    return h + `<nav class="tabs" aria-label="화면">${t('now', '이번 달')}${t('history', '지난 기록')}${t('list', '설정')}</nav>`;
  }
}

// 평소와 다른 돈 — 알림을 누르면 오는 곳(#alerts). 어느 돈인지(날짜·가게·금액)와 왜 알렸는지(12-31 지안, 예시 그림 오른쪽).
// 최근 14일, 고른 집 것만(집을 모르는 통장은 모든 집에). 금액을 안 보기로 한 집(homes[].amounts === false)은 '큰돈'
const ALERT_DAYS = 14;
function alertsHtml(st, home, homes, link) {
  const from = L.addDays(st.today, -ALERT_DAYS);
  const recent = (Array.isArray(st.alerts) ? st.alerts : []).filter(e => e && e.date >= from && e.date <= st.today);
  const here = recent.filter(e => !home || !e.homeId || e.homeId === home), other = recent.filter(e => home && e.homeId && e.homeId !== home);
  let h = '';
  if (here.length) {
    const hide = homes.find(x => x.id === home)?.amounts === false;
    h += `<section class="ask" id="alerts"><p class="w">! 한번 여쭤보세요 — 평소와 다른 돈 ${here.length}건</p>` + here.map(e => `<div class="ask-one">
<p class="big">${hide ? '큰돈' : esc(usd(e.amount))}</p><p class="ad">${esc(dl(e.date))} · ${e.card ? '신용카드 · ' : ''}${esc(e.check ? '수표' : e.name || '이름 없음')}${!home && e.home ? ` <span class="home">${esc(e.home)}</span>` : ''}</p>
<p class="why2"><b>왜 알려 드렸나</b><br>${(e.card ? C.cardReasonText(e.reasons || []).concat('모르는 결제면 카드 뒤 번호로 카드 회사에 전화하세요. 카드는 이의 제기를 할 수 있어요.') : hide ? A.reasonText(e.reasons || [], e.check, A.DEFAULTS, true) : e.why || []).map(esc).join('<br>')}<br>사기라는 뜻은 아니에요. 아시는 돈이면 그냥 넘기셔도 돼요.${hide ? '<br><small>이 집은 금액을 안 보기로 했어요.</small>' : ''}</p></div>`).join('') + '</section>';
  }
  for (const x of homes.filter(x => other.some(e => e.homeId === x.id))) {
    h += `<p class="muted"><a href="${link({ home: x.id, m: null })}#alerts">${esc(x.name)}에도 평소와 다른 돈 ${other.filter(e => e.homeId === x.id).length}건 — 보기</a></p>`;
  }
  return h;
}

// Bilt 한 칸: 마감일·남은 날, 생활비, 집 대출, 누가 언제 확인했나. 확인이 오래됐으면 ✓ 대신 '다시 확인 필요'
const BL = { ok: ['paid', '✓ 됨'], tight: ['pick', '아슬'], short: ['missed', '모자람'], unknown: ['wait', '모름'] };
const BH = { posted: ['paid', '✓ 찍힘'], waiting: ['wait', '아직'], unknown: ['wait', '모름'] };
const dl = d => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
const r2c = n => Math.round(n * 100) / 100;
const usd = n => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// 생활비에 안 들어가는 줄을 우리말로(대표 12-30). 납부는 − 대신 '냈음'
const isLateFee = l => /LATE/i.test(l.name || '') && !/REVERSAL|REFUND|CREDIT/i.test(l.name || '') && l.amount > 0;
const isLateBack = l => /LATE/i.test(l.name || '') && (/REVERSAL|REFUND|CREDIT/i.test(l.name || '') || l.amount < 0);
function outName(l) {
  const n = String(l.name || ''), abs = usd(Math.abs(l.amount));
  if (l.kind === 'payment' || (l.kind === 'pending' && l.amount < 0)) return { name: /AUTOPAY/i.test(n) ? '카드값 자동 납부' : '카드값 납부', note: l.kind === 'pending' ? '처리 중' : '✓ 냄', amt: `${abs} 냈음` };
  if (/INTEREST/i.test(n)) return l.amount < 0 ? { name: '이자 돌려받음', note: '', amt: abs } : { name: '이자', note: '다음 카드값에 더해짐', amt: abs };
  if (isLateBack(l)) return { name: '연체료 취소', note: '돌려받음', amt: abs };
  if (isLateFee(l)) return { name: '연체료', note: '카드값에 더해짐', amt: abs };
  if (l.kind === 'fee') return { name: l.amount < 0 ? '수수료 돌려받음' : '수수료', note: l.amount < 0 ? '' : '카드값에 더해짐', amt: abs };
  if (l.kind === 'excluded') return { name: n, note: '포인트·생활비 안 되는 지출', amt: abs };
  if (l.kind === 'review') return { name: n, note: '애매함 — 재윤 확인', amt: abs };
  return { name: n, note: '확인이 필요한 줄', amt: abs };
}

// 금액 화면(대표 12-30 "막대, 누르면 목록"): 대표 댁에서만, server/.data/bilt-view.json money 가 켜졌을 때만. d = bilt-detail.json
// 집 대출 포인트 계단(대표 12-30 B안). 기준 = 맨 위 결론과 같은 25% 기준(d.line)을 비율대로, 안전한 돈(d.safe = 찍힌 생활비 − 기다리는 환불)과 비교.
// 기준에 정확히 닿아도 통과. 더 쓸 돈은 센트 올림
function tierStep(d) {
  const t = d.tiers;
  if (!t || !(d.line > 0)) return null;
  const ceil = n => Math.ceil(Math.round(n * 1e6) / 1e4) / 100;
  const lowest = t.steps[0].pct;
  const home = d.housing > 0 ? d.housing : d.base;
  const pts = m => Math.floor(home * m);
  const rows = t.steps.map(s => { const line = (d.line * s.pct) / 25; const need = Math.max(0, ceil(line - d.safe)); return { ...s, line, need, reached: d.safe >= line - 1e-9, points: pts(s.multiplier) }; });
  const here = [...rows].reverse().find(r => r.reached) || null;
  const next = rows.find(r => !r.reached) || null;
  return { rows, here, next, nowPoints: here ? here.points : t.minPoints, lowest };
}
const pts = n => (n == null ? '—' : `${n.toLocaleString('en-US')}점`);
function tierHtml(v, d, w) {
  if (v.recheck || v.living === 'unknown') return '';
  const s = tierStep(d);
  if (!s) return '';
  const posted = d.housing > 0 && v.housing === 'posted';
  const est = posted ? '' : '(예상)';
  const minTxt = d.tiers.minPoints == null ? '—' : `${pts(d.tiers.minPoints)}${posted ? '' : '(집 대출이 찍히면)'}`;
  let h = '<div class="tier">';
  if (!s.next) return h + '<div class="tier-next"><b>가장 높은 계단이에요</b></div></div>';
  h += `<div class="tier-next"><b>다음 계단 ${s.next.pct}%</b><b class="amt-blue">${usd(s.next.need)} 더 쓰면</b></div>`;
  h += `<small>집 대출 포인트 ${s.here ? `${pts(s.here.points)}${est}` : minTxt} → ${pts(s.next.points)}${est}</small>`;
  const soon = Math.min(Number(w.upCounted) || 0, s.next.need);
  if (soon > 0) h += `<small>이 중 ${usd(soon)}은 매달 나가는 돈이에요(예상)</small>`;
  h += '<details class="tiers"><summary>계단 모두 보기</summary><ul>';
  for (const r of s.rows) {
    const cls = r === s.here ? 'here' : r === s.next ? 'next' : '';
    const right = r === s.here ? '<b class="ok">✓ 지금 여기</b>' : r.reached ? '<span class="muted">넘음</span>' : r === s.next ? `<b class="amt-blue">${usd(r.need)} 더</b>` : `<span class="muted">${usd(r.need)} 더</span>`;
    h += `<li class="${cls}"><b>${r.pct}%</b><span>${pts(r.points)}${est}</span>${right}</li>`;
  }
  if (!s.here) h += `<li class="here"><b>${s.lowest}% 아래</b><span>${minTxt}</span><b class="ok">✓ 지금 여기</b></li>`;
  return h + '</ul></details></div>';
}

// Bilt 칸 C안(대표 12-30): 날짜 줄 + 쓴 돈 줄. 글자 위치는 left:p% + translateX(-p%) 라 양 끝에서도 칸 밖으로 안 나간다
const dayNum = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
const isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10);
const at = (p, cls, inner, extra = '') => `<span class="${cls}" style="left:${p.toFixed(1)}%;--p:${p.toFixed(1)}%${extra}">${inner}</span>`;
function dateLineHtml(v, d) {
  if (!d.cycleStart || !v.cycleEnd || !(v.daysLeft >= 0)) return '';
  const s0 = dayNum(d.cycleStart), e0 = dayNum(v.cycleEnd), span = Math.max(1, e0 - s0), t = e0 - v.daysLeft;
  const pos = n => Math.max(0, Math.min(100, (100 * (n - s0)) / span));
  const today = pos(t), posted = d.housing > 0 && v.housing === 'posted' && (d.housingDates || []).length;
  let track = `<span class="tl-past" style="width:${today.toFixed(1)}%"></span>`, note = '';
  if (posted) {
    const hd = d.housingDates[0];
    if (dayNum(hd) >= s0 && dayNum(hd) <= e0) track += at(pos(dayNum(hd)), 'tl-hit', '');
    note = `<span class="ok">✓ 집 대출 ${dl(hd)}</span>`;
  } else if (d.housingNext) {
    const a = Math.max(s0, dayNum(d.housingNext.from)), b = Math.min(e0, dayNum(d.housingNext.to));
    if (a <= b) track += `<span class="tl-home" style="left:${pos(a).toFixed(1)}%;width:${Math.max(2, pos(b + 1) - pos(a)).toFixed(1)}%"></span>`;
    const r = d.housingNext, one = r.from === r.to, same = r.from.slice(0, 7) === r.to.slice(0, 7);
    note = `<span class="sw tl-sw"></span>집 대출 ${one ? dl(r.from) : same ? dl(r.from).replace(/일$/, `~${Number(r.to.slice(8, 10))}일`) : `${dl(r.from)}~${dl(r.to)}`}쯤 예정`;
  }
  track += at(today, 'tl-dot', '');
  return '<p class="ln-h">날짜</p><div class="tl">'
    + `<div class="ln-top">${at(today, 'ln-lab', `오늘 ${dl(isoOf(t))}`)}</div>`
    + `<div class="tl-track" role="img" aria-label="${dl(d.cycleStart)} 시작, ${dl(v.cycleEnd)} 마감, 오늘 ${dl(isoOf(t))}">${track}</div>`
    + `<div class="tl-ends"><span>${dl(d.cycleStart)}<small>시작</small></span><span><b>${dl(v.cycleEnd)}</b><small>마감</small></span></div></div>`
    + `<p class="tl-note">${v.daysLeft ? `${v.daysLeft}일 남음` : '<b class="bad">오늘 마감</b>'}${note ? ` · ${note}` : ''}</p>`;
}
// 쓴 돈 줄: 0~(다음 계단 + 10%p). 찍힌 돈(나감·따로 쓴 돈) 먼저, 곧 나갈 돈(빗금)은 그 뒤. '지금 ○%'는 결론과 같은 돈(safeNow)을 내림
function spendLineHtml(v, d) {
  const w = d.view, line = d.line;
  if (!(line > 0)) return '';
  const toPct = x => (25 * Math.max(0, x)) / line;
  const a = Math.max(0, w.safeM), c = Math.max(0, w.safeO), b = Math.max(0, Number(w.upCounted) || 0);
  const nowPct = toPct(w.safeNow != null ? w.safeNow : a + c), ext = toPct(a + c + b);
  const steps = [...new Set([25, ...((d.tiers && d.tiers.steps) || []).map(x => x.pct), 50, 75, 100])].sort((x, y) => x - y);
  const next = steps.find(x => x > Math.max(nowPct, 25)); // 25% 아래면 25%(안정권)와 그다음 계단을 보임
  const max = next != null ? next + 10 : Math.max(steps[steps.length - 1] + 10, ext);
  const ticks = steps.filter(x => x <= (next != null ? next : steps[steps.length - 1]));
  const pos = x => Math.max(0, Math.min(100, (100 * x) / max));
  let left = 0;
  const seg = (cls, x) => { const wd = Math.max(0, Math.min(100 - left, pos(toPct(x)))); left += wd; return wd > 0 ? `<span class="seg ${cls}" style="width:${wd.toFixed(1)}%"></span>` : ''; };
  const bar = (seg('s-paid', a) + seg('s-own', c) + seg('s-soon', b)).replace(/class="seg ([^"]+)"(?![\s\S]*class="seg )/, 'class="seg $1 end"'); // 마지막 조각만 오른쪽 끝 둥글게
  const show = !v.recheck && v.living !== 'unknown';
  const shown = Math.floor(nowPct + 1e-9);
  let h = '<p class="ln-h">쓴 돈</p><div class="sl">';
  if (show) h += `<div class="ln-top">${at(pos(nowPct), `ln-lab${w.say === 'ok' ? ' ok' : ''}`, `지금 ${shown}%`)}</div>`;
  h += `<div class="sl-track" role="img" aria-label="${show ? `지금 ${shown}%, ` : ''}25% 기준 ${usd(line)}, 나감 ${usd(a)}, 따로 쓴 돈 ${usd(c)}, 곧 나감 ${usd(b)}">${bar}`
    + ticks.map(x => at(pos(x), 'sl-tick', '')).join('') + '</div><div class="sl-labs">'
    // 글자는 25%(안정권)와 다음 계단에만 — 지나간 계단(예: 50%)은 눈금만(글자를 크게 한 폰 390에서 겹쳐서)
    + ticks.filter(x => x === 25 || x === next || (next == null && x === ticks[ticks.length - 1])).map(x => at(pos(x), 'sl-lab', `<b>${x}%</b>${x === 25 ? `<small>안정권</small><small>${usd(line)}</small>` : x === next && show ? '<small>다음 계단</small>' : ''}`)).join('')
    + '</div></div>';
  return h;
}

function biltMoneyHtml(v, d) {
  const w = d.view;
  let h = '';
  // 결론 — 다시 확인 필요면 숨김
  if (!v.recheck && v.living !== 'unknown') {
    h += w.say === 'ok' ? `<p class="bilt-say k-paid">✓ 안정권이에요</p><p class="muted">25%보다 ${usd(w.margin)} 여유</p>`
      : w.say === 'afterMonthly' ? '<p class="bilt-say">매달 나가는 돈이 다 나가면 안정권이에요</p>'
      : `<p class="bilt-say">따로 <span class="amt-blue">${usd(w.more)}</span> 더 쓰면 안정권이에요</p>`;
  }
  h += dateLineHtml(v, d) + spendLineHtml(v, d);
  const row = (cls, name, val, strong) => `<div class="leg"><span class="sw ${cls}"></span><span>${name}</span><b class="${strong || ''}">${val}</b></div>`;
  h += row('s-paid', '매달 나가는 돈 · 나감', usd(w.safeM)) + row('s-soon', '매달 나가는 돈 · 곧 나감', usd(w.upCounted))
    + row('s-own', '내가 따로 쓴 돈', usd(w.safeO)) + row('s-rest', '더 쓸 돈', w.more ? usd(w.more) : '없음', 'amt-blue');
  if (d.awaitLeft > 0) h += `<p class="muted">기다리는 환불 ${usd(d.awaitLeft)}은 ${[d.awaitOther > 0 && '따로 쓴 돈', d.awaitMonthly > 0 && '매달 나가는 돈'].filter(Boolean).join('·')}에서 뺐어요</p>`;
  h += tierHtml(v, d, w);
  // 집 대출·카드값
  h += '<div class="kv">';
  const span = r => (r.from === r.to ? dl(r.from) : r.from.slice(0, 7) === r.to.slice(0, 7) ? `${dl(r.from)}`.replace(/일$/, `~${Number(r.to.slice(8, 10))}일`) : `${dl(r.from)}~${dl(r.to)}`);
  if (d.housing > 0 && v.housing === 'posted') h += `<div><span>집 대출</span><b class="ok">✓ ${d.housingDates.map(dl).join(', ')} ${usd(d.housing)}</b></div>`;
  else {
    h += `<div><span>집 대출</span><b>${d.housingNext ? `${span(d.housingNext)}쯤 예정` : '아직'}</b><small>지난번 ${usd(d.base)}로 계산</small>`;
    if (v.daysLeft >= 0 && v.daysLeft <= 2) h += '<small class="bad">마감 전에 확인해 주세요</small>';
    h += '</div>';
  }
  const homeOut = (d.payments || []).find(p => p.housing);
  const pays = (d.payments || []).filter(p => !p.housing);
  const main = pays.find(p => p.side === 'bank') || pays.find(p => p.side === 'bilt');
  // 카드값 두 줄(대표 12-30 "어느 기간에 쓴 돈인지 헷갈림"): 지난 것 = 어느 기간에 쓴 돈, 다음 것 = 이번 기간에 지금까지 쌓인 돈
  const range = (a, b) => `${dl(a)}~${dl(b)}`;
  if (main) {
    // 미리 낸 돈(지안 12-30): 같은 쪽에서 그 주기 시작~이번 납부 전에 낸 것. 지난 납기분이 섞였을 수 있어 '쓴 돈의 전부'라 하지 않고 '낸 돈'으로만
    const earlier = main.forStart ? pays.filter(p => p !== main && p.side === main.side && !p.pending && p.date >= main.forStart && p.date < main.date).sort((x, y) => x.date.localeCompare(y.date)) : [];
    const mark = main.pending ? '' : '✓ ';
    if (earlier.length) {
      const total = r2c([main, ...earlier].reduce((t, p) => t + p.amount, 0));
      h += `<div><span>카드값</span><b class="${main.pending ? '' : 'ok'}">${mark}낸 돈 ${usd(total)}${main.pending ? ' · 처리 중' : ''}</b>`
        + `<small>${range(main.forStart, main.date)}에 낸 돈</small>`
        + earlier.map(p => `<small>미리 낸 돈 · ${dl(p.date)} ${usd(p.amount)}</small>`).join('')
        + `<small>남은 금액 · ${dl(main.date)} ${usd(main.amount)}${main.pending ? ' · 처리 중' : ''}</small></div>`;
    } else {
      h += `<div><span>카드값</span><b class="${main.pending ? '' : 'ok'}">${mark}${dl(main.date)} ${usd(main.amount)}${main.pending ? ' · 처리 중' : ''}</b>`
        + (main.forStart ? `<small>${range(main.forStart, main.forEnd)}에 쓴 돈</small>` : '') + '</div>';
    }
  }
  if (d.cardNext && d.cycleStart) {
    // 쌓인 돈: 처리된 사용 + 이자·수수료 − 환불. 납부·처리 중·집 대출(상계됨)은 안 셈
    const owed = r2c(d.lines.filter(l => ['living', 'refund', 'fee', 'excluded', 'review'].includes(l.kind)).reduce((s, l) => s + l.amount, 0));
    h += `<div><span></span><b>${span(d.cardNext)}쯤 예정 · 지금까지 ${usd(owed)}</b><small>${range(d.cycleStart, d.cycleEnd)}에 쓴 돈</small></div>`;
  }
  h += '</div>';
  const biltSide = pays.find(p => p.side === 'bilt');
  if (main && main.side === 'bank' && biltSide) h += `<p class="muted">Bilt 쪽: ${dl(biltSide.date)} ${biltSide.pending ? '처리 중이에요' : '받았어요'}</p>`;
  if (homeOut) h += `<p class="muted">집 대출이 통장에서 나감: ${dl(homeOut.date)}${homeOut.from ? ` (${esc(homeOut.from)})` : ''}</p>`;
  // 누르면 펼쳐지는 목록(스크립트 없이 details)
  const counted = d.lines.filter(l => l.kind === 'living' || l.kind === 'refund').sort((x, y) => x.date.localeCompare(y.date));
  const r2 = n => Math.round(n * 100) / 100;
  // 기다리는 환불: 그 가게의 산 줄에서 남은 환불만큼 빼서 '센 금액'을 보인다. 이번 주기에 산 줄이 없으면(지난 주기에 삼) 따로 − 한 줄
  const waitLeft = new Map((d.awaitItems || []).map(x => [x, x.left]));
  const holds = new Map();
  for (const l of counted.filter(x => x.amount > 0).slice().reverse()) for (const [x, left] of waitLeft) {
    if (left > 0 && String(l.name || '').toUpperCase().includes(x.name.toUpperCase())) { const take = Math.min(left, l.amount); holds.set(l, take); waitLeft.set(x, r2(left - take)); break; }
  }

  const li = (name, when, amt, cls = '') => `<li class="${cls}"><span>${esc(name)} <small>${when}</small></span><span class="n">${amt}</span></li>`;
  const money = n => `${n < 0 ? '−' : ''}${usd(Math.abs(n))}`;
  const lineOf = l => {
    const hold = holds.get(l) || 0;
    if (!hold) return li(l.name, dl(l.date), money(l.amount));
    const kept = r2(l.amount - hold);
    return li(l.name, `${dl(l.date)} · 환불 기다림 · ${kept > 0 ? `${usd(hold)} 안 셈` : '안 셈'}`, kept > 0 ? money(kept) : `<s>${usd(l.amount)}</s>`, 'soon');
  };
  const carried = [...waitLeft].filter(([, left]) => left > 0); // 지난 주기에 산 것의 환불 기다림(재윤 carryOver)
  let list = `<h3>매달 나가는 돈 <span class="n">${usd(w.safeM + w.upCounted)}</span></h3><ul class="bl">`
    + counted.filter(l => l.m).map(l => (holds.get(l) ? lineOf(l) : li(l.name, `${dl(l.date)} ✓`, money(l.amount)))).join('')
    + carried.filter(([x]) => x.monthly).map(([x, left]) => li(x.name, '지난 주기에 산 것 · 환불 기다림', `−${usd(left)}`, 'soon')).join('')
    + w.upcoming.map(u => li(u.name, `${dl(u.date)} 예정${u.edge ? ' · 마감에 걸릴 수 있음(계산에서 뺌)' : ''}`, `~${usd(u.amount)}`, 'soon')).join('') + '</ul>';
  list += `<h3>내가 따로 쓴 돈 <span class="n">${usd(w.safeO)}</span></h3><ul class="bl">`
    + counted.filter(l => !l.m).map(lineOf).join('')
    + carried.filter(([x]) => !x.monthly).map(([x, left]) => li(x.name, '지난 주기에 산 것 · 환불 기다림', `−${usd(left)}`, 'soon')).join('') + '</ul>';
  // 맨 아래 두 묶음(대표 12-30 "아직 안 센 것이 무슨 뜻인지 모르겠다"): 처리 중인 물건값 / 끝까지 생활비에 안 들어가는 줄(이자·수수료·카드값 납부 등)
  const byDate = (x, y) => x.date.localeCompare(y.date);
  const waiting = d.lines.filter(l => l.kind === 'pending' && l.amount > 0).sort(byDate);
  const never = d.lines.filter(l => ['fee', 'payment', 'excluded', 'review', 'odd'].includes(l.kind) || (l.kind === 'pending' && l.amount < 0)).sort(byDate);
  if (waiting.length) list += '<h3 class="dim">처리 중이라 아직 안 센 것</h3><ul class="bl dim">' + waiting.map(l => li(l.name, `${dl(l.date)} · 처리 중`, usd(l.amount))).join('') + '</ul>';
  if (never.length) {
    const lateLeft = never.filter(l => isLateFee(l) && !never.some(r => isLateBack(r) && Math.abs(r.amount + l.amount) < 0.005));
    list += '<h3 class="dim">생활비에 안 들어가는 것</h3><ul class="bl dim">' + never.map(l => { const k = outName(l); return li(k.name, `${dl(l.date)}${k.note ? ` · ${k.note}` : ''}`, k.amt); }).join('') + '</ul>';
    // 할 일이 없을 때만: 연결이 끊겼거나, 취소 안 된 연체료가 있거나, 확인할 줄이 있으면 쓰지 않는다
    if (lateLeft.length) list += '<p class="bad">연체료가 취소되지 않았어요 — 확인이 필요해요</p>';
    else if (v.source === 'auto' && !v.recheck && !never.some(l => l.kind === 'odd' || l.kind === 'review')) list += '<p class="muted">하실 일 없음</p>';
  }
  h += `<details><summary>가게마다 보기</summary>${list}</details>`;
  return h;
}

// 금액을 안 보일 때(설정 꺼짐): 마감일·결론(✓ 안정권 등)·집 대출 상태·카드값 날짜·자동 확인만
function biltPlainHtml(v, d) {
  const li = ([k, t], name) => `<li class="k-${k}"><div><b>${name}</b></div><span class="badge">${t}</span></li>`;
  let h = '';
  if (!v.recheck) {
    if (v.living === 'ok') h += '<p class="bilt-say k-paid">✓ 안정권이에요</p>';
    h += `<ul>${v.living === 'ok' ? '' : li(BL[v.living], '생활비')}${li(BH[v.housing], '집 대출')}`;
  } else h += '<ul>';
  const pays = (d?.payments || []).filter(p => !p.housing);
  const main = pays.find(p => p.side === 'bank') || pays.find(p => p.side === 'bilt');
  if (main) h += `<li class="k-${main.pending ? 'wait' : 'paid'}"><div><b>카드값</b></div><span class="badge">${dl(main.date)} ${main.pending ? '처리 중' : '✓ 나감'}</span></li>`;
  return h + '</ul>';
}

function biltHtml(v, cardItems) {
  let h = '<div class="box bilt"><h2 style="margin:0">Bilt 카드</h2>';
  const dLine = v.detail && v.detail.cycleEnd === v.cycleEnd && v.detail.view && v.money && v.detail.cycleStart;
  if (!dLine && v.cycleEnd && v.daysLeft >= 0) h += `<p class="muted" style="margin-top:2px">${dl(v.cycleEnd)}까지 · ${v.daysLeft ? `${v.daysLeft}일 남음` : '오늘 마감'}</p>`;
  const d = v.detail && v.detail.cycleEnd === v.cycleEnd ? v.detail : null;
  if (v.recheck) h += `<p class="bad"><b>다시 확인 필요</b> — ${esc(v.reason)}</p>`;
  if (d && d.view && v.money) h += biltMoneyHtml(v, d);
  else if (d) h += biltPlainHtml(v, d);
  else {
    if (!v.recheck) {
      const li = ([k, t], name) => `<li class="k-${k}"><div><b>${name}</b></div><span class="badge">${t}</span></li>`;
      h += `<ul>${li(BL[v.living], '생활비')}${li(BH[v.housing], '집 대출')}</ul>`;
      if (v.living === 'tight') h += '<p class="muted">생활비는 넘겼지만 환불이 들어오면 모자랄 수 있어요.</p>';
    }
    // 'Bilt' 이름이 붙은 통장 항목 중 모기지·집 항목은 카드값이 아니라 집 대출이 통장에서 나간 것(지안 12-30)
    const isHome = i => /모기지|집|대출|rent|mortgage|housing/i.test(`${i.name} ${i.group}`);
    if (cardItems.length) h += '<ul>' + cardItems.map(i => `<li class="k-${esc(i.key)}"><div><b>${isHome(i) ? '집 대출 (통장에서)' : '카드값'}</b><span class="d">${esc(i.detail)} · 은행 거래</span></div><span class="badge">${esc(i.label)}</span></li>`).join('') + '</ul>';
  }
  if (v.checked) h += v.source === 'auto'
    ? `<p class="muted">자동 확인 ${dl(v.checked)}${v.jaeyunAgree ? ` · 재윤 확인(${dl(v.jaeyunAgree)})도 같아요` : ''}${v.housingFrom ? ' · 집 대출은 재윤 확인' : ''}${v.autopay ? ` · 자동 결제 ${dl(v.autopay)}` : ''}</p>`
    : `<p class="muted">재윤 확인 ${dl(v.checked)}${v.autopay ? ` · 자동 결제 ${dl(v.autopay)}` : ''}</p>`;
  return h + '</div>';
}

// 지난 기록 탭: 앞으로 1년 + 최근 여섯 달 항목별 나간 금액(PC 앱 '지난 기록'과 같은 순서)
function historyHtml(st, home, link, view, pickM) {
  if (!st.history || !home) return '<h1>지난 기록</h1><p class="muted">PC 앱을 한 번 열면 여기에도 보여요.</p>';
  let h = '<h1>지난 기록</h1>' + yearHtml(st.years?.[home], link, view, pickM);
  const hs = st.history[home];
  if (!hs?.groups.length) return h;
  const mm = x => `${Number(x.slice(5))}월`;
  h += '<h2>달별 금액</h2><p class="muted" style="font-size:.9rem">최근 여섯 달 나간 금액이에요. "—"는 낼 차례가 아닌 달.</p><div class="twrap"><table class="amt"><thead><tr><th>항목</th>'
    + hs.months.map(x => `<th>${mm(x)}</th>`).join('') + '</tr></thead><tbody>';
  for (const g of hs.groups) {
    h += `<tr class="grp"><th>${esc(g.title)}</th><td colspan="${hs.months.length}"></td></tr>`; // 이름 칸만 고정되게 둘로
    for (const r of g.rows) h += `<tr><th>${esc(r.name)}${r.name.includes(r.vendor) ? '' : `<small>${esc(r.vendor)}</small>`}</th>${r.cells.map(c => `<td class="c-${esc(c.k)}">${esc(c.t)}</td>`).join('')}</tr>`;
  }
  // 모르는 칸이 있으면 $0 이라고 하지 않는다(지안 12-26): 이번 달 '아직', 확인할 것만 있으면 '확인', 금액이 하나도 없으면 '—'
  const tot = (t, i) => { const c = hs.checks?.[i] || 0;
    if (t) return `${whole(t)}${c ? `<small class="chk">${c}개 확인</small>` : ''}`;
    return i === hs.totals.length - 1 ? '아직' : `—${c ? `<small class="chk">${c}개 확인</small>` : ''}`; };
  h += `</tbody><tfoot><tr><th>합계</th>${hs.totals.map((t, i) => `<td>${tot(t, i)}</td>`).join('')}</tr></tfoot></table></div>`;
  h += '<p class="muted" style="font-size:.9rem">"확인"은 앱에 넣기 전 날짜라 나갔는지 모르는 칸이에요. 이번 달 합계는 아직 안 나간 항목을 빼고 셌어요. 금액 고치기·달마다 자세히는 PC 앱에서 해요.</p>';
  return h;
}

// 설정 탭: 고치는 곳이 아니라 '무엇을 언제 어떻게 내는지' 보기만. 계좌·은행 연결·백업은 PC 앱에만
function listHtml(st, home) {
  let h = '<h1>설정</h1><p class="muted">여기서는 목록을 보기만 해요. 항목 고치기·계좌·은행 연결은 PC 앱 설정에서 해요.</p>';
  const ls = st.list?.[home];
  if (!ls) return h + '<p class="muted">PC 앱을 한 번 열면 여기에도 보여요.</p>';
  if (!ls.length) return h + '<p class="muted">이 집에는 아직 항목이 없어요.</p>';
  const groups = [...new Set(ls.map(x => x.group))];
  for (const g of groups) {
    h += `<h2>${esc(g)}</h2><ul>` + ls.filter(x => x.group === g).map(x => `<li><div><b>${esc(x.name)}</b>${x.name.includes(x.vendor) ? '' : `<span class="co">${esc(x.vendor)}</span>`}<span class="d">${esc(x.when)} · ${esc(x.how)}</span></div><span class="badge">${esc(x.amount)}</span></li>`).join('') + '</ul>';
  }
  return h;
}

module.exports = { render };

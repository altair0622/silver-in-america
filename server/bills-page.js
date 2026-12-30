'use strict';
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
.bilt-say { font-size:1.5rem; font-weight:800; margin:10px 0; line-height:1.3; } .bilt-say.k-paid { color:var(--ok); } .bilt-say.k-pick { color:var(--warn); } .bilt-say.k-missed { color:var(--bad); }
.bilt-row { font-size:1.1rem; margin:14px 0 4px; overflow-wrap:anywhere; }
.bar { position:relative; height:22px; border-radius:6px; background:var(--bg); border:1px solid var(--muted); overflow:hidden; margin:6px 0 4px; }
.bar .fill { position:absolute; left:0; top:0; bottom:0; background:var(--accent); } .bar .fill.pale { opacity:.35; }
.bar .tick { position:absolute; top:0; bottom:0; width:4px; margin-left:-2px; background:var(--text); }
.bilt details { margin-top:14px; } .bilt summary { font-size:1.05rem; font-weight:700; cursor:pointer; padding:6px 0; }
table.bt { width:100%; border-collapse:collapse; font-size:.95rem; } table.bt td { padding:6px 4px; border-top:1px solid var(--muted); vertical-align:top; } table.bt td.n { text-align:right; white-space:nowrap; } table.bt small { display:block; color:var(--muted); }
.bilt { border:2px solid var(--accent); border-radius:14px; padding:16px; margin:0 0 20px; background:var(--surface); } .bilt .big { font-size:1.15rem; } .bilt ul { margin:8px 0; }
details { margin:24px 0 0; } summary { font-size:1.1rem; font-weight:700; padding:12px 0; cursor:pointer; } details ul { margin-top:8px; }
.home { display:inline-block; font-size:.85rem; font-weight:700; color:var(--accent); margin-bottom:2px; }
.why { display:block; margin-top:4px; font-size:.95rem; }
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

// 앞으로 1년 — PC 앱 '지난 기록' 맨 위와 같은 그림(큰돈만 / 전부 보기). 막대를 누르면(링크) 그 달 묶음별 금액
function yearHtml(yr, link, view, pickM) {
  if (!yr || !yr.rows?.length) return '';
  if (!yr.rows.some(r => Object.values(r.g).some(v => v > 0)) && !yr.noAmt?.length) return '<h2 id="year">앞으로 1년</h2><p class="muted">이 집에는 아직 항목이 없어요. PC 앱에서 넣으면 여기에도 보여요.</p>';
  const H = 200, rows = yr.rows, first = rows[0].ym;
  // 금액을 하나도 안 적었으면 $0 대신 안내, 일부만이면 적은 것만 더했다고(태오 12-26)
  const anyAmt = rows.some(r => (r.t ?? Object.values(r.g).reduce((t, v) => t + v, 0)) > 0);
  const avgLead = full => !anyAmt ? '<p class="lead">보통 금액을 적으면 한 달에 얼마인지 보여 드려요.</p>'
    : yr.noAmt?.length ? `<p class="lead">적어 둔 것만 더해 매달 약 ${whole(yr.avg)}</p>` : `<p class="lead">${full}</p>`;
  const amtAny = rows.some(r => (r.t ?? Object.values(r.g).reduce((t, v) => t + v, 0)) > 0);
  let h = `<h2 id="year">앞으로 1년</h2>` + (amtAny ? `<div class="seg"><a class="${view === 'big' ? 'on' : ''}" href="${link({ y: 'big', m: null })}#year">큰돈만</a><a class="${view === 'all' ? 'on' : ''}" href="${link({ y: 'all', m: null })}#year">전부 보기</a></div>` : '');
  if (view === 'big') {
    h += avgLead(`매달 약 ${whole(yr.avg)} 나가요 <span class="muted" style="font-size:.85rem">(매달 나가는 항목 합계)</span>`);
    const max = Math.max(1, ...rows.map(r => r.g.big));
    if (!rows.some(r => r.g.big)) return h + (anyAmt ? '<p class="muted">앞으로 1년 동안 가끔 나가는 큰돈이 없어요.</p>' : '');
    h += '<p class="muted">그 밖에 가끔 나가는 큰돈이 나가는 달이에요.</p><div class="ycols">';
    for (const r of rows) {
      h += `<div class="ycol"><div class="ybar-area" style="height:${H + 130}px">`;
      if (r.g.big) h += `<span class="ylab"><span class="yname">${r.bigNames.map(n => esc(String(n).split(/\s+/)[0])).join(' · ')}</span><b>${short(r.g.big)}</b></span><i class="yb yg-big" style="height:${Math.max(4, Math.round(r.g.big / max * H))}px"></i>`;
      h += `</div><span class="ym">${mLabel(r.ym, first)}</span></div>`;
    }
    h += '</div>';
  } else {
    const tots = rows.map(r => r.t ?? GROUPS.reduce((t, [k]) => t + (r.g[k] || 0), 0)); // 합계는 반올림 전 값으로(PC 앱과 같은 숫자)
    const max = Math.max(1, ...tots), top = tots.indexOf(Math.max(...tots));
    const used = GROUPS.filter(([k]) => rows.some(r => r.g[k] > 0));
    h += avgLead(`매달 약 ${whole(yr.avg)} · 가장 많은 달 ${Number(rows[top].ym.slice(5))}월 ${whole(tots[top])}`);
    if (!anyAmt) return h; // 금액이 하나도 없으면 빈 막대·'합계 $0'을 그리지 않는다(지안 12-26)
    const sumWord = yr.noAmt?.length ? '적어 둔 것만 더해' : '합계';
    h += '<p class="ylegend">' + used.map(([k, t]) => `<span class="yg-${k}"><i></i>${t}</span>`).join('') + '</p><div class="ycols">';
    rows.forEach((r, i) => {
      h += `<a class="ycol${pickM === i ? ' on' : ''}" href="${link({ y: 'all', m: i })}#year" aria-label="${Number(r.ym.slice(5))}월 ${sumWord} ${whole(tots[i])}"><span class="ybar-area" style="height:${H}px"><span class="ystack">`;
      for (const [k] of GROUPS) if (r.g[k] > 0) h += `<i class="yb yg-${k}" style="height:${Math.max(3, Math.round(r.g[k] / max * H))}px"></i>`;
      h += `</span></span><span class="ym">${mLabel(r.ym, first)}</span></a>`;
    });
    h += '</div>';
    const r = rows[pickM];
    h += r ? `<div class="ydetail"><b>${r.ym.slice(0, 4)}년 ${Number(r.ym.slice(5))}월</b> ${sumWord} ${whole(tots[pickM])}<br>`
      + GROUPS.filter(([k]) => r.g[k] > 0).map(([k, t]) => `<span class="yg-${k}"><i></i>${t} ${whole(r.g[k])}</span>`).join(' ')
      + (r.bigNames.length ? `<br><span class="muted">큰돈: ${esc(r.bigNames.join(', '))}</span>` : '') + '</div>'
      : '<div class="ydetail muted">막대를 누르면 그 달 금액이 묶음별로 보여요.</div>';
  }
  h += '<p class="muted" style="font-size:.9rem;margin-top:8px">막대 아래 숫자는 달이에요. 최근 세 번 나간 금액의 가운데 값으로 셈한 예상이에요(기록이 없으면 적어 둔 금액).</p>';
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
  const view = get('y') === 'all' ? 'all' : 'big';
  const pickM = /^([0-9]|1[01])$/.test(get('m') || '') ? Number(get('m')) : null;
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
  if (st.years && home) h += `<p class="muted" style="margin-top:20px">앞으로 1년·달별 금액은 아래 <a href="${link({ tab: 'history', m: null })}">지난 기록</a>에 있어요.</p>`;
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

// Bilt 한 칸: 마감일·남은 날, 생활비, 집 대출, 누가 언제 확인했나. 확인이 오래됐으면 ✓ 대신 '다시 확인 필요'
const BL = { ok: ['paid', '✓ 됨'], tight: ['pick', '아슬'], short: ['missed', '모자람'], unknown: ['wait', '모름'] };
const BH = { posted: ['paid', '✓ 찍힘'], waiting: ['wait', '아직'], unknown: ['wait', '모름'] };
const dl = d => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
const usd = n => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const KIND_KO = { living: '생활비', refund: '환불', housing: '집 대출', offset: '집 대출 상계(안 셈)', fee: '수수료·이자(안 셈)', payment: '카드값 납부(안 셈)',
  excluded: '안 되는 지출(안 셈)', review: '애매함(PayPal 등)', odd: '확인 필요한 줄' };

// 금액 자세히(대표 12-30, 지안 전달): 대표 댁 화면에서만. d = bilt-detail.json(이번 주기와 같을 때만 씀)
function biltMoneyHtml(v, d) {
  let h = '';
  // 결론 한 줄 — 다시 확인 필요일 때는 안 보임
  if (!v.recheck && v.living !== 'unknown') {
    const msg = v.living === 'ok' ? '✓ 안정권이에요'
      : v.living === 'tight' ? `환불이 다 들어와도 안전하려면 ${usd(d.need)} 더 쓰기`
      : `${usd(d.need)} 더 써야 25%`;
    h += `<p class="bilt-say k-${v.living === 'ok' ? 'paid' : v.living === 'tight' ? 'pick' : 'missed'}">${msg}</p>`;
    if (v.living === 'tight' && !d.awaitingList) h += '<p class="muted">기다리는 환불 목록이 없어 고정으로 나가는 곳만 안전한 돈으로 셌어요.</p>';
  }
  // 생활비 막대: 진한 칸 = 안전한 돈, 옅은 칸 = 기다리는 환불만큼, 세로 눈금 = 25%
  const max = Math.max(d.living, d.line, 1) * 1.15;
  const pc = x => `${Math.max(0, Math.min(100, (100 * x) / max)).toFixed(1)}%`;
  const solid = d.awaitingList ? Math.max(0, d.safe) : d.living;
  h += `<div class="bilt-row"><b>생활비</b> ${usd(d.living)}${d.pct != null ? ` · 집 대출의 ${d.pct.toFixed(1)}%` : ''}</div>`
    + `<div class="bar" role="img" aria-label="생활비 ${usd(d.living)}, 25% 기준 ${usd(d.line)}"><span class="fill" style="width:${pc(solid)}"></span>`
    + (d.awaitingList && d.awaitLeft > 0 ? `<span class="fill pale" style="left:${pc(solid)};width:${pc(d.living - solid)}"></span>` : '')
    + `<span class="tick" style="left:${pc(d.line)}"></span></div>`
    + `<p class="muted">25% 기준 ${usd(d.line)}${d.awaitingList && d.awaitLeft > 0 ? ` · 기다리는 환불 ${usd(d.awaitLeft)}(옅은 칸)` : ''}</p>`;
  // 집 대출
  h += d.housing > 0 && v.housing === 'posted'
    ? `<div class="bilt-row"><b>집 대출</b> ${usd(d.housing)} · ${d.housingDates.map(dl).join(', ')} 찍힘</div>`
    : `<div class="bilt-row"><b>집 대출</b> 아직 · 지난달 금액 ${usd(d.base)}으로 계산</div>`;
  // 카드값: 통장에서 나간 것 중 가장 최근, Bilt 쪽 납부가 처리 중이면 그렇게
  const homeOut = (d.payments || []).find(p => p.housing);
  if (homeOut) h += `<p class="muted">집 대출이 통장에서 나감: ${dl(homeOut.date)} ${usd(homeOut.amount)}${homeOut.from ? ` (${esc(homeOut.from)})` : ''}</p>`;
  const pays = (d.payments || []).filter(p => !p.housing);
  const bank = pays.find(p => p.side === 'bank'), bilt = pays.find(p => p.side === 'bilt');
  if (bank || bilt) {
    const main = bank || bilt;
    h += `<div class="bilt-row"><b>카드값</b> ${dl(main.date)} ${usd(main.amount)}${main.pending ? ' · 처리 중' : ''}${main.from ? ` (${esc(main.from)} 통장)` : ''}</div>`;
    if (bank && bilt) h += `<p class="muted">Bilt 쪽: ${dl(bilt.date)} ${bilt.pending ? '처리 중이에요' : '받았어요'}</p>`;
    const earlier = pays.filter(p => p.side === main.side && p !== main).slice(0, 2);
    if (earlier.length) h += `<p class="muted">그 전: ${earlier.map(p => `${dl(p.date)} ${usd(p.amount)}`).join(' · ')}</p>`;
  }
  // 접어 둔 거래 목록
  const lines = (d.lines || []).slice().sort((a, b) => b.date.localeCompare(a.date));
  const row = l => `<tr><td>${dl(l.date)}</td><td>${esc(l.name)}${l.kind !== 'living' && l.kind !== 'pending' ? `<small>${KIND_KO[l.kind] || ''}</small>` : ''}</td><td class="n">${l.amount < 0 ? '−' : ''}${usd(Math.abs(l.amount))}</td></tr>`;
  const done = lines.filter(l => l.kind !== 'pending'), wait = lines.filter(l => l.kind === 'pending');
  if (lines.length) h += `<details><summary>이번 주기에 센 거래 ${done.length}건${wait.length ? ` · 처리 중 ${wait.length}건` : ''}</summary>`
    + `<div class="twrap"><table class="bt">${done.map(row).join('')}</table></div>`
    + (wait.length ? `<p class="muted">처리 중이라 아직 안 센 것</p><div class="twrap"><table class="bt">${wait.map(row).join('')}</table></div>` : '') + '</details>';
  return h;
}

function biltHtml(v, cardItems) {
  let h = '<div class="box bilt"><h2 style="margin-top:0">Bilt 카드</h2>';
  if (v.cycleEnd && v.daysLeft >= 0) h += `<p class="big">이번 주기 마감 ${dl(v.cycleEnd)} · ${v.daysLeft ? `${v.daysLeft}일 남음` : '오늘'}</p>`;
  const d = v.detail && v.detail.cycleEnd === v.cycleEnd ? v.detail : null;
  if (v.recheck) h += `<p class="bad"><b>다시 확인 필요</b> — ${esc(v.reason)}</p>`;
  if (d) h += biltMoneyHtml(v, d);
  else if (!v.recheck) {
    const li = ([k, t], name) => `<li class="k-${k}"><div><b>${name}</b></div><span class="badge">${t}</span></li>`;
    h += `<ul>${li(BL[v.living], '생활비')}${li(BH[v.housing], '집 대출')}</ul>`;
    if (v.living === 'tight') h += '<p class="muted">생활비는 넘겼지만 환불이 들어오면 모자랄 수 있어요.</p>';
  }
  // 금액 자료가 없을 때만: 은행 거래로 보이는 카드값 항목
  // 'Bilt' 이름이 붙은 통장 항목 중 모기지·집 항목은 카드값이 아니라 집 대출이 통장에서 나간 것(지안 12-30)
  const isHome = i => /모기지|집|대출|rent|mortgage|housing/i.test(`${i.name} ${i.group}`);
  if (!d && cardItems.length) h += '<ul>' + cardItems.map(i => `<li class="k-${esc(i.key)}"><div><b>${isHome(i) ? '집 대출 (통장에서)' : '카드값'}</b><span class="d">${esc(i.detail)} · 은행 거래</span></div><span class="badge">${esc(i.label)}</span></li>`).join('') + '</ul>';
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

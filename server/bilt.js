'use strict';
/*
 * 대표 댁 Bilt 카드 챙기기 한 칸(지안 12-30, 대표 "넣어 줘" — 2주 포커스의 새 기능 멈춤에서 이것만 예외).
 * 카드 안쪽은 재윤이 읽어 상태 파일을 만들고, 여기서는 그 파일을 읽어 보여 주기만 한다.
 * 상태 파일 경로는 코드에 적지 않는다(공개 저장소) — server/.data/bilt-config.json { "statusFile": "..." } 에서 읽는다(git 제외).
 * 설정이 없으면 이 칸은 아예 안 나온다. 금액·카드 끝자리·주소는 파일에도 화면에도 알림에도 없다.
 * 상태 파일: { cycleStart, cycleEnd, checkedAt, living: ok|tight|short|unknown, housing: posted|waiting|unknown, autopayDate|null }
 */
const fs = require('node:fs');
const path = require('node:path');

const STALE_DAYS = 7;     // 확인한 지 이보다 오래되면 '다시 확인 필요'(지안 12-30)
const NEAR_DAYS = 3;      // 마감이 이만큼 남았을 때부터는
const NEAR_STALE_DAYS = 2; // 확인한 지 이틀 넘으면 '다시 확인 필요'
const ALERT_BEFORE = 3;   // 마감 3일 전 아침에 한 번

const isDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s));
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5); // b - a (날짜만)
const dayLabel = d => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

// 설정 → 상태 파일 읽기. 설정 없음 = null(칸 없음). 설정은 있는데 파일이 없거나 깨짐 = { missing: true }
// 자동 계산 결과(상태 값만). 없으면 null — Bilt 가 아직 Plaid 로 안 이어졌다는 뜻
function readAuto(dataDir) {
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'bilt-auto.json'), 'utf8')); } catch { return null; }
}
function read(dataDir) {
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'bilt-config.json'), 'utf8')); } catch { return null; }
  if (!cfg || !cfg.statusFile) return null;
  try { return JSON.parse(fs.readFileSync(cfg.statusFile, 'utf8')); } catch { return { missing: true }; }
}

/*
 * s: read() 결과, today: 'YYYY-MM-DD'
 * 돌려주는 것: null(칸 없음) 또는 { recheck, reason, cycleEnd, daysLeft, living, housing, checked, autopay }
 * recheck 이면 ✓ 를 보이지 않는다 — 옛 상태가 맞는 것처럼 보이면 안 된다.
 */
function judge(s, today, auto) {
  if (s == null) return null;
  if (auto) return judgeAuto(s, today, auto);
  const v = { recheck: false, reason: '', source: 'jaeyun' };
  const ok = s && !s.missing && isDate(s.cycleEnd) && typeof s.checkedAt === 'string' && isDate(s.checkedAt.slice(0, 10));
  if (!ok) return { ...v, recheck: true, reason: '재윤의 확인 파일이 없어요' };
  const checked = s.checkedAt.slice(0, 10);
  Object.assign(v, { cycleEnd: s.cycleEnd, daysLeft: daysBetween(today, s.cycleEnd), checked,
    living: ['ok', 'tight', 'short'].includes(s.living) ? s.living : 'unknown',
    housing: ['posted', 'waiting'].includes(s.housing) ? s.housing : 'unknown',
    autopay: isDate(s.autopayDate) ? s.autopayDate : null });
  const age = daysBetween(checked, today);
  if (v.daysLeft < 0) Object.assign(v, { recheck: true, reason: '이 주기는 끝났어요 — 새 주기 확인이 아직이에요' });
  else if (age > STALE_DAYS) Object.assign(v, { recheck: true, reason: `확인한 지 ${age}일 지났어요` });
  else if (v.daysLeft <= NEAR_DAYS && age > NEAR_STALE_DAYS) Object.assign(v, { recheck: true, reason: `마감이 가까운데 확인한 지 ${age}일 지났어요` });
  return v;
}

/*
 * Bilt 가 Plaid 로 이어진 뒤(bilt-auto.json 있음): 자동 값이 기준(지안 12-30 — 지난 두 주기·지금 주기가 재윤 값과 맞아서).
 * 재윤 값은 자동 확인보다 나중에 본 것일 때만 비교하고, 그때 다르면 다시 확인. 자동보다 오래된 재윤 값과 다른 것은 정상.
 * 다시 확인 필요: 연결 끊김 · 자동 확인이 이틀 넘게 없음 · 주기 지남 · 주기 경계에 걸린 줄 때문에 답이 갈릴 때.
 */
function judgeAuto(s, today, a) {
  const j = s && !s.missing && isDate(s.cycleEnd) && typeof s.checkedAt === 'string' ? s : null;
  const v = { recheck: false, reason: '', source: 'auto', cycleEnd: a.cycleEnd, daysLeft: daysBetween(today, a.cycleEnd),
    checked: String(a.checkedAt || '').slice(0, 10), living: a.living || 'unknown', housing: a.housing || 'unknown',
    autopay: j && isDate(j.autopayDate) ? j.autopayDate : null };
  // 집 대출이 거래로 안 보이면(unknown) 그 칸만 재윤 값
  if (v.housing === 'unknown' && j && j.cycleEnd === a.cycleEnd && ['posted', 'waiting'].includes(j.housing)) Object.assign(v, { housing: j.housing, housingFrom: 'jaeyun' });
  if (a.error) return { ...v, recheck: true, reason: '재윤 규칙 파일을 읽지 못했어요 — 재윤 확인이 필요해요' };
  if (a.conn === 'broken') return { ...v, recheck: true, reason: 'Bilt 연결이 끊겼어요 — 다시 연결이 필요해요' };
  if (a.conn === 'stale' || !isDate(v.checked) || daysBetween(v.checked, today) > NEAR_STALE_DAYS) return { ...v, recheck: true, reason: '자동 확인이 이틀 넘게 없어요' };
  if (v.daysLeft < 0) return { ...v, recheck: true, reason: '이 주기는 끝났어요 — 새 주기 확인이 아직이에요' };
  if (a.edge) return { ...v, recheck: true, reason: '주기 첫날에 찍힌 줄이 있어 답이 갈려요 — 조심스러운 쪽으로 보여요' };
  if (j && j.cycleEnd === a.cycleEnd && String(j.checkedAt) > String(a.checkedAt)) {
    const differ = ['living', 'housing'].filter(k => j[k] && j[k] !== 'unknown' && v[k] !== 'unknown' && j[k] !== v[k] && !(k === 'housing' && v.housingFrom));
    if (differ.length) return { ...v, recheck: true, reason: '나중에 본 재윤 확인과 자동 확인이 달라요' };
    v.jaeyunAgree = j.checkedAt.slice(0, 10);
  }
  return v;
}

// 마감 3일 전 아침, 끝나지 않았으면(또는 다시 확인 필요면) 한 번. 끝났으면 null. 알림 글에도 금액 없음
function alertFor(v, today) {
  // 파일이 없으면 마감일을 몰라 '3일 전'을 셀 수 없다 → 알림 없음, 화면의 '다시 확인 필요'로만
  if (!v || !v.cycleEnd || addDays(v.cycleEnd, -ALERT_BEFORE) !== today) return null;
  if (!v.recheck && v.housing === 'posted' && v.living === 'ok') return null;
  const body = v.recheck ? `${dayLabel(v.cycleEnd)} 마감 — 다시 확인이 필요해요`
    : `${dayLabel(v.cycleEnd)} 마감 — ${[v.housing !== 'posted' && '집 대출', v.living !== 'ok' && '생활비'].filter(Boolean).join('·')} 아직이에요`;
  return { title: 'Bilt 마감 3일 전', body };
}

// 금액이 든 자세한 값(bilt-auto.refresh 가 씀, git 제외) — 대표 댁 /bills 의 Bilt 칸에만 쓴다. 알림·로그에는 안 씀
function readDetail(dataDir) { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'bilt-detail.json'), 'utf8')); } catch { return null; } }

// 화면 설정(git 제외): { money: 금액 화면 켜기, monthlyMerchants } — 없으면 금액 안 보임
function readView(dataDir) { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'bilt-view.json'), 'utf8')) || {}; } catch { return {}; } }

module.exports = { read, readAuto, readDetail, readView, judge, alertFor, dayLabel, STALE_DAYS };

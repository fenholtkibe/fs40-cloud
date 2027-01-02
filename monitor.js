// FS40 CLOUD MONITOR — half-time alerts on GitHub Actions (no laptop needed)
// Rules (Prompt 2 v11 / Prompt 3 v12): red-card rule, Condition 1, last-5 form check.
// Files: incoming.txt (new lists), matches.json (loaded matches), state.json (progress), report.txt (load report)
'use strict';
const fs = require('fs');
const { execSync } = require('child_process');

const FEED = 'https://global.flashscore.ninja/43/x/feed/';
const SITE = 'https://www.flashscore.co.ke';
const HDR = {
  'x-fsign': 'SW9D1eZo',
  'Referer': SITE + '/',
  'Origin': SITE,
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
};
const TG_TOKEN = process.env.TG_TOKEN, TG_CHAT = process.env.TG_CHAT;
const RUN_LIMIT_MS = (+process.env.RUN_MINUTES || 340) * 60000; // stop and hand over before GitHub's 6h limit
const LOOP_MS = 15000, PULL_MS = 120000;
const START = Date.now();
const codeHash = () => { try { return require('crypto').createHash('md5').update(fs.readFileSync(__filename)).digest('hex'); } catch (e) { return ''; } };
const CODE0 = codeHash();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const eat = ts => new Date(ts).toLocaleTimeString('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit' });
const eatDate = ts => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });

// ---------- files & git ----------
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const sh = c => execSync(c, { stdio: 'pipe' }).toString();
// give git a name so pull --rebase works after a new list is pushed mid-run
try { sh('git config user.name fs40-bot && git config user.email fs40-bot@users.noreply.github.com'); } catch (e) {}
let M = readJSON('matches.json', { matches: {} });
let S = readJSON('state.json', { matches: {}, summarySent: true, warnDay: '', lateWarned: {}, processedIncoming: '' });

function pull() {
  try { sh('git pull --rebase --quiet'); } catch (e) { try { sh('git rebase --abort'); } catch (_) {} log('pull failed', e.message.slice(0, 120)); return; }
  const m2 = readJSON('matches.json', M); M = m2;
  const s2 = readJSON('state.json', S);
  // merge: keep any decision from either copy
  for (const [id, v] of Object.entries(s2.matches || {})) if (!S.matches[id] || (v.status === 'done' && S.matches[id].status !== 'done')) S.matches[id] = v;
  for (const k of ['summarySent', 'warnDay', 'processedIncoming']) if (s2[k] !== undefined && S[k] === undefined) S[k] = s2[k];
}
function save(msg) {
  fs.writeFileSync('state.json', JSON.stringify(S, null, 1));
  fs.writeFileSync('matches.json', JSON.stringify(M, null, 1));
  try {
    sh('git add state.json matches.json report.txt 2>/dev/null || git add state.json matches.json');
    sh(`git -c user.name=fs40-bot -c user.email=fs40-bot@users.noreply.github.com commit -q -m "${msg.replace(/"/g, '')}"`);
  } catch (e) { return; } // nothing to commit
  for (let i = 0; i < 5; i++) {
    try { sh('git pull --rebase -X theirs --quiet'); sh('git push -q'); return; } catch (e) { try { sh('git rebase --abort'); } catch (_) {} }
  }
  log('push failed after retries');
}

// ---------- feeds ----------
async function get(url, headers = HDR) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(r.status + ' ' + url.slice(-30));
  return r.text();
}
const recs = t => t.split('~').map(r => { const o = {}; for (const p of r.split('¬')) { const i = p.indexOf('÷'); if (i > 0) { const k = p.slice(0, i); if (!(k in o)) o[k] = p.slice(i + 1); } } o._raw = r; return o; });

async function status(id) { const o = recs(await get(FEED + 'dc_1_' + id))[0] || {}; return { type: o.DA, stage: o.DB, tabs: o.DX }; }
async function stats(id) {
  const t = await get(FEED + 'df_st_1_' + id);
  const secs = {}; let cur = null;
  for (const r of recs(t)) { if (r.SE) { cur = r.SE; secs[cur] = {}; } if (cur && r.SD) secs[cur][r.SD] = [r.SH, r.SI]; }
  const s = secs['1st Half'] && secs['1st Half']['34'] ? secs['1st Half'] : secs['Match'];
  if (!s || !s['34'] || !s['13']) return null;
  const n = v => (v === undefined || v === '' || isNaN(+v)) ? null : +v;
  const o = { hs: n(s['34'][0]), as: n(s['34'][1]), ht: n(s['13'][0]), at: n(s['13'][1]) };
  if (Object.values(o).some(v => v === null)) return null;
  // placeholder check: Flashscore fills uncovered matches with all zeros (possession 50-50, no Statistics tab)
  if (o.hs === 0 && o.as === 0 && o.ht === 0 && o.at === 0) {
    const even = s['12'] && /^50/.test(s['12'][0] || '') && /^50/.test(s['12'][1] || '');
    let noTab = false; try { const tb = (await status(id)).tabs; noTab = !!tb && !/(^|,)ST(,|$)/.test(tb); } catch (e) {}
    if (even || noTab) return null;
  }
  return o;
}
async function incidents(id) {
  const t = await get(FEED + 'df_sui_1_' + id);
  let red = false, score = null, half = null;
  for (const r of recs(t)) {
    if (r.AC !== undefined) { half = r.AC; if (r.AC === '1st Half' && r.IG !== undefined) score = r.IG + '-' + r.IH; continue; }
    if (half && half !== '1st Half') continue; // only up to the half-time check
    if (/red card/i.test(r._raw.match(/IK÷[^¬]*/g)?.join(' ') || '')) red = true;
  }
  return { red, score };
}
async function form(m) {
  const t = await get(FEED + 'df_hh_1_' + m.id);
  const all = recs(t); const lists = []; let inOverall = false, cur = null;
  for (const r of all) {
    if (r.KA !== undefined) { if (inOverall && lists.length) break; inOverall = true; continue; }
    if (!inOverall) continue;
    if (r.KB !== undefined) { if (/^Last matches/i.test(r.KB)) { cur = []; lists.push(cur); } else cur = null; continue; }
    if (cur && r.KP) cur.push(r);
  }
  if (lists.length < 2) return null;
  const last5 = list => list.filter(r => r.KP !== m.id && r.AC === '3' && +r.KC * 1000 < m.koTs && /^[wld]$/i.test(r.WIS || '')).slice(0, 5).map(r => r.WIS.toUpperCase());
  const home = last5(lists[0]), away = last5(lists[1]);
  if (home.length < 5 || away.length < 5) return null;
  return { home, away };
}

// ---------- telegram ----------
async function tg(text, silent) {
  if (!TG_TOKEN || !TG_CHAT) { log('NO TELEGRAM SECRETS:', text.slice(0, 60)); return; }
  const body = new URLSearchParams({ chat_id: TG_CHAT, text, disable_web_page_preview: 'true', disable_notification: silent ? 'true' : 'false' });
  const r = await fetch('https://api.telegram.org/bot' + TG_TOKEN + '/sendMessage', { method: 'POST', body });
  const j = await r.json(); if (!j.ok) throw new Error('telegram: ' + j.description);
}

// ---------- loading new lists (incoming.txt) ----------
// line format: TeamA|pctA|TeamB|pctB|country/league-slug|HH:MM|YYYY-MM-DD|League name
const STOP = new Set(['fc', 'sc', 'afc', 'club', 'united', 'utd', 'city', 'town', 'the', 'al', 'ks', 'sports', 'county', 'de', 'cf', 'ac']);
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
const toks = s => { const t = norm(s); const k = t.filter(x => !STOP.has(x)); return k.length ? k : t; };
const sim = (a, b) => { const A = toks(a), B = toks(b); let h = 0; for (const x of A) if (B.some(y => y === x || (x.length >= 4 && y.length >= 4 && (y.startsWith(x.slice(0, 4)) || x.startsWith(y.slice(0, 4)))))) h++; return h / Math.max(1, Math.min(A.length, B.length)); };
async function fixtures(slug) {
  const t = await get(SITE + '/football/' + slug + '/fixtures/', { 'User-Agent': HDR['User-Agent'] });
  const i = t.indexOf('summary-fixtures'); if (i < 0) return [];
  const a = t.indexOf('`', i), b = t.indexOf('`', a + 1);
  return recs(t.slice(a + 1, b)).filter(o => o.AA);
}
// aliases.txt: one per line "List name=Flashscore name" (e.g. Bangkok Glass=Pathum United) for renamed teams
function aliases() { const m = {}; try { for (const l of fs.readFileSync('aliases.txt', 'utf8').split('\n')) { const i = l.indexOf('='); if (i > 0) m[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); } } catch (e) {} return m; }
async function loadIncoming() {
  let txt; try { txt = fs.readFileSync('incoming.txt', 'utf8').trim(); } catch (e) { return; }
  if (!txt || txt === S.processedIncoming) return;
  const lines = txt.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const cache = {}; const rep = { found: [], notFound: [], mismatch: [], range: [], past: [], koDiff: [], equal: [], dup: [] }; const AL = aliases();
  let added = 0;
  for (const line of lines) {
    const [a, ap, b, bp, slug, ko, date, league] = line.split('|');
    const label = `${a} v ${b}`;
    const pa = +ap, pb = +bp;
    if (pa === pb) { rep.equal.push(label); continue; }
    const hiPct = Math.max(pa, pb); if (hiPct < 40 || hiPct > 85) { rep.range.push(`${label} (${hiPct}%)`); continue; }
    try { cache[slug] = cache[slug] || await fixtures(slug); } catch (e) { cache[slug] = []; }
    const day = cache[slug].filter(o => eatDate(o.AD * 1000) === date);
    const A = AL[a.trim().toLowerCase()] || a, Bn = AL[b.trim().toLowerCase()] || b;
    // BOTH team names must match the same Flashscore fixture (home/away order may be swapped)
    const c = day.map(o => { const h1 = sim(A, o.AE), a1 = sim(Bn, o.AF), h2 = sim(A, o.AF), a2 = sim(Bn, o.AE);
      const both1 = h1 > 0 && a1 > 0, both2 = h2 > 0 && a2 > 0; const s1 = h1 + a1, s2 = h2 + a2;
      return { o, both: both1 || both2, s: Math.max(s1, s2), aIsHome: both1 && both2 ? s1 >= s2 : both1 || (!both2 && s1 >= s2) }; })
      .sort((x, y) => (y.both - x.both) || (y.s - x.s))[0];
    if (!c || c.s === 0) { rep.notFound.push(`${label} (${league})`); continue; }
    if (!c.both) { rep.mismatch.push(`${label} ${ko} -> Flashscore has ${c.o.AE} v ${c.o.AF} ${eat(c.o.AD * 1000)}`); continue; }
    const o = c.o, koTs = o.AD * 1000;
    if (Date.now() > koTs + 60 * 60000) { rep.past.push(`${o.AE} v ${o.AF}`); continue; }
    if (M.matches[o.AA]) { rep.dup.push(`${o.AE} v ${o.AF}`); continue; }
    const aHi = pa > pb; const hiIsHome = c.aIsHome ? aHi : !aHi;
    const fko = eat(koTs);
    if (fko !== ko.padStart(5, '0')) rep.koDiff.push(`${o.AE} v ${o.AF}: list ${ko}, Flashscore ${fko}`);
    M.matches[o.AA] = {
      id: o.AA, href: `/match/football/${o.WU}-${o.PX}/${o.WV}-${o.PY}/`, home: o.AE, away: o.AF, homeId: o.PX, awayId: o.PY, homeSlug: o.WU, awaySlug: o.WV,
      hi: hiIsHome ? 'home' : 'away', hiTeam: hiIsHome ? o.AE : o.AF, hiPct, lo: hiIsHome ? o.AF : o.AE, loPct: Math.min(pa, pb), league, ko: fko, date: eatDate(koTs), koTs,
    };
    S.matches[o.AA] = { status: 'pending', result: null };
    rep.found.push(`${fko} ${o.AE} v ${o.AF}`); added++;
  }
  if (added) S.summarySent = false;
  S.processedIncoming = txt;
  const sec = (t, a) => `${t} (${a.length}):\n` + (a.length ? a.join('\n') : '-') + '\n';
  fs.writeFileSync('report.txt', `LOAD REPORT ${new Date().toISOString()}\nAdded: ${added}\n\n` + sec('Loaded', rep.found) + sec('Not found', rep.notFound) + sec('Mismatched pairing (not loaded)', rep.mismatch) + sec('Outside 40-85%', rep.range) + sec('Equal %', rep.equal) + sec('Finished / >60 min past kickoff', rep.past) + sec('Kickoff time differs (Flashscore used)', rep.koDiff) + sec('Already loaded', rep.dup));
  save(`load ${added} matches`);
  log('loaded', added);
  const pending = Object.values(M.matches).filter(m => S.matches[m.id] && S.matches[m.id].status !== 'done').length;
  let msg = `📥 FS40 cloud: ${added} matches loaded (now monitoring ${pending} unfinished)\n` + rep.found.join('\n');
  const extra = [['Not found', rep.notFound], ['Mismatched, not loaded', rep.mismatch], ['Outside 40-85%', rep.range], ['Equal %', rep.equal], ['Finished / >60 min past', rep.past], ['Kickoff changed (Flashscore used)', rep.koDiff]].filter(x => x[1].length);
  for (const [t, a] of extra) msg += `\n\n${t}:\n` + a.join('\n');
  for (let i = 0; i < msg.length; i += 3900) { try { await tg(msg.slice(i, i + 3900), true); } catch (e) { log('tg load msg failed', e.message); } }
}

// ---------- decision ----------
function cond1(m, st) {
  const hiS = m.hi === 'home' ? st.hs : st.as, hiT = m.hi === 'home' ? st.ht : st.at;
  const loS = m.hi === 'home' ? st.as : st.hs, loT = m.hi === 'home' ? st.at : st.ht;
  return hiS < 5 && hiT < 3 && loS < 4 && loT < 2 && loS <= hiS;
}
function decide(id, result, why, extra = {}) { Object.assign(S.matches[id], { status: 'done', result, why, decidedAt: Date.now(), ...extra }); }

async function htCheck(m) {
  await sleep(5000); // a few seconds after Half Time
  const inc = await incidents(m.id);
  if (inc.red) return decide(m.id, 'red', 'red card', { score: inc.score });
  const st = await stats(m.id);
  if (!st) return decide(m.id, 'nostats', 'HT stats not readable', { score: inc.score });
  const s = `${st.hs}(${st.ht}) - ${st.as}(${st.at})`;
  if (!cond1(m, st)) return decide(m.id, 'c1_fail', 'Condition 1 failed ' + s, { score: inc.score });
  let f = null; try { f = await form(m); } catch (e) { f = null; }
  if (!f) return decide(m.id, 'c1_noform', 'passed C1, form not verifiable ' + s, { score: inc.score });
  const hiF = m.hi === 'home' ? f.home : f.away, loF = m.hi === 'home' ? f.away : f.home;
  const hiL = hiF.filter(x => x === 'L').length, loW = loF.filter(x => x === 'W').length;
  if (!(hiL >= 2 && loW >= 2)) return decide(m.id, 'c1_formfail', `passed C1, form failed (${m.hiTeam} ${hiF.join('')}, ${m.lo} ${loF.join('')}) ` + s, { score: inc.score });
  // QUALIFIES — claim first (save), then send once
  decide(m.id, 'alert', 'qualified', { score: inc.score, alertPending: true });
  save('alert ' + m.id);
  const hiSt = m.hi === 'home' ? [st.hs, st.ht] : [st.as, st.at], loSt = m.hi === 'home' ? [st.as, st.at] : [st.hs, st.ht];
  const msg = `🚨 HALF-TIME QUALIFYING ALERT\n${m.home} v ${m.away}\n${m.league} | KO ${m.ko} EAT\nScore at check: ${inc.score || '?'}\n` +
    `Higher: ${m.hiTeam} ${m.hiPct}% — shots ${hiSt[0]}, on target ${hiSt[1]} | last 5 ${hiF.join('')}\n` +
    `Lower: ${m.lo} ${m.loPct}% — shots ${loSt[0]}, on target ${loSt[1]} | last 5 ${loF.join('')}\n` +
    `No red cards. Condition 1 + Final Analysis met.\n${SITE}${m.href}?mid=${m.id}`;
  await tg(msg, false);
  S.matches[m.id].alertPending = false; S.matches[m.id].alertSent = true;
}

// ---------- main loop ----------
let failRounds = 0, lastPull = 0;
async function round() {
  const now = Date.now(); let tried = 0, failed = 0, changed = false;
  const due = Object.values(M.matches).filter(m => S.matches[m.id] && S.matches[m.id].status !== 'done' && now >= m.koTs + 30 * 60000);
  for (const m of due) {
    tried++;
    try {
      // resend an alert that was claimed but not confirmed sent (crash between save and send)
      if (S.matches[m.id].alertPending) { continue; }
      if (now > m.koTs + 4 * 3600000) { decide(m.id, 'notplayed', 'no half time seen within 4h'); changed = true; continue; }
      const s = await status(m.id);
      if (s.stage === '38') { await htCheck(m); changed = true; log(m.home, 'v', m.away, '->', S.matches[m.id].result); }
      else if (s.type === '3' || (s.type === '2' && s.stage === '13')) {
        // missed only when Flashscore clearly shows 2nd Half (13) or Finished (type 3); any other live label = keep checking
        const late = (S.matches[m.id].firstPoll || now) > m.koTs + 50 * 60000;
        decide(m.id, 'missed', (late ? 'monitor started late' : 'missed the half-time window') + ` (status ${s.type}/${s.stage || '-'})`); changed = true;
        if (late) S.lateMissed = (S.lateMissed || []).concat(`${m.home} v ${m.away}`);
      } else if (s.type === '1' && /^(4|5|9|10|11|36|37|54)$/.test(s.stage || '')) { decide(m.id, 'notplayed', 'postponed/cancelled'); changed = true; }
      else {
        if (!S.matches[m.id].firstPoll) S.matches[m.id].firstPoll = now;
        // record every Flashscore status seen, so unusual labels can be checked later
        const code = `${s.type || '-'}/${s.stage || '-'}`; const seen = S.matches[m.id].seen || (S.matches[m.id].seen = []);
        if (!seen.includes(code)) { seen.push(code); changed = true; }
      }
    } catch (e) { failed++; log('err', m.home, e.message.slice(0, 100)); }
  }
  failRounds = tried && failed === tried ? failRounds + 1 : 0;
  const today = eatDate(now);
  if (failRounds >= 3 && S.warnDay !== today) { S.warnDay = today; changed = true; try { await tg('⚠️ FS40 cloud: Flashscore could not be read for 3 rounds in a row. Alerts may be missed.', true); } catch (e) {} }
  if (S.lateMissed && S.lateMissed.length) { try { await tg('⚠️ FS40 cloud started late — missed: ' + S.lateMissed.join(', '), true); } catch (e) {} S.lateMissed = []; changed = true; }
  const ms = Object.values(M.matches);
  if (ms.length && !S.summarySent && ms.every(m => S.matches[m.id] && S.matches[m.id].status === 'done')) {
    const r = ms.map(m => S.matches[m.id].result); const cnt = k => r.filter(x => x === k).length;
    const recent = ms.filter(m => S.matches[m.id].decidedAt > now - 30 * 3600000);
    const rr = recent.map(m => S.matches[m.id].result); const c = k => rr.filter(x => x === k).length;
    try { await tg(`📋 FS40 cloud summary: ${recent.length} matches checked — alerts ${c('alert')}, Condition 1 passed but form failed ${c('c1_formfail') + c('c1_noform')}, Condition 1 failed ${c('c1_fail')}, red cards ${c('red')}, no stats ${c('nostats')}, missed ${c('missed')}, not played ${c('notplayed')}.`, true); } catch (e) {}
    S.summarySent = true; changed = true;
  }
  if (changed) save('progress');
}

async function dispatchNext() {
  try {
    const r = await fetch(`https://api.github.com/repos/${process.env.REPO}/actions/workflows/monitor.yml/dispatches`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json' }, body: JSON.stringify({ ref: 'main' }) });
    log('next run requested', r.status);
  } catch (e) { log('dispatch failed', e.message); }
}

(async () => {
  if (process.env.MODE === 'test') return testMode();
  if (process.env.MODE === 'tgtest') { if (!TG_TOKEN || !TG_CHAT) { console.error('SECRETS MISSING: TG_TOKEN=' + !!TG_TOKEN + ' TG_CHAT=' + !!TG_CHAT); process.exit(2); } await tg('✅ FS40 cloud test: monitor loaded on GitHub.', false); log('telegram ok'); return; }
  await loadIncoming();
  // finish any alert claimed by a run that died before sending
  for (const m of Object.values(M.matches)) if (S.matches[m.id] && S.matches[m.id].alertPending) { log('alert pending from a previous run, not resent to avoid duplicates:', m.home); }
  while (true) {
    if (Date.now() - lastPull > PULL_MS) { pull(); lastPull = Date.now();
      if (codeHash() !== CODE0) { save('code updated'); await dispatchNext(); log('monitor code changed — restarting with new code'); break; }
      await loadIncoming(); }
    await round();
    const open = Object.values(M.matches).filter(m => S.matches[m.id] && S.matches[m.id].status !== 'done');
    if (!open.length) { log('nothing pending — exit'); break; }
    if (Date.now() - START > RUN_LIMIT_MS) { save('handover'); await dispatchNext(); log('handing over to next run'); break; }
    await sleep(LOOP_MS);
  }
})().catch(e => { console.error(e); process.exit(1); });

// ---------- connection test ----------
async function testMode() {
  const id = process.env.TEST_ID || '2Z2MSJzP';
  const out = [];
  const t = async (name, fn) => { try { const v = await fn(); out.push(`OK   ${name}: ${JSON.stringify(v).slice(0, 150)}`); } catch (e) { out.push(`FAIL ${name}: ${e.message}`); } };
  await t('status', () => status(id));
  await t('stats', () => stats(id));
  await t('incidents', () => incidents(id));
  await t('form', () => form({ id, koTs: Date.now() + 864e5 }));
  await t('fixtures page', async () => (await fixtures('england/championship')).length + ' fixtures');
  fs.writeFileSync('test-result.txt', new Date().toISOString() + '\n' + out.join('\n') + '\n');
  console.log(out.join('\n'));
  sh('git add test-result.txt');
  sh('git -c user.name=fs40-bot -c user.email=fs40-bot@users.noreply.github.com commit -q -m "connection test result"');
  for (let i = 0; i < 3; i++) { try { sh('git pull --rebase -q'); sh('git push -q'); break; } catch (e) {} }
}

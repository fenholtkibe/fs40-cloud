// One-off RE-CHECK of matches wrongly marked "missed" (read-only: writes recheck.txt only, no Telegram)
'use strict';
const fs = require('fs');
const FEED = 'https://global.flashscore.ninja/43/x/feed/';
const SITE = 'https://www.flashscore.co.ke';
const HDR = { 'x-fsign': 'SW9D1eZo', 'Referer': SITE + '/', 'Origin': SITE, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' };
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

// 1st-half stats ONLY (never full-match)
async function htStats(id) {
  const t = await get(FEED + 'df_st_1_' + id); const secs = {}; let cur = null;
  for (const r of recs(t)) { if (r.SE) { cur = r.SE; secs[cur] = {}; } if (cur && r.SD) secs[cur][r.SD] = [r.SH, r.SI]; }
  const s = secs['1st Half']; if (!s || !s['34'] || !s['13']) return null;
  const n = v => (v === undefined || v === '' || isNaN(+v)) ? null : +v;
  const o = { hs: n(s['34'][0]), as: n(s['34'][1]), ht: n(s['13'][0]), at: n(s['13'][1]) };
  return Object.values(o).some(v => v === null) ? null : o;
}
(async () => {
  const M = JSON.parse(fs.readFileSync('matches.json', 'utf8')).matches, S = JSON.parse(fs.readFileSync('state.json', 'utf8')).matches;
  const date = (fs.readFileSync('recheck-trigger.txt', 'utf8').trim().split('\n')[0] || '').trim();
  const list = Object.values(M).filter(m => m.date === date && S[m.id] && S[m.id].result === 'missed').sort((a, b) => a.koTs - b.koTs);
  const out = [];
  for (const m of list) {
    const L = `${m.ko} ${m.home} v ${m.away} (higher: ${m.hiTeam} ${m.hiPct}%)`;
    try {
      const sx = await status(m.id); const raw = (recs(await get(FEED + 'dc_1_' + m.id))[0] || {}); const L2 = ` [status ${sx.type}/${sx.stage}]`;
      const inc = await incidents(m.id);
      const st = await htStats(m.id);
      const s = st ? ` | HT shots ${m.home} ${st.hs}(${st.ht}) - ${st.as}(${st.at}) ${m.away}` : '';
      if (inc.red) { out.push(`RED CARD 1H | ${L} | HT ${inc.score}${s}`); continue; }
      if (!st) { out.push(`NO 1H STATS | ${L}${L2} | HT ${inc.score}`); continue; }
      const hiS = m.hi === 'home' ? st.hs : st.as, hiT = m.hi === 'home' ? st.ht : st.at, loS = m.hi === 'home' ? st.as : st.hs, loT = m.hi === 'home' ? st.at : st.ht;
      if (!(hiS < 5 && hiT < 3 && loS < 4 && loT < 2 && loS <= hiS)) { out.push(`FAILED C1 | ${L} | HT ${inc.score}${s}`); continue; }
      let f = null; try { f = await form(m); } catch (e) {}
      if (!f) { out.push(`PASSED C1, FORM UNVERIFIED | ${L} | HT ${inc.score}${s}`); continue; }
      const hiF = m.hi === 'home' ? f.home : f.away, loF = m.hi === 'home' ? f.away : f.home;
      const ok = hiF.filter(x => x === 'L').length >= 2 && loF.filter(x => x === 'W').length >= 2;
      out.push(`${ok ? '*** QUALIFIED (C1 + FINAL ANALYSIS)' : 'PASSED C1, FORM FAILED'} | ${L} | HT ${inc.score}${s} | last5 ${m.hiTeam} ${hiF.join('')}, ${m.lo} ${loF.join('')}`);
    } catch (e) { out.push(`ERROR ${e.message.slice(0, 60)} | ${L}`); }
  }
  fs.writeFileSync('recheck.txt', `RE-CHECK ${new Date().toISOString()} — ${list.length} matches marked missed on ${date}\n` + out.join('\n') + '\n');
  console.log(out.join('\n'));
})();

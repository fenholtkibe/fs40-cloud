const fs = require('fs');
const id = process.argv[2];
const H = { 'x-fsign': 'SW9D1eZo', Referer: 'https://www.flashscore.co.ke/', Origin: 'https://www.flashscore.co.ke', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0' };
const recs = t => t.split('~').map(r => { const o = {}; for (const p of r.split('¬')) { const i = p.indexOf('÷'); if (i > 0 && !(p.slice(0, i) in o)) o[p.slice(0, i)] = p.slice(i + 1); } return o; });
(async () => {
  const out = [];
  for (const f of ['dc_1_', 'df_st_1_', 'df_sui_1_', 'df_hh_1_']) {
    let t = ''; try { const r = await fetch('https://global.flashscore.ninja/43/x/feed/' + f + id, { headers: H }); t = await r.text(); out.push(`== ${f} HTTP ${r.status} len ${t.length}`); } catch (e) { out.push(`== ${f} ERR ${e.message}`); continue; }
    if (f === 'dc_1_') out.push(JSON.stringify(recs(t)[0]).slice(0, 400));
    if (f === 'df_st_1_') { let sec = ''; for (const r of recs(t)) { if (r.SE) { sec = r.SE; out.push('-- ' + sec); } if (r.SD) out.push(`${sec} | ${r.SD} ${r.SG || ''}: ${r.SH} - ${r.SI}`); } }
    if (f === 'df_sui_1_') for (const r of recs(t)) { if (r.AC) out.push('-- ' + r.AC + ' ' + (r.IG ?? '') + '-' + (r.IH ?? '')); else if (r.IB || r.IK) out.push(`${r.IB || ''}' ${r.IK || ''} ${r.IF || ''}`); }
    if (f === 'df_hh_1_') { let n = 0; for (const r of recs(t)) { if (r.KA !== undefined) { if (++n > 1) break; out.push('-- ' + r.KA); } if (r.KB !== undefined) out.push('  ' + r.KB); if (r.KP && r.AC === '3') out.push(`    ${new Date(+r.KC * 1000).toISOString().slice(0, 10)} ${r.KJ || ''} v ${r.KK || ''} ${r.KU || ''}-${r.KT || ''} ${r.WIS || ''}`); } }
  }
  fs.writeFileSync('diag/result.txt', out.join('\n') + '\n');
})();

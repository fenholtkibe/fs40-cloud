// Sends a silent Telegram list of all unfinished loaded matches (run by the "FS40 notify" workflow)
const fs = require('fs');
const M = JSON.parse(fs.readFileSync('matches.json', 'utf8')), S = JSON.parse(fs.readFileSync('state.json', 'utf8'));
const open = Object.values(M.matches).filter(m => S.matches[m.id] && S.matches[m.id].status !== 'done').sort((a, b) => a.koTs - b.koTs);
const day = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
let msg = `📥 FS40 cloud: ${open.length} matches loaded and being monitored\n`, last = '';
for (const m of open) { if (m.date !== last) { msg += `\n${day(m.date)}\n`; last = m.date; } msg += `${m.ko} ${m.home} v ${m.away} (${m.hiTeam} ${m.hiPct}%)\n`; }
(async () => {
  for (let i = 0; i < msg.length; i += 3900) {
    const body = new URLSearchParams({ chat_id: process.env.TG_CHAT, text: msg.slice(i, i + 3900), disable_notification: 'true' });
    const j = await (await fetch('https://api.telegram.org/bot' + process.env.TG_TOKEN + '/sendMessage', { method: 'POST', body })).json();
    if (!j.ok) { console.error(j.description); process.exit(1); }
  }
  console.log('sent', open.length);
})();

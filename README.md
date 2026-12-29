# FS40 cloud monitor
Half-time Telegram alerts that run on GitHub's servers, so no laptop is needed.
- `incoming.txt`: new match lists (one line per match: TeamA|pctA|TeamB|pctB|country/league|HH:MM|YYYY-MM-DD|League)
- `report.txt`: what was loaded, not found, or left out
- `state.json`: progress (decided matches, alerts sent)
Telegram details are kept in the repository's encrypted secrets (TG_TOKEN, TG_CHAT), never in these files.

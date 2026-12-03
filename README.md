# Time Zone Helper

**Live:** https://afonsobranco.github.io/timezone-helper/

A small, client-side web app for working across time zones:

- **Zones** — your home zone (from the browser) plus any cities or IANA zones. Each row shows the local time, date, UTC offset and abbreviation, with a 24-hour strip where working hours are highlighted. Drag along the strips (or use the arrow keys on the slider) to move every row at once, pick any date, and see when everyone is in working hours.
- **Quick convert** — type `15:00 New York`, `3pm Tokyo tomorrow`, `9:30 UTC`, `noon London fri` or `15h30 Lisboa` and every row jumps to that moment.
- **Cron** — paste a cron expression (5 fields, lists, ranges, steps, `MON-FRI`, `JAN`, `@daily`…) to get a plain-English description and the next 5 or 10 runs. A "runs in UTC" switch (GitHub Actions and most cloud schedulers) shows what that is in local time, including the winter/summer shift.
- Copy the times as text, or copy a link that holds your places and the selected time.
- Light and dark mode (follows the system, with a manual toggle), installable as a PWA, works offline.

All time zone maths uses the browser's own `Intl.DateTimeFormat`, so it is daylight-saving-correct for any date, including half-hour zones like India and Nepal.

## Files

| File | What it does |
|------|--------------|
| `index.html` | Markup and styles |
| `core.js` | Zone maths, city search, quick-convert parser, cron parser/describer/scheduler (no DOM) |
| `app.js` | UI |
| `sw.js`, `manifest.webmanifest`, `icons/` | PWA |
| `test/core.test.mjs` | Tests for `core.js` — run `node test/core.test.mjs` |

No dependencies and no build step. To run locally, serve the folder with any static server and open it.

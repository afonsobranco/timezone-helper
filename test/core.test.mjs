// Run: node test/core.test.mjs
import { createRequire } from 'node:module';
const T = createRequire(import.meta.url)('../core.js');
let fail = 0, pass = 0;
const eq = (a, b, msg) => { if (JSON.stringify(a) === JSON.stringify(b)) pass++; else { fail++; console.log('FAIL', msg, '\n  got     ', a, '\n  expected', b); } };
const iso = t => new Date(t).toISOString().slice(0, 16) + 'Z';
const local = (z, t) => { const p = T.wallParts(z, t); return `${p.y}-${T.pad(p.mo)}-${T.pad(p.d)} ${T.pad(p.h)}:${T.pad(p.mi)} ${p.off}`; };

// Offsets & DST
eq(T.offsetMinutes('Europe/Lisbon', Date.UTC(2026, 0, 15)), 0, 'Lisbon winter');
eq(T.offsetMinutes('Europe/Lisbon', Date.UTC(2026, 6, 15)), 60, 'Lisbon summer');
eq(T.offsetMinutes('Asia/Kolkata', Date.UTC(2026, 6, 15)), 330, 'Kolkata');
eq(T.offsetMinutes('Asia/Kathmandu', Date.UTC(2026, 6, 15)), 345, 'Kathmandu');
// US changes 8 Mar 2026, EU 29 Mar 2026: gap is 4h on 20 Mar
eq(T.offsetMinutes('America/New_York', Date.UTC(2026, 2, 20, 12)) - T.offsetMinutes('Europe/Lisbon', Date.UTC(2026, 2, 20, 12)), -240, 'NY-Lisbon mid March 2026 = -4h');
eq(T.offsetMinutes('America/New_York', Date.UTC(2026, 3, 20, 12)) - T.offsetMinutes('Europe/Lisbon', Date.UTC(2026, 3, 20, 12)), -300, 'NY-Lisbon April = -5h');
// EU back 25 Oct 2026, US 1 Nov 2026
eq(T.offsetMinutes('America/New_York', Date.UTC(2026, 9, 28, 12)) - T.offsetMinutes('Europe/Lisbon', Date.UTC(2026, 9, 28, 12)), -240, 'NY-Lisbon late Oct = -4h');
// zonedToUtc gap/overlap: Lisbon spring forward 29 Mar 2026 01:00 -> 02:00
eq(T.zonedToUtc('Europe/Lisbon', 2026, 3, 29, 1, 30), { t: Date.UTC(2026, 2, 29, 1, 30), gap: true, overlap: false }, 'Lisbon gap');
eq(iso(T.zonedToUtc('Europe/Lisbon', 2026, 10, 25, 1, 30).t), '2026-10-25T00:30Z', 'Lisbon overlap picks first');
eq(T.zonedToUtc('Europe/Lisbon', 2026, 10, 25, 1, 30).overlap, true, 'overlap flag');
eq(iso(T.zonedToUtc('America/New_York', 2026, 3, 8, 3, 0).t), '2026-03-08T07:00Z', 'NY after spring');
eq(iso(T.zonedToUtc('Asia/Kolkata', 2026, 12, 3, 9, 0).t), '2026-12-03T03:30Z', 'Kolkata 9:00');
eq(iso(T.zonedToUtc('UTC+05:30', 2026, 12, 3, 9, 0).t), '2026-12-03T03:30Z', 'fixed offset');
const tr = T.nextTransition('Europe/Lisbon', Date.UTC(2026, 11, 3));
eq(iso(tr.t), '2027-03-28T01:00Z', 'next Lisbon transition');

// Search
const top = q => (T.searchPlaces(q, 1)[0] || {}).zone;
eq(top('New York'), 'America/New_York', 'search NY');
eq(top('sao paulo'), 'America/Sao_Paulo', 'search SP no accent');
eq(top('São Paulo'), 'America/Sao_Paulo', 'search SP accent');
eq(top('tokyo'), 'Asia/Tokyo', 'tokyo');
eq(top('kolkata'), 'Asia/Kolkata', 'kolkata');
eq(top('America/Chicago'), 'America/Chicago', 'iana');
eq(top('utc+5:30'), 'UTC+05:30', 'offset');
eq(top('lisboa'), 'Europe/Lisbon', 'lisboa');
eq(top('pst'), 'America/Los_Angeles', 'pst');

// Quick convert. now = Thu 3 Dec 2026 10:00 UTC
const now = Date.UTC(2026, 11, 3, 10, 0);
const ctx = { homeZone: 'Europe/Lisbon', now, baseT: now };
const qc = s => { const r = T.parseQuick(s, ctx); return r.error !== undefined ? 'ERR ' + r.error : iso(r.t) + ' ' + r.zone; };
eq(qc('15:00 New York'), '2026-12-03T20:00Z America/New_York', 'qc1');
eq(qc('3pm Tokyo tomorrow'), '2026-12-04T06:00Z Asia/Tokyo', 'qc2');
eq(qc('9:30 UTC'), '2026-12-03T09:30Z UTC', 'qc3');
eq(qc('noon london fri'), '2026-12-04T12:00Z Europe/London', 'qc4');
eq(qc('15h30 lisboa'), '2026-12-03T15:30Z Europe/Lisbon', 'qc5');
eq(qc('15:00'), '2026-12-03T15:00Z Europe/Lisbon', 'qc6 home');
eq(qc('9am PST'), '2026-12-03T17:00Z America/Los_Angeles', 'qc7');
eq(qc('2026-03-20 15:00 Lisbon'), '2026-03-20T15:00Z Europe/Lisbon', 'qc8');
eq(qc('20 mar 10:00 new york'), '2026-03-20T14:00Z America/New_York', 'qc9 same year');
eq(qc('9:30 jan 5 tokyo'), '2026-01-05T00:30Z Asia/Tokyo', 'qc10');
eq(qc('10am in Mumbai'), '2026-12-03T04:30Z Asia/Kolkata', 'qc11');
eq(qc('3pm são paulo'), '2026-12-03T18:00Z America/Sao_Paulo', 'qc12');
eq(qc('15:00 Narnia').startsWith('ERR'), true, 'qc err');
eq(qc('tokyo').startsWith('ERR'), true, 'qc no time');
eq(qc('9 tokyo'), '2026-12-03T00:00Z Asia/Tokyo', 'bare hour');

// Cron parse errors
const ce = s => { try { T.parseCron(s); return 'ok'; } catch (e) { return e.field + ' ' + e.message; } };
for (const bad of ['', '* * * *', '0 0 * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8', '5-2 * * * *', '*/0 * * * *', '1,,2 * * * *', '* * * * MONDAY', '@foo', '@reboot', '* * L * *', '* * * * 5#2', 'a b c d e'])
  console.log(JSON.stringify(bad).padEnd(18), ce(bad));
eq(ce('17 6 * * *'), 'ok', 'ok1');
eq(ce('*/15 9-17 * * MON-FRI'), 'ok', 'ok2');
eq(ce('0 0 1 JAN,jul *'), 'ok', 'ok3');
eq(ce('0 0 * * 7'), 'ok', 'ok4');

// Next runs
const runs = (expr, zone, from, n = 5) => T.nextRuns(T.parseCron(expr), zone, from, n).map(r => iso(r.t));
eq(runs('17 6 * * *', 'UTC', now, 3), ['2026-12-04T06:17Z', '2026-12-05T06:17Z', '2026-12-06T06:17Z'], 'daily utc');
eq(runs('*/15 9-17 * * 1-5', 'UTC', Date.UTC(2026, 11, 4, 17, 40), 3), ['2026-12-04T17:45Z', '2026-12-07T09:00Z', '2026-12-07T09:15Z'], 'business');
eq(runs('0 0 1 * *', 'UTC', now, 2), ['2027-01-01T00:00Z', '2027-02-01T00:00Z'], 'monthly');
eq(runs('0 0 29 2 *', 'UTC', now, 1), ['2028-02-29T00:00Z'], 'leap');
eq(runs('0 12 13 * 5', 'UTC', now, 3), ['2026-12-04T12:00Z', '2026-12-11T12:00Z', '2026-12-13T12:00Z'], 'dom OR dow');
eq(runs('0 12 */2 * 5', 'UTC', now, 2), ['2026-12-11T12:00Z', '2026-12-25T12:00Z'], 'dom star-step AND dow');
eq(runs('@weekly', 'UTC', now, 1), ['2026-12-06T00:00Z'], 'weekly sunday');
eq(runs('30 1 * * *', 'Europe/Lisbon', Date.UTC(2027, 2, 27, 12), 3), ['2027-03-28T01:00Z', '2027-03-29T00:30Z', '2027-03-30T00:30Z'], 'lisbon gap shifted');
eq(runs('30 1 * * *', 'Europe/Lisbon', Date.UTC(2026, 9, 24, 12), 2), ['2026-10-25T00:30Z', '2026-10-26T01:30Z'], 'lisbon overlap once');
eq(runs('0 9 * * *', 'Asia/Kolkata', now, 1), ['2026-12-04T03:30Z'], 'kolkata cron');
eq(T.nextRuns(T.parseCron('0 0 30 2 *'), 'UTC', now, 1).length, 0, 'never');
// UTC 17 6 → Lisbon local winter/summer
eq(local('Europe/Lisbon', Date.UTC(2027, 0, 10, 6, 17)).slice(11, 16), '06:17', 'winter local');
eq(local('Europe/Lisbon', Date.UTC(2027, 6, 10, 6, 17)).slice(11, 16), '07:17', 'summer local');

// Descriptions
for (const e of ['17 6 * * *', '* * * * *', '*/5 * * * *', '0 * * * *', '5 * * * *', '*/15 9-17 * * 1-5', '0 */6 * * *', '0 */2 * * *', '30 8 * * MON-FRI', '0 0 1 * *', '0 0 1 1 *', '@weekly', '0 9,17 * * *', '0,30 9-17 * * *', '15 14 1 * *', '0 22 * * 1-5', '0 12 13 * 5', '* 9 * * *', '0 0 * JAN,JUL *', '0 0 1 */3 *', '0-30 * * * *', '0 0 31 * *', '5 4 * * sun', '0 8-18/2 * * *', '23 0-20/2 * * *', '0 0,12 1 */2 *'])
  console.log(e.padEnd(18), T.describeCron(T.parseCron(e)).text);
console.log(T.abbreviation('Europe/Lisbon', now), T.abbreviation('America/New_York', now), T.abbreviation('Asia/Tokyo', now), T.abbreviation('Asia/Kolkata', now), T.abbreviation('Australia/Sydney', now), T.abbreviation('Asia/Calcutta', now));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

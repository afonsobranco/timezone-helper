/* Time Zone Helper — core logic (no DOM).
   Zone math on top of Intl.DateTimeFormat, a city list, the quick-convert parser and a cron engine.
   Works in the browser (window.TZCore) and in Node (module.exports) for tests. */
(function (root) {
  'use strict';

  const MIN = 60000, HOUR = 3600000, DAY = 86400000;
  const pad = n => String(n).padStart(2, '0');
  const deaccent = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const norm = s => deaccent(String(s).toLowerCase()).replace(/[_\-./,]+/g, ' ').replace(/\s+/g, ' ').trim();

  /* ───────────── Zone math ───────────── */

  // Fixed offsets are stored as "UTC+05:30" so half-hour offsets work everywhere.
  const FIXED_RE = /^UTC([+-])(\d{2}):(\d{2})$/;
  function fixedOffset(zone) {
    const m = FIXED_RE.exec(zone);
    return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : null;
  }
  function fixedZoneId(mins) {
    if (mins === 0) return 'UTC';
    const a = Math.abs(mins);
    return `UTC${mins < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  }

  const dtfCache = new Map();
  function dtf(zone) {
    let f = dtfCache.get(zone);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: zone, hourCycle: 'h23',
        year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
      });
      dtfCache.set(zone, f);
    }
    return f;
  }

  const validCache = new Map();
  function isValidZone(zone) {
    if (typeof zone !== 'string' || !zone) return false;
    if (fixedOffset(zone) !== null) return true;
    if (validCache.has(zone)) return validCache.get(zone);
    let ok = true;
    try { dtf(zone); } catch { ok = false; }
    validCache.set(zone, ok);
    return ok;
  }

  // Canonical id, so Asia/Kolkata and Asia/Calcutta count as the same zone.
  const canonCache = new Map();
  function canonical(zone) {
    if (fixedOffset(zone) !== null) return zone;
    if (canonCache.has(zone)) return canonCache.get(zone);
    let c = zone;
    try { c = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone; } catch { /* keep */ }
    if (c === 'Etc/UTC' || c === 'Etc/GMT' || c === 'GMT') c = 'UTC';
    canonCache.set(zone, c);
    return c;
  }

  /** Offset from UTC in minutes for `zone` at instant `t` (ms). */
  function offsetMinutes(zone, t) {
    const fx = fixedOffset(zone);
    if (fx !== null) return fx;
    const p = {};
    for (const { type, value } of dtf(zone).formatToParts(t)) p[type] = value;
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return Math.round((asUtc - Math.floor(t / 1000) * 1000) / MIN);
  }

  /** Wall-clock fields for `zone` at instant `t`. */
  function wallParts(zone, t) {
    const off = offsetMinutes(zone, t);
    const d = new Date(t + off * MIN);
    return {
      y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(),
      h: d.getUTCHours(), mi: d.getUTCMinutes(), dow: d.getUTCDay(), off,
      wall: t + off * MIN, // the wall time expressed as a UTC timestamp (handy for formatting)
    };
  }

  /** Wall time in `zone` → instant. Overlaps (clocks back) pick the earlier instant;
      gaps (clocks forward) shift forward by the gap and set `gap: true`. */
  function zonedToUtc(zone, y, mo, d, h, mi) {
    const wall = Date.UTC(y, mo - 1, d, h, mi);
    const fx = fixedOffset(zone);
    if (fx !== null) return { t: wall - fx * MIN, gap: false, overlap: false };
    const oBefore = offsetMinutes(zone, wall - DAY), oAfter = offsetMinutes(zone, wall + DAY);
    const cands = [];
    for (const o of new Set([oBefore, oAfter])) {
      const t = wall - o * MIN;
      if (offsetMinutes(zone, t) === o) cands.push(t);
    }
    if (cands.length) return { t: Math.min(...cands), gap: false, overlap: cands.length > 1 };
    return { t: wall - oBefore * MIN, gap: true, overlap: false };
  }

  /** Instant of the next offset change in `zone` after `from` (within ~14 months), or null. */
  function nextTransition(zone, from) {
    if (fixedOffset(zone) !== null) return null;
    let a = from, oa = offsetMinutes(zone, a);
    for (let i = 0; i < 430; i++) {
      const b = a + DAY, ob = offsetMinutes(zone, b);
      if (ob !== oa) {
        let lo = a, hi = b; // offset(lo) = oa, offset(hi) != oa
        while (hi - lo > MIN) {
          const mid = lo + Math.floor((hi - lo) / 2 / MIN) * MIN || lo + MIN;
          if (offsetMinutes(zone, mid) === oa) lo = mid; else hi = mid;
        }
        return { t: hi, from: oa, to: offsetMinutes(zone, hi) };
      }
      a = b;
    }
    return null;
  }

  function formatOffset(mins) {
    if (mins === 0) return 'UTC±0';
    const a = Math.abs(mins), h = Math.floor(a / 60), m = a % 60;
    return `UTC${mins < 0 ? '−' : '+'}${h}${m ? ':' + pad(m) : ''}`;
  }
  /** "+5 h", "−3 h 30", "same time" */
  function formatDiff(mins) {
    if (mins === 0) return 'same time';
    const a = Math.abs(mins), h = Math.floor(a / 60), m = a % 60;
    return `${mins < 0 ? '−' : '+'}${h ? h + ' h' : ''}${h && m ? ' ' : ''}${m ? m + (h ? '' : ' min') : ''}`;
  }

  // Abbreviations: Intl only knows some per locale, so try a few and fall back to a small table.
  const ABBR_FALLBACK = {
    'Asia/Tokyo': 'JST', 'Asia/Seoul': 'KST', 'Asia/Singapore': 'SGT', 'Asia/Hong_Kong': 'HKT', 'Asia/Shanghai': 'CST',
    'Asia/Taipei': 'CST', 'Asia/Manila': 'PHT', 'Asia/Jakarta': 'WIB', 'Asia/Dubai': 'GST', 'Asia/Karachi': 'PKT',
    'Asia/Kathmandu': 'NPT', 'Asia/Katmandu': 'NPT', 'Asia/Dhaka': 'BST', 'Asia/Bangkok': 'ICT', 'Asia/Ho_Chi_Minh': 'ICT', 'Asia/Saigon': 'ICT',
    'America/Sao_Paulo': 'BRT', 'America/Buenos_Aires': 'ART', 'America/Argentina/Buenos_Aires': 'ART', 'America/Bogota': 'COT',
    'America/Lima': 'PET', 'Africa/Johannesburg': 'SAST', 'Africa/Nairobi': 'EAT', 'Africa/Lagos': 'WAT', 'Africa/Luanda': 'WAT',
    'Africa/Maputo': 'CAT', 'Europe/Moscow': 'MSK', 'Europe/Istanbul': 'TRT', 'Asia/Riyadh': 'AST', 'Asia/Qatar': 'AST',
    'Asia/Tehran': 'IRST', 'Asia/Jerusalem': null, 'Pacific/Auckland': null,
  };
  const abbrFmt = new Map();
  function abbreviation(zone, t) {
    if (zone === 'UTC') return 'UTC';
    if (fixedOffset(zone) !== null) return '';
    const off = offsetMinutes(zone, t);
    for (const loc of ['en-US', 'en-GB', 'en-IN', 'en-AU', 'en-NZ']) {
      const key = loc + zone;
      let f = abbrFmt.get(key);
      if (!f) { f = new Intl.DateTimeFormat(loc, { timeZone: zone, timeZoneName: 'short' }); abbrFmt.set(key, f); }
      const v = (f.formatToParts(t).find(p => p.type === 'timeZoneName') || {}).value || '';
      if (v && !/^(GMT|UTC)[+\-−]/.test(v) && !(v === 'GMT' && off !== 0)) return v;
    }
    const c = canonical(zone);
    const fb = ABBR_FALLBACK[zone] ?? ABBR_FALLBACK[c];
    return fb || '';
  }

  /* ───────────── Formatting ───────────── */

  function formatTime(h, mi, h12) {
    if (!h12) return `${pad(h)}:${pad(mi)}`;
    const ap = h < 12 ? 'am' : 'pm', hh = h % 12 || 12;
    return `${hh}:${pad(mi)} ${ap}`;
  }
  const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
  const dateFmtY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  /** "Thu 3 Dec" for a wallParts object. */
  function formatDate(p, withYear) { return (withYear ? dateFmtY : dateFmt).format(p.wall).replace(',', ''); }

  /* ───────────── Places ───────────── */

  // name | zone | country | aliases (comma-separated)
  const CITY_DATA = `Lisbon|Europe/Lisbon|Portugal|lisboa
Porto|Europe/Lisbon|Portugal|oporto
Funchal|Atlantic/Madeira|Portugal|madeira
Ponta Delgada|Atlantic/Azores|Portugal|azores,acores
London|Europe/London|United Kingdom|uk,britain,england
Edinburgh|Europe/London|United Kingdom|scotland
Manchester|Europe/London|United Kingdom|
Dublin|Europe/Dublin|Ireland|
Reykjavik|Atlantic/Reykjavik|Iceland|
Madrid|Europe/Madrid|Spain|
Barcelona|Europe/Madrid|Spain|
Canary Islands|Atlantic/Canary|Spain|las palmas,tenerife
Paris|Europe/Paris|France|
Brussels|Europe/Brussels|Belgium|bruxelles
Amsterdam|Europe/Amsterdam|Netherlands|holland
Luxembourg|Europe/Luxembourg|Luxembourg|
Berlin|Europe/Berlin|Germany|
Munich|Europe/Berlin|Germany|munchen
Frankfurt|Europe/Berlin|Germany|
Hamburg|Europe/Berlin|Germany|
Zurich|Europe/Zurich|Switzerland|
Geneva|Europe/Zurich|Switzerland|geneve
Vienna|Europe/Vienna|Austria|wien
Rome|Europe/Rome|Italy|roma
Milan|Europe/Rome|Italy|milano
Copenhagen|Europe/Copenhagen|Denmark|
Oslo|Europe/Oslo|Norway|
Stockholm|Europe/Stockholm|Sweden|
Helsinki|Europe/Helsinki|Finland|
Warsaw|Europe/Warsaw|Poland|warszawa
Prague|Europe/Prague|Czechia|praha
Budapest|Europe/Budapest|Hungary|
Bucharest|Europe/Bucharest|Romania|
Athens|Europe/Athens|Greece|
Sofia|Europe/Sofia|Bulgaria|
Kyiv|Europe/Kyiv|Ukraine|kiev
Istanbul|Europe/Istanbul|Türkiye|turkey
Moscow|Europe/Moscow|Russia|moskva
Cairo|Africa/Cairo|Egypt|
Casablanca|Africa/Casablanca|Morocco|
Lagos|Africa/Lagos|Nigeria|
Accra|Africa/Accra|Ghana|
Luanda|Africa/Luanda|Angola|
Maputo|Africa/Maputo|Mozambique|
Praia|Atlantic/Cape_Verde|Cabo Verde|cape verde
Nairobi|Africa/Nairobi|Kenya|
Johannesburg|Africa/Johannesburg|South Africa|joburg
Cape Town|Africa/Johannesburg|South Africa|
Tel Aviv|Asia/Jerusalem|Israel|
Jerusalem|Asia/Jerusalem|Israel|
Riyadh|Asia/Riyadh|Saudi Arabia|
Doha|Asia/Qatar|Qatar|
Dubai|Asia/Dubai|United Arab Emirates|uae
Abu Dhabi|Asia/Dubai|United Arab Emirates|
Tehran|Asia/Tehran|Iran|
Karachi|Asia/Karachi|Pakistan|
Mumbai|Asia/Kolkata|India|bombay
New Delhi|Asia/Kolkata|India|delhi,india
Bengaluru|Asia/Kolkata|India|bangalore
Chennai|Asia/Kolkata|India|madras
Kolkata|Asia/Kolkata|India|calcutta
Goa|Asia/Kolkata|India|
Kathmandu|Asia/Kathmandu|Nepal|
Dhaka|Asia/Dhaka|Bangladesh|
Yangon|Asia/Yangon|Myanmar|rangoon
Bangkok|Asia/Bangkok|Thailand|
Ho Chi Minh City|Asia/Ho_Chi_Minh|Vietnam|saigon,hcmc
Hanoi|Asia/Ho_Chi_Minh|Vietnam|
Jakarta|Asia/Jakarta|Indonesia|
Singapore|Asia/Singapore|Singapore|
Kuala Lumpur|Asia/Kuala_Lumpur|Malaysia|kl
Manila|Asia/Manila|Philippines|
Hong Kong|Asia/Hong_Kong|Hong Kong|hk
Macau|Asia/Macau|Macau|macao
Shanghai|Asia/Shanghai|China|china
Beijing|Asia/Shanghai|China|peking
Shenzhen|Asia/Shanghai|China|
Taipei|Asia/Taipei|Taiwan|
Seoul|Asia/Seoul|South Korea|korea
Tokyo|Asia/Tokyo|Japan|japan
Osaka|Asia/Tokyo|Japan|
Dili|Asia/Dili|Timor-Leste|east timor
Perth|Australia/Perth|Australia|
Darwin|Australia/Darwin|Australia|
Adelaide|Australia/Adelaide|Australia|
Brisbane|Australia/Brisbane|Australia|
Sydney|Australia/Sydney|Australia|
Melbourne|Australia/Melbourne|Australia|
Canberra|Australia/Sydney|Australia|
Hobart|Australia/Hobart|Australia|tasmania
Auckland|Pacific/Auckland|New Zealand|nz
Wellington|Pacific/Auckland|New Zealand|
Fiji|Pacific/Fiji|Fiji|suva
Honolulu|Pacific/Honolulu|United States|hawaii
Anchorage|America/Anchorage|United States|alaska
Los Angeles|America/Los_Angeles|United States|la,l a,hollywood
San Francisco|America/Los_Angeles|United States|sf,bay area,silicon valley
San Diego|America/Los_Angeles|United States|
Seattle|America/Los_Angeles|United States|
Las Vegas|America/Los_Angeles|United States|vegas
Vancouver|America/Vancouver|Canada|
Phoenix|America/Phoenix|United States|arizona
Denver|America/Denver|United States|
Calgary|America/Edmonton|Canada|
Mexico City|America/Mexico_City|Mexico|cdmx,mexico
Chicago|America/Chicago|United States|
Dallas|America/Chicago|United States|
Houston|America/Chicago|United States|
Austin|America/Chicago|United States|
New York|America/New_York|United States|nyc,new york city,ny,manhattan,brooklyn
Washington, D.C.|America/New_York|United States|washington dc,dc
Boston|America/New_York|United States|
Philadelphia|America/New_York|United States|philly
Atlanta|America/New_York|United States|
Miami|America/New_York|United States|
Detroit|America/Detroit|United States|
Toronto|America/Toronto|Canada|
Montreal|America/Toronto|Canada|montréal
Havana|America/Havana|Cuba|
Panama City|America/Panama|Panama|panama
Bogotá|America/Bogota|Colombia|
Lima|America/Lima|Peru|
Caracas|America/Caracas|Venezuela|
Halifax|America/Halifax|Canada|
St. John's|America/St_Johns|Canada|newfoundland,st johns
Santiago|America/Santiago|Chile|
Buenos Aires|America/Argentina/Buenos_Aires|Argentina|argentina
Montevideo|America/Montevideo|Uruguay|
São Paulo|America/Sao_Paulo|Brazil|sp,sampa,brazil
Rio de Janeiro|America/Sao_Paulo|Brazil|rio
Brasília|America/Sao_Paulo|Brazil|
Belo Horizonte|America/Sao_Paulo|Brazil|
Recife|America/Recife|Brazil|
Manaus|America/Manaus|Brazil|
Fernando de Noronha|America/Noronha|Brazil|noronha
UTC|UTC|Coordinated Universal Time|gmt,zulu,z,utc,universal`;

  const CITIES = CITY_DATA.split('\n').map(line => {
    const [name, zone, country, aliases] = line.split('|');
    return { name, zone, country, aliases: (aliases || '').split(',').filter(Boolean).map(norm), key: norm(name) };
  }).filter(c => isValidZone(c.zone) || (c.zone === 'Europe/Kyiv' && isValidZone((c.zone = 'Europe/Kiev'))));

  // Common abbreviations → a real (DST-aware) zone, used by quick convert and search.
  const ABBR_ZONES = {
    utc: 'UTC', gmt: 'UTC', z: 'UTC', zulu: 'UTC',
    wet: 'Europe/Lisbon', west: 'Europe/Lisbon', bst: 'Europe/London', ist: 'Asia/Kolkata',
    cet: 'Europe/Paris', cest: 'Europe/Paris', eet: 'Europe/Athens', eest: 'Europe/Athens', msk: 'Europe/Moscow',
    est: 'America/New_York', edt: 'America/New_York', et: 'America/New_York', eastern: 'America/New_York',
    cst: 'America/Chicago', cdt: 'America/Chicago', ct: 'America/Chicago', central: 'America/Chicago',
    mst: 'America/Denver', mdt: 'America/Denver', mt: 'America/Denver', mountain: 'America/Denver',
    pst: 'America/Los_Angeles', pdt: 'America/Los_Angeles', pt: 'America/Los_Angeles', pacific: 'America/Los_Angeles',
    akst: 'America/Anchorage', hst: 'Pacific/Honolulu', brt: 'America/Sao_Paulo', art: 'America/Argentina/Buenos_Aires',
    jst: 'Asia/Tokyo', kst: 'Asia/Seoul', sgt: 'Asia/Singapore', hkt: 'Asia/Hong_Kong', gst: 'Asia/Dubai',
    aest: 'Australia/Sydney', aedt: 'Australia/Sydney', acst: 'Australia/Adelaide', awst: 'Australia/Perth',
    nzst: 'Pacific/Auckland', nzdt: 'Pacific/Auckland', sast: 'Africa/Johannesburg', wat: 'Africa/Lagos', eat: 'Africa/Nairobi',
  };

  let allZones = null;
  function allZoneIds() {
    if (allZones) return allZones;
    let list = [];
    try { list = Intl.supportedValuesOf('timeZone'); } catch { /* older engines */ }
    if (!list.length) list = [...new Set(CITIES.map(c => c.zone))];
    if (!list.includes('UTC')) list = [...list, 'UTC'];
    return (allZones = list);
  }

  function zoneCityName(zone) {
    const fx = fixedOffset(zone);
    if (fx !== null) return formatOffset(fx).replace('±', '+');
    if (zone === 'UTC') return 'UTC';
    const parts = zone.split('/');
    return parts[parts.length - 1].replace(/_/g, ' ');
  }
  /** Friendly default label for a zone id: the first matching city, else the id's last segment. */
  function cityFor(zone) {
    const c = canonical(zone), seg = norm(zoneCityName(zone));
    const matches = CITIES.filter(x => x.zone === zone || canonical(x.zone) === c);
    return matches.find(x => x.key === seg || x.aliases.includes(seg)) || matches[0] || null;
  }
  function defaultLabel(zone) {
    const city = cityFor(zone);
    return city ? city.name : zoneCityName(zone);
  }
  function placeDetail(zone) {
    const c = canonical(zone);
    const city = CITIES.find(x => x.zone === zone) || CITIES.find(x => canonical(x.zone) === c);
    if (zone === 'UTC') return 'Coordinated Universal Time';
    return city ? `${city.country} · ${zone}` : zone;
  }

  function parseOffsetQuery(q) {
    const m = /^(?:utc|gmt)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/.exec(q.replace(/\s+/g, ''));
    if (!m) return null;
    const h = +m[2], mi = +(m[3] || 0);
    if (h > 14 || mi >= 60) return null;
    return fixedZoneId((m[1] === '-' ? -1 : 1) * (h * 60 + mi));
  }

  /** Search cities, abbreviations, offsets and IANA ids. Returns [{zone, label, detail, score}]. */
  function searchPlaces(query, limit = 8) {
    const q = norm(query);
    if (!q) return [];
    const out = [], seen = new Set();
    const push = (zone, label, detail, score) => {
      const k = norm(label) + '|' + canonical(zone);
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ zone, label, detail, score });
    };
    const off = parseOffsetQuery(q);
    if (off) push(off, zoneCityName(off), 'Fixed offset, no daylight saving', 100);
    const score = (text) => {
      if (text === q) return 90;
      if (text.startsWith(q)) return 70;
      if ((' ' + text).includes(' ' + q)) return 50;
      if (q.length >= 3 && text.includes(q)) return 30;
      return 0;
    };
    for (const c of CITIES) {
      let s = score(c.key);
      for (const a of c.aliases) s = Math.max(s, score(a) - 5);
      if (q.length >= 3) s = Math.max(s, score(norm(c.country)) - 25);
      if (s > 0) push(c.zone, c.name, `${c.country}${c.zone !== 'UTC' ? ' · ' + c.zone : ''}`, s + 3);
    }
    if (ABBR_ZONES[q]) push(ABBR_ZONES[q], defaultLabel(ABBR_ZONES[q]), `${q.toUpperCase()} · ${ABBR_ZONES[q]}`, 85);
    for (const z of allZoneIds()) {
      const s = Math.max(score(norm(zoneCityName(z))), score(norm(z)) - 10);
      if (s > 0) push(z, zoneCityName(z), z, s);
    }
    out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
    return out.slice(0, limit);
  }

  /** Best single zone for free text (quick convert). */
  function resolvePlace(text) {
    const q = norm(text);
    if (!q) return null;
    const off = parseOffsetQuery(q);
    if (off) return { zone: off, label: zoneCityName(off) };
    if (ABBR_ZONES[q]) return { zone: ABBR_ZONES[q], label: q.length <= 5 ? q.toUpperCase() : defaultLabel(ABBR_ZONES[q]) };
    const r = searchPlaces(q, 1)[0];
    if (r && r.score >= 45) return { zone: r.zone, label: r.label };
    return null;
  }

  /* ───────────── Quick convert ───────────── */

  const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const monthIndex = w => { const i = MONTH_NAMES.findIndex(m => w.length >= 3 && m.startsWith(w)); return i < 0 ? -1 : i + 1; };
  const dayIndex = w => DAY_NAMES.findIndex(d => w.length >= 3 && d.startsWith(w));

  /**
   * Parse things like "15:00 New York", "3pm Tokyo tomorrow", "9:30 UTC", "noon London fri", "15h30 Lisboa".
   * ctx: { homeZone, now, baseT } — baseT is the currently selected instant (used when no date is given).
   * Returns { t, zone, label, note } or { error }.
   */
  function parseQuick(input, ctx) {
    let s = ' ' + deaccent(String(input).toLowerCase()).replace(/[,;]/g, ' ').replace(/\s+/g, ' ') + ' ';
    if (!s.trim()) return { error: '' };
    const take = (re, ok = () => true) => {
      const g = new RegExp(re.source, 'g');
      for (const m of s.matchAll(g)) {
        if (!ok(m)) continue;
        s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length);
        return m;
      }
      return null;
    };

    // Date first (so "2026-03-20" isn't read as a time).
    let date = null, rel = null, m;
    const notTime = '(?!\\s?(?:[:h.]\\d|[ap]\\.?m?\\b))';
    if ((m = take(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/))) date = { y: +m[1], mo: +m[2], d: +m[3] };
    else if ((m = take(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) date = { d: +m[1], mo: +m[2], y: m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null };
    else if ((m = take(/(?<![:.h\d])\b(\d{1,2})(?:st|nd|rd|th)? (?:of )?([a-z]{3,9})\b(?: (\d{4}))?/, x => monthIndex(x[2]) > 0))) date = { d: +m[1], mo: monthIndex(m[2]), y: m[3] ? +m[3] : null };
    else if ((m = take(new RegExp('\\b([a-z]{3,9}) (\\d{1,2})(?:st|nd|rd|th)?\\b' + notTime + '(?: (\\d{4}))?'), x => monthIndex(x[1]) > 0))) date = { mo: monthIndex(m[1]), d: +m[2], y: m[3] ? +m[3] : null };
    if (!date) {
      if (take(/\b(today|tonight)\b/)) rel = 0;
      else if (take(/\b(tomorrow|tmrw|tmr|tomorow)\b/)) rel = 1;
      else if (take(/\byesterday\b/)) rel = -1;
      else if ((m = take(/\b(next )?(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(day|sday|nesday|rsday|urday)?\b/))) rel = { dow: dayIndex(m[2]), next: !!m[1] };
    }

    // Time.
    let h = null, mi = 0, now = false;
    if (take(/\b(noon|midday)\b/)) h = 12;
    else if (take(/\bmidnight\b/)) h = 0;
    else if (take(/\bnow\b/)) now = true;
    else if ((m = take(/\b(\d{1,2})(?:[:.h](\d{2}))? ?(a\.?m\.?|p\.?m\.?|a|p)(?=\s)/))) {
      h = +m[1]; mi = +(m[2] || 0);
      if (h < 1 || h > 12) return { error: `“${m[0].trim()}” isn't a valid 12-hour time.` };
      const pm = m[3][0] === 'p';
      h = (h % 12) + (pm ? 12 : 0);
    } else if ((m = take(/\b(\d{1,2})[:h.](\d{2})\b/)) || (m = take(/\b(\d{1,2})h\b/))) {
      h = +m[1]; mi = +(m[2] || 0);
    } else if ((m = take(/(?:^|\s)(\d{1,2})(?=\s)/))) {
      h = +m[1];
    }
    if (h !== null && (h > 24 || mi > 59 || (h === 24 && mi > 0))) return { error: 'That time is out of range.' };

    // Whatever is left names the place.
    const placeText = s.replace(/\b(in|at|on|the|time|for|o'?clock|@)\b/g, ' ').replace(/\s+/g, ' ').trim();
    let place;
    if (!placeText) place = { zone: ctx.homeZone, label: defaultLabel(ctx.homeZone) };
    else {
      place = resolvePlace(placeText);
      if (!place) return { error: `Couldn't find a place called “${placeText}”.` };
    }
    if (h === null && !now) return { error: 'Add a time, e.g. 15:00, 3pm or noon.' };

    const zone = place.zone;
    if (now) {
      if (date || rel !== null) return { error: '“now” can’t be combined with a date.' };
      return { t: ctx.now, zone, label: place.label, note: '' };
    }
    const today = wallParts(zone, ctx.now);
    let y, mo, d;
    if (date) {
      y = date.y ?? today.y; mo = date.mo; d = date.d;
      if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return { error: 'That date doesn’t exist.' };
    } else if (rel !== null && typeof rel === 'object') {
      let add = (rel.dow - today.dow + 7) % 7;
      if (rel.next && add === 0) add = 7;
      ({ y, mo, d } = addDays(today, add));
    } else if (rel !== null) {
      ({ y, mo, d } = addDays(today, rel));
    } else {
      const base = wallParts(zone, ctx.baseT ?? ctx.now);
      ({ y, mo, d } = base);
    }
    if (h === 24) { ({ y, mo, d } = addDays({ y, mo, d }, 1)); h = 0; }
    const r = zonedToUtc(zone, y, mo, d, h, mi);
    const note = r.gap ? `${pad(h)}:${pad(mi)} doesn’t exist that day in ${place.label} (clocks jump forward), so this shows the moment right after.`
      : r.overlap ? `${pad(h)}:${pad(mi)} happens twice that day in ${place.label} (clocks go back); showing the first.` : '';
    return { t: r.t, zone, label: place.label, note };
  }

  function daysInMonth(y, mo) { return new Date(Date.UTC(y, mo, 0)).getUTCDate(); }
  function addDays(p, n) {
    const d = new Date(Date.UTC(p.y, p.mo - 1, p.d + n));
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate() };
  }

  /* ───────────── Cron ───────────── */

  const MON_ABBR = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const DOW_ABBR = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const MONTH_TITLE = MONTH_NAMES.map(m => m[0].toUpperCase() + m.slice(1));
  const DAY_TITLE = DAY_NAMES.map(m => m[0].toUpperCase() + m.slice(1));
  const FIELDS = [
    { key: 'minute', label: 'minute', min: 0, max: 59 },
    { key: 'hour', label: 'hour', min: 0, max: 23 },
    { key: 'dom', label: 'day of month', min: 1, max: 31 },
    { key: 'month', label: 'month', min: 1, max: 12, names: MON_ABBR, base: 1 },
    { key: 'dow', label: 'day of week', min: 0, max: 7, names: DOW_ABBR, base: 0 },
  ];
  const MACROS = {
    '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0',
    '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *',
  };

  class CronError extends Error {
    constructor(message, field = -1) { super(message); this.field = field; }
  }

  function parseValue(tok, def, fi) {
    if (/^(\d*L|\d+W|LW)$/i.test(tok)) throw new CronError(`“${tok}”: L and W are Quartz extensions, not standard cron.`, fi);
    if (/^\d+$/.test(tok)) {
      const v = +tok;
      if (v < def.min || v > def.max) {
        const hint = def.key === 'dow' ? ' (0 or 7 = Sunday)' : def.key === 'hour' && v === 24 ? ' (midnight is 0)' : '';
        throw new CronError(`${cap(def.label)} ${v} is out of range: use ${def.min}–${def.max}${hint}.`, fi);
      }
      return v;
    }
    if (def.names) {
      const i = def.names.indexOf(tok.toLowerCase());
      if (i >= 0) return i + def.base;
      if (tok.length > 3) {
        const j = def.names.indexOf(tok.slice(0, 3).toLowerCase());
        if (j >= 0) throw new CronError(`Use three-letter names in cron: “${tok.slice(0, 3).toUpperCase()}” instead of “${tok}”.`, fi);
      }
      throw new CronError(`“${tok}” isn't a ${def.key === 'dow' ? 'day name (SUN–SAT)' : 'month name (JAN–DEC)'} or number.`, fi);
    }
    throw new CronError(`“${tok}” isn't a number in the ${def.label} field.`, fi);
  }

  function parseField(text, fi) {
    const def = FIELDS[fi];
    if (text.includes('#')) throw new CronError(`“${text}”: the # (nth weekday) syntax is a Quartz extension, not standard cron.`, fi);
    const items = [], set = new Set();
    for (const part of text.split(',')) {
      if (part === '') throw new CronError(`Empty value in the ${def.label} field — check for a stray comma.`, fi);
      const m = /^(\*|\?|[a-z0-9]+(?:-[a-z0-9]+)?)(?:\/(\w*))?$/i.exec(part);
      if (!m) throw new CronError(`“${part}” isn't valid in the ${def.label} field.`, fi);
      let a, b, star = false;
      if (m[1] === '*' || m[1] === '?') {
        if (m[1] === '?' && def.key !== 'dom' && def.key !== 'dow') throw new CronError(`“?” is only allowed in the day fields.`, fi);
        star = true; a = def.min; b = def.key === 'dow' ? 6 : def.max;
      } else if (m[1].includes('-')) {
        const [x, y] = m[1].split('-');
        a = parseValue(x, def, fi); b = parseValue(y, def, fi);
        if (a > b) throw new CronError(`Range ${m[1]} in the ${def.label} field runs backwards — write it low to high.`, fi);
      } else {
        a = parseValue(m[1], def, fi);
        b = m[2] !== undefined ? (def.key === 'dow' ? 6 : def.max) : a;
      }
      let step = 1;
      if (m[2] !== undefined) {
        if (!/^\d+$/.test(m[2])) throw new CronError(`Step “/${m[2]}” in the ${def.label} field must be a whole number.`, fi);
        step = +m[2];
        if (step === 0) throw new CronError(`A step of /0 in the ${def.label} field is invalid.`, fi);
      }
      const singleWithStep = m[2] !== undefined && !star && !m[1].includes('-');
      for (let v = a; v <= b; v += step) set.add(def.key === 'dow' && v === 7 ? 0 : v);
      items.push({ a, b, step, star, single: a === b && m[2] === undefined, singleWithStep });
    }
    const values = [...set].sort((x, y) => x - y);
    const fullSize = def.key === 'dow' ? 7 : def.max - def.min + 1;
    return { text, items, values, set, star: text[0] === '*' || text[0] === '?', all: values.length === fullSize };
  }

  /** Parse a cron expression. Throws CronError with `.field` (0–4, or -1). */
  function parseCron(expr) {
    let s = String(expr || '').trim().replace(/\s+/g, ' ');
    if (!s) throw new CronError('Enter a cron expression, e.g. 17 6 * * *');
    let macro = null;
    if (s[0] === '@') {
      const k = s.toLowerCase();
      if (k === '@reboot') throw new CronError('@reboot runs once when the machine starts, so there is no schedule to show.');
      if (!MACROS[k]) throw new CronError(`Unknown shortcut “${s}”. Try @hourly, @daily, @weekly, @monthly or @yearly.`);
      macro = k; s = MACROS[k];
    }
    const parts = s.split(' ');
    if (parts.length !== 5) {
      if (parts.length === 6 || parts.length === 7) throw new CronError(`Expected 5 fields but found ${parts.length}. Standard cron has no seconds${parts.length === 7 ? ' or year' : ''} field (that's Quartz/Spring syntax). The order is: minute hour day-of-month month day-of-week.`);
      throw new CronError(`Expected 5 fields (minute hour day-of-month month day-of-week) but found ${parts.length}.`);
    }
    const f = parts.map((p, i) => parseField(p, i));
    const spec = { minute: f[0], hour: f[1], dom: f[2], month: f[3], dow: f[4], macro, source: s };
    return spec;
  }

  function dayMatches(spec, y, mo, d, dow) {
    if (!spec.month.set.has(mo)) return false;
    const domOk = spec.dom.set.has(d), dowOk = spec.dow.set.has(dow);
    if (!spec.dom.star && !spec.dow.star) return domOk || dowOk; // classic cron: either day field may match
    return domOk && dowOk;
  }

  /** Next `count` runs after `from` with the schedule evaluated in `zone`. */
  function nextRuns(spec, zone, from, count) {
    const out = [], seen = new Set();
    const start = wallParts(zone, from);
    for (let i = 0; i < 366 * 9 && out.length < count; i++) {
      const dt = new Date(Date.UTC(start.y, start.mo - 1, start.d + i));
      const y = dt.getUTCFullYear(), mo = dt.getUTCMonth() + 1, d = dt.getUTCDate();
      if (!dayMatches(spec, y, mo, d, dt.getUTCDay())) continue;
      for (const h of spec.hour.values) {
        for (const mi of spec.minute.values) {
          const r = zonedToUtc(zone, y, mo, d, h, mi);
          if (r.gap) {
            // Like Vixie cron: fixed-time jobs in a skipped hour run when the clocks jump; wildcard jobs just skip it.
            if (spec.minute.star || spec.hour.star) continue;
            const tr = nextTransition(zone, r.t - 4 * HOUR);
            if (tr) r.t = tr.t;
          }
          if (r.t <= from || seen.has(r.t)) continue;
          seen.add(r.t);
          out.push({ t: r.t, shifted: r.gap, wall: { y, mo, d, h, mi } });
        }
      }
      out.sort((a, b) => a.t - b.t);
    }
    return out.slice(0, count);
  }

  /* Plain-English description */
  const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
  const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th');
  function listJoin(arr, conj = 'and') {
    if (arr.length <= 1) return arr[0] || '';
    return arr.slice(0, -1).join(', ') + ' ' + conj + ' ' + arr[arr.length - 1];
  }
  function fullStep(f, def) {
    if (f.items.length !== 1) return 0;
    const it = f.items[0];
    if (it.step > 1 && (it.star || (it.a === def.min && it.b === def.max))) return it.step;
    return 0;
  }
  const hh = h => pad(h) + ':00';

  function hourWindow(H) {
    if (H.items.length === 1) {
      const it = H.items[0];
      if (it.single) return `between ${hh(it.a)} and ${pad(it.a)}:59`;
      if (it.step === 1) return `between ${hh(it.a)} and ${pad(it.b)}:59`;
      if (!it.star) return `every ${it.step} hours from ${hh(it.a)} through ${hh(H.values[H.values.length - 1])}`;
    }
    const st = fullStep(H, FIELDS[1]);
    if (st) return `during every ${ordinal(st)} hour (${H.values.slice(0, 3).map(pad).join(', ')}…)`;
    const parts = H.items.map(it => it.single ? pad(it.a) : it.step === 1 ? `${pad(it.a)}–${pad(it.b)}` : `every ${ordinal(it.step)} hour from ${pad(it.a)} to ${pad(it.b)}`);
    return `during hour${H.values.length > 1 ? 's' : ''} ${listJoin(parts)}`;
  }

  function describeTime(M, H) {
    if (M.all && H.all) return 'Every minute';
    if (M.all) return 'Every minute ' + hourWindow(H);
    if (!H.all && M.values.length * H.values.length <= 6) {
      return 'At ' + listJoin(H.values.flatMap(h => M.values.map(mi => `${pad(h)}:${pad(mi)}`)));
    }
    const ms = fullStep(M, FIELDS[0]);
    if (ms) return `Every ${ms} minutes` + (H.all ? '' : ', ' + hourWindow(H));
    if (M.values.length === 1) {
      const mm = ':' + pad(M.values[0]);
      if (H.all) return M.values[0] === 0 ? 'Every hour, on the hour' : `Every hour at ${mm}`;
      const hs = fullStep(H, FIELDS[1]);
      if (hs) return `Every ${hs} hours at ${mm} (${H.values.slice(0, 3).map(h => pad(h) + mm).join(', ')}…)`;
      if (H.items.length === 1 && !H.items[0].single) {
        const it = H.items[0], last = H.values[H.values.length - 1];
        return `Every ${it.step === 1 ? 'hour' : it.step + ' hours'} at ${mm}, from ${pad(it.a)}${mm} through ${pad(last)}${mm}`;
      }
      return `At ${mm} past the hour, ${hourWindow(H)}`;
    }
    const mParts = M.items.map(it => it.single ? ':' + pad(it.a)
      : it.step === 1 ? `every minute from :${pad(it.a)} to :${pad(it.b)}`
        : `every ${it.step} minutes from :${pad(it.a)} to :${pad(it.b)}`);
    const allSingle = M.items.every(it => it.single);
    if (allSingle) return `At ${listJoin(mParts)} past ${H.all ? 'every hour' : 'the hour, ' + hourWindow(H)}`;
    return cap(listJoin(mParts)) + (H.all ? ' past every hour' : ', ' + hourWindow(H));
  }

  function dowPhrase(W) {
    const v = W.values.join(',');
    if (v === '1,2,3,4,5') return 'on weekdays (Monday to Friday)';
    if (v === '0,6') return 'on weekends';
    const st = W.items.length === 1 && W.items[0].step > 1 ? W.items[0].step : 0;
    if (st) return `on every ${ordinal(st)} day of the week (${W.values.map(d => DAY_TITLE[d].slice(0, 3)).join(', ')})`;
    const parts = W.items.map(it => it.single ? DAY_TITLE[it.a % 7]
      : `${DAY_TITLE[it.a % 7]} through ${DAY_TITLE[it.b % 7]}`);
    return 'on ' + listJoin(parts);
  }
  function domPhrase(D) {
    const st = fullStep(D, FIELDS[2]);
    let s;
    if (st) s = `on every ${ordinal(st)} day of the month (${D.values.slice(0, 3).join(', ')}…)`;
    else {
      const parts = D.items.map(it => it.single ? String(it.a) : it.step === 1 ? `${it.a}–${it.b}` : `every ${ordinal(it.step)} day from ${it.a} to ${it.b}`);
      s = `on day${D.values.length > 1 ? 's' : ''} ${listJoin(parts)} of the month`;
    }
    if (D.values.length && D.values.every(d => d >= 29)) s += ' (months without that day are skipped)';
    return s;
  }
  function monthPhrase(Mo) {
    const st = fullStep(Mo, FIELDS[3]);
    if (st) return `every ${st} months (${listJoin(Mo.values.map(m => MONTH_TITLE[m - 1]))})`;
    if (Mo.items.length === 1 && !Mo.items[0].single && Mo.items[0].step === 1) return `from ${MONTH_TITLE[Mo.items[0].a - 1]} through ${MONTH_TITLE[Mo.items[0].b - 1]}`;
    return 'in ' + listJoin(Mo.values.map(m => MONTH_TITLE[m - 1]));
  }

  /** Returns { text, notes[] } */
  function describeCron(spec) {
    const notes = [];
    const time = describeTime(spec.minute, spec.hour);
    const domR = !spec.dom.all, dowR = !spec.dow.all;
    let day = '';
    const D = spec.dom, Mo = spec.month;
    if (domR && !dowR && D.items.every(it => it.single) && Mo.values.length === 1) {
      // "on 1 January", "on 1 and 15 March"
      let text = `${time}, on ${listJoin(D.values.map(String))} ${MONTH_TITLE[Mo.values[0] - 1]}`;
      if (spec.macro) return { text: text + '.', notes: [`${spec.macro} is shorthand for “${spec.source}”.`] };
      return { text: text + '.', notes };
    }
    if (domR && dowR) {
      if (!spec.dom.star && !spec.dow.star) {
        day = `${domPhrase(spec.dom)}, or ${dowPhrase(spec.dow)}`;
        notes.push('When both day-of-month and day-of-week are set, cron runs on days matching either one, not both.');
      } else day = `${domPhrase(spec.dom)}, if it's also ${dowPhrase(spec.dow).replace(/^on /, 'a ')}`;
    } else if (domR) day = domPhrase(spec.dom);
    else if (dowR) day = dowPhrase(spec.dow);
    const month = spec.month.all ? '' : monthPhrase(spec.month);
    let text = time;
    if (day) text += ', ' + day;
    else if (!/^Every/.test(time) || month) text += ', every day';
    if (month) text += ', ' + month;
    if (spec.macro) notes.unshift(`${spec.macro} is shorthand for “${spec.source}”.`);
    return { text: text + '.', notes };
  }

  const api = {
    MIN, HOUR, DAY, pad, norm, deaccent,
    fixedOffset, fixedZoneId, isValidZone, canonical, offsetMinutes, wallParts, zonedToUtc, nextTransition,
    formatOffset, formatDiff, abbreviation, formatTime, formatDate, daysInMonth, addDays,
    CITIES, allZoneIds, defaultLabel, placeDetail, searchPlaces, resolvePlace, parseQuick,
    CronError, parseCron, nextRuns, describeCron, dayMatches, FIELDS,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TZCore = api;
})(typeof self !== 'undefined' ? self : this);

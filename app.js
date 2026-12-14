/* Time Zone Helper — UI */
(() => {
  'use strict';
  const T = window.TZCore;
  const { MIN, HOUR, DAY, pad } = T;
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const STORE = 'tzh:v1', THEME = 'tzh:theme';
  const load = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const store = (k, v) => { try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch { /* private mode */ } };

  const browserZone = (() => {
    try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; return T.isValidZone(z) ? z : 'UTC'; } catch { return 'UTC'; }
  })();

  const SEGS = 96, SEG = 15 * MIN; // the 24 h strip in 15-minute slices

  const state = {
    zones: [], work: [9, 18], weekdays: true, h12: false,
    t: Date.now(), live: true, tab: 'zones',
    cron: { expr: '17 6 * * *', utc: true, zone: '', count: 5 },
  };
  let savedZones = null;   // the user's own list while a shared link is shown
  let sharedView = false;

  /* ───────── Persistence & hash ───────── */

  function sanitizeZones(list) {
    const out = [];
    for (const z of Array.isArray(list) ? list : []) {
      if (z && T.isValidZone(z.zone)) out.push({ zone: z.zone, label: String(z.label || T.defaultLabel(z.zone)).slice(0, 60) });
    }
    return out;
  }
  function defaults() {
    const list = [{ zone: browserZone, label: T.defaultLabel(browserZone) }];
    for (const z of ['America/New_York', 'Asia/Tokyo']) if (T.canonical(z) !== T.canonical(browserZone)) list.push({ zone: z, label: T.defaultLabel(z) });
    return list;
  }
  function persist() {
    const zones = sharedView ? savedZones : state.zones;
    store(STORE, { zones, work: state.work, weekdays: state.weekdays, h12: state.h12, cron: state.cron, tab: state.tab });
  }

  const encodeKeep = s => encodeURIComponent(s).replace(/%2F/g, '/').replace(/%3A/g, ':').replace(/%2B/g, '+');
  function zonesToHash(zones) {
    return zones.map(z => encodeKeep(z.zone) + (z.label !== T.defaultLabel(z.zone) ? '~' + encodeKeep(z.label) : '')).join(',');
  }
  function buildHash() {
    const p = [];
    p.push('z=' + zonesToHash(state.zones));
    if (!state.live) p.push('t=' + new Date(state.t).toISOString().slice(0, 16) + 'Z');
    if (state.work[0] !== 9 || state.work[1] !== 18) p.push(`w=${state.work[0]}-${state.work[1]}`);
    if (state.tab === 'cron') {
      p.push('tab=cron', 'c=' + encodeKeep(state.cron.expr).replace(/%20/g, '+'));
      if (!state.cron.utc) p.push('utc=0');
      if (state.cron.zone) p.push('cz=' + encodeKeep(state.cron.zone));
    }
    return '#' + p.join('&');
  }
  let hashTimer = 0, lastHash = '';
  function syncHash() {
    clearTimeout(hashTimer);
    hashTimer = setTimeout(() => {
      lastHash = buildHash();
      if (location.hash !== lastHash) history.replaceState(null, '', lastHash);
    }, 250);
  }
  function parseHash(h) {
    const out = {};
    for (const part of h.replace(/^#/, '').split('&')) {
      const i = part.indexOf('=');
      if (i < 1) continue;
      try { out[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, '%20')); } catch { /* bad escape */ }
    }
    return out;
  }
  function applyHash(h, initial) {
    if (!h || h.length < 3) return false;
    const p = parseHash(h);
    let touched = false;
    if (p.z) {
      // labels can contain "," only if encoded; split on raw commas of the original hash
      const raw = (/(?:^#|&)z=([^&]*)/.exec(h) || [])[1] || '';
      const zones = sanitizeZones(raw.split(',').map(item => {
        const [zone, label] = item.split('~').map(x => { try { return decodeURIComponent(x); } catch { return x; } });
        return { zone, label: label || T.defaultLabel(zone) };
      }));
      if (zones.length) {
        const mine = sharedView ? savedZones : state.zones;
        const key = zonesToHash(zones);
        if (key !== zonesToHash(state.zones)) {
          const hadOwn = initial ? sanitizeZones((load(STORE) || {}).zones).length > 0 : true;
          if (hadOwn && key !== zonesToHash(mine)) { if (!sharedView) savedZones = state.zones; sharedView = true; }
          else { sharedView = false; savedZones = null; }
          state.zones = zones;
        }
        touched = true;
      }
    }
    if (p.t) {
      const t = Date.parse(p.t);
      if (!isNaN(t)) { state.t = t; state.live = false; touched = true; }
    } else if (touched) { state.live = true; state.t = Date.now(); }
    if (p.w) {
      const m = /^(\d{1,2})-(\d{1,2})$/.exec(p.w);
      if (m && +m[1] < +m[2] && +m[2] <= 24) state.work = [+m[1], +m[2]];
    }
    if (p.tab === 'cron') {
      state.tab = 'cron';
      if (p.c) state.cron.expr = p.c.slice(0, 200);
      state.cron.utc = p.utc !== '0';
      if (p.cz && T.isValidZone(p.cz)) state.cron.zone = p.cz;
    } else if (touched) state.tab = 'zones';
    return touched;
  }

  /* ───────── Helpers ───────── */

  const home = () => state.zones[0].zone;
  const fmtTime = (p) => T.formatTime(p.h, p.mi, state.h12);
  function timeHTML(p) {
    if (!state.h12) return `${pad(p.h)}:${pad(p.mi)}`;
    const s = T.formatTime(p.h, p.mi, true).split(' ');
    return `${s[0]}<small>${s[1]}</small>`;
  }
  function dayStartFor(t) {
    const p = T.wallParts(home(), t);
    return T.zonedToUtc(home(), p.y, p.mo, p.d, 0, 0).t;
  }
  const dayKey = p => p.y * 10000 + p.mo * 100 + p.d;
  function relDays(p, hp) {
    const a = Date.UTC(p.y, p.mo - 1, p.d), b = Date.UTC(hp.y, hp.mo - 1, hp.d);
    return Math.round((a - b) / DAY);
  }
  function hourLabel(h) {
    if (!state.h12) return String(h);
    return h === 0 ? '12a' : h < 12 ? h + 'a' : h === 12 ? '12p' : (h - 12) + 'p';
  }
  let toastTimer = 0;
  function hideToast() {
    clearTimeout(toastTimer);
    const el = $('#toast');
    el.classList.remove('show', 'has-act');
  }
  /* One line, ~4 s (5 s with an action such as Undo). */
  function toast(msg, action) {
    const el = $('#toast');
    el.textContent = '';
    const m = document.createElement('span'); m.className = 'msg'; m.textContent = msg; el.appendChild(m);
    el.classList.toggle('has-act', !!action);
    if (action) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'undo'; b.textContent = action.label;
      b.addEventListener('click', () => { hideToast(); action.run(); });
      el.appendChild(b);
    }
    el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, action ? 5000 : 4000);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch { /* nothing */ }
      ta.remove(); return ok;
    }
  }
  const ICON = {
    home: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/></svg>',
    x: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    sun: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
    auto: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg>',
  };

  /* ───────── Zones: strips (heavy, per day) ───────── */

  let win = { start: 0, key: 0 };
  let zoneSegs = []; // per row: array of 'n' | 'd' | 'w'

  function classify(h, dow) {
    const workDay = !state.weekdays || (dow >= 1 && dow <= 5);
    if (workDay && h >= state.work[0] && h < state.work[1]) return 'w';
    if (h < 7 || h >= 22) return 'n';
    return 'd';
  }
  function segmentsFor(zone, start) {
    const o1 = T.offsetMinutes(zone, start), o2 = T.offsetMinutes(zone, start + DAY);
    const segs = [], labels = [];
    for (let k = 0; k < SEGS; k++) {
      const t = start + k * SEG;
      const off = o1 === o2 ? o1 : T.offsetMinutes(zone, t);
      const d = new Date(t + off * MIN);
      const h = d.getUTCHours(), mi = d.getUTCMinutes();
      const c = classify(h, d.getUTCDay());
      segs.push(c);
      if (mi === 0 && k + 4 <= SEGS) {
        labels.push({ pos: (k + 2) / SEGS, h, c, dow: d.getUTCDay() });
      }
    }
    return { segs, labels };
  }
  const SEG_VAR = { n: 'var(--s-night)', d: 'var(--s-day)', w: 'var(--s-work)', o: 'var(--s-ov)', x: 'transparent' };
  function gradient(segs) {
    const stops = [];
    let i = 0;
    while (i < segs.length) {
      let j = i;
      while (j < segs.length && segs[j] === segs[i]) j++;
      stops.push(`${SEG_VAR[segs[i]]} ${(i / SEGS * 100).toFixed(3)}% ${(j / SEGS * 100).toFixed(3)}%`);
      i = j;
    }
    return `linear-gradient(to right, ${stops.join(', ')})`;
  }
  const DOW3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function renderRows() {
    const start = dayStartFor(state.t);
    win = { start, key: dayKey(T.wallParts(home(), state.t)) };
    zoneSegs = [];
    const rows = $('#rows');
    const html = state.zones.map((z, i) => {
      const { segs, labels } = segmentsFor(z.zone, start);
      zoneSegs.push(segs);
      const lab = labels.map(l => {
        const mid = l.h === 0;
        const edge = l.pos < 0.045 ? 'edge-l' : l.pos > 0.955 ? 'edge-r' : '';
        const cls = ['hl', l.c === 'w' ? 'work' : '', mid ? 'mid' : '', !mid && l.h % 3 ? 'minor' : '', edge].filter(Boolean).join(' ');
        return `<span class="${cls}" style="left:${(l.pos * 100).toFixed(3)}%">${mid ? DOW3[l.dow] : hourLabel(l.h)}</span>`;
      }).join('');
      const isHome = i === 0;
      return `<li class="row grid" data-i="${i}">
        <div class="info">
          <div class="name"><span>${esc(z.label)}</span>${isHome ? '<span class="badge">Home</span>' : ''}</div>
          <div class="meta" data-meta></div>
        </div>
        <div class="clock"><div class="time" data-time></div><div class="date" data-date></div></div>
        <div class="strip" aria-hidden="true"><div class="seg" style="background:${gradient(segs)}"></div><div class="ov"></div>${lab}<div class="cur"></div></div>
        <div class="acts">
          ${isHome ? '' : `<button type="button" data-act="home" aria-label="Make ${esc(z.label)} your home zone" title="Make home">${ICON.home}</button>`}
          ${state.zones.length > 1 ? `<button type="button" data-act="remove" aria-label="Remove ${esc(z.label)}" title="Remove">${ICON.x}</button>` : ''}
        </div>
      </li>`;
    }).join('');

    // Overlap
    const n = state.zones.length;
    const counts = Array.from({ length: SEGS }, (_, k) => zoneSegs.reduce((a, s) => a + (s[k] === 'w'), 0));
    const ovSegs = counts.map(c => (n > 1 && c === n ? 'o' : 'x'));
    const ovGrad = gradient(ovSegs);
    $('#zones').style.setProperty('--ov', ovSegs.includes('o') ? ovGrad : 'none');
    const ovRow = n > 1 ? `<li class="row grid overlap" aria-hidden="true">
        <div class="info"><div class="name"><span>Everyone working</span></div></div>
        <div class="clock"><div class="time" id="ovTotal"></div></div>
        <div class="strip"><div class="seg" style="background:${ovGrad}"></div><div class="cur"></div></div><div class="acts"></div></li>` : '';
    rows.innerHTML = html + ovRow;
    renderSummary(counts, n, start);
  }

  function windowsOf(pred, start) {
    const out = [];
    let k = 0;
    while (k < SEGS) {
      if (!pred(k)) { k++; continue; }
      let j = k; while (j < SEGS && pred(j)) j++;
      out.push({ from: start + k * SEG, to: start + j * SEG, mins: (j - k) * 15 });
      k = j;
    }
    return out;
  }
  const durText = m => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `${m} min`);
  function rangeText(w) {
    const a = T.wallParts(home(), w.from), b = T.wallParts(home(), w.to);
    return `${fmtTime(a)}–${fmtTime(b)}`;
  }
  function renderSummary(counts, n, start) {
    const el = $('#summary');
    const homeLabel = esc(state.zones[0].label);
    if (n < 2) { el.innerHTML = '<span class="txt">Add another place to see when everyone is in working hours.</span>'; return; }
    const full = windowsOf(k => counts[k] === n, start);
    const total = full.reduce((a, w) => a + w.mins, 0);
    const ovTotal = $('#ovTotal');
    if (ovTotal) ovTotal.textContent = total ? durText(total) : '—';
    if (full.length) {
      el.innerHTML = `<span class="txt"><strong>Everyone is working</strong> (${homeLabel} time):</span>` +
        full.map(w => `<button type="button" class="chip" data-jump="${w.from}" aria-label="Jump to ${rangeText(w)}">${rangeText(w)} · ${durText(w.mins)}</button>`).join('');
      return;
    }
    const best = Math.max(...counts);
    if (best === 0) { el.innerHTML = '<span class="txt">Nobody is in working hours on this day (weekend?).</span>'; return; }
    const bw = windowsOf(k => counts[k] === best, start);
    el.innerHTML = `<span class="txt"><strong>No time when everyone is working.</strong> Best: ${best} of ${n} places (${homeLabel} time):</span>` +
      bw.slice(0, 4).map(w => `<button type="button" class="chip" data-jump="${w.from}" aria-label="Jump to ${rangeText(w)}">${rangeText(w)}</button>`).join('');
  }

  /* ───────── Zones: time (light, per tick/drag) ───────── */

  function updateTime() {
    if (!state.zones.length) return;
    const hp = T.wallParts(home(), state.t);
    if (dayKey(hp) !== win.key) renderRows();
    const pos = Math.min(1, Math.max(0, (state.t - win.start) / DAY));
    $('#zones').style.setProperty('--pos', (pos * 100).toFixed(3) + '%');

    $$('#rows .row[data-i]').forEach(li => {
      const z = state.zones[+li.dataset.i];
      const p = T.wallParts(z.zone, state.t);
      const ab = T.abbreviation(z.zone, state.t);
      const diff = p.off - hp.off;
      $('[data-time]', li).innerHTML = timeHTML(p);
      const rd = relDays(p, hp);
      const dateEl = $('[data-date]', li);
      dateEl.textContent = T.formatDate(p) + (rd ? (rd > 0 ? ' (+1)' : ' (−1)') : '');
      dateEl.classList.toggle('shift', !!rd);
      const metaBits = [ab, T.formatOffset(p.off)];
      if (+li.dataset.i > 0) metaBits.push(T.formatDiff(diff));
      $('[data-meta]', li).textContent = metaBits.filter(Boolean).join(' · ');
    });

    $('#thumb').innerHTML = timeHTML(hp);
    const scrub = $('#scrub');
    scrub.setAttribute('aria-valuenow', String(Math.round((state.t - win.start) / MIN)));
    scrub.setAttribute('aria-valuetext', `${fmtTime(hp)} in ${state.zones[0].label}, ${T.formatDate(hp, true)}`);
    $('#dateIn').value = `${hp.y}-${pad(hp.mo)}-${pad(hp.d)}`;
    $('#dateLbl').textContent = `Date in ${state.zones[0].label}`;
    $('#nowBtn').classList.toggle('live', state.live);
    $('#nowBtn').setAttribute('aria-pressed', String(state.live));
    syncHash();
  }

  function setTime(t, live = false) {
    state.t = t; state.live = live;
    updateTime();
  }

  /* ───────── Zones: interactions ───────── */

  // Dragging on any strip or the scrubber moves the time.
  function timeFromX(clientX, snap = true) {
    const r = $('#scrub').getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    let mins = f * 1440;
    if (snap) mins = Math.round(mins / 15) * 15;
    return win.start + Math.min(mins, 1425) * MIN;
  }
  let drag = null;
  $('#zones').addEventListener('pointerdown', e => {
    const onScrub = e.target.closest('#scrub');
    const onStrip = e.target.closest('.row[data-i] .strip');
    if (!onScrub && !onStrip) return;
    if (e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, started: !!onScrub || e.pointerType === 'mouse', el: e.target };
    if (drag.started) {
      e.preventDefault();
      (onScrub || onStrip).setPointerCapture?.(e.pointerId);
      setTime(timeFromX(e.clientX));
      if (onScrub) $('#scrub').focus({ preventScroll: true });
    }
  });
  $('#zones').addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.started) {
      // Touch on a strip: only start once the gesture is clearly horizontal.
      const dx = Math.abs(e.clientX - drag.x), dy = Math.abs(e.clientY - drag.y);
      if (dy > 8 && dy > dx) { drag = null; return; }
      if (dx < 6) return;
      drag.started = true;
      drag.el.setPointerCapture?.(e.pointerId);
    }
    setTime(timeFromX(e.clientX));
  });
  const endDrag = e => {
    if (drag && e.pointerId === drag.id) {
      if (!drag.started && e.type === 'pointerup') setTime(timeFromX(e.clientX)); // tap on a strip
      drag = null;
    }
  };
  $('#zones').addEventListener('pointerup', endDrag);
  $('#zones').addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) drag = null; });

  $('#scrub').addEventListener('keydown', e => {
    const step = { ArrowRight: 15, ArrowUp: 15, ArrowLeft: -15, ArrowDown: -15, PageUp: 60, PageDown: -60 }[e.key];
    let t = null;
    if (step !== undefined) {
      const base = Math.round(state.t / SEG) * SEG;
      t = base + (e.shiftKey ? step * 4 : step) * MIN;
    } else if (e.key === 'Home') t = win.start;
    else if (e.key === 'End') t = win.start + 1425 * MIN;
    if (t === null) return;
    e.preventDefault();
    setTime(t);
  });

  function shiftDay(n) {
    const p = T.wallParts(home(), state.t);
    const d = T.addDays(p, n);
    setTime(T.zonedToUtc(home(), d.y, d.mo, d.d, p.h, p.mi).t);
  }
  $('#prevDay').addEventListener('click', () => shiftDay(-1));
  $('#nextDay').addEventListener('click', () => shiftDay(1));
  $('#dateIn').addEventListener('change', e => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.target.value);
    if (!m) return;
    const p = T.wallParts(home(), state.t);
    setTime(T.zonedToUtc(home(), +m[1], +m[2], +m[3], p.h, p.mi).t);
  });
  $('#nowBtn').addEventListener('click', () => {
    clearQuick();
    setTime(Date.now(), true);
  });

  $('#rows').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const i = +b.closest('.row').dataset.i;
    if (b.dataset.act === 'remove') {
      const [z] = state.zones.splice(i, 1);
      toast(`Removed ${z.label}`, { label: 'Undo', run: () => {
        state.zones.splice(Math.min(i, state.zones.length), 0, z);
        zonesChanged();
      } });
    } else if (b.dataset.act === 'home') {
      const [z] = state.zones.splice(i, 1);
      state.zones.unshift(z);
      toast(`${z.label} is now home`);
    }
    zonesChanged();
  });
  $('#summary').addEventListener('click', e => {
    const b = e.target.closest('[data-jump]');
    if (b) setTime(+b.dataset.jump);
  });

  function zonesChanged() {
    if (sharedView) { sharedView = false; savedZones = null; $('#sharedBanner').hidden = true; }
    renderRows(); updateTime(); persist(); fillCronZones();
  }

  // Working hours
  function fillWork() {
    const s = $('#workStart'), e = $('#workEnd');
    s.innerHTML = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${state.h12 ? T.formatTime(h, 0, true) : pad(h) + ':00'}</option>`).join('');
    e.innerHTML = Array.from({ length: 24 }, (_, i) => i + 1).map(h => `<option value="${h}">${state.h12 ? T.formatTime(h % 24, 0, true) : pad(h) + ':00'}</option>`).join('');
    s.value = state.work[0]; e.value = state.work[1];
    $('#weekdays').checked = state.weekdays;
  }
  function workChanged(which) {
    let a = +$('#workStart').value, b = +$('#workEnd').value;
    if (a >= b) { if (which === 'start') b = Math.min(24, a + 1); else a = Math.max(0, b - 1); }
    state.work = [a, b];
    state.weekdays = $('#weekdays').checked;
    fillWork(); renderRows(); updateTime(); persist();
  }
  $('#workStart').addEventListener('change', () => workChanged('start'));
  $('#workEnd').addEventListener('change', () => workChanged('end'));
  $('#weekdays').addEventListener('change', () => workChanged());

  // Add-place combobox
  const addIn = $('#addIn'), addList = $('#addList');
  let results = [], active = -1;
  function openList(open) {
    addList.hidden = !open;
    addIn.setAttribute('aria-expanded', String(open));
    if (!open) { addIn.removeAttribute('aria-activedescendant'); active = -1; }
  }
  function renderResults() {
    const q = addIn.value.trim();
    if (!q) { openList(false); return; }
    results = T.searchPlaces(q, 8);
    active = results.length ? 0 : -1;
    if (!results.length) {
      addList.innerHTML = `<li class="empty" role="option" aria-disabled="true">No place matches “${esc(q)}”</li>`;
    } else {
      addList.innerHTML = results.map((r, i) => {
        const p = T.wallParts(r.zone, state.t);
        return `<li role="option" id="opt-${i}" data-i="${i}" aria-selected="${i === active}">
          <span class="o-name">${esc(r.label)}</span><span class="o-time">${fmtTime(p)}</span>
          <span class="o-detail">${esc(r.detail)}</span><span class="o-off">${T.formatOffset(p.off)}</span></li>`;
      }).join('');
    }
    openList(true);
    setActive(active);
  }
  function setActive(i) {
    active = i;
    $$('li[role=option]', addList).forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    if (i >= 0 && results.length) {
      addIn.setAttribute('aria-activedescendant', 'opt-' + i);
      $('#opt-' + i)?.scrollIntoView({ block: 'nearest' });
    }
  }
  function addPlace(r) {
    const exists = state.zones.findIndex(z => T.canonical(z.zone) === T.canonical(r.zone) && z.label === r.label);
    addIn.value = ''; openList(false);
    if (exists >= 0) { flashRow(exists); toast(`${r.label} is already on the list`); return; }
    state.zones.push({ zone: r.zone, label: r.label });
    zonesChanged();
    flashRow(state.zones.length - 1);
    toast(`Added ${r.label}`);
  }
  function flashRow(i) {
    const li = $(`#rows .row[data-i="${i}"]`);
    if (li) { li.classList.remove('flash'); void li.offsetWidth; li.classList.add('flash'); }
  }
  addIn.addEventListener('input', renderResults);
  addIn.addEventListener('focus', () => { if (addIn.value.trim()) renderResults(); });
  addIn.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (addList.hidden) { renderResults(); return; }
      e.preventDefault();
      if (!results.length) return;
      setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (e.key === 'Enter') {
      if (!addList.hidden && results[active]) { e.preventDefault(); addPlace(results[active]); }
    } else if (e.key === 'Escape') {
      if (!addList.hidden) { e.preventDefault(); openList(false); } else addIn.value = '';
    }
  });
  addList.addEventListener('mousedown', e => e.preventDefault());
  addList.addEventListener('click', e => {
    const li = e.target.closest('li[data-i]');
    if (li) addPlace(results[+li.dataset.i]);
  });
  addIn.addEventListener('blur', () => setTimeout(() => openList(false), 120));

  // Quick convert
  const qc = $('#qc'), qcOut = $('#qcOut');
  const qcHint = qcOut.innerHTML;
  let qcTimer = 0, qcErrTimer = 0, qcPending = null;
  function runQuick(final) {
    const v = qc.value.trim();
    $('#qcClear').hidden = !v;
    if (!v) { qcOut.className = 'qc-out'; qcOut.innerHTML = qcHint; return; }
    const r = T.parseQuick(v, { homeZone: home(), now: Date.now(), baseT: state.t });
    clearTimeout(qcErrTimer);
    if (r.error !== undefined) {
      if (!final) { // still typing: dim the old result, explain only if it stays unreadable
        qcOut.classList.add('stale');
        qcErrTimer = setTimeout(() => runQuick(true), 700);
        return;
      }
      qcOut.className = 'qc-out err';
      qcOut.innerHTML = `<span>${esc(r.error || '')}</span>`;
      qc.setAttribute('aria-invalid', 'true');
      return;
    }
    qc.setAttribute('aria-invalid', 'false');
    setTime(r.t, false);
    const p = T.wallParts(r.zone, r.t), hp = T.wallParts(home(), r.t);
    const inList = state.zones.some(z => T.canonical(z.zone) === T.canonical(r.zone));
    const sameAsHome = T.canonical(r.zone) === T.canonical(home());
    qcOut.className = 'qc-out';
    qcPending = inList ? null : { zone: r.zone, label: r.label };
    qcOut.innerHTML = `<span><strong>${fmtTime(p)} ${esc(r.label)}</strong> · ${T.formatDate(p)}</span>` +
      (sameAsHome ? '' : `<span>= <strong>${fmtTime(hp)} ${esc(state.zones[0].label)}</strong>${relDays(hp, p) ? ' · ' + T.formatDate(hp) : ''}</span>`) +
      (qcPending ? `<button type="button" class="btn small" id="qcAdd">Add ${esc(r.label)}</button>` : '') +
      (r.note ? `<span class="note">${esc(r.note)}</span>` : '');
  }
  function clearQuick() { clearTimeout(qcTimer); clearTimeout(qcErrTimer); qc.value = ''; qcPending = null; qc.setAttribute('aria-invalid', 'false'); runQuick(); }
  // Live: convert 300 ms after typing stops; if it still can't be read after 1 s, say why.
  qc.addEventListener('input', () => {
    clearTimeout(qcTimer); clearTimeout(qcErrTimer);
    qc.setAttribute('aria-invalid', 'false');
    qcTimer = setTimeout(() => runQuick(false), 300);
  });
  qc.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(qcTimer); clearTimeout(qcErrTimer); runQuick(true); }
    if (e.key === 'Escape' && qc.value) { e.preventDefault(); clearQuick(); }
  });
  qcOut.addEventListener('click', e => {
    if (e.target.closest('#qcAdd') && qcPending) addPlace(qcPending);
  });
  $('#qcClear').addEventListener('click', () => { clearQuick(); setTime(Date.now(), true); qc.focus(); });

  // Copy
  $('#copyText').addEventListener('click', async () => {
    const hp = T.wallParts(home(), state.t);
    const lines = state.zones.map(z => {
      const p = T.wallParts(z.zone, state.t), ab = T.abbreviation(z.zone, state.t);
      return `${z.label}: ${fmtTime(p)}, ${T.formatDate(p)} (${[ab, T.formatOffset(p.off)].filter(Boolean).join(', ')})`;
    });
    const head = `${T.formatDate(hp, true)}, ${fmtTime(hp)} ${state.zones[0].label} time`;
    const ok = await copy([head, ...lines].join('\n'));
    toast(ok ? 'Copied times as text' : 'Copy failed');
  });
  $('#copyLink').addEventListener('click', async () => {
    lastHash = buildHash();
    history.replaceState(null, '', lastHash);
    const ok = await copy(location.href);
    toast(ok ? (state.live ? 'Link copied (opens at the current time)' : 'Link copied with this time') : 'Copy failed');
  });

  // Shared-link banner
  $('#keepShared').addEventListener('click', () => { sharedView = false; savedZones = null; $('#sharedBanner').hidden = true; persist(); toast('Places saved'); });
  $('#restoreMine').addEventListener('click', () => {
    state.zones = savedZones; sharedView = false; savedZones = null;
    $('#sharedBanner').hidden = true;
    renderRows(); updateTime(); fillCronZones();
  });

  /* ───────── Cron ───────── */

  const cronIn = $('#cronIn');
  function fillCronZones() {
    const sel = $('#cronZone');
    const seen = new Set();
    const mine = state.zones.filter(z => { const c = T.canonical(z.zone); if (seen.has(c)) return false; seen.add(c); return true; });
    const all = T.allZoneIds().slice().sort();
    sel.innerHTML = `<optgroup label="Your places">${mine.map(z => `<option value="${esc(z.zone)}">${esc(z.label)}${z.label !== z.zone ? ' (' + esc(z.zone) + ')' : ''}</option>`).join('')}</optgroup>` +
      `<optgroup label="All time zones">${all.map(z => `<option value="${esc(z)}">${esc(z)}</option>`).join('')}</optgroup>`;
    const want = state.cron.zone && T.isValidZone(state.cron.zone) ? state.cron.zone : home();
    sel.value = want;
    if (sel.value !== want) { // e.g. a fixed offset or alias not in the list
      sel.insertAdjacentHTML('afterbegin', `<option value="${esc(want)}">${esc(T.defaultLabel(want))}</option>`);
      sel.value = want;
    }
  }
  const cronZone = () => $('#cronZone').value || home();
  function zoneName(zone) {
    const z = state.zones.find(x => x.zone === zone) || state.zones.find(x => T.canonical(x.zone) === T.canonical(zone));
    return z ? z.label : T.defaultLabel(zone);
  }
  function relText(ms) {
    const m = Math.round(ms / MIN);
    if (m < 1) return 'in under a minute';
    if (m < 60) return `in ${m} min`;
    const h = Math.floor(m / 60);
    if (h < 48) return `in ${h} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}`;
    return `in ${Math.round(m / 1440)} days`;
  }

  function renderCron() {
    const expr = cronIn.value;
    state.cron.expr = expr;
    const fieldsEl = $('#cronFields'), desc = $('#cronDesc'), notes = $('#cronNotes'), runsEl = $('#runs'), dst = $('#dstNote');
    const NAMES = ['min', 'hour', 'dom', 'month', 'dow'];
    const FULL = ['minute', 'hour', 'day of month', 'month', 'day of week'];
    let spec = null, err = null;
    try { spec = T.parseCron(expr); } catch (e) { err = e; }
    const toks = (spec ? spec.source : expr.trim()).split(/\s+/);
    fieldsEl.innerHTML = NAMES.map((n, i) => `<div class="fbox${err && err.field === i ? ' bad' : ''}" title="${FULL[i]}"><code>${esc(toks[i] ?? '·')}</code><span>${n}</span></div>`).join('');
    persist(); syncHash();
    cronIn.setAttribute('aria-invalid', String(!!err));
    if (err) {
      desc.className = 'desc err'; desc.textContent = err.message || String(err);
      notes.innerHTML = ''; runsEl.innerHTML = ''; dst.hidden = true; $('#runsHint').textContent = '';
      return;
    }
    const d = T.describeCron(spec);
    desc.className = 'desc'; desc.textContent = d.text;
    notes.innerHTML = d.notes.map(n => `<li>${esc(n)}</li>`).join('');

    const utc = $('#cronUtc').checked, zone = cronZone(), zname = zoneName(zone);
    const evalZone = utc ? 'UTC' : zone;
    const now = Date.now();
    const runs = T.nextRuns(spec, evalZone, now, state.cron.count);
    const showUtc = T.canonical(zone) !== 'UTC';
    $('#runsTitle').textContent = `Next ${state.cron.count} runs`;
    $('#runsHint').textContent = `in ${zname}${showUtc ? ' · UTC on the right' : ''}`;
    if (!runs.length) {
      runsEl.innerHTML = '<li class="empty-state" style="display:block">This schedule never fires in the next 9 years. Check the day and month, e.g. 30 February or 31 April don’t exist.</li>';
    } else {
      runsEl.innerHTML = runs.map((r, i) => {
        const p = T.wallParts(zone, r.t), u = T.wallParts('UTC', r.t);
        const ab = T.abbreviation(zone, r.t) || T.formatOffset(p.off);
        return `<li><span class="n">${i + 1}</span>
          <span class="when">${T.formatDate(p, p.y !== T.wallParts(zone, now).y)}, ${fmtTime(p)}<small>${esc(ab)}</small></span>
          <span class="utc">${showUtc ? fmtTime(u) + ' UTC' + (relDays(u, p) ? (relDays(u, p) > 0 ? ' (+1)' : ' (−1)') : '') : ''}</span>
          <span class="rel">${relText(r.t - now)}</span>
          ${r.shifted ? `<span class="shift">${pad(r.wall.h)}:${pad(r.wall.mi)} doesn’t exist that day (clocks jump forward), so cron runs it right after the change.</span>` : ''}</li>`;
      }).join('');
    }
    renderDstNote(spec, utc, zone, zname, now);
  }

  function renderDstNote(spec, utc, zone, zname, now) {
    const el = $('#dstNote');
    const y = T.wallParts(zone, now).y;
    const oJan = T.offsetMinutes(zone, Date.UTC(y, 0, 15)), oJul = T.offsetMinutes(zone, Date.UTC(y, 6, 15));
    const hasDst = oJan !== oJul;
    const tr = hasDst ? T.nextTransition(zone, now) : null;
    const trDate = tr ? T.formatDate(T.wallParts(zone, tr.t), true) : '';
    const parts = [];
    if (utc && T.canonical(zone) !== 'UTC') {
      const winterOff = Math.min(oJan, oJul), summerOff = Math.max(oJan, oJul);
      const tWinter = oJan <= oJul ? Date.UTC(y, 0, 15) : Date.UTC(y, 6, 15);
      const tSummer = oJan <= oJul ? Date.UTC(y, 6, 15) : Date.UTC(y, 0, 15);
      const combos = spec.hour.values.length * spec.minute.values.length;
      const local = (h, mi, off) => {
        const raw = h * 60 + mi + off, m = ((raw % 1440) + 1440) % 1440;
        return T.formatTime(Math.floor(m / 60), m % 60, state.h12) + (raw < 0 ? ' the day before' : raw >= 1440 ? ' the next day' : '');
      };
      if (!hasDst) {
        if (combos <= 4) {
          const list = spec.hour.values.flatMap(h => spec.minute.values.map(mi => `${T.formatTime(h, mi, state.h12)} UTC is <strong>${local(h, mi, oJan)}</strong>`));
          parts.push(`<p>${list.join(', ')} in ${esc(zname)} all year (no daylight saving there).</p>`);
        } else parts.push(`<p>${esc(zname)} is ${T.formatOffset(oJan)} all year, so local times stay the same.</p>`);
      } else {
        const abW = T.abbreviation(zone, tWinter), abS = T.abbreviation(zone, tSummer);
        if (combos <= 4) {
          const list = spec.hour.values.flatMap(h => spec.minute.values.map(mi =>
            `${T.formatTime(h, mi, state.h12)} UTC is <strong>${local(h, mi, winterOff)}</strong> in winter${abW ? ' (' + esc(abW) + ')' : ''} and <strong>${local(h, mi, summerOff)}</strong> in summer${abS ? ' (' + esc(abS) + ')' : ''}`));
          parts.push(`<p>In ${esc(zname)}, ${list.join('; ')}.</p>`);
        } else {
          parts.push(`<p>Cron stays fixed in UTC, so in ${esc(zname)} every run shifts by ${T.formatDiff(summerOff - winterOff).replace('+', '')} when the clocks change.</p>`);
        }
        if (tr) {
          const dir = tr.to > tr.from ? 'later' : 'earlier';
          parts.push(`<p>Clocks in ${esc(zname)} next change on ${trDate}; from then on runs happen ${T.formatDiff(Math.abs(tr.to - tr.from)).replace('+', '')} ${dir} in local time.</p>`);
        }
      }
    } else if (!utc && hasDst) {
      parts.push(`<p>This follows the wall clock in ${esc(zname)}, so in UTC the runs shift by an hour when the clocks change${tr ? ' (next on ' + trDate + ')' : ''}.</p>`);
      parts.push('<p>On that night, a job set inside the skipped hour runs right after the jump, and one in the repeated hour runs once.</p>');
    }
    el.innerHTML = parts.join('');
    el.hidden = !parts.length;
  }

  let cronTimer = 0;
  cronIn.addEventListener('input', () => { clearTimeout(cronTimer); cronTimer = setTimeout(renderCron, 120); });
  $$('.examples button').forEach(b => b.addEventListener('click', () => { cronIn.value = b.textContent; renderCron(); cronIn.focus(); }));
  $('#cronUtc').addEventListener('change', e => { state.cron.utc = e.target.checked; renderCron(); });
  $('#cronZone').addEventListener('change', e => { state.cron.zone = e.target.value === home() ? '' : e.target.value; renderCron(); });
  $$('.seg-ctl button').forEach(b => b.addEventListener('click', () => {
    state.cron.count = +b.dataset.n;
    $$('.seg-ctl button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    renderCron();
  }));

  /* ───────── Tabs, theme, clock format ───────── */

  const tabs = $$('[role=tab]');
  function showTab(name, focus) {
    if (name !== state.tab) hideToast();
    state.tab = name;
    tabs.forEach(t => {
      const on = t.id === 'tab-' + name;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $('#' + t.getAttribute('aria-controls')).hidden = !on;
      if (on && focus) t.focus();
    });
    if (name === 'cron') renderCron();
    persist(); syncHash();
  }
  tabs.forEach(t => {
    t.addEventListener('click', () => showTab(t.id.slice(4)));
    t.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      showTab(state.tab === 'zones' ? 'cron' : 'zones', true);
    });
  });

  const THEMES = ['auto', 'light', 'dark'];
  function applyTheme(mode) {
    const root = document.documentElement;
    if (mode === 'auto') delete root.dataset.theme; else root.dataset.theme = mode;
    const btn = $('#themeBtn');
    btn.innerHTML = ICON[mode === 'auto' ? 'auto' : mode === 'light' ? 'sun' : 'moon'];
    const next = THEMES[(THEMES.indexOf(mode) + 1) % 3];
    const label = { auto: 'follows system', light: 'light', dark: 'dark' }[mode];
    btn.setAttribute('aria-label', `Theme: ${label}. Switch to ${next === 'auto' ? 'system' : next}.`);
    btn.title = `Theme: ${label}`;
    syncThemeColor();
  }
  function syncThemeColor() {
    const dark = document.documentElement.dataset.theme === 'dark' ||
      (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = dark ? '#0e1116' : '#f6f7f9';
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', syncThemeColor);
  let themeMode = (() => { try { const t = localStorage.getItem(THEME); return THEMES.includes(t) ? t : 'auto'; } catch { return 'auto'; } })();
  applyTheme(themeMode);
  $('#themeBtn').addEventListener('click', () => {
    themeMode = THEMES[(THEMES.indexOf(themeMode) + 1) % 3];
    store(THEME, themeMode);
    applyTheme(themeMode);
  });

  function applyClockFmt() {
    const b = $('#clockFmt');
    b.textContent = state.h12 ? '12h' : '24h';
    b.setAttribute('aria-pressed', String(state.h12));
    b.setAttribute('aria-label', `Clock: ${state.h12 ? '12-hour' : '24-hour'}. Switch to ${state.h12 ? '24-hour' : '12-hour'}.`);
  }
  $('#clockFmt').addEventListener('click', () => {
    state.h12 = !state.h12;
    applyClockFmt(); fillWork(); renderRows(); updateTime(); persist();
    if (state.tab === 'cron') renderCron();
    if (qc.value.trim()) runQuick(false);
  });

  /* ───────── Boot ───────── */

  const saved = load(STORE) || {};
  state.zones = sanitizeZones(saved.zones);
  if (!state.zones.length) state.zones = defaults();
  if (Array.isArray(saved.work) && saved.work[0] < saved.work[1]) state.work = saved.work.map(Number);
  if (typeof saved.weekdays === 'boolean') state.weekdays = saved.weekdays;
  state.h12 = !!saved.h12;
  if (saved.cron && typeof saved.cron === 'object') {
    state.cron = { ...state.cron, ...saved.cron };
    if (![5, 10].includes(state.cron.count)) state.cron.count = 5;
  }
  if (saved.tab === 'cron') state.tab = 'cron';

  applyHash(location.hash, true);
  $('#sharedBanner').hidden = !sharedView;
  lastHash = location.hash;

  applyClockFmt();
  fillWork();
  cronIn.value = state.cron.expr;
  $('#cronUtc').checked = state.cron.utc;
  $$('.seg-ctl button').forEach(x => x.setAttribute('aria-pressed', String(+x.dataset.n === state.cron.count)));
  fillCronZones();
  renderRows();
  updateTime();
  showTab(state.tab);

  window.addEventListener('hashchange', () => {
    if (location.hash === lastHash) return;
    if (applyHash(location.hash, false)) {
      $('#sharedBanner').hidden = !sharedView;
      cronIn.value = state.cron.expr; $('#cronUtc').checked = state.cron.utc;
      fillWork(); fillCronZones(); renderRows(); updateTime(); showTab(state.tab);
    }
  });

  // Keep "now" live.
  setInterval(() => {
    if (state.live && document.visibilityState === 'visible') { state.t = Date.now(); updateTime(); }
    if (state.tab === 'cron' && document.visibilityState === 'visible') renderCron();
  }, 15000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.live) setTime(Date.now(), true);
  });

  // Ask the browser to keep this app's saved data (only when installed, to avoid a prompt on first visit).
  (async () => {
    try {
      const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
      if (installed && navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) {
        await navigator.storage.persist();
      }
    } catch (_) {}
  })();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
  }
})();

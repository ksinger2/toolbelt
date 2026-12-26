{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const TZ = 'America/Los_Angeles';
const SKILLS = {carpentry:'Carpentry',woodworking:'Woodworking',electrical:'Electrical',plumbing:'Plumbing',hvac:'HVAC',drywall:'Drywall',painting:'Painting',tile:'Tile and flooring',roofing:'Roofing',masonry:'Masonry',welding:'Welding',auto:'Auto repair',repair:'Home repair',landscaping:'Landscaping',tools:'Tool basics'};
const KIND = {volunteer:'Volunteer', workshop:'Workshop', class:'Class'};
const byId = Object.fromEntries(EVENTS.map(e => [e.id, e]));

/* ---- dates: every time in the data is local Bay Area time ---- */
const pad = n => String(n).padStart(2, '0');
const key = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const day = k => new Date(k.slice(0,10) + 'T12:00');
const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmt = (k, o) => day(k).toLocaleDateString('en-US', o);
const nice = k => fmt(k, {weekday:'short', month:'short', day:'numeric'});
const clock = s => { const [h, m] = s.slice(11,16).split(':').map(Number); return `${h%12||12}${m ? ':'+pad(m) : ''}${h<12?'am':'pm'}`; };
const time = s => s.start.length < 16 ? 'Time not listed' : clock(s.start) + (s.end ? '–' + clock(s.end) : '');
const now = new Intl.DateTimeFormat('sv-SE', {timeZone:TZ, dateStyle:'short', timeStyle:'short'}).format(new Date()).replace(' ', 'T');
const TODAY = now.slice(0,10);
const ahead = e => e.sessions.filter(s => (s.start.length < 16 ? s.start : s.start.slice(0,16)) >= (s.start.length < 16 ? TODAY : now));
/* a workshop or class is one enrolment: once it has started, it is no longer offered */
const pick = e => e.type === 'volunteer' || e.choose;
const full = e => pick(e) && e.sessions.some(s => 'availability' in s) ? ahead(e).every(s => /^full/i.test(s.availability ?? '')) : /^full/i.test(e.availability ?? '');
/* full things are never listed, and full dates are never offered */
const spots = e => pick(e) ? ahead(e).filter(s => !/^full/i.test(s.availability ?? '')) : ahead(e);
const slot = (e, start) => e.sessions.find(s => s.start === start) ?? {};
const urlOf = (e, start) => slot(e, start).url || e.signup || e.url;
const EST = 'First class worked out from the term start. Confirm it with the college.';
const open = e => !e.sessions.length || (pick(e) ? ahead(e).length : ahead(e).length === e.sessions.length);
const LIVE = EVENTS.filter(e => !e.hidden && !e.closed && !full(e) && open(e)).sort((a, b) => (spots(a)[0]?.start ?? '9').localeCompare(spots(b)[0]?.start ?? '9'));

/* ---- state, remembered on this device ---- */
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('toolbelt.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('toolbelt.' + k, JSON.stringify(v)); } catch {} };
const copyOf = (e, start) => ({id:e.id, title:e.title, org:e.org, type:e.type, choose:e.choose, recurrence:e.recurrence, city:e.city, venue:e.venue, address:e.address, geo:e.geo, url:e.sessions.find(s => s.start === start)?.url || e.url, skills:e.skills, desc:e.desc, bring:e.bring, photo:e.photo, sessions:e.type === 'volunteer' || e.choose ? e.sessions.filter(s => s.start === start) : e.sessions});
let mine = load('mine', []).filter(m => byId[m.id] || m.copy);
for (const m of mine) { m.copy ??= copyOf(byId[m.id], m.start); byId[m.id] ??= {...m.copy, gone:true}; }
let skills = new Set(load('skills', []));
let filters = new Set(load('filters', []));
let view = load('view', 'list');
let week = TODAY, picked = null, month = false, asking = null;

$('asof').textContent = day(UPDATED).toLocaleDateString('en-US', {month:'long', day:'numeric', year:'numeric'});
/* ---- photos: openly licensed pictures of the activity, credited in the sheet and footer ---- */
const photo = e => PHOTOS[e.photo];
const art = (e, big) => { const p = photo(e); return `<span class="art">${p ? `<img src="${p.src || (big ? 'photos/' : 'photos/s/') + p.f}" alt="${esc(p.alt)}" loading="lazy" decoding="async">` : ''}</span>`; };
const credit = p => `<a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.by || 'Wikimedia Commons')}</a>, ${esc(p.lic)}`;
$('credits').innerHTML = Object.values(PHOTOS).map(p => `<li>${esc(p.alt)}: ${credit(p)}</li>`).join('');
/* college links that open a course search rather than one course */
const SEARCH = /searchclass|Courses\/Search|classes\.santarosa|class-schedule\/$|ScheduleSearch|foothill\.edu\/schedule/;
const code = e => e.title.match(/\(([A-Z][^)]*\d[^)]*|[A-Z ]+)\)$/)?.[1];

/* ---- shared bits ---- */
const names = e => e.skills.map(s => SKILLS[s]).filter(Boolean).join(', ');
const when = e => { const a = spots(e); if (!a.length) return e.recurrence || 'Dates arranged with organizer'; const more = e.sessions.length > 1 ? (pick(e) ? ` (${a.length} ${e.type === 'class' ? 'options' : 'dates'})` : ` (${e.sessions.length} sessions)`) : ''; return `${e.type === 'class' && e.recurrence ? 'Starts ' : ''}${nice(a[0].start)}, ${time(a[0])}${more}`; };
const kind = e => `${KIND[e.type]}`;
const cost = e => e.cost || (e.type === 'volunteer' ? 'No fee listed' : 'Cost not listed');
const row = (e, s) => `<button class="row" data-open="${e.id}"${s ? ` data-start="${s.start}"` : ''}>${art(e)}<span><h3>${esc(e.title)}</h3><span class="when">${esc(s ? time(s) : when(e))}</span><span class="desc">${esc(e.desc)}</span><span class="meta">${kind(e)}, ${esc(e.city)}${e.cost ? ', ' + esc(e.cost) : ''}</span></span></button>`;
const isFree = e => (e.type === 'volunteer' && !e.cost) || /^\s*(free|\$0\b)/i.test(e.cost ?? '');
const weekend = s => [0, 6].includes(day(s.start).getDay());
const evening = s => s.start.length >= 16 && +s.start.slice(11,13) >= 17;
const FILTERS = {volunteer:'Volunteer', workshop:'Workshops', class:'Classes', free:'No fee', weekend:'Weekends', evening:'Evenings', beginner:'Beginners welcome'};
/* narrow to the sessions that suit the weekend and evening filters */
const fits = e => spots(e).filter(s => { const w = filters.has('weekend'), v = filters.has('evening'); return !(w || v) || (w && weekend(s)) || (v && evening(s)); });
const shown = () => LIVE.filter(e => {
  const t = Object.keys(KIND).filter(k => filters.has(k));
  return (!skills.size || e.skills.some(s => skills.has(s))) && (!t.length || t.includes(e.type)) && (!filters.has('free') || isFree(e)) && (!filters.has('beginner') || e.beginner) && (!(filters.has('weekend') || filters.has('evening')) || fits(e).length);
});
const none = '<div class="empty"><h2>Nothing matches yet</h2><p>Turn off a filter or choose more skills.</p><button class="ghost" data-clear>Clear all</button><p><a href="feedback.html#location">Request a location</a> or <a href="feedback.html#skill">request a skill</a></p></div>';

/* ---- views ---- */
const GROUPS = {'Build':['carpentry','woodworking'], 'Home systems':['electrical','plumbing','hvac'], 'Walls and finishes':['drywall','painting','tile'], 'Exterior':['roofing','masonry','landscaping'], 'Mechanical':['welding','auto'], 'Getting started':['repair','tools']};
const FGROUPS = {'Type':['volunteer','workshop','class'], 'When':['weekend','evening'], 'Good to know':['free','beginner']};
let panel = null;
function chips() {
  const one = skills.size === 1 ? SKILLS[[...skills][0]] : skills.size ? `${skills.size} skills` : 'All skills';
  $('skillsBtn').textContent = one; $('skillsBtn').classList.toggle('on', !!skills.size);
  $('filtersBtn').textContent = filters.size ? `Filters (${filters.size})` : 'Filters'; $('filtersBtn').classList.toggle('on', !!filters.size);
}
function choose(which) {
  panel = which;
  const isS = which === 'skills', groups = isS ? GROUPS : FGROUPS, set = isS ? skills : filters, names = isS ? SKILLS : FILTERS, n = shown().length;
  const has = k => !isS || LIVE.some(e => e.skills.includes(k));
  $('sheet').innerHTML = `<button class="x" data-close aria-label="Close">×</button><div class="sheet"><h2 id="dt">${isS ? 'Skills' : 'Filters'}</h2>${Object.entries(groups).map(([g, ks]) => ks.some(has) ? `<h3>${g}</h3><div class="chips">${ks.filter(has).map(k => `<button data-${isS ? 'skill' : 'filter'}="${k}" aria-pressed="${set.has(k)}">${names[k]}</button>`).join('')}</div>` : '').join('')}
    <button class="btn go" data-close style="margin-top:28px">Show ${n}</button><button class="btn" data-wipe>Clear</button><p class="req">${isS ? 'Don\'t see your skill? <a href="feedback.html#skill">Request it</a>' : 'Not in the Bay Area? <a href="feedback.html#location">Request your area</a>'}</p></div>`;
  if (!$('sheet').open) $('sheet').showModal();
}
function calendar(list) {
  const on = {};
  for (const e of list) for (const s of fits(e)) (on[s.start.slice(0,10)] ??= []).push([e, s]);
  for (const k in on) on[k].sort((a, b) => a[1].start.localeCompare(b[1].start));
  const d = day(week), dots = k => `<span class="dots">${'<i></i>'.repeat(Math.min(3, on[k]?.length ?? 0))}</span>`;
  let grid, days;
  const label = k => `${fmt(k, {weekday:'long', month:'long', day:'numeric'})}, ${on[k]?.length ?? 0} opportunities`;
  if (month) {
    const first = new Date(d.getFullYear(), d.getMonth(), 1, 12), n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    days = Array.from({length:n}, (_, i) => key(add(first, i)));
    grid = `<div class="month">${['S','M','T','W','T','F','S'].map(x => `<span>${x}</span>`).join('')}${'<span></span>'.repeat(first.getDay())}${days.map(k => `<button data-day="${k}" aria-label="${label(k)}" aria-pressed="${picked === k}">${+k.slice(8)}${dots(k)}</button>`).join('')}</div>`;
  } else {
    const s = add(d, -d.getDay()); days = Array.from({length:7}, (_, i) => key(add(s, i)));
    grid = `<div class="week">${days.map(k => `<button data-day="${k}" aria-label="${label(k)}" aria-pressed="${picked === k}">${fmt(k, {weekday:'short'})}<b>${+k.slice(8)}</b>${dots(k)}</button>`).join('')}</div>`;
  }
  const show = (picked ? [picked] : days).filter(k => on[k]);
  const next = Object.keys(on).sort().find(k => k > (picked ?? days.at(-1)));
  const any = list.filter(e => !e.sessions.length);
  return `<div class="bar"><h2>${fmt(week, {month:'long', year:'numeric'})}</h2><div><button data-move="-1" aria-label="Earlier">‹</button><button data-move="1" aria-label="Later">›</button><button data-month>${month ? 'Week' : 'Month'}</button></div></div>${grid}`
    + show.map(k => `<h2 class="day">${nice(k)}</h2><div class="list">${on[k].map(([e, s]) => row(e, s)).join('')}</div>`).join('')
    + (show.length ? '' : `<div class="empty"><h2>Nothing ${picked ? 'on this day' : month ? 'this month' : 'this week'}</h2>${next ? `<p>The next one is ${nice(next)}.</p><button class="ghost" data-jump="${next}">Go to ${nice(next)}</button>` : ''}</div>`)
    + (any.length ? `<h2 class="day">Anytime</h2><p class="meta">No set date. Arrange it with the organizer.</p>${any.map(e => row(e)).join('')}` : '');
}
let map, pins, place = null, mapFiles;
const file = (tag, o) => new Promise((ok, no) => document.head.append(Object.assign(document.createElement(tag), o, {onload:ok, onerror:no})));
const getMap = () => mapFiles ??= Promise.all([file('link', {rel:'stylesheet', href:'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'}), file('script', {src:'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'}), file('script', {src:'land.js'})]).then(() => true, () => { mapFiles = null; return false; });
function drawMap(list) {
  if (!window.L) { $('map').innerHTML = '<p class="empty">The map could not load. Use the list instead.</p>'; return; }
  if (!map) {
    map = L.map('map', {minZoom:8, maxZoom:14, zoomSnap:.5, attributionControl:false}).setView([37.7, -122.2], 9);
    L.geoJSON(LAND, {interactive:false, style:{color:'var(--line)', weight:1, fillColor:'var(--land)', fillOpacity:1}}).addTo(map);
    for (const [n, a, b] of [['San Francisco',37.76,-122.44],['Oakland',37.80,-122.22],['Berkeley',37.87,-122.27],['San Jose',37.32,-121.88],['Palo Alto',37.43,-122.14],['San Mateo',37.55,-122.31],['Hayward',37.66,-122.07],['Fremont',37.54,-121.98],['Concord',37.97,-122.02],['San Rafael',37.98,-122.53],['Vallejo',38.10,-122.25],['Livermore',37.68,-121.77]])
      L.marker([a, b], {interactive:false, keyboard:false, zIndexOffset:-1000, icon:L.divIcon({className:'town', html:n, iconSize:null})}).addTo(map);
    pins = L.layerGroup().addTo(map);
  }
  pins.clearLayers();
  const at = {};
  for (const e of list) if (e.lat && e.lng) (at[`${(+e.lat).toFixed(3)},${(+e.lng).toFixed(3)}`] ??= []).push(e);
  for (const k in at) {
    const g = at[k], many = g.length > 1, size = many ? 32 : 20;
    L.marker(k.split(',').map(Number), {title:`${g[0].venue || g[0].org}: ${g.length}`, alt:`${g[0].venue || g[0].org}, ${g.length} opportunities`, icon:L.divIcon({className:'', iconSize:[size, size], iconAnchor:[size/2, size/2], html:`<div class="pin ${g.every(e => e.geo === 'exact') ? '' : 'near'} ${place === k ? 'sel' : ''}" style="width:${size}px;height:${size}px"><b>${many ? g.length : ''}</b></div>`})})
      .on('click', () => { place = k; drawMap(shown()); $('place').scrollIntoView({block:'nearest'}); }).addTo(pins);
  }
  if (!at[place]) place = null;
  $('place').innerHTML = place ? `<h2 class="day">${esc(at[place][0].venue || at[place][0].city)}</h2>${at[place].map(e => row(e)).join('')}` : list.length ? '<p class="meta">Tap a pin to see what\'s there. Hollow pins are approximate.</p>' : none;
  return Object.keys(at).map(k => k.split(',').map(Number));
}
let fitted = false, upTo = 40, lastKey = '';
function draw() {
  chips(); mineCount();
  const list = shown(), k = [...skills, ...filters].join();
  if (k !== lastKey) { lastKey = k; upTo = 40; }
  $('count').textContent = `${list.length} ${list.length === 1 ? 'result' : 'results'}`;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-selected', b.dataset.view === view));
  $('mapbox').hidden = view !== 'map'; $('view').hidden = view === 'map';
  if (view === 'map' && !window.L) { $('place').innerHTML = '<p class="meta">Loading the map…</p>'; getMap().then(ok => { if (view !== 'map') return; if (ok) draw(); else $('place').innerHTML = '<p>The map could not load. Use the list instead.</p>'; }); }
  else if (view === 'map') { const pts = drawMap(list); if (map) { map.invalidateSize(); if (!fitted && pts?.length) { map.fitBounds(pts, {padding:[36, 36]}); fitted = true; } } }
  else $('view').innerHTML = view === 'calendar' ? calendar(list) : list.length ? `<div class="list">${list.slice(0, upTo).map(e => row(e)).join('')}</div>${list.length > upTo ? `<button class="btn" data-more>Show more</button>` : ''}` : none;
}

/* ---- details and sign-up ---- */
let current = null, chosen = null;
const isFull = (e, start) => full(e) || /^full/i.test(slot(e, start).availability ?? '');
const cta = (e, start) => `${e.apply ? 'How to enroll' : isFull(e, start) ? 'Waitlist' : 'Sign up'} at ${host(urlOf(e, start))}`;
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'their site'; } };
function sheet(id, start) {
  const e = current = byId[id], m = mine.find(x => x.id === id), a = ahead(e).filter(s => s.start === m?.start || spots(e).includes(s));
  chosen = start ?? (e.sessions.some(s => s.start === m?.start) ? m.start : null) ?? (pick(e) && a.find(s => !/^full/i.test(s.availability ?? '')) || a[0])?.start ?? null;
  const choose = pick(e) && a.length > 1;
  const dates = choose ? a.map((s, i) => `<label class="pick"><input type="radio" name="when" id="w${i}" value="${s.start}" ${s.start === chosen ? 'checked' : ''}>${nice(s.start)}, ${time(s)}${s.availability ? `, ${esc(s.availability.toLowerCase())}` : ''}</label>`).join('') + (e.recurrence ? esc(e.recurrence) : '')
    : e.sessions.length ? e.sessions.map(s => `${nice(s.start)}, ${time(s)}`).join('<br>') + (e.recurrence ? `<br>${esc(e.recurrence)}` : '') : esc(e.recurrence || 'Arrange with the organizer');
  const facts = [['When', dates], ['How to join', e.apply && `You can take just this class, with no degree needed. New students apply to the college once, then register for <b>${esc(code(e) || e.title)}</b>. Check the class page for any required earlier classes. <a href="${esc(e.url)}" target="_blank" rel="noopener">${SEARCH.test(e.url) ? 'Search the college\'s classes' : 'See this class'}</a>`], ['Note', e.unsure ? "We couldn't confirm this today. Check with the organizer." : e.est && EST], ['Where', esc([e.venue, e.address || e.city].filter(Boolean).join(', ')) + (e.geo === 'exact' ? '' : '<br><span class="meta">Exact address not published</span>')], ['Cost', esc(cost(e))], ['Skills', esc(names(e))], ['Level', e.beginner === true ? 'Beginners welcome' : e.beginner === false ? 'Some experience needed' : null], ['Bring', e.bring && esc(e.bring)], ['Age', e.min_age && esc(e.min_age)], ['Spots', !choose && e.availability && esc(e.availability)], ['Checked', e.checked && nice(e.checked)]];
  $('sheet').innerHTML = `${art(e, true)}<p class="credit">Example photo by ${photo(e) ? credit(photo(e)) : ''}</p><button class="x" data-close aria-label="Close">×</button><div class="sheet"><h2 id="dt">${esc(e.title)}</h2><span class="meta">${kind(e)} with ${esc(e.org)}</span><p>${esc(e.desc)}</p><dl>${facts.filter(f => f[1]).map(f => `<dt>${f[0]}</dt><dd>${f[1]}</dd>`).join('')}</dl>
    <a class="btn go" id="signup" href="${esc(urlOf(e, chosen))}" target="_blank" rel="noopener">${esc(cta(e, chosen))}</a>
    <div class="ask" id="ask" ${m || asking === id ? '' : 'hidden'}><h3>Did you get a spot?</h3><div class="acts"><button class="btn go" data-spot="yes">Yes, I'm in</button><button class="btn" data-spot="wait">Still waiting</button></div></div>
    <button class="btn" data-spot="wait" id="later" ${m || asking === id ? 'hidden' : ''}>Save to my calendar</button></div>`;
  if (!$('sheet').open) $('sheet').showModal();
  $('sheet').scrollTop = 0;
}
function keep(status) {
  mine = mine.filter(m => m.id !== current.id);
  mine.push({id: current.id, start: chosen, status, copy: copyOf(current, chosen)}); save('mine', mine); asking = null;
  $('sheet').close(); draw(); go('mine'); toast(status === 'yes' ? 'Added to your calendar' : 'Saved as waiting');
}

/* ---- my calendar ---- */
const booked = m => { const e = byId[m.id]; if (!pick(e)) return e.sessions; const s = e.sessions.filter(s => s.start === m.start); return s.length ? s : m.copy.sessions; };
/* what changed since this was saved, in words, or null */
function change(m) {
  const e = byId[m.id], ahead = l => l.filter(s => s.start >= TODAY).map(s => s.start.slice(0,16) + '|' + (s.end ?? '')).sort().join(), was = ahead(m.copy.sessions);
  if (m.copy.sessions.length && !was) return null; /* already over */
  if (e.hidden || e.gone) return 'This is no longer listed. It may be canceled, so check with the organizer.';
  if (pick(e) && m.start && !e.sessions.some(s => s.start === m.start)) return 'This date is no longer listed. Check with the organizer.';
  if (!pick(e) && was && ahead(e.sessions) !== was) return 'The time has changed. Check the new time below.';
  if ((e.address ?? '') !== (m.copy.address ?? '')) return 'The place has changed. Check the new address below.';
  return null;
}
const endOf = s => s.end ?? s.start;
const clash = (a, b) => booked(a).some(x => booked(b).some(y => x.start.length > 10 && y.start.length > 10 && (x.start === y.start || (x.start < endOf(y) && y.start < endOf(x)))));
const utc = s => { const g = new Date(s.slice(0,16) + ':00Z'), p = new Date(g.toLocaleString('en-US', {timeZone:TZ}) + ' UTC'); return new Date(+g + (g - p)).toISOString().replace(/[-:]|\.\d+/g, ''); };
const span = s => s.start.length < 16 ? [s.start.replace(/-/g, ''), key(add(day(s.start), 1)).replace(/-/g, '')] : [utc(s.start), utc(endOf(s))];
const notes = (e, s) => [e.desc, e.type === 'class' && e.recurrence, e.est && EST, e.bring && 'Bring: ' + e.bring, s?.url || e.url].filter(Boolean).join('\n');
const spot = e => [e.venue, e.address || e.city].filter(Boolean).join(', ');
const google = (e, s) => 'https://calendar.google.com/calendar/render?' + new URLSearchParams({action:'TEMPLATE', text:e.title, dates:span(s).join('/'), details:notes(e, s), location:spot(e)});
function ics(m) {
  const e = byId[m.id], q = t => String(t).replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
  const fold = l => { const o = []; let c = '', n = 0; for (const ch of l) { const b = new TextEncoder().encode(ch).length; if (n + b > 73) { o.push(c); c = ' '; n = 1; } c += ch; n += b; } return [...o, c].join('\r\n'); };
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Toolbelt//Mockup//EN', ...booked(m).flatMap((s, i) => { const [a, b] = span(s), t = s.start.length < 16 ? ';VALUE=DATE:' : ':'; return ['BEGIN:VEVENT', `UID:${e.id}-${i}@toolbelt.invalid`, 'DTSTAMP:' + new Date().toISOString().replace(/[-:]|\.\d+/g, ''), 'DTSTART' + t + a, ...(s.end || t !== ':' ? ['DTEND' + t + b] : []), 'SUMMARY:' + q(e.title), 'LOCATION:' + q(spot(e)), 'DESCRIPTION:' + q(notes(e, s)), 'END:VEVENT']; }), 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
async function apple(id) {
  const filename = 'toolbelt-event.ics', data = ics(mine.find(m => m.id === id));
  try {
    if (window.claude?.use) { const d = await claude.use('downloads'); if (!d) return toast('Calendar files aren\'t available in this view'); await d.save({filename, data}); }
    else { const a = Object.assign(document.createElement('a'), {href:URL.createObjectURL(new Blob([data], {type:'text/calendar'})), download:filename}); a.click(); }
    toast('Open the file to add it to Apple Calendar');
  } catch { toast('The calendar file wasn\'t saved'); }
}
function mineCount() { const n = mine.filter(change).length; $('mineBtn').textContent = 'My calendar' + (n ? `: ${n} changed` : mine.length ? ` (${mine.length})` : ''); $('mineBtn').classList.toggle('alert', !!n); }
let myMonth = null;
function myGrid() {
  const on = {};
  for (const m of mine) for (const s of booked(m)) (on[s.start.slice(0,10)] ??= []).push(m);
  const ks = Object.keys(on).sort();
  if (!ks.length) return '';
  const d = day(myMonth ?? ks.find(k => k >= TODAY) ?? ks[0]), first = new Date(d.getFullYear(), d.getMonth(), 1, 12), n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  myMonth = key(first);
  return `<div class="bar"><h2>${fmt(myMonth, {month:'long', year:'numeric'})}</h2><div><button data-mm="-1" aria-label="Earlier month">‹</button><button data-mm="1" aria-label="Later month">›</button></div></div><div class="month">${['S','M','T','W','T','F','S'].map(x => `<span>${x}</span>`).join('')}${'<span></span>'.repeat(first.getDay())}${Array.from({length:n}, (_, i) => { const k = key(add(first, i)), a = on[k]; return a ? `<button data-goto="${a[0].id}" aria-pressed="true" aria-label="${fmt(k, {month:'long', day:'numeric'})}, ${a.length} planned">${i + 1}<span class="dots">${'<i></i>'.repeat(Math.min(3, a.length))}</span></button>` : `<span class="off">${i + 1}</span>`; }).join('')}</div>`;
}
function drawMine() {
  mineCount();
  if (!mine.length) { $('mine').innerHTML = '<div class="empty"><h2>Your calendar is open</h2><p>Sign up for something and it will show up here.</p><button class="ghost" data-page="explore">Find something to do</button></div>'; return; }
  const list = [...mine].sort((a, b) => (a.start ?? '9').localeCompare(b.start ?? '9'));
  $('mine').innerHTML = '<h1 class="big">My calendar</h1>' + myGrid() + list.map(m => {
    const e = byId[m.id], b = booked(m), news = change(m), done = b.length && b.every(s => endOf(s) < now), c = list.find(o => o !== m && clash(o, m));
    return `<article class="mine" id="m-${m.id}"><span class="status ${m.status}">${done ? 'Done' : m.status === 'yes' ? 'Confirmed' : 'Waiting to hear back'}</span><h3>${esc(e.title)}</h3>
      ${b.length ? b.map(s => `<span class="when">${nice(s.start)}, ${time(s)}</span>`).join('') : `<span class="when">${esc(e.recurrence || 'No date set')}</span>`}
      ${b.length && e.type === 'class' && e.recurrence ? `<span class="meta">${esc(e.recurrence)}. Only the first class is added to your calendar.</span>` : ''}<span class="meta">${esc(spot(e))}</span>${news ? `<p class="warn">${news}</p>` : ''}${c ? `<p class="warn">Overlaps with ${esc(byId[c.id].title)}</p>` : ''}
      <div class="acts">${news && !byId[m.id].gone && !byId[m.id].hidden ? `<button class="btn go" data-seen="${m.id}">${news.startsWith('This date') ? 'Pick a new date' : 'OK, got it'}</button>` : ''}${m.status === 'yes' || done ? '' : `<button class="btn go" data-confirm="${m.id}">I got a spot</button>`}
      ${b.map((s, i) => `<a class="btn" href="${esc(google(e, s))}" target="_blank" rel="noopener">Google Calendar${b.length > 1 ? `, ${fmt(s.start, {month:'short', day:'numeric'})}` : ''}</a>`).join('')}
      ${b.length ? `<button class="btn" data-ics="${m.id}">Apple Calendar</button>` : ''}
      <button class="btn plain" data-open="${m.id}">Details</button><button class="btn plain" data-remove="${m.id}">Remove</button></div></article>`;
  }).join('');
}

/* ---- teacher sign-up: saved privately; this device keeps a copy so people can edit or remove it ---- */
const LEVEL = {hobby:'Skilled hobbyist', pro:'Working pro', licensed:'Licensed pro', retired:'Retired pro'};
const HOW = {group:'Teach a workshop', mentor:'Mentor one person', assist:'Help at a build'};
const boxes = (id, o, type) => $(id).innerHTML = Object.entries(o).map(([k, v]) => `<label><input type="${type}" name="${id}" id="${id}-${k}" value="${k}">${v}</label>`).join('');
boxes('tskills', SKILLS, 'checkbox'); boxes('tlevel', LEVEL, 'radio'); boxes('thow', HOW, 'checkbox');
const ticked = id => [...document.querySelectorAll(`[name=${id}]:checked`)].map(x => x.value);
let teacher = load('teacher', null), editing = null, side = 'teacher', orgSent = false;
if (teacher && !teacher.id) teacher = null; /* saved by the old demo form, never sent */
function drawTeach() {
  document.querySelectorAll('[data-side]').forEach(b => b.setAttribute('aria-selected', b.dataset.side === side));
  $('oform').hidden = side !== 'org' || orgSent; $('odone').hidden = side !== 'org' || !orgSent;
  $('tform').hidden = side !== 'teacher' || !!teacher; $('tdone').hidden = side !== 'teacher' || !teacher; if (!teacher) return;
  const t = teacher, say = (ks, o) => ks.map(k => o[k]).filter(Boolean).join(', ');
  $('tdone').innerHTML = `<h1 class="big">Thanks, ${esc(t.name)}</h1><p>We got your sign-up. We'll email you when there's a place to teach.</p>
    <dl><dt>Skills</dt><dd>${esc([say(t.skills, SKILLS), t.other].filter(Boolean).join(', '))}</dd><dt>Level</dt><dd>${esc(say([t.level], LEVEL))}</dd><dt>Help</dt><dd>${esc(say(t.how, HOW))}</dd><dt>City</dt><dd>${esc(t.city)}</dd><dt>Email</dt><dd>${esc(t.email)}</dd></dl>
    <div class="acts"><button class="btn" data-tedit>Edit</button><button class="btn plain" data-tdrop>Remove my details</button></div>`;
}
$('tform').addEventListener('submit', async ev => {
  ev.preventDefault();
  const t = {skills:ticked('tskills'), other:$('tother').value.trim(), level:ticked('tlevel')[0], how:ticked('thow'), name:$('tname').value.trim(), email:$('temail').value.trim(), city:$('tcity').value.trim()};
  const bad = !t.skills.length && !t.other ? ['Choose a skill, or type your own.', 'tskills-carpentry'] : !t.level ? ['Choose your experience.', 'tlevel-hobby'] : !t.how.length ? ['Choose how you want to help.', 'thow-group'] : !t.name ? ['Enter your name.', 'tname'] : !isEmail(t.email) ? ['Enter a full email address, like name@example.com.', 'temail'] : !t.city ? ['Enter your city.', 'tcity'] : null;
  if (bad) return wrong($('tform'), ...bad);
  const got = await submit($('tform'), {kind:'teacher', ...t, id:editing?.id, token:editing?.token});
  if (!got) return;
  teacher = {...t, id:got.id, token:got.token}; editing = null; save('teacher', teacher); $('tform').reset(); drawTeach(); scrollTo(0, 0);
});
boxes('oskills', SKILLS, 'checkbox');
$('oform').addEventListener('submit', async ev => {
  ev.preventDefault();
  const v = id => $(id).value.trim(), o = {org:v('oorg'), site:v('osite'), about:v('oabout'), name:v('oname'), email:v('oemail'), city:v('ocity'), skills:ticked('oskills')};
  const bad = !o.org ? ['Enter your organization\'s name.', 'oorg'] : !o.about ? ['Tell us what beginners can do with you.', 'oabout'] : !o.name ? ['Enter your name.', 'oname'] : !isEmail(o.email) ? ['Enter a full email address, like name@example.com.', 'oemail'] : !o.city ? ['Enter your city.', 'ocity'] : null;
  if (bad) return wrong($('oform'), ...bad);
  if (await submit($('oform'), {kind:'org', ...o})) { orgSent = true; $('oform').reset(); drawTeach(); scrollTo(0, 0); }
});
function editTeach() {
  const t = editing = teacher; teacher = null; drawTeach();
  for (const [n, ks] of [['tskills', t.skills], ['tlevel', [t.level]], ['thow', t.how]]) ks.forEach(k => { if ($(`${n}-${k}`)) $(`${n}-${k}`).checked = true; });
  $('tother').value = t.other ?? ''; $('tname').value = t.name; $('temail').value = t.email; $('tcity').value = t.city;
}

/* ---- wiring ---- */
let timer;
function toast(msg, undo) { clearTimeout(timer); $('toast').innerHTML = `<span>${esc(msg)}</span><button>${undo ? 'Undo' : 'OK'}</button>`; $('toast').hidden = false; $('toast').querySelector('button').onclick = () => { $('toast').hidden = true; undo?.(); }; timer = setTimeout(() => $('toast').hidden = true, 6000); }
function go(p) {
  $('explore').hidden = p !== 'explore'; $('mine').hidden = p !== 'mine'; $('teach').hidden = p !== 'teach';
  document.querySelectorAll('nav [data-page]').forEach(b => b.dataset.page === p ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  myMonth = null; p === 'mine' ? drawMine() : p === 'teach' ? drawTeach() : draw(); scrollTo(0, 0);
}
const flip = (set, k) => set.has(k) ? set.delete(k) : set.add(k);
document.addEventListener('click', ev => {
  if (ev.target === $('sheet')) return $('sheet').close();
  const b = ev.target.closest('button,a'); if (!b) return; const d = b.dataset;
  if (b.id === 'signup') { asking = current.id; $('ask').hidden = false; $('later').hidden = true; return; }
  if ('close' in d) $('sheet').close();
  else if (d.view) { view = d.view; save('view', view); draw(); }
  else if (d.page) go(d.page);
  else if (d.sheet) choose(d.sheet);
  else if ('more' in d) { upTo += 40; draw(); }
  else if (d.skill || d.filter || 'wipe' in d) {
    if (d.skill) flip(skills, d.skill); else if (d.filter) flip(filters, d.filter); else (panel === 'skills' ? skills : filters).clear();
    save('skills', [...skills]); save('filters', [...filters]); draw(); choose(panel);
    $('sheet').querySelector(d.skill ? `[data-skill=${d.skill}]` : d.filter ? `[data-filter=${d.filter}]` : '[data-wipe]').focus();
  }
  else if ('clear' in d) { skills.clear(); filters.clear(); save('skills', []); save('filters', []); draw(); }
  else if (d.day) { picked = picked === d.day ? null : d.day; week = d.day; draw(); }
  else if (d.jump) { week = d.jump; picked = null; draw(); }
  else if (d.move) { const w = day(week); week = month ? key(new Date(w.getFullYear(), w.getMonth() + +d.move, 1, 12)) : key(add(w, 7 * d.move)); picked = null; draw(); }
  else if ('month' in d) { month = !month; draw(); }
  else if (d.open) sheet(d.open, d.start);
  else if (d.spot) keep(d.spot);
  else if (d.confirm) { mine.find(m => m.id === d.confirm).status = 'yes'; save('mine', mine); drawMine(); toast('Marked as confirmed'); }
  else if (d.seen) { const m = mine.find(m => m.id === d.seen), e = byId[m.id]; if (pick(e) && !e.sessions.some(s => s.start === m.start)) sheet(e.id); else { m.copy = copyOf(e, m.start); save('mine', mine); drawMine(); } }
  else if (d.mm) { const w = day(myMonth); myMonth = key(new Date(w.getFullYear(), w.getMonth() + +d.mm, 1, 12)); drawMine(); }
  else if (d.goto) $('m-' + d.goto).scrollIntoView({block:'start'});
  else if (d.side) { side = d.side; drawTeach(); }
  else if ('omore' in d) { orgSent = false; drawTeach(); }
  else if ('tedit' in d) editTeach();
  else if ('tdrop' in d) { b.disabled = true; post({remove:true, id:teacher.id, token:teacher.token}).then(() => { teacher = null; save('teacher', null); drawTeach(); toast('Your details were removed'); }).catch(() => { b.disabled = false; toast('Your details weren\'t removed. Try again.'); }); }
  else if (d.ics) apple(d.ics);
  else if (d.remove) { const old = mine; mine = mine.filter(m => m.id !== d.remove); save('mine', mine); drawMine(); toast('Removed here. Cancel with the organizer too.', () => { mine = old; save('mine', mine); drawMine(); }); }
});
document.addEventListener('change', ev => { if (ev.target.name === 'when') { chosen = ev.target.value; $('signup').href = urlOf(current, chosen); $('signup').textContent = cta(current, chosen); } });
if (!['calendar', 'map', 'list'].includes(view)) view = 'list';
{ const first = LIVE.flatMap(e => spots(e).map(s => s.start)).sort()[0]; if (first) week = first.slice(0,10); }
const fromHash = () => { const h = location.hash.slice(1); if (h === 'organizations' || h === 'teach') { side = h === 'teach' ? 'teacher' : 'org'; go('teach'); } else if (h === 'my-calendar') go('mine'); else go('explore'); };
addEventListener('hashchange', fromHash); fromHash();
}

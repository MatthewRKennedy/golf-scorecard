'use strict';
/* Course lookup and scorecards from OpenStreetMap (Overpass + Nominatim). */
/* ---------- network: OpenStreetMap ---------- */
async function getJSON(url, opts = {}, ms = 35000) {
  if (navigator.onLine === false) throw new Error("You're offline. Courses you've played before still work.");
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try {
    let r;
    try { r = await fetch(url, Object.assign({}, opts, { signal: ac.signal })); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'The map server took too long. Try again.' : 'Could not reach the map server. Check your signal and try again.'); }
    if (!r.ok) throw new Error('The map server is busy (' + r.status + '). Try again in a moment.');
    let txt;
    try { txt = await r.text(); } catch (e) { throw new Error(ac.signal.aborted ? 'The map server took too long. Try again.' : 'Could not reach the map server. Check your signal and try again.'); }
    try { return JSON.parse(txt); } catch (e) { throw new Error('The map server sent back something unexpected. Try again in a moment.'); }
  } finally { clearTimeout(t); }
}
// OpenStreetMap's map servers are run by volunteers: the main one is often overloaded, and a mirror can be down for days
// (answering with an error page). Try each in turn, and go round once more if they all failed quickly.
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const MAP_DOWN = "OpenStreetMap's course map servers aren't answering right now. They're run by volunteers and sometimes go down. Try again in a few minutes, or search by name.";
async function overpass(q, onRetry, budget = 60000) {
  const t0 = Date.now(), broken = new Set();
  for (let pass = 0; pass < 2; pass++) {
    for (const u of OVERPASS) {
      const left = budget - (Date.now() - t0);
      if (broken.has(u) || left < 3000) continue;
      try {
        const j = await getJSON(u, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) }, Math.min(25000, left));
        // a timed-out or overloaded query still answers 200, with a remark and no data: that's not "nothing here"
        if (!j || !Array.isArray(j.elements) || (j.remark && /error|timed out|runtime|out of memory/i.test(j.remark))) throw new Error('busy');
        return j;
      } catch (e) {
        if (navigator.onLine === false) throw e;
        if (/unexpected/.test(e.message)) broken.add(u); // an error page instead of data: that server is down, don't ask it again
        if (onRetry) onRetry();
      }
    }
    if (Date.now() - t0 > 15000) break; // only go round again if they all failed fast (busy, not broken)
    await new Promise(r => setTimeout(r, 2500));
  }
  throw Object.assign(new Error(MAP_DOWN), { mapDown: true });
}
function locate() {
  return new Promise((res, rej) => {
    if (!('geolocation' in navigator)) return rej(new Error('This browser cannot share your location. Search by name instead.'));
    navigator.geolocation.getCurrentPosition(
      p => res([p.coords.latitude, p.coords.longitude]),
      e => rej(new Error(e.code === 1 ? 'Location is turned off for this app. Allow location in your phone settings, or search by name below.' : 'Could not get your location. Try again, or search by name below.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  });
}
// A course's name, from whichever name tag the mapper filled in.
function courseName(t) {
  t = t || {};
  return String(t.name || t['name:en'] || t.official_name || t.alt_name || t.short_name || t.brand || t.operator || '').trim();
}
// Size of a map outline in metres (its longer side), from a south, north, west, east box.
function boxSize(s, n, w, e) {
  if (![s, n, w, e].every(isFinite)) return null;
  const mid = (s + n) / 2;
  return Math.max(dist([s, w], [n, w]), dist([mid, w], [mid, e]));
}
const isRange = n => /driving range|practice/i.test(n || '') && !/golf (course|club)|country club/i.test(n || '');
// Unnamed outlines are mostly scraps: a practice green, a driving range, or a piece of a course drawn separately.
// Keep an unnamed one only if it's big enough to be a course and isn't sitting inside a named one, or you're standing on it.
function tidyCourses(list) {
  const named = list.filter(c => c.name && c.box), pad = 0.002;
  const inNamed = c => named.some(o => c.lat >= o.box[0] - pad && c.lat <= o.box[1] + pad && c.lon >= o.box[2] - pad && c.lon <= o.box[3] + pad);
  return list.filter(c => c.inside || (c.name ? !c.range : (c.size == null || c.size >= 300) && !inNamed(c)))
    .map(c => c.name ? c : Object.assign(c, { name: c.near ? 'Unnamed golf course near ' + c.near : 'Unnamed golf course', unnamed: true }));
}
// OpenStreetMap's place search (a separate service from the map servers): a quick list of the courses around you.
async function nearbyByName(lat, lon) {
  const dy = 0.09, dx = dy / Math.max(0.2, Math.cos(lat * Math.PI / 180)); // about 10 km each way
  const rs = await getJSON('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=40&addressdetails=1&q=golf%20course&bounded=1&viewbox=' + [lon - dx, lat + dy, lon + dx, lat - dy].map(v => v.toFixed(4)).join(','), {}, 15000);
  if (!Array.isArray(rs)) throw new Error('bad answer');
  const list = rs.filter(r => r && (r.type === 'golf_course' || (r.category === 'leisure' && /golf/.test(r.type))))
    .map(r => {
      const b = (r.boundingbox || []).map(Number), box = b.length === 4 && b.every(isFinite) ? b : null, a = r.address || {}, name = String(r.name || '').trim();
      return { id: r.osm_type + '/' + r.osm_id, name, lat: +r.lat, lon: +r.lon, box, size: box ? boxSize(...box) : null,
        near: [a.road, a.village || a.town || a.suburb || a.city].filter(Boolean).join(', '), range: isRange(name) };
    })
    .filter(c => /^(way|relation)\/\d+$/.test(c.id) && isFinite(c.lat) && isFinite(c.lon))
    .map(c => Object.assign(c, { d: dist([lat, lon], [c.lat, c.lon]), inside: false }))
    .filter(c => c.d <= 10000);
  await nap(1000); // one place search a second, as OpenStreetMap asks
  const here = await courseHere(lat, lon).catch(() => null);
  list.forEach(c => { if (c.id === here) c.inside = true; });
  return tidyCourses(list).sort((a, b) => (b.inside - a.inside) || a.d - b.d);
}
// The map servers know which course you're standing on. budget: how long to keep trying them.
async function nearby(lat, lon, onRetry, budget = 45000) {
  const q = `[out:json][timeout:25];
is_in(${lat},${lon})->.a;
area.a["leisure"="golf_course"]->.in;
(way(pivot.in);relation(pivot.in);)->.inside;
(way["leisure"="golf_course"](around:10000,${lat},${lon});relation["leisure"="golf_course"](around:10000,${lat},${lon}););
out tags bb;
make sep;
out;
.inside out tags bb;`;
  const j = await overpass(q, onRetry, budget);
  const list = new Map(), inside = new Set(); let after = false;
  for (const e of j.elements || []) {
    if (e.type === 'sep') { after = true; continue; }
    const id = e.type + '/' + e.id;
    if (after) inside.add(id);
    if (list.has(id) || !e.tags) continue;
    const b = e.bounds, box = b && [b.minlat, b.maxlat, b.minlon, b.maxlon].every(isFinite) ? [b.minlat, b.maxlat, b.minlon, b.maxlon] : null;
    const cen = e.center || (box ? { lat: (box[0] + box[1]) / 2, lon: (box[2] + box[3]) / 2 } : null), t = e.tags, name = courseName(t);
    list.set(id, { id, name, lat: cen ? cen.lat : null, lon: cen ? cen.lon : null, box, size: box ? boxSize(...box) : null,
      near: [t['addr:street'], t['addr:city']].filter(Boolean).join(', '), range: t.golf === 'driving_range' || isRange(name) });
  }
  const all = [...list.values()].map(c => Object.assign(c, { d: c.lat != null ? dist([lat, lon], [c.lat, c.lon]) : 1e9, inside: inside.has(c.id) }));
  return tidyCourses(all).sort((a, b) => (b.inside - a.inside) || a.d - b.d);
}
// An unnamed course from the map servers: borrow the place search's street name for it, if it found the same outline.
function nameFrom(list, other) {
  const by = new Map((other || []).map(c => [c.id, c]));
  list.forEach(c => { const o = by.get(c.id); if (c.unnamed && o && o.near) c.name = 'Unnamed golf course near ' + o.near; });
  return list;
}
// Search by name. Place search matches names literally ("Pebble Beach" finds the town, not the golf links), so if few
// golf courses come back it also asks for "<name> golf course" and for "golf course in <name>" (courses around a place).
const nap = ms => new Promise(r => setTimeout(r, ms));
async function searchCourses(q) {
  const base = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=25&addressdetails=1&q=';
  const pick = rs => (Array.isArray(rs) ? rs : []).filter(r => r && (r.type === 'golf_course' || (r.category === 'leisure' && /golf/.test(r.type))) && !/miniature|mini golf|putt/i.test(r.name || ''));
  const got = new Map(), add = rs => pick(rs).forEach(r => { const id = r.osm_type + '/' + r.osm_id; if (!got.has(id)) got.set(id, r); });
  add(await getJSON(base + encodeURIComponent(q), {}, 20000));
  const tries = [];
  if (!/golf/i.test(q)) tries.push(q + ' golf course');
  tries.push('golf course in ' + q.replace(/\s+(golf|country)\s*(course|club|links|resort)?\s*$/i, ''));
  for (const t of tries) {
    if (got.size >= 5) break;
    await nap(1000); // OpenStreetMap asks for no more than one search a second
    try { add(await getJSON(base + encodeURIComponent(t), {}, 20000)); } catch (e) { if (!got.size) throw e; }
  }
  return [...got.values()].map(r => {
    const parts = String(r.display_name || '').split(','), a = r.address || {};
    const name = String(r.name || '').trim() || 'Unnamed golf course' + (a.road ? ' on ' + a.road : '');
    return { id: r.osm_type + '/' + r.osm_id, name, addr: parts.slice(1, 4).join(',').trim(), lat: +r.lat, lon: +r.lon };
  }).filter(c => /^(way|relation|node)\/\d+$/.test(c.id) && isFinite(c.lat) && isFinite(c.lon));
}
// Which course you're standing on, from the place search's "what's here?" (works when the map servers are down).
async function courseHere(lat, lon) {
  const r = await getJSON(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&layer=poi&lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`, {}, 6000);
  return r && (r.type === 'golf_course' || (r.category === 'leisure' && /golf/.test(r.type))) ? r.osm_type + '/' + r.osm_id : null;
}
async function fetchCourse(stub) {
  const m = String(stub.id).match(/^(way|relation)\/(\d+)$/), lat = Number(stub.lat), lon = Number(stub.lon);
  const sel = '(way["golf"="hole"](area.a);way["golf"="green"](area.a););out tags geom;';
  let els = [], near = false;
  if (m) {
    const j = await overpass(`[out:json][timeout:25];${m[1]}(${m[2]})->.c;.c out tags center;.c map_to_area->.a;${sel}`);
    els = j.elements || [];
  }
  // no holes inside the course outline (or it's only a point on the map): look around it instead
  if (!els.some(e => e.tags && e.tags.golf === 'hole') && stub.lat != null && isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
    const j = await overpass(`[out:json][timeout:25];(way["golf"="hole"](around:1500,${lat},${lon});way["golf"="green"](around:1700,${lat},${lon}););out tags geom;`);
    els = els.concat(j.elements || []); near = true;
  }
  const c = buildCourse(stub, els);
  if (near && c.mapped) c.near = true; // holes found near the course, not inside its outline: could be a neighbour's
  return c;
}
function buildCourse(stub, els) {
  const ce = els.find(e => e.tags && e.tags.leisure === 'golf_course');
  const geomOf = e => (e.geometry || []).filter(Boolean).map(p => [p.lat, p.lon]);
  const greens = els.filter(e => e.tags && e.tags.golf === 'green' && e.geometry).map(geomOf).filter(g => g.length > 2);
  const raw = els.filter(e => e.tags && e.tags.golf === 'hole' && e.geometry).map(e => {
    const t = e.tags, geom = geomOf(e);
    if (geom.length < 2) return null;
    // a hole is drawn tee → green; one drawn the other way round is turned so the green is at the end
    const nearG = p => greens.reduce((b, g) => Math.min(b, dist(centroid(g), p)), 1e9);
    if (greens.length && nearG(geom[0]) < 70 && nearG(geom[0]) < nearG(geom[geom.length - 1])) geom.reverse();
    const lenM = pathLen(geom), end = geom[geom.length - 1];
    let green = null, best = 70;
    for (const g of greens) { const d = dist(centroid(g), end); if (d < best) { best = d; green = g; } }
    const m = {};
    for (const k in t) {
      const mm = k.match(/^dist(?::(.+))?$/); if (!mm) continue;
      const v = parseFloat(t[k]); if (!(v > 0)) continue;
      // OSM says metres, but many courses are mapped in yards: trust whichever is closer to the drawn hole
      const isYd = /y/i.test(t[k]) || (!/\dm|\sm\b|metre|meter/i.test(t[k]) && lenM > 0 && Math.abs(v - lenM * YD) < Math.abs(v - lenM));
      m[(mm[1] || 'default').toLowerCase()] = isYd ? Math.round(v / YD * 10) / 10 : Math.round(v);
    }
    const par = parseInt(t.par || t['golf:par'], 10), hcp = parseInt(t.handicap || t.hcp, 10);
    return { n: /^\d+$/.test(String(t.ref || '').trim()) ? parseInt(t.ref, 10) : 0, par: par >= 3 && par <= 6 ? par : null, hcp: hcp >= 1 && hcp <= 36 ? hcp : null, m, lenM: Math.round(lenM), geom, green };
  }).filter(Boolean).sort((a, b) => a.n - b.n);
  // two holes with the same number (a neighbouring course in the search area): keep the one nearer this course
  const here = stub.lat != null && isFinite(stub.lat) ? [+stub.lat, +stub.lon] : null, away = h => here ? dist(here, centroid(h.geom)) : 0;
  const byN = new Map(), loose = [];
  for (const h of raw) { if (h.n >= 1 && h.n <= 36) { const o = byN.get(h.n); if (!o || away(h) < away(o)) byN.set(h.n, h); } else loose.push(h); }
  if (!byN.size) loose.forEach((h, i) => { if (i < 18) byN.set(i + 1, h); });
  // a stray hole numbered past 18 doesn't make a 19-hole course
  if ([...byN.keys()].filter(n => n > 18).length < 5) [...byN.keys()].forEach(n => { if (n > 18) byN.delete(n); });
  const maxN = byN.size ? Math.max(...byN.keys()) : 0;
  const count = maxN > 18 ? maxN : maxN > 9 || !maxN ? 18 : 9;
  const holes = []; let missing = 0;
  for (let n = 1; n <= count; n++) {
    const h = byN.get(n);
    if (!h || !h.par) missing++;
    holes.push(h ? Object.assign({}, h, { n, par: h.par || 4 }) : { n, par: 4, hcp: null, m: {}, lenM: 0, geom: null, green: null });
  }
  const tees = [...new Set(holes.flatMap(h => Object.keys(h.m)))];
  return { id: stub.id, name: (ce && ce.tags.name) || stub.name || 'Golf course', holes, tees, mapped: byN.size, missing, lat: stub.lat, lon: stub.lon, fetched: Date.now() };
}
const holeLen = (h, tee) => (h.m && (h.m[tee] || h.m.default || Object.values(h.m)[0])) || h.lenM || null;
/* ---------- scorecard from a photo ---------- */
// What Claude read off the card, checked: holes with sensible pars, lengths per tee (stored in metres), ratings that make sense.
function cleanCard(card) {
  if (!card || typeof card !== 'object' || !Array.isArray(card.holes)) return null;
  const yd = card.units !== 'metres', seen = new Set();
  const tees = (Array.isArray(card.tees) ? card.tees : []).slice(0, 8).map((t, i) => {
    let key = (String((t && t.name) || '').replace(/\s+/g, ' ').trim().slice(0, 20) || (i ? 'tee ' + (i + 1) : 'default')).toLowerCase();
    if (seen.has(key) || badId(key)) key = 'tee ' + (i + 1);
    seen.add(key);
    const cr = Number(t && t.rating), sl = Number(t && t.slope);
    return { key, rating: cr > 25 && cr < 90 && sl >= 55 && sl <= 155 ? { cr: Math.round(cr * 10) / 10, slope: Math.round(sl) } : null };
  });
  const holes = new Map();
  for (const h of card.holes.slice(0, 36)) {
    const n = Math.round(Number(h && h.n)), par = Math.round(Number(h && h.par)), hcp = Math.round(Number(h && h.hcp));
    if (!(n >= 1 && n <= 36) || holes.has(n) || !(par >= 3 && par <= 6)) continue;
    const m = {};
    (Array.isArray(h.lengths) ? h.lengths : []).forEach((v, i) => { v = Number(v); if (tees[i] && v >= 40 && v < 1000) m[tees[i].key] = yd ? Math.round(v / YD * 10) / 10 : Math.round(v); });
    holes.set(n, { par, hcp: hcp >= 1 && hcp <= 36 ? hcp : null, m });
  }
  return holes.size ? { name: String(card.name || '').replace(/\s+/g, ' ').trim().slice(0, 80), tees, holes } : null;
}
// A copy of the course with the card's numbers put in. Nothing is saved until Save scorecard.
// fixed: keep the number of holes (during a round, or when the map already has the holes).
function applyCard(c, k, fixed) {
  const d = JSON.parse(JSON.stringify(c));
  if (k.name && (d.manual || d.blank || d.unnamed || /^(My course|Unnamed golf course|Golf course \(no name)/.test(d.name || ''))) d.name = k.name;
  if (!fixed && (d.manual || d.blank || !d.mapped)) {
    const max = Math.max(...k.holes.keys()), count = max > 18 ? max : max > 9 ? 18 : 9;
    d.holes = Array.from({ length: count }, (_, i) => d.holes.find(h => h.n === i + 1) || { n: i + 1, par: 4, hcp: null, m: {}, lenM: 0 });
  }
  let filled = 0;
  d.holes.forEach(h => {
    const kh = k.holes.get(h.n); if (!kh) return;
    filled++; h.par = kh.par; if (kh.hcp) h.hcp = kh.hcp; h.m = Object.assign({}, h.m, kh.m);
  });
  d.tees = [...new Set([...k.tees.map(t => t.key), ...(d.tees || [])])].filter(t => d.holes.some(h => h.m && h.m[t]));
  d.rating = Object.assign({}, d.rating);
  k.tees.forEach(t => { if (t.rating) d.rating[t.key] = t.rating; });
  d.missing = 0; d.scanned = true;
  return { course: d, filled };
}
// Phone photos are huge: shrink to at most 2000 pixels on the long side, as a JPEG.
function shrinkPhoto(file, max = 2000) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      try {
        const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(im.naturalWidth * k)); cv.height = Math.max(1, Math.round(im.naturalHeight * k));
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        res(cv.toDataURL('image/jpeg', 0.85).split(',')[1]);
      } catch (e) { rej(new Error("the phone couldn't shrink that picture")); } finally { URL.revokeObjectURL(url); }
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error("that file isn't a picture this phone can open")); };
    im.src = url;
  });
}

/* ---------- weather at the course (Open-Meteo: free, no key, works from any site) ---------- */
// Fetched when a round starts and again every hour or so; kept on the round as r.wx (°F and mph, whatever the
// phone shows) so the roasts, the hole screen and the email can all use it.
const WX = { busy: false, tried: 0 };
const WX_CODES = { 0: 'clear skies', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle',
  56: 'freezing drizzle', 57: 'freezing drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow',
  77: 'snow', 80: 'rain showers', 81: 'rain showers', 82: 'violent rain showers', 85: 'snow showers', 86: 'snow showers', 95: 'thunderstorms', 96: 'thunderstorms with hail', 99: 'thunderstorms with hail' };
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = deg => COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
const WX_URL = 'https://api.open-meteo.com/v1/forecast';
function wxWhere(r) {
  const c = S.courses[r.courseId];
  if (c && isFinite(c.lat) && isFinite(c.lon) && (c.lat || c.lon)) return [+c.lat, +c.lon];
  return typeof lastFix !== 'undefined' && lastFix ? lastFix : null;
}
// The weather right now, or null (offline, server down, nonsense answer)
async function wxGet(lat, lon) {
  const u = WX_URL + '?latitude=' + lat.toFixed(3) + '&longitude=' + lon.toFixed(3)
    + '&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m'
    + '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto';
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 8000);
  try {
    const res = await fetch(u, { signal: ac.signal }); if (!res.ok) return null;
    const c = (await res.json() || {}).current; if (!c || typeof c !== 'object') return null;
    const n = (v, lo, hi) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? Math.round(v) : null;
    const o = { at: Date.now(), t: n(c.temperature_2m, -60, 140), feels: n(c.apparent_temperature, -80, 160), wind: n(c.wind_speed_10m, 0, 200), gust: n(c.wind_gusts_10m, 0, 250),
      dir: n(c.wind_direction_10m, 0, 360), code: n(c.weather_code, 0, 99), rain: typeof c.precipitation === 'number' && c.precipitation > 0 ? Math.round(c.precipitation * 100) / 100 : 0 };
    return o.t == null && o.wind == null ? null : o;
  } catch (e) { return null; } finally { clearTimeout(t); }
}
// Fetch (or refresh) the weather for the round in progress. force: at the start of a round.
async function wxStart(r, force) {
  if (!r || WX.busy || navigator.onLine === false) return;
  if (!force && ((r.wx && Date.now() - r.wx.at < 3600000) || Date.now() - WX.tried < 600000)) return;
  const at = wxWhere(r); if (!at) return;
  WX.busy = true; WX.tried = Date.now();
  try {
    const w = await wxGet(at[0], at[1]);
    const live = S.round && S.round.id === r.id ? S.round : null;
    if (!w || !live) return;
    live.wx = w; stamp(live); save('round'); wxRefresh();
  } finally { WX.busy = false; }
}
const wxMetric = () => S.settings.units === 'm';
const wxTemp = f => wxMetric() ? Math.round((f - 32) * 5 / 9) + '°C' : f + '°F';
const wxSpeed = m => wxMetric() ? Math.round(m * 1.609) + ' km/h' : m + ' mph';
// "54°F, wind 18 mph from the NW (gusts 26), light rain"
function wxText(w) {
  if (!w) return '';
  const out = [];
  if (w.t != null) out.push(wxTemp(w.t) + (w.feels != null && Math.abs(w.feels - w.t) >= 5 ? ` (feels like ${wxTemp(w.feels)})` : ''));
  if (w.wind != null) out.push(w.wind < 3 ? 'no wind' : `wind ${wxSpeed(w.wind)}${w.dir != null ? ' from the ' + compass(w.dir) : ''}${w.gust != null && w.gust >= w.wind + 5 ? `, gusting ${wxSpeed(w.gust).replace(/ .*/, '')}` : ''}`);
  if (w.code != null && WX_CODES[w.code]) out.push(WX_CODES[w.code]);
  return out.join(', ');
}
// Which way the wind blows on hole i, from the tee toward the green: null without a map or wind
function holeWind(r, i) {
  const w = r && r.wx, ch = courseHole(r, i);
  if (!w || w.dir == null || !(w.wind >= 5) || !ch || !ch.geom || ch.geom.length < 2) return null;
  const a = ch.geom[0], b = ch.green && ch.green.length ? centroid(ch.green) : ch.geom[ch.geom.length - 1];
  const head = Math.atan2((b[1] - a[1]) * Math.cos(a[0] * RAD), b[0] - a[0]) / RAD; // degrees from north, the way the hole plays
  const rel = (((w.dir - head) % 360) + 360) % 360; // where the wind comes from, seen from the tee
  return rel <= 35 || rel >= 325 ? 'into the wind' : rel >= 145 && rel <= 215 ? 'downwind'
    : rel < 75 ? 'into the wind, from the right' : rel <= 105 ? 'crosswind, right to left' : rel < 145 ? 'helping wind, from the right'
    : rel < 255 ? 'helping wind, from the left' : rel <= 285 ? 'crosswind, left to right' : 'into the wind, from the left';
}
// For the roast writers: plain numbers in American units, the way they'd say it
function wxFacts(w) {
  if (!w) return undefined;
  const o = {};
  if (w.t != null) o.temperature_f = w.t;
  if (w.feels != null && Math.abs(w.feels - w.t) >= 5) o.feels_like_f = w.feels;
  if (w.wind != null) o.wind_mph = w.wind;
  if (w.gust != null && w.gust >= (w.wind || 0) + 5) o.gusts_mph = w.gust;
  if (w.dir != null && w.wind >= 3) o.wind_from = compass(w.dir);
  if (w.code != null && WX_CODES[w.code]) o.conditions = WX_CODES[w.code];
  if (w.rain) o.rain_last_hour_inches = w.rain;
  return o;
}
// The line on the hole screen
function wxBar(r, i) {
  const w = r && r.wx; if (!w) return '<div id="wxbar" hidden></div>';
  const hw = holeWind(r, i);
  return `<div id="wxbar" class="mute small wxbar">${ic(w.wind != null && w.wind >= 3 ? 'wind' : 'sun')}${esc(wxText(w))}${hw ? ` · <b>${esc(hw)}</b> on this hole` : ''}</div>`;
}
function wxRefresh() { const el = document.getElementById('wxbar'); if (el && S.round && location.hash === '#hole') el.outerHTML = wxBar(S.round, S.round.cur); }
// The joke book's weather lines, for when the wind or the cold or the rain is worth a mention
function wxJokes(w, name) {
  if (!w) return [];
  const out = [], c = WX_CODES[w.code] || '';
  if (w.wind >= 15) out.push(`It was blowing ${w.wind} miles an hour out there, and ${name} will blame every fucking shot on it. The wind didn't three-putt, ${name}.`,
    `${w.wind} mile an hour wind today. ${name}'s ball spent more time in the air than his brain did on the course.`);
  if (/rain|drizzle|shower|thunder/.test(c)) out.push(`It rained, and ${name} still stank worse than the wet dog smell in the cart.`);
  if (w.t != null && w.t <= 45) out.push(`It was ${w.t} degrees, and ${name}'s putter was even colder.`);
  if (w.t != null && w.t >= 90) out.push(`${w.t} degrees out there. ${name} was sweating like a sinner in church, and played like one too.`);
  return out;
}

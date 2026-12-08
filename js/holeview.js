'use strict';
/* Hole overview: a full-screen drawing of the hole (fairway, bunkers, water, trees, tees, green) turned so you
   play up the screen, with your distance to the green, to every bunker and water hazard (to reach and to carry),
   to the end of the fairway, and to any spot you tap. The extra map details come from OpenStreetMap once per
   course and stay on the phone, so it keeps working with no signal on the course. */

/* ---------- the course's details from OpenStreetMap ---------- */
const FEAT_MAX_AGE = 60 * 86400000;   // fetched again after 60 days
const FEAT_KEEP = 4;                   // courses kept on the phone
const FEAT = { busy: dict(), err: dict(), errAt: dict(), mem: dict() };
// what each kind of map feature is drawn as
function featKind(t) {
  if (!t) return '';
  const g = t.golf;
  if (g === 'fairway') return 'fw';
  if (g === 'bunker') return 'bk';
  if (g === 'water_hazard' || g === 'lateral_water_hazard' || t.natural === 'water') return 'wt';
  if (g === 'tee') return 'te';
  if (g === 'green') return 'gr';
  if (g === 'cartpath') return 'cp';
  if (t.natural === 'wood' || t.landuse === 'forest') return 'wd';
  return '';
}
// the area around every hole of the course, with a margin
function courseBox(c) {
  const pts = c.holes.flatMap(h => (h.geom || []).concat(h.green || []));
  if (!pts.length) return null;
  let s = 90, w = 180, n = -90, e = -180;
  for (const p of pts) { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); }
  const pl = 0.0006, po = 0.0006 / Math.max(0.2, Math.cos(s * RAD));
  return [s - pl, w - po, n + pl, e + po].map(v => +v.toFixed(5));
}
const featQuery = b => { const B = b.join(','); return `[out:json][timeout:25];(way["golf"](${B});way["natural"~"^(water|wood)$"](${B});way["landuse"="forest"](${B}););out tags geom;`; };
// fewer points where they add nothing: a bunker drawn with 80 points looks the same with 15
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  // an outline that closes on itself (most of them): split it at the point farthest from the start, simplify each half
  const [f, l] = [pts[0], pts[pts.length - 1]];
  if (f[0] === l[0] && f[1] === l[1]) {
    let m = 1, best = -1; pts.forEach((p, i) => { const d = dist(f, p); if (d > best) { best = d; m = i; } });
    return simplify(pts.slice(0, m + 1), tol).concat(simplify(pts.slice(m), tol).slice(1));
  }
  const k = Math.cos(pts[0][0] * RAD), xy = p => [p[1] * k * 111320, p[0] * 110540];
  const P = pts.map(xy), keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let best = 0, at = -1;
    const [ax, ay] = P[a], [bx, by] = P[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((P[i][0] - ax) * dy - (P[i][1] - ay) * dx) / L; if (d > best) { best = d; at = i; } }
    if (best > tol && at > 0) { keep[at] = 1; st.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// Overpass's answer → [{k, g}] with rounded, simplified points
function parseFeats(j) {
  const out = [];
  for (const e of (j && Array.isArray(j.elements) ? j.elements : [])) {
    const k = featKind(e.tags); if (!k || !Array.isArray(e.geometry)) continue;
    let g = e.geometry.filter(p => p && isFinite(p.lat) && isFinite(p.lon)).map(p => [+p.lat.toFixed(6), +p.lon.toFixed(6)]);
    if (g.length < 2) continue;
    g = simplify(g, k === 'bk' || k === 'gr' || k === 'te' ? 0.4 : 1.2);
    out.push({ k, g });
  }
  return out;
}
const featStore = () => { const all = store.get('feats', {}); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; };
function featsOf(cid) {
  if (FEAT.mem[cid]) return FEAT.mem[cid];
  const x = featStore()[cid];
  return x && Array.isArray(x.f) ? (FEAT.mem[cid] = x) : null;
}
// Get the course's details (once, then from the phone). Quiet: a failure only means a plainer drawing.
async function featLoad(c, force) {
  if (!c || FEAT.busy[c.id] || navigator.onLine === false) return featsOf(c && c.id);
  const have = featsOf(c.id);
  if (have && !force && Date.now() - have.at < FEAT_MAX_AGE) return have;
  if (!force && FEAT.err[c.id] && Date.now() - FEAT.errAt[c.id] < 120000) return have; // the servers just failed: not again straight away
  const box = courseBox(c); if (!box) return have;
  FEAT.busy[c.id] = true; delete FEAT.err[c.id]; hvRefresh();
  try {
    const f = parseFeats(await overpass(featQuery(box), null, 45000)), rec = { at: Date.now(), f };
    FEAT.mem[c.id] = rec;
    const all = featStore(); all[c.id] = rec;
    Object.keys(all).sort((a, b) => (all[b].at || 0) - (all[a].at || 0)).slice(FEAT_KEEP).forEach(k => delete all[k]);
    store.set('feats', all); // a full phone just keeps it for this visit
    return rec;
  } catch (e) { FEAT.err[c.id] = e.message || 'the map servers are busy'; FEAT.errAt[c.id] = Date.now(); return have; }
  finally { delete FEAT.busy[c.id]; hvRefresh(); }
}

/* ---------- one hole, in metres, played up the screen ---------- */
// Everything for hole i: a frame (tee at 0,0, green straight up), the hole line, the green, the features nearby
function hvHole(r, i) {
  const H = hvFrame(courseHole(r, i));
  return H && Object.assign(H, { n: r.holes[i].n, par: r.holes[i].par, len: r.holes[i].len });
}
// the same frame for any hole of the map (the small map on the hole screen uses it too)
function hvFrame(ch) {
  if (!ch || !ch.geom || ch.geom.length < 2) return null;
  const o = ch.geom[0], k = Math.cos(o[0] * RAD);
  const xy = p => [(p[1] - o[1]) * k * 111320, (p[0] - o[0]) * 110540];
  const gc0 = ch.green ? centroid(ch.green) : ch.geom[ch.geom.length - 1];
  const e = xy(gc0), a = Math.atan2(e[0], e[1]), cs = Math.cos(a), sn = Math.sin(a);
  const T = p => { const [x, y] = xy(p); return [x * cs - y * sn, -(x * sn + y * cs)]; }; // screen: y grows downwards
  const line = ch.geom.map(T), green = ch.green ? ch.green.map(T) : null, gc = T(gc0);
  // where a point is along the hole (s, metres from the tee) and how far off the line (d, + is right)
  const along = P => {
    let best = null, run = 0;
    for (let j = 1; j < line.length; j++) {
      const A = line[j - 1], B = line[j], dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy, L = Math.sqrt(L2) || 1;
      const t = L2 ? Math.max(0, Math.min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / L2)) : 0;
      const qx = A[0] + t * dx, qy = A[1] + t * dy, d = Math.hypot(P[0] - qx, P[1] - qy);
      if (!best || d < Math.abs(best.d)) best = { s: run + t * L, d: d * Math.sign((P[0] - A[0]) * dy - (P[1] - A[1]) * dx || 1) * -1 };
      run += L;
    }
    return best;
  };
  const len = line.reduce((t, p, j) => j ? t + Math.hypot(p[0] - line[j - 1][0], p[1] - line[j - 1][1]) : 0, 0);
  return { ch, n: ch.n, T, line, green, gc, along, holeLen: len };
}
// Map features near the hole, in its frame
function hvFeats(H, feats, side = 160) {
  if (!feats) return [];
  const xs = H.line.map(p => p[0]), ys = H.line.map(p => p[1]);
  const box = [Math.min(...xs) - side, Math.min(...ys) - 120, Math.max(...xs) + side, Math.max(...ys) + 120];
  const out = [];
  for (const f of feats) {
    // quick test on the raw points first: most of a course is nowhere near this hole
    const P = f.g.map(H.T);
    if (!P.some(p => p[0] > box[0] && p[0] < box[2] && p[1] > box[1] && p[1] < box[3])) continue;
    out.push({ k: f.k, P });
  }
  return out;
}
// Bunkers and water that come into play on this hole, with where they are
function hvHazards(H, fs) {
  const out = [];
  for (const f of fs) {
    if (f.k !== 'bk' && f.k !== 'wt') continue;
    let near = 1e9, at = null;
    for (const p of f.P) { const a = H.along(p); if (Math.abs(a.d) < Math.abs(near)) { near = a.d; at = a; } }
    if (Math.abs(near) > 45 || !at || at.s < 20 || at.s > H.holeLen + 25) continue;
    const c = centroid(f.P), toG = Math.hypot(c[0] - H.gc[0], c[1] - H.gc[1]);
    const side = toG < 35 ? 'by the green' : Math.abs(near) < 6 ? 'in the middle' : near > 0 ? 'right' : 'left';
    out.push({ k: f.k, P: f.P, s: at.s, side, c });
  }
  return out.sort((a, b) => a.s - b.s);
}
// This hole's fairway: where it starts and ends along the hole
function hvFairway(H, fs) {
  let lo = null, hi = null;
  for (const f of fs) {
    if (f.k !== 'fw') continue;
    const A = f.P.map(p => Object.assign(H.along(p), { p }));
    if (!A.some(a => Math.abs(a.d) < 25)) continue; // another hole's fairway
    for (const a of A) { if (Math.abs(a.d) > 45) continue; if (!lo || a.s < lo.s) lo = a; if (!hi || a.s > hi.s) hi = a; }
  }
  return lo && hi && hi.s - lo.s > 30 ? { start: lo, end: hi } : null;
}
// Points on the hole line at round distances from the middle of the green (the yardage markers)
function hvMarks(H) {
  const step = unit() === 'm' ? 50 : 50 / YD, out = [];
  for (let d = 2 * step; d < H.holeLen - 30; d += step) {
    for (let j = H.line.length - 1; j > 0; j--) {
      const A = H.line[j - 1], B = H.line[j], dA = Math.hypot(A[0] - H.gc[0], A[1] - H.gc[1]), dB = Math.hypot(B[0] - H.gc[0], B[1] - H.gc[1]);
      if ((dA - d) * (dB - d) > 0) continue;
      const t = (d - dB) / ((dA - dB) || 1), p = [B[0] + (A[0] - B[0]) * t, B[1] + (A[1] - B[1]) * t];
      out.push({ p, label: Math.round(unit() === 'm' ? d : d * YD) }); break;
    }
  }
  return out;
}

/* ---------- the screen ---------- */
// fills for the drawings (sizes in metres)
const HV_DEFS = `<defs><pattern id="hv-stripe" patternUnits="userSpaceOnUse" width="16" height="16" patternTransform="rotate(0)"><rect width="16" height="8" fill="#82c45f"/><rect y="8" width="16" height="8" fill="#76b955"/></pattern>
<pattern id="hv-trees" patternUnits="userSpaceOnUse" width="9" height="9"><rect width="9" height="9" fill="#2c5a2a"/><circle cx="3" cy="3" r="2.6" fill="#356b31"/><circle cx="7.5" cy="7" r="2.2" fill="#244d23"/></pattern>
<pattern id="hv-sand" patternUnits="userSpaceOnUse" width="3" height="3"><rect width="3" height="3" fill="#efe0b2"/><circle cx="1" cy="1" r="0.35" fill="#d9c58f"/></pattern>
<pattern id="hm-mow" patternUnits="userSpaceOnUse" width="44" height="44"><rect width="44" height="22" fill="#518a3e"/><rect y="22" width="44" height="22" fill="#4b8139"/></pattern>
<radialGradient id="hv-green"><stop offset="0" stop-color="#b6ec8f"/><stop offset="1" stop-color="#8fd468"/></radialGradient>
<linearGradient id="hv-water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4ba3e3"/><stop offset="1" stop-color="#2d7fc0"/></linearGradient></defs>`;
const HV = { i: 0, tap: null, fix: null, drawn: 0, timer: null };
const hvR = v => v.toFixed(1);
const hvPts = P => P.map(p => hvR(p[0]) + ',' + hvR(p[1])).join(' ');
const hvD = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
// you, if you're on or near this hole; otherwise the tee
const hvFrom = H => hvFromFix(H, HV.fix);
function hvFromFix(H, f) {
  if (f) { const P = H.T(f), a = H.along(P); if (Math.abs(a.d) < 120 && a.s > -60 && a.s < H.holeLen + 40) return { P, you: true, a }; }
  return { P: H.line[0], you: false, a: { s: 0, d: 0 } };
}
function hvSVG(H, fs, from) {
  const xs = H.line.map(p => p[0]).concat(H.green ? H.green.map(p => p[0]) : []), ys = H.line.map(p => p[1]).concat(H.green ? H.green.map(p => p[1]) : []);
  if (from.you) { xs.push(from.P[0]); ys.push(from.P[1]); }
  const pad = 34, y0 = Math.min(...ys) - pad - 18, y1 = Math.max(...ys) + pad, Hh = y1 - y0;
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, Ww = Math.max(Math.max(...xs) - Math.min(...xs) + 2 * pad + 40, Hh * 0.56), x0 = cx - Ww / 2;
  const u = Hh / 100; // one "unit" for strokes and text: about 1% of the drawing's height
  const order = { wd: 0, wt: 1, cp: 2, fw: 3, te: 4, bk: 5, gr: 6 };
  const shapes = fs.slice().sort((a, b) => order[a.k] - order[b.k]).map(f => f.k === 'cp'
    ? `<polyline points="${hvPts(f.P)}" class="hv-cp" style="stroke-width:${hvR(1.2 * u / 2)}"/>`
    : `<polygon points="${hvPts(f.P)}" class="hv-${f.k}" style="stroke-width:${hvR(u * 0.25)}"/>`).join('');
  const green = H.green ? `<polygon points="${hvPts(H.green)}" class="hv-gr" style="stroke-width:${hvR(u * 0.5)}"/>` : `<circle cx="${hvR(H.gc[0])}" cy="${hvR(H.gc[1])}" r="${hvR(4 * u)}" class="hv-gr"/>`;
  const label = (p, text, cls = '') => { const w = (String(text).length * 0.62 + 1.4) * 2.6 * u; return `<g class="hv-lab ${cls}" transform="translate(${hvR(p[0])},${hvR(p[1])})"><rect x="${hvR(-w / 2)}" y="${hvR(-1.9 * u)}" width="${hvR(w)}" height="${hvR(3.8 * u)}" rx="${hvR(1.9 * u)}"/><text y="${hvR(1.05 * u)}" style="font-size:${hvR(2.6 * u)}px">${esc(text)}</text></g>`; };
  const marks = hvMarks(H).map(m => `<circle cx="${hvR(m.p[0])}" cy="${hvR(m.p[1])}" r="${hvR(0.9 * u)}" class="hv-mk"/><text x="${hvR(m.p[0] + 2 * u)}" y="${hvR(m.p[1] + 0.9 * u)}" class="hv-mkt" style="font-size:${hvR(2.3 * u)}px">${m.label}</text>`).join('');
  const flag = `<line x1="${hvR(H.gc[0])}" y1="${hvR(H.gc[1])}" x2="${hvR(H.gc[0])}" y2="${hvR(H.gc[1] - 7 * u)}" class="hv-pole" style="stroke-width:${hvR(0.45 * u)}"/><path d="M${hvR(H.gc[0])} ${hvR(H.gc[1] - 7 * u)}l${hvR(4.5 * u)} ${hvR(1.3 * u)}l${hvR(-4.5 * u)} ${hvR(1.3 * u)}z" class="hv-flag"/>`;
  const shot = (a, b, cls) => `<line x1="${hvR(a[0])}" y1="${hvR(a[1])}" x2="${hvR(b[0])}" y2="${hvR(b[1])}" class="hv-shot ${cls}" style="stroke-width:${hvR(0.5 * u)};stroke-dasharray:${hvR(1.6 * u)} ${hvR(1.2 * u)}"/>`;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let over = '';
  const me = from.P;
  if (HV.tap) {
    const t = HV.tap;
    over += shot(me, t, 'tap') + shot(t, H.gc, 'tap') + `<circle cx="${hvR(t[0])}" cy="${hvR(t[1])}" r="${hvR(1.6 * u)}" class="hv-tgt" style="stroke-width:${hvR(0.5 * u)}"/>`
      + label(mid(me, t), conv(hvD(me, t)), 'tap') + label(mid(t, H.gc), conv(hvD(t, H.gc)), 'tap');
  } else over += shot(me, H.gc, '') + label(mid(me, H.gc), conv(hvD(me, H.gc)));
  over += from.you ? `<circle cx="${hvR(me[0])}" cy="${hvR(me[1])}" r="${hvR(3.2 * u)}" class="hv-ring"/><circle cx="${hvR(me[0])}" cy="${hvR(me[1])}" r="${hvR(1.5 * u)}" class="hv-me" style="stroke-width:${hvR(0.5 * u)}"/>` : '';
  return `<svg id="hvsvg" viewBox="${hvR(x0)} ${hvR(y0)} ${hvR(Ww)} ${hvR(Hh)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Drawing of hole ${H.n}: tap to measure to any spot">
${HV_DEFS}
<rect x="${hvR(x0)}" y="${hvR(y0)}" width="${hvR(Ww)}" height="${hvR(Hh)}" class="hv-rough"/>
${shapes}${green}
<polyline points="${hvPts(H.line)}" class="hv-line" style="stroke-width:${hvR(0.35 * u)};stroke-dasharray:${hvR(1.2 * u)} ${hvR(1.2 * u)}"/>
<rect x="${hvR(H.line[0][0] - 2.2 * u)}" y="${hvR(H.line[0][1] - 1.4 * u)}" width="${hvR(4.4 * u)}" height="${hvR(2.8 * u)}" rx="${hvR(0.6 * u)}" class="hv-teebox"/>
${marks}${flag}${over}</svg>`;
}
// each hazard still ahead of you: to reach it and to carry it (metres). The bunkers round the green are one entry.
function hvAhead(H, fs, from) {
  const me = from.P, out = [];
  const span = z => { const ds = z.P.map(p => hvD(me, p)), reach = Math.min(...ds); return [reach, Math.max(reach, ...z.P.filter(p => Math.abs(H.along(p).d) < 45).map(p => hvD(me, p)))]; };
  const ahead = hvHazards(H, fs).filter(z => z.s >= from.a.s - 5), byGreen = ahead.filter(z => z.k === 'bk' && z.side === 'by the green');
  for (const z of ahead) {
    if (byGreen.includes(z)) continue;
    const [a, b] = span(z);
    out.push({ k: z.k, name: `${z.k === 'wt' ? 'Water' : 'Bunker'}, ${z.side}`, side: z.side, a, b });
  }
  if (byGreen.length) {
    const sp = byGreen.map(span), a = Math.min(...sp.map(x => x[0])), b = Math.max(...sp.map(x => x[1]));
    out.push({ k: 'bk', name: `${byGreen.length > 1 ? byGreen.length + ' bunkers' : 'Bunker'} by the green`, side: 'by the green', green: true, n: byGreen.length, a, b });
  }
  return out.sort((x, y) => x.a - y.a);
}
// the distances under the drawing
function hvList(H, fs, from) {
  const me = from.P, row = (name, val, sub = '') => `<li><span>${name}${sub ? `<small>${sub}</small>` : ''}</span><b>${val}</b></li>`;
  let grn;
  if (H.green) { const ds = H.green.map(p => hvD(me, p)); grn = [Math.min(...ds), hvD(me, H.gc), Math.max(...ds)]; }
  const big = `<div class="hv-big"><div><small>Front</small><b>${grn ? conv(grn[0]) : '–'}</b></div><div class="mid"><small>Middle</small><b>${conv(hvD(me, H.gc))}</b></div><div><small>Back</small><b>${grn ? conv(grn[2]) : '–'}</b></div></div>`;
  const items = [];
  const fw = hvFairway(H, fs);
  if (fw) {
    if (fw.start.s > from.a.s + 5) { const d = hvD(me, fw.start.p); items.push({ d, h: row('Fairway starts', conv(d), 'to carry the rough') }); }
    if (fw.end.s > from.a.s + 5) { const d = hvD(me, fw.end.p); items.push({ d, h: row('End of the fairway', conv(d), fw.end.s > H.holeLen - 40 ? 'runs up to the green' : 'it runs out here') }); }
  }
  for (const z of hvAhead(H, fs, from)) items.push({ d: z.a, h: row(`<i class="sw ${z.k}"></i>${z.name}`, `${conv(z.a)}<span>–${conv(z.b)}</span>`, z.green ? 'nearest edge – farthest edge' : 'to reach – to carry') });
  items.sort((a, b) => a.d - b.d);
  const c = H.ch && S.round && S.courses[S.round.courseId], loading = c && FEAT.busy[c.id], err = c && FEAT.err[c.id], have = c && featsOf(c.id);
  const note = loading ? '<p class="mute small"><span class="spin"></span>Loading the bunkers, water and fairways for this course…</p>'
    : !have && err ? `<p class="mute small">Couldn't load the bunkers, water and fairways: OpenStreetMap's map servers aren't answering right now. Distances to the green still work. <button class="linkish" data-a="hvretry">Try again</button></p>`
      : have && !fs.some(f => f.k !== 'cp') ? '<p class="mute small">OpenStreetMap has no bunkers, water or fairways drawn for this hole yet, so only the green is shown.</p>' : '';
  return `<p class="hv-from">${from.you ? ic('pin') + 'From you' : ic('flag') + 'From the tee'}${from.you ? '' : ' <span class="mute small">(you\'re not on this hole; your distances show when you are)</span>'}</p>
${big}${HV.tap ? `<p class="hv-tapinfo">${ic('target')}To the spot you tapped: <b>${conv(hvD(me, HV.tap))}</b>, then <b>${conv(hvD(HV.tap, H.gc))}</b> to the middle of the green <button class="linkish" data-a="hvclear">Clear</button></p>` : '<p class="mute small hv-tip">Tap anywhere on the drawing to measure to that spot.</p>'}
${items.length ? `<ul class="hv-list">${items.map(x => x.h).join('')}</ul>` : ''}${note}<p class="mute small">All distances in ${unit() === 'm' ? 'metres' : 'yards'}, straight line. Map: © OpenStreetMap contributors.</p>`;
}
function hvDraw() {
  const r = S.round, el = document.getElementById('hvbody'); if (!r || !el) return;
  const H = hvHole(r, HV.i); if (!H) return;
  const c = S.courses[r.courseId], rec = featsOf(c.id), fs = hvFeats(H, rec && rec.f), from = hvFrom(H);
  document.getElementById('hvmap').innerHTML = hvSVG(H, fs, from);
  el.innerHTML = hvList(H, fs, from);
  HV.drawn = Date.now();
}
function hvRefresh() { if (location.hash === '#hview') hvDraw(); else if (location.hash === '#hole') hmRefresh(); }
function hviewView() {
  const r = S.round; if (!r) return redirect('home');
  if (!(HV.i >= 0 && HV.i < r.holes.length) || HV.round !== r.id) { HV.i = r.cur; HV.round = r.id; }
  const H = hvHole(r, HV.i);
  if (!H) { toast('There\'s no map of this hole, so no overview.'); return redirect('hole'); }
  const nav = (d, lab) => { const j = HV.i + d, ok = j >= 0 && j < r.holes.length && hvHole(r, j); return `<button class="btn" data-a="hvgo" data-d="${d}" ${ok ? '' : 'disabled'}>${lab}</button>`; };
  app.innerHTML = `<div class="hview"><div class="hv-head"><button class="btn" data-a="hvback">‹ Scoring</button><div class="hv-title"><b>Hole ${H.n}</b><span>Par ${H.par}${H.len ? ' · ' + conv(H.len) + ' ' + unit() : ''}</span></div>${nav(-1, '‹')}${nav(1, '›')}</div>
<div class="hv-map" id="hvmap"></div><div class="hv-body" id="hvbody"></div></div>`;
  HV.tap = null; HV.fix = lastFix; hvDraw();
  keepAwake(true); stopWatch();
  startWatch(fix => { if (!fix) return; HV.fix = fix; if (Date.now() - HV.drawn > 1500) hvDraw(); else { clearTimeout(HV.timer); HV.timer = setTimeout(hvDraw, 1500); } });
  const c = S.courses[r.courseId]; if (c) featLoad(c);
}
/* ---------- the small map on the hole screen ---------- */
// The same course details as the overview, drawn small: fairways, bunkers, water, trees, tees and greens, the
// 100/150/200 marks, and you. Without the details (not loaded yet, or not on the map) it's the plain hole line.
const HM = { key: '', fs: [] };
function hmFeats(H) {
  const c = S.round && S.courses[S.round.courseId], rec = c && featsOf(c.id);
  const key = [c && c.id, H.ch.n, H.line[0].join(), H.line.length, rec ? rec.at : 0].join('|');
  if (HM.key !== key) { HM.key = key; HM.fs = hvFeats(H, rec && rec.f, 420); }
  return HM.fs;
}
function holeSVG(ch, me) {
  const H = hvFrame(ch); if (!H) return '<svg></svg>';
  const fs = hmFeats(H), from = hvFromFix(H, me), you = from.you;
  const pts = H.line.concat(H.green || [H.gc]); if (you) pts.push(from.P);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), pad = 30;
  const y0 = Math.min(...ys) - pad - 14, Hh = Math.max(...ys) + pad - y0, cx = (Math.min(...xs) + Math.max(...xs)) / 2, Ww = Math.max(Math.max(...xs) - Math.min(...xs) + 2 * pad, Hh * 0.6);
  const px = Hh / 260; // about one pixel on the phone
  const vx = cx - Ww / 2 + 36 * px; // the hole sits a little left of centre, clear of the distance box
  const order = { wd: 0, wt: 1, cp: 2, fw: 3, te: 4, bk: 5, gr: 6 };
  const shapes = fs.slice().sort((a, b) => order[a.k] - order[b.k]).map(f => f.k === 'cp'
    ? `<polyline points="${hvPts(f.P)}" class="hv-cp" style="stroke-width:${hvR(1.5 * px)}"/>`
    : `<polygon points="${hvPts(f.P)}" class="hv-${f.k}" style="stroke-width:${hvR(0.6 * px)}"/>`).join('');
  const plain = !fs.some(f => f.k === 'fw') ? `<polyline points="${hvPts(H.line)}" class="fw"/>` : '';
  const green = H.green ? `<polygon points="${hvPts(H.green)}" class="hv-gr" style="stroke-width:${hvR(1.2 * px)}"/>` : `<circle cx="${hvR(H.gc[0])}" cy="${hvR(H.gc[1])}" r="15" class="hv-gr"/>`;
  const marks = hvMarks(H).filter(m => m.label <= 250 && (!you || H.along(m.p).s > from.a.s + 10)).map(m => `<circle cx="${hvR(m.p[0])}" cy="${hvR(m.p[1])}" r="${hvR(2.6 * px)}" class="hv-mk"/><text x="${hvR(m.p[0] + 5 * px)}" y="${hvR(m.p[1] + 3.8 * px)}" class="hv-mkt" style="font-size:${hvR(11 * px)}px">${m.label}</text>`).join('');
  const g = H.gc, t = H.line[0], P = from.P;
  return `<svg viewBox="${hvR(vx)} ${hvR(y0)} ${hvR(Ww)} ${hvR(Hh)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Map of hole ${esc(ch.n)}${fs.some(f => f.k === 'bk' || f.k === 'wt') ? ' with its bunkers and water' : ''}">${HV_DEFS}
<rect x="${hvR(cx - 5000)}" y="${hvR(y0 - 5000)}" width="10000" height="10000" class="hm-rough"/>
${plain}${shapes}${green}
<polyline points="${hvPts(H.line)}" class="hv-line" style="stroke-width:${hvR(1.2 * px)};stroke-dasharray:${hvR(4 * px)} ${hvR(4 * px)}"/>
<rect x="${hvR(t[0] - 7 * px)}" y="${hvR(t[1] - 4.5 * px)}" width="${hvR(14 * px)}" height="${hvR(9 * px)}" rx="${hvR(2 * px)}" class="hv-teebox"/>
${marks}${you ? `<line x1="${hvR(P[0])}" y1="${hvR(P[1])}" x2="${hvR(g[0])}" y2="${hvR(g[1])}" class="hv-shot" style="stroke-width:${hvR(1.8 * px)};stroke-dasharray:${hvR(5 * px)} ${hvR(4 * px)}"/>` : ''}
<line x1="${hvR(g[0])}" y1="${hvR(g[1])}" x2="${hvR(g[0])}" y2="${hvR(g[1] - 24 * px)}" class="hv-pole" style="stroke-width:${hvR(1.8 * px)}"/><path d="M${hvR(g[0])} ${hvR(g[1] - 24 * px)}l${hvR(15 * px)} ${hvR(4.5 * px)}l${hvR(-15 * px)} ${hvR(4.5 * px)}z" class="hv-flag"/>
${you ? `<circle cx="${hvR(P[0])}" cy="${hvR(P[1])}" r="${hvR(14 * px)}" class="ring" style="stroke-width:${hvR(2 * px)}"/><circle cx="${hvR(P[0])}" cy="${hvR(P[1])}" r="${hvR(7 * px)}" class="me" style="stroke-width:${hvR(3 * px)}"/>` : ''}
</svg>`;
}
// One line under the small map: the next bunkers and water, to reach and to carry, from you (or from the tee)
function hmAhead(ch, me) {
  const H = hvFrame(ch); if (!H) return '';
  const fs = hmFeats(H); if (!fs.some(f => f.k !== 'cp')) return '';
  // from the tee, what's carried in the first 80 m doesn't matter; from you, everything still ahead does
  const from = hvFromFix(H, me), list = hvAhead(H, fs, from).filter(z => z.b > 3 && (from.you || z.b > 80));
  const short = z => z.green ? (z.n > 1 ? `${z.n} bunkers by green` : 'Bunker by green') : `${z.k === 'wt' ? 'Water' : 'Bunker'} ${{ left: 'L', right: 'R', 'in the middle': 'mid' }[z.side] || z.side}`;
  const head = `<span class="ah">${from.you ? 'Ahead' : 'Off the tee'}</span>`;
  if (!list.length) return `${head}<span class="az clear">${ic('check')}No bunkers or water in play</span>`;
  const say = z => `${z.name}: ${conv(z.a)} to reach, ${conv(z.b)} to carry`;
  return head + list.slice(0, 2).map(z => `<span class="az" title="${esc(say(z))}"><i class="sw ${z.k}" aria-hidden="true"></i><span class="sr">${esc(say(z))}</span><span aria-hidden="true">${short(z)} <b>${conv(z.a)}${Math.round(conv(z.b)) > Math.round(conv(z.a)) ? '–' + conv(z.b) : ''}</b></span></span>`).join('')
    + (list.length > 2 ? `<button class="az more" data-a="hview">+${list.length - 2} more ${ic('chev', 'chev')}</button>` : '');
}
function hmRefresh() {
  const m = document.getElementById('map'), r = S.round; if (!m || !r) return;
  const ch = courseHole(r, r.cur), svg = m.querySelector(':scope > svg'); if (!ch) return;
  if (svg) svg.outerHTML = holeSVG(ch, lastFix);
  const a = document.getElementById('ahead'); if (a) a.innerHTML = hmAhead(ch, lastFix);
}
// a tap on the small map opens the overview
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#map > svg') && S.round) hvActs.hview(); });
// a tap on the drawing: where is that on the ground?
document.addEventListener('click', e => {
  const svg = e.target.closest && e.target.closest('#hvsvg'); if (!svg || !S.round) return;
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const m = svg.getScreenCTM(); if (!m) return;
  const p = pt.matrixTransform(m.inverse()); HV.tap = [p.x, p.y]; hvDraw();
});
const hvActs = {
  hview: () => { if (S.round) { HV.i = S.round.cur; HV.round = S.round.id; } go('hview'); },
  hvback: () => go('hole'),
  hvgo: b => { HV.i += +b.dataset.d; HV.tap = null; hviewView(); },
  hvclear: () => { HV.tap = null; hvDraw(); },
  hvretry: () => { const c = S.round && S.courses[S.round.courseId]; if (c) featLoad(c, true); },
};

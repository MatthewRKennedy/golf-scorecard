// Hole overview: the drawing of the whole hole with bunkers, water and fairways from OpenStreetMap, and the distances.
// Runs on REAL recorded answers for Merion East (tests/fixtures/overpass-course-merion.json and overpass-features-merion.json).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const BASE = 'http://localhost:8765/', OUT = path.join(__dirname, 'out');
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 400))); if (!c) fails++; };
const F = n => require('./fixtures/' + n);
const course = F('overpass-course-merion.json'), feats = F('overpass-features-merion.json'), errpage = F('overpass-error-page.json');
const MERION = { id: 'way/225722010', name: 'Merion Golf Club East', lat: 40.0003, lon: -75.3114 };
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const br = await chromium.launch();
  const mk = async (o = {}) => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block',
      geolocation: o.geo || { latitude: 39.9, longitude: -75.2 }, permissions: ['geolocation'] });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    const seen = { feats: 0 }; let down = !!o.down;
    await ctx.route('**/api/interpreter', r => {
      const q = decodeURIComponent(r.request().postData() || '');
      if (/map_to_area/.test(q)) return r.fulfill({ status: course.status, contentType: course.contentType, body: course.body });
      if (/way\["golf"\]\(/.test(q)) { seen.feats++; const f = down ? errpage : feats; return r.fulfill({ status: f.status, contentType: f.contentType, body: f.body }); }
      r.fulfill({ contentType: 'application/json', body: '{"elements":[]}' });
    });
    await ctx.route('**/nominatim.openstreetmap.org/**', r => r.fulfill({ contentType: 'application/json', body: '[]' }));
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await pg.goto(BASE); await pg.waitForSelector('#app > *');
    return { pg, ctx, errs, seen, setDown: v => { down = v; } };
  };
  // a point part of the way along a hole's tee→green line (and a few metres to one side)
  const onHole = (pg, i, frac, side = 0) => pg.evaluate(([i, frac, side]) => {
    const h = courseHole(S.round, i), g = h.geom, pts = [], k = Math.cos(g[0][0] * RAD);
    let tot = 0; for (let j = 1; j < g.length; j++) tot += dist(g[j - 1], g[j]);
    let want = tot * frac, at = g[0], dir = [0, 1];
    for (let j = 1; j < g.length; j++) { const L = dist(g[j - 1], g[j]); if (want <= L) { const t = want / L; at = [g[j - 1][0] + (g[j][0] - g[j - 1][0]) * t, g[j - 1][1] + (g[j][1] - g[j - 1][1]) * t]; dir = [(g[j][0] - g[j - 1][0]) * 110540, (g[j][1] - g[j - 1][1]) * k * 111320]; break; } want -= L; }
    const n = Math.hypot(dir[0], dir[1]) || 1; // a step to the right of the line
    const lat = at[0] - side * dir[1] / n / 110540, lon = at[1] + side * dir[0] / n / (k * 111320);
    return { latitude: lat, longitude: lon };
  }, [i, frac, side]);
  const start = async t => {
    await t.pg.evaluate(s => pickCourse(s), MERION); await t.pg.waitForSelector('text=Start round', { timeout: 60000 });
    await t.pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await t.pg.click('[data-a="begin"]'); await t.pg.waitForSelector('.hh');
  };
  const nums = s => (s.match(/\d+/g) || []).map(Number);

  // 1. a round at Merion East: the details load in the background when the round starts, then the overview from the fairway
  { const t = await mk(); await start(t);
    await t.pg.waitForFunction(() => featsOf('way/225722010'), null, { timeout: 30000 });
    const rec = await t.pg.evaluate(() => { const r = featsOf('way/225722010'); const n = {}; r.f.forEach(f => { n[f.k] = (n[f.k] || 0) + 1; }); return { n, pts: r.f.reduce((s, f) => s + f.g.length, 0), bytes: localStorage.getItem('gs.feats').length }; });
    const raw = JSON.parse(feats.body).elements.length;
    ok(`starting the round loads the course's bunkers, water and fairways in the background (real answer recorded ${feats.recorded}, ${raw} shapes)`, t.seen.feats === 1 && rec.n.bk > 100 && rec.n.fw >= 15 && rec.n.wt >= 1, JSON.stringify(rec));
    ok(`...kept small on the phone (${rec.pts} points, ${Math.round(rec.bytes / 1024)} KB)`, rec.bytes < 200000, rec.bytes);
    const btn = await t.pg.$('[data-a="hview"]');
    ok('the hole screen has a "Hole overview" button on the map', !!btn && /Hole overview/.test(await btn.innerText()));
    // stand in the fairway about 40% of the way up hole 1
    const me = await onHole(t.pg, 0, 0.4); await t.ctx.setGeolocation(me);
    await btn.click(); await t.pg.waitForSelector('#hvsvg');
    await t.pg.waitForFunction(() => /From you/.test(document.querySelector('#hvbody').innerText), null, { timeout: 10000 }).catch(() => {});
    const v = await t.pg.evaluate(() => ({ hash: location.hash, title: document.querySelector('.hv-title').innerText, body: document.querySelector('#hvbody').innerText,
      k: ['fw', 'bk', 'wt', 'gr', 'wd', 'te'].map(k => document.querySelectorAll('#hvsvg .hv-' + k).length), me: !!document.querySelector('#hvsvg .hv-me'), marks: document.querySelectorAll('#hvsvg .hv-mkt').length }));
    ok('the overview opens: hole 1, par and length', v.hash === '#hview' && /Hole 1/.test(v.title) && /Par 4/.test(v.title), JSON.stringify(v));
    ok('...draws the fairway, bunkers, green, tees and the yardage markers', v.k[0] >= 1 && v.k[1] >= 3 && v.k[3] >= 1 && v.k[5] >= 1 && v.marks >= 2, JSON.stringify(v.k) + ' marks ' + v.marks);
    ok('...shows where you are, and measures from you', v.me && /From you/.test(v.body), v.body.slice(0, 200));
    const big = await t.pg.$$eval('.hv-big b', bs => bs.map(b => +b.innerText));
    const real = await t.pg.evaluate(m => { const h = courseHole(S.round, 0), p = [m.latitude, m.longitude]; return conv(dist(p, centroid(h.green))); }, me);
    ok(`...front ${big[0]} / middle ${big[1]} / back ${big[2]}: in order, and the middle is the real distance (${real})`, big[0] < big[1] && big[1] < big[2] && Math.abs(big[1] - real) <= 2, big.join() + ' vs ' + real);
    const items = await t.pg.$$eval('.hv-list li', ls => ls.map(l => l.innerText.replace(/\s+/g, ' ')));
    ok('...lists the end of the fairway and the bunkers ahead, with reach and carry', items.some(s => /End of the fairway/.test(s)) && items.some(s => /Bunker, (left|right|in the middle|by the green)/.test(s)), items.join(' | '));
    const bunk = items.filter(s => /Bunker/.test(s)).map(s => nums(s.replace(/^.*?Bunker[^\d]*/, '')));
    ok('...every hazard: reach no more than carry, nearest first along the hole', bunk.every(([a, b]) => a <= b) && bunk.length >= 1, JSON.stringify(bunk));
    await t.pg.screenshot({ path: path.join(OUT, 'holeview-1.png'), fullPage: true });
    // tap a spot on the drawing: distance to it, and from it to the green
    const box = await (await t.pg.$('#hvsvg')).boundingBox();
    await t.pg.mouse.click(box.x + box.width / 2, box.y + box.height * 0.3);
    const tap = await t.pg.textContent('.hv-tapinfo').catch(() => '');
    const [a, b] = nums(tap);
    ok(`tapping the drawing measures to that spot (${a}) and on to the green (${b}); together at least the straight distance`, a > 0 && b > 0 && a + b >= big[1] - 2, tap);
    ok('...and draws the yellow target', !!(await t.pg.$('#hvsvg .hv-tgt')));
    await t.pg.screenshot({ path: path.join(OUT, 'holeview-tap.png') });
    await t.pg.click('[data-a="hvclear"]');
    ok('...Clear takes it away', !(await t.pg.$('#hvsvg .hv-tgt')) && !(await t.pg.$('.hv-tapinfo')));
    // next hole: you're not on it, so distances are from its tee
    await t.pg.click('[data-a="hvgo"][data-d="1"]'); await t.pg.waitForSelector('#hvsvg');
    const v2 = await t.pg.evaluate(() => ({ title: document.querySelector('.hv-title').innerText, body: document.querySelector('#hvbody').innerText, me: !!document.querySelector('#hvsvg .hv-me'), len: conv(courseHole(S.round, 1).geom.reduce((s, p, j, g) => j ? s + dist(g[j - 1], p) : 0, 0)) }));
    const mid2 = +(await t.pg.textContent('.hv-big .mid b'));
    ok('› goes to hole 2; you\'re not on it, so it measures from the tee', /Hole 2/.test(v2.title) && /From the tee/.test(v2.body) && !v2.me, JSON.stringify(v2).slice(0, 300));
    ok(`...from the tee the middle of the green (${mid2}) is about the hole's length (${v2.len})`, Math.abs(mid2 - v2.len) < v2.len * 0.15, mid2 + ' vs ' + v2.len);
    await t.pg.screenshot({ path: path.join(OUT, 'holeview-2.png') });
    ok('‹ is turned off on hole 1 only', !(await t.pg.$eval('[data-a="hvgo"][data-d="-1"]', b => b.disabled)));
    // every hole of the course draws without errors, and the hazards make sense
    const all = await t.pg.evaluate(() => { const out = []; for (let i = 0; i < S.round.holes.length; i++) { HV.i = i; hviewView(); out.push({ n: i + 1, svg: !!document.querySelector('#hvsvg'), bk: document.querySelectorAll('#hvsvg .hv-bk').length, rows: document.querySelectorAll('.hv-list li').length, bad: /NaN|undefined|Infinity/.test(document.querySelector('.hview').innerHTML) }); } return out; });
    ok('all 18 holes draw, with no NaN or undefined anywhere', all.length === 18 && all.every(h => h.svg && !h.bad), JSON.stringify(all.filter(h => !h.svg || h.bad)));
    ok(`...most holes have bunkers listed (Merion is famous for them): ${all.filter(h => h.rows).length}/18`, all.filter(h => h.rows).length >= 15, JSON.stringify(all.map(h => h.rows)));
    // back to scoring
    await t.pg.evaluate(() => { HV.i = 1; hviewView(); });
    await t.pg.click('[data-a="hvback"]'); await t.pg.waitForSelector('.hh');
    ok('‹ Scoring goes back to the hole you were scoring (hole 1)', /#hole/.test(await t.pg.evaluate(() => location.hash)) && /HOLE\s*1/.test(await t.pg.textContent('.hh')));
    // a GPS fix that moves while the overview is open: it redraws from the new spot
    await t.pg.click('[data-a="hview"]'); await t.pg.waitForSelector('#hvsvg');
    const m1 = +(await t.pg.textContent('.hv-big .mid b'));
    await t.ctx.setGeolocation(await onHole(t.pg, 0, 0.75));
    await t.pg.waitForFunction(m => +document.querySelector('.hv-big .mid b').innerText < m - 20, m1, { timeout: 8000 }).catch(() => {});
    const m2 = +(await t.pg.textContent('.hv-big .mid b'));
    ok(`walking up the fairway updates it (${m1} → ${m2})`, m2 < m1 - 20, m1 + ' → ' + m2);
    // offline next time: everything comes from the phone
    const n0 = t.seen.feats;
    await t.pg.reload(); await t.pg.waitForSelector('#app > *'); await t.ctx.setOffline(true);
    await t.pg.evaluate(() => { FEAT.mem = dict(); location.hash = '#hole'; }); await t.pg.waitForSelector('.hh');
    await t.pg.click('[data-a="hview"]'); await t.pg.waitForSelector('#hvsvg');
    const off = await t.pg.evaluate(() => ({ bk: document.querySelectorAll('#hvsvg .hv-bk').length, body: document.querySelector('#hvbody').innerText }));
    ok('with no signal the next day, the overview still has every bunker (kept on the phone), no new download', off.bk >= 3 && t.seen.feats === n0 && !/Couldn't load/.test(off.body), JSON.stringify(off).slice(0, 200));
    await t.ctx.setOffline(false);
    ok('no page errors', !t.errs.length, t.errs.join(' | ')); await t.ctx.close(); }

  // 2. map servers down when the round starts: the green distances still work; a note and Try again
  { const t = await mk({ down: true }); await start(t);
    await t.pg.waitForFunction(() => Object.keys(FEAT.err).length, null, { timeout: 60000 });
    await t.pg.click('[data-a="hview"]'); await t.pg.waitForSelector('#hvsvg');
    const body = await t.pg.textContent('#hvbody');
    ok('map servers down: the green and distances still show, with a plain note and "Try again"', /Couldn't load the bunkers/.test(body) && /Try again/.test(body) && +(await t.pg.textContent('.hv-big .mid b')) > 100 && !(await t.pg.$('#hvsvg .hv-bk')), body.slice(0, 300));
    await t.pg.screenshot({ path: path.join(OUT, 'holeview-down.png') });
    t.setDown(false); await t.pg.click('[data-a="hvretry"]');
    await t.pg.waitForSelector('#hvsvg .hv-bk', { timeout: 60000 }).catch(() => {});
    ok('...Try again once they\'re back: the bunkers appear', (await t.pg.$$('#hvsvg .hv-bk')).length >= 3 && !/Couldn't load/.test(await t.pg.textContent('#hvbody')));
    ok('no page errors', !t.errs.length, t.errs.join(' | ')); await t.ctx.close(); }

  // 3. a course with no map: no button (and the address goes back to scoring)
  { const t = await mk();
    await t.pg.evaluate(() => { const c = Object.assign(buildCourse({ id: 'way/1', name: 'Blank Links', lat: 40, lon: -75 }, []), { blank: true }); S.courses[c.id] = c; save('courses'); return pickCourse(c); });
    await t.pg.waitForSelector('text=Start round'); await t.pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await t.pg.click('[data-a="begin"]'); await t.pg.waitForSelector('.hh');
    ok('a course with no map: no overview button, nothing downloaded', !(await t.pg.$('[data-a="hview"]')) && t.seen.feats === 0);
    await t.pg.evaluate(() => { location.hash = '#hview'; }); await t.pg.waitForSelector('.hh');
    ok('...opening the overview address anyway goes back to scoring', /#hole/.test(await t.pg.evaluate(() => location.hash)));
    ok('no page errors', !t.errs.length, t.errs.join(' | ')); await t.ctx.close(); }

  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close(); process.exitCode = fails ? 1 : 0;
})();

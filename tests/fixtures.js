// Replays REAL answers recorded from OpenStreetMap's servers (tests/fixtures/, refreshed with `node tests/live.js --record`),
// so the everyday tests run on real-shaped data, not just tidy made-up data.
const { chromium } = require('playwright');
const F = n => require('./fixtures/' + n);
const BASE = 'http://localhost:8765/';
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 300))); if (!c) fails++; };
const near = F('overpass-nearby-philly.json'), course = F('overpass-course-merion.json'), errpage = F('overpass-error-page.json');
const nomNear = F('nominatim-nearby-philly.json'), nomRev = F('nominatim-reverse-merion.json'), search = F('nominatim-search-pebble.json'), searchIn = F('nominatim-search-pebble-in.json');
const PHILLY = { latitude: 39.985, longitude: -75.255 }, MERION = { latitude: 40.0003, longitude: -75.3114 };
(async () => {
  const br = await chromium.launch();
  const mk = async (geo, map) => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, geolocation: geo, permissions: ['geolocation'], serviceWorkers: 'block' });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('**/api/interpreter', r => { const q = decodeURIComponent(r.request().postData() || ''); const f = map(q); r.fulfill({ status: f.status, contentType: f.contentType, body: f.body }); });
    await ctx.route('**/nominatim.openstreetmap.org/**', r => {
      const u = r.request().url();
      const f = /\/reverse/.test(u) ? (/lat=40\.000/.test(u) ? nomRev : { status: 200, contentType: 'application/json', body: '{"error":"Unable to geocode"}' })
        : /viewbox/.test(u) ? nomNear : /golf%20course%20in%20Pebble/.test(u) ? searchIn : /q=Pebble/.test(u) ? search : { status: 200, contentType: 'application/json', body: '[]' };
      r.fulfill({ status: f.status, contentType: f.contentType, body: f.body });
    });
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(BASE); await pg.waitForSelector('#app > *'); return { pg, ctx, errs };
  };
  const real = q => /is_in\(39\.985/.test(q) ? near : /map_to_area/.test(q) ? course : { status: 200, contentType: 'application/json', body: '{"elements":[]}' };
  const settle = pg => pg.waitForFunction(() => location.hash === '#setup' || (document.querySelector('#near') && !document.querySelector('#near .spin') && !/Getting your location|Looking for golf/.test(document.querySelector('#near').innerText)), null, { timeout: 90000, polling: 200 });

  // the real map-server answer for Philadelphia
  { const t = await mk(PHILLY, real); await t.pg.click('text=Find my course'); await settle(t.pg);
    const list = await t.pg.$$eval('#near [data-a="near"]', bs => bs.map(b => b.innerText.replace(/\s+/g, ' ').trim()));
    const raw = JSON.parse(near.body).elements.filter(e => e.tags), named = raw.filter(e => e.tags.name).length;
    ok(`real Overpass answer (${raw.length} outlines, ${named} named, recorded ${near.recorded}): every named course listed`, list.filter(s => !/^Unnamed/.test(s)).length === Math.min(12, named), list.join(' | '));
    ok('...known courses present, nearest first', /Cobbs Creek/.test(list.join()) && /Merion Golf Club East/.test(list.join()) && await t.pg.evaluate(() => F.list.every((c, i, a) => !i || c.d >= a[i - 1].d)), list.join(' | '));
    ok('...unnamed scraps hidden, nothing says "no name on map"', !/no name/.test(list.join()) && list.filter(s => /^Unnamed/.test(s)).length <= raw.length - named, list.join(' | '));
    ok('...every course has a distance', list.every(s => / away\s*›?$/.test(s)), list.join(' | '));
    // and the real course map for Merion East
    await t.pg.click('#near [data-a="near"] >> text=Merion Golf Club East'); await t.pg.waitForSelector('text=Start round', { timeout: 60000 });
    const c = await t.pg.evaluate(() => { const c = S.courses[S.setup.courseId]; return { n: c.holes.length, mapped: c.mapped, missing: c.missing, pars: c.holes.map(h => h.par).join(''), par: c.holes.reduce((s, h) => s + h.par, 0), greens: c.holes.filter(h => h.green).length,
      lens: c.holes.map(h => Math.round(holeLen(h, c.tees[0]) || 0)), dirOk: c.holes.filter(h => h.geom && h.green).every(h => { const g = centroid(h.green); return dist(h.geom[h.geom.length - 1], g) < dist(h.geom[0], g); }) }; });
    ok(`real course map (recorded ${course.recorded}): Merion East, 18 holes all mapped, par 70`, c.n === 18 && c.mapped === 18 && !c.missing && c.par === 70, JSON.stringify(c));
    ok('...every hole has its green, drawn tee to green', c.greens === 18 && c.dirOk, JSON.stringify(c));
    ok('...hole lengths are believable (90 to 600 m)', c.lens.every(l => l >= 90 && l <= 600), c.lens.join());
    await t.pg.fill('[data-pf="name"][data-i="0"]', 'Me'); await t.pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await t.pg.click('[data-a="begin"]'); await t.pg.waitForSelector('.hh');
    ok('...the round starts on hole 1 with its par and yardage', /HOLE\s*1/.test(await t.pg.textContent('.hh')) && /Par\s*4/.test(await t.pg.textContent('.hh')), await t.pg.textContent('.hh'));
    ok('...no page errors', !t.errs.length, t.errs.join('|')); await t.ctx.close(); }

  // the real error page a broken mirror sends: written off, and the real place-search list used
  { const t = await mk(PHILLY, () => errpage); await t.pg.click('text=Find my course'); await settle(t.pg);
    const txt = (await t.pg.textContent('#near')).replace(/\s+/g, ' ');
    ok(`real mirror error page (recorded ${errpage.recorded}): not shown to the golfer; place-search list instead`, /place search/.test(txt) && /Merion/.test(txt) && !/unexpected/.test(txt), txt.slice(0, 250));
    const unnamed = JSON.parse(nomNear.body).filter(r => !r.name).length;
    ok(`...real place-search answer (${unnamed} unnamed) tidied: no "no name on map"`, !/no name/.test(txt), txt); await t.ctx.close(); }

  // standing on Merion East with the map servers down: the real "what's here?" answer picks it
  { const t = await mk(MERION, () => errpage); await t.pg.click('text=Find my course');
    await t.pg.waitForSelector('text=Start round', { timeout: 60000 }).catch(() => {});
    ok(`real "what's here?" answer (recorded ${nomRev.recorded}): Merion East picked for you`, /Merion Golf Club East/.test(await t.pg.textContent('h1').catch(() => '')), await t.pg.textContent('#app')); await t.ctx.close(); }

  // the real search answers for "Pebble Beach"
  { const t = await mk(PHILLY, real); await t.pg.goto(BASE + '#home'); await t.pg.evaluate(() => { location.hash = '#find'; }); await t.pg.waitForSelector('#q');
    await t.pg.fill('#q', 'Pebble Beach'); await t.pg.click('#sf button');
    await t.pg.waitForFunction(() => !document.querySelector('#sres .spin') && document.querySelector('#sres').innerText.trim(), null, { timeout: 30000 });
    const txt = (await t.pg.textContent('#sres')).replace(/\s+/g, ' ');
    ok(`real search answers (recorded ${search.recorded}): "Pebble Beach" lists Spyglass Hill and Cypress Point`, /Spyglass Hill/.test(txt) && /Cypress Point/.test(txt), txt.slice(0, 300));
    ok('...no mini golf, no blank names', !/Miniature|Mini Golf/i.test(txt) && !/^\s*›/.test(txt), txt.slice(0, 300)); await t.ctx.close(); }
  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close(); process.exitCode = fails ? 1 : 0;
})();

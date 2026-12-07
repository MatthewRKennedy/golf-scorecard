// Course lookup when OpenStreetMap's map servers misbehave: error pages, all down, slow, at home, offline.
const { chromium } = require('playwright');
const BASE = 'http://localhost:8765/', lat0 = 40.0, lon0 = -75.3;
const ERRPAGE = '<?xml version="1.0"?><html><body><p><strong>Error</strong>: runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base</p></body></html>';
const course = { type: 'way', id: 555, tags: { leisure: 'golf_course', name: 'Maple Hollow' }, center: { lat: lat0 + 0.01, lon: lon0 + 0.01 } };
const holes = Array.from({ length: 18 }, (_, i) => ({ type: 'way', id: 1000 + i, tags: { golf: 'hole', ref: String(i + 1), par: String([4, 5, 3][i % 3]) }, geometry: [{ lat: lat0 + 0.01 + i * 0.001, lon: lon0 + 0.01 }, { lat: lat0 + 0.0102 + i * 0.001, lon: lon0 + 0.01 }] }));
const NOM = [{ category: 'leisure', type: 'golf_course', name: 'Maple Hollow', osm_type: 'way', osm_id: 555, lat: String(lat0 + 0.01), lon: String(lon0 + 0.01) }, { category: 'leisure', type: 'golf_course', name: 'Far Away CC', osm_type: 'way', osm_id: 9, lat: String(lat0 + 1), lon: String(lon0) }];
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : x); if (!c) fails++; };
(async () => {
  const br = await chromium.launch();
  // servers: a function (url, body) -> { status, body, type } for each Overpass call
  const mk = async (servers, nominatim = NOM) => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, geolocation: { latitude: lat0, longitude: lon0 }, permissions: ['geolocation'], serviceWorkers: 'block' });
    const calls = []; await ctx.route('**/fonts.**', r => r.abort());
    await ctx.route('**/api/interpreter', async r => { const u = r.request().url(), q = decodeURIComponent(r.request().postData() || ''); calls.push(u); const a = servers(u, q, calls.length); if (a.delay) await new Promise(z => setTimeout(z, a.delay)); a.abort ? r.abort() : r.fulfill({ status: a.status || 200, contentType: a.type || 'application/json', body: a.body }); });
    await ctx.route('**/nominatim.openstreetmap.org/**', r => nominatim === 'down' ? r.fulfill({ status: 503, body: 'down' }) : r.fulfill({ contentType: 'application/json', body: JSON.stringify(nominatim) }));
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message)); await pg.goto(BASE); await pg.waitForSelector('#app > *'); return { pg, calls, errs, ctx };
  };
  const json = els => ({ body: JSON.stringify({ elements: els }) });
  const good = (u, q) => json(q.includes('is_in') ? [course, { type: 'sep', id: 1 }] : [course, ...holes]);
  const find = async pg => { await pg.click('text=Find my course'); await pg.waitForFunction(() => !document.querySelector('#near .spin') && document.querySelector('#near'), null, { timeout: 120000 }); return (await pg.textContent('#near')).replace(/\s+/g, ' '); };
  // 1. main server overloaded (504), next mirror's database down (error page), third fine
  { const t = await mk((u, q, n) => u.includes('overpass-api.de') ? { status: 504, body: 'Gateway Timeout', type: 'text/html' } : u.includes('mail.ru') ? { body: ERRPAGE, type: 'text/html' } : good(u, q));
    const txt = await find(t.pg);
    ok('busy main + broken mirror: still finds the course', /Maple Hollow/.test(txt) && !/unexpected/.test(txt), txt.slice(0, 150));
    ok('...after trying three servers', t.calls.length >= 3, t.calls.join(' '));
    ok('...no page errors', !t.errs.length, t.errs.join('|')); await t.ctx.close(); }
  // 2. every map server down: course names from place search instead, with a note
  { const t = await mk(() => ({ body: ERRPAGE, type: 'text/html' }));
    const t0 = Date.now(), txt = await find(t.pg);
    ok('all map servers down: nearby courses from place search', /Maple Hollow/.test(txt) && /place search/.test(txt) && !/Far Away/.test(txt), txt.slice(0, 250));
    ok('...took under 30 seconds', Date.now() - t0 < 30000, (Date.now() - t0) + ' ms');
    // picking it while the map is down: a blank card to play on, not a dead end
    await t.pg.click('#near [data-a="near"]'); await t.pg.waitForSelector('text=Start round', { timeout: 120000 });
    const c = await t.pg.evaluate(() => { const c = S.courses['way/555']; return c && { holes: c.holes.length, par1: c.holes[0].par, nogeo: c.nogeo, blank: c.blank, name: c.name }; });
    ok('picking a course while the map is down: blank 18-hole card, map retried next time', c && c.holes === 18 && c.par1 === 4 && c.nogeo && c.blank && c.name === 'Maple Hollow', JSON.stringify(c));
    ok('...says why', /Couldn't load the map for Maple Hollow/.test(await t.pg.textContent('#toast')));
    await t.ctx.close(); }
  // 3. the map comes back: the real pars replace the blank card's par 4s (nothing was edited)
  { const t = await mk(good);
    await t.pg.evaluate(() => { const c = buildCourse({ id: 'way/555', name: 'Maple Hollow', lat: 40.01, lon: -75.29 }, []); c.nogeo = true; c.blank = true; S.courses[c.id] = c; save('courses'); });
    await t.pg.evaluate(() => pickCourse({ id: 'way/555', name: 'Maple Hollow', lat: 40.01, lon: -75.29 })); await t.pg.waitForSelector('text=Start round');
    const pars = await t.pg.evaluate(() => S.courses['way/555'].holes.slice(0, 3).map(h => h.par).join());
    ok('map back: real pars replace the blank card', pars === '4,5,3', pars);
    // but a card someone edited by hand keeps their pars
    await t.pg.evaluate(() => { const c = buildCourse({ id: 'way/555', name: 'Maple Hollow', lat: 40.01, lon: -75.29 }, []); c.holes[0].par = 3; c.edited = true; c.nogeo = true; c.blank = true; S.courses[c.id] = c; save('courses'); });
    await t.pg.goto(BASE + '#home'); await t.pg.evaluate(() => pickCourse({ id: 'way/555', name: 'Maple Hollow', lat: 40.01, lon: -75.29 })); await t.pg.waitForSelector('text=Start round');
    ok('...an edited card keeps its pars', (await t.pg.evaluate(() => S.courses['way/555'].holes[0].par)) === 3);
    await t.ctx.close(); }
  // 4. at home, no course within 10 km, servers fine
  { const t = await mk(() => json([{ type: 'sep', id: 1 }])); const txt = await find(t.pg);
    ok('at home: "no golf courses within 10 km", not an error', /No golf courses found within 10 km/.test(txt), txt); await t.ctx.close(); }
  // 5. map servers and place search all down: one clear message
  { const t = await mk(() => ({ status: 429, body: 'rate limited', type: 'text/plain' }), 'down'); const txt = await find(t.pg);
    ok('everything down: plain explanation and Try again', /aren't answering right now/.test(txt) && /Try again/.test(txt), txt); await t.ctx.close(); }
  // 6. a server that hangs is given up on and the next one used
  { const t = await mk((u, q) => u.includes('overpass-api.de') ? { abort: true } : good(u, q)); const txt = await find(t.pg);
    ok('main server unreachable: next one answers', /Maple Hollow/.test(txt), txt.slice(0, 120)); await t.ctx.close(); }
  // 7. offline: says so straight away
  { const t = await mk(good); await t.ctx.setOffline(true); const txt = await find(t.pg);
    ok('offline: says so', /offline/i.test(txt), txt); await t.ctx.close(); }
  // 8. map servers slow: the place-search list shows within a few seconds, then the full answer replaces it
  //    and, standing on a course, it's picked for you
  { const t = await mk((u, q) => q.includes('is_in') ? Object.assign(json([course, { type: 'sep', id: 1 }, course]), { delay: 14000 }) : good(u, q));
    const t0 = Date.now(); await t.pg.click('text=Find my course');
    await t.pg.waitForSelector('text=Still checking which course', { timeout: 12000 }).catch(() => {});
    const early = (await t.pg.textContent('#app')).replace(/\s+/g, ' ');
    ok('slow map servers: quick list from place search after a few seconds', /Maple Hollow/.test(early) && /Still checking/.test(early) && Date.now() - t0 < 12000, (Date.now() - t0) + 'ms ' + early.slice(0, 200));
    await t.pg.waitForSelector('text=Start round', { timeout: 60000 }).catch(() => {});
    ok('...then the full answer arrives and picks the course you\'re on', /Start round/.test(await t.pg.textContent('#app')) && /Maple Hollow/.test(await t.pg.textContent('h1')), await t.pg.textContent('#app'));
    ok('...no page errors', !t.errs.length, t.errs.join('|')); await t.ctx.close(); }
  // 9. unnamed outlines: scraps and pieces of named courses hidden, real unnamed courses labelled with their street
  { const bb = (la, lo, h, w) => ({ minlat: la, maxlat: la + h, minlon: lo, maxlon: lo + w });
    const els = [
      { type: 'way', id: 1, tags: { leisure: 'golf_course', name: 'Oak Ridge' }, bounds: bb(40.01, -75.29, 0.01, 0.012) },
      { type: 'way', id: 2, tags: { leisure: 'golf_course' }, bounds: bb(40.012, -75.288, 0.002, 0.002) }, // inside Oak Ridge
      { type: 'way', id: 3, tags: { leisure: 'golf_course' }, bounds: bb(39.98, -75.32, 0.0004, 0.0004) }, // 45 m scrap
      { type: 'way', id: 4, tags: { leisure: 'golf_course' }, bounds: bb(39.97, -75.27, 0.008, 0.009) }, // a real unnamed course
      { type: 'way', id: 5, tags: { leisure: 'golf_course', name: 'Tee Time Driving Range' }, bounds: bb(39.99, -75.31, 0.003, 0.002) },
      { type: 'way', id: 6, tags: { leisure: 'golf_course', official_name: 'Pine Valley Golf Club' }, bounds: bb(40.03, -75.33, 0.01, 0.01) },
      { type: 'sep', id: 1 }];
    const nom = [{ category: 'leisure', type: 'golf_course', name: '', osm_type: 'way', osm_id: 4, lat: '39.974', lon: '-75.265', boundingbox: ['39.97', '39.978', '-75.27', '-75.261'], address: { road: 'Mill Road', town: 'Springfield' } }];
    const t = await mk((u, q) => json(els), nom); const txt = await find(t.pg);
    ok('unnamed: named courses listed, alternative name tags used', /Oak Ridge/.test(txt) && /Pine Valley Golf Club/.test(txt), txt);
    ok('...scraps, pieces inside a named course and driving ranges hidden', (txt.match(/Unnamed/g) || []).length === 1 && !/Driving Range/.test(txt), txt);
    ok('...a real unnamed course is labelled with its street', /Unnamed golf course near Mill Road, Springfield/.test(txt), txt);
    ok('...never "(no name on map)"', !/no name on map/.test(txt)); await t.ctx.close(); }
  // 10. the place-search list (map servers down) gets the same tidying
  { const nom = [
      { category: 'leisure', type: 'golf_course', name: 'Oak Ridge', osm_type: 'way', osm_id: 1, lat: '40.015', lon: '-75.284', boundingbox: ['40.01', '40.02', '-75.29', '-75.278'] },
      { category: 'leisure', type: 'golf_course', name: '', osm_type: 'way', osm_id: 3, lat: '39.98', lon: '-75.32', boundingbox: ['39.98', '39.9804', '-75.32', '-75.3196'], address: { road: 'Lansdowne Avenue' } },
      { category: 'leisure', type: 'golf_course', name: '', osm_type: 'way', osm_id: 4, lat: '39.974', lon: '-75.265', boundingbox: ['39.97', '39.978', '-75.27', '-75.261'], address: { road: 'Mill Road', town: 'Springfield' } }];
    const t = await mk(() => ({ body: ERRPAGE, type: 'text/html' }), nom); const txt = await find(t.pg);
    ok('place-search list: tiny unnamed scrap hidden, real one labelled', /Oak Ridge/.test(txt) && !/Lansdowne/.test(txt) && /near Mill Road, Springfield/.test(txt), txt); await t.ctx.close(); }
  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close();
})();

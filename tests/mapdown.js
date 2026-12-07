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
  const mk = async (servers, nominatim = NOM, opts = {}) => {
    const ctx = await br.newContext(Object.assign({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, geolocation: { latitude: lat0, longitude: lon0 }, permissions: ['geolocation'], serviceWorkers: 'block' }, opts.ctx || {}));
    if (opts.init) await ctx.addInitScript(opts.init);
    const calls = []; await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('**/api/interpreter', async r => { const u = r.request().url(), q = decodeURIComponent(r.request().postData() || ''); calls.push(u); const a = servers(u, q, calls.length); if (a.delay) await new Promise(z => setTimeout(z, a.delay)); a.abort ? r.abort() : r.fulfill({ status: a.status || 200, contentType: a.type || 'application/json', headers: a.headers, body: a.body }); });
    await ctx.route('**/nominatim.openstreetmap.org/**', async r => {
      if (typeof nominatim === 'function') { const a = nominatim(r.request().url()); if (a.delay) await new Promise(z => setTimeout(z, a.delay)); return a.abort ? r.abort() : r.fulfill({ status: a.status || 200, contentType: a.type || 'application/json', headers: a.headers, body: a.body }); }
      return nominatim === 'down' ? r.fulfill({ status: 503, body: 'down' }) : r.fulfill({ contentType: 'application/json', body: JSON.stringify(/\/reverse/.test(r.request().url()) ? { error: 'Unable to geocode' } : nominatim) });
    });
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message)); await pg.goto(BASE); await pg.waitForSelector('#app > *'); return { pg, calls, errs, ctx };
  };
  // a server that answers, starts sending, then stalls: the body never finishes until the phone gives up
  const STALL = (match) => `(() => { const f0 = window.fetch; window.fetch = (u, o = {}) => { if (!${match}.test(String(u))) return f0(u, o);
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"version":0.6,"elements":[')); if (o.signal) o.signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError'))); } });
    return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })); }; })()`;
  const PORTAL = '<html><head><title>Clubhouse Wi-Fi</title></head><body><form action="/login">Accept the terms to get online</form></body></html>';
  const settle = async (pg, ms = 120000) => { const t0 = Date.now(); let first = null;
    const fl = pg.waitForSelector('#near .list', { timeout: ms }).then(() => { first = Date.now() - t0; }).catch(() => {});
    await pg.waitForFunction(() => location.hash === '#setup' || (document.querySelector('#near') && !document.querySelector('#near .spin') && !/Getting your location|Looking for golf/.test(document.querySelector('#near').innerText)), null, { timeout: ms, polling: 200 });
    await Promise.race([fl, new Promise(r => setTimeout(r, 30))]);
    return { first, total: Date.now() - t0 };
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
    ok('...took under 40 seconds', Date.now() - t0 < 40000, (Date.now() - t0) + ' ms');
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
  // 11. a download that stalls half-way: "took too long", the server isn't written off, the next one is used
  { const t = await mk(good, NOM, { init: STALL('/overpass-api\\.de/') });
    const msg = await t.pg.evaluate(() => getJSON('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=x' }, 1500).then(() => 'answered', e => e.message));
    ok('stalled download: reported as "took too long", not "sent back something unexpected"', /took too long/.test(msg), msg);
    await t.pg.click('text=Find my course'); const r = await settle(t.pg); const txt = (await t.pg.textContent('#app')).replace(/\s+/g, ' ');
    ok('...the next server answers and the course is found', /Maple Hollow/.test(txt) && !/unexpected/.test(txt), txt.slice(0, 200));
    ok('...no page errors', !t.errs.length, t.errs.join('|')); await t.ctx.close(); }
  // 12. every map server stalls: the quick list shows within seconds, and the search ends with it (never an endless spinner)
  { const t = await mk(good, NOM, { init: STALL('/api\\/interpreter/') });
    await t.pg.click('text=Find my course'); const r = await settle(t.pg); const txt = (await t.pg.textContent('#near')).replace(/\s+/g, ' ');
    ok('all map servers stall: quick list within 10 s', r.first != null && r.first < 10000, r.first);
    ok('...search finishes (within 60 s) with the place-search list and its note', r.total < 60000 && /Maple Hollow/.test(txt) && /place search/.test(txt), r.total + ' ms ' + txt.slice(0, 200));
    await t.ctx.close(); }
  // 13. a mirror whose answer is blocked by the browser (missing permission header): treated as unreachable, next one used
  { const t = await mk((u, q) => u.includes('overpass-api.de') ? Object.assign(good(u, q), { headers: { 'access-control-allow-origin': 'https://other.example' } }) : good(u, q));
    await t.pg.click('text=Find my course'); await settle(t.pg); const txt = await t.pg.textContent('#app');
    ok('blocked answer (no CORS permission): the next server is used', /Maple Hollow/.test(txt) && t.calls.length >= 2, t.calls.join(' ') + ' ' + txt.slice(0, 150)); await t.ctx.close(); }
  // 14. clubhouse Wi-Fi login page: every address answers with the same web page
  { const t = await mk(() => ({ body: PORTAL, type: 'text/html' }), () => ({ body: PORTAL, type: 'text/html' }));
    await t.pg.click('text=Find my course'); const r = await settle(t.pg); const txt = (await t.pg.textContent('#near')).replace(/\s+/g, ' ');
    ok('Wi-Fi login page in the way: a plain message and Try again, within 30 s', /aren't answering|unexpected|signal/.test(txt) && /Try again/.test(txt) && r.total < 30000, r.total + ' ms ' + txt);
    ok('...no page errors', !t.errs.length, t.errs.join('|')); await t.ctx.close(); }
  // 15. place search slow (20 s) and map servers down: ends with a message, not a spinner
  { const t = await mk(() => ({ body: ERRPAGE, type: 'text/html' }), u => ({ delay: 20000, body: JSON.stringify(NOM) }));
    await t.pg.click('text=Find my course'); const r = await settle(t.pg); const txt = (await t.pg.textContent('#near')).replace(/\s+/g, ' ');
    ok('slow place search + map servers down: a message with Try again within 30 s', /Try again/.test(txt) && r.total < 30000, r.total + ' ms ' + txt); await t.ctx.close(); }
  // 16. map servers down, but the place search knows you're standing on Maple Hollow: picked for you (blank card)
  { const t = await mk(() => ({ body: ERRPAGE, type: 'text/html' }), u => /\/reverse/.test(u) ? { body: JSON.stringify({ category: 'leisure', type: 'golf_course', osm_type: 'way', osm_id: 555, name: 'Maple Hollow' }) } : { body: JSON.stringify(NOM) });
    await t.pg.click('text=Find my course'); await t.pg.waitForSelector('text=Start round', { timeout: 90000 }).catch(() => {});
    ok('map servers down but you\'re on a course: it\'s picked for you anyway', /Maple Hollow/.test(await t.pg.textContent('h1').catch(() => '')) && /Start round/.test(await t.pg.textContent('#app')), await t.pg.textContent('#app'));
    await t.ctx.close(); }
  // 17. the phone never gives a location (a settings dialog left open): a message after 45 s, not "Getting your location…" for ever
  { const t = await mk(good, NOM, { init: () => { navigator.geolocation.getCurrentPosition = () => {}; } });
    await t.pg.click('text=Find my course'); const r = await settle(t.pg, 70000).catch(() => ({ total: 1e9 })); const txt = await t.pg.textContent('#near');
    ok('location never arrives: a message with Try again within 50 s', /Couldn't get your location/.test(txt) && /Try again/.test(txt) && r.total < 50000, r.total + ' ms ' + txt);
    await t.pg.fill('#q', 'Maple'); await t.pg.click('#sf button'); await t.pg.waitForSelector('#sres .list', { timeout: 15000 }).catch(() => {});
    ok('...search by name still works', /Maple Hollow/.test(await t.pg.textContent('#sres')), await t.pg.textContent('#sres')); await t.ctx.close(); }
  // 18. location permission refused
  { const t = await mk(good, NOM, { ctx: { permissions: [] } });
    await t.pg.click('text=Find my course'); await settle(t.pg, 30000).catch(() => {});
    ok('location refused: says how to allow it', /Location is turned off/.test(await t.pg.textContent('#near')), await t.pg.textContent('#near')); await t.ctx.close(); }
  // 19. search by name: a place name with no course called that finds the courses in that place
  { const t = await mk(good, u => /q=golf%20course%20in%20Pebble/.test(u) ? { body: JSON.stringify([{ category: 'leisure', type: 'golf_course', name: 'Spyglass Hill Golf Course', osm_type: 'way', osm_id: 77, lat: '36.58', lon: '-121.95', display_name: 'Spyglass Hill Golf Course, Pebble Beach, California' }]) }
      : { body: JSON.stringify([{ category: 'place', type: 'hamlet', name: 'Pebble Beach', osm_type: 'node', osm_id: 1, lat: '36.56', lon: '-121.94', display_name: 'Pebble Beach, California' }]) });
    await t.pg.goto(BASE + '#home'); await t.pg.evaluate(() => { location.hash = '#find'; }); await t.pg.waitForSelector('#q');
    const t0 = Date.now(); await t.pg.fill('#q', 'Pebble Beach'); await t.pg.click('#sf button');
    await t.pg.waitForFunction(() => !document.querySelector('#sres .spin') && document.querySelector('#sres').innerText.trim(), null, { timeout: 20000 }).catch(() => {});
    ok('search "Pebble Beach": the courses in Pebble Beach are found', /Spyglass Hill/.test(await t.pg.textContent('#sres')), await t.pg.textContent('#sres'));
    ok('...asking at most one search a second', Date.now() - t0 >= 1900, Date.now() - t0); await t.ctx.close(); }
  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close();
})();

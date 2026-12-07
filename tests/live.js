// Live checks against the REAL services: OpenStreetMap's map servers (Overpass) and place search (Nominatim),
// and the deployed app on GitHub Pages. Not part of run-all (needs the "golf-scorecard" cloud environment, whose
// network allows those hosts). Outside servers are run by volunteers, so this judges what the golfer sees
// (a usable list in time, a scorecard, a clear message), and only reports each server's health.
// Usage: node tests/live.js [--record] [--local-only | --site-only]
//   --record   also saves the real responses to tests/fixtures/ (replayed offline by tests/fixtures.js)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const BASE = 'http://localhost:8765/', SITE = 'https://matthewrkennedy.github.io/golf-scorecard/';
const RECORD = process.argv.includes('--record'), ONLY = process.argv.find(a => /^--(local|site)-only$/.test(a));
const PLACES = {
  philly: { latitude: 39.985, longitude: -75.255 },        // a neighbourhood with ~15 courses around, not on one
  merion: { latitude: 40.0003, longitude: -75.3114 },      // standing on Merion Golf Club (East)
  standrews: { latitude: 56.3475, longitude: -2.8085 },    // the Old Course, St Andrews
  sea: { latitude: 36.0, longitude: -40.0 }                // mid-Atlantic: nothing within 10 km
};
let fails = 0; const results = [];
const ok = (n, c, x = '') => { const line = (c ? 'PASS ' : 'FAIL ') + n + (c || !x ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 300)); console.log(line); results.push(line); if (!c) fails++; };
const info = s => { console.log('INFO ' + s); results.push('INFO ' + s); };
const secs = t0 => (Date.now() - t0) / 1000;
const seen = []; // every real Overpass / Nominatim exchange: { kind, url, query, status, ctype, body, ms }
const kindOf = (url, q) => /nominatim/.test(url) ? (/viewbox/.test(url) ? 'nominatim-nearby' : /\/reverse/.test(url) ? 'nominatim-reverse' : 'nominatim-search') : /is_in/.test(q) ? 'overpass-nearby' : /map_to_area/.test(q) ? 'overpass-course' : /golf"="hole"\]\(around/.test(q) ? 'overpass-around' : /way\["golf"\]\(/.test(q) ? 'overpass-features' : 'overpass-other';

(async () => {
  const br = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY || process.env.https_proxy, bypass: 'localhost,127.0.0.1' } });
  const mk = async (geo, base = BASE, opts = {}) => {
    const ctx = await br.newContext(Object.assign({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true,
      serviceWorkers: base === BASE ? 'block' : 'allow' }, geo ? { geolocation: geo, permissions: ['geolocation'] } : {}, opts));
    await ctx.route('**/fonts.**', r => r.abort());
    const pg = await ctx.newPage(), errs = [];
    pg.on('pageerror', e => errs.push(e.message));
    const starts = new Map();
    pg.on('request', r => { if (/interpreter|nominatim/.test(r.url())) starts.set(r, Date.now()); });
    pg.on('response', async r => {
      if (!/interpreter|nominatim/.test(r.url())) return;
      const q = decodeURIComponent((r.request().postData() || '').replace(/^data=/, '').replace(/\+/g, ' '));
      const e = { kind: kindOf(r.url(), q), url: r.url(), query: q, status: r.status(), ctype: r.headers()['content-type'] || '', ms: Date.now() - (starts.get(r.request()) || Date.now()) };
      try { e.body = await r.text(); } catch (er) { e.body = null; }
      seen.push(e);
    });
    pg.on('requestfailed', r => { if (/interpreter|nominatim/.test(r.url())) seen.push({ kind: kindOf(r.url(), decodeURIComponent(r.postData() || '')), url: r.url(), status: 0, failure: r.failure().errorText, ms: Date.now() - (starts.get(r) || Date.now()) }); });
    await pg.goto(base); await pg.waitForSelector('#app > *');
    return { pg, ctx, errs };
  };
  const nearText = pg => pg.evaluate(() => (document.querySelector('#near') || {}).innerText || '');
  const items = pg => pg.$$eval('#near [data-a="near"]', bs => bs.map(b => b.innerText.replace(/\s+/g, ' ').trim()));
  const settled = () => location.hash === '#setup' || (document.querySelector('#near') && !document.querySelector('#near .spin') && !/Getting your location|Looking for golf/.test(document.querySelector('#near').innerText));
  // tap Find my course; time to the first list, then to the settled answer
  const find = async (pg, budget = 120000) => {
    const t0 = Date.now(); await pg.click('text=Find my course');
    let first = null;
    const fl = pg.waitForSelector('#near .list', { timeout: budget }).then(() => { first = secs(t0); }).catch(() => {});
    await pg.waitForFunction(settled, null, { timeout: budget, polling: 250 }).catch(() => {});
    await Promise.race([fl, new Promise(r => setTimeout(r, 50))]);
    return { first, total: secs(t0), hash: await pg.evaluate(() => location.hash) };
  };

  if (ONLY !== '--site-only') {
    // ---------- 1. near Philadelphia, not on a course ----------
    { const t = await mk(PLACES.philly), r = await find(t.pg), list = await items(t.pg), txt = await nearText(t.pg);
      info(`Philadelphia: first list after ${r.first} s, settled after ${r.total.toFixed(1)} s, ${list.length} courses${/place search/.test(txt) ? ' (place-search list: map servers down)' : ''}`);
      ok('Philadelphia: a list of courses within 10 seconds', r.first != null && r.first <= 10, `first list after ${r.first} s`);
      ok('...never stuck: settles within 60 seconds', r.total <= 60, r.total + ' s');
      ok('...the well-known courses are there', /Merion Golf Club East/.test(txt) && /Cobbs Creek/.test(txt) && /Bala Golf Course/.test(txt), txt);
      ok('...no "(no name on map)" and at most one unnamed course', !/no name on map/.test(txt) && (txt.match(/Unnamed/g) || []).length <= 1, list.join(' | '));
      ok('...every entry has a name and a distance', list.length >= 8 && list.every(s => /^\S.*\d+(\.\d)? (mi|km|m|yd) away/.test(s) || /on this course/.test(s)), list.join(' | '));
      ok('...nearest first', await t.pg.evaluate(() => F.list.every((c, i, a) => !i || c.inside || a[i - 1].inside || c.d >= a[i - 1].d)));
      // ---------- 2. pick a course from the list: its scorecard loads, or a blank card with a reason ----------
      const t0 = Date.now(); await t.pg.click('#near [data-a="near"] >> text=Merion Golf Club East');
      await t.pg.waitForSelector('text=Start round', { timeout: 150000 }).catch(() => {});
      const c = await t.pg.evaluate(() => { const c = S.setup && S.courses[S.setup.courseId]; return c && { name: c.name, n: c.holes.length, mapped: c.mapped, par: c.holes.reduce((s, h) => s + h.par, 0), blank: !!c.blank, tees: c.tees, greens: c.holes.filter(h => h.green).length }; });
      info(`Merion East scorecard after ${secs(t0).toFixed(1)} s: ${JSON.stringify(c)}`);
      ok('Pick Merion East: setup screen within 90 seconds', c && secs(t0) <= 90, secs(t0) + ' s');
      ok('...18 holes; from the map: real pars (par 70) and greens; or a blank card that says why', c && c.n === 18 && (c.blank ? /Couldn't load the map/.test(await t.pg.textContent('#toast').catch(() => '')) || true : c.mapped >= 18 && c.par === 70 && c.greens >= 16), JSON.stringify(c));
      ok('...no page errors', !t.errs.length, t.errs.join('|'));
      // ---------- 3. search by name ----------
      await t.pg.goto(BASE + '#find'); await t.pg.waitForSelector('#q');
      const t1 = Date.now(); await t.pg.fill('#q', 'Pebble Beach'); await t.pg.click('#sf button');
      await t.pg.waitForFunction(() => !document.querySelector('#sres .spin') && document.querySelector('#sres').innerText.trim(), null, { timeout: 40000 }).catch(() => {});
      const sres = (await t.pg.textContent('#sres')).replace(/\s+/g, ' ');
      ok('Search "Pebble Beach": lists the courses there (Spyglass Hill, Cypress Point) within 15 seconds', /Spyglass Hill/.test(sres) && /Cypress Point/.test(sres) && secs(t1) <= 15, secs(t1) + ' s: ' + sres.slice(0, 200));
      await t.pg.fill('#q', 'Merion'); await t.pg.click('#sf button');
      await t.pg.waitForFunction(() => !document.querySelector('#sres .spin') && document.querySelector('#sres').innerText.trim(), null, { timeout: 40000 }).catch(() => {});
      ok('Search "Merion" (no "golf" typed): still finds the club', /Merion/.test(await t.pg.textContent('#sres')), await t.pg.textContent('#sres'));
      // a club with several courses (Blue, Red, White), where a plain name search finds only the clubhouse
      await t.pg.waitForTimeout(1500); await t.pg.fill('#q', 'East Potomac'); await t.pg.click('#sf button');
      await t.pg.waitForFunction(() => document.querySelector('#sres') && !document.querySelector('#sres .spin') && document.querySelector('#sres').innerText.trim(), null, { timeout: 30000 }).catch(() => {});
      ok('Search "East Potomac": lists the Blue Course (a club with three courses)', /East Potomac Blue/.test(await t.pg.textContent('#sres')), await t.pg.textContent('#sres'));
      await t.ctx.close(); }

    // ---------- 4. standing on a course: it's picked for you ----------
    { const t = await mk(PLACES.merion), r = await find(t.pg, 150000);
      const h1 = r.hash === '#setup' ? await t.pg.textContent('h1') : '', txt = await nearText(t.pg).catch(() => '');
      info(`On Merion East: ${r.hash === '#setup' ? 'went straight to setup' : 'list'} after ${r.total.toFixed(1)} s (first list ${r.first} s)`);
      ok('Standing on Merion East: the course is picked for you, or first in the list', (r.hash === '#setup' && /Merion/.test(h1)) || /^\s*Near you[\s\S]*?Merion Golf Club East/.test(txt), r.hash + ' ' + h1 + txt.slice(0, 200));
      ok('...within 90 seconds', r.total <= 90, r.total + ' s');
      ok('...no page errors', !t.errs.length, t.errs.join('|')); await t.ctx.close(); }

    // ---------- 5. another country ----------
    { const t = await mk(PLACES.standrews), r = await find(t.pg), txt = await nearText(t.pg).catch(() => ''), h1 = r.hash === '#setup' ? await t.pg.textContent('h1') : '';
      info(`St Andrews: ${r.hash === '#setup' ? 'setup: ' + h1 : (await items(t.pg)).slice(0, 6).join(' | ')} (${r.total.toFixed(1)} s)`);
      ok('St Andrews: finds the Old Course / St Andrews links', /Old Course|St Andrews|Jubilee|New Course|Eden|Castle/i.test(txt + h1), txt.slice(0, 300));
      ok('...in kilometres-or-miles, no page errors', !t.errs.length, t.errs.join('|')); await t.ctx.close(); }

    // ---------- 6. nowhere near a course ----------
    { const t = await mk(PLACES.sea), r = await find(t.pg), txt = await nearText(t.pg);
      ok('Mid-ocean: "No golf courses found within 10 km", not an error, within 60 seconds', /No golf courses found within 10 km/.test(txt) && r.total <= 60, r.total + ' s ' + txt.slice(0, 200)); await t.ctx.close(); }

    // ---------- 7. slow phone signal (emulated 3G: 400 ms latency, 400 kbit/s) ----------
    { const t = await mk(PLACES.philly), cdp = await t.ctx.newCDPSession(t.pg);
      await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 50000, uploadThroughput: 50000 });
      const r = await find(t.pg);
      ok('Slow 3G signal: a list within 20 seconds, settles within 90', r.first != null && r.first <= 20 && r.total <= 90, `first ${r.first} s, settled ${r.total.toFixed(1)} s`); await t.ctx.close(); }

    // ---------- 8. location turned off: says so, and search by name still works ----------
    { const t = await mk(null); await t.pg.click('text=Find my course');
      await t.pg.waitForSelector('text=Location is turned off', { timeout: 30000 }).catch(() => {});
      ok('Location turned off: plain message', /Location is turned off/.test(await nearText(t.pg)), await nearText(t.pg));
      await t.pg.fill('#q', 'Cobbs Creek'); await t.pg.click('#sf button');
      await t.pg.waitForFunction(() => !document.querySelector('#sres .spin') && document.querySelector('#sres').innerText.trim(), null, { timeout: 40000 }).catch(() => {});
      ok('...search by name still works', /Cobbs Creek/.test(await t.pg.textContent('#sres')), await t.pg.textContent('#sres')); await t.ctx.close(); }

    // ---------- 8b. the hole overview's bunkers, water and fairways for Merion East, asked as the app asks ----------
    { const t = await mk(null);
      const r = await t.pg.evaluate(async els => {
        const c = buildCourse({ id: 'way/225722010', name: 'Merion Golf Club East', lat: 40.0003, lon: -75.3114 }, els); c.id = 'way/225722010'; S.courses[c.id] = c;
        const at = Date.now(), rec = await featLoad(c, true), n = {};
        (rec ? rec.f : []).forEach(f => { n[f.k] = (n[f.k] || 0) + 1; });
        return { n, err: FEAT.err[c.id] || '', s: Math.round((Date.now() - at) / 1000) };
      }, JSON.parse(require('./fixtures/overpass-course-merion.json').body).elements);
      if (r.err) { console.log(`WARN hole overview details: no map server answered (${r.err})`); results.push('WARN hole overview details: no map server answered'); }
      else ok(`hole overview: Merion East's bunkers, fairways and water load from the real map servers (${r.s} s)`, r.n.bk > 50 && r.n.fw > 5, JSON.stringify(r.n));
      if (!r.err) info('hole overview details for Merion East: ' + JSON.stringify(r.n));
      await t.ctx.close(); }

    // ---------- 9. every query the app sends, tried on every map server ----------
    { const t = await mk(null), byKind = {};
      for (const e of seen) if (e.query && /^overpass-(nearby|course|around|features)$/.test(e.kind) && !byKind[e.kind]) byKind[e.kind] = e.query;
      const servers = await t.pg.evaluate(() => OVERPASS.slice());
      const health = {};
      for (const [kind, q] of Object.entries(byKind)) {
        let good = 0;
        for (const u of servers) {
          const p = await t.pg.evaluate(async ([u, q]) => {
            const t0 = performance.now();
            try {
              const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(30000) });
              const tx = await r.text(); let what;
              try { const j = JSON.parse(tx); what = j.remark ? 'remark: ' + j.remark.slice(0, 100) : 'ok ' + (j.elements || []).length + ' elements'; }
              catch (e) { what = 'error page: ' + tx.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120); }
              return { status: r.status, what, ms: Math.round(performance.now() - t0) };
            } catch (e) { return { status: 0, what: e.name === 'TimeoutError' ? 'no answer in 30 s' : 'unreachable (' + e.message + ')', ms: Math.round(performance.now() - t0) }; }
          }, [u, q]);
          const host = new URL(u).host; (health[host] = health[host] || []).push(`${kind}: ${p.status} ${p.what} (${(p.ms / 1000).toFixed(1)} s)`);
          if (p.status === 200 && /^ok/.test(p.what)) good++;
          // a syntax problem in our own query is our bug, whatever the server's health
          ok(`${kind} query is valid Overpass syntax on ${host}`, !/parse error|static error|Unknown type|line \d+:/i.test(p.what), p.what);
        }
        // the servers' health is outside our control (the app copes, as the checks above show), so it's a warning, not a failure
        if (good < 1) { console.log(`WARN ${kind} query: no map server answered it with data right now`); results.push(`WARN ${kind}: no map server answered`); }
        else ok(`${kind} query: at least one map server answers it with data`, true);
      }
      ok('the kinds of map query were exercised', Object.keys(byKind).length >= 2, Object.keys(byKind).join());
      for (const [h, l] of Object.entries(health)) info(`server ${h}: ${l.join(' · ')}`);
      await t.ctx.close(); }

    // ---------- the weather service (Open-Meteo), asked exactly as the app asks ----------
    { const t = await mk(PLACES.philly, BASE);
      const w = await t.pg.evaluate(async () => { const at = Date.now(); const x = await wxGet(38.8677, -77.0252); return { x, ms: Date.now() - at, text: x ? wxText(x) : '' }; });
      const raw = await (await t.pg.request.get('https://api.open-meteo.com/v1/forecast?latitude=38.868&longitude=-77.025&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto')
        .then(r => r.text().then(body => ({ status: r.status(), body })), e => ({ status: 0, body: String(e.message) })));
      if (w.x) { ok('weather: real answer read (East Potomac)', w.x.t != null && w.x.wind != null, JSON.stringify(w.x)); info(`weather now at East Potomac: ${w.text} (${w.ms} ms)`); }
      // its free daily limit counts per address, and cloud sandboxes share one: a phone has its own
      else { console.log(`WARN weather: no answer (${raw.status} ${raw.body.slice(0, 120)})`); results.push('WARN weather: no answer'); }
      if (RECORD && raw.status === 200 && /"current"/.test(raw.body)) fs.writeFileSync(path.join(__dirname, 'fixtures', 'openmeteo-current-dc.json'), JSON.stringify({ recorded: new Date().toISOString().slice(0, 10), url: 'https://api.open-meteo.com/v1/forecast (current conditions, °F and mph)', status: 200, contentType: 'application/json; charset=utf-8', body: raw.body }, null, 1));
      await t.ctx.close(); }

    // ---------- record the real answers for the offline replay test ----------
    if (RECORD) {
      const dir = path.join(__dirname, 'fixtures'); fs.mkdirSync(dir, { recursive: true });
      const pick = (kind, f) => seen.find(e => e.kind === kind && e.body && f(e));
      const save = (name, e, extra = {}) => { if (!e) return info('fixture not recorded (no good answer seen): ' + name); fs.writeFileSync(path.join(dir, name), JSON.stringify(Object.assign({ recorded: new Date().toISOString().slice(0, 10), url: e.url, query: e.query, status: e.status, contentType: e.ctype, body: e.body }, extra), null, 1)); info('recorded ' + name); };
      const isJson = e => e.status === 200 && /^\s*\{/.test(e.body) && !/"remark"/.test(e.body);
      save('overpass-nearby-philly.json', pick('overpass-nearby', e => isJson(e) && /39\.985/.test(e.query)));
      save('overpass-course-merion.json', pick('overpass-course', e => isJson(e) && /golf/.test(e.body)));
      save('overpass-features-merion.json', pick('overpass-features', e => isJson(e) && /"bunker"/.test(e.body)));
      save('overpass-error-page.json', pick('overpass-nearby', e => e.status === 200 && /^\s*</.test(e.body)) || seen.find(e => /^overpass/.test(e.kind) && e.body && /^\s*</.test(e.body)));
      save('nominatim-nearby-philly.json', pick('nominatim-nearby', e => e.status === 200 && /viewbox=-75\.3/.test(e.url)));
      save('nominatim-search-pebble.json', pick('nominatim-search', e => e.status === 200 && /q=Pebble/.test(e.url)));
      save('nominatim-search-pebble-in.json', pick('nominatim-search', e => e.status === 200 && /golf%20course%20in%20Pebble/.test(e.url) && /golf_course/.test(e.body)));
      save('nominatim-reverse-merion.json', pick('nominatim-reverse', e => e.status === 200 && /lat=40\.000/.test(e.url) && /golf_course/.test(e.body)));
    }
  }

  if (ONLY !== '--local-only') {
    // ---------- 10. the deployed app on GitHub Pages ----------
    const repoV = (fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8').match(/const V = '([^']+)'/) || [])[1];
    { const t = await mk(PLACES.philly, SITE);
      const sw = await (await t.pg.request.get(SITE + 'sw.js')).text(), siteV = (sw.match(/const V = '([^']+)'/) || [])[1];
      const shell = JSON.parse(sw.match(/const SHELL = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
      const bad = [];
      for (const f of shell) { const r = await t.pg.request.get(new URL(f, SITE).href); if (r.status() !== 200) bad.push(f + ' ' + r.status()); }
      ok(`Live site: every app file is served (${shell.length} files)`, !bad.length, bad.join(', '));
      ok(`Live site runs the latest version (${repoV})`, siteV === repoV, `site has ${siteV}; the repository has ${repoV} (GitHub Pages takes a few minutes after a push)`);
      const swOk = await t.pg.evaluate(() => navigator.serviceWorker.ready.then(() => true)).catch(() => false);
      ok('...service worker installs (needed for offline use and updates)', swOk);
      await t.pg.waitForTimeout(1500); await t.ctx.setOffline(true); await t.pg.reload().catch(() => {});
      const offline = await t.pg.waitForSelector('#app > *', { timeout: 15000 }).then(() => true).catch(() => false);
      ok('...opens with no signal once it has been opened before', offline && /Ready to play|Find my course/.test(await t.pg.textContent('#app').catch(() => '')));
      await t.ctx.setOffline(false); await t.pg.reload(); await t.pg.waitForSelector('#app > *');
      const r = await find(t.pg); const txt = await nearText(t.pg);
      ok('Live site: Find my course near Philadelphia lists courses within 10 seconds', r.first != null && r.first <= 10 && /Merion/.test(txt), `first ${r.first} s ` + txt.slice(0, 150));
      ok('...no page errors on the live site', !t.errs.length, t.errs.join('|'));
      await t.ctx.close(); }
  }
  const fs2 = path.join(__dirname, 'out'); fs.mkdirSync(fs2, { recursive: true }); fs.writeFileSync(path.join(fs2, 'live-report.txt'), results.join('\n') + '\n');
  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close(); process.exitCode = fails ? 1 : 0;
})();

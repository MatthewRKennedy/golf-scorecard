// Things that go wrong on a real phone: Google's redirect, the Sheet failing in every way, a full phone,
// a real app update arriving (and one arriving while the camera is open), and GPS that wobbles on a real course.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), { spawn, execSync } = require('child_process');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/RESIL/exec';
const ECHO = 'https://script.googleusercontent.com/macros/echo?user_content_key=abc&lib=xyz';
const AND = { viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true };
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 300))); if (!c) fails++; };
const GOOGLE_ERR = '<!DOCTYPE html><html><head><title>Error</title></head><body><div>Script function not found: doPost</div></body></html>';
const SIGNIN = '<!DOCTYPE html><html><head><title>Sign in - Google Accounts</title></head><body>Sign in to continue to Google Drive</body></html>';
(async () => {
  const br = await chromium.launch();
  // ---------- 1. the Sheet, behind a local server that behaves like Google's: the POST runs the script and answers
  //    302 to a second address, where the phone collects the result with a GET ----------
  { const backend = makeBackend('birdies', 'eagle123'); let mode = 'ok', posts = 0, echoDelay = 0, pending = null;

    const srv = http.createServer((q, s) => { let body = ''; q.on('data', d => body += d).on('end', async () => {
      const cors = { 'access-control-allow-origin': '*' };
      if (q.method === 'POST' && q.url.startsWith('/macros/s/')) {
        posts++;
        if (mode === 'drop') return q.socket.destroy();
        if (mode === 'html500') { s.writeHead(500, Object.assign({ 'content-type': 'text/html' }, cors)); return s.end(GOOGLE_ERR); }
        if (mode === 'signin') { s.writeHead(200, Object.assign({ 'content-type': 'text/html' }, cors)); return s.end(SIGNIN); }
        if (mode === 'nocors') { s.writeHead(302, { location: 'https://accounts.google.com/ServiceLogin' }); return s.end(); }
        pending = mode === 'busy' ? { ok: false, code: 'busy', error: 'the sheet is busy with another phone; try again in a moment' } : backend.post(body);
        s.writeHead(302, Object.assign({ location: 'http://127.0.0.1:8767/macros/echo?user_content_key=abc' }, cors)); return s.end();
      }
      if (echoDelay) await new Promise(z => setTimeout(z, echoDelay));
      s.writeHead(200, Object.assign({ 'content-type': 'application/json' }, cors)); s.end(JSON.stringify(pending));
    }); }).listen(8767);
    const ctx = await br.newContext({ ...AND, serviceWorkers: 'block' });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx); await ctx.route('https://accounts.google.com/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: SIGNIN }));
    await ctx.addInitScript(() => { if (!localStorage.getItem('gs.sync')) localStorage.setItem('gs.sync', JSON.stringify({ url: 'http://127.0.0.1:8767/macros/s/RESIL/exec', key: 'birdies', admin: 'eagle123', last: 0 })); });
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(BASE); await pg.waitForSelector('#app > *'); await pg.evaluate(() => syncNow(true));
    ok('talks to the Sheet through Google-style redirect (POST → 302 → GET)', await pg.evaluate(() => !S.sync.err && S.sync.role === 'admin') || await pg.evaluate(() => !S.sync.err && !!S.sync.last), await pg.evaluate(() => JSON.stringify(S.sync)));
    const dataRows = () => (backend.sheet('Data') ? Math.max(0, backend.sheet('Data').getLastRow() - 1) : 0);
    const makeRound = n => pg.evaluate(n => { const id = 'r' + n + '-' + Date.now(); S.rounds.unshift({ id, courseId: 'x', courseName: 'Maple', date: '2026-12-0' + n, tee: '', holes: [{ n: 1, par: 4, hcp: 1 }], players: [{ name: 'Dave', hcp: '5' }], s: [[4]], p: [[null]], fw: [[null]], bx: [[[]]], cur: 0, skins: { on: false }, updated: Date.now() }); S.outbox.push(id); save('rounds', 'outbox'); return id; }, n);
    await makeRound(1); await pg.evaluate(() => syncNow(true));
    ok('a finished round reaches the Sheet', dataRows() === 1 && await pg.evaluate(() => !S.outbox.length), dataRows() + ' ' + await pg.evaluate(() => S.sync.err));
    const MODES = [['html500', /sheet answered 500/], ['signin', /not the scorecard script/], ['nocors', /could not reach/], ['drop', /could not reach/], ['busy', /busy/]];
    for (const [m, want] of MODES) {
      mode = m; const id = await makeRound(2);
      await pg.evaluate(() => syncNow(true));
      const st = await pg.evaluate(id => ({ queued: S.outbox.includes(id), kept: S.rounds.some(r => r.id === id), err: S.sync.err, stored: JSON.parse(localStorage.getItem('gs.outbox')).includes(id) }), id);
      ok(`Sheet fails (${m}): the round stays on the phone and in the upload queue`, st.queued && st.kept && st.stored, JSON.stringify(st));
      ok(`...with a plain reason: "${st.err}"`, want.test(st.err || '') && !/Failed to fetch|TypeError|<html/i.test(st.err), st.err);
      mode = 'ok'; const before = dataRows();
      await pg.evaluate(() => { window.dispatchEvent(new Event('online')); });
      await pg.waitForFunction(id => !S.outbox.includes(id) && !S.sync.err, id, { timeout: 15000 }).catch(() => {});
      ok('...and goes up once the Sheet is back (exactly one new row)', dataRows() === before + 1 && await pg.evaluate(id => !S.outbox.includes(id), id), `rows ${before} → ${dataRows()}`);
    }
    // a slow Sheet (Google often takes several seconds): several triggers at once still send it once
    { echoDelay = 4000; const id = await makeRound(3), before = dataRows(), p0 = posts;
      await pg.evaluate(() => { syncNow(true); syncNow(true); window.dispatchEvent(new Event('online')); });
      await pg.waitForFunction(id => !S.outbox.includes(id), id, { timeout: 30000 }).catch(() => {});
      ok('slow Sheet + several sync triggers at once: one upload, one row', dataRows() === before + 1 && posts - p0 === 1, `posts ${posts - p0}, rows +${dataRows() - before}`); echoDelay = 0; }
    ok('...no page errors', !errs.length, errs.join('|'));
    await ctx.close(); srv.close(); }

  // ---------- 2. a full phone ----------
  { const ctx = await br.newContext({ ...AND, serviceWorkers: 'block' }); await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.on('dialog', d => d.accept());
    await pg.goto(BASE); await pg.waitForSelector('#app > *');
    await pg.evaluate(() => { const id = newManual(); S.courses[id].holes = S.courses[id].holes.slice(0, 9); save('courses'); });
    await pg.goto(BASE + '#setup'); await pg.waitForSelector('[data-a="begin"]'); await pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pg.click('[data-a="begin"]'); await pg.waitForSelector('.hh');
    for (let i = 0; i < 9; i++) { await pg.click('[data-a="set"][data-p="0"]'); if (i < 8) { await pg.click('[data-a="next"]'); await pg.waitForFunction(i => S.round.cur === i + 1, i); } }
    // storage fills up: saving the finished round fails
    await pg.evaluate(() => { window.__full = k => /gs\.rounds$/.test(k); const f0 = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__full(k)) { const e = new DOMException('quota', 'QuotaExceededError'); throw e; } return f0.call(this, k, v); }; });
    await pg.evaluate(() => finishRound()); await pg.waitForTimeout(300);
    const st = await pg.evaluate(() => ({ open: !!S.round, scores: S.round && S.round.s[0].join(), saved: JSON.parse(localStorage.getItem('gs.round') || 'null'), hist: S.rounds.length, toast: document.getElementById('toast').textContent }));
    ok('phone storage full when finishing: the round stays open with every score, and says why', st.open && st.scores === '4,4,4,4,4,4,4,4,4' && st.saved && st.hist === 0 && /storage is full/.test(st.toast), JSON.stringify(st));
    // storage full mid-round: scores still count on screen and a warning shows
    await pg.evaluate(() => { window.__full = k => /gs\.round$/.test(k); });
    await pg.goto(BASE + '#hole').catch(() => {}); await pg.waitForSelector('.hh');
    await pg.click('[data-a="inc"][data-p="0"]');
    const mid = await pg.evaluate(() => ({ s: S.round.s[0][S.round.cur], toast: document.getElementById('toast').textContent }));
    ok('storage full mid-round: the tap still counts on screen, with a warning', mid.s === 5 && /storage is full/.test(mid.toast), JSON.stringify(mid));
    await pg.evaluate(() => { window.__full = () => false; });
    await pg.evaluate(() => finishRound()); await pg.waitForFunction(() => !S.round, null, { timeout: 5000 }).catch(() => {});
    ok('...space freed: Finish saves it to History', await pg.evaluate(() => !S.round && S.rounds.length === 1 && JSON.parse(localStorage.getItem('gs.rounds')).length === 1));
    ok('...no page errors', !errs.length, errs.join('|')); await ctx.close(); }

  // ---------- 3. a real app update: new version served, phone picks it up ----------
  { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsupd-')), root = path.join(__dirname, '..');
    for (const f of ['index.html', 'app.css', 'sw.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png']) fs.copyFileSync(path.join(root, f), path.join(dir, f));
    for (const d of ['js', 'google-sheet']) { fs.mkdirSync(path.join(dir, d)); for (const f of fs.readdirSync(path.join(root, d))) fs.copyFileSync(path.join(root, d, f), path.join(dir, d, f)); }
    // served from this test on a free port, so a server left over from an earlier run can't answer instead
    const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.gs': 'text/plain', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
    const srv = http.createServer((q, s) => { const f = path.join(dir, decodeURIComponent(q.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end('not found'); }
      s.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); s.end(fs.readFileSync(f)); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const U = `http://localhost:${srv.address().port}/`, V0 = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8').match(/const V = '([^']+)'/)[1];
    const ctx = await br.newContext({ ...AND }); await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(U); await pg.waitForSelector('#app > *'); await pg.evaluate(() => navigator.serviceWorker.ready);
    await pg.reload(); await pg.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
    const c0 = await pg.evaluate(() => caches.keys());
    ok(`installed: version ${V0} cached for offline use`, c0.includes(V0), c0.join());
    // the owner pushes a change and bumps V
    const V1 = V0 + '-next';
    fs.writeFileSync(path.join(dir, 'sw.js'), fs.readFileSync(path.join(dir, 'sw.js'), 'utf8').replace(`'${V0}'`, `'${V1}'`));
    fs.appendFileSync(path.join(dir, 'js', 'app.js'), '\nwindow.__newBuild = true;\n');
    await pg.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
    await pg.waitForFunction(() => S.updateReady === true, null, { timeout: 15000 }).catch(() => {});
    ok('a new version is noticed while the app is open (no interruption mid-hole)', await pg.evaluate(() => S.updateReady === true && !window.__newBuild));
    await pg.evaluate(() => { location.hash = '#history'; }); await pg.waitForTimeout(200);
    await pg.evaluate(() => { location.hash = '#home'; }); await pg.waitForLoadState('load'); await pg.waitForFunction(() => window.__newBuild === true, null, { timeout: 10000 }).catch(() => {});
    const c1 = await pg.evaluate(() => caches.keys());
    ok('...going back to the home screen loads it; the old version is cleared out', await pg.evaluate(() => window.__newBuild === true) && c1.includes(V1) && !c1.includes(V0), c1.join());
    // the camera is open when an update is waiting: no reload, the photo isn't lost
    await pg.evaluate(() => { S.updateReady = true; S.picking = Date.now(); window.__marker = 1; Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await pg.waitForTimeout(800);
    ok('update waiting while the camera is open: the app is not reloaded under the photo', await pg.evaluate(() => window.__marker === 1).catch(() => false));
    await pg.evaluate(() => { S.picking = 0; S.scanning = true; document.dispatchEvent(new Event('visibilitychange')); }); await pg.waitForTimeout(800);
    ok('...nor while the photo is being read', await pg.evaluate(() => window.__marker === 1).catch(() => false));
    ok('...no page errors', !errs.length, errs.join('|'));
    await ctx.close(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }

  // ---------- 4. GPS wobble on a real course (Merion East, recorded from OpenStreetMap) ----------
  { const els = JSON.parse(require('./fixtures/overpass-course-merion.json').body).elements;
    const ctx = await br.newContext({ ...AND, serviceWorkers: 'block' }); const pg = await ctx.newPage(); await pg.goto(BASE); await pg.waitForSelector('#app > *');
    const res = await pg.evaluate(els => {
      const c = buildCourse({ id: 'way/225722010', name: 'Merion East', lat: 40.0, lon: -75.31 }, els); c.id = 'way/225722010'; S.courses[c.id] = c;
      const r = { courseId: c.id, holes: c.holes.map(h => ({ n: h.n, par: h.par })), cur: 0 };
      let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
      const jitter = (p, m) => [p[0] + gauss() * m / 110540, p[1] + gauss() * m / (111320 * Math.cos(p[0] * RAD))];
      const along = (g, t) => { const i = Math.min(g.length - 2, Math.floor(t * (g.length - 1))), f = t * (g.length - 1) - i; return [g[i][0] + (g[i + 1][0] - g[i][0]) * f, g[i][1] + (g[i + 1][1] - g[i][1]) * f]; };
      const out = {};
      for (const m of [5, 15, 30]) {
        let right = 0, n = 0, falseJumps = 0, earlyNext = 0; const slow = [];
        c.holes.forEach((h, hi) => {
          if (!h.geom) return;
          for (let k = 0; k < 40; k++) { const fix = jitter(along(h.geom, 0.1 + 0.8 * k / 39), m); n++; if (holeAt(r, fix) === hi) right++; }
          // a golfer standing still on this hole's fairway for 60 fixes: does the app ever see two wrong-hole fixes in a row?
          // (anywhere along it, including the green once the hole is done), using the app's own rule for how many readings it needs
          r.cur = hi;
          for (const t of [0.3, 0.6, 0.97]) { let last = -2, run = 0; for (let k = 0; k < 60; k++) { const i = holeAt(r, jitter(along(h.geom, t), m)); run = i === last ? run + 1 : 1; last = i; if (i >= 0 && i !== hi && run === gpsNeed(r, i)) { if (i !== hi + 1) falseJumps++; else if (t < 0.9) earlyNext++; } } }
          // walking onto the next tee: how many readings until the app knows (it needs gpsNeed in a row)
          const nx = c.holes[hi + 1]; if (nx && nx.geom) { let last = -2, run = 0, k = 0; for (; k < 30; k++) { const i = holeAt(r, jitter(nx.geom[0], m)); run = i === last ? run + 1 : 1; last = i; if (i === hi + 1 && run >= gpsNeed(r, i)) break; } slow.push(k + 1); }
        });
        slow.sort((a, b) => a - b);
        out[m] = { pct: Math.round(100 * right / n), falseJumps, earlyNext, nextTeeReadings: slow[Math.floor(slow.length / 2)], nextTeeWorst: slow[slow.length - 1] };
      }
      return out;
    }, els);
    console.log('INFO GPS on Merion East: ' + JSON.stringify(res));
    ok('GPS within 5 m: the right hole almost every time (≥ 97%)', res[5].pct >= 97, JSON.stringify(res[5]));
    ok('GPS wobbling 15 m (typical phone): right hole ≥ 90%', res[15].pct >= 90, JSON.stringify(res[15]));
    ok('GPS wobbling 30 m (trees, bad signal): right hole ≥ 70% of single readings', res[30].pct >= 70, JSON.stringify(res[30]));
    ok('standing on a hole with 15 m wobble (fairway, green): never moves you to, or offers, a wrong hole', res[15].falseJumps === 0, JSON.stringify(res[15]));
    ok('...nor jumps ahead to the next hole from the fairway', res[15].earlyNext === 0, JSON.stringify(res[15]));
    ok('...even with 30 m wobble, at most a rare offer (≤ 2 in 54 minutes of standing)', res[30].falseJumps <= 2, JSON.stringify(res[30]));
    ok('walking onto the next tee: recognised in about 3 readings (15 m wobble; worst tee ≤ 15)', res[15].nextTeeReadings <= 3 && res[15].nextTeeWorst <= 15, JSON.stringify(res[15]));
    await ctx.close(); }
  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close(); process.exitCode = fails ? 1 : 0;
})();

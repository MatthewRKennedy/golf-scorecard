// Monkey test: thousands of random taps and inputs on every screen, from several starting states.
// Fails on any JS error, any "NaN"/"undefined"/"[object" shown on screen, or round data that stops being well-formed.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/';
const STEPS = +(process.argv[2] || 1500), SEEDS = (process.argv[3] || '1,2,3,4').split(',').map(Number);
const lat0 = 40.0, lon0 = -75.0, mLat = 1 / 110540, mLon = 1 / (111320 * Math.cos(lat0 * Math.PI / 180));
const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4];
const holes = PARS.map((p, i) => ({ type: 'way', id: 1000 + i, tags: { golf: 'hole', ref: String(i + 1), par: String(p), handicap: String(((i * 7) % 18) + 1) }, geometry: [[0, 0], [0, 300]].map(([dx, dy]) => ({ lat: lat0 + (Math.floor(i / 6) * 600 + dy) * mLat, lon: lon0 + ((i % 6) * 120 + dx) * mLon })) }));
const course = { type: 'way', id: 555, tags: { leisure: 'golf_course', name: 'Monkey Hills' }, center: { lat: lat0 + 0.004, lon: lon0 + 0.003 } };
const problems = [];

async function run(seed) {
  let s = seed * 9973; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, pick = a => a[Math.floor(rnd() * a.length)];
  const backend = makeBackend('birdies', 'eagle123');
  backend.net.handler = (url, o) => url.includes('anthropic') ? { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Monkey roast.' }] }) } : { code: 500, text: '' };
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, geolocation: { latitude: lat0 + 3 * mLat, longitude: lon0 + 2 * mLon }, permissions: ['geolocation'], colorScheme: seed % 2 ? 'dark' : 'light' });
  await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
  await ctx.route('**/api/interpreter', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ elements: decodeURIComponent(r.request().postData() || '').includes('is_in') ? [course] : [course, ...holes] }) }));
  await ctx.route('**/nominatim**', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify([{ lat: String(lat0), lon: String(lon0), display_name: 'Monkey Hills, Somewhere', osm_type: 'way', osm_id: 555, name: 'Monkey Hills' }]) }));
  await ctx.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(backend.post(r.request().postData())) }));
  await ctx.route('https://docs.google.com/**', r => r.abort());
  await ctx.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () { setTimeout(() => this.dispatchEvent(new Event('ended')), 50); return Promise.resolve(); };
    if (window.speechSynthesis) speechSynthesis.speak = u => setTimeout(() => u.onend && u.onend(), 30);
    navigator.share = async () => {}; navigator.canShare = () => true;
    try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } }); } catch (e) { }
    window.open = () => null;
  });
  const pg = await ctx.newPage(); pg.setDefaultTimeout(1500); const errs = [];
  pg.on('pageerror', e => errs.push(e.message + ' @ ' + (e.stack || '').split('\n')[1]));
  pg.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|ERR_INTERNET|net::|404|Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); });
  pg.on('dialog', d => { errs.push('native dialog: ' + d.message()); d.dismiss(); });
  pg.on('popup', p => p.close());
  await pg.goto(BASE); await pg.waitForSelector('#app');
  // half the seeds start connected to the sheet as admin, one as a viewer
  if (seed % 4 === 1) await pg.evaluate(() => { Object.assign(S.sync, { url: 'https://script.google.com/macros/s/X/exec', key: 'birdies', admin: 'eagle123' }); save('sync'); });
  if (seed % 4 === 3) await pg.evaluate(() => { Object.assign(S.sync, { url: 'https://script.google.com/macros/s/X/exec', key: 'birdies', admin: '' }); save('sync'); });
  await pg.reload();
  const hashes = ['home', 'history', 'players', 'courses', 'trends', 'season', 'sync', 'card', 'hole', 'strokes', 'setup', 'find', 'edit'];
  for (let k = 0; k < STEPS; k++) {
    try {
      if (rnd() < 0.04) { await pg.goto(BASE + '#' + pick(hashes)); }
      else if (rnd() < 0.01) { await pg.goBack().catch(() => {}); }
      else if (rnd() < 0.01) { await pg.reload(); }
      else {
        const modal = await pg.isVisible('#modal:not([hidden])').catch(() => false);
        const sel = modal ? '#modal button' : '#app [data-a]:not([disabled]), #app input:not([readonly]), #app textarea, #app select, #app summary, #app form button';
        const els = await pg.$$(sel); if (!els.length) { await pg.goto(BASE + '#home'); continue; }
        const el = pick(els), tag = await el.evaluate(e => e.tagName + ':' + (e.type || '') + ':' + (e.dataset.a || e.id || ''));
        if (tag.startsWith('INPUT') || tag.startsWith('TEXTAREA')) {
          const v = pick(['', '0', '5', '12', '-3', '54', '4.5', '1e9', 'abc', '<b>x</b>', '99999', ' 7 ', 'José O\'Neil', '$2.50', '=1+1']);
          await el.fill(v).catch(() => {}); if (rnd() < 0.4) await el.press('Enter').catch(() => {});
        } else if (tag.startsWith('SELECT')) {
          const opts = await el.$$eval('option', o => o.map(x => x.value)); if (opts.length) await el.selectOption(pick(opts)).catch(() => {});
        } else {
          if (/delround|unsync|adminout|clearkeys|clearscorer/.test(tag) && rnd() < 0.7) continue; // keep some history around
          await el.click({ timeout: 1500 }).catch(() => {});
        }
      }
      if (k % 25 === 0) await pg.waitForTimeout(60);
      if (k % 10 === 0) {
        const bad = await pg.evaluate(() => {
          const out = [], app = document.getElementById('app'); if (!app) return out; const txt = app.innerText;
          const m = txt.match(/.{0,30}(\bNaN\b|\bundefined\b|\[object |Infinity).{0,30}/); if (m) out.push('shown: ' + m[0].replace(/\s+/g, ' '));
          const chk = (r, w) => { if (!r) return; const n = r.holes.length;
            if (!r.players.length || r.s.length !== r.players.length || r.s.some(x => x.length !== n)) out.push(w + ': score grid shape');
            if (r.s.flat().some(v => v != null && !(Number.isInteger(v) && v >= 1 && v <= 30))) out.push(w + ': bad score ' + JSON.stringify(r.s.flat().filter(v => v != null && !(Number.isInteger(v) && v >= 1)).slice(0, 3)));
            if (r.cur < 0 || r.cur >= n) out.push(w + ': cur out of range ' + r.cur);
            if (['bx', 'fw', 'p'].some(k => r[k] && (r[k].length !== r.players.length || r[k].some(x => x.length !== n)))) out.push(w + ': side grid shape');
            const m = roundMoney(r); if (m && Math.abs(m.reduce((a, b) => a + b, 0)) > 0.011) out.push(w + ': money not zero-sum ' + m); };
          chk(S.round, 'round'); S.rounds.slice(0, 5).forEach(r => chk(r, 'past ' + r.id));
          return out;
        });
        if (bad.length) { const h = await pg.evaluate(() => location.hash); bad.forEach(b => errs.push(b + ' [' + h + ']')); }
      }
    } catch (e) { if (!/Target closed|Execution context was destroyed|navigation/.test(e.message)) errs.push('driver: ' + e.message.split('\n')[0]); }
  }
  const stats = await pg.evaluate(() => ({ rounds: S.rounds.length, inRound: !!S.round, roster: S.roster.length, hash: location.hash }));
  await br.close();
  const uniq = [...new Set(errs)];
  console.log(`seed ${seed}: ${STEPS} actions, ${uniq.length} distinct problems`, JSON.stringify(stats));
  uniq.slice(0, 15).forEach(e => console.log('   ', e));
  problems.push(...uniq.map(u => seed + ': ' + u));
}
(async () => { for (const s of SEEDS) await run(s); console.log(problems.length ? 'PROBLEMS FOUND' : 'CLEAN'); })();

// Big-history performance: N rounds of 4 players with roasts, then time every screen and the storage/sync sizes.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', N = +(process.argv[2] || 400);
(async () => {
  const br = await chromium.launch(), ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
  const backend = makeBackend('birdies', 'eagle123'); let reqs = 0, bytesUp = 0, maxReq = 0;
  await ctx.route('https://script.google.com/**', r => { const b = r.request().postData() || ''; reqs++; bytesUp += b.length; maxReq = Math.max(maxReq, b.length); r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(backend.post(b)) }); });
  const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(BASE); await pg.waitForSelector('#app');
  await pg.evaluate(N => {
    const names = ['Al', 'Bo', 'Cy', 'Di', 'Ed', 'Fu'], courses = ['way/1', 'way/2', 'way/3', 'way/4'];
    courses.forEach((id, k) => { S.courses[id] = { id, name: 'Course ' + k, holes: Array.from({ length: 18 }, (_, i) => ({ n: i + 1, par: [4, 5, 3][i % 3], hcp: i + 1, m: { white: 300 + i }, lenM: 300 })), tees: ['white'], rating: { white: { cr: 71, slope: 125 } }, mapped: 18, missing: 0 }; });
    const rnd = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(7);
    S.rounds = [];
    for (let k = 0; k < N; k++) {
      const ps = names.slice(k % 3, (k % 3) + 4), d = new Date(2023, 0, 1 + Math.floor(k * 1095 / N));
      const holes = S.courses[courses[k % 4]].holes.map(h => ({ n: h.n, par: h.par, hcp: h.hcp, len: 300 }));
      const r = { id: 'p' + k, courseId: courses[k % 4], courseName: 'Course ' + (k % 4), date: d.toISOString().slice(0, 10), tee: 'white', holes,
        players: ps.map((n, i) => ({ name: n, hcp: String(5 + i * 4), strokes: String(i * 4) })), s: ps.map(() => holes.map(h => h.par + Math.floor(rnd() * 4) - 1)),
        p: ps.map(() => holes.map(() => 1 + Math.floor(rnd() * 3))), fw: ps.map(() => holes.map(() => rnd() > .5)), bx: ps.map(() => holes.map(() => rnd() > .95 ? ['Sandy'] : [])),
        cur: 17, stats: true, updated: Date.now() - (N - k) * 1000, rating: { cr: 71, slope: 125 }, skins: { on: true, net: true, carry: true, birdie: true, value: '2', types: ['Sandy'] },
        side: { nassau: '5', ctp: '1', presses: [], ctpWin: { 2: 1 } },
        recap: { text: 'Roast '.repeat(80), narrator: 'preacher', ai: true, audio: true, at: 1 }, hr: Object.fromEntries(holes.map((_, i) => [i, { text: 'Hole roast '.repeat(8), narrator: 'preacher', ai: true, audio: false, at: 1 }])) };
      S.rounds.push(r);
    }
    sortRounds(); rosterSync(); save('rounds', 'courses', 'roster');
  }, N);
  const size = await pg.evaluate(() => { let t = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); t += k.length + localStorage.getItem(k).length; } return { total: t, rounds: localStorage.getItem('gs.rounds').length }; });
  console.log(`${N} rounds: localStorage ${(size.total / 1e6).toFixed(2)}M chars (rounds ${(size.rounds / 1e6).toFixed(2)}M) of ~5.2M`);
  const time = async (hash, sel) => { const t0 = Date.now(); await pg.goto(BASE + '#' + hash); await pg.waitForSelector(sel); const t1 = Date.now(); const inner = await pg.evaluate(h => { const v = h.split('-')[0], a = h.includes('-') ? decodeURIComponent(h.slice(h.indexOf('-') + 1)) : ''; const t = performance.now(); (views[v])(a); return performance.now() - t; }, hash); return { hash, load: t1 - t0, render: Math.round(inner) }; };
  const rows = [];
  for (const [h, s] of [['home', '.list'], ['history', '#app h1'], ['players', '#app h1'], ['player-al', '#app h1'], ['courses', '#app h1'], ['course-way%2F1', '#app h1'], ['trends', '#app h1'], ['season', '#app h1'], ['card-p5', 'table.card']]) rows.push(await time(h, s));
  rows.forEach(r => console.log(`  ${r.hash.padEnd(16)} page load ${String(r.load).padStart(5)} ms · screen render ${String(r.render).padStart(4)} ms`));
  // roast facts for a pre-round and a season roast over the whole history
  const f = await pg.evaluate(() => { const t = performance.now(); const r = Object.assign(JSON.parse(JSON.stringify(S.rounds[0])), { id: 'new' }); const pf = preFacts(r); SEA.year = 'all'; SEA.month = ''; const rs = seasonRounds(), sf = seasonFacts(rs, seasonTable(rs)), lr = localSeason(sf); return { ms: Math.round(performance.now() - t), pre: JSON.stringify(pf).length, season: JSON.stringify(sf).length, lr: lr.length }; });
  console.log(`  pre-round + season facts ${f.ms} ms · sizes ${f.pre} / ${f.season} chars (server limit 30000), local season roast ${f.lr} chars`);
  // first admin connect: the whole history uploads in pieces
  const t0 = Date.now();
  await pg.evaluate(() => connect('https://script.google.com/macros/s/PERF/exec', 'birdies', 'eagle123'));
  const st = await pg.evaluate(() => ({ err: S.sync.err, outbox: S.outbox.length, rounds: S.rounds.length }));
  console.log(`  first upload: ${Date.now() - t0} ms, ${reqs} requests, ${(bytesUp / 1e6).toFixed(2)} MB up, biggest request ${(maxReq / 1e3).toFixed(0)} KB · err "${st.err}" outbox ${st.outbox} · sheet rounds ${backend.sheets.find(s => s.name === 'Data').rows.length - 1}`);
  reqs = 0; const t1 = Date.now(); await pg.evaluate(() => syncNow(true)); console.log(`  a normal sync afterwards: ${Date.now() - t1} ms, ${reqs} request(s)`);
  console.log('page errors', errs);
  // limits: a phone is roughly 4x slower than this machine, so 400 ms here is about 1.5 s in the hand
  const bad = [];
  rows.forEach(r => { if (r.render > 400) bad.push(`${r.hash} took ${r.render} ms to draw`); if (r.load > 3000) bad.push(`${r.hash} took ${r.load} ms to open`); });
  if (f.ms > 1000) bad.push(`roast facts took ${f.ms} ms`);
  if (st.err || st.outbox) bad.push(`first upload left an error "${st.err}" and ${st.outbox} rounds waiting`);
  if (errs.length) bad.push('page errors: ' + errs.join(' | '));
  bad.forEach(b => console.log('FAIL ' + b));
  console.log(bad.length ? 'SOME FAILED' : 'PASS all screens within limits');
  await br.close();
})();

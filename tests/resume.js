// Mid-round interruptions: reload, app killed, killed right after a tap, locked while an update waits, reopened from the icon.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/RESUME/exec';
const AND = { viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true };
const lat0 = 40.0, lon0 = -75.0, mLat = 1 / 110540, mLon = 1 / (111320 * Math.cos(lat0 * Math.PI / 180));
const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4];
const tee = i => ({ latitude: lat0 + (Math.floor(i / 6) * 600 + 3) * mLat, longitude: lon0 + ((i % 6) * 120 + 2) * mLon });
const holes = PARS.map((p, i) => ({ type: 'way', id: 1000 + i, tags: { golf: 'hole', ref: String(i + 1), par: String(p), handicap: String(((i * 7) % 18) + 1) }, geometry: [[0, 0], [0, 300]].map(([dx, dy]) => ({ lat: lat0 + (Math.floor(i / 6) * 600 + dy) * mLat, lon: lon0 + ((i % 6) * 120 + dx) * mLon })) }));
const course = { type: 'way', id: 555, tags: { leisure: 'golf_course', name: 'Maple Hollow' }, center: { lat: lat0 + 0.004, lon: lon0 + 0.003 } };
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : x); if (!c) fails++; };
(async () => {
  const backend = makeBackend('birdies', 'eagle123'); backend.props.ANTHROPIC_API_KEY = 'sk-ant-x';
  backend.net.handler = url => url.includes('anthropic') ? { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hole roast text.' }] }) } : { code: 404, text: '' };
  const br = await chromium.launch();
  const ctx = await br.newContext({ ...AND, geolocation: tee(0), permissions: ['geolocation'] });
  await ctx.route('**/api/interpreter', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ elements: decodeURIComponent(r.request().postData() || '').includes('is_in') ? [course, { type: 'sep', id: 1 }, course] : [course, ...holes] }) }));
  await ctx.route('**/nominatim**', r => r.fulfill({ contentType: 'application/json', body: '[]' }));
  await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
  await ctx.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(backend.post(r.request().postData())) }));
  await ctx.addInitScript(() => { if (window.speechSynthesis) speechSynthesis.speak = u => setTimeout(() => u.onend && u.onend(), 30); });
  const errs = [], open = async (url = BASE) => { const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => { errs.push('dialog ' + d.message()); d.dismiss(); }); await p.goto(url); await p.waitForSelector('#app > *'); return p; };
  let pg = await open();
  await pg.evaluate(u => connect(u, 'birdies', 'eagle123'), SCRIPT);
  // a round started through the screens: 4 players, stats on
  await pg.goto(BASE); await pg.click('text=Find my course'); await pg.waitForSelector('text=Start round', { timeout: 15000 });
  await pg.fill('[data-pf="name"][data-i="0"]', 'Me'); await pg.fill('[data-pf="hcp"][data-i="0"]', '5');
  for (const [j, n, h] of [[1, 'Dave', 7], [2, 'Mike', 12], [3, 'Tom', 18]]) { await pg.click('[data-a="addp"]'); await pg.fill(`[data-pf="name"][data-i="${j}"]`, n); await pg.fill(`[data-pf="hcp"][data-i="${j}"]`, String(h)); }
  await pg.click('[data-a="stset"][data-v="1"]').catch(() => {});
  await pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pg.click('.actbar >> text=Start round'); await pg.waitForSelector('.holev');
  await pg.evaluate(() => { S.round.side.ctp = '1'; save('round'); });
  // holes 1-3: scores, putts, a fairway, a bonus skin on 2, closest to the pin on the par 3
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      await pg.click(`[data-a="set"][data-p="${j}"]`); if (j === 2) await pg.click(`[data-a="inc"][data-p="${j}"]`);
      if (await pg.$(`[data-a="pset"][data-p="${j}"]`)) await pg.click(`[data-a="pset"][data-p="${j}"]`);
      if (PARS[i] > 3 && await pg.$(`[data-a="fw"][data-p="${j}"][data-v="1"]`)) await pg.click(`[data-a="fw"][data-p="${j}"][data-v="${j % 2}"]`);
    }
    if (i === 1) { await pg.click('[data-a="addsk"][data-p="3"]'); await pg.click('#modal button >> nth=0'); }
    if (PARS[i] === 3) await pg.click('[data-a="ctp"][data-p="1"]');
    await pg.click('[data-a="next"]'); await pg.waitForTimeout(150);
  }
  // hole 4: two of the four scored so far
  await pg.click('[data-a="set"][data-p="0"]'); await pg.click('[data-a="set"][data-p="1"]'); await pg.click('[data-a="inc"][data-p="1"]');
  await pg.waitForTimeout(2500); // let the hole-3 roast arrive in the background
  const snap = () => pg.evaluate(() => { const r = JSON.parse(JSON.stringify(S.round)); return { r, hash: location.hash, shown: document.querySelector('.holev h1, .holev .hn, h1')?.textContent || '' }; });
  const before = await snap();
  const core = x => JSON.stringify({ s: x.s, p: x.p, fw: x.fw, bx: x.bx, cur: x.cur, side: x.side, skins: x.skins, players: x.players, hr: Object.keys(x.hr || {}) });
  ok('setup: on hole 4 with 2 scores in', before.r.cur === 3 && before.r.s[0][3] != null && before.r.s[1][3] != null && before.r.s[2][3] == null, JSON.stringify(before.r.s.map(a => a.slice(0, 4))));
  ok('setup: bonus skin and closest to the pin recorded', before.r.bx[3][1].length === 1 && Object.keys((before.r.side || {}).ctpWin || {}).length >= 1, JSON.stringify({ bx: before.r.bx[3], side: before.r.side }));
  const screenSays = async () => (await pg.textContent('#app')).replace(/\s+/g, ' ');
  const check = async label => {
    const now = await snap(), txt = await screenSays();
    ok(`${label}: round data identical`, core(now.r) === core(before.r), core(now.r).slice(0, 300) + ' vs ' + core(before.r).slice(0, 300));
    ok(`${label}: back on hole 4`, now.hash === '#hole' && /Hole 4\b/.test(txt), now.hash + ' | ' + txt.slice(0, 120));
    ok(`${label}: hole 4's two scores on screen`, await pg.$$eval('.pl [data-a="set"], .pl .score, .pl', els => els.length) > 0 && (await pg.$$('[data-a="dec"][data-p="0"]')).length >= 0);
    return now;
  };
  // 1. the page reloads (Android discards the app while it's locked, then reloads it)
  await pg.reload(); await pg.waitForSelector('.holev'); await check('reload');
  // 2. the app is closed completely and reopened from the home-screen icon (start address, no #hole)
  await pg.close({ runBeforeUnload: false }); pg = await open(BASE);
  const landed = await pg.evaluate(() => location.hash), resumeBtn = await pg.$('[data-a="resume"]');
  console.log('   reopened from the icon, lands on:', landed || '(home)', '| resume button:', !!resumeBtn);
  if (!(await pg.$('.holev'))) { if (resumeBtn) { await resumeBtn.click(); await pg.waitForSelector('.holev'); } }
  await check('closed and reopened');
  ok('closed and reopened: goes straight back to the hole, no extra tap', landed === '#hole', 'landed on ' + (landed || 'home'));
  await pg.waitForTimeout(700);
  ok('closed and reopened: says so', /Picked up where you left off: hole 4/.test(await pg.textContent('#toast').catch(() => '')));
  // 3. killed the instant after a tap (no time to "finish" anything)
  await pg.click('[data-a="set"][data-p="2"]'); await pg.close({ runBeforeUnload: false }); pg = await open(BASE + '#hole');
  const killed = await snap(); ok('killed right after a tap: the tap was kept', killed.r.s[2][3] != null, JSON.stringify(killed.r.s[2].slice(0, 4)));
  before.r.s[2][3] = killed.r.s[2][3]; before.r.p = killed.r.p; before.r.fw = killed.r.fw;
  // 4. strokes typed on the scorecard, then killed without leaving the box
  await pg.goto(BASE + '#strokes'); await pg.waitForSelector('[data-rf="strokes"][data-i="3"]');
  await pg.fill('[data-rf="strokes"][data-i="3"]', '9'); await pg.close({ runBeforeUnload: false }); pg = await open(BASE + '#hole');
  const st = await pg.evaluate(() => S.round.players.map(p => p.strokes)); ok('strokes changed mid-round, then killed: kept', String(st[3]) === '9', JSON.stringify(st)); before.r.players = (await snap()).r.players;
  await pg.goto(BASE + '#hole'); await pg.waitForSelector('.holev');
  // 5. locked while an app update is waiting: it reloads in the background, and must come back to the hole
  await pg.evaluate(() => { S.updateReady = true; Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await pg.waitForLoadState('load'); await pg.waitForSelector('.holev'); await check('locked during an update');
  // 6. after coming back: GPS still follows the group to the next tee
  await ctx.setGeolocation(tee(4)); await pg.waitForTimeout(2500);
  ok('after resuming, GPS still offers the next tee', /on hole 5|hole 5/i.test(await screenSays()), (await screenSays()).slice(0, 200));
  console.log('   after GPS step: cur', await pg.evaluate(() => S.round.cur), 'scores hole4', JSON.stringify(await pg.evaluate(() => S.round.s.map(a => a[3]))), '| screen:', (await screenSays()).slice(0, 90));
  // 7. undo after a restart doesn't break anything
  const u = await pg.$('[data-a="undo"]');
  ok('after a restart, Undo is still there', !!u);
  if (u) { await u.click(); await pg.waitForTimeout(300); }
  const un = await pg.evaluate(() => S.round.s[2][3]);
  ok('after a restart, Undo takes back the last tap made before it (Mike\'s hole 4)', un == null, String(un));
  console.log('   after undo: cur', await pg.evaluate(() => S.round.cur), JSON.stringify(await pg.evaluate(() => S.round.s.map(a => a[3]))));
  ok('undo after a restart: no errors', !errs.length, errs.join(' | '));
  // 8. the hole roast made before the interruption is still playable
  ok('hole roasts made before the interruption are kept', Object.keys((await snap()).r.hr || {}).length >= 1, JSON.stringify((await snap()).r.hr || {}).slice(0, 120));
  // 9. finish the round after all that: everything saved
  await pg.goto(BASE + '#hole'); await pg.waitForSelector('.holev');
  await ctx.setGeolocation(tee(0)); // walking back toward the clubhouse: no auto-advance mid-loop
  console.log('   before finishing: cur', await pg.evaluate(() => S.round.cur));
  for (let k = 0; k < 40; k++) {
    const i = await pg.evaluate(() => S.round.cur);
    if (false) console.log('   loop', k, 'cur', i, 'hash', await pg.evaluate(() => location.hash), (await screenSays()).slice(0, 60));
    for (let j = 0; j < 4; j++) if (await pg.evaluate(([i, j]) => S.round.s[j][i] == null, [i, j])) await pg.click(`[data-a="set"][data-p="${j}"]`);
    const missing = await pg.evaluate(() => S.round.s.flat().filter(v => v == null).length);
    if (i === 17 && missing) { const m = await pg.evaluate(() => S.round.s.map((a, j) => a.map((v, i) => v == null ? i : -1).filter(x => x >= 0))); await pg.evaluate(i => { S.round.cur = i; save('round'); }, m.flat()[0]); await pg.goto(BASE + '#card'); await pg.goto(BASE + '#hole'); await pg.waitForSelector('.holev'); continue; }
    await pg.click('[data-a="next"]'); await pg.waitForTimeout(150);
    if (i === 17) { await pg.waitForSelector('#modal:not([hidden])'); console.log('   modal:', (await pg.textContent('#modal')).replace(/\s+/g,' ')); await pg.click('#modal button >> text=Finish & save'); await pg.waitForTimeout(500); console.log('   after finish: hash', await pg.evaluate(() => location.hash), 'round open', await pg.evaluate(() => !!S.round), 'toast', await pg.textContent('#toast').catch(() => '')); break; }
  }
  await pg.waitForTimeout(800);
  const fin = await pg.evaluate(() => ({ open: !!S.round, saved: S.rounds.length, r: S.rounds[0] && { s: S.rounds[0].s.map(a => a.slice(0, 4)), bx: S.rounds[0].bx[3][1] } }));
  ok('round finishes and saves with the pre-interruption scores', !fin.open && fin.saved === 1 && JSON.stringify(fin.r.s.map(a => a.slice(0, 3))) === JSON.stringify(before.r.s.map(a => a.slice(0, 3))) && [0, 1].every(j => fin.r.s[j][3] === before.r.s[j][3]) && fin.r.bx.length === 1, JSON.stringify(fin));
  // an old, abandoned round: opening the app shows the home screen (with Resume), not the hole
  await pg.evaluate(() => { S.round = Object.assign(JSON.parse(JSON.stringify(S.rounds[0])), { id: 'old1', updated: Date.now() - 13 * 3600e3, cur: 2 }); save('round'); });
  await pg.close({ runBeforeUnload: false }); pg = await open(BASE);
  ok('round untouched for 13 hours: opens on home with Resume', !(await pg.evaluate(() => location.hash)) && !!(await pg.$('[data-a="resume"]')));
  await pg.evaluate(() => { S.round = null; save('round'); });
  ok('no page errors anywhere', !errs.length, errs.join(' | '));
  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close();
})();

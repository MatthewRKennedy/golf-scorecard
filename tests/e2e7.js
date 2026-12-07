// Regression tests for the bugs fixed in this pass (client side).
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
const res = []; const ok = (n, c, x = '') => res.push([c ? 'PASS' : 'FAIL', n, x]);
(async () => {
  const backend = makeBackend('birdies', 'eagle123');
  let hold = null; // lets the test pause the sheet mid-request
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true });
  await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
  await ctx.route('https://script.google.com/**', async r => { const body = r.request().postData(); if (hold) await hold; r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(backend.post(body)) }); });
  const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(BASE); await pg.waitForSelector('text=Find my course');
  const mkRound = `(id, n, scores) => ({ id, courseId: 'c1', courseName: 'Test GC', date: '2026-11-0' + (id.length % 9 + 1), tee: '', holes: Array.from({ length: n }, (_, i) => ({ n: i + 1, par: 4, hcp: i + 1 })),
    players: [{ name: 'Al', hcp: '4', strokes: '0' }, { name: 'Bo', hcp: '10', strokes: '6' }], s: scores, p: scores.map(s => s.map(() => null)), bx: scores.map(s => s.map(() => [])), fw: scores.map(s => s.map(() => null)),
    cur: 0, skins: { on: true, carry: true, birdie: false, value: '1', net: true, types: ['Sandy'] }, updated: Date.now() })`;

  // 1. finishing with one missing score warns and offers to go back
  await pg.evaluate(f => { const mk = eval(f); S.round = mk('fin1', 4, [[4, 4, 4, 4], [5, null, 4, 4]]); save('round'); }, mkRound);
  await pg.goto(BASE + '#card'); await pg.click('text=Finish & save round'); await pg.waitForSelector('#modal');
  const msg = await pg.locator('#modal').innerText();
  ok('warns about the hole missing a score', /Missing scores: hole 2 \(Bo\)/.test(msg) && /Skins stop/.test(msg), msg.replace(/\s+/g, ' '));
  await pg.click('#modal >> text=Cancel').catch(() => pg.keyboard.press('Escape')); await pg.waitForTimeout(300);
  ok('cancel goes to the hole that needs a score', (await pg.evaluate(() => location.hash + ' ' + S.round.cur)) === '#hole 1');

  // 2. 9-hole setup: strokes halved, and switching nines/18 recomputes
  await pg.evaluate(() => { S.round = null; save('round'); const holes = Array.from({ length: 18 }, (_, i) => ({ n: i + 1, par: 4, hcp: i + 1, m: {} }));
    S.courses.c9 = { id: 'c9', name: 'Nine Test', holes, tees: [], manual: true }; S.setup = { courseId: 'c9', span: '0', tee: '', players: [{ name: 'Al', hcp: '4' }, { name: 'Bo', hcp: '13' }], skins: { on: true, carry: true, birdie: true, value: '1', types: 'Sandy' } }; autoStrokes(S.setup.players); save('setup', 'courses', 'round'); });
  await pg.goto(BASE + '#setup'); await pg.waitForSelector('[data-pf="strokes"]');
  ok('front 9: 9-stroke gap becomes 5 (rounded)', (await pg.$$eval('[data-pf="strokes"]', e => e.map(x => x.value))).join() === '0,5');
  const sp = await pg.$$eval('[data-a="span"]', e => e.map(x => x.dataset.v));
  const full = sp.find(v => v.includes(','));
  if (full) { await pg.click(`[data-a="span"][data-v="${full}"]`); ok('switching to 18 gives the full 9 strokes', (await pg.$$eval('[data-pf="strokes"]', e => e.map(x => x.value))).join() === '0,9'); }

  // 3. renaming a player to a removed player's name brings that player back, no duplicate
  await pg.evaluate(() => { S.roster = [{ key: 'al', name: 'Al', official: '' }, { key: 'alan', name: 'Alan', official: '', removed: true }]; S.rounds = []; save('roster', 'rounds'); });
  await pg.evaluate(() => renamePlayer('al', 'Alan')); await pg.waitForTimeout(200);
  const ro = await pg.evaluate(() => S.roster.map(p => p.key + (p.removed ? '(removed)' : '')).join());
  ok('rename onto a removed name revives it (no duplicate)', ro === 'al(removed),alan', ro);

  // 4. a round edited while its upload is in flight stays queued
  await pg.evaluate(f => { const mk = eval(f); const r = mk('race1', 2, [[4, 4], [4, 5]]); S.rounds = [r]; S.outbox = ['race1']; S.sync = Object.assign(S.sync, { url: 'https://script.google.com/macros/s/FAKEID/exec', key: 'birdies', admin: 'eagle123' }); save('rounds', 'outbox', 'sync'); }, mkRound);
  let release; hold = new Promise(r => release = r);
  const p = pg.evaluate(() => syncNow(true));
  await pg.waitForTimeout(300);
  await pg.evaluate(() => { const r = S.rounds[0]; r.s[0][0] = 3; r.updated = Date.now() + 5; save('rounds'); });
  release(); hold = null; await p;
  ok('edit made during upload stays queued', (await pg.evaluate(() => S.outbox.join())) === 'race1');
  await pg.evaluate(() => syncNow(true));
  const stored = JSON.parse(backend.sheets.find(s => s.name === 'Data').rows[1][2]);
  ok('next sync sends the edit', stored.s[0][0] === 3 && (await pg.evaluate(() => S.outbox.length)) === 0);

  // 5. another take of the roast: the old take's audio is never played for the new words
  const keys = await pg.evaluate(() => { const r = S.rounds[0]; return [takeKey(r.id, 1), takeKey(r.id, 2)]; });
  ok('each take has its own audio key', keys[0] !== keys[1], keys.join(' '));

  // 6. bonus skin lands on the hole it was tapped on even if the screen moved
  await pg.evaluate(f => { const mk = eval(f); S.round = mk('bx1', 4, [[null, null, null, null], [null, null, null, null]]); S.round.cur = 1; S.sync.url = ''; save('round', 'sync'); }, mkRound);
  await pg.goto(BASE + '#hole'); await pg.click('[data-a="addsk"][data-p="0"]'); await pg.waitForSelector('#modal');
  await pg.evaluate(() => { S.round.cur = 3; save('round'); });
  await pg.click('#modal >> text=Sandy'); await pg.waitForTimeout(200);
  ok('bonus skin goes on the hole it was tapped on', (await pg.evaluate(() => JSON.stringify(S.round.bx[0]))) === '[[],["Sandy"],[],[]]');

  // 7. stats use net against the player's own handicap, not the group's relative strokes
  const n = await pg.evaluate(f => { const mk = eval(f); const r = mk('nett', 18, [Array(18).fill(5), Array(18).fill(6)]); r.players[1].strokes = '2'; S.rounds = [r]; const rec = playerRecords('bo')[0]; return [rec.t.net, totals(r, 1).net]; }, mkRound);
  ok('history net uses own handicap (108-10=98), card uses group strokes (106)', n.join() === '98,106', n.join());

  // 8. sheet row: a back-nine round lands under H10-H18
  const row = await pg.evaluate(f => { const mk = eval(f); const r = mk('b9', 9, [Array(9).fill(5), Array(9).fill(4)]); r.holes.forEach((h, i) => h.n = i + 10); return sheetRows(r)[0]; }, mkRound);
  ok('back nine scores sit under H10-H18', row.slice(16, 25).every(v => v === '') && row.slice(25, 34).every(v => v === 5), JSON.stringify(row.slice(16, 34)));

  res.forEach(x => console.log(x.join(' '))); console.log('ERRORS', errs); console.log(res.some(x => x[0] === 'FAIL') ? 'SOME FAILED' : 'ALL PASSED');
  await br.close();
})();

// Who gets a handicap stroke on the hole being scored, and the admin's editor for the roast instructions
// (the phone talking to the real Code.gs through tests/gas-mock.js).
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 400))); if (!c) fails++; };
const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 5, 3, 4, 4, 3, 5, 4, 4], HCPS = [7, 1, 17, 5, 11, 15, 3, 9, 13, 8, 2, 18, 6, 12, 16, 4, 10, 14];
const round = (players, extra = {}) => {
  const n = 18;
  return Object.assign({ id: 'st1', courseId: 'manual/s1', courseName: 'Maple Ridge', date: '2026-12-07', tee: '', cur: 0, stats: false, updated: 1,
    holes: PARS.map((par, i) => ({ n: i + 1, par, hcp: HCPS[i], len: 0 })), players,
    s: players.map(() => Array(n).fill(null)), p: players.map(() => Array(n).fill(null)), fw: players.map(() => Array(n).fill(null)), bx: players.map(() => Array.from({ length: n }, () => [])),
    skins: { on: true, net: true, carry: true, birdie: false, value: '2', types: ['Sandy', 'Other'] }, side: { nassau: '', ctp: '', presses: [], ctpWin: {} } }, extra);
};

(async () => {
  const br = await chromium.launch();
  const mk = async (o = {}) => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    const backend = o.backend || makeBackend('birdies', 'eagle123');
    await ctx.route('https://script.google.com/**', async r => {
      const res = o.old ? { ok: true, rounds: [], courses: [], players: [], deleted: [] } : backend.post(r.request().postData());
      await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) });
    });
    if (o.admin !== undefined) await ctx.addInitScript(([u, admin, role]) => { if (!localStorage.getItem('gs.sync')) localStorage.setItem('gs.sync', JSON.stringify({ url: u, key: 'birdies', admin, last: 1, role })); }, [SCRIPT, o.admin, o.role || 'admin']);
    if (o.round) await ctx.addInitScript(r => { if (!localStorage.getItem('gs.round')) localStorage.setItem('gs.round', JSON.stringify(r)); }, o.round);
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(BASE + (o.hash || '')); await pg.waitForSelector('#app > *');
    return { pg, ctx, errs, backend };
  };
  const yes = async pg => { await pg.waitForSelector('#modal:not([hidden]) .btn.pri', { timeout: 15000 }); const t = await pg.$eval('#modal:not([hidden])', e => e.innerText); await pg.click('#modal:not([hidden]) .btn.pri'); return t; };
  const toastHas = (pg, re) => pg.waitForFunction(s => new RegExp(s, 'i').test((document.getElementById('toast') || {}).textContent || ''), re, { timeout: 15000 }).then(() => true, () => false);
  const holeInfo = pg => pg.evaluate(() => ({
    line: (document.getElementById('strokes') || {}).innerText || '',
    pills: [...document.querySelectorAll('.pl')].map(p => ({ name: p.querySelector('.nm b').innerText, pill: (p.querySelector('.stk') || {}).innerText || '' })),
  }));

  /* ---------------- strokes on the hole ---------------- */
  // Matt 12, Dave 20, Steve 4: full handicap strokes (12, 20 and 4), so Dave gets two on the two hardest holes
  { const t = await mk({ round: round([{ name: 'Matt', hcp: '12' }, { name: 'Dave', hcp: '20' }, { name: 'Steve', hcp: '4' }]), hash: '#hole' });
    const want = await t.pg.evaluate(() => S.round.players.map((p, i) => recv(S.round, i)));
    ok('the group\'s strokes: Matt 12, Dave 20, Steve 4', want.map(a => a.reduce((s, x) => s + x, 0)).join() === '12,20,4', JSON.stringify(want));
    let bad = [];
    for (let i = 0; i < 18; i++) {
      await t.pg.evaluate(i => { S.round.cur = i; save('round'); views.hole(); }, i);
      const h = await holeInfo(t.pg), who = ['Matt', 'Dave', 'Steve'].filter((_, pi) => want[pi][i] > 0);
      const lineOk = who.length ? h.line.startsWith('Strokes here') && who.every(n => h.line.includes(n)) && ['Matt', 'Dave', 'Steve'].filter(n => !who.includes(n)).every(n => !h.line.includes(n)) : /^No strokes on this hole/.test(h.line);
      const pillOk = h.pills.every((p, pi) => who.includes(p.name) ? (want[pi][i] > 1 ? new RegExp('gets ' + want[pi][i] + ' strokes') : /gets a stroke/).test(p.pill) : !p.pill);
      if (!lineOk || !pillOk || !h.line.includes('hole handicap ' + HCPS[i])) bad.push({ hole: i + 1, who, h });
    }
    ok('every hole: the line above the scores names exactly who gets a stroke, with the hole handicap', !bad.length, JSON.stringify(bad[0]));
    ok('...and each of them has a "gets a stroke" tag under their name; nobody else has one', !bad.length);
    // hole 2 (handicap 1): everyone, Dave twice; hole 12 (handicap 18): only Dave
    await t.pg.evaluate(() => { S.round.cur = 1; views.hole(); });
    let h = await holeInfo(t.pg);
    ok('hole 2, the hardest: "Strokes here (hole handicap 1): Matt, Dave ×2, Steve"', h.line === 'Strokes here (hole handicap 1): Matt, Dave ×2, Steve' && /gets 2 strokes/.test(h.pills[1].pill), JSON.stringify(h));
    await t.pg.evaluate(() => { S.round.cur = 11; views.hole(); });
    h = await holeInfo(t.pg);
    ok('hole 12, the easiest: only Dave (20 strokes reach it)', h.line === 'Strokes here (hole handicap 18): Dave', h.line);
    await t.pg.evaluate(() => { S.round.players[1].hcp = '10'; S.round.cur = 11; save('round'); views.hole(); });
    h = await holeInfo(t.pg);
    ok('...with Dave at 10 nobody gets one there: "No strokes on this hole"', /^No strokes on this hole \(hole handicap 18\)/.test(h.line) && h.pills.every(p => !p.pill), h.line);
    await t.pg.evaluate(() => { S.round.players[1].hcp = '20'; save('round'); });
    // a score typed on a stroke hole shows the net too
    await t.pg.evaluate(() => { S.round.cur = 1; S.round.s[1][1] = 6; save('round'); views.hole(); });
    const dave = await t.pg.$eval('.pl:nth-of-type(2)', e => e.innerText).catch(async () => (await t.pg.$$eval('.pl', ps => ps.map(p => p.innerText)))[1]);
    ok('Dave\'s 6 on the par 5 where he gets two strokes: "Bogey (net birdie)"', /Bogey \(net birdie\)/.test(dave), dave);
    ok('no page errors', !t.errs.length, t.errs.join(' | ')); await t.ctx.close(); }

  // a 36 handicap against a scratch player gets two on the hardest holes; and no handicaps means no line at all
  { const t = await mk({ round: round([{ name: 'Big Al', hcp: '36' }, { name: 'Pro', hcp: '0' }]), hash: '#hole' });
    await t.pg.evaluate(() => { S.round.cur = 1; views.hole(); });
    const h = await holeInfo(t.pg);
    ok('36 against scratch: "Big Al ×2" and "gets 2 strokes"', h.line === 'Strokes here (hole handicap 1): Big Al ×2' && /gets 2 strokes/.test(h.pills[0].pill) && !h.pills[1].pill, JSON.stringify(h));
    await t.ctx.close(); }
  { const t = await mk({ round: round([{ name: 'Matt', hcp: '' }, { name: 'Dave', hcp: '' }]), hash: '#hole' });
    const h = await holeInfo(t.pg);
    ok('nobody has a handicap: no strokes line and no tags', !h.line && h.pills.every(p => !p.pill), JSON.stringify(h));
    await t.ctx.close(); }
  { const r = round([{ name: 'Matt', hcp: '10' }, { name: 'Dave', hcp: '15' }]); r.holes.forEach(x => { x.hcp = 0; });
    const t = await mk({ round: r, hash: '#hole' });
    const h = await holeInfo(t.pg);
    ok('a card with no hole handicaps says so (strokes go on the holes in order)', /no hole handicap on the card/.test(h.line) && /Dave/.test(h.line), h.line);
    await t.ctx.close(); }

  /* ---------------- the roast instructions in the admin screen ---------------- */
  { const backend = makeBackend('birdies', 'eagle123');
    const a = await mk({ backend, admin: 'eagle123', hash: '#sync' });
    await a.pg.click('[data-a="syncnow"]'); await a.pg.waitForFunction(() => S.sync.prompts, null, { timeout: 15000 }).catch(() => { });
    await a.pg.evaluate(() => views.sync());
    await a.pg.click('#prd summary');
    const std = await a.pg.$eval('#pr-round', e => e.value);
    ok('the admin sees the four roast instructions, with the standard text in each', (await a.pg.$$('form.prf')).length === 4 && /Make every roast different/.test(std), std.slice(0, 200));
    ok('...and the fixed part they can\'t change is shown', /No slurs/.test(await a.pg.textContent('#prd')));
    const MINE = 'Roast like a grumpy caddie who has seen it all. Open with the worst hole.';
    await a.pg.fill('#pr-round', MINE); await a.pg.click('form.prf[data-k="round"] button.pri');
    ok('Save: a plain message', await toastHas(a.pg, '.'));
    await a.pg.waitForFunction(() => S.sync.prompts.kinds.round.custom, null, { timeout: 15000 }).catch(() => { });
    ok('...the Sheet keeps it', backend.props['prompt:round'] === MINE, backend.props['prompt:round']);
    ok('...the screen says "your version", still open, with a Back to standard button', /your version/.test(await a.pg.textContent('form.prf[data-k="round"]')) && await a.pg.$eval('#prd', d => d.open) && !!(await a.pg.$('[data-a="prdef"][data-k="round"]')));
    await a.pg.click('[data-a="prdef"][data-k="round"]');
    const q = await yes(a.pg);
    ok('Back to standard asks first', /standard instructions for the round roast/i.test(q), q);
    await a.pg.waitForFunction(() => !S.sync.prompts.kinds.round.custom, null, { timeout: 15000 }).catch(() => { });
    ok('...and the Sheet goes back to the standard text', !backend.props['prompt:round'] && /Make every roast different/.test(await a.pg.$eval('#pr-round', e => e.value)));
    ok('no page errors', !a.errs.length, a.errs.join(' | ')); await a.ctx.close();
    // the scorer and view-only phones don't get the editor
    backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', newScorer: 'scorer99' }));
    const s = await mk({ backend, admin: 'scorer99', role: 'scorer', hash: '#sync' });
    await s.pg.click('[data-a="syncnow"]'); await s.pg.waitForTimeout(800); await s.pg.evaluate(() => views.sync());
    ok('the scorer has no roast-instructions editor', !(await s.pg.$('#prd')) && !(await s.pg.evaluate(() => S.sync.prompts)));
    await s.ctx.close();
    const v = await mk({ backend, admin: '', role: 'viewer', hash: '#sync' });
    ok('a view-only phone has none either', !(await v.pg.$('#prd')));
    await v.ctx.close(); }
  // an admin whose Sheet still has the old script: told to update it
  { const a = await mk({ admin: 'eagle123', hash: '#sync', old: true });
    await a.pg.click('[data-a="syncnow"]'); await a.pg.waitForTimeout(800); await a.pg.evaluate(() => views.sync());
    await a.pg.click('#prd summary');
    ok('old script: the editor says to update the script first', /Update the Google Sheet script/.test(await a.pg.textContent('#prd')));
    await a.ctx.close(); }

  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close(); process.exitCode = fails ? 1 : 0;
})();

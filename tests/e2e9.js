// Regressions for the second review: hostile round data from the sheet, undo after finishing, nassau cents, side-bet prefs, sunlight colours.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
const res = []; const ok = (n, c, x = '') => res.push([c ? 'PASS' : 'FAIL', n, x]);
(async () => {
  const backend = makeBackend('birdies', 'eagle123');
  const br = await chromium.launch();
  const mk = async (o = {}) => { const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, ...o }); await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(backend.post(r.request().postData())) }));
    const pg = await ctx.newPage(); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message)); pg.on('dialog', d => { pg.errs.push('dialog ' + d.message()); d.dismiss(); }); return pg; };
  const pa = await mk();
  await pa.goto(BASE); await pa.waitForSelector('text=Find my course');
  // a hostile round sitting in the sheet (as if an old script let it in): HTML in numbers, scores, date, ctp and press
  const X = '<img src=x onerror="window.__stolen=1">';
  const evil = { id: 'evil1', courseId: 'c', courseName: 'Evil GC', date: '2026-11-0' + 1, tee: '', updated: 5, cur: 0,
    holes: [{ n: X, par: 3, hcp: X, len: 0 }, { n: 2, par: '4' + X, hcp: 1 }], players: [{ name: 'Al', hcp: '4', strokes: '0' }, { name: 'Bo' + X, hcp: '8', strokes: '4' }],
    s: [[3, X], ['4', 5]], p: [[X, 2], [1, 2]], fw: [[X, null], [true, false]], bx: [[[X], []], [[], []]],
    skins: { on: true, carry: true, birdie: true, net: true, value: '1', types: ['Sandy'] }, side: { nassau: '5', ctp: '2', ctpWin: { 0: X, 1: 1, [X]: 0 }, presses: [{ seg: 'all', from: X }, { seg: X, from: 1 }] },
    recap: { text: 'roast ' + X, narrator: X, ai: true, audio: false, at: 1 } };
  const data = (() => { backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123' })); return backend.sheets.find(s => s.name === 'Data'); })();
  data.rows.push(['evil1', 5, JSON.stringify(evil)]);
  await pa.goto(BASE + '#sync'); await pa.fill('#su', SCRIPT); await pa.fill('#sk', 'birdies'); await pa.fill('#sa', 'eagle123'); await pa.click('#syncf button.pri'); await pa.waitForSelector('text=Sign out of admin');
  const r = await pa.evaluate(() => S.rounds.find(x => x.id === 'evil1'));
  ok('hostile round is cleaned on arrival', r && r.holes[0].n === 1 && r.holes[0].hcp === null && r.holes[1].par === 4 && r.s[0][1] === null && r.s[1][0] === 4 && r.p[0][0] === null && r.fw[0][0] === null && JSON.stringify(r.side.ctpWin) === '{"1":1}' && r.side.presses.length === 0, JSON.stringify(r && { h: r.holes, s: r.s, side: r.side }));
  for (const h of ['#card-evil1', '#history', '#season', '#player-al', '#home', '#trends']) { await pa.goto(BASE + h); await pa.waitForTimeout(250); }
  await pa.goto(BASE + '#card-evil1'); await pa.waitForTimeout(300);
  ok('nothing from it runs on the admin phone', !(await pa.evaluate(() => window.__stolen)) && (await pa.locator('#app img').count()) === 0);
  ok('names and text still shown, as text', (await pa.locator('body').innerText()).includes('Bo<img'));

  // undo does not outlive the round
  await pa.evaluate(() => { const r = JSON.parse(JSON.stringify(S.rounds.find(x => x.id === 'evil1'))); r.id = 'u1'; r.s = [[null, null], [null, null]]; S.round = r; save('round'); });
  await pa.goto(BASE + '#hole'); await pa.click('[data-a="set"][data-p="0"]'); await pa.click('[data-a="set"][data-p="1"]'); await pa.click('[data-a="inc"][data-p="1"]');
  ok('undo available mid-round', await pa.isVisible('[data-a="undo"]'));
  await pa.evaluate(() => { finishRound(); }); await pa.waitForTimeout(300); if (await pa.isVisible('#modal [data-r="1"]')) { await pa.click('#modal [data-r="1"]'); await pa.waitForTimeout(300); }
  await pa.goto(BASE + '#card-u1'); await pa.click('[data-a="reopen"]'); await pa.goto(BASE + '#hole'); await pa.waitForSelector('.holev');
  ok('no undo after finishing and reopening', !(await pa.isVisible('[data-a="undo"]')) && !(await pa.evaluate(() => canUndo(S.round))));
  await pa.evaluate(() => { S.round = null; save('round'); });

  // nassau with a 3-way tie among 5 players: whole cents, money sums to zero, settle-up matches
  const m = await pa.evaluate(() => { const r = { holes: Array.from({ length: 9 }, (_, i) => ({ n: i + 1, par: 4, hcp: i + 1 })), players: ['A', 'B', 'C', 'D', 'E'].map(n => ({ name: n, hcp: '', strokes: '0' })),
    s: [Array(9).fill(4), Array(9).fill(4), Array(9).fill(4), Array(9).fill(5), Array(9).fill(5)], skins: { on: false }, side: { nassau: '1', ctp: '', presses: [], ctpWin: {} } };
    const mm = roundMoney(r), st = settleUp(mm), bal = mm.map(() => 0); st.forEach(t => { bal[t.from] -= t.amt; bal[t.to] += t.amt; }); return { mm, bal }; });
  ok('nassau 3-way tie splits in whole cents and sums to zero', Math.abs(m.mm.reduce((a, b) => a + b, 0)) < 1e-9 && JSON.stringify(m.mm) === '[0.67,0.67,0.66,-1,-1]', JSON.stringify(m.mm));
  ok('settle-up matches the card to the cent', m.bal.every((v, i) => Math.abs(v - m.mm[i]) < 1e-9), JSON.stringify(m.bal));

  // a solo or hand-entered round keeps the saved side-bet amounts
  await pa.evaluate(() => { S.sidePrefs = { nassau: '5', ctp: '2' }; save('sidePrefs'); S.players = [{ name: 'Me', hcp: '' }]; save('players'); });
  await pa.goto(BASE + '#find'); await pa.click('[data-a="manual"]'); await pa.waitForSelector('#ef'); await pa.click('#ef button.pri'); await pa.waitForSelector('text=Start round');
  await pa.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pa.click('.actbar >> text=Start round'); await pa.waitForSelector('.holev');
  ok('solo round keeps the side-bet amounts for next time', JSON.stringify(await pa.evaluate(() => S.sidePrefs)) === '{"nassau":"5","ctp":"2"}');
  // finish-round warning mentions the nassau
  await pa.evaluate(() => { const r = S.round; r.players.push({ name: 'Bo', hcp: '', strokes: '' }); r.s.push(r.holes.map(() => null)); r.p.push(r.holes.map(() => null)); r.fw.push(r.holes.map(() => null)); r.bx.push(r.holes.map(() => [])); r.side = { nassau: '5', ctp: '', presses: [], ctpWin: {} }; r.s[0][0] = 4; save('round'); });
  await pa.goto(BASE + '#card'); await pa.click('text=Finish & save round'); await pa.waitForSelector('#modal');
  ok('missing-score warning mentions the nassau', /Nassau bets that include them/.test(await pa.locator('#modal').innerText()));
  await pa.click('#modal [data-r="0"]');

  // sunlight on a dark-theme phone uses the light colours
  const pd = await mk({ colorScheme: 'dark' });
  await pd.goto(BASE); await pd.evaluate(() => localStorage.setItem('gs.settings', JSON.stringify({ sun: true }))); await pd.reload();
  ok('sunlight on a dark phone: light player colours', (await pd.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--c1').trim())) === '#257de0');

  res.forEach(x => console.log(x.join(' '))); console.log('ERRORS', pa.errs, pd.errs); console.log(res.some(x => x[0] === 'FAIL') ? 'SOME FAILED' : 'ALL PASSED');
  await br.close();
})();

// Rounds pasted into the Sheet's hidden Data tab from an old spreadsheet that kept only totals ("tot": true),
// and a new phone that no longer calls its first player "Me".
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/OLDIMPORT/exec';
const AND = { viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true };
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : x); if (!c) fails++; };
const lat0 = 40.0, lon0 = -75.0, mLat = 1 / 110540, mLon = 1 / (111320 * Math.cos(lat0 * Math.PI / 180));
const holes = [4, 5, 3, 4, 4, 3, 5, 4, 4].map((p, i) => ({ type: 'way', id: 2000 + i, tags: { golf: 'hole', ref: String(i + 1), par: String(p) }, geometry: [[0, 0], [0, 300]].map(([dx, dy]) => ({ lat: lat0 + dy * mLat, lon: lon0 + (i * 120 + dx) * mLon })) }));
const course = { type: 'way', id: 777, tags: { leisure: 'golf_course', name: 'Test Links' }, center: { lat: lat0 + 0.001, lon: lon0 + 0.003 } };

// the same shape the import script writes: a par-72 layout, the total spread over the hardest holes
const PARS = [4, 5, 4, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4], HCPS = [7, 3, 11, 15, 1, 9, 17, 5, 13, 8, 4, 12, 16, 2, 10, 18, 6, 14];
const spread = g => { const over = g - 72, base = Math.floor(over / 18), ex = over % 18, order = HCPS.map((h, i) => [h, i]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const s = PARS.map(p => p + base); order.slice(0, ex).forEach(i => s[i]++); return s; };
const OLD = [['2021-04-05', 'Old Oaks (White)', 69.3, 129, { Matt: 81, Doug: 101 }], ['2021-05-03', 'Old Oaks (White)', 69.3, 129, { Matt: 92, Doug: 98 }],
  ['2022-06-01', 'River Run (Blue)', 72.1, 141, { Matt: 88 }], ['2022-06-01', 'Old Oaks (White)', 69.3, 129, { Doug: 95 }], ['2023-07-10', 'River Run (Blue)', 72.1, 141, { Matt: 85, Doug: 104 }]];
const seen = {};
const rounds = OLD.map(([date, name, cr, slope, gs]) => {
  const key = 'old' + date.replace(/-/g, ''); seen[key] = (seen[key] || 0) + 1;
  const ps = Object.keys(gs);
  return { id: key + (seen[key] > 1 ? '-' + seen[key] : ''), courseId: 'manual/old' + (name.startsWith('Old') ? 'aaaa' : 'bbbb'), courseName: name, date, tee: '',
    holes: PARS.map((par, i) => ({ n: i + 1, par, hcp: HCPS[i], len: 0 })), players: ps.map(n => ({ name: n, hcp: '', strokes: '' })),
    s: ps.map(n => spread(gs[n])), p: ps.map(() => PARS.map(() => null)), fw: ps.map(() => PARS.map(() => null)), bx: ps.map(() => PARS.map(() => [])),
    cur: 17, stats: false, updated: 1700000000000, rating: { cr, slope }, skins: { on: false, net: true, carry: false, birdie: false, value: '', types: [] }, tot: true };
});
const diffOf = (g, cr, slope) => Math.round(113 / slope * (g - cr) * 10) / 10;

(async () => {
  const backend = makeBackend('birdies', 'eagle123');
  const br = await chromium.launch();
  const ctx = await br.newContext({ ...AND, geolocation: { latitude: lat0, longitude: lon0 }, permissions: ['geolocation'] });
  await ctx.route('**/api/interpreter', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ elements: decodeURIComponent(r.request().postData() || '').includes('is_in') ? [course, { type: 'sep', id: 1 }, course] : [course, ...holes] }) }));
  await ctx.route('**/nominatim**', r => r.fulfill({ contentType: 'application/json', body: '[]' }));
  await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
  await ctx.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(backend.post(r.request().postData())) }));
  const errs = [], pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(BASE); await pg.waitForSelector('#app > *');

  // 1. a brand-new phone: no "Me", and no round without a name
  await pg.click('text=Find my course'); await pg.waitForSelector('text=Start round', { timeout: 15000 });
  ok('new phone: the first player box is empty', await pg.inputValue('[data-pf="name"][data-i="0"]') === '');
  await pg.click('.actbar >> text=Start round'); await pg.waitForTimeout(300);
  ok('no name: the round does not start', await pg.evaluate(() => !S.round));
  ok('no name: says why', /at least one player/i.test(await pg.textContent('#toast')), await pg.textContent('#toast'));
  ok('no name: the cursor goes to the name box', await pg.evaluate(() => document.activeElement && document.activeElement.dataset.pf === 'name'));
  ok('nobody called Me anywhere', await pg.evaluate(() => !S.players.some(p => /^me$/i.test(p.name)) && !S.roster.some(p => p.key === 'me')));
  await pg.fill('[data-pf="name"][data-i="0"]', 'Matt'); await pg.click('.actbar >> text=Start round'); await pg.waitForSelector('.holev');
  ok('with a name: the round starts as Matt', await pg.evaluate(() => S.round && S.round.players[0].name === 'Matt'));
  await pg.evaluate(() => { S.round = null; save('round'); });

  // 2. the sheet's admin pastes the old rounds into the hidden Data tab (plain-text columns, like the real tab)
  await pg.goto(BASE); await pg.evaluate(u => connect(u, 'birdies', 'eagle123'), SCRIPT); await pg.waitForTimeout(500);
  const data = backend.sheet('Data'); ok('the Data tab exists after the first sync', !!data);
  const at = data.getLastRow() + 1;
  data.getRange(at, 1, rounds.length, 3).setValues(rounds.map(r => [r.id, String(r.updated), JSON.stringify(r)]));
  await pg.evaluate(() => syncNow(true)); await pg.waitForTimeout(800);
  const got = await pg.evaluate(() => S.rounds.filter(r => r.tot).map(r => ({ id: r.id, n: r.players.length, g: r.players.map((_, pi) => totals(r, pi).g), d: r.players.map((_, pi) => differential(r, pi)) })));
  ok('all pasted rounds reach the phone, marked total-only', got.length === rounds.length, JSON.stringify(got.map(x => x.id)));
  ok('two rounds on one day both arrive', got.some(x => x.id === 'old20220601') && got.some(x => x.id === 'old20220601-2'));
  ok('totals are the old totals', JSON.stringify(got.map(x => x.g).sort()) === JSON.stringify(rounds.map(r => Object.values(OLD.find(o => r.date === o[0] && r.courseName === o[1])[4])).sort()));
  const want = rounds.map(r => r.players.map((_, pi) => diffOf(r.s[pi].reduce((a, b) => a + b, 0), r.rating.cr, r.rating.slope)));
  ok('differentials are (total − rating) × 113 / slope', JSON.stringify(rounds.map(r => got.find(x => x.id === r.id).d)) === JSON.stringify(want), JSON.stringify(got.map(x => x.d)));
  ok('Matt is a live player again', await pg.evaluate(() => liveRoster().some(p => p.name === 'Matt')));
  const mattIdx = await pg.evaluate(() => playerIndex('matt'));
  const md = rounds.filter(r => r.players.some(p => p.name === 'Matt')).sort((a, b) => b.date.localeCompare(a.date)).map(r => { const pi = r.players.findIndex(p => p.name === 'Matt'); return diffOf(r.s[pi].reduce((a, b) => a + b, 0), r.rating.cr, r.rating.slope); });
  ok('Matt gets a handicap index from the imported rounds', md.length === 4 && mattIdx === Math.round((Math.min(...md) - 1) * 10) / 10, `${mattIdx} from ${md}`);

  // 3. the screens
  await pg.goto(BASE + '#history'); await pg.waitForSelector('.list');
  ok('rounds list says total only', (await pg.textContent('.list')).includes('total only'));
  await pg.click(`[data-a="past"][data-id="old20210405"]`); await pg.waitForFunction(() => location.hash.startsWith('#card-') && document.querySelector('h1').textContent !== 'Rounds');
  const card = await pg.textContent('#app');
  ok('round card: explains it was imported', /Imported from your old spreadsheet/.test(card));
  ok('round card: shows each total', card.includes('81') && card.includes('101'));
  ok('round card: no made-up hole-by-hole table', !(await pg.$('table.card')));
  ok('round card: no Edit scores or roast for a total-only round', !(await pg.$('[data-a="reopen"]')) && !(await pg.$('#mailb')));
  ok('round card: can still be deleted', !!(await pg.$('[data-a="delround"]')));
  await pg.goto(BASE + '#course-' + encodeURIComponent('manual/oldaaaa')); await pg.waitForSelector('h1');
  const cv = await pg.textContent('#app');
  ok('course page: averages come from the totals', cv.includes('Players here') && cv.includes('Doug'));
  ok('course page: shows the rating and slope from the imported rounds', cv.includes('rating / slope: 69.3 / 129'), cv.slice(0, 200));
  ok('course page: no hole-by-hole table from spread totals', !cv.includes('Birdie or better') && /imported rounds only have totals/.test(cv));
  await pg.goto(BASE + '#player-matt'); await pg.waitForSelector('h1');
  ok('player page: Matt shows the index', (await pg.textContent('.sum')).includes(mattIdx.toFixed(1)));
  ok('season table: no birdies or worst hole invented', await pg.evaluate(() => seasonTable(S.rounds).every(x => x.birdies === 0 && x.worst === null)));
  ok('sheet rows: no hole scores written for a total-only round', await pg.evaluate(() => sheetRows(S.rounds.find(r => r.tot))[0].slice(16, 34).every(v => v === '')));
  ok('normRound keeps the total-only mark, and only for true', await pg.evaluate(() => normRound(S.rounds.find(r => r.tot)).tot === true && normRound(Object.assign({}, S.rounds.find(r => r.tot), { tot: 'yes' })).tot === undefined));
  await pg.evaluate(() => { S.rounds.forEach(r => { delete r.tot; }); save('rounds'); }); // what a phone on the old version kept
  await pg.evaluate(() => syncNow(true)); await pg.waitForTimeout(800);
  ok('a phone that synced on the old version gets the total-only mark back on its next sync', await pg.evaluate(() => S.rounds.filter(r => r.tot).length) === rounds.length);
  ok('no page errors', !errs.length, errs.join(' | '));
  await br.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

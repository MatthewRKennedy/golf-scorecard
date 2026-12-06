const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const fs = require('fs');
const OUT = __dirname + '/out/v4-';
const lat0 = 40.0, lon0 = -75.0, mLat = 1 / 110540, mLon = 1 / (111320 * Math.cos(lat0 * Math.PI / 180));
const pars = [4,5,3,4,4,3,5,4,4, 4,3,5,4,4,3,4,5,4], hcps = [7,3,17,1,11,15,5,9,13, 8,16,2,12,6,18,10,4,14], lens = { 3: 160, 4: 360, 5: 480 };
const holes = [], greens = [], tee = i => ({ latitude: lat0 + (Math.floor(i / 6) * 600 + 3) * mLat, longitude: lon0 + ((i % 6) * 120 + 2) * mLon });
pars.forEach((p, i) => {
  const x = (i % 6) * 120, y = Math.floor(i / 6) * 600, L = lens[p];
  const pts = p === 3 ? [[0, 0], [0, L]] : [[0, 0], [0, L * 0.6], [40, L]];
  holes.push({ type: 'way', id: 1000 + i, tags: { golf: 'hole', ref: String(i + 1), par: String(p), handicap: String(hcps[i]), 'dist:white': String(Math.round(L * 1.0936)) }, geometry: pts.map(([dx, dy]) => ({ lat: lat0 + (y + dy) * mLat, lon: lon0 + (x + dx) * mLon })) });
  const end = pts[pts.length - 1], gp = [];
  for (let a = 0; a < 12; a++) gp.push({ lat: lat0 + (y + end[1] + 14 * Math.sin(a / 12 * 6.283)) * mLat, lon: lon0 + (x + end[0] + 11 * Math.cos(a / 12 * 6.283)) * mLon });
  greens.push({ type: 'way', id: 2000 + i, tags: { golf: 'green' }, geometry: gp });
});
const course = { type: 'way', id: 555, tags: { leisure: 'golf_course', name: 'Maple Hollow Golf Club' }, center: { lat: lat0 + 0.004, lon: lon0 + 0.003 } };
// seeded history: 8 rounds over 4 months, two courses, players improving/declining
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const base = { Me: 0.75, Dave: 1.0, Mike: 0.85, Tom: 1.2 }, drift = { Me: -0.05, Dave: 0.0, Mike: -0.02, Tom: 0.04 };
const past = [];
for (let k = 0; k < 8; k++) {
  const d = new Date(2026, 7, 2 + k * 14), date = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const other = k % 3 === 2, cid = other ? 'way/777' : 'way/555', cname = other ? 'Riverside Muni' : 'Maple Hollow Golf Club';
  const names = Object.keys(base);
  const s = names.map(n => pars.map(p => Math.max(2, p + Math.round(rnd() * 2 * (base[n] + drift[n] * k) + (rnd() < 0.12 ? -1 : 0)))));
  const pu = names.map((n, i) => s[i].map(v => Math.min(v - 1, 1 + (rnd() < 0.6 ? 1 : 0) + (rnd() < 0.1 ? 1 : 0))));
  const fw = names.map(() => pars.map(p => p > 3 ? rnd() < 0.55 : null));
  past.push({ id: 'seed' + k, courseId: cid, courseName: cname, date, tee: 'white', holes: pars.map((p, i) => ({ n: i + 1, par: p, hcp: hcps[i], len: 300 })),
    players: names.map((n, i) => ({ name: n, hcp: String([10, 18, 14, 22][i]) })), s, p: pu, fw, bx: names.map(() => pars.map(() => [])), cur: 17, stats: true,
    skins: { on: true, net: false, carry: true, birdie: true, types: ['Sandy', 'Greenie'], value: '2' }, rating: other ? null : { cr: 71.4, slope: 129 }, updated: 1000 + k });
}
past.push({ ...JSON.parse(JSON.stringify(past[7])), id: 'seedG', date: '2026-11-20', players: [{ name: 'Me', hcp: '10' }, { name: 'Gary', hcp: '25' }], s: [past[7].s[0], past[7].s[3]], p: [past[7].p[0], past[7].p[3]], fw: [past[7].fw[0], past[7].fw[3]], bx: [[], []].map(() => pars.map(() => [])) });
const AND = { viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S938U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' };
const SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
(async () => {
  const backend = makeBackend('birdies');
  const b = await chromium.launch();
  const mk = async (geo) => {
    const ctx = await b.newContext({ ...AND, geolocation: geo, permissions: ['geolocation'] });
    await ctx.route('**/api/interpreter', async r => {
      const q = decodeURIComponent(r.request().postData().slice(5));
      const els = q.includes('is_in') ? [course, { type: 'sep', id: 1 }, course] : [course, ...holes, ...greens];
      await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ elements: els }) });
    });
    await ctx.route('**/fonts.**', r => r.abort());
    await ctx.route('https://script.google.com/**', async r => {
      const res = backend.post(r.request().postData());
      await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) });
    });
    const page = await ctx.newPage(); page.errs = [];
    page.on('pageerror', e => page.errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED/.test(m.text())) page.errs.push(m.text()); });
    return { ctx, page };
  };

  const A = await mk(tee(0)), pa = A.page;
  await pa.goto('http://localhost:8765/');
  await pa.evaluate(p => { localStorage.setItem('gs.rounds', JSON.stringify(p)); localStorage.setItem('gs.players', JSON.stringify([{ name: 'Me', hcp: '' }, { name: 'Dave', hcp: '' }, { name: 'Mike', hcp: '' }, { name: 'Tom', hcp: '' }])); }, past);
  await pa.reload();
  await pa.click('text=Find my course'); await pa.waitForSelector('text=Start round');
  console.log('CHIPS', await pa.$$eval('.chips button', b => b.map(x => x.innerText + (x.getAttribute('aria-pressed') === 'true' ? '*' : ''))));
  await pa.click('.chips >> text=Gary'); console.log('ROWS +Gary', await pa.$$eval('[data-pf="name"]', e => e.map(x => x.value)));
  await pa.click('.chips >> text=Gary'); console.log('ROWS -Gary', await pa.$$eval('[data-pf="name"]', e => e.map(x => x.value)));
  console.log('HCP', await pa.$$eval('[data-pf="hcp"]', e => e.map(x => x.value)));
  // strokes now fill in automatically off the low man
  console.log('STROKES', await pa.$$eval('[data-pf="strokes"]', e => e.map(x => x.value)));
  await pa.fill('[data-pf="strokes"][data-i="3"]', '20');
  await pa.screenshot({ path: OUT + '01-setup.png', fullPage: true });
  await pa.click('[data-a="skset"][data-k="on"][data-v="1"]');
  await pa.click('.actbar >> text=Start round'); await pa.waitForSelector('.skbar');
  const rc = await pa.evaluate(() => S.round.players.map((p, pi) => ({ n: p.name, strokes: p.strokes, holes: recv(S.round, pi).map((v, i) => v ? S.round.holes[i].n + (v > 1 ? 'x' + v : '') : null).filter(Boolean).join(',') })));
  console.log('ALLOCATION'); rc.forEach(x => console.log('  ', x.n, 'strokes', x.strokes, '->', x.holes || 'none'));
  await pa.screenshot({ path: OUT + '02-hole1.png' });
  await pa.evaluate(() => { const r = S.round, d = [[0,1,-1,0,1,0,0,-1,0, 0,1,0,-1,0,0,1,0,0],[1,0,0,1,0,1,1,0,1, 1,0,1,1,1,0,0,1,1],[0,0,1,0,-1,1,0,1,0, 1,1,0,0,1,-1,0,0,1],[2,1,1,1,1,1,2,1,1, 1,2,1,1,1,1,2,1,1]];
    r.s = r.s.map((s, pi) => s.map((v, i) => r.holes[i].par + d[pi][i])); r.bx[2][4].push('Sandy'); save('round'); });
  await pa.goto('http://localhost:8765/#card'); await pa.waitForSelector('table.card');
  await pa.screenshot({ path: OUT + '03-card.png', fullPage: true });
  console.log('SKIN ROW', await pa.$$eval('tr.skrowc td', t => t.map(x => x.innerText.trim()).join(' ')));
  await pa.click('text=Strokes & bets');
  await pa.fill('[data-rf="strokes"][data-i="2"]', '6');
  await pa.screenshot({ path: OUT + '04-strokes.png', fullPage: true });
  await pa.click('text=Back to hole');
  console.log('MIKE STROKES NOW', await pa.evaluate(() => recv(S.round, 2).reduce((a, b) => a + b, 0)));
  await pa.goto('http://localhost:8765/#card'); await pa.click('text=Finish & save round'); await pa.waitForTimeout(300);
  const n1 = await pa.evaluate(() => S.rounds.length);
  await pa.click('text=Edit scores'); await pa.waitForSelector('text=Finish & save round');
  await pa.evaluate(() => { S.round.s[0][0] = 3; save('round'); });
  await pa.click('text=Finish & save round'); await pa.waitForTimeout(300);
  console.log('ROUNDS before/after reopen', n1, await pa.evaluate(() => S.rounds.length), 'hole1 Me =', await pa.evaluate(() => S.rounds[0].s[0][0]));
  // rename + merge
  await pa.goto('http://localhost:8765/#player-mike'); await pa.click('text=Rename or merge'); await pa.fill('#rn', 'Michael'); await pa.click('#renf button');
  await pa.waitForTimeout(200); console.log('AFTER RENAME url', await pa.evaluate(() => location.hash), '| rounds w/ Michael', await pa.evaluate(() => S.rounds.filter(r => r.players.some(p => p.name === 'Michael')).length));
  await pa.goto('http://localhost:8765/#player-gary'); await pa.click('text=Rename or merge'); await pa.fill('#rn', 'tom'); await pa.click('#renf button'); await pa.click('#modal [data-r="1"]');
  await pa.waitForTimeout(200); console.log('AFTER MERGE players', await pa.evaluate(() => liveRoster().map(p => p.name).join(', ')), '| Tom rounds', await pa.evaluate(() => playerRecords('tom').length));
  await pa.goto('http://localhost:8765/#home'); await pa.screenshot({ path: OUT + '05-home.png', fullPage: true });
  console.log('ERRORS', pa.errs);
  await b.close();
})();

const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const fs = require('fs');
const OUT = __dirname + '/out/v5-';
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
  // an existing user whose old saved skins settings were gross with no value
  await pa.evaluate(() => { localStorage.setItem('gs.skinprefs', JSON.stringify({ on: true, net: false, carry: true, birdie: true, types: 'Sandy, Greenie', value: '' })); localStorage.setItem('gs.players', JSON.stringify([{ name: 'Me', hcp: '' }, { name: 'Dave', hcp: '' }, { name: 'Mike', hcp: '' }, { name: 'Tom', hcp: '' }])); });
  await pa.reload();
  await pa.click('text=Find my course'); await pa.waitForSelector('text=Start round');
  console.log('DEFAULT SKIN VALUE', await pa.inputValue('#skv'));
  await pa.fill('[data-pf="hcp"][data-i="0"]', '5'); await pa.fill('[data-pf="hcp"][data-i="1"]', '7');
  console.log('STROKES 5 vs 7         ', await pa.$$eval('[data-pf="strokes"]', e => e.map(x => x.value)));
  await pa.fill('[data-pf="hcp"][data-i="2"]', '12'); await pa.fill('[data-pf="hcp"][data-i="3"]', '18');
  console.log('STROKES + 12, 18       ', await pa.$$eval('[data-pf="strokes"]', e => e.map(x => x.value)));
  await pa.fill('[data-pf="strokes"][data-i="3"]', '10');
  await pa.fill('[data-pf="hcp"][data-i="0"]', '4');
  console.log('Me->4, Tom typed 10    ', await pa.$$eval('[data-pf="strokes"]', e => e.map(x => x.value)));
  await pa.screenshot({ path: OUT + '01-setup.png', fullPage: true });
  await pa.click('.actbar >> text=Start round'); await pa.waitForSelector('.skbar');
  console.log('SKINS SETTINGS', await pa.evaluate(() => JSON.stringify({ net: S.round.skins.net, value: S.round.skins.value })));
  const al = await pa.evaluate(() => S.round.players.map((p, pi) => p.name + ' ' + p.strokes + ' strokes on holes ' + (recv(S.round, pi).map((v, i) => v ? S.round.holes[i].n + '(hcp ' + S.round.holes[i].hcp + ')' + (v > 1 ? 'x' + v : '') : null).filter(Boolean).join(', ') || '-')));
  al.forEach(x => console.log('  ', x));
  // Hole 4 (hardest): Me 4, Dave 5 (gets a stroke -> net 4), Mike 5 (stroke -> 4), Tom 6 (stroke -> 5) => tie Me/Dave/Mike, carry
  // Hole 12 (hcp 2, par 5): Me 6, Dave 6 (stroke -> 5 wins), Mike 6 (stroke -> 5)... make Mike 7
  await pa.evaluate(() => { const r = S.round; r.s = r.s.map(s => s.map((_, i) => r.holes[i].par + 1)); // everyone bogeys
    r.s[0][3] = 4; r.s[1][3] = 5; r.s[2][3] = 5; r.s[3][3] = 6;
    r.s[0][11] = 6; r.s[1][11] = 6; r.s[2][11] = 7; r.s[3][11] = 7; save('round'); });
  const sk = await pa.evaluate(() => { const SK = skinsCalc(S.round); return { h4: SK.hole[3], h12: SK.hole[11], total: SK.total, money: SK.money }; });
  console.log('HOLE 4', JSON.stringify(sk.h4), '| HOLE 12', JSON.stringify(sk.h12));
  console.log('TOTALS', sk.total, 'MONEY $1', sk.money);
  await pa.goto('http://localhost:8765/#strokes'); await pa.fill('#rkv', '2');
  await pa.screenshot({ path: OUT + '02-strokes.png', fullPage: true });
  console.log('MONEY after $2', await pa.evaluate(() => skinsCalc(S.round).money));
  await pa.goto('http://localhost:8765/#card'); await pa.waitForSelector('table.card');
  await pa.screenshot({ path: OUT + '03-card.png', fullPage: true });
  console.log('ERRORS', pa.errs);
  await b.close();
})();

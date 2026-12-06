const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const fs = require('fs');
const OUT = __dirname + '/out/v3-';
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
  await pa.evaluate(p => { localStorage.setItem('gs.rounds', JSON.stringify(p)); localStorage.setItem('gs.players', JSON.stringify([{ name: 'Me', hcp: '' }, { name: 'Dave', hcp: '' }, { name: 'Mike', hcp: '' }, { name: 'Tom', hcp: '' }])); }, past);
  await pa.reload();
  await pa.screenshot({ path: OUT + '01-home.png', fullPage: true });
  // players & handicaps
  await pa.click('text=Players & handicaps');
  await pa.screenshot({ path: OUT + '02-players.png', fullPage: true });
  console.log('PLAYERS', await pa.$$eval('.list .item', els => els.map(e => e.innerText.replace(/\n+/g, ' | '))));
  await pa.click('text=Dave');
  await pa.fill('#offi', '9.5'); await pa.click('#offf button');
  await pa.screenshot({ path: OUT + '03-player-dave.png', fullPage: true });
  await pa.goto('http://localhost:8765/#player-me');
  console.log('ME TILES', await pa.$$eval('.sum .panel', els => els.map(e => e.innerText.replace(/\n+/g, ' '))));
  await pa.screenshot({ path: OUT + '04-player-me.png', fullPage: true });
  // trends
  await pa.goto('http://localhost:8765/#trends'); await pa.waitForSelector('#tsvg polyline');
  const box = await pa.$eval('#tsvg', e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await pa.mouse.move(box.x + box.w * 0.55, box.y + box.h / 2);
  await pa.screenshot({ path: OUT + '05-trends.png', fullPage: true });
  await pa.selectOption('#tm', 'index'); await pa.waitForTimeout(200);
  await pa.screenshot({ path: OUT + '06-trends-index.png', fullPage: true });
  await pa.goto('http://localhost:8765/#course-' + encodeURIComponent('way/555'));
  await pa.screenshot({ path: OUT + '07-course.png', fullPage: true });
  // new round with stats
  await pa.goto('http://localhost:8765/#home');
  await pa.click('text=Find my course'); await pa.waitForSelector('text=Start round');
  console.log('HINT', await pa.$eval('#plist ~ p, .panel p.mute.small', e => e.innerText).catch(() => 'none'));
  console.log('HCP BOXES', await pa.$$eval('[data-pf="hcp"]', els => els.map(e => e.value)));
  await pa.click('text=Track stats');
  await pa.screenshot({ path: OUT + '08-setup.png', fullPage: true });
  await pa.click('text=Start round'); await pa.waitForSelector('.skbar');
  for (let pi = 0; pi < 4; pi++) { await pa.click(`[data-a="set"][data-p="${pi}"]`); await pa.click(`[data-a="fw"][data-v="${pi % 2 ? 0 : 1}"][data-p="${pi}"]`); await pa.click(`[data-a="pset"][data-p="${pi}"]`); }
  await pa.click('[data-a="inc"][data-p="3"]');
  await pa.screenshot({ path: OUT + '09-hole1-stats.png', fullPage: true });
  // walk to hole 2 tee -> auto switch (hole 1 fully scored)
  for (let k = 0; k < 3; k++) { await A.ctx.setGeolocation({ ...tee(1), latitude: tee(1).latitude + k * 1e-6 }); await pa.waitForTimeout(400); }
  console.log('AFTER WALK TO HOLE 2 TEE, cur hole =', await pa.evaluate(() => S.round.holes[S.round.cur].n));
  // walk to hole 5 without scoring hole 2 -> banner
  for (let k = 0; k < 3; k++) { await A.ctx.setGeolocation({ ...tee(4), latitude: tee(4).latitude + k * 1e-6 }); await pa.waitForTimeout(400); }
  console.log('BANNER', await pa.$eval('#gpsbar', e => e.innerText.replace(/\n/g, ' ')));
  await pa.screenshot({ path: OUT + '10-gps-banner.png' });
  await pa.click('#gpsbar [data-a="gohole"]');
  console.log('AFTER GO, cur hole =', await pa.evaluate(() => S.round.holes[S.round.cur].n));
  // fill the rest of the round
  await pa.evaluate(() => { const r = S.round; r.s = r.s.map((s, pi) => s.map((v, i) => v ?? r.holes[i].par + ((i + pi) % 3 === 0 ? 1 : 0) - (i === 6 && pi === 0 ? 1 : 0))); r.p = r.p.map(p => p.map(v => v ?? 2)); save('round'); });
  await pa.goto('http://localhost:8765/#card'); await pa.waitForSelector('table.card');
  await pa.screenshot({ path: OUT + '11-card.png', fullPage: true });
  // share image
  await pa.evaluate(() => { window.__shared = null; navigator.canShare = () => true; navigator.share = async d => { window.__shared = { text: d.text, b64: d.files ? await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(d.files[0]); }) : null }; }; });
  await pa.click('[data-a="share"]'); await pa.waitForFunction(() => window.__shared);
  const sh = await pa.evaluate(() => window.__shared);
  fs.writeFileSync(OUT + '12-share.png', Buffer.from(sh.b64.split(',')[1], 'base64'));
  console.log('SHARE TEXT\n' + sh.text);
  await pa.click('text=Finish & save round'); await pa.waitForTimeout(300);
  // connect shared history
  await pa.goto('http://localhost:8765/#sync');
  await pa.screenshot({ path: OUT + '13-sync-setup.png', fullPage: true });
  await pa.fill('#su', SCRIPT); await pa.fill('#sk', 'birdies'); await pa.fill('#sa', 'eagle123'); await pa.click('#syncf button.pri');
  await pa.waitForSelector('text=Invite your group'); await pa.waitForTimeout(300);
  await pa.screenshot({ path: OUT + '14-sync-on.png', fullPage: true });
  const scores = backend.sheets.find(s => s.name === 'Scores'), data = backend.sheets.find(s => s.name === 'Data');
  console.log('SHEET: rounds', data.rows.length - 1, '| score rows', scores.rows.length - 1, '| sample', JSON.stringify(scores.rows[scores.rows.length - 1].slice(0, 15)));
  const invite = await pa.evaluate(() => inviteLink());
  // second phone joins
  const B = await mk(tee(0)), pb = B.page;
  await pb.goto(invite.replace(location => location, '').replace(/^https?:\/\/[^/]+/, 'http://localhost:8765'));
  await pb.screenshot({ path: OUT + '15-join.png' }); await pb.click('[data-a="dojoin"]'); await pb.waitForSelector('text=Invite your group');
  await pb.goto('http://localhost:8765/#players'); await pb.waitForTimeout(300);
  console.log('PHONE B PLAYERS', await pb.$$eval('.list .item', els => els.map(e => e.innerText.replace(/\n+/g, ' | '))));
  // B is view-only: no delete button, and a forced upload is refused by the sheet
  await pb.goto('http://localhost:8765/#card-seed0'); await pb.waitForTimeout(300);
  console.log('B view-only: delete buttons', await pb.locator('text=Delete round').count(), '| sheet says', await pb.evaluate(() => sheetApi(S.sync.url, S.sync.key, { deletes: ['seed0'] }).then(() => 'accepted', e => e.code)));
  // B signs in as admin, then deletes a round, and A sees it gone
  await pb.goto('http://localhost:8765/#sync'); await pb.fill('#adp', 'eagle123'); await pb.click('#admf button'); await pb.waitForSelector('text=Sign out of admin');
  await pb.goto('http://localhost:8765/#card-seed0'); await pb.click('text=Delete round'); await pb.click('#modal [data-r="1"]'); await pb.waitForTimeout(600);
  await pa.evaluate(() => syncNow(true)); await pa.waitForTimeout(400);
  console.log('A rounds after B deleted one:', await pa.evaluate(() => S.rounds.length), '| sheet rounds', data.rows.length - 1);
  console.log('ERRORS A', pa.errs, 'B', pb.errs);
  await b.close();
})();

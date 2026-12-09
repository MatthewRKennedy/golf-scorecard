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
// ---------- checks ----------
const checks = [];
const ok = (name, cond, detail = '') => { checks.push(!!cond); console.log(cond ? 'PASS ' + name : 'FAIL ' + name + '  → ' + detail); };
const J = x => JSON.stringify(x);
const eq = (name, actual, expected) => ok(name, J(actual) === J(expected), 'expected ' + J(expected) + ', got ' + J(actual));
const until = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
// ---------- the rules, worked out here independently of the app's code ----------
const sum = a => a.reduce((x, y) => x + y, 0);
const r1 = x => Math.round(x * 10 + 1e-9) / 10;
const H = pars.map((p, i) => ({ n: i + 1, par: p, hcp: hcps[i] }));
// n strokes go on the hardest holes first (hole handicap 1, 2, 3 ...); past 18, a second round of strokes starts again at 1
const strokesOn = (hs, n) => { const ord = hs.map((_, i) => i).sort((a, b) => hs[a].hcp - hs[b].hcp), out = hs.map(() => 0); for (let k = 0; k < n; k++) out[ord[k % hs.length]]++; return out; };
const holesWith = (hs, n) => strokesOn(hs, n).map((v, i) => v ? hs[i].n + (v > 1 ? 'x' + v : '') : null).filter(Boolean).join(',');
// everyone plays off the low man: strokes = own handicap - lowest handicap in the group
const offLow = hs => { const xs = hs.filter(h => h !== ''), lo = Math.min(...xs.map(Number)); return hs.map(h => h === '' ? '' : String(Number(h) - lo)); };
// Skins: lowest score on the hole (net of strokes if net) wins it alone; a tie carries the skin to the next hole when carry is on.
// Birdie bonus: a skin per stroke under par; each marked extra (Sandy, Greenie...) is a skin. Each skin is paid by every other player.
function skinsRef(r, rc) {
  const k = r.skins, np = r.players.length, won = Array(np).fill(0), bonus = Array(np).fill(0), hole = [];
  let carry = 0;
  r.holes.forEach((h, i) => {
    r.players.forEach((_, pi) => { const v = r.s[pi][i]; if (k.birdie && v < h.par) bonus[pi] += h.par - v; bonus[pi] += ((r.bx && r.bx[pi] && r.bx[pi][i]) || []).length; });
    const sc = r.players.map((_, pi) => r.s[pi][i] - (k.net ? rc[pi][i] : 0)), lo = Math.min(...sc), who = sc.map((v, pi) => v === lo ? pi : -1).filter(x => x >= 0), worth = 1 + carry;
    if (who.length === 1) { won[who[0]] += worth; hole.push({ win: who[0], worth, carried: carry }); carry = 0; }
    else { hole.push({ win: -1, worth, carried: carry }); carry = k.carry ? worth : 0; }
  });
  const total = won.map((w, pi) => w + bonus[pi]), all = sum(total), v = Number(k.value) || 0;
  return { hole, won, bonus, total, money: total.map(t => v * (t * np - all)) };
}
// WHS differential: adjusted gross (net double bogey = par + 2 + strokes from the course handicap) vs rating and slope;
// a round with no rating uses par and slope 113
const diffRef = (r, pi) => { const rc = strokesOn(r.holes, Number(r.players[pi].hcp)), ags = sum(r.s[pi].map((v, i) => Math.min(v, r.holes[i].par + 2 + rc[i]))), rt = r.rating || { cr: sum(r.holes.map(h => h.par)), slope: 113 }; return r1(113 / rt.slope * (ags - rt.cr)); };
// WHS index: the lowest k of the latest (up to 20) differentials, averaged, plus the adjustment for few rounds
const WHS_T = { 3: [1, -2], 4: [1, -1], 5: [1, 0], 6: [2, -1], 7: [2, 0], 8: [2, 0], 9: [3, 0], 10: [3, 0], 11: [3, 0], 12: [4, 0], 13: [4, 0], 14: [4, 0], 15: [5, 0], 16: [5, 0], 17: [6, 0], 18: [6, 0], 19: [7, 0], 20: [8, 0] };
const indexRef = d => { d = d.slice(0, 20); if (d.length < 3) return null; const [k, adj] = WHS_T[d.length]; return r1(r1(sum(d.slice().sort((a, b) => a - b).slice(0, k)) / k) + adj); };
const playedBy = (rounds, name) => rounds.filter(r => r.players.some(p => p.name === name)).sort((a, b) => b.date.localeCompare(a.date));
const indexOf = (rounds, name) => indexRef(playedBy(rounds, name).map(r => diffRef(r, r.players.findIndex(p => p.name === name))));
// with no course rating known, the course handicap is the index rounded to a whole number
const courseHcpRef = idx => String(Math.round(idx));
const stableford = (s, hs, rc) => sum(s.map((v, i) => Math.max(0, 2 + hs[i].par + rc[i] - v)));
const pctRef = (a, b) => Math.round(100 * a / b) + '%';
const girOf = (r, pi) => r.s[pi].filter((v, i) => v - r.p[pi][i] <= r.holes[i].par - 2).length;
const firOf = (r, pi) => [r.fw[pi].filter(x => x === true).length, r.fw[pi].filter(x => x != null).length];
// the players list: "Name | N rounds · avg G | X index" (or "X official")
const byName = o => Object.keys(o).sort().map(k => [k, o[k]]);
const parsePlayers = items => byName(Object.fromEntries(items.map(t => { const m = t.match(/^(.+?) \| (\d+) rounds? · avg ([\d.]+) \| ([\d.]+) (index|official)/); return m ? [m[1], { n: +m[2], avg: m[3], idx: m[4], src: m[5] }] : [t, null]; })));
const expectPlayers = (rounds, official = {}) => Object.fromEntries(['Me', 'Dave', 'Mike', 'Tom'].map(n => { const rs = playedBy(rounds, n), g = rs.map(r => sum(r.s[r.players.findIndex(p => p.name === n)]));
  return [n, { n: rs.length, avg: (sum(g) / g.length).toFixed(1), idx: official[n] != null ? official[n].toFixed(1) : indexOf(rounds, n).toFixed(1), src: official[n] != null ? 'official' : 'index' }]; }));
const expectP = (rounds, official) => byName(expectPlayers(rounds, official));
// GPS fixes arrive one at a time and the app wants two in a row on the same hole, so keep standing there until it reacts
const walk = async (ctx, page, pos, done) => { for (let k = 0; k < 30; k++) { await ctx.setGeolocation({ ...pos, latitude: pos.latitude + k * 1e-6 }); await page.waitForTimeout(300); if (await done()) return true; } return false; };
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
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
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
  await pa.click('text=Players & handicaps'); await pa.waitForSelector('.list .item');
  await pa.screenshot({ path: OUT + '02-players.png', fullPage: true });
  eq('players list: rounds, average and calculated index from the 8 seeded rounds', parsePlayers(await pa.$$eval('.list .item', els => els.map(e => e.innerText.replace(/\n+/g, ' | ')))), expectP(past));
  await pa.click('text=Dave');
  await pa.fill('#offi', '9.5'); await pa.click('#offf button');
  await pa.waitForFunction(() => (S.roster.find(p => p.key === 'dave') || {}).official == 9.5);
  await pa.screenshot({ path: OUT + '03-player-dave.png', fullPage: true });
  await pa.goto('http://localhost:8765/#player-me'); await pa.waitForSelector('.sum .panel');
  const tiles = await pa.$$eval('.sum .panel', els => els.map(e => e.innerText.replace(/\n+/g, ' ')));
  const tile = label => tiles.find(t => t.startsWith(label)) || '(no ' + label + ' tile)';
  { const rs = playedBy(past, 'Me'), g = rs.map(r => sum(r.s[0])), putts = sum(rs.map(r => sum(r.p[0]))), fir = rs.map(r => firOf(r, 0)), gir = sum(rs.map(r => girOf(r, 0)));
    const skins = sum(rs.map(r => skinsRef(r, r.players.map(() => H.map(() => 0))).total[0]));
    eq('Me: handicap index tile', tile('Handicap index'), `Handicap index ${indexOf(past, 'Me').toFixed(1)} best 2 of last 8`);
    eq('Me: rounds tile', tile('Rounds'), `Rounds ${rs.length} ${rs.length} full 18s`);
    eq('Me: average tile', tile('Average'), `Average 18 ${(sum(g) / g.length).toFixed(1)} best ${Math.min(...g)}`);
    eq('Me: putts tile', tile('Putts'), `Putts / 18 ${(putts / rs.length).toFixed(1)}`);
    eq('Me: fairways tile', tile('Fairways'), `Fairways ${pctRef(sum(fir.map(x => x[0])), sum(fir.map(x => x[1])))}`);
    eq('Me: greens in regulation tile', tile('Greens'), `Greens in reg. ${pctRef(gir, 18 * rs.length)}`);
    eq('Me: skins tile (gross skins, carries, birdie bonus)', tile('Skins'), `Skins won ${skins} in ${rs.length} skins games`); }
  await pa.screenshot({ path: OUT + '04-player-me.png', fullPage: true });
  // trends
  await pa.goto('http://localhost:8765/#trends'); await pa.waitForSelector('#tsvg polyline');
  const box = await pa.$eval('#tsvg', e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await pa.mouse.move(box.x + box.w * 0.55, box.y + box.h / 2);
  await pa.screenshot({ path: OUT + '05-trends.png', fullPage: true });
  await pa.selectOption('#tm', 'index'); await pa.waitForSelector('#tsvg polyline');
  await pa.screenshot({ path: OUT + '06-trends-index.png', fullPage: true });
  await pa.goto('http://localhost:8765/#course-' + encodeURIComponent('way/555'));
  await pa.screenshot({ path: OUT + '07-course.png', fullPage: true });
  // new round with stats
  await pa.goto('http://localhost:8765/#home');
  await pa.click('text=Find my course'); await pa.waitForSelector('text=Start round');
  const hint = await pa.$eval('#plist ~ p, .panel p.mute.small', e => e.innerText).catch(() => 'none');
  ok('setup explains strokes off the low man', /a 7 against a 5 gets 2 strokes, on the holes with hole handicap 1 and 2/.test(hint), hint);
  const names = ['Me', 'Dave', 'Mike', 'Tom'], hc = names.map(n => n === 'Dave' ? courseHcpRef(9.5) : courseHcpRef(indexOf(past, n)));
  eq('handicap boxes: index rounded (Dave\'s official 9.5 -> 10)', await pa.$$eval('[data-pf="hcp"]', els => els.map(e => e.value)), hc);
  const st = offLow(hc).map(Number);
  await pa.click('text=Track stats');
  await pa.screenshot({ path: OUT + '08-setup.png', fullPage: true });
  await pa.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pa.click('text=Start round'); await pa.waitForSelector('.skbar');
  for (let pi = 0; pi < 4; pi++) { await pa.click(`[data-a="set"][data-p="${pi}"]`); await pa.click(`[data-a="fw"][data-v="${pi % 2 ? 0 : 1}"][data-p="${pi}"]`); await pa.click(`[data-a="pset"][data-p="${pi}"]`); }
  await pa.click('[data-a="inc"][data-p="3"]');
  eq('hole 1 entered as par, par, par, bogey', await pa.evaluate(() => S.round.s.map(s => s[0])), [4, 4, 4, 5]);
  await pa.screenshot({ path: OUT + '09-hole1-stats.png', fullPage: true });
  const curHole = () => pa.evaluate(() => S.round.holes[S.round.cur].n);
  // walk to hole 2 tee -> auto switch (hole 1 fully scored)
  await walk(A.ctx, pa, tee(1), async () => await curHole() === 2);
  eq('GPS: hole 1 all scored, standing on hole 2 tee moves to hole 2', await curHole(), 2);
  // walk to hole 5 without scoring hole 2 -> banner, no jump
  await walk(A.ctx, pa, tee(4), () => pa.$('#gpsbar [data-a="gohole"]'));
  const banner = await pa.$eval('#gpsbar', e => e.innerText.replace(/\s+/g, ' ').trim());
  ok('GPS: hole 2 not scored, on hole 5 tee shows "You\'re on hole 5 · Go"', /You're on hole 5 Go/.test(banner), banner);
  eq('GPS: stays on hole 2 until Go is tapped', await curHole(), 2);
  await pa.screenshot({ path: OUT + '10-gps-banner.png' });
  await pa.click('#gpsbar [data-a="gohole"]');
  eq('GPS: Go moves to hole 5', await curHole(), 5);
  // fill the rest of the round
  await pa.evaluate(() => { const r = S.round; r.s = r.s.map((s, pi) => s.map((v, i) => v ?? r.holes[i].par + ((i + pi) % 3 === 0 ? 1 : 0) - (i === 6 && pi === 0 ? 1 : 0))); r.p = r.p.map(p => p.map(v => v ?? 2)); save('round'); });
  const s = names.map((_, pi) => pars.map((p, i) => i === 0 ? p + (pi === 3 ? 1 : 0) : p + ((i + pi) % 3 === 0 ? 1 : 0) - (i === 6 && pi === 0 ? 1 : 0)));
  const fw = names.map((_, pi) => pars.map((p, i) => i === 0 ? pi % 2 === 0 : null));
  const today = await pa.evaluate(() => today());
  const kset = await pa.evaluate(() => S.round.skins);
  ok('new round skins default: on, net, ties carry, $1', kset.on && kset.net && kset.carry && kset.value === '1', J(kset));
  const nr = { id: null, date: today, holes: H, players: names.map((n, i) => ({ name: n, hcp: hc[i] })), s, p: names.map(() => pars.map(() => 2)), fw, bx: names.map(() => pars.map(() => [])), skins: kset, rating: null };
  const nrc = st.map(n => strokesOn(H, n)), nsk = skinsRef(nr, nrc);
  await pa.goto('http://localhost:8765/#card'); await pa.waitForSelector('table.card');
  await pa.screenshot({ path: OUT + '11-card.png', fullPage: true });
  // share image
  await pa.evaluate(() => { window.__shared = null; navigator.canShare = () => true; navigator.share = async d => { window.__shared = { text: d.text, b64: d.files ? await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(d.files[0]); }) : null }; }; });
  await pa.click('[data-a="share"]'); await pa.waitForFunction(() => window.__shared);
  const sh = await pa.evaluate(() => window.__shared);
  fs.writeFileSync(OUT + '12-share.png', Buffer.from(sh.b64.split(',')[1], 'base64'));
  ok('share includes a picture', /^data:image\/png/.test(sh.b64), sh.b64.slice(0, 30));
  const lines = sh.text.split('\n');
  ok('share text names the course', lines[0].startsWith('Maple Hollow Golf Club'), lines[0]);
  names.forEach((n, pi) => {
    const g = sum(s[pi]), tp = g - 72, li = lines.findIndex(l => l.startsWith(n + ':'));
    eq(`share: ${n} gross, to par, net (after ${st[pi]} strokes), stableford points`, lines[li], `${n}: ${g} (${tp > 0 ? '+' : ''}${tp}) · net ${g - st[pi]} · ${stableford(s[pi], H, nrc[pi])} pts`);
    eq(`share: ${n} hole-by-hole scores`, (lines[li + 1] || '').trim(), s[pi].join(' '));
  });
  const skLine = lines.find(l => l.startsWith('Skins:')) || '';
  const sgn = m => m < 0 ? '−' : m > 0 ? '+' : '';
  eq('share: skins won and money ($1 a skin, net, carries)', skLine, 'Skins: ' + names.map((n, pi) => `${n} ${nsk.total[pi]} (${sgn(nsk.money[pi])}$${Math.abs(nsk.money[pi])})`).join(', '));
  eq('share: Tom wins 14 skins (by hand)', nsk.total, [0, 0, 0, 14]);
  { // settle up: whoever is down pays whoever is up
    const owe = names.map((n, pi) => ({ n, m: nsk.money[pi] })), pay = [], cr = owe.filter(x => x.m > 0).map(x => ({ ...x })), db = owe.filter(x => x.m < 0).map(x => ({ ...x, m: -x.m }));
    for (const d of db) for (const c of cr) { const a = Math.min(d.m, c.m); if (a > 0) { pay.push(`${d.n} pays ${c.n} $${a}`); d.m -= a; c.m -= a; } }
    eq('share: settle up', lines.slice(lines.findIndex(l => l.startsWith('Settle up')) + 1).map(l => l.trim()).filter(Boolean).sort(), pay.sort());
  }
  await pa.click('text=Finish & save round');
  await pa.waitForFunction(() => !S.round && location.hash.startsWith('#card-'));
  nr.id = await pa.evaluate(() => location.hash.slice(6));
  const all = [nr, ...past];
  eq('round saved to history', await pa.evaluate(() => S.rounds.length), past.length + 1);
  // connect shared history
  await pa.goto('http://localhost:8765/#sync');
  await pa.screenshot({ path: OUT + '13-sync-setup.png', fullPage: true });
  await pa.fill('#su', SCRIPT); await pa.fill('#sk', 'birdies'); await pa.fill('#sa', 'eagle123'); await pa.click('#syncf button.pri');
  await pa.waitForSelector('text=Invite your group');
  await pa.waitForFunction(() => !S.outbox.length && !syncing);
  await pa.screenshot({ path: OUT + '14-sync-on.png', fullPage: true });
  const scores = backend.sheets.find(s => s.name === 'Scores'), data = backend.sheets.find(s => s.name === 'Data');
  eq('sheet: every round uploaded (Data tab)', data.rows.length - 1, all.length);
  eq('sheet: one Scores row per player per round', scores.rows.length - 1, all.length * 4);
  { const bad = [];
    all.forEach(r => {
      const sk = skinsRef(r, r.players.map((p, pi) => strokesOn(H, r === nr ? st[pi] : Number(p.hcp)))), net = r.players.map(p => p.hcp);
      r.players.forEach((p, pi) => {
        const row = scores.rows.find(x => x[x.length - 1] === r.id && x[4] === p.name);
        if (!row) return bad.push(`${r.id}/${p.name}: no row`);
        const g = sum(r.s[pi]), f = firOf(r, pi);
        const want = { Date: r.date, Tees: 'White', Holes: 18, Gross: g, 'To par': g - 72, Handicap: Number(p.hcp), Strokes: r === nr ? st[pi] : '', Net: g - Number(net[pi]), Differential: diffRef(r, pi),
          Skins: sk.total[pi], 'Skins $': sk.money[pi], Putts: sum(r.p[pi]), Fairways: `${f[0]} of ${f[1]}`, 'Greens in reg.': `${girOf(r, pi)} of 18` };
        const hdr = scores.rows[0];
        Object.entries(want).forEach(([k, v]) => { const got = row[hdr.indexOf(k)]; if (String(got) !== String(v)) bad.push(`${r.id}/${p.name} ${k}: want ${v} got ${got}`); });
        if (J(row.slice(hdr.indexOf('H1'), hdr.indexOf('H18') + 1)) !== J(r.s[pi])) bad.push(`${r.id}/${p.name} holes`);
      });
    });
    ok('sheet: Scores rows (gross, to par, handicap, strokes, net, differential, skins, $, putts, fairways, GIR, H1-H18)', !bad.length, bad.slice(0, 6).join('; ')); }
  const invite = await pa.evaluate(() => inviteLink());
  // second phone joins
  const B = await mk(tee(0)), pb = B.page;
  await pb.goto(invite.replace(/^https?:\/\/[^/]+/, 'http://localhost:8765'));
  await pb.screenshot({ path: OUT + '15-join.png' }); await pb.click('[data-a="dojoin"]'); await pb.waitForSelector('text=Invite your group');
  await pb.waitForFunction(n => S.rounds.length === n, all.length, { timeout: 10000 }).catch(() => {});
  eq('phone B: joining downloads every round', await pb.evaluate(() => S.rounds.length), all.length);
  await pb.goto('http://localhost:8765/#players'); await pb.waitForSelector('.list .item');
  eq('phone B players: 9 rounds each, Dave\'s official 9.5 came across, others recalculated', parsePlayers(await pb.$$eval('.list .item', els => els.map(e => e.innerText.replace(/\n+/g, ' | ')))), expectP(all, { Dave: 9.5 }));
  // B is view-only: no delete button, and a forced upload is refused by the sheet
  await pb.goto('http://localhost:8765/#card-seed0'); await pb.waitForSelector('table.card');
  eq('phone B (view-only): no Delete round button', await pb.locator('text=Delete round').count(), 0);
  eq('phone B (view-only): the sheet refuses a delete', await pb.evaluate(() => sheetApi(S.sync.url, S.sync.key, { deletes: ['seed0'] }).then(() => 'accepted', e => e.code)), 'viewonly');
  eq('sheet still has every round', data.rows.length - 1, all.length);
  // B signs in as admin, then deletes a round, and A sees it gone
  await pb.goto('http://localhost:8765/#sync'); await pb.fill('#adp', 'eagle123'); await pb.click('#admf button'); await pb.waitForSelector('text=Sign out of admin');
  await pb.goto('http://localhost:8765/#card-seed0'); await pb.click('text=Delete round'); await pb.click('#modal [data-r="1"]');
  await until(() => data.rows.length - 1 === all.length - 1);
  eq('admin phone B: delete reaches the sheet (Data tab)', data.rows.length - 1, all.length - 1);
  ok('admin phone B: the deleted round\'s Scores rows are gone', !scores.rows.some(x => x[x.length - 1] === 'seed0'), scores.rows.filter(x => x[x.length - 1] === 'seed0').length + ' rows left');
  await pa.evaluate(() => syncNow(true));
  await pa.waitForFunction(() => !syncing && !S.rounds.some(r => r.id === 'seed0'), null, { timeout: 10000 }).catch(() => {});
  eq('phone A: round deleted on phone B is gone after a sync', await pa.evaluate(() => [S.rounds.length, S.rounds.some(r => r.id === 'seed0')]), [all.length - 1, false]);
  eq('no page errors on phone A', pa.errs, []);
  eq('no page errors on phone B', pb.errs, []);
  const failed = checks.filter(c => !c).length;
  console.log(failed ? `SOME FAILED (${failed} of ${checks.length})` : `ALL PASSED (${checks.length} checks)`);
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log('FAIL test crashed  → ' + e.message); process.exit(1); });

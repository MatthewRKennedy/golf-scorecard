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
  await pa.click('text=Find my course'); await pa.waitForSelector('text=Start round');
  const chips = await pa.$$eval('.chips button', b => b.map(x => x.innerText + (x.getAttribute('aria-pressed') === 'true' ? '*' : '')));
  eq('player chips: the usual four picked, Gary (from history) offered', chips.slice().sort(), ['Dave*', 'Gary', 'Me*', 'Mike*', 'Tom*']);
  const rows = () => pa.$$eval('[data-pf="name"]', e => e.map(x => x.value));
  await pa.click('.chips >> text=Gary'); eq('tapping Gary adds his row', await rows(), ['Me', 'Dave', 'Mike', 'Tom', 'Gary']);
  await pa.click('.chips >> text=Gary'); eq('tapping Gary again removes it', await rows(), ['Me', 'Dave', 'Mike', 'Tom']);
  // handicaps come from each player's index (Me has 9 rounds counting the one with Gary, the others 8); the course has no rating
  const names = ['Me', 'Dave', 'Mike', 'Tom'], idx = names.map(n => indexOf(past, n)), hc = idx.map(courseHcpRef);
  const hcpBoxes = await pa.$$eval('[data-pf="hcp"]', e => e.map(x => x.value));
  eq('handicap boxes filled from each index (' + idx.join(', ') + ')', hcpBoxes, hc);
  eq('strokes fill in off the low man', await pa.$$eval('[data-pf="strokes"]', e => e.map(x => x.value)), offLow(hc));
  await pa.fill('[data-pf="strokes"][data-i="3"]', '20');
  await pa.screenshot({ path: OUT + '01-setup.png', fullPage: true });
  await pa.click('[data-a="skset"][data-k="on"][data-v="1"]');
  await pa.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pa.click('.actbar >> text=Start round'); await pa.waitForSelector('.skbar');
  const st = offLow(hc).map(Number); st[3] = 20;
  const rc = await pa.evaluate(() => S.round.players.map((p, pi) => ({ n: p.name, strokes: p.strokes, holes: recv(S.round, pi).map((v, i) => v ? S.round.holes[i].n + (v > 1 ? 'x' + v : '') : null).filter(Boolean).join(',') })));
  rc.forEach((x, pi) => { eq(`${x.n}: strokes in the round`, x.strokes, String(st[pi])); eq(`${x.n}: ${st[pi]} strokes on the hardest holes`, x.holes, holesWith(H, st[pi])); });
  eq('Tom\'s 20 strokes: one on every hole, a second on hcp 1 and 2 (holes 4, 12)', rc[3].holes, '1,2,3,4x2,5,6,7,8,9,10,11,12x2,13,14,15,16,17,18');
  await pa.screenshot({ path: OUT + '02-hole1.png' });
  const d = [[0,1,-1,0,1,0,0,-1,0, 0,1,0,-1,0,0,1,0,0],[1,0,0,1,0,1,1,0,1, 1,0,1,1,1,0,0,1,1],[0,0,1,0,-1,1,0,1,0, 1,1,0,0,1,-1,0,0,1],[2,1,1,1,1,1,2,1,1, 1,2,1,1,1,1,2,1,1]];
  const s = d.map(row => row.map((x, i) => pars[i] + x)), bx = names.map(() => pars.map(() => [])); bx[2][4].push('Sandy');
  await pa.evaluate(([s]) => { const r = S.round; r.s = s; r.bx[2][4].push('Sandy'); save('round'); }, [s]);
  const kset = await pa.evaluate(() => S.round.skins);
  ok('new round skins: net, ties carry, birdie bonus, $1', kset.on && kset.net && kset.carry && kset.birdie && kset.value === '1', J(kset));
  const ref = skinsRef({ holes: H, players: names, s, bx, skins: kset }, st.map(n => strokesOn(H, n)));
  const SK = await pa.evaluate(() => { const x = skinsCalc(S.round); return { hole: x.hole, total: x.total, money: x.money }; });
  eq('skins hole by hole', SK.hole.map(h => h.st === 'won' ? h.p + ':' + h.worth : h.st), ref.hole.map(h => h.win >= 0 ? h.win + ':' + h.worth : 'tie'));
  eq('skins totals (wins + birdies + Mike\'s sandy)', SK.total, ref.total);
  eq('skins money', SK.money, ref.money);
  await pa.goto('http://localhost:8765/#card'); await pa.waitForSelector('table.card');
  await pa.screenshot({ path: OUT + '03-card.png', fullPage: true });
  const ini = ['Me', 'D', 'Mi', 'T'];
  eq('card skin row: winner\'s initials and skins, → for a carried tie', await pa.$$eval('tr.skrowc td.skc', t => t.map(x => x.innerText.replace(/\s+/g, ''))),
    ref.hole.map(h => h.win >= 0 ? ini[h.win] + (h.worth > 1 ? '×' + h.worth : '') : '→'));
  await pa.click('text=Strokes & bets');
  await pa.fill('[data-rf="strokes"][data-i="2"]', '6');
  await pa.screenshot({ path: OUT + '04-strokes.png', fullPage: true });
  await pa.click('text=Back to hole');
  eq('Mike changed to 6 strokes: on the 6 hardest holes', await pa.evaluate(() => recv(S.round, 2).map((v, i) => v ? S.round.holes[i].n : null).filter(Boolean).join(',')), holesWith(H, 6));
  await pa.goto('http://localhost:8765/#card'); await pa.click('text=Finish & save round');
  await pa.waitForFunction(() => !S.round && location.hash.startsWith('#card-'));
  const n1 = await pa.evaluate(() => S.rounds.length), rid = await pa.evaluate(() => location.hash.slice(6));
  eq('finishing adds the round to the 9 in history', n1, past.length + 1);
  await pa.click('text=Edit scores'); await pa.waitForSelector('text=Finish & save round');
  await pa.evaluate(() => { S.round.s[0][0] = 3; save('round'); });
  await pa.click('text=Finish & save round');
  await pa.waitForFunction(() => !S.round && location.hash.startsWith('#card-'));
  const re = await pa.evaluate(id => ({ n: S.rounds.length, copies: S.rounds.filter(r => r.id === id).length, h1: (S.rounds.find(r => r.id === id) || { s: [[]] }).s[0][0] }), rid);
  eq('re-finishing an edited round does not duplicate it', [re.n, re.copies], [n1, 1]);
  eq('the edit (hole 1 Me = 3) is saved', re.h1, 3);
  // rename + merge
  await pa.goto('http://localhost:8765/#player-mike'); await pa.click('text=Rename or merge'); await pa.fill('#rn', 'Michael'); await pa.click('#renf button');
  await pa.waitForFunction(() => location.hash !== '#player-mike');
  eq('rename goes to the renamed player\'s page', await pa.evaluate(() => location.hash), '#player-michael');
  const mikeN = playedBy(past, 'Mike').length + 1;
  eq('every round of Mike\'s now says Michael, none Mike', await pa.evaluate(() => [S.rounds.filter(r => r.players.some(p => p.name === 'Michael')).length, S.rounds.filter(r => r.players.some(p => p.name === 'Mike')).length]), [mikeN, 0]);
  await pa.goto('http://localhost:8765/#player-gary'); await pa.click('text=Rename or merge'); await pa.fill('#rn', 'tom'); await pa.click('#renf button'); await pa.click('#modal [data-r="1"]');
  await pa.waitForFunction(() => !liveRoster().some(p => p.key === 'gary'));
  eq('after merging Gary into Tom, the players are', await pa.evaluate(() => liveRoster().map(p => p.name).sort()), ['Dave', 'Me', 'Michael', 'Tom']);
  eq('Tom now has his rounds plus Gary\'s', await pa.evaluate(() => playerRecords('tom').length), playedBy(past, 'Tom').length + 1 + playedBy(past, 'Gary').length);
  eq('no round still lists Gary', await pa.evaluate(() => S.rounds.filter(r => r.players.some(p => p.name === 'Gary')).length), 0);
  await pa.goto('http://localhost:8765/#home'); await pa.screenshot({ path: OUT + '05-home.png', fullPage: true });
  eq('no page errors', pa.errs, []);
  const failed = checks.filter(c => !c).length;
  console.log(failed ? `SOME FAILED (${failed} of ${checks.length})` : `ALL PASSED (${checks.length} checks)`);
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log('FAIL test crashed  → ' + e.message); process.exit(1); });

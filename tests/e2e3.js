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
  // an existing user whose old saved skins settings were gross with no value
  await pa.evaluate(() => { localStorage.setItem('gs.skinprefs', JSON.stringify({ on: true, net: false, carry: true, birdie: true, types: 'Sandy, Greenie', value: '' })); localStorage.setItem('gs.players', JSON.stringify([{ name: 'Me', hcp: '' }, { name: 'Dave', hcp: '' }, { name: 'Mike', hcp: '' }, { name: 'Tom', hcp: '' }])); });
  await pa.reload();
  await pa.click('text=Find my course'); await pa.waitForSelector('text=Start round');
  // old gross / no-value skins settings are moved to net skins at $1 a skin
  eq('old skins settings with no value default to $1 a skin', await pa.inputValue('#skv'), '1');
  const strokes = () => pa.$$eval('[data-pf="strokes"]', e => e.map(x => x.value));
  await pa.fill('[data-pf="hcp"][data-i="0"]', '5'); await pa.fill('[data-pf="hcp"][data-i="1"]', '7');
  eq('strokes: a 7 against a 5 gets 2, blank handicaps get none', await strokes(), offLow(['5', '7', '', '']));
  eq('strokes: a 7 against a 5 gets 2 (by hand)', await strokes(), ['0', '2', '', '']);
  await pa.fill('[data-pf="hcp"][data-i="2"]', '12'); await pa.fill('[data-pf="hcp"][data-i="3"]', '18');
  eq('strokes with 5, 7, 12, 18 all off the 5', await strokes(), offLow(['5', '7', '12', '18']));
  await pa.fill('[data-pf="strokes"][data-i="3"]', '10');
  await pa.fill('[data-pf="hcp"][data-i="0"]', '4');
  eq('low man drops to 4: auto boxes follow, the typed 10 is kept', await strokes(), ['0', '3', '8', '10']);
  await pa.screenshot({ path: OUT + '01-setup.png', fullPage: true });
  await pa.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pa.click('.actbar >> text=Start round'); await pa.waitForSelector('.skbar');
  const set = await pa.evaluate(() => ({ net: S.round.skins.net, carry: S.round.skins.carry, value: S.round.skins.value, strokes: S.round.players.map(p => p.strokes) }));
  ok('round skins are net', set.net === true, J(set));
  eq('round skin value', set.value, '1');
  eq('round strokes carried from setup', set.strokes, ['0', '3', '8', '10']);
  const al = await pa.evaluate(() => S.round.players.map((p, pi) => recv(S.round, pi).map((v, i) => v ? S.round.holes[i].n + (v > 1 ? 'x' + v : '') : null).filter(Boolean).join(',')));
  [0, 3, 8, 10].forEach((n, pi) => eq(`player ${pi + 1}: ${n} strokes on the ${n} hardest holes`, al[pi], holesWith(H, n)));
  eq('Dave\'s 3 strokes on holes 2, 4, 12 (hcp 3, 1, 2)', al[1], '2,4,12');
  // Everyone bogeys, except:
  // Hole 4 (hardest): Me 4, Dave 5 (gets a stroke -> net 4), Mike 5 (stroke -> 4), Tom 6 (stroke -> 5) => tie Me/Dave/Mike, carry
  // Hole 12 (hcp 2, par 5): Me 6, Dave 6 (stroke -> 5 wins), Mike 7 (stroke -> 6), Tom 7 (stroke -> 6)
  const s = [0, 1, 2, 3].map(() => pars.map(p => p + 1));
  s[0][3] = 4; s[1][3] = 5; s[2][3] = 5; s[3][3] = 6; s[0][11] = 6; s[1][11] = 6; s[2][11] = 7; s[3][11] = 7;
  await pa.evaluate(s => { S.round.s = s; save('round'); }, s);
  const sk = await pa.evaluate(() => { const SK = skinsCalc(S.round); return { hole: SK.hole, total: SK.total, money: SK.money }; });
  const ref = skinsRef({ holes: H, players: [0, 1, 2, 3], s, skins: { net: true, carry: true, birdie: true, value: '1' } }, [0, 3, 8, 10].map(n => strokesOn(H, n)));
  ok('hole 4: net tie between Me, Dave and Mike, 3 skins carried in, 4 carry on', sk.hole[3].st === 'tie' && sk.hole[3].worth === 4 && sk.hole[3].carried === 3, J(sk.hole[3]));
  ok('hole 8: only Tom gets a stroke, so he wins the 8 skins carried to it', sk.hole[7].st === 'won' && sk.hole[7].p === 3 && sk.hole[7].worth === 8, J(sk.hole[7]));
  ok('hole 12: Dave wins on net, worth 4 (3 carried)', sk.hole[11].st === 'won' && sk.hole[11].p === 1 && sk.hole[11].worth === 4 && sk.hole[11].carried === 3, J(sk.hole[11]));
  eq('every hole matches the skins rules', sk.hole.map(h => h.st === 'won' ? h.p + ':' + h.worth : 'tie:' + h.worth), ref.hole.map(h => h.win >= 0 ? h.win + ':' + h.worth : 'tie:' + h.worth));
  eq('skins totals', sk.total, ref.total);
  eq('skins totals (by hand)', sk.total, [0, 4, 0, 12]);
  eq('money at $1 a skin', sk.money, ref.money);
  eq('money at $1 a skin (by hand)', sk.money, [-16, 0, -16, 32]);
  await pa.goto('http://localhost:8765/#strokes'); await pa.fill('#rkv', '2');
  await pa.waitForFunction(() => S.round.skins.value === '2');
  await pa.screenshot({ path: OUT + '02-strokes.png', fullPage: true });
  eq('money at $2 a skin', await pa.evaluate(() => skinsCalc(S.round).money), ref.money.map(m => m * 2));
  await pa.goto('http://localhost:8765/#card'); await pa.waitForSelector('table.card');
  await pa.screenshot({ path: OUT + '03-card.png', fullPage: true });
  eq('no page errors', pa.errs, []);
  const failed = checks.filter(c => !c).length;
  console.log(failed ? `SOME FAILED (${failed} of ${checks.length})` : `ALL PASSED (${checks.length} checks)`);
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log('FAIL test crashed  → ' + e.message); process.exit(1); });

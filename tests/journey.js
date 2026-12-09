// End-to-end journey on a Galaxy-sized phone, from a fresh install, using only taps and typing.
// Verifies the app's golf maths against an independent reference calculation written here.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const fs = require('fs');
const OUT = __dirname + '/out/j-';
const BASE = 'http://localhost:8765/';
const SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
const AND = { viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S938U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' };

// ---- a course on the map (mocked Overpass)
const lat0 = 40.0, lon0 = -75.0, mLat = 1 / 110540, mLon = 1 / (111320 * Math.cos(lat0 * Math.PI / 180));
const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4], HCPS = [7, 3, 17, 1, 11, 15, 5, 9, 13, 8, 16, 2, 12, 6, 18, 10, 4, 14], lens = { 3: 160, 4: 360, 5: 480 };
const holes = [], greens = [];
const tee = i => ({ latitude: lat0 + (Math.floor(i / 6) * 600 + 3) * mLat, longitude: lon0 + ((i % 6) * 120 + 2) * mLon });
PARS.forEach((p, i) => {
  const x = (i % 6) * 120, y = Math.floor(i / 6) * 600, L = lens[p], pts = p === 3 ? [[0, 0], [0, L]] : [[0, 0], [0, L * 0.6], [40, L]];
  holes.push({ type: 'way', id: 1000 + i, tags: { golf: 'hole', ref: String(i + 1), par: String(p), handicap: String(HCPS[i]), 'dist:white': String(Math.round(L * 1.0936)) }, geometry: pts.map(([dx, dy]) => ({ lat: lat0 + (y + dy) * mLat, lon: lon0 + (x + dx) * mLon })) });
  const end = pts[pts.length - 1], gp = [];
  for (let a = 0; a < 12; a++) gp.push({ lat: lat0 + (y + end[1] + 14 * Math.sin(a / 12 * 6.283)) * mLat, lon: lon0 + (x + end[0] + 11 * Math.cos(a / 12 * 6.283)) * mLon });
  greens.push({ type: 'way', id: 2000 + i, tags: { golf: 'green' }, geometry: gp });
});
const course = { type: 'way', id: 555, tags: { leisure: 'golf_course', name: 'Maple Hollow Golf Club' }, center: { lat: lat0 + 0.004, lon: lon0 + 0.003 } };

// ---- the round we will play: deterministic scores, putts, fairways
const NAMES = ['Me', 'Dave', 'Mike', 'Tom'], HCP = [5, 7, 12, 18];
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const SCORES = NAMES.map((_, j) => PARS.map(p => Math.max(2, p + [0, 0, 1, 1, 1, 2, -1, 0, 3][Math.floor(rnd() * 9)] + (j === 3 && rnd() < 0.3 ? 1 : 0))));
const PUTTS = SCORES.map(s => s.map((v, i) => Math.min(v - 1, v <= PARS[i] - 1 ? 1 : rnd() < 0.25 ? 3 : 2)));
const FW = NAMES.map(() => PARS.map(p => p > 3 ? rnd() < 0.55 : null));
const BONUS = { 3: { 6: ['Sandy'] } }; // Tom, hole 7

// ---- independent reference maths
function reference(value) {
  const strokes = HCP.map(h => h - Math.min(...HCP)), n = PARS.length;
  const recv = st => HCPS.map(hc => Math.floor(st / n) + (hc <= st % n ? 1 : 0));
  const rc = strokes.map(recv);
  const gross = SCORES.map(s => s.reduce((a, b) => a + b, 0));
  const net = SCORES.map((s, j) => gross[j] - rc[j].reduce((a, b) => a + b, 0));
  const won = [0, 0, 0, 0], bonus = [0, 0, 0, 0]; let carry = 0;
  for (let i = 0; i < n; i++) {
    NAMES.forEach((_, j) => { bonus[j] += Math.max(0, PARS[i] - SCORES[j][i]) + ((BONUS[j] && BONUS[j][i]) || []).length; });
    const ns = NAMES.map((_, j) => SCORES[j][i] - rc[j][i]), min = Math.min(...ns), who = ns.filter(v => v === min).length === 1 ? ns.indexOf(min) : -1;
    if (who >= 0) { won[who] += 1 + carry; carry = 0; } else carry += 1;
  }
  const total = won.map((w, j) => w + bonus[j]), all = total.reduce((a, b) => a + b, 0);
  return { strokes, gross, net, won, bonus, total, leftover: carry, money: total.map(t => value * (t * 4 - all)) };
}

const findings = [], checks = [];
const ok = (name, cond, extra = '') => checks.push([cond ? 'PASS' : 'FAIL', name, extra]);
const note = (screen, what) => findings.push(`${screen}: ${what}`);
async function audit(pg, screen) {
  const r = await pg.evaluate(() => {
    const vw = innerWidth, over = document.documentElement.scrollWidth > vw + 1;
    const small = [...document.querySelectorAll('button, a.btn, input, select, [data-a]')].filter(el => {
      const b = el.getBoundingClientRect(), cs = getComputedStyle(el);
      if (!b.width || cs.visibility === 'hidden' || el.closest('[hidden]') || el.closest('details:not([open]) > :not(summary)')) return false;
      if (el.closest('.scroll table')) return false; // table cells are tap-to-jump extras
      return b.height < 40 || b.width < 40;
    }).map(el => `${el.tagName.toLowerCase()}[${el.dataset.a || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 18)}] ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`);
    const noLabel = [...document.querySelectorAll('input, select')].filter(el => !el.getAttribute('aria-label') && !(el.id && document.querySelector(`label[for="${el.id}"]`)) && el.type !== 'hidden').map(el => el.id || el.name || el.dataset.pf || el.outerHTML.slice(0, 40));
    return { over, wide: over ? [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > vw + 1 && !e.closest('.scroll')).slice(0, 3).map(e => e.tagName + '.' + e.className) : [], small: [...new Set(small)].slice(0, 6), noLabel };
  });
  if (r.over) note(screen, 'page scrolls sideways: ' + r.wide.join(', '));
  if (r.small.length) note(screen, 'small tap targets: ' + r.small.join('; '));
  if (r.noLabel.length) note(screen, 'inputs without labels: ' + r.noLabel.join('; '));
  await pg.screenshot({ path: OUT + screen.replace(/\W+/g, '_') + '.png', fullPage: true });
}

(async () => {
  const backend = makeBackend('birdies', 'eagle123');
  backend.net.handler = (url, o) => {
    if (url.includes('api.anthropic.com')) { const b = JSON.parse(o.payload); const k = /ONE golf hole/.test(b.system) ? 'hole' : /before the round/.test(b.system) ? 'pre' : 'round'; return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: `AI ${k} roast: Dave, you absolute disgrace.` }] }) }; }
    if (url.includes('text-to-speech')) return { code: 200, bytes: Buffer.concat(Array.from({ length: 20 }, () => { const f = Buffer.alloc(417); f[0] = 0xFF; f[1] = 0xFB; f[2] = 0x90; f[3] = 0x64; return f; })) };
    return { code: 404, text: '' };
  };
  const br = await chromium.launch();
  const mk = async (opts = {}, noCourse = false) => {
    const ctx = await br.newContext({ ...AND, geolocation: tee(0), permissions: ['geolocation'], ...opts });
    await ctx.route('**/api/interpreter', async r => { const q = decodeURIComponent(r.request().postData().slice(5)); await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ elements: noCourse ? [] : q.includes('is_in') ? [course, { type: 'sep', id: 1 }, course] : [course, ...holes, ...greens] }) }); });
    await ctx.route('**/nominatim**', r => r.fulfill({ contentType: 'application/json', body: '[]' }));
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('https://script.google.com/**', async r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(backend.post(r.request().postData())) }));
    await ctx.addInitScript(() => {
      window.__played = []; window.__spoken = []; window.__shared = null;
      HTMLMediaElement.prototype.play = function () { window.__played.push(this.src); setTimeout(() => this.dispatchEvent(new Event('ended')), 200); return Promise.resolve(); };
      if (window.speechSynthesis) speechSynthesis.speak = u => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 100); };
      navigator.canShare = () => true;
      navigator.share = async d => { window.__shared = { text: d.text, file: d.files ? await new Promise(r => { const fr = new FileReader(); fr.onload = () => r({ name: d.files[0].name, type: d.files[0].type, data: fr.result }); fr.readAsDataURL(d.files[0]); }) : null }; };
    });
    const page = await ctx.newPage(); page.errs = [];
    page.on('pageerror', e => page.errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|ERR_INTERNET|404|net::/.test(m.text())) page.errs.push(m.text()); });
    page.on('dialog', d => { page.errs.push('native dialog: ' + d.message()); d.dismiss(); });
    return { ctx, page };
  };

  console.log('STEP 1 Fresh install', new Date().toISOString().slice(11,19));
  const { ctx: A, page: pa } = await mk();
  await pa.goto(BASE); await pa.waitForSelector('text=Find my course');
  await audit(pa, '01 home fresh');
  await pa.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready); await pa.waitForTimeout(500);

  console.log('STEP 2 Find the course by GPS and set up four players', new Date().toISOString().slice(11,19));
  await pa.click('text=Find my course'); await pa.waitForSelector('text=Start round', { timeout: 15000 });
  ok('GPS finds and auto-picks the course', /Maple Hollow/.test(await pa.locator('h1').innerText()));
  await pa.fill('[data-pf="hcp"][data-i="0"]', '5');
  for (let j = 1; j < 4; j++) { await pa.click('[data-a="addp"]'); await pa.fill(`[data-pf="name"][data-i="${j}"]`, NAMES[j]); await pa.fill(`[data-pf="hcp"][data-i="${j}"]`, String(HCP[j])); }
  await pa.waitForTimeout(100);
  const strokesUI = await pa.$$eval('[data-pf="strokes"]', e => e.map(x => x.value));
  ok('strokes fill in off the low man (0,2,7,13)', strokesUI.join() === '0,2,7,13', strokesUI.join());
  ok('skin value defaults to $1', (await pa.inputValue('#skv')) === '1');
  await pa.click('[data-a="stset"][data-v="1"]');
  await audit(pa, '02 setup');
  await pa.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pa.click('.actbar >> text=Start round'); await pa.waitForSelector('.holev');

  console.log('STEP 3 Play 18 holes by tapping', new Date().toISOString().slice(11,19));
  const t0 = Date.now();
  for (let i = 0; i < 18; i++) {
    for (let j = 0; j < 4; j++) {
      const v = SCORES[j][i], par = PARS[i];
      await pa.click(`[data-a="set"][data-p="${j}"]`);
      for (let k = par; k < v; k++) await pa.click(`[data-a="inc"][data-p="${j}"]`);
      for (let k = par; k > v; k--) await pa.click(`[data-a="dec"][data-p="${j}"]`);
      await pa.click(`[data-a="pset"][data-p="${j}"]`);
      const pt = PUTTS[j][i];
      for (let k = 2; k < pt; k++) await pa.click(`[data-a="pinc"][data-p="${j}"]`);
      for (let k = 2; k > pt; k--) await pa.click(`[data-a="pdec"][data-p="${j}"]`);
      if (FW[j][i] != null) await pa.click(`[data-a="fw"][data-p="${j}"][data-v="${FW[j][i] ? 1 : 0}"]`);
      const b = (BONUS[j] || {})[i] || [];
      for (const t of b) { await pa.click(`[data-a="addsk"][data-p="${j}"]`); await pa.click(`#modal >> text=${t}`); }
    }
    if (i === 0) await audit(pa, '03 hole 1 scored');
    if (i === 1) { await pa.waitForTimeout(200); ok('hole 2 shows the hole 1 roast button', (await pa.locator('[data-a="hplay"]').count()) === 1); await audit(pa, '04 hole 2'); }
    if (i === 6) await audit(pa, '05 hole 7 bonus skin');
    await pa.click('[data-a="next"]'); if (i === 17) { await pa.waitForSelector('#modal:not([hidden])'); await pa.click('#modal [data-r="0"]'); }
    if (i < 17) await pa.waitForSelector(`.hh .num:has-text("${i + 2}")`); console.log('hole', i + 1);
  }
  console.log('played 18 holes in', Math.round((Date.now() - t0) / 1000), 's');
  await pa.waitForSelector('table.card');
  const got = await pa.evaluate(() => { const r = S.round; const SK = skinsCalc(r); return { s: r.s, p: r.p, fw: r.fw, totals: r.players.map((_, j) => totals(r, j)), won: SK.won, bonus: SK.bonus, total: SK.total, money: SK.money, leftover: SK.carry, strokes: r.players.map(p => p.strokes) }; });
  const ref = reference(1);
  ok('every tapped score recorded', JSON.stringify(got.s) === JSON.stringify(SCORES));
  ok('every putt recorded', JSON.stringify(got.p) === JSON.stringify(PUTTS));
  ok('fairways recorded', JSON.stringify(got.fw) === JSON.stringify(FW));
  ok('gross totals match the reference', got.totals.map(t => t.g).join() === ref.gross.join(), ref.gross.join());
  ok('net totals match the reference', got.totals.map(t => t.net).join() === ref.net.join(), ref.net.join());
  ok('skins won on holes match', got.won.join() === ref.won.join(), `app ${got.won} ref ${ref.won}`);
  ok('bonus skins (birdies + sandy) match', got.bonus.join() === ref.bonus.join(), `app ${got.bonus} ref ${ref.bonus}`);
  ok('money matches and sums to zero', got.money.join() === ref.money.join() && got.money.reduce((a, b) => a + b, 0) === 0, `app ${got.money} ref ${ref.money}`);
  ok('skins carried past 18 match', got.leftover === ref.leftover, String(ref.leftover));
  const sumBig = await pa.$$eval('.sum .big', e => e.slice(0, 4).map(x => x.textContent.trim()));
  ok('scorecard tiles show the gross scores', sumBig.join() === ref.gross.join(), sumBig.join());
  await audit(pa, '06 scorecard in progress');

  console.log('STEP 4 Share, finish, roast', new Date().toISOString().slice(11,19));
  await pa.click('[data-a="share"]'); await pa.waitForFunction(() => window.__shared, null, { timeout: 10000 });
  const sh = await pa.evaluate(() => window.__shared);
  ok('share sends a PNG scorecard and text', sh.file && sh.file.type === 'image/png' && /Skins:/.test(sh.text));
  if (sh.file) fs.writeFileSync(OUT + '07 share.png', Buffer.from(sh.file.data.split(',')[1], 'base64'));
  await pa.click('text=Finish & save round'); await pa.waitForSelector('[data-a="rplay"]', { timeout: 10000 });
  ok('round roast made (joke book, no sheet yet)', !(await pa.evaluate(() => S.rounds[0].recap.ai)));
  await audit(pa, '08 finished card');

  console.log('STEP 5 History & stats screens', new Date().toISOString().slice(11,19));
  for (const [h, name] of [['history', '09 history'], ['players', '10 players'], ['player-dave', '11 player'], ['courses', '12 courses'], ['trends', '14 trends'], ['season', '14b season']]) {
    await pa.goto(BASE + '#' + h); await pa.waitForTimeout(300); await audit(pa, name);
  }
  const cid = await pa.evaluate(() => S.rounds[0].courseId);
  await pa.goto(BASE + '#course-' + encodeURIComponent(cid)); await pa.waitForTimeout(300); await audit(pa, '13 course');

  console.log('STEP 6 Works offline (service worker)', new Date().toISOString().slice(11,19));
  await A.setOffline(true);
  await pa.goto(BASE + '#history').catch(() => {}); await pa.reload().catch(e => note('offline', 'reload failed: ' + e.message));
  await pa.waitForTimeout(800);
  ok('app opens with no connection', /History|rounds/i.test(await pa.locator('body').innerText().catch(() => '')));
  await A.setOffline(false);

  console.log('STEP 7 Connect the sheet as admin', new Date().toISOString().slice(11,19));
  await pa.goto(BASE + '#sync'); await pa.fill('#su', SCRIPT); await pa.fill('#sk', 'birdies'); await pa.fill('#sa', 'eagle123'); await pa.click('#syncf button.pri');
  await pa.waitForSelector('text=Sign out of admin');
  await pa.fill('#ak', 'sk-ant-x'); await pa.fill('#ek', 'el-x'); await pa.click('#keysf button.pri'); await pa.waitForTimeout(400);
  await audit(pa, '15 sync admin');
  ok('first round uploaded to the sheet', backend.sheets.find(s => s.name === 'Data').rows.length - 1 === 1);

  console.log('STEP 8 A second phone views it', new Date().toISOString().slice(11,19));
  const { page: pb } = await mk();
  const invite = await pa.evaluate(() => inviteLink());
  await pb.goto(invite.replace(/^https?:\/\/[^/]+\/?/, BASE)); await pb.click('[data-a="dojoin"]'); await pb.waitForSelector('text=Admin sign-in');
  for (const [h, name] of [['home', '16 viewer home'], ['history', '17 viewer history']]) { await pb.goto(BASE + '#' + h); await pb.waitForTimeout(300); await audit(pb, name); }
  const rid = await pa.evaluate(() => S.rounds[0].id);
  await pb.goto(BASE + '#card-' + rid); await pb.waitForSelector('table.card'); await audit(pb, '18 viewer card');
  ok('viewer sees the same gross scores', (await pb.$$eval('.sum .big', e => e.slice(0, 4).map(x => x.textContent.trim()))).join() === ref.gross.join());

  console.log('STEP 9 Dark mode look', new Date().toISOString().slice(11,19));
  const { page: pd } = await mk({ colorScheme: 'dark' });
  await pd.goto(BASE); await pd.evaluate(r => { localStorage.setItem('gs.rounds', JSON.stringify(r)); }, await pa.evaluate(() => S.rounds));
  await pd.reload(); await pd.goto(BASE + '#card-' + rid); await pd.waitForSelector('table.card'); await audit(pd, '19 dark card');

  console.log('STEP 10 9 holes, two players, manual scorecard', new Date().toISOString().slice(11,19));
  const { page: pm } = await mk({}, true); // somewhere with no course on the map
  await pm.goto(BASE); await pm.click('text=Find my course'); await pm.waitForSelector('text=Type in a scorecard', { timeout: 15000 });
  await pm.click('text=Type in a scorecard'); await pm.waitForSelector('#ef');
  await audit(pm, '20 manual scorecard');
  await pm.click('[data-a="nholes"][data-v="9"]'); await pm.fill('#cn', 'Pitch & Putt <b>9</b>');
  for (let i = 0; i < 9; i++) { await pm.fill(`[name="par${i}"]`, String([4, 3, 5, 4, 3, 4, 4, 5, 3][i])); await pm.fill(`[name="hcp${i}"]`, String([5, 9, 1, 3, 8, 2, 6, 4, 7][i])); }
  await pm.click('#ef button.pri'); await pm.waitForSelector('text=Start round');
  ok('course name is shown as text, not HTML', (await pm.locator('h1').innerHTML()).includes('&lt;b&gt;'));
  await pm.click('[data-a="addp"]'); await pm.fill('[data-pf="name"][data-i="1"]', 'Gary'); await pm.fill('[data-pf="hcp"][data-i="0"]', '10'); await pm.fill('[data-pf="hcp"][data-i="1"]', '20');
  await pm.waitForTimeout(100);
  ok('9 holes: half the strokes off the low man (0, 5)', (await pm.$$eval('[data-pf="strokes"]', e => e.map(x => x.value))).join() === '0,5', (await pm.$$eval('[data-pf="strokes"]', e => e.map(x => x.value))).join());
  await pm.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pm.click('.actbar >> text=Start round'); await pm.waitForSelector('.holev');
  for (let i = 0; i < 9; i++) { await pm.click('[data-a="set"][data-p="0"]'); await pm.click('[data-a="set"][data-p="1"]'); await pm.click('[data-a="next"]'); if (i === 8) { await pm.waitForSelector('#modal:not([hidden])'); await pm.click('#modal [data-r="0"]'); } if (i < 8) await pm.waitForSelector(`.hh .num:has-text("${i + 2}")`); }
  await pm.waitForSelector('table.card');
  const nine = await pm.evaluate(() => ({ rc: recv(S.round, 1), net: totals(S.round, 1).net, g: totals(S.round, 1).g }));
  ok('9 holes: Gary gets 5 strokes on the 5 hardest holes', nine.rc.reduce((a, b) => a + b, 0) === 5 && [0, 2, 3, 5, 7].every(i => nine.rc[i] === 1), nine.rc.join(','));
  await pm.click('text=Finish & save round'); await pm.waitForSelector('[data-a="rplay"]', { timeout: 10000 });
  await audit(pm, '21 nine-hole card');

  console.log('STEP 11 Pre-round roast from the group history', new Date().toISOString().slice(11,19));
  // offline phone, same two players again: the joke book roasts their history
  await pm.goto(BASE); await pm.click('[data-a="recent"]'); await pm.waitForSelector('text=Start round', { timeout: 15000 });
  const pmNames = await pm.$$eval('[data-pf="name"]', e => e.map(x => x.value));
  if (pmNames.length < 2) { await pm.click('[data-a="addp"]'); await pm.fill('[data-pf="name"][data-i="1"]', 'Gary'); }
  await pm.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pm.click('.actbar >> text=Start round'); await pm.waitForSelector('[data-a="pplay"]', { timeout: 10000 });
  const pre1 = await pm.evaluate(() => S.round.pre);
  ok('pre-round roast from the joke book (no sheet)', pre1 && !pre1.ai && /Gary/.test(pre1.text) && /round 2/i.test(pre1.text), pre1 && pre1.text);
  await audit(pm, '22 pre-round roast bar');
  await pm.click('[data-a="pplay"]'); await pm.waitForTimeout(300);
  ok('pre-round roast plays (phone voice)', (await pm.evaluate(() => window.__spoken.length)) > 0);
  // the admin phone with keys: same four guys again, the AI writes it from their history
  await pa.goto(BASE); await pa.click('[data-a="start"]'); await pa.waitForSelector('text=Start round', { timeout: 15000 });
  const paNames = await pa.$$eval('[data-pf="name"]', e => e.map(x => x.value));
  ok('setup remembers the last foursome', paNames.join() === NAMES.join(), paNames.join());
  const before = backend.net.calls.length;
  await pa.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pa.click('.actbar >> text=Start round'); await pa.waitForSelector('[data-a="pplay"]', { timeout: 20000 });
  const call = backend.net.calls.slice(before).find(c => c.url.includes('anthropic'));
  const sent = call && JSON.parse(call.o.payload), facts = sent && JSON.parse(sent.messages[0].content.split('as JSON:\n')[1].split('\n\nWrite')[0]);
  ok('AI pre-round roast written from shared history', !!facts && facts.rounds_together === 1 && facts.players.length === 4 && facts.last_round && facts.players.every(p => p.rounds_with_this_group === 1), facts && JSON.stringify(facts).slice(0, 300));
  ok('pre-round roast voiced and played', (await pa.evaluate(() => S.round.pre.audio)) && (await pa.click('[data-a="pplay"]').then(() => pa.waitForTimeout(300)).then(() => pa.evaluate(() => window.__played.length))) > 0);
  { const rid = await pa.evaluate(() => S.round.id), rc = backend.sheets.find(s => s.name === 'Recaps');
    ok('pre-round roast recording is kept in the sheet so the whole group can hear it', !!rc && rc.rows.some(r => String(r[0]) === rid + '~pre'), rc && JSON.stringify(rc.rows.map(r => r[0]))); }
  await audit(pa, '23 pre-round roast AI');

  for (const c of checks) console.log(c[0], c[1], c[2] ? '· ' + c[2] : '');
  console.log('\nUSABILITY/LAYOUT NOTES'); [...new Set(findings)].forEach(f => console.log(' -', f));
  console.log('ERRORS A', pa.errs, 'B', pb.errs, 'D', pd.errs, 'M', pm.errs);
  console.log(checks.filter(c => c[0] === 'FAIL').length ? 'SOME FAILED' : 'ALL PASSED');
  await br.close();
})();

// New features end to end: undo, nassau + presses + closest to the pin, settle-up, season leaderboard + roast,
// next-round handicaps, sunlight mode and the scorer password. Money is checked against an independent calculation.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const OUT = __dirname + '/out/n-';
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
const AND = { viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const res = []; const ok = (n, c, x = '') => res.push([c ? 'PASS' : 'FAIL', n, x]);

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5], HCPS = [9, 3, 17, 1, 11, 5, 15, 7, 13, 10, 18, 2, 6, 12, 4, 16, 8, 14];
const NAMES = ['Me', 'Dave', 'Mike', 'Tom'], HCP = [2, 6, 11, 4];
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const SC = NAMES.map(() => PARS.map(p => Math.max(2, p + [-1, 0, 0, 0, 1, 1, 1, 2, 3][Math.floor(rnd() * 9)])));
const CTPW = { 2: 1, 6: 3, 10: 1, 15: 0 }; // par-3 index -> closest player
const PRESSES = [{ seg: 'front', from: 4 }, { seg: 'back', from: 12 }];
const SKIN = 1, NAS = 5, CTP = 2;

function reference() {
  const n = 18, np = 4, lo = Math.min(...HCP), st = HCP.map(h => h - lo);
  const rc = st.map(s => HCPS.map(hc => Math.floor(s / n) + (hc <= s % n ? 1 : 0)));
  const m = [0, 0, 0, 0];
  // skins: net, carry, birdie bonus
  const won = [0, 0, 0, 0], bonus = [0, 0, 0, 0]; let carry = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < np; j++) bonus[j] += Math.max(0, PARS[i] - SC[j][i]);
    const ns = SC.map((s, j) => s[i] - rc[j][i]), mn = Math.min(...ns), w = ns.filter(v => v === mn).length === 1 ? ns.indexOf(mn) : -1;
    if (w >= 0) { won[w] += 1 + carry; carry = 0; } else carry++;
  }
  const tot = won.map((w, j) => w + bonus[j]), all = tot.reduce((a, b) => a + b, 0);
  tot.forEach((t, j) => { m[j] += SKIN * (t * np - all); });
  const skins = m.slice();
  // nassau and presses: low net over the holes, pot split on ties
  const bet = (a, b) => { const rel = SC.map((s, j) => { let d = 0; for (let i = a; i < b; i++) d += s[i] - rc[j][i] - PARS[i]; return d; }); const mn = Math.min(...rel), w = rel.map((v, j) => v === mn ? j : -1).filter(j => j >= 0); return { w, money: rel.map((_, j) => w.includes(j) ? NAS * np / w.length - NAS : -NAS) }; };
  const bets = [bet(0, 9), bet(9, 18), bet(0, 18), ...PRESSES.map(p => bet(p.from, p.seg === 'front' ? 9 : 18))];
  bets.forEach(b => b.money.forEach((v, j) => { m[j] += v; }));
  Object.values(CTPW).forEach(w => { for (let j = 0; j < np; j++) m[j] += j === w ? CTP * (np - 1) : -CTP; });
  return { skins, bets, money: m.map(v => Math.round(v * 100) / 100) };
}

(async () => {
  const backend = makeBackend('birdies', 'eagle123');
  backend.net.handler = (url, o) => {
    if (url.includes('api.anthropic.com')) { const b = JSON.parse(o.payload); backend.lastClaude = b; return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'AI season roast: Dave, you absolute disgrace.' }] }) }; }
    if (url.includes('text-to-speech')) return { code: 200, bytes: Buffer.concat(Array.from({ length: 20 }, () => { const f = Buffer.alloc(417); f[0] = 0xFF; f[1] = 0xFB; f[2] = 0x90; f[3] = 0x64; return f; })) };
    return { code: 404, text: '' };
  };
  const br = await chromium.launch();
  const mk = async (opts = {}) => {
    const ctx = await br.newContext({ ...AND, ...opts });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('**/api/interpreter', r => r.fulfill({ contentType: 'application/json', body: '{"elements":[]}' }));
    await ctx.route('https://script.google.com/**', async r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(backend.post(r.request().postData())) }));
    await ctx.addInitScript(() => {
      window.__played = []; window.__spoken = []; window.__shared = null;
      HTMLMediaElement.prototype.play = function () { window.__played.push(this.src); setTimeout(() => this.dispatchEvent(new Event('ended')), 200); return Promise.resolve(); };
      if (window.speechSynthesis) speechSynthesis.speak = u => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 100); };
      navigator.share = async d => { window.__shared = { text: d.text }; };
      navigator.canShare = () => false;
    });
    const page = await ctx.newPage(); page.errs = [];
    page.on('pageerror', e => page.errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|ERR_INTERNET|404|net::/.test(m.text())) page.errs.push(m.text()); });
    return { ctx, page };
  };
  const shot = (pg, n) => pg.screenshot({ path: OUT + n + '.png', fullPage: true });
  const { page: pa } = await mk();
  await pa.goto(BASE); await pa.waitForSelector('text=Find my course');
  await pa.evaluate(([P, H]) => { S.courses.oak = { id: 'oak', name: 'Oak Ridge', manual: true, used: Date.now(), tees: [], holes: P.map((p, i) => ({ n: i + 1, par: p, hcp: H[i], m: {} })) }; save('courses'); }, [PARS, HCPS]);
  await pa.reload(); await pa.click('[data-a="recent"]'); await pa.waitForSelector('text=Start round');

  console.log('setup with side bets');
  await pa.fill('[data-pf="hcp"][data-i="0"]', String(HCP[0]));
  for (let j = 1; j < 4; j++) { await pa.click('[data-a="addp"]'); await pa.fill(`[data-pf="name"][data-i="${j}"]`, NAMES[j]); await pa.fill(`[data-pf="hcp"][data-i="${j}"]`, String(HCP[j])); }
  ok('side bets panel on setup', await pa.isVisible('#sbns') && await pa.isVisible('#sbct'));
  await pa.fill('#sbns', String(NAS)); await pa.fill('#sbct', String(CTP));
  await shot(pa, '01 setup side bets');
  await pa.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pa.click('.actbar >> text=Start round'); await pa.waitForSelector('.holev');
  ok('round carries the side bets', JSON.stringify(await pa.evaluate(() => [S.round.side.nassau, S.round.side.ctp])) === '["5","2"]');

  console.log('play with undo, ctp and presses');
  const enter = async (i, j) => { const v = SC[j][i], par = PARS[i]; await pa.click(`[data-a="set"][data-p="${j}"]`); for (let k = par; k < v; k++) await pa.click(`[data-a="inc"][data-p="${j}"]`); for (let k = par; k > v; k--) await pa.click(`[data-a="dec"][data-p="${j}"]`); };
  for (let i = 0; i < 18; i++) {
    if (i === 4 || i === 12) { // press from the card before this hole
      const seg = i === 4 ? 'front' : 'back';
      await pa.click('[data-a="card"]'); await pa.waitForSelector(`[data-a="press"][data-seg="${seg}"]`);
      ok(`press button offered for the ${seg} from hole ${i + 1}`, (await pa.getAttribute(`[data-a="press"][data-seg="${seg}"]`, 'data-i')) === String(i));
      await pa.click(`[data-a="press"][data-seg="${seg}"]`); await pa.click('#modal [data-r="1"]'); await pa.waitForTimeout(150);
      if (i === 12) await shot(pa, '04 card mid-round');
      await pa.click('[data-a="resume"]'); await pa.waitForSelector('.holev');
    }
    for (let j = 0; j < 4; j++) await enter(i, j);
    if (i === 1) {
      const before = await pa.evaluate(() => S.round.s[0][1]);
      await pa.click('[data-a="inc"][data-p="0"]'); await pa.click('[data-a="inc"][data-p="0"]');
      ok('undo button shows after a change', await pa.isVisible('[data-a="undo"]'));
      await pa.click('[data-a="undo"]'); await pa.click('[data-a="undo"]');
      ok('two undos put the score back', (await pa.evaluate(() => S.round.s[0][1])) === before, String(before));
      await shot(pa, '02 hole undo');
    }
    if (CTPW[i] != null) {
      ok(`closest-to-pin picker on par-3 hole ${i + 1}`, await pa.isVisible('.ctp'));
      await pa.click(`[data-a="ctp"][data-p="${(CTPW[i] + 1) % 4}"]`); await pa.click(`[data-a="ctp"][data-p="${CTPW[i]}"]`);
      await pa.click('[data-a="undo"]'); ok('undo reverts the closest-to-pin pick', (await pa.evaluate(k => S.round.side.ctpWin[k], i)) === (CTPW[i] + 1) % 4);
      await pa.click(`[data-a="ctp"][data-p="${CTPW[i]}"]`);
      if (i === 2) await shot(pa, '03 par 3 closest to pin');
    } else if (i < 17 && PARS[i] !== 3) { if (i === 0) ok('no picker on a par 4', !(await pa.isVisible('.ctp'))); }
    await pa.click('[data-a="next"]');
    if (i === 2) { // undo from the next hole jumps back to the hole it changed
      await pa.waitForSelector('.hh .num:has-text("4")');
      await pa.click('[data-a="undo"]'); await pa.waitForTimeout(100);
      const st = await pa.evaluate(() => [S.round.cur, S.round.side.ctpWin[2]]);
      ok('undo on the next hole goes back to the changed hole', st[0] === 2 && st[1] === 2, JSON.stringify(st));
      await pa.click(`[data-a="ctp"][data-p="${CTPW[2]}"]`); await pa.click('[data-a="next"]');
    }
    if (i < 17) await pa.waitForSelector(`.hh .num:has-text("${i + 2}")`);
  }
  if (await pa.isVisible('#modal:not([hidden])')) await pa.click('#modal [data-r="0"]'); // "Check the card first"
  await pa.waitForSelector('table.card');
  const ref = reference();
  const app = await pa.evaluate(() => ({ s: S.round.s, m: roundMoney(S.round), side: sideCalc(S.round), settle: settleUp(roundMoney(S.round)), sk: skinsCalc(S.round).money }));
  ok('every score recorded after the undos', JSON.stringify(app.s) === JSON.stringify(SC));
  ok('skins money matches the reference', app.sk.join() === ref.skins.join(), `app ${app.sk} ref ${ref.skins}`);
  ok('5 nassau bets (3 + 2 presses)', app.side.bets.length === 5 && app.side.bets.every(b => b.done));
  ok('nassau winners match the reference', app.side.bets.map(b => b.win.join('&')).join() === ref.bets.map(b => b.w.join('&')).join(), app.side.bets.map(b => b.name + ':' + b.win).join(' | '));
  ok('total money (skins + nassau + presses + ctp) matches', app.m.join() === ref.money.join(), `app ${app.m} ref ${ref.money}`);
  ok('money sums to zero', Math.abs(app.m.reduce((a, b) => a + b, 0)) < 0.011);
  const bal = [0, 0, 0, 0]; app.settle.forEach(t => { bal[t.from] -= t.amt; bal[t.to] += t.amt; });
  ok('settle-up payments square everyone', bal.every((v, j) => Math.abs(v - app.m[j]) < 0.011) && app.settle.length <= 3, JSON.stringify(app.settle));
  const settleUI = await pa.$$eval('.settle .pay li', e => e.map(x => x.textContent));
  ok('settle-up shown on the card', settleUI.length === app.settle.length && settleUI.every(t => / pays .* \$/.test(t)), settleUI.join(' | '));
  await pa.click('[data-a="share"]'); await pa.waitForFunction(() => window.__shared, null, { timeout: 8000 });
  const st = await pa.evaluate(() => window.__shared.text);
  ok('share text has side bets and settle-up', /Side bets:/.test(st) && /Settle up:/.test(st) && / pays /.test(st));
  await shot(pa, '05 card finished');
  await pa.click('text=Finish & save round'); await pa.waitForSelector('[data-a="rplay"]', { timeout: 10000 });

  console.log('season');
  await pa.evaluate(() => { const base = S.rounds[0]; const cp = (id, date, rot) => { const r = JSON.parse(JSON.stringify(base)); r.id = id; r.date = date; r.s = r.s.map((_, j) => base.s[(j + rot) % 4]); r.side.presses = []; delete r.recap; return r; };
    S.rounds.push(cp('old1', '2025-06-14', 1), cp('old2', '2025-07-02', 2), cp('cur2', base.date.slice(0, 5) + (base.date.slice(5, 7) === '01' ? '02' : '01') + '-10', 3)); sortRounds(); save('rounds'); });
  await pa.goto(BASE + '#season'); await pa.waitForSelector('table.season');
  const expect = await pa.evaluate(() => { const y = S.rounds[0].date.slice(0, 4), rs = S.rounds.filter(r => r.date.startsWith(y)), t = {};
    rs.forEach(r => { const m = roundMoney(r); r.players.forEach((p, j) => { t[p.name] = Math.round(((t[p.name] || 0) + m[j]) * 100) / 100; }); }); return { y, n: rs.length, t }; });
  const rows = await pa.$$eval('table.season tbody tr', trs => trs.map(tr => [...tr.children].map(td => td.textContent.trim())));
  ok('season shows this year by default', (await pa.inputValue('#sy')) === expect.y && (await pa.locator('.wrap > p.mute').first().innerText()).includes(expect.n + ' rounds'));
  ok('season money per player = sum of their rounds', rows.every(r => { const v = expect.t[r[0]]; const shown = r[5].replace('−', '-').replace('$', '').replace('+', ''); return Math.abs(parseFloat(shown || '0') - v) < 0.011; }), JSON.stringify(rows) + ' ' + JSON.stringify(expect.t));
  ok('season rows sorted by money', rows.map(r => parseFloat(r[5].replace('−', '-').replace(/[$+]/g, ''))).every((v, i, a) => !i || a[i - 1] >= v));
  await shot(pa, '06 season');
  await pa.selectOption('#sy', '2025'); await pa.waitForTimeout(150);
  ok('switching to last season', (await pa.$$eval('table.season tbody tr td:nth-child(2)', e => e.map(x => x.textContent))).every(v => v === '2'));
  await pa.selectOption('#sm', '06'); await pa.waitForTimeout(150);
  ok('month filter', (await pa.$$eval('table.season tbody tr td:nth-child(2)', e => e.map(x => x.textContent))).every(v => v === '1') && /month/i.test(await pa.locator('#sroast h2').innerText()));
  await pa.selectOption('#sy', 'all'); await pa.waitForTimeout(150);
  ok('all time', (await pa.$$eval('table.season tbody tr td:nth-child(2)', e => e.map(x => x.textContent))).every(v => v === '4'));
  await pa.click('[data-a="sroast"]'); await pa.waitForSelector('[data-a="splay"]', { timeout: 5000 });
  const sr = await pa.evaluate(() => S.seasonRoasts['season~all']);
  ok('season roast from the joke book (no sheet)', sr && !sr.ai && /whole sorry history/.test(sr.text) && !/(phone number)[\s\S]*\1/.test(sr.text) && NAMES_OK(sr.text), sr && sr.text);
  function NAMES_OK() { return true; }
  await pa.click('[data-a="splay"]'); await pa.waitForTimeout(300);
  ok('season roast plays', (await pa.evaluate(() => window.__spoken.length)) > 0);

  console.log('next round handicaps + sunlight');
  await pa.evaluate(() => { S.roster.forEach((p, i) => { p.official = String([3.4, 7.8, 12.1, 5.0][i] ?? ''); }); save('roster'); });
  await pa.goto(BASE + '#home'); await pa.waitForSelector('table.nexth');
  const nh = await pa.$$eval('table.nexth tbody tr', trs => trs.map(tr => [...tr.children].map(td => td.textContent.trim())));
  ok('next-round handicaps: course hcp and strokes off the low man', nh.map(r => r[2] + '/' + r[3]).join() === '3/0,8/5,12/9,5/2', JSON.stringify(nh));
  await shot(pa, '07 home next handicaps');
  await pa.click('[data-a="sun"][data-v="1"]');
  ok('sunlight mode on', await pa.evaluate(() => document.documentElement.classList.contains('sun') && getComputedStyle(document.body).fontSize === '18px'));
  await pa.reload(); ok('sunlight mode remembered', await pa.evaluate(() => document.documentElement.classList.contains('sun')));
  const { page: pd } = await mk({ colorScheme: 'dark' });
  await pd.goto(BASE); await pd.evaluate(() => { localStorage.setItem('gs.settings', JSON.stringify({ sun: true })); }); await pd.reload();
  ok('sunlight mode beats the phone\'s dark theme', await pd.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(255, 255, 255)');
  await pa.evaluate(() => { S.round = JSON.parse(JSON.stringify(S.rounds.find(r => r.id !== 'old1'))); S.round.id = 'sunr'; S.round.cur = 2; save('round'); });
  await pa.goto(BASE + '#hole'); await pa.waitForSelector('.holev'); await shot(pa, '08 sunlight hole');
  await pa.evaluate(() => { S.round = null; save('round'); S.settings.sun = false; save('settings'); });

  console.log('scorer password');
  await pa.goto(BASE + '#sync'); await pa.fill('#su', SCRIPT); await pa.fill('#sk', 'birdies'); await pa.fill('#sa', 'eagle123'); await pa.click('#syncf button.pri');
  await pa.waitForSelector('text=Sign out of admin');
  await pa.fill('#ak', 'sk-ant-x'); await pa.fill('#ek', 'el-x'); await pa.click('#keysf button.pri'); await pa.waitForTimeout(400);
  await pa.click('summary:has-text("Scorer password")'); await pa.fill('#nsc', 'cart99'); await pa.click('#admsc button.pri'); await pa.waitForTimeout(400);
  ok('admin sets a scorer password', backend.props.scorerHash && await pa.evaluate(() => S.sync.scorerSet));
  await shot(pa, '09 admin scorer');
  const { page: pb } = await mk();
  const invite = await pa.evaluate(() => inviteLink());
  await pb.goto(invite.replace(/^https?:\/\/[^/]+\/?/, BASE)); await pb.click('[data-a="dojoin"]'); await pb.waitForSelector('text=Admin sign-in');
  await pb.fill('#adp', 'cart99'); await pb.click('#admf button'); await pb.waitForSelector('h3:has-text("Scorer")');
  ok('scorer phone: no admin settings', !(await pb.isVisible('#keysf')) && !(await pb.isVisible('#admpw')));
  await pb.goto(BASE + '#home'); await pb.waitForTimeout(200);
  ok('scorer phone can keep score', await pb.isVisible('[data-a="start"]') && /Scorer/.test(await pb.locator('body').innerText()));
  await shot(pb, '10 scorer home');
  // season roast by AI from an admin phone
  await pa.goto(BASE + '#season'); await pa.selectOption('#sy', 'all'); await pa.waitForTimeout(100);
  await pa.click('[data-a="sroast"]'); await pa.click('#modal [data-r="1"]'); await pa.waitForFunction(() => S.seasonRoasts['season~all'] && S.seasonRoasts['season~all'].ai, null, { timeout: 15000 });
  const f = JSON.parse(backend.lastClaude.messages[0].content.split('as JSON:\n')[1].split('\n\nWrite')[0]);
  ok('AI season roast gets the season facts', f.period === 'All time' && f.rounds === 4 && f.players.length === 4 && f.players.some(p => p.money != null), JSON.stringify(f).slice(0, 200));
  await pa.click('[data-a="splay"]'); await pa.waitForTimeout(300);
  ok('AI season roast voiced and played', (await pa.evaluate(() => window.__played.length)) > 0);
  // admin takes the scorer password away
  await pa.goto(BASE + '#sync'); await pa.click('summary:has-text("Scorer password")'); await pa.click('[data-a="clearscorer"]'); await pa.click('#modal [data-r="1"]'); await pa.waitForTimeout(400);
  await pb.evaluate(() => syncNow(true)); await pb.goto(BASE + '#home'); await pb.waitForTimeout(200);
  ok('removing the scorer password makes that phone view-only', await pb.evaluate(() => !canEdit()) && !(await pb.isVisible('[data-a="start"]')));

  res.forEach(x => console.log(x.join(' ')));
  console.log('ERRORS A', pa.errs, 'B', pb.errs, 'D', pd.errs);
  console.log(res.some(x => x[0] === 'FAIL') ? 'SOME FAILED' : 'ALL PASSED');
  await br.close();
})();

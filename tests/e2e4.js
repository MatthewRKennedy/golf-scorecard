// Admin vs view-only: phone A is the admin/scorer, phone B joins with the invite link.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const OUT = __dirname + '/out/v6-';
const SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
const BASE = 'http://localhost:8765/';
const AND = { viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S938U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' };
const pars = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4], hcps = [7, 3, 17, 1, 11, 15, 5, 9, 13, 8, 16, 2, 12, 6, 18, 10, 4, 14];
const names = ['Me', 'Dave', 'Mike', 'Tom'];
const past = [0, 1, 2].map(k => ({ id: 'seed' + k, courseId: 'way/555', courseName: 'Maple Hollow Golf Club', date: '2026-11-0' + (k + 1), tee: 'white',
  holes: pars.map((p, i) => ({ n: i + 1, par: p, hcp: hcps[i], len: 300 })), players: names.map((n, i) => ({ name: n, hcp: String([5, 7, 12, 18][i]) })),
  s: names.map((_, j) => pars.map((p, i) => p + ((i + j + k) % 3 === 0 ? 1 : 0))), p: names.map(() => pars.map(() => null)), fw: names.map(() => pars.map(() => null)),
  bx: names.map(() => pars.map(() => [])), cur: 17, skins: { on: true, net: true, carry: true, birdie: true, types: ['Sandy'], value: '1' }, updated: 1000 + k }));
const checks = [];
const ok = (name, cond, extra = '') => { checks.push([cond ? 'PASS' : 'FAIL', name, extra]); };

(async () => {
  const backend = makeBackend('birdies', 'eagle123');
  const br = await chromium.launch();
  const mk = async () => {
    const ctx = await br.newContext(AND);
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('https://script.google.com/**', async r => {
      const res = backend.post(r.request().postData());
      await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) });
    });
    const page = await ctx.newPage(); page.errs = [];
    page.on('pageerror', e => page.errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED/.test(m.text())) page.errs.push(m.text()); });
    return page;
  };
  const toastText = async pg => { await pg.waitForTimeout(250); return pg.$eval('#toast', e => e.textContent).catch(() => ''); };

  // --- A: the admin sets up the sheet with the admin password
  const pa = await mk();
  await pa.goto(BASE);
  await pa.evaluate(p => localStorage.setItem('gs.rounds', JSON.stringify(p)), past);
  await pa.goto(BASE + '#sync'); await pa.reload();
  await pa.screenshot({ path: OUT + '01-setup-form.png', fullPage: true });
  await pa.fill('#su', SCRIPT); await pa.fill('#sk', 'birdies'); await pa.fill('#sa', 'eagle123'); await pa.click('#syncf button.pri');
  await pa.waitForSelector('text=Sign out of admin'); await pa.waitForTimeout(300);
  await pa.screenshot({ path: OUT + '02-admin-sync.png', fullPage: true });
  const data = backend.sheets.find(s => s.name === 'Data');
  ok('A connects as admin and uploads its 3 rounds', data.rows.length - 1 === 3, `sheet rounds ${data.rows.length - 1}`);
  const invite = await pa.evaluate(() => inviteLink());
  ok('invite link has no admin password', !Buffer.from(decodeURIComponent(invite.split('#join-')[1]), 'base64').toString().includes('eagle123'));

  // --- B: joins with the invite link -> view-only
  const pb = await mk();
  await pb.goto(invite.replace(/^https?:\/\/[^/]+\/?/, BASE));
  await pb.screenshot({ path: OUT + '03-join.png', fullPage: true });
  await pb.click('[data-a="dojoin"]'); await pb.waitForSelector('text=Admin sign-in');
  ok('B joins and sees all 3 rounds', (await pb.evaluate(() => S.rounds.length)) === 3);
  await pb.screenshot({ path: OUT + '04-viewer-sync.png', fullPage: true });
  await pb.goto(BASE + '#home'); await pb.waitForTimeout(200);
  await pb.screenshot({ path: OUT + '05-viewer-home.png', fullPage: true });
  ok('viewer home has no "Find my course"', (await pb.locator('[data-a="start"]').count()) === 0);
  ok('viewer home offers history', (await pb.locator('.hero [data-a="history"]').count()) === 1);
  await pb.goto(BASE + '#setup'); await pb.waitForTimeout(200);
  ok('typing #setup on a viewer bounces home', (await pb.evaluate(() => location.hash)) === '#home', await toastText(pb));
  await pb.goto(BASE + '#find'); await pb.waitForTimeout(200);
  ok('typing #find on a viewer bounces home', (await pb.evaluate(() => location.hash)) === '#home');
  await pb.goto(BASE + '#card-seed1'); await pb.waitForSelector('table.card');
  await pb.screenshot({ path: OUT + '06-viewer-card.png', fullPage: true });
  ok('viewer scorecard: Share yes, Edit/Delete no', (await pb.locator('[data-a="share"]').count()) === 1 && (await pb.locator('[data-a="reopen"], [data-a="delround"]').count()) === 0);
  await pb.goto(BASE + '#players'); await pb.waitForTimeout(200);
  ok('viewer players page: no Add form', (await pb.locator('#addpf').count()) === 0);
  await pb.goto(BASE + '#player-dave'); await pb.waitForTimeout(200);
  await pb.screenshot({ path: OUT + '07-viewer-player.png', fullPage: true });
  ok('viewer player page: no index/rename/remove forms', (await pb.locator('#offf, #renf, [data-a="delplayer"]').count()) === 0);
  ok('viewer player page still shows stats', (await pb.locator('text=Handicap index').count()) > 0);
  await pb.goto(BASE + '#trends'); await pb.waitForTimeout(300);
  ok('viewer trends chart renders', (await pb.locator('.fig svg').count()) > 0);
  // a tampered app still can't write: the sheet refuses
  const forced = await pb.evaluate(() => sheetApi(S.sync.url, S.sync.key, { deletes: ['seed0'], players: [{ key: 'x', updated: 1, json: '{}' }] }).then(() => 'accepted', e => e.code));
  ok('sheet refuses writes from a view-only phone', forced === 'viewonly' && data.rows.length - 1 === 3, forced);
  // a viewer's local round stays on the phone
  await pb.evaluate(() => { const r = JSON.parse(JSON.stringify(S.rounds[0])); r.id = 'local1'; delete r.synced; S.rounds.push(r); S.outbox.push('local1'); save('rounds', 'outbox'); });
  await pb.evaluate(() => syncNow(true));
  ok('viewer outbox is not uploaded', data.rows.length - 1 === 3 && (await pb.evaluate(() => S.outbox.length)) === 1);
  await pb.goto(BASE + '#history'); await pb.waitForTimeout(200);
  ok('viewer sees "on this phone only" note', (await pb.locator('text=on this phone only').count()) > 0);

  // --- B signs in: wrong password, then right one
  await pb.goto(BASE + '#sync'); await pb.fill('#adp', 'wrong'); await pb.click('#admf button');
  const bad = await toastText(pb); await pb.waitForTimeout(300);
  ok('wrong admin password is rejected', /wrong admin password/i.test(bad) && !(await pb.evaluate(() => S.sync.admin)), bad);
  await pb.fill('#adp', 'eagle123'); await pb.click('#admf button'); await pb.waitForSelector('text=Sign out of admin');
  await pb.waitForTimeout(300);
  ok('after admin sign-in B uploads its queued round', data.rows.length - 1 === 4, `sheet rounds ${data.rows.length - 1}`);
  await pb.goto(BASE + '#home'); await pb.waitForTimeout(200);
  ok('admin home has "Find my course" again', (await pb.locator('[data-a="start"]').count()) === 1);

  // --- A changes the admin password: B drops to view-only on its next sync
  await pa.goto(BASE + '#sync'); await pa.click('text=Change admin password');
  await pa.fill('#np1', 'albatross'); await pa.fill('#np2', 'albatros'); await pa.click('#admpw button');
  ok('mismatched new passwords refused', /match/.test(await toastText(pa)));
  await pa.fill('#np2', 'albatross'); await pa.click('#admpw button'); await pa.waitForTimeout(400);
  ok('A keeps admin with the new password', (await pa.evaluate(() => S.sync.admin)) === 'albatross');
  await pb.evaluate(() => syncNow(true)); await pb.waitForTimeout(200);
  ok('B is signed out by the password change', !(await pb.evaluate(() => S.sync.admin)), await toastText(pb));
  ok('B still reads history after sign-out', (await pb.evaluate(() => S.sync.err)) === '');

  // --- A changes the group passphrase: B is disconnected until a new invite
  await pa.goto(BASE + '#sync'); await pa.click('text=Change group passphrase');
  await pa.screenshot({ path: OUT + '08-admin-change.png', fullPage: true });
  await pa.fill('#nk', 'pars4all'); await pa.click('#admkey button'); await pa.waitForTimeout(400);
  ok('A now holds the new passphrase', (await pa.evaluate(() => S.sync.key)) === 'pars4all');
  await pb.evaluate(() => syncNow(true));
  ok('B with the old passphrase is refused', /passphrase/.test(await pb.evaluate(() => S.sync.err)), await pb.evaluate(() => S.sync.err));
  const invite2 = await pa.evaluate(() => inviteLink());
  await pb.goto(invite2.replace(/^https?:\/\/[^/]+\/?/, BASE)); await pb.click('[data-a="dojoin"]'); await pb.waitForSelector('text=Admin sign-in');
  ok('B rejoins with the new invite, view-only', (await pb.evaluate(() => S.sync.err)) === '' && !(await pb.evaluate(() => S.sync.admin)));

  for (const c of checks) console.log(c[0], c[1], c[2] ? '· ' + c[2] : '');
  console.log('ERRORS A', pa.errs, 'B', pb.errs);
  console.log(checks.filter(c => c[0] === 'FAIL').length ? 'SOME FAILED' : 'ALL PASSED');
  await br.close();
})();

const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/';
(async () => {
  const br = await chromium.launch(), backend = makeBackend('birdies', 'eagle123'); let fails = 0;
  const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, x); if (!c) fails++; };
  const mk = async () => { const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(backend.post(r.request().postData())) }));
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message)); await pg.goto(BASE + '#sync'); await pg.waitForSelector('#app h1'); return { pg, errs }; };
  const A = await mk();
  await A.pg.evaluate(() => connect('https://script.google.com/macros/s/AKfycbTEST123/exec', 'birdies', 'eagle123'));
  const link = await A.pg.evaluate(() => inviteLink());
  ok('invite link built from the address the app is at', link.startsWith(BASE + '#join-'), link.slice(0, 60));
  for (const [label, text] of [['bare link', link], ['whole chat message', 'Join our golf scorecard history: ' + link + ' 👍']]) {
    const B = await mk();
    ok(label + ': paste box shown when not connected', await B.pg.isVisible('#jl'));
    await B.pg.fill('#jl', text); await B.pg.click('#joinf button');
    await B.pg.waitForSelector('[data-a="dojoin"]'); await B.pg.click('[data-a="dojoin"]');
    await B.pg.waitForFunction(() => S.sync.url && S.sync.role === 'viewer', null, { timeout: 5000 }).catch(() => {});
    const st = await B.pg.evaluate(() => ({ url: S.sync.url, key: S.sync.key, role: S.sync.role, admin: S.sync.admin }));
    ok(label + ': joined view-only', st.url.includes('AKfycbTEST123') && st.key === 'birdies' && !st.admin, JSON.stringify(st));
    ok(label + ': no page errors', !B.errs.length, B.errs.join('|'));
  }
  const C = await mk(); await C.pg.fill('#jl', 'https://example.com/hello'); await C.pg.click('#joinf button'); await C.pg.waitForTimeout(300);
  ok('not an invite: says so and stays put', (await C.pg.evaluate(() => location.hash)) === '#sync' && /invite link/.test(await C.pg.textContent('#toast').catch(() => '')));
  await C.pg.screenshot({ path: __dirname + '/out/paste.png' });
  ok('admin phone no errors', !A.errs.length, A.errs.join('|'));
  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close();
})();

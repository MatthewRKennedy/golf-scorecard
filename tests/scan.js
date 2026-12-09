// Photograph a scorecard: phone -> Sheet script (real Code.gs, mocked Claude) -> course filled in to check and save.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : String(x).slice(0, 400)); if (!c) fails++; };
const CARD9 = { readable: true, name: 'Rolling Meadows GC', units: 'yards', note: '',
  tees: [{ name: 'Blue', rating: 35.6, slope: 124 }, { name: 'White', rating: 0, slope: 0 }],
  holes: [4, 5, 3, 4, 4, 3, 5, 4, 4].map((par, i) => ({ n: i + 1, par, hcp: [7, 3, 17, 1, 11, 15, 5, 9, 13][i], lengths: [par * 95, par * 88] })) };
(async () => {
  const backend = makeBackend('birdies', 'eagle123');
  let reply = CARD9, bodies = [], old = false;
  backend.net.handler = (url, o) => {
    if (!url.includes('api.anthropic.com')) return { code: 404, text: '' };
    bodies.push(JSON.parse(o.payload));
    return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }] }) };
  };
  backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', action: 'setkeys', anthropicKey: 'sk-ant-test' }));
  const br = await chromium.launch();
  const mk = async (sync = true) => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', geolocation: { latitude: 40, longitude: -75.3 }, permissions: ['geolocation'] });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('**/api/interpreter', r => r.fulfill({ contentType: 'application/json', body: '{"elements":[{"type":"sep","id":1}]}' }));
    await ctx.route('**/nominatim.openstreetmap.org/**', r => r.fulfill({ contentType: 'application/json', body: '[]' }));
    await ctx.route('https://script.google.com/**', async r => {
      const req = JSON.parse(r.request().postData());
      const res = old && req.action === 'scancard' ? { ok: true, rounds: [] } : backend.post(r.request().postData());
      await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) });
    });
    if (sync) await ctx.addInitScript(u => { if (!localStorage.getItem('gs.sync')) localStorage.setItem('gs.sync', JSON.stringify({ url: u, key: 'birdies', admin: 'eagle123', last: 1 })); }, SCRIPT);
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(BASE); await pg.waitForSelector('#app > *');
    return { pg, ctx, errs };
  };
  const photo = async (pg, w = 3000, h = 1600) => Buffer.from(await pg.evaluate(([w, h]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.fillStyle = '#000'; x.font = '80px sans-serif'; x.fillText('HOLE 1 2 3 PAR 4 5 3', 50, 200); return c.toDataURL('image/png').split(',')[1]; }, [w, h]), 'base64');
  const toast = pg => pg.textContent('#toast').catch(() => '');
  const pick = async (pg, btn) => { const [fc] = await Promise.all([pg.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null), pg.click(btn)]); return fc; };

  // 1. not set up: says what's needed, no camera
  { const t = await mk(false); await t.pg.goto(BASE + '#find'); await t.pg.waitForSelector('[data-a="scan"]');
    const fc = await pick(t.pg, '[data-a="scan"]');
    ok('not set up: explains it needs Shared history and a key', !fc && /Shared history/.test(await toast(t.pg)) && /Anthropic key/.test(await toast(t.pg)), await toast(t.pg));
    await t.ctx.close(); }

  // 2. from Pick your course: photo -> 9 holes filled in, two tees, rating; check, save, ready to play
  { const t = await mk(); await t.pg.goto(BASE + '#find'); await t.pg.waitForSelector('[data-a="scan"]');
    const fc = await pick(t.pg, '[data-a="scan"]');
    ok('Photograph a scorecard opens the camera/gallery picker', !!fc);
    await fc.setFiles({ name: 'card.png', mimeType: 'image/png', buffer: await photo(t.pg) });
    await t.pg.waitForSelector('text=Filled in from your photo', { timeout: 20000 }).catch(() => {});
    const b = bodies[bodies.length - 1], im = b && b.messages[0].content[0];
    ok('picture sent to Claude as a JPEG through the sheet', im && im.type === 'image' && im.source.media_type === 'image/jpeg' && im.source.data.length > 1000);
    const dims = im && await t.pg.evaluate(d => new Promise(r => { const i = new Image(); i.onload = () => r([i.naturalWidth, i.naturalHeight]); i.src = 'data:image/jpeg;base64,' + d; }), im.source.data);
    ok('...shrunk to 2000 pixels on the long side', dims && dims[0] === 2000 && Math.abs(dims[1] - 1067) <= 1, JSON.stringify(dims));
    const form = await t.pg.evaluate(() => ({ name: document.getElementById('cn').value, rows: document.querySelectorAll('#ef tbody tr').length,
      par: [...document.querySelectorAll('#ef [name^=par]')].map(e => e.value).join(''), hcp: document.querySelector('[name=hcp3]').value,
      len: document.querySelector('[name=len0]').value, cr: document.getElementById('cr').value, sl: document.getElementById('sl').value }));
    ok('edit screen filled in: name, 9 holes, pars, handicaps', form.name === 'Rolling Meadows GC' && form.rows === 9 && form.par === '453443544' && form.hcp === '1', JSON.stringify(form));
    ok('...first tee\'s yardage and rating/slope', form.len === '380' && form.cr === '35.6' && form.sl === '124', JSON.stringify(form));
    ok('...asks you to check it', /Check every number against the card/.test(await t.pg.textContent('#app')));
    ok('...nothing saved yet', await t.pg.evaluate(() => !Object.values(S.courses).some(c => c.scanned)));
    await t.pg.click('#ef button.pri'); await t.pg.waitForSelector('text=Start round');
    const txt = (await t.pg.textContent('#app')).replace(/\s+/g, ' ');
    ok('saved: setup shows the course, par 36, both tees', /Rolling Meadows GC/.test(txt) && /Par 36/.test(txt) && /Blue/.test(txt) && /White/.test(txt) && /read from your photo/.test(txt), txt.slice(0, 300));
    const c = await t.pg.evaluate(() => { const c = Object.values(S.courses).find(c => c.scanned); return { tees: c.tees, white1: Math.round(c.holes[0].m.white * 1.09361), rating: c.rating, tee: S.setup.tee }; });
    ok('...white tee yardages kept, rating stored, blue tee picked', c.white1 === 352 && c.rating.blue.slope === 124 && !c.rating.white && c.tee === 'blue', JSON.stringify(c));
    ok('...no page errors', !t.errs.length, t.errs.join('|'));
    await t.ctx.close(); }

  // 3. Cancel throws the photo's numbers away
  { const t = await mk();
    await t.pg.evaluate(() => { const id = newManual(); S.courses[id].holes[0].par = 5; save('courses'); }); await t.pg.goto(BASE + '#edit'); await t.pg.waitForSelector('#ef');
    const fc = await pick(t.pg, '[data-a="scan"]'); await fc.setFiles({ name: 'c.png', mimeType: 'image/png', buffer: await photo(t.pg, 800, 600) });
    await t.pg.waitForSelector('text=Filled in from your photo', { timeout: 20000 });
    await t.pg.click('[data-a="cancel"]'); await t.pg.waitForSelector('text=Start round');
    const c = await t.pg.evaluate(() => { const c = S.courses[S.setup.courseId]; return { par1: c.holes[0].par, n: c.holes.length, scanned: !!c.scanned }; });
    ok('Cancel: the course is left as it was', c.par1 === 5 && c.n === 18 && !c.scanned, JSON.stringify(c));
    await t.ctx.close(); }

  // 4. during a round: the hole count stays, the round's pars update after Save
  { const t = await mk();
    await t.pg.evaluate(() => { newManual(); });
    await t.pg.goto(BASE + '#setup'); await t.pg.waitForSelector('[data-a="begin"]'); await t.pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await t.pg.click('[data-a="begin"]'); await t.pg.waitForSelector('[data-a="edit"]');
    await t.pg.click('.hbtns [data-a="edit"]'); await t.pg.waitForSelector('#ef');
    const fc = await pick(t.pg, '[data-a="scan"]'); await fc.setFiles({ name: 'c.png', mimeType: 'image/png', buffer: await photo(t.pg, 800, 600) });
    await t.pg.waitForSelector('text=Filled in from your photo', { timeout: 20000 });
    ok('mid-round: still 18 holes on the form', (await t.pg.$$('#ef tbody tr')).length === 18);
    await t.pg.click('#ef button.pri'); await t.pg.waitForSelector('.hh');
    const r = await t.pg.evaluate(() => ({ pars: S.round.holes.slice(0, 3).map(h => h.par).join(), n: S.round.holes.length, par10: S.round.holes[9].par }));
    ok('...round pars updated from the photo, holes 10-18 untouched', r.pars === '4,5,3' && r.n === 18 && r.par10 === 4, JSON.stringify(r));
    await t.ctx.close(); }

  // 5. unreadable picture / out-of-date script / no key: clear messages, nothing changes
  { const t = await mk(); await t.pg.goto(BASE + '#find'); await t.pg.waitForSelector('[data-a="scan"]');
    reply = { readable: false, name: '', units: 'yards', tees: [], holes: [], note: 'The picture is too blurry to read.' };
    await t.pg.evaluate(() => { document.getElementById('toast').textContent = ''; });
    let fc = await pick(t.pg, '[data-a="scan"]'); await fc.setFiles({ name: 'c.png', mimeType: 'image/png', buffer: await photo(t.pg, 800, 600) });
    await t.pg.waitForFunction(() => !S.scanning && document.querySelector('[data-a="scan"]') && document.getElementById('toast').textContent, null, { timeout: 20000 });
    ok('unreadable: says why and stays on Pick your course', /too blurry/.test(await toast(t.pg)) && /Pick your course/.test(await t.pg.textContent('h1')), await toast(t.pg));
    reply = CARD9; old = true;
    await t.pg.evaluate(() => { document.getElementById('toast').textContent = ''; });
    fc = await pick(t.pg, '[data-a="scan"]'); await fc.setFiles({ name: 'c.png', mimeType: 'image/png', buffer: await photo(t.pg, 800, 600) });
    await t.pg.waitForFunction(() => !S.scanning && document.querySelector('[data-a="scan"]') && document.getElementById('toast').textContent, null, { timeout: 20000 });
    ok('old Sheet script: tells you to update it', /out of date/.test(await toast(t.pg)), await toast(t.pg));
    old = false;
    await t.pg.evaluate(() => { document.getElementById('toast').textContent = ''; });
    fc = await pick(t.pg, '[data-a="scan"]'); await fc.setFiles({ name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await t.pg.waitForFunction(() => !S.scanning && document.querySelector('[data-a="scan"]') && document.getElementById('toast').textContent, null, { timeout: 20000 });
    ok('not a picture: says so', /isn't a picture/.test(await toast(t.pg)), await toast(t.pg));
    ok('...no stray courses made', await t.pg.evaluate(() => !Object.keys(S.courses).length));
    ok('...no page errors', !t.errs.length, t.errs.join('|'));
    await t.ctx.close(); }

  // 6. view-only phone: can't reach the screens, and the action itself is refused
  { const t = await mk(false);
    await t.pg.evaluate(u => { localStorage.setItem('gs.sync', JSON.stringify({ url: u, key: 'birdies', admin: '', last: 1 })); }, SCRIPT); await t.pg.reload(); await t.pg.waitForSelector('#app > *');
    await t.pg.goto(BASE + '#find'); await t.pg.waitForTimeout(300);
    ok('view-only phone: Pick your course (with its photo button) is refused', await t.pg.evaluate(() => location.hash) === '#home' && /view-only/.test(await toast(t.pg)), await t.pg.evaluate(() => location.hash));
    ok('...and reading a scorecard counts as a change', await t.pg.evaluate(() => EDIT_ACTS.has('scan')));
    await t.ctx.close(); }
  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close(); process.exitCode = fails ? 1 : 0;
})();

// Live check against the REAL OpenStreetMap servers (not part of run-all): needs the session network to allow
// overpass-api.de, maps.mail.ru, overpass.private.coffee, overpass.kumi.systems and nominatim.openstreetmap.org.
// Usage: node tests/live.js   (app served on localhost:8765)
const { chromium } = require('playwright');
(async () => {
  const br = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY || process.env.https_proxy, bypass: 'localhost,127.0.0.1' } });
  for (const [label, geo] of [['near Philadelphia, not on a course', { latitude: 39.985, longitude: -75.255 }], ['standing on Merion East', { latitude: 40.0003, longitude: -75.3114 }]]) {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, geolocation: geo, permissions: ['geolocation'], serviceWorkers: 'block', ignoreHTTPSErrors: true });
    const pg = await ctx.newPage(), net = []; pg.on('response', r => { if (/interpreter|nominatim/.test(r.url())) net.push(r.status() + ' ' + new URL(r.url()).host); });
    pg.on('requestfailed', r => { if (/interpreter|nominatim/.test(r.url())) net.push('FAILED ' + new URL(r.url()).host + ' ' + r.failure().errorText); });
    await pg.goto('http://localhost:8765/'); const t0 = Date.now();
    await pg.click('text=Find my course');
    const first = pg.waitForSelector('#near .list', { timeout: 200000 }).then(() => ((Date.now() - t0) / 1000).toFixed(1) + ' s').catch(() => 'never');
    await pg.waitForFunction(() => (document.querySelector('#near') && !document.querySelector('#near .spin')) || location.hash === '#setup', null, { timeout: 200000 });
    const txt = location => 0; const where = await pg.evaluate(() => location.hash);
    const shown = where === '#setup' ? 'went straight to setup: ' + (await pg.textContent('h1')) + ' · ' + (await pg.evaluate(() => { const c = S.courses[S.setup.courseId]; return c.holes.length + ' holes, ' + c.mapped + ' on the map, pars ' + c.holes.slice(0, 6).map(h => h.par).join('') + ' · ' + (c.tees || []).join('/'); }))
      : (await pg.textContent('#near')).replace(/\s+/g, ' ').slice(0, 300);
    console.log(`\n== ${label} (${((Date.now() - t0) / 1000).toFixed(1)} s; first list after ${await Promise.race([first, 'never'])})\n${shown}\n   servers: ${net.join(', ')}`);
    await pg.screenshot({ path: __dirname + '/out/live-' + label.split(' ')[0] + '.png' }).catch(() => {});
    await ctx.close();
  }
  await br.close();
})();

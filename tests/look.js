// The look: every main screen in light, dark and sunlight mode, saved to tests/out/look/ for a person to check,
// plus the things a restyle can break without any other test noticing: icons that don't draw, text that spills
// sideways, buttons too small to tap, text too faint to read, a template left as raw text.
// Usage: node tests/look.js [base url] [output folder]   (defaults: http://localhost:8765/  tests/out/look)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const BASE = process.argv[2] || 'http://localhost:8765/', OUT = process.argv[3] || path.join(__dirname, 'out', 'look');
const CHECK = !process.argv[2]; // a "before" run against an old copy only takes pictures
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 500))); if (!c) fails++; };
const F = n => require('./fixtures/' + n);
const course = F('overpass-course-merion.json'), feats = F('overpass-features-merion.json');
const MERION = { id: 'way/225722010', name: 'Merion Golf Club East', lat: 40.0003, lon: -75.3114 };
fs.mkdirSync(OUT, { recursive: true });

const ROSTER = [{ name: 'Matt', hcp: '12', bio: 'Slices everything.' }, { name: 'Dave', hcp: '20' }, { name: 'Steve', hcp: '4' }, { name: 'Jimbo', hcp: '16' }];
const PAST = (i, holes) => {
  const s = ROSTER.map((_, p) => holes.map(h => h.par + ((i * 7 + p * 3 + h.n) % 4 === 0 ? 0 : (i + p + h.n) % 5 === 0 ? 2 : 1) - (p === 2 && h.n % 6 === 0 ? 1 : 0)));
  return { id: 'look' + i, courseId: MERION.id, courseName: MERION.name, date: `2026-${String(4 + i).padStart(2, '0')}-1${i}`, tee: '', cur: 17, stats: false, updated: 100 + i,
    holes, players: ROSTER.map(p => ({ name: p.name, hcp: p.hcp })), s, p: s.map(r => r.map(() => null)), fw: s.map(r => r.map(() => null)), bx: s.map(r => r.map(() => [])),
    skins: { on: true, net: true, carry: true, birdie: false, value: '2', types: ['Sandy', 'Other'] }, side: { nassau: '', ctp: '', presses: [], ctpWin: {} } };
};

(async () => {
  const br = await chromium.launch();
  const mk = async mode => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block',
      colorScheme: mode === 'dark' ? 'dark' : 'light', geolocation: { latitude: 40.0012, longitude: -75.3105 }, permissions: ['geolocation'] });
    await require('./wx-stub')(ctx);
    await ctx.route('**/api/interpreter', r => {
      const q = decodeURIComponent(r.request().postData() || '');
      if (/map_to_area/.test(q)) return r.fulfill({ status: course.status, contentType: course.contentType, body: course.body });
      if (/way\["golf"\]\(/.test(q)) return r.fulfill({ status: feats.status, contentType: feats.contentType, body: feats.body });
      r.fulfill({ contentType: 'application/json', body: '{"elements":[]}' });
    });
    await ctx.route('**/nominatim.openstreetmap.org/**', r => r.fulfill({ contentType: 'application/json', body: '[]' }));
    await ctx.route('https://script.google.com/**', r => r.abort());
    await ctx.addInitScript(([roster, sun]) => {
      if (localStorage.getItem('gs.roster')) return;
      localStorage.setItem('gs.roster', JSON.stringify(roster));
      localStorage.setItem('gs.settings', JSON.stringify({ units: 'yd', roast: true, sun }));
    }, [ROSTER, mode === 'sun']);
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(BASE); await pg.waitForSelector('#app > *');
    try { await pg.evaluate(() => document.fonts.ready); } catch (e) {}
    return { pg, ctx, errs };
  };
  const shot = async (t, name) => { await t.pg.waitForTimeout(250); await t.pg.screenshot({ path: path.join(OUT, name + '.png') }); };
  // what a restyle can break
  const audit = (t, where) => !CHECK ? null : t.pg.evaluate(() => {
    const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const out = { raw: [], icons: [], wide: 0, small: [], faint: [] };
    const txt = document.body.innerText; (txt.match(/\$\{[^}]{0,30}|\bic\('[a-z]+/g) || []).forEach(m => out.raw.push(m));
    document.querySelectorAll('svg.ic use').forEach(u => { const id = (u.getAttribute('href') || '').slice(1); const s = id && document.getElementById(id); if (!s || s.tagName.toLowerCase() !== 'symbol') out.icons.push(id); });
    document.querySelectorAll('svg.ic').forEach(s => { const w = s.getBoundingClientRect().width; if (vis(s.parentElement) && (w < 10 || w > 34)) out.icons.push((w < 10 ? 'tiny ' : 'huge ') + Math.round(w) + ' in ' + (s.parentElement.innerText || s.parentElement.className).slice(0, 30)); });
    out.wide = document.documentElement.scrollWidth - innerWidth;
    document.querySelectorAll('button,a.btn,a.item,.tabs a,select,input:not([type=hidden]):not([type=file]),summary').forEach(b => {
      if (!vis(b) || b.closest('.map,.hv-map,.card,.fig,#toast,.strip')) return;
      const r = b.getBoundingClientRect(); if (r.height < 40 && !b.classList.contains('linkbtn') && !b.classList.contains('linkish')) out.small.push((b.innerText || b.getAttribute('aria-label') || b.tagName).slice(0, 30) + ' ' + Math.round(r.height));
    });
    // contrast of text against the nearest solid background (WCAG AA 4.5, 3 for big text)
    const rgb = c => { const n = (c.match(/-?[\d.]+(e-?\d+)?/g) || []).map(Number); if (/^color\(srgb/.test(c)) { const [r, g, b, al] = n; return [r * 255, g * 255, b * 255, al]; } return n; };
    const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
    const bgOf = e => { for (; e; e = e.parentElement) { const s = getComputedStyle(e); const c = rgb(s.backgroundColor); if (s.backgroundImage !== 'none' && !/gradient/.test(s.backgroundImage)) return null; if (c.length >= 3 && (c[3] === undefined || c[3] > .9)) return c; if (/gradient/.test(s.backgroundImage)) return null; } return [255, 255, 255]; };
    const seen = new Set();
    document.querySelectorAll('#app *, .top *').forEach(e => {
      if (!vis(e) || e.closest('svg,.map,.hv-map,.fig')) return;
      const own = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()); if (!own) return;
      const s = getComputedStyle(e), fg = rgb(s.color), bg = bgOf(e); if (!bg || fg.length < 3) return;
      if (parseFloat(s.opacity) < 1 || e.closest('[disabled]')) return;
      const a = lum(fg), b = lum(bg), cr = (Math.max(a, b) + .05) / (Math.min(a, b) + .05), big = parseFloat(s.fontSize) >= 18.6 || (parseFloat(s.fontSize) >= 14 && +s.fontWeight >= 700);
      const k = e.innerText.trim().slice(0, 24); if (cr < (big ? 3 : 4.5) && !seen.has(k)) { seen.add(k); out.faint.push(k + ' ' + cr.toFixed(2) + ' [' + (e.className && e.className.baseVal === undefined ? e.className : e.tagName) + ' ' + s.color + ' on ' + bg.map(Math.round) + ']'); }
    });
    return out;
  }).then(a => {
    ok(`${where}: no template text showing`, !a.raw.length, a.raw.join(' | '));
    ok(`${where}: every icon draws`, !a.icons.length, a.icons.join(' | '));
    ok(`${where}: nothing spills off the side`, a.wide <= 0, a.wide + 'px');
    ok(`${where}: every button is big enough to tap`, !a.small.length, a.small.join(' | '));
    ok(`${where}: all text readable against its background`, !a.faint.length, a.faint.join(' | '));
  });

  for (const mode of ['light', 'dark', 'sun']) {
    const t = await mk(mode);
    // home with no round: the hero
    await shot(t, `${mode}-home`); await audit(t, `${mode} home`);
    // course setup at Merion, then a round in progress
    await t.pg.evaluate(s => pickCourse(s), MERION); await t.pg.waitForSelector('text=Start round', { timeout: 60000 });
    await t.pg.evaluate(r => { S.setup.players = r.map(p => ({ name: p.name, hcp: p.hcp })); save('setup'); views.setup(); }, ROSTER);
    await shot(t, `${mode}-setup`); await audit(t, `${mode} setup`);
    await t.pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await t.pg.click('[data-a="begin"]'); await t.pg.waitForSelector('.hh');
    await t.pg.evaluate(() => { const r = S.round; [[5, 6, 4, 5], [4, 6, 3, 5], [3, 4, 2, 4]].forEach((sc, h) => sc.forEach((v, p) => { r.s[p][h] = v; })); r.cur = 3; save('round'); views.hole(); });
    await t.pg.waitForTimeout(600);
    await shot(t, `${mode}-hole`); await audit(t, `${mode} hole`);
    await t.pg.evaluate(() => scrollTo(0, 9999)); await shot(t, `${mode}-hole-bottom`); await t.pg.evaluate(() => scrollTo(0, 0));
    await t.pg.evaluate(() => go('card')); await t.pg.waitForSelector('table.card');
    await shot(t, `${mode}-card`); await audit(t, `${mode} card`);
    await t.pg.evaluate(() => go('hview')); await t.pg.waitForSelector('#hvsvg', { timeout: 30000 }); await t.pg.waitForTimeout(800);
    await t.pg.evaluate(() => scrollTo(0, 420)); await shot(t, `${mode}-overview`); await audit(t, `${mode} overview`);
    // home with the round in progress, history, players, the shared-history page
    const holes = await t.pg.evaluate(() => S.round.holes);
    await t.pg.evaluate(rs => { S.rounds = rs; save('rounds'); }, [0, 1, 2, 3, 4].map(i => PAST(i, holes)));
    await t.pg.evaluate(() => go('')); await t.pg.waitForSelector('.wrap');
    await shot(t, `${mode}-home-round`); await audit(t, `${mode} home with a round`);
    await t.pg.evaluate(() => scrollTo(0, 9999)); await shot(t, `${mode}-home-bottom`); await t.pg.evaluate(() => scrollTo(0, 0));
    await t.pg.evaluate(() => go('history')); await t.pg.waitForSelector('.tabs');
    await shot(t, `${mode}-history`); await audit(t, `${mode} history`);
    await t.pg.evaluate(() => go('card-look4')); await t.pg.waitForSelector('table.card');
    await shot(t, `${mode}-saved`); await audit(t, `${mode} saved round`);
    if (CHECK) { const png = await t.pg.evaluate(async () => { const b = await cardImage(S.rounds.find(r => r.id === 'look4')); return [...new Uint8Array(await b.arrayBuffer())]; });
      fs.writeFileSync(path.join(OUT, `${mode}-share-picture.png`), Buffer.from(png)); ok(`${mode}: the shared scorecard picture draws`, png.length > 20000, png.length); }
    await t.pg.evaluate(() => go('players')); await t.pg.waitForTimeout(300);
    await shot(t, `${mode}-players`); await audit(t, `${mode} players`);
    await t.pg.evaluate(() => go('sync')); await t.pg.waitForTimeout(300);
    await shot(t, `${mode}-sync`); await audit(t, `${mode} shared history`);
    ok(`${mode}: no page errors`, !t.errs.length, t.errs.join(' | '));
    await t.ctx.close();
  }
  await br.close();
  console.log(`pictures in ${OUT}`);
  console.log(fails ? `\nSOME FAILED (${fails})` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

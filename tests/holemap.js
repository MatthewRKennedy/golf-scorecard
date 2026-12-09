// The small map on the hole screen: the real bunkers, water, fairways and green shape from OpenStreetMap, the
// 100/150/200 marks, and the "Ahead" line of hazards with reach and carry. Runs on REAL recorded answers for
// Merion East (tests/fixtures/overpass-course-merion.json and overpass-features-merion.json).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const BASE = 'http://localhost:8765/', OUT = path.join(__dirname, 'out');
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 400))); if (!c) fails++; };
const F = n => require('./fixtures/' + n);
const course = F('overpass-course-merion.json'), feats = F('overpass-features-merion.json'), errpage = F('overpass-error-page.json');
const MERION = { id: 'way/225722010', name: 'Merion Golf Club East', lat: 40.0003, lon: -75.3114 };
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const br = await chromium.launch();
  const mk = async (o = {}) => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block',
      geolocation: { latitude: 39.9, longitude: -75.2 }, permissions: ['geolocation'] });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    const st = { feats: 0, down: !!o.down, hold: null };
    await ctx.route('**/api/interpreter', async r => {
      const q = decodeURIComponent(r.request().postData() || '');
      if (/map_to_area/.test(q)) return r.fulfill({ status: course.status, contentType: course.contentType, body: course.body });
      if (/way\["golf"\]\(/.test(q)) {
        st.feats++;
        if (st.hold) await st.hold; // the answer arrives later, while the hole screen is open
        const f = st.down ? errpage : feats; return r.fulfill({ status: f.status, contentType: f.contentType, body: f.body }).catch(() => {});
      }
      r.fulfill({ contentType: 'application/json', body: '{"elements":[]}' });
    });
    await ctx.route('**/nominatim.openstreetmap.org/**', r => r.fulfill({ contentType: 'application/json', body: '[]' }));
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await pg.goto(BASE); await pg.waitForSelector('#app > *');
    return { pg, ctx, errs, st };
  };
  // a point part of the way along a hole's tee→green line
  const onHole = (pg, i, frac) => pg.evaluate(([i, frac]) => {
    const g = courseHole(S.round, i).geom; let tot = 0; for (let j = 1; j < g.length; j++) tot += dist(g[j - 1], g[j]);
    let want = tot * frac; for (let j = 1; j < g.length; j++) { const L = dist(g[j - 1], g[j]); if (want <= L) { const t = want / L; return { latitude: g[j - 1][0] + (g[j][0] - g[j - 1][0]) * t, longitude: g[j - 1][1] + (g[j][1] - g[j - 1][1]) * t }; } want -= L; }
    return { latitude: g[g.length - 1][0], longitude: g[g.length - 1][1] };
  }, [i, frac]);
  const start = async t => {
    await t.pg.evaluate(s => pickCourse(s), MERION); await t.pg.waitForSelector('text=Start round', { timeout: 60000 });
    await t.pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await t.pg.click('[data-a="begin"]'); await t.pg.waitForSelector('.hh');
  };
  const mapInfo = pg => pg.evaluate(() => {
    const svg = document.querySelector('#map > svg'), q = s => svg ? svg.querySelectorAll(s).length : 0;
    return { k: Object.fromEntries(['fw', 'bk', 'wt', 'gr', 'wd', 'te'].map(k => [k, q('.hv-' + k)])), plain: q('polyline.fw'), marks: [...(svg ? svg.querySelectorAll('.hv-mkt') : [])].map(t => +t.textContent),
      me: q('.me'), bad: svg ? /NaN|undefined/.test(svg.outerHTML) : true, label: svg && svg.getAttribute('aria-label'), ahead: (document.getElementById('ahead') || {}).innerText || '',
      chips: [...document.querySelectorAll('#ahead .az:not(.more)')].map(c => c.getAttribute('title') || c.innerText), more: (document.querySelector('#ahead .more') || {}).innerText || '' };
  });
  // what the overview's own maths says is ahead from a spot (metres), to check the chips against
  const truth = (pg, i, fix) => pg.evaluate(([i, fix]) => { const H = hvFrame(courseHole(S.round, i)), fs = hvFeats(H, featsOf(S.round.courseId).f, 420), from = hvFromFix(H, fix);
    return { you: from.you, list: hvAhead(H, fs, from).map(z => ({ name: z.name, a: conv(z.a), b: conv(z.b), bm: z.b })) }; }, [i, fix]);

  // 1. a round at Merion: the map fills in with the course's details
  { const t = await mk(); await start(t);
    await t.pg.waitForFunction(() => document.querySelector('#map > svg .hv-bk'), null, { timeout: 30000 }).catch(() => {});
    let m = await mapInfo(t.pg);
    ok(`hole 1 at Merion: the small map draws the real bunkers (${m.k.bk}), fairway (${m.k.fw}), green and tees`, m.k.bk >= 3 && m.k.fw >= 1 && m.k.gr >= 1 && m.k.te >= 1 && !m.plain, JSON.stringify(m));
    ok('...the green is its real shape, not a circle', await t.pg.evaluate(() => !!document.querySelector('#map > svg polygon.hv-gr')));
    ok(`...with the 100/150/200 marks (${m.marks.join(', ')})`, [100, 150, 200].every(v => m.marks.includes(v)) && m.marks.every(v => v <= 250), m.marks.join());
    ok('...the picture says what it shows, for screen readers', /Map of hole 1 with its bunkers and water/.test(m.label), m.label);
    ok('...no NaN or undefined in the drawing', !m.bad);
    // not on the hole: from the tee, and nothing you'd carry in the first 80 m
    const tee = await truth(t.pg, 0, null);
    ok(`"Off the tee": the next two hazards past 80 m with reach–carry (${m.chips.join(' | ')})`, /^Off the tee/i.test(m.ahead) && m.chips.length === Math.min(2, tee.list.filter(z => z.bm > 80).length) && m.chips.every(c => /to reach, \d+ to carry/.test(c)), m.ahead + ' / ' + JSON.stringify(tee.list.slice(0, 4)));
    const want = tee.list.filter(z => z.bm > 80).slice(0, 2).map(z => `${z.name}: ${z.a} to reach, ${z.b} to carry`);
    ok('...the same numbers as the hole overview works out', JSON.stringify(m.chips) === JSON.stringify(want), JSON.stringify(m.chips) + ' vs ' + JSON.stringify(want));
    if (tee.list.filter(z => z.bm > 80).length > 2) ok(`...and a "+N more" button (${m.more.trim()})`, /^\+\d+ more/.test(m.more.trim()));
    await t.pg.screenshot({ path: path.join(OUT, 'holemap-tee.png') });
    // walk 45% up hole 1
    const me = await onHole(t.pg, 0, 0.45); await t.ctx.setGeolocation(me);
    await t.pg.waitForFunction(() => /^Ahead/i.test((document.getElementById('ahead') || {}).innerText || ''), null, { timeout: 10000 }).catch(() => {});
    m = await mapInfo(t.pg);
    const mid = await truth(t.pg, 0, [me.latitude, me.longitude]);
    ok('in the fairway: "Ahead" from you, and your dot on the map', /^Ahead/i.test(m.ahead) && m.me >= 1 && mid.you, m.ahead);
    const want2 = mid.list.filter(z => z.bm > 3).slice(0, 2).map(z => `${z.name}: ${z.a} to reach, ${z.b} to carry`);
    ok(`...only what's still ahead, nearest first (${m.chips.join(' | ') || 'none'})`, JSON.stringify(m.chips) === JSON.stringify(want2) || (!want2.length && /No bunkers or water in play/.test(m.ahead)), JSON.stringify(m.chips) + ' vs ' + JSON.stringify(want2));
    ok('...marks you have already passed are gone', m.marks.length < 4, m.marks.join());
    const d = +(await t.pg.textContent('#dist b'));
    ok(`...the big yardage box still shows the distance to the middle (${d})`, d > 50 && d < 400, d);
    await t.pg.screenshot({ path: path.join(OUT, 'holemap-fairway.png') });
    // every hole draws, and the redraw is quick enough for GPS updates every second
    const all = await t.pg.evaluate(() => { const out = []; for (let i = 0; i < S.round.holes.length; i++) { const ch = courseHole(S.round, i), t0 = performance.now(); const s = holeSVG(ch, lastFix), a = hmAhead(ch, lastFix); out.push({ n: i + 1, ms: performance.now() - t0, bk: (s.match(/class="hv-bk"/g) || []).length, bad: /NaN|undefined/.test(s + a), ahead: a.length > 0 }); } return out; });
    ok('all 18 holes draw on the small map, none with NaN or undefined', all.length === 18 && all.every(h => !h.bad && h.ahead), JSON.stringify(all.filter(h => h.bad || !h.ahead)));
    ok(`...bunkers on at least 15 of them (${all.filter(h => h.bk).length})`, all.filter(h => h.bk).length >= 15);
    const again = await t.pg.evaluate(() => { const ch = courseHole(S.round, 0), t0 = performance.now(); for (let k = 0; k < 20; k++) { holeSVG(ch, lastFix); hmAhead(ch, lastFix); } return (performance.now() - t0) / 20; });
    ok(`...a GPS redraw takes ${again.toFixed(1)} ms (limit 25)`, again < 25, again);
    // tapping the map opens the overview on this hole; so does "+N more"
    await t.pg.click('#map > svg', { position: { x: 60, y: 60 } }); await t.pg.waitForSelector('#hvsvg', { timeout: 8000 }).catch(() => {});
    ok('tapping the small map opens the hole overview', /#hview/.test(await t.pg.evaluate(() => location.hash)) && /Hole 1/.test(await t.pg.textContent('.hv-title')));
    await t.pg.click('[data-a="hvback"]'); await t.pg.waitForSelector('.hh');
    await t.ctx.setGeolocation({ latitude: 39.9, longitude: -75.2 });
    await t.pg.evaluate(() => { lastFix = null; S.round.cur = 0; views.hole(); });
    if (await t.pg.$('#ahead .more')) { await t.pg.click('#ahead .more'); await t.pg.waitForSelector('#hvsvg'); ok('..."+N more" opens it too', /#hview/.test(await t.pg.evaluate(() => location.hash))); await t.pg.click('[data-a="hvback"]'); await t.pg.waitForSelector('.hh'); }
    // scores typed are untouched by map redraws
    await t.pg.click('.pl [data-a="inc"]'); const sc = await t.pg.textContent('.pl .val');
    await t.pg.evaluate(() => hmRefresh()); ok('a map redraw leaves the scores alone', await t.pg.textContent('.pl .val') === sc);
    // the next day with no signal: the details come from the phone
    const n0 = t.st.feats;
    await t.pg.reload(); await t.pg.waitForSelector('#app > *'); await t.ctx.setOffline(true);
    await t.pg.evaluate(() => { FEAT.mem = dict(); location.hash = '#hole'; }); await t.pg.waitForSelector('#map > svg');
    m = await mapInfo(t.pg);
    ok('no signal: the small map still has every bunker (kept on the phone), nothing downloaded', m.k.bk >= 3 && t.st.feats === n0, JSON.stringify(m.k));
    await t.ctx.setOffline(false);
    ok('no page errors', !t.errs.length, t.errs.join(' | ')); await t.ctx.close(); }

  // 2. the details arrive while you're already on the hole screen: the map fills in by itself
  { const t = await mk(); let release; t.st.hold = new Promise(r => { release = r; });
    await start(t);
    let m = await mapInfo(t.pg);
    ok('before the details arrive: the plain hole line and green, and no "Ahead" line', m.plain === 1 && !m.k.bk && !m.ahead && !(await t.pg.isVisible('#ahead')), JSON.stringify(m));
    await t.pg.click('.pl [data-a="inc"]'); const sc = await t.pg.textContent('.pl .val');
    release(); await t.pg.waitForFunction(() => document.querySelector('#map > svg .hv-bk'), null, { timeout: 30000 }).catch(() => {});
    m = await mapInfo(t.pg);
    ok('...when they arrive the map fills in and the "Ahead" line appears, without leaving the screen', m.k.bk >= 3 && !m.plain && /Off the tee/i.test(m.ahead), JSON.stringify(m));
    ok('...the score you just typed is still there', await t.pg.textContent('.pl .val') === sc);
    ok('...downloaded once for the whole course', t.st.feats === 1, t.st.feats);
    // moving to the next hole uses the copy on the phone
    await t.pg.click('[data-a="next"]'); await t.pg.waitForFunction(() => /HOLE\s*2/.test(document.querySelector('.hh').innerText));
    m = await mapInfo(t.pg);
    ok('hole 2 straight away from the phone\'s copy, no new download', m.k.bk >= 1 && t.st.feats === 1, JSON.stringify(m.k) + ' ' + t.st.feats);
    ok('no page errors', !t.errs.length, t.errs.join(' | ')); await t.ctx.close(); }

  // 3. map servers down: the plain map, GPS yardage, no "Ahead" line, no errors; it doesn't keep asking
  { const t = await mk({ down: true }); await start(t);
    await t.pg.waitForFunction(() => Object.keys(FEAT.err).length, null, { timeout: 60000 });
    const n = t.st.feats;
    await t.ctx.setGeolocation(await onHole(t.pg, 0, 0.5));
    await t.pg.waitForSelector('#dist b', { timeout: 10000 }).catch(() => {});
    let m = await mapInfo(t.pg);
    ok('map servers down: the plain hole map with your dot and the yardage, no "Ahead" line', m.plain === 1 && m.me >= 1 && !m.ahead && !!(await t.pg.$('#dist b')), JSON.stringify(m));
    for (let k = 0; k < 3; k++) { await t.pg.click('[data-a="next"]').catch(() => {}); await t.pg.waitForTimeout(300); await t.pg.click('[data-a="prev"]').catch(() => {}); await t.pg.waitForTimeout(300); }
    ok('...going back and forth between holes doesn\'t ask the servers again straight away', t.st.feats === n, t.st.feats + ' vs ' + n);
    ok('no page errors', !t.errs.length, t.errs.join(' | ')); await t.ctx.close(); }

  // 4. sunlight and dark mode draw the same map
  for (const mode of ['dark', 'sun']) {
    const t = await mk(); if (mode === 'sun') await t.pg.evaluate(() => { S.settings.sun = true; save('settings'); applySun(); }); else await t.pg.emulateMedia({ colorScheme: 'dark' });
    await start(t); await t.pg.waitForFunction(() => document.querySelector('#map > svg .hv-bk'), null, { timeout: 30000 }).catch(() => {});
    const m = await mapInfo(t.pg);
    ok(`${mode} mode: the same map and "Ahead" line`, m.k.bk >= 3 && /Off the tee/i.test(m.ahead), JSON.stringify(m.k));
    await t.pg.screenshot({ path: path.join(OUT, `holemap-${mode}.png`) });
    ok('no page errors', !t.errs.length, t.errs.join(' | ')); await t.ctx.close();
  }

  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close(); process.exitCode = fails ? 1 : 0;
})();

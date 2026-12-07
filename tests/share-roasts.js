// Every roast shared with the whole group: hole and pre-round roasts (with their recordings) and season roasts reach
// view-only phones through the Sheet. Real Code.gs (tests/gas-mock.js); Claude and ElevenLabs answer as the real APIs do.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 400))); if (!c) fails++; };
// 2 seconds of real (silent) MPEG-1 Layer III frames
const SILENT_MP3 = Buffer.concat(Array.from({ length: 77 }, () => { const f = Buffer.alloc(417); f[0] = 0xFF; f[1] = 0xFB; f[2] = 0x90; f[3] = 0x64; return f; }));
const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4];
let n = 0;
const backend = () => {
  const b = makeBackend('birdies', 'eagle123');
  b.net.handler = (url, o) => {
    if (url.includes('api.anthropic.com')) { n++; return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: `Roast number ${n}. Dave, that was criminal.` }] }) }; }
    if (url.includes('/v1/voices')) return { code: 200, text: JSON.stringify({ voices: [] }) };
    if (url.includes('text-to-speech')) return { code: 200, bytes: SILENT_MP3 };
    return { code: 404, text: '' };
  };
  b.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', action: 'setkeys', anthropicKey: 'sk-ant-test', elevenKey: 'el-test' }));
  return b;
};
const facts = { hole: 3, scores: [{ name: 'Dave', score: 7 }] };

/* ---------------- the script ---------------- */
{ const b = backend(), A = o => b.post(JSON.stringify(Object.assign({ key: 'birdies', admin: 'eagle123' }, o))), V = o => b.post(JSON.stringify(Object.assign({ key: 'birdies' }, o)));
  const rows = () => (b.sheet('Recaps') ? b.sheet('Recaps').rows.slice(1).map(r => String(r[0])) : []);
  let j = A({ action: 'recap', kind: 'hole', id: 'rnd1~h2', facts });
  ok('a hole roast\'s recording is kept in the Sheet while the round is still being played', j.ok && j.audio && rows().includes('rnd1~h2'), JSON.stringify(rows()));
  j = A({ action: 'recap', kind: 'pre', id: 'rnd1~pre', facts });
  ok('so is the pre-round roast', j.ok && rows().includes('rnd1~pre'));
  j = V({ action: 'recapaudio', id: 'rnd1~h2' });
  ok('a view-only phone gets the hole roast\'s recording and words', j.ok && Buffer.from(j.audio, 'base64').equals(SILENT_MP3) && /^Roast number/.test(j.text), JSON.stringify(j).slice(0, 200));
  A({ action: 'recap', kind: 'hole', id: 'rnd1~h3', voice: false, facts });
  ok('a hole roast in "phone voice" mode has no recording to keep', !rows().includes('rnd1~h3'));
  for (const bad of ['rnd1~h2; x', '__proto__~pre', 'rnd1~hole', 'x'.repeat(70) + '~h1']) A({ action: 'recap', kind: 'hole', id: bad, facts });
  ok('odd ids are not stored', rows().every(id => /^rnd1~(h2|pre)$/.test(id)), JSON.stringify(rows()));
  // the round is saved, then deleted: its roasts go with it
  A({ rounds: [{ id: 'rnd1', updated: 1, json: JSON.stringify({ id: 'rnd1', date: '2026-12-07', holes: [{ n: 1, par: 4 }], players: [{ name: 'Dave' }], s: [[4]] }), rows: [] }] });
  A({ action: 'recap', id: 'rnd1', facts });
  A({ action: 'recap', kind: 'season', id: 'season~2026', facts: { rounds: 3 } });
  ok('round, hole, pre-round and season roasts all kept', ['rnd1', 'rnd1~h2', 'rnd1~pre', 'season~2026'].every(id => rows().includes(id)), JSON.stringify(rows()));
  A({ deletes: ['rnd1'] });
  ok('deleting the round deletes its round, hole and pre-round roasts; the season roast stays', rows().join() === 'season~2026', JSON.stringify(rows()));
  A({ action: 'recap', kind: 'hole', id: 'rnd1~h4', facts });
  ok('a hole roast arriving after its round was deleted isn\'t kept', !rows().includes('rnd1~h4'));
  // season roasts in every phone's sync answer, with or without a recording
  A({ action: 'recap', kind: 'season', id: 'season~2026-11', voice: false, facts: { rounds: 2 } });
  const sy = V({});
  const se = (sy.seasons || []).reduce((o, x) => Object.assign(o, { [x.id]: x }), {});
  ok('a view-only phone\'s sync answer has the season roasts', se['season~2026'] && se['season~2026'].audio && /^Roast number/.test(se['season~2026'].text) && se['season~2026'].at > 0, JSON.stringify(sy.seasons));
  ok('...including one with no recording (the phone reads it out)', se['season~2026-11'] && !se['season~2026-11'].audio && /^Roast number/.test(se['season~2026-11'].text), JSON.stringify(se['season~2026-11']));
  ok('...without the recordings themselves (they\'re fetched when played)', !JSON.stringify(sy.seasons).includes('~/' ) && JSON.stringify(sy.seasons).length < 2000);
  // many rounds of hole roasts: only the latest 25 rounds keep their recordings
  for (let k = 0; k < 28; k++) A({ action: 'recap', kind: 'hole', id: `old${String(k).padStart(2, '0')}~h1`, facts });
  const kept = rows().filter(id => /^old/.test(id));
  ok(`hole recordings are kept for the latest 25 rounds (${kept.length} kept, oldest ${kept.sort()[0]})`, kept.length === 25 && !kept.includes('old00~h1') && kept.includes('old27~h1') && rows().includes('season~2026'), JSON.stringify(kept));
}

/* ---------------- the phones ---------------- */
(async () => {
  const br = await chromium.launch();
  const b = backend();
  const mk = async (admin, hash = '') => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    const seen = [];
    await ctx.route('https://script.google.com/**', async r => { const q = JSON.parse(r.request().postData()); seen.push(q.action === 'recapaudio' ? 'audio:' + q.id : q.action || 'sync'); await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b.post(r.request().postData())) }); });
    await ctx.addInitScript(([u, admin]) => {
      if (!localStorage.getItem('gs.sync')) localStorage.setItem('gs.sync', JSON.stringify({ url: u, key: 'birdies', admin, last: 1, role: admin ? 'admin' : 'viewer' }));
      window.__played = []; window.__spoken = [];
      HTMLMediaElement.prototype.play = function () { window.__played.push(this.src); setTimeout(() => this.dispatchEvent(new Event('ended')), 300); return Promise.resolve(); };
      HTMLMediaElement.prototype.pause = function () { };
      if (window.speechSynthesis) speechSynthesis.speak = u => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 300); };
    }, [SCRIPT, admin]);
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await pg.goto(BASE + hash); await pg.waitForSelector('#app > *');
    return { pg, ctx, errs, seen };
  };
  const synced = pg => pg.evaluate(() => syncNow(true)).then(() => pg.waitForTimeout(300));

  // the admin plays a round: pre-round roast, hole roasts, then saves it
  const a = await mk('eagle123');
  await a.pg.evaluate(PARS => {
    const players = [{ name: 'Matt', hcp: '' }, { name: 'Dave', hcp: '' }], k = PARS.length;
    S.round = { id: 'live1', courseId: 'manual/z', courseName: 'Maple Ridge', date: '2026-12-07', tee: '', cur: 0, stats: false, updated: 1, holes: PARS.map((par, i) => ({ n: i + 1, par, hcp: i + 1, len: 0 })), players,
      s: players.map((_, j) => PARS.map(p => p + j)), p: players.map(() => Array(k).fill(null)), fw: players.map(() => Array(k).fill(null)), bx: players.map(() => Array.from({ length: k }, () => [])),
      skins: { on: true, net: true, carry: true, birdie: false, value: '1', types: ['Sandy'] }, side: { nassau: '', ctp: '', presses: [], ctpWin: {} } };
    save('round');
  }, PARS);
  await a.pg.evaluate(async () => { const r = S.round; await makePreRoast(r, { players: [] }); await makeHoleRoast(r, 0); await makeHoleRoast(r, 1); await makeHoleRoast(r, 2); });
  const made = await a.pg.evaluate(() => ({ pre: S.round.pre, hr: S.round.hr }));
  ok('the admin\'s phone made a pre-round and three hole roasts, each with a recording', made.pre && made.pre.audio && Object.keys(made.hr).length === 3 && Object.values(made.hr).every(x => x.audio), JSON.stringify(made).slice(0, 300));
  await a.pg.evaluate(() => { const r = S.round; r.cur = r.holes.length - 1; S.rounds.unshift(r); S.round = null; stamp(r); S.outbox.push(r.id); save('round', 'rounds', 'outbox'); });
  await synced(a.pg);
  const saved = b.sheet('Data').rows.slice(1).map(r => { try { return JSON.parse(String(r[2]).replace(/^'/, '')); } catch (e) { return {}; } }).find(o => o.id === 'live1') || {};
  ok('the saved round reaches the Sheet with its roasts\' words', saved.pre && saved.hr && Object.keys(saved.hr).length === 3, JSON.stringify(saved).slice(0, 200));
  // the admin also makes a season roast
  await a.pg.evaluate(() => { location.hash = '#season'; }); await a.pg.waitForSelector('#sroast');
  await a.pg.click('#sroast [data-a="sroast"]'); await a.pg.waitForSelector('#sroast [data-a="splay"]', { timeout: 20000 });
  const seasonText = await a.pg.evaluate(() => S.seasonRoasts[seasonKey()].text);
  ok('the admin made a season roast', /^Roast number/.test(seasonText), seasonText);

  // a view-only phone
  const v = await mk('', '#home');
  await synced(v.pg);
  await v.pg.evaluate(() => { location.hash = '#card-live1'; }); await v.pg.waitForSelector('#clips');
  const sum = await v.pg.textContent('#clips summary');
  ok('a view-only phone sees "Hole-by-hole roasts (pre-round + 3 holes)" on the round', /Hole-by-hole roasts/.test(sum) && /pre-round \+ 3 holes/.test(sum), sum);
  await v.pg.click('#clips summary');
  const icon = k => v.pg.$eval(`#clips [data-k="${k}"]`, b => { const u = b.querySelector('svg.ic use'); return (u ? u.getAttribute('href').replace('#i-', '') : '') + ' ' + b.getAttribute('aria-pressed') + ' ' + b.innerText.trim(); });
  const btns = await v.pg.$$eval('#clips [data-a="cplay"]', bs => bs.map(b => { const u = b.querySelector('svg.ic use'); return (u ? u.getAttribute('href').replace('#i-', '') + ' ' : '') + b.innerText.trim(); }));
  ok('...one play button each: Pre-round, Hole 1, Hole 2, Hole 3', btns.join('|') === 'play Pre-round|play Hole 1|play Hole 2|play Hole 3', btns.join('|'));
  await v.pg.screenshot({ path: __dirname + '/out/share-roasts-viewer.png', fullPage: true });
  await v.pg.click('#clips [data-a="cplay"][data-k="1"]');
  await v.pg.waitForFunction(() => window.__played.length, null, { timeout: 10000 }).catch(() => { });
  ok('tapping Hole 2 plays the recording fetched from the Sheet', /^blob:/.test(await v.pg.evaluate(() => window.__played[0] || '')) && v.seen.includes('audio:live1~h1'), JSON.stringify(v.seen));
  ok('...the button shows Stop while it plays, and the list stays open', /^stop true Hole 2/.test(await icon(1)) && await v.pg.$eval('#clips', d => d.open));
  await v.pg.waitForFunction(() => document.querySelector('#clips [data-k="1"]').getAttribute('aria-pressed') === 'false', null, { timeout: 5000 }).catch(() => { });
  ok('...and goes back to play when it ends', /^play false Hole 2/.test(await icon(1)), await icon(1));
  await v.pg.click('#clips [data-a="cplay"][data-k="1"]'); await v.pg.waitForTimeout(500);
  ok('playing it again comes from the phone, not the Sheet', v.seen.filter(x => x === 'audio:live1~h1').length === 1, JSON.stringify(v.seen));
  await v.pg.click('#clips [data-a="cplay"][data-k="pre"]');
  await v.pg.waitForFunction(() => window.__played.length >= 3, null, { timeout: 10000 }).catch(() => { });
  ok('the pre-round roast plays too', v.seen.includes('audio:live1~pre'), JSON.stringify(v.seen));
  // season roast
  await v.pg.evaluate(() => { location.hash = '#season'; }); await v.pg.waitForSelector('#sroast');
  const st = await v.pg.textContent('#sroast');
  ok('the view-only phone has the admin\'s season roast, with no "Another take"', await v.pg.evaluate(t => S.seasonRoasts[seasonKey()] && S.seasonRoasts[seasonKey()].text === t, seasonText) && !(await v.pg.$('#sroast [data-a="sroast"]')), st);
  await v.pg.click('#sroast [data-a="splay"]');
  await v.pg.waitForFunction(() => window.__played.length >= 4, null, { timeout: 10000 }).catch(() => { });
  ok('...and plays its recording from the Sheet', v.seen.some(x => /^audio:season~/.test(x)), JSON.stringify(v.seen));
  // a month with no roast: no button for a view-only phone
  await v.pg.evaluate(() => { SEA.month = '01'; seasonRefresh(); });
  const none = await v.pg.textContent('#sroast');
  ok('a period with no roast: "Only the admin can make one", no button', /Only the admin can make one/.test(none) && !(await v.pg.$('#sroast [data-a="sroast"]')), none);
  ok('no page errors (view-only phone)', !v.errs.length, v.errs.join(' | '));
  // a new take by the admin replaces the view-only phone's copy on its next sync
  await a.pg.evaluate(() => { SEA.month = ''; seasonRefresh(); });
  await a.pg.evaluate(() => makeSeasonRoast());
  const t2 = await a.pg.evaluate(() => S.seasonRoasts[seasonKey()].text);
  await v.pg.evaluate(() => { SEA.month = ''; }); await synced(v.pg);
  ok('the admin\'s new take of the season roast replaces it on the next sync', t2 !== seasonText && await v.pg.evaluate(() => S.seasonRoasts[seasonKey()].text) === t2, t2);
  ok('no page errors (admin)', !a.errs.length, a.errs.join(' | '));

  // an older round whose hole roasts were never kept in the Sheet: the phone reads them out
  await a.pg.evaluate(() => { const r = JSON.parse(JSON.stringify(S.rounds[0])); r.id = 'oldr'; r.date = '2026-11-01'; S.rounds.push(r); stamp(r); S.outbox.push('oldr'); save('rounds', 'outbox'); });
  await synced(a.pg); await synced(v.pg);
  await v.pg.evaluate(() => { location.hash = '#card-oldr'; }); await v.pg.waitForSelector('#clips');
  await v.pg.click('#clips summary'); const sp0 = await v.pg.evaluate(() => window.__spoken.length);
  await v.pg.click('#clips [data-a="cplay"][data-k="2"]');
  await v.pg.waitForFunction(n => window.__spoken.length > n, sp0, { timeout: 10000 }).catch(() => { });
  ok('no recording in the Sheet for it: the phone reads the words out instead', await v.pg.evaluate(n => window.__spoken.length > n && /Roast number/.test(window.__spoken[window.__spoken.length - 1]), sp0));
  ok('no page errors', !v.errs.length && !a.errs.length, v.errs.concat(a.errs).join(' | '));

  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close(); process.exitCode = fails ? 1 : 0;
})();

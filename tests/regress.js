// Regression tests for the fixes from the exhaustive QC pass. Phone side in Playwright, server side through gas-mock.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/';
const res = []; const ok = (n, c, x = '') => res.push([c ? 'PASS' : 'FAIL', n, x]);

function server() {
  const b = makeBackend('birdies', 'eagle123'), P = o => b.post(JSON.stringify(o)), A = o => P(Object.assign({ key: 'birdies', admin: 'eagle123' }, o));
  const RJ = (id, extra = {}) => JSON.stringify(Object.assign({ id, date: '2026-12-01', holes: [{ n: 1, par: 4 }], players: [{ name: 'Al' }], s: [[4]] }, extra));
  const sc = () => b.sheets.find(s => s.name === 'Scores');
  let j = A({ rounds: [{ id: 'r1', updated: 5, json: RJ('r1'), rows: [['2026-12-01', '=HYPERLINK("http://x","Pay")', '+cmd', 18, '@SUM(1)', -3]] }] });
  const row = sc().rows[1];
  ok('server: text that looks like a formula is stored as text', row[1] === '=HYPERLINK("http://x","Pay")' && row[2] === '+cmd' && row[4] === '@SUM(1)' && row[5] === -3, JSON.stringify(row.slice(0, 6)));
  j = A({ rounds: [{ id: '=IMPORTDATA("x")', updated: 1, json: RJ('=IMPORTDATA("x")') }], courses: [{ id: '__proto__', updated: 1, json: '{"id":"__proto__","holes":[]}' }, { id: 'way/1', updated: 1, json: '=IMPORTXML("x")' }], players: [{ key: 'dave', updated: 1, json: '{"key":"someone else"}' }, { key: '__proto__', updated: 1, json: '{"key":"__proto__"}' }] });
  ok('server: bad ids and JSON that does not match its id are refused', j.rounds.length === 1 && j.courses.length === 0 && j.players.length === 0);
  j = A({ rounds: [{ id: 'r1', updated: 5, json: RJ('r1', { v: 'same' }), rows: [['x'], ['y']] }] });
  ok('server: a copy with the same version is skipped (cheap retries)', sc().rows.length === 2 && !JSON.parse(j.rounds[0].json).v);
  A({ deletes: ['r1'] });
  j = A({ rounds: [{ id: 'r1', updated: 99, json: RJ('r1'), rows: [['back']] }] });
  ok('server: a deleted round cannot come back from a lagging phone', j.rounds.length === 0 && j.rejected.some(x => x.id === 'r1' && x.why === 'deleted') && j.deleted.includes('r1'), JSON.stringify(j.rejected));
  j = A({ upOnly: true, rounds: [{ id: 'r2', updated: 1, json: RJ('r2'), rows: [] }] });
  ok('server: upOnly uploads without sending the whole history back', j.ok && j.rounds === undefined);
  j = A({ rounds: [{ id: 'r3', updated: 1, json: '{"id":"r3"}', rows: [] }] });
  ok('server: an invalid round is reported back, not silently dropped', j.rejected.some(x => x.id === 'r3' && x.why === 'invalid'));
  j = A({ newScorer: 'scorer1' });
  ok('server: a password change returns at once (no tabs read)', j.ok && j.rounds === undefined && j.scorerSet === true);
  ok('server: new passwords need 6 characters', /6 characters/.test(A({ newAdmin: 'abcde' }).error || ''));
  ok('server: list fields that are not lists are ignored', A({ rounds: { a: 1 }, deletes: 'r2' }).ok);
  // roasts
  b.props.ANTHROPIC_API_KEY = 'k'; b.props.ELEVENLABS_API_KEY = 'e';
  b.net.handler = (url) => { if (url.includes('anthropic')) return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Roast.' }] }) }; throw new Error('Timeout: tts'); };
  j = A({ action: 'recap', id: 'r2', narrator: '__proto__', facts: {} });
  ok('server: a voice-service crash keeps the written roast', j.ok && j.text === 'Roast.' && /ElevenLabs/.test(j.voiceError) && j.narrator === 'commentator', JSON.stringify(j));
  b.net.handler = (url) => url.includes('anthropic') ? { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: '=Roast' }] }) } : { code: 200, bytes: '+'.repeat(100) };
  j = A({ action: 'recap', id: 'gone', facts: {} });
  ok('server: no audio is stored for a round the sheet no longer has', j.ok && !(b.sheets.find(s => s.name === 'Recaps') || { rows: [] }).rows.some(r => r[0] === 'gone'));
  j = A({ action: 'recap', id: 'r2', facts: {} });
  const rec = b.sheets.find(s => s.name === 'Recaps').rows.find(r => r[0] === 'r2');
  ok('server: stored audio pieces start with ~ (never read as a formula) and come back intact', rec[4][0] === '~' && rec[3] === '=Roast' && P({ key: 'birdies', action: 'recapaudio', id: 'r2' }).audio === j.audio);
  b.net.handler = (url) => url.includes('anthropic') ? { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'x' }] }) } : { code: 401, text: '{"detail":{"status":"quota_exceeded","message":"out of credits"}}' };
  ok('server: an ElevenLabs 401 for credits says so', /out of credits/.test(A({ action: 'recap', id: 'r2', facts: {} }).voiceError || ''));
  b.net.handler = () => ({ code: 500, text: '{"error":{"message":"secret internal detail"}}' });
  ok('server: upstream error text is not passed on', !/secret/.test(A({ action: 'recap', id: 'r2', facts: {} }).error));
  b.cache.recaps = '80';
  ok('server: roasts are capped per hour', A({ action: 'recap', id: 'r2', facts: {} }).code === 'busy');
  // lockout: a stranger can't keep the admin out for good
  for (let i = 0; i < 12; i++) P({ key: 'birdies', admin: 'wrong' + i });
  delete b.cache.adminSlot;
  ok('server: after 10 wrong guesses the real password still works once the 30 s slot frees', A({}).role === 'admin');
}

async function phone() {
  const br = await chromium.launch(), ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
  const pg = await ctx.newPage(), errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(BASE); await pg.waitForSelector('#app');
  const E = (f, a) => pg.evaluate(f, a);
  // maths
  ok('index: 12.1 and 12.2 average to 12.2 (not 12.1)', await E(() => hIndex([12.1, 12.2, 20, 20, 20, 20])) === 11.2, String(await E(() => hIndex([12.1, 12.2, 20, 20, 20, 20]))));
  ok('index: 6.1/10.1/11.6/12.4 lowest 4 of 13 gives 10.1', await E(() => hIndex([6.1, 10.1, 11.6, 12.4, 30, 30, 30, 30, 30, 30, 30, 30, 30])) === 10.1);
  ok('course handicap: 8.7 at 113 / 68.8 / par 72 is 6 (5.5 rounds up)', await E(() => courseHcp(8.7, { holes: Array.from({ length: 18 }, (_, i) => ({ n: i + 1, par: 4 })), rating: { default: { cr: 68.8, slope: 113 } } }, '')) === 6);
  ok('plus handicaps: "+2" v "10" gives 0 and 12 strokes', await E(() => { const ps = [{ name: 'A', hcp: '+2' }, { name: 'B', hcp: '10' }]; autoStrokes(ps); return ps.map(p => p.strokes).join(); }) === '0,12');
  ok('nine-hole course with an 18-hole rating gives a sensible handicap', await E(() => courseHcp(10, { holes: Array.from({ length: 9 }, (_, i) => ({ n: i + 1, par: 4 })), rating: { default: { cr: 69, slope: 120 } } }, '')) === 8);
  ok('9 holes from indexes 19.7 v 9.1 gives 5 strokes (WHS), not 6', await E(() => {
    const id = 'manual/nine'; S.courses[id] = { id, name: 'Nine', manual: true, holes: Array.from({ length: 9 }, (_, i) => ({ n: i + 1, par: 4, hcp: i + 1, m: {} })), tees: [], rating: {} };
    S.roster = [{ key: 'a', name: 'A', official: '19.7' }, { key: 'b', name: 'B', official: '9.1' }];
    S.setup = { courseId: id, tee: '', span: '', players: [{ name: 'A', hcp: '', auto: true }, { name: 'B', hcp: '', auto: true }] };
    prefill(S.setup); const r = S.setup.players.map(p => p.strokes).join(); S.setup = null; return r;
  }) === '5,0');
  ok('a cleared strokes box goes back to automatic', await E(() => { const ps = [{ name: 'A', hcp: '5' }, { name: 'B', hcp: '10', strokes: '', sauto: false }]; autoStrokes(ps); return ps[1].strokes; }) === '5');
  ok('money typed with a comma: 0,50 is 50¢', await E(() => [amt('0,50'), amt('1,5'), amt('$1,000'), amt('2.50')].join()) === '0.5,1.5,1000,2.5');
  ok('settle-up takes the fewest payments', await E(() => [settleUp([9, -6, 8, -12, -5, 6]).length, settleUp([7, -2, -3.5, 6.5, -3.5, -4.5]).length].join()) === '4,4');
  ok('skins at 12.5¢ still net to zero', await E(() => { const r = { players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], holes: [{ n: 1, par: 4 }], s: [[3], [4], [4]], bx: [[[]], [[]], [[]]], skins: { on: true, net: false, carry: false, birdie: false, value: '0.125' } }; return Math.round(skinsCalc(r).money.reduce((a, b) => a + b, 0) * 100); }) === 0);
  ok('sheet rows: holes 10-18 + 19-27 keep every score', await E(() => { const r = { id: 'x', date: '2026-01-01', courseName: 'c', tee: '', players: [{ name: 'A', hcp: '' }], holes: Array.from({ length: 18 }, (_, i) => ({ n: i + 10, par: 4 })), s: [Array.from({ length: 18 }, (_, i) => 3 + (i % 3))], p: [[]], skins: {} }; const row = sheetRows(r)[0]; return row.slice(16, 34).filter(v => v !== '').length; }) === 18);
  // data safety
  ok('a course called __proto__ from the sheet pollutes nothing', await E(() => { mergeRemote({ rounds: [], players: [{ id: '__proto__', json: '{"key":"__proto__","name":"P"}' }], courses: [{ id: '__proto__', updated: 9e15, json: JSON.stringify({ id: '__proto__', name: 'POLLUTED', holes: [], tees: ['x'], rating: { default: { cr: 99, slope: 99 } }, updated: 9e15 }) }] }); return ({}).name === undefined && ({}).rating === undefined; }));
  ok('a player named __proto__ in a shared round does not break the screens', await E(() => {
    const r = normRound({ id: 'pp1', courseId: 'way/5', courseName: 'C', date: '2026-01-02', holes: [{ n: 1, par: 4 }], players: [{ name: '__proto__' }, { name: 'B' }], s: [[4], [5]], skins: { on: true, value: '1' } });
    S.rounds.push(r); try { views.season(); courseView('way/5'); roundsView(); return true; } catch (e) { return e.message; } finally { S.rounds = S.rounds.filter(x => x.id !== 'pp1'); }
  }) === true);
  ok('a strokes value of 1e9 is ignored, not drawn', await E(() => !hasStrokes({ strokes: '1e9' }) && !hasHcp({ hcp: '1e300' })));
  await pg.goto(BASE + '#card-%E0%A4%A'); await pg.waitForTimeout(200);
  ok('a broken % in the address goes home instead of hanging', /home|^$/.test(await E(() => location.hash.slice(1))) && !(await pg.textContent('#app')).includes('Loading…'));
  ok('versions only go up, even after a fast-clock phone', await E(() => { const r = { updated: Date.now() + 3600e3 }; const before = r.updated; stamp(r); return r.updated > before; }));
  ok('rename chain: a round with an old name follows to the newest name', await E(() => {
    S.roster = [{ key: 'bo', name: 'Bo', removed: true, into: 'robert' }, { key: 'robert', name: 'Robert', removed: true, into: 'rob' }, { key: 'rob', name: 'Rob' }];
    const r = normRound({ id: 'rn1', courseId: 'way/5', courseName: 'C', date: '2026-01-03', holes: [{ n: 1, par: 4 }], players: [{ name: 'Bo' }], s: [[4]] });
    S.rounds.push(r); rosterSync(); const n = r.players[0].name; S.rounds = S.rounds.filter(x => x.id !== 'rn1'); return n + '|' + S.roster.filter(p => !p.removed).map(p => p.key).join();
  }) === 'Rob|rob');
  ok('storage full: finishing keeps the round open', await E(async () => {
    S.round = { id: 'full1', courseId: 'way/5', courseName: 'C', date: '2026-01-04', holes: [{ n: 1, par: 4 }], players: [{ name: 'A' }], s: [[4]], p: [[null]], bx: [[[]]], fw: [[null]], cur: 0, skins: {}, side: {} };
    const orig = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'gs.rounds') throw new Error('QuotaExceededError'); return orig.call(this, k, v); };
    try { await finishRound(); } finally { Storage.prototype.setItem = orig; }
    const kept = !!S.round && S.round.id === 'full1' && !S.rounds.some(r => r.id === 'full1'); S.round = null; save('round'); return kept;
  }));
  // invite link to another script
  await E(() => { Object.assign(S.sync, { url: 'https://script.google.com/macros/s/GOODGOODGOOD/exec', key: 'birdies', admin: 'eagle123' }); save('sync'); });
  const link = await E(() => '#join-' + encodeURIComponent(b64e(JSON.stringify({ u: 'https://script.google.com/macros/s/EVILEVILEVIL/exec', k: 'birdies' }))));
  await pg.goto(BASE + link); await pg.waitForSelector('[data-a="dojoin"]');
  ok('an invite to a different script warns, names both, and asks to switch', /different script/.test(await pg.textContent('#app')) && /Switch/.test(await pg.textContent('[data-a="dojoin"]')));
  await E(() => { Object.assign(S.sync, { url: '', key: '', admin: '' }); save('sync'); });
  // dialogs and toast
  await pg.goto(BASE + '#home'); await pg.waitForSelector('#app');
  await E(() => { window.__a = ask('Test?'); });
  ok('dialog: the screen behind is inert and the dialog is named', await E(() => app.inert && !!document.querySelector('#modal [aria-labelledby="dlgt"]')));
  await pg.keyboard.press('Escape');
  ok('dialog: Escape cancels it', await E(async () => (await window.__a) === false && modal.hidden && !app.inert));
  await E(() => { window.__b = ask('Back?'); }); await E(() => { location.hash = 'history'; }); await pg.waitForTimeout(100);
  ok('dialog: the Back button (a hash change) closes it', await E(async () => (await window.__b) === false && modal.hidden));
  await E(() => toast('Hello'));
  ok('toast: taps go through it', await E(() => getComputedStyle(document.getElementById('toast')).pointerEvents === 'none'));
  // last hole Finish asks to save
  await E(() => { S.round = { id: 'fin1', courseId: 'way/5', courseName: 'C', date: today(), holes: [{ n: 1, par: 4 }, { n: 2, par: 4 }], players: [{ name: 'A', hcp: '' }], s: [[4, 4]], p: [[null, null]], bx: [[[], []]], fw: [[null, null]], cur: 1, skins: { on: false }, side: {}, updated: 1 }; save('round'); });
  await pg.goto(BASE + '#hole'); await pg.waitForSelector('.holev'); await pg.click('[data-a="next"]');
  await pg.waitForSelector('#modal:not([hidden])');
  ok('Finish on the last hole offers to save the round', /Finish and save/.test(await pg.textContent('#modal')));
  await pg.click('#modal [data-r="1"]'); await pg.waitForTimeout(300);
  ok('...and saves it', await E(() => !S.round && S.rounds.some(r => r.id === 'fin1')));
  // back button after starting a round does not land on a dead setup page
  ok('starting a round replaces setup in the history', (await pg.evaluate(() => { const s = (redirect + ''); return /replace/.test(s); })));
  // roasts and jokes
  ok('roast words: an 8, an 11, a 6; six men; 12 bucks', await E(() => [an(8), an(11), an(6), an(18), crew(6), crew(1), bucks(-12), bucks(0.5)].join('|')) === 'an 8|an 11|a 6|an 18|six men|one man|12 bucks|0.50 bucks');
  ok('six-player offline roasts name everyone', await E(() => {
    const names = ['Al', 'Bo', 'Cy', 'Di', 'Ed', 'Fu'], r = normRound({ id: 'six', courseId: 'way/5', courseName: 'C', date: '2026-02-01', holes: Array.from({ length: 18 }, (_, i) => ({ n: i + 1, par: 4 })), players: names.map(n => ({ name: n })), s: names.map((_, k) => Array(18).fill(4 + (k % 2))), skins: { on: true, value: '2' } });
    const t = localRoast(roundFacts(r), 'trailer'); S.rounds.push(r);
    const r2 = Object.assign(JSON.parse(JSON.stringify(r)), { id: 'six2', date: '2026-02-02' }); const pre = preFacts(r2); const tp = localPre(pre, 'shockjock'); S.rounds = S.rounds.filter(x => x.id !== 'six');
    return names.every(n => t.includes(n)) && names.every(n => tp.includes(n)) && !/four men/.test(t) && /six idiots/.test(tp);
  }));
  ok('"Me" is read out as the scorekeeper', await E(() => { const r = normRound({ id: 'me1', courseId: 'way/5', courseName: 'C', date: '2026-02-03', holes: [{ n: 1, par: 4 }], players: [{ name: 'Me' }, { name: 'Bo' }], s: [[4], [6]] }); const f = roundFacts(r); return f.players[0].name === 'the scorekeeper' && /The scorekeeper|the scorekeeper/.test(localRoast(f, 'commentator')); }));
  ok('round facts say who got strokes on each hole', await E(() => { const r = normRound({ id: 'st1', courseId: 'way/5', courseName: 'C', date: '2026-02-03', holes: [{ n: 1, par: 4, hcp: 1 }], players: [{ name: 'A', hcp: '0' }, { name: 'B', hcp: '18', strokes: '1' }], s: [[4], [5]] }); return roundFacts(r).hole_by_hole[0].scores[1].strokes_received === 1; }));
  ok('Listen twice fast plays once; Stop clears "Loading…"', await E(async () => {
    const played = []; const A0 = window.Audio; window.Audio = function () { const a = { pause() {}, play: async () => { played.push(1); } }; return a; };
    let rel; const slow = () => new Promise(r => { rel = r; });
    const rec = { audio: true, text: 'x' };
    const p1 = playClip('k1', rec, slow); stopRecap(); const p2 = playClip('k1', rec, () => Promise.resolve(new Blob(['x'])));
    await p2; rel(new Blob(['y'])); await p1; const one = played.length === 1;
    const p3 = playClip('k2', rec, slow); stopRecap(); const cleared = RC.loading == null; rel(new Blob(['z'])); await p3;
    window.Audio = A0; stopRecap(); return one && cleared && played.length === 1;
  }));
  // course lookup
  ok('map: holes drawn backwards are turned round; "400 m" stays metres', await E(() => {
    const g = (lat, lon) => ({ lat, lon }), green = { type: 'way', id: 99, tags: { golf: 'green' }, geometry: [g(40, -75), g(40.0001, -75), g(40.0001, -75.0001), g(40, -75.0001)] };
    const hole = { type: 'way', id: 1, tags: { golf: 'hole', ref: '1', par: '4', 'dist:blue': '400 m' }, geometry: [g(40, -75), g(40.0032, -75)] };
    const c = buildCourse({ id: 'way/1', lat: 40, lon: -75 }, [green, hole]); const h = c.holes[0];
    return h.green != null && h.geom[0][0] > h.geom[1][0] && h.m.blue === 400;
  }));
  ok('map: a timed-out Overpass answer is an error, not "no courses here"', await E(async () => { const f0 = window.fetch; window.fetch = async () => new Response(JSON.stringify({ remark: 'runtime error: Query timed out', elements: [] }), { status: 200 }); try { await nearby(40, -75); return false; } catch (e) { return /busy|aren't answering/.test(e.message); } finally { window.fetch = f0; } }));
  ok('map: a group scorecard is not cut down by a smaller map', await E(() => { const c = { id: 'way/7', name: 'G', holes: Array.from({ length: 18 }, (_, i) => ({ n: i + 1, par: 5, hcp: i + 1, m: {} })), tees: [], rating: {} }; const f = buildCourse({ id: 'way/7' }, Array.from({ length: 9 }, (_, i) => ({ type: 'way', id: i, tags: { golf: 'hole', ref: String(i + 1), par: '4' }, geometry: [{ lat: 40, lon: -75 + i * 0.001 }, { lat: 40.003, lon: -75 + i * 0.001 }] }))); const o = overlayCourse(f, c); const e = overlayCourse(buildCourse({ id: 'way/7' }, []), c); return o.holes.length === 18 && o.holes.every(h => h.par === 5) && e === c; }));
  ok('no page errors', !errs.length, errs.join(' | '));
  await br.close();
}
(async () => {
  try { server(); } catch (e) { ok('server tests ran', false, e.stack); }
  await phone();
  res.forEach(r => console.log(r[0], r[1], r[2] ? '· ' + r[2] : ''));
  console.log(res.every(r => r[0] === 'PASS') ? 'ALL PASSED (' + res.length + ')' : 'SOME FAILED');
})();

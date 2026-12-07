// The fake Sheet now behaves like real Google Sheets (text read as numbers, dates, formulas; 50,000-character cells;
// a script lock that can time out). Checks that everything Code.gs stores comes back exactly. Runs the real Code.gs.
const { makeBackend, cell } = require('./gas-mock.js');
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) process.exitCode = 1; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---------- the fake behaves like Sheets ---------- */
ok('mock: "007" -> 7, "1e5" -> 100000, "12.50" -> 12.5, "-3" -> -3, "$12.50" -> 12.5', cell('007') === 7 && cell('1e5') === 100000 && cell('12.50') === 12.5 && cell('-3') === -3 && cell('$12.50') === 12.5);
ok('mock: dates and booleans', cell('2026-12-01') instanceof Date && cell('12/1') instanceof Date && cell('TRUE') === true);
ok('mock: formulas give #ERROR!', cell('=SUM(A1') === '#ERROR!' && cell('+abc') === '#ERROR!' && cell('-Dave') === '#ERROR!');
ok('mock: 17 digits lose precision like Sheets', cell('12345678901234567') !== 12345678901234567 && String(cell('12345678901234567')) !== '12345678901234567');
ok('mock: apostrophe and plain-text format keep text', cell("'007") === '007' && cell('007', '@') === '007' && cell('=x', '@') === '=x' && cell(5, '@') === '5');
ok('mock: a cell over 50,000 characters throws', (() => { try { cell('x'.repeat(50001)); return false; } catch (e) { return /50000/.test(e.message); } })() && cell('x'.repeat(50000)).length === 50000);

/* ---------- everything Code.gs reads back comes back exactly ---------- */
const b = makeBackend('birdies', 'eagle123');
const P = o => b.post(JSON.stringify(o)), A = o => P(Object.assign({ key: 'birdies', admin: 'eagle123' }, o));
const RJ = (id, extra) => JSON.stringify(Object.assign({ id, date: '2026-12-01', holes: [{ n: 1, par: 4 }], players: [{ name: '007' }], s: [[4]] }, extra || {}));
// round ids a phone could make that Sheets would read as numbers or dates
const IDS = ['12345678', '1e5', '0012', '12345678901234567', '2026-12-01', '12/1', 'TRUE', 'mj3k2x1a'];
const ROW = ['2026-12-01', '=HYPERLINK("http://x")', '1e5', 18, '007', 80, -3, 12.4, 18, 72, 11.5, 2, 12.5, 30, '3 of 14', '12/1', 4, 5, 3, '+3', '-Al-', 'TRUE', "'quoted", '9:30', '50%', '$5'];
let j = A({ rounds: IDS.map((id, i) => ({ id, updated: 10 + i, json: RJ(id), rows: [ROW, ROW] })) });
ok('tricky round ids accepted', j.ok && j.rejected.length === 0, JSON.stringify(j).slice(0, 200));
ok('round ids and JSON read back exactly', IDS.every(id => { const r = j.rounds.find(x => x.id === id); return r && r.json === RJ(id); }), JSON.stringify(j.rounds.map(r => r.id)));
const scores = b.sheet('Scores'), idCol = scores.rows[0].indexOf('Round ID');
const sent = ROW.slice(); while (sent.length < idCol) sent.push('');
ok('Scores tab: every cell is what the phone sent (text stays text, numbers stay numbers)', scores.rows.slice(1).every(r => same(r.slice(0, idCol), sent)), JSON.stringify(scores.rows[1]));
ok('Scores tab: date stays "2026-12-01"', scores.rows.slice(1).every(r => r[0] === '2026-12-01'));
ok('Scores tab: round ids exact', same(scores.rows.slice(1).map(r => r[idCol]), IDS.flatMap(id => [id, id])));
// an edit replaces that round's rows rather than adding more
j = A({ rounds: IDS.map((id, i) => ({ id, updated: 100 + i, json: RJ(id, { v: 2 }), rows: [ROW] })) });
ok('edited rounds replace their Scores rows (no duplicates)', scores.rows.length - 1 === IDS.length, 'rows ' + (scores.rows.length - 1));
ok('edited round JSON exact', IDS.every(id => j.rounds.find(x => x.id === id).json === RJ(id, { v: 2 })));
j = A({ deletes: IDS.slice(0, 4) });
ok('deleting tricky ids removes their rows and lists them exactly', scores.rows.length - 1 === 4 && same(j.deleted, IDS.slice(0, 4)) && j.rounds.length === 4, JSON.stringify(j.deleted));
ok('a deleted id stays deleted', A({ rounds: [{ id: '1e5', updated: 999, json: RJ('1e5'), rows: [] }] }).rejected[0].why === 'deleted');
// courses and players
const CJ = id => JSON.stringify({ id, name: '-Back nine-', holes: [{ n: 1, par: 4 }] });
const CIDS = ['way/123', 'manual/0012', 'relation/1e5'];
j = A({ courses: CIDS.map(id => ({ id, updated: 5, json: CJ(id) })) });
ok('course ids and JSON exact', CIDS.every(id => (j.courses.find(c => c.id === id) || {}).json === CJ(id)));
const PJ = (k, v) => JSON.stringify({ key: k, name: k, official: '+2.1', bio: '=Retired. "-3" handicap. 12/1 birthday.', v });
const KEYS = ['007', '1e5', 'true', '2026-12-01', '-dave', '=cmd', "'al", '12/1'];
j = A({ players: KEYS.map(k => ({ key: k, updated: 5, json: PJ(k, 1) })) });
ok('player keys and JSON exact', KEYS.every(k => (j.players.find(p => p.id === k) || {}).json === PJ(k, 1)), JSON.stringify(j.players.map(p => p.id)));
j = A({ players: KEYS.map(k => ({ key: k, updated: 6, json: PJ(k, 2) })) });
ok('updating players replaces their rows', b.sheet('Players').rows.length - 1 === KEYS.length && KEYS.every(k => j.players.find(p => p.id === k).json === PJ(k, 2)));
// a hidden tab someone deleted is made again with plain-text columns
b.sheets.splice(b.sheets.indexOf(b.sheet('Players')), 1);
A({ players: [{ key: '007', updated: 7, json: PJ('007', 3) }] }); j = A({ players: [{ key: '007', updated: 8, json: PJ('007', 4) }] });
ok('re-made Players tab keeps "007" (one row, exact)', b.sheet('Players').rows.length === 2 && j.players.length === 1 && j.players[0].id === '007' && j.players[0].json === PJ('007', 4), JSON.stringify(b.sheet('Players').rows));
// passwords and passphrase that look like numbers or dates
ok('passphrase "0012" works after a change', A({ newKey: '0012' }).viewKey === '0012' && P({ key: '0012' }).ok && P({ key: '12' }).code === 'badkey');
ok('admin password "000000" works after a change', P({ key: '0012', admin: 'eagle123', newAdmin: '000000' }).ok && P({ admin: '000000' }).role === 'admin' && P({ admin: '0' }).code === 'badadmin');
const A2 = o => P(Object.assign({ key: '0012', admin: '000000' }, o));

/* ---------- roast text and audio ---------- */
b.props.ANTHROPIC_API_KEY = 'k'; b.props.ELEVENLABS_API_KEY = 'e';
let roast = '', audio = Buffer.alloc(0);
b.net.handler = url => url.includes('anthropic') ? { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: roast }] }) } : { code: 200, bytes: audio };
A2({ rounds: [{ id: 'aud1', updated: 1, json: RJ('aud1'), rows: [] }] });
for (const t of ['88', '-Dave, you absolute donkey.', '=Jesus wept', "'Quoted' he said", '2026-12-01', 'TRUE', '+3 again, Al']) {
  roast = t; audio = Buffer.from([0xfb, 0xef, 0xbe, ...Buffer.from('MP3 ' + t)]); // base64 starts with "+"
  j = A2({ action: 'recap', id: 'aud1', facts: {} });
  const back = P({ key: '0012', action: 'recapaudio', id: 'aud1' });
  ok('roast ' + JSON.stringify(t) + ': text and audio come back exactly', j.ok && back.ok && back.text === t && back.audio === audio.toString('base64') && back.narrator === 'commentator', JSON.stringify(back).slice(0, 120));
}
roast = 'Long roast. '.repeat(300); audio = Buffer.alloc(250000, 0xfb);
j = A2({ action: 'recap', id: 'aud1', facts: {} });
ok('a long roast with 330 KB of audio is stored in cell-sized pieces', j.ok && !j.voiceError && P({ key: '0012', action: 'recapaudio', id: 'aud1' }).audio === audio.toString('base64') && b.sheet('Recaps').rows[1].every(c => String(c).length <= 50000));

/* ---------- 50,000 characters per cell ---------- */
// The biggest round the app makes: 6 players, 36 holes, stats, bonus-skin tags, nassau, presses, closest-to-pin,
// a long round roast, a pre-round roast and a roast for every hole.
function bigRound(id, o = {}) {
  const NP = o.np || 6, NH = 36, words = (n, w) => w.repeat(Math.ceil(n / w.length)).slice(0, n);
  const players = Array.from({ length: NP }, (_, i) => ({ name: ('Bartholomew-Maximilian Featherstonehaugh' + i).slice(0, 40), hcp: '+12.4', strokes: '18', sauto: false }));
  const holes = Array.from({ length: NH }, (_, i) => ({ n: (i % 18) + 1, par: [3, 4, 5][i % 3], hcp: (i % 18) + 1, len: 512 }));
  const grid = f => players.map((_, pi) => holes.map((__, i) => f(pi, i)));
  const rec = n => ({ text: words(n, 'Holy shit, Bartholomew, ' ), narrator: 'commentator', ai: true, audio: true, at: 1765000000000 });
  return { id, courseId: 'relation/123456789012', courseName: words(120, 'Royal Golf '), date: '2026-12-01', tee: words(30, 'Championship '),
    holes, players, s: grid(() => 12), p: grid(() => 3), fw: grid(() => false), bx: grid((pi, i) => ['Sandy', 'Greenie', 'Chip-in'].slice(0, o.tags ?? 2)),
    cur: NH - 1, stats: true, updated: 1765000000000, rating: { cr: 72.3, slope: 131 },
    skins: { on: true, net: true, carry: true, birdie: true, value: '5', types: ['Sandy', 'Greenie', 'Chip-in', 'Other'] },
    side: { nassau: '10', ctp: '5', presses: Array.from({ length: 20 }, (_, k) => ({ seg: ['front', 'back', 'all'][k % 3], from: (k % 17) + 1 })), ctpWin: Object.fromEntries(holes.map((h, i) => [i, i % NP])) },
    recap: rec(o.recap ?? 4000), pre: rec(1000), hr: Object.fromEntries(holes.map((h, i) => [i, rec(o.hole ?? 400)])), hn: 'commentator' };
}
const big = JSON.stringify(bigRound('big1'));
j = A2({ rounds: [{ id: 'big1', updated: 1, json: big, rows: [] }] });
ok('biggest realistic round (' + big.length + ' chars) fits and comes back exactly', big.length < 49000 && j.ok && j.rejected.length === 0 && j.rounds.find(r => r.id === 'big1').json === big);
const huge = JSON.stringify(bigRound('huge1', { np: 8, tags: 3, hole: 2000, recap: 4000 }));
j = A2({ rounds: [{ id: 'huge1', updated: 1, json: huge, rows: [] }, { id: 'small1', updated: 1, json: RJ('small1'), rows: [ROW] }] });
ok('a round too big for a cell (' + huge.length + ' chars) is refused with a reason, the rest still saved', j.ok && same(j.rejected, [{ id: 'huge1', why: 'toobig' }]) && j.rounds.some(r => r.id === 'small1') && !j.rounds.some(r => r.id === 'huge1'), JSON.stringify(j).slice(0, 200));
const edge = RJ('edge1', { pad: 'x'.repeat(49000 - RJ('edge1', { pad: '' }).length) });
j = A2({ rounds: [{ id: 'edge1', updated: 1, json: edge, rows: [] }] });
ok('a round of exactly 49,000 characters is kept', edge.length === 49000 && j.rounds.find(r => r.id === 'edge1').json === edge);
const longName = ROW.slice(); longName[4] = 'N'.repeat(60000);
j = A2({ rounds: [{ id: 'long1', updated: 1, json: RJ('long1'), rows: [longName] }] });
ok('a 60,000-character name in a Scores row is cut short, not a failed sync', j.ok && j.rounds.some(r => r.id === 'long1') && scores.rows.find(r => r[idCol] === 'long1')[4].length === 1000, j.error);
j = A2({ courses: [{ id: 'way/9', updated: 1, json: JSON.stringify({ id: 'way/9', name: 'x'.repeat(60000) }) }], players: [{ key: 'big', updated: 1, json: JSON.stringify({ key: 'big', bio: 'x'.repeat(3000) }) }] });
ok('oversized course and player are skipped, the sync still works', j.ok && !j.courses.some(c => c.id === 'way/9') && !j.players.some(p => p.id === 'big'));
ok('no cell anywhere is over 50,000 characters', b.sheets.every(s => s.rows.every(r => r.every(c => String(c).length <= 50000))));

/* ---------- the script lock times out ---------- */
const readable = r => r && r.ok === false && typeof r.error === 'string' && r.error.length < 120 && !/Lock timeout|Exception|\n|\bat\b.*:\d+/.test(r.error);
b.net.handler = (url, o) => url.includes('anthropic') ? { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: /json_schema/.test(o.payload) ? '{"readable":true,"name":"Maple","units":"yards","tees":[],"holes":[],"note":""}' : 'Al, you hack.' }] }) } : { code: 200, bytes: 'MP3' };
const IMG = Buffer.from('jpeg').toString('base64');
b.lock.busy = true;
const busy = { sync: A2({ rounds: [{ id: 'lk1', updated: 1, json: RJ('lk1'), rows: [ROW] }] }), view: P({ key: '0012' }), recap: A2({ action: 'recap', id: 'lk1', facts: {}, voice: false }), scan: A2({ action: 'scancard', image: IMG }) };
for (const k in busy) ok('lock busy: ' + k + ' gives a readable error', readable(busy[k]) && busy[k].code === 'busy', JSON.stringify(busy[k]));
ok('lock busy: nothing was half-written', !b.sheet('Data').rows.some(r => r[0] === 'lk1') && !scores.rows.some(r => r[idCol] === 'lk1'));
b.lock.busy = false;
j = A2({ rounds: [{ id: 'lk1', updated: 1, json: RJ('lk1'), rows: [ROW] }] });
ok('next sync works', j.ok && j.rounds.some(r => r.id === 'lk1'));
ok('next view works', P({ key: '0012' }).ok);
ok('next recap works', A2({ action: 'recap', id: 'lk1', facts: {}, voice: false }).ok);
ok('next scan works', A2({ action: 'scancard', image: IMG }).ok);
// the lock is busy only when the audio is being saved: the roast still comes back
b.net.handler = url => { if (url.includes('anthropic')) return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Al, sixty bucks.' }] }) }; b.lock.busy = true; return { code: 200, bytes: 'MP3' }; };
j = A2({ action: 'recap', id: 'lk1', facts: {} }); b.lock.busy = false;
ok('lock busy while saving audio: roast and audio still returned, with a note', j.ok && j.text === 'Al, sixty bucks.' && j.audio && /saved/.test(j.voiceError), JSON.stringify(j).slice(0, 160));
ok('every lock taken was released', b.lock.leaks === 0 && b.lock.waits > 10, 'leaks ' + b.lock.leaks);

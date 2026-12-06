const { makeBackend } = require('./gas-mock.js');
const res = []; const ok = (n, c, x = '') => res.push([c ? 'PASS' : 'FAIL', n, x]);
const b = makeBackend('birdies', 'eagle123'); const P = o => b.post(JSON.stringify(o));
// takeover attempts from a viewer
for (const v of [null, false, 0, '', ['abcd'], { a: 1 }]) {
  const j = P({ key: 'birdies', newAdmin: v }); ok('viewer newAdmin=' + JSON.stringify(v) + ' refused', !j.ok && j.code === 'viewonly', j.error);
  const k = P({ key: 'birdies', newKey: v }); ok('viewer newKey=' + JSON.stringify(v) + ' refused', !k.ok && k.code === 'viewonly', k.error);
}
ok('admin password unchanged', P({ key: 'birdies', admin: 'eagle123' }).role === 'admin');
ok('admin non-string password refused', !P({ key: 'birdies', admin: 'eagle123', newAdmin: ['abcdef'] }).ok);
// strangers can't lock the group's admin out
for (let i = 0; i < 15; i++) P({ key: 'nope', admin: 'guess' + i });
ok('after 10 wrong guesses, checks are throttled', P({ key: 'nope', admin: 'eagle123' }).code === 'locked');
delete b.cache.adminSlot; // 30 seconds later
ok('the real admin still gets in once the 30 s slot frees up', P({ key: 'birdies', admin: 'eagle123' }).role === 'admin');
ok('and the slot is taken again for the next 30 s', P({ key: 'birdies', admin: 'guessX' }).code === 'locked');
delete b.cache.adminSlot; delete b.cache.adminFails; // 15 minutes later
// older round copies don't overwrite newer ones
const A = o => P(Object.assign({ key: 'birdies', admin: 'eagle123' }, o)), sc = () => b.sheets.find(s => s.name === 'Scores').rows.length - 1;
A({ rounds: [{ id: 'r1', updated: 10, json: JSON.stringify({ id: 'r1', date: '2026-12-01', holes: [{ n: 1, par: 4 }], players: [{ name: 'Al' }], s: [[4]], v: 'new' }), rows: [['a'], ['b'], ['c']] }] });
const j = A({ rounds: [{ id: 'r1', updated: 5, json: JSON.stringify({ id: 'r1', date: '2026-12-01', holes: [{ n: 1, par: 4 }], players: [{ name: 'Al' }], s: [[4]], v: 'old' }), rows: [['x']] }] });
ok('older round ignored', JSON.parse(j.rounds[0].json).v === 'new' && sc() === 3, JSON.parse(j.rounds[0].json).v + ' rows ' + sc());
A({ rounds: [{ id: 'r1', updated: 11, json: JSON.stringify({ id: 'r1', date: '2026-12-01', holes: [{ n: 1, par: 4 }], players: [{ name: 'Al' }], s: [[4]], v: 'newer' }), rows: [['a'], ['b']] }] });
ok('newer round replaces', JSON.parse(A({}).rounds[0].json).v === 'newer' && sc() === 2);
// pre-round roast
b.props.ANTHROPIC_API_KEY = 'k';
b.net.handler = (url, o) => { const body = JSON.parse(o.payload); b.last = body; return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Pre roast.' }] }) }; };
const r = A({ action: 'recap', kind: 'pre', id: 'r9', narrator: 'preacher', voice: false, facts: { players: ['Dave'] } });
ok('pre-round roast written', r.ok && r.kind === 'pre' && r.text === 'Pre roast.', JSON.stringify(r).slice(0, 80));
ok('pre prompt uses history rules', /before the round starts/.test(b.last.system) && /history together/.test(b.last.messages[0].content));
ok('pre roast not stored', !b.sheets.find(s => s.name === 'Recaps'));
ok('viewer cannot make a pre roast', P({ key: 'birdies', action: 'recap', kind: 'pre', id: 'r9' }).code === 'viewonly');
res.forEach(x => console.log(x.join(' '))); console.log(res.filter(x => x[0] === 'FAIL').length ? 'SOME FAILED' : 'ALL PASSED');

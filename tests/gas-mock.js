// Minimal fake of the Apps Script services Code.gs uses, so the real script can run in Node.
const fs = require('fs'), vm = require('vm');
// Sheets stores a leading apostrophe as "this is text", not as part of the value; anything else starting with = is a formula
const lit = v => typeof v === 'string' && v[0] === "'" ? v.slice(1) : typeof v === 'string' && v[0] === '=' ? '#FORMULA:' + v : v;
function makeSheet(name) {
  const sh = { name, rows: [], hidden: false, frozen: 0,
    getName: () => sh.name, setName: n => { sh.name = n; },
    getLastRow: () => sh.rows.length,
    getLastColumn: () => Math.max(0, ...sh.rows.map(r => r.length)),
    appendRow: r => { sh.rows.push(r.map(lit)); },
    deleteRow: i => { sh.rows.splice(i - 1, 1); },
    getDataRange: () => ({ getValues: () => sh.rows.map(r => r.slice()) }),
    getRange: (r, c, nr, nc) => typeof r === 'string' ? { setNumberFormat: f => { sh.fmt = f; } } : ({
      setValues: v => { if (v.length !== nr || v.some(x => x.length !== nc)) throw new Error('setValues size mismatch'); for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { sh.rows[r - 1 + i] = sh.rows[r - 1 + i] || []; sh.rows[r - 1 + i][c - 1 + j] = lit(v[i][j]); } },
      getValues: () => { const o = []; for (let i = 0; i < nr; i++) { o.push([]); for (let j = 0; j < nc; j++) { const v = sh.rows[r - 1 + i][c - 1 + j]; o[i].push(v === undefined ? '' : v); } } return o; },
      setFontWeight: () => {} }),
    setFrozenRows: n => { sh.frozen = n; }, hideSheet: () => { sh.hidden = true; } };
  return sh;
}
function makeBackend(key, adminPw = 'eagle123') {
  const sheets = [makeSheet('Sheet1')];
  const ss = { getSheetByName: n => sheets.find(s => s.name === n) || null, getSheets: () => sheets,
    insertSheet: n => { const s = makeSheet(n); sheets.push(s); return s; }, getUrl: () => 'https://docs.google.com/spreadsheets/d/FAKE/edit' };
  const ctx = { SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ s, setMimeType() { return this; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; } }) },
    UrlFetchApp: { fetch: (url, o = {}) => { const r = net.handler(url, o); net.calls.push({ url, o, code: r.code }); return { getResponseCode: () => r.code, getContentText: () => r.text || '', getContent: () => [...(Buffer.isBuffer(r.bytes) ? r.bytes : Buffer.from(r.bytes || ''))] }; } },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      base64Encode: bytes => Buffer.from(bytes.map(b => b & 255)).toString('base64'),
      computeDigest: (alg, str) => [...require('crypto').createHash('sha256').update(str, 'utf8').digest()].map(b => b > 127 ? b - 256 : b) } };
  const props = {}, cache = {}, net = { calls: [], handler: () => ({ code: 500, text: 'no handler' }) };
  const src = fs.readFileSync(require('path').join(__dirname, '..', 'google-sheet', 'Code.gs'), 'utf8').replace("'change-this-passphrase';", JSON.stringify(key) + ';').replace("'change-this-admin-password';", JSON.stringify(adminPw) + ';');
  vm.createContext(ctx); vm.runInContext(src, ctx);
  return { sheets, props, cache, net, post: body => JSON.parse(ctx.doPost({ postData: { contents: body } }).s), get: params => JSON.parse(ctx.doGet({ parameter: params }).s) };
}
module.exports = { makeBackend };
if (require.main === module) {
  const b = makeBackend('birdies');
  const P = o => b.post(JSON.stringify(o));
  console.log('wrong key  ->', P({ key: 'x' }).error);
  console.log('viewer write ->', P({ key: 'birdies', rounds: [{ id: 'x', updated: 1, json: '{}' }] }).code);
  console.log('viewer read  ->', P({ key: 'birdies' }).role);
  console.log('bad admin    ->', P({ key: 'birdies', admin: 'nope' }).code);
  const A = o => P(Object.assign({ admin: 'eagle123' }, o));
  let j = A({ key: 'birdies', action: 'sync', rounds: [{ id: 'r1', updated: 5, json: JSON.stringify({ id: 'r1', date: '2026-12-01', holes: [{ n: 1, par: 4 }], players: [{ name: 'Al' }], s: [[4]] }), rows: [['2026-12-01', 'Maple', 'White', 18, 'Me', 80, 8]] }] });
  console.log('put r1     ->', j.ok, j.rounds.length, 'scores rows', b.sheets.find(s => s.name === 'Scores').rows.length - 1);
  j = A({ key: 'birdies', rounds: [{ id: 'r1', updated: 6, json: JSON.stringify({ id: 'r1', date: '2026-12-01', holes: [{ n: 1, par: 4 }], players: [{ name: 'Al' }], s: [[4]], v: 2 }), rows: [['a'], ['b']] }] });
  console.log('update r1  ->', j.rounds.length, j.rounds[0].json, 'scores rows', b.sheets.find(s => s.name === 'Scores').rows.length - 1);
  j = A({ key: 'birdies', players: [{ key: 'dave', updated: 10, json: '{"key":"dave","official":"8"}' }] });
  j = A({ key: 'birdies', players: [{ key: 'dave', updated: 3, json: '{"key":"dave","official":"old"}' }] });
  console.log('older player ignored ->', j.players[0].json);
  j = A({ key: 'birdies', deletes: ['r1'] });
  console.log('delete     ->', j.rounds.length, 'scores rows', b.sheets.find(s => s.name === 'Scores').rows.length - 1);
  console.log('admin role ->', A({}).role, A({}).viewKey);
  console.log('change pw  ->', A({ newAdmin: 'albatross' }).ok, '| old pw', A({}).code, '| new pw', P({ admin: 'albatross' }).role);
  console.log('short pw   ->', P({ admin: 'albatross', newAdmin: 'ab' }).error);
  console.log('change key ->', P({ admin: 'albatross', newKey: 'pars4all' }).viewKey, '| old key', P({ key: 'birdies' }).code, '| new key', P({ key: 'pars4all' }).role);
  for (let i = 0; i < 12; i++) P({ admin: 'guess' + i });
  console.log('lockout    ->', P({ admin: 'albatross' }).code, '| viewers still fine', P({ key: 'pars4all' }).ok);
  console.log('GET        ->', b.get({ key: 'pars4all' }).ok, '| tabs:', b.sheets.map(s => s.name + (s.hidden ? '(hidden)' : '')).join(', '));
  const raw = vm => vm; console.log('unset key  ->', (() => { const m = require('vm'); const c = { SpreadsheetApp: {}, LockService: {}, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) }, Utilities: {}, ContentService: { MimeType: {}, createTextOutput: s => ({ s, setMimeType() { return this; } }) } }; m.createContext(c); m.runInContext(fs.readFileSync(require('path').join(__dirname, '..', 'google-sheet', 'Code.gs'), 'utf8'), c); return JSON.parse(c.doPost({ postData: { contents: '{"key":"change-this-passphrase"}' } }).s).error; })());
}

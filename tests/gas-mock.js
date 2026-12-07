// Minimal fake of the Apps Script services Code.gs uses, so the real script can run in Node.
const fs = require('fs'), vm = require('vm');
// Cells behave like real Google Sheets: what setValue(s)/appendRow writes is read the way a person typing it would be,
// unless the cell or its column has plain-text format ('@', from setNumberFormat):
//   'text -> text (the apostrophe is dropped)          =..., +abc, -abc -> a formula Sheets can't use: #ERROR!
//   "007", "1e5", "12.50", "-3", "$12.50", "50%", "1,234" -> numbers (15 significant digits, like Sheets)
//   "2026-12-01", "12/1", "12/1/2026", "9:30" -> Date objects       "true", "FALSE" -> booleans
// A cell holds at most 50,000 characters: a longer write throws, as Sheets does.
const CELL_MAX = 50000;
const NUM = /^[+-]?\$?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?([eE][+-]?\d+)?%?$/;
function cell(v, fmt) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date || Object.prototype.toString.call(v) === '[object Date]') return new Date(v.getTime());
  if (typeof v === 'number') return !isFinite(v) ? '#NUM!' : fmt === '@' ? String(v) : v;
  if (typeof v === 'boolean') return fmt === '@' ? String(v).toUpperCase() : v;
  if (typeof v !== 'string') throw new Error('Cannot convert ' + Object.prototype.toString.call(v) + ' to a cell value.');
  if (v.length > CELL_MAX) throw new Error('Your input contains more than the maximum of 50000 characters in a single cell.');
  if (fmt === '@') return v; // plain text: kept exactly (so an apostrophe in front would stay too)
  if (v[0] === "'") return v.slice(1);
  const t = v.trim();
  if (/\d/.test(t) && NUM.test(t)) {
    let n = Number(t.replace(/[$,%]/g, '')); if (t.endsWith('%')) n /= 100;
    if (isFinite(n)) return Number(n.toPrecision(15));
  }
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === 'true';
  let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t)) && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) return new Date(+m[1], m[2] - 1, +m[3]);
  if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(t)) && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) return new Date(m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 2026, m[1] - 1, +m[2]);
  if ((m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t)) && +m[1] < 24 && +m[2] < 60) return new Date(1899, 11, 30, +m[1], +m[2], +(m[3] || 0));
  if (/^[=+-]./.test(t)) return '#ERROR!';
  return v;
}
const colNum = s => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
function makeSheet(name) {
  // rows: stored values; fmts: number formats set on cells; colFmt: formats set on whole columns ('A:C')
  const sh = { name, rows: [], fmts: [], colFmt: {}, hidden: false, frozen: 0 };
  const fmtAt = (r, c) => (sh.fmts[r - 1] && sh.fmts[r - 1][c - 1]) || sh.colFmt[c] || '';
  const put = (r, c, v) => { const x = cell(v, fmtAt(r, c)); while (sh.rows.length < r) sh.rows.push([]); sh.rows[r - 1][c - 1] = x; };
  const get = (r, c) => { const v = (sh.rows[r - 1] || [])[c - 1]; return v === undefined ? '' : v instanceof Date ? new Date(v.getTime()) : v; };
  const width = () => Math.max(0, ...sh.rows.map(r => r.length));
  const range = (r, c, nr, nc) => {
    if (!(r >= 1 && c >= 1)) throw new Error('Range not found');
    if (!(nr >= 1)) throw new Error('The number of rows in the range must be at least 1.');
    if (!(nc >= 1)) throw new Error('The number of columns in the range must be at least 1.');
    return {
      setValues: v => {
        if (!Array.isArray(v) || v.length !== nr || v.some(x => !Array.isArray(x) || x.length !== nc)) throw new Error('The number of rows or columns in the data does not match the range.');
        v.forEach((row, i) => row.forEach((x, j) => cell(x, fmtAt(r + i, c + j)))); // a bad cell stops the whole write
        v.forEach((row, i) => row.forEach((x, j) => put(r + i, c + j, x)));
      },
      setValue: x => put(r, c, x),
      getValues: () => { const o = []; for (let i = 0; i < nr; i++) { o.push([]); for (let j = 0; j < nc; j++) o[i].push(get(r + i, c + j)); } return o; },
      getValue: () => get(r, c),
      setNumberFormat: f => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) (sh.fmts[r - 1 + i] = sh.fmts[r - 1 + i] || [])[c - 1 + j] = f; },
      getNumberFormat: () => fmtAt(r, c) || 'General',
      setFontWeight: () => {} };
  };
  Object.assign(sh, {
    getName: () => sh.name, setName: n => { sh.name = n; },
    getLastRow: () => { let n = sh.rows.length; while (n && !sh.rows[n - 1].some(v => v !== '' && v !== undefined)) n--; return n; },
    getLastColumn: () => width(),
    appendRow: r => { const at = sh.getLastRow() + 1; r.forEach((x, j) => cell(x, fmtAt(at, j + 1))); r.forEach((x, j) => put(at, j + 1, x)); },
    deleteRow: i => { if (!(i >= 1 && i <= sh.getLastRow())) throw new Error('Those rows are out of bounds.'); sh.rows.splice(i - 1, 1); sh.fmts.splice(i - 1, 1); },
    getDataRange: () => ({ getValues: () => { const n = sh.getLastRow(); return n ? range(1, 1, n, Math.max(1, width())).getValues() : [['']]; } }),
    getRange: (r, c, nr = 1, nc = 1) => {
      if (typeof r !== 'string') return range(r, c, nr, nc);
      const m = /^([A-Z]+):([A-Z]+)$/i.exec(r); if (!m) throw new Error('mock: only whole-column ranges like "A:C" are supported');
      return { setNumberFormat: f => { for (let k = colNum(m[1]); k <= colNum(m[2]); k++) sh.colFmt[k] = f; } };
    },
    setFrozenRows: n => { sh.frozen = n; }, hideSheet: () => { sh.hidden = true; } });
  return sh;
}
function makeBackend(key, adminPw = 'eagle123') {
  const sheets = [makeSheet('Sheet1')];
  const ss = { getSheetByName: n => sheets.find(s => s.name === n) || null, getSheets: () => sheets,
    insertSheet: n => { const s = makeSheet(n); sheets.push(s); return s; }, getUrl: () => 'https://docs.google.com/spreadsheets/d/FAKE/edit' };
  const ctx = { SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    // set lock.busy = true to make waitLock time out, as it does when another request holds the lock too long
    LockService: { getScriptLock: () => ({ waitLock() { if (lock.busy) throw new Error('Lock timeout: another process was holding the lock for too long.'); lock.held = true; lock.waits++; },
      tryLock() { if (lock.busy) return false; lock.held = true; return true; }, hasLock: () => lock.held, releaseLock() { lock.held = false; } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ s, setMimeType() { return this; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; } }) },
    UrlFetchApp: { fetch: (url, o = {}) => { const r = net.handler(url, o); net.calls.push({ url, o, code: r.code }); return { getResponseCode: () => r.code, getContentText: () => r.text || '', getContent: () => [...(Buffer.isBuffer(r.bytes) ? r.bytes : Buffer.from(r.bytes || ''))] }; } },
    // Gmail: set mail.denied to act like a script nobody has allowed to send email yet, mail.quota for the daily limit
    MailApp: { getRemainingDailyQuota: () => { if (mail.denied) throw new Error('You do not have permission to call MailApp.getRemainingDailyQuota. Required permissions: https://www.googleapis.com/auth/script.send_mail'); return mail.quota; },
      sendEmail: o => { if (mail.denied) throw new Error('You do not have permission to call MailApp.sendEmail'); if (mail.fail) throw new Error(mail.fail); mail.sent.push(o); mail.quota -= String(o.to).split(',').length; } },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      base64Encode: bytes => Buffer.from(bytes.map(b => b & 255)).toString('base64'),
      computeDigest: (alg, str) => [...require('crypto').createHash('sha256').update(str, 'utf8').digest()].map(b => b > 127 ? b - 256 : b) } };
  const mail = { sent: [], quota: 100, denied: false, fail: '' }, props = {}, cache = {}, lock = { busy: false, held: false, waits: 0, leaks: 0 }, net = { calls: [], handler: () => ({ code: 500, text: 'no handler' }) };
  const src = fs.readFileSync(require('path').join(__dirname, '..', 'google-sheet', 'Code.gs'), 'utf8').replace("'change-this-passphrase';", JSON.stringify(key) + ';').replace("'change-this-admin-password';", JSON.stringify(adminPw) + ';');
  vm.createContext(ctx); vm.runInContext(src, ctx);
  // Apps Script frees a lock when the request ends; a lock still held then is a bug in Code.gs, counted in lock.leaks
  const run = f => { const out = f(); if (lock.held) { lock.leaks++; lock.held = false; } return JSON.parse(out.s); };
  return { sheets, props, cache, net, lock, mail, sheet: n => sheets.find(s => s.name === n) || null,
    post: body => run(() => ctx.doPost({ postData: { contents: body } })), get: params => run(() => ctx.doGet({ parameter: params })) };
}
module.exports = { makeBackend, cell, CELL_MAX };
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

// The December additions: Par 3 and Birdie skins (and the admin's shared list of extra skins), player emails and
// "Email the round", and the weather at the course (hole screen, roasts, email). Phones talk to the real Code.gs
// (tests/gas-mock.js, with a stand-in for Gmail); the weather service answers from tests/fixtures.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 400))); if (!c) fails++; };
const FX = n => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8'));
const WX_OK = FX('openmeteo-current-dc.json'), WX_LIMIT = FX('openmeteo-limit.json');
const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 5, 3, 4, 4, 3, 5, 4, 4];
const round = (names, extra = {}) => {
  const n = 18, players = names.map(name => ({ name, hcp: '' }));
  return Object.assign({ id: 'xr1', courseId: 'manual/x1', courseName: 'East Potomac <Blue>', date: '2026-12-07', tee: '', cur: 0, stats: false, updated: 1,
    holes: PARS.map((par, i) => ({ n: i + 1, par, hcp: i + 1, len: 0 })), players,
    s: players.map(() => Array(n).fill(null)), p: players.map(() => Array(n).fill(null)), fw: players.map(() => Array(n).fill(null)), bx: players.map(() => Array.from({ length: n }, () => [])),
    skins: { on: true, net: true, carry: true, birdie: true, value: '2', types: ['Sandy', 'Par 3', 'Chip-in', 'Birdie', 'Other'] }, side: { nassau: '', ctp: '', presses: [], ctpWin: {} } }, extra);
};
// a finished round: Matt shoots 72 with two birdies, Doug 80, Jerry 85
const finished = () => {
  const r = round(['Matt', 'Doug', 'Jerry']);
  r.s[0] = PARS.map((p, i) => i === 2 || i === 5 ? p - 1 : i === 7 || i === 9 ? p + 1 : p);
  r.s[1] = PARS.map((p, i) => p + (i % 2 ? 1 : 0) - (i === 0 ? 1 : 0));
  r.s[2] = PARS.map((p, i) => p + (i % 3 ? 1 : 0));
  r.bx[1][4] = ['Sandy']; r.recap = { text: '[laughs] Matt won everything and Doug paid for it.', narrator: 'shockjock', ai: true, audio: false, at: 1 };
  r.wx = { at: Date.now(), t: 48, feels: 38, wind: 20, gust: 31, dir: 312, code: 3, rain: 0 };
  return r;
};

(async () => {
  const br = await chromium.launch();
  const mk = async (o = {}) => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', geolocation: { latitude: 38.872, longitude: -77.028 }, permissions: ['geolocation'] });
    await ctx.route('**/fonts.**', r => r.abort());
    const wx = { calls: [] };
    await ctx.route('https://api.open-meteo.com/**', r => { wx.calls.push(r.request().url()); const f = (o.wx || (() => WX_OK))(); return f === 'abort' ? r.abort() : r.fulfill({ status: f.status, contentType: f.contentType, headers: { 'access-control-allow-origin': '*' }, body: f.body }); });
    const backend = o.backend || makeBackend('birdies', 'eagle123'), seen = [];
    await ctx.route('https://script.google.com/**', async r => {
      const req = JSON.parse(r.request().postData()); seen.push(req);
      const res = o.old && req.action === 'email' ? { ok: true, rounds: [], courses: [], players: [], deleted: [] } : backend.post(r.request().postData());
      await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) });
    });
    if (o.sync !== false) await ctx.addInitScript(([u, admin]) => { if (!localStorage.getItem('gs.sync')) localStorage.setItem('gs.sync', JSON.stringify({ url: u, key: 'birdies', admin, last: 1, role: admin ? 'admin' : 'viewer' })); }, [SCRIPT, 'role' in o ? o.role : 'eagle123']);
    if (o.prefs) await ctx.addInitScript(p => { if (!localStorage.getItem('gs.skinprefs')) localStorage.setItem('gs.skinprefs', JSON.stringify(p)); }, o.prefs);
    if (o.round) await ctx.addInitScript(r => { if (!localStorage.getItem('gs.round')) localStorage.setItem('gs.round', JSON.stringify(r)); }, o.round);
    if (o.rounds) await ctx.addInitScript(r => { if (!localStorage.getItem('gs.rounds')) localStorage.setItem('gs.rounds', JSON.stringify(r)); }, o.rounds);
    if (o.roster) await ctx.addInitScript(r => { if (!localStorage.getItem('gs.roster')) localStorage.setItem('gs.roster', JSON.stringify(r)); }, o.roster);
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(BASE + (o.hash || '')); await pg.waitForSelector('#app > *');
    return { pg, ctx, errs, seen, backend, wx };
  };
  const yes = async pg => { await pg.waitForSelector('#modal:not([hidden]) .btn.pri', { timeout: 15000 }); const t = await pg.$eval('#modal:not([hidden])', e => e.innerText); await pg.click('#modal:not([hidden]) .btn.pri'); return t; };
  const toastHas = (pg, re) => pg.waitForFunction(s => new RegExp(s, 'i').test((document.getElementById('toast') || {}).textContent || ''), re, { timeout: 15000 }).then(() => true, () => false);

  /* ---------------- skins: Par 3 and Birdie ---------------- */
  { const t = await mk({ sync: false });
    ok('a new phone offers Sandy, Par 3, Chip-in, Birdie, Other', await t.pg.evaluate(() => S.skinPrefs.types) === 'Sandy, Par 3, Chip-in, Birdie, Other', await t.pg.evaluate(() => S.skinPrefs.types));
    await t.ctx.close(); }
  { const t = await mk({ sync: false, prefs: { on: true, net: true, carry: true, birdie: true, types: 'Sandy, Greenie, Chip-in, Other', value: '1', v2: true } });
    const ty = await t.pg.evaluate(() => S.skinPrefs.types);
    ok('a saved list: Greenie becomes Par 3 and Birdie joins before Other', ty === 'Sandy, Par 3, Chip-in, Birdie, Other', ty);
    // the switch happens once: a list the admin changes afterwards is left alone
    await t.pg.evaluate(() => { S.skinPrefs.types = 'Greenie, Sandy'; save('skinPrefs'); });
    await t.pg.reload(); await t.pg.waitForSelector('#app > *');
    ok('the switch happens only once', await t.pg.evaluate(() => S.skinPrefs.types) === 'Greenie, Sandy', await t.pg.evaluate(() => S.skinPrefs.types));
    await t.ctx.close(); }
  { const t = await mk({ sync: false, prefs: { types: 'Greenies, Barkie, Bonus', v2: true } });
    ok('a custom list keeps its own names (Greenies → Par 3, Birdie before Bonus)', await t.pg.evaluate(() => S.skinPrefs.types) === 'Par 3, Barkie, Birdie, Bonus', await t.pg.evaluate(() => S.skinPrefs.types));
    await t.ctx.close(); }

  // voice: "par 3 skin" is the extra; "par" alone is still a score
  { const t = await mk({ sync: false, round: round(['Matt', 'Doug', 'Jerry']), hash: '#hole' });
    const said = await t.pg.evaluate(() => {
      const go = (text, bird, hole = 2) => { const r = JSON.parse(JSON.stringify(S.round)); r.skins.birdie = bird; const res = parseSay(text, r, hole); applySay(r, hole, res); return { s: r.s.map(x => x[hole]), bx: r.bx.map(x => x[hole]), notes: res.notes }; };
      return {
        p3: go('Matt par 3 skin, Doug par', true), p3w: go('Matt par three skin Jerry 4', true), two: go('Doug two par 3 skins', true),
        bOff: go('Matt birdie skin and a sandy', false), bOn: go('Matt birdie skin', true), bScore: go('Matt birdie, Doug par, Jerry bogey', false),
      };
    });
    ok('"Matt par 3 skin, Doug par": Matt gets the Par 3 skin, Doug a par', JSON.stringify(said.p3.bx[0]) === '["Par 3"]' && said.p3.s[0] == null && said.p3.s[1] === 3 && !said.p3.bx[1].length, JSON.stringify(said.p3));
    ok('"par three skin" (number as a word) works too', JSON.stringify(said.p3w.bx[0]) === '["Par 3"]' && said.p3w.s[2] === 4, JSON.stringify(said.p3w));
    ok('"two par 3 skins" gives two', JSON.stringify(said.two.bx[1]) === '["Par 3","Par 3"]', JSON.stringify(said.two));
    ok('birdie bonus off: "birdie skin" adds the Birdie extra', JSON.stringify(said.bOff.bx[0].slice().sort()) === '["Birdie","Sandy"]', JSON.stringify(said.bOff));
    ok('birdie bonus on: "birdie skin" is just the score, no extra skin paid twice', said.bOn.s[0] === 2 && !said.bOn.bx[0].length, JSON.stringify(said.bOn));
    ok('"birdie" and "par" alone stay scores', JSON.stringify(said.bScore.s) === '[2,3,4]' && said.bScore.bx.every(b => !b.length), JSON.stringify(said.bScore));
    // tapping + extra skin → Birdie while the bonus is on explains instead of paying twice
    await t.pg.click('[data-a="addsk"][data-p="0"]');
    await t.pg.waitForSelector('#modal:not([hidden])'); await t.pg.click('#modal:not([hidden]) button:text-is("Birdie")');
    ok('tapping Birdie with the bonus on explains it is automatic', await toastHas(t.pg, 'automatically'));
    ok('…and adds nothing', await t.pg.evaluate(() => S.round.bx[0][0].length === 0));
    await t.pg.click('[data-a="addsk"][data-p="0"]'); await t.pg.waitForSelector('#modal:not([hidden])'); await t.pg.click('#modal:not([hidden]) button:text-is("Par 3")');
    ok('tapping Par 3 adds it', await t.pg.evaluate(() => JSON.stringify(S.round.bx[0][0])) === '["Par 3"]');
    await t.pg.evaluate(() => { S.round.skins.birdie = false; save('round'); views.hole(); });
    await t.pg.click('[data-a="addsk"][data-p="1"]'); await t.pg.waitForSelector('#modal:not([hidden])'); await t.pg.click('#modal:not([hidden]) button:text-is("Birdie")');
    ok('with the bonus off, Birdie is an ordinary extra skin', await t.pg.evaluate(() => JSON.stringify(S.round.bx[1][0])) === '["Birdie"]');
    ok('no page errors (skins)', !t.errs.length, t.errs.join(' | '));
    await t.ctx.close(); }

  // the admin's list, shared with every phone through the sheet
  { const backend = makeBackend('birdies', 'eagle123');
    const a = await mk({ backend, round: round(['Matt', 'Doug']), hash: '#sync' });
    await a.pg.click('summary:has-text("Extra skins on each hole")');
    ok('the admin sees the list editor', await a.pg.$eval('#skl', e => e.value) === 'Sandy, Par 3, Chip-in, Birdie, Other', await a.pg.$eval('#skl', e => e.value));
    await a.pg.fill('#skl', 'Sandy, Par 3, Barkie, <b>Polie</b>, sandy, Birdie, Other, A, B, C');
    await a.pg.click('#skinf button.pri');
    ok('saved: tells the admin every phone gets it', await toastHas(a.pg, 'Every phone'));
    const mine = await a.pg.evaluate(() => ({ prefs: S.skinPrefs.types, round: S.round.skins.types }));
    ok('cleaned up: no markup, no repeats, at most 8', mine.prefs === 'Sandy, Par 3, Barkie, bPolie/b, Birdie, Other, A, B', mine.prefs);
    ok('the round in progress picks it up straight away', JSON.stringify(mine.round) === JSON.stringify(mine.prefs.split(', ')), JSON.stringify(mine.round));
    await a.pg.waitForFunction(() => S.settings.group && S.settings.group.pushed === S.settings.group.updated, null, { timeout: 15000 }).catch(() => { });
    const g = JSON.parse(backend.props.group || '{}');
    ok('the sheet keeps the list', g.skinTypes === mine.prefs, JSON.stringify(g));
    // a view-only phone, and a scorer that tries to change it
    const v = await mk({ backend, role: '', hash: '#sync' });
    await v.pg.click('[data-a="syncnow"]'); await v.pg.waitForFunction(t => S.skinPrefs.types === t, mine.prefs, { timeout: 15000 }).catch(() => { });
    ok('a view-only phone gets the admin\'s list', await v.pg.evaluate(() => S.skinPrefs.types) === mine.prefs, await v.pg.evaluate(() => S.skinPrefs.types));
    ok('view-only phones see no editor', !(await v.pg.$('#skinf')));
    backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', newScorer: 'scorer99' }));
    const sc = backend.post(JSON.stringify({ key: 'birdies', admin: 'scorer99', action: 'sync', group: { skinTypes: 'Hacked', updated: Date.now() + 1e6 } }));
    ok('the sheet ignores a list sent by the scorer', sc.ok && JSON.parse(backend.props.group).skinTypes === mine.prefs, JSON.stringify(sc).slice(0, 200));
    const old = backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', action: 'sync', group: { skinTypes: 'Older', updated: 5 } }));
    ok('an older list never replaces a newer one', JSON.parse(backend.props.group).skinTypes === mine.prefs && old.group.skinTypes === mine.prefs);
    ok('no page errors (shared list)', !a.errs.length && !v.errs.length, a.errs.concat(v.errs).join(' | '));
    await a.ctx.close(); await v.ctx.close(); }
  // no Sheet: the same editor sits in Settings and works on this phone alone
  { const t = await mk({ sync: false });
    await t.pg.click('summary:has-text("Extra skins on each hole")'); await t.pg.fill('#skl', 'Sandy, Par 3'); await t.pg.click('#skinf button.pri');
    ok('without a Sheet: the list is in Settings and saves on the phone', await t.pg.evaluate(() => S.skinPrefs.types) === 'Sandy, Par 3');
    await t.pg.click('summary:has-text("Extra skins on each hole")'); await t.pg.click('[data-a="skindef"]'); await yes(t.pg);
    ok('"Back to the standard list" restores it', await t.pg.evaluate(() => S.skinPrefs.types) === 'Sandy, Par 3, Chip-in, Birdie, Other');
    await t.ctx.close(); }

  /* ---------------- emails ---------------- */
  const ROSTER = [{ key: 'matt', name: 'Matt', official: '', updated: 5 }, { key: 'doug', name: 'Doug', official: '', updated: 5 }, { key: 'jerry', name: 'Jerry', official: '', updated: 5 }];
  { const backend = makeBackend('birdies', 'eagle123');
    const t = await mk({ backend, roster: ROSTER, rounds: [finished()], hash: '#player-matt' });
    await t.pg.evaluate(() => go('player-matt')).catch(() => { });
    await t.pg.waitForSelector('#emt');
    await t.pg.fill('#emt', 'not-an-email'); await t.pg.click('#emf button');
    ok('a bad address is refused', await toastHas(t.pg, 'look like an email'));
    await t.pg.fill('#emt', ' Matt@Example.com '); await t.pg.click('#emf button');
    ok('an email saves (tidied to lower case)', await toastHas(t.pg, 'Email saved') && await t.pg.evaluate(() => S.roster.find(p => p.key === 'matt').email) === 'matt@example.com');
    await t.pg.evaluate(() => { const d = S.roster.find(p => p.key === 'doug'); d.email = 'doug@example.org'; stamp(d); save('roster'); });
    await t.pg.evaluate(() => syncNow(true)); await t.pg.waitForFunction(() => S.roster.every(p => (p.pushed || 0) >= (p.updated || 0)), null, { timeout: 15000 }).catch(() => { });
    const row = backend.sheet('Players').rows.find(r => r[0] === 'matt');
    ok('the email goes to the sheet with the player', row && JSON.parse(row[2]).email === 'matt@example.com', row && row[2]);
    // view-only phones never get the emails
    const view = backend.post(JSON.stringify({ key: 'birdies', action: 'sync' }));
    ok('view-only phones get players without emails', view.players.length >= 2 && view.players.every(p => !/@/.test(p.json)), JSON.stringify(view.players).slice(0, 300));
    const adm = backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', action: 'sync' }));
    ok('the scoring phones get them', adm.players.some(p => /matt@example\.com/.test(p.json)));
    // a phone that was view-only signs in and edits a bio: it never saw the email, and the sheet keeps it
    backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', players: [{ key: 'matt', updated: 9e12, json: JSON.stringify({ key: 'matt', name: 'Matt', official: '', bio: 'slices', updated: 9e12 }) }] }));
    ok('a phone that never saw the email can\'t wipe it', /matt@example\.com/.test(backend.sheet('Players').rows.find(r => r[0] === 'matt')[2]));
    backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', players: [{ key: 'matt', updated: 9e12 + 1, json: JSON.stringify({ key: 'matt', name: 'Matt', official: '', email: '', updated: 9e12 + 1 }) }] }));
    ok('removing an email on purpose does remove it', !/@/.test(backend.sheet('Players').rows.find(r => r[0] === 'matt')[2]));
    backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', players: [{ key: 'matt', updated: 9e12 + 2, json: JSON.stringify({ key: 'matt', name: 'Matt', official: '', email: 'matt@example.com', updated: 9e12 + 2 }) }] }));

    // Email the round
    await t.pg.evaluate(id => go('card-' + id), 'xr1'); await t.pg.waitForSelector('#mailb');
    ok('a finished round has "Email the round" at the top', await t.pg.$eval('#mailb', b => b.getBoundingClientRect().top) < 400);
    ok('the card shows the weather', /wind 20 mph from the NW/.test(await t.pg.$eval('.wrap > p.mute', e => e.textContent)));
    await t.pg.click('#mailb');
    const q = await yes(t.pg);
    ok('asks first, naming who gets it and who has no email', /Matt, Doug/.test(q) && /No email saved for Jerry/.test(q), q);
    ok('says it sent', await toastHas(t.pg, 'Emailed 2 players'));
    const m = backend.mail.sent[0] || {};
    ok('one email to the two players', m.to === 'matt@example.com,doug@example.org', m.to);
    ok('subject: course, date and winner', /East Potomac <Blue>/.test(m.subject) && /Matt wins/.test(m.subject), m.subject);
    ok('HTML is escaped', /East Potomac &lt;Blue&gt;/.test(m.htmlBody) && !/<Blue>/.test(m.htmlBody));
    ok('scores, skins with money, settle-up, weather and the roast are all in it', ['Scores', 'Skins ($2 a skin)', 'Settle up', 'Weather', 'The roast', 'Doug paid for it', 'wind 20 mph'].every(x => m.htmlBody.includes(x.replace('<', '&lt;'))) && !/\[laughs\]/.test(m.htmlBody), m.htmlBody.slice(0, 600));
    const SK = await t.pg.evaluate(() => { const r = S.rounds.find(x => x.id === 'xr1'), k = skinsCalc(r); return r.players.map((p, pi) => p.name + ':' + k.total[pi]); });
    ok('each player\'s skins match the app', SK.every(x => { const [n, k] = x.split(':'); return new RegExp(n + '[^<]*</td><td[^>]*>' + k + '<').test(m.htmlBody); }), SK.join(' ') + ' ' + m.htmlBody.slice(0, 900));
    ok('a plain-text copy too', /SKINS/.test(m.body) && /Matt/.test(m.body));
    // the script only ever sends to addresses saved on the sheet
    const raw = backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', action: 'email', to: ['someone@evil.example'], subject: 'x', sections: [] }));
    ok('the script refuses addresses that aren\'t saved for a player', !raw.ok && raw.code === 'noemails', JSON.stringify(raw));
    const viewer = backend.post(JSON.stringify({ key: 'birdies', action: 'email', to: ['matt'], subject: 'x', sections: [] }));
    ok('view-only phones can\'t send email', !viewer.ok && viewer.code === 'viewonly');
    for (let k = 0; k < 12; k++) backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', action: 'email', to: ['matt'], subject: 'x', sections: [{ h: 'a', text: 'b' }] }));
    const cap = backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', action: 'email', to: ['matt'], subject: 'x', sections: [] }));
    ok('at most 10 emails an hour', !cap.ok && cap.code === 'busy' && backend.mail.sent.length === 10, backend.mail.sent.length + ' ' + JSON.stringify(cap));
    ok('no page errors (email)', !t.errs.length, t.errs.join(' | '));
    await t.ctx.close(); }
  // Gmail not allowed yet, an old script, and nobody with an email: the phone's own email app instead
  for (const [name, o] of [['Gmail not allowed yet', { deny: true }], ['an old script', { old: true }]]) {
    const backend = makeBackend('birdies', 'eagle123'); backend.mail.denied = !!o.deny;
    backend.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', players: ROSTER.map(p => ({ key: p.key, updated: 5, json: JSON.stringify(Object.assign({}, p, { email: p.key + '@example.com' })) })) }));
    const t = await mk({ backend, old: o.old, roster: ROSTER.map(p => Object.assign({}, p, { email: p.key + '@example.com' })), rounds: [finished()] });
    await t.pg.evaluate(() => { window.mailApp = (to, c) => { window.__mailto = { to: to.map(x => x.email), c }; }; go('card-xr1'); });
    await t.pg.click('#mailb'); await yes(t.pg);
    const q = await yes(t.pg);
    ok(name + ': explains and offers the phone\'s email app', o.deny ? /allowed to send email/.test(q) : /older than this app/.test(q), q);
    const mt = await t.pg.evaluate(() => window.__mailto);
    ok(name + ': the email app gets everyone and the summary', mt && mt.to.length === 3 && /Skins/.test(JSON.stringify(mt.c)), JSON.stringify(mt).slice(0, 200));
    ok(name + ': the button is ready again', await t.pg.$eval('#mailb', b => !b.disabled && /Email the round/.test(b.textContent)));
    await t.ctx.close();
  }
  { const t = await mk({ roster: ROSTER, rounds: [finished()] });
    await t.pg.evaluate(() => go('card-xr1')); await t.pg.click('#mailb');
    ok('nobody has an email: says where to add them', await toastHas(t.pg, 'Players & handicaps'));
    await t.ctx.close(); }
  { const t = await mk({ role: '', roster: ROSTER, rounds: [finished()] });
    await t.pg.evaluate(() => go('card-xr1'));
    ok('view-only phones have no email button and no email field', !(await t.pg.$('#mailb')) && !(await t.pg.evaluate(() => { go('player-matt'); return !!document.getElementById('emt'); })));
    await t.ctx.close(); }
  // no roast yet: one is written first (the joke book when there's no Sheet), then the phone's email app opens
  { const r = finished(); delete r.recap;
    const t = await mk({ sync: false, roster: ROSTER.map(p => Object.assign({}, p, { email: p.key + '@example.com' })), rounds: [r] });
    await t.pg.evaluate(() => { window.mailApp = (to, c) => { window.__mailto = { to: to.map(x => x.email), c }; }; go('card-xr1'); });
    await t.pg.click('#mailb'); await yes(t.pg);
    await t.pg.waitForFunction(() => window.__mailto, null, { timeout: 20000 }).catch(() => { });
    const mt = await t.pg.evaluate(() => window.__mailto);
    ok('no roast yet: writes one, and the email has the funny part', mt && mt.c.sections.some(s => s.h === 'The roast' && s.text.length > 80), JSON.stringify(mt && mt.c.sections.map(s => s.h)));
    ok('the joke book used the 20 mph wind', mt && /mile(s)? an hour/.test(JSON.stringify(mt.c)), JSON.stringify(mt && mt.c.sections.slice(-1)));
    const href = await t.pg.evaluate(() => { const c = mailContent(S.rounds[0]); return 'mailto:a@b.co?subject=' + encodeURIComponent(c.subject) + '&body=' + encodeURIComponent(mailText(c)); });
    ok('the email app version stays short enough for a mailto link', href.length < 6000, href.length);
    await t.ctx.close(); }

  /* ---------------- weather ---------------- */
  const startRound = async pg => {
    await pg.evaluate(() => {
      const c = { id: 'manual/wx', name: 'Wind Test GC', lat: 38.8677, lon: -77.0252, manual: true, edited: true, tees: [], rating: {},
        holes: Array.from({ length: 18 }, (_, i) => ({ n: i + 1, par: 4, hcp: i + 1, len: 0, geom: i === 0 ? [[38.860, -77.020], [38.864, -77.020]] : undefined })) };
      S.courses[c.id] = c; save('courses');
      S.setup = { courseId: c.id, tee: '', span: '', players: [{ name: 'Matt', hcp: '' }, { name: 'Doug', hcp: '' }], skins: Object.assign({}, S.skinPrefs), side: { nassau: '', ctp: '' } };
      save('setup'); go('setup');
    });
    await pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await pg.click('[data-a="begin"]'); await pg.waitForFunction(() => location.hash === '#hole');
  };
  { const t = await mk({ sync: false });
    await startRound(t.pg);
    await t.pg.waitForFunction(() => S.round && S.round.wx, null, { timeout: 15000 }).catch(() => { });
    const w = await t.pg.evaluate(() => S.round.wx);
    ok('weather fetched at the start of the round', w && w.t === 48 && w.wind === 20 && w.gust === 31 && w.dir === 312 && w.code === 3, JSON.stringify(w));
    ok('asked for the course\'s spot, in °F and mph', /latitude=38\.868&longitude=-77\.025/.test(t.wx.calls[0]) && /fahrenheit/.test(t.wx.calls[0]) && /wind_speed_unit=mph/.test(t.wx.calls[0]), t.wx.calls[0]);
    await t.pg.waitForSelector('#wxbar:not([hidden])');
    const bar = await t.pg.$eval('#wxbar', e => e.textContent);
    // hole 1 plays due north, the wind comes from the north-west: into the wind, from the left
    ok('the hole shows the wind, and which way it blows on this hole', /48°F \(feels like 38°F\), wind 20 mph from the NW, gusting 31, overcast/.test(bar) && /into the wind, from the left on this hole/.test(bar), bar);
    const dirs = await t.pg.evaluate(() => [0, 90, 180, 270, 315, 45].map(d => { const r = JSON.parse(JSON.stringify(S.round)); r.wx.dir = d; return holeWind(r, 0); }));
    ok('wind directions relative to the hole', JSON.stringify(dirs) === JSON.stringify(['into the wind', 'crosswind, right to left', 'downwind', 'crosswind, left to right', 'into the wind, from the left', 'into the wind, from the right']), JSON.stringify(dirs));
    await t.pg.click('[data-a="next"]'); await t.pg.waitForFunction(() => S.round.cur === 1);
    const bar2 = await t.pg.$eval('#wxbar', e => e.textContent);
    ok('a hole without a map shows the weather without the direction', /wind 20 mph/.test(bar2) && !/on this hole/.test(bar2), bar2);
    ok('the next hole doesn\'t fetch again within the hour', t.wx.calls.length === 1, t.wx.calls.length);
    await t.pg.evaluate(() => { S.round.wx.at = Date.now() - 2 * 3600000; WX.tried = 0; save('round'); go('hole'); });
    await t.pg.waitForFunction(() => Date.now() - S.round.wx.at < 60000, null, { timeout: 15000 }).catch(() => { });
    ok('refreshed when it\'s more than an hour old', t.wx.calls.length === 2, t.wx.calls.length);
    // the roast writers get it
    const facts = await t.pg.evaluate(() => { const r = S.round; r.s[0][0] = 7; r.s[1][0] = 4; return { round: roundFacts(r).weather, hole: holeFacts(r, 0), pre: preFacts(r) }; });
    ok('round roast facts include the weather', facts.round && facts.round.wind_mph === 20 && facts.round.wind_from === 'NW' && facts.round.gusts_mph === 31, JSON.stringify(facts.round));
    ok('hole roast facts include the wind on that hole', facts.hole.wind_on_this_hole === 'into the wind, from the left' && facts.hole.weather.wind_mph === 20, JSON.stringify(facts.hole.weather));
    const quip = await t.pg.evaluate(() => localHoleQuip(holeFacts(S.round, 0), 'commentator'));
    ok('the joke book\'s hole roast uses a strong wind', /20 mile an hour wind/.test(quip), quip);
    const pre = await t.pg.evaluate(() => localPre({ rounds_together: 3, weather_now: wxFacts(S.round.wx), players: [{ name: 'Matt' }, { name: 'Doug' }] }, 'sergeant'));
    ok('the joke book\'s pre-round roast mentions the wind', /20/.test(pre), pre);
    // metres phones see °C and km/h
    const metric = await t.pg.evaluate(() => { S.settings.units = 'm'; const x = wxText(S.round.wx); S.settings.units = 'yd'; return x; });
    ok('metric phones see °C and km/h', /9°C/.test(metric) && /32 km\/h/.test(metric), metric);
    // it survives a trip through the Sheet
    const back = await t.pg.evaluate(() => normRound(JSON.parse(JSON.stringify(S.round))).wx);
    ok('the weather is kept when a round syncs', back && back.wind === 20 && back.dir === 312, JSON.stringify(back));
    const b = makeBackend('birdies', 'eagle123'), r = await t.pg.evaluate(() => S.round);
    const put = b.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', rounds: [{ id: r.id, updated: r.updated, json: JSON.stringify(r), rows: [] }] }));
    ok('the sheet accepts a round with weather', put.ok && !put.rejected.length, JSON.stringify(put.rejected));
    ok('no page errors (weather)', !t.errs.length, t.errs.join(' | '));
    await t.ctx.close(); }
  // the weather service out of free requests (a real answer), unreachable, or answering nonsense: the round carries on without it
  for (const [name, f] of [['daily limit reached (real answer)', () => WX_LIMIT], ['unreachable', () => 'abort'], ['nonsense', () => ({ status: 200, contentType: 'application/json', body: '{"current":{"temperature_2m":"warm"}}' })]]) {
    const t = await mk({ sync: false, wx: f });
    await startRound(t.pg); await t.pg.waitForTimeout(800);
    const s = await t.pg.evaluate(() => ({ wx: S.round.wx, bar: document.getElementById('wxbar').hidden }));
    ok('weather ' + name + ': no weather, nothing breaks', !s.wx && s.bar && !t.errs.length, JSON.stringify(s) + t.errs.join(' | '));
    await t.ctx.close();
  }
  // the pre-round roast waits for the weather (a few seconds at most) so it can use it
  { const t = await mk({ sync: false, rounds: [Object.assign(finished(), { id: 'old1', date: '2026-11-30', players: [{ name: 'Matt', hcp: '' }, { name: 'Doug', hcp: '' }, { name: 'Jerry', hcp: '' }] })] });
    await startRound(t.pg);
    await t.pg.waitForFunction(() => S.round && S.round.pre, null, { timeout: 20000 }).catch(() => { });
    const pre = await t.pg.evaluate(() => S.round.pre && S.round.pre.text);
    ok('the pre-round roast mentions today\'s wind', /20/.test(pre || ''), pre);
    await t.ctx.close(); }

  await br.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

// Voice scoring on the hole screen: what people actually say (and what speech engines actually write down),
// only the things said change, one Undo reverses it all, and every way the microphone can fail.
const { chromium } = require('playwright');
const BASE = 'http://localhost:8765/';
const AND = { viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' };
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 400))); if (!c) fails++; };
const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 5, 3, 4, 4, 3, 5, 4, 4];
const round = (names, extra = {}) => {
  const n = 18, players = names.map(name => ({ name, hcp: '' }));
  return Object.assign({ id: 'vr' + names.length, courseId: 'manual/v1', courseName: 'Voice Test GC', date: '2026-12-07', tee: '', cur: 0, stats: false, updated: 1,
    holes: PARS.map((par, i) => ({ n: i + 1, par, hcp: i + 1, len: 0 })), players,
    s: players.map(() => Array(n).fill(null)), p: players.map(() => Array(n).fill(null)), fw: players.map(() => Array(n).fill(null)), bx: players.map(() => Array.from({ length: n }, () => [])),
    skins: { on: true, net: true, carry: true, birdie: true, value: '1', types: ['Sandy', 'Greenie', 'Chip-in', 'Other'] }, side: { nassau: '', ctp: '2', presses: [], ctpWin: {} } }, extra);
};
// a stand-in for Chrome's speech recogniser: each start() plays the next scripted answer
const FAKE_SR = () => {
  window.__say = []; window.__sr = { starts: 0, aborts: 0, lang: '' };
  class FakeSR {
    start() {
      const step = window.__say.shift() || { error: 'no-speech' }; window.__sr.starts++; window.__sr.lang = this.lang; window.__sr.alts = this.maxAlternatives;
      this._t = setTimeout(() => {
        if (step.alts) {
          const res = step.alts.map(t => ({ transcript: t, confidence: 0.8 })); res.isFinal = true;
          const inter = [{ transcript: step.alts[0].split(' ')[0], confidence: 0.5 }]; inter.isFinal = false;
          this.onresult && this.onresult({ results: [inter] }); // what Chrome shows while you're still talking
          this.onresult && this.onresult({ results: [res] });
        }
        if (step.error) this.onerror && this.onerror({ error: step.error });
        this.onend && this.onend();
      }, step.delay || 150);
    }
    abort() { window.__sr.aborts++; clearTimeout(this._t); setTimeout(() => { this.onerror && this.onerror({ error: 'aborted' }); this.onend && this.onend(); }, 10); }
    stop() { this.abort(); }
  }
  window.SpeechRecognition = window.webkitSpeechRecognition = FakeSR;
};

(async () => {
  const br = await chromium.launch();
  const open = async (r, opts = {}) => {
    const ctx = await br.newContext(AND); await ctx.route('**/fonts.**', x => x.abort()); await require('./wx-stub')(ctx); await ctx.route('**/script.google.com/**', x => x.abort());
    await ctx.addInitScript(([r, sync]) => { if (!localStorage.getItem('gs.round')) { localStorage.setItem('gs.round', JSON.stringify(r)); if (sync) localStorage.setItem('gs.sync', JSON.stringify(sync)); } }, [r, opts.sync || null]);
    if (opts.sr !== false) await ctx.addInitScript(FAKE_SR);
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(BASE + '#hole'); await pg.waitForSelector('.holev');
    return { ctx, pg, errs };
  };

  // ---------- 1. the words: run straight through the parser ----------
  {
    const { ctx, pg, errs } = await open(round(['Matt Kennedy', 'Doug', 'Jerry', 'Bob']));
    // each case: hole index, set-up (scores already on the card), what was said, what the card should then say
    const cases = [
      ['your example, par 5', 1, {}, 'matt got a 5 with 2 putts and a green in regulation and two skins, doug got a 4, jerry 4',
        { s: [5, 4, 4, null], p: [2, null, null, null], bx0: ['Other', 'Other'], notes: 0 }],
      ['only what\'s said changes', 0, { s: [6, 5, 4, 7], p: [2, 2, 1, 3] }, 'matt 2 skins', { s: [6, 5, 4, 7], p: [2, 2, 1, 3], bx0: ['Other', 'Other'] }],
      ['no punctuation, run together', 0, {}, 'Matt 5 Doug 4 Jerry 6 Bob 7', { s: [5, 4, 6, 7] }],
      ['"for" and "to" heard instead of 4 and 2', 0, {}, 'Doug for, Matt to putted for a 5', { s: [5, 4, null, null], p: [2, null, null, null] }],
      ['score words', 0, {}, 'Jerry bogey, Bob double bogey, Matt birdie, Doug par', { s: [3, 4, 5, 6] }],
      ['everyone else', 0, {}, 'Matt birdie, everyone else par', { s: [3, 4, 4, 4] }],
      ['everyone else overrides only those not named', 0, { s: [null, 6, 6, 6] }, 'Doug 5 everybody else bogey', { s: [5, 5, 5, 5] }],
      ['"Matt and Doug both 5"', 0, {}, 'Matt and Doug both 5', { s: [5, 5, null, null] }],
      ['"Matt, Doug and Jerry all 6" leaves Bob alone', 0, { s: [null, null, null, 4] }, 'Matt, Doug and Jerry all 6', { s: [6, 6, 6, 4] }],
      ['misheard names (Mat, Dug, Gerry, Bobby)', 0, {}, 'Mat 5 dug 4 Gerry 3 Bobby 6', { s: [5, 4, 3, 6] }],
      ['last name works too', 0, {}, 'Kennedy 7', { s: [7, null, null, null] }],
      ['fairways', 0, {}, 'Matt missed the fairway, Doug hit the fairway, Jerry fairway', { fw: [false, true, true, null], stats: true }],
      ['"didn\'t hit the fairway"', 0, {}, "Bob didn't hit the fairway", { fw: [null, null, null, false] }],
      ['named skins', 0, {}, 'Matt a sandy and a greenie, Jerry chip in', { bx0: ['Sandy', 'Greenie'], bx2: ['Chip-in'] }],
      ['"won a skin" is a skin, not a hole in one', 0, {}, 'Doug won a skin', { s: [null, null, null, null], bx1: ['Other'] }],
      ['"52 putts" (a 5 and 2 putts run together)', 0, {}, 'Matt 52 putts', { s: [5, null, null, null], p: [2, null, null, null] }],
      ['"no skins" clears them', 0, { bx0: ['Sandy'] }, 'Matt no skins', { bx0: [] }],
      ['closest to the pin on a par 3', 2, {}, 'Doug 3 closest to the pin, Matt 4', { s: [4, 3, null, null], ctp: 1 }],
      ['fairway on a par 3 is refused with a note', 2, {}, 'Matt hit the fairway', { fw: [null, null, null, null], notes: 1 }],
      ['impossible putts refused with a note', 0, {}, 'Matt 4 with 5 putts', { s: [4, null, null, null], p: [null, null, null, null], notes: 1 }],
      ['GIR that agrees: no note', 0, {}, 'Matt 4 two putts green in regulation', { s: [4, null, null, null], p: [2, null, null, null], notes: 0 }],
      ['GIR that can\'t be right: a note', 0, {}, 'Matt 5 two putts hit the green in regulation', { s: [5, null, null, null], notes: 1 }],
      ['double eagle and hole in one', 1, {}, 'Doug double eagle', { s: [null, 2, null, null] }],
      ['hole in one', 2, {}, 'Jerry hole in one', { s: [null, null, 1, null] }],
      ['"all fours" with no names', 0, {}, 'all fours', { s: [4, 4, 4, 4] }],
      ['"ate" heard for 8', 0, {}, 'Bob ate', { s: [null, null, null, 8] }],
      ['nonsense changes nothing', 0, {}, 'nice shot mate', { s: [null, null, null, null], parts: 0 }],
    ];
    for (const [name, hole, pre, said, want] of cases) {
      const got = await pg.evaluate(([hole, pre, said]) => {
        const r = JSON.parse(JSON.stringify(S.round)); r.cur = hole;
        ['s', 'p'].forEach(k => pre[k] && pre[k].forEach((v, pi) => { r[k][pi][hole] = v; }));
        if (pre.bx0) r.bx[0][hole] = pre.bx0.slice();
        const res = parseSay(said, r, hole); applySay(r, hole, res);
        return { s: r.s.map(x => x[hole]), p: r.p.map(x => x[hole]), fw: r.fw.map(x => x[hole]), bx: r.bx.map(x => x[hole]), ctp: (r.side.ctpWin || {})[hole], stats: r.stats, notes: res.notes, parts: res.parts, summary: res.summary };
      }, [hole, pre, said]);
      const bad = [];
      ['s', 'p', 'fw'].forEach(k => { if (want[k] && JSON.stringify(want[k]) !== JSON.stringify(got[k])) bad.push(`${k} ${JSON.stringify(got[k])}`); });
      [0, 1, 2, 3].forEach(pi => { const w = want['bx' + pi]; if (w && JSON.stringify(w) !== JSON.stringify(got.bx[pi])) bad.push(`skins ${pi} ${JSON.stringify(got.bx[pi])}`); });
      if (want.ctp != null && got.ctp !== want.ctp) bad.push('ctp ' + got.ctp);
      if (want.stats && !got.stats) bad.push('putts/fairways not switched on');
      if (want.notes != null && (want.notes ? !got.notes.length : got.notes.length)) bad.push('notes ' + JSON.stringify(got.notes));
      if (want.parts != null && got.parts !== want.parts) bad.push('parts ' + got.parts);
      ok(`words: ${name}  ("${said}")`, !bad.length, bad.join('; ') + ' | ' + got.summary.join(' / '));
    }
    // speech engines offer several guesses: the one that reads as golf wins
    const best = await pg.evaluate(() => sayBest(['mad birdie dog par', 'Matt birdie Doug par', 'Matt birdie'], S.round, 0).text);
    ok('of several guesses, the one that makes most sense is used', best === 'Matt birdie Doug par', best);
    // two players with the same first name
    const amb = await pg.evaluate(() => { const r = JSON.parse(JSON.stringify(S.round)); r.players[1].name = 'Matt Smith'; const a = parseSay('Matt 5', r, 0), b = parseSay('Matt Smith 5 Matt Kennedy 6', r, 0); return { an: a.notes.join(), ach: a.changes.length, b: b.changes.map(c => c.pi + ':' + c.v).join() }; });
    ok('two Matts: "Matt 5" asks for the last name and changes nothing', /last name/.test(amb.an) && amb.ach === 0, JSON.stringify(amb));
    ok('...and full names tell them apart', amb.b === '0:6,1:5', amb.b);
    // a player called Andy isn't confused with a sandy
    const andy = await pg.evaluate(() => { const r = JSON.parse(JSON.stringify(S.round)); r.players[3].name = 'Andy'; const res = parseSay('Matt 4 and a sandy', r, 0); applySay(r, 0, res); return { s: r.s.map(x => x[0]), bx: r.bx[0][0] }; });
    ok('"Matt 4 and a sandy" with an Andy playing: Matt gets the sandy, Andy untouched', andy.s.join() === '4,,,' && andy.bx.join() === 'Sandy', JSON.stringify(andy));
    // skins off: told, nothing added
    const off = await pg.evaluate(() => { const r = JSON.parse(JSON.stringify(S.round)); r.skins.on = false; const res = parseSay('Matt 4 two skins', r, 0); return { n: res.notes.join(), ch: res.changes.map(c => c.key).join() }; });
    ok('skins off: says so, only the score changes', /Skins are off/.test(off.n) && off.ch === 's', JSON.stringify(off));
    ok('...no page errors', !errs.length, errs.join(' | '));
    await ctx.close();
  }
  // one player on their own: no name needed
  {
    const { ctx, pg } = await open(round(['Matt']));
    const solo = await pg.evaluate(() => { const r = S.round, res = parseSay('5 with 2 putts', r, 0); applySay(r, 0, res); return [r.s[0][0], r.p[0][0]]; });
    ok('playing alone: "5 with 2 putts" needs no name', solo.join() === '5,2', solo.join());
    await ctx.close();
  }

  // ---------- 2. the button, with a stand-in microphone ----------
  {
    const { ctx, pg, errs } = await open(round(['Matt', 'Doug', 'Jerry'], { cur: 1 }));
    await pg.evaluate(() => { S.round.s[2][1] = 6; S.round.p[2][1] = 2; save('round'); views.hole(); });
    ok('hole screen has a 🎤 Say it button', await pg.isVisible('[data-a="say"]'));
    await pg.evaluate(() => { window.__say = [{ alts: ['Matt got a five with two puts and two skins Doug got a four', 'Matt got a 5 with 2 putts and two skins Doug got a 4'] }]; });
    await pg.click('[data-a="say"]');
    await pg.waitForSelector('.dlg.say', { state: 'hidden', timeout: 5000 }).catch(async e => { console.log('DIALOG', await pg.evaluate(() => modal.innerText + ' | ' + document.querySelector('#saytx').value + ' | ' + JSON.stringify(window.__sr))); throw e; });
    const st = await pg.evaluate(() => ({ s: S.round.s.map(x => x[1]), p: S.round.p.map(x => x[1]), bx: S.round.bx[0][1], stats: S.round.stats, lang: window.__sr.lang, alts: window.__sr.alts }));
    ok('speaking: scores, putts and skins land on the hole', st.s.join() === '5,4,6' && st.p.join() === '2,,2' && st.bx.join() === 'Other,Other', JSON.stringify(st));
    ok('...Jerry, who wasn\'t mentioned, keeps his 6 and 2 putts', st.s[2] === 6 && st.p[2] === 2);
    ok('...listens in the phone\'s language and asks for several guesses', !!st.lang && st.alts >= 3, JSON.stringify(st));
    const bar = await pg.textContent('.said');
    ok('...shows what it heard and what it did, on the hole', /Matt got a (5|five)/.test(bar) && /Matt: 5 \(par\), 2 putts, 2 extra skins/.test(bar) && /Doug: 4/.test(bar), bar);
    await pg.screenshot({ path: __dirname + '/out/voice-said.png' });
    ok('...says "Got it"', /Got it/.test(await pg.textContent('#toast')));
    await pg.reload(); await pg.waitForSelector('.holev');
    ok('...and survives a reload as one Undo', await pg.isVisible('[data-a="undo"]'));
    await pg.click('[data-a="undo"]');
    const un = await pg.evaluate(() => ({ s: S.round.s.map(x => x[1]), p: S.round.p.map(x => x[1]), bx: S.round.bx[0][1].length }));
    ok('one tap of Undo puts the whole hole back', un.s.join() === ',,6' && un.p.join() === ',,2' && un.bx === 0, JSON.stringify(un));
    ok('...and says so', /Undone: what you said on hole 2/.test(await pg.textContent('#toast')));
    ok('...and the "heard" panel goes', !(await pg.$('.said')));

    // not understood: the box stays open with the words, fix them and tap Use this
    await pg.evaluate(() => { window.__say = [{ alts: ['nice shot partner'] }]; });
    await pg.click('[data-a="say"]'); await pg.waitForFunction(() => document.querySelector('#saymsg') && document.querySelector('#saymsg').textContent.length > 0);
    ok('not understood: stays open, says how to say it', /Didn't catch who got what/.test(await pg.textContent('#saymsg')) && (await pg.inputValue('#saytx')) === 'nice shot partner');
    await pg.fill('#saytx', 'Jerry 7'); await pg.click('[data-r="ok"]');
    await pg.waitForSelector('.dlg.say', { state: 'hidden' });
    ok('...typing a fix and tapping Use this works', (await pg.evaluate(() => S.round.s[2][1])) === 7);

    // microphone problems, each with a plain fix
    for (const [err, re] of [['not-allowed', /Settings → Apps → Chrome → Permissions → Microphone/], ['network', /needs a phone signal/], ['no-speech', /Didn't hear anything/], ['audio-capture', /microphone isn't working/]]) {
      await pg.evaluate(e => { window.__say = [{ error: e }]; }, err);
      await pg.click('[data-a="say"]');
      await pg.waitForFunction(() => /\S/.test((document.querySelector('#sayst') || {}).textContent || '') && !/Listening/.test(document.querySelector('#sayst').textContent));
      const t = await pg.textContent('#sayst');
      ok(`microphone "${err}": ${t.slice(0, 60)}…`, re.test(t), t);
      await pg.click('[data-r="x"]'); await pg.waitForSelector('.dlg.say', { state: 'hidden' });
    }
    // Listen again after a failure
    await pg.evaluate(() => { window.__say = [{ error: 'no-speech' }, { alts: ['Doug bogey'] }]; });
    await pg.click('[data-a="say"]'); await pg.waitForFunction(() => /Didn't hear/.test((document.querySelector('#sayst') || {}).textContent || ''));
    await pg.click('[data-r="mic"]'); await pg.waitForSelector('.dlg.say', { state: 'hidden', timeout: 5000 });
    ok('Listen again after silence works', (await pg.evaluate(() => S.round.s[1][1])) === 6);
    // cancel while listening: the microphone is let go, nothing changes
    const before = await pg.evaluate(() => JSON.stringify(S.round.s));
    await pg.evaluate(() => { window.__say = [{ alts: ['Matt 9'], delay: 3000 }]; window.__sr.aborts = 0; });
    await pg.click('[data-a="say"]'); await pg.waitForSelector('#sayst:has-text("Listening")');
    await pg.click('[data-r="x"]'); await pg.waitForTimeout(3500);
    ok('Cancel while listening: microphone stopped, nothing changed', (await pg.evaluate(() => window.__sr.aborts)) >= 1 && (await pg.evaluate(() => JSON.stringify(S.round.s))) === before);
    // the phone's Back button while listening
    await pg.evaluate(() => { window.__say = [{ alts: ['Matt 9'], delay: 3000 }]; window.__sr.aborts = 0; });
    await pg.click('[data-a="say"]'); await pg.waitForSelector('#sayst:has-text("Listening")');
    await pg.evaluate(() => { location.hash = '#card'; }); await pg.waitForTimeout(3500);
    ok('Back while listening: closes, nothing changed', (await pg.evaluate(() => JSON.stringify(S.round.s))) === before && !(await pg.isVisible('.dlg.say')));
    // GPS moves you to the next hole while you're talking: it still goes on the hole you were looking at
    await pg.goto(BASE + '#hole'); await pg.waitForSelector('.holev');
    await pg.evaluate(() => { window.__say = [{ alts: ['Matt 3'], delay: 800 }]; });
    await pg.click('[data-a="say"]'); await pg.waitForSelector('#sayst:has-text("Listening")');
    await pg.evaluate(() => { S.round.cur = 2; save('round'); });
    await pg.waitForSelector('.dlg.say', { state: 'hidden', timeout: 5000 });
    const gps = await pg.evaluate(() => [S.round.s[0][1], S.round.s[0][2]]);
    ok('hole changes while talking: saved to the hole you were on, and says which', gps[0] === 3 && gps[1] == null && /Saved to hole 2/.test(await pg.textContent('#toast')), JSON.stringify(gps));
    await pg.screenshot({ path: __dirname + '/out/voice-hole.png' });
    ok('...no page errors', !errs.length, errs.join(' | '));
    await ctx.close();
  }
  // a browser with no speech recognition: type instead
  {
    const { ctx, pg, errs } = await open(round(['Matt', 'Doug']), { sr: false });
    await pg.evaluate(() => { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; });
    await pg.click('[data-a="say"]'); await pg.waitForSelector('.dlg.say');
    ok('no speech support: says to type or use the keyboard microphone', /can't listen/.test(await pg.textContent('#sayst')));
    await pg.fill('#saytx', 'Matt par Doug bogey'); await pg.click('[data-r="ok"]'); await pg.waitForSelector('.dlg.say', { state: 'hidden' });
    ok('...typed words work', (await pg.evaluate(() => S.round.s.map(x => x[0]).join())) === '4,5');
    await pg.click('[data-a="say"]'); await pg.waitForSelector('.dlg.say'); await pg.screenshot({ path: __dirname + '/out/voice-dialog.png' });
    ok('...no page errors', !errs.length, errs.join(' | '));
    await ctx.close();
  }
  // a view-only phone can't change scores by voice either
  {
    const { ctx, pg } = await open(round(['Matt', 'Doug']), { sync: { url: 'https://script.google.com/macros/s/X/exec', key: 'k', admin: false } });
    await pg.click('[data-a="say"]'); await pg.waitForTimeout(300);
    ok('view-only phone: refused, no microphone', !(await pg.isVisible('.dlg.say')) && /view-only/.test(await pg.textContent('#toast')) && (await pg.evaluate(() => window.__sr.starts)) === 0);
    await ctx.close();
  }
  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close();
  process.exit(fails ? 1 : 0);
})();

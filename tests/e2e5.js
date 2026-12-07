// Round roast: admin finishes a round -> Claude + ElevenLabs (mocked) -> listen/share; viewer listens; offline fallback.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const OUT = __dirname + '/out/v7-';
const SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
const BASE = 'http://localhost:8765/';
const AND = { viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S938U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' };
const pars = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4], hcps = [7, 3, 17, 1, 11, 15, 5, 9, 13, 8, 16, 2, 12, 6, 18, 10, 4, 14];
const names = ['Me', 'Dave', 'Mike', 'Tom'], spokenAs = n => n === 'Me' ? 'scorekeeper' : n; // "Me" is read out as "the scorekeeper"
const mkRound = (id, k) => ({ id, courseId: 'way/555', courseName: 'Maple Hollow Golf Club', date: '2026-12-0' + (k + 1), tee: 'white',
  holes: pars.map((p, i) => ({ n: i + 1, par: p, hcp: hcps[i], len: 300 })), players: names.map((n, i) => ({ name: n, hcp: String([5, 7, 12, 18][i]), strokes: String([0, 2, 7, 13][i]) })),
  s: names.map((_, j) => pars.map((p, i) => p + ((i * 7 + j * 3 + k) % 5 === 0 ? 2 : (i + j) % 4 === 0 ? 1 : (i + j * 2) % 9 === 0 ? -1 : 0))),
  p: names.map((_, j) => pars.map((_, i) => (i + j) % 6 === 0 ? 3 : 2)), fw: names.map(() => pars.map(p => p > 3 ? true : null)),
  bx: names.map((_, j) => pars.map((_, i) => j === 3 && i === 6 ? ['Sandy'] : [])), cur: 17, stats: true,
  skins: { on: true, net: true, carry: true, birdie: true, types: ['Sandy', 'Greenie'], value: '1' }, updated: 1000 + k });
const ROAST = '[whispers] Good evening from Maple Hollow, where Tom shot a number usually reserved for area codes. [sighs] Dave prayed over every putt and God, quite sensibly, ignored him. Mike three-putted so often the greenkeeper filed a restraining order. And Me, the so-called low man, still lost twelve bucks. [laughs] Absolute bastards, the lot of them. Back to you in the bar.';
// 2 seconds of real (silent) MPEG-1 Layer III frames: 128 kbps, 44.1 kHz, 417-byte frames
const SILENT_MP3 = Buffer.concat(Array.from({ length: 77 }, () => { const f = Buffer.alloc(417); f[0] = 0xFF; f[1] = 0xFB; f[2] = 0x90; f[3] = 0x64; return f; }));
const checks = [];
const ok = (name, cond, extra = '') => { checks.push([cond ? 'PASS' : 'FAIL', name, extra]); };

(async () => {
  const backend = makeBackend('birdies', 'eagle123');
  let claudeBodies = [], ttsCalls = 0, slow = 0;
  backend.net.handler = (url, o) => {
    if (url.includes('api.anthropic.com')) { claudeBodies.push(JSON.parse(o.payload)); return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: ROAST }] }) }; }
    if (url.includes('text-to-speech')) { ttsCalls++; return { code: 200, bytes: SILENT_MP3 }; }
    return { code: 404, text: '' };
  };
  const br = await chromium.launch();
  const mk = async () => {
    const ctx = await br.newContext(AND);
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('https://script.google.com/**', async r => {
      const res = backend.post(r.request().postData());
      if (slow) await new Promise(f => setTimeout(f, slow));
      await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) });
    });
    await ctx.addInitScript(() => {
      window.__played = []; window.__spoken = []; window.__shared = null;
      HTMLMediaElement.prototype.play = function () { window.__played.push(this.src); setTimeout(() => this.dispatchEvent(new Event('ended')), 400); return Promise.resolve(); };
      HTMLMediaElement.prototype.pause = function () { };
      if (window.speechSynthesis) speechSynthesis.speak = u => { window.__spoken.push({ text: u.text, lang: u.lang, rate: u.rate }); setTimeout(() => u.onend && u.onend(), 300); };
      navigator.canShare = () => true;
      navigator.share = async d => { window.__shared = { title: d.title, text: d.text, file: d.files ? { name: d.files[0].name, type: d.files[0].type, size: d.files[0].size } : null }; };
    });
    const page = await ctx.newPage(); page.errs = [];
    page.on('pageerror', e => page.errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|404/.test(m.text())) page.errs.push(m.text()); });
    return page;
  };
  const toastText = async pg => pg.$eval('#toast', e => e.textContent).catch(() => '');

  // --- A: admin, connected, saves keys from the app
  const pa = await mk();
  await pa.goto(BASE);
  await pa.evaluate(([a, b]) => { localStorage.setItem('gs.rounds', JSON.stringify([a])); localStorage.setItem('gs.round', JSON.stringify(b)); }, [mkRound('seed0', 0), mkRound('cur1', 3)]);
  await pa.goto(BASE + '#sync'); await pa.reload();
  await pa.fill('#su', SCRIPT); await pa.fill('#sk', 'birdies'); await pa.fill('#sa', 'eagle123'); await pa.click('#syncf button.pri');
  await pa.waitForSelector('text=Sign out of admin'); await pa.waitForTimeout(300);
  ok('keys form opens itself when no key is saved', await pa.locator('#keysf').isVisible());
  await pa.fill('#ak', 'not-a-key'); await pa.click('#keysf button.pri'); await pa.waitForTimeout(200);
  ok('rejects something that is not an Anthropic key', /sk-ant-/.test(await toastText(pa)));
  await pa.fill('#ak', 'sk-ant-abc123'); await pa.fill('#ek', 'el-xyz'); await pa.click('#keysf button.pri');
  await pa.waitForSelector('text=Round roast keys'); await pa.waitForTimeout(400);
  await pa.click('text=Round roast keys');
  await pa.screenshot({ path: OUT + '01-keys.png', fullPage: true });
  ok('keys saved in the script, not on the phone', backend.props.ANTHROPIC_API_KEY === 'sk-ant-abc123' && backend.props.ELEVENLABS_API_KEY === 'el-xyz' && !(await pa.evaluate(() => JSON.stringify(localStorage))).includes('sk-ant'));
  ok('form shows both keys saved', (await pa.locator('#keysf >> text=saved').count()) === 2);

  // --- A finishes the round in progress -> roast is made automatically
  await pa.goto(BASE + '#card'); await pa.waitForSelector('table.card');
  slow = 1200;
  await pa.click('text=Finish & save round');
  await pa.waitForSelector('#recap >> text=is writing your roast');
  await pa.screenshot({ path: OUT + '02-writing.png' });
  slow = 0;
  await pa.waitForSelector('[data-a="rplay"]', { timeout: 15000 });
  const f = claudeBodies[0] && JSON.parse(claudeBodies[0].messages[0].content.split('The round, as JSON:\n')[1].split('\n\nWrite the roast.')[0]);
  ok('Claude got the round: all 4 players, skins, money, holes', f && f.players.length === 4 && f.players.every(p => p.gross > 60 && typeof p.skins === 'number' && typeof p.money === 'number') && f.hole_by_hole.length === 18 && f.skins_game.dollars_per_skin === 1,
    f && f.players.map(p => `${p.name} ${p.gross} skins ${p.skins} $${p.money} 3putts ${p.three_putts}`).join(' | '));
  ok('facts include blow-ups and bonus skins', f && f.players.some(p => p.worst_holes.length) && f.players[3].bonus_skins.some(x => /Sandy on 7/.test(x)));
  ok('one Claude call and one voice call', claudeBodies.length === 1 && ttsCalls === 1);
  const rec = await pa.evaluate(() => S.rounds.find(r => r.id === 'cur1').recap);
  ok('round saved with the roast text and audio flag', rec && rec.ai && rec.audio && rec.text === ROAST, rec && rec.narrator);
  await pa.waitForTimeout(300);
  await pa.evaluate(() => document.getElementById('recap').scrollIntoView({ block: 'center' }));
  await pa.screenshot({ path: OUT + '03-roast-ready.png', clip: { x: 0, y: 0, width: 384, height: 832 } });
  ok('transcript hides the [tags]', !(await pa.locator('.rtext').innerText()).includes('['));
  await pa.click('[data-a="rplay"]'); await pa.waitForTimeout(150);
  ok('Listen plays the mp3 from the cache', (await pa.evaluate(() => window.__played.length)) === 1 && /^blob:/.test(await pa.evaluate(() => window.__played[0])));
  ok('button turns into Stop while playing', /Stop/.test(await pa.locator('[data-a="rplay"]').innerText()));
  await pa.waitForTimeout(600);
  ok('back to Listen when it ends', /Listen/.test(await pa.locator('[data-a="rplay"]').innerText()));
  await pa.click('[data-a="rshare"]'); await pa.waitForFunction(() => window.__shared);
  const sh = await pa.evaluate(() => window.__shared);
  ok('Send the audio shares an mp3 file', sh.file && sh.file.type === 'audio/mpeg' && sh.file.size === SILENT_MP3.length && /\.mp3$/.test(sh.file.name), JSON.stringify(sh.file));
  const data = backend.sheets.find(s => s.name === 'Data'), stored = data.rows.find(r => r[0] === 'cur1');
  ok('roast text synced to the sheet with the round', stored && JSON.parse(stored[2]).recap.text === ROAST);
  // another take uses a different narrator
  const first = rec.narrator;
  await pa.click('[data-a="ragain"]'); await pa.click('#modal [data-r="1"]'); await pa.waitForSelector('[data-a="rplay"]', { timeout: 15000 }); await pa.waitForTimeout(200);
  const second = await pa.evaluate(() => S.rounds.find(r => r.id === 'cur1').recap.narrator);
  ok('Another take picks a different narrator', second !== first, first + ' -> ' + second);

  // --- B: viewer joins and listens
  const pb = await mk();
  const invite = await pa.evaluate(() => inviteLink());
  await pb.goto(invite.replace(/^https?:\/\/[^/]+\/?/, BASE)); await pb.click('[data-a="dojoin"]'); await pb.waitForSelector('text=Admin sign-in');
  await pb.goto(BASE + '#card-cur1'); await pb.waitForSelector('[data-a="rplay"]');
  ok('viewer sees Listen but not Another take', (await pb.locator('[data-a="ragain"]').count()) === 0);
  await pb.click('[data-a="rplay"]'); await pb.waitForFunction(() => window.__played.length, null, { timeout: 10000 });
  ok('viewer plays the audio fetched from the sheet', /^blob:/.test(await pb.evaluate(() => window.__played[0])));
  await pb.goto(BASE + '#card-seed0'); await pb.waitForSelector('#recap');
  ok('viewer: round without a roast says so', (await pb.locator('#recap >> text=No roast for this round yet').count()) === 1);
  await pb.evaluate(() => document.getElementById('recap').scrollIntoView({ block: 'center' }));
  await pb.screenshot({ path: OUT + '04-viewer.png' });
  ok('viewer home has no roast setting', (await pb.goto(BASE + '#home').then(() => pb.locator('[data-a="roast"]').count())) === 0);

  // --- C: a phone with no shared history -> built-in joke book + phone voice
  const pc = await mk();
  await pc.goto(BASE); await pc.evaluate(b => localStorage.setItem('gs.round', JSON.stringify(b)), mkRound('solo1', 5)); await pc.reload(); await pc.goto(BASE + '#card');
  await pc.waitForSelector('table.card'); await pc.click('text=Finish & save round');
  await pc.waitForSelector('[data-a="rplay"]', { timeout: 10000 });
  const lr = await pc.evaluate(() => S.rounds.find(r => r.id === 'solo1').recap);
  const words = lr.text.split(/\s+/).length;
  ok('offline roast names every player', names.every(n => new RegExp('\\b' + spokenAs(n) + '\\b', 'i').test(lr.text)), words + ' words');
  ok('offline roast is about 30 seconds long (50-120 words)', words >= 50 && words <= 120, String(words));
  ok('marked as joke book + phone voice', !lr.ai && !lr.audio && (await pc.locator('#recap >> text=built-in joke book').count()) === 1);
  await pc.click('[data-a="rplay"]'); await pc.waitForTimeout(100);
  const sp = await pc.evaluate(() => window.__spoken[0]);
  ok('phone voice reads it with the narrator\'s accent and pace', sp && sp.text === lr.text && /^en-/.test(sp.lang), sp && `${sp.lang} rate ${sp.rate}`);
  console.log('SAMPLE OFFLINE ROAST:', lr.text);
  await pc.evaluate(() => document.getElementById('recap').scrollIntoView({ block: 'center' }));
  await pc.screenshot({ path: OUT + '05-offline.png' });

  // --- D: settings toggle off -> no roast on finish
  await pc.goto(BASE + '#home'); await pc.click('[data-a="roast"][data-v="0"]');
  await pc.evaluate(b => { S.round = b; save('round'); }, mkRound('solo2', 6)); await pc.goto(BASE + '#card'); await pc.click('text=Finish & save round'); await pc.waitForTimeout(800);
  ok('turned off -> no automatic roast, but a Make the roast button', !(await pc.evaluate(() => S.rounds.find(r => r.id === 'solo2').recap)) && (await pc.locator('text=Make the roast').count()) === 1);

  // --- E: admin with no Anthropic key -> joke book, with a hint
  await pa.goto(BASE + '#sync'); await pa.click('text=Round roast keys'); await pa.click('[data-a="clearkeys"]'); await pa.click('#modal [data-r="1"]'); await pa.waitForTimeout(500);
  await pa.evaluate(b => { S.round = b; save('round'); }, mkRound('cur2', 7)); await pa.goto(BASE + '#card'); await pa.click('text=Finish & save round');
  await pa.waitForSelector('[data-a="rplay"]', { timeout: 10000 });
  ok('no key -> built-in roast and a hint to add the key', !(await pa.evaluate(() => S.rounds.find(r => r.id === 'cur2').recap.ai)) && /Anthropic API key/.test(await toastText(pa)), await toastText(pa));

  // deleting the round deletes its audio in the sheet
  await pa.goto(BASE + '#card-cur1'); await pa.click('text=Delete round'); await pa.click('#modal [data-r="1"]'); await pa.waitForTimeout(800);
  ok('deleting a round removes its audio from the sheet', !backend.sheets.find(s => s.name === 'Recaps').rows.some(r => r[0] === 'cur1'));

  for (const c of checks) console.log(c[0], c[1], c[2] ? '· ' + c[2] : '');
  console.log('ERRORS A', pa.errs, 'B', pb.errs, 'C', pc.errs);
  console.log(checks.filter(c => c[0] === 'FAIL').length ? 'SOME FAILED' : 'ALL PASSED');
  await br.close();
})();

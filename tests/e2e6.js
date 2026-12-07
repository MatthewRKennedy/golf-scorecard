// Hole roasts: background 10-second roast after each completed hole, small play button on the next hole.
const { chromium } = require('playwright');
const { makeBackend } = require('./gas-mock.js');
const OUT = __dirname + '/out/v8-';
const SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
const BASE = 'http://localhost:8765/';
const AND = { viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S938U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' };
const pars = [4, 5, 3, 4, 4, 3, 5, 4, 4], hcps = [7, 3, 17, 1, 11, 15, 5, 9, 13];
const names = ['Me', 'Dave', 'Mike', 'Tom'];
const fresh = id => ({ id, courseId: 'way/555', courseName: 'Maple Hollow Golf Club', date: '2026-12-05', tee: 'white',
  holes: pars.map((p, i) => ({ n: i + 1, par: p, hcp: hcps[i], len: 300 })), players: names.map((n, i) => ({ name: n, hcp: String([5, 7, 12, 18][i]), strokes: String([0, 1, 4, 7][i]) })),
  s: names.map(() => pars.map(() => null)), p: names.map(() => pars.map(() => null)), fw: names.map(() => pars.map(() => null)),
  bx: names.map(() => pars.map(() => [])), cur: 0, stats: false, skins: { on: true, net: true, carry: true, birdie: true, types: ['Sandy'], value: '1' }, updated: 1 });
const SILENT_MP3 = Buffer.concat(Array.from({ length: 30 }, () => { const f = Buffer.alloc(417); f[0] = 0xFF; f[1] = 0xFB; f[2] = 0x90; f[3] = 0x64; return f; }));
const HOLE_TEXT = '[sighs] Dave just made a seven on a par four. Lord, he prayed for a miracle and You sent him a shank. Unreal.';
const checks = [];
const ok = (name, cond, extra = '') => { checks.push([cond ? 'PASS' : 'FAIL', name, extra]); };

(async () => {
  const backend = makeBackend('birdies', 'eagle123');
  const claude = [], tts = [];
  let delay = 0;
  backend.net.handler = (url, o) => {
    if (url.includes('api.anthropic.com')) { const b = JSON.parse(o.payload); claude.push(b); return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: /ONE golf hole/.test(b.system) ? HOLE_TEXT : 'Full round roast text.' }] }) }; }
    if (url.includes('text-to-speech')) { tts.push(JSON.parse(o.payload)); return { code: 200, bytes: SILENT_MP3 }; }
    return { code: 404, text: '' };
  };
  const br = await chromium.launch();
  const mk = async () => {
    const ctx = await br.newContext(AND);
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('https://script.google.com/**', async r => {
      const body = r.request().postData(), res = backend.post(body);
      if (delay && /"kind":"hole"/.test(body)) await new Promise(f => setTimeout(f, delay));
      await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) });
    });
    await ctx.addInitScript(() => {
      window.__played = []; window.__spoken = [];
      HTMLMediaElement.prototype.play = function () { window.__played.push(this.src); setTimeout(() => this.dispatchEvent(new Event('ended')), 500); return Promise.resolve(); };
      HTMLMediaElement.prototype.pause = function () { };
      if (window.speechSynthesis) speechSynthesis.speak = u => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 300); };
    });
    const page = await ctx.newPage(); page.errs = [];
    page.on('pageerror', e => page.errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|404/.test(m.text())) page.errs.push(m.text()); });
    return page;
  };
  // score the current hole: everyone par, except one player +diff
  const scoreHole = async (pg, who = -1, diff = 0) => {
    for (let pi = 0; pi < 4; pi++) {
      await pg.click(`[data-a="set"][data-p="${pi}"]`);
      for (let k = 0; k < diff && pi === who; k++) await pg.click(`[data-a="inc"][data-p="${pi}"]`);
    }
  };

  // --- admin phone, keys saved
  const pa = await mk();
  await pa.goto(BASE);
  await pa.evaluate(r => localStorage.setItem('gs.round', JSON.stringify(r)), fresh('h1'));
  await pa.goto(BASE + '#sync'); await pa.reload();
  await pa.fill('#su', SCRIPT); await pa.fill('#sk', 'birdies'); await pa.fill('#sa', 'eagle123'); await pa.click('#syncf button.pri');
  await pa.waitForSelector('text=Sign out of admin');
  await pa.fill('#ak', 'sk-ant-abc'); await pa.fill('#ek', 'el-key'); await pa.click('#keysf button.pri'); await pa.waitForTimeout(500);

  await pa.goto(BASE + '#hole'); await pa.waitForSelector('.holev');
  ok('hole 1: no roast button yet', (await pa.locator('#hrbar .hrbar').count()) === 0);
  await scoreHole(pa, 1, 3); // Dave makes a 7 on the par 4
  delay = 1500;
  await pa.click('[data-a="next"]'); await pa.waitForTimeout(150);
  ok('moving on is instant: on hole 2 straight away', (await pa.evaluate(() => S.round.cur)) === 1);
  ok('hole 2 shows "Hole 1 roast coming…"', /Hole 1 roast coming/.test(await pa.locator('#hrbar').innerText()));
  await pa.screenshot({ path: OUT + '01-coming.png', clip: { x: 0, y: 0, width: 384, height: 520 } });
  await pa.click('[data-a="set"][data-p="0"]'); await pa.click('[data-a="inc"][data-p="0"]');
  ok('scoring works while the roast is written', (await pa.evaluate(() => S.round.s[0][1])) === 6);
  await pa.waitForSelector('[data-a="hplay"]', { timeout: 10000 });
  delay = 0;
  ok('button: "Play hole 1 roast"', /Play hole 1 roast/.test(await pa.locator('[data-a="hplay"]').innerText()));
  await pa.screenshot({ path: OUT + '02-ready.png', clip: { x: 0, y: 0, width: 384, height: 520 } });
  const hb = claude.find(b => /ONE golf hole/.test(b.system)), hf = hb && JSON.parse(hb.messages[0].content.split('as JSON:\n')[1].split('\n\nWrite')[0]);
  ok('Claude got hole 1: Dave 7 (triple bogey), skin result, running totals', hf && hf.hole === 1 && hf.scores[1].score === 7 && /Triple/i.test(hf.scores[1].result) && hf.running_totals.length === 4 && typeof hf.skin === 'string', hf && `${hf.scores[1].result} | skin: ${hf.skin}`);
  ok('hole roast asks for 20-30 words, same model', /20 to 30 words/.test(hb.system) && hb.model === 'claude-opus-5-5');
  ok('voiced by ElevenLabs', tts.length === 1 && tts[0].text.includes('seven'));
  ok('hole audio is kept in the sheet for the group (row <round id>~h0)', (backend.sheets.find(s => s.name === 'Recaps') || { rows: [] }).rows.some(r => /^[^~]+~h0$/.test(String(r[0]))));
  await pa.click('[data-a="hplay"]'); await pa.waitForTimeout(150);
  ok('tap plays the MP3; button shows Stop', (await pa.evaluate(() => window.__played.length)) === 1 && /Stop/.test(await pa.locator('[data-a="hplay"]').innerText()));
  await pa.waitForTimeout(600);
  ok('back to Play when finished', /Play hole 1 roast/.test(await pa.locator('[data-a="hplay"]').innerText()));

  // an unfinished hole makes no roast
  await pa.click('[data-a="set"][data-p="1"]'); // only 2 of 4 scored on hole 2
  await pa.click('[data-a="next"]'); await pa.waitForTimeout(300);
  ok('leaving a half-scored hole: no roast for it', !(await pa.evaluate(() => S.round.hr && S.round.hr[1])) && (await pa.locator('#hrbar .hrbar').count()) === 0);
  // go back, finish hole 2, use the strip to jump ahead
  await pa.click('[data-a="prev"]'); await scoreHole(pa); await pa.click('.strip [data-a="jump"][data-i="3"]'); await pa.waitForTimeout(500);
  ok('jumping from the strip also makes the roast', !!(await pa.evaluate(() => S.round.hr && S.round.hr[1])));
  const narrs = await pa.evaluate(() => Object.values(S.round.hr).map(x => x.narrator));
  ok('same narrator for every hole in the round', new Set(narrs).size === 1, narrs.join(','));

  // phone-voice mode: AI text, no ElevenLabs call, phone reads it
  await pa.goto(BASE + '#home'); await pa.click('[data-a="hroast"][data-v="phone"]');
  await pa.goto(BASE + '#hole'); await pa.waitForSelector('.holev');
  const ttsBefore = tts.length;
  await scoreHole(pa); await pa.click('[data-a="next"]'); await pa.waitForSelector('[data-a="hplay"]', { timeout: 10000 });
  ok('phone-voice mode: no ElevenLabs call', tts.length === ttsBefore && claude[claude.length - 1] && /ONE golf hole/.test(claude[claude.length - 1].system));
  await pa.click('[data-a="hplay"]'); await pa.waitForTimeout(150);
  ok('phone reads it, without the [tags]', (await pa.evaluate(() => window.__spoken[0])) === HOLE_TEXT.replace('[sighs] ', ''));

  // off
  await pa.goto(BASE + '#home'); await pa.click('[data-a="hroast"][data-v="off"]');
  await pa.goto(BASE + '#hole'); await pa.waitForSelector('.holev');
  const cBefore = claude.length;
  await scoreHole(pa); await pa.click('[data-a="next"]'); await pa.waitForTimeout(400);
  ok('off: no roast, no button', claude.length === cBefore && (await pa.locator('#hrbar .hrbar').count()) === 0);

  // last hole -> full round roast only
  await pa.goto(BASE + '#home'); await pa.click('[data-a="hroast"][data-v="ai"]');
  await pa.evaluate(() => { const r = S.round; r.holes.forEach((h, i) => r.players.forEach((_, pi) => { if (r.s[pi][i] == null) r.s[pi][i] = h.par; })); r.cur = r.holes.length - 1; save('round'); });
  await pa.goto(BASE + '#hole'); await pa.waitForSelector('.holev');
  const hBefore = claude.filter(b => /ONE golf hole/.test(b.system)).length;
  await pa.click('[data-a="next"]'); // Finish -> "Finish and save?" -> yes
  await pa.waitForSelector('#modal:not([hidden])'); await pa.click('#modal [data-r="1"]');
  await pa.waitForSelector('[data-a="rplay"]', { timeout: 10000 });
  ok('last hole: no hole roast, the full round roast instead', claude.filter(b => /ONE golf hole/.test(b.system)).length === hBefore && claude.some(b => /30 seconds/.test(b.system)));
  ok('hole roast texts saved with the round', Object.keys(await pa.evaluate(() => S.rounds.find(r => r.id === 'h1').hr)).length >= 3);

  // --- no shared history: joke book + phone voice
  const pc = await mk();
  await pc.goto(BASE); await pc.evaluate(r => localStorage.setItem('gs.round', JSON.stringify(r)), fresh('solo')); await pc.reload(); await pc.goto(BASE + '#hole');
  await pc.waitForSelector('.holev'); await scoreHole(pc, 2, 2); await pc.click('[data-a="next"]');
  await pc.waitForSelector('[data-a="hplay"]', { timeout: 5000 });
  const q = await pc.evaluate(() => S.round.hr[0].text), words = q.split(/\s+/).length;
  ok('offline quip roasts the blow-up, about 10 seconds', /Mike made a 6 on a par 4/.test(q) && words <= 35, `${words} words: ${q}`);
  await pc.click('[data-a="hplay"]'); await pc.waitForTimeout(100);
  ok('offline quip read by the phone', (await pc.evaluate(() => window.__spoken.length)) === 1);
  await pc.screenshot({ path: OUT + '03-offline.png', clip: { x: 0, y: 0, width: 384, height: 520 } });
  // GPS auto-switch path also triggers it
  await pc.evaluate(() => { scoreHoleAll(); function scoreHoleAll() { const r = S.round; r.players.forEach((_, pi) => { r.s[pi][1] = r.holes[1].par; }); } });
  await pc.evaluate(() => { const r = S.round; holeLeft(r, r.cur); });
  await pc.waitForTimeout(200);
  ok('holeLeft hook works from code paths like the GPS switch', !!(await pc.evaluate(() => S.round.hr[1])));

  for (const c of checks) console.log(c[0], c[1], c[2] ? '· ' + c[2] : '');
  console.log('ERRORS A', pa.errs, 'C', pc.errs);
  console.log(checks.filter(c => c[0] === 'FAIL').length ? 'SOME FAILED' : 'ALL PASSED');
  await br.close();
})();

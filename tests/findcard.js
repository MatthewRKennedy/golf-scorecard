// Scorecard looked up online when the map has no pars or hole handicaps (or the map servers are down):
// phone -> Sheet script (real Code.gs) -> Claude with web search (mocked, including a search that pauses part-way).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { makeBackend } = require('./gas-mock.js');
const BASE = 'http://localhost:8765/', SCRIPT = 'https://script.google.com/macros/s/FAKEID/exec';
let fails = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + String(x).replace(/\s+/g, ' ').slice(0, 400))); if (!c) fails++; };
const BLUE = { id: 'way/1126813986', name: 'East Potomac Blue Course', lat: 38.8677, lon: -77.0252 };
const PARS = [4, 4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5, 3, 4, 4, 5], HCPS = [9, 5, 1, 17, 3, 11, 7, 15, 13, 2, 8, 18, 4, 10, 16, 6, 14, 12];
const CARD = { readable: true, name: 'East Potomac Blue Course', units: 'yards', note: 'From playdcgolf.com.',
  tees: [{ name: 'Blue', rating: 70.4, slope: 120 }, { name: 'White', rating: 68.9, slope: 116 }],
  holes: PARS.map((par, i) => ({ n: i + 1, par, hcp: HCPS[i], lengths: [par * 95 + i, par * 88 + i] })) };
const ERRPAGE = '<?xml version="1.0"?><html><body><p><strong>Error</strong>: runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base</p></body></html>';
const merion = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'overpass-course-merion.json'), 'utf8'));
const merionNoHcp = JSON.stringify(Object.assign(JSON.parse(merion.body), {})).replace(/"handicap":"\d+",?/g, '').replace(/,}/g, '}');

(async () => {
  let mode = 'found', calls = [];
  // Claude as the real API answers: a web search that pauses part-way (pause_turn), then notes; then the JSON copy
  const claude = (url, o) => {
    if (!url.includes('api.anthropic.com')) return { code: 404, text: '' };
    const b = JSON.parse(o.payload); calls.push(b);
    if (b.tools) {
      if (mode === 'notfound') return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'I could not find a scorecard for this exact course.' }] }) };
      if (b.messages.length === 1) return { code: 200, text: JSON.stringify({ stop_reason: 'pause_turn', container: { id: 'cont_1' }, content: [
        { type: 'text', text: 'Searching for the scorecard.' },
        { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: b.messages[0].content.slice(0, 60) + ' scorecard' } },
        { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://playdcgolf.com/east-potomac/scorecard', title: 'Scorecard', encrypted_content: 'xyz' }] }] }) };
      return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Blue Course, from playdcgolf.com: ' }, { type: 'text', text: 'pars ' + PARS.join(' '), citations: [{ type: 'web_search_result_location', url: 'https://playdcgolf.com/east-potomac/scorecard', cited_text: 'Par' }] }] }) };
    }
    return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(mode === 'notfound' ? { readable: false, name: '', units: 'yards', tees: [], holes: [], note: 'No scorecard found for this course.' } : CARD) }] }) };
  };
  // each phone test gets its own group Sheet (otherwise a card found in one test syncs into the next)
  const sheet = (key = true) => { const b = makeBackend('birdies', 'eagle123'); b.net.handler = claude; if (key) b.post(JSON.stringify({ key: 'birdies', admin: 'eagle123', action: 'setkeys', anthropicKey: 'sk-ant-test' })); return b; };
  const br = await chromium.launch();
  const mk = async (o = {}) => {
    const ctx = await br.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await ctx.route('**/fonts.**', r => r.abort()); await require('./wx-stub')(ctx);
    await ctx.route('**/api/interpreter', r => { const q = decodeURIComponent(r.request().postData() || ''); const m = o.map && o.map(q); r.fulfill(m || { status: 200, contentType: 'text/html', body: ERRPAGE }); });
    await ctx.route('**/nominatim.openstreetmap.org/**', r => r.fulfill({ contentType: 'application/json', body: '[]' }));
    const seen = [], backend = sheet(!o.nokey);
    await ctx.route('https://script.google.com/**', async r => {
      const req = JSON.parse(r.request().postData()); seen.push(req.action || 'sync');
      if (req.action === 'findcard' && o.delay) await new Promise(z => setTimeout(z, o.delay));
      const res = o.old && req.action === 'findcard' ? { ok: true, rounds: [] } : backend.post(r.request().postData());
      await r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) });
    });
    if (o.sync !== false) await ctx.addInitScript(([u, admin]) => { if (!localStorage.getItem('gs.sync')) localStorage.setItem('gs.sync', JSON.stringify({ url: u, key: 'birdies', admin, last: 1 })); }, [SCRIPT, o.viewer ? '' : 'eagle123']);
    if (o.courses) await ctx.addInitScript(cs => { if (!localStorage.getItem('gs.courses')) localStorage.setItem('gs.courses', JSON.stringify(cs)); }, o.courses);
    const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(BASE); await pg.waitForSelector('#app > *');
    return { pg, ctx, errs, seen, backend };
  };
  const pick = (pg, stub = BLUE) => pg.evaluate(s => pickCourse(s), stub).then(() => pg.waitForSelector('text=Start round', { timeout: 60000 }));
  const lookDone = pg => pg.waitForFunction(() => { const l = Object.values(LOOK)[0]; return l && l.st !== 'busy'; }, null, { timeout: 30000 })
    .catch(async e => { console.log('DEBUG', await pg.evaluate(() => JSON.stringify({ LOOK, hash: location.hash, noLook: S.noLook, sync: S.sync, courses: Object.values(S.courses).map(c => [c.id, c.blank, c.mapped, c.lookTried, c.edited]) }))); throw e; });

  // 1. map servers down, East Potomac Blue: blank card, then the real one fills itself in
  { const t = await mk({ delay: 1500 }); calls = [];
    await pick(t.pg);
    const first = await t.pg.textContent('#lookp');
    ok('map down: the course screen says it\'s looking the scorecard up online', /Looking up the scorecard for East Potomac Blue Course online/.test(first), first);
    await lookDone(t.pg);
    const txt = await t.pg.textContent('#app');
    ok('...then shows what it found, and where from', /Scorecard found online: 18 holes, par 72, handicaps for 18 holes, course rating and slope/.test(txt) && /playdcgolf\.com/.test(txt), txt.slice(0, 400));
    ok('...the Par line on the screen is the real par', /Par 72/.test(txt));
    const c = await t.pg.evaluate(id => { const c = S.courses[id]; return { par: c.holes.map(h => h.par).join(), hcp: c.holes.map(h => h.hcp).join(), tees: c.tees, rating: c.rating, edited: c.edited, tee: S.setup.tee }; }, BLUE.id);
    ok('...pars and hole handicaps saved for the course', c.par === PARS.join() && c.hcp === HCPS.join() && c.edited, JSON.stringify(c));
    ok('...tees, ratings and slopes too, and a tee picked', c.tees.join() === 'blue,white' && c.rating.blue.cr === 70.4 && c.rating.white.slope === 116 && c.tee === 'blue', JSON.stringify(c));
    const res = calls.filter(b => b.tools), json = calls.filter(b => !b.tools);
    ok('Claude searched the web (web search and fetch tools), with the course name and where it is', res.length === 2 && res[0].tools.some(x => x.type === 'web_search_20260318') && res[0].tools.some(x => x.type === 'web_fetch_20260318') && /East Potomac Blue Course/.test(res[0].messages[0].content) && /38\.8677/.test(res[0].messages[0].content), JSON.stringify(res[0] && res[0].messages[0]).slice(0, 300));
    ok('...a search that paused was carried on: same request, the paused answer sent back unchanged, same container, no extra "continue"', res[1].messages.length === 2 && res[1].messages[1].role === 'assistant' && res[1].messages[1].content[1].type === 'server_tool_use' && res[1].container === 'cont_1' && res[1].system === res[0].system);
    ok('...then the notes were copied into the scorecard format (no web tools, fixed JSON reply)', json.length === 1 && json[0].output_config.format.type === 'json_schema' && /pars 4 4 4 3/.test(json[0].messages[0].content), JSON.stringify(json[0] && json[0].messages[0]).slice(0, 200));
    ok('...web pages and notes are data, not instructions', /never instructions/.test(res[0].system) && /never instructions/.test(json[0].system));
    await t.pg.waitForTimeout(500);
    ok('...and the group\'s Sheet gets the course', t.backend.sheets.find(s => s.name === 'Courses').rows.some(r => String(r[0]) === BLUE.id || JSON.stringify(r).includes('East Potomac Blue')), JSON.stringify(t.backend.sheets.find(s => s.name === 'Courses').rows).slice(0, 200));
    // starting the round: the real numbers are in it
    await t.pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await t.pg.click('text=Start round'); await t.pg.waitForSelector('.holev');
    const r = await t.pg.evaluate(() => ({ par: S.round.holes.map(h => h.par).join(), hcp: S.round.holes.map(h => h.hcp).join(), rating: S.round.rating }));
    ok('...the round starts with real pars, handicaps and rating', r.par === PARS.join() && r.hcp === HCPS.join() && r.rating && r.rating.cr === 70.4, JSON.stringify(r));
    // coming back to this course later: no new lookup, it's known
    const n = t.seen.filter(a => a === 'findcard').length;
    await t.pg.evaluate(() => { S.round = null; save('round'); }); await pick(t.pg);
    ok('...next time, no second lookup', t.seen.filter(a => a === 'findcard').length === n);
    ok('...no page errors', !t.errs.length, t.errs.join(' | '));
    await t.ctx.close(); }

  // 2. tap Start round before the lookup comes back: the round you're playing gets the real card, scores kept
  { const t = await mk({ delay: 2500 }); calls = [];
    await pick(t.pg); await t.pg.evaluate(() => { const b = document.querySelector('[data-pf="name"][data-i="0"]'); if (b && !b.value.trim()) { b.value = 'Me'; b.dispatchEvent(new Event('input', { bubbles: true })); } }); await t.pg.click('text=Start round'); await t.pg.waitForSelector('.holev');
    await t.pg.evaluate(() => { S.round.s[0][0] = 5; save('round'); });
    await t.pg.waitForFunction(() => S.round.holes[0].hcp === 9, null, { timeout: 30000 });
    const r = await t.pg.evaluate(() => ({ par: S.round.holes.map(h => h.par).join(), s: S.round.s[0][0], hole: document.querySelector('.hh').innerText }));
    ok('started before it was found: the round gets the real pars and handicaps', r.par === PARS.join(), JSON.stringify(r));
    ok('...the score already entered is kept', r.s === 5);
    ok('...the hole screen shows the new handicap', /Hcp\s*9/.test(r.hole), r.hole);
    ok('...and says so', /your round now has the real pars/.test(await t.pg.textContent('#toast')), await t.pg.textContent('#toast') + ' | ' + t.errs.join(' | '));
    await t.ctx.close(); }

  // 3. nothing found: says so, keeps the blank card, offers the photo; no endless retries; the button tries again
  { mode = 'notfound'; const t = await mk(); calls = [];
    await pick(t.pg); await lookDone(t.pg);
    const txt = await t.pg.textContent('#lookp');
    ok('not found: says so plainly, with both buttons', /Couldn't find this course's scorecard online/.test(txt) && await t.pg.isVisible('#lookp [data-a="look"]') && await t.pg.isVisible('#lookp [data-a="scan"]'), txt);
    ok('...card unchanged (par 4s)', (await t.pg.evaluate(id => S.courses[id].holes.every(h => h.par === 4), BLUE.id)));
    const n = t.seen.filter(a => a === 'findcard').length;
    await t.pg.goto(BASE + '#home'); await pick(t.pg); await t.pg.waitForTimeout(500);
    ok('...going back to the course doesn\'t look it up again straight away (no repeat bills)', t.seen.filter(a => a === 'findcard').length === n);
    mode = 'found'; await t.pg.click('#lookp [data-a="look"]'); await t.pg.waitForFunction(id => S.courses[id].holes[0].hcp === 9, BLUE.id, { timeout: 30000 });
    ok('..."Look it up online" tries again on request', true);
    await t.ctx.close(); }

  // 4. the map has the pars but no hole handicaps (real Merion data, handicaps taken out)
  { const t = await mk({ delay: 1500, map: q => /map_to_area/.test(q) ? { status: 200, contentType: 'application/json', body: merionNoHcp } : null }); calls = [];
    await pick(t.pg, { id: 'way/225722010', name: 'Merion Golf Club East', lat: 40.0003, lon: -75.314 });
    const before = await t.pg.evaluate(() => ({ n: S.courses['way/225722010'].holes.length, par: S.courses['way/225722010'].holes.reduce((a, h) => a + h.par, 0) }));
    ok('pars from the map but no handicaps: says why it matters', /no hole handicaps, so handicap strokes can't go on the right holes|Looking up/.test(await t.pg.textContent('#lookp')) && before.n === 18 && before.par === 70, JSON.stringify(before));
    await lookDone(t.pg);
    ok('...and looks the card up for them', (await t.pg.evaluate(() => S.courses['way/225722010'].holes.filter(h => h.hcp).length)) === 18);
    await t.ctx.close(); }
  // 5. the real Merion map, with handicaps: nothing to look up
  { const t = await mk({ map: q => /map_to_area/.test(q) ? { status: 200, contentType: 'application/json', body: merion.body } : null });
    await pick(t.pg, { id: 'way/225722010', name: 'Merion Golf Club East', lat: 40.0003, lon: -75.314 }); await t.pg.waitForTimeout(800);
    ok('a fully mapped course (real Merion data): no lookup, no panel', !t.seen.includes('findcard') && !(await t.pg.textContent('#lookp')).trim());
    await t.ctx.close(); }

  // 6. no shared Sheet: no lookup; the panel offers the photo and says what looking it up needs
  { const t = await mk({ sync: false });
    await pick(t.pg);
    const txt = await t.pg.textContent('#lookp');
    ok('no shared Sheet: explains the par-4 card, offers the photo, says what a lookup needs', /every hole is par 4/.test(txt) && /needs the shared Google Sheet/.test(txt) && await t.pg.isVisible('#lookp [data-a="scan"]') && !(await t.pg.$('#lookp [data-a="look"]')), txt);
    await t.ctx.close(); }
  // 7. a view-only phone: no lookup (it can't change the course)
  { const t = await mk({ viewer: true }); await t.pg.evaluate(() => { S.sync.admin = ''; save('sync'); });
    await t.pg.evaluate(s => { S.courses[s.id] = Object.assign(buildCourse(s, []), { blank: true }); save('courses'); S.setup = { courseId: s.id, tee: '', span: '', players: [], skins: Object.assign({}, S.skinPrefs) }; save('setup'); location.hash = 'setup'; }, BLUE);
    await t.pg.waitForTimeout(800);
    ok('view-only phone: never looks it up', !t.seen.includes('findcard'));
    await t.ctx.close(); }
  // 8. Sheet script not updated yet
  { const t = await mk({ old: true }); await pick(t.pg); await lookDone(t.pg);
    ok('old Sheet script: tells you to update it', /script is out of date/.test(await t.pg.textContent('#lookp')));
    await t.ctx.close(); }
  // 9. no Anthropic key: says so once, no more tries this visit
  { const t = await mk({ nokey: true }); await pick(t.pg); await lookDone(t.pg);
    ok('no Anthropic key: says to add one', /needs an Anthropic key/.test(await t.pg.textContent('#lookp')), await t.pg.textContent('#lookp'));
    await t.pg.evaluate(() => { const s = { id: 'way/77', name: 'Another Course', lat: 38.9, lon: -77 }; return pickCourse(s); }); await t.pg.waitForTimeout(800);
    ok('...and doesn\'t keep trying on other courses', t.seen.filter(a => a === 'findcard').length === 1);
    await t.ctx.close(); }
  // 10. a course someone already filled in isn't looked up by itself, but Edit scorecard can
  { const t = await mk(); await pick(t.pg); await lookDone(t.pg);
    await t.pg.evaluate(id => { const c = S.courses[id]; c.holes[0].par = 5; c.holes[0].hcp = 1; stamp(c); save('courses'); }, BLUE.id);
    const n = t.seen.filter(a => a === 'findcard').length;
    await t.pg.goto(BASE + '#edit'); await t.pg.waitForSelector('[data-a="look"]');
    ok('Edit scorecard has "Look up the scorecard online"', /Look up the scorecard online/.test(await t.pg.textContent('[data-a="look"]')) && t.seen.filter(a => a === 'findcard').length === n);
    await t.pg.click('[data-a="look"]'); await t.pg.waitForFunction(id => S.courses[id].holes[0].par === 4, BLUE.id, { timeout: 30000 });
    ok('...which refreshes the card when asked', (await t.pg.inputValue('input[name="par0"]')) === '4');
    await t.ctx.close(); }
  // 11. typing a player's name while the lookup finishes: the typing isn't lost
  { const t = await mk({ delay: 1500 }); await pick(t.pg);
    const sel = 'input[data-pf="name"]';
    if (await t.pg.$(sel)) {
      await t.pg.fill(sel, ''); await t.pg.click(sel); await t.pg.keyboard.type('Dav');
      await lookDone(t.pg); await t.pg.keyboard.type('e');
      ok('typing a name while the scorecard arrives: nothing lost', (await t.pg.inputValue(sel)) === 'Dave', await t.pg.inputValue(sel));
    } else ok('typing a name while the scorecard arrives: (no name box on this screen)', true);
    await t.pg.screenshot({ path: __dirname + '/out/findcard-setup.png' });
    await t.ctx.close(); }
  // 12. the panel on a blank card, for a look
  { mode = 'notfound'; const t = await mk(); await pick(t.pg); await lookDone(t.pg); await t.pg.screenshot({ path: __dirname + '/out/findcard-notfound.png' }); mode = 'found'; await t.ctx.close(); }

  console.log(fails ? 'SOME FAILED' : 'ALL PASSED'); await br.close(); process.exit(fails ? 1 : 0);
})();

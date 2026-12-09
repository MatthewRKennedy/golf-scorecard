'use strict';
/* Round roast: an uncensored ~30-second spoken recap of a finished round.
   With shared history and the admin's keys, Claude writes it and ElevenLabs voices it (via google-sheet/Code.gs);
   otherwise a built-in joke writer and the phone's own voice stand in. */

const NARRATORS = {
  commentator: { name: 'Hushed golf commentator', lang: 'en-GB', rate: 0.92, pitch: 0.9 },
  shockjock: { name: 'Shock-jock radio host', lang: 'en-US', rate: 1.12, pitch: 1.05 },
  trailer: { name: 'Movie-trailer voice', lang: 'en-US', rate: 0.85, pitch: 0.6 },
  sergeant: { name: 'Disgusted drill sergeant', lang: 'en-US', rate: 1.05, pitch: 0.8 },
  preacher: { name: 'Televangelist', lang: 'en-US', rate: 0.97, pitch: 0.95 },
};
const RC = { busy: {}, playing: null, audio: null, cacheName: 'scorecard-recaps' };
const roastOn = () => S.settings.roast !== false;
const narrOf = id => Object.prototype.hasOwnProperty.call(NARRATORS, id) ? NARRATORS[id] : NARRATORS.commentator;
const narrName = id => narrOf(id).name;
// Words for the writers: "Me" (the app's default name) is the scorekeeper; "an 8", "an 11"; "three men"; "12 bucks".
const spoken = n => /^me$/i.test(String(n).trim()) ? 'the scorekeeper' : String(n);
const an = n => (/^(8|11|18)(\d\d)?$/.test(String(n)) || /^8\d$/.test(String(n)) ? 'an ' : 'a ') + n;
const NUMW = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const crew = (n, w = 'men') => (NUMW[n] || n) + ' ' + (n === 1 ? w.replace(/men$/, 'man').replace(/s$/, '') : w);
const bucks = m => { const a = Math.abs(m); return (a % 1 ? a.toFixed(2) : String(a)) + (a === 1 ? ' buck' : ' bucks'); };
const capFirst = t => t.replace(/(^|[.!?]\s+)the scorekeeper/g, (m, p) => p + 'The scorekeeper');
// The short bio the group wrote for a player (Players → the player → About), following renames. '' when none.
function bioOf(name) {
  let p = S.roster.find(x => x.key === pkey(name));
  for (let k = 0; k < 6 && p && p.removed && p.into; k++) { const into = p.into; p = S.roster.find(x => x.key === into); }
  return p && typeof p.bio === 'string' ? p.bio.trim().slice(0, BIO_MAX) : '';
}
const anWord = w => (/^[aeiou]/i.test(w) ? 'an ' : 'a ') + w;
const JOBS = 'lawyer|attorney|doctor|surgeon|dentist|accountant|teacher|professor|cop|police officer|contractor|builder|engineer|banker|salesman|pilot|nurse|firefighter|plumber|electrician|realtor|mechanic|farmer|pastor|preacher|priest|chef|consultant|programmer|developer|manager|financial advisor|insurance agent|truck driver|trucker|architect|pharmacist|judge|coach';
// After everyone has had a line: up to two more, from the bios of players whose line wasn't about their bio.
function bioExtras(ps, lines, bioUsed) {
  ps.filter(p => p.bio && !bioUsed.has(p.name)).slice(0, 2).forEach(p => { const j = bioJokes(p.name, p.bio); if (j.length) { bioUsed.add(p.name); lines.push(pickOne(j)); } });
}
// The built-in joke book can't read a bio like the AI can, so it picks out a few things: age, retired, job, grandkids, divorced.
function bioJokes(n, bio) {
  const b = String(bio || ''), out = [];
  const age = (b.match(/\b(\d{2})[\s-]*(?:years?[\s-]*old|yrs?[\s-]*old|y\/?o)\b/i) || b.match(/\baged?\s*:?\s*(\d{2})\b/i) || b.match(/(?:^|,)\s*(\d{2})\s*(?=,|$)/) || [])[1];
  if (age && +age >= 18) out.push(pickOne([`${n} is ${age} years old. That's ${age} years of practice, and this is what it looks like.`, `${n}, ${age} years on this earth and you still play like you found the clubs this morning.`, `${n} is ${age}. At this rate he'll break a hundred at his own funeral.`]));
  const retired = /\bretired\b/i.test(b);
  if (retired) out.push(pickOne([`${n} is retired. All the time in the world to practise, and this is the best he can do.`, `${n} is retired and golfs five days a week. Imagine being this bad at your only job.`]));
  const job = (b.match(new RegExp('\\b(' + JOBS + ')s?\\b', 'i')) || [])[1];
  if (job) out.push(retired ? `${n} used to be ${anWord(job.toLowerCase())}. God help his old clients if he worked the way he putts.` : pickOne([`${n} is ${anWord(job.toLowerCase())}. God help his clients if he works the way he putts.`, `${n} is ${anWord(job.toLowerCase())}, so at least somebody pays him to do something. It sure as hell isn't golf.`]));
  if (/\bgrand(?:kids?|children|sons?|daughters?|father|pa|dad)\b/i.test(b)) out.push(`${n} has grandkids, and every one of them could beat him. Even the baby.`);
  if (/\bdivorced\b/i.test(b)) out.push(`${n} is divorced. After watching him putt, we understand.`);
  return out;
}

// A different narrator from the last two rounds.
function pickNarrator() {
  const last = S.settings.narr || [], ids = Object.keys(NARRATORS).filter(id => !last.includes(id));
  const id = ids[Math.floor(Math.random() * ids.length)];
  S.settings.narr = [id, ...last].slice(0, 2); save('settings');
  return id;
}

/* ---------- what happened, for the writer ---------- */
function roundFacts(r) {
  const SK = skinsOn(r) ? skinsCalc(r) : null, k = r.skins || {};
  const val = amt(k.value);
  const name = pi => spoken(r.players[pi].name), rcs = r.players.map((_, pi) => recv(r, pi));
  const players = r.players.map((p, pi) => {
    const t = totals(r, pi), st = statTotals(r, pi), rc = recv(r, pi), holes = [];
    const c = { eagles_or_better: 0, birdies: 0, pars: 0, bogeys: 0, double_bogeys: 0, triple_or_worse: 0 };
    r.holes.forEach((h, i) => {
      const v = r.s[pi][i]; if (v == null) return;
      const d = v - h.par; holes.push({ hole: h.n, par: h.par, score: v, d });
      c[d <= -2 ? 'eagles_or_better' : d === -1 ? 'birdies' : d === 0 ? 'pars' : d === 1 ? 'bogeys' : d === 2 ? 'double_bogeys' : 'triple_or_worse']++;
    });
    const o = { name: spoken(p.name), holes_played: t.thru, gross: t.thru ? t.g : null, to_par: t.thru ? t.toPar : null, ...c,
      worst_holes: holes.filter(x => x.d >= 2).sort((a, b) => b.d - a.d).slice(0, 3).map(({ d, ...x }) => x),
      best_holes: holes.filter(x => x.d <= -1).map(({ d, ...x }) => x) };
    if (hasNet(p)) Object.assign(o, { strokes_received: rc.reduce((a, b) => a + b, 0), net: t.net, net_to_par: t.netToPar });
    if (SK) Object.assign(o, { skins: SK.total[pi], skins_from_holes: SK.won[pi], bonus_skins: SK.tags[pi].map(x => `${x.t}${x.x > 1 ? ' x' + x.x : ''} on ${x.n}`), money: SK.money ? SK.money[pi] : undefined });
    if (r.stats && st.pHoles) Object.assign(o, { putts: st.putts, three_putts: r.p[pi].filter(v => v != null && v >= 3).length });
    if (r.stats && st.firN) o.fairways = `${st.fir} of ${st.firN}`;
    if (r.stats && st.girN) o.greens_in_regulation = `${st.gir} of ${st.girN}`;
    const bio = bioOf(p.name); if (bio) o.bio = bio;
    return o;
  });
  const hole_by_hole = r.holes.map((h, i) => {
    // skins are decided after strokes, so the writer sees who got one here
    const o = { hole: h.n, par: h.par, scores: r.players.map((p, pi) => Object.assign({ name: name(pi), score: r.s[pi][i] }, rcs[pi][i] ? { strokes_received: rcs[pi][i], net: r.s[pi][i] == null ? null : r.s[pi][i] - rcs[pi][i] } : {})) };
    if (SK) { const x = SK.hole[i]; o.skin = x.st === 'won' ? `${name(x.p)} won ${sk(x.worth)}${x.carried ? ` (${x.carried} carried in)` : ''}` : x.st === 'tie' ? (k.carry ? `tied, ${sk(x.worth)} carried over` : 'tied, no skin') : 'not finished'; }
    return o;
  });
  const f = { course: r.courseName, date: r.date, holes: r.holes.length, par: r.holes.reduce((a, h) => a + h.par, 0), players, hole_by_hole };
  if (r.wx) f.weather = wxFacts(r.wx);
  if (sideOn(r)) { f.side_bets = sideSummary(r); const m = roundMoney(r); players.forEach((o, pi) => { o.money_all_bets = m[pi]; }); }
  const pay = settleLines(r); if (pay.length) f.settle_up = pay;
  if (SK) {
    const big = SK.hole.map((x, i) => ({ x, i })).filter(o => o.x.st === 'won').sort((a, b) => b.x.worth - a.x.worth)[0];
    f.skins_game = { dollars_per_skin: val || 'played for pride', ties_carry_over: !!k.carry, birdie_bonus: !!k.birdie,
      biggest_pot: big && big.x.worth > 1 ? `${name(big.x.p)} won ${sk(big.x.worth)} on hole ${r.holes[big.i].n}` : undefined,
      skins_never_won: SK.carry || undefined };
  }
  return f;
}

/* ---------- built-in writer, for when there's no AI ---------- */
const INTRO = {
  commentator: ["Good evening, and welcome back to what can only loosely be described as golf.", "Ah, the course is quiet now. The crime scene has been taped off.",
    "One rarely sees golf like this. One rarely wants to.", "A gentle breeze, immaculate greens, and four men determined to ruin both.",
    "The members have asked me to keep my voice down. Frankly, I'd rather not speak of it at all.", "History will remember today. Mostly as a warning."],
  shockjock: ["OH MY GOD, callers, you will NOT believe the shitshow I just watched.", "We are LIVE and I need a drink after this fucking round.",
    "Phone lines are melting, people, because THIS round was a goddamn war crime.", "I've been doing this show for twenty years and I have never been this angry at golf.",
    "Buckle up, degenerates, it's roast time and nobody's walking away clean.", "Somebody get me a bucket, because I just watched eighteen holes of pure vomit."],
  trailer: ["In a world where four men thought they could play golf...", "This summer. One golf course. No fucking mercy.",
    "They came for a relaxing round. They left with nothing but shame.", "Based on a true story. Unfortunately.",
    "From the studio that brought you every other disaster film... comes the worst one yet.", "Eighteen holes. Countless crimes. Zero survivors."],
  sergeant: ["Listen up, maggots.", "I have seen some sorry-ass golf, ladies, but today was a new low.",
    "Attention! Eyes front! I've read the scorecard and I'm ashamed of every one of you.", "In thirty years of service I have never seen a unit this fucking useless.",
    "Stand up straight, you pathetic hackers, the after-action report is in.", "Somebody explain to me what the hell I just watched out there."],
  preacher: ["Brothers, let us pray. Because Lord knows nothing else worked out there.", "Hallelujah, sinners! The Lord saw every single shot today. He's still not over it.",
    "Open your hymnals to the book of Bogeys, chapter eighteen.", "The Lord giveth pars, brothers, and today the Lord tooketh them all the hell away.",
    "Gather round, congregation, for I have witnessed the devil's own golf.", "Can I get a witness? Because nobody else wanted to watch that round."],
};
const OUTRO = {
  commentator: ["Back to the clubhouse, where these gentlemen will drink to forget.", "Truly, a round the members will be discussing in hushed, disgusted tones.",
    "And with that, I shall retire to the bar. Heavily.", "Thank you for watching. Do try to forget it.", "Golf, ladies and gentlemen. Allegedly."],
  shockjock: ["Lines are open. God help us all.", "That's the show. Somebody check on these idiots.", "I need a vacation after that. Back after the break.",
    "Burn the tape. Burn the clubs. Burn it all.", "And that's why I drink, people. Goodnight."],
  trailer: ["Rated R. For Really bad golf.", "Coming soon to a driving range near you. They need it.", "Not suitable for children. Or golfers.",
    "No refunds.", "The sequel is next week. Nobody asked for it."],
  sergeant: ["Now drop and give me twenty. Strokes. You're good at those.", "Dismissed. Get out of my sight.", "Range at oh-six-hundred. All of you. Every day. Forever.",
    "You make me sick. Same time next week.", "That is all, maggots. Pray I don't see that again."],
  preacher: ["Can I get an amen? And can the losers get their wallets out?", "Go in peace, and for the love of God, take a lesson.",
    "The collection plate is coming round. Losers pay first.", "Repent, brothers. And buy the beers.", "Amen, and may the Lord have mercy on your short game."],
};
// a different opening and sign-off from the last few, so the joke book doesn't keep starting the same way
function pickFresh(list, key) {
  const seen = (S.settings.fresh && S.settings.fresh[key]) || [], left = list.filter(x => !seen.includes(x));
  const x = pickOne(left.length ? left : list);
  S.settings.fresh = Object.assign({}, S.settings.fresh, { [key]: [x, ...seen].slice(0, Math.max(1, list.length - 1)) }); save('settings');
  return x;
}
const pickOne = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { const o = a.slice(); for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; };
const nth = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
function localRoast(f, narr) {
  const ps = f.players.filter(p => p.gross != null), cand = [];
  const say = (who, text) => cand.push({ who: who[0], text });
  const by = (key, dir = 1) => ps.slice().sort((a, b) => dir * ((a[key] ?? 0) - (b[key] ?? 0)));
  // only players who finished the same number of holes are ranked against each other
  const most = Math.max(0, ...ps.map(p => p.holes_played)), full = ps.filter(p => p.holes_played === most);
  if (ps.length === 1) { const p = ps[0]; say([p.name], `${p.name} played alone and shot ${p.gross}. Even his imaginary friends wouldn't join him.`); }
  else if (full.length) {
    const g = full.map(p => p.gross), lo = Math.min(...g), hi = Math.max(...g), los = full.filter(p => p.gross === lo), his = full.filter(p => p.gross === hi);
    if (los.length === 1) say([los[0].name], pickOne([`${los[0].name} shot ${los[0].gross}, the best of a deeply shitty bunch.`, `Low man ${los[0].name} with ${los[0].gross}. Don't let it go to your head, it's not saying much.`]));
    else if (los.length < full.length) say([los[0].name], `${los.map(p => p.name).join(' and ')} tied for low with ${lo}. Congratulations on being the least bad.`);
    else say([los[0].name], `Everybody shot ${lo}. A perfect tie. Perfectly mediocre.`);
    if (hi !== lo && his.length === 1) say([his[0].name], pickOne([`${his[0].name} shot ${hi}. Somewhere a bowling alley is missing its best customer.`, `${his[0].name} carded ${an(hi)}, which isn't a golf score, it's a fucking area code.`]));
  }
  if (ps.length) {
    const w = ps.flatMap(p => p.worst_holes.map(h => ({ p, h }))).sort((a, b) => (b.h.score - b.h.par) - (a.h.score - a.h.par))[0];
    if (w) say([w.p.name], pickOne([`${w.p.name} made ${an(w.h.score)} on the par ${w.h.par} ${nth(w.h.hole)}. Even Jesus looked away.`, `Hole ${w.h.hole}: ${w.p.name} took ${w.h.score} shots on a par ${w.h.par}. I've seen better decisions at a bachelor party.`]));
    const b = ps.find(p => p.best_holes.length);
    if (b) { const x = b.best_holes[0]; say([b.name], `${b.name} made ${x.score === 1 ? 'a fucking hole in one' : x.score - x.par <= -2 ? 'a god damn eagle' : 'a birdie'} on ${x.hole}. Even a blind squirrel finds a nut.`); }
    const tp = by('three_putts', -1)[0];
    if (tp && tp.three_putts >= 2) say([tp.name], `${tp.name} three-putted ${tp.three_putts} times. The hole isn't going to move, dumbass.`);
  }
  if (f.skins_game) {
    const top = by('skins', -1)[0], mo = ps.filter(p => p.money != null).sort((a, b) => a.money - b.money)[0];
    if (top && top.skins) say([top.name], pickOne([`${top.name} took ${sk(top.skins)} and will be insufferable about it until Christmas.`, `${top.name} grabbed ${sk(top.skins)} like a raccoon in a dumpster.`]));
    if (mo && mo.money < 0) say([mo.name], `${mo.name} paid out ${bucks(mo.money)}. That's not golf, that's a fucking charitable donation.`);
  }
  ps.forEach(p => { if (p.bio) { const j = bioJokes(p.name, p.bio); if (j.length) say([p.name], pickOne(j)); } });
  if (f.weather && ps.length) { const v = full.length ? full.slice().sort((a, b) => b.gross - a.gross)[0] : ps[0], j = wxJokes(wxBack(f.weather), v.name); if (j.length) cand.splice(1, 0, { who: v.name, text: pickOne(j) }); }
  // spread it around: everyone gets roasted, nobody gets more than two jokes, about 30 seconds in all
  const lines = [], count = dict();
  const take = c => { lines.push(c.text); count[c.who] = (count[c.who] || 0) + 1; };
  ps.forEach(p => { const c = cand.find(x => x.who === p.name); if (c) { take(c); c.used = true; } });
  cand.forEach(c => { if (!c.used && lines.length < 6 && (count[c.who] || 0) < 2) take(c); });
  const filler = shuffle([n => `${n}, you were also there. Allegedly.`, n => `And ${n}? Nobody will remember your round, and that's the nicest thing I can say.`,
    n => `${n} showed up, swung a lot, and left. A ghost with a golf bag.`, n => `${n}, we'd roast you, but there was nothing to work with.`, n => `${n} was there too, quietly making everyone else look good.`]);
  ps.forEach((p, i) => { if (!count[p.name]) take({ who: p.name, text: filler[i % filler.length](p.name) }); });
  const nk = INTRO[narr] ? narr : 'commentator';
  return capFirst([pickFresh(INTRO[nk], 'in-' + nk).replace('four men', crew(ps.length)), ...lines, pickFresh(OUTRO[nk], 'out-' + nk)].join(' '));
}

/* ---------- making one ---------- */
async function makeRecap(r, fresh) {
  if (!r || RC.busy[r.id]) return;
  const narr = pickNarrator(), id = r.id;
  RC.busy[id] = narr; recapRefresh(id);
  let rec = null, note = '';
  const at = Date.now();
  if (S.sync.url && S.sync.admin && navigator.onLine !== false) {
    try {
      const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recap', admin: S.sync.admin, id, narrator: narr, facts: roundFacts(r) }, 150000);
      rec = { text: j.text, narrator: j.narrator, ai: true, audio: !!j.audio, at };
      if (j.audio) await cacheAudio(takeKey(id, at), j.audio);
      if (j.voiceError) note = 'No AI voice this time (' + j.voiceError + '), so your phone reads it.';
    } catch (e) {
      note = e.code === 'nokey' ? 'Add an Anthropic API key under Shared history → Admin for AI-written roasts. This one is from the built-in joke book.'
        : 'The AI roast didn\'t work (' + e.message + '), so here\'s one from the built-in joke book.';
    }
  } else note = S.sync.url ? '' : 'AI-written roasts need Shared history set up with an Anthropic key. This one is from the built-in joke book.';
  if (!rec) rec = { text: localRoast(roundFacts(r), narr), narrator: narr, ai: false, audio: false, at };
  delete RC.busy[id];
  // the round as it is now (a sync or a reopen can have replaced the object this started with); gone if it was deleted
  const live = (S.round && S.round.id === id && S.round) || S.rounds.find(x => x.id === id);
  if (!live) return recapRefresh(id);
  live.recap = rec; stamp(live);
  if (live === S.round) save('round');
  else { if (S.sync.url && !S.outbox.includes(id)) S.outbox.push(id); save('rounds', 'outbox'); syncNow(true); }
  if (note) toast(note);
  recapRefresh(id);
  if (fresh) bump0();
}
const bump0 = () => { if (navigator.vibrate) try { navigator.vibrate([30, 60, 30]); } catch (e) { } };

/* ---------- audio ---------- */
const audioKey = id => new URL('recap/' + encodeURIComponent(id) + '.mp3', location.href).href;
async function cacheAudio(id, b64) {
  const bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const blob = new Blob([u], { type: 'audio/mpeg' });
  try { const c = await caches.open(RC.cacheName); await c.put(audioKey(id), new Response(blob, { headers: { 'content-type': 'audio/mpeg' } })); } catch (e) { RC.mem = RC.mem || {}; RC.mem[id] = blob; }
  return blob;
}
async function cachedBlob(key) {
  if (RC.mem && RC.mem[key]) return RC.mem[key];
  try { const c = await caches.open(RC.cacheName), hit = await c.match(audioKey(key)); if (hit) return await hit.blob(); } catch (e) { }
  return null;
}
const takeKey = (id, at) => id + '@' + (at || 0);
// A roast's recording: from this phone if it's been played here before, otherwise from the group's sheet (id is the
// sheet's row: the round id, "<round id>~h3", "<round id>~pre" or "season~2026"). Null means the phone reads it out.
async function sheetClip(id, key, rec) {
  const hit = await cachedBlob(key);
  if (hit) return hit;
  if (!rec || !rec.audio || !S.sync.url) return null;
  try {
    const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recapaudio', admin: S.sync.admin || undefined, id }, 60000);
    // the sheet keeps only the latest take: if it's a different one, sync first so the words match
    if (!j.audio || (j.text && j.text !== rec.text)) return null;
    return await cacheAudio(key, j.audio);
  } catch (e) { return null; }
}
const audioBlob = r => r.recap ? sheetClip(r.id, takeKey(r.id, r.recap.at), r.recap) : Promise.resolve(null);
const refreshKey = key => { const k = String(key); if (k.startsWith('season~')) return seasonRefresh(); if (k.includes('~')) { holeBarRefresh(); return clipsRefresh(k.split('~')[0]); } recapRefresh(k); };
function stopRecap() {
  RC.tok = null; // anything still loading for the last tap is dropped when it arrives
  if (RC.audio) { RC.audio.pause(); RC.audio = null; }
  if (window.speechSynthesis) speechSynthesis.cancel();
  const was = RC.playing || RC.loading; RC.playing = null; RC.loading = null; if (was) refreshKey(was);
}
const playRecap = r => playClip(r.id, r.recap, () => audioBlob(r));
// Play a roast: its MP3 if there is one, otherwise the phone reads the text. Tapping again stops it.
async function playClip(key, rec, getBlob) {
  if (RC.playing === key) return stopRecap();
  stopRecap(); const tok = RC.tok = {}; RC.playing = key; RC.loading = key; refreshKey(key);
  const blob = rec.audio ? await getBlob() : null;
  if (RC.tok !== tok) return; // stopped, or another tap started something newer, while this loaded
  RC.loading = null;
  const done = () => { if (RC.tok === tok) { RC.playing = null; RC.audio = null; RC.tok = null; refreshKey(key); } };
  if (blob) {
    const a = RC.audio = new Audio(URL.createObjectURL(blob));
    a.onended = done;
    a.onerror = () => { if (RC.audio === a) { RC.audio = null; speakText(rec, done); } }; // unplayable file: the phone reads it instead
    try { await a.play(); } catch (e) { if (e.name === 'NotAllowedError') { done(); toast('Tap again to play'); } }
  } else speakText(rec, done);
  refreshKey(key);
}
function speakText(rec, done) {
  if (!window.speechSynthesis) { done(); return toast('This phone can\'t read text aloud'); }
  const n = narrOf(rec.narrator), u = new SpeechSynthesisUtterance(rec.text.replace(/\[[^\]]{1,30}\]\s*/g, ''));
  const v = speechSynthesis.getVoices().filter(x => x.lang && x.lang.replace('_', '-').startsWith(n.lang));
  if (v.length) u.voice = v[0];
  u.lang = n.lang; u.rate = n.rate; u.pitch = n.pitch; u.onend = done; u.onerror = done;
  speechSynthesis.speak(u);
}
async function shareRecap(r) {
  const blob = await audioBlob(r), title = `${r.courseName} roast`, text = `${title} (${fmtDate(r.date)}), narrated by the ${narrName(r.recap.narrator).toLowerCase()}:\n\n${r.recap.text.replace(/\[[^\]]{1,30}\]\s*/g, '')}`;
  const file = blob ? new File([blob], `roast-${r.date}.mp3`, { type: 'audio/mpeg' }) : null;
  try {
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) return await navigator.share({ files: [file], title, text });
    if (navigator.share) return await navigator.share({ title, text });
  } catch (e) { if (e.name === 'AbortError') return; }
  if (file) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); toast('Roast saved to Downloads'); }
  else { try { await navigator.clipboard.writeText(text); toast('Roast copied'); } catch (e) { toast('Could not share the roast'); } }
}

/* ---------- 10-second hole roasts ---------- */
// S.settings.holeRoast: 'ai' (AI voice when the keys are saved), 'phone' (AI-written, phone's voice), 'off'
const holeMode = () => S.settings.holeRoast || 'ai';
const holeKey = (r, i) => r.id + '~h' + i;
function holeFacts(r, i) {
  const h = r.holes[i], SK = skinsOn(r) ? skinsCalc(r) : null, hs = SK && SK.hole[i];
  const f = { hole: h.n, par: h.par, handicap: h.hcp, holes_left: r.holes.length - i - 1,
    scores: r.players.map((p, pi) => {
      const v = r.s[pi][i], x = holeStats(r, pi, i), o = { name: spoken(p.name), score: v, result: v == null ? 'no score' : scoreName(v, h.par) };
      const rc = recv(r, pi)[i]; if (rc) o.strokes_received_here = rc;
      if (r.stats && x.putts != null) o.putts = x.putts;
      if (r.stats && x.fw != null) o.fairway = x.fw ? 'hit' : 'missed';
      const bio = bioOf(p.name); if (bio) o.bio = bio;
      return o;
    }),
    running_totals: r.players.map((p, pi) => { const t = totals(r, pi, 0, i + 1), o = { name: spoken(p.name), to_par: t.toPar, thru: t.thru }; if (SK) { o.skins = SK.total[pi]; if (SK.money) o.money = SK.money[pi]; } return o; }) };
  if (SK) {
    f.skin = hs.st === 'won' ? `${spoken(r.players[hs.p].name)} won ${sk(hs.worth)}${hs.carried ? ` (${hs.carried} carried in)` : ''}` : hs.st === 'tie' ? (r.skins.carry ? `tied, ${sk(hs.worth)} now riding on the next hole` : 'tied, no skin') : 'not decided';
    const bonus = r.players.flatMap((p, pi) => SK.tags[pi].filter(x => x.n === h.n).map(x => `${spoken(p.name)}: ${x.t}`));
    if (bonus.length) f.bonus_skins = bonus;
  }
  if (r.wx) { f.weather = wxFacts(r.wx); const hw = holeWind(r, i); if (hw) f.wind_on_this_hole = hw; }
  return f;
}
const HOLE_OPEN = {
  commentator: n => `And so, the ${nth(n)}.`, shockjock: n => `Hole ${n}, people!`, trailer: n => `Hole ${n}. No hope.`,
  sergeant: n => `Hole ${n}, maggots.`, preacher: n => `Hole ${n}, brothers.`,
};
function localHoleQuip(f, narr) {
  const sc = f.scores.filter(x => x.score != null).map(x => Object.assign({ d: x.score - f.par }, x)), lines = [];
  const worst = sc.slice().sort((a, b) => b.d - a.d)[0], best = sc.slice().sort((a, b) => a.d - b.d)[0];
  const windy = f.weather && f.weather.wind_mph >= 15 ? `${f.weather.wind_mph} mile an hour wind${f.wind_on_this_hole ? ', ' + f.wind_on_this_hole : ''}` : '';
  if (worst && worst.d >= 2 && windy) lines.push(`${worst.name} made ${an(worst.score)} on a par ${f.par}. ${windy}, and he still found a way to make it his own fault.`);
  else if (worst && worst.d >= 2) lines.push(`${worst.name} made ${an(worst.score)} on a par ${f.par}. ${pickOne(['Jesus wept.', 'Somebody take his fucking clubs away.', 'That is not a score, that is a cry for help.', 'Even his ball wanted to quit.'])}`);
  const tp = sc.find(x => x.putts >= 3);
  if (tp && lines.length < 2) lines.push(`${tp.name} ${tp.putts === 3 ? 'three-putted' : 'took ' + tp.putts + ' putts'}. The hole was right fucking there.`);
  if (best && best.d <= -1 && lines.length < 2) lines.push(`${best.name} ${best.score === 1 ? 'made a fucking hole in one' : best.d <= -2 ? 'eagled it' : 'birdied it'}, and now we will never hear the end of it.`);
  if (f.skin && /won/.test(f.skin) && lines.length < 2) { const w = f.skin.split(' won ')[0]; lines.push(`${w} takes ${f.skin.split(' won ')[1].replace(/ \(.*/, '')}. Lucky bastard.`); }
  if (f.skin && /riding/.test(f.skin) && lines.length < 2) { const x = f.skin.split(', ')[1].replace(' now riding on the next hole', ''); lines.push(`Nobody won shit. ${x} ${/^1 /.test(x) ? 'rides' : 'ride'} to the next hole.`); }
  if (windy && worst && worst.d === 1 && lines.length < 2) lines.push(`${windy}, and ${worst.name} blamed it for his bogey. Sure, buddy.`);
  if (!lines.length) lines.push(pickOne(['Pars and bogeys all round. Riveting stuff, truly.', 'Nothing happened. Like your love lives.']));
  return capFirst([(HOLE_OPEN[narr] || HOLE_OPEN.commentator)(f.hole), ...lines.slice(0, 2)].join(' '));
}
// Called when the scorer moves off a hole. Runs in the background; never holds up scoring.
function holeLeft(r, i) {
  if (!r || holeMode() === 'off' || i < 0 || i >= r.holes.length - 1 || !holeDone(r, i)) return;
  if ((r.hr && r.hr[i]) || RC.busy[holeKey(r, i)]) return;
  makeHoleRoast(r, i);
}
async function makeHoleRoast(r, i) {
  const key = holeKey(r, i), narr = r.hn || (r.hn = pickNarrator()), f = holeFacts(r, i);
  RC.busy[key] = narr; holeBarRefresh();
  let rec = null;
  if (S.sync.url && S.sync.admin && navigator.onLine !== false) {
    try {
      const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recap', kind: 'hole', admin: S.sync.admin, id: key, narrator: narr, voice: holeMode() === 'ai', facts: f }, 90000);
      rec = { text: j.text, narrator: j.narrator, ai: true, audio: !!j.audio };
      if (j.audio) await cacheAudio(key, j.audio);
    } catch (e) { /* no signal or no key: the joke book covers it, quietly */ }
  }
  if (!rec) rec = { text: localHoleQuip(f, narr), narrator: narr, ai: false, audio: false };
  delete RC.busy[key];
  const live = S.round && S.round.id === r.id ? S.round : S.rounds.find(x => x.id === r.id);
  if (!live) return;
  (live.hr = live.hr || {})[i] = rec;
  if (live === S.round) save('round');
  else { stamp(live); if (S.sync.url && !S.outbox.includes(live.id)) S.outbox.push(live.id); save('rounds', 'outbox'); syncNow(true); } // landed after the round was saved
  holeBarRefresh();
}
// The small button on the hole screen for the hole just played.
function holeBar(r) {
  const j = r.cur - 1; if (j < 0 || (j === 0 && !(r.hr && r.hr[0]) && !RC.busy[holeKey(r, 0)])) return preBar(r);
  if (holeMode() === 'off') return '';
  const key = holeKey(r, j), n = r.holes[j].n, rec = r.hr && r.hr[j];
  if (RC.busy[key]) return `<div class="hrbar wait"><span class="spin"></span>Hole ${n} roast coming…</div>`;
  if (!rec) return '';
  const lab = RC.loading === key ? '<span class="spin"></span>Loading…' : RC.playing === key ? ic('stop') + 'Stop' : `${ic('play')}Play hole ${n} roast`;
  return `<button class="hrbar" data-a="hplay" data-i="${j}" aria-pressed="${RC.playing === key}">${lab}<span class="xtag">Explicit</span></button>`;
}
function holeBarRefresh() { const el = document.getElementById('hrbar'); if (el && S.round && location.hash === '#hole') el.innerHTML = holeBar(S.round); }

/* ---------- on the scorecard ---------- */
function recapPanel(r) {
  const busy = RC.busy[r.id], rec = r.recap;
  let h = '<section class="panel recap" id="recap"><div class="rh"><h2>Round roast</h2><span class="xtag" title="Explicit language">Explicit</span></div>';
  if (busy) h += `<p><span class="spin"></span>The ${esc(narrName(busy).toLowerCase())} is writing your roast… (about 30 seconds)</p>`;
  else if (rec) {
    const playing = RC.playing === r.id, loading = RC.loading === r.id;
    h += `<p class="mute small">Narrated by the ${esc(narrName(rec.narrator).toLowerCase())}${rec.ai ? '' : ' · built-in joke book'}${rec.audio ? '' : ' · read by your phone\'s voice'}</p>
<div class="row"><button class="btn pri big" data-a="rplay" data-id="${esc(r.id)}" aria-pressed="${playing}">${loading ? '<span class="spin"></span>Loading…' : playing ? ic('stop') + 'Stop' : ic('play') + 'Listen'}</button></div>
<div class="row"><button class="btn" data-a="rshare" data-id="${esc(r.id)}">${rec.audio ? 'Send audio' : 'Share roast'}</button>${canEdit() ? `<button class="btn ghost" data-a="ragain" data-id="${esc(r.id)}">Another take</button>` : ''}</div>
<details><summary>Read it</summary><p class="rtext">${esc(rec.text.replace(/\[[^\]]{1,30}\]\s*/g, ''))}</p></details>`;
  } else if (canEdit()) h += `<p class="mute">A filthy 30-second recap of the round, read by a random narrator.</p><button class="btn pri big" data-a="ragain" data-id="${esc(r.id)}">Make the roast</button>`;
  else h += '<p class="mute">No roast for this round yet. Only the admin can make one.</p>';
  return h + '</section>';
}
// A saved round's pre-round and hole roasts, one button each (folded away under the round roast)
function clipsPanel(r) {
  const hs = Object.keys(r.hr || {}).map(Number).filter(i => r.holes[i] && r.hr[i]).sort((a, b) => a - b);
  if (!r.pre && !hs.length) return '';
  const btn = (k, key, lab) => `<button class="btn clipb" data-a="cplay" data-id="${esc(r.id)}" data-k="${k}" aria-pressed="${RC.playing === key}">${RC.loading === key ? '<span class="spin"></span>' : RC.playing === key ? ic('stop') : ic('play')}${lab}</button>`;
  const open = RC.playing && String(RC.playing).startsWith(r.id + '~');
  return `<details class="panel clips" id="clips"${open || CLIPS.open === r.id ? ' open' : ''}><summary><b>Hole-by-hole roasts</b> <span class="mute small">(${[r.pre ? 'pre-round' : '', hs.length ? hs.length + ' hole' + (hs.length > 1 ? 's' : '') : ''].filter(Boolean).join(' + ')})</span><span class="xtag">Explicit</span></summary>
<div class="clipg">${r.pre ? btn('pre', preKey(r), 'Pre-round') : ''}${hs.map(i => btn(i, holeKey(r, i), 'Hole ' + esc(r.holes[i].n))).join('')}</div></details>`;
}
const CLIPS = { open: null };
document.addEventListener('toggle', e => { if (e.target && e.target.id === 'clips') CLIPS.open = e.target.open ? (location.hash.slice(6) && decodeURIComponent(location.hash.slice(6))) : null; }, true);
function clipsRefresh(id) {
  const el = document.getElementById('clips'), r = S.rounds.find(x => x.id === id);
  if (el && r && (location.hash === '#card-' + encodeURIComponent(id) || location.hash === '#card-' + id)) el.outerHTML = clipsPanel(r);
}
function recapRefresh(id) {
  if (location.hash !== '#card-' + encodeURIComponent(id) && location.hash !== '#card-' + id) return;
  const el = document.getElementById('recap'), r = S.rounds.find(x => x.id === id);
  if (el && r) el.outerHTML = recapPanel(r);
}
/* ---------- pre-round roast: the group's history together ---------- */
const preKey = r => r.id + '~pre';
// Everything these players have done together before, for the writer. Null if they've never played together.
function preFacts(r) {
  const keys = r.players.map(p => pkey(p.name));
  const past = S.rounds.filter(x => x.id !== r.id && x.players.filter(p => keys.includes(pkey(p.name))).length >= Math.min(2, keys.length))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const skinsToday = skinsOn(r) ? (amt(r.skins.value) > 0 ? `${dollars(amt(r.skins.value))} a skin` : 'skins, no money') : 'no skins';
  if (!past.length) {
    // no history together yet: a first-tee roast is still possible from what the group wrote about them
    const ps = r.players.map((p, j) => { const o = { name: spoken(p.name), note: 'first round with this group' }, bio = bioOf(p.name), ix = indexFor(keys[j]);
      if (bio) o.bio = bio; if (ix) o.handicap_index = Math.round(ix.v * 10) / 10; if (hasStrokes(p) && hval(p.strokes)) o.strokes_today = hval(p.strokes); return o; });
    return ps.some(o => o.bio) ? { course_today: r.courseName, holes_today: r.holes.length, rounds_together: 0, skins_today: skinsToday, weather_now: wxFacts(r.wx), players: ps } : null;
  }
  const lowWins = dict();
  past.forEach(x => {
    const g = x.players.map((p, pi) => ({ k: pkey(p.name), t: totals(x, pi) })).filter(o => keys.includes(o.k) && o.t.thru === x.holes.length);
    if (g.length < 2) return; const lo = Math.min(...g.map(o => o.t.g)), w = g.filter(o => o.t.g === lo);
    if (w.length === 1) lowWins[w[0].k] = (lowWins[w[0].k] || 0) + 1;
  });
  const players = r.players.map((p, j) => {
    const k = keys[j], recs = past.map(x => ({ x, pi: x.players.findIndex(q => pkey(q.name) === k) })).filter(o => o.pi >= 0);
    const o = { name: spoken(p.name), rounds_with_this_group: recs.length }, bio = bioOf(p.name);
    if (bio) o.bio = bio;
    if (hasStrokes(p) && hval(p.strokes)) o.strokes_today = hval(p.strokes);
    const ix = indexFor(k); if (ix) o.handicap_index = Math.round(ix.v * 10) / 10;
    if (!recs.length) return Object.assign(o, { note: 'new to this group' });
    const full = recs.filter(q => q.x.holes.length === 18 && totals(q.x, q.pi).thru === 18).map(q => ({ g: totals(q.x, q.pi).g, d: q.x.date }));
    if (full.length) { const gs = full.map(q => q.g); Object.assign(o, { average_18: Math.round(avg(gs) * 10) / 10, best_18: Math.min(...gs), worst_18: Math.max(...gs) }); }
    if (full.length >= 4) { const recent = avg(full.slice(0, 2).map(q => q.g)), before = avg(full.slice(2).map(q => q.g)); o.trend = recent > before + 1.5 ? `getting worse: last two average ${Math.round(recent)}, before that ${Math.round(before)}` : recent < before - 1.5 ? `getting better: last two average ${Math.round(recent)}, before that ${Math.round(before)}` : 'no change'; }
    o.lowest_score_in_group = lowWins[k] || 0;
    let skins = 0, money = 0, paid = false, blow = null; const here = dict();
    recs.forEach(({ x, pi }) => {
      if (skinsOn(x)) skins += skinsCalc(x).total[pi];
      const m = roundMoney(x); if (m) { money += m[pi]; paid = true; } // skins and side bets
      if (!x.tot) x.holes.forEach((h, i) => {
        const v = x.s[pi][i]; if (v == null) return;
        if (!blow || v - h.par > blow.over) blow = { over: v - h.par, score: v, par: h.par, hole: h.n, course: x.courseName, date: x.date };
        if (x.courseId === r.courseId) (here[h.n] = here[h.n] || []).push(v - h.par);
      });
    });
    if (skins) o.skins_won_all_time = skins;
    if (paid) o.money_all_time = Math.round(money * 100) / 100;
    if (blow && blow.over >= 3) { const { over, ...b } = blow; o.worst_hole_ever = b; }
    const nem = Object.entries(here).filter(([, v]) => v.length >= 2).map(([n, v]) => ({ hole: +n, avg_over_par: Math.round(avg(v) * 10) / 10, times: v.length })).sort((a, b) => b.avg_over_par - a.avg_over_par)[0];
    if (nem && nem.avg_over_par >= 1) o.nemesis_hole_today = nem;
    return o;
  });
  const last = past[0], lk = last.players.map(p => pkey(p.name)), SK = skinsOn(last) ? skinsCalc(last) : null;
  const lastRound = { date: last.date, course: last.courseName, results: last.players.map((p, pi) => { const t = totals(last, pi), x = { name: spoken(p.name), gross: t.thru ? t.g : null }, m = roundMoney(last); if (SK) x.skins = SK.total[pi]; if (m) x.money = m[pi]; return x; }).filter((_, pi) => keys.includes(lk[pi])) };
  return { course_today: r.courseName, holes_today: r.holes.length, rounds_together: past.length, first_round_together: past[past.length - 1].date, at_this_course_before: past.filter(x => x.courseId === r.courseId).length,
    skins_today: skinsToday, weather_now: wxFacts(r.wx), players, last_round: lastRound };
}
const PRE_OPEN = {
  commentator: n => `Good morning, and welcome to round ${n} of this long-running tragedy.`,
  shockjock: (n, k) => `It's tee time, people, and these ${crew(k, 'idiots')} are back for round ${n}!`,
  trailer: n => `In a world where nobody learns anything... round ${n}.`,
  sergeant: n => `Fall in, maggots. Round ${n}. God help us all.`,
  preacher: n => `Brothers, we gather for round ${n}. Let us pray, because Lord knows your swings won't save you.`,
};
function localPre(f, narr) {
  const ps = f.players, lines = [], used = new Set(), cap = Math.max(4, ps.length), say = (who, t) => { if (!used.has(who) && lines.length < cap) { used.add(who); lines.push(t); } };
  const payer = ps.filter(p => p.money_all_time <= -1).sort((a, b) => a.money_all_time - b.money_all_time)[0];
  if (payer) say(payer.name, `${payer.name} is down ${bucks(Math.round(payer.money_all_time))} all time. Thanks for the donations, ${payer.name}.`);
  const champ = ps.filter(p => p.lowest_score_in_group).sort((a, b) => b.lowest_score_in_group - a.lowest_score_in_group)[0];
  if (champ) say(champ.name, `${champ.name} has had the low round ${champ.lowest_score_in_group} time${champ.lowest_score_in_group > 1 ? 's' : ''} and has mentioned it every single day since.`);
  ps.filter(p => p.nemesis_hole_today).forEach(p => say(p.name, `${p.name}, hole ${p.nemesis_hole_today.hole} is waiting for you. It owns your ass.`));
  const bioUsed = new Set();
  ps.filter(p => p.bio).forEach(p => { const j = bioJokes(p.name, p.bio); if (j.length && !used.has(p.name)) { bioUsed.add(p.name); say(p.name, pickOne(j)); } });
  ps.filter(p => /worse/.test(p.trend || '')).forEach(p => say(p.name, `${p.name}'s game is getting worse every round. Somebody stage an intervention.`));
  ps.filter(p => p.worst_hole_ever).forEach(p => say(p.name, `Remember ${p.name}'s ${p.worst_hole_ever.score} on a par ${p.worst_hole_ever.par}? We do. We always will.`));
  ps.filter(p => p.average_18).forEach(p => say(p.name, `${p.name} averages ${Math.round(p.average_18)}. Today, sadly, will be no different.`));
  const fill = shuffle([n => `${n}, you're here too. Try not to embarrass yourself. Again.`, n => `${n}, the bar is on the floor. Try not to trip over it.`, n => `${n} is here, God knows why.`, n => `${n}, we're all praying for you. Mostly for your ball.`]);
  const fresh = shuffle([n => `And ${n} is new. Welcome, sucker.`, n => `Fresh meat today: ${n}. Hide your wallet.`, n => `${n} is new here. Nobody warned you, did they?`]);
  ps.forEach((p, i) => say(p.name, p.note ? fresh[i % fresh.length](p.name) : fill[i % fill.length](p.name)));
  if (f.weather_now && ps.length) lines.splice(Math.min(1, lines.length), 0, pickOne(wxPre(f.weather_now, ps)));
  bioExtras(ps, lines, bioUsed);
  const open = f.rounds_together ? (PRE_OPEN[narr] || PRE_OPEN.commentator)(f.rounds_together + 1, ps.length) : `Ladies and gentlemen, ${crew(ps.length)} tee it up together for the very first time. God help us.`;
  return capFirst([open, ...lines].join(' '));
}
// Called when a round starts. Only if these players have history together; runs in the background.
function preLeft(r) {
  if (!r || !roastOn() || !canEdit() || r.pre || RC.busy[preKey(r)] || r.players.length < 2) return;
  const f = preFacts(r); if (f) makePreRoast(r, f);
}
async function makePreRoast(r, f) {
  const key = preKey(r), narr = r.hn || (r.hn = pickNarrator());
  RC.busy[key] = narr; holeBarRefresh();
  let rec = null;
  if (S.sync.url && S.sync.admin && navigator.onLine !== false) {
    try {
      const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recap', kind: 'pre', admin: S.sync.admin, id: key, narrator: narr, voice: holeMode() !== 'phone', facts: f }, 90000);
      rec = { text: j.text, narrator: j.narrator, ai: true, audio: !!j.audio };
      if (j.audio) await cacheAudio(key, j.audio);
    } catch (e) { /* the joke book covers it */ }
  }
  if (!rec) rec = { text: localPre(f, narr), narrator: narr, ai: false, audio: false };
  delete RC.busy[key];
  const live = S.round && S.round.id === r.id ? S.round : null; if (!live) return;
  live.pre = rec; save('round'); holeBarRefresh();
}
function preBar(r) {
  const key = preKey(r);
  if (RC.busy[key]) return `<div class="hrbar wait"><span class="spin"></span>Pre-round roast coming…</div>`;
  if (!r.pre) return '';
  const lab = RC.loading === key ? '<span class="spin"></span>Loading…' : RC.playing === key ? ic('stop') + 'Stop' : ic('play') + 'Play pre-round roast';
  return `<button class="hrbar" data-a="pplay" aria-pressed="${RC.playing === key}">${lab}<span class="xtag">Explicit</span></button>`;
}

// weather facts back into the shape wxJokes reads
const wxBack = f => ({ t: f.temperature_f, wind: f.wind_mph, code: Number(Object.keys(WX_CODES).find(k => WX_CODES[k] === f.conditions)) });
// before the round: what the weather is about to do to them
function wxPre(f, ps) {
  const n = ps[Math.floor(Math.random() * ps.length)].name, out = [];
  if (f.wind_mph >= 15) out.push(`It's blowing ${f.wind_mph} out there today, so ${n} finally has an excuse that isn't his swing.`, `${f.wind_mph} mile an hour wind. ${n}, that slice of yours is going to end up in the next county.`);
  if (/rain|drizzle|shower|thunder/.test(f.conditions || '')) out.push(`It's raining. ${n}, the course is wet, and so is your excuse.`);
  if (f.temperature_f != null && f.temperature_f <= 45) out.push(`${f.temperature_f} degrees. ${n}'s balls are going nowhere today, on or off the course.`);
  if (f.temperature_f != null && f.temperature_f >= 90) out.push(`${f.temperature_f} degrees. ${n}, drink some water, you're already the worst thing out here.`);
  return out.length ? out : [`${f.conditions ? 'Conditions: ' + f.conditions + '.' : 'Decent weather.'} So no excuses today, ${n}.`];
}
/* ---------- emailing the round ---------- */
// A player's roster entry, following a merge ("Matt" was folded into "Matthew")
function rosterOf(name) {
  let p = S.roster.find(x => x.key === pkey(name));
  for (let k = 0; k < 6 && p && p.removed && p.into; k++) { const into = p.into; p = S.roster.find(x => x.key === into); }
  return p || null;
}
// Who gets the email: [{name, key, email}] for everyone in the round, email '' if none saved
const mailPeople = r => r.players.map(p => { const q = rosterOf(p.name); return { name: p.name, key: q ? q.key : pkey(p.name), email: q && emailOk(q.email) ? q.email : '' }; });
// The email itself, in sections the script turns into a tidy message: scores, skins, money, weather, the roast
function mailContent(r) {
  const SK = skinsOn(r) ? skinsCalc(r) : null, net = r.players.some(hasNet), out = [];
  const order = r.players.map((p, pi) => ({ p, pi, t: totals(r, pi) })).filter(x => x.t.thru)
    .sort((a, b) => (net ? (a.t.netToPar ?? a.t.toPar) - (b.t.netToPar ?? b.t.toPar) : a.t.toPar - b.t.toPar));
  const full = order.length && order.every(x => x.t.thru === r.holes.length);
  out.push({ h: 'Scores', rows: [['Player', 'Score', 'To par', ...(net ? ['Net'] : [])],
    ...order.map(x => [x.p.name + (x.t.thru < r.holes.length ? ` (thru ${x.t.thru})` : ''), String(x.t.g), toPar(x.t.toPar), ...(net ? [hasNet(x.p) ? `${x.t.net} (${toPar(x.t.netToPar)})` : '–'] : [])])] });
  if (SK) {
    const val = amt(r.skins.value);
    out.push({ h: 'Skins' + (val ? ` (${usd(val)} a skin)` : ''), rows: [['Player', 'Skins', ...(SK.money ? ['Won/lost'] : [])],
      ...r.players.map((p, pi) => ({ p, pi })).sort((a, b) => SK.total[b.pi] - SK.total[a.pi])
        .map(({ p, pi }) => [p.name + (SK.tags[pi].length ? ` (incl. ${SK.tags[pi].map(x => x.t + (x.x > 1 ? ' x' + x.x : '')).join(', ')})` : ''), String(SK.total[pi]), ...(SK.money ? [money(SK.money[pi])] : [])])] });
    if (SK.carry) out.push({ h: '', text: `${sk(SK.carry)} never got won (still tied at the end).` });
  }
  const side = sideSummary(r); if (side.length) out.push({ h: 'Side bets', text: side.join('\n') });
  const pay = settleLines(r); if (pay.length) out.push({ h: 'Settle up', text: pay.join('\n') });
  if (r.wx) out.push({ h: 'Weather', text: wxText(r.wx) });
  if (r.recap && r.recap.text) out.push({ h: 'The roast', text: r.recap.text.replace(/\[[^\]]{1,30}\]\s*/g, '') });
  const top = full && order.length > 1 ? order[0].p.name : '';
  return { subject: `⛳ ${r.courseName} · ${fmtDate(r.date)}${top ? ` · ${top} wins` : ''}`.slice(0, 150), sections: out };
}
// Plain text of the same, for the phone's own email app
const mailText = c => c.sections.map(x => (x.h ? x.h.toUpperCase() + '\n' : '') + (x.rows ? x.rows.slice(1).map(row => row.join('  ·  ')).join('\n') : x.text)).join('\n\n');
const MAIL = { busy: '' };
async function mailRound(r) {
  if (!r || MAIL.busy) return;
  const ppl = mailPeople(r), to = ppl.filter(x => x.email), none = ppl.filter(x => !x.email);
  if (!to.length) return toast('Nobody in this round has an email saved. Add them under Players & handicaps (tap a player).');
  if (!await ask(`Email the round to ${to.map(x => x.name).join(', ')}?${none.length ? ` (No email saved for ${none.map(x => x.name).join(', ')}.)` : ''} It has the scores, skins, money and a roast.`, 'Send email')) return;
  // the funny part: the round's roast, written now if it hasn't been
  if (!r.recap) { toast('Writing the roast first…'); await makeRecap(r); r = S.rounds.find(x => x.id === r.id) || r; }
  const c = mailContent(r);
  if (!(S.sync.url && S.sync.admin)) return mailApp(to, c);
  MAIL.busy = r.id; mailBtn();
  try {
    const j = await sheetApi(S.sync.url, S.sync.key, { action: 'email', admin: S.sync.admin, id: r.id, to: to.map(x => x.key), subject: c.subject, sections: c.sections }, 60000);
    if (typeof j.sent !== 'number') { // a script from before emails treats this as a plain sync
      if (await ask('Your Google Sheet script is older than this app, so it can\'t send email yet. Update it (Shared history → Copy the script), or send this one from your phone\'s email app now.', 'Use my email app')) mailApp(to, c);
    } else toast(`Emailed ${j.sent} player${j.sent === 1 ? '' : 's'}${j.missing ? `. ${j.missing} had no email on the sheet yet: sync, then send again` : ''}`);
  } catch (e) {
    const why = e.code === 'nomail' ? 'Google hasn\'t been allowed to send email for the script yet: see "Emailing the round" in the setup guide' : e.message;
    if (await ask(`The email didn't send (${why}). Send it from your phone's email app instead?`, 'Use my email app')) mailApp(to, c);
  } finally { MAIL.busy = ''; mailBtn(); }
}
const mailBtn = () => { const b = document.getElementById('mailb'); if (b) { b.disabled = !!MAIL.busy; b.innerHTML = MAIL.busy ? '<span class="spin"></span>Sending…' : ic('mail') + 'Email the round'; } };
function mailApp(to, c) {
  let body = mailText(c); if (body.length > 1800) body = body.slice(0, 1800) + '…';
  location.href = 'mailto:' + to.map(x => encodeURIComponent(x.email)).join(',') + '?subject=' + encodeURIComponent(c.subject) + '&body=' + encodeURIComponent(body);
}

const recapActs = {
  mail: b => mailRound(S.rounds.find(x => x.id === b.dataset.id)),
  pplay: () => { const r = S.round; if (r && r.pre) playClip(preKey(r), r.pre, () => sheetClip(preKey(r), preKey(r), r.pre)); },
  hplay: b => { const r = S.round, i = +b.dataset.i, rec = r && r.hr && r.hr[i]; if (rec) playClip(holeKey(r, i), rec, () => sheetClip(holeKey(r, i), holeKey(r, i), rec)); },
  // a saved round's pre-round and hole roasts, on any phone in the group
  cplay: b => {
    const r = S.rounds.find(x => x.id === b.dataset.id), k = b.dataset.k; if (!r) return;
    const rec = k === 'pre' ? r.pre : r.hr && r.hr[+k], key = k === 'pre' ? preKey(r) : holeKey(r, +k);
    if (rec) playClip(key, rec, () => sheetClip(key, key, rec));
  },
  rplay: b => { const r = S.rounds.find(x => x.id === b.dataset.id); if (r && r.recap) playRecap(r); },
  rshare: b => { const r = S.rounds.find(x => x.id === b.dataset.id); if (r && r.recap) shareRecap(r); },
  async ragain(b) {
    const r = S.rounds.find(x => x.id === b.dataset.id); if (!r) return;
    if (!canEdit()) return toast(VIEW_ONLY);
    if (r.recap && !await ask('Replace this roast with a new one from a different narrator?', 'New roast')) return;
    stopRecap(); makeRecap(r);
  },
};

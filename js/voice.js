/* Voice scoring. Tap 🎤 on a hole and say what happened, in any order and as much or as little as you like:
   "Matt got a 5 with 2 putts and a sandy, Doug bogey, Jerry 4, everyone else par".
   Only what's said changes; everything else on the hole stays as it was, and one Undo puts it all back.
   parseSay() only turns words into changes and knows nothing about microphones, so typed words (or, one day,
   words from a watch) take exactly the same path. */

const SAY_NUM = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  won: 1, to: 2, too: 2, tree: 3, for: 4, fore: 4, ate: 8, once: 1, twice: 2 };
// words speech engines write for numbers that are also everyday words: read as numbers only where a number is expected
const SAY_SOFT = new Set(['won', 'to', 'too', 'tree', 'for', 'fore', 'ate', 'once', 'twice']);
// score words, as strokes over (or under) par
const SAY_TERM = { albatross: -3, condor: -4, eagle: -2, eagled: -2, eagles: -2, birdie: -1, birdied: -1, birdies: -1, birdy: -1, bertie: -1,
  par: 0, parred: 0, pars: 0, parr: 0, bogey: 1, bogie: 1, bogy: 1, bogeyed: 1, bogeys: 1, bogies: 1, boogie: 1, double: 2, triple: 3, quad: 4, quadruple: 4 };
const SAY_NEG = new Set(['no', 'not', 'missed', 'miss', 'misses', 'missing', 'didnt', 'didn', 'without', 'never', 'off']);
const SAY_REST = new Set(['everyone', 'everybody', 'rest', 'others', 'all', 'yall']);
const SAY_CUE = new Set(['got', 'gets', 'had', 'has', 'made', 'makes', 'shot', 'shoots', 'scored', 'carded', 'took', 'a', 'an', 'with', 'is', 'was']);
// never mistaken for a player's name, however close they sound
const SAY_STOP = new Set([...Object.keys(SAY_NUM), ...Object.keys(SAY_TERM), ...SAY_NEG, ...SAY_REST, ...SAY_CUE, 'putt', 'putts', 'putted', 'putting', 'put', 'puts', 'putz', 'skin', 'skins', 'fairway', 'fairways', 'fair', 'way',
  'green', 'greens', 'gir', 'regulation', 'reg', 'hit', 'in', 'on', 'the', 'and', 'both', 'of', 'hole', 'he', 'she', 'i', 'me', 'his', 'her', 'then', 'plus', 'closest', 'pin', 'else', 'each',
  'just', 'also', 'again', 'so', 'um', 'uh', 'okay', 'ok', 'but', 'score', 'scores', 'that', 'this', 'them', 'us', 'there', 'chip', 'chipped', 'sand', 'ace', 'it', 'one', 'eagle', 'bonus', 'other', 'extra', 'another',
  'good', 'great', 'nice', 'bad', 'back', 'front', 'left', 'right', 'short', 'long', 'water', 'bunker', 'trap', 'shot', 'drive', 'pitch', 'lost', 'ball', 'penalty', 'out', 'bounds', 'time', 'team', 'make', 'then', 'what', 'who', 'did', 'does', 'and', 'net', 'gross', 'stroke', 'strokes', 'up', 'down', 'tee', 'nine', 'net', 'over', 'under', 'got', 'get', 'put', 'yeah', 'yes', 'no', 'well', 'like', 'mate', 'man', 'guys', 'dude']);
// joins two names: "Matt and Doug both 4"
const SAY_JOIN = new Set(['and', 'both', 'n', 'all', 'each', 'plus']);
const SAY_TYPE_ALIAS = { chipin: ['chippedin', 'chipitin', 'chipins', 'chipin'], sandy: ['sandie', 'sandi', 'sandys', 'sandsave', 'sandee'], greenie: ['greeny', 'greeney', 'greenee', 'greenies'], par3: ['parthree', 'par3s'], polie: ['poley', 'poly'], barkie: ['barky', 'barkey'] };

function sayWords(text) {
  return String(text || '').toLowerCase().replace(/[’']s\b/g, '').replace(/[’']/g, '').replace(/(\d+)(st|nd|rd|th|s)\b/g, '$1')
    .replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean);
}
function sayNum(w, soft) {
  if (w == null) return null;
  if (/^\d+$/.test(w)) return +w;
  let n = SAY_NUM[w];
  if (n == null) for (const b of [w.replace(/es$/, ''), w.replace(/s$/, '')]) if (b !== w && !SAY_SOFT.has(b) && SAY_NUM[b] != null) { n = SAY_NUM[b]; break; } // "all fours", "sixes"
  if (n == null || (SAY_SOFT.has(w) && !soft)) return null;
  return n;
}
// rough sound-alike key: "Matt" = "Mat", "Jerry" = "Gerry", "Doug" = "Dug"
const saySound = w => ({ j: 'g', k: 'c' }[w[0]] || w[0]) + w.slice(1).replace(/ph/g, 'f').replace(/ck|k/g, 'c').replace(/[aeiouyhw]/g, '').replace(/(.)\1+/g, '$1');
function sayLev(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } }
  return d[b.length];
}
// 2 = the same word, 1 = sounds like it, 0 = no
function sayLike(tok, nm, avoid) {
  if (tok === nm) return 2;
  if (tok.length < 3 || nm.length < 3 || SAY_STOP.has(tok) || (avoid && avoid.has(tok))) return 0;
  return saySound(tok) === saySound(nm) || sayLev(tok, nm) <= (nm.length >= 7 ? 2 : nm.length >= 4 ? 1 : 0) ? 1 : 0;
}
const sayNameWords = n => String(n || '').toLowerCase().replace(/[^a-z ]+/g, ' ').split(/\s+/).filter(Boolean);

// Which player (if any) is named at word k: { who: [pi], len } or { amb: 'Matt', len } when two players share it.
function sayNameAt(toks, k, players, avoid) {
  let best = null;
  players.forEach((p, pi) => {
    const w = sayNameWords(p.name); if (!w.length) return;
    const tries = [[w, w.length]];
    if (w.length > 1) tries.push([[w[0]], 1], [[w[w.length - 1]], 1]);
    for (const [ws, len] of tries) {
      if (k + len > toks.length) continue;
      let q = 2; for (let j = 0; j < len && q; j++) q = Math.min(q, sayLike(toks[k + j], ws[j], avoid));
      if (!q) continue;
      const score = len * 10 + q;
      if (!best || score > best.score) best = { score, who: [pi], len };
      else if (score === best.score && !best.who.includes(pi)) best.who.push(pi);
      break;
    }
  });
  if (!best) return null;
  return best.who.length > 1 ? { amb: players[best.who[0]].name.trim().split(/\s+/)[0], len: best.len } : best;
}

// What was said about one player (or "everyone else"): { s: {abs}|{off}, p, fw, gir, sk, types: [{t, n}], ctp }
// a skin type's name as one word, digits kept: "Par 3" = "par3", "Chip-in" = "chipin"
const sayTypeKey = tn => sayWords(tn).map(w => { const n = SAY_NUM[w]; return n != null && !SAY_SOFT.has(w) ? String(n) : w; }).join('');
function sayItems(t, types) {
  const o = {}, used = t.map(() => false);
  const num = (k, soft = true) => k >= 0 && k < t.length && !used[k] ? sayNum(t[k], soft) : null;
  const neg = k => t.slice(Math.max(0, k - 3), k).some(w => SAY_NEG.has(w));
  const take = (...ks) => ks.forEach(k => { if (k >= 0 && k < t.length) used[k] = true; });
  // putts: "2 putts", "two-putted", "one putt", "no putts", "putted twice", "52 putts" (a 5 with 2 putts, run together)
  for (let k = 0; k < t.length; k++) {
    if (!/^(putt(s|ed|ing)?|puts?|putz)$/.test(t[k])) continue; // speech engines often write "puts"
    let n = num(k - 1), at = k - 1;
    if (n == null && t[k - 1] === 'no') n = 0;
    if (n == null && !['putt', 'put'].includes(t[k])) { n = num(k + 1); at = k + 1; }
    take(k); if (n == null) continue;
    take(at);
    if (n >= 20 && n < 160) { o.split = Math.floor(n / 10); n %= 10; }
    o.p = n;
  }
  // bonus skins by name: "a sandy", "chip in", "two sandies", "a par three skin". A type named like a score
  // ("Par 3", "Birdie") needs "skin" after it, so "Matt par" stays a score.
  const dig = w => { const n = sayNum(w, true); return n != null && !/^(to|too|for|fore|won|ate|once|twice)$/.test(w) ? String(n) : w; };
  (types || []).forEach(tn => {
    const key = sayTypeKey(tn); if (!key || key === 'other' || key === 'bonus') return;
    const al = [key, ...(SAY_TYPE_ALIAS[key] || [])], scoreish = SAY_TERM[sayWords(tn)[0]] != null;
    for (let k = 0; k < t.length; k++) for (let len = 3; len >= 1; len--) {
      if (k + len > t.length || t.slice(k, k + len).some((_, j) => used[k + j])) continue;
      const j = t.slice(k, k + len).map(dig).join(''), forms = [j, j.replace(/ies$/, 'y'), j.replace(/s$/, '')];
      if (!forms.some(f => al.includes(f) || (len === 1 && !scoreish && key.length >= 5 && sayLev(f, key) <= 1))) continue;
      const skinAfter = t[k + len] === 'skin' || t[k + len] === 'skins';
      if (scoreish && !skinAfter) continue;
      const n = /s$/.test(j) && !scoreish ? num(k - 1) : scoreish && t[k + len] === 'skins' ? num(k - 1) : null; // "two sandies", "two birdie skins"
      take(k, k + len - 1); if (n != null) take(k - 1);
      if (skinAfter) take(k + len);
      (o.types = o.types || []).push({ t: tn, n: n || 1 }); k += len - 1; break;
    }
  });
  for (let k = 0; k < t.length; k++) {
    const w = t[k]; if (used[k]) continue;
    if ((w === 'skin' || w === 'skins') && SAY_TERM[t[k - 1]] != null && !num(k - 2)) take(k); // "birdie skin": the score's own skin, nothing extra
    else if (w === 'skin' || w === 'skins') { // "two skins", "a skin", "no skins"
      let n = num(k - 1), at = k - 1;
      if (n == null && ['a', 'an', 'another', 'extra'].includes(t[k - 1])) { n = 1; if (['won', 'got', 'gets'].includes(t[k - 2])) take(k - 2); }
      if (n == null && t[k - 1] === 'no') n = 0;
      if (n == null && t[k - 1] === 'extra' && num(k - 2) != null) { n = num(k - 2); at = k - 2; }
      take(k); if (n != null) { take(at); o.sk = (o.sk || 0) + n; } else if (w === 'skin' && !o.types) o.sk = (o.sk || 0) + 1;
    } else if (/^fairways?$/.test(w) || (w === 'fair' && t[k + 1] === 'way')) {
      const end = w === 'fair' ? k + 1 : k;
      o.fw = !(neg(k) || ['miss', 'missed', 'no'].includes(t[end + 1])); take(k, end);
    } else if (w === 'gir' || (w === 'g' && t[k + 1] === 'i' && t[k + 2] === 'r') || w === 'regulation' || w === 'reg' || ((w === 'green' || w === 'greens') && [t[k - 1], t[k - 2]].some(x => ['hit', 'missed', 'miss', 'found'].includes(x)))) {
      let st = k; for (let j = k - 1; j >= Math.max(0, k - 3); j--) if (t[j] === 'green' || t[j] === 'greens') st = j;
      o.gir = !(neg(st) || ['miss', 'missed', 'no'].includes(t[k + 1])); take(k); if (w === 'g') take(k + 1, k + 2);
      for (let j = st; j < k; j++) take(j);
      if (t[k + 1] === 'regulation') take(k + 1);
    } else if (w === 'closest' || w === 'ctp') { o.ctp = true; take(k); }
  }
  // the score: a number or a score word, whichever comes first
  for (let k = 0; k < t.length && !o.s; k++) {
    if (used[k]) continue;
    const w = t[k];
    if (w === 'ace' || (w === 'hole' && t[k + 1] === 'in' && ['one', 'won', '1'].includes(t[k + 2]))) { o.s = { abs: 1 }; break; }
    if (w === 'double' && t[k + 1] === 'eagle') { o.s = { off: -3 }; break; }
    if (SAY_TERM[w] != null) { o.s = { off: SAY_TERM[w] }; break; }
    const soft = (k === 0 || SAY_CUE.has(t[k - 1])) && !['a', 'an', 'the'].includes(t[k + 1]);
    const n = sayNum(w, soft);
    if (n != null && n >= 1 && n <= 15) o.s = { abs: n };
  }
  if (!o.s && o.split) o.s = { abs: o.split };
  delete o.split;
  return o;
}

// Words → what to change on hole i. Nothing is changed here.
function parseSay(text, r, i) {
  const toks = sayWords(text), h = r.holes[i], np = r.players.length, notes = [], segs = [];
  // with the automatic birdie bonus on, a "Birdie" extra would pay twice: "birdie" is then only ever a score
  const types = ((r.skins && r.skins.types) || []).filter(tn => !(r.skins.birdie && sayTypeKey(tn) === 'birdie')), avoid = new Set();
  types.forEach(tn => { const key = sayTypeKey(tn); [key, ...(SAY_TYPE_ALIAS[key] || [])].forEach(x => avoid.add(x)); sayNameWords(tn).forEach(x => avoid.add(x)); });
  ['sandy', 'sandie', 'sandies', 'greenie', 'greenies', 'birdie'].forEach(x => avoid.add(x));
  let cur = np === 1 ? { who: [0], toks: [] } : { who: null, toks: [] }; segs.push(cur);
  const joining = () => Array.isArray(cur.who) && cur !== segs[0] && cur.toks.every(x => SAY_JOIN.has(x));
  for (let k = 0; k < toks.length;) {
    const w = toks[k];
    // "everyone else par" starts a group, but "Matt and Doug all 4" doesn't
    if (SAY_REST.has(w) && !(joining() && ['all', 'each'].includes(w))) { cur = { who: 'rest', toks: [] }; segs.push(cur); k++; continue; }
    const m = SAY_STOP.has(w) && !r.players.some(p => sayNameWords(p.name).includes(w)) ? null : sayNameAt(toks, k, r.players, avoid);
    if (m && m.amb) { notes.push(`Two players are called ${m.amb}: say the last name too.`); cur = { who: null, toks: [], amb: true }; segs.push(cur); k += m.len; continue; }
    if (m) {
      // "Matt and Doug both 4": a name with nothing said yet shares what comes next
      if (joining()) cur.who.push(...m.who.filter(x => !cur.who.includes(x)));
      else { cur = { who: m.who.slice(), toks: [] }; segs.push(cur); }
      k += m.len; continue;
    }
    cur.toks.push(w); k++;
  }
  const want = r.players.map(() => ({}));
  let rest = null;
  segs.forEach(sg => {
    const it = sayItems(sg.toks, types), any = Object.keys(it).length;
    if (sg.who === 'rest') { rest = Object.assign(rest || {}, it); return; }
    if (!sg.who) { if (any && !sg.amb) notes.push('Say a name first, then what they got.'); return; }
    if (!any && sg !== segs[0]) notes.push(`Heard ${sg.who.map(pi => r.players[pi].name).join(' and ')} but not what ${sg.who.length > 1 ? 'they' : (r.players[sg.who[0]].name || 'they')} got.`);
    sg.who.forEach(pi => { const o = want[pi]; Object.keys(it).forEach(key => { if (key === 'types') o.types = (o.types || []).concat(it.types); else if (o[key] === undefined) o[key] = it[key]; }); });
  });
  if (rest) want.forEach(o => ['s', 'p', 'fw'].forEach(key => { if (rest[key] !== undefined && o[key] === undefined) o[key] = rest[key]; }));
  const changes = [], summary = [];
  let parts = 0;
  want.forEach((o, pi) => {
    const name = r.players[pi].name, said = [];
    let s = r.s[pi][i], p = r.p[pi][i];
    if (o.s) {
      const v = o.s.abs != null ? o.s.abs : Math.min(15, Math.max(1, h.par + o.s.off));
      if (v !== s) changes.push({ key: 's', pi, v }); s = v;
      said.push(`${v}${scoreName(v, h.par) ? ' (' + scoreName(v, h.par).replace(/!$/, '').toLowerCase() + ')' : ''}`);
    }
    if (o.p != null) {
      if (s != null && o.p >= s) notes.push(`${name}: ${o.p} putts can't go with a ${s}, so putts weren't changed.`);
      else if (o.p > 9) notes.push(`${name}: ${o.p} putts sounds wrong, so putts weren't changed.`);
      else { if (o.p !== p) changes.push({ key: 'p', pi, v: o.p }); p = o.p; said.push(`${p} putt${p === 1 ? '' : 's'}`); }
    }
    if (o.fw != null) {
      if (h.par === 3) notes.push(`${name}: no fairway on a par 3.`);
      else { if (o.fw !== r.fw[pi][i]) changes.push({ key: 'fw', pi, v: o.fw }); said.push(o.fw ? 'hit the fairway' : 'missed the fairway'); }
    }
    if (o.gir != null) {
      const g = s != null && p != null ? s - p <= h.par - 2 : null;
      if (g == null) notes.push(`${name}: greens in regulation are worked out from the score and putts, so say the putts too.`);
      else if (g !== o.gir) notes.push(`${name}: a ${s} with ${p} putt${p === 1 ? '' : 's'} on a par ${h.par} is ${g ? '' : 'not '}a green in regulation, so it shows ${g ? 'GIR' : 'no GIR'}.`);
      else said.push(g ? 'green in regulation' : 'no GIR');
    }
    if (o.types || o.sk != null) {
      if (!skinsOn(r)) notes.push('Skins are off for this round, so no skins were added.');
      else {
        const filler = types.find(x => /^(other|bonus)$/i.test(x)) || 'Other';
        let list = r.bx[pi][i].slice();
        (o.types || []).forEach(x => { while (list.filter(y => y === x.t).length < x.n) list.push(x.t); });
        if (o.sk != null && o.sk >= (o.types || []).reduce((a, x) => a + x.n, 0)) { if (o.sk < list.length) list = list.slice(0, o.sk); while (list.length < o.sk) list.push(filler); }
        if (list.join('\n') !== r.bx[pi][i].join('\n')) changes.push({ key: 'bx', pi, v: list });
        said.push(list.length ? `${sk(list.length).replace('skin', 'extra skin')}${list.some(x => x !== filler) ? ' (' + list.join(', ') + ')' : ''}` : 'no extra skins');
      }
    }
    if (o.ctp) {
      if (h.par !== 3 || !sideOn(r) || !amt(r.side.ctp)) notes.push('Closest to the pin only counts on a par 3 with that bet on.');
      else { if ((r.side.ctpWin || {})[i] !== pi) changes.push({ key: 'ctp', pi, v: pi }); said.push('closest to the pin'); }
    }
    parts += said.length;
    if (said.length) summary.push(`${name}: ${said.join(', ')}`);
  });
  return { changes, summary, notes: [...new Set(notes)], parts };
}
// Speech engines offer a few guesses at what was said; use the one that makes the most sense as golf.
function sayBest(texts, r, i) {
  let best = null;
  texts.filter(Boolean).forEach(text => { const res = parseSay(text, r, i); res.text = text; if (!best || res.parts > best.parts) best = res; });
  return best || Object.assign(parseSay('', r, i), { text: '' });
}
function applySay(r, i, res) {
  const list = [];
  res.changes.forEach(c => {
    if (c.key === 'ctp') { r.side.ctpWin = r.side.ctpWin || {}; list.push({ key: 'ctp', i, prev: r.side.ctpWin[i] ?? null }); r.side.ctpWin[i] = c.v; return; }
    list.push({ key: c.key, pi: c.pi, i, prev: c.key === 'bx' ? r.bx[c.pi][i].slice() : r[c.key][c.pi][i] });
    r[c.key][c.pi][i] = c.v;
  });
  if (!list.length) return 0;
  if (list.some(x => x.key === 'p' || x.key === 'fw')) r.stats = true; // so the putts and fairways you said show up
  undoPush(r, { key: 'many', i, list }); stamp(r); save('round');
  return list.length;
}

/* ---------- the microphone ---------- */
const SAY = { last: null }; // what was said on which hole, shown on that hole until you leave it
const SAY_MIC = "To allow the microphone: Android Settings → Apps → Chrome → Permissions → Microphone → Allow only while using the app. If it still won't listen: Chrome ⋮ → Settings → Site settings → Microphone, and take this app off the Blocked list.";
const SAY_ERR = {
  'not-allowed': "The app isn't allowed to use the microphone. " + SAY_MIC, 'service-not-allowed': "The app isn't allowed to use the microphone. " + SAY_MIC,
  network: "Turning speech into words needs a phone signal. Type it in the box instead, or tap the 🎤 on your keyboard.",
  'no-speech': "Didn't hear anything. Tap Listen again and start talking after the beep.",
  'audio-capture': "The microphone isn't working. Another app may be using it.",
  'language-not-supported': "Voice isn't available in this phone's language. Type it in the box instead.",
};
const sayExample = r => {
  const f = r.players.map(p => p.name.trim().split(/\s+/)[0]);
  return f.length === 1 ? '5, 2 putts, hit the fairway' : `${f[0]} 5, 2 putts, hit the fairway. ${f[1]} bogey, a sandy.${f.length > 2 ? ' Everyone else par.' : ''}`;
};
function sayBar(r, i) {
  const x = SAY.last; if (!x || x.rid !== r.id || x.i !== i) return '';
  return `<div class="said" role="status"><span class="mute small">${ic('mic')}“${esc(x.text)}”</span>${x.summary.map(l => `<div>${esc(l)}</div>`).join('')}${x.notes.map(l => `<div class="small warn">${esc(l)}</div>`).join('')}</div>`;
}
async function sayOpen() {
  const r = S.round; if (!r) return;
  const i = r.cur, h = r.holes[i], R = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, st, tx, msg, mic;
  const stop = () => { const x = rec; rec = null; if (mic) mic.disabled = false; if (x) try { x.abort(); } catch (e) { } };
  const done = texts => {
    const res = sayBest(texts, r, i);
    if (res.parts) return res;
    msg.textContent = (res.notes[0] ? res.notes.join(' ') + ' ' : '') + `Didn't catch who got what. Say a name and then a number, like “${sayExample(r)}”. Fix the words above, or tap Listen again.`;
    return undefined;
  };
  const listen = () => {
    stop(); msg.textContent = '';
    if (!R) { mic.hidden = true; st.textContent = "This browser can't listen. Type it below, or tap the 🎤 on your keyboard and talk."; return; }
    const me = rec = new R();
    let alts = [], err = '';
    me.lang = navigator.language || 'en-US'; me.interimResults = true; me.maxAlternatives = 5; me.continuous = false;
    me.onresult = e => {
      if (rec !== me) return;
      const fin = [], inter = [];
      for (let j = 0; j < e.results.length; j++) (e.results[j].isFinal ? fin : inter).push(e.results[j]);
      const n = Math.max(1, ...fin.map(x => x.length));
      alts = []; for (let a = 0; a < n; a++) alts.push(fin.map(x => (x[a] || x[0]).transcript).join(' ').trim());
      tx.value = [alts[0], ...inter.map(x => x[0].transcript)].join(' ').replace(/\s+/g, ' ').trim();
    };
    me.onerror = e => { err = e.error || 'error'; };
    me.onend = () => {
      if (rec !== me) return;
      rec = null; mic.disabled = false;
      if (alts[0]) { st.textContent = ''; const res = done(alts); if (res && dlgClose) dlgClose(res); return; }
      st.textContent = SAY_ERR[err] || (err && err !== 'aborted' ? `Voice stopped (${err}). Type it in the box instead.` : SAY_ERR['no-speech']);
    };
    try { me.start(); mic.disabled = true; st.textContent = 'Listening… say a name, then what they got.'; } catch (e) { rec = null; st.textContent = "Couldn't start the microphone. Type it in the box instead."; }
  };
  const p = openDlg(`<div class="dlg say" role="dialog" aria-modal="true" aria-labelledby="dlgt">
<p id="dlgt"><b>${ic('mic')}Hole ${esc(h.n)}: say what happened</b></p>
<p class="small" id="sayst" role="status"></p>
<textarea id="saytx" rows="3" aria-label="What you said" placeholder="${esc(sayExample(r))}"></textarea>
<p class="small warn" id="saymsg" role="alert"></p>
<div class="row"><button class="btn" data-r="mic">${ic('mic')}Listen again</button><button class="btn pri" data-r="ok">Use this</button></div>
<button class="btn ghost" data-r="x" style="width:100%;margin-top:10px">Cancel</button></div>`, e => {
    const b = e.target.closest('[data-r]'); if (!b) return undefined;
    if (b.dataset.r === 'x') return null;
    if (b.dataset.r === 'mic') { listen(); return undefined; }
    stop(); return done([tx.value]);
  }, '[data-r="x"]');
  st = modal.querySelector('#sayst'); tx = modal.querySelector('#saytx'); msg = modal.querySelector('#saymsg'); mic = modal.querySelector('[data-r="mic"]');
  listen();
  const res = await p; stop();
  if (!res || S.round !== r) return;
  const n = applySay(r, i, res);
  SAY.last = { rid: r.id, i, text: res.text, summary: res.summary, notes: res.notes };
  if (navigator.vibrate) try { navigator.vibrate(n ? [20, 60, 20] : 20); } catch (e) { }
  if (location.hash === '#hole') { const y = window.scrollY; views.hole(); window.scrollTo(0, r.cur === i ? y : 0); }
  toast(!n ? 'Nothing changed: that was already on the card' : r.cur === i ? 'Got it' : `Saved to hole ${h.n}`);
}

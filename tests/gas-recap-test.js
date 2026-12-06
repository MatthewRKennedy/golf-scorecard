const { makeBackend } = require('./gas-mock.js');
const b = makeBackend('birdies', 'eagle123');
const P = o => b.post(JSON.stringify(o)), A = o => P(Object.assign({ key: 'birdies', admin: 'eagle123' }, o));
const ok = (n, c, x = '') => console.log(c ? 'PASS' : 'FAIL', n, x);
const facts = { course: 'Maple', players: [{ name: 'Dave', gross: 88 }] };
let mode = {};
b.net.handler = (url, o) => {
  if (url.includes('api.anthropic.com')) {
    if (mode.claude === 'refuse') return { code: 200, text: JSON.stringify({ stop_reason: 'refusal', content: [] }) };
    if (mode.claude === '401') return { code: 401, text: '{"error":{"message":"invalid x-api-key"}}' };
    return { code: 200, text: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '[whispers] Dave, my son. Eighty-eight. [laughs] Jesus wept.' }] }) };
  }
  if (url.includes('/v1/voices')) return { code: 200, text: JSON.stringify({ voices: [{ voice_id: 'NEWGEORGE', name: 'George - warm' }] }) };
  if (url.includes('text-to-speech')) {
    const body = JSON.parse(o.payload);
    if (mode.voice === 'gone' && !url.includes('NEWGEORGE')) return { code: 404, text: '{"detail":{"status":"voice_not_found"}}' };
    if (mode.v3 === 'no' && body.model_id === 'eleven_v3') return { code: 400, text: '{"detail":{"status":"invalid_model"}}' };
    return { code: 200, bytes: 'MP3:' + body.model_id + ':' + body.text };
  }
  return { code: 500, text: '' };
};
b.net.handler0 = b.net.handler;
const RJ = id => JSON.stringify({ id, date: '2026-12-01', holes: [{ n: 1, par: 4 }], players: [{ name: 'Dave' }], s: [[4]] });
P({ key: 'birdies', admin: 'eagle123', rounds: ['r1', 'r2'].map(id => ({ id, updated: 1, json: RJ(id), rows: [] })) });
ok('viewer cannot make a roast', P({ key: 'birdies', action: 'recap', id: 'r1', facts }).code === 'viewonly');
ok('viewer cannot save keys', P({ key: 'birdies', action: 'setkeys', anthropicKey: 'x' }).code === 'viewonly');
ok('no key yet -> nokey', A({ action: 'recap', id: 'r1', facts }).code === 'nokey');
let j = A({ action: 'setkeys', anthropicKey: ' sk-ant-test ', elevenKey: 'el-test' });
ok('admin saves keys; status only, never the key', j.recapKeys.claude && j.recapKeys.voice && !JSON.stringify(j).includes('sk-ant'), JSON.stringify(j));
ok('sync response tells admin the key status', A({}).recapKeys.claude === true && P({ key: 'birdies' }).recapKeys === undefined);
j = A({ action: 'recap', id: 'r1', facts, narrator: 'preacher' });
const cl = b.net.calls.find(c => c.url.includes('anthropic')), body = JSON.parse(cl.o.payload);
ok('Claude request: model, version, beta, key header', body.model === 'claude-opus-5-5' && cl.o.headers['anthropic-version'] === '2026-10-21' && cl.o.headers['anthropic-beta'] === 'server-side-fallback-2026-07-01' && cl.o.headers['x-api-key'] === 'sk-ant-test');
ok('Claude request: fallbacks default, effort medium, no thinking param', body.fallbacks === 'default' && body.output_config.effort === 'medium' && !('thinking' in body));
ok('prompt carries persona, facts and audio-tag note', body.messages[0].content.includes('televangelist') && body.messages[0].content.includes('"Dave"') && body.system.includes('[laughs]'));
ok('recap returns text + mp3', j.ok && j.text.startsWith('[whispers]') && Buffer.from(j.audio, 'base64').toString().startsWith('MP3:eleven_v3:') && j.narrator === 'preacher');
const tts = b.net.calls.find(c => c.url.includes('text-to-speech'));
ok('ElevenLabs request: voice, format, key', tts.url.includes('/pqHfZKP75CvOlQylNhV4?output_format=mp3_44100_64') && tts.o.headers['xi-api-key'] === 'el-test');
j = P({ key: 'birdies', action: 'recapaudio', id: 'r1' });
ok('viewer can fetch the stored audio', j.ok && Buffer.from(j.audio, 'base64').toString().startsWith('MP3:eleven_v3') && j.text.includes('Jesus'));
// long audio is chunked across cells
b.net.handler = ((h) => (url, o) => url.includes('text-to-speech') ? { code: 200, bytes: 'X'.repeat(200000) } : h(url, o))(b.net.handler);
j = A({ action: 'recap', id: 'r2', facts });
const rec = b.sheets.find(s => s.name === 'Recaps'), row = rec.rows.find(r => r[0] === 'r2');
ok('200 KB of audio split into cells of <=45000 chars', row.slice(4).every(c => c.length <= 45001 && c[0] === '~') && row.length > 9 && P({ key: 'birdies', action: 'recapaudio', id: 'r2' }).audio === j.audio, 'cells ' + (row.length - 4));
ok('Recaps tab is hidden', rec.hidden);
// restore normal handler
b.net.handler = ((h) => (url, o) => h(url, o))(b.net.handler);
// v3 not available -> falls back to multilingual and strips tags
mode = { v3: 'no' }; b.net.handler = makeH(); j = A({ action: 'recap', id: 'r3', facts });
ok('no eleven_v3 -> multilingual_v2 without [tags]', Buffer.from(j.audio, 'base64').toString() === 'MP3:eleven_multilingual_v2:Dave, my son. Eighty-eight. Jesus wept.', Buffer.from(j.audio, 'base64').toString());
// voice gone -> looks up by name and remembers it
mode = { voice: 'gone' }; b.net.handler = makeH(); j = A({ action: 'recap', id: 'r4', facts, narrator: 'commentator' });
ok('missing voice -> found "George" by name, remembered', j.audio && JSON.parse(b.props.voiceIds).commentator === 'NEWGEORGE');
mode = { claude: 'refuse' }; b.net.handler = makeH(); j = A({ action: 'recap', id: 'r5', facts });
ok('refusal reported cleanly', j.code === 'refusal');
mode = { claude: '401' }; b.net.handler = makeH(); j = A({ action: 'recap', id: 'r5', facts });
ok('bad Anthropic key reported', j.code === 'badkey' && /rejected/.test(j.error));
// no voice key -> text only
mode = {}; b.net.handler = makeH(); A({ action: 'setkeys', elevenKey: '' }); j = A({ action: 'recap', id: 'r6', facts });
ok('no ElevenLabs key -> text only, no tags asked for', j.ok && !j.audio && JSON.parse(b.net.calls.filter(c => c.url.includes('anthropic')).pop().o.payload).system.includes('No square-bracket'));
// deleting a round removes its audio
A({ deletes: ['r1'] });
ok('deleting the round deletes its audio', P({ key: 'birdies', action: 'recapaudio', id: 'r1' }).code === 'noaudio');
function makeH() { const h0 = b.net.handler0; return h0; }

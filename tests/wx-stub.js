// Every phone test answers the app's weather requests from the recorded fixture, so no test depends on (or uses up)
// the real weather service. tests/extras.js tests the weather itself, failures included; tests/live.js asks the real one.
const fs = require('fs'), path = require('path');
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'openmeteo-current-dc.json'), 'utf8'));
module.exports = ctx => ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: FX.status, contentType: FX.contentType, headers: { 'access-control-allow-origin': '*' }, body: FX.body }));

// Fails if the app's files changed since V in sw.js was last bumped: phones would keep the old cached copy.
const { execSync } = require('child_process'), path = require('path');
const root = path.join(__dirname, '..'), sh = c => execSync(c, { cwd: root, encoding: 'utf8' }).trim();
const V = (require('fs').readFileSync(path.join(root, 'sw.js'), 'utf8').match(/const V = '([^']+)'/) || [])[1];
const APP = ['index.html', 'app.css', 'manifest.webmanifest', 'icon.svg', 'js', 'google-sheet/Code.gs'];
// the commit that set the current V (or the working tree, if V was just bumped and not committed yet)
const vNow = sh(`git log -1 --format=%H -S"const V = '${V}'" -- sw.js`);
const bumpedNow = sh('git diff HEAD -- sw.js').includes(`+const V = '${V}'`);
const changed = bumpedNow ? [] : sh(`git diff --name-only ${vNow || 'HEAD'} -- ${APP.join(' ')}`).split('\n').filter(Boolean);
const ok = !changed.length;
console.log((ok ? 'PASS ' : 'FAIL ') + `app files unchanged since V was set to ${V}` + (ok ? '' : `  → bump V in sw.js; changed: ${changed.join(', ')}`));
console.log(ok ? 'ALL PASSED' : 'SOME FAILED'); process.exitCode = ok ? 0 : 1;

# Golf Scorecard: notes for Claude

A phone web app (PWA) for a group of golf buddies: GPS course and hole finding, scoring for up to 6, skins, nassau, closest to the pin, settle-up, WHS handicaps, stats, a shared Google Sheet history, reading scorecard photos with Claude (via the Sheet script's `scancard` action), and explicit AI roasts. The owner plays on a Samsung Galaxy S Ultra (Chrome) and is not a developer: explain things in plain language, give click-by-click steps, and test before reporting.

## Where it lives
- Live app: GitHub Pages, **https://matthewrkennedy.github.io/golf-scorecard/**, served from the branch **`claude/golf-scoring-app-klss73`** (folder `/`). Pushing to that branch updates the live app within minutes; phones pick up the new version on their next open.
- A new session usually gets its own `claude/...` branch. Work there if you like, but the change only goes live once it reaches `claude/golf-scoring-app-klss73`: ask the owner before pushing to it, or before suggesting a switch of the Pages branch.
- User-facing docs: `README.md` (features) and `SETUP.md` (setup guide, written for a non-technical reader). Keep both current when behaviour changes.

## Code
- No build step. `index.html` loads classic scripts sharing one global scope, in order: `js/core.js` (state, storage, scoring, dialogs), `osm.js` (OpenStreetMap course lookup), `stats.js` (history, players, handicaps, trends), `sync.js` (Google Sheet), `share.js` (scorecard picture), `recap.js` (roasts), `bets.js` (side bets, settle-up, undo, season), `app.js` (screens, router, startup). Top-level names must be unique across files.
- **Bump `V` in `sw.js` on every change to the app's files**, or phones keep the old cached version.
- `google-sheet/Code.gs` is the Apps Script backend. The owner pastes it into their Sheet by hand, so after changing it, **tell them to update the script**: copy it (app: Shared history → Copy the script), paste over the old code, put their passphrase and admin password back in the two lines near the top, save, then Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy. Never "New deployment" (it changes the address and disconnects every phone). The repo copy must keep the placeholders `change-this-passphrase` and `change-this-admin-password`.
- State is in `localStorage` under `gs.*` (round, rounds, roster, courses, outbox, sync, settings, undo). The Sheet has a visible **Scores** tab and hidden **Data / Courses / Players / Deleted / Recaps** tabs.
- Conventions: `esc()` for anything put into HTML; `stamp(obj)` on every edit (newest edit wins across phones); `dict()` for objects keyed by data, `badId()` to refuse `__proto__`-style keys; money in whole cents; check `canEdit()` before changing anything (view-only phones can't); API keys live only in the script's properties, never on phones or in the repo.
- Player bios (`roster[].bio`, 300 characters) feed every roast. Roast rules (in `Code.gs` and the built-in joke book in `recap.js`): explicit and crude, religious jokes fine, but no slurs and no jokes attacking race, ethnicity, nationality, sexuality, gender or disability. Keep that line.

## Testing
- `bash tests/run-all.sh` runs everything (about 20 minutes; `quick` skips the long ones and takes about 8). Run long commands in the background: a single foreground command stops after 10 minutes. It serves the app on `http://localhost:8765`. Tests use Playwright's Chromium at a Galaxy-sized 384×832 viewport, and `tests/gas-mock.js` runs the real `Code.gs` in Node with fake Google services.
- Syntax check: `cat js/core.js js/osm.js js/stats.js js/sync.js js/share.js js/recap.js js/bets.js js/app.js > /tmp/all.js && node --check /tmp/all.js`
- Duplicate globals: `grep -hoE "^(const|let|function|async function) [A-Za-z0-9_$]+" js/*.js | awk '{print $NF}' | sort | uniq -d` (must print nothing).
- `tests/perf.js 400` times every screen with 400 rounds. `tests/monkey.js <actions> <seeds>` is a random-tap run. Screenshots go to `tests/out/` (not committed).
- When adding a feature, add a test file for it to `tests/` and to `run-all.sh`.
- `node tests/live.js` checks course lookup against the real OpenStreetMap servers (Overpass for maps, Nominatim for place search). The owner's cloud environment **golf-scorecard** allows those hosts; the Default environment doesn't. Overpass servers are volunteer-run and often down or overloaded: `js/osm.js` tries several, skips ones answering with error pages, asks Nominatim for the nearby list at the same time (shown after 6 seconds if Overpass hasn't answered, replaced when it does), hides small unnamed outlines, and gives a blank card if a course's map can't load. The main server (overpass-api.de) refuses connections from the cloud sandbox, so live runs here only exercise the mirrors.

## Known gaps (not fixed, owner informed)
Group passphrase has no guess limit; 27-hole courses numbered 1–9 per nine can mix holes; every sync downloads the whole history; a phone holds roughly 900–1,500 rounds; Back doesn't step back a hole; on iPhones roast audio may need a second tap; a hole roast being written at the moment the app is closed is lost.

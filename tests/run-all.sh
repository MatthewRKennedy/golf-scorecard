#!/usr/bin/env bash
# Runs every test and prints one line per suite. Needs Node and Playwright with Chromium
# (both come with Claude Code's cloud sessions). Serves the app on http://localhost:8765 if nothing is there yet.
# Usage: bash tests/run-all.sh            (about 30 minutes)
#        bash tests/run-all.sh quick      (skips the long end-to-end and random-tap runs; about 12)
# Real servers (needs the golf-scorecard cloud environment): node tests/live.js   (about 8 minutes)
cd "$(dirname "$0")" || exit 1
if ! curl -s -o /dev/null http://127.0.0.1:8765/; then
  (cd .. && setsid nohup python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1 < /dev/null &)
  for _ in $(seq 1 20); do curl -s -o /dev/null http://127.0.0.1:8765/ && break; sleep 0.5; done
fi
fail=0
run() {
  local out; out=$(timeout 900 node "$@" 2>&1); local code=$?
  if [ $code -ne 0 ] || echo "$out" | grep -qE "^FAIL|SOME FAILED|PROBLEMS FOUND|Uncaught|TimeoutError|ERRORS [A-Z]* ?\[[^]]"; then
    echo "FAILED  $*"; echo "$out" | grep -E "^FAIL|Error|ERRORS" | head -8 | sed 's/^/        /'; fail=1
  else echo "ok      $*"; fi
}
# Google Sheet script (runs the real Code.gs in Node)
for t in gas-mock.js gas-fix-test.js gas-recap-test.js gas-scorer-test.js gas-scan-test.js gas-sheet-test.js gas-prompt-test.js; do run "$t"; done
# the phone app in a Galaxy-sized Chromium
for t in version.js regress.js bio.js paste.js resume.js mapdown.js fixtures.js resilience.js scan.js findcard.js voice.js extras.js holeview.js strokes.js share-roasts.js look.js holemap.js oldimport.js e2e.js e2e2.js e2e3.js e2e4.js e2e7.js e2e9.js; do run "$t"; done
if [ "$1" != "quick" ]; then
  for t in e2e5.js e2e6.js e2e8.js journey.js; do run "$t"; done
  run monkey.js 300 1,2
  run perf.js 400
fi
[ $fail -eq 0 ] && echo "ALL SUITES PASSED" || echo "SOME SUITES FAILED"
exit $fail

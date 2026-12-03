#!/usr/bin/env bash
# Run every suite. The logic and DOM tests are dependency-light; the browser
# suite needs Playwright + Chromium and is skipped (not failed) if absent.
set -uo pipefail
cd "$(dirname "$0")"

rc=0

echo "── logic ──────────────────────────────────────────"
./run-logic.sh || rc=1

echo
echo "── dom ────────────────────────────────────────────"
if node -e "require('jsdom')" >/dev/null 2>&1; then
  ./run-dom.sh || rc=1
else
  echo "  skipped — run: npm install   (in tests/)"
fi

echo
echo "── browser ────────────────────────────────────────"
if node -e "require('playwright')" >/dev/null 2>&1; then
  ./run-browser.sh || rc=1
else
  echo "  skipped — run: npm install && npx playwright install chromium"
fi

echo
if [ "$rc" -eq 0 ]; then echo "all suites green"; else echo "FAILURES — see above"; fi
exit "$rc"

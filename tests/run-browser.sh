#!/usr/bin/env bash
# Browser tests: drive the real page in headless Chromium with Playwright.
#
# Checks what jsdom cannot: actual layout, wire routing, wrapping, focus
# highlighting and console errors. Screenshots land in tests/shots/.
#
# Needs `npm install` plus `npx playwright install chromium` in this directory.
# On a bare Linux box Chromium also needs its system libraries:
#   npx playwright install-deps chromium
set -euo pipefail
cd "$(dirname "$0")"
node browser.js

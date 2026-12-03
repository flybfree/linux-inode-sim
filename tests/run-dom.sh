#!/usr/bin/env bash
# DOM tests: load the built index.html in jsdom and assert against the real
# rendered markup. Needs `npm install` in this directory first.
set -euo pipefail
cd "$(dirname "$0")"
node dom.js

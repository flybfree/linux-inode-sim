#!/usr/bin/env bash
# Logic tests: drive the filesystem engine headlessly.
#
# logic.js is not a module — it is concatenated after the engine parts and run
# as one script, so it can reach `state`, `execLine`, `resolve` etc. as plain
# globals, exactly as the browser does. It stubs the DOM itself.
set -euo pipefail
cd "$(dirname "$0")"

cat ../src/p3_core.js ../src/p4_cmds.js ../src/p6a_fill.js logic.js > .logic-run.js
node .logic-run.js

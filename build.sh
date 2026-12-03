#!/usr/bin/env bash
# Rebuild index.html from the parts in src/.
#
# The sim ships as a single self-contained HTML file. It is assembled from the
# parts below because the whole thing is too large to author in one pass, and
# splitting it keeps the CSS / engine / commands / renderer / UI reviewable.
#
#   src/p1_head.html   doctype, <head>, all CSS
#   src/p2_body.html   body markup, header controls, the three panes, <svg id="wires">
#   src/p3_core.js     filesystem model: state, allocation, path resolution
#   src/p4_cmds.js     every command implementation + the shell dispatcher
#   src/p5_render.js   rendering the three columns and drawing the wires
#   src/p6a_fill.js    the `fill` teaching helper (kept separate so the logic
#                      harness can load it without touching the DOM)
#   src/p6b_ui.js      terminal I/O, scenarios, event wiring, boot
#
# Order matters: p1/p2 open the document and the <script>, p6b closes nothing
# (build.sh appends the closing tags).
set -euo pipefail
cd "$(dirname "$0")"

cat src/p1_head.html \
    src/p2_body.html \
    src/p3_core.js \
    src/p4_cmds.js \
    src/p5_render.js \
    src/p6a_fill.js \
    src/p6b_ui.js > index.html

printf '\n</script>\n</body>\n</html>\n' >> index.html

echo "built index.html ($(wc -c < index.html) bytes)"

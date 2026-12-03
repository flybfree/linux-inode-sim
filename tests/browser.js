const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const shot = n => path.join(SHOTS, n);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 }, deviceScaleFactor: 1.5 });
  const errors = [], logs = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); else logs.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));

  await page.goto('file://' + path.join(ROOT, 'index.html'));
  await page.waitForTimeout(700);

  let pass = 0, failn = 0;
  const ok = (c, l, x) => { if (c) { pass++; console.log('  ok   ' + l); } else { failn++; console.log('  FAIL ' + l + (x !== undefined ? ' → ' + x : '')); } };

  const layout = await page.evaluate(() => {
    const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
    return {
      dirs: r('#col-dirs'), inodes: r('#col-inodes'), blocks: r('#col-blocks'),
      board: r('#board'), term: r('.pane'),
      docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyOverflowY: document.body.scrollHeight - document.body.clientHeight,
      wirePaths: document.querySelectorAll('#wires > path').length,
      wireLen: [...document.querySelectorAll('#wires > path')].reduce((s, p) => s + (p.getTotalLength ? p.getTotalLength() : 0), 0),
      svgBox: (() => { const b = document.querySelector('#wires').getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; })(),
      cards: document.querySelectorAll('#col-dirs .card').length,
      irows: document.querySelectorAll('#col-inodes .irow').length,
      blks: document.querySelectorAll('#col-blocks .blk').length,
    };
  });
  console.log('\n\u001b[1mlayout\u001b[0m');
  ok(layout.dirs && layout.inodes && layout.blocks, 'three columns present');
  ok(layout.dirs.x < layout.inodes.x && layout.inodes.x < layout.blocks.x, 'columns ordered left→right', JSON.stringify([layout.dirs.x, layout.inodes.x, layout.blocks.x]));
  ok(layout.inodes.x - (layout.dirs.x + layout.dirs.w) >= 20, 'gutter between dirs and inodes', layout.inodes.x - (layout.dirs.x + layout.dirs.w));
  ok(layout.blocks.x - (layout.inodes.x + layout.inodes.w) >= 20, 'gutter between inodes and blocks', layout.blocks.x - (layout.inodes.x + layout.inodes.w));
  ok(layout.docOverflowX <= 0, 'no horizontal page overflow', layout.docOverflowX);
  ok(layout.bodyOverflowY <= 2, 'no vertical page overflow (app fits viewport)', layout.bodyOverflowY);
  ok(layout.wirePaths > 8, 'wires rendered', layout.wirePaths);
  ok(layout.wireLen > 500, 'wires have real length', Math.round(layout.wireLen));
  ok(layout.svgBox.w > 800 && layout.svgBox.h > 300, 'svg overlay sized to canvas', JSON.stringify(layout.svgBox));
  ok(layout.cards >= 3 && layout.irows >= 8 && layout.blks >= 4, 'content populated', JSON.stringify([layout.cards, layout.irows, layout.blks]));

  await page.screenshot({ path: shot('shot1-boot.png') });

  // run a scenario to a state with hard links + symlinks
  await page.evaluate(() => {
    ['touch report.txt', 'echo quarterly numbers here > report.txt',
     'ln report.txt report-hard.txt', 'ln -s report.txt report-latest',
     'ln -s /data/backup.db data-link', 'mkdir out', 'touch out/summary.csv',
     'ln -s missing.txt dangling'].forEach(c => runLine(c));
    state.focus = null; render();
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: shot('shot2-rich.png') });

  const rich = await page.evaluate(() => ({
    paths: document.querySelectorAll('#wires > path').length,
    sym: document.querySelectorAll('#wires > path.w-sym').length,
    hard: document.querySelectorAll('#wires > path.w-hard').length,
    data: document.querySelectorAll('#wires > path.w-data').length,
    orphan: [...document.querySelectorAll('.irow')].filter(r => r.textContent.includes('unlinked')).length,
  }));
  console.log('\n\u001b[1mafter building a rich filesystem\u001b[0m');
  ok(rich.hard > 8, 'hard-link wires', rich.hard);
  ok(rich.data > 4, 'data wires', rich.data);
  ok(rich.sym >= 2, 'symlink wires (dangling ones get none, by design)', rich.sym);

  // focus a symlink: should light up symlink inode -> target inode, plus reverse edges
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#col-dirs .row')].filter(r => r.textContent.includes('report-latest'));
    rows[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await page.waitForTimeout(250);
  const hot = await page.evaluate(() => ({
    hot: document.querySelectorAll('#wires > path.hot').length,
    casing: document.querySelectorAll('#wires > path.casing').length,
    hlRows: document.querySelectorAll('.row.hl').length,
    hlInos: document.querySelectorAll('.irow.hl').length,
    hlBlks: document.querySelectorAll('.blk.hl').length,
  }));
  console.log('\n\u001b[1mfocusing a symlink\u001b[0m');
  ok(hot.hot >= 3, 'symlink focus lights up several wires', hot.hot);
  ok(hot.casing === hot.hot, 'casing matches hot count', hot.casing + '/' + hot.hot);
  ok(hlOk(hot), 'name, inode and block all highlighted', JSON.stringify(hot));
  function hlOk(h) { return h.hlRows >= 1 && h.hlInos >= 2 && h.hlBlks >= 1; }
  await page.screenshot({ path: shot('shot3-focus-symlink.png') });

  // the "deleted but open" money shot
  await page.evaluate(() => {
    ['rm report.txt', 'open report-hard.txt', 'rm report-hard.txt'].forEach(c => runLine(c));
  });
  await page.waitForTimeout(250);
  const orphan = await page.evaluate(() => {
    const r = [...document.querySelectorAll('.irow')].find(x => x.textContent.includes('unlinked'));
    return { present: !!r, cls: r ? r.className : '', txt: r ? r.textContent.replace(/\s+/g, ' ').trim() : '' };
  });
  console.log('\n\u001b[1mdeleted-but-open inode\u001b[0m');
  ok(orphan.present, 'orphaned inode row shown', orphan.txt);
  ok(/t-orphan/.test(orphan.cls), 'orphan styling applied');
  ok(/fd×1/.test(orphan.txt) && /unlinked/.test(orphan.txt), 'badges shown', orphan.txt);
  await page.screenshot({ path: shot('shot4-orphan.png') });

  // terminal typing
  await page.click('#cmd');
  await page.type('#cmd', 'ls -li');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await page.type('#cmd', 'stat notes.txt');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const termTxt = await page.evaluate(() => document.querySelector('#term').innerText);
  ok(/Inode:\s+\d+\s+Links:\s+\d/.test(termTxt), 'stat output in terminal', (termTxt.match(/Inode.*/) || ['none'])[0]);
  await page.screenshot({ path: shot('shot5-terminal.png') });

  // inode exhaustion view
  await page.evaluate(() => { runLine('fill 40'); runLine('df -i'); });
  await page.waitForTimeout(250);
  await page.screenshot({ path: shot('shot6-full.png') });
  const gauge = await page.evaluate(() => document.querySelector('#g-ino').className + ' | ' + document.querySelector('#g-ino .v').textContent);
  ok(/hot/.test(gauge), 'inode gauge turns hot when nearly full', gauge);

  // narrow viewport
  await page.setViewportSize({ width: 900, height: 1000 });
  await page.waitForTimeout(300);
  const narrow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(narrow <= 0, 'responsive: no horizontal overflow at 900px', narrow);
  await page.screenshot({ path: shot('shot7-narrow.png'), fullPage: false });

  console.log('\n\u001b[1mconsole\u001b[0m');
  ok(errors.length === 0, 'no console errors', errors.join(' | '));

  console.log('\n' + (failn ? '\u001b[31m' : '\u001b[32m') + `${pass} passed, ${failn} failed\u001b[0m`);
  await browser.close();
  process.exit(failn ? 1 : 0);
})();

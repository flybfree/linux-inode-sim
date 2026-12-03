/* --------------------------------------------------------------- terminal */
const termEl = $('#term'), cmdEl = $('#cmd');

function printLines(lines) {
  for (const l of lines) {
    const s = document.createElement('span');
    s.className = 'ln ' + (l.c || '');
    s.textContent = l.t;
    termEl.appendChild(s);
  }
  termEl.parentElement.scrollTop = termEl.parentElement.scrollHeight;
}
function echoPrompt(text) {
  printLines([{ t: `${'student@linux'}:${cwdStr()}$ ${text}`, c: 'c-hdr' }]);
}

function fmtNote(md) {
  if (!md) return '';
  return md
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/`([^`]+)`/g, (m, x) => {
      const cls = /^(ln|ln -s|rm|mv|cp|open|close|unlink|rename|link|symlink|chmod|touch|df|cat|echo|stat|readlink|find)$/.test(x) ? ' class="k"'
        : /^(i_nlink|Links|Inode|Blocks|nlink)$/.test(x) ? ' class="k"'
        : /^(hard link|symlink|symbolic link)$/.test(x) ? ' class="p"' : '';
      return `<code${cls}>${x}</code>`;
    })
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>');
}
function setNote(res, cmd) {
  const box = $('#explain');
  if (!res) return;
  const parts = [`<h3>${esc(cmd || '')}</h3>`];
  if (res.warn) parts.push(`<div class="warn"><b>⚠ </b>${fmtNote(res.warn)}</div>`);
  if (res.note) parts.push(`<p>${fmtNote(res.note)}</p>`);
  if (!res.note && !res.warn) parts.push('<p class="c-dim" style="color:var(--dimmer)">No inode-level change worth narrating.</p>');
  box.innerHTML = parts.join('');
}

function runLine(line, opts = {}) {
  const trimmed = line.trim();
  if (!trimmed) return;
  if (!opts.quiet) echoPrompt(trimmed);
  let res;
  try { res = execLine(trimmed); }
  catch (e) { printLines([L(`internal sim error: ${e.message}`, 'c-err')]); console.error(e); return; }
  if (!res) { render(); return; }
  if (res.lines && res.lines.length) printLines(res.lines);
  if (res.focus) state.focus = res.focus;
  if (res.touched) {
    requestAnimationFrame(() => {
      res.touched.forEach(ino => {
        const el = canvas.querySelector(`[data-i$="|${ino}"]`);
        if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
      });
    });
  }
  setNote(res, trimmed);
  render();
}

/* ------------------------------------------------------------- scenarios */
const SCENARIOS = [
  { t: '1 · Anatomy of a file', d: 'a name, an inode, and some blocks',
    steps: ['touch todo.txt', 'ls -li', 'echo buy milk > todo.txt', 'stat todo.txt', 'ls -li'] },
  { t: '2 · Hard link: two names, one inode', d: 'ln costs nothing but a directory row',
    steps: ['ln notes.txt memo.txt', 'ls -li', 'stat notes.txt', 'echo extra line >> memo.txt', 'cat notes.txt'] },
  { t: '3 · rm is really unlink()', d: 'delete a name, not a file',
    steps: ['rm notes.txt', 'ls -li', 'cat memo.txt', 'stat memo.txt'] },
  { t: '4 · The last name goes', d: 'now the blocks are actually freed',
    steps: ['df', 'rm memo.txt', 'df', 'df -i'] },
  { t: '5 · Deleted but still open', d: 'the classic "why is my disk full"',
    steps: ['touch log.txt', 'echo first line > log.txt', 'df', 'open log.txt', 'rm log.txt', 'lsof', 'df', 'close', 'df'] },
  { t: '6 · A symlink stores a path', d: 'its own inode, its own number',
    steps: ['echo the real file > target.txt', 'ln -s target.txt latest', 'ls -l', 'readlink latest', 'stat latest', 'stat -L latest', 'cat latest'] },
  { t: '7 · Dangling, then resurrected', d: 'proof that a link is only text',
    steps: ['rm target.txt', 'cat latest', 'file latest', 'echo brand new file > target.txt', 'cat latest', 'stat -L latest'] },
  { t: '8 · Hard link vs symlink under rm', d: 'the difference in one screen',
    steps: ['echo payload > real.txt', 'ln real.txt hard.txt', 'ln -s real.txt sym.txt', 'ls -li', 'rm real.txt', 'cat hard.txt', 'cat sym.txt'] },
  { t: '9 · Hard links cannot cross filesystems', d: 'EXDEV, and why',
    steps: ['mount', 'ls -li /data', 'ln /data/backup.db ./boring', 'ln -s /data/backup.db ./boring', 'ls -l', 'cat boring'] },
  { t: '10 · cp vs ln vs mv', d: 'three commands, three very different costs',
    steps: ['echo payload > a.txt', 'cp a.txt copy.txt', 'ln a.txt hard.txt', 'mv a.txt moved.txt', 'ls -li', 'stat copy.txt', 'stat hard.txt', 'stat moved.txt'] },
  { t: '11 · Directories are files too', d: 'their data is a name→inode table',
    steps: ['mkdir docs', 'stat docs', 'mkdir docs/api', 'stat docs', 'ls -a', 'touch docs/api/x.md', 'ls -l docs/api'] },
  { t: '12 · Symlink loops', d: 'ELOOP and the 8-hop limit',
    steps: ['ln -s loopb loopa', 'ln -s loopa loopb', 'ls -l', 'cat loopa', 'readlink loopa'] },
  { t: '13 · Run out of inodes', d: 'a "full" disk with nothing on it',
    steps: ['df', 'df -i', 'fill 40', 'df', 'df -i', 'touch newfile.txt'] },
];

function renderScens() {
  const box = $('#scens');
  box.innerHTML = '';
  SCENARIOS.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'scnbtn' + (state.scenario === i ? ' on' : '');
    const prog = state.scenario === i ? `<span style="color:var(--accent)">step ${state.sstep}/${s.steps.length}</span>` : '';
    b.innerHTML = `<div class="t">${esc(s.t)} ${prog}</div><div class="d">${esc(s.d)}</div>`;
    b.onclick = () => {
      if (state.scenario !== i) { state.scenario = i; state.sstep = 0; }
      advanceScenario();
    };
    box.appendChild(b);
  });
}
function advanceScenario() {
  if (state.scenario == null) { state.scenario = 0; state.sstep = 0; }
  const s = SCENARIOS[state.scenario];
  if (state.sstep >= s.steps.length) {
    printLines([L(`— ${s.t}: done. Pick another scenario, or poke around yourself. —`, 'c-dim')]);
    state.sstep = 0; renderScens(); return;
  }
  runLine(s.steps[state.sstep++]);
  renderScens();
}

/* ------------------------------------------------------------------ input */
const CHIPS = ['ls -li', 'stat notes.txt', 'touch x', 'echo hi > x', 'ln notes.txt n2', 'ln -s notes.txt lat',
               'rm n2', 'cat lat', 'readlink lat', 'mkdir d', 'cp notes.txt c2', 'mv notes.txt m2',
               'open notes.txt', 'lsof', 'close', 'df', 'df -i', 'fill 20', 'find -inum 13', 'tree', 'mount', 'help'];

function complete(tok) {
  const eq = tok.lastIndexOf('=') + 1;
  let path = tok.slice(eq);
  const slash = path.lastIndexOf('/');
  const dirPart = slash >= 0 ? path.slice(0, slash + 1) : '';
  const base = slash >= 0 ? path.slice(slash + 1) : path;
  const dirRaw = dirPart || '.';
  const r = resolve(dirRaw, true);
  if (r.err) return null;
  const fs = state.fss[r.fs]; const d = fs.inodes[r.ino];
  if (d.type !== 'dir') return null;
  const cands = d.entries.filter(e => e.name !== '.' && e.name.startsWith(base)).map(e => e.name);
  if (!cands.length) return null;
  if (cands.length === 1) {
    const isDir = fs.inodes[d.entries.find(e => e.name === cands[0]).ino].type === 'dir';
    return tok.slice(0, eq) + dirPart + cands[0] + (isDir ? '/' : ' ');
  }
  printLines([L(cands.join('   '), 'c-dim')]);
  return tok;
}

cmdEl.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    const v = cmdEl.value;
    if (v.trim()) { state.history.push(v); state.hix = state.history.length; }
    cmdEl.value = '';
    runLine(v);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (state.hix > 0) { state.hix--; cmdEl.value = state.history[state.hix] || ''; }
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (state.hix < state.history.length - 1) { state.hix++; cmdEl.value = state.history[state.hix] || ''; }
    else { state.hix = state.history.length; cmdEl.value = ''; }
  } else if (e.key === 'Tab') {
    e.preventDefault();
    const v = cmdEl.value;
    const m = v.match(/(\S*)$/);
    const tok = m ? m[1] : '';
    const res = complete(tok);
    if (res != null) cmdEl.value = v.slice(0, v.length - tok.length) + res;
  } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
    e.preventDefault(); termEl.innerHTML = '';
  }
});

/* ------------------------------------------------------------- interaction */
canvas.addEventListener('click', e => {
  const row = e.target.closest('[data-e],[data-i],[data-b]');
  if (!row) { if (state.focus) { state.focus = null; render(); } return; }
  if (row.dataset.e) { state.focus = { fs: row.dataset.fs, ino: +row.dataset.ino }; }
  else if (row.dataset.i) { const [fs, ino] = row.dataset.i.split('|'); state.focus = { fs, ino: +ino }; }
  else if (row.dataset.b) { const [fs, id] = row.dataset.b.split('|');
    const own = state.fss[fs].blocks[id]; if (own) state.focus = { fs, ino: own.owner }; }
  render();
});
let rafPending = false;
canvas.addEventListener('mouseover', e => {
  const row = e.target.closest('[data-e],[data-i],[data-b]');
  if (!row) return;
  let f = null;
  if (row.dataset.e) f = { fs: row.dataset.fs, ino: +row.dataset.ino };
  else if (row.dataset.i) { const [fs, ino] = row.dataset.i.split('|'); f = { fs, ino: +ino }; }
  else if (row.dataset.b) { const [fs, id] = row.dataset.b.split('|');
    const own = state.fss[fs].blocks[id]; if (own) f = { fs, ino: own.owner }; }
  if (!f) return;
  state.hover = f;
  if (!rafPending) { rafPending = true; requestAnimationFrame(() => { rafPending = false; render(); }); }
});
canvas.addEventListener('mouseleave', () => { state.hover = null; render(); });
$('#board').addEventListener('scroll', () => { if (!rafPending) { rafPending = true; requestAnimationFrame(() => { rafPending = false; drawWires(); }); } });
window.addEventListener('resize', () => drawWires());
$('#opt-wires').addEventListener('change', render);
$('#opt-hidden').addEventListener('change', render);
$('#fsel').addEventListener('change', render);
$('#btn-reset').addEventListener('click', () => { bootFS(); termEl.innerHTML = ''; state.scenario = null; state.sstep = 0; welcome(); render(); renderScens(); });
$('#btn-help').addEventListener('click', () => runLine('help'));
$('#btn-tour').addEventListener('click', () => { if (state.scenario == null) state.scenario = 0; advanceScenario(); });
$('#chips').innerHTML = CHIPS.map(c => `<span class="chip">${esc(c)}</span>`).join('');
$('#chips').addEventListener('click', e => { if (e.target.classList.contains('chip')) runLine(e.target.textContent); });
document.addEventListener('click', e => { if (!e.target.closest('button,select,input,.chip,.scnbtn') && !window.getSelection().toString()) cmdEl.focus(); });

/* -------------------------------------------------------------------- boot */
function welcome() {
  printLines([
    L('inode/lab — a tiny Linux filesystem you can take apart.', 'c-hdr'),
    L('A "file" is two separate objects: a directory entry (a name) and an inode (everything else).', ''),
    L('Everything you create shows up on the right in three columns: names → inodes → data blocks.', ''),
    L('', ''),
  ]);
  runLine('ls -li', { quiet: true });
  printLines([L('', ''), L('Pick a Scenario on the right to start, or just type a command.', 'c-dim')]);
  $('#explain').innerHTML = `<h3>Start here</h3>
    <p>When you type <code>ls -l</code> you are looking at <b>two different objects</b> that Linux keeps apart:</p>
    <div class="key"><b>The directory entry</b> — a row in a directory's data holding
      <code>(name, inode&nbsp;#)</code>. This is the only place the filename is ever stored.</div>
    <div class="key"><b>The inode</b> — everything else about the file: size, permissions, timestamps,
      link count, and the list of data blocks. It has <b>no name</b>.</div>
    <p>Everything else follows from that split. <code>ln</code> adds a row, <code>rm</code> deletes a row,
      <code>ln -s</code> creates a <em>second</em> inode holding a path string.</p>
    <p class="c-dim" style="color:var(--dimmer)">Click any name, inode or block in the middle panel to trace
      one object all the way through the three columns.</p>`;
}

bootFS();
welcome();
renderScens();
render();
setTimeout(() => cmdEl.focus(), 60);

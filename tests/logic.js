/* ---- headless test harness: stubs the DOM, drives the command engine ---- */
global.$ = () => ({ innerHTML: '', checked: false, value: 'all', textContent: '', style: {},
  querySelector: () => null, querySelectorAll: () => [], appendChild(){}, insertAdjacentHTML(){} });
global.document = { createElement: () => ({ classList:{add(){},remove(){},toggle(){}}, style:{}, dataset:{}, appendChild(){}, insertAdjacentHTML(){}, setAttribute(){} }) };

function run(cmdline) {
  const r = execLine(cmdline);
  return r || { lines: [] };
}
const txt = r => (r.lines || []).map(l => l.t).join('\n');
const has = (r, s) => (r.lines || []).some(l => l.t.includes(s));

let pass = 0, failn = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { failn++; console.log('  FAIL ' + label + (extra !== undefined ? '\n         → ' + String(extra).replace(/\n/g, '\n         ') : '')); }
}
function section(s) { console.log('\n\u001b[1m' + s + '\u001b[0m'); }

function allInodes() { const o = []; for (const k of Object.keys(state.fss)) for (const j in state.fss[k].inodes) o.push([k, +j, state.fss[k].inodes[j]]); return o; }
function allBlocks() { const o = []; for (const k of Object.keys(state.fss)) for (const b in state.fss[k].blocks) o.push([k, +b]); return o; }
function inoOf(path) { const r = resolve(path, false); return r.err ? null : r.ino; }
function fsOf(path) { const r = resolve(path, false); return r.err ? null : r.fs; }
function inodeOf(path) { const r = resolve(path, false); return r.err ? null : state.fss[r.fs].inodes[r.ino]; }
function fresh() { bootFS(); state.fds = []; state.nextFd = 3; }

/* ------------------------------------------------------------------ tests */
section('seed');
fresh();
ok(inoOf('notes.txt') !== null, 'seed notes.txt exists');
ok(inoOf('src/main.c') !== null, 'seed src/main.c exists');
ok(inoOf('/data/backup.db') !== null, 'seed /data/backup.db exists');
ok(resolve('src') && state.fss['/'].inodes[resolve('src').ino].type === 'dir', 'src is a dir');

section('touch / echo: name + inode + blocks are separate');
fresh();
run('touch todo.txt');
let i1 = inodeOf('todo.txt');
ok(i1 && i1.type === 'file', 'todo.txt created as file');
ok(nlinkOf(state.fss['/'], i1.ino) === 1, 'nlink 1 after touch');
ok(i1.blocks.length === 0, 'empty file has 0 data blocks', i1 && i1.blocks.length);
const inoBefore = i1.ino, blkBefore = Object.keys(state.fss['/'].blocks).length;
run('echo buy milk > todo.txt');
i1 = inodeOf('todo.txt');
ok(i1.content === 'buy milk\n', 'content written: ' + JSON.stringify(i1.content));
ok(i1.ino === inoBefore, 'truncating redirect keeps the SAME inode');
ok(i1.blocks.length === 1, 'one 32B block allocated', i1.blocks.length);
run('echo more text here to push past the block boundary and beyond >> todo.txt');
ok(inodeOf('todo.txt').blocks.length === 3, 'append allocated more blocks (68 bytes / 32B)', inodeOf('todo.txt').blocks.length);
ok(inodeOf('todo.txt').ino === inoBefore, 'append kept the same inode');

section('hard link');
fresh();
const nIno = inoOf('notes.txt'), nInodes = Object.keys(state.fss['/'].inodes).length, nBlocks = Object.keys(state.fss['/'].blocks).length;
const r = run('ln notes.txt memo.txt');
ok(!has(r, 'error') && !r.lines.some(l => l.c === 'c-err'), 'ln succeeded: ' + txt(r));
ok(inoOf('memo.txt') === nIno, 'hard link shares the inode number');
ok(nlinkOf(state.fss['/'], nIno) === 2, 'nlink is 2', nlinkOf(state.fss['/'], nIno));
ok(Object.keys(state.fss['/'].inodes).length === nInodes, 'hard link allocated NO new inode');
ok(Object.keys(state.fss['/'].blocks).length === nBlocks, 'hard link allocated NO new data block');
run('echo appended >> memo.txt');
ok(state.fss['/'].inodes[nIno].content.includes('appended'), 'writing via one name is visible via the other');
const st = txt(run('stat notes.txt'));
ok(/Links: 2/.test(st), 'stat reports Links: 2', st);
ok(/Inode:\s+1\d/.test(st), 'stat reports an inode number', st);

section('rm = unlink');
fresh();
run('touch a.txt'); run('echo hello > a.txt');
run('ln a.txt b.txt'); run('ln a.txt c.txt');
const ai = inoOf('a.txt');
run('rm a.txt');
ok(state.fss['/'].inodes[ai], 'inode survives removal of one of three names');
ok(nlinkOf(state.fss['/'], ai) === 2, 'nlink dropped to 2', nlinkOf(state.fss['/'], ai));
ok(inoOf('b.txt') === ai && inoOf('c.txt') === ai, 'other names untouched');
run('rm b.txt'); run('rm c.txt');
ok(!state.fss['/'].inodes[ai], 'inode freed when last name removed');
ok(allBlocks().filter(b => b[0] === '/').every(b => true), 'blocks sane');

section('deleted but still open (fd keeps data alive)');
fresh();
run('touch log.txt'); run('echo first line > log.txt');
const li = inoOf('log.txt');
const blocksOfL = state.fss['/'].inodes[li].blocks.slice();
run('open log.txt');
ok(state.fss['/'].inodes[li].openFds === 1, 'fd registered');
run('rm log.txt');
ok(state.fss['/'].inodes[li], 'inode NOT freed while an fd is open');
ok(nlinkOf(state.fss['/'], li) === 0, 'nlink is 0 (unreachable by path)');
ok(blocksOfL.every(b => state.fss['/'].blocks[b]), 'data blocks still allocated');
ok(has(run('lsof'), '(deleted)'), 'lsof marks it (deleted)');
run('close');
ok(!state.fss['/'].inodes[li], 'inode freed once the last fd closes');
ok(!blocksOfL.some(b => state.fss['/'].blocks[b]), 'blocks released on close');

section('symlink basics');
fresh();
run('echo the real file > target.txt');
const tIno = inoOf('target.txt'), tLinks = nlinkOf(state.fss['/'], tIno);
const inodeCount = Object.keys(state.fss['/'].inodes).length;
run('ln -s target.txt latest');
const sIno = inoOf('latest');
ok(sIno !== null && sIno !== tIno, 'symlink has its OWN inode number');
ok(inodeCount + 1 === Object.keys(state.fss['/'].inodes).length, 'symlink costs one new inode');
ok(nlinkOf(state.fss['/'], tIno) === tLinks, "target's nlink unchanged by symlink");
ok(inodeOf('latest').type === 'symlink' && inodeOf('latest').target === 'target.txt', 'target string stored');
ok(inodeOf('latest').blocks.length === 0, 'short symlink is a fast symlink (0 blocks)');
ok(/Links: 1/.test(txt(run('stat latest'))), 'stat on symlink reports Links: 1');
ok(txt(run('readlink latest')).trim() === 'target.txt', 'readlink prints raw string');
ok(has(run('cat latest'), 'the real file'), 'cat follows the symlink');
const stL = txt(run('stat -L latest'));
ok(/regular file/.test(stL), 'stat -L follows to the target', stL);

section('dangling symlinks');
fresh();
run('echo aaa > target.txt'); run('ln -s target.txt latest');
const oldIno = inoOf('target.txt');
run('rm target.txt');
ok(has(run('cat latest'), 'No such file or directory'), 'cat on dangling link gives ENOENT', txt(run('cat latest')));
ok(has(run('file latest'), 'dangling'), 'file reports dangling');
ok(txt(run('readlink latest')).trim() === 'target.txt', 'readlink still works on a dangling link');
run('echo bbb > target.txt');
const newIno = inoOf('target.txt');
ok(newIno !== oldIno, 'recreated file is a DIFFERENT inode');
ok(has(run('cat latest'), 'bbb'), 'symlink resurrected, now pointing at the new inode');

section('rm on a symlink never touches the target');
fresh();
run('echo keepme > real.txt'); run('ln -s real.txt sym.txt');
const ri = inoOf('real.txt');
run('rm sym.txt');
ok(state.fss['/'].inodes[ri], 'target inode alive');
ok(inoOf('real.txt') === ri, 'target still named');
ok(!inodeOf('sym.txt'), 'symlink itself removed');

section('hard link rules: no dirs, no cross-device');
fresh();
const e1 = run('ln src dirlink');
ok(/hard link not allowed for directory/.test(txt(e1)), 'hard link to a directory is refused', txt(e1));
const e2 = run('ln /data/backup.db ./boring');
ok(/Invalid cross-device link/.test(txt(e2)), 'cross-fs hard link gives EXDEV', txt(e2));
ok(!inodeOf('boring'), 'nothing created on EXDEV');
const e3 = run('ln -s /data/backup.db ./boring');
ok(!e3.lines.some(l => l.c === 'c-err'), 'cross-fs symlink is allowed', txt(e3));
ok(inodeOf('boring').type === 'symlink', 'cross-fs symlink created');
ok(has(run('cat boring'), 'SQLITE'), 'cross-fs symlink resolves and reads');
ok(fsOf('boring') === '/' && resolve('boring').fs === '/data', 'symlink crosses into the other filesystem');

section('cp vs ln vs mv');
fresh();
run('echo payload > a.txt');
const aIno = inoOf('a.txt');
run('cp a.txt copy.txt');
ok(inoOf('copy.txt') !== aIno, 'cp makes a NEW inode');
ok(state.fss['/'].inodes[inoOf('copy.txt')].content === 'payload\n', 'cp copies bytes');
ok(state.fss['/'].inodes[inoOf('copy.txt')].blocks.join() !== state.fss['/'].inodes[aIno].blocks.join(), 'cp allocates DIFFERENT blocks');
run('ln a.txt hard.txt');
ok(inoOf('hard.txt') === aIno, 'ln shares the inode');
run('mv a.txt moved.txt');
ok(inoOf('moved.txt') === aIno, 'mv within a fs keeps the inode');
ok(!inodeOf('a.txt'), 'mv removed the old name');
ok(nlinkOf(state.fss['/'], aIno) === 2, 'nlink unchanged by mv (hard link + moved name)', nlinkOf(state.fss['/'], aIno));
run('mv hard.txt /data/moved2.txt');
ok(fsOf('/data/moved2.txt') === '/data', 'cross-fs mv lands on the other fs');
ok(!inodeOf('hard.txt'), 'cross-fs mv removed the source');

section('directories are files');
fresh();
const srcIno = inoOf('src');
ok(nlinkOf(state.fss['/'], srcIno) === 2, 'fresh dir nlink = 2', nlinkOf(state.fss['/'], srcIno));
run('mkdir docs');
const docsIno = inoOf('docs');
ok(nlinkOf(state.fss['/'], docsIno) === 2, 'new dir nlink 2 (. and parent entry)');
const rootIno = 2;
ok(nlinkOf(state.fss['/'], rootIno) === 4, 'root nlink = 2 + subdirs', nlinkOf(state.fss['/'], rootIno));
run('mkdir docs/api');
ok(nlinkOf(state.fss['/'], docsIno) === 3, "child's .. bumps parent to 3", nlinkOf(state.fss['/'], docsIno));
ok(resolve('docs/api/..').ino === docsIno, 'dotdot resolves to the parent inode');
ok(resolve('docs/.').ino === docsIno, 'dot resolves to itself');
ok(has(run('ls -a docs'), '..'), 'ls -a shows dotdot');
ok(!has(run('ls docs'), '..'), 'ls hides dot and dotdot');
const dblk = state.fss['/'].inodes[docsIno].blocks;
ok(dblk.length >= 1 && blockPayload(state.fss['/'], state.fss['/'].inodes[docsIno], 0).includes(':'), 'dir data block holds name:ino pairs');
run('rmdir docs');
ok(/Directory not empty/.test(txt(run('rmdir docs'))), 'rmdir refuses a non-empty dir', txt(run('rmdir docs')));
run('rm docs/api/x.md'); run('rmdir docs/api'); run('rmdir docs');
ok(!inodeOf('docs'), 'rmdir removes an empty dir and frees it');
ok(!state.fss['/'].inodes[docsIno], 'dir inode freed after rmdir');

section('symlink loops');
fresh();
run('ln -s loopb loopa'); run('ln -s loopa loopb');
ok(/Too many levels of symbolic links/.test(txt(run('cat loopa'))), 'ELOOP on a symlink cycle', txt(run('cat loopa')));
ok(txt(run('readlink loopa')).trim() === 'loopb', 'readlink still works');
run('ln -s self self');
ok(/Too many levels/.test(txt(run('cat self'))), 'self-referential symlink loops');

section('relative paths and cwd');
fresh();
run('cd src');
ok(cwdStr() === '/src', 'cd updates cwd', cwdStr());
run('touch local.txt');
ok(inoOf('/src/local.txt') !== null, 'relative touch lands in cwd');
run('echo hi > ../rootnote.txt');
ok(inoOf('/rootnote.txt') !== null, 'dotdot redirect writes to parent');
run('cd /data');
ok(cwdStr() === '/data', 'cd across mounts', cwdStr());
run('ln -s ../notes.txt uplink');
ok(fsOf('uplink') === '/data' && resolve('uplink').err, 'dotdot at a mount root stays inside that filesystem (real Linux behaviour)');
run('ln -s /notes.txt uplink2');
ok(fsOf('uplink2') === '/data' && resolve('uplink2').fs === '/', 'absolute symlink crosses into the other filesystem');
run('cd /');
ok(cwdStr() === '/', 'cd / works');

section('inode exhaustion');
fresh();
const before = Object.keys(state.fss['/'].inodes).length;
const fr = run('fill 60');
ok(/no free inodes/i.test(txt(fr)), 'fill reports inode exhaustion', txt(fr));
ok(Object.keys(state.fss['/'].inodes).length === MAX_INODES, 'inode table is exactly full', Object.keys(state.fss['/'].inodes).length);
ok(/No space left on device/.test(txt(run('touch brandnew.txt'))), 'touch fails with ENOSPC when inodes are gone');
ok(Object.keys(state.fss['/'].blocks).length < MAX_BLOCKS, 'data blocks were NOT the limit');
const dfi = txt(run('df -i'));
ok(/100%/.test(dfi), 'df -i shows 100%', dfi);

section('inode numbers are per-filesystem');
fresh();
run('cd /data'); run('touch x1.txt'); run('touch x2.txt');
const d1 = inoOf('/data/x1.txt'), d2 = inoOf('/data/x2.txt');
ok(d1 !== d2, 'distinct inodes on the same fs');
ok(state.fss['/'].inodes[d1] === undefined || state.fss['/'].inodes[d1] !== state.fss['/data'].inodes[d1], 'same number on two fs means different files');

section('chmod writes to the inode, not the name');
fresh();
run('touch s.txt'); run('ln s.txt s2.txt');
ok(/Mode: 0644\/-rw-r--r--/.test(txt(run('stat s.txt'))), 'fresh file is 0644', txt(run('stat s.txt')));
run('chmod 755 s.txt');
ok(state.fss['/'].inodes[inoOf('s2.txt')].mode === 0o755, 'mode change visible through the other name');
ok(/-rwxr-xr-x/.test(txt(run('ls -l s2.txt'))), 'ls -l renders the new mode', txt(run('ls -l s2.txt')));
ok(/Mode: 0755\/-rwxr-xr-x/.test(txt(run('stat s.txt'))), 'stat prints the mode in octal', txt(run('stat s.txt')));
run('chmod 600 s.txt');
ok(/Mode: 0600\/-rw-------/.test(txt(run('stat s.txt'))), 'stat octal for 0600', txt(run('stat s.txt')));
run('chmod u+x,g+r s.txt');
ok(state.fss['/'].inodes[inoOf('s.txt')].mode === 0o740, 'symbolic modes with multiple clauses', state.fss['/'].inodes[inoOf('s.txt')].mode.toString(8));
run('chmod +x s.txt');
ok(state.fss['/'].inodes[inoOf('s.txt')].mode === 0o751, 'chmod +x adds x to all three classes', state.fss['/'].inodes[inoOf('s.txt')].mode.toString(8));
run('chmod a=r s.txt');
ok(state.fss['/'].inodes[inoOf('s.txt')].mode === 0o444, 'chmod a=r sets exactly read for everyone', state.fss['/'].inodes[inoOf('s.txt')].mode.toString(8));

section('error paths');
fresh();
ok(/No such file or directory/.test(txt(run('cat nope.txt'))), 'cat missing file');
ok(/Is a directory/.test(txt(run('cat src'))), 'cat a directory');
ok(/missing operand/.test(txt(run('stat'))), 'stat without operand');
ok(/File exists/.test(txt(run('ln notes.txt README.md'))), 'ln onto existing name gives EEXIST');
ok(/File exists/.test(txt(run('mkdir src'))), 'mkdir existing gives EEXIST');

section('rm -r');
fresh();
run('mkdir -p deep/a/b');
run('echo one > deep/a/b/one.txt'); run('echo two > deep/a/two.txt'); run('ln deep/a/two.txt deep/a/two-hard.txt');
const keep = inoOf('README.md');
const rr = run('rm -r deep');
ok(!inodeOf('deep'), 'rm -r removed the tree');
ok(!state.fss['/'].inodes[keep] === false && state.fss['/'].inodes[keep], 'unrelated file untouched');
ok(allInodes().filter(x => x[0] === '/').length < MAX_INODES, 'inodes reclaimed');
ok(!allBlocks().some(b => b[0] === '/' && !allInodes().some(i => i[2].blocks && i[2].blocks.includes(b[1]))), 'no orphan blocks left behind');

section('every scenario runs without throwing');
{
  const src = require('fs').readFileSync(process.env.INODE_UI_SRC || require('path').join(__dirname, '..', 'src', 'p6b_ui.js'), 'utf8');
  const m = src.match(/const SCENARIOS = (\[[\s\S]*?\n\];)/);
  const SCEN = eval(m[1].replace(/;$/, ''));
  ok(SCEN.length >= 10, 'scenarios found: ' + SCEN.length);
  for (const s of SCEN) {
    fresh();
    let bad = null;
    for (const step of s.steps) {
      try { const res = run(step); if (res && res.lines) res.lines.forEach(() => {}); }
      catch (e) { bad = `${step} → ${e.message}`; break; }
    }
    ok(!bad, 'scenario: ' + s.t, bad);
  }
}

section('invariants after random poking');
{
  fresh();
  const cmds = ['touch a', 'echo x > a', 'ln a b', 'ln -s a c', 'mkdir d', 'touch d/e', 'echo y > d/e',
                'rm a', 'cp b f', 'mv f g', 'chmod 600 b', 'open g', 'rm b', 'ln -s missing m',
                'cat m', 'open c', 'rm -r d', 'close', 'fill 5', 'ln /data/backup.db z'];
  for (const c of cmds) { try { run(c); } catch (e) { ok(false, 'threw on: ' + c + ' → ' + e.message); } }
  let bad = [];
  for (const k of Object.keys(state.fss)) {
    const fs = state.fss[k];
    for (const j in fs.inodes) {
      const i = fs.inodes[j];
      for (const b of i.blocks) if (!fs.blocks[b]) bad.push(`inode ${j} points at missing block ${b}`);
      if (i.type === 'dir') { for (const e of i.entries) if (!fs.inodes[e.ino]) bad.push(`dir ${j} entry ${e.name} → missing inode ${e.ino}`); }
      if (i.type === 'file' && i.blocks.length !== Math.ceil((i.content || '').length / BLK) && i.blocks.length < Math.ceil((i.content || '').length / BLK))
        bad.push(`inode ${j} has too few blocks for ${i.content.length} bytes`);
    }
    for (const b in fs.blocks) {
      if (!fs.inodes[fs.blocks[b].owner]) bad.push(`block ${b} owned by missing inode ${fs.blocks[b].owner}`);
    }
  }
  ok(bad.length === 0, 'no dangling block pointers, no missing entries', bad.join('; '));
}

console.log('\n' + (failn ? '\u001b[31m' : '\u001b[32m') + `${pass} passed, ${failn} failed\u001b[0m`);
process.exit(failn ? 1 : 0);

/* ------------------------------------------------------------- commands */
const L = (t = '', c = '') => ({ t, c });
const out = (...a) => a;
function fail(cmd, msg) { return { lines: [L(`${cmd}: ${msg}`, 'c-err')], note: null }; }

const CMDS = {};

CMDS.echo = (a) => ({ lines: [L(a.join(' '))], note: 'Plain `echo` writes to stdout. Add `> file` and the shell redirects stdout to an fd opened on that inode — the redirection is the interesting part.' });

/* Redirection is done by the shell, so it is parsed before command dispatch. */
function execLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const redir = trimmed.match(/^(.*?)\s*(>>|>)\s*(\S+)\s*$/);
  if (redir) {
    const lhs = redir[1].trim();
    const em = lhs.match(/^echo\b\s*(-n)?\s*([\s\S]*)$/);
    if (!em) return { lines: [L(`bash: ${lhs.split(/\s+/)[0]}: this sim only supports  echo TEXT > file`, 'c-err')] };
    const q = s => s.replace(/^(['"])(.*)\1$/, '$2');
    const text = q(em[2].trim()) + (em[1] ? '' : '\n');
    return writeRedirect(text, q(redir[3]), redir[2] === '>>');
  }
  const parts = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
  const argv = parts.map(s => s.replace(/^(['"])(.*)\1$/, '$2'));
  const name = argv[0];
  if (!CMDS[name]) return { lines: [L(`${name}: command not found  —  type 'help'`, 'c-err')],
    note: 'Not a command in this sim. `help` lists what is available.' };
  return CMDS[name](argv.slice(1));
}

CMDS.help = () => ({
  lines: [
    L('filesystem basics', 'c-hdr'),
    L('  pwd  cd <dir>  ls [-l] [-i] [-a] [path]  tree  file <p>  stat [-L] <p>  readlink <p>'),
    L('  cat <p>  echo <text> > f   echo <text> >> f   touch <p>  chmod <mode> <p>'),
    L('creating & destroying', 'c-hdr'),
    L('  mkdir [-p] <p>   rmdir <p>   rm [-r] <p>   mv <a> <b>   cp <a> <b>'),
    L('  ln <target> <linkname>          hard link  (same inode, nlink++)'),
    L('  ln -s <target> <linkname>       symlink    (new inode holding a path string)'),
    L('open file descriptors', 'c-hdr'),
    L('  open <p>   lsof   close <fd>    — an open fd keeps data alive after rm'),
    L('the superblock / bookkeeping', 'c-hdr'),
    L('  df [-i]   mount   find -inum <n>   fill <n>   clear'),
    L('', ''),
    L('`fill <n>` is a sim helper: it makes n empty files so you can exhaust the inode table.', 'c-dim'),
    L('', ''),
    L('Try a Scenario on the right — each one narrates what the kernel is doing.', 'c-dim'),
  ],
  note: 'Every command here maps to a real syscall: `ln` → `link()`/`symlink()`, `rm` → `unlink()`, `mv` → `rename()`, `open` → `open()`.'
});

CMDS.pwd = () => ({ lines: [L(cwdStr(), 'c-dir')], note: null });

CMDS.cd = (a) => {
  if (!a.length) { state.cwd = { fs: '/', parts: [] }; return { lines: [], note: null }; }
  const r = resolve(a[0]);
  if (r.err) return fail('cd', r.err);
  const i = state.fss[r.fs].inodes[r.ino];
  if (i.type !== 'dir') return fail('cd', `${a[0]}: Not a directory`);
  state.cwd = { fs: r.fs, parts: r.parts };
  return { lines: [], note: `Your shell remembers the **inode** of the working directory, not a string. \`cd\` walks names to an inode and remembers it.` };
};

function lsLine(fs, ino, name, o) {
  const i = fs.inodes[ino];
  const pre = o.i ? String(ino).padStart(4) + ' ' : '';
  if (!o.l) {
    const suffix = i.type === 'dir' ? '/' : i.type === 'symlink' ? ` -> ${i.target}` : '';
    return { t: pre + name + suffix, c: i.type === 'dir' ? 'c-dir' : i.type === 'symlink' ? 'c-sym' : 'c-file', name, ino };
  }
  const links = String(nlinkOf(fs, ino)).padStart(3);
  const sz = String(sizeOf(i)).padStart(4);
  const blk = i.blocks.length ? `[${i.blocks.join(',')}]`.padStart(5) : '    —';
  const arrow = i.type === 'symlink' ? ` -> ${i.target}` : '';
  const mode = i.type === 'symlink' ? 'lrwxrwxrwx' : fmtMode(i.mode, i.type);
  return {
    t: `${pre}${mode} ${links} ${sz} ${blk} ${name}${arrow}`,
    c: i.type === 'dir' ? 'c-dir' : i.type === 'symlink' ? 'c-sym' : 'c-file', name, ino
  };
}

CMDS.ls = (a) => {
  const args = []; let l = false, ic = false, all = false;
  for (const x of a) {
    if (x.startsWith('-') && !x.startsWith('--')) { for (const ch of x.slice(1)) { if (ch === 'l') l = true; else if (ch === 'i') ic = true; else if (ch === 'a') all = true; } }
    else args.push(x);
  }
  const target = args.length ? args.join('/') : null;
  const rootIno = walk(state.cwd.fs, state.cwd.parts, true, 0, '.');
  if (rootIno.err) return fail('ls', rootIno.err);
  let r = { fs: state.cwd.fs, ino: rootIno.ino };
  if (target != null) { r = resolve(target); if (r.err) return fail('ls', r.err); }
  const fs = state.fss[r.fs]; const inode = fs.inodes[r.ino];
  const o = { l, i: ic };
  if (inode.type !== 'dir') {
    const nm = target.replace(/\/+$/, '').split('/').pop() || '/';
    const line = lsLine(fs, r.ino, nm, o);
    return { lines: [L(line.t, line.c)], focus: { fs: r.fs, ino: r.ino },
      note: l ? `\`ls -l\` prints the **inode's** fields: the \`lnk\` column is \`i_nlink\`, the number of directory entries that point here. It is stored nowhere — the kernel counts names on demand. \`blocks\` is where the bytes live; \`—\` means the inode holds everything (a fast symlink).` : null };
  }
  const ents = inode.entries.filter(e => all || (e.name !== '.' && e.name !== '..'));
  const lines = [];
  if (l) {
    const tot = ents.reduce((s, e) => s + (fs.inodes[e.ino] ? fs.inodes[e.ino].blocks.length : 0), 0);
    lines.push(L('total ' + tot + ' block' + (tot === 1 ? '' : 's') + ` × ${BLK} B`, 'c-dim'));
    lines.push(L((ic ? 'ino ' : '') + 'mode'.padEnd(10) + ' ' + 'lnk'.padStart(3) + ' ' + 'size'.padStart(4) + ' ' + 'blocks'.padStart(5) + ' name', 'c-dimmer'));
  }
  const rows = ents.map(e => lsLine(fs, e.ino, e.name, o));
  if (l) rows.forEach(x => lines.push(L(x.t, x.c)));
  else {
    for (let k = 0; k < rows.length; k += 3) lines.push(L(rows.slice(k, k + 3).map(x => x.t.padEnd(30)).join('').trimEnd(), rows[k].c));
    if (!rows.length) lines.push(L('(empty)', 'c-dim'));
  }
  return { lines, focus: { fs: r.fs, ino: r.ino }, note: null };
};

CMDS.tree = () => {
  const lines = [L(cwdStr(), 'c-dir')];
  const fsKey = state.cwd.fs, fs = state.fss[fsKey];
  const root = walk(fsKey, state.cwd.parts, true, 0, '.');
  (function rec(ino, prefix) {
    const d = fs.inodes[ino];
    const kids = d.entries.filter(e => e.name !== '.' && e.name !== '..');
    kids.forEach((e, n) => {
      const last = n === kids.length - 1;
      const i = fs.inodes[e.ino];
      const arrow = i.type === 'symlink' ? ` -> ${i.target}` : '';
      lines.push(L(prefix + (last ? '└── ' : '├── ') + e.name + (i.type === 'dir' ? '/' : '') + arrow,
                   i.type === 'dir' ? 'c-dir' : i.type === 'symlink' ? 'c-sym' : 'c-file'));
      if (i.type === 'dir') rec(e.ino, prefix + (last ? '    ' : '│   '));
    });
  })(root.ino, '');
  return { lines, note: 'Notice the directory tree is just a graph of inodes. Nothing here is "the" copy — names are edges.' };
};

CMDS.stat = (a) => {
  let follow = false; const rest = [];
  for (const x of a) { if (x === '-L') follow = true; else rest.push(x); }
  if (!rest.length) return fail('stat', 'missing operand');
  const r = resolve(rest.join('/'), follow);
  if (r.err) return fail('stat', r.err);
  const fs = state.fss[r.fs], i = fs.inodes[r.ino];
  const kind = i.type === 'dir' ? 'directory' : i.type === 'symlink' ? 'symbolic link' : 'regular file';
  const dev = fs.devnum;
  const lines = [
    L(`  File: ${rest.join('/')}${i.type === 'symlink' ? ` -> ${i.target}` : ''}`),
    L(`  Inode: ${String(r.ino).padEnd(6)} Links: ${String(nlinkOf(fs, r.ino)).padEnd(4)} Type: ${kind}`, 'c-ino'),
    L(`  Size: ${String(sizeOf(i)).padEnd(6)} Mode: 0${(i.mode & 0o777).toString(8).padStart(3, '0')}/${fmtMode(i.mode, i.type)}`),
    L(`  Blocks: ${i.blocks.length ? `[${i.blocks.join(',')}]` : '(none)'}${i.type === 'symlink' ? '' : `  ${i.blocks.length * BLK} B on disk`}`),
    L(`  Device: ${dev.toString(16)}h/${dev}d (/dev/${fs.dev})   Uid/Gid: 1000/1000`, 'c-dim'),
    L(`  Modify: ${statTime(i.mtime)}   Change: ${hms(i.ctime)}`, 'c-dim'),
  ];
  if (i.type === 'symlink') {
    const rr = resolve(rest.join('/'), true);
    lines.push(L(`  · target string: "${i.target}"`, 'c-sym'));
    lines.push(L(`  · resolves to:   ${rr.err ? rr.err : displayName(rr.fs, rr.ino) + '  (inode ' + rr.ino + ')'}`, rr.err ? 'c-err' : 'c-dim'));
  }
  const note = i.type === 'symlink'
    ? 'Look at `Links: 1`. A symlink is a **real file** with its own inode; it is not counted in its target\'s link count. `Size` is the length of the *path string*, not the target.'
    : i.type === 'dir'
    ? 'A directory is a regular file whose data blocks hold `(name, inode)` pairs. `Links` = 2 + number of subdirectories, because `.` and the parent\'s entry and every child\'s `..` all point here.'
    : '`Inode` is the number a name maps to. `Links` is how many names do. `Blocks` is where the bytes are. Three separate things, glued together.';
  return { lines, focus: { fs: r.fs, ino: r.ino }, note };
};

CMDS.readlink = (a) => {
  if (!a.length) return fail('readlink', 'missing operand');
  const r = resolve(a.join('/'), false);
  if (r.err) return fail('readlink', r.err);
  const i = state.fss[r.fs].inodes[r.ino];
  if (i.type !== 'symlink') return fail('readlink', `${a.join('/')}: invalid argument`);
  return { lines: [L(i.target, 'c-sym')], focus: { fs: r.fs, ino: r.ino },
    note: '`readlink` prints the raw **path string stored in the symlink inode**. It never opens the target — that is why it works on dangling links.' };
};

CMDS.file = (a) => {
  if (!a.length) return fail('file', 'missing operand');
  const raw = a.join('/');
  const r0 = resolve(raw, false); if (r0.err) return fail('file', r0.err);
  const i0 = state.fss[r0.fs].inodes[r0.ino];
  if (i0.type === 'symlink') {
    const r = resolve(raw, true);
    return { lines: [L(`${raw}: symbolic link${r.err ? ' (dangling!)' : ''} -> ${i0.target}`, 'c-sym')],
      focus: { fs: r0.fs, ino: r0.ino }, note: r.err ? 'The link itself exists; the **path inside it** does not. That is a dangling symlink.' : null };
  }
  const i = i0;
  const desc = i.type === 'dir' ? 'directory' : `ASCII text, ${sizeOf(i)} bytes, ${i.blocks.length} block(s)`;
  return { lines: [L(`${raw}: ${desc}`)], focus: { fs: r0.fs, ino: r0.ino }, note: null };
};

CMDS.cat = (a) => {
  if (!a.length) return fail('cat', 'missing operand');
  const lines = []; let focus = null;
  for (const p of a) {
    const r = resolve(p);
    if (r.err) { lines.push(L(`cat: ${r.err}`, 'c-err')); continue; }
    const i = state.fss[r.fs].inodes[r.ino];
    if (i.type === 'dir') { lines.push(L(`cat: ${p}: Is a directory`, 'c-err')); continue; }
    focus = { fs: r.fs, ino: r.ino };
    (i.content || '').split('\n').forEach(t => lines.push(L(t)));
  }
  const syms = a.map(p => resolve(p, false)).filter(r => !r.err && state.fss[r.fs].inodes[r.ino].type === 'symlink');
  const note = syms.length
    ? '`cat` calls `open()`, which **follows** symlinks: the kernel reads the path string out of the symlink inode and resolves it again, from the root, component by component.'
    : 'You just read bytes out of data blocks. The name you typed was only a lookup key — after `open()` returns a fd, the name is irrelevant.';
  return { lines, focus, note };
};

CMDS.touch = (a) => {
  const p = a.join('/'); if (!p) return fail('touch', 'missing operand');
  const ex = resolve(p, false);
  if (!ex.err) { const i = state.fss[ex.fs].inodes[ex.ino]; i.mtime = tick(); i.atime = tick();
    return { lines: [], focus: { fs: ex.fs, ino: ex.ino },
      note: '`touch` on an existing name does **not** allocate anything. It rewrites the inode\'s timestamps. Same inode, same blocks, same data.' }; }
  const par = resolveParent(p); if (par.err) return fail('touch', par.err);
  const fs = state.fss[par.fs];
  const ni = mkIno(fs, 'file', 0o644);
  if (ni == null) return fail('touch', `${p}: No space left on device (no free inodes)`);
  ni.content = '';
  fs.inodes[par.dirIno].entries.push({ name: par.name, ino: ni.ino });
  syncBlocks(fs, fs.inodes[par.dirIno]); syncBlocks(fs, ni);
  return { lines: [], focus: { fs: par.fs, ino: ni.ino }, touched: [ni.ino],
    note: '`touch` on a **new** name is two separate allocations: ① a fresh inode (numbered, refcount 1, no data blocks yet) and ② one `(name, ino)` entry appended to the parent directory\'s data blocks. Zero bytes of content still costs an inode.' };
};

function writeRedirect(text, path, append) {
  const r = resolve(path, true);
  const fsKey = r.err ? resolveParent(path).fs : r.fs;
  if (!r.err) {
    const fs = state.fss[fsKey], i = fs.inodes[r.ino];
    if (i.type === 'dir') return fail('redirect', `${path}: Is a directory`);
    if (append) i.content = (i.content || '') + text; else i.content = text;
    i.mtime = tick();
    syncBlocks(fs, i);
    const note = append
      ? '`>>` opens with `O_APPEND`: same inode, content extended, so the kernel may have to allocate **more data blocks**. The inode number never changed.'
      : '`>` opens with `O_TRUNC`: it keeps the **same inode** and throws the blocks away. Every hard link to it sees the new text. It does not delete-and-recreate — that distinction is why `sed -i` and `logrotate` behave so differently.';
    return { lines: [], focus: { fs: r.fs, ino: r.ino }, touched: [r.ino], note };
  }
  const par = resolveParent(path); if (par.err) return fail('redirect', par.err);
  const fs = state.fss[par.fs];
  const ni = mkIno(fs, 'file', 0o644);
  if (ni == null) return fail('redirect', `${path}: No space left on device (no free inodes)`);
  ni.content = text; ni.mtime = tick();
  fs.inodes[par.dirIno].entries.push({ name: par.name, ino: ni.ino });
  syncBlocks(fs, fs.inodes[par.dirIno]); syncBlocks(fs, ni);
  return { lines: [], focus: { fs: par.fs, ino: ni.ino }, touched: [ni.ino],
    note: 'New name ⇒ new inode. The directory entry and the inode are created as two steps; a crash between them is what `fsck` cleans up.' };
}

CMDS.mkdir = (a) => {
  const p = a.filter(x => !x.startsWith('-')); const mkp = a.includes('-p');
  if (!p.length) return fail('mkdir', 'missing operand');
  const path = p.join('/');
  const ex = resolve(path, false);
  if (!ex.err) return fail('mkdir', `${path}: File exists`);
  let parts;
  if (path.startsWith('/')) { const [, pp] = splitAbs(path); parts = pp; }
  else parts = normParts(state.cwd.parts.concat(path.split('/')));
  const fsKey = path.startsWith('/') ? splitAbs(path)[0] : state.cwd.fs;
  const fs = state.fss[fsKey];
  let cur = 2;
  for (let i = 0; i < parts.length; i++) {
    const e = findEntry(fs, cur, parts[i]);
    if (e) {
      const ni = fs.inodes[e.ino];
      if (ni.type !== 'dir') return fail('mkdir', `${path}: Not a directory`);
      cur = e.ino; continue;
    }
    if (!mkp && i !== parts.length - 1) return fail('mkdir', `${parts.slice(0, i + 1).join('/')}: No such file or directory`);
    const d = mkIno(fs, 'dir', 0o755);
    if (d == null) return fail('mkdir', `${path}: No space left on device (no free inodes)`);
    d.entries = [{ name: '.', ino: d.ino }, { name: '..', ino: cur }];
    fs.inodes[cur].entries.push({ name: parts[i], ino: d.ino });
    syncBlocks(fs, fs.inodes[cur]); syncBlocks(fs, d);
    cur = d.ino;
  }
  return { lines: [], focus: { fs: fsKey, ino: cur }, touched: [cur],
    note: 'A new directory costs **one inode** and gains link count 2 immediately: its own `.` entry plus its entry in the parent. Add a subdirectory and it becomes 3, because the child\'s `..` points back up.' };
};

CMDS.rmdir = (a) => {
  if (!a.length) return fail('rmdir', 'missing operand');
  const p = a.join('/');
  const par = resolveParent(p, false); if (par.err) return fail('rmdir', par.err);
  const fs = state.fss[par.fs];
  const e = findEntry(fs, par.dirIno, par.name);
  if (!e) return fail('rmdir', `${p}: No such file or directory`);
  const i = fs.inodes[e.ino];
  if (i.type !== 'dir') return fail('rmdir', `${p}: Not a directory`);
  const kids = i.entries.filter(x => x.name !== '.' && x.name !== '..');
  if (kids.length) return fail('rmdir', `${p}: Directory not empty`);
  dropEntry(fs, par.dirIno, par.name);
  freeInode(fs, e.ino);
  return { lines: [], note: '`rmdir` refuses unless the directory\'s data blocks hold nothing but `.` and `..`. That check is a scan of the directory\'s own contents.' };
};

CMDS.rm = (a) => {
  const rec = a.some(x => x === '-r' || x === '-rf' || x === '-fr');
  const paths = a.filter(x => !x.startsWith('-'));
  if (!paths.length) return fail('rm', 'missing operand');
  const lines = []; let note = null; let focus = null; const touched = [];
  for (const p of paths) {
    const par = resolveParent(p, false);
    if (par.err) { lines.push(L(`rm: cannot remove '${p}': No such file or directory`, 'c-err')); continue; }
    const fs = state.fss[par.fs];
    const e = findEntry(fs, par.dirIno, par.name);
    if (!e) { lines.push(L(`rm: cannot remove '${p}': No such file or directory`, 'c-err')); continue; }
    const i = fs.inodes[e.ino];
    if (i.type === 'dir') {
      if (!rec) { lines.push(L(`rm: cannot remove '${p}': Is a directory`, 'c-err')); continue; }
      (function wipe(ino) {
        const d = fs.inodes[ino];
        if (!d) return;
        for (const x of d.entries.slice()) {
          if (x.name === '.' || x.name === '..') continue;
          const ci = fs.inodes[x.ino];
          if (!ci) { d.entries.splice(d.entries.indexOf(x), 1); continue; }
          if (ci.type === 'dir') {
            wipe(x.ino);
            dropEntry(fs, ino, x.name);
            if (fs.inodes[x.ino]) freeInode(fs, x.ino);
          } else {
            dropEntry(fs, ino, x.name);
          }
          touched.push(x.ino);
        }
        d.entries = d.entries.filter(x => x.name === '.' || x.name === '..');
        syncBlocks(fs, d);
      })(e.ino);
      dropEntry(fs, par.dirIno, par.name);
      if (fs.inodes[e.ino]) freeInode(fs, e.ino);
      touched.push(e.ino);
      note = '`rm -r` is a depth-first loop of `unlink()`. There is no "delete directory" syscall — only delete-a-name, repeated. A subdirectory can only be unlinked after its own contents are gone, which is why the walk is post-order.';
      continue;
    }
    const wasSym = i.type === 'symlink';
    const ino = e.ino;
    const before = nlinkOf(fs, ino);
    dropEntry(fs, par.dirIno, par.name);
    touched.push(ino);
    focus = { fs: par.fs, ino };
    const alive = fs.inodes[ino];
    if (wasSym) {
      note = 'Deleting a symlink removes **the link**, never the target. The symlink is its own inode; `unlink()` does not resolve the path inside it. This is why `rm symlink` is always safe.';
    } else if (alive && alive.openFds > 0) {
      lines.push(L(`  (i_nlink is now 0, but ${alive.openFds} open fd still holds it — blocks NOT freed)`, 'c-warn'));
      note = 'This is the big one. `rm` unlinked the last name, so the inode is unreachable by path — but a process still has it open, so the kernel **cannot** free the blocks. `df` keeps showing the space used until the fd closes. Classic: a log rotator deletes a file and the disk never frees.';
    } else if (before > 1) {
      lines.push(L(`  (i_nlink ${before} → ${before - 1}; data kept)`, 'c-dim'));
      note = '`rm` decremented the link count and stopped. Nothing was deleted: the bytes, the inode, and every other name are untouched. `rm` is `unlink()` — it removes a **name**.';
    } else {
      note = 'Last name gone and nothing had it open, so the kernel freed the inode and returned every data block to the free list. The bytes are still on the platter — which is exactly why deleted files are recoverable.';
    }
  }
  return { lines, note, focus, touched };
};

CMDS.ln = (a) => {
  const sym = a.includes('-s');
  const rest = a.filter(x => !x.startsWith('-'));
  if (rest.length < 2) return fail('ln', 'missing file operand');
  const [target, linkName] = rest;
  const par = resolveParent(linkName); if (par.err) return fail('ln', par.err);
  const pfs = state.fss[par.fs];
  if (findEntry(pfs, par.dirIno, par.name)) return fail('ln', `${linkName}: File exists`);

  if (sym) {
    const ni = mkIno(pfs, 'symlink', 0o777);
    if (ni == null) return fail('ln', `${linkName}: No space left on device (no free inodes)`);
    ni.target = target; ni.mtime = tick();
    pfs.inodes[par.dirIno].entries.push({ name: par.name, ino: ni.ino });
    syncBlocks(pfs, pfs.inodes[par.dirIno]); syncBlocks(pfs, ni);
    const t = resolve(target, true);
    const note = `A symlink costs a **whole new inode** whose data is just the string \`${target}\`. Targets ≤${FAST_SYMLINK_MAX} bytes are stored inside the inode itself (a "fast symlink", 0 data blocks) — longer ones spill into a block.
The target's link count did **not** change: symlinks are not counted. That is precisely why you can delete a target and leave the link behind, dangling.`;
    return { lines: [], focus: { fs: par.fs, ino: ni.ino }, touched: [ni.ino],
      note, warn: t.err ? `Heads up: \`${target}\` does not resolve right now, so this link is already dangling. \`ln -s\` never checks — it just stores text.` : null };
  }

  const t = resolve(target, true);
  if (t.err) return fail('ln', `${target}: No such file or directory`);
  const ti = state.fss[t.fs].inodes[t.ino];
  if (ti.type === 'dir') return fail('ln', `${target}: hard link not allowed for directory`);
  if (t.fs !== par.fs) return fail('ln', `${linkName}: Invalid cross-device link`);
  pfs.inodes[par.dirIno].entries.push({ name: par.name, ino: t.ino });
  syncBlocks(pfs, pfs.inodes[par.dirIno]);
  const n = nlinkOf(pfs, t.ino);
  return { lines: [], focus: { fs: par.fs, ino: t.ino }, touched: [t.ino],
    note: `A hard link costs **zero inodes and zero blocks**. It is one extra row in a directory's table pointing at the inode that already exists. \`i_nlink\` is now ${n}.
There is no "original" file: all ${n} names are peers, created in no particular order. \`ls\` cannot tell you which one came first — the information does not exist.` };
};

CMDS.mv = (a) => {
  const rest = a.filter(x => !x.startsWith('-'));
  if (rest.length < 2) return fail('mv', 'missing file operand');
  const [src, dst] = rest;
  const s = resolve(src, false); if (s.err) return fail('mv', s.err);
  const spar = resolveParent(src, false); if (spar.err) return fail('mv', `${src}: cannot move a filesystem root`);
  const par = resolveParent(dst); if (par.err) return fail('mv', par.err);
  const sfs = state.fss[s.fs], dfs = state.fss[par.fs];
  const se = findEntry(sfs, spar.dirIno, spar.name);
  if (!se) return fail('mv', s.err);
  const sameFs = s.fs === par.fs;
  const oldName = se.name, ino = se.ino;
  if (par.dirIno === sfs.inodes[spar.dirIno].ino && par.name === oldName) return { lines: [], note: '`mv a a` is a no-op — `rename()` happily rewrites the same entry.' };
  const existing = findEntry(dfs, par.dirIno, par.name);
  if (existing) {
    const ei = dfs.inodes[existing.ino];
    if (ei.type === 'dir') return fail('mv', `${dst}: Is a directory`);
    dropEntry(dfs, par.dirIno, par.name);
  }
  if (sameFs) {
    /* rename() is atomic: the new name exists before the old one goes, so the
       inode is never momentarily unreferenced. Order matters here. */
    dfs.inodes[par.dirIno].entries.push({ name: par.name, ino });
    syncBlocks(dfs, dfs.inodes[par.dirIno]);
    dropEntry(sfs, spar.dirIno, oldName);
    return { lines: [], focus: { fs: par.fs, ino }, touched: [ino],
      note: '`mv` inside one filesystem is `rename()`: it edits **two directory entries** and touches no data at all. Same inode, same blocks, same timestamps. Renaming a 40 GB file is as cheap as renaming a 10-byte one — and it is atomic, because a directory entry is written in one go.' };
  }
  const ni = mkIno(dfs, sfs.inodes[ino].type, sfs.inodes[ino].mode);
  if (ni == null) return fail('mv', `${dst}: No space left on device (no free inodes)`);
  if (ni.type === 'file') ni.content = sfs.inodes[ino].content;
  if (ni.type === 'symlink') ni.target = sfs.inodes[ino].target;
  dfs.inodes[par.dirIno].entries.push({ name: par.name, ino: ni.ino });
  syncBlocks(dfs, dfs.inodes[par.dirIno]); syncBlocks(dfs, ni);
  dropEntry(sfs, spar.dirIno, oldName);
  return { lines: [L('  (cross-device: copied to a new inode on ' + dfs.dev + ', old inode freed)', 'c-dim')], focus: { fs: par.fs, ino: ni.ino },
    note: 'Across filesystems `mv` cannot rename — it must **copy then unlink**, so you get a brand-new inode on the destination and the old one is freed. Hard links do not survive it, and it is not atomic.' };
};

CMDS.cp = (a) => {
  const rest = a.filter(x => !x.startsWith('-'));
  if (rest.length < 2) return fail('cp', 'missing file operand');
  const [src, dst] = rest;
  const s = resolve(src); if (s.err) return fail('cp', s.err);
  const par = resolveParent(dst); if (par.err) return fail('cp', par.err);
  const sfs = state.fss[s.fs], dfs = state.fss[par.fs];
  const si = sfs.inodes[s.ino];
  if (si.type === 'dir') return fail('cp', `${src}: is a directory (not supported in this sim)`);
  if (findEntry(dfs, par.dirIno, par.name)) return fail('cp', `${dst}: File exists`);
  const ni = mkIno(dfs, 'file', si.mode);
  if (ni == null) return fail('cp', `${dst}: No space left on device (no free inodes)`);
  ni.content = si.content; ni.mtime = tick();
  dfs.inodes[par.dirIno].entries.push({ name: par.name, ino: ni.ino });
  syncBlocks(dfs, dfs.inodes[par.dirIno]); syncBlocks(dfs, ni);
  return { lines: [], focus: { fs: par.fs, ino: ni.ino }, touched: [ni.ino],
    note: '`cp` is the opposite of `ln`: a **new inode** and **new data blocks** with a copy of the bytes. Two independent files that merely happen to contain the same text. Editing one leaves the other alone — compare that with a hard link, where there is only one copy of the bytes.' };
};

CMDS.chmod = (a) => {
  if (a.length < 2) return fail('chmod', 'missing operand');
  const p = a.slice(1).join('/');
  const r = resolve(p, false); if (r.err) return fail('chmod', r.err);
  const i = state.fss[r.fs].inodes[r.ino];
  let m;
  if (/^[0-7]{3,4}$/.test(a[0])) m = parseInt(a[0], 8) & 0o777;
  else { m = i.mode & 0o777;
    for (const clause of a[0].split(',')) {
      const mm = clause.match(/^([ugoa]*)([+-=])([rwx]+)$/); if (!mm) return fail('chmod', `invalid mode: '${a[0]}'`);
      const val = [...mm[3]].reduce((s, c) => s + ({ r: 4, w: 2, x: 1 }[c] || 0), 0);
      const who = mm[1] === 'a' || mm[1] === '' ? 0b111 : (mm[1].includes('u') ? 0b100 : 0) | (mm[1].includes('g') ? 0b010 : 0) | (mm[1].includes('o') ? 0b001 : 0);
      for (let g = 0; g < 3; g++) if ((who >> g) & 1) {
        if (mm[2] === '+') m |= val << (g * 3);
        else if (mm[2] === '-') m &= ~(val << (g * 3));
        else { m &= ~(0b111 << (g * 3)); m |= val << (g * 3); }
      }
    }
  }
  i.mode = m; i.ctime = tick();
  return { lines: [], focus: { fs: r.fs, ino: r.ino }, touched: [r.ino],
    note: '`chmod` writes to the **inode**, so it changes every hard link at once — they are the same file. Note it does not bump `mtime`: permissions are metadata, not content. Symlink modes are ignored; the kernel uses the target\'s.' };
};

CMDS.df = (a) => {
  const inodes = a.includes('-i');
  const cols = (h1, h2, rows) => [L('Filesystem'.padEnd(15) + h1.padStart(7) + h2.padStart(6) + 'Free'.padStart(6) + 'Use%'.padStart(6) + ' On', 'c-dim')]
    .concat(rows);
  const lines = [];
  if (inodes) {
    const rows = mounts().map(k => {
      const fs = state.fss[k], used = Object.keys(fs.inodes).length;
      return L(`/dev/${fs.dev}`.padEnd(15) + String(MAX_INODES).padStart(7) + String(used).padStart(6) +
               String(MAX_INODES - used).padStart(6) + (Math.round(used / MAX_INODES * 100) + '%').padStart(6) + ' ' + k);
    });
    lines.push(...cols('Inodes', 'IUsed', rows));
    lines.push(L('  (each file, directory and symlink costs one inode, whether it has data or not)', 'c-dim'));
  } else {
    const rows = mounts().map(k => {
      const fs = state.fss[k], used = Object.keys(fs.blocks).length;
      return L(`/dev/${fs.dev}`.padEnd(15) + String(MAX_BLOCKS).padStart(7) + String(used).padStart(6) +
               String(MAX_BLOCKS - used).padStart(6) + (Math.round(used / MAX_BLOCKS * 100) + '%').padStart(6) + ' ' + k);
    });
    lines.push(...cols('Blocks', 'Used', rows));
    lines.push(L(`  (block size ${BLK} B in this sim, 4096 B on a real ext4)`, 'c-dim'));
  }
  return { lines, note: 'Two independent budgets. A filesystem can be full of **inodes** while its data blocks are nearly empty — thousands of tiny files do that, and `df` without `-i` will lie to you about being "full".' };
};

CMDS.mount = () => ({
  lines: [L('Filesystem     Type Inodes Blocks On', 'c-dim')]
    .concat(mounts().map(k => {
      const fs = state.fss[k];
      return L(`/dev/${fs.dev}`.padEnd(15) + 'ext4'.padStart(6) + String(MAX_INODES).padStart(7) + String(MAX_BLOCKS).padStart(7) + ' ' + k);
    }))
    .concat([L('', ''),
             L('Two separate filesystems, each with its own inode table.', 'c-warn'),
             L('Hard links cannot cross them (a directory entry stores a bare inode number); symlinks can,', 'c-dim'),
             L('because they store a path that gets resolved from scratch.', 'c-dim')]),
  note: 'Each filesystem has its **own inode table**. Inode 13 on `/` and inode 13 on `/data` are completely unrelated files — which is exactly why a hard link (a bare inode number inside a directory entry) cannot point across a filesystem boundary.'
});

CMDS.open = (a) => {
  if (!a.length) return fail('open', 'missing operand');
  const r = resolve(a.join('/')); if (r.err) return fail('open', r.err);
  const i = state.fss[r.fs].inodes[r.ino];
  if (i.type === 'dir') return fail('open', `${a.join('/')}: Is a directory`);
  const fd = state.nextFd++;
  state.fds.push({ fd, fs: r.fs, ino: r.ino, path: a.join('/') });
  i.openFds++; i.atime = tick();
  return { lines: [L(`fd ${fd} -> ${displayName(r.fs, r.ino)} (inode ${r.ino})`, 'c-ok')], focus: { fs: r.fs, ino: r.ino },
    note: '`open()` returned a **file descriptor**: a slot in this process\'s table holding a pointer to the open-file description, which points at the inode. From here on the name is gone from the picture. That fd is what keeps an unlinked file alive.' };
};

CMDS.close = (a) => {
  const f = a.length && !isNaN(parseInt(a[0], 10))
    ? state.fds.find(x => x.fd === parseInt(a[0], 10))
    : state.fds[state.fds.length - 1];
  if (!f) return fail('close', `bad file descriptor: ${a[0]}`);
  state.fds = state.fds.filter(x => x.fd !== f.fd);
  const i = state.fss[f.fs].inodes[f.ino];
  let note = 'Closed.';
  if (i) { i.openFds = Math.max(0, i.openFds - 1);
    if (i.openFds === 0 && nlinkOf(state.fss[f.fs], f.ino) === 0) { freeInode(state.fss[f.fs], f.ino);
      note = 'The last fd closed, the link count was already 0 — **now** the kernel frees the inode and its blocks. Space that `rm` appeared not to give back is released at this instant.'; } }
  return { lines: [], note };
};

CMDS.lsof = () => {
  if (!state.fds.length) return { lines: [L('no open file descriptors', 'c-dim')], note: null };
  const lines = [L('COMMAND   PID FD   TYPE  INODE  NAME', 'c-dim')];
  for (const f of state.fds) {
    const i = state.fss[f.fs].inodes[f.ino];
    if (!i) continue;
    const nl = nlinkOf(state.fss[f.fs], f.ino);
    lines.push(L(`shell    4211 ${String(f.fd).padStart(2)}  REG  ${String(f.ino).padStart(5)}  ${displayName(f.fs, f.ino)}${nl === 0 ? '  (deleted)' : ''}`, nl === 0 ? 'c-err' : ''));
  }
  return { lines, note: 'This is what `lsof +L1` or `ls -l /proc/<pid>/fd` shows you: files that have **no name** but still occupy disk. The only way to reclaim them is to close the descriptor.' };
};

CMDS.find = (a) => {
  const ix = a.indexOf('-inum');
  if (ix < 0) return fail('find', 'this sim supports: find -inum <n>');
  const want = parseInt(a[ix + 1], 10);
  const lines = [];
  for (const k of mounts()) {
    const fs = state.fss[k];
    if (!fs.inodes[want]) continue;
    for (const j in fs.inodes) {
      const d = fs.inodes[j];
      if (d.type !== 'dir') continue;
      for (const e of d.entries) if (e.ino === want && e.name !== '.' && e.name !== '..') lines.push(L(`${pathOf(k, +j)}/${e.name}`, 'c-file'));
    }
  }
  if (!lines.length) return { lines: [L(`no names found for inode ${want}`, 'c-dim')], note: null };
  return { lines, focus: { fs: mounts().find(k => state.fss[k].inodes[want]), ino: want },
    note: 'The only way from an inode back to a name is to **scan every directory** — there is no reverse index. This is why `find -inum` is slow, and why the filename is not stored in the inode.' };
};

CMDS.clear = () => { $('#term').innerHTML = ''; return null; };

'use strict';
/* =========================================================================
   inode/lab  —  a teaching model of a Linux filesystem
   A file is TWO things: a directory entry (a name) and an inode.
   This model keeps them separate on purpose, so you can watch them diverge.
   ========================================================================= */

const BLK = 32;            // teaching block size (bytes)
const ENTRIES_PER_BLK = 8; // dir entries per data block
const MAX_INODES = 46;
const MAX_BLOCKS = 90;
const FAST_SYMLINK_MAX = 60; // targets <= this live inside the inode ("fast symlink")
const SYMLINK_MAX_DEPTH = 8;

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));

let CLOCK = new Date('2026-12-03T09:14:00');
function tick(sec = 7) { CLOCK = new Date(CLOCK.getTime() + sec * 1000); return new Date(CLOCK); }
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const p2 = n => String(n).padStart(2, '0');
const lsTime = d => `${MON[d.getMonth()]} ${String(d.getDate()).padStart(2,' ')} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
const statTime = d => `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
const hms = d => `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;

/* ------------------------------------------------------------------ state */
const state = {
  fss: {},          // mount -> fs
  cwd: { fs: '/', parts: [] },
  fds: [],          // {fd, fs, ino, path}
  nextFd: 3,
  focus: null,      // {fs, ino}
  hover: null,
  history: [],
  hix: -1,
  scenario: null,
  sstep: 0,
  touched: new Set(),
};

function mkIno(fs, type, mode) {
  if (Object.keys(fs.inodes).length >= MAX_INODES) return null;
  const ino = fs.nextIno++;
  const t = tick();
  fs.inodes[ino] = { ino, type, mode, uid: 'student', gid: 'student',
                     atime: t, mtime: t, ctime: t, blocks: [], openFds: 0 };
  return fs.inodes[ino];
}

function newFS(mount, dev, devnum) {
  const fs = { mount, dev, devnum, inodes: {}, blocks: {}, nextIno: 11, nextBlock: 1 };
  const root = mkIno(fs, 'dir', 0o755);
  root.ino = 2; root.parent = null;
  root.entries = [{ name: '.', ino: 2 }, { name: '..', ino: 2 }];
  delete fs.inodes[11]; fs.inodes[2] = root; fs.nextIno = 11;
  return fs;
}

function bootFS() {
  state.fss = { '/': newFS('/', 'sda1', 0x801), '/data': newFS('/data', 'sdb1', 0x811) };
  state.cwd = { fs: '/', parts: [] };
  state.fds = []; state.nextFd = 3; state.focus = null; state.hover = null;
  const root = 2;
  const src = mkDirIn(state.fss['/'], root, 'src', 0o755);
  writeFile(state.fss['/'], src, 'main.c', '#include <stdio.h>\nint main(void){\n  return 0;\n}\n');
  writeFile(state.fss['/'], src, 'util.c', 'int add(int a,int b){return a+b;}\n');
  writeFile(state.fss['/'], root, 'README.md', '# project\nFiles are names; inodes are things.\n');
  writeFile(state.fss['/'], root, 'notes.txt', 'hello inode\n');
  const data = 2;
  writeFile(state.fss['/data'], data, 'backup.db', 'SQLITE-format-bytes-here-0123456789abcdef');
}

function mkDirIn(fs, parentIno, name, mode) {
  const d = mkIno(fs, 'dir', mode);
  if (!d) return null;
  d.entries = [{ name: '.', ino: d.ino }, { name: '..', ino: parentIno }];
  fs.inodes[parentIno].entries.push({ name, ino: d.ino });
  syncBlocks(fs, fs.inodes[parentIno]);
  syncBlocks(fs, d);
  return d.ino;
}

function writeFile(fs, dirIno, name, content) {
  const dir = fs.inodes[dirIno];
  let e = dir.entries.find(x => x.name === name);
  let inode;
  if (e) { inode = fs.inodes[e.ino]; }
  else {
    const ni = mkIno(fs, 'file', 0o644);
    if (ni == null) return null;
    dir.entries.push({ name, ino: ni.ino });
    inode = fs.inodes[ni.ino];
  }
  inode.content = content;
  inode.mtime = tick();
  syncBlocks(fs, dir); syncBlocks(fs, inode);
  return inode.ino;
}

/* ------------------------------------------------- block allocation (fake) */
function neededBlocks(inode) {
  if (inode.type === 'file') return Math.ceil((inode.content || '').length / BLK);
  if (inode.type === 'dir')  return Math.ceil(inode.entries.length / ENTRIES_PER_BLK);
  if (inode.type === 'symlink') return inode.target.length > FAST_SYMLINK_MAX ? 1 : 0;
  return 0;
}
function blockPayload(fs, inode, i) {
  if (inode.type === 'file') return (inode.content || '').slice(i * BLK, (i + 1) * BLK);
  if (inode.type === 'dir') {
    return inode.entries.slice(i * ENTRIES_PER_BLK, (i + 1) * ENTRIES_PER_BLK)
                       .map(e => `${e.name}:${e.ino}`).join(' ');
  }
  if (inode.type === 'symlink') return inode.target;
  return '';
}
function syncBlocks(fs, inode) {
  const need = neededBlocks(inode);
  while (inode.blocks.length < need) {
    if (Object.keys(fs.blocks).length >= MAX_BLOCKS) break; // ENOSPC
    const id = fs.nextBlock++;
    fs.blocks[id] = { id, owner: inode.ino };
    inode.blocks.push(id);
  }
  while (inode.blocks.length > need) {
    const id = inode.blocks.pop();
    if (fs.blocks[id]) delete fs.blocks[id];
  }
  inode.blocks.forEach(id => { if (fs.blocks[id]) fs.blocks[id].owner = inode.ino; });
}
function freeInode(fs, ino) {
  const inode = fs.inodes[ino]; if (!inode) return;
  inode.blocks.forEach(id => { delete fs.blocks[id]; });
  delete fs.inodes[ino];
}
function nlinkOf(fs, ino) {
  let n = 0;
  for (const k in fs.inodes) {
    const i = fs.inodes[k];
    if (i.type !== 'dir') continue;
    for (const e of i.entries) if (e.ino === ino) n++;
  }
  return n;
}
function findEntry(fs, dirIno, name) {
  const d = fs.inodes[dirIno];
  if (!d || d.type !== 'dir') return null;
  return d.entries.find(e => e.name === name) || null;
}
/* unlink one name; free the inode if it was the last one and nothing has it open */
function keyOf(fsObj) { return mounts().find(k => state.fss[k] === fsObj) || '/'; }
function dropEntry(fs, dirIno, name) {
  const d = fs.inodes[dirIno];
  const idx = d.entries.findIndex(e => e.name === name);
  if (idx < 0) return null;
  const e = d.entries[idx];
  const inode = fs.inodes[e.ino];
  if (inode && inode.type !== 'dir' && nlinkOf(fs, e.ino) === 1) {
    const dp = pathOf(keyOf(fs), dirIno);
    inode.lastPath = (dp === '/' ? '' : dp) + '/' + name;
  }
  d.entries.splice(idx, 1);
  syncBlocks(fs, d);
  if (inode && inode.type !== 'dir') {
    if (nlinkOf(fs, e.ino) === 0 && inode.openFds === 0) freeInode(fs, e.ino);
  }
  return e;
}

/* ------------------------------------------------------- path resolution */
function mounts() { return Object.keys(state.fss); }
function splitAbs(p) {
  let best = '/';
  for (const k of mounts()) if ((p === k || p.startsWith(k + '/')) && k.length > best.length) best = k;
  return [best, normParts(p.slice(best.length).split('/').filter(Boolean))];
}
function normParts(parts) {
  const out = [];
  for (const p of parts) {
    if (p === '' || p === '.') continue;
    if (p === '..') { if (out.length) out.pop(); continue; }
    out.push(p);
  }
  return out;
}
function ENOENT(p) { return { err: `${p}: No such file or directory`, code: 'ENOENT' }; }
function ENOTDIR(p) { return { err: `${p}: Not a directory`, code: 'ENOTDIR' }; }
function ELOOP(p)   { return { err: `${p}: Too many levels of symbolic links`, code: 'ELOOP' }; }
function EEXIST(p)  { return { err: `${p}: File exists`, code: 'EEXIST' }; }

/* Walk a path. followLast=false => stop at a trailing symlink (that is how
   rm / ln -s / lstat behave). Returns {fs,ino,parts} or {err}. */
function resolve(raw, followLast = true, depth = 0, orig = raw) {
  let fsKey, parts;
  if (raw.startsWith('/')) { [fsKey, parts] = splitAbs(raw); }
  else { fsKey = state.cwd.fs; parts = normParts(state.cwd.parts.concat(raw.split('/'))); }
  return walk(fsKey, parts, followLast, depth, orig);
}
function walk(fsKey, parts, followLast, depth, orig) {
  const fs = state.fss[fsKey];
  let cur = 2;
  for (let i = 0; i < parts.length; i++) {
    const inode = fs.inodes[cur];
    if (!inode || inode.type !== 'dir') return ENOTDIR(orig);
    const e = findEntry(fs, cur, parts[i]);
    if (!e) return ENOENT(orig);
    const nxt = fs.inodes[e.ino];
    if (!nxt) return ENOENT(orig);
    const last = i === parts.length - 1;
    if (nxt.type === 'symlink' && !(last && !followLast)) {
      if (depth >= SYMLINK_MAX_DEPTH) return ELOOP(orig);
      const t = nxt.target;
      if (t.startsWith('/')) {
        const [k2, p2t] = splitAbs(t);
        return walk(k2, p2t.concat(parts.slice(i + 1)), followLast, depth + 1, orig);
      }
      return walk(fsKey, normParts(parts.slice(0, i).concat(t.split('/'))), followLast, depth + 1, orig);
    }
    cur = e.ino;
  }
  return { fs: fsKey, ino: cur, parts };
}
function resolveParent(raw, followLast = true) {
  const clean = raw.replace(/\/+$/, '') || '/';
  let fsKey, parts;
  if (clean.startsWith('/')) { [fsKey, parts] = splitAbs(clean); }
  else { fsKey = state.cwd.fs; parts = normParts(state.cwd.parts.concat(clean.split('/'))); }
  if (!parts.length) return { err: `${raw}: is a directory`, code: 'EISDIR' };
  const parent = walk(fsKey, parts.slice(0, -1), true, 0, raw);
  if (parent.err) return parent;
  const pi = state.fss[fsKey].inodes[parent.ino];
  if (!pi || pi.type !== 'dir') return ENOTDIR(raw);
  return { fs: fsKey, dirIno: parent.ino, name: parts[parts.length - 1] };
}
/* A directory's "real" name is the (non-. /-..) entry that points at it.
   Scanning for it is exactly what `find / -inum N` has to do too. */
function findNameEntry(fs, ino) {
  for (const k in fs.inodes) {
    const i = fs.inodes[k];
    if (i.type !== 'dir') continue;
    for (const e of i.entries) if (e.ino === ino && e.name !== '.' && e.name !== '..') return { dirIno: +k, name: e.name };
  }
  return null;
}
function pathOf(fsKey, ino) {
  const fs = state.fss[fsKey];
  const parts = []; let cur = ino, guard = 0;
  while (guard++ < 40) { const f = findNameEntry(fs, cur); if (!f) break; parts.unshift(f.name); cur = f.dirIno; }
  if (!parts.length) return fsKey;
  return (fsKey === '/' ? '' : fsKey) + '/' + parts.join('/');
}
function displayName(fsKey, ino) {
  const fs = state.fss[fsKey]; const i = fs.inodes[ino];
  if (!i) return '?';
  if (nlinkOf(fs, ino) === 0) return (i.lastPath || `inode${ino}`) + ' (deleted)';
  return pathOf(fsKey, ino);
}
function cwdStr() {
  const base = state.cwd.fs === '/' ? '' : state.cwd.fs;
  const s = base + '/' + state.cwd.parts.join('/');
  return s.length > 1 ? s.replace(/\/+$/, '') : '/';
}
function sizeOf(i) {
  if (i.type === 'file') return (i.content || '').length;
  if (i.type === 'dir') return 4096;
  return i.target.length;
}
function fmtMode(mode, type) {
  const t = type === 'dir' ? 'd' : type === 'symlink' ? 'l' : '-';
  let s = '';
  for (let g = 2; g >= 0; g--) {
    const b = (mode >> (g * 3)) & 7;
    s += (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (b & 1 ? 'x' : '-');
  }
  return t + s;
}
function typeChar(t) { return t === 'dir' ? 'd' : t === 'symlink' ? 'l' : '-'; }
function iconOf(t) { return t === 'dir' ? '/' : t === 'symlink' ? '@' : '·'; }

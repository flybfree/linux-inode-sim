/* teaching helper: create N empty files fast, to exhaust the inode table */
CMDS.fill = (a) => {
  const n = Math.min(parseInt(a[0], 10) || 10, 60);
  const fs = state.fss[state.cwd.fs];
  const dirIno = walk(state.cwd.fs, state.cwd.parts, true, 0, '.');
  if (dirIno.err) return fail('fill', dirIno.err);
  let made = 0, stopped = false;
  for (let i = 1; i <= n; i++) {
    const name = (a[1] || 'junk') + i + '.tmp';
    if (findEntry(fs, dirIno.ino, name)) continue;
    const ni = mkIno(fs, 'file', 0o644);
    if (ni == null) { stopped = true; break; }
    ni.content = '';
    fs.inodes[dirIno.ino].entries.push({ name, ino: ni.ino });
    made++;
  }
  syncBlocks(fs, fs.inodes[dirIno.ino]);
  return {
    lines: [L(`created ${made} empty file(s)${stopped ? '  — STOPPED: no free inodes left' : ''}`, stopped ? 'c-err' : 'c-ok')],
    note: stopped
      ? 'Every one of those files is **0 bytes** and still consumed an inode. The data blocks are untouched, so plain `df` says the disk is nearly empty while writes fail with `No space left on device`. This is the classic `df` vs `df -i` incident, and it is why inodes are allocated at *create* time, not at write time.'
      : 'Empty files cost an inode but zero data blocks. Run `df` and `df -i` side by side and watch which one moves.'
  };
};


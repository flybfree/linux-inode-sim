/* ------------------------------------------------------------ rendering */
const canvas = $('#canvas'), svg = $('#wires');
const selFS = () => $('#fsel').value;
const wantFS = k => selFS() === 'all' || selFS() === k;

function reachableDirs(fs) {
  const seen = new Set([2]); const q = [2]; const order = [];
  while (q.length) {
    const ino = q.shift(); order.push(ino);
    const d = fs.inodes[ino]; if (!d || d.type !== 'dir') continue;
    for (const e of d.entries) {
      if (e.name === '.' || e.name === '..') continue;
      const c = fs.inodes[e.ino];
      if (c && c.type === 'dir' && !seen.has(e.ino)) { seen.add(e.ino); q.push(e.ino); }
    }
  }
  return order;
}

function highlightSets() {
  const f = state.focus || state.hover;
  const inos = new Set(), blocks = new Set(), entries = new Set(), syms = new Set();
  if (!f) return { inos, blocks, entries, syms };
  const addIno = (fs, ino) => {
    const key = `${fs}|${ino}`;
    if (inos.has(key)) return;
    const i = state.fss[fs] && state.fss[fs].inodes[ino]; if (!i) return;
    inos.add(key);
    i.blocks.forEach(b => blocks.add(`${fs}|${b}`));
    const fsx = state.fss[fs];
    for (const j in fsx.inodes) {
      const d = fsx.inodes[j]; if (d.type !== 'dir') continue;
      d.entries.forEach((e, idx) => { if (e.ino === ino) entries.add(`${fs}|${j}|${idx}`); });
    }
    if (i.type === 'symlink') {
      const nm = findNameEntry(fsx, ino);
      const base = nm ? pathOf(fs, nm.dirIno) : fs;
      const rr = resolveFrom(base, i.target);
      if (rr && !rr.err) { addIno(rr.fs, rr.ino); syms.add(key); }
    }
  };
  addIno(f.fs, f.ino);
  // reverse edges: symlinks that resolve to the focused inode
  for (const k of mounts()) {
    const fs = state.fss[k];
    for (const j in fs.inodes) {
      const i = fs.inodes[j];
      if (i.type !== 'symlink') continue;
      const nm = findNameEntry(fs, +j);
      const base = nm ? pathOf(k, nm.dirIno) : k;
      const rr = resolveFrom(base, i.target);
      if (rr && !rr.err && rr.fs === f.fs && rr.ino === f.ino) addIno(k, +j);
    }
  }
  return { inos, blocks, entries, syms };
}
function resolveFrom(dirPath, target) {
  const save = state.cwd;
  const [k, p] = splitAbs(dirPath.startsWith('/') ? dirPath : '/' + dirPath);
  state.cwd = { fs: k, parts: p };
  const r = resolve(target, true);
  state.cwd = save;
  return r;
}

function render() {
  renderStats();
  renderDirs();
  renderInodes();
  renderBlocks();
  drawWires();
  $('#cwdlbl').textContent = `student@linux:${cwdStr()}`;
  $('#ps1').innerHTML = `<span class="c-ok">student@linux</span>:<span class="p">${esc(cwdStr())}</span>$`;
}

function renderStats() {
  /* Show the *worst* filesystem, not the average: a filesystem can be 100% out
     of inodes while the other one is nearly empty, and an average would hide that. */
  const set = (id, pick) => {
    let best = null;
    for (const k of mounts()) {
      const o = pick(state.fss[k]);
      if (!best || o.used / o.cap > best.used / best.cap) best = o;
    }
    const g = $(id);
    g.querySelector('.bar i').style.width = Math.min(100, best.used / best.cap * 100) + '%';
    g.querySelector('.v').textContent = `${best.dev} ${best.used}/${best.cap}`;
    g.classList.toggle('hot', best.used / best.cap > 0.8);
  };
  set('#g-ino', fs => ({ dev: fs.dev, used: Object.keys(fs.inodes).length, cap: MAX_INODES }));
  set('#g-blk', fs => ({ dev: fs.dev, used: Object.keys(fs.blocks).length, cap: MAX_BLOCKS }));
}

function renderDirs() {
  const col = $('#col-dirs');
  const H = highlightSets();
  col.innerHTML = '<h2>① Directories — name → inode maps</h2>';
  const showHidden = $('#opt-hidden').checked;
  let any = false;
  for (const k of mounts()) {
    if (!wantFS(k)) continue;
    const fs = state.fss[k];
    const dirs = reachableDirs(fs);
    if (!dirs.length) continue;
    any = true;
    const hd = document.createElement('div');
    hd.className = 'fshead';
    hd.textContent = `/dev/${fs.dev} · ${k}`;
    col.appendChild(hd);
    for (const ino of dirs) {
      const d = fs.inodes[ino];
      const card = document.createElement('div');
      card.className = 'card' + (state.focus && state.focus.fs === k && state.focus.ino === ino ? ' focus' : '');
      const ents = d.entries.map((e, idx) => ({ e, idx })).filter(x => showHidden || (x.e.name !== '.' && x.e.name !== '..'));
      card.innerHTML = `<div class="ch"><span class="nm">${esc(pathOf(k, ino))}</span>
        <span class="meta">ino ${ino} · links ${nlinkOf(fs, ino)} · ${d.blocks.length} blk</span></div>`;
      if (!ents.length) card.insertAdjacentHTML('beforeend', '<div class="empty">no entries</div>');
      for (const { e, idx } of ents) {
        const ci = fs.inodes[e.ino];
        if (!ci) continue;
        const row = document.createElement('div');
        const key = `${k}|${ino}|${idx}`;
        row.className = `row t-${ci.type === 'dir' ? 'dir' : ci.type === 'symlink' ? 'sym' : 'file'}` +
                        (H.entries.has(key) ? ' hl' : '');
        row.dataset.e = key; row.dataset.ino = e.ino; row.dataset.fs = k;
        const arrow = ci.type === 'symlink' ? ` <span style="color:var(--dimmer)">→</span> <span class="t-sym" style="color:var(--sym)">${esc(ci.target)}</span>` : '';
        row.innerHTML = `<span class="ic">${iconOf(ci.type)}</span><span class="nm">${esc(e.name)}${arrow}</span>` +
                        `<span class="ino">${e.ino}</span><span class="sz">${sizeOf(ci)}B</span>`;
        card.appendChild(row);
      }
      col.appendChild(card);
    }
  }
  if (!any) col.insertAdjacentHTML('beforeend', '<div class="empty">nothing on this filesystem</div>');
}

function renderInodes() {
  const col = $('#col-inodes');
  const H = highlightSets();
  col.innerHTML = '<h2>② Inode table — metadata + block pointers</h2>';
  for (const k of mounts()) {
    if (!wantFS(k)) continue;
    const fs = state.fss[k];
    const box = document.createElement('div');
    box.className = 'itab';
    box.innerHTML = `<div class="ihead"><span>ino</span><span>t</span><span>lnk</span><span>mode · blocks · payload</span></div>`;
    const keys = Object.keys(fs.inodes).map(Number).sort((a, b) => a - b);
    for (const ino of keys) {
      const i = fs.inodes[ino];
      const nl = nlinkOf(fs, ino);
      const key = `${k}|${ino}`;
      const row = document.createElement('div');
      row.className = 'irow t-' + (i.type === 'dir' ? 'dir' : i.type === 'symlink' ? 'sym' : 'file') +
                      (nl === 0 ? ' t-orphan' : '') + (H.inos.has(key) ? ' hl' : '');
      row.dataset.i = key;
      row.title = `inode ${ino} · ${i.type} · ${nl} link(s) · ${sizeOf(i)} bytes · blocks [${i.blocks.join(',')}]`;
      // badges go BEFORE the payload so the ellipsized preview is what gets clipped, never a badge
      const badges =
        (i.openFds ? `<span class="badge b-open">fd×${i.openFds}</span>` : '') +
        (nl === 0 ? `<span class="badge b-orphan">unlinked</span>` : '') +
        (i.type === 'symlink' && i.blocks.length === 0 ? `<span class="badge b-fast">fast</span>` : '');
      let info;
      if (i.type === 'file') info = `<span style="color:var(--dimmer)">${fmtMode(i.mode, 'file')}</span> [${i.blocks.join(',') || '—'}]${badges} ` +
        `<span style="color:#8fa7bd">${esc(JSON.stringify((i.content || '').slice(0, 14)))}</span>`;
      else if (i.type === 'dir') info = `<span style="color:var(--dimmer)">${fmtMode(i.mode, 'dir')}</span> [${i.blocks.join(',') || '—'}]${badges} ` +
        `<span style="color:var(--dim)">${i.entries.length} ent</span>`;
      else info = `<span style="color:var(--dimmer)">lrwxrwxrwx</span> [${i.blocks.join(',') || '—'}]${badges} <span class="tgt">${esc(JSON.stringify(i.target.slice(0, 16)))}</span>`;
      row.innerHTML = `<span class="n">${ino}</span><span class="ty">${typeChar(i.type)}</span>` +
                      `<span class="nl">${nl}</span><span class="info">${info}</span>`;
      box.appendChild(row);
    }
    col.appendChild(box);
    const free = MAX_INODES - keys.length;
    col.insertAdjacentHTML('beforeend', `<div class="empty">${free} free inodes · cap ${MAX_INODES}</div>`);
  }
}

function renderBlocks() {
  const col = $('#col-blocks');
  const H = highlightSets();
  col.innerHTML = '<h2>③ Data blocks</h2>';
  for (const k of mounts()) {
    if (!wantFS(k)) continue;
    const fs = state.fss[k];
    const ids = Object.keys(fs.blocks).map(Number).sort((a, b) => a - b);
    const grid = document.createElement('div');
    grid.className = 'blkgrid';
    for (const id of ids) {
      const b = fs.blocks[id];
      const owner = fs.inodes[b.owner];
      const div = document.createElement('div');
      div.className = 'blk' + (H.blocks.has(`${k}|${id}`) ? ' hl' : '');
      div.dataset.b = `${k}|${id}`;
      const idx = owner ? owner.blocks.indexOf(id) : 0;
      const body = owner ? blockPayload(fs, owner, idx) : '';
      let html;
      if (owner && owner.type === 'dir') {
        html = esc(body).split(' ').map(x => {
          const m = x.match(/^(.*):(\d+)$/);
          return m ? `<span class="ent">${esc(m[1])}</span><span class="ar">:</span><span style="color:var(--ino)">${m[2]}</span>` : esc(x);
        }).join(' ');
      } else if (owner && owner.type === 'symlink') html = `<span class="ti">${esc(body)}</span>`;
      else html = esc(body).replace(/\n/g, '⏎');
      div.innerHTML = `<div class="bh"><span>blk ${id}</span><span style="color:var(--dimmer)">ino ${b.owner}</span></div><div class="bd">${html || '<span style="color:var(--dimmer)">(empty)</span>'}</div>`;
      grid.appendChild(div);
    }
    col.appendChild(grid);
    if (!ids.length) col.insertAdjacentHTML('beforeend', '<div class="empty">no data blocks allocated</div>');
    const free = MAX_BLOCKS - ids.length;
    col.insertAdjacentHTML('beforeend', `<div class="empty">${free} free blocks × ${BLK} B</div>`);
  }
}

/* ---------------------------------------------------------------- wires */
function drawWires() {
  Array.from(svg.children).forEach(c => { if (c.tagName.toLowerCase() === 'path') c.remove(); });
  const c = canvas.getBoundingClientRect();
  if (c.width === 0) return;
  svg.setAttribute('width', canvas.scrollWidth);
  svg.setAttribute('height', canvas.scrollHeight);
  const H = highlightSets();
  const all = $('#opt-wires').checked;
  const paths = [];
  const edge = (a, b, kind, hot) => { if (a && b) paths.push({ a, b, kind, hot }); };

  if (all) {
    for (const k of mounts()) {
      if (!wantFS(k)) continue;
      const fs = state.fss[k];
      for (const j in fs.inodes) {
        const d = fs.inodes[j]; if (d.type !== 'dir') continue;
        d.entries.forEach((e, idx) => {
          if (!$('#opt-hidden').checked && (e.name === '.' || e.name === '..')) return;
          edge(canvas.querySelector(`[data-e="${k}|${j}|${idx}"]`), canvas.querySelector(`[data-i="${k}|${e.ino}"]`),
               'w-hard', H.entries.has(`${k}|${j}|${idx}`));
        });
      }
      for (const j in fs.inodes) {
        const i = fs.inodes[j];
        i.blocks.forEach(b => edge(canvas.querySelector(`[data-i="${k}|${j}"]`), canvas.querySelector(`[data-b="${k}|${b}"]`),
                                   'w-data', H.blocks.has(`${k}|${b}`)));
      }
    }
  }
  // symlink resolution edges are always drawn (they are the interesting ones)
  for (const k of mounts()) {
    if (!wantFS(k)) continue;
    const fs = state.fss[k];
    for (const j in fs.inodes) {
      const i = fs.inodes[j]; if (i.type !== 'symlink') continue;
      const nm = findNameEntry(fs, +j);
      const base = nm ? pathOf(k, nm.dirIno) : k;
      const rr = resolveFrom(base, i.target);
      const from = canvas.querySelector(`[data-i="${k}|${j}"]`);
      if (!rr.err) edge(from, canvas.querySelector(`[data-i="${rr.fs}|${rr.ino}"]`), 'w-sym', H.inos.has(`${k}|${j}`));
    }
  }
  const frag = document.createDocumentFragment();
  const mk = (d, cls, marker) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('d', d);
    el.setAttribute('class', cls);
    if (marker) el.setAttribute('marker-end', marker);
    frag.appendChild(el);
  };
  for (const p of paths) {
    const ra = p.a.getBoundingClientRect(), rb = p.b.getBoundingClientRect();
    const x1 = ra.right - c.left, y1 = ra.top - c.top + ra.height / 2;
    const x2 = rb.left - c.left, y2 = rb.top - c.top + rb.height / 2;
    let d;
    if (Math.abs(x1 - x2) < 40) {
      const ax = ra.right - c.left, bx = rb.right - c.left;
      const bulge = Math.max(ax, bx) + 34 + Math.min(70, Math.abs(y1 - y2) * 0.18);
      d = `M${ax},${y1} C${bulge},${y1} ${bulge},${y2} ${bx},${y2}`;
    } else {
      const mx = (x1 + x2) / 2;
      d = `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2 - 5},${y2}`;
    }
    const marker = `url(#ah-${p.kind.slice(2)})`;
    if (p.hot) mk(d, 'casing', null);          // dark backing so hot wires stay legible over text
    mk(d, p.kind + (p.hot ? ' hot' : ''), marker);
  }
  svg.appendChild(frag);
}

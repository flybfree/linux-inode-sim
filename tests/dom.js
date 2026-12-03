const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const errors = [];
const vc = new (require('jsdom').VirtualConsole)();
vc.on('jsdomError', e => errors.push('jsdomError: ' + e.message));
vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
vc.on('warn', (...a) => { /* ignore css parse warnings */ });

const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, url: 'file:///x/index.html' });
const win = dom.window;
const doc = win.document;

let pass = 0, failn = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  ok   ' + l); } else { failn++; console.log('  FAIL ' + l + (x !== undefined ? '\n         → ' + String(x).replace(/\n/g, '\n         ') : '')); } };
const section = s => console.log('\n\u001b[1m' + s + '\u001b[0m');

function run(cmd) { win.runLine(cmd); }
const term = () => doc.querySelector('#term').textContent;
const G = k => win.eval(k);

section('boot');
ok(errors.length === 0, 'no script errors on load', errors.join('\n'));
ok(doc.querySelectorAll('#col-dirs .card').length >= 3, 'directory cards rendered', doc.querySelectorAll('#col-dirs .card').length);
ok(doc.querySelectorAll('#col-inodes .irow').length >= 8, 'inode rows rendered', doc.querySelectorAll('#col-inodes .irow').length);
ok(doc.querySelectorAll('#col-blocks .blk').length >= 4, 'data blocks rendered', doc.querySelectorAll('#col-blocks .blk').length);
ok(doc.querySelectorAll('#chips .chip').length > 10, 'quick-command chips rendered');
ok(doc.querySelectorAll('#scens .scnbtn').length === 13, '13 scenario buttons', doc.querySelectorAll('#scens .scnbtn').length);
ok(doc.querySelector('#term').textContent.includes('inode/lab'), 'welcome printed');
ok(doc.querySelector('#ps1').textContent.includes('$'), 'prompt rendered');
ok(doc.querySelector('#g-ino .v').textContent.includes('/'), 'inode gauge populated', doc.querySelector('#g-ino .v').textContent);
ok(doc.querySelectorAll('#col-dirs .row').length >= 6, 'directory entries rendered');
ok([...doc.querySelectorAll('#col-dirs .row')].some(r => r.textContent.includes('notes.txt')), 'notes.txt visible in dir card');
ok([...doc.querySelectorAll('#col-inodes .irow')].some(r => r.textContent.includes('hello inode')), 'file content preview visible in inode table');
ok([...doc.querySelectorAll('#col-blocks .blk')].some(b => b.textContent.includes('main.c')), 'dir data block shows name:ino pairs');

section('wires');
// give jsdom a fake layout so drawWires has geometry to work with
let n = 0;
win.Element.prototype.getBoundingClientRect = function () {
  if (this.id === 'canvas') return { left: 0, top: 0, width: 1400, height: 900, right: 1400, bottom: 900 };
  const col = this.closest('#col-dirs') ? 0 : this.closest('#col-inodes') ? 500 : this.closest('#col-blocks') ? 1000 : 0;
  const r = { left: col + (n % 5) * 10, top: (n % 40) * 20, width: 180, height: 18 };
  r.right = r.left + r.width; r.bottom = r.top + r.height; n++;
  return r;
};
win.drawWires();
const paths = doc.querySelectorAll('#wires > path');
ok(doc.querySelectorAll('#wires defs marker').length === 3, 'arrowhead defs survive a redraw', doc.querySelectorAll('#wires defs marker').length);
ok([...paths].filter(p => !p.classList.contains('casing')).every(p => /^url\(#ah-(hard|data|sym)\)$/.test(p.getAttribute('marker-end') || '')), 'every wire references a real arrowhead marker');
ok(doc.querySelectorAll('#wires > path.casing').length === doc.querySelectorAll('#wires > path.hot').length, 'every hot wire gets exactly one dark casing', doc.querySelectorAll('#wires > path.casing').length + ' casings / ' + doc.querySelectorAll('#wires > path.hot').length + ' hot');
win.drawWires(); win.drawWires();
ok(doc.querySelectorAll('#wires defs marker').length === 3, 'defs survive repeated redraws');
ok(doc.querySelectorAll('#wires > path').length === paths.length, 'redraw does not accumulate stale wires', doc.querySelectorAll('#wires > path').length);
ok(paths.length > 10, 'wires drawn between the three columns', paths.length);
ok([...paths].some(p => (p.getAttribute('class') || '').includes('w-hard')), 'hard-link (name to inode) wires exist');
ok([...paths].some(p => (p.getAttribute('class') || '').includes('w-data')), 'data (inode→block) wires exist');
ok([...paths].every(p => (p.getAttribute('d') || '').startsWith('M') && !/NaN|undefined/.test(p.getAttribute('d'))), 'all wire paths have valid geometry');

section('commands update the visualisation');
run('touch demo.txt');
ok([...doc.querySelectorAll('#col-dirs .row')].some(r => r.textContent.includes('demo.txt')), 'new file appears in the directory card');
ok([...doc.querySelectorAll('#col-inodes .irow')].some(r => r.textContent.includes('"demo"') === false && r.querySelector('.n')), 'inode rows still render');
run('echo hello world this is demo content > demo.txt');
ok([...doc.querySelectorAll('#col-blocks .blk')].some(b => b.textContent.includes('hello world')), 'file bytes appear in a data block');
run('ln demo.txt demo-hard.txt');
const hardRows = [...doc.querySelectorAll('#col-dirs .row')].filter(r => /demo(-hard)?\.txt/.test(r.textContent));
ok(hardRows.length === 2, 'both names listed', hardRows.length);
const inoCells = hardRows.map(r => r.querySelector('.ino').textContent);
ok(inoCells[0] === inoCells[1], 'both names show the SAME inode number', inoCells.join(' vs '));
const hardIno = +inoCells[0];
const irow = [...doc.querySelectorAll('#col-inodes .irow')].find(r => +r.querySelector('.n').textContent === hardIno);
ok(irow && irow.querySelector('.nl').textContent === '2', 'inode row shows link count 2', irow && irow.querySelector('.nl').textContent);
run('ln -s demo.txt demo-sym.txt');
const symRow = [...doc.querySelectorAll('#col-dirs .row')].find(r => r.textContent.includes('demo-sym.txt'));
ok(symRow && symRow.className.includes('t-sym'), 'symlink row styled as a symlink');
ok(symRow && symRow.textContent.includes('demo.txt'), 'symlink row shows its target string');
const symIno = +symRow.querySelector('.ino').textContent;
ok(symIno !== hardIno, 'symlink has a different inode number');
const symIrow = [...doc.querySelectorAll('#col-inodes .irow')].find(r => +r.querySelector('.n').textContent === symIno);
ok(symIrow && symIrow.querySelector('.nl').textContent === '1', "symlink's own link count is 1", symIrow && symIrow.querySelector('.nl').textContent);
ok(symIrow && symIrow.textContent.includes('fast'), 'fast-symlink badge shown');
win.drawWires();
ok([...doc.querySelectorAll('#wires > path')].some(p => (p.getAttribute('class') || '').includes('w-sym')), 'symlink resolution wire drawn');

section('rm + open fd visualisation');
run('rm demo.txt');
ok(![...doc.querySelectorAll('#col-dirs .row')].some(r => r.textContent.replace(/\s/g,'').startsWith('demo.txt')), 'removed name gone from the directory card');
const stillThere = [...doc.querySelectorAll('#col-inodes .irow')].find(r => +r.querySelector('.n').textContent === hardIno);
ok(stillThere, 'inode survives via the hard link');
ok(stillThere.querySelector('.nl').textContent === '1', 'link count decremented to 1', stillThere.querySelector('.nl').textContent);
run('open demo-hard.txt');
run('rm demo-hard.txt');
const orphan = [...doc.querySelectorAll('#col-inodes .irow')].find(r => +r.querySelector('.n').textContent === hardIno);
ok(orphan, 'orphaned inode still listed while the fd is open');
ok(orphan.className.includes('t-orphan'), 'orphan row visually marked');
ok(orphan.textContent.includes('unlinked'), 'unlinked badge');
ok(orphan.textContent.includes('fd×1'), 'open fd badge');
ok(term().includes('open fd still holds it'), 'terminal explains the held-open case');
run('close');
ok(![...doc.querySelectorAll('#col-inodes .irow')].some(r => +r.querySelector('.n').textContent === hardIno), 'inode gone after close');

section('interaction');
const row = [...doc.querySelectorAll('#col-dirs .row')].find(r => r.textContent.includes('notes.txt'));
row.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
ok(G('state').focus && G('state').focus.ino === +row.querySelector('.ino').textContent, 'clicking a name focuses its inode');
ok(doc.querySelectorAll('#wires > path.hot').length > 0, 'focused chain highlighted with hot wires', doc.querySelectorAll('#wires > path.hot').length);
ok(doc.querySelectorAll('#col-inodes .irow.hl').length > 0, 'focused inode row marked');
ok(doc.querySelectorAll('#col-blocks .blk.hl').length > 0, 'its data blocks marked');
ok(doc.querySelectorAll('#wires > path.casing').length > 0, 'hot wires get a dark casing for legibility', doc.querySelectorAll('#wires > path.casing').length);
ok(doc.querySelectorAll('#wires > path.hot').length >= 2, 'the focused chain (name + blocks) is hot', doc.querySelectorAll('#wires > path.hot').length);
const blk = doc.querySelector('#col-blocks .blk');
blk.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
ok(G('state').focus.ino === G('state').fss['/'].blocks[+blk.dataset.b.split('|')[1]].owner, 'clicking a block focuses its owner inode');

section('terminal behaviour');
const input = doc.querySelector('#cmd');
function key(k, opts = {}) { input.dispatchEvent(new win.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, opts))); }
input.value = 'ls -li'; key('Enter');
ok(term().includes('student@linux'), 'prompt echoed');
ok(G('state').history.includes('ls -li'), 'history recorded');
key('ArrowUp');
ok(input.value === 'ls -li', 'ArrowUp recalls history', input.value);
input.value = 'ln -s notes.txt tabtest';
key('Tab');
ok(input.value.includes('tabtest'), 'tab completion leaves the token intact', input.value);
input.value = 'frobnicate'; key('Enter');
ok(term().includes('command not found'), 'unknown command handled');
input.value = 'echo hi > /nope/deep'; key('Enter');
ok(term().includes('No such file or directory'), 'bad redirect path handled');
input.value = 'help'; key('Enter');
ok(term().includes('hard link'), 'help output');

section('scenarios drive the whole thing');
const btns = doc.querySelectorAll('#scens .scnbtn');
btns[1].dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
ok(G('state').scenario === 1 && G('state').sstep === 1, 'scenario started at step 1');
const before = doc.querySelectorAll('#col-dirs .row').length;
doc.querySelector('#btn-tour').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
ok(G('state').sstep === 2, 'tour button advances', G('state').sstep);
ok(doc.querySelectorAll('#scens .scnbtn')[1].textContent.includes('step 2/'), 'progress shown on the card');
ok(errors.length === 0, 'still no script errors', errors.join('\n'));

section('options');
doc.querySelector('#opt-hidden').checked = true;
doc.querySelector('#opt-hidden').dispatchEvent(new win.Event('change'));
ok([...doc.querySelectorAll('#col-dirs .row')].some(r => r.textContent.includes('..')), 'dot/dotdot toggle reveals . and ..');
doc.querySelector('#opt-wires').checked = false;
doc.querySelector('#opt-wires').dispatchEvent(new win.Event('change'));
const only = doc.querySelectorAll('#wires > path').length;
const onlyCls = [...doc.querySelectorAll('#wires > path')].map(p => p.getAttribute('class') + '@' + (p.getAttribute('d')||'').slice(0,14));
ok([...doc.querySelectorAll('#wires > path')].filter(p => !p.classList.contains('casing')).every(p => (p.getAttribute('class') || '').includes('w-sym')), 'hiding "all links" leaves only symlink wires', only + ' :: ' + onlyCls.join(' | '));
doc.querySelector('#opt-wires').checked = true; doc.querySelector('#opt-wires').dispatchEvent(new win.Event('change'));
doc.querySelector('#fsel').value = '/data';
doc.querySelector('#fsel').dispatchEvent(new win.Event('change'));
ok(doc.querySelectorAll('#col-dirs .card').length === 1, 'filesystem filter shows only /data', doc.querySelectorAll('#col-dirs .card').length);
doc.querySelector('#fsel').value = 'all'; doc.querySelector('#fsel').dispatchEvent(new win.Event('change'));

section('reset');
doc.querySelector('#btn-reset').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
ok(errors.length === 0, 'reset is clean', errors.join('\n'));
ok(doc.querySelectorAll('#col-dirs .card').length >= 3, 'filesystem restored after reset');
ok(![...doc.querySelectorAll('#col-dirs .row')].some(r => r.textContent.includes('tabtest')), 'scratch files gone after reset');

console.log('\n' + (failn ? '\u001b[31m' : '\u001b[32m') + `${pass} passed, ${failn} failed\u001b[0m`);
if (errors.length) console.log('errors:\n' + errors.join('\n'));
process.exit(failn ? 1 : 0);

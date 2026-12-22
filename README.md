# linux-inode-sim

An interactive Linux filesystem you can poke at, built to answer the question
that trips most people up: **what is an inode, and what actually happens when
you `ln`, `ln -s` and `rm`?**

Single self-contained HTML file — no build step, no dependencies, no network.
Open it in a browser.

```
open index.html          # macOS
xdg-open index.html      # Linux
```

---

## Video tutorial

A 4-minute narrated Manim walkthrough of exactly what this sim teaches —
the three-object model (directories / inode table / data blocks), inode
anatomy, `rm` as `unlink()` with the open-fd twist, hard vs symbolic links,
cross-device behaviour, `mv` vs `cp`, and inode exhaustion (`df` vs `df -i`).
The original Manim visuals are unchanged; narration uses Kokoro's `b_jarvis` voice.

▶ [Open the release page](https://github.com/flybfree/linux-inode-sim/releases/tag/tutorial)
— or download the Kokoro-voiced video directly:
[`linux-inode-tutorial-kokoro.mp4`](https://github.com/flybfree/linux-inode-sim/releases/download/tutorial/linux-inode-tutorial-kokoro.mp4)
(1080p60) and
[`linux-inode-tutorial.srt`](https://github.com/flybfree/linux-inode-sim/releases/download/tutorial/linux-inode-tutorial.srt)
(subtitles).

---

## The idea

Most filesystem explanations draw a file as one box. That is the mistake that
causes every downstream confusion. A "file" in Linux is **three separate
objects**, and this sim keeps them visibly apart:

```
 ① DIRECTORIES            ② INODE TABLE              ③ DATA BLOCKS
 name → inode maps        metadata + block ptrs      the bytes

 /src          11    ┐    11  d  2  drwxr-xr-x [2]    blk 1  "..:2 src:11 …"
 README.md     14    ├───▶ 12  -  1  -rw-r--r-- [3,4] ├─▶ blk 3  "#include <stdio…"
 notes.txt     15    ┘    13  -  1  -rw-r--r-- [5,6]  ├─▶ blk 5  "int add(int a…"
                          17  l  1  lrwxrwxrwx [—]    │
                             "fast" "/data/backup.db" ─┘
```

Click any name, inode or block and the sim traces that one object through all
three columns and lights up the wires between them.

## What's modelled honestly

The engine is not a mock-up with the answers hard-coded — the interesting
properties fall out of the model:

- **Directory entries and inodes are genuinely separate structures.** A name
  maps to a bare inode number and nothing else.
- **`nlink` is computed, never stored.** It is derived by scanning directory
  entries on demand, exactly as the kernel counts them, so a link count can
  never drift out of sync with the names that exist.
- **Directories are files too.** Their data blocks hold `(name, ino)` pairs —
  you can see them in column ③. `.` and `..` are real entries, so
  `nlink = 2 + subdirs` is a consequence of the model rather than a rule
  applied to it.
- **Two filesystems** (`/` on sda1, `/data` on sdb1) with independent inode
  tables, so cross-device behaviour is real rather than asserted.

## Things worth trying

```bash
# rm is unlink(): the data survives until the LAST name and the LAST fd go away
open log.txt
rm log.txt          # inode stays alive, badged "unlinked" and "fd×1"
lsof                # shell 4211  3  REG  16  /log.txt  (deleted)
df                  # still charged. this is why "deleted" files fill your disk
close 3
df                  # now it is really gone

# rename vs copy: one keeps the inode, the other does not
stat a.txt
mv a.txt b.txt      # same inode number
cp a.txt c.txt      # new inode, new blocks

# hard links cannot cross a filesystem; symlinks freely do
ln   /data/backup.db ./here     # Invalid cross-device link
ln -s /data/backup.db ./here    # fine — a symlink stores a path, not an inode

# fast symlinks keep their target inside the inode, using zero data blocks
ln -s target.txt latest
stat latest                     # size = length of the path string, blocks = —

# inode exhaustion: df lies, df -i does not
fill 40
df                              # "87% free"
df -i                           # "No space left on device"
```

Also modelled: `O_TRUNC` semantics for `>` vs `>>`, `EPERM` on hard-linking a
directory, `ELOOP` on symlink loops, dangling symlinks, `rm` on a symlink never
touching its target, and `chmod` symbolic and octal modes.

## Teaching aids

**13 guided scenarios** step one command per click and narrate the kernel-level
meaning in the right-hand pane — including the two classics: *deleted but still
open* and *run out of inodes*.

**Two deliberate simplifications**, both labelled in the legend: block size is
exaggerated to 32 B and the inode table capped at 46, so allocation and
exhaustion are visible on one screen. On a real ext4 these are 4096 B and
hundreds of thousands.

## Commands

`ls [-l|-i|-a]` · `stat [-L]` · `cat` · `echo` (with `>` and `>>`) · `touch` ·
`mkdir [-p]` · `rmdir` · `rm [-r]` · `ln` · `ln -s` · `mv` · `cp` · `chmod` ·
`df [-i]` · `mount` · `tree` · `find -inum` · `file` · `readlink` · `open` ·
`close` · `lsof` · `pwd` · `cd` · `fill` · `help`

Tab completes paths, `↑`/`↓` walk history, `Ctrl+L` clears.

## Layout of this repo

```
index.html      the deliverable — everything, in one file
build.sh        regenerates index.html from src/
src/            the parts it is assembled from (CSS, model, commands, renderer, UI)
tests/          342 assertions across three suites
```

`index.html` is generated. Edit `src/`, then:

```bash
./build.sh
```

## Tests

```bash
cd tests
npm install
npx playwright install chromium     # browser suite only
./run-all.sh
```

| suite | what it covers |
|---|---|
| `run-logic.sh` | 126 assertions on the engine: allocation, `nlink` accounting, orphan reclamation, syscall error codes. No DOM. |
| `run-dom.sh` | 67 assertions against the real rendered markup in jsdom. |
| `run-browser.sh` | 23 assertions in headless Chromium: layout, wire routing, text wrapping, focus highlighting, console errors. |

The logic suite runs the engine the way the browser does — concatenated after
the source parts and executed as one script — so it exercises the same globals
rather than a reimplemented model.

## Notes

- No external requests of any kind. The only URL in the file is the SVG
  namespace declaration.
- Works from `file://`, so it is fine as a handout or on a classroom machine
  with no network.

## License

The [MITNC-1.0 (MIT + NO CLAUDE)](LICENSE) license (`LicenseRef-MITNC-1.0`) applies only to original copyrightable material that flybfree owns or has authority to license. Third-party material, public-domain material, existing third-party license terms, attribution notices, and previously granted rights remain unaffected.

Third-party software and voice/model materials retain their original terms.

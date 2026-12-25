# Abandoned Places: A Time for Heroes (Amiga) — data structure

Recon, 2026-11-21. Retail files stay where they are, at
`data/abandonedplaces/amiga/`. All file offsets below are **byte offsets into
the `Disk.N` image file**, unless a line says otherwise.

This doc also holds the **ArtGame kernel container + packer spec** (§2–§3). Abandoned
Places 2 uses the same container and packer:
`docs/abandonedplaces2/amiga/data-structure.md` points here, so this is the only
copy.

## 0. Identification

| Item | Value |
|---|---|
| Title | Abandoned Places: A Time for Heroes (EN; the WHDLoad ReadMe says DE was tested too) |
| Developer / publisher | ArtGame (Hungary) / Electronic Zoo, 1992 |
| Engine | **ArtKernal V1.1** ("Developed & (C)by Steve Fabian", string at `Disk.1+0x554`). It is a bootblock-launched trackloader kernel with its own file directory |
| Media | WHDLoad install by Wepl (slave v1.3, 1998). `Disk.1`–`Disk.5` are **DIC sector images**, 901,120 B each. They are *not* AmigaDOS volumes: only `Disk.1` has a `DOS\0` bootblock, and no disk has a root block at 880 |
| Manual (naming oracle) | `~/Development/amigadocs/game-manuals/Abandoned Places - A Time for Heroes (1992)(Electronic Zoo)[1000].pdf` (+ DE edition `[0999]`) |

| File | Size | sha1 |
|---|---|---|
| `Disk.1` | 901,120 | `c455a6e7453eb741d08d29106434f41b995c946e` |
| `Disk.2` | 901,120 | `386ec2a3b5f294f5a00f45f16210bbc0b363f48b` |
| `Disk.3` | 901,120 | `2e9d37ba1bc774e91fc76f242d0979ac215fa78c` |
| `Disk.4` | 901,120 | `986d40f284ee430823e136e3a219d992bb18eb8f` |
| `Disk.5` | 901,120 | `48d327095de60797253b751df0db2daee067501c` |
| `AbandonedPlaces.slave` | 3,344 | `86ad177fc24270580b9da6bb53f0f7cfc72f73e7` |
| unpacked `code` (dir sec 1) | 68,380 | `ac0b3859b4b55676e6d6888619a16214f5658d5b` |
| unpacked `module` (dir sec 2) | 120,104 | `f98f69e86acdb4f4c27ab1749d5ee40a5f6ce698` |
| unpacked `dungeon1`/`2`/`3` | 131,072 each | `b97c7fa5…`, `10c312be…`, `c1d1bfae…` |

## 1. Disk layout — **confirmed** (structural)

| Disk offset | Content | Confidence |
|---|---|---|
| `Disk.1+0x000` | Bootblock (`DOS\0`, "BOOT BY ARTGAME...") | confirmed |
| `Disk.N+0x400` | 4-byte disk tag `AP1n` (n = `0`–`4` for Disk.1–5) | confirmed 5/5 |
| `Disk.1+0x404` | Kernel: a HUNK_HEADER whose `0x3F3` magic is replaced by the tag (1 hunk, `0x1452` longs = 20,808 B of code; the code body starts at `Disk.1+0x420`) | rendered |
| `Disk.1+0x5800`–`0x90C8` | **File directory** (§2). The kernel reads it as the file `"DIRECTORY OF AP1"` (string at `Disk.1+0x1164`) | confirmed |
| `Disk.1+0x9800`… / `Disk.2–5+0x404`… | File bodies, packed back to back | confirmed |
| sectors filled with `DOS DOS!DOS"…` | Unused filler (11 sectors on Disk.2, 2 each on Disk.3/4) | hypothesis |

`Disk.3` and `Disk.4` share 611 identical 512-B sectors. That is expected, because the
directory places several identical files on more than one disk (`smpl.effect`,
`mdat.effect`, `block1.1`).

## 2. ArtGame kernel directory (shared with AP2) — **confirmed**

The directory is a list of 32-byte big-endian records. A 2-byte `0000` separator
starts each new disk section.

| Offset | Size | Field | Notes |
|---|---|---|---|
| +0x00 | 16 | name | ASCII, NUL-padded (e.g. `bpl.city0`, `monster26`, `ABIC.CASTLE`) |
| +0x10 | 4 | offset | Byte offset into **that section's disk image** |
| +0x14 | 4 | stored size | |
| +0x18 | 4 | unpacked size | Equals the stored size when not packed |
| +0x1C | 2 | packed flag | `1` = ArtGame packer (§3), `0` = stored |
| +0x1E | 2 | group | AP1: 0–9. It looks like a load/purge class (9 = intro/cut-scene `ABIC.*`, 1 = wallset art, 2 = monsters/walls/stairs, 4/5 = TFMX audio). Hypothesis. AP2 has 0 in every record |

AP1 has **454 records in 5 sections** (90 / 96 / 76 / 92 / 100). Section *k* is
`Disk.(k+1)`. Every section is contiguous: each `offset` equals the previous
`offset + stored`, with 0 breaks. Each section's last byte falls inside its disk.
Sections 1–4 start at `+1028` (= 0x404, just after the tag). Section 0 starts at
`0x9800` (38,912), after the kernel and the directory.

**Verification:** every one of the 427 packed records unpacks with checksum 0, input
fully consumed and output size exact (§3). The 27 stored records have
stored = unpacked. This is 454/454, which only works if the offsets are disk-image
byte offsets and the section-to-disk mapping is right.

## 3. ArtGame packer (shared with AP2) — **confirmed**

**Reader:** `AP2` kernel hunk 0 `+0x22BE` (`LAB_01C2` in an IRA dump of
`data/abandonedplaces2/amiga/data/AP2`; file offset `+0x22E6`). AP1's kernel
has an older implementation of the same grammar at about `Disk.1+0xA20` (a dispatch
on `D3>>3` through a byte table, without the Duff's-device copy). This is a
**backward** byte-oriented LZ: it reads from the end of the packed data and writes
from the end of the output.

**Trailer** (last 4 bytes of the stored data): `chk`, then the unpacked size as a
24-bit **little-endian-ordered** value (`size = b[n-1]<<16 | b[n-2]<<8 | b[n-3]`).
`chk` is XORed with every control byte. A valid stream ends with `chk == 0` (the
kernel otherwise returns 0 = failure).

**Loop:** peek the next control byte `c` and up to 3 operand bytes `d4 d5 d6`. Read
them backward, from just below the current source pointer, after any pending
literals. Select the handler with `c>>3`:

| `c` | consumes | match length | distance−1 | literals after the match |
|---|---|---|---|---|
| `00–1F` | 1 | — | — | `(c&0x1F)+1` |
| `20–3F` | 2 | — | — | `((c&0x1F)<<8 \| d4) + 0x21` |
| `40–5F` | 2 | `((c>>2)&7)+3` | `(c&3)<<8 \| d4` | 0 |
| `60–6F` | 1 | 2 | `c&0xF` | 0 |
| `70–77` | 3 | `(c&7) + (d4&0x80 ? 12 : 4)` | `(d4&0x7F)<<8 \| d5` | 0 |
| `78–7F` | 4 | `((c&7)<<8 \| d4) + 5` | `d5<<8 \| d6` | 0 |
| `80–BF` | 2 | `((c>>2)&3)+3` | `(c&3)<<8 \| d4` | `((c>>4)&3)+1` |
| `C0–FF` | 3 | `((c&3) \| ((d4&0xC0)>>4)) + 4` | `(d4&0x3F)<<8 \| d5` | `((c>>2)&0xF)+1` |

The match is copied first, `out[p] = out[p + dist]` with the output written
downward, and then the literals, copied byte by byte downward from the source. The
loop stops when the output pointer reaches the start of the buffer.

> **Committed (2026-11-21):** `tools/shared/artgame-kernel.ts` (`parseArtDirectory`,
> `unpackArtGame`, `unpackArtGameStrict`, `loadArtVolume`), test
> `tools/shared/__tests__/artgame-kernel.test.ts`, CLI `tools/abandonedplaces/unpack.ts`
> (→ `build/cache/<game>/`: AP1 443 files / 8.7 MB, AP2 593 files / 5.9 MB; the 11 AP1
> names repeated across disks are byte-identical). AP1's directory is parsed from
> `Disk.1+0x5800` up to `0x9800`; AP2's `ap2.dir` starts with a record (no leading
> separator); AP2 section 4 (save files) has no shipped image and is skipped.
> AP2 totals: 617 shipped records in sections 0–3 (63/160/194/200). Null controls in the
> test: flipping the first control byte, or dropping the last byte (trailer shift), fails
> every sampled record. (Flipping a *literal* byte is not detectable — chk covers
> control bytes only.)

**Verification:** the port decodes **427/427 AP1 and
262/262 AP2** packed records. Each passes with `chk == 0`, all stored bytes consumed
and output length equal to the directory's unpacked size. Null controls: flipping
one byte gives `chk = 0x55`, and shifting the stream by one byte leaves input
unconsumed; both fail. `ancient` does not recognise the format ("Unknown").

## 4. Inventory by family (unpacked contents)

Sizes are unpacked. "sec" is the directory section, so the disk is sec+1.

| Family | Members | Evidence | Status |
|---|---|---|---|
| Code | `code` (sec1, HUNK 68,380), `module` (sec2, HUNK 120,104, probably the dungeon engine), `intro`/`title`/`start`/`main`/`selection`/`gameover`/`theend`/`templeruins`/`vulcan`/`crown`/`*assem` (small HUNKs; cut-scene players) | `000003F3` at +0 | standard (HUNK) |
| **Dungeon levels** | `dungeon1`/`2`/`3` (sec2, 131,072 each = **12 × 10,916-B level records** + 80 zero bytes), `level_forest1`–`8` (10,916 each) | §5 | structured-unknown |
| Wallset art, per set N = 1–11 | `wallN.M` (12,215), `blockN.M` (18,490), `doorN.M` (9,120), `gateN` (10,040), `stairsN` (42,890), `switchN` (6,550), `buttonN` (1,200), `carpetN.M` (5,595), `cupboardN` (14,470), `backgndN` (13,824 = 192×144×4 planes?), `moduleN` (21,330, unknown — geometry table?) | Headerless (leading zero rows); every member of a family has the same size | structured-unknown |
| Monsters | `monster1`–`38` (22,040 each, spread over sec2–4) | Fixed size | structured-unknown |
| Town / UI | `bpl.city0–12`, `bpl.village0/1`, `bpl.tower0/1`, `bpl.church0–2`, `bpl.graveyard` (25,606 each), `bpl.council`/`herbal`/`pub`/`smith`/`train`/`jewelry`/`shop`/`temple` (12,006 each), `bpl.panel`, `bpl.map` (204,806), `bpl.pergamen`, `bob.*`, `spr.*`, `icon0/1`, `sp0`–`sp20` (10,336), `dat.font*` | `bpl.city0` starts `0480 0014 0080 …` — a small header | structured-unknown |
| Intro/cut-scene images | `ABIC.*` / `abic.*` (77 records, sec0/1/4; many 40,064 = 64 + 40,000 = palette + 320×200×5?) | `ABIC.CHURCHDATA`/`crowndata`/`STARTDAT` = 64-B palettes stored beside the picture | hypothesis |
| Text | `ABIC.TXTTITLE` ("A Time for Heroes"), `ABIC.OLDMANTXT*`, `ABIC.STARTTXT*`, `ABIC.DEATHTXT0` | Plain ASCII once unpacked | standard |
| Music / SFX | `mdat.*` + `smpl.*` pairs (L1–L6, city1–3, outer1/2, part1.x/2.x, Temple, effect, encounter) | `TFMX-SONG ` magic: Chris Hülsbeck TFMX (libxmp/uade play it) | standard |
| Map item | `map` (640 B) | Looks like 8×8 1bpp tiles (automap glyphs) | hypothesis |

## 5. Dungeon level record (10,916 B) — **rendered**

| Offset | Size | Field | Notes |
|---|---|---|---|
| +0 | 2048 | grid | **32 × 32 big-endian words**, row-major. `0x0001` = solid wall square, `0x0000` = open. `0x4000`, `0x2000` and `0x4001` are the only other values seen across all 44 records |
| +2048 | 256 | **4 theme areas x 0x40 B** | **confirmed (2026-11-21), see section 7.** Each area = 17 words: 1-based picks into the per-family file-name lists (`backgnd`, `monster` x2, `module`, `door` x2, `carpet` x2, `cupboard`, `stairs`, `block` x2, `wall`, `switch`, `button`, `gate`, music). A level has up to 4 areas; teleports carry the destination area |
| +2304 (0x900) | 8,612 | 10 object lists | **confirmed (2026-11-21):** records of 0xA/0xE/0xC/0xC/0xA/0x10/0xA/0x40/0x20/0x14 bytes, each list ends with a `0xFFFF` word; the walk lands exactly on 10,916 for 36/36 dungeon levels (loader `module` 0x10D76) |

Evidence:
- All 44 records (36 dungeon + 8 forest) have a fully solid border (124/124 cells).
- Rendering at width 32 gives coherent corridors and rooms. Width 64 shears them.
- The wallset-id ↔ disk split holds for 36/36 dungeon levels.

**Wall model:** type-derived (solid squares, like Dungeon Master). A face is a wall
when the neighbouring square is solid. The `0x4000` cells line room edges and pillar
rows (the `H` runs in renders), so they are probably a per-square decoration or
feature flag (hypothesis).

### Paths tried
| Approach | Result | Why it failed / status |
|---|---|---|
| Word grid at width 64 | Two half-mazes per line | Wrong width; 32 is right |

> **Correction (2026-11-21):** the row "+2048 wallset id" above was a misreading of the first word of the 256-byte
> theme-area header; the hypothesis "second word looks like a start position" is wrong too (the words at +2048 are
> file picks, not coordinates). Section 7 holds the confirmed layout. The cell value set is confirmed as
> `0x0001` solid / `0x2000` illusory / `0x4000` monster-only barrier (the loader masks every stored cell with
> `0x6001`, `module` 0x11290).

## 6. First-person renderer — superseded by section 7

The art is prepared per wallset, per depth and per side (`wallN.1–.4`, `blockN.1–.3`,
`doorN.1/.2`, `carpetN.1/.2`, plus single-file `gateN`/`stairsN`/`switchN`/`buttonN`/
`cupboardN`), over a `backgndN` 192×144 backdrop. AP1 files carry **no geometry
header**, so the slot positions must come from code (`module`) or from the
21,330-byte `moduleN` files. The working assumption is a **slot table** (pre-drawn
bitmaps blitted at fixed positions, like Black Crypt/DM), by analogy with AP2, whose
`.def` files carry the geometry explicitly. Confidence: medium-low until the `module`
reader is traced.

## Open families — paths tried (empty until game-re works them)

| Family | Approach | Result | Notes |
|---|---|---|---|
| wallset art geometry | — | — | |
| `bpl.*` header | — | — | |
| `ABIC.*` pictures | — | — | |
| palettes | — | — | |


## 7. Dungeon renderer (2026-11-21) — from disassembly of `module`

Offsets are **hunk offsets in `module`** (= unpacked file offset − 0x20; absolute operands equal hunk offsets).
Disassembly = r2 linear sweep of the flat image (scratch only). Extractor
`tools/abandonedplaces/amiga/export-walker.ts`, port `view-model.ts`, view `tools/walker/games-abandonedplaces.ts`.
`module` is the dungeon engine (the file names it loads sit at +0x11CE6..+0x12730; lists at 0x11C22 simple /
0x11CE6 themed: `(name-list ptr, destination variable)`).

### 7.1 Theme loading — **confirmed** (structure)
Loader `0x1150A`: per area (d4 = 0..3) reads the 17-word header words in the order of the table at `0x11CE6`:
backgnd, monster1, monster2, **module**, door1, door2, carpet1, carpet2, cupboard, stairs, block1, block2, wall,
switch, button, gate; word 17 picks the music pair. Value = 1-based index into the name list (`word-1`).
`moduleN`/`backgndN` file number = the word (lists are in numeric order).

### 7.2 Art formats — **confirmed** (renders; pieces self-consistent)
| File | Format |
|---|---|
| `moduleN` (21,330 B) | **25 wall pieces**, geometry table in `module`: width bytes/height words at `0xD5DE` (25 x `w,h`), screen x / y at `0xD642` (y gets +4 at draw, 0xD5D4), source offset longs at `0xD6A6`. Each piece = 4 colour planes then 1 mask plane, `w*h` bytes each (blitter 0xD740: minterm 0x0FCA, A = mask, B = planes). The pieces tile the file **exactly** (last ends at 21,330; three pieces share offsets 16570 / 19330). |
| `backgndN` (13,824 B) | **two** 144x96 4-plane images (6,912 B each, plane stride 1,728, 18 B/row): ceiling + floor perspective. Blit 0xDDE4 to screen (32,4); half chosen by table `0xDE96[(x&1)+2*(y&1)+4*facing]` = `((x^y)&1) ^ (facing&1)`. |
| other wall-set files | `wallN.M`/`blockN.M`/`doorN.M`/`stairsN`/`gateN`/`switchN`/`buttonN`/`carpetN.M`/`cupboardN`: object art, cut by the tables of section 8 (`wallN.M` is NOT the wall) |

Screen = 320x198, 5 planes (plane stride 7,920). View window (32,4)-(176,100): `display1` (4 planes, 31,680 B) shows it empty.
**Palette** (confirmed): one 16-colour table for all sets, the final step of the fade table at `0xDBE4` (16 colours x 16
steps; fade-in routine 0xDBC0 runs steps 0..15): `000 cff 9bb 687 344 520 0d0 080 ff0 f80 465 c02 830 0cf 00f b50`
(Amiga 12-bit). Colours 17..31 (sprites / 5th plane) are the copper-list constants at `0x101A2` and agree on 12 of 15 entries.
Indices 5/8/15 differ between the two tables (`520`/`ff0`/`b50` vs `000`/`dd0`/`d50`); which applies to the 5th plane is untested.

### 7.3 View — **confirmed** (reader) / **rendered** (pixels)
Entry `0xAE3A` (called from the main loop at 0x31C). View = 4 rows x (7,5,3,3) cells = 18 cells; per-facing (dx,dy) signed-byte
tables via pointer table `0xAF54` (facing 0 = north = -y, 1 = east): row -3 x -3..3, row -2 x -2..2, row -1 x -1..1, row 0 x -1..1.
Draw list `0xAFF4`: 41 entries of 2 bytes, far -> near. `byte0 < 0x80`: `(piece, cell-index 1..18)` — piece drawn when the
cell word is solid (`bit0`) or illusory (`bit13` = 0x2000, skipped when flag `0x8ED8` is set); `byte0 = 0xFF`: an *object group*
entry (calls the handler table `0xB046`: wall-mounted objects, doors, monsters, items — not decoded). There are no mirrored pieces:
left and right walls are separate pieces. Out-of-map cells read as 0.
Cell address `0x5DA4`: `base + (y*32 + x)*2` (32 x 32 words). Movement (`0x5C0C`): blocked by runtime flags solid (word bit 0) and
monster (bit 3); bit 7 = teleport record, bit 4 = closed door (`list6.state & 7 < 2`). `0x2000` and `0x4000` do **not** block the
party; monsters are blocked by `0x4000` always and by `0x2000` unless the monster flag `0x16(a0)&0x10` (0x6890).
Move tables `0xAD62/72/82/92` = forward / strafe right / back / strafe left, `(dx,dy)` per facing N,E,S,W; turn left = facing-1 (0x5BC0).
Pose variables: x `0x1072E`, y `0x10730`, facing `0x10732`.

### 7.4 Object lists (level +0x900) — partly decoded
| List | Record | Runtime flag set (0x112A0..) | Notes |
|---|---|---|---|
| 0 | 0xA | low byte bit 6 | wall-mounted objects (`x@2 y@4 side@6 slot@7`), art from `item` (54 x 1,330 B) via table `0xB349` |
| 1 | 0xE | low bit 5 | ? |
| 2 | 0xC | high bit 1 | ? |
| 3 | 0xC | high bit 0 | draws via 0xB1F8 only on solid cells |
| 4 | 0xA | high bit 2 | ? |
| 5 | 0x10 | low bit 2 | ? |
| 6 | 0xA | low bit 4 | **doors**: `type,x,y,orient,state` (closed when `state&7 < 2`, moving party is blocked) |
| 7 | 0x40 | low bit 7 | **teleports / events**: types 5/6 = `x@2 y@4 side@6 dest x@8 y@10 facing@12 (4 = keep) area@14 level@16 (0 = same, -1 = leave dungeon)` (loader 0x5C7A); types 1-4/7 = other triggers |
| 8 | 0x20 | low bit 3 | monsters (block movement) |
| 9 | 0x14 | high bit 3 | ? |

Verification: 146/146 teleport source cells are open; 110/122 destinations are open on the *same* level and, for the 24
cross-level records, `level-1` lands on an open cell 23/24 times (null control: `level` as index 7/24). One shipped record
(dungeon1 level 6 -> 5, dest 26,18) lands on a wall.
The dungeon entrance is level 1's `level = -1` record: dest (2,25) facing 0, area 0 (used as the start pose; hypothesis).

> **Correction (2026-12-25):** a `level = -1` record is a way **out** (0x5CE6 saves the level and leaves the engine with
> `trap #0`). Its destination words are (0,0) in 25 of the 26 such records, so they are not arrival squares. Arrival
> squares of a new visit come from the outer program's entry table, section 8.4.

### 7.5 Paths tried
| Approach | Result | Why |
|---|---|---|
| `wallN.M` as the wall art | Wrong | The `0xC41A` table indexes var `0x1DC` (wall file) from the *object* draw (type 6, `8(a3)` 0/1): it is an on-wall decoration bank; the walls are `moduleN` |
| `icons` bank 0x81 as palette | Wrong | Sprite data (0x102AC copies 4 sprite sets); palette is the fade table at 0xDBE4 |
| Window 192x144 (from `backgndN` size guess) | Wrong | 144x96 at (32,4): backdrop blit BLTSIZE 0x1809 + `display1` layout |


## 8. Object layers (2026-12-25) - confirmed

Oracle: the game's own routines under Unicorn (`tools/abandonedplaces/amiga/oracle/harness.py`: `module` loaded at
address 0, `trap #2` file loads served from the unpacked files, blitter writes executed in Python). Port:
`tools/abandonedplaces/amiga/draw.ts`; all art positions, sizes and frame offsets are read at run time from data ranges
cut out of the user's `module`. `oracle/view.py` wrote 1,302 cases (shipped levels, and synthetic rooms filled with
shipped records and patched state bytes): the TypeScript view window equals the game's in 1,302/1,302; the same scenes
turned by one facing match in under 10% (`__tests__/draw.test.ts`).

### 8.1 Draw order
Draw-list entries with bit 7 set are object groups. The second byte is the group (1..16), table `0xAF3E` gives its view
cell. For each group the table at `0xB046` (entries `u16 cell-bit, u32 handler`, bit 0x20 = always, ends 0xFFFF) runs:
list 5, list 3, list 9, list 0 (collect), list 2 (collect), list 1 (collect), list 8 (collect), then the items and
effects layer by layer with a monster between layers, then doors, list 7, list 4, list 3 again.
After the 41 entries 0xDF32 lays two frame strips of `display.border` over the left and right 16 pixels of the window.

### 8.2 The ten lists (record = `type.w, x.w, y.w, ...`; type 0 = empty slot)

| List | Bytes | Cell bit | Drawn from (area file) | Record bytes used by the renderer | Shipped types |
|---|---|---|---|---|---|
| 0 | 0xA | 6 | `item` (54 sets x 1,330 B; set = `0xB349[type]`) | 6 = corner, 7 = place in the pile (0 = not drawn) | 49 values |
| 1 | 0xE | 5 | `item`, higher positions (`0xBB9E`) | 6 = corner | none |
| 2 | 0xC | 9 | `spell` | 6 = corner, 7 = direction of type 10 | none |
| 3 | 0xC | 8 | 1 `fire1/2` (animated), 2 `ground1`, 3 `ground2`, 4 `pit` | - | 1-4 |
| 4 | 0xA | 10 | `explosion1/2` | - | none |
| 5 | 0x10 | 2 | 1 `carpetN.1` or `.2` (random frame), 2 `carpetN.2`, 3 `cupboardN` (with the items of words 8 and 12), 4 `picture` + `kepek` (word 8) | 6 = side, 7 | 1-4 |
| 6 | 0xA | 4 | doors: frame `gateN`, leaves `doorN.1/.2` | word 6 = leaf type, 8 = orientation, 9 = state (low 3 bits; 4 = open) | 1 |
| 7 | 0x40 | 7 | 1 `web`, 2 `blockN.1`, 3 `blockN.2`, 4 `chest`, 5 and 6 `stairsN`, 7 `wallN.M` | word 6 = side, word 8 = chest open / wall variant | 1-7 |
| 8 | 0x20 | 3 | monsters `monster A/B` of the area (type 1/2) | 6 = square quarter, 7 = facing, 8 = special pose, 0x13 = animation step, 0x15 = veil (1-4 dithered by `death`, 5 invisible) | 1, 2 |
| 9 | 0x14 | 11 | 1, 2 `switchN` on a wall; 4, 5 `buttonN` beside a door | 6 = side, 9 = picture (0 = none), 10 = pressed | 1-6 (3 and 6 are not drawn) |

Object names are from the file each routine reads. Two quirks of the original are kept by the port: list 7 draws only the
first record on a square; in list 0 a record with no pile place leaves the screen position in the registers that held x,y
(0xB1C0 branches past the reload), so later records on that square are not drawn.

### 8.3 Art formats - confirmed
Every object piece is 4 colour planes then 1 mask plane, `w` bytes x `h` rows each (blit 0xD740). 0xD962 mirrors it.
- `monsterN` (22,040 B): 22 frames, offsets `0xB8FE`, shape `0xBFA0`, sizes `0xBFB6`; they cover the file with no gap.
- `item`: six sizes per item (`0xB2C8` offsets, `0xBEA0` sizes) covering 1,330 bytes exactly.
- `gateN` (10,040 B): 14 door-frame pictures (`0xD228`, sizes `0xD260`) covering it exactly.
- Door leaves of the side views (positions of kind 3/4 in `0xD506`) are 2-byte columns cut from a 7-byte-wide picture.

Atlases: `export-sprites.ts` (38 monsters and the items).

### 8.4 Movement and entry
- Party step test (0x5C0C): rock (bit 0) and a monster (cell bit 3) block. A square with a list 7 record is entered only
  through a type 5/6 record (the teleport). A door (cell bit 4) blocks while state < 2. Confirmed from the code.
- Teleport (types 5/6): words 8, 10 = arrival x, y; 12 = facing (4 = keep); 14 = area; 16 = level (1-based, 0 = same,
  negative = leave the dungeon). Arrival on another level is therefore the game's rule, not a guess.
- Entry table of the outer program `code` (hunk `0x35DC`, routine 0x357A): 21 records of 8 words, loaded into d0..d7 before
  the engine is entered: d0 = level, d1 = area, d2, d3 = x, y, d4 = facing. 17 entries stand on the square next to an exit
  record of their own level, facing away from it; with the facing reversed almost none do. Which of the three dungeon files
  an entry uses, and the entry of the four unmatched records, is not traced.

## 9. Movement and triggers (2026-12-25) — **confirmed**

Port: `tools/abandonedplaces/amiga/world.ts`. Oracle: `amiga/oracle/world.py` runs the game's button handlers,
frame routines and click handlers; 1,249 scripts over all 36 levels, 42,752 commands, the whole state (pose,
level, grid, ten lists, held item) equal after every command (`__tests__/world.test.ts`; a shifted key table
diverges). Offsets are hunk offsets in `module`.

- **Buttons** (table 0xA4A): turn left 0x5BC0, forward 0x5B3C, turn right 0x5BE4, left 0x5B72, back 0x5B60,
  right 0x5B4E. A successful step sets cell bit 1 on the new square and clears it on the old.
- **Step test** 0x5C0C: rock (bit 0) and monster (bit 3) block. Bit 7: a list 7 record of type 5 or 6 is a
  teleport / stairway: words +8/+10 destination, +12 facing (4 = keep), +14 area, +16 level (0 = same,
  negative = leave the dungeon, refused while something is in hand); any other type blocks. Bit 4: a list 6
  door admits from state 2 (byte 9 bits 0-2).
- **Frame:** doors (0x8004: byte 8 bit 1 = opening, state one step per frame 0..4), list 7 types 1-3 count word
  +6 down and vanish with cell bit 7 (0x916E), the plaque in front (list 7 type 4, 0x7246), switches (0x74BE).
  Switches and plates are looked at again only after a button or an action.
- **List 9** (+0 type, +2 x, +4 y, +6 facing, +7 one-shot, +8 action, +9 argument, +10 picture flip, +12 x, +14 y,
  +16 lock or payload, +18 area): 1 wall switch, 2 keyed switch (both on the party's square, facing), 3 floor
  plate (on entry, latched), 4 keyhole and 5 button (on the square in front, door), 6 wall launcher.
  Plate actions (0x7704): 0 toggle wall, 1 toggle door, 2 toggle monster barrier, 3 remove the square's list 7
  records, 4 send the party, 5 launch a missile, 6 message, 7/8 turn the party, 9-12 effects on the characters
  (their character writes are not ported). Switch actions (0x76D4): 0 wall, 1 door, 2 barrier, 3 remove, 4 send;
  keyed (0x76F0): 0 wall, 1 door, 2 send. The remaining entries of the three tables are integrity checks and are
  not ported.
- **Locks:** the word is a number into a table at 0x7330 giving the item code that opens it (word 0x604C).
- **Game's own slip:** "remove" walks list 7 in steps of 10 bytes although its records are 64 (0x7AD2).
- **Level change** (0x10D76): the level left is written back into its record: grid words keep only rock,
  illusory wall and barrier (mask 0x6001, 0x11286); item lists are regrouped by the class table 0x1613E; lists 3
  and 7 move running timers to the end and drop other types (0x10DC2). List slots per level: 192, 16, 32, 128,
  16, 56, 32, 72, 24, 64 (0x10D88).

- **Floor items** (click places 0x5DC4 / 0x5DD6 ahead, 0x5DE8 / 0x5DFA underfoot): list 0 record = word item
  code (0 = free), x, y, byte quarter, byte height in the pile, word payload. The quarter for a place and facing
  is in the table at 0x5E1C. An empty hand takes the top of that quarter (0x5EDC); a full one adds to it
  (0x5F48), at most 19 per quarter, then the next; an open hole (list 3 type 3 under grid bit 8) passes the item
  to words +6/+8. Cell byte 1 bit 6 says the square has items. Ahead, nothing is put into rock or a door square.
- **Wall niche** (list 5 type 3, 0x7342): in the wall face the party looks at; byte 7 = open, two places at +8
  and +12 (item, payload), swapped with the hand (0x7418 / 0x7464); it shuts when the party moves.

### 9.1 New game start (**code**)
A new game does not start in a dungeon: the outer program starts on the world map, and a dungeon is entered
when the party reaches a location (`code` +0x47C4 -> +0x350E -> +0x357A, the entry table at +0x35DC: level,
area, x, y, facing). The dungeon file (`dungeon1..3`) is named by `main`, not by `code`. The module stores its
entry registers d0..d4 as level, area, x, y, facing (+0x000D4).

## 10. Item and character records (2026-12-25) — **confirmed**

Port: `tools/abandonedplaces/amiga/records.ts`; vectors `oracle/records.py` (600 made-up characters; place
clicks and derived values equal; weight table shifted by a word -> differs). All offsets are hunk offsets in
`module`.

**Items.** Code 1..140 (0 = nothing). Seven word tables of 141 entries lie back to back and end where the next
begins: 0x15988 base damage, 0x15AA2 random damage mask, 0x15BBC added to the attack roll, 0x15CD6 recovery,
0x15DF0 mask of classes that may attack with it (bit 0 mage, 1 cleric, 2 fighter), 0x15F0A weight, 0x16024
(no reader found). Then 0x1613E one class byte per code (regrouping of item lists) and 0x161CC one name pointer
per code (names end with 0xFF, all fit the game's 30-byte line). The routine for an attack comes from a table
of 141 longs at 0x40FA (0 = none). Code 0x8C is money: its payload word is the amount, 16 to a weight unit.

**Characters** are parallel arrays, each behind a table of four pointers (by member index):

| Pointer table | Field |
|---|---|
| 0x103EE | sixteen item places of 4 bytes (code, payload); places 0, 1 take only the codes listed at 0x10D59, 0x10D52; 2, 3 are the hands |
| 0x103FE / 0x1040E | name (12 bytes) / class word |
| 0x1041E / 0x1042E | max / current hit points; 0x1043E / 0x1044E a second pool |
| 0x1045E / 0x1053E | two more worn items |
| 0x1047E / 0x1048E / 0x1049E | carrying limit / weight carried / money |
| 0x104BE | experience (long) |
| 0x104CE / 0x104DE / 0x104EE | three ability scores (indices into bonus tables) |
| 0x1055E / 0x1056E / 0x1058E | hit bonus / defence / damage bonus |
| 0x1057E | recovery added to each attack |
| 0x105AE / 0x105BE | resistance (0..15) / overloaded |
| 0x1051E / 0x105EE | busy timer per hand / hurt display (timer, amount) |

The party order is four words at 0x10734 (position -> member), 0x10834 gives each member's place in the
marching square. The derived values (0x3414) are byte sums of bonus tables 0x10BCC..0x10D7F over the scores,
the items in places 0 and 1 and the two extra items, plus two timed blessings (0x8ED2, 0x8ED4) that reach one
member each. Weight (0x3990) sums the places, the extra items (not item 0x4F) and money / 16; at or above the
limit (+200 with 0x8ED6) recovery grows by 0x30; 0x8EDA halves recovery. An item put into place 2 keeps
working; taking place 2 turns codes 0x25 -> 0x24 and 0x27 -> 0x26.

## 11. Fight routines (2026-12-25)

Port: `tools/abandonedplaces/amiga/fight.ts`; vectors `oracle/fight.py` (1,500 made-up fights, monsters, party
and random counter equal; another random table -> differs). **confirmed** for what is listed.

- **Random** 0xE1BA: a 256-byte table at 0xE1EE read backwards by a counter (0xE1EC).
- **Monsters** are list 8 (32 bytes): word type, x, y, byte 6 quarter, byte 8 flags, byte 11 defence (signed),
  word 12 hit points, byte 14 resistance, byte 15 alive, byte 23 experience per point of damage.
- **Melee** (0x400E -> 0x432E): the hand must be free of its timer and the class bit set. Roll = item's attack
  value + rnd&7 + hit bonus. The table 0x409A (party position, marching place) says whether a comrade stands
  ahead: then the roll must exceed his defence and he takes mask&rnd + base + damage bonus. Otherwise the
  square and quarter ahead come from 0x40AA / 0x40CA; with no monster in that quarter the neighbouring one is
  tried once. The roll must exceed byte 11. A blow larger than the remaining hit points clears the live bytes
  (the hit point word keeps its value) and counts only that word; experience += counted damage x byte 23.
- **Explosion / missile hit** (0x8CDC): every live monster of the quarter, and the party if it stands there,
  halves the damage unless rnd&15 exceeds its resistance.
- **Located, not ported:** other attack kinds (0x462C, 0x47B6, 0x485C, 0x49AC, 0x4B0E, 0x4BFC, 0x4BFE, 0x4F1E,
  0x5012, 0x5020 per the table at 0x40FA), monster movement and timers (0x621A), monster attacks (handlers
  calling 0x8AD6 around 0x8690..0x926A), missile flight (0x8088).

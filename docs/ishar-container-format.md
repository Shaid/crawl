# Ishar-engine resource container format (Silmarils, 1990-1994)

Shared by all four titles investigated in this pass: **Crystals of Arborea**
(1990, `data/crystalsofarborea/amiga/*.CO`), **Ishar: Legend of the Fortress**
(1992, `data/ishar/amigaaga/*.DO`), **Ishar 2: Messengers of Doom** (1993,
`data/ishar2/amigaaga/*.DO`), and **Ishar 3: The Seven Gates of Infinity**
(1994, `data/ishar3/amigaaga/*.DO`). Crack the container once, document it
here; per-game specifics (file catalog, individual resource semantics) live
in each game's own `docs/<game>/<platform>/data-structure.md`.

The container/compression layer (§2) is now confirmed via real open-source
prior art for this exact engine (Silmarils' "ALIS" engine family):
`github.com/maestun/silm-depack` and `github.com/maestun/alis` (both MIT).
Everything past the container layer (per-title resource semantics, the
overworld/dungeon-view question) remains a from-scratch investigation —
no prior-art tool or fan documentation covers Ishar's *content* formats.

## Review — 2026-11-13 `re-codebreaker` gap audit (read first)

An adversarial pass over this doc, `ishar-sprite-format.md`, `docs/ishar/TODO.md`
and the `tools/shared/ishar-*`/`alis-*` code, checked against the
`maestun/alis` reference source (commit `31b1811`, 2026-10-23). Probes were
scratch-only. Inline corrections elsewhere are marked "2026-11-13".

1. **HIGH — grid lookups are transposed in all three Ishar first-person
   renderers.** Reference: `tabchar()` (`alis.c:2073`) computes
   `base + D7 + stride*pop`, and `omaintc` = `(s8)xread8(tabchar(basemain+off))`
   (`opernames.c:479`) — D7 (the accumulator, `direct`) is the **column**, the
   popped value is the **row**. Code: `readGrid` uses `x = pop(); y = direct;
   grid.read(buf, x, y)` → `terrain[gy*width + gx]`, putting the popped value
   on the column (`ishar-firstperson.ts:134-140`, `ishar2-firstperson.ts`,
   `ishar3-firstperson.ts`, callers `games-ishar.ts:495`,
   `firstperson-preview.ts:44`). The scripts' own clamps fix the axes: Ishar 1
   `FORET.bin` clamps `0x137c` by `54-v-1` (row count, `+0xdd`/`+0xf2`) and
   `0x137d` by `90-v-1` (stride, `+0x1d8`/`+0x1ed`), so `0x137c` = Y and
   `0x137d` = X — `ISHAR1_GLOBALS` names them backwards (§9.1's own GERDEP
   formula `grid[v(0x3fd0)*90 + v(0x137d)]` agrees `0x137d` is the column).
   Ishar 2 `FORET1`: `0x2ab4` bounded by 90 (rows), `0x2ab5` by 60 (stride) —
   names swapped the same way. Ishar 3 `FORET`: `0x257` bounded by 82 (rows),
   `0x14b6` by 57 — names right, read still transposed. **Effect:** in Ishar
   1/2 the double swap reads the right cells but puts the script's clamps and
   facing slots on the wrong axis — walker facing f behaves as real slot 3−f,
   placements' lateral positions are roughly mirrored, and facings 0/2 see
   only 165 of 381 cells. In Ishar 3 the wrong cells are read: (20,70) gives
   0 placements (794/794 reads return 0) vs 640 under reference indexing;
   (40,70) 0 vs 412; (20,10) 1,042 vs 1,376. The "hand-verified" `facing+1`
   mapping was checked inside the transposed frame and must be re-derived.
   Crystals' 2-pop formula already matches `tabchar`. TODO:
   `ishar-grid-index-transpose`.
2. **HIGH/MED — sprites are centre-anchored, not base-anchored.** Reference
   (v<60, `image.c:~3105-3126`): `anchorx = newl>>1`, `anchory = newh>>1`,
   `newy = tmpdepy - anchory`. `compositeFrame` uses `dstY = pixelY - height`,
   drawing every sprite and the backdrop ~h/2 too high. Fix:
   `dstX = pixelX - ((w-1)>>1)`, `dstY = pixelY - ((h-1)>>1)`. The rest of the
   projection checks out: Ishar 1's `cdefsc` block (`MAIN.bin+0x18`) gives
   numelem `0x40`, so `scalaire()` reduces to `screenY = y*k - z` with
   `k = config[0x1e] = 0`, `credon_off = 0`, `creducing = config[0x17] = 0xff`
   (no perspective divide) — note the module doc cites `config[0x18]` for
   creducing; that byte is redmax (also `0xff`), right only by coincidence.
   TODO: `ishar-sprite-anchor`.
3. **MED — Ishar 1's world palette (FOND slot 8) is not the one the code
   demonstrably loads.** No `cpalette` and no `cput` reaches FOND slot 8
   (FOND's only placements are `cputnat` idx 6/7). `FRISE.bin+0xeb` does a
   literal `cpalette(40)`; that 256-colour table is byte-identical to `GERDEP`
   slot 12 and differs from FOND slot 8 in exactly entries 81–86 — FOND's own
   backdrop ground bank (palOffset 80, 2,579 px at 81–86). So the shipped
   `foret-color.png` ground is probably wrong (FRISE40 = olive/grey-green,
   FOND8 = saturated). `GEREN.bin` issues `cpalette` 14–17 (variants differing
   from FOND in 87–105 entries) — palettes look location/time-dependent. The
   reference also applies a palette when a `0xFE` resource is `cput`
   (`image.c:1582`, `picture_v10:1439`). The "0 false positives" `0xFE` claim
   has an apparent exception: one slot each in Ishar 2/3 with
   `colors=0 b2=2 b3=68`. `ishar-palette.ts` calls Crystals `EPlatformAmigaAGA`;
   it is `EPlatformAmiga` (`.CO`, `platform.c:41`) — harmless, all 41 Crystals
   palettes use the 16-colour path. TODO: `ishar1-palette-provenance`.
4. **Resolved — header byte 21 is not a subtype byte.** Old-format header
   (`script.c:845-850`): `+18 w_unknown5` (0x20), `+20 vram_alloc_sz` (u16),
   `+22 w_unknown7`; byte 21 is the low byte of the script's local-variable RAM
   size. Check: highest referenced local offset ≤ `vram_alloc_sz` in Ishar 1
   89/89 and Ishar 2 130/130; null controls (+18 or +22) give 35/89 and 40/130
   violations. The rest of §6's "shared scene header" is just the ALIS script
   header (id, unknown01/02 = 0x1c, code_loc 0x0016, ret_offset, dw3,
   dw4 = dirOff); `0x47` in the DJ files means more locals. §6's reading as
   evidence of a scene-descriptor format is superseded. Closes
   `ishar-scene-header-subtype-byte`.
5. **MED — Ishar 2 view window may be 13 px low.** Its `cdefsc` gives
   newx 0, **newy 13**, w 255, h 112, cy 78; the reference adds cx/cy to the
   projected position and clips to `newx..newx+w` (`image.c:4422`), so cy is
   probably absolute screen coordinates while the code treats horizonY 78 as
   window-relative. Blit not traced. TODO: `ishar2-view-window-offset`.
6. **LOW — doc/code contradictions.** §2.3: Ishar 2's only `0x81` file is
   `LIONMAN5.DO` (its `MAIN.DO` is `0xA1`; census 97+1 / 136+1 / 136 / 36+6).
   §3's "Ishar 2/3 MAIN.DO show no strings — open" is explained by `0xA1`.
   §2.5/`silmarils-unpack.ts`: Amiga interlace is bit `0x40` (`unpack.c:417`),
   not `0x80` (harmless — no `0x80` file observed). §7 still says the palette
   "remains open". `fillPlaceholderSkyGround`'s comment says no palette is
   recovered. Counts disagree: Crystals 31/36 files & 905 sprites (sprite §4)
   vs 931 (§5) vs 33/42 & 931 on disk; Ishar 1 74/74 atlases vs 75 manifest
   entries.
7. **Unknowns with no TODO row.** Walkability is `isBlocked` (value < 0), a
   hypothesis (GERDEP's real movement test at `+0x9a5` not in the reached
   CFG). One screen config for every placement, where the reference keys it
   per sprite (`elemsprvar->screen_id`; FOND `cputnat` numelem 1/0, GERDEP
   14/15). The interpreter drops writes to main globals and defaults unwritten
   ones to 0 (Crystals `0x2b3c`, Ishar 1 palette global `omainb(0x21)` depend
   on this). `cswitch2` sets D7 to `2*index` in our interpreter where the
   reference doesn't keep it; no s16 truncation of switch values. Ishar 3
   `partyY = 0x257` sits just below the grid's `cdim` at `0x260` — plausible,
   recheck. TODO: `ishar-walkability-rule`.

**Re-verified and holding:** game IDs (`val3*val4` = 0xb71b00/0xec82e0/
0x15b2330/0x6ddd00, 4/4 vs `platform.h`); stored/0x81/0xA1 header handling vs
`unpack.c:375-419`/`script.c:1582-1630`; `cswitch1`/`cswitch2` vs
`opcodes.c:819-873` incl. TEMPLE [10,16]; Crystals `direct + 2*p1 + 114*p2`
vs `cdim`+`tabchar`; v20 `adresdes`; RGB12 `<<4`; Ishar 1/2 `cdefsc`
cx/cy/w/h (127/86/255/125, 127/78/255/112).

**Owner checks from memory:** do outdoor trees/buildings sit *on* the
horizon or straddle it? Ishar 1 grass olive or saturated green? does the
palette change in caves/temples or at dusk? a ~13 px UI strip above Ishar 2's
3D window? what blocks walking (forest/mountain/coast/sea)? is the map
north-up, and does turning right go clockwise on it?

## 2026-11-13 follow-up — audit findings worked through (read with the Review above)

Status per audit finding; evidence scripts are scratch probes, but the core
invariants are now a committed test
(`tools/walker/__tests__/ishar-grid-orientation.test.ts`).

**Finding 1 (grid transpose) — FIXED, and the walker frame is now the
transpose of storage.** All three Ishar renderers read `count=1` grids as
`row = pop()`, `col = direct` (shared `readStorageGrid()` in
`tools/shared/ishar-firstperson.ts`). Two further results came out of
re-deriving the facings:

- *Interpreter operand-order bug (`alis-interp.ts`).* Every binary opername
  computes `D6 OP D7` after copying the accumulator into D6, but `opile`
  itself does `D7 = D6; D6 = pop` (`opernames.c:617`), so `acc OP[opile]`
  is really `popped OP acc`. Our interpreter computed `acc OP popped`. The
  only non-commutative case in the shipped location scripts is the four
  `osup[opile]` view-edge clamps per script (e.g. Ishar 1 `FORET.bin+0xdd`
  `v39 > 54 - Y - 1`), which therefore tested the wrong way round and left
  one lateral scan bound at the full distance to the region edge — the
  "residual, source-confirmed quirk" `ishar3-firstperson.ts` used to
  describe. Fixed (`applyUnaryStep`). Before: Ishar 1 FORET facing 1 read
  183 cells spanning rows −6…+26; after: 48 cells, a symmetric 6-deep
  wedge (rows −6…+6, mean lateral offset exactly 0). Every facing of all
  9 Ishar 1/2/3 location scripts now scans a symmetric wedge (the committed
  test asserts mean lateral = 0 and |lateral| ≤ 7).
- *Facing tables, re-derived by execution, not grep.* For raw facing
  values −3…4 each script's own facing `cswitch2` was executed and every
  cell read recorded. Ishar 1 (`0x137e`, all 5 scripts) and Ishar 2
  (`0x2ab6`, both): raw 1/2/3/4 scan −column/+row/+column/−row; 0 and
  out-of-range read nothing. Ishar 3 (`0x14b7`, FORET/JUNGLE): raw
  1/2/−1/−2 scan −column/+row/+column/−row; 0/3/4/−3 read nothing.
- *Handedness → orientation.* With a single non-zero cell planted two
  cells to one side of the wedge, drawing storage naively (columns across,
  rows down) puts the display-LEFT cell on screen-RIGHT, for every facing
  of every title tested (Ishar 1 FORET/VILLAGE 4/4 facings, PLAINE 3/3,
  Ishar 2 FORET1 4/4, Ishar 3 FORET 4/4) — i.e. the naive top-down view is a mirror
  image of the 3D view. The reference projection does not flip x
  (`deptopix()`: `newx = depx - depx_scene + cx - anchorx`). So geography
  is a transpose (or a rotation of one) of storage. The in-game map
  pictures pick the transpose: Ishar 1 `MAP.DO` shows five tall lands with
  the round labyrinths at the BOTTOM of lands 3/4, matching transposed
  `CONT3`/`CONT4`; Ishar 2 `MAP.DO` island 1 (town crossroads top-left,
  sea inlet from the top, forest right, dock bottom-left) matches
  transposed `CONT1` and not its vertical flip. Ishar 3's `Koren-Bahnir`
  map comparison was inconclusive; the transpose is assumed by family
  consistency.
- *Resulting convention.* Walker/renderer `partyX` = storage ROW
  (east-west), `partyY` = storage COLUMN (north-south, increasing south);
  N = −column. Ishar 1/2: raw facing = `facing + 1` (the old value, now
  justified in the correct frame); Ishar 3: `[1, 2, −1, −2]` (was
  `[−2, −1, 2, 1]`). Globals renamed by storage role: `partyRow`/`partyCol`
  = `0x137c`/`0x137d` (Ishar 1), `0x2ab4`/`0x2ab5` (Ishar 2),
  `0x257`/`0x14b6` (Ishar 3). Note this means the audit's suggested names
  ("`0x137d` = X") hold in storage terms but not geographically.
  `tools/walker/games-ishar.ts` transposes each region at load; the
  top-down view now matches the map pictures.
- *Regression:* Ishar 3 FORET at row 70 / column 20: 0 → 44–51 location
  placements per facing (189 over N/E/S/W, plus FFORET's 2 backdrop leaves
  each); row 70 / column 40: 0 → 40–50. The committed test asserts > 100
  over the four facings. (The audit's "~640" counted the pre-`opile`-fix
  over-wide scan.) Before/after renders of all 13 shipped locations (Ishar 1
  FORET/VILLAGE/PLAINE/RAMPART/TEMPLE, Ishar 2 FORET1/VILLE, Ishar 3
  FORET/JUNGLE, Crystals ARBRE/NPLAINE/PLAGES/CAVINT) were inspected: trees
  and buildings now stand on the ground with the backdrop filling the
  window; Ishar 3 FORET at (70,20) is a dense, coloured autumn forest.
- *Crystals:* its 2-pop formula was already right, but the `opile` fix
  changes it too — every facing of ARBRE/NPLAINE/PLAGES/CAVINT now scans the
  same symmetric 48-cell wedge (it previously ran to the region edge on one
  side). Crystals' handedness/orientation was not checked.

**Finding 2 (anchor) — FIXED.** `compositeFrame()` centre-anchors:
`dstX = px − ((w−1)>>1)`, `dstY = py − ((h−1)>>1)` (stored dims are
`w−1`/`h−1`, `image.c` `deptopix()` v<60 branch). The `creducing` field
is `config[0x17]` (0xff in Ishar 1/2/3); `config[0x18]` is redmax.
Observation, not acted on: Crystals' screen-14 `cdefsc` has
`config[0x17] = 3`, i.e. a NON-negative `creducing`, so the reference's
perspective divide may be live there (TODO `crystals-perspective-divide`).

**Finding 3 (Ishar 1 palette) — RESOLVED, shipped palette kept.** `cstop`
is a per-frame yield, not an end (`opcodes.c:1151` only clears
`running`; `alis_loop()` resumes at `pc` next frame). Our CFG walk stops
at it, which hid `FOND.bin+0x68 cpalette(8)` (second tick). Every backdrop
script loads its own palette this way; see `ishar-sprite-format.md` §5's
2026-11-13 follow-up for the full trace (FRISE 40 at UI init, GERDEP's
red-flash-then-restore sequence, Ishar 2's `0x519f` day-phase selector).
The Ishar 2/3 `0xFE` "false positive" is a real 16-colour palette.
The disassembler still treats `cstop` as terminal (fine for the
single-frame interpreter, wrong for reachability) — TODO
`ishar-cstop-yield-cfg`.

**Finding 5 (Ishar 2 view window) — FIXED.** cx/cy are added in absolute
screen coordinates and the result is clipped to the window
`newx..newx+w`, `newy..newy+h` (`image.c:4422`); `cdefsc` byte layout
per `screen.h` (`config[k]` → `scridx+6+k`: cx `[4:6]`, cy `[6:8]`,
newx `[8:10]`, newy `[0xa:0xc]`, w `[0xc:0xe]`, h `[0xe:0x10]`). Ishar 2
and 3 (byte-identical blocks): newy 13, cy 78 → window-relative horizon
65. Ishar 1: newy 0, unchanged. `ISHAR2_GAME_SCREEN`/`ISHAR3_GAME_SCREEN`
now use `horizonY: 78 − 13`.

**Finding 6 (doc/code contradictions) — FIXED.** §2.3 census re-counted
from the files (Ishar 2's `0x81` file is `LIONMAN5.DO`); §3's Ishar 2/3
MAIN note resolved; §7 counts and palette status updated;
`silmarils-unpack.ts` selects the old codec's interlace by bit `0x40`
(regression: 413/413 corpus files unpack byte-identical to the cached
output); `fillPlaceholderSkyGround`'s comment corrected; Crystals counts
in `ishar-sprite-format.md` §4 are 33/42 files, 931 sprites. The Ishar 1
"74 atlases vs 75 manifest entries" mismatch is not a contradiction: the
manifest holds 74 sprite atlases plus `data/regions` and
`screens/foret-color` (76 entries at the time of writing).

**Finding 7 (walkability etc.) — located, not modelled.** One step of
the movement handler (Ishar 1 `GERDEP.bin`, entered by explicit entry
`+0x9a5`; one of four per-direction copies): reads the target cell
`grid[row=v(0x3fd0), col=v(0x137d)]` into `dirb(18)` and a second cell
into `dirb(19)`, calls the test subroutine `+0xc38`, and moves
(`cadd 1 → 0x137c`) only if it returns `dirb(20) == 1`. `+0xc38` first
scans the 4 party slots (an all-incapacitated guard), then at `+0xc84`
classes the target cell: `-25 ≤ v ≤ -1` or `v ∈ {-40..-43}` → a long
facing-dependent case chain (`+0xcb8`…, doors/buildings: `csend`
messages 17/14/15 to other scripts, location-type `0x1508` tests);
`v == -80` → region change (`+0x101c`: per-location-type teleport to fixed
row/col, e.g. type 1 → (17,67)); other values fall through to the default
path. So "negative = blocked" is too coarse: negatives are mostly
*interactive* cells. Modelling the chain is the remaining work
(`ishar-walkability-rule`).

## 1. Executables (disassembly oracle)

Every title ships a real AmigaOS `loadseg()`-able hunk executable, which
`file`-detection on extensionless names alone missed on the first pass (an
easy trap: these carry a `.X` or no extension that doesn't look like an
executable):

| Title | File | Size | Hunks |
|---|---|---|---|
| Ishar 1 | `data/ishar/amigaaga/T.X` | 75,200 B | CODE(13,888)+DATA(33,136)+CODE(13,724)+CODE(4,372) |
| Ishar 2 | `data/ishar2/amigaaga/T.X` | 78,320 B | same shape, NOT byte-identical to Ishar 1's (differs from byte 23) |
| Ishar 3 | `data/ishar3/amigaaga/START` | 97,072 B | (not yet parsed this pass) |
| Crystals of Arborea | `data/crystalsofarborea/amiga/T.X` | 54,420 B | (not yet parsed this pass) |

All four start with `HUNK_HEADER` (`0x000003F3`) at file offset 0 — confirmed
real hunk executables, not raw code. No `HUNK_SYMBOL` block in Ishar 1's
`T.X` (no leaked symbol names). `strings` on Ishar 1's `T.X` confirms it is
the main engine binary, not a stub loader: it contains `dos.library`,
`graphics.library`, `intuition.library`, `keyboard.device`,
`trackdisk.device`, the French error string `"erreur opensystem"`, `"Not
enough memory. Please disconnect the external drive and reboot."`, and two
direct filename references — `BLANC.SND` and `MAIN.DO`/`main.do` (both
cases present) — confirming `T.X` opens `MAIN.DO` directly by name at
startup (see §4).

**Compression/decompression: CONFIRMED, cracked and ported (§2.5)** — closed
this session. Both the `amiga-disasm` agent's live disassembly trace of
`T.X` and an independently-found open-source reference implementation
(`github.com/maestun/silm-depack`, MIT) converged on the same two codecs.

## 2. The container header — CONFIRMED (superseding the original structural read)

> **Correction:** the original pass (below, §2 as first written) derived a
> 16-byte header purely from byte-position statistics, before the codec was
> cracked. It correctly identified the class byte and the 24-bit size field,
> but mis-modeled bytes 4-15 as one flat "codec table" — they are actually
> **two distinct sub-fields** (`isMain` sentinel + a per-index bit-width
> dictionary, only present for the LZ77 codec) whose sizes differ by codec
> and by whether the file is the engine's "main" script. See §2.5 for the
> confirmed layout and the reference source it was verified against; the
> ratio/class-byte evidence in §2.1-§2.3 below is unaffected and still holds.

```
offset  0-3  u32 BE  magic       — top byte = packer kind (0x01 stored / 0x81,0x80 old RLE / 0xA1 new LZ77);
                                    low 24 bits = declared total size (header + payload)
offset  4-5  u16 BE  isMain      — 0 = this file is the engine's root/main script (MAIN.DO/MAIN.CO)
offset  6-21 16 B    vmSpecs     — present ONLY if isMain == 0 (main files carry this extra block)
offset  N    8 B     dictionary  — present ONLY for packerKind == 0xA1 (new codec); per-index bit-width table
                                    driving the LZ77 match-length/distance decode
```

`decompressedSize = (magic & 0x00FFFFFF) - headerSize`. The 16-byte cut this
doc originally described (§2 as first measured) is the `classByte + sizeHigh
+ sizeLow + [10-byte table]` view of exactly this same header for a
**non-main, 0xA1-class** file (`isMain` u16 + 8-byte dictionary = 10 bytes) —
the two derivations agree; the correction is purely in what those 10 bytes
*are*, not their position or size. See §2.5.

Implemented in `tools/shared/ishar-container.ts` (`parseIsharHeader`, the
original structural view — still useful for the inventory scan) and, with
the confirmed semantics, `tools/shared/silmarils-unpack.ts`
(`unpackSilmarilsScript`). The inventory scanner
(`tools/shared/ishar-inventory.ts`, per-title CLI wrappers under
`tools/<game>/<platform>/inventory.ts`) still uses the original structural
parse (sufficient for cataloguing); the real decoder uses the corrected one.

### 2.1 Evidence: the decompressed-size hypothesis holds corpus-wide

For every file with `classByte != 0x01`, `decompressedSize / fileSize`
(the implied compression ratio) is **>= 1.0 with no exceptions**, across
all four titles' full corpora (413 compressed files total):

| Title | compressed files | ratio min | ratio max | ratio mean |
|---|---|---|---|---|
| Ishar 1 | 98 | 1.019 | 3.578 | 1.880 |
| Ishar 2 | 137 | 1.039 | 3.718 | 2.063 |
| Ishar 3 | 136 | 1.058 | 9.140 | 2.636 |
| Crystals of Arborea | 36 | 1.015 | 2.184 | 1.302 |

A ratio that is *always* >= 1.0 (never once inverted, across ~400 files of
widely varying content) is strong evidence the field really is a
decompressed-size declaration, not a coincidence — see this project's
verification-bar convention (Method §4). It does **not** yet prove the size
is *exactly* right (only that it's plausible), and it says nothing about
the algorithm.

### 2.2 The "stored" class (`classByte == 0x01`) — CONFIRMED, no compression

6 files in Crystals of Arborea (`CARTE.CO`, `DEBUTER.CO`, `EBRAIN.CO`,
`EMOVE.CO`, and 2 more — see the inventory JSON) have `classByte == 0x01`
and `decompressedSize == fileSize` **exactly** (ratio 1.000, not
approximately), for every one of them. This is the strongest kind of
confirmation available without disassembly: an exact-equality invariant
holding 6/6 times. No Ishar 1/2/3 file uses this class in the sampled
corpus — every Ishar `.DO` file is compressed (either `0x81` or `0xA1`).

`CARTE.CO` being stored/uncompressed is what made it directly readable
without cracking the codec — see `docs/crystalsofarborea/amiga/data-structure.md`
§3 for what that revealed about the overworld representation.

### 2.3 Two compressed sub-classes: `0xA1` (Ishar-only) vs `0x81` (both engines)

| classByte | Ishar 1 | Ishar 2 | Ishar 3 | Crystals |
|---|---|---|---|---|
| `0xA1` | 97/98 | 136/137 | 136/136 | 0 |
| `0x81` | 1/98 (`MAIN.DO`) | 1/137 (`LIONMAN5.DO`) | 0 | 36/42 |
| `0x01` (stored) | 0 | 0 | 0 | 6/42 |

> **Correction (2026-11-13, re-counted from the first byte of every file):**
> Ishar 2's one `0x81` file is `LIONMAN5.DO`, not `MAIN.DO` — Ishar 2's
> `MAIN.DO` is `0xA1` like Ishar 3's. Census 97+1 / 136+1 / 136 / 36+6.
> The prose below that says "Ishar 1/2 kept `0x81` only for `MAIN.DO`"
> holds for Ishar 1 only.

`0xA1`-class files share the identical 10-byte codec table
`00 01 0B 09 0A 0B 07 05 06 07` at offset 4-13 across **all three** Ishar
titles — direct evidence the same codec/engine carried forward Ishar 1
through 3 unchanged in this respect. `0x81`-class files (Ishar's `MAIN.DO`
+ all of Crystals' compressed `.CO` files) instead share a *different*
10-byte window (e.g. `00 01 03 00 XX 16 82 00 01 16` in Crystals, where
`XX` is a per-file varying byte — not fully constant the way the `0xA1`
table is). This is consistent with `0x81` being an older or simpler
compression variant that Crystals (1990, the prequel) used throughout, and
that Ishar 1/2 kept around only for `MAIN.DO` specifically (see §4) while
switching everything else to the newer `0xA1` scheme; Ishar 3 appears to
have dropped `0x81` entirely (its own `MAIN.DO` is `0xA1`-class in the
sampled corpus).

**Open, not yet explained**: `MAIN.DO`'s `0x81` files have a compression
ratio very close to 1.0 (1.019 in Ishar 1) and — unlike every `0xA1` file
sampled — leak long, readable ASCII fragments under a plain `strings` pass
(see §4). Real compressed pixel data (`0xA1` files, e.g. `MAP.DO`,
`FORET.DO`) shows **zero** readable fragments and body entropy of
7.7-7.9 bits/byte (near the 8-bit maximum), consistent with genuine
LZ+entropy-style compression. This asymmetry (text-bearing files barely
"compress" and stay legible; pixel files compress well and look fully
random) is itself suggestive that the underlying codec is LZ77-family
(literal runs pass through unmodified for spans with no long-distance
repeats — exactly what French dialogue/filename text would produce) rather
than a whole-file entropy coder, but this is a **hypothesis**, not
confirmed by code.

### 2.4 The header-extension question — RESOLVED

§2.4 as originally written flagged bytes 17-22 as unexplained near-constant
padding beyond the (then-hypothesized) 16-byte header. This is now fully
explained by §2.5: those bytes are the tail of the 8-byte LZ77 dictionary
(offset 6-13 in the corrected layout) plus the *first few real bitstream
bytes* of the compressed payload — the apparent near-constancy across files
was the dictionary (which is genuinely near-constant corpus-wide, see §2.3's
`00 01 0B 09 0A 0B 07 05 06 07` table) bleeding into what looked like
"offset 17-20" under the old, slightly-misaligned byte-counting scheme. No
further header bytes exist past the dictionary; payload starts immediately
after it (or immediately after `isMain` for the RLE codecs, which carry no
dictionary at all).

### 2.5 The compression algorithms — CONFIRMED, ported, corpus-verified

> **Correction (2026-11-23): the `0xA1` port dropped the last byte.** Its
> main loop stopped at `unpackedSize - 1`, so the final output byte stayed
> 0 in 242 of the 369 `0xA1` files. The running engine holds it: the
> oracle's `absdump` of Ishar 3's FJUNGLE as loaded differs from crawl's
> unpack in that one byte only (`e6`, the low byte of a composite record's
> z, -26 read as -256). The loop now runs to `unpackedSize`, as the
> reference's current `unpack_new` does. This was the cause of the FFORET
> slot-5 height residual (§8.8 item 16) and of a wrong jungle backdrop.

Cracked via a genuine open-source reference implementation found by
`WebSearch`, not derived from scratch: **`github.com/maestun/silm-depack`**
(MIT-licensed, dedicated depacker for this exact Silmarils "ALIS" engine
family; a fuller engine reimplementation also exists at
`github.com/maestun/alis`). Ported faithfully to TypeScript in
`tools/shared/silmarils-unpack.ts`, preserving the reference's exact
`s8`/`s16`/`u32` truncation semantics (see the C-to-TS integer-fidelity
caveat in this project's own pitfalls library,
`byte-exact-adpcm-needs-exact-integer-sequence.md`, which applies here too).

Independently, the `amiga-disasm` agent traced the live decompression
routine in `T.X` this session and confirmed the same qualitative shape
(bit-reader + escape-coded match lengths + short/long match dispatch) —
its register-level trace doesn't map instruction-for-instruction onto
`silm-depack`'s C variable names (different code shape, same algorithm
family), but it independently corroborates that `T.X` really does run an
LZ77-style bitstream decompressor with the class-byte dispatch (bit 7 of
byte 0: clear = raw copy) already inferred structurally.

**Two codecs, dispatched by the magic's top byte:**

- **`0x81` (old, non-interlaced) / `0x80` (old, interlaced)** — classic
  PackBits-style RLE. A control byte with bit 7 clear starts a literal run
  of `byte & 0x7F` bytes copied verbatim from the packed stream; bit 7 set
  starts a run-length run of `byte & 0x7F` repeats of the next packed byte.
  `0x80` additionally de-interleaves output across 8 passes at stride 8
  (never observed in this corpus — every sampled interlaced-capable file
  used `0x81`).
- **`0xA1` (new)** — a real LZ77 bitstream: a rotating 32-bit shift register
  refilled 16 bits at a time from the packed stream, decoding either
  literal-byte runs or self-referencing back-copies (negative-offset
  `write_neg`), with match distance/length driven by the 8-byte per-index
  bit-width dictionary and an Elias-gamma-like escape-coded length
  continuation.

**Verification — two independent oracles, both passing decisively:**

1. **Corpus-wide packed-byte-consumption self-consistency** (Method §4's
   boundary-agnostic forward-walk style: does the decoder consume its input
   to (near-)exactly its declared end, with zero catastrophic
   failures/infinite loops, across the whole sample):
   - `0xA1` codec, 97 non-MAIN Ishar 1 files: **83/97 exact**, remaining 14
     off by only 2-4 bytes (1-2 leftover refill-words — explained precisely
     by the reference's own refill-then-check loop order).
   - `0x81` codec, Ishar 1's `MAIN.DO` + all 36 of Crystals' `0x81`-class
     `.CO` files: **every single file** shows `packedConsumed ==
     packedTotal + 1`, exactly — a perfectly uniform off-by-1 explained by
     the reference C source's `do{...}while(--cnt>0)` loop always advancing
     the packed-byte pointer one extra time even on the final,
     non-interlaced pass.
2. **Decoded content is genuinely readable** (the strongest oracle
   available, Method §4): `MANUEL.CO` (Crystals) decodes to a clean English
   manual table of contents ("INSTRUCTIONS", "THE HISTORY OF THE CRYSTAL
   WORLD", "SELECTING A TEAM", "CHARACTER RECORDS", "THE MAIN ICON SCREEN",
   "THE MAP", "3D MODE", "COMBAT", "KEYBOARD AND JOYSTICK CONTROLS"), and
   `MESSAGE2.CO` decodes to real NPC dialogue ("YOUR MAGICIAN IS ABSENT",
   "I CANNOT TRUST YOU", "WELCOME,PRINCE OF THE ELVES,...").

**Full-corpus batch run** (`decompressDir()` in
`tools/shared/ishar-decompress.ts`, per-title CLI wrappers
`tools/<game>/<platform>/decompress.ts`, `npm run <game>:decompress`):
every `.DO`/`.CO` file in all four titles decoded without exception —
`ishar/amigaaga` 98/98, `ishar2/amigaaga` 137/137, `ishar3/amigaaga`
136/136, `crystalsofarborea/amiga` 42/42. Output: raw decompressed bytes to
`build/cache/<game>/<platform>/decompressed/*.bin` (gitignored
intermediate), a verification report and extracted printable-text runs to
`public/assets/<game>/<platform>/data/{decompression-report,text-strings}.json`.

## 3. `MAIN.DO`/`MAIN.CO` — the master resource manifest

CONFIRMED (via `strings` on the raw compressed bytes — readable because of
the `0x81` codec's apparent literal-passthrough behavior, §2.3): `MAIN.DO`
(Ishar 1) and `MAIN.CO` (Crystals) both contain a long list of
lowercase resource filenames with a **`.AO` extension** (not `.DO`/`.CO`) —
e.g. `logo.AO`, `presen.AO`, `preson.AO`, `mcave.AO`, `foret.AO`,
`buste.AO`, `main.io`, `foret.io`. These match the on-disk `.DO`/`.CO`
filenames one-to-one modulo extension and case (`LOGO.DO` <-> `logo.AO`,
`PRESEN.DO` <-> `presen.AO`, `DIAM.CO` <-> `diam.AO`, `BOARBO.CO` <->
`boarbo.AO`, `LAFIN.CO` <-> `lafin.AO`, etc.) — confirming `MAIN.DO`/
`MAIN.CO` is the game's own **resource directory/load table**, not a
graphics or map file itself, despite sharing the same 16-byte container
header as everything else.

`.AO` is very likely a cross-platform-authoring leftover (Silmarils shipped
this engine on Amiga, Atari ST and DOS from a shared toolchain) rather than
a real extension used at runtime on Amiga — no `.AO` files exist on disk in
any of the four sampled directories. The separate `.io`-suffixed names seen
alongside (`main.io`, `foret.io`) are a second, distinct reference kind
whose role is not yet identified (possibly a script/event resource
paired with the `.AO`-suffixed graphics resource of the same base name).

Many filenames repeat multiple times within the same `MAIN.DO` (e.g.
`loup.AO` — "wolf" — appears at least 3 times, `orc.AO` at least 3 times,
`stel.AO`/`barbare.AO`/`dealer.AO` similarly) — consistent with a
**per-scene resource list** structure (each game screen/encounter
referencing its own small set of resources, so common monster sprites
recur across many scenes) rather than one flat deduplicated directory.
This is a plausible read of the *evidence available* (repeated names,
readable via `strings` only, no binary structure decoded) — **not yet a
confirmed record layout**.

**CONFIRMED this session**: every `.AO`-suffixed base name enumerated in
`MAIN.DO` has a same-named `.DO` file actually present in
`data/ishar/amigaaga/` (checked exhaustively: `village`, `ville`,
`rampart`, `temple`, `plaine`, `foret`, `fond`, `arbre`, `orc`, `bormin`,
`loup`, `wardog`, and every other base name tried resolves). No `.AO`,
`.CO`, `.IO`, or `.FO` file exists anywhere in this data dump — the
directory holds only `.DO` (98), `.FIC` (8), and a handful of
non-resource files (§5). This means the **"amigaaga" release collapsed
the original per-location 5-extension family** (`.io`/`.co`/`.fo`/`.do`/
`.ao` — visible only as *references*, e.g. in `SOS.DO`'s
`foret.io`/`foret.co`/`foret.fo`/`foret.do`/`foret.ao` prompt-script
sequence) **into a single `.DO` file per base name**, with content type
(script vs. graphics vs. scene-layout vs. sound-index) now identified
purely by the container header (§2.5's `packerKind`/`isMain`), not by
filename extension. Concretely: `ORC.DO` is very likely the orc monster
*graphic* (not a script), `VILLAGE.DO`/`TEMPLE.DO`/`RAMPART.DO` the
outdoor location *background graphics* — see
`docs/ishar/amigaaga/data-structure.md` §5 for the header-shape evidence
supporting this.

Ishar 2 and Ishar 3's own `MAIN.DO` do **not**
show the same readable-string behavior (`strings` on them returns almost
nothing filename-shaped).

> **Resolved (2026-11-13):** both are `0xA1` (LZ77) files — real
> compression hides the text that Ishar 1's barely-compressing `0x81` RLE
> `MAIN.DO` leaks. Decompressed, all three read the same way (§2.3
> correction; `ishar-main-manifest-structure` in `docs/ishar/TODO.md`).

## 4. `blanc.snd` — confirmed identical across all four titles

`data/<game>/<platform-or-amiga>/blanc.snd` is **byte-identical** (same
MD5, `70249099bb14f1acc700ac3001b2302c`) in Ishar 1, Ishar 2, Ishar 3, and
Crystals of Arborea. ("blanc" = French "blank/white".) This is a shared
placeholder/silent sound sample carried forward across the whole engine
family, not per-title content — confirmed, not a coincidence of naming.

## 5. Non-resource files (not part of the container format)

A handful of files per title are not `.DO`/`.CO` container resources at
all — flagged by the inventory scanner's `note` field rather than
misdecoded as garbage headers:

- **`T.X`/`START`** — the game executables (§1).
- **`.FIC` files** — smaller, mostly-zero-with-some-nonzero-bytes files
  (e.g. `CONT1.FIC`-`CONT6.FIC`, 4,860-10,800 B, high zero-fraction but not
  fully zero; `TAB1.FIC`, 361 B, a tight `{1,2,3,4}`-valued byte array).
  Structurally distinct from the `.DO`/`.CO` header shape entirely (no
  `0xA1`/`0x81`/`0x01` magic). Not decoded this pass — lower priority per
  the task brief; see `docs/ishar/TODO.md`.
- **`DEFAULT.DAT`/`S2.DAT`** (Crystals) — 1,228 B each, differ by exactly 1
  byte (offset 15). Almost certainly save-game/party-state templates, not
  shipped content assets (see the `save-file-not-asset.md` pitfall) — not
  pursued further.
- **`system-configuration`** (Ishar 2) — a hardware/timing config blob
  containing the ASCII string `"generic"` at offset 0x80; looks like an
  Amiga chipset/CPU-speed detection cache, not game content. Not pursued.
- **`OBJETS.CO`** (Crystals) — **correction**: an earlier pass misidentified
  this as a raw Targa image via the `file` command. It is **not** — its
  first 16 bytes parse as a completely normal `0x81`-class compressed
  container header (`81 00 1b 16 00 01 03 00 3b 16 82 00 01 16 8a 00`),
  identical in shape to every other Crystals `.CO` resource. `file`'s Targa
  heuristic is notoriously loose and matched some bytes inside the
  compressed stream by coincidence. Treat it as an ordinary compressed
  resource (very likely the item/object icon bank, given the name — "objet"
  = French "object/item") pending decompression, not as a real image file.

## 6. A single shared "scene/resource header" beneath the payload — STRUCTURAL, cross-title

> **2026-11-13 correction:** this is the ordinary ALIS *script* header, not a
> scene descriptor; byte 21 is the low byte of `vram_alloc_sz` (review
> finding 4 at the top of this doc). The cross-title-format argument below is
> superseded.

The single most important structural finding of this session, and the
strongest lead on the task's central "overworld vs. dungeon-view mechanism"
question. **After** the confirmed §2.5 container header (magic + isMain +
dictionary) is stripped, the decompressed *payload* of every location-scene
resource examined — Ishar 1's overworld `MAP.DO` and every `*CAVE*.DO`
(`MCAVE`, `PCAVE`, `FCAVE`, `FCAVE2`, `SCAVE`, `COLCAVE`, `INCAVE`), **and**
Ishar 2's dungeon files (`DJ1`, `DJ2`, `DJCAT`, `DJCOL`, `DJDEC`, `DJTRAP`,
`FDJ1`, `FDJCAT`), **and** several of Ishar 1's outdoor-location/monster
graphics (`ORC`, `VILLAGE`, `TEMPLE`, `RAMPART`, `WARDOG`) — opens with the
**identical 16-byte shape**:

```
00 XX 1c 00 00 16 00 00 00 00 00 00 00 YY 00 00
```

where `XX` varies per file (looks like a sequential resource-index/ID —
Ishar 2's dungeon-file cluster takes consecutive values 0x5b-0x5f and
0x6a-0x6c, exactly matching their apparent catalog order) and `YY` is
either `0x16` (graphics + Ishar-1 cave files) or `0x00` (Ishar-2 dungeon
files + some Ishar-1 files, e.g. `FOND`/`FCAVE`). Bytes at offset 2 (`0x1c`)
and offset 5 (`0x16`) are constant in **every single file checked across
both titles**. Immediately after, a further shared shape holds at offsets
16-24: two big-endian `u16` fields flanking a constant `00 20` word (`YY YY
00 20 00 ZZ 00 20 ..`), where `ZZ` at offset 21 (0x0a for graphics/Ishar-1
cave files, 0x47 for Ishar-2 dungeon files, 0x1e for a third subgroup) looks
like a content-subtype discriminator.

**Read**: this is evidence for **one generic "scene/resource descriptor"
record format used uniformly across the whole engine**, not a dedicated
tile-grid format for the overworld and a separate wall-compositor format
for first-person dungeon views. The two content classes (Ishar 1's
open-air `MAP.DO`/cave files and Ishar 2's explicit `DJ*` dungeon files)
sharing byte-for-byte identical header shape **across different games**
argues the renderer dispatches on something *outside* this header (a type
tag carried in the calling script/manifest context, most likely inside
`MAIN.DO`'s own bytecode) rather than the resource self-declaring "I am a
tile grid" vs. "I am a first-person corridor." This directly bears on the
brief's dungeon-view question: it argues against a simple fixed per-depth
wall-tile array (which would need no such generic per-scene header) and
toward a **vector/placement-list scene format** — a sequence of small
records placing pre-rendered graphic pieces at given positions, which the
renderer composites differently depending on view mode. Spot evidence for
this shape inside `MCAVE.DO`'s payload: the 2-byte pair `14 44` (and
several other short byte-pairs) recurs many times at irregular spacing,
consistent with repeated placement records referencing the same few
graphic-tile dimensions (e.g. a standard wall-panel size) rather than a
raster tilemap (which would show one dominant repeated *single* byte, as
`MAP.DO` does: byte `0x88` alone is 21% of its whole payload, matching what
an actual tile-index raster with a dominant terrain type would look like —
that specific pattern in `MAP.DO`, distinct from the caves' more
tuple-structured content, is itself a hint that the *overworld* payload may
carry a real tile-index array in one region and a placement-record list in
another).

> **Correction (2026-08-30, user confirmation — the user has actually played
> these games): the outdoor overworld is first-person too, not a separate
> mode.** All three Ishar titles are "completely first-person crawlers,
> except you spend a lot of time outdoors exploring islands and so on,
> still in first-person" — there is no alternating top-down/node-graph
> overworld screen the player navigates *instead of* the 3-D view; outdoor
> exploration (forests, coastlines, islands) uses the *same* first-person
> renderer as caves and dungeons. This substantially **strengthens** the
> "one generic scene/resource descriptor used engine-wide" reading above,
> rather than complicating it — `MAP.DO` and the cave/dungeon files sharing
> an identical header shape is exactly what you'd expect if they're all
> fed to the *same* first-person compositor, not evidence of a coincidental
> format reuse across two different UI modes. It also reframes §4/TODO's
> "THE MAP" vs. "3D MODE" manual-table-of-contents finding below: those are
> most likely **an auxiliary top-down reference/overview map (a callable
> overlay, the way EOB/Wizardry/Black Crypt-style blobbers in this same
> repo's corpus have one) and the primary always-active first-person
> renderer**, not two alternate ways of playing the game. The
> `ishar-overworld-representation` open item's node-graph-vs-tile-grid
> framing should be read as "what does the auxiliary map screen look like",
> not "what does the player navigate through" — the player is always in the
> first-person view, indoors and outdoors alike. See
> `docs/ishar/TODO.md`'s updated `ishar-overworld-representation` and
> `ishar-firstperson-view-mechanism` rows.

**Confidence: STRUCTURAL** (cross-game byte-position agreement across 15+
files, an unusually strong signal for this project's own conventions) but
**not CONFIRMED** — no disassembly trace targeted the renderer/compositor
routine itself this session, and no field in this header has a proven
semantic name yet (only offset positions and constancy/variability
patterns). This is the natural next target for a follow-up pass or a
`re-oracle` escalation if static analysis stalls: trace `T.X`'s (or
Ishar 2's `T.X`'s) call site that reads a `DJ*.DO`/`*CAVE.DO` buffer after
decompression, to pin down what offset 21's subtype byte actually selects.

> **Update (fourth pass): the pixel/sprite format is now CONFIRMED**, and the
> renderer architecture question above has a real, source-grounded (though
> still not fully pinned to specific on-disk bytes) answer — see §7 and §8.

## 7. Sprite/image pixel format — CONFIRMED

Solved and moved to its own doc: `docs/ishar-sprite-format.md`. Summary: a
per-script resource directory (`adresdes()`'s 2-level self-relative
indirection, ported from `github.com/maestun/alis`) resolves numbered
"bitmap header" records, each a small typed struct (6 pixel-encoding types
confirmed: raw/banked 4-bit and direct 8-bit, each masked or opaque).
Applied blind to real corpus bytes and confirmed via genuinely recognizable
rendered art across all four titles (barbarian warriors, a dragon, a tree,
an orc-like monster, a skeleton) — 1,608/2,244/2,744/931 sprites decoded for
Ishar 1/2/3/Crystals respectively (Crystals: 33/42 files; the older 905/31-of-36
figure predates the stored-class fix). Real AGA palettes are recovered
(that doc's §5): every backdrop script installs its own `0xFE` slot —
Ishar 1 CONFIRMED, Ishar 2/3 per-title selection partly open.

This closes the `ishar-png-render` TODO item and directly answers the task
brief's Priority 1.

## 8. First-person rendering mechanism — architecture identified (STRUCTURAL), exact on-disk geometry still open

> **Correction (2026-09-01, `re-oracle` escalation): §8's central claim is
> WRONG for Ishar — the heightfield/voxel raycaster is version-gated OFF
> for every title in this corpus.** `render3d.c`'s entry point `openland()`
> is called from exactly one place in the whole reference implementation:
> `copensc` (opcode 0x4e, `opcodes.c:1401-1417`), inside
> `if (alis.platform.version >= 31)`. The per-game ALIS version table
> (`script.c:180-400`, set from the main script's own header fields) says:
> Crystals of Arborea = **20**, Ishar 1 = **20**, Ishar 2 = **21**,
> Transarctica = 22, **Ishar 3 = 30**, Robinson's Requiem = **31**. Only
> Robinson's Requiem reaches `openland()`/`iniland()`/the whole `render3d*`
> family — Ishar 1/2/3 and Crystals **never execute one line of it**. The
> raycaster architecture described below is Robinson's Requiem's, present
> in the shared reference codebase but dead code for this corpus. This also
> dissolves §8.1's "gap in the oracle": `cdefmap`/`cwalkmap`/etc. being
> unimplemented for Ishar is not a gap — Ishar's scripts never issue those
> opcodes (which is exactly why `alis` is "Playable" for Ishar without
> them). Ishar's first-person view is instead built from the **generic VM
> sprite/scene system** (the §7 sprite format, composite records, and
> per-location scripts' bytecode) — scaled/laid-out 2-D sprite compositing
> driven by script logic, not any terrain raycast. The real on-disk world
> geometry is the `.FIC` region-grid system, now solved — see §9.

`alis`'s own `render3d.c`/`render3d_68k.c` contain a real, working
implementation of Ishar/Crystals' first-person view: a **heightfield/voxel-
column terrain raycaster** (Comanche-style column-span rendering, not a
discrete per-depth wall-tile compositor and not a generic vector/placement-
list format) — functions `openland`/`iniland`/`altiland`/`inilens`/
`calctoy`/`spritland`/`landtopix`/`barland`/`tbarland` (and their 68k-
specific counterparts `calclan0_68k`/`doland_68k`/`landtofi_68k`). Camera
position, pitch, yaw, and FOV live in a "screen" struct (`screen.c`'s
`eScreenVars` enum — e.g. `EScreenWidth=0x12`, `EScreenHeight=0x14`), gated
by a `numelem` bit-2 flag (`EScreenNumElem & 0x2`) that selects the
raycaster path.

**This is a real, qualitative answer to the brief's Priority 2 question**:
the engine is NOT compositing fixed wall tiles per depth cell (the Gold
Box/Black Crypt convention elsewhere in this project's corpus), and it's
more specific than "a generic vector/placement-list format" — it's
specifically a terrain-height raycaster, which explains why outdoor
(rolling landscape) and indoor (caves/dungeons, presumably modeled as
enclosed height regions) content can share one rendering pipeline, matching
the user's confirmation that both are first-person (§6 correction above).

**What is NOT yet confirmed**: the exact on-disk location of any specific
location's terrain height grid. An earlier attempt this session tried
reading `xread16` at decompressed-file-offset 18 across the whole corpus
(226/235 files reading exactly `0x0020`=32, tempting a "grid_width=33
always" claim) — **this numeric claim is explicitly WITHDRAWN as
unconfirmed**, not because the byte pattern isn't real (it is, reproducibly),
but because the field-offset semantics it was interpreted under
(`eScreenVars`) apply to `scene_addr = alis.basemain + scridx`, where
`alis.basemain = alis.main->vram_org` is **MAIN's own script data**, not
each individual `.DO` file's own raw decompressed bytes. Applying MAIN's
internal "screen table" field offsets to a different file's own byte-0 base
is exactly the kind of category error this project's pitfalls library warns
about (see `indexed-operand-needs-base-provenance.md` in the game-re
lessons library). The `0x0020` pattern may still be meaningful (worth
re-deriving once MAIN's own internal screen-table records are located), but
it is HYPOTHESIS, not CONFIRMED, pending either:

1. locating MAIN.DO's own internal screen-table records (the same
   `adresdes()`-directory-decode technique applied to MAIN's own resource
   directory, analogous to §7's sprite work but for screen/scene records
   instead of bitmaps — not attempted this session), or
2. a real disassembly/bytecode trace of the `calloctab` opcode (`0xe9` in
   `opcodes.c`) allocation calls that populate a screen's terrain grid at
   runtime.

Priority 3 (MAP.DO walkable grid geometry) and Priority 4 (a
`tools/walker/games-ishar.ts` `GameView`) were **not attempted** this
session: building a walker on this unconfirmed geometry would risk shipping
a plausible-but-wrong "confirmed" walkable-maze claim, which this project's
verification bar explicitly warns against. See `docs/ishar/TODO.md`.

### 8.1 Fifth pass — the terrain-anchor mechanism traced to a bytecode wall; escalated to `re-oracle`

Pushed on two concrete leads to locate real per-location terrain data:
applying the sprite-directory decode technique to `MAIN.DO`'s own internal
scene-table records, and tracing the `calloctab` (0xe9) opcode. Found the
real mechanism, but it terminates at a genuine gap in the reference oracle:

- **`copensc`** (opcode 0x4e, `opcodes.c:1401-1417`) reads its scene-id
  (`scridx`) as a **literal 16-bit bytecode immediate** baked into the
  calling script's own compiled bytecode — not a discoverable static data
  pattern. This means the "screen object" struct's *instances* are not
  laid out at fixed, guessable offsets in `MAIN.DO`'s decompressed bytes at
  all — a static byte-pattern scan for plausible struct shapes (gate byte +
  width/height sanity + frustum-field sanity, run corpus-wide across all
  four titles' `MAIN.bin`) came back with only 1-8 weak, mutually
  non-independent hits per title out of ~13,000-15,000 candidate offsets —
  a real negative, not under-effort (adjacent "hits" 2-4 bytes apart shared
  permuted field values, the signature of a sliding window re-reading the
  same bytes, not distinct real records).
- **`cdefmap`** (opcode 0xe3, `opcodes.c:4658-4783`) is the actual writer of
  `scene_addr+0x40`/`+0x42` (the fields `render_context` is built from,
  §8's `render_context = ... + xread32(alis.atent + xread16(scene_addr+0x40))`):
  it reads a self-relative offset as a bytecode literal from the
  **terrain-owning script's own bytecode** (not `MAIN.DO`'s), derives a
  "mapram" anchor, and reads/writes several `mapram`-relative fields
  including raw dimension bytes stored immediately before the anchor. This
  is a strong, concrete, plausible mechanism for how a real terrain grid
  would be discoverable — **but `opcodes.c`'s own dispatch table marks
  opcode 0xe3 (and 0xe4/0xe5/0xe8/0xf7/0xf8/0xfd) as defaulting to a no-op
  stub (`map_cnul`) for every game except Transarctica and Robinson's
  Requiem** — two sibling Silmarils titles NOT in this project's corpus.
  Ishar 1/2/3 and Crystals of Arborea all fall through to `cdefmap`'s own
  `else { ALIS_DEBUG(EDebugWarning, "MISSING: %s", ...); }` branch
  (`opcodes.c:4779-4782`). **The reference oracle's own authors have not
  reverse-engineered how Ishar populates its terrain-scene fields.**

This is a genuine gap in the ground-truth oracle, not a search failure —
escalated to `re-oracle` (per this session's process update: escalate
directly to `re-oracle`, skipping `re-codebreaker`) with a full
self-contained brief covering all of the above plus the exact `render3d.c`
field-offset evidence from §8. Result pending; see
`docs/ishar/TODO.md`'s `ishar-firstperson-view-mechanism` row for status.

> **Correction (2026-09-01, the `re-oracle` result): the escalation
> succeeded by refuting the premise rather than crossing the wall.** The
> "oracle gap" framing above was itself the error: `cdefmap` (0xe3) and its
> siblings are Robinson's-Requiem-only opcodes, and Ishar (versions 20/21/
> 30, all `< 31`) never calls them and never reaches `render3d.c` at all —
> see the §8 correction block. One-line diagnosis of why the prior passes
> walled: **all of them assumed the reference's `render3d.c` was Ishar's
> renderer without checking the call site's version gate** (`opcodes.c:1409`
> `if (alis.platform.version >= 31)`), so every search was for a data
> structure (a heightfield anchored via `+0x40`/`+0x42`) that Ishar's data
> genuinely does not contain. No ALIS bytecode disassembler was needed to
> break the wall (though §9 shows a minimal hand-decode of a few opcode
> streams, which proved cheap and decisive once aimed at the right target).

### 8.2 Implementation pass (2026-09-01) — ONE location script executed end-to-end, real first-person frames produced

Following §8/§8.1's finding that each location script's own compiled ALIS
bytecode IS the first-person renderer, this pass built the minimum tooling
to actually execute one and render a frame, and wired it into
`tools/walker/games-ishar.ts` behind a toggle. Honest scope: this is **one
script pair, one region, Ishar 1 only** — see the "Not generalized" list
below.

**New tooling** (all `tools/shared/`):

- `alis-disasm.ts` — a structured ALIS bytecode disassembler (CFG worklist,
  mirroring `goldbox-script.ts`'s pattern). Decodes the full OPERNAMES/
  STORENAMES/ADDNAMES token space and ~150 opcodes from `opcodes.c`.
  **CONFIRMED**: disassembling `FORET.bin` reproduces a prior session's
  hand-verified reference disassembly (`foret.dis`, from the `re-oracle`
  escalation) **256/256 instructions, 0 diffs, 0 missing**.
- `alis-interp.ts` — a SCOPED interpreter (not general-purpose — control
  flow, EVAL-step arithmetic/comparison, `cswitch1`/`cswitch2` dispatch, and
  the three placement opcodes `cput`/`cputnat`/`cxputat` only; every other
  opcode is an explicit no-op) that actually *executes* a script's
  per-frame placement logic against real inputs (region-grid cells, party
  globals) via a small `SceneEnv` callback interface. Also ports
  `putin()`'s composite-sprite-record recursion (`resolveIsharComposite()`):
  a bitmap-header type byte `> 0x80` (except `0xfe` = palette install)
  means `count = byte[1]` followed by `count` × 8-byte
  `[elem:u16 BE (bit15 = horizontal-mirror), dx:s16, dy:s16, dz:s16]`
  records, resolved recursively.
- `ishar-firstperson.ts` — orchestration: builds a `SceneEnv` over Ishar 1's
  confirmed globals, runs `FOND.bin` (backdrop) then `FORET.bin` (forest)
  through the interpreter, resolves every placement's `idx` through the
  script's own resource directory (`ishar-sprites.ts`, already CONFIRMED),
  sorts far-to-near, and composites a flat RGBA frame.
- `ishar-script-export.ts` + `tools/ishar/amigaaga/scripts.ts` — ships
  `FORET.bin`/`FOND.bin`'s DECOMPRESSED bytes as
  `public/assets/ishar/amigaaga/scripts/{foret,fond}.bin`, so the browser
  walker can `fetch()` already-decoded bytes rather than run
  `silmarils-unpack.ts` client-side (that module uses Node's `Buffer`
  internally, unpolyfilled in this project's `vite.config.ts`). **Not**
  wired into `package.json` (out of scope this session) — run directly via
  `npx tsx tools/ishar/amigaaga/scripts.ts`. Verified byte-identical to the
  already-decompressed `build/cache/ishar/amigaaga/decompressed/*.bin`
  copies produced by the existing `ishar:decompress` step.

**Findings that corrected/refined the original `re-oracle` brief**, each
found by diffing against `foret.dis` or by numeric sanity-checking the
interpreter's output:

1. **`cswitch1`/`cswitch2` jump-table entries decode with the target
   computed as `here + 2 + rel`, not `here + rel`** (`here` = the address
   *after* reading the 16-bit relative field). Missing the `+2` shifted
   every dispatch target by exactly 2 bytes low.
2. **A cswitch's own "no-match" fallthrough address must be captured AFTER
   decoding the whole entry table, not before.** Capturing it first points
   into the middle of the raw jump-table bytes (interpreted as bogus
   opcodes downstream) rather than past the table's end.
3. **The raw party-facing byte at `basemain+0x137e` is `compassIndex + 1`,
   not `compassIndex` directly** — `FORET.bin`'s own `cswitch2` dispatch
   uses `index = value + base` with `base = -1`, so `value=0` (a naive
   "north=0" encoding) resolves to `index=-1` (out of range, silently no
   match) while `value=1` correctly lands on slot 0. Empirically derived
   by noticing `facing=0` produced zero placements.
4. **`oimmb`/`oimmw` operand tokens hold SIGNED literal values (sign-extend
   on decode); structurally identical-shaped tokens for other opnames
   (`odirb`, `omainb`, etc.) are UNSIGNED address/offset operands and must
   NOT be sign-extended.** Missing this made a `-1` loop-decrement literal
   read as `+255`, breaking the ring/lateral clamp loop's termination
   (interpreter hit its step budget with zero placements). Fixing it also
   retroactively corrected the per-ring elevation constants: the real
   values are `-34, -23, -14, -8, -4, -1` for rings 1-6 (monotonically
   converging toward the horizon with distance), not large positive values
   as an unsigned reading would suggest.
5. **Ishar 1's game-screen (`cscreen 0x000e`) field offsets, re-derived
   directly from `MAIN.bin`'s own `cdefsc` bytecode**: `xCenter=127`,
   `horizonY=86`, `width=255`, `height=125` at config-block offsets
   `+4:6`/`+6:8`/`+0xc:0xe`/`+0xe:0x10` respectively. This corrects the
   originating `re-oracle` brief's cited offsets (`+0xa`/`+0xc`/`+0x12`/
   `+0x14`), which were off by a constant 5 against the same 32-byte
   block — the VALUES the brief cited (127/86/255/125) were already
   correct, only the byte positions were wrong.
6. **A real visualization bug, not a decode bug, in the already-shipped
   `isharBitmapToGreyscaleRGBA()`** (`ishar-sprites.ts`): its fixed
   0-255 grey scale silently renders any bitmap whose real palette-index
   range sits in a narrow `palOffset`-shifted band (common for `palOffset`
   above ~40) as a near-flat block. Confirmed via a raw index histogram on two
   `FOND.bin` sprites: 9 distinct values, well-distributed, rendered
   visually flat by the fixed-scale function. Added
   `isharBitmapToNormalizedGreyscaleRGBA()` (per-bitmap min-max stretch)
   and used it in the first-person renderer; the existing sprite-atlas
   pipeline (`ishar-sprite-atlas.ts`) still uses the fixed-scale function
   unchanged (a corpus-wide re-check with the normalized version is a
   plausible, undone follow-up — see `docs/ishar/TODO.md`).

**Verification (this session)**:

- Disassembly: 256/256 instruction match against `foret.dis` (see above).
- Numeric sanity: for a real `CONT1` position/facing, the interpreter
  produces 9-21 placements (varies by pose) with depth values matching
  `ring * 99` for rings 3-6, elevation matching the corrected per-ring
  table, and LOD sprite indices matching the confirmed `baseSlot + (ring-1)`
  convention — all non-degenerate, in-range values.
- Behavioral: placement count varies across 4 different party
  positions/facings (21/12/16/19), and between two positions at the same
  facing but different depth (15 far vs. 19 near, with the near render's
  foreground silhouette visibly taller/more prominent) — a real, position-
  and-facing-responsive render, not a static image.
- Visual (via `Read`, greyscale, no palette): frames show a coherent
  three-band composition — flat placeholder sky, a textured backdrop layer
  (real decoded `FOND.bin` content, once the greyscale bug above was fixed)
  sitting at the horizon, and a dense foliage/tree-line texture band along
  a flat placeholder ground colour. This reads as an **abstract, stylized
  outdoor scene** (recognizable sky/ground/foliage-texture bands that
  respond correctly to movement) rather than crisp, individually-legible
  tree sprites — an honest characterization, not "confirmed photorealistic
  trees." The backdrop layer's real anchor/tiling convention against a real
  screenshot is UNVERIFIED (see below).

**RENDERED / HYPOTHESIS, not CONFIRMED**:

- The placeholder sky (flat blue) / ground (flat green) fill colours — no
  real AGA palette has been recovered for this engine (see `ishar-sprite-
  format.md`'s open item); these are arbitrary, clearly-labelled-as-such
  placeholder colours chosen for visual legibility during verification.
- The sprite anchor convention (`pixelX` = sprite horizontal centre,
  `pixelY` = sprite BASE/bottom edge — "billboard standing on the ground").
  Plausible and used consistently, but never checked against a real
  screenshot or emulator capture.
- `FOND.bin`'s real tiling/parallax/anchor behaviour. Its composite
  placements resolve to large panels (up to 96x85px against a 255x125px
  screen) anchored at the horizon extending upward — visually plausible as
  "cloud/hill silhouette above the treeline" but not confirmed; two panels
  don't tile to cover the full screen width, leaving flat sky visible at
  the frame edges (may be correct — genuinely open sky in those
  directions — or may indicate a missing tiling/repeat rule).

  > **Correction (later session — CONFIRMED, no missing tiling rule)**:
  > disassembled `FOND.bin`'s own bytecode directly (`alis-disasm.ts` from
  > its `scriptEntryPoint()`). The WHOLE script is 12 instructions, 0
  > branches, 0 loops, ending in `cstop` — a short straight-line setup
  > (`cscreen`, a few `cstore`s) followed by exactly TWO `cputnat` calls
  > (composite indices 6 and 7) and nothing else. Both calls' `x` operands
  > are `<const> * <local-var-just-set-to-1>` expressions (`16*1+1=17` and
  > `32*1=32`) — fixed, hardcoded screen anchors with **no dependence on
  > party position or facing at all** (unlike the location scripts, which
  > read real position/facing globals). A second backdrop script,
  > `FTEMPLE.bin`, shows the identical shape at smaller scale (11
  > instructions, 1 `cputnat`, 1 branch, 0 loops). This settles the
  > question: **exactly 2 fixed-position backdrop composites is FOND.bin's
  > complete, real, intentional behaviour** — there is no loop anywhere in
  > the script that could place additional tiling panels, so the flat sky
  > visible at the frame edges is genuine open-sky content, not a rendering
  > gap. Status upgraded from UNVERIFIED to **CONFIRMED** (direct bytecode
  > evidence, not inference) — matches this project's own "distant hill/
  > cloud silhouette against open sky" plausibility read from the first
  > pass, now with a code-level reason it's correct. No code change made in
  > `ishar-firstperson.ts`'s backdrop compositing — none was needed. See
  > `docs/ishar/TODO.md` (`ishar-firstperson-backdrop-anchor`, closed).

  > **Correction (2026-11-22):** the "fixed anchors" verdict is wrong. It
  > read only FOND's code up to its first `cstop`. The script is a
  > coroutine: GERDEP `cwakeup`s it on every step and turn, and it resumes
  > after its `csleep`. On each wake it re-puts element 6 at
  > `x = 16*s17 + 1` and then negates `s17`. When the facing has changed it
  > also negates `s14` and re-puts element 7 at `x = 32*s14`. So the
  > backdrop alternates between two phases per step, and differently per
  > turn. The alis oracle shows exactly this, and `tools/shared/ishar-scene.ts`
  > reproduces it pose for pose. FOND is also not alone: the
  > whole region group (FOND, RPLAINE, PLAINE, ARBRE, ...) draws at once.
  > See §8.8.

**NOT generalized this session** (deliberately, per the task's "don't force
false generality" instruction):

> **Correction (2026-09-01/02 follow-up pass, §8.3)**: `VILLAGE.bin` is now
> RENDERED end-to-end (its `cswitch2` cell-value-to-building-style mapping
> resolved and verified against a real `CONT1.FIC` compound cluster) and
> `TEMPLE.bin` was executed against real data with an inconclusive result
> (small/invisible placements, not a confirmed render) — see §8.3 for the
> full account. `RAMPART.bin`/`PLAINE.bin` were disassembled (clean, same
> shell shape) but still not traced/tested end-to-end. The two bullets below
> remain accurate as written.

- `ORC.bin` (monster placement) was deliberately NOT wired into the
  renderer — there is no real on-disk encounter/instance-position data to
  drive it honestly for a specific frame; fabricating a monster placement
  would violate this project's no-fabrication rule.
- Ishar 2/3: their `cscreen 0x000e` constants were opportunistically noted
  from `main2.dis`/`main3.dis` (`xCenter=127, horizonY=78, width=255,
  height=112` for both) but their global-variable offsets (party
  position/facing, location type) were not re-derived, and no script was
  tested.

**Walker integration**: `tools/walker/games-ishar.ts`'s `IsharView` gained
a `firstPersonAvailable` getter (true only for `game==='ishar'` and region
`CONT1`, with `FORET.bin`/`FOND.bin` fetched successfully) and a `KeyF`
toggle between the existing top-down view (default, all other
games/regions) and the new first-person render. The first-person frame is
cached by `(x, y, facing)` and only recomputed when the party actually
moves. Existing WASD movement is unchanged (grid-quantized, absolute
N/E/S/W) — pressing a direction key both turns to face it and steps, which
already satisfies "turning changes the view" / "walking changes depth"
without inventing a separate first-person control scheme. **Not
independently verified in a live browser** (no Playwright install was
available this session and installing one would have required editing
`package.json`, out of scope) — the plumbing (`fetch`, `ImageData`,
`drawImage`) is thin, `tsc`/`eslint` clean, and wraps the Node-side-verified
`renderIsharForestFrame()` unchanged.

### 8.3 Generalization pass (2026-09-01/02) — a SECOND location script rendering (VILLAGE), a third attempted (TEMPLE, inconclusive), and a real N-ary indexing mechanism found in Crystals of Arborea

Following on from §8.2's single-script proof of concept, this pass generalized
the renderer and tried to extend it to more locations/titles per the task
brief's priority order.

**`renderIsharForestFrame()` renamed/generalized to `renderIsharLocationFrame()`**
(`tools/shared/ishar-firstperson.ts`) — it always took an arbitrary location
script, just under a FORET-specific name; the rename makes that explicit. No
behavioral change (regression-checked: `VILLAGE` at a fixed test pose renders
the identical 80 placements before and after).

**`VILLAGE.bin` — RENDERED, a second confirmed end-to-end script.**
Disassembled clean (241 instrs, 0 errors); shares `FORET.bin`'s exact
facing-switch + ring-clamp-loop shell **byte-for-byte**, including the whole
per-ring elevation/scale constant table (`-34,-23,-14,-8,-4,-1`), but
dispatches its cell value via a DIFFERENT `cswitch2` (`base=0x19, count=0x18`
— i.e. cell values `-25..-1` select one of 6 repeating sprite-index bases,
`0x1a/0x20/0x26/0x2c/0x32/0x38`, decreasing by 6 per step through the range —
a building-style selector, structurally the direct analogue of FORET's
terrain-type `cswitch1`). Verified against **real** `CONT1.FIC` data: a scan
for cells with sign-extended value in `[-25,-1]` found a real cluster at
`x=52-56,y=14-20` (values `-25,-21,-20,-19,-17,-16,-15,-14,-11,-10,-9`) —
independently matching this project's own earlier visual-inspection note (§9.3
below / §9.1's table) that this exact area of `CONT1` shows "building/compound
rectangles." Rendered 4 test poses near this cluster (facing each cardinal
direction) — placement counts 30-80, all real, non-degenerate, varied-size
(16×15 up to 80×40) decoded bitmaps, **visually confirmed via `Read`**: all
four frames show a coherent, recognizable timber-framed building silhouette
(large triangular roof trusses, repeated vertical support beams, small
fence-post-like accent elements) — a substantially MORE legible result than
FORET's abstract textured band, and unambiguously building-shaped, not
foliage-shaped. Exported as a browser asset
(`public/assets/ishar/amigaaga/scripts/village.bin`,
`tools/ishar/amigaaga/scripts.ts`) and wired into the walker (see below).

**`TEMPLE.bin` — attempted end-to-end, INCONCLUSIVE (not shipped).**
Disassembles clean (252 instrs, 0 errors), same shell shape (elevation table
byte-identical, ring cap 5 rather than 6), own cell dispatch `cswitch2
base=-10 count=6` (values `[-10,-4]`). A scan of `CONT1-6.FIC` found only 4
real cells in this range corpus-wide; the best (`CONT4.FIC` value `-8` at
`(67,26)`) was used to drive a real render, producing only 7 script
placements (19 with the `FOND` backdrop) — the composited frame shows no
visible foreground structure (just backdrop + placeholder ground), unlike
VILLAGE's clearly-legible result. Two candidate branches in TEMPLE's own cell
dispatch place a large mirrored pillar-pair (facing N/S) vs. a single small
facade sprite (facing E/W, `cjsr 0x5f3`) — the tested pose hit the small-sprite
branch, which may simply be too small/distant to read at this ring depth
rather than evidence of a decode error. **Not wired into the walker or
counted as a confirmed render** — reported here as an honest partial result,
not a success.

**`RAMPART.bin`/`PLAINE.bin` — disassembled only.** Both disassemble clean
(439 / 295 instrs, 0 errors) under the identical facing-switch + ring-loop
shell (RAMPART's ring cap is 7, not 6/5 like the others). Neither script's own
cell-dispatch table was traced, and neither was executed end-to-end, this
session — pure time-budget triage, not a blocker found.

**Ishar 2/3 — not attempted this session** (deferred; the task brief treated
this as optional once items 1-3 consumed the available effort — see
`docs/ishar/TODO.md`).

**Crystals of Arborea — a genuinely different, richer indexing mechanism
found; NOT solved.** Crystals ships several scripts sharing the IDENTICAL
facing-switch + ring-loop shell as Ishar 1's outdoor scripts (`ARBRE.CO`
351 instrs, `NPLAINE.CO` 314, `PLAGES.CO` 277, `CAVINT.CO` 439 — all 0
disassembly errors, using Crystals' own global offsets `0x2b38/0x2b39/0x2b3a`
for party X/Y/facing in place of Ishar 1's `0x137c/0x137d/0x137e`), confirming
the engine-wide scene-compositor convention transfers across titles as
expected. Also found a real, previously-undocumented content-loading
mechanism: `MAIN.CO`'s own bytecode (`cfopen("INIT.FIC",2)` +
`cfreadb(addr=0x7c, len=0x2a4e=10830)`, byte-exact against the real
`INIT.FIC` file size) loads the WHOLE 10,830-byte file into
`basemain+0x7c` in ONE read, spanning many separately-`cdim`-declared arrays
(`off=0x7c count=2 dims=[2,114]`, `off=0x2ace count=1 dims=[15]`,
`off=0x2b42 count=1 dims=[15]`, ...) — a genuine parallel to Ishar 1's
`EN1.FIC` scatter-array convention (§9.3) done as one big block read instead
of many small ones.

> **Correction (2026-09-02 follow-up pass): the N-ary indexing formula below
> is now SOLVED, not just traced-to-source.** `ARBRE.bin` renders a real,
> unambiguous forest scene end-to-end (4 real positions/facings, all
> visually confirmed via `Read` as coherent multi-tree first-person views);
> `NPLAINE.bin` renders a semantically-distinct sparse low-vegetation band at
> the same test position. The role assignment left open below (which popped
> value pairs with which `dims` entry, and `omainb(0x2b3c)`'s real role) is
> now pinned down: `index = direct + 2*pop() + 114*pop()`, where the FIRST
> `pop()` (multiplied by `dims[0]=2`) is the LAST-pushed eval-stack value and
> the SECOND `pop()` (multiplied by `dims[1]=114`) is the FIRST-pushed value
> (`tabchar()`'s `*acc++` reads the SAME direction `opushacc`/`opile` push/pop
> the stack, i.e. LIFO — a detail the original best-effort attempt below got
> backwards). `omainb(0x2b3c)` (the `direct`/`varD7` term) has no writer in
> this session's reached CFG and defaults to 0, which resolves to what turned
> out to be the OUTDOOR terrain layer (`Z=0`); an untested `Z=1` layer, found
> by the same array-wide visual scan, is a dense grid of rectangular room/
> building outlines — plausibly the indoor/`CAVINT`-side content, not
> confirmed (see `tools/shared/crystals-firstperson.ts`'s module doc for the
> full derivation and verification chain, and
> `docs/crystalsofarborea/amiga/data-structure.md` §8 for the per-title
> write-up). Wired into `tools/walker/games-crystalsofarborea.ts` (`KeyF`
> toggle, `KeyC` cycles `ARBRE`/`NPLAINE`).
>
> **Correction (2026-11-22):** "SOLVED"/"visually confirmed" means the
> frames look coherent. Crystals of Arborea has not been checked against
> the game. The Ishar 1/2 oracle pass (§8.8) showed that coherent-looking
> single-script frames can still be far from the real view: the game draws
> a union of scripts, the backdrop alternates, and the background is
> palette 0. Read ARBRE/NPLAINE as RENDERED.

ARBRE/PLAGES/NPLAINE/CAVINT's own `omaintc(0x7c)` reads push **TWO**
values before the indexed read (`[odirb(0x24) opushacc odirb(0x25) opushacc
omainb(0x2b3c) omaintc(0x7c)]`), not Ishar 1's one — because `basemain+0x7c`
is `cdim`-declared with `count=2` (two dimensions), not Ishar 1's `count=1`.
Tracing the real VM's `tabchar()` (`github.com/maestun/alis`'s `alis.c:1431`)
and `cdim`'s own runtime write algorithm (`opcodes.c:613`) shows `omaintc` is
genuinely **N-ary**, not a fixed 2-value `(x,y)` read as this project's
interpreter previously hardcoded: `result = addr + varD7 + Σ dims[i] *
pop()` for `i` in `0..count-1`, where `count`/`dims` are written into vram
just before the array's base by `cdim`, and each `pop()` consumes one
eval-stack value in LIFO order (most-recently-pushed first). Ishar 1's CONT
grids are the `count=1` special case (matches the already-confirmed
`cell = grid[y*width+x]` formula exactly). **`alis-interp.ts`'s `SceneEnv`
was generalized to this real formula** (`readGrid(addr, pop, direct)` — a
`pop()` closure instead of a fixed `(x,y)` pair; Ishar 1's own `SceneEnv` in
`ishar-firstperson.ts` was updated to call `pop()` once, reproducing the old
behavior exactly — regression-verified via VILLAGE's unchanged 80-placement
count). A best-effort Crystals-specific formula (`address = direct +
dims[0]*pop1 + dims[1]*pop2 = direct + 2*p1 + 114*p2`, using real `INIT.FIC`
bytes) was tried against `ARBRE.bin` — it produced a highly-suspicious
**600 placements** (far beyond any Ishar script's observed range of
9-116) with the rendered frame showing nothing (all placements land
off-screen), a strong signal that the specific role assignment (which popped
value pairs with which `dims` entry, and what `omainb(0x2b3c)`'s real
semantic meaning is) is **not yet correctly resolved**. This is reported
honestly as an OPEN, NOT-shipped, NOT-wired finding at the time — see the
correction block above this paragraph for the resolution (the role
assignment was the LIFO pop order, not the formula itself, which was already
right). Kept here as the paths-tried record: `crystals-local-scene-array-
indexing` is now SOLVED and its row removed from `docs/ishar/TODO.md`.

### 8.4 Fourth pass (2026-09-02) — `RAMPART.bin`/`PLAINE.bin` RENDERED by disassembling each script's own cell-value dispatch

§8.2/§8.3 left `RAMPART.bin` and `PLAINE.bin` at "disassembles clean under
the same shell shape, not traced further" — the same gap `TEMPLE.bin` fell
into (a real matching cell found, but not from the script's *own* declared
dispatch range, just a guessed test position). This pass closed both by
**disassembling each script's own `cswitch1`/`cswitch2` cell-value dispatch
instruction directly** (`tools/shared/alis-disasm.ts`, no new tooling
needed) rather than guessing a test position first, then scanning the real
`CONT*.FIC` grids for cells the script's own dispatch actually accepts —
the same method §8.3 used for `VILLAGE.bin`, generalized to both remaining
scripts (and, in Crystals' case, revealing a real correction — see the next
section).

**`PLAINE.bin` ("plains") — RENDERED.** Its own cell dispatch is a
`cswitch1` on `odirb(0x1c)` (fed from `omaintc(0x80)`/`omaintc(0x234a)`,
the same CONT-grid read every outdoor script uses) with an explicit value
set: `{-27, -26, 12, 13, 14, ..., 25, 34, 35, 36, 37}` (20 distinct values —
a sorted-linear-scan dispatch, not a contiguous range like FORET/VILLAGE's
`cswitch2`s). A scan of `CONT1.FIC` for cells in that set found **1,039
matches** — this terrain type is common, unlike VILLAGE's tight compound
cluster. Rendered 4 test poses near a dense cluster
(`(25,9)`/`(30,10)`/`(40,8)`/`(20,14)`, facing N/E/S/W): placement counts
39/347/81/169 (real, varied, non-degenerate). **Visually confirmed via
`Read`**: all four frames show a wide, textured grey-toned grass/field band
along the ground plus small rounded shrub/bush clumps in the foreground —
open, low vegetation, semantically distinct from FORET's dense tree-line
band and VILLAGE's angular building silhouette.

**`RAMPART.bin` ("fortress rampart") — RENDERED.** Its own dispatch is a
`cswitch2` on `odirb(0x26)` with `base=-100, count=11` — i.e. `index =
value - 100`, valid for `index` in `0..11`, so the accepted cell-value range
is **exactly `100..111`** (12 contiguous values, structurally the same
"cswitch2 on a small contiguous range" shape as VILLAGE's building selector,
just with a different base/sign). A scan of all 6 `CONT<n>.FIC` files found
**zero** matches in `CONT1`/`CONT2`/`CONT5`/`CONT6` but **101 matches in
CONT3 and 58 in CONT4** — and plotting the hits shows something no other
script's cluster has shown yet: a **closed polygon perimeter** (real cell
coordinates trace a rough pentagon: `(71-77,16-17)` → `(78-86,18-29)` →
`(83-87,22-37)` → `(78-84,38-44)` → `(56-71,29-45)` → `(58-66,18-27)` → back
to start), unmistakably a fortification wall enclosing an interior area —
exactly what "rampart" predicts, and a stronger structural match than any
other script's cluster shape so far (FORET/PLAINE are diffuse fields,
VILLAGE is a compact blob, this is a closed ring). Rendered 4 test poses
near/inside this ring in `CONT3.FIC` (`(65,22)` facing N/E, `(75,40)`
facing S, `(60,27)` facing W): placement counts 20/12/18/59. **Visually
confirmed via `Read`** for 3 of 4 poses: tall, narrow, angular
vertical silhouettes rising well above the horizon/tree-line — read as
towers/wall segments, a visual character no other rendered script shows
(everything else stays low and horizontal). The 4th pose (facing E from
`(65,22)`) shows only backdrop+ground with no visible foreground structure
despite 12 non-zero placements — honestly reported as "wall not currently
in view at this specific facing," the same kind of facing-dependent gap
already documented for FORET/TEMPLE, not a decode failure (the OTHER 3
poses from nearby positions are unambiguous).

**Shipped**: both scripts added to `LOCATION_SCRIPTS` in
`tools/ishar/amigaaga/scripts.ts` (exported as
`public/assets/ishar/amigaaga/scripts/{plaine,rampart}.bin`) and to
`tools/walker/games-ishar.ts`'s `KeyC` cycle. `RAMPART.bin`'s real cluster
being in `CONT3`/`CONT4` (not `CONT1`, unlike every other wired script)
meant `firstPersonAvailable`'s region gate was widened from `CONT1`-only to
`CONT1|CONT3|CONT4` — the existing "any script against any region" test-
bench convention (§8.2/§8.3) already tolerated a script rendering nothing
useful outside its own confirmed region, so this is a pure widening, not a
new mechanism.

### 8.5 Crystals of Arborea companion pass (2026-09-02) — `PLAGES.bin`/`CAVINT.bin` RENDERED, and a real correction to the `sceneLayer`/`CAVINT` guess

See `docs/crystalsofarborea/amiga/data-structure.md` §8's correction block
for the full write-up (same method as §8.4 above, applied to Crystals'
`INIT.FIC` local-scene array instead of Ishar's `CONT*.FIC` grids). Summary:
`PLAGES.bin` ("beaches") RENDERS a rocky/dune coastal terrain at 4 real
positions found from its own `cswitch1` dispatch (`{-25..-20, 50}`).
`CAVINT.bin` ("cave interior") also RENDERS, but needed a real correction:
its own `cswitch1` dispatch (`{-94..-90, -79..-70, 80..85}`) reads the
identical default-0 `omainb(0x2b3c)` `sceneLayer` global as every other
Crystals script (no writer in reached CFG, same as `ARBRE`/`PLAGES`) — yet
none of its accepted values exist anywhere in `INIT.FIC`'s Z=0 sub-array.
They DO exist, densely (1,947 matches, forming real closed room/wall
outlines), in the Z=1 sub-array — meaning the real game must set this
global to 1 somewhere in `CAVINT`'s own launch path (outside the script's
own bytecode, e.g. `MAIN.CO`'s scene dispatcher), not that `CAVINT` reads
Z=0 like everything else. This **confirms** (via real disassembly + real
cell matching, not the earlier untested guess) the previous session's
structural hunch that Z=1 is the indoor/room-outline layer — the earlier
"tested with `sceneLayer=1`, blank frame, INCONCLUSIVE" result was a wrong
TEST POSITION, not a wrong layer guess.

### 8.6 Generalizing to Ishar 2/3 (2026-09-01) — Ishar 2 CONFIRMED (two scripts), Ishar 3 attempted and left OPEN

Task: generalize the proven mechanism (§8.2-8.5) to Ishar 2/3, reusing
`computeScenePlacements()`/`compositeFrame()`/`fillPlaceholderSkyGround()`
unchanged (per the `crystals-firstperson.ts` precedent) rather than
reinventing them.

**Ishar 2 — CONFIRMED, RENDERED.** Dungeon files (`DJ*.DO`) were tried
first (the task's own initial suggestion) and rejected: `DJ1.bin` disassembles
as a 100 KB, 1,303-instruction script with a genuinely different
rectangular-area-scan structure, not the simple facing/ring-loop shell.
Pivoting to Ishar 2's own OUTDOOR location scripts (`FORET1.DO`, `VILLE.DO`,
`PLAINE1.DO`, `ARBO.DO`, `MONTAGNE.DO`) found they share Ishar 1's exact
facing/ring-loop shell byte-for-byte in STRUCTURE — only addresses and
tuning constants differ. This structural correspondence (same shell, same
operand-position roles feeding `omaintc`, only the literal addresses/
constants swapped) is the evidence for:

> **Correction (2026-11-13):** names now `partyRow = 0x2ab4`,
> `partyCol = 0x2ab5`; the grid read was transposed and the horizon is 65
> window-relative, not 78 — see § "2026-11-13 follow-up".

- `ISHAR2_GLOBALS`: `partyX = 0x2ab4`, `partyY = 0x2ab5`,
  `partyFacing = 0x2ab6` (a `cswitch2 base=-1 count=3` on `0x2ab6`, matching
  Ishar 1's `rawValue = facingIndex + 1` convention exactly — confirmed
  empirically: facing-block=1's world-Y update direction matches Ishar 1's
  own facing-value-1 block), `gridBufferA = 0x80`, `gridBufferB = 0x159c`.
- `ISHAR2_GAME_SCREEN = {xCenter:127, horizonY:78, width:255, height:112}`,
  from `MAIN.bin`'s own `cdefsc scridx=0x000e` config block (same field
  offsets as Ishar 1's own `cdefsc` block) — byte-identical to Ishar 3's own
  block (see below), both distinct from Ishar 1's.

Unlike Ishar 1 (one shared `FOND.bin` for every outdoor script), **Ishar 2
ships a PER-LOCATION backdrop file** (`FOND1.DO` for `FORET1.DO`,
`FVILLE.DO` for `VILLE.DO`).

RENDERED end-to-end, 9 real position/facing combinations, all visually
distinct and non-degenerate (`tools/.scratch/probe-ishar2*.ts`, PNGs
inspected via `Read`):

- `FORET1.bin` + `FOND1.bin` against real `CONT1.FIC` cells (terrain
  dispatch `cswitch2 base=-30 count=3`, i.e. sign-extended cell value in
  `[30,33]` — a dense 563-cell cluster around x=8-45,y=48+): `(20,50)` all
  4 facings + `(30,55)` facing N — 5 renders, all show coherent, clearly
  tree-like branching/root structures against sky+water, each facing/
  position producing a visibly different composition (e.g. `(30,55,N)`
  shows a horizon tree-line with a wide water gap, `(20,50,E)` shows
  multiple distinct tree clusters spread across the frame).
- `VILLE.bin` + `FVILLE.bin` against real `CONT3.FIC` cells: `(35,9)` all 4
  facings — 4 renders, each showing a recognizable row of building
  roofs/walls along the horizon over a cobblestone ground, with clearly
  different building silhouettes per facing (N: a continuous roofline; E: a
  fence/gate structure plus a tall tower; S: a stacked-wall/brick
  structure).

Minor open caveat: `FORET1.bin`'s runs hit the interpreter's
`STEP_BUDGET` (200,000 steps, `alis-interp.ts`) before naturally
terminating (`'step budget exceeded -- aborting run'` warning) — the
rendered frames still look coherent (near-field content composites first),
so this doesn't block shipping, but a fuller/more distant background may be
missing for this specific script. Not investigated further this session.

`ARBO.bin`/`PLAINE1.bin`/`MONTAGNE.bin` disassemble clean under the same
shell (0 decode errors) but weren't exercised end-to-end — `MONTAGNE.bin`
is structurally more complex (1,462 instructions vs. ~200-500, 8
`cswitch2` sites instead of 2), likely a multi-sub-biome script, out of
scope this pass.

Shipped: `tools/shared/ishar2-firstperson.ts` (mirrors
`crystals-firstperson.ts`'s module shape: `ISHAR2_GLOBALS`,
`ISHAR2_GAME_SCREEN`, `renderIshar2LocationFrame()`), export pipeline
`tools/ishar2/amigaaga/scripts.ts` (ships `foret1.bin`/`fond1.bin`/
`ville.bin`/`fville.bin` under `public/assets/ishar2/amigaaga/scripts/`),
and `tools/walker/games-ishar.ts` generalized to dispatch the render
function and location-script table per game id (`LOCATION_SCRIPTS`,
`RENDER_FRAME`, both keyed by `IsharGameId`) — `KeyF`/`KeyC` now work
identically for Ishar 2 as they already did for Ishar 1.

**Ishar 3 — attempted, NOT achieved this session. Left OPEN, well-scoped.**
The same structural-correspondence approach found:

> **Correction (2026-11-13):** `0x14b6` is the grid COLUMN (D7) and
> `0x257` the ROW (popped); the read was transposed, the facing table is
> now `[1, 2, -1, -2]` in the transposed walker frame, and the "lateral
> bound" quirk below was an interpreter `opile` operand-order bug — see
> § "2026-11-13 follow-up".

- `ISHAR3_GLOBALS`: `partyX = 0x14b6` (clamped against 57, matching
  `ISHAR_REGION_LAYOUT.ishar3.width`), `partyY = 0x257` (clamped against
  82, matching `.height`), `partyFacing = 0x14b7`, `gridBufferA = 0x260`,
  `gridBufferB = 0x14ae` (the latter two match §9's already-confirmed
  `MAIN.bin` loader trace) — CONFIRMED by disassembly.
- A facing dispatch (`cswitch2 base=2 count=4`, targets
  `[869,608,1126,82,345]`) exists at a position analogous to Ishar 1/2's,
  and a 4-entry raw-value table (`ISHAR3_FACING_RAW = [-2,-1,2,1]` for
  N/E/S/W) was derived by tracing which world-coordinate axis/sign each of
  the 4 non-default target blocks updates.
- `ISHAR3_GAME_SCREEN` is byte-identical to Ishar 2's `cdefsc` block.

**However, rendering `FORET.bin` (+ `FFORET.bin`) against real `CONT4-3.FIC`
cells produces a noisy, non-forest-like image at every position/facing
tried** (5 positions across 2 test cells, one near a region edge and one
well interior — ruling out an edge-clamp artifact). Root-caused (not just
observed) via direct disassembly of the shared per-cell subroutine chain
(`cjsr target=1127` at four call sites in `FORET.bin`, decimal target 1127
= file offset `0x467`, itself immediately calling `cjsr target=1747` =
`0x6d3`, the ring-depth-to-screen-scale table): **Ishar 3's outdoor scripts
use a materially different, more complex shell than Ishar 1/2.** Instead of
a single facing-SELECTED forward-scan (one of 4 blocks executes, chosen by
the facing dispatch), Ishar 3's `FORET.bin` executes **all 4 of a
"diamond scan" set of blocks unconditionally** (found via `grep`-ing every
`cjsr target=1127` call site — 4 distinct call sites, none behind the
facing `cswitch2`), each sweeping a depth x lateral double loop along a
DIFFERENT pair of world axes (two blocks feed the lateral loop variable into
world-Y with a fixed world-X depth offset; the other two feed it into
world-X with a fixed world-Y depth offset — i.e. north/south/east/west
strips around the player, not one forward frustum). The per-cell
screen-projection formula (`sdirw(0x5e) = odirb(0x58) * scaleConstant[ring]`,
found in the shared `0x6d3` subroutine) is confirmed structurally sound in
isolation — but the OUTER ring loop's lateral-bound narrowing/widening logic
(`0x59` ring counter decrementing, `0x54`/`0x55` lateral bounds
accumulate-unless-clamped each ring) allows the observed lateral magnitude
to reach ~28-49 in practice, not the ~7 the initial one-time clamp suggests
— multiplied by scale constants up to 192, this produces on-screen x-offsets
from -9,408 to +1,197 against a 255px-wide screen (confirmed via direct
instrumentation of `runIsharScene()`'s raw placement list, not just the
final composited image).

**Confirmed NOT script-specific**: `JUNGLE.bin` (paired `FJUNGLE.bin`)
shares the byte-identical shell shape — also exactly 4 `cjsr target=1127`
call sites, 0 decode errors — so this is a title-wide structural
difference in Ishar 3's outdoor renderer, not a `FORET.bin` quirk.

Paths tried (all on real `FORET.bin`/`JUNGLE.bin` bytes, not synthetic
data):

| Approach | Result | Why it failed |
|---|---|---|
| Structural-correspondence global/facing derivation (the approach that worked for Ishar 2) | Globals/screen constants confirmed; render still broken | Correspondence holds for the FACING dispatch and globals, but Ishar 3's terrain-scan CONTROL FLOW is a different shape (4 unconditional quadrant blocks, not 1 facing-selected block) — the assumption "same shell, only addresses differ" was true for Ishar 2 but false for Ishar 3's scan structure specifically |
| Test at 5 positions/facings against `FORET.bin` | All 5 renders equally noisy/wrong | Rules out a single bad test position; the bug is structural, not position-dependent |
| Interior vs. near-edge test position (`(7,3)` vs `(28,40)` in a 57x82 grid) | Both produce wildly out-of-range x (`-9,408..1,197` and `-5,376..384` respectively) | Rules out an edge-clamp artifact as the sole cause — the out-of-range magnitude scales with position but never resolves to a plausible range |
| Direct instrumentation of `runIsharScene()`'s raw placement list (bypassing composite-leaf `dx`/`dy`/`dz` offsets) | Confirmed the huge x values originate at the `cputnat`/`cxputat` placement-command level itself, not in `resolveIsharComposite()`'s composite expansion | Narrowed the bug to the script's own coordinate-computation subroutine, not the shared renderer library |
| Traced the shared per-cell subroutine chain (`0x467`->`0x6d3`, the ring-scale table) to its full body | Formula itself (`lateral * scaleConstant[ring]`) is internally consistent and looks correct in isolation | The bug is in what feeds "lateral" into that formula — the OUTER ring-loop bound-narrowing logic across 4 differently-shaped scan blocks, which needs a full CFG-level re-derivation, not a one-function read |
| `JUNGLE.bin` as an alternative script (this session's own planned fallback) | Confirmed the identical 4x-`cjsr`-1127 shell shape (same call-site count, 0 decode errors) | Rules out "just try a simpler script" — the shell difference is title-wide, not one script's authoring quirk |

Not escalated to `re-oracle` this session: the negative is well-scoped (a
specific, named structural difference — 4 unconditional quadrant blocks vs.
1 facing-selected block — with concrete file offsets and evidence, not a
vague "doesn't work"), and the task's own instructions explicitly permit
leaving one title as a scoped follow-up when the other is solid. A future
pass should fully disassemble all 4 scan blocks' lateral-bound
narrow/widen logic (the `0x37c`-`0x466`-shaped tail already partially read
above) to determine which block (if any) corresponds to the "forward
view" and whether the other 3 feed a DIFFERENT, not-yet-found screen
formula rather than the shared `0x6d3` one.

`ishar3-firstperson.ts` is left in the tree (globals/facing table/screen
constants are genuinely CONFIRMED and may be useful groundwork), but its
module doc no longer claims a working render, and it is NOT wired into
`tools/walker/games-ishar.ts` (`LOCATION_SCRIPTS.ishar3 = []`).

> **Correction (2026-09-02):** the "4 unconditional quadrant blocks" verdict
> above was WRONG — a genuine misdiagnosis, not a hard structural limitation.
> The prior pass's evidence ("4 distinct `cjsr target=1127` call sites, none
> gated by the facing `cswitch2`") only checked that no SINGLE gate wrapped
> all 4 sites textually; it never checked CFG reachability from the `cswitch2`
> dispatch itself. A full disassembly this session (`FORET.bin`, entry
> `scriptEntryPoint()`-derived, 247 instructions, 0 decode errors) shows:
>
> - The `cswitch2 base=2 count=4` at file offset `0x3c` has 5 targets
>   (`[869, 608, 1126, 82, 345]`); target `1126` (`0x466`) is a bare `cret`
>   (the value=0/out-of-range no-op case).
> - Each of the OTHER 4 targets (`0x365`=N, `0x260`=E, `0x159`=S, `0x52`=W —
>   matching `ISHAR3_FACING_RAW`) is its OWN self-contained block: its own
>   depth-cap setup (`0x56`/`0x59`, bounded by the depth-axis global capped
>   at 7), its own lateral-bound setup (`0x54`/`0x55`, bounded by the
>   lateral-axis global against the region's OTHER dimension), its own ring
>   loop with its own `cjsr target=1127` call site — and EVERY block ends
>   with `cjmp target=1126` (0x466, the shared `cret`), not a fallthrough
>   into the next block.
> - This is EXACTLY Ishar 1/2's shell shape (one facing-selected block, not
>   4 unconditional ones) — the earlier pass's "materially different shell"
>   conclusion doesn't hold up under a real CFG trace. See
>   `false-positive-bytecode-hit-without-cfg-reachability.md` — this is a
>   textbook instance of that pitfall: a flat opcode-occurrence grep mistaken
>   for a liveness/reachability proof.
> - Independently double-checked the interpreter's comparison-operator
>   semantics against `github.com/maestun/alis`'s real source
>   (`src/opernames.c`'s `readexec_opername_saveD7()` + `osup()`: saves the
>   PRE-token accumulator into `varD6`, reads the operand into `varD7`, then
>   `varD7 = (varD6 > varD7) ? -1 : 0`) — confirms `alis-interp.ts`'s
>   `applyBinary(op, accBefore, newOperand)` convention is correct, ruling
>   out an operand-order decode bug as an alternative explanation.
>
> **Result: `renderIshar3LocationFrame()` needed NO code change.** Running
> the existing, unmodified interpreter/`SceneEnv` against real `FORET.bin`/
> `JUNGLE.bin` bytecode and real `CONT4-3.FIC` grid cells at 7 real
> position/facing combinations (`(28,41)` all 4 facings, `(15,20)` facing N,
> `(40,60)` facing S, plus JUNGLE at `(28,41)` facing N) produced coherent,
> non-degenerate first-person frames for 6/7 (visually inspected via `Read`:
> distinct tree/foliage silhouette shapes against a sky/ground split,
> different per facing/position — `(40,60)` facing S rendered only the
> backdrop with 2 foreground placements, an empty-but-not-garbage scene,
> plausibly because no FOREST_SET-matching cell falls within view from that
> specific pose). `JUNGLE.bin`'s own cell-value dispatch (`cswitch2
> base=-7 count=26`, accepted range `[-7,19]`) is much broader than
> FORET's explicit `cswitch1` list and doesn't discriminate one
> `CONT<n>-3.FIC` region from another the way FORET's does (a corpus scan
> found `CONT4-3.FIC` has by far the strongest FOREST_SET match — 4,057/4,674
> cells, 87% — but every region matches JUNGLE's broader set at 50-90%), so
> JUNGLE is shipped against the same `CONT4-3.FIC` region as FORET on the
> strength of its own real, non-degenerate render rather than an
> independently-pinned canonical region.
>
> **The residual "lateral bound can widen instead of shrink" anomaly is
> real** (re-derived and confirmed by disassembly, not retracted) but turns
> out to be empirically HARMLESS for interior party positions: `blit()`'s
> per-pixel clip silently drops placements whose computed screen X falls
> outside the visible range, and for an interior position the vast majority
> of VISIBLE (in-range) pixels come from the correctly-scaled near rings.
> Direct instrumentation confirmed raw placement x-offsets at `(28,41)`
> facing N span `-5,376..384` (matching the "widens to ~28-49 cells laterally,
> times up to 192 scale" mechanism previously found) while the COMPOSITED,
> clipped frame still shows a clean, recognizable scene. Testing a
> near-CORNER position (`(7,3)`, both axes close to their own edges
> simultaneously — the previous session's own test position) DOES show a
> visibly messier, less-structured result than any interior position, which
> is consistent with this quirk being real and position-dependent, just not
> disqualifying for normal (non-corner) play. Not investigated further —
> low priority, doesn't block shipping.
>
> Shipped this session: `tools/ishar3/amigaaga/scripts.ts` (exports
> `foret`/`fforet`/`jungle`/`fjungle` to
> `public/assets/ishar3/amigaaga/scripts/`, matching Ishar 1/2's own
> `scripts.ts` convention — not wired into `npm run`), and
> `tools/walker/games-ishar.ts`'s `LOCATION_SCRIPTS.ishar3`/`RENDER_FRAME.ishar3`
> now dispatch to `renderIshar3LocationFrame()` exactly like Ishar 1/2 — `KeyF`/
> `KeyC` work identically for Ishar 3 now. `ishar3-firstperson.ts`'s module doc
> has been rewritten to match (CONFIRMED, not "attempted, not achieved").
>
> **Correction (2026-11-22):** "CONFIRMED" here meant "renders coherent
> frames", not "matches the game". The oracle pass (§8.8) found:
>
> - In Ishar 1/2 the game never runs one location script alone.
> - The single-script renderers reached 0-31% of the game's placements.
> - Ishar 3's FORET/JUNGLE frames have not been compared against the game
>   at all. Its scripted boot works only in wall-clock mode and its scene
>   group is untraced.
>
> Read FORET/JUNGLE as RENDERED, not CONFIRMED.

### 8.7 Fifth pass on Ishar 1 (2026-09-02) — `TEMPLE.bin` RENDERED, superseding the §8.3 INCONCLUSIVE verdict

§8.3 left `TEMPLE.bin` at "attempted end-to-end, INCONCLUSIVE": its own
`cswitch2 base=-10 count=6` dispatch was read as accepting cell values
`[-10,-4]`, a scan of `CONT1-6.FIC` found only 4 matching cells
corpus-wide, and the one rendered position produced just 7 placements with
no visible foreground structure. This pass re-derived the dispatch from
scratch (re-disassembling `TEMPLE.bin`'s own `cswitch2` at file-relative
bytecode offset `0x4c9`, confirmed byte-for-byte against the raw bytes:
`expr=odirb(33)`, `count=6`, `base=-10`) and found the earlier value range
was **wrong — a sign error, not a data absence**.

**The fix**: `alis`'s own `opcodes.c` `cswitch2()` (lines 743-761,
vendored copy at `/tmp/.../scratchpad/alis/src/opcodes.c` from an earlier
`re-oracle` escalation) reads `alis.varD7 += script_read16()` (i.e.
`varD7 = value + base`) and then tests `0 <= varD7 <= count`, so the real
relationship is **`index = value + base`**, equivalently `value = index -
base`. Applying this correctly to `base=-10`, `count=6` (7 slots, index
`0..6`) gives `value = index - (-10) = index + 10`, i.e. the real accepted
range is **`[10,16]`**, not `[-10,-4]` as the earlier pass computed
(apparently by using `value = index + base` instead). Cross-checked against
two ALREADY-CONFIRMED dispatches in this same doc using the same
`value = index - base` formula: RAMPART's `base=-100,count=11` gives
`[100,111]` (matches §8.4's cited range exactly) and VILLAGE's
`base=0x19,count=0x18` gives `[-25,-1]` (matches §8.2/§8.3's cited range
exactly) — both already-shipped, visually-confirmed renders are consistent
with the corrected formula, confirming the formula itself (not just this
one instance) and isolating the earlier TEMPLE-specific error to that one
derivation.

**Scan result**: cells with sign-extended value in `{10,...,16}` are
common across the WHOLE corpus (CONT1: 165, CONT2: 1,112, CONT3: 65,
CONT4: 169, CONT5: 818, CONT6: 42 matches) — not "4 cells total" as the
wrong range implied. This terrain code is evidently a common decorative
feature (like PLAINE's terrain, not a single unique building placement
like VILLAGE's compound), present in every region; this pass only
rendered/visually-confirmed `CONT3`, `CONT4`, and `CONT6` (`regionPattern`
is scoped to those three, consistent with the project's "test-bench, not
exhaustive" convention for `firstPersonAvailable`).

**Disassembling the two content-placing branches** (values 10/11/12 to
subroutine `0x5f3`; values 15/16 to subroutine `0x63a`; values 13/14
return immediately with no placement) found a real, coherent architectural
design, not arbitrary dispatch noise: values 11/12 test
`facing==East OR facing==West` (`omainb(0x137e)`, the confirmed party-facing
global) and, when FALSE (i.e. facing North or South — looking straight
down a corridor), place a **MIRRORED PAIR** of the same sprite at lateral
offsets `dx=∓99` (value 11) or `dx=∓113` (value 12) via one `cputnat` +
one `cxputat` call sharing a scratch var (`sdirb(40)`) set to `-99`/`+99`
(or `-113`/`+113`) between them — a textbook "two columns flanking a
path" layout. When TRUE (facing East/West — looking across the corridor),
it instead calls the shared small-facade subroutine (`0x5f3`, gated
further by a toggle byte `odirb(42)` alternating between two sprite
indices). Values 15/16 place a single (non-mirrored) object via
subroutine `0x63a`, each suppressed for exactly one facing (15 hides when
facing North, 16 hides when facing South) — plausibly a landmark object
whose sprite is only drawn from angles where it isn't edge-on to the
camera. Value 10 has no mirrored-pair branch (only the small-facade-or-
nothing choice).

**Rendered 6 test poses** (`renderIsharLocationFrame`, `TEMPLE.bin` +
its own backdrop `FTEMPLE.bin` — see below): `CONT4 (20,20) facing N`
(15 placements), `CONT4 (20,7) facing S` (26 placements), `CONT3 (54,12)
facing N` (5 placements), `CONT3 (55,49) facing N` (11 placements),
`CONT6 (50,17) facing S` (13 placements), `CONT6 (50,23) facing N` (13
placements) — all real, non-degenerate, varied placement counts.
**Visually confirmed via `Read`**: the `CONT4 facing S` pose shows two
clearly SYMMETRIC vertical pillar/column shapes flanking a dark
central archway, against a mottled stone-arch backdrop — an unmistakably
temple/architectural composition, visually distinct from every other
rendered script (FORET's tree-line, VILLAGE's timber building, PLAINE's
grass field, RAMPART's fortress walls). The other 5 poses show a single
thin pillar/pole silhouette or a dark building-block silhouette against
the same stone-arch backdrop — coherent and varied, though less
dramatically legible than the paired-pillar pose.

**A previously-undocumented per-location backdrop convention found for
Ishar 1**: `MAIN.bin`'s resource manifest (§3) contains a straight-line
`cload(id=68, "ftemple.AO"); cload(id=69, "temple.AO")` instruction pair
at file-relative bytecode offsets `0x1a88`/`0x1a96` — exactly 14 bytes
apart, matching `cload`'s own encoded instruction length exactly, i.e. two
adjacent statements with NO branch between them, not a coincidental
address gap. This means Ishar 1 does NOT uniformly share one `FOND.bin`
backdrop for every outdoor location as §8.2 claimed ("no per-biome
backdrop file exists on disk") — `FTEMPLE.DO` (11,412 B on disk, 17,056 B
decompressed) genuinely exists and is `TEMPLE`'s own companion asset, the
same per-location-backdrop convention already established for Ishar 2
(§8.6's `FOND1.bin`/`FVILLE.bin`). (`FVILLE.DO` also exists in Ishar 1's
own data directory, alongside `VILLAGE.DO` — raising the same question for
the already-shipped `VILLAGE.bin` render, which currently uses the shared
`FOND.bin`; not re-tested this session, see `docs/ishar/TODO.md`.) Both
`FOND.bin` and `FTEMPLE.bin` render plausibly as TEMPLE's backdrop (spot-
checked); `FTEMPLE.bin` was shipped as the default since it is TEMPLE's
own confirmed companion asset per the manifest evidence above.

**Shipped**: `TEMPLE.bin` + `FTEMPLE.bin` exported
(`public/assets/ishar/amigaaga/scripts/{temple,ftemple}.bin`,
`tools/ishar/amigaaga/scripts.ts`) and wired into
`tools/walker/games-ishar.ts`'s `LOCATION_SCRIPTS.ishar` (`fondKey:
'ftemple'`, `regionPattern: /^CONT[346]/i`) and `KeyC` cycle.

> **Correction (later session — `FVILLE.DO`/`VILLAGE.bin` pairing checked
> and REFUTED)**: re-ran the exact zero-gap-adjacency test that confirmed
> `ftemple.AO`/`temple.AO` (§ above) against `fville.AO`/`village.AO` and
> it does NOT hold. `fville.AO` (`cload id=33`) sits at file-relative
> bytecode offset `0x1bdd` inside a totally different region of `MAIN.bin`'s
> manifest — a CAVE-entry dispatch chain (`fcave.AO`/`colcave.AO`/
> `fville.AO`/`mcave.AO`/`scave.AO`/`fcave2.AO`, each `cload` gated by its
> own `cbz`-guarded comparison, interleaved with `telep.AO`/`clive`
> teleport-script calls and `cstore`s to per-cave state flags), not the
> "location scripts" registration zone `ftemple.AO`/`temple.AO` and
> `fond.AO`/`plaine.AO`/`rplaine.AO` occupy. The nearest `.AO` load to
> `fville.AO` is actually `ville.AO` (a DISTINCT resource — `VILLE.DO` also
> exists on disk, separate from `VILLAGE.DO`) two `cload`s later at
> `0x1c48`, but even that pair fails the strict test: `fville.AO`'s
> instruction ends at `0x1bea` while the next `cload` (`telep.AO`) doesn't
> start until `0x1c14` (a 42-byte gap containing real conditional-branch
> bytecode, not a contiguous instruction pair), and `ville.AO` itself isn't
> reached until 40 bytes after `telep.AO` ends. `village.AO` (`VILLAGE.DO`'s
> own resource, confirmed by name) doesn't appear anywhere near `fville.AO`
> at all — its nearest occurrences are ~4,500 bytes later, embedded in the
> monster/creature-roster bulk-registration block (immediately preceded by
> `loup.AO` = "wolf"), which is a dense run where EVERY adjacent pair is
> zero-gap by construction (bulk listing, not a semantic pairing) — a
> useful negative control showing zero-gap adjacency alone isn't sufficient
> evidence outside an isolated context like TEMPLE's. **Conclusion: no
> evidence supports `FVILLE.DO` as `VILLAGE.bin`'s backdrop** — it more
> plausibly belongs to Ishar 1's cave/dungeon-entry system (perhaps a cave
> near/under the village, matching `fcave`/`colcave`/`mcave`/`scave`'s
> naming pattern), a mechanism out of scope here. No code change made;
> `VILLAGE.bin` keeps the shared `FOND.bin` backdrop it already ships with.
> See `docs/ishar/TODO.md` (`ishar-village-backdrop-check`, closed as a
> checked-and-refuted negative, not left open).

**Paths tried** (superseding §8.3's row for this item):

| Approach | Result | Why it failed / succeeded |
|---|---|---|
| §8.3: scan `CONT*.FIC` for `cswitch2` value range `[-10,-4]` (formula `value = index + base`), render the one real hit | 4 matches corpus-wide; rendered frame showed no visible foreground structure | Wrong formula — should be `value = index - base`, confirmed against `opcodes.c` source and two already-shipped dispatches (RAMPART, VILLAGE) using the same formula correctly |
| §8.7 (this pass): re-derive from `opcodes.c` source, scan for `[10,16]` | 165-1,112 matches per region, 6/6 test poses render real, varied, temple-coherent content (paired pillars) | Correct formula; the earlier session's range was simply computed backwards for this one instance (RAMPART/VILLAGE happened to be computed correctly) |

### 8.8 Oracle pass (2026-11-22) — what the game actually draws, measured pose by pose

This pass checked crawl against the game itself. `tools/ishar/oracle/`
builds [`maestun/alis`](https://github.com/maestun/alis) (MIT) with a small
harness patch. The harness runs the retail scripts headless, frame-locked
and from a savestate. It dumps the frame and the live display list, which
gives every sprite's owner script, slot, depth, mirror flag and screen box.
Crawl's interpreter was partly written from the alis sources, so agreement
is not a fully independent check of the Amiga original. It is, however, a
direct check of crawl against a running game rather than against
plausibility.

**What the game does (Ishar 1, traced; Ishar 2's start region, measured):**

1. **The view is the union of a script group.** MAIN keeps a region code
   (`0x1508`). Its `cswitch2` at `+0x188d`/`+0x1c88` loads and starts a whole
   group:
   - region 1/3/4: FOND, RPLAINE, PLAINE, ARBRE;
   - region 2/5: FOND, RPLAINE, FORET, FBUIS;
   - region 6: FTEMPLE + TEMPLE;
   - towns 13/14: FVILLE, VILLE, FONTAINE.

   Every script in the group scans the view and draws only its own cell
   values. The walker's one-script `KeyC` cycle never matched any real
   frame.
2. **Zone add-ons.** GERDEP `+0x1baf` holds per-region gate rules that
   rewrite the sub-zone `0x3eac` after each step. For example, in region 1:
   - zone 0 -> 1 at col >= 46;
   - zone 1 -> 0 at col < 46;
   - zone 1 -> 3 at (25,60).

   MAIN `+0xe41` swaps in add-on scripts by zone: LACUSTRE, VILLAGE, or
   RAMPART + INVILLE. Crawl runs GERDEP's own rule bytecode for this.
3. **Scripts are coroutines, woken once per step or turn.** Sprites persist
   between wakes under the element rules. That is why FOND alternates (the
   §8.2 correction above). On a region change the old group is woken once
   more and then killed. The new group starts but is not woken until the
   next step.
4. **Two grid buffers.** MAIN `+0x49c2` puts odd CONT files in buffer A
   (`+0x80`) and even ones in B (`+0x234a`). After each move, MAIN `+0xb0f`
   preloads the neighbour into the other buffer:
   - the next region when row > 45, except in the last region;
   - the previous region when row < 8.

   The scripts read both buffers. Regions chain north-south: world row is
   `54*(region-1) + row`, and stepping past row 53 enters the next CONT at
   row 0.
5. **Display and mirroring.** Display order is:
   - depth descending;
   - then element number descending;
   - then the most recently started script first;
   - then put order.

   `cxput`/`cxputat` mirror against the script's `xinv`. Type `0x01`
   resources are solid rectangles. Uncovered pixels are palette index 0
   (`clrfen`); there is no sky/ground fill.
6. **Movement.** Raw facing 1/2/3/4 steps col-1 / row+1 / col+1 / row-1.
   "Turn right" is +1 (4 wraps to 1) and "turn left" is -1. A new Ishar 1
   game starts at CONT1 (11,29), raw facing 2. Ishar 2 starts at CONT1
   (27,45), raw facing 2. Ishar 3 starts at CONT1-3 (2,50), raw facing 1.
7. **The step test (Ishar 1, 2026-11-23).** GERDEP `+0xc38` refuses a step
   onto a negative cell, except the passages -80, -81 and -82. It also
   refuses a step onto a cell that a monster holds (`+0x1584`, the EN1
   table in §9.3). Ported as `isharEnter` with an occupancy predicate.
   On a 359-action read-back walk, move agreement rose from 85.8% to 99.7%.
   The one disagreement left is a press swallowed by an NPC message.
8. **Monster attacks (Ishar 1).** GEREN `+0x27` loops over the EN1 slots.
   A placed monster with kind < 0 attacks the party when both |drow| and
   |dcol| are at most 5; GEREN `+0xe5e` sets the range by region code.
   Slot 48 (CONT4 40,15) killed every earlier walk near CONT4 (43,18).
9. **Caves.** CONT5 (13,24) holds the value 81. Stepping onto it sets the
   region code to 15 (a cave on the CONT5 grid), after TELEP.DO's
   manual-protection question. Region 15's group is MCAVE, FCAVE2,
   SCAVE and COLCAVE. MCAVE starts PCAVE (the doors) as a child entity
   with `clive`, passes it the door position with `shimw`, and reads
   PARAM's door table (`0x3c00` row, `0x3c34` col, `0x3b64` open).
   COLCAVE kills PCAVE on the next wake. `IsharScene` models such
   children: a `clive` from a scene script starts the child, and the
   child lives until the next step.

   Cave movement, measured in the oracle:
   - **Doors.** A cell holding 50..69 has a door on edge (value - 50)
     mod 4 (north, south, west, east). Crossing that edge is refused
     while the door is shut.
   - **Gates.** Stepping onto a cell holding 82..85 is refused while the
     gate is shut. **Correction (2026-11-25):** wrong as stated. The
     gates are edge doors too (edge (value - 46) mod 4), and 46..49 are
     doors, 66..69 not (they are levers); see item 18.
   - **Passages** (-80/-81/-82) keep the move's own step after the jump.

   MCAVE also reads a lever list (`0x3c68`/`0x3c9c`) and its state
   (`0x3b98`).

   The temple (region 6, FTEMPLE + TEMPLE) is the corridor at CONT6
   row 20. Measured over 79 frames: 100%.
10. **Decoder fixes found on the way (2026-11-23).**
    - `clistent` (0x9c) and `crstent` (0x60) end in `csuccent` and read a
      store destination; crawl read none.
    - The `ohim*`/`shim*` operands are two words (the local that holds the
      entity handle, then the offset into that entity's vram); crawl read
      one.

    Both desynchronised every script that uses them; the misdecode showed
    up as `cnul`s and gaps in GERDEP and GEREN. The interpreter now treats
    the entity lists as empty, storing -1. It routes `ohim`/`shim` to
    `clive` children.

11. **Cave and town gateways (Ishar 1, 2026-11-23).** The region code
    changes at fixed cells, not by cell value. MAIN's region switch
    `+0xe41` runs per-region position checks (`+0xfb3..+0x149c`). Standing
    on an inner cell with the plain code calls `+0x3039` (cave) or
    `+0x306b` (town); both add 10 to `0x1508` and reload the group.
    Standing on the matching outer cell with the +10 code calls
    `+0x3052`/`+0x3081`, which subtract 10. Flags `0x4255` (cave) and
    `0x4256` (town) record which side the party is on.

    | Codes | Inner cell | Outer cell |
    |---|---|---|
    | 2 / 12 (cave) | CONT2 (27,37) | (27,38) |
    | 5 / 15 (cave) | CONT5 (13,24) | (12,24) |
    | 3 / 13 (town) | CONT3 (18,73), (32,57) | (17,73), (32,56) |
    | 4 / 14 (town) | CONT4 (26,72), (33,65) | (25,72), (33,64) |

    Code 11 has no arm: CONT1 has no cave or town. Group switch `+0x188d`:
    12 and 15 run MCAVE, FCAVE2, SCAVE and COLCAVE; 13 and 14 run FVILLE,
    VILLE and FONTAINE. Ported as `ISHAR1_PORTALS`/`ishar1RegionPortal`.
    Leaving a town back into CONT3 runs MONSTRE.DO's manual prompt again.
    Entering a town fills the roaming slots 60-69 with town guards
    (kind -4) next to the gate.
12. **INCAVE**, the cave-mouth facade, is a position add-on, not a zone
    one. MAIN `+0x11e4`/`+0x121a`: in region 5 it lives on cols 23..25
    south of row 6. MAIN `+0x1031`/`+0x1070`: in region 2, in zone 4 west of
    col 47, it starts on rows 26..28 and stops above row 24 or below row 30.
    An add-on wins equal-depth ties against the region group: INCAVE's wall
    covers FORET's tree root at depth 99 (INCAVE got entity slot 13, FORET
    12).
13. **Sprites behind the viewer.** A sprite with depth < 0 stays in the
    display list but is not drawn: the reference renderer tests
    `newd > -1`. VILLE puts walls at depth -18/-20 on some town turns.
14. **Mid-game starts.** A walk from a savestate must start with the game's
    sub-zone `0x3eac`. With zone 0, CONT3's (27,42) gate rule never fires
    and RAMPART/INVILLE stay missing. The oracle now dumps the zone each
    step (`stepMemdumps` `zone`).

**Measured:**

| Title | Sample | Old walker (best single script) | New `IsharScene` | Null control (pose i vs game pose i+1) |
|---|---|---|---|---|
| Ishar 1 | CONT1, 60 random poses (seed 1; one pose dropped because an NPC dialogue swallowed the input) | 31.3% placements (PLAINE; FORET 7.8%), 50.6% pixels | **100.00% placements, 99.50% pixels, 100.00% outside NPC boxes** | 5.1% / 31.6% |
| Ishar 1 | real 129-action walk from the new-game start into CONT2, nothing poked | — | moves 128/129 (the other is an orc blocking a cell); 100.00% placements; 10 pixels differ over 129 frames | — |
| Ishar 2 | CONT1 start area, 30 random poses | 11.2% placements (FORET1), 50.4% pixels | **100.00% placements, 84.4% pixels (the rest is roaming bears), 100.00% outside NPC boxes** | 9.1% / 35.9% |

The old-walker column scores placements by screen box (owner, position,
size, mirror), because the old renderer did not record slots.

The residual is two frames just after a region change. Two equal-depth
sprites overlap in the opposite order there, 5 pixels each. ~~The game's
tie order follows the entity slot each new script was given, and crawl
approximates that by start order.~~ **Corrected 2026-11-23 (item 23):**
the tie is settled by FBUIS's uninitialised `cordspr` byte (-84).

15. **Ishar 2 travel (2026-11-23, traced, not driven).** MAIN `+0x374`
    stores a message value in `0x51bf` and starts `+0xede`. The
    `cswitch2` at `+0xee6` (base 3) sets row, col, region code `0x2d18`,
    zone `0x4ef2` and facing for selectors -2..8: ten arrival points on
    regions 1-7 (`ISHAR2_TRAVEL`). Selector -3 returns to a saved position;
    GESORT sends it. The sender of the island selectors is not found.

16. **Ishar 3's MAIN (2026-11-24).** Ishar 3 runs engine version 3.0,
    whose `cdim`, `cfreadb`/`cfwriteb` (32-bit length), `calloctab`/
    `cfreetab` (an address operand) and `caset`/`camov` operands differ
    from Ishar 1/2. With those shapes (`decodeAlisInstr(..., version)`)
    MAIN decodes:
    - **Region code `0x14b9`** (1 in Maz). Switches on it: `+0x137c`,
      `+0x26e9` (unloads per region pair 1/2, 3/4, 5/6, 7, 8, 9/10) and
      the map-name switch `+0x415f` (ten regions).
    - **Location code `0x3b33`** (2 at the start). MAIN `+0x18d4`
      (`cswitch2`, base -1, 57 arms) loads each location's scripts:
      1 vrampart/vhouse1/varche; 2-3 vhouse2/vhouse1/vwall (the start
      group); 4 + lezard1; 5 vbank/vhouse3/vrampart/varcade + guards;
      6 vrampart/vjardin/moltus; 8 vtheatre; 9 vcasino; 10 vbibli/varche2;
      11 vobs; 12 vpalais; 13 vmatter; 21-28 the dungeons (dj1-dj4, fdj*,
      djlave, with their monsters); 30/31/35 leo3/zouav3/snake3; 40-47
      ours9/loup9/geant9/generat9; 50-57 bee5/ours5/fly5/greem5/zoltar/fee5/
      chaos5/mage5. `+0x18a2` checks the data disk per location: 1-4 and
      13 need CONT1-3, 5-12 CONT4-3 (`+0x45bc`/`+0x460e`).
    - GERDEP rewrites the location as the party walks (watched: 2 -> 1
      at CONT1-3 (44,48)); within CONT1-3 that change starts no new
      script, the Maz group stays. **Correction (2026-11-24): wrong.** The
      oracle's display list at (44,48) shows vwall/vhouse2/vhouse1
      replaced by vrampart/varche/vhouse1 in the same entity slots: MAIN
      swaps the location add-ons on every location change (item 21).
    - **Day and night.** MAIN `+0x4dac` sets the phase `0x3da1` from the
      game clock's hour (`0x3c08`; 8..19 day) and the factors
      `0x3f82`/`0x3f84`/`0x3f86` (day 256/256/256, dusk 256/120/152, night
      50/64/192, dawn 256/128/64). On a phase change `+0x135b`/`+0x136d`
      call `cdarkpal` with them on entries 1.. (175 of them when `0x3da4`
      is set, 15 otherwise). The engine then scales those palette entries
      by factor/256 on every `cpalette` and sets entry 0 to black.
      `ISHAR3_TITLE.darken` models it. Before this, Maz walks long enough
      to reach dusk scored 24.6% of masked pixels; now 99.99%.
    - **Regions and their files (later the same day).** MAIN `+0x16b1`
      loads each region's group: 1/2 fville, affpv, vdec1, vdec2 (Maz);
      3/4 fjungle, jungle; 5/6 foret, fforet; 7 pcave, djtrap (+ djdec2,
      djdec); 8 pcave; 9/10 fmont, montagne. MAIN `+0x4a3c` reads CONT1-3
      for region 1, CONT2-3 for 2, then CONT3-3 .. CONT6-3 for the pairs
      3/4, 5/6, 7/8, 9/10 (`ISHAR3_TITLE.contOf`).
    - **Gate trips.** GERDEP `+0xe04` sends MAIN message 38 when the party
      steps forward onto a grid-B cell of 100 (location 4 needs `0x3e12`
      odd, location 6 needs `0x3e11` = 1). MAIN's message switch (`+0x60e`,
      message 38 -> `+0x3cdc`) then calls `+0x41ed`, which picks the
      destination from region and location: from Maz, location 4 -> region
      7 (4,53) or 8 (37,53) by the hour; 6 -> 9 (21,36) or 10 (62,36); 8 ->
      3 (5,4) or 4 (46,4), alternating; 13 -> 5 (3,5) or 6 (44,5). Each
      destination is next to that region's own gate cell, and the way back
      leads to Maz location 4, 6, 8 or 13. `+0x3e0f` plays SPACE2, then
      `+0x3edb` unloads, sets region `0x14b9` and location `0x3b33`, and
      loads the CONT file and the group. CONT1-3 has no gate cell (the
      gates are on CONT2-3, Maz's second state, and CONT3-3..CONT6-3).
    - **GERDEP's location rule** (`+0x1d36`): in regions 1, 2, 5, 7 and 8
      stepping onto a grid-B cell in -99..-41 sets the location to
      |cell| - 40; regions 9 and 10 use position bands (col > 34, row > 6
      / 46).
    - **GERDEP's step test** (`+0xdb8`..`+0x13b7`): a negative grid-A cell
      refuses the step except -2; -5 in Maz is a door (message 17 opens
      the building); a monster in EN1 slots 60.. on the cell (location
      `0x2f0a`, row `0x1e22`, col `0x1f04`) refuses it.
    - **Forest, measured.** The oracle drove a real trip (location 13,
      gate value written into buffer B with the new harness command
      `derefpoke`). FORET + FFORET over 80 frames of a walk: placements
      3911/3991 (98.0%), masked pixels 100.000%. The residual is one
      FFORET sprite per frame (directory slot 5, a solid rectangle inside
      the slot-4 composite) that the game places at height 20 and crawl
      at 0; its pixels agree. The walk stopped at CONT4-3 (7,8) after 8
      steps: the game refused every direction from there, cause not
      traced (no monster slot holds the location; possibly the party
      status check at `+0xdc2`).
      **2026-11-23 (later):** `+0xdc2` is the party check. It loops over
      the five members and lets the step through only if one is present
      (`0x19a2` != -1), has hp above 0 (`0x16e0`, word) and has status 0
      (`0x17be`, word). The forest savestate holds one member (33) with hp
      266 and status 0. A party knocked out or disabled on the way would
      explain why every direction was refused; this is not confirmed.
      **Resolved 2026-11-23 (later still):** not the party check (peeked
      every step: hp stays above 0, status 0). A roaming forest monster
      (EN1 slot 91, location 50, the party's location) follows the party
      and stands on the cell it steps toward; GERDEP `+0xe93` refuses a
      target holding such a monster in regions 5/6. The FFORET slot-5
      height was the unpacker's dropped last byte (§2.5 correction). See
      item 20.
    - Decoder fixes found on the way: `cblast` reads an expression (it is
      `ckill` with erase). The entity tests and searches that
      end in `crstent` (`cfindtyp`, `cfindcla`, `ctstmov`, `cftstmov`,
      `cftstset`, `cvtstmov`, `cvftstmov`, `ctstform`) read a store
      destination. FVILLE's `cfindcla` (taken when `0x3da4` is set)
      desynchronised without it and drew the wrong sky.

**Measured 2026-11-23 (later), with roaming monsters removed and hp kept
at 500.** All values are placements / pixels outside NPC boxes:

| Area | View frames | Placements | Pixels | Moves as predicted |
|---|---|---|---|---|
| Town 13 (CONT3 town), entered at (32,57) | 48 + 3 | 100% | 100% | 51/51 |
| Town 14 (CONT4 town), entered at (33,65) | 13 | 100% | 100% | 12/13 |
| Cave 12 (CONT2 cave), in and out | 1 + 41 + 17 | 100% | 100% | 59/59 |
| CONT2 with INCAVE | 58 + 15 | 100% | 100% | 73/73 |
| CONT5 cave corridor with INCAVE | 14 | 100% | 100% | 14/14 |

The town-14 miss is the walk's own poke: it killed the guards spawned at
the gate between two legs.

17. **NPCs and monsters (2026-11-23).** They are drawn by the game's own
    entity scripts, which `IsharScene` now runs (`spec.entities`):
    - **Ishar 1: ENCONT.** MAIN starts it once; GERDEP wakes it every step
      with the scene. On each wake it kills the monster entities it started
      (type byte 35), then walks EN1 slots 28..69 (`0x3697` = 70). A slot is
      drawn when its region code (`0x3910`) is the party's (`0x1508`), its hp
      (`0x1b22`) is above 0, and it stands up to 6 cells ahead and no
      farther to the side than ahead (rows `0x1978`, cols `0x1a06`; one arm
      per facing, `+0x76`). For each one ENCONT `clive`s the monster's
      script: by slot for 28..32 (BORMIN, MORGU, KIRIELA, FRAGORN, EN1), else
      by species `0x1ebe` (`+0x584`, 50 arms: ORC, LOUP, PABO the town guard,
      MINOTOR ...). It passes x, depth and height through `shimw`:
      depth = 99 per cell (-5 outdoors), x and height from a per-depth
      table (`+0x334`). The monster script puts its own sprite by depth
      (BORMIN `+0x78`: slot 6 + depth/100) and sleeps; ENCONT kills it on
      the next wake.
    - A monster right in front takes one of three front-row places
      (`0x3d54`; x -65 / 0 / 57). Any other is spread across the cell by
      `oprnd` seeded with 100 x its slot: x offset -100 + 20 x
      prnd(slot x 100, 9). `oprnd` is a pure hash of the seed (rotate left
      10, x 0x7ab7 - 0x77f, high word of range x hash). Some species reset
      the offset to 0.
    - **Ishar 2: EAFF** (same shape): slots 50..109 (`0x4a81` = 110) in the
      party's zone (`0x449a` = `0x4ef2`), hp `0x36ac`, rows `0x34f0`, cols
      `0x3412`, species `0x3d2e` (`+0x664`, 57 arms: POURS1 the bear, PEOPLE1/2,
      the GUARD3/4 ...), front-row places `0x4b80`. Two of its front places
      add `ornd`, the engine's shared generator.
    - **Ishar 3: AFFPV and EAFF.** AFFPV belongs to the Maz group (MAIN's
      load order fville, affpv, vdec1, vdec2). It walks a 150-person table:
      row `0x4012`, col `0x40ae`, facing `0x414a`, kind `0x41e6`, arrays 156
      bytes apart. It `clive`s VPERSO1..5 by kind and location (`0x3b33`),
      with x/depth/height in vram 0/8/16. Every person's x adds
      65 + `ornd`(20) (`+0x2e3`/`+0x2f6`). EAFF is Ishar 3's ENCONT.
    - **EN1.FIC** is MAIN's `cfreadb` run in file order for all three titles
      (`ISHAR*_EN1_READS`, §9.3), so `isharEntityMemory` builds the new-game
      memory straight from the file.
    - **`ornd` cannot be reproduced.** It is the engine's shared generator,
      which every script advances. Crawl uses the middle of the range.
      `comparePose` reports `matchedNearX`, which also accepts placements
      that differ only in x by up to 12 px.

    Decoder fixes found on the way:
    - `csound`/`cmsound` read five expressions. MINOTOR's close-up animation
      desynchronised without them.
    - The interpreter decoded every script as engine 2.0. Ishar 3's AFFPV
      (`cdim` at `+0x18`) fell off its own code. `spec.engineVersion` = 30
      fixes it.
    - Table stores (`smaintc`/`smainti`) now write to the scene (`writeTable`).

    **Measured (no NPC masking: the NPC scripts count as modelled).**

    | Walk | Steps | Placements | Pixels | Moves |
    |---|---|---|---|---|
    | Ishar 1, the 129-action test walk (Bormin, Kiriela, roaming wolves) | 129 | 12,328/12,328 | 100.000% | 128/129 |
    | Ishar 1, new game to the CONT2 south edge, all NPCs alive (Bormin, Kiriela, Naim) | 119 | 12,590/12,590 | 99.99% | 118/119 |
    | Ishar 1, CONT3 bridge to the town gate (Fragorn; guard 46 and roaming monsters removed) | 82 | 6,659/6,659 | 100% | 82/82 |
    | Ishar 1, town 13 with its gate guards alive (111 PABO sprites) | 98 | 8,883/8,883 | 100% | 98/98 |
    | Ishar 3, the 58-action Maz walk with its townspeople | 58 | 1,427/1,497 exact; 131/133 people within 12 px | 94.8% | 57/58 |

    The pixel residual on the Ishar 1 route is the known equal-depth tie
    order after a region change (`ishar-scene-tie-slots`; 2026-11-23: an
    uninitialised `cordspr` byte, item 23).

    Measured gaps:
    - **Close-up animation.** A monster in the cell right in front plays a
      per-frame animation (MINOTOR `+0xb6`: `cstop` loop over slots 38..45,
      plus GEREN's attack messages). Crawl draws its idle frame there.
      Seen at the CONT3 causeway guard: 2 frames of 26.
    - **Ishar 2.** On the 128-action start walk with NPCs alive, 91 of 93
      bear sprites match exactly. The two misses are on fight frames, and
      the walk itself goes out of step with the game in fights.
    - **Ishar 3.** ALSTAR (EAFF) is one cell farther in the game, on 2
      frames.

18. **Doors and levers in play (2026-11-23 traced in part; 2026-11-25
    solved and driven).**
    - **Opening a door.** PCAVE's interrupt handler (`+0x20`) switches on
      the message. Message 19 runs `+0x1c4`: set the door's `0x3b64` flag,
      play the sound, slide the leaf 4 px a frame to 40, then `cexit`.
    - **Levers.** Message 20 runs the lever switch `+0x213` (ported as
      `ishar1PullLever`): the lever goes down (state 1; lever 13 to 2,
      after which only a pick moves it) or back up, then every door flag
      the levers drive is recomputed from the lever states (`+0x2f8`:
      door 17 = lever 1; 16 = 2, not 3, 4; 18 = not 5, not 6, 7; 19 = 8,
      not 9; 20 = not 10, 11; 21-23 from levers 12/13; each of levers
      14..19 swaps a gate pair among 24..35; levers 20/21 doors 36-39 and
      `0x41e5`). The second message value is 1 when PICK LOCK sends it.
    - **Who sends 19 and 20 (the open question of 2026-11-23).** The
      mouse entity SOURIS, in code the static CFG misses (`+0x405`
      onward; its entry only sets the screen). A left click in the view
      (x < 256 and y < 127; SOURIS stores y as 199 - y) runs form tests at
      the pointer (x, depth 0, 199 - y):
      - empty hand (`0x1506` = 0): objects (form mask 128), then levers
        (mask 64): message 20 to the lever's PCAVE entity (`+0x668`);
      - an item in the hand (`0x1506` = its kind): objects, then doors
        (mask 32): message 19 when the door form's material & 31 equals
        the held kind (`+0x82c`). A key opens its door;
      - PICK LOCK (ACTION menu; FRISE `+0x1ca2` sets `0x3d08` = 1 and a
        lock-pick cursor): the door form's material & 31 goes to `0x3668`
        and the entity to `0x3666`; FRISE `+0x1d7e` sends 19 when the
        acting member's skill (`0x3d2c` + member) is above the lock's
        threshold (kinds 2:60, 3:70, 4:80, 5:60, 6:80, 7:90, 8:65, 9:92,
        11:85, 13:60, 14:80; others cannot be picked). Lever 13 can be
        picked too (skill above 70, message 20 with value 1).
      FRISE's `cftstset` loop at `+0x3113` is not a click test: it steps
      a thrown or cast object's depth by 2 until it clears every form.
      The 2026-11-23 clicks on door 11 did nothing because an empty-hand
      click never tests door forms.
    - **The forms.** PCAVE's form `i` belongs to door index `i` (`cforme
      d13`, only when the door is in the adjacent cell and its index is
      below 24 or above 40): material 32 | (i + 1) for doors 0..15, a box
      17 px wide at the lock plate right of the door (x +52, height
      +44..+56, depth 0..1). Form 16 (material 64) is the lever form,
      given to every lever entity (index -lever). Doors 17..23 and above
      40 ask for forms past the table's 17; the reference VM skips them.
      So doors 0..15 open with a key or a pick, the rest by levers.
    - **Levers on the map.** PARAM's lever list (`0x3c68` row, `0x3c9c`
      col, levers 1..9 and 12..21) and states `0x3b98`. A lever cell holds
      66..69; the lever is on its edge (value - 50) mod 4 (north, south,
      west, east). MCAVE `+0x3713` starts a PCAVE with index -lever when
      the party stands in the cell facing that edge.
    - **Gates (correction).** GERDEP's edge switches (`+0x11d5` current
      cell, `+0x13a9` target) cover 46..65 and 82..85 with the edge
      (value - 46) mod 4; 66..81 are no-ops. The gates 82..85 are edge
      doors like the rest, not "refused on entry" as item 9 had it: with
      door 25 shut the game let the party step north from (35,13) onto
      the gate (34,13) = 82, whose door is on its north edge. The door
      check `+0x1629` is skipped while `0x41e7` = 1.
    - **Door 40** (`+0x120`) needs item -24 in inventory column 11 of a
      living member. PCAVE then starts MESSAGEI with message 18; without
      the item it sends 17. Not driven.
    - **Driven in the oracle** (savestate with the cave mouth's prompt
      answered; the party poked to its first cell once, then only the
      game's buttons and view clicks; the new walk action `U` clicks the
      view, `crawlWalk` predicts the tables with `ISHAR1_TITLE.use`):

      | Walk | Actions | Moves | Uses (tables) | Placements | Masked pixels |
      |---|---|---|---|---|---|
      | Lever puzzle, CONT5 (33,13): levers 19, 15, 14 pulled, 15 pulled back, 18; five gate refusals | 53 | 53/53 | 6/6 | 2853/2853 | 99.999% |
      | First lever walk, same area | 53 | 53/53 | 8/8 | 2906/2906 | 100.000% |
      | Door 11 (16,24): refused, opened with key kind 12 at the lock plate, walked through | 12 | 12/12 | 1/1 | 342/342 | 100.000% |

      Before this pass crawl's gate rule refused 2 of the first walk's 53
      moves. The 14 pixels are one frame at (33,11) facing north (a small
      object on the floor ahead and two dark edge pixels; not traced).
      The views right after a pull or an opening match: crawl restarts
      the lever's PCAVE entity under the new tables (a fresh start draws
      the lever where the handler's slide ends) and drops the door's
      (the handler `cexit`s), `IsharScene.messageChild`.
    - **Walker.** E pulls the lever the party faces, else opens the locked
      door in front (doors 0..15; the walker has no inventory, so it
      assumes the key), and redraws at once (`ishar1Use`).
    - **Ishar 2.** SOURIS (`+0x66f`) tests every form mask with an empty
      hand: material 64 sends 20 (a lever), 65 sends 19 (a door that opens
      with a plain click), 70 goes to a trap-door path. PCAVE gives forms
      1/2 (material 65) to doors whose entity variable 9 is 1/2 when
      adjacent, forms 0/3 (64) to levers, and forms 4/5 (67/68) to doors
      29/30.
      **Click doors (2026-11-23, traced and driven).** Only DJ2 (zones
      35, 45-50) starts a PCAVE with local 9 = 2: `+0x1979` draws a door of
      cell code 70..77 face-on (sprite 117) and, when its index (grid-B -
      60) is shut, starts PCAVE with local 13 = the index; at depth 0
      PCAVE gives it form 2 and draws the leaf (46 + depth). The click sends
      19; PCAVE `+0x385` sets `0x4aa4[index]`, slides the leaf 2 px a tick
      and exits. GERDEP `+0x13d5`, after every move and before the zone
      routine, shuts doors 5, 9 and 17, the only doors with codes 70..77:
      a click door lets the party through once (found with
      `ALIS_HARNESS_WATCH`). DJ1/DJCAT start door PCAVEs with local 9 = 0
      only, so doors 5 and 17, which border DJ1 zones, look unclickable
      (not driven). Ported as `ISHAR2_CLICK_DOORS`, `ishar2FacingDoor`,
      `ISHAR2_TITLE.use` (needs the zone) and `afterMove`. Oracle walk
      (trip selector 7, poked next to the zone-35 cell (44,24), then only
      the game's buttons and a view click at (128, 60)): to (50,23),
      click door 9, through, turn back into the shut door: 24/24 moves,
      1/1 tables, 392/393 placements (the click frame's sliding leaf),
      100.000% of masked pixels.
    - **Ishar 3 (driven 2026-11-25).** The dungeon levers work the same
      way: DJ1/DJ3 (`+0x123d`) draw a lever on a cell whose layer-0 code
      is 46..49 when the party faces raw -1, 2, 1, -2 respectively (the
      DJ1 `+0x9e7` arms `+0xea4..+0xfa9`), and start PCAVE with local 60
      = |layer-1 value| - 10, the lever index; PCAVE gives it form 0
      (material 64) in the party's own cell. SOURIS's empty-hand click
      sends 20 and PCAVE `+0x32f` toggles the lever state `0x357c[i]` and
      the door flag `0x3544[i]` (`ishar3PullLever`; a door's index is its
      grid-B value - 60). Doors with an index above 24 get a second PCAVE
      with forms 4/5 (materials 67/68, door 39 the latter): keyholes
      (driven 2026-11-23, below). Plain doors get no form, so a click on the door itself does
      nothing. Message 19 toggles a door (PCAVE `+0x282`: it rises 4 px a
      frame for 24 frames). Oracle walk from the dungeon trip, poked onto
      lever 13 at CONT5-3 (8,45) facing raw 2, one `U` then 39 moves and
      turns: 40/40 moves, 1/1 tables (lever 13 and door 13 set),
      648/648 placements, 99.977% of masked pixels (the pull frame shows
      the mouse pointer, 54 px; 41 px over three frames at (9,40..42), not
      traced). Before the restart passed every `shim*` variable, the pull
      frame missed both lever sprites (9/11).
    - **Ishar 3 keyhole doors (2026-11-23, traced and driven).** SOURIS's
      code after its first `cstop` (`+0x33..+0x154b`) decodes linearly with
      the engine-3.0 operand shapes; the static CFG ends at `+0x32`
      because it has no resume edge after `cstop` (row
      `ishar-cstop-yield-cfg`), which is why it looked undecodable. DJ1
      `+0x13ad` starts a second PCAVE (local 60 = 1, local 77 = the door
      index) for a front door whose index is above 24; at depth 0 PCAVE
      `+0x1c4` gives it form 5 (material 68) for door 39 and form 4
      (material 67) for the others, and draws the keyhole plate (sprite
      62 + depth). SOURIS `+0xb73`: with an item below -9 in the hand
      (`0x168e`) and `0x353c` = 0, a click tests the forms at the pointer
      (mask 32767); material 67 needs item -19 and 68 item -21
      (`cswitch2` base -67). It then sends message 19 to every PCAVE with
      local 60 = 0 and the keyhole's local 77, kills the cursor entity
      (`0x19c8`) and clears the hand: the key is used up. Message 19
      (`+0x282`) raises the door 4 px per tick to +96 and the entity then
      sleeps; a fresh PCAVE on an open door draws nothing (`+0x1bb`).
      Oracle (CONT5-3, keyhole at (179, 87)): door 25 opens with -19 and
      not with -21 or an empty hand, door 39 with -21 and not with -19,
      from either side of the door's edge. Ported as `ishar3DoorKey` /
      `ishar3FacingDoor` in `ISHAR3_TITLE.use` (the walker's E assumes
      the key). Walk (poked to (28,47), then only the game's buttons and
      the keyhole click): refused at the shut door, `U`, then through:
      13/13 moves, 1/1 tables, 154/155 placements; every other frame
      100% of pixels. On the click frame the game's door entity is
      still in the display list, raised to 3 rows inside the view, and the
      view behind it shows the rising leaf's trail until the next step
      redraws it; crawl draws the end state.

20. **Ishar 3 beyond Maz (2026-11-23, driven and measured).**
    - **Trips without a gate cell.** The oracle sends MAIN message 38 (what
      GERDEP `+0xe04` sends on a gate) from the new-game state with the
      location poked (`captureTrip('ishar3', [38], ..., { commands: ['poke
      3b33 8'] })`). Location 8 leads to the jungle (region 3, (5,4)),
      location 6 to the mountains (region 9, (21,36)), 13 to the forest.
    - **Region 2** (Maz's second state, CONT2-3) is where the jungle's gate
      leads back once EN1 slot 71's word `0x20c8` is at most 0 or the flag
      `0x3ee1` is 1 (MAIN `+0x420c`): destination 23, which `+0x3ef7` splits
      into region 2 and sub-code 3, at (38,41), location 8. Otherwise it
      leads back to region 1 (destination 13). Driven: jungle state,
      `poke 3ee1 1`, message 38 -> region 2 (38,41), location 8, inside a
      building with a dialogue. Not measured (location 8's add-ons are not
      modelled).
    - **Step test, monsters.** GERDEP `+0xf13` is not a target test: it
      checks EN1 slots 60.. standing in the party's own cell (location
      `0x2f0a`, row `0x1e22`, col `0x1f04`, kind `0x2e22` < 0 or 99 or
      `0x3b98` < 0) and refuses the move toward the side named by the type
      `0x1fe6` (1, 2, -1, -2 = raw directions), like Ishar 2's `+0xc8b`.
      In regions 5/6 `+0xe93` also refuses a target holding such a monster.
      Ported (`ishar3Occupancy`).
    - **Groups.** The jungle runs FJUNGLE + JUNGLE, the mountains FMONT +
      MONTAGNE (MAIN `+0x16b1`); each backdrop has one palette.

    | Walk | Actions | Moves | Placements | Masked pixels |
    |---|---|---|---|---|
    | Forest, from the gate (3,5) | 25 | 25/25 (was 12/25) | 1234/1234 (was 97.97%) | 100.000% |
    | Jungle, from (5,4) | 40 | 40/40 | 1901/1901 (was 97.90% before the unpacker fix) | 100.000% (was 81.5%) |
    | Mountains, from (21,36) | 40 | 40/40 | 2241/2241 | 100.000% |

    A mountain walk that steps back onto the gate returns to Maz location
    6, whose district add-ons crawl does not model yet (5 of 17 sprites).

19. **Ishar 2's islands (2026-11-23, driven and measured).**
    - **Who sends the selector.** MAP (the travel map) sends MAIN message
      14 with `0x4f10` = the clicked form - 20 (`+0xcf`, selectors 1..8;
      0 exits). It does so only in travel mode, MAP's `dirb 12`, which MAIN
      copies from `0x51c4` when it opens the map (`+0x367d`). MAIN message
      25 stores that mode and opens the map (`+0x35fc`): FRISE's map button
      sends 25,0 (view only); GERDEP sends 25,1 when the party steps forward
      onto region 4's grid-B 127 (a dock), and 14,-2 on 126 (`+0xebf`).
      Islands 2-4 and 6-8 also need the flags `0x4fc2..0x4fc5` (MAP draws
      only the islands the party knows). MAIN message 30 (from PP3MN, a
      dialogue) plays a picture and sends the party to selector -1.
    - **Not loaders.** `+0x377a`, `+0x37f4`, `+0x3872` and `+0x38d9` set a
      file name (main/dj1/plaine1/fville/sville/ewok2 with the `.co`/`.ao`/
      `.fo`/`.do` suffix per variant) and call `+0x38f2`, which prints
      "Disk A/B/C/D" until that file exists: the disk prompts.
    - **Scene groups.** MAIN `+0x16f8` (`cswitch2` on the region code):
      1 FOND1 + PLAINE1, 2 FARBO + ARBO, 3 FVILLE + VHOUSE2 (Zach's town),
      4 MONTAGNE + FMONT (Jon's Island), 5-7 nothing. The zone starters
      `+0x2156` (zones 1..52) and `+0x24ce` (zones 10..58) `clive` the
      add-ons: the town quarters (VARCHE, VILLE, VPONT, VHOUSE1, VMAIRIE,
      VPASSAGE, VJAIL, VTEMPLE, VBIBLI, VPORT, VNIGHT, VDEC1-3) and the
      dungeon walls (FDJCAT + DJCAT, FDJ1 + DJ1, FDJ2 + DJ2, DJDEC, DJCOL).
      The DJ scripts start PCAVE (doors) as a child. `ISHAR2_ZONE_ADDONS`
      is checked against MAIN's bytes. Script id 81 is both VDEC1.DO and
      VLINGE.DO; MAIN's `cload` names it vdec1.
    - **Palettes.** Each outdoor backdrop picks its slot from the day phase
      `0x519f` (FARBO 1/3/4, FMONT 3/5/6, FVILLE 0/7/8, like FOND1 3/4/5);
      the dungeon backdrops have one palette each.
    - **Step test** (GERDEP `+0xb72`, ported as `ishar2Enter`). A negative
      layer-0 target is refused (-21..-18 and -5 are house doors: message
      17). In region 4 a layer-1 target above 87 is refused. In region 1 a
      monster on the target refuses it (EN1 slots 50..109 in the party's
      zone `0x449a`, kind `0x43ba` < 0 or 99, row `0x3412`, col `0x34f0`;
      note row and col are this way round). Elsewhere a monster with hp in
      the party's own cell holds the side its type `0x35ce` names (1..4 =
      raw direction). In regions 5-7 the cell codes 38-45, 54-57, 70-77 and
      84 put a door on one edge (east/south/west/north classes); crossing it
      reads the door index from that cell's layer 1 and is refused when the
      index is above 60 and `0x4aa4[index - 60]` is 0.
    - **Hazards.** GERDEP takes hp every step on Jon's Island (cold,
      `+0x229` and `+0x32e`; the second depends on the item -78 in
      inventory column 11); hp is the word array `0x2d5c`. With the new-game
      party (one member) that, or the monsters, kills the party within a
      dozen steps: LOSTGAME shows and the game reloads at CONT1 (27,47).
      Region 4 (76,2) is a cliff edge: stepping onto it shows LOSTGAME even
      with the hp poked. The walks poke the hp; the cliff is not modelled.

    | Arrival (selector) | Island | Actions | Moves | Placements | Masked pixels |
    |---|---|---|---|---|---|
    | 1 | 1 (boat zone) | 40 | 40/40 | 3712/3712 | 100.000% |
    | 6 | 2 (FARBO/ARBO) | 40 | 40/40 | 2806/2806 | 100.000% |
    | 5 | 3, Zach's town | 40 | 40/40 | 1418/1421 | 99.943% |
    | -2 | 3, the jail | 40 | 40/40 | 1317/1317 | 99.974% |
    | 2, 3 | 4, Jon's Island | 40 + 40 | 80/80 | 5815/5815 | 100.000% |
    | 7 | 5, dungeon | 40 | 40/40 | 639/639 | 100.000% |
    | 8 | 6, dungeon | 40 | 40/40 | 914/914 | 100.000% |
    | -1 | 7, dungeon | 40 | 40/40 | 600/600 | 100.000% |

    Roaming NPCs removed (`noNpcs`). The three Zach's Island misses are one
    VHOUSE2 sprite (slot 5) placed at height 26 by the game and -1 by crawl
    on the first three frames after the arrival. Before this pass the
    islands had no scene at all (0%).

21. **Ishar 3's location add-ons and dungeon doors (2026-11-24, traced and
    measured).**
    - **When.** MAIN's main loop (`+0x12d3`) compares the location
      `0x3b33` with the last one (`0x3dba`). On a change it kills every
      entity whose type byte (entity offset 52) is 38 (`+0x26bf`), loads the
      location's files (`+0x189a`: disk check `+0x18a2`, then the `cload`
      switch `+0x18d4`) and starts them (`+0x2060`). `+0x18d4` only loads;
      the earlier reading of it as the starter was wrong.
    - **What.** `+0x2060` is three `cswitch1`s on the location in a row:
      `+0x2060` (1 vrampart/varche/vhouse1; 2-3 vwall/vhouse2/vhouse1; 4
      vhouse2/vhouse1; 5 vbank/vrampart/vhouse3/varcade; 6
      vrampart/vjardin; 8 vtheatre/vrampart/vhouse3; 9 vcasino; 10
      vbibli/vhouse3/varche2; 11 vobs; 12 vpalais/vrampart; 13
      vmatter/vwall/vhouse1; 21 fireballs + dj3/fdj3/affclock; 22 dj2/fdj2;
      23 dj2/fdj2/bigstone; 24 fdjlave/djlave; 26 dj4/fdj4; 27 dj1/fdj1; 28
      fdjlave/djlave/dragon7), then `+0x2524` (7/9/11 add
      vrampart/vhouse3/varche2/varcade; 26 three fireballs and djdec; 27
      fireballs, djdec2, djdec; the decor only while `0x3d94` = 0), then
      `+0x2677` (SPACE at 4, 6, 21, 26, 30, 35, 40, 45, 50, 55). A
      FIREBALL is started per trap entry d (entity byte 77 = d) with
      `0x3e1a[d]` != 0 and `0x3eb8[d]` = the location (21 and 27; 26 takes
      d = 1..3). New-game tables: 8 traps at 21, 3 at 26, 1 at 27.
      `ishar3LocationAddOns`, checked against MAIN's bytes in
      `ishar3-locations.test.ts`.
    - **The location rule** is GERDEP `+0x1d36` (item 16), now run by the
      scene after each step (`ISHAR3_TITLE.zone`, local 89 = the grid-B
      cell stepped onto, new game 2).
    - **Region groups, corrected.** MAIN `+0x17b0` starts 1/2 fville,
      vdec1, vdec2, affpv; 7 djdec2 + djdec (while `0x3d94` = 0); 8
      nothing (`+0x16b1` only loads pcave/djtrap). The dungeon backdrop is
      the location's FDJ* add-on, each with its own `cpalette` slot (FDJ1
      7, FDJ2 4, FDJ3 4, FDJ4 3, FDJLAVE 0); a first-palette guess gave
      63-90% of pixels in location 21.
    - **CONT file.** MAIN `+0x4a3c` picks the CONT file from `0x3dbb`, not
      the region code; `0x3dbb` is set from the region on every normal
      load. The mountain gate's way back lands in region 1 at (55,35), a
      pocket of CONT1-3 next to CONT2-3's gate cell.
    - **Dungeon doors** (GERDEP `+0x13b8` current cell, `+0x1587` target,
      regions 7/8 only): the same edge codes as Ishar 2 (38-45, 54-57,
      70-77, 84; buttons 1 forward, 2 back, 5 left, 9 right against the
      raw facing). The door index is the cell's grid-B value; `+0x178b`
      refuses it when it is above 60 and `0x3544[index - 60]` is 0, unless
      `0x3b34` = 1. At a new game doors 70-72 and 80-81 are open. Ported
      in `ISHAR3_TITLE.enter` (`ISHAR3_DOOR_TABLE`); the oracle dumps the
      table every step.
    - **SPACE** (the gate glow, at locations 4, 6, 21, 26 and the
      outdoor 30-55) draws 8-bit bitmaps in palette entries 177-255 and
      installs its own palette slot 28 over entries 240-255
      (`ISHAR3_TITLE.paletteOverlays`). Before this pass crawl did not run
      it; the jungle and mountain walks scored 100% only because its boxes
      were left out. Entity order: in Maz the add-ons precede the region
      group (at a new game MAIN starts the location at `+0x1228` before the
      group at `+0x122c`, and a location change reuses the killed add-ons'
      slots); after a trip outside Maz the group comes first
      (`addOnsAfter`).
    - **Fireballs** are traps that fly at the party (FIREBALL brightens
      the palette with `cdarkpal 512,...` when one hits). Walks remove them
      like the NPCs (oracle `npcScripts`, crawl `entities.scripts`).

    | Walk | Actions | Locations | Moves | Placements | Masked pixels |
    |---|---|---|---|---|---|
    | Maz from the start to (44,48) | 90 | 2, 1 | 90/90 | 2393/2393 (was 2393/2394) | 99.999% |
    | Maz west, from (40,31) (poked: a guard blocks (39,32)) | 369 | 5, 7, 8, 12, 11, 10, 9, 1 | 369/369 | 9690/9690 | 100.000% |
    | Maz south-east, from (60,44) (poked) | 57 | 2, 1, 13 | 57/57 | 1305/1305 | 100.000% |
    | Back from the mountains, Maz location 6 | 12 | 6 | 12/12 | 88/88 (was 5/17 on one frame) | 99.692% |
    | Dungeon region 7, from (4,53), doors as at a new game | 17 | 21, 22 | 17/17 | 252/252 | 99.997% |
    | Dungeon region 7, doors poked open (`0x3544`), hp kept | 81 | 21, 22, 23 | 81/81 | 1228/1228 | 99.995% (34 frames black, see below) |
    | Maz location 4, the dungeon gate's way back (location 21 poked; arrives region 1 (11,13), CONT1-3) (2026-11-23) | 35 | 4 | 35/35 | 690/690 | 99.992% |
    | Dungeon region 7 from the room behind keyhole door 39 (37,52), opened with key -21 (2026-11-23) | 43 | 21, 26, 27 | 43/43 | 670/671 (the click frame's raised door) | 100% on every frame but the click |

    Correction (2026-11-23): region 7's group holds a DJDEC and location
    26 starts another; the scene kept the add-on by name on the way to 27
    (11 extra placements over 11 frames). MAIN `+0x26bf` kills by entity
    type, so the scene now marks add-ons and drops them on every location
    change. Locations 24 (7,3) and 28 (51,19) are not reachable from the
    dungeon trip's side with one door open (`planRoute` on CONT5-3), and
    region 8 has not been reached: not measured.

    Residuals: at location 6 VJARDIN's tree (4-bit bitmap, bank 22)
    shows palette entries 20-21 in the game where crawl draws 36-37
    (FVILLE slot 5): one 16-colour bank off, cause not found (no script
    in the group changes the palette; 0.3% of the pixels).
    **Correction (2026-11-23):** not a bank change: palOffset 22 plus the
    nibbles 14 and 15 passes the bank's end, and the game keeps the pixel
    inside the bank (`(palOffset & 0xf0) | ((palOffset + nibble) & 15)`).
    With that rule location 6 (back from the mountains, 4 actions) goes
    from 98.675% to 100.000% of masked pixels; every other oracle walk is
    unchanged. 11 bitmaps in the three Ishar corpora have such pixels (Ishar
    1 COLCAVE; Ishar 2 OBJET; Ishar 3 SPACE, VDEC1, VJARDIN). The reference
    VM's chunky path adds without wrapping, so the wrap comes from its Amiga
    drawing path; which line was not traced. Two pixels per
    frame differ in location 22. A witch (WITCH7) puts the party to
    sleep on the way; GERDEP `+0x32f` then covers the view with a black
    sprite (slot 9, numelem 20) until a member with hp has `0x183e` = 0
    again. Crawl does not model the party's state, so those frames are
    left out (the black sprite is GERDEP's, not scenery).

22. **Crystals of Arborea's 3D view (2026-11-23, driven and measured).**
    alis runs Crystals (engine 2.0, platform uid `0x6ddd00`). The oracle
    (`crystals`, under the virtual clock) boots through ECRANS's dialogs
    ("new game", "new team": coordinate tests on SOURIS's mouse globals
    `0x2d3a`/`0x2d3c`, z = 199 - y, not forms), defines six warriors and
    presses "3D" (`crystalsBoot`). Findings, all traced and then measured:
    - **Scene group.** MAIN `+0xa33` starts, outdoors (layer `0x2b3c` = 0),
      CIELSOL, ARBRE, NPLAINE, PLAGES (GHABITAT when `0x30a2` is set),
      TOUR, PUIT, GEMEEXT, HABITAT (plus SAMB, the band scripts and
      GUGUS); in a cave (layer 1) OBJETS, SOLCAVE, CAVINT, GEMECAV, ENDIV.
      The boot's 3D press wakes the group once, and a layer change wakes
      the new group on the arrival step (`wakeFreshGroup`).
    - **Grid.** One grid, `INIT.FIC` at `0x7c` (`cdim` dims [2, 114]): row
      = x 0..94, col = 2*y + layer (`gridDims`). §8.3's indexing formula
      holds. A new game changes 30 cells (`CRYSTALS_NEW_GAME_CELLS`, the
      same with the boot's clicks shifted). Tables read with more indices
      than one follow their `cdim` too (`tableDims`; the place table
      `0x2d44` is [2]: without it HABITAT drew no houses).
    - **Party and moves (GUGUS).** x `0x2b38`, y `0x2b39`, raw facing
      `0x2b3a` (1 = y-1, 2 = x+1, 3 = y+1, 4 = x-1: Ishar 1's convention
      with row = x, col = y); start (30, 45) facing 2. The arrow pad: top
      row sidestep left / forward / sidestep right, middle turn left /
      turn right, bottom about-turn (two turns, each a wake). A click
      must be held 3..5 frames (a longer one repeats). The step test
      (`+0x654`): 48/85 pass and message MAIN 100/101, which switch the
      layer at the same x, y (`+0xc96`/`+0xd07`, the cave mouths); below
      -5 blocks; -5 blocks a forward step only; -1..-4 open only when
      their quest flag (`0x2f78`) is 3.
    - **Houses.** After each action GUGUS probes the three cells two ahead
      (`+0x890`); 60..65 (a wizard's house) swaps PLAGES for GHABITAT
      until the party is more than 2 cells away (`crystalsHouseZone`).
      HABITAT messages MAIN 108 at the house's door, which opens the
      house (INTMAIS) and its question (manual protection, not modelled).
    - **Palette.** NAD's (`crystalsPaletteSlot`): slot hour-1 for the hour
      `0x2e97` 1..13 (16..18 for hours 5..7 with `0x30a4`), 14 in a cave,
      13 while `0x2f36` is set. ECRAN's palette is the HUD's.
    - **Screen.** View 320x152, centre (159, 112), no perspective divide
      (pixels match without one; `crystals-perspective-divide` closed).

    | Walk | Actions | Moves | Placements | Masked pixels |
    |---|---|---|---|---|
    | New-game start pose | 1 | - | 148/148 (all the scenery) | 100% |
    | Outdoors, seeded random, hours 1..12, a house swap | 138 | 138/138 | 17,326/17,326 | 99.990% |
    | To the (32,9) cave mouth and 40 actions inside | 87 | 87/87 | 7,083/7,083 | 99.993% |

    Before: the walker drew one script at a time on a synthetic position,
    greyscale, with no movement rule; nothing was compared with the game.
    The walks remove the enemy bands (EBRAIN, EMOVE, ORC_ELF, MORGOT,
    SHAMNIR; `poke 2d3f 0`): EMOVE walks them and GUGUS `+0xb86` starts a
    fight when one is within a cell. Residual: about 0.01% of the pixels,
    small equal-depth overlaps (**corrected 2026-11-23**, item 23: signed
    element numbers; the outdoor walk now matches every pixel). Not
    modelled: the bands, the house interiors, the clock (the walker keeps
    the start hour; `T` steps it).
23. **Display order and equal-depth ties (2026-11-23, traced and measured).**
    The engine keeps one sprite list per screen across frames (`image.c`):
    - `createlem` links a new sprite at the list head (state -1); a put of
      an existing element marks it re-put (state 2); `ccancall` deletes at
      once, `cerasall`/`cerasen` mark state 1;
    - the draw loop walks the list from the head and re-inserts every
      changed sprite (`rangesprite`) by the key (depth desc, `cordspr` desc,
      element desc). A new sprite goes in front of the first ranked equal
      (so it is drawn under its equals); a re-put one goes behind them all
      (on top); untouched sprites keep their place. Not-yet-ranked new
      sprites are skipped as comparators, and re-put ones not reached yet
      compare at their old depth;
    - element numbers and `cordspr` compare as signed bytes. Crystals' trees
      use elements 125..200: 200 sorts as -56, below 1;
    - scripts run in the entity chain order (`atent` +4 links): a new
      entity is linked right after its creator, so MAIN's children run
      newest first. The harness's `R` line prints it: e.g. Ishar 1 CONT1
      `village, fboishar, arbre, samb, plaine, rplaine, fond, ...`;
    - `cordspr` is the entity byte at vram -0x2b, copied into each sprite
      at put time (`putmapin`). Only the `cordspr` opcode sets it, and the
      entity allocator never clears it: Ishar 1 `T.X` `$aa42..$aad2` clears
      the vram and the context fields -1..-52 around it but not -43, and
      alis `script_live` does the same. So a new entity starts with memory
      residue. In the CONT1 -> CONT2 change FBUIS gets -84 and FOND 20
      (`co=` in the dump), which puts FBUIS's tree on top of RPLAINE's and
      FORET's at depth 594. Crawl cannot know the residue and starts every
      entity at 0. That is the whole remaining Ishar 1 walk residual (10 px
      over 129 frames); with the game's bytes (`crawlWalk` `oracleCordspr`)
      the walk matches every pixel.

    `IsharScene.drawPass` and `runFrames` model this (the runner keeps a
    sprite's identity across re-puts). Measured: Crystals outdoor walk 717
    -> 0 bad pixels, cave walk 422 -> 393; every other oracle walk
    unchanged. The cave's 393 are not order: SOLCAVE's flat rect does not
    cover view rows 10..12, and the game leaves the previous frame's CAVINT
    pixels there, where crawl shows colour 0.

    **Correction to item 12 and §8.8's measured note (2026-11-23):** the
    tie order does not follow entity slots. "INCAVE got entity slot 13,
    FORET 12" was a coincidence; the order comes from the list history and
    `cordspr`.

**Not covered yet** (rewritten 2026-11-23; Ishar 3 items 2026-11-24):

- ~~how a click reaches a door's form, and the levers~~ (Ishar 1 solved
  2026-11-25, item 18; Ishar 3's levers and keyhole doors driven, item 19;
  Ishar 2's click doors driven 2026-11-23, its levers and doors 29/30 not);
- Ishar 2's island NPCs, the jail and the cliff (item 19);
- Ishar 3's dungeon region 8 and locations 24 and 28, not measured
  (23, 26 and 27 measured 2026-11-23); the VJARDIN bank residual (item 21);
- monster movement and combat. The walker draws the NPCs at their EN1
  places; GEREN moves them and spawns the roaming ones;
- ~~Ishar 3's townspeople table at a new game~~ (found 2026-11-23: PARAM
  `+0x24a0` reads `INITPV.FIC`, 450 B = 150 rows, 150 cols, 150 kinds,
  into `0x4012`/`0x40ae`/`0x41e6`; the facings `0x414a` stay 0. The
  engine-3.0 decoder stopped at PARAM's first `cfreadv` (opcode `0x74`:
  read a word from the open file into a store target), which is why the
  loader had not been found; `alis-disasm.ts` now decodes it. With the
  table loaded by crawl itself, the 30-action Maz walk matches the same
  709/709 placements (within 12 px) as with the oracle's dumps; zeroed,
  it was 667/709 with no townspeople. The walker draws them, at their
  new-game places: they move in play, which crawl does not model);
- floor objects (AFFOBJ/OBJET);
- Crystals of Arborea's enemy bands, house interiors and map screen
  (item 22).

## 9. The world/region grid system — SOLVED (`CONT*.FIC` + MAIN bytecode loader), CONFIRMED

Found by the 2026-09-01 `re-oracle` pass. The actual walkable-world data
for all three Ishar titles lives in the **`.FIC` sidecar files** (previously
the deprioritized `ishar-fic-files` row), loaded at runtime not through the
container/codec layer at all but through the ALIS VM's raw file-I/O opcodes
(`cfopen` 0x70 / `cfreadb` 0x77 / `cfwriteb` 0x78 / `cfclose` 0x71),
whose call sites — with literal filenames, destination addresses and
byte-exact lengths — sit in `MAIN.DO`'s own bytecode.

### 9.1 The region grids: `CONT<n>.FIC`

One file per world region ("contrée" — matching `MAIN.DO`'s own
`NUMERO DE CONTREE ?` editor prompt). **No header, no compression: the
whole file is one (or two) raw row-major byte grid(s), 1 byte per cell.**

| Title | Files | File size | Layout | Row stride (game's own `cdim`) |
|---|---|---|---|---|
| Ishar 1 | `CONT1-6.FIC` | 4,860 B | one **90×54** grid | 90 |
| Ishar 2 | `CONT1-7.FIC` | 10,800 B | two **60×90** layers (2×5,400) | 60 |
| Ishar 3 | `CONT1-3..6-3.FIC` | 9,348 B | two **57×82** layers (2×4,674) | 57 |

Three independent signals agree per title, meeting the CONFIRMED bar:

1. **Byte-exact loader bytecode in `MAIN.bin`** (decompressed offsets,
   hand-decoded against `alis`'s opcode/opername/storename tables):
   - Ishar 1 `MAIN.bin+0x49d2`: `70 ff 0a 233a 00 02` =
     `cfopen(strvar@vram+0x233a, mode 2)`; `77 0080 12fc` =
     `cfreadb(vram+0x0080, len 4860)`; `71` = `cfclose`. A twin routine at
     `+0x49e3` reads into `vram+0x234a`; matching `cfwriteb` routines at
     `+0x4992`/`+0x49a4` (mode 0x0302) **write the 4,860 bytes back to
     disk** — CONT files are mutable region state (live world persistence
     onto the game disk), not static assets. The filename is set by a
     region-number dispatch (`cswitch2` on byte var `vram+0x4251`) whose
     6 arms each store the literal `"CONT<n>.FIC"` (inline `cstore oimmp`
     strings at `MAIN.bin+0x4a16..0x4a87`).
   - Ishar 2 `MAIN.bin+0x3cb7`: same shape, two reads
     `cfreadb(+0x0080, 5400)` + `cfreadb(+0x159c, 5400)` = 10,800 exactly.
   - Ishar 3 `MAIN.bin+0x4a25` (v30 form, u32 lengths):
     `cfreadb(+0x0260, 4674)` + `cfreadb(+0x14ae, 4674)` = 9,348 exactly.
2. **The game's own array declarations** (`cdim`, opcode 0x29, which writes
   ALIS's self-describing array-dimension header just below the array):
   Ishar 1 `MAIN.bin+0x60`: `29 0080 01 01 005a` = element size 1, one
   stride word **90** for the array at `vram+0x80` (and `+0x191` declares
   the `0x234a` twin, also stride 90; Ishar 2 declares stride **60** for
   both buffers; Ishar 3's v30-form `cdim` declares stride **57** and total
   size 0x1242=4,674). The stride word is what `tabchar()`
   (`alis.c:1431`) multiplies the row index by: **cell address =
   base + x + y*stride**.
   (The two Ishar 2/3 layers are genuinely *layers*, not top/bottom map
   halves: Ishar 2 `CONT1.FIC`'s second 5,400 bytes are 98% zero with a
   tiny sparse alphabet ({1,2,3,4}, a couple of high-bit values) — a
   sparse object/overlay layer over the dense terrain layer, and each
   buffer gets its own separate `cdim` declaration.)
3. **Whole-file autocorrelation** on the shipped `.FIC` bytes independently
   peaks at exactly those strides (90 / 120=2×60 / 57), and an ASCII render
   of Ishar 1's `CONT1.FIC` at 90×54 shows an unmistakable coherent region
   map: a `0xCC/0xCD/0xCE`-walled coastline, road lines, enclosed
   village/compound rectangles, terrain-type patches. (`CONT6` is nearly
   empty — 138 non-zero cells — a special mini-region.)

**Runtime anchor**: the active region grid lives at `basemain + 0x80`
(Ishar 1/2; `+0x260` Ishar 3), i.e. inside MAIN's *runtime variable RAM* —
which is why every prior static scan of MAIN's *file bytes* for the grid
came back empty (vram is zero-initialized at load; the grid arrives via
`cfreadb` afterward).

**Consumers (byte-pattern census across all Ishar 1 decompressed
scripts)**: indexed reads of the grid use opername `omaintc` (0x26 =
`tabchar` on `basemain + offset`); the 3-byte pattern `26 00 80` appears in
exactly the scripts you'd predict — `GERDEP.bin` ("gère déplacement", the
movement handler, 6 sites), `RPLAINE.bin` (12), `ENCONT.bin` (encounters),
`AFFOBJ.bin`, and every outdoor/location scene script (`VILLAGE`, `VILLE`,
`TEMPLE`, `FORET`, `PLAINE`, `MCAVE`, `COLCAVE`, `INCAVE`, `ARBRE`,
`LACUSTRE`, `STEL`, `FONTAINE`, ...) — each paired 1:1 with a read of the
second buffer (`26 234a`). A decoded GERDEP statement
(`GERDEP.bin+0x9a5`): `1e | 38 | 1e 3fd0 | 40 | 1e 137d | 26 0080 | 3a |
12 13` = `cstore( oeval; omainb(0x3fd0); opushacc; omainb(0x137d);
omaintc(0x0080); ofin ) -> sdirb(0x13)` (the `1e`/`0x1e` bytes are the
`cstore` opcode and the `omainb` opername — same byte value, different
dispatch tables) →
**cell = grid[ byteVar(basemain+0x3fd0) × 90 + byteVar(basemain+0x137d) ]**
— identifying the party-position globals (a second variable pair
`0x137c`/`0x3fd1` appears in sibling expressions, likely the
candidate/target cell of a movement test).

### 9.2 Cell values (semantics partially open)

Observed alphabet: `0x00` (dominant; void/outside-region — reads as sea in
the render), low positive codes `0x01..~0x30` (terrain/feature types —
roads render as long `0x03` lines, letters `0x13-0x1b` cluster around
buildings), and high-bit values `0x9D`, `0xCC/0xCD/0xCE` (coastline/borders
— the walls of the rendered map), `0xE1`, `0xE5/0xE6` (dense
forest/mountain patches). `tabchar` reads cells **sign-extended**
(`(s8)xread8`), so "cell < 0" is the natural blocked/special test —
HYPOTHESIS: high-bit = impassable obstacle class, low positive = walkable
terrain whose value selects the scene/location script. The value→scene
dispatch (very likely the `cswitch` streams in `MAIN.bin+0x18e8..0x1c74`,
where all the location `.AO` names sit) is not yet decoded — that, and the
exact role split between the two grid buffers (`0x80` vs `0x234a`:
adjacent-region staging for border crossing, or pristine-copy for
change-detection — both fit the paired reads), are the remaining open
items. See `docs/ishar/TODO.md`.

### 9.3 The other `.FIC` files

- **`EN1.FIC`** (3,640 B Ishar 1; 6,050 B Ishar 2/3) — the encounter/
  monster table bank. Loaded by a scatter-read routine right after the
  CONT dispatch (Ishar 1 `MAIN.bin+0x4a8a`): one `cfopen` + **28 separate
  `cfreadb`s** into distinct `vram` arrays (5×140 B, 12×70 B, 2×210 B,
  1×560 B, ...) summing to **exactly 3,640** — and 29 reads summing to
  exactly 6,050 in both Ishar 2 (`+0x3e0e`) and Ishar 3 (`+0x4adc`,
  write-twin at `+0x4ae4`). So EN1 is a concatenation of the game's
  monster/encounter arrays in vram order, sizes byte-exact from the
  bytecode.
  **Ishar 1 monster table (2026-11-23):** the reads are 70-slot arrays.
  GERDEP's step test reads six of them: row `0x1978` (word, file offset
  0), col `0x1a06` (140), hp `0x1b22` (420), kind `0x22f2` (signed byte,
  2520), region code `0x3910` (3150) and z `0x3a48` (3360). The offsets
  are checked byte-exact against the oracle's boot memory. Slots 0-27 are
  the encounter templates, 28-59 placed monsters and NPCs, and 60-69 the
  slots ENCONT spawns roaming monsters into. A slot blocks a step onto
  its cell (GERDEP `+0x1584`) when hp > 0, kind < 0 and z = 0. Kind >= 0
  is an NPC the party can walk onto, for example Bormin (slot 28, CONT1
  15,29).
  **All three titles (2026-11-23):** each MAIN reads EN1.FIC with one
  run of `cfreadb addr len` in file order. Ishar 1 `+0x4a9e` has 28 reads
  (3,640 B), Ishar 2 `+0x3e22` has 29 (6,050 B), and Ishar 3 `+0x4bcd` has
  29 (6,050 B; `+0x4aec` is its write twin). The lists are
  `ISHAR1/2/3_EN1_READS`, checked by `ishar-entities.test.ts`. They place
  the species array Ishar 1's ENCONT switches on, `0x1ebe`, at file
  offset 770 (§8.8 item 17).
- **`TAB1.FIC`** (Ishar 1, 361 B) — loaded whole by
  `MAIN.bin+0x4b2c`: `cfopen("TAB1.FIC", 2); cfreadb(vram+0x379c, 0x169);
  cfclose` (0x169 = 361 exactly), and declared by `cdim` at `MAIN.bin+0x1bc`
  with stride **19** → a 19×19 byte grid, values {1,2,3,4} only. Role open
  (candidates: encounter-frequency/biome zone table; "EDITER TABLEAU ?"
  suggests editor provenance).

### 9.4 `MAP.DO` — resolved: it's the map *picture*, not a grid

With the corrected bitmap-header offsets (§7 / `docs/ishar-sprite-format.md`
correction: width at header+2, height at header+4 — the prose previously
said +1/+3 while the shipped code correctly used +2/+4), `MAP.bin` parses
completely: a 24-byte script header, an 8-byte bytecode stub, a 2-slot
resource directory (slot 1 = a composite record `ff 01 | elem 0, dx=159,
dz=137`; slot 0 = a **type 0x12 opaque banked-4-bit 320×126 bitmap**,
pixel run `0x4b2..0x5372`, ending 6 bytes before EOF). The old
"`0x88` is 21% of the payload" observation was simply this image's dominant
pixel-pair value. `MAP.DO` is the auxiliary top-down map screen's
*artwork*; the walkable world is §9.1's `CONT*.FIC`.

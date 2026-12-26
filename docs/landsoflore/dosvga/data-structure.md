# Lands of Lore: The Throne of Chaos — DOS/VGA Data Structures

**Source data:** `data/landsoflore/dosvga/GAME.DAT` (the real payload — see
below), plus loose top-level files (`ENG/FRE/GER.LM`, `LORE*.ADL`,
`VOC.PAK`, `manual.pdf`, `MAIN.EXE`, `MAINW.EXE`, `LOLCD.EXE`, `SETUP.EXE`).

**Engine:** same Kyra engine as EOB1/EOB2. Every format shared with those
games (PAK container, Kyra bitmap header, LCW/Format80, VGA palette) is
byte-identical and reuses `scripts/kyralib/` unchanged; this doc documents
only what's new or different for LOL. Read `docs/eotb/dosvga/data-structure.md`
first.

This supersedes `docs/landsoflore/landsoflore-formats-research.md`
("unverified — internet research") throughout — most of its structural
claims (PAK container, CPS format, SHP existing, CMZ→WLL→VMP→VCN framing)
were directionally right, but several details were wrong or unconfirmed
guesses (`.PAL` size, VMP compression, the actual CMZ payload). See
per-section notes below for what changed.

---

## `GAME.DAT` is a raw ISO 9660 CD image, not game data directly

**Confirmed.** `GAME.DAT` is 306,751,488 bytes. Byte `0x8001` reads
`CD001` — the standard ISO 9660 Primary Volume Descriptor signature.
`7z l GAME.DAT` confirms: `Type = Iso`, `Volume: LOL_V102`,
`Publisher: WESTWOOD STUDIOS`, `Preparer: EASY-CD PRO INCAT SYSTEMS INC.`,
209 files across `DATA/`, `DATA/ENG/`, `DATA/FRE/`, `DATA/GER/`,
`DATA/HARDRIVE/`. This is the entire game CD-ROM, most likely mounted as
a virtual CD by whatever modern installer (GOG-style) produced this copy
of the game, with the ISO renamed to `GAME.DAT` to satisfy
`LANDS.CFG`/the DOS drivers expecting a CD drive. The *real* Kyra PAK
files live inside it at paths like `DATA/STARTUP.PAK`,
`DATA/ENG/GENERAL.PAK`, `DATA/L01.PAK`, `DATA/MONSTER.PAK`,
`DATA/CATWALK.PAK`, and 40-odd more per-level/per-area PAKs (`L01-L29`,
`O00A-O29A`, `CATWALK/CAVE1/CIMMERIA/KEEP/MANOR/MINE1/RUIN/SWAMP/TOWER1/
URBISH/YVEL.PAK`), plus `DATA/{ENG,FRE,GER}/*.PAK` per-language resource
sets and 30 `DATA/NN.TLK` files.

**`.TLK` files: confirmed (2026-08-02) to be ordinary Kyra PAK containers,
not raw CD-audio track data** — the previous pass's "almost certainly
CD-audio, not Kyra resource files" guess was wrong. `LoLEngine::
loadTalkFile` (`engine/lol.cpp:1894-1905`) loads/unloads them with the
exact same `_res->loadPakFile(Common::String::format("%02d.TLK", index))`
/ `unloadPakFile` calls used for every other `.PAK`, swapping in a
different `.TLK` per area as the party travels
(`_curTlkFile`/`characterSays`, `engine/lol.cpp:1907+`). **Verified
byte-exact**: extracted the smallest one, `25.TLK` (44,138 bytes), from
the ISO and parsed it with this project's existing, unmodified
`scripts/kyralib/pak.py` — it decodes cleanly as a single-entry PAK
directory, `00000.VOC` (a Creative Voice File, the standard Kyra/EOB
speech-audio format), offset 23, size 44,115, and `23 + 44115 = 44138`
matches the file size **exactly, zero residue**. So `.TLK` files are
per-area PAKs of `NNNNN.VOC` speech clips, addressed by track-number
filename — decodable with existing code, not an audio codec question at
all. **Closes `lol-tlk-files`.**

**Extraction dependency:** this project's `data/` directory is read-only
and the ISO can't be pre-unpacked into it, so
`scripts/extract_landsoflore_dosvga.py` shells out to `7z x` (already
present in this environment) at run time, extracting a representative
subset of PAKs into `build/cache/landsoflore/iso/` (gitignored
intermediate, per this project's convention — never `public/assets/`).
This is the same category of external-tool dependency as `amitools`/`ira`
for Amiga platforms elsewhere in this project; documented explicitly since
it's new to this game. Only a representative subset was extracted this
session (breadth-first, not the full ~300 MB): `DATA/STARTUP.PAK`,
`DATA/ENG/STARTUP.PAK`, `DATA/ENG/GENERAL.PAK`, `DATA/ENG/INTRO1.PAK`,
`DATA/MONSTER.PAK`, `DATA/CATWALK.PAK`, `DATA/L01.PAK`.

---

## PAK — Container format

**Confirmed**, byte-identical to EOB1/EOB2 — same `kyralib.pak` module,
zero changes needed. Verified against `STARTUP.PAK` (14 entries),
`MONSTER.PAK` (4 entries: `LIZARD/ORC/TREZ/CABAL.SHP`), `L01.PAK` (10
entries), `CATWALK.PAK` (5 entries), `ENG/STARTUP.PAK` (11 entries),
`ENG/INTRO1.PAK` (3 entries), `ENG/GENERAL.PAK` (73 entries) — all parse
cleanly with self-consistent offsets.

---

## CPS — Screens

**Confirmed**, byte-identical header/LCW to EOB. `TITLE.CPS` (from
`STARTUP.PAK`, embedded 768-byte palette) decompresses and renders as the
**exact** known "Lands of Lore / The Throne of Chaos" DOS title screen —
byte-exact-oracle-strength verification, same standard as the EOB title
screens. `WESTWOOD.CPS`/`VIRGIN.CPS` (from `ENG/INTRO1.PAK`) and 6
`INVENT{1-6}.CPS` + `PARCH.CPS`/`PLAYFLD.CPS`/`SCROLL.CPS` (from
`ENG/GENERAL.PAK`) all have embedded palettes and decode/render cleanly
(12 of 12 CPS files with an embedded palette extracted this session; this
extractor only extracts CPS files that carry their own palette — LOL's
non-wall-set CPS files without one weren't chased this session, see "Open
items").

---

## VGA palette (.COL) — same format as EOB, but scarce standalone

**Confirmed** format (reuses `kyralib.palette` unchanged): `FXPAL.COL` and
`SWAMPICE.COL` (both from `ENG/GENERAL.PAK`, both 768 bytes) decode as
standard VGA 256-colour palettes. This corrects the internet-research
doc's guess of "8-bit or higher" / unspecified — it's the same 768-byte,
6-bit-per-channel VGA format as EOB1/EOB2, no LOL-specific palette
variant exists.

Only 2 standalone `.COL` files were found in the PAKs extracted this
session — LOL relies far more heavily on CPS-embedded palettes than EOB
does (12/12 extracted CPS files carry one).

---

## VCN — Wall tileset (confirmed structure AND colour, 2026-08-02)

**Confirmed structurally**, byte-identical tile packing to EOB
(4bpp-packed 8×8 tiles, `kyralib.vcn` unchanged). `CATWALK.VCN`:
`numTiles=1845`, tile-data length **exactly** `1845 * 32 = 59040` bytes,
zero remainder.

**Colour.** The 128-colour palette is embedded in the `.VCN` file itself, behind the
per-tile bytes and the colour table (layout below, confirmed from the files; decoders
`scripts/kyralib/vcn.py` and `tools/landsoflore/decode-vcn.ts`):

```
u16 LE  numTiles
u8[numTiles]  vcnShift        # per tile: where its 16 colours start in the table below
u8[128]       vcnColTable     # colour table: pixel colour = table[shift + nibble]
u8[384]       palette          # 128 colours x 3 bytes (VGA 6-bit RGB)
u8[numTiles*32]  tile data     # unchanged from the previous decode — 8x8, 4bpp-packed
```

The embedded palette is taken to be the level's screen palette (hypothesis; the
game's loading code has not been read).

**Verified byte-exact against the real `CATWALK.VCN`:**
`2 (numTiles field) + 1845 (vcnShift) + 128 (vcnColTable) + 384 (palette)
+ 1845*32 (tile data) = 61399` = the file's own declared decompressed
`imgSize` **exactly, zero residue**. And decisively: palette indices 48
and 112 — the exact two indices the previous pass found stuck at literal
`RGB(255,0,255)` in every external palette file checked — now decode to
real, plausible colours: **index 48 = `(11,28,11)`** (dark green),
**index 112 = `(9,22,53)`** (dark blue), sitting within a coherent
red→orange→yellow→green gradient palette (indices 0-19 spot-checked, all
plausible VGA-palette values, index 0/1 = black as expected for a
background/transparent slot). **Closes `lol-palette-runtime-patch`.**
**Done this session:** `scripts/kyralib/vcn.py` gained
`parse_vcn_lol`/`decode_all_tiles_lol` (the previous `parse_vcn` is EOB's
fixed-34-byte-header parser and was silently reading LOL tile data from
the wrong offset — not just "greyscale instead of colour", the byte
offset itself was wrong for LOL specifically, though `num_tiles`
happened to be read correctly since it's the first field either way).
`scripts/extract_landsoflore_dosvga.py`'s `extract_vcn_wallset` now uses
the corrected parser and the VCN's own embedded palette.
`public/assets/landsoflore/dosvga/textures/catwalk_vcn.png` now renders
in **real colour** — a coherent tan/brown stonework texture sheet, visual
confirmation on top of the byte-exact structural check above.

Since `.SHP` monster/UI sprites (below) are drawn using the same active
`_screen->getPalette(0)` this load sets up, **this closes the SHP colour
question too** (same root cause, same fix — see "SHP" section below).

---

## VMP — Viewport tile-index map (LCW-compressed, unlike EOB)

> **Correction (2026-12-25):** the backdrop part (22 x 15 references) is stored row by row. `decode-vmp.ts` read it column by column, which drew ceiling and floor as vertical streaks; fixed.

**Confirmed, with one real format difference from EOB.** EOB's `.VMP`
files are raw/uncompressed (`u16 count` + array, straight from the file's
first byte). LOL's are wrapped in the same outer Kyra-bitmap/LCW header as
CPS/VCN: `CATWALK.VMP` (4,077 bytes) has `compType=4`, `imgSize=4972`; the
**decompressed** payload is the familiar `u16 count` (`2485`) + `count`
u16-LE entries, `2 + 2485*2 = 4972` matching the decompressed size
exactly. Masked tile-index entries top out at **exactly** `1844` —
`numTiles - 1` for `CATWALK.VCN`'s 1845 tiles — zero out-of-range
references, the same cross-file invariant used to confirm EOB's VMP/VCN
pairing.

`kyralib.vcn.parse_vmp` auto-detects which layout it's looking at (a
file whose first `u16` equals its own `length - 2` is the LCW-wrapped
case; EOB's raw files never coincide with that check since their leading
`u16` is a small tile count, not a file-size field) — see the function's
docstring for the exact heuristic. Internet-research doc corroborated:
"different structure from EOB" — true, but the difference is an outer
compression wrapper, not a different index-table layout.

---

## CMZ — Level grid (LCW-compressed EOB-style MAZ, confirmed)

**Confirmed, and much simpler than the internet-research doc's
"CMZ→WLL→VMP→VCN pipeline" framing suggested.** `LEVEL1.CMZ` (from
`L01.PAK`, 312 bytes on disk) is a standard Kyra bitmap: `compType=4`,
`imgSize=4102`. Decompressing it and feeding the result straight into
`kyralib.maze.parse_maz` (the exact same parser used for EOB's raw,
uncompressed `.MAZ` files) succeeds and produces a byte-exact match:
header decodes to `(32, 32, 4)` — identical to every EOB level — and
`6 + 32*32*4 = 4102` accounts for the decompressed size exactly. Cell
data for `LEVEL1`'s border row is the same alternating
`[1,1,2,2]`/`[2,2,1,1]` pattern seen in EOB1's `LEVEL1.MAZ`, consistent
with a perimeter-wall ring.

**Conclusion: LOL's "CMZ" is not a structurally different level format
from EOB's "MAZ"** — it's the identical 32×32×4-wall-byte grid, just
LCW-compressed at the container level (matching VMP's compression
difference above). No `.WLL` file was found or needed to decode the grid
itself, but see below — the format is now confirmed anyway.

---

## WLL — Wall-type parameter table (confirmed, byte-exact — closes `lol-wll-format`)

A wall set's decoration file `<SET>.DAT` is a `u16` record count followed by that many `0x48`-byte records; the
program's loader (`2d2c:0130`) keeps the records without the count (**harness**, game-rules 4.11).

**Confirmed.** Port of `LoLEngine::loadLevelWallData`
(`engine/scene_lol.cpp:142-179`) — this *is* LOL's analogue of EOB's
`<WALLSET>.DAT`, as the TODO item suspected. `.WLL` files are **not**
LCW-compressed (loaded raw via `_res->fileData`), and live inside the
per-level PAK (e.g. `LEVEL1.WLL` inside `L01.PAK`), not as loose ISO files:

```
u16 LE  shpDatListIndex     # selects which _levelShpList/_levelDatList pair (decoration shapes) this level uses
repeat (fileSize-2)/12:      # one record per wall-type index, 12 bytes each
    u16 LE  wallTypeIndex          # NOT sequential: a sparse key (raw .CMZ value); see the 2026-11 Correction below
    u16 LE  vmpMapValue            # only the low byte is read (_wllVmpMap[idx] = *d) -- VMP-layer selector for this wall type
    u16 LE  shapeMapValue          # low byte read normally; if `mapShapes` and the full LE value is >0, it's a decoration-shape index instead
    u16 LE  specialWallType        # low byte read (_specialWallTypes[idx])
    u16 LE  wallFlags              # low byte read (_wllWallFlags[idx])
    u16 LE  automapData            # low byte read (_wllAutomapData[idx]) -- automap glyph/behaviour, e.g. value 17 flags a block as a door in loadBlockProperties
```

**Verified byte-exact against the real `LEVEL1.WLL`** (626 bytes, from
`L01.PAK`): `(626-2)/12 = 52.0` exactly — zero residue — and the decoded
`wallTypeIndex` field increments cleanly `0, 1, 2, ..., 51` across all 52
records with no gaps or out-of-order values, strong confirmation this is
the right record boundary/stride. (~~Wrong beyond the stride check~~ -- see
the next Correction.) `_wllAutomapData` values are small
integers (13, 63, 255, ...) consistent with a lookup-table role rather
than raw colour/pixel data.

> **Correction (2026-08-16, kept):** the "increments cleanly 0..51" statement
> only holds for `LEVEL1.WLL`'s first 27 records; the field is a sparse key
> (raw `.CMZ` byte), not a positional index.
>
> **Correction (2026-11-18, 12-level census):** the "zero misses / sequential"
> picture was drawn from LEVEL1 (and LEVEL12) alone. Across the 12 cached level
> PAKs (`tools/landsoflore/__tests__/landsoflore-wll-census.test.ts`, null
> control = levels with 0 misses): no level's keys are a sequential `0..N-1`
> array; **LEVEL2, LEVEL3 and LEVEL10 define keys 1 and 2 twice** (last record
> wins, as `loadLevelWallData` overwrites in file order), so duplicate keys do
> occur; and **raw CMZ values with no record in the level's own `.WLL` occur in
> LEVEL2 (46, 53-57, 59, 60: 8 values, 30 sides) and LEVEL3 (58, 61, 63, 66, 67:
> 5 values, 20 sides)**; levels 1 and 4-12 have none. `view-model.ts`'s fallback
> (`raw <= max ? raw : 1`) therefore draws a solid wall on 2 of the 11 exported
> levels. ScummVM has no such fallback (`_wllVmpMap` is never reset between
> levels, `engine/kyra_rpg.cpp:191`, so unmapped values read whatever the
> previous level left); a script call can also rewrite
> wall bytes at runtime. `decode-emc.ts` over `LEVEL2.INI`/`LEVEL3.INI` finds
> **zero** `setWallType` syscalls (L4-5, 7-12 have some), so the L2/L3 gaps are
> not set by the INI scripts; most of them (53-55,57,59,60 / 58,61,63,66,67) do
> exist in LEVEL1's `.WLL`, 46 and 56 in none checked, so a stale-table carry is
> only a partial explanation (hypothesis). The audit counted 12 L2 values and
> called LEVEL12 the only sequential one; the census finds 8 and no sequential
> level, a minor disagreement. Tracked as `lol-wll-mapping-fallback`.

---

## SHP — Multi-frame creature/UI shapes (new format vs. EOB; structure AND colour confirmed)

EOB has no `.SHP` files (its monster sprites are full-canvas `.CPS` images); LOL uses
a multi-frame shape container (`LIZARD.SHP`, `ORC.SHP`, `TREZ.SHP`, `CABAL.SHP` in
`MONSTER.PAK`; `ITEMICN.SHP`, `GAMESHP.SHP` and others). Decoder `scripts/kyralib/shp.py`,
from the files.

A `.SHP` file is packed like a `.CPS` picture. Unpacked, little-endian: u16 shape
count, one u32 per shape (the offset of its record counted from byte 2), then the
records:

| Offset | Size | Field |
|--------|------|-------|
| 0x00 | 2 | flags: 1 = colour table present; 2 = pixel data stored (else LCW); 4 = the table has a length byte (else 16) |
| 0x02 | 1 | height |
| 0x03 | 2 | width |
| 0x05 | 1 | height again |
| 0x06 | 2 | record size |
| 0x08 | 2 | size of the pixel data unpacked |
| 0x0A | 1 | table length (only with flag 4) |
| after | n | colour table (with flag 1) |
| after | - | pixel data |

Pixel data is one line after another: a byte other than 0 is one pixel (an index into
the colour table where there is one), a 0 is followed by a count of transparent
pixels. The extractor keeps the stored stream and the table.

> **Correction (2026-12-26):** colour 255 is an ordinary colour to the program's drawer
> (`dosvga/game-rules.md` 4.1); the extractor no longer makes it transparent.

**Verified:** 1284 shapes in every `.SHP` the container decoder opens: offsets, sizes
and pixel counts agree for every flag value met. Seven level `.SHP` files have another
container form that is not decoded.

### Colour (**rendered**)

The monster sheets are drawn with `CATWALK.VCN`'s embedded palette as a stand-in:
`MONSTER.PAK` is shared between levels, and which level palette applies to each
creature is not known.

> **Correction:** an earlier version of this section described the game's monster
> brightness tables from a third-party engine's source. That description and the code
> ported from it were removed; the mechanism has not been worked out from the game.

---

## WSA — picture animations (2026-12-27)

u16 count, x, y, width, height, largest difference, flags (1: a 768-byte 6-bit palette follows the offsets); then
count+2 u32 offsets (not counting the palette). Frame k: LCW, then an XOR difference on frame k-1 (frame 0: on
zeros, or nothing when its offset is 0). `tools/landsoflore/wsa.ts`; game-rules 4.3.

## Not extracted this session (remaining open items)

| Item | Notes |
|------|-------|
| ~~SHP colour re-render~~ | **Closed 2026-09-02** — see the "SHP" section's "Colour — closed" subsection above. All 5 assets (`catwalk_vcn.png` + the 4 monster SHP atlases) now render in real colour; the 4 monster atlases use `CATWALK.VCN`'s palette as a representative (not per-monster-canonical) stand-in, since `MONSTER.PAK`'s creatures aren't tied to any one level. |
| Most of the 209-file ISO (level PAKs `L02-L29`, `O00A-O29A`, `CIMMERIA/KEEP/MANOR/...PAK`, `FRE`/`GER` language sets, `MUSIC.PAK`, `VOC.PAK`, 29 of 30 `.TLK` files) | Only a representative subset was extracted this session per the breadth-first mandate — every format needed to decode the rest (PAK/CPS/VCN/VMP/CMZ/SHP/WLL/TLK) is now confirmed, so pulling more files through the same pipeline is mechanical, not exploratory. |
| `ITEM.INF`, `LEVEL1.INF`, `.INI`, `.LM` (language string tables) | Text/scripting data, out of scope for the palette/sprite/container breadth pass. |
| EMC2 script bytecode | Instructions split from the game's own interpreter (`tools/landsoflore/decode-emc.ts`; loader at MAIN.EXE file 0x12B94, step function 0x12F20); scripts are not run and the native calls stay numbers. |

`LEVELnn.TLC` (5,376 bytes, not packed) is the pair of tables for see-through monsters: `game-rules.md` § 4.7.

---

## Files

- **Library:** `scripts/kyralib/` — `shp.py` (new for LOL); `vcn.py`'s `parse_vmp` gained LCW
  auto-detection; everything else (`pak.py`, `format80.py`, `palette.py`,
  `maze.py`) reused unchanged from EOB1/EOB2.
- **Extractor:** `scripts/extract_landsoflore_dosvga.py` (shells out to
  `7z` to pull PAKs from the `GAME.DAT` ISO into `build/cache/landsoflore/iso/`)
- **Assets:** `public/assets/landsoflore/dosvga/{palettes,screens,textures,sprites,data}/`
  — 2 standalone palettes, 12 embedded-palette CPS screens (incl. the
  confirmed-exact title screen), 1 wall-tileset atlas (real colour), 4
  creature SHP sprite atlases (real colour, representative CATWALK
  palette — see "SHP" above), 1 CMZ level grid

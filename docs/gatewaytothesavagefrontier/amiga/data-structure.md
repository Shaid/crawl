# Gateway to the Savage Frontier (Amiga) — data structure reference

SSI Gold Box engine, Amiga port, 1991. Fourth sibling GLIB-format title
staged in this repo (alongside Curse of the Azure Bonds, Secret of the
Silver Blades, Pools of Darkness, and — same pass — The Dark Queen of Krynn
and Treasures of the Savage Frontier). Real title confirmed from the WHDLoad
rip's own `ReadMe`/`.info` files: "Gateway to the Savage Frontier".

Container format: **`docs/goldbox-glib-format.md`** (shared by every GLIB
title — read that doc first; this page covers only what's specific to this
title). Implementation: `tools/shared/goldbox-glib.ts` (container),
`tools/shared/goldbox-walltiles.ts` (wall geometry + tile decode),
`tools/shared/goldbox-geo.ts` (GEO), `tools/shared/goldbox-ecl.ts` (ECL
bytecode VM). Extractor:
`tools/gatewaytothesavagefrontier/amiga/export-data.ts`. Session history and
open items: `docs/gatewaytothesavagefrontier/TODO.md`.

Raw data: `data/ssi/GatewayToSavageFrontier/data/DiskA`, `.../DiskB`,
`.../DiskC` (a WHDLoad-staged install; `.Slave`/`.info` files and
`Docs/`/`Journal`/`ReadMe`/`Solution` content are out of scope per this
pass's task).

---

## 1. Container — CONFIRMED, 27/27 real GLIB files, no top-level compression

All 27 `.GLB`/`.TLB` files across the 3 disks parse as the standard GLIB
container (`docs/goldbox-glib-format.md` §1-§2) with zero deviation
(`container-directory.json`'s `structurallyOk: 27`, `0 top-level-compressed`,
`0 truncated`). This title needed no adaptation at the container level at
all — the format transfers completely unchanged from Curse/Secret/Pools.

## 2. `WALLDEF.GLB` and 8x8 tile bank — CONFIRMED, byte-for-byte identical scheme

`DiskC/WallDef.glb` — the same 156-byte wall-slice/10-view geometry as every
sibling title, confirmed via the exact-multiple-of-156 byte-length check
(`walldef-geometry.json`: 19 real entries, `allMultipleOf156: true`).

Tile banks: `DiskA/Walls.tlb` supplies the "flat universal+specific" scheme
(scheme 1) and also, paired with `DiskC/Walls.tlb`'s per-wall-id nested
buckets, the compression-aware scheme-2 lookup (same `decodeGlibTileBucket`
+ `buildWallSpecificTileBank` machinery `curseoftheazurebonds`'s own §3
established) — both wired via the same `tilesPath`/`specificTilesPath`/
`universalTilesPath` triple every sibling extractor uses.

**Rendered output**: 95 scheme-1 PNGs (0 skipped — every WALLDEF tile index
falls inside the flat bank) and 65 scheme-2 PNGs (30 skipped — those 30
WALLDEF entries have no matching scheme-2 bucket in `DiskC/Walls.tlb`, the
same "not every wall id has a per-id bucket" shape already seen on other
titles, not a decode error). Visually inspected (4x nearest-neighbor
upscale) several scheme-2 renders — `walldef2-12-wall0-view6.png` shows a
clear, structured repeating grid with sconce/torch-like features;
`walldef2-15-wall1-view6.png` shows a distinct vertical-bar/portcullis
pattern; `walldef2-12-wall3-view6.png` shows an arched-column motif — all
non-degenerate and consistent with the established Gold Box wall-art visual
grammar from the sibling titles.

## 3. `GEO.GLB` — CONFIRMED, standard fixed 1024-byte/16x16 shape, 30/30 levels

`DiskC/Geo.glb` decodes with the standard fixed-size decoder unchanged (no
variable-size adaptation needed, unlike The Dark Queen of Krynn) — 30/30
levels, zero deviation.

> **Correction (2026-11-18, audit; re-run this pass):** "30/30 CONFIRMED" is
> overstated. The shape/length check holds 30/30, but the wall-adjacency
> oracle (agreement on cell edges where at least one side has a wall)
> collapses on **levels 21-26: 0/377, 0/374, 0/370, 0/420, 0/311, 0/370** (the
> other 24 levels are 100%). Their S/W planes are all zero and `doorN` is 1 in
> ~236/256 cells, so these are not dungeon grids — likely overland/wilderness
> data in a different encoding. The walker's maze for 21-26 is therefore
> meaningless. Tracked as `gsf-geo-21-26-encoding`.

## 4. `ECL.GLB` wallset-slot binding — CONFIRMED, v1.1 opcode table UNCHANGED

`DiskC/ECL.glb` uses the **v1.1 opcode table (`OPCODE_TABLE`) with no
adaptation at all** — the same table Curse/Secret/Pool of Radiance use, at
the standard `base=0x8000`. A corpus-wide reachability walk (worklist-based,
following `GOTO`/`GOSUB`/`ON GOTO`/`ON GOSUB`/`NEWECL` targets) produced
**0 unknown opcodes and 0 desyncs** across every visited instruction.

**Result: 22/30 levels resolved, 64 slots total.** Every level that resolves
at all resolves all 3 slots (the same pattern established on every sibling
title). *(Overstated — 2026-11-18 audit: level 21 resolves only
`{slot1: 18}`, and 21-26 are not dungeon grids at all, see §3.)* The remaining 8 levels have no reachable static wallset-load hit and
no successful `NEWECL` chase target — the same "genuinely script-less"
outcome Pool of Radiance's levels 30/31/32 already established as real, not
an error.

**Verified resolved-cell example** (level 3, `wallsetBinding = {slot1: 12,
slot2: 15, slot3: 5}`): cell `(2,0)` facing North has wall type `1` ->
`(slot 0, slice 0)` -> `slot1` = flat id `12` -> WALLDEF id `12`, wallset
index `0` -> `walldef2-12-wall0-view6.png` — the same non-degenerate,
structured render inspected in §2.

## 5. Extractor and outputs

Run from the repo root:

```
npx tsx tools/gatewaytothesavagefrontier/amiga/export-data.ts
```

(defaults to `data/ssi/GatewayToSavageFrontier/data`). Writes to
`public/assets/gatewaytothesavagefrontier/amiga/`:

- `data/container-directory.json` — 27/27 GLIB files OK, 0
  top-level-compressed, 0 truncated.
- `data/walldef-geometry.json` — 19/19 entries confirmed multiples of 156.
- `textures/walldef-<id>-wall<n>-view6.png` — 95 scheme-1 renders.
- `textures/walldef2-<id>-wall<n>-view6.png` — 65 scheme-2 renders (30
  entries skipped, no scheme-2 bucket).
- `dungeon/level-<id>.json`, `dungeon/levels-index.json`,
  `dungeon/wall-index.json` — 30 decoded GEO levels + wallset-binding data
  for 22 of them, consumed by the walker.

## 6. File catalog (2026-12-25)

Counts and geometry only; formats in `docs/goldbox-glib-format.md` §8. Regenerate
with the extractor (`data/glib-catalog.json`). "5p" = 5 colour planes.

| File | Tag | Blocks | Images | Geometry (count) | Palettes |
|---|---|---|---|---|---|
| `DiskA/Always.tlb` | TILE | 129 | 128 | 8x8 5p (62), 16x16 5p (11), 8x12 5p (6), +21 more | 1 |
| `DiskA/ComSpr.tlb` | TILE | 26 | 26 | 24x24 5p+mask (26) |  |
| `DiskA/Sky.tlb` | TILE | 3 | 3 | 88x15 5p+mask (1), 24x15 5p+mask (1), 88x45 5p (1) |  |
| `DiskA/Sounds.glb` | DIG8 | 11 |  | block sizes: 192 (1), 466 (1), 2246 (1) |  |
| `DiskA/Strings.glb` | TEXT | 308 |  | block sizes: 6 (40), 8 (39), 4 (37) |  |
| `DiskA/Walls.tlb` | GLIB | 65 | 65 | 8x8 5p+mask (49), 8x8 5p (16) |  |
| `DiskB/Body.tlb` | TILE | 17 | 17 | 88x48 5p (17) |  |
| `DiskB/CBody.tlb` | TILE | 128 | 128 | 24x24 5p+mask (128) |  |
| `DiskB/CHead.tlb` | TILE | 56 | 56 | 24x10 5p+mask (28), 24x8 5p+mask (28) |  |
| `DiskB/Cpic.tlb` | TILE | 130 | 130 | 24x24 5p+mask (85), 24x48 5p+mask (22), 48x24 5p+mask (17), +1 more |  |
| `DiskB/DungCom.tlb` | TILE | 25 | 25 | 24x24 5p (25) |  |
| `DiskB/Head.tlb` | TILE | 20 | 20 | 88x40 5p (20) |  |
| `DiskB/Item.glb` | GLIB | 28 |  | block sizes: 63 (16), 126 (5), 189 (3) |  |
| `DiskB/MonCha.glb` | GLIB | 69 |  | block sizes: 422 (69) |  |
| `DiskB/MonItm.glb` | GLIB | 37 |  | block sizes: 189 (12), 126 (11), 252 (7) |  |
| `DiskB/MonSpc.glb` | GLIB | 33 |  | block sizes: 9 (13), 18 (9), 27 (4) |  |
| `DiskB/Pic.tlb` | GLIB | 146 | 73 | 88x88 5p (73) | 73 |
| `DiskB/RandCom.tlb` | TILE | 6 | 6 | 24x24 5p (6) |  |
| `DiskB/Title.tlb` | TILE | 7 | 6 | 320x200 5p packed (4), 320x100 5p packed (2) | 1 |
| `DiskB/WildCom.tlb` | TILE | 34 | 34 | 24x24 5p (34) |  |
| `DiskC/BigPic.tlb` | TILE | 13 | 12 | 128x120 5p (4), 320x200 5p (1), 304x120 5p (1), +6 more | 1 |
| `DiskC/ECL.glb` | DATA | 24 |  | block sizes: 1097 (1), 3462 (1), 3798 (1) |  |
| `DiskC/Geo.glb` | DATA | 30 |  | block sizes: 1024 (30) |  |
| `DiskC/Sprit.tlb` | GLIB | 120 | 120 | 24x21 4p+mask packed (15), 8x12 4p+mask packed (10), 24x14 4p+mask packed (4), +58 more |  |
| `DiskC/Tiles.tlb` | HLIB | 48 | 48 | 24x24 4p (48) |  |
| `DiskC/WallDef.glb` | DATA | 19 |  | block sizes: 780 (19) |  |
| `DiskC/Walls.tlb` | GLIB | 2392 | 2384 | 8x8 5p+mask (1474), 8x8 5p (910) [8 empty] |  |

Not identified: `*.slb` (magic `SLBR`, sound/music library), `*.fon`,
`ITEMS.DAT` (2,048 bytes; 128 x 16 as in the DOS item-type table is a
hypothesis), and what the individual ids mean.

## Script operand counts from the executable (2026-12-25)

The export now uses the table read from this title's own command handlers
(`tools/shared/goldbox-ecl-exe.ts`; `docs/goldbox-remake-survey.md`, "Script
language"). All 24 script blocks walk with 0 unknown opcodes and 0 lost jumps (before: 110 lost). **Correction:** §4's 'v1.1 table unchanged' is wrong for the menus and `32`, `34`, `36`, `40`. 23 of 30 levels now bind a wall set.

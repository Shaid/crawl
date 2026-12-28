# Elvira II: The Jaws of Cerberus (Amiga) — data structure reference

Horrorsoft/Adventure Soft, 1991. AGOS-family engine (ScummVM `GType_ELVIRA2`).
First-contact pass, 2026-09-02.

Container + codec: **`docs/horrorsoft-pkd-format.md`** (2026-12-28; what this page says about
§§1-3 of the older `docs/agos-pkd-format.md` is history) (shared by Elvira, Elvira
II, and Waxworks — read that doc first, including §0's correction of the
prior triage pass's "different header" hypothesis). Implementation:
`tools/shared/horrorsoft-vga.ts` + `tools/shared/agos-vga-export.ts` (`.pkd`),
`tools/shared/ilbm.ts` (`Pics/`). Extractor:
`tools/elvira2/amiga/export-data.ts`. Open items: `docs/elvira2/TODO.md`.

Raw data: `data/elvira2/amiga/data/` (200 `.pkd` files, zones 0-99, + one shared `013.OUT`; also `text02`-`text09`,
`tables01` + `tables03`-`tables09`),
`data/elvira2/amiga/Pics/` (4 plain IFF `ILBM` files), plus `Docs`,
`ReadMe` (out of scope) and `Elvira2.slave` (WHDLoad slave).

## 1. `.pkd` zones — CONFIRMED, same container/codec as Elvira 1

100 zones, ids 0-99 fully contiguous — a cleaner numbering than Elvira 1's.
All 100 have both a type-1 and type-2 file; 99 decode with at least one
real picture (zone 99 has only one junk table entry).

> **Correction (2026-11-18):** previously "93 zones / 7 empty / 2,303 images"
> — truncated by the early-stop table walk (`docs/agos-pkd-format.md` §3).
> Full walk: **3,272 images in 99 zones** (3,273 table entries incl. the junk
> one). Also: zones 80 and 99 plus one more declare **0 palette banks**
> (`vga1` word +2); zone 80's old `palettes/zone080.json` was read from header
> bytes and is removed (§2 correction in `docs/agos-pkd-format.md`).

3,272 images decoded corpus-wide. Sizes range from small UI icons up to
full scene pictures; the largest sampled screen (zone 78) is a 224x127
picture. **`colorDepth = 4` throughout, palette scale confirmed identical
to Elvira 1** (`docs/agos-pkd-format.md` §2) — no Elvira-2-specific
palette-load code path was needed for a static per-picture render (the
VC-opcode multi-slot compositing scheme in `vga_e2.cpp`'s `setPaletteSlot`
is real but not required to recover a coherent single image).

**Visual verification** (`public/assets/elvira2/amiga/screens/`):
- `zone021_img1.png` — a snarling blue-furred werewolf/creature close-up.
- `zone078_img36.png` — a fiery, organic (heart/hellscape-looking) scene.
- `zone005_img1.png`, `zone006_img1.png`, `zone031_img1.png` — additional
  coherent scene renders among the 40 screen samples.

## 2. `Pics/` — plain IFF `ILBM`, CONFIRMED byte-exact

4 files, no `.pkd` wrapping at all (the probe recon's "plain ILBMs hiding
in odd places" finding, confirmed and decoded this pass):
`SpiderCavesLevelA`-`D`. Each is a standard EA IFF-85 `FORM ILBM`: `BMHD`
(640x400, 4 planes = 16 colours, ByteRun1 compression), `CMAP` (16 x RGB),
`BODY` (row-interleaved planar, ByteRun1-compressed). Decoded with
`tools/shared/ilbm.ts` (new this pass — generic EA IFF-85 BMHD/CMAP/BODY
reader composed from `@seer-project/iff`'s chunk walker + `decodeByteRun1`,
and this repo's own `decodePlanarRowInterleaved`).

**Byte-exact verification**: the rendered picture is a fully legible
dungeon-level cheat-map — readable room labels ("Spider Caves Level 'A'"),
a legend ("Down to level below" / "Up to next level" / "Poison mushroom" /
"Room 1-5"), room numbering (I-V), and even the "SKID ROW" release-group
credit baked into the original scanned map graphic — every character
crisp with zero garbling. See
`public/assets/elvira2/amiga/screens/pics-SpiderCavesLevelA.png` (and
`-B`/`-C`/`-D`).

These are almost certainly manual/cluebook-style player reference maps
for the "Spider Caves" dungeon level, not in-engine room backgrounds
(640x400 is far larger than any `.pkd` picture in the corpus, and the
content is diagrammatic, not a rendered scene).

## 3. Output

```
public/assets/elvira2/amiga/
  textures/zoneNNN.png + .json    -- pkd zone atlases (as Elvira 1)
  screens/zoneNNN_imgI.png        -- 40 largest-picture samples
  screens/pics-<Name>.png         -- the 4 Pics/ ILBM level maps
  palettes/zoneNNN.json
  data/zones.json
```

## 4. Still open

See `docs/agos-pkd-format.md` §4 for the shared open items (`.out`/sound,
`vga1` VC-script semantics, palette banks). Elvira 2's
`data/` directory also has only a single `013.OUT` (vs. Elvira 1's ~19) —
plus several files entirely unexamined this pass: `0tune`-`9tune` (music,
same un-probed family as Elvira 1's `*tune`), `ICON.DAT`, `menus.dat`,
`tables01`/`03`-`09` and `text02`-`text09` (plain text + `stripped.txt`
index — the same lead as Waxworks's `text*`/`table*`), `gameamiga` (the
game database, **not** the executable; `runit` is the executable),
`start`, `stripped.txt` (TEXT index, 8-byte entries). `Docs/` directory
content also unexamined. `0tune`-`9tune` are ProTracker modules (solved
format, extractor pending). The `Pics/` ILBMs carry a "SKID ROW" credit and
are not in ScummVM's file list: release-group add-ons, not retail data.


## 5. Rooms, mazes and the walker (2026-12-28)

The database, scripts, rooms and picture scripts are described in `docs/horrorsoft-scripts.md`,
written on 2026-12-28 from the games' programs alone. It replaces the sections that stood here:
those, and the readers they described, had been worked out with ScummVM's source at hand.
Reader `tools/shared/horrorsoft-world.ts`, pictures `horrorsoft-picture-script.ts`, map
`horrorsoft-maze.ts`; what they make was compared with the program's own routines under Unicorn.

`tools/elvira2/amiga/export-maze.ts` writes 14 worlds: three sets of rooms (118, 22 and 4), the 22
rooms that lead into a maze only, and one world for each level of the grid mazes 744 (30 x 30 x 4)
and 760 (20 x 20 x 6), 2,298 squares. Of the 283 exits between rooms 280 lead back. 643 of 647 room
pictures and all 9,186 maze pictures are drawn (2,214 different ones).

- **Correction:** the way up in a maze leads to the level with the *lower* square numbers (the
  program's step, 105a00). With that all 12 ways down have their way up; the earlier reader had it
  the other way round, and 1 of 4 did.
- A locked way down is a hole in the floor (52 squares); the walker does not fall through it.
- The 22 doorways named by scripts stand open here, though the game keeps them shut at first.
- Hypothesis: room 452 leads to square 3240 of maze 744, one of the two squares to which typed
  commands of script 0 bring the player. The other (193 in maze 760) is where the walker starts there.
- The new-game script puts the player in room 854, which holds the starting objects; the opening
  then moves the player on (`elvira2-start-room`).

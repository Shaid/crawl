# Waxworks (Amiga) — data structure reference

Horrorsoft/Adventure Soft, 1992. AGOS-family engine (ScummVM `GType_WW`).
First-contact pass, 2026-09-02.

Container + codec: **`docs/horrorsoft-pkd-format.md`** (2026-12-28; what this page says about
§§1-3 of the older `docs/agos-pkd-format.md` is history) (shared by Elvira, Elvira
II, and Waxworks — read that doc first). Implementation:
`tools/shared/horrorsoft-vga.ts` + `tools/shared/agos-vga-export.ts`. Extractor:
`tools/waxworks/amiga/export-data.ts`. Open items: `docs/waxworks/TODO.md`.

Raw data: `data/waxworks/amiga/data/` (297 zone `.pkd` + `icon.pkd` + 59 `.OUT`, zones
0-155, 4-digit filenames — `NNN1.pkd`/`NNN2.pkd`/`NNN3.OUT`), plus
`Manual`, `Solution`, `ReadMe` (out of scope) and `Waxworks.Slave`
(WHDLoad slave).

## 1. Zone inventory — the largest corpus of the three games

156 zones, ids 0-155 fully contiguous. **15 zones have only a type-1
file** (zones 10, 20, 21, 22, 24, 32, 34, 35, 85, 89, 91, 92, 93, 95, 96).
Of the remaining 141 with both files, 140 decode with real pictures (one has
no valid table entry).

> **Correction (2026-11-18):** (a) the type-1-only zones are **not**
> "pure-text/dialogue" zones. They are exactly the zones where ScummVM's
> `zoneTable[]` = 3 (`zones.cpp:43-86`): they load their `vga2` from zone 18
> (zones < 85) or zone 94 (zones >= 85), the shared first-person **maze**
> graphics. Their scripts draw 1,016 image numbers, all resolving to valid
> entries in `0182.pkd`/`0942.pkd`; zone 41's atlas is first-person corridor
> views. (b) the "15 more have empty `vga2` tables" claim came from the
> truncated table walk. (c) 46 zones declare 0 palette banks; 39 were
> previously exported with noise palettes from header bytes (now greyscale,
> no palette file). (d) the cited path `data/agos-pkd-format.md` never
> existed (it is `docs/agos-pkd-format.md`).

4,381 images decoded corpus-wide (first pass: 2,318 — truncated walk) — the largest single-game count of the
three. Container/codec/palette all identical to Elvira 1
(`docs/agos-pkd-format.md` §§1-3); filename digit width is the only real
difference (`pkdFilename('waxworks', ...)`, 3-digit zone id vs. Elvira's
2-digit).

> **Correction (2026-11-21):** the type-1-only zones' pictures are composed by picture scripts (`docs/horrorsoft-scripts.md` §5); the room/exit database is decoded (§5); a maze walker exists (§7).

**Visual verification** (`public/assets/waxworks/amiga/screens/`):
- `zone064_img3.png` — a gold-and-marble Egyptian tomb chamber with two
  sarcophagi/statues and a central altar — matches Waxworks' well-known
  Egyptian wax-exhibit setting.
- `zone147_img3.png` — a stone dungeon/prison wall with a barred window.
- `zone068_img3.png`, `zone044_img1.png`, `zone062_img4.png` — additional
  coherent scene renders among the 40 screen samples.

## 2. Additional un-probed resources

Waxworks' `data/` directory has a much richer non-`.pkd` file set than
Elvira 1/2, not examined this pass:

- `text01`-`text25` — plausibly dialogue/narrative text tables (the
  filename pattern strongly suggests this, but no format/encoding was
  checked).
- `tables01`-`tables16`, `xtable01`-`xtable04`, `tbllist`, `xtbllist` —
  plausibly index/lookup tables paired with the `text*`/`table*` files
  (the `tbllist`/`xtbllist` naming suggests a directory-of-directories).
- `MENUS.DAT`, `stripped.txt` (TEXT index, 25-byte entries) — un-probed.
- Music: `0tune`-`2tune`, `7tune`-`10tune`, `23tune`-`26tune` —
  `simon_decr`-compressed ProTracker modules (solved format; `2tune`/`8tune`/`9tune`/`10tune`
  hold several modules at ScummVM's `amigaWaxworksOffs` offsets).
- `gameamiga` (`simon_decr`-compressed game database: items/rooms/exits/
  subroutines — **not** the executable; `runit` is), `start`, `icon.pkd`, `saves/` (save games, out of scope).

This is the single most promising lead for a follow-up pass — a
`text*`/`table*` pair is a classic string-table + index-table shape, and
Waxworks' dialogue/narration would be genuine, well-documented-horror-genre
game content (a strong `domain-archetype-plausibility-oracle.md`-style
verification target once decoded).

## 3. Output

```
public/assets/waxworks/amiga/
  textures/zoneNNN.png + .json    -- pkd zone atlases (as Elvira 1)
  screens/zoneNNN_imgI.png        -- 40 largest-picture samples
  palettes/zoneNNN.json
  data/zones.json
```

## 4. Still open

See `docs/agos-pkd-format.md` §4 for the shared open items. Waxworks-
specific: the whole `text*`/`table*` family (§2) — the single largest
undecoded lead (Elvira II has the same `text*`/`tables*` family); `.OUT` sound
files (format identified, extractor pending — see `docs/agos-pkd-format.md` §4).


## 5. Rooms, scripts and the walker (2026-12-28)

The database, scripts, rooms and picture scripts are described in `docs/horrorsoft-scripts.md`,
written on 2026-12-28 from the games' programs alone. It replaces the sections that stood here:
those, and the readers they described, had been worked out with ScummVM's source at hand.
Reader `tools/shared/horrorsoft-world.ts`, pictures `horrorsoft-picture-script.ts`, map
`horrorsoft-maze.ts`; what they make was compared with the program's own routines under Unicorn.

`tools/waxworks/amiga/export-maze.ts` writes 5 worlds of 579, 386, 217, 180 and 21 rooms (1,396 rooms
in all; sets of fewer than 5 are left out). All 2,890 exits lead back the same way. 5,463 of 5,463
pictures asked for are drawn, 2,393 different ones in 59 zones; the earlier reader drew 4,007 and left
most of world 1 (2 % of its rooms complete, now 97 %) and world 3 (39 %, now all) blank.

- World 5 holds the start room 311.
- Which way the pictures face, measured: for the maze rooms the middle of a picture is flat and dark
  exactly when the exit ahead is open; with the facing turned by one, two or three quarters that is
  gone (test).
- In 181 rooms a picture hangs on something only a running game knows, or the scripts never end;
  178 of them are in world 4.
- Some pictures of the third world (zone 40) have nothing behind their pieces. They equal what the
  program draws from the state of a new game; whether play sets something first is open
  (`waxworks-worlds-40-50`).
- Animated figures are not drawn, and doors cannot be opened.

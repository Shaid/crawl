# Wizardry 7 Gold: first look (2026-12-29)

Data: `data/wizardry7/gold/` (gitignored), unpacked from the user's GOG installer with `innoextract -I app`.
`WIZARD.EXE` is a PE32 (i386) Windows program. All multi-byte fields are little-endian.

## Established

- `MASTER.HDR` and `DISK.HDR` have Wizardry 6's shape (`docs/wizardry6/dosega/data-structure.md` 1.2-1.3).
  `SCENARIO.GLD` (368,320 bytes) splits into ten sections; size x count of each ends exactly on the next
  `DISK.HDR` offset, and the last ends at end of file.

  | Section | Record | Count | Wizardry 6 (record, count) |
  |---|---|---|---|
  | 0 | 64 | 14 | 64, 14 |
  | 1 | 72 | 600 | 74, 500 |
  | 2 | 2768 | 32 | 1346, 16 |
  | 3 | 2896 | 32 | 1740, 16 |
  | 4 | 232 | 250 | 222, 250 |
  | 5 | 148 | 96 | 142, 32 |
  | 6 | 32 | 800 | 32, 400 |
  | 7 | 54 | 200 | 40, 200 |
  | 8 | 350 | 96 | 314, 64 |
  | 9 | 12 | 64 | 12, 64 |

- Section 1 has a name at +0 in 567 of 600 records, section 4 in 250 of 250.
- `MSG.GLD` is 98 % printable bytes, so the text does not look compressed; `MISC.HDR` (Wizardry 6's Huffman
  tree) is all zero. `MSG.HDR` starts with a count, 1998; its record layout is not worked out.
- `res/bits/` holds 8-bit BMPs grouped by the names of the `.VGA` / `.PIC` files, and `res/media/` sound, music
  and video. These can serve as a reference for decoding the original pictures.

## Status (2026-12-29)

- Pictures: environment sets, full screens and 78 of 85 `MON` files decode (`pc/data-structure.md`).
- Maze: wall layout and environment type per level confirmed against `WIZARD.EXE`'s own routines
  (131,072 of 131,072 edge values).
- View: 384 of 384 sampled views equal the program's own `.VGA` drawing, pixel for pixel on 640x400. In normal
  play the program draws bitmaps from `res/bits/` instead, so the running game will look somewhat different.
- Walker: `?game=wizardry7` (dev server, `/tools/walker/index.html`), showing the game's own draw list for each
  pose with the `.VGA` art. The start square is chosen by us. Events, monsters, items and hazards are absent.
  Nothing has been compared with the running game.
- Not started: `MSG.HDR` / `MSG.GLD`, the other scenario records, any game rule.

Open items: `TODO.md`.

## Other releases (also gitignored)

- `data/wizardry7/dos/DSAVANT/`: the DOS release (`DS.EXE` with `.OVR` overlays). `SCENARIO.DBS` is byte-identical to
  the Windows `SCENARIO.GLD`. `SCENARIO.HDR`, `MSG.HDR`, `MISC.HDR` and most `MON##.PIC` files differ from the
  Windows ones; `TILEDATA.VGA` and `PALETTE.DEF` are the same.
- `data/wizardry7/mac/`: a DOS emulator (Boxer) around the DOS game; all 242 files of its game folder are identical to
  the DOS release's. There is no separate Mac program to read.

## Commands

The Python tools need `unicorn` (venv of `tools/mm2/rules_oracle`).

```
npx tsx tools/wizardry7/export-data.ts
tools/mm2/rules_oracle/.venv/bin/python tools/wizardry7/capture_views.py      # about 10 minutes, ~60 MB
tools/mm2/rules_oracle/.venv/bin/python tools/wizardry7/oracle/oracle.py build/wizardry7/oracle.json
npx tsx tools/wizardry7/verify.ts
npx tsx tools/wizardry7/compare-bmp.ts
npx vitest run tools/wizardry7
```

## Next steps

1. A person's look at the walker beside the running game (palette, walls, doors, outdoor scenery).
2. `MSG.HDR` / `MSG.GLD`, and the per-level special records (events, fittings), with the script side they need.
3. Port the view walk, so the view follows the live maze.

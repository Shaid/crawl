# Elvira II: The Jaws of Cerberus — open work

Single status surface for this game. See `docs/elvira2/amiga/data-structure.md`
and the shared `docs/agos-pkd-format.md` for format details — this file only
tracks what's still open.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| elvira2-out-sfx | open | Write the `.out` sound extractor (format identified: raw signed 8-bit PCM, per-game record layout) | `docs/agos-pkd-format.md` §4 | 2026-11-18 audit-apply |
| elvira2-tune-music | open | Write the `*tune` extractor (format identified: `simon_decr`-compressed ProTracker modules) | `docs/agos-pkd-format.md` §4 | 2026-11-18 audit-apply |
| elvira2-vga1-scripts | open | Picture scripts are read and compared with the program; left: animated figures, full-screen pictures, fades, command 58 | `docs/horrorsoft-scripts.md` §5-6 | 2026-12-28 |
| elvira2-palette-slots | open | Real palette load: `vc22_setPalette`, script-selected banks, `paletteMod`; Elvira 1 loads only 13 zone colours + `extraColors` | `docs/agos-pkd-format.md` §2 correction | 2026-11-18 audit-apply |
| elvira2-paletteless-zones | open | Palette source for zones whose `vga1` declares 0 banks (atlases are greyscale meanwhile) | `docs/agos-pkd-format.md` §2 correction | 2026-11-18 audit-apply |
| elvira2-text-tables | open | Decode `text02`-`text09` / `tables01`,`03`-`09` + `stripped.txt` index (8-byte entries; plain text) | `docs/elvira2/amiga/data-structure.md` §4 | 2026-11-18 audit-apply |
| elvira2-misc-files | open | Remaining files: `ICON.DAT`, `menus.dat`, `start`, `Docs/` | `docs/elvira2/amiga/data-structure.md` §4 | 2026-11-18 audit-apply |
| elvira2-start-room | open | The new-game script puts the player in room 854 (starting objects); where the opening then leads is not traced, so the room worlds start at the first pictured room | `docs/elvira2/amiga/data-structure.md` §5 | 2026-12-28 |
| elvira2-gated-pictures | open | 2 rooms and 3 maze squares hang on chance, the clock or a click box; animated figures not drawn | `docs/elvira2/amiga/data-structure.md` §5 | 2026-12-28 |
| elvira2-maze-entry | open | Confirm that room 452 leads to square 3240 of maze 744 (hypothesis; no script names the square) | `docs/elvira2/amiga/data-structure.md` §5 | 2026-12-28 |
| elvira2-maze-pits-doors | open | Where a fall through a hole ends, and the scripts that open closed and locked maze doors | `docs/elvira2/amiga/data-structure.md` §5 | 2026-12-28 |

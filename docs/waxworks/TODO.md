# Waxworks — open work

Single status surface for this game. See `docs/waxworks/amiga/data-structure.md`
and the shared `docs/agos-pkd-format.md` for format details — this file only
tracks what's still open.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| waxworks-text-tables | open | Decode `text01`-`text25`/`tables01`-`16`/`xtable01`-`04`/`tbllist`/`xtbllist` + `stripped.txt` index (25-byte entries) — dialogue/narration string tables (tables/xtables are now parsed as subroutines; room names/long text ids `setShortText`/`setLongText` still need the `text*` banks) | `docs/waxworks/amiga/data-structure.md` §2, §5 | 2026-11-21 game-re |
| waxworks-out-sfx | open | Write the `.out` sound extractor (format identified: raw signed 8-bit PCM, per-game record layout) | `docs/agos-pkd-format.md` §4 | 2026-11-18 audit-apply |
| waxworks-tune-music | open | Write the `*tune` extractor (format identified: `simon_decr`-compressed ProTracker modules) | `docs/agos-pkd-format.md` §4 | 2026-11-18 audit-apply |
| waxworks-vga1-scripts | open | Picture scripts are read and compared with the program; left: animated figures, full-screen pictures, fades, command 58 | `docs/horrorsoft-scripts.md` §5-6 | 2026-12-28 |
| waxworks-palette-slots | open | Real palette load: `vc22_setPalette`, script-selected banks, `paletteMod`; maze zones use bank 0 of their own 1-bank `vga1` (rendered, unverified against a screenshot) | `docs/agos-pkd-format.md` §2 correction | 2026-11-21 game-re |
| waxworks-paletteless-zones | open | Palette source for zones whose `vga1` declares 0 banks (atlases are greyscale meanwhile) | `docs/agos-pkd-format.md` §2 correction | 2026-11-18 audit-apply |
| waxworks-maze-object-state | open | Pictures show the state of a new game; 181 rooms hang on something only a running game knows or on scripts without end; doors cannot be opened | `docs/waxworks/amiga/data-structure.md` §5 | 2026-12-28 |
| waxworks-maze-turn-direction | open | Which way the Left and Right arrows turn on the screen (the walker takes facing + 3 as left); needs a look at the running game | `docs/waxworks/amiga/data-structure.md` §5 | 2026-12-28 |
| waxworks-worlds-40-50 | open | Both worlds are drawn now; some pictures of zone 40 have nothing behind their pieces when started from a new game: does play set variables first? | `docs/waxworks/amiga/data-structure.md` §5 | 2026-12-28 |
| waxworks-misc-files | open | Remaining files: `MENUS.DAT`, `icon.pkd` (simon_decr), `start`, `runit` | `docs/waxworks/amiga/data-structure.md` §2 | 2026-11-18 audit-apply |
| waxworks-out-rate | open | Second u16 of Waxworks `.OUT` records (values 5,7,8,9,10,16), probably a sample-rate code | `docs/agos-pkd-format.md` §4 | 2026-11-18 audit-apply |

# Elvira: Mistress of the Dark — open work

Single status surface for this game. See `docs/elvira/amiga/data-structure.md`
and the shared `docs/agos-pkd-format.md` for format details — this file only
tracks what's still open.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| elvira-out-sfx | open | Write the `.out` sound extractor (format identified: raw signed 8-bit PCM, per-game record layout) | `docs/agos-pkd-format.md` §4 | 2026-11-18 audit-apply |
| elvira-tune-music | open | Write the `*tune` extractor (format identified: `simon_decr`-compressed ProTracker modules) | `docs/agos-pkd-format.md` §4 | 2026-11-18 audit-apply |
| elvira-vga1-scripts | open | Picture scripts are read and compared with the program; left: timing and movement of animated figures, full-screen pictures, fades | `docs/horrorsoft-scripts.md` §5-6 | 2026-12-28 |
| elvira-palette-slots | open | Real palette load: `vc22_setPalette`, script-selected banks, `paletteMod`; Elvira 1 loads only 13 zone colours + `extraColors` | `docs/agos-pkd-format.md` §2 correction | 2026-11-18 audit-apply |
| elvira-misc-files | open | Remaining files: `icon.dat` (GAME_ICONFILE), `start` (GAME_RESTFILE), `runit` (executable) | `docs/elvira/amiga/data-structure.md` §1 | 2026-11-18 audit-apply |
| elvira-walker-gates | open | Walker: doors cannot be opened (no keys), pictures show the state of a new game, animated figures not drawn, turn-arrow labels not checked in the game | `docs/elvira/amiga/data-structure.md` §5 | 2026-12-28 |

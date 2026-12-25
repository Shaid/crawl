# Evil's Doom — open work
| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| evilsdoom-scaffold | open | RNC1 depack is on demand in `tools/evilsdoom/amigaaga/export-walker.ts` (`unpacked()`, `ancient`); still missing: a full-tree depack step and the CrM2 `OMD/PCH.DAT` | plan.md § Phase 0 | 2026-11-21 |
| evilsdoom-pic | open | `PIC/*` headerless CMAP+BODY: codec and geometry (plain ByteRun1 sizes inconsistent) | amigaaga/data-structure.md § PIC | 2026-11-21 recon |
| evilsdoom-mon | open | Monsters are drawn; when the game marks their cells (grid bit 1, absent in most levels of the new-game state) and their animation/AI are not traced | amigaaga/data-structure.md § Monsters | 2026-12-25 game-re |
| evilsdoom-ui | open | `DMD`/`OMD` icon/font/page banks, `DUNDAT` panels, `INT/*.bin` screens | amigaaga/data-structure.md § Other families | 2026-11-21 recon |
| evilsdoom-music | open | `MUZ/P60.*` as signature-less P60A (reuse hunter's decode) | amigaaga/data-structure.md § Prior art | 2026-11-21 recon |
| evilsdoom-text | deferred:after maps | `OMD/TXT.DAT`, `CT/*` text/script records | amigaaga/data-structure.md § Other families | 2026-11-21 recon |
| evilsdoom-mirror-phase | open | Walker's step-mirror phase is (x+y+facing) parity relative to the start pose; the real phase depends on moves since module entry. In-game check: from the saved start, does one step forward show the mirrored wall art? | amigaaga/data-structure.md § First-person view — walls | 2026-11-21 |
| evilsdoom-passage-types | open | Passage types with bit 7 set (scripted actions 1-8 at `+0x49B0`); the walker skips the prompts of stairs and the damage of types 0 and 9 | amigaaga/data-structure.md § New game, doors and passages | 2026-12-25 game-re |
| evilsdoom-objects | open | Floor items, objects and item holders in the view: draw-list cmds 1/4 and 0xBCC0 (cell bits 4/6), not drawn | amigaaga/data-structure.md § First-person view: doors and decorations | 2026-12-25 game-re |

# Evil's Doom — open work

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| evilsdoom-scaffold | open | RNC1 depack is on demand in `tools/evilsdoom/amigaaga/export-walker.ts` (`unpacked()`, `ancient`); still missing: a full-tree depack step and the CrM2 `OMD/PCH.DAT` | plan.md § Phase 0 | 2026-11-21 |
| evilsdoom-eve | open | `EVE/*` per-level decoration banks (descriptor list + pixels) and `.MAIN` | amigaaga/data-structure.md § First-person view | 2026-11-21 recon |
| evilsdoom-pic | open | `PIC/*` headerless CMAP+BODY: codec and geometry (plain ByteRun1 sizes inconsistent) | amigaaga/data-structure.md § PIC | 2026-11-21 recon |
| evilsdoom-mon | open | `MON/*` monster sprite banks | amigaaga/data-structure.md § Other families | 2026-11-21 recon |
| evilsdoom-ui | open | `DMD`/`OMD` icon/font/page banks, `DUNDAT` panels, `INT/*.bin` screens | amigaaga/data-structure.md § Other families | 2026-11-21 recon |
| evilsdoom-music | open | `MUZ/P60.*` as signature-less P60A (reuse hunter's decode) | amigaaga/data-structure.md § Prior art | 2026-11-21 recon |
| evilsdoom-text | deferred:after maps | `OMD/TXT.DAT`, `CT/*` text/script records | amigaaga/data-structure.md § Other families | 2026-11-21 recon |
| evilsdoom-decor | open | Wall decorations / floor items / objects: draw-list cmds 1/2/4/7/8/9 (`+0xAB72` tests bits 1/3/4/5/6), `EVE/<dng>.<n>` + `.MAIN` banks | amigaaga/data-structure.md § First-person view — walls | 2026-11-21 |
| evilsdoom-mirror-phase | open | Walker's step-mirror phase is (x+y+facing) parity relative to the start pose; the real phase depends on moves since module entry. In-game check: from the saved start, does one step forward show the mirrored wall art? | amigaaga/data-structure.md § First-person view — walls | 2026-11-21 |
| evilsdoom-door-art | open | Draw doors: view builder `+0xBAD4` emits cmd 7 (art byte, orientation bits of the type byte), 14-B descriptors at A6+`$3C4C`, `DOR/*` banks | amigaaga/data-structure.md § First-person view — walls | 2026-12-25 game-re |
| evilsdoom-level-lists | open | Door list and passage list decoded; the per-level lists at A6+`$4512`, `$451A` (18-B records, `+0xBAB8`) and `$451E` (`+0xBB5A`) are not | amigaaga/data-structure.md § New game, doors and passages | 2026-12-25 game-re |
| evilsdoom-passage-types | open | Passage types 0, 1, 7, 8, 9, `$FF`; when `+0x4674` runs after a step | amigaaga/data-structure.md § New game, doors and passages | 2026-12-25 game-re |

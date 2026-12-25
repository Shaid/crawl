# Eye of the Beholder (EOB1) — open work

Single status surface for EOB1. See `docs/eotb/amiga/data-structure.md`
(Amiga port) and `docs/eotb/dosvga/data-structure.md` (DOS/VGA port) for
full evidence and paths-tried tables — this file is pointers only.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| eotb1-dos-ega-comptype1-variant | open | A `compType=1` `.EGA` variant (`BRICK1/2/3.EGA`, `BLUE.EGA`, `DROW.EGA`, plus `ITEMRMP.EGA`'s empty-file case — 6 files total) was found while wiring the mainline `compType=4` `.EGA`/`.ECN`/`.EMP` pipeline and is skipped by the extractor; not yet decoded | `dosvga/data-structure.md` § "EGA render mode" → "Not extracted this session (open items)" | 2026-08-29 game-re |
| eotb1-amiga-vmp-zmask | open | VMP's per-tile `zMask` flag ("seam" hint) is decoded but unmodelled by the renderer | `amiga/data-structure.md` § "VMP — Wall View Mapping Table" | 2026-08-02 game-re |
| eotb1-amiga-wallflags-untraced-bits | open | `specialType`/`flags` dispatch and 4 of 8 `flags` bits are traced from source (door/lever/niche semantics); bits `0x01`/`0x10`/`0x40`/`0x80` and the exact semantic role of the `flags^4` load-time inversion (bit `0x04`) not traced — not blocking (no rendering behaviour depends on them) | `amiga/data-structure.md` § "`specialType` / `flags` semantics" | 2026-08-29 amiga-disasm |
| eotb1-amiga-level1-wall53 | open | `LEVEL1.MAZ` has one side with raw wall value 53 that `LEVEL1.INF` maps nowhere (EOB1 has no sub-levels); walker draws no wall there. DOS (harness, load): the value keeps the executable's defaults, all 0, so it is invisible and solid (`dosvga/game-rules.md` 5); Amiga not checked | `audit-2026-11-13.md` finding 3 table | 2026-11-18 game-re |
| eotb1-level3-maz-4-30-xport | open | `LEVEL3.MAZ` cell (4,30) differs between DOS and Amiga (E/W sides 13/18 vs 3/8); same VMP either way but the door shape set differs (`_wllShapeMap` -1 for 3-7 / 13-17). Which port is canonical for the door shape? | `dosvga/data-structure.md` § MAZ (cross-port note, 2026-11) | 2026-11-18 game-re |
| eotb-build-cache-migration | deferred:out-of-scope | `data/eotb/amiga/LEVEL1.INF.dec` is a derived file in the original-data zone (nothing references it); should live under `build/cache/` | `audit-2026-11-13.md` finding 11 | 2026-11-18 game-re |
| eotb1-remake-monsters | open | Monster records load (harness) but nothing moves, attacks or is drawn | `remake-plan.md` | 2026-12-25 game-re |
| eotb1-remake-timers | open | Scheduler not traced: `due <= clock` and 55 ms a step are hypotheses; monster timers not ported | `dosvga/game-rules.md` § 3, 7 | 2026-12-25 game-re |
| eotb1-remake-revisit | open | Return to a visited level is code grade, not compared with the original | `dosvga/game-rules.md` § 7 | 2026-12-25 game-re |
| eotb1-rules-vm-unrun | open | 9 generated script cases never returned from the original; opcode `FA` monster-move direction is stack garbage | `dosvga/game-rules.md` § 4 | 2026-12-25 game-re |
| eotb1-remake-use-item | open | Using an item (1bd2:1001: weapons, food, potions, scrolls), eating, throwing: not ported | `dosvga/game-rules.md` § 6, 10 | 2026-12-25 game-re |
| eotb1-remake-party | open | Character creation, damage, experience; `char.test` answers 1 and damage is dropped; a saved game gives characters and items only | `dosvga/game-rules.md` § 8 | 2026-12-25 game-re |
| eotb1-remake-clicks | open | Force door (special 5), camp, name swap, spell book; the original's button dispatcher (live lists, overlap priority) not traced | `dosvga/game-rules.md` § 10 | 2026-12-25 game-re |
| eotb1-remake-screen | open | Compass needle, the game's fonts and message texts, pointer sprite, panel layout inside the boxes are not the original's | `dosvga/game-rules.md` § 10 | 2026-12-25 game-re |
| eotb1-remake-shape-cuts | open | Which rectangle each shape number is cut from is read off the loaders, rendered but not compared with the original | `dosvga/game-rules.md` § 9 | 2026-12-25 game-re |

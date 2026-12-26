# Treasures of the Savage Frontier — open work

Single status surface for this game (Amiga only). See
`docs/treasureofthesavagefrontier/amiga/data-structure.md` and
`docs/goldbox-glib-format.md`; this file only tracks what is open.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| tsf-wilderness-sky-render | open | How is the wilderness drawn? The overlay selector registers combat-map icon banks (24x24), not a view; disassemble overlay #1 around its `"Sky"` string (file `0x3A042`; `Sky.tlb` = 3 blocks of 998/278/2483 B) | data-structure.md §4 correction (2026-11-18) | 2026-11-18 game-re |
| tsf-wilderness-geo-encoding | open | Wilderness GEO ids 51-57 fail the wall-adjacency oracle (15/43..87/106 vs 100% on dungeon geos) — a different encoding; decode it | data-structure.md §4 correction | 2026-11-18 game-re |
| tsf-full-catalog | open | Every file is catalogued and every image decoded; still open: record field layouts (MonCha/item/spc), the colours of images without a palette block, `SLBR` libraries, `ITEMS.DAT` | data-structure.md "File catalog" | 2026-12-25 game-re |
| tsf-remake-carry-over | open | Most of Gateway's oracles still give no verdict on Treasures; each needs its globals mapped before a module can be shared | remake-plan.md "What carries over" | 2026-12-26 game-re |
| tsf-remake-recalculate | open | Port the derived character values (0x24700) before anything changes items: Gateway's routine differs, mostly THAC0 | remake-plan.md "Round 7" | 2026-12-26 game-re |
| tsf-remake-encounters | open | Encounters, fights, treasure, companions and damage are passed over; the wilderness is not drawn; no way off the start block found in play | remake-plan.md "Round 7" | 2026-12-26 game-re |
| tsf-remake-script-commands | open | Commands without a checked port: 0x0D (handler differs from Gateway's), 0x2E damage, 0x31 menu (both failed in the harness), and everything that reaches outside the machine | remake-plan.md "Round 5" | 2026-12-26 game-re |
| tsf-remake-screen | open | The game's own frame, font and party panel | remake-plan.md "Round 7" | 2026-12-26 game-re |
| tsf-doors | open | The forward step offers nothing at a locked door; find where the game bashes or picks, and the composer's overhead map and backdrop switch | remake-plan.md "Round 2" | 2026-12-26 game-re |

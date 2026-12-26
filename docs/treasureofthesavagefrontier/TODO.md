# Treasures of the Savage Frontier — open work

Single status surface for this game (Amiga only). See
`docs/treasureofthesavagefrontier/amiga/data-structure.md` and
`docs/goldbox-glib-format.md`; this file only tracks what is open.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| tsf-wilderness-sky-render | open | How is the wilderness drawn? The overlay selector registers combat-map icon banks (24x24), not a view; disassemble overlay #1 around its `"Sky"` string (file `0x3A042`; `Sky.tlb` = 3 blocks of 998/278/2483 B) | data-structure.md §4 correction (2026-11-18) | 2026-11-18 game-re |
| tsf-wilderness-geo-encoding | open | Wilderness GEO ids 51-57 fail the wall-adjacency oracle (15/43..87/106 vs 100% on dungeon geos) — a different encoding; decode it | data-structure.md §4 correction | 2026-11-18 game-re |
| tsf-full-catalog | open | Every file is catalogued and every image decoded; still open: record field layouts (MonCha/item/spc), the colours of images without a palette block, `SLBR` libraries, `ITEMS.DAT` | data-structure.md "File catalog" | 2026-12-25 game-re |
| tsf-remake-script-memory | open | Harness and port the script address space (`1..0x334`, `0x401..0x800`, `0x8000..0xB6B0`); it comes before the script commands | remake-plan.md "The script address space is different" | 2026-12-26 game-re |
| tsf-remake-carry-over | open | 41 of Gateway's 46 oracles give no verdict on Treasures yet; each needs its globals mapped before a module can be shared | remake-plan.md "What carries over" | 2026-12-26 game-re |

# Gateway to the Savage Frontier — open work

Single status surface for this game (Amiga only). See
`docs/gatewaytothesavagefrontier/amiga/data-structure.md` and
`docs/goldbox-glib-format.md`; this file only tracks what is open.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| gsf-geo-21-26-encoding | open | GEO levels 21-26 score 0% on wall adjacency (S/W planes all zero, `doorN`=1 in ~236/256 cells) — not dungeon grids; decode the (likely overland) encoding | data-structure.md §3 correction (2026-11-18) | 2026-11-18 game-re |
| gsf-ecl-8-unresolved | open | 7/30 levels have no reachable static wallset-load hit and no `NEWECL` target (level 21 resolves only slot1=18); overlaps the non-dungeon levels 21-26 | data-structure.md §4 | 2026-11-18 game-re |
| gsf-full-catalog | open | Every file is catalogued and every image decoded; still open: record field layouts (MonCha/item/spc), the colours of images without a palette block, `SLBR` libraries, `ITEMS.DAT` | data-structure.md "File catalog" | 2026-12-25 game-re |

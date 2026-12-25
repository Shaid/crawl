# The Dark Queen of Krynn — open work

Single status surface for this game (Amiga only). See
`docs/darkqueenofkrynn/amiga/data-structure.md` and
`docs/goldbox-glib-format.md`; this file only tracks what is open.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| dqok-geo-reserved-header | open | GEO bytes 2-4 are the wall sets; bytes 5-7 pick the backdrop, and the choice between them is not traced | data-structure.md "Wall art" | 2026-12-25 game-re |
| dqok-view-layout | open | Screen position of each view, the backdrop, and a walker that draws all views (only front faces are used now) | data-structure.md "Wall art" | 2026-12-25 game-re |
| dqok-full-catalog | open | Every file is catalogued and every image decoded; still open: record field layouts (MonCha/item/spc), the colours of images without a palette block, `SLBR` libraries, `ITEMS.DAT` | data-structure.md "File catalog" | 2026-12-25 game-re |

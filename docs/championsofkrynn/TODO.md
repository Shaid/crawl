# Champions of Krynn — open work

See `docs/championsofkrynn/amiga/data-structure.md` for the full format
writeup and confirmed sections.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| cok-wall-palette-verify | open | Wall tiles are coloured with `DUNGCOM.DAA` entries 0-15 (DOS-index-identical); confirm against an Amiga screenshot / longplay still | data-structure.md §4 correction (2026-11-18) | 2026-11-18 game-re |
| cok-wall-view-layout | open | Screen positions of the ten views (tables next to the view tables, file `0x14D6A`), cross-slot cells per level, and a walker drawing more than the front face | data-structure.md §8 | 2026-12-25 game-re |
| cok-ecl-memory-map | open | The script address space outside the block (variables, party, character fields) is not mapped | docs/goldbox-remake-survey.md "Script language" | 2026-12-25 game-re |

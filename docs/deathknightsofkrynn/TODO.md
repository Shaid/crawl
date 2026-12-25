# Death Knights of Krynn — open work

See `docs/deathknightsofkrynn/amiga/data-structure.md` for the format
writeup and confirmed sections.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| dkok-direct-slice-verify | open | Verify the direct-slice model (one 15-slice walldef supplies all 3 slot ranges, wall type t -> slice t-1) with a null-controlled tile-seam oracle or a screenshot; currently coverage-only | data-structure.md §5 correction | 2026-11-18 game-re |
| dkok-geoprefix | open | GEO record's leading 2-byte prefix is non-constant per level (repeated values like `0111` x7, `ccdd` x4 look like buffer garbage) — meaning not decoded | data-structure.md §2 "GEO" | 2026-11-18 game-re |

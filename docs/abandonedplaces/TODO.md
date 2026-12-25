# Abandoned Places (Amiga) — open work

Single status surface. Spec: `docs/abandonedplaces/amiga/data-structure.md` (renderer: section 7). Plan: `docs/abandonedplaces/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| ap1-forest | open | The 8 `level_forest*` levels use the separate 116 KB `forest` engine (outdoor view); locate its renderer tables | data-structure.md § 4 | 2026-11-21 game-re |
| ap1-palette-plane5 | open | Fade table vs copper constants differ at indices 5/8/15; which applies when the 5th bitplane is set | data-structure.md § 7.2 | 2026-11-21 game-re |
| ap1-gfx-families | open | Monsters, items and all wall objects are decoded; still `bpl.*`, `ABIC.*`, `sp*`, `icon*`, fonts | data-structure.md § 4, § 8.3 | 2026-12-25 game-re |
| ap1-group-field | open | Meaning of the directory's u16 group field (0–9) | data-structure.md § 2 | 2026-11-21 recon |
| ap1-world-map | open | Outer program: world map, locations, which of dungeon1..3 an entrance uses (`main` names them); walker starts are stand-ins | data-structure.md § 9.1 | 2026-12-25 game-re |
| ap1-fight-rest | open | Monster movement and attacks, missiles, the ten other attack kinds, spells | data-structure.md § 11 | 2026-12-25 game-re |
| ap1-party-start | open | Where a new party's characters come from (the arrays in `module` hold sample values; `code` not traced) | data-structure.md § 10 | 2026-12-25 game-re |


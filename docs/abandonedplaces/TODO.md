# Abandoned Places (Amiga) — open work

Single status surface. Spec: `docs/abandonedplaces/amiga/data-structure.md` (renderer: section 7). Plan: `docs/abandonedplaces/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| ap1-forest | open | The 8 `level_forest*` levels use the separate 116 KB `forest` engine (outdoor view); locate its renderer tables | data-structure.md § 4 | 2026-11-21 game-re |
| ap1-start-poses | open | New-game entry square and which dungeon file each of the 21 entry-table records of `code` uses (4 records match no exit); D1 L1 and 19 other levels still use an exit/stairs-derived square | data-structure.md § 8.4 | 2026-12-25 game-re |
| ap1-palette-plane5 | open | Fade table vs copper constants differ at indices 5/8/15; which applies when the 5th bitplane is set | data-structure.md § 7.2 | 2026-11-21 game-re |
| ap1-gfx-families | open | Monsters, items and all wall objects are decoded; still `bpl.*`, `ABIC.*`, `sp*`, `icon*`, fonts | data-structure.md § 4, § 8.3 | 2026-12-25 game-re |
| ap1-group-field | open | Meaning of the directory's u16 group field (0–9) | data-structure.md § 2 | 2026-11-21 recon |
| ap1-rules | open | Movement triggers, switches, chests, monster movement/combat, items, character record: none harnessed | plan.md "Executable survey" | 2026-12-25 game-re |
| ap1-triggers | open | Meaning of list 7 types 1-4 and list 9 types 3, 6 (the walker blocks non-teleport list 7 squares as 0x5C0C does, and only draws the rest) | data-structure.md § 8.2 | 2026-12-25 game-re |

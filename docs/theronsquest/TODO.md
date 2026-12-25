# Dungeon Master: Theron's Quest (PC Engine CD) — open work

Single status surface. Spec: `docs/theronsquest/pcecd/data-structure.md`. Plan: `docs/theronsquest/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| tq-code | open | Disassemble the HuC6280 program: sector loads, bank mapping, the dungeon reader, the graphics drawer and its decompressor | data-structure.md § 1, § 4 | 2026-12-25 game-re |
| tq-map-defs | open | Per-map ornament/door/creature lists, difficulty, start position and the undecoded per-map arrays | data-structure.md § 2.1, § 4 | 2026-12-25 game-re |
| tq-thing-fields | open | Check the thing record fields against DM1 beyond next/possessions/teleporter (byte order of bit fields) | data-structure.md § 2.1 | 2026-12-25 game-re |
| tq-graphics | open | Wall pieces, creatures, portraits, palettes and layout tables; which regions are compressed | data-structure.md § 3 | 2026-12-25 game-re |
| tq-teleporter-walls | open | 5 of 335 teleporter destinations are wall squares: intended, or a field read wrongly | data-structure.md § 2.3 | 2026-12-25 game-re |

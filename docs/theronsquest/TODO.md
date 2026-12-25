# Dungeon Master: Theron's Quest (PC Engine CD) — open work

Single status surface. Spec: `docs/theronsquest/pcecd/data-structure.md`. Plan: `docs/theronsquest/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| tq-loader | open | How the title program loads a dungeon block (the only untraced load) | data-structure.md § 1a | 2026-12-25 game-re |
| tq-thing-fields | open | Sensor, text, weapon, potion, chest and group fields; per-map ornament lists | data-structure.md § 2.1a | 2026-12-25 game-re |
| tq-pieces | open | The drawer's piece and layout tables (bank 1 blitter, banks 15-19 and 24), creature pieces, sprites | data-structure.md § 3 | 2026-12-25 game-re |
| tq-view-capture | open | Compare a captured view with a real machine or emulator picture | data-structure.md § 3 | 2026-12-25 game-re |
| tq-walk-rules | open | Stairs, door states, pits and teleporter rotation in the program's own move routine | `tools/theronsquest/pcecd/walk.ts` header | 2026-12-25 game-re |
| tq-walker-register | open | Register the walker view in `tools/walker/walker.ts` and try it in a browser | plan.md | 2026-12-25 game-re |

# Dungeon Master: Theron's Quest (PC Engine CD) — open work

Single status surface. Spec: `docs/theronsquest/pcecd/data-structure.md`. Plan: `docs/theronsquest/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| tq-loader | open | How the title program loads a dungeon block (the only untraced load) | data-structure.md § 1a | 2026-12-25 game-re |
| tq-thing-fields | open | Text, weapon, potion, chest and group fields; per-map ornament lists (sensor fields are in § 3a) | data-structure.md § 2.1a | 2026-12-25 game-re |
| tq-pieces | open | Nine captured views still differ; letters of writing straight ahead; creature, projectile and explosion drawing | data-structure.md § 3; `verify-view.ts` | 2026-12-25 game-re |
| tq-view-capture | open | Compare a captured view with a real machine or emulator picture | data-structure.md § 3 | 2026-12-25 game-re |
| tq-play | open | Three dungeon 4 floor cases differ; projectile launchers, generated creatures, objects held or lying on plates are not ported | data-structure.md § 3a; `verify-play.ts` | 2026-12-25 game-re |
| tq-creatures | open | Creature drawing (`$A32F`), group records and behaviour | plan.md | 2026-12-25 game-re |

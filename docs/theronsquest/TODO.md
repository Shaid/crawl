# Dungeon Master: Theron's Quest (PC Engine CD) — open work

Single status surface. Spec: `docs/theronsquest/pcecd/data-structure.md`. Plan: `docs/theronsquest/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| tq-loader | open | How the title program loads a dungeon block (the only untraced load) | data-structure.md § 1a | 2026-12-25 game-re |
| tq-thing-fields | open | Text, weapon, potion, chest and group fields; per-map ornament lists (sensor fields are in § 3a) | data-structure.md § 2.1a | 2026-12-25 game-re |
| tq-pieces | open | Ten captured views still differ (nine without creatures, one with); letters of writing straight ahead; projectile and explosion drawing | data-structure.md § 3, § 3b; `verify-view.ts` | 2026-12-25 game-re |
| tq-view-capture | open | Compare a captured view with a real machine or emulator picture | data-structure.md § 3 | 2026-12-25 game-re |
| tq-play | open | Six door-timing and one walk difference; projectile flight; champions; objects held or lying on plates | data-structure.md § 3a; `verify-play.ts` | 2026-12-25 game-re |
| tq-creatures | open | Creature movement, attacks and damage (timeline types 29-41); random fields of a generated group | plan.md; data-structure.md § 3b | 2026-12-25 game-re |

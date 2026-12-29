# Dungeon Master: Theron's Quest (PC Engine CD) — open work

Single status surface. Spec: `docs/theronsquest/pcecd/data-structure.md`. Plan: `docs/theronsquest/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| tq-loader | open | How the title program loads a dungeon block (the only untraced load) | data-structure.md § 1a | 2026-12-25 game-re |
| tq-thing-fields | open | Text, weapon, potion, chest and group fields beyond the object type; per-map ornament lists | data-structure.md § 2.1a, § 3a | 2026-12-25 game-re |
| tq-pieces | open | Ten captured views still differ (nine without creatures, one with); letters of writing straight ahead; projectile and explosion drawing | data-structure.md § 3, § 3b; `verify-view.ts` | 2026-12-25 game-re |
| tq-view-capture | open | Compare a captured view with a real machine or emulator picture | data-structure.md § 3 | 2026-12-25 game-re |
| tq-play | open | Six door-timing and one walk difference; projectile flight and throwing; chest contents; taking from under a creature | data-structure.md § 3a; `verify-play.ts`, `verify-items.ts` | 2026-12-25 game-re |
| tq-creatures | open | Creature movement, attacks and damage (timeline types 29-41); random fields of a generated group. The generator and the movement test are ported (`creatures.ts`, `verify-creature-rules.ts`) | plan.md; data-structure.md § 3b | 2026-12-29 game-re |
| tq-champions | open | Champion record, mirrors (sensor 127), packs; needs the mirror text decoder | plan.md "Leads for champions" | 2026-12-25 game-re |

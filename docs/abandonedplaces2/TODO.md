# Abandoned Places 2 (Amiga) — open work

Single status surface. Spec: `docs/abandonedplaces2/amiga/data-structure.md`. Plan: `docs/abandonedplaces2/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| ap2-misc-gfx | open | `.ani` (37,260), `bank*.bpl` + `.cfs`, `pic_NN`, `chrset*` fonts | data-structure.md § 2 | 2026-11-21 recon |
| ap2-ui-palettes | open | Plane map for UI-drawn images (`items` in the inventory, `icons`, `fspells`, fonts, `menu`, `dispadd`, `plheads`, `pleffect`): exported with the identity map, draw descriptors not traced. Dungeon families are solved (§5.1) | data-structure.md § 5.1 | 2026-11-21 palette pass |
| ap2-palette-ingame-check | open | User check: level 0 corridor = grey stone, darker with depth, no lime; level 2 (set 03) wooden beams on dark rubble; a skeleton = one tan/olive bone ramp. If lime shows in game, §5.1's plane-swap reading is wrong | data-structure.md § 5.1 | 2026-11-21 palette pass |
| ap2-dng-cells | open | Left: cell bits 0.2-7, 2.1-7 (2.2 read at +0x7352), 3.0, 3.2, 3.4-7, 4.0-1; unread record fields of monsters (30 B), mechanisms (36 B), chest words +6/+8 | data-structure.md § 6.2 | 2026-12-25 game-re |
| ap2-gate-anim | open | Gate opening animation (+0xC530 counter, +0x6C16/+0x7FC2 draw); lever/switch actions | data-structure.md § 6.3 | 2026-12-25 game-re |
| ap2-rules | open | Combat, items, character record, time: routines located only, none harnessed | plan.md § Executable survey | 2026-12-25 game-re |

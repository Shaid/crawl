# Abandoned Places 2 (Amiga) — open work

Single status surface. Spec: `docs/abandonedplaces2/amiga/data-structure.md`. Plan: `docs/abandonedplaces2/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| ap2-misc-gfx | open | `.ani` (37,260), `bank*.bpl` + `.cfs`, `pic_NN`, `chrset*` fonts | data-structure.md § 2 | 2026-11-21 recon |
| ap2-ui-palettes | open | Chest screen, generator screen, spell book and weapon lists, attack drawing, gate animation, message ticker, pointer (play screen, sheet and carried places are solved) | data-structure.md § 6.9 | 2026-12-25 game-re |
| ap2-palette-ingame-check | open | User check: level 0 corridor = grey stone, darker with depth, no lime; level 2 (set 03) wooden beams on dark rubble; a skeleton = one tan/olive bone ramp. If lime shows in game, §5.1's plane-swap reading is wrong | data-structure.md § 5.1 | 2026-11-21 palette pass |
| ap2-dng-cells | open | Left: cell bits 0.2-7, 2.1-7 (2.2 read at +0x7352), 3.0, 3.2, 4.0-1; monster record words 8, 0xA, 0xC, 0xE, chest words +6/+8 (3.4-7 = push squares, mechanism fields: solved) | data-structure.md § 6.2 | 2026-12-25 game-re |
| ap2-gate-anim | open | Drawing of the moving gate (+0x6C16 / +0x7FC2, frame table +0x1557A); the logic is ported | data-structure.md § 6.3b | 2026-12-25 game-re |
| ap2-rules | open | Thrown and shot weapons, missile flight, spells, item use (party death and level gain are read, § 6.9) | data-structure.md § 6.8 | 2026-12-25 game-re |
| ap2-mech-cells | open | Meaning of missile kinds, the teleporter flag of operation 86, chest contents | data-structure.md § 6.3b | 2026-12-25 game-re |
| ap2-icons-atlas | open | `export-tilesets.ts` writes `sprites/icons` with the wrong record size; use 210 four-plane icons | data-structure.md § 6.9 | 2026-12-25 game-re |

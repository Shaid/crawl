# Eye of the Beholder II (EOB2) — open work

Single status surface for EOB2. See `docs/eotb2/dosvga/data-structure.md`
(DOS/VGA port, verified) and `docs/eotb2/eotb2-formats-research.md`
(internet research — superseded wherever the two differ) for full
evidence. This file is pointers only.

See `docs/eotb2/amiga/data-structure.md` for the Amiga port (solved
2026-09-02 — container/VCN/CPS/VMP/MAZ/PAL/INF/DEC/DCR/ITEM.DAT/
ITEMTYPE.DAT/TEXT.CPS all confirmed, 16/16 levels walkable in the browser
walker as `eotb2amiga`).

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| eotb2-amiga-finale-pal | open | `FINALE.PAL` (384B = 6x64B palettes) not wired up — format obvious from the single-palette `.PAL` reader, just not decoded | `amiga/data-structure.md` § "Not extracted this session" | 2026-09-02 game-re |
| eotb2-amiga-levelstmp | open | `LEVELS.TMP` (36,210B, same size as DOS's own but not byte-identical) — likely a savegame/scratch buffer, format not decoded | `amiga/data-structure.md` § "Not extracted this session" | 2026-09-02 game-re |
| eotb2-amiga-exe-disasm | deferred:not-needed | `EOBII` executable never disassembled — every finding this session came from corpus byte inspection + ScummVM source, not runtime tracing; only matters if a future item needs a runtime oracle | `amiga/data-structure.md` § "Not extracted this session" | 2026-09-02 game-re |
| eotb2-dos-monster-cps-palette-remaining | open | 7 of 36 monster-shaped CPS files (`MMOUTH1`/`2`, `STONEGIA`, `TANGLOR`, `AIRSEAL`, `BADMOOD`, `CRIMRING`) aren't referenced by any `LEVELn.INF` monster-shape slot on any sub-level — still use the `PALETTE0.PAL` fallback, not confirmed correct | `dosvga/data-structure.md` § "Palette resolution (per-CPS)" → Correction block | 2026-09-02 game-re |
| eotb2-sublevel-wall-layers | open | EOB2 sub-levels are **cumulative wall-mapping layers** (`loadLevel(level, sub)` runs `resetWallData` then `initLevelData(0..sub)`, `scene_eob.cpp:35-53`; `sub` comes from the level-change opcode, `script_eob.cpp:1288-1319`). Levels 1,3,7,8,11,16 have a second block (5-24 wall-mapping records + extra decoration loads: `brown3` on L3, `crimson2` on L16); on L3 six wall indices are remapped in sub 1. `tools/eotb2/decode-inf.ts` + exporter model sub 0 only; export the sub 0 and sub 0+1 wall maps and let the walker pick | `audit-2026-11-13.md` finding 3; `dosvga/data-structure.md` § "INF" → "Sub-level chaining" | 2026-11-18 game-re |
| eotb2-level5-maz-shared-mapping | open | `level5.maz` is shared by LEVEL5 and LEVEL6 (`LEVEL6.INF` -> level5.maz) and 14 raw wall values (~100 sides) have no mapping in LEVEL5.INF; only LEVEL6.INF maps them. Walker for level 5 shows them as no-wall; check what the engine shows (level 5 is never loaded with LEVEL6's mapping) | `audit-2026-11-13.md` finding 3 table | 2026-11-18 game-re |
| eotb2-remake-vm | open | Scene 0xE6 kind 0xFE, 0xE2 kinds 1, 2, 4, 5, and weapon damage (flag 0x100) stop the script; pictures are stepped over; whom to drop from a full party; 18 retail squares never return in the harness | `dosvga/game-rules.md` §§ 6, 30, 31 | 2026-12-26 game-re |
| eotb2-remake-engine | open | No playthrough by player commands from start to end: ways 4, 5, 1, 2, 3, 6, 15, 16 and 16's second half are passed in stages in one world state, with hand-placed presses and debug aids; levels 7 and 9 to 14 not played through; no `follow` route; burst particles, the rising animation, a picture's dissolve and the long sequences of 0xE6 not ported; the answer buttons' height under the text not traced | `remake-plan.md` Rounds 18-29 | 2026-12-26 game-re |
| eotb2-remake-ending | open | The ending plays but is not compared with the running game (screen driver's wipe and fades); it does not wait for the music's marks (the driver port wrote none in 200 s); the rising animation before the second stage (0x68A3E) is not ported; reached only from a prepared state, not by play | `dosvga/game-rules.md` § 33 | 2026-12-26 game-re |
| eotb2-remake-sound | open | Nobody has listened; a clip stands for a driver program (levels as gain); the main loop's background sound (0x1CA4C) is not asked for | `dosvga/game-rules.md` § 32 | 2026-12-26 game-re |
| eotb2-remake-camp | open | Camp main loop (buttons, keys, order) not harnessed; drop character, quit, the grey shape over members who cannot act, timed messages, the story event after a long rest | `dosvga/game-rules.md` §§ 21-24 | 2026-12-26 game-re |
| eotb2-remake-touches | open | The pictures of a bursting monster or spell (0x22D19 and its particle animation 0x20E2:2117) | `dosvga/game-rules.md` § 28 | 2026-12-26 game-re |
| eotb2-remake-shrink-call | open | The call at 0x6576 made around shrinking a far shape (distance, then 0) is not traced; far monsters may be drawn without fading | `dosvga/game-rules.md` § 17.2 | 2026-12-26 game-re |
| eotb2-remake-party | open | Hand use 11; hit marks in the panel; the food button's wiring is code grade | `dosvga/game-rules.md` § 29 | 2026-12-26 game-re |
| eotb2-remake-spells | open | The two seeing spells, resurrection; disintegrate against a wall of force (pointer DS:DF10, writer not found) | `dosvga/game-rules.md` § 29 | 2026-12-26 game-re |
| eotb2-remake-resume | open | A saved game is not resumed: the stored levels (36,210 bytes, `LEVELS.TMP`) are not decoded; the remake takes only the party | `dosvga/data-structure.md` "Saved game" | 2026-12-26 game-re |

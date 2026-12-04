# Might & Magic I remake: engine plan and round 1 (2026-12-04)

MM1 (DOS/EGA) gets its own engine plugin, `tools/mm1/remake/`, the fourth implementation of the shell contract (`tools/remake/engine.ts`,
`docs/remake-architecture.md`). It shares **no rule code** with the MM2 engine: the two games' verified rules are different algorithms and their
strict-footprint vectors cannot cross (`docs/mm1/mm2-engine-port-study.md`). It will later share the presentation layer `tools/mm-classic/`
through an adapter (`docs/mm-classic-ui-design.md`); not in round 1.

Every rule is a harness-verified port in `tools/mm1/*.ts` (`dosega/game-rules.md`); the engine is glue. Retail data is read at run time from the
user's files (`data/mm1/dosega/`, gitignored) and never committed; the retail-data tests skip cleanly without it.

## Round 1 (done, 2026-12-04)

| Item | Result | Where |
|---|---|---|
| `mm1-combat-loop` harness | The battle set-up and the round driver run **whole** in the Unicorn oracle with every earlier piece executing for real; 400 + 1000 vectors (40 + 120 committed); ported as `CombatLoop` / `combatInit`, calling the earlier ports; strict footprint, full UI log, 10 null controls. Found that `clragone` (new round) and `clropt` are game state, not screen calls; corrected the S option rule of `poption`. | `tools/mm1/round.ts`, `rules_oracle/units_loop.py`, game-rules 7 |
| `mm1-party-memory` | Party records in play live at DS:0x45FC + 0x80 i (copies made at the inn exit, written back by `retfmaze`), because the maze buffer is read over roster slots 0-4; what a screen change resets; facing masks and the five town starts from the code (Algary is (14,13), not (14,8)). | `dosega/data-structure.md` "Party and roster memory in play" |
| `image.ts` | `Mm1Mem` (flat LE memory, DS + CS keyed exactly as `StrictMem`), roster load, party formation, `loadScreen` (maze record, overlay code / data / bss, the overlay's start-up writes), town starts, facing masks, diff-against-base save runs. | `tools/mm1/remake/image.ts` |
| `Mm1Engine` | Turn based. Modes `explore`, `greeting`, `battle`, `over`. Walk with `Step` + `cellLoad`, edge exits through `screenKey`, the wandering-encounter flag -> `encGen` -> `Surprise` -> `combatInit` + `CombatLoop` fed the game's own keys -> `victory` / run / wipe; rest (`Rest`); save / restore (JSON of the memory as runs against the pristine image, plus the replay records). Registered in `tools/remake/engines.ts`; text HUD only. | `tools/mm1/remake/engine.ts`, `shell-entry.ts`, `node-files.ts` |
| `mm1-x86-runtime` | Not needed this round (no overlay handler is executed yet); deferred to round 2 with the event cells. | TODO |

### How prompts work

The greeting and the battle are **replayed, not resumed**: the engine keeps the memory as it was where the prompt began (as diff runs) and the
keys given so far; each new key re-runs the verified routine from that snapshot with the longer script. All state, the RNG included, is in
memory, so a replay is exact (tested: feeding a battle key by key equals one `CombatLoop` run with the whole script). The battle reports where
it waits (`site`: command, fight / shoot target, exchange, delay digit, cast, use).

### Commands

`move forward|back`, `turn left|right`, `rest`, `key` (one key as the game reads it: the greeting menu, every battle command and target, digits,
ESC; while exploring R rests), `encounter` (debug: meet monsters here). Shell keys: arrows walk, letters / digits / Esc / Enter / Space are
`key`, F1 = `encounter`.

### Coverage (also `Mm1Engine.coverage()`)

| Area | Grade |
|---|---|
| Movement, walls, doors, edge exits, wandering-encounter roll (`Step`) | harness |
| Cell loader, dark rule, screen keys | harness |
| Edge loaders, `loadmaze` file loads, party formation, town starts | code |
| Encounter group, greeting / surprise / bribe / retreat | harness |
| Battle set-up and round driver (A F S B R D E C, monster turns) | harness |
| `useitem` inside the loop | code (the routine alone is harness) |
| Battle won: XP, treasure roll | harness |
| After the battle: chest screen, `resorlp2`, `runcomb` | code (chest not wired) |
| Rest | harness |
| Special cells: dispatcher decision | harness; handlers not run yet |
| Towns, shops, temple, training, chests, spells outside combat | stub |

## Round 2 (next)

1. `mm1-x86-runtime`: an image-fetch mode for `x86.ts` (instruction length from the decoder, the same opcode subset; unsupported opcodes throw and
   the engine reports `unmodelled`); test by running the recorded `ovcell` / town vectors through the image fetch, results identical. Runtime
   paths outside the vectors are graded `code`; `StrictMem` guarantees do not hold at run time (same trade as MM2).
2. `mm1-remake-events`: run the special-cell handlers and miss paths from the user's `.OVR` bytes (`ovr.ts` `runOverlay` on the engine image);
   stubs answered by the engine: text -> events, `wait_` -> prompt keys, `loadnext` -> screen change, `encountr` -> encounter, shop / food /
   temple / tavern / training -> a `town` mode replayed through `runTown`. The DEMON typed-word gate stays a refusing stub.
3. `mm1-remake-chest`: the chest flow after a won battle (0x3740, `runTown`), and where the game enters it.
4. `mm1-remake-view`: the walker's `MM1View` driven from `view().pose` (`createWalkerSurface`), later the `tools/mm-classic` adapter.
5. Shared helpers (study 4.3: `turn.ts` mode guard, `image-diff.ts`, `parity.ts`) once the MM2 work has landed; MM1 is their fourth user.

## Open items (`docs/mm1/TODO.md`)

`mm1-x86-runtime`, `mm1-remake-events`, `mm1-remake-chest`, `mm1-remake-view`, `mm1-loop-display-scratch` (the display routines' own scratch writes
are not modelled), `mm1-start-nontown`, `mm1-rules-world`.

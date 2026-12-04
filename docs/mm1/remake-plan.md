# Might & Magic I remake: engine plan, rounds 1-2 (2026-12-04)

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

## Round 2 (done, 2026-12-04)

| Item | Result | Where |
|---|---|---|
| `mm1-x86-runtime` | Chosen by evidence over hand ports: the event table is a behaviour census of 628 handlers (175 of 206 teleport destinations register-computed, 5.4 % of handler code never reached by the fuzz), while the interpreter needed **no new opcode**: every dispatched cell x facing of the 54 table overlays (2204 runs) completes with 0 unmodelled. `X86` gained an image-fetch mode (decoder lengths; recorded mode now checks them too) and `X86Unsupported`. Verified: all recorded code vectors (`ovdisp`, `ovcell`, 17 town / chest / inventory / terminal units) replay identically from the image and every recorded instruction equals the image; new units `rtcell` / `rtinn` record whole runs with the engine's own stub set under Unicorn (400 + 400; 60 + 30 committed; null controls). | `x86.ts`, `ovr.ts` `imageFetch`, `remake/runtime.ts`, `rules_oracle/units_runtime.py`, `__tests__/runtime.test.ts`, game-rules 8.1-8.2 |
| `mm1-remake-events` | `arrive` = the game's `draw`: the verified cell loader, then `stclr` 0x11D3 (or the dark branch) run from the image: special cell -> dispatcher -> handler (texts, key waits, teleports, encounters, traps, flags), else the wandering-encounter flag, else the main loop. Mode `event` replays the run from a snapshot with the keys so far (like round 1's prompts); terminals hand back to the engine: `draw` (arrive again), `loadnext` (screen change), `encounter` (round 1's verified group + greeting), `inwait` (movement / rest / search / bash keys a handler read), `alldead`, the inn exit. DEMON's typed-word gate is not run (refused). | `remake/engine.ts`, game-rules 8.2, 8.5 |
| Towns | Shops, food, temple, tavern, training and statues are just what the town handlers jump to, so they run inside the same event (their flows are harness-replayed alone, game-rules 5.3 / 6.3). The inn: the inn cells' `loadgo` + `retfmaze` write the party back to ROSTER.DTA (kept as engine state, saved) and run the inn `town` 0x6036 and the main menu; the inn exit forms the party copies at DS:0x45FC and stops at 0x64A0 for the engine's screen load. `newGame({ inn: true })` starts at the inn as the game does. | game-rules 8.3 |
| `mm1-remake-chest` | The game has no chest screen after a battle: `victory` leaves the treasure, `resorlp2` jumps to `draw`, and **Search** (`S`, harness `Door`) enters the chest flow 0x3740, run from the image; **Bash** (`B`) can spring the door trap 0x3749. | game-rules 8.4 |

### Commands (round 2 additions)

While exploring: `S` search (a chest), `B` bash. In an event every key goes to the game's key wait (arrows as the game's codes 0xC8 / 0xD0 / 0xCB /
0xCD). The shell cannot send Ctrl+letters: at the inn's roster wait (return address 0x6276) the digits 1..9 stand for Ctrl+A..Ctrl+I. Debug: `inn`
(F2: the inn cells' own sequence), `goto` (stand on a square of the current screen and arrive). `view()` carries `kind` and the last printed lines.

### Coverage after round 2 (also `Mm1Engine.coverage()`)

| Area | Grade |
|---|---|
| Movement, walls, doors, edge exits, wandering-encounter roll; cell loader; screen keys | harness |
| Edge loaders, `loadmaze` file loads, town starts | code |
| Encounter group, greeting; battle set-up and round driver; battle won | harness |
| Special cells: `stclr` + dispatcher + handlers + miss paths from the image | harness (runtime vectors, census) |
| Shops, food, temple, tavern, training, statues from their cells | harness alone; composition code |
| Inn, main menu, `retfmaze`, inn exit | harness (`rtinn`); file layer code |
| Search -> chest flow; bash -> trap | harness pieces; wiring code |
| Text output (`puts` cursor rule), UI leaves | code |
| `mykbhit` policy | hyp |
| DEMON gate, character creation, view-all, unlock (U), spells outside combat (`qcast` from explore), quick reference / order / protect screens | stub |

## Round 3 (next)

1. `mm1-remake-view`: the walker's `MM1View` driven from `view().pose` (`createWalkerSurface`), later the `tools/mm-classic` adapter; show `lines`.
2. `mm1-remake-explore-keys`: run the rest of `inwait`'s explore commands from the image (`U` unlock through the `Door` port with a member prompt,
   `Q` quick reference, `O` order, `P` protect, `V` volume, digits = view character -> `viewmo` with equip / remove / trade / discard / cast / use, all
   harnessed alone) and `qcast` outside combat.
3. `mm1-remake-create`: character creation from the main menu (`create` 0x530C; the rolls and commit are harness-verified in `rules.ts`).
4. Shared helpers (study 4.3: `turn.ts` mode guard, `image-diff.ts`, `parity.ts`) once the MM2 work has landed; MM1 is their fourth user.

## Open items (`docs/mm1/TODO.md`)

`mm1-remake-view`, `mm1-remake-explore-keys`, `mm1-remake-create`, `mm1-runtime-puts` (the `puts` cursor rule and `outline` are code-read; harness
them with video memory mapped), `mm1-loop-display-scratch` (the display routines' own scratch writes are not modelled), `mm1-start-nontown`,
`mm1-rules-world`. Closed in round 2: `mm1-x86-runtime`, `mm1-remake-events`, `mm1-remake-chest`.

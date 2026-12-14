# Might & Magic I remake: engine plan, rounds 1-5 (2026-12-04)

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

## Round 3 (done, 2026-12-04)

The engine now draws the game's own screen with the game's own code, and the shell shows it. Details and evidence: `dosega/game-rules.md` section 9.

| Item | Result | Where |
|---|---|---|
| `mm1-runtime-puts` | `puts` and every screen routine the engine runs for real are harness-verified with video memory mapped: Unicorn unit `rtscreen` (800 vectors, 100 committed; every routine at least twice, a dozen whole `draw`s) records the DS footprint, ports, ints and hashes of the four EGA planes and the back buffer; `x86.ts` + the EGA model replay them strictly; 2 null controls (no map mask; adapter read as CGA). The EGA plane store behind the map mask is the documented hardware behaviour (code). Found: both fonts hold 65 glyphs (codes 0x20..0x60); the start-up sets the RNG retry count DS:0x3BD3 = 4 (the bare image's 0 made a retry shift 65,536 times). | `remake/video.ts`, `rules_oracle/units_screen.py`, `__tests__/screen.test.ts` |
| Interpreter | Segment registers and overrides, string ops with `rep`, `out` / `int` hooks, `les` / `lds`, `xchg`, `cbw` / `cwd`, `pushf` / `popf`, `sar`, `ret n`; per-instruction closures replaced by methods (about 9x faster: a step with its `draw` about 25 ms in Node). Every earlier vector still replays. | `x86.ts` |
| `mm1-remake-view` | The engine's arrival is the game's `draw` from the image (view from WALLPIX.DTA via `getshape` / `plot`, `setgraph`); a screen change runs `loadtype`; a new game and the inn exit run `resfrinn` (command list, party lines). `readpix_` (WALLPIX / MONPIX file layer) is the engine's (code). The shell picture is the engine's video memory (`tools/mm-classic/mm1/`: adapter, presenter, `viewFactory`); the text HUD is behind `?hud=1`. The greeting and the battle are still the verified ports, which draw nothing: the presenter shows a panel in the view window (hyp). | `remake/engine.ts`, `runtime.ts`, `image.ts`, `tools/mm-classic/mm1/` |
| `mm1-remake-explore-keys` | Every explore key other than the arrows and R / S / B goes to the game's `inwait` 0x4CDC from the image: Q quick reference, O order, P protect, V volume, U unlock, C cast (`qcast` from explore), digits = the character sheet (`notparty` / `btmview`, harness) with its equip / remove / trade / discard / cast / use commands. The command list the game draws is clickable (a row's key is read from the running image). | `engine.ts` `explore`, `mm-classic/mm1/adapter.ts` |
| `mm1-remake-create` | The main menu's create 0x530C and view-all 0x5CC6 run from the image (no longer terminals); the rolls and the commit are the harness-verified routines, now run in place. | `runtime.ts` `TERMINALS_V` |
| Census | All 3089 special cells of the 54 table overlays through the engine with video (one facing each, then Y, Esc): 0 unmodelled. CAVE2's slide chains 25 arrivals (the bound is now 128); spinning floors and an avalanche redraw until a key is down: an arrival chained inside one command answers `mykbhit` with a key at once (hyp, as the round-2 policy). | `remake/screen.test.ts`, `events.test.ts` |

### Commands and keys (round 3)

The shell sends the game's keys through the adapter's action list (`Mm1Classic`): arrows walk and turn (inside an event they are the game's arrow codes),
letters / digits / Esc / Enter / Space / Backspace are the game's keys, a click on a command row sends that row's command, F1 / F2 are the debug encounter
and inn. `window.__mm1Shell` exposes the state and the presenter for audits. Screenshots of the screen: `build/mm1-r3/` (gitignored).

### Coverage after round 3 (also `Mm1Engine.coverage()`)

| Area | Grade |
|---|---|
| Movement, walls, doors, edge exits; cell loader; screen keys; encounter, greeting, battle, battle won, rest | harness |
| Special cells, shops, temple, tavern, training, statues, inn and main menu from the image | harness (runtime vectors; composition code) |
| The screen: `puts` and printers, clears, frame, party lines, command list, character sheet, `setgraph`, `draw` with its view | harness (`rtscreen`); EGA plane store code |
| Pictures (`getshape`, `monstpix`, `uncomp`), `readpix_` file layer, start-up state, EGA configuration | code |
| Explore keys through `inwait`; creation and view-all from the main menu | code (the screens and rolls are harness alone) |
| Greeting / battle screens | hyp (remake panel) |
| `mykbhit` policy | hyp |
| DEMON gate | stub |

## Round 4 (done, 2026-12-04)

The encounter and the battle are drawn by the game: they run from the image like every other screen. The engine's composition is harness too. Details and
evidence: `dosega/game-rules.md` section 10.

| Item | Result | Where |
|---|---|---|
| `mm1-remake-battle-screen` | Chosen by evidence: the interpreter replays every recorded `combatloop` (1000) / `combatinit` (400) / `encgen` (1200) / `victory` (600) / `surprise` (2500) vector strictly from the image with the oracle's stub set, so the image run equals the verified ports wherever the vectors reach; the engine now runs `encounter` 0x2F87 -> greeting (monster picture through `readpix_` -> `uncomp` -> `monstpix`) -> `combat` -> the round driver -> `victory` / `runcomb` -> `resorlp2` -> `draw` from the image with video, so the game's display routines draw the encounter and the battle. The remake panel is gone (it stays only for the end of the game). Where the battle waits comes from the `wait_` return address (`battle.ts`). The in-battle view / protect / quick-reference screens, which the port refused, run too. | `remake/runtime.ts` (`PHASES`, `MARKS`), `remake/battle.ts`, `__tests__/battle-image.test.ts`, game-rules 10.1, 10.4 |
| `mm1-loop-display-scratch` | Closed by census: 250 battles with the display routines running for real reach the same stop and the same memory as `CombatLoop` outside the display routines' own scratch (listed); nothing reads that scratch first. | `__tests__/battle-image.test.ts`, game-rules 10.2, data-structure "Party and roster memory in play" |
| `mm1-remake-rtview` | New Unicorn units with video and **the engine's own stub set**: `rtbattle` (the encounter whole, or the round driver mid-battle, with key scripts) and `rtview` (`draw` on random squares with special cells and wandering encounters forced, `inwait` with explore keys): 160 + 200 runs, 16 + 40 committed, strict DS footprint, call log, ports (hash), planes, back buffer; synthetic picture bytes through `uncomp`; 3 null controls. | `rules_oracle/units_battle.py`, `__tests__/rtbattle.test.ts`, game-rules 10.3 |
| Continuing at key waits | An event run (greeting and battle included) stops at a key wait with its CPU state (`x86.ts` `cpuSave` / `resume`); the next key continues it there instead of replaying from the start, so a long battle costs the same per key (24 battles, 4784 random keys: about about 25 ms a key). Key by key equals one run with the whole script (tests). | `x86.ts`, `remake/runtime.ts`, `remake/engine.ts` |
| Victory pause | The battle won's timed pause 0xA1D5 is held until a key (not given to the game), so the experience message can be read (hyp). | `RT.PAUSE` |
| DEMON | The table-less handler (a typed-word gate) runs from the image like every handler; nothing about the word is recorded; its test types only digits and spaces. | `engine.ts` `arrive`, `battle.test.ts` |
| Spells outside combat | Already in round 3: `C` while exploring runs `qcast` from the image through `inwait` (now harness through `rtview`). | |

### Coverage after round 4 (also `Mm1Engine.coverage()`)

| Area | Grade |
|---|---|
| Movement, walls, doors, edge exits; cell loader; screen keys; rest | harness |
| Encounter, greeting, battle (set-up, round driver, every command, monster turns), battle won / ran, drawn by the game | harness (image replay of the unit vectors; `rtbattle`; display-scratch census) |
| Special cells, shops, temple, tavern, training, statues, inn and main menu from the image | harness (runtime vectors; composition code) |
| The screen: printers, clears, frame, party lines, command list, character sheet, `setgraph`, `draw` with its view, monster picture | harness (`rtscreen`, `rtbattle` with synthetic pictures); EGA plane store code |
| The composition after a command: `draw` (with handlers and wandering encounters), explore keys through `inwait` | harness (`rtview`) |
| Continuing a run at its key wait | code (tested equal to one run with the whole script) |
| `readpix_` file layer, start-up state, EGA configuration, edge loaders, `loadmaze` | code |
| `mykbhit` policy, the victory pause, the other timed delays passing at once | hyp |
| DEMON gate | code (run, not recorded) |

Screenshots of the encounter, the battle, the in-battle screens and the victory pause: `build/mm1-r4/` (gitignored).

## Round 5 (done, 2026-12-04)

The party's death, the game's timed delays and the start squares, then an end-to-end play audit in the browser shell (`remake-audit-2026-12.md`). Details
and evidence: `dosega/game-rules.md` section 11.

| Item | Result | Where |
|---|---|---|
| `mm1-remake-alldead` | `alldead` 0x6555 is no longer an engine terminal: the death screen runs from the image (its texts, `loadgo`, the Enter wait through `mykbhit` / `mygetch` CODE+0x349, now a stub that reads the key script), then `gostart` 0x5202 -> the main menu -> a town's inn. Modes `event` with kinds `dead` / `menu` (phases from the watch addresses); the battle still reports `dead`, then `alldead`. The remake panel is gone. Harness: new Unicorn unit `rtdead` (60 runs, 20 committed; `alldead` from a field state or the round driver mid-battle with the party at 1 HP) with a null control (the script without its Enter never leaves the screen). | `remake/runtime.ts`, `remake/engine.ts`, `rules_oracle/units_battle.py`, `__tests__/rtbattle.test.ts`, `remake/round5.test.ts` |
| `mm1-remake-delays` | The run records a frame (the four planes and the unit count) at every timed delay: `machdelay` (AX units), `delay` (BX x the word at DS:0xDA4), `dl1` (BL x DS:0x2A8A), `delayt` (3 x DS:0x2A8A); equal neighbours merge. The shell's presenter plays them on real time (`Mm1Presenter.advance`, 2 ms a unit, `?delays=` to change, `0` off), then the final picture; a key or click skips. The battle won's pause 0xA1D5 is no longer held until a key: it is one more frame (0x700 units). Chained arrivals show each square for 60 units. What is shown and the counts are the run's own (code); the milliseconds per unit are a choice (hyp). | `remake/runtime.ts` (`RtFrame`, `grabPlanes`), `tools/mm-classic/mm1/presenter.ts`, `view.ts` |
| `mm1-start-nontown` | `tools/mm1/starts.ts` derives one start square per screen from the harness event table (`ovr-events.json.gz`): the arrivals the game's teleports / stairs / exits make, ranked by the number of distinct sources; wild handlers (more than two destination screens, squares off the grid) are left out. 46 screens have one; 9 screens are reached only across an edge and keep the map's entry. Used by `newGame({ screen })` and the walker. Test: derivation equal to the committed table, Sorpigal from five sources, a null control. | `starts.ts`, `__tests__/starts.test.ts`, `tools/walker/games-mm.ts` |
| A new game | starts at the game's main menu (`newGame({ menu: true })`, `gostart` from the image); `?mm1start=town` keeps the old Sorpigal start. | `shell-entry.ts` |
| Audit fix: tavern | `clear7` 0x246B and `backview` 0x74B6 run for real (stub set 5, `DRAWN5`); the tavern menu was printed over the party lines. Harness: `rtview5` (80 runs, 24 committed, tavern runs included). Older vectors replay with set 4. | `remake/runtime.ts`, `units_battle.py` |
| Audit fix: leaving a town | The exit / edge loader `loadnext` 0x509D jumps to `resfrinn` (frame, command list, party lines); the engine now runs the loading message 0x50AF and `resfrinn` from the image around its own screen load (`loadNext`). Before, rows 130-199 and the command column kept old bytes. | `remake/engine.ts` |

### Coverage after round 5 (also `Mm1Engine.coverage()`)

| Area | Grade |
|---|---|
| Movement, walls, doors, edge exits; cell loader; screen keys; rest | harness |
| Encounter, greeting, battle, battle won / ran, drawn by the game | harness |
| The party's death screen, the main menu after it, the inn | harness (`rtdead`) |
| Special cells, shops, temple, tavern, training, statues, inn and main menu from the image | harness (runtime vectors, `rtview5`; composition code) |
| The screen and the composition after a command | harness (`rtscreen`, `rtview`, `rtview5`) |
| Timed delays as frames | code (frames and counts); hyp (the unit, ~1.8 ms on the reference PC/XT, game-rules 12.1; the 60-unit hold) |
| A key during a delay: ends that delay, dropped; kept through an engine hold | code (game-rules 12.2) |
| Start squares on non-town screens | code (picked from the harness event table) |
| Continuing a run at its key wait; `readpix_` file layer, start-up state, EGA configuration, edge loaders, `loadmaze` | code |
| `mykbhit` policy | hyp |
| DEMON gate | code (run, not recorded) |

## Pass 6 (done, 2026-12-05; game-rules 13)

Done in the polish round (2026-12-05, game-rules 12): `mm1-remake-delay-clock` (the unit from `mach_set_` / `machdelay` run on the interpreter and a
reference PC/XT: ~1.8 ms, hyp for the DOS share) and `mm1-remake-typeahead` (the game consumes the key and flushes the rest: a key ends only the delay it
falls in; a key during an engine hold goes to the next poll).

Pass 6 moved what the engine still did in its own code to the image:

- Explore keys start at the main loop's key wait 0x4CD9 (`wait_` -> `inwait` from the image): steps, refused steps (`pblanks` -> `stclr`), edge
  loaders, rest with the player's Y / N, search / bash / unlock; the ports remain as references (`world-image.test.ts`: every step / rest / okrest /
  door / pool vector replays from the image).
- `loadmaze` 0xD35 from the image with only `readmaze_` / `ovloader_` stubbed; the overlay's start-up code runs too. `loadScreen` is left for `newGame`.
- Stub set 6: `wait_` 0x4582 from the image (poll counters, RNG reseed 0x45B9, upper-casing); `Mm1Cmd` keys carry `polls` (the shell's real time, or a
  seeded stand-in). Events of older saves keep set 5; saves stay loadable.
- Harness: `rtexplore` (60 / 24 committed) and `rtname` (60 / 20) whole runs with video and stub set 6.
- Creation's name line checked (Backspace clears the name, empty Enter ignored, 0x20..0x7A, 15 characters); the adapter gained punctuation.
- The slide hold from the draw's bus cost (123 units, hyp bounded); the victory pause and every delay frame carry the run's poll count.
- The ageing hang 0x7100 is game over; the HUD log restarts on a screen change.

## Round 7: sound (done, 2026-12-05)

- The game's PC-speaker player from the image (`dosound` 0x1AD6, `noises` 0x1AB3, `Sound_` 0x187A, `Noteoff_` 0x197B, the INT 8 handler 0x18ED): the
  interpreter delivers the timer interrupt from a clock in CPU clocks of the reference PC/XT (`x86.ts` `X86Timer`, `remake/sound.ts`); harness `sound`
  (synthetic tables, strict) and `sndretail` (the game's tables, hashes) replay tick for tick (game-rules 14).
- Each command's speaker writes (from its key on) and the tail of a sound still playing go to `Mm1State.sound`; the shell plays them on a PC-speaker model
  (`remake/speaker.ts`) on `ShellAudio.stream` in both presentations. The waits on the flag are frames ('sound', 'soundwait'); the victory tune plays during
  the pause (correction to 13.6). Timer state saved (`Mm1State.snd`); older saves' runs keep the sound leaves.

## Pass 7: gated handler code and door traps (done, 2026-12-05; game-rules 15)

- The 29 handlers pass 5 left with unreached code: gates listed (game-rules 15.1), opened by synthetic states and steered RNG states, and recorded
  whole from the image as the engine runs them (`rtgate`, stub set 6, video, a checkpoint per key wait, retail bytes refilled from the user's files).
  Typed words and CAVE8's combination: wrong path only.
- Door traps (the only traps outside the chest): bash / pick lock failing into `trap` 0x3749 and the trap effect 0x3D65, harness `rttrap`.
- Engine: no difference from the vectors (the replay is the engine's stub set); no engine or save change. `__tests__/rt-replay.ts` is the shared
  set-6 replay (rtexplore, rtgate, rttrap).

## Round 8 (next)

1. Shared helpers (study 4.3) with the MM2 work.
2. `mm1-remake-sound-edges` (low).

## Remaster mode, round 1 (done, 2026-12-05; design phase C2)

An optional mouse-first presentation on the shared remaster layer, in MM2's remaster style (`docs/mm-classic-ui-design.md` section 8, "phase C2, first
round"). Off by default: `?mmui=remaster`, the title store's `mmui`, F9 or the on-screen switch. EGA art only (MM2 art for MM1 is open). No engine, rule
or save change: the composer reads `Mm1View`, the presenter's command list and, at run time, the running image (item records, monster records, the current
character, the battle's option letters, the sheet's key waits, the screen's text through the game's own font).

| Screen | Remaster | Where |
|---|---|---|
| Explore | the game's view window at 2.6 x with clickable thirds, movement pad, the game's command list as buttons (+ Cast), party cards, status line, message log | `tools/mm-classic/mm1/remaster.ts` |
| Encounter menu | the game's view window with its MONPIX picture at 2 x, monsters by name, Attack / Bribe / Retreat / Surrender | same |
| Battle | monster rows (letters at the target prompts), acting member tagged, the game's battle screen at 1 x, the options the game offers as buttons (blank options greyed), digits / items at the other prompts | same |
| Character sheet | stats, bars, items with icons by `equip`'s groups and a class tint; drags = E + letter / R + digit / D + letter; item rows are keys at the game's item questions; the game's bottom rows read off its screen | same, `remaster-data.ts` |
| Everything else | the game's frame at 2 x, its offered keys clickable where drawn and as buttons; the delay playback with a skip region | same, `screen-text.ts` |

Tests: `tools/mm-classic/mm1/remaster.test.ts` (11): the region -> listed action contract, null controls, clicks = keys for explore moves, a battle
round and a sheet open / equip / remove / close (commands and save bytes). Renders and browser shots in `build/mm1-remaster/` (gitignored).

Polish round (r3, 2026-12-05): view-only step / turn tweens on the shared `tools/mm-classic/remaster/tween.ts` (moved out of MM2's composer; the same off
switch: the `anim` button, the title store's `mmtween`, `?tweens=0`), with the parity test (on / off: the same regions, commands and save bytes); the battle's
member sheet (`doview`, wait 0xC1F1: a member digit at the option line, the party cards are the digits) and the quick reference (explore 0x4D10, sheet 0x6EB2,
battle 0xC19E) as remaster screens; the sheet's item questions (use, equip, remove, discard, trade) carry the items' names on their slot buttons. Spell names
are not shown: MM.EXE has no spell-name table (data-structure "Spells"), the cast prompt stays digits. Tests: 15.

## Audit follow-ups (done, 2026-12-05)

- `mm1-remake-log-noise`: the shell's event log joins a row's pieces into its screen line, drops frame-only lines and logs a key wait once
  (`shell-entry.ts` `Mm1LogLines`, one per state).
- `mm1-remake-sound-edges` (game-rules 14.6): a key in `dosound`'s wait drops the sound it would start (frame `soundMs`, stream `starts`, `PcSpeaker.drop`);
  V and Ctrl+A driven by tests; a key ending a delay keeps the sound playing, as the game (code). Open: the title tune.
- Remaster: a battle wait the engine labels 'command' that is not the option line (0x980C) is shown as the frame with its offered keys (found by the
  mouse-only fuzz check).

## Run-time ports, P1 and the first P2 subset (done, 2026-12-08)

The rule that interpreters are test oracles only (docs/remake-architecture.md "Original code at run time"; inventory
docs/remake-runtime-interpreter-inventory.md, MM1 X1-X6, phases P1-P6). `tools/mm1/screen.ts` holds the screen layer as TypeScript over the
game's memory and `video.ts`:
- set-up: `egaSetup` 0x4D0 and `startUp` 0x19C2..0x1A66 (X5); `image.ts` no longer imports the interpreter. The delay clock was never a run-time use (X6).
- the engine's own screen loads: `loadtype` 0x4639 with `getshape` 0x128C (X2), the `loadnext` message 0x50AF and `resfrinn` 0x45EB (X3).
- an arrival: `draw` 0xF45 up to `stclr` (with `plot`, `getod`, `setgraph` / `to_ega`, `scrn`) as a port; the image run starts at `stclr` 0x11D3 with
  draw's registers (X1 narrowed). The ported routines' instruction counts go on the sound clock of that run (`EventRun.pre`), and what they print is
  logged ahead of the run's text (`EventRun.preTexts`), so the sound stream and the log are the same as when `draw` ran from the image.
- also ported and equal alone on `rtscreen`: the text layer, the clears, `home`, `outline`, `settext` / `colorset`, `pnames` / `pnames2`,
  `pcomand` / `buildega` (`pdec` is written but no vector calls it: not counted as ported). Registers and flags at return are modelled for the text layer and the routines the engine calls; the others are
  not yet substituted in whole runs (their callers read registers they leave).
- `mm1Oracle.image` (tests only) runs the old image path; `remake/port-parity.test.ts` compares the two command by command. Saves made either way
  load on both (an event that began at `draw` without a CPU state still replays from the image).
- Guard: `remake/runtime-guard.test.ts` lists the modules that may still reach `x86.ts` from the shell (`runtime.ts` X1, `sound.ts` X4,
  `tools/mm1-on-mm2/gate-run.ts` G1); the oracle-only overlay runs moved from `ovr.ts` to `ovr-run.ts`.

## Run-time ports, the rest of P2 and the P3 battle screen (2026-12-08)

- Every screen port now models the registers and flags its routine leaves (`Scr.out`, an AL-only value for routines that set only AL) and counts
  its instructions; `__tests__/port-regs.test.ts` checks both at every call the recorded units make (`rtbattle`, `rtview`, `rtview5`, `rtdead`,
  `rtexplore`, `rtname`, `rtgate`, `rttrap`; first 150 vectors each), and `__tests__/screen-port.test.ts` substitutes all of them at once in every
  whole run (strict).
- New ports: `pdec` (now reached), `clear7`, the pictures `monstpix` / `treaspix` / `loadcas`, and the battle screen: `puttoscr`, `escl` /
  `escleft`, `clropt`, `clragone`, `delay` 0xC219 (its `machdelay` goes through the run's own stub, so frames and the sound clock are the image's),
  `pdatal`, `pround`, `pnums`, `pinit`, `pmonst`, `pmonname`, `pcharn`, `pcharco`.
- The engine runs its X1 runs with the ports in place (`RtOpts.ports`, `screen-ports.ts` `installScreenPorts`; counts on the run's step count and
  timer); `mm1Oracle.image` (tests) runs them from the image. `remake/port-parity.test.ts` adds battles from debug encounters (won, fled, lost) and a
  save mid-battle to the walks.
- MM1-on-MM2's EGA monster picture (`art-pictures.ts`) calls the `monstpix` port instead of an interpreter run.
- Open: `backview` (P4).
- **P3 control flow (done):** `remake/battle-driver.ts` runs encounter -> greeting -> combat -> round driver -> victory / run as TypeScript over the rule ports, which now dispatch their calls live (`tools/mm1/live.ts`). Resumable by snapshot + keys. Sound clock: documented per-gap instruction medians (`battle-costs.ts`, regenerated by `battle-costs-tool.ts`) plus the screen ports' exact counts; the game's own code still takes the character-sheet / protect / quick-reference / use-item keys and the death screen. Test `remake/battle-driver.test.ts`.

## Open items (`docs/mm1/TODO.md`)

`mm1-remake-sound-edges`, `mm1-live-capture`, `mm1-remaster-mm2-art`, `mm1-remaster-polish`. Closed by the vector scrub: `mm1-vector-word-byte`. Closed in pass 7: `mm1-ovr-code`, `mm1-rules-world`. Closed in round 7: `mm1-remake-sound`. Closed in pass 6: `mm1-remake-image-explore`, `mm1-remake-name`, `mm1-remake-slide-hold` (hyp, bounded), `mm1-wait-reseed`. Closed in the polish round: `mm1-remake-delay-clock`, `mm1-remake-typeahead`. Closed in round 5: `mm1-remake-alldead`, `mm1-remake-delays`,
`mm1-start-nontown`. Closed in round 4: `mm1-remake-battle-screen`,
`mm1-remake-rtview`, `mm1-loop-display-scratch`. Closed in round 3:
`mm1-runtime-puts`, `mm1-remake-view`, `mm1-remake-explore-keys`, `mm1-remake-create`. Closed in round 2: `mm1-x86-runtime`, `mm1-remake-events`,
`mm1-remake-chest`.

## Sound as clips (2026-12-08, `rt-port-mm1-sound`)

- The player no longer runs in play. `npm run mm1:sound` (`tools/mm1/sound-extract.ts`) runs each of the ten sounds through the game's player on the interpreter (`remake/sound-image.ts`, oracle only) and writes `public/assets/mm1/dosega/sound/NNN.wav` (mono 16-bit 44.1 kHz square wave, `speaker.ts` rendering) and `index.json` (ticks, ms, pair durations, notes, what depends on the length). Gitignored; without them the game is silent and nothing waits.
- Engine: `remake/sound.ts` `ClipSink` replaces `noises` / `dosound` / `Noteoff_` in the runs, keeps the 'sound' / 'soundwait' frames, drop-on-key, tail and victory wait from the index durations; state `Mm1State.clip` = {clock, sound id, first-note clock}; old saves (`snd` + the player's words) map onto it. `Mm1State.clips` is the step's sound list for the shell (`remake/clip-player.ts` issues each clip to `ShellAudio.play`).
- Tests: `remake/sound-clips.test.ts` (WAV vs speaker render, clip path vs image path in the engine), `sound-image.test.ts` (the oracle path).

## Run-time ports, P4 first piece: the death screen (2026-12-08, `rt-port-mm1-mainloop`)

- `remake/dead.ts` is `alldead` CODE+0x6555 as TypeScript: `home`, `settext`, `putod(1,1)`, `loadgo`, `dosound(4)` and the eight `ptext` lines go through the battle driver's `Host` (screen ports, clip sound model); the Enter wait is the engine's own state (`Mm1State.event.dead`, kind `dead`, `waitOf` = 0x6625), a key other than Enter goes round the game's `mykbhit` / `mygetch` loop (one poll, 7 instructions), Enter runs `Noteoff_`, clears the playing flag, the party count and DS:0x3C95..0x3CA7 and starts the main menu (`gostart` 0x5202, still the image's run). Instruction counts between the calls are the listing's, checked on the image run's trace; the sound clock offset to the image path is constant over junk keys and Enter (`dead.test.ts`), and the start's charge equals the image's from the same save (an image-path save one key before the death plays on both paths with equal clocks).
- Every X1 run now stops at 0x6555 (`RtOpts.deadStop`, off for `mm1Oracle.image`): a trap or handler that wipes the party, a lost battle and the battle driver's death all reach `deadStart`. Old saves made inside the image's death screen resume as the image run (no `dead` mark).
- What stays X1 is listed in the inventory's X1 row; the plan for the rest is the TODO row `rt-port-mm1-mainloop`: the pattern is one key wait = one TypeScript state, each gap's instruction count from the listing, proved against the image's trace.

## Run-time ports, P4 second piece: `wait_`, the `inwait` dispatch and the first explore handlers (2026-12-12, `rt-port-mm1-mainloop`)

- `remake/mainloop.ts`: `wait_` 0x4582 with its reseed 0x45B9 (a poll without a key 8 instructions, DS:0x3C06 +1 / DS:0x3C07 +3; the key's poll or / js / inc / call,
  the reseed 29 (+1 when the seed byte ends at 0), mov / call mygetch, the case test 2 / 4 / 5 by the key, push / call `Noteoff_`, the playing flag cleared, pop / ret;
  AX = the key upper-cased, BP = 0), `chkall` 0x50E3 before `wait1`'s wait (nobody able -> the death screen, dead.ts), and `inwait` 0x4CDC's dispatch for the keys whose
  handler is ported: V `volume` 0x49F2 (the mute flag CS:0x1879, `Noteoff_` when muting), S / Del `searchit` 0x4A28 (nothing found; a chest left by a battle -> `noises(2)`
  and the chest flow `search` 0x3740 from the image), Q `quickr` 0x6649 with its condition words 0x694B (screen furniture, not logged, as the runtime's ranges) and its key
  loop 0x4D0D (Esc -> `setgraph`, `wait1`; a member digit -> 0x4D67 from the image), and every key the dispatch does not take (back to `wait1`), digits past the party included.
- The engine (`explore` -> `mlRun`): an explore key runs `wait_` and the dispatch as TypeScript; a ported key wait (0x4A1C shared by volume and an empty search, 0x4D10 the
  quick reference) is the engine's state (`EventRun.ml` = the registers the code holds there; kind `explore`, `waitOf` = the game's return address); any other key starts the
  image at `inwait` 0x4CDC (or the handler's entry) with the registers the ported code left, so the image's continuation is the one it would have run. `mm1Oracle.image` keeps
  the whole image path.
- The battle driver's `Host.wait` charges the key poll by the same count (mainloop.ts `waitKeyInsns`) instead of the measured flat 39.
- Evidence: `mainloop.test.ts` (seven tests: ported keys, keys handed to the image, the chest, the quick reference with its loop and every condition word, the mute toggle,
  saves at a ported wait both ways, null controls): events, DS / CS (poll counters and reseeded RNG included), video planes and buffers, frames, the view, the key wait and the
  sound clock offset to the image path constant to 1e-2 clocks per command (one instruction more anywhere fails it); `port-parity.test.ts`' seeded walks (eight towns x 150
  commands) now run through it and stay equal; `battle-driver.test.ts`, `dead.test.ts` unchanged.
- Known divergence (error path only): closed in the third piece (below).
- Still X1: movement (`mforward` 0x4D7E, back, the turns, the arrival's `stclr`), rest 0x6EE5, bash 0x4BE4, unlock 0x4A6C, order 0x4774, protect 0x48C0, view character
  `viewmo` 0x6E40 + `backview` 0x74B6, the battle's sub-run from 0x980C, the main menu, the inn, creation, view all (inventory X1 row).

## Run-time ports, P4 third piece: movement, rest, doors, order, protect and the character sheet (2026-12-12, `rt-port-mm1-mainloop`)

- `remake/explore-keys.ts`: movement (`mforward` 0x4D7E, back, the turns at 17 instructions; `stopf1`, the edge refusal 0x4FB1, the wandering roll with the counted
  `random` 0x451B, `yplus` / `xplus` / `ymin` / `xmin` -> `loadnext` 0x509D from the image; a refused step's `pblanks` and an arrival's `stclr` 0x11D3 hand the image run
  the registers, the text printed so far and the 'blocked' mark), rest 0x6EE5 (the question 0x6F2C, N 0x6F0A, the ambush -> `encounter` 0x45FD from the image, `okrest`
  0x6F98 with `recover` 0x7016: spell points 0x71CD, `resetsts`, `resetac`, `resetres`, age, ageing; an aged stat at 0 -> the hang 0x7100 = game over; the wake-up wait
  0x700A), bash 0x4BE4 and unlock 0x4A6C (door type, threshold, the pick 0x4AF9, thievery; the door trap 0x3749 from the image), order 0x4774 (wait 0x47E7) and protect
  0x48C0 (wait 0x498E). `remake/sheet.ts`: a member's digit -> `viewmo` 0x6E40 = `viewch` 0x6A2D (0x67EF, the stats, `btmview` 0x6CFD with `getinf` 0x46CB; screen
  furniture, not logged) + the option lines 0x6DEB + the wait 0x6E49; its Q (`quickr`, wait 0x6EB2), digits, Esc are TypeScript, C / D / E / G / R / S / T / U start
  the image at the command's entry (cast / use refuse an unable member first, as the game does). `rules.ts` exports `step`.
- Error path: when the image refuses the run a ported key hands it (unmodelled code), both paths go back to the state before the key (memory, video, clips, frames, sound
  clock): explore, or the ported wait the key came from. Closes the second piece's known divergence.
- The engine (`mlRun`): a hand-off passes the ported part's texts and marks (`EventRun.preMarks`) so the log is that of one image run; stop `draw` = the engine's arrival,
  `hang` = game over.
- Evidence: `mainloop.test.ts` (15 tests): seeded walks in five places plus nine listed spots (locked door, edge refusal, each edge), O / P / R / B / U / the sheet with
  every word table value and both item tables, the refusal both ways, and a test that every counted branch (`mlCover`) was taken; per command events, DS / CS, video,
  frames, view, key wait and sounds equal, the clock offset constant to under one clock (one instruction is 25).
- Still X1: `wait_` inside the image's own runs, the sheet's item commands (cast, discard, equip, gather, remove, share, trade, use) and `backview` 0x74B6, view all
  0x5CC6, the battle's sub-run from 0x980C, the main menu `gostart` 0x5202, the inn 0x6036, creation 0x530C, `stclr` 0x11D3 and the town services, the chest flow and
  door trap, the encounter entry, `loadnext` + `loadmaze`, the special-cell handlers (P5).

## Run-time ports, P4 fourth piece: the character sheet's item commands (2026-12-12, `rt-port-mm1-mainloop`)

- `remake/sheet-items.ts`: from the sheet's wait 0x6E49, D discard 0x7428 (wait 0x7460), G gather 0x74BC (0x74DB; gems, gold with its carries, food with `maxf`'s
  40 limit), S share 0x7763 (0x7782; the division and its remainder), E equip 0x7A67 (0x7A9F; the kind against what is worn, the class and alignment compares, the ten
  refusal texts, the special, `resetsts` / `resetres` / `resetac`), R remove 0x7E7B (0x7EB3; cursed, full pack), T trade 0x8027 (the member pick `withwho` 0x82E4,
  the item or amount wait 0x806B / 0x80D0, the typed amount 0x84A9 / 0x84E9 with Backspace, five digits and Esc), U use 0x8619 (0x863A; not worn, no charge, a stat
  item, an item's spell going into the cast path), C cast 0x8794 (level 0x87E0, number 0x881E, target 0x89E3; spell points, gems, combat / outdoors only, anti-magic)
  up to the handler's call. `backview` 0x74B6, `btmview`, `namestxt` and the shared ends (`esctext`, `delayt` / `dl1` as frames, `noises` as clips) are ports.
- Waits inside subroutines: a wait keeps the return addresses below it (`MlStop.ret`, `EventRun.mlRet`, saved), so the member pick returns to trade 0x8034 or to the
  cast's target 0x89C8 and the number reader to 0x8155 / 0x81C6 / 0x8251.
- Still the image: a spell's handler. The cast hands the image run the registers at its `call di` 0x8A35; the image runs the handler, the success tail 0x8A37,
  `backview` and the sheet's wait (a refused run restores the state before the key, tested with an image patched at 0x8A35 in the test only).
- Evidence: `sheet-items.test.ts` (10 tests): every command against item records, members and kit set in memory by each case (test data), every kind worn against every
  kind, eight classes, the alignment and special cases, fourteen speeds for the armour class, both spell lists in a town, outdoors and on anti-magic squares, a save at
  the typed amount (inside a subroutine) loading on both paths, null controls (one gem more shows; a lower-case answer is the same memory, the clock later), and a test
  that every counted branch (`itemCover`, 50 keys) was taken; per command events, DS / CS, video, frames, view, key wait and sounds equal, the clock offset constant to
  under one clock. The shared parity helpers moved to `remake/ml-parity.ts` (test only).
- Still X1: a spell's handler (0x8A35 on), `wait_` inside the image's own runs, view all 0x5CC6 (reached only from the main menu: port with it), the battle's sub-run from
  0x980C, the main menu `gostart` 0x5202, the inn 0x6036, creation 0x530C, `stclr` 0x11D3 and the town services, the chest flow and door trap, the encounter entry,
  `loadnext` + `loadmaze`, the special-cell handlers (P5).

## Run-time ports, P4 fifth piece: the battle's sub-run from 0x980C (2026-12-12, `rt-port-mm1-mainloop`)

- `remake/battle-sub.ts`: the round driver's command wait hands the keys it does not take (a member digit, P, Q, U) to this port instead of an image run from 0x980C:
  the dispatch 0x980C with the music restore 0xA22C (Ctrl+A's mute undone by the next command, at the game's place: the handover keys are tested before it), the sheets
  1-6 (`viewch`, the wait 0xC1F1; another member, Q, Esc, ignored keys), the quick reference 0xC19E (`quickr`; a digit to a sheet), protect (the explore port, a wait
  inside `call protect` keeping its return 0x9904) and use 0xC651 (worn 1-6 and pack A-F slots, an empty slot, the three refusals with `stars` and `delay`, a stat item
  with its last charge, an item's spell into the cast's tail 0xC95F, the success tail 0xCA6E). The tails go back to the driver's verified cast ports
  (`UseItem.runFrom`, labels `useTail` / `useDone`). Ctrl+A is the round driver's (`ctrlA`: attack, shoot or block, the sound stopped and muted).
- Evidence: `battle-sub.test.ts` (9 tests): each screen against the image's sub-run from the same hand-over (`mm1Oracle.battleImage`, test only): events, waits,
  DS / CS, video, sounds, clock offset under one instruction; the use tails and Ctrl+A in the driver's bounds (memory but its scratch, clock under 1.5 ticks); saves at
  the waits both ways; null controls; every counted branch (27 keys).
- The battle driver no longer runs any image sub-run.

## Run-time ports, P4 sixth piece: `stclr`, `encountr`, the door trap and `pblanks` (2026-12-12, `rt-port-mm1-mainloop`)

- `remake/arrival.ts`: `stclr` 0x11D3 (after `draw` and `pblanks`): a special cell hands the image `special` 0xD2E (the overlay dispatcher, P5), the wandering flag
  DS:0x3C18 goes to `encountr` 0x45FD (`dosound(1)`, three `ph2` lines) and straight to the battle driver, else `wait1`. Rest's ambush also enters `encountr`. The door
  trap `trap` 0x3749 (bash, unlock): the effect 0x3D65 (message by `random(11)`, strength from the door's level, the effect / condition / protection tables, each
  member's share 0x3EA0 with the protection, resistance and saving rolls, down / dead / condition), the pause 0x3FEA, `clrtext4`, `chkall` (everyone down: the death
  screen), `resgrph` and `draw`.
- Finding (code grade): the victim test 0x3EA9 compares the member pointer's low byte with the victim's high byte; no party copy (DS:0x45FC + 0x80 x i) has equal
  bytes, so every member, the victim too, takes half the share.
- Evidence: `arrival.test.ts` (5 tests): the wandering hand-over and rest's ambush compared up to and including the battle driver's start (the image path stops at
  0x2F87 too, `mm1Oracle.encStop`, test only), 19 trap cases x 3 seeds x bash / unlock against the image (every level class, protections, resistances, saving rolls,
  down, killed, already dead, the condition and its hit point loss, the whole party down), branch coverage, a null control. A refused `special` restores the state
  before the arrival's `draw` on both paths (`mainloop.test.ts`).

## Run-time ports, P4 seventh piece: the main menu and view all (2026-12-12, `rt-port-mm1-mainloop`)

- `remake/menu.ts`: `gostart` 0x5202 (the menu screen 0x5224, the party slots cleared, the wait 0x520B): C -> creation 0x530C (the image), V -> view all, 1..5 -> the
  inn 0x6036 (the image), other keys wait again. `viewall` 0x5CC6 (the list, wait 0x5E79), a record's sheet 0x5EB9 (`notparty`, now its own port in `sheet.ts`, wait
  0x5EFB), rename 0x5F12 (wait 0x5F68: 0x20..0x5A, fifteen characters, Backspace starts again, Enter or the fifteenth character writes the record) and delete 0x5FBF
  (wait 0x6002, Y clears the record and its town byte); both write the roster file (`saveros` = `writrost_` + 2: `Host.rosterOut` -> `Mm1State.roster`). An empty
  roster goes to `innoone` 0x60BD (the image). The death screen's Enter and a new game at the menu enter the port; creation and the inn still return to the menu
  inside their own image run.
- Evidence: `menu.test.ts` (8 tests) against the image from a new game at the menu: ignored keys, view all and back, every listed record's sheet, a record with no class
  word, rename (ignored keys, Backspace, Esc, Enter, fifteen letters made up by the test), delete (N, Y, every record deleted), an empty roster, C and a town digit; the
  roster file in the digest; saves at all five waits both ways; branch coverage (24 keys); a null control. `port-parity.test.ts` compares a held wait (`event.ml`)
  with the image's (`event.cpu`) by kind, address, keys and registers.
- Still X1: a spell's handler (0x8A35 on), creation 0x530C, the inn 0x6036 (and `innoone`), the main menu when reached from inside those runs, the town services, the
  chest flow `search` 0x3740, `special` 0xD2E and the 598 + 11 handlers (P5), `loadnext` + `loadmaze`, `wait_` inside those runs.
- Test harness note (2026-12-12): vitest's `Timeout calling "onTaskUpdate"` came from a worker running more than 60 s of consecutive synchronous tests (the
  runner yields only microtasks between tests, so the RPC reply waits behind its own timeout). `port-parity.test.ts` reproduced it alone (its battle block is ~70 s
  of synchronous tests; the file predates 3212a47). The heavy MM1 remake test files now yield a macrotask before each test (`beforeEach` with `setImmediate`);
  `port-parity.test.ts` alone then runs clean.

## Run-time ports, P4 eighth piece: the inn, creation and the screen loads (2026-12-12, `rt-port-mm1-mainloop`)

- `remake/inn.ts`: the inn `town` 0x6036 (AL = the town digit; the roster list 0x6104 in one or two columns, the wait 0x6276: Ctrl+letter adds a record to the
  party or drops it, a full party refuses, a letter shows the record's sheet with the wait 0x62D7, Esc -> `gostart`, X with nobody waits again, X with a party
  copies the records, sets the start square and facing of the town and loads the screen) and `innoone` 0x60BD (the wait 0x60E8, Esc -> `gostart`). The engine
  maps a digit 1..9 to Ctrl+A..Ctrl+I at the roster wait on both paths (as before on the image path).
- `remake/create.ts`: creation 0x530C: the rolls (`rollstat` on the game's RNG, `pstat`, `pclass` with the classes the stats allow), the waits for class 0x531B,
  race 0x546E, alignment 0x559D, sex 0x5660, the name line 0x5737 (game-rules §13: Backspace clears, 0x20..0x7A, fifteen characters) and the question 0x57AC;
  Y writes the record (class hit points and spell points, race resistances, the AC by speed, the hit-point bonus by endurance) and the roster file (`saveros`),
  then starts again; Esc -> `gostart`; a full roster refuses at `cp1`.
- `remake/load.ts`: `loadnext` 0x509D and `loadmaze` 0xD35 (the class probe, `readmaze_` / `ovloader_` as the file layer, the overlay's 62-byte entry stub as a
  template-checked effect: saved return and registers, bss cleared, its start's three writes), then `loadtype` / `resfrinn` as before. Movement's edges and the
  inn's exit call it; the image path is used by neither any more.
- Image runs that reach the inn (an inn cell's `retfmaze` -> `town`) or `gostart` 0x511C stop there (`RtOpts.menuStop`, `RtOut.regs`) and the engine continues in
  TypeScript with the run's registers and stack.
- Evidence: `inn.test.ts` (8 tests) and `create.test.ts` (7 tests) against the image from a new game at the menu, command by command (events, memory, video,
  frames, view, key wait, roster file, sounds, clock offset constant to under one instruction): every town's exit (screen load and arrival equal), members added
  and dropped, a full party, the sheet, innoone from a town and from view all, the inn from a new game and from an inn cell; every class, race, alignment and sex
  saved with the record's fields checked structurally (made-up names), every endurance / speed band, the name line edges, a roster that fills mid-creation; saves
  at every inn and creation wait loading on both paths; branch coverage (21 inn + 2 load keys, 45 creation keys); null controls (one instruction more in the list
  loop / `pstat` moves the clock, the memory stays equal).
- Shell (browser check 2026-12-12): Ctrl+letter now reaches the game as its control code outside exploring (`adapter.ts` `key.Ctrl+X`, `view.ts`), so view all's
  Ctrl+N / Ctrl+D and the battle's Ctrl+A work from the keyboard (a browser may keep Ctrl+N for itself outside headless use). The battle's option box staying up
  after A / F / S for a back-rank sorcerer is the game's own behaviour: `getcharg` ignores a letter its option line left blank and waits again, the picture
  unchanged on both paths (`battle-driver.test.ts`); the remaster already greys those options, and now also Exchange for a party of one.
- Still X1 (at the time): a spell's handler (0x8A35 on), the chest flow `search` 0x3740, `special` 0xD2E with the 598 + 11 handlers (P5) and the town services behind it,
  `wait_` inside those runs.

## Run-time ports, P4 ninth to eleventh pieces: the chest, a spell's handler, the town services (2026-12-12, `rt-port-mm1-mainloop`)

- `remake/chest.ts`: S finding a chest (`searchit` -> `search` 0x3740): the menu 0x3804 (force, disarm, detect, Esc), the member pick inside 0x3CC6 (its wait
  0x3D09 keeps its caller's return address), detect by class and spell points, disarm by the thief skill, force by might, the trap through `trapEffect` 0x3D65
  (`arrival.ts`), `divide` 0x3B49, `open` 0x3864 (gold shared, gems, items by `getinfo` into the first free pack slot), `leave` 0x3A75 (`chkall`, `draw`).
- `remake/cast.ts`: `call di` 0x8A35 from the sheet's cast (`sheet-items.ts` `pay`): every handler a cast outside combat reaches (flag bit 0 of DS:0xC5DC
  clear), each block with the listing's count; the handlers that ask keep their waits (town portal 0x8F44, detect magic 0x906C, location 0x9272, astral
  0x934A / 0x9382 / 0x93B0, teleport 0x944A / 0x9483 / 0x94AF, recharge 0x9561, duplicate 0x9641); the exits go to `castDone` 0x8A37, `ddal` (the failure
  0x971F), `loadnext` (0x9709 and the surface spell), `draw`, `backview`, `okrest`, `mforward`.
- `remake/services.ts`: training 0x1B08, food 0x1DF3, temple 0x1F2D, blacksmith 0x2196, tavern 0x2544 and a statue 0x276C with their helpers (`twntop`, the
  member line 0x249F, `deduct`, `nogold`, the price lists, the class mark 0x2EAB, `right6` / `right7`). They are reached from overlay code: the image run of
  a special cell stops at a service's first instruction (`runtime.ts` `SERVICES`, with `menuStop`) and the engine continues in TypeScript with the run's
  registers; every service leaves through `outbl2` 0x29F4 to `draw`. The pause 0x2461 is the runs' `delay` leaf (frame named `delay`).
- Evidence: `chest.test.ts` (8 tests), `cast.test.ts` (6 tests), `services.test.ts` (9 tests) against the image, command by command (events, memory, video,
  frames, view, key wait, sounds, roster, clock offset constant to under one instruction). Rolls are steered by the polls at the key (found by TS-path
  searches, then compared on both paths). Saves at the new waits load on both paths. Branch coverage lists: 71 cast keys, 44 service keys. Null controls: a
  wrong count in the chest's `divide` gives a clock offset of 801; one instruction more in food's member loop is caught.
- `mainloop.test.ts`'s refusal test now patches `special` 0xD2E, the one image entry left, and reaches it both from exploring and from a ported wait (a cast
  stepping onto a special square).
- Still X1: `special` 0xD2E, i.e. the overlay's dispatcher and its 598 + 11 handlers (P5, method in TODO `rt-port-mm1-overlays`).

### P5: special-cell handlers as generated TypeScript (2026-12-12)

- User decision: handlers become generated TypeScript, committed, with every game value read at load from the user's overlay by (overlay, offset).
  `remake/gen-handlers.ts` (by hand) -> `remake/handlers/<NAME>.ts` + `index.ts` (~600 KB, 54 overlays); runtime `remake/ovr-rt.ts` (`special`, `ovrKey`;
  `arrival.ts` `stclr` and `mainloop.ts` `mlKey` call them; the image keeps what is not listed). No translator or interpreter at load.
- Regenerate: `gen-handlers.ts --all`, then `npx tsx tools/mm1/remake/grade-handlers.ts [NAME,NAME]` (writes
  `rules_oracle/generated/handlers-grade.json` and `-detail.json`; names merge into the last run), then `gen-handlers.ts` (graded handlers only).
- Result: 501 of 589 walked handlers graded (every segment reached, every script equal to the image: events, memory, video, frames, view, key wait,
  roster, sounds, clock offset); dispatcher everywhere; miss path in 35 of 54 overlays. Engine fixes on the way: a cell run's later waits keep the kind
  'cell' (`mainloop.ts` `cellKind`), `loadnext` from overlay code takes SP as it is, the inn cells' `loadgo` reads the engine's roster (`Host.rosterIn`).
- Tests: `handlers.test.ts` (literal guard and null controls, gates never generated, parity on PP3 / UDRAG2 / ENF1 / CAVE1 by default,
  `OVR_PARITY=all` for all; one instruction more fails; saves at an overlay wait).
- Second pass (2026-12-13):
  - Death after a refused step (CAVE2): the image emits the `blocked` mark after the death texts and `alldead`'s key loop counts the `mykbhit` polls of
    the run's keyboard policy; `mlRun` / `deadStart` carry the policy (`Host.kbk` / `kn`) and the marks, and an image run that stops at `alldead` for
    the ported death screen passes its marks on too (`scriptRun`). Test in `handlers.test.ts`.
  - `mykbhit` 0x306 is a helper (`ovr-rt.ts`: one poll, "no key" while the run's count is within its policy, as `wait_`'s model).
  - Gate exits: a handler whose code jumps, calls or falls into a gate's span is walked up to there; the address is listed (`GATE_EXITS`) and the
    generated code hands the run to the image with the CPU state (`far` -> `cpuState`), so only the gate routine runs by reference (CAVE8's 7, CAVE7,
    AREAB4, AREAE3). Bytes of a gate span are never fetched (`gates.ts` `guardCs`); the explorer types only Esc inside one.
  - Dead return sites: a call to a routine that pops its return address first (returns further up) has no fall-through (`DEAD_RETURNS`; the image goes
    on there should one be reached). One site (CAVE3), which made 5 handlers ungradable.
  - Search (`ovr-explore.ts` phase 2): seeds spread over the RNG's 32 bits (small seeds leave the shift register's top bytes 0 and every first roll 1, so
    the old seeds never took a rare roll), pokes from traced compares (`TraceCpu`, compares whose jump has an unreached successor first, three rounds on
    new paths), poll counts; a fight on the start square is run from and compared once the start's keys are in.
  - Grading is a tsx script (`grade-handlers.ts`, ~60 min for all, one process; vitest had timed out its RPC).
  - Result: 598 of 604 walked handlers graded (0 parity failures over 1,576 scripts), miss path in 44 of 54 overlays; 616 table entries = 598 generated
    + 6 not graded + 7 gate entries + 5 table junk.
  - Not reached (counts; per handler in generated/handlers-unreached.json): handlers 6 (key range 1, overlay data flag 1, game-state compare 1, search loop
    end 1, member stat 1, table entry inside an instruction 1); miss paths 10 (rare rolls 2, party level above the preps 3, value / position dispatch 3,
    game-state compare 1, overlay data flag 1).
- Third pass (2026-12-13), `ovr-explore.ts` phase 3 (runs only for what phases 1-2 leave; their scripts are unchanged):
  - Every cell the table does not list, at every facing, probed by its arrival alone (position compares on the miss path).
  - Party states: a veteran party (level and hit points a level-1 party lacks) and full backpacks of items with distinct values of the item-record byte
    `getinfo` copies to DS:0x3CEA (chosen at test time from the item table in memory), each alone and on top of the flag-byte state.
  - Party-wide pokes: a compared field of one member's record set in every member's record.
  - Sites from compares on the position bytes (cell, x, y, facing mask), which the arrival rewrites, so a poke would not hold.
  - The RNG at the arrival steered: the shift register is linear over GF(2), so a start state giving chosen roll values at the traced roll times is
    a linear solve, with every earlier roll's reads pinned so the times hold. Rounds steer a roll that only a steered roll reaches.
  - Every poll count at each key (the reseed sets the RNG's top byte from it), and keys on the other side of a range compare (jb / jae / ja / jbe).
  - Reclassified from the second pass (the code, read again): the "overlay data flags" were party states (full backpacks; no member of one sex); the
    "game-state compares" were position (x, y) and an item-record byte; the "member stat" was current hit points; the "rolls" needed a steered roll plus
    a veteran party.
  - Result: 603 of 604 walked handlers graded (0 parity failures over 1,610 scripts), miss path in 54 of 54 overlays; 616 table entries = 603 generated + 1 dead + 7 gate entries + 5 table junk.
  - Dead (1, PP4): its table entry's facing mask is 0, so the dispatcher always takes the facing miss for that cell; no code writes the mask table and
    no jump reaches the entry's address. The image never runs it either, so it needs no port and nothing runs by address for it.
- Open: gates by reference (7 entries and DEMON).

## The title sequence (2026-12-14, `mm1-remake-title-intro`)

- A new game starts at the game's title (`gettitle` / `titlescr` / `demo` ported and checked against the image; the tune looped on the shell's stream; Esc -> main menu, any key -> the demo pages); `?intro=0` skips it. Game-rules §16.

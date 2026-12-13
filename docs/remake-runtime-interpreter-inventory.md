# Original code at run time: inventory and replacement plan (2026-12-08)

Rule: `docs/remake-architecture.md`, "Original code at run time". The target is a reimplementation: every
piece of original game code that a remake executes on one of our interpreters during play is replaced by a
verified TypeScript port (equal to the original on the recorded vectors, with null controls). The interpreters
(`tools/mm2/m68k.ts` + `cpu.ts`, `tools/mm1/x86.ts`, the 6502 `tools/mm1/nes/cpu.ts`, the 65816
`tools/wizardry6/snes/oracle/cpu65816.ts`) stay as test oracles and harness tools. Until a use is replaced it is
a listed exception below, with its TODO id.
Engine script bytecode run on a verified TypeScript port of the game's own virtual machine (Ishar / Crystals ALIS
scripts, MM2 `event.dat`) is not original code in this sense and needs no entry, provided the scripts are extracted
offline from the user's files before play (user decision 2026-12-13; conditions in the rule).

Method of the inventory: imports followed from `tools/remake/engines.ts` (bc, mm2, w6, mm1, m1m2 entries) and
their view factories, then a grep for the interpreter entry points (`runPicture`, `runRoutine`, `typedRead`,
`new Machine`, `new M68k`, `rtRun`, `new X86`, `runGate`, `Cpu6502`, 65816 `CPU`) outside tests, oracles and
balance/probe tools. Line numbers are as of commit 1545a74.

Sizes: S = one routine with existing vectors, a day or less; M = a screen family or a few routines, vectors
exist but the port needs the drawing layer; L = a whole subsystem, new vectors needed. Risk = how likely the port
diverges in play where vectors are thin.

## Summary

| Title | Run-time uses | State-bearing (writes game state) | Draw-only | Notes |
|---|---|---|---|---|
| Black Crypt | 0 | - | - | `remake/music.ts` and the ending are ports write for write; musashi is oracle only |
| Wizardry 6 | 0 | - | - | the engine runs ports over the user's data; Unicorn is oracle only |
| MM2 | **0** (R1-R10 retired by 2026-12-08; M5 closed R1 and R5) | - | - | the engine imports no interpreter module; `m68k.ts` / `cpu.ts` / `screenrun.ts` are test oracles |
| MM1-on-MM2 | 1 (G1; G2-G6 retired by 2026-12-13) | 1 (XGATE) | - | NES / SNES art is extracted offline (A1, 2026-12-13) |
| MM1 | 6 entry families, covering most of MM.EXE; 1 left (X1) after P1, P2, P3 (battle screen and control flow) and P6 sound (2026-12-08) | nearly all | - | the big one: events, battle logic; sound is clips (P6); start-up, the engine's screen loads, an arrival's `draw` and the screen routines inside the X1 runs (text, clears, pictures, battle screen; `screen-ports.ts`) are ports |

Biggest items: MM1's `rtRun` event / battle / screen runs (L, the whole game outside movement), MM1's sound player was the other (M): retired 2026-12-08, clips.
MM2 is done (2026-12-08).

## Inventory

### MM2 (`tools/mm2/remake/engine.ts`; no run-time use left since 2026-12-08, `remake/screenrun.ts` is a test oracle)

| id | Site | Routine | For the player | How often | Pinned by | Size / risk |
|---|---|---|---|---|---|---|
| R1 | **retired 2026-12-08 (M3 parts 1-4, M5)** (was engine.ts `runCmd` via `replayCmd` -> `runPicture` / `runSub`) | the explore commands C D E M Q / digit and the sheet's spell dispatcher CODE+0xCD90 with its 41 handlers; last M CODE+0x223A (the M command, Location's M screen) | the map, the sheet, casts | each command | ports `tools/mm2/explore.ts`, `sheet.ts`, `ncspells.ts`, `automap.ts` (run by `remake/explore-run.ts`): every `expopts` / `expexchange` / `expdismiss` / `expsheet` / `exptrade` / `expspell` / `expcast` / `expmkey` vector and the new rules23 `expmap` (marked squares) equal (strict reads, writes, keys, calls, both pages at every wait, D0; null controls; `__tests__/explore.test.ts`, `ncspells.test.ts`, `viewdraw.test.ts`); engine parity key by key against the routine on the interpreter (`remake/explore-port.test.ts`) | done |
| R2 | **retired 2026-12-08** (was engine.ts typed amounts via screenrun `typedRead`) | typed-number reader CODE+0x3EE0 | bribe (CODE+0x13004), service 126 x/y (CODE+0xD576) | each typed amount | port `numline.ts` `typedRead`: every one of 2,000 `numline` vectors at every key prefix (8,996) equals the routine on the interpreter (`__tests__/numline-runtime.test.ts`), plus 40 random scripts in `remake/typed.test.ts`; null controls | done. The sheet's trade amount runs the reader as a port too (`sheet.ts` `typedNumberX`, every `exptrade` vector, M3 part 3) |
| R3 | **retired 2026-12-08** (was engine.ts `retreatParty` -> `runRoutine(0x11646)`) | `retreat` | a fled / all-run fight's end | each retreat | port `rules16.ts` `retreat`: 3,000 `retreat` vectors (footprint), null controls; engine-level bytes equal to the routine (`remake/typed.test.ts`) | done |
| R4 | **retired 2026-12-08 (M4)** (was engine.ts service waits -> `runPicture`, `SvcWait.gfx`) | the opcode 0x0E service screens: all 21 routines of rules9 / rules14 (inn, training, temple, guild, blacksmith, tavern, teleport x/y, fight, portal, item, xp1, xp2, gems, hp, era, skill, arena, joke, control, well, quest) | the services' pictures | each service answer | ports `tools/mm2/services.ts` + `svc-common.ts` + `svc-hall.ts` / `svc-temple.ts` / `svc-shop.ts` / `svc-tavern.ts` / `svc-two.ts` / `svc-three.ts`, run by `remake/service-run.ts` (named waits, `SvcWait.wait`): every `pic*` vector (3,498 generated, 334 committed: strict reads, writes, keys, host calls, blits, both pages at every wait and at the end, D0; null controls) equal (`__tests__/services.test.ts`); engine states, port = routine on the interpreter at every key prefix of random scripts for every service (`remake/service-port.test.ts`) | done; the view redraw CODE+0x53A0 the cleanup CODE+0x171AC calls is the port `viewdraw.ts` since M5 (was R5, engine.ts `viewSub`); the typed numbers (service 126's x/y) run as the reader port `sheet.ts` `typedNumberX` |
| R5 | **retired 2026-12-08 (M5)** (was engine.ts `viewPicture` -> `runPicture(0x53a0)`, and `viewSub` for the services' cleanup; callers `tools/mm-classic/mm2/view.ts`, `remaster-frame.ts`, `tools/mm1-on-mm2/view.ts`, `art-pictures.ts`) | view redraw CODE+0x53A0 (dark view, indoor composer 0x2ECE, overland 0x18870, night sky 0x687C) | the 3D view | every redraw (cached per state) | port `tools/mm2/viewdraw.ts` (`runView`): equal on all 3,000 `view3d`, 3,000 `viewmap` and the 122,880-redraw `viewsweep` (rules23: every square, facing, light 0/5, night of the user's 60 screens; generated/ only), incl. blits with the whole frame, stars, pages, D0; null controls (`__tests__/viewdraw.test.ts`); engine parity after every step of walks on 14 screens (`remake/view-port.test.ts`). Node, 210 walk states: 1.006 ms per redraw on the interpreter, 0.039 ms as the port (0.018 of it the memory copy) | done |
| R6 | **retired 2026-12-08** (engine.ts `gameOverPicture` -> `lines.ts` `gameOverLine`) | game-over window CODE+0x14106 (picture half) | the game-over box | per party loss | the 300 `gameover` vectors' page-0 hash at the key wait; every cell of both pages equal to the routine over 24 engine states (`remake/lines.test.ts`); null control | done |
| R7 | **retired 2026-12-08** (engine.ts hazard -> `lines.ts` `hazardLine`) | message line CODE+0x54F2 (string CODE+0x121C) | water hazard message | per hazard | every cell of both pages equal to the routine over 24 engine states, 8 with the text windows in memory (`remake/lines.test.ts`); null control | done |
| R8 | **retired 2026-12-08** (`lines.ts` `blockedLine`, `searchLine`, `restLine`) | blocked-step LAB_0380 CODE+0x5918, search CODE+0x4800 (nothing found), rest CODE+0x19E20 (answered Y) | search / rest / blocked-step message line | per refused step, search, rest | blocked (4 message numbers) and search: every cell of both pages; rest: every cell but the party rows 19-22 (its party redraw is the views' own, from state), 48 rests (refused, rested) over 24 states (`remake/lines.test.ts`) | done; the rest's 'unpaid' line too (2026-12-08: two hirelings the party cannot pay, 24 states and the engine's R, every cell but the party rows; null control) |
| R9 | **retired 2026-12-08** (was `sheet-wait.ts` `new Machine` replays) | the key wait's site | remaster sheet layout | - | the engine records the site when the routine stops (`commandWait`: a ported routine's named wait `ctx`, or on the interpreter the calls above the key reader, `screenrun.ts` `waitUp`); `sheet-wait.ts` only maps it; remaster / fuzz tests unchanged | done; the sheet's return-address table `SHEET_SITES` is gone too (2026-12-08, M3 part 3: the sheet port names its waits; the dispatcher's waits inside it are named by `runSub`) |
| R10 | **retired 2026-12-08 (M4)** (`tools/mm2/cpu.ts` `ITEM_SITES` / `installItemPage`, hooks on the interpreter) | 11 paged items.dat record reads | MM1-on-MM2 overflow items | - | m1m2 R4b tests | done: the sheet's and the services' sites run in TS ports through rules-mem `itemRecAt` (shop CODE+0x1B6C4 / 0x1C114 in `svc-shop.ts` with the flags bytes of `ITEM_SITES`); no interpreter run is left at run time (M5). The hooks stay for oracle runs |

The control room (`playControl`, CODE+0x14EA4), front end, main loop, battle menu, services' state, event
interpreter, sound and the battle sheet (`rules15.ts`) are ports already, not run-time uses. The encounter box
CODE+0x3266 -> 0x23C8C is pinned in `remake/polish.test.ts` on the interpreter; checked in M2 (2026-12-08): no
run-time path calls it (the views place the picture from the constants `MONSTER_BOX` in
`tools/mm-classic/mm2/presenter.ts`), so it is not a use.

Guard (2026-12-08): `tools/mm2/remake/runtime-guard.test.ts` walks the shell's import graph (static and dynamic
imports from `tools/remake/engines.ts`) and allows **no module** since M5 (2026-12-08: R1 and R5 retired, engine.ts dropped from the list; before: engine.ts for R1 / R5, R4 and R10 retired earlier the same day; `sheet-wait.ts`
dropped with R9 on 2026-12-08) to import `m68k.ts` / `cpu.ts` / `screenrun.ts`; a new importer fails, and
an entry that stops importing must be removed, so the list only shrinks. The cell-picture replayer moved out of
`cpu.ts` into `tools/mm2/gfx-pages.ts` (re-exported by `cpu.ts`) so views can replay drawings without the
interpreter.

Branches the MM2 ports keep as throws (checked 2026-12-08, `tools/mm2/remake/unreachable.test.ts`): each is unreachable in the remake's play, so the throw
stays as a guard rather than a guessed port.

| Branch | Port | Why it is not reached |
|---|---|---|
| area pictures freed for a pop-up, CODE+0x1542 | `textlayer.ts` `saveUnder` | the layer's AvailMem answer (512 KB) is above the largest window the 40 x 24 screen holds (47 KB); tested over every size |
| area pictures reloaded, CODE+0x5080 (text layer close, D's cleanup, the services' cleanup) | `textlayer.ts` `close`, `explore.ts` `reloadPictures` / `cleanup` | gated by A4-31207, which only CODE+0x1542 sets (CODE census: one `MOVE.B #1`, at CODE+0x1580); no remake module writes it other than 0 (source census) |
| encounter picture / box freed, CODE+0x3266(-1) -> 0x23C8C with A4-31230 / A4-852 set | `explore.ts` `encounterOff` (= `svc-common.ts` `encOff`) | only the picture's load writes them (CODE+0x3208, 0x23AE0); the remake never runs it (the views draw the encounter picture from the state), and no module writes them other than 0 |
| blacksmith stock list outside 1..4 | `svc-shop.ts` `stock` | the menu passes A..F - 0x40 = 1..6, and 5 / 6 mirror the pack |
| tavern drink past the 7-entry jump table | `svc-tavern.ts` `drinkBoost` | the drinks menu passes A..F - 0x41 = 0..5 |
| spell-known check CODE+0x458A with an id of 96 or more | `svc-temple.ts` `knows` | the ids come from the guild / temple DATA tables (5 towns x 4), which no code writes (MM1-on-MM2 keeps them); all below 96 in the user's file (tested) |
| quest item search with an empty party | `svc-three.ts` `findItem` | both callers run inside loops over the party (size >= 1) |
| quest reward shown with the amount unset | `svc-three.ts` `questsDone` | `any` becomes non-zero only in an iteration whose count is non-zero, which sets the amount |

Clean-up after M4 (2026-12-08): the service runner keeps no blit collector (`remake/service-run.ts`); the copies the service ports had made are one each in
`tools/mm2/svc-common.ts` (`gatherGold` CODE+0x7F68, also used by `sheet.ts`; `anyKey`; `otherMember`; `pword` / `psize`; `encOff` = explore.ts
`encounterOff`), `svc-two.ts` uses explore.ts `cleanup` / `partyLines` and rules.ts `statBonus`; every `pic*`, `exp*` vector and the engine parity tests unchanged.

### MM1-on-MM2 (`tools/mm1-on-mm2/`)

| id | Site | Routine | For the player | How often | Pinned by | Size / risk |
|---|---|---|---|---|---|---|
| G1 | `world.ts:494` -> `gate-run.ts:80` (`new X86`, `runGate`) | the 11 gate handlers (XGATE), by reference on the user's MM1 overlay | typed-word / combination gates | per gate attempt | wrong-path tests + guard only (the right path is never run in tests; no plain answers anywhere) | M / high: a port must compare against the answer without committing it (store a hash of the expected input, game-rules 15.5 rule on protection answers) |
| G2 | **retired 2026-12-08** with MM2's R5 (`viewPicture` on the built world, `view.ts`, `art-pictures.ts` `mm2ViewPicture`) | MM2 CODE+0x53A0 | MM2 wall art for reviewed areas | each redraw | MM2's `viewdraw.ts` tests | done: `viewPicture` runs the port (swapped wall sets are memory, the port reads them as the routine did) |
| G3 | **retired 2026-12-08** with MM2's R10 | MM2 sheet/service code with the item page | overflow items in sheets and shops | - | R4b tests | done: the sheet and service ports read through `itemRecAt` |
| G4 | **retired 2026-12-13** (A1) (was `view.ts` -> `art-pictures.ts` `nesViewPicture` -> `tools/mm1/nes/firstperson.ts` `Cpu6502`) | the NES first-person renderer | NES view art pick | - | `__tests__/art-assets.test.ts` (extracted frames equal the renderer, guard) | done: `npm run m1m2:art-extract` renders every square and facing of the picked row's screens offline (`art-console.ts` `nesViewPicture`, now tooling only) into deduplicated sheets under gitignored `public/assets/mm1-on-mm2/art/`; `view.ts` reads them (`art-assets.ts`), MM1 EGA without them |
| G5 | **retired 2026-12-13** (A1) (was `view.ts` `EurViewer` / `JpViewer`, `tools/mm2/snes/eurview.ts`, `jpview.ts`, 65816) | SNES first-person views (EUR, JP) | SNES view art pick | - | `__tests__/art-assets.test.ts` | done: extracted like G4 (every pose of the row's screens on the built world's map); each screen's frames carry the FNV-1a of the map slice they were drawn on, a world with another map draws MM1 EGA |
| G6 | **retired 2026-12-13** (A1) (was `art-pictures.ts` `jpMonsterPicture` -> `tools/mm2/snes/jppictures.ts` 65816 `CPU`) | JP picture decoder | JP monster pictures | - | `__tests__/art-assets.test.ts` | done: extracted to one PNG per picked value (the NES monster pictures too, though `nes/pictures.ts` is plain TypeScript: other platforms' art is never decoded at load, user decision 2026-12-08); `jpcodec.ts` not used at run time |

### MM1 (`tools/mm1/remake/`)

| id | Site | Routine | For the player | How often | Pinned by | Size / risk |
|---|---|---|---|---|---|---|
| X1 | `engine.ts` `script` / `scriptRun` -> `rtRun` (runtime.ts:411, terminals `TERMINALS_V6`) | from `stclr` 0x11D3 / `inwait` 0x4CDC: overlay special-cell handlers (598 + 11 gated), shops, temple, tavern, training, food, statues, inn + main menu, chest `search` 0x3740 / trap 0x3749, encounter 0x2F87, greeting, `combat` 0x9736 + round driver, `victory` / `runcomb`, `alldead` 0x6555, creation 0x530C, view all 0x5CC6, `loadnext` 0x509D + `loadmaze` 0xD35, the screens they draw (`plot`, `getshape`, `ph2`... inside those runs) and `wait_` 0x4582 (RNG reseed per key) | nearly the whole game outside movement; **narrowed 2026-12-08 (P2 first subset):** an arrival runs `draw` 0xF45 up to `stclr` as a port (`Scr.draw`, with `plot`, `getod`, `setgraph` / `to_ega`, `scrn`) and hands the image run the registers at `stclr`; **narrowed 2026-12-08 (P3 control flow):** the encounter, greeting, combat set-up, round driver, victory and run-away are the TypeScript battle driver, the image stops at `encounter` 0x2F87; the screen loads the engine itself makes run `loadtype` / the message / `resfrinn` as ports (X2, X3); **narrowed again 2026-12-08 (P2 rest, P3 battle screen):** inside every X1 run the screen routines of `screen-ports.ts` `PORTS` are ports (`installScreenPorts`, `RtOpts.ports`: registers, flags and instruction counts as the routines leave them); the image still runs the control flow, the rules and a few screen routines not yet ported (`backview`, `namestxt`, `btmview`, `escbtm`, `notparty`); **narrowed 2026-12-08 (P4 first piece):** the party's death `alldead` 0x6555 (screen, `loadgo`, `dosound(4)`, the Enter loop, the tail up to `gostart` 0x5202) is TypeScript (`remake/dead.ts`; the run stops at 0x6555, `RtOpts.deadStop`), the main menu that follows is still the image run; **narrowed 2026-12-12 (P4 second piece):** `wait_` 0x4582 with its reseed, `chkall` 0x50E3, the `inwait` 0x4CDC dispatch, `volume` 0x49F2, `searchit` 0x4A28 (up to the chest flow), `quickr` 0x6649 + its key loop 0x4D0D and every key the dispatch does not take are TypeScript (`remake/mainloop.ts`; ported key waits 0x4A1C / 0x4D10 are engine state; the battle driver's `wait_` count is the listing's). **narrowed 2026-12-12 (P4 third piece):** movement (`mforward` 0x4D7E, back, the turns, refusals, the wandering roll, edges up to `loadnext`), rest 0x6EE5 (to the ambush; recovery, ageing, the hang), bash 0x4BE4 and unlock 0x4A6C (to the door trap), order 0x4774, protect 0x48C0 and the character sheet `viewmo` 0x6E40 / `viewch` 0x6A2D with its key wait 0x6E49 and quick reference 0x6EB2 are TypeScript (`remake/explore-keys.ts`, `remake/sheet.ts`); a run the image refuses restores the state before the key on both paths. **narrowed 2026-12-12 (P4 fourth piece):** the sheet's item commands are TypeScript (`remake/sheet-items.ts`): discard 0x7428, gather 0x74BC, share 0x7763, equip 0x7A67, remove 0x7E7B, trade 0x8027 with the member pick 0x82E4 and the typed amount 0x84A9 / 0x84E9 (waits inside subroutines keep their return addresses, `EventRun.mlRet`), use 0x8619 and cast 0x8794 up to the spell handler's call, `backview` 0x74B6 and `btmview` / `namestxt`. **narrowed 2026-12-12 (P4 fifth piece):** the battle's sub-run from 0x980C is TypeScript (`remake/battle-sub.ts`: the dispatch with the music restore 0xA22C, the sheets 1-6 at 0xC1F1, the quick reference 0xC19E, protect inside `call protect`, use 0xC651 into the driver's cast tails); Ctrl+A is the round driver's; the battle driver runs no image sub-run. **narrowed 2026-12-12 (P4 sixth piece):** `stclr` 0x11D3 outside a special cell, `encountr` 0x45FD (after a step, `pblanks` or rest's ambush, straight to the battle driver) and the door trap 0x3749 with its effect 0x3D65 are TypeScript (`remake/arrival.ts`). **narrowed 2026-12-12 (P4 seventh piece):** the main menu `gostart` 0x5202 and view all 0x5CC6 (list, sheet `notparty`, rename, delete, the roster file) are TypeScript (`remake/menu.ts`), entered from the death screen and a new game. **narrowed 2026-12-12 (P4 eighth piece):** the inn `town` 0x6036 (roster list, Ctrl+letter add / drop, a record's sheet, X out with the start square) and `innoone` 0x60BD (`remake/inn.ts`), character creation 0x530C (rolls, class / race / alignment / sex, the name line, the record saved; `remake/create.ts`), `loadnext` 0x509D and `loadmaze` 0xD35 with the overlay's entry stub as a checked effect (`remake/load.ts`) are TypeScript; their Esc goes to `menu.ts`; an image run that reaches `town` (an inn cell's `retfmaze`) or `gostart` 0x511C stops there and the engine continues in TypeScript with its registers (`RtOpts.menuStop`). **narrowed 2026-12-12 (P4 ninth to eleventh pieces):** the chest flow `search` 0x3740 (menu, force / disarm / detect with the member pick, `divide`, `open` with gold, gems and items, the trap through `trapEffect`, `leave`; `remake/chest.ts`), every spell handler a cast outside combat reaches from `call di` 0x8A35 (heal, protections, light, food, cures, raise / age / rejuvenate, dispel, rest, surface, town portal, astral and teleport with their key waits, detect magic, location, through the wall, recharge, duplicate, and the shared ends 0x971F / 0x9709; `remake/cast.ts`) and the town services the special-cell handlers call (training 0x1B08, food 0x1DF3, temple 0x1F2D, blacksmith 0x2196, tavern 0x2544, statue 0x276C with their helpers; the image run stops at a service's entry, `runtime.ts` `SERVICES`, and `remake/services.ts` continues with its registers to `draw`) are TypeScript. **narrowed 2026-12-12 (P5, user decision: generated TypeScript, committed, data read at load):** the special-cell dispatcher and 501 of the 589 handlers the generator walks are generated TypeScript (`remake/gen-handlers.ts`, run by hand -> `remake/handlers/<NAME>.ts`, runtime `remake/ovr-rt.ts`): control flow, code offsets and instruction counts only; every operand, text and table is read at run time from the loaded overlay; `special` 0xD2E and overlay key waits enter it, the miss path is generated in 35 of 54 overlays. Census (counts; per handler in generated/ only): 616 table entries in 54 overlays: 501 graded (every segment reached, every script equal to the image run), 88 generated but not graded (a segment not reached by the bounded search, or 2 in one handler with a death-step difference), 18 gate (7 gate entries + 11 handlers whose code reaches gate code), 4 helper not stood in for (`mykbhit`), 5 table junk outside the overlay; DEMON's overlay has no table. **narrowed 2026-12-13 (P5 second pass):** `mykbhit` 0x306 is stood in for (the `wait_` keyboard model), the 11 handlers that reach gate code are generated up to the gate (`GATE_EXITS`: the run goes on in the image at the gate's address with the CPU state, the gate's code never fetched), a wider search (pokes from traced compares, RNG seeds over 32 bits, poll counts) and the death-after-refused-step order fix: 598 of 604 walked handlers graded and generated, miss path in 44 of 54 overlays. **narrowed 2026-12-13 (P5 third pass):** the explorer's phase 3 (every miss cell and facing, veteran and full-backpack party states, party-wide pokes, sites from position compares, the RNG at the arrival steered by a linear solve over its shift register, every poll count at a key, range keys) reached the 6 handlers and 10 miss paths the second pass left: 603 of 604 walked handlers graded and generated, miss path in 54 of 54 overlays; the 604th (PP4) is a dead table entry (facing mask 0, nothing writes the mask table or jumps there), which neither path can run. **Still X1 after that:** `special` 0xD2E for the 7 gate entries (their code, and what follows a gate exit) and DEMON's overlay, by reference, never decoded, with `wait_` and the MM.EXE helpers called inside those runs up to a service's entry, `draw`, `loadnext` or `wait1` | the gate routines (7 entries) and DEMON's overlay, by reference (the rule's user decision: never decoded or ported) | `rtcell`, `rtinn`, `rtbattle`, `rtview`, `rtscreen`, `rtdead`, `rtexplore`, `rtname`, `rtgate`, `rttrap` units; `battle-image.test.ts`, `world-image.test.ts`, `rt-replay.ts`; ports exist for rounds/combat (`round.ts`), spells, world, events model in the m1m2 translator | low: only the gates and DEMON remain (by reference, by design); the rest of the overlays is generated TypeScript |
| X2 | **retired 2026-12-08** (P1) | `loadtype` 0x4639 with `getshape` 0x128C (`uncomp`, `nextwall`, the colour table 0x1423, the plane split) | the view's wall art per screen | per screen entry | `rtscreen`; `__tests__/screen-port.test.ts` (every MAZEDATA screen with the real WALLPIX.DTA, whole DS / CS / video and instruction count equal; whole runs) | done: `tools/mm1/screen.ts` `Scr.loadtype`, called by `engine.ts` `enter` |
| X3 | **retired 2026-12-08** (P1) | `loadnext` message 0x50AF + `resfrinn` 0x45EB (`clrp2`, `pcomand` with `buildega`, `pnames2`) | the exit message and bottom rows | per screen exit / new game / inn exit | `rtview5`, `rtexplore` whole runs with the ports in place; port vs image on every screen | done: `Scr.loadMsg`, `Scr.resfrinn` (`engine.ts` `loadNext`, `resfrinn`) |
| X4 (retired 2026-12-08) | was `sound.ts` (`new X86` with `X86Timer`); now `sound-image.ts`, tests and the extractor only | `dosound` 0x1AD6, `noises` 0x1AB3, `Sound_` 0x187A, `Noteoff_` 0x197B, INT 8 0x18ED | PC-speaker sound | per sound | `units_sound.py` `sound` / `sndretail`; `sound-clips.test.ts` (clip path vs the player in the engine) | done (P6): the ten sounds are fixed tables, recorded once by `npm run mm1:sound` to `public/assets/mm1/dosega/sound/NNN.wav` + `index.json`; `ClipSink` models the waits from the index durations |
| X5 | **retired 2026-12-08** (P1) | `egaSetup` 0x4D0 (`egainit`, `buildega`, the line tables) and `startUp` 0x19C2..0x1A66 | set-up | once per load / new game | `screen-port.test.ts`: whole DS and CS equal to the image runs on the user's MM.EXE | done: `tools/mm1/screen.ts` `egaSetup` / `startUp` compute the tables from the image's own data with the routines' arithmetic; `image.ts` no longer imports `x86.ts` |
| X6 | **closed 2026-12-08: not a run-time use** | `delay-clock.ts` (`mach_set_` 0x61A arithmetic) | delays | once | `delay-clock.test.ts` runs the interpreter as oracle only | `delay-clock.ts` imports nothing; the guard `tools/mm1/remake/runtime-guard.test.ts` checks it reaches no interpreter module |

## Replacement plan

Exit criteria for every phase: (a) the port reproduces every committed and generated vector of the routine
(read/write footprint, and pictures where the vectors hold them), (b) null controls (a perturbed port fails),
(c) the run-time path no longer imports the interpreter (`grep` of the shell's import graph, extend
`tools/mm1-on-mm2/__tests__/play-audit.test.ts`'s graph guard with an interpreter list), (d) a browser pass of the
affected screens (the browser audit routine), (e) saves from before load.

### MM2 (first)

- **M1 drop the ported fallbacks (S). Done 2026-12-08.** R3 `retreat`: use `rules16` always. R2: make `numline.ts` the run-time
  reader (`numline` vectors). R6 state half is already `partyLost`; R6 picture joins M2. Exit: R2/R3 gone.
- **M2 text/window layer port (M). R6-R8 done 2026-12-08:** the layer is `tools/mm-classic/mm2/textscreen.ts` (already harness-verified through the `uiscreen`, front-end, battle-menu and sheet units) plus `tools/mm2/remake/lines.ts` (state from the game's memory, cells to `GfxOp`s); the `pic*` / `exp*` screens go with M3 / M4. One TS port of the game's window and text routines as the screens use them
  (the layer `rules17.py` keeps real: text at the str.dat level, window boxes, the fill-pen rule of §23),
  producing the same `GfxOp` cell pictures. Vectors: the both-page hashes `rules17` records at every key wait
  plus `rules20` game-over. Then R6, R7, R8 draw through it. Exit: R6-R8 gone.
- **M3 explore commands (M, the state-bearing one).** Port each `exp*` routine (sheet 0x907A and its
  trade/use/cast/equip follow-ups, C D E M Q, digit) as a resumable TS state machine with named waits, its
  drawing through M2. Item reads go through rules-mem `itemRecAt` (retires R10 for these sites). R9 disappears
  because the port reports its wait site. Vectors: `rules17` `exp*`, `rules19` `exptrade`, sheet waits.
  Exit: R1, R9 gone; the remaster's `plan:` steps still byte-equal (remaster tests).
  **Part 1 done 2026-12-08:** the text layer as a port over the game's memory (`tools/mm2/textlayer.ts`: window /
  pixel-window records, pens, page word, rastport pointer written as the game writes them, so the `exp*` footprints
  match), C and E as ports (`explore.ts`, 600 vectors equal incl. pictures; engine parity `remake/explore-port.test.ts`),
  R9 retired (sites recorded by the engine). The explore vectors stub CODE+0x3D8C whole (a key reader), so the port's
  cursor key draws nothing either.
  **Part 2 done 2026-12-08:** D (dismiss CODE+0x141F4) runs as a port with the cleanup CODE+0x171AC (encounter off 0x3266 -> 0x23C8C and the picture
  reload 0x5080 in the cases the engine's memory reaches: nothing to free, nothing freed; other cases throw, never guessed), the status line 0x560A
  and the party lines: 300 `expdismiss` vectors equal (footprint, D0, pictures), engine parity with hirelings and a mid-command save
  (`remake/explore-port.test.ts`). The sheet's last redraw, the protection panel CODE+0x5E28 with the mini map 0x1E74 / 0x1D9A / 0x21D80, is ported and
  equal on 400 new whole-routine vectors (`rules_oracle/rules21.py` `exppanel`: the mini map real, synthetic map pages, tile table, handle and calendar;
  null control), not yet called at run time. Left: the sheet 0x8C8A with E/R/D/T/S/G/C/U, the spell picker and casts, the trade's reader over the memory
  layer (then `expsheet` / `exptrade` parity), M (with M5).
  **Part 3 done 2026-12-08:** the character sheet CODE+0x907A -> 0x8C8A runs as a port (`tools/mm2/sheet.ts`): the quick reference, the commands C D E
  G R S T U with their waits named (`ctx`), the message line 0xE238, the typed reader CODE+0x3EE0 over the memory layer (`typedNumberX`, the line held for
  `view().command.amount`), the spell book 0x6732 / page 0x65FA, the picker 0x79C6 with the gates' message 0x64F8, the cast window and close 0xCBD2,
  the charge 0x6DC6, the moved-party tail (map loader host call / rules10 `mapCross`) and the right panel 0x5E28. State halves reuse rules9 / rules15 /
  rules4 / rules3 / rules.ts / rules6 ports; item records through `itemRecAt` with the flags byte of `ITEM_SITES`. All 299 `expsheet` and 381 `exptrade`
  vectors equal (footprint, writes, keys, calls, both pages at every wait and at the end, D0; null controls); engine parity key by key over trade
  (amounts, items, a full pack), equip (cursed, refused, fitting), remove, drop, use (stat, spell, no charges), share, gather and 14 casts; a mid-amount
  save restores. `SHEET_SITES` retired (`sheet-wait.ts` reads the named waits). Not ported: the non-combat dispatcher CODE+0xCD90 and its handlers,
  handed by the port to the interpreter on the same memory and pages (`screenrun.ts` `runSub`, from engine.ts only): R1 now = M + CD90.
  **Part 4 done 2026-12-08:** the non-combat spell dispatcher CODE+0xCD90 and its 41 handlers run as a port (`tools/mm2/ncspells.ts`): the confirm CCE8, member
  pick CC18 (the prompt's patched size digit), item pick B56E, heal CA58, 'done' CADE, 'failed' CB52 (sound 9), the cast window's close CBD2 and the handlers' own
  text (Detect Magic, Lloyd's Beacon, Fly, Teleport, Town Portal); the state follows the rules4 / rules5 derivations. New oracle unit `rules_oracle/rules22.py`:
  `expspell` (CD90 alone, 3,000 vectors) and `expcast` (the cast CODE+0x6E08 around it, 1,500), synthetic world bytes and tables (Fly, Nature's Gate, Detect
  Magic cells, level bases), the M screen a logged host call: all equal (strict reads, writes, keys, calls, both pages at every wait and at the end; D0 not
  recorded, no caller reads it), null controls, state equal to rules4 / rules5 on every expspell vector; engine parity over 126 casts reaching all 41 handlers, and casts saved at the confirm and inside a spell's question restore and finish the same (committed subsets 72 / 30). Location's M screen is the one call the port hands to the interpreter (R1 = M).
  Found on the way (2026-12-08): the engine's start without the front end (`?front=0`) left the pop-up pens A4-31308 / -31312 at the DATA hunk's
  front-end pair (0x0E / 0x08, black in the areas' palettes), so every pop-up of play showed as a black box; the front end sets 0x16 / 0x12 (OVL+0xF02).
  `front.ts` `playPens` now runs on that start too, and restore repairs such saves (`remake/play-pens.test.ts`).
- **M4 service screens (M). Done 2026-12-08:** the 21 service routines ported whole with their drawing (`services.ts`, `svc-*.ts`; `pic*` vectors all equal, engine parity key by key), R4 and R10 retired; the cleanup's view redraw stays R5. Plan text: Port the `pic*` drawing over the existing service state ports. Exit: R4 gone;
  `ITEM_SITES` unused at run time (R10 gone; the hooks stay for oracle runs).
- **M5 3D view (M). Done 2026-12-08:** the view redraw CODE+0x53A0 and its composers are the port `tools/mm2/viewdraw.ts`; M CODE+0x223A with the full
  redraw CODE+0x5436 is `tools/mm2/automap.ts`. New oracle unit `rules_oracle/rules23.py`: `viewsweep` (every square / facing / light / night of the
  user's maps, 122,880 redraws, generated/ only), `viewmap` (synthetic maps, the game's own view cells; committed subset), `expmap` (M with marks;
  committed subset); the WritePixel glue CODE+0x2584A is stubbed (the night sky; unstubbed before, so night views stopped on the interpreter). R1 and R5
  retired; `runtime-guard.test.ts` `ALLOWED` is empty. Exit met: the mm-classic view and remaster frame paint the same blits as before (engine parity
  against the routine on every step of walks).
- Stays oracle-only (done 2026-12-08): `m68k.ts`, `cpu.ts`, `screenrun.ts` are test modules (port-vs-routine parity tests, `polish.test.ts`'s
  encounter box); nothing reachable from the shell imports them.

### MM1-on-MM2

- Depends on MM2 M3-M5 (G2, G3 follow them; the item page needs the M3/M4 ports to read `itemRecAt`).
- **A1 art extras as extracted assets (S).** User decision 2026-12-08: art is extracted by tooling, not at
  load. An extractor (`npm run m1m2:art-extract`, run by the user over their own ROMs) renders the reviewed
  rows' NES / SNES / JP pictures and views for every needed square/facing with the existing renderers and
  writes PNGs + an index to gitignored `public/assets/mm1-on-mm2/art/`; `view.ts` only loads those files
  (absent = MM1 EGA fallback). The console boot stays in tooling (extractor, art-review tool). Exit: G4-G6 not reachable from the play path. Alternative: the
  `nes/view.ts` / `pictures.ts` decoders are already ports; use them where equal.
  **Done 2026-12-13.** `npm run m1m2:art-extract` (`tools/mm1-on-mm2/art-extract.ts` + `art-extract-lib.ts`, bundled by esbuild and run with node) renders
  every reviewed NES / JP / EUR pick: monster pictures one PNG each, views for **every** square and facing of every screen of the picked area row,
  deduplicated by their pixels into 64-frame sheets, with `index.json` (`art-assets.ts`); `--all` takes every candidate. No geometry key is assumed (see
  design.md A1 note: a key would need a proof the renderers' output depends only on it, which their address arithmetic on x / y does not give cheaply;
  exhaustive rendering is affordable: NES ~1 ms, EUR ~23 ms, JP ~75 ms a pose). The console renderers moved to the tooling module `art-console.ts`;
  `view.ts` loads the files only, MM1 EGA for a missing file. The decoders were not used at run time (user decision: no other platform's art decoded at
  load). Guard `tools/mm1-on-mm2/__tests__/art-assets.test.ts`: the mode's shell entry reaches no CPU core but through `gate-run.ts` (G1) and no module of
  `tools/mm1/nes/`, `tools/mm2/snes/` or the art tooling.
- **A2 gates (M, high risk).** Port the 11 gate handlers into the translator (`m1m2-lift-rest` gate part):
  comparison against a hash of the expected input held at load from the user's overlay, never a plain answer;
  vectors: `rtgate` wrong paths plus a synthetic right path built from a made-up word in a synthetic overlay.
  Exit: G1 gone; DEMON (`m1m2-demon`) included or listed.
- Stays oracle-only: the x86 differential (`translate/diff.ts`), the balance sims.

### MM1 (the big one)

Order by frequency and by what is already ported:

- **P1 set-up and leaves (S). Done 2026-12-08.** X5 (`egaSetup`, `startUp`) as computed tables; X6 closed (not a use). X3 `loadnext`
  message and `resfrinn`, X2 `loadtype` with a `getshape` port. Guard: `tools/mm1/remake/runtime-guard.test.ts` (allowed: `runtime.ts` X1,
  `tools/mm1-on-mm2/gate-run.ts` G1 (X4 retired); the list may only shrink).
- **P2 EGA drawing layer (M-L). Done 2026-12-08 but `backview`.** `tools/mm1/screen.ts` ports `draw` 0xF45 (view from WALLPIX via
  `getshape`/`plot`), the text layer (`puts` with its nine writers, `ph1`/`ph2`/`ph3` and their one-character forms, `ptext`, `cout`, `pdec`),
  the clears (`clrp1`/`clrp2`/`clrp12`, `clrall7`/`clrall72`, `clrbtm2`, `clr1719b`, `clr40`, `clr13to19`, `clrtext4`/`clr2024`, `clear7`), `home`,
  `outline`, `settext`/`colorset`, `setgraph`/`to_ega`, `scrn`, `pnames`/`pnames2`, `pcomand`/`buildega`, the pictures `monstpix` 0xDC1C,
  `treaspix` 0xDC19, `loadcas` 0xDC16 (`readpix_` + `uncomp` + the row copy + the EGA split) over `video.ts`. Registers and flags at return are
  modelled for every port. Checks: each alone on `rtscreen`; **every call** of every port in the first 150 vectors of `rtbattle`, `rtview`,
  `rtview5`, `rtdead`, `rtexplore`, `rtname`, `rtgate`, `rttrap` (registers, flags, instruction count against the routine run from the image:
  `__tests__/port-regs.test.ts`, null control: a count one off); and all ports substituted at once in every whole recorded run, strictly equal
  (`__tests__/screen-port.test.ts`). The engine installs the ports in its X1 runs (`RtOpts.ports`, their counts on the run's clock and sound
  timer, `delay`'s `machdelay` through the run's own stub for frames and sound), with an engine-level parity test against the image path
  (`tools/mm1/remake/port-parity.test.ts`). `monstpix` also replaces MM1-on-MM2's picture run (`art-pictures.ts` no longer calls `rtRun`).
  Left: `backview` 0x74B6 (`mov al, [0x2686]; jmp viewmo`: the character sheet and its key loop, which belongs to P4).
- **P3 battle (M). Done 2026-12-08 (battle screen, then control flow).** The screen routines are ports (above). The control flow is one resumable
  TypeScript driver, `tools/mm1/remake/battle-driver.ts`: `encounter` 0x2F87 (`encGen`, the greeting, `Surprise`), the `monstpix` / `machdelay`
  steps, `combat` 0x9736 (`combatInit`), the round driver (`CombatLoop`: option menus, target and spell prompts, cast / use / run), `victory` /
  `runcomb` and the `resorlp2` redraw, all over the verified rule ports (`rules.ts`, `round.ts`, `spells.ts`, `after.ts`) and the screen ports. The rule
  ports' screen / sound / timing calls are dispatched live (`tools/mm1/live.ts`: `newCalls` lists run each call at once through the driver's `Host`,
  `hint` carries registers without changing the logged calls, so every vector is unchanged). A driver state is a snapshot at a unit start (the
  encounter, one member's command) plus the keys and polls since; each key reruns the unit and only the output after the last `wait_` is kept
  (save / restore needs nothing more). Key waits and keys equal the image's. **Sound clock decision:** the rule ports do not count instructions; the
  driver charges each gap between two screen / sound / key calls a documented median measured on image runs (`battle-costs.ts`, regenerated by
  `battle-costs-tool.ts`, integers only), `wait_` by its arithmetic, and the screen ports by their exact counts. A sound starts at the first timer
  tick after the clock, so an error only matters at a tick boundary; the engine parity test pins clips, frames and events against the image path (the
  clock itself differs by a few thousand instructions, under half a tick, not asserted). Not driver code: the game's own code (X1 sub-run from 0x980C,
  handed back at the round's entries 0x9799 / 0x9809 / 0xC5E1 / 0xC7C4) still runs the command keys that open a character sheet or the protect
  screen, quick reference, Ctrl+A and the use-item sheet (`viewch`); the death screen `alldead` 0x6555 stays an image run. `mm1Oracle.image` keeps the whole
  image path for parity. Tests: `remake/battle-driver.test.ts` (seeded walks, a lost battle, save mid-battle, null control), `battle.test.ts` census
  (24 encounters, won / ran / dead), `battle-image.test.ts`, `rtbattle`, `rtdead`.
- **P4 main loop and town (M). First piece done 2026-12-08: `alldead`** (`remake/dead.ts`, `dead.test.ts`: junk keys / Enter / save at the death screen equal the image path event for event, memory, video, frames, view and the sound clock offset; the start's charge equals the image's from the same save). **Second piece done 2026-12-12:** `wait_` + reseed, `chkall`, the `inwait` dispatch, volume, search (to the chest flow), quick reference and its key loop (`remake/mainloop.ts`, `mainloop.test.ts`: the same bar, the clock offset constant per command; one instruction off fails it). Rest open (`rt-port-mm1-mainloop`): the other `inwait` commands (movement, rest, bash, unlock, order, protect, view character), inn, main menu, creation,
  view-all, shops/temple/tavern/training/food (ports in `world.ts` and pass-5 modules cover the rules).
  Vectors: `rtexplore`, `rtname`, `rtinn`, `rtcell`.
- **P5 overlay handlers (L). Under way 2026-12-12 (user decision: generated TypeScript, committed, data read at load).** `remake/gen-handlers.ts`
  (by hand; decoder `x86-decode.ts`, gate refusal by address `gates.ts`) writes one `handlers/<NAME>.ts` per overlay: a `switch` over code offsets with
  `$.n(offset, count)` per straight segment and calls into `remake/ovr-rt.ts` (the CPU state, flags as x86.ts models them, MM.EXE helpers as the existing
  ports: `stanp`, `erase`, `random`, `noises`, screen ports, `getinfo`, `loadgo` / `retfmaze` into the inn, `resgrph`, and stops at `wait_` / `draw` /
  `wait1` / `inwait` / `encountr` / `loadnext` / the services). Guard `handlers.test.ts` `literals` (syntax tree: no strings; numbers only code offsets in
  their positions, helper entries, counts and register / op / condition indices; null controls). Grading (`grade-handlers.ts`, a tsx script by hand, ~60 min, writes generated/):
  `ovr-explore.ts` searches key scripts per cell and facing (keys read off the compares after each wait, 3 seeds, 3 party states, a tour of the other
  cells, revisits; then pokes read off traced compares, seeds over the RNG's 32 bits, poll counts) and compares each with the image run at `play`'s bar; a
  fight a handler starts is compared up to its start. 2026-12-13: 598 of 604 walked handlers graded and committed, miss path in 44 of 54; `mykbhit` stood in
  for; handlers that reach gate code stop at a gate exit (the image runs the gate from there); the 7 gate entries and DEMON stay by reference (X1).
  Third pass (2026-12-13, phase 3 of the search: RNG steering, veteran / full-backpack parties, party-wide pokes, position sites, poll counts, range keys):
  603 of 604 graded (the last a dead table entry), miss path in 54 of 54; X1 = the gates and DEMON only.
- **P6 sound (M).** Port the speaker player and INT 8 against `units_sound.py` vectors (synthetic tables whole,
  retail as hashes), keeping the hyp clock model as named constants.
- Stays oracle-only: `x86.ts`, `runtime.ts` (as the replay used by tests), Unicorn units.

## Exceptions currently in force

All rows above not marked retired or closed (MM1-on-MM2 G1, MM1 X1; MM2 has none left) are temporary exceptions under the rule, with the TODO
ids `rt-port-mm2-*` (`docs/mm2/TODO.md`), `rt-port-m1m2-*` (`docs/mm1-on-mm2/TODO.md`) and `rt-port-mm1-*`
(`docs/mm1/TODO.md`). Justification common to all: each was added before the rule (2026-12-08) to show the game's
own screens with the verified behaviour while the ports were missing; each is pinned by vectors.

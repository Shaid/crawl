# MM1 — open work

**MAZEDATA.DTA is SOLVED** (55/55 screens, byte-exact vs Vairn's independent
decoder and the disk file). **WALLPIX.DTA + MONPIX.DTA are SOLVED** (18 wall
sets / 216 frustum slices + 76 monster portraits, 94/94 entries 0-remainder,
ported from ScummVM's mm1 engine — an earlier `.DTA` container off-by-one
undercounted both files by one entry each, silently dropping WALLPIX entry
17 and MONPIX entry 75 (the aquatic-monster portrait); fixed in `dta.py`).
**ROSTER.DTA + SCREEN0-9 are SOLVED**
(18 starter characters, 10 title screens); **MM.RSM documented** as the
overlay-loader symbol table (412 symbols — an earlier scan bug undercounted
this at 22 by desyncing past each symbol's address field; address encoding
still open);
**GACARD.DTA documented** as copy-protection state (1 byte). **ITEM and
MONSTER tables are SOLVED** (MM.EXE +0x19B2A 255×24 and +0x1B312 195×32,
byte-exact 255/255 and 195/195 vs ScummVM's transcription); **spells are
documented** (no binary table — code + string pool). **`.OVR` overlays:
container/selection-fields/text SOLVED**, and the **data-segment header +
script behavior are now SOLVED too** (55/55 size invariant, 387 text
strings extracted, wall entries match Vairn doc 24 byte-for-byte; the
data-segment field table and the special-cell dispatch mechanism — door
checks, exits, flag-gated encounters, generic encounter fallback — are
confirmed byte-exact against ScummVM's `maps/map.h` `DataOffset` enum and
`mapNN.cpp` per-map classes, with the `.OVR`→`mapNN.cpp` mapping solved
for all 55 files via the literal slug string in each map constructor). The
overlay **code is now executed** in the Unicorn harness (rules pass 4: dispatcher, handlers, per-map event table `ovr-events.json`; see `game-rules.md` § 5) — behaviour is derived from the game's own bytes, not from ScummVM. See
`docs/mm1/dosega/data-structure.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| mm1-ovr-code | open (event table 94.6 % covered since 2026-11-26; 29 of 628 handlers keep unreached code) | Reach the remaining gated handler paths (AREAE1 f53d, AREAE2 f5F4, AREAC4 f586, CAVE8 f4E3, AREAE4 f607, WHITEW f767 ...: per-handler constraint solving, section 6.6; the old 100 %-unreached handlers were a harness stub bug, now fixed) and harness the terminal screens' own code (`statue` 0x276C, `loadnext` chain 0x509D, `getinfo` 0x46CB CLOSED 2026-11-26 section 6.3; `encounter` wrapper 0x2F87 still open) | game-rules.md § 5.1-5.2; `rules_oracle/ovr_events.py`, `export-events.ts` | 2026-11-26 game-re |
| mm1-rules-world | open (town services, trap effect, bit-7 question closed; skills / chest flow / class sites remain) | Thievery/skills (CLOSED 2026-11-26: the only skill byte +0x6C is read by pick-lock and the chest, sections 6.1/6.5), class-dependent sites CLOSED (`equip` / `poption` run whole, `frommiss` was never a class site: section 6.2), `statue` / `gatgold` CLOSED (6.3, 6.5); remaining: trap-effect variants outside the chest, food outside rest | game-rules.md § 5.3-5.5 | 2026-11-26 game-re |
| mm1-live-capture | open | DOSBox screenshot of real walls/monsters/title screens as a stronger visual oracle than the structural checks (no DOSBox in this environment yet) | data-structure.md § "Still open" | 2026-08-14 game-re |
| mm1-drawscene-port | open | Reimplement the MM1 scene drawing from the game's own data (do NOT port ScummVM `GameView::drawScene`, which is GPL; use it only as a behaviour reference; observed layout: ARR1..ARR19: left x 0/32/72/96, front x 32/72/96/112, neighbour walls as crops of the front tile, nothing drawn when dark) to replace the borrowed MM2 frustum geometry for MM1 | `docs/mm1/audit-2026-11-13.md` finding 5; `docs/walker-mm.md` | 2026-11-18 game-re |
| mm1-start-nontown | **closed 2026-12-04** | One start square per non-town screen, derived from the harness event table (the arrivals teleports / stairs / exits make, ranked by distinct sources; wild handlers left out): 46 screens; 9 reached only across an edge keep the map entry | `tools/mm1/starts.ts`, `__tests__/starts.test.ts`; `remake-plan.md` round 5 | 2026-11-18 game-re |
| mm1-combat-loop | **closed 2026-12-04** | Harness the whole battle round driver | `game-rules.md` § 7; `round.ts`, `rules_oracle/units_loop.py` (400 + 1000 vectors, 10 null controls) | 2026-12-04 remake round 1 |
| mm1-party-memory | **closed 2026-12-04** | Where the party lives in play; what a screen change resets | `data-structure.md` "Party and roster memory in play" (code grade; Algary start corrected to (14,13)) | 2026-12-04 remake round 1 |
| mm1-x86-runtime | **closed 2026-12-04** | `x86.ts` image-fetch mode (decoder lengths, `X86Unsupported`); every recorded code vector replays from the image; `rtcell` / `rtinn` record whole runs with the engine stub set (400 + 400, null controls); census of all 2204 dispatched cells: 0 unmodelled | `game-rules.md` § 8.1-8.2; `remake/runtime.ts`, `__tests__/runtime.test.ts` | 2026-12-04 remake round 2 |
| mm1-remake-events | **closed 2026-12-04** | Special cells run from the image (`stclr` -> dispatcher -> handler -> services / statue / inn), keys replayed from snapshots; terminals to the engine; DEMON gate refused | `remake-plan.md` round 2; `game-rules.md` § 8.2, 8.5 | 2026-12-04 remake round 2 |
| mm1-remake-chest | **closed 2026-12-04** | No chest screen after a battle: Search (`searchit` 0x4A28) enters 0x3740; `resorlp2` jumps to `draw`; running (`runcomb`) loses the chest | `game-rules.md` § 8.4 | 2026-12-04 remake round 2 |
| mm1-remake-explore-keys | **closed 2026-12-04** | Every explore key other than the arrows and R / S / B runs the game's `inwait` 0x4CDC from the image (Q, O, P, V, U, C, digits -> the character sheet and its commands); the drawn command list is clickable | `remake-plan.md` round 3; `game-rules.md` § 9.3 | 2026-12-04 remake round 3 |
| mm1-remake-create | **closed 2026-12-04** | The main menu's create 0x530C (and view-all 0x5CC6) run from the image; the rolls and the commit are the harness-verified routines in place. Needed the start-up state (`start_` sets the RNG retry count DS:0x3BD3 = 4) | `remake-plan.md` round 3; `game-rules.md` § 9.1 | 2026-12-04 remake round 3 |
| mm1-runtime-puts | **closed 2026-12-04** | `puts` and every screen routine the engine runs (printers, clears, frame, party lines, command list, character sheet, `setgraph`, `draw` with the view) harness-verified with video memory mapped (`rtscreen` 800 vectors, 100 committed; strict DS footprint, ports, plane / back-buffer hashes; 2 null controls) | `game-rules.md` § 9.2; `rules_oracle/units_screen.py`, `__tests__/screen.test.ts` | 2026-12-04 remake round 3 |
| mm1-remake-view | **closed 2026-12-04** | The picture is the game's own EGA screen drawn by its code at run time (view from WALLPIX.DTA through `getshape` / `plot`; `readpix_` is the engine's file layer, code); `tools/mm-classic/mm1/` adapter + presenter + `viewFactory`; text HUD behind `?hud=1` | `remake-plan.md` round 3; `game-rules.md` § 9.3 | 2026-12-04 remake round 3 |
| mm1-remake-battle-screen | **closed 2026-12-04** | The encounter and the battle run from the image with video (`encounter` 0x2F87 -> greeting with `monstpix` -> `combat` -> round driver -> `victory` / `runcomb` -> `draw`): the game draws them. Every `combatloop` / `combatinit` / `encgen` / `victory` / `surprise` vector replays strictly from the image | `game-rules.md` § 10.1, 10.4; `__tests__/battle-image.test.ts`, `remake/battle.test.ts` | 2026-12-04 remake round 4 |
| mm1-remake-rtview | **closed 2026-12-04** | `rtbattle` / `rtview` (units_battle.py, 160 + 200, 16 + 40 committed): whole encounter / battle runs and the engine's `draw` / `inwait` compositions recorded under Unicorn with video and the engine's stub set, replayed strictly; 3 null controls | `game-rules.md` § 10.3; `__tests__/rtbattle.test.ts` | 2026-12-04 remake round 4 |
| mm1-loop-display-scratch | **closed 2026-12-04** | Census of 250 battles with the display routines running: same stop and same memory as `CombatLoop` outside the display scratch (list in game-rules 10.2); stubbing the display in the combat units was exact | `game-rules.md` § 10.2 | 2026-12-04 remake round 4 |
| mm1-remake-delays | **closed 2026-12-04** | Every timed delay (`machdelay`, `delay`, `dl1`, `delayt`) is recorded as a frame with its unit count and played back by the shell presenter; the victory pause is one more frame (no longer held until a key). Frames and counts code, 2 ms a unit hyp | `remake-plan.md` round 5; `game-rules.md` § 11.2 | 2026-12-04 remake round 4 |
| mm1-remake-alldead | **closed 2026-12-04** | `alldead` 0x6555 runs from the image: the death screen, its Enter wait (`mygetch`), `gostart` -> the main menu -> an inn; harness `rtdead` (60 / 20, null control) | `remake-plan.md` round 5; `game-rules.md` § 11.1 | 2026-12-04 remake round 4 |
| mm1-remake-delay-clock | done (hyp, bounded) | 2026-12-05: `mach_set_` / `machdelay` run on the interpreter (`delay-clock.test.ts`, code); a unit = 0.0948 ms x T_poll / T_cal; on a 4.77 MHz 8088 machine = 25 and ~1.8 ms a unit (1.0-2.6 ms over DOS poll costs, hyp); the playback uses it | game-rules 12.1 | 2026-12-05 |
| mm1-remake-typeahead | done (code) | 2026-12-05: the game's poll takes the key (int 21h fn 6), `mygetch` + `clearkey` flush the rest: a key ends the delay it falls in and is dropped. The presenter now ends only that frame; a key during an engine hold (`slide` / `load`) is kept for the next poll or the next key wait | game-rules 12.2 | 2026-12-05 |
| mm1-remake-slide-hold | open (hyp, low) | The 60-unit hold per square of a chained arrival is the engine's; the game draws on without waiting | game-rules 11.2, 12.1 | 2026-12-05 |
| mm1-remaster-mm2-art | open | The design's MM2 art for MM1 in the remaster (phase C2): MM2 art pack, `art-map.ts` with the user-reviewed integer table, overland terrain classes, the fallback chain to EGA per picture, shell change 7.2b (a second title's data), "MM2 art: found / not found" in the launcher. Round 1 of the remaster uses EGA only | `docs/mm-classic-ui-design.md` 5.1-5.2, 8 (C2) | 2026-12-05 remaster round 1 |
| mm1-remaster-polish | open | Remaster round 1 left: view-only tweens with an off switch, an automap (needs a seen record; `mm1-automap`), spell names read from the image at the cast prompt, monster HP bars (no maximum in the view), the battle's `view` site and the quick reference as remaster screens (frame at 2 x now), prompt-specific labels at the use prompt | `docs/mm-classic-ui-design.md` 8 (C2 status) | 2026-12-05 remaster round 1 |
| mm1-amiga-port | idea | Owner wish (2026-11-25): port Might and Magic 1 to the Amiga at some point (there was never an official Amiga release). Would build on the rules spec and the browser remake. Not scheduled. | project_end_goal_browser_remakes (remake first) | 2026-11-25 owner request |

# Might & Magic II remake: gap audit (2026-12-04)

What a player of the Amiga original sees and does from launch to the end of the game, set against what crawl has today, and the rounds that take the
remake to "playable start to finish in the shell", the way Black Crypt got there (`docs/blackcrypt/remake-audit-2026-12.md`): per round, harness the
game's routine in Unicorn, port it, wire it into the engine and the shell view, tests with null controls, screenshots.

Sources: the engine and its plan (`tools/mm2/remake/`, `docs/mm2/remake-plan.md`), the rules status block of `docs/mm2/amiga/game-rules.md`,
`docs/mm2/amiga/data-structure.md`, `docs/mm2/TODO.md`, and a headless run of the shell and the walker hook (below). Vairn/MM2 is a behaviour reference
only; nothing of it is ported. Retail text is described, never quoted.

## What works today (headless run, 2026-12-04)

Playwright Chromium against the dev server: the shell (`/tools/remake/index.html?launch=mm2`) and the walker hook (`/tools/walker/index.html?game=mm2&play=1`).
Screenshots: `build/mm2-audit/` (before this round) and `build/mm2-events/` (after), gitignored.

| Step | Result |
|---|---|
| Launcher | MM2 detected by names and sizes; coverage bar shown |
| Launch | straight into play: the six retail starters in Middlegate, explore mode. No title, intro, menu, roster or Inn |
| 3D view | town walls, sky and torches; follows moves and turns. The picture sits in the top-left of the stage (the frame is narrower than the 320x200 canvas) |
| Walk, turn, rest | work; rest does not move the clock (open) |
| M (debug encounter), A, Space rounds | the prompt lists the monsters; the battle runs round by round in the HUD; the 3D view does not change (no monster picture) |
| Party wipe | game over; every key refused; only New game |
| Save, reload, load | restores exactly; the slot shows a tick count that means nothing for a turn-based game (cosmetic) |
| Console | no errors or warnings |
| **Before this round:** event cells | silently filtered: no signs, services, exits, fights |
| **After this round:** event cells | the first steps north show a sign, then reach the temple's door (reported as a service); key waits, fixed fights and map transitions run (tests) |
| **After round 2 (services):** temple door | Y opens the temple: heal / alignment / donation prices and the town's clerical spells in the HUD with the keys it accepts; Esc leaves. F1-F5 (debug) open the inn, training, temple, guild and blacksmith; buying in a list pays the shown price (walker hook and shell; screenshots `build/mm2-services/`, no console errors) |

## Play audit (2026-12-04, after round 9)

An end-to-end pass through the shell as a player would go, after rounds 1-9, to check that the separately built and tested pieces work together. Modelled on
`docs/blackcrypt/remake-audit-2026-12.md` and `docs/mm1/remake-audit-2026-12.md`.

Driven with headless Chromium (Playwright 1.63 from the npx cache, `~/.cache/ms-playwright`) against the dev server shell
(`/tools/remake/index.html?launch=mm2&debug=1`; `&front=0` for the phases that loaded a save), one browser at a time with one persistent profile so the shell's
save slots survive reloads. State was read through `window.__mm2Shell` (`state()`, `view()`, `presenter`, `command`; new this audit, as MM1's `__mm1Shell`).
The creation phase was played from the title and saved in a slot (`audit-start`); later phases loaded it. Debug help, named in the table: F1-F5 / `visit` to
open a service without walking to its door (the temple and the town gate were reached by walking), and, for the won fight, the party's hit points raised
through `__mm2Shell.state().mem`. Walking routes (the town gate, a skill-gated square, the next overland screen) were found with a breadth-first search over
the engine in Node and then walked with the keys in the browser. Screenshots: `build/mm2-audit/play/` (gitignored). No riddle, password or protection
answer was typed or recorded; the typed-number prompt got arbitrary small numbers.

| Step | Result | Shots |
|---|---|---|
| Launch: the title (animated art, menu strip), the strip's three menus, About and back with Space | works | 01-04 |
| The title menu's character-creation item: roll, Enter rerolls, A/B exchanges two stats, a class the stats do not allow is refused, class, race, alignment, sex, name, Return saves, Esc back | works; the screen offers the next roll after a save (the routine's own loop) | 07, 10-13 |
| The roster viewer (the new character in slot G), then the menu item that enters the town: the roster screen, Ctrl-letters add six, a letter views a member, Z sets out | works | 14-16, 21 |
| Middlegate: walk, a sign (only Space or Enter continues it: the script loops on 0x20, game-rules 16; arrows are not read, the game's rule), the temple's door by walking, Y, the temple screen, Esc | works; but see open item 1 (the door question shows only "Y N", the temple lists numbers) | 17, 19, 20-23 |
| Training, mage guild, blacksmith (F2 / F4 / F5, debug): door Y, the screens, a buy at the smith (list 1, a dagger: the price paid, the item in the pack) | works; the guild shows an empty window to a non-member (open item 1) | 30-34 |
| Tavern (`visit`, debug) | runs (keys reach the routine) but shows nothing readable: generic key list, "message N" (open item 1) | 35-37 |
| Inn (F1, debug): door Y -> the inn's roster screen | works | 38 |
| The town gate (5, 15), Y -> the overland (screen 11) | works; before fix 3 the gate's question stayed in the window on the new screen | 40-42, 87 |
| A skill-gated square (turn west on screen 11's first square) | refused; the event log says the party lacks the skill, the picture shows nothing (the game prints the passability message: open item 4) | 42 |
| Wandering encounter: 500 turns on screen 11 gave none; on screen 10 (one screen west, a walk) after 69 turns, six monsters; the prompt with the `.anm` picture and the list | works. Screen 11 never rolls a land fight: its graphics set is 10, and on a set-10 screen the harnessed loop head only counts the roll on water (game-rules 20.2); see open item 5 | 43-45 |
| Battle through the command menu: C (level, number, target), V (sheet, a member, Esc), D (options, 1 toggles sounds, Esc), A / B for the rest | works after fix 1 (before: the first menu of a round was shown before the monsters faster than the member had hit, and their blows appeared only after the first key) | 46-55 |
| Party death (the six monsters, then a longer fight) | before fix 2: a remake panel and no way on but New game; now the game's own window, Enter, the inn's roster screen with the party as last saved, then Middlegate | 56, 60-62 |
| A won fight (debug: hit points raised), Search: the chest screen, 3 detect, 1 open, the picker, a member; the gold shared, the items handed over | works | 63-67 |
| Rest (R) | works (hit points, the clock) | 68 |
| An event teleport: the portal question at Middlegate (0, 5), Y -> the gold pooled and paid, the party in another town | works | 70-71 |
| A typed-number prompt (`visit` the teleport square 126, debug): two numbers in turn | before fix 4 the line showed nothing while typing; now the digits, Backspace and Enter; the routine's own prompt text is not drawn (open item 1) | 75-76 |
| Save in a shell slot, page reload, Load | identical: SHA-1 of the A4 window and the 60 screens, the mode, tick and facing equal before the save and after the load (saved mid-service); walking on works | 80-81 |
| Sound: the audio context starts on the first key, the step's sound opens the `mm2 sound` stream; the shell's mute sets the master gain 0 and back | works; the game's own sound switch (A4-31152) is reachable only through the battle's options screen (the explore Controls key C is not run, open item 3) | - |
| Explore keys C, D, E, Q | the status line says the remake does not run them yet (open item 3); 1-6 open the remake's sheet popup; P / O the panels | 85-86 |
| Console | no errors or warnings in any phase | - |

### Fixed

1. **A round's first question came before the monsters' blows.** Entering a battle (and after each round) the engine only peeked at who the menu would ask
   first (`peekRound` on a copy); the round itself was played from its start at the first key. So the menu waited over a screen where the monsters faster
   than that member had not yet hit, and their blows, the hurt party lines and the log arrived with the first key. The engine now plays a new round up to
   its first question at once (`openRound` in `remake/engine.ts`; the round's start stays the snapshot the keys replay from, so nothing else changes). The
   debug `cast` takes the opened round back and casts before it, as before. Tests: `battle.test.ts` (blows in memory before any key, the round start
   unhurt as the null control, the first key shows only what is new); the cast parity test now compares the new round's start snapshot.
2. **Party death was a dead end.** The loop head's party-dead call is CODE+0x5376 -> CODE+0x14106 (read from the jump table A4-32466: the same game-over
   routine as the control room's time out): death counter A4-31090 + 1, a window with the ten lines of the pointer table A4-28000, sound 7, a wait for Enter
   (CODE+0x428A with 0x0D), the home town A4-31148 into the screen byte, the roster read back from disk (CODE+0x3290), the inn's hand-over (CODE+0x1A1F8). The
   engine now does that (grade code): `partyLost` at every wipe, the 'over' mode reads only Enter (`answer` 0x0D), `gameOverEnd`. The remake's "disk" is a
   copy of the 48 roster records taken at every roster save the game makes (the inn, the front end, the win; `Mm2State.disk`, saved; absent = the user's
   roster.dat). The time out now goes the same way (closes "the roster is not read back" of `mm2-control-room`). The original-mode view draws the window
   (7, 6)-(33, 17) with the ten lines from the user's executable (layout pens hyp). Tests: `engine.test.ts` (counter, sound 7, a non-Enter key refused, Enter
   -> the inn with the records read back, save / restore in the window), `endgame.test.ts` (the time out waits for Enter), `presenter.test.ts` (the window).
3. **Old event text on a new screen.** The text window's lines (`evText`) were cleared only by a step, so the town gate's question stayed on the overland. A
   screen change (the map loader's full redraw) now clears them (`enterScreen`); text printed after the change stays. Test: `events.test.ts`.
4. **The typed-number line was invisible.** The original-mode service popup showed an empty window while a number was typed; it now shows the digits so far
   with a cursor, and Backspace deletes one (`screens.ts`, `adapter.ts`; `presenter.test.ts`).
5. Small: the shell's event log printed `chest-input` and a bare `refused`; it now hides the former and says what was refused and why.

### Open, ranked by how much it hurts play

1. **Done 2026-12-05 (game-rules 24.1-24.2).** **Service text is not the game's** (`mm2-remake-service-text`, new). The services run whole and take the right keys, but the original-mode view shows the
   remake's provisional popups: a door shows only "Y N" (no question), the temple / guild / training show prices and spell numbers without names, a guild
   non-member sees an empty window, the services of game-rules 21.7 (tavern, specials, vendors, the teleport square) show a generic key list and
   "message N", the typed-number prompt has no question. The tavern is unplayable without its text. Needs the routines' text calls drawn (their strings are in
   the user's executable and str.dat; read at run time, never committed).
2. **Battle screen layout** (`mm-ui-layout-capture`, existing). The battle's cell picture is laid over the explore screen: the options header and one options
   row (the unlock command) stay visible beside the monster list. Which rows the game clears is open until the user's screenshots.
3. **Done 2026-12-05 (game-rules 24.3).** **Explore commands C, D, E, Q** (`mm2-remake-explore-commands`, new; with `mm2-remake-sheet-explore`). Controls (the game's own sound switches outside
   battle), dismiss, exchange and the quick reference are taken by the key and reported "not in the remake yet"; the explore sheet (1-6) is a remake popup.
4. **Done 2026-12-05 for the blocked step and the water hazard (game-rules 24.4); search and rest done 2026-12-05 (25.2, `mm2-remake-message-callers`).** **Messages of the main loop are not drawn** (`mm2-remake-mainloop-messages`, new). A blocked step (skill, deep water, a wall) and similar main-loop
   messages go to the event log only; the game prints them (the message pointers A4-29750, game-rules 20.3) on the status row.
5. **No land wandering fights around Middlegate** (`mm2-wander-set10-check`, new, hyp-check). The harnessed rule says a set-10 screen rolls only on water,
   and the map loader (harness, `mlgotoretail`) gives screen 11 set 10 (its attrib byte +4 is 0xAA, as for screens 7, 8, 11-16). Both pieces are verified, so
   this is the game's behaviour unless the two vector sets never met on a real screen; a player's memory of fights near Middlegate is the cheap check.
6. **Done 2026-12-05 for sky, ground and walls (game-rules 25.4): the view is the game's own redraw CODE+0x53A0 on the interpreter, painted from the user's `.32` pictures; monsters in the scene stay open.** **The 3D view** (`mm2-remake-view`, existing): the overland has no sky or ground (black above and below the trees and water), Middlegate's start square shows a
   checker ceiling where the attrib entry square shows sky; opened doors and monsters are not in the scene.
7. **Saves from before this audit** have no roster disk copy: a party death there reads back the user's roster.dat, so characters created in that game are
   empty records at the inn (new games are fine). Not worth a migration.

### Tests

`npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2 tools/mm2 tools/mm-classic/mm2`: 42 files, 479 tests passing (6 new this audit).

## The game, part by part

Grades: **done** (harness-verified and wired), **partial**, **stub** (the engine stands in), **hyp**, **missing**. Size: S (a day), M (a round), L (several rounds).

| Part | What the original does | crawl today | Evidence / oracle | Size |
|---|---|---|---|---|
| Title, intro | animated title from the `.anm`/`.32` art, then the main menu (overlay hunk) | missing | `.anm` / `.32` codecs verified-real (`anm.ts`, `image32.ts`); the overlay hunk is mapped in the harness (pass 4); the intro's sequencing is not read | M |
| Copy protection | a question answered from the manual / code wheel (`globe.32` is XOR-coded; opcode 0x30 compares a typed answer) | missing | `copy-protection.ts` decodes the blob; the check's routine is not traced. Answers are never written anywhere; a remake would compare against the user's own data | S-M |
| Roster, party creation | create / view characters, party in / out (the Inn) | partial: creation, exchange stats and the party toggle are harnessed (14.2, 15.6) but not exposed; a new game takes the six starters | `rules5.ts createCharacter`, `rosterToggle`; the screens are overlay UI loops (mid-function method works, 15.4) | M |
| Towns: inn, tavern, temple, mage guild, blacksmith, training, specials | entered by event cells (opcode 0x0E services 1-8, 100, 126-131, 201-207, 226, 253) | **partial (round 2 done)**: inn, training, temple, mage guild and blacksmith (with its four stock lists) harnessed whole and played in the 'service' mode; the inn's roster screen, the tavern and the specials are open | game-rules 17 (`svcinn` / `svctrain` / `svctemple` / `svcguild` / `svcshop`, 12,600 vectors); tavern code-read (17.6) | M (round 7) |
| First-person view | the 3D window with walls, doors, signs, sky; the party's view of the square ahead | **done 2026-12-05 for the picture** (game-rules 25.4): the game's view redraw on the interpreter from the user's `.32` files (the walker only as a fallback); before: the walker's frustum renderer driven by the engine pose; opened doors not drawn open; sign pictures (opcode 0x0B) not drawn; picture does not fill its stage | `tools/walker-mm`, `mm2-remake-view`; sign index tables are in the DATA hunk (16) | M |
| Screen furniture | party roster lines, the text window, the message line, the compass / time | missing: a plain-text HUD and the shell's event log | the draw routines are UI (not traced); font and layout from the user's files are not decoded | M |
| Party command menu | per-member keys (attack, cast, quick action, order exchange, view, use, ...) | stub: engine commands stand in; the walker hook queues per-member orders | key map code-read (14.7); every branch ends in a harnessed rule | M |
| Combat screen | the monster's animated picture in the view window, battle text, the command menu per member | partial: the battle rules are harnessed and run (round driver proven equal); no monster picture, text in the HUD | `.anm` decode verified; which sequence block is idle / attack is open (TODO ledger) | M |
| Event scripts: signs, quests, teleports, fixed fights, traps | the `event.dat` interpreter on every event cell | **done this round** (game-rules 16): all 51 opcodes, the deferred 60..70 records, the cell fight, key waits and typed answers; host calls (sign pictures, sound, services) are events | `evcell` 2,987 + `evretail` 2,730 vectors (every retail triplet), null controls | done |
| Overland and dungeons | 60 screens; neighbours by attrib; passability by terrain and skills | **done round 6** (game-rules 20.3): the game's step / turn / passability (mountaineering, pathfinding, walk on water) / border / view-cell routines run in the engine; the map loader's area bytes are code (20.6) | `mm2-maploader`, `mm2-env-from-attrib` (walker tileset) | done |
| Wandering encounters | a roll in the main loop | **done round 6** (20.2): `rand(1, attrib +0x09) == 1`, void after a step or a won fight; water monsters; the water hazard (its key wait: done round 9) | `mm2-remake-hazard-wait` | done |
| Time, calendar, eras | per-step clock, ageing, the era (time travel) and calendar gates | partial: `advance_time` harnessed, called per step key (blocked or not) and by rest (0x55); a rest returns the party to the present era 9 times in 60 (20.4); the era byte gates event scripts (16) | 13.7, 16, 20 | S |
| Rest, food | rest heals, eats, takes time, may be ambushed | **done round 6** (5.5, 20.4): the rest command whole (no-rest square, hirelings' pay, ambush, 0x55 ticks, the era return) | 5.5, 14.7 census, 20.4 | done |
| Treasure, chests, traps | the found-item screen, chest disarm, trap effects | partly done round 6 (20.5): search, the chest screen (open / disarm / detect / leave, the picker, the chest trap's kind and damage) and the hand-over run in a 'chest' mode; a fight's treasure waits for Search. Open: door traps' effect, services 126-131 | `mm2-remake-services-2`, `mm2-remake-trap-pick` | S |
| Sound, music | sound ids 0..9 from scripts (CODE+0x6FB8), combat sounds; music not surveyed | missing (the shell has an audio service) | not surveyed: sample banks and the player are not located | M |
| Saving | the inn saves the roster and the game | done in the shell (JSON slots, mid-battle and mid-event saves restore exactly) | `engine.test.ts`, `events.test.ts` | done |
| Endgame | the final quests, the control room (service 253), time travel, the win | missing beyond what the interpreter runs; selector 254 on screen 23 is undefined in the game | 16 | L |

## Rounds to "playable start to finish in the shell" (priority order)

1. **Event interpreter** (done 2026-12-04; why first: without it no town service, sign, exit, dungeon entrance, fixed fight or quest exists, so nothing past
   walking around the first town can be played). Harness: CODE+0x175E2 with every opcode; port `rules7.ts`; engine main loop, key waits by replay, battle by
   suspend / resume, map transitions; tests with null controls; screenshots `build/mm2-events/`.
2. **Town services I: training, blacksmith, temple, inn** (`mm2-remake-services`; **done 2026-12-04**, with the mage guild). Each routine run whole
   with key scripts (better than mid-function entries: the door, the messages and every key the service consumes are in the vector); ported
   (`rules8.ts`) and wired as the engine's 'service' mode inside the interpreter's 0x0E call. The inn's roster screen came with round 5.
3. **Screen and text window** (`mm2-remake-ui-screen`; **mostly done 2026-12-04**, design phase A): the original-mode screen (`tools/mm-classic/`) is the
   shell's default MM2 view and the walker hook's; the explore screen (frame, status line, party lines, options / protection panel, message line) is
   harness-verified (game-rules 18, `uiscreen` 2,000 / 2,000 cell for cell), the 3D view sits in the frame's interior, text in the user's own font, keys and
   clicks through one action list. Open: event text in the game's own window (provisional popup now), sign pictures, the protection picture.
4. **Party command menu and combat screen** (`mm2-remake-command-menu`, `mm2-remake-combat-screen`; **partly done**): the encounter screen (code-read monster
   list window, options row, bribe menu) and the `.anm` monster picture in the view window (hyp centre, first block looped) are drawn; battle orders are
   asked per member by key. Done 2026-12-04 (pass 12, game-rules 21): the CODE+0x119C2 harness (`bcmenu`) and the engine's battle through it (`battleKey`); not done: the battle screen's own layout (`mm-ui-layout-capture`).
5. **Front end** (`mm2-remake-frontend`; **done 2026-12-04**): the roster screen CODE+0x826 (with the character page and the inn's hand-over CODE+0x1A1F8),
   character creation OVL+0x277E, the title menu loop OVL+0x2DDA, its text pages, the roster viewer OVL+0x37FE (delete, rename), the title animation
   OVL+0x2AC0 and the globe.32 unpack run whole with key scripts, the two drawing pages recorded as cell pictures and hashed at every key wait
   (`rules11.py`, 11,860 vectors; game-rules 19), ported (`rules9.ts`) and wired as the engine's 'front' mode (keys replay from the screen's snapshot,
   saves mid-screen). A new game in the shell starts at the title (`?front=0` skips it); the inn's sign-in now runs the roster screen and sets out from the
   chosen town. The copy-protection step is described (19.6) and skipped (`mm2-remake-protection`); the tune is not played.
6. **Main loop and world** (`mm2-remake-mainloop`; **done 2026-12-04**): the main loop CODE+0xF1C run whole with key scripts (`rules12.py`, 14,300 vectors:
   `mainloop`, `mlpass`, `mlcells`, `mlpages`, `mlrest`, `mlchest`; game-rules 20), ported (`rules10.ts`) and wired: movement and passability with the
   skills, the wandering roll (void after a step), the water hazard, rest with its time and the era return, search and the chest screen ('chest' mode).
   Corrections: the rest's roll is the era return, not an encounter; a fight's treasure is handed over by Search (CODE+0x1AC94 is not UI). Screenshots
   `build/mm2-mainloop/`. Not done: the map loader whole (`mm2-maploader`); the battle command menu is done in pass 12.
7. **Town services II and specials** (`mm2-remake-services-2`; **done** 2026-12-04, game-rules 21.7): tavern, the special halls, vendors, quests (201 / 202), traps and found items (126-131), the guardians of 253, harnessed and run in the service mode. The control room after 253 is done in round 9.
8. **Sound** (`mm2-remake-sound`; **done** 2026-12-04, game-rules 23): there is no sample bank; the player CODE+0x6FB8, the note routines, the audio start-up and the title tune run whole as audio.device request streams (`rules16.py`: `sndinit` 50, `sndplay` 3,000, `sndretail` 400 hashed, `sndtune` 300, `sndtuneretail` 25 hashed; `rules14.ts`) and play on the shell's audio stream (`remake/sound.ts`). The in-battle character sheet and options screens run too (`bcsheet` / `bcopts` 600 each, `rules15.ts`, `mm2-remake-battle-screens`). Screenshots `build/mm2-sound/`. Open: the battle's own sounds (`mm2-remake-sound-battle`), the sheet outside battle (`mm2-remake-sheet-explore`).
9. **Endgame** (`mm2-remake-endgame`; **done in part** 2026-12-04, game-rules 22): the control room CODE+0x14EA4 and the map loader CODE+0x1B2A run whole (`rules15.py`: `ctlroom` 300, `mlgoto` 3,000, `mlgotoretail` 1,000; `rules13.ts`), the engine's 'control' mode (the word, the timed prompt with its clock, the win, the time out), every screen change through the map loader, the water hazard's key wait. Eras are the time door and the rest (21.7, 20.4). Screenshots `build/mm2-endgame/`. The full play audit and the roster read back on a time out: done 2026-12-04 ("Play audit" above).

## Round 3 (play screen) in numbers

- Harness `rules10.py` `uiscreen`: 2,000 vectors (120 committed), the play screen's draw routines run whole with graphics.library recorded as a cell
  picture; the port (`tools/mm-classic/mm2/screen.ts`) matches 2,000 / 2,000; two null controls.
- `tools/mm-classic`: 3 test files, 11 tests (screen vectors, presenter / font / hotspots, keys-vs-action-ids parity with equal command logs and bytes).
- Screenshots `build/mm2-screens/` (headless browser on the dev server): town walk, sign text, temple door and service, protection panel, party sheet,
  encounter prompt with the monster picture, battle orders and a round, the walker hook.
- Graded hyp, waiting for the user's screenshots (`mm-ui-layout-capture`): event / service / sheet popups, the battle line, picture placement.

## Round 2 (services) in numbers

- Harness: `tools/mm2/rules_oracle/rules9.py`, five units run whole with key scripts: `svcinn` 600, `svctrain` 3,000, `svctemple` 3,000, `svcguild` 3,000,
  `svcshop` 3,000 (subsets 40 / 150 / 200 / 150 / 200 committed; synthetic parties and item records, the executable's own tables).
- Port: `tools/mm2/rules8.ts` (`runService`, `innService`, `trainingService`, `templeService`, `guildService`, `shopService`, `restock`, the price helpers);
  tests `tools/mm2/__tests__/rules8.test.ts` (5 matches, 5 null controls).
- Engine: 'service' mode (the service runs at the interpreter's 0x0E call; keys replay from the snapshot; saves mid-service), `svcKey` and debug `visit`
  commands, `view().service` (screen, member, message, prices, stock, eligibility, accepted keys), `view().party[]` with stats, race, sex, alignment, age,
  decoded conditions and item ids, `view().messages` (the message stream); HUD menu; the shell's in-picture view hands keys to a waiting service.
  Tests `tools/mm2/remake/services.test.ts` (11: parity with the verified routines, null controls, save / restore mid-service).

## Round 1 (events) in numbers

- Harness: `tools/mm2/rules_oracle/rules8.py` units `evcell` (2,987 vectors; 277 synthetic committed in `vectors/evcell.json.gz`) and `evretail` (2,730, every
  retail triplet, `generated/` only). All 51 opcodes and every host call occur in the committed subset.
- Port: `tools/mm2/rules7.ts` (`cellEvents`, `runHandler`, `parseRecord`, `loadRecord`, `resumeAfterBattle`); tests `tools/mm2/__tests__/rules7.test.ts`
  (matches; null controls: no facing bit, no era gate, no token-length table, no battle continuation).
- Engine: `tools/mm2/remake/engine.ts` (event loop, 'event' mode, `answer` / `answerLine` / `trigger` commands, save / restore of a waiting event and a
  pending event fight), `image.ts` (the event file mapped read only), shell keys (Y, N, Esc, digits) and HUD text; tests `tools/mm2/remake/events.test.ts`.

## Round 5 (front end) in numbers

- Harness `rules11.py`: `feroster` 3,000, `feinn` 1,000, `fecreate` 3,000, `feview` 3,000, `femenu` 500, `fetext` 300, `feintro` 1,000, `feglobe` 60
  (643 committed, synthetic only, pictures as hashes); the port (`tools/mm2/rules9.ts`) matches every footprint, key count, host call and picture
  (`__tests__/rules9.test.ts`, 13 tests with 6 null controls); engine `front.test.ts` 5 tests (menu, creation parity with the routine, save / restore
  mid-screen, the roster screen into play, the inn's hand-over).
- Screenshots: `build/mm2-frontend/` (title with the menu open, creation, roster screen, viewer).

## Gaps round 2026-12-05 (game-rules 25)

- `mm2-remake-explore-hostcalls` **done**: the sheet's / cast's map-loader calls run the verified loader inside the interpreter's run; a census shows no explore routine reaches a fight or the roster save, so `command-error` now means an interpreter error only.
- `mm2-remake-message-callers` **done**: search with nothing and rest draw the game's own message line (row 17 only, since the rest routine also redraws the party lines).
- `mm2-remake-sound-battle` **done**: the battle ports call a sound sink at the game's call points, checked against the game's code on the interpreter over 21,900 battle vectors.
- `mm2-remake-view` **done for the picture**: the overland's sky and ground and the town start square's sky come from the game's redraw (unit `view3d`); hyp: per-clip palettes. Renders in `build/mm2-gaps/` (gitignored).
- `mm2-remake-mkey` **identified**: M is the auto-map; drawn when the engine is in its command mode, still without an original-mode key.

Tests: `npx vitest run --maxWorkers=2 tools/mm2 tools/mm-classic/mm2`: 46 files, 536 tests passing after this round (before the docs).


## Fuzz audit (2026-12-05)

A seeded, deterministic fuzzer drives the engine through the original-mode adapter's listed actions (`tools/mm-classic/fuzz.ts`; by hand `npx tsx tools/mm-classic/fuzz.ts mm2 --seed N --steps N [--minimize] [--trace file]`, one process at a time). Starts: the title, screen 1 / 17 / 0 (debug warps); weighted to moves and turns, with the debug openings (F6 encounter, F1-F5 services, the portal, warps) offered in explore. At every wait it checks: (a) stuck (no listed action changes the state, the wait or the picture within a probe, on copies), (b) exceptions, (c) save -> restore -> save changes the bytes or the view, (d) remaster regions naming an action that is not listed (the remaster tests' region contract). Each finding keeps a repro (seed, start, action ids) that `replay` plays and `minimize` shrinks. The fuzzer never types words: at the control room only Enter / Esc / Space / Backspace and its wait are offered, at an event's typed line no letters or digits, and copy protection is not run (`mm2-remake-protection`); nothing that would pass is recorded.

Runs: several of 300 to 3,000 steps before and after the fixes; modes reached: explore, prompt (menu, bribe, amount), battle with every order and the sheet / options sub-screens, chest, event key and line waits, every debug service and the teleport square's typed line, the command mode's sheet / options / exchange / dismiss, the front end, game over.

Findings and fixes:
1. **Front end's roster screen stuck** (adapter). CODE+0x826 reads letters, digits 1-5, Z, Ctrl-letters and Y / N, but the action list offered only Esc / Space / Enter / Backspace (the view sent every key, so only the list, the fuzzer and the remaster were stuck). Repro: seed 1129314614, start front: `menu.roster`, `front.key.Space`, `front.key.Escape`, `menu.ram`, `front.key.Enter`, `menu.roster`, `front.key.Escape`, `menu.town`, then Enter / Esc / Space / Backspace. Fix: non-title front screens list `front.key.KeyA-Z` / `Digit0-9`, the roster `front.ctrl.A-X` (feKey 1-24). Test `fuzz.test.ts`.
2. **An event's typed line could be answered with a lone key that it never consumes** (adapter + engine). The adapter listed single keys at a `need: 'line'` wait; the engine appended the key as an answer the line reader cannot take, so the script waited for good. Fix: the adapter lists an entry line (`line.key.*`, `line.back`, `line.enter`, `line.esc` -> `answerLine`), the engine refuses a lone key at an event line. Tests `fuzz.test.ts`, `remake/typed.test.ts`.
3. **Engine hang after a fight a member ran from** (engine, code). Repro: seed 142865168, start screen 1, 163 actions in which three members ran (`order.run`) and the rest fell unconscious, then `prompt.attack` at the next debug encounter: the monsters' target pick looped for ever. Root: the fight's end with a runner did not run `retreat` CODE+0x11646 (members left with condition >= 0x10 die, the party goes to the entry square) and the engine came back to explore without the loop head's party-dead test. Fix: game-rules 28.3-28.4 (`retreatParty`; the head's test before an explore command). Tests `remake/typed.test.ts` (a run with three unconscious: all dead, entry square, game over; all unconscious in explore -> game over; null control). Since 2026-12-05 `retreat` and the game-over routine are harnessed whole (game-rules 29.1, 29.3) and the engine runs `retreat` itself on the interpreter.
4. **Bribe amount 0 fought** (engine, found while moving the typed lines; game-rules 28.1): the game loops back to the prompt's menu. Fixed with the bribe on the game's reader.
5. Harness false positive (no game bug): the front end's view holds only the screen name, so a key that changed only its picture looked like no progress; the fuzzer's signature now includes the front screen's cells.

After the fixes: seed 2, 3,000 steps, 16 episodes, no finding (58 s). Committed test: `tools/mm-classic/fuzz.test.ts` (toy-driver tests without data; 160 MM2 steps with the remaster's regions with the user's files).

Mouse-only reachability (`--mouse`, 2026-12-05, after `mm2-remaster-front-clicks`): every few waits the fuzzer composes the remaster and applies each clickable region's actions on a copy; a wait where none changes the engine's state or picture is a `mouse` finding. Seeds 3 (600 steps), 11 (2,000), 21 (3,000) and 4 (2,000): 3,668 waits checked across front, explore, events, every command sub-screen, the services, prompt, battle, game over and the control room (reached by a debug opening `dbg.control`; an episode ends at its typed word, which the fuzzer never types): **0 without a way out**. One harness fix: the control room's word phase is terminal for the fuzzer (it was reported 'stuck': only letters lead on).

Open: the copy-protection screen and the control room's words are never typed by the fuzzer (by rule), so their wrong-answer paths are covered only by their own tests; the debug encounter can still open a fight the game would not (a fight in the town square), which the fuzzer uses deliberately.

## Browser audit 2026-12-05 (after remaster r3, typed amounts, the fuzz audit and pass 18)

Several rounds of 2026-12-05 had been checked only in Node: the remaster's sheet trade / use / cast plans, its battle sub-screens and amount pad (r3), the typed
amounts and the bribe / service-126 lines on the game's reader, pass 18's retreat on the interpreter and the game-over picture. This pass drives them in the
browser. One temporary vite dev server and one headless Chromium (Playwright 1.63 from the npx cache), one persistent profile so slots survive reloads, both
closed at the end of every run; shell URLs `/tools/remake/index.html?launch=mm2&front=0&mmui=original` and `...&mmui=remaster` (the presentation is kept in the
title store, so each run names it). State through `window.__mm2Shell`, the remaster's regions through `window.__mm2Remaster.scene.regions` (clicks at the
region centres, scaled to the canvas). Sound: an init script counted the `AudioBuffer`s the shell's stream scheduled and their non-zero samples (headless has no
speaker). Frame time: a `requestAnimationFrame` gap recorder (gaps over 100 ms). Screenshots: `build/audit-2026-12-05/mm2*` (gitignored). Debug help, named:
F6 (meet monsters), F1-F5 (services), `__mm2Shell.command({ kind: 'visit', service: 'tele' })` for service 126. Typed numbers were arbitrary small ones; no
riddle, password, protection or control-room word was typed.

| Step | Original | Remaster | Shots |
|---|---|---|---|
| Walk (keys; remaster also the pad and the view's thirds by click), the temple's door question answered N | works | works | mm2o-01..02, mm2rc-01 |
| Sheet 1, T, 1 gold, member 2, typed 50, Enter, Esc: 150 / 50 after the sheet closes (the sheet works on the routine's copy until then) | works | works by keys; by clicks: Trade, Gold, the member, the amount pad 1 5 Delete 2, Hand over: 188 / 12 | mm2o-03..08, mm2rd-* |
| Sheet cast (the sorcerer: the book's level-1 spell as one click -> the game's confirm) and use (the item rows) | - | works | mm2rh-* |
| F6, A, battle to the end by keys (A in the front rank, B where the menu refuses A) | won, the treasure on the square | won / lost by the dice; clicks on the remaster's order buttons work | mm2ob-*, mm2rb-*, mm2re-* |
| Battle sub-screens from the remaster's buttons: view (member 2), options, quick reference, each Esc back to the menu | - | works | mm2rg-* |
| Every member runs (R): `retreat` on the interpreter, then the party-dead test: the game-over window (pass 18's picture) | - | works; see fix 3 and open item 2 | mm2rg-05 |
| Game over: Continue (Enter) -> the roster read back -> the inn's roster screen -> Z | works | works by keys; no buttons on the roster screen (open item 1) | mm2re-04..06 |
| Bribe: B, 2 (gold), 1 5 Backspace 0, Enter (the game's reader, the line echoes the question and 10) | works | the offer label said "food" (fix 2) | mm2of-02..06 |
| Service 126 (debug visit): its two questions, typed 3 / 4 -> the party at (3, 4) | works | - | mm2of-01 |
| F1-F5: inn (Y -> the roster screen, Z), training, temple, guild, shop (A list, a digit) | works | works | mm2oc-01..12 |
| Save mid-event (the screen 0 (7, 4) message), reload (tick 0), Load: mode, tick, pose equal; Space goes on | works | works | mm2oc-13..15 |
| Sound | the step sounds and battle sounds reach the stream (e.g. 7,629 non-zero samples over the first walk) | same | - |
| Keys | the engine answers a key in 25-110 ms (time until the view's tick moves); no frame gap over 100 ms after the page's start (1.3 s once, at load) | same | - |
| Console | no errors or warnings in any run | same | - |

### Fixed

1. **The event log filled with one `command-input` line per key** in an explore command's routine (the sheet, the trade's amount). The event is the routine's key
   wait; it is now silent like `chest-input` / `service-input` (`engine.ts` `describeEvent` and the message stream's filter). Eleven more events fell through to
   their raw names (`monster-advance`, `reinforcements`, `monster-spell`, `battle-fled`, `cast-unmodelled`, `loot-taken`, ...); each has a line now. Test:
   `cmdline.test.ts` (no `command-input` in the log; every event name `engine.ts` emits has its own case; null control: `refused` still logged).
2. **The remaster's bribe line named the wrong goods.** `bribeOffer` (`tools/mm-classic/mm2/adapter.ts`) took the last key 1-3 the prompt had read, which after
   a typed amount with a 1 in it was a digit of the amount: gold offered as "offer 150 food". It now takes the key right after the last B. Test:
   `adapter.test.ts` "bribeOffer" (gold / gems with digits typed, a second bribe after Esc; null control: food).
3. **A fight that ended with the last able member run skipped the retreat.** The engine tested "nobody alive" before "someone ran"; the round driver (10.3)
   runs `retreat` CODE+0x11646 whenever someone ran and only then reaches the loop head's party-dead test. With every member run, or the last able one run
   and the rest dead, A4-31086 + 1, A4-20302 = 1, the found-buffer clear and the move to the entry square were lost before the game over. Order swapped
   (`endBattle`). Test: `typed.test.ts` (A4-31086 + 1 and A4-20302 = 1 with the rest dead; fails without the change).
4. **Typed punctuation (shared with MM1, see its audit): the front end took '-' and '.' only.** The shell now forwards the DOM `KeyboardEvent.key` beside the
   code (`tools/remake/registry.ts` `SurfaceKey.key`, `shell.ts`; optional, other titles unchanged) and the front end's reader gets the byte as typed
   (`front-keys.ts` `frontKey`), so a name can hold what the user's layout types; Ctrl-letters stay control codes. Test: `mm1/adapter.test.ts`
   "typed characters" (MM2 part; null control: no `key` = the old code path).

### Open

1. **Front-end screens in the remaster have no buttons** (`mm2-remaster-front-clicks`, new): after a game over a mouse-only player is stuck on the inn's roster
   screen (Z leaves). The adapter lists the keys; the remaster's offered-keys pane is missing for `front`.
2. **Everyone ran -> the game-over window** (`mm2-all-fled-check`, new, hyp-check): the order is the game's code (fix 3) and both pieces are harnessed; a look at
   the real game would confirm the message to a party that ran.
3. The battle's cell picture over the explore screen (the options header and the unlock row beside the monster list) is still `mm-ui-layout-capture`.

### Tests

`npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2 tools/mm-classic tools/mm1 tools/mm2 tools/remake`: 86 files, 1,009 tests passing, 4 skipped
(one run for both titles and the shell).

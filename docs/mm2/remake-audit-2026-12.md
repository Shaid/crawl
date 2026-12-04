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

## The game, part by part

Grades: **done** (harness-verified and wired), **partial**, **stub** (the engine stands in), **hyp**, **missing**. Size: S (a day), M (a round), L (several rounds).

| Part | What the original does | crawl today | Evidence / oracle | Size |
|---|---|---|---|---|
| Title, intro | animated title from the `.anm`/`.32` art, then the main menu (overlay hunk) | missing | `.anm` / `.32` codecs verified-real (`anm.ts`, `image32.ts`); the overlay hunk is mapped in the harness (pass 4); the intro's sequencing is not read | M |
| Copy protection | a question answered from the manual / code wheel (`globe.32` is XOR-coded; opcode 0x30 compares a typed answer) | missing | `copy-protection.ts` decodes the blob; the check's routine is not traced. Answers are never written anywhere; a remake would compare against the user's own data | S-M |
| Roster, party creation | create / view characters, party in / out (the Inn) | partial: creation, exchange stats and the party toggle are harnessed (14.2, 15.6) but not exposed; a new game takes the six starters | `rules5.ts createCharacter`, `rosterToggle`; the screens are overlay UI loops (mid-function method works, 15.4) | M |
| Towns: inn, tavern, temple, mage guild, blacksmith, training, specials | entered by event cells (opcode 0x0E services 1-8, 100, 126-131, 201-207, 226, 253) | **partial (round 2 done)**: inn, training, temple, mage guild and blacksmith (with its four stock lists) harnessed whole and played in the 'service' mode; the inn's roster screen, the tavern and the specials are open | game-rules 17 (`svcinn` / `svctrain` / `svctemple` / `svcguild` / `svcshop`, 12,600 vectors); tavern code-read (17.6) | M (round 7) |
| First-person view | the 3D window with walls, doors, signs, sky; the party's view of the square ahead | partial: the walker's frustum renderer driven by the engine pose; opened doors not drawn open; sign pictures (opcode 0x0B) not drawn; picture does not fill its stage | `tools/walker-mm`, `mm2-remake-view`; sign index tables are in the DATA hunk (16) | M |
| Screen furniture | party roster lines, the text window, the message line, the compass / time | missing: a plain-text HUD and the shell's event log | the draw routines are UI (not traced); font and layout from the user's files are not decoded | M |
| Party command menu | per-member keys (attack, cast, quick action, order exchange, view, use, ...) | stub: engine commands stand in; the walker hook queues per-member orders | key map code-read (14.7); every branch ends in a harnessed rule | M |
| Combat screen | the monster's animated picture in the view window, battle text, the command menu per member | partial: the battle rules are harnessed and run (round driver proven equal); no monster picture, text in the HUD | `.anm` decode verified; which sequence block is idle / attack is open (TODO ledger) | M |
| Event scripts: signs, quests, teleports, fixed fights, traps | the `event.dat` interpreter on every event cell | **done this round** (game-rules 16): all 51 opcodes, the deferred 60..70 records, the cell fight, key waits and typed answers; host calls (sign pictures, sound, services) are events | `evcell` 2,987 + `evretail` 2,730 vectors (every retail triplet), null controls | done |
| Overland and dungeons | 60 screens; neighbours by attrib; passability by terrain and skills | partial: movement on the real maps (code: Vairn-derived collision), screen borders; skills (mountaineering, pathfinding, walk on water) missing | `mm2-overland-passability-0x9424`, `mm2-env-from-attrib` | M |
| Wandering encounters | a roll in the step handler | stub (engine option, 5% on the pages) | the main loop CODE+0xF1C is located, not harnessed (`mm2-remake-wander`) | S-M |
| Time, calendar, eras | per-step clock, ageing, the era (time travel) and calendar gates | partial: `advance_time` harnessed and called per step; rest does not advance time; the era byte gates event scripts (16) | 13.7, 16 | S |
| Rest, food | rest heals, eats, may be interrupted | done (5.5), except the time a rest takes | 5.5, 14.7 census | S |
| Treasure, chests, traps | the found-item screen, chest disarm, trap effects | partial: treasure roll, disarm and trap damage harnessed; the hand-over UI, the trap picker and services 126-129 are not | 12.3, 15.6, 15.7 | M |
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
   asked per member by key. Not done: the CODE+0x119C2 harness, the battle screen's own layout (`mm-ui-layout-capture`).
5. **Front end** (`mm2-remake-frontend`; **done 2026-12-04**): the roster screen CODE+0x826 (with the character page and the inn's hand-over CODE+0x1A1F8),
   character creation OVL+0x277E, the title menu loop OVL+0x2DDA, its text pages, the roster viewer OVL+0x37FE (delete, rename), the title animation
   OVL+0x2AC0 and the globe.32 unpack run whole with key scripts, the two drawing pages recorded as cell pictures and hashed at every key wait
   (`rules11.py`, 11,860 vectors; game-rules 19), ported (`rules9.ts`) and wired as the engine's 'front' mode (keys replay from the screen's snapshot,
   saves mid-screen). A new game in the shell starts at the title (`?front=0` skips it); the inn's sign-in now runs the roster screen and sets out from the
   chosen town. The copy-protection step is described (19.6) and skipped (`mm2-remake-protection`); the tune is not played.
6. **Main loop and world** (`mm2-remake-mainloop`): the step handler's wandering roll and per-step work (CODE+0xF1C), rest time, overland passability and
   skills (0x9424), the found-item screen (`A4-31052`).
7. **Town services II and specials** (`mm2-remake-services-2`): tavern, the special halls, vendors, rest choices, traps and found items (126-131), the control room, chests' hand-over and the trap picker.
8. **Sound** (`mm2-remake-sound`): locate the sample bank and the player CODE+0x6FB8; play through the shell's audio service.
9. **Endgame** (`mm2-remake-endgame`): the control room service, the eras and the win; then a full play audit as Black Crypt's.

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

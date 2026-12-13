# Might & Magic I remake: play audit (2026-12-04)

An end-to-end pass through the MM1 remake (`tools/mm1/remake/`, round 5) in the browser shell, played as a user would, to check that the separately built
and tested pieces work together. Modelled on `docs/blackcrypt/remake-audit-2026-12.md`.

Driven with headless Chromium (Playwright) against the dev server shell (`/tools/remake/index.html?launch=mm1&debug=1`), one browser at a time, with one
persistent browser profile so the shell's save slots survive page reloads. `&mm1start=town` started the town phases in Sorpigal with the first six roster
characters; a plain new game starts at the main menu since this round. State was read through `window.__mm1Shell` (`state()`, `presenter`, `command`).
Three phases used debug help, named below: the `goto` command (to stand in front of a shop or the town exit), `F1` (the debug encounter), and, for the
death, the party's hit points set to 1 through `__mm1Shell.state().mem`. Screenshots: `build/mm1-audit/` (gitignored).

## What was played

| Step | Result | Shots |
|---|---|---|
| Launch, new game: the main menu (from the image, `gostart` 0x5202) | works (new since this round; before, a new game started in Sorpigal) | 01, 40 |
| Main menu `1` -> the inn, digits add the six roster characters to the party, `X` leaves to Sorpigal | works | 02-04 |
| Walk Sorpigal (arrows, turns, walls, doors) | works; a sign seen at a key wait takes the next key, so an arrow pressed there closes the sign without moving (the game's own behaviour: the wait reads any key) | 05-06 |
| Temple, blacksmith, food, training: enter, menu, a choice, `Esc` back out | works | 10-13 |
| Tavern | before fix 1: the menu was printed over the party lines; now clean | 14 (before), 15 (after) |
| Leaving town (the exit square's question, `Y`), then a step on the outdoor screen | before fix 2: rows 130-199 and the command column held garbage on the outdoor screen; now clean | 20-22 |
| Encounter (`F1`), greeting, `A` attack, the battle to the end (commands `A` / `B` alternated, `1` for targets) | works; won after 41 keys. The battle messages now play back on real time (fix 3): each message stays for its delay, then the next | 23-25 |
| Victory pause | the experience message stays for the game's own delay count (0x700 units), then the explore screen; any key skips it | 24-26 |
| `S` search after the battle: the chest screen, `1` open, `1` who, the gold share | works | 27-28 |
| Save in a shell slot, page reload (new game screen at tick 0), Load | identical: SHA-1 of DS 0..0xF000, of CS and of the four planes equal before the save and after the load; walking on after the load works | 29-30 |
| Character creation from the main menu (`C`): rolls, re-roll with Enter, class, race, alignment, sex prompts, `Esc` start over; `V` view all | works (the commit step was not played in the browser this pass; it is covered by round 3's tests) | 41-47 |
| Death: party at 1 HP (debug), `F1`, `B` block until the party falls | the game's own death screen; keys other than Enter do nothing; Enter -> the main menu; `1` -> the inn of Sorpigal with the roster | 50-52 |
| Console | no errors or warnings in any phase | - |

## Fixed

1. **Tavern menu printed over the party lines.** `clear7` CODE+0x246B (clears the bottom text rows; called from the tavern 0x2560, the statue 0x27AA and
   0x29F4) was still a logged no-op leaf in the engine's stub set. It now runs for real in a new stub set 5 (`DRAWN5`, `remake/runtime.ts`), together with
   `backview` 0x74B6 (the character sheet's return after a command). New harness vectors `rtview5` record the engine's composition with set 5 (tavern runs
   included); the older vectors stay replayed with set 4, the set they were recorded with.
2. **Garbage on the outdoor screen after leaving a town.** The edge / exit loader `loadnext` 0x509D ends by jumping to `resfrinn`, which redraws the frame,
   the command list and the party lines; the engine took over at `loadnext` and only called `draw`. The engine now runs the loading message 0x50AF from the
   image, loads the screen and then runs `resfrinn` from the image (`Mm1Engine` `loadNext`, used for the exit terminal and for edge exits). Correction to
   round 2's composition (code; the pieces are harness).
3. **Battles and timed messages passed at once.** The game's timed delays (`machdelay` and its callers `delay`, `dl1`, `delayt`) are now recorded as frames
   (the four planes and the delay's unit count) during the run and played back by the shell's presenter before the final picture (`mm1-remake-delays`).
4. **The party's death ended in a remake panel.** `alldead` 0x6555 runs from the image: its screen, the Enter wait, `gostart` -> the main menu -> a town's
   inn (`mm1-remake-alldead`, harness `rtdead`).
5. **A new game started in Sorpigal with a fixed party.** It now starts at the game's main menu (`?mm1start=town` keeps the old start for tests and quick
   play).

## Open, ranked by how much it hurts play

1. **Delay timing is a choice** (`mm1-remake-delay-clock`, new, hyp). 2 ms per `machdelay` unit and a 60-unit hold for chained arrivals were picked by eye; the
   game calibrates its unit at start-up (`mach_set_`) from the machine's speed. `?delays=<ms>` changes it, `?delays=0` turns the playback off.
2. **Keys during a playback are swallowed** (`mm1-remake-typeahead`, new, low). A key or click skips the rest of the playback and is not given to the game;
   the game itself reads keys only at its waits (the BIOS buffer would keep a typed-ahead key). Playing fast through a battle needs one press to skip and
   one to command.
3. **Screen corners and the frame not checked against the real game** (part of `mm1-live-capture`). Full-screen pages (main menu, creation, death screen) show
   solid blocks at the frame corners; this is what the game's code draws with the game's font, but no live capture exists to compare.
4. ~~**The debug text HUD keeps the last printed lines** after a screen change (`?hud=1` only, low).~~ Fixed 2026-12-05 (pass 6): a `screen` event starts the log afresh.

## Tests

`npx tsc --noEmit -p .`: no errors in the touched files; `npx vitest run tools/mm1 tools/mm-classic/mm1 --maxWorkers=2`: 21 files, 283 tests passing,
4 skipped.

## Fuzz audit (2026-12-05)

The same fuzzer as MM2 (`tools/mm-classic/fuzz.ts`, `mm1` target; docs/mm2/remake-audit-2026-12.md "Fuzz audit" for the checks) drives the MM1 engine through `Mm1Classic`'s listed actions with the presenter's delays off. Starts: towns 1-5, the main menu, an inn, three non-town arrivals (`tools/mm1/starts.ts`). The signature includes the video planes' hashes, so a key that only redraws counts as progress. The fuzzer never types words: on the DEMON overlay's screens (slug `demon*`) letters and commands are filtered out, so the gate is only left by Esc; nothing that would pass it is recorded.

Runs: 300 steps (seed 1) and 3,000 steps (seed 3, 10 episodes, 104 s): explore, cell / explore / inn / menu events, greeting, battle (command, view, delay, cast, exchange, use, shoot target). **No finding**: no stuck wait, no exception, save / restore round trips equal, remaster regions only name listed actions. One harness change: Esc is weighted up at event waits so episodes leave long menus. Committed test: `tools/mm-classic/fuzz.test.ts` (80 steps with the remaster's regions, with the user's files).

Mouse-only reachability (`--mouse`, 2026-12-05): seed 7 (1,000 steps) 334 waits, 0 dead; seed 9 (2,000 steps) **23 of 667 waits in `battle:command` with no way out**: a battle sub-screen the engine names 'command' (any `wait_` not in `battle.ts` `WAITS`, here the screen after `P`) got the remaster's option buttons, none of which that screen takes; only Esc led out. Fix: the option buttons only at the option line (wait 0x980C, `remaster-data.ts` `BATTLE_COMMAND_WAIT`); other battle waits are the frame with the keys they offer. Rerun, seed 9, 2,000 steps: 667 waits checked, 0 dead, 0 findings (125 s). Test: `mm1/remaster.test.ts` (the screen after P; null control at the option line).

Open: these runs did not reach character creation's typed name; the DEMON gate's success path is never run (by rule).

## Browser audit 2026-12-05 (after pass 6, the sound round and the remaster)

Pass 6 (explore from the image, key polls from real time, the name line, punctuation), the PC-speaker sound on `ShellAudio.stream` and the remaster had been
checked in Node only. Same method as the MM2 section of this date (`docs/mm2/remake-audit-2026-12.md`): one temporary vite dev server, one headless Chromium
(Playwright 1.63), one persistent profile, both closed after every run; `/tools/remake/index.html?launch=mm1&mm1start=town&delays=0&mmui=original` and
`&mmui=remaster`, plus runs with the delay playback on (no `delays`) and a new game at the main menu (no `mm1start`) for creation. State through
`window.__mm1Shell`, remaster regions through `window.__mm1Remaster.scene.regions`. Sound: the init script counted the stream's buffers and their non-zero
samples. Debug help: F1 (meet monsters), F2 (the inn). Screenshots `build/audit-2026-12-05/mm1*` (gitignored). The DEMON gate was not visited.

| Step | Original | Remaster | Shots |
|---|---|---|---|
| Walk Sorpigal: the food shop's sign (Space), the door, the shop's Y / N (Y, then N leaves; Esc is not read there: the game's wait) | works | works (pad and view thirds by click too) | mm1oa-*, mm1oc-01..05, mm1rc-01 |
| Sheet 1: R 1 (remove), E A (equip), T 2 then the trade list, Esc | works | works by keys; by drag (equipped item 1 onto the backpack = R 1) | mm1ob-01..09, mm1rb-*, mm1rc-02..03 |
| F1, A, the battle to the end (A, B where the game re-asks) | won | won by clicks on the remaster's buttons (A / B) | mm1ob-10..13, mm1rc-04..05 |
| The same with the delay playback on | a key during a playback ends that delay and is dropped (game-rules 12.2), so every other key of a fast script is eaten; no stall | - | mm1obd-* |
| F2 inn: A views, Esc, X leaves | works | works | mm1oc-06..08 |
| Save, reload (tick 0), Load: a hash of DS 0..0xFFFF, mode and tick equal; walking on works | works (also with delays on) | works | mm1oc-09..11 |
| New game -> main menu -> C: digits through class / race / alignment / sex to the name line, then `ab-c.d!'`, Backspace, `x,y?`, and real Shift presses for `!?"` | before fix 1: `AB-C.D1'` and `X,Y/` (the '!' and '?' lost); after: `AB-C.D!'`, `X,Y?`, `!?"-Q` | same | mm1on-*, mm1rn-* |
| Sound (PC speaker from the game's own player) | steps, the shop door, the battle and the victory tune reach the stream: 13,882 non-zero samples over six steps, 22,824 over a battle | 23,241 over a battle | - |
| Keys (time until the engine's tick moves, `polls` from real time) | 20-200 ms; the slowest is the inn's X (the screen load + `resfrinn`, 194 ms, one 117 ms frame) | same | - |
| Console | no errors or warnings | same | - |

### Fixed

1. **Typed punctuation reached the name line as the wrong byte.** The view chose a punctuation action from the key's `code` plus the Shift flag on a US layout;
   a '!' or '?' arriving without the Shift flag (automation; and any other layout, e.g. a German '?' is Shift + the key right of 0) became '1' / '/'. The
   shell now forwards the DOM `KeyboardEvent.key` (`SurfaceKey.key`, optional; `tools/remake/registry.ts`, `shell.ts`) and the MM1 view picks the PUNCT
   action of the character typed first (`adapter.ts` `punctCode`, `view.ts`); letters, digits and Space stay positional. Test: `adapter.test.ts` "typed
   characters" ('!', '?', a German '?', AZERTY '&'; null controls: '1', letters, Space, key names, '~' not stored).
2. **Blank lines in the event log.** The game clears rows by printing spaces; each became an empty numbered line. `describeEvent` drops blank text and trims.
   **The name line was described as "main menu: C, V, 1-5"** (creation runs inside the main menu's run, kind `menu`); the text now says the main menu or a
   screen it opened. Test: `remake/shell-entry.test.ts` (new).
3. **A remaster button label carried a frame glyph** ("Start over !": the creation screen's right border reads back as '!'). `keyTokens` drops a lone non-letter
   after the words (`screen-text.ts`). Test: `remaster.test.ts` pure parts (null control: punctuation inside the words stays).

### Open

1. **The event log is noisy** (`mm1-remake-log-noise`, new, low): every printed fragment ('+4', each echoed name character) and a key-wait line per key.
2. `mm1-remake-typeahead` (existing): with the playback on, a fast typist loses keys by design of 12.2; a player at human pace does not.

### Tests

`npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2 tools/mm-classic tools/mm1 tools/mm2 tools/remake`: 86 files, 1,009 tests passing, 4 skipped (both titles, the shell; 8 tests new or extended this audit).

## Audit 2026-12-13 (after the run-time ports)

Almost all of the play path now runs as TypeScript ports (main loop, explore keys, sheet, menus, inn, creation, chest, spells, services, the battle driver,
the death screen, the generated special-cell handlers; `tools/mm1/remake/`); only the gates and DEMON stay on the interpreter. Each port has its oracle tests;
this pass is the end-to-end check in a real browser. Method as on 2026-12-05: one temporary vite dev server, one headless Chromium (Playwright 1.63) at a time,
a persistent profile for the save / reload step, everything closed at the end. `/tools/remake/index.html?launch=mm1` with `delays=0` for scripted runs, one
run with the delay playback on (keys sent only once the playback was over), and `mmui=remaster`. State through `window.__mm1Shell` (state, presenter, and now
the clip `player`), the remaster's regions through `window.__mm1Remaster.scene.regions`, sound through the clip player's `issued` list and the shell audio
service's log (`window.__crawlAudio.log`). Places were reached with the engine's debug `goto` (square and facing) on the cells of the exported event table, F1
(meet monsters) and F2 (the inn). No gate or DEMON screen was visited. Screenshots: `build/mm1-audit-1213/` (gitignored).

| Step | Result |
|---|---|
| New game: main menu, C, a class / race / alignment / sex digit each, a typed name, Y; Esc to the menu; 1 to the town's inn | works; the new record is listed at the inn |
| Inn: six Ctrl+letter adds (the full-party line appears), X to the town | works |
| Walk, turn both ways, a step into a wall (the game's refusal message, no move) | works |
| Sheet: R 1 (to the backpack), E A (back), R 2, T 2 4 A (an item to member 2), member 2's sheet D A (discarded), Esc | every item moved as the game moves it |
| Blacksmith (Y, weapons, a purchase: gold down, item in the backpack), food market (Y, pay), temple (its price list, Esc), training (not enough experience), tavern (its menu, Esc) | works |
| A statue square: its Y / N, then its message lines | works |
| Rest (Y / N, the result line waits for a key), search (nothing; the key wait) | works |
| Encounters: greeting, A, a cast (C, level, number, Enter) and attacks to victory, four fights; one surprise round starting straight in the battle | won, experience shared, cast charged |
| Search after a fight: the chest screen, 1 open, a member who is down refused, a healthy member opens it, the gold shared | works |
| Save in an event screen and in explore, reload the page, load both | a hash of DS + CS + the video planes, the mode and the engine tick equal after load; one key with fixed polls from the loaded battle-time save gives the same hash as from the live state; walking on works |
| The town's outside passage (Y) to an outdoor screen, walk and turn there | works (outdoor view drawn) |
| Party death: an outdoor fight with block only to the end, the death screen, Enter, main menu, the town's inn (roster back) | works |
| Delay playback on: three fights, 10-16 s of playback each, a chest | no stall; 18 clips issued and played |
| Remaster: main menu, inn and town by clicks on the listed key buttons, the movement pad, a character card to the sheet, a battle won by clicks on the option buttons | works |
| Keys: time from the key press to the engine's tick moving | 20-140 ms (median about 57 ms over about 600 keys and clicks); no key over 150 ms |
| Console | no errors, no warnings in any run |

Fuzz (Node, no browser): `tools/mm-classic/fuzz.ts mm1` seeds 11, 12, 13 at 1,500 steps each (37-41 s each; explore, the inn and main menu, cell and explore
events, greeting, battle command / view / use / exchange / cast / fight target): 0 findings. `--mouse` seed 14, 1,000 steps: 334 waits checked, 0 with no way
out. `tools/mm1-on-mm2/fuzzer.ts` seed 3, 600 steps (front end, explore, commands, events, battle, one game over): 0 findings.

### Fixed

1. **A remake panel covered the game's own encounter and battle screens.** `Mm1Presenter.update` drew the rounds 1-3 panel (a framed box with the monsters'
   levels and hit points and the option letters, in the view window) whenever `st.drv` was set, so since the battle driver (rt-port P3) every encounter and
   battle hid the game's monster picture and the top of its monster list under it. The panel is only for old saves that still replay the rounds 1-3 ports
   (`greet` / `battle`) and for the end of the game; the battle driver draws the game's screens through the screen ports. Fix: `st.drv` dropped from the
   condition (`tools/mm-classic/mm1/presenter.ts`). Test: `tools/mm1/remake/screen.test.ts` "audit 2026-12-13": through an encounter and its first battle waits
   the presenter's picture equals the video's pixel for pixel (fails before the fix at the first battle wait); null control: the end of the game keeps its panel.
   The remaster's battle layout showed the game's screen without the panel in this run (`23-remaster-battle.png`); the original mode was affected.
2. Debug hook: `window.__mm1Shell.player` (the clip player; what it issued) for sound checks (`tools/mm-classic/mm1/view.ts`, view only).

### Open

1. **The remaster's message pane lists the screen's printed pieces** (`mm1-remaster-log-pieces`, new, low): in battle the party order grid's digits and the
   member numbers each take a line. The shell's own log groups pieces into screen lines (`Mm1LogLines`, which needs the row of each piece); the remaster reads
   `st.lines`, which carries no row. **Fixed 2026-12-13:** `st.lines` now holds screen lines (engine `logRow`).
2. Notes, not bugs: the debug `goto` is ignored while a game screen waits for a key (the engine only takes it in explore); a key that ends a message wait in
   explore is the game's next command (Enter = forward), as the image does; the shell's slot list shows the session's command count as "tick", not the
   engine's tick.

### Tests

`npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2 tools/mm1 tools/mm-classic tools/mm1-on-mm2`: 71 files, 757 passed, 54 skipped, 1 failed: `remake/handlers.test.ts` CAVE1 hit its
900 s timeout inside the full run (CPU contention); alone it passes in 468 s (it passed in the first full run too). The first full run also timed out six
image-vs-port cases in `arrival`, `create`, `inn` and `menu` `.test.ts` at vitest's 5 s default (6-11 s each); those files now set a 120 s timeout as the other
image-parity files do, and pass (28 / 28). New: 1 test (`screen.test.ts` "audit 2026-12-13"; fails without the presenter fix). Open: `mm1-handlers-test-time`
(the CAVE1 case's run time is close to its timeout on a shared machine).

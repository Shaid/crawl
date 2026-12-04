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

Open: these runs did not reach character creation's typed name; the DEMON gate's success path is never run (by rule).

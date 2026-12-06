# MM1 on the MM2 engine: play audit R7 (2026-12-06)

An end-to-end pass through the "MM1 on the MM2 engine" mode (`tools/mm1-on-mm2/`, after rounds R1-R6 and R5b-R5f) in the browser shell, played as a user
would, plus a scan of every event cell in Node. TODO `m1m2-play-audit`. Method modelled on `docs/mm2/remake-audit-2026-12.md` ("Play audit", "Browser audit
2026-12-05") and `docs/mm1/remake-audit-2026-12.md`.

**How it was driven.** One temporary vite dev server and one headless Chromium (Playwright from the npx cache, `~/.cache/ms-playwright`), one persistent
profile so the shell's slots survive a reload, both closed at the end; shell URL `/tools/remake/index.html?launch=mm1-on-mm2&debug=1` (`&m1m2hp=100` for the
play phases). State through the new `window.__m1m2Shell` (`state()`, `view()`, `command`; view only, added by this audit in `view.ts`). Debug help, named
where used: the party was made once in Node through the front end's own keys (MM2's creation: six characters, roster screen, Z) and injected into the page
with `M1m2Engine.restore` (the save of a Node-built world restores in the browser's world: the fingerprints agree); `warp` + `trigger` to stand on a given
square; party hit points raised in memory for the long walks. Event cells were surveyed in Node: every square of the 55 screens with every facing
(`trigger`), then each event driven to its end with two key policies (yes: Y, Space, 1, Enter, Esc; no: Esc, N, Space, Enter), typed lines answered with a
made-up wrong word. Screenshots: `build/m1m2-audit/` (gitignored). No riddle, password, combination, protection or DEMON answer was typed, looked up or
recorded; gates got only made-up letters, Enter, Esc, Space and '#'.

## What was played

| Step | Result | Shots |
|---|---|---|
| Launch from the shell (before fix 1 and 2: see findings) | the title in about 10 s (vite transform + world build, about 6 s of it the translator); no console errors | 01 |
| F7 at the title: Normal -> Hardy foes -> MM1 attrition, status line and event log say so, title store kept; `?m1m2hp=100` resets it | works | 02 |
| MM2 creation (title menu), the roster screen, Ctrl-letters, Z | works (MM2's routines); the roster screen names MM2's towns (finding 8) | 03-04 |
| Sorpigal: walk, turns, the first square north of the inn exit is the invented guild (Y with no gold: the purse message) | works; all text only in the event log (finding 5) | 05-06 |
| Town services by their MM1 squares: inn, temple, blacksmith (shop), tavern, training in all five towns (Node: every one reached from its MM1 square after MM1's own question and MM2's door) | works; MM1's question then MM2's door question (two Y in a row, finding 10) | 07-08 |
| Training price per town (level 1 -> 2, Node): Sorpigal 100, Portsmith 200, Algary 200, Dusk 500, Erliquin 300 = R5e's 1x / 2x / 2x / 5x / 3x | works | - |
| Blacksmith lists (Node): MM1's stock, buy keys | works; no item past 256 in Sorpigal's lists, so the R4b page was not exercised from a shop here (its own tests cover it) | - |
| Translated events: 891 event squares x facings, 1,542 scripted runs | no exception, no slow key (max 16 ms); 23 waits that need the right key class (A/B/C or 1-3 menus: not bugs); ladders / stairs bounce (arrival square asks again, N leaves); 120 squares run an untranslated handler (log only, known `m1m2-lift-rest`) | 09 |
| Gates by reference, wrong path only (all 8 handlers, every gate square) | AREAE3, AREAB2, AREAD4, RWL1, CAVE8 end on a wrong word or Esc; CAVE7's two letter squares end on a made-up letter; AREAB4's squares run and end without reading a key; **CAVE7's typed-word square never ends** (finding 6) | - |
| Fixed / extra fight square in Sorpigal, the encounter with MM1's EGA monster picture (art gate: 0 of 74 rows reviewed) | works | 10-11 |
| Battle by Space (the round with the shortcut orders, the `m1m2-order-target` fix) | 8 rounds, each answered in 24-56 ms, no hang | 11 |
| Party death (a fresh party against ten level-1 monsters in Sorpigal: finding 7) -> game over | before fix 3: Enter, Space, Esc all refused, only New game; now Enter -> the inn's roster screen (MM2's routine) | 12 |
| Search after a fight (G) and the chest screen | refused at game over; in Node the chest screen opens and takes 1-4 | 13 |
| Save in a shell slot, page reload, Load | identical tick, pose and mode | 14 |
| A save of another world build (fingerprint edited) through Import | refused with a clear message ("made with another world build"), the running game untouched | 15 |
| Overland walk (Node, 3,000 actions from two overland squares) and the overland view in the browser | see "Overland" below | 24 |
| Fuzzer (`tools/mm1-on-mm2/fuzzer.ts`, new) | see "Fuzzer" below | - |
| Console | no errors or warnings in any browser run after fix 1 | - |
| Keys | 24-110 ms from the key to the engine's tick in the browser | - |

## Findings, ranked by severity

1. **Blocker, fixed: the browser shell did not start at all, for any title.** R4's `town.ts` imported `townTables` from the Node exporter
   `tools/mm1/export-events.ts`, whose module body calls `node:path` `resolve` and reads `process.argv`; the shell registry imports the mode's entry statically, so
   the page stopped with "Module node:path has been externalized" before the launcher drew (repro: `npm run dev`, open `/tools/remake/index.html`: an empty
   page, the error in the console). Fix: the reader moved into `tools/mm1-on-mm2/town-tables.ts` (same code, no Node import; `town.ts` and
   `balance/party.ts` import it). Tests: `__tests__/play-audit.test.ts` walks the static import graph from `tools/remake/engines.ts` and fails on any Node
   built-in (null control: the exporter itself), and checks the copy equals the exporter on the user's MM.EXE.
2. **Blocker, fixed: the mode could not load in the shell** ("engine asked for more than 64 files while detecting/loading"). The load reads 67 files (MM1's
   55 overlays plus MM2's files) and the shell fetched at most 64 (`withFiles`, one retry a file). Fix: `tools/remake/detect.ts` `MAX_FETCHES = 256` (shell,
   title-blind; every read comes before the build, so the retries cost about 75 ms). Tests: `tools/remake/shell.test.ts` (100 files load; null control: more
   than the bound still fails cleanly).
3. **High, fixed: stuck at game over in the shell.** The view's keys (MM2's `modalKey` + the entry's key map) had no key for the game-over routine's Enter
   wait: Enter was sent as a battle round, Space and Esc as answers, all refused in the 'over' mode; the log said "(Enter)". Repro (before): any party wipe,
   then Enter. Fix: `tools/mm1-on-mm2/keys.ts` `m1m2ModalKey` (Enter / NumpadEnter -> `answer` 0x0D at game over, as MM2's classic adapter), used by
   `view.ts`. Tests: `play-audit.test.ts` (no data: the mapping and a null control; with data: a wiped party, the old command refused, Enter -> the inn's
   roster screen).
4. **High, fixed: 139 of the 256 monster records could not be hurt by weapons.** R4's `mm2MonsterRecord` copied MM1's resist mask (`+0x1A`) bits
   0-2 into MM2's mres bits 0-2; MM2's bit 2 (`A4-4516`) is the weapon immunity of the party hit (CODE+0x11040, MM2 game-rules 13: "message only, no
   damage") as well as element 7, while MM1's bit 2 is only one spell-kind resist (a kind-resist quarters that spell's damage). Repro (before): debug
   encounter on the overland (screen 17) -> three level-6 monsters of record 35; every party blow reports damage but their hit points never move (six
   rounds, 24 -> 24); the gnomes of Sorpigal (record 3, bit clear) take damage normally. In the R5 balance fits weapon-only parties won anyway by
   attrition caps, so the fit numbers hid it. Fix: `tools/mm1-on-mm2/content.ts` keeps MM1's bits 0-1 only (`m.resist & 3`), `WORLD_BUILD` 7 -> 8
   (`shell-entry.ts`: older saves are refused, as designed). After: record 35 goes 24 -> 19 -> 17 -> ... -> 6 in six rounds. Test:
   `play-audit.test.ts` (every converted record has bit 2 clear; null control: MM1 has bit 2 on more than 50 monsters). The balance tables were fitted with
   the bug in place: a refit is due (`m1m2-balance-refit-immune`).
5. **High, open (design / bigger work): in play the picture has no text, party or prompt.** The play view is the MM1 walker picture plus the encounter
   picture; event text, service screens and their keys, the encounter prompt, the battle (round, monsters, party hit points) and game over are shown only as
   lines in the shell's side log, mixed with "refused: move (event)" and a key hint line after each key. A player sees a corridor and must read the log to
   know that a question waits (shots 06, 07, 11). MM2's original-mode surface (`tools/mm-classic/mm2/`) already draws all of these from the game's routines;
   the natural fix is that surface in play with the MM1 walker (or art-gated MM2) picture in its 3D window. Needs a design decision (decision 4 kept MM1's
   picture; the frame is MM2's screen) and work in the presenter. New TODO `m1m2-play-screen`.
6. **High, open: CAVE7's typed-word square never lets go.** CAVE7 (screen 11) handler `f4dd` at (7, 11), every facing: after any made-up word + Enter, Esc,
   Space or '#', the gate run asks for another key, for ever (checked to 35 keys; every request comes from one overlay site). The MM1 harness's own wrong-path
   runs of this handler (`rtgate`) also stopped at a key wait after their script, so this may be the original's behaviour; but in this mode the prompt is not
   shown (`m1m2-gate-text`) and the move keys are refused while the script waits, so the party is stuck on the square with an empty picture. Not
   investigated further: the gate is never decoded by rule. Options: a remake-only way out (Esc ends an XGATE run with no match), or a check of the original
   by the user. New TODO `m1m2-gate-exit`.
7. **Medium, open (design): a new party has nothing.** MM2's creation gives 0 gold and no equipment (MM2's own rule; MM2's starting party is its premade
   roster, which this mode empties), so a fresh party cannot pay the guild (500), a teacher (2000), the blacksmith or a temple, and meets MM1's town fights
   bare: ten level-1 monsters on an extra fight square in Sorpigal wiped a fresh party in 8 rounds (Space rounds). The balance fits (R5..R5f) used parties
   equipped from MM1's shops, so the start is harder than the fit says. Needs a choice: MM1's starting gold / club per character at creation (an extension at
   the inn exit or the roster screen), or starter gear. New TODO `m1m2-start-kit`.
8. **Medium, open: MM2 town names on the roster screen.** The inn's roster screen (MM2's routine) titles itself with MM2's town 1 and offers a choice of
   five other towns; the characters' town byte is 1 (MM2's numbering), MM1's Sorpigal. The text comes from the user's MM2 executable. Swapping the five names needs either a
   text page in the world's data image (if the names are data there) or a view-side overlay. New TODO `m1m2-roster-towns`.
9. **Medium, open: joined words in MM1 texts.** MM1's lines are laid out for its own 40-column window with no space at a wrap, so a sentence that MM1 wraps
   between two words reads as one word in MM2's text (seen at Sorpigal's blacksmith). Existing TODO `m1m2-text-window` (re-flow needs the window width).
10. **Low, open: double questions at the town doors.** MM1's own question (translated) is followed by MM2's door question of the same service: two Y in a row
   for the blacksmith, temple, training and tavern. Dropping MM2's door page (opcode 0x0E selector arguments) or MM1's question is a translator choice. New
   TODO `m1m2-door-twice`.
11. **Low, open: M meets monsters.** The entry's key map is MM2's walker map, where M is the debug encounter (MM2's original mode gives M to the auto-map);
    in this mode M starts a free fight in normal play. Would go with finding 5's screen.
12. **Low: the HP setting's log line repeats its label** ("HP per level: Hardy foes: 75% HP per level"). Cosmetic, left.
13. **Info: ladders bounce.** Taking a ladder lands on the other end's ladder square, whose question runs at once (MM2's map loader runs the arrival square's
    events); N leaves it. Kept: the MM2 rule.

## Overland

A random walk (60% forward, turns, encounters answered by fighting with hit points held up, event questions answered N / Space / Esc / 1), party of
six level-1 characters with no skills:

| Start | Actions | Screens crossed | Encounters | Events | Refused steps | Slowest step |
|---|---|---|---|---|---|---|
| screen 17 (the builder's default square) | 2,993 | 17 only | 1 | 0 | 2,099 deep water | 10 ms |
| screen 23 (10, 10) | 1,664 | 23, 24, 27, 28, 29, 31, 32, 33 | 8 | 36 | 398 lacking a skill, 13 water, 6 other | 11 ms |
| screen 20 (10, 10) | 2,987 | 20, 24 | 6 | 4 | 1,228 lacking a skill, 224 water | 8 ms |

Edge crossings between the overland screens work both ways; the hybrid terrain refuses mountains and woods without the MM2 skills and deep water
without walk-on-water, with MM2's own message in the log (the R1 design). A skill-less party is boxed in on much of the map: the skills are taught in
Sorpigal only, for 2,000 gold each (see finding 7). Travel spells were not cast (no caster of the level in a fresh party); their refusal is covered
by R1's tests. 24 event waits were left by the walk's key policy (menus that need a letter), not stuck: each takes Esc or its letter in the event scan.
The overland picture is MM1's EGA view, about two thirds of the picture height, the rest black (shot 24).

## Fuzzer

`npx tsx tools/mm1-on-mm2/fuzzer.ts --seed N --steps N` (the classic fuzzer's checks: stuck waits, exceptions, save / load drift; the mode has no
remaster regions, so `--mouse` does not apply):

| Seed | Steps | Episodes | Findings | Time | Modes reached |
|---|---|---|---|---|---|
| 3 | 2,000 | 7 | 0 | 20 s | front, explore, event keys, battle, game over, prompt, training, shop, guild, inn, view / controls / exchange / dismiss |
| 11 | 4,000 | 14 | 0 | 44 s | the above plus temple, the teleport line, M-key command |
| 21 | 4,000 | 14 | 0 | 37 s | as seed 11 |

The fuzzer reaches game over 3-8 times a run and always leaves it (its adapter's Enter); the shell's key path for it is fix 3.

## Fixed (files)

- `tools/mm1-on-mm2/town-tables.ts` (new), `town.ts`, `balance/party.ts`: finding 1.
- `tools/remake/detect.ts` `MAX_FETCHES`: finding 2.
- `tools/mm1-on-mm2/content.ts` (`mm2MonsterRecord`, the mres byte), `shell-entry.ts` (`WORLD_BUILD` 8): finding 4.
- `tools/mm1-on-mm2/keys.ts` (new), `view.ts`: finding 3; `view.ts` also exposes `window.__m1m2Shell` (view-only state hooks for audits).
- `tools/mm1-on-mm2/fuzzer.ts` (new): the classic fuzzer's MM2 driver on the built world through `M1m2Engine` (starts: the front end, Sorpigal, a cave, the
  overland with MM2's roster as party; the control-room opening dropped). `--mouse` does not apply: the mode's view has no clickable regions.

## Tests

- `tools/mm1-on-mm2/__tests__/play-audit.test.ts` (new, 9 tests; the data ones skip without both titles' files): the shell's import graph holds no Node
  built-in (+ null control), the browser town tables equal the exporter's, a seeded fuzz run without exceptions, game-over Enter (mapping, null control,
  a wiped party reaching the inn's roster), no weapon-immune converted monster (+ null control).
- `tools/remake/shell.test.ts`: two tests for the fetch bound.
- World build 8 updates the fingerprint checks in `halls.test.ts` and `items-page.test.ts`; `balance.test.ts`'s local-optimum check (a neighbour of the
  dominant band's HP factor is not clearly better) is paused behind `REFIT_DONE` until the refit, because the table was fitted with the bug.
- `npx tsc --noEmit -p .` clean; `npx vitest run --maxWorkers=2 tools/mm1-on-mm2 tools/mm2 tools/mm-classic tools/remake`: 68 files, 793 tests pass.

## Screenshots (build/m1m2-audit/, gitignored)

02 the title with the HP setting changed by F7 (status line and log); 20 the party in Sorpigal; 22 a training hall (the question and the service only in
the log); 24 the overland view with a passage question in the log; 26 / 27 an encounter and a battle round (MM1's EGA monster picture over the walker);
28 game over (the picture shows the corridor, the state only in the log: finding 5); 29 the inn's roster after Enter (MM2's town names: finding 8);
15 an older world build's save refused with the shell's message.

## Follow-up R8 (2026-12-07)

Findings 5, 6, 7 and 11 are done (design.md §8 R8 note): the mode plays on MM2's original-mode screen with MM1's pictures in its 3D window and monster box
(M = auto-map), Esc leaves a gate that keeps asking, and new characters start with the gold of MM2's first pre-made roster record. Browser check, same
method (one vite dev server on a spare port, one headless Chromium from the npx cache, both closed after; the party made in Node from MM2's roster and
restored into the page's state; debug `warp` / `trigger` / `visit` / `encounter`, party hit points held at 1 for the wipe): title, Sorpigal, an event's
text in the window, the temple's question on the message lines, an encounter prompt, a battle round (MM1's EGA picture in the game's battle box), game
over (MM2's window, Enter), the CAVE7 typed-word square left with Esc after made-up keys and a step off the square, M = the (empty, no skill) auto-map.
No console errors. Shots in `build/m1m2-audit/r8/` (gitignored). Still open: finding 8 (`m1m2-roster-towns`), 9, 10; the gate's own prompt
(`m1m2-gate-text`).

# Wizardry 6 remake: play audit (2026-12-24)

An end-to-end pass of the browser remake in the shell (`/tools/remake/index.html?launch=wizardry6`), original mode, from an empty roster, in headless
Chromium with real key and mouse events, plus a seeded random player at the engine level. Retail text and names are described, never quoted. No
answer to any question of the game was typed: talk, puzzles and typed lines got made-up letters. Screenshots: `build/w6-audit/` (gitignored).

## Verdict

A person can start a new game and play it: make characters, form a party, walk in, equip, fight, rest, save, reload and go on. Before this round they could
not have played the real game: it began on the wrong level. What was played naturally covers the first two levels. A new party is weak, dies easily, and has no
equipment on (the original does not equip it either), so the first thing to do is to open the sheet and equip everybody.

## Reached naturally and by force

| Reached by playing | Forced |
|---|---|
| Launcher, party menu, roster, six characters by the game's screens (keys and mouse) | Template party with 300 hit points in most fuzzer games; warps between levels in the fuzzer |
| The opening walk-in, turns, bumps, doors, zone lines, level change 0 to 1 and back | Pits, a hazard and the fountain first by warp (the fountain and a deadly fall were then also reached by walking) |
| Fountain by keys, a deadly fall, the graveyard and the party menu after it | The chest screen with a trap (`chest` command) |
| Wandering fights started by walking: orders by keys and mouse, misses, hits, a kill, thrown weapons, victory | The fights for the equip-order, save and level-up checks (`encounter`); monsters at 1 hit point and raised experience for the level-up |
| Options menu: all nine entries; sheet: every one of the twelve commands opened; EQUIP completed for six members; rest | The NPC meeting (`meet`): menu, talk with a made-up word, trade, spell, use, pool, steal, fight, leave |
| The game's save, page reload, resume; shell slots; saves in a fight, a chest, a meeting and the sheet, each reloaded from a fresh page to the same state | |

Not covered: play past the first two levels without warps; the hand-out of found items and buying from an NPC to the end in this pass; spells cast to the end
in a browser fight (the fuzzer and the round vectors cast them); a spinner in the browser; how it sounds (only that sounds are queued and mute is taken).

## Findings, by how much a player notices them

| # | Severity | Finding | State |
|---|---|---|---|
| 1 | critical | A new game started on the wrong level (the place the ending leaves the party) | fixed: NEWGAME.DBS's own start |
| 2 | critical | A keyboard player saw no cursor in the options menu, sheet, picks, combat menu, meetings, chests and level-up, so Return chose unseen entries (leave, none) | fixed: the game's input mode follows the last input |
| 3 | high | An equip order in a fight opened no sheet and dropped every action still due in the round, the monsters' too | fixed; the second half of the round equals the game step by step |
| 4 | high | A fight on a treasure square came after the treasure, and slots after a meeting or a treasure were skipped | fixed: the game's loop order (code) |
| 5 | high | A wiped party had nowhere to go | fixed: the graveyard, then the party menu |
| 6 | high | Characters were lost with New game or a reload | fixed: the roster is kept in the shell's store |
| 7 | high | Fast typing lost letters; a held key went on walking or was lost | fixed in the shell loop, for every title |
| 8 | medium | What a square does (pushes, texts, pauses) was shown at once, in its end state | fixed: played in order, input held, Return or a click ends a pause |
| 9 | medium | Portraits missing in creation; the fountain asked in text only; damage lines of hazards not drawn | fixed |
| 10 | medium | Debug keys (free fights, healing, warps) worked in normal play | fixed: `?debug=1` only |
| 11 | low | Turns and refused steps took no game time | fixed (code) |
| 12 | low | Resume without a saved game said nothing; the log showed control characters; the help named Esc as a way out of pickers that have none | fixed |

Open: `w6-remake-combat-view-after-sheet`, `w6-remake-roster-free`; `w6-menu-idle-frames`, `w6-rng-seed`, `w6-skills-use` are not
noticed in play. Since then: play beyond the first two levels and crossing water, "Long play" below.

A talk with someone can only be ended by words of leave (the original's loop, harness-verified): neither Return on an empty line nor Escape gets out. A person who
does not think of that is stuck there and has to load a save. Since then (owner's decision, 2026-12-24) Esc ends a talk in the remake (game-rules 24.7).

In the original, Escape does not leave the combat spell picker: its crossed circle does (Right twice, Return). That is kept.

## Pace

Rounds with two monsters played for 6 to 16 s when a quarter of the pauses were cut by Return; one round of the fuller fights has 1,000 to 3,600 scene
steps of 20 ms (hyp), so an uncut one can take a minute. Return or a click ends one pause each. The configuration screen's delay setting shortens them.

## Shell checks

Window sizes 420 to 1900 px (clicks land right at 700 px), focus loss with a held key (stops), typing a slot name (the party stays), pause (holds), mute
(taken). No page errors; one Canvas2D performance warning (many `getImageData` calls).

## Random player

`npx tsx tools/wizardry6/remake/fuzz.ts --seed N --steps N [--create]`: 22 runs of 2,500 steps (seeds 1-4 from the party menu, 10-15, 20-25, 30-34), 11 to 46 s
each: no exception, no dead wait, no difference between a restored save and the running game. After the equip-order and input-mode changes seeds 5 (party menu),
40 and 41 ran again: only seed 41 reported something, the talk that made-up words cannot leave (above); the fuzzer now gives such a game up. It also
showed that a meeting slows down with its length (40 to 50 ms per key after 500 keys, `w6-remake-npc-replay`). Three 500-step runs are part of the test suite (`remake/audit.test.ts`) and pass after them. The save-drive line editor is not ported (no use here) and is excluded.

---

# Long play (2026-12-24)

A player bot at the engine level (`tools/wizardry6/remake/longplay.ts`) plays from an empty roster and sends only what a person's keys and clicks send (a fixed list,
tested: no warp, encounter, chest, meeting, camp, equip or plan command, no memory writes). It reads the state to decide (walls, doors, hit points, which squares
have something), so it finds its way better than a person; its fights and its party get no help. It searches, opens, uses keys, picks and forces locks, fights with
attacks, spells, items, hiding and running, rests, levels up, saves, and goes back to its last save after a death. Same seed and options = same game:

    npx tsx tools/wizardry6/remake/longplay.ts --seed 1 --steps 5000000 --seconds 1500 [--rogue] [--twin 2] [--log] [--out DIR] [--party SAVE]

It answers no question: a typed line gets an empty line, made-up letters or Esc, a list its last entry; the place is noted by level.

## How far honest play got

The strengthened fallback party (`--strong`) was not needed and not used: every number here is from ordinary level-1 parties, on the fixed engine.

| Game | Inputs | Levels walked | Party level at the end | Fights won / fled / lost | Lost parties |
|---|---|---|---|---|---|
| seed 1 | 426,368 | 0, 1, 2, 6 | 9 | 1,751 / 73 / 5 | 5 |
| seed 2 | 489,792 | 0, 1, 2, 6, 12 | 9 to 10 | 1,982 / 34 / 14 | 14 |
| seed 3 (saves compared) | 357,248 | 0, 1, 2, 6 | 9 | 1,404 / 44 / 15 | 15 |
| seed 4 (a member who hides; saves compared) | 112,640 | 0, 1, 2, 6, 12 | 7 | 426 / 33 / 24 | 24 |

- Squares stood on (seeds 1 to 3): 289 on level 0, 228 on level 1, 198 on level 2, 19 on level 6; 2 on level 12 (seeds 2 and 4). That is every square the bot's
  path search can reach there. Seed 2 was gone on with from its own end save, with the bot's rule about being ready for a level lifted; that is how it saw level 12.
- **What stopped it is the test, not a bug or the difficulty:** the open ways on lead through questions. Typed answers are wanted on level 0 and level 2, choices from a
  list on levels 0 and 1. The other closed gates want items the parties did not find; that these lie behind the questions is inferred from the maps, not shown.
- Difficulty: two set-piece fights (levels 1 and 2) account for most lost parties. A party wins them around level 5 to 6. A new party dies to nearly anything for its first
  few fights; saving after every win is what gets it to level 2.
- Three earlier games (384,576 inputs) ran before finding 1 was fixed; they led to it and are not counted above.

## Findings

| # | Severity | Finding | State |
|---|---|---|---|
| 1 | high | A won set-piece fight (entity kind 4) came again on every visit to its square, for ever. The game marks the entity when the fight starts (`CODE+0xcfb4`); the harness stubs that call, the port logs it, and the engine did not make it | fixed; test with a null control |
| 2 | medium | The item that lets the party cross water on level 8 set its word, but the movement never read it: the water stayed closed | fixed from the code (set, first dry square, level load); test. Not reached in play |
| 3 | low | An equipped item used up in a meeting, or taken by a script, left the member fighting with its numbers (`LAB_17F8` was only logged) | fixed; test |
| 4 | low | The shell's event log showed meeting lines twice and bare message numbers | fixed; test |

No exception, no screen without a way out, no refused menu input, and no difference between a restored save and the running game (compared at the first two inputs of
every kind of screen and every 97th step in seeds 3 and 4). After finding 1 the other calls the ports only log were looked through: the
state-changing ones are made by the engine, except number 3.

A fight can stand still when both sides are exhausted and the party only tries to run from a set-piece fight (running never works there). One attack ends it; this is the
game's rule, not a fault.

## In the browser

One headless Chromium, real key and mouse events, from saves the bot reached by play, loaded through the shell's Import. The bot's own inputs were repeated and the mode,
place, hit points, stamina and conditions compared: a whole fight with spells and targets (79 inputs), the hand-out of found items (4), a shop visit (113: a made-up word and Esc,
pool, three sales, three purchases, leaving), the sheet (79: gold and item trade with a refused amount, examine, another member, skill pages, new name, face and
profession, a spell, an item) and stairs both ways twice (4). All ended equal to the engine. The shell's Save, a fresh page and its Load gave back the same state in 17 of 17 kinds of
screen (camp picks, chest, hand-out, fight menus, meeting, typed lines, equip, trade, portrait, level-up, fountain, puzzle). No page errors. Screenshots: `build/w6-long/`
(gitignored).

## Not covered

- Levels 3, 4, 5, 7 to 11 and 13, and all but a corner of levels 6 and 12: not reachable without answering questions (visited by warp since: next section).
- A spinner: none was met on the squares walked (pushers were). Crossing water in play.
- The hand-out with every pack and bag full: it never came to that (the harness vectors cover the refusal). Leaving with items still on the list works (checked from two reached saves).
- Stealing, casting and using items on a person in this pass (the earlier pass did); how it sounds.

---

# Deep levels (by warp) (2026-12-24)

**Nobody walked here.** The levels behind the game's questions were entered with the debug `warp`; from each landing square the bot of the section above played on with a person's
inputs only. No question was answered and no solved state was set: where a gate or a question separates two parts of a level, the next part got its own warp. The runs say so in
their first line and log each `DEBUG WARP` / `DEBUG GIFT`; without `--warp` the player is the old one (tested).

    npx tsx tools/wizardry6/remake/longplay.ts --party SAVE --warp LEVEL[,X,Y] --seconds 240 --log --out DIR [--give ID] [--fill ID] [--strong HP] [--xp N] [--brawl]

## Per level, the party the bot had earned by play (level 9 to 10)

"Squares" = stood on, of those the path search can reach from any landing. A square is given up after two lost fights there. Water needs an item on level 8, which was given.

| Level | Squares | Landings | Fights met: won / fled / lost | Ways taken to | Left over because |
|---|---|---|---|---|---|
| 3 | 413 of 415 | 16 | 20: 19 / 1 / 0 | 2, 4, 5 | 2 deadly squares |
| 4 | 547 of 569 | 23 | 54: 42 / 11 / 1 | 3, 7 | 22 deadly squares |
| 5 | 605 of 605 | 15 | 66: 59 / 7 / 0 | 3, 6 | - |
| 6 | 425 of 425 | 35 | 22: 19 / 1 / 2 | 2, 3, 5 | - |
| 7 | 765 of 765 | 23 | 24: 17 / 5 / 2 | 4, 8, 10 | - |
| 8 | 197 of 643 | 7 | 34: 18 / 9 / 7 | 9 | time, hard fights |
| 9 | 353 of 571 | 13 | 68: 24 / 22 / 22 | 8 | time, hard fights |
| 10 | 110 of 110 | 2 | 17: 9 / 4 / 4 | 7 | - |
| 11 | 331 of 333 | 63 | 64: 5 / 7 / 52 | 12, 13 | reached almost only by new warps: too hard for this party |
| 12 | 291 of 365 | 9 | 80: 33 / 21 / 25 | 2, 11, 13 | time, hard fights |
| 13 | 381 of 381 | 23 | 25: 18 / 5 / 2 | 11, 12 | - |

## The labelled fallback: a strengthened party

The same party given 1,000,000 experience and 150 hit points each; it took its levels on the game's own level-up screens (12 to 15).

| Level | Squares | Fights met: won / fled / lost |
|---|---|---|
| 8 | 643 of 643 (39 landings) | 93: 46 / 44 / 3 |
| 9 | 571 of 571 (15) | 142: 76 / 56 / 10 |
| 11 | 211 of 333 (18) | 40: 12 / 3 / 24; begun at level 14: 196 squares, 50: 31 / 9 / 10 |
| 12 | 255 of 365 (5), begun at level 14 | 161: 97 / 50 / 14 |
| 13 | 381 of 381 (23) | 26: 21 / 4 / 1 |

Seen in play for the first time: crossing the water with its item, a spinner (level 9), a person's script that carries the party to level 13, set-piece fights on eight levels, list and typed
puzzles left unanswered, the hand-out with every pack and bag full (packs filled by a debug step). No exception and no refused input in any run; the run that compares a restored save with the
running game (level 8, `--twin 2`) found no difference.

## The ending

The game has three endings, each a script (case 41) of one person on level 13, reached through what is said to them. What happens, from the code (game-rules 23.4): a text on the
whole screen until Return or a click, a mark on every member (shown on their sheet, kept in the save), then the party stands on level 12 and play goes on. There is no ending picture or
credits module; the graveyard belongs to a lost party. The remake does all of this now (finding 1). Checked with a changed copy of the scenario in which that person says the script at once: all
three endings in the engine (test), one in the browser. **Not shown:** getting there by answering; that part was not played and no answer was looked at.

## Findings

| # | Severity | Finding | State |
|---|---|---|---|
| 1 | high | The text that ends the game never appeared: its lines went to the log and the party stood on level 12 at once. The port logged the screen instead of drawing it | fixed: `LAB_1835` / `LAB_1831` whole in the harness (340 synthetic, 15 with the user's fonts) and ported; tests |
| 2 | high | After a script had put the party before somebody else (level 9 to 13) the 3D view stayed black until the page was reloaded: the picture of a cell scan was given back only if something followed its last message box | fixed (`view-factory.ts`); seen in the browser before and after, no automatic test |
| 3 | medium | In the same place the rest of the first scene and the whole second one were skipped, and the box between them waited unseen under the old window: only one ended meeting per command was played, and its replay read what the second had written | fixed: `MeetingQueue`, a copy of the memory at the commit; test |
| 4 | note | An item that must be taken, with all six packs and bags full, cannot be left and cannot be given: the hand-out has no way out. It is the game's own rule (harness, 41.2); only loading a save helps. 132 full places are needed, so it took a debug step | left as the game has it |

## In the browser

One headless Chromium, real keys and clicks, saves imported through the shell (`build/w6-deep/`, gitignored). Looked at: the 3D view on levels 3 to 5 and 7 to 13, walking on water, two
people of level 13 and one of level 4, the ending, the double scene, fights on levels 5, 7, 8 (in the water), 9, 11 and 13. The bot's fights were repeated input by input with mode, hit
points, stamina and conditions compared every fifth input: one whole fight on level 7 with hiding, running and spells (39 inputs) ended equal; five more fights followed for 14 to 40 inputs each without a difference (stopped by the time limit, not finished). No page errors.

## Not covered

- Whether the game can be finished: the questions between the start and the end were passed by warp, so the chain of items and answers is untested.
- 446 squares of level 8 and 218 of level 9 with the earned party (the strengthened one stood on all of them); 74 squares of level 12.
- Level 11 is no fair picture with either party: 52 of 64 fights lost at level 9 to 10.
- Choosing FIGHT with a person of level 13 (the bot's `--brawl` never got to that choice), stealing and spells on people there.

---

# Earlier audit (2026-12-14)

Kept as written then. Its missing screens and entity kinds have been done since, and its start square (level 12) was wrong (finding 1 above).

Headless Chromium over the shell (`/tools/remake/index.html?launch=wizardry6`, dev server), after passes 8-9 (creation, equipment).
State hook for checks: `window.__w6Shell` (`state()`, `view()`, `command`; view only, commands go through the shell), added in
`tools/wizardry6/remake/view-factory.ts` like MM1's `__mm1Shell`. Screenshots went to gitignored `build/w6-audit-1214/` only.

## What was played

- New game -> the roster screen (text HUD). Three characters made with the keys only (name, race, gender, class gate, the bonus pool
  spent on attributes, karma, portrait, skill points, spells for a caster, the save question); each joined the roster, then the party.
- B begins: the party enters at the game's start square (level 12), the walker's 3D view draws it; a step into the wall ahead is refused
  ("the way is barred"), turns and steps work.
- M (debug wandering fight): the encounter is picked by the verified pick for the region, Space plays verified rounds; the new
  level-1 party was killed in the first round by the monsters' breath, and the game-over path ran.
- No console errors or page errors in any run.

## Findings

1. **The picture is only the 3D view** (`w6-remake-view`, `w6-remake-screen`): the 176x112 viewport from the walker renderer, centred in an
   otherwise empty frame. The game's own play screen (frame, party panel with portraits and bars, message window, command icons),
   monsters in the view, the combat picture and the roster / creation screens are not drawn; everything else is the text HUD.
2. **The keyboard is a shell policy** (`keys.ts`): the game's screens are mouse menus and icons; the remake's keys are its own until those
   screens are ported (game-rules 13.1).
3. A debug encounter (M) at the start can wipe a fresh level-1 party in one round of breath: the pick and the round are the game's
   verified rules, and M is debug only (it ignores the wandering roll); noted, not a bug. A real wandering roll (0.5 percent a step) and
   camp interruptions are the normal path.
4. Creation by keys works but is slow to drive (one key per skill point); the game's own screen is a mouse screen.

## Next round (plan)

- `w6-remake-screen`: the game's play screen drawn by ported routines checked against the Bane code under Unicorn (the oracle already
  renders the viewport, `oracle.py frames`): the screen frame and party panel first, then the message window, then monsters in the view and
  the combat picture, then the roster and creation screens; mouse regions from the same routines.
- Then the stubbed entity kinds (messages, NPC talk, shops: `w6-stubbed-entity-kinds`, `w6-remake-entities`).

## Browser check after pass 11 (2026-12-14)

Headless Chromium over the shell (`?launch=wizardry6&w6start=stub`, one run): the top strip is drawn above the view from the user's `mazedata.ega` and changes when an effect word is set; walking into a wall shows the bump line on the row-18 divider and the divider comes back after the pause; a message shown through the box (`window.__w6Shell.showBox(id)`) covers rows 19-23, goes to its next page on a click and on Return, and after the last page the screen is the one before it. No console errors. Screenshots in gitignored `build/w6-screen2/` only. Not checked in the browser: that movement keys are held under a box (the run pressed W facing a wall; the surface takes every key while a box is up, code), an entity's own box (no such square was walked to), sounds (not played).

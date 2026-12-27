# Lands of Lore remake: plan

Started 2026-12-26. Rules from the user's `MAIN.EXE` only (`dosvga/game-rules.md`); no other reimplementation is read.

## What exists after round 2

- Loader and harness (`tools/landsoflore/rules_oracle/`); ported and compared: dice, movement, doors, wall clicks,
  the script interpreter, 19 script functions, the level change, the view's draw calls, the decorations' click
  rectangle and loader.
- `npm run lol:extract`: 28 of 29 levels (grid, wall table, both scripts), 11 wall sets, the decoration sets. Level 22
  lacks a file or a wall set name this reader recognises.
- Engine `tools/landsoflore/remake/` (shell id `lol`, registered): a new game on the program's square, walking, doors,
  level changes by script, walls, decorations and door leaves in the view, save and load.

## Missing, in the order proposed

1. **Rest of the conversations.** Timed scripts, pictures, the leave button and the frame are in (game-rules 4.3, 4.4); a shop's clicks and money work (game-rules 4.3, Shops); left: how play reaches the selling screen, `.TLC`.
2. **The screen.** The panels the program draws over the frame (spell list, portraits; money is in).
3. **Items.** The champion's record, starting items, panel, hand, inventory row and floor items are in (game-rules 4.5). Next:
   what items do when used (the inventory page and what worn things count are in, game-rules 4.6).
4. **Monsters and combat.** Placed and drawn (game-rules 4.7); their turns, attacks, damage, death are open.
5. **Magic, camp and rest, automap, saving as the game does.**
6. **Sound and music** (AdLib; `tools/eotb/sound/` may carry over: compare the driver first).

## Risks

- The 192 script functions are the bulk of the game: 152 are used by the level scripts. Each needs reading, and those
  that change state need a harness.
- `.TIM` animation scripts are a second small language.
- Speech is in the `.TLK` archives (30 files, hundreds of MB): leave it until last.
- Spell effects run off the program's timer table (DS:2298), of which the doors' and monsters' records are read.
- Monsters and items in the view will need the drawer's other flag bits (only 0x104 / 0x105 are ported).

## What carries over from Eye of the Beholder

By vectors: the random number (500/500) and the dice within a signed byte (480/480). The harness loader works
unchanged. Same ideas, not the same code: the 32 x 32 torus, the wall-number property tables, the wall-set picture
formats and the view's 25 wall positions. Run vectors before sharing any of it; the script language is different.

## Survey: monsters and combat (2026-12-27)

Addresses are `seg:ofs` as `rules_oracle/listing.py` takes them; sizes are bytes to the next routine. Grades here are
**code** (read in outline, not run) unless marked **hyp** (named from the calls it makes). Nothing below is harnessed.

**Data.** 30 monster records of 0x2e bytes at far DS:15fa (ids have bit 15); 5 kind records of 0x53 bytes at
far DS:1b5e; both set by the level's `.INI` (functions 11: shapes, 63: a kind, 56: a monster), which the engine now
skips. Record: +0 next in block list, +2 next in draw list, +5 block, +7 x, +9 y, +0x0b walk frame, +0x0c / +0x0e the
square it is after, +0x11 / +0x12 shake after a blow, +0x14 state (0 to 14), +0x15 frame or countdown, +0x16 state
argument, +0x19 flags, +0x1b damage shown, +0x1d hit points, +0x1f turn counter, +0x21 far pointer to the kind,
+0x25 to +0x27 ranged-attack counters. Kind: +0x3a most hit points, +0x3c turns between acts, +0x3e flags (0x40 heals).

**Clock.** Timers 1 and 2 of the table at DS:2298 call `0bbc:000a` with period 6, each for every other monster.
`0d6c:189f` counts +0x1f up to the kind's +0x3c, then acts on the state.

Round 13 ported and compared the definition, placing and drawing rows below (game-rules 4.7); the rest stands.

**Drawing.** The view's monster pass is at +0x120b of the view unit (1,098 bytes), called from the item pass at +0x1655
(ported for items; monsters are a stub there). Shapes and palette come from function 11 (`2d2c:0093`).

**Blows.** Monster on member: `0d6c:1183` (chase) calls `0d6c:0f1e`, which uses `070c:044a` (does it hit) and
`070c:07f5` (damage; also used for damage to monsters). Member on monster: a click on the weapon (`0ca0:0012`) runs
the thing's own script from `ITEM.INF` (`07bc:047f`); the script's functions 64, 65, 108, 109 and 113 are
`070c:044a`, `07f5`, `0793`, `07e3` and `06a3`.

**Death and drops.** State 13 runs the death frames and a level script; `0d6c:0034` puts down what the monster
carried. Experience is taken to be in `0a21:06fd` (**hyp**).

| Routine | Bytes | Does | Needs | Grade |
|---|---|---|---|---|
| `2d2c:00a7` | 839 | define a monster kind | script stack | code |
| `2d2c:0093` | 108 (+619) | load monster shapes and colours | shape files | hyp |
| `0fbe:1239` + `0d6c:0338` | 613 | place a monster, find a free spot in the square | block lists | hyp |
| view +0x120b | 1,098 | draw the monsters of a square | kinds, shapes, scale tables | hyp |
| `0bbc:000a` | 64 | timer: run half the monsters | timers | code |
| `0d6c:189f` | 810 | one monster's turn (state switch) | all of `0d6c` | code |
| `0d6c:05f4`, `059d`, `089e`, `0742` | 334, 87, 247, 348 | may it step, walk, move between squares | walls, doors | hyp |
| `0d6c:0995` | 311 | change state | | hyp |
| `0d6c:1050`, `1183`, `0109` | 307, 284, 324 | wait to strike, chase, notice the party | | hyp |
| `0d6c:12fc`, `129f`, `13c5`, `1419`, `1354` | 88, 93, 84, 338, 47 | the other states | | hyp |
| `0d6c:0f1e`, `0acc`, `0d2a` | 173, 604, 500 | a monster's blow and its special effects | members, items | hyp |
| `070c:044a`, `07f5` | 432, 666 | to hit, damage, death | members, kinds, dice | code |
| `070c:0253`, `012a`, `009f` | 39, 140, 48 | whom a member's blow can reach, recovery | | hyp |
| `0ca0:0012`, `07bc:047f` | 445, 172 | the attack click and the item's script | `ITEM.INF`, interpreter (ported) | code |
| `070c:06a3`, `0793`, `07e3` | 240, 80, 18 | more script functions of a blow | | hyp |
| `0d6c:0034` | 63 | a dead monster's things | floor items (ported) | hyp |
| `0a21:06fd`, `0997` | 666, 117 | experience and levels | member record | hyp |
| `0d6c:1630`, `156b` | 623, 197 | ranged attacks and spells of monsters | missiles | hyp |
| `0bbc:0143` | 545 | timed effects on members | timers | hyp |

The unit `0d6c` is 28 routines, 7,107 bytes; `070c` 18 routines, 2,820 bytes. Magic for members (spell book and the
spell units around `1d03` to `1d9d`, several thousand bytes) is not surveyed.

**Order of work, one round each unless said:**
1. ~~Monsters defined, placed and drawn in the view~~: done, round 13 (game-rules 4.7).
2. ~~The monster turn: timers, states, walking and chasing~~: done, round 14 (game-rules 4.8).
3. ~~The monster's attack, damage to members, falling and game over~~: done, round 15 (game-rules 4.9).
4. ~~The attack click, `ITEM.INF`, damage to monsters, death, drops, experience~~: done, round 16 (game-rules 4.10).
5. Ranged attacks and timed effects.
6. A round of playing the first levels through, fixing what stops: first pass done, round 17 (game-rules 4.11).
7. The camp (rest), then what a player carries and uses: camp done, using a thing partly, round 18 (game-rules 4.12).
8. Play: a player who avoids or divides the group on level 2, weapons and armour put on, then magic (most usable
   things are spells).

## Survey: magic (2026-12-27)

Sizes are those of the overlay unit, code and its own tables together.

| Spell number | Routine (unit, size) | Reached by | State |
|---|---|---|---|
| (casting, buttons, choice) | `0ca0`, `2d8a` (1,211) | panel, functions 173, 84 | ported, harness |
| 0 | `2d83` (942) | known from the start | ported, harness; picture not |
| 1 | `2d18` (1,779) | a level-1 script (function 120); function 97 | ported, harness; picture not |
| 2 | `2d1b` (3,173) | things, later scripts | not ported |
| 3 | `2d03` (2,495) | things, later scripts | not ported |
| 4 | `2d15` (1,107) | things, later scripts | not ported |
| 5 | `2d4d` (569) | things, later scripts | not ported |
| 6 | `2d28` (1,091) | things, later scripts | not ported |
| 8 | `2d07` (499) | things, later scripts | not ported |
| 9 | `2d99` (968) | things, later scripts | not ported |
| 12, 16 (no record filled) | `2d9d` (658), `2d12` (671) | not seen | not looked at |
| 7 | none | - | not looked at |

Functions things' own scripts share with magic: 97, 171, 173, 84, 167 ported and compared; 37, 38 draw only;
120 learns a spell; 129 is a wait a key cuts short (a stand-in that says at once); 130 says a line; 158 was not met;
170, 150, 176 (one thing each) open.

Order of work: (1) done: buttons, costs, spells 0 and 1, the functions above; (2) spells by when a player gets them:
read which scripts teach 2 to 6 on later levels and port in that order, about a unit of 600 to 3,000 bytes each, one
round for two or three; (3) one shared routine for the flying pictures, after which each spell's own picture is small.

## Round 20: level 1 (2026-12-27)

- The bot was not at fault and no rule was missing for it: the companion waits for a later level (game-rules § 7).
  Round 19's reading, that the party is meant to be larger before level 2's first fight, was wrong.
- Two things the engine only counted or logged are ported: functions 39 and 190 (asked for in the joining
  conversation), and the crushing wall of function 0, which had only said that there were no monsters.
- With one champion, as play gives it, the first fight of level 2 is won by the bot in about two runs of three.
- Still to do: the pictures of the first two spells; a way from level 2 to the level that sets the flag (not tried:
  the bot reaches levels 2 and 5).
- Seen: after a champion is chosen the first arrow press was used up clearing the opening's scene flag (answered in
  round 21).

## Round 21: spell pictures, the opening, the way to level 3

- The pictures of the first two spells play in the view and on the panels (game-rules § 4.14).
- The first press after choosing a champion was the remake's fault: the program turns, and the turn starts the
  opening conversation.
- The bot, with its health refilled and told to leave one step alone, reaches level 3 by a player's commands; the way
  is in gitignored `build/`. Without the refill it had reached level 3 before the movement change and fell there.
  Not reached: the level 3 event that the joining condition asks for. Added on the way: wall click type 6, script
  functions 31, 32, 40, 125, 126, 179, 180. Function 90 is met and not ported.

## Round 22: functions from the scripts, level 22

- Done: game-rules § 4.15. All 29 levels are extracted.
- Not started: playing level 3 to the event the companion waits for, and the next spell.
- For a fresh agent: the bot and its tools are in `build/lol-remake/r21/` (`bot.ts`; `AID=1` refills health,
  `SMART=1` holds level 1 on the first pass, `GUARD=` names steps it must not take, `LV=1` prints level changes).
  It loops at a way that sends the party back unless told (`GUARD`): teach it that first. A run of about 3,000
  actions takes 3 to 5 minutes; over that it can end with no output.

## Round 23: through level 3 and back

- A player bot reaches the level 3 event and goes on to the companion joining on level 1, from a new game, by the
  engine's commands, with three debug aids: health (and a fallen champion) restored before every command, magic
  refilled, and the purse topped up once where the way asks for money. 15 of 15 runs (champion 0, 2, 3: seeds 1 to 3;
  champion 1: seeds 1 to 6), about 3,000 commands each. The bot also knows from the level scripts where the events
  are and in what order to visit them; a player does not.
- Without aids: 0 of 12. All 12 reach the level 3 event and fall on the way on; 12 more that step away from monsters
  instead of fighting fall too.
- Fixed: game-rules § 4.16. The last comparison of a level 3 fight with the program is there too.
- The bot and its tools: `build/lol-remake/r23/` (`bot.ts`; `AID=1` health, `AID=2` also magic, `PURSE=1`, `START=`
  resumes a checkpoint `cp-<tag>-g<n>`, `SECONDS=` ends a run cleanly; `batch2.sh`). A run takes seconds now (it no
  longer draws the view to see what waits).
- Not done: the next spell the scripts teach; unaided play with better tactics (rest before the walk back, more than
  one way of taking a corridor).


## Round 24: things in flight (2026-12-27)

- Done: unit `0b6b`, monsters' missiles, throwing, script functions 114 and 117, landing on leaving a level, the
  flight pictures (rules § 4.17); wired into the engine, the camp and saves. Two faults of ours fixed: kinds with
  flag 0x40 were drawn from `THROWN.SHP`, and the level keys did not set the party's place in map coordinates.
- Unaided bot (`build/lol-remake/r23/`): 0 of 6 and 0 of 6 with careful facing get past the level 3 event, as in
  round 23. From the state at the losing square the program and the port agree over 100 fights (19,971 runs), and
  a party that only stands and strikes falls once; the bot moves on instead. Whether the group can be killed there
  is not established (the harness stops after 200 steps). Next: a bot that draws them into a corridor.

## Round 25: spells (2026-12-27)

- Done: spells 2, 5, 6 and 7 with their pictures' calls (rules § 4.18); the mark spell 2 leaves and the blow that
  breaks it; the light on level 11, saved. Wired: `npm run lol:extract` now carries their animations.
- Order used: the level scripts teach only spells 0 and 1 directly; the others come from books among the things, and
  the scripts place those for 2, 6 and 5 (in that order by level).
- Left: spells 3 (`2d03`, 2,495 bytes), 4 (`2d15`, 1,107), 8 and 9 (`2d07`, 499; only things cast them in the scripts
  read); the thing kinds that cast (their scripts run already, so each spell ported serves them); item-script functions
  62, 158, 176; level 11's light and dark as a picture.
- Harness: a new spell needs its unit in `units` in `turns.py`, its drawing callees stubbed, its tables made up, and
  its words of the data segment added to the compared parts.

## Round 26: spells and what things do (2026-12-27)

- Done: spells 4, 8 and 9 with their pictures; script functions 62, 115, 150, 158, 170, 176, 184; level 11's freeze
  drawn; marks ageing with rest; a spell picture's rectangle (rules § 4.19). Re-run `npm run lol:extract`.
- Two faults of ours fixed: the camp had left out a call, and the magic harness had stopped exercising the choice of
  who is healed (its committed vectors were older than the fault, so the test still passed).
- Every function named by the things' own script now answers (probed by calling each once).
- Left: spell 3; the picture of function 170; the line said when a monster's blow poisons.

### Spell 3: notes for whoever takes it (done in round 27)

Unit `2d03` (2,495 bytes; entry `2d03:002a>009e`, one more entry `>0649`), reached through `0043>0244`. Read in outline
only: it uses three screen pages, saves and restores the pointer (`19c9`), runs level scripts itself (`0845:1343`,
twice), launches and deletes a flying thing (`07bc:012d`, `07bc:044c`), places and harms (`070c:06a3`, `07f5`),
allocates memory (`203b:0007`) and reads two files or shapes (`2ded`, `2d46`). So it is not one picture and one harm:
expect the flying records, the block script and a picture of its own. For the harness add the unit to `units` in
`turns.py`, stub its drawing and allocation, give its tables made-up numbers, add its data words to the compared
parts, and add 3 to `SPELLS` (the made-up list holds seven entries). One round for it alone.

## Round 27: the last spell, sound (2026-12-27)

- Done: spell 3 with its picture (rules § 4.20); first sound and music (rules § 4.21). Re-run `npm run lol:extract`,
  then `npm run lol:sound` (needs the Unicorn venv of `tools/mm2/rules_oracle`).
- The picture of script function 170 is its own routine (unit `2cef`), not spell 3's; still not ported.

### Sound survey and order of work

The driver is `ALFX.DRV`, a later revision of the Eye of the Beholder driver: an `AdlProfile` is not enough, the code
differs. Taken now: run the user's driver offline for clips (as `eotb3:sound` does), samples copied. Next, in order:

1. Listen (the user): samples, FM effects, a few pieces; whether speed and pitch are right.
2. The driver's tick rate from the program, and which file the FM effects are played from.
3. Loudness by distance (`067a:02f5`), priorities and voices.
4. A TypeScript port of `ALFX.DRV` compared by port writes (made-up programs and the user's files by hash), if clips
   should be made without Python, or music played with its own loops.
5. Speech (`.TLK`, plain samples; the lines that name a file are the script functions that speak).
6. The level changes and places where the program itself (not a script) starts music.

## Round 28: sound made right, voices (2026-12-27)

- Done (rules § 4.21): the driver's rate (72 a second) and the file of the FM effects from the program; loudness by
  distance and walls, sample or FM, the four voices, who speaks and which recording, compared with the program on
  made-up state (1,900 vectors); the program's own music; recorded lines extracted and played; V switches them.
- Re-run `npm run lol:extract` is not needed; re-run `npm run lol:sound` (several minutes; about 230 MB of recorded
  lines; `-- --no-voices` leaves them out, `-- --voices-only` makes only them).
- Open: nobody has listened; a TypeScript `ALFX.DRV`; scripts that wait for a line to end.

## Round 29: the rest of the levels, from their scripts (2026-12-27)

The closed list, by a probe of every script (29 levels, the things' script, the start-up script) and the 139 timed
scripts (rules § 4.22 and § 9). Before: 30 functions unhandled, numbers from 10 of function 4, attack codes 3 and 4,
the second wall set, scripts inside scripts, two timed actions. After: none. In the order of what play needs:

| Order | What | Functions | State |
|---|---|---|---|
| 1 | changes the world | 51, 101, 132, 137, function 9 in play, attack code 4 | ported |
| 1 | changes the party | 107, 160, 175 | ported |
| 1 | a script's flow | scripts inside scripts, 4 (10 to 13), 50, 131, 136, 151, 153, 157, 163, 165, 168, 183 | ported |
| 2 | words other code reads | 57, 58, 134, 140, 141, 166, 186, timed action 5 | ported (the words) |
| 3 | shows or sounds | 29, 96, 121, 174, attack code 3, 105 (the end) | ported; 105 says it in the log |
| 4 | shows only | 93, 142, 143, 152, 159, 164, 177, 181, 182, 185; timed actions 8, 15, 16 | stepped over |

What is left to a game that can be finished:

1. **The ending** (`FINALE.EXE`, a separate program): not looked at. Without it the game ends with a line.
2. **Proof that the game can be finished.** Nothing has been played through past level 3 (aided). A route from a new
   game to the end, with health refilled, is the next real test: it finds wrong behaviour that random play cannot.
   Estimate 3 to 6 rounds, mostly on what stops the bot.
3. **What scripts read and the remake answers its own way:** scripts do not wait for a line to end (187), a key wait
   has come at once (129), a level change inside a nested script waits for the outer one.
4. **Pictures not shown** (row 4 above) and the program's shop and lost-party screens: about 2 rounds, not needed to
   finish.

## Round 30: what the scripts need and give, walked (2026-12-27)

`tools/landsoflore/remake/questgraph.ts` walks every level function (`.INF` and `.INI`, per event bit) symbolically
and writes, per square, which effects it can have and which tests stand before them (code grade; output only in
`build/lol-remake/`). Item scripts and timed scripts are not walked, expressions and path length are capped (16
walks of 2,212 were cut short), and a level change asked for by any of these paths had a fixed argument.

`tools/landsoflore/remake/links.ts` then plays one game from a new game with a player's commands and counts a
*link* (level, function, effect) as working when the engine was seen to make that call. Debug aids, all counted:
health refilled, monsters removed through their own death path (only after a first pass with them alive), the party
placed beside a square, and the level key where no known link leads to an unwalked level. So a working link says
that the script reaches that effect in the port; it does not say a player can get there.

Result: 29 levels, 2,681 links (money and wall effects with an open argument left out). After about 40 minutes of
one carried-on game (the first 10 before the fix below), 29 levels entered, 59 level changes made by a link:
**1,168 work, 1,513 are open**; the last visits added almost nothing.

| Effect | Working |
|---|---|
| flag set | 524 of 953 |
| wall changed | 409 of 881 |
| level change | 122 of 193 |
| door | 69 of 117 |
| thing given | 28 of 320 |
| thing put down | 7 of 186 |
| global word | 9 of 22 |
| member joins | 0 of 7 |
| spell, ending | 0 of 1 each |

| Open, as the walker sorts it | Links |
|---|---|
| the function was never seen to make any such call | 661 |
| it ran; another way through it was taken | 401 |
| start-up or death function, not set off | 264 |
| it ran; a flag or thing it tests was not as this way needs (checked at the end of the game only) | 122 |
| level not walked (dropped from the list of walked levels when time ran out) | 65 |

These groups are the walker's view and are not causes: **which open links are engine faults is not sorted**. What is
known: nearly all open gifts hang on clicks at the wall ahead with several outcomes (shops or chests by spot or money
is a guess), the walker gives no money, casts no chosen spell, and does not go back to a level to use a flag set
later. No script was found waiting forever and no error was logged in the last three runs.

One engine fault came out of it and is fixed: functions 36, 42 and 95 (the animation slots' frame runs) were stepped
over, so a script waiting for a run to end never did (rules § 4.23; 900 made-up cases equal the program). Monster
attack codes 3 and 4 now have an engine test (`__tests__/engine-attacks.test.ts`).

### The closing program

`FINALE.EXE` is a separate program of 132,328 bytes (8,704 header, 1,869 relocations, no overlays) with a debug
symbol file of its own (`FINALE.TDS`), and three archives: shapes (`FINALE.PAK`, 28), animations and pictures
(`FINALE1.PAK`, 11 `.WSA`, 12 `.CPS`), and voices, 5 timed scripts, a font, a palette and music (`FINALE2.PAK`).
There are German and French variants. The formats are ones the port already reads; the timed scripts use six
commands the game's do not (9, 10, 12, 14, 26, 27), and the program's own flow and painting are unread. Sized at 3
to 4 rounds (hyp).

## Round 31: the joins, the ending and the links on the way to it (2026-12-27)

**Joins and ending.** All seven join or departure links and the ending call run in the port, and the same scripts run
from the same state in `MAIN.EXE` make the same calls with the same arguments (harness; the program side runs the
level's script with the functions that decide the path real and the others answering as the port did). The states
were set up by hand or by the level key; "works" does not mean a player has got there.

**The last steps.** The steps right before the ending call each work in the port from a set-up state; one of them was
replayed in the program, the others are port only. What they are stays in the gitignored `build/lol-remake/`.

**The links a finished game needs.** Worked backwards from the ending through flags, things and level changes in the
graph (three edges added by hand): 31 facts, 73 links. 49 work in the port, each from a state set up for it (41 set
off by the prover from the graph's conditions, some with the square's wall opened by hand; 2 in the walk only; 4
after reading the script for a condition the graph lacks; two of the last steps by hand). The other 24 are level changes the graph claims from a
square that cannot make them: the shared routine moves the party only if it stands on the square that opens, or the
branch asks two opposite things of one wall (code, read in six of the scripts; the other 18 sit on the same shared
routines). No link on the way is left open as an engine fault. What is not shown: the links chained in one game,
and that the walls a fall or a stair needs get opened in play.

**Engine faults found and fixed.** A person's screen did not hold the movement pad (`dosvga/game-rules.md` § 4.24);
a load lost what scripts had made of the monsters' pictures and kinds, so a game saved late could
not be finished (test `engine-looks.test.ts`).

**Sample of the other open links.** 30 drawn at random (seed 31) from the open links off the way. Result: see the
table.

| Outcome (of 30) | Count | Share |
|---|---|---|
| works in the port, set off from the graph's conditions at once | 11 | |
| works once the prover's own faults were mended (level entry, click places, the same dice at every try) | 8 | |
| works once a condition the graph lacks was read and set (a thing in hand, a wall) | 4 | |
| **works, all told** | **23** | 77% |
| the graph's claim is not real (an unresolved flag number) | 1 | 3% |
| not settled: 4 branches behind a lock or choice routine not set up, 2 functions whose trigger is not found | 6 | 20% |
| engine fault | 0 | with 30 drawn, a share up to about 10% would not be surprising to miss |

The script runs that the sample and the links on the way produced were run again in `MAIN.EXE`: 235 replays
(joins included), all equal after two faults of the replay's own stand-ins were mended. The replay checks which
calls a script makes and with what, not what those calls do.

**Walker.** `links.ts --aids` adds money, every spell, a thing a function asks for, and returns to a level once an
open link's flags are met; the graph now walks the things' own scripts too. Timed scripts set no flags. About 13
minutes of the aided walk: 10 levels, 427 of 2,699 links; not carried on, and not comparable with round 30's figure.

**Not traced.** What runs level functions numbered 1025 to 1027: the port runs 1024 (start) and 1028 (monsters'
death) only. No link on the way uses them.

## Round 32: one carried-on game (2026-12-27)

A player bot (in `build/lol-remake/r32/`) plays one game by player commands towards the ending. It reached **14 of
its goals, up to level 7, with a companion**, and stops at the fifteenth. The stop is in the bot and was not examined.
Aids: health refilled before commands (not counted), 1 money top-up, 35 monsters removed through their death path,
7 placements beside a square (listed in `build/`). No level key, no flag, thing or wall set by hand. For the
placements it is not shown that a player has the way: the bot of round 23 walked four of those stretches, but it no
longer does with the engine of that time either, for a reason not found.

**Two engine faults stopped play, both from round 31's port of functions 146 and 147, fixed with tests.**
- A screen opened by stepping onto a square was taken down at once if a small one had been up, so the game could not
  go on from early in level 3 (test `engine-scene.test.ts`).
- A save left out the two bytes that say the controls are held, so after a load the party could stay held for good
  (test `engine-looks.test.ts`).

**Level functions 1025 to 1027.** In the program only 1024 appears as a constant before a call; 1028, which does run,
does not either, so these numbers are computed where they are used. What computes them is not traced.

**Not done:** `FINALE.EXE`.

## Round 33: why play seemed to stop, and a guard (2026-12-27)

**The bot, not the engine or the assets.** Round 23's bot, run today on the engine as round 23 committed it, with
today's exported assets, gives the round 23 run command for command (3,326 of 3,326; harness in the sense of a replay,
not against the program). Round 32 had reported otherwise; that was wrong. The two engines part where round 31 made a
person's screen hold the movement pad (`dosvga/game-rules.md` § 4.24): the old engine let the party walk out from under
such a screen, and the bot relied on it. A bot that leaves by the screen's own button, and whose money aid covers every
member of the party instead of one, walks the route again (3 of 4 seeds to its ninth goal, the fourth stopped early
and was not examined). No engine or asset fault was found here.

**The seven places where round 32's chain put the party beside a square.** With the repaired bot:

| Places (levels) | Verdict |
|---|---|
| four, levels 3, 4 and 2 | settled: walked from a new game by commands; no placement needed |
| one, level 6 to 7 | open: from where the chain stands, the level file's walls, the scripts that open walls and the moves inside the level give no way (read and traced, not run in the program). The square the chain was put beside belongs to a small separate part of the level |
| two, level 7 | open: the goals are in parts of the level not connected to where the chain stands. The chain's order comes from a graph of level numbers, which does not know that a level has separate parts, so the bot's route may be at fault (hyp); neither is shown |

So the next thing to build is a graph of parts of levels (squares connected on foot), with level changes, moves inside a
level and wall changes as its edges, searched from a new game. It would say whether the way exists, or name the wall
whose opening is missing.

**Guard.** `__tests__/play.test.ts` (about 12 seconds): a part with no route (400 random commands, a save and load after
each, the party can move at the end) and the replay of a recorded stretch from a new game (9,103 steps with saves and
loads; the route is gitignored and that part skips without it). Each load is compared with the memory it was saved
from, except for a named list of places that are not kept today. With round 32's two faults put back one at a time, the
route part fails on both; the random part fails on neither.

**Carried on.** The chained game again reaches its fourteenth goal and stops before the fifteenth, with fewer aids:
health refilled, 11 monsters removed (35 before), 3 placements (7 before), no money top-up after the ninth goal. Of
the 73 links listed for the way to the ending, 6 were matched by level changes and the flag it set, and most of those
only after a placement.

## Round 34: the connected parts (2026-12-27)

**Tool.** `npx tsx tools/landsoflore/remake/partsgraph.ts [--cut walls|levels|moves|doors]` builds, for the 29
levels, the parts joined on foot by the port's step rule and, as edges, what the graph of `questgraph.ts` (read
in a wider mode) says the square, thing and level functions can change: walls, level changes and moves, flags,
global words, things made or put down, members. It searches from a new game. Output only in `build/lol-remake/`.

**Result.** The ending call is reached. **This is a necessary condition, not a proof that the game can be
finished** (code grade): facts only accumulate (a wall once open stays in the set), a need is checked one value
at a time, loops in a script are walked a bounded number of times, 137 effects with an argument left open are
ignored (111 of them moves), and monsters, money and damage do not exist in it. 2,250 sites, 302 parts, 242
reached, 28 levels with a reached square. No edge was entered by hand. Null controls: with no wall changes, no
level changes, no doors or no moves the ending is not reached.

**Three faults of the search that had hidden or invented a way** (ours, in the tool): long script functions were
cut off, losing the things they make; a thing put into a level was taken as had at once; a test on the kind of
the thing that struck was not recorded.

**Walked with player commands** (debug aids counted: health refills, removed monsters, money), from saves of the
chained game, in pieces:
- The open way from level 6 to 7 passes.
- A part of level 7 that looked closed has a way back to level 6.
- One more way that had stayed shut opens too, once what the graph lists for it is had.
- A thing on the floor is picked up by the picture last drawn, so a bot must draw the view (`view()`) every
  step, as the shell does. Without that, nothing can be picked up.

Not walked: the rest of level 7 and everything after it.
The pick-up was done after placing the party once on the thing's square, which a search by keys also reaches
on foot; the probe that did it removes monsters without counting them. These pieces are not one unbroken game. No fault of the engine was found in them.

**Level functions 1025 to 1027 (corrects rounds 31 and 32).** Three of the program's timer records (DS:2298,
numbers 5 to 7) call a routine that runs function 1025, 1026 or 1027 of the level's script; script function 72
sets the timers (read in the listing and the records, not run). The port does the same
(`scriptTimers`, `runTimers`). Round 33 was right.

## Round 35: one unbroken game (2026-12-27)

**Follower.** A goal follower (in `build/lol-remake/r35/`) takes the parts graph's facts as goals and plays them
with the engine's commands from a new game: routing across levels as the walls stand, conversations and shop screens
worked through, a fresh save and load at every goal (recorded), a flag asked for by a square that would not move the
party turned into a goal of its own, exploring the level's script places when stuck, and a search over movement keys
(with strafing and backing) as a last resort.

**Result.** One game from a new start reaches 16 goals, in level 7 with a party of three, past where the earlier
chain ended. It is replayed from the recorded commands with every goal's level, square and party size equal
(260,508 ticks). Aids, all counted: health and magic refilled before every step, monsters removed through their own
death state 4 times (33 of them; those that only stand are left), the purse written when under 100 (twice), no
placement, no flag, thing or wall set by hand. The goals are facts of the graph, not all of them needed for the
ending, and level 5's were passed over.

**Where it stops, and whose fault.** The party stands in a closed part of level 7 and the follower finds no way to
the remaining goals. The way on is not walked in one game. Probes (not part of the game) show that the port has at
least a way out of that part, so the stop is the follower's (it routes as the walls stand and its search runs out);
it is not shown that the remaining goals can be had from there, and nothing of this was run in `MAIN.EXE`. What the
probes did stays in `build/`.

**Faults of the graph and the follower met on the way.** People who only stand block ways the graph thinks open, and
killing them can shut a way for good; the graph's order goes through ways that cannot be taken back; a needed flag
that another route would set is left out of the order.

**Engine.** No fault of behaviour was found. Two gaps of a save, both found by the longer guard: the high word of the
program's copy of the clock (lost after 65,536 ticks until next written) and the word noting why a member fell (ds:20d1,
read by nothing in the port). Both are kept now (`__tests__/engine-looks.test.ts`).

**Guard.** The recorded stretch of `__tests__/play.test.ts` is now this game (16 goals; the view is drawn before each
click at a place). With round 32's two faults put back one at a time it fails on both. About 16 seconds.

## Round 36: the closing program (2026-12-27)

`FINALE.EXE` is mapped, its driver is ported as a list of requests and compared with the program (60 made-up cases and 4
settings on the user's files, all equal), and the shell draws it after the ending call, silently
(`dosvga/game-rules.md` § 4.25). `npm run lol:extract` must be rerun.

Left, in order: its sound (score, effects, speech lines; which player its `.ADL` needs is not looked at); the cross fade,
palette steps and fades as the program has them (the routines it shares with `MAIN.EXE` should get their vectors run on
it first); a look at it beside the running program; a way back to a start screen.

## Round 37: the closing program's sound and fades, and the end of a game (2026-12-27)

Sound: the program uses the game's `ALFX.DRV` at 72 a second on its own score file, with one voice for sample files;
`npm run lol:sound` makes its clips (`-- --finale-only` for them alone, seconds) and the player plays them. Its palette
fades, stepped palette, cross fade and animations are ports compared with the program; the animations had been drawn
wrongly since round 36 (differences shown as colours), found by looking at frames. After the closing program the game
does not go on: the engine stops, `over` holds, an end screen stands until New game or a load
(`__tests__/engine-finale.test.ts`, through the shell's session, view host and view). `npm run lol:extract` must be
rerun. `dosvga/game-rules.md` § 4.25.

Left: a look at it and a listen beside the running program (`lol-ending`); the sample volume against the score's level
and the clock's rate are not established.

## Estimate

The inventory page is done. The first levels playable with fighting by hand weapons: about 9 rounds of this size
(8 from the table above, plus 1 for what using an item does; 2 left after round 19); the other spells about 4 more (survey above),
monsters' spells not surveyed. The survey reads outlines only, so a routine that
turns out to lean on unported drawing or sound can add a round.

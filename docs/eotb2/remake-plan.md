# Eye of the Beholder II (DOS): remake plan

Aim: a second title on the EOB1 engine (`tools/eotb/`), with EOB2's own rules proved against `START.EXE` before they
are used. Walking works (below); nothing else does.

## What START.EXE shares with EOB.EXE (`tools/eotb/rules_oracle/eotb2_map.py`)

215 routines named in EOB1's port were compared (instructions, with data and code addresses left out; as of round 21):

| Result | Routines | What it proves |
|--------|----------|----------------|
| same instructions | 6 (dice, monster alert, strength text, two direction helpers, one button drawing) | only that the instructions match: numbers of 0x100 and above are left out of the comparison |
| close (85% or more) | 37 | a starting point for reading |
| changed or not found | 172 | nothing; many may be the same rule compiled another way or with other record sizes |

Run on the harness:

- **Random numbers** (`rand`): 100 of 100 EOB1 vectors equal on START.EXE (0162a3); null control 0 of 100. The store
  order of the two seed words differs, the result does not.
- **Dice** (`roll`): 298 of 300 equal, although the instructions "match": EOB2 divides the draw by 0x8000 where EOB1
  divides by 0x7fff. With 0x8000 all 300 are as START.EXE gives. EOB2's port needs its own divisor.

The second result is why no routine is to be shared on the strength of the comparison alone.

## EOB1's vector sets on both programs (`rules_oracle/eotb2_vectors.py`)

Each set runs on `EOB.EXE` as recorded, then the same made-up state is given to both programs with every address moved
to EOB2's, and EOB2's result is compared with EOB1's. A set is run only where EOB2's routine has been read.

| Set | Cases | START.EXE as EOB.EXE | What differs |
|-----|-------|----------------------|--------------|
| rand | 100 | 100 | nothing |
| roll | 300 | 298 | the dice divide by 0x8000 |
| pass_ (may the party step) | 400 | 400 | nothing for wall numbers below 70; EOB2 has a further rule for wall 0x4A (below) |
| move | 400 | 252 whole, 148 state only | every refused step alike; a taken step writes the same position and counter but does not call the text print EOB1 does, and can rewrite the square entered |
| turn | 40 | 40 | EOB2 marks one more thing for redrawing |
| item-make | 60 | 60 | 600 item records, not 500 (no case fills the table) |
| pass_ with 9-byte blocks (null control) | 400 | 203 | |

The other sets (door, click, vm, force, level, revisit, every item set but item-make, chr-*, mon-*, mis-*, spl-*,
camp-*, chargen-*, create-screen, deco, decor, scene, drop, meetings, adl) were **not run**: their routines read
character, monster or table data whose EOB2 layout is not mapped, or no EOB2 routine has been identified. Nothing is
known about whether they pass.

## Where EOB2 is known to differ (read from the code; harness only where the table above says)

| Thing | EOB1 | EOB2 |
|-------|------|------|
| dice | divides by 0x7fff | 0x8000 |
| level block record | 9 bytes at DS:B894 | 10 bytes at DS:A360, walls and flags at the same offsets |
| position, facing | DS:FBCA, FBCC | DS:6DD2, 6DD4 |
| wall flags, step table | DS:194B, 1790 | DS:2268, 20E9 |
| the side met by a step | a table | facing xor 2 |
| character record | 0xF3 bytes at DS:F580 | 0x159 bytes at DS:E608; character timers at +0x113 and +0x13B (EOB1 +0xAD, +0xD5) |
| item records | 500 of 14 bytes | 600 of 14 bytes, at DS:71CA |
| entering a square (24ec:0076) | leave and enter scripts | the same, plus: a sound text every fourth step, a square whose first wall is 0x1A has its four walls cleared |
| passability (file image 0x1E2D1) | the wall's passable flag and no monster | also: wall 0x4A from the party's square consults a list of up to five places (purpose not traced) |

## Round 1, "walk level 1": done (2026-12-26)

The game's first level is file level 4 (a new game starts there). Shell entry `eotb2` (`tools/eotb2/remake/`, needs
`npm run eotb2:extract`; one registry line in `tools/remake/engines.ts`; until then
`/tools/eotb2/remake/index.html` on the dev server): game profile, level entry equal to the program's loader on all 16
levels, stepping / turning / doors / wall switches equal to `START.EXE`, walls of the view, the program's movement
buttons. Rules: `dosvga/game-rules.md`. Missing, and said on screen: scripts, monsters, items, camp, characters (four
labelled stand-ins), door pictures (a labelled panel), decorations, compass.

## Round 2: level scripts (2026-12-26)

The interpreter (`tools/eotb2/remake/script.ts`, `rules_oracle/script.py`), stairs, teleports, sub-levels and the door
timer's rate; `dosvga/game-rules.md` §§ 6-7. Scripts that ask about items, monsters, characters or a conversation stop
and say so.

## Round 3: the picture (2026-12-26)

Door leaves and buttons, decorations, the wall of force and the compass (`tools/eotb2/scene.ts`,
`rules_oracle/scene.py`), and clicks that test the program's own rectangles; `dosvga/game-rules.md` § 8.

Round 4: items (2026-12-26): floor and niches, the pointer, the script's questions and instructions about them
(`dosvga/game-rules.md` § 10). Carried beyond the pointer: a labelled stand-in bag. Not done: throwing.

Round 5, first step (2026-12-26): the character record and the rules of creation (`dosvga/game-rules.md` § 11); not
wired into the engine.

Round 5, second step (2026-12-26): the party panel, both character pages, hands, pack, quiver, swapping and the armour
class (`dosvga/game-rules.md` §§ 12-13); the party is that of `EOBDATA0.SAV`, or four stand-ins made by `create.ts`. The
stand-in boxes and the bag are gone; saves are v4. Next: the script's questions about characters and the creation
screens.

Round 5, third step (2026-12-26): the scripts' questions and instructions about members (healing, damage and saving
throws, experience and levels) and the two conversation screens (`dosvga/game-rules.md` §§ 14, 15). Save version 5.
The creation screens were not started.

Round 6 (2026-12-26): the creation screens (`dosvga/game-rules.md` § 16); New game asks for a new party or the saved
one. Save version 6. The conversation box's layout is still ours.

## Round 5: monsters that are there and move (2026-12-26)

Records, types and timers, the monsters in the view and their turn (`dosvga/game-rules.md` § 17). A monster beside the
party does nothing and the log says so. Compressed pictures of type 3 are unpacked now (`tools/eotb/remake/extract.ts`
`unpack`). Saves are version 7. Next: fighting both ways, drops and experience.

## Round 6: monsters strike (2026-12-26)

A monster's attack, the hit mark, a member's fall and the end of the game (`dosvga/game-rules.md` § 18). The party
cannot strike back yet. Next: the party's blows (right click on a hand, F and G), monster death with drops,
experience; then throwing.

## Round 7: striking back (2026-12-26)

The party's blows with hand weapons (right click on a hand; F and G), monsters' death with drops and experience, the
members' clocks, poison, paralysis and stone (`dosvga/game-rules.md` § 19). Saves are version 8. Next: throwing and
shooting, then spells and camp.

## Round 8: throwing and shooting (2026-12-26)

Things in flight, throwing, shooting from the quiver, the upper-view throw, script throws, their drawing, the
knocked-out thing and the bursting monster (`dosvga/game-rules.md` § 20). Saves are version 9. Next: spells and camp.

## Round 9: resting (2026-12-26)

Resting hour by hour equals the program on made-up state (`camp.ts`, game-rules section 21); R rests in the remake.
The status line is shown in capitals, as the program's 6x6 font has it (traced in round 10). Camp windows,
memorising and casting are next.

## Round 10: memorise, pray, scribe (2026-12-26)

The rules equal the program on made-up state (game-rules section 22); no window calls them yet. The message line's font
is traced to FONT6 by code (section 23). Next: the camp's windows.

## Round 11: the camp's windows (2026-12-26)

The camp opens from its button or C: rest with its questions (a key breaks it off), memorise, pray, scribe,
preferences, save and load (one shell slot). Drawing calls equal the program's; the main loop is read from the code.
Next: casting.

## Round 12: casting (2026-12-26)

The spell book under the view, the 31 spells that act at once on the party or a member, their member choice, their
timers and their ends (`dosvga/game-rules.md` section 25). Next: the attack spells and monsters' casting, which share
the things in flight; then scrolls, wands and potions.

## Round 13: spells that fly, and monsters' casting (2026-12-26)

The flying attack spells, their harm to monsters and members, monsters' spells, thrown things and holding gaze
(`burst.ts`, game-rules §26). Next: the spells on the squares ahead, touches, conjured weapons and one-monster spells,
then scrolls, wands and potions.

## Round 14: spells on what is near; scrolls, wands, potions (2026-12-26)

Done: `near.ts`, `use.ts`; compared with `START.EXE` on made-up state (`game-rules.md` §§ 27-28). Seen in the browser:
a fireball scroll, a lightning wand, a healing potion. Open: the burst's particle picture, turning, wall of force, the
spell some monsters launch (flying kind 9), uses 7 and 11.

## Round 15: monsters' spells, turning, wall of force, eating, two scenes (2026-12-26)

Done: `game-rules.md` § 29. Seen in the browser: eating on a member's page, a rest, a square that shakes the view.

Missing before the game can be played from start to end, roughly in order: the scenes that still stop scripts (0xE6;
0xE2 kinds 1 to 5); script damage out of a weapon; spells cast by scripts and the pictures scripts show; a playthrough
to find what blocks (none has been made); the ending (not traced); the squares the harness never finished (18);
resurrection and the seeing spells; sound.

## Round 16: a first playthrough; a companion joining, raising the dead (2026-12-26)

`remake/solver.ts` explores with a player's commands, breadth-first over a level's states, a level change being an
outcome (the first game's method). It is not a playthrough to the end. Debug aids, which a player does not have: the
party is the saved or stand-in one, hit points and food are topped up before every action, monsters are taken out.
Routes stay under `build/`.

    npx tsx tools/eotb2/remake/solver.ts [--seconds N] [--states N] [--warp LEVEL] [--from SAVE] [--saves DIR] [--routes FILE]

From a new game it reaches file levels 4, 1 (both sub-levels), 5, 6 and 2. It stops:

| Where | What was seen | Cause |
|---|---|---|
| Level 6 | 7 squares; with keys put in the packs (debug aid), 85 squares and no new level | the explorer does not get the key; past that, not established (states left untried) |
| Level 1 | 130 squares, states left untried | explorer: whether something is missed there is not established |
| Level 2 | a room with no action that changes anything | not established (the remake, the explorer, or the game's own design) |
| Level 4, 5 | walked | nothing seen |

Levels not reached were entered by debug warp and explored briefly: 3, 7, 8 (both sub-levels), 9 to 16. Levels 7 and 11
ran into scripts that cast a spell (not ported, stepped over). No engine error was raised anywhere. The states of these
walks were not compared with `START.EXE`; the comparison of every scripted square from a fresh level entry
(`__tests__/script.test.ts`) stands.

Of the scenes that stopped scripts, those met on the way are ported: a companion asking to join, and raising the dead
(game-rules section 30).

## Round 17: scripted spells, switches, and play compared with the program (2026-12-26)

- Spells cast by a script are let fly; wall switches of types 2 and 8 hand their script 0x40 (a fault: thrown things did
  not set them off); the hand uses with nothing to do print their line (game-rules section 31).
- The explorer's monsters now die and drop what they carry, where before they vanished with it.
- `solver.ts --record FILE` and `rules_oracle/replay.py` run the script runs and wall hits of a walk again in
  `START.EXE`: no difference on the walks tried.
- The three companions' meetings (script instruction 0xE6, kinds 0 to 2) are ported.
- Level 2 has more than one way in. One leads to a small room where the actions tried leave the same state in the
  program as in the port and no script found from there changes its walls; what the program expects of the player
  there is not established. The level's main part is walked (138 squares, states left untried).
- From a new game the explorer reaches levels 4, 1, 5, 6 and 2, and no further: a key for a level 6 lock lies where it
  cannot yet get.

## Round 18: sound, the two stuck places, the ending surveyed (2026-12-26)

- The sound driver is the first game's (game-rules section 32). `npm run eotb2:sound`; the ports' sound calls are heard,
  near and by square, and the camp's Sounds preference stops them. Not listened to by anyone.
- Everything found that changes a wall or moves the party: the party's steps (and the one wall type that vanishes behind
  it), the weapon that breaks a wall, the wall of force and its end, doors moving, closing and being worked, the three
  wall handlers that change a wall, a monster breaking a door, the script's set and toggle wall and its two ways of
  moving the party, a new game and the level loader. The port has each. The camp's story event after a long rest writes
  neither. The search was for stores addressed by the block table and by the party's word; a store through another
  pointer would not show, so this is no proof that there is none.
- So both stuck places stay open: nothing on the list changes the room's walls from inside it (no monster of that level
  can work its door), and no script was found that changes the walls round the level 6
  key and leaves the party on that level.
- The end of the game is located and surveyed (section 33).

## Round 19: the ending (2026-12-26)

The two-stage rule, the ending's script, scroller and last screen, the two finale sound sets and an end state that stops
the autosave are in (`game-rules.md` section 33). Re-run `npm run eotb2:extract` (`ending.json`) and
`npm run eotb2:sound` (about five minutes: the two music loops are long). Tried in the browser from a prepared save
(monster placed, weakened and held still, hit points topped up).

## Round 20: the map of level changes (2026-12-26)

A map of every level change in the scripts was built (in gitignored `build/eotb-remake/map/`; it holds routes and stays
there). Counts only here.

- 1016 level-change instructions make 68 level-to-level pairs (sub-levels counted apart) on 133 squares. 65 pairs are
  real; the other 3 are a script shared with a sub-level that has no wall to work it from.
- All 65 work in the port from one action away (party placed, a needed thing put on the pointer; 102 of the 133
  squares). This shows the link's script, not that the square can be got to.
- One recorded level change per square, run again in `START.EXE` (96 records): the same level asked for in all, none
  different. The replay compares only the level asked, and blanks the old level's scripts once it is.
- Instruction 0xE6 kind 0xFE no longer ends a script (it had ended 12 of the pairs).
- The only way into level 16 from another level without already being there is from level 15.
- The explorer, run level by level from the state the one before left, goes 4, 5, 1, 2. Level 2 to 3 was not found in
  one run (195,000 states, 62,000 untried). Run from the arrival on later levels, it did not find 3 to 6, 6 to 15, 15 to
  16 (both arrivals on 15: every state tried) or 16 to 16.1. None of these is shown to be a fault of the port.
- The two old stuck places are side ways: nothing inside the level 2 room opens it (read from the scripts and walls, not
  proven), and level 6 has other arrivals, from one of which the level 5 stairs are reached from inside.

## Round 21: level 15 (2026-12-26)

Level 15 had three causes; it is now passed in the port from a level 6 arrival to level 16.

- Explorer: its state key held walls, level flags, kinds carried and the party's square, so two states that differed
  only in what lay on the floor were taken as one. The key now also counts what lies on squares with a script.
- A piece not ported: instruction 0xE2 kind 5 (`game-rules.md`, "Scenes"), which the way through needs.
- The prepared start: a walk begun on a later level lacks what play before it would have brought, so the packs were
  filled by hand (debug aid).
- Method: the walk was cut into stages, each ending on a square chosen from reading the scripts (`walk` takes such a
  goal), and the last presses were made by hand, each from the square in front. So this is not one unbroken walk by
  the explorer. Debug aids as before: monsters removed (they drop what they carry), hit points and food topped up.
- Run again in `START.EXE`: 6 records of the level's mechanism, 1 of the new scene and 12 of the last presses
  (with the level change), all equal. Not every step of the way was replayed.
- `record.ts` had dropped every script that asks a question (it counted the place as seen before the script ended).
  Earlier replay counts therefore held no such script.

## Round 22: the other ways (2026-12-26)

The ways 2 to 3, 3 to 6, 6 to 15 and 16's first half to its second are now passed in the port, in stages. One world
state was carried from the level 2 save of the earlier explorer chain (begun as a new game) through 16's second half.

One needed a piece that was not ported (a wall click handler, special 5: forcing a door); the others needed actions the
explorer did not have, or were too large for its searches. No fault of the port was found.

- The stages are not one `follow` route: each ends on a square chosen from reading the scripts, and many presses,
  plates and casts were made with the party put on the square in front first. No chain was played by `follow`.
- Debug aids: monsters removed (they drop what they carry), hit points and food topped up, packs and spell lists filled
  by hand where play before the stage would have done it.
- Levels 7 and 9 to 14 were not played through on the way.
- Explorer: a strike action; `walk` takes a goal; `keepKit`.
- Replays in `START.EXE` of the presses, plates, blows and casts made: all equal. The first tries differed in the
  replay, not the port: the replay had not been given the striking item (DS:CC32), the spell number (DS:DF2A) or the
  answers to more than one question. `record.ts`, `replay.py` and `script.py` now carry them.
- The 776 made-up script vectors and the level hashes regenerate byte for byte.
- 0xE2 kinds 1 and 4 were not needed and are not ported.

## Round 27: the last scenes, and a pass in the browser (2026-12-26)

Done: scene 0xE2 kinds 1, 2 and 4, whom to drop from a full party, the camp's Drop Character, script damage out of a
weapon, the member's name in script messages (they said "someone").

Browser pass by keys and clicks from a new game, saved party, monsters left alive, the driver reading the save only to
steer: walking, several conversations, fights, levels changed, wall presses, a rest with its question, a meal, a save,
a reload and a load. No console errors. Not reached: a forced door, a member's death.

Noted and left:
- A script's picture (0xE3 sub-kind 0xD3) was not shown (done in Round 28).
- A reload starts at the new game screen; the autosave is off unless chosen (the shell's setting).
- Not done: the burst's particles, the rising animation, the main loop's background sound.

## Round 28: the pictures of conversations (2026-12-26)

Done: the pictures and their frame, the moving ones by their waits, the conversation's text window (lines had been
lost), its text in FONT6. Re-run `npm run eotb2:extract`. The scripted squares: 1029 equal, none stopped.

Seen in the browser, from prepared saves (labelled debug: the party put beside a square or given two copied members or
1 hit point): five conversations with pictures, whom to drop from a full party, Drop Character in the camp, a door
forced, a game over. No console errors.

Left: the burst's particles, the rising animation, the main loop's background sound; the longer sequences (0xE6 0xFE
and 0xFF); the fade of a picture; the buttons' places and the text window's own measures (`0x6C800`, `0x6C83A`,
`0x6CC2A`, not traced).

## Not looked at

The script opcodes themselves (`TODO.md` `eotb2-remake-vm`: the run loop at linear 0x27B47 accepts 30, read from
the code), the save format, XGA.OVL, the spell list beyond EOB1's.

## Round 29 (2026-12-26)

- A monster keeps striking a member who lies unconscious until that one is dead: the program's own rule, the port's
  attack equals it from the engine's states (432 attacks).
- The main loop's background sound is ported (`loop.ts`).
- The camp's mark on the pointed member is the program's box (not flashing); answer rows are 12 lines apart.
- Not done: the burst's particles (`0x22F37`, read: up to 150 pixel particles that also read the screen), the rising
  animation, a picture's dissolve, where the program hangs the answers, the long sequences of 0xE6.

## Round 30 (2026-12-26)

- The monster attack equals the program with no differing byte (the earlier 105 came from the comparison itself).
- The doorway animation (0xE6 0xFE) is ported (`portal.ts`); re-run `npm run eotb2:extract`. 0xE6 0xFF is the manual
  check and stays out.
- Conversation text and answer buttons stand where the program puts them; a picture dissolves in.
- Not done, by choice: the burst's particles and the rising animation (short effects that change nothing; the particles
  read the screen back and would need their own comparison).

## Picking this up again

EOB2 is paused until the user has played it. The open rows in `TODO.md` stand in the order a player would notice them;
start with what the user reports. Before a browser check run `npm run eotb2:extract` (and `npm run eotb2:sound`).

## Parties between the three games (2026-12-29)

- New game, third answer: a party of the first game. Sources: save slots of its remake (`eotb/remake/party-file.ts`
  writes them as the parts of `EOBDATA.SAV` the program reads) and `EOBDATA.SAV` copied into
  `data/eotb2/dosvga/`, where the program looks for it. Conversion: game-rules "Taking over the first game's party".
- The third game takes slots of this one (`remake/party-file.ts`), by buttons under its picture.
- The shell's one addition, title-blind: `ViewContext.otherSaves(engine)`, read only.
- Run end to end on the user's files (`__tests__/party-chain.test.ts`) and in a headless browser with the labelled
  stand-in party. Not tried with a party the user played; `EOBDATA.SAV` as a file was not tried in the browser.

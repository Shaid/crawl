# Lands of Lore remake: plan

Started 2026-12-26. Rules from the user's `MAIN.EXE` only (`dosvga/game-rules.md`); no other reimplementation is read.

## What exists after round 1

- Loader and harness (`tools/landsoflore/rules_oracle/`): the program is the same build shape as `EOB.EXE`, so single
  routines run under Unicorn as they did there. Nothing stood in the way.
- Ported and compared: dice, passability, steps, turns, doors, wall clicks of types 1 to 5, the wall-table loader, the
  script interpreter, 9 script functions.
- `npm run lol:extract`: 28 of 29 levels (grid, wall table, script) and 11 wall sets. Level 22 lacks a file or a wall
  set name this reader recognises.
- Engine `tools/landsoflore/remake/` (shell id `lol`; stand-alone page `index.html` there): walking, turning, doors,
  scripts, walls in the view, save and load.

## Missing, in the order proposed

1. **The start and the level change.** How a new game places the party, the script functions that move it between
   levels and load walls (48 is ported; find the level-change call), the `.INI` functions. Then level 1 plays as laid
   out. Also the functions the level scripts call most that are still open (26, 73, 55, 25, 98, 35).
2. **The view and the screen.** Door pictures, decorations (the `.DAT` records, also needed for click rectangles),
   the play frame and compass, the game's font. Compare draw calls with the program as in EOB2.
3. **Text and dialogue.** `.TLC` / `LANDS.ENG`, functions 94, 111, 69, 78 to 80 (`.TIM` animation scripts).
4. **Party and items.** Character records (0xb5 bytes at DS:4ee0, code), choosing a champion, inventory, items on the
   floor and in the hand, shops.
5. **Monsters and combat.** Monster records and their timers, attacks, damage, death.
6. **Magic, camp and rest, automap, saving as the game does.**
7. **Sound and music** (AdLib; `tools/eotb/sound/` may carry over: compare the driver first).

## Risks

- The 192 script functions are the bulk of the game: 152 are used by the level scripts. Each needs reading, and those
  that change state need a harness.
- `.TIM` animation scripts are a second small language.
- Speech is in the `.TLK` archives (30 files, hundreds of MB): leave it until last.
- Real-time timers (doors, monsters, spell effects) need the program's timer table traced; the door period is a guess now.
- The view has not been compared with the program; rotation is the walker's and could be wrong for some facings.

## What carries over from Eye of the Beholder

By vectors: the random number (500/500) and the dice within a signed byte (480/480). The harness loader works
unchanged. Same ideas, not the same code: the 32 x 32 torus, the wall-number property tables, the wall-set picture
formats and the view's 25 wall positions. Run vectors before sharing any of it; the script language is different.

## Estimate

Level 1 playable with its own start, doors, switches, texts and a picture that looks like the game: about 4 rounds of
this size. The first three levels with a party, items and fights: about 10 to 14 rounds.

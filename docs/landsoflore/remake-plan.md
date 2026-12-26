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
   the inventory page, item kinds' scripts.
4. **Monsters and combat.** Monster records and their timers (56), attacks, damage, death.
5. **Magic, camp and rest, automap, saving as the game does.**
6. **Sound and music** (AdLib; `tools/eotb/sound/` may carry over: compare the driver first).

## Risks

- The 192 script functions are the bulk of the game: 152 are used by the level scripts. Each needs reading, and those
  that change state need a harness.
- `.TIM` animation scripts are a second small language.
- Speech is in the `.TLK` archives (30 files, hundreds of MB): leave it until last.
- Monsters and spell effects run off the program's timer table (DS:2298), of which only the door's record is read.
- Monsters and items in the view will need the drawer's other flag bits (only 0x104 / 0x105 are ported).

## What carries over from Eye of the Beholder

By vectors: the random number (500/500) and the dice within a signed byte (480/480). The harness loader works
unchanged. Same ideas, not the same code: the 32 x 32 torus, the wall-number property tables, the wall-set picture
formats and the view's 25 wall positions. Run vectors before sharing any of it; the script language is different.

## Estimate

Level 1 playable with texts, the frame and its people speaking: about 2 to 3 rounds of this size. The first three
levels with a party, items and fights: about 8 to 12 rounds.

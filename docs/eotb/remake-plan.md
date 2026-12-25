# Eye of the Beholder 1 and 2 — remake plan

Goal: both games fully playable in the crawl shell (`docs/remake-architecture.md`). Status of single items: `TODO.md`
here and in `../eotb2/`. Rules and grades: `dosvga/game-rules.md`.

## Reference executables: DOS

| | DOS (chosen) | Amiga |
|---|---|---|
| EOB1 | `EOB.EXE` 264 KB, unpacked Borland C++, 7 overlay units; all 12 levels in PAK files | `eob2` 190 KB, 17 hunks, no symbols |
| EOB2 | `START.EXE` 333 KB, same compiler, 13 units (the same loader opens it) | `EOBII` 300 KB, 57 hunks |

DOS is the original release of both; the Amiga versions are later ports. The DOS files need no unpacking, the two
executables share a compiler and layout style, and single routines run under Unicorn (`tools/eotb/rules_oracle/`).

## Shared and per title

- **Shared (one core):** overlay loader and oracle method, PAK / Kyra compression, VCN / VMP / MAZ readers, the
  first-person compositor, the engine skeleton (commands, events, save as a difference against the user's data
  segment), shell view. Likely also the rule shapes (blocks, wall properties, doors): *hyp* until EOB2 is read.
- **Per title:** data-segment offsets, the script interpreter (EOB1 has 26 opcodes; EOB2's run loop at linear 0x27B47
  accepts 30), level header layout, EOB2 sub-levels (cumulative wall layers), items, monsters, spells, party
  transfer. No EOB1 operand layout may be assumed for EOB2.

## Round 1 (done)

EOB1: RNG, movement, doors, wall clicks, 26 script opcodes, fresh level entry, all harnessed; engine
`tools/eotb/remake/` with walking, level changes, save/load and the view. Renderer fixed for both games.
No party, items, monsters or combat.

## Round 2 (done)

EOB1: items (13 routines) and the object pass of the view (decorations, door leaves, floor items) harnessed; play screen
with party panels, inventory page, hands, floor places and movement buttons; party from the data directory's saved game,
else a labelled stand-in. Not done: using items, plate / throw clicks, camp button, compass needle, the game's fonts and
message texts.

## Round 3 (done)

Timer scheduler, monster groups (notice, move, turn, strike), monster damage, death and drops, party melee, monsters in
the view. `dosvga/game-rules.md` § 11. Next: use of the other items (bows, throwing, food, potions), experience,
character timers, compass needle, button dispatcher, level revisit against the original.

## Round 4 (done)

Character timers, experience, thrown weapons and bows, potions, food, saving throws, compass, attack pose, damage marks, level
revisit. `dosvga/game-rules.md` § 12. Next: spells (camp, scrolls, wands), the button dispatcher, creation.

## Round 5 (done in part)

Spells (book, scroll, wand, monsters' missiles, effect ends), the button records checked against their callbacks, things in
flight and damage marks drawn (`dosvga/game-rules.md` 13). Browser pass with ordinary keys and mouse: stairs down and up,
eating, a potion, an arrow, magic missile, cure light wounds on a member, save and load; the party was a saved game with
spells, a potion and a bow written into a shell slot, since nothing can memorise yet. Seen and left: script opcode E6 is an
unported call on the level 1 stairs; "In hand:" without a name for a food item. Not started: camp, rest, the game's own
messages, character creation.

## Round 6 (done)

Camp (menu, rest, memorise, pray, scribe), the game's messages in its own font, the hit flash, item names, character
creation, force door, name swap and the inventory's second side. A new game in the shell now makes its own party; the
saved-game party is kept only for tests. Saves are v6. Browser pass with ordinary keys from a new game: create four,
camp, memorise, pray, rest, switches, fight, cast, take damage, save, load (no console errors). Not seen there: a
death, scribing, a force door, the name swap, the second inventory side.

## Round 7 (done in part)

Three-line message window, a rest that passes hour by hour and stops at a key, meetings 0..7, the long-play bot, and
the first comparison with EOB2 (`docs/eotb2/remake-plan.md`). Not done: the button dispatcher (`eotb1-remake-clicks`),
the game's own creation and camp layouts and the ability editor, scenes 8 and 9.

## Rules work list

1. Items: records, block lists, `items.*` routines, niches, plates, pointer / inventory (the most frequent script calls).
2. Characters: creation or the savegame / quick-start party, inventory, experience, damage, saving throws.
3. Monsters: timers, movement, perception, attacks; then party melee and missiles.
4. Spells, camp / rest / food, `special` events, dialogue sequences, force door.
5. Timer scheduler and clock rate; door and decoration graphics; the game's own play screen.
6. Save format in and out (decoder exists), endings.

## Rounds

3. EOB1 party and monsters. 4. EOB1 combat, spells, camp; a play audit.
5. EOB2 on the core: its script interpreter and level entry, walking. 6. EOB2 remaining rules; party transfer.

## Risks

- The screens code is in overlays and calls far into graphics libraries: screen harnesses will need more stubs.
- Real-time behaviour depends on the untraced scheduler.
- Copy-protection checks, if present, are only located and skipped; answers are never read out or stored.

Round 8 (2026-12-25): the live button lists and their order (the wall ahead takes a press only on its picture), a
route finder that leaves level 1 by a player's commands (`dosvga/game-rules.md` § 17), the rusting blow, spells out of
the maze, moved monsters, the ending, and the saved party as a second choice at creation. Not done: level 2's way down,
the game's own creation and camp layouts and the ability editor (`eotb1-remake-creation-edit`).


Round 9 (2026-12-26): level 2 passed by a player's commands (`dosvga/game-rules.md` § 17); 4,926 wall and niche clicks
on the engine's own states agree with the program after the niche was put among the click's handlers. A niche and a
lock pressed with the mouse work in the shell. Not done: level 3's way on (`eotb1-remake-bot-level3`), creation screen
and ability editor.

### round 10

The creation screens and the ability editor are the game's (`dosvga/game-rules.md` § 18); re-run `npm run eotb:extract`.
Saves are v8 (v7 loads; a party half made starts again at the boxes).

The creation screen once seen after loading a slot: the dev server had reloaded the page because a source file changed
(its log says so), which starts a new game. No path in the engine does it. A related hazard is real and in the shell:
the autosave (every 60 s by default) also runs on an untouched new game, the slot list is newest first, so after any
reload the first "Load" offers that new game. The player's named slots are not overwritten; the earlier autosave is. (Fixed the same day: the shell autosaves only once a command has been played.)


Round 11: the camp's windows, the hit points and the food bar are the game's (`dosvga/game-rules.md` § 19); re-run
`npm run eotb:extract` (`gfx.json` gains `camp`). Saves are unchanged. Level 3 was not taken up.

Round 13: the camp's Preferences and Game Options work (`dosvga/game-rules.md` § 19.1); Save and Load Game use the
shell slot `eob save`. Saves are unchanged. Level 3 was not taken up.

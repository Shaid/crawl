---
title: Abandoned Places 2 — Status & Open Work
description: What is solved and what remains open for Abandoned Places 2 (Amiga) - levels, view, colours, mechanisms, monsters and close combat match the game's code; missiles, spells and using items are open.
---

The dungeons can be explored and fought through by hand in our browser version.
Magic and shooting are missing. That version is not published, and nothing in it
has been compared with the running game; the checks below compare single
routines.

| Area | What we know | How sure |
|---|---|---|
| Directory and packer | 617 files; all 262 packed ones unpack exactly | Confirmed |
| Tileset geometry | 1,962 of 1,962 records | Confirmed |
| Colours | Half-bright by swapped planes | Read from the code; not compared with a screen shot |
| Level cells and lists | Most flags and all used lists | Confirmed; a few cell bits have no known reader |
| Dungeon view | 1,037 of 1,037 views | Equal pixel for pixel |
| Movement and mechanisms | Every cell, 28,538 commands | Equal to the game's code |
| Monsters and hand blows | 44,800 frames; 336 cases | Equal to the game's code |
| Making a party, items, sheets | 4,840 steps; 1,400 records | Equal to the game's code |
| Speed | One pass of the main loop is 6 ticks | Read; the length of a tick is a guess (120 ms a pass on a PAL machine) |

## Open questions

- How do thrown and shot weapons, missiles and spells work?
- What happens when an item is used or eaten?
- How is a moving gate drawn? Its logic is known, its pictures are not placed yet.
- What are the `.ani` animations and the `bank*` pictures?
- What do the last unexplained cell bits mean?

## What a player could check

1. A corridor on the first level: grey stone, darker with distance, no lime.
2. Level 3 of the dungeon data: wooden beams over dark rubble.
3. A skeleton close up: one tan bone colour, with no orange or blue.

If lime green does show in the game, our reading of the colours is wrong.

The working list is in the
[repository](https://github.com/Shaid/crawl/blob/main/docs/abandonedplaces2/TODO.md).
See also [the overview](../).

---
title: Evil's Doom — Status & Open Work
description: What is confirmed and still open for Evil's Doom (Amiga AGA) - dungeon levels, view and forward movement match the game; objects, monster behaviour, fights and the overland part are open.
---

All 36 dungeon levels can be viewed and walked. The game around them is mostly
unread. The working list is in the
[repository](https://github.com/Shaid/crawl/blob/main/docs/evilsdoom/TODO.md).

| Area | What we know | How sure |
|---|---|---|
| Packing (RNC1, one CrM2 file) | 236 of 236 files unpack | Confirmed |
| Dungeon levels | 36 levels of 30 × 30 cells in five state blocks | Confirmed from the code of all five modules |
| New game | Loads saved slot Y | Read from the code |
| Doors | 288 records on 288 door cells | Confirmed |
| Stepping forward | 32,688 cases | Equal to the game's code |
| Stepping back and sideways, passages | Types and effects | Read from the code |
| Walls, doors, decorations, stairs, monsters in the view | 36 levels | Equal pixel for pixel |
| Palette | 16 colours | Read from the code |
| Items and objects in the view | Two draw commands | Not ported |
| Monster behaviour, characters, fights, spells | A few routines located | Guess |
| `PIC` pictures, screens, icons, fonts | File shapes | Codec of `PIC` not solved |
| Music (31 modules) | The Player 6.0A without its signature | Format known elsewhere, not read here |

## Open questions

- When does the game mark a monster's square, and how do monsters act?
- What do the scripted passages do?
- Does the mirrored wall art start in the right phase? It depends on the steps
  made since the party entered. Our viewer guesses.
- How are the 36 `PIC` pictures packed?

## What a player could check

From the saved start, take one step forward: is the wall art mirrored?

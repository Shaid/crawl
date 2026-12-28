---
title: Abandoned Places — Status & Open Work
description: What is solved and what remains open for Abandoned Places - A Time for Heroes (Amiga) - the dungeon view, movement and close combat match the game's own code; monsters, spells and the world map are open.
---

The dungeons can be drawn and walked. What is missing is everything that moves
by itself, and everything outside the dungeons.

| Area | What we know | How sure |
|---|---|---|
| Disks, directory, packer | 454 records on 5 disks; 427 of 427 packed files unpack exactly | Confirmed |
| Level record | Grid, theme words and ten object lists | Confirmed by running the game's own routines |
| Dungeon view | Walls, doors, decorations, items and monsters | Equal pixel for pixel in 1,302 of 1,302 views |
| Movement and mechanisms | Doors, stairs, teleports, switches, plates, locks | Equal after each of 42,752 commands |
| Item and character records | Damage, weight, bonuses, carrying limits | Equal on 600 made-up characters |
| Close combat, explosion damage | Attack roll, damage, experience | Equal on 1,500 made-up fights |
| Palette | One 16-colour table for all sets | Confirmed; three colours of the fifth plane are uncertain |
| Monsters' movement and attacks, spells | Routines located | Not ported |
| World map, towns, forest levels | Files named | Not traced |
| Text and music | Plain text; TFMX music pairs | Standard formats |

## Open questions

- How do monsters decide where to go, and how do they attack?
- What do the ten other attack kinds and the spells do?
- How does the world map lead to a dungeon entrance?
- How does the separate engine for the 8 forest levels draw them?
- Where do the characters of a new party come from?
- Which of two colour tables is right for colours 5, 8 and 15 when the fifth
  bitplane is used?

The working list is in the
[repository](https://github.com/Shaid/crawl/blob/main/docs/abandonedplaces/TODO.md).
See also [the overview](../).

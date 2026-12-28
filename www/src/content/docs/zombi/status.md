---
title: Zombi — Status & Open Work
description: What is solved and what remains open for Zombi (Amiga), the crawler with one painted picture per location.
---

The map, the art, the sounds, the objects in the rooms and movement are solved.
The game's rules are mostly still ahead. The [overview](../) has the evidence;
the working list is in the
[repository](https://github.com/Shaid/crawl/blob/main/docs/zombi/TODO.md).

| Area | What we know | How sure |
|---|---|---|
| Location grid (`plan`) | 6 floors × 7 rows × 8 columns; ids 1–86 each appear once | Confirmed |
| Exits and movement | Every exit value and the whole move routine | Same results as the game's own code: 2,664 made-up cases and 1,032 on the real map |
| Location → picture | 90 locations use 77 of the 82 frames | Read from the code |
| Objects in the rooms | Item grid, picture sizes, draw positions | Same draw calls as the game's own code |
| Zombies, light, clock | Counts, light classes, hourly movement | Read from the code, not run |
| Cyber Paint `.seq` files | 11 files, 210 frames, 0 decode failures | Confirmed |
| Sounds (21) and music (2) | Sounds exported as WAV; music is standard ProTracker | Confirmed |
| Characters, fights, sleep | Record outline and the fight's timer | Partly read, some fields are guesses |
| Browser viewer | Walks the map and shows objects and the walking figures | Not compared with the running game |

## Open questions

- What is each item number, and what does using it do?
- What do the number fields in a character's record mean, and how does a fight
  play out from start to end?
- What do the actions on places and vehicles do?
- How is `zombi.sys` laid out? It holds a copy of the map with a different row
  length. Low value, so it waits.

## What a player could check

Visit car-park locations 72, 77 and 82: all three should show the same picture.
Their neighbours should share pictures too.

---
title: "Perihelion — Status & Open Work"
description: What is solved and what is open for Perihelion (Amiga) — files, five dungeons, view, palette and movement done; events, battles and characters open.
---

The five dungeons can be walked in our viewer, and all pictures and most sounds
are decoded. The story events and the battles are open. The working list is in
the [repository](https://github.com/Shaid/crawl/blob/main/docs/perihelion/TODO.md).

| Area | What we know | How sure |
|---|---|---|
| File naming (`Table.Dat`) | 99 records; 96 match the 96 files | Confirmed |
| Dungeon maps | Five maps inside the main program | Confirmed |
| Steps, doors, ladders | About 4,000 made-up cases and every real square | Equal to the game's code |
| Dungeon view | All pieces and their places | Read from the code, not compared |
| Palette | One table of 32 colours | Read from the code |
| Portraits, location pictures, battle maps | 32, 6 and 16 | Confirmed from the code |
| Event lists | Eleven lists, sizes certain | What the events do is not read |
| Music and sound | 20 music modules, 13 sounds, 16 effects | Confirmed |
| Battles, characters, conversations | Main routines located | Not ported |

## Open questions

- Which events open which locked doors?
- What are the rules of the battles, and what do the 600-byte records of
  characters and monsters hold?
- How does the travel screen between places work?
- How is the one self-packed picture unpacked?
- What are the dungeons called in the game?

## What a player could check

1. In any dungeon, take one step forward: do the floor and the bricks flip?
2. At the start of the inner city, facing south, a street should run away
   between building fronts; facing west, one front should fill the view.

---
title: Hired Guns — Status & Open Work
description: What is confirmed and still open for Hired Guns (Amiga) - maps, view, stepping, falling and damage match the game's code; weapons, statistics and level machinery are open.
---

All 41 maps can be walked in our viewer. Fighting and most of the machinery in
the levels are open. The working list is in the
[repository](https://github.com/Shaid/crawl/blob/main/docs/hiredguns/TODO.md).

| Area | What we know | How sure |
|---|---|---|
| Packing (RNC1) | 108 of 108 files equal the game's unpacker | Confirmed |
| Figure packer | 31 of 31 files | Equal to the game's unpacker |
| Maps | 41 cubes of 20 × 23 × 23 cells, three planes | Confirmed by the code and by 530 pairs of stairs |
| View | 67 positions, all draws | Equal in 4,100 views; pixels in 820 |
| Player steps, falling, damage | Whole routines | Equal to the game's code |
| Monster steps | The step itself | Equal; what decides on a step is not traced |
| Items and monsters | Two tables found | Positions confirmed, many field names are guesses |
| Weapons, hits, psionics, character statistics | — | Not found in the floppy program yet |
| Lifts, teleports, buttons, pushable blocks | Tables named | Not acted on in the viewer |
| Text, sound banks, front-end screens | File shapes | Not decoded |

## Open questions

- Where are weapon fire, hit detection and psionics in the program?
- How do characters gain experience, and where are their statistics?
- How do the sky colours change from line to line? Our viewer uses a stand-in.
- How are the remaining tables of a map used: lifts, buttons, explosions, texts?

## What a player could check

On the first map, at the start: facing north there are two trees close on the
left and open sky; facing east, a brown building with a door in the middle. If
left and right are swapped, our viewer has the map the wrong way round.

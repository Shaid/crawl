---
title: "Might & Magic I — Status & Open Work"
description: "What is solved and what remains open for Might and Magic I: maps, art, scripts and rules of the DOS version, and the NES version."
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/mm1/dosega/screens/title-0.png" alt="Might & Magic title screen" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted DOS/EGA title sequence, screen 0.</figcaption>
</figure>

The DOS version's files are decoded, and its rules have been rewritten in TypeScript and compared with the game's own code piece by piece. Nothing in it has been compared with the running game.

| Area | What we know | How sure |
|---|---|---|
| Maps | 55 screens of 16 × 16 squares | Confirmed |
| Wall and monster pictures | EGA art, screens and font | Confirmed |
| Symbol file `MM.RSM` | 579 names of routines and data | Solved |
| Rules | Random numbers, making characters, training, fights, 94 spells, treasure, shops, rest | Equal to the game's code |
| Events on the map | 816 marked squares in 55 overlays, 628 handlers | 603 of 604 graded handlers give the same result as the original |
| Screen drawing and sound | EGA drawing routines; PC speaker player | Equal to the game's code; the exact speed is a guess |
| NES version | Pictures, text, monsters, items, mazes, first-person view | Decoded; its events are open |

## Open questions

- How fast did the game's pauses and sounds run on a real PC or XT?
- What do the tables for mapping conditions in the NES version's events mean?
- Can the whole game be finished with our rules? No one has tried yet.

## Corrections published

- This page used to say the address encoding in `MM.RSM` was unsolved. It is
  solved.
- It also said the map scripts had not been disassembled. They have been, and
  rewritten.

"Equal to the game's code" has a fixed meaning here: see [how we check](/method/).
The working list is in the [repository](https://github.com/Shaid/crawl/blob/main/docs/mm1/TODO.md).

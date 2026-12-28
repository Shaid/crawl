---
title: "Eye of the Beholder — Status & Open Work"
description: "What is solved and what remains open for Eye of the Beholder: DOS and Amiga files, the DOS rules, spells, monsters, screens and sound."
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/eotb/dosvga/screens/title-v.png" alt="Eye of the Beholder title screen" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted DOS/VGA title screen.</figcaption>
</figure>

The DOS version's rules, screens and sound are studied routine by routine. Nothing in it has been compared with the running game.

| Area | What we know | How sure |
|---|---|---|
| Files, DOS and Amiga | Pictures, wall sets, levels, items, text | Confirmed |
| First-person view | Walls, doors, decorations, items, monsters | Same drawing calls as the DOS program |
| Rules | Dice, movement, fights, spells, camp, making characters | Equal to the game's code |
| Level scripts | 26 instructions | Equal to the game's code |
| AdLib sound | The driver inside `EOB.EXE` | Same writes to the sound chip; our model of the chip has not been compared with a real one |
| Playing through | Ways found by a program as far as level 7 | With monsters removed or hit points refilled in places |

## Open questions

- Can the lower levels be reached and finished in one unbroken game?
- How do the Amiga version's rules differ, if at all? Only its files were studied.

## Corrections published

Two faults had made our wall pictures wrong in both Beholder games. The backdrop
is stored row by row, and a DOS wall set holds **two** colour tables: bytes 2–17
for the backdrop and 18–33 for the walls.

"Equal to the game's code" has a fixed meaning here: see [how we check](/method/).
The working list is in the [repository](https://github.com/Shaid/crawl/blob/main/docs/eotb/TODO.md).

---
title: "Eye of the Beholder III — Status & Open Work"
description: "What is solved and what remains open for Eye of the Beholder III: the AESOP script machine runs, all 14 levels load, the party maker and music are studied."
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/eotb3/dosvga/screens/chargen.png" alt="Eye of the Beholder III character generation title card" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted title-adjacent screen: the Character Generation card. An isolated game-title screen is not yet identified.</figcaption>
</figure>

The game's own scripts run on our copy of its script machine. Nothing in it has been compared with the running game.

| Area | What we know | How sure |
|---|---|---|
| Resource file `EYE.RES` | Container and directory | Confirmed; about 35% of the file lies outside the directory and is unexplained |
| Bitmaps | 279 of 312 have a known palette | The rest are open |
| AESOP script machine | The interpreter | Equal to `INTERP.EXE` on 726 made-up programs |
| Drawing, text, windows | 34 of the functions scripts can call | Equal to the game's code; others are read only |
| Levels | All 14 load and run | With a test aid; none played through |
| Party maker `CHGEN.EXE` | Rolls, limits, equipment, screens | Equal to the program |
| Music | Played offline by the game's own driver | Nobody has judged it by ear |

## Open questions

- What fills the part of `EYE.RES` that no directory entry points to?
- Which palettes belong to the last 33 bitmaps?
- Do all scripts on the later levels behave? They run without an error, which is not the same.

## Corrections published

This page used to say that the script code blocked any viewer. The script
machine is solved, and the game's scripts now draw the dungeon.

"Equal to the game's code" has a fixed meaning here: see [how we check](/method/).
The working list is in the [repository](https://github.com/Shaid/crawl/blob/main/docs/eotb3/TODO.md).

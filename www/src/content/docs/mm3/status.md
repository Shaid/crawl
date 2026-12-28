---
title: "Might & Magic III — Status & Open Work"
description: "What is solved and what remains open for Might and Magic III: Amiga and DOS files, rules, screens, sound, and faster versions of the Amiga program."
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/mm3/amiga/screens/intro.cc_e1.png" alt="Might and Magic III title screen" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted Amiga intro/title screen.</figcaption>
</figure>

Files, rules, windows, views and sound are all studied, on the Amiga first. Nothing in it has been compared with the running game.

| Area | What we know | How sure |
|---|---|---|
| Containers | 553 files in the Amiga archives, 558 in the DOS one | Confirmed |
| Sprites | 1,811 of 1,811 Amiga frames decode | Confirmed |
| Rules | Fights, all 77 spells, items, services, making characters | Equal to the game's code (about 143,000 cases) |
| Indoor and outdoor view | Drawing lists, objects and monsters | Equal to the game's code; pixels compared for the views tried |
| Windows and menus | Nearly all, at every wait for a key | Equal on made-up text; click areas are read from the code |
| Music and effects | 16 `.mx` files and the player | Same requests to the sound device; nobody has judged it by ear |
| Whole story | Every fact a script asks for can be had | Walked link by link, with monsters removed: this does not show that a party survives the way |
| Faster Amiga versions | [Measured in an emulator](/mm3/drawing-faster/) | Never run on a real Amiga |
| SNES version | 211 packed streams unpack | First survey only |

## Open questions

- Can a party finish the game under our rules, without help?
- Do a few DOS wall and scenery pictures stand in for the right Amiga ones? Only the monsters were checked by eye.
- How do the faster Amiga versions behave on a real machine, in dungeons and over a long session?



"Equal to the game's code" has a fixed meaning here: see [how we check](/method/).
The working list is in the [repository](https://github.com/Shaid/crawl/blob/main/docs/mm3/TODO.md).

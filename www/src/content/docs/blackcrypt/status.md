---
title: Status & Open Work
description: What is solved and what is still open for Black Crypt - formats, rules, sound and the browser version.
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/blackcrypt/amiga/screens/title.png" alt="Black Crypt title screen" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted Amiga title screen.</figcaption>
</figure>

Black Crypt is the title we know best. Every file format is read, and the rules
have been rewritten and compared with the Amiga code. What is left is small.

| Area | What we know | How sure |
|---|---|---|
| File formats | All 26 `bcdf*` files; two 16×11 pictures without a known use | Confirmed |
| Dungeon view | Walls, doors, monsters, items, effects | Equal to the game's code |
| [Game rules](/blackcrypt/game/rules/) | Fights, all 60 spells, monsters' scripts, items, time | Equal to the game's code, with a few parts only read |
| Creatures | All 26 kinds named | From the Windows version's table |
| Sound and music | Effects and MED player | Same register writes |
| Intro, character creation, menus, ending | Whole screens | Equal to the game's code |
| Windows version | `clipper.clp` archive decoded | Confirmed |

The [browser version](/remakes/) runs from the intro to the ending. Nobody has
walked it from the first level to the last, and it has not been compared with the
running game.

## Open questions

- Three of the 95 magical effects (31, 32 and 34) have no known user. Do they
  appear in the game at all?
- Which effect switches the dungeon to colour ramps 5 to 11? The table holds
  them, and we have found nothing that uses them.
- 6 of the 65 locked doors have no lock record. How are they opened?
- How much does the A500's sound filter change the music?

## Corrections published

- [`bcdfp`](/blackcrypt/files/bcdfp/) does not draw the dungeon, and its character
  record had wrong names for food and energy.
- The music is [MED, not OctaMED](/blackcrypt/sound/octamed/).
- The sound bank of six [monster files](/blackcrypt/files/bcdfb-n/) starts later
  than we said.
- 26 of 26 creatures are named. This page used to say that most could not be.

## Where to read the full evidence

- [Amiga formats](https://github.com/Shaid/crawl/blob/main/docs/blackcrypt/amiga/data-structure.md)
- [Game rules](https://github.com/Shaid/crawl/blob/main/docs/blackcrypt/amiga/game-rules.md)
- [Windows formats](https://github.com/Shaid/crawl/blob/main/docs/blackcrypt/dos/data-structure.md)
- [Working list](https://github.com/Shaid/crawl/blob/main/docs/blackcrypt/TODO.md)

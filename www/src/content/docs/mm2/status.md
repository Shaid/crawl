---
title: "Might & Magic II — Status & Open Work"
description: "What is solved and what remains open for Might and Magic II on the Amiga: files, all rules, all 96 spells, the event scripts and the sound."
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/mm2/amiga/textures/intro.png" alt="Might & Magic II title screen" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted Amiga title background: <em>Might and Magic, Book Two</em>.</figcaption>
</figure>

This is the most complete rules study on the site: about 200,000 test cases compare our rules with the Amiga program's own routines. Nothing in it has been compared with the running game.

| Area | What we know | How sure |
|---|---|---|
| Data files | Maps, events, characters, monsters, items, spells, text | Confirmed |
| Pictures | `.32` sheets, `.anm` animations, the DOS `.4`/`.16` files | Confirmed; which part of an `.anm` plays when is partly open |
| Rules | Fights, all 96 spells, training, rest, shops, doors, time | Equal to the game's code |
| Event scripts | A small language with 51 instructions | Equal to the game's code |
| Towns, title, menus, character sheet | Whole screens, compared at every wait for a key | Equal to the game's code |
| First-person view | Every square, facing and light level of the 60 screens | Equal to the game's code |
| Sound | No samples: notes on one computed wave | Same requests to the sound device; nobody has judged it by ear |
| SNES versions | Maps, text and pictures of the European and Japanese games | Partly decoded |

## Open questions

- Which animation block of an `.anm` file is used in which situation?
- Which palette belongs to some of the screens? A few are guesses.
- How do the SNES versions store their events?
- Can the whole game be finished with our rules?



"Equal to the game's code" has a fixed meaning here: see [how we check](/method/).
The working list is in the [repository](https://github.com/Shaid/crawl/blob/main/docs/mm2/TODO.md).

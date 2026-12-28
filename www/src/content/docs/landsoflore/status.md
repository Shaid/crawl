---
title: "Lands of Lore — Status & Open Work"
description: "What is solved and what remains open for Lands of Lore: 29 levels, scripts, fights, magic, sound and the view of the DOS version."
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/landsoflore/dosvga/screens/title.png" alt="Lands of Lore title screen" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted DOS/VGA title screen for <em>The Throne of Chaos</em>.</figcaption>
</figure>

All 29 levels are out, and nearly every routine that matters for play has been rewritten and compared. Nothing in it has been compared with the running game.

| Area | What we know | How sure |
|---|---|---|
| Files | `.PAK` archives, wall sets, shapes, text, animations | Confirmed |
| View | Walls, decorations, items, monsters | Equal pixel for pixel in over 11,000 views; one odd case left |
| Scripts | Level scripts and timed scenes | Equal on made-up scripts; every function the levels call is handled |
| Fights, magic, camp | Monsters' turns, blows, all spells that exist | Equal to the game's code in whole made-up fights |
| Sound | Samples, speech, FM music | Played offline by the game's own driver; loop points are a guess, nobody has judged it by ear |
| Playing through | A program plays from a new game to level 7 | With health refilled and some monsters removed |

## Open questions

- Can the game be finished in one go?
- Is the first hard fight on level 3 meant to be won, or avoided?
- Where exactly does the music loop?

## Corrections published

Older notes said that several archives and level 10 had not been exported, and
that monsters lacked colour. All 29 levels are out, and the monsters are in
colour.

"Equal to the game's code" has a fixed meaning here: see [how we check](/method/).
The working list is in the [repository](https://github.com/Shaid/crawl/blob/main/docs/landsoflore/TODO.md).

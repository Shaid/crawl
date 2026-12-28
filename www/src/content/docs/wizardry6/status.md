---
title: Status & Open Work
description: What is solved and what remains open in Wizardry 6 - Amiga formats and rules, DOS and SNES files, and the browser version.
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/wizardry6/amiga/screens/titlepag.png" alt="Wizardry 6 title screen" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted Amiga title screen for <em>Bane of the Cosmic Forge</em>.</figcaption>
</figure>

The Amiga version is studied down to its rules and screens. The DOS and SNES
versions are studied as files. Nothing here has been compared with the running
game, only routine by routine: see [how we check](/method/).

| Area | What we know | How sure |
|---|---|---|
| Amiga files | Pictures, mazes, text, databases, sounds | Confirmed; some bytes of the character and monster records unexplained |
| Dungeon view | 14 levels | Equal to the game's code in 4,949 cases |
| Making characters, equipment, level gains | Whole screens | Equal to the game's code |
| Fights | Order menu, attacks, spells, items, the drawing of a round | Equal to the game's code, step by step |
| Things on the map | All 25 kinds, chests and traps | Equal to the game's code |
| People | Talking, trading, stealing, their scripts | Equal to the game's code, tested with made-up words only |
| Sound | Player and records | Equal to the game's code; nobody has judged it by ear |
| DOS/EGA | Shared files, overlays, graphics | Confirmed; rules not studied |
| SNES | Opening, art, mazes, view, monsters | Extracted; some wall flags and stairs open |

## Things we learned

- **Monsters never lose heart.** We looked for morale, fleeing monsters and
  surprise in the whole program and found none.
- A chest can appear after a fight, and the code for it works. But no monster in
  the shipped data names one, so it never happens.
- Levels gained are chosen screen by screen by the player, after the loot has
  been shared out.

## The browser version

The unpublished [browser version](/remakes/) uses the game's own screens from the
party menu to the ending, and can show the SNES version's walls and monsters
instead. A test program that plays like a person has reached five levels. That a
party can finish the game with our rules is not shown.

## Open questions

- What do the last flags in the SNES maze mean, and where are its stairs?
- What are the remaining bytes of the character and monster records for?
- Is the speed right? Some pauses are guesses.
- Does the SNES or DOS version play by other rules?

The [working list](https://github.com/Shaid/crawl/blob/main/docs/wizardry6/TODO.md) and the
[game rules](https://github.com/Shaid/crawl/blob/main/docs/wizardry6/amiga/game-rules.md) are in the repository.

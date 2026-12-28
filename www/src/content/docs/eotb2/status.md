---
title: "Eye of the Beholder II — Status & Open Work"
description: "What is solved and what remains open for Eye of the Beholder II: 16 levels, rules, spells, scenes and sound of the DOS version."
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/eotb2/dosvga/screens/intro.png" alt="Eye of the Beholder II title screen" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted DOS/VGA title screen for <em>The Legend of Darkmoon</em>.</figcaption>
</figure>

Nearly all of the DOS program's rules are rewritten and compared. Nothing in it has been compared with the running game.

| Area | What we know | How sure |
|---|---|---|
| Files, DOS | Pictures, wall sets, 16 level files, items, text | Confirmed |
| Files, Amiga | Separate format notes exist | Files only |
| Rules | Movement, fights, spells, camp, making characters | Equal to the game's code |
| Level scripts | All 1,029 scripted squares run | Equal to the game's code |
| Conversations and scenes | Text, choices, pictures | Drawing calls equal; some long scenes open |
| AdLib sound | The first game's driver with small changes | Same writes to the sound chip |
| Links between levels | All 65 work | Each tried on its own, not in one game |

## Open questions

- Can the game be played from start to end? The levels connect, but no unbroken game has been shown.
- A few effects are not drawn yet: the sparks of a burst, some fades.

## Corrections published

This page used to say that the Amiga version had not been started. Its files have
their own notes now.

"Equal to the game's code" has a fixed meaning here: see [how we check](/method/).
The working list is in the [repository](https://github.com/Shaid/crawl/blob/main/docs/eotb2/TODO.md).

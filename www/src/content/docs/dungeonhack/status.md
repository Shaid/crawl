---
title: "Dungeon Hack — Status & Open Work"
description: "What is solved and what remains open for Dungeon Hack: AESOP resources, generated mazes and a first viewer."
---

<figure style="margin:1.5rem 0 2rem;text-align:center;">
<img src="/assets/dungeonhack/dosvga/screens/hack-Main_Screen.png" alt="Dungeon Hack main title screen" width="320" height="200" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;image-rendering:pixelated;" />
<figcaption>Extracted Dungeon Hack main screen/title card.</figcaption>
</figure>

The files are mostly read, and mazes made by the game can be walked in our viewer.

| Area | What we know | How sure |
|---|---|---|
| Resource container, bitmaps, font | Same family as Eye of the Beholder III | Confirmed against the AESOP interpreter |
| Script machine | Shared with Eye of the Beholder III | Equal to that game's interpreter |
| Generated mazes | Walked in our viewer | Doors, monsters and the frame around the view are missing |
| Palettes | 97 of 632 bitmaps still lack one | Open |
| Sound | Sample container read | The playback rate is not known |
| Music | Seven cues found | Contents not decoded |

## Open questions

- Which palette belongs to the last 97 wall, floor and selection bitmaps?
- At what rate does the game play its samples?
- How do the doors look, and how are monsters placed?



"Equal to the game's code" has a fixed meaning here: see [how we check](/method/).
The working list is in the [repository](https://github.com/Shaid/crawl/blob/main/docs/dungeonhack/TODO.md).

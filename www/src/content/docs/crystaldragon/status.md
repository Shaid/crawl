---
title: Crystal Dragon — Status & Open Work
description: What is solved and what is open for Crystal Dragon (Amiga) — codecs, levels, view and movement done; triggers, monsters, items and sound open.
---

The dungeon can be drawn and walked. What the party can do in it is open. The
working list is in the
[repository](https://github.com/Shaid/crawl/blob/main/docs/crystaldragon/TODO.md).

| Area | What we know | How sure |
|---|---|---|
| File naming | Hex file ids built by the game; levels at `level × 9 + 0xCC` | Confirmed |
| `SF` codec | 31 of 31 files exact, nothing left over | Confirmed |
| `SA` picture codec | 86 of 86 files equal the game's own unpacker | Confirmed |
| Levels | 23 levels, 83 regions that tile with no gap | Confirmed |
| Cell types | All eight | Confirmed by the game's drawing and movement code |
| Dungeon view | Walls, doors, frames, decorations | Equal pixel for pixel; items, monsters and darkness are not covered |
| Movement and passages | 120 positions a level | Equal to the game's code |
| Palette | 32 colours in the program | Read from the code; colours 12–15 are placeholders |
| Plates and buttons | The shared trigger routine | Read once, not ported |
| `SQ` codec, sound effects, music | File shapes only | Guess |
| Three overlay programs | Probably intro, character making and ending | Guess |

## Open questions

- Which plate or button opens which door, and how is that stored?
- What do the `SQ` files `01`, `06` and `0b` hold?
- What are the file numbers between two levels, which never ship? Perhaps saved
  levels.
- How do monsters, items and fights work?

## Corrections published

- "A level is one 64×64 grid" was wrong; a level is several regions. See
  [the overview](../#correction-the-single-grid-model-was-wrong).
- "Type 5 is wall, type 1 is floor" was wrong. See [Cells](../#cells).

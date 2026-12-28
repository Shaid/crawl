---
title: bcdfp — Character Creation & Start-up
description: The overlay that makes the party, loads the maps and starts the dungeon - not, as once thought, the one that draws it.
---

`bcdfp` (23,960 bytes) is the HUNK overlay that runs **before** the dungeon. It
draws the character creation screen, loads the map file, hands out the starting
equipment, and leaves the rest to `bcdft`.

> **Correction.** This page used to say that `bcdfp` "contains all the 3D
> rendering". It does not draw the dungeon at all. Its screen-refresh handler,
> which we took for the 3D view, runs a message line and cycles some colours. The
> dungeon view, the monsters and nearly all rules are in the unpacked
> [`bcdft`](/blackcrypt/files/bcdft/) image: the view starts at S_1 `+0x2D46`,
> and the monster drawing at `+0x25B0` and `+0x220F0`.

## What it holds

- The **character creation screen** (`LAB_0068`) and the table of its layout.
- The **sprite blitter** (`LAB_011E`), a mask + colour routine for the interface.
- The **text blitter** (`LAB_0103`).
- The **UI descriptor table** (`LAB_010D`) that drives `bcdfo`'s interface
  elements.
- The **map loader** for [`bcdfs`](/blackcrypt/files/bcdfs/).
- The **class definitions** and the starting equipment.
- The **BCSub** message-port setup.

In creation there is no rolling of dice. The game gives 25 points to share, and
it accepts a party with points left over and a character without a name.

## The character record

Each character is 0xA8 (168) bytes, 4 characters, base `$1758(A5)`:

| Offset | Field |
|--------|-------|
| +0x00 | class (w) |
| +0x02 | name |
| +0x49–4D | the five memorised spells (b) |
| +0x4E / +0x50 | hit points, now and full (w) |
| +0x52 / +0x54 | food / water (w) |
| +0x56 | energy (w) |
| +0x5E | level |
| +0x62 / +0x63 | armour class, now and base (b) |
| +0x64–68 | strength, wisdom, intelligence, constitution, dexterity, now (b) |
| +0x69 | resistance to magic, in percent (b) |
| +0x6E–72 | the same five abilities, full (b) |
| +0x97 / +0x9A | disease / poison (b) |
| +0xA0 | experience (l) |
| +0xA4 | weight carried (l) |

> **Correction.** The first version of this table came from a cheat patch for the
> game. It called food "experience" and energy "gold", and had some abilities in
> the wrong order. There is no gold in Black Crypt.

What the numbers do is on the [game rules](/blackcrypt/game/rules/) page.

Raw notes: [game-rules.md](https://github.com/Shaid/crawl/blob/main/docs/blackcrypt/amiga/game-rules.md).

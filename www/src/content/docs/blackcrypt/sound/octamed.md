---
title: MED Modules
description: The four MMD0 modules Black Crypt plays its music from, the MED player that comes with them, and why it is not OctaMED.
---

The game's music is stored as **MMD0** modules, the format of the tracker MED.
Three are in `bcdfu`:

| Module | Offset | Length |
|--------|--------|--------|
| #1 | 0x002130 | 25,212 |
| #2 | 0x0083AC | 81,696 (largest) |
| #3 | 0x01C2CC | 25,978 |

A fourth is in `bcdfq`, for the intro. It is byte for byte the same as one of the
three.

> **Correction: this is MED, not OctaMED.** We called it OctaMED for a long time,
> and the address of this page still does. The player in `bcdfq` and `bcdfu` is
> the ordinary four-channel MED routine. OctaMED's trick of mixing eight
> channels into four is not in it.

## Where the music plays

Only outside the dungeon: at the intro and at the end of the game. The dungeon
itself has [sound effects](/blackcrypt/sound/8svx/) but no music.

## The MMD0 header

The header is 52 bytes. The fields that matter here:

| Offset | Size | Description |
|--------|------|-------------|
| 0x00 | 4 | Magic: `"MMD0"` |
| 0x04 | 4 | Module length in bytes |
| 0x08 | 4 | Offset of the song (52 = `0x34` in all three) |
| 0x10 | 4 | Offset of the table of blocks (the patterns) |
| 0x18 | 4 | Offset of the table of samples |
| 0x20 | 4 | Offset of extra data |

> **Correction.** This table used to show 2-byte fields. Read as 4 bytes, the
> length at `0x04` gives exactly 25,212, 81,696 and 25,978.

## The player

We rewrote the player in TypeScript and compared it with the original, run in an
emulator. Every write to the Amiga's sound registers is the same, in the same
order. Whether it also *sounds* the same as a real Amiga is not settled, because
the A500 has an analogue filter that we have not measured. See
[how we check](/method/).

Raw notes: [data-structure.md](https://github.com/Shaid/crawl/blob/main/docs/blackcrypt/amiga/data-structure.md) and
[game-rules.md](https://github.com/Shaid/crawl/blob/main/docs/blackcrypt/amiga/game-rules.md), section 30.

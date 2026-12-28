---
title: 8SVX Samples
description: The IFF 8SVX sound samples embedded in the game files.
---

The game's sound effects are stored as **IFF 8SVX** chunks, embedded in `bcdfu`
without a containing FORM wrapper. The raw chunks appear at offset `0x020156`.

## Example — `sky.explosion`

| Chunk | Size | Content |
|-------|------|---------|
| 8SVX | 4 | Type ID |
| VHDR | 20 | one-shot 9,872 samples, no loop, 11,186 Hz, full volume |
| NAME | 20 | `sky.explosion` |
| ANNO | 20 | `Audio Master` |
| BODY | 9,872 | 8-bit PCM sample data |

## The VHDR chunk

| Offset | Size | Field | In `sky.explosion` |
|--------|------|-------|---|
| 0x00 | 4 | samples in the one-shot part | 9,872 |
| 0x04 | 4 | samples in the repeating part | 0 |
| 0x08 | 4 | samples per cycle | 32 |
| 0x0C | 2 | playback rate, samples per second | 11,186 |
| 0x0E | 1 | number of octaves | 1 |
| 0x0F | 1 | compression (0 = none) | 0 |
| 0x10 | 4 | volume, 16.16 fixed point (`0x10000` = full) | `0x10000` |

> **Correction.** An earlier version of this table was 16 bytes long for a 20-byte
> chunk, and read the 32 samples per cycle as a volume of 32. The layout above
> is the standard one, checked against the bytes at `bcdfu` `0x02015A`.

## Effect sound banks

Beyond the 8SVX chunks in `bcdfu`, `bcdfa` holds a raw signed-8-bit PCM effect
sound bank (10 samples, byte-identical to 14 DOS `clipper.clp` sound entries),
and the `bcdfb`–`bcdfn` monster files each end with a raw PCM sound bank. See
[bcdfa](/blackcrypt/files/bcdfa/) and
[bcdfb–bcdfn](/blackcrypt/files/bcdfb-n/).

The dungeon has effects but **no music**. The music plays in the intro and the
ending: see [MED modules](/blackcrypt/sound/octamed/).

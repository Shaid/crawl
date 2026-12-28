# The Bard's Tale I, II and III (Amiga): packed pictures

Reader: `tools/shared/bardstale-pictures.ts`. Pictures are 112 x 88 pixels in 16 colours.

Addresses: every hunk of a program, overlays included, was laid out one after the other from `0x100000`, each start rounded up
to 16 with at least 16 bytes between hunks. The table gives the anchor of each hunk used below.

| Title | Program | Picture file | Hunk start here = place in the program file |
|---|---|---|---|
| BT1 | `bardstale.dat` | `bards_data/pics` | `0x103CE0` = `0x4F18`, `0x1148B0` = `0x188A0` |
| BT2 | `bard` | `bards_data/pics` | `0x104750` = `0x59F8`, `0x1304F0` = `0x1AF88` |
| BT3 | `bard3` | `all.pic` | `0x100000` = `0x28` (code), `0x11EB10` = `0x23C10` (data) |

All numbers are big-endian.

## File table

A table of long offsets, one per picture; the first offset is the size of the table (measured). The loaders seek to
`number * 4`, read a long and seek there (BT1 `0x105A74`, BT2 `0x106724`, BT3 `0x1093FC`).

- BT1: 55 pictures. BT2: 64 entries. BT3: 86 entries, of which the last is the length of the file (measured).
- BT2's entries 25, 30 and 52 are 10 bytes long and unpack to a single byte: there is no picture in them, and the reader throws.
  For 52 the program knows it: it shows picture 47 instead (`0x1066FA`). It also turns numbers above 63 into 0 (`0x1066EE`).

## BT1 and BT2: stored Huffman tree

| Offset in the block | Content | Evidence |
|---|---|---|
| +0 | long, number of unpacked bytes | BT1 `0x11499C`, checked by every read at `0x1149E6`; BT2 `0x1305F0` |
| +4 | long, not used; meaning unknown | the pointer moves on by 8 at once, BT1 `0x1149A8`, BT2 `0x1305F6` |
| +8 | the tree, then the codes, in one bit stream | BT1 `0x114A30`, `0x1149C8` |

- Bits come from the top of each byte (BT1 `0x114A7E`: mask from `0x80` down).
- Tree (BT1 `0x114A30`): bit 1 = a leaf, 8 bits of value follow (`0x114B12`). Bit 0 = a branch: the side for 0, **one bit that is
  read and dropped** (`0x114A5C`), the side for 1. There is room for `0x300` nodes below the root (`0x114B74`).
- A code is followed down from the root: 0 = first side, 1 = second side (`0x1149FE`-`0x114A12`).

`BardstaleHuffmanDecoder` starts at the tree, so a caller puts the cursor 8 bytes after the start of a block.

The unpacked bytes begin with 16 colour words `0RGB` (BT1 `0x105BB8`, use at `0x104906`; BT2 `0x1067DC`). Then:

- **BT1**: the rest, at most `0x4268` bytes, is read (`0x105BCA`) and the still picture is unpacked from its start by run lengths
  (`0x105C82`): a byte 0 ends; `0x80 + n` copies the next n bytes; n repeats the next byte n times. What follows, from the next
  even place, is animation (`0x105C28`).
- **BT2**: exactly `0x1340` bytes are the still picture (`0x1067EE`), without run lengths. Each long holds 8 pixels, the leftmost in
  the lowest four bits, bit 0 of a pixel for plane 0 (`0x106882`). Afterwards every row of 14 bytes in every plane is XORed with
  the finished row above (`0x1069F4`). Up to `0x4650` bytes of animation follow (`0x106812`).

`basePicture` is the buffer as it stands then: 4 planes of 1,232 bytes, plane 0 first, 14 bytes a row. That is after the run
lengths (BT1) or after the XOR (BT2), before the program draws anything over it: BT1 next sets the pixels at the left edge for its
frame (`0x105B10`).

The animation parts are not read here.

## BT3: sliding window with adaptive Huffman codes

A block is a long with the unpacked size, then the stream (`0x109414`, `0x10944E`-`0x109474`). The size is 19,712 in all 85
pictures. The unpacker is `0x100748`; the method is the published one (a 4 KB window with adaptive Huffman codes), with:

- a window of `0x1000` bytes, filled with `0x20` up to the start place `0xFC4` (`0x10076E`-`0x100784`);
- 314 symbols (`0x100434`): 0-255 are bytes, 256-313 a match of symbol - 253 = 3 to 60 bytes (`0x1008FA`);
- 627 tree nodes in order of weight, all leaves starting at weight 1 (`0x100434`); after each symbol the weights on the way to the
  root go up by one, and a node that gets heavier than its neighbours changes places with the last lighter one (`0x100688`);
- a distance: 8 bits give the upper six bits and the code's length by two tables of 256 (`0x100862`, `0x100874`), then
  length - 2 more bits complete the lower six (`0x100884`). The copy starts distance + 1 bytes back (`0x1008EA`). The tables follow
  from the number of codes of each length: 1 of 3 bits, 3 of 4, 8 of 5, 12 of 6, 24 of 7, 16 of 8, counted upwards.
- When the root's weight is `0x8000` the program rebuilds its tree (`0x1006A6`, `0x1004C6`). That routine hands source and target to
  its block move (`0x11D500`) the wrong way round, and in a test the tree was out of order afterwards. It takes 32,454 symbols to get
  there and a picture has at most 19,712, so the game never does; the reader throws.

The result is 4 frames of 4,928 bytes: 56 bytes a row, 88 rows, the left pixel in a byte's upper half, highest bit = plane 3
(`0x100230`). Each byte of frames 1 to 3 is XORed with the same byte of the finished frame before (`0x10960C`). `subFrames` is the
buffer after that.

### Palettes

The game shows a *graphic number*, not a picture number (`0x10935A`). One byte table turns it into a picture (`0x1093A2`; `0xFF` =
none), a second into a palette (`0x109536`); the palettes are 16 colour words each, just before the second table. The numbers are
not the same: from 28 on the graphic number runs ahead of the picture number.

The reader finds the two places in the program by their instructions, takes the table addresses out of them, and uses the first
graphic number that has the picture. No offset is written down.

## The other data files

Notes from our own audit of 2026-11 and the walkers since; none of it was checked against the programs in this round.

- **Shared container.** Every BT1/BT2 data file decodes with the same codec
  as `[u32 size][u32 unused][tree, codes]`; the unused long fits the number of
  bits in the block (BT2 `big_dung`/`title`/`pics`: little-endian, plus 7): 40/40
  single-record files (`big_city`, `big_dung`, `dung_blank`, `bard_screen`,
  `control_panel`, `icon0-4`, the 5 instruments, BT1 `title`, `CITY/bi1..BI9`,
  `city.name`, `city.path`, BT2 `wpics` (one 29,728 B record), `ic`, `title`,
  `bs.anm`) plus directory files BT1 `levs` (16 x 2,048 B), BT2 `levs`
  (25 x 3,072 B), BT2 `citys` (1 x 2,304 + 6 x 512). BT1 `levs` record 0
  begins 484 = 22x22 bytes of 2-bit-per-side wall data then a 484-byte flag
  grid (slack holds leftover Applesoft BASIC source). Instruments decode to
  signed 8-bit PCM (`chant` lag-1 correlation 0.93). `chant/drums/harp/panflu/
  trumpet/dung_blank` are identical in BT1 and BT2. **Probed by the audit
  (single-record scan only re-verified for `pics`), not yet an extractor.**
- BT3 `monsterh`/`monsterl`: no size header; all 41 record spans are
  multiples of 48 — raw 48-byte monster stat records with high-bit ASCII
  names ("Red Dragon", "Unbeliever"), **not graphics**.
- BT3 `maps.hi`/`maps.lo`: 71 records, each `[u32 size][stream packed like the pictures]`; decoded record = 16-byte high-bit name
  ("Lucencia", "Wilderness", "Tower"), width/height byte (0x0C/0x10/0x14),
  then word offsets.
- BT3 `.GRP`: little-endian u16 offset directory (D0WAL: 7 entries,
  14..8864), each record starts with magic `RAW\x18`.
- BT3 `title`/`titlescreen`/`victory`/`finalBardscreen` are IFF ILBM
  (320x200 BMHD). BT1 `c/bardstale.dat` is the same size as `bardstale.dat`
  but differs in 131,281 of 219,456 bytes (scrambled copy, probably copy
  protection); BT1 inventory also gains `bards_data/CITY/` (11 files),
  `data/title`, `c/xxx`, `c/zzz`.

## How it was checked

- The games' own loaders were run under Unicorn (68000) from the picture number on; only file calls, waits, colour setting, memory
  calls and drawing were replaced. What they left in memory equals the reader's result, pixels and palette, for all 55 pictures of
  BT1, the 61 real ones of BT2 and all 85 of BT3.
- Control: with one instruction of the program changed, 4 of 55 (BT1: pictures without a long literal run), 0 of 61 (BT2) and 0 of
  85 (BT3) pictures were still equal.
- BT3's unpacker was also run on made-up bytes: five cases up to 230,000 bytes equal, the control different each time. These are in
  the tests.
- BT1's unpacker was run on the 37 other packed files of BT1 and BT2 (city, dungeon, sounds, icons): all equal, the control 0
  of 37. The earlier reader had the last one to three bytes wrong in 17 of them; the extracted city path and two pieces of
  dungeon art changed by that.
- The results also equal the fingerprints of an earlier reader (55, 61 and 3 errors, 85).

## Open

- The unused long at +4 of a BT1 / BT2 block: the program does not read it (its value fits a count of bits, see above).
- The animations of BT1 and BT2.

## How this was made

Looked at: the user's game files, the three programs' instructions, and fingerprints (sizes and hashes) of an earlier reader's
output. Not looked at: that reader, its notes, its tests, any other picture viewer, web page or third-party source. The adaptive
Huffman method is a published one that was recognised in the program; the code was written from the program's instructions.

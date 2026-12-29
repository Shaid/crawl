# Wizardry 7 Gold (Windows) - data formats

Data: `data/wizardry7/gold/` (gitignored), from the user's GOG installer. `WIZARD.EXE` is PE32 i386, image
base 0x400000; code addresses below are virtual addresses in it. Multi-byte fields are little-endian.
Grades: **confirmed** = compared with the game's own routine or a structural identity with no exception;
**code** = read in the disassembly, not run; **hypothesis** = neither.

## Containers

`MASTER.HDR` (82 bytes, loaded to 0x4B0520): u16 record sizes of the ten `SCENARIO.GLD` sections, then ten u16
counts at +20. The sections follow one another; size x count of the last ends at end of file (**confirmed**).
Section 2 is the level maps (2,768 bytes x 32), section 3 the per-level special data (2,896 x 32) (**code**: the
page sizes the game uses for its `Maze` and `Spec` buffers, 0x4B0524 / 0x4B0526).

## Pictures

Pixels are bytes indexing `PALETTE.DEF` (256 RGB triples, 6 bits each). Decoder: `tools/wizardry7/pictures.ts`.

### Environment sets (`*DATA.VGA`, nine files) - confirmed

| Offset | Size | Field |
|---|---|---|
| 0 | 2 | image count N |
| 2 | 2 | piece count P |
| 4 | 6 N | images: u16 paragraph, u16 offset (file offset = 16 x paragraph + offset), u8 width / 8, u8 height |
| 4 + 6 N | 5 P | pieces: u8 image, s8 x / 8, s8 y, u8 clip / 8, u8 width / 8 (0 = nothing) |
| ... | | raw pixels, image after image |

All nine files are accounted for to the byte. The game's loader is 0x40C388, its drawer 0x4271BB
(`DRAW_MAZE` in its own error text). A piece is drawn at x = 8 (clip + x), row y, taking source columns from
8 x clip, 8 x width of them (cut at x 247); colour 255 is skipped in modes 2 and 3. These are 320x200
coordinates; each pixel is written as a 2x2 block (0x40DDC0). Given a second piece index,
the image of the first is drawn **mirrored** at the second's place. This is Wizardry 6's compose-list scheme
with 8-bit pixels.

The Windows program does not put these pixels on screen in normal play: before drawing it calls 0x427764,
which draws the same image number from `res/bits/<SET>/<n>.BMP` (twice the size) and returns. The `.VGA` pixels
are its fall-back path; the `.VGA` header and piece table are used either way (**code**).

Check against the bitmaps (`tools/wizardry7/compare-bmp.ts`; "equal" = every second pixel has the same index):

| Set | Equal | Note on the rest |
|---|---|---|
| WATRDATA | 16 / 16 | |
| OTWNDATA | 19 / 21 | one 99 %, image 4 58 % |
| CAVEDATA | 25 / 34 | all others at least 94 % |
| TOWNDATA | 60 / 102 | |
| TILEDATA | 12 / 21 | |
| TREEDATA | 21 / 39 | all others at least 90 % |
| MAZEDATA | 18 / 67 | |
| BASEDATA | 1 / 14 | |
| OCAVDATA | 0 / 17 | image 0 is 100 % after rounding; image 1 has no bitmap; 15 bitmaps have other sizes |
| all | 172 / 331 | 84 more at 95 % or above |

The differences are in the bitmaps, not in the decoder's geometry: every image of matching size lines up, and
the decoder's painting equals the game's own `.VGA` drawer (below). The bitmaps look like a later, partly
repainted copy of the art (**hypothesis**).

### Full screens - confirmed by size, checked by eye

`MAINSCRN`, `PCVWSCRN`, `STARSCRN`, `TIT1SCRN`, `TIT2SCRN`, `VIDSCN*`: 64,000 raw bytes, 320x200. All look right
with `PALETTE.DEF`; no bitmap in the installation is the same picture, so they are not compared by pixels.

### Framed pictures (`MON##.PIC`) - confirmed for 78 of 85

u16 frame count, then per frame u8 width / 8, u8 height / 8, u32 file offset; raw pixels. The routine that
draws them is 0x42853A (`DRAW_PIC`), with mirroring, a scale step of `(100 - scale) * 2.56` in 8.8 and a shade
of `scale / 12` limited by the 256-byte table at 0x49FC30. Its pictures are at the resolution of the 640x400
screen (twice that of the `.VGA` art): the routine doubles the position and clip arguments it is given. They hold monsters and also doors, gates, chests,
torches and other fittings.

`MON00, 01, 12, 60, 61, 62, 63` start with a u32 equal to file size - 4 and are **not decoded**.

### Not used by this program

The loaders for `PORTDATA.VGA` (and the nine sets' pixels, above) take bitmaps from `res/bits/`
(portraits: `pca`, `pcb`) (**code**). `PORTDATA.VGA`, the `VBFONT` / `VCFONT`, `VCPORT`, `VPORT` and `VMPNTR` files
are not decoded.

## Maze

Section 2, one record per level number (`tools/wizardry7/maze.ts`). A level is 16 blocks of 8x8 squares; square
index = block x 64 + row x 8 + column. Columns go east (+x), rows north (+y).

| Offset | Size | Field | Grade |
|---|---|---|---|
| 0x090 | 512 | 1024 x 4 bits: value on the square's **north** edge | confirmed |
| 0x290 | 512 | 1024 x 4 bits: value on the square's **east** edge | confirmed |
| 0x490 | 16 | block origin x | confirmed |
| 0x4A0 | 16 | block origin y | confirmed |
| 0x4B0 | 768 | 1024 x 6 bits, a square feature (values 1 and 2 stop something on one side) | code |
| 0x7B0 | 256 | 1024 x 2 bits, the side for the feature | code |
| 0x8B0, 0x930, 0x9B0 | 128 each | one bit per square (square hazards) | code, meaning unknown |
| other bytes | | not traced | |

Packed fields are LSB first (0x431B32 read field, 0x431900 test bit). South and west edges are the neighbour's
north and east. Past the blocks the edge-value routine 0x416137 answers 2 for environment types 1, 3 and 5,
0 for type 6, else 4. `edge()` equals that routine on all 131,072 square / direction pairs of the 32 records
(`verify.ts`; the same query turned a quarter matches only part of them).

The position globals are level 0x4A0FF0, block 0x4A1004, column 0x4A0FFC, row 0x4A1000, grid x / y 0x4A0FF4 /
0x4A0FF8, facing 0x4A1008 (0 north, 1 east).

### Edge values and movement - code

Values 0 to 7 occur. The party's step (0x415ECA) passes values 0, 1 and 5; value 3 plays an animation when
walked into facing it and then passes; 2, 4, 6 and 7 stop it. What each value looks like depends on the
environment: in the maps 4 fills the outdoor areas and 2 the built ones. Water and other square hazards, and
events that change the outcome (the array at 0x4ADD58), are not modelled.

### Environment per level - confirmed by running the set-up

0x486A16 picks an environment type 1..6 for the level number (byte table at 0x486AF1) and loads its sets into
fixed slots (slot 0 built walls, 1 trees, 2 town or cave walls, 4 outdoor ground walls, 5 water, 6 floor) and
some `MON` pictures. The exporter runs that routine, so no table is copied here.

## First-person view

Routine 0x480523 walks the squares ahead and draws through 0x402130 (fill), 0x4271BB (piece) and 0x42853A
(picture); the window is (72,32), 176x112 in the 320x200 coordinates of the calls, 352x224 on the 640x400 screen.
The fill covers columns 2 x0 up to 2 x1 (not including it) and rows 2 y0 to 2 y1.

The walk is **not ported**. `tools/wizardry7/capture_views.py` runs it under Unicorn for every square and facing
and records the three kinds of call; `tools/wizardry7/view.ts` paints the list. The routine is run with the maze
and special records of the level and otherwise zero state, so events that have happened, opened doors, monsters
and items do not show. Picture slots are filled by the start-up and level set-up code; in the town levels (and
level record 0) the walk also draws from a slot (12 or 13) that this level's set-up does not fill, which in play
keeps what an earlier area loaded. The walker leaves those pictures out. Comparison (`oracle/oracle.py` + `verify.ts`): 384 views (12 squares of each level record, one facing each) painted by
`view.ts` equal the whole 640x400 buffer the game's own routines paint, with the bitmap path (0x427764)
switched off. Controls: the next facing matches 4 of them, and drawing the mirrored pieces unmirrored matches
14 of the 361 views that have any (where the mirrored art is hidden or symmetrical). The oracle runs the walk itself, so the captured lists are inside the comparison. What
is not compared is the set-up (which files are in which slot), taken from the same harness, and anything that
play would change.

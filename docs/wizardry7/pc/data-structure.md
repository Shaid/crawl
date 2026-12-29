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
8 x clip, 8 x width of them (cut at a column the routine names); colour 255 is skipped in modes 2 and 3. These are 320x200
coordinates; each pixel is written as a 2x2 block (0x40DDC0). Given a second piece index,
the image of the first is drawn **mirrored** at the second's place. This is Wizardry 6's compose-list scheme
with 8-bit pixels.

The Windows program does not put these pixels on screen in normal play: before drawing it calls 0x427764,
which draws the same image number from `res/bits/<SET>/<n>.BMP` (twice the size) and returns. The `.VGA` pixels
are its fall-back path; the `.VGA` header and piece table are used either way (**code**).

### The bitmap path (0x427764) - confirmed

`tools/wizardry7/bitmaps.ts`; `oracle/bitmap_oracle.py`: all 1,879 (set, piece, mode, placement) cases the
views use or that stand alone, and 384 whole views, equal the program's screen byte for byte.

- The set is recognised by its image count, some also by slot (0x4271BB). `OCAVDATA` matches no case, so its
  pieces are **always drawn from `.VGA`**, although the installation has bitmaps for it.
- Position and width are doubled; rows are bottom-up in the file; index 255 is skipped. The loader keeps a
  256-colour table in front of the pixels, so they start at `14 + 40 + 1024`.
- A few pieces stay `.VGA`, some are turned round by the routine, and it cuts at its own left and right edges.
  Which ones is read from the program's operands at export (`program.ts` `bitmaps`).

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

Values 0 to 7 occur. What each looks like depends on the environment: in the maps 4 fills the outdoor areas
and 2 the built ones; 3 is a door. Movement through them, locked doors and the hazard planes are in
"Square records" below. `maze.ts` `canStepForward` is the static part only and is now used just to choose the
walker's start square.

### Environment per level - confirmed by running the set-up

0x486A16 picks an environment type 1..6 for the level number (byte table at 0x486AF1) and loads its sets into
fixed slots (slot 0 built walls, 1 trees, 2 town or cave walls, 4 outdoor ground walls, 5 water, 6 floor) and
some `MON` pictures. `program.ts` reads those loads from the routine, so no table is copied here.

## First-person view

Routine 0x480523 walks the squares ahead (five deep, five wide), then draws from the far end through 0x402130
(fill), 0x4271BB (piece) and 0x42853A (picture); the window's coordinates, in the 320x200 units of the calls,
are immediates of the walk, and the 640x400 screen doubles them. The fill covers columns 2 x0 up to 2 x1 (not
including it) and rows 2 y0 to 2 y1.

### The walk - ported, confirmed

`tools/wizardry7/walk.ts` (port of 0x480523 and 0x47FDF9, 0x48001E, 0x4802D6, 0x48251D, 0x482C7C, 0x483022,
0x483EB9, 0x484416, 0x484FF9, 0x486705) makes the draw list from a pose and the maze record. The walker calls it
for every frame. Data it needs from the user's files (`export-data.ts`, `program.ts`, `setup.ts`):

| What | Where |
|---|---|
| position and piece tables of the walk | `WIZARD.EXE` data, 0x4A1368 to 0x4A16BF |
| 256-byte shading limits | 0x49FC30 |
| environment type and open-sky flag per level | the switch of 0x486A16 (byte table 0x486AF1, jump table 0x486AA9) |
| where each loaded picture stands | `SCENARIO.GLD` section 8, record n for `MONnn` |

Every number the walk takes from the program's code (piece and frame numbers, per-column argument lists, column
orders, window coordinates, level-specific conditions, the sky colour and sky object constants, the loads per
environment type, the painter's cut lines) is read by `program.ts` from the instructions in the user's
`WIZARD.EXE` at export time into `walk/program.json`; the committed code holds only instruction addresses. The
exception is game logic kept as code: comparisons on wall values and feature codes, grid sizes and depth
limits, and the value assumed past the edge of the blocks (`maze.ts` `outsideValue`).

**Picture records (section 8, 350 bytes, 96).** Read by 0x46B135 into slot memory 0x4AEC80 + 350 x slot when a
picture is loaded. The walk reads +0x38 + 2 x frame + mirror (x) and +0x81 + frame (y), and adds them to its
own positions. The other bytes are not traced.

> **Correction (2026-12-29):** the first round replayed draw lists captured with the picture loader stubbed out,
> so these records were all zero and doors, fittings and other pictures stood in the wrong places. The 384-view
> comparison could not see it, because the program's side had the same zeros. `capture_views.py` is gone.

Comparison (`oracle/walk_oracle.py`, `oracle/oracle.py`, `verify.ts`):

- Draw lists: every square of every block of all 32 level records, four facings: **118,272 of 118,272** equal,
  none without verdict. Each pose also gets its own clock time, animation phase and random(2) answer.
- Pixels: **1,280 of 1,280** views (40 per level) equal the 640x400 buffer the program's own routines paint, with
  the bitmap path (0x427764) switched off.
- Controls, on 7,392 of the lists (every 16th): next facing equal 66, picture records zeroed 6,318, parity wrong
  67, clock six hours later 1,671 (most views show no picture or sky object, so those two stay high). On the
  pixel views: next facing 7, records zeroed 1,187, mirroring removed 35 of 1,222.

The two frames of a door being opened (0x4A1210 = 1, 2) are in the port: **1,240 of 1,240** draw lists equal
(every pose facing a value 3 edge, both frames; control, door drawn shut: 0).

Not in the port, and held off in the program for the comparison: the drifting objects in the sky (picture slot
13, chance-driven), anything an event has put at the looked-at square (0x4A1028..0x4A1040), and anything play
changes in the maze record. The oracle sets up a level with
0x486A16; the per-step set-up 0x4133F4 has the same switch (read, not run). In the levels that do not fill slot
12 or 13, the program keeps what an earlier area loaded; the walker leaves those pictures out.

The DOS program (`DS.EXE`) has not been looked at.

## Square records

Section 3 of `SCENARIO.GLD`, one 2,896-byte record per level (`tools/wizardry7/squares.ts`). The layout is
**confirmed**: the arrays fill the record exactly, on all 32 levels the records are sorted by block, and the
329 first-record indices all match (3,885 records in use, every column and row below 8).

| Offset | Size | Field |
|---|---|---|
| 0x000 | 240 x 2 | word `a` |
| 0x1E0 | 240 x 2 | word `b` |
| 0x3C0 | 240 x 2 | word of bit fields |
| 0x5A0 | 240 | kind (1 to 25, 0 = unused) |
| 0x690 | 240 | column |
| 0x780 | 240 | row |
| 0x870 | 240 | block (255 = unused) |
| 0x960 | 240 | once number: a level flag that switches the record off when set |
| 0xA50 | 240 | byte argument |
| 0xB40 | 16 | first record of each block |

Level flags are 128 bits a level at 0x4AD630, with a copy kept across levels at 0x4B4840. "Once" 1 sets the
first, 2 or 3 both (0x477DC4). Leaving a level copies its flags to the kept set; arriving copies them back.

### Step, doors, hazards

0x415ECA; the direction may be ahead, right, back or left. A record of kind 7 on the party's square gives each
of its four edges a state (0x4ADD58), cleared on every move:

| State | Effect | In the data |
|---|---|---|
| 0 | values 0, 1, 5 pass; 3 passes only walked into facing it (the door opens); others stop | |
| 1, 2 | stops; on a value 3 or 6 edge walked into facing it, the "locked" message | all 60 on value 3 |
| 3 | only value 2 passes (a wall that can be walked through; on an open edge it is a barrier) | 166 on value 0, 4 on 1, 11 on 2 |

Off the sixteen blocks is death. After a move, 0x48709C reads the planes at maze +0x9B0, +0x8B0 and +0x930 with
conditions on the level number: results 2 and 4 are death, 1 and 3 harm the party (which needs a party and is
only reported).

### Kinds

After a step (and after a turn to a facing a record waits for) 0x478599 runs the square's records in order
until one leaves the walking screen. Counts are over all levels.

| Kind | Count | What the port does | Grade |
|---|---|---|---|
| 1 | 555 | stairs and teleports: 200 within the level, 349 to another, 6 to the value that means "no level" | confirmed |
| 2 | 72 | turns the party and throws it some squares, random | confirmed |
| 3 | 179 | a find: text, then another screen (only named) | confirmed up to the screen |
| 4 | 212 | a fight (only named) | confirmed up to the screen |
| 5 | 152 | a meeting (only named) | confirmed up to the screen |
| 6 | 14 | asks about an item the party holds | code, not ported |
| 7 | 241 | edge states (above) | confirmed |
| 8 | 119 | text, or a roll to notice something (only reported) | confirmed |
| 9, 12 | 95, 47 | other screens; not read | not ported |
| 10 | 67 | rewrites the walls around one square | confirmed |
| 11 | 539 | sets or clears a flag if two others agree | confirmed |
| 13 | 21 | flags by the hour | confirmed |
| 14 | 11 | flags by a table of the running game | code, not ported |
| 16 | 874 | text, possibly for one facing | confirmed |
| 17 | 2 | text chosen by counting flags | confirmed |
| 18 | 16 | sets a value of the main loop; meaning not traced | not ported |
| 21 | 79 | moves or changes walls through a routine not traced | not ported |
| 22 | 27 | a test of the party's numbers | code, not ported |
| 23 | 186 | replaces the fitting of a square (maze +0x4B0 / +0x7B0) | confirmed |
| 24 | 63 | flags by a flag (ported) or by a person (not) | flag form confirmed |
| 15, 19, 20, 25 | 113, 186, 0, 15 | nothing on arrival; 25 and 7, 8 are read by a command of the party (0x47A7D1), 19 by another (0x40652E) | code, not ported |

"Confirmed up to the screen": whether the screen opens, its text and the flags are compared; what happens on it
is not.

The text of kinds 3, 8, 16 and 17 is a window (0x4782A6) showing the messages from the record's number up to
the first number that does not exist (**code**). Kinds 2 and others put one message on the message line.
How the program lays a line out, and any codes inside it, are not traced.

The numbers in the program's code (message numbers, the levels of the hazard planes, the stair styles, the
"no level" value) are
read from the user's `WIZARD.EXE` by `squares-program.ts`.

### Comparison

`oracle/squares_oracle.py` runs 0x478599 and 0x415ECA under Unicorn with drawing, sound, the change log and the
party screens left out; `verify-squares.ts` compares position, facing, screen, record cursor, awaited facing,
edge states, both flag sets, the maze bytes and the list of messages.

- The user's levels: 15,472 of 15,472 runs on squares with records (four facings, flags clear and random) and
  113,149 of 113,149 steps (every square of the used blocks, four directions, random flags and edge states) equal;
  19 runs without verdict (a square of level record 30 with two forced-move records whose throws do not end
  within the instruction limit).
- Made-up maps and records: 1,440 of 1,440 cases equal.
- Controls (every third case): results still equal, of 42,874: facing turned 111, flags cleared 21,316, clock twelve
  hours on 42,861, hazard planes ignored 40,582 (few squares depend on the last two).

Not compared: the turn (0x4157A6, code), the change log the program replays when a level is loaded again
(0x437ADC / 0x41379D; the port keeps the changed maze), loading a level (0x413D7C runs, its file reading is
replaced), the party's harm, and nothing against the running game.

## Messages - confirmed (Windows)

`tools/wizardry7/messages.ts`. `MSG.HDR` is loaded whole to 0x4B10A0: u16 count (1,998), then 7-byte records,
in ascending order (binary search, 0x467D5E):

| Offset | Size | Field |
|---|---|---|
| 0 | 2 | first message number of the run (signed) |
| 2 | 2 | offset of that message in its block |
| 4 | 1 | how many more numbers the run holds |
| 5 | 2 | block of `MSG.GLD` (1,024 bytes each) |

A message is a length byte and that many bytes, not packed. 0x467E33 reads the run's block, steps over the
messages before the wanted one, and reads on into the next block if the bytes cross its end (never the length
byte). The longest is 71 bytes. The meaning of bytes inside a message (line breaks, names) is not traced.
Comparison (`oracle/msg_oracle.py`, `verify.ts`): all **11,018** numbers the index covers give the same
destination buffer as the program's routine, and 3,201 neighbouring numbers it does not cover are missing in
both (control: the following number's message matches 631, so there are many repeats or empty entries).

### DOS release (`MSG.HDR`, `MSG.DBS`, `MISC.HDR`)

Same numbering, packed as in Wizardry 6. Worked out from the files; **not** compared with `DS.EXE`.
`MSG.HDR`: u16 count, then 6-byte records: s16 first number, u16 offset, u8 further numbers, u8 block
(1,024 bytes). Entry: u8 count of the bytes that follow, u8 decoded length, code bits, first bit highest.
`MISC.HDR`: 256 nodes of two s16; negative = minus the next node, otherwise the byte of text. Of 11,018 numbers
the two releases share, **11,016** decode to the Windows bytes exactly (two differ; one number is DOS only).

## Other header

`DISK.HDR` is loaded to 0x4B0B60: a u16, two more bytes, ten u32 section offsets of `SCENARIO.GLD`, then
record-number tables of 32, 96, 256, 256 and 96 bytes that the record reader 0x468023 goes through. In the
shipped file every table is the identity.

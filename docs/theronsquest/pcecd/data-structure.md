# Dungeon Master: Theron's Quest (PC Engine CD, USA) — data structure

Source: the user's `data/_unexplored_/Dungeon Master - Theron's Quest (USA).chd`,
extracted with `chdman extractcd` to `data/theronsquest/pcecd/tq.{cue,bin}`
(gitignored). Code: `tools/theronsquest/pcecd/`.

Grades: **confirmed** = a closed structure with a control that fails;
**code** = read from the game's code; **rendered** = plausible picture only;
**hypothesis**. No code of the game has been disassembled so far, so nothing
here is graded "code".

## 1. Disc

19 tracks: 01 and 03-18 audio, 02 and 19 MODE1/2352 data. Sector numbers below
are sectors of data track 2 (2,048 user bytes each; 3,221 sectors). Track 19
(3,072 sectors) is byte-identical to the first 3,072 sectors of track 2
(confirmed by comparison).

| Sectors | Content | Grade |
|---------|---------|-------|
| 0-1 | warning, IPL block: loads 4 sectors from sector `0x3A3` (931) to `$4000` and jumps there | confirmed (standard PC Engine CD header) |
| 35 + 128q, q = 0..6 | seven 128-sector (256 KiB) blocks, one per dungeon: program copy, graphics, dungeon data | confirmed for the data (§2); block start is where the repetition begins |
| 931.. | what the IPL loads | hypothesis: menu / boot program |
| 1040-2900 (about) | further data: uncompressed tiles and sprites in places, long high-entropy runs elsewhere | rendered |
| about 2632, 2824 | pictures with another game's title (Sorcerian): mastering leftovers, not this game's | rendered |
| 3050-3220 | zero | confirmed |

The disc also holds readable tool strings of a CD-ROM development system
("CD-ROM SIMULATOR", "BIOS MAIN CODE"), so not every byte belongs to the game.

## 2. Dungeon data (confirmed)

It is the Dungeon Master 1 data model, **not** the `DUNGEON.DAT` file of
`docs/dungeonmaster-format.md`: it is stored as the structures the running game
uses, little-endian, with each dungeon's addresses fixed at build time (they
differ from dungeon to dungeon). There is no `0x8104` compression and no
checksum trailer was seen.

Each dungeon `q` has two 8 KiB banks, both addressed as `$6000-$7FFF`:
bank A at sector `83 + 128q`, bank B at sector `87 + 128q`.

### 2.1 Bank A

| Item (in address order) | Size | Notes |
|---|---|---|
| map widths, heights, offset X, offset Y, level | 5 × N bytes | five byte arrays, N = number of maps |
| (further per-map byte arrays and a few header bytes) | | not decoded (§4) |
| thing counts | 16 × u16 | order as DM1: door, teleporter, text, sensor, group, weapon, armour, scroll, potion, chest, junk, 3 unused, projectile (60), explosion (50) |
| two per-map u16 arrays | 2 × N u16 | values such as `0x0100`/`0x0000` and 3/0; meaning open |
| first column of each map × 2 | N u16 | byte offsets into the column table |
| column table | (sum of widths) u16 | number of object squares before each column |
| record sizes | 16 bytes | `4 6 4 8 16 4 4 4 4 8 4 0 0 0 8 4`, the DM1 table |
| thing array pointers | 16 low bytes, 16 high bytes | |
| map pointers, then column pointers | N u16, (sum of widths) u16 | pointer to each map's first column pointer; one pointer per column |
| map data | sum of width × height | column-major, `type<<5 \| hasObject<<4 \| attributes`, DM1 square types |
| object list | u16 per object square | first thing of each, column-major; DM1 reference `cell<<14 \| type<<10 \| index` |

Thing arrays start in bank A (doors first) and continue in bank B: a pointer
lower than the door pointer means bank B. Records are DM1's: word 0 is the next
thing (`0xFFFE` end, `0xFFFF` unused record); groups (type 4) and chests
(type 9) hold a possession chain in word 1. Teleporter: word 1 bits 0-4 X,
5-9 Y; word 2 high byte = map.

### 2.2 How it is located

`parseQuest` uses no per-dungeon address. It finds the record-size table, the
count block (it ends `60, 50`), the self-describing map-pointer array, and the
single start at which an object list gives every door square a door and every
teleporter square a teleporter. Each search must have exactly one answer.

### 2.3 Evidence

| Check | Result | Control |
|---|---|---|
| column table = running count of `hasObject` squares | all 377 columns of 34 maps | reading the grids row-major fails on most columns (46/53, 69/87, 34/46, 23/29, 39/44, 52/64, 41/54) |
| heights: byte array vs column-pointer differences | agree for every map | |
| the 16 thing pointers differ by count × record size | dungeon 1: all arrays tile exactly (checked by hand) | |
| object chains: no bad reference, no thing reached twice | 2,375 things over 7 dungeons; records not reached are `0xFFFF` except 17 | records read 2 bytes off: hundreds of bad and duplicate references |
| teleporter destinations are non-wall squares | 330/335 | X and Y swapped: under 150 |
| pits have a non-wall square below, using offset X/Y and level | 276/276 | offsets ignored: 193/276 |

The door/teleporter rule is part of how the object list is found, so it is not
independent evidence; its uniqueness is. The 5 teleporters that land on wall
squares were not examined.

### 2.4 Contents

| Dungeon | Maps (width×height, level = order) | Object squares | Things |
|---|---|---|---|
| 1 | 5×7, 18×12, 18×16, 12×11 | 183 | 321 |
| 2 | 5×7, 9×10, 13×12, 13×8, 13×9, 14×12, 13×9, 7×9 | 178 | 301 |
| 3 | 5×7, 8×17, 11×13, 11×14, 11×13 | 194 | 310 |
| 4 | 5×7, 7×21, 8×31, 7×22, 1×1, 1×1 | 188 | 391 |
| 5 | 5×7, 20×20, 19×19 | 225 | 416 |
| 6 | 5×7, 22×24, 18×23, 19×7 | 214 | 357 |
| 7 | 5×7, 20×18, 23×24, 6×8 | 156 | 279 |

34 maps. Every dungeon starts with a 5×7 map. The order of the seven blocks on
disc is not known to be the order the game offers them.

### 2.5 Compared with Dungeon Master and Chaos Strikes Back

No map of more than 3 squares' width is identical, under 8 orientations and any
shift, to a map of the Amiga DM1 dungeon, the CSB Prison or the CSB main
dungeon. Best agreement of square types: 0.75 (the 5×7 maps), at most 0.69 for
larger maps. No null control was run on this score, so partial reuse is open.

## 3. Graphics (rendered only)

The HuC6270 formats read uncompressed data here: background tiles (8×8, planes
0/1 interleaved then 2/3, 32 bytes) show pictures around sector 1040; sprites
(16×16, four 16-word planes, 128 bytes) show item and weapon shapes around
sectors 1200 and 1232. No palette, no layout tables, no wall or creature
pieces were located, and large regions look compressed.

## 4. Open

- Per-map definitions beyond size, offset and level (ornament, door and
  creature-type lists, difficulty), and the header bytes before the counts
  (start position).
- Text data (not decoded; it may hold riddle answers, which are never to be
  written out).
- Thing fields other than next/possessions and teleporter destination.
- Loader, sector table and banking, from the program code.
- Graphics, palettes, audio (the music is CD audio; samples not looked for).

## Paths tried

| Approach | Result |
|---|---|
| Scan for a `DUNGEON.DAT` header (either byte order) with 16-byte map definitions | none: the game stores its in-memory form |
| `0x8104` signature | only chance hits |
| Fixed-height column-count search with a big-endian, one-column-late reading of the column table | none; the table is little-endian at an odd address |

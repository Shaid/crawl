# Dungeon Master: Theron's Quest (PC Engine CD, USA) — data structure

Source: the user's `data/_unexplored_/Dungeon Master - Theron's Quest (USA).chd`,
extracted with `chdman extractcd` to `data/theronsquest/pcecd/tq.{cue,bin}`
(gitignored). Code: `tools/theronsquest/pcecd/`.

Grades: **confirmed** = a closed structure with a control that fails;
**code** = read from the game's code; **rendered** = plausible picture only;
**hypothesis**. "Run" below means: the program's own routine, executed on the
offline HuC6280 interpreter (`huc6280.ts`), against our parser. Disassembly
dumps of dungeon 1 are in `data/theronsquest/pcecd/` (gitignored).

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

## 1a. Programs, banks, loads

| Item | Grade |
|---|---|
| Boot block (sector 931, at `$4000`): `CD_READ` 2 sectors from 995, `CD_EXEC` 17 sectors from 999 (the title program, which interprets its own byte code) | code |
| A dungeon is a 256 KiB image of 32 banks of 8 KiB (block of §1), self-contained: it boots and runs from RAM with no disc read on the harness | confirmed (run) |
| Bank 0 is at `$4000`; banks 1-7 are far-called at `$C000`, bank 8 is at `$A000`, banks 12 and 13 (dungeon data) at `$6000`, banks 15-19 and 24 hold view graphics | confirmed (run) for those the harness used |
| `$00` holds the machine bank of block bank 0; `$44ED/$4501/$450B` map bank A+`$00` at `$6000/$A000/$C000` | code |
| Far call: `JSR $45E3` + address low byte, `bank<<5 \| page` (bank 0 = the fixed bank) | code |
| Leaving a dungeon: bank 5 reads 4 sectors from `$03C7`+n to `$4000` and jumps (a copy of the boot loader) | code |
| How the title program loads a dungeon block | not traced |

Entry points (bank 0, dungeon 1; found by code shape in the others): `$4050`
main loop, `$4190` new game, `$42BF` vertical blank, `$4F73` set map, `$5040`
first thing of a square, `$5147` record address, `$517E` next thing.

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
| map widths, heights, offset X, offset Y, level, random floor ornament count, random wall ornament count, creature type count, difficulty | 9 × N bytes | N = number of maps; the counts follow directly |
| thing counts | 16 × u16 | order as DM1: door, teleporter, text, sensor, group, weapon, armour, scroll, potion, chest, junk, 3 unused, projectile (60), explosion (50) |
| two per-map pairs, indexed `map*2 + door type bit` | 2 × N × 2 bytes | the second is the door type of the map (code); the first is read by the door drawer and is probably its graphics set (hypothesis) |
| first column of each map × 2 | N u16 | byte offsets into the column table |
| column table | (sum of widths) u16 | number of object squares before each column |
| record sizes | 16 bytes | `4 6 4 8 16 4 4 4 4 8 4 0 0 0 8 4`, the DM1 table |
| thing array pointers | 16 low bytes, 16 high bytes, 16 bank numbers | bank 12 = A, 13 = B |
| creature list pointers (N u16), then the lists | 2N + sum of counts | the creature type numbers that live on each map |
| map pointers, then column pointers | N u16, (sum of widths) u16 | pointer to each map's first column pointer; one pointer per column |
| map data | sum of width × height | column-major, `type<<5 \| hasObject<<4 \| attributes`, DM1 square types |
| object list | u16 per object square | first thing of each, column-major; DM1 reference `cell<<14 \| type<<10 \| index` |

Thing arrays start in bank A (doors first) and continue in bank B. Records are DM1's: word 0 is the next
thing (`0xFFFE` end, `0xFFFF` unused record); groups (type 4) and chests
(type 9) hold a possession chain in word 1. Teleporter: word 1 bits 0-4 X,
5-9 Y; word 2 high byte = map.

The start of a new game is two constants and two more in the code at `$41EF`:
map 0, direction 1 (east), x 0, y 0, the same in all seven programs. That square
is an open teleporter to (2,3) of map 0; on the harness a new game stands at
(2,3) facing east (confirmed, run).

Per-map fields, grades: width/height (run); offsets and level (pit check);
random ornament counts (code; all 0 on this disc); difficulty (code: multiplies
in the experience routine); creature lists (all 165 groups are of a type listed
on their own map; against the next map's list only 101 are). No per-map lists of
wall, floor or door ornaments were found where DM1 has them.

### 2.1a Thing fields

| Field | Grade |
|---|---|
| next, possessions (groups, chests) | confirmed (run: chains and record bytes) |
| teleporter x, y, map, rotation, relative, scope | confirmed (run: the program's accessors on every teleporter); sound bit: code. Same bit positions as DM1 |
| teleporter rule: square bit 3 = open; party needs scope bit 1, groups bit 0 | code |
| door word 1 bit 0 = which of the map's two door types | code |
| group word 1 low byte = creature type | confirmed (closure above) |
| all other fields | open (record sizes equal DM1's) |

The five teleporters whose destination is a wall square have scope 0: they take
neither the party nor creature groups, only things (code).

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
independent evidence; its uniqueness is. The wall destinations are explained
in §2.1a.

**The program's own reader (confirmed).** `$4F73`, `$5040`, `$517E` and `$5147`
were run for every square of every map of the seven dungeons: 5,619 squares,
map sizes, reference chains and record words all equal the parser's. Asked with
x and y exchanged, they disagree.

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

## 3. The view (confirmed)

The dungeon window is 224×136 at (0,40) of a 64-column tile map (Dungeon
Master's viewport size), all in colour palette 0. The program composes it in
video memory, back to front. `view.ts`, `blit.ts` and `pieces.ts` are the
project's renderer of the same pieces; no original code runs in it.

**Result.** 10,925 of the 10,944 captured views are equal pixel for pixel
(`verify-view.ts`). Controls: composing the next facing 0 of 10,944; exchanging
the walls' two forms 0 of 10,944. Of the 19 others, 10 look straight at writing,
whose letters are not drawn (the text is left undecoded); 9 are not explained
(dungeons 2: 3, 4: 4, 6: 1, 7: 1; a few looked at are scaled things or teleporter fields). 928 of
the equal views hold a teleporter field and match at one of its animation
phases; the phase at capture time is not recorded. The harness removes creature
groups, so creatures are outside this result (§ 3b covers them).

**Code and data per dungeon.** The seven programs have the same view code with
different operands. The renderer reads every draw call's operands and every
table address (and table bank: 13 or 14) from the user's block at the code
addresses of dungeon 1, so no piece address is committed.

**Piece** (bank `n` of the block, at `$6000`+): width in cells, x0, x1, y0, y1
(pixels in the window), plane flags (bits 0-3 colour planes, bit 4 mask), then
`width` cells a row. A cell is one byte of code (0: empty). Bit 5: the next byte
and code bits 0-4 select an entry in the dictionary in bank 12, whose address is
an operand of the drawer and differs per dungeon; the entry starts with its own
code byte. Bit 6: no mask plane. Then one chunk per present plane, mask first:
code bits 0 up, shifted out in turn, say whether the chunk is 8 bytes here or a
two-byte reference (`lo`, `hi`) to offset `lo*256 + (hi & $FC)` of bank
`10 + (hi & 3)`. A cell is drawn as `(screen AND mask) OR colour`, or opaque
without a mask. Flags 0: a box only.

**Draw call** (inline after the `JSR`): piece address, bank, flags; with bit 7
clear the flags byte is a parity and an alternate address and bank follow. The
parity is `(x + y + facing) & 1`; the alternate is drawn mirrored. Flag bits:
3 replaces columns (two bytes), 5 adds dx and dy, 4 makes dx count cells,
2 makes dy the lower edge.

**Scaled drawer** (wall ornaments, things): the same box header without the
flags byte, then `width` bytes a row, two 4-bit pixels a byte; source colour 15
is transparent. Scale is thirty-seconds of full size from two tables in bank 1;
rows are taken at `floor(row*32/scale)`, columns by whole bytes. At reduced size
the colours go through a sixteen-entry shade table; at full size they do not.

**Field drawer** (teleporter): a 4×4-cell pattern drawn where the shape piece
is (shape mask OR pattern mask), starting at a pattern row that advances with
every field.

`machine.ts` boots a dungeon program with video memory, the memory-to-memory
DMA, the palette and one frame interrupt per wait; BIOS calls return at once;
sprites are not drawn. `export-views.ts` stores one picture per open square and
direction, taken from that drawer. Two things are changed in the harness's copy
of the dungeon first: creature groups are unlinked (they move), and every map's
difficulty is set to 0. With difficulty 0 the program sets its light index
(`$2DFE`) to 0 and draws at full light; a party with no torch sees the other
maps almost black (code, and seen on the harness). Evidence that the pictures are stable: the same pose gives the same
pixels after other poses, another map or an extra frame, and a re-capture in
reverse order equals the stored pictures of one map (`__tests__/views.test.ts`).
They have not been compared with a picture from real hardware or an emulator.

The captures show walls, floor, ceiling, doors, buttons, ornaments, alcoves,
stairs, pits, teleporter fields and floor objects, as a new game leaves them
(it removes some things and switches off some sensors, so the renderer is
checked against the data banks as they are in memory after the new game).
Creatures, moving doors and sprite overlays are not captured.

Elsewhere on the disc the standard HuC6270 tile and sprite layouts show
uncompressed pictures and item shapes (around sectors 1040, 1200 and 1232;
rendered only).

## 3a. What the party does (confirmed by comparison)

`play.ts` is our port; `verify-play.ts` runs the same action in the program on the harness and compares the party's position, every square byte of every map (but the occupied bit 4) and the things of every square (door, sensor and text records; a generated group by its kind). The harness copy starts without creature groups and, unless `--live`, drops the behaviour events (timeline types 29-41) so that a generated group stays put. Projectiles and explosions are left out of the comparison. Some loop passes follow each action (3 for steps, 24 otherwise).

| Cases | Equal | Notes |
|---|---|---|
| wall switches, all | 190 of 190 | |
| door buttons, all | 45 of 45 | |
| stepping onto every special floor square from each neighbour | 1,264 of 1,264 | 131 generate a group; 30 end with a projectile |
| any command from any open square, sample | 10,499 of 10,500 | 1 unexplained (dungeon 7) |
| runs of up to 40 mixed actions, 280 runs, compared after each | 10,352 of 10,358 actions, 273 runs | the rest: a door one or two quarters off |

A run also ends when a projectile is in the air or a click on a mirror has added a champion.

Controls, on 160 floor cases of dungeons 1 and 3 (all equal unaltered): doing nothing 7, without sensors 112.

Routines (dungeon 1; bank in brackets):

| Address | Role |
|---|---|
| `$CD30` [5] | turn, A = 1 left, 2 right; on stairs it takes them |
| `$CD87` [5] | move, A = 3 forward, 4 right, 5 back, 6 left |
| `$CCEF` [5] | take stairs, A nonzero = up |
| `$C141` [6] | move a thing to a square: teleporters and pits, then sensors |
| `$C23E` [5] | a thing leaves or enters a floor square (floor sensors) |
| `$C4EC` [5] | click on a wall, A = cell (called from `$CFAC`) |
| `$4F45` [0] | queue an effect for a door (from the click handler's button branch) |

Rules as ported, Dungeon Master's model (used as the reference model, checked against this program; no source was copied):

- A step is refused by a wall, a creature group, a door not in state 0, 1 or 5, and a fake wall with neither attribute bit 0 nor 2.
- Teleporter word 0: x bits 0-4, y 5-9, rotation 10-11, absolute 12, scope 13-14 (party needs bit 1 of the scope; objects any scope but 1). Word 1 high byte: map.
- Stairs: same global place one level up (square bit 2) or down; facing from bit 3 and the square ahead.
- Sensor words: type bits 0-6, data 7-15; once 2, effect 3-4, revert 5, audible 6, delay 7-10, local 11, ornament 12-15; target cell 4-5, x 6-10, y 11-15 of word 3.
- Floor sensor types 1, 2, 3, 5, 8, 9 and wall types 1-4, 11, 12, 13, 17; events for walls (countdown, and/or gate, launchers, writing), corridors (writing, generators), pits, teleporters, fake walls, doors (a quarter a pass; a new order replaces the movement, a toggle reverses it).
- A generator (corridor sensor type 6) makes a group: data = kind, value = number (bit 3: by lot). It switches off, for good when used once, else for bits 4 up of word 3 >> 4 passes (from 127: `(n - 126) * 64`). Positions, facing and health are random in the program and fixed values in the port.
- Launchers: types 14 and 15 take one or two things from their own wall square.
- A square whose pit or teleporter opens moves what is on it, the party included.

Not ported: creature behaviour, a projectile's flight and landing, falling and door damage, champions, held objects beyond what a wall hands out (which object a storage accepts needs the object type table).

### Objects (confirmed by comparison)

`play.ts` holds one thing in the leader's hand and moves it with the program's
own rules (`verify-items.ts`; the program is driven through its take branch
`$CFD0`, its put branch `$D03B` and its wall click `$CFAC`, bank 5).

- **Places:** 0 and 1 the near corners of the party's square, 2 and 3 the far
  corners of the square ahead; the thing's cell is `(facing + place) & 3`. An
  alcove takes cell `(facing + 2) & 3`. Leader's hand: thing reference at
  `$2DF5`, `$2DF8` = 1 when empty, leader index `$2DF4`.
- **Object type** (what sensors compare with): byte 0 of the five-byte record
  the graphic number selects (`objects.ts`); 581 of 581 carried things equal
  the program's routine `$5BC8`, 66 with the neighbour's.
- **Wall click with a held thing** (bank 5 `$C4EC`): 1 any; 2 empty hand or
  not; 3 / 4 the named kind (4 uses it up); 11 / 17 the named kind on the last
  sensor of the face (both use it up, 17 removes itself); 12 hands out a new
  thing; 13 stores one of a kind; 16 exchanges. Sensor revert negates a test.
- **Floor sensors with a thing** (bank 5 `$C23E`): type 4 is a plate for one
  kind; a second of that kind on the square changes nothing.
- **Alcoves** run the same routine with other meanings: 1 any thing, 2 the
  named kind, 3 any other kind, each only when no like thing is on the face.
  After the first sensor fires the program has overwritten the face number and
  reads the remaining sensors, of every face, by the floor rules (types 1 and 4
  can then fire). The port does the same.
- A thing keeps its cell through teleporters and pits. On stairs it leaves one
  square the way one walks off them, after going down a level if the stairs go
  down.

| Cases (`verify-items.ts`) | Equal |
|---|---|
| take and put (`--count 100`) | 568 of 568 (1136 of 1136 steps) |
| walls, keyholes, stores with the wanted or another kind | 105 of 105 |
| object plates and floor sensors (`--count 60`) | 420 of 420 |
| walls that hand out or store, empty hand | 126 of 126 |
| teleporters, pits, stairs (`--count 40`) | 280 of 280, 8 cut short |

Controls on keyholes (dungeons 1 and 3): port does nothing 0 of 37; port
without object types 26 of 37; without sensors 24 of 37. "Cut short": the
harness unlinks creature groups but leaves their square's occupied bit, so the
program links a thing put there into nothing.

Not compared: taking from under a creature group (the port refuses), throwing,
champions' packs, chest contents.

## 3b. Creatures in the view (confirmed)

`view.ts` draws them; `verify-creatures.ts` compares with the program's drawer from every open square up to three squares short of a group, groups left in place and no timeline event queued: 1,707 of 1,710 views equal, 928 of the 930 that show a creature (1,556 creatures drawn). The three others: two face writing straight ahead, one differs by 25 pixels. With the attack and mirror pose bits forced, every second view: 858 of 858. Controls, dungeon 1: facing turned 54 of 115 creature views equal, pose bits flipped 71 of 115, groups not drawn 162 of 249 views.

The routine is `$A49D` (which creature, which place) and `$A32F` (one picture), called from the things drawer `$A62B` after the items of each place. The piece drawer `$C1DF` draws it: creature pictures are ordinary pieces stored at three distances.

Group record (16 bytes, type 4), fields used:

| Offset | Field |
|---|---|
| 0 | next thing |
| 2 | first possession |
| 4 | kind (0-26) |
| 5 | positions, two bits a creature, or 255 for one in the middle; on the party's map instead the number of its active group record |
| 6 | health, a word for each of four |
| 14 | bits 5-6: creatures minus one |
| 15 | bits 0-1: facing (copied to the active record when the map is entered) |

Active group record (16 bytes): 2 facing and 3 positions (two bits a creature), 12-15 one pose byte each (bit 7 attack, bit 6 mirrored). Bank and address are immediates at `$54EA`, `$54E0`, `$54E6` (bank 11 or 12).

Kind tables (bank number at `$5478`, at `$8000`): offset table at the operand of `$547C` gives each kind's information record: byte 0 look number, byte 2 bits 0-1 size (0 quarter, 1 half, 2 full), byte 4 which pictures exist (bit 2 mirrored attack or pose, 3 side, 4 back, 5 attack, 7 mirrored variant), byte 5. Two bytes a look: picture base and placement set. Position tables: x and y by `view cell * 5 + place + set`; y = 127 hides.

## 3c. Click places (confirmed by comparison)

The view code keeps six boxes of four bytes at `$287F`: x0, x1, y0, y1 in
window pixels. All are emptied at the start of a frame (x0 = 255). Boxes 0-3
are set by things lying nearest the party and box 4 by the alcove's;
**box 5** (`$2893`) is a copy of the box of the last draw, made for the
wall ornament straight ahead (view cell 12) and for the door button one square
ahead. The click handler (bank 5 from `$D165`) tests a point against them: the
column pair `2X, 2X+1` and the rows `Y, Y+1` must lie inside (`x0 <= 2X`,
`2X+1 < x1`, `y0 <= Y`, `Y+1 < y1`); it tries six points running down and to
the right from the cursor's position (code). A wall switch is pressed only
through box 5, and not when the thing there is an alcove.

Boxes 0-3 take the middle column of the view only: every place of the party's
square and the two near places of the square ahead. The first thing sets a box
(at least 14 rows high), later ones widen it, and `$289B` records the last
thing drawn in each. A held thing is put down through four fixed boxes at
`$79B4` with bank 3 mapped there (the same in all seven programs).

`view.ts` returns the same boxes and things: `verify-zone.ts` finds 887 of 887
poses equal (613 boxes, 325 thing records). Control (`--shift`, the next
facing, dungeons 1 and 2): 60 of 160.

## 4. Open

- Thing fields other than those in §2.1a; per-map ornament lists, if any.
- How the title program loads a dungeon.
- The drawer's piece and layout tables; creature pieces; sprites.
- Text data (not decoded; it may hold riddle answers, which are never to be
  written out).
- Sound (the music is CD audio; samples not looked for).

## Paths tried

| Approach | Result |
|---|---|
| Scan for a `DUNGEON.DAT` header (either byte order) with 16-byte map definitions | none: the game stores its in-memory form |
| `0x8104` signature | only chance hits |
| Fixed-height column-count search with a big-endian, one-column-late reading of the column table | none; the table is little-endian at an odd address |
| Harness returning 0 for video-memory reads | black 4-pixel gaps between wall pieces |

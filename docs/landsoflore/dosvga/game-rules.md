# Lands of Lore (DOS CD): rules of the program

Read from the user's `MAIN.EXE`; rounds 1 and 2, 2026-12-26. Grades: **harness** = compared with the program's own routine
under Unicorn (`tools/landsoflore/rules_oracle/`, made-up state), **code** = read from the disassembly, **hyp**, **open**.
Addresses are `segment:offset` with the segment relative to the load module.

## 1. The program

Borland C++ large model with VROOMM overlays, 16-bit real mode: no DOS extender, nothing packed. MZ header 0x3800
bytes, the `FBOV` overlay block behind the load module (77 units with entries), a segment table of 295 records.
Default data segment 0x2e2d; a second data segment 0x2803 (0x3885 bytes: monsters 0x2e bytes each at 0x15fa, items
16 bytes each at 0x1cfd, per-wall click type and automap byte, the level script record). The loader is EOB1's
(`rules_oracle/exe.py`).

## 2. Verified routines (harness)

| Routine | Address | What | Vectors |
|---|---|---|---|
| random number | 0000:0a6a | the C library's generator, seed at DS:3e0c | 500 |
| dice | 0845:0636 | times x 1..pips, divisor 0x8000 | 700 |
| neighbouring square | 09aa:0183 | 32 x 32 torus, offsets at DS:2236 | 400 |
| wall flag test | 0845:0cf7 | wall facing the mover, or any side; square flag 0x10 blocks | 600 |
| may the party enter | 09aa:0404 | wall flag 1, or a monster in the square's object chain | 700 |
| map coordinates | 1aff:030e | | 200 |
| step, four pad buttons, two turns | 09aa:0458, 0197, 01e4, 0219, 026a, 02bb, 033f | calls in order and memory | 2100 |
| door switch, door start, door timer | 13e8:0358, 03e9, 0bbc:004a | three moving doors at DS:4ed0 | 900 |
| wall clicks and their dispatcher | 13e8:00d4, 011c, 017c, 01dc, 01f1, 02fa | types 1 to 5 by the wall's click type; 6 (13e8:0261) in § 4.14 | 1600 |
| wall table loader | 2d2c:14a0 | `.WLL` records into five tables | 80 |
| script interpreter | 0f28:032c, 035f, 04a0 | 550 made-up scripts, 23,232 steps, 1,385 native calls | 550 |
| script functions | see section 9 | 9 from round 1, then 35, 45, 46, 47, 71, 124, 21, 24, 53, 54 | 2600 |
| level change | 2d2c:1e41 | script function 60, the level loader itself stubbed | 300 |
| view: walls | 2cda:0472 | the two layers of tile words | 260 |
| view: the 18 squares | 2cda:1d49 | column spans, decorations, doors: every drawing and window call | (the same 260) |
| decoration click | 13e8:0005 | | 180 |
| decoration loader | 2d2c:021a | records, their chain and pictures | 200 |

Vectors left out: interpreter runs that left the code, underflowed the script stack or divided by zero (550 of 1100).
Null controls in `__tests__/rules.test.ts` and `emc.test.ts`. Eye of the Beholder's routines on these vectors: the
random number holds (500 of 500); the dice hold for the 480 of 700 cases whose arguments fit a signed byte (EOB takes
bytes and a bonus; this program takes words). No other EOB routine was run here.

## 3. A new game and a change of level

**New game** (2d2c:135f, code): the party flags get bits 0x1b, the level byte DS:7fe5 is 1 and the level change below
runs. The party block was cleared at program start, so **the square and direction come from the data**: function 1 of
`LEVEL1.INI`, which runs on a first visit, sets them with script function 48. No square is written by the program. Before the
level the same routine (**code**) receives the starting money (`2d0e:01e7`), makes three things with `07bc:012d` and
writes them into the first three places of the carried row, clears the spell list to the one first spell, and sets the
eight words of variable 6. The remake reads those numbers from the program's instructions (`startGoods`, which throws
if the instructions are not where expected); it had left the money and the things out until round 23. The settings
bytes the routine also writes (DS:81fd to 8201) are not applied.

**Level change** (2d2c:11d6, code): the `.WLL` table (with its decoration set), then `LEVELn.INI` function 0 and, if the
level has not been visited (bit mask DS:81f9), function 1; a visited level's stored state is brought back
(2d3c:0196, not traced); then `LEVELn.INF` is loaded and its function 0x400 run. Scripts change level with function 60
(2d2c:1e41, harness): level, square, direction; it sets the party, calls the loader and ends the script.

**Levels in the remake:** a level left keeps its squares and its 16 global words. What the program's own store keeps
is not traced (hyp).

## 4. The view (2cda)

The screen is 320 x 200; the view is window 13: columns 14 to 35, rows 0 to 119.

- `0000` points 18 view slots at blocks: DS:2083 holds 18 square offsets per direction.
- `0472` builds two 22 x 15 layers of tile words at DS:404c (walls) and after it (backdrop). A wall number's picture
  (DS:53be) selects a 431-word part of the `.VMP`; the backdrop is its first 330 words, mirrored on every other square
  (`(x + y + facing) & 1`; the walker's `x & y & facing` is wrong).
- `1d49` goes over the slots far to near: `00f3` finds the columns still open (tables DS:0133, 0277), `19a9` draws the
  two sides' decorations, `22ae` / `1655` draw monsters and items, and a door (wall flag 8) is drawn by `0ae5`, clipped
  to the rows of the doorway (DS:012b / 012f by depth).
- A decoration record (`.DAT`, 0x48 bytes): ten picture numbers, ten flag bytes (+0x14), ten x (+0x1e) and ten y
  (+0x32) words, the next record (+0x46), flags (+0x47: 1 two mirrored halves, 2 and 4 mirroring, 8 front only).
- The wall table's first word picks the level's decoration set from two name lists (DS:0cf6 pictures, 0d26 records).

- The window call writes the window table (DS:1f3b, 16 bytes a window: column, row, columns, rows), and the doorway
  call reads the columns back from it: a door is clipped to the rows of the doorway **and** to the columns still open
  for its square (harness).

> **Correction (2026-12-26):** the port did not write the window table, so a doorway reset the columns to the whole
> view: a thing behind a door ran over the jambs. The call comparison could not see it, because the harness stubbed the
> window call without writing either. With the fix, 432 of 28,672 pictures of the user's levels (every 4th square)
> differ from the old ones.

Compared with the program: every call to the shape drawer (1fd6:000a) and to the window setter and the tile words, on
made-up views; and on the user's levels (`view-census.ts`, `view_levels.py`; see section 8). Items (4.5), monsters (4.7) and the frame and
compass (4.4) are separate.

### 4.1 Painting (`tools/landsoflore/blit.ts`)

- Tile blitter `1aff:00b9` (harness): 22 x 15 cells at screen column 112. A wall word **replaces** the backdrop's tile
  (its colour 0 is painted); only a word with bit 15 is laid over the backdrop with colour 0 clear. Bit 14 mirrors.
  Tile pixels are 4 bits, high nibble left, mapped through the 128-byte table at 1aff:0039 with the tile's base.
- Shape drawer `1fd6:000a` with flags 0x104 / 0x105 (harness): clipped to the window table's entry; scaled by summing
  `sw` per source pixel and writing on each whole 256; a source 0 starts a run of clear pixels; then the shape's own
  colour table, then the shade table; a result of 0 is not written. Colour 255 is an ordinary colour. The drawer's
  other flag bits are not ported (the view does not use them).
- Shade tables: script function 9 (2d2c:1613 -> 2d2c:062b) gives the colour things fade to and a percent per level.
  Level `n` of 0..6 moves each of the wall set's first 128 colours `(100 - n * percent)`% of the way (scaled to 255)
  and takes the nearest of colours 1..127 (`1b43:0109`, harness; the percent formula is code). Level 7 and the colours
  from 128 up are unchanged. A decoration record with flag bit 0 uses the level of its depth, others level 7.

Checked: 1500 made-up shapes, 12 made-up tile layers and 40 made-up shade tables, pixel for pixel (`blit.py`,
`__tests__/blit.test.ts`); on the user's levels 11,004 different draw lists (28,672 views plus a walk to a door that is
then opened) painted equally by the program's blitter and drawer and by the port (`paint-census.ts`,
`rules_oracle/paint_levels.py`); painting every shape one column to the right changes 931 of 2,000.

Seen in the view and equal to the program: thin posts (tall narrow shapes of the level's decoration set, at the
corners of walls), small pictures in the middle of walls (26 x 22 shapes of the set), and on level 1 four columns of a
thing behind a door showing over the right jamb (the window is in steps of 8 pixels).

### 4.2 Text and answers (`tools/landsoflore/text.ts`, `remake/talk.ts`)

- Strings: a file is a table of word offsets and 0-ended strings (the level's `LEVELnn.ENG`; `LANDS.ENG` for a number
  with 0x4000). A byte with the high bit is two characters (tables DS:38b0, 38c0; `212a:00e5`), then 0x1b makes the
  next byte a character from 128 up (`212a:0005`). Harness, 300 made-up strings.
- Font (`.FNT`; dialogue uses `FONT9PN`): word offsets at 4 (height, width), 6 (glyphs), 8 (widths), 12 (blank rows
  above, rows stored). Pixels are 4 bits, low nibble first, through 16 colours the program holds at 1e07:000e (entry 0
  the background, 1 the letter); 0 is not painted. `1f6c:0006`, harness, 220 made-up fonts.
- Printer (`14b3:0284`, `0731`, `062d`; window set up by `14b3:0122`): breaks at the last space that fits, `\r` ends a
  line, a full box scrolls and waits first when DS:3644 is set, keeping room for DS:284f characters. Harness, 600
  made-up texts in made-up windows.
- Control codes (**harness**, same 600 texts): `\r` (13), form feed (12), tab (9: what is pending goes out, then column
  `((c + 8) & ~7) - 1`, kept in DS:ab49 and zeroed when a line wraps) and 27 (the glyph 0x7f above the next byte); 3 and
  other unlisted low codes are glyphs. Not ported, none in the levels' text: 1, 2, 6, 19, 24, 25, 29 (colours, cursor,
  pause).
- `%n` in a level string (`130a:07be`, **code**): the argument is a party member's place; the member's name is printed
  (`remake/talk.ts` `named`). Function 94 passes no arguments; the remake takes the first member (**hyp**). No
  speaker's name is printed otherwise: the speaker is shown by picture.
- Function 94 (speaker, ?, string), 111 (type, string, sound, seven values; colour DS:21db + type, sound DS:21d6 +
  type) and 69 (number of buttons, three strings) as read from the code. The text window is 3, or 4 when DS:7fd6 bit 1
  is set; the buttons are 74 x 9 along the bottom of window 5 (`13e8:0903`, harness).
- Function 88 (`13e8:06a1`) returns 0 until a button is chosen, then its number from 1 (code). The remake holds the
  script at the call (its stack and position, in the save) and hands the number back.

The remake's own: screenfuls wait in a queue instead of stopping the script, a new line starts after a spoken one, the
button's frame and fill, keys 1 to 3. Speech, portraits and palette changes are left out.

### 4.3 Timed scripts and conversations (2026-12-27)

`.TIM` (in the levels' `Oxx` archives): `FORM` with `AVTL` (words: one start per function, then commands) and `TEXT`
(names). A command is `length, delay, command, arguments` in words; the loop is `0638:01e5`, the commands are the table
at DS:1dcc (segment 057f). Port `tools/landsoflore/tim.ts`, **harness** (`rules_oracle/tim.py`, 686 made-up scripts,
14 more without verdict): calls in order, answer and clock equal; commands 0-7, 10, 12, 14-25, 28, 29 reached.
The user's 139 scripts use only 1, 2, 3, 6, 7, 20, 21, 23, 24, 25, 29; all have one function. Command 25 runs an
action of the table at DS:1e48; uses: 6 copy 497, 13 speech line 77, 9 update 71, 14 sound 71, 7 line 25, 5 colour
effect 23, 10 clear text 9, 8 6, then 0, 1, 12 (5 each), 4 and 11 and 15, 3, 2.

Pictures (`.WSA`, `wsa.ts`): XOR differences, packed; the difference routine `1e76:0029` is **harness** (300 made-up
streams); every packed frame of the user's 202 files ends where the next begins. A picture or `.CPS` that brings
colours sets them for the screen (**code**; rendered correctly for six scenes of level 1, not compared with the game).

Script functions (**code**): 41 `0fbe:0c8a` loads a scene picture into the hidden page; 55 `0fbe:1126` copies a part
of a page; 78 / 79 / 80 load, run (argument 2: until the end) and release a timed script; 81 / 82 `2d5f:160a` / `1645`
open and close a conversation (DS:7fd6 bits 1, 2); 135 `0fbe:28cc` arms its buttons. 25 `2d5f:1135` opens an animation,
27 `2d5f:11e8` frees it, 98 `2d5f:179b` draws the button saying how to leave (place from table DS:1218, text string
0x4033), 122 `0fbe:24e9` speaks a line with its text, 34 `0fbe:0aa2` clears the text window (all **code**); 89
`0fbe:1ad1` lets go of a picture buffer (**hyp**, nothing done). 134 `0fbe:28b5` notes a timed script in DS:4be0 for the
click handler `13e8:0200`, which runs the level script with flag 0x40: not ported. In the engine (`remake/tim-run.ts`)
a pass is made each 50 ms: 3 ticks of the 60 Hz clock the delays count (§5, **code**). The copies keep no pixels
(**hyp**).

**Shops** (2026-12-27). The far byte 0x44 says that a person's or shop's screen is open: 81 / 146 / 154 set it,
82 / 147 / 155 clear it, 156 reads it (**code**). While it is set a click runs the script of the square ahead with flag
0x40, and that script asks function 33 whether the pointer is inside each thing's rectangle (`0845:038e`, edges
included; **code**). Money is the signed word DS:81e0 with five coin piles at DS:9bc: receive `2d0e:01e7`, pay
`2d0e:0291` (no more than there is), price `0fbe:3457`, "row full" `0fbe:22dc`, take a kind out of the row
`0c59:0410` (all **harness**, `money.py`, 460 cases). The panel's piles and sum are drawn from `2d0e:0000` (**code**,
not compared). The numbers of a line spoken by function 122 follow its string number on the script's stack
(**code**). One purchase has been made by mouse from a prepared state (the shop screen declared open); no way to
that screen by walking has been found, and only two level functions both test and take money. No general sale was
found in the scripts (one function takes the held thing and moves money; not tried). Portraits and page
effects of a shop (26, 142, 143, 188) are not shown (**code**; the others named here before are ported, § 4.22). Leaving a shop
by walking: § 4.14.

### 4.4 The play screen (2026-12-27)

- Picture `PLAYFLD.CPS`; the unit `2d2c` draws over it (**code**). With DS:806a & 0x4000 (the compass) the housing is
  copied from x = 112 (English), 152 or 224, y = 32, to (288, 0), 32 x 32.
- Compass (`compass.ts`; **harness**, `rules_oracle/compass.py`, 3,000 made-up states): draw and swing of unit `2cda`
  (+0x1e6d, +0x1fcb). Dial = `GAMESHP.SHP` shape 22 + language at (294, 3); needle = one of 32 entries at rel
  24dc:0104 (shape, dx, dy, flags), shadow at (298 + dx, 9 + dy), needle at (299 + dx, 8 + dy). The needle springs to
  `facing << 6` every 3 ticks. The remake darkens the shadow its own way (**hyp**).
- Click areas (`frame.ts`; records read from the user's program, **code**): 22-byte records at rel 2568:0000, the play
  screen's list at 25eb:0000; callbacks in segment 09aa are the six moves (pad at x 11 to 75, y 131 to 169, and six
  strips of the view). A new game has no compass.
- The remake's own: its level and facing note in the top left corner, the fill behind a conversation (**hyp**).

### 4.5 The champion (2026-12-27)

Nine 0x82-byte templates at rel 2656:0000 (name +2, face +0xd, id +0xe); the party is four such records at
2803:362d (bit 0 of +0: present). The new game (`2d2c:135f`, **code**) takes a number 0 to 3 from the command line and
adds template id -9, -1, -8 or -5. The remake lists the four names (read from the user's program) until one is clicked;
any other command takes the first.

**Joining** (`2d74` +0x28; `tools/landsoflore/party.ts`, **harness** `rules_oracle/party.py`, 300 made-up cases): the
template is copied to the record at the party's count; +0x4e = 1d12 + 6; for each of the eleven words from +0x50 that
names a kind, an item is made (`07bc:012d`) and its number written back. `2d46:0034(member, id)` loads the faces and
`07bc:047f(member, item, 0x80)` runs the kind's own script (not ported). Items are 400 records of 16 bytes at
2803:1cfd (+0x0b level, +0x0c kind, +0x0e flags, bit 15 free; all free at the start: **hyp**). Kinds are set up by
`ONETIME.INF` function 0 with script functions 13 and 14 (13 bytes each, **code**). The new game's other set-up writes
of `2d2c:135f` are not applied.

**Hand and inventory row** (`tools/landsoflore/inventory.ts`; **harness** `rules_oracle/items.py`, 1,200 made-up cases).
The hand is DS:8048, the row 48 item numbers at DS:7fe6, the first of the nine shown DS:8046. `0845:0acf` sets the hand
(a kind with flag 0x80 runs its script with 0x400 first; unless DS:806a & 0x200 a line, string 0x403e, names the thing).
A click on a place (`0c59` +0x15f) changes hand and place over; kinds 0x119 and 0xdc together make 0x118. The arrows
(+0xef) step by one, by nine with the button flag 0x1000. Places are drawn at y = 179 from x = 106, 21 apart, ground =
`GAMESHP` 4, mirrored at even places, the thing from `ITEMICN.SHP` (`0845:0c08`: picture = kind byte 2, plus the item's
low flags less 1 for kinds with 0x200). Script functions 12 (the held thing is gone), 15 (make), 73 (make into the
empty hand) and 18 (18 properties of an item) are ported. The click areas are records 50-58, 60, 61 (**code**).

#### Things on the floor (2026-12-27)

Port `tools/landsoflore/floor.ts`, **harness** (`rules_oracle/floor.py`: 1,100 made-up cases, 0 without verdict;
draws compared as calls of `1fd6:000a`). Items and monsters begin alike: +0 next in the block's list, +2 next in its
draw list, +4 height, +5 block, +7 x, +9 y (words). A block record (10 bytes from DS:8203) has its list at +4, its draw
list at +6 and at +8 the facing the draw list was sorted for (5: none).

- Lists (unit `080e`): insert behind the monsters, prepend a chain, remove, the n-th drawn item, sorted insert into
  and removal from the draw list (key: height, then farther first).
- `07bc:0272` drops (quarter of the square unless the height is set; with the script flag the item gets 0x4000 and the
  square's level script runs with flag 0x80); `07bc:0367` unlinks (flag 0x100). Both index the item table directly, so
  they are for items only.
- `130a:0052` puts an item on a square of this level or another. Script function 16 (`0fbe:037f`) does it to an item
  that exists, function 17 (`0fbe:03fc`, eight arguments) to a new one.
- A level left stamps each square's first item with level and block (the rest stay chained to it) and empties the
  lists (`58bb` +0x10d5); entering puts them back and clears every item's draw link (+0x1172).
- View: `2cda` +0x1655 draws a square's items, centred, flags 0x2124 (colour 255 of a shape darkens the floor through
  shade table 4). Pictures: `ITEMSHP.SHP` by the byte table at `27b1:004c`, or `GAMESHP.SHP` (the list at far 00a6) for kinds with flag 0x40.
> **Correction (round 24):** this said `THROWN.SHP`. `THROWN.SHP` is the list at DS:4e54, for things in flight (§ 4.17).
- Clicks: record 49 (`0ca0:07e9`) paints the items of the square ahead and the party's own, each in one colour, on the
  hidden page (+0x23c2), reads the colour under the mouse (21 offsets) and takes that item; records 45 to 48
  (`0ca0:08af`) put the held one down in a quarter of the view. The record list's order (**code**): movement areas, 49,
  the wall ahead (62), 45 to 48; so the step-back area covers the view from row 110 down. **Confirmed by the user** from memory of the original
  (2026-12-27; not compared side by side): clicking low in the view steps the party back.

Painting: on made-up shapes 193 cases equal the drawer pixel for pixel; on the user's levels as they stand at a new
game 2,641 different draw lists with something on the floor are equal by picture hash (one without verdict; shifted
one column, 294 of 300 differ). The pictures of things still flying (kind flag 0x1000) are in § 4.17.

**Panel** (`0a21:022b` with `00ec`, `000b`, `0845:00ac`; **harness**, 1,800 made-up members): 66 x 34 at y = 143, x from
`0a21:0a0c` (one member: 167). Face = `FACEnn.SHP` frame from +0x10, forced to 1 by flags 0x1108, 14 further on at half
hit points or less; two bars (magic +0x3d / +0x3f, hit points +0x39 / +0x3b, the second one changing colour at a half
and a quarter); labels; the icon of the first hand's item (or the bare hand) and of the school of magic (+0x41); parts
darkened by flags; numbers at +0x44 and +0x42; the frame of the current member. `0845:122b` (how much of the magic
picture is out of reach) is taken as 4. How a greyed face or a darkened part looks is the remake's (**hyp**). DS:4ee0 (stride 0xb5) is not the characters: its
writers (`2d5f` +0x953 to +0xdc6, `057f:0437`) open and close animation slots.

### 4.6 The inventory page (2026-12-27, `tools/landsoflore/invpage.ts`)

A click on a member's face opens it (`2d22:0039`, +0x07be: DS:4d66 = 1, DS:7fd6 bits 4 and 8); the button on the
picture closes it (+0x06ed). Eleven places are words at the member's record +0x50; a kind's word +5 says which places
it fits. A click (+0x0a4d): a thing that does not fit is answered with the first place it does go to (+0x0980), an
empty place clicked with an empty hand is named (+0x0a29), otherwise hand and place change over and the things' own
scripts are told (0x100, then 0x80). Values (+0x0000): might = the sum of the eight words at +0x17 plus +0x4a (with no
sum: the class's word +0x10, without +0x4a), scaled (`a * b >> 8`) by the class's word +2 and the member's +0x46;
protection (`070c:000a`) likewise from +0x37 + +0x4c, class word +4, +0x48; skills +0x66 + +0x69. The page
(+0x03cd with 0111, 0862, 0b8e): name, five values, the places (positions by layout from `27b1:0160` / `016a`, byte
+0x0d chooses), marks for conditions, three experience bars against the thresholds at far DS:0000. All **harness**
(`invpage.py`, 480 cases; drawing by its calls, not pixels).

**A kind's own script** (`07bc:047f`): function number = the kind's byte +7 (3 with no item) of `ITEM.INF`; variables
0 to 4 = event, member, item, two more; it runs while the event is in the mask before the function (**harness**, 200
cases). Events: 0x80 put on, 0x100 taken off, 0x400 taken into the hand (**code**). Putting on and taking off call only
functions 18, 19 and 20 (the three kinds of item whose script has those events). 19 (`0fbe:0677`) reads a member's
field and 20 (`0fbe:079e`) sets it: fields 0 state word, 1 byte +0x0d, 5 to 9 the words +0x39, +0x3b, +0x3d, +0x3f,
+0x37, 10 a place, 11 a skill's level with its addition, 12 the words from +0x27, 13 the might words (+0x25 with index
bit 0x80, else +0x17 on), 14 a skill's addition, 15 the word +0x0e (**harness**, 600 cases). Setting 5 or 7 (hit points,
magic) goes through `0a21:06fd` (§4.9). A joining member's things are told "put on" (`2d74` +0x28,
**code**), so starting gear counts from the start. Functions called only when a thing is taken into the hand or used
are partly not ported.

In the remake (**code**, seen by mouse with a save and reload): the page is the left 208 x 120 of `invent<n>.cps` at
column 112; how print flags 4 to 6 set text, the click boxes and the face's click area are read, not compared. The
+/- animation after a change (+0x0237) is not shown.

### 4.7 Monsters: kinds, placing, the view (2026-12-27, `tools/landsoflore/monsters.ts`)

**Data** (far segment; **harness** unless marked). 30 monsters of 0x2e bytes at 15fa (object number with bit 15), 5
kinds of 0x53 bytes at 1b5e, per shape slot (64 bytes) sixteen variant-table pointers from 040a and sixteen frame
pointers from 04ca, byte 53 + slot how frames are chosen (0 to 3). Data segment from 7672: the parts a monster may
wear, 512 bytes a slot (4 parts x 16 frames x pointer and two words; the words are read and not used).

| Monster | Meaning |
|---|---|
| +0, +2 | next in the square's list, in the draw list |
| +4, +5, +7, +9 | height (2), block, x, y |
| +0b, +13 | step picture (0xff none), walk frame (advances when the place changes) |
| +0c, +0e, +10 | the place it is after, the facing kept |
| +14, +15, +16 | state (0 to 14), frame or countdown, own number |
| +17, +18 | direction (0 to 7), facing of the pictures |
| +19 | flags: low three bits a colour variant; 0x20 it drops what it holds when it dies |
| +1b, +1d | damage shown, hit points |
| +20, +21 | kind number, far pointer to the kind |
| +25, +27, +28, +2a..+2d | counters, first item carried, worn parts (number + 1) |

A kind (`0fbe:1980`, function 63, 42 arguments): +0 shape slot, +1 the widest of its sixteen frames (its size), +2..+12
shares of 256 made from percentages, +14 a pointer to +2, +18..+36 two groups of eight words, +3a most hit points, +3c
1, +3e flags, +42..+52 small fields. Flag bits seen used: 0x100, 0x200 (stands on its own middle), 0x800 (see-through),
0xc000 (colour of the blow's mark).

**Shapes** (`2d2c:0093`, function 11: file name, slot, how frames are chosen; `58bb:0baa`): shapes 0-15 are the frames,
16 a strip of colours, 17-80 the worn parts (4 x 16). A frame has eight colour variants (`58bb:09cb`): column 0 of the
strip holds the colours that may change, columns 1 to 8 what a variant makes of them (0: unchanged).

**Placing** (`0fbe:1239`, function 56: block, x and y in it, facing, kind, flags, state, four parts): refused (0xffff)
without room (`0d6c:0338`: walls of the squares the body reaches into, other monsters closer than the two sizes, the
party) or a free record. Hit points are the kind's most, times the difficulty's share (far 2c), times (192 + 1..128)
/ 256 (not for kind 2 on level 12), at least 1. `+27` is a die whose sides come from `070c:012a`, which for a monster
reads a byte at the member's place in the table (0x3694 + 0x82 x monster number, so beyond the four members): a
quirk, kept; what lies there during play is **hyp**. Then the state (`0d6c:0995`: 7 takes the party's place; a waiting
monster, state 1, that wakes wakes all of state 1; 13 and 14 are death) and the move into the square (`0d6c:0742`).

**View** (`2cda` +0x120b, from the item pass, slots under 15). The side seen is DS:052f[4 x direction + facing] (bit
0x10 mirrors); four ways of choosing the frame (+0x0fe4, +0x1094, +0x1186, +0x1125); placed by its middle with the
floor's darkening, the frame's variant table if the colour bits are set, then the worn parts at the same top left. A
see-through kind is drawn through the level's `.TLC` file: 256 bytes (a row number per colour, 128 and up: the colour
stays) and 20 rows of 256 (the colour to show, by what lies behind). A monster with `+1b` set also gets a mark of the
blow (the shape at far 00be); its drawing calls are **harness**, but no blow happens yet and the engine has no shape
for it.

Two faults of the program, not reproduced: a monster with no frame to show places the mark by a local it has not set;
a see-through monster's worn part would run a drawing routine that leaves two words on the stack (**code**).

**Vectors** (`rules_oracle/monsters.py`, made-up): definition 40, shape bookkeeping 40, variants 60 x 16, room 200,
state 200, move 120, placing 170, view 180; drawer flag words of the pass 370 (`blit.py`). On the user's levels as a new
game leaves them: 3,264 different views with monsters painted by the port and by the program's drawer (variant tables
made by the program's routine): 3,262 equal; the other 2 hold a wall decoration whose stored picture is shorter than
its size, so the program reads what the last unpacked shape left (with that buffer emptied they are equal too). The general census (11,187
views): the 167 that had given no verdict were the harness's instruction budget (3,000,000), used up by draws of things
behind the party with an empty shape header and a negative scale; with 80,000,000 and the buffer emptied all finish,
11,186 are equal and one differs in a long batch but is equal when painted alone (what earlier views leave that it
reads is not established).

In the remake: monsters are placed by the levels' scripts, drawn and take their turns (4.8); they shut their square.
What a level left keeps of its monsters is ours.

### 4.8 The monsters' turn (2026-12-27, `tools/landsoflore/monster-turn.ts`)

**Clock** (**code**). Timer records 1 and 2 of DS:2298 (19 bytes: routine, period, due, argument, clock pointer,
on) call `0bbc:000a` with arguments 0 and 1, period 6 of the 60 Hz ticks, first due at 0 and 3. The scheduler
(`0c21:000a`) runs a record when its due time is behind the clock and sets due = now + period, so polled every tick
each monster acts every 7 ticks. `0bbc:000a` does nothing when the word at DS:206b is 0 (1 in the image).

**A level's start** (`58bb:00f9`, **code**): all thirty records are zeroed and given state 16, which the turn passes
over.

**The turn** (`0d6c:189f`, **harness**). +1f counts up to the kind's +3c (states 7 to 9 and 12 do not wait). Then: flag
0x40 of the kind heals 1 to 8; monster flag 8 takes the party's place as the target; a waiting state may notice the
party or be woken (monster flag 0x10); the step picture +0b advances on one draw in four of the generator at DS:3842
(`2313:0000`); then by state:

| State | What it does |
|---|---|
| 0, 1 | stands; flag 0x10 wakes every monster in state 1; state 1 goes back to its place and facing (`129f`). It does not look for the party |
| 2 | goes back to its place (`129f`) |
| 3 | guards: looks along its facing (`0109`), or the party stands next to it (`13c5`) |
| 4 | wanders (`1419`) |
| 5 | between two blows: steps to the side (`1050`) while the party is within 0x100 |
| 6 | waits a count, then chases |
| 7 | ranged attack (`1630`), else chase (`1183`): turn to the party and strike when it is in reach, else walk (`089e`, `05f4`) |
| 8 | after a blow: three turns, then state 5 with a count from the kind's quickness and the difficulty |
| 9 | chases until a count runs out (flag 8 reverses the steps) |
| 12, 13, 14 | a script at the end of a count; falls, drops what it held and leaves the level; nothing |

Noticing (`0109`): kinds with flag 8 always do; else the party must be within three squares ahead of the monster and
in a column the view's own routine (`2cda:00f3`) finds open, **with whatever the party's last view left in that
routine's cache** (a quirk, kept). Walking: up to eight directions are tried in the order of one of two tables that
alternate; a kind with flag 0x80 opens a door in its way; flag 0x400 never walks.

The blow itself is §4.9. **Not ported:** most of what a ranged attack sends out (`shot`; its counters and dice are
ported).

**Vectors** (`rules_oracle/turns.py`): 400 made-up worlds (walls, three kinds, 1 to 10 monsters, the party moving),
24 timer runs each with no reset between them, 9,600 runs: all equal in the far segment, the compared parts of the
data segment and the calls out. Turns reaching the switch by state: 0: 266, 1: 729, 2: 632, 3: 278, 4: 416, 5: 576,
6: 128, 7: 9,694, 8: 533, 9: 100, 10: 242, 11: 229, 12: 396, 13: 53, 14: 391; 106 blows, 136 ranged attacks, 6 doors
opened by monsters (few). The program's constant tables are read from the user's executable on both sides; the test
is skipped without it. Controls: the party one square off, another generator state, or all doors shut make runs
differ.

**In the engine:** the timers run three program ticks to an engine tick; the view's column routine is run before the
turns (the program leaves its cache by drawing). Monsters wait while text, a question or a scene is on the screen and
until a champion is chosen (**ours**; what stops the program's timers is not traced). A ranged attack that is not in
is said once. Level 1's four monsters are all in state 1 and stand until woken.

### 4.9 The monster's blow, the members' harm (2026-12-27, `tools/landsoflore/monster-blow.ts`)

All of this is **harness** unless graded otherwise.

| Routine | What it does |
|---|---|
| `070c:03b1` | the member struck: of those present with hit points, the nearest to the monster (their places in the party's square, table DS:1f12, turned by the facing) |
| `070c:044a` | to hit: a roll of 1..100; at or over 100 - kind byte +0x3d it hits unguarded (result 2). Else the member's class word +6, times the difficulty's factor (fs:003e), divided by the kind's figure, is what the roll has to reach (result 1, else 0) |
| `070c:0793`, `06a3` | damage: the sum over eight kinds of harm (kind words from +0x18, times the kind's share), each times the member's word from record +0x27; for result 1 the protection (`000a`) takes away up to 0xd9/256, its product being taken as a signed word before the division. The blow does 2 dice of that many sides (`07e3`) |
| `070c:07f5` | a member hurt: not one that is down; cry, face 6, hit points, then either down, or the damage mark +0x42 and a timed effect of kind 2; kind of harm 4 is quartered for a member wearing thing 0xe5 |
| `0a21:06fd` | hit points or magic set (mode 0), changed (1) or set from the most (2), kept in 0..most; hit points at 0 set flag 8. Script function 20 uses mode 0 |
| `070c:0664`, `0bbc:0365` | a member falls: hit points 0, flag 8, the effects of kinds 1 to 5 end |
| `0d6c:0acc` | by a chance of kind byte +0x4c, the effect of kind +0x4d: 1 takes a thing and keeps it, 2 a condition (flag 0x80, timed), 3 a thing of place 5 is gone, 4 a thing drops out of the hands, 6 drinks the magic, 8 a condition (flag 0x100), 9 the monster heals by the damage, 10 everyone by chance another condition (flag 0x40); 5 and 7 do nothing |
| `0bbc:0744`, `0143` | the members' timed effects: five places per member, counted down by timer record 3 (period 15); kind 4 does 1 or 2 harm and starts again |
| `2cf4` +0x01ba | the party is lost when nobody present has hit points. The main loop asks after each fall (DS:20d1) |

**Vectors:** `rules_oracle/turns.py fights`, see §4.10 (the same runs hold both sides of a fight).

**Read, not ported (code):** when the party is lost the program plays a tune, runs a scene and shows a menu
(`2d5f` +0x06e1, `2d56` +0x13a9); with harm of a kind with bit 0x40 it instead gets the members up again, which no
ported source of harm uses. **Ours:** the remake says the party has fallen, takes no more commands and reports
`over`, so the shell stops autosaving. The effects timer always runs (the program stops it when no effect is left).

### 4.10 The party's attack (2026-12-27, `tools/landsoflore/attack.ts`, `monster-blow.ts`)

**Harness** unless graded otherwise.

| Routine | What it does |
|---|---|
| `0ca0:0012` | the click on a weapon. A member with a state bit of 0x314c is not ready. A wall ahead with flag 0x10 takes the blow (`2d1b` +0x0a2b, not ported). Each thing in places 0 to 3 runs its kind's script with event 0x400, the target and a wait word (0, -10, ...), then the block's script is told (`0845:1343`, the place read again); with nothing there, the same with item 0 (the bare hand, function 3). Then recovery: 4 ticks of the effects timer if damage is still shown, else `070c:012a` of 8, plus 4; halved for thing 0xe6; flag 4; a timed effect of kind 1 |
| `070c:027a` | the target: the nearest monster of the block ahead that is not dying, measured from the member's place |
| script functions 64, 65, 92, 108, 109, 113 | to hit (`044a`); hurt (`07f5`, member -1: everyone); a monster's field; the eight harms (`0793`); two dice of a size (`07e3`); one harm (`06a3`) |
| `070c:07f5`, a monster | not one dying; hit points, the damage mark +0x1b and its offsets +0x11 / +0x12; the kind's answer; sound; death is state 13, and the attacker's skill gets the kind's most hit points as experience. Every blow by a member also earns its damage, and for skill 0 the damage shows at the hand (+0x44) |
| `0d6c:0d2a` | the kind's answer, by a chance of byte +0x4e and number +0x4f: 1 keeps and 2 destroys a weapon whose kind byte +10 matches the harm (the thing taken off is the first of any place: a quirk, kept), 3 is roused (state 9), 4 and 5 heal by the damage for one kind of harm, 6 counts |
| `070c:00cf`, `2cf4` +0x0025 | experience by skill (dwords from record +0x6c); a level while the sum reaches the entry of the table at the start of the far segment: skill 0 gives 4 dice of 6 hit points, skill 1 two, skill 2 magic (a die of 8 plus 17, times the class word +0xc) and one die |

**The click areas** (**code**): records 7 to 10 of the button table, event flag 0x100 (the left button), 22 x 17 at the
panel's +0x2c, row 0x8f. The records below it (11 to 14) are the magic button, not ported. **The mark of a blow** is
shape 6 of `GAMESHP.SHP` (the program's loader puts that file's shapes at far 00a6 on: **code**).

**Vectors** (`rules_oracle/turns.py fights`): 300 made-up worlds with parties of 1 to 4; monsters' turns, the effects
tick, clicks on weapons, calls of `0a21:06fd` and of the special effects, one after another on the same memory until
the party is lost or the runs end: 15,625 runs, 4,233 clicks, 52 deaths reported to the block script, 50 levels
gained, all equal in the far segment, the compared parts of the data segment and the calls out. The weapon scripts are
made up and run by the program's own loader and interpreter (`07bc:047f`). Special effects 1 to 10: 99 to 145 cases
each; kinds' answers: 5 to 24 each. The user's `ITEM.INF` was not run in the comparison. One change to the program:
`06fd`'s bar animation is jumped over.

Controls change both the port's memory and the expected one before the program's writes are laid over it, so only
results can differ: armour 4 of 300 worlds (armour decides little here), difficulty 191, a hit point 122, skills 91,
monsters' guards 18. (Before round 16 such controls changed only the port's side and could not fail; the figures for
the turns were measured again: party square 369 of 400, generator 342, doors 56.)

### 4.11 Playing the first levels (2026-12-27)

A bot played with a player's clicks and keys from a new game (champion unmodified, no jump). What stopped it was ours
in every case found but the last:

- **Decorations were read two bytes early.** A wall set's `.DAT` is a count word and `0x48`-byte records; the loader
  `2d2c:0130` keeps the records only (**harness**: `rules_oracle/decoset.py`, all 12 sets of the user's by hash; with
  the count word left in none matches). Wall pictures were wrong and no button on a wall could be clicked.
- **Talking faces looped for ever.** The timed scripts ask `154c:0136` whether a line is still spoken: command 20 does
  not start a loop when it is over, command 21 adds its random delay only then, and with two or more buttons set up a
  running loop is left (**harness**, `tim.py`, 665 scripts). The remake plays no speech: a line counts as spoken until
  the reader reads on. With one button or none the program's own way out of such a loop is **not known**; the remake
  leaves it when the reader reads on (ours, **hyp**).
- Script functions 30, 52, 68, 72, 85, 91, 102, 123, 127, timed-script actions 3 and 4 and the sound of function 74
  were missing (**harness**, `play.py`, on made-up state; 91 and 127 by the calls they make). 72 sets timer records
  5 to 7 (DS:2298, 19 bytes each), which run function 0x401 to 0x403 of the level's script when due (the records:
  harness; the engine's scheduler for them: **code**, not exercised by a test). Whether the program switches them
  off when a level is left is not read. 2, 6, 138, 139 and 178 only draw or wait: stand-ins (95 also steps
  the animation slots, § 4.23).
- The user's own `ITEM.INF`: the four functions that hear a blow and call only ported natives run in the fights of
  `turns.py items` as in the program (**harness**, 5,213 runs, 103,110 script instructions, 100 made-up worlds;
  output holds the script and stays in `build/`; changed monster records differ in 11 worlds). Function 3 (no
  weapon) is one of them. The other 20 functions that hear a blow call unported natives and were not compared.

Where play ends now: the bot leaves level 1, fights on level 2 and on some runs passes on to another level before the
champion falls; it has no tactics, and the camp (rest) is not ported.

### 4.12 The camp, using a thing, the loaders (2026-12-27)

**The camp** (`2d7a:0020`, `tools/landsoflore/camp.ts`; button record 89, callback `2d7a:0020`, at 32,178, 22 x 22).
**Harness** (`rules_oracle/camp.py`, 146 whole rests on made-up parties, 4 more without verdict):

- Members present and not down are looked at. A poisoned one counts as poisoned, not as short of hit points. If nobody
  is short of hit points or magic there is no camp, only a line (two different ones, with and without poisoned).
- Ticks between gains: `600 / best maximum + 1`, at most 30, for hit points and the same for magic; half of that for
  the poisoned, at most 15, from their highest current hit points. One point to each a time. There are no hours.
- One first pass runs the monsters' two timer routines, the doors and record 4 sixteen times (32 with DS:1f3a set)
  before anybody gains; every later pass four times (8), then looks for a key or click, then the poison and the gains.
  The monsters are called directly, not by their timers, so their pace is the machine's.
- A poisoned member loses a point at each of its times (`070c:07f5`); one brought down is no longer counted.
- The rest ends when nobody is short any more, on a key or click, or when DS:20d3 is set: by a monster's turn in
  state 5 (**code**; `0a21:168b` also sets it, on a path of its own not reached from the camp).
- A member at no hit points and not down is never healed (`070c:0a8f`), so such a rest ends only from outside.
- Waking: a member struck during the rest cries and shows another face.

The port's one choice of its own: one pass per program tick (**ours**; the program runs as fast as the machine). The
camp's lines are in the remake's words. Record 4 (`0bbc:040b`) is taken to be drawing only (**hyp**).

**Using a thing** (`0ca0:04dc`, the right button on a member's panel; **code**, not compared as a whole): a kind with
bit 1 in its word +3 runs its own script with flags 0x400, then the square's level script with 0x400; a member down
takes only a kind with bit 0x20. Otherwise one of three lines of the program's. The level script's member variable is
not passed by the remake. Of the 46 kinds of the user's table that can be used, 10 run without reaching an unported
function when tried once each; the rest are spells and things like them (functions 37, 38, 97, 120, 129, 130, 171,
173 and others), and 14 of those stop with a script error.

Functions 112 (**harness**, `play.py`, 200 cases) and 187 (**code**: stepped over, never "still playing").

**The loaders** that feed both sides of the other comparisons, against the program's own on the user's files
(**harness**, `rules_oracle/loadset.py`): the wall table and grid of all 29 levels (`2d2c:14a0`, `2d2c:057c`) and the
unpacker `2ded:0214` on 4 grids and 12 each of `.VCN`, `.VMP`, `.CPS` and `.SHP`: all equal. A grid read one byte on
differs. Not compared this way: the `EMC2` file reader, the `.TIM` and `.WSA` containers (the codecs inside were),
the frame tables of shape files, the item kinds (set by the start-up script, **code**) and the string files.

**The first fight on level 2.** The state the bot was in when it met it was laid over the program's memory
(`turns.py start`, output in `build/`) and both ran the same schedule (both monster timers every 6 ticks, the members'
effects every 15, a click on the weapon whenever the schedule came round), 100 runs with other dice, 35,965 steps:
equal in every step, and the lone champion fell in 61 of them. So the loss is the program's arithmetic for a party
that stands and strikes there, not the port's. **Not** established: whether level 2 can be passed by other play (the
bot has no tactics), and nothing was compared with the running game.

### 4.13 Magic (2026-12-27, `tools/landsoflore/magic.ts`)

Harness: `rules_oracle/turns.py magic` runs made-up fights in which the members also press the magic controls; 60
worlds, committed in `vectors/magic.json.gz`. Compared after every step: the far segment, the listed parts of the data
segment (both generators, the cast record at `4d78`, the list at `81f2`, the word at `23ba`) and the calls out
(sounds, the magic lines, the request for a choice). Drawing, waits and the two animation files are stubbed.

| Routine | What | Grade |
|---|---|---|
| `0ca0:0662` | magic button: nothing for a member whose flags meet `314c`; if the weakest strength can be paid, flag `10` toggles and `23ba` names the member | harness |
| `0ca0:06cb` | strength button (strength = (pointer y - 0x90) / 8): busy flag 4, the cast, a timed effect of kind 1 (the recovery) and experience for skill 2 of strength squared; a refused cast takes the busy flag off again | harness |
| `0845:1280`, `122b` | the cost check with its line; how many of the four strengths can be paid (dims the rest of the list) | `1280` harness, `122b` code |
| `0ca0:079a` | any other click while the strengths stand shuts them (the program then puts the click back in its queue) | harness |
| `2d8a:002a>02ad` (the unit's cast routine) | record of the cast at `4d78`; spells marked so are refused facing a wall; a caster below zero is a thing (no cost, no check); then the spell's routine from the table at DS:1424 | harness |
| `2d83:0020` | first spell: the first block up to four ahead with monsters (`0845:0c7e`), the nearest in it (`070c:027a`), one kind of harm (type 5, nothing guards), then six sparks placed with 12 draws of the C library generator | harness (pictures not) |
| `2d18:002a` | healing: 16 frames, each a point or more; the share per frame is worked in 16 bits, so a gain of 128 or more wraps and gives only a point a frame. The two strongest strengths also end poison | harness |
| `2d8a:00c4`, `0184`, `00e3` | the choice of who is healed; a member's panel chooses, any other click gives it up and pays back | harness |
| `2d86:0647` | learning a spell (7 places; a full list loses its first) | harness |
| `0ca0:04dc` | the thing in hand used on a member (now `inventory.ts` `useOnMember`), compared whole with the thing's own script left out | harness |
| `2d2c:135f` (one part) | a new game knows the first spell alone | code |

The spells' records are 28 bytes each in the program's own file at segment `27dd` + 0x10 (the listing shows the
relocated `37dd`): name string, four magic costs, two unused words, four costs in hit points, two words, the routine's
number and a flag. Ten records are filled. The port reads them from the user's file.

Not ported here: the lines the
program prints for blows and levels.

### 4.14 Spell pictures, a wall click, locked controls (2026-12-27)

**Spell pictures** (`tools/landsoflore/spell-picture.ts`, `remake/spell-play.ts`). The thrown spell is `2d83:0020`, the
healing `2d18:002a`, both built on `0845:0d5e` (play a range of an animation's frames at a place). **Harness**
(`rules_oracle/pictures.py`, 285 made-up cases, none without verdict): the drawing calls in order with their
arguments, the frame copy with transparency and see-through tables (`1ddc:0026` flags 5), the tint through a table
(`19c9:1100`) and the building of that table (`2ce1:0043`, `19c9:12a2`). Entries 0 to 3 of a built table are not
compared: the program reads its stack there. The healing picture's frame tables are read from the user's program.
The order of pages, waits (60 a second) and copies as the remake plays them is **code**; the whole played picture is
not compared with the game by pixels, and monsters are not paused while it runs. The screen's one palette is the wall
set's below colour 128 and the play picture's from there: **code** (a spell picture shows correct colours in the
browser only so), not compared. Other bits of the drawer's flag word are not ported.

**Wall click type 6** is `13e8:0261` (**harness**, `walltakes.py`, 120 cases, the hit test and the two calls stood
in for): with a thing in hand and the pointer on the wall's decoration, the thing is put into the quarter of that
square facing the party.

**Script functions 179 and 180** (`2d5f:00e3`, `00e8`) lock and free the controls: flag 0x2000 on every member present
and a byte at `2803:0048` (**harness**, 80 cases). The greyed buttons are not drawn. 31 and 32 set up and take down a
picture area with its own pointer: a stand-in that does nothing (**code**).
40 clears the same word as 59 after a fade, 125 only answers 1, 126 redraws: stand-ins with no drawing (**code**).

**Moving while a scene is up.** The program's movement does not read the scene byte `2803:0044`; the readers are the
pointer highlight, the button drawing, function 156 and two unit routines (**code**, a byte search of the program).
So the party steps and turns, and the scripts for leaving and turning run; level 1's set-up leaves the byte set and
its opening conversation starts on the first turn. The remake had spent that press on clearing the scene. The remake
still ends a scene that no script ended once the party leaves the square (**ours**). Whether some other part of the
program's input holds the keys back was not checked in a running game.

### 4.15 More script functions, the level with two wall sets (2026-12-27)

Script functions 4, 76, 90, 103, 104, 110 and 133 are ported (**harness**, `rules_oracle/partyfn.py`, 400 made-up cases,
none without verdict; the movement routines, the die, the party's size and the maker and packer under 76 are stood in
for). A script that a scripted step would start did not run inside the running one until round 29 (§ 4.22).
A probe of every function called by the scripts of levels 1 to 5 leaves one unhandled: 117 (`0fbe:22fb`), which
goes through the things and monsters on a block and needs the flying things (since ported, § 4.17).

Level 22 loads its walls from one archive holding two numbered sets (`YVEL1`, `YVEL2`); the export had looked for a set
without a number and left the level out. Its 588 sampled views draw with the same calls as the program
(`view-census.ts 7`, `view_levels.py 22`; null control 0 equal). Switching to the second set in play: § 4.22.

### 4.16 Playing through level 3 (2026-12-27, round 23)

Three faults of the remake, found by playing by commands from a new game:

- **A scene byte without a conversation.** Script functions 154 and 155 set and clear the far byte 0x44 alone. The
  remake ended "a scene left on the screen" whenever the party stepped off the square, which zeroes DS:7fd6 as
  function 82 does; a level script keeps a bit of its own there (variable 8) while the controls are locked, found it
  gone and never unlocked them. The remake now does this only when the conversation's bit (2) is set. That the
  program's movement leaves both alone is **code** (§ 4.14). Test with a null control.
- **Function 187** (`0fbe:33b5`, **code**): argument -2 asks whether a recorded line is playing, -1 stops it and answers
  1. The stand-in had them the wrong way round, and a script that waits in a loop for the line to end did not end. No
  voice is played, so the answer to the question is 0. Test with a null control.
- **New game:** money and carried things (§ 3).

**A fight from play, again.** A state on level 3 with one champion was laid over the program (`turns.py start`,
`STEPS=` for a longer run): 100 runs of 420 steps and 30 runs of 1,600 steps, the port equal in every step
(41,920 and 40,010 runs of the schedule; the null control differs in 30 of 30). The champion fell in 2 of the 100 and
9 of the 30. The party stands and strikes in this schedule and does not move; play with movement was not compared.
The things such monsters take in a blow (§ 4.9, effect 1) are the program's rule.

**Not in yet, and met here:** most ranged attacks. The engine says so when one is made, so the level is easier in the
remake than it would be with them.


### 4.17 Things in flight (2026-12-27, round 24; `tools/landsoflore/flying.ts`)
Unit `0b6b`: eight records of 0x11 bytes at DS:4dcc: +0 active, +1 type (0 stays on the floor, 1 deleted where it
comes down), +2 owner (member; 0x8000 | monster; 0xffff), +4 item, +6 x, +8 y, +0xa height, +0xb direction of eight,
+0xc range, +0xe priority, +0xf what stops it, +0x10 wall mask. While it flies the item is in its square's list.

| Routine | What it does | Grade |
|---|---|---|
| `0bbc:040b` | timer record 4, period 1: one step of 32 units for every flight; the camp calls it too | harness (the camp's call: code) |
| `0b6b:00f9` | what is struck: the square's script (flag 0x8000), monsters (all on the block for kind flag 0x4000, else the nearest), members; harm is done by the item's own script with event 0x8000 | harness (the calls, not each script) |
| `0b6b:032f` | launch; with all eight in use the farthest is evicted | harness |
| `0d6c:1630` | monsters' missiles, attack codes with 0x8000 or 0x4000 | harness |
| `0ca0:01cf` | the party throws the thing in hand | harness; the two click areas (button records 86, 87) code |
| script functions 114, 117 | launch from a script; move everything on a block to another | harness |
| `2d2c:1e72` | on leaving a level thrown things come down; spells' things are kept with the level | harness for the landing, code for the keeping |

Comparison: `turns.py flying 100` (`vectors/flying.json.gz`), whole made-up fights with these switched on, all 100
equal. Exercised: flight steps 3538, throws 971, script launches 479, moves 272, levels left 246; ends by wall 592,
monster 157, party 78, range 83; item told of flight 243. Launches by member / monster / nobody: type 0 830 / 81 /
106, type 1 65 / 79 / 134. Null controls (changing the expected side): flights turned 90 of 100 differ, no wall stops
them 44, the party a square off 93. One made-up world is cut short (the program's sum of harms for nobody reads stray
memory: no verdict), and made-up weapon scripts in this mode do not read a monster's field (stray memory for an empty
slot). Attack code 4 (`2da0:002a`, levels 19 and 21): § 4.22. The program looks the flying size up in the kind
table by the item's **number**; the port keeps that and takes no flag past the table's end.

**Drawing** (`2cda` +0x1791, in the item pass; `floor.ts` `flightLook`): a kind with flag 0x1000 whose item has
neither 0x4000 nor 0x8000 takes a 10-byte record at 24dc:0082 (the kind's picture byte; 7 with flag 0x800): three
shapes by the side it is seen from (the fourth side is the third mirrored) and two flag words (mirrored,
see-through, upside down). A thing no flight holds is not drawn. **Harness** by draw calls (75 flying draws of the
990 floor cases; a turned flight differs in 20 of 225) and the upside-down blit by pixels (`blit.py`, 24 cases;
drawn upright 22 differ). Seen once in the browser. Not compared with the running game.

### 4.18 Spells 2, 5, 6 and 7 (2026-12-27, round 25; `tools/landsoflore/spells.ts`)

Harness: `SPELLS=2,6,5 turns.py spells 150` (committed `vectors/spells.json.gz`): 150 made-up worlds, 7,965 runs,
1,149 strength buttons, none without verdict. The spells' own tables in the data segment (harm, dice, the light's time,
sounds, frames of the pictures) are written over with made-up numbers in each world, so the vectors hold none of the
program's. Compared: the far segment, the listed parts of the data segment (with `0b44`, `0c6e`, `0ff6`, `2144`,
`7fb6`, `8080`), and in order the sounds asked for, the block script calls, the animation file asked for, and every
run of an animation or palette fade (`0845:0d5e`) with its frames, ticks, place and restore flag. Spell 2 took its cost
at every strength (25 to 59 casts each), 5 and 6 too (21 to 39). Null controls (another generator word, other numbers
in the harm tables, other walls) differ. 40 casts froze level 11, 73 blows broke a mark.

> **Correction (round 26):** round 25 called the effect on level 11 a light that goes out. It is a freeze of the
> level's swamp that thaws; see § 4.19.

| Spell | Routine | What the program does | Grade |
|---|---|---|---|
| 2 | `2d1b:03a5` | on level 11 freezes the level (timed effect of kind 8; word `8080` bit 4). Strengths 0 to 2: one size of harm, kind 3, to the monsters of the square ahead (`2d8a:0047`: only to the first if it is large, except on level 22). Strength 3: dice of harm to each (`2d1b:0843`), one that would die is taken away at once; a mark (bit 4 of the square's byte +9) is put on the square and broken again if one is left standing | harness |
| 2 | `2d1b:0a2b` | the party's blow at a marked square breaks the mark instead of striking | harness |
| 2 | `2d1b:078f` | the freeze ends: word `8080` bit 4 off, on level 11 a palette fade | harness (the fade call); the palettes: § 4.19 |
| 5 | `2d4d:0027` | one size of harm, kind 0x80, ahead, with the word `2144` up so nothing is redrawn; then its two runs of pictures | harness |
| 6 | `2d28:0027` | its picture four times, then one size of harm, kind 5, ahead; leaves word `7fb6` set | harness |
| 7 | none | the table has no routine: the cost is paid | code; cost and dispatch as for the others |

Quirks kept: the block script of a monster taken away by spell 2 is told the next monster of the list, not that one.
The first spell also leaves `7fb6` set (`2d83:03a4`); the port had missed it (found by these vectors, fixed).

**Pictures as played** (`remake/spell-play.ts`): the calls above are compared; what draws them is ours and **code**:
frames painted with the level's see-through tables over the screen as it was, the palette fade of spell 2 (colours
below 128: no red, green the mean, blue twice it, from `2d1b:015f`), the per-frame hook of spell 6 (`2d28:0230`, a
palette flicker and its sound) not ported, one sound at the start instead. Seen in the browser for spells 2 (strengths
1 and 3), 5 and 6 (strength 3); colours looked right. Spell 6's picture runs over the edge of the view's opening, as the
program's copy does (§ 4.19). Nothing is compared with the running game.

### 4.19 Spells 4, 8 and 9, things that act on members, rest and level 11 (2026-12-27, round 26)

**Spells.** Harness: `SPELLS=2,6,5,4,8,9 turns.py spells 280`: 280 made-up worlds, 15,102 runs, 2,136 strength
buttons, none without verdict, none different; 15 to 57 casts that reached their picture per spell and strength; 33
casts of spell 4 pushed 83 monsters.

| Spell | Routine | What the program does | Grade |
|---|---|---|---|
| 4 | `2d15:0027` | three runs of one picture file (the third backwards). Strengths 0 and 1: every monster of the square ahead is moved eight steps on in the party's direction, only when the square beyond is free of monsters, marks and a wall of one kind; each moved monster's id is told to the block script of the square beyond (flag 0x800). Strengths 2 and 3: a harm per strength (two words at `0a62`), kind 0x80, nobody's sum | harness |
| 8, 9 | `2d07:0008` | one cloud picture, frame by frame, three ticks each, then harm 15 of kind 6 to each monster ahead | harness |

**Script functions of the things' scripts** (`magic.ts` `itemFunction`; `turns.py magic`, 300 worlds, 26,961 runs,
414 to 901 calls of each harnessed one):

| Function | What it does | Grade |
|---|---|---|
| 62 `0fbe:1515` | answers 0 | harness |
| 115 `0fbe:2290` | ends a member's marks and timed effects of kinds first to last (`0bbc:0365`) | harness |
| 150 `0fbe:2a1f` | the next monster on a square after a given one (-1: from the start), or -1 | harness |
| 158 `0fbe:2c5c` | a condition (0x40, 0x80, 0x1000) takes a member by a chance in a hundred unless a given mark is set (`2d00:007b`, the routine of the monsters' blows) | harness; the line it says for poison: code |
| 170 `2cef:02ef` | all hit points back, a fallen member up, poison ended; with a picture | harness (memory and sound); the picture is not ported |
| 176 `0fbe:2f7d` | flashes colours 2 to 127: the bits of the argument half way to full, the others halved (`0845:0f86`) | code |
| 184 `0fbe:336f` | redraws the view | code |

> **Correction:** `0bbc:0365` has seven kinds; kind 7 ends mark 0x1000 and kind 6 has none. The port had five.

The monsters' blow that poisons goes through the same routine as 158, which says a line; the remake's blows do not
say it (**code**, open).

**Resting** (`camp.ts`). The rest loop calls `2d1b:0be7` once, after its settling passes; the port had missed it (the
camp's harness had it stubbed). A square's mark 0x10 goes, leaving 0x40 when both of its first two sides are clear;
0x40, or else 0x80, goes at the next rest. Harness: `camp.py`, 300 made-up rests, 289 with a verdict and 11 without,
with 24 marked squares each; a control with other wall tables differs. The rest loop calls the monsters', doors' and
flying things' timers and not the members' effects, so a freeze does not run down while the party rests (**code**, by
the calls of the camp unit; the remake does the same).

**Level 11.** Spell 2 does not light the level: `2d1b:00b2`, when level 11 is loaded, reads 384 bytes of
`SWAMPICE.COL` (colours 0 to 127) into a second palette; the cast exchanges it with the level's own, and the end of
the effect exchanges them back (`2d1b:0431`, `078f`). Nothing else in the program reads the bit (**code**, a byte
search). The remake draws it (**code**); seen in the browser, not compared with the game. The thaw changes the colours
at once, where the program fades over 40 ticks.

**Edge of a spell's picture** (**code**). `0845:0d5e` draws into a hidden page at the given place plus the file's
offset, with no window, and copies to the screen the rectangle of the file's width and height at the given place. So a
picture larger than the view runs over the frame, and rows or columns outside the rectangle are not shown. The remake
copies the same rectangle.

### 4.20 Spell 3 (2026-12-27, round 27; `tools/landsoflore/spells.ts`)

Unit `2d03` (entry +0x002a; ball drawer +0x0649; its eight shapes are `FIREBALL.SHP`). Harness:
`SPELLS=2,6,5,4,8,9,3 turns.py spells 280`: 280 made-up worlds, 14,900 runs, none without verdict, none different; 91
casts of spell 3 reached their picture (16 to 34 per strength). Its harm, sounds, burst-frame tables, the program's
sine table and the shape heads are overwritten with made-up numbers.

| Step | What the program does | Grade |
|---|---|---|
| thing | a thing of kind 9 is made (`07bc:012d`) and deleted again (`044c`) | harness |
| walk | from the party's own square, up to three squares ahead: the block script is told (flag 0x200, the thing); the first square with monsters takes the harm (kind 4, the strength's number) on each of them; an empty square is left unless its side facing back meets `0x531e` bits 7 | harness |
| picture | 4, 5, 6 or 5 balls by strength, less three, at least one, start at height 1000 and speed 10 (+2 a tick to 40), at one tick a frame; the first bursts in six frames of two shapes (one see-through), the others vanish on landing; a sound at each landing. Sizes and places shrink by 16 for each step walked (one more below the highest strength, at most 48) | harness (drawing calls, not pixels) |
| after | the block script is told (flag 0x20, the caster, 3) | harness |

The picture's sizes are worked in 16 bits, so the height's share overflows for large values; this is kept. The
program's loop also reads ball records that were never made (null pointers); the port does not. The remake plays the
calls over the kept screen (**code**), seen once in the browser at the highest strength from a set-up state; not
compared with the running game.

### 4.21 Sound (2026-12-27, rounds 27 and 28; `tools/landsoflore/sound/`, `remake/sound.ts`)

Grades are given per point. **Nobody has listened to any of it.**

**Driver and clock.**
- Drivers in `DATA/DRIVERS.PAK`: `ALFX.DRV` (Westwood's AdLib driver, a later revision of the Eye of the Beholder one:
  the note tables match, the code does not), Miles AIL `.ADV` drivers for MIDI and digital sound.
- Far call of byte 0 with the function in BX (returns with IRET; 3 reset, 4 data, 6 play, 9 / 10 read / set a byte of a
  program: AX program, DX which, CX value); far call of byte 3 is one tick (**code**).
- Tick rate: the program's table of drivers (DS:1a78, 12 bytes: file, extension, rate, flag) gives `ALFX.DRV` 72. The
  loader (`2db6:0086`) registers byte 3 as a timer of its timer library and sets that frequency in Hz (**code**). The
  library then writes PIT divisor 16572 for it (**harness**, `soundreq.py` `timer`): 72.0 a second. Round 27's 72.8 was
  a guess.
- One copy of the driver serves the effects and the music when both use it (**code**, `65d3`).

**Files.** `.ADL`: 250 words (sound number to program, FFFF none), then the program data. A program starts with its
channel, its priority and, in byte 3, an attenuation. The FM effects are played from the `.ADL` file the driver holds:
with music on, the level's file, loaded by script function 99 or by playing a number (`067a:003e`); `LORESFX.ADL` only
while music is off (**code**). Samples are unpacked 8-bit PCM in Creative Voice files (`VOC.PAK`).

**Requests** (`sound/request.ts`; **harness**, `rules_oracle/soundreq.py`, 1,900 made-up vectors, none without verdict).
- `067a:02f5`, an effect from a block: distance `1aff:02d2`; past 15 squares (3 for sound devices 6 and 7) nothing; else
  `(15 - distance) * 16`, halved for each of up to three blocks on the way towards it that is marked or has a wall with
  flag bit 1 on side 2 (400 cases). While the view is waiting to be drawn the program keeps the request and plays it
  after the next one or after the redraw; the remake plays at once (**code**).
- `067a:0417`: the effect's priority word above 0 scales with the loudness; 0 or below stands as it is and an FM sound
  plays at full volume. A sample plays if a digital voice takes the priority and the file is there; **otherwise the
  driver gets the number** (0xa8 becomes 0xa7). Sample volume: the options' byte times 2 plus 55, times the loudness
  over 256 (400 cases).
- `16cf:01c8`, `0ae2`: four voices; the first idle one, else the first whose priority is not above the new one
  (300 cases). With too little memory the program has one voice; not ported.
- In the driver a channel keeps its sound while the new one's priority is lower (signed; **code**). Loudness reaches the
  chip as attenuation steps (`178d:01ef`: `63 - ((63 - a) * volume >> 8)`, channel 9 left alone; **code**).

**Music the program starts itself** (**code**; a census of the calls of `067a:01d1` and `003e`): at the end of loading a
level the number at DS:0cf4, which script function 30 sets (`2d2c`); the lost party's number 325 (`2d56:13a9`); the
options menu when music is switched on again. **Fights and resting start none.** Script functions 99 / 100 and timed
actions 11 / 12 load and play (round 27 had 11 and 12 as effects).

**Speech.**
- `.TLK` archives of `GAME.DAT`: `00` for strings with 0x4000, else the level's. A file's name gives the string number
  (hexadecimal in `00`; `@nnnn` is n + 1000), the speaker's letter and the part (**code**, `154c:02ec`, not run).
- `154c:040d` finds a line: binary search by string number, then towards the speaker's letter (`_` is anybody's), then
  back to the first part; the parts that follow have the same number and letter. A speaker without a recording gets
  the neighbouring string's (**harness**, 400 made-up indexes; a walk off the list, which in the program ends at the
  archive's first or last file, is none here).
- Who speaks (`130a:03cd`, **harness**, 400 cases): script speaker 0 is the first member, 1 the current one, others are
  characters' numbers; **a character who is not in the party says nothing and the line is not printed either** (8 is
  always taken). The current member being a champion (a negative number) and speaker -1 take a member by chance; the
  remake takes the first (**hyp**). The letter is the first of the member's name (`154c:057b`, **code**).
- Lines come from script function 94 and timed action 7 (with a speaker), function 122 and timed action 13 (speaker
  0) (**code**). Before a new line the program waits for the one playing (**code**).

**What the remake does.** Function 187 answers "no line is playing" (-2) and stops the lines (-1): scripts never wait
for a recording, so the game state does not depend on the files, sound settings or the machine (ours). Lines therefore
queue in the mixer, one after another, and stop when the reader reads on (ours); what a script draws after a line can
come before the line has ended. V switches voices off and on. Music repeats where its writes repeat
(`capture.py` `period`: each channel's pitch and key writes; **hyp** that this is the piece's loop); a piece that
neither ends nor repeats in 360 s is cut at 120 s and repeated whole. Effects are mixed as clips: they do not take a
channel away from the music, and the FM clips are our OPL2 model, never compared with a chip.

### 4.22 The later levels' functions, scripts inside scripts, the breath (2026-12-27, round 29)

A probe of every function the scripts of all 29 levels, the things and the start-up name (175 numbers, 12,704 calls)
left 30 unhandled. All are ported or stepped over now (§ 9). `tools/landsoflore/script-natives.ts`, **harness**
(`rules_oracle/scripts29.py`, 1,800 made-up cases, 0 without verdict, all equal; changing the deciding argument makes
each function that takes one disagree; drawing, sound and the ported routines under them are stood in for): functions
4 (10 to 13), 29, 50, 51, 57, 58, 96, 101, 107, 131, 132, 134, 136, 137, 140, 141, 151, 153, 157, 160, 163, 165, 166,
168, 174, 175, 183, 186 and the breath. 105 and 121 are **code**. Of 140 and 141 only the words a script can see are
compared (DS:7fd6 bit 2, far 45 / 46), not the panels' places. Quirks kept as the program has them: 136 follows the
block table by the thing's number; 165 looks at no member when one is named; the breath asks whether the member of a
running counter is present and hurts the member of another.

- **A script runs scripts** (**code**). `0845:1343` gives each run a state of its own, so a step, a turn or a thing
  put down by a script runs the square's script inside the running one. One that waits for the reader holds those it
  was run from, and those the same call still has to run, until it has ended. Stopped at a depth of 8 (ours); a
  change of level asked for inside waits for the outermost script (ours; the program loads at once).
- **Function 9** in play changes the wall set (level 22). **Attack code 3**, the call for help, prints its line;
  **code 4** (`2da0:002a`, levels 19 and 21) hurts each member it reaches by the level's number plus 10.
- **Timed scripts:** the user's 139 use commands 1, 2, 3, 6, 7, 20, 21, 23, 24, 25 and 29, all ported. Of the actions
  of command 25, 5 (a colour fade: only DS:20d5 is kept), 8, 9, 15 and 16 only show something, 2 does nothing (**code**).
- **Stepped over** (nothing a script reads is answered or written, **code**): 2, 6, 26, 27, 31, 32, 37, 38, 89,
  93, 106 (the remake stops its speech), 138, 139, 142, 143, 152, 159, 164, 177, 178, 181, 182, 185, 188; 10, 22,
  86 and 148 load files the export has taken out. Not shown in consequence: fades, the shake, a burst of particles, a
  picture laid over the view (164), full pictures (138, 139, 182) and the frames of animations. 152 draws from the
  die in the program and not here. 129 answers at once (ours), 187 that no line is playing (ours).

**Run over every level** (remake only, `build/lol-remake/r29/wander.ts`): each level loaded through its set-up
scripts, random player commands, health refilled before every command and the party set on random squares (debug
aids): 2,000 commands a level, twice. No exception, no script error, no function unanswered; a save read back gives
the same bytes and the same next step (10 per level and run). The longest wait was a timed script of about 270
commands that ends. This finds faults of ours that stop the engine, not wrong behaviour. The 15 level changes written
with constant arguments arrive at their square (`links.ts`); 55 more call sites of function 60 take variables and
were not asked for.

### 4.23 Animation slots' frame runs (2026-12-27, round 30; `tools/landsoflore/slots.ts`)

**Correction.** Functions 36 and 42 were read as portrait animations and stepped over, and 95 as drawing only. They are
rules: a script sets a slot's entries (function 35), starts one (36) and then loops over 95 until 163 names the entry
that ran out. With the three stepped over the loop never ended in the remake and the script was cut off with an error.

The six records of 0xb5 bytes from DS:4ee0 hold the run: +8 the tick of the next frame, +0xc running, +0xd asked to
stop, +0xe ticks a frame, +0xf the entry, +0x10 the frame, +0x11 the times run, +0x14 the entry that ran out last
(0xff: none), +0x15 sixteen entries of eight words (first frame, last frame, times again, next entry or 0xffff, ticks
before it, whether a stop still lets it go on, sound or 0xffff, the sound's frame). Start `130a:0c28`, stop
`130a:0cf6`, step `130a:012a`, upkeep `130a:028a` (run by 95; it does nothing while DS:7fd6 bit 8 is set).

- Start, stop and the upkeep on made-up slots: 900 cases equal, 0 without verdict (**harness**; drawing stood in;
  `rules_oracle/slots.py`, `__tests__/slots.test.ts`, whose control moves every frame on by one).
- Opening an animation (function 25, `5eb5:0998`) stops the slot, sets +0x14 to 0xff and +0xe from the fifth argument
  (**code**).
- The engine steps a run on its ticks and once on every call of 95, so that a script's own wait ends (ours: in the
  program the clock moves while the script loops). Function 178 (speed) is still a stand-in.

### 4.24 A person's screen holds the movement (2026-12-27, round 31; `tools/landsoflore/scene-state.ts`)

Script functions 146 (`0fbe` table, six arguments) and 147 (four) set up and take down the screen of a person or a
shop. Besides the drawing they change what rules read (**harness**, `rules_oracle/scenestate.py`, 1,200 made-up cases,
all equal; drawing, sound and pictures stood in for): the far bytes `2803:0044` to `0048`, the control bits DS:7fd6 and
the byte DS:7fdc. A full screen with its frame redrawn sets bit 2 of DS:7fd6, the bit under which the movement pad
does nothing; 147 clears the bits it set and no others.

> **Correction:** both were ported as setting and clearing the byte `2803:0044` only (and 147 as zeroing DS:7fd6). The
> pad stayed live under a person's screen, so a click on the left part of the screen's own leaving button stepped the
> party back. "Moving while a scene is up" above holds for the byte alone (functions 154 and 155), not for these two.
> Engine test with a control: `__tests__/engine-scene.test.ts`.

### 4.25 The closing program (2026-12-27, round 36; `tools/landsoflore/finale.ts`, `remake/finale-view.ts`)

`FINALE.EXE` is a plain large-model program (not packed, no overlays), with three archives of its own. Its `.TDS` symbol
file is from another build: names match, offsets drift. Offsets below are in its load image.

**What the game gives it** (code). Script function 105 (`MAIN.EXE` `0fbe:3282`) waits for speech and runs it with four
arguments: the leading champion (from the first member's flags word, fs:363b), a fixed word, the difficulty setting
(`(ds:7fda & 0x30) >> 4`) and a path. Nothing comes back: the game's process is replaced. The engine emits this as the
event `finale`.

**Flow** (`4a9f`; harness). Set-up (font, a data file, buffers), then a loop: (1) a timed script (`.TIM`) until its
first function ends, which no key skips; (2) a scrolling text with a figure beside it, left by any key, then a wait of
120 ticks or a key; (3) the champion's picture, with one more line at difficulty 2, then a wait for a key. Esc there
leaves; any other key starts the loop again.

**The timed scripts** are run by this program's own engine (`80ef`, 31 commands at DS:e80, 15 functions of its own at
DS:efc), not `MAIN.EXE`'s. Two results that reading alone had wrong: the score-fading function (`5504`) tests its
argument and jumps to the next instruction, so it always fades; opening an animation whose file is missing leaves the
slot's handle as it was. Its first frame is drawn at opening only with flag 4.

**Routines shared with `MAIN.EXE`** (code; equal by masked machine-code search): the animation open / frame / close,
palette fade and bump, data loading, shape drawing, text printing and width, string unpacking, page copy. Run on this
program on `MAIN.EXE`'s vectors (`rules_oracle/finalefade.py`): the picture difference routine, 300 of 300 equal, and
the two string expanders, 300 of 300 equal (its letter tables stand elsewhere). The text and shape drawers' vectors were
not run on it.

**Palettes, cross fade, animations** (`finale-fade.ts`, `finale-anim.ts`; **harness**, same file, made-up input).
- `e856`: with the largest distance of a gun `m`, the time between steps in 256ths of a tick is `(ticks << 8) / m`,
  at most 0x7fff; time and step are then raised together while the step is not above `m` and the time is under a tick.
- `e91e` moves every gun by the step, not past its target; the fade `e79d` waits after each step that moved something,
  for the whole ticks of the running sum (150 rates, 150 steps, 57 whole fades equal, 3 without verdict; the null
  controls change the expected side).
- The cross fade (`8a2a`, custom function 5) makes every pixel `table[new * 256 + old]`, three times, 10 ticks apart,
  then shows the new picture (20 pages equal). The tables are 64 KiB `.TAB` files beside the program, not in its
  archives; `lol:extract` takes them.
- Every animation of the closing script is opened with flag 2: no picture of its own, each difference is XOR-ed
  straight onto the page, over the still picture there; a first frame of the file's own is written as it is unless the
  file's flag 2 asks for XOR. Frames are walked one difference at a time, the short way round when the file has a
  difference back to its first (120 made-up files, 796 frames, equal). Round 36 had drawn them from a blank buffer,
  which showed the differences as colours.

**Sound** (`sound/finale.ts`, `remake/finale-view.ts`).
- The driver table holds `ALFX.DRV` with the extension `ADL` at 72 a second, as `MAIN.EXE`'s does, and the file is the
  same (**code**; bytes compared). The script loads one score file and plays pieces by number from it; over the four
  champions it asks for sample files and pieces, no FM effect (**harness**: the port's requests with digital sound on).
- Fading the score (`155b9`) plays the file's program 1 with loudness 0; the driver then stays busy 2.3 s (**code**;
  the length from the driver run offline). A score is played as it stands, without the loudness adjustment (**code**,
  `155fb`).
- One sample voice: a new sample ends the one playing (`157cd`, **code**). **The program does not wait for a line**:
  the routines that tell whether a sample plays are called only from the streaming refill and the play routines (a
  census of far and near calls), and the waits are the script's own. With digital sound on, subtitles without the
  0x8000 mark are not printed and custom function 13 does not wait (**harness**, round 36).
- A tick of the program's clock is taken as 1/60 s (**hyp**: each of the recorded lines in a row is shorter than the
  script's wait after it at that rate, by little).

**Comparison** (`rules_oracle/finale.py`, `__tests__/finale.test.ts`). The program's own code from `4a9f` under Unicorn
with every library call recorded as a request. 60 made-up cases (names, tables, script, text invented): 60 equal as
request lists, 252,864 requests (a case that runs past 6,000 requests is compared that far; one seed gave no verdict, the
harness's heap ran out). On the user's files: 4 champion / difficulty / sound settings, about 290,000 requests each,
equal by digest. Controls: a wrong champion differs in 51 of 60, the subtitle switch in 52, an extra clock step in 60,
and a changed expected argument fails at that request. Not compared: what the stubbed calls do (pixels, palettes,
sound), real clock rate, the answers (widths, sizes, palette-step rate) which the harness chooses. The whole
comparison of round 37's ports with their routines is the section above.

**In the remake.** `lol:extract` copies the program's files, blend tables, window table and text colours to the
gitignored `finale.json`; `lol:sound` makes its clips into `sound/finale/`. With the clips the player runs as with
digital sound on, without them as with it off. The shell plays the requests over the whole picture; Esc leaves at any
time (the remake's own), other keys and clicks act as the program's keys. Afterwards the game does not go on: function
105 sets `finished`, the engine does nothing more, `over` holds (no autosave of it), and an end screen of ours stands
until New game or a load. A save made earlier loads and plays; one made after the end stays ended.
(`__tests__/engine-finale.test.ts` goes this way through the shell's session, view host and the title's view, with
keys; its page and network are stand-ins.) Ours: page pairs, scaling, sample volume, the score at 0.6 of its peak,
the straight line of the score's fade. Looked at from node frames and nothing was listened to. In a headless browser
the player module ran for some seconds with real audio and no errors; a game was not finished there. Not compared with
the running program.

## 5. Clocks

The sound library calls 2318:0002 at 60 Hz (2db6:0000, code); it counts 16 words at DS:384c. The program's timers are
19-byte records at DS:2298 (routine, period, due time, counter); record 0 is the moving door, period 15: a quarter of a
second per stage (code).

## 6. Squares, walls, movement

A level is 32 x 32 squares; the record in memory is 10 bytes at DS:8203: walls N E S W, object list, draw list, a
direction byte (set to 5 on load), flags. The wall numbers index the level's `.WLL` tables: picture DS:53be, decoration
DS:536e, flags DS:531e (1 blocks, 8 which side pair is the door, 0x10 open, 0x20 shut), click type 2803:0056,
automap 2803:3835. A step writes the square, runs the scripts of the square left (flags 4, later 8) and entered
(1, later 2), and clears the four walls of a square whose north wall is 0x1a. A turn runs flags 0x4000 and 0x10.
The grid loader (2d2c:057c, code) copies the four walls of each square of the `.CMZ` and marks squares whose first
wall has automap byte 0x11.

## 7. Level scripts

A function runs when the word before its start holds one of the flags asked for (0845:1343, code). Variables: 0 the
flags, 1 0xffff, 5 the square, 6 the last step's direction. Function N is square N's; 0x400 is run once when the
level's script is loaded (2d2c:158e). The interpreter is as `decode-emc.ts` describes; a jump target is taken modulo
0x8000 words and nothing checks the stack's bounds.

## 8. The user's levels

`view-census.ts` with every third square and all four directions of the 28 extracted levels: 38,304 views with 72,303 shape calls, all equal (rerun with the corrected decoration records, 2026-12-27); with the program's
party turned a quarter first, all 38,304 differ. Retail output stays in the gitignored `build/lol-remake/`.

**Level 1 as the scripts have it** (2026-12-27). The way down opens to a new party as it is: the function on that
square asks only for the facing and that no monster there is still waiting (function 123), and the port's values for
every read-only condition asked on level 1 during a bot's walk (functions 8, 28, 35, 45, 123: 148 distinct calls)
equal the program's on the same memory. The companion and the second spell are in one conversation of level 1, which
waits for a game flag that no script of level 1 sets; a later level's does. With that flag handed over as a debug aid,
the joining and the learning follow by a player's commands (run in the port, not in the program).

A function returns when it reaches operation 8 with parameter 1, so each branch of a long level function is a visit
of its own: a first conversation can end the function, and the next visit reaches the next branch.

## 9. The script functions

Calls in the user's `LEVELn.INF` / `.INI` (all 29 levels) and in the other two scripts; counts only, numbers never
called are left out. 175 of 192 are called, 12704 calls; the 20 ported ones make 4582 of them.

| No. | Address | In levels | Elsewhere | What it does | Grade |
|---|---|---|---|---|---|
| 0 | `0fbe:007f` | 907 | 0 | set a block's wall (one side or all four); a wall kind with bit 4 first removes monsters there (`0845:155d`: each to state 14, then off the map) | harness, ported |
| 94 | `0fbe:1cf7` | 737 | 7 | a character says a line (text and speech) | code |
| 87 | `0fbe:1a72` | 626 | 14 | play a sound effect | code |
| 8 | `0fbe:02e8` | 632 | 6 | test a game flag | harness, ported |
| 1 | `0fbe:00dd` | 612 | 0 | wall number on a side of a block | harness, ported |
| 7 | `0fbe:0290` | 524 | 7 | set or clear a game flag | harness, ported |
| 33 | `0fbe:0a52` | 477 | 0 | is the pointer inside a rectangle | code |
| 3 | `0fbe:0053` | 433 | 6 | dice | harness, ported |
| 48 | `0fbe:0e81` | 396 | 8 | set one of the game's variables by number (square, direction, item in hand, ...) | harness, ported |
| 56 | `0fbe:1239` | 307 | 1 | place a monster | harness, ported |
| 14 | `2d50:0043` | 0 | 285 | one kind of item (start-up script) | code (`remake/kinds.ts`) |
| 28 | `0fbe:0a4a` | 274 | 5 | the party's direction | harness, ported |
| 18 | `0fbe:04a8` | 199 | 60 | a property of an item | harness, ported |
| 17 | `0fbe:03fc` | 228 | 0 | make an item and put it into the level | harness, ported |
| 83 | `0fbe:1a1d` | 211 | 0 | the item in hand | harness, ported |
| 26 | `0fbe:08cb` | 209 | 0 | play an animation slot's frames from one to another; the program waits for it | code, stepped over (drawing only) |
| 73 | `0fbe:181b` | 204 | 3 | make an item and put it in the empty hand | harness, ported |
| 55 | `0fbe:1126` | 200 | 3 | copy a rectangle of the screen | code |
| 148 | `2d2c:00b6` | 199 | 4 | load a named file (067a:084d) | hyp |
| 25 | `2d5f:00d9` | 175 | 0 | open an animation in a slot (2d5f:1135) | code |
| 98 | `2d5f:0106` | 174 | 0 | draw the button that says how to leave | code |
| 35 | `0fbe:0b0f` | 173 | 0 | set the eight words of one of a character's entries (16 bytes each, from +0x15) | harness, ported |
| 111 | `0fbe:1fa0` | 131 | 8 | print a message | code |
| 99 | `0fbe:1df1` | 134 | 0 | sound or music call | hyp |
| 36 | `0fbe:0c11` | 133 | 0 | start the frame run of a slot's entry (§ 4.23; not a portrait) | harness, ported |
| 27 | `2d5f:00de` | 121 | 0 | free a loaded animation | code |
| 100 | `0fbe:1e0e` | 121 | 0 | sound or music call | hyp |
| 49 | `0fbe:0f94` | 111 | 0 | open or shut the door of a block | harness, ported |
| 15 | `0fbe:0341` | 108 | 2 | make an item | harness, ported |
| 69 | `0fbe:170f` | 103 | 0 | set up to three answer buttons | code |
| 6 | `0fbe:0273` | 90 | 2 | wait a number of ticks | code, stepped over |
| 78 | `0fbe:1910` | 91 | 0 | load a timed animation script (.TIM) | code |
| 80 | `0fbe:19e1` | 89 | 0 | release a timed animation script | code |
| 117 | `0fbe:22fb` | 89 | 0 | move the things and monsters on a block to a block (§ 4.17) | harness, ported |
| 4 | `0fbe:0168` | 85 | 0 | press the movement button of a number: step, turn, step to a compass direction, or (10 to 13) turn to face one | harness, ported |
| 34 | `0fbe:0aa2` | 85 | 0 | clear the text window | code |
| 2 | `0fbe:014b` | 80 | 0 | redraw the view | code, stepped over (picture or sound only) |
| 12 | `0fbe:0322` | 68 | 12 | delete the item in hand | harness, ported |
| 63 | `2d2c:00a7` | 78 | 1 | define a monster kind | harness, ported |
| 11 | `2d2c:0093` | 76 | 1 | load a kind's shapes | harness, ported |
| 79 | `0fbe:19ad` | 77 | 0 | run a timed animation script | hyp |
| 47 | `0fbe:0dd3` | 69 | 6 | read one of the game's variables by number | harness, ported |
| 106 | `0fbe:1f39` | 73 | 0 | stop speech and the speaker's window | code, ported (the sound stops) |
| 60 | `2d2c:00ca` | 71 | 0 | change level: the new level, the square and the direction | harness, ported |
| 42 | `0fbe:0d17` | 69 | 0 | stop a slot's frame run | harness, ported |
| 58 | `0fbe:11db` | 64 | 3 | the colours fade in (DS:20d5 = 0) | harness, ported (not shown) |
| 103 | `0fbe:1e6c` | 67 | 0 | the member who manages a skill, against a die, or -1 | harness, ported |
| 65 | `0fbe:155a` | 55 | 11 | - | harness, ported |
| 57 | `0fbe:11cb` | 58 | 6 | the colours fade out (DS:20d5 = 1) | harness, ported (the fade is not shown) |
| 122 | `0fbe:24e9` | 60 | 0 | a spoken line with its text | code |
| 72 | `0fbe:17d9` | 59 | 0 | set one of the three script timers | harness, ported |
| 96 | `0fbe:1a93` | 57 | 0 | an effect from a square (the party's for -1) | harness, ported |
| 114 | `0fbe:2188` | 54 | 3 | launch a thing into flight (§ 4.17) | harness, ported |
| 52 | `0fbe:1063` | 55 | 0 | change a square's wall back and forth between two | harness, ported |
| 41 | `0fbe:0c8a` | 49 | 3 | a scene picture into the hidden page | code, ported |
| 85 | `0fbe:1a27` | 49 | 0 | give a monster a thing to carry | harness, ported |
| 91 | `0fbe:1b20` | 47 | 0 | do something to a monster (state, hit points, place, facing, flags) | harness, ported |
| 147 | `2d5f:00c0` | 45 | 0 | a shop's screen ends | state harness, drawing not ported (§ 4.24) |
| 95 | `0fbe:1cea` | 40 | 2 | the screen's upkeep: among other things it steps the slots' frame runs (§ 4.23) | slots: harness, ported; the rest code |
| 139 | `2d5f:0098` | 42 | 0 | show a picture | code, stepped over (picture or sound only) |
| 70 | `0fbe:1784` | 40 | 1 | money received or paid | harness, ported |
| 89 | `0fbe:1ad1` | 41 | 0 | let go of a picture buffer | code, stepped over (picture or sound only) |
| 138 | `2d5f:0093` | 40 | 0 | show a picture | code, stepped over (picture or sound only) |
| 107 | `2d2c:00c5` | 39 | 0 | set the lamp's level (DS:81dc), answer the old one | harness, ported |
| 146 | `2d5f:00bb` | 37 | 0 | a shop's screen begins | state harness, drawing not ported (§ 4.24) |
| 19 | `0fbe:0677` | 9 | 27 | read a member's field | harness, ported |
| 29 | `0fbe:319d` | 36 | 0 | the champion's call (an effect picked by the place of a champion) | harness, ported |
| 9 | `2d2c:0089` | 35 | 0 | the wall set of the level, and its shading; level 22 changes to its second set in play | code, ported (the set by name) |
| 39 | `0fbe:0c5a` | 33 | 0 | the picture fades to black (`0845:08d9`; DS:20d5 = 2) | harness, ported (the fade is not shown) |
| 30 | `2d2c:00de` | 31 | 0 | set a word (DS:0cf4) | harness, ported |
| 10 | `2d2c:008e` | 29 | 0 | load the grid file | code; done at export |
| 86 | `2d2c:00ac` | 29 | 0 | load a file by name (2d2c:0000) | code; done at export |
| 88 | `0fbe:177a` | 29 | 0 | wait for an answer | code, ported |
| 174 | `2d7d:0025` | 28 | 0 | an effect, with a shake of the view | harness, ported (no shake) |
| 102 | `0fbe:1e28` | 27 | 0 | how many things lie on a square | harness, ported |
| 45 | `0fbe:0db9` | 26 | 0 | read one of the level's 16 global words | harness, ported |
| 127 | `0fbe:25d1` | 25 | 1 | take a monster off the level | harness, ported |
| 140 | `2d5f:009d` | 26 | 0 | a scene takes the panels (DS:7fd6 bit 2, far 45 / 46) | harness, ported (the state words; the panels are not redrawn) |
| 132 | `0fbe:2798` | 25 | 0 | a wall takes the next of a list of numbers | harness, ported |
| 92 | `0fbe:1c17` | 18 | 5 | - | harness, ported |
| 150 | `0fbe:2a1f` | 21 | 1 | - | harness, ported |
| 24 | `2d2c:00a2` | 21 | 0 | load the door pictures and set what each door stage lets through | harness, ported |
| 133 | `0fbe:27f6` | 21 | 0 | does anybody have a thing of a kind (pack, hand, worn) | harness, ported |
| 136 | `0fbe:2922` | 21 | 0 | the next thing on a square that lies at a place (cursor DS:2794; follows the block table by the thing's number) | harness, ported |
| 141 | `2d5f:00a2` | 21 | 0 | and gives them back | harness, ported (the state words) |
| 46 | `0fbe:0d8c` | 20 | 0 | set one of the level's 16 global words | harness, ported |
| 187 | `0fbe:33b5` | 9 | 11 | speak a recorded line, stop it, or ask whether one plays | code; no line is played, the two questions answered |
| 110 | `0fbe:1f4e` | 19 | 0 | is the member of that number in the party | harness, ported |
| 135 | `0fbe:28cc` | 19 | 0 | arm a timed script's buttons | code, ported |
| 155 | `2d5f:00ca` | 18 | 0 | clear it | code, ported |
| 20 | `0fbe:079e` | 1 | 16 | set a member's field | harness, ported |
| 21 | `2d2c:0098` | 17 | 0 | load a set of wall decorations (pictures and records) | harness, ported |
| 22 | `2d2c:009d` | 17 | 0 | load a file of the wall set (2d2c:035c) | code; done at export |
| 68 | `0fbe:162c` | 17 | 0 | send a waiting monster to a place | harness, ported |
| 82 | `2d5f:0115` | 17 | 0 | close it | code, ported |
| 51 | `0fbe:313b` | 15 | 0 | set or clear a square's automap mark | harness, ported |
| 81 | `2d5f:0110` | 15 | 0 | open a conversation | code, ported |
| 154 | `2d5f:00c5` | 15 | 0 | set the far byte 0x44 | code, ported |
| 40 | `0fbe:0c6a` | 14 | 0 | the play screen comes back after a fade | code, ported |
| 53 | `2d2c:00d4` | 14 | 0 | load a decoration record | harness, ported |
| 54 | `2d2c:00cf` | 14 | 0 | set the decoration number of the door walls | harness, ported |
| 71 | `0fbe:17b8` | 14 | 0 | is the number at most the word at DS:81e0 | harness, ported |
| 130 | `0fbe:269d` | 0 | 14 | somebody's words | code, ported (words only) |
| 116 | `0fbe:22dc` | 13 | 0 | is the pack's row full | harness, ported |
| 156 | `2d5f:00cf` | 13 | 0 | read it | code, ported |
| 185 | `0fbe:33a8` | 13 | 0 | black out the view | code, stepped over (picture or sound only) |
| 37 | `0fbe:0c40` | 10 | 2 | screen pages swapped | code, stepped over (picture or sound only) |
| 38 | `0fbe:0c4d` | 10 | 2 | screen pages swapped back | code, stepped over (picture or sound only) |
| 76 | `0fbe:1870` | 12 | 0 | make a thing and put it in the pack; dropped again when the pack is full | harness (stand-ins under it), ported |
| 172 | `0fbe:2f13` | 12 | 0 | take a kind out of the row | harness, ported |
| 176 | `0fbe:2f7d` | 1 | 10 | - | code, ported |
| 189 | `0fbe:3457` | 11 | 0 | a price | harness, ported |
| 16 | `0fbe:037f` | 10 | 0 | put an existing item on a square | harness, ported |
| 59 | `0fbe:122c` | 6 | 4 | the play screen comes back after a full picture | code, ported |
| 134 | `0fbe:28b5` | 10 | 0 | set DS:4be0 (the timed script a click runs) | harness, ported |
| 152 | `0fbe:2aff` | 10 | 0 | a burst of particles (draws from the die) | code, stepped over (picture or sound only) |
| 163 | `0fbe:2e01` | 9 | 0 | which entry of a slot ran out last (taken once): a script may wait for it in a loop | harness, ported |
| 178 | `2d5f:00ed` | 9 | 0 | set a picture's speed | stand-in (code) |
| 109 | `0fbe:20c5` | 0 | 8 | - | harness, ported |
| 123 | `0fbe:254c` | 8 | 0 | is the first monster with a tag no longer waiting | harness, ported |
| 188 | `0fbe:342b` | 8 | 0 | speak a sum | code, stepped over (picture or sound only) |
| 75 | `2d74:002a` | 7 | 0 | somebody joins the party, or leaves it: the number, or its negative; leaving clears the first such member's present bit and, if it was the current one, makes the first current | harness, ported (the adding is compared in `party.py`) |
| 112 | `0fbe:20df` | 4 | 3 | an item is used up: taken off its square if it lies on one, then freed | harness, ported |
| 113 | `0fbe:2126` | 0 | 6 | - | harness, ported |
| 179 | `2d5f:00e3` | 6 | 0 | lock the controls | code, ported |
| 181 | `0fbe:30f8` | 5 | 1 | shake the view | code, stepped over (picture or sound only) |
| 97 | `0fbe:1d58` | 3 | 2 | heal by a thing: a member or all | harness, ported |
| 124 | `0fbe:25aa` | 5 | 0 | set the word at DS:20d7 | harness, ported |
| 142 | `2d5f:00a7` | 5 | 0 | draw a scene's button | code, stepped over (picture or sound only) |
| 173 | `0fbe:2f3f` | 0 | 5 | cast a spell for a thing or a member | harness, ported |
| 190 | `0fbe:34b8` | 5 | 0 | the language of the texts (DS:20db, signed) | harness, ported |
| 64 | `0fbe:151c` | 0 | 4 | - | harness, ported |
| 90 | `0fbe:0110` | 4 | 0 | the table byte (DS:531e) for the wall on a side of a block | harness, ported |
| 104 | `0fbe:1f05` | 4 | 0 | how many monsters are left | harness, ported |
| 131 | `0fbe:2725` | 4 | 0 | how many monsters carry one of a list of tags | harness, ported |
| 143 | `2d5f:00ac` | 4 | 0 | take it away | code, stepped over (picture or sound only) |
| 151 | `0fbe:2a97` | 4 | 0 | the monster of a number on a square, or the first | harness, ported |
| 153 | `0fbe:2ba4` | 4 | 0 | a point of a square as seen from a side | harness, ported |
| 157 | `0fbe:2c12` | 4 | 0 | the members present, one a call (DS:2796) | harness, ported |
| 158 | `0fbe:2c5c` | 3 | 1 | - | harness, ported |
| 167 | `0fbe:2eca` | 3 | 1 | the block beside a block | harness, ported |
| 180 | `2d5f:00e8` | 4 | 0 | free them | code, ported |
| 31 | `2d5f:0124` | 3 | 0 | set up a clickable picture area | code, stepped over (picture or sound only) |
| 32 | `2d5f:0129` | 3 | 0 | take it down | code, stepped over (picture or sound only) |
| 115 | `0fbe:2290` | 2 | 1 | - | harness, ported |
| 129 | `0fbe:2647` | 0 | 3 | has a key or click cut the wait short | stand-in: at once |
| 165 | `0fbe:2e3f` | 3 | 0 | who has a thing of a kind (with a member named the program looks at nobody) | harness, ported |
| 182 | `2d0a:002f` | 3 | 0 | a full picture that waits | code, stepped over (picture or sound only) |
| 184 | `0fbe:336f` | 2 | 1 | - | code, ported |
| 50 | `0fbe:0fe7` | 2 | 0 | has a member, in places 0 to 3, a thing whose use is 0 or 2 | harness, ported |
| 93 | `0fbe:333f` | 2 | 0 | free the monsters' shapes | code; nothing to do |
| 108 | `0fbe:2087` | 0 | 2 | - | harness, ported |
| 120 | `2d86:0034` | 1 | 1 | the party learns a spell | harness, ported (the routine; the argument passing is read) |
| 164 | `2d46:004d` | 2 | 0 | a picture laid over the view | code, stepped over (picture or sound only); not shown |
| 171 | `0fbe:05fa` | 0 | 2 | change a thing's kind or value | harness, ported |
| 186 | `2d5f:0138` | 2 | 0 | the pointer's shape and its bit | harness, ported (the bit) |
| 13 | `2d50:003e` | 0 | 1 | how many kinds of item there are (start-up script) | code (`remake/kinds.ts`) |
| 62 | `0fbe:1515` | 0 | 1 | - | harness, ported |
| 74 | `0fbe:308b` | 0 | 1 | the sound of a swing with a kind of thing | harness, ported |
| 84 | `0fbe:3244` | 0 | 1 | can the member pay for a spell | harness, ported |
| 101 | `0fbe:334b` | 1 | 0 | every monster on a square is taken away (`0845:155d`) | harness, ported |
| 105 | `0fbe:3282` | 1 | 0 | the end: the program starts `FINALE.EXE` | code, ported as a line; the closing program is not ported |
| 121 | `0fbe:24b4` | 1 | 0 | a line with numbers in the text window | code, ported |
| 125 | `2d77:0020` | 1 | 0 | answers 1 | code |
| 126 | `0fbe:25c4` | 1 | 0 | redraw | code, stepped over (picture or sound only) |
| 137 | `0fbe:29f0` | 1 | 0 | a thing leaves its square's list (`07bc:0367`) | harness, ported |
| 159 | `0fbe:2cbe` | 1 | 0 | redraw a member's panel, or all | code, stepped over (picture or sound only) |
| 160 | `0fbe:2cf4` | 1 | 0 | one thing of a kind is taken from the row or a member | harness, ported |
| 166 | `0fbe:2e7d` | 1 | 0 | fade in from another palette | harness, ported (the word) |
| 168 | `0fbe:2ec1` | 1 | 0 | the current member | harness, ported |
| 169 | `0fbe:2ef6` | 0 | 1 | a thing is put in the hand | code, ported |
| 170 | `2cef:0039` | 0 | 1 | - | harness, ported (no picture) |
| 175 | `2d5f:00d4` | 1 | 0 | experience up to the next level of a skill; answers the levels gained | harness, ported |
| 177 | `0fbe:3081` | 1 | 0 | an animation with effects | code, stepped over (picture or sound only) |
| 183 | `0fbe:3218` | 1 | 0 | the square beside a square | harness, ported |

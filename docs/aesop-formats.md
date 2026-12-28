# File formats of Eye of the Beholder III and Dungeon Hack (DOS)

What `scripts/aesoplib/` reads. All numbers are little-endian. "Address" is where the program does it: INTERP.EXE at the
addresses its own image declares, CHGEN.EXE with load segment 0x1000, Dungeon Hack's AESOP.EXE and CINE.EXE as offsets
into the load image. "Compared" means the program's own routine was run under Unicorn on the same bytes.

Module | Reads
---|---
`res.py` | `EYE.RES`, `HACK.RES`, `OPEN.RES`: section 1
`bitmap.py` | pictures: sections 2 and 3
`cps.py` | `CHARGEN/*.CPS`: section 4
`font.py` | `CHARGEN/*.FNT` and font resources: section 5
`gffi.py` | `*.GFF`: section 6
`palette.py` | section 7
`itemdat.py` | `CHARGEN/ITEM.DAT`, `ITEMTYPE.DAT`: section 8

## 1. Resource files

INTERP.EXE reads the 0x24-byte header at 0x1093e and finds an entry at 0x10800.

Header | Content
---|---
0x00 | `AESOP/16 V1.00` and a zero; the 16th byte is left over from memory in Dungeon Hack's files
0x10 | size of the file
0x14 | bytes no longer used (name from the values: 0 in `EYE.RES`; a guess)
0x18 | position of the first directory block
0x1c, 0x20 | created, changed: DOS date and time (guess from the values)

A **directory block** is 0x284 bytes: position of the next block (0 = last), 128 attribute bytes, 128 entry positions.
Slot n is entry n mod 128 of block n / 128. In all three files the attribute byte is 1 exactly where the position is 0.

An **entry** is a 12-byte header and the data: storage time, attributes, size. Bit 28 of the attributes makes the
program answer "empty" (0x10882); no entry has it. The values seen are 0, 16, 32 and 33; what they mean was not
traced here.

**Dictionaries** (slots 0 to 4 and those of the classes): a 16-bit bucket count, that many 32-bit chain positions (0 =
empty), then the chains: key, value, key, value..., each a 16-bit length (with the closing zero) and the text; a length
of 0 ends a chain. The bucket is the sum of the key's bytes modulo the count, and the first match counts (0x1c120). Slot
0 maps names to slot numbers written as text.

Compared: the seek on all 5,606 slots (size and position), every key of all 1,469 dictionaries (17,834), and the
program's walk over each dictionary (0x1c1ec, 0x1c21c).

## 2. Shape tables ("1.10")

Pictures of `EYE.RES`: `1.10`, a 32-bit count, then per shape 8 bytes, of which the first four are its position (the
second four are not used by the reader). A shape has a 24-byte header: height - 1 and width - 1 (16 bits each), then
five 32-bit numbers, which in all of the user's shapes are 0, 0, 0, width - 1, height - 1. Then the rows, codes by byte:

Code | Meaning
---|---
0 | end of the row
1, n | leave n pixels unpainted
2n, c | n pixels of colour c
2n+1, ... | n pixels as they follow

Compared: `draw_bitmap` (0x16820) on all 3,528 shapes of the 312 tables, on two backgrounds, so that the mask is
compared too. Shapes larger than the 320x200 screen would only be compared as far as it shows them.

## 3. The older row format

Pictures of Dungeon Hack, the films and `CHARPICS.BMP`. A **picture list** is a 32-bit size of the list, a 16-bit count
and one 32-bit position a picture (from the list's start). A picture is width, height (16 bits each) and rows:

- a row starts with its number (one byte); 255 ends the picture. Rows without anything painted are left out.
- then parts of the row: 16-bit x, with bit 15 on the last part; the number of pixels; the number of bytes that follow.
- the bytes: a code c, then c / 2 + 1 pixels as they follow (c even) or one pixel c / 2 + 1 times (c odd).

Program: Dungeon Hack's drawer 0x19250 (list look-up 0x19342, rows 0x193e9, codes 0x194b4); CHGEN.EXE has a sister of
it at 0x1992b for a plain 320x200 screen. A colour of 0 can be painted on purpose; the readers return no mask for this
format, so that 0 and "nothing" look alike.

Compared, on two backgrounds: all 7,460 pictures of `HACK.RES` and `OPEN.RES` with Dungeon Hack's drawer and with
CHGEN's, all 696 pictures of the films with CHGEN's (CINE.EXE's own drawer was not run), and made-up pictures with both.

**Which resources are pictures.** 632 resources of `HACK.RES` and 15 of `OPEN.RES` read as picture lists. In each one
the pictures fill the resource to the last byte with no gap, so none is an accident. One of them holds nothing but
colour 0.

**Films.** A `BMA` asset is **several picture lists one behind the other**, each below 64 KB (CINE.EXE loads one at a
time, 0x4b08, and complains about one that is larger). `decode_all_subbitmaps(blob, off)` reads the list at `off`;
`picture_lists(blob)` gives where they start. The 14 films hold 658 pictures in 57 lists; a reader that stops after the
first list sees 228. The film's `ACF` script names each list's count and size, which agree for all 14.

**Faces.** `CHARPICS.BMP` is one list (its size word is one less than the file) of 90 pictures 31x32. CHGEN.EXE (0x60000)
shows 32x32: it adds a line down the right side in the colour of the first row's last pixel. `decode_charpics` returns
that; compared with the screen after the program's own routine for all 90.

## 4. CPS pictures

16-bit size of what follows, 16-bit method, 32-bit unpacked size, 16-bit palette size, palette, packed pixels (320x200,
one byte each). CHGEN.EXE: loader 0x202d3, methods 0x20415. Method 0 is plain, 3 runs (0x2341a), 4 LCW (0x2331a); the
three files use 4 and have no palette (theirs is `PALETTE.COL`). The files carry the size - 2 in the first word.

LCW codes: `0cccpppp pppppppp` copies c + 3 bytes from p back; `10cccccc` c bytes as they follow, 0x80 ends;
`11cccccc` + 16-bit position copies c + 3 bytes from there; 0xfe + 16-bit count + byte fills; 0xff + 16-bit count +
16-bit position copies. Method 3: a count 1 to 127 of bytes as they follow; 128 to 255 is 256 - n times one byte; 0 is
followed by a 16-bit count, high byte first, of one byte.

Compared: the three files, 200 made-up LCW streams and 200 made-up run streams.

## 5. Fonts

**`.FNT`**: 16-bit size of what follows; 128 16-bit positions (from the file's start); at 0x102 the height, at 0x103 the
width (0x20aeb: the program divides the screen's width by the second); then one byte a row, bit 7 at the left. `FONT6`
is 6x6 and `FONT8` 8x8. The program's glyph drawing was not run.

**Font resource** (Dungeon Hack): count, height, a word the text routines pass through the colour table and use to clear
the window (0x18956), and the number of changed colours (kept at run time, 0x18185); at 8 a table of 256 colours, no
change in the files, which `text colour` edits (0x18153) and where 255 means leave out (0x183ce); at 264 one 16-bit
position a glyph; a glyph is a 16-bit width and height x width bytes. Glyphs of width 0 exist and draw nothing.

Compared: width (0x181aa) and drawing (0x181d7) of all 499 glyphs of the four fonts but codes 10 and 13, which the
program takes as new line and home.

## 6. GFF films

Header 0x1c bytes: `GFFI`, version 3.0 (0x30000; CINE.EXE refuses later ones, 0xf42b), 0x1c, position and length of the
directory, 0, 1. The directory: 32-bit 8 (where the tag list starts), 32-bit own size, 16-bit number of tags; per tag 4
letters, 32-bit count, and per asset number, position and size (32 bits each). The length in the header is 2 more than
the directory's own size. If bit 31 of a count is set the tag has a list of number ranges and an index asset instead
(0xf922); no file has it and the reader refuses it.

Compared: tag search 0xfd8f and asset search 0xfeec on all 211 assets.

`PAL` is a raw palette, `BMP` one picture list, `BMA` see section 3. `ACF`, `ADV`, `MERR` and the `?SEQ` tags are not
decoded.

## 7. Palettes

Raw: 256 colours of three 6-bit values. `scale6to8` multiplies by 4, so white is 252: other files depend on that.

Palette resource: 16-bit count, 16-bit position of the colours, eleven 16-bit positions of fade tables; each table has
one byte a colour, the number of the colour that stands for it at that level.

Compared: `set_palette` (0x16980) of INTERP.EXE on all 105 palette resources of the three files: colours and tables.
Dungeon Hack's own routine was not looked for.

## 8. Items of the character maker

`ITEM.DAT`: 16-bit count, items of 14 bytes, 16-bit count, names of 35 bytes. The reader's `index` counts from 1, **the
program's item number is one less**: record 0 is "no item" (0x635d3 stores record n as item n).

Byte | Field | Known from
---|---|---
0, 1 | `unid`, `id` | names of the unidentified and identified item: a guess, CHGEN.EXE does not use them
2 | `bits` | 0x40 identified, 0x80 set on some gear given (0x6292a, 0x62974)
3 | `pic` | guess
4 | `type` | number in `ITEMTYPE.DAT` (0x6294e)
5 | `subpos` | guess
6 | `pos` | -1 marks a free record (0x6360d); the rest a guess
8, 10 | `next`, `prev` | the word at 10 leads on through a quiver's ring (INTERP.EXE 0x13f30); 8 a guess
12 | `level` | guess
13 | `value` | plus of armour and rings, signed (0x63357, 0x633c1)

`ITEMTYPE.DAT`: 16-bit count, types of 16 bytes.

Byte | Field | Known from
---|---|---
0, 2 | `invFlags`, `handFlags` | guess
4 | `armorClass` | signed; added to a member's armour class (0x63343)
5 | `allowedClasses` | bit per class group (0x62fc0)
6 | `requiredHands` | 2 = both hands (0x63076)
7 to 12 | the two damage dice | guess: CHGEN.EXE does not use them
13 | `unk1` | not known
14 | `extraProperties` | the low 7 bits are the kind; 0 = worn armour (0x63091, 0x63318)

Compared: both loaders run whole on the user's files, record by record; that shows where the bytes go, not what they mean.

## How this was made

A clean room rewrite. Looked at: INTERP.EXE, CINE.EXE, CHGEN.EXE and Dungeon Hack's AESOP.EXE; the user's data files; our
own harness code and ports written from those programs (`tools/eotb3/remake/{gfx,chargen,transfer}.ts`,
`tools/eotb3/vm_oracle/`, `tools/eotb3/chargen_oracle/`, `tools/eotb/lcw.ts`, `tools/eotb/decode-cps.ts`,
`tools/eotb/rules_oracle/exe.py`); fingerprints (hashes, sizes) of the old readers' output. The first lines of
`tools/eotb3/remake/res.ts` were seen by accident before the disassembly was read: the start of its directory walk and
its dictionary parser. The field names were given. Not looked at: the old readers, their documents and web pages, and
any other project's code for these files.

Each comparison had a control that had to fail and did: a changed pixel, a changed input byte, exchanged fade tables, a
position off by the entry header, a name or tag that is not there. Of the control for the faces (last column 0) 34 of 90
agree, because their corner pixel is colour 0.

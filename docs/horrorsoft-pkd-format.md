# Packed files and pictures of Elvira, Elvira II and Waxworks (Amiga)

Reader: `tools/shared/horrorsoft-vga.ts`. Test: `tools/shared/__tests__/horrorsoft-vga.test.ts`.

Addresses are `hunk:offset` (offset in hex) in each game's main program `runit`, in the order
Elvira / Elvira II / Waxworks where three are given. Nearly all of this code is in one hunk:
59 in Elvira, 53 in Elvira II, 52 in Waxworks. All numbers in the files are big-endian.

Grades: **confirmed** = our output equals the game's own routine run under Unicorn;
**code** = read from the instructions; **measured** = true of every file, not read from code;
**hypothesis** = a guess.

## 1. Files

| Name | Contents | Grade, evidence |
|---|---|---|
| `ZZ1.pkd` / `ZZZ1.pkd` | zone file 1 ("vga1"): palettes and scripts, packed | code, loader 59:288c |
| `ZZ2.pkd` / `ZZZ2.pkd` | zone file 2 ("vga2"): picture table and pixels, packed | code, same place |
| `ZZ3.out` / `ZZZ3.OUT` | zone file 3, loaded as it is, not unpacked | code, 59:29c2 |
| `*tune`, Waxworks' `icon.pkd` and `gameamiga` | packed in the same way | confirmed (unpacking) |
| `gameamiga` of Elvira and Elvira II | not packed in this way | measured: length not a multiple of 4 |

- Elvira and Elvira II write the zone with two digits, Waxworks with three (code: Elvira divides
  by ten once at 59:28c2; the name templates differ in length; measured on all names).
- A picture script or sprite number divided by 100 gives its zone (code, 59:393e).
- 15 Waxworks zones have a file 1 but no file 2 (measured).

## 2. Packing

Routine: 59:2b46 / 53:2940 / 52:2e00. The three are the same code apart from addresses and, in
the later two, a busy flag and (Waxworks) a timer around the call. Everything in this section is
**confirmed**.

The file is a row of 32-bit words, **read from the end to the start**, and the output is also
**written from its last byte to its first** (59:2ba0 to 2bbe).

1. The last word is the unpacked size.
2. The words before it are the bit stream, starting with the one next to the size. Bits leave a
   word at the low end.
3. The first word read holds an end mark: its highest set bit is not data. The program shifts
   and looks for zero; the bit that left when the word became zero was the mark, and the next
   word is fetched (59:2bc0, 2c34). Later words carry 32 data bits; the mark is pushed in from
   above as the 33rd (59:2c46).
4. Numbers and literal bytes come highest bit first (59:2c4e).

Commands (59:2bc0 to 2c2c), in reading order:

| Bits | Then | Meaning |
|---|---|---|
| `00` | 3 bits n | n + 1 literal bytes, 8 bits each |
| `01` | 8 bits d | copy 2 bytes |
| `100` | 9 bits d | copy 3 bytes |
| `101` | 10 bits d | copy 4 bytes |
| `110` | 8 bits n, 12 bits d | copy n + 1 bytes |
| `111` | 8 bits n | n + 9 literal bytes |

A copy takes each byte from `d` places **above** the place being written, one at a time, so a
short distance repeats what was just written (59:2c22). The loop ends when the output is full.

The program has no check of any kind: no checksum, no test for a bad distance. Measured on all
657 packed files: no distance is 0 or points past the end of the output, no command writes
before the start, and the last bit read is the last of the file's first word. The reader throws
when any of this does not hold; that is stricter than the program.

The game unpacks in place: the packed file is read to the front of the output buffer, and up to
6,000 bytes of it are held back in a side buffer in two halves (59:2c76 to 2d40). This does not
change the result; the comparison was made in place too.

## 3. File 1: header and palettes

| Offset | Size | Meaning | Grade |
|---|---|---|---|
| 0 | 2 | always 2 | measured, meaning unknown |
| 2 | 2 | number of palettes | measured: equals (long at 8 - long at 4) / 32 in all 321 files |
| 4 | 4 | start of the palettes, always 12 | code, 59:453c / 53:4352 / 52:47b6 |
| 8 | 4 | start of the script header, right after the palettes | code, 59:398c |

A palette is 16 words. The program **shifts the word left by one** and gives the result to the
Amiga's colour routine, where it is 0RGB with 4 bits a level (59:4550 / 53:435c / 52:47c0;
confirmed for the 563 palettes of zones with both files). A stored level is thus 0 to 7, doubled to 0 to 14. In four
palettes some words have a level above 7; the shift then carries into the next level, and the
reader keeps that because the game does it. We spread a 4-bit level to 8 bits by times 17 (our
choice; the usual one for the Amiga).

- Elvira replaces the last three colours by fixed ones unless the script adds 1000 to the palette
  number (59:450e, 455a). The reader returns the file's colours.
- The screen has 32 colours. Elvira and Elvira II choose the lower or upper 16 by bit 7 of the
  palette number (59:4524, 53:433a); Waxworks has a second command for the upper 16 (52:5f8a).
  The upper half need not be the next palette in the file; `loadPalette(vga1, bank, 32)` simply
  reads on into it, and stops where the palettes end.

## 4. File 2: picture table

8 bytes for each picture number, from the start of the file (59:4576 / 53:436e / 52:47d2):

| Offset | Size | Meaning | Grade |
|---|---|---|---|
| 0 | 4 | start of the picture's data in the file | confirmed |
| 4 | 2 | low byte: height. Top bit: compressed | confirmed |
| 6 | 2 | width in pixels; the program divides by 16 | confirmed |

- The bits between the top bit and the height are never used by the drawing routine (code) and
  are 0 in every real table (measured).
- The table has no length. It ends where the first picture's data starts (measured: gives a full
  set of sound entries for every file with a table).
- Entry 0 is empty, except in Elvira's zone 52, where it is a real picture of 32 x 12 whose data
  ends exactly where picture 1 begins. Elvira's program draws it when asked (confirmed); whether
  a script ever asks was not looked into. Waxworks refuses number 0 (52:47d2).
- Six type-2 files have no table: Elvira II zone 99 and Waxworks zones 130, 131, 132, 134 and
  143 (section 6). `readAnimTable` returns an empty list for them.

## 5. Picture data

Four bitplanes, plane 0 being the lowest bit of the colour index. The unit is a word: 16 pixels
of one plane, leftmost pixel in the highest bit. **Confirmed** for every picture of the three
games.

**Plain**: row by row; in a row, for every 16 pixels, the words of planes 0, 1, 2, 3
(59:472a).

**Compressed** (59:494c; plane starts 59:4dd6 / 53:4bd8 / 52:50c2): four longs, the start of
each plane's stream counted from the start of the picture. A stream fills **columns 16 pixels
wide from top to bottom, then the next column to the right**. It is a list of control bytes:

- 0 to 127: write the next word (control + 1) times;
- 128 to 255: write the next (256 - control) words as they are.

Runs go on from one column into the next. The stream has no end mark; the program stops when the
picture is full.

Colour 0 is see-through when the sprite's flag bit 1 is clear, and drawn when it is set (code,
59:474a, 48ec). Flag bit 0 mirrors the picture (code, 59:4d62). Neither is part of the file.

No path in the three programs draws a table picture with any other number of bitplanes, so
`decodeImage` refuses other depths.

## 6. Full screens without a table

Six type-2 files start with the same long, far larger than the file. The programs have a routine
of their own for them (53:5cea / 52:60d0, code): 32 colours of 3 bytes at offset 32, and at
offset 800 a picture of 320 x 200, one byte a pixel, 32 colours. Waxworks' zone 131 has more
data behind it, which another routine (52:62de, code) puts on the screen in parts. The reader
does not decode these files.

## 7. How this was made

Looked at: the three `runit` programs (disassembled with capstone), the games' data files, the
style of `tools/mm3/rules_oracle/emu.py`, and a file with fingerprints (sizes and hashes) of what
an earlier module of this project produced.

Not looked at: that earlier module, its tests and its documents, any ScummVM or scummvm-tools
source, any web page about the format, the games' solutions and clue books. The unpacker was
written from the instructions and was right on all files at its first run, before the
fingerprints were used for anything but checking it.

Checks against the games' own routines, run one at a time under Unicorn's 68000:

| Game | Files unpacked, equal | Pictures drawn, equal | Palettes, equal |
|---|---|---|---|
| Elvira | 137 of 137 | 1,655 of 1,655 | 158 of 158 |
| Elvira II | 210 of 210 | 3,272 of 3,272 | 240 of 240 |
| Waxworks | 310 of 310 | 4,377 of 4,377 | 165 of 165 |

Pictures were drawn by the whole drawing routine, opaque and unmirrored, into a 320 x 200 screen
in the program's own layout; no picture is larger than that. Controls, which had to fail and did:
one bit changed in the packed file (166 files, all different), some bits changed in the picture
data in the program's memory only (968 pictures, all different).

Not checked: the running games, the see-through and mirrored paths, and section 6.

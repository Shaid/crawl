# Might & Magic II — Super Nintendo / Super Famicom (EUR + JP)

Sources (retail, gitignored): `data/mm2/snes/Might and Magic II (Europe).sfc` (1,048,576 B) and
`data/mm2/snes-jp/Might and Magic - Book II (Japan).sfc` (1,048,576 B). Extractors: `tools/mm2/snes/`
(`extract.ts` EUR -> `build/mm2-snes/`, `extract-jp.ts` JP -> `build/mm2-snes-jp/`; both gitignored).
Tests: `tools/mm2/snes/__tests__/` (skip without the ROMs). Confidence labels: **confirmed** (checked against an
independent oracle, numbers given), **rendered** (output plausible, checked by eye), **hypothesis**.
All offsets are **file offsets** unless written `bank:addr` (CPU, LoROM; `file = (bank & 0x7F) * 0x8000 + (addr & 0x7FFF)`).

**The two ROMs are different engines.** EUR is the same code base as MM3 SNES (identical start-up, reset `$00:E002`);
JP is a separate Japanese engine (reset `$00:8000`, different sound driver, re-drawn art). They share only game data
(Amiga-derived maps).

## 1. Header and memory map (confirmed)

| | EUR | JP |
|---|---|---|
| Title (header 0x7FC0) | `MIGHT AND MAGIC II` | `MIGHT AND MAGIC book2` |
| Map mode / type | 0x20 = LoROM, slow; ROM+RAM+battery | same |
| ROM size code / real | 10 = 1 MB / 1 MB | 10 = 1 MB / 1 MB |
| SRAM code | 3 (8 KB) | 3 |
| Region | 2 (Europe) | 0 (Japan) |
| Checksum / complement | 0x4F3A / 0xB0C5, XOR = 0xFFFF, byte sum = checksum | 0x95B1 / 0x6A4E, same |
| Native NMI / IRQ / emu RESET | `$8BE4` / `$E5F6` / `$E002` | `$8262` / `$81B3` / `$8000` |

No copier header (size is a multiple of 0x8000). Save RAM is banks `$70-$7D` (the harness models it).

## 2. Verification method: the game on a 65816 harness (confirmed)

`tools/mm2/snes/harness.ts` runs the game's own reset code on the repo's 65816 interpreter
(`tools/wizardry6/snes/oracle/cpu65816.ts`; original code, no emulator). Modelled hardware: `$4212` and `$4210`
toggling (V-blank / NMI polling), NMI delivered every 20,000 instructions to the NMI vector, joypad `$4218`, DMA to
VRAM/CGRAM/WRAM, the multiply/divide unit, save RAM. The SPC700 sound driver is skipped: EUR's seven entry points
`$05:F9C0 / F9C6 / F9C9 / F9CF / F9D2 / F9D5 / F9DB` (found by a census of `JSL` targets into bank 5) become `RTL`.
After 8 M instructions (~1 s) the game has loaded its starting party and town and idles in the main loop;
`screen.png` (BG1 over BG2, 4bpp, mode 2) is the game's own first-person screen with the party table, the
"Day / Year / Facing" panel and the logo. **confirmed** (the test checks the VRAM tilemap and CGRAM are populated).

## 3. EUR: embedded tables are the Amiga files

| Table | Location | Check against `data/mm2/amiga/data/` |
|---|---|---|
| `monsters.dat` (256 x 26 B, name chars +0x80) | 0x3D557 | **244 of 256 records byte-equal**; the other 2 records differ only in the 14-byte name (confirmed; test) |
| `map.dat` (60 screens x 512 B) | bytes 0-255 at 0x381E0 + 256 s, bytes 256-511 at 0x40000 + 320 s | **50 of 60 screens byte-equal**, the other 10 differ in 1-33 bytes (SNES map edits). Null control: a one-screen shift matches < 5 |
| `attrib.dat` (60 x 64 B) | the 64 bytes after each screen's second half (0x40000 + 320 s + 256) | byte 0 (screen number) and bytes 4-25 equal for > 50 screens; bytes 1-3 differ (hypothesis: they select the SNES's own tile sets, see §4.4) |
| item names, spell names | NUL-terminated ASCII lists from 0x5228F ("Small Club" ... ) and 0x50BA8 | read; stats are **not** stored as Amiga `items.dat` records (no 7-byte tail match): open |
| text banks | NUL-terminated plain ASCII, banks `$0A-$0F` (file 0x50000-0x6FFFF) | read (`tables.ts` `readStrings`); some puzzle texts are deliberately scrambled in the original |
| `event.dat`, `str.dat`, `roster.dat`, `spells.dat` | roster fragments at 0x3C599, event fragments at 0x48788 / 0x4D2E8 | partial equal runs only: layout open |

## 4. EUR graphics

### 4.1 Monster pictures (confirmed pointer/palette, rendered pixels)

- Pointer table: 77 three-byte pointers at **file 0xA0060** (`$14:8060`), loader `LOADPIC` `$00:D803` (A = 1-based
  picture id; code: `d803 DEC; STA $F6; ... LDA $148060,X`). The table ends where a pointer's record no longer
  starts with its own bank byte. The loader leaves the record pointer in `$A8-$AA` and stages the palette in the WRAM
  CGRAM shadow (`$7E:2140` = CGRAM 0xA0). **Oracle:** running the real routine for ids 1, 5, 45, 60, 77 gives the
  same record pointer as my table decode and copies exactly the 32 palette bytes my parser reads (`+4`); a different
  picture's palette differs (null control). *confirmed*
- Record (bank-relative pointers): `+0` own bank; `+1..+3` header (e.g. `32 2C 00`; meaning open); `+4` palette
  pointer (16 BGR555 words, colour 0 transparent); `+6` list A, `+8` list B, `+10` list C, `+12` list D.
  A: one tile-stream pointer per frame; B: one layout pointer per frame; C: one `(x, y)` byte pair per frame (tile
  units); D: frame sequence, byte values 2*frame index, ended by a byte >= 0x80. Lists A/B/C have equal length.
- Tile stream: 4bpp SNES tiles (32 B). Layout: `w h` then `w*h` 1-based tile numbers (0 = empty), **row-major**.
  Frame 0 is the whole picture; frames 1.. are small patches (mouth, eyes, claws) placed at `(C[k] - C[0])` over frame
  0, pen 0 transparent. Spider (id 1): base 10x6 tiles with a hole, three 4x3 mouth patches. *rendered* (checked by eye
  on all 77: `monsters-sheet.png`); the multi-patch faces (some pictures animate eyes and mouth as separate frames)
  are not combined, so a few sheet entries keep a black face box (TODO `mm2-snes-anim-compose`).
- **Cross-reference with the Amiga:** picture id = `monsters.dat` byte 0x15 & 0x7F, identical to the Amiga
  `NN.anm` numbering (e.g. 1 spider = Creepy Crawler, 4 rat = Sewer Rat, 7 miser, 45 skeleton). The SNES list has 77
  pictures; ids 61-77 are not referenced by `monsters.dat` (town buildings, tavern, sign, chests, castle, space
  backdrop, book). Frame counts differ from the Amiga `.anm` (the SNES re-cut the animations), so no frame-level
  comparison exists. 58 distinct ids are used by the 256 monsters.

### 4.2 First-person view pieces (rendered)

Table of 276 three-byte pointers at **0x8FCB8** (`$11:FCB8`, 168 distinct, banks `$0E-$13`). Each piece:
`x y w h` + `w*h` 4bpp tiles **row-major**. 164 are valid rectangles; 4 are not (open). Greyscale sheet
`view-sheet.png`: stone walls with torches, doors, side returns, trees, mountains, floor/ceiling strips.
Palettes are **not stored with the pieces**; the game loads them per scene from bank-start palettes
(`$11:8000`, `$13:8000`, `$13:8034`, `$14:8020`, `$1B:8000` match live CGRAM rows in the town) — mapping from piece
to palette open (TODO `mm2-snes-view-palettes`). The town screen's pieces are DMA'd from `$1C:8000` (32 KB, VRAM 0),
`$08:CB00` etc. (boot DMA list): column-strip tiles in bank `$1C` look like vertical stripes in a plain sheet.

### 4.3 Fonts / UI

Bank `$0D` (file 0x68000) holds the font and UI tiles (raw 4bpp; the alphabet reads in a plain sheet); DMA sources in
the boot: `$0D:90C0`, `$0D:B0C0`, `$0D:8000`, `$0D:BFE0`. Not yet cut into glyphs (TODO `mm2-snes-font`).

### 4.4 Other
- Palette block starts: banks `$11`, `$13`, `$14`, `$1B` begin with 32-byte palettes (rendered).
- attrib bytes 1-3 per screen (SNES values e.g. `06 05 07` where the Amiga has `01 21 11`): hypothesis = theme
  selectors for the three view layers; not verified.

## 5. JP: how it differs (recon, partly confirmed)

- Different engine and art. Sound driver in bank `$1D` (`$1D:8000` is the entry for 98 `JSL`s; upload loop at
  `$1D:8411`); the harness hooks `$1D:8000/879D/9C2A/A21D/B207/F575` to `RTL` and the game then runs to a wait on
  a WRAM mailbox (`$1B:8901`, `$0026`) after drawing its first screens. BG mode flips between 1 and 7 during boot.
- Entropy census: banks `$0C-$0F`, `$14`, `$16` are compressed (7.87 bits/byte; each starts `0F 10 10`, hypothesis:
  a header then an unidentified bit-stream). Banks `$09-$0B`, `$10` carry **raw 4bpp pictures** drawn as framed 8-tile-wide
  scenes/portraits in a plain 16-wide sheet (`build/mm2-snes-jp/bank-*.png`; re-drawn Japanese art, not the Amiga
  pictures) and bank `$08` carries a kana/ASCII font. Palettes are DMA'd from bank `$04` (32-byte blocks).
- Embedded tables: `map.dat`+`attrib.dat` interleaved, **576 bytes per screen** from file 0x18000
  (512 map + 64 attrib): **48 of 60 maps byte-equal**, **36 of 60 attrib blocks equal** (test). Monster records do
  not appear as Amiga records (no 10-byte stat tail match): open.
- Open: the picture/monster format, the compression, text encoding (kana/kanji), where monsters.dat went.

## 6. Paths tried

| Item | Approach | Result |
|---|---|---|
| Monster pictures | Plain 4bpp sheets of banks `$0C-$1F` | Showed fragments but no pictures: the data sit in per-picture records |
| Monster pictures | Column-major tile order for view rectangles | Scrambled; row-major is right (first piece = torch wall) |
| Monster pictures | Search code for `LDA $07D557+k` (monsters.dat field reads) | No hit: the table is reached via indexed/indirect addressing, so the picture path came from `$00:D803` instead |
| Monster pictures | "Oracle by finding the frame-0 tile stream in WRAM after `D803`" | Found only for id 1 (coincidence of staging); the tile copy happens in a later routine. Replaced by the pointer + palette oracle |
| Items | Search `items.dat` 7-byte stat tails | No match: layout open |
| JP monsters | Search Amiga stat tails / names | No match |

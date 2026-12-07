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
to palette: **closed by §4.5** (the game stages one palette per area type; the renderer runs the game's own load). The town screen's pieces are DMA'd from `$1C:8000` (32 KB, VRAM 0),
`$08:CB00` etc. (boot DMA list): column-strip tiles in bank `$1C` look like vertical stripes in a plain sheet.

### 4.5 EUR first-person view: the game's own routine, in colour (confirmed by harness; code-derived)

`tools/mm2/snes/eurview.ts` (`EurViewer`) runs the game's view routines on the 65816 harness and crops the 160 x 120 view window at (8, 8) of the screen.
Nothing is reimplemented.

| Step | Routine (CPU address, `$bank:addr`) | Notes |
|---|---|---|
| Load a screen | `$00:9F23` (A = screen, X = x, Y = y, P = 0x30) | map's 256-byte wall half -> WRAM `$0C8C`; area type `$0C4B` from `$00:95DF` (screen ranges: type 0 = screens 0.., 3 = 5.., 1 = 17.., 6 = 33.., 4 = 41.., 5 = 45.., 2 = 55..); the type's tile graphics and **palette** are staged here (one palette per area type) |
| Cells | `$00:9BFE`, `$9CF1`, `$928F` | party `$A4` x, `$A6` y, facing letter `$0C12` (`N E S W`) -> 20 view cells at `$0C23` (4 rows of 5) -> piece-set numbers at `$0C37` |
| Draw | `$00:E650` (twice) -> `$00:EDF3` | set number n of cell c selects piece n-1 of the 20-slot set; set table = 3-byte pointers at file 0x8FCB8 (`$11:FD6C` types 0 and 1, `$11:FCB8` types 2 and 5, `$11:FE20` others, chosen at `$00:9659`); the piece (`x y w h` + 4bpp tiles, §4.2) is painted far to near with colour 0 transparent into the WRAM tile buffer `$7E:4000`, then DMA'd to VRAM |
| Show | BG1 over BG2 over the backdrop | `harness.ts` `screenshot` |

Area types: indoor {0, 1, 2, 5} (2 bits a wall), outdoor {3, 4, 6} (terrain codes). **Substituting a map** (how the art review draws MM1's squares in a tile set):
after `$9F23` load the type's representative screen, overwrite `$0C8C..$0D8B` with another screen's wall half, set `$A4/$A6/$0C12`, run the three cell routines
and `$E650`. Verification (quantified): the 60 retail screens rendered in colour with their own maps (contact sheet inspected by eye); 240 substitution cases
(4 facings x 60 screens) compared against the native render of the same screen: 231 equal. Of the 240, 212 use screens whose SNES wall half equals the Amiga's (the half the art review
substitutes); 4 of those differ because `$A2` (the screen number) feeds the cell derivation, a known limit of the substitution. Null controls (`snes-views.test.ts`): a different tile
set or facing gives a different picture, the same request twice is byte-equal. Per-piece palette mapping is thereby answered (one palette per area type, loaded
by `$9F23`); the 4 invalid rectangles and the attrib bytes 1-3 stay open.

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
- Superseded below: the compression, picture and monster format are decoded (5.1-5.4). Still open: text encoding (kana/kanji), JP first-person view art.

### 5.1 Asset table (confirmed)

90 three-byte far pointers (`bank:addr`, LoROM) at file 0x10000 (`$02:8000`), index = asset id; slots 76 and 81 are empty (88 streams). Loader at
`$02:8171..817B` hands the pointer to the picture decoder. Each stream starts `type w h` (w, h in 8x8 tiles); the old "header `0F 10 10`" is type 0x0F, 16x16
tiles. 7 assets are 16x4 tiles, the rest 16x16 (128x128 px sheets).

### 5.2 Picture codec `$00:AA0C` (confirmed: TypeScript port equal to the game's routine on all 88 streams)

A context-modelled bit coder (not LZ): header, then an MSB-first bit stream of (colour, run) pairs painting the image as one linear pixel sequence
(a run may wrap rows). Colour = move-to-front rank under the context of the previous colour (the first context is `type`): bits `1x` -> rank x, `00x` ->
2+x, `010xx` -> 4+xx, `011xxx` -> 8+xxx; each of the 16 contexts owns a 16-entry list initialised from file 0x290B (`$00:A90B`, 256 bytes); the picked colour moves to
the front. Run = Elias-gamma with unary prefix: c ones, a zero, c bits; length = (1<<c)+value. Colour 0 leaves the pixel clear. Routines: AC3D (symbol + MTF),
ACD8 (run number), AD50 (bit), AD74 (paints a run into four 1bpp planes at `$7F:4000/5000/6000/7000`), AAD5 (assembles planes into row-major 4bpp tiles at `$7F:0000`).
Port: `tools/mm2/snes/jpcodec.ts`; oracle: the game's routine run on `tools/wizardry6/snes/oracle/cpu65816.ts` (`jppictures.ts` `decodeJpPicture`).
Test (`__tests__/snes-jp-pictures.test.ts`, skips without the ROM): 88 of 88 byte-equal; null controls (one flipped stream bit, a wrong initial context) differ.
A second, unrelated codec is a 12-bit-window LZSS at `$00:AF0B` (font / tile / item streams, e.g. `$07:D2D3`); not used for pictures, not ported.

### 5.3 Monster table and pictures (confirmed layout and frame structure; primary-pose rule hypothesis)

14-byte records at file 0x3715D (`$06:F15D`), 138 valid (the table runs to 144). Bytes 0-11 are Amiga monsters.dat bytes 0x0E-0x19 (HP, AC, damage, speed
retuned); byte 7 = the Amiga picture id; **byte 12 = asset index** into 5.1; byte 13 = size class (high nibble) and palette (low nibble: block `0x10 + low`).
Palettes: 16 BGR555 words at file 0x2127D + 32*n (`$04:927D`, read via `$02:893A` / `$00:9004`). Runtime monster slots: WRAM `$0414`, 0x27 bytes each (field 0x25 asset,
0x26 size/palette). **Sheet layout (confirmed 2026-12-07):** a sheet is 4 animation frames stored back to back, each a square block of tiles in plain row-major order (tile `k*side*side + y*side + x`
of the decoded tile buffer; the buffer is uploaded to VRAM contiguously by `$1A:8EAC`, no reordering). `side = 4 << class` tiles, `class` = high nibble of record byte 13: class 0 = 4x4 tiles
(32 x 32 px frames, 16x4-tile sheet), class 1 = 8x8 tiles (64 x 64 px frames, 16x16-tile sheet); the game computes `4 << (field 0x26 >> 4)` at `$1B:8341..835F`. Frame 0 is shown as the
primary pose (hypothesis: idle; frame 1 looks like its animation partner, 2 and 3 like attack and hurt).

> **Correction (2026-12-07):** the earlier port read the buffer as a 16-tile-wide image and took 64 x 32 cells, which cut every frame into row strips scattered over the sheet
> ("offset rows"; the 16x4 sheets looked rolled). Wrong for all 138 monsters (none of the old crops has the size of its true frame 0). The codec was right; the tile order was not.
> Oracle (`__tests__/snes-jp-pictures.test.ts`): share of lit/clear mismatches across tile seams inside frames, sequential frames vs the 16-wide grid cut to the same frame size, on all 76 monster
> sheets: sequential is lower on 76 of 76 (mean ratio about 3x); within a 64 x 64 frame row-major 0.050 vs column-major 0.304, four 4x4 quadrants 0.35, so the in-frame order is row-major.
> Not traced: the OAM / tilemap code that places a frame on screen (the contiguous DMA and the `4 << class` side are code; the frame-to-screen step is by the seam oracle). Assets 82-89 (not
> monsters) are plain 16-wide tile grids (seam score best at the whole sheet) and stay that way; 77-80 are unreferenced monster-shaped sheets (class 1 layout).

Matching to Amiga records: exact bytes 1-7 plus 11 identifies one Amiga record for 121 of 138 JP records (the rest are retuned).
Assets 82-89 (incl. the large pictures 85-89) are not referenced by monster records. Extractor `npx tsx tools/mm2/snes/extract-jp.ts` -> `build/mm2-snes-jp/` (sheets, monsters, `monsters-sheet.png`).

### 5.5 JP first-person view (confirmed by harness; code-derived)

**Boot (the old stall).** The sound driver at `$1D:8000` handshakes with the APU through ports `$2140-$2143`. Stubbing the driver's entries leaves the intro VM
(`$02:CABC`, mode-7 title logo) waiting; running it unstubbed stalls at `$1D:841E` in the IPL handshake. A cooperative APU model gets through: ports 0-1 read
`$AA/$BB` until written, a read performed by `CMP abs` returns A (the driver's echo check), any other read returns the last value written. Then hold Start (joypad word
`0x1000`, toggling each 500k steps) for ~10M steps, then A (`0x0080`) for ~12M: the menu is passed and the game is in first-person play in BG mode 1
(party list HUD at right, view pane at the left, message box under it). NMI every 20,000 steps (3,000 also progresses).

**State and routines** (WRAM): area/screen `$0128`, x `$0134`, y `$0135`, facing `$0133` (0 N, 1 E, 2 S, 3 W), the screen's 512-byte map copy at `$7E:2000` (= file
0x18000 + 576 * screen, 512 bytes, equal to the Amiga's map.dat record on 48 of 60 screens). `$1A:8110` loads the area's art: `$128` selects a group by ranges 0-4 / 5-32 / 33-54 / 55+ and
three LZSS streams (routine `$00:AF0B`; table of 5-byte entries at `$1A:8000`, bank byte then address then size) go to VRAM via `$1A:8EAC`, plus the group's palette;
`$01:B1CF` (the per-step redraw, called from `$01:C7FC`) builds the cell lists at `$7E:4AC8` / `$4D50` from the map around the party (`$1A:837F`, tables at `$02:D24C`), then draws the 18-wide tile rows
(`$02:D0F3` / `$D19C`) into the BG tile map; `$1A:9062` copies the rows to the staging area `$7E:295F..` that the NMI DMA sends to VRAM (`$0400/$0C00`). Pad Up/Down/Left/Right change `$0134/$0135/$0133` and re-run this.
`tools/mm2/snes/jpview.ts` (`JpViewer`) snapshots the booted state, then for a request sets `$128/$134/$135/$133`, copies the map, calls `$1A:8110` and `$01:B1CF` (the call harness pushes a sentinel
return and delivers NMIs), and composites BG3/BG2/BG1 of the 144 x 142 pane in correct colours (4 tile-set groups seen: green stone, brown rock, grey stone, and the outdoors set). Another screen's map may be
swapped in after `$8110` (the art review does this). **LZSS** (`tools/mm2/snes/jplz.ts`, port of `$00:AF0B`): word = output length, then flag byte (MSB first), flag 1 = copy
word `v` (distance `(v & 0xFFF) + 1`, length `(v >> 12) + 3`), flag 0 = literal; equal to the game's output on 10 of 10 streams of a real boot, and `snes-views.test.ts` pins the `$05:D228` stream's length (`0x5CA0`).
Verification: the picture is the game's own VRAM + CGRAM after its own routines (no reimplemented art path); null controls: area or facing change gives a different picture, the same request twice is byte-equal.
Open: the 4 groups' exact meaning per JP screen (the review offers all four on every row), doors / pieces not walked individually.

### 5.4 Open (JP)

The JP text/kana encoding is not decoded (TODO `mm2-snes-jp-text`); the JP first-person view is solved in §5.5. The primary-pose rule (frame 0) and the on-screen placement of a frame are not checked against the game's own OAM / tilemap code.

## 6. Paths tried

| Item | Approach | Result |
|---|---|---|
| Monster pictures | Plain 4bpp sheets of banks `$0C-$1F` | Showed fragments but no pictures: the data sit in per-picture records |
| Monster pictures | Column-major tile order for view rectangles | Scrambled; row-major is right (first piece = torch wall) |
| Monster pictures | Search code for `LDA $07D557+k` (monsters.dat field reads) | No hit: the table is reached via indexed/indirect addressing, so the picture path came from `$00:D803` instead |
| Monster pictures | "Oracle by finding the frame-0 tile stream in WRAM after `D803`" | Found only for id 1 (coincidence of staging); the tile copy happens in a later routine. Replaced by the pointer + palette oracle |
| Items | Search `items.dat` 7-byte stat tails | No match: layout open |
| JP monsters | Search Amiga stat tails / names | No match |
| JP pictures | LZSS (12-bit window, `$00:AF0B`) on bank-start streams | Garbage for pictures: pictures use `$00:AA0C` (asset table loader `$02:8171`). **Correction (R6d):** the LZSS is the right codec for the first-person view's tile sets (§5.5), and the font/tile data; the earlier attempt used the wrong streams |
| JP view | Stub the sound driver entries / run unstubbed | Stalls in the intro VM wait / the `$1D:841E` IPL handshake; a cooperative APU model (§5.5) gets to play |
| JP view | Look for the wall art in the monster asset table and the raw framed scene banks `$08-$0B/$10` | Not there; the view's tile sets are LZSS streams loaded by `$1A:8110` (found by logging `$00:AF0B` callers during play and following the `$1A:8195` / `$81BA` call sites) |
| EUR view | Per-piece palette lookup | No such table: `$9F23` stages one palette per area type; rendering by running the routine removes the question |
| EUR view | disassemble with r2 | No m/x flag tracking, unusable; used a trace-driven listing of executed instructions with real P flags |
| JP pictures | Static xref scan of `JSL $AF0A` callers | Mostly table-driven calls, no picture loader; a runtime watch on the routine plus a far-pointer table scan found the asset table |
| JP pictures | Hand port of AA0C | Done after tracing AC3D/ACD8/AD74; verified against the interpreter run of the game's routine, 88 of 88 equal, null controls differ |
| JP monster pictures | Read the decoded buffer as a 16-wide tile image, crop 64 x 32 cells, pick the busiest-ish cell | Looked like pictures but 138 of 138 wrong: frames cut into strips, class 0 sheets rolled | The sheet is 4 sequential square frames (4x4 or 8x8 tiles by size class); found by the `4 << class` code and a seam-continuity oracle with the grid reading as null control |

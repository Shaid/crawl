# Might and Magic I - NES port ("Secret of the Inner Sanctum", USA): data structure

ROM `data/mm1/nes/Might & Magic - Secret of the Inner Sanctum (USA).nes` (524,304 B, gitignored retail data).
Extractor: `npx tsx tools/mm1/nes/extract.ts` -> `build/mm1-nes/` (gitignored; contact sheet `build/mm1-nes/index.html`).
Code: `tools/mm1/nes/{rom,pictures,view,extract}.ts`. Status board: `docs/mm1/TODO.md` rows `mm1-nes-*`.
No retail bytes or pixels are committed; the committed test skips without the ROM.

Confidence tags: **confirmed** (matches the game's own code run in a scratch 6502+MMC3 harness, quantified),
**rendered** (coherent output, not byte-checked), **hypothesis**.
All offsets are **file offsets of the PRG/CHR payload** unless written as `$8000-space` (CPU address with the stated
8 KiB banks mapped). iNES header is 16 bytes, so ROM file offset = payload offset + 16.

## 1. ROM layout (confirmed)

| Item | Value |
|------|-------|
| iNES | `4E 45 53 1A`, PRG 16 x 16 KiB (=32 x 8 KiB), CHR 32 x 8 KiB, flags6 `0x42`, flags7 `0x08` (NES 2.0 marker) |
| Mapper | 4 (MMC3), battery-backed WRAM at $6000-$7FFF |
| PRG | payload `0x00000-0x3FFFF`; 8 KiB bank n at `n*0x2000`. Banks 30/31 are fixed at $C000-$FFFF; the game keeps R6 ($8000) / R7 ($A000) in PRG mode 0 and shadows them at RAM $0511/$0512 |
| CHR | payload `0x40000-0x7FFFF` = **CHR-ROM**, 256 x 1 KiB banks. Tiles are **raw 2bpp NES planar (8 B plane0 + 8 B plane1), not compressed** - no decompressor exists |
| Vectors | NMI `$FFEF` (jmp ($067E) = $DC42), RESET `$FF70`, IRQ `$DB8D` (mid-frame CHR switching) |

## 2. How the game uses CHR (confirmed from code + harness)

BG pattern table at $0000 = MMC3 R2..R5 (four 1 KiB banks; inverted layout, `$8000` bit 7 set), sprite table at $1000 =
R0/R1 (2 KiB banks). NMI sets the status-bar banks, the IRQ ($DB8D, scanline latch from $0679) swaps R2/R3 from
RAM $619B/$619C (and R4/R5 from $619D/$619E) for the picture area, so a screen is built from per-region bank sets.
Raw sheets: `chr/sheet-NN.png` (16 KiB per sheet, 16 tiles wide). **Layout trap:** a 1 KiB bank is 64 tiles = 4 sheet rows
of 16, so an 8-wide row-major picture appears as two interleaved half-pictures in these sheets; do not read the sheets as images.

## 3. Palette / colours

Palette bytes in the ROM are NES colour numbers (`0x00-0x3F`). `rom.ts` `NES_PALETTE` is a common approximate 2C02 RGB
table: the **colour numbers are confirmed, the RGB values are a presentation choice (hypothesis)**.

## 4. Picture module records (confirmed)

Two code banks hold a pointer table + records of identical shape (`LDA ($00),Y; CMP #$FF` branch):

| Module | 8 KiB bank (file) | Pointer table (CPU) | Entries | Content |
|--------|-------------------|---------------------|---------|---------|
| Monsters | 16 (`0x20000`) | `$8236` (file `0x20236`) | 94 (ids 0..93) | monster pictures |
| NPC / scenes | 20 (`0x28000`) | `$815C` (file `0x2815C`) | 78 | portraits, shop keepers, scenes, title animation frames |

Pointers are CPU addresses in the same bank ($8000-$9FFF). Two record kinds, by byte 0:

### 4.1 Sprite picture record (byte 0 != 0xFF), 34 bytes - confirmed

| Offset | Size | Field | Notes |
|--------|------|-------|-------|
| 0 | 1 | bank | CHR 1 KiB bank (even), see layouts |
| 1 | 1 | flags | observed `0x00` or `0x08`. Monsters: bit 3 adds 1 to the bank; non-zero selects tile numbers `0x40-0x7F` in OAM. Portraits: non-zero selects the right half (see below) |
| 2 | 16 | 4 sprite palettes | 4 x NES colours (first entry always `0x0F`); the game copies them to sprite palettes `$616D-$617C` (`$819A`) |
| 18 | 16 | tile palette select | 2 bits per tile, **MSB first**, 4 tiles per byte, tile k -> `(byte[k>>2] >> (6-2*(k&3))) & 3` (ROL pattern at `$81BB-$81EC`) |

The picture is 8 x 8 tiles (64 x 64 px) drawn as **64 hardware sprites** (OAM shadow `$6B00`, x/y grid at (0x60,0x2F) in battle),
colour index 0 transparent. Tile numbering differs per module:
- **Monster module** (`$8206`, tables `$9C24`/`$9C64`): tile k = row-major index into **one 1 KiB bank** `bank + (flags>>3 & 1)`.
- **Portrait module** (tables `$8C54`/`$8C94`): the 2 KiB pair at `bank` is a 16-tile-wide x 8-row sheet; picture tile (r,c) = sheet tile `r*16 + c` (flags 0) or `r*16 + 8 + c` (flags != 0).

Verification: the game's own routine was run for every non-BG monster id (72 of 72 distinct records, ids 2..90): shadow-OAM tile
numbers, attribute (palette) bytes and the copied palette bytes equal this parse - 72/72, 0 mismatches. Pixel check: id 34 (snake) in a
natural encounter, 64 x 64 region, 0 RGB mismatches of 4,096 (1,420 opaque); null control (same image shifted 1 tile) 1,937 mismatches.
Portrait module: layout read from its code (`$8074` x/y grid, `$813A` tile-table copy); rendered coherent for 78 of 78
(faces, shopkeepers, castle/forest/cave scenes, the intro owl/fire/"and" animation frames) - **rendered, not harness-checked**.

### 4.2 Background picture record (byte 0 == 0xFF) - confirmed (monster module)

| Offset | Size | Field | Notes |
|--------|------|-------|-------|
| 0 | 1 | `0xFF` | marker |
| 1 | 1 | bank | R2 bank; BG tile ids 0..63 from `bank`, 64..127 from `bank+1` (R3). Ids >= 128 would come from the fixed UI banks 6/7 (hypothesis; none used by the monster records read) |
| 2 | 16 | 4 palettes | only the **first two** reach BG palettes ($8143 copies bytes 2..9 to `$615D`); observed attribute values use palettes 0/1 only |
| 18 | w*12 | tile map | w = 14 for ids < 91 (placed at NT columns 9..22); ids 91 and 92 are 32 wide (loader branch `$80D7`, copies two 192-byte halves to `$6500/$65C0`). Tile `0xFF` = blank |
| 18+w*12 | 24 | attribute bytes | NES attribute layout, 8 columns x 3 rows covering NT cols 0..31, rows 0..11 |

Verification: harness forced ids 0, 22, 36, 91 through the game's own battle code; on-screen 14 x 12 (and 32 x 12) region compared with the
static render: **0 mismatches below the top 8 pixel rows** (9,856 / 9,856 / 9,856 / 22,528 px compared); the top 7-8 rows are overlapped by
the frame ornament in the live frame (mismatch only there, grey `0x62` ornament pixels). Null control (another picture's render) 3,091 mismatches.
Distinct counts: 94 ids = **89 distinct monster pictures** (72 sprite + 17 BG); ids 0=1, 48=49, 86=87=88=89 share records.
The id -> monster-stat mapping (the 195-monster table of the DOS build) is **not located** (`mm1-nes-monster-table`); NES has 89 distinct
pictures against 76 in DOS MONPIX, so the NES set is not a subset-by-order of the DOS one.

### 4.3 Monster table - confirmed

> **Correction:** earlier notes said the text was compressed and the monster -> picture mapping not located. Text is **not** compressed (section 7.1)
> and the mapping is the last byte of each stat record.

Bank 12 (`0x18000`): name pointer table `$80D5` (196 entries x 2), names (16-byte fields, `0xFF`-terminated) from about `$825D`, stat records
of **17 bytes** from `$8A66` (file `0x18A66`): the DOS 32-byte record minus its 15-byte name, same field order (count, flee, hp, ac, maxdmg,
attacks, speed, exp LE16, loot, resist-undead, resist, touch, special, threshold, counter) **plus a final picture id** (into the monster picture
module, section 4). 195 monsters (ids 0..194, same order as DOS) and one all-zero sentinel record.
Evidence: the game's own loaders `$8066` (name -> `$03B4`) and `$809C` (record -> `$03C4..$03D4`, byte 16 = `$03D4` = the picture id the
battle code then loads) were run on the 6502 harness (`cpu.ts`) for all 196 ids with `$03B3` = id: 196/196 records and names equal the table parse
(`__tests__/nes-tables.test.ts`).

NES vs DOS (`dos-compare.ts`): same 195 monsters in the same order; stat edits: max damage differs in 13 monsters (the early ones are lower),
HP in 6 (ids 0, 2, 9, 59, 176, 190), speed in 1 (id 0). Picture ids differ for 183 of 195 (the NES module has 84 distinct ids, max 93; DOS 69, max 75):
the pictures are a different, port-specific set (Japanese-style redraws), so the DOS picture index cannot be reused. About 22 names changed or
are truncated to 16 chars (renames: vine, devils -> incubus family, barbarians, a mare, a volcano god and a few more; truncation of long names);
two names are swapped against their stat rows (ids 57/58, hypothesis: ROM quirk). `build/mm1-nes/monster-table.png` shows picture + id +
picture id + name for all 195.

### 4.4 Item table - confirmed (data), loader not run

Bank 14 (`0x1C000`): 255 records of **11 bytes** from `$80E4`: the DOS 6 attribute bytes (disablements, const bonus id / value, temp bonus id /
value, max charges), cost **little-endian** 16 bits (DOS: big-endian), damage, acDamage, one extra byte (starting charges, hypothesis). Names:
256 pointers at `$8BD9` (the 256th is a blank filler), 16-byte fields. Loader at bank 14 `$8049` (record `= $80E4 + 11 * (id - 1)`) read from the
disassembly. Against DOS: the same 255 items in the same order; names equal apart from the charset (`+1` written without a space, a few shortened
names); 16 items differ in a stat field (cost 8, disablements 6, damage 1, temp bonus 1: ids 6, 36-38, 42, 54, 55, 72, 73, 116, ...), see
`build/mm1-nes/data/compare-dos.json`.

## 5. Area records (confirmed fields, rest raw)

Bank 28 (`0x38000`), pointer table `$8E00`, **55 records** (= MM1's 55 maps), 0x4E bytes each (`$8E6E ...`).

| Offset | Size | Field | Notes |
|--------|------|-------|-------|
| 0 | 14 | name | text codes (section 7.1), `0xFF` end, padded with `0xFE`; loader fixed bank `$D708` -> `$0350` |
| 0x0E | 1 | unknown | |
| 0x0F..0x17 | 9 | = DOS getod +0x14..+0x1C | confirmed, 55/55 areas (numeric match against the DOS records) |
| 0x18 / 0x19 | 2 | = DOS getod +0x2C / +0x2D | confirmed 55/55 |
| 0x1A / 0x1B | 2 | = DOS getod +0x30 / +0x31 | confirmed 55/55 |
| 0x1C..0x1E | 3 | = DOS getod +0x1E..+0x20 | confirmed |
| 0x1F | 1 | = DOS getod +0x1D | confirmed |
| 0x20 / 0x21 / 0x22 | 3 | = DOS getod +0x21 / +0x2F / +0x22 | +0x22 equal in 51 of 55 areas |
| 0x25 | 1 | = DOS getod +0x25 | equal in 54 of 55 |
| 0x26 / 0x27 | 2 | = DOS getod +0x2A / +0x2B | confirmed |
| 0x28 | 1 | view background index (`$619A`) | loader `$D77D` copies 0x28..0x3D to `$619A..` |
| 0x29 | 4 | R2..R5 CHR banks of the view | five tilesets: banks 4-7 (6 areas), 8-11 (13), 12-15 (8), 16-19 (8), 20-23 (20) |
| 0x2D | 1 | 0 | |
| 0x2E | 16 | 4 BG palettes | area 0 matches the live palette `0F172738 0F071726 0F271838 0F003010` exactly |
| 0x3E | 12 | unknown (sprite palettes?) | |
| 0x45..0x48 | 4 | wall code 0..3 -> wall type (`$61B7`..), `0x0F` = no piece | the view reads `$61B7[cell wall field]` (codes: 1 wall, 2 door, 3 torch/special) |
| 0x4A / 0x4B | 2 | **maze**: bank `25 + k/16`, slot `k%16` | confirmed: code `$D7A8` takes `$61BD*2+$80` as the high byte of the source address |
| 0x4C / 0x4D | 2 | event code: bank `k/5` (banks 0..10), slot `k%5` | structure confirmed (section 7.3), scripts not decoded |

DOS exits (getod +0x08..+0x13) are **not** in the record (hypothesis: carried by the event code).

### 5.1 Mazes - confirmed

55 mazes of 512 bytes in the **DOS `MAZEDATA` layout** (visual page, then collision page; see docs/mm1/dosega/data-structure.md), 16 per 8 KiB
bank from bank 25 (bank 28 holds 7 before the area table at `$8E00`). Area indexes 0..34 are the same maze as DOS screen *n*; areas 35..54 are the
same mazes in another order (NES -> DOS index: 35>43, 36>49, 37>35, 38>36, 39>44, 40>45, 41>46, 42>47, 43>41, 44>42, 45>37, 46>38, 47>39,
48>40, 49>50, 50>51, 51>52, 52>53, 53>54, 54>48). Differences to DOS (byte count over both pages): area 0: 43, area 9: 16, area 27: 11,
area 11: 5, areas 1, 2, 53: 2-4, areas 7, 13, 24, 46, 54: 1; every other maze is byte-identical. `__tests__/nes-tables.test.ts` checks the
permutation (<50 bytes each). Renders: `build/mm1-nes/maps/NN-<dos slug>.png`.

## 6. First-person view (confirmed composition, partial art)

The view is a **32 x 12 tile buffer** (RAM `$6500-$667F`, drawn at NT rows 4..15; attribute shadow 24 bytes at `$6848`).
Code is in 8 KiB bank 23 (`$8000`) with bank 24 at `$A000`: entry `$8000` -> `$8010` (fills 21 view cells `$6400+` from the maze at `$6200`,
position `$9F/$A0`, facing `$A2`), `$8508` (background), `$85D4` / `$86C3` (wall pieces).

1. **Background**: pointer table `$851B` (bank 23), index = RAM `$619A` (0..7), streams in bank 24: first 384 tiles, then 24 attribute
   bytes, both coded as plain bytes with `7F value count` runs. Distinct streams `$BC6C,$BCCA,$BD39,$BD42,$BE09,$BEE1`.
2. **Wall pieces**: type = `$61B7[cell content]` (0..14), type table `$89AA` -> 20 slot entries (4 bytes: src pointer, dst RAM pointer) ->
   `[w][h][w*h tile ids]` blitted at `(dst-$6500)`: col = off&31, row = off>>5. 15 types x 20 slots = 300 entries (many shared).
3. Attributes of wall pieces: AND/OR mask tables at `$8834` / `$8884` (bank 23): not ported by hand - `firstperson.ts` runs the **game's own** routine.

Verification: the game's view routine was run for 25 frames (moves in Sorpigal; wall types 0, 1, 2 seen) with the (type, slot) draw calls
logged at `$8670`; the static background decode + the logged pieces reproduce the game's tile buffer **384/384 tiles in 25/25 frames**
(and the background tile + attribute streams exactly for bg 0). Draw order is the game's call order (far to near, lists at `$8637`/`$864B`);
`view.ts` only overlays in a fixed order, so `type-NN-all.png` is a coarse preview. Types 3..14 and tilesets 8-23 are decoded structurally
but not matched to views (the harness only reached Sorpigal's type 0-2 cave walls); renders with other area themes are **rendered** only.

### 6.1 Views from the game's code - confirmed

`firstperson.ts` `runView` sets the RAM the routine reads (maze page `$6200`, `$9F/$A0/$A1`, facing `$A2` and `$A3..$A5` = facing-1..-3, area bytes at `$6172+`) and runs bank 23 `$8000` on `cpu.ts`; tiles `$6500` and attributes `$6848` are rendered by `view.ts`. This replaces the hand composition for all 55 areas and all 15 wall types (renders: `build/mm1-nes/view/areas.png`, `wall-types.png`: types 0-14 each shown once; the wall-code -> type table is area record 0x45..0x48; types are walls, doors and torch walls per tileset, tileset 4 adds the overland tree / cliff / water pieces). Not yet pixel-compared with a reference screenshot (rendered).

## 7. Text, lists and event code

### 7.1 Text codes - confirmed (font render)

Text is stored plain, one byte per character, and the code **is the tile number** of the text font (CHR 1 KiB banks 0 and 1 = 128 tiles):
`0-9` digits, `0x0A-0x23` A-Z, `0x24-0x2F` `. , + - / = [ ] : ' ! ?`, `0x30-0x3F` HP / MP / gem / food labels and arrows, `0x40-0x59` a-z,
`0x5A-0x73` italic capitals, `0x79` `&`, `0x7A/0x7B` quotes, `0xFE` space, `0xFF` line break (`FF FF` ends a message). Implemented in `text.ts`;
tiles `0x80+` of bank 0 hold kana (unused leftovers). Glyph sheet: `build/mm1-nes/chr/font.png`.

### 7.2 Lists

Bank 19: six class names (6-letter forms with a hyphen) at `0x19B0`, five race names at `0x177B`; alignment, sex and the command menus are in banks 19 and
29. Bank 20: spell menu labels as two pointer tables (`0x12CF` sorcerer, `0x1432` cleric), 7 pages each of 8,8,8,8,5,5,5 = **47 cells**, equal to DOS's
47 + 47 spells; cells are short abbreviations, the cell -> DOS spell mapping is a **hypothesis** (page / index order).

### 7.3 Event code - structure confirmed, scripts open

Banks 0..10 hold five areas each (6502 code + text): area `k` = bank `k/5`, slot `k%5` (record 0x4C/0x4D). The code compares party position `$A1`
(y*16+x) and facing `$A2` against constants and prints messages by `ldx hi / lda lo / jsr $F8BE`. Messages are uncompressed (section 7.1).
A cross-check of the compared constants against the collision-page special flag (bit 7) of every maze gives a clear match only for some areas
(shared helper code and tables in the same banks dilute it); the per-square scripts are **not decoded** (`mm1-nes-events`).
`export-data.ts` scans the banks for message text into `build/mm1-nes/text/` (gitignored).

### 7.4 Other

- PRG `$C000` area: reset code `$FF70`, main loop `$C04F`, NMI task flags `$6151` (bit 7 menu/map update, bit 5 palette `$C29F`),
  sprite-0-less split via MMC3 IRQ. Bank-switch helpers `$C2C4` (R6) / `$C2F2` (R7) shadow the registers at `$0511/$0512`.
- RLE tilemap streams (`7F value count`) in bank 14 near `0x1B20` are UI screen layouts (not decoded).

## 8. Paths tried

| Approach | Result | Why |
|----------|--------|-----|
| Treat text as compressed / search for a decompressor | none exists | plain text with a custom charset (code = font tile); found by matching char-offset patterns of known words |
| Monster -> picture mapping via battle code | solved | last byte of the 17-byte record; checked with the game's loaders on the harness (196/196) |
| Hand-composition of walls with an AND/OR attribute port | superseded | running the game's view routine reproduces tiles and attributes directly |
| Look for a tile compressor (PRG 256 KiB, CHR 256 KiB) | not needed | CHR-ROM, raw 2bpp |
| Read CHR sheets as 16-wide images | monsters look "split" | 1 KiB bank = one 8-wide row-major picture; sheets interleave its rows |
| Portrait module with the monster tile order | garbled scenes/faces | portraits use the 16-wide half layout (`$8C54`) |
| Call the game's picture loader directly for BG ids (harness) | crashes (RTI on a corrupted stack) | harness artefact; instead patched `$03D4` at the loader's entry inside a natural encounter |

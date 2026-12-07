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

## 5. Area records (confirmed fields, rest raw)

Bank 28 (`0x38000`), pointer table `$8E00`, **55 records** (= MM1's 55 maps), 0x4E bytes each (`$8E6E ...`).

| Offset | Size | Field | Notes |
|--------|------|-------|-------|
| 0 | 14 | name | text codes `0-9`, `0x0A-0x23` = A-Z, `0xFE` space, `0xFF` end; some punctuation codes unmapped (`?`) |
| 14 | 27 | unknown | raw (monster/event/exit parameters? not decoded) |
| 0x29 | 4 | R2..R5 CHR banks of the view | five tilesets: banks 4-7 (6 areas), 8-11 (13), 12-15 (8), 16-19 (8), 20-23 (20) |
| 0x2D | 1 | 0 | |
| 0x2E | 16 | 4 BG palettes | area 0 matches the live Sorpigal palette `0F172738 0F071726 0F271838 0F003010` exactly |

## 6. First-person view (confirmed composition, partial art)

The view is a **32 x 12 tile buffer** (RAM `$6500-$667F`, drawn at NT rows 4..15; attribute shadow 24 bytes at `$6848`).
Code is in 8 KiB bank 23 (`$8000`) with bank 24 at `$A000`: entry `$8000` -> `$8010` (fills 21 view cells `$6400+` from the maze at `$6200`,
position `$9F/$A0`, facing `$A2`), `$8508` (background), `$85D4` / `$86C3` (wall pieces).

1. **Background**: pointer table `$851B` (bank 23), index = RAM `$619A` (0..7), streams in bank 24: first 384 tiles, then 24 attribute
   bytes, both coded as plain bytes with `7F value count` runs. Distinct streams `$BC6C,$BCCA,$BD39,$BD42,$BE09,$BEE1`.
2. **Wall pieces**: type = `$61B7[cell content]` (0..14), type table `$89AA` -> 20 slot entries (4 bytes: src pointer, dst RAM pointer) ->
   `[w][h][w*h tile ids]` blitted at `(dst-$6500)`: col = off&31, row = off>>5. 15 types x 20 slots = 300 entries (many shared).
3. Attributes of wall pieces: AND/OR mask tables at `$8834` / `$8884` (bank 23, 4-byte entries -> attribute bytes `$6848+`): **not ported**.

Verification: the game's view routine was run for 25 frames (moves in Sorpigal; wall types 0, 1, 2 seen) with the (type, slot) draw calls
logged at `$8670`; the static background decode + the logged pieces reproduce the game's tile buffer **384/384 tiles in 25/25 frames**
(and the background tile + attribute streams exactly for bg 0). Draw order is the game's call order (far to near, lists at `$8637`/`$864B`);
`view.ts` only overlays in a fixed order, so `type-NN-all.png` is a coarse preview. Types 3..14 and tilesets 8-23 are decoded structurally
but not matched to views (the harness only reached Sorpigal's type 0-2 cave walls); renders with other area themes are **rendered** only.

## 7. Other findings / leads

- Game text is 1-off ASCII-like (`char-1`) in places (`INNKEEPER`, `FORCE`); most strings are compressed or table-driven - not decoded.
- PRG `$C000` area: reset code `$FF70`, main loop `$C04F`, NMI task flags `$6151` (bit 7 menu/map update, bit 5 palette `$C29F`),
  sprite-0-less split via MMC3 IRQ.
- Title: frames `ids 0..` of the portrait module (owl, flames, swirl) are animation frames of the title/intro; logo letters are BG tiles in CHR sheet 4/5.

## 8. Paths tried

| Approach | Result | Why |
|----------|--------|-----|
| Look for a tile compressor (PRG 256 KiB, CHR 256 KiB) | not needed | CHR-ROM, raw 2bpp |
| Read CHR sheets as 16-wide images | monsters look "split" | 1 KiB bank = one 8-wide row-major picture; sheets interleave its rows |
| Portrait module with the monster tile order | garbled scenes/faces | portraits use the 16-wide half layout (`$8C54`) |
| Call the game's picture loader directly for BG ids (harness) | crashes (RTI on a corrupted stack) | harness artefact; instead patched `$03D4` at the loader's entry inside a natural encounter |

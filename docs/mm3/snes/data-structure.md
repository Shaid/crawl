# Might & Magic III: Isles of Terra — Super Nintendo (USA) — recon

Source: `data/mm3/snes/Might and Magic III - Isles of Terra (USA).sfc` (1,572,864 B = 24 Mbit). Extractor:
`tools/mm3/snes/extract.ts` -> `build/mm3-snes/` (gitignored). Tests `tools/mm3/snes/__tests__/`. Status: **recon**:
container format and decompressor oracle confirmed, graphics layout open. Offsets are file offsets unless `bank:addr`.
Companion: `docs/mm2/snes/data-structure.md` (the EUR MM2 build is the same engine).

## 1. Header (confirmed)

LoROM (map 0x20), ROM+RAM+battery, SRAM 8 KB, region 1 (USA), title `MIGHT AND MAGIC III`, checksum 0xCAE6 /
complement 0x3519 (XOR 0xFFFF). The size code says 11 (2 MB) but the file is 1.5 MB (24 Mbit is not a power of two,
`game-re-tooling/snes.md`). **Confirmed:** the checksum equals the byte sum of the 2 MB image in which the last 0.5 MB
(file 0x100000-0x17FFFF) is repeated (plain sum over the file is 0x740E). Vectors: NMI `$FC66`, IRQ `$9308`, reset `$E002` (same as MM2 EUR).

## 2. Boot on the 65816 harness (confirmed)

`tools/mm3/snes/harness.ts` (reuses the MM2 bus). 40 M instructions: the first 1.3 M are a busy-wait delay
(nested `DEC` loops at `$2C:E7D3`), then the game uploads the title screen. No sound hook needed in that window.
BG mode 3 (BG1 8bpp, BG2 4bpp), 249 CGRAM entries set: `title.png` = the "Might and Magic III / Isles of Terra"
logo screen. **confirmed** (rendered through the game's own DMA, tilemap at VRAM 0x7800, 8bpp tiles DMA'd from
`7F:0000` size 0xC800 to VRAM word 0x820).

## 3. Compressed streams (confirmed)

The decompressor is `$00:955C` (JSL; `$00:9560` body), a backward bit-stream LZ with a sentinel-`ROR` bit reader
(visible in the long unrolled `LSR $F2 / BNE / DEY / LDA ($D0),Y / SEC / ROR` runs at `$00:95BF-$00:9639`, copy loop at
`$00:9682`). Interface read off the code: `$D0/$D1` stream address, `$D2` stream bank (becomes the data bank),
`$EA/$EB` destination start (low 16 bits), `$D5` destination bank, `$D3-$D5` running destination pointer; ends when
`$D3 == $EA`. Stream layout: u16 at +0 = `Y` (offset of the last control word), u16 at `+Y` = unpacked size, control
bytes and literals are read backward from `+Y-2` to `+2`; output is written backward from `dest+size`.

`tools/mm3/snes/decomp.ts` does **not** port the codec: it runs the game's routine (`unpackWithGame`). Oracles:
- the title stream `$1D:8000` (30,898 -> 51,200 B) equals byte for byte (51,200 / 51,200) the `7F:0000` buffer the game's
  own boot DMA'd to VRAM (test), and its header size equals the DMA size 0xC800;
- the routine ends with `Y = 2` (stream consumed exactly) for every genuine stream, and not for a start one byte off
  (null control, test).
- **Chain scan** (`extract.ts` `chainScan`): from `$8000` of each bank, successive streams (next = start + Y + 2) that
  decode with `Y = 2`: **211 streams** in banks `$05` (40 x 577 B), `$0B` (8), `$0F`, `$12` (2), `$15` (2), `$1B` (19),
  `$1C`, `$1D`, `$1E` (47), `$1F` (22), `$24-$29` (8-13 each), `$2B` (5). Observed callers pass `$1D:8000 -> 7F:0000`
  (title bitmap), `$09:83EE -> 7E:5A02` (1,024 B, a tilemap), `$2C:EBAA -> 7E:2200` (3,584 B). The chain stops where
  non-stream data begins; banks not listed hold streams that do not start at `$8000` or other data (open).

## 4. Open

- Meaning of the 211 streams (tile banks, tilemaps, palettes): the title is 8bpp, so a plain 4bpp sheet
  (`build/mm3-snes/sheets/`) only reads for some; need the callers' argument tables (TODO `mm3-snes-assets`).
- Port of the codec to TypeScript (TODO `mm3-snes-codec-port`).
- Monster pictures, view art, fonts, tables (maps, monsters); cross-reference with `docs/mm3/amiga` and
  `docs/mm3/dosvga` not started (TODO `mm3-snes-crossref`).
- Plan: (1) hook `$00:955C` during a longer boot + scripted joypad to log every (source, destination) pair;
  (2) classify by destination (VRAM chars / tilemap / CGRAM); (3) look for embedded Amiga tables (map, monsters) by
  content search as done for MM2 EUR (`tools/mm2/snes/tables.ts`); (4) sound driver entry points (a different bank
  from EUR's `$05:F9xx`) before running past the title.

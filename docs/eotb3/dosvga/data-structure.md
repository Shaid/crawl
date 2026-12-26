# Eye of the Beholder III: Assault on Myth Drannor — DOS/Windows port

Source data: `data/eotb3/dosvga/` (a 1993 SSI/Westwood DOS release; `EYE.BAT`
launches `aesop eye start`).

## Provenance and how this doc was built

EOB3 does **not** use Westwood's Kyra engine (the one ScummVM's `engines/kyra/`
implements for EOB1/EOB2/Lands of Lore). It runs on **AESOP**, a bytecode VM
written by John Miles, used only by EOB3 and SSI's *Dungeon Hack*. ScummVM has
no AESOP support, so there is no ready-made reference decoder the way there is
for the Kyra games.

There is, however, a very strong ground-truth oracle: **ThirdEye**
(`github.com/psi29a/thirdeye`), an open-source (GPL) from-scratch AESOP
reimplementation being built to boot and eventually fully play EOB3 from the
original data files. Every format below was cross-checked against ThirdEye's
C++ source (`apps/thirdeye/resources/*.cpp`, `apps/thirdeye/graphics/*.cpp`)
and, where ThirdEye has its own research notes, its `docs/*.md`. Two
independent checks matter here:

> **Correction (2026-08-16):** the previous version of this sentence claimed
> ThirdEye "renders its menus and dungeon" — too strong. Its own
> `docs/architecture.md` (`apps` table) is precise about current state: "EOB3
> boots via SOP and renders its title menu (and, with `--skip-menu`, the
> in-game HUD)." It loads the dungeon's wall grid (`lvlmap`) but explicitly
> **not yet** the object layer (`lvlobj` — monsters/items/doors), and its own
> `docs/3d_renderer_feasibility.md` (a forward-looking design doc, not a
> status report) is where the actual first-person dungeon-view mechanism is
> described — see the new §10 below. There is no running dungeon-view
> reference to screenshot-compare against yet; the mechanism description is
> real (clearly derived from reading the original `RT.ASM`/SOP bytecode) but
> is architectural, not something you can currently `--skip-menu` your way
> into seeing on screen.

1. **This project's from-scratch Python parser reproduces ThirdEye's
   independently-derived `EYE.RES` counts byte-exact** (§1) — strong evidence
   the container format is right, not just that both projects made the same
   assumption.
2. ~~One outright error in ThirdEye's own docs was found and corrected here
   (§6, `ITEMTYPE.DAT` field offsets).~~ **Retracted (2026-11):** ThirdEye was
   right; the "correction" was a framing error (the file has a u16 count
   header). See §6.2. "Cross-checked against ThirdEye" still means "and
   independently verified against real bytes."

`docs/eotb3/eotb3-formats-research.md` (an earlier internet-research pass,
explicitly marked unverified) claimed EOB3 uses "AESOP/32" bytecode and that
"CPS is replaced with packed BMP." Both claims are **refuted** by the actual
file header (`EYE.RES` begins `AESOP/16 V1.00` — AESOP/**16**, not 32) and by
the presence of working, standard Westwood CPS files in `CHARGEN/` (§2). See
the correction note in that file's history for detail; this doc is the
current source of truth.

Confidence key: **confirmed** (verified against ground truth — byte-exact
structural invariant, clean recognizable render, or independent reimplementation
cross-reference with our own re-derivation), **rendered** (plausible decode,
not independently verified), **hypothesis** (structurally plausible, unverified).

---

## 1. `EYE.RES` — AESOP/16 resource container — confirmed

The single container holding almost everything the running game needs:
bytecode ("SOP") objects, bitmaps, palettes, fonts, sounds, maps, and strings,
addressed by name through an on-disk hash-dictionary directory. 6,845,522
bytes. Parser: `scripts/eotb3lib/res.py`.

### 1.1 `GlobalHeader` (36 B, file offset 0)

| Offset | Size | Field | Notes |
|---|---|---|---|
| `0x00` | 16 | `signature` | `"AESOP/16 V1.00\0"` + 1 pad byte |
| `0x10` | 4 | `file_size` | u32 LE. **Verified byte-exact**: `6845522` == actual file size |
| `0x14` | 4 | `lost_space` | u32 LE (`0` observed) |
| `0x18` | 4 | `first_directory_block` | u32 LE, file offset. `0x24` (=36, right after this header) |
| `0x1C` | 4 | `create_time` | u32 LE, DOS packed datetime |
| `0x20` | 4 | `modify_time` | u32 LE, DOS packed datetime |

### 1.2 `DirectoryBlock` (644 B: `4 + 128 + 128*4`), linked list

One block indexes up to 128 resource slots; `next_directory_block` (u32 LE,
file offset, `0` = last block) chains to the next.

| Offset | Size | Field |
|---|---|---|
| `+0` | 4 | `next_directory_block` (u32 LE, 0 = end of chain) |
| `+4` | 128 | `data_attributes[128]` (u8 each; `1` = slot unused) |
| `+132` | 512 | `entry_header_index[128]` (u32 LE each; file offset of that slot's `EntryHeader`, `0` = slot not present) |

**Confirmed**: walking this chain from `first_directory_block` on the real
file terminates after exactly **20 blocks** — identical to the count
ThirdEye's independent C++ parser reports for the same file.

### 1.3 `EntryHeader` (12 B) + resource data

Immediately followed by the resource's raw bytes.

| Offset | Size | Field |
|---|---|---|
| `+0` | 4 | `storage_time` (u32 LE) |
| `+4` | 4 | `data_attributes` (u32 LE) |
| `+8` | 4 | `data_size` (u32 LE) |

Resource slot ids are assigned sequentially by walking every directory
block's `entry_header_index[]` in order (stopping a block's scan at the
first `0` entry). **Confirmed**: this produces exactly **2449 entries** —
again identical to ThirdEye's independently-reported count.

> **Correction (2026-11):** "confirmed" above covers the walker counts (20
> blocks, 2449 entries) only; it was never tiling-checked. Summing the 36 B
> header + 20 x 644 B directory blocks + every indexed `12 + data_size` entry
> leaves **2,399,876 B (35.06%) of the file uncovered**, although the header's
> `lost_space` is `0`. (Contrast Dungeon Hack's `HACK.RES`/`OPEN.RES`, whose
> uncovered bytes equal `lost_space` exactly: 45,816 / 12,588.) Re-verified
> 2026-11-18 with a fresh parser: 20 / 2449 / 2,399,876 exactly. The audit
> found the gap as 5 runs, each right after a directory block, each walking
> cleanly as a chain of 12-byte entry headers (109 / 128 / 78 / 1 / 1 entries)
> and resembling older versions of the same slots (hypothesis; not examined
> further here). **Do not run raw byte-scan censuses over `EYE.RES`** (magic
> strings, palette signatures, etc.): they will hit these stale, unindexed
> copies. Tracked as `eotb3-eyeres-stale-region`.

### 1.4 Special tables 0–4 and the name dictionary

The first 5 slots (ids 0–4) in the first directory block are themselves
resources holding **AESOP dictionaries** rather than asset data:

| id | Contents |
|---|---|
| 0 | resource name → resource-id-as-decimal-string (**2444 entries, confirmed** — matches ThirdEye) |
| 1, 2 | secondary name tables (object/source-file names) |
| 3 | low-level runtime function catalog (135 entries per ThirdEye) |
| 4 | message ("SEND" vocabulary) names (407 entries per ThirdEye) |

**Dictionary blob format** (same shape for tables 0–4 and for a code
object's `<name>.EXPT`/`<name>.IMPT` export/import resources):

```
u16 bucket_count
bucket_count x u32 chain_offset      (relative to blob start; 0 = empty bucket)
```
Each non-zero chain is a run of length-prefixed strings, alternating
key/value, terminated by a zero-length entry:
```
repeat: u16 length (includes trailing NUL), then `length` bytes (last byte NUL)
until: u16 length == 0
```

**Verification**: parsing table 0 on the real `EYE.RES` and resolving every
name → id round-trips cleanly (e.g. `"WDDOOR1"` → 494, `"Wight"` → 226); the
resolved ids' `EntryHeader.data_size` values are all in-bounds and every
name we spot-checked against ThirdEye's `game_data.md` narrative (e.g. "376
SOP code objects... weapons/armor (axe, long sword, spellbook, holy
symbol)") is present in our own independently-parsed table 0.

Extractor: `scripts/extract_eotb3_res.py` → `public/assets/eotb3/dosvga/data/resources.json`
(all 2449 entries: id, name, size, offset, attributes).

---

## 2. `CPS` — Westwood indexed-bitmap format — confirmed

Used for `CHARGEN/CHARGEN.CPS` (title backdrop), `CHARGEN/CHARGENB.CPS`
(second backdrop), `CHARGEN/ITEMICN.CPS` (item icon sheet). A 320x200
full-screen indexed image, standard across Westwood's DOS catalogue (also
used by e.g. Dune II). Decoder: `scripts/eotb3lib/cps.py`.

### 2.1 File layout

| Offset | Size | Field | Notes |
|---|---|---|---|
| `0x00` | 2 | `fileSize` | u16 LE, byte count after this field |
| `0x02` | 2 | `compression` | u16 LE. `0` = raw, `4` = LCW/Format80 |
| `0x04` | 4 | `uncompressedSize` | u32 LE. `64000` in all 3 files (`320*200`) |
| `0x08` | 2 | `paletteSize` | u16 LE. `0` (no embedded palette) in all 3 files |
| `0x0A` | `paletteSize` | `palette` | present only if `paletteSize != 0` |
| — | rest | `data` | raw or LCW-compressed indexed pixels |

**Confirmed**: `fileSize` field matches actual file size minus 2 exactly for
all three files; `compression == 4` (LCW) in all three; decompressed output
length matches `uncompressedSize` exactly (`64000`) with **zero** truncation
or overflow across all three files.

### 2.2 LCW (Format80) decompression

Four command families dispatched on the top bits of each command byte:

| Pattern | Meaning |
|---|---|
| `0xxxxxxx <b1>` | short relative copy from output; `count = ((c>>4)&7)+3`, `offset = ((c&0x0F)<<8)\|b1` (1..4095 bytes back) |
| `10xxxxxx` | literal run of `c & 0x3F` bytes; `0x80` alone = end of stream |
| `11xxxxxx` (`c < 0xFE`) | medium copy from absolute output position (u16 LE follows); `count = (c&0x3F)+3` |
| `0xFE` | large fill: `u16 count`, `u8 colour` |
| `0xFF` | large copy from absolute output position: `u16 count`, `u16 pos` |

**Verification**: decoded `CHARGEN.CPS` renders as a clean, fully legible
"Character Generation" title screen (readable embossed title text, stone
UI-panel borders); `ITEMICN.CPS` renders as a clean grid of ~110 distinct,
individually-recognizable item icons (weapons, armour, potions, scrolls) with
**zero** visible corruption or misalignment. See
`public/assets/eotb3/dosvga/screens/chargen.png` and
`public/assets/eotb3/dosvga/sprites/item-icons.png`.

### 2.3 `ITEMICN.CPS` icon grid — confirmed

16x16-pixel cells, 20 columns (only the top ~6 rows are populated: content
occupies rows 0–95 of the 200-row canvas). Confirmed by overlaying a 16px
grid on the decoded sheet: every icon aligns cleanly inside its cell with no
bleed across a boundary, and `CHARGEN/ITEM.DAT`'s `pic` field (icon index)
never exceeds 111 — comfortably inside the 20x6=120-cell grid.

Extractor: `scripts/extract_eotb3_chargen.py` → `screens/chargen.png`,
`screens/chargen-b.png`, `sprites/item-icons.{png,json}`.

---

## 3. Palettes — confirmed

Two on-disk shapes, both confirmed against real files. Decoder:
`scripts/eotb3lib/palette.py`.

### 3.1 Raw palette (`CHARGEN/PALETTE.COL`, GFF `PAL` blocks, CPS-embedded)

`N * 3` bytes, no header — each byte a 6-bit (0..63) VGA DAC value.
`PALETTE.COL` is exactly 768 B = 256 colours. Scale to 8-bit: `v << 2`
(matches ThirdEye's `palette.cpp` exactly, including the resulting max
value of 252 rather than 255).

### 3.2 Resource palette (`EYE.RES` palette resources — e.g. `"Human paladin
palette"`)

26-byte header, then `numColours * 3` bytes of 6-bit RGB at offset 26:

| Offset | Size | Field |
|---|---|---|
| `+0` | 2 | `numColours` (u16 LE) |
| `+2` | 2 | `colorArrayOffset` (u16 LE) |
| `+4` | 2 | `fadeIndexArray00` (u16 LE) |
| `+6..25` | 20 | further fade-index-array offsets (not decoded) |
| `+26` | `numColours*3` | 6-bit RGB triples |

**Verified**: `"Human paladin palette"` resource decodes to `numColours=80`,
and applying it (via the VFX shape decoder, §4.2) to the `"Wight"` monster
bitmap resource produces a clean, correctly-shaped monster silhouette (see
§4.2) — i.e. the palette resource and a real bitmap resource decode
consistently against each other, not just internally.

Extractor output: `palettes/chargen.json` (256 colours, `PALETTE.COL`);
`palettes/<gff>-N.json` (per embedded GFF `PAL` block, see §5).

---

## 4. Bitmap sub-formats

Three distinct on-disk pixel encodings share the "AESOP bitmap" umbrella.
All three decode cleanly; none share a byte layout with each other beyond
loose family resemblance. Decoder: `scripts/eotb3lib/bitmap.py`.

### 4.1 "Old format" row/span RLE — confirmed

Used by GFF `BMP`/`BMA` cutscene frames (§5) and `CHARGEN/CHARPICS.BMP`
portraits (§4.3).

```
u16 fileSize-ish / unused
u16 unknown1
u16 numSubBitmaps          @ offset 4
u16 offsetTable[numSubBitmaps]   4-byte stride; only the first 2 bytes of
                                  each 4-byte slot is the sub-bitmap's file
                                  offset (offset table starts @ offset 6)
```
Per sub-bitmap, at its offset:
```
u16 width, u16 height
then a scanline stream:
    byte y                     (0xFF = end of image)
    repeat:
        u16 x_and_islast       (low 15 bits = x; bit 15 = "last span this row")
        u8  span_width         (pixel count for this span)
        (4th header byte unused by the decode)
        while span_width > 0:
            byte token          bit0 = mode (0 = copy literal bytes that
                                 follow, 1 = fill — next byte is the value,
                                 repeated); bits 1-7 = amount-1
        until span consumed; if not islast, loop for a new x/span; if
        islast, read the next byte as a new row's `y` (or 0xFF to end)
```

**Confirmed**: `INTRO.GFF`'s `BMP` frames decode to fully clean, professional
cutscene art (a lit night-time town street; a tavern interior with a seated
figure, candle, and window) — zero visible corruption across all 20 frames
tested. See `public/assets/eotb3/dosvga/screens/intro-bmp-*.png`.

`BMA` ("bitmap animation") uses the **exact same format**, just with many
sub-bitmaps in one blob — e.g. one `INTRO.GFF` `BMA` resource has
`numSubBitmaps = 66`, and every one of those 66 offsets decodes to a valid
320x200 frame. (An earlier draft of this doc/extractor assumed `BMA` frames
were chained end-to-end via a "next frame starts right after this one"
scheme with no directory — that was wrong; the directory is already there,
identical in shape to the single-image case.) Most animation frames are
near-empty (only a handful of non-background pixels) because they encode a
**delta** — e.g. a twinkling-stars overlay redrawn each tick over a static
background image that the sub-bitmap doesn't repaint. This is consistent
with how the "old format" scanline stream naturally represents a mostly-
unpainted frame (very few row/span tokens) and is the expected shape for
an animation-overlay asset, not a decode bug.

### 4.2 AESOP/16 "1.10" VFX shape table — confirmed

Every bitmap resource embedded directly in `EYE.RES` (monsters, items, UI
elements, decorations) uses this format.

```
4-byte version tag "1.10"
u32 shapeCount
shapeCount x 8-byte directory entries {u32 offset, u32 colour}
```
Each entry's `offset` points at a 24-byte per-shape header (only the first
4 bytes are decoded: `boundsy = height-1` @ +0, `boundsx = width-1` @ +2;
the remaining 20 bytes are unidentified), followed by a per-line token
stream:

| Marker | Meaning |
|---|---|
| `0` | end of line |
| `1 <n>` | skip `n` transparent pixels |
| even `>= 2` | run: `amount = marker>>1`, next byte = pixel value repeated `amount` times |
| odd `>= 3` | string: `amount = marker>>1`, then `amount` literal pixel bytes |

There is exactly one end-of-line marker per row, `height` rows total. Pixels
never explicitly touched by a token are transparent (tracked via a separate
mask array — palette index 0 is a real, paintable colour in this format, not
an implicit colour-key, matching ThirdEye's `decodeVFXShapeMasked` comment).

**Confirmed** at scale: scanning all 2449 `EYE.RES` resources for the `"1.10"`
tag found **312 bitmap resources / 3528 individual shapes**, every one
decoding without a single bounds/format error. Spot-rendered output is
unambiguous: the `"Wight"` resource (6 shapes, 80x88) renders as a
recognizable hunched-zombie silhouette; a full atlas batch shows doors (in
multiple open/closed animation states), free-standing statues, trees,
wall reliefs/tapestries, and small "postcard" vignette scene pictures — see
`public/assets/eotb3/dosvga/sprites/res/batch-*.png`.

**Bitmap↔palette resolution — confirmed mechanism, majority resolved.**
There is no on-disk cross-reference at all (no field in `EntryHeader`/table0
names a bitmap's palette) — but the runtime mechanism is fully recoverable
from ThirdEye's own source, and it is **not** a per-resource pairing: it's a
fixed set of 5 windows into the 256-colour VGA DAC, loaded by SOP bytecode
calling `set_palette(region, paletteResource)`
(`apps/thirdeye/runtime/graphics.cpp`, `kFirstColor[5] = {0x00, 0xB0, 0xC0,
0xE0, 0xB0}` — `PAL_FIXED`/`PAL_WALLS`/`PAL_M1`/`PAL_M2`/`PAL_OUT`):

| Region | DAC base | Width | Use |
|---|---|---|---|
| `PAL_FIXED` | `0x00` | 176 | shared, always resident (UI, items, common outlines) |
| `PAL_WALLS`/`PAL_OUT` | `0xB0` | 16 | one dungeon-theme's wall/decoration set (time-multiplexed with OUT) |
| `PAL_M1` | `0xC0` | 32 | monster render slot 1 |
| `PAL_M2` | `0xE0` | 32 | monster render slot 2 |

A VFX shape's stored pixel bytes are **raw DAC indices**, not resource-local
ones — so which window a bitmap needs is fully determined by its own
pixel-value range, no bytecode trace required. **Verified corpus-wide, zero
exceptions**: decoded the masked pixel range of all 312 bitmap resources —
every single one falls entirely inside exactly one window (never spans two
non-adjacent windows, never exceeds `0xFF`). Breakdown:

| Bucket | Count | Resolution |
|---|---|---|
| Fixed-only (max index < 176) | 160 | **confirmed** — renders correctly today with just the `"Fixed palette"` resource, no per-resource pairing needed |
| Region palette, name-matched + width-consistent | 105 | **confirmed** — see below |
| Region palette, name-matched but width/shape mismatch ("outtake" family — single shape, 70+ unique colours spanning multiple windows) | 19 | rendered, not confirmed — see "Still open" |
| Region palette, name-matched but neither of the above | 2 | open |
| Region palette, no name match at all | 26 | open — see "Still open" |

For the 105 confirmed pairs: normalize both the bitmap's name and every
`"<X> palette"`/`"<X> pal"` resource's name (strip "palette"/"pal", strip
non-alphanumerics), substring-match, then require the candidate's own
declared `numColours` header field to equal the target window's width
exactly (16 or 32). E.g. `"Wight"` (pixel range 192–223 → `PAL_M1`) ↔
`"Wight/Flar palette"` (`numColours=32`); `"Marble stairs down"` (pixel
range 10–189, spanning `PAL_FIXED`+`PAL_WALLS`) ↔ `"Marble palette"`
(`numColours=16`). Rendered output is unambiguous: `"Wight"` renders as a
recognizable undead humanoid with red eyes and dark tattered clothing;
`"Chimera"` renders as a lion/dragon/goat tri-head with bat wings in
correct AD&D-canon colouring (green lion eyes, red dragon head); `"Marble
stairs down"` renders as a coherent blue-grey marble stairwell corridor —
see `public/assets/eotb3/dosvga/sprites/res/batch-*.png`. Implementation:
`scripts/eotb3lib/palette_regions.py`; per-resource resolution tier +
matched palette name recorded in
`public/assets/eotb3/dosvga/data/eotb3-bitmap-palette-resolution.json`.
Extractor (`scripts/extract_eotb3_res.py`) now renders the 265 confirmed
(fixed-only + region-matched) resources in real colour and keeps the
neutral greyscale ramp only for the 47 still-unresolved ones.

**Still open** (47/312 bitmaps): the "outtake" family (single-shape,
full-scene story-art resources like `"Fflar outtake"`/`"Human paladin
outtake"`) pair unambiguously by name with an 80-colour palette resource,
but that resource's DAC placement isn't a clean contiguous window like the
32/16-colour cases — the exact base-offset formula for an 80-colour block
isn't nailed down. Separately, several `PAL_WALLS`-region bitmaps have no
name match to any of the 4 named 16-colour theme palettes (`Forest`/
`Mausoleum`/`Ruins`/`Marble palette`) — most visibly the `"Temple ..."`
decoration family (gold door, altar, lock, font, statue, ...), which almost
certainly **reuses** one of those 4 (thematically `"Marble palette"`,
matching EOB3's Temple of Lathander architecture) rather than needing a
5th palette — i.e. the walls/outdoor region appears to be a **per-dungeon-
area** palette shared across many differently-named bitmaps, not a strict
1:1 name pairing, and which area owns which of the 4 palettes isn't
resolved for every case. A couple of monster-family resources
(`"Death knight"`, `"Earth elemental"`, `"Shadow of Death"`) also have no
matching named palette at all — likely reusing another monster's M1/M2
slot at runtime rather than owning a dedicated palette resource.

### 4.3 `CHARGEN/CHARPICS.BMP` portrait directory — confirmed

```
u32 fileSize        (== actual file size)
u16 count
u16 tableEnd         (file offset where portrait 0's 4-byte sub-header starts)
u16 zero
u32 offsets[count-1]  (offsets[i] = start of portrait i+1's sub-header)
```
Each portrait: `u16 width-1, u16 height`, then the same scanline-RLE stream
as §4.1 (§4.1's row/span format, single image — no outer y/islast wrapper
needed beyond the per-row loop already in that format).

**Confirmed byte-exact**: `count = 90`, matching ThirdEye's independently-
reported portrait count for this exact file. All 90 portraits decode to
32x32 images; a contact sheet of the first 12 shows fully clean, individually
distinct fantasy character faces (wizard, dwarf, knight, ...) with zero
corruption. See `public/assets/eotb3/dosvga/sprites/portraits.png`.

Extractor: `scripts/extract_eotb3_chargen.py` (§4.3),
`scripts/extract_eotb3_gff.py` (§4.1/§5), `scripts/extract_eotb3_res.py` (§4.2).

---

## 5. `GFF`/"GFFI" — cinematic container — confirmed

`INTRO.GFF`, `DARK.GFF`, `FINALE.GFF`, `LICH.GFF` — cutscene asset bundles
for `CINE.EXE`, the separate cinematic player `AESOP.EXE` launches. Made by
Miles Design Inc (a "Copyright (C) 1991,1992 Miles Design..." string sits
right after the header). Parser: `scripts/eotb3lib/gffi.py`.

### 5.1 `GFFIHeader` (28 B)

| Offset | Size | Field |
|---|---|---|
| `+0` | 4 | `signature` = `"GFFI"` |
| `+4` | 2 | `unknown1` (`0` observed) |
| `+6` | 2 | `unknown2` (`3` observed) |
| `+8` | 4 | `header` (`0x1C` observed — offset where the copyright text starts) |
| `+12` | 4 | `directory_offset` |
| `+16` | 4 | `directory_size` |
| `+20` | 4 | `unknown3` (`0` observed) |
| `+24` | 4 | `unknown4` |

### 5.2 Directory, at `directory_offset`

```
GFFIDirectoryHeader (10 B):
    u32 unknown1          (8 observed)
    u32 directory_size     size of the tag-block area that follows (NOT
                            counting this 10-byte header) — distinct from
                            GFFIHeader's own directory_size field (the two
                            differ; **the trailer offset must use THIS one**,
                            not the header's — an early draft of the parser
                            used the wrong field and mis-located the trailer
                            by a few bytes on every file)
    u16 number_of_tags
```
Then `number_of_tags` tagged blocks back to back:
```
GFFIBlockHeader (8 B): char tag[4]; u32 number_of_elements
    number_of_elements x GFFIBlock (12 B): u32 unique; u32 offset; u32 size
```
Directory ends with a `u16` trailer that must be `0`, at
`directory_offset + (inner) directory_size`.

**Confirmed**: parses cleanly on all 4 files with the trailer check passing;
tag inventory is sane and consistent across files: `PAL` (0–2 per file),
`BMP` (0–20), `BMA` (2–6), `ACF`, `MERR` (constant 27 across every file —
almost certainly a shared error-message table), `CSEQ`/`PSEQ`/`FSEQ`/`LSEQ`
(sequencing data, sizes scale with cutscene complexity), `ADV` (4 entries,
byte-identical in size to the top-level `.ADV` Miles AIL sound-driver files
— confirmed **not** unique game content, just bundled driver copies).

`DARK.GFF` and `LICH.GFF` have **no** `PAL` tag at all; `screens/dark-bmp-*.png`
and any `LICH.GFF`-sourced sprites fall back to the `CHARGEN/PALETTE.COL`
global palette. That render looks plausible (readable dialogue-scene art,
a green-hued robed antagonist) but is **not independently colour-verified**
for those two files — flagged `rendered`, not `confirmed`, for palette
accuracy specifically (the pixel/shape decode itself is confirmed).

**Investigated further, still open — no oracle available.** ThirdEye's own
cutscene sequencer (`apps/thirdeye/resources/gffi.cpp` `getSequence()`)
**only hand-codes `INTRO.GFF`**'s playback (`if (filename == "INTRO.GFF")`,
the one branch in the whole function) — `DARK.GFF`/`LICH.GFF`/`FINALE.GFF`
aren't handled at all, so ThirdEye provides zero ground truth for this
question (worth recording so a future pass doesn't re-check ThirdEye
expecting an answer). Two structural checks against the fallback
hypothesis:
- **Pixel-usage-profile comparison across all 4 GFF files**: `INTRO.GFF`
  and `FINALE.GFF` (both *have* an embedded `PAL`) use BMP/BMA pixel
  indices spanning nearly the whole 0–255 range with ~170–190 distinct
  values each — a self-contained, wide-gamut custom palette, not the
  narrow AESOP DAC-region scheme from §4.2. `DARK.GFF`'s own BMP frames
  (0–246, 179 distinct values) have the **same shape** — evidence
  `DARK.GFF` originally needed its own dedicated ~256-colour palette (a
  missing/stripped `PAL` block), not a scheme where borrowing an unrelated
  screen's active palette would be structurally sound. `LICH.GFF` is
  different again: it has **no `BMP` tag at all** (only `BMA` —
  animation), and a narrower pixel range (max 152, 116 distinct values) —
  consistent with it being a short effect/animation composited over
  whatever's already on screen (plausibly `DARK.GFF`'s own scene) rather
  than needing a full palette of its own, though this is not confirmed.
- **Cross-file palette sharing ruled out**: compared `INTRO.GFF`'s 2
  embedded `PAL` blocks against `FINALE.GFF`'s — only ~100/256 (39%)
  entries match (concentrated in the low, standard-VGA-ramp indices), and
  `INTRO.GFF`'s own two `PAL` blocks differ from *each other*. There is no
  single shared "cutscene palette" across the GFF family to substitute for
  `CHARGEN/PALETTE.COL`.

`CHARGEN/PALETTE.COL` remains the best available fallback (checked
directly: it's a non-degenerate, varied 256-colour palette across its full
index range, not padding) but is unverified. No further path is available
without either the missing original palette data or running the actual
`CINE.EXE` cutscene player (a separate DOS binary from `AESOP.EXE`, not
covered by any tooling in this project) to a specific late-game trigger and
comparing colours by eye — out of proportion for this item; recorded as
still open rather than pursued further.

Extractor: `scripts/extract_eotb3_gff.py`.

---

## 6. `CHARGEN/ITEM.DAT` + `CHARGEN/ITEMTYPE.DAT` — confirmed

Decoder: `scripts/eotb3lib/itemdat.py`.

### 6.1 `ITEM.DAT` — 10385 B, 434 items + 123 names — confirmed

```
u16 numItems              (434)
434 x 14-byte item records
u16 numNames               (123)
123 x 35-byte NUL-padded name strings
```
`2 + 434*14 + 2 + 123*35 = 10385` — **verified**: parsed `consumedBytes ==
totalBytes` exactly.

This is the **same 14-byte-record EOB1 format** documented in
`docs/eotb/amiga/eotb-item-dat-spec.md` (ModdingWiki) — confirmed
field-for-field identical, and the decoded name table (`"Mouse Pointer"`,
`"Leather armor"`, `"Robe"`, `"Cleric Holy symbol"`, ...) matches ThirdEye's
independently-produced dump of the same file exactly.

| off | size | field |
|---|---|---|
| `+0` | u8 | `unid` — name-string index when unidentified |
| `+1` | u8 | `id` — name-string index when identified |
| `+2` | u8 | `bits` — `0x80` glow-magic, `0x40` identified, `0x20` cursed, `0x08` life-drain |
| `+3` | u8 | `pic` — inventory icon index into `ITEMICN.CPS`'s grid (§2.3) |
| `+4` | u8 | `type` — index into `ITEMTYPE.DAT` (§6.2) |
| `+5` | u8 | `subpos` — placement (floor/wall dir 0..7, inventory slot 0..26, container compartment 8) |
| `+6` | i16 | `pos` — `x + y*32` on the dungeon level; `<=0` = consumed/carried |
| `+8` | i16 | `next` — next item id in chain (`-1` = tail) |
| `+10` | i16 | `prev` — previous item id (`-1` = head) |
| `+12` | u8 | `level` — dungeon level the item lives on |
| `+13` | i8 | `value` — type-dependent bonus/charge/key-kind byte |

### 6.2 `ITEMTYPE.DAT` — 1026 B, 64 type templates — confirmed (ThirdEye/ScummVM layout; earlier "2-byte correction" retracted)

```
u16 count                      = 64     (2 + 64*16 = 1026 = file size)
count x 16-byte type records, starting at file offset 2
```

`CHARGEN/ITEM.DAT` and `CHARGEN/ITEMTYPE.DAT` are **md5-identical to EOB2's**
`data/eotb2/dosvga/ITEM.DAT` / `ITEMTYPE.DAT` (probably shipped for party
import); the EOB2 spec applies verbatim. No `ITEMTYPE.DAT` exists in
`data/dungeonhack`, so nothing here applies to Dungeon Hack.

> **Correction (2026-11):** the previous text of this section claimed ThirdEye's
> record offsets were "each 2 bytes later" than documented, with "no count
> header" and a trailing `u16 = 0x0004`. That was a framing error: the first
> `u16` is the record **count** (64), so records start at file offset 2, and the
> "trailer" `0x0004` is the last record's `extraProperties` (record-relative
> +14). Decoding from offset 0 made the values come out right but every label
> wrong (`mask_A` = the previous record's `extraProperties`, for record 0 the
> count; `field3` = `handFlags`; `flag_x` = `requiredHands`). ThirdEye and
> ScummVM (`engines/kyra/engine/items_eob.cpp:109-121`) were right as written.
> The 27-named-type PHB cross-check (AC, class mask, dice) still holds: it is
> the same bytes, now correctly labelled.

| off (record-relative) | size | field | notes |
|---|---|---|---|
| `+0` | u16 | `invFlags` | inventory/equip-slot flags |
| `+2` | u16 | `handFlags` | hand/placement flags |
| `+4` | i8 | `armorClass` | signed. banded -6, chainmail -5, platemail -7, scalemail -4, helmet/leather/shield -1/-2, 0 for weapons |
| `+5` | u8 | `allowedClasses` | bit0 Fighter, bit1 Mage, bit2 Cleric, bit3 Thief, bit4 Paladin, bit5 Ranger. lock picks=0x08, spellbook=0x02, holy symbol=0x14, staff/rations/boots/robe/ring/bracers=0x3f |
| `+6` | u8 | `requiredHands` | 0..2 |
| `+7` | u8 | `dmgNumDiceS` | small-target dice count |
| `+8` | u8 | `dmgNumPipsS` | axe=8 (1d8), shortsword=6, dagger=4 - PHB exact |
| `+9` | i8 | `dmgIncS` | mace/flail=+1 |
| `+10` | u8 | `dmgNumDiceL` | large-target dice count |
| `+11` | u8 | `dmgNumPipsL` | axe=10, longsword=12, shortsword=8 - PHB exact |
| `+12` | i8 | `dmgIncL` | |
| `+13` | u8 | `unk1` | 0 in every record |
| `+14` | u16 | `extraProperties` | per-type extra flags; last record = 0x0004 |

Verification: record 0 at file offset 2 = `08 00 08 00 00 39 01 01 08 00 01 0a 00 00 01 00`
decodes to a 1d8/1d10 one-hand weapon; the 27-named-type PHB table matches as
before (26/27 on class mask, `shield` 0x3d vs ThirdEye 0x35 left open).
Layout source: ScummVM `items_eob.cpp:109-121`.

Extractor: `scripts/extract_eotb3_chargen.py` → `data/item.json`, `data/itemtype.json`.

---

## 7. `CHARGEN/FONT6.FNT` + `CHARGEN/FONT8.FNT` — confirmed

Bit-packed 8-column bitmap fonts. Decoder: `scripts/eotb3lib/font.py`.

```
u16 fileSize - 2                (sanity-check value)
u16 offsets[128]                one per ASCII 0..127, file-relative
u8  glyphData[]                 8-column bitmap rows, 1 byte/row, bit 7 =
                                 leftmost pixel
```
Glyph height for character `i` = `offsets[i+1] - offsets[i]` (or
`fileSize - offsets[i]` for `i == 127`); width is fixed at 8px.
`FONT6.FNT` glyphs are 6 rows tall, `FONT8.FNT` glyphs are 8 rows tall —
consistent with the filenames, but a consequence of the offset deltas, not
a declared field.

**Confirmed**: `sizeCheck` field matches `filesize - 2` exactly for both
files; rendered glyph atlas for `FONT8.FNT` is a fully legible, correctly-
spaced printable ASCII set (verified by eye against the standard ASCII
table, `!"#$%&'()*+,-./0123456789...ABCDEFGHIJKLMNOPQRSTUVWXYZ...abcdefg...`).

Extractor: `scripts/extract_eotb3_chargen.py` → `sprites/font6.{png,json}`,
`sprites/font8.{png,json}`.

---

## 8. `SAVEGAME/` — spot-verified against ThirdEye, not independently re-derived

ThirdEye's `docs/eob3_savegame_format.md` documents this format exhaustively
(header, per-character 627-byte records, item-object CDESC stream, and
`LVLnn.TMP`'s variable-length level-object records) from its own RE pass —
not re-derived from scratch here. Two targeted spot-checks against our own
`data/eotb3/dosvga/SAVEGAME/` files, independent of ThirdEye's bundled save,
confirm the documented offsets hold on **our** data too:

- **`ITEMS_00.BIN`** (20495 B): bytes `252..255` (party X, Y, facing,
  dungeon) read `7, 24, 1, 3` — this is a *different* save than ThirdEye's
  documented "Quick Start Party" example (our character names at the
  documented `+155` offset from the first two 627-byte character records
  are `"THELMA"` / `"LOUISE"`, not `"Sir Mikeal"` / `"Stonebeard"") — yet the
  position fields land exactly where documented, confirming the offset
  table generalizes across different save content, not just the one file
  ThirdEye analyzed.
- **`LVL03_00.BIN`** (13436 B): applying ThirdEye's documented level-object
  scan heuristic (an object record starts wherever `id@+1` falls in
  1000–4999 **and** `class@+3` falls in 1300–2450) finds 350 candidate
  record starts — a plausible object count for a populated dungeon level,
  consistent with ThirdEye's own report of "LVL01 loads 231 objects."

No extractor was written for `SAVEGAME/` this pass — it's player save state,
not a fixed game asset (see `game-re-lessons/save-file-not-asset.md`), and
ThirdEye's existing documentation already covers it well. Flagged **open**
below only in the sense that this project hasn't independently re-derived
or extracted it; the format itself is not in doubt.

---

## 9. `EYE.RES` non-bitmap resource types — sounds/maps/strings confirmed, rest classified

`EYE.RES`'s own container carries **no type tag** — `EntryHeader.data_
attributes` (u32, observed values 0/16/32/33) doesn't correlate with
content class, and AESOP resolves a resource's meaning purely by which VM
function it's handed to (`draw_bitmap`, `set_palette`, `play_sound`, ...),
never by an on-disk marker. `scripts/eotb3lib/classify.py` classifies every
one of the 2449 entries by a structural/statistical fingerprint of its own
bytes; `scripts/extract_eotb3_res.py` extracts the 3 newly-decoded asset
types this pass adds. Corpus-wide tally (also in `resources.json`'s
`typeCounts`):

| Type | Count | Status |
|---|---|---|
| `vfx_bitmap` | 312 | confirmed, see §4.2 |
| `sop_dict` | 758 | AESOP dictionary blobs (special tables 0–4, `<name>.IMPT`/`.EXPT` export/import tables) — code linkage, not asset data, see §1.4 |
| `string` | 749 | **confirmed, newly extracted** — see below |
| `unknown` | 379 | not asset data — see below |
| `pcm_sound` | 116 | **confirmed, newly extracted** — see below |
| `iff_cue` | 66 | structurally identified, not decoded — see below |
| `palette` | 55 | confirmed, see §3.2 |
| `map32x32` | 14 | **confirmed, newly extracted** — see below |

### 9.1 Strings — confirmed

749 resources hold a flat `"S:"` + text + trailing NUL, no other structure
(e.g. `"S:Yes\0"`, `"S:HP\0"`, `"S:\nPlease enter the requested word from
your Eye of the Beholder III Rule Book.\n\nPage #%d, line #%d, word
#%d\0"` — the manual-lookup copy-protection prompt). These are UI/menu
labels, combat log tokens, and code-wheel/manual-page copy-protection
strings; resource names double as internal IDs (`"cp2"` → `"S:guard-
captain\0"`, part of the copy-protection word table). **Confirmed**: 100%
of the 749 `string`-classified resources parse cleanly under this rule
(fixed 2-byte prefix + NUL-terminated), and the decoded content reads as
grammatical English UI copy throughout a random sample of 60+ entries with
zero garbled results.

Extractor output: `data/eotb3-strings.json` (flat `name -> text` map, `"S:"`
prefix and trailing NUL stripped).

### 9.2 Dungeon-level maps (`map32x32`) — confirmed

Exactly 1024 bytes (32×32, one byte per cell), a dominant byte value
(usually `0xFF`). Matches ThirdEye's own runtime layout exactly: `apps/
thirdeye/automap.cpp` reads a live "dungeon" class instance's `B:lvlmap@0..
1023` as a 32×32 wall-type grid where `0xFF` = floor and any other value
blocks passage (`isMapWall()`). **Confirmed**: exactly **14** resources
match, one per dungeon level (`"Mausoleum 1/2"`, `"Graveyard"`, `"Forest
Trail"`, `"Guild Hall Quarter"`, `"Mages' Guild 1-4"`, `"Temple Quarter"`,
`"Temple of Lathander 1-4"`) — byte-exact match to ThirdEye's own `kLevels
= 15` constant (`0` unused + **14** real levels). Rendered as a floor/wall
contact sheet (`0xFF` → parchment cream, else → grey), every level shows a
coherent maze of rooms and corridors with no visible corruption — see
`public/assets/eotb3/dosvga/textures/maps.png`. Cell values other than
`0xFF` (wall/feature sub-type) are not decoded this pass.

Extractor output: `data/eotb3-maps.json` (raw 32×32 grids, one per level),
`textures/maps.{png,json}` (rendered contact sheet).

### 9.3 Sounds (`pcm_sound`) — confirmed

Headerless raw byte streams whose value histogram is a bell curve centred
near 128 — the silence level for 8-bit unsigned PCM. **Confirmed** against
ThirdEye's `apps/thirdeye/sound/sound.cpp`: `#define SOUND_RATE 8000` and
`alBufferData(source.bufferId, AL_FORMAT_MONO8, ..., SOUND_RATE)` — 8-bit
unsigned mono, 8000 Hz, no header, matching the observed byte-value shape
exactly (peak at/near 128 for every one of the 116 classified resources,
names like `"BOWTWANG"`, `"BIRD2"`, `"13SLING"`, `"ARMOR7M"` read as sound-
effect names on inspection).

Extractor output: `audio/<name>.wav` (wrapped in a standard WAV container
via the new `bclib.write_wav` helper — playable directly in-browser),
`data/eotb3-sounds.json` (manifest).

### 9.4 `iff_cue` — structurally identified, not decoded

66 resources (`CUE1`-`CUE9` + `A`/`P` variants, `AVON`, `AVPC`, `CHGE`/
`CHGEA`/`CHGEP`, `FLAPC`, ...) begin with an EA-IFF-85 `FORM....XDIR`
wrapper: `FORM` + BE u32 (constant `14` across every instance — doesn't
reflect real payload size, so likely a fixed sub-header template rather
than a true top-level FORM length) + `"XDIR"` + an `INFO` chunk (2 B) +
a `CAT ` chunk holding the actual variable-size payload. Names and sizing
(paired `<name>`/`<name>A`/`<name>P` triples of decreasing size, e.g.
`CUE1`/`CUE1A`/`CUE1P` = 1268/1054/490 B) strongly suggest in-engine
"outtake"/dialogue cue bundles analogous to GFF's already-deferred `ACF`/
`*SEQ` cutscene-sequencing tag blocks (same rationale: playback/timing
data, not renderable/playable asset content) — the inner `CAT ` payload
wasn't decoded this pass. Not extracted; classification only.

### 9.5 `unknown` (379 resources) — predominantly AESOP class objects, not asset data

Checked this bucket specifically against `generic-bucket-hides-real-
content.md` (a large residual "unknown" bucket after a classifier pass is
a red flag for real content the classifier missed) before accepting it.
The largest entries by size are named `"camp"` (15690 B), `"PC"` (13129 B),
`"spell"` (12922 B), `"kernel"` (12871 B), `"NPC"` (9734 B), `"dungeon"`
(5085 B) — these are exactly the AESOP class names ThirdEye's own C++
source references directly as class IDs (`kKernelCls = 1382`, `kDungeonCls
= 1381` in `automap.cpp`). The bulk of the remainder are weapon/item-type
class names matching `ITEMTYPE.DAT` exactly (`"axe"`, `"long sword"`,
`"dagger"`, ...) and per-level scripting objects (`"mauslvl2"`,
`"templvl1"`, `"magelvl3"`, ...). These are **SOP class objects without a
`.IMPT`/`.EXPT` suffix** (so they don't match the `sop_dict` classifier,
but they're the same category: AESOP bytecode/game logic) — confirms the
bucket isn't hiding overlooked asset content, it's the code side of the
engine, same scope as the already out-of-scope AESOP bytecode item. Three
small exceptions remain genuinely unidentified: `"8x8 font"` (6200 B),
`"6x8 font"` (3866 B), `"Ornate font"` (5536 B) — checked against the
confirmed `CHARGEN/FONT6.FNT`/`FONT8.FNT` layout (§7) and don't match (a
constant `11826`-ish size-check field appears regardless of the resource's
actual size, ruling that reading out) — a different, undecoded font-like
structure, low priority given two font families are already confirmed.

Extractor: `scripts/extract_eotb3_res.py` (§9.1–9.3); classifier:
`scripts/eotb3lib/classify.py`.

---

## 10. First-person dungeon-view rendering — mechanism identified, exact per-tier resource dispatch not yet reversed

Investigated 2026-08-16 in response to "does EOB3 have a walker yet" — it
doesn't, and this section is why, precisely (previously the gap was recorded
only implicitly via the absence of a `tools/eotb3/` directory, no dedicated
writeup existed).

**The wall/floor topology is already fully decoded** — §9.2's `map32x32`
resources are the complete static maze for all 14 levels, byte-exact against
ThirdEye's own `automap.cpp` `isMapWall()`. What's missing is the
**first-person compositor**: which of the 312 confirmed VFX bitmap resources
(§4.2) gets drawn where, for a given party position/facing/nearby-wall-type
combination.

**Confirmed mechanism** (`docs/3d_renderer_feasibility.md` — a forward-
looking ThirdEye design doc, but its description of the *existing* game
mechanism, as opposed to its own proposed 3D replacement, is written as
settled fact and is corroborated by real code below): the dungeon view is a
fixed 176×121 pixel sub-rect of the 320×200 screen. Each frame, the SOP (the
game's own AESOP bytecode, not ThirdEye's native C++) renders a **fixed
22-square viewshed at 5 depth tiers** (near→far) by calling a generic native
`draw_bitmap(page, table, number, x, y, scale, flip, fade_table, fade_level)`
primitive (real signature, confirmed in `apps/thirdeye/runtime/graphics.cpp`)
once per visible piece — walls/floor/ceiling as the base tiers, monsters/
items/doors/decorations as billboards drawn into the same tiers, using the
call's own `scale`/`flip` arguments for depth-scaling and left/right
mirroring.

**This refutes the Gold-Box/Bard's-Tale "static picture lookup" hypothesis**
`docs/walker-map-format-future-decision.md` raised for simpler pre-DM-era
engines — EOB3 IS a real tile/depth compositor, architecturally closer to the
slot-table family (Black Crypt/Wizardry 6/EOB1/EOB2/Lands of Lore all
composite discrete pieces per depth/lateral slot) than to a single-picture
lookup. The `"Marble stairs down"`-style "coherent corridor" VFX bitmaps
noted in §4.2 are consistent with this too — they're plausibly one depth
tier's floor/wall piece for a themed area, not a full pre-rendered scene.

**The real obstacle, and why this repo doesn't have an EOB3 walker yet**:
unlike every other game in this project's corpus, **the per-tier "which
piece for which wall type" dispatch table is not in native/disassemblable
code at all** — it lives entirely in interpreted AESOP/16 bytecode. Confirmed
directly: `apps/thirdeye/runtime/eye.cpp`'s `resume_level` handler comment
states plainly that once level data loads, "the area class then calls
`set_palette(1, walls), set_palette(2, M1), set_palette(3, M2)` directly from
bytecode. No C++-side palette enumeration needed" — the SOP owns this
decision-making, ThirdEye's C++ is a thin generic-primitive layer underneath
it (object system, event queue, and native `draw_bitmap`/`set_palette`/
`text_*`/window calls — see `architecture.md`'s "Runtime hook" section for
the full native-function inventory). This means EOB1/2's approach (disassemble
the executable's wall-dispatch routine, find literal baseIndex constants) has
**no equivalent target to disassemble** for EOB3 — the closest analog is the
"dungeon"/"area" SOP class objects themselves (already located in this repo's
own `EYE.RES` classification pass, §9.5 — `"dungeon"` 5085 B, plus per-area
objects like `"mauslvl2"`/`"templvl1"`), which are AESOP bytecode, not native
code.

**Concrete next step, narrower than the existing "AESOP bytecode is out of
scope" deferral**: decompiling the *specific* dungeon-view-draw message
handler(s) of the `"dungeon"`/area-class SOP objects (via `daesop`, ThirdEye's
own AESOP/16 disassembler — a complete, working tool per its own
`architecture.md`, ported from Mirek Luza's original DAESOP 0.85) is a
narrow, bounded target — one or two class objects' one or two methods, not
the full 376-object codebase the existing `eotb3-aesop-bytecode` TODO row
correctly deferred as out of scope for a general asset-extraction pass. This
repo doesn't have `daesop` (or an equivalent AESOP/16 decompiler) available
locally; building or porting one is real, separate follow-on work, not
attempted this pass.

**Bonus finding from the same dig — a real evidence-based hypothesis for the
open `eotb3-bitmap-palette` "outtake" 80-colour question** (§4.2): confirmed
`set_palette`'s real implementation (`runtime/graphics.cpp`) is `first =
kFirstColor[region]; setPaletteRange(resource, first)` — it writes the
resource's own declared `numColours` count of entries starting at the
region's DAC base, with **no separate per-region width ceiling enforced in
code**. So the "outtake" family's 80-colour palettes aren't a structurally
special case needing a new placement formula — they almost certainly call
`set_palette` with **region 0** (`PAL_FIXED`, base `0x00`, 176 colours wide —
the only one of the 5 regions with enough headroom for an 80-colour write
without colliding with the other regions), temporarily overwriting the
shared/UI palette range for the duration of displaying that one full-screen
story-art picture (plausible since nothing else needs to share the DAC while
an outtake is on screen — no dungeon view, no HUD). **Not confirmed** — this
is reasoned from the mechanism, not from observing the actual SOP call site's
literal region argument — but it's a concrete, testable hypothesis (render
the 19 outtake bitmaps with DAC base 0 instead of the current unresolved
placement and check for a clean, non-garbled result) that didn't exist
before this pass.


> **Correction (2026-11-21):** the "decompile via daesop" next step is done, and no dispatch table needed hand-reversing: the class bytecode is run as-is. See 10.1.

### 10.1 Walker: the view mechanism, confirmed (2026-11-21)

Built `daesop` from ThirdEye (`apps/daesop`, g++ one-liner) and read `-j dungeon`. **confirmed** from the disassembly and by running it (`tools/aesop/vm.ts`, `tools/eotb3/engine.ts`, test `tools/walker/__tests__/games-eotb3.test.ts`):

- Frame = kernel `draw view`: `dungeon` (class 1381, obj 2001) `init viewspace`(x,y,fdir) -> `draw floor` -> `draw walls` -> `draw objects`(0). Party x/y/fdir/lvl live in `kernel` (obj 0) statics @243/244/245/246.
- `draw floor` = `draw_bitmap(view, wallset, 18, 0,0)`: shape 18 of the wall set is the 176x120 backdrop. `wallset` (dungeon static L@7168) is a bitmap resource id set by the area class's `enter level` (msg 256): e.g. mauslvl1 -> 253 "Mausoleum walls", plus `set_palette(1..3, ...)`.
- `draw walls`: 25 slots (dx,dy tables per facing, `table270/374`, 4x26); cell = `lvlmap[y*32+x]` (0xFF = open, 0/1 = the two wall variants); shape = `table170[type*26+slot]` (0..18), x = `table66[slot]`, y = `table14[slot]`, mirror = `table118[slot]` (shapes 15/14/17 map to 8/13/16 mirrored). `draw_bitmap(page, table, number, x, y, scale, flip, fade_tbl, fade_lvl)`; flip bit0 = X.
- `draw objects`: per view cell (3 planes of 32x32 words in `lvlobj`: features, items, monsters) sends `draw`(30) down the `W:next` chain. `features.draw` calls the subclass `report`(18) (arg 4 = bitmap resource id, arg 1 = flags) and `render`(112); shapes use the same 0..18 wall layout, `doors.render` adds `18*state`.
- Level objects: `SAVEGAME/LVLnn.TMP` = SF_BIN stream `0x1A` then `{u16 slot, u32 class, u16 size}` + raw statics (layout re-derived from the game in 10.3); LVL01 = 231 objects, LVL03 = 331. Statics layout entities: place@0 (y*32+x), x@2, y@3, lvl@4, region@5, next@6, prev@8; the class chain follows (features `decflags`).
- Move rule (kernel `step`, natives step_X/step_Y, INTERP.EXE 0x17890/0x17930, see 10.3): N=-y, E=+x, wrap 32; blocked iff `dungeon.impedance`(95)(mover=kernel,x,y) < 0 (-1 wall, -2 special event, no move). Verified: impedance blocks 100% of non-0xFF cells on level 1.
- Palette: Fixed palette (id 335) at DAC 0, then `set_palette` bases `{0,0xB0,0xC0,0xE0,0xB0}`.

Exports: `scripts/extract_eotb3_walker.py` -> `public/assets/eotb3/dosvga/data/walker/` (classes, levels, palettes, raw VFX). Frames: `npx tsx tools/eotb3/render-frames.ts` -> `build/cache/eotb3/walker-frames/`.

**Not done / hypotheses:** monsters and floor items (TODO eotb3-walker-monsters-items); doors do not open (runtime `notify` stubbed); object state is the shipped quick-start save (a mid-game state, not a fresh start); level-11..14 (Temple of Lathander) use "Mausoleum walls" because the area scripts say so (not independently checked); `rnd`, `dice`, `notify`, `cancel`, `load_sound_block`, `load_resource` are stubbed (`Eotb3Engine.stubbed`).

**Dungeon Hack transfer:** the VM (`tools/aesop/vm.ts`) and the class/extern/handler export (`extract_eotb3_walker.py`'s `parse_class`) are engine-level and apply unchanged to `HACK.RES` (same AESOP/16; ThirdEye uses `kFirstColorDH` DAC bases and an `assign_window` offscreen-page path instead). The dungeon draw handlers, tables and wall-shape numbering are EOB3-specific; DH's generated maze needs its own handlers (see `docs/dungeonhack/`, ThirdEye `dh_maze.cpp`).

### 10.2 VM provenance change (2026-11-22)

`tools/aesop/vm.ts` was first written (commit `d040a3c`) as a declared TypeScript port of ThirdEye's GPLv3 VM. crawl's convention is original code, not ports of copyleft code, so it was **rewritten clean-room** and the port removed. The new file is original; its header cites the sources below.

- **Source of the opcode semantics:** the AESOP/32 compiler (`DEV/SOPCOMP.C`) and manual that John Miles released into the public domain in 2009 (VOGONS t=20601, `aesop32.zip`; Miles: "I own the copyright to the AESOP package itself, and as far as I'm concerned, it can be considered public-domain"). The code generator shows each opcode's stack discipline (`SOP_emit_array_index`, `SOP_fn_var_reference`, `SOP_compile_send/pass/call/index`, `SOP_expr_or/and/cond`, `SOP_switch_statement`, `SOP_var_declaration`, `SOP_message_statement`). Opcode numbering and operand sizes: DAESOP 0.85's `abc_list.def` (Mirek Luza, public domain).
- **Not used:** the `RT.ASM` / `RTOBJECT.C` ... runtime sources in `runtime.zip`. Miles wrote that he removed the runtime from the public-domain release because parts of it belong to SSI's corporate heirs; those files carry only a "Copyright (C) 1992 Miles Design, Inc." header, so their status is unclear and they were not read. ThirdEye was neither opened nor read for this rewrite.
- **AESOP/16 vs AESOP/32** (derived from the game's own bytecode, `EYE.RES` class resources): the 88 opcodes are the same set and numbering (`abc_list.def` = `SOPCOMP.C` enum order; a linear sweep of all 376 EOB3 classes decodes with no unknown opcode). Handler headers are a u16 `auto_size`; parameters are compiled at offsets 0, -4, -8 ... and autos at positive end-offsets from 2 (THIS = 2-byte auto at 2); the 14-byte code header and absolute branch/handler offsets match what the VM reads. The extern table maps an operand to (tag, exporting class).
- **Settled by behaviour, not by the compiler:** `SOLE` (`@n`) = "entry n in use? n : -1" (the dungeon `zap`-style loops test `@i != -1`); `SXAS` pops the array index into a register used by the following `LX*A`/`SX*A`; byte/word/long loads are all **sign-extended** (manual, language note 1: all three types are signed; the NPC `draw` handler's `while (obj != -1)` over a `0xFFFF` word chain never terminates with zero-extension); sending to an absent object or an unhandled message returns 0.
- **Parity vs the previous (ported) VM, used only as a black-box output oracle:** 14 levels x 1024 cells x 4 facings = **57,344 poses, 0 differences** in the per-pose hash of the full `draw_bitmap` list plus the 176x120 composite; also identical per level: wallset, object count, the 256-entry DAC, `dungeon.impedance` of all 1,024 cells, every cell's object-class chain, and the stubbed-runtime-call counts (so even the number of `notify`/`dice`/`cancel` calls made during level load and placement is equal). Null controls (each makes the walker diverge): `SUB` operands swapped (23,541 of 35,832 sampled poses differ), `BAND` -> `BOR` (19,110 differ), `AIS` shift +1 (VM throws). Script: scratch `oracle.ts` (not committed; the committed regression is `tools/walker/__tests__/games-eotb3.test.ts`).
- Not covered by that oracle: opcodes the dungeon-view classes never execute (the other 300+ classes: combat, spells, AI) are implemented from the compiler's emission pattern only and have not been run; `DIV`/`MOD` by zero return 0, `SHR` is logical, `EXP` is integer repeated multiplication (hypotheses).

---

### 10.3 Provenance change: step tables, palette regions and the LVLnn.TMP loader (2026-11-22)

The walker's step tables, region first-colours and `LVLnn.TMP` loader were first taken from ThirdEye (GPLv3). They are now derived from the game's own `INTERP.EXE` (DOS/4GW LE; object 1 = code at vaddr 0x10000 = file+0x9400, object 2 = data at vaddr 0x30000 = file+0x24400) and from the data files, with committed from-bytes checks in `scripts/verify_eotb3_step_tables.py` (all pass, plus null controls). ThirdEye's `lvl_tmp.cpp` was not opened and the old loader body was not read for the rewrite. **confirmed**

- **step_X / step_Y** (same natives as Dungeon Hack's seg 0f36): `INTERP.EXE` vaddr 0x17890 (X) and 0x17930 (Y). Signature `(v, fdir, mtype, dist)`; `dist==0` returns `v`; mtype 7/8/9 are composite diagonal steps (cmp 7/9/8 at 0x178ab/0x178c6/0x178e7); otherwise `(v + s8(table[(mtype<<2)+fdir]) * dist) & 31` (`imul byte [ebx+0x1196]`, `and cl,0x1f` at 0x1791f). X indexes the signed-byte table at vaddr 0x31196 (file+0x25596), Y the same table at 0x311ae (`+0x18`), so the Y rows overlap the tail of the X rows (the same overlapped layout Dungeon Hack's `stepAxis` documents). Rows are 4 bytes (fdir N,E,S,W): mtype 2 forward `0,1,0,-1` (X) / `-1,0,1,0` (Y); 4 strafe-left, 5 back, 6 strafe-right follow. `DX`/`DY` in `tools/walker/games-eotb3.ts` equal the natives' result for mtype 2/4/5/6, 16/16 per axis (null control: table read one byte late fails).
- **Palette region first colours** `{0x00,0xB0,0xC0,0xE0,0xB0}`: u16[5] at vaddr 0x30fb8 (file+0x253b8), read by the palette routine at 0x16884 (`mov di, word [eax*2+0xfb8]`) and byte-wise at 0x16a04. `FIRST_COLOR` in `tools/eotb3/engine.ts` matches (5/5).
- **`LVLnn.TMP` / `ITEMS.TMP` stream** (writer `save_range` at vaddr 0x139e0, reader `load_range` at 0x137d0; the level range literals `1000`..`1999` are pushed at 0x19000-0x19005 for the `LVLxx_yy.TXT`->`.BIN` copy, and the paths `SAVEGAME\LVLxx.TMP` / `ITEMS.TMP` sit at file+0x25574 / +0x25587):

  | Offset | Size | Field | Notes |
  |---|---|---|---|
  | 0 | 1 | tag `0x1A` | writer `mov ah,0x1a` 0x13a15; reader compares at 0x13818 |
  | per slot, ascending | 2 | slot | checked against the loop counter (0x138be) |
  | +2 | 4 | class | `0xFFFFFFFF` = free slot (0x138d0, writer 0x13aa7) |
  | +6 | 2 | size | statics bytes that follow (writer: object length-4, 0x13ae2); 0 when free |
  | +8 | size | statics | copied verbatim to object+4 (0x13980-0x13989); then message 2 (restore) is sent when the caller's flag is set (0x1399a) |

  All 14 `LVLnn.TMP` files: exactly slots 1000..1999 in order, `size==0` iff class free, record walk ends at EOF (14/14; 2,144 live objects). `parse_lvl_tmp` was rewritten from this layout: `levels.json` is **byte-identical** (sha256 `4c30c024...`) to the previous output, and 28,696 walker frames (every open cell x 4 facings, 14 levels, engine composite hashed) are identical to the pre-swap render. Unverified: the walker's relink of placed objects into the `lvlobj` cell chains (engine.ts `placeObjects`) is its own stand-in for the restore handlers' work, not game-verified.
- Remaining ThirdEye cross-check mentions live in `scripts/eotb3lib/*.py` (resource/bitmap/CPS/palette-region readers), outside this change.

## 11. The shipped interpreter (2026-12-26)

`EYE.BAT` runs `AESOP.EXE` (a memory check), which starts `INTERP.EXE` under DOS/4GW: "AESOP/32 Runtime Host
Interpreter V1.00", a Watcom LE image, not packed (object 1 code at 0x10000, object 2 data at 0x30000; loader with
fixups: `tools/eotb3/vm_oracle/le.py`). Addresses below are these virtual addresses. No interpreter source was read for
this section.

### 11.1 The core (0x1c2f4)

`core(object, message, vector)`; one byte per opcode, jump table of 256 at 0x1d0d8 (88 real entries). Value slots are
32 bits on a stack that grows down. **harness** (`vm_oracle/harness.py` runs the core on made-up classes;
`gen_vectors.py`, 726 cases, 87 of 88 opcodes, BRK missed; `tools/aesop/vm.ts` agrees on all, after 463 differences
before the fixes):

| Behaviour | Note |
|---|---|
| `DIV`, `MOD` | the dividend is zero-extended to 64 bits, then a signed divide: a negative one reads as 2^32 + a; quotient out of range or zero divisor faults |
| `SHL`, `SHR` | count taken modulo 32 |
| `AIM` | unsigned 16 x 16 multiply, high half dropped; `AIS` shifts the 16-bit index in 32 bits |
| array indices | auto and code tables: signed 16-bit; static and extern arrays: unsigned 16-bit |
| extern object | low 16 bits of the slot; `SXAS` stores the array index in the slot's high word (so accesses nest) |
| `LEXA` | ignores the array index |
| `SEND` | object with low word 0xFFFF, absent object or unhandled message: -1 |
| `PASS` | with no inherited handler nothing is popped: the last argument stays on top |
| `END` inside a procedure | ends the whole handler (code) |
| parameters inside a procedure | would read the caller's stack (code; the generator avoids it) |

Not covered: the loader that builds the class tables (inheritance order, static layout, import binding), and locals
that are read before they are written (zero in our VM).

### 11.2 Runtime functions

Special resource 3 maps each name to a byte offset into the native table at 0x30d00 (133 entries, plus
`send_message` / `pass_message`, which compile to `SEND` / `PASS`). Natives are cdecl `f(argc, a1, ...)`.
Table with sites and state: `docs/eotb3/remake-plan.md`.

### 11.3 Events (0x15160 to 0x15af0): harness (`vm_oracle/events.py`, 400 cases, 2,190 deliveries)

- Queue: ring of 128 records `{type, owner, parameter}` of 12 bytes at 0x36d30; a full ring loses the oldest.
  `post_event(owner, type, parameter)`, `flush_event_queue(owner, type, parameter)` (-1 is any).
- Requests: 768 records of 24 bytes at 0x37730, one list per event type (heads at 0x37330; type 0 holds the free ones),
  appended at the tail. `notify(client, message, type, parameter)`, `cancel` with the same four (-1 is any; for type 1
  the parameter test is "at least").
- `dispatch_event`: takes the oldest; a type 1..31 event goes to the back while one of type 32..255 waits. Each request
  whose parameter is -1, equals the event's (type 1: is at most it) gets `message(parameter, owner)`. The test uses the
  event's own parameter, the two arguments come from globals that a nested dispatch overwrites.
- Types posted by the input code (code): 1 timer, 2 pointer moved, 3 / 4 pointer enters / leaves a window, 5..16 button
  changes (global and per window), 17 key (ASCII, or the BIOS word for keys without one).

### 11.4 Objects and files (code)

- Boot: the program named on the command line is created as object 2000 and sent `create` (0); its handler is the whole
  game and returns only to quit. `create_program(-1, class)` takes a free slot of 2000..2047.
- `destroy_object`: message 1, then the object's requests and windows go.
- `load_range` (0x137d0): per slot, a record with class -1 destroys the object; another class replaces it; the same
  class keeps it but loses its requests and windows; a new object
  is allocated and sent `create` **before** the record's bytes are copied over its statics, then `restore` (2) if asked.
- `resume_level(n)`: `LVLnn.TMP`, slots 1000..1999. `change_level(a, b)`: save a, load b. `restore_items(slot)`:
  `ITEMS_ss.BIN`, slots 0..999, after dropping requests. `restore_level_objects(slot, n)`: copy the other levels'
  `LVLxx_ss.BIN` to `.TMP`, load n.

---

### 11.5 Screen, pictures and text (2026-12-26): harness (`vm_oracle/gfx.py`, 210 cases, 34 natives; 1,200 run once)

`tools/eotb3/remake/gfx.ts` against the natives and the VFX routines inside them, on made-up shapes, fonts, palettes
and calls: every window buffer, the DAC, the fade and tint tables and the text positions equal after each call.

- **Windows.** Pane records `{window, x0, y0, x1, y1}` of 20 bytes at 0x355b8 (300; a pane number is what the scripts
  pass), window records `{buffer, x0, y0, x1, y1}` at 0x351d0 (50). `init_graphics` (0x140c0) makes window 0 (the
  screen, 320x200) and window 1 (a hidden page). Every drawing native takes screen coordinates.
- **`draw_bitmap`** (0x16820, 0x144a0; args page, table, number, x, y, scale, flip, region, level). Scale 0 and flip 0:
  a plain draw. A non-zero scale (256 = 1:1) also applies the region's fade table `level`; a level above 10 forces the
  scale to 256. A shrunk picture is centred on the full one. Flip 3 moves by (w-2, h-2), flips 1 and 2 by w-1 / h-1.
  Scaled or mirrored pictures go through VFX's transform (0x1fe66): 16.16 steps over the rectangle, colour 255 left
  out; its rows count from the clipped origin (a pane that starts off the window shifts them), and a one-column
  result takes its texel from the second edge.
- **`set_palette`** (0x16980): resource = u16 count, u16 offset of 6-bit RGB, 11 u16 offsets of fade lists. Effect
  tables 11-15 are nearest-brightness matches into colour ramps of region 0; the lookup tables lie at 0x3bfd0 to
  0x3d360 and 0x3f860.
- **Text** (0x3d3e0, 32 records of 0x124 bytes: pane, x, y, font, justification, 256 ink translations, 255 = none).
  Fonts are VFX fonts (count +4, height +8, background +12, u32 offset per character; a glyph is u32 width and
  width x height bytes). `%0`..`%9` set ink 15 from ten bytes at 0x3110c. Justification 2 centres each line.
- **`hash_rectangle`** leaves out the rectangle's last row; **lines** step the short side by a 32-bit fraction.
- **`SAVEGAME.DIR`** is a text file, one title a line, at most 26 characters kept; `savegame_title` returns an address
  into the buffer.
  > **Correction (2026-12-26, round 3):** the scripts do not pass that address to `print`. They compare it with 65535
  > and call `sprint` for anything larger, `print` for a resource number (class `menu`); `print` itself (0x17500)
  > looks its argument up as a resource and aborts unless the text starts with `S:`. The remake's addresses were
  > negative numbers and took the wrong branch; they are positive and above 65535 now, as linear pointers are.
- **Not harnessed** (code): the fades (only their end state is kept), key events, `visible_bitmap_rect`.

### 11.6 Grid, spells, effects, input (2026-12-26): harness (`vm_oracle/natives.py`, `input.py`)

- `step_square_X(x, quarter, dir)` / `step_square_Y(y, quarter, dir)` (0x17a10 / 0x17a50): quarters 0 and 1 are the
  north half, odd quarters the east half; the coordinate moves one square when the step leaves the quarter's side.
  `step_region(quarter, dir)` (0x17ab0): `quarter ^ 2` for directions 0 and 2, `^ 1` for 1 and 3.
- Character spell arrays: the first school starts 10 bytes into the array, the second 0x6e. `spell_request(full,
  have, school, n)` (0x17b80) is 1 if one of the first `n` entries has `full != -1` and `have < full`.
  `spell_list(spells, school, level, out, most)` (0x17bf0): ten entries a level; each spell is listed once per copy
  held, up to `most`.
- `strval` (0x11070): blanks, sign, then `'c`, `0x..`, `0b..` (no sign) or decimal digits; -1 when there is none.
- `magic_field(slot, a, b, shift)` (0x17ca0): a frame of 64x50 about a portrait, on page 1; solid with one of `a`,
  `b`, alternating dashes with both or neither; colours 0x23 and 0x37 plus `shift` (-1: none).
- `do_dots` (0x17ef0) and `do_ice` (0x18410) are particle animations: the page is the same after them as before.
- Input: the pointer handler (0x15cc0), the buttons (0x15e60) and the timer (0x15bf0) post what `remake/input.ts`
  posts (300 made-up runs; keys not compared).
- **Windows go with their objects** (0x165d0): `release_window`; a slot reloaded with the same class releases its
  windows; `restore_items` and `resume_items` release those of every object below 2000 (code).

### 11.7 Sound effects (2026-12-26): harness (`vm_oracle/sound.py`)

- `load_sound_block(first, last, table)` (0x1a010): `table` is a 0-ended list of resource numbers; `first` chooses one
  of two groups of slots (0: from slot 0, otherwise from slot 50), in table order.
- `sound_effect(slot)` (0x1a170): the first of four voices that is not busy plays the slot's resource; with all four
  busy the request is dropped. `set_sound_status(0)` (0x1a5e0) stops all four and drops later requests.
- The samples are section 9.3's: the driver is given time constant 0x83, which is 8,000 Hz (code).
- 200 made-up runs, 1,408 requests (854 start a sound): same voice and resource. The mixer and resource manager are
  stubs; how long a voice stays busy is the sample's length in the port (the program asks its mixer).
- Music (`load_music`, `play_sequence`) is not traced.

### 11.8 The party file (2026-12-27): harness (`vm_oracle/transfer.py`)

- `open_transfer_file(name)` (0x13ba0) reads the whole file, then for the first four records: a name equal (without
  case) to one of six in the program sets a portrait letter at file offset `0x159 * n + 0x38` (record byte 0x24);
  values above 0x56 become 0x56; capitals after the first letter of a word become small.
- `player_attrib(p, offset, size)`: byte or word signed, else long, at `0x14 + 0x159 p + offset`.
- `item_attrib(p, n, which)`: the item in inventory slot `slots[n]` (a table of the program's); -1 without one; byte 2
  unsigned, byte 4 or byte 13 signed of its 14-byte record at `0x886 + 14 i`.
- `arrow_count(p)`: the length of the ring of items from inventory slot 16, linked by the word at item offset 10.

## Still open

| Item | Status | Notes |
|---|---|---|
| EYE.RES bitmap ↔ palette resolution — remaining 33/312 | open | §4.2 — mechanism (5 DAC regions) confirmed; 279/312 (89%) per `docs/eotb3/TODO.md` (this row was stale at 265/312, 85%) bitmaps resolved to real colour. Remaining: the "outtake" family's 80-colour DAC placement formula (19), a few `PAL_WALLS`-region bitmaps that reuse a theme palette without a matching name (26, e.g. the `"Temple ..."` family likely reusing `"Marble palette"`), 2 other mismatches. |
| DARK.GFF / LICH.GFF colour accuracy | rendered, not confirmed | §5 — no embedded PAL block, no oracle (ThirdEye only hand-codes INTRO.GFF's sequence); pixel-usage-profile analysis and cross-file palette comparison both investigated this pass without resolving it. `CHARGEN.PALETTE.COL` fallback remains unverified. |
| AESOP bytecode (SOP code objects) | run, not decompiled | superseded 2026-12-26: the remake runs it (section 11, `docs/eotb3/remake-plan.md`). Old note: 376 code objects live inside EYE.RES (per ThirdEye); this is game logic, not asset data, and out of scope for an asset-extraction pass — ThirdEye's `daesop` disassembler already covers this ground. §9.5 confirms the residual `unknown` classification bucket is predominantly this same category (SOP class objects without an `.IMPT`/`.EXPT` suffix), not overlooked asset content. |
| GFF `ACF`/`MERR`/`*SEQ` tag blocks, and EYE.RES `iff_cue` resources | not decoded | Likely error-message tables + cutscene/outtake playback sequencing (ThirdEye's `gffi.cpp getSequence()` hand-codes INTRO.GFF's sequence rather than parsing a `*SEQ` block, suggesting these aren't a generic data format ThirdEye itself fully cracked either). §9.4 identified a second family of the same kind of data (`EYE.RES`'s `FORM....XDIR`-wrapped `iff_cue` resources, 66 of them) but didn't decode its `CAT ` payload either. Out of scope this pass — not visual/audio asset content. |
| `CHARGEN/EOSPREFS.DAT` (6 B) | not decoded | Too small/low-value to prioritize (`03 00 00 00 01 00` — plausibly two u16/u32 fields; not attempted). |
| `SAVEGAME/*.TMP`/`*.BIN` extractor | not written | Format is documented (§8, citing ThirdEye) and spot-verified against our files, but no committed extractor — this is save state, not a shipped asset. |
| `"8x8 font"`/`"6x8 font"`/`"Ornate font"` EYE.RES resources | not decoded | §9.5 — checked against the confirmed CHARGEN FONT6/FONT8.FNT layout (§7) and ruled that out (size-check field doesn't match); a different, undecoded font-like structure. Low priority given 2 font families are already confirmed. |

---

## Paths tried (for the items above)

| Approach | Result | Why it stopped there |
|---|---|---|
| Search `EYE.RES` container structure for a bitmap→palette id field | No direct field found in `EntryHeader`/dictionary structures | The container's own metadata (storage time, attributes, size) carries no cross-reference; confirmed this pass by cross-checking against ThirdEye's own runtime source instead — see next row |
| Manual palette pairing (`"Human paladin palette"` + `"Wight"`) | Renders a recognizable, correctly-shaped silhouette | Confirms VFX shape decode is correct; does **not** establish a general pairing rule (the palette name was chosen by inspection, not derived) — superseded, see next row |
| Trace ThirdEye's runtime `set_palette`/`draw_bitmap` handlers (`apps/thirdeye/runtime/graphics.cpp`) for the DAC-region constants, then verify a bitmap's own masked pixel-index range against those regions corpus-wide | **Confirmed**: `kFirstColor[5]` gives the 4 usable DAC windows; all 312 bitmaps' pixel ranges fall cleanly into exactly one window with zero exceptions; combined with a name-normalization + `numColours`-width-consistency check against the 55 palette resources, 265/312 (85%) resolve to real, visually-plausible colour | This is the mechanism — see §4.2. Remaining 47/312 need either the "outtake" family's wider placement formula or a per-dungeon-area (not per-bitmap-name) palette-reuse map, neither derived this pass |
| DARK.GFF/LICH.GFF: check ThirdEye's `gffi.cpp getSequence()` for a palette-loading branch for these files | No branch exists — only `INTRO.GFF` is hand-coded | Confirms ThirdEye provides no oracle for this question at all (not just "didn't check" — verified by reading the whole function) |
| DARK.GFF/LICH.GFF: compare BMP/BMA pixel-usage profile (range, distinct-value count) against INTRO.GFF/FINALE.GFF (both have their own embedded PAL) | DARK.GFF's profile (0-246, 179 distinct values) matches INTRO/FINALE's "needs a dedicated wide-gamut palette" shape; LICH.GFF's is narrower and has no BMP tag at all | Doesn't produce a specific palette, but rules out "borrow whatever's already loaded" as a good structural fit for DARK.GFF specifically, and suggests LICH.GFF may not need one at all |
| DARK.GFF/LICH.GFF: check whether INTRO.GFF's and FINALE.GFF's own embedded PAL blocks are identical (a shared cross-file "cutscene palette" to borrow instead of CHARGEN.PALETTE.COL) | Only ~39% of entries match between the two, and INTRO's own 2 PAL blocks differ from each other | No shared GFF-family palette exists to substitute; CHARGEN.PALETTE.COL fallback stands unverified |

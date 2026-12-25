# Eye of the Beholder II (EOB2) — DOS/VGA Data Structures

**Source data:** `data/eotb2/dosvga/` — 239 loose files (`.CPS`, `.PAL`,
`.INF`, `.MAZ`, `.SND`, `.ADL`, `.DCR`, `.EGA`, `.DEC`, `.DAT`, `.VMP`,
`.VCN`, `.OVL`, `.FNT`, `START.EXE`, `SETUP.EXE`).

**Engine:** same Kyra engine as EOB1 (`docs/eotb/dosvga/data-structure.md`)
— this doc only documents what differs. Read that doc first; every format
not called out below (Kyra bitmap header, LCW/Format80, VGA palette
6→8-bit expansion, VCN 4bpp tile packing, VMP index table, MAZ grid) is
byte-identical and reuses the same `scripts/kyralib/` modules unchanged.

This supersedes `docs/eotb2/eotb2-formats-research.md` (labelled
"unverified — internet research") wherever the two differ — notably the
`.PAL` size (that doc guessed 64-byte Amiga-style big-endian; the real DOS
files are 768-byte VGA palettes, same as EOB1) and the container format
(that doc assumed `.PAK`; see below).

---

## Container: none — loose files, confirmed

**Confirmed.** This corpus has **no PAK container at all**, unlike EOB1.
Verified two ways:

1. There is no main game executable that references `.PAK` files. The only
   two `.EXE`s present are `SETUP.EXE` (16,866 bytes — a small config
   utility) and `START.EXE` (333,328 bytes). `strings START.EXE` shows it
   IS the real game (its messages name the game, among them the one about
   too little free memory) and references dozens of `.CPS` filenames directly by name
   (`COIN.CPS`, `DRAGON1.CPS`, `KHELBAN1.CPS`, `ITEM.DAT`, `TEXT.DAT`,
   etc.) — zero `.PAK`/`.APK`/`.VRM`/`.CMP`/`.TLK` string matches anywhere
   in the binary.
2. Every file referenced by name in `START.EXE`'s strings exists as a
   standalone file on disk at the expected path.

This is consistent with several Kyra-engine CD-ROM releases shipping
uncompressed/unpacked data (plenty of CD space, no need for the PAK
archive-and-decompress step floppy releases used) — EOB1's PAK-based
distribution in this project is the floppy/hybrid layout; this EOB2 copy
is the installed/CD layout. Not chased further (out of scope — the
practical effect is simply "no container step needed," which simplifies
the extractor).

---

## CPS — Screens and sprites

**Confirmed**, same header/decompression as EOB1 (see that doc). One
addition this session: **compType 3 (RLE)** appears in this corpus
(`SKELWAR.CPS`, 1 of 116 files) and was not in the EOB1 corpus. Ported
`Screen::decodeFrame3` (`engines/kyra/graphics/screen.cpp:2540-2558`) into
`scripts/kyralib/format80.py::decode_frame3`:

```
while dst not full:
    code = next signed byte
    if code == 0:
        sz = u16 BE (DOS) / LE (Amiga); val = next byte
        fill sz bytes with val
    elif code < 0:
        val = next byte
        fill (-code) bytes with val
    else:
        copy `code` bytes verbatim
```

**Verified:** `SKELWAR.CPS` decodes to exactly `img_size` (64,000) bytes
with zero mismatch, and renders as a clean, fully legible skeleton-warrior
sprite sheet (6 animation-frame poses, correct blue/tan/gold armor
colouring) — visual confirmation on top of the size invariant.

All 116 `.CPS` files in the corpus: 114 use `compType 4` (LCW), 1 uses
`compType 3` (RLE, `SKELWAR.CPS`), 1... (counts: 114 LCW-no-palette + 1 RLE
+ 2 LCW-with-embedded-palette `HEROES.CPS`/`MENU.CPS` = 116). All decode to
exactly `img_size=64000` (320×200 chunky 8bpp) with **zero decode
exceptions and zero skipped files**.

### Palette resolution (per-CPS)

Only 2 of 116 `.CPS` files carry an embedded palette (`palSize=768`):
`HEROES.CPS`, `MENU.CPS`. Of the remaining 114, only 2 have a
name-matching standalone `.PAL` (`CRIMSON.CPS`↔`CRIMSON.PAL`,
`FOREST.CPS`↔`FOREST.PAL` — both wall-set overview screens). For
everything else this extractor falls back to `PALETTE0.PAL`, chosen
empirically: rendering `DARKMOON.CPS` (the "Legend of Darkmoon" title
screen) through each of the 5 `PALETTE{0..4}.PAL` files, only `PALETTE0`
produces a coherent image (a castle exterior against a blue sky with
correct brown stonework) — the others were not exhaustively checked for
what they render correctly, since `PALETTE0` was immediately and clearly
right.

**Verification (byte-exact-oracle-strength, known screens):**
- `screens/menu.png` (own embedded palette) reproduces the exact
  "Eye of the Beholder II / The Legend of Darkmoon / Choose Your Destiny"
  title screen, fully legible gold-on-stone text.
- `screens/darkmoon.png` (`PALETTE0.PAL` fallback) is a coherent
  castle-exterior cutscene image.
- `screens/skelwar.png` — see the compType-3/RLE verification above (this
  bullet was originally about the decode, not the palette).

> **Correction (2026-09-02):** `screens/beholder.png` and
> `screens/skelwar.png` are both monster CPS files and **no longer use
> `PALETTE0.PAL`** — see the Correction block below for the fix. The
> claim two paragraphs down ("All 4 spot-checked files above happened to
> render correctly... reasonably strong evidence the heuristic
> generalizes") did not hold for `beholder.png` specifically: it looked
> plausible at a glance under `PALETTE0.PAL` but was later confirmed
> wrong by direct comparison against its now-correct `SILVER.PAL`
> rendering. Casual visual plausibility was not a strong enough check —
> see the Correction block below for what replaced it.

As with EOB1, per-screen palette selection for the `PALETTE0.PAL`-fallback
majority (110 of 116 files) is **rendered, not confirmed** — the actual
game may switch in a different active palette for some of these
(especially level-specific monster/item CPS files) that this static,
name-matching heuristic can't discover without tracing the `.INF`
level-load code. All 4 spot-checked files above happened to render
correctly, which is reasonably strong evidence the heuristic generalizes,
but it is not a per-file guarantee. (Superseded for monster CPS files
specifically — see the Correction block below; still accurate for the
remaining genuine UI/wall-set fallback screens.)

> **Correction (2026-12-26):** the two paragraphs below cite ScummVM; do not rest on them. Read from the program's
> own loader (file-image 0x6AB47..0x6ACAC, code): it builds `<wall set>.PAL` (`.EGA` in EGA mode) from the wall set
> name, and when the byte behind that name is not 0xFF it builds the path again from the second name, before the one
> palette load. So the second name **replaces the palette**; it is not a second wall set or a UI file. What the first
> game does was not re-read for this note.

**Confirmed mechanism (2026-08-02, ScummVM source) for wall-set/dungeon
screens** — same trace as EOB1 (`docs/eotb/dosvga/data-structure.md` §
"VGA palette"), shared code: `EoBCoreEngine::initLevelData`
(`engine/scene_eob.cpp:185-205`) name-matches the level's `.INF`-embedded
wall-set stem to `<stem>.PAL` (or `<stem>.EGA` in EGA render mode — see
below), exactly this extractor's heuristic, and
`EoBEngine::setLevelPalettes` is a SegaCD-only no-op (`engine/eob.cpp:
868-877`) so there's no further per-level patch.

**EOB2-specific second wall-set field — now fully decoded and verified
(2026-08-29), closing this item.** The INF format has a *second*, optional
wall-set-name field (`scene_eob.cpp`: `if (*pos++ != 0xFF && GI_EOB2) {
tmpStr = format(pattern, pos); pos += 13; }`) — a real 13-byte cstring,
same width as the (corrected — see "INF — Level configuration (EOB2)"
below) first wall-set-stem field, gated by a flag byte immediately after
the first stem. Decoded against all 16 real `LEVELn.INF` files via
`tools/eotb2/decode-inf.ts`'s `secondWallSetStem`: the flag is `0xFF`
(absent) on 11 levels, and exactly `LEVEL10`-`LEVEL14` (5 levels) carry a
present second field, decoding to `"azure"` in every one of those 5 cases
— consistent with those levels using MEZZ as their primary 3D wall
texture set while naming AZURE as a second, presumably UI/overlay or
scripted-encounter palette (AZURE itself has no `.VCN`/`.VMP`, i.e. is
never a *navigable* wall set — see "VCN / VMP" above — so this can only be
a palette reference, not a second tile texture).

**Runtime consumer now traced and confirmed (2026-08-29), closing
`eotb2-inf-second-wallset-runtime-consumer`.** `tmpStr` (built from
`secondWallSetStem` via the `paletteFilePattern` format, e.g.
`"azure.pal"`) is not dead — `EoBCoreEngine::initLevelData` reuses the
*same* `tmpStr` variable for the level's palette filename throughout the
function, and the second-field assignment is an unconditional
**overwrite**, not a merge: whichever wall-set stem's `.PAL`/`.EGA` name
was formatted into `tmpStr` last is the one `_screen->loadPalette(tmpStr,
...)` actually loads a few lines later. Since the second-field branch
runs *after* the primary `wallSetStem`'s own `tmpStr = format(...)`
assignment, its value wins whenever the second field is present — for
`LEVEL10`-`LEVEL14`, the level's active in-game palette is `AZURE.PAL`,
not `MEZZ.PAL`, even though the level's navigable 3D tileset
(`.VCN`/`.VMP`) is still MEZZ's. This is a genuine, visually real
override, not a no-op formality: `MEZZ.PAL` and `AZURE.PAL` differ in 73
of 768 bytes (a real, distinct colour palette), confirmed by direct byte
comparison of the two files in this corpus. **Implemented in
`tools/eotb2/export-dungeon.ts`**: each level's wall-set asset bundle is
now built from the level's *navigable* tileset (`.VCN`/`.VMP`, for tile
geometry) combined with the *palette stem* (`secondWallSetStem ??
wallSetStem`, for colour) — for LEVEL10-14 this produces a distinct
`mezz+azure` bundle (MEZZ tiles rendered with AZURE's palette) rather
than reusing the plain `mezz` bundle the other 6 mezz-tileset levels get.
Monster/UI CPS files without a matching `.PAL` still face the same
"likely wrong, should use the owning level's active palette rather than a
fixed fallback" caveat noted for EOB1 — that narrower, still-open
question is unaffected by this finding.

> **Correction (2026-09-02): the monster-CPS `PALETTE0.PAL` fallback was
> confirmed wrong, not just "unverified", and is now fixed for 29 of 36
> monster CPS files.** The "reasonably strong evidence the heuristic
> generalizes" claim two paragraphs up did not hold for monster art — a
> direct visual check of `screens/ant.png`, `screens/basilisk.png`, and
> `screens/beholder.png` under the old `PALETTE0.PAL` fallback showed
> garish, level-palette-mismatched colours (electric-blue ants, a
> blue/purple "dragon", a jarring red/blue/purple beholder) — `PALETTE0`
> is a real, correctly-decoded palette, just the wrong *content* for
> composited-over-the-dungeon-view creature art (it's the menu/UI
> palette, name-matched empirically against `DARKMOON.CPS`, a title
> screen — see the paragraph above). The `screens/beholder.png`
> spot-check cited above ("a recognisable purple/red beholder-monster
> sprite sheet") was a real render but not a *correct* one; it happened
> to look plausible enough at a glance to pass casual inspection, which
> is exactly the "unverified" gap this correction closes.
>
> **Fix, following EOB1's `build_monster_wallset_palette` pattern**
> (`scripts/extract_eotb_dosvga.py`): a monster CPS is composited over the
> already-loaded dungeon view, so its real palette is whatever wall-set
> `.PAL` is active for the level it appears on. `scripts/kyralib/inf.py`
> gained `parse_inf2_sublevels`, an EOB2-specific `.INF` reader (EOB2's
> header preamble differs from EOB1's — see "INF — Level configuration"
> below) that walks each level's **full sub-level chain** — a mechanism
> found fresh this session (see that function's module doc for the
> byte-level derivation) that `tools/eotb2/decode-inf.ts`'s existing
> `parseInfLevelData` explicitly does not cover (its own doc comment:
> "sub-level chaining loop skipped here for sub == 0, the only case this
> module handles"). Several real monster stems — including `ant`, one of
> the confirmed-bug examples — only appear in a level's *second*
> sub-level block; a sub==0-only parse misses them entirely.
>
> `scripts/extract_eotb2_dosvga.py::build_monster_wallset_palette` reads
> all 16 `LEVELn.INF` files' full sub-level chains and maps each monster
> stem to `secondWallSetStem ?? wallSetStem` (respecting the LEVEL10-14
> AZURE override documented above), first-occurrence-wins (level order,
> then sub-level order) on conflict. **Verified**: 29 distinct monster
> stems resolve (vs. 24 using sub==0 alone) — `ant`→`DUNG`,
> `basilisk`→`AZURE`, `beholder`→`SILVER`, `spider`→`DUNG`, `wasp`→
> `SILVER`, `dragon`/`dran`→`CRIMSON`, `guard1`/`guard2`→`DUNG`, etc. —
> each stem is a real, on-disk `<STEM>.CPS` filename with zero exceptions
> (36 monster-shaped CPS files in the corpus total; 7 more are covered
> by no INF slot — see below). One conflict found:
> **`cleric1` appears on both LEVEL5 (`mezz`) and LEVEL8's second
> sub-level (`silver`)** — the one case where EOB2 breaks EOB1's "no
> monster reused across two wall sets" invariant; resolved to `mezz`
> (first occurrence) and documented rather than silently picked.
>
> **Re-rendered and visually confirmed** (`Read` on the regenerated
> PNGs, not just re-running the pipeline): `ant.png` now shows dark-red
> silhouette ant/spider-shaped creatures on black (a plausible DUNG-
> palette render — the uniform red tone is a property of the source
> art's own palette-index usage, not a decode artifact: `DUNG.VCN`
> itself renders as ordinary brown masonry, so DUNG.PAL is not
> generically red-biased); `basilisk.png` now shows a coherent
> brown/tan reptilian creature (was blue/purple); `beholder.png` now
> shows a coherent brown beholder with green/blue eyestalks (was
> red/blue/purple); `spider.png` (dark blue-grey, `dung`), `dragon.png`
> (a legible red dragon **with a fire-breath animation frame**,
> `crimson`), `wolf.png` (grey/white, `forest`), and `guard1.png` (a
> silver-armoured knight, `dung`) were also spot-checked and all render
> coherently.
>
> **Still open (7 of 36 monster-shaped CPS files, no INF-slot data
> found)**: `MMOUTH1`/`MMOUTH2`, `STONEGIA`, `TANGLOR` (a real display
> name — "Tanglor" — found via `strings` on `START.EXE`, but with no
> level/wall-set context recovered), plus `AIRSEAL`, `BADMOOD`,
> `CRIMRING` (these three may not be creature portraits at all — likely
> spell-effect/item art, not checked further). These 7 aren't referenced
> by any `LEVELn.INF`'s 2-slot wandering-monster table on any sub-level
> — consistent with being unique/scripted "special encounter" monsters
> placed by hardcoded executable logic rather than level data, which
> this session did not trace. They still use the `PALETTE0.PAL`
> fallback; `stonegia.png`/`tanglor.png` render with plausible-but-
> unconfirmed colouring (light-blue skin tone, orange-red skin tone —
> neither obviously garish, but neither confirmed against an active-
> palette oracle either) and a white background (a `PALETTE0` UI-palette
> tell, not present on any INF-resolved monster render).
>
> A quick sample of genuine **UI** CPS files (not creature art) —
> `menu.png` (title screen), `khelban1.png` (an NPC portrait), and
> `crystal.png` (a 4-panel vision/cutscene montage) — all render
> coherently under the existing `PALETTE0.PAL` fallback; no second
> widespread palette bug was found in that category this session.

---

## INF — Level configuration (EOB2 header preamble, root-caused 2026-08-29)

EOB1's fixed offsets (`docs/eotb/dosvga/data-structure.md` § "INF") do not apply
to EOB2, which has a longer header and 13-byte name fields. Decoder
`tools/eotb2/decode-inf.ts` (from the files and `START.EXE`'s initial wall tables).

**EOB2's real decompressed-buffer offsets** (all absolute, sub == 0):

| Offset | Size | Field | Notes |
|--------|------|-------|-------|
| 0x000 | 2 | `trailerOffset` (u16 LE) | same field/role as EOB1 |
| 0x002 | 2 | sub-level chain pointer (u16 LE) | only meaningful when `sub > 0`; unused for the single-sub-level case this project decodes |
| 0x004 | 1 | tag byte | must be `0xEC` for the block-properties/VMP/palette load to happen at all — confirmed present (`0xEC`) in **all 16** real `LEVELn.INF` files |
| 0x005 | 13 | `mazStem` (cstring, NUL-padded) | **13 bytes, not EOB1's 12** — e.g. `"level1.maz\0\0\0"` |
| 0x012 | 13 | `wallSetStem` (cstring, NUL-padded) | 13 bytes — e.g. `"dung\0\0\0\0\0\0\0\0\0"` |
| 0x01F | 1 | `secondWallSetFlag` | `0xFF` = no second field; else a second wall-set stem follows |
| 0x020 | 13 | `secondWallSetStem` (cstring, NUL-padded, only when flag != 0xFF) | see "Palette resolution" above for what's decoded from it |

**Verified byte-exact against all 16 real `LEVELn.INF` files** (see
`tools/eotb2/decode-inf.ts` and its test suite): tag byte is `0xEC` in
every file; `mazStem`/`wallSetStem` decode to the exact same values the
previous token-scan workaround already found (including both documented
maze-reuse cases, `LEVEL16→level15.maz` and `LEVEL14→level12.maz`; a third, `LEVEL15→level14.maz`, was missed here and is documented in the Correction below); the
optional second field is present (flag `0x01`) in exactly `LEVEL10`-
`LEVEL14` and decodes to `"azure"` in all 5 — **this is the same discovery
as `eotb2-dos-cps-palette-second-field`, confirmed from two angles at
once as the task brief predicted.**

### What the program's loader reads (2026-12-26, `START.EXE` 0x6B0E5 and 0x6AB47; harness for the results)

Offsets are in the unpacked file. A fresh entry of sub-level 0 was run whole under Unicorn for all 16 levels
(`tools/eotb2/rules_oracle/level.py`); our reading (`tools/eotb2/remake/level.ts`) leaves the same walls, square flags
(monster counts aside), script offsets and view type / special type / flag tables on all of them.

| At | What | Confidence |
|----|------|------------|
| 0x000 | u16 offset of the sub-level's closing data (`S`); at `S` a u16 `T` | confirmed |
| 0x002 | u16: next sub-level, as an offset from byte 2 | code |
| after the sound set name | two door entries: tag 0xEC or 0xEA then 64 bytes (name 13, door number at +14 from the tag, three shape rectangles, two buttons), or one other byte. Tag 0xEA sets, 0xEC clears bit 1 of the flags of walls 10n+3..6 and 10n+8..11 | confirmed (flags) |
| later | wall records: 0xEC, u16 count; per record either 0xEC + two 13-byte names (decoration files) or wall, view type, decoration, special type, flags (stored xor 4) | confirmed (tables), shape numbers not checked |
| `T` | u16 count, then 6 bytes each: square, flags (u16, ORed into the square's word at +4), script offset (to +8) | confirmed |
| `.MAZ` | 6 header bytes, then 4 wall bytes per square; the maze is the one the `.INF` names | confirmed |

A level block record is 10 bytes at DS:A360: walls +0..3, flags u16 +4, items u16 +6, script offset u16 +8.

The monster part (harness, both sub-levels): after the door entries a u16 step count, two optional picture sets
(0xEC, kind, slot, name 13, decorations flag), then the monster types until 0xFF; at `S`+2 a tag 0xEC gives timer pairs
(picture set, ticks) until 0xFF and 30 entries of 14 bytes (slot, group, square, quarter, facing, type, picture, mode,
pause, two items; a first byte 0xFF skips). Reader: `tools/eotb2/remake/level.ts` `levelMonsters`.

`.CPS` compression type 3 (seen on a monster picture): a control byte 1..127 copies that many, 128..255 repeats the next
byte 256 - n times, 0 is followed by a big-endian count and the byte (program routine `0x33FC4`; confirmed on that file).

### Sub-level chaining (found 2026-09-02, not covered by `decode-inf.ts`)

`.INF` files chain to further sub-levels. The u16 before a sub-level's `0xEC` tag
is the offset of its end, counted from byte 2; the next sub-level, if any, has its
own such word two bytes past that position. `scripts/kyralib/inf.py`
`parse_inf2_sublevels` (from the files) walks the chain and takes each sub-level's
names and monster picture loads.

**Verified against all 16 real `LEVELn.INF` files** (`scripts/kyralib/
inf.py::parse_inf2_sublevels` + its use in `scripts/extract_eotb2_dosvga
.py::build_monster_wallset_palette` — see "Palette resolution" above's
Correction block for the full monster-CPS-palette result this enabled):
every file has exactly 1 or 2 sub-level blocks (max chain depth observed:
2). All sub-levels found for a given level share that level's
`wallSetStem`/`secondWallSetStem` in every case checked. The extra
sub-level blocks are where several real monster stems live that a
sub==0-only parse misses entirely — `LEVEL1` sub1 → `spider`, `LEVEL3`
sub1 → `ant`, `LEVEL7` sub1 → `wasp`, `LEVEL8` sub1 → `cleric1`,
`LEVEL11` sub1 → `guardian`, `LEVEL16` sub1 → `dran`/`dragon` — raising
the total resolved monster-stem count from 24 (sub==0 only) to 29.

> **Correction (2026-11-18, bytes; the stacking rule is from a third-party engine, not checked in the game):** sub-levels are not just extra
A sub-level's wall-mapping and decoration records are
> applied on top of those of the earlier ones (hypothesis). Levels 1, 3,
> 7, 8, 11, 16 have a second block with 5-24 wall-mapping records each plus
> extra decoration loads (`brown3` on L3, `crimson2` on L16); on L3 six of the
> 16 wall indices mapped by both blocks are mapped differently in sub 1. Raw MAZ
> values with no mapping in sub 0 but covered by sub 1: L1 59, 63 (24 sides); L3
> 61, 62, 64, 67 (55 sides); L7 64, 65 (16 sides); L16 53 (1 side); DOS and
> Amiga identical. `level5.maz` (shared by LEVEL5 and LEVEL6) has 14 values
> (~100 sides) unmapped by LEVEL5.INF that only LEVEL6.INF maps. The walker shows
> all of these as no wall (faithful for sub 0, wrong for sub 1). Tracked as
> `eotb2-sublevel-wall-layers` and `eotb2-level5-maz-shared-mapping`.

**Not (yet) ported to `tools/eotb2/decode-inf.ts`/the wall-decoration
renderer.** This session's Python port only reads the sub-level chain far
enough to reach each block's monster-shape slots (needed for the palette
fix); it does not walk each sub-level's own wall-mapping/decoration-load
record stream. Whether the TS wall-decoration renderer (`resolveWall
DecorationAssignments`, sub==0-scoped) is missing real decoration
assignments that live only in a level's later sub-levels is now an open
question this finding raises but does not answer — see
`docs/eotb2/TODO.md`.

---

## VCN / VMP — Wall tilesets

**Confirmed**, byte-identical structure to EOB1 (same 4bpp/8×8-tile
packing, same col_map remap, same u16-count-prefixed VMP index array).
5 of 6 wall sets have a `.VCN`/`.VMP` pair: **AZURE, CRIMSON, DUNG,
FOREST, MEZZ, SILVER** are the 6 named wall-set `.PAL` files, but
**`AZURE.VCN` does not exist** in this corpus (only `AZURE1.CPS`/
`AZURE2.CPS` full-screen renders).

**Confirmed by design, not a naming mismatch (2026-08-02).** Every one of
the 16 `LEVELn.INF` files was decoded (using the confirmed EOB2 INF header
— `engine/scene_eob.cpp:154-230`, `slen=13`) to read out its embedded
wall-set stem name directly: the 16 levels reference exactly `dung` (×3),
`forest` (×1), `mezz` (×6), `silver` (×3), `crimson` (×2), and 1 no-tag
sub-level — **`azure` never appears as a wall-set reference in any level's
own data**, exhaustively checked across all 16 files, zero hits. So Azure
genuinely is CPS-backdrop-only by design — it's not a navigable
tile-based dungeon level at all in this game (its 3D-view VCN/VMP pair was
simply never created, consistent with `AZURE1.CPS`/`AZURE2.CPS` being flat
cutscene/vignette backdrops for what's probably a scripted encounter or
throne-room sequence rather than an explorable maze). **Closes
`eotb2-dos-azure-vcn-missing`.**

Also confirms the doc's other Azure-adjacent observation below:
**`LEVEL16.MAZ` doesn't exist because `LEVEL16.INF` doesn't reference its
own maze** — its decoded `mazStem` field is `"level15.maz"`, i.e. level 16
reuses level 15's dungeon grid (a second INF/monster-config pass over the
same physical map, not a missing file). Likewise `LEVEL6.INF` reuses
`"level5.maz"` and `LEVEL14.INF` reuses `"level12.maz"` — three confirmed
maze-reuse pairs, all consistent with alternate/sub-level scenarios on a
shared floor plan rather than data gaps.

> **Correction (2026-11-18):** the reuse list is **four** pairs, not three:
> LEVEL6->`level5.maz`, LEVEL14->`level12.maz`, **LEVEL15->`level14.maz`** (DOS
> `LEVEL15.INF` mazStem is `level14.maz`, wall set `crimson`, identical to the
> Amiga file -- re-verified by decoding all 16 DOS `.INF`), LEVEL16->`level15.maz`.
> Only LEVEL16 names `level15.maz`; DOS has no "own `level15.maz`" use by LEVEL15.
> Same chain on both ports.

**Verified per wall set** (structural invariants, zero deviation):

| Wall set | numTiles | tiles bytes | VMP count | VMP filesize | max masked VMP index |
|----------|----------|-------------|-----------|---------------|------------------------|
| CRIMSON | 1132 | 36224 = 1132×32 | 2916 | 5834 | 1131 = numTiles−1 |
| DUNG | 1474 | 47168 = 1474×32 | 2916 | 5834 | 1473 = numTiles−1 |
| FOREST | 906 | 28992 = 906×32 | **1192** | **2386** = 2+1192×2 | 905 = numTiles−1 |
| MEZZ | 1247 | 39904 = 1247×32 | 2916 | 5834 | 1246 = numTiles−1 |
| SILVER | 1161 | 37152 = 1161×32 | 2916 | 5834 | 1160 = numTiles−1 |

`FOREST.VMP` is notably smaller (1192 entries vs. 2916 for the other 4) —
consistent with Forest being an outdoor-terrain wall set needing fewer
viewport-layer mappings than an indoor dungeon's full 22×15×(1+6) layer
set. Not investigated further; the generic count-prefixed-array parser
handles it correctly regardless (no hardcoded 2916 assumption in
`kyralib.vcn.parse_vmp`).

`textures/crimson_vcn.png` renders as a legible, recognisable
crimson-and-gold masonry texture sheet.

---

## MAZ — Dungeon level grids

**Confirmed**, byte-identical to EOB1 (6-byte header + 1024×4-byte cell
array). 15 levels present (`LEVEL1.MAZ`...`LEVEL15.MAZ`, vs. EOB1's 12) —
spot-checked `LEVEL1.MAZ`: header `(32, 32, 4)`, file size 4102 bytes
exactly matching `6 + 32*32*4`. All 15 extracted with zero size-mismatch
exceptions.

Note: 16 `.INF` files exist (`LEVEL1.INF`...`LEVEL16.INF`) vs. only 15
`.MAZ` files — `LEVEL16` has monster/config data but apparently no grid
file (possibly a special non-grid encounter, e.g. a boss arena or
scripted finale sequence). Not investigated further.

---

## .DCR — monster decoration parameters (confirmed, byte-exact, 9/9 files)

Port of `DarkMoonEngine::loadMonsterDecoration` (`engine/darkmoon.cpp:
310-336`, EOB2's `EoBCoreEngine` subclass — EOB1 never calls this, see
`docs/eotb/amiga/data-structure.md` § "DCR Files"):

```
u16 LE  setCount
repeat setCount:
    repeat 6:                    # one per monster facing/pose variant
        u8[6]  [encX, encY, encW, encH, s8 offsetX, s8 offsetY]
        # encW==0 or encH==0 -> this slot inactive, skipped by the reader
```
i.e. total size = `2 + setCount*36`.

**Verified byte-exact against all 9 `.DCR` files in this corpus** — every
file's size is exactly `2 + setCount*36` for a small integer `setCount`
(1, 2, or 3), zero residue in all 9 cases:

| File | Size | setCount |
|------|------|----------|
| `BEHOLDER.DCR`, `MAGE.DCR` | 38 | 1 |
| `DRAGON.DCR`, `GUARD2.DCR` | 74 | 2 |
| `CLERIC1/2/3.DCR`, `GUARD1.DCR`, `MANTIS.DCR` | 110 | 3 |

**Closes `eotb2-dos-dcr-format`** — not creature *behaviour* parameters as
speculated, but per-facing sprite-decoration shape/offset tables (each
"decoration" is a small overlay shape — a weapon, glow effect, etc. — drawn
at a fixed offset onto a specific monster animation pose).

---

## .DEC — level decoration placement (confirmed, byte-exact, 6/6 files)

Same format as EOB1/DOS, shared `EoBCoreEngine::loadDecorations`/
`getDecDefinitions` (`engine/scene_eob.cpp:420-462`, forced little-endian
regardless of platform) — see `docs/eotb/dosvga/data-structure.md` § "INF"
→ ".DEC — decoration definitions" for the full 52-byte-record +
8-byte-rect layout.

**Verified byte-exact against all 6 `.DEC` files in this corpus**, zero
residue in every case:

| File | Size | decCount | rectCount | `2+decCount*52+2+rectCount*8` |
|------|------|----------|-----------|-------------------------------|
| `AZURE.DEC` | 5112 | 67 | 203 | 5112 ✓ |
| `BROWN.DEC` | 6048 | 79 | 242 | 6048 ✓ |
| `CRIMSON.DEC` | 4832 | 69 | 155 | 4832 ✓ |
| `FOREST.DEC` | 248 | 3 | 11 | 248 ✓ |
| `MEZZ.DEC` | 4476 | 60 | 169 | 4476 ✓ |
| `SILVER.DEC` | 4692 | 60 | 196 | 4692 ✓ |

(`BROWN.DEC` — a 7th name not matched by any known `.VCN` wall set in this
corpus — is presumably a decoration set used generically or for a
non-tile area; not investigated further.) **Closes `eotb2-dos-dec-format`.**

---

## Wall decoration overlay rendering (INF wall-mapping/decoration-load record stream, 2026-08-29)

> **Correction (2026-11-18):** the 8-byte `EoBRect8`'s `x` and `w` are in
> **8-pixel column units** (`Screen_EoB::encodeShape`, `screen_eob.cpp:629`:
> `src = page + y*320 + (x << 3)`, `w <<= 3`), `y`/`h` in pixels. Across the 6
> EOB2 `.DEC` files (+ 5 EOB1 `.DAT`) the max `x+w` is 40 (= 320/8) in 10 of 11
> files; ×8 rects cover 0.90-1.00 of each DOS VGA sheet's opaque pixels vs
> 0.12-0.23 as pixels (AZURE2 0.74). The EOB2 walkers (`tools/eotb2/renderer.ts`)
> consumed the raw values as pixels (decorations drawn at 1/8 width from the
> wrong column); `decodeDecorations` (shared, `tools/eotb/decode-decorations.ts`)
> now converts to pixels and clamps `CRIMSON.DEC` rect #152 `(5,178,6,27)`
> (y+h=205 > 200). Earlier "visually confirmed" decoration renders below
> predate this fix and were not units-checked. See
> `docs/eotb/amiga/data-structure.md` § "Decoration overlays".

EOB2 draws decorations like EOB1: `tools/eotb2/renderer.ts` uses the drawer of
`tools/eotb/renderer.ts`, taking each wall's table from the decoration file its
record names. `resolveWallDecorationAssignments` (`tools/eotb2/decode-inf.ts`)
reads the level's record list: `u8 0xEC`, `u16` count, then records that are either
`0xEC` + two 13-byte names (sheet, `.dec` file) = decoration load, or `0xFB` +
wall number, view map type, decoration index (signed, -1 none), special type, flags.
The list is found by this shape; the door and monster data before it are not walked.

**Verified byte-exact against all 16 real `LEVELn.INF` files** (see
`tools/eotb2/decode-inf.ts`'s `parseInfLevelData`/`resolveWallDecoration
Assignments` and their tests): every file parses with **0 errors**, and
`resolveWallDecorationAssignments` resolves exactly **308** real
`wallIndex -> {cpsFile, decFile, decIndex}` assignments across the 16
levels combined — cross-checked two independent ways, both 0 mismatches:
1. every resolved `decFile` name matches one of the 6 real `.DEC` files
   in this corpus (§ ".DEC" above);
2. every resolved monster-shape name (from the monster-shape record loop
   earlier in the same stream) matches one of the 9 real `.DCR` files
   (§ ".DCR" above).

The decoration layout tables are the same in `START.EXE` (DS:23ec coords, 05bf shape
x, 059b shape index, 22b8 block map) as `tools/eotb/dsc-tables.ts`.

**Genuine EOB2-specific structural quirk: `decFile` is not always the
level's own navigable `wallSetStem`.** `LEVEL10`-`LEVEL14` use
`wallSetStem="mezz"` (their real, navigable 3D tileset — see "VCN / VMP"
above) but their decoration-load record's `decFile` is `"azure.dec"`, not
`"mezz.dec"` — confirmed directly from the real per-level record parse,
consistent with (and additional evidence for) the palette-override
finding just above: these 5 levels genuinely borrow AZURE's whole
decoration+palette identity while keeping MEZZ's own tile geometry. EOB1
has no equivalent split (its wall sets are 1:1 with their `.DAT`
decoration file), so `tools/eotb2/renderer.ts`'s `drawWallDecorations`
deliberately keys its decoration-data/sheet lookups by `decFile`/`cpsFile`
string (`Record<string, DecorationData>`/`Record<string,
DecorationSheet>`) rather than reusing EOB1's single-shared-table
parameter shape — a real, documented deviation, not a simplification.

**`.CPS` decoration shape sheets are chunky 8bpp, not EOB1 Amiga's
5-bitplane** — a new `tools/eotb2/decode-cps.ts` (distinct from EOB1's
`tools/eotb/decode-cps.ts`) decodes them: same Kyra-bitmap-header + LCW
container as `decode-vcn.ts`/`decode-inf.ts` already use for this port,
but the payload is one byte per pixel (a raw palette index), no planar
deinterleave at all. **Verified**: all 10 real decoration `.CPS` files
referenced by the 308 resolved assignments (`BROWN1/2`, `FOREST`,
`MEZZ1/2`, `SILVER1/2`, `AZURE1/2`, `CRIMSON`) decompress to exactly
`320*200 = 64000` bytes with 0 residue.

> **Correction (2026-12-25):** side faces are drawn too, and the flags are applied
> (1 mirror, 2 mirror on odd x+y+facing, 4 the alternate x), as `START.EXE` does.

**Render verification (real corpus data, offline).** Using
`tools/eotb2/render-through-dungeon.ts` with `decorationParams` wired
in, real decorated poses were rendered with and without the decoration
overlay and diffed pixel-by-pixel:
- LEVEL1, pose `(x=4, y=8, facing=1)`, `N-south` slot, `rawWallIndex=56`,
  `decFile="crimson.dec"`, `decIndex=46` — **204/21120 pixels changed**,
  forming a compact, contiguous, roughly-rectangular region centred on
  the wall (not scattered noise, not covering the whole texture).
- Same level/wallset, a second real assignment (`rawWallIndex=54`,
  `decIndex=59`) at pose `(x=21, y=9, facing=1)` — **124/21120 pixels
  changed**, a *different*-shaped, differently-positioned compact region
  from the first case.

Two different `decIndex` values producing two visually distinct,
well-formed, correctly-localized shapes (rather than identical output,
or noise) is the verification bar met here: the decode chain (`.INF`
wall-mapping -> `decorationChain` walk -> `.DEC` shape/offset lookup ->
`.CPS` sheet blit) produces coherent, non-garbled, content-dependent
output on real EOB2 corpus data. This is a **rendered** result, not an
oracle-confirmed one — no independent screenshot of the real DOS game at
these exact poses was available to diff against (see EOB1's own
decoration section for the same caveat) — but the internal consistency
(two different inputs -> two different, non-degenerate outputs, both
well-localized) is strong evidence against a garbled/misfiring decode.

---

## .EGA files — confirmed: alternate palettes, NOT graphics (closes the open item)

**This item's premise was wrong and is corrected here.** The previous pass
assumed EOB2's 8 `.EGA` files were "secondary EGA render-mode graphics"
like EOB1's. They are not — **every `.EGA` file in this corpus is exactly
768 bytes**, the same size as a 256-colour VGA-style `.PAL` file, not a
compressed bitmap:

```
AZURE.EGA CRIMSON.EGA DUNG.EGA FOREST.EGA MEZZ.EGA SILVER.EGA   (per wall set)
INTRO.EGA MENU.EGA                                              (cutscene/menu)
```

Source confirms this directly. Two different things share the `.EGA`
extension across the two games, and this is a genuine, confirmed
per-game divergence:

- **EOB1**: `.EGA` replaces `.CPS` as the *graphics* extension in EGA/CGA
  render mode (`cpsExt[]` table, `graphics/screen_eob.cpp:194-206`,
  `ci=1` only when `_vm->game()==GI_EOB1`) — confirmed a full LCW-compressed
  bitmap (see `docs/eotb/dosvga/data-structure.md` § "EGA render mode").
- **EOB2**: `ci` is never set to 1 for EOB2 (only EOB1 and FM-Towns branch
  away from the default `"CPS"` in that table) — EOB2 keeps loading
  `.CPS` graphics in every render mode, and instead uses `.EGA` **only for
  the palette**, selected via `paletteFilePattern = (GI_EOB2 &&
  _configRenderMode==EGA) ? "%s.EGA" : "%s.PAL"` (`engine/scene_eob.cpp:
  185`) — the wall-set-stem name-match this doc already documents above,
  just pointed at `.EGA` instead of `.PAL` when the user has EGA render
  mode selected. And critically: `Screen::loadPalette(filename, pal)`'s
  EGA branch (`graphics/screen.cpp:3499-3504`) treats a **file-based**
  `.EGA` load as an ordinary 768-byte/256-colour **VGA-style** palette
  (`pal.loadVGAPalette(...)`), not the 16-colour hardware-index
  `loadEGAPalette` used for embedded palette *data* elsewhere — matching
  the observed 768-byte file size exactly, and meaning **no new decode
  logic is needed**: `.EGA` files in this corpus decode with the exact
  same VGA-palette reader already used for `.PAL`/`.COL`
  (`scripts/kyralib/palette.py`).

**Closes `eotb2-dos-ega-files`** — reclassified from "undecoded graphics"
to "alternate palette set, decodes with existing code". **Wired into the
extractor (2026-08-29):** all 8 `.EGA` files are now extracted as
`palettes/<stem>_ega.json` (suffixed to avoid colliding with the
same-stem `.PAL` output — see `extract_ega_palettes` in
`scripts/extract_eotb2_dosvga.py`).

---

## ITEM.DAT / ITEMTYPE.DAT / TEXT.DAT (confirmed, byte-exact)

Same `EoBItem`/`EoBItemType` record layout as EOB1 (`engine/items_eob.cpp`
— see `docs/eotb/dosvga/data-structure.md` § "ITEM.DAT / ITEMTYPE.DAT" for
the full field table), confirmed against this corpus's own files:

- **`ITEM.DAT`** (10,385 bytes): `numItems=434` → item table ends at
  `2+434*14=6078`; `numNames=123` at that offset → name table
  `6078+2+123*35=10385` = **file size exactly, zero residue**. First name
  decodes to `"Mouse Pointer"`, matching EOB1's convention exactly.
- **`ITEMTYPE.DAT`** (1,026 bytes): `numTypes=64` → `2+64*16=1026` = **file
  size exactly, zero residue**.

**`TEXT.DAT`** (22,463 bytes) is a **new, simpler format** — not an
`EoBItem`-style table at all. Loaded raw (no LCW) via
`EoBCoreEngine::npcSequence` (`engine/eobcommon.cpp:1397-1410`,
`loadFileDataToPage(s, 5, 32000)`) and consumed by the NPC dialogue text
system. Structurally decoded and verified this pass:
```
u16 LE  offsets[N]         # N = offsets[0] / 2 (table's own byte length, in the first entry)
char[]  string pool         # NUL-terminated strings, one per offset entry, immediately following the table
```
**Verified byte-exact and legible:** `offsets[0]=244` implies `N=122`
entries; all 122 offsets are strictly monotonically increasing; the first
string starts at byte 244 (exactly where the 122×2-byte offset table
ends); the last string flows to 22,347, well within the 22,463-byte file.
Every one of the 122 strings decodes to fully legible EOB2 NPC dialogue
text (not quoted here). **Closes `eotb2-dos-item-text-dat`** (all
three files now byte-exact confirmed). **Wired into the extractor
(2026-08-29):** `data/item.json` (`{items, names}`), `data/itemtype.json`
(`{types}`), `data/text.json` (`{strings}`) — new shared modules
`scripts/kyralib/items.py` and `scripts/kyralib/textdat.py`.

---

## Items in memory (2026-12-26; harness for the lists and loaders)

| Place | What |
|---|---|
| DS:71CA | 600 item records of 14 bytes: +0 name when unidentified, +1 name, +2 flags (0x40 identified), +3 icon, +4 type, +5 place (0-3 quarters, 4-7 hidden, 8 niche), +6 block (-1 free), +8 next, +10 previous, +12 level, +13 value |
| block record +6 | head of the block's circular list (10-byte records at DS:A360) |
| DS:6DD6 | the item on the pointer |
| DS:946E | ITEMTYPE.DAT: 16 bytes a type (+14: use class in the low 7 bits) |
| DS:E5A0, segment 37DA | ITEM.DAT's name count and names (35 bytes each) |

ITEM.DAT: u16 count, records, u16 name count, names. The loader (0x68BE2) marks all 600 records free first.

**Character records:** six of 0x159 bytes from DS:E608.

| Offset | What | Grade |
|---|---|---|
| +0x00 | member number | harness (gear) |
| +0x01 | bit 0: in the party | harness |
| +0x02 | name (empty: no member, for the menus) | harness (menus) |
| +0x0D..+0x1A | STR, percentile, INT, WIS, DEX, CON, CHA, each twice: now and to return to | harness |
| +0x1B, +0x1D | hit points and most, words | harness |
| +0x1F | armour class | harness at the roll (10 + DEX adjustment); the later recalculation (1F55:0CF7) is not ported |
| +0x21 | sex and race, 0..11 | harness |
| +0x22 | class, 0..14 | harness |
| +0x23 | alignment, 0..8 (6 and up evil) | harness (menus) |
| +0x25 | food, 100 | harness |
| +0x26 | three levels | harness |
| +0x29 | three dwords of experience | harness |
| +0x89 | priest spell byte (a new caster's: 0x1D) | harness write; meaning not decoded |
| +0xD9 | dword, a new mage's 0x00081CB6 | harness write; meaning not decoded |
| +0xDD | 27 words carried: 0 and 1 the hands; 16 (+0xFD) the list head of the quiver | harness (gear, identify, steal) |

The portrait number and the rest of the record are not mapped. DS:9317 is the current member; DS:EE3A what the right
half of the screen shows (0 the party panel).

## Saved game: `EOBDATA%d.SAV` (harness for the first three blocks)

46,891 bytes, read by `START.EXE` at 0x6BE50 in this order (sizes: the longword table at DS:1346).

| Offset | Size | Field | Notes |
|--------|------|-------|-------|
| 0 | 20 | description | text |
| 20 | 2,070 | six member records of 345 bytes | loaded to DS:E608; the portrait pointer at +0x35 is rebuilt from the portrait number +0x24 (>= 0: `CHARGENA.CPS` cell, ten a row; < 0: `OUTPORTS.CPS`) |
| 2,090 | 92 | party block | DS:6DCE: level, sub-level, square, facing, pointer's item |
| 2,182 | 8,400 | 600 item records | DS:71CA; names stay those of `ITEM.DAT` |
| 10,582 | 36,210 | stored levels | written to `LEVELS.TMP`; format not decoded |
| 46,792 | 3 | DS:65FC, 65FA, E4C5 | the third is the hit-point bar setting (code) |
| 46,795 | 96 | DS:979E | flags (code) |

The loader changes none of the member records (but the portrait pointers), the party block or the items
(`rules_oracle/save.py`, digests; member timers at +0x113 are relative to the clock, zero in the harness).

## Not extracted this session (remaining open items)

| Item | Notes |
|------|-------|
| `.SND` / `.ADL` (10 each) | Audio (digitized + AdLib music) — out of scope for this pass. |
| Palette for 7 remaining monster-shaped CPS files (`MMOUTH1`/`2`, `STONEGIA`, `TANGLOR`, `AIRSEAL`, `BADMOOD`, `CRIMRING`) | **Narrowed from "110 fallback screens, none individually traced" (2026-08-29) to this specific 7-file list (2026-09-02)** — see the "Correction" block under "Palette resolution (per-CPS)" above. 29/36 monster CPS files now resolve to a confirmed, INF-derived wall-set palette; these 7 aren't referenced by any `LEVELn.INF` monster-shape slot on any sub-level and still use the `PALETTE0.PAL` fallback (not confirmed correct or incorrect). Genuine UI CPS files (menu/portrait/cutscene) were spot-checked and found fine under `PALETTE0.PAL` — this row is monster-art-only. |
| Wall-decoration side roles (`-east`/`-west` slots) | Front/"Down" role only is implemented (see "Wall decoration overlay rendering" above), matching EOB1's own current scope — an already-acknowledged EOB1 gap, not a new EOB2-specific one. |

**Extractor pipeline wiring is now complete (2026-08-29)** — all 6
previously-pending formats (`.DCR`, `.DEC`, `.EGA`-as-palette, `ITEM.DAT`,
`ITEMTYPE.DAT`, `TEXT.DAT`) are emitted as JSON by
`scripts/extract_eotb2_dosvga.py`, each verified against this corpus's own
files (record counts, zero residue, and for `.DCR`/`.DEC` byte-exact
`setCount`/`decCount`/`rectCount` invariants matching the tables above).
New shared decode modules: `scripts/kyralib/items.py` (`ITEM.DAT`/
`ITEMTYPE.DAT`, shared layout with EOB1 — not yet wired into EOB1's own
extractor, out of scope for this pass), `scripts/kyralib/decorations.py`
(`.DEC`, shared DOS/Amiga layout), `scripts/kyralib/dcr.py` (`.DCR`,
EOB2-only), `scripts/kyralib/textdat.py` (`TEXT.DAT`, EOB2-only). **Closes
`eotb2-pipeline-wiring`.**

---

## Files

- **Library:** `scripts/kyralib/` (shared with EOB1; `format80.py` gained
  `decode_frame3` this session for EOB2's one RLE-compressed CPS;
  `items.py`/`decorations.py`/`dcr.py`/`textdat.py` added this pass)
- **Extractor:** `scripts/extract_eotb2_dosvga.py`
- **Assets:** `public/assets/eotb2/dosvga/{palettes,screens,textures,data}/`
  — 19 palettes + 8 `_ega` alternates, 116 CPS screens, 5 VCN wall texture
  atlases, 15 MAZ level grids, `item.json`/`itemtype.json`/`text.json`, 9
  `*_dcr.json`, 6 `*_dec.json`

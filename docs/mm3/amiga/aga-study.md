# Might & Magic III (Amiga): AGA version with the DOS pictures. Feasibility study (2026-12-27)

The idea: patch the user's own Amiga program so that it opens a 256-colour AGA screen and shows the DOS version's
pictures. Target: a stock A1200 (68EC020, 2 MB chip, no fast memory); 68020 code allowed; other machines are refused.
Nothing here has been run on an Amiga or in an emulator of one.
Round 1 is built (section "Round 1" below; test sheet `aga-test.md`).

Grades: **harness** = checked under Unicorn, **code** = read in the listings, **hyp** = estimate or assumption.
`R+x` = offset in the first code hunk, `OVn+x` = offset in overlay n, `DATA+x` = offset in the data hunk.

## Verdict

It can be done. The program puts its screen up through the operating system, and nearly all of its pictures go through
one painter and one tile routine, both of which widen to 256 colours without moving anything. The pictures should fit a
2 MB A1200 in their packed form, and a screen redraw is expected to take about as long as the original does on an
A500 (hyp).

## 1. Display set-up (code)

| What | Where | Five-plane assumption |
|---|---|---|
| Opens intuition and graphics, tries to close Workbench | `OV1+0x1C4` | none |
| Two `BitMap`s, depth 5, 320x200 (`A4+0x7168`, `A4+0x7190`) | `OV1+0x2C2..0x2F2` | the two `InitBitMap` depths |
| Two blocks of 40,000 bytes chip, planes 8,000 apart | `OV1+0x2F6..0x384` | sizes, `cmpi #5` |
| `OpenScreen` with a custom bitmap (`NewScreen` at `A4-0x350C`: 320x200, depth 5, lores) | `OV1+0x39C` | `NewScreen.Depth` in DATA |
| Borderless window on it; its `RastPort` and a second one | `OV1+0x3D0..0x45C` | none |
| Page flip: swaps `RasInfo->BitMap`, `MakeScreen`, `RethinkDisplay` | `R+0x9322` | none |
| Page copy: `BltBitMap` with plane mask `0xFF` | `R+0x9384`, `R+0x1EEC`, `R+0x1E5B` | none (the mask covers 8) |
| Palette: 32 words at `A4-0x12DC`, `LoadRGB4` | `R+0x92FE`, `R+0x6550` | count 32 |
| Fade in / out: 16 steps over 4-bit nibbles, `LoadRGB4` | `R+0x6550` | 32 entries |
| Pointer: `SetPointer` | `R+0xE2..` | sprite colours 17-19 |

There is no copper list of its own for the display and no direct write to the bitplane or colour registers (search of
all listings for `$dff` addresses: blitter, `DMACONR`, `VHPOSR` and audio only). Rows are 40 bytes (8 x 5, so AGA's
64-bit fetch is possible if the planes are 8-byte aligned, which `AllocMem` gives; hyp that the system then picks it).

## 2. Census of everything that draws

Method: every library call was assigned to its library base, and every routine that touches the blitter or one of the
page, `RastPort`, screen or palette globals was listed (code; not a harness footprint, so "closed" means closed over
these references).

| Path | Routines | Change for 8 planes |
|---|---|---|
| Sprite painter (all pictures, frames, sizes, mirroring) | `R+0x2398` / `+0x249A` / `+0x24DE` | **done in the proof** |
| Redraw over a kept rectangle | `R+0x1F64` | **done in the proof** |
| Tile blit (window frames) | `R+0x1436`, used by `R+0x15FC` | **done in the proof** |
| Text, rectangle fill, pens, draw mode (only JAM1 seen) | printer `R+0x3BC`, windows `R+0x188A` | none: pens stay below 32 and the fill clears the upper planes |
| `SetRast` | `OV4` | none |
| Save under a window (own `BitMap` in a block) | `R+0x1E00..0x1ED4` | size x5, depth byte 5, plane loop |
| Screen kept in `tmp.scr` (write, read back) | `R+0x19F0`, `R+0x1C4A` | length 40,000 -> 64,000 |
| Full screens (`.raw`), unpacked straight into plane 0 | `R+0x6056` | none in the code; the entries become 64,000 bytes |
| File copy and unpacking that borrow the hidden page | `R+0x7BE8..`, `R+0x5E24` | none (the page only gets bigger) |
| Ending film | `OV2+0x2BA` | painter calls; its own five palettes and screens |
| Teardown | `R+0x921C..0x923C` | the two `FreeMem` sizes |
| Intro (`MM3-Intro`) | separate program | not looked at; it can stay 32 colours |

The job is therefore small and concentrated: four blit sequences (done), about a dozen constants, the fade and the
film. The painter is the only large piece, and it is one piece.

Plane counts inside the painter: the unpack buffer is cleared `rows x 6` high (two places), cells are mirrored over
`rows x 6` (two places), three shrink loops count 6, and each masked blit is written out five times. The run-length
unpacker does not care how many planes there are.

## 3. Memory on 2 MB chip, no fast

Picture sizes: `python3 scripts/mm3_aga/budget.py` (estimate from the file tables, not a running game). "Form now"
converts each picture to the storage form the Amiga file has, because the program's draw lists say which form to read.

| | Amiga now | DOS, 9 planes raw | DOS, form now |
|---|---|---|---|
| Largest map's pictures | 282 KB | 772 KB | 526 KB |
| Median map | 188 KB | 376 KB | 274 KB |
| Held all the time (approx.) | 202 KB | 396 KB | 227 KB |
| All pictures (on disk, before archive packing) | 3.4 MB | 10.9 MB | 6.3 MB |

| Budget, worst map | KB | grade |
|---|---|---|
| Free chip after Kickstart 3.x, booted without Workbench / with it | about 1,900 / 1,700 | hyp |
| Program: root code and data, one large overlay, stack | about 300 | hyp (sizes of the hunks are exact) |
| Two screens (2 x 64,000) | 125 | code |
| Unpack buffer, grown from 22,200 to 72,000 bytes | 70 | harness (largest DOS cell 68 KB) |
| Music and effects | about 80 | hyp |
| Pictures (526 + 227) | 753 | estimate |
| **Total** | **about 1,330** | leaves 350-550 KB |

So the DOS pictures fit, if packed pictures stay packed. All-raw would not be safe (about 1.75 MB). If the margin turns
out smaller, in this order: run-length for more sheets (needs the draw-list flags patched), free the "always" pictures
that are not on screen (portraits of absent members, spell effects), and only then fewer planes for walls. Fast memory
is not needed; with it, code and packed pictures can sit there and the processor stops competing with the display.

## 4. Speed (hyp throughout)

Basis: cookie-cut blit about 1.13 us a word; a view of 216 x 128 pixels is about 1,730 words a plane; a redraw paints
about 2.5 such layers; processor access to chip memory about 0.56 us a long word.

| One full-view layer | 5 planes | 8 planes |
|---|---|---|
| Masked blit | 10 ms | 16 ms |
| Unpack, the program's word loop on an A1200 | 19 ms | 28 ms |
| Unpack, 68020 long-word loop | - | about 11 ms |
| Clear of the unpack buffer (blitter) | 6 ms | 9 ms |

A whole redraw: about 115 ms for the original on an A500, about 130 ms for 8 planes with the unpacker unchanged,
about 90 ms with a 68020 unpacker.

**Display DMA decides it.** Eight lores planes at the old fetch width take almost every memory slot of a displayed
line, roughly halving what is left for blitter and processor. With 64-bit fetch (FMODE 3) they cost little. Making
sure the screen gets that fetch mode is the first thing to test.

**68020 chunky painter instead?** Compose one byte per pixel in chip memory (opaque runs copied as long words, no
masks), then convert to planes once. Estimate without fast memory: 35 ms composing plus 20-30 ms converting, so not
clearly faster than about 90 ms, for a full rewrite of the painter, its mirroring and shrinking, and a fight with text
and windows drawn by the system on planar pages. Bitfield and scaled addressing help the shrink and mirror loops in
either design. Recommendation: planar blitter; reconsider only if fast memory becomes the target.

## 5. Files

- `.cc` directory: 16-bit count, then `u16 key, u32 offset, u32 size` (data-structure.md, confirmed). Offsets and
  sizes are 32-bit, so entries may grow. The directory buffers are fixed (81, 117 and 241 entries), so the entry
  count must not grow. Entries are LZ77; a converter needs a compressor (a literals-only stream is already valid, at
  9/8 size).
- Sheets keep the Amiga layout with 9 planes instead of 6 (mask + 8) in all three forms. The largest DOS sheet raw is
  231 KB (81 KB run-length).
- Hard disk install only: the converted set is about twice the size, too much to repack onto the original disks.
- No new loader: the program's own loader reads the rebuilt archives. The patched program is a second executable
  beside the original, with its own data drawer.
- All 307 pictures looked for have a DOS file under the same name (budget.py). They are not frame-for-frame equal:
  in the comparison running beside this study (`tools/mm3/dos/compare.ts`, `build/mm3-dos/compare.json`, 310 files)
  106 files differ in frame count and 1,437 of 2,201 frames have the same box. The converter therefore builds each
  sheet with the **Amiga's** frame numbering, taking DOS frames through a frame map and placing them where the Amiga
  pixels would lie (the rule of `tools/mm3/dos/compose.ts`). See `../dosvga/remake-art.md` when it exists.
- Palette split: entries 0-31 stay the Amiga game palette (text, fills, pointer, anything not converted), 32-255 take
  the DOS colours. The DOS pictures use 254 distinct colours; folding them into 224 moves a colour by at most 3 steps
  of 63.

## 6. How the code is changed

- A patch script on the user's own files, as for Black Crypt: check the executable's hash, write a new file into
  `build/`, never commit it.
- **In place** where possible. The proof shows that the blit sequences fit: a loop is shorter than five copies.
  Constants are changed where they stand. Relocation entries that pointed into replaced instructions are turned onto
  dead bytes, so the file keeps its length and the overlay table stays right.
- New code (AGA / 68020 check, 256-colour fade, a faster unpacker) goes on the end of the first code hunk. That moves
  every overlay in the file, so the `HUNK_OVERLAY` table's file offsets must be rewritten. Not yet done or tested.
  The alternative, a separately loaded module, avoids it.
- Overlays: only `OV1` (screen set-up) and `OV2` (film) need changes, both constants.
- Refusal: before the screen opens, require graphics.library 39, AGA chips (`GfxBase->ChipRevBits0`) and
  `AttnFlags` 68020; otherwise say so and leave. The original executable stays untouched for other machines.
- **Copy protection:** the patch keeps clear of `OV3` altogether; the manual check there was not read. Whether the
  program checks its own image anywhere was not looked into; a live test would show it.

## Proof (harness)

`scripts/mm3_aga/patch_painter.py` widens the painter, the redraw routine and the tile blit in a copy of the user's
executable (`build/mm3-aga/painter-test.bin`, same length; **not a playable game**, the screen is still 5 planes).
`verify_painter.py` draws made-up 8-plane sprites with it and compares with the original 5-plane painter run twice
(planes 0-4, then planes 5-7), so the reference is the game's own code:

- 2 seeds of 140 cases: no difference. Raw, one-mask-row and run-length cells, full, 3/4, 1/2 and 1/4 size, mirrored,
  clipped, two-cell frames, cells taller than 113 rows, redraw, tiles.
- Controls fail as they must: unpatched painter (136 and 134 of 140 different), one shrink loop left at 6 planes (18).
- The blitter, including `BLTSIZV` / `BLTSIZH` (needed: 9 planes x 114 rows passes 1,024), is our own model, run on a
  68000 core. Timing, real AGA behaviour and the 68020 are not tested.

## Round 1 (built 2026-12-27)

`scripts/mm3_aga/`: `patch_game.py` (the program), `convert_cc.py` (the archives), `install.py` (ready folders in
`build/mm3-aga/`), `verify_game.py` (checks). Pictures are still the Amiga ones with three empty planes.

**Program.** Painter patch; the constants of the census (screens, both `InitBitMap` depths, `NewScreen.Depth`,
plane pointers, `FreeMem`, `tmp.scr` length, window save-under, unpack buffer 22,200 -> 72,000). New code is appended
to the first hunk (about 5 KB, 8 relocations) and the 8 overlay offsets in the overlay table are rewritten:

- machine check in front of the start-up code (68020, graphics 39, Alice and Lisa), a message and return code 20;
- `OpenScreenTagList` in place of `OpenScreen`;
- palette load and fade through `LoadRGB32`, 256 colours: 0-31 the game's, **32-63 the same again** (see below),
  64-255 black (the table round 2 fills);
- hooks on the page flip and on the free routine that write `PROGDIR:mm3aga.txt` (fetch width read from the live
  copper list, free chip memory).

**Archives.** Sheets: `raw` and `row` cells get three empty planes appended, run-length cells a skip over them; the
tile sheet `scroll.dat` gets 48 zero bytes before each mask; the 11 screens grow to 64,000 bytes. 437 sheets, 11
screens and the tile sheet converted, 89 entries kept byte for byte, recompressed with our own LZ77 writer.

**The program's 3/4 shrinker spills** (harness): for a cell 16 pixels wide or less it puts bits of one plane into
the next, in the original too. On 8 planes the spill of the fifth plane lands in the sixth instead of being lost,
hence colours 32-63 = 0-31. With 256-colour art a spill would give wrong colours: round 2 has to mend the shrinker.

| Checked (all under Unicorn, `verify_game.py`) | Result |
|---|---|
| own hunk and overlay loader, original against patched | only the listed places differ; 8 overlays found, relocations equal; control: old overlay table rejected |
| machine check, 5 refusals, Workbench start | as intended; control: original goes on on a 68000 |
| set-up routine with fake libraries | same 21 calls but two; only the three sizes differ; 8 plane pointers per bitmap |
| fades and palette loads, 332 loads | as the original in colours 0-31, delays, flag |
| window save-under, 12 rectangles | all 8 planes back; control: original restores none of 4 |
| program's unpacker on the 449 converted entries | 0 wrong |
| patched painter on every frame of every converted sheet (2,938) and the 20 tiles, against the original painter on the original sheets | 0 different (7 frames with the spill above); controls: unpatched painter 259 of 259 different, patched painter on unconverted stored-plane sheets 184 of 193 |

Each frame was drawn with one set of flags, not all. The operating system, the real blitter, the 68020 and all
timing are untested.

**Memory asked for, worst map** (`verify_game.py memory`): program 234 KB, screens 125, unpack 70, pictures 202 +
379 (estimate), music 80 (guess): about 1,090 KB, against 893 KB for the original. Not counted: copper lists,
system allocations, temporary load buffers.

**Self-check:** the first hunk holds a routine at `R+0x1F44` that adds up the words of a loaded segment. No call of
it and no pointer to it was found; whether anything reaches it is not established. It was not touched. If a patched
program misbehaves late or refuses to go on where the original does not, that is to be reported, not worked around.
The copy-protection overlay was not read or changed.

**In the way of the DOS pictures (round 2):** (1) a converter from the DOS files into the Amiga sheet forms, using
the frame map of `tools/mm3/dos/` (`../dosvga/remake-art.md`); (2) the colour table: 192 entries are free (64-255),
or 224 once the shrinker no longer spills, then filled into the program's table; (3) the 3/4 shrinker; (4) memory to
be measured from the round 1 report before choosing forms. Sizes, the fade and the unpack buffer are ready.

## Design recommended, and alternatives

**Recommended:** same program, 8 planar bitplanes through the system (depth 8, FMODE 3), the painter widened in place,
pictures converted offline into the program's own sheet forms inside rebuilt archives, split palette, hard disk, later
a 68020 unpack loop.

Alternatives: (a) 6 or 7 planes with a shared 64 or 128-colour palette, faster and smaller but visibly reduced art;
(b) a 68020 chunky painter with conversion, better only with fast memory.

## Risks

1. Fetch mode: without 64-bit fetch the redraw could be about twice as slow.
2. Memory is estimated, not measured; the program's own use and fragmentation are unknown.
3. Whether the unmodified game behaves on an A1200 at all (timing loops, sound) is not known.
4. The painter moved from 1.0 to about 1.6 times the blitter work; animation may visibly slow.
5. DOS frames that differ in count or box need the frame map; some views may need hand review.
6. A self-check of the executable, if there is one.

## Order of work

| Round | Content | User test |
|---|---|---|
| 0 | none: run the original on the test settings below | does it run, how fast a turn feels |
| 1 | AGA/020 check, 8-plane screen, constants, save-under, `.raw` length; **Amiga** pictures converted to 9 planes (upper planes empty) | looks exactly as before; speed; free memory |
| 2 | converter for DOS sheets and screens (frame map, palette, compressor), 256-colour fade | walls, monsters, portraits |
| 3 | film, leftovers, 68020 unpacker | a fight, windows, the ending |
| 4 | fixes from the tests; intro only if wanted | play |

About 4 to 6 agent sessions, each roughly one to two hours, between the user's tests (a guess).

## First test: Amiberry settings

Model A1200; chipset AGA; CPU 68EC020 (24-bit addressing), speed "A500/A1200 original" (not fastest), cycle-exact CPU
and blitter **on**, immediate blitter **off**, JIT off; chip RAM **2 MB**, slow 0, Z2 fast 0, Z3 0; Kickstart 3.1
A1200 (40.068); a hard-disk directory or HDF that boots Workbench 3.1 (or only its startup-sequence) holding the game
with its `MM3-...:` assigns.

As `.uae` lines (names as WinUAE configs use them; check them in the GUI):

```
chipset=aga
cpu_model=68020
cpu_24bit_addressing=true
cpu_speed=real
cpu_cycle_exact=true
blitter_cycle_exact=true
cycle_exact=true
immediate_blits=false
cachesize=0
chipmem_size=4
bogomem_size=0
fastmem_size=0
z3mem_size=0
```

# Might & Magic III (Amiga): AGA version with the DOS pictures. Feasibility study (2026-12-27)

The idea: patch the user's own Amiga program so that it opens a 256-colour AGA screen and shows the DOS version's
pictures. Target: a stock A1200 (68EC020, 2 MB chip, no fast memory); 68020 code allowed; other machines are refused.
Sections 1 to 6 were written before anything was built. Rounds 1 to 3 are built and run in Amiberry, never on a real
Amiga (sections "Round 1" to "Round 3" below; test sheet `aga-test.md`).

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
  the DOS colours. The DOS pictures use 254 distinct colours. (Built in round 2: they take entries 32-255, and
  folding moves a colour component by at most 28 of 255, not the "3 steps of 63" first estimated here.)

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

**The program's 3/4 shrinker** (harness): for a cell 16 pixels wide or less it never clears the high byte of its
table index, so from the second row on it reads past the table and garbles the cell, on the original's 5 planes too.
Round 1 described this as bits spilling from one plane into the next, which was wrong. Round 1 gave colours 32-63 the
values of 0-31 to hide it; round 2 replaced the routine.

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

## Round 2 (built 2026-12-27): faster drawing, then the DOS pictures

Everything below ran in Amiberry (A1200, 2 MB chip, 68EC020, no fast memory, cycle-exact). An emulator is not a real
A1200.

### Where the time went, and what changed

`scripts/mm3_aga/timing.py` makes a timing copy (under `build/` only) that counts time in chosen routines with the
system's E clock; `emu.py` reads the counters. Changes to the program (`patch_game.py`):

| Change | Why |
|---|---|
| page copy: blitter for one half, processor `movem` for the other, at once | `BltBitMap` over 8 planes was slow |
| page flip: `ChangeVPBitMap` and its safe message instead of `MakeScreen` + `RethinkDisplay` | the rebuild of the copper list took about 40 ms |
| run-length unpacker: long words, 68020; the buffer is not cleared by the blitter first | one pass instead of two |
| the three shrinkers rewritten to pack four source bytes in registers | the largest processor cost of a redraw |

Two traps met with `ChangeVPBitMap`: the program has already put the new `BitMap` into `RasInfo`, so the call saw no
change (it now gets the old one back for the call); and without waiting for the safe message the next picture was
drawn into the page still on screen (a monster flickered in 7 of 60 screenshots; 0 of 60 after).

Mean time per call in milliseconds (E clock, one scripted place; the view painting differs with the scene):

| | original | round 1 | round 2, DOS pictures |
|---|---|---|---|
| page flip, standing | 29.9 | 38.8 | 9.5 |
| page copy, standing | 26.8 | 46.9 | 21.4 |
| view painting: standing / turning / walking | 68.6 / 45.9 / 37.9 | 107.2 / 73.4 / 88.0 | 77.9 / 54.3 / 51.8 |
| sum of the three: standing / turning / walking | 125 / 105 / 96 | 193 / 159 / 174 | 109 / 87 / 82 |
| whole redraw: standing / turning / walking | 254 / 227 / 209 | - | 222 / 193 / 180 |

So a redraw is now quicker than the original's, although the view painting alone is still 14-37 % slower; the flip and
the copy more than make up for it. Picture changes in a fight, counted from screenshots (coarse): 17-18 in 4 s against
17 for the original (round 1: 12).

### The DOS pictures

`tools/mm3/dos/aga_cells.ts` lays each DOS frame into the Amiga cell it stands for (same position, size and storage
form, so the program's draw lists stay right); `dos_pictures.py` makes the palette and writes the cells;
`convert_cc.py` puts them into the archives. `install.py --amiga` keeps the Amiga pictures.

| DOS art now | Still Amiga |
|---|---|
| walls, floors, sky, outdoor ground and scenery, objects, monsters, portraits, buttons and icons, town-service pictures, the play screen's backdrop: 2,027 frames of 290 sheets | title, intro, ending film, lost party's scene, the other full screens, water, three floor traps (`flrbeam`, `flrelec`, `flrsper`), 2 frames, window borders, fonts, text, pointer |

Things the comparison turned up:

- **Frame ornaments.** The Amiga scenery cells that reach under the view carry a copy of the ornament of the frame
  (or are cut round it); the DOS cells do not, because the DOS game draws its frame over the view afterwards. So the
  converter takes the composer's own places of each cell and puts the DOS backdrop's pixel where the cell carries the
  ornament. The browser remake is not affected since it draws the program's frame pass over the view (`R+0x86A8`, game-rules
  45.17); without that pass it would lose most of the ornament (measured 2026-12-28).
- **Cell forms.** Some run-length cells have exactly a raw cell's packed size; `amigaForm` in
  `tools/mm3/dos/bitmaps.ts` takes them for raw. The converter tries the run lengths first. `amigaForm`
  now does too (39 cells in 12 files); the frame map made with it is byte for byte the same as before.
- **Frame map.** `water.vga` and two trap files are different pictures in the DOS game and stay Amiga. Every other
  frame whose outline agrees badly was looked at on a contact sheet: the same object drawn differently.

### Memory

| Measured (`mm3aga.txt`), town, fight, outdoors | bytes |
|---|---|
| free chip before the screen opened | 1,742,632 |
| lowest free chip seen (inn visit) | 572,176 |
| smallest largest block seen | 450,936 |

Estimate from the files: the map with the largest set of pictures needs 553 KB of them (round 1: 388, original: 289),
69 KB more than the starting town, so about 500 KB should stay free in the worst case. Loading time was not measured;
the installed folder is about 8 MB.

### Checked

| `verify_game.py` / `verify_painter.py` (Unicorn, our blitter model) | Result |
|---|---|
| `program`: loader, machine check, set-up, palette and fades over all 256 colours, save-under, report, page copy, flip, closing | all pass, with controls |
| `shrink`: the three new shrinkers against the original painter (3/4 narrow cells against the original with its table index cleared) | 0 different |
| `pictures`: Amiga-converted frames and tiles, the program's unpacker on every staged entry | 0 different, 0 wrong |
| `dos`: every DOS frame drawn plain and mirrored against the field it was built from | 3,961 of 3,961 equal; control one pixel aside: none equal |
| `verify_painter.py` | 0 of 420 different |

In Amiberry: title, new game, town, inn, fight, a walk outdoors, an arrow in flight, the casting screen and spell
list, save, load, quit. Not tried: a spell's picture, sound by ear, shops other than the inn, dungeons, the ending, long
play, loading times, a real A1200. Screenshots were looked at for the places above; most converted frames have only
been checked by the harness, not by eye.

## Round 3 (built 2026-12-28): one showing a redraw, pictures kept ready, fast memory measured

All in Amiberry (A1200, 2 MB chip, 68EC020, cycle-exact); no real machine.

### Why a redraw painted, showed and copied twice

- **The paintings are two different draw lists** in one printed text (`OV4+0x5020`, `+0x504E`, `+0x7218`): the view
  (`A4+0x21FE`), then the frame with its compass and ornaments (`A4+0xCBE`, `R+0x86A8`). Both are needed.
- **The second showing and copy are redundant.** The control codes `b`, `d`, `k`, `q` behind a 3 raise `A4-0x350E`
  ("inset off", `R+0x59A..0x5B4`; nothing else does). At its end the printer (`R+0x119C`) flips and copies, and if the
  counter is set calls `R+0x314`, clears the counter, and flips and copies again. `R+0x314` only puts four words of the
  window's record back; it draws nothing. After the first round both pages are the same, so the second shows the same
  picture. Every caller (view, windows, fights, services, film) comes through this one place. The original does the same.
- One case needs the second round: while a window is being opened (`A4-0x33B2` set) the first is left out. The patch
  shows and copies once if either the counter is set or no window is being opened.
- Proof (harness): the whole printer on 240 made-up texts: same pages, windows and counters at the end; 72 of them
  were shown twice before.

### Pictures kept ready

A picture that must be unpacked, shrunk or mirrored is prepared straight into a block of 256 KB chip memory and drawn
from there the next time. The block is used round and round; a new picture takes the place of the oldest. A table of 128
places holds sheet and frame, size, mirroring, the painter's variables and a sample of the packed source (nine longs,
compared at every use). Freeing a sheet forgets its pictures. The block is taken only when 512 KB are free, given back when less
than 192 KB are, when the program is refused memory, and at the end. Without it the painter works as in round 2.

Also: the blitter gets every memory cycle while the processor could only wait for it; the last plane of a picture is
drawn while the next one is looked up; free memory is asked for at every 16th flip, not at each; the blitter copies
70 % of the page instead of half.

### Times

Mean milliseconds (E clock, one scripted run each; scenes and the fight vary a little between runs). "Period" is the
time from one redraw to the next.

| | original | round 2 | round 3 | original, 8 MB fast | round 2, 8 MB fast | round 3, 8 MB fast |
|---|---|---|---|---|---|---|
| view and frame painting, standing | 137.8 | 155.6 | 74.4 | 110.2 | 136.8 | 65.6 |
| page flip(s), standing | 60.0 | 17.4 | 4.7 | 34.0 | 15.6 | 5.4 |
| page copies, standing | 53.2 | 42.8 | 20.3 | 52.4 | 40.6 | 19.2 |
| whole redraw, standing | 255 | 221 | 103 | 199 | 195 | 92 |
| whole redraw, turning | 226 | 193 | 102 | 172 | 178 | 88 |
| whole redraw, walking | 232 | 204 | 105 | - | - | - |
| whole redraw, fight | 176 | 165 | 105 | 139 | 136 | 91 |
| period, standing | 282 | 256 | 140 | 222 | 222 | 120 |
| period, turning | 263 | 238 | 147 | 194 | 206 | 120 |
| period, walking | 260 | 236 | 142 | - | - | - |
| period, fight | 204 | 200 | 141 | 163 | 164 | 121 |

The walk with fast memory met something else on the way in each run, so it is left out. In another scene of the same
place round 3 took 121 instead of 103 ms.

**Game pace.** Nothing in the main loop waits, so everything counted in redraws runs faster than in the original:
figures standing about move twice as fast (7 instead of 3.5 steps a second), a held arrow key walks and turns about 1.8
times as fast, a fight's pictures come 1.4 times as fast. Also counted in redraws: missiles in flight, the pause after finds
(`R+0x7ABC`, half the delay setting), the monsters' move at the third redraw after a step. Rules, the clock (it goes by steps and
rests) and music are not touched. The user played it and likes the pace, so there is no brake.

### Memory

| Stock machine | bytes |
|---|---|
| lowest free chip: town / outdoors, save, load, back to town / inn, map, rest | 413,688 / 334,144 / 308,472 |
| smallest largest block | 187,232 |

The largest map needs 69 KB more than the starting town, so about 240 KB should stay free at worst (estimate); below
192 KB the block is given back.

### Fast memory

`emu.py --fast 8` (`play.sh aga 8`) sets `fastmem_size=8`: a card at `$200000`, stock 68EC020 at its normal speed. A small
program of ours timed it: a long read costs 0.31 us there against 0.68 us in chip memory, a word read the same as a long,
so the emulator treats it as 32 bits wide with next to no waiting. A real board may differ.

| Where things are | none | 8 MB fast |
|---|---|---|
| program code, data, 40,000-byte stack | chip | fast |
| packed picture sheets (the program asks for `MEMF_CLEAR` only, `R+0x5CF0`) | chip | fast |
| sheets loaded through `R+0x5F8E` (asked for as chip), screens, unpack buffer, kept pictures | chip | chip |
| free chip in the town | 413,688 | 1,210,104 |
| free fast in the town | - | 7,594,048 |

So the program already puts there what may go there. It saves the original 21 to 24 % of a redraw and round 3 11 to 14 %: the
blitter's work stays in chip memory. A second store of prepared pictures in fast memory is not worth it: 95 % already
come from the chip store in a long run, and a copy to chip would cost a good part of what unpacking does (estimate). A
faster processor was not tried. Pictures with fast memory were compared at three places only.

### Tried or looked at, and left out

| Step | Why |
|---|---|
| second unpack buffer | in a long run 5 % of the pictures were still prepared anew; with the blits nearly left out both paintings together took 9 to 28 ms, look-ups included |
| copying only the changed part | at most about 10 ms of 140; every place that draws on the page would have to mark it, and one missed leaves a stale page |
| plain copies for pictures without holes | about 8 ms of 140 (sky, ground, front walls: 95 of the 100 cells with a one-row mask have none); they lie 8 pixels off a word, so they would need shifted copies and extra blits for the edges |
| larger store (320 KB) | no fewer pictures prepared than with 256 KB |

What is left of 140 ms standing: painting 74 (at least 46 of it blits), copy 20, flip 5, the rest of the printer 4, and
about 37 outside the redraw (game logic and building the lists).

### Checked

| | Result |
|---|---|
| `verify_game.py program` | all pass; new: printer, memory block taken, given back, taken again |
| `verify_game.py kept` (new): made-up lists drawn with and without the store, sheets freed and replaced | 312 lists each: plenty of room, 40 KB of room, frees not seen: 0 different; the control (no sample, frees not seen) differs in 2 of 78, so it can fail, though not often |
| `shrink`, `pictures`, `dos`, `verify_painter.py` | 0 different; controls differ as they must |
| Amiberry, bursts of 145 screenshots at three places, round 3 without and with fast memory against round 2 | every 16 by 16 patch also occurs in round 2 at that place, but for the health bars and one face of party members hurt in the fight; no half-drawn or stale page |
| Amiberry, the installed archives (the comparisons above used an earlier conversion, the same for both rounds; since then `mm3:extract` also names the map tiles, the frame's figures and the healing picture, so these are DOS pictures too now): town, map, outdoors | right; times as in the table |
| Amiberry, by eye: out of the town, a shot, control panel, save, load, back in, quick reference; inn, sign-in, a hireling's window, casting window, map, rest; a fight with attacks | right; seven of the inn run's pictures are equal to round 2's, the others differ in moving parts |

Not tried: a dungeon, a spell's picture, other shops, the ending, long play, a real A1200, sound by ear.

## The original on a 68000 (built 2026-12-28)

`python3 scripts/mm3_aga/patch_68000.py` writes `build/mm3-aga/install-68000`: the user's own 32-colour program, 68000 code
only, archives untouched. `bash scripts/mm3_aga/play.sh 68000` opens it (`68000-orig`: the original on the same machine).

Amiberry only, one scripted run each, never a real Amiga: 68000, 1 MB chip (ECS blitter chip) + 512 KB slow memory, Kickstart 3.1.

| Time from one redraw to the next, ms | original | patched |
|---|---|---|
| standing in the starting town | 630 | 180 |
| turning there | 570 | 206 |
| a fight | 383 | 194 |
| standing, with 8 MB fast memory | 570 | 173 |
| standing, Kickstart 2.05 | - | 180 |

**What it does**

| Step | Standing, ms (prototype, one after the other) |
|---|---|
| page shown and copied once (`R+0x119C`) | 626 -> 531 |
| flip through `ScrollVPort` + `WaitTOF` (Kickstart 2 up) in place of `MakeScreen` + `RethinkDisplay` | -> 492 |
| page copy as one plain blit (20 ms; waited for, because loading borrows the hidden page) | -> about 470 |
| prepared pictures kept in 160 KB of chip memory; no wait between pictures; the blitter gets every cycle while the processor waits | -> 180 |

- The program's own unpacker, shrinkers and mirroring still make every picture; the finished one is copied into the store.
  The store is taken when 320 KB of chip memory are free, given back below 96 KB or when the program is refused memory.
- Each picture has four possible places in the table. With two, as in the A1200 build, three pictures of one view fell on the
  same pair with fast memory and one was prepared anew at every redraw (211 ms). The A1200 build still has two.
- Memory: 390 KB of chip memory free in the town with 1.5 MB. With 1 MB in all there is no store, only the smaller gains.
- Kickstart 1.3 with Workbench 1.3 (1.5 MB; 1 MB chip; 512 KB chip + 512 KB slow): title, new game, town and turning
  work; there the start script needs `assign FONTS: fonts` without `ADD`, and full names in place of `""`. With 3.1 and 1 MB the
  original stops with a software failure at the title.
- What is left of 180 ms: painting 72 (nearly all blits), copy 22, flip 17, about 60 outside the redraw. The program's multiply
  and divide routines run about 38 times a redraw, so faster arithmetic would gain next to nothing.
- Game pace: as in the A1200 build, whatever is counted in redraws runs faster (figures about 3.5 times, fights twice).

**Checked** (`verify_68000.py`, Unicorn, our blitter model, which finishes at once): 20 places changed and nothing else, overlays
(`OV3` too) unchanged; page copy, flip, printer; more than 400 made-up picture lists against the unpatched program, with
the store, with little room, without it: 0 different. Controls differ, the one without the source's sample not in every short
run. Cells above 170 rows are left out: there the original does not clear its buffer (one such picture in the files, not a
packed one). By eye: town, turning, a fight. Not tried: dungeons, shops, save and load, spells, sound, long play.

**A trap:** an emulated machine with 1 MB chip and the oldest blitter chip draws garbage from anything above 512 KB; no real
machine is built so. Set `chipset=ecs_agnus`. The patch needs no ECS.

**Idea not built:** plain copies for pictures without holes (an estimate: 10 to 20 ms).

## 64 colours on a 68000 (built 2026-12-28)

`python3 scripts/mm3_aga/patch_ehb.py` writes `build/mm3-aga/install-ehb`: the faster 68000 program on 6 planes in half-bright
mode, with the DOS pictures (the same 2,255 frames as the A1200 build). `play.sh ehb` opens it. It needs 1.5 MB of memory and an
Amiga that has the mode (all but some early A1000s).

| Time from one redraw to the next, ms (Amiberry, as above) | original | 32 colours, faster | 64 colours |
|---|---|---|---|
| standing in the starting town | 630 | 180 | 219 |
| turning there | 570 | 202-206 | 248 |
| a fight | 383 | 194 | 218 |

- **Colours** (`ehb_pictures.py`): 32 free ones and their half-bright copies, one set for the whole game. Text, windows, pointer and
  wipes ask for colours by number, so 15 numbers keep the program's colour, four more get one very like it, and the rest are chosen
  for the DOS pictures (each number in turn takes the best of all 4,096; tints on greys count more). Pictures that stay Amiga get
  the numbers nearest to their colours. The ending film loads palettes of its own, so its pictures only get an empty plane.
- **Program**: the places that count planes, as for the A1200 build, with 6; screen depth and mode; the 32 colour words; a clear in two
  blits, since 7 planes times 147 rows pass the old blitter's 1,023; a clear register in the 3/4 shrinker, whose fault on
  pictures of 16 pixels or less is mended here. `OV3` is not touched.
- **Memory**: 145 KB of chip memory free in the town with a store of 192 KB; its pictures take 378 KB, the heaviest map's 422 KB.
  The store is given back when less than 64 KB are free or the program is refused memory.

**Checked** (`verify_ehb.py`, Unicorn, our blitter model): 6-plane pictures against two runs of the original (planes 0 to 4, plane 5):
180 lists with and without the store and 300 single pictures, tall, narrow, tiles and redraw among them, 0 different; the
control differs. All 2,849 different frames of the converted archives drawn by the patched program: 0 different from the cell. The
first frame of 353 sheets was looked at. In Amiberry: title, town, turning, a fight, outdoors, saving there and loading it again from the
title, Kickstart 1.3 and 3.1.
Not tried: dungeons, spells, the ending film, sound, long play.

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

## Where a 68020 could still help (review 2026-12-28; settled by round 3)

The review's list was measured in round 3. Corrections to it:

- The "two paintings" of a redraw are two different lists, so leaving a round out saves one flip and one copy (about 31
  ms), not 109.
- The rest of the program is not 4 ms but about 37 ms between two redraws; the 4 ms were only the printer's own.
- The 62 flips against 28 visible changes are the second, redundant showing.

Still open, small: copying only the changed part of the page (about 10 ms), plain copies for pictures without holes (about
8), the 37 ms of game logic and list building (not looked into).

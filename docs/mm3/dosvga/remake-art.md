# MM3 remake: showing the DOS VGA pictures

Presentation only: the engine (Amiga rules, Amiga draw lists) is unchanged; no state, memory or dice are touched.
Round 1 built the painter and the frame map; round 2 wired them into the shell. Grades: **harness** = compared
with the DOS program's own code under Unicorn; **code** = read; **hyp** = guess.

## Pieces (`tools/mm3/dos/`)

| File | What |
|---|---|
| `paint.ts` | the VGA driver's blitter (`vga`+0x1D70) |
| `paint_oracle.py`, `vectors/paint.json.gz` | its oracle |
| `vga_extract.py` | `.CC` -> `public/assets/mm3/dosvga/engine/sheets.json` (palette, shrink patterns, picture files' bytes) |
| `translate.ts`, `match.ts` | which DOS frame stands for each Amiga frame -> `engine/map.json` |
| `compose.ts`, `bitmaps.ts` | an Amiga draw list painted with DOS pictures into an RGBA picture |
| `compare.ts`, `listcompare.ts`, `render.ts`, `files.ts` | the measurements below (Node tools) |
| `contact.ts` | contact sheets for looking at the frame map (`build/mm3-dos/`) |
| `../remake/vga-layer.ts` | the shell's art layer |

npm script (in `package.json`; run after `mm3:extract`, and again whenever that changes):

```
"mm3:extract:vga": "python3 tools/mm3/dos/vga_extract.py && npx tsx tools/mm3/dos/translate.ts",
```

## The blitter (harness)

Flags, after `and 0x303` unless bit 15 is set:

| Bits | Effect |
|---|---|
| 0 | mirror; full size: origin `x + xoff + width - 1`; shrunk: `x + kept(xoff + width)` |
| 1 | clip to columns 8..223 |
| 8..9 | shrink: rows and columns dropped by a 16-bit pattern (`vga`+0xB6A; 16, 11, 7, 4 of 16 kept), offsets scaled by the same count |
| 15 | enlarge by 2 (bit 14: by 3); no mirror, no clip |

Rows outside 0..199 are skipped; nothing else clips, so unclipped pixels wrap into the next row. Quirks kept: a mirrored
clipped row stops at column 9, and one that starts left of the window is not clipped; a clipped run entering the window
part way counts 216 columns from the edge; the window test is signed (a picture hundreds of columns off the edge copies
garbage); enlarging only works with a left edge of 0..255 (not ported beyond that, no view uses it).

Compared: 2,080 draws of 260 made-up sheets (1,003 shrunk, 121 enlarged) by screen hash, 0 different; 1,607 draws of the
user's pictures (4 frames of each sprite file; full size, mirror, clip, shrink), 0 different, 1 without verdict (a word
store at offset 0xFFFF, which Unicorn puts outside the segment). Null controls: one column off, mirror or clip dropped,
or wrong shrink patterns all fail. The row table (`y * 320`) and screen segment are set by the harness (the driver
fills them at start-up: not read).

This answers most of TODO `mm3-dos-blit-variants`: the other variants are clip, shrink, their mirrored forms, and zoom.

## The two copies' pictures (`compare.ts`; measured over every sprite file both have)

310 files, 2,201 frames compared:

| | files or frames |
|---|---|
| same frame count | 204 of 310 files |
| same offset, width and height | 1,437 of 2,201 frames |
| drawn pixels span the same rectangle, drawn at the same point | 1,882 |
| same mirroring axis (`2 * xoff + width`) | 1,642 |
| DOS frame i most like Amiga frame i | 1,802 |

"Same number, same place" therefore holds for silhouettes in most files but **not** generally:

- **Monsters**: most have 12 DOS frames against 6; Amiga frame k is DOS frame 2k (for 43 to 63 of 68 such files per
  frame number; the rest mostly frames that look alike). Offsets and widths differ (the Amiga trims), ink agrees.
- **Wall sets 1 to 3**: the Amiga has one frame more. It stores some pieces already mirrored (frame 5 = DOS 4 or 5
  mirrored), and the pillar frame as two halves (wl1/wl2 frames 10 and 13 = DOS 10; wl3 11 and 15 = DOS 11).
- **Outdoor scenery**: 9 Amiga frames against 3; frames 3 to 8 are ready-made far sizes and mirror images, which the DOS
  driver makes by shrinking and mirroring.
- **Water**: 25 Amiga tiles against one DOS sheet drawn under all the ground (at 8,67).
- **Different pictures**: `flrbeam.pic`, `flrelec.pic` (Amiga kept for the latter), `shakle.pic` placement, `topj.vga`.
  Town wall sets are the same drawings recoloured (the DOS town is blue where the Amiga's is grey).
- **Names**: `snowtree.vga` = DOS `snotree.vga`, `firelizrd.mon` = `firelzrd.mon`. No DOS file under the same name:
  `scroll.dat` (window border), the ending film's files (the DOS ending is a different film).
- **Split pictures**: the DOS game holds `guild.out` in `guild1/2.out` and `train.out` in `train1..4.out`. The
  extractor keeps them as `name`, `name#1`, ...; the matcher looks through all their frames and takes the closest
  (the map's `p`). All 16 frames of the two were looked at and agree (the DOS program itself was not read).
- **Raw screens** (7): the DOS ones are 320x200 bytes. `back.raw` is the same layout (colour closeness 0.95).
- **Fonts**: the DOS font is not decoded; keep the Amiga disk fonts.

## How a list is painted (`compose.ts`)

Per item: the DOS frame from `map.json`, mirrored by the item's bit 0 (flipped for pre-mirrored pieces), shrunk by the
item's Amiga level (hyp: the DOS program's own levels for objects and monsters are not traced; sizes are 11/16, 7/16,
4/16 against 3/4, 1/2, 1/4). A plain full-size picture keeps the engine's draw point; a mirrored or shrunk one is
centred on the Amiga picture's bottom line. Amiga bits 14/15 (storage form) are dropped; any low bit clips to the window,
as `R+0x2398` does. Water: the DOS sheet once, before the first item that is not sky. Without a DOS picture the Amiga's
is painted in the Amiga's colours (`painter.fallbacks` lists them).

`map.json` is worked out from the pictures (silhouette and colour at the same place), not typed in. 279 files, 1,811
frames, 548 under another number or form. Looked at by contact sheet, frame by frame: all 81 monster files (no wrong
pose found; the blurred frames of `ghost.mon` are the least certain), the two split town pictures, the outdoor scenery,
`global.icn`, `pow11/12.icn`, `hpbars.icn`, `charpow.icn`. The far sizes of outdoor scenery (frames 3, 4, 7, 8) are
stand-ins: the DOS version has no ready-made picture, so a shrunk one of about that size is used and its outline differs.
**Not** looked at: walls frame by frame, indoor objects, faces.

## Amiga list or DOS list?

The DOS composer (tables in `scripts/mm3lib`, `dos_indoor_view.py`) lists walls and ground only, without the Amiga's
occlusion culling (about 2.7 times as many items indoors), uses unmirrored frames where the Amiga has pre-mirrored
ones, and has its own positions for shrunk scenery. It holds no objects, monsters or missiles.

**Use the engine's Amiga list.** Painted with DOS pictures it comes close to the DOS composition (`render.ts`, view
window, every seventh square of the user's maps, walls and ground only):

| | views | identical | under 1% differ | 1-10% | over 10% | pixels differing |
|---|---|---|---|---|---|---|
| indoor | 5,920 | 4,283 | 319 | 1,318 | 0 | 1.0% |
| outdoor | 3,552 | 717 | 199 | 1,625 | 1,011 | 7.3% |

Null control (the next facing's list): 18.2% differ. Outdoors the gap is mainly the choice and place of far scenery and
ground pieces. Sky and floor are not in the DOS tables: both sides use the list's sky and `wl4` frame 29. Nothing was
compared with the running DOS game.

All items of 22,016 views (368,725): 15 name no picture (a ground slot the map leaves empty; the Amiga painter skips
them too); only `flrelec.pic` fell back.

## In the shell

Off by default. F9, the button under the picture, or `?mm3art=vga`; kept in the title store (`art`). Without the DOS
assets one status line names the command. The button comes from the shell's title-blind hook `ViewSurface.switches`
(a title that gives none shows nothing).

| Picture | Pictures used with the switch on |
|---|---|
| backdrop, view (walls, objects, monsters, missiles, water), control panel, party strip, faces, bars | DOS |
| the program's windows: speakers' faces and frames, yes / no and column buttons, service pictures | DOS |
| the item screen's buttons, arrows and row icons | DOS |
| their fill, patterns, border (`scroll.dat`) and text; our own windows, names on the bars | unchanged |
| title and menu, ending film, lost party's scene | Amiga |

Two layers: a true-colour picture (`vga-layer.ts`) under the colour-index screen, which starts as 255 and takes what the
shell draws itself; painting a picture puts 255 back where it lands. `tools/mm3/__tests__/art-switch.test.ts` runs 600
keys through the view over several maps with the switch off, on and toggled: the saved games are equal byte for byte.

A redraw of the whole screen in Node took about 2 to 4 ms with the DOS pictures and 10 to 20 ms with the Amiga's (the
Amiga path's final loop is the slow part).

## Cell forms and the frame (2026-12-28)

- An Amiga cell does not say how it is stored. 39 run-length cells in 12 files are exactly as long as a raw cell and were
  read as raw. `amigaForm` tries the run lengths first and asks that they fill the cell and end where it ends. The frame
  map made with it does not differ in a byte: those frames had kept their usual number either way.
- The DOS scenery is plain where the frame's ornament reaches into the view. The frame is drawn over the view with every
  redraw (`R+0x86A8`, game-rules 45.17), so nothing is lost: over 96 views of 8 maps the same 20 of 3,220 ornament pixels
  differ from the DOS backdrop, all under the compass. Without that pass 2,927 would on average (12 views of 3 maps).

## Open

- DOS shrink levels and positions for objects and monsters: `MM3.EXE` is packed and its composer was not read.
- DOS font, title, film; windows' border art.
- Not compared with the running DOS game.

# Eye of the Beholder III: Assault on Myth Drannor — DOS/Windows port

Source data: `data/eotb3/dosvga/` (a 1993 SSI/Westwood DOS release; `EYE.BAT`
launches `aesop eye start`).

## Provenance

EOB3 does not use the engine of the first two games. It runs on **AESOP/16**, a bytecode machine by John Miles, used only
by EOB3 and *Dungeon Hack*. File formats are read from the game's own programs (`INTERP.EXE`, `CINE.EXE`, `CHGEN.EXE`) and
checked by running them.

> **Correction (2026-12-28):** the first readers (2026) were written with the source of another project (ThirdEye, GPL)
> open beside them. They are replaced by `scripts/aesoplib/`, written from the game's programs by an agent that had seen
> neither the old readers nor that project. The format sections that stood here (1 to 7) went with them.

Confidence key: **confirmed** (checked against the program or by an exact invariant), **rendered** (plausible picture),
**hypothesis**.

## 1 to 7. File formats

`docs/aesop-formats.md`: resource files and dictionaries (section 1), shape tables (2), the older row format, films and
faces (3), CPS pictures (4), fonts (5), GFF films (6), palettes (7), `ITEM.DAT` and `ITEMTYPE.DAT` (8).

What the switch changed in the extracted assets, each shown to be the program's way:

| Asset | Before | Now |
|---|---|---|
| film pictures (`*-bma-*`) | 226: only the first picture list of each asset, at most 64 | 658; the 226 are unchanged |
| faces (`portraits`) | last column wrong in 56 of 90 | the last column has the colour of the first row's last pixel (0x60000) |
| `font6` | 8 pixels wide | 6 wide, as the file says |

**Unused bytes in `EYE.RES`.** 2,399,876 bytes (35 %) belong to no directory entry, although the header's count of unused
bytes is 0. They are five runs, each behind a directory block, that read as chains of entry headers (109, 128, 78, 1 and 1):
most likely older versions of the same slots. So never count things in this file by scanning its bytes.

### What the extractors write

- `scripts/extract_eotb3_chargen.py`: `screens/chargen*.png`, `sprites/item-icons.*` (`ITEMICN.CPS`: 16x16 cells, 20 a row,
  `ITEM.DAT`'s `pic` never exceeds 111), faces, fonts, `data/item.json`, `data/itemtype.json`.
- `scripts/extract_eotb3_gff.py`: pictures and films. `DARK.GFF` and `LICH.GFF` have no palette of their own;
  `CHARGEN/PALETTE.COL` stands in for it (rendered, colours not confirmed). `LICH.GFF` has no single pictures.
- `scripts/extract_eotb3_res.py`: `EYE.RES` (below and section 9).

`CHARGEN/ITEM.DAT` and `ITEMTYPE.DAT` are the same files as EOB2's.

### 4.2 Which palette belongs to a picture of `EYE.RES`

A shape's pixels are screen colours, and `set_palette` (`INTERP.EXE` 0x16980) writes a resource's colours from its region's
first colour on (section 10.3), so the colours a picture uses tell its region. All 312 shape tables fit into one region:

| Region | First colour | Colours | Use |
|---|---|---|---|
| 0 | 0x00 | 176 | always loaded |
| 1, 4 | 0xB0 | 16 | walls and decorations of a place |
| 2 | 0xC0 | 32 | first monster slot |
| 3 | 0xE0 | 32 | second monster slot |

160 pictures use region 0 only. For the others the scripts decide which resource is loaded; the extractor guesses it from the
names (`scripts/aesoplib/palette_regions.py`), and the "outtake" pictures take 80 colours from 0xB0 on. 279 of 312 are in
colour that way; the rest (the "letterbox" pictures, the "Temple" decorations and a few monsters) stay grey. The result for
each is in `data/eotb3-bitmap-palette-resolution.json`.

---

## 8. `SAVEGAME/`

`LVLnn.TMP` and `ITEMS.TMP`: section 10.3. The remake reads and writes saves through the game's own scripts
(`docs/eotb3/remake-plan.md`). Bytes 252 to 255 of `ITEMS_00.BIN` hold the party's x, y, facing and level.

---

## 9. `EYE.RES` non-bitmap resource types — sounds/maps/strings confirmed, rest classified

`EYE.RES`'s own container carries **no type tag** — `EntryHeader.data_
attributes` (u32, observed values 0/16/32/33) doesn't correlate with
content class, and AESOP resolves a resource's meaning purely by which VM
function it's handed to (`draw_bitmap`, `set_palette`, `play_sound`, ...),
never by an on-disk marker. `scripts/aesoplib/classify.py` classifies every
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

749 resources hold `S:`, a text and a zero, nothing else: menu words, messages, and the words of the check out of the manual,
which are never printed or written down here.

Extractor output: `data/eotb3-strings.json` (name -> text, local only).

### 9.2 Dungeon-level maps (`map32x32`) — confirmed

Exactly 1024 bytes (32x32, one byte per cell); 0xFF is floor, any other value blocks (the game's `dungeon.impedance` says so
for every such cell of level 1, section 10.1). **14** resources match, one a level. Rendered as floor and wall they show
coherent mazes. The other cell values choose the wall variant (section 10.1).

Extractor output: `data/eotb3-maps.json` (raw 32×32 grids, one per level),
`textures/maps.{png,json}` (rendered contact sheet).

### 9.3 Sounds (`pcm_sound`) — confirmed

Raw unsigned 8-bit mono sound without a header, spread around 128. 116 resources. The extractor writes them at 8000 Hz; what
the program asks for is in section 11.7.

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
(5085 B) — these are AESOP classes (section 10.1). The bulk of the remainder are weapon/item-type
class names matching `ITEMTYPE.DAT` exactly (`"axe"`, `"long sword"`,
`"dagger"`, ...) and per-level scripting objects (`"mauslvl2"`,
`"templvl1"`, `"magelvl3"`, ...). These are **SOP class objects without a
`.IMPT`/`.EXPT` suffix** (so they don't match the `sop_dict` classifier,
but they're the same category: AESOP bytecode/game logic) — confirms the
bucket isn't hiding overlooked asset content, it's the code side of the
engine, same scope as the already out-of-scope AESOP bytecode item. Three
small ones are fonts (`"8x8 font"`, `"6x8 font"`, `"Ornate font"`), in the font resource format of `docs/aesop-formats.md`
section 5; the extractor does not write them.

Extractor: `scripts/extract_eotb3_res.py` (§9.1–9.3); classifier:
`scripts/aesoplib/classify.py`.

---

## 10. First-person view

The game draws it with its own bytecode, so there is no table in the program to read: the bytecode is run.

### 10.1 Walker: the view mechanism, confirmed (2026-11-21)

Read with DAESOP (Mirek Luza, public domain), class `dungeon`. **confirmed** from the disassembly and by running it (`tools/aesop/vm.ts`, `tools/eotb3/engine.ts`, test `tools/walker/__tests__/games-eotb3.test.ts`):

- Frame = kernel `draw view`: `dungeon` (class 1381, obj 2001) `init viewspace`(x,y,fdir) -> `draw floor` -> `draw walls` -> `draw objects`(0). Party x/y/fdir/lvl live in `kernel` (obj 0) statics @243/244/245/246.
- `draw floor` = `draw_bitmap(view, wallset, 18, 0,0)`: shape 18 of the wall set is the 176x120 backdrop. `wallset` (dungeon static L@7168) is a bitmap resource id set by the area class's `enter level` (msg 256): e.g. mauslvl1 -> 253 "Mausoleum walls", plus `set_palette(1..3, ...)`.
- `draw walls`: 25 slots (dx,dy tables per facing, `table270/374`, 4x26); cell = `lvlmap[y*32+x]` (0xFF = open, 0/1 = the two wall variants); shape = `table170[type*26+slot]` (0..18), x = `table66[slot]`, y = `table14[slot]`, mirror = `table118[slot]` (shapes 15/14/17 map to 8/13/16 mirrored). `draw_bitmap(page, table, number, x, y, scale, flip, fade_tbl, fade_lvl)`; flip bit0 = X.
- `draw objects`: per view cell (3 planes of 32x32 words in `lvlobj`: features, items, monsters) sends `draw`(30) down the `W:next` chain. `features.draw` calls the subclass `report`(18) (arg 4 = bitmap resource id, arg 1 = flags) and `render`(112); shapes use the same 0..18 wall layout, `doors.render` adds `18*state`.
- Level objects: `SAVEGAME/LVLnn.TMP` = SF_BIN stream `0x1A` then `{u16 slot, u32 class, u16 size}` + raw statics (layout re-derived from the game in 10.3); LVL01 = 231 objects, LVL03 = 331. Statics layout entities: place@0 (y*32+x), x@2, y@3, lvl@4, region@5, next@6, prev@8; the class chain follows (features `decflags`).
- Move rule (kernel `step`, natives step_X/step_Y, INTERP.EXE 0x17890/0x17930, see 10.3): N=-y, E=+x, wrap 32; blocked iff `dungeon.impedance`(95)(mover=kernel,x,y) < 0 (-1 wall, -2 special event, no move). Verified: impedance blocks 100% of non-0xFF cells on level 1.
- Palette: Fixed palette (id 335) at DAC 0, then `set_palette` bases `{0,0xB0,0xC0,0xE0,0xB0}`.

Exports: `scripts/extract_eotb3_walker.py` -> `public/assets/eotb3/dosvga/data/walker/` (classes, levels, palettes, raw VFX). Frames: `npx tsx tools/eotb3/render-frames.ts` -> `build/cache/eotb3/walker-frames/`.

**Not done / hypotheses:** monsters and floor items (TODO eotb3-walker-monsters-items); doors do not open (runtime `notify` stubbed); object state is the shipped quick-start save (a mid-game state, not a fresh start); level-11..14 (Temple of Lathander) use "Mausoleum walls" because the area scripts say so (not independently checked); `rnd`, `dice`, `notify`, `cancel`, `load_sound_block`, `load_resource` are stubbed (`Eotb3Engine.stubbed`).

**Dungeon Hack transfer:** the VM (`tools/aesop/vm.ts`) and the class/extern/handler export (`extract_eotb3_walker.py`'s `parse_class`) are engine-level and apply unchanged to `HACK.RES` (same AESOP/16). The dungeon draw handlers, tables and wall-shape numbering are EOB3-specific; DH's generated maze needs its own handlers (see `docs/dungeonhack/`).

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
- The Python readers followed on 2026-12-28 (top of this page).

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
| Palettes of 33 of 312 pictures | open | section 4.2: no palette found by name |
| Colours of `DARK.GFF` and `LICH.GFF` | rendered | no palette in the files; `INTRO.GFF`'s two and `FINALE.GFF`'s differ from each other, so none can be borrowed. `CINE.EXE` was not run |
| GFF `ACF`, `MERR`, `?SEQ`; `EYE.RES` `iff_cue` | not decoded | playback of the films and cues (`docs/eotb3/remake-plan.md`) |
| `CHARGEN/EOSPREFS.DAT` (6 bytes) | not decoded | |

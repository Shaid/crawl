# Gateway to the Savage Frontier (Amiga) — data structure reference

SSI Gold Box engine, Amiga port, 1991. Fourth sibling GLIB-format title
staged in this repo (alongside Curse of the Azure Bonds, Secret of the
Silver Blades, Pools of Darkness, and — same pass — The Dark Queen of Krynn
and Treasures of the Savage Frontier). Real title confirmed from the WHDLoad
rip's own `ReadMe`/`.info` files: "Gateway to the Savage Frontier".

Container format: **`docs/goldbox-glib-format.md`** (shared by every GLIB
title — read that doc first; this page covers only what's specific to this
title). Implementation: `tools/shared/goldbox-glib.ts` (container),
`tools/shared/goldbox-walltiles.ts` (wall geometry + tile decode),
`tools/shared/goldbox-geo.ts` (GEO), `tools/shared/goldbox-script.ts` (ECL
bytecode VM). Extractor:
`tools/gatewaytothesavagefrontier/amiga/export-data.ts`. Session history and
open items: `docs/gatewaytothesavagefrontier/TODO.md`.

Raw data: `data/ssi/GatewayToSavageFrontier/data/DiskA`, `.../DiskB`,
`.../DiskC` (a WHDLoad-staged install; `.Slave`/`.info` files and
`Docs/`/`Journal`/`ReadMe`/`Solution` content are out of scope per this
pass's task).

---

## 1. Container — CONFIRMED, 27/27 real GLIB files, no top-level compression

All 27 `.GLB`/`.TLB` files across the 3 disks parse as the standard GLIB
container (`docs/goldbox-glib-format.md` §1-§2) with zero deviation
(`container-directory.json`'s `structurallyOk: 27`, `0 top-level-compressed`,
`0 truncated`). This title needed no adaptation at the container level at
all — the format transfers completely unchanged from Curse/Secret/Pools.

## 2. `WALLDEF.GLB` and 8x8 tile bank — CONFIRMED, byte-for-byte identical scheme

`DiskC/WallDef.glb` — the same 156-byte wall-slice/10-view geometry as every
sibling title, confirmed via the exact-multiple-of-156 byte-length check
(`walldef-geometry.json`: 19 real entries, `allMultipleOf156: true`).

Tile banks: `DiskA/Walls.tlb` supplies the "flat universal+specific" scheme
(scheme 1) and also, paired with `DiskC/Walls.tlb`'s per-wall-id nested
buckets, the compression-aware scheme-2 lookup (same `decodeGlibTileBucket`
+ `buildWallSpecificTileBank` machinery `curseoftheazurebonds`'s own §3
established) — both wired via the same `tilesPath`/`specificTilesPath`/
`universalTilesPath` triple every sibling extractor uses.

**Rendered output**: 95 scheme-1 PNGs (0 skipped — every WALLDEF tile index
falls inside the flat bank) and 65 scheme-2 PNGs (30 skipped — those 30
WALLDEF entries have no matching scheme-2 bucket in `DiskC/Walls.tlb`, the
same "not every wall id has a per-id bucket" shape already seen on other
titles, not a decode error). Visually inspected (4x nearest-neighbor
upscale) several scheme-2 renders — `walldef2-12-wall0-view6.png` shows a
clear, structured repeating grid with sconce/torch-like features;
`walldef2-15-wall1-view6.png` shows a distinct vertical-bar/portcullis
pattern; `walldef2-12-wall3-view6.png` shows an arched-column motif — all
non-degenerate and consistent with the established Gold Box wall-art visual
grammar from the sibling titles.

## 3. `GEO.GLB` — CONFIRMED, standard fixed 1024-byte/16x16 shape, 30/30 levels

`DiskC/Geo.glb` decodes with the standard fixed-size decoder unchanged (no
variable-size adaptation needed, unlike The Dark Queen of Krynn) — 30/30
levels, zero deviation.

> **Correction (2026-11-18, audit; re-run this pass):** "30/30 CONFIRMED" is
> overstated. The shape/length check holds 30/30, but the wall-adjacency
> oracle (agreement on cell edges where at least one side has a wall)
> collapses on **levels 21-26: 0/377, 0/374, 0/370, 0/420, 0/311, 0/370** (the
> other 24 levels are 100%). Their S/W planes are all zero and `doorN` is 1 in
> ~236/256 cells, so these are not dungeon grids — likely overland/wilderness
> data in a different encoding. The walker's maze for 21-26 is therefore
> meaningless. Tracked as `gsf-geo-21-26-encoding`.
>
> **Solved (2026-12-26):** these are outdoor levels: same block, the first
> plane is a grid of tile numbers (section 22). Seen played for level 22.

## 4. `ECL.GLB` wallset-slot binding — CONFIRMED, v1.1 opcode table UNCHANGED

`DiskC/ECL.glb` uses the **v1.1 opcode table (`OPCODE_TABLE`) with no
adaptation at all** — the same table Curse/Secret/Pool of Radiance use, at
the standard `base=0x8000`. A corpus-wide reachability walk (worklist-based,
following `GOTO`/`GOSUB`/`ON GOTO`/`ON GOSUB`/`NEWECL` targets) produced
**0 unknown opcodes and 0 desyncs** across every visited instruction.

**Result: 22/30 levels resolved, 64 slots total.** Every level that resolves
at all resolves all 3 slots (the same pattern established on every sibling
title). *(Overstated — 2026-11-18 audit: level 21 resolves only
`{slot1: 18}`, and 21-26 are not dungeon grids at all, see §3.)* The remaining 8 levels have no reachable static wallset-load hit and
no successful `NEWECL` chase target — the same "genuinely script-less"
outcome Pool of Radiance's levels 30/31/32 already established as real, not
an error.

**Verified resolved-cell example** (level 3, `wallsetBinding = {slot1: 12,
slot2: 15, slot3: 5}`): cell `(2,0)` facing North has wall type `1` ->
`(slot 0, slice 0)` -> `slot1` = flat id `12` -> WALLDEF id `12`, wallset
index `0` -> `walldef2-12-wall0-view6.png` — the same non-degenerate,
structured render inspected in §2.

## 5. Extractor and outputs

Run from the repo root:

```
npx tsx tools/gatewaytothesavagefrontier/amiga/export-data.ts
```

(defaults to `data/ssi/GatewayToSavageFrontier/data`). Writes to
`public/assets/gatewaytothesavagefrontier/amiga/`:

- `data/container-directory.json` — 27/27 GLIB files OK, 0
  top-level-compressed, 0 truncated.
- `data/walldef-geometry.json` — 19/19 entries confirmed multiples of 156.
- `textures/walldef-<id>-wall<n>-view6.png` — 95 scheme-1 renders.
- `textures/walldef2-<id>-wall<n>-view6.png` — 65 scheme-2 renders (30
  entries skipped, no scheme-2 bucket).
- `dungeon/level-<id>.json`, `dungeon/levels-index.json`,
  `dungeon/wall-index.json` — 30 decoded GEO levels + wallset-binding data
  for 22 of them, consumed by the walker.

## 6. File catalog (2026-12-25)

Counts and geometry only; formats in `docs/goldbox-glib-format.md` §8. Regenerate
with the extractor (`data/glib-catalog.json`). "5p" = 5 colour planes.

| File | Tag | Blocks | Images | Geometry (count) | Palettes |
|---|---|---|---|---|---|
| `DiskA/Always.tlb` | TILE | 129 | 128 | 8x8 5p (62), 16x16 5p (11), 8x12 5p (6), +21 more | 1 |
| `DiskA/ComSpr.tlb` | TILE | 26 | 26 | 24x24 5p+mask (26) |  |
| `DiskA/Sky.tlb` | TILE | 3 | 3 | 88x15 5p+mask (1), 24x15 5p+mask (1), 88x45 5p (1) |  |
| `DiskA/Sounds.glb` | DIG8 | 11 |  | block sizes: 192 (1), 466 (1), 2246 (1) |  |
| `DiskA/Strings.glb` | TEXT | 308 |  | block sizes: 6 (40), 8 (39), 4 (37) |  |
| `DiskA/Walls.tlb` | GLIB | 65 | 65 | 8x8 5p+mask (49), 8x8 5p (16) |  |
| `DiskB/Body.tlb` | TILE | 17 | 17 | 88x48 5p (17) |  |
| `DiskB/CBody.tlb` | TILE | 128 | 128 | 24x24 5p+mask (128) |  |
| `DiskB/CHead.tlb` | TILE | 56 | 56 | 24x10 5p+mask (28), 24x8 5p+mask (28) |  |
| `DiskB/Cpic.tlb` | TILE | 130 | 130 | 24x24 5p+mask (85), 24x48 5p+mask (22), 48x24 5p+mask (17), +1 more |  |
| `DiskB/DungCom.tlb` | TILE | 25 | 25 | 24x24 5p (25) |  |
| `DiskB/Head.tlb` | TILE | 20 | 20 | 88x40 5p (20) |  |
| `DiskB/Item.glb` | GLIB | 28 |  | block sizes: 63 (16), 126 (5), 189 (3) |  |
| `DiskB/MonCha.glb` | GLIB | 69 |  | block sizes: 422 (69) |  |
| `DiskB/MonItm.glb` | GLIB | 37 |  | block sizes: 189 (12), 126 (11), 252 (7) |  |
| `DiskB/MonSpc.glb` | GLIB | 33 |  | block sizes: 9 (13), 18 (9), 27 (4) |  |
| `DiskB/Pic.tlb` | GLIB | 146 | 73 | 88x88 5p (73) | 73 |
| `DiskB/RandCom.tlb` | TILE | 6 | 6 | 24x24 5p (6) |  |
| `DiskB/Title.tlb` | TILE | 7 | 6 | 320x200 5p packed (4), 320x100 5p packed (2) | 1 |
| `DiskB/WildCom.tlb` | TILE | 34 | 34 | 24x24 5p (34) |  |
| `DiskC/BigPic.tlb` | TILE | 13 | 12 | 128x120 5p (4), 320x200 5p (1), 304x120 5p (1), +6 more | 1 |
| `DiskC/ECL.glb` | DATA | 24 |  | block sizes: 1097 (1), 3462 (1), 3798 (1) |  |
| `DiskC/Geo.glb` | DATA | 30 |  | block sizes: 1024 (30) |  |
| `DiskC/Sprit.tlb` | GLIB | 120 | 120 | 24x21 4p+mask packed (15), 8x12 4p+mask packed (10), 24x14 4p+mask packed (4), +58 more |  |
| `DiskC/Tiles.tlb` | HLIB | 48 | 48 | 24x24 4p (48) |  |
| `DiskC/WallDef.glb` | DATA | 19 |  | block sizes: 780 (19) |  |
| `DiskC/Walls.tlb` | GLIB | 2392 | 2384 | 8x8 5p+mask (1474), 8x8 5p (910) [8 empty] |  |

Not identified: `*.slb` (magic `SLBR`, sound/music library), `*.fon`,
`ITEMS.DAT` (2,048 bytes; 128 x 16 as in the DOS item-type table is a
hypothesis), and what the individual ids mean.

## Script operand counts from the executable (2026-12-25)

The export now uses the table read from this title's own command handlers
(`tools/shared/goldbox-script.ts`; `docs/goldbox-remake-survey.md`, "Script
language"). All 24 script blocks walk with 0 unknown opcodes and 0 lost jumps (before: 110 lost). **Correction:** §4's 'v1.1 table unchanged' is wrong for the menus and `32`, `34`, `36`, `40`. 23 of 30 levels now bind a wall set.

## 7. Script address space and character record (2026-12-25)

Harness grade: the game's own read, write and string routines run under Unicorn
on synthetic memory for every one of the 65,536 addresses
(`tools/gatewaytothesavagefrontier/oracle/script_mem.py` ->
`vectors/script-mem.json`), and the port `script-mem.ts` reproduces the values,
every changed byte and the two outward calls. Control: a map shifted by one
address or by one record byte fails.

Image addresses below; file offset = image address - 0x10000 + 0x28.
Routines: read 0x1C1AC, write 0x1CB7A (character part 0x1C798), string write
0x1CD2C, string read 0x1B9F4, area classifier 0x1B99C.

### 7.1 The blocks

| Script addresses | Cell | Block | Allocated (0x2C27A..0x2C2C6) |
|------------------|------|-------|------------------------------|
| 0x4B00..0x4EFF | word | "area" words | 0x800 bytes |
| 0x7A00..0x7BFF | word | "temp" words | 0x400 bytes |
| 0x7C00..0x7FFF | word | "party" words, read behind the character fields | 0x800 bytes |
| 0x8000..0x9DFF | byte | the loaded script block | 0x1E00 bytes |
| any other | - | named cells, else nothing | - |

The four allocation sizes equal the four ranges exactly.

Quirks, both the game's own:
- a write of a **string** to 0x7A00..0x7BFF also runs the script-block loop and
  writes the same bytes 0x600 bytes before that block;
- an unknown address outside the blocks returns whatever was in the register
  (the port returns undefined).

### 7.2 Named cells outside the blocks

Globals are given as A4 offsets.

| Address | Read | Write |
|---------|------|-------|
| 0x00B1, 0x00FB, 0x00FC | words -0xE36, -0xE34, -0xE32 | ignored |
| 0x00B8, 0x00B9, 0x03DE | - | words -0xDF2, -0xDF0, -0xDF4 |
| 0x033D | facing 0/2/4/6 (-0x2802) | - |
| 0x03B2, 0xC04D | facing / 2 | facing = (value mod 4) x 2, view dirty |
| 0xC04B, 0xC04C | map x, y | low byte, view dirty |
| 0xC04E | byte -0x2801 (result of the routine at -0x78DE(a4): wall seen; hypothesis until movement is traced) | - |
| 0xC04F | byte -0x2800 (result of -0x78D8(a4): square property) | - |
| 0xC059, 0xC05F | - | flag -0xE2C (redraw) |

Area writes to 0x4BFD / 0x4BFE also set the flag -0xDF6 (redraw).

### 7.3 Character fields seen through 0x7C00..0x7FFF

A write stores the party word first, then the field. "r" read, "w" write.

| Address | Record | Access | Field |
|---------|--------|--------|-------|
| 0x7C00 | +0x00 | string r/w | name; writing the number 0 sets flag -0xE2D |
| 0x7C14..0x7C19 | +0x11,13,15,17,19,1B | r | STR INT WIS DEX CON CHA as the sheet shows them |
| 0x7C20..0x7C73 | +0x1E..+0x71 | r/w | 84 bytes, not named |
| 0x7C77, 0x7C78 | +0x74, +0x75 | r | race, class |
| 0x7C9B, 0x7CA0 | +0xE0, +0xE5 | r | not named |
| 0x7CA5..0x7CAC | +0xEA..+0xF1 | r | not named |
| 0x7CB8 | +0xF7 | r/w | a write above 0xB2 stores value - 50 |
| 0x7CBB, BD, BF, C1, C3 | +0xFC..+0x104 (words) | r/w | copper, silver, electrum, gold, platinum (gems +0x106 and jewelry +0x108 are not reachable) |
| 0x7CC9, 0x7CCB | +0x10F, +0x110 (plus +0x117, +0x118) | r | a class level; the old-class level of a dual-class human is added when the new one passed it |
| 0x7CD6, 0x7CD8 | +0x11A, +0x11C | r | sex, alignment |
| 0x7CE4 | +0x197 bit 0 | r | not named |
| 0x7CF7, 0x7CF9 | +0x140 (word), +0x142 | r/w | not named |
| 0x7D00 | +0x19B | r/w | read: 1 or 0x80 (0 once after a missed member pick); write >= 0x80 clears it, 0x87 also sets status 7; write 0 sets flag -0xE2E |
| 0x7D0C | +0x19C, +0x19D | r/w | 0, 0x80 or 0x81 |
| 0x7D1B | +0x1AA | r | movement |
| 0x7EB1, 0x7EB4 | - | r | position of the current member in the party list |
| 0x7ECF | +0x1B | r | charisma as a percentage (3:0, 4:5, 5:10, 6:15, 7-12:25 with 7:20, 13:30, 14:35, 15:40, 16:50, 17:55, 18+:60) |
| 0x7F12 | - | r/w | area (disk) number -0xE37; write calls -0x7E48(a4) |
| 0x7F22, 0x7F24, 0x7F26 | - | w | value above 0x80 loads wall set value - 0x80 into slot 1, 2, 3 (-0x78C6(a4)) |

Every other 0x7Cxx..0x7Fxx address is a plain party word.

### 7.4 Character record, 0x1B2 bytes (code grade)

Size from the file reads and writes of a record (0x1C57A, 0x1D38E). The names
come from what the character sheet draws with each field (0x2EFC2..0x2F850,
0x2F8CE) against the game's own name tables.

| Offset | Field |
|--------|-------|
| +0x00 | name |
| +0x10..+0x1B | six stats in byte pairs; the sheet prints the second of each |
| +0x1C | exceptional strength (printed when STR is 18; 100 prints as 00) |
| +0x74, +0x75 | race, class |
| +0x76 | age (word) |
| +0x78 | maximum hit points |
| +0xF7 | byte; above 0x7F the sheet adds a mark |
| +0xFC..+0x108 | copper, silver, electrum, gold, platinum, gems, jewelry (words) |
| +0x10A..+0x111 | level per class |
| +0x112..+0x119 | former level per class |
| +0x11A, +0x11C | sex, alignment |
| +0x128 | experience (long) |
| +0x156, +0x15E | pointers to the readied weapon and armour items |
| +0x18C | encumbrance (word) |
| +0x18E | pointer to the next party member |
| +0x19A | status (Okay .. Gone) |
| +0x19E | armour class, printed as 60 - value |
| +0x19F | THAC0, printed as 60 - value |
| +0x1A3, +0x1A5, +0x1A7 | damage dice count, die size, bonus |
| +0x1A9 | current hit points |
| +0x1AA | movement |

### 7.5 Party and area words the engine itself touches

Constant accesses found by scanning the code (a scan, not a census of indexed
accesses); meanings are not established here unless named above.

- area: 4B00, 4BC5-4BCD, 4BE5-4BE8 (4BE6 is by far the most read), 4BF0-4BF2,
  4BFB-4BFF, 4C21, 4C27, 4CA1, 4CF4-4CF9, 4CFC-4D03.
- party: 7C00, 7EA8, 7EC0-7ECB, 7ED2-7ED5, 7EE1-7EE6, 7F12, 7F33, 7F3E, 7F3F,
  7F6C-7F72.

## 8. Script commands (2026-12-25)

Dispatcher 0x2E71C (table 0x2E8AA), run loop 0x2E944, operand loader 0x1BC16 /
0x1C2D8. Names are ours, from what the handler does. Grade **H**: the handler
ran under Unicorn on synthetic scripts and parties and the port `vm.ts`
reproduces pc, call stack, flags, every written byte and the calls
(`oracle/vm.py`, `vectors/vm.json.gz`, 2,180 cases; control: inverted flags,
another current member or a changed operand fail). Grade **C**: read from the
listing; `vm.ts` only decodes the operands and calls the host.

### 8.1 Operands

Each is `kind, low [, high]`. 0: the byte; 1 and 3: the value at address
high:low; 2: the word itself; 0x80: literal text, `low` bytes of six-bit codes
(1..31 are letters, +0x40); 0x81: the text stored at address high:low. The high
byte of a kind-0 operand keeps what the previous command left there.

### 8.2 Script header and run order

A loaded block starts with five word operands (0x1C36A): **step** (-0xE16),
**look** (-0xE14), **before camp** (-0xE12), **camp broken off** (-0xE10),
**entry** (-0xE0E). 0x2E97C runs entry, then step, then look, and starts over
when a command loaded another block; camping (0x2EC96) runs before-camp, the
camp routine, and camp-broken-off when the camp was disturbed. Names of the
five are by these call sites (grade C).

### 8.3 Commands

| Op | Name | Operands | What it does | Grade |
|----|------|----------|--------------|-------|
| 00 | stop | 0 | end this run; drops the call stack and resets the text window | H |
| 01 | goto | 1 | jump to the address | H |
| 02 | gosub | 1 | push and jump | H |
| 03 | compare | 2 | sets the flags, below | H |
| 04-07 | add, subtract, divide, multiply | 3 | third operand = a+b, **b-a**, a/b (remainder to 0x7F3F), a*b | H |
| 08 | random | 2 | second = 0..first inclusive | H |
| 09 | store | 2 | number or text to the address | H |
| 0A | pickMember | 1 | current = member `v & 0x7F`; bit 7: also drop a member marked by the 0x7C00 / 0x7D00 writes; a number past the party sets the "missed" cell read at 0x7D00 | H (the drop is a stubbed call) |
| 0B | addMonsters | 3 | monster id, count, picture: append to the party list (at most 0x3F); below difficulty 5 (word 0x4CF4) hit points are scaled by (difficulty + 2) / 4 | H (section 23) |
| 0C | showEncounter | 3 | sprite, distance, picture: distance in 0x7EC0, what can be seen in 0x7EC1 | C |
| 0E | picture | 1 | show picture `v` (0xFF: back to the view) | H (11) |
| 0F, 10 | inputNumber, inputString | 2 | prompt, address: typed value to the address | C |
| 11, 12 | print, printPage | 1 | number or text into the text window; 12 clears it first | C |
| 13 | return | 0 | pop; with an empty stack it stops | H |
| 14 | compareBoth | 4 | equal flag if a==b and c==d; only equal / not equal | H |
| 15 | menuDown | 3 + n | address, title, count, then n texts: chosen number to the address | C |
| 16-1B | ifEqual .. ifAtLeast | 0 | if the flag is off, skip one command | H |
| 1C | clearMonsters | 0 | empty the monster list and the items on the ground | C |
| 20 | loadScript | 1 | load another script block and restart | C |
| 21 | loadMap | 3 | first operand: load that map (values 0xFF / 0x7F: not) | H (11) |
| 24 | encounter | 0 | with monsters loaded: combat; without: vault (word 0x4CFC = 1), shop (0x7F6C = 1), temple (0x7EE2 = 1), else the treasure screen | C |
| 25, 26 | onGoto, onGosub | 2 + n | index, count, n addresses; an index past the count does nothing | H |
| 27 | treasure | 8 | seven coin amounts and an item set (below 0x80: item block; above: that many random items; 0xFF: none) | C |
| 2A | readIndexed | 3 | third = value at (first + second) | H |
| 2B | menuAcross | 2 + n | address, count, n texts | H (11) |
| 2D | engineCall | 1 | a fixed engine routine chosen by the number: 0x0809 wait for key, 0x2E10 move/redraw party, 0x6803 animate picture, 0x8000 / 0x8001 combat picture, 0xB200 sound (by word 0x3DE), 0xC018 recompute the wall seen, 0x080C, 0x080F, 0xC01E | C |
| 2E | damage | 5 | flags, dice count (bit 7: the member after the current one), sides, bonus, extra; details in `vm.ts` | H |
| 2F, 30 | and, or | 3 | result byte to third; flags compare 0 with the result | H |
| 32 | findItem | 4 | any member holds an item of type a (0: any); b not 0: item bytes +0x30..+0x32 must be d, c, b | H |
| 33 | newLine | 0 | next line in the text window | C |
| 34 | passTime | 2 | amount, unit: advance the clock (7 words from 0x4BC6) and age effects | H (11) |
| 35 | writeIndexed | 3 | value to (second + third) | H |
| 36 | addCompanion | 2 | monster id, morale: joins the party (at most 8), +0xF7 = morale/2 or 0x80 | C |
| 37 | loadWalls | 3 | load wall sets into slots 1..3 (0xFF: none) | H (11) |
| 38 | program | 1 | 0: party menu; 3: game over; 8: ending sequence; 9: camp; any other number: nothing (32.4) | C |
| 39 | askMember | 1 | prompt text; the player picks the current member | C |
| 3A | pause | 0 | wait by the game speed | C |
| 3B | findSpell | 3 | spell id, two addresses: the id's place in the 84 bytes at +0x1E of the first member who has it (0xFF: nobody) and that member's number (nobody: the last) | H |
| 3C, 3D | redrawScene, repaintView | 1, 0 | redraw the party panel / picture and status line | C |
| 3E | dropMember | 0 | the current member leaves | C |
| 3F | findEffect | 1 | equal flag if the current member has effect v (list at +0xF2) | H |
| 40 | destroyItems | 4 | like findItem, removes every match and recalculates each member | H |
| 0D, 1D-1F, 22, 23, 28, 29, 2C, 31 | - | - | no handler: the program counter does not move (0x0D, 0x31 run; the others by the same table) | H / C |

### 8.4 Flags of compare

Numbers (unsigned): equal, not equal, <, >, <=, >= of first against second.
Texts (signed bytes): equal, not equal, <, >, then **first starts second** and
**second starts first** instead of <= and >=. These two read a register they
have not set when the longer text is the one tested; with a zero there the test
would answer yes. The vectors assume it is not zero.

### 8.5 IF skipping

A false IF skips one command using its own table (0x1D654), which does not
always agree with what the handler reads: 15, 25, 26, 2B skip the command byte
only, 32 and 40 skip one operand of four, 34 and 36 one of two. A script that
put one of these after an IF would run into the operands. Verified for all 65
command bytes (H).

## 9. The 3D dungeon view (2026-12-25)

Port `tools/gatewaytothesavagefrontier/view.ts`, harness `oracle/view.py`
(the game's composer, loader and tile drawer with only the blitters and the
disk read stubbed), vectors `vectors/view.json.gz` (synthetic): 1,200 views /
115,048 draw operations, 972 map queries, 240 wall set loads and all 1,063
tile numbers, all equal. Controls: a turned party changes over 95 % of the
views, a mirrored column over 80 %. **Confirmed** for the draw list; the
pixel output of the game's blitters was not compared (no emulator).

### 9.1 Routines

| Address | Routine |
|---|---|
| `0x442FA` | view composer `(x, y, facing)`; returns if word `0x4BC5` = 0; `0x4BE6` = 0 draws the outdoor map (`0x43AA6`); byte A4-`0x17A4` set draws the 11x11 area map (`0x43D5A`) |
| `0x43EC6` | backdrop: three fills, sun / moon, horizon picture |
| `0x440A4` | one wall slice `(col, row, type, view)`, clipped cell by cell to 0..10 |
| `0x43BE0` / `0x43CF0` / `0x441C2` | wall type / square byte / door bits |
| `0x44AE8` | load a wall set into slot 1..3 |
| `0x40BEE` | tile number to bank and index |

Map: the `Geo.glb` block is four planes of 256 bytes (walls north / east,
walls south / west, square byte, door bits, two per direction). Outside
0..15 the queries answer "nothing" on script levels 0 and 10 and wrap to the
other side otherwise (15 <-> 0, one step only).

### 9.2 Screen layout

The view is the 11x11 character cells from cell (2, 2): pixels 16..103 on both
axes. Fills: x 16, y 16, 88x44 in the sky colour; y 60, 88x2 in a colour that
is 0 in the program; y 62, 88x42 in colour 8. Walls go on top, far to near.

The ten views of a 156-byte wall definition (offset, width x height, and the
cell of the straight-ahead piece):

| View | Offset | Cells | Column, row | Use |
|---|---|---|---|---|
| 0 | 0 | 1x2 | 5, 4 | far front |
| 1 / 2 | 2 / 6 | 1x4 | 4, 3 / 6, 3 | far side, left / right |
| 3 | 10 | 3x4 | 4, 3 | middle front |
| 4 / 5 | 22 / 38 | 2x8 | 2, 1 / 7, 1 | middle side |
| 6 | 54 | 7x8 | 2, 1 | near front |
| 7 / 8 | 110 / 132 | 2x11 | 0, 0 / 9, 0 | near side |
| 9 | 154 | 1x2 | 5, 4 | filler between two far fronts |

Starting two squares ahead: the far row draws fronts for four squares to each
side (column offset 2 per square), a filler piece where two neighbouring
fronts meet or a front ends at a side wall, then the far sides of three
squares each way; the middle row takes three squares from each side (offset 3
per square, fronts from offset 6), the near row two (offset 7). The exact
order is in `composeView`.

### 9.3 Wall sets and tiles

A code in a wall definition is a tile number. Bank 0 is block 203 of
`DiskA/Walls.tlb` (numbers 1..45), bank 4 is block 202 (from 256), banks 1..3
are the set's block of `DiskC/Walls.tlb` (46.., 116.., 186..). A `WallDef.glb`
block is one or more parts of 780 bytes (5 definitions); a block with several
parts fills consecutive slots and takes tile blocks `set * 10 + part` (kept in
a byte). Codes from 45 up are raised by 70 x (slot asked for - 1), the same for
every part. Sets 15 and 30 up are large: nothing is raised, their tile numbers
are offset by `slot * 256 + 40`, which selects ranges that mix bank 0 and the
slot's bank. Wall type `t` is definition `t - 1` counting through the slots.

Outdoors (`0x4BE6` = 0) sets 19..29 are replaced by 31 higher and only the tile
block is loaded.

### 9.4 Colours, sky and sun

Tiles are 8x8, five planes plus mask (flags `0xE1`), colour indices used as
pens directly. The dungeon view's palette is the 32 x RGB table at
A4-`0x7374` (palette mode 3, set by `0x100EC`; each gun rounded to 4 bits).
Other modes have their own tables (A4-`0x7494`, -`0x7434`, -`0x73D4`,
-`0x7314`, -`0x72B4`, -`0x7254`; which screen uses which is not traced).

The sky colour is `table[word 0x4BFE]` under a roof (square byte above
`0x7F`), else `table[word 0x4BFD]`, table at A4-`0x6E40` (16 entries; 3 gives
the blue of index 9) (code, `0x1B75A`). The floor colour is always 8.
Under open sky with sky colour 9 the sun or moon (`DiskA/Sky.tlb` image 1) is
drawn by the hour (word `0x4BC9`): hours 1..5 in the east (cell (9, 7 - h)
looking east; (h - 1, 7 - h) looking south for h > 2), hours 13..18 in the
west (cell (2, h - 11) looking west; (h - 6, h - 11) looking south for
h < 16); looking north image 0 is drawn at cell (2, 2). The horizon picture
(image 2, 88x45) is drawn at cell (2, 7) in every case. Images are drawn at
`(x - hotX, y - hotY)`; clipping of the images to the view is this port's
assumption.

### 9.5 Data and walker

`amiga/export-view.ts` writes `view/view.json` (maps, wall sets, tile blocks,
sky images, palette, colour table; gitignored). `level-view.ts` renders a
square; the walker page uses it. A walker runs no script, so wall sets come
from the static `wallsetBinding` and the sky / floor words from the first
constant each level's script saves to them (**hypothesis**: a played game can
load other sets), the hour is fixed at 12, and levels without a binding keep
the old placeholder drawing.

Champions of Krynn and The Dark Queen of Krynn were not given this treatment:
their routines differ (Champions shares no run of six instructions with these
three; Dark Queen matches about 59 % of the composer's instructions and has
variable map sizes). Treasures of the Savage Frontier is closer (about 73 %)
and untested.

## 10. Walking, doors and the clock (2026-12-25)

Port `tools/gatewaytothesavagefrontier/rules.ts`, harness `oracle/move.py`,
vectors `vectors/move.json.gz` (synthetic): 2,500 forward steps and 600 clock
cases, the port equal in every one; turning the party round or clearing the
search flag changes the outcomes. Forward step, doors and clock **confirmed**;
turning, the command loop and the script order are **code**.

### 10.1 Command loop

`0x388FC` waits for a command in a dungeon (mode byte A4-`0x29D6` = 4): menu
a menu of six commands (area map, cast, view, camp, search, look) and the movement keys. Turning right,
about and left (`+2`, `+4`, `+6` on the facing) redraws and stays in the loop,
takes no time and runs no script. Search toggles bit 0 of word `0x7ECA`; Look
sets bit 1, passes ten minutes and runs the look script. For the forward key
`0x387AC` only sets word `0x7ED5` if the step would leave the map; the caller
(`0x2EB2E`) then runs the level's **step** script, copies the position to words
`0x4BF0` / `0x4BF1`, performs the move (`0x38BD8`) and runs the **look**
script.

No random encounter is rolled by the engine on a step: the move, door and
clock routines call the dice only for doors. Encounters come from the level
scripts (code; an absence, from tracing these routines only).

### 10.2 The forward step

1. Word `0x7EC9` >= `0xFF`: clear it, stay.
2. Door bits ahead (`0x441C2`): 0 stay, 1 walk, 2 locked, 3 wizard locked.
3. Walking: sound 10, position += direction, wrapping 15 <-> 0, one minute
   (ten while searching).

Locked doors offer Bash (while the offer is on), Pick (and a member has a
thief level: record `+0x110` above 0, or `+0x118` above 0 with a usable old
class) and Knock (a member has spell `0x1F` memorised). The three offer bytes
(A4-`0x9BB` bash, -`0x9BA` pick, -`0x9B9` knock) are set when a game starts
(`0x2C4EE`, `0x2C7F8`); no other writer that sets them again was found.

- **Bash**, code 2: each member in party order until one succeeds. Strength
  3..7: 1 on d6; 8..15: 1..2; 16..17: 1..3; 18: 1..3, 1..4 (exceptional 51+),
  1..5 (99+); 19..20: 1..7 on d8; 21: 1..9 on d10; 22..23: 1..11 on d12; 24:
  1..19 on d20; 25: always. Success sets both sides' door bits to 1.
- **Bash, code 3**: only the first member is ever used, and the loop does not
  advance: he rolls until he succeeds (19..20: 1..3 on d6; 21..22: 1..4; 23:
  1..5; 24: 1..7 on d8; 25: always; 18 with exceptional 91..99: 1, 100: 1..2
  and a failure withdraws the offer). With strength under 18, or 18 with
  exceptional under 91, the routine **never returns** (seen in the harness: the
  game's own code). Strength outside 18..25 withdraws the offer first.
- **Pick**: each member rolls d100 against `+0xEB` until one is at or under it
  with byte `+0x19A` = 0. The offer is withdrawn after one try, successful or
  not. On code 3 it only withdraws the offer.
- **Knock**: the first memorised copy of spell `0x1F` is used up and the party
  walks through; the door bits stay as they were.

### 10.3 Clock

Seven words from `0x4BC6` with limits 10, 10, 6, 24, 30, 12, 256: tick,
minute, ten minutes, hour, day, month, year. `0x1298C(count, word)` adds one
unit at a time and carries once per word per unit; the year word is not taken
down, so every unit after year 256 ages the party again. After adding,
`0x12702` expires timed effects (13.1).

## 11. Saved files, run order and the commands handed out (2026-12-25)

### 11.1 Character data

A `.guy` file is one character: the 0x1B2-byte record, then its items when the
long at record `+0x152` is not 0 (0x42 bytes each, the next one present while
the long at item `+0x2A` is not 0), then its effects when the long at `+0xF2`
is not 0 (10 bytes each, link at `+6`). Writer `0x32B50`, reader `0x330CE`.
All six shipped files parse to their exact length. **confirmed** (closed
structure).

`savgamX.dat` (writer and reader around `0x3379E` / `0x33A1C`): area letter
(1), the script words `0x4B00` (0x800), `0x7C00` (0x800), `0x7A00` (0x400),
the script block (0x1E00), x, y, facing and one byte (8), previous mode (1),
mode (1), three wall-slot pairs (12), member count (word), then each member as
above. The shipped saved game parses to its exact length with 6 members.
**confirmed** (closed structure; the field names are from the code).

### 11.2 A new game

The set-up (`0x2C4C0`) puts the party at x 7, y 13, facing north, offers all
three door attempts and leaves the level word 0, which makes the main loop
load script block 1 (**code**). Block 1's entry script then places the party
itself.

### 11.3 Run order (**confirmed**, `oracle/host.py`)

First run of a new game: entry, then the level word `0x4BF2`. After a command
loaded another block (`0x2E97C`): entry, level word, step, look; a further
load restarts this. Forward key (`0x2EBF4`..`0x2EC86`): step script; if it
loaded a block, the sequence above and no step; else copy the position to
`0x4BF0` / `0x4BF1`, move, look script. Loading a block (`0x1C36A`) zeroes
words `0x4C00`..`0x4C1F` and `0x7F79`..`0x7F82` (not when a saved game's block
is taken up again), sets `0x4BE5` = 0, `0x4BE6` = 1, `0x7ED2` = `0x7ED3` = 0
and `0x7EE1` = 0xFF.

> **Correction to 10.1:** while the look script runs for the Look command,
> word `0x7ECA` holds 1; afterwards its search bit is put back (**code**,
> `0x2EB8C`).

### 11.4 The commands (**confirmed** unless marked)

| Command | Behaviour |
|---|---|
| loadMap `0x21` | first operand; 0xFF and 0x7F do nothing; else word `0x4BC5` = block, map loaded, word `0x7EC9` = 0 |
| loadWalls `0x37` | first operand 0x7F: set 0 into slot 1 only. Words `0x4BE7` and `0x4BE8` both not 0: first into slot 1, third into slot 3, 0xFF skipped. Else operand i into slot i, 0xFF clears the slot |
| picture `0x0E` | 0xFF: back to the view. Word `0x7EE1` = 0xFF: a value of 0x78 or more is a `BigPic.tlb` picture, less a `Pic.tlb` picture. Else head (`0x7EE1`) over body (value) |
| menuAcross `0x2B` | stores the option's number from 0; Return stores 0 |
| inputString `0x10` | upper case (at most 40 characters is **code**), nothing becomes one space |
| passTime `0x34` | clock routine (amount, unit) |
| engine call `0x080C` | yes / no; flags compare the key with `N` |
| menuDown `0x15` | stores the line's number from 0 (**code**) |
| showEncounter `0x0C` | word `0x7EC0` = distance, `0x7EC1` = the lesser of it and the open squares ahead, at most 2 (**code**) |
| engine calls | `0x0809` wait for a key, `0x2E10` redraw, `0xC01E` party one square forward, `0xC018` wall seen, `0x6803` next picture frame, `0xB200` sound, `0x080F` money change for the current member (23.4) |

## 12. Character values and items (2026-12-25)

Grade **confirmed**: the game's routines and `tools/gatewaytothesavagefrontier/items.ts`
agree on made-up characters, items and item types
(`oracle/items.py`, `vectors/items.json.gz`). The user's six saved characters
already hold exactly what `recalculate` writes (0 differing bytes; with their
items removed the values differ), which checks the item-type table and the
record offsets against real data.

### 12.1 Routines

| Address | Routine |
|---|---|
| `0x29300` | recalculate (1,500 cases) |
| `0x28AAA`, `0x28BE6`, `0x28C50`, `0x28D1E` | weapon, armour movement, protection, encumbrance (inside it) |
| `0x29670`, `0x296F6`, `0x297E8`, `0x29870`, `0x298EC`, `0x29766` | dexterity and strength tables |
| `0x306BA` | ready / put away (800) |
| `0x299EA` | drop (300) |
| `0x31106` | carrying test; recalculates first (300) |
| `0x308BC`, `0x3094C` | halve, join (300 each). Join compares three bytes of the other item with themselves |
| `0x28D70` | item name (300) |

### 12.2 Item type table and item record

`DiskA/Items.dat` (2,048 bytes) is loaded at `A4-0x225A`: 16 bytes a type.
Byte 0 slot (9: ring; 2: armour), 1 hands, 6 protection (bit 7: counts),
9 damage dice, 10 sides, 11 bonus, 13 classes allowed, 14 flags (2 missile,
4 strength applies; bit 7 and bit 0 add the plus of a readied quiver).

Item (0x42 bytes): `+0x2A` next, `+0x2E` type, `+0x30..+0x32` three name word
codes, `+0x33` plus, `+0x34` save bonus, `+0x35` readied, `+0x36` which words
are hidden, `+0x37` cursed, `+0x38` weight (word), `+0x3A` count.

### 12.3 Word lists

Pointer tables in the data hunk, one after the other from `A4-0x523E`: 17
classes, 8 races, 9 alignments, 2 sexes, 7 coins, 9 states, then 266 item
words. All 318 pointers resolve to strings (closed structure). Spell names: 97
pointers at `A4-0x5A62`; spell table 16 bytes a spell at `A4-0x58DE`
(byte 0 class, 1 level, 4-5 duration, 7 whom it can be cast on: 0 battle only,
1 caster, 2 one, 4 party; 8-9 saving throw; 10 effect added). The exporter
copies all of these from the executable into the gitignored `game.json`.

## 13. Camp (2026-12-25)

Grade **confirmed** for the routines below on made-up characters and a made-up
spell table (`oracle/camp.py`, `vectors/camp.json.gz`, port `camp.ts`); screen,
keys, dice and the heap are stubbed, and so are the routines an effect runs as
it starts or ends and the attribute recalculation (their calls are counted).

| Address | Routine | Cases |
|---|---|---|
| `0x1298C` + `0x12702` | clock and effect expiry | 500 |
| `0x131A4` | rest, not interruptible by the player | 500 |
| `0x10396`, `0x10A72`, `0x3C042`, `0x1052E` | time needed, sorted list, may memorise, free places | 600 each |
| `0x3CFAA` | cast outside combat, 33 spell numbers | 1,320 |

### 13.1 Effect expiry

The elapsed amount is `count` times the clock radices below the unit, taken
off in steps of at most 10. An effect (10 bytes: `+0` id, `+2` turns, `+4`
data, `+5` has an end routine, `+6` next) with 0 turns is lasting. Quirk, kept
in the port: after the second effect of a list is removed the walk starts
again at the first, which loses the step twice.

### 13.2 Rest

Time left is seven digits like the clock at `A4-0x2A10`. Each step takes 5
minutes off, advances the clock, counts towards a healing of 1 hit point every
288 steps (`A4-0x29D4`), lets each member study, and every `[0x7ED2]` steps
interrupts with chance `[0x7ED3]` in 100. A spell to memorise is its number
with bit 7 set in the list at record `+0x1E` (84 places). Record
`+0x72` holds hours of preparation (4, or 6 above level 2); after them a spell
is learned every 3 steps per level. Memorising needs record `+0x19B` set and
`A4-0x6F6A` (the game sets it on the rest screen). A spell cast is marked to
be memorised again (`0x299B0`).

### 13.3 Casting

Ported: the healing spells 3, 58, 62, 71; every spell whose routine only calls
the common effect routine `0x3CD54` (found by its code pattern, not by name);
spell 32, which keeps 1-4 in the high bits of the effect's data. Not ported:
all other spell routines, saving throws, immunity, scribing scrolls.

Not compared with the game: the camp menu itself, how the rest time is chosen
on screen, message order on screen, which script words a rest needs beyond the
two above.

## 14. Screen frame and font (2026-12-25)

The screen is 40 x 25 cells of 8 pixels. Frame routines take game units (8000
+ 4 per cell; a unit is 2 pixels) and draw through `0x48FD8(row, column, slot,
image)`, slot `0x41` being `DiskA/Always.tlb` (loaded at `0x2C38E`). Image `n`
of that set is leaf `n` of the container; leaf 0 is its palette block. The
screen is drawn with the dungeon palette (9.4), whose colour 0 is dark blue.

| Routine | Screen | Made of |
|---|---|---|
| `0x4680A` | plain page (character screen) | black fill, top edge `0x464BE`, sides `0x4654E`, gold bar box of 2 rows `0x4661E` |
| `0x46A0E` | adventure | plain, a second black fill, bar across row 16, divider in column 16 (`0x468A6`), view border `0x4670C` (cells 2..14) |
| `0x46858` | tall foot | foot box of 11 rows |
| `0x46AF4` | divider in column 22 | used name `camp` in the code is ours |
| `0x46BCE`, `0x46BDE` | bar across row 16 | without or with its end pieces |

The pieces vary at random (`0x46FA2(n)`): bar pieces are image 2 (or 1 upright)
four times in five, else one of five others; corners one of four.

Confirmed: `frame.ts` gives the same draw and fill calls, with the same picks,
as the six routines under Unicorn (`oracle/frame.py`, 6 runs each,
`vectors/frame.json.gz`; control: other picks give other pieces). The image
blit and the fill themselves are stubbed, so pixels are not compared.

Font (code): `DiskA/GateWay.fon` is 768 bytes, 96 characters from the space,
8 bytes each, high bit left. The loader is `0x4C412`; the glyph printer
(`0x4C4FC`) takes character `- 0x20`. The lower-case places hold the capitals
again. A second optional 256-byte file holds codes below `0x20`; Gateway ships
none.

Text places (code): print calls take column, row, foreground, background. The
party list `0x28EF0` puts "Name" at (17, 2), "AC  HP" at (33, 2), members from
row 4, AC right-aligned to column 34 and HP to column 38; the name is white for
the chosen member, colour 4 if byte `+0x19B` is 0, 14 if `+0x19C` is 1. The
place line `0x2ABD8` is "x,y D hh:mm" plus " search" or " camping" at (17, 15).
The text window is columns 1..38, rows 17..22, colour 10 (`0x1D7F8`). Row 24
is printed at y = 188 and one column to the right (`0x2BE1A`); "Press ... to
continue" there is colour 4 on 1 (`0x34BFA`).

## 15. Combat: the rules (2026-12-25)

Confirmed: each routine below is ported in `tools/gatewaytothesavagefrontier/`
`combat.ts` and compared with the game's code under Unicorn on made-up fighters
(`oracle/combat.py`, `__tests__/combat.test.ts`; the control changes one fact
or rule and must fail).

| Routine | Rule | Cases |
|---|---|---|
| `0x1E8C0` | dice; the total is a byte | in all |
| `0x1766E` | start of a round: attacks (`0x182E6`), initiative d6 + dexterity (`0x296F6`), -6 when surprised (word `0x7ECB`), outside 0..20 is 0; movement in half squares (`0x17780`) | 300 |
| `0x13440` | next to act: highest initiative left, ties by d100 | 250 |
| `0x1E73C` | to hit: d20 (1 misses, 20 counts as 100) + byte `+0x19E` + side bonus >= armour class byte; the party's bonus changes by area word `0x4CF4` (+2 +1 0 -1 -2) | 300 |
| `0x1E6D4` | the other to-hit roll: d20 + bonus > `+0x19F` | 200 |
| `0x1E81C` | save: d20, 1 fails, 20 saves, else + modifier + `+0x18B` >= `+0xDF + class` | 300 |
| `0x2A5A4` | harm: status 4 at 0, 5 when over by 1..9, 6 beyond that or at 0 with status 1 | 300 |
| `0x177DE` | damage dice `+0x1A2+h`, sides `+0x1A4+h`, bonus `+0x1A6+h` (byte, no floor: a penalty larger than the roll wraps) | 300 |
| `0x198AC` | backstab: thief class, weapon kind none, 7, 8, `0x23..0x25` or `0x61`, target already attacked twice, small, facing away | 300 |
| `0x1994A` | direction between cells | 361 |
| `0x18EF4` | range: +2, then +3, on the armour class byte | 200 |
| `0x1888C` | the attacks of one combatant on one target, helpless targets, large-target dice | 900 |
| `0x1D9B6` | effect numbers asked for at each moment (`MOMENT_EFFECTS`) | all moments |

The dexterity routine means to give 0 below 2 (`tstb` then `bcs`, never taken),
so 0 and 1 give -4.

Not ported: what an effect does at a moment (`0x1D88A`, `0x1E278`) and the
message text of `0x17894`. Turns, the round's end and the aftermath: section 17.

> **Correction** to the `0x1888C` port: a missile attack (ammunition, or weapon
> type byte 14 = `0x0A`) takes its number of attacks from the weapon type
> (byte 5, at least 2) unless area word `0x4CF7` forbids missiles; the earlier
> port did not look at the flags or the area word.

## 16. Combat: the battlefield of a dungeon fight (2026-12-25)

Confirmed: `battlefield.ts` against `0x14BC2`, `0x153CC` and `0x15AE8` under
Unicorn on 260 made-up maps with 2..56 combatants (`oracle/battlefield.py`;
outputs as hashes, since they depend on tables of the executable; the test
needs the user's file).

- Ground: 50 x 25 bytes, tile number + 1, 0 off the field. 13 x 5 dungeon
  squares around the party's are drawn, each shifted 6 cells east per square
  and 5 cells south and east per row (a slanted projection). Each square is
  floor plus wall pieces by the four sides (open, solid, door; `0x1468A` reads
  both squares of a side). Under a roof, some closed squares get rubble.
- The members start facing the other side, which stands `0x7EC1` squares ahead.
- Placing (`0x15614`): each takes the first free, passable cell of a searching
  pattern within an 11 x 6 patch of its side's square, spilling to up to three
  neighbouring squares. Sizes (`+0xDE & 7`) cover 1..4 cells. A party member
  who is down is left as a body (tile `0x1F`); a monster that finds no room
  is taken out.
- The game has no guard if no room exists at all; ours throws.

The wilderness field (`0x152E4`) is in section 22. Combat pictures: section 18.

## 17. Combat: turns, rounds and the aftermath (2026-12-25)

Confirmed: each port gives the records, combat blocks, positions and draws of
the game's routine under Unicorn on made-up fights (`oracle/{ai,player,after,
weapon,monsters}.py`, vectors with made-up values only; every suite has a
control that changes one fact and must fail). Screen, sound, messages, the menu
command and yes/no questions are hooked; effect routines, item recalculation
(its own harness) and the allocator are stubbed where named in each oracle.

| Routine | What | Port | Cases |
|---|---|---|---|
| `0x2A732`, `0x343FC` | opponents in range or in sight | `sight.ts` | in turns |
| `0x164B2` | reach and movement costs | `sight.ts` | in turns |
| `0x174A2` | the computer's turn: spell and item skipped, morale, flight, surrender, bandaging, approach, target, attack, guard | `turns.ts` | 1,900 |
| `0x13DFC` with `0x137C2`, `0x1372C`, `0x19E38`, `0x1A2BE`, `0x1A3E8`, `0x2A904` | the player's move, attack on an ally, leaving the field, aim, delay, guard, quit, quick | `player.ts` | 900 turns, 1,200 aims |
| `0x18C90` | the attack as struck: facing, free blows, sweep, ammunition | `turns.ts` `strike` | in turns |
| `0x14144` | end of round: round number, dying, bandaging, whether the fight goes on | `fight.ts` | 700 |
| `0x39E60`, `0x39AF0`, `0x39D30` | the fallen, coins and things, effects that end, experience | `fight.ts` `settle` | 1,500 |
| `0x1660A`, `0x16500` | the computer's choice of weapon | `weapon.ts` | about 1,150 |
| `0x32D36`, `0x33338` | stored monster (422 bytes) and item (63) to records; effects 9 to 10 bytes | `monsters.ts` | 60, 120 |

The monsters' set-up is confirmed (section 23). Code grade: the fight loop `0x1428C`, the set-up `0x15ED6` (centre from area
words `0x4CFE` / `0x4D00` when word `0x4D01` is 1, else the party's square) and
the words the script reads afterwards (`0x3AC34`, `0x2DA16`): party word
`0x7EC7` is 0 won, `0x80` lost, `0x81` fled (those who did not flee leave the
party); `0x7ECA &= 1`.

**After an encounter with no monsters** (handler `0x2D964`; **code**, 2026-12-26).
The handler takes the vault (area `0x4CFC` = 1), else the shop (party `0x7F6C`
= 1), else the temple (`0x7EE2` = 1), else the treasure screen, clears the
flag it used and ends with `0x7ECA &= 1`. The treasure screen is `0x3AC34`, the
routine that also ends a fight: it clears `0x7EC7`, `0x7F70..0x7F72`, `0x7EE3`
and `0x7EE6`. The shop, temple and vault routines write none of these. Indoor
and outdoor fights go the same way (no branch on the kind of map in the
handler). `0x3A9B0` also leaves in `0x7EC8` a count of the guests who went
down; no script of the user's refers to that word (operand scan of all
blocks: `0x7EC7` 27 references in 10 blocks, `0x7EC8` none), so it is not ported.

## 18. Combat: the screen (2026-12-25)

Grade code, not compared with the running game.

- 7 x 7 squares of 24 x 24 pixels; square (column, row) at `(8 + 24c, 8 + 24r)`.
- Ground picture number = byte 3 of the 4-byte tile record (`A4-0x6046`):
  below 34 in `DungCom.tlb` (dungeon) or `WildCom.tlb` (outdoors, the chooser at
  `0x15326`; **code**), from 34 in `RandCom.tlb` (number - 34).
- Monster picture: `Cpic.tlb` leaf with the third operand of the script's
  add-monsters command as id; attack pose id + 128. Turned to the left
  (facing 4..7) it is mirrored.
- Party figure: `CBody.tlb` id `+0x146`, over it `CHead.tlb` id `+0x145` at the
  same place; both +64 when the size letter at `A4-0x5DE5 + +0x148` is `T`.
  Colours are replaced through the 12 indices at `A4-0x6DBA` by the record's
  `+0x149..+0x14E` and `+0x1AB..+0x1B0`.
- Palette (**correction**: not the dungeon view's): the set-up selects screen
  mode 0 (`0x1603E` -> `0x2AD80` -> `0x41ABA`, code). Its table is
  A4-`0x7494`, in which `0x10028` sets colour 0, the ground, and colour 13
  (**confirmed**, `oracle/palette.py`): outdoors brown `C07030` and blue
  `0000A0`; in a dungeon grey `303030` and `F050F0`; with area word `0x4CF7`
  set blue `0000A0` and `F050F0`. Modes: 0 `-7494`, 1 `-7434`, 2 `-73D4`,
  3 `-7374` (dungeon view), 4 `-7314` (map).

## 19. Combat: spells (2026-12-25)

### 19.1 Casting

Confirmed: `casting.ts` and `effects.ts` give the records, combat blocks, effect
lists, field and draws of the whole `0x3CFAA` under Unicorn on 1,500 made-up
casts (`oracle/spells.py`; the picker, drawing, text and the attribute
recalculation are stubbed; controls: no saving throw, and effects not listened
to, must differ). Spells 1, 2, 3, 4, 6, 7, 8, 9, 15, 16, 17, 19, 20, 21, 23.

- Spell routines: table at `A4-0x9B6` filled by `0x4042A`. Effect handlers:
  table at `A4-0xDE2` filled by `0x21C74`. The picker is called through the
  pointer at `A4-0x293E` (`0x192B2` in a fight).
- A fumble (effect `0x4A`, one time in two) casts nothing. Calling the targets
  off asks whether to give the spell up; answering no asks for targets again.
- Common routine `0x3CD54`: save (table bytes 8, 9); a touch spell (byte 2 =
  `0xFF`) then needs a hit, and one miss leaves the damage at 0 for the rest;
  damage (`0x1F488`); effect in byte 10 (`0x1F79A`), turned away by immunity or
  by a made save when byte 8 is 1.
- Working values the handlers change: the d20 (`-$23D0`), morale (`-$1A4A`),
  save (`-$B4D`), damage and its kind (`-$1A42`, `-$1A41`), effect being added
  (`-$B36`).
- A casting time (byte 12 / 3, code grade) makes the spell wait: initiative
  drops by it and the spell goes off at the caster's next turn; a hit loses it.

### 19.2 The computer's choice

Confirmed (`oracle/choice.py`, 600 cases, `0x16394` with `0x161BA`; the casting,
the search for somebody hurt and the friends-near check are stubbed): only with
the may-cast flag, morale byte above `0x7F` (or word `-$23D1`) and an enemy
left. It tries 1d7 levels of urgency from 7 down, three random memorised spells
at each; a spell qualifies when table byte 13 reaches the urgency and somebody
is in range `byte 3 x caster level + byte 2`.

Not ported: the other spells, effects with no handler in `effects.ts` (among
them the area effects `0x15`, `0x2D`, `0x2E`, `0x31`), turning undead
(`0x16090`), item use (`0x162BA`), the game's target picker.

## 20. Money, treasure, shop and vault (2026-12-25)

Port `treasure.ts`, harness `oracle/money.py` (made-up parties, piles and item
property records), `__tests__/money.test.ts`. **confirmed** unless marked.

| Routine | Address |
|---|---|
| vault menu (loads and writes `Vault.dat`) | `0x46214` (code) |
| shop menu / buy | `0x3B512` (code) / `0x3B342` |
| treasure menu / screen before it | `0x3A65C` / `0x3AC34` (code) |
| pool / share | `0x36798` / `0x36866` |
| take coins / drop coins | `0x36C86` / `0x36C02` |
| guests' part of a treasure | `0x3AA60` |
| take a copy of an item | `0x3B25C` |
| script command 0x27 / random item | `0x2DAFC` / `0x3711A` |

- The pile is seven longs at `A4-0x1A3A` and an item list at `A4-0x1A1E`.
  Coin kinds are worth 1, 10, 100, 200, 1000 of the smallest (table
  `A4-0x6196`), then gems and jewellery.
- A shop's goods are the pile's items, put there by command 0x27; the price is
  the item word `+0x3C` shifted by the factor word 0x7F6D (1, 2, 4, 8: sixteenth
  to half; 0x20, 0x40, 0x80: two, four, eight times; else as is). The buyer's
  own money pays first; the change comes back as the two largest coins.
- Command 0x27 sets the seven coin words and takes an item byte: under 0x80 a
  stored item block (order reversed, code grade), 0xFF nothing, else that many
  random items less 0x80. Random items are built from fixed tables in code and,
  for some types, from 8-word property records at `A4-0x5DCE` (read from the
  user's file at run time).
- Shares and guests' parts are cut to bytes or words as the game does it
  (a guest takes only the low byte of its part per coin kind).
- Not ported: the menu's detect-magic spell, naming (`0x28D70`, the remake
  uses `itemName`), the question a shop asks before buying a scroll that still
  holds a spell (`0x30192`).
- **A script's treasure joins the next fight's loot** (code). The fight's
  collector `0x39AF0` adds the monsters' coins to the seven words and puts
  their items in front of the list; only the script's clear command
  (`0x2D8C0`) empties it in between. When no one of the party's side is left
  standing and a member has status 3, `0x3A194` drops the whole pile.

  > **Correction:** an earlier version said this was not checked; the remake
  > did not add it.

## 21. Temple, appraising and selling (2026-12-25)

**confirmed** unless marked.

| Routine | Address | Port | Harness |
|---|---|---|---|
| temple menu | `0x437AC` (code) | `remake/trade.ts` | |
| service menu and the ten services | `0x435E0`, `0x42EAA`..`0x4355A` | `temple.ts` | `oracle/temple.py`, 3,000 cases |
| appraise | `0x37926` | `treasure.ts` `appraise`, `keepStone`, `sellStone` | `oracle/money.py`, 500 |
| offer and sale | `0x30D1E` | `offer`, `sellItem` | `oracle/money.py`, 500 |

- Fees in gold, in list order: blindness 1000, disease 1000, wounds 100 / 350 /
  600 / 5000, poison 1000, raising 5500, curse 3500, stone 2000. The character
  pays if able, else the pile. Where the character shows nothing of the kind
  the priest asks first, and takes the fee anyway.
- Wounds: 1d8, 2d8+1, 3d8+3; the dearest restores all but 1-4 of what is
  missing and lifts blindness, the six diseases and effect 0x44, then
  recomputes intelligence and wisdom.
- Raising leaves 1 hit point. One who was also poisoned loses nothing more;
  otherwise constitution drops by 1 and, from 14 up, hit points above the
  rolled ones are reduced by a share that depends on the class levels.
- Lifting a curse removes effect 0x24, else makes the first cursed item
  unreadied. When that item carries an ability (byte `+0x41` over 0x7F) the
  game recomputes all abilities (`0x1ED54`); **not ported**, those cases are
  left out of the comparison.
- A gem appraises to 10..5000 by a d100, jewellery to 100..11999 by a d100 and
  a second roll. A stone is kept as an item (with room for it) or sold at once
  for platinum (value / 5).
- A shop offers half an item's value word, times quantity / 20 for bundles.

## 22. The outdoors (2026-12-26)

**confirmed** unless marked.

| Routine | Address | Port | Harness |
|---|---|---|---|
| map drawer | `0x43AA6` | `overland.ts` `outdoorCells` | `oracle/overland.py`, 300 |
| redraw's look ahead | `0x44E10` | `lookAhead` | `oracle/overland.py`, 3,000 |
| fight ground chooser | `0x15396`..`0x153B2` (code) | `buildField` | |
| wilderness field | `0x152E4` (`0x14D1E`, `0x14E22`, `0x1515A`, `0x14FC2`) | `battlefield.ts` | `oracle/battlefield.py`, 60 of 320 |
| flying missile's view | `0x29D7C` | `turns.ts` `missile` | `oracle/missile.py`, 1,500 |

- **Map.** A 16x16 grid: the first plane of the level block holds a tile number
  per square (drawn as number + 46, from the three tile blocks the script's
  wall command names; outdoors only the tile blocks load, sets 19..29 as 31
  higher). The view shows 11x11 squares, scrolled 0..5 to keep the party near
  the middle, with the party mark (tile 256 + facing / 2) on top.
- **Moving** is the dungeon's loop, keys and step. A side without a wall is
  open only in a dungeon; outdoors the two door bits decide.
- **The redraw** leaves the wall ahead in `0xC04E`, the square byte in
  `0xC04F` and the **door bits ahead in word `0x4CF6`**. The outdoor step
  script cancels the step when `0x4CF6` is 0.

  > **Correction:** the port did not set `0x4CF6`, so no step outdoors
  > succeeded in the remake.

- **Field.** 50x25 cells of plain ground, then by one feature byte per kind of
  country (table A4-`0x6EEE`, kind = low byte of area word `0x4CA1`): a
  slanting stream with crossings, trees of one or two cells, small objects.
  Placing and combat are the dungeon's with no walls. Only kinds 0..39 are
  compared; past the table the game reads pointers.
- **Missile.** The port's later passes were wrong (part-squares must carry
  over; the step leaving the window is not taken back); open ground raised an
  error in the remake. Some long flights (3 of 1,500 made-up ones) never end in
  the game; the remake ends them with the view on the target (our change).


## 23. Monster set-up, difficulty and the party menu (2026-12-26)

### 23.1 addMonsters (**confirmed**, `oracle/addmonsters.py`)

`0x2CCCA` run whole with the loader `0x334E6` and both converters (80 made-up
cases, 1,049 monsters) equals `loadMonsters` (`remake/fight.ts`), record, items
and effects.

- Difficulty is area word `0x4CF4`: other side only (record `+0x19C` = 1),
  `+0xF7` `0x80` -> `0xB1`, below 5 hit points `+0x1A9` and `+0x78` times
  `(d + 2) / 4`, both 1 if either becomes 0. No hit points are rolled.
- A new game sets 2, the unchanged strength (`0x2C41E`, code); the game's menu
  changes it (`0x119F8`, code).
- Every copy after the first gets its items and effects **in reverse order**
  (the port did not; corrected).
- A new word 0 counts as 1; at most 0x3F monsters.
- On the user's 69 stored monsters at difficulties 0..4 (run locally, nothing
  kept): hit points equal in 345 of 345 cases, whole output in 340. The other
  five are one monster with an item whose name length byte is over 127, where
  the game writes a zero before that item's own memory.

So outdoor monsters are as strong in the remake as the game's set-up makes
them: stored hit points (median 26, highest 150 over all monsters), unchanged
at difficulty 2, and the count the script gives. Not compared: a fight's
outcome in the running game, and the script's choice to meet at all against
the player's choices (the play bot always fights).

### 23.2 Party menu lines (**confirmed**, `oracle/partymenu.py`, 600 cases)

`0x285F2`, called by script command 38 with operand 0. The flags it sets before
its selector `0x26452` are `partyLines` (`party-menu.ts`). Training needs a
current member and party word `0x7EA8` above 0 (the classes taught there);
"begin adventuring" needs area word `0x4CFD` to be 0; loading is not offered
with a party. The actions behind the lines are not ported.

### 23.3 Training hall (**confirmed**, `oracle/training.py`; corrects the earlier read of it)

`0x2595A` run whole with `0x45186` and every routine under it (2,500 made-up
characters, made-up tables) equals `training.ts`; the spell list `0x3C8A8`
kind 4 in 200 cases.

- Order: status `+0x19A` must be 0; **then** the fee of 1,000 gold: short of
  it, another member is picked to pay, before the character is looked at.
  Then the class checks, a yes/no, payment (`0x25868`), the level.
- The class loops run over 8 entries (the eighth has no name).
- Table A4-`0x67BE`: a row of 0x82 bytes per class, 13 experience longs then 13
  levels of spells a day (6 bytes each); paladin, ranger and magic-user spell
  tables are later rows' (`-0x6604`, `-0x6582`, `-0x6500`).
- Per class: level limit (`0x460A2`), race and ability limit (`0x25A6A`),
  experience for the next level. One class goes up at a time, the one with the
  highest requirement (it uses the last class's level, the game's slip).
  Experience above the level after next is cut, even when training is refused.
- A level runs `0x45186`: attacks, spells a day and spells known, saves,
  thief skills; hit points are two rolls, the better, plus constitution,
  divided by the number of classes; a magic-user (or ranger above 8) then picks
  one spell.
- The fee check rounds the purse up and the payment cuts coin counts to 16
  bits, so five coin kinds can fall short; the game then takes from the words
  after them. **Deliberate change**: we stop at the fifth.
- Not compared: the screens and their order of text, which member the game's
  picker offers.

> **Correction (2026-12-26):** `0x44E5A` clears the eighteen slot bytes
> `+0x12E`..`+0x13F`, magic-user row included. `training.ts` cleared twelve, so
> the remake added a magic-user's spells a day again at every training. The
> vectors had no leftover slots to show it; they do now.

### 23.4 Companions and routine 0x80F (**confirmed**, `oracle/companion.py`)

- Script command 0x36 (`0x2E27C`, `0x3372E`, `0x34076`): with party word
  `0x7F3E` at most 7, the monster's record, items and effects are read (no
  difficulty scaling), `+0x127` gets its number, `+0x147` the lowest free icon
  slot 0..8; with `+0xF7` above 0x7F the level values are recomputed
  (`0x45186`); it becomes the current member. Then `+0xF7` = `morale / 2 |
  0x80` and `0x29300`. With a full party nobody joins, but the morale byte and
  the recalculation still hit the current member (the game's; kept).
- Command 0x3E (`0x2E60A`, `0x2B2FA`): the current member is unlinked with its
  items, the one before it becomes current.
- Command 0x0A with bit 7 drops the chosen member when the script has written 0
  to both its name cell (`0x7C00`) and status cell (`0x7D00`) (`0x2CB88`,
  **code**, not harnessed).
- Engine routine 0x80F (`0x36260`): the current member's coins of each of the
  first four kinds become the next kind at the rates at A4-`0x5DDA`; weight
  follows. It is money changing only.
- In fights and shares a member with `+0xF7` of 0x80 or more is run by the
  computer (19.2), gets no share when coins are shared and takes its own part
  of a treasure first (`0x3AA60`, section 20). The companion's combat figure is
  its monster picture (our reading of `0x3372E`, **code**).

## 24. Making a character and adding to the party (2026-12-26)

### 24.1 Creation (**confirmed**, `oracle/creation.py`)

The party menu's first line, `0x28432`, run whole with windows, menus, dice,
the name line, the picture editor and the save question stubbed: 1,500
characters on made-up tables (record, effects and every die) and 600 on the
program's own (hashes) equal `creation.ts`.

| Step | What it does |
|---|---|
| blank record | colours `+0x149` / `+0x1AB` from A4-`0x6DBA`, `+0x125` 0x32, `+0x73` 0x28, `+0x127` random(256), icon slot 10 |
| people (`0x274B0`) | 1-5 and 7 (6 is not offered); `0x26856` gives the size `+0x148` and lasting effects |
| sex | `+0x11A` 0 / 1 |
| calling (`0x2774C`) | the people's list (A4-`0x6ABA`, 14 bytes a row); **3,000 experience**, level 1 in each of its classes, experience divided by their number (`0x26986`) |
| leaning (`0x27974`) | the class's list (A4-`0x68A4`, 12 a row) |
| age | once: base + dice from A4-`0x6A4A`; a multi-class takes the maximum, no roll |
| abilities (`0x27BB4`) | each the best of six 3d6+1 with the people's adjustments, then `0x26B6C`: age steps, people and sex limits, class minimum; percentile strength for an 18 in a fighting class |
| money | a die per class is rolled and thrown away; **35 platinum** |
| spells | a priest knows every level 1 priest spell, a magic-user five set ones |
| hit points | the training hall's two-roll rule and constitution, divided by the classes, at least 1 |
| training | `0x2595A` in creation mode: free, silent, every class that can, until none can; no experience cut, no one-class rule; a magic-user's new level brings a set spell |
| roll again | from the abilities on: the age stays, spells and the highest level are not cleared |

Then the name (15 characters; empty gives the character up), the head and body
editor (head 0..13, body 0..31) and "save?". The game writes the character
to a file of its own; it does **not** join the party. The remake keeps it on a
roster (in its save and the shell's store) and writes nothing to the user's
files. **No
copy-protection question** is on this path.

### 24.2 Add, remove, drop

- Add (`0x2480C`): the test from `0x2493A` is **confirmed** on 4,000 made-up
  parties (`oracle/add.py`): room is six of one's own or eight in all; not a
  character already there; no paladin beside evil and no evil beside a paladin;
  at most three rangers. The list of files and the loading are not run.
- Remove: the current member's file is written and they leave; one of the
  game's own people (`+0xF7` 0x80 up) is dropped instead. Drop asks twice and
  deletes the file (**code**). The remake asks once.
- A new party starts as the game's new game does (11.2: x 7, y 13, facing
  north, script block 1, whose entry script places the party; difficulty 2).

## 25. More spells, effects at their moments, turning undead (2026-12-26)

### 25.1 Spells (**confirmed**)

`casting.ts` now covers spells 1-9, 11, 15-25, 29, 30, 32, 33, 38, 42, 44,
45, 47-50, 52-55, 58, 71, 94 and 100: 3,000 castings (1,500 committed) equal the game's
`0x3CFAA` (`oracle/spells.py`, `vectors/spells.json.gz`). Not compared: the
window scroll of the fireball's drawing. Found on the way:

- A missed touch spell ends the damage for the rest of the casting but not the
  effect: each later target still gets its own save.
- Fireball (47) indoors does not use the targets picked: it takes everybody
  within 2 of the aimed square. With the no-missiles word set nothing happens.
- Haste and slow (48, 55) take as many of one side as the caster has levels;
  one under the opposite spell only loses it.
- The die of a saving throw is stored for the effects even on a 1 or a 20.
- The spell table is read past 100 rows (spell 100).

The earlier oracle stubbed `0x34552` as an animation step; it is the arc test,
and the stub made every reach list's direction 0.

### 25.2 Effects (**confirmed**)

`0x1D9B6` with 55 effects (5, 8-10, 17, 19-22, 25, 27-29, 31, 33, 36-39, 41,
42, 45, 46, 49, 51-53, 63-67, 70, 71, 73, 82, 84, 93, 100, 101, 105, 106,
108-113, 115, 117, 119, 133, 151, 153) equals the port over 1,600 made-up
calls (`oracle/effects.py`, `vectors/effects.json.gz`). Silence, the two
circles and prayer (21, 45, 46, 49) are also heard from a holder near enough.
Handlers that read the fight get it through `EffectWorld`; the remake now
raises every moment in ordinary attacks.

> **Correction (section 34):** the rules then still lost part of what is heard
> there; many effects monsters carry were missing. Other effect numbers do nothing in
the port.

### 25.3 Turning undead (**confirmed**)

`turning.ts` equals `0x16090` with `0x18822` and `0x18606` over 700 made-up
fights (`oracle/turning.py`). d12 is how many, d20 the roll; the weakest kind
(`+0xE9`, 1..12) goes first; a positive table entry turns (the creature
leaves), zero or less destroys, and destroying may go on past the d12, six in
all. The table at `A4-0x6EA4` (ten columns a row) is read from the user's
file. The game takes the cleric level itself for columns 1..8, so a paladin
with no cleric levels reads one column before the table's row; kept. The
player's menu entry uses the computer's gate without the candidate (**code**).
The remake's messages are its own.

## 26. Items used in a fight and from the character page (2026-12-26)

**Confirmed** against the game's routines under Unicorn (`oracle/itemuse.py`,
synthetic items and fighters; `itemuse.ts`, `__tests__/itemuse.test.ts`):

| Routine | What it does | Cases |
|---------|--------------|-------|
| `0x30A88` | use an item: the spell it holds (word `+0x40` low seven bits, or the three scroll slots `+0x3F..0x41`), who may read a scroll (`0x45EFE` / `0x45F52`), spending a charge, a count or a scroll line, dropping the empty item | 900, with the casting path and the scroll list stubbed |
| `0x3CFAA` with the item flag | a spell out of an item: caster level 6 for a spell that is not class 3, nothing forgotten, range from level 6 | 150 whole castings |
| `0x162BA` | the computer's choice of an item in a fight: a d7 is always drawn, urgency from 7 down, readied items that are not scrolls; spell numbers above `0x38` lose `0x17` | 300 |
| `0x160E0` | whether a spell's area would catch a friend: every friend caught rolls a save, and any failure counts | inside the 300 |

Controls: the same uses judged outside a fight, and the same castings not
taken from an item, differ.

**Correction:** the computer's spell choice in the remake treated `0x160E0` as
always false (as `oracle/choice.py` stubs it), so it drew none of those saves.
It now runs the port.

**Code grade** (read, wired, not compared with the running game): the remake's
Use entries in the turn menu and on the character page. From the character
page a spell that only works in a fight is refused without spending the item;
that is our choice. Scribing: section 30.

## 27. Rest interruptions, one random meeting, and more spells (2026-12-26)

### 27.1 What breaks off a rest

**Confirmed** by reading the code (no new harness); `0x131A4`:

- The chance is area word `0x7ED3` (in 100) and the wait is word `0x7ED2`, in
  five-minute steps; 0 means never. The block's scripts set both, and loading a
  block clears them (`0x1C36A`, `blockLoaded`). The remake does the same.
- **Correction:** the step counter (`A4-0x2964`) is not per rest. It carries
  from one rest to the next and only starting or loading a game clears it
  (`0x2C546`, `0x2C848`). The port and the remake now keep it (not saved, so a
  loaded game starts at 0, as in the game). It makes no difference where the
  wait is 1, as on the town squares tried.
- `0x120CC` is the camp's automatic-healing command, not the rest: it refuses
  where the chance is exactly 100. It is not in the remake.

### 27.2 A meeting with two creatures of 8 hit dice

**Code** (one traced run of the play bot, block 21): the step script picks by
place and rolls. The square's event byte (`0xC04F & 0x7F`) is the zone; after
at least 3 steps a d100 is compared with a per-zone table, the zone selects the
monster, and the count is a roll (2 or 3 here). Nothing on that path reads the
party's level or strength. A choice menu is offered before the fight; only the
branch the bot took was followed. The remake runs the same script (the
commands on the path, `random`, `readIndexed`, `onGoto` and the arithmetic,
are among the harnessed ones; `addMonsters` is 23.1).

### 27.3 More spells in fights

**Confirmed** (`oracle/spells.py`, synthetic fighters; 1,500 castings committed
over all spells): 31 (knock: the message only in a fight), 37 and 39 (cures,
on the first one chosen), 40 (cause disease, its effect marked for an end
handler), 41 and 46 (dispel magic: every effect whose data byte is not `0xFF`,
chance 50, plus 5 a level above, less 2 a level below). Dispel has a quirk,
kept: it goes over the **first** one chosen once for each one chosen, so the
others are untouched.

Not ported in dispel: removing clouds (the remake has none) and end handlers of
removed effects (reported as unported). Friends (14) was tried and left out:
its effect recalculates charisma through `0x1ED54`, which is not ported.

## 28. The attribute recalculation and the spells that need it (2026-12-26)

**Confirmed** (`recalc.ts`, `oracle/recalc.py`: 2,400 cases over the six
attributes, made-up characters, items and class limits; controls: no items, other
limits). `0x1ED54(member, attribute)`:

- From the natural value (`+0x10 + 2n`) by the readied items with `+0x41` above
  `0x80`, then the effects (strength `0x26` adds its die to the strength,
  `0x92` and `0x0C` replace it when greater; `0x44` on wits; `0x0E` adds its
  data to charisma). The exceptional part is cut to a byte before the cap of 100.
- Constitution remakes the hit points from `+0x12D`: a bonus per hit die up to
  the class limits (`A4-0x5E9D`), divided by the number of classes (none would
  divide by zero). Levels up to the old class's (`+0xE6`) add nothing. 20 or
  more gives effect `0x3E`.
- Removing effect `0x0E`, `0x0C`, `0x26` or `0x92` (`0x1E2C4`) recalculates;
  their end routines are empty.

Spells now cast in fights (`oracle/spells.py`, same vector file): 12 enlarge,
13 reduce, 14 friends, 35 strength. The temple's lifting of a curse from an item
with a power recalculates all six (`temple.ts`, the skipped cases of 21 now run).
**Code** (the same routines, not harnessed outside a fight): 12, 14, 35, 37 and
39 from the camp and character page.

Still to do: lightning `0x3F33C` and cloud `0x3E1B0`.

**Remake fixes found by the browser run:** a fight saved while a scroll was
being read could not be loaded or drawn (the chosen scroll was not saved), and
item names in the fight carried the readied mark.

**The choice before a meeting** (block 21 zones, one saved instance): two
choices, one that fights and one that leaves; both work in the remake (leaving
returns to walking on the same square).


## 29. Lightning and the stinking cloud

`casting.ts` (spells 51 and 34, `inCloud`, `endCloud`, the cloud part of
dispel). Confirmed against the game under Unicorn (`oracle/spells.py`, the
dungeon battlefield): `vectors/spells.json.gz`, `lightning.json.gz` (400
bolts among walls), `clouds.json.gz` (150 clouds, then ended or dispelled).
Null controls: with no wall throwing back, more than 20 bolts differ; with
the cloud left lying, more than 50 of the 150 differ. Drawing is not
compared.

Lightning `0x3F33C` -> `0x3EFDC` (one square) and `0x3F0BA` (the run):

- damage is one d6 per caster level; the save is for half;
- it strikes the aimed square, then runs on away from the caster for a length
  of 14 (straight step 2, diagonal 3), striking whoever it passes;
- in a dungeon (area word `0x4BE6` is 1) a wall throws it back once per
  contact; thrown back within 8 of the caster for the first time, it gets 8
  more;
- a creature whose record name begins "SH" is healed by the amount.

Stinking cloud `0x3E1B0`: a 2 x 2 patch of ground `0x1E` (squares that are
walls or off the field stay as they are), a node on list `A4-0x2962` keeping
the ground under it, effect `0x28` on the caster for caster-level turns
(data byte: level + 16 x the cloud's number). Ending that effect (`0x204F6`)
restores the ground (a body square where one lies) and lays the other clouds
down again.

Standing in it (`0x1E42C`, also run at each round end and on entering):
unless effect `0x1F`, `0x20`, `0x6F` or `0x7D` is on, a save against class 0.
Made: effect `0x1E` for 1 turn (`0x20054`: no spell or attack choice this
turn, armour bytes `+0x1A0` / `+0x19F` 2 worse, floor `0x32`). Failed:
effect `0x1F` for 1d4+1 turns (helpless).

Dispel magic (end of `0x3E988`): over the nine squares round the aim, each
cloud node not yet tried goes by a d100 roll on the two levels; a failed one
is marked and not tried again.

Round end (`0x14144`) begins with `0x1298C(1, 1)`: one turn off every timed
effect. The remake had left this out of fights; `remake/fight.ts`
`roundPasses` now runs it (code: the expiry itself is harnessed, section
13.1; the wiring is ours). The game clock shown outside is still not advanced
by fight rounds (since done, section 30).

Not ported: the cloud of ground `0x1C` (effect `0x5B`, a level 5 spell).

## 30. Fights and the clock; charm to remove curse; scribing

**Clock (code).** `0x14144` begins with `0x1298C(1, 1)`, one minute, and
`0x1298C` writes the area words `0x4BC6` that the game shows outside; no other
writer of them runs in a fight. So every round of a fight is a minute on the
party's clock (ageing included). The remake now does this
(`remake/engine.ts` `fightClock`).

**In the remake.** A cloud and a bolt are now cast through the fight's menu in
tests (save and load with the cloud lying, running out, dispel). The cloud is
drawn by the battle's ground tiles (tile of kind `0x1E` in the game's tile
table) and was looked at in the browser. Two faults of our own target lists
came out: stinking cloud, lightning and cause disease were offered against the
own side, and dispel magic only on friends.

**Spells** (`casting.ts`; `vectors/spells-more.json.gz`, 750 casts, confirmed
under Unicorn; control: a charm or hammer left in place differs):

- 10 charm person: nothing on creatures with `+0x11B` over 1 or size over 1;
  the effect keeps the old side (`0x1FB92`), and ending it gives it back.
- 26 slow poison: only on the poisoned and not dead; stands them up where
  they are and adds effect `0x0F`. Standing up one that is off the field is
  not ported.
- 27 snake charm: creatures of kind `0x0E`, up to the caster's hit points.
- 28 spiritual hammer: a made item (type `0x14`) readied at once; the end of
  effect `0x17` takes it back (`0x1FE12`).
- 43 remove curse: the curse spell first, else the first cursed item is
  unreadied.

**Scribing** (`camp.ts`; `vectors/scribe.json.gz`, confirmed; control: without
scrolls the times and packs differ):

- the command (`0x10CD0`) marks bit 7 on the spell byte of a scroll
  (`+0x3F..+0x41`); refused when the book has it (`+0x78 + spell`), it is
  already marked, or the caster has no places of that level;
- time to rest counts marked scrolls like pending spells;
- in a rest (`0x12F70`) a marked spell is copied before any is memorised, and
  comes off the scroll; a scroll thrown away ends the walk over the pack.

Which spells the camp screen offers was our own choice when this section was
written; it is now the game's list (31.2).

## 31. The target picker, the scroll list, modify and change class (2026-12-26)

All **confirmed** against the game's own routines under Unicorn on made-up
fighters, characters and tables, unless marked.

### 31.1 The target picker `0x192B2` (`aim.ts`, `oracle/aim.py`)

500 aimings of the player's cursor `0x1A3E8` and 900 whole picks (player and
computer). Byte 6 of a spell row, low four bits, says how it picks:

| Low bits | Picks |
|----------|-------|
| 0 | the caster |
| 1-4, 6, 7 | up to (byte & 3) + 1 fighters, one aim each; a repeat is refused (player) or uses up a choice (computer) |
| 5 | fighters while a budget lasts: spell `0x4F` has the caster's level of it and counts by record `+0xDE` (0, 1, 2, 2, 4), others roll 2d4 and count by `+0xE5` (1, 1, 2, 4, 8). The one that goes over is still taken, and the spell is cast even on nobody |
| 8-14 | a square; everybody a line reaches within (byte & 7) of it |
| 15 | one fighter |

- The cursor (`0x1A3E8`) allows a square when a line reaches it, the line's
  length / 2 is within the spell's reach, and the ground is not solid; a fighter
  there (standing, or lying on ground `0x1F`) must be seen. An empty square only
  for the area kind; no fighter at all for spell `0x53`.
- The computer (`0x1911C`): with row byte `0xE` set it takes a new target as an
  attacker would (`0x1ADF2`), and passes by a helpless one if byte `0xA` is one
  of the holding effects 51, 52, 53, 31; otherwise the caster, or for spell 3
  the one `0x18F6C` finds to heal.
- Calling off after some are chosen casts on those (code).
- Area spells go off at the aimed square (`-0x1A1A`), not at the first fighter:
  `castInFight` takes it (the fireball, the cloud, dispel magic's clouds).
- Null controls: another reach, the empty-square flag, the fighter flag, or
  another picking kind each change many results.
- Ours in the remake: the cursor's keys, the order `Next` / `Prev` step
  through, where it starts (an opponent when byte `0xE` is set, else the
  caster). A slow spell is aimed again when it goes off (casting time: code).

### 31.2 The scroll list `0x3C8A8`, modes 3 and 6 (`itemuse.ts` `scrollList`)

500 lists (`oracle/scrolls.py`). Every item of class 11-13 in pack order, each
of its three spell bytes `+0x3F..+0x41` that is not zero (mode 6: above `0x80`,
the marked ones), a spell once for every time it is written, a heading where
the level changes. A scroll the member cannot read (16's read-magic rule) is
passed over; one they can is unveiled.

### 31.3 Change class `0x45B8E` (`training.ts`, `oracle/changeclass.py`)

1,200 cases, list and record. The party menu offers it in a training hall to a
human (`+0x74` 7) with no class put by (code, 23.2). The classes listed are
the race's (`A4-0x6ABA`, 14 bytes a race) other than the present one, where
the present class's chief attributes (minimum 9 or more in `A4-0x690A`) are 15
or better, the new one's 17 or better, and the alignment is one it allows.
Then: experience 0, the old level to `+0x112+old`, `+0xE6` = `+0xE5`, `+0xE5`
= 1, the new class at 1, spell slots and memorised spells cleared (a cleric
gets one first level slot, a mage four known spells), values worked out again,
thief skills too, and items the classes may not use are put away unless byte
`+0x37` is set. No fee.

### 31.4 Modify `0x2368C` (`training.ts`, `oracle/modify.py`)

1,500 scripted sessions; the name field was answered with Return and is not
ported. Allowed only while experience is exactly the class's start (3000 for
classes 0-7; 1000 for 9 and 15; 1500 for 8, 10-14, 16). Fields: six abilities,
then hit points. Abilities stay between the race's bounds (`A4-0x6B3A`,
strength by sex) and above the class minimum; strength past the race's most
turns into exceptional strength for classes 2-4; hit points stay between the
least (`0x2336A`) and most (`0x23424`). `Keep` recounts a cleric's slots, sets
`+0xF8`, stores the hit points without the constitution bonus at `+0x12D` and
copies the abilities to their other byte; `Exit` puts the old values back.
With no class at all the game divides by zero.

## 32. Spell levels, the remaining spells outside fights, and a census (2026-12-26)

### 32.1 How high a party's spells go (confirmed: the game's training routine in the port's harnessed form)

A character of each single class, abilities at 18, trained until the game
refuses: the top levels keep every caster at spell level 3 or below (cleric 6:
three levels of slots; magic-user 6: three; paladin and ranger: none). No
training gives a level 4 or 5 spell. A character brought in from elsewhere with
more slots was not considered.

Level 4 and 5 spells can still reach a fight through items. No monster record
memorises a spell the port lacks (11 spells, all ported). Three items among the
treasure blocks carry spells outside the party's levels: 87, 98 and 99. 87 (3d10
of damage, kind 10) and 99 (2d4+2 healed) equal the game's casting
(`oracle/spells.py items`, 180 cases, with 31); 98 (`0x3FD1C`) builds its
targets with a line routine (`0x3D424`) and is not ported.

### 32.2 Outside fights (confirmed)

Spells 1, 13, 26, 28, 41, 42, 43, 46 and 48 cast from camp through the same
routines as in a fight: 540 camp castings equal the game's (`oracle/camp.py
routines`, effect handlers and recalculation running). The items' list pointer
(`+0x152`) and the bytes of the hammer item are not compared. Outside fights
haste's moment does not age anyone.

### 32.3 Effects

Handlers added (confirmed, `oracle/effects.py`): 7 (two better to hit, to no
more than 60), 136 (clears combat byte 8); 60 and 145 do nothing. Carried by a
monster or a spell of the user's files and still without a handler in the port:
80, 83 (one monster each), 11, 13, 23, 35, 69 (spells).

### 32.4 Script commands (static walk of every block from the five entries)

13,610 commands are reached; none is undecodable. Every engine call reached
(`0x809`, `0x2E10`, `0x80C`, `0xC01E`, `0x80F`) is handled. Stand-ins reached by
the scripts before this round: the damage command (3 sites), `program` with 8
(one site, the ending) and with 18 (one site). The damage command now runs the
saving throw `0x1E81C`, the attack roll `0x1E6D4` and the harm routine `0x1D76E`
(which leaves a member of status 6 alone); effects are not heard there (code).
**Correction:** `program` (`0x2E568`) acts on 0, 3, 8 and 9 only; 18 does
nothing, and the remake no longer stops at it.

## 33. The script's damage, the ending, six more effects, identifying (2026-12-26)

### 33.1 The damage command as a whole (confirmed)

Command `0x2E` with dice `0x1E8C0`, saving throw `0x1E81C`, attack roll
`0x1E6D4` and harm `0x1D76E` all running equals the port over 600 synthetic
casts (`oracle/scripthurt.py`; parties without effects, the die and the screen
stubbed). Effects are not heard there in the remake.

### 33.2 The ending (`0x2217E`; confirmed in structure, code for the drawing)

Six pages. Each loads one `BigPic.tlb` block (126 to 131) and puts it onto the
screen at a cell: (1,1), (1,1), (1,1), (1,9), (26,1), (21,9) as (column, row),
each over what is there; then wipes rows 20..23, prints four lines there in
colour 10 and waits for a key, or about 20 seconds (`0x2ECD6`). All pages use
the palette at A4-`0x72B4` (mode 6 of `0x1013C`, pictures `0x7E`..`0x82`; 9.4
had it untraced). No question is asked. The remake reads the pages out of the
user's executable (`amiga/ending.ts`, constant call arguments only) at export;
its frame around them is ours and it does not advance by itself. Not compared
with a running game.

### 33.3 Effects (confirmed, `oracle/effects.py`)

| id | at its moment |
|----|---------------|
| 11 | charm: the first time, side bit from data bit 6, data + side*64 + 0x20, target dropped; morale word 100 |
| 13 | data counts down; at 0 the holder dies |
| 23 | the hammer is made if missing |
| 35 | d100: 1-10 flees (effect `0x8E`), 11-60 loses the turn, 61-80 turns on the nearest (effect `0x89`), else nothing; then a save at -2 removes it |
| 69 | only when the one acting is of type `0x13`: unseen without effect `0x18`, roll - 4 |
| 80 | damage kind `0x10`; 1d4 to the target |
| 83 | the target saves or is turned to stone (status 7); a readied item with name word `0x76` under effect `0x7F` turns it back |

### 33.4 Identifying (`0x30F0A`) and renaming

After a yes, 200 gold from the character, else from the pile, taken even when
there is nothing to learn; item byte `+0x36` is cleared (confirmed,
`oracle/identify.py`, 300 askings). The modify page's eighth field is the name,
edited in place (code); the remake asks for a typed name of up to 15 letters
instead.

## 34. Effects inside attacks, and what monsters do with them (2026-12-26)

### 34.1 Order of the moments in one attack (`0x1888C`; **confirmed**)

Before the blows: helpless test; moment 11 on the one struck (13 and 16 may
follow inside helpers). Each blow: `0x1EA2C` takes the attacker's invisibility
off; the d20 is stored at `A4-0x23D0` (a 1 too); moment 10 on the attacker,
16 on the one struck. A blow that lands: damage is rolled (the dice count goes
to `-0xB4B`, the kind `-0x1A41` is cleared), moments 4 (attacker) and 5 (struck),
then harm; one who goes down first loses the listed effects (`0x1EA6A`, their
undoing included), then moment 13, then leaves unless that stood them up.
Moment 2 (hand 1) or 3 (hand 2) follows on the attacker while the struck one is
up. `-0x1A3E` counts the main hand's hits; `-0x1A42` is cleared at the start.
A save (`0x1E81C`) keeps its result at `-0xB4E` and raises moment 12.

`oracle/attacks.py`: 1,200 whole attacks between made-up fighters who carry
effects, with every handler running as the game's code, equal the port
(`combat.ts` + `effects.ts`; records, combat blocks, effect lists, places,
dice, side counts, fled count). Controls: with effects unheard, and with
invisibility kept, hundreds / dozens of attacks differ.

### 34.2 The handlers added (**confirmed**: `oracle/effects2.py`, 1,300 calls)

| id | what |
|----|------|
| 18, 26 | roll +1 against a target with bit 2 / 4 of `+0x14F` |
| 34, 43, 44 | disease: 43 lowers `+0x11` (or puts 31 on) and lasts; 44 takes a hit point at a time |
| 50, 54 | by damage kind: save +2, or damage doubled (50 not after a made save; 54 not under `-0xB32`) |
| 56 | invisibility again |
| 57, 96, 149, 155 | holds: the target gets 58 and the holder 139 / 144 / 150 / 156, whose data byte is the target's number |
| 58 | held: no action; no movement |
| 139, 144, 150, 156 | on the holder's turn: set attacks, one whole attack (`0x18C90`), turn over; either down: released |
| 79, 121 | extra damage of its own kind; acid once within 3 squares |
| 81, 94, 116, 152 | damage halved (always; weapon type flags; weapon `+0x33`; an item with word `0x89` in slot 2) |
| 89 | one blow a round misses |
| 97 | save bonus by the score at `+0x19` against classes 2 and 4 |
| 99 | dying: up again with the hit points left (effect 95 for d4+1 turns, which kills when it ends) |
| 103, 134, 148, 157 | damage added under conditions |
| 125 | immune to four effects; a save of class 0 made |
| 154 | a gaze that charms |
| 158 | one badly hurt and alone gives up (monsters count in area word `0x4D03`) |
| 159 | a hit's disease (saves or gets 34) |

4, 6, 47, 48, 72, 75, 76, 85, 87, 104, 122, 123, 130, 143 are empty routines.
Every effect the user's monsters carry now has a handler. Several others that
only items or spells could give still have none (they do nothing).

Corrections to the port found by these vectors: the script-damage and fight
rules now agree on the stored die; a main-hand hit that poisons to death ends
the blows; berserk and charm are undone when their holder goes down.

Script damage (section 33.1): a member's effects are now heard at moments 12
and 16 (`scripthurt.py`, 600 cases, some with effects; the earlier "not heard"
is superseded). Not compared: the word `-0x2815` there (taken as 0).

Not compared: the drawing and the facing the hold turns to (stubbed); who sets
`-0xB32` (two routines at `0x33C98` / `0x3401E`, not ported, so it stays clear).
The remake's messages for these are its own.

## 35. Sound, and whether a quiet fight ends (2026-12-26)

### 35.1 A fight in which nobody strikes (**confirmed**: round end `0x14144`, `oracle/after.py`)

The game does end it. The round end finishes the fight when the party is
gone, when no enemy is left and there is no way back, when someone got away,
or when the round count reaches a limit: 15 at the start, moved to the round
of the strike plus 15 by every strike (`0x18C90`). The one exception is the
game's own question, asked at each round end while the party stands, no enemy
is left and there is a way back: "go on?". Answering yes overrides the limit
for as long as it is answered. The port has the whole rule (`fight.ts`
`endOfRound`, `remake/fight.ts`).

> **Correction:** the "33 of 207 fights did not finish" of the previous round
> came from the scratch driver, which answered yes to that question every
> time. With no, all 207 (69 kinds x 3 seeds) finish, the longest in 15
> rounds.

### 35.2 The sound call and its players (**confirmed**: `oracle/sound.py`)

`0x3B82E(n)`, ported in `sound.ts`:

| n | What |
|---|------|
| 0 / 1 | sound switched off / on (the flag flips) |
| 2..12 | sample `n - 2` of `DiskA/Sounds.glb` |
| 13, 16, 17 | start song 0, 1, 2 of `GateWay.slb` (35.5) |
| 14 | the tune |
| 18 | wait for the song (the remake does not block) |
| 255 | stop everything |

`Sounds.glb` is a `GLIB` library of type `DIG8` with 11 entries: rate (word),
length (long), signed 8-bit data. The sample player `0x50126` waits for the
sample before, copies at most `0x7FF8` bytes to a chip buffer (the lesser of
the two as signed words) and writes it through `audio.device` to two voices,
once, at volume 45 and period `(3579545 + rate/2) / rate`.

The tune (from `0x3B8C4`) is code: calls of `0x4FDA0(voice, period, volume)`
and pauses `0x46EA0(n)` of `7n/72` s. A voice plays one of three waves in the
data hunk (A4-`0x4672`, 18 bytes; -`0x4660`, 54; -`0x462A`, 108): periods
under `0x177` the first as given, under `0x2EE` the second at
`(period+1)/3`, else the third at `(period+3)/6`; volume `vol/8 + 3`; a period
or volume of 0 stops the voice. `readTune` reads the steps out of the user's
executable.

Checked: 60 made-up libraries with 30 calls each, 600 voice settings, in
full; the user's samples and tune by hash. Null control: asking for the sample
beside differs.

### 35.3 Where the game asks

| Where | Calls | Grade |
|-------|-------|-------|
| an attack `0x1888C` | 7 for a helpless target and before each hit, 9 if nothing hit | confirmed |
| a thing let fly `0x19B5C` | 12, then by item type: 12 (9, 21, 28, 31, 73, 100), 6 (47, 85, 86, 98, 101), else 9 | confirmed |
| a step on the field `0x17C2A` (`0x17DD2`) | 10 | confirmed |
| one leaving the field `0x4278E` | 5 | confirmed |
| a casting `0x3CFAA` | 11 (spell `0x2F`), 8 (`0x33`), else 2 | confirmed for the spells in the vectors |
| hold's flashes `0x3D75C` | 2 to each target after the first | confirmed |
| the burst over a fighter `0x2A3BC` (fights only) | 3 for damage (`0x1F488`); 4 for an effect put on (`0x1F79A`), confusion, disease, paralysis, and some cures and liftings | confirmed where the vectors reach |
| fight set-up `0x15ED6` | 255, 14, 18 | code |
| a step in the dungeon `0x3885A` | 10, then a pause of 50 ms | confirmed (`oracle/dungeon_sound.py`) |
| a turn `0x38AE8` | 10 (turning about is silent) | code |
| dungeon loop `0x2EC3C` | 10 when the party has ended elsewhere than before the command: a step is heard twice, 50 ms apart; a step the script takes back once | confirmed: the loop run round 300 made-up commands |
| script engine call `0xB200` | by word `0x3DE`: 8 -> 10, 10 -> 11, else 10 | confirmed (`0x2E3E0`, 11 values) |
| program start `0x2ED3E` | 13 | code |
| a script picture while script word `0x4CFF` is set `0x39616` | 16 once (flag A4-`0x5C4E`), then 18 | code |
| the treasure menu `0x3A644` | 16 on entry, 255 on leaving | code |
| the party's end `0x3AC68` | 17, a key, 255 | code |
| Ctrl+S in the key waits (`0x3BAEE`) | switches sound off or on | code (the switch itself confirmed) |

The `sounds` of each vector row in `ai`, `player`, `spells`, `effects`,
`effects2` and `attacks` record what the game asked, and the ports must ask
the same. Not wired: `0x22D86` (a 255 in a screen not identified). The
pause `0x395AE(n)` is `n` milliseconds (code).

### 35.4 In the remake

`npm run gsf:extract` puts samples, waves and tune steps into the gitignored
`engine/game.json`; an older export is silent. `remake/sound.ts` plays the
requests one after another on `ShellAudio.stream` (voices 0 and 3 left, 1 and
2 right). Ours: at most 6 s waits in the queue, the game's pauses inside a
computer's turn are not reproduced, periods are played at the clock the game
works them out with (3,579,545 Hz). In a browser the calls for walking,
turning and a fight reach the service with non-zero output and no errors;
nobody has listened.

The songs run beside the queue, stepped every 10 ms of the stream. Ours: a
new game's first choice is where the title song starts (when the page may
sound) and leaving it stops it; call 18 does not hold anything up; the
treasure and picture songs are tied to the remake's own screens.

### 35.5 Songs (**confirmed**: `oracle/song.py`)

`GateWay.slb`: `SLBR`, size (long), count (byte) and a byte, count + 1 word
offsets, the songs. A song: tempo (word), volume (byte), count (byte), one
word offset for each count, relative to the song's byte 14. **The count is
one more than the voices**: voice `i` (of count - 1, at most 5; only four
sound) reads offset `i + 1`. One unit of time holds `105 * tempo / 24000`
units of length. A track is pairs of bytes:

| First byte | Meaning |
|------------|---------|
| `00`-`7F` | note; 60 is the period table's own octave (12 words at A4-`0x468C`), at most two octaves up or down |
| `80` | rest |
| `81` | stop the voice (the second byte goes to A4-`0x2A50`, which nothing in this player reads) |
| `84` | volume |
| `FF` | the voice ends |
| other over `80` | passed over |

The second byte of a note or rest is its length: `0x6900 >> (b & 7)`, times
3/2 with bit 3, and `n/(n+1)` of it with `n = (b & 0x30) >> 3`; bit 6 ties
the note to the next. A note followed by the same note is cut one unit short
and stopped, so the two are heard apart. The tick is `0x47E3C(now)`, `now` in
1/200 s, called by `Music.task` every 10,000 us (code) and by the game's
waits. When all voices have ended the song set before the call starts again;
for calls 13, 16 and 17 there is none, so they play once (about 54, 4 and 2
seconds).

Checked: 120 made-up libraries with calls in mid-song in full (long ones cut
at 1,500 ticks), the user's three to their ends by hash. Null control: another
tempo differs.


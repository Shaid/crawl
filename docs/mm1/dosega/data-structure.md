# MM1 (DOS) — MAZEDATA.DTA

**Game:** Might & Magic: The Secret of the Inner Sanctum (New World
Computing, 1986) — MS-DOS release (GOG build, `data/mm1/dosega/`).

**Sources:** Vairn/MM2 `EXTRACTED/docs/22-mm1-mazedata-format.md` for the maze container; the rest is read from the
game's own code and checked by running it (`game-rules.md`). Earlier versions of this page quoted ScummVM's engine for
the character record and the overlays; those sections were rewritten on 2026-12-28 from our own ports.

All file offsets in this doc are **file-relative**.

---

## Container — `MAZEDATA.DTA` (28,160 B)

The whole geometry file is a flat array of **55 screens × 512 B** — the same
layout as MM2 `map.dat` (60 × 512), so the per-cell decode is shared with the
MM2 codec (`tools/mm2/map.ts` → `tools/mm1/map.ts`).

| Offset | Size | Page |
|--------|------|------|
| `0x000` | 256 | **Visual** — four 2-bit wall fields per cell (N/E/S/W): `0` open, `1` wall, `2` door, `3` wall+torch |
| `0x100` | 256 | **Collision** — per direction `(dark<<1)\|wall`; bit `0x80` = event flag |

> **Correction:** earlier text (and Vairn's `21/22-map-dat-format` prose)
> said `2`=wall+torch, `3`=door. That is **wrong** — the ASM-traced walker
> implementations (Vairn's own `view3d_indoor.py` legend: "code=2 door,
> code=3 torch") and the collision page both confirm `2`=door (passable
> doorway faces: 30 walkable vs 12 blocked in Sorpigal) and `3`=torch
> (wall-mounted, blocked faces: 68 blocked vs 4 walkable). On overland,
> cells whose four fields are all `3` (byte `0xFF`) are border/edge cells
> (Vairn doc 23).

> **Correction (2026-11-13, audit):** the N/E/S/W bit labels above are a
> permutation of the real layout. Neighbour-wall symmetry (a cell's E face
> must equal its east neighbour's W face): the labels below pair correctly on
> 99.9% of faces (6,996/7,005 E<->W, 7,150/7,160 N<->S) vs ~37% for the old
> order; the facing masks the game writes (N 0xC0, E 0x30, S 0x0C, W 0x03, "Party and roster memory" below) agree. **Real layout: visual page `W = byte&3`,
> `S = (byte>>2)&3`, `E = (byte>>4)&3`, `N = (byte>>6)&3`; y+1 = north,
> `idx = y*16+x`. Collision page: wall bits `0x55 & dirmask` (W 0x01, S 0x04,
> E 0x10, N 0x40); `0x20` = cell-level DARK flag; `0x80` =
> special/event cell; `0x02` = anti-magic square and `0x08` = no-rest square (identified 2026-11-26, game-rules.md section 6.4)** (not "per-direction
> dark"). Engine/movement code was never affected (it repacks the raw
> bytes); `tools/mm1|mm2/map.ts` field names and `dark` are fixed and
> pinned by a real-data symmetry test with a null control. The old reading
> of the 0x20/dark predicate scored TP 160 / FP 1,757 / FN 100. Text below
> that still says N/E/S/W order is the superseded wording.

Cell packing, **visual page** (superseded labels, see Correction above): `N = byte&3`, `E = (byte>>2)&3`,
`S = (byte>>4)&3`, `W = (byte>>6)&3` (four 2-bit fields).

Cell packing, **collision page**: `N/E/S` are 2-bit `(dark<<1)|wall`
(`N = byte&3`, `E = (byte>>2)&3`, `S = (byte>>4)&3`), but `W` is a single
wall-only bit (`W = (byte>>6)&1`, i.e. `byte & 0x40`) — its dark slot is
reused as the event flag (`byte & 0x80`). `W` is **not** a 2-bit field on
this page, unlike the visual page (`tools/mm2/map.ts` `decodeMapCell`,
shared by MM1).

Grid is 16×16, row 0 on disk = **south** (automap renders north-up).

### Overland caveat (screens 14–33, `area*`)

Overland sectors still use the same MapWalls page-0 encoding in the original
game (not MM2's terrain ids). Cells whose four 2-bit fields are all `3`
(`0xFF` byte) are **border/edge cells**, not doors — Vairn's MM1→MM2 outdoor
converter treats them as template edge tiles (see Vairn's
`23-mm1-to-mm2-outdoor.md`). The JSON output stores raw codes; consumers
interpreting overland should not read code 3 as "door" there.

## Screen names — `MM.EXE` slug table

`MM.EXE` embeds a null-terminated slug table at **file offset `0x10C07`**
(55 entries, MAZEDATA order):

`sorpigal portsmit algary dusk erliquin cave1…cave9 areaa1…areae4 doom
blackrn blackrs qvl1 qvl2 rwl1 rwl2 enf1 enf2 whitew dragad udrag1…udrag3
demon alamar pp1…pp4 astral`

Each slug names a companion **`*.OVR`** map-script overlay in the same
directory (55 files), which is how the order and the screen count are
independently cross-verified. `tools/mm1/map.ts` exposes the table as
`MM1_MAP_SLUGS` and can re-parse it from the executable with
`parseMapSlugsFromExe` (searches for the first `"sorpigal\0"`, reads
consecutive lowercase alphanumeric strings until 55 are found).

## Verification (all against real retail bytes)

| Check | Result |
|-------|--------|
| File size | 28,160 B = 55 × 512 exactly |
| TS round-trip (decode → encode vs disk) | byte-exact, 0 deviations |
| TS decode vs Vairn's independent Python decoder (`mm1_maps.py`) | byte-exact, 55/55 screens |
| MM.EXE slug table @ `0x10C07` vs documented table | byte-exact, 55 slugs |
| `*.OVR` filenames vs slug table | set-equal, 55/55 |
| Minimap atlas (11×5, 2 px/cell, north-up) | **rendered** — the 53,230/53,230 / 3,090/3,090 figures compare the atlas against our own renderer (no external reference image); the dark predicate it used was the wrong one (2026-11-13 audit), now bit `0x20` |

## Outputs (`public/assets/mm1/dosega/`)

| Path | Contents |
|------|----------|
| `data/maps.json` | `{game, file, size, screenSize, pageSize, grid, screens:[{index, slug, title, env, entry, stats, cells}]}` — every screen fully decoded; `env` = `town`/`cavern`/`outside`; `entry` = first fully-open collision cell (walk-in point) |
| `screens/mm1-maps.png` | 55 north-up minimaps, 11×5 atlas, 352×160; colours: floor `#181820`, wall `#a8a8b0`, torch `#f8c850`, door `#e07048` (overland border cells render as doors by code), dark cells dimmed, event cells get a red dot |
| `screens/mm1-maps.json` | atlas sidecar, frame names = slugs |

## `.DTA` graphics container — `WALLPIX.DTA` / `MONPIX.DTA` (**solved**)

Both files use one shared container and coding. Decoders: `scripts/mm1lib/dta.py` + `scripts/mm1lib/wallpix.py`,
written from our verified ports of the game's own routines (`tools/mm1/screen.ts`: `readPixMem`, `getshape`
CODE+0x128C, `nextwall` 0x1504, `monstpix`); extractor `scripts/extract_mm1_gfx.py` (`npm run mm1:gfx`). Sizes,
colours and wall-set tables are read from the user's MM.EXE at run time.

### DTA container (both files)

| Offset | Size | Field |
|--------|------|-------|
| `0x000` | 2 | `u16LE` index byte-size (multiple of 4) |
| `0x002` | index_size | `u32LE` offset table: **one start offset per entry**, `index_size / 4` entries — no sentinel |
| after | — | entry payloads, back to back |

`WALLPIX.DTA` has **18 entries**, `MONPIX.DTA` **76**. The last entry ends at end of file (there is no sentinel
offset). Each entry begins with its own `u16LE` length of the rest (94/94 match).

### Picture coding

- A byte `0x7B`, a count `n` and a value stand for `n + 1` copies; any other byte is itself. A run does not carry over
  into the next picture.
- A picture is filled column by column. One byte is four 2-bit pixels, high bits first.
- Pixel values 0..3 become EGA colours `0, c1, c2, 15`.

### WALLPIX — 18 wall sets, 12 pieces each (**confirmed**)

Pieces 0-3 left wall (32x128, 40x96, 24x64, 16x32), 4-7 right wall (same sizes), 8-11 front wall (176x96, 96x64,
48x32, 16x16); widths DS:0x0CD2 (bytes a line), heights DS:0x0CEA. `c1` / `c2` come from the word of set `n` at
DS:0x0CAE: its low and high byte, each nibble with its four bits in reverse order (the EGA planes take them so).
The three areas' wall-set numbers are at the pointers DS:0x043B, their first set at DS:0x0441.

> **Correction:** the earlier colour table (a byte a set, taken from a third-party engine) gave other colours than the
> game for sets 9, 10, 12, 14 and 15 (36,270 pixels).

Sets 6-13 are the outdoor sets (our reading of the pictures: forest, mountains, pine forest, lava, swamp, shore, ice,
snow mountains).

### MONPIX — 76 monster portraits (**confirmed**)

One 104 x 96 picture each; `c1` / `c2` are the low nibbles of the two bytes at DS:0x90E1 + 2n. Monster names come
from MM.EXE's monster table (`imgNum`, the record's last byte). All aquatic monsters map to picture 75.

> **Correction:** the earlier palette table (from a third-party engine) gave other colours than the game for 30 of
> the 76 pictures (19,392 pixels).

### Verification

Against the game's routines run through the ports (themselves vector-checked): 18 wall sets, 806,400 pixels, 0
mismatches; 76 portraits, 758,784 pixels, 0 mismatches (null control, the next picture: 286,349 mismatches). Every
entry is consumed exactly.

Outputs (`public/assets/mm1/dosega/`): `textures/wallpix.png` (216-slice atlas + sidecar), `data/wallpix.json`,
`sprites/monpix.png` (76-portrait atlas + sidecar), `data/monpix.json`.

## Misc data files — `ROSTER.DTA`, `SCREEN0-9`, `MM.RSM`, `GACARD.DTA` (**solved / documented**)

Extractor `scripts/extract_mm1_misc.py` (`npm run mm1:misc`).

### `ROSTER.DTA` — 18 starting characters (2304 B, **confirmed**)

18 × **127-byte** records + 18 town bytes = 2304 B exactly. The record as the game's code uses it. Where the evidence
says "sheet", `notparty` CODE+0x6A6C prints the field on the character sheet; "creation" is CODE+0x57B7..0x5A24.

| Offset | Size | Field | Evidence |
|--------|------|-------|----------|
| +0x00 | 16 | name (15 characters, upper case) | creation |
| +0x10 | 5 | sex, alignment at creation, alignment now, race, class | creation (the alignment is written to both) |
| +0x15 | 14 | seven attributes, two bytes each: lasting value, value now. Order: intellect, might, personality, endurance, speed, accuracy, luck | creation; sheet (the second byte); rest copies the first onto the second (`tools/mm1/world.ts`) |
| +0x23 | 2 | level: lasting, now | creation; training; rest |
| +0x25 | 2 | age in years; day counter | sheet; rest |
| +0x27 | 4 | experience, `u32LE` | training compares it with the threshold; `after.ts` adds to it |
| +0x2B | 4 | spell points now, maximum (`u16LE` each) | sheet; creation `setspell` 0x5A00 |
| +0x2F | 2 | spell level: lasting, now | sheet; rest |
| +0x31 | 2 | gems, `u16LE` | sheet; gather / share |
| +0x33 | 6 | hit points: now, maximum now, lasting maximum (`u16LE` each) | creation `hpOf` 0x5982; sheet prints the first and the third |
| +0x39 | 3 | gold, 24 bits | gather / share, training cost |
| +0x3C | 2 | armour class: from equipment, now | creation; sheet (the second) |
| +0x3E | 1 | food (at most 40) | sheet; gather |
| +0x3F | 1 | condition | `game-rules.md` sections 3, 4 and 7 |
| +0x40 | 24 | items worn (6), items carried (6), charges of the worn (6), charges of the carried (6) | equip / trade commands |
| +0x58 | 16 | eight resistances, lasting and now: magic, fire, cold, electricity, acid, fear, poison, psychic | `resetres` 0x73C2; creation's race bonuses; `rules.ts` resistance check |
| +0x68 | 4 | two pairs set from the weapon worn: +0x68 melee, +0x6A missile | equip and remove, `tools/mm1/remake/sheet-items.ts` |
| +0x6C | 1 | thief skill | `game-rules.md` 6.5 |
| +0x6D | 2 | quest number, worthiness | the screens' handlers |
| +0x6F | 1 | alignment counter | creation reads its start value from DS:0x222E by alignment |
| +0x70 | 14 | story bits | the screens' handlers |
| +0x7E | 1 | the record's own number, see below | inn, `retfmaze` |

> **Correction (2026-12-04):** `+0x7E` is the record's own roster index (0..17; the shipped file holds 0..17 in order,
> and creation leaves it untouched), not a portrait. MM2's DOS import of MM1 characters reads it to choose the MM2
> roster slot (`6 + byte`). `+0x7D` (the last `_flags` byte) is the endgame byte: bits 0-4 are set by the five
> projector cells on screen 54, bit 6 by the DEMON screen's handler, and the endgame sets the whole byte to 0xFF for
> worthy members (bit 7 = finished). See `docs/mm1/mm1-vs-mm2.md` sections 1-2.

Then 18 town bytes (0 = free slot, 1 = Sorpigal; the shipped party starts there). There is no portrait in the record.
→ `data/roster.json` (the stored byte +0x7E is `recordNumber` there; the old `portrait` and `defaultPortraits` fields are gone).

### `SCREEN0-9` — title/menu screens (**confirmed**)

Each = `u16LE` size word + a stream in the picture coding above at **320×200**, 0
remainder on all 10. EGA colours of the four values: `[0,2,4,15]` (screen 2 uses
`[0,3,5,15]`). → `screens/title-*.png`.

### `MM.RSM` — overlay-loader symbol table (6656 B, **confirmed**, 579 symbols)

> **Correction (2026-11-26):** the 412-symbol count and the "address
> encoding open" status below are superseded. Record = `[type][0x28][off16 LE][name\0]`:
> the 4-byte field **precedes its own name** (the old pairing was shifted by
> one). 579 symbols; type 2 = code (CS offset = `MM.EXE` image offset, image =
> file[0x200:]), type 3 = data (DS offset; DS = CS+0x107B paragraphs, i.e. DS:0 =
> image 0x107B0). Verified by code at the addresses (`loadabort_` at CS:0x10D
> prints "Error %d loading overlay"; `itemlow`/`mondata` land on the known
> table offsets). Used by `tools/mm1/rules_oracle/lst.py`. Closes
> `mm1-rsm-encoding`. See `game-rules.md` §0.


`parse_rsm_symbols()` (`scripts/extract_mm1_misc.py`)
scans null-terminated names, each followed by a 4-byte address field
(`seg-byte, 0x28, u16LE offset`) — **412 symbols**, offsets 0x22–0x1281,
all identifier-shaped (letters/digits/underscore): `$ovbgn`, `main_`,
`ovloader_`, `loadabort_`, `readmaze_`, `readrost_`, `writrost_`,
`chkopen_`, `readwall_`, `readmon_`, `readpix_`, `readscr_`, `mykbhit`,
`clearkey`, `crit_err`, `cga_movsw`, `ega_movsw`, `to_ega`, `loadmaze`,
… `machtype`, `gostartaddr`, `errad`, `esflag`, `swim1`, etc. — the game's
own internal I/O + video-driver routines, so the file is the `.OVR`
overlay system's symbol/relocation table (MM1 loads its per-map scripts
as overlays).

An earlier pass under-counted this at 22: after matching a symbol, the
scanner resumed right after the name's null terminator instead of
skipping the 4-byte address field, so it re-scanned those (mostly binary)
bytes looking for the next null — usually desyncing from the true
name/address boundary and missing most of the table. Fixed by advancing
past the address field on every successful match.

→ `data/mm-rsm-symbols.json` (will inform the `*.OVR` script work).

### `GACARD.DTA` — copy-protection card state (**hypothesis**)

1 byte (`0x03`). MM1's copy protection is the "Game Access Card" grid;
this file likely stores the card variant the install uses. No decode attempted.

## Items / Monsters / Spells tables (**solved / documented**)

`scripts/extract_mm1_tables.py` (`npm run mm1:tables`). MM1 has **no**
items.dat/monsters.dat — the tables are embedded in **MM.EXE**. Both were
located by searching the exe for known item/monster names; the game's code
reads them at these places (`game-rules.md` sections 3 and 6).

### Items — MM.EXE file offset `0x19B2A`, 255 × 24 B (**confirmed**)

| Offset | Size | Field |
|--------|------|-------|
| +0x00 | 14 | name (uppercase, space-padded; e.g. `CLUB`, `BROAD SWORD +1`, `(USELESS ITEM)`) |
| +0x0E | 1 | disablements (class/alignment bitmask) |
| +0x0F | 1 | constBonus_id (stat id, or EquipMode specials 1/0xFF) |
| +0x10 | 1 | constBonus_value |
| +0x11 | 1 | tempBonus_id (0xFF = spell item) |
| +0x12 | 1 | tempBonus_value / spellId |
| +0x13 | 1 | maxCharges |
| +0x14 | 2 | cost `u16` **big-endian** (the one non-LE field — reading it LE gives cost×256) |
| +0x16 | 1 | damage |
| +0x17 | 1 | AC_Dmg (AC bonus for armor, extra damage for weapons) |

Category ranges: 1–60 weapon, 61–85 missile, 86–120 two-handed, 121–155
armor, 156–170 shield, 171–255 special/quest. → `data/items.json`.

### Monsters — MM.EXE file offset `0x1B312`, 195 × 32 B (**confirmed**)

| Offset | Size | Field |
|--------|------|-------|
| +0x00 | 15 | name — **15 bytes**, not 14: for 15-char names the 15th byte is the real last letter (e.g. `12 HEADED HYDRA`), otherwise a space pad. Reading 14+10 misaligns every record by one field |
| +0x0F | 1 | count |
| +0x10 | 1 | fleeThreshold |
| +0x11 | 1 | defaultHP |
| +0x12 | 1 | defaultAC |
| +0x13 | 1 | maxDamage |
| +0x14 | 1 | numberOfAttacks |
| +0x15 | 1 | speed |
| +0x16 | 2 | experience `u16` **little-endian** |
| +0x18 | 1 | loot |
| +0x19 | 1 | resistUndead |
| +0x1A | 1 | resistances |
| +0x1B | 1 | bonusOnTouch |
| +0x1C | 1 | specialAbility |
| +0x1D | 1 | specialThreshold |
| +0x1E | 1 | counterFlags |
| +0x1F | 1 | imgNum (MONPIX portrait index) |

→ `data/monsters.json`. `imgNum` links each monster to its MONPIX portrait.

### Spells — no binary table (**documented**)

MM1's spells are code and message strings, not a table: a spell is chosen by level and number, and no list of spell
names was found in MM.EXE. No spell list is extracted.

> **Correction:** `data/spells.json` used to be written from a list copied from a third-party engine; it is no longer
> produced (delete a stale copy under `public/assets/` if present).

## `.OVR` map overlays (**solved**)

55 files, one per MAZEDATA screen in the order of the map-key table DS:0x017B (`sorpigal`, `portsmit`, ...). Each is
machine code with a data segment. `scripts/mm1lib/ovr.py`, `scripts/extract_mm1_ovr.py` (`npm run mm1:ovr`),
`tools/mm1/ovr.ts`. What the code does per square is in `game-rules.md` sections 5, 8 and 15; the handlers are
generated TypeScript (`tools/mm1/remake/handlers/`).

### Container (**confirmed**, 55/55: `14 + code size + data size == file size`)

Seven little-endian words, then the code, then the data.

| Offset | Field |
|--------|-------|
| +0x00 | magic 0xF2 |
| +0x02 | code load address 0xF48F |
| +0x04 | code size |
| +0x06 | data load address 0xC940; the entry code stores it at DS:0x132 |
| +0x08 | data size |
| +0x0A | size of zeroed memory (0) |
| +0x0C | entry address; the entry installs the special-square dispatcher at DS:0x134 |

### Data: the screen's settings

Read by the game through `getod(n)` (0xD5B: byte n of the data at DS:[0x132]). Every row names the code that reads it;
bytes without a row are not read by any routine we ported.

| Offset | Meaning | Read by |
|--------|---------|---------|
| +0x00 | map type; bit 7 = outdoors (some spells work only there) | cast, `tools/mm1/world.ts` |
| +0x01 | area byte: which set of wall pictures | `getshape`, `tools/mm1/screen.ts` |
| +0x02 | three words: the wall-picture entry for wall code 1, 2 and 3 | `getshape` |
| +0x08 | four exits N, E, S, W: map key (word), section byte | `loadmaze` 0xD35 / `screenKey` |
| +0x14, +0x15 | chance in 100 that the party surprises, is surprised | greeting 0x3206 |
| +0x16, +0x17, +0x18 | retreat: chance, and the square the party lands on (x, y) | greeting |
| +0x19, +0x1A, +0x1B | surrender: chance, and square | greeting |
| +0x1C | bribe: chance | greeting |
| +0x1D | wandering encounter: 1 in n a step | 0x4DE9 |
| +0x1E + wall code | 1 = that kind of wall holds a door that can open, 4 = a wall that blocks | doors, `Step` 0x4D7E |
| +0x21, +0x2F, +0x22 | encounter: highest and lowest monster level, most monsters | `encounter` 0x2F87 |
| +0x23, +0x24, +0x25 | map letter and number, depth; shown by the location spell | `world.ts` |
| +0x26 | dispel: the spell fails when the roll of 100 is lower | `world.ts` |
| +0x27 to +0x2B | way to the surface: map key, section, x, y | the surface spell |
| +0x2C | rest: ambush, 1 in n | `world.ts` |
| +0x2D | door: strength needed to bash | 0x4BE4 |
| +0x2E | flags: 1 dark, 2 / 4 / 8 = a travel spell fails here | `draw`, `world.ts` |
| +0x30, +0x31 | trap: chance, level (also the lock's) | chest and doors, `game-rules.md` 4 and 6 |
| +0x32 | number of special squares, then their squares, facing masks and handlers | the dispatcher |

> The tables behind +0x32 have no fixed place: the dispatcher of each overlay carries their addresses
> (`game-rules.md` 5.1). A flagged square without an entry rolls an encounter or does nothing, as its overlay's own
> miss code says.

Exits resolve through the map-key table (`resolve_exit`): every indoor map's four exits point at itself; the 20
overland sectors (14-33) form a 5x4 grid, 62 of 62 links reciprocal (control N<->N: 0); `pp2` leads to `dragad` on all
four sides, and `pp1`'s key matches no map. → `data/ovr.json`, `data/ovr-text.json` (387 strings).

## Still open (not part of this pass)

- `FLOORPIX.DTA`/`OBJPIX.DTA` — absent from this GOG install.
- A live-game (DOSBox) screenshot comparison for the WALLPIX/MONPIX/title
  renders would be a stronger visual oracle than the structural checks
  above — not yet performed (no DOSBox in this environment).

## Party and roster memory in play (`mm1-party-memory`, 2026-12-04)

Where the remake engine (`tools/mm1/remake/image.ts`) keeps the party, roster and screen. Addresses are DS offsets (DS = image 0x107B0,
`game-rules.md` "Addressing"). Grades: **harness** = read / written by a harness-verified routine; **code** = read from the disassembly, not run;
**hyp** = a guess.

| What | Where | How the game fills it | Grade |
|------|-------|-----------------------|-------|
| Roster buffer | DS:0x3CFA, 0x900 bytes (18 x 127-byte records, then the 18 town bytes at DS:0x45E8 `endroster`) | `readrost_` CODE+0x188 reads all of `ROSTER.DTA`; `writrost_` 0x1BA (`saveros` 0x64AC) writes it back | code |
| Party slots | DS:0x2395 `inparty`, 6 bytes: roster index per member, 0xFF = empty (cleared by CODE+0x51F1) | the inn's party menu (`town` 0x6036: Ctrl+letter toggles a listed roster line in / out) | harness (`rtinn`, game-rules 8.3) |
| **Party records in play** | **DS:0x45FC + 0x80 * i** (i = 0..5; 127 bytes copied, one spare byte each) | the inn exit CODE+0x637D..0x63F3: the party table gets 0x45FC, 0x467C, ...; each non-empty `inparty` slot's roster record is copied in order and DS:0x3BC0 counts the members (incremented, never cleared here) | harness (`rtinn`, game-rules 8.3) |
| Party table | DS:0x3CA8, 6 words -> the copies above; DS:0x3BC0 = party size | as above; the battle's exchange command swaps entries | harness (every combat unit) |
| Current member | DS:0x3BD6 `CHARP` (word), DS:0x3BF4 its index | set per action | harness |
| Maze buffer | DS:0x3CFA page 0 (walls), DS:0x3DFA page 1 (layer), 512 bytes | `loadmaze` 0xD35 -> `readmaze_` 0x142 reads the screen's MAZEDATA record **over roster slots 0..4**: this is why the party lives in its own copies during play | code (cell loader: harness) |
| Back to the inn | - | `retfmaze` CODE+0x5123: each copy's +0x7E (its roster index, see the ROSTER.DTA correction above) selects the roster record its first 0x7E bytes are copied back to; `inparty` is rebuilt from the same bytes; `endroster[slot]` = the town; `saveros` writes the file; `inparty` is filled back to front and then reversed over all six bytes, so the members sit at the end of the six slots | harness (`rtinn`; the file layer is the engine's) |
| Battle order backup | DS:0x3848 `oldor`, 12 bytes | `combat` 0x9736 copies the party table there; `resorlp2` 0xA255 copies it back after the battle (exchange is battle-only) | harness (set-up) / code (restore) |
| Combat block | DS:0x3840..0x38A6 cleared, DS:3897 = monster count, ranks DS:3C08..3C0D, round counter DS:3BDB = 1, monster order DS:3C58 | `combat` 0x9736 | harness |

**What a screen change resets** (`loadnext` 0x509D -> `loadmaze`): the maze buffer, the overlay (code CS:0xF48F, data DS:0xC940 + bss), the overlay's
own start-up writes (DS:0x132 = 0xC940 for `getod`, DS:0x134 = 0xF4A1 the dispatcher), DS:0x138 (record offset), DS:0x4F14 (colour set) and
DS:0x136 (area) from `screenKey`, and a 0x20-word clear of DS:0x3CB8..0x3CD8. Everything else - the party copies, the position DS:3C38/3C39,
the facing masks DS:3C3D..3C44, the light counter, the party effects DS:3C95..3CA6 - persists. (code; the chain itself is replayed in
`game-rules.md` 6.3.)

**Facing masks** DS:3C3D..3C44 (front, left, right, back, then four more bytes) as the town-start helpers write them: N CODE+0x64B1
`C0 03 30 0C 10 FF 01 F0`, E 0x64DA `30 C0 0C 03 01 10 F0 FF`, S 0x6503 `0C 30 03 C0 F0 01 FF 10`, W 0x652C `03 0C C0 30 FF F0 10 01`. (code)

**Town starts** (the inn exit CODE+0x63F5..0x649A, by the town byte DS:3BBC): `loadnext` keys (AL, BL) with area class 1, square, facing:
Sorpigal (4, 6) x 8 y 3 N; Portsmith (3, 0x0C) x 3 y 12 W; Algary (3, 2) x 14 y 13 W; Dusk (2, 8) x 11 y 8 E; Erliquin (0x1A, 0x0B) x 4 y 4 N. (code)

> **Correction (2026-12-04):** an earlier start-positions note gave Algary (14,8); the game's own code puts the party at
> **(14,13)** facing W (`mov bp,0xD` -> DS:3C39). The other four towns agree. `MM1_TOWN_START` in `tools/walker/games-mm.ts` now has (14,13).

**Not modelled by the engine's display stubs** (the battle oracle stubs them as screen calls): `pmonst` 0xB958 calls `setmony2` (DS:3CB4 / 38B2,
the current-monster pointer) and writes DS:3BB8 / 3BBA; `pmonname` writes DS:38BA / 38C9..; `pcharco` DS:38BC; `clearkey` DS:0x61. Every reader of
DS:3CB4 / 38B2 seen in the loop sets them first (hyp; `mm1-loop-display-scratch`). `clropt` 0xBFD1 and `clragone` 0xBFE9 are **state**, not screen
calls (option letters DS:38B4..38B7; acted flags DS:3855..3869), see `game-rules.md` 7.

> **Update (2026-12-04, remake round 4):** closed by census (`game-rules.md` 10.2): with the display routines running for real, 250 whole battles reach
> the same stop and the same memory as the verified loop outside the display scratch, which is wider than listed above: `xoffset` DS:0xE0, the `puts`
> cursor / work words DS:0x10F..0x114 and 0x130 / 0x131, `savedigit` DS:0x1EB8..0x1EDC and DS:0x33BA / 0x33BB, DS:0x38B2, DS:0x38BA..0x38D9 (`pmonname`
> pointer and name buffer, `pcharco` DS:0x38BC, `puttoscr` DS:0x38D9), DS:0x3BB8..0x3BBA, the text pointer DS:0x3BD4 and cursor DS:0x3BDC / 0x3BDD, `pdec`'s
> DS:0x3C12..0x3C14 and `setmony2`'s DS:0x3CB4 / 0x3CB5. No game state reads them first.

## Screen memory and fonts in play (EGA, remake round 3, 2026-12-04)

Code-read from `MM.EXE` and harness-verified through the routines that use them (`game-rules.md` section 9, `rtscreen` vectors). Values are offsets; the
bytes are the user's.

| What | Where | Notes |
|---|---|---|
| Adapter | DS:0xB7 (0 CGA, 1 Hercules, 2 Tandy, 3 EGA), `adapter6` DS:0xB8 = 6 x adapter, `screenflag` DS:0x10E | `scrnset_` CODE+0x451; the EGA branch CODE+0x4D0 |
| Screen / back buffer / shapes | `scr_seg` DS:0x9A (A000 on EGA), `scrb_seg` DS:0x9C (0x7D0 paragraphs: 4 planes of 8000 B), `shpseg` DS:0x9E / 0xA0 / 0xA2 (0x578 paragraphs each) | `getseg_` CODE+0x5BA (DOS allocations; the remake picks fixed segments) |
| Line tables | `baseline` DS:0x4F16, `bufbasel` DS:0x50A6 (200 words, 40 y on EGA) | `setegabl` CODE+0xDBBD |
| Text cursor | column DS:0x10F, row DS:0x111 (`puts`); DS:0x3BDC / 0x3BDD (`ptext`, `cout`); DS:0x3BC4 / 0x3BC3 (`ph1`, `ph2`) | 40 x 25 cells of 8 x 8 |
| Fonts | CGA font DS:0x48FC (16 B a glyph, 2 bpp), EGA narrow font DS:0x4D0C (8 B a glyph, 1 bpp), **65 glyphs each** (codes 0x20..0x60); 0x60 is the command list's rule glyph, 0x5B..0x5E the four arrows | the narrow font ends at DS:0x4F14 (`clrset`) |
| Command list | 16 string pointers DS:0x1DD2, printed at column 30, rows 0-15 of the back buffer by `pcomand` CODE+0x4200 | each string: rule glyph, key character, label |
| View window | 240 x 128 pixels at (0, 0) of the back buffer (`scrn` CODE+0x120D clears 30 bytes x 128 lines) | `to_ega` copies lines 0-129 in colour, 130-199 from plane 0 |
| Monster picture (round 4) | `monstpix` CODE+0xDC1C: `pix_` DS:0x90B8 = the picture number, colours DS:0xE4 / 0xE6 from a table below `pix_` (0xDF38), `readmon_` -> `readpix_` (entry into `compbuf_` DS:0x5238, length `lengthh_` DS:0xD06; `uncomp`'s escape byte DS:0xD08), `uncomp` 0x14FB into DS:0x86F8 (0x9C0 bytes, `widthh_` DS:0xD04 = 0x1A), the EGA path converts it through `compbuf_` and `to_ega_s` puts it on the screen | harness `rtbattle` (synthetic picture bytes) |
| Greeting / battle screen (round 4) | the greeting lists the group in the right-hand column over the command list and puts the picture in the view window; the battle replaces the view window and the command list with text: header and round (`pdatal` 0xB6CE, `pround` 0xB776), rank marks (`pnums` 0xB79F), the monsters from row 0, column 11 (`pmonst` 0xB958; `+` = inside the melee line DS:0x3C11; conditions from `conl` DS:0x37B4), the member's options in the bottom rows | harness `rtbattle` |

## Start positions (2026-11-13 audit)

`maps.json` `entry` and the walker's old "entry cell (4,2)" for Sorpigal come
from `tools/mm1/map.ts` `findEntry` (first fully open cell) — a heuristic; no
`.OVR` field gives a start. The game's real town starts are in "Party and roster memory in play" above
(`MM1_TOWN_START` in `tools/walker/games-mm.ts`). Other screens have no fixed start.

**2026-12-04 (`mm1-start-nontown`, closed):** the game places the party on a
non-town screen only by an arrival (a teleport, stairs or an exit handler
writing screen, x and y). `tools/mm1/starts.ts` reads those arrivals from the
harness event table (`ovr-events.json.gz`) and picks, per screen, the square
reached from the most distinct sources (then lowest y, x); handlers with more
than two destination screens or squares off the grid are left out. 46 screens
get a start (`MM1_STARTS`, used by the walker and `newGame({ screen })`); 9
(15, 16, 17, 21, 22, 24, 26, 27, 31) are reached only across an edge and keep
`findEntry`. Grade: code (the arrivals are harness, the choice a convention).

## Movement rule (2026-11-13 audit)

Only the **current** cell's collision wall bit for the facing blocks a step (`Step` CODE+0x4D7E); the destination
cell's back face is not checked. 121 door faces are open on one side and
blocked on the other (unlocking 0x4A6C toggles the current cell's bit), so the
old two-sided check wrongly blocked 356 of 33,600 indoor moves (1.1%) plus 28
overland ones.

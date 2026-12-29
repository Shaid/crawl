# Evil's Doom (Amiga AGA) — data structure

Recon 2026-11-21. Almost everything here is **hypothesis** from cheap structural
probes; only the RNC/CrM2 packing, the three plain ILBMs and the WHDLoad slave
identity are **confirmed**. Open work: `docs/evilsdoom/TODO.md`.

## Title / version

| Field | Value |
|---|---|
| Title | Evil's Doom (1996), Olympia Software / Olympia Team + Titan Computer (Croatia) |
| Credits | Code Mladan Tripalo; graphics Hrvoje Colic, Tripalo, Bernard Kos, Bojan Pecnik; music Vlado Tomic, Tripalo (`InfoVersion`) |
| Build | **fan-fixed "final CD version 1.8"** (based on 1.0/1.7/1.7b, protection removed, bugs fixed, savegames for all levels added — `InfoVersion`). Not a pristine retail build. |
| Install | WHDLoad, Psygore v1.1 (12 Oct 2025); slave loads `prg/int.dat` first; refuses a depacked `OMD/PCH.DAT` |
| Chipset | AGA (copper lists write `FMODE` `$1FC` and `BPLCON3` `$106`; 768-B CMAPs = 256 colours) |
| Language of internal names | Croatian (`PATULJAK` dwarf, `ROGATI DEMON` horned demon, `KNJIZNICA` library, `BUSOLA` compass, `KOCKICE` cubes, `SPILJAROK`, `ANIMACIJA`); some save names Czech (testers) |
| Location | `data/evilsdoom/amigaaga/` (moved there in commit 59b2d29; game files under `data/`) |

sha1 (packed, as shipped):

| File | sha1 |
|---|---|
| `EvilsDoomAGA.slave` | `9be35026275456b32562fe8bd6147d8a2822f114` |
| `data/PRG/INT.DAT` (HUNK boot exe) | `db359ed312a1aa1bee299d67837de485d1844365` |
| `data/PRG/OUT.DAT` (overland) | `8199e8af80d3946ddeac422689411882cc31e649` |
| `data/PRG/BEL.dat` | `580590f7a984ae1a4794fc9dc9ef9eb9fa74a7e6` |
| `data/PRG/CLL.dat` | `6f239f4be160959c4201fc4beba587c921268902` |
| `data/PRG/IOW.dat` | `fb9cc54c87833e8e6a831cfea77119874a6835bb` |
| `data/PRG/MIN.dat` | `6f5d4d45ee57e163461f0362f0f8e730a002abb3` |
| `data/PRG/MYT.dat` | `d24dc0efbc393da1e48e81597bf71158d15c9a5b` |
| `data/X/FAILED.BIN` | `1d560c5a291caf6c01b55816f493800054e12663` |
| `data/OMD/PCH.DAT` (CrM2) | `611e43b4ab0bf8a5858a6b78b351440819f6beec` |
| `data/SAVE/B/.BEL` (pristine dungeon state, 12 slots identical) | `63eeda17daba665fda735559502e509af5a0f5fa` |
| `data/SAVE/B/.IOW` / `.MIN` / `.MYT` (pristine, 12/11/10 slots identical) | `7b232546…a4` / `cfe4beb2…e0` / `1aa26cd1…dd` |
| `Runecasting` / `Secret` / `Spells` (ILBM) | `1c4c78bb…86` / `05ff5589…df` / `1c7c5000…f3` |

## Layer 0 — packing (confirmed)

Every file under `data/` except `SAVE/` and `OMD/PCH.DAT` is **RNC ProPack
method 1** (`RNC\x01`, BE unpacked size, BE packed size). `OMD/PCH.DAT` is
**Crunch-Mania `CrM2`**. `ancient decompress` unpacked all 236 files with zero
failures (14.8 MB out). `@seer-project/pipeline` already has
`decompressRnc1`; CrM2 needs `ancient` (or an upstream decoder). Everything
below describes the **unpacked** bytes.

## Inventory by family (unpacked)

| Dir | Files | Role guess | Magic / evidence | Status |
|---|---|---|---|---|
| `PRG/INT.DAT` | 1 | Boot/intro program | HUNK `000003F3`, 5 hunks; opens `int/*.bin`, `PRG/OUT.DAT` | standard (HUNK) |
| `PRG/{BEL,CLL,IOW,MIN,MYT}.dat` | 5 | **Per-dungeon program module**: code + strings + view tables | `DCLL` header + 10 BE longs (entry offsets), code from `+0x744`, A6-relative globals | structured-unknown |
| `PRG/OUT.DAT` | 1 | Overland/town program module | magic `12345678` | structured-unknown |
| `PRG/*.chip`, `GO.chip` | 7 | Chip-RAM part of each module (copper lists etc.) | `0C01 FFFE 01FC 0000 0106 …` = copper `WAIT`/`MOVE` | structured-unknown |
| `SAVE/<slot>/.{BEL,CLL,IOW,MIN,MYT}` | 5 × 18 slots | **Dungeon map state** (memory dump), the map source for us | see § Dungeon maps | structured-unknown (grid visible) |
| `SAVE/<slot>/{CHAR,DATA,FACE}` | 3 × 18 | Party records (10,060 B), game state (4,208 B), portraits (10,240 B) | — | structured-unknown |
| `SAVE/Dir` | 1 | 16 × 44-byte slot names (704 B exactly; names start at every 44-byte boundary), against 18 `SAVE/<slot>/` directories (`-jsa/beginning`, `-ufo.belcoon2` …). An earlier reading of 22 × 32 B also totals 704 B but puts names mid-record | ASCII | trivial |
| `WAL/<dungeon>.DT0` / `.DT1` | 5 + 5 | Wall art banks, **fixed sizes in every dungeon** (63,072 / 26,910 B) | no header; raw planar | structured-unknown |
| `DOR/*` | 6 | Door art, each exactly 24,536 B | no header; raw planar | structured-unknown |
| `EVE/<dng>.<n>`, `<dng>.MAIN` | 10 | Per-level wall-decoration ("event") banks: 14-B blit descriptors then pixels; `.MAIN` per-dungeon | § View | structured-unknown |
| `MON/*` | 24 | Monster sprite banks | word `$8003`/`$8004` then counts/offsets | structured-unknown |
| `PIC/*` | 36 | Location / shop / NPC pictures (256 colours) | headerless IFF chunks: `CMAP`(768) + `BODY` — **no FORM, no BMHD** | variant (ILBM pieces) |
| `INT/*.bin`, `X/FAILED.BIN`, `THEEND/ENDPIC.BIN` | 15 | Intro/end screens (most unpack to 286,720 B) | raw | structured-unknown |
| `THEEND/ANIMACIJA1-3` | 3 | End animations | `FORM ANIM` / `ILBM` | standard (IFF ANIM) |
| `THEEND/PLAYER*.BIN`, `*.MOD`, `DMD/*.MOD`, `OMD/P60PLAYmod.dat`, `PROPLAYmod.dat` | ~8 | Replay code (68k, `4DFA …`) and small modules | code | low value |
| `MUZ/P60.*` | 31 | Music: **The Player 6.0A (P60A) modules, no signature** | packed header words, cf. hunter | variant (sibling-solved) |
| `DMD/SAMPLES.*.CHIPMOD` | 3 | Sample banks with replay stub (`6002 …` BRA) | code+PCM | structured-unknown |
| `DMD/*.DAT`, `*.CRM` | ~14 | UI: icons (colour/BW, offset tables), fonts, inventory pages, compass (`BUSOLA`) | offset tables / raw planar | structured-unknown |
| `DUNDAT/*` | 9 | In-dungeon full-panel art (stairs, scroll, rope, `.NOTE` pages, 12,604 / 37,812 / 50,416 B) | raw planar | structured-unknown |
| `OMD/*` | 12 | Overland data: `TXT.DAT` (offset table + text), `MapPointer.DAT`, faces, icons, `PCH.DAT` | offset tables | structured-unknown |
| `CT/CT01-46` | 44 | Small text/script records (1–5 KB unpacked) | not probed | structured-unknown |
| `Runecasting`, `Secret`, `Spells` (root) | 3 | Manual pages | **FORM ILBM** 640×400×3, 640×200×8, 640×512×3 | **standard, confirmed** |

## Dungeon maps (the walker question 1)

**No map file is opened by name.** The dungeon module's file table
(`BEL.dat+0x12E18`…`+0x13237`, `EVIL:`-prefixed strings) lists art, monsters,
doors, `EVE`, `WAL`, music and the other modules — nothing map-shaped. A
direct and a masked (`&0x80`, `&0x7F`, `&0xFF`) sliding search for the save
grid below against every unpacked file found nothing above chance
(best 0.69 / 0.62 / 0.95 for masks that are mostly-zero anyway).

The map lives in the **per-dungeon state block**, saved verbatim as
`SAGA:SAVE/<slot>/.BEL` etc. Code evidence (`BEL.dat`, file offsets = module
offsets, no hunk header):

- `+0xF0D4`: `LEA $455C(A6),A0` / `MOVE.L #'.BEL',(A3)` / `MOVE.L #$3B18,D0` /
  `BSR` write — the `.BEL` file is the 15,128-byte (`$3B18`) block at
  `A6+$455C`.
- `+0x1308`: `MOVEA.L 8(A6),A0` / `ADDA.L #$EB38,A0` / copy `$3B18` bytes to
  `A6+$455C` — on module entry the state is copied in from a cross-module
  buffer (`8(A6)`, which also holds party data at `+$1070`, `+$37BC`). Exit
  path `+0x1326` copies it back.
- `SAGA:SAVE/` (`+0xEEA2`) and `SAGA:SAVE/DIR` (`+0xF3F0`) are the save paths.

> **Correction (2026-12-25):** slot **Y** seeds a new game (§ "New game, doors and passages").
> The next paragraph's majority-copy argument is history; the exporter now reads slot Y.

**Which file seeds a new game** was open until 2026-12-25.
For decoding, the pristine copies are enough: 12 of 18 slots carry a
byte-identical `.BEL` (sha1 `63eeda17…`), likewise `.IOW` 12, `.MIN` 11,
`.MYT` 10 — those slots never entered the dungeon. `.CLL` has **no** such
majority copy: its largest byte-identical group is 6 of 18 slots
(`a`/`G`/`J`/`K`/`L`/`n`, sha1 `777fe544…`), and slot `B`'s `.CLL` is unique,
so no `.CLL` can be called pristine from slot agreement alone (counted
2026-11-21 over `data/SAVE/*/.CLL`, packed-file sha1).

### Grid (rendered, semantics hypothesis)

- **30 × 30 cells, 1 byte per cell, row-major.** Wall-bit autocorrelation
  peaks at lag 30/60/120; every grid has a solid border on all four sides.
- **Bit 7 = solid block.** `0x80` in BEL/CLL/IOW; `0xAE` in MIN/MYT (with
  `0x20` filling unused rock), so the low 7 bits of a solid cell are a
  type/texture/decoration code, not padding.

> **Correction (2026-11-21):** `0x20` cells are not rock: bit 7 is clear, so
> the movement test (BEL `+0x9BCE`) and the view builder treat them as open
> floor (Castle Mythil's courtyard, the Mine's galleries).
- Open cells are mostly `0x00` with sparse `0x02`/`0x04`/`0x08`/`0x40`
  (1/2/4/8 look like a direction or feature code — doors, stairs, levers?).
  Solid cells also carry `0x10`/`0x20`/`0x40` (`0x90`/`0xA0`/`0xC0`) —
  plausibly a decorated face (`EVE` bank entry) or secret wall.
- Several grids per file, each preceded by a variable-length list
  (records of words, `FFFF FFFF` terminated, zero padded): the bordered-grid
  scan finds BEL ≥ 6, CLL 10, IOW 4, MIN 9, MYT 5 (BEL also has an unbordered
  one at `+0xAE4`). Record framing, level count and the role of the lists
  (objects? monsters? events?) are open (`evilsdoom-map-record`).

> **Correction (2026-11-21):** the level count and grid offsets are now read
> from the module code (§ "Dungeon state block — framing (2026-11-21)"):
> CLL 10, BEL 7, MIN 9, MYT 6, IOW 4 levels. BEL's "unbordered one at
> `+0xAE4`" is level 2 at `+0xAE6` (its row 29 is unused zeros); MYT's sixth
> grid was missed by the scan because its open cells are `0x20`, not `0x00`.

First grid of pristine `.BEL` (`SAVE/B/.BEL+0x418`, `#`=`0x80`, `+`=other
bit-7 value, `o`=non-zero open, `.`=`0x00`), rows 0–9:

```
##############################
#...........#o....#..#+..#...#
#..........#.#..o.oo.+...#...#
#.........#.+.#####..#.#o#...#
#.........###.o.o.o..+.#.#...#
#........#...##.###...o#.#...#
#.......##o#.##+o.o..+.#.#...#
#..##.##...#.####o#..#.#.#...#
#.#..#..o..#o#+##.######o#...#
#+.o.o....+......####.....#..#
```

**Walker answer (1): type-derived** — a face is a wall because the neighbour
cell is solid (the Dungeon Master model), with extra per-cell type bits.
Confidence: **rendered** for the grid shape and the bit-7-solid reading
(clean borders and corridors in all 5 dungeons); **hypothesis** for whether
open-cell codes 2/4/8 add thin per-cell faces (doors) on top. Converts to the
repo's per-cell model by the existing type-derived rule
(`docs/walker-map-format-future-decision.md` § 2026-11-21 review).

| Approach | Result | Notes |
|---|---|---|
| Exact 32-B windows of save `.BEL` in `PRG/BEL.dat` | only header-like hits (3 windows) | map is not a static table in the module |
| 30-B grid rows vs every unpacked file | 0 hits (2 in `MON/WORM` on all-`0x80` rows) | no packed/raw map file on disk |
| Masked sliding match (`&0x80/&0x7F/&0xFF`) vs `BEL.dat`, `BEL.chip`, `EVE/BEL.MAIN` | ≤ chance | — |

## First-person view (the walker question 2)

**Slot-table renderer** (like Black Crypt), not a mosaic or per-location
picture. Evidence:

- `WAL/*.DT0` (63,072 B) and `.DT1` (26,910 B) and `DOR/*` (24,536 B) have
  **identical sizes in every dungeon** → a fixed set of pre-drawn pieces at
  fixed geometry, re-skinned per dungeon.
- A self-validating scan for 7-word blit records
  `(src, src2, x, y, words, h, flags)` with `src2-src == 3·words·2·h`
  finds a **mirrored view-slot table in `BEL.dat+0x16834`**:
  `(0,3348, x64,y38, 3w,186)`, `(4464,5820, x112,y70, 2w,113)`,
  `(6272,7232, x134/28/240, y84, 2w,80)` …, and the mirror block at
  `+0x168D4` with x = 256/224/218/112/325 — near/mid/far side walls left,
  centre, right. A second cluster at `+0x16AEE` (x 128/0/272, y 172/56) is
  likely floor/ceiling or a UI strip.
- `EVE/BEL.0` opens with the same 14-B record shape at file offset 6
  (`(9064,10804, x144,y88, 80×58)`, `(11384,12464, x144,y98, 80×36)`,
  `(12824,14720, x56,y81, 64×79)` …, x = 0/320 entries = off-screen
  halves): per-level wall-decoration pieces positioned per view slot.
- The `src2-src = 3 × plane` relation suggests src→src2 spans 3 planes, or
  that `src2` is a mask after a colour block — open
  (`evilsdoom-view-slots`). AGA depth (8 planes? 5?) is not yet pinned.

Confidence: **hypothesis, strong** (descriptor self-consistency + fixed
file sizes + mirrored X coordinates); not rendered yet.

> **Correction (2026-12-25):** resolved. Walls and pictures are drawn and compared with the
> game's routine; see "First-person view: doors and decorations".

> **Correction (2026-11-21):** the 14-B records at `BEL.dat+0x16834` are
> **not** the wall slots. They are the masked-sprite descriptor family
> (colour planes + mask, `x, y, w, h, pad`) used by draw-list cmds 2/6/7/8
> for doors and wall decorations (`+0xCF12`, `+0xD002`, `+0xD05C`). Walls use
> a separate 25-entry, 16-B table at A6+`$15DE` (§ "First-person view —
> walls (2026-11-21)"). The view is **4 bitplanes**; wall pieces are 3.

## PIC — headerless ILBM pieces

`CMAP` (768 B) then `BODY` chunk, no `FORM`/`BMHD`; chunk walk ends exactly
at EOF for 36/36 files. A plain ByteRun1 unpack of `BODY` gives
103,692–106,187 B (inconsistent, FRAME 175,272) — so either the body is not
ByteRun1, or BODY is ByteRun1 per row with geometry from code. Geometry
(320×? × 8 planes?) must come from the reader in `OUT.DAT`/`*.dat`.

| Approach | Result | Notes |
|---|---|---|
| Whole-BODY ByteRun1 | sizes vary per file, no common W×H×planes | wrong codec or wrong unit |

## Other families (unprobed beyond magic)

`MON/*` (monster banks, header `$8003 0000 0000 00nn …`), `DMD/ICONS*.CRM`
(offset tables `000000FC 000002D6 …`), `OMD/TXT.DAT` (offset table
`00000FA0 000010A2 …` → text), `CT/*`, `INT/*.bin` (mostly 286,720 B =
not a clean 320×256 multiple: 3.5 × 81,920), `EVE/*.MAIN`, `SAVE` `CHAR`/
`DATA`/`FACE`: see `docs/evilsdoom/TODO.md` rows.

## Prior art

- No public RE, no sibling corpus for Olympia Software (grep of every
  `game-re-corpora` file and sibling `docs/`).
- **P60A modules:** hunter's Embryo recon decoded signature-less P60A
  structurally (`~/Development/hunter/docs/explore/EmbryoHr/data-structure.md`
  § "p60"); libxmp/ProWizard also read P60A.
- **RNC1:** `@seer-project/pipeline` `decompressRnc1`; CrM2: `ancient`.
- Type-derived grid: same model as Dungeon Master (`docs/dungeonmaster-format.md`).

## Dungeon state block — framing (2026-11-21)

All offsets are `PRG/BEL.dat` file offsets (raw module, file offset = load
offset). **A6 = file `+0x12D26`** (`LEA d16(PC),A6 / RTS` at `+0xFB8E`, the
target of the module's first `BSR`); the other modules: CLL `+0x12BDA`, IOW
`+0x12168`, MIN `+0x12B68`, MYT `+0x12AEE`. The A6 layout shifts per module,
so `tools/evilsdoom/amigaaga/module.ts` finds every table by instruction
pattern. **Confirmed** (read from code, all five modules, sizes check against
the saves).

| | BEL | CLL | IOW | MIN | MYT |
|---|---|---|---|---|---|
| state base (A6+) / size | `$455C` / 15,128 | `$4590` / 21,248 | `$450A` / 8,460 | `$462C` / 19,440 | `$4566` / 14,460 |
| levels (slots 0-9) | 7 | 10 | 4 | 9 | 6 |
| pose words (state +) | `$278` | `$244` | `$26A` | `$25E` | `$290` |

- **Level setup:** a `BRA` table at `+0x80A4..+0x80C8` (10 entries) jumps to
  one routine per level (`+0xE3AA`, `+0xE3F6`, …) that stores five pointers:
  the **30×30 grid** (A6+`$450E`, read by the accessor `+0x9CCA`:
  `grid + y*30 + x`) and four per-level lists (A6+`$4512/$4516/$451A/$451E`).
  Levels 0-6 use `LEA d16(A6),A0`, levels 7-9 `LEA (A6),A0 / ADDA.L #d32,A0`.
  A level whose five pointers are equal is a dummy (BEL 7-9 → `$8072`).
  Grid offsets in the state block (`state + `): BEL `418 AE6 117A 19FA 203E
  271E 2FB6`; CLL `39C A1C 1050 1812 2042 282A 2DD8 35FE 3D18 471E`; IOW
  `362 A26 10BA 15A0`; MIN `3B6 A5A 1192 1824 1F68 25FC 2DE2 36FE 3CCA`; MYT
  `40C B9E 1582 1DB4 241C 2B42`. Counts match the guides (Lost Legions 10,
  Belcoon 7, Mine 7 + "levels 8 and 9 added", Mythil towers, Wisdom "3/4").
- **Party pose:** four words `level, facing, x, y` (BEL A6+`$47D4..$47DA`).
  Facing 0=N(−y) 1=E(+x) 2=S(+y) 3=W(−x): turn keys `$81` = +1, `$85` = −1
  (`+0x91AE..+0x91D4`); monster steps use the same deltas (`+0x2B66`).
  Saved poses (slot B): CLL L0 (9,16) N; BEL L0 (14,13) N; MIN L0 (1,1) E;
  MYT L1 (15,28) N (at the castle gate, a gap in row 29); IOW L0 (14,14) N.
- **Cell bits as the engine reads them** (movement `+0x9BCE/+0x9C0E/
  +0x9C4A/+0x9C80`, view builder `+0xAB72`):
  bit 7 solid; bit 7 + bit 6 = **illusory wall** (drawn, passable, message
  `$146`); open cell bit 1 = blocks (object drawn by `+0xBB56`); bit 3 =
  **door** (blocks unless its door object, looked up via `+0x4B2C`, has
  byte `+3 == $0A`); bit 2 = looked up in a per-level list at A6+`$791A`
  (`+0xBA0C`, 10-B records). Bit-2 cells coincide between consecutive levels
  of a dungeon far above chance (test `games-evilsdoom.test.ts`) — **stairs,
  hypothesis**. Bits 4/5/6 on open cells and 4/5 on solid cells select
  floor items / wall decorations (cmds 2/8; not decoded).
- **Which slot is pristine:** BEL/IOW/MIN/MYT slot B (byte-identical in
  12/12/11/10 slots). CLL has no pristine copy; slots B/C/X/Y share the
  highest solid-cell count (5,607; switches remove walls) and the party on
  L0, so the walker uses slot B and labels CLL "max-wall, not byte-pristine".
- Still open: the four per-level lists (`evilsdoom-level-lists`), what
  seeds a new game (`evilsdoom-newgame-state`).

## New game, doors and passages (2026-12-25)

**New game (code).** The overland program loads files by number through a table of word offsets
at `OUT.DAT +0x10ACE` (routine `+0x84C0`). The routine at `OUT.DAT +0x390E`, reached from the load
menu when the choice is 16 or more (`+0x332A`), loads files 37-40, 71, 72, 75 and 85, which are
`SAGA:SAVE/Y/{DATA,CHAR,FACE,.CLL,.MYT,.BEL,.IOW,.MIN}`. So the dungeons of a new game are slot Y.
Against slot B (used before) only `.CLL` differs, in 15 grid cells.

**Door records (confirmed).** The third per-level pointer (BEL A6+`$4516`, lookup `+0x4B2C`) is a
list of 12-byte records `x, y, type, phase, art, …`, ended by a byte with bit 7 set. In the
new-game state the 288 records lie on 288 door-bit cells, one each (transposed: 13 hits). Phase
`$0A` = open. Door-bit cells without a record that bit 1 does not already block all hold `0x4D`
(152 cells, Mine and Mythil); the game blocks them (lookup miss).

**Movement (confirmed).** `emu/move_oracle.py` runs each module's forward test under Unicorn on
every cell of every level (32,688 cases, doors shut and open): no difference from
`view-model.ts` `canEnter` (bit 1 flipped: 18,827 differences). Back and sideways (`+0x9C0E`,
`+0x9C4A`, `+0x9C80`) read the same way (code).

**Passages (records confirmed, action code).** One list per dungeon (BEL A6+`$791A`, inside the
state block; lookup `+0xBDAA`), 10-byte records `x, y, level.w, type, argument, tx, ty, tl.w`,
ended by a byte with bit 7 set. The main loop calls the handler (`+0x4674`) after the party's step
handling; it acts when the party's own cell has bit 2. Facing is kept unless the type changes it.

| Type | Action (code) |
|---|---|
| 0 | a drop: message `$14F`, each of the four characters gets status bit 3 with a random byte 0..31, then move to `tx, ty` on level `tl` |
| 1 | nothing |
| 2 | teleport, message `$170`; loads level `tl` when it differs (33 of 48 stay on the level) |
| 5 | up (asks first; on level 0 leaves the dungeon, `+0x42D2`) |
| 6 | down (asks first) |
| 7 | turn the party round (once per arrival) |
| 8 | random facing (once per arrival) |
| 9 | each character takes a random hit (`LAB_02CB`, argument 0..127) |
| bit 7 set | scripted action, code in the byte at +6 (`+0x49B0`), not decoded |

Types 5 and 6 pair: all 80 have a record leading back within one cell.

> **Correction (2026-12-25):** type 2 was described as a move within the level. It moves to the
> record's level (`+0x482C..+0x4878`). The fifth per-level list (A6+`$451E`) is the monster list
> (38-byte records, read by `+0xBB50/+0xBB56`, cell bit 1).

## First-person view — walls (2026-11-21)

**Confirmed from code; rendered** (`build/cache/evilsdoom/walker-frames/`).

- **View buffer:** 368 × 274, 46 B/row, **4 planes**, plane stride `$313C`
  (clear loop `+0xBFB8`; cmd-3 blit dest modulo `$2E − 2w`). Rows 84-162
  are cleared every frame, so beyond depth 3 is colour 0.
- **View gather** (`+0xBFF6`, one branch per facing): 17 cells to
  A6+`$1872` as (right, forward): depth 3 −2..+2, depth 2 −2..+2, depth 1
  −1..+1, left, right, behind, self. Movement reads the same buffer
  (forward = cell 11, back 15, left 13, right 14).
- **Draw list** (`+0xAB72`, double-buffered A6+`$1584/$1588`, run by the
  interpreter `+0xC55C`): word commands 1-9, painter's order far → near.
  **cmd 3 = wall piece**; the 23 wall emits and their tests are transcribed
  in `tools/evilsdoom/amigaaga/view-model.ts` `wallSlots` (same emit order in
  all five modules). E.g. depth-1 centre solid → slot 0; else left solid →
  slot 5 (its right face), right solid → slot 6.
- **Wall slot table:** A6+`$15DE` (`BEL.dat +0x14304`), 25 × 16 B:
  `src.L, dst.W (byte offset in the view), w.W (words), h.W, mod.W, 4 pad`.
  Identical in all five modules. Slots 0/1/2 = front faces at depth 1/2/3
  (304/176/112 px), 3/4 depth-0 side walls, 5-14 deeper side faces, 15
  ceiling (y 0, 84 rows), 16 floor (y 163, 111 rows), 17-24 left/right
  neighbours' front faces cut from slots 0-2 by `src` + modulo. Not in the
  draw list: 15/16 (background).
- **WAL/<dng>.DT0 + .DT1** are loaded back to back (A6+`$9DE`, `$9E2`) and
  are exactly tiled by slots 0-16 at **3 planes**, plane-major per slot
  (`src(i+1) = src(i) + 3·2w·h`; DT0 ends at slot 14, DT1 = slots 15-16;
  2 or 4 planes fail the tiling). The cmd-3 blit is A→D copy into planes
  0-2 and clears plane 3, so wall pixels are colour indices 0-7.
- **Step mirroring:** `+0xD5C4` builds a mirror of the art (A6+`$9E6`,
  rows byte-reversed + bit-reversed, slots 0-16). After every successful
  move or turn (`bset #6,$15(A6)`), `+0x9CE0` swaps the two art buffers and
  swaps the `src` of slot pairs 3/4 … 13/14. Module entry forces the
  unmirrored phase (`+0x0CF0`). The walker uses `(x+y+facing)` parity
  relative to the level's start pose — exact for walking, but the game's
  phase also depends on history before the start pose (hypothesis).
- **Palette:** 16 × `$0RGB` words, `$7890`-terminated, at A6+`$77E`
  (`BEL.dat +0x134A4`): `000 765 654 543 432 321 210 100 a80 740 400 351
  230 023 046 a10`. Selected every frame at `+0x721A`; a timed spell
  (A6+`$4644`, set at `+0x5D0E`) swaps in `$7A0` (levels 0-1) or `$8B0`
  (`+0xA9EA`). Identical in all five modules. Colours are 12-bit (nibble
  × 17); BPLCON3 `$0040` in the `.chip` copper list, no LOCT writes.
- Cmds 2/3/5/6/7/8 are drawn (§ "First-person view: doors and decorations"), cmd 9 (§
  "Monsters"); cmds 1/4 (floor items, objects) are not.

**Which palette colours the view (checked again 2026-12-25, code).** `PRG/*.chip` is RNC-packed;
unpacked, its copper list shows the view as interlaced high-resolution lines 39-176 with 4 planes
(`BPLCON0 $C204`), the plane pointers set from the view buffer in memory order (`+0xD508`). The
colour moves for those lines sit at the end of the list (`BEL.chip` `+0x7E0`, `+0x1010`, `+0x194C`) and
take effect for the next frame; they are filled from the pointer at `A6+$946`, which the dungeon
frame sets to `A6+$77E`. The panel below is coloured from a second table (`A6+$73C`, chip `+0x52C`).
Only two things change the view's colours: the timed spell above (BEL's table at `A6+$7A0` is a
blue set, `A6+$8B0` a grey one) and the 16-step screen fades. No light level and no time of day
touches them. The browns are the game's own: walls use colours 0-7 only (`000 765 654 543 432 321
210 100`).

## First-person view: doors and decorations (2026-12-25)

**Confirmed.** `tools/evilsdoom/amigaaga/scene.ts` builds the draw list (+0xAB72..+0xBA0A) and draws
cmds 2/3/5/6/7/8. `emu/view_oracle.py` runs each module's own gather, builder and interpreter under
Unicorn with the floor-item, object and monster helpers turned off. Across all 36 levels of the
five modules, 24 poses each, both wall phases, door phases as saved or forced to 0/3/6/10: equal
pixel for pixel (`__tests__/view.test.ts`, hashes in `vectors/view.json`). Null controls: doors
forced open, or no face records, or no passage records, change the hashes. Offsets below are BEL's.

**Art blocks.**
- The block at A6+2502 is `EVE/<dng>.MAIN` (loader file 32; MYT and IOW also get `EVE/CLL.MAIN`,
  the MINE module too) with the level's `DOR/*` file loaded over it at the first long of the door
  table (`$5198`).
- The level's `EVE/<dng>.<n>` file is loaded separately. Each level routine calls its loaders as
  `MOVEQ #id,D0 / BSR.W`: monster, door set, EVE index.

**Frame records** are 14 bytes: source offset, mask offset, x, y, width in words, rows, modulo in
words. The 3-plane pictures clear plane 3 under their mask.

| Table (A6+) | Layout | Used by |
|---|---|---|
| `$3B04` | 7 banks of 164 B: long data base, word planes, 2 B, word alternate offset, records at +10 | cmd 2/8, banks 0-6 (MAIN) |
| per EVE index | 8 long offsets into the EVE file (PC-relative table in the module) | cmd 2/8, banks 7 and up |
| `$3C4C` | long data base, word planes, records at +10 | cmd 6, door leaves |
| `$3CF0` | long data base, records at +10; art byte x `$490` added to the source | cmd 7, door frames |

An EVE bank header is `planes.w, valid.w, alternate.w`, records at +6, data at +160.

**Door leaf phase** (cmd 6): the record's phase byte. `$0A` draws nothing. Phases 1-9 cut rows off
the top of the source (table of 3 depths x 9 words after the handler). This is the opening motion.

**Door frame** (cmd 7): drawn when the low three bits of the type byte are 4 or equal the facing.
The picture is byte 4 of the record, or byte 5 when open. With type bit 5 set, "open" is type
bit 3; otherwise it is phase non-zero and (phase `$0A` or type bit 6).

**Cell bits in the view:** bit 2 passage picture (every passage record on the cell, argument byte =
bank), bit 3 door, bit 4 (solid) face record from the 18-byte list, bit 5 face record from the
6-byte list.

**Face lists.**
- 18-byte records (A6+`$451A`): `x, y, .., facing` at +3, alternate flag word at +4, bank word at
  +14. Ended by a word `$FFFF`. Only the first record of a cell is tried.
- 6-byte records (A6+`$4512`): `x, y, 0, facing, frame-set, bank`. The search (+0xBD52) ends only
  at four `$FF` bytes, so it runs past a `$FFFF` cell word into the data behind it.

`cmd 5` shades door niches by AND masks (nine variants).

**A solid cell behind a solid one** (cells 1 and 3 of the gather) is treated like an open one: its
door and contents are still tried (+0xACA4, +0xADC4).

## Monsters (2026-12-25)

**Confirmed** (same harness; `vectors/view.json` `monsters`: in every level with a monster file,
each monster with altered quadrant, facing, flags and slot and its cell marked, seen from 1-3
cells away; null control: without the records the hashes differ).

**Records** (fifth per-level list, A6+`$451E`, 38 bytes, ended by a cell word with bit 15 set):
`x, y` at 0, quadrant byte at 3 (4 = the whole cell), facing word at 4, type word at 6 (slot of
the level's monster files), flags byte at 12. Drawn only when the cell has bit 1.

**Command 9** `pos, quad, picture, type`:
- `pos` 1-11 = the view cell; `quad` = (quadrant + party facing) & 3, or 4.
- `picture` = (monster facing - party facing) & 3. 4 (close-up) at `pos` 10 with flag `$10`.
- `type` = slot + 1; negative (drawn as a colour-15 silhouette) with flag bit 0 or 1.
- Before a door (+0xBB50) quadrants 2 and 3 are drawn, after it (+0xBB56) 0, 1 and 4. In the first
  pass a whole-cell record ends the search of that cell. The far cells only get the second pass.
- Module special cases: CLL level 5 draws the record's own facing (no subtraction); MINE levels 5
  and 6 take the picture number from the state word at A6+`$4660`.

**`MON/*` files:** byte 1 low bits = planes (3 or 4). Screen positions `x (words), y, size` at
`+$B8 + (pos-1)*24 + quad*6`, or `+$1C0 + (pos-1)*6` for quadrant 4; `y` = 0 hides. Frames of 14
bytes (`data offset.L, width in words, rows, -, dx in words, dy`) at `+$10 + size*56 + picture*14`,
the close-up at `+2`. Pictures from `+$2C6`: the planes, then the mask. A picture below the view is
cut by clearing the excess rows in the loaded file over five plane-sized stretches (+0xCC4A); in a
3-plane file the fifth is the start of the next picture, which the game keeps damaged.

**Monster files** are loaded by the level routine into two slots (A6+2542, +2546), by number; some
MINE levels take the number from a state word.

**Not established:** when the game sets bit 1 on a monster's cell. In the new-game state it is set
in every Belcoon level, most of Wisdom and Lost Legions level 0 only, so the walker shows no
monsters elsewhere.

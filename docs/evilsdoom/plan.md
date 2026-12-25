# Evil's Doom — plan

Spec: `docs/evilsdoom/amigaaga/data-structure.md`. Status: `docs/evilsdoom/TODO.md`.
Recon 2026-11-21.

## Phase 0 — scaffold

- Done (commit 59b2d29): data at `data/evilsdoom/amigaaga/`; `evilsdoom`
  registered in `src/game-id.ts` and `tools/shared/game-config.ts`.
- Depack layer: every file is RNC1 (`@seer-project/pipeline`
  `decompressRnc1`) except `OMD/PCH.DAT` (CrM2 — `ancient`, or upstream a
  CrM2 decoder). Unpacked cache → `build/cache/evilsdoom/`.

## Phase 1 — dungeon map (walker blocker) · `evilsdoom-map-record`

- Done 2026-11-21: level framing, grid offsets, pose words, cell bits read
  from the module code (data-structure.md § Dungeon state block — framing).
  Left: `evilsdoom-level-lists`, `evilsdoom-stairs`.

Spec § "Dungeon maps". Walk the state block's record framing from the code
that indexes `A6+$455C` (in `PRG/BEL.dat`, raw module, A6 globals; IRA
`-M68020` on the module bytes from `+0x744`, or `amiga-disasm`). Goal: level
count per dungeon, grid offset per level, the meaning of the pre-grid word
lists, bit 7 / low-bit cell codes, party start position.
Oracle: structural (borders, 5 dungeons × pristine saves, sizes summing),
`FAQ` walkthrough + `Guide_*` text files (level descriptions, stairs), the
user's in-game magic map (`M` key). Pitfalls:
`fixed-stride-record-count-unverified.md`, `tracker-prose-is-not-evidence.md`.

## Phase 2 — view slots and wall art · `evilsdoom-view-slots`, `evilsdoom-wal`

- Done 2026-11-21 for walls/floor/ceiling + palette + step mirroring
  (data-structure.md § First-person view — walls). Doors, face decorations and passage pictures
  done 2026-12-25 (§ "doors and decorations"); floor items and objects are left; monsters are drawn (§ Monsters).

Spec § "First-person view". Decode the 14-B descriptor table at
`BEL.dat+0x16834` (and siblings in the other 4 modules), settle plane count
and mask layout, then render `WAL/*.DT0/DT1` and `DOR/*` through it. Then
`EVE/*` decorations (same record shape). Oracle: tiling (descriptors must
cover DT0/DT1 exactly — the Black Crypt `bcdfx` move), mirror symmetry,
the user's screenshots. Palette: CMAP-shaped data in the module or `.chip`
copper list (`COLOR`/`BPLCON3` banks) — find before colouring; greyscale
first. Pitfalls: `one-bitplane-or-equal-stride-reading-renders-plausible-art.md`,
`file-offsets-vs-segment-relative.md`.

## Phase 3 — walker

- Done 2026-11-21: `tools/walker/games-evilsdoom.ts` (`renderCanvas`, 36
  levels), exporter `tools/evilsdoom/amigaaga/export-walker.ts`.

Type-derived → per-cell conversion (existing rule), slot-table composite via
`@seer-project/dungeon` `DrawItem` like Black Crypt.

## Phase 4 — pictures, monsters, UI

`PIC/*` (headerless CMAP+BODY; geometry/codec from the reader), `MON/*`,
`DMD`/`OMD` icon banks, `DUNDAT` panels, intro `INT/*.bin`.

## Phase 5 — audio, text

`MUZ/P60.*` = P60A (reuse hunter's structural decode / libxmp). `OMD/TXT.DAT`
+ `CT/*` text. `DMD/SAMPLES.*.CHIPMOD` sample banks.

## Seer packages

`@seer-project/pipeline` (RNC1), `@seer-project/iff` (ILBM/ANIM; maybe the
PIC chunks), `@seer-project/amiga` (HUNK for `INT.DAT`), `@seer-project/tracker`
(check for P60A), `@seer-project/dungeon`. Upstream candidates: CrM2 decoder,
P60A reader if hunter's isn't upstream yet.

## Routine survey for a browser remake

Offsets are file offsets in `PRG/BEL.dat` unless marked; the other four modules carry the same
code at other addresses. Grade: confirmed = run in a harness; code = read; hyp = role guessed.

| Area | Routine | Role | Grade |
|---|---|---|---|
| start | `OUT +0x32EE`, `+0x390E`, `+0x84C0` | load menu, new game (slot Y), file by number | code |
| state | `+0x1308`, `+0x1326`, `+0xF0D4` | module entry and exit copy, save | code |
| levels | `+0xE3AA`.. | the five per-level pointers | code |
| movement | `+0x9BCE`..`+0x9CC6` | step tests | confirmed (forward), code (others) |
| movement | `+0x91AE`, `+0x9CE0` | turns, art mirror per step | code |
| doors | `+0x4B2C`, `+0x4B4C` | record lookup, open or close | confirmed (lookup), hyp (toggle) |
| passages | `+0x4674`..`+0x4946`, `+0xBDAA` | stairs, drops, teleports, spinners, leaving | code |
| view | `+0xBFF6`, `+0xAB72`, `+0xC55C` | gather, draw list, draw-list interpreter | confirmed (static part) |
| monsters | `+0x2B66`, `+0x61E8` | steps, damage to a monster | hyp |
| characters | A6+`16304`, 214-byte records | party records (`CHAR` file) | hyp |
| random | `LAB_051D` | random number | hyp |
| text | `LAB_0664`, `LAB_0665` | message by number | hyp |
| automap | `+0x3F90`.. | symbol per cell | code |
| combat, items, spells, time, shops and overland | not located | | |

A harness round should start with the monster tick (cell marking, movement), then the
scripted passage actions (`+0x49B0`), then the character record.


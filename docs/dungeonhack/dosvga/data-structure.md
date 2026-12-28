# Dungeon Hack (DreamForge Intertainment / SSI, 1993) — DOS/Windows port

Source data: `data/dungeonhack/dosvga/` (extracted from the CD image at
`data/dungeonhack/dosvga/cdimage/` via bchunk → ISO → ARJ installer). `HACK.BAT`
launches the game: `checksys` (memory check) → `aesop open opening` (intro,
only if `OPEN.RES` present) → `aesop hack phase-one` → `..\maze %1 %2` (a
**separate executable**, run from the `SAVEGAME/` directory) → `aesop hack
phase-two` → loop back to `phase-one`.

## Provenance

Dungeon Hack runs on **AESOP/16**, the bytecode machine and file formats of Eye of the Beholder III. The formats are
described once for both games in `docs/aesop-formats.md` and read by `scripts/aesoplib/`; this page holds what is special to
Dungeon Hack.

> **Correction (2026-12-28):** the first readers were written with other projects' source beside them, and this page quoted
> an AESOP interpreter source whose licence is unclear. Readers and format sections are replaced by our own work from the
> games' programs; the quotations are gone.

Confidence key: **confirmed** (byte-exact structural invariant across the
whole corpus, a clean recognizable render, and/or matched against real
interpreter/tool source), **rendered** (plausible decode, colour or full
resolution not independently verified), **hypothesis** (structurally
plausible, unverified).

---

## 1. Two `AESOP/16` resource containers — confirmed

`HACK.RES` (7,083,229 B, the game proper) and `OPEN.RES` (1,592,336 B, the intro and menu bank, run by
`aesop open opening`) have the layout of `EYE.RES`: `docs/aesop-formats.md` section 1.

| File | `file_size` field | actual size | match | dir blocks | entries | named |
|---|---|---|---|---|---|---|
| `HACK.RES` | 7,083,229 | 7,083,229 | exact | 24 | 2,963 | 2,958 |
| `OPEN.RES` | 1,592,336 | 1,592,336 | exact | 2 | 194 | 189 |

Extractor: `scripts/extract_dungeonhack_res.py` →
`public/assets/dungeonhack/dosvga/data/{hack,open}-resources.json`.

**Tiling check (2026-11-18, fresh parser, header 36 B + every 644 B directory
block + every indexed `12 + data_size` entry):** the bytes covered by no
directory entry equal the header's `lost_space` exactly: `HACK.RES` 45,816 =
45,816, `OPEN.RES` 12,588 = 12,588. So both containers tile completely (a
stronger result than the walker counts above). Contrast EOB3's `EYE.RES`, which
fails the same check (35% uncovered with `lost_space=0`; see
`docs/eotb3/dosvga/data-structure.md`, sections 1 to 7). No `ITEMTYPE.DAT` exists in
`data/dungeonhack`; the EOB3 doc's claim that its format applies here was wrong
and has been retracted.

### 1.1 `HACK.TBL` / `OPEN.TBL` — confirmed, redundant directory cache

A sidecar pair not present for EOB3. Byte-exact identical to the flat
concatenation of every directory block's `entry_header_index[128]` array (in
block order), plus a fixed 9-`u32` (36-byte) all-zero trailer:

| File | total `u32` slots | nonzero (matches entry count) | trailing zero pad |
|---|---|---|---|
| `HACK.TBL` | 3,081 = 24×128 + 9 | 2,963 | 118 |
| `OPEN.TBL` | 265 = 2×128 + 9 | 194 | 71 |

**Confirmed two ways**: (1) every nonzero `u32` in each `.TBL` matches an
`EntryHeader` file offset from independently walking the corresponding
`.RES`'s directory-block chain, position-for-position, zero mismatches; (2)
DAESOP's own `readme.txt` documents a `/create_tbl` command with the note
*"create a TBL file for the specified RES file (the 'Dungeon Hack' engine
needs TBL files)"* — direct confirmation this is a flat-index **read
optimization Dungeon Hack's own loader requires** (skip walking the linked
directory-block chain at startup), not unique or derivable-only-from-TBL
content. No extractor needed — it carries no information `aesoplib/res.py` doesn't
already recover from the `.RES` file itself, so it isn't a distinct asset
format, just documented here for completeness.

---

## 2. Resource classification — reused + extended from EOB3

`scripts/dungeonhacklib/classify.py` reuses every one of EOB3's structural
checks (`aesoplib/classify.py`'s dictionary/palette/string/map32x32/pcm_sound/
iff_cue detectors, imported directly) and adds two new ones, at higher
priority than the sound/unknown fallback (see §2.5 for why priority order
matters here specifically):

| Type | `HACK.RES` | `OPEN.RES` | Confidence |
|---|---|---|---|
| `string` | 1,128 | 78 | confirmed (§2.1) |
| `sop_dict` | 675 | 39 | confirmed (inherited from EOB3, unchanged mechanism) |
| `old_format_bitmap` | 632 | 15 | confirmed (§3) |
| `unknown` (SOP class objects) | 334 | 17 | confirmed (§2.6) |
| `pcm_sound` | 144 | 34 | rendered (§2.4 — sample rate not independently confirmed for DH) |
| `palette` | 47 | 3 | confirmed (§4) |
| `resource_font` | 3 | 1 | confirmed (§5) |
| `iff_cue` | 0 | 7 | confirmed as **music**, not dialogue cues (§2.7) |

### 2.1 Strings — confirmed

Same `"S:<text>\0"` convention as EOB3, unchanged. `"map border top"` etc.
resources hold literal CP437 box-drawing characters (`\xc9\xcd\xcd...`) —
ASCII-art UI borders, not just plain prose text.

Extractor output: `data/{hack,open}-strings.json`.

### 2.2 `sop_dict` — inherited, unchanged

AESOP dictionary blobs (special tables 0–4, `<name>.IMPT`/`.EXPT`), same
bucket/mechanism as EOB3 §1.4. Not re-verified in detail this pass beyond
confirming the container parses cleanly (§1) — no reason to expect a
different mechanism since it's the same container format.

### 2.3 `palette` — see §4.

### 2.4 `pcm_sound` — rendered, sample rate not independently confirmed for DH

Same rule as EOB3's sounds. Written as 8-bit unsigned mono at 8000 Hz, which is EOB3's rate; Dungeon Hack's own rate has not
been looked for in its program, and the extractor's JSON says so (`pcm_u8_mono_8000hz_hypothesis`).

### 2.5 `old_format_bitmap` vs `pcm_sound` — classifier ordering matters here

EOB3 never embeds an "old format" bitmap (see §3) directly in its own
`EYE.RES` — every bitmap resource there uses the "1.10" VFX shape format
instead, confirmed this pass by checking EOB3's own `pcm_sound`/`unknown`
buckets for old-format-bitmap-shaped false positives (found **zero** across
both). Dungeon Hack is different: `old_format_bitmap` **is** used directly
in the main container, and several of those resources (e.g. "Floor Deco 08",
"Portrait 2", "Door-12") coincidentally pass EOB3's `looks_like_pcm_sound`
byte-histogram heuristic too (varied graphics bytes can look bell-curved).
`dungeonhacklib/classify.py` checks `looks_like_old_format_bitmap` (a strict
full-decode structural check — every declared sub-bitmap must have an
in-bounds offset, plausible dimensions, and decode without error) **before**
the sound heuristic; without this ordering fix, `pcm_sound` over-counts by
4/148 (HACK.RES) and 1/35 (OPEN.RES), and `unknown` by hundreds.

### 2.6 `unknown` (334 in `HACK.RES`, 17 in `OPEN.RES`) — SOP class objects, confirmed

Same conclusion as EOB3 §9.5: this bucket is the game's AESOP bytecode
class hierarchy (monster types, item types, spell classes, dungeon-feature
classes, unique artifacts), not overlooked asset data — e.g. `"kernel"`,
`"dungeon"`, `"camp"`, `"cgen"`, `"PC"`, `"NPC"`, `"phase-one"`/`"phase-two"`
(matching `HACK.BAT`'s own `aesop hack phase-one`/`phase-two` calls
literally), and hundreds of AD&D-canon item/monster/spell names (`"long
sword"`, `"bugbear"`, `"fireball"`, `"gauntlets of fire giant strength"`,
`"mordenkainen's sword"`). **Independently corroborated** by
`ADDITIONAL_DH_RUNTIME_FUNCTIONS.TXT`, a community catalogue of AESOP
runtime functions specific to Dungeon Hack, each annotated with which named
resource calls it (e.g. `load_level_map`/`load_visibility`/`seed_random`
called from `dungeon`; `refresh_main_text_window` called from `kernel,
camp`) — every resource name that document cites as a bytecode caller is
one of this bucket's `unknown`-classified names, confirming the bucket is
exactly the code side of the engine. In `OPEN.RES`, this same bucket
includes `"opening"` — the literal object name `HACK.BAT` invokes
(`aesop open opening`).

### 2.7 `iff_cue` in `OPEN.RES` — confirmed as music, refining EOB3's guess

Same `FORM....XDIR` EA-IFF-85 wrapper EOB3 found in `EYE.RES` (66 resources
there, left as "likely dialogue/outtake cue bundles" — unresolved). Here all
7 instances are explicitly named `"Music Scene One Adlib"`, `"Music Scene
One Roland"`, `"Music Scene One Pc"`, `"Music Scene Two Adlib/Pc"`, `"Music
Scene Two Roland"`, `"Music End Adlib/Pc"`, `"Music End Roland"` — i.e. this
wrapper is a **generic Miles AIL music/sequence container** reused across
device targets (Adlib/Roland MT-32/PC speaker), not something specific to
dialogue. Still not decoded (inner `CAT ` chunk payload) — playback data,
same "out of scope, not renderable/playable asset content" treatment as
EOB3's GFF `*SEQ` tags.

---

## 3. "Old format" row/span RLE bitmaps — confirmed, used directly (not GFF-wrapped)

Dungeon Hack has no `.GFF` files: every screen, sprite, wall set and decoration is a picture list
(`docs/aesop-formats.md` section 3) directly in `HACK.RES` (632 of 2,963 resources) or `OPEN.RES` (15 of 194). The
positions in a list are 32-bit; "Drawbridge" (130,544 bytes) needs that.

### 3.2 Screen vs. sprite classification

No on-disk flag distinguishes a full-screen backdrop from a transparent
sprite; this pass uses "does any sub-bitmap measure exactly 320×200" as the
split (11/632 `HACK.RES` resources qualify, e.g. `"Main Screen"`,
`"Drawbridge"`, `"Generating"`, `"Customize Screen"`; 11/15 in `OPEN.RES`).
Screens are rendered opaque; everything else treats palette index 0 as
transparent (standard sprite convention, matches how EOB3's own VFX shapes
handle background).

### 3.3 Colour resolution — same DAC-region mechanism as EOB3, with its own regions

As in EOB3 the scripts load palettes into a few regions of the 256 colours (`docs/eotb3/dosvga/data-structure.md` section
4.2). The regions are Dungeon Hack's own.

**Measured** from the pictures and the palette resources, not read from the program:

| Region | Measured pixel range | Matching palette resource(s) | Width |
|---|---|---|---|
| fixed | 1–224 | `"Fixed palette"` | 225 |
| sel | 225–239 | `"Sel-0"`..`"Sel-13"` (14 candidates) | 14 |
| wall | 240–255 | `"wall/floor palette 00"`..`"20"` (21 candidates) | 16 |

Corpus-wide classification of all 632 `HACK.RES` `old_format_bitmap`
resources by their own nonzero pixel-index range (analogous to EOB3 §4.2's
per-resource pixel-range check):

| Bucket | Count | Resolution |
|---|---|---|
| `fixed` (≥98% of nonzero pixels in 1–224) | 535 | **confirmed, real colour** — unambiguous single `"Fixed palette"` resource |
| `wall`-dominant (≥90% in 240–255) | 41 | rendered greyscale — 21 same-shaped candidate palettes, no name/index correlation found to pick one |
| `sel`-dominant (≥90% in 225–239) | 11 | rendered greyscale — likely a time-multiplexed UI highlight/shimmer cycle (`"Floor-N"`/`"Ground-N"` names), which of 14 phases applies not resolved |
| `mixed` (spans 2+ regions) | 44 | rendered greyscale — composite screens needing simultaneous multi-palette compositing, not attempted |
| `empty` (no nonzero pixels) | 1 | n/a (`"Shadow"`) |

**Verification for the resolved 535/632 (85%)**: rendered output is
unambiguous — the `"Main Screen"` title card (`"DUNGEON HACK"` logo, full
AD&D/TSR/SSI copyright text, `"Forgotten Realms"` banner, all legible),
`"Char_gen"` (a `"Create Character"` UI screen with class/race/sex/alignment
buttons), and a batch atlas of ~400 fully-recognizable, correctly-coloured
monster/item/UI sprites (cobras, minotaurs, gargoyles, fire elementals,
ghosts, dark knights, wizards in full canon colouring) — see
`public/assets/dungeonhack/dosvga/screens/hack-Main_Screen.png`,
`screens/hack-Char_gen-00.png`, `sprites/dh-hack/batch-000.png`.

`OPEN.RES` has no single named `"Fixed palette"` — it uses full 256-colour
per-scene palettes instead (`"Scene One Palette"`, `"Scene Two Palette"`,
`"Ending Palette"`, each 3,610 B = same 26+14×256 layout as §4). The
extractor falls back to the largest available (`"Scene One Palette"`) for
every screen, **unverified per-screen** (no cross-reference exists to say
which of the 11 screen resources wants which scene palette) — but spot
checks render correctly regardless: `"DreamForge"` frame 15 is the
unmistakable, fully-coloured DreamForge Intertainment Inc. developer-logo
splash (orange/navy), and `"Mage"` frame 5 shows a fully-coloured fairy/pixie
character floating cross-legged. Flagged **rendered**, not confirmed, for
the screens that don't independently corroborate the guess.

Extractor: `scripts/extract_dungeonhack_res.py` (`extract_bitmaps`), region
logic in `scripts/dungeonhacklib/oldbitmap.py`. Output:
`screens/{hack,open}-<name>[-NN].png`,
`sprites/dh-{hack,open}/batch-NNN.{png,json}`,
`data/{hack,open}-bitmap-regions.json` (per-resource region + pixel range).

---

## 4. Palette resources

`docs/aesop-formats.md` section 7: the colours, then eleven brightness tables with one byte a colour. In "Main Base Palette"
table 0 is one dark colour throughout and table 10 is almost the plain numbering, so the tables run from dark to bright. The
extractor writes only the colours, to `palettes/{hack,open}-<name>.json`.

---

## 5. `resource_font`

`docs/aesop-formats.md` section 5: "8x8 font", "6x8 font" and "Ornate font" in `HACK.RES`, "Font" in `OPEN.RES`; EOB3's
fonts of the same names have the format too. Drawn as `sprites/dh-hack-font-*.png` and `sprites/dh-open-font-*.png`.

---

## 6. `MAZE.EXE` — confirmed: the standalone procedural dungeon generator

**Fully identified, no deep disassembly needed** — `strings` on the binary
alone settles it:

```
Random Dungeon Generator v1.0/386  Event Horizon Software Inc.
Seed=%08lX Settings=
SEED.TXT
FREQ_MONSTERS  FREQ_TREASURE  FREQ_ILLUSIONARY_WALLS  FREQ_FOOD
FREQ_KEYS  FREQ_TRAPS  FREQ_PITS  HINT_SHEET_FREQ
ZONES_ON  WATER_ON  MULTI_LEVEL_PUZZLES_ON
settings.dat  ITEMS.DAT  FEA%02d.DAT  LEVELS.DAT
```

`MAZE.EXE` (a separate Borland C++-compiled, `.386`-suffixed executable —
plausibly using a DOS extender for the generation algorithm's memory needs,
consistent with `HACK.BAT`'s `checksys 56 640` memory check and running it
as a *swapped-out* separate process rather than a function AESOP.EXE calls
in-process) is **"Random Dungeon Generator v1.0/386" by Event Horizon
Software Inc.** — a credited sub-contractor distinct from DreamForge
Intertainment, confirming Dungeon Hack's famous procedurally-generated
dungeons are built by a wholly separate tool, not AESOP bytecode. It:

1. Reads `SETTINGS.DAT` for frequency/difficulty knobs (monster/treasure/
   trap/pit/key density, illusionary-wall frequency, zones/water/multi-level
   puzzles on/off) — these are almost certainly the "Set to Easy/Moderate/
   Hard" difficulty presets referenced by `HACK.RES`'s own string resources
   (`"Set To Easy"`/`"Set To Moderate"`/`"Set To Hard"`, visible in
   `sprites/dh-hack/batch-000.png`'s UI banner row).
2. Seeds a PRNG (`seed_random`, `SEED.TXT`, `Seed=%08lX` banner) and
   generates a level.
3. Writes `LEVELS.DAT` (the generated maze), `FEA%02d.DAT` (per-level
   feature records), `ITEMS.DAT` (placed items) into the working directory
   — `HACK.BAT` runs it from inside `SAVEGAME/`, so these are per-save
   session state, not shipped assets (matches
   `game-re-lessons/save-file-not-asset.md` — none of these files exist in
   the shipped `SAVEGAME/` snapshot, confirming they're session-generated,
   not present pre-first-launch).

**Cross-confirmed against `HACK.RES`'s own content**: `MAZE.EXE`'s embedded
dungeon-feature name table (`"current door"`, `"door frame button"`,
`"illusionary wall"`, `"regular button"`, `"hidden button"`, `"current
lever"`, `"gem hole"`, `"solid wall"`, `"spike trap"`, `"floor pit"`,
`"ceiling pit"`, `"magical teleporter"`, `"current arch"`/`"window"`/
`"pillar"`/`"shelf"`, `"floor decoration"`, ...) matches **1:1** against
`HACK.RES`'s own `unknown`-classified (SOP class object) resource names
(§2.6) — i.e. the generator places features by these exact type names, and
`AESOP.EXE`'s `"dungeon"` class instantiates the matching SOP class object
by name when loading `FEA%02d.DAT`/`LEVELS.DAT`. This confirms the overall
two-process architecture (`ADDITIONAL_DH_RUNTIME_FUNCTIONS.TXT`'s
`load_level_map`/`get_feature_record`/`open_feature_file` functions, called
from the `"dungeon"` class, are the AESOP-side consumers of exactly these
files) without needing to disassemble the generation algorithm itself.

**Not attempted this pass** (genuinely out of scope for an asset-extraction
pipeline): the maze generation algorithm's internals, `SETTINGS.DAT`'s exact
byte layout, `LEVELS.DAT`/`FEA*.DAT`/`ITEMS.DAT`'s record formats — all
session-generated data with no fixed shipped instance to decode against.

---

## 7. `CHECKSYS.EXE` / `SOUND.EXE` / `NEWSCORE.EXE` — utility binaries, not decoded

`CHECKSYS.EXE` (memory checker, invoked by `HACK.BAT`), `SOUND.EXE` (sound
config utility, run standalone per `README.TXT`), `SAVEGAME/NEWSCORE.EXE`
(high-score utility, matching `SAVEGAME/HISCORE.DAT`/`HISCORE.DEF`) are
auxiliary tools, not game-data containers — not investigated this pass, no
asset content expected.

---

## 9. Walker: native view code, MAZE.EXE harness, generated-maze formats (2026-11-21)

> **Correction (2026-11-21):** §6 and `dungeonhack-maze-exe-algorithm` said MAZE.EXE's output was
> "session-generated, no fixed instance to decode against" and left it out of scope. The generator
> is run as-is instead of reimplemented: `scripts/dungeonhacklib/mazeemu.py` is a Unicorn
> real-mode harness (CPU core only, analogous to the musashi harnesses) with a thin INT 21h shim
> that executes the game's own `MAZE.EXE` headlessly. **Confirmed** for determinism: the same
> `SETTINGS.DAT` seed gives identical output; 4 jobs (shipped seed `0x000156E0`, seeds 1-3) x 25
> levels each produce 25 `LEVELS` maps + 25 `FEA` files. Traps hit (documented in the harness):
> the IDTR limit must be set for INT hooks to fire; Borland `fopen("w")` probes with AH=43h and
> creates only on AX=2 (ENOENT); file handles must be reused lowest-free-first or handle >= 20 fails.
> `scripts/run_dungeonhack_maze.py` -> `build/cache/dungeonhack/maze/<name>/`.

**Native view code (AESOP.EXE, seg 0f36), all ported to `tools/dungeonhack/engine.ts` and
checked against the real x86 under Unicorn** (`scripts/verify_dungeonhack_natives.py` ->
`tools/walker/__tests__/dungeonhack-natives-fixture.json`; vitest `games-dungeonhack.test.ts`):
`init_viewspace` 0f36:040f (120/120), `build_clipping` 0f36:05f4 (150/150, incl. the lvlvis side
effect), `draw_walls` 0f36:0785 blit sequence x,y,flip,shape (200/200), `step_X/step_Y` 0f36:0006/00d0
(400/400), R250 `seed_random` 0a4f:0f87 / `rnd` 0a4f:107c (5 seeds x 300 draws). **Confirmed**.
Null controls (reversed step table, wrong seed) diverge. Tables are read from the AESOP.EXE data
segment (DGROUP 0x1ABF; EXE header 0x1600) by `scripts/extract_dungeonhack_walker.py`.

- Windows: page 0 visible, page 1 staging; subwindows share the parent buffer; the view pane is
  (138,13) 176x120. Draw coordinates (native `draw_walls` and bytecode `draw_bitmap`) are absolute
  page coordinates clipped to the pane.
- DAC regions: first_color = [0,0xF0,0xE0,0xE0,0x10]; fixed palette 204 is 225 colours; wall palette
  = region 1 (0xF0), floor = region 2 (0xE0), selected by the kernel's wallpal/floorpal. This
  resolves the dungeon-art half of `dungeonhack-wall-sel-palette-resolution`.
- Collision: `dungeon.impedance` (msg 244) < 0 blocks; -2 marks stairs. Level entry = first FEA record
  (type 0: x, y, facing); level 1 of the shipped seed starts at (3,26) beside the up stairs (3,27).
- Level load = the game's own `load level` bytecode with helper objects 2003 (tables), 2004, 2005 (magic)
  created as phase two / `enter game` do. Not wired: ~25 runtime fns are stubbed to 0 and counted
  (`engine.stubbed`).

**Hypotheses (not confirmed):** (a) per-level wall/floor themes come from `randomize graphics` using
our R250 seeded with the maze seed -- the real game seeds from the clock; (b) `step_FDIR` turn table
(mtype 1/3) unverified at AESOP.EXE image 0xf4fa; (c) `randomize_array` permutation semantics guessed;
(d) arrival pose on levels > 1 = open cell beside the previous level's down stairs;
(e) only door `notify` timers are pumped; NPC/spell timers are not (they hit the VM step limit
when delivered synchronously).

## Still open

| Item | Status | Notes |
|---|---|---|
| `old_format_bitmap` wall/sel region colour resolution — 97/632 (15%) | rendered (greyscale) | §3.3 — DAC mechanism and windows confirmed; no name/index cross-reference found to pick 1-of-21 wall/floor palettes or 1-of-14 Sel palettes per resource. Needs a bytecode trace of `set_palette` call sites (376+ SOP code objects, out of scope this pass — same boundary EOB3 drew around its own bytecode). |
| `OPEN.RES` screen→scene-palette assignment | rendered, spot-verified not exhaustive | §3.3 — no `"Fixed palette"` in `OPEN.RES`; falls back to `"Scene One Palette"` for every screen. Spot checks (DreamForge logo, Mage) render correctly; not checked resource-by-resource. |
| `pcm_sound` sample rate for Dungeon Hack's own build | hypothesis (8000 Hz) | §2.4 — EOB3's rate; Dungeon Hack's program was not looked at for it. |
| `iff_cue` (`OPEN.RES`, 7 music resources) inner `CAT ` payload | not decoded | §2.7 — confirmed these are Adlib/Roland/PC music variants (not dialogue, correcting EOB3's guess), but the sequence data itself isn't decoded — playback data, same scope boundary as EOB3's GFF `*SEQ` tags. |
| `MAZE.EXE`'s generation algorithm, `SETTINGS.DAT`/`LEVELS.DAT`/`FEA*.DAT`/`ITEMS.DAT` record formats | not attempted | §6 — session-generated data, no fixed shipped instance; out of scope for an asset-extraction pipeline. |
| AESOP bytecode (SOP class objects) | not attempted | §2.6 — same boundary as EOB3; DAESOP's disassembler already covers this ground for anyone who wants to go further. |
| `sop_dict` bucket re-verification | inherited, not re-checked | §2.2 — assumed identical mechanism to EOB3 on the strength of the identical container format; not independently re-derived. |

---

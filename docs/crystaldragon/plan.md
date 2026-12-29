# Crystal Dragon (Amiga) — plan

Spec: `docs/crystaldragon/amiga/data-structure.md`. Open work:
`docs/crystaldragon/TODO.md`. This file holds the order of work and never
restates format detail.

Retail files live at `data/crystaldragon/amiga/` (WHDLoad install; game
files under its `data/` subfolder).

## Phase 0 — scaffold

- Done: data at `data/crystaldragon/amiga/` (commit 59b2d29; extractors read
  its `data/` subfolder); `crystaldragon` registered in `src/game-id.ts` and
  `tools/shared/game-config.ts`.
- Shared lib: `scripts/cdlib/` (Python, created) follows the `scripts/bclib/`
  pattern. Planar decode goes through `@seer-project/gfx` /
  `tools/shared/amiga-planar.ts`.

## Phase 1 — container codecs (everything depends on this)

1. **`SF` decoder — done** (commit 867d6ce): `scripts/cdlib/sf.py`, 31/31
   exact with 0 bytes left over (`scripts/cdlib/test_sf.py`);
   `scripts/extract_cd_sf.py` dumps every `SF` file to
   `build/cache/crystaldragon/`.
2. **`SA` done (2026-11-21)**: emulated `Unpack` under musashi (`tools/crystaldragon/amiga/emu/`), then
   ported to `tools/crystaldragon/amiga/codec.ts` — 86/86 byte-exact. `SP`/`SC` still open (`cd-sp-codec`).
   Original plan text: Run
   `Crystal_Dragon` hunk 0 `+0x0004` (`Unpack`) under musashi. Reuse the
   `tools/bcdft_decompress/` harness pattern (C + musashi) or
   `scripts/m68k_emu.py`. Load hunk 0 at its base, workspace at `$70E`; inputs
   a0=src, a1=dst, d0=size, d1=palette dest. Validate with byte-exact output
   size per frame header, then render greyscale. Medium. Escalate to
   re-codebreaker only if the emulated routine itself misbehaves (2+ distinct
   failures in paths-tried).
3. **`SQ`** (`cd-sq-codec`): same emulator run. It is small (`+0x746…+0x810`).
   Identify audio vs. data afterwards.

Pitfalls: `compressed-stream-start-offset.md` (the SF payload is shifted 10
bytes before the backward read), `file-offsets-vs-segment-relative.md` (hunk 0
code starts at file `+0x24`), `check-that-cannot-fail-is-not-evidence.md`.

## Phase 2 — palette

Done 2026-11-21 for the dungeon view (`A5+500`); colours 12-15 open (`cd-palette-12-15`).


`cd-palette`: the `SC` path carries a palette, but no `SC` file ships. Find
the dungeon palette in the exe or in the level tail (grep for 32-word 12-bit
tables) or in an overlay. Oracle: public Amiga screenshots of Crystal Dragon
(MobyGames, Hall of Light), compared by colour set.

## Phase 3 — maps (walker question 1)

`cd-map-grid`: pin the grid geometry from the code. Find the `MULU` by a
stored width in the move/view routines that index `$3140`+8·(y·W+x), and say
which header word holds W. Then decode cell `word0` type/flags and words 1–3.
Oracles: the 23 levels' structural closure (solid border, paired door cells,
stairs linking level N↔N+1 at matching coordinates) and the `Solution`
walkthrough. Agent: `amiga-disasm` on `Crystal_Dragon`.

## Phase 4 — view renderer and cell rules

Done 2026-12-25 and checked against the game's own routines: `amiga/scene.ts`, `amiga/movement.ts`,
walker `tools/walker/games-crystaldragon.ts`.

## Phase 5 — the rest

Monster sets (`cd-monster-sets`), SFX `88`–`91` plus music `12`
(`cd-audio`), overlays `0a`/`c0` (`cd-overlays`), and the 32-byte record
lists in the level file (`cd-level-objects`).

## seer packages

- `@seer-project/gfx` for planar decode, `@seer-project/amiga` for HUNK parsing.
- Upstream candidate: none yet. The `S?` codecs look private to this engine.

## Routine survey for a browser remake

Addresses are hunk-0 offsets in `Crystal_Dragon` (A5 = `+0x229E4`). Grade: confirmed = run in a
harness and ported; code = read in the disassembly; hyp = role guessed from a partial read.

| Area | Routine | Role | Grade |
|---|---|---|---|
| start | `+0x3172`..`+0x3270` | new game from file `c4`, level load, facing | code |
| files | `+0x388A`, `+0x4124`, `+0x3D2E` | file name from id, set loader, level block copy | code |
| codecs | `+0x0004`, `+0x0746` | `Unpack` (`SA`/`SF` done), `SQ` | confirmed / not traced |
| view | `+0x1DFE0`, `+0x1E0B4`, `+0x1E172`, `+0x1E584` | view set-up, view cells, painter, walls | confirmed |
| view | `+0x1F7AC`, `+0x1F968`, `+0x1FFC8`, `+0x20260` | face draw, absolute face, wall decorations, doors | confirmed |
| view | `+0x1FAA0`..`+0x1FF7A`, `+0x13BF6` | floor items | confirmed |
| view | `+0x20720`..`+0x2109C`, `+0x2018E` | monsters, alcove items | code (role only) |
| blit | `+0x12FE2`, `+0x1307C`, `+0x14290`, `+0x142D4`, `+0x14384` | blitters and slot put | confirmed through the view |
| movement | `+0x0E9AE`..`+0x0F954` (commit `+0x0F94E`, bump `+0x0F7D4`) | step, turn, strafe, cell rules | confirmed (cell rules) |
| movement | `+0x146C8` | cell lookup with redirect | confirmed |
| passages | `+0x0EB28`, `+0x0EC3E` | stairs, level change | confirmed outcome / code |
| triggers | `+0x103AE`, `+0x0DD08`, `+0x0DBF8`, `+0x10456`..`+0x10A74` | plate, button, lock press; action interpreter | confirmed |
| ticks | `+0x1D8CE`..`+0x1DA34`, `+0x1DBC4`..`+0x1DFBE` | door movement, delayed actions | confirmed |
| triggers | `+0x10B0C`, `+0x1AF8E`, `+0x1C43E` | other callers (items, alcoves) | code (roles only) |
| damage | `+0x4F02`, `LAB_1159` | party loops reached from traps | hyp |
| automap | `+0xC19A` | area bounds | code |
| sound | `+0x29CDA` | sound call | code |
| random | `1900(A5)` * `0x4B` | random word | code |
| combat, items, character record, spells, time | not located | | |

Next harness round: monsters and alcove items in the view, then the character record and combat.


# Liberation: Captive II — plan

Spec: [`cd32/data-structure.md`](cd32/data-structure.md). Open items:
[`TODO.md`](TODO.md). This file only orders the work.

## Step 0 — scaffold
- Done (commit 59b2d29): files at `data/liberation/cd32/` (game files under
  `data/`), already a plain file tree (WHDLoad install) — no disk-image
  extraction needed; `liberation` / `cd32` registered in `src/game-id.ts` and
  `tools/shared/game-config.ts`.

## Phase 1 — generators → map grid (the walker blocker)
The world is not stored; `CityGen`/`BuildingGen`/`PlotGen` build it from
`(world, zone[, building])`. Spec § "1. How is the map stored?".
1. **Emulate, don't re-implement.** Each generator is a small 68020 HUNK
   (11–23 KB code, BSS only) entered with A0 = a parameter block. Load it
   into the musashi harness (`tools/bcdft_decompress/` pattern, or
   `scripts/m68k_emu.py`), stub `OpenLibrary` (CityGen opens `dos.library`
   for nothing visible) and the param block (`+0/+2` world/zone, `+12` 12 KB
   grid buffer, `+16/+20/+24/+28` tables, `+1066..1072` state), run, dump the
   three 4 KB planes. Oracle: determinism (same seed ⇒ byte-identical
   output), plus the manual's zone layout and later the user's in-game map.
2. **Decode the three planes** from the generator's writes + the main exe's
   movement/render reads (`captiveII` uses `(12,A0)` grid via `0x1D96(A5)`
   tables). Answer per-cell vs shared-edge vs type-derived walls.
3. Same for **BuildingGen** (interiors written into the same buffer, variable
   row width, multiple floors).
4. Trace where the 14-bit `world` value at `A5+0x626C` is first set
   (new-game path) — fixed level list or random seed.
Agent: `amiga-disasm` for the traces; `game-re` owns the harness.
Pitfalls: `seeded-prng-stable-not-random.md`,
`walker-movement-rule-must-port-games-move-routine.md`,
`ira-label-name-is-not-a-literal-address.md`,
`file-offsets-vs-segment-relative.md` (CODE body = file `+0x2C`).

## Phase 2 — wall art (`AmSp` / `.VGM`)
Container is solved structurally (spec § `AmSp`). Remaining: the 16-colour
palette(s) for 4-plane art and the slot table mapping the 152 pieces to
view positions (render routine reached from the VGM loader at
`captiveII +0x250D6`/`+0x251DE`). Oracle: composite view must tile
seamlessly; user screenshot for colour.

## Phase 3 — vector objects (`FORM O3DG`)
Indoor objects are on screen (2026-12-25) by running the game's code and
libraries offline and layering the result (data-structure.md "Vector objects
indoors"). What follows is the decode an own renderer would need; only the
EXVL record size is established.
Decode `EXVL`/`PLST`/`VSPR`/`VFTX` against `vector.library`/`tridee.library`
(small, self-contained). Oracle: closed meshes, symmetric droids/people,
`.x3d` single-object files as test cases.

## Phase 4 — the rest
`ImgA` UI banks, `.FNT`, 8SVX audio (standard), RNC2 `.asp`/`.sty` ANIM
(low priority), text macro language (PlotGen-driven).

## Seer packages
`@seer-project/iff` (O3DG/8SVX/ANIM chunk walk), `@seer-project/gfx`
(planar decode), `@seer-project/amiga` (HUNK). An RNC2 codec would be an
upstream candidate if `@seer-project/*` lacks one (ancient has it).

## Remake survey (2026-12-25): where captiveII's routines are

CODE offsets of `captiveII` (file = `0x2C` + offset). A starting map for a
harness round, not a decode. Grades: **confirmed** = run against our port;
**code** = read from the disassembly or call structure; **hyp** = inferred
from one reference or a string's presence. IRA listings (gitignored):
`data/liberation/cd32/asm/`.

| Area | Addresses | Role | Grade |
|------|-----------|------|-------|
| Start | `+0x0` -> `+0x8E` -> `+0x2270C` | start-up and new game | code |
| Main loop | `+0x22D2A` (returns at `+0x22EBA`) | one pass calls, among others, `+0x22EFA`, `+0x230BC`, `+0x526A`, `+0x1A3E0`, `+0x10C40` | code |
| Key dispatch | `+0x28CB0` (from `+0x288CA`/`+0x289DE`) | party commands | confirmed (movement keys) |
| Party movement | `+0x29806` city, `+0x29492` indoors, `+0x28FD8` falls | steps, stairs, drops | confirmed |
| Party tick | `+0x286F8` (via `+0x28F08` per droid) | per-droid movement state, falls | code |
| Buildings | `+0x526A`, `+0x5534`, `+0x5918`; exit `+0x5364` | entering and leaving | entry confirmed, exit code |
| Doors | `+0x3587E`, `+0x35956..`, `+0x35A90`, `+0x230D6`; locked list at `(7642)` | open, lock check, animation | code |
| Droid data | 4 records of 456 bytes at `(14874,A5)`; touched by `+0x101FE`, `+0x100C8`, `+0x5534`, `+0x5BC6`, `+0x29786`, `+0x22AAC` | the party's droids | code (which fields is open) |
| Damage | `+0x4B62` (on falls and from `+0x238F6`), string reference in `+0xD3C2` | damage to droids | hyp |
| Entities | lists `(2854)`/`(2880)` walked by `+0x2327A`; type jump table `+0x232C2` -> `+0x23382` and others | people, droids, projectiles | code (types unnamed) |
| Entity movement and AI | `+0x23F58`, `+0x238F6`, `+0x2447E`, `+0x245B8`, `+0x282DA` | walking and collision of non-party objects | code |
| Effects | `+0x40A2` (called with a cell) | positional sound | hyp |
| Messages | `+0x29718` (message id in D2), text files loaded at `+0x6116` (dossier), `+0x631E`/`+0x72A6` (object text) | text | code |
| Generators | `+0x22B54` CityGen, `+0x22C10` PlotGen (mission generation), `+0x5918` BuildingGen | world and missions | CityGen/BuildingGen confirmed by running; PlotGen code |
| Room content | `+0x24EE2` (by building type `(8616)`), `+0x2A546` | loads the bank, bar, shop, police, droid and monster `.x3g` sets | code |
| Shops, rooms' behaviour | `+0x4744`, `+0x49CE` read `(8616)` | per building type | hyp |
| Vector objects | `+0x1C6AC` opens `vector.library`; handlers `+0x27C5C`, `+0x267B8..` | 3D objects | code |
| Save/restore | `+0xE76`/`+0xF14` move `(11402)` | game state record | hyp |

Not located: the game clock, experience, money and shop transactions, weapon
fire and hit resolution, mission completion. The text is mostly in separate
files, so string references find little; the next round should start from
writes to the droid records under the harness.

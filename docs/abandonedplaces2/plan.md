# Abandoned Places 2 (Amiga) — plan

Spec: `docs/abandonedplaces2/amiga/data-structure.md`. Open work: `docs/abandonedplaces2/TODO.md`.
The container and packer are shared with AP1 (spec: `docs/abandonedplaces/amiga/data-structure.md`
§2–§3). The shared unpacker is done (`tools/shared/artgame-kernel.ts`, commit 09a59a1).

## Phase 0 — scaffold (done)
- `abandonedplaces2` / `amiga` registered in `src/game-id.ts` and
  `tools/shared/game-config.ts`; data at `data/abandonedplaces2/amiga/` (commit 59b2d29).

## Phase 1 — unpack (trivial once the AP1 tool lands)
- Done (commit 09a59a1, `tools/abandonedplaces/unpack.ts`): parse `ap2.dir` (5 sections;
  sections 0–3 map to `ap2.000`–`.003`) and unpack all 617 records (593 distinct names). Oracle: 262/262 checksum + consumption, 4/4 section-end = file size.

## Phase 2 — palettes (easy)
- `set_NN.clr` / `*.clr` = 32 × 12-bit words. Pair each tileset with its set's
  palette. Oracle: screenshots; colours on `pic_NN.bpl` should look natural.

## Phase 3 — tileset triplets → atlases (easy-medium; self-describing)
- Done (commit 09a59a1, `tools/abandonedplaces2/amiga/export-tilesets.ts`): `.bpl` with
  `.def` geometry, colour planes then a trailing mask plane (mask-last confirmed; flags bit 0
  marks masked records), 1,962/1,962 invariant — supersedes the recon's 1,476/1,520
  (spec §5). Pitfall:
  `fixed-stride-record-count-unverified.md` does not apply, because sizes come from
  the records. But check for a stored-plane-order surprise: render greyscale first.

## Phase 4 — dungeon levels + walker (medium)
- Decode the `dng_NN.dat` cell bytes 0–4 and the eight trailing blocks (spec §3) from
  `main`'s level loader (`amiga-disasm`, HUNK). Wall model = type-derived (byte 5 bit 0);
  convert to per-cell faces on import. Find the slot destination table in `main` and
  build a slot-table walker (`@seer-project/dungeon` DrawItem composite, as Black
  Crypt does).

## Phase 5 — monsters/objects/items/text/audio
- `mon_NN`/`obj_NN` use the same triplet grammar. `item.dat`/`itemdesc.dat` tables.
  Text files are plain. Audio = ProTracker `M.K.` + TFMX.

## seer packages
- `@seer-project/amiga` (HUNK), `@seer-project/gfx` (planar), `@seer-project/tracker` (MOD).

## Status 2026-12-25
The dungeon view and the movement test are ported and checked against the game's own routines
(spec § 6); stairs and floor pits are followed in the walker. Older Phase 4/5 notes above are done as far
as drawing goes.

## Executable survey for a remake harness

Unpacked `main`, hunk offsets (= file offset - 0x20). Grades: confirmed = run in the harness and matched;
code = read in the disassembly; hyp = role guessed from data references only.

| Area | Address | Role | Grade |
|---|---|---|---|
| Start-up | 0x1B0, 0x3BB2, 0x3F84 | kernel structure, buffer pointers | confirmed (run) |
| Level load | 0x12732 (change level), 0x1280A, 0x949A, 0x9402, 0x9442 | file, list pointers, resets | 0x949A/0x9402 confirmed, rest code |
| Theme load | 0x12214, 0x1237C, 0x1247A | tileset files by level | confirmed (run) |
| View | 0x66CC, 0x67E8 | whole dungeon picture | confirmed |
| Movement | 0x9A12, step deltas 0x115CA; push squares 0xBE98 | step, stairs, gates, push | confirmed (`world.ts`) |
| Pits | 0xB8C2 (teleports are program operation 81) | fall, level change | confirmed (damage not applied) |
| Area damage | 0xF5BC, 0xF5FE, 0xF806 | damage party and monsters on a square | hyp |
| Gates and mechanisms | 0xC530, 0xFD42, 0xFA0C/0xF948/0xFA84, 0xBA62 + table 0xC8EA (`button.dat`) | animation counter, plates, clicks, programs | confirmed (`world.ts`); drawing 0x7FC2 code |
| Triggers | 0xFCDC (plates/mechanisms), 0xFE7A / 0xFC8C (chest ahead), 0xBA62 | wall mechanisms, chests | code / hyp |
| Projectiles and spells | 0x9442, 0xBC56, 0xBDAA, 0xBE36 | run-time lists `$96BA/BE/C2` | hyp |
| Monsters | 0xBAC4 (references list and `$96D2`, the monster-type table) | set-up / turn | hyp |
| Items | 0xBFE4, 0x10662, 0x104D0-0x10F26 (inventory), 0x36C0 (item in hand) | chains, carried items | code / hyp |
| Character record | pointer array `$559E`; +0x160 = an item instance | party members | code (layout unread) |
| Input | 0x15B2 (message), 0x1748, 0x20E2 | panel and messages | hyp |
| Time | 0x34F6 (frame wait), 0x3480/0x34C6 (random from `rnd.dat`) | timing, random | code |
| Save/new game | 0x128A0, 0x12950, 0x12A2E | state transfer (`item.dat` etc.) | code |

Harness start: `tools/abandonedplaces2/amiga/oracle/harness.py` loads a level in the game's own state;
`call(addr, d0=..)` runs one routine.

## Remake, first round (2026-12-25)

Engine `tools/abandonedplaces2/remake/` (shell entry `ap2`; assets from `amiga/export-walker.ts`): the
game's new-game start and party generator, all 28 dungeon levels with their mechanisms, the game's messages,
chests and things, monsters and close combat, save and load. It needs one line in `tools/remake/engines.ts`.

The play screen, sheet and carried places are the game's own (spec § 6.9). Still missing for a game, in the order suggested: missile flight with thrown and shot weapons; spells; using
and eating things (with whatever hunger or sleep the game has, not yet looked for); the game-over and ending
screens (`gameover`, `theend`); places shown as pictures (levels 28 and up, outdoor side of the game);
the game's own screen frame, font and sheets (`ap2-ui-palettes`); sound.

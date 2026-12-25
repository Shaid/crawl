# Abandoned Places (Amiga) — plan

Spec: `docs/abandonedplaces/amiga/data-structure.md`. Open work: `docs/abandonedplaces/TODO.md`.
Sibling: Abandoned Places 2 (`docs/abandonedplaces2/plan.md`) shares the container and
packer. Build both games' unpacker once, as one shared tool.

## Phase 0 — scaffold (done)
- Game id `abandonedplaces` (platform `amiga`) registered in `src/game-id.ts` and
  `tools/shared/game-config.ts`; data at `data/abandonedplaces/amiga/` (commit 59b2d29).
  Extractors should take the directory as an argument.

## Phase 1 — container + packer — done (commit 09a59a1)
- Committed: one shared ArtGame directory parser + unpacker,
  `tools/shared/artgame-kernel.ts` (CLI `tools/abandonedplaces/unpack.ts`), used by both
  games. Spec §2–§3.
- Oracle: the packer's own XOR checksum, plus input consumption, plus the directory's
  unpacked size. 427/427 pass, regression-tested in
  `tools/shared/__tests__/artgame-kernel.test.ts`. Pitfall: `decoder-output-length-check-is-tautological-assert-input-consumption.md`.
- Output: unpacked files into `build/cache/abandonedplaces/` (intermediates, not web assets).

## Phase 2 — palettes
- Look for 64-B palette files (`ABIC.*DATA`, `ABIC.STARTDAT`) and the in-code
  palettes in `code`/`module`. Find the in-dungeon palette per wallset; it may be in
  `moduleN`. Oracle: public screenshots or longplay stills of the Amiga version, or
  the manual's colour plates.

## Phase 3 — dungeon levels + walker map (medium)
- Decode the 10,916-B level record past the grid: objects, monsters, events, start
  pose. Spec §5. Find the reader in `module` (HUNK; `amiga-disasm`). Confirm that the
  word at +2048 is the wallset id from the loader.
- The wall model is type-derived. Convert to per-cell faces on import, as
  `docs/walker-map-format-future-decision.md` § "2026-11-21 review" says.
- Oracle: 44/44 solid borders, the wallset ↔ disk split, and in-game automap
  screenshots (user).

## Phase 4 — first-person art + renderer (medium-hard)
- Find the slot table: AP1 art files are headerless, so the slot geometry is in
  `module` or `moduleN`. Use AP2's `.def` geometry (spec of AP2 §5) as a strong prior
  for the slot set and sizes. Spec §6.
- Oracle: screenshots, plus AP2's self-describing geometry for the shared slot set.

## Phase 5 — monsters, town screens, cut-scene `ABIC.*`, fonts
- `monsterN` (22,040), `bpl.*` (small header), `ABIC.*` (palette + planar?). Spec §4.

## Phase 6 — audio (standard)
- TFMX `mdat.*`/`smpl.*` pairs: keep the original containers in `audio/`. Pitfall: TFMX
  needs mdat and smpl paired by name.

## seer packages
- `@seer-project/amiga` (HUNK parsing for `code`/`module`), `@seer-project/gfx` (planar).
- Upstream candidate: none yet. The ArtGame packer is studio-specific; keep it in
  crawl `tools/shared/`.

## Status 2026-12-25
The dungeon view is complete and checked against the game's code (spec section 8); walker draws every layer.

## Executable survey for a remake harness (2026-12-25)

All addresses are hunk offsets in the unpacked `module` (load at 0; `tools/abandonedplaces/amiga/oracle/harness.py`
already runs it). `code` is the outer program (world, towns). Grade: **harnessed** = equal under Unicorn; **read** =
disassembly read for this purpose; **located** = found by its data accesses, role is a hypothesis.

| Area | Address | Role | Grade |
|---|---|---|---|
| Entry / level start | 0x0230..0x02E4 | copy kernel registers, load files, parse level | read |
| Main loop | 0x030A..0x04FC | draw, step timers, input | read |
| Keyboard | 0x0500 | keys '1'..'6' to the six movement handlers | read |
| Screen regions | 0xF912 / 0xF932, lists 0xF9B4, 0xFB6E, 0xFC00, 0xFC22, 0xFD20 | mouse hit test; handler tables 0x0A4A, 0x09DC, 0x0B82, 0x0B72 | read (dispatch), handlers located |
| Movement | 0x5BC0 / 0x5BE4 turns; 0x5B72, 0x5B60, 0x5B4E, 0x5B3C steps; 0x5C0C step test; 0x5D4E bump sound | read |
| Teleport / level change | 0x5C7A, 0x10D76 (parse), 0x10D88 (save level), 0x1150A (area art) | 0x10D76, 0x1150A harnessed; rest read |
| Door motion | 0x8004 | step door state toward open / closed (list 6 bytes 8, 9) | read |
| Triggers | list 7 types 1-4, list 9 types 3, 6; 0x7418 / 0x7464 (take / put a record field into 0x604C) | located |
| Switches and buttons | list 9 handlers around 0x3FBE..0x54C8 (table 0x09DC) | located |
| Monster timers and moves | 0x621A (per-type scripts at 0x627C) | located |
| Monster attacks / damage | 0x8088..0x91EC (random draws 0xE1BA; `sub.w d2, $C(monster)` = hit points at 0x8B70, 0x8D46) | located |
| Missiles | 0x8088, 0x8316 (list 2 records, direction tables 0x6A82) | located |
| Items | lists 0 and 1; `item` set table 0xB349 | renderer harnessed; pick-up / drop located in region handlers |
| Character record | block 0x072A..0x10AF7 copied from the kernel (0x105FE, 0x10630; 0x3CE bytes: pose and party) | read (copy), fields not mapped |
| Time and condition | 0x0702 (countdown 0x10AF0, sounds 11, 12), 0x2DB0 (timed event slots 0x2EA6), 0x142C (52 per-slot timers at 0x146F) | located |
| Random numbers | 0xE1BA (table walk 0xE1EE, index 0xE1EC, value 0xE1EA) | read |
| Sound | 0xEE7C (effect id in 0xEF82), 0x12976 / 0x129AE (music through the kernel) | located |
| Leave dungeon | 0x5CE6, 0x07C0 (`trap #0`, d7 = 0 or 2) | read |

First harness round suggested: movement + door + switch/trigger handlers on synthetic levels (no kernel needed), then
0x8004 and 0x621A. The character record needs the outer program traced (new-game template) before combat.

## First remake round: what it would consist of (2026-12-25)

Playable: one dungeon entered at one of the 21 entrances with a made-up party, shown by `draw.ts`, moved and
triggered by `world.ts` (doors, teleports, stairs, switches, plates, locks, floor items, wall niches), the party's
equipment through `records.ts`, hand clicks through `fight.ts` (melee only). Missing for a game: monsters do not
act (0x621A), the other attack kinds and spells, the panel/sheet screens (drawn by routines not ported), the
party's real start, the world map and towns (`code`), saving. An engine plug-in would add a `timing` of one frame
per tick (the game's frame rate is unmeasured) and the dungeon store already kept by `World` for saves.

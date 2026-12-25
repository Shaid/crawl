# Perihelion: The Prophecy (Amiga) — plan

**Status 2026-12-25:** phases 1-3 done; phase 4 walker with ladders and locks done; next is a harness round (below). The phase notes are recon history.

Format detail lives in `docs/perihelion/amiga/data-structure.md`; open work in `docs/perihelion/TODO.md`. This file only orders the work.

## Step 0 — scaffold

- Done (2026-11-21, commit 59b2d29): game id `perihelion` (platform `amiga`) registered in `src/game-id.ts` and `tools/shared/game-config.ts`; retail files at `data/perihelion/amiga/` (game files under `PerihelionData/`). Extractors should take the directory as an argument.
- The file-naming scheme is solved (`Table.Dat` records). The first extractor should parse `Table.Dat` and label every file by disk/track/type, instead of hard-coding hex names.

## Phase 1 — standard formats (easy, no oracle needed beyond the format itself)

- 15 ProTracker MODs → `audio/` (`@seer-project/tracker`). `map.wind` carries extra data after the MOD, so split at the closure size (8,758).
- 5 standalone 8SVX + 8 in the main program + IFF ANIM/ILBM in the intro bank and the two ANIM files (`@seer-project/iff`).
- Oracle: size closure / IFF chunk walk.

## Phase 2 — overhead maps + tilesets (easy; structurally confirmed already)

- Decode 6 tilesets (16×16×5, row-interleaved) and 16 maps (40×40 tile plane + 40×40 passability plane), using the pairing table in the spec.
- Oracle: seam continuity (have: 0.59–0.65 against a 0.35 null). Add the fan maps / screenshots once a palette exists.
- **Blocker: palette.** Search the main program for 32-word `$0RGB` tables near the map/tileset loaders, or ask the user for a screenshot of one town.
- Walker relevance: these are top-down maps, not first-person. The passability plane is the collision grid.

## Phase 3 — pictures (easy geometry, palette-blocked)

- 28 portraits (112×150×5) and 6 location pictures (240×130×5) are row-interleaved. Try the two 112×150 CMAPs in the main program (+0x32A9A, +0x33AFE) on the portraits first.
- `005810FA…` needs the game's own decruncher (header `0000 9C40 0000 5343`). Find it in `Boot.Exe` (22.5 KB); emulate rather than reimplement if it isn't a known packer (`ancient` first).

## Phase 4 — first-person dungeons (the walker work; medium–hard)

1. **Dungeon grids**: decode the candidate span in the main program at +0x72D80…+0x73DC0 (several 0/1 maps, varying widths) and the record table before it. Find the reader in the main program's code (68k, absolute load; entry `JMP $0B7454`). Agent: `amiga-disasm`. The load address isn't known yet; the slave's patch addresses are a free file↔runtime mapping (lesson `whdload-slave-no-format-info.md`).
   Oracle: the fan ILBM maps in `Docs/` (Watchtower Colony 1/2, Security Zone; City of Midlight may be an overhead map instead).
2. **View rendering**: find the piece-rectangle/slot table for the 352×364 wall atlases (same code area). Then reproduce one view against a user screenshot.
3. Classify wall storage for `docs/walker-map-format-future-decision.md` (expected type-derived; verify).

## Phase 5 — remaining banks

`0277022E…` sfx bank (named samples), `map.wind` tail (≈189 KB of graphics), `014613080102D68E`, `00770EA40100BAE8`, `022917F60100D8A0`, `0002000001002F30`. Also the game text and logic tables in the main program.

## Pitfalls to watch

- `whdload-slave-no-format-info.md`: use the slave only as an address-mapping oracle.
- `file-offsets-vs-segment-relative.md`: the main program is an absolute-load image (JMP at +0), not a HUNK. Keep file offsets and runtime addresses apart.
- `fixed-stride-record-count-unverified.md`: the 0/1 span is several maps, not one 64×64 grid.
- `check-that-cannot-fail-is-not-evidence.md`: give every render a shuffled-tile or transposed null (as done for the seams).

## Seer packages

`@seer-project/iff` (8SVX/ILBM/ANIM), `@seer-project/tracker` (MOD), `@seer-project/gfx` (row-interleaved planar), `@seer-project/dungeon` (walker, phase 4). No new upstream candidates yet.

## Main routines (survey for a full remake, 2026-12-25)

Runtime addresses (image at $80000). Grade: H = run under Unicorn and ported, C = read from code, ? = guess from context.

| Address | Role | Grade |
|---|---|---|
| `$B7454` / `$B74D8` | entry, supervisor set-up | C |
| `$B7670`-`$B7760` | game init (tables to `$F1DDC`, first load, palette fade) | C |
| `$B7344` | palette fade (A0 table, A1 copper list) | C |
| `$EE27C` | file loader by Table.Dat index | C |
| `$BCBF4` | after every action: teleport, view, triggers `$C0AC6`, moving people `$C1654`, people `$BE7CC`, music `$C2904` | C |
| `$BCDBE`-`$BCF1A` | exploration input wait and dispatch (keys w s a d q e; command numbers 1..19) | C |
| `$BCF26` `$BCFDC` `$BD0A2` `$BD150` | step / strafe handlers | H |
| `$BD204` `$BD24E` | turns | C (ported by hand) |
| `$BD30A` / `$BD374` / `$BD3CC` | use door, lock scan, interlocks | H |
| `$BDD0E` | teleport / ladder | H |
| `$BDF52` | leave-the-dungeon prompt | C |
| `$BD8C4` | per-step party tick (walks `$F2C32`, the six characters) | ? |
| `$BED5A` | dungeon set-up (atlas, music, sample) | C |
| `$C2A2E` `$C2A94` `$C2FA0` `$C30F4` | 3D view and blitters | C (ported, not harnessed) |
| `$BE9CC`-`$BEA20`, `$C25F4` | fixed monster groups, proximity | C |
| `$C16A4`-`$C1B30` | meeting a person: portrait `$C1776`, script table `$C1C18` | C |
| `$CDB5E` / `$CDF80` | typed words, conversation pictures | ? |
| `$D8C8E` / `$DF2AE` | battle entry: tileset, map, monsters, placement | C |
| `$DACE2`-`$DAD6E`, `$DC696`-`$DC800` | battle map draw, cursor movement and solidity | C |
| `$DA000`-`$DE000` | battle turn handling and actions | ? |
| `$DB4FA` | battle end (fight number -> progress) | C |
| `$E02B4` / `$E02D6` | current actor working copy (`$F0D64`, 600 B) | C |
| `$E05EC`-`$E0900` | location screens and travel (`$F2C28`) | C |
| `$E2358` | picture dissolve | C |
| `$E795C`-`$E7F00` | title, intro pictures, fades | C |
| `$ECA40` / `$EC99A` / `$EC232` | music player calls, line input | ? |

Data a harness round needs: party records `$F1DDE` (6 x 600 B), monster records loaded from the per-fight list
`$DF492`, group table `$F2C40`, progress `$F2C1C`, fight number `$F2C3C`. Order: character record layout
(`$BC64E`, sheet screens near `$BB000`), then a battle turn (`$DA000`), then the meeting scripts.

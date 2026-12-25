# Zombi — plan

Format detail lives in `amiga/data-structure.md`; open items in `TODO.md`.
Retail files: `data/zombi/amiga/data/`.

## Shape of the game (recon answer)

- **Map:** 90 locations (`i-lieux`); `plan` places ids 1–86 on a 6-floor
  7×8 grid, and ids 87–90 are off-grid vehicle views. Each location
  storing its own four horizontal exits plus up/down (`i-lieux`) —
  **per-cell** faces, values open/door/wall/edge. Converts straight into the
  `@seer-project/dungeon` per-cell model; the grid file is only placement.
- **View:** **one pre-drawn 160×80 picture per location** (`LIEUX.SEQ`),
  no per-facing variants and no wall mosaic; objects (`objet.seq`) and
  zombies (`z.seq`/`skins.seq`) are presumably blitted over it. A walker
  for this game is a picture-per-node viewer with compass exits, not a
  frustum renderer.

## Phases

0. **Scaffold** — done (commit 59b2d29): `zombi` registered in
   `src/game-id.ts` and `tools/shared/game-config.ts`.
1. **SEQ extractor** (`seq-cyberpaint`) — done (commit fa5decf):
   `tools/shared/cyberpaint-seq.ts` + `npm run zombi:export` emit atlases and
   screens for all 11 files. Upstream candidate still open: a Cyber Paint SEQ
   decoder belongs in `@seer-project/gfx` (ST-era art shipped unconverted in
   other ports too).
2. **Map export** (`zombi-map`) — done. `plan` + `i-lieux` → per-cell level JSON.
   Needs the compass orientation (`zombi-exit-orientation`) from the
   executable (the location→picture table is done, commit fa5decf:
   `data/location-pictures.json`). Use `Agent: amiga-disasm` on `zombi`; find the `i-lieux`/`plan` loaders via
   their filename strings.
3. **Objects/zombies** — done 2026-12-25 (walker overlay; `items.ts`, `move.ts`). Original note: `i-objets`, `i-lieux` slot bytes 10..41, sprite
   placement over the picture. Oracle: rendered pictures with obvious
   object positions + in-game screenshot.
4. **Audio** — MODs via `@seer-project/tracker`; `.SON` → WAV (trivial).
5. **State/text** — `zombi.sys`, `francais.txt`, `keymap`; low value.

Pitfalls to read before phase 2: `file-offsets-vs-segment-relative.md`,
`check-that-cannot-fail-is-not-evidence.md`, `rle-decode-succeeds-on-garbage.md`
(the SEQ decode passed closure — pictures confirm it, but keep the check).

## Main routines (survey for a full remake, 2026-12-25)

`zombi` code hunk offsets. Grade: H = compared with the game under Unicorn, C = read in code,
? = role inferred from calls only.

| Routine | Role | Grade |
|---|---|---|
| `+0x01C4` | start-up: loads files, sets up the screen | ? |
| `+0x0CFA` | tick counter `A4+0x46FE` | C |
| `+0x0550..0x06xx` | loads `plan` and `i-lieux` | C |
| `+0x7430` | main loop and command dispatch (4 modes, about 18 inputs) | C |
| `+0x850C`, `+0x0F36` | input events, mouse | ? |
| `+0x6254` | move(dir), including special exits and stairs | H (`move.ts`) |
| `+0x67D2`, `+0x66DA` | driving a vehicle, boarding | ? |
| `+0x5088`, `+0x13F6`, `+0x5DC4` | enter a location / change the shown view | C / ? |
| `+0x36F4`, `+0x2AD6`, `+0x2918` | objects over the picture | H (`items.ts`) |
| `+0x38BE`, `+0x3B18` | portraits and hands panel | C |
| `+0x875A`, `+0x2814` | walking figures | C |
| `+0x2244`, `+0x2260`, `+0x2286` | game clock | C |
| `+0x130E`, `+0x128C` | light | C |
| `+0x1A54`, `+0x1720`, `+0x163C`, `+0x1494` | hourly world tick: upkeep, spawns, zombie movement | C |
| `+0x1B5A`, `+0x1C60` | sleep, another per-member timer | C / ? |
| `+0x57AE` | use the item in hand (dispatch over `+0x4140`..`+0x4726`) | ? |
| `+0x5894` | action on the clicked place (per location; 18 handlers) | ? |
| `+0x53E0` | item clicks and combinations (974 B) | ? |
| `+0x31DC`, `+0x310C`, `+0x68A2`, `+0x51FE` | carried items, hand-over between members | ? |
| `+0x437C`, `+0x4496`, `+0x47DA`, `+0x89AE`, `+0x42C0` | attacks and the fight | C (`+0x89AE` partly) |
| `+0x3E46`, `+0x3D20`, `+0x3C78` | death of a member; body and items left in the room | C |
| `+0x5F8E`, `+0x5FDC`, `+0x6024`, `+0x60F0` | commands that show a text screen and move the clock | ? |
| `+0x349A`, `+0x36C4`, `+0x36DC` | the two end screens | ? |
| `+0x951C`, `+0x93C4`, `+0x97F2` | blitters | C |

Harness order suggested: clock and world tick (small, no display), then the fight, then
use-item and location actions (they carry the puzzles: record structure only, no answers).

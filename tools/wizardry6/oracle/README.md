# Wizardry 6 (Amiga) game oracle

Runs individual routines from the retail `Bane` executable under a
[Unicorn](https://www.unicorn-engine.org/) 68000 CPU core and reports what the
game itself draws or decides. It is a single-routine harness, not a system
emulator: there is no custom-chip, OS or disk emulation. The few library and
C-runtime calls the routines make are stubbed in Python: AllocMem, file I/O
served from `data/wizardry6/amiga/`, `BltBitMap` for the four minterms the
view uses, and a no-op `WaitBlit`. The custom-blitter "present" call is
captured as a screen snapshot.

It is the ground truth for `tools/wizardry6/{view-model,evaluate-cell,movement,
export-dungeon-slots}.ts`. Before this harness existed, the walker's
"pixel-exact" claims were only ever checked against crawl's own renders.

## Install

Python 3.10+ with `unicorn` (2.x) and `numpy`:

```sh
python3 -m venv tools/wizardry6/oracle/.venv
tools/wizardry6/oracle/.venv/bin/pip install unicorn numpy
```

The `.venv` folder is git-ignored. The vitest finds the interpreter in this
order: `$W6_ORACLE_PYTHON`, then `tools/wizardry6/oracle/.venv/bin/python`,
then `python3`. It skips cleanly if none of them can import `unicorn` and
`numpy`, or if the retail data or exported assets are missing.

The oracle also needs:

- the retail files under `data/wizardry6/amiga/`. Set `W6_DATA` to use
  another folder.
- the exported level JSONs, which it uses for the walker-to-game coordinate
  mapping: `npm run w6:levels`.

## Use

| What | Command |
|---|---|
| Regression sample (336 poses + 840 moves) | `npx vitest run tools/wizardry6/__tests__/oracle-parity.test.ts` |
| Full view sweep, one level | `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/sweep.py --out /some/dir 5` |
| Full view sweep, all levels | the same command with `all` in place of the level number. It runs each level in its own process, so memory is freed between levels. |
| Raw oracle calls | `oracle.py frames\|moves\|arrive IN.json OUT` (see the docstring in `oracle.py`) |

`sweep.py` writes `levelNN.json` files to `--out`. Each one holds per-level
counts plus up to 40 example mismatches, split into:

- **cel**: the game's `.PIC` cel draws differ from the walker's.
- **list**: the walker emits a different maze-piece list or order.
- **geom**: the walker's slot geometry draws a piece differently from
  `DrawMazePiece`.

Do not point `--out` under `data/`.

## Files

- `hunks.py`: HUNK parser.
- `emu.py`: Unicorn wrapper, with library-vector traps and cdecl call/hook helpers.
- `w6.py`: game-state setup:
  - mazedata via the game's loader, maze caches as `newgame.dbs` fills them;
  - resident `.PIC` slots via `LoadPicToSlot`;
  - the drawing BitMap;
  - pose mapping from walker grid coordinates.
- `oracle.py`: CLI for frames, moves and arrival.
- `sweep.py`: full view sweep with the staged mismatch breakdown.
- `walker-frames.mts`: renders walker frames and draw lists for `sweep.py`.

## Game-rules harness (2026-11-23)

`rules.py` is a second entry point on the same `emu.py` core for the *rules*
routines (random generator, level-up, CheckLevelUp through the game's own
`ReadSection`). Window/text callees are replaced by no-ops. `rules.py vectors
OUT.json` writes the committed `rules-vectors.json` that
`tools/wizardry6/__tests__/rules.test.ts` diffs `tools/wizardry6/rules.ts`
against (null controls included). See `docs/wizardry6/amiga/game-rules.md`.

## Combat oracle (`combat.py`)

`combat.py` runs the attack resolver (`CODE+0x1f33e`), weapon effects, SetStatus, the spell damage engine and the composed chain against synthetic party/monster state, recording the input footprint, every byte written, the stubbed-call log and the generator state per vector. Subcommands: `vectors OUT.json [--n N] [--seed S] [--full]`, `proc`, `setstatus`, `spelldmg`, and `subset IN.json OUT.json [--n N]` (a small committed subset). The TypeScript ports (`../combat.ts`) are tested against the committed subsets in `combat-*-vectors.json`; see `docs/wizardry6/amiga/game-rules.md` section 7.8 for the full-sweep recipe and parity numbers.

## Play screen (`screen.py`)

`screen.py vectors OUT.json [--n N] [--seed S] [--retail] [--full]` runs the startup windows, the exploration bottom `LAB_03C7`, the member boxes `LAB_03D8` and the flush on the game's code and hashes the 320x200 display (whole and per 8-row band; `--full` adds the picture). Synthetic runs carry their WFONT / WPORT files, message text and status tables; `--retail` uses the user's files and stores hashes only. Port and test: `../screen.ts`, `../__tests__/screen.test.ts`; game-rules section 15.

## Message box, row-18 line, top strip (`screen2.py`)

`screen2.py box|strip|top OUT.json [--n N] [--seed S] [--retail]` builds the play screen as `screen.py` does, then runs the message box `LAB_05B1` (pages, control characters, the blinking key wait), the row-18 line `LAB_07A9` or the top strip `LAB_054D` on the game's code; only input, timing, sound and the message fetch are stubbed. The display is hashed at every key wait, blink, pause and at the end. Synthetic runs carry their fonts, portraits, text and cels; `--retail` uses the user's files (and `mazedata.ega` through the game's loader) and stores hashes only. Port and test: `../msgwin.ts`, `../__tests__/screen2.test.ts`; game-rules section 16.

## Sound oracle (`sound.py`, 2026-12-14)

`sound.py play|open|load|retail OUT.json [--n N] [--seed S]` runs the sound player CODE+0xc86 (with `LAB_0186`), the device opening `LAB_0174`, the start-up table `LAB_02B9` and the four sample loaders on fake exec / dos / audio.device vectors, logging every OS call (BeginIO with its IOAudio fields). `play` / `open` / `load` are synthetic (committed `sound-*-vectors.json`); `retail` uses the user's section 9 and `SOUND<NN>.SND` and keeps hashes only (`sound-retail.json`). Port `../sound.ts`, test `../__tests__/sound.test.ts`; game-rules section 27.

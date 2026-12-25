# Liberation (CD32) generator / view oracle (musashi)

`gen.c` runs the game's own PlotGen + CityGen and captiveII's wall-set / CMAP
pickers for one (world, zone), and optionally captiveII's static wall view
composer for a list of poses (vector objects skipped). No Amiga emulator: the
HUNK executables are relocated into a flat 16 MB space and exec/dos are stubbed.

```sh
bash tools/liberation/cd32/emu/build.sh            # -> build/cache/liberation/gen
build/cache/liberation/gen data/liberation/cd32/data 0 8 /tmp/w0z8.bin
LIB_VIEWS="23,43,1,3;23,41,1,0" LIB_VIEWOUT=/tmp/v.bin build/cache/liberation/gen data/liberation/cd32/data 0 8 /tmp/w0z8.bin
npx tsx tools/liberation/cd32/verify-view.ts 0 8 300   # TS composer vs this oracle
npx tsx tools/liberation/cd32/verify-move.ts           # TS party movement vs this oracle
```

Output: grid 0x3000 (3 planes) | param block 1200 B (A5+0x1D7A; start cell at +32, facing +35)
| u16 wall set | u32 CMAP (captiveII CODE offset). View file: per pose 75-byte window +
6 x 2400 planar bytes. `LIB_BLITLOG=<file>` logs each blitter call (record bytes, mode).
Move mode (`LIB_MOVES`, `LIB_MOVEOUT`; see the header of `gen.c`) runs the
player's command dispatcher and the fall routine.
Spec: docs/liberation/cd32/data-structure.md.

`LIB_BUILD="x,y[,1];..."` (with `LIB_BUILDOUT`) runs captiveII's building entry
and BuildingGen for each entrance (1 = from the underworld); `LIB_VIEWS` and
`LIB_MOVES` given with it then run indoors in the last building built. An
entrance that does not finish within 30M instructions is written with type
0xFFFF. Checked by `npx tsx tools/liberation/cd32/verify-interior.ts [n]`.

`LIB_OBJ=1` loads the game's `libs/` (math, tridee, vector), runs their init and
captiveII's object setup, and draws the vector objects with them; their blitter
writes (`$DFF058`) are carried out by `blitter.h` (area and line modes).
`LIB_SPRITES=<file>` with `LIB_SPRITEOUT` renders single window entries: one
request per line, `idx cell facing p1 p2 pos partyX partyY partyZ` (idx -1 reads
a whole 75-byte window from the next line). Checked by
`npx tsx tools/liberation/cd32/verify-objects.ts [world] [zone] [buildings] [poses]`;
the walker's layers are written by `export-objects.ts`.

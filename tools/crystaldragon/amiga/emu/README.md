# Crystal Dragon `Unpack` oracle (musashi)

Runs the game's own `Unpack` (`Crystal_Dragon` hunk 0 `+0x0004`) on one packed file, to check the
TypeScript codecs in `../codec.ts` against the original 68k code. Not part of the asset build.

```sh
# relocated flat image of both hunks (hunk 0 at 0x10000)
python3 mkflat.py ../../../../data/crystaldragon/amiga/data/Crystal_Dragon /tmp/cd-flat.bin
M=../../../bcdft_decompress/musashi   # built by tools/bcdft_decompress/build.sh
gcc -O2 -w -I$M -I$M/softfloat -o unpack unpack.c $M/m68kcpu.o $M/m68kdasm.o $M/m68kops.o $M/softfloat.o -lm
./unpack /tmp/cd-flat.bin ../../../../data/crystaldragon/amiga/data/32 /tmp/32.bin
```

Registers on entry: A0 = packed file, A1 = output, A2 = 16 KB history ring, D0 = file size,
D1 = palette destination (SC only). Returns the unpacked size in D0. Result 2026-11-21:
86/86 `SA` sets byte-identical to `unSA`, level `cc` byte-identical to `unSF`.

# View and move oracles (Unicorn)

`view_oracle.py` runs the game's view routine, `move_oracle.py` its move routine;
`make_vectors.py view|move LO HI` writes the per-level hashes in `../vectors/` that
`../__tests__/rules.test.ts` checks. They need the user's files under `data/` and a Python with
`unicorn` (for example `tools/mm2/rules_oracle/.venv`). Set files are cached decoded in
`build/cache/crystaldragon/sets/`.

`trigger_oracle.py [--lo 0 --hi 23] --out ../vectors/triggers.json` hashes, per level, the record
area after every button, plate or lock use and every tick (`../__tests__/triggers.test.ts`). The full run takes a few seconds.

`items_oracle.py LO HI PART.json` and `--merge ../vectors/items.json PART...` hash, per level, views with
floor items (`../__tests__/items.test.ts`); run `dump_sets.ts` first. About a minute in three parts.

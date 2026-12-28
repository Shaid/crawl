# Might & Magic III (Amiga) rules oracle

Runs single routines from the retail `Might&MagicIII` executable (`data/mm3/amiga/Might&MagicIII`, 272,088 B) under a Unicorn
68000 core and records what the game reads, writes and returns. Nothing here emulates the Amiga: UI/text/animation callees are
replaced by logging stubs. Ground truth for `tools/mm3/rules.ts`; results and offsets in `docs/mm3/amiga/game-rules.md`.

```sh
python3 -m venv tools/mm3/rules_oracle/.venv && tools/mm3/rules_oracle/.venv/bin/pip install unicorn capstone
tools/mm3/rules_oracle/gen_vectors.sh          # full sets -> generated/ (gitignored), subsets -> vectors/
npx vitest run tools/mm3
```

| File | Purpose |
|---|---|
| `emu.py` | hunk loader. Root `CODE` (86,512 B) at `0x100000`, `DATA` (declared 0xF278 B incl. the zero BSS tail) at `0x200000`, `A4 = DATA + 0x7FFE`; the **eight overlay CODE hunks** (position independent, no RELOC32) at `0x300000 + seg*0x20000` (seg 1..8 = hunks 3..10). The jump table at `DATA+0x3C0` holds the overlay stubs (`BSR.W ovlmgr ; .w seg<<8 ; .w offset`, 8 bytes); they are patched to `JMP abs.l` into the loaded overlay (the real manager only pages the segment in). `Emu.stub(addr, ...)` replaces a routine by a logging no-op. |
| `harness.py` | per-call recorder: input footprint (every DATA/heap byte read before written), write set, return value, stub log |
| `rules.py` | vector generators (`rules.py UNIT OUT.json --n N`, `rules.py subset IN OUT.gz --n N`) |
| `gen_vectors.sh` | regenerates every unit (full sets are tens of MB; takes several minutes) |
| `lst.py`, `funcs.py`, `xref.py` | listing helpers over the executable: `lst.py root|1..8 START END` (capstone, `jsr d16(A4)` annotated with the jump-table target `F_<root offset>` / `OV<seg>_<offset>`), function map with RNG callers, jump-table xrefs. Redirect listings to the gitignored `data/mm3/amiga/dis/`. |
| `montables.py` | locates the 22 DOS `Mon*.dat` tables inside the Amiga DATA hunk (22/22 byte-exact); output committed as `vectors/montables.json` |

Vectors contain no retail data except the executable's own constant tables and synthetic characters/monster slots.
Do not commit `.venv/` or `generated/` (ignored here).

Pass 2 (`rules2.py`, same recorder): monster turn / turn order / damage to a monster / item generator / spell cast gate / training. `rules2.py UNIT OUT.json --n N`;
`xrefpc.py SEG HEX` lists PC-relative call sites of an overlay or root routine (the jump-table xrefs are `xref.py`). Tables are exported by
`npx tsx tools/mm3/rules-tables.ts` into `public/assets/mm3/amiga/data/rules-tables.json` (gitignored).

Pass 3 (`rules3.py`): cast command + 75 spell handlers (`cast`), combat spell engine (`engine`), spell vs monster (`spellhit`), battle round loop (`wipecheck`, `roundover`, `alldown`, `compact`, `roundloop`), world clock (`clock`, `interest`, `timepasses`). `rules3.py UNIT OUT.json --n N`, `rules3.py subset IN OUT.gz --n N`. `emu.py` honours the +0x10000 flag in the overlay stubs' low byte.

Sound (`rules20.py`): the player in the root hunk with exec, dos and audio.device stubbed. `synth` runs made-up songs, effects and commands tick by tick and records the audio.device requests and a digest of the player's memory (committed); `retail` does the same on the user's songs (hashes, gitignored); `effects` runs the effect switch, its gate and the map-song chain and records the program's constants (gitignored). `npx tsx tools/mm3/sound/render.ts` writes WAV pieces to build/mm3-remake/sound/.

Roster and creation (`rules21.py OUT.json.gz --n N`): the inn's roster screen and the creation screen run whole with scripted keys; drawing, files and sound stubbed.

Smaller routines (`rules22.py OUT.json.gz --n N`): ending gate and score, hirelings' pay, save, halls' wave, spells 24 and 37, stat boxes, arena; drawing, files and messages stubbed, word tables made up.

Ending film (`rules23.py made|retail OUT.json.gz [--n N]`): the film run whole as a trace of requests; `made` patches every
number `finale.ts` reads with made-up ones (committed), `retail` keeps digests (generated/; `MM3_FILM_DUMP` writes full
traces, only under the gitignored build/). Its pictures (`rules24.py made|film OUT.json.gz`): both painters by pixels.

Map keeping (`rules25.py OUT.json.gz --n N`): what `OV4+0x14992` writes of a map, on made-up state. Window printer
(`rules26.py OUT.json.gz --n N`): `R+0x3BC` whole on made-up text and widths, every `Text` call recorded.

Title and lost party (`rules27.py OUT.json.gz [--n N]`, vectors `title.json.gz`): `OV3+0x314` and the end of the play loop
(`OV4+0x7D9E`) run whole as lists of requests, every number the ports read replaced by a made-up one. The manual check is
stubbed and never run.

Windows (`rules28.py OUT.json.gz [--n N]`, vectors `window.json.gz`, all made-up data): the open `R+0x188A` with further prints through `R+0x3BC`, the frame `R+0x15FC`, the tile painter `R+0x1436` by pixels. `WHY=1` prints why a run has no verdict.

Town service windows (`rules29.py OUT.json.gz [--n N]`, vectors `service-windows.json.gz`): the screens of `rules14.py` with
the window routines recorded; every string is made up before the run. `EXPLORE=<service>` prints one run (scratch only).

Item screen windows (`rules30.py OUT.json.gz [--n N]`, vectors `item-windows.json.gz`): the screens of `rules13.py` with the window routines recorded and the name routine run; every string is overwritten by made-up text first. `EXPLORE=1` prints windows with the program's own (scratch only).

Item screen page (`rules31.py OUT.json.gz [--n N]`, vectors `item-page.json.gz`): the screens of `rules13.py` with the page's own routines run and the window and icon calls recorded, `OV7+0x4E08` alone on random items, and `R+0x7712` on made-up click tables. Strings, names and the price tables are made up.
- `rules37.py`: the casting screen `OV8+0x252E` whole, windows recorded (`vectors/cast-windows.json.gz`, 220 runs; 1,500 for `generated/`).
- `rules40.py`: the control panel `OV4+0xB90C` whole with scripted keys (`vectors/control-panel.json.gz`, 300 runs; 3,000 for `generated/`); strings and names made up, files, songs, the map change and the save stubbed.
- `rules41.py`: the rest's three windows (`R+0xFEA6`) and the hirelings' pay page (`OV4+0xC704`) whole (`vectors/notice-windows.json.gz`, 150 of each; 2,000 for `generated/`).
- `rules38.py`: the fight panel `R+0x11B6E` and the quick fight options `R+0x1235C` (`vectors/panel-windows.json.gz`, 300 and 150).


Arena windows (`rules43.py OUT.json.gz [--n N]`, vectors `arena-windows.json.gz`): the arena's routine whole on made-up
state and strings, with every window, print and key wait; the same file holds the two routines that take a thing out of
a pack and close its gaps, as digests of a made-up record. `rules19.py` also records the sounds the view's composer asks
for when a missile is stopped.

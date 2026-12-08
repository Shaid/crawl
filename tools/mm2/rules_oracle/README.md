# Might & Magic II (Amiga) rules oracle

Runs single routines from the retail `mm2` executable (`data/mm2/amiga/data/mm2`) under a Unicorn
68000 core and records what the game reads, writes and returns. Nothing here emulates the Amiga:
UI/text/key-wait callees are replaced by logging stubs. Ground truth for `tools/mm2/rules.ts`;
results and offsets in `docs/mm2/amiga/game-rules.md`.

```sh
python3 -m venv tools/mm2/rules_oracle/.venv && tools/mm2/rules_oracle/.venv/bin/pip install unicorn capstone
tools/mm2/rules_oracle/gen_vectors.sh          # full sets -> generated/ (gitignored), subsets -> vectors/
npx vitest run tools/mm2/__tests__/rules.test.ts
```

| File | Purpose |
|---|---|
| `emu.py` | root-hunk loader (CODE/DATA + contiguous BSS, `A4 = DATA+0x7FFE`), C-call helper, function stubs (`quiet=True` stubs are not logged; a stub's own writes via `e.w8/w16/w32` become part of the recorded write footprint) |
| `harness.py` | per-call recorder: input footprint, written bytes, return value, stub log |
| `rules4.py` | pass 3 generators (spells, item use, equip, clock; merges its units into `rules.UNITS`, same CLI) |
| `rules5.py` | pass 4 generators (overlay hunk: character creation, table loaders, attrib load; doors, shop, cast charge, 16 more non-combat spells; merges into `rules.UNITS`, same CLI) |
| `rules6.py` | pass 5 generators (undead engine, monster leaves, advance, shop sell/examine, party pool, Hall loop via `Emu.call_range(frame=)` + `Rec.run(call_fn=)`; merges into `rules.UNITS`) |
| `rules7.py` | pass 6 generators (exchange stats, roster party toggle, chest disarm, trap damage) |
| `rules8.py` | pass 7: the event.dat script interpreter (`evcell`: synthetic event files, committed subset; `evretail`: every triplet of the user's event.dat, `generated/` only), game-rules 16 |
| `rules9.py` | pass 8: the town services of opcode 0x0E run whole with key scripts (`svcinn`, `svctrain`, `svctemple`, `svcguild`, `svcshop`; the key stub records the keys consumed), game-rules 17 |
| `rules10.py` | pass 9: the play screen as the game draws it (`uiscreen`: CODE+0x60F4 frame, 0x560A status line, 0x6150 party lines, 0x5D54 / 0x5E28 right panel, 0x54F2 message line run whole; the graphics.library glue stubs Move / Text / SetAPen / SetBPen / SetDrMd / Draw record a 40 x 24 cell picture; vectors hold synthetic inputs and per-row hashes / pens only), game-rules 18 |
| `rules11.py` | pass 10: the front end (`feroster` CODE+0x826 roster screen, `feinn` 0x1A1F8 the inn's hand-over, `fecreate` OVL+0x277E creation, `feview` OVL+0x37FE roster viewer, `femenu` OVL+0x2DDA title menu loop, `fetext` its text pages, `feintro` OVL+0x2AC0 title animation, `feglobe` OVL+0x7F4 globe.32 unpack): whole routines with key scripts, the two drawing pages recorded as cell pictures (BltBitMap modelled), a picture hash at every key read; synthetic inputs only, game-rules 19 |
| `rules12.py` | pass 11: the main loop and the world round (`mainloop` CODE+0xF1C whole from its key read, `mlpass` 0x9424 passability, `mlcells` 0x19D6 view cells, `mlpages` 0x2546 page cache, `mlrest` 0x19E20 rest command, `mlchest` 0x4800 search + 0x1B19C chest screen): whole routines with key scripts on a coherent random world state; stubs that read state count those reads (`emu.py` `on_read`, `harness.py` `track_reads`); committed subsets keep the first vectors of each rare branch; game-rules 20 |
| `rules13.py`, `rules14.py` | pass 12: the battle command menu CODE+0x119C2 (`bcmenu`) and the town services II of opcode 0x0E (`svc*`), game-rules 21 |
| `rules15.py` | pass 13: the control room CODE+0x14EA4 (`ctlroom`: the routine whole with raw-key scripts and idle polls, the picture at every key wait; its two constant words are overwritten with synthetic ones in the harness's copy of the code, never read into a vector) and the map loader CODE+0x1B2A (`mlgoto`, `mlgotoretail` with the user's attrib.dat, generated/ only); `subset` keeps one vector per ending and host-call sequence first; game-rules 22 |
| `rules16.py` | pass 14: the sound player CODE+0x6FB8 / CODE+0x77AA / CODE+0x76AC and the audio start-up CODE+0x7070 / 0x766E (`sndinit`, `sndplay` synthetic scripts, `sndretail` the game's ten sounds, generated/ only, committed as request-stream hashes by `hashes`), the title tune OVL+0x2AC0 mode 0 (`sndtune`, `sndtuneretail`), with audio.device and dos stubbed as a request log; the battle menu's character sheet CODE+0x907A and options screen CODE+0x13CCE run whole over a synthetic screen (`bcsheet`, `bcopts`); game-rules 23 |
| `rules17.py` | pass 15: the town services of event opcode 0x0E run whole (`pic*`: inn, training, temple, guild, blacksmith, tavern and the services II) and the main loop's explore commands (`exp*`: options CODE+0x13CCE, dismiss 0x141F4, exchange 0x20F58, M 0x223A, sheet / quick reference 0x907A) with nothing quiet but the operating system: the text routines draw into a two-page cell model (ScrollRaster included), str.dat is synthetic (`synth_strdat`), both pages hashed at every key wait; `trace UNIT N` for a coverage run, `pack` keeps 16 vectors with the footprint as runs. The TS side runs these on the remake's own 68000 interpreter (`../m68k.ts`, `../cpu.ts`); game-rules 24 |
| `rules20.py` | pass 18: remake pieces graded code / hyp run whole (`retreat` CODE+0x11646, `mhit` the melee hit's application CODE+0xFF42, `gameover` CODE+0x5376 -> 0x14106 with the text layer as the game's code and the picture at its key wait, `mverb` the monster spell verbs 9, 11-14, 29, `mspecial` CODE+0x1042C); `pack` keeps a spread of call kinds with the footprint as runs; game-rules 29 |
| `rules21.py` | pass 19: the right panel's protection redraw CODE+0x5E28 with its mini map run whole (`exppanel`), inventory M3 |
| `rules22.py` | pass 20: the non-combat spell dispatcher CODE+0xCD90 with its 41 handlers run whole, prompts and messages real (`expspell`: the dispatcher alone; `expcast`: the sheet's cast CODE+0x6E08 around it); synthetic world bytes and tables (Fly, Nature's Gate, Detect Magic cells, level bases); the M screen CODE+0x223A is a logged host call `mscreen`; D0 not recorded; inventory M3 / R1 |
| `rules23.py` | pass 21 (inventory M5): the view redraw CODE+0x53A0 on the game's own view cells (the map loader on a second emulator, then CODE+0x5636 / 0x19D6 per square): `viewsweep OUTDIR` every square, facing, light 0 / 5 and night of the user's 60 screens (122,880 redraws, one file per screen, page digests; generated/ only), `viewmap` the same on synthetic maps with random view tables (committed subset); `expmap` M CODE+0x223A with marked squares (committed subset); new stub: WritePixel CODE+0x2584A (`pixel`, the night sky) |
| `rules.py` | vector generators per unit (`rules.py UNIT OUT.json --n N`, `rules.py subset IN OUT.gz --n N`) |
| `replay.py` | replay one recorded vector with a trace of `rand()` calls |
| `resolve_asm.py`, `funcs.py`, `v.py`, `summ.py`, `lab.sh`, `show.sh` | listing helpers over the IRA disassembly (`data/mm2/amiga/mm2.asm`, gitignored; build it from the root hunks only: IRA rejects `HUNK_OVERLAY`, so `head -c $((0x28818)) mm2 > mm2root`, set `CODE $18 - $2593C` in the `.cnf`, then `resolve_asm.py`) |

Vectors never contain the user's retail data except the monster-record bytes a routine read (the
committed subsets use synthetic records only) and the executable's own constant tables. Pass 2
units (`encgroup` ... `traincost` in `rules.py`) write synthetic monster and item tables at the
addresses the overlay loader would use (`A4-30658` monsters pointer, `A4-16126` items); action/UI
callees (party command menu CODE+0x119C2, monster leaf actions, bribe payments, key input) are
logged stubs whose scripted answers are stored in the vector and replayed by the port.
Do not commit `.venv/` (ignored).

Pass 3 (`rules4.py`) runs spell handlers through the real dispatchers CODE+0xCD90 / 0xCFD0 and the real `partyEffect`; only key input (CODE+0x97A2, 0x42AA) and `damage_monster` / `monster_dies` are scripted. Pass 4 (`rules5.py`) maps the overlay hunk (file `0x28854`, `emu.OVL_BASE`; call overlay routines with `OVL_REL + off`). It reaches the root libc through the A4 jump table already present in DATA, so only `Emu.stub_libc` (file read CODE+0x2117E, alloc CODE+0x23E5C) is needed; `Emu.call_range` runs a fragment of a larger routine (the table loaders inside the startup function).

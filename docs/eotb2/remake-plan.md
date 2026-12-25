# Eye of the Beholder II (DOS): remake plan

Aim: a second title on the EOB1 engine (`tools/eotb/`), with EOB2's own rules proved against `START.EXE` before they
are used. Nothing of EOB2 is playable yet.

## What START.EXE shares with EOB.EXE (`tools/eotb/rules_oracle/eotb2_map.py`)

215 routines named in EOB1's port were compared (instructions, with data and code addresses left out; as of round 21):

| Result | Routines | What it proves |
|--------|----------|----------------|
| same instructions | 6 (dice, monster alert, strength text, two direction helpers, one button drawing) | only that the instructions match: numbers of 0x100 and above are left out of the comparison |
| close (85% or more) | 37 | a starting point for reading |
| changed or not found | 172 | nothing; many may be the same rule compiled another way or with other record sizes |

Run on the harness:

- **Random numbers** (`rand`): 100 of 100 EOB1 vectors equal on START.EXE (0162a3); null control 0 of 100. The store
  order of the two seed words differs, the result does not.
- **Dice** (`roll`): 298 of 300 equal, although the instructions "match": EOB2 divides the draw by 0x8000 where EOB1
  divides by 0x7fff. With 0x8000 all 300 are as START.EXE gives. EOB2's port needs its own divisor.

The second result is why no routine is to be shared on the strength of the comparison alone.

## EOB1's vector sets on both programs (`rules_oracle/eotb2_vectors.py`)

Each set runs on `EOB.EXE` as recorded, then the same made-up state is given to both programs with every address moved
to EOB2's, and EOB2's result is compared with EOB1's. A set is run only where EOB2's routine has been read.

| Set | Cases | START.EXE as EOB.EXE | What differs |
|-----|-------|----------------------|--------------|
| rand | 100 | 100 | nothing |
| roll | 300 | 298 | the dice divide by 0x8000 |
| pass_ (may the party step) | 400 | 400 | nothing for wall numbers below 70; EOB2 has a further rule for wall 0x4A (below) |
| move | 400 | 252 whole, 148 state only | every refused step alike; a taken step writes the same position and counter but does not call the text print EOB1 does, and can rewrite the square entered |
| turn | 40 | 40 | EOB2 marks one more thing for redrawing |
| item-make | 60 | 60 | 600 item records, not 500 (no case fills the table) |
| pass_ with 9-byte blocks (null control) | 400 | 203 | |

The other sets (door, click, vm, force, level, revisit, every item set but item-make, chr-*, mon-*, mis-*, spl-*,
camp-*, chargen-*, create-screen, deco, decor, scene, drop, meetings, adl) were **not run**: their routines read
character, monster or table data whose EOB2 layout is not mapped, or no EOB2 routine has been identified. Nothing is
known about whether they pass.

## Where EOB2 is known to differ (read from the code; harness only where the table above says)

| Thing | EOB1 | EOB2 |
|-------|------|------|
| dice | divides by 0x7fff | 0x8000 |
| level block record | 9 bytes at DS:B894 | 10 bytes at DS:A360, walls and flags at the same offsets |
| position, facing | DS:FBCA, FBCC | DS:6DD2, 6DD4 |
| wall flags, step table | DS:194B, 1790 | DS:2268, 20E9 |
| the side met by a step | a table | facing xor 2 |
| character record | 0xF3 bytes at DS:F580 | 0x159 bytes at DS:E608; character timers at +0x113 and +0x13B (EOB1 +0xAD, +0xD5) |
| item records | 500 of 14 bytes | 600 of 14 bytes, at DS:71CA |
| entering a square (24ec:0076) | leave and enter scripts | the same, plus: a sound text every fourth step, a square whose first wall is 0x1A has its four walls cleared |
| passability (file image 0x1E2D1) | the wall's passable flag and no monster | also: wall 0x4A from the party's square consults a list of up to five places (purpose not traced) |

## A first round that gives something playable

"Walk level 1": the party moves through EOB2's first level in the EOB1 engine's screen, with its walls and doors seen,
and nothing that has not been proved.

1. A game profile for the engine: the addresses and record sizes above as data, so that `rules.ts` movement, turning
   and passability run for both titles, with the dice divisor a field of the profile. The two vector runs are the gate.
2. Level entry: EOB2's `.MAZ` and `.INF` read by our own code and compared with what `START.EXE`'s loader leaves in
   the block array (harness). The current `.INF` notes cite ScummVM; re-derive what the round uses from the loader.
3. The view: wall sets from `tools/eotb2/`, scene routines 679a's EOB2 counterparts (0ad0 and 1091 are close) checked
   against EOB1's scene and deco sets after their tables are mapped.
4. Doors: find and harness EOB2's door routines (the static match for them is not to be trusted: 0.35 to 0.42).
5. Screen: EOB2's play screen pages and movement buttons; a labelled stand-in party, no inventory.

Not in the round, and said on screen: scripts (nothing triggers), monsters, items, camp. Round 2 is the script
interpreter (30 opcodes against EOB1's 26): it decides what makes a level playable.

## After that

1. Items, then monsters and combat, then spells and camp (the character record map comes first).
2. Creation and the import of an EOB1 party.
3. EOB2's own parts with nothing to share: dialogue scenes, sub-levels and the portals.

## Not looked at

The script opcodes themselves (`TODO.md` `eotb2-remake-vm`: the run loop at linear 0x27B47 accepts 30, read from
the code), the save format, XGA.OVL, the spell list beyond EOB1's.

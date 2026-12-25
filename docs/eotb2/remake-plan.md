# Eye of the Beholder II (DOS): remake plan

Aim: a second title on the EOB1 engine (`tools/eotb/`), with EOB2's own rules proved against `START.EXE` before they
are used. Nothing of EOB2 is playable yet.

## What START.EXE shares with EOB.EXE (`tools/eotb/rules_oracle/eotb2_map.py`)

181 routines named in EOB1's port were compared (instructions, with data and code addresses left out):

| Result | Routines | What it proves |
|--------|----------|----------------|
| same instructions | 4 (dice 182c:0458, 18e6:03fe, 27a6:0314, 27a6:0f61) | only that the instructions match: numbers of 0x100 and above are left out of the comparison |
| close (85% or more) | 27 | a starting point for reading |
| changed or not found | 150 | nothing; many may be the same rule compiled another way or with other record sizes |

Run on the harness:

- **Random numbers** (`rand`): 100 of 100 EOB1 vectors equal on START.EXE (0162a3); null control 0 of 100. The store
  order of the two seed words differs, the result does not.
- **Dice** (`roll`): 298 of 300 equal, although the instructions "match": EOB2 divides the draw by 0x8000 where EOB1
  divides by 0x7fff. With 0x8000 all 300 are as START.EXE gives. EOB2's port needs its own divisor.

The second result is why no routine is to be shared on the strength of the comparison alone.

## Order of work

1. Data-segment map: for each routine to be shared, the addresses of its tables and records in START.EXE (the close and
   same routines give the first pairs). The oracle then runs EOB1's vector units at START.EXE's addresses through that
   map; `exe.py` already loads START.EXE (`EOB_EXE`).
2. Records: character, item, monster and level-block sizes and fields; the vector units build state by these.
3. Movement, clicks, script VM (EOB2 adds and changes opcodes: trace the table first), level entry. This is the first
   playable slice: walk a level with doors and scripts.
4. View: wall sets, decorations and doors (EOB2's formats are in `dosvga/data-structure.md`; 679a:0ad0 and 1091 are
   close to EOB1's scene routines).
5. Items, monsters, combat, spells, camp; then creation and the import of an EOB1 party.
6. EOB2's own parts with nothing to share: dialogue scenes, the multiple sub-levels, the portals.

## Not looked at

The script opcodes themselves (`TODO.md` `eotb2-remake-vm`: the run loop at linear 0x27B47 accepts 30, read from
the code), the save format, XGA.OVL, the spell list beyond EOB1's.

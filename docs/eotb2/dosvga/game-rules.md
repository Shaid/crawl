# Eye of the Beholder II (DOS): rules read from `START.EXE`

Addresses: `0x.....` = place in the loaded image as `tools/eotb/rules_oracle/exe.py` lays it out; `DS:....` = data
segment offset. Port: `tools/eotb2/remake/{rules,level}.ts`; vectors: `tools/eotb2/rules_oracle/` (made-up state
only); tests: `tools/eotb2/__tests__/`. No ScummVM source was used.

## 1. Profile (what differs from the first game)

| Thing | EOB1 | EOB2 |
|-------|------|------|
| level block | 9 bytes at DS:B894 | 10 bytes at DS:A360, flags u16 |
| position, facing | DS:FBCA, FBCC | DS:6DD2, 6DD4 |
| seed, dice divisor | DS:8784, 0x7FFF | DS:6962, 0x8000 |
| wall tables | 70 walls | 80 walls: view type DS:2178, decoration 21C8, special 2218, flags 2268 |
| side met by a step | table | facing xor 2 |

## 2. Movement (harness)

- Passability `0x1E2D1`: the wall's flag 1 and no monster. Wall **0x4A**, asked from the party's own square: if the
  square ahead is one of the five entries (6 bytes each) at DS:9346, `0x243FC` empties its four walls and the entry,
  and the square counts as wall 0. The entries are the party's walls of force: the routine behind `0x243FC` builds
  one on an empty square ahead (code; that routine is not ported, so the list stays empty in the remake).
- Entering a square `0x24F36`: leave script, footfall text every fourth step (DS:5A28), enter script; then a square
  whose first wall is 0x1A loses all four walls.
- A step sets DS:DF2C; turns set DS:DF24, DF2C and D0AA.

## 3. Doors (harness) and the wall ahead

- Three doors can move at once: 3-byte slots (square, direction) at DS:929C. `0x250C9` starts one (with no slot left
  the door jumps to its end); `0x27F68` is the timer's step; `0x252F9` closes unless a monster **or the party** is on
  the square; `0x25326` toggles. The first game has one door at a time.
- Click `0x259E1` -> `0x25941`: handlers by special type at DS:5A75. Ported: 1 (door button), 2-4 and 8 (switches), 6
  (stuck door), 7 and 9 (script). Not ported: 5 (forcing, needs characters), 10 (niche).

## 4. Level entry

See `data-structure.md` § "What the program's loader reads". A new game is level 4, sub-level 0, square 0xAB (11,5),
facing south (`0x1CBA6`, code).

## 5. View and screen

- Wall tile map: compositor at unit 6000 offset 0x4BA, equal to `tools/eotb/renderer.ts` with "wall flags bit 8 is a
  door" (`tools/eotb/view_oracle/walls.py`, `walls2` vectors, earlier round).
- The program's button records are at DS:39B8, 0x3C bytes each; 50-55 (step and turn) and 59 (view) have the
  rectangles of the first game's and lie on the arrows of `PLAYFLD.CPS` (seen in the browser).

## 6. Level scripts (harness)

- Run loop `0x27AA9`: opcodes 0xFF..0xE2, handler table DS:5AB1; other bytes are skipped. A square's script runs
  when the trigger flag is in `(flags >> 3) | 0xE0`. Offsets (square list, jumps, calls) are relative to the script
  data: the part of the `.INF` behind the 30 monsters (14 bytes each, after the slot/ticks pairs) up to the square list
  (`level.ts` `scriptData`, equal to the loader's copy on every level).
- Conditions (0xEE) are postfix up to 0xEE. A literal number is 0xD2 and a word; bytes that name no term push nothing.
- Messages are text number n of a string table; the script data's first word is the table's offset.
- Level change (0xEC 0xE5): level, sub-level, square, facing. Sub-levels of one `.INF` differ in maze, wall set, door
  entries and wall records; script data and square list are shared.
- Ported and compared: walls, doors, teleporting the party, flags, turning, sound, jump / call / return / end,
  conditions on walls, squares, flags, facing, trigger, answer and dice, messages, level change.
- Stepped over and reported (they act only on what the remake lacks): monsters created, moved or changed; items
  created, moved, taken, removed, identified or thrown; damage; experience; pictures.
- The script ends and says why (never guessed): a condition about items, monsters, characters or an earlier answer;
  the special scenes (0xE6, 0xE2); a conversation that asks for an answer (0xE3 0xD8).

Coverage: 1,480 made-up scripts equal (20 more did not return in the harness). Of the user's scripted squares, run
once each from a fresh entry with trigger-matching flags: 721 leave the same walls, flags and party as the program,
244 stop at something not ported (164 items, 45 characters, 15 answers, 10 monsters, 10 other), 82 did not return in
the harness and are not compared.

## 7. Door timer

Timer 12 of the program's table (DS:5BFC, 16 bytes each) calls `0x27F68` every 5 clock ticks.

## 8. Not established

Door and decoration drawing, the compass, where on a door the button is, the storing of a level that is left (the
remake keeps walls and square flags; the program's own routine is not ported), monsters, items, characters, camp.

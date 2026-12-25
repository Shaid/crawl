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

## 6. Not established

Door and decoration drawing, the compass, the door timer's rate (the remake uses 5 ticks of 55 ms, hyp), where on a
door the button is, scripts, monsters, items, characters, camp.

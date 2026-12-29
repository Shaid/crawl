# Wizardry 7 Gold: open items

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| w7-pic-packed | open | Decode the seven `MON` files that start with a length word (00, 01, 12, 60-63) | pc/data-structure.md "Framed pictures" | 2026-12-29 game-re |
| w7-fonts-ports | open | `VBFONT`, `VCFONT`, `VCPORT`, `VPORT`, `VMPNTR`, `PORTDATA.VGA` | pc/data-structure.md "Not used by this program" | 2026-12-29 game-re |
| w7-records | open | Record layouts of the `SCENARIO.GLD` sections other than maps (2) and square records (3); of the picture records (section 8) only the two position arrays are known | pc/data-structure.md "Containers", "First-person view" | 2026-12-29 game-re |
| w7-square-kinds | open | Square records not ported: kinds 6, 14, 18, 21, 22, 24 (person form), the screens behind 3, 4, 5, 9, 12, and what the party's commands do with 7, 8, 19, 25 (search, use, locks) | pc/data-structure.md "Square records" | 2026-12-29 game-re |
| w7-change-log | open | The changes to a level are logged and replayed on reload (0x437ADC / 0x41379D); the port keeps the changed maze instead, not compared | pc/data-structure.md "Square records" | 2026-12-29 game-re |
| w7-maze-fields | open | Untraced bytes of the maze record and most values of the feature field | pc/data-structure.md "Maze" | 2026-12-29 game-re |
| w7-kept-slots | open | Which picture stays in slot 12 / 13 where the level's set-up loads none (sky objects in towns, a guess) | pc/data-structure.md "First-person view" | 2026-12-29 game-re |
| w7-view-events | open | The view port leaves out the thing at the looked-at square, drifting sky objects and the animation phase | pc/data-structure.md "First-person view" | 2026-12-29 game-re |
| w7-msg-codes | open | Meaning of bytes inside a message and which code asks for which number; the DOS reader is not compared with DS.EXE | pc/data-structure.md "Messages" | 2026-12-29 game-re |
| w7-start | open | Where a new game puts the party (the walker chooses a square) | plan.md | 2026-12-29 game-re |
| w7-bmp-art | open | The bitmaps the program really draws differ from the `.VGA` art (and `OCAVDATA` sizes differ); port 0x427764 if the walker should show them | pc/data-structure.md "Environment sets" | 2026-12-29 game-re |
| w7-play-check | blocked:user | Nothing is compared with the running game | plan.md | 2026-12-29 game-re |

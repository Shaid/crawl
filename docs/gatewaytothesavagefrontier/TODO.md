# Gateway to the Savage Frontier — open work

Single status surface for this game (Amiga only). See
`docs/gatewaytothesavagefrontier/amiga/data-structure.md` and
`docs/goldbox-glib-format.md`; this file only tracks what is open.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| gsf-ecl-8-unresolved | open | 7/30 levels have no reachable static wallset-load hit and no `NEWECL` target (level 21 resolves only slot1=18); overlaps the non-dungeon levels 21-26 | data-structure.md §4 | 2026-11-18 game-re |
| gsf-full-catalog | open | Still open: monster / item / spc record files (the character record is in data-structure 7.4, code grade), colours of images without a palette block, `SLBR` libraries, `ITEMS.DAT` | data-structure.md "File catalog", 7.4 | 2026-12-25 game-re |
| gsf-vm-code-commands | open | Still code only: inputNumber, menuDown, showEncounter, clearMonsters, encounter, program, askMember, the drop of a marked member, most engine calls | data-structure.md 8.3, 11.4, 23.4 | 2026-12-26 game-re |
| gsf-view-pixels | blocked:screenshot of a known square from the running game | Draw list is harness-verified; the pixel output, image clipping and the palette in use are not compared with the game | data-structure.md 9 | 2026-12-25 game-re |
| gsf-spells-effects | open | Effect handlers 80, 83 (a monster each), 11, 13, 23, 35, 69 (spells); effects not heard in ordinary attacks and script damage; casting time; standing up one off the field | data-structure.md 13.3, 25.2, 32.3 | 2026-12-26 game-re |
| gsf-combat | open | Fights indoors and out are played in the remake; open are clouds, View/Speed, a treasure menu like `0x3A65C`; the screen is code grade | data-structure.md 17, 18; remake-plan.md "Fights" | 2026-12-26 game-re |
| gsf-temple-party | open | Renaming inside modify; the scroll question on a sale `0x30192` | data-structure.md 20-21, 23.2, 24, 31.4; remake-plan.md "Play bot" | 2026-12-26 game-re |
| gsf-remake-play-check | blocked:a play of the opening in the running game | The remake (rounds 1-4) is not compared with the game: text layout and paging, encounter sprites, when pictures are cleared, the hit points shown | remake-plan.md "Where it stands" | 2026-12-25 game-re |
| gsf-remake-after-combat | open | A dungeon fight writes the script's words (code grade); what scripts read after a shop or temple, and after outdoor fights, is not done | data-structure.md 17; remake-plan.md "Deliberate differences" | 2026-12-25 game-re |
| gsf-walker-outdoor | open | The walker page still shows the outdoor levels 21-26 as mazes; it should draw the tile map | data-structure.md 22 | 2026-12-26 game-re |
| gsf-ending | open | `program 8` (one script site, once a game): the ending `0x2217E` is not traced; the remake shows a stand-in | data-structure.md 32.4 | 2026-12-26 game-re |
| gsf-cloud-cold | open | Cloud on ground of kind `0x1C` (spell `0x5B`, level 5: no party can memorise it) | data-structure.md 29, 32.1 | 2026-12-26 game-re |
| gsf-item-spell-98 | open | The one item spell not ported (one item): targets from the line routine `0x3D424` | data-structure.md 32.1 | 2026-12-26 game-re |
| gsf-item-magic-use | open | Rare reports: an item's own magic on readying, an item effect number above 0x7F under remove curse, the effect-end cases of dispel and slow poison | remake/sheet.ts, casting.ts `unported` | 2026-12-26 game-re |

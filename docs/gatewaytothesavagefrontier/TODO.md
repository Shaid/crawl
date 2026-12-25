# Gateway to the Savage Frontier — open work

Single status surface for this game (Amiga only). See
`docs/gatewaytothesavagefrontier/amiga/data-structure.md` and
`docs/goldbox-glib-format.md`; this file only tracks what is open.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| gsf-geo-21-26-encoding | open | GEO levels 21-26 score 0% on wall adjacency (S/W planes all zero, `doorN`=1 in ~236/256 cells) — not dungeon grids; decode the (likely overland) encoding | data-structure.md §3 correction (2026-11-18) | 2026-11-18 game-re |
| gsf-ecl-8-unresolved | open | 7/30 levels have no reachable static wallset-load hit and no `NEWECL` target (level 21 resolves only slot1=18); overlaps the non-dungeon levels 21-26 | data-structure.md §4 | 2026-11-18 game-re |
| gsf-full-catalog | open | Still open: monster / item / spc record files (the character record is in data-structure 7.4, code grade), colours of images without a palette block, `SLBR` libraries, `ITEMS.DAT` | data-structure.md "File catalog", 7.4 | 2026-12-25 game-re |
| gsf-vm-code-commands | open | Still code only: inputNumber, menuDown, showEncounter, addMonsters, clearMonsters, encounter, treasure, addCompanion, program, askMember, dropMember, most engine calls (`0x080F` money change not ported) | data-structure.md 8.3, 11.4 | 2026-12-25 game-re |
| gsf-view-pixels | blocked:screenshot of a known square from the running game | Draw list is harness-verified; the pixel output, image clipping and the palette in use are not compared with the game | data-structure.md 9 | 2026-12-25 game-re |
| gsf-spells-effects | open | No spell can be cast in a fight: port and harness `0x3CFAA` in combat, its per-spell routines (dispatch through the pointer at `A4-0x293E`), saving throws and target picking; effects at each moment and at start/end, item magic, scribing | data-structure.md 13.3, 15; remake-plan.md "Combat routines" | 2026-12-25 game-re |
| gsf-combat | open | Dungeon fights are played in the remake; open are effect moments, clouds, turning undead, item use, View/Speed, the wilderness field, outdoor fights, a treasure menu like `0x3A65C`; difficulty scaling and the screen are code grade | data-structure.md 17, 18; remake-plan.md "Fights" | 2026-12-25 game-re |
| gsf-remake-play-check | blocked:a play of the opening in the running game | The remake (rounds 1-4) is not compared with the game: text layout and paging, encounter sprites, when pictures are cleared, the hit points shown | remake-plan.md "Where it stands" | 2026-12-25 game-re |
| gsf-remake-after-combat | deferred:shop and temple rounds | A dungeon fight now writes the script's words (code grade); what scripts read after a shop or temple, and after outdoor fights, is not done | data-structure.md 17; remake-plan.md "Deliberate differences" | 2026-12-25 game-re |

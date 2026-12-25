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
| gsf-spells-effects | open | Spell routines beyond healing and the common effect one, immunity, what an effect does at each moment and as it starts and ends, item magic, scribing | data-structure.md 13.3, 15 | 2026-12-25 game-re |
| gsf-combat | open | Turns: computer AI `0x174A2` (target, sight, movement), player menu `0x13DFC`, wrapper `0x18C90`, end of round `0x14144`, wilderness field; no fight in the remake yet (rules and dungeon field are done) | data-structure.md 15, 16; remake-plan.md "Combat routines" | 2026-12-25 game-re |
| gsf-remake-play-check | blocked:a play of the opening in the running game | The remake (rounds 1-4) is not compared with the game: text layout and paging, encounter sprites, when pictures are cleared, the hit points shown | remake-plan.md "Where it stands" | 2026-12-25 game-re |
| gsf-remake-after-combat | deferred:remake round 6 | What scripts read after a fight, shop or temple; the stand-ins change no words | remake-plan.md "Deliberate differences" | 2026-12-25 game-re |

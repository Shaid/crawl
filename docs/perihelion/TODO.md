# Perihelion — open work

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| peri-scaffold | open | Extractor that parses `Table.Dat` and labels the 96 files (data moved to `data/perihelion/amiga/` and game registered 2026-11-21) | plan.md § Step 0; data-structure.md § File naming scheme | 2026-11-21 |
| peri-selfpacked | open | Depack `005810FA00005344` (own header: 40,000 unpacked / 21,315 packed); find the decruncher in `Boot.Exe` | data-structure.md § File naming scheme | 2026-11-21 recon |
| peri-ingame-check | blocked:user | Compare walker frames with the game: see data-structure.md § First-person dungeons → In-game checks | walker frames in build/cache/perihelion/walker-frames/ | 2026-11-21 |
| peri-dungeon-names | open | Level names are the music-module titles (`innercity`, `inside.colony` …); find the in-game location names (fan maps suggest Watchtower Colony = dungeon 2) | games-perihelion.ts | 2026-11-21 |
| peri-event-handlers | open | What the native handlers of lists 7-9 and `$C1C18` do, including which events clear which door lock (`$C163A`) and set progress; needed before locked doors can open in play | data-structure.md § Event lists | 2026-12-25 |
| peri-combat | open | Tactical battle rules on the overhead maps (`$D8C00`-`$E0000`), 600-B character / monster records; no routine harnessed yet | plan.md § Main routines | 2026-12-25 |
| peri-exits | open | Exit squares (6): the leave prompt `$BDF52` and the location travel screen `$E0774` are not followed by the walker | data-structure.md § Teleports, ladders and door locks | 2026-12-25 |
| peri-anim | open | Decode the 6 IFF ANIM banks; identify the `map.wind` tail, `00770EA4...`, the graphics parts of `01461308...` and the head of the effect bank `0277022E...` | data-structure.md § Audio and IFF banks | 2026-12-25 |

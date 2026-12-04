# MM1 — open work

**MAZEDATA.DTA is SOLVED** (55/55 screens, byte-exact vs Vairn's independent
decoder and the disk file). **WALLPIX.DTA + MONPIX.DTA are SOLVED** (18 wall
sets / 216 frustum slices + 76 monster portraits, 94/94 entries 0-remainder,
ported from ScummVM's mm1 engine — an earlier `.DTA` container off-by-one
undercounted both files by one entry each, silently dropping WALLPIX entry
17 and MONPIX entry 75 (the aquatic-monster portrait); fixed in `dta.py`).
**ROSTER.DTA + SCREEN0-9 are SOLVED**
(18 starter characters, 10 title screens); **MM.RSM documented** as the
overlay-loader symbol table (412 symbols — an earlier scan bug undercounted
this at 22 by desyncing past each symbol's address field; address encoding
still open);
**GACARD.DTA documented** as copy-protection state (1 byte). **ITEM and
MONSTER tables are SOLVED** (MM.EXE +0x19B2A 255×24 and +0x1B312 195×32,
byte-exact 255/255 and 195/195 vs ScummVM's transcription); **spells are
documented** (no binary table — code + string pool). **`.OVR` overlays:
container/selection-fields/text SOLVED**, and the **data-segment header +
script behavior are now SOLVED too** (55/55 size invariant, 387 text
strings extracted, wall entries match Vairn doc 24 byte-for-byte; the
data-segment field table and the special-cell dispatch mechanism — door
checks, exits, flag-gated encounters, generic encounter fallback — are
confirmed byte-exact against ScummVM's `maps/map.h` `DataOffset` enum and
`mapNN.cpp` per-map classes, with the `.OVR`→`mapNN.cpp` mapping solved
for all 55 files via the literal slug string in each map constructor). The
overlay **code is now executed** in the Unicorn harness (rules pass 4: dispatcher, handlers, per-map event table `ovr-events.json`; see `game-rules.md` § 5) — behaviour is derived from the game's own bytes, not from ScummVM. See
`docs/mm1/dosega/data-structure.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| mm1-ovr-code | open (event table 94.6 % covered since 2026-11-26; 29 of 628 handlers keep unreached code) | Reach the remaining gated handler paths (AREAE1 f53d, AREAE2 f5F4, AREAC4 f586, CAVE8 f4E3, AREAE4 f607, WHITEW f767 ...: per-handler constraint solving, section 6.6; the old 100 %-unreached handlers were a harness stub bug, now fixed) and harness the terminal screens' own code (`statue` 0x276C, `loadnext` chain 0x509D, `getinfo` 0x46CB CLOSED 2026-11-26 section 6.3; `encounter` wrapper 0x2F87 still open) | game-rules.md § 5.1-5.2; `rules_oracle/ovr_events.py`, `export-events.ts` | 2026-11-26 game-re |
| mm1-rules-world | open (town services, trap effect, bit-7 question closed; skills / chest flow / class sites remain) | Thievery/skills (CLOSED 2026-11-26: the only skill byte +0x6C is read by pick-lock and the chest, sections 6.1/6.5), class-dependent sites CLOSED (`equip` / `poption` run whole, `frommiss` was never a class site: section 6.2), `statue` / `gatgold` CLOSED (6.3, 6.5); remaining: trap-effect variants outside the chest, food outside rest | game-rules.md § 5.3-5.5 | 2026-11-26 game-re |
| mm1-live-capture | open | DOSBox screenshot of real walls/monsters/title screens as a stronger visual oracle than the structural checks (no DOSBox in this environment yet) | data-structure.md § "Still open" | 2026-08-14 game-re |
| mm1-drawscene-port | open | Reimplement the MM1 scene drawing from the game's own data (do NOT port ScummVM `GameView::drawScene`, which is GPL; use it only as a behaviour reference; observed layout: ARR1..ARR19: left x 0/32/72/96, front x 32/72/96/112, neighbour walls as crops of the front tile, nothing drawn when dark) to replace the borrowed MM2 frustum geometry for MM1 | `docs/mm1/audit-2026-11-13.md` finding 5; `docs/walker-mm.md` | 2026-11-18 game-re |
| mm1-start-nontown | open | Only the 5 towns have a real start (ScummVM `loadTown`); `maps.json` `entry` for other screens is the first-open-cell heuristic — find where stairs/exits place the party | data-structure.md § "Start positions" | 2026-11-18 game-re |
| mm1-combat-loop | **closed 2026-12-04** | Harness the whole battle round driver | `game-rules.md` § 7; `round.ts`, `rules_oracle/units_loop.py` (400 + 1000 vectors, 10 null controls) | 2026-12-04 remake round 1 |
| mm1-party-memory | **closed 2026-12-04** | Where the party lives in play; what a screen change resets | `data-structure.md` "Party and roster memory in play" (code grade; Algary start corrected to (14,13)) | 2026-12-04 remake round 1 |
| mm1-x86-runtime | **closed 2026-12-04** | `x86.ts` image-fetch mode (decoder lengths, `X86Unsupported`); every recorded code vector replays from the image; `rtcell` / `rtinn` record whole runs with the engine stub set (400 + 400, null controls); census of all 2204 dispatched cells: 0 unmodelled | `game-rules.md` § 8.1-8.2; `remake/runtime.ts`, `__tests__/runtime.test.ts` | 2026-12-04 remake round 2 |
| mm1-remake-events | **closed 2026-12-04** | Special cells run from the image (`stclr` -> dispatcher -> handler -> services / statue / inn), keys replayed from snapshots; terminals to the engine; DEMON gate refused | `remake-plan.md` round 2; `game-rules.md` § 8.2, 8.5 | 2026-12-04 remake round 2 |
| mm1-remake-chest | **closed 2026-12-04** | No chest screen after a battle: Search (`searchit` 0x4A28) enters 0x3740; `resorlp2` jumps to `draw`; running (`runcomb`) loses the chest | `game-rules.md` § 8.4 | 2026-12-04 remake round 2 |
| mm1-remake-explore-keys | open | The rest of `inwait`'s explore commands in the engine: U unlock (member prompt), Q, O, P, V, digits -> `viewmo` (equip / remove / trade / discard / cast / use), `qcast` outside combat | `remake-plan.md` round 3 | 2026-12-04 remake round 2 |
| mm1-remake-create | open | Character creation from the main menu (`create` 0x530C) in the engine; the roll / commit pieces are harness-verified | `remake-plan.md` round 3 | 2026-12-04 remake round 2 |
| mm1-runtime-puts | open | The `puts` cursor rule (CODE+0xBCC), `outline`'s 3BB9 -> 3BDD word copy and the `mykbhit` policy are code / hyp; harness `puts` with the video segment mapped | `game-rules.md` § 8.2 | 2026-12-04 remake round 2 |
| mm1-remake-view | open | In-shell picture: walker `MM1View` from `view().pose`, later the `tools/mm-classic` adapter | `remake-plan.md` | 2026-12-04 remake round 1 |
| mm1-loop-display-scratch | open | The display routines' own scratch writes (`pmonst` -> setmony2 DS:3CB4/38B2, `pmonname`, `pcharco`) are stubbed away in every combat unit; confirm by census that every reader sets them first (else harness `pmonst` with its writes) | `data-structure.md` "Party and roster memory in play" | 2026-12-04 remake round 1 |
| mm1-amiga-port | idea | Owner wish (2026-11-25): port Might and Magic 1 to the Amiga at some point (there was never an official Amiga release). Would build on the rules spec and the browser remake. Not scheduled. | project_end_goal_browser_remakes (remake first) | 2026-11-25 owner request |

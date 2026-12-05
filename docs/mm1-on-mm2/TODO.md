# MM1 on the MM2 engine (non-canonical, rebalanced) — open work

Design: `docs/mm1-on-mm2/design.md`. The user's fixed decisions are listed at the top of that page.

Guards that apply to every item:

- No retail text, art, audio or data is committed. Tables hold integers only.
- No copy-protection, typed-word, combination or DEMON answer is written anywhere, and nothing is designed to extract one.
- MM2's rule files are never edited.
- The engine hooks in `tools/mm2/remake/engine.ts` are optional and additive (approved 2026-12-05), added only when a round needs them.

| ID | Status | Question / deliverable (one line) | Evidence | Updated |
|----|--------|-----------------------------------|----------|---------|
| `m1m2-design` | done | Design round: inventory, translator, text, balance method, characters, art table, wiring, plan | design.md; probes `tools/mm1-on-mm2/probes/` | 2026-12-05 |
| `m1m2-user-decisions` | done | Answers to design §9 questions 1-7 | design.md §9 (answers), §1.2 hybrid | 2026-12-05 |
| `m1m2-mm2-screen-census` | done | Every place MM2's code or engine assumes a screen number or area, and the builder's handling | design.md §8 R1 note | 2026-12-05 |
| `m1m2-world` | done | R1: `world.ts` map / attrib / area ranges / town starts / exits / entry squares / door locks / special cells / empty event file; parity tests vs MM1 `Step` (71,680 indoor + 40,960 overland steps, 0 differences; 459 edge crossings) | design.md §8 R1 note; `tools/mm1-on-mm2/__tests__/world.test.ts` | 2026-12-05 |
| `m1m2-overland` | done | Hybrid overland (terrain + skills + solid edge), reachability report `reach-report.ts` -> build/m1m2-reach/ | design.md §1.2 | 2026-12-05 |
| `m1m2-x86-decode` | done | Static 8086 decoder `translate/x86-decode.ts`; equal lengths to `x86.ts` on every statically reachable non-gate handler instruction and on every executed differential instruction | design.md §8 R2 note; `__tests__/translate.test.ts` | 2026-12-05 |
| `m1m2-lift-core` | done | R2: lifter (`lift.ts`) + emitter (`emit.ts`) + builder (`events.ts`): 304 of 609 handlers translated, all `same` in the differential check; 294 untranslated (log only), 11 gate | design.md §8 R2 note | 2026-12-05 |
| `m1m2-text` | done | Load-time string copy and conversion (CR -> `@`, bit 7, `?` fallback, NUL -> 0xFF), record budget (largest 1,373 of 2,220), demotion of over-budget translations (never fired) | design.md §8 R2 note; `translate/events.ts` | 2026-12-05 |
| `m1m2-text-window` | open | Measure MM2's event text window width from its routines; decide whether MM1 strings are re-flowed | design.md §3 | 2026-12-05 |
| `m1m2-bridge` | done | R2: party size, quest bytes, scratch, square, facing. R3: member fields through `tables/fields.ts` (gold, gems, food, HP, SP, XP, stats, condition, items, resistances); chest bytes -> found buffer. R4: item (id, flags) pairs and the condition bijection | design.md §2.4, §8 R4 note | 2026-12-05 |
| `m1m2-diff` | done | Differential harness `translate/diff.ts`: shared draw stream (MM2 seed solved per draw), key scripts, texts / end / cell bit / scratch / quest / keys / draws compared; null controls (skip off by one: 17 caught; swapped strings: 91) | design.md §8 R2 note | 2026-12-05 |
| `m1m2-lift-full` | partial | R3: 522 of 598 non-gate handlers translated (521 `same` over 3,352 runs, 1 override), 76 untranslated (open items below), 11 gate by reference | design.md §8 R3 note | 2026-12-05 |
| `m1m2-ext-host` | done | `ext.ts`: R2 ops + R3 EVAL FGET FSET INSET MULTI FIGHT CSET SEARCH ENDING, paged tables (`0D F0+p`), 256 registers; XGATE in `world.ts` | design.md §2.6, §8 R3 note | 2026-12-05 |
| `m1m2-gates-by-ref` | done | R3: XGATE runs the gate cell's original handler on the user's overlay (`gate-run.ts`), keys from the engine, condition = reached the match (completion) address; effects after a match lifted from it where possible (4 overlays), else LOG; tests wrong paths only + guard (no word / match / forbid address in any table or script). DEMON not run | design.md §8 R3 note | 2026-12-05 |
| `m1m2-ending` | partial | R3: ASTRAL `f5EA` override + ENDING (worthy award with the XP scale rule, +0x7D = 0xFF, rating kept); the Gates cell (AREAB1 `f534`) translated, narrative. Open: ASTRAL `f4DF` (record budget), the rating's display, the key-card door | design.md §8 R3 note | 2026-12-05 |
| `m1m2-monsters` | done | R4: 195 records placed tier = level, record = index (+ level-10 copies, mirror 0xE0, water placeholders); conversion tables (touch, ability, tiers) at factor 1; fixed fights and wandering fights use them | design.md §8 R4 note; `__tests__/content.test.ts` | 2026-12-05 |
| `m1m2-fight-topup` | open | MM1's fixed-fight budget top-up (`encountr`) has no MM2 step; needs an extension op that runs MM1's generator into the slots | design.md §8 R4 note | 2026-12-05 |
| `m1m2-items` | partial | R4: ids in MM2's class ranges, 21 overflow items folded onto instance flags (pairs one to one), class masks for 8 classes, spell table, loot rows. Open: the user's 'extend the table beyond 256' needs rule / engine changes (the game's code takes a byte id): user decision | design.md §8 R4 note; `tables/items.ts`, `gen-items.ts` | 2026-12-05 |
| `m1m2-services` | done | R4: blacksmith / temple rate / food rows, loot rows, Fly and Nature's Gate; invented guild + mountaineering + pathfinding squares beside each inn (14 of 15: Dusk's record is full); MM2 halls have no level limit (correction) | design.md §8 R4 note; `town.ts`, `translate/services.ts` | 2026-12-05 |
| `m1m2-newgame` | done | R4: empty roster, MM2 front end (8-class creation) into Sorpigal's inn exit; saves carry `ext` and the world fingerprint (another build refuses) | design.md §8 R4 note; `shell-entry.ts` | 2026-12-05 |
| `m1m2-balance-sim` | open | R5: policy drivers for MM1 `CombatLoop` and MM2 `battleRound`; per-area samplers; metrics | design.md §4.5 | 2026-12-05 |
| `m1m2-balance-fit` | open | R5: coordinate-descent fit of band factors and per-area attrib knobs; `balance.json` (integers); wandering compensation | design.md §4.5 | 2026-12-05 |
| `m1m2-art-table` | open | R6: candidates generator, `build/` review sheet, reviewed-row gate (shared with `mm1-remaster-mm2-art` / `mm-classic-art-map`) | design.md §6 | 2026-12-05 |
| `m1m2-hooks` | done | H4 / H5 (R1), H1 (`ext.call`) and H2 (`ext.initState`, `Mm2State.ext`, event snapshot, save / restore) (R2); H3 not needed | design.md §7.2 | 2026-12-05 |
| `m1m2-shell-entry` | done | Dev registry entry needing both file sets (`dataDirs ['', 'mm1-on-mm2']`), MM1 EGA walker view, coverage rows | `tools/mm1-on-mm2/shell-entry.ts`, `view.ts` | 2026-12-05 |
| `m1m2-anti-magic` | done | Correction: MM2's collision bit 0x02 is already antimagic (rules4 / rules5 pickers); MM1's bit is copied, no hook | design.md §1.1 | 2026-12-05 |
| `m1m2-play-audit` | open | R7: end-to-end shell audit of the mode | design.md §8 | 2026-12-05 |
| `m1m2-gate-review` | open | The user reviews the 8 gated overland regions in the reachability report; opened ones go into `OPEN_GATES` | design.md §1.2; `build/m1m2-reach/report.txt` | 2026-12-05 |
| `m1m2-set10-wandering` | open | Set 10 (7 water sectors) limits MM2's wandering fights to water cells; compare with MM1's per-step roll in calibration | design.md §8 R1 note | 2026-12-05 |
| `m1m2-lift-fields` | done | R3: field bridge + expression values; 47 of 48 closed (AREAD1 `f5A1` reads the current member's field: `field:current-member`) | design.md §8 R3 note | 2026-12-05 |
| `m1m2-fixed-fights` | done | R3: 157 of 157: FIGHT + opcode 0x12 with provisional ids (`tables/monsters.ts`); differential compares MM1's parameters. R4 replaces the ids and adds the budget top-up | design.md §8 R3 note | 2026-12-05 |
| `m1m2-pending-command` | done | R3: every pending command was the search key 0xD3 -> SEARCH (A4-31052 = 0xFE, MM2's main-loop tail searches); other movement keys still refuse (none in the retail set) | design.md §8 R3 note | 2026-12-05 |
| `m1m2-flag-branches` | partial | R3: expression flags, if-conversion, dispatcher BX: 26 + 15 down to 13 flag / condition branches and 7 budget / register cases. Open: `statue` (8), `mykbhit` (4), `getinfo` (2) | design.md §8 R3 note | 2026-12-05 |
| `m1m2-sound-map` | done | R3: `tables/sounds.ts` (integers, by role), emitted as `0D id` | design.md §8 R3 note | 2026-12-05 |
| `m1m2-custom-miss` | open | Cells of overlays with their own miss path and no dispatcher entry stay cleared (no event); not reached in R3 | design.md §1.1 | 2026-12-05 |
| `m1m2-gate-text` | open | A gate's prompt and wrong-path texts are not shown (the by-reference run draws nothing); needs a text channel from the extension call or a lift of the texts before the input that never touches the word ranges | design.md §8 R3 note | 2026-12-05 |
| `m1m2-lift-rest` | open | The 76 untranslated: address forks over computed tables (12), CAVE8's digit echo `many-values:char` (9), unmodelled flag / condition branches (13), unknown written values (6), globals 3C77 / 3E12 / 3E1A / 3E2A / 3E5F / 3BB9 (8), record budget (3), budgets / registers (7), helpers (14), singles | design.md §8 R3 note | 2026-12-05 |
| `m1m2-demon` | open | DEMON's table-less gate: by reference needs its handler entry and a match criterion that is not the word (e.g. reaching `loadnext`); not run in R3 | design.md §2.5 | 2026-12-05 |

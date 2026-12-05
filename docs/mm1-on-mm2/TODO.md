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
| `m1m2-bridge` | partial | R2: party size, quest bytes <-> quest shadow, overlay data <-> scratch, square, facing (`translate/diff.ts`). Open (R3): party fields (gold / gems / food / HP / condition), items via `itemId`, found buffer | design.md §2.4, §8 R2 note | 2026-12-05 |
| `m1m2-diff` | done | Differential harness `translate/diff.ts`: shared draw stream (MM2 seed solved per draw), key scripts, texts / end / cell bit / scratch / quest / keys / draws compared; null controls (skip off by one: 17 caught; swapped strings: 91) | design.md §8 R2 note | 2026-12-05 |
| `m1m2-lift-full` | open | R3: fields, quest shadow, screen scratch, party loops, register-computed teleport tables, fixed fights, chest contents, item give / take, custom miss paths, overrides; all 611 handlers graded | design.md §2.3, §8 R3 | 2026-12-05 |
| `m1m2-ext-host` | done | `ext.ts`: STORE TEST KEY LOAD ODGET ODSET QGET QSET ERASE GOTO LOG RAND, through hook H1; state through H2 (registers, quest shadow, scratch refilled at H4) | design.md §2.6, §7.2, §8 R2 note | 2026-12-05 |
| `m1m2-gates-by-ref` | open | `X86_GATE`: typed-word / letter / combination / DEMON gates run by reference on the user's overlay; guard: no stored integer in the word ranges, no test reaches a match address | design.md §2.5 | 2026-12-05 |
| `m1m2-ending` | open | ASTRAL projectors, key-card door, worthy test, `RATING`; the Gates cell; the ending XP per the user's answer | design.md §1.3 | 2026-12-05 |
| `m1m2-monsters` | open | R4: monster conversion (§4.1) with factor 1, tier placement, ability / touch / resistance / treasure integer tables | design.md §4.1 | 2026-12-05 |
| `m1m2-items` | open | R4: item id permutation into MM2 class ranges, surplus merge, class masks for 8 classes, use powers via the spell table | design.md §1.4 | 2026-12-05 |
| `m1m2-services` | open | R4: builder-written service rows 0..4 (blacksmith stock, temple spells and rates, tavern, hall level limits); invented guild and skill-sale scripts in the project's own words | design.md §5 | 2026-12-05 |
| `m1m2-newgame` | open | New game through MM2's front end into Sorpigal; empty roster; saves with `ext` and the world fingerprint | design.md §5, §7.3 | 2026-12-05 |
| `m1m2-balance-sim` | open | R5: policy drivers for MM1 `CombatLoop` and MM2 `battleRound`; per-area samplers; metrics | design.md §4.5 | 2026-12-05 |
| `m1m2-balance-fit` | open | R5: coordinate-descent fit of band factors and per-area attrib knobs; `balance.json` (integers); wandering compensation | design.md §4.5 | 2026-12-05 |
| `m1m2-art-table` | open | R6: candidates generator, `build/` review sheet, reviewed-row gate (shared with `mm1-remaster-mm2-art` / `mm-classic-art-map`) | design.md §6 | 2026-12-05 |
| `m1m2-hooks` | done | H4 / H5 (R1), H1 (`ext.call`) and H2 (`ext.initState`, `Mm2State.ext`, event snapshot, save / restore) (R2); H3 not needed | design.md §7.2 | 2026-12-05 |
| `m1m2-shell-entry` | done | Dev registry entry needing both file sets (`dataDirs ['', 'mm1-on-mm2']`), MM1 EGA walker view, coverage rows | `tools/mm1-on-mm2/shell-entry.ts`, `view.ts` | 2026-12-05 |
| `m1m2-anti-magic` | done | Correction: MM2's collision bit 0x02 is already antimagic (rules4 / rules5 pickers); MM1's bit is copied, no hook | design.md §1.1 | 2026-12-05 |
| `m1m2-play-audit` | open | R7: end-to-end shell audit of the mode | design.md §8 | 2026-12-05 |
| `m1m2-gate-review` | open | The user reviews the 8 gated overland regions in the reachability report; opened ones go into `OPEN_GATES` | design.md §1.2; `build/m1m2-reach/report.txt` | 2026-12-05 |
| `m1m2-set10-wandering` | open | Set 10 (7 water sectors) limits MM2's wandering fights to water cells; compare with MM1's per-step roll in calibration | design.md §8 R1 note | 2026-12-05 |
| `m1m2-lift-fields` | open | R3: member field writes / reads (gold +0x39 24-bit, gems +0x31, food +0x3E, HP, condition +0x3F) and party loops with borrow chains: a multi-byte value model, mapped onto MM2 fields (48 handlers) | design.md §8 R2 note | 2026-12-05 |
| `m1m2-fixed-fights` | open | R3: fixed fights (monster tables 3C19.. written before `encountr`, 157 handlers) through the monster conversion (R4 tables) | design.md §8 R2 note | 2026-12-05 |
| `m1m2-pending-command` | open | R3: handlers that leave an `inwait` movement command in AL (13; e.g. a forced back step): translate as a move to the square behind / turn | design.md §8 R2 note | 2026-12-05 |
| `m1m2-flag-branches` | open | R3: branches on flags the one-input model loses (26) and the path budget (15); statue (8), `mykbhit` (4), `pdec`, `getinfo` | design.md §8 R2 note | 2026-12-05 |
| `m1m2-sound-map` | open | MM1 `noises` / `dosound` ids -> MM2 sound ids (the emitter's table is empty: no sound is emitted) | design.md §8 R2 note | 2026-12-05 |
| `m1m2-custom-miss` | open | Cells of overlays with their own miss path and no dispatcher entry stay cleared (no event) | design.md §1.1 | 2026-12-05 |

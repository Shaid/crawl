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
| `m1m2-x86-decode` | open | Static 8086 length / operand decoder for the translator, checked against `tools/mm1/x86.ts` image-fetch on every census instruction | design.md §2.1 | 2026-12-05 |
| `m1m2-lift-core` | open | R2: lifter + emitter for the top idioms (text, key, Y/N, teleport, same-screen move, random fight, erase, services, statue) | design.md §2.1-2.3; census §2.2 | 2026-12-05 |
| `m1m2-text` | open | Load-time string conversion (CRLF -> `@`, NUL -> 0xFF, font fallback), record budget check, `TEXT ref` overflow | design.md §3 | 2026-12-05 |
| `m1m2-text-window` | open | Measure MM2's event text window width from its routines; decide whether MM1 strings are re-flowed | design.md §3 | 2026-12-05 |
| `m1m2-bridge` | open | MM1 <-> MM2 observable-state bridge (party fields, condition classes, items via `itemId`, position, scratch, quest shadow, found buffer) | design.md §2.4 | 2026-12-05 |
| `m1m2-diff` | open | Differential check harness (scripted shared random stream, key scripts, trace compare, grades, null controls) | design.md §2.4 | 2026-12-05 |
| `m1m2-lift-full` | open | R3: fields, quest shadow, screen scratch, party loops, register-computed teleport tables, fixed fights, chest contents, item give / take, custom miss paths, overrides; all 611 handlers graded | design.md §2.3, §8 R3 | 2026-12-05 |
| `m1m2-ext-host` | open | Extension-call host (`0D x`, x >= 0x80) with the ops of §2.6; runs behind a local wrapper until hooks H1/H2/H4 land | design.md §2.6, §7.2 | 2026-12-05 |
| `m1m2-gates-by-ref` | open | `X86_GATE`: typed-word / letter / combination / DEMON gates run by reference on the user's overlay; guard: no stored integer in the word ranges, no test reaches a match address | design.md §2.5 | 2026-12-05 |
| `m1m2-ending` | open | ASTRAL projectors, key-card door, worthy test, `RATING`; the Gates cell; the ending XP per the user's answer | design.md §1.3 | 2026-12-05 |
| `m1m2-monsters` | open | R4: monster conversion (§4.1) with factor 1, tier placement, ability / touch / resistance / treasure integer tables | design.md §4.1 | 2026-12-05 |
| `m1m2-items` | open | R4: item id permutation into MM2 class ranges, surplus merge, class masks for 8 classes, use powers via the spell table | design.md §1.4 | 2026-12-05 |
| `m1m2-services` | open | R4: builder-written service rows 0..4 (blacksmith stock, temple spells and rates, tavern, hall level limits); invented guild and skill-sale scripts in the project's own words | design.md §5 | 2026-12-05 |
| `m1m2-newgame` | open | New game through MM2's front end into Sorpigal; empty roster; saves with `ext` and the world fingerprint | design.md §5, §7.3 | 2026-12-05 |
| `m1m2-balance-sim` | open | R5: policy drivers for MM1 `CombatLoop` and MM2 `battleRound`; per-area samplers; metrics | design.md §4.5 | 2026-12-05 |
| `m1m2-balance-fit` | open | R5: coordinate-descent fit of band factors and per-area attrib knobs; `balance.json` (integers); wandering compensation | design.md §4.5 | 2026-12-05 |
| `m1m2-art-table` | open | R6: candidates generator, `build/` review sheet, reviewed-row gate (shared with `mm1-remaster-mm2-art` / `mm-classic-art-map`) | design.md §6 | 2026-12-05 |
| `m1m2-hooks` | open | H4 (`ext.onScreen`) and H5 (`ext.blocked`, solid edge) done in R1; H1 / H2 with the translator (R2-R3); H3 not needed | design.md §7.2 | 2026-12-05 |
| `m1m2-shell-entry` | done | Dev registry entry needing both file sets (`dataDirs ['', 'mm1-on-mm2']`), MM1 EGA walker view, coverage rows | `tools/mm1-on-mm2/shell-entry.ts`, `view.ts` | 2026-12-05 |
| `m1m2-anti-magic` | done | Correction: MM2's collision bit 0x02 is already antimagic (rules4 / rules5 pickers); MM1's bit is copied, no hook | design.md §1.1 | 2026-12-05 |
| `m1m2-play-audit` | open | R7: end-to-end shell audit of the mode | design.md §8 | 2026-12-05 |
| `m1m2-gate-review` | open | The user reviews the 8 gated overland regions in the reachability report; opened ones go into `OPEN_GATES` | design.md §1.2; `build/m1m2-reach/report.txt` | 2026-12-05 |
| `m1m2-set10-wandering` | open | Set 10 (7 water sectors) limits MM2's wandering fights to water cells; compare with MM1's per-step roll in calibration | design.md §8 R1 note | 2026-12-05 |

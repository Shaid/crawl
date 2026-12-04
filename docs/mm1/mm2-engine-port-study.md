# Might and Magic I on the Might and Magic II engine? (port study, 2026-12-04)

> **2026-12-04:** the first round of section 4.4 is done (`mm1-combat-loop`, `mm1-party-memory`, `tools/mm1/remake/`); see `docs/mm1/remake-plan.md`.

The question: could the MM1 remake be built on the MM2 remake engine (`tools/mm2/remake/`), or share code with it, and what would that take?
This is an investigation only. Nothing under `tools/mm2/`, `tools/remake/` or `docs/mm2/` was changed (another agent is working there).
MM1 in crawl is the **DOS/EGA** release (`MM.EXE`, 8086, little endian, rules in `docs/mm1/dosega/game-rules.md`, ports in `tools/mm1/`).
MM2 is the **Amiga** release (`mm2`, 68000, big endian, rules in `docs/mm2/amiga/game-rules.md`, ports in `tools/mm2/rules*.ts`).

## Answer in short

- **Same design family, different rules.** The two games share a design: 16x16 screens with two pages per screen, 7 stats, 5 races, 3 alignments, 16 monsters per level band, d100 thresholds, a party with gems, gold and food. Their verified rules are **different algorithms** in almost every core area: the RNG, melee, saves, damage, the round order, creation rolls, rest and ageing. A few areas have the same shape with different parameters: XP to the next level, the stat-bonus brackets, starting spell points, encounter generation and treasure. **No area is identical.** The cheap probes in section 1.2 back this with numbers.
- **The vectors cannot cross by construction.** Each port is checked by its strict read/write footprint at its own title's addresses: MM1 uses DS offsets, little endian and 8-bit 6502-style arithmetic; MM2 uses A4-relative 68k addresses, big endian and SAS/C code. One title's port can only pass the other's vectors through an address adapter, and then only when both binaries implement the same algorithm in the same read order. They do not: MM1's code is hand-translated from the 6502 original (game-rules line 62), while MM2's is compiled C. "Share logic only when both vector sets pass" therefore rules out sharing rule code for this pair.
- **The glue patterns carry over; the code does not.** `tools/mm2/remake/engine.ts` uses title-blind patterns: a turn mode, a mode guard, events, previewing a prompt on a memory clone, a JSON save of the memory image, and parity tests that prove the glue equal to the rules. Every line that applies those patterns is tied to MM2's A4 addresses, MM2's command set and MM2's character layout.
- **Recommendation: (a), MM1 as its own Engine plugin.** Pull a few small title-blind helpers into `tools/remake/` once the MM2 audit work has landed. MM1 is the fourth turn-based engine, which is the point `docs/remake-architecture.md` names for extracting shared helpers. Option (b), MM1 as an MM2 variant, is rejected: it costs more, risks the in-progress MM2 engine, and breaks the separation policy.
- MM1 is ahead of MM2 in places a remake needs: harness-verified movement with the wandering-encounter roll, executable per-map events (`x86.ts` over the `.OVR` bytes) and replayed town services. It is behind on one big piece: **the combat main loop is not harnessed as a unit.** That is the first harness task (section 4.4).

## 0. Sources read

`AGENTS.md` (MM1, MM2 and remake notes); `docs/remake-architecture.md`; `tools/remake/engine.ts`; `docs/mm2/remake-plan.md`; `tools/mm2/remake/{engine,round,image,keys,shell-entry,view-factory}.ts` (read only); `docs/mm2/amiga/game-rules.md`; `docs/mm1/dosega/{game-rules,data-structure}.md`; `docs/mm1/TODO.md`; `tools/mm1/{rules,spells,after,world,ovr,x86,rules-mem,map}.ts`; `tools/mm1/__tests__/{check,vectors}.ts`; `tools/mm1/rules_oracle/emu.py`; `tools/walker-mm/maze3d.ts`; `tools/walker/games-mm.ts`; `tools/wizardry6/remake/image.ts`.

## 1. Rules: identical, parameter difference, or different algorithm

Verdicts: **same** = identical rule; **param** = same algorithm shape with different constants or tables; **diff** = a different algorithm. "Harness" means both sides are vector-verified unless noted.

| Area | MM1 (DOS) | MM2 (Amiga) | Verdict |
|---|---|---|---|
| RNG | `random(n)` CODE+0x451B: a 32-bit shift register, mask to the bit length, rejection with a stale scratch byte (65,536 steps when it is 0). `tools/mm1/rules.ts:20` | SAS/C LCG `seed*0x41C64E6D+0x3039`, `rand(lo,hi)` with the hi+1 overshoot. `tools/mm2/rules.ts:19,42`; game-rules 2 | **diff** (probe 1.2a) |
| Character record | 127 B (`ROSTER.DTA` 18 records + town bytes), little endian; stats as (base, current) pairs at +0x15..; class +0x14, 1-based | 130 B, 48 resident (24 roster + 24 hirelings), big endian; stats +0x10.. with working copies +0x6B..; class +0x0F, 0-based | **diff** (layout) |
| Classes / races / alignment | 6 classes (Knight .. Robber); 5 races; 3 alignments; race adjust CODE+0x549B (`rules.ts:96`) | 8 classes (adds Ninja and Barbarian); 5 races; 3 alignments; race modifiers in the creation dialogue (14.2) | **param** (MM2 is a superset; numbering differs) |
| Creation roll | 7 x 3d6, reroll until the total is 65..100 (`rules.ts:74`); class needs >= 12 (`rules.ts:112`) | 3 passes of `rand(10,79)/10` per stat; class needs >= 13 or 15 (14.2) | **diff** |
| Starting HP / SP / AC | HP = class value + END bracket; SP = 3 + 4 brackets (`rules.ts:133,145`) | HP = class word + endurance table; SP from a table (14.2) | **param** (SP equal from stat 13 up, probe 1.2d) |
| XP to the next level | 1500/2000 doubling to level 8, then +150,000/+200,000 per level (`rules.ts:233`) | table to level 10, then stepped increments (`rules3.ts:627`, 12.2) | **param**: equal for levels 1..8 with the same class grouping, diverging from level 9 (probe 1.2b) |
| Training | `random(class die)` + END bracket; age +1; thief byte +2; spell level by level (`rules.ts:297`); costs from 7-entry tables | fixed `classDie*hallMul/hallDiv` (+1, + endurance bonus); cost `hallMul*(L+1)*50`; per-hall tables (5.4, 12.2) | **diff** (random vs fixed HP, per-hall tables) |
| Stat bonus | several bracket tables, one per use: SPD->AC, ACC, MIG, END (`rules.ts:207,345-347`) | one 16-entry table `stat_bonus` with `>` (5.1) | **param**: 22/38 equal; 28/38 if MM2 used `>=` (probe 1.2c) |
| Melee to-hit / damage | d20 vs TEMPAC+10; THACO from level, class shifts and the ACC bracket; attacks `1+level>>3` (`rules.ts:343,383,448`) | d100 / `rand(1,25+..)` accuracy vs monster AC; tier thresholds; Robber/Ninja crits (4.1, 4.2) | **diff** |
| Damage to a character | `apdmch`: subtract; unconscious at 0; lost-damage quirk (`rules.ts:471`) | `damage_char` with percentage, luck and type saves; unconscious -> dead on a second hit (4.3) | **diff** |
| Saves / resistances | save d100 <= 4*level+luck; resist d120 < 3 or >= resistance+effect (`rules.ts:577,610`) | luck save d100 then `rand(1,L+20)`; resist `>= d100` quarters the damage (4.3, 4.4) | **diff** |
| Monster records | 32 B in `MM.EXE`, 195 records, index `(level-1)*16+type` | 26 B packed in `monsters.dat`, 256 records, tier = index >> 4 (3.1) | **param** (same 16-per-band idea, different encodings) |
| Monster touch / specials | `monbon`: 25 handlers, 1-in-n gate with 2 extra draws, bit 7 = a save only (`rules.ts:641`, 5.4) | 30 effects through `set_condition`, tier hit chance, luck save (11.3) | **diff** (similar effect list, different gate and saves) |
| Monster abilities / spells | `ability`: 32 handlers, 4 engines, level-sum carry quirk (`spells.ts:981`) | 32 group verbs, spell dispatcher, 4 leaves (11.1, 13.5, 15.1) | **diff** |
| Round order | `setinit` thresholds 40 + d7 difference, counting down; a monster acts when speed >= threshold (`rules.ts:564`, `after.ts:420,461`) | the highest initiative acts first each round; the party wins ties (10.3) | **diff** |
| Monster morale / flight | nerve check by party top level and bands, 50%/75%/always (`after.ts:461`) | `fleeThr < partyHalfLevel` and d100 <= 50 (11.1) | **param** |
| Encounter generation | budget = half the summed levels + half the top level; level modifier thresholds 51/71/86/96; type `random(16)` (`after.ts:203`) | budget from party HP/8 and difficulty; modifier thresholds 61/81/96; `(a-1)*16+rand(1,16)-1` (10.1) | **param** (same structure) |
| Greeting / surprise / run / bribe | keys A/R/B/S (S = surrender); run, bribe and surrender wipe gold; alignment counter (`world.ts:786`) | keys A/B/H/R; Hide by the party's thief average; bribe with food, gold or gems (10.2) | **diff** |
| Party run in combat | d100 <= chance, else d100 < round counter; the chance rises on failure (`after.ts:404`) | `rand(1,100) < map byte` (10.3) | **diff** |
| Treasure / XP | gems d6; gold d10/d100/d4 by bits; 5 item chances; 24-bit XP pool and a 32-bit divide (`after.ts:15,128`) | kill reward by record index; 0-3 items by tier; pool / survivors (4.6, 4.7, 12.3) | **param**/**diff** |
| Spells | 94 (47 + 47), 7 levels, menu keys level x slot; flag and cost bytes in `MM.EXE`; engines 0xCC84.. (`spells.ts:30,97`; `world.ts:29`) | 96 (48 + 48); 2-byte `spells.dat` records; SP-cost formula; 53 combat + 43 non-combat handlers (6, 13) | **diff** (encodings and engines; many spell names shared) |
| Rest / food / time / ageing | rest: ambush roll, recovery, ageing per rest (day counter +0x26), age-death roll, stat loss with age and the stat-zero hang (`world.ts:992,1062`) | rest: food -1, old-age death at 80+ on a 50% roll; ageing per world-clock day; `advance_time` per step (5.5, 13.7) | **diff** |
| Doors / locks | pick lock `random(100)+4*getod(0x31)` vs +0x6C; bash = party might sum vs an overlay byte (`world.ts:1393`) | unlock `d < 0x60 && +0x1E >= d`; bash with the first two members' might + q, where q == 5 always breaks (14.4) | **param** (same idea, different rolls) |
| Traps | `random(11)` kinds; base damage `4 << (L-1)`; per-level resist tables; whole party (5.3, x86 replay) | base word by area, doubled N times, applied through `damage_char`; whole party plus one extra hit for thief classes (15.7) | **param**/**diff** |
| Chest | trap roll `8*level+getod(0x30)`; open / disarm / detect; stale-AH quirk (6.1, x86 replay) | disarm `d <= 0x60 && d <= +0x1E` (15.6) | **diff** |
| Shops / temple / inn / tavern | all run from the game's bytes (x86 replay): food, general store, temple, tavern, training (5.3) | shop price / buy / sell harnessed (14.5, 15.3); temples and inns live in `event.dat` (not executed) | **diff** (and MM1 covers more) |
| Equip / use items | class bits 0x20..0x01, alignment byte, 6 slots, item categories by id (6.2, x86 replay) | class mask per class, alignment tag, compatibility groups A..E, cursed flag (13.6) | **param** |
| Events / maps / overland | 55 `.OVR` overlays of 8086 code; the dispatcher and 628 handlers run in `x86.ts`; 94.6% of instructions covered (5, 6.6) | `event.dat` bytecode, disassembled (`event-vm.ts`) but not executed in the engine (remake plan, stubs) | **diff** (MM1 is runnable today, MM2 is not) |
| Movement | harness: only the current cell's wall bit, a door layer, edge exits, and the wandering roll `1 in getod(0x1D)` (`world.ts:1130`) | walker `stepParty` (code grade, Vairn-derived), attrib neighbours; wandering roll not harnessed (`wanderPct` option) | **param** (same map rule; MM1 is better verified) |

### 1.1 Why the vector sets cannot be swapped

Both oracles record `init` (bytes read before any write), `wpre`, `fin` and `wset` keyed by address. MM1's keys are DS offsets, with words read low byte first (`tools/mm1/rules-mem.ts`). MM2's keys are absolute 68k addresses around `A4V = 0x167FFE`, with words read high byte first (`tools/mm2/rules-mem.ts`).

Running one port on the other's vectors needs an address map, an endianness swap, and the same **read order and read set**: `StrictMem` throws on any byte the game did not read. A table swap (giving MM1's port MM2's constants) fails the footprint check even where the formula matches. For example, the XP threshold: MM1 doubles in a loop and adds a hard-coded increment, while MM2 reads a `u32` table. So the policy can only be satisfied value by value, never footprint by footprint, and only for routines that are the same algorithm. Section 1.2 tests values only.

### 1.2 Cheap probes (throwaway script, values only; run 2026-12-04)

The probes ran each title's real port on permissive memory (MM1) or on the MM2 DATA image built from the user's `mm2` (`dataImage`, read only), and compared outputs.

- **(a) RNG through an address adapter.** The MM2 `rng` vectors with lo = 1 (19) had their 32-bit seed remapped into MM1's 4-byte state and were run through MM1 `random(hi)`: **5/19** equal results. In the other direction, the 80 MM1 `random` vectors through MM2 `randRange(1,n)`: **14/80** equal. Both are chance level (about 1/n for the n in the sets). Different generators, as the code says.
- **(b) XP to the next level**, for the same class name and levels 1..15: **8/15 equal for all six classes.** Levels 1..8 match exactly: 1500 or 2000 base, doubling, and the same class grouping (Knight, Cleric and Robber on the 1500 row in both). From level 9 they diverge; for example the 9th Knight threshold is 342,000 in MM1 against 384,000 in MM2. This is the closest pair found. A shared *value-level* function `xpNext(class, L)` would pass both titles' value tests up to L = 8 only, so it is not worth sharing.
- **(c) Stat bonus**, MM1's SPD-to-AC bracket (`resetAc`) against MM2 `statBonus`, stats 3..40: **22/38 equal**, or 28/38 with MM2's `>=` null-control variant. Same family of brackets, different cut-offs, and MM1 keeps a separate bracket table per stat.
- **(d) Starting spell points** from the casting stat, MM1 `setSpell` against MM2's creation table, stats 3..21: **13/19 equal**. Identical from 13 up; MM1 floors at 3, MM2 goes down to 1.

Conclusion: no area is a candidate for shared rule code. The closest relations are **param**: tables and thresholds over the same idea. A remake gets nothing by forcing them into one function, because each title's verified port already exists.

## 2. Engine and glue: what in `tools/mm2/remake` carries over

| Piece (`tools/mm2/remake/`) | Title-blind? | For MM1 |
|---|---|---|
| Engine contract usage (`Engine<World,State,Cmd,Ev,View>`, `timing.mode: 'turn'`, `step(st, [])` is a no-op) | yes (contract) | Same contract; no contract change expected |
| Mode machine `explore / prompt / battle / over` and the `needs()` refusal (`engine.ts:70,497`) | pattern | Reuse the pattern. A tiny shared helper is worth extracting (section 4.3). MM1 also needs a `town` mode (shop / temple / tavern / training screens) and a `chest` mode |
| Event plumbing `{tick, what, ...}`, `emit` (`engine.ts:69,494`) | pattern | Same |
| Previewing a prompt on `mem.clone()`, then replaying the answer (`engine.ts:392`) | pattern | Fits MM1's greeting (`Surprise`) as is: monster list and surprise roll first, then the A/R/B/S answer |
| Save = JSON of the memory as base64 + engine fields (`engine.ts:596`); restore re-runs the loaders (`engine.ts:600`) | pattern | Use W6's diff-against-base save (`tools/wizardry6/remake/image.ts:67,81`, `diffRuns` / `applyRuns`): MM1's base image is all of `MM.EXE`, so a full dump would be larger than MM2's 32 KB window |
| `image.ts`: AmigaDOS hunk parse, 68k relocation, `FlatMem` (big endian, A4 window + `monsters.dat` buffer, `killHook` on A4-1310) | **MM2-specific** | Needs its own image module: `MM.EXE[0x200:]`, `DS = image + 0x107B0`, CS bytes at `0x10000+n` (`rules-mem.ts` `CS`), little-endian `r8/r16` (no `r32`: the MM1 ports work bytewise), stack above 0xF000 for `x86.ts`, overlay data at DS:0xC940 loaded per screen from the `.OVR`, maze pages at DS:0x3CFA / 0x3DFA |
| `round.ts`: `roundLoop` cut at the player-input boundary, proven equal (`round.test.ts`) | **MM2-specific** (the *technique* is reusable) | MM1 has no harnessed whole-loop unit to cut: only the pieces (`setinit`, `monPick`, `roundEnd`, `attackp` + `rolldmg`, `monhit` + `apdmch` + `monbon`, `ability`, `flee`, `victory`). Harness the main combat loop first, then cut it and prove the cut (section 4.4) |
| `partyAct` / `castParty` / `monsterAct` / `endBattle` (`engine.ts:198-376`) | **MM2-specific** | Rewritten from MM1's ports. Different command set (`poption`: attack / fight / shoot / cast ...), different spell numbering and gates (`ComCast` with menu keys rather than a spell number), different monster action chain |
| `movement` (`engine.ts:427`): walker `stepParty` + `advanceTime` + `wanderPct` | MM2-specific | MM1 should use its **own harnessed** `Step` (`world.ts:1130`): walls, door layer, edge exits through `screenKey` / `loadnext`, and the real wandering roll. Then `cellLoad` (`ovr.ts:146`) and the special-cell dispatcher (`ovr.ts:45`) |
| Event cells (`engine.ts:439`, stub) | MM2-specific | MM1 can **run** them: the dispatcher plus the handler bytes from the user's `.OVR` through `x86.ts`, with the stubs answered by the engine (text -> events, `wait_` -> pending prompt keys, `loadnext` -> screen change, `blacks` / `food` / `temple` / `tavern` / `training` -> town mode). Needs the runtime fetch mode below |
| `keys.ts` / `shell-entry.ts` / `view-factory.ts` | pattern | Same shape: a union keymap for the shell and a mode-aware `Mm1Keys`. The view is `createWalkerSurface` + the existing `loadMM1View` (`tools/walker/games-mm.ts:629`), a few lines |
| `COVERAGE` rows | pattern | MM1's rows come from its own status block (game-rules 0) |

**State models compared.** The MM2 rules take one big-endian `Mem` over absolute addresses (`g(disp)`), with 32-bit accesses, and run as plain functions with optional null-control flags. The MM1 rules take a little-endian, byte-granular `Mem` over DS offsets. They come in three shapes:

1. Plain functions: `rules.ts`, `after.ts`.
2. `Caster` classes that script keys and log UI calls (`spells.ts:36`, `world.ts`), returning a stop address and an `Exit` for the path taken.
3. `x86.ts` replay of the real bytes (town services, chest, equip, overlays).

An MM1 engine therefore needs:

- an `Mm1Mem` (flat image, LE, the address translation above);
- a key-script / call-log adapter that turns a `Caster`'s logged `ptext` / `wait_` / `noises` calls into events and pending prompts. This is the analogue of the MM2 engine's `PromptScript` and `CastIo`, but larger, because MM1's menus live inside the verified routines (`ComCast` reads the level and slot keys itself);
- `x86.ts` able to fetch code from the image at runtime, described next.

**`x86.ts` at runtime.** Today the interpreter fetches `code.get(ip)` and takes the instruction length from the recorded byte array (`x86.ts:160-166`). That is deliberate: in tests it can only run instructions the game ran under the oracle. A runtime mode needs two things:

- a fetch from the image, with the instruction length computed by the decoder itself;
- a policy for paths no vector covered: unsupported opcodes throw. The engine must catch the throw and report it as `unmodelled`, and grade such outcomes `code`, not `harness`.

The strict-memory guarantee also does not hold at runtime (`FlatMem` instead of `StrictMem`). That is the same trade the MM2 engine makes, so it is acceptable, but `coverage()` must say so.

**Memory-layout questions an MM1 engine must answer** (not settled by the docs):

- Where the party's records live during play. The party table DS:3CA8 holds word pointers. The harness places records at DS:0x3CFA, which in play is the maze buffer and is also "the roster buffer when a roster is loaded" (game-rules 5.1).
- Which globals persist across screens (overlay data is reloaded by `loadnext`).

## 3. Data and assets

| Data | MM1 (DOS) | MM2 (Amiga) | Shared? |
|---|---|---|---|
| Maps | `MAZEDATA.DTA`: 55 screens x 512 B, two 256-B pages over 16x16 | `map.dat`: 60 x 512 B, same two-page layout | **Same format.** `tools/mm1/map.ts` already imports MM2's `decodeMapCell` (`map.ts:26`) |
| Screen links | `loadnext` key table in `MM.EXE` (`screenKey`, harness) plus edge loaders | `attrib.dat` neighbours + per-screen bytes (14.3) | diff |
| Per-map bytes | `.OVR` data segment (`getod(n)`: encounter rate, trap sense, door rules, monster level band ...) | `attrib.dat` 64-B record (map monster limit, run / bribe thresholds, trap strength ...) | param (same role, different encoding) |
| Events | `.OVR` 8086 code (executable, section 5 of game-rules) | `event.dat` opcodes (VM disassembler only) | diff |
| Monsters | 195 x 32 B inside `MM.EXE` | 256 x 26 B `monsters.dat` (packed fields) | diff encoding |
| Items | 255 x 24 B inside `MM.EXE` (two tables, `getinfo`) | 256 x 20 B `items.dat` | diff encoding |
| Spells | no table: code + flag and cost bytes in `MM.EXE` | `spells.dat` 2 B per spell | diff |
| Roster | `ROSTER.DTA` 18 x 127 B + town bytes | `roster.dat` 48 x 130 B, little endian on disk, swapped on load | diff |
| Graphics | `WALLPIX.DTA` (18 sets x 12 slices), `MONPIX.DTA` (76), `SCREEN0-9` | `.32` / `.anm` | diff |
| Walker | `MM1View` in `tools/walker/games-mm.ts` (MM2 frustum geometry, an approximation: `mm1-drawscene-port`) | `MM2View`, exact frustum | shared renderer base `MmWalkerView` |

What MM1 is missing for a playable remake (existing TODO ids, then new ones this study suggests):

- `mm1-rules-world` (remaining): trap variants outside the chest, and food outside rest (MM2 closed its own census: rest is the only food sink there; MM1 has not been censused).
- `mm1-ovr-code`: 29 of 628 handlers keep gated code. These are not blockers if the engine runs the handler bytes at runtime; only coverage claims are affected.
- `mm1-start-nontown` (towns have real starts; a new game starts in a town, so this is not a blocker); `mm1-drawscene-port` (the view is only approximate); `mm1-live-capture`.
- The `encounter` wrapper 0x2F87 (open per the TODO): the group builder inside it is harnessed (`encGen`).
- **Proposed** `mm1-combat-loop`: the main combat loop. This covers the party-side actor order (party threshold DS:3BF2 against member speed), the per-member command dispatch after `poption`, the monster action chain after `monPick` (0x9B9D -> `ability` or attack), and the hand-off to `victory` / `flee` / wipe. It is the MM1 analogue of MM2's `roundLoop` (10.3), which the MM2 engine depends on.
- **Proposed** `mm1-party-memory`: where party records live in play; what survives `loadnext`.
- **Proposed** `mm1-x86-runtime`: image fetch with decoded instruction lengths, plus the error policy.
- **Proposed** `mm1-time`: is there any time or ageing outside rest (MM2 has a per-step `advance_time`; MM1's ageing found so far is per rest)?
- `GACARD.DTA` and the DEMON typed-word gate are copy-protection-like. The engine must neither implement nor record an answer; the DEMON overlay is left as a stub that refuses (as the event table already does).

## 4. Recommendation

### 4.1 Options ranked

| Rank | Option | Cost (agent rounds, rough) | Risks |
|---|---|---|---|
| **1** | **(a) MM1 as its own Engine plugin** (`tools/mm1/remake/`), reusing title-blind shell pieces and a few helpers pulled out of the MM2 / W6 engines | 1 harness round (`mm1-combat-loop`, party memory) + 1-2 engine rounds (about 1,200-1,500 LOC + about 30 tests, comparable to MM2 milestone 1) + 1 round for runtime `.OVR` events and town modes. Helper extraction: about half a round | `x86.ts` runtime paths outside the vectors (mitigated by catching and grading `code`); the MM1 menus inside `Caster` ports need a call-log-to-prompt adapter; the party memory layout is open |
| 2 | (c1) An "MM family" base class shared by MM1 / MM2 / MM3 engines (mode machine, battle / prompt states, party view schema), with per-title rule adapters | Premature: about 1 round on top of (a), plus migrating MM2 | Freezes an abstraction from two titles; touches MM2 during its audit. Revisit after MM1 milestone 1, when MM3 (Amiga, rules passes 1-5) becomes the third MM-family engine |
| 3 | (b) MM1 data + rule differences as a variant of `Mm2Engine` | High: 143 A4-address uses (65 distinct addresses) in `engine.ts` would need abstracting, plus every action routine, the record layout, the command set and the round order | Breaks "verified rules stay per title"; destabilises the in-progress MM2 engine; the variant would be two engines behind conditionals; the endianness / address-model mismatch spreads through all glue |
| 4 | (c2) Convert MM1 content into MM2's formats (maps fit; events, monsters, items and spells do not), or (c3) whole-game x86 emulation | (c2) impossible for `.OVR` code events; (c3) not a remake | (c3) abandons the per-rule verification method |

### 4.2 Policy and address model

- (a) keeps each title's verified rules untouched and called, never copied (`docs/remake-architecture.md`, "Rules of the road").
- The address model is per title in `image.ts`. Nothing needs to bridge 68k and 8086 layouts.
- No rule code is shared. Section 1.2 shows no candidate, and the strict-footprint method rules out cross-title vector passes for this pair.

### 4.3 What to factor out of the MM2 engine, and when

**Not now.** Another agent is editing `tools/mm2/remake/`, `docs/mm2/remake-plan.md` and `docs/mm2/TODO.md`. Extract only after that work has landed. Do the extraction in its own small commit that changes nothing but imports in MM2 and W6, and prove it with their existing tests unchanged.

Candidates (each is small and has no game knowledge; all would live in `tools/remake/`):

1. `turn.ts`: the `Mode` guard (`needs(modes)` -> `refused` event), `emit` with the tick, and the `Event` base type. Used by MM2, W6 and MM1.
2. `image-diff.ts`: W6's `diffRuns` / `applyRuns` plus the base64 helpers. MM1 needs them (its base image is large); MM2 could move to them later.
3. `parity.ts`: the "glue equals rules" test helper (BC `BcSim`, MM2 `roundLoop`, W6 `CombatWorld`; MM1's combat-loop cut would be the fourth use). The architecture doc already names it as the extraction to make at the fourth engine.
4. Optionally `preview.ts`: run on a clone with a default answer, then replay the real answer from the same RNG state. The pattern fits in one function.

Not to factor: `round.ts`, `image.ts`, the action routines, `keys.ts` content, the walker movement wrapper (MM1 has its own harnessed `Step`).

### 4.4 A concrete first round (MM1 milestone 0, no MM2 or shell files touched)

1. **Harness `mm1-combat-loop`** in `tools/mm1/rules_oracle/` (new `units_combat.py` entries).
   - Run the main combat loop with the party command and monster action leaves stubbed and logged, exactly as MM2's 10.3 `driver` / `round` units did.
   - Record the party-side actor order and the threshold countdown across rounds.
   - Port it as `tools/mm1/round.ts` with a strict-footprint test and a null control (for example, ties going the other way).
2. **`mm1-party-memory`**: trace where the six party records live during play and which globals `loadnext` resets. This is a short code read of `loadnext` 0x509D and the roster load; the `loadnext` chain is already replayed (6.3).
3. **`tools/mm1/remake/image.ts`** (new folder, MM1-owned): `Mm1Mem` over `MM.EXE[0x200:]` with the DS / CS translation; `.OVR` data loaded at DS:0xC940 and maze pages at DS:0x3CFA / 0x3DFA from `MAZEDATA.DTA`; the roster from `ROSTER.DTA`. Add a parity test: the image's constant tables must match what each committed vector's `init` holds for the same addresses (cheap, and it catches a wrong base).
4. **`x86.ts` runtime fetch**: an `ImageCode` provider (the length comes from the decoder, the opcode subset is unchanged). Test it by running the existing replay vectors through the image fetch instead of the recorded code map; the results must be identical.
5. Stop there. Write `docs/mm1/remake-plan.md` with the engine design from section 2: modes `explore / prompt / battle / town / chest / over`, commands, coverage rows. The engine itself (`Mm1Engine`, shell entry, view factory) is round 2. It is registered with one line in `tools/remake/engines.ts` once the MM2 agent is done there.

Round 2 then builds `Mm1Engine` over: `Step` + `cellLoad` + the runtime dispatcher (events), `Surprise` (prompt, with the clone preview), `encGen`, the proven combat-loop cut with `attackp` / `rolldmg` / `apdmmon`, `monhit` / `apdmch` / `monbon` / `MonsterAbility`, `ComCast` / `QCast`, `victory` / `treas` / `treItem`, `Rest`, `Door`, `Pool`, and the town services and chest via `runTown` on the image. The shared helpers of section 4.3 are adopted there if they have landed.

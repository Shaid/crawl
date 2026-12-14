# Might and Magic I (DOS/EGA) — game rules from the game's own code

Method: single real routines of `MM.EXE` run in a Unicorn 8086 (16-bit real-mode)
harness on synthetic state (`tools/mm1/rules_oracle/`), recorded as vectors
(read-before-write bytes, final changed bytes, registers, stub-call log), and
replayed against a TypeScript port (`tools/mm1/rules.ts`) that runs **only on
the recorded read bytes**: an extra read, a different RNG order or a different
write set fails (`tools/mm1/__tests__/rules.test.ts`). Every unit has a null
control that must fail. Full vector sets are generated into gitignored
`rules_oracle/generated/` by `gen_vectors.sh`; small subsets are committed in
`rules_oracle/vectors/`. Tables/structures are derived from the executable and
cited by offset; ScummVM's (GPL) MM1 engine was **not** used as a source.

## 0. Rules status

| Area | Status | Grade |
|------|--------|-------|
| Symbol table `MM.RSM` (579 symbols) | decoded, closes `mm1-rsm-encoding` | code |
| RNG `random` CODE+0x451B | ported | harness (2000 vectors) |
| Character creation: rollstat 0x5A42, race adjust 0x549B, class eligibility 0x5AE4, setspell 0x5A00, start HP/AC 0x5982, commit 0x57B7..0x597C, resetac 0x732A | ported | harness |
| Training: XP threshold/gold 0x2A92, XP compare 0x2BA3, gold 0x2C2E, level-up commit 0x1B68..0x1D54 | ported | harness |
| Melee: rolldmg 0xC008, party attack setup 0xA399, monster attack setup 0x9CAE, damage to character 0x9DAB, damage to monster 0xC15E (+compaction 0xC2B0), initiative 0xB8E3 | ported | harness |
| Saving throws 0xA655 / 0xA6A3, add condition 0xA6D3, 8 resistance rolls 0xA706..0xA79B, monster magic resist 0xA7C1 | ported | harness |
| Monster touch effects 0xA60F (25 handlers, 1-in-n gate 0xAC2A, UI call log) | ported | harness |
| Combat spells: `comcast` CODE+0xC7C7 (menu, class list, SP/gem costs and borrow, flag gates, target pick, 94-entry table DS:0x39E2, condition/damage/heal/turn/dispel engines, party-damage chain) | `tools/mm1/spells.ts` | harness (2500 vectors, 69 handlers reached, 8 null controls) |
| After combat: `treas` 0xC3AD, `treitem` 0xC422 (+`dropItem` 0xC532), `divide` 0x8386, `resout` 0xA1EA, battle won 0x9FC1..0xA1BE (XP pool, split, overflow) | `tools/mm1/after.ts` | harness (600-1000 vectors each) |
| Encounter group building 0x2F87..0x3206 (level budget, level/type draws, group sizes, monster record copy) | `after.ts` `encGen` | harness (1200) |
| Round loop pieces: monster upkeep `regenmon` 0xAD44, `monadv` 0xAC41, run away 0x9A17, end of round 0x9F1A, next monster + nerve check 0x9A76..0x9B9D | `after.ts` | harness (800 each) |
| Monster special abilities `ability` 0xAF49 (32 handlers via DS:0x33CF, 4 engines: one/all x damage/status) | `spells.ts` `MonsterAbility` | harness (1500) |
| Non-combat cast `qcast` 0x8794 (45 handlers via DS:0x2BEB), item use 0x8619, combat item use 0xC5FD/0xC773 | `tools/mm1/world.ts`, `spells.ts` `UseItem` | harness (qcast 2500, use 1500, useitem 1500; 6 null controls) |
| Encounter greeting/surprise/bribe/retreat/surrender 0x3206 (alignment, gold wipe) | `world.ts` `Surprise` | harness (2500, 3 null controls) |
| Resting `rest` 0x6EE5 / `okrest` 0x6F98 (ambush roll, recovery, ageing with the stat-zero hang, food, max SP 0x71CD) | `world.ts` `Rest` | harness (1500 each, 4 null controls) |
| Party movement forward 0x4D7E / back 0x4E81 / turn 0x4F43, 0x4F7A (walls, doors, map-edge exits, encounter roll) | `world.ts` `Step` | harness (3000, 2 null controls) |
| Gather 0x74BC / share 0x7763 of gems, gold, food | `world.ts` `Pool` | harness (2500, 3 null controls) |
| Search 0x4A28, pick lock `unlock` 0x4A6C, `bash` 0x4BE4 | `world.ts` `Door` | harness (2500, 3 null controls) |
| Overlay execution: header, special-cell dispatcher CS:0xF4A1 (cell, facing, miss, no-mask, handler), 300 whole special-cell runs through real handlers + MM.EXE helpers (`stanp`, `erase`, `random`, `encountr` ...) | `tools/mm1/ovr.ts` + `x86.ts` (8086 interpreter run on the executed bytes) | harness (ovdisp 300, ovcell 300 vectors, 54 of 55 overlays; null controls) |
| Per-map special-cell event table (55 overlays, 816 dispatched cells, 628 handlers, 55 miss paths) | `tools/mm1/export-events.ts` -> `public/assets/mm1/dosega/data/ovr-events.json` | harness exploration (85.8 % of reachable handler instructions executed) + TS re-derivation of dispatch / texts / destinations / flag cross-check (0 disagreements) |
| Town services run from the game's bytes: food 0x1DF3, general store `blacks` 0x2196, temple 0x1F2D, tavern 0x2544, training hall 0x1B08, trap effect 0x3D65 | `x86.ts` replay (`runTown`) | harness (200-300 vectors each, strict reads/writes/UI log; null controls) |
| Loader pieces: screen key `loadmaze` 0xD71, cell loader `draw` 0xF45..0xFA3 (cell id quirk, dark rule) | `ovr.ts` `screenKey`, `cellLoad` | harness (100 / 600) |
| Chest-open flow 0x3740/0x3749 -> 0x3752 (trap roll, open / find-remove trap / detect, payout, class gate `trap` 0x3BE7) | `x86.ts` replay (`runTown`), section 6.1 | harness (3000 + 300 vectors; null controls) |
| Inventory commands equip 0x7A67 / remove / trade / discard, combat option line `poption` 0xBE00 (class and alignment masks, equip slots) | `x86.ts` replay, section 6.2 | harness (3000 / 1500 / 1500 / 600 / 600 vectors; class-byte null controls) |
| Terminal screens' own code: `getinfo` 0x46CB, `statue` 0x276C, `loadnext` chain 0x509D | `x86.ts` replay, section 6.3 | harness (600 / 600 / 800 vectors; input null controls) |
| Maze layer bits 0x02 anti-magic / 0x08 no-rest / 0x20 dark | existing ports + `maze-bits.test.ts`, section 6.4 | harness (null controls) |
| Thief skill census, `gatgold` 0x7636 | census + `x86.ts` replay, section 6.5 | harness (400) / code |
| Combat loop (`mm1-combat-loop`): battle set-up `combat` 0x9736 (`movemond` 0xC310, `setplusp` 0xBC03, `setinit`) and the round driver from `topround` 0x9799 (party actor pick, `poption` 0xBE00, command dispatch `getcharg` 0x9809, attack / fight / shoot / block / run / delay / exchange / cast, monster pick, `ability`, `chkmisl` 0xAE83, melee target pick 0x9BB1, `frommiss` 0x9C9E, `rolldmg` report 0xC061, `doneatm` 0x9E94, end of round) | `tools/mm1/round.ts` (`combatInit`, `CombatLoop`), section 7 | harness (set-up 400 vectors, loop 1000 whole battles; 3 + 7 null controls) |
| Remake runtime (`mm1-x86-runtime`): `x86.ts` image-fetch mode over the user's MM.EXE / `.OVR`; the engine stub set (text at `puts`, file layer, terminals); the inn `town` 0x6036, main menu 0x5202, `retfmaze` 0x5123, inn exit; where the chest is entered (Search) | `tools/mm1/remake/runtime.ts`, section 8 | harness (every recorded code vector replayed by image fetch; `rtcell` 400 + `rtinn` 400 runs with the engine stub set; null controls); `puts` cursor rule and `outline` code; `mykbhit` policy hyp |
| The screen in the remake (`mm1-runtime-puts`): `puts` CODE+0xBCC and the printers over it, the clears, `outline`, the party lines, the command list `pcomand`, the character sheet `notparty` / `btmview`, `setgraph` -> `to_ega`, and `draw` 0xF45 whole (cell loader, `scrn`, wall `plot`s, `setgraph`), run by `x86.ts` (segments, string ops, ports) over the EGA model | `tools/mm1/remake/video.ts`, section 9 | harness (`rtscreen` 800 vectors, 100 committed: strict DS footprint, ports, ints, plane / back-buffer hashes; 2 null controls); EGA plane store code |
| The encounter and the battle drawn by the game (`mm1-remake-battle-screen`): `encounter` 0x2F87 -> greeting with `monstpix` -> `combat` -> round driver with every display routine (`pmonst`, `pmonname`, `pcharn`, `pcharco`, `pnums`, `pround`, `pinit`, `pdatal`, `puttoscr`, option lines, round texts) -> `victory` / `runcomb` -> `resorlp2` -> `draw`, from the image; the engine's composition after a command (`draw`, `inwait`) with video (`mm1-remake-rtview`); the display routines' scratch (`mm1-loop-display-scratch`) | `tools/mm1/remake/runtime.ts`, `battle.ts`, section 10 | harness (image replay of every `combatloop` / `combatinit` / `encgen` / `victory` / `surprise` vector; `rtbattle` 160 + `rtview` 200 whole runs with video and the engine's stub set; 250-battle display-scratch census; null controls); continuing a run at its key wait code; the victory pause hyp |
| Pass 6 (`mm1-remake-image-explore`, 2026-12-05): explore commands from the main loop's key wait 0x4CD9 -> `wait_` -> `inwait` from the image (steps, refused steps, edge loaders, `loadnext`, rest with its question, search / bash / unlock), `loadmaze` 0xD35 from the image with only `readmaze_` / `ovloader_` stubbed, `wait_` 0x4582 from the image (poll counters, RNG reseed 0x45B9, upper-casing), creation's name line 0x5717 | section 13; `rtexplore` 60 / `rtname` 60 vectors (24 + 20 committed), `world-image.test.ts` | harness (file layer: code; poll counts of a key: hyp) |
| Food outside rest (census of every write to member byte +0x3E) | section 13.7 | code (census); the writers are harness units or run from the image |
| Sound (`mm1-remake-sound`, 2026-12-05): `dosound` 0x1AD6, `noises` 0x1AB3, `Sound_` 0x187A, the timer interrupt 0x18ED (INT 8), `Noteoff_` 0x197B; the ten sound tables; the sound-flag waits | section 14; `sound` 400 / `sndretail` 80 vectors (90 synthetic whole + 80 hashes committed) | harness (the player, tick by tick); tick length code + hardware; where ticks fall against the code and the speaker's sound hyp |
| Pass 7 (`mm1-ovr-code`, `mm1-rules-world`, 2026-12-05): the 29 handlers' gates (table 15.1), the gated code from the image with the gates opened (steered RNG states), door traps (bash / pick lock -> `trap` 0x3749 -> trap effect 0x3D65) | section 15; `rtgate` 74 / `rttrap` 43 runs (38 + 40 committed: 93 KB, 26 KB), `rtgate.test.ts` | harness (strict, checkpoints at every key wait, retail bytes by hash; 3 null controls); typed words and the combination: wrong path harness, right path code |
| Vector scrub (`mm1-vector-word-byte`, 2026-12-05): no byte of the user's files (init, executed code) in any committed vector; refilled at test time; a guard over the gates' word data | section 15.5; `scrub_vectors.py`, `__tests__/vector-scrub.test.ts` | harness (hash-checked refill, null controls); the guard needs no data |
| Still open: none of `mm1-rules-world` / `mm1-ovr-code` (closed by pass 7); DEMON's gate stays unrun by rule | - | - |

### Build guide (what a remake takes from this)

| Need | Take | How it is verified |
|------|------|--------------------|
| Combat, spells, damage, XP, training, creation | `tools/mm1/rules.ts`, `spells.ts`, `after.ts` (hand ports, byte-for-byte read/write footprint) | `npx vitest run tools/mm1` against `rules_oracle/vectors/*.json.gz` (full sets: `rules_oracle/gen_vectors.sh`, needs a venv with unicorn + capstone, MM.EXE under `data/mm1/dosega/`) |
| Movement, doors, rest, pooling, greeting, search/lock/bash | `tools/mm1/world.ts` | same |
| Cell loading (cell id, wall/layer byte, dark rule), screen-key (`loadnext` destination) | `ovr.ts` `cellLoad`, `screenKey`, `dispatch` | same (`ovr.test.ts`) |
| What each special cell does on each map | `public/assets/mm1/dosega/data/ovr-events.json` (made by `buildAssets` from `tools/mm1/rules_oracle/ovr-events.json.gz` + the game files; per-map `cells` x `facings` -> `handlers` -> `outcomes`, `missPath`, `flaggedNoHandler` = encounter squares) | `export-events.test.ts` (0 disagreements) |
| Anything the tables do not say (gated outcomes, town screens, trap effect) | run the real bytes: `x86.ts` + `ovr.ts` `runOverlay` / `runTown` with your own stubs for the screen layer | replay of recorded executed bytes, strict memory |
| Town prices / stock / temple costs | `town-tables.json` | read from MM.EXE tables; flows replayed |

Rules not yet covered are listed in `docs/mm1/TODO.md` (`mm1-rules-world`, `mm1-ovr-code`).

Addressing: image = `MM.EXE[0x200:]`; CS base = image 0; DS = CS+0x107B
paragraphs (DS:0 = image 0x107B0), SS = DS. Overlay code (CS:0xF48F) is now executed (section 5); overlay *data* (DS:0xC940, read through the pointer DS:0x132 as `getod(n)`) is modelled by random bytes in the units of passes 1-3, which is enough for every unit above that only reads it. The game code is hand-translated
6502-style assembly (8-bit carry arithmetic, `[bp+di]` = field offset +
record pointer), so most "formulas" are 8-bit with silent wrap; the port
reproduces that.

## 1. Quirks confirmed by the harness (do not "fix" in a remake unless desired)

- `random(n)` retries by shifting with the stale scratch byte `DS:0x3BD3`; if that
  byte is 0 the loop runs 65,536 steps (about 0.2% of random inputs).
- `apdmch` (damage to a character) loses the damage when the low HP byte becomes
  exactly 0 while the high byte is non-zero.
- `rolldmg` with NUMATT = 0 swings 255 times.
- The 1-in-n monster-effect gate (`0xAC2A`) burns two extra `random()` calls
  (`random(n); random(r1); random(n) == n`).
- Saving throw: success when d100 <= 4*level + luck (+20 for class 2), 8-bit;
  rolls 99/100 always fail (character) / 100 fails (monster, 8*[3C29+slot]+20).
- Resistance rolls: affected when d120 < 3 or d120 >= (resistance + party effect
  byte); fear/psychic are skipped when `DS:3CA1` is set.
- Monster touch effect = monster record +0x1B (1..25 handler index; bit 7 set
  only does a character saving throw and returns).

## 2. Where to read details

Formula-level detail is the port itself (`tools/mm1/rules.ts`, each function
cites its CODE address) plus the vectors; this file does not restate it.

## 3. Pass 2 findings

Grades: harness = port replayed against recorded vectors with strict read/write footprint and a null control; code = read from disassembly only.

- **Cast gate** (`comcast`): level key 1-7 x slot key 1-8; list base 0 (clerics) or 0x2F (classes 3/5, sorcerer list); index = base + slot + 8*min(level,4) + 5*max(level-4,0) (94 spells per list). Per-spell flag DS:0xC5DC+n (0x2 outside-only, 0x10 needs `getod(0)&0x80`, 0x4 pick a member, 0x8 pick a monster group, 0x1 confirm) and cost byte DS:0xC63A+n (bit 7 = SP cost is the caster level, low 7 bits = gems). Gems borrow from the high byte (`+0x32`). (harness)
- **Engines**: parameter bytes DS:3C82 saving throw applies, 3C83 resist kind, 3C84 monster count / element, 3C85 value. Damage engine 0xCC84 halves on a successful monster save and quarters on a kind-resist (`mresl` tests the monster's +0x1A mask); heal 0xCE21 caps at max HP; `goz34` 0xD1C6 dispels everything. (harness)
- **Treasure** `treas`: monster +0x18: bit0 gems d6; bits 1-2 gold d10 / d100 / d4 on the high byte. Five item-drop chances 11/21/31/41/51 % rotate through the treasure bits. (harness)
- **Battle won**: XP pool is a 24-bit sum of the monsters' +0x16/+0x17; `divide` 0x8386 is a 32-bit divide over DS:3C86..3C8D; each living member's 32-bit XP at +0x27; overflow sets only the top byte (+0x2A) to 0xFF. (harness)
- **Encounter**: budget = half the summed levels of members with `+0x3F & 0xE0 == 0` (capped 255), plus half the top level; monster level = random(min(modifier + top/2, getod(0x21))) floored by getod(0x2F), cap 10; modifier from random(100) thresholds 51/71/86/96 -> 0..4; type = random(16); group = random(record +0x0F); at most 15 monsters and getod(0x22). Monster records DS:0xA962, 0x20 bytes, index (level-1)*16 + type. (harness)
- **Run away** (key `R`): succeeds when d100 <= DS:3C8F, else second roll d100 < round counter DS:3BDB; failure raises 3C8F by 1 (unless 0). (harness)
- **Monster nerve check** (monpick): flag +0x1E bits 4-5 pick the bound table against the party's top level DS:3C1B: below the first bound never flees, then a 50 % / 75 % chance band, above it always. A runner is removed with no reward. (harness)
- **Regeneration**: flag +0x1E bit 6 gives +5 HP (to the +0x11 maximum); a status gets a saving throw and the highest set bit is cleared. (harness)
- **Abilities**: id +0x1C (1..32), use chance +0x1D percent, uses left = low nibble of +0x1E (decremented on use); a sleeping monster only prints its message. Level-scaled values (`levelSum`) loop back to *after* the `clc`, so the carry out of one pass is added into the next (verified on 2 of 1500 random vectors; null control `abilityCarry`). (harness)

> **Correction (2026-11-26):** pass 1's "Open" text said the combat spell table has 110 entries. The cast table at DS:0x39E2 has 94 reachable entries (one per spell); the non-combat table at DS:0x2BEB also has 94 (45 distinct handlers).

Harness note: stub argument lambdas that read memory (e.g. the `ptext` log reading DS:3BDC/3BDD) are now recorded as reads of the call (`harness.py`); older committed vectors are unaffected.

## 4. Pass 3 findings

- **qcast**: spell flag bytes DS:0xC5DC (bit0 combat only, bit1 outside only, bit2 pick member, bit3 pick monster group, bit4 needs getod(0)&0x80), cost bytes DS:0xC63A; item info record[0x11]==0xFF casts spell record[0x12], else adds record[0x12] to a stat. `use` jumps into the same gates at 0x894F. Handlers that `pop ax` before `jmp` drop their return address (their jmps are stops); the fail path 0x971F goes through ddal to backview 0x74B6. (harness)
- **Greeting 0x3206**: menu A/R/B/S; surprise by either side; run/bribe/surrender wipe gold; alignment counter +0x6F is clamped. (harness)
- **okrest hangs deliberately** (`jmp $` at 0x7100) when an aged stat reaches 0; the spare-one-member ambush compares a 0-based index with a 1-based roll. (harness)
- **Movement**: wall byte DS:3C3C and door layer DS:3C10 hold 2 bits per side; rotation set DS:3C3D..3C40; encounter flag DS:3C18 set when random(getod(0x1D)) equals getod(0x1D); crossing 0..15 jumps to the edge loaders (yplus/xplus/ymin/xmin). (harness)
- **Pooling**: gems 16 bit, gold 24 bit (top byte saturates at 0xFF), food 8 bit capped at 40 on gather; share gives the remainder to the current member. (harness)
- **Doors**: a door in front opens only if getod(0x1E+wallcode)==1; pick-lock rolls random(100)+4*getod(0x31) against the member's +0x6C; bash sums the party's might (+0x18) against getod(0x2D). (harness)
- **Overlays** (see the 2026-11-26 correction in section 5.1 for the table layout): `.OVR` = 7 LE words (magic 0xF2, code load 0xF48F, code size, data load 0xC940, data size, bss, entry); entry installs the special-cell dispatcher into DS:0x134 and sets DS:0x132=0xC940; dispatch reads cell table at data+0x33 (count data+0x32), direction masks, word handler table; a miss goes to `erase` then `encountr`. 55 overlays / 886 special cells censused with `rules_oracle/ovr_census.py` (handlers call stanp, wait_, erase, clrbtm2, encountr, ph2, random, loadnext, blacks/food/tavern/temple/training...). 77 table entries fall outside the code (DEMON, part of PP4/AREAE2: different table layout, not analysed). (code-read, census)

> **Correction (2026-11-26):** `.OVR` header word +0x00 is the magic 0xF2 (not an entry offset), +0x02 is the code load offset, +0x0C is the real entry offset. The opcodes are now disassemblable (`rules_oracle/lst_ovr.py`). Pass 2's "qcast is code-read only" is closed.

## Open (all listed in `docs/mm1/TODO.md`)

> 2026-12-05: `mm1-rules-world` and `mm1-ovr-code` are closed (section 15); the list below is historical.

- `mm1-rules-world`: thievery/skills beyond lock/bash/search, the chest-open flow CODE+0x3752 (disarm / open / force; needs a richer harness state), class-dependent sites listed in 5.5, the terminal screens' internals (`statue` 0x276C, `getinfo` 0x46CB, `gatgold` 0x7636).
- `mm1-ovr-code`: 14 % of reachable handler instructions never executed by the fuzz (gated paths, 5.2); the event table is a behaviour census, not a scripted-event language: a remake that wants the gated outcomes can run the handler code with `x86.ts`.

Paths tried: r2 listing (misaligned) -> custom capstone lister; first RSM parse
paired addresses with the wrong names -> re-derived and checked against code. Pass 4: translated-block cache staleness (Unicorn kept code from the previously loaded overlay and TBs built without hooks recorded no reads -> `ctl_flush_tb`); sorting the dispatcher's table addresses by a fixed data+0x33 layout (wrong, see correction); fixed 40 M-instruction run limit on runaway handler loops (hung generation -> 60 k limit, such runs are dropped).

## 5. Pass 4 findings (overlay execution, event table, town services)

Grades as in section 3. "x86 replay" = the TypeScript interpreter `tools/mm1/x86.ts` re-executes the *exact instruction bytes* the oracle executed (recorded in each vector's `code` map) over strict memory: an extra read, a different write set / value, register or UI-call log fails; every flow has null controls (shifted key script, ADC without carry-in). This replaces hand-translation for the long UI-driven routines; the formulas below are code-read summaries of those bytes, the replay is the evidence.

### 5.1 Executing `.OVR` code

- Memory model: overlay code at CS:0xF48F (inside the code segment, below DS), overlay data at DS:0xC940 (`getod(n)` = byte at `[DS:0x132] + n`, `putod` writes). The overlay's code start (CS:0xF48F) installs `DS:0x134 = 0xF4A1` (the dispatcher) and `DS:0x132 = 0xC940`; the header `entry` (+0x0C) is a C-runtime stub that zero-fills bss and calls the code start (confirmed by listing, `lst_ovr.py`).
- The game calls `special` (CODE+0xD2E: `call [DS:0x134]`) from `stclr` (CODE+0x11D3) when **bit 7 of the page-1 maze byte** (`DS:3C10`, = MAZEDATA page 1 `+0x100 + cell`) is set; `erase` (CODE+0x4449) clears that bit in `DS:3C10` and in the maze buffer `DS:3DFA + cell` (the special mark is one-shot). (code-read)
- Cell id = `y*16 + x` (`draw` CODE+0xF45; `DS:3C39` = y, `DS:3C38` = x; a `shl al,4` leaves y bit 4 in CF and the following `adc` adds it, so y >= 16 would shift the id by one - never happens in the shipped maps). The maze buffer is the 512-byte MAZEDATA record read to `DS:0x3CFA` (page 0, wall byte -> `DS:3C3C`) and `DS:0x3DFA` (page 1 -> `DS:3C10`); the same address is the roster buffer when a roster is loaded. Cell loader rule (harness, 600 vectors): a cell flagged dark (page-1 bit 0x20) shows the dark view when the light counter `DS:3C9C` is 0, otherwise decrements it; an overlay flag `getod(0x2E) & 1` also forces the dark view when `DS:3C9C` is 0 (stops 0xFA3 lit / 0x11F8 dark).
- **Dispatcher** (CS:0xF4A1, same code shape in 54 overlays, absolute table addresses patched by the assembler per overlay - read them from the instructions, `ovr.ts tableLayout`): scan bytes `cells[0..count)` for the cell id (count byte `DS:0xC972`), `facing & masks[i]` (`DS:3C3D` = 0xC0 N / 0x30 E / 0x0C S / 0x03 W) must be non-zero or the call returns through `wait1`, then `clrbtm2; call handlers[i]; clrbtm2; jmp inwait` (the handler's AL is a pending movement key). A cell not found falls to the **miss path** at CS:0xF4B5 (same address in every overlay): `erase` then `encountr` (CODE+0x45FD, sound + three text prints + `encounter` 0x2F87 whose group builder is `encGen`), or a custom jump (18 overlays) / inline block (10) in 28 overlays, and a plain `wait1` in 2. (harness: `ovdisp` 300 vectors incl. PP4/AREAE2; `dispatch()` in `ovr.ts` agrees with the real dispatcher on every vector; null control = wrong count byte)
- Handlers share MM.EXE helpers: `stanp` 0x4436 (sound 2 + text at `DS:3BD4`, row 0x15), `ph2` 0x40E1 / `ph2one` print, `wait_` 0x4582 (key), `erase`, `random` 0x451B, `loadnext` 0x509D, `statue` 0x276C (bp = statue number, the overlay stores it in its own data), shop/temple/tavern/training/food entries. Executed for real in the harness; only the screen/file layers and the terminal flows (`loadnext`, `retfmaze`, `loadgo`, `statue`, shops, `encounter`, `getinfo`, `wait1`, `inwait`) are stubbed and logged.
- The 886 "special cells" of pass 3 were `sum(count byte)` over all overlays read as `[data+0x33..]` tables. The real dispatcher reaches **821 scanned entries = 816 distinct cells** (first match wins) in the 54 table overlays; the 77 "outside the code" entries were the wrong table layout of DEMON/PP4/AREAE2 (below).

> **Correction (2026-11-26):** pass 3 said "77 table entries fall outside the code (DEMON, part of PP4/AREAE2: different table layout)" and counted 886 cells. The cell/mask/handler table bases are *per-overlay immediates of the dispatcher* (not fixed at data+0x33), and three overlays are special: **DEMON has no table** - its `DS:0x134` handler (CS:0xF4A1) is one table-less routine (a typed-word gate: 15 keystrokes compared against a short obfuscated word in the overlay data; success `loadnext`s to Sorpigal 8,5; the word itself is deliberately not recorded here) and its `data+0x32` byte is text; **PP4's count byte (20) exceeds its real table (15 entries)**, so the scan runs on into the mask bytes (`0xFF`) and the handler table: two junk "handlers" `0x2021` / `0x5245` (ASCII words) are reachable only for cells whose id equals those bytes (cells 12 and 204), which the maze does not flag special; **AREAE2's count byte (5) is smaller than its 7-entry table**, so the last two entries are dead. (harness + TS decode, `export-events.test.ts`)

### 5.2 Per-map event table (`mm1-ovr-code`)

`rules_oracle/ovr_events.py` runs every distinct handler 150 times against randomised party/map state, scripted keys and mutated overlay-data flag bytes (the bytes the handler actually reads), and records the distinct behaviours (UI/terminal call sequence, overlay-data writes, party position writes, character fields touched, maze-flag writes) with the keys that select each. Result `rules_oracle/ovr-events.json.gz` (committed, deterministic, 112 KB); `tools/mm1/export-events.ts` re-derives from the game files and **fails on any disagreement**: dispatch for all 256 cells x 4 facings, every logged text pointer -> string (each harness text must exist NUL-terminated in the overlay data / MM.EXE), every `loadnext` destination -> screen (loadmaze key tables), the special-flag cross-check. Export: `public/assets/mm1/dosega/data/ovr-events.json` (via `buildAssets`) + `town-tables.json`.

| Quantity | Value |
|----------|-------|
| overlays / dispatched cells / handlers explored | 55 / 816 / 628 (+ 55 miss paths) |
| handler kinds (by reached terminal call) | encounter 195, teleport (`loadnext`) 101, text/flag/sound only 298, statue 8, exit-to-map (`retfmaze`) 5, and 5 each of shop (`blacks`), food, tavern, temple, training |
| special-flagged cells (page 1 bit 7) | 3090 in the 55 screens: 812 have a dispatcher entry, **2278 have none and take the miss path**; 4 table entries sit on unflagged cells (dead) |
| miss paths | `erase`+`encountr` 24 overlays; custom jump 18; inline block 10; `wait1` (nothing happens) 2 (ASTRAL, ENF1); DEMON none |
| instruction coverage of reachable handler code | 16,915 / 17,872 (94.6 %; was 85.8 % before section 6.6) |
| `loadnext` destinations | 206 distinct executed (al,bl,bp) triples: 31 are immediate-encoded and match a static site decoded without the emulator, 175 are register-computed (table-driven teleporters) |

Destination decode (`loadmaze` CODE+0xD35/0xD71, harness `scrkey` 100 vectors): `loadnext(AL, BL, BP)` with BP = area class 0..3: `DS:0x173[BP]` is the start offset into the key-word table `DS:0x17B` (55 words `(BL<<8)|AL`), scanned unbounded; the match position is the **MAZEDATA screen index** (the same index selects the colour-set byte `DS:0x13C[i]`, the overlay file name `DS:0x1E9[i]` and the record offset `i*512`). Teleport handlers write the arrival position into `DS:3C38/3C39` first (stairs and trap doors keep the current x,y: `keepPosition`). The facing is kept.

Coverage gaps (superseded by section 6.6: 29 of 628 handlers keep unreached code after the harness fix; the DEMON typed-word gate is deliberately unexplored; the five 100 %-unreached handlers named here were a stub bug). Those outcomes are not in the table; the handler code itself is executable with `x86.ts` for anyone who needs them.

### 5.3 Town services (`mm1-rules-world`, partly closed)

Common: `deduct` CODE+0x2ED7 subtracts a 16-bit cost (`DS:175A/175B`) from the member's 24-bit gold (+0x39) and, on borrow, prints "no gold" (CODE+0x2437) and returns CF; a town service is entered with the town number `getod(0)` 1..5 (Sorpigal, Portsmith, Algary, Dusk, Erliquin; anything else is treated as 1). `gatgold` (G key) is the pooled gather of pass 3. Leaving (`outbl2` CODE+0x29F4) turns the party round 180 degrees (swaps the facing masks).

- **Food** (0x1DF3): Y/N; price per member `DS:0x13D6[town-1]` = 5, 10, 20, 200, 50 gold; each member who can pay gets food set to 40 (+0x3E = 0x28), others are skipped; the closing text depends on whether anyone paid. (code-read, x86 replay 200)
- **General store** (`blacks` 0x2196): keys A/B/C buy from stock list A/B/C (6 item ids per town, `DS:0x1538/0x1542/0x154C`, exported in `town-tables.json`), D sells, 1-6 pick the member, G gathers gold, ESC leaves. Buy: `getinfo` fills the item record at `DS:3CEA..`; price = 16-bit word `DS:3CEF`; needs a free slot among +0x46..+0x4B (else "pack full"), gold -= price (borrow -> no-gold), item id goes in the slot and the item's initial charge byte `DS:3CEE` into the parallel slot +0x0C. Sell: the price is halved once (`rcr`), halved again when the member's charge byte for the slot is 0 and the item has charges; gold += result; slot and charge cleared. (code-read, replay 200)
- **Temple** (0x1F2D, `right7` 0x2CC6 prices): heal cost by the member's condition byte +0x3F: eradicated (0xFF) `DS:0x1731[town]` = 2000, 5000, 5000, 2000, 8000; any other value with bit 7 set `DS:0x1727` = 200, 500, 500, 200, 1000; any other non-zero condition or HP below max `DS:0x171D` = 25, 50, 50, 25, 100; healthy members cannot buy a heal (cost 0 = menu ignores the key). Paying clears +0x3F, restores HP (+0x33/34 = max +0x35/36); resurrecting an eradicated member also adds 10 to +0x25 (age) and drops +0x1B/+0x1C (endurance) by one. Uncurse `DS:0x173B` = 500, 1000, 1000, 1012, 1500: clears every equipped slot (+0x40..+0x45, and its +0x0C twin) whose item info byte `DS:3CEA` is 0xFF. Third service `DS:0x1745` = 250, 200, 200, 200, 250 (8-bit cost; copies +0x11 to +0x12). (code-read, replay 200)
- **Tavern** (0x2544): A drink and B tip cost 1 gold each; a member with a condition (+0x3F != 0) is refused; per-member drink counter `DS:0xDA8[m]`: from the third drink on, `random(count+10) >= member +0x1C` sets condition bit 0x10 in +0x3F (unless bit 7 is already set); a tip needs a prior drink and yields the town's rumour (pointer table `DS:0xE45`, entry `count>>2`) only on `random(3) == 3`; C and G (gather) as in the other services. (code-read, replay 200)
- **Training hall** (0x1B08): A trains the selected member through the level-up commit already ported (`levelup` 0x1B68, `xpthr`/`xpcmp`/`traingold`), 1-6 select, G gathers, ESC leaves. (replay 200 incl. the commit)
- **Trap effect** (CODE+0x3D65, called by `trap` 0x3749 and the chest flow): type = `random(11)` picks one of 11 messages; base damage b = 4 << (L-1) for trap level L = `DS:3C79` (b = 4 for L <= 1), damage = random(b) + b with one discarded draw first; types 1..6 use resist byte tables `DS:0x1ACE..` by level band (L < 2: none; 2-5, 6-9, 10+); a party-wide resistance percentage `DS:3C95+k` halves the damage on `random(100) < pct`; every member then takes it through the shared damage path (`0x3EA0`, as `apdmch`), followed by the screen delay. (code-read, replay 300) **Correction (pass 7, section 15.3):** only the member at DS:0x3BD6 takes the full damage, the others half; each member has its own resistance-byte and luck saves and can get the type's condition; the per-type tables are the resist offset 0x1ACE and the conditions 0x1AD9 / 0x1AE4 / 0x1AEF.

### 5.4 The bit-7 touch-effect question (`mm1-rules-world`, closed)

Monster `+0x1B` is read in exactly two places in MM.EXE: `monbon` (CODE+0xA60F: bit 7 set -> `savechar` 0xA655 and return; bit 7 clear -> handler `+0x1B & 0x7F` through `DS:0x3229`) and the monster-info screen (CODE+0xD5D6, prints Y when non-zero). With bit 7 set the effect handler is **never called**: the routine only rolls the saving throw (one `random(100)`), stores the result in `DS:0x31B1` (`csave`) and returns it in AL; the sole caller (CODE+0x9DA2, monster attack) ignores AL, and the only reader of `csave` (CODE+0xB601, the spell/ability resist path) re-runs `savechar` immediately before reading it. 96 of the 195 monsters carry bit 7 (values 129..151 = `0x80|N`, N = 1..23): their touch effect is a **no-op that consumes one RNG draw**. Other `[bp+0x1b]` hits in MM.EXE/overlays (0x1C01, 0x200C, 0x72F9, 0x8FDF, AREAA1) address character records (endurance), not monster records. (code-read; `monbon` harness already replays the save path)

### 5.5 Class-dependent code inventory (`mm1-rules-world`, partial)

Sites that read the class byte (+0x14, `mov bp,0x14`): `training` 0x1BE2 (cmp 7), `right6` 0x2AA2, `right7` 0x2EAB, `trap` 0x3BE7 (class 2), `viewall` 0x5D9D, `quickr` 0x68D4, `okrest` 0x7202/0x7224 (classes 4/5, 2), `equip` 0x7B0E, `qcast` 0x8844 (3/5), `frommiss` 0x9CFC, `attackp` 0xA3B3/0xA448/0xA54D (4/3), `savechar` 0xA670 (class 2 +20), `poption` 0xBEC0, `comcast` 0xC852 (3/5), `goz34` 0xD603. The ones with rules content (spell lists, save bonus, rest, attack) are ported; `trap` (disarm), `equip` (class restriction masks), `frommiss` and `poption` are not analysed yet.

## 6. Pass 5 findings (chest flow, class sites, thief skills, terminal screens, gated handlers)

Grades as in section 3; "x86 replay" as in section 5. Sections are appended unit by unit.

### 6.1 The chest flow CODE+0x3740 / 0x3749 -> 0x3752 (`mm1-rules-world`, closed; also closes the `trap` 0x3BE7 class site)

Run whole from the game's bytes: 3000 vectors for the flow (`chest`, entry 0x3740) and 300 for the bare trap entry (`chesttrap`, 0x3749 = trap effect 0x3D65 + `chkall`), random party / chest state / key script, strict reads, writes, UI call log, registers; null controls (key script shifted by one, ADC without carry-in) fail. (harness; replay by `runTown`). The vectors reach the open, disarm, detect, trap-fires, gold/gem/item distribution, no-room and party-wipe (`alldead`) paths (900 distinct instruction addresses over 600 sampled runs).

State bytes: chest state `DS:3C78` (0 not rolled, 1 trapped, 2 no trap), chest level `DS:3C79` (0 = cloth sack), three item ids `3C7A..3C7C`, gold word `3C7D/3C7E`, gem byte `3C7F`; overlay byte `getod(0x30)` is the map's trap-sense modifier. The party table is `DS:3CA8` (word pointers).

- **Trap roll on first sight** (state 0): `thr = min(255, 8*level + getod(0x30))` (the `shl ah` leaves `8*level` in AH, 8-bit); state becomes 1 (trapped) when `random(100) < thr`, else 2. The chest picture and the level-th 13-byte name from the table at `DS:0x1A3D` are shown.
- **Menu**: `1` open it, `2` find/remove trap, `3` detect magic/trap, ESC leaves (clear text, `chkall`, redraw).
- **Who tries** (0x3CC6): a one-member party uses member 1; otherwise the prompt asks for `1..n`, ESC returns to the menu; a member with `(condition +0x3F) & 0xE1 != 0` (dead/stoned/paralysed/... bit set) is refused with a noise and the prompt repeats.
- **`1` open** (0x3BAB): only a trapped chest (state 1) can bite: the trap fires (trap effect 0x3D65 then `chkall`) when `random(t + 5) < t` with `t = getod(0x30) + (AH << 3) + carry`, where AH is whatever the preceding code left in it (the code reads the level into AL by mistake where the first roll loads AH - **quirk: not a pure function of the level**, it is the stale AH of the member prompt, so the chance is high). Then the loot is paid out whether or not the trap fired (state is not tested again).
- **`2` find/remove trap** (0x3821): only for state 1: skill `s = member +0x6C`; `s < 100`: the trap fires when `random(100) >= s`; `s >= 100`: fires when `random(s + 5) >= s`. A disarm that does not fire the trap falls into the same loot payout ("it opens").
- **`3` detect** (0x3BE4 -> 0x3BE7): class byte +0x14 equal to 2 or 4 prints the bad-class message (noise 2, delay) and returns to the menu; otherwise a member with both spell-point bytes (+0x2B, +0x2C) zero gets the no-spell-points message; else one spell point is taken (16-bit decrement), the screen shows "magic / trap" with a `Y` marker at column 12 when any of items / gold / gems is non-zero and a `Y` at column 22 when the state is 1, then the menu is redrawn (nothing is opened).
- **Payout** (0x3864): gold = `3C7D/3C7E` divided by the party size by a 32-iteration shift-subtract loop (0x3B49), each member gets the quotient added to its 24-bit gold (+0x39, top byte saturates at 0xFF), the remainder is discarded and the chest gold zeroed; gems go whole to one random member (16-bit +0x31, high byte saturating); the first non-zero chest item goes to the first member (party order) with a free slot in +0x46..+0x4B, with `getinfo`'s charge rule (a charged item gets `random(..)` charges in the parallel byte slot +0x0C+k, else 0); the item id is cleared from the chest *before* the search, so when nobody has room the item is gone. Then the screen delay and `chkall`.
- Delay helper 0x3FEA is `bx * DS:0x1938` into `machdelay` (stubbed, logged).

### 6.2 Inventory commands and the class sites `equip` 0x7B0E, `poption` 0xBEC0, `frommiss` 0x9CFC (`mm1-rules-world`, closed)

Run whole from the game's bytes like the town flows (key script via stubbed `wait_`, screen layer stubbed and logged, `getinfo` and `resetsts` / `resetac` / `resetres` executed for real): `equip` 0x7A67 (3000 vectors), `remove` 0x7E7B (1500), `trade` 0x8027 (1500), `discard` 0x7428 (600), `poption` 0xBE00 (600). Strict reads, writes, UI call log, registers (harness). `equip` executes 377 of its 385 instructions (the 8 never reached are the "class not 1..6" / "alignment not 1..3" fall-throughs, which the generator also feeds with 0/4/7/random bytes without reaching them: the earlier jump tables treat them as the same refusal). The prose below is a code-read summary of the replayed bytes (details such as the exact message texts are not restated). Null controls: key script shifted by one and ADC without carry-in (equip, remove, trade, discard) and a **wrong class byte** (class gates of `equip`, `poption` and the chest `3` key must change the run).

- **equip** (0x7A67): item letter A..F picks a pack slot (+0x46..+0x4B, empty slots are skipped when counting); `getinfo` fills the item record at DS:3CE9..; the class restriction byte is DS:3CE9 and **the item is refused (noise, delay) when `class bit & DS:3CE9 != 0`** with the class bits Knight 0x20, Paladin 0x10, Archer 0x08, Cleric 0x04, Sorcerer 0x02, Robber 0x01 (class byte +0x14; any other class value is refused too). Alignment (+0x12: 1 good = 0x80, 2 neutral = 0xC0, 3 evil = 0x40) is ANDed with the same byte: a result of 0 or exactly 0xC0 is accepted, anything else refused. Item id categories decide the equip slot class: 1..0x3C weapons, 0x3D..0x55, 0x56..0x78, 0x79..0x9B, 0x9C..0xAA armour groups, 0xAB..0xFE misc (one item of each group at a time in the six equip slots +0x40..+0x45; a conflicting item prints a message; misc items conflict only with the same id). The item is moved out of the pack slot (with its charge byte from +0x0C further) into a free equip slot, DS:3CEA/3CEB add a stat bonus to the stat pair named by DS:3CEA (skipped for 0 / 0xFF; value 1 takes a separate path), weapons write +0x68/+0x69 and armour +0x6A/+0x6B from DS:3CF1/3CF2, then `doneequ` runs the recalculation (resetsts, resetac, resetres).
- **remove / trade / discard**: the mirror commands (equip slot -> pack, pack -> another member with the same free-slot / charge-byte move, pack slot cleared).
- **poption** (0xBE00, the combat option line): prints the character name, picks the option letters for the current member: attack always (`A` at DS:38B7 when the member's rank flag DS:3C08+index is set), fight `F`, shoot `S` (DS:38B5) when class is 3 (Archer) **or** the character's +0x6A is non-zero, cast `C` (DS:38B6) when either spell-point byte +0x2B/+0x2C is non-zero. The site 0xBEC0 is that class-3 test.
- **frommiss 0x9CFC is not a class site**: `bp = 0x14` there indexes the *monster* record (+0x14 attack count, +0x13 damage die, through DS:3CB4), not a character. The routine (monster attack setup) is already ported and verified as `monhit` (`rules.ts`, with the missile flag DS:3189 selecting the missile damage / single attack branch). > **Correction (2026-11-26):** section 5.5 listed `frommiss` 0x9CFC as a class-reading site; it is not.

### 6.3 Terminal screens' own code: `getinfo` 0x46CB, `statue` 0x276C, the `loadnext` chain 0x509D (`mm1-ovr-code`, closed)

The overlay runs of section 5 stub these as terminals; they are now replayed whole (x86 replay, strict reads / writes / UI log / registers; harness): `getinfo` 600 vectors, `statue` 600, `loadnext` 800. Null controls: a wrong item id / area class (inputs the code must really use) and the key-script shift (`statue`).

- **getinfo** (AL = item id): ids below 0x56 index the 24-byte record table at DS:0x917A (`(id-1)*24`), ids from 0x56 the second table at DS:0x9972 (`(id-0x55-1)*24`); id 0 walks the loop 255 steps (8-bit decrement from 0). The record is copied to the info buffer DS:0x3CDA: bytes 0..13 (the name), a 0 terminator at +14, then record bytes 14..23 at +15..+24. So DS:3CE9 = record +14 (the class / alignment restriction byte used by `equip`), 3CEA.. the effect type and values, 3CEE the initial-charge flag used by `blacks` and the chest payout, 3CEF/3CF0 the price word.
- **statue** (BP = statue number, doubled to index a word table; 16 or more selects entry 0): clears the text area, prints a header line and the statue's text pointer, a delay (`delay` 0x2461 with BX = 0xB), `clear7`, noise 2, prints the second text from a 16-entry table at DS:0xE4F, waits for a key, then `outbl2` (turn the party round 180 degrees, section 5.3). No state is changed beyond the facing swap.
- **loadnext** (AL / BL = key words, BP = area class): shows the loading text, then `loadmaze` (screen key resolution of section 5.2, `readmaze_` and `ovloader_` stubbed and logged with the record offset DS:0x138 = index * 256 words), clears 0x20 bytes at DS:0x3CB8, then `loadtype` (monster picture slots from `getod(1..7)` through `getshape`), `resfrinn` (screen clears, command line, `draw`). The chain reads the *new* overlay's data (random overlay bytes in the vectors); screen/file/graphics leaves are stubs.
- `x86.ts` gained `loop` (E2) for the 0x20-byte clear.

### 6.4 Maze layer byte (page 1) bits 0x02 / 0x08 / 0x20 (`mm1-rules-world`, closed)

The page-1 cell byte, loaded to `DS:3C10` by `draw` (section 5.1), is read by 18 sites in `MM.EXE`; by mask: `0x55` wall/door bits per side (movement, search, lock, bash: sections 3-4), `0x80` special cell (`stclr`, cleared by `erase`), and the three that were open:

| bit | meaning | readers (CODE) | what the game does |
|-----|---------|----------------|--------------------|
| `0x02` | **anti-magic square** | non-combat cast `qcast` 0x8A2B, combat cast `comcast` 0xCA65, monster special ability 0xB3D3 | the spell / ability is refused with a message (in qcast the cost has already been paid when the gate prints its message; in comcast the gate is checked before the handler runs; the ability case prints and aborts; the ports reproduce each) |
| `0x08` | **no-rest square** | `rest` 0x6EE8, the camp-type spell handler 0x941D | rest prints the refusal after noise 2 and returns (key wait); the spell handler takes its fail path 0x971F |
| `0x20` | **dark cell** | cell loader `draw` (0xF78 / 0x11D8) | dark view unless the light counter DS:3C9C is non-zero (then it is decremented), section 5.1 |

Grade: harness. The behaviour was already inside the harness-verified ports (`world.ts` QCast / Rest, `spells.ts` ComCast / MonsterAbility, `ovr.ts` cellLoad); `__tests__/maze-bits.test.ts` adds the census and null controls (flip the bit as the port sees it: the run must differ on some vector of `qcast`, `cast`, `rest` / `okrest`, `cellload`). > **Correction (2026-11-26):** `data-structure.md` listed `0x02` and `0x08` as "unidentified"; they are the anti-magic and no-rest flags above. (The remake cell fields in `tools/mm1/map.ts` are unchanged; add `noMagic` / `noRest` there if a remake wants them.)

### 6.5 Thief skills census and `gatgold` 0x7636 (`mm1-rules-world`, closed)

- **There is exactly one thief skill, the byte at character +0x6C** (set to 1 at creation by `create` 0x587C, to 0x32 for the Robber branch 0x58BF, +2 on every level-up at 0x1BD7, section 3). A census of every `MM.EXE` access to offset 0x6C through the character pointer finds three readers: pick lock `unlock` 0x4B5E (`random(100) + 4*getod(0x31)` against it, section 4), the chest disarm 0x382B (section 6.1) and nothing else. There is **no** separate trap-finding, stealth, or search skill: `search` 0x4A28 reads no skill byte, and `+0x6D` is only cleared for the whole party (CODE+0x8C33) and never read. (code-read census; the two reading routines are harness-verified.)
- **gatgold** (CODE+0x7636, the gold-gather command): sums each member's 24-bit gold (+0x39..+0x3B) into three byte accumulators (DS:3C86..3C88, the high byte saturating at 0xFF) and stores it into the current member's record, clearing the others. Run whole (400 vectors, x86 replay; null control: a perturbed gold byte read). Part of the older pooled `gather` 0x74BC family of section 3.

### 6.6 The gated handler code (`mm1-ovr-code`, narrowed)

> **Closed by pass 7 (2026-12-05, section 15):** the 29 gates are listed and opened there; "not claimed to be typed-word gates" below was too cautious: eight of the 29 are (seven words / letter pairs and one combination), recorded on their wrong path only.

> **Correction (2026-11-26):** section 5.2 attributed the 100 %-unreached handlers (ALAMAR `f56c`, ASTRAL `f5EA`, BLACKRN `f710`, BLACKRS `f718`, WHITEW `f767`, AREAB1/B3/A1 ...) to "multi-step story-flag chains and typed-word gates". That was wrong for almost all of them: **every run errored in the harness** (unstubbed graphics routines `treaspix` 0xDC19 / `loadcas` 0xDC16 / `monstpix` 0xDC1C and `ptext` 0x4009 write to video memory, busy-wait delay loops exceeded the instruction limit, `wait_` key loops waiting for space / a digit never saw one), so no run completed and no coverage was recorded. Fixed in `ovr.py` (leaf stubs added; `Ovr.FAST` exploration mode shortens the pure busy-wait idiom `mov bp,0xFF / dec bp / and bp,0xFF / jne`, advances the print cursor by the string length in the `ph2` / `ptext` stubs so print-until-column loops end, and offers space and the digits in the key tail). The recorded `ovcell` / `ovdisp` vectors are unaffected (those runs never reached the new stubs; the TS `stubTable` got the same leaves).

What the gates really are, from the handlers' own code: story and quest state live in the **character record**, not in the overlay (the Black Knight screens test `+0x6D` ranges and OR flags into `+0x75` / `+0x78` from a table of item ids compared against the equipped items `+0x40..+0x45`, the pit screens count `+0x72` bits), plus overlay-data flag bytes and the party's item ids. The exploration now mutates the character-record fields a handler read (all members or the first, values from the handler's own compare immediates and from overlay-data bytes it read) as well as the overlay-data bytes (`--refine` re-explores overlays that still have gaps with more runs).

Result (250 runs per handler, 300 on refined overlays, deterministic seeds): **16,915 / 17,872 instructions of reachable handler code executed (94.6 %), 29 of 628 handlers still with unreached code** (largest remaining, instructions unreached: AREAE1 `f53d` 193 of 229, AREAE2 `f5F4` 132 of 155, AREAC4 `f586` 106 of 199, CAVE8 `f4E3` 103 of 118, AREAE4 `f607` 68 of 127, WHITEW `f767` 55 of 217, AREAB2 `f4E0` 44 of 98, AREAD4 `f698` 43 of 152; the miss paths are counted separately: 1,207 of 2,082). The 100 %-unreached list of section 5.2 is gone (ALAMAR and ASTRAL are fully covered, BLACKRN 208 of 227, BLACKRS 208 of 244, WHITEW 162 of 217). Those remaining gaps need a conjunction of several gate values (class + item + flag combinations) that the random mutation has not hit; they are **not** claimed to be typed-word gates. DEMON's typed-word gate (section 5.1) stays deliberately unexplored: the committed event table now stores **no key script of any outcome** (the per-outcome `onKeys` first-key lists are dropped as well, `compact_to_gz`), so nothing about a typed word can be recovered from it; the vectors of this pass contain no overlay-gate runs.

Smallest next step for the remaining 29: per-handler constraint solving (take the unreached branch's compare, find which byte it reads - the exploration already records character offsets read - and set exactly that byte); the handler code stays runnable with `x86.ts` for anyone who needs a specific outcome. Grade: harness exploration (not a replayed vector set) for the table; the replay of the recorded runs is section 5.1.

## 7. The combat loop (`mm1-combat-loop`, 2026-12-04)

Grades as in section 3. Unit generators `rules_oracle/units_loop.py` (`combatinit`, `combatloop`), port `tools/mm1/round.ts`, test
`__tests__/round.test.ts`. The loop is run **whole**: every piece verified earlier (`attackp`, `rolldmg`, `apdmmon`, `monhit`, `apdmch`, `monbon`,
`setinit`, `monpick`, `roundend`, `flee`, `comcast`, `ability`) executes for real inside it, and the port **calls** the earlier ports instead of
copying them; the new code is the glue between them. Stubbed: screen / sound / timing leaves (logged), `wait_` (a key script). The run stops at
0x9FC1 battle won (the `victory` unit, section 3, continues from there), 0xA242 `runcomb` (the party ran), 0x6555 `alldead`, or 0x4582 when the key
script is exhausted at a `wait_`: that is the remake's player-input boundary (replaying the same memory with a longer script continues the
battle exactly, because all state, the RNG included, is in memory). The attack-verb list DS:0x30FB..0x3188 walked by the target code is replaced by
synthetic letters in the vectors (NUL positions kept), so no retail text is committed. 1000 battles: 526 stop for input, 273 party wiped, 157 won,
44 ran; every command key is exercised (A F S B R D E C, targets, digits, ESC, junk keys). Null controls (each must change some vector): set-up
`hpNoRoll`, `sideAlways`, `lineNoMinus`; loop `speedGt` (>= vs > on the party threshold), `targetNoSkip`, `noWake`, `shootAnyRank`,
`monsterLineCap`, `actedNotMarked`, `missileNoMinus8`.

### 7.1 Set-up `combat` CODE+0x9736..0x9799

Clears DS:0x3840..0x38A6 (word stores), DS:3897 = monster count, the party table is saved to DS:3848 (`oldor`), ranks DS:3C08..3C0D = 0, round
counter DS:3BDB = 1, the monster order table DS:3C58 = slots 0..14 in order, then `resetsc`:
- `movemond` 0xC310: per monster, HP = d8 + record +0x11, **stored back into the record's +0x11** and into DS:3888+i; AC DS:386A+i = record +0x12.
- `setplusp` 0xBC03 (melee ranks): members 1 and 2 always; member 3 / 4 unless the cell's wall byte DS:3C3C shares a bit with the side mask
  DS:3C3E / 3C3F **and** d100 >= 26; member 5 / 6 only behind a melee member 3 / 4 and on d100 < 6. Outdoors (`getod(0)` bit 7): members 1-5 and the
  6th on d100 < 11. DS:3C19 bit 7: everyone. Then the **monster melee line** DS:3C11 = ranks + d(ranks + 1) - 1.
- `setinit` (section 0 table).

### 7.2 Party turn: `topround` 0x9799, `poption` 0xBE00, `getcharg` 0x9809

- No monsters left -> battle won. Else the first member in party order whose current speed (+0x1E) is non-zero and **>=** the party threshold
  DS:3BF2, who has not acted (DS:3855+i) and has no condition bit 0xE1, gets the option line; nobody -> the monsters' turn (0x9A76).
- `poption`: A and F (DS:38B7 / 38B4) only for a member on a melee rank; S (DS:38B5) needs a missile weapon (+0x6A non-zero) and the member
  **off** the melee ranks, or an Archer (class 3); C (DS:38B6) needs spell points (+0x2B or +0x2C).
- Keys: A attack the first monster (`atset`: weapon +0x68/+0x69); F fight: with one monster as A, else a letter up to min(DS:3C11, count)
  (`figatt` 0xA299); S shoot: any monster (`shootatt` 0xA31A, missile +0x6A/+0x6B, DS:389A = 1); then `attackp` 0xA399, `rolldmg` (swings + the
  text report 0xC061..0xC15D), `apdmmon` when the total is non-zero, the member counts as acted. B block = acted. R run (`flee`, section 3). D
  delay: a digit sets the delay DS:3C81 (no turn used). E exchange: a member digit swaps the two in the party table and the acted flags; the
  current member counts as acted. C cast: `comcast`, or without spell points the message and the option line again. U `useitem` (wired in the
  remake, not in the loop vectors). Digits 1-6 (view), P, Q and the key value 1 open screens with their own loops (not modelled: the port throws
  `Unmodelled`). Any other key is ignored. ESC in a prompt goes back to `topround` without using the turn.

### 7.3 Monster turn: 0x9A76 .. `doneatm`

- Monster pick and nerve check (`monpick`, section 3). The picked monster tries its `ability` (section 3); if that took the turn -> `doneatm`.
- A monster at or beyond the melee line (index >= DS:3C11) shoots only with a missile ability (+0x1C bit 7) and shots left (+0x1E low nibble, one is
  used): a random member, or the first one standing; otherwise it does nothing this turn (`chkmisl` 0xAE83).
- Melee target (0x9BB1): the next member on a melee rank after DS:3847 (rotating); a member with +0x3F & 0xC0 is skipped (DS:30E3 counts); when
  every one is down, all six ranks open (DS:3C08..3C0D = 1, DS:3C11 = 2 x party size). With no rank flag at all the scan never ends (the game hangs;
  the port throws). Verb: from column 13 on d11, else d15, strings skipped in the verb list.
- `frommiss` 0x9C9E: `monhit` setup, `rolldmg`, party effect DS:3CA5 halves the damage, DS:3CA4 takes 8 off a missile hit (floor 0); a hit wakes
  the target (clears +0x3F bit 0) unless it is dead; `monbon`, `apdmch`.
- `doneatm` 0x9E94: every member +0x3F & 0xC0 -> `alldead`. Else members dead or at 0 HP count as acted, next monster.
- End of round 0x9F1A (`roundend`, section 3): the thresholds count down to 1; then a new round.

> **Correction (2026-12-04):** `clragone` CODE+0xBFE9, called by the new-round code (0x9F52), is **game state**: it clears the acted flags
> DS:3855..385A (party) and DS:385B..3869 (monsters). The `roundend` / `regenmon` / `monadv` units stubbed it as a screen call; their vectors stay
> valid (they never read the flags afterwards), but a round loop without it never lets anyone act twice. The loop oracle stubs it with its writes,
> and `round.ts` applies them when a sub-port logs it. `clropt` 0xBFD1 likewise resets the option letters DS:38B4..38B7 to 0x20 (same treatment).

> **Correction (2026-12-04):** section 6.2 said `poption` offers S "when class is 3 (Archer) **or** the character's +0x6A is non-zero". The code
> (0xBEA5..0xBEDF) offers S only when +0x6A is non-zero **and** the member is off the melee ranks or is an Archer; an Archer without a missile weapon
> gets no S, and A / F are offered only on a melee rank.

## 8. The remake runtime: the game's own bytes at run time (`mm1-x86-runtime`, `mm1-remake-events`, `mm1-remake-chest`, 2026-12-04)

Grades as in section 3. The remake engine (`tools/mm1/remake/`, `docs/mm1/remake-plan.md` round 2) runs the special-cell handlers and the MM.EXE screens
they lead to with the same 8086 interpreter (`x86.ts`) that replays the overlay and town vectors, now fed the user's own `MM.EXE` / `.OVR` bytes from the
engine image at run time (nothing committed). Choice by evidence: the pass-4/5 event table (section 5.2) is a behaviour census, not a scripted-event
language (628 handlers, 175 of 206 teleport destinations register-computed, 5.4 % of reachable handler code never reached), so hand ports per handler
would be 628 small unverifiable translations; the interpreter needed no new opcode for any of them (census below).

### 8.1 Image-fetch mode (harness)

`X86` takes either the recorded `addr -> bytes` map or a `fetch(ip)` over the image; the instruction length comes from the decoder (operand bytes
consumed), and in recorded mode the decoded length must equal the recorded length (checked on every replayed vector). An opcode or form outside the
modelled subset throws `X86Unsupported` (the engine reports it as unmodelled and refuses the key that led there). Evidence
(`__tests__/runtime.test.ts`, skips without data): every recorded vector that carries executed code - `ovdisp`, `ovcell`, and the 17 `runTown`
units (food, general store, temple, tavern, training, trap effect, chest, chest trap, equip, remove, trade, discard, `poption`, `getinfo`, `statue`,
`loadnext`, `gatgold`) - replays identically (strict reads, writes, registers, UI log) with the code fetched from MM.EXE (+ the vector's overlay at
CS:0xF48F), and every recorded instruction is byte-equal to the image. Null controls: the overlay of another screen in the image; a fetch shifted by
one byte at the entry.

### 8.2 The engine stub set (harness: `rtcell` 400 + `rtinn` 400 vectors, 60 + 30 committed)

What runs for real: the dispatcher, the handlers, `stanp`, `erase`, `random`, `ptext` / `ph2` / `ph1` / `cout` / `pdec` and their cursor
bookkeeping, `chkall`, `wait1` / `inwait` up to the key wait, the services, `statue`, `getinfo`, `gatgold`, `retfmaze`, the inn `town` 0x6036, the
main menu 0x5202, the inn exit 0x6368..0x64A0, `outbl2`, `resgrph`. Stubbed: the character output `puts` CODE+0xBCC (cursor rule: column word
DS:0x10F, row word DS:0x111; a column past 39 is pulled back to 39 on the row above; each character advances, wrapping at 40; 0x0D starts a row; bit 7 =
inverse video; **code**, the rest of the text path is harness), `home` (DS:3BDC/3BDD = 0) and `outline` (home, the frame, then
`push [3BB9] ... pop [3BDD]`: the word at 3BB9 ends in 3BDD/3BDE; **code**), the screen / sound / timing / keyboard leaves (`runtime.ts LEAVES`), the
file layer (`readrost_` 0x188, `writrost_` 0x1BA: the engine keeps ROSTER.DTA as state), `mykbhit` (answers "no key" once, then "key": **hyp**, a
turn-based remake has no real-time keyboard). Engine terminals (where the run stops and the engine continues with its verified ports): 0x4CD9 the main
loop's key wait, 0x4CDC `inwait` (AL = a key a handler read; forward 0x0D / 0xC8, back 0xD0, left 0x08 / 0xCB, right 0xCD, R, S / 0xD3, B are applied),
0xF45 `draw` (the engine's arrival), 0x509D `loadnext`, 0x2F87 `encounter`, 0x6555 `alldead`, 0x64A0 the inn exit, 0x530C create and 0x5CC6 view-all
(refused). `rtcell` runs `stclr` 0x11D3 on random special cells of random overlays with random party state and keys; `rtinn` runs `town`, the main
menu and `retfmaze` on a synthetic roster. Both are recorded under Unicorn **with this stub set** and replayed through `runtime.ts rtStubs` on strict
memory (the replay takes `puts`'s cursor result from the vector; the string bytes stay out of the footprint, and item names read by `getinfo` are
overwritten with synthetic letters before each run, so no retail text is in the committed vectors). Null controls: ADC without carry-in; the key script
shifted by one.

Census (`remake/events.test.ts`, every dispatched cell x facing of the 54 table overlays, 2204 runs from a real engine state with a fixed key
script): **0 unmodelled**; 989 end in `encounter`, 773 in `inwait`, 208 in `loadnext`, 201 in `draw`, 33 still waiting for a key. DEMON's table-less
typed-word gate (section 5.1) is deliberately not run.

### 8.3 The inn and the main menu (harness: `rtinn`)

- **`retfmaze`** 0x5123 (AL = town digit '1'..'5', from the five inn cells after `loadgo` re-read ROSTER.DTA): clears `inparty`, copies each party copy's
  first 0x7E bytes back to the roster record named by its byte +0x7E, fills `inparty` back to front and reverses it over all six bytes (the members
  end up in the last slots, in order), sets each member's town byte DS:0x45E8+slot, `saveros`, then the inn.
- **The inn** `town` 0x6036 (AL = town digit; DS:3BBC = the town number): lists the roster records whose town byte is this town as lines A.. (an `@`
  marks a member); a letter shows that character (`notparty`, ESC back); **Ctrl+letter** (key values 1..n) adds the line to the first free party slot or
  drops it (a full party ignores the key); `X` leaves when the party is not empty; ESC goes to the main menu. A town with nobody prints a notice and
  waits for ESC.
- **Inn exit** 0x6368..0x64A0: party table DS:3CA8 = 0x45FC + 0x80 i, the roster records of `inparty` copied in order, DS:3BC0 incremented per member
  (not cleared first: the code relies on `retfmaze` / start-up leaving 0), facing masks and square of the town start (data-structure "Town starts"),
  then `loadmaze` with area class 1.
- **Main menu** 0x5202: `C` create, `V` view all, `1`..`5` the inn of that town; other keys are ignored.

### 8.4 Where the chest comes from (code + harness pieces)

There is no chest screen after a battle. `victory` (section 3) leaves the treasure in DS:3C78..3C7F; `resorlp2` 0xA255 restores the order, redraws the
names and **jumps to `draw`**, so the square's special cell runs again after every battle; the party finds the chest with **Search** (`searchit`
0x4A28, harness `Door`): any of DS:3C7A..3C7F non-zero -> the chest flow 0x3740 (section 6.1, harness), else "nothing" and the key wait 0x4A19.
`runcomb` 0xA242 (the party ran) clears DS:3C78..3C7F, so a chest is lost by running. A door bash or pick-lock that springs a trap goes to 0x3749 (the
trap effect, section 5.3).

### 8.5 The main loop around a cell (code)

`draw` 0xF45 ends in `stclr` 0x11D3 (or the dark branch 0x11F8, which prints and then reaches `stclr`): DS:3C19 = 0; page-1 bit 7 -> `special`
(`call [DS:0x134]`); else the wandering-encounter flag DS:3C18 -> cleared, DS:3C19 incremented, `encountr`; else `wait1` (`chkall`, key wait, `inwait`).
A shop / temple / tavern / training / food / statue exit goes through `outbl2` (turn 180 degrees) -> `resgrph` -> `draw`, so the same cell's handler is
dispatched again with the turned facing and its mask normally refuses it.

## 9. The screen at run time (`mm1-runtime-puts`, `mm1-remake-view`, remake round 3, 2026-12-04)

Grades as in section 3. Round 3 gives the remake's interpreter the rest of what the game's own drawing code needs, so the engine draws the screen with
the game's code instead of stubbing it, and the shell shows that picture (`tools/mm-classic/mm1/`). Nothing drawn is committed: every pixel comes from the
user's `MM.EXE`, `WALLPIX.DTA` and `MONPIX.DTA` at run time.

### 9.1 The EGA path (code: census of every `out` and the adapter branches)

- **Adapter.** `scrnset_` CODE+0x451 reads the adapter byte (DS:0xB7: 0 CGA, 1 Hercules, 2 Tandy, 3 EGA), sets `adapter6` DS:0xB8 = 6 x adapter and jumps
  through DS:0xBA. The EGA branch CODE+0x4D0: `scr_width` DS:0xAA = 0x14 words, `egainit` (halves the byte table DS:0x3EB..0x412 and the word table
  0x413..0x42A), `scr_seg` DS:0x9A = A000, `setegabl` 0xDBBD (`baseline` DS:0x4F16 = 40 y, `bufbasel` DS:0x50A6 = 40 y, 200 lines), the movers
  DS:0xA4 / 0xA6, `int 10h` mode 0Dh. `getseg_` 0x5BA allocates three 0x578-paragraph shape buffers (DS:0x9E / 0xA0 / 0xA2) and a 0x7D0-paragraph back
  buffer (DS:0x9C).
- **Video memory.** Mode 0Dh, 40 bytes x 200 lines per plane. The EGA paths program only the sequencer map mask (port 0x3C4 index 2, data 0x3C5): in
  `to_ega` 0x98A / `to_ega_s` 0x9D9 and their neighbours up to 0xBC6. Text is written with whatever mask is current (0xF after `to_ega`): white.
  The other `out` sites are the Hercules CRTC (0x3B4 / 0x3B8 / 0x3BF) and the speaker (`Noteoff_` 0x197B, port 0x61); the `out dx, ax` bytes the
  listing shows at 0x15D8..0x1864 are data inside `uncomp`'s region disassembled as code.
- **The text cursor and `puts`.** `puts` CODE+0xBCC: column DS:0x10F, row DS:0x111 (words); a column past 39 is pulled back to 39 on the row above; the
  per-character routine comes from the table DS:0x118 + `adapter6` + `screenflag` DS:0x10E (EGA: 0 = the screen, 2 = the back buffer, 4 = both); the EGA
  routine 0xD00 writes one byte per glyph row from the narrow font DS:0x4D0C (8 bytes a glyph) at `baseline[8 row + r]` + column, inverted for a byte with
  bit 7, stepping 0x1F40 per plane (1 plane on the screen, 4 in the back buffer). Both fonts hold **65 glyphs** (codes 0x20..0x60: the CGA font
  DS:0x48FC 16 bytes a glyph ends where the narrow font begins, and the narrow font ends at DS:0x4F14): a code above 0x60 draws bytes of the tables that
  follow. `puts` also reads the CGA font word for every row before it dispatches (a read the footprint shows). The printers: `ptext` 0x4009 (cursor
  DS:0x3BDC / 0x3BDD, screen), `cout` 0x3FFF (one character through `ptext`), `ph1` 0x40CE (cursor DS:0x3BC4 / 0x3BC3, back buffer), `ph2` 0x40E1
  (same cursor, screen), 0x40F4 (both), `ph1one` / `ph2one` / 0x40E9 (one character).
- **Clears.** 0x42D7 clears text rows BX..AX of the buffer chosen by 0x4327 (the screen) or 0x4344 (the back buffer, 4 planes): `home` 0x43E6 = the whole
  screen + cursor 0, 0; `clrp2` 0x42CA the whole back buffer; `clrall7` / `clr1719b` / `clr40` / `clr13to19` / `clrbtm2` / `clrtext4` / `clr2024` the
  row bands their names say. `scrn` 0x120D clears the view, 30 bytes x 128 lines of the back buffer (240 x 128 pixels at (0, 0)).
- **The play screen.** `resfrinn` 0x45EB (the inn exit's tail): `clrp2`, `pcomand` 0x4200 (the 16 command strings of the table DS:0x1DD2 at column 30,
  rows 0-15 of the back buffer, each after a 0x60 rule glyph; a green line, plane 1, on lines 128-129), `pnames2` (party lines from row 17), then `draw`.
  `draw` 0xF45: `scrn`, the cell loader (section 3), the wall `plot`s 0xDA7 (EGA 0xE99: shape rows from the shape buffers into the back buffer), then
  `setgraph` 0x43FD -> `to_ega` 0x98A: lines 0-129 copied plane by plane (masks 1, 2, 4, 8), lines 130-199 of plane 0 into all four planes (the text area
  is monochrome), map mask left at 0xF.
- **Pictures.** `getshape` 0x128C loads a wall set: `readwall_` 0x213 -> `readpix_` 0x231 (WALLPIX.DTA; `readmon_` 0x222 for MONPIX.DTA): the u16 index size,
  the index, `lseek(index[pix_ DS:0x90B8], SEEK_CUR)` from the end of the index, the u16 entry length into DS:0xD06 and the entry into `compbuf_` DS:0x5238;
  `uncomp` 0x14FB decodes it into a shape buffer (code). `loadtype` 0x4639 runs `getshape` for the screen's three wall sets.
- **Start-up state.** `start_` 0x19C2..0x1A66 (after the title): zero page DS:0x3BB8..0x3BD8 and 0x3C0E..0x3CB7 cleared, the RNG state 0xAAAA.., DS:0x3BD2 =
  0xFF and the retry count **DS:0x3BD3 = 4**, facing masks for north, the start-up party table, DS:0x3C81 = 5. `random` re-runs its shift loop DS:0x3BD3
  times on a retry, so on the bare image (0) a retry shifts 65,536 times: the remake engine of rounds 1-2 ran on that image (slow, not wrong for the
  recorded vectors, which set the byte); round 3 runs this block at load.

### 9.2 Harness (`rtscreen`, units_screen.py; `__tests__/screen.test.ts`)

Each vector runs one routine from MM.EXE in Unicorn after the game's own EGA branch (`ega_setup`), with A000, the back buffer and the shape buffers mapped
and filled from a recorded seed: `puts` (random cursor, screen flag 0 / 2 / 4, synthetic strings with CRs and inverse bytes), the printers, every clear,
`outline`, `pnames` / `pnames2` / `namestxt`, `pcomand`, `escbtm`, `settext` / `colorset`, `setgraph`, the character sheet `notparty` 0x6A6C / `btmview`
0x6CFD, and `draw` 0xF45 up to `stclr` 0x11D3 / the dark branch 0x11F8 on a random overlay screen and square (synthetic shapes). Recorded: the DS
footprint, the call log, every `out` (port, byte) and `int`, and SHA-1 of the four planes and of the back buffer afterwards. Unicorn does not model the
EGA: the oracle stores each A000 write in the planes the current map mask enables (the documented hardware behaviour, the only grade-code part) and
returns plane 0 on a read (none happens). No retail text or art is in a vector: the fonts, the command strings, the fixed message strings and the party
and item names are synthetic, and a first pass finds any other text a routine reads (runs of three or more letters in its footprint) and the recorded
pass runs with it replaced. 800 vectors (100 committed, every routine at least twice, a dozen whole `draw`s) replay strictly through `x86.ts` with the
engine's own stub set; null controls: a model without the map mask; the adapter byte read as CGA.

### 9.3 What the engine runs (code: the composition; the routines are harness)

The interpreter gained segment registers (ES / DS loads, `push` / `pop` of real values, `les` / `lds`, overrides `es:` / `ds:` / `ss:`; bp-based operands
default to SS, which is DSEG), string ops (`movs` / `stos` / `lods`, `rep`), `out` / `int` hooks, `xchg`, `cbw` / `cwd`, `pushf` / `popf`, `sar`,
`ret n`; every earlier vector still replays. With video the engine's stub set runs `puts`, `home`, `outline` and the screen routines above for real; with
WALLPIX / MONPIX present `getshape`, `monstpix`, `treaspix`, `loadcas` too (`readpix_` is the engine's file layer). The engine's arrival is the game's
`draw` from the image (the verified cell loader still names the square for the event log), a screen change runs `loadtype`, the inn exit runs
`loadtype` + `resfrinn`, a new game runs `resfrinn`. Every explore key other than the arrows and R / S / B enters `inwait` 0x4CDC with AL = the key
(Q quick reference, O order, P protect, V volume, U unlock, C cast, digits the character sheet and its equip / remove / trade / discard / cast / use
commands); the main menu's create 0x530C and view-all 0x5CC6 run from the image (no longer engine terminals). Census (all 3089 special cells of the 54
table overlays through the engine with video, one facing each, Y then Esc): 0 unmodelled opcodes; CAVE2's slide chains 25 arrivals in one command, so
the arrival bound is 128 (was 24). The greeting and the battle are still the verified ports, which draw nothing: the shell shows a remake panel there
(**hyp**, `mm1-remake-battle-screen`).

## 10. The encounter and the battle drawn by the game; the composition as harness (`mm1-remake-battle-screen`, `mm1-remake-rtview`, remake round 4, 2026-12-04)

Grades as in section 3. Round 3 drew the explore screen with the game's code, but the greeting and the battle still ran the verified ports (`world.ts`
`Surprise`, `round.ts` `CombatLoop`), which draw nothing. Round 4 runs them **from the image** like every other screen, so the game's own display routines
draw the encounter (the monster picture from MONPIX.DTA through `readpix_` -> `uncomp` -> `monstpix`, the monster list in the right-hand column, the
greeting options) and the battle (combat and round headers, rank marks, monster list with conditions, the member's option line, every attack / damage /
spell text). Nothing drawn is committed. Choice by evidence: the interpreter executes the battle code exactly as the game (10.1) and the display routines
do not change the battle (10.2), so running the round driver from the image loses nothing the ports verified and gains the game's screen.

### 10.1 The image run equals the verified units (harness; `__tests__/battle-image.test.ts`)

Every vector of the five units the encounter and battle are made of replays strictly (DS reads, writes, write set, registers, stop, call log) with the
instructions fetched from the user's MM.EXE and the **same stub set the oracle used** (screen leaves logged; `clropt` / `clragone` with their writes;
`wait_` from the key script, stop 0x4582 when it runs out; `ph2` with the cursor model for the greeting): `combatloop` (1000 whole battles), `combatinit`
(400), `encgen` (1200), `victory` (600), `surprise` (2500). The ports are verified on the same vectors, so on everything the vectors reach the image run
and the ports agree. Null controls: ADC / SBB without carry-in fails `victory` (the loop's own ADCs all follow CLC, so the loop vectors cannot see that
variant); the loop's key script shifted by one fails 773 of 1000.

### 10.2 The display routines' scratch (`mm1-loop-display-scratch`, closed; harness census)

The combat units stub the display routines; their own writes were never modelled. Census: 250 `combatloop` vectors, each run twice from the same memory
(the engine image + the vector's footprint): the verified `CombatLoop`, and the round driver from the image with the display routines running for real on
video memory (`puts`, `ptext`, `pmonst`, `pmonname`, `pcharn`, `pcharco`, `pnums`, `pround`, `pinit`, `pdatal`, `puttoscr`, `clropt`, `clragone`, the
option lines; only sound / timing / keyboard leaves stubbed). Result: the same stop on every vector, and the memory below DS:0xF000 equal **except** on
the display routines' own scratch: `xoffset` DS:0xE0; the `puts` cursor and work words DS:0x10F..0x114, 0x130 / 0x131; the number printer's digit buffer
`savedigit` DS:0x1EB8..0x1EDC and `pround`'s copy DS:0x33BA / 0x33BB; DS:0x38B2 and `setmony2`'s monster pointer DS:0x3CB4 / 0x3CB5 (`pmonst`);
`pmonname`'s pointer DS:0x38BA and name buffer DS:0x38C9..0x38D8; `pcharco`'s DS:0x38BC; `puttoscr`'s character DS:0x38D9; the zero page
DS:0x3BB8..0x3BBA; the text pointer DS:0x3BD4 and cursor DS:0x3BDC / 0x3BDD; `pdec`'s number DS:0x3C12..0x3C14. No game state reads them before
writing them on any of those runs, so stubbing the display in the round-1 units was exact. (`clearkey`'s DS:0x61 stays a keyboard leaf.)

### 10.3 Whole runs with video and the engine's stub set (harness: `rtbattle` 160 + `rtview` 200 vectors, 16 + 40 committed)

`units_battle.py` records under Unicorn, with A000, the back buffer and the shape segments mapped (the `rtscreen` video model) and **the remake's own
video stub set** (runtime.ts `rtStubs` with video and the picture files: every screen and battle display routine for real; sound, timing, keyboard and the
file layer stubbed; `wait_` from a key script, stop 0x4582 when it runs out, that call not logged; `mykbhit` "no key" once, then "key"; stops = the
engine's video terminals except the victory pause 0xA1D5, which the recorded runs pass through: the engine continues there with the same CPU state):
- `rtbattle`: `encounter` 0x2F87 from a field state on a real overlay (greeting answers, then battle commands: A F S B R D E C, targets, digits, ESC,
  junk keys), or `topround` 0x9799 from a mid-battle state; the runs end waiting for a key in the greeting / battle, or at `draw` after the battle, or
  at `alldead`.
- `rtview`: what the engine composes after a command: `draw` 0xF45 on a random square of a random overlay (special cells forced on half of them, the
  wandering-encounter flag on a third: the view, `stclr`, the handler or `encountr` and the whole battle, else the main loop's key wait), or `inwait`
  0x4CDC with an explore key (quick reference, order, protect, volume, unlock, cast, a character sheet), each with a key script.

`readpix_` (the WALLPIX / MONPIX file layer) is replaced by synthetic picture bytes in `uncomp`'s own run form (escape byte, count, value) from the recorded
seed, so `uncomp`, `monstpix` and `to_ega_s` run for real on them. No retail text or art: fonts, party and item names, the command table and pictures are
synthetic, and a run that reads a run of three or more letters (monster names, messages) is repeated with those bytes replaced until it reads none.
Recorded: the DS footprint (packed as byte runs), the call log, `int`s, the port writes (SHA-1 and count: a battle makes thousands of map-mask writes),
SHA-1 of the four planes and the back buffer. `__tests__/rtbattle.test.ts` replays every vector strictly through `x86.ts` + the EGA model. Null controls:
an EGA model without the map mask; the key script shifted by one; other picture bytes from `readpix_`.

### 10.4 What the engine runs (code: the composition; the pieces are harness)

- **Phases.** With video, `encounter` 0x2F87 is no longer an engine terminal: an arrival that reaches it (a wandering encounter, a handler's
  `encountr`), the rest ambush (0x45FD) and the debug encounter run on in the same event run through the greeting, `loadcom` 0x4FEF, `combat`, the round
  driver, `victory` / `runcomb`, `resorlp2` and `draw`. The engine's mode follows the last of `encounter` (greeting), `combat` 0x9736 (battle) and
  `resorlp2` 0xA255 the run executed; the battle reports `won` / `ran` when it passes `victory` 0x9FC1 / `runcomb` 0xA242 and `dead` at `alldead`.
- **Where the battle waits** (`remake/battle.ts`, from the return address of the `wait_` call): 0x980C command (`getcharg`), 0x9974 exchange, 0xA2E2 fight
  target, 0xA35A shoot target, 0xB6B7 delay digit, 0xC19E / 0xC1F1 quick reference / view, 0xC651 use; the spell code (`comcast` 0xC7C7.., handlers
  0x8794..0x9736) cast. In-battle view, protect and quick-reference screens (which the port refused as unmodelled) run too.
- **Continuing at a key wait.** An event run now stops at a key wait with its CPU state (registers, flags, segment registers, ip and the live stack:
  `x86.ts` `cpuSave` / `resume`), and the next key continues it there instead of replaying the run from its start with the longer script (rounds 1-3).
  All other state is in the memory and the video, so the two are the same run (tested: key by key equals one run with the whole script, for an event and
  for a battle, picture included); a battle no longer costs more per key as it goes on (census: 24 battles, 4784 random keys, about 25 ms a key).
- **The battle won's timed pause** 0xA1D5 (after the experience message: up to 0x700 `machdelay`s, then `resorlp2`): the engine stops there and continues
  on any key, which the game does not see (**hyp**: a turn-based remake has no clock; without it `draw` would replace the message at once). The game's
  other timed delays (`delay` 0xC219 between battle messages, `machdelay` leaves) still pass at once (`mm1-remake-delays`).
- **DEMON's table-less handler** runs from the image like every other handler (no longer refused). It is deliberately not recorded in any vector and its
  tests type no word.
- The ports (`Surprise`, `combatInit`, `CombatLoop`) stay the verified reference and restore saves made inside a ported greeting / battle (save version 3).


## 11. The party's death, the timed delays, the start squares; play-audit corrections (`mm1-remake-alldead`, `mm1-remake-delays`, `mm1-start-nontown`, remake round 5, 2026-12-04)

Grades as in section 3. Play audit: `docs/mm1/remake-audit-2026-12.md`.

### 11.1 The death screen and the way back (harness: `rtdead` 60 vectors, 20 committed)

`alldead` CODE+0x6555 is reached from the round driver when no member can act (`doneatm`) and from field handlers that wipe the party. It prints the death
screen (`ptext` lines inside a frame), reloads the roster (`loadgo`) and waits for Enter at 0x6619..0x6627: it calls `mykbhit` CODE+0x306 and then
`mygetch` CODE+0x349 **directly** (the only direct caller of `mygetch` among the routines the engine runs; every other key read goes through `wait_` 0x4582),
loops on any key other than 0x0D, and then jumps to `gostart`'s body 0x5202: the main menu, whose `#` / digit keys lead to a town's inn (`town` 0x6036).

- `units_battle.py` `rtdead`: `alldead` entered from a field state on a random overlay, or `topround` 0x9799 from a mid-battle state with every member at 1 HP
  and only Block / Run keys (the monsters finish the party), with the round-5 stub set (11.3) and a key script: junk keys, Enter (85 % of runs), menu keys.
  `mygetch` is a stub reading the same key script as `wait_`; out of keys, the run stops at the `wait_` sentinel. Recorded and replayed strictly as `rtbattle`
  (section 10.3): DS footprint, call log, ports, plane and back-buffer hashes. Null control: the same scripts without their Enter keys must change the result
  (stop, call log or picture) of the runs that passed the Enter wait.
- The engine: 0x6555 is no longer a terminal. Phase watches 0x6555 `dead` and 0x5202 `menu` set the event kind (the battle mark `dead` is still reported,
  then an `alldead` event); `menu` after the inn's Esc as well. A new game now starts there too: `newGame({ menu: true })` runs `gostart` from the image.

### 11.2 Timed delays as frames (code; the clock hyp)

The game's waits are busy loops counted in units that `mach_set_` calibrates at start-up: `machdelay` CODE+0x661 (AX units), `delay` 0x2461
(BX x the word at DS:0xDA4), `dl1` 0x837A (BL x DS:0x2A8A) and `delayt` 0x8377 (3 x DS:0x2A8A). They stay
logged leaves (the recorded call logs are unchanged); with video, each one now also records a frame: the four planes and its unit count, merged with the
previous frame when nothing was drawn in between (the battle won's pause 0xA1D5 draws nothing between its `machdelay` calls: one frame of 0x700 units). The shell's presenter plays the frames of a command on real time before the final picture. What is shown and how many units each frame
holds are the run's own (**code**); the length of a unit (2 ms) and the 60-unit hold given to each square of a chained arrival are a choice (**hyp**,
`mm1-remake-delay-clock`). **Update (12.1):** the unit is now the reference PC/XT's, about 1.8 ms (hyp, bounded); a key ends only the delay it falls in (12.2).

**Correction to 10.4:** the victory pause is no longer held until a key; it is a timed frame like every other delay, and the run passes through 0xA1D5.

### 11.3 Stub set 5: `clear7` and `backview` (harness: `rtview5` 80 vectors, 24 committed)

Found by the play audit: `clear7` CODE+0x246B (clears the bottom text rows; called from the tavern 0x2560, a statue 0x27AA and 0x29F4) and `backview`
0x74B6 (the character sheet's way back after a command) were logged no-op leaves in the engine's stub set, so the tavern's menu was printed over the party
lines. They run for real in set 5 (`runtime.ts` `DRAWN5`, `units_battle.py` `DRAWN_V5`). `rtview5` is `rtview` (10.3) with set 5, town overlays, the tavern
0x2544 and the character sheet's commands favoured; a coverage test checks that both routines execute in the committed vectors. The round 3-4 vectors
(`rtscreen`, `rtbattle`, `rtview`) carry no set and replay with set 4, the set they were recorded with.

### 11.4 `loadnext` ends in `resfrinn` (code; correction to section 8)

The exit / edge loader `loadnext` 0x509D prints the loading message (0x50AF), loads the next screen and **jumps to `resfrinn`**, which redraws the frame,
the command list and the party lines before `draw`. The engine took over at 0x509D and called only `draw`, so leaving a town left old bytes in rows
130-199 and the command column. It now runs 0x50AF from the image, loads the screen itself, then runs `resfrinn` from the image (`Mm1Engine` `loadNext`).

### 11.5 Start squares on non-town screens (code)

See data-structure.md "Start positions": one square per screen from the harness event table's arrivals (`tools/mm1/starts.ts`, 46 screens).

## 12. The delay clock and keys typed during a delay (`mm1-remake-delay-clock`, `mm1-remake-typeahead`, polish round 2026-12-05)

Tests: `tools/mm1/remake/delay-clock.test.ts` (the routines on the interpreter from the user's MM.EXE; skips without it), `tools/mm-classic/mm1/typeahead.test.ts`
(synthetic frames). The interpreter gained `in al, dx` (an optional `portIn` hook) and `loopne` / `loope` for `mach_set_`.

### 12.1 The unit (code for the arithmetic; hyp for the length)

- `mach_set_` CODE+0x61A waits for the BIOS tick word 0:046C to change, then counts the iterations `di` of a ten-instruction loop (CODE+0x634..0x641: two
  `in al, dx`, two `inc cx` / `loopne`, a read of the tick word, `inc di`) until three more ticks have passed (3 x 54.925 ms). `di` goes to DS:0xDC. A `di`
  not greater than 0xCBC (a **signed** compare: 0x8000 and above count as small) is raised to 0xCBC; `machine` (byte DS:0xDA) = (di + 0xA3) / 0x146
  (`cwd` / `div`: an `ax` of 0x8000 or more would overflow the division). So `machine` >= 10.
- `machdelay` CODE+0x661 (AX units): t = low word of (AX x word DS:0xDA) >> 3, then t + t/2 + 1 polls of `mykbhit` (int 21h function 6). Without a key it
  returns AX = 0.
- Run on the interpreter with a model BIOS clock (a tick every N instructions) over counts below the clamp, in range and above 0x7FFF: the stored `di` is
  3N/10 iterations and `machine` equals the port's function of it; `machdelay` makes exactly the port's number of polls (`tools/mm1/remake/delay-clock.ts`
  `machineByte`, `pollsFor`). Null controls: no clamp, no rounding, one eighth instead of three sixteenths all disagree.
- One unit is therefore (3/16) x machine polls, and machine ~ (3 ticks / one calibration iteration) / 326, so a unit lasts about 0.0948 ms x
  T_poll / T_cal. The CPU's speed cancels (the routine's purpose); the ratio of one keyboard poll to one calibration iteration does not, and the poll is
  mostly DOS. The length of a unit is not in the game.
- Reference machine (`PC_XT`): a 4.77 MHz 8088. The calibration iteration is 96 clocks from the 8088's book timings (prefetch and refresh not modelled),
  giving di ~ 8187 and machine 25 (4.69 polls a unit). The poll's own instructions are about 195 clocks; DOS function 6 itself (dispatcher, CON status,
  int 16h) is taken as 1,600 clocks (**hyp**). That gives **about 1.8 ms a unit** (1.0 to 2.6 ms for DOS costs of 800 to 2,500 clocks). The battle's
  message delay at the default setting (320 units) is then about 0.56 s, the victory pause (0x700 units) about 3.2 s. On a fast machine the unit shrinks
  (a poll's DOS cost falls faster than the I/O-bound calibration loop): the game was tuned on slow machines.
- The playback now uses that unit (`MS_PER_UNIT = calibrate(PC_XT).unitMs`, replacing the 2 ms picked by eye; `?delays=` still overrides). Grade: **hyp**,
  bounded as above. The 60-unit hold of a chained arrival (`SLIDE_UNITS`) is the engine's own and stays **hyp** (the game draws on without waiting there). *Superseded by 13.6: 123 units from the draw's bus cost.*

### 12.2 A key during a delay (code)

- `mykbhit` CODE+0x306 calls int 21h function 6 (DL = 0xFF), which **takes** the character out of DOS's buffer; the game keeps it in its own one-key
  buffer DS:0x60 with the flag DS:0x61 (arrows as key + 0x80, other extended keys dropped). `machdelay` ends at the first poll that finds a key: it calls
  `mygetch` CODE+0x349 (returns the buffered key, then `clearkey` CODE+0x380, int 21h function 0Ch, **flushes** the rest of the type-ahead and clears
  DS:0x61) and returns the key in AX.
- Of the seven `machdelay` sites, five ignore AX (`delay` 0x2467, 0x3FF0, `loadcom` 0x4FF2, `dl1` / `delayt` 0x8382, the battle message delay 0xC233 which
  also calls `clearkey` after it); the victory pause 0xA1DD ends on a key; 0xDEBB tests for Esc. So a key typed during a game delay **ends that delay and is
  dropped**; it never reaches the next key wait, and a second key typed in the same delay is flushed.
- The game's key wait `wait_` CODE+0x4582 polls `mykbhit` before it reads, so a key waiting in DOS's buffer when no delay polls does reach it.
- Remake (`Mm1Presenter.keyDuring`): a key in a frame of a game delay ends that frame only (the next delay plays whole; the old behaviour ended the whole
  playback) and is dropped. A key in a frame the engine holds itself (`slide`, `load`: no poll in the game there) is kept, first key only; the next delay
  frame ends at once and takes it, or, with none left, the key goes to the game's next key wait (`takePending`). A click ends the current frame.
  `mm1-remake-typeahead` closes as "the game drops it", with that one exception.

## 13. Explore commands, screen loads, the key reader and creation's name from the image (`mm1-remake-image-explore`, `mm1-remake-slide-hold`, remake pass 6, 2026-12-05)

Tests: `tools/mm1/__tests__/world-image.test.ts`, `__tests__/rtexplore.test.ts` (units `rtexplore`, `rtname` in `rules_oracle/units_explore.py`),
`tools/mm1/remake/explore.test.ts`, `screen.test.ts` (the name line), `delay-clock.test.ts` (victory pause, arrival cost). All skip without the user's files.

### 13.1 Explore commands go through the game's own dispatch (harness)

- Rounds 1-5 ran movement, turns, rest, search and bash through the verified ports (`Step`, `Rest`, `Door`), which print nothing. The engine now starts
  every explore key at the main loop's key wait `wait1` 0x4CD9 (`call wait_`), so `wait_` reads the key and `inwait` 0x4CDC dispatches it, all from the
  image (0x0D / 0xC8 forward `mforward` 0x4D7E, 0xD0 back 0x4E81, 0xCB / 0xCD the turns, R `rest` 0x6EE5, S / 0xD3 `searchit` 0x4A28, B `bash` 0x4BE4,
  U `unlock` 0x4A6C, the rest as in section 9.3). The ports stay in the code (`stepPort`, `doorCmd`, `restCmd`) and as the harness reference.
- The image run equals the verified units: every `step`, `rest`, `okrest`, `door` and `pool` vector replays strictly from MM.EXE with the oracle's own stub
  set (`world-image.test.ts`; null controls: ADC / SBB without carry-in, a shifted door key script).
- Differences found against rounds 1-5 (all now the game's): a refused step prints its lines (`stopf1` 0x4734 / 0x4FB1 / 0x4DE0 -> `pblanks` 0x4FBF) and
  then jumps to `stclr` 0x11D3, so a special cell's handler runs **again** (the port did neither); rest's Y / N question is the player's (the engine
  answered Y); keys a handler passes on into `inwait` reach the game's dispatch (the engine dropped those other than movement); an aged stat at 0 ends in
  the game's own hang `jmp $` at 0x7100, which the engine now reports as game over (`RT.HANG`, terminal set `TERMINALS_V6`).

### 13.2 The key reader `wait_` CODE+0x4582 (code-read; harness with the vectors of 13.4-13.5)

- `wait_` increments DS:0x3C06 and calls `mykbhit`; without a key it adds 3 (with the carry of the previous add) to DS:0x3C07 and polls again; with a key
  it increments DS:0x3C07 and calls 0x45B9, which reseeds the RNG state: DS:0x3BD1 = DS:0x3C07, DS:0x3BCF and DS:0x3BD0 swap, DS:0x3BCF raised to 1 if 0.
  (0x45B9 copies DS:0x3C06 to DS:0x3BCA too, but its copy loop runs bp = 4..1 and never moves index 0: DS:0x3BCE, the RNG's low byte, is not reseeded.)
  Then `mygetch`, a..z upper-cased (`sub al, 0x20`), `Noteoff_` 0x197B and the sound flag CS:0x1878 cleared.
- Every harness unit and rounds 1-5 stubbed `wait_` whole (the key into AL): no poll counting, **no reseed**, no upper-casing. Stub set 6 (runtime.ts)
  runs `wait_` from the image and stubs only the keyboard: `mykbhit` called from `wait_` answers "no key" `polls[i]` times, then "key"; `mygetch` gives
  the key. Runs of older saves (no `set` mark on the event) keep set 5.
- The poll count of a key is the player's wait: the shell passes the time since the last key times the reference machine's poll rate (`pollsForWait`,
  **hyp**: `wait_`'s loop taken to poll as fast as `machdelay`'s; folded above 4095); without one (tests, the fuzz) the engine draws a seeded stand-in of
  0..1023 polls (`standInPolls`, saved). With a constant count the reseed makes the stream poorer than the game's; with the game's reseed a battle under
  random keys can take a few hundred keys (the battle census limit is now 1,200 keys).

### 13.3 `loadmaze` from the image, the file layer as the engine's (code-read; harness for the rest)

- `loadnext` 0x509D (message, `loadmaze` 0xD35, `loadtype`, `resfrinn`), the edge loaders and the inn exit 0x64A0 now run whole from the image.
  `loadmaze` after its key search: the name pointer DS:[0x1E9 + 2 screen] pushed, DS:0x138 = screen << 9, `readmaze_` CODE+0x142 (open MAZEDATA.DTA,
  `lseek` to the long at DS:0x138, read 0x200 bytes to DS:0x3CFA), `ovloader_` CODE+0x1C (load `<name>.OVR`: code to CS:0xF48F, data and bss to
  DS:0xC940, jump to the header's entry with the return address on the stack; the overlay's own start-up code runs from the image), then 0x20 words
  cleared from DS:0x3CB8. Only `readmaze_` and `ovloader_` are the engine's (`runtime.ts` `readMaze`, `ovLoad`); any other open of the C file layer
  (`chkopen_` 0x1ED, whose failure is `dskerror_` 0x46A6's insert-disk wait) is refused as unmodelled.
- On all 55 screens the image's `loadmaze` leaves the same code segment as rounds 1-5's `loadScreen` and the same data segment except at most 10 bytes of
  the overlay entry's own register saves above DS:0xC940 (`explore.test.ts`).

### 13.4 Whole runs (harness: `rtexplore` 60 vectors, 24 committed, 48 KB)

Recorded under Unicorn with video and stub set 6 (`wait_` from the image with scripted poll counts, `readmaze_` / `ovloader_` as above): the main loop's
key wait with an explore key (edge squares placed so that 70 % of steps leave the screen; chests for S), `draw` on a special cell, and the inn exit, each
with a key script. Replayed strictly by `x86.ts` + the EGA model (DS reads, writes, write set, registers, stop, call log, ports, ints, plane and
back-buffer hashes). The bytes the file layer writes are taken out of the footprint and compared as one SHA-1 (no retail byte in a vector). In the full
set: 21 runs loaded a screen (14 steps off an edge, 7 inn exits), 7 ended at the next key wait 0x4CD9, 11 at a key wait inside a screen, the rest at
`draw`. Null controls: the key script shifted by one, the poll counts off by 7 (the reseed), the maze record of the next screen.

### 13.5 Creation's name line 0x5717..0x576E (harness: `rtname` 60 vectors, 20 committed, 45 KB)

- The line prints `_`, waits (`wait_`), and: Backspace (8) clears the **whole** 15-byte name buffer DS:0x23AD and asks again (0x56D9); Esc restarts
  creation (0x52F4); Enter ends the name only if at least one character was typed (index DS:0x3BBB); keys below 0x20 or above 0x7A are ignored; anything
  else is stored and echoed, and the 15th character ends the line. Then Y / N (0x57A9): Y commits (section 1; `writrost_` with the engine's file
  layer), N starts again. Since `wait_` upper-cases, a typed lower-case letter is stored upper case; punctuation 0x20..0x40 and 0x5B..0x60 is stored.
- `rtname` records `create` 0x530C whole with stub set 6 and video: digit keys through the choices, then random name scripts (upper and lower case,
  punctuation, ignored keys, Backspace, empty Enter, over-long runs), the Y / N answer and what follows (random letters only). Replayed strictly as 13.4.
  Null control: rounds 1-5's `wait_` stub (no upper-casing) gives other name bytes or another run.
- The remake: the engine's creation runs this code (stub set 6); `screen.test.ts` types a name with lower case, punctuation, Backspace, an empty Enter,
  ignored keys and an over-long run. The shell adapter offered only letters, digits, Esc, Enter, Space and Backspace, so punctuation could not be typed:
  it now offers the stored punctuation by DOM code on a US layout, shifted keys as `Shift+<code>` (`tools/mm-classic/mm1/adapter.ts` `PUNCT`).

### 13.6 The slide hold and the victory pause (code; hyp for the times)

- **Victory pause** 0xA1C1..0xA1D5: the game first waits until the sound-playing flag CS:0x1878 clears (whatever was playing, e.g. a monster's death;
  *correction, section 14.3: the wait comes before `dosound(3)`, not after the victory tune*), then plays the victory tune (`dosound(3)`, 0xA1CC) and
  flushes the keyboard, then 0xA1D5 calls `machdelay(1)` 0x700 times with CX as the counter; a returned key above 1
  ends it (`cmp ax, 1; ja`) and the key is dropped; then `resorlp2` 0xA255. Each call rounds on its own: 0x700 x (t + t/2 + 1) with t = machine / 8, i.e.
  8,960 polls on the reference machine, not the 8,401 of one 0x700-unit call. Frames now carry the run's poll count (`RtFrame.polls`), and the playback
  turns polls into time (`frameUnits`); checked on the interpreter (`delay-clock.test.ts`: key 0x20 at call 37 ends it, key 1 does not).
- **Slide hold**: the game does not wait between the squares of a chained arrival; the time a square stays up is the time `draw` takes. Measured on the
  interpreter over the user's screens: an ordinary arrival is about 42,000 instructions, 128,000 instruction bytes and 88,000 memory bytes. On a 4.77 MHz
  8088 with 4 bus clocks a byte (prefetch and EU overlap not modelled) that is 181 ms, 252 ms with 8 execution clocks an instruction added: `SLIDE_UNITS`
  = 123 units (216 ms, was 60 picked by eye). The re-measurement is a test (12 or more arrivals; means within 25 %). Grade **hyp**, bounded;
  `mm1-remake-slide-hold` closes as such. A disk load stays a 60-unit held frame (hyp).

### 13.7 Food outside rest (code: census)

Every write to a member's food byte (+0x3E, written through the 6502-style `mov bp, 0x3e` / `[bp + di]` idiom) in MM.EXE: food shop 0x1F2A (= 40),
creation's commit 0x595F, `okrest` 0x715F (-1 a rest; no recovery at 0), the create-food spell 0x8BF2 (+6 below 40), a monster touch 0xA837 (= 0), plus the
surrender / bribe wipe in `Surprise` and the gather / share loops; in the overlays, five handlers in AREAD1-3 and AREAE1-2 (four -1, one +5 capped at 40).
**No step or time eats food.** All of these are harness units or run from the image in the remake. `mm1-rules-world`'s food item closes.

### 13.8 What the engine still does itself

The C file layer (`readmaze_`, `ovloader_`, `readpix_`, `readrost_`, `writrost_`: code-read); the keyboard (`mykbhit` policy for callers other than
`wait_`, and the poll count of a key: hyp); the time of a delay unit, the slide hold and the disk hold (hyp); *(sound: no longer a leaf since section 14)*; the title and start-up screens before the main menu; the debug commands (inn, goto,
encounter). Everything else the engine shows runs from MM.EXE / the `.OVR` files.

## 14. Sound: the PC-speaker player from the image (`mm1-remake-sound`, 2026-12-05)

Tests: `tools/mm1/__tests__/sound.test.ts` (units `sound`, `sndretail` in `rules_oracle/units_sound.py`), `tools/mm1/remake/sound.test.ts` (the engine and
the speaker model), `tools/mm-classic/mm1/typeahead.test.ts` (keys during the sound-flag waits). The interpreter gained a timer interrupt (`x86.ts`
`X86Timer`), `cli` / `sti`, `in al, imm8`, `retf`, `iret`.

### 14.1 The player (code; harness 14.4)

- **`Sound_` 0x187A** (argument on the stack): `cli`; a sound number above 9 (signed compare) does nothing; else the word pointer CS:0x1876 = table[n]
  (ten words at CS:0x154E), the playing flag CS:0x1878 = 1, the counter CS:0x1874 = 1; `sti`.
- **`dosound` 0x1AD6** (AX = n): nothing while the mute byte CS:0x1879 is set (V, `volume` 0x49F2, toggles it and calls `Noteoff_`). With a sound playing
  (flag set): sound 9 is dropped; any other waits, polling `mykbhit` 0x306, until the flag clears (then `int 1Ch` with AX = 0, then `Sound_`) or a key comes
  (the new sound is dropped; `mykbhit` keeps the key in the game's one-key buffer). Otherwise `Sound_` at once. So sounds never cut each other: a new one
  waits for the old one to end, and the code waits with it.
- **`noises` 0x1AB3** (AL): mute -> nothing; AL = 3 -> sound 6 three times (each waits for the one before); else sound (AL xor 3) + 5 (AH cleared): AL 0 -> 8,
  1 -> 7, 2 -> 6, 7 -> 9, anything else above 9 -> nothing.
- **The timer interrupt 0x18ED**, installed on INT 8 by `setint_` 0x18A0 (int 21h 35h / 25h; the old vector kept at CS:0x154A / 0x154C, put back by
  `Restoreinterrupt_` 0x18C6, which also writes 0x36, 0, 0 to ports 0x43 / 0x40: channel 0 at the BIOS divisor 65,536; the game never changes the tick
  rate, so a tick is 54.925 ms). Each tick: `sti`; if the **word** at CS:0x1878 is 1 (flag set *and* mute clear: a sound started before V was pressed
  stops advancing, and its flag stays set) the counter is decremented; at 0 the pair at the pointer is read: duration 0 ends the sound (port 0x61 &= 0xFC,
  flag 0) except at CS:0x16AE, the end of table 0, where it restarts at CS:0x1572 (the title tune loops, its first four pairs played once); else the
  counter = duration, port 0x43 <- 0xB6 (channel 2, lo/hi, mode 3), and divisor 0 = a rest (0x61 &= 0xFC), any other divisor -> port 0x42 lo, hi and
  0x61 |= 3. It always ends by jumping (`retf`) to the old INT 8 vector (the BIOS handler: tick count, EOI).
- A sound's first pair is read at the first tick after `Sound_` (0 to 55 ms later); a pair of duration d holds for d ticks; the sound ends at the tick after
  its last pair's time. **`Noteoff_` 0x197B**: 0x61 &= 0xFC. **`wait_` 0x4582** calls `Noteoff_` and clears the flag at every key (13.2): a key silences
  whatever is playing; so do the title loop's exit (0x19BF) and the death screen's Enter (0x6629). The battle's Ctrl+A at the command prompt (0x988B, key 1)
  silences the speaker, clears the flag, saves the flag word to DS:0x2E7C and sets the mute byte, and 0xA22C restores the word at the next other key or the battle's end.

### 14.2 What each sound is (code: every caller in MM.EXE and the 55 overlays)

| n | Caller | Length (ticks / s) | Notes |
|---|--------|--------------------|-------|
| 0 | `start_` 0x1994: the title, until Esc | 292 / 16.0, loops | the remake's title (section 16): clip 0, looped from `loopFromTick`, cut at the exit |
| 1 | `encountr` 0x45FD: monsters appear | 16 / 0.9 | |
| 2 | overlays (`dosound(2)` in ALAMAR, BLACKRN/S, DEMON, DOOM, DRAGAD, WHITEW) | 24 / 1.3 | special places |
| 3 | 0xA1CC: the battle won | 134 / 7.4 | the victory tune, longer than the pause after it |
| 4 | `alldead` 0x6566: the party is dead | 86 / 4.7 | |
| 5 | `trap` 0x3A2D, 0x3B3A: the chest's payout (gems found / an item found), inside the `trap` symbol's span (correction 15.4: not a trap going off; the trap effect 0x3D65 plays no sound) | 24 / 1.3 | |
| 6 | `noises(2)` (most refusals: no gold, can't, a handler's `stanp`), `noises(3)` = three of them | 6 / 0.3 | one tone |
| 7 | `noises(1)`: a wall, a closed door, the map edge (`stopf1` 0x4734, 0x4C2E, 0x4DDD, 0x4E8C, 0x4E9F, 0x4FB9) | 8 / 0.4 | one low tone |
| 8 | `apdmch` 0x9E52 / 0x9E8D: a member goes down or dies | 50 / 2.7 | |
| 9 | 0xC27F, `zerospls` 0xCFAB: a monster dies | 24 / 1.3 | dropped when a sound plays |

(Lengths from the user's tables at run time; the tables themselves are retail data and are not reproduced. Frequencies span about 33 Hz to 1.3 kHz.)

### 14.3 The waits on the flag (code)

- `dosound`'s own wait (above): every sound but 9 waits for the one playing. In a battle round a hit's sound, a member's fall (8, 2.7 s) and the next
  messages follow one another at the speed of the sounds.
- **The battle won** 0xA1C1: `cmp byte cs:[1878], 0 / jne $` - the game waits for the sound still playing (no poll: a key typed then is flushed by
  `clearkey` 0xA1D2), then `a22c` (Ctrl+A's mute restored), `dosound(3)`, `clearkey`, and the pause 0xA1D5 (0x700 x `machdelay(1)`, ~3.4 s on the
  reference machine) runs **while the victory tune plays**; the tune (7.4 s) outlasts the pause and plays on into `draw` and the main loop's key wait, where
  the next key silences it. (13.6 had the order backwards.)

### 14.4 Harness (`sound` 400 vectors, 90 committed whole; `sndretail` 80, committed as hashes)

- The interpreter's timer (x86.ts `X86Timer`): a clock advancing a cost per instruction executed and whatever the stubs add (a keyboard poll); tick k is
  due at phase + k x period; it is delivered at the first instruction boundary where it is due, IF is set and no tick is in service (the 8259 holds IRQ 0
  until the BIOS handler's EOI): push flags, CS, IP, IF cleared, IP = 0x18ED. The handler's far return to the old vector stands for the BIOS handler
  (EOI + `iret`). Port 0x61 reads return a latch of the last write.
- Unicorn runs the same model (units_sound.py: delivery from the code hook; the handler's `retf` done in the hook, because Unicorn 2.1 mis-executes a far
  return that changes CS while a memory hook is installed). A vector: `dosound` or `noises` with AX, then the wait loop 0xA1C1 until the flag clears or a
  tick limit; recorded: the strict footprint over both phases, registers, stops, stub calls, every port write (port, value, tick or -1, instructions so far),
  port reads, `int`s, ticks.
- `sound`: synthetic tables written over CS:0x154E..0x1873 (some ending at the loop point CS:0x16AE), random idle / playing / muted states, keys during
  `dosound`'s wait, random periods, phases and costs. `sndretail`: the game's own tables, each sound 0-11 and noise 0-9 from idle, then random states; the
  committed subset holds only the arguments and a SHA-1 of the run (no retail byte), replayed on the user's MM.EXE. All replay exactly. Null controls: no
  in-service hold, a period one longer, port 0x61 reading 0 (all differ).

### 14.5 At run time (harness for the player; hyp for where ticks fall)

- Event runs of stub set 6 now run `noises`, `dosound`, `Sound_`, `Noteoff_` and the handler from the image (`RtOpts.sound`, `tools/mm1/remake/sound.ts`).
  The clock is in CPU clocks of the reference PC/XT, where a tick is exactly 4 x 65,536 = 262,144 clocks (the 8088 runs at four PIT clocks: **code +
  hardware**). It advances 25 clocks an instruction (**hyp**: the pass-6 arrival estimate, 216 ms for 42,000 instructions), 1,795 a keyboard poll (12.1,
  **hyp**), a delay's polls, a disk load's hold. `mykbhit` from `dosound`'s wait answers "no key" (the remake has no key between two waits). At 0xA1C1 the
  clock goes straight to the next tick (the loop's iterations change nothing). The timer state (clock, next tick, port 0x61 latch) is saved with the game;
  the player's own state is in the code segment, which the save's memory diff holds. Events of older saves (no `snd` mark) keep the sound leaves.
- The stream of a command: every speaker port write from the key the command began with (`wait_`'s key read; the first write is the key's `Noteoff_`),
  writes in the handler at their tick's due time, then the **tail**: the handler run on, on a copy, through the game's own 0xA1C1 loop until the flag clears
  (at most 600 ticks). The waits on the flag are frames: 'sound' (`dosound`'s wait) and 'soundwait' (0xA1C1; keys do nothing there, a typed-ahead key is
  flushed). The tick times within the stream are the game's (code); where they fall against the frames follows the clock (hyp); a key that ends a delay
  early in the playback moves the frames, not the sound.
- The shell (`tools/mm-classic/mm1/view.ts`, both presentations): a PC-speaker model (`tools/mm1/remake/speaker.ts`, original code) on `ShellAudio.stream`:
  PIT channel 2 (0x43 / 0x42 lo, hi) and the 0x61 gate; sound when both gate bits are set, a box-filtered square wave of 1,193,182 / divisor Hz (**hyp**:
  no model of the cone, the half-cycle reload or the speaker's own filtering). Each command's stream replaces the rest of the last one from the moment its
  playback starts; the shell's volume and mute apply.
- The title tune runs since `mm1-remake-title-intro` (section 16). Open (`mm1-remake-sound-edges`): 14.6.

> **14.7 supersedes the run-time statements of 14.5** (the player no longer runs in play; 14.1-14.4 and 14.6 describe the game and its harness and stay as the oracle).

### 14.6 Keys during the sound waits and delays (`mm1-remake-sound-edges`, 2026-12-05; code, the player harness of 14.4)

- **A key in `dosound`'s wait** (code, 0x1AE7..0x1B07): the poll `mykbhit` 0x1AEB finds the key (int 21h function 6 takes it from DOS into the game's
  one-key buffer DS:0x60, flag DS:0x61), `js 0x1B06` pops AX and returns: the wait ends, the new sound is **not started**, the sound playing goes on to its
  own end, and the key stays in the buffer. Every later poll sees it until something reads it: a later `dosound` wait in the same command ends at once
  (its sound dropped too), a `machdelay` ends at its first poll and reads it (`mygetch` -> `clearkey`, 12.2), or the next `wait_` reads it.
- Remake: the run records each 'sound' frame that ended with the old sound together with the clock of the `Sound_` call that follows (0x1AFF; `RtFrame.soundAt`,
  in the stream's ms `soundMs`) and the stream carries every `Sound_` start of the command (`SoundStream.starts`). A key in a 'sound' frame of the
  playback ends the frame, is kept (first key) and drops that frame's sound: the speaker leaves out the writes from its start to the next start
  (`PcSpeaker.drop`); a kept key ends later 'sound' frames the same way until a delay frame reads it (`Mm1Presenter`; a click only ends the frame).
  Tests: `typeahead.test.ts` (synthetic frames), `remake/sound.test.ts` (a `dosound(6)` run over sound 5 on the user's tables: the frame's start is
  `Sound_`'s; dropped, only sound 5's notes play; null control: played whole).
- **The engine's state** keeps the dropped sound as started (the run had no key there): the player's words in CS (flag, pointer, counter) differ from the
  game's until the next key read, where `wait_` silences the speaker and clears the flag (14.1); the pointer and counter are then dead until the next
  `Sound_`. Later sounds of the same command are not moved earlier (hyp: their timing against the frames).
- **A key that ends a delay early does not cut the sound** (code: `machdelay` 0x661 -> `mygetch` 0x349 -> `clearkey` 0x380; neither calls `Noteoff_`
  0x197B nor touches CS:0x1878; only `wait_` 0x45AE does, and the title loop's and death screen's exits). The sound playing goes on through the
  timer interrupt in real time: the remake's stream plays on unchanged when the playback moves the frames (as before; now code, not hyp).
- **V** (`volume` 0x49F2, from the image): `xor byte cs:[1879], 1`, and on mute `Noteoff_`; a sound's flag stays but the handler stops (14.1). **Ctrl+A** at the
  battle's command prompt (`wait_` returns 1 at 0x980C -> 0x988B): DS:0x2E7E = 1, `Noteoff_`, flag 0, the word CS:0x1878 (flag and mute byte) kept at
  DS:0x2E7C, the mute byte set; any other key at that prompt (0x9810) and the battle won (0xA1C9) run 0xA22C, which puts the word back and clears
  DS:0x2E7E. Tests drive both through the engine (`remake/sound.test.ts`: the bump silent while muted and back after a second V; null control: the bump
  sounds; Ctrl+A's bytes and the restore at the next key).


### 14.7 Sound as clips (`rt-port-mm1-sound`, 2026-12-08; user decision)

- **Census (code + the user's tables):** ten sounds (0-9), each a fixed table of (duration in ticks, PIT divisor) pairs in CS:0x154E.., terminated by duration 0; nothing writes the tables (the only stores in CS:0x1874..0x1879 are the player's own words), every caller passes a constant id. So no sound depends on game state: nothing needs per-value clips or a kept synth. Only sound 0 (the title tune) loops (restart at pair 4); the remake plays it at the title (section 16), the WAV's pass once and then the part from `loopFromTick` on `ShellAudio.stream`.
- **Clips:** `tools/mm1/sound-extract.ts` (`npm run mm1:sound`) runs each sound through the original player on the interpreter (`remake/sound-image.ts`) and renders the speaker writes with `remake/speaker.ts` to `public/assets/mm1/dosega/sound/NNN.wav` plus `index.json` (gitignored). The run's end tick equals the table's duration sum for all ten; each WAV is sample-equal to the speaker model's render (test), with null controls.
- **What the play path keeps:** a sound called at clock c starts at the first tick strictly after c and lasts `ticks` ticks; `dosound` waits for the playing sound (frame 'sound', the new one starting at the next tick after the wait, dropped on a key as 14.6), the battle won waits for it (frame 'soundwait'), a sound playing at the end of a run plays on until the next key (`wait_` silences it and clears the flag). The length is the only thing those behaviours need; they come from the index (`ClipSink`). Timing is the old model (hyp constants unchanged: 262,144 clocks a tick, 25 an instruction, 1,795 a poll) plus the clock time the timer handler took out of each tick, which the clip path no longer has: 428 clocks a tick idle and 553 while a sound plays (fitted on the image clock, hyp).
- **Parity vs the image player (engine level, `sound-clips.test.ts`):** same notes, same order, same frame kinds; notes start within 8.3 ms and frame lengths within 23 polls of the image run (clock drift up to 0.15 tick), by construction not equal to the clock.
- Old saves: the image player's words in CS map to (sound id, end tick) at the first run; without clips they are dropped.

## 15. Pass 7: the gated handler code and the door traps (`mm1-ovr-code`, `mm1-rules-world`, 2026-12-05)

Pass 5 (section 6.6) left 29 of 628 handlers with code no exploration run executed. This pass lists the gate in front of each, opens every gate that
a synthetic state can open, and records the handler **whole from the image** as the remake runs it (stub set 6: video on, `wait_` from the image with
the poll counts, the file layer), entered at `draw` 0xF45 on the gated square. Grades as in section 3.

### 15.1 The 29 handlers and their gates (code; no text of the game is quoted)

| Overlay / handler | Gate (what keeps the code unreached) | How the harness opens it | Result |
|---|---|---|---|
| CAVE3 `f626`, `f684`, `f6ca`, `f71a`, `f71f` | none: the one unreached instruction of each is the `ret` at `f7c4`, dead code (the Y / N helper `f75a` pops its own return address) | - | closed by reading (code) |
| AREAE1 `f53d`, AREAE2 `f5f4`, AREAC4 `f586`, AREAE4 `f607`, AREAA2 `f660`, AREAD4 `f61c`, AREAA3 `f7a5`, AREAA4 `f627` (the overlays' own miss handlers) | the square's page-0 maze byte (DS:0x3CFA + cell) must be 0xFF (the dispatcher's miss path goes to the handler only then; the real flagged squares without a table entry mostly have it, pass 5's random maze bytes did not); then RNG rolls: `random(100) == 100`, `random(200) >= 199 / == 198 / == 20 / == 30`, `random(50) == 50`; the lead member's level byte +0x24 >= 12 selects `random(16)` and `>= 15`; desert state: food +0x3E, endurance +0x1C, condition +0x3F, HP, item 0xF2 (keeps the party from getting lost); AREAE4 adds position windows (x, y), AREAC4 a 0x55 branch | the real MAZEDATA record of the screen; states varied over those bytes; the rolls **steered**: a traced run's `random` calls and reseeds are replayed on a model of `random` 0x451B / reseed 0x45B9 (exact against all 80 `random` vectors) and a synthetic RNG state (DS:0x3BCE..0x3BD1, 0x3BD3) is searched that gives one draw a value the code compares it with, keeping the draws steered before (chains of rolls open step by step) | harness, all reachable code reached |
| WHITEW `f767`, BLACKRN `f710`, BLACKRS `f718` | member 1's +0x6D range, Y, then a quest byte (+0x7A, +0x78, +0x79) with all seven bits set (bit counter from 8 to 0xF / 0xF to 0x16) -> the completion path (flags +0x75 / +0x78 set to 0x80 for the whole party) | quest bytes and +0x6D varied | harness |
| AREAB3 `f61f` | item 0xE8 held, then the key `2`, then Y (sets +0x70 bits 0x60 and teleports) | item given / not, key scripts over 0-3, Y, N | harness |
| SORPIGAL `f5e1` | no member has gems (+0x31 / +0x32 zero) | gems cleared | harness |
| AREAD1 `f5a1` | the member at DS:0x3BD6 has an empty pack (+0x46..+0x4B) | packs emptied | harness |
| AREAE1 `f7a3` | member 1's +0x71 & 0x7F == 0x7F, +0x6E bit 7, a stat below 43 (+3 to it) | bytes set | harness |
| AREAD2 `f60a` | a cursed item (item record byte 15 = 0xFF, `getinfo` DS:0x3CEA) in any slot +0x40..+0x4B is cleared | cursed ids (11 of them) placed | harness |
| AREAE3 `f56f`, AREAB4 `f6a3`, RWL1 `f4ed`, CAVE7 `f4dd`, AREAB2 `f4e0`, AREAD4 `f698` | a typed word compared with a word stored in the overlay | **wrong path only**: made-up letters + Enter; a run that reaches a match address (`forbid`) is never kept; the match path is described from the code and **not run** | wrong path harness; right path code |
| CAVE7 `f6f4` | two letters typed at other squares (stored at DS:0xCBC2 / 0xCBC3) compared with stored ones | wrong letters only, as above | wrong path harness; right path code |
| CAVE8 `f4e3` | a nine-digit combination (typed into DS:0xCB19..0xCB21) compared digit by digit with a stored one (DS:0xCB10..) | made-up digits; the mismatch path `f531` and the all-entered path `f50e` recorded; **even one matching digit** (`f527`) is a forbidden address, so the vectors say nothing about the stored digits | wrong path harness; right path code |

The DEMON gate stays outside (section 5.1): never typed, never recorded.

### 15.2 Harness: `rtgate` (units_gates.py)

- Entry `draw` 0xF45 with `enter` (the square's loader, the dispatcher, the handler, the game's text and pictures through set 6), ending at the main
  loop's key wait 0x4CD9, the next `draw` or the ageing hang (TERMS_V6). Key scripts per gate walk the handler's prompts (Y / N, digits, letters, Enter, Esc).
- Goals: the instructions pass 5's exploration never executed (`pass5_unreached`: the same exploration, seed and run count, on a separate emulator), less
  the forbidden match paths. A run is kept when it reaches a goal not reached before (typed-word gates: three wrong-path runs each).
- **Checkpoints** (new): at every key `mygetch` hands over, the SHA-1 of the four planes and of the run's state footprint (every DS byte of the vector,
  init and written, without the file layer) at that moment (`cp`).
- **Retail bytes out of the vector** (new): init bytes that equal the user's files (MM.EXE data and code, the overlay's data and bss, the screen's
  MAZEDATA record) are dropped and listed as address runs (`ri`) with the SHA-1 of their values (`rih`); the replay refills them from the user's
  files and checks the hash. So no stored word, table or text of the game is in a committed vector.
- Correction to the letter-run synthesis of `record` (units_battle.py): it rewrote any run of three bytes that read as letters (bit 7 ignored) in the
  init set; in AREAD2 and BLACKRN that hit the dispatcher's cell table (e.g. 0xEA 0xCC 0xC8) and moved the gated square out of the table. `record`
  now leaves a unit's `nosyn` addresses (here the dispatcher's count, cell, mask and handler tables) alone. Earlier units are unchanged (no `nosyn`).

Replay (`__tests__/rtgate.test.ts`, shared `__tests__/rt-replay.ts`): `x86.ts` + the EGA model + `rtStubs` set 6 (the engine's own stub set),
strict DS reads / writes / write set, registers, stop, call log, ports, `int`s, plane and back-buffer hashes, the file layer's hash, the refilled
retail bytes' hash and every checkpoint. A test watches the forbidden match addresses in every typed-word / combination run (none reached).
Null controls: the key script shifted by one key; the retail bytes taken from another screen's overlay and record; the poll counts shifted (the
RNG reseed at each key, 13.4) — each must fail.

### 15.3 Door traps outside the chest (`mm1-rules-world`, harness `rttrap`)

Census (code): no overlay calls the trap code; outside the chest the only trap is the **door trap**. A failed `unlock` (pick lock, U, 0x4A6C,
failure at 0x4B7A) or a failed `bash` (B, 0x4BE4, failure at 0x4C9E) goes to 0x4CA7: DS:0x3C79 (trap level) = `getod(0x31)`, DS:0x3BD6 = the
first party member, then `trap` 0x3749 -> 0x3A86: the trap effect 0x3D65, `clrtext4`, `chkall`, `resgrph`.

The trap effect 0x3D65 (code; harnessed whole here and as `trapfx` / `chesttrap` in 5.3 / 6.1). Corrections and additions to 5.3:

- Type t = `random(11)` (1..11) picks the t-th message (strings separated by 0xFF).
- Base b = 4 << (L - 1) for trap level L >= 2 (4 for L <= 1); one `random(b)` is drawn and dropped, then damage d = `random(b) + b` (8-bit).
- Per-type tables: the character offset of the resistance byte `DS:0x1ACE[t-1]` (0 = none) and the condition `DS:0x1AD9 / 0x1AE4 / 0x1AEF[t-1]` for
  L in 2-5 / 6-9 / 10+ (L < 2: no condition).
- Party resistance: for t >= 7 the index `DS:0x1AFA[t-5]`, for t < 7 index 0 when the condition is 0x10 and 1 when it is 0x20 (else none); the party
  effect byte DS:0x3C95 + index, when non-zero, halves d for everyone on `random(100) <` it and marks all as saved.
- Each member in party order (0x3EA0): **the member at DS:0x3BD6 takes d, every other member d / 2**; the member's resistance byte, when non-zero,
  halves again on `random(100) <` it (saved); then a luck save: one `random(s)` dropped and `random(s) < luck + level` (s = +0x22 + +0x24 + 20, 8-bit
  with carry) halves again (saved).
- Condition bit 7 already set -> HP = 0; bit 6 -> condition 0xC0, HP = 0; HP borrow -> condition |= 0x40, HP = 0.
- A member not saved, with HP left, gets the type's condition when `random(s) >= luck + level`; a condition >= 0x40 also sets HP to 0; the condition is
  OR-ed in unless bit 7 is set.
- Then `bx = 8` into the delay helper 0x3FEA (`machdelay`). The effect plays no sound (correction to 14.2: the sound-5 calls at 0x3A2D / 0x3B3A are the
  chest's payout).

Harness: entry the main loop's key wait 0x4CD9 with B or U (+ a member digit) facing a door (page-0 wall bits under the facing mask, the page-1 lock
bit, `getod(0x1E + kind)` = 1), trap level `getod(0x31)`, lock / might thresholds `getod(0x30)` / `getod(0x2D)`, the members' might, thievery +0x6C,
luck, level, condition, HP and the party resistances varied; DEMON excluded. Kept runs reach instructions of the trap code not reached before.
43 runs (3,200 tries) reach 477 of the 480 instruction starts of `unlock` / `bash`, `trap`'s tail and the trap effect; 40 committed (11 spring a trap,
from both B and U; the others are opened, refused or failed doors without a trap). `rtgate`: 74 runs reach every goal of the 24 recorded gates except
CAVE8's (all of them behind a matching digit); 38 committed, chosen as a cover under a size budget (764 of 793 goal instructions). Null controls for
both: keys shifted, another screen's files, every refilled byte flipped, poll counts shifted (rtgate).

### 15.4 Engine

The replay runs the engine's own stub set (`rtStubs` set 6), so a gated handler or a door trap played in the remake does what the vectors do; no
difference was found. Notes: `LEAVES` names 0x835F `pall`, which is not an instruction start (`pall` is 0x833F): the leaf never fires and `pall` runs from
the image; kept, every vector was recorded the same way. The overlays' own `mykbhit` callers (AREAC2 `f744`, BLACKRS `f958`, ENF2 `f68a`, QVL1
`f6da`, none among the 29) keep the `kbk` policy (hyp: in the game a peeked key stays for the next `wait_`).

### 15.5 Committed vectors carry no byte of the user's files (`mm1-vector-word-byte`, 2026-12-05)

Pass 7 found three older vectors (`ovcell` on RWL1, `rtview` / `rtview5` on CAVE7) holding one byte of a gate's stored word data in their init set.
Every committed vector file of passes 1-6 is now scrubbed in place (`rules_oracle/scrub_vectors.py`, no generator re-run; `gen_vectors.sh` runs it
after each subset):

- **init**: every byte equal to the user's file byte at that address leaves the vector, as in 15.2: address runs `ri`, the SHA-1 `rih` of the values,
  and the source `rs` = [overlay, MAZEDATA screen] (MM.EXE data-segment image and code segment; with an overlay, its data and code and the screen's
  record at DS:0x3CFA). Addresses with no file byte behind them (an overlay's bss, DS beyond MM.EXE's image) stay.
- **code**: the executed code snippets of the overlay / town units (`code`, keyed by instruction start) leave as `rc` [start, length] + `rch`.
- **wpre** of the file layer's addresses (`fl`, set-6 runs): always 0 by construction and read by no check; dropped, the replay supplies the 0.
- The four `ovcell` runs that went through DEMON's table-less handler (typed keys, the compare's first byte; against 5.1's rule) are dropped.

The tests refill from the user's files (`__tests__/retail.ts` `refill`, called by `vectors.ts` `load`; hash checked) and skip a scrubbed set without
data/ (`MM1_NO_DATA=1` simulates that, `MM1_COMMITTED=1` ignores `generated/`). 77 of the 82 files carry refill runs (`hpbonus`, `pclass`, `raceadj`, `setspell` read no retail byte; `sndretail` holds hashes only).
`__tests__/vector-scrub.test.ts`: (a) a guard with no data needed: no stored value (init, wpre, fin, code) of any committed vector lies in the word
data of the typed-word, letter and combination gates of table 15.1 or DEMON's (address ranges as code constants, taken from the handlers' compare
loops and checked against their displacements on the user's files; the words are never read); a vector is checked against the overlays it has in
memory, one without an overlay against all; on the old files it reports the three known runs, the four DEMON runs and one rtexplore run whose
zeroed file-layer `wpre` overlapped AREAB4's words; now none. (b) With data: every refill hashes right; one flipped refill byte fails the hash;
`ovcell` with every refilled byte flipped disagrees with the game. Git history still holds the earlier files.

## 16. The title sequence (`mm1-remake-title-intro`, 2026-12-14)

The game starts at its title before the main menu; the remake now does the same on a new game (`newGame({ menu: true, title: true })`, the shell's default;
`?intro=0` skips it, `?mm1start=town` is unchanged; without the user's SCREEN0..9 the title is skipped).

- **Flow (code, `start_` CODE+0x1982..0x19C2):** machtype DS:0xD10 = 0, DS:0x3BEA = 1, `gettitle` 0xDC8C, `dosound(0)` (the title tune), `titlescr`
  0xDCE3, then the copy protection (not run by the remake), then the loop 0x19A0: `titlescr` while `mykbhit` finds no key; `mygetch`; Esc -> `Noteoff_`
  0x19BF and on to the start-up state 0x19C2; any other key -> `demo` 0xDE8F; Esc returned from the demo -> 0x19BF; otherwise `gettitle` again and back
  to 0x19A0. `dosound(0)` is called once: the tune plays on through the demo until the exit's `Noteoff_` (0x19C2 then clears the playing flag).
- **`gettitle` (code):** reads SCREEN0 and SCREEN1 (`readscr_` 0x2C3, the name at DS:0x90BA with its digit at 0x90C0) and decodes each with `uncomp`
  into the first shape buffer at 0x500 and 0x3E80 + 0x500 (0x280 words cleared before each); then the two palette words and `buildega`. The pictures run
  to 0x8200, past the 0x5780 bytes of one shape buffer: in the game they spill into the next buffer; the remake's buffers are separate, so a save keeps
  the first one to 0x8200.
- **`titlescr` (code):** reveals the other picture in a square spiral of 20 steps (a 5-line band on top, a column on the right, a band right to left at the
  bottom, a column up the left), with a call 0xDE75 at each of 19 rings (it returns at once on EGA). Its band offsets run past the screen: each ring writes
  bytes 0x944F..0x9F17 of every plane, which the game never shows (a save keeps them). There is no delay: it draws as fast as the CPU goes.
- **`demo` (code):** two palette words, `buildega`, then SCREEN2..9: each read, decoded into the shape buffer, copied to the back buffer and the screen,
  then `machdelay(1000)`; a key ends that page's delay; Esc ends the demo (AL = 0x1B), any other key goes to the next page; AL = 0 after the last page.
  The tail resets the file digit to '0' and DS:0x90C4 to 1.
- **Harness (`tools/mm1/remake/title.test.ts`):** the ports (`tools/mm1/screen.ts` `gettitle`, `titlescr`, `demoHead` / `demoPage` / `demoNext`) against
  the routines run from the user's MM.EXE on the interpreter with only `readscr_` and `machdelay` stubbed: DS, CS, the four planes, the back buffer, the
  shape buffers, the map mask, the stub calls and the instruction count equal; `titlescr`'s screen at each of its 19 rings (four runs: both pictures,
  twice) and every demo page at its delay equal, with no key, a key and Esc at two pages. Null controls: the map mask ignored; Esc on an early page.
  The copy protection is never run: the oracle runs the three routines alone.
- **At run time (`tools/mm1/remake/title.ts`):** the engine stops where the game polls (phase `title`: one `mykbhit` after each `titlescr`) and at each
  page's `machdelay` (phase `demo`); the view's `timed` (0 / 1000 units) tells the shell when the game goes on without a key (command `wait`). A new game
  stops before the tune (phase `start`): the first command plays it and draws the first `titlescr`. Each ring is a hold frame for its instruction count
  x 25 clocks at 4.77 MHz (**hyp**, the same per-instruction cost as 14.5); the tune's clock is charged the same instructions. A key typed while the rings
  draw waits for the next poll. The remaster shows the screen at 2x with a button for any key and one for Esc.


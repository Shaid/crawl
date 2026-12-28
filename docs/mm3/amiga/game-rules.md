# Might & Magic III (Amiga) — Game Rules

Logic foundation for a browser remake's rules core, derived from the game's own 68000 code: the retail `Might&MagicIII` executable (`data/mm3/amiga/Might&MagicIII`, 272,088 B). No other port and no third-party reference code was used for any rule below (DOS-port notes in `docs/mm3/dosvga/` are used only to cross-check *data tables*, section 3). Written 2026-11-25 (pass 1) and 2026-11-26 (pass 2: sections 10-16; pass 3: 17; pass 4: 18; pass 5: 19).

**Method.** Single real routines run in a Unicorn 68000 core (`tools/mm3/rules_oracle/`, no OS/disk/chipset emulation; UI/animation callees are replaced by logging stubs) on synthetic state. Per call the harness records every byte the routine read before writing (the input footprint), every byte it wrote, the return value and each logged stub call. `tools/mm3/rules.ts` is a TypeScript port written from the disassembly; `tools/mm3/__tests__/rules.test.ts` runs it against a *strict* sparse memory seeded with only that footprint, so a port that reads state the game did not read, writes a different byte, draws the RNG in a different order or returns a different value fails. Every group has a **null control**: a deliberately wrong variant must disagree with the vectors somewhere. Same method as MM2 (`docs/mm2/amiga/game-rules.md`), adapted to MM3's overlay-linked executable.

**Address conventions.**
- `R+0xNNNN` = offset into the root `CODE` hunk (86,512 B; its payload starts at file offset `0x28`). `OVn+0xNNNN` = offset into overlay segment *n* (1..8 = hunks 3..10 = the CODE payloads 1,620 / 6,356 / 7,092 / **85,452** / 12,124 / 6,020 / 22,172 / 11,964 B, in file order). The combat/party-action code lives in **OV4** (the 85 KB segment); the root holds the C library, the stat engine and the monster-attack code. Overlay code has no relocations: it is PC-relative plus `A4`-relative.
- `A4` = DATA base + 0x7FFE (SAS/C small data). `-N(A4)` is a global. The DATA hunk is 25,156 B stored, **62,072 B declared**; the harness loads the declared size (zero tail) and every table/global below is inside the `A4` window.
- Calls such as `JSR -31668(A4)` go through the jump table at the start of DATA. Entries `4EF9 <abs32>` are root functions (target = `F_<hex>` in listings); entries from DATA+0x3C0 are 8-byte overlay stubs `BSR.W ovlmgr ; .w seg<<8|flag ; .w offset` (`OV<seg>_<hex>`). 161 root entries + 164 overlay entries.
- Ints are 16 bit; C arguments are pushed right to left, so the **first** argument is at the lowest stack address; the callee returns D0, the caller pops. Characters are 304-byte (0x130) records at `A4-0xC78`, big-endian words in memory.

**Evidence grades.** **harness** = diffed against the game's real routine in Unicorn with null controls; **code** = read from the disassembly at the stated address, not executed; **hyp** = inference; **open** = not derived.

## MM3 rules status (build guide, 2026-11-26, pass 5 - the last round)

What a remake rules core can take **as is** (harness-verified against the retail executable under Unicorn; full vector sets are generated into the gitignored `tools/mm3/rules_oracle/generated/`, small subsets are committed in `tools/mm3/rules_oracle/vectors/`; about 143,000 full vectors, 53 units, regenerate with `tools/mm3/rules_oracle/gen_vectors.sh`). Ports: pass 1 `tools/mm3/rules.ts`, pass 2 `rules2.ts`, pass 3 `rules3.ts` (+ `rules-tables.ts`), pass 4 `rules4.ts`, pass 5 `rules5.ts`; tests `tools/mm3/__tests__/rules*.test.ts` (strict read/write-footprint parity, null control per unit).

| Area | Verified (harness) | Where |
|---|---|---|
| RNG | `rand15` LCG, `srand`, `rand(lo,hi)` (hi+1 overshoot, lo-first args) | 2 |
| Character stats | bracket bonus table, level, age, equipment bonus sum, condition (status) modifier, effective attribute, max HP, armour class, max SP | 4 |
| Level thresholds, training | XP at next level `OV4+0xB7EC`, shortfall `R+0x88CA`, payment pools `R+0x8964`; training cost `10*level^2` gold; eligibility `OV5+0x1C70`, level-up block `OV5+0x1EEE` | 4.6, 15, 18.3 |
| Saves | luck save and the six category/element saves (`OV4+0x82DC`), simple `x/(x+50)` check | 5.1 |
| Damage to a character, monster hits a character | HP word, thresholds, breakage; dice, resistance, repeated-save halving, 16 special-attack effects | 5.2, 5.3 |
| The monster's turn, turn order, round loop | target choice, own hit chance, attacks per turn, wiped flags; speed sort; the loop `R+0x11FA0`; the **encounter-start volley `R+0xC5FA` (pass 5)** | 10, 11, 17.4, **19.6** |
| Party hits a monster, damage to a monster, item generator | weapon, to-hit, swings, resistance scaling; resistances, spell save, kill rewards, loot; item id/enchantments; **damage unit composed with the real generator (pass 5)**; weapon breaking `R+0x122DE` | 6, 12, 13, **19.5, 19.6** |
| Spells | cast gate and costs; cast command and 75 of 77 handlers; combat engine `OV4+0xE6EA`; spell vs monster `OV4+0x13282`; **Recharge / Duplication / Enchant Item entries of the item command (pass 5)** | 14.1, 17, **19.4** |
| World | clock, ageing, interest; rest `R+0xFEA6`; item price/text; trap damage; thievery; per-step tick; map object/monster loader `OV4+0x14348`; the party run command `R+0x11ECC` | 17.5, 18 |
| **Character creation (pass 5)** | stat roll `OV6+0x5FE`, class requirements `OV6+0x48C`, record build `OV6+0x1A0` (race/class tables, spell flags, skills, max HP/SP) | **19.1** |
| **Map events and shops (pass 5)** | event executor `OV4+0xE16E` (lock gate, trap, pick roll, XP, rewards); OV7 item command venue modes: sell, repair, identify, buy, recharge, discard, duplicate, enchant | **19.2, 19.3, 19.4** |
| Tables | all 22 `Mon*.dat` tables byte-exact in DATA; 60 rule tables + 77 spells exported to `rules-tables.json` | 3, 16 |

**Code-read only (not harnessed):** the item-picker UI `OV7+0xF1C` (it selects the item and dispatches the item command by mode; the rule content is in 19.3/19.4), Detect Magic (item-command mode 3: display only), the spell 24 / 37 display screens (19.7), the Arena `OV5+0x27C8` (19.7), the event-action processor `OV4+0x9B86` beyond the lock/reward part.

**Pass 6 (section 20):** party skill check `OV4+0x102B6` harnessed (3,000), the absent list re-examined from the footprint side (20.4), starting state and the event stat engine located (20.2, 20.3). **Open (ids in `docs/mm3/TODO.md`; smallest steps in 20.5):** new-game initial party gold/gems/food (BSS zero, file-borne, blocked on a file the corpus lacks);  map and attrib header bytes beyond the loader; encounter groups for the Arena; the per-opcode effects of the event action processor.

**Absent (static census + pass-6 footprint audit, 20.4; not a proof):** surprise, monster flee/morale/surrender, monster spell casting, call-for-help/reinforcement, (door **bash** was listed here too: wrong, it exists, 45.16). Method and limits in 19.7: a linear scan of every code hunk for any reference to the monster slot arrays gives a closed list of 18 code regions (plus 2 false positives); each is classified (or listed as unclassified), and none of them is a monster flee/morale/spell routine. The party's run command exists (18.5).

Corrections made while writing are in section 8.

## 7. What a rules core can take from this
Everything in the status table is expressed as pure functions over the character record and the `A4` tables in `tools/mm3/rules.ts`; the unit tests are the specification. Tables (`A4-0x42F0` ... ) are read from the executable's DATA hunk — a remake takes the extracted table file (section 16).

## 8. Corrections made while writing
> **Correction (2026-11-25):** the Amiga port is **not** missing the `Mon*.dat` stat tables (`docs/mm3/TODO.md` `mm3-mon-stats`: "the Amiga port has no Mon*.dat (stats compiled into its code)") — they are compiled into the DATA hunk, byte-identical to the DOS files (section 3).
> **Correction (2026-11-25):** first reading of the to-hit roll said a natural 20 skips the Cursed penalty; the `beq 12CC2` at `OV4+0x12CD8` re-rolls instead. The `getstat` `flag` first read as "skip the condition modifier only"; it also skips the temp byte. The condition modifier's out-of-range index (6) returns the case-6 block, not the index.

> **Correction (2026-11-26):** section 5.3 and the TODO said the monster's hit chance was not located. It is in the caller `R+0xA1DC` (section 10): `R+0x9E02` is only the damage/special-effect half of an attack.
> **Correction (2026-11-26):** the status block said `Rang` was a ranged-attack flag used by the monster turn, and `Spd` was read by `OV4+0x130C0`. `Rang` is read once, by the position routine `R+0x9754`; `Spd` is read by the turn-order builder `OV4+0x1307C` (the initiative code starts there, `0x130C0` is mid-function). `OV4+0x12D56` returns 0 for spell kinds (section 12); the pass-1 `element` vectors only exercised kinds 0 and 3 and are regenerated with the other kinds.
> **Correction (2026-11-26):** gems from a kill are added to a **u32** at `A4+0x709C` (not a u16); gold to the u32 `A4+0x70A0`. The loot chance table is `A4-0x3518[Trea-1]` (1, 2, 5, 10, 20, 100 % for treasure ids 1..6, 0 beyond).
> **Correction (2026-11-26):** the level-up rewrite of the experience (section 4.6) is `XP' = R+0x88FC - OV4+0xB7EC` (section 15), not a plain `threshold - B7EC`; `R+0x88FC` is a total-XP equivalent, not the threshold.

> **Correction (2026-11-26, pass 3):** the overlay jump-table stubs `BSR.W ovlmgr ; .w seg<<8|flag ; .w off` have a **flag in the low byte that adds 0x10000 to the offset**: 0x2B6, 0x386, 0x8EC, 0x922, 0x1754, 0x1FF2, 0x26E2, 0x307C, 0x3282, 0x3B36, 0x3C2E, 0x3D44, 0x3E14, 0x4348, 0x4992, 0x4AB4, 0x4B04 of OV4 really sit at `+0x10000`. The label `OV4_3282` in listings is `OV4+0x13282`, `OV4_307C` is `OV4+0x1307C`, `OV4_4348` is `OV4+0x14348`. Sections 6.4/10-14 already used the right numbers; the emulator (`emu.py`) ignored the flag and is fixed (all earlier vectors regenerated identical).
> **Correction (2026-11-26, pass 3):** section 14.2 said the spell effects were "not harnessed"; 75 of 77 now are (17). Section 10.4 and the status block called `A4+0x1F4E` an encounter-start (surprise-like) list: it is the **ranged-attack list** of monsters with line of sight (17.4), not a surprise mechanic. `A4-0x1665` (section 12 step 7, "no-reward test mode") is the **current map id**; `0x6A` is the map where kills give no gold or gems. `OV4+0` is the viewport redraw (UI), so "group compaction" is display only.

> **Correction (2026-11-26, pass 5):** sections 4 and 9 and the TODO said character creation was "not located" and the class names were `hyp`. Creation is **overlay 6** (6,020 B; `create.raw`, `create.icn`, "Select a Class and Alignment before saving.", "Enter a Name for this Character"); the class numbers used throughout (record `+0x13`, `AttP`, `thievery`, `maxSp`) are **0 Knight, 1 Paladin, 2 Archer, 3 Cleric, 4 Sorcerer, 5 Robber, 6 Ninja, 7 Barbarian, 8 Druid, 9 Ranger**, races (`+0x11`) **0 Human, 1 Elf, 2 Gnome, 3 Dwarf, 4 H-Orc**, sexes 0 Male / 1 Female, alignment (`+0x12`) 0 Good / 1 Neutral / 2 Evil (strings via the A4 tables `-0x483E`, `-0x4812`, `-0x47EE`, `-0x47FA`). The thievery race bonus of 18.4 therefore reads: Elf and Dwarf +10, Gnome +5, H-Orc -10.
> **Correction (2026-11-26, pass 5):** 10.4 said the volley "sets mode 1 if every member is in a condition 8..0xF". The code (`R+0xC764..0xC7A0`) sets mode 1 in **mode 5 (resting)** when **any** member's worst condition is *not* 8 (asleep) or 0xB..0xF - i.e. a member who is awake and able to fight turns the interrupted rest into a battle. 17.7 / 18.4 listed door text, shop flows and creation as "located, not derived": they are now harnessed (19). 17.1's "spells 4, 55, 57, 66 hand over to `OV7+0xF1C(char, 3/4/5/6)`": `F1C` is the item-picker screen and its argument is the **item-command mode** (3 Detect Magic: display only, 4 Recharge, 5 Duplication, 6 Enchant Item), which the harness enters directly (19.3, 19.4).
> **Correction (2026-11-26, pass 5):** the 17.4/18.5 absence note ("data-driven code reached only through computed jumps was not enumerated") is replaced by the data-reference census of 19.7. 17.4 said the opening-volley list `A4+0x1F4E` is filled by `R+0xC51x`; unchanged. **The Arena** (`OV5+0x27C8`, strings "The Arena", `%s.mon`) is a second, player-chosen encounter source that fills the monster slot arrays itself; it was not previously known.

## 9. Open (ids in `docs/mm3/TODO.md`)
- `mm3-rules-monster-ai` - **done as far as the code allows**: monster turn, turn order, round loop, volley, run command, weapon breaking, loader are harnessed. Surprise, morale/flee, monster spells, call-for-help/reinforcement: absent by a closed code census (19.7), a search result and not a proof. Open (low): the Arena's monster picker `OV5+0x27C8`, the event action that resets a monster slot `OV4+0xAA9A`.
- `mm3-rules-monster-damage` - **done**: the generator is composed inside `OV4+0x136E2` (19.5). Open (UI only): `OV4+0` group compaction after a kill.
- `mm3-rules-spells` - **done (75/77 harness + 4 item-command spells)**; spells 24 and 37 are display screens (19.7), Detect Magic is a display mode.
- `mm3-rules-world` - creation, lock/chest event executor, shops, thievery, rest, clock, traps, training harnessed; **pass 6: the party skill check harnessed (20.1)**. Open: map/attrib header bytes beyond the loader. Door bash exists (45.16).
- `mm3-rules-tables` - done (16); class names resolved (19.1).

## 10. The monster's turn (harness) — `R+0xA1DC(monster id)`, 3,000 vectors

Callers: the battle round loop (`R+0x12124`, argument 0) and the encounter-start volley (`R+0xC722`, argument = id from the list `A4+0x1F4E[36]`, `0xFF` = none). Logged callees in the harness: `R+0x9E02` (monster hits character, 5.3), `R+0x971C(2)` (miss cue) and `R+0xD1AE` (redraw).

1. **Who acts.** If `u8 A4-0x33A9 == 0` (a battle turn) the argument is ignored: `k = s8 A4-0x3309 - u8 A4+0x1F74` (actor index minus party size) picks the group whose last member is `u8 A4+0x1F73` / `A4-0x1BA` / `A4-0x1B9` (minus 1) for `k = 0/1/2` (other values read a caller register: not modelled); the slot's status word `A4+0x188E[slot]` must be 0 or 1 (anything else = disabled monster, no action); monster id = `u16 A4+0x173A[slot]`.
2. The attack is repeated `NumA[id]` times (`u8 A4-0x5F04`); each repetition chooses a target by `AttP[id]` (`u8 A4-0x5CE8`; the 90 shipped values: 1 x57, 0 x17, 2 x6, 4 x4, 3 x3, 6 x2, 5 x1):
   - **0** — every party position `0..n-1` in turn, **including incapacitated members**, one attack each.
   - **1** — random by party size `n` (`u8 A4+0x1F74`): `n=1` 0; `n=2..5` `rand(0,n-1)`; `n=6` `rand(1,8)==8 ? 5 : rand(0,4)`; `n=7` `rand(1,10)==10 ? 6 : rand(0,5)`; `n=8` `rand(1,12)==12 ? 7 : rand(0,6)` (the rear-most member is hit about half as often); `n=0` or `>8` leaves position -1.
   - **2..6** — the first position (party order table `u8 A4-0xC81[i]` -> character) whose worst condition is not 0xB..0xF (paralysed, unconscious, dead, stone, eradicated) and whose class (`+0x13`) is 3 / 4 / 8 / 1 respectively, or whose race (`+0x11`) is 2 for `AttP = 6`; if none matches, the random rule above. Class numbers as in 4 (names **hyp**).
3. If the (random) pick is incapacitated (worst condition 0xB..0xF) it is **replaced** by a uniform pick among the others: `list` = order[i] of every capable member, `rand(0, len-1)`, then `order[list[r]]` (**a double lookup through the order table**, as in the code; `r == len` — the `hi+1` overshoot of `rand` — reads the `0xFFFF` filler, i.e. `order[-1]`). If nobody is capable: `u8 A4-0x3307 = 1`, `u8 A4-0x104A = 1` (party wiped / battle over) and the routine returns without the redraw.
4. **Hit chance** (the unit the earlier passes could not find): the attack is an **automatic hit** when `DmgT[id] != 0` (`u8 A4-0x5D42`) or the target's asleep counter `+0x11B != 0`. Otherwise `r = rand(1,20)`: `20` -> a hit is issued, **then** (sic, the code falls through) the normal roll below runs as well; `1` -> miss; else `x = rand(1, HitB) + r + (HitB >> 2)` with `HitB = u8 A4-0x5BDA[id]` and the attack hits iff `x >= AC(target) + k`, `AC = R+0xADE6(char,0)`, `k = level/2 + 15` if `u8 A4+0x1F76[position] != 0` (hyp: the member is defending) else `10`. A hit calls `R+0x9E02(char, position, id)`; a miss plays cue 2. So a natural 20 almost always produces two hit calls.
5. Evidence: 3,000 vectors incl. 555 that end in the wiped-party flags (the flags are pre-cleared, so the write is observable) and 1,131 turns with two or more hit calls; null controls: treating damage-type monsters like the rest, and ignoring AC.

**Absent from this routine** (and not found elsewhere): monster ranged attacks (`Rang`, `u8 A4-0x5C34`, is read only by the monster-position code `R+0x9754`), monster spell casting, flee/morale/summon, call for help. `Spec` is applied inside `R+0x9E02` (5.3) and is also shown by the OV8 Identify-Monster spell (name table `A4-0x45A2`).

### 10.4 Encounter-start volley (code) — `R+0xC5FA`
Shows the encounter picture, then calls `R+0xA1DC(id)` for every non-`0xFF` id in `A4+0x1F4E[0..35]` (each with `A4-0x33A9` as set by the caller), clears `A4-0x33A9/-0x33AA`, and if the mode `A4-0x104A == 5` and every member is in a condition 8..0xF it sets mode 1. This is the monsters' opening attack (surprise-like); how the list and `A4-0x104A == 5` are produced is **open** (`mm3-rules-surprise`).

## 11. Turn order and the round loop

### 11.1 Turn order — `OV4+0x1307C` (harness, 3,000 vectors)
Actors: party positions `0..n-1` (speed = `R+0xD064(char, 4, 0)`, the Speed attribute) then one entry per non-empty monster group (the group's last member's `Spd[id]`, `u8 A4-0x6012`). The order `A4+0x331E[12]` (`0xFF` = unused) lists actor indices by **speed descending, ties by actor index** (party first). When a turn is in progress (`A4-0x3308 != 0xFF`) the actor that held the turn is searched again in the new order and `A4-0x3308` points to its new position (unchanged if the entry at that position is still the same actor; left alone when not found).

### 11.2 Round loop (code) — `R+0x11FA0`
`R+0x12150` = "round over": no actor with a clear flag in `A4+0x3312[12]` remains who can still act (members with worst condition 0xB..0xF never can; monsters always can). The loop: if no monsters or no party -> mode `A4-0x104A = 1`; mark the previous actor done (`A4+0x3312`), advance `A4-0x3308 = (A4-0x3308 + 1) mod (n + groups)`, actor `A4-0x3309 = order[...]`; if the round is over rebuild the order (`OV4+0x1307C`), reset `A4-0x3309/-0x3308 = 0xFF` and clear the flags (new round); a party actor whose worst condition is 8 (asleep) or 0xB..0xF **loses the turn** (same set that blocks casting, 14.1); a capable party actor gets the call `R+0xC166(actor)` (correction 2026-12-26: it only highlights that character's portrait, A4-0x3302; where the command is then read is not traced); a monster actor (`A4-0x3309 >= n`) runs `R+0xA1DC(0)`, and `A4-0x3307 != 0` ends the battle. Initiative is therefore re-evaluated only when the round is over or a monster dies (12).

## 12. Damage to a monster (harness) — `OV4+0x136E2(char, dmg, mode)`, 3,000 vectors
`mode 0` melee (called with the total of 6.4), `2` fixed, `3` item/thrown, other values = spell kinds (`A4+0x332E`). Target slot `u8 A4-0x3F2B`. In order:
1. `dmg == 0` -> cue 2 and stop. Else a status word of 7 on the target is cleared; cue 1; the animation arrays at `A4+0x715C` (index) are set (`+0x1E8C = 3`; `+0x713C = 2` for mode 2, else `A4-0x3C61[min(kind,6)] + 1`).
2. A monster of id `0x19` hit in melee calls `R+0x122DE(char)` (special reaction, **open**).
3. **Physical resistance**: `mode == 0` or `A4+0x332E == 0`: `p = Phys[id]` (`u8 A4-0x56EE`); `p == 100` -> 0 else `dmg = dmg * (100 - p) / 100` (truncating).
4. **Element**: `e = OV4+0x12D56(mode)` (6.3; **always 0 for spell kinds**, nonzero only for modes 0 and 3) is added; `e > 0` also records the element animation (`+0x1E98`, `+0x710C`).
5. **Spell save** (`mode != 0` only): `OV4+0x82B0(id)` — `rand(1, id+0x32) <= id`, i.e. the **monster id is used as its resistance** — on success the damage becomes 5 (kind 0xB or 0xD), 0x32 (0xF) or `dmg >> 1` (other kinds).
6. `HP` (`u16 A4+0x1492[slot]`): `HP > dmg` -> `HP -= dmg`; otherwise `HP = 0` and the monster **dies**. Damage magnitude cue = `<10 / <50 / <200 / else` (0..3, `OV4+0x12D28`).
7. **Death:** cues 0 and 3; XP `Exp[id]` goes through the party split (6.4); unless `u8 A4-0x1665 == 0x6A` (hyp: a no-reward test mode) `Gold[id]` (u32) is added to `A4+0x70A0` and `Gems[id]` (u16) to the **u32** at `A4+0x709C`; a treasure id `Trea[id] != 0` rolls `rand(1,100)` against `u8 A4-0x3518[Trea-1]` (1, 2, 5, 10, 20, 100 % for treasure ids 1..6) — on success one item is generated (section 13, **harness-verified separately; stubbed here**), `u8 A4+0x709B` (count, max 10) increments and the item bytes (+0x90, +0xA3, +0xB6, +0xC9, +0xDC, +0xEF) are appended to the arrays at `A4+0x70D6 / +0x70CC / +0x70C2 / +0x70B8 / +0x70AE / +0x70A4`. The slot is retired (`u16 A4+0xF42[slot] = A4+0xDEE[slot] = 0x80`, `A4-0x3F2B = 0xFF`), the group-index byte of the animation slot `A4+0x715C` (12 of them: `A4+0x1F73, -0x1BA, -0x1B9, +0x3264, +0x3259, +0x3252, +0x3261, +0x3258, +0x3251, +0x325E, +0x3255, +0x3250`) is cleared and, if the first group is still present, the next target is its last member.
Logged callees: `R+0x971C` cues, `R+0x122DE`, redraw `OV4+0`, the item generator. Null control: no physical resistance scaling.

## 13. Item generator (harness) — `R+0xB83A(grade, buf, slot)`, 3,000 vectors
`grade` 0 -> 1. The slot's seven parallel arrays are cleared (`OV4+0xF08A`). Item id (`+0xDC`): `r1 = d100`, `r2 = d100`: `r1 <= 35`: `r2 <= 30 -> rand(1,6)`, `<= 60 -> rand(7,0x11)`, `<= 85 -> rand(0x12,0x1D)`, else `rand(0x1E,0x21)`; `r1 <= 60`: `r2 <= 70 -> rand(0x22,0x29)` else `0x2A`; else `r2 <= 10 -> rand(0x2B,0x2D)`, `<= 20 -> 0x2E`, `<= 35 -> 0x2F`, `<= 45 -> 0x30`, `<= 55 -> rand(0x31,0x33)`, `<= 65 -> 0x34`, `<= 75 -> rand(0x35,0x39)`, `<= 80 -> rand(0x3A,0x3C)`, else `rand(0x3D,0x45)`.
Enchantments: grade 6 -> one kind `rand(1,4)`; otherwise `n = d100 <= 95 ? 1 : <= 99 ? 2 : 3`; `n = 1`: kind by `d100`: (id >= 0x3D and `<= 90` -> 4), `<= 93 -> 3`, `<= 96 -> 1`, `<= 99 -> 2`, else 4; `n >= 2`: distinct kinds from `rand(1,4)` (re-rolled until different), grade columns `rand(0, grade-1)`. Each kind writes: kind 1 -> `+0xA3 = rand(lo,hi) + A4-0x5354[band]` (band from a d100: cuts 25/45/60/75/95, table `A4-0x539C[band][column][lo,hi]`, 12 bytes/band); kind 2 -> `+0xC9` (cuts 15/25/35/50/65/80/85/90/95, `A4-0x534E`, `+A4-0x52D6[band]`); kind 3 -> `+0xB6` (band 1 if grade 6 else `d100 <= 70 ? 0 : 1`, `A4-0x52CC`, `+A4-0x52B4[band]`); kind 4 -> `+0xEF = rand(A4-0x53D6[g], A4-0x53CF[g])` and `+0x90 = rand(1,10)+5`. Null control: grade 6 treated normally. Tables are in `rules-tables.json` (16).

## 14. Spells

### 14.1 Cast gate (harness)
The caster's chosen spell is `u8 +0x7B` (`0xFF` or `0x4D` = none; 77 spells `0..76`, names in `rules-tables.json`). The cast command (`OV8+0x2540`..) checks `OV4+0xB840(char)` — **blocked (1, with a message) when the worst condition is 8 (asleep) or 0xB..0xF**; conditions 9 and 0xA (confused etc.) can still cast — then `OV8+0x534(char, spell)`: SP cost `s16 A4-0x4102[spell]` (a value `< 1` means `-value * level`, level = `R+0xD03E`), gem cost `u16 A4-0x4066[spell]`; returns **1** if `SP(+0x128) < cost` (signed), **2** if the (sign-extended) gem cost exceeds the party gems `u32 A4-0x1304`, else pays both (SP word, gems long) and returns 0. `OV8+0x5AA` refunds the same amounts (cancel). `OV4+0xF10C(spell, level)` is the same SP cost; `OV4+0xF13E(spell, shift)` = `|cost| * (cost < 0 ? 500 : 100) << shift` (spell price, hyp). 3,000 vectors each.
### 14.2 Per-spell effects (code, not harnessed)
The cast command stores the caster in `A4+0x3270`, the mode in `A4-0x104A`, and dispatches on the spell number through a jump table to 77 handlers in OV8 (`OV8+0x606` ... `0x252E`; the handlers listed by the jump-table stubs from `A4-31110`). Several handlers ask for a target, call the refund when cancelled, then apply effects through the shared helpers (`R+0xCB20`-style stat appliers at OV4+0xCB20..0xD8xx: set/add/subtract a character field by index, used by spells, shrines and events). Not decoded per spell.
### 14.3 Combat spells against monsters (code) — `OV4+0x13282`, mode != 0
Area modes (`A4+0x332A == 1`) loop over the party; otherwise a magic-resistance check first: if `Magi[id]` (`u8 A4-0x590A`) is non-zero, `rand(1, casterLevel + 100) < Magi[id]` resists the spell completely (`OV4+0x133D0..0x1342C`). The spell kind `A4+0x332E` then selects damage and mode through a jump table at `OV4+0x136AA` (kinds 7..16; lists of affected monster ids at `A4-0x3C6A/-0x3C5A/-0x3C55/-0x3C48/-0x3C3B/-0x3C23/-0x3C0D`, exported in the table JSON; effects include fixed damage 0x19, "monster's own HP" (kill), half HP, and a status word set from `A4+0x332E` through `OV4+0x82B0`). The per-kind numbers are **open** (`mm3-rules-spells`).

## 15. Training and world
- **Training hall (`OV5+0x1D90`..`0x2030`)**: the level-up needs `R+0x88CA(char) == 0` (harness), the cast-gate condition check (`OV4+0xB840`, so asleep/paralysed/unconscious/dead/stone/eradicated members are refused), and `R+0x8964(0, 10*level^2, 0)` paying gold from the party pool `u32 A4-0x1308` (harness; `(1, c, f)` pays gems from `A4-0x1304`/bank `A4-0x130C`, `(2, c, 0)` food `u16 A4-0x1318`; the bank pool `A4-0x1310` when the flag is set). Then (code): `+0x23` (level) increments, the experience is rewritten and `HP = R+0xAD56`, `SP = R+0xAC46`.
- **Experience** (harness): `R+0x88FC` (6.x) is the **total-XP equivalent** `T = XP(+0x12C) + classXp << (L-2)` (`L = 1`: `T = XP`; `L >= 12`: `(L-11)*0xFA000 + classXp << 10`); `OV4+0xB7EC` is the XP needed to leave level `L`: `classXp << (L-1)` for `L < 12`, else `(L-11)*0xFA000 + (classXp << 10)`; `R+0x88CA = max(0, B7EC - T)`; the level-up rewrites `XP' = T - B7EC(L)` (code), so `T` is conserved.
- **Open** (`mm3-rules-world`): clock/ageing/food consumption, doors and traps, skills, character creation, shop prices, rest.

## 16. Tables for the remake
`npx tsx tools/mm3/rules-tables.ts` writes `public/assets/mm3/amiga/data/rules-tables.json` (gitignored like all assets): 60 tables with `a4` displacement, width, role and values (rules tables, 22 monster tables, the combat-spell monster lists), the 77 spells with SP and gem cost, the three trailing name strings (`None Ready`, `None`, `Fountain Head`) and a few constants. `tools/mm3/__tests__/rules-tables.test.ts` checks every exported byte against the bytes the verified routines read (> 5,000 matched bytes). Class names are **hyp**.

## 17. Pass 3 — spells, combat engine, round loop, clock (harness unless stated)

Harness: `tools/mm3/rules_oracle/rules3.py`, port `tools/mm3/rules3.ts`, tests `tools/mm3/__tests__/rules3.test.ts`. UI leaves (cues, redraw, key reads, number prompts, animations, walk tests) are logging stubs with scripted answers; everything else is the real game code.

### 17.1 Cast command `OV8+0x252E(d7)` (harness, 6,000 vectors, every ported spell exercised)
`d7 != 0` is the pre-chosen path used by the battle driver. Caster = `char[order[A4-0x3309]]`, spell = `+0x7B`. The mode `A4-0x104A` is saved, set to 3, `A4-0x32E0` cleared, the cost paid (14.1, `OV8+0x534`), then on success the caster pointer goes to `A4+0x3270`, the mode is restored and the handler runs; spells `>= 0x4D` do nothing. **In battle (previous mode 2) the spells 17, 23, 33, 41, 45, 50, 53, 61 are refused with a refund** (the world spells). Returns 1 = cast. Pickers: `OV8+0x2E4` (member: keys `0xC9..0xD0` = member `key-0xC9` if below the party count `A4-0x1672`; `0x1B` cancels and refunds), `OV8+0x18C` (element menu: `0..3` or `F/E/C/A` -> 2..5; ESC cancels with refund). Heal helper `OV8+0x8C(char, amt)`: nothing when the worst condition is 0xD..0xF; HP += amt clamped to max only when HP <= max; HP > 0 clears `+0x11F`.
Handler groups (all in `HANDLERS`, `rules3.ts`): buff flags (`+0x102` Blessed, `+0x103` Power Shield, `+0x104` Holy Bonus, `+0x105` Heroism); condition cures (suppress poison/disease: counter < 4 -> 1 else -3); healers (Cure Wounds family with `rand(.)*level` amounts, Moon Ray heals everybody `rand(1,30)`); Raise Dead / Resurrect / Half for Me / Divine Intervention; Protection from Elements (`2*level+5`, cap 200, into the element timer `A4-0x1322..`); the combat table (17.2); the map-gated **world spells**: permission byte `A4-0xDE + map(A4+0xDB9)*0x340 + 0x30E..0x31A` (0x314 Teleport, 0x315 Lloyd's Beacon, 0x316 Time Distortion, 0x317 Super Shelter, 0x318 Town Portal, 0x319 Nature's Gate, 0x31A Etherealize); Teleport is blocked iff the walk answer equals `(A4-0x3305 ? 0 : 0x1111)` (argument `0x70` or `0x7777`). Spells 4, 55, 57, 66 hand over to the item overlay `OV7+0xF1C(char, 3/4/5/6)` (logged, internals open). Not ported: 24 Identify Monster and 37 Detect Monster (display lists). Evidence: every other spell has at least one successful cast in the committed subset; null controls: heals off, no refund on cancel, combat area off by one, no battle refusal.

### 17.2 Combat spell table and engine `OV4+0xE6EA` (harness, 600 vectors)
Table `COMBAT_SPELLS` in `rules3.ts` holds (damage, kind, area, cue, animation) per spell: damage is a constant, `rand(a,b) * level`, `level * k` or fixed; area 0 = first group head only, 1 = front-rank groups, 2 = all ranks. Kinds: 0 physical, 2 fire, 3 electricity, 4 cold, 5 acid, 6 energy, 7 sleep, 8 immobilize, 9 feeble mind, 0xA paralyse, 0xB finger of death, 0xC holy word, 0xD mass distortion, 0xE turn undead, 0xF disintegrate, 0x10 silence. Spells 49 and 68 read cue/animation from the tables at `A4-0x3D1B` / `A4-0x3D17` indexed by kind; spell 63 picks `kind = rand(0,6)` with damage 0x50. The engine walks the visible ranks (`A4+0x1F73/-0x1BA/-0x1B9` with `A4+0x3264/3259/3252`, `3261/3258/3251`, `325E/3255/3250`); ranks 2..4 are reached only while the animation resource `A4+0xDCA` is non-zero; the arrow form (animation 0xB) needs a shooter. Null controls: no ranks behind the first, stop after the first group.

### 17.3 Spell against a monster `OV4+0x13282`, mode != 0 (harness, 3,000 vectors)
Arrow form when `A4+0x332A == 1`; otherwise a **magic-resistance roll `rand(1, casterLevel + 100) < Magi[id]` cancels the spell**; a fixed damage `A4+0x3330` is applied as is; with `3330 == 0` the kind lists at `A4-0x3C5A`, `-0x3C55`, `-0x3C48`, `-0x3C3B`, `-0x3C23`, `-0x3C6A`, `-0x3C0D` select the effect: status kinds set the monster's status word unless the monster save `OV4+0x82B0` succeeds; finger of death kills (HP, mode 2); Holy Word takes max HP from the HP table (mode 2); Turn Undead deals 25; Mass Distortion halves HP (min 1); Disintegrate uses the HP table and above 0x96 becomes 0x32 with kind 6. The result goes to `OV4+0x136E2` (section 12) then `OV4+0x1307C` (11.1). Null controls: no magic resistance roll, monsters never save.

### 17.4 Round loop and encounters (harness for the loop, code for the rest)
- **Harness (3,000 each, roundloop 1,227):** `R+0xC7F8` wipe test sets `A4-0x3307` to 1 only when every member is in a condition 0xB..0xF (asleep 8 and the confusion types 9, 0xA still count as alive); `R+0x12150` (round over); `R+0x12276` (all down: every member asleep or 0xB..0xF; 9 and 0xA can still be commanded); `R+0x12206` compaction of the party order table with the done flags; `R+0x11FA0` itself with `R+0xC166(actor)` and the monster turn `R+0xA1DC(0)` as logged stubs and the real turn-order builder (11.1). Behaviour: no groups or no party -> mode 1; mark the previous actor done, advance `A4-0x3308` modulo (party size + groups), take `A4-0x3309 = order[...]`; if the round is over and every member is down, rebuild the order, reset both indices to 0xFF and clear the 12 done flags; downed members lose their turn; a monster actor calls the monster turn and a wiped party ends the battle. Random inconsistent states can make the game's own loop spin forever (vectors skip those). Null controls: wiped party does not stop, downed members not skipped, plus constant/absent results for each helper.
- **Code:** monsters come from the map file through the loader `OV4+0x14348(map)`: records x, y, a type byte (`>> 2` plus 0x28, else the default table `A4-0x3E9B[(map == 0x68 ? 0x40 : map)*3 + flags]`) and facing; HP from the table `A4-0x6120`; a timer `rand(0, A4-0x4210[type])`; at most 0xAA monsters (count `A4+0x1F72`; arrays `A4+0xF42` x, `A4+0xDEE` y, `A4+0x173A` id, `A4+0x188E` status, `A4+0x1492` HP). **Groups are positional, not size-based:** the visible-group builder (`OV4+0x84B8..0x92BE`) makes the group heads from the monsters in the 3 x 4 squares ahead, so "group size" is however many map monsters stand on those squares. The list `A4+0x1F4E[36]` filled by `R+0xC51x` registers monsters with line of sight (`R+0xC3EA`) for the opening volley (10.4): **ranged attacks, not surprise**. Mode 5 is set at `R+0xFF72` (rest) and mode 2 at `R+0x11506` (battle start).
- **Absent (searched):** no routine for surprise, flee, morale, monster spell casting, call-for-help or reinforcements was found in the monster turn, the round loop or the start code, and the executable holds no message string for surprise/flee/bribe/surrender/reinforce. The player's own run/flee command is not located. Status: **absent as far as searched**, not proven absent in code that is reached only through data.

### 17.5 World clock (harness: clock 2,000, interest 1,000, time passing 2,000)
`OV4+0xFE5C(minutes)`: `A4-0x131A` (u16) accumulates minutes; every 0x5A0 (1,440) a day passes (`A4-0x1327`, u8); **100 days make a year** (`A4-0x1326`, u16) and then the flags `0x6F..0x75` of the set at `A4-0x12FC` are cleared through `R+0xC8D2`; on a day change with `day % 10 == 1` (or more than a day added) the world refreshes (`R+0xC1E6`) and the banks earn **1 % interest** (`OV4+0xC9D4`: gold u32 `A4-0x1310`, gems u32 `A4-0x130C`, unsigned `x/100`); a day/night redraw happens at minute 0x12C. `OV4+0x10386(minutes)`: when the 480-minute bucket (`/0x1E0`) of the accumulator changes, every member ages one tick: a living member with any attribute at 0 dies (`+0x120 = 1`); `+0x114` counts to 10 then sets `+0x11C`; `+0x116` / `+0x117` double each tick, with a 1-in-10 chance of a save (`OV4+0x82DC(char, 3|4)`) that clears them; `+0x118`, `+0x119` (>10 -> clear, `+0x114 = 1`), the dead/stone/eradicated counters `+0x120..0x122` (++, wrap to 0xFF), `+0x11C` (mod 4); `+0x11D/+0x11B/+0x11E/+0x115` clear, `+0x115` takes `+0x11A`. After the clock, `+0x11D` counts down on a 1-in-3 chance (save clears it) and `+0x11E` on 1-in-5; finally `OV4+0x10346` (night?) and the day/night state (`min >= 0x12C && min < 0x4EC`) differing from `A4+0x715E` triggers `OV4+0xBFB2(map)`. Null controls: no 100-day year, no interest, gold-only interest, no ageing tick, no countdowns.

### 17.6 Rest `R+0xFEA6` (code)
Pre-check: any member with any of the seven attributes at 0 -> prompt "Some Chars may die. Rest anyway?" (no aborts). Every member falls asleep (`+0x11B = 1`), mode 5; ten ticks of the encounter check `OV4+0x8EC` (mode back to 1 = interrupted, abort), then time passes (`0x17C`, or `0x1D6` when `A4-0x3305` is 0, or `0x1E0` from mode 0xC). Per member: asleep cleared; if the party food `u16 A4-0x1318` is non-zero and the member is not in 0xD..0xF, **food -1**, buffs `+0x102..0x105` and `+0x11F` clear, HP (`R+0xAD56`) and SP (`R+0xAC46`) are restored; otherwise "no food" is flagged. Message "Hit Pts and Spell Pts restored." (Harnessed in 18.1.)

### 17.7 Located but not derived
Door unlock text ("Unlock Door" `OV4+0xC36D`, "picks the lock" `OV4+0xE607`, "unable to pick" `OV4+0xE634`), skill names (root `0xF103`), shop "Sell/Buy %s for %lu gold?" (`OV7+0x4D10` / `0x4D95`), the TRAPDOOR text (root `0xF46E`). Shop prices, skill checks, trap damage and character creation are **now derived** (18, 19); door bash does not exist (19.7).


## 18. Pass 4 - world rules, run command, loader (harness unless stated)

Harness `tools/mm3/rules_oracle/rules4.py`, port `tools/mm3/rules4.ts`, tests `__tests__/rules4.test.ts` (strict footprint parity, null control per unit; UI leaves logged stubs). `emu.call` gained `regs=`/`stops=` to start inside a routine (used for the level-up block).

### 18.1 Rest `R+0xFEA6` (harness, 3,000)
Refused ("Too dangerous to rest here!") when walk test `OV4+0x57C(x,y,4)` is non-zero or the map's rest byte `A4-0xDE + map*0x340 + 0x30E` is 0. A member with any attribute `< 1` prompts "Some Chars may die. Rest anyway?" (no ends the command). All fall asleep, mode 5; ten ticks of `OV4+0x108EC` (an interruption restores the mode and leaves sleepers asleep); mode 12 skips the ticks. Time `0x17C` min when `A4-0x3305 != 0`, else `0x1D6` (`0x1E0` from mode 12). Per member: wake; with food `u16 A4-0x1318 != 0` and worst condition outside 0xD..0xF: food -1, buffs `+0x102..0x105` and `+0x11F` cleared, HP/SP = maxima; food 0 flags "starving". Message `%d food consumed` + restored/starving text; then the wipe test. The per-step tick `OV4+0x108EC`: nothing if `A4-0x3307`; clock +1 min (+10 if `A4-0x3305`), rebuild the monster view `R+0x98CA` if `A4-0x32E0`, set it to 3.

### 18.2 Item price `OV7+0x3CC(char, slot, mode, flags)` (harness, 3,000; text `OV7+0x7E0`, 1,500)
Ids 0..0x49, 0x4B (2,000), 0x52 (1,000) are priced, others 0. Base `u16 A4-0x293A[id]`, scaled by the `+0xB6` kind (1: /10, 2: /4, 3: /2, 4: x3/4, else `* s8 A4-0x299B[kind]`); enchantment terms x100: `u8 A4-0x2A05[+0xA3]`, `s8 A4-0x2984[+0xC9]`, `u16 A4-0x26A4[+0xEF]`. Modes 1/2 return `sum / u8 A4-0x3C95[flags & 0x7F]` (sell caller passes `0x80 | (+0x2F == 0)`: the divisor table gives 1 or 2); broken/cursed (`+0x90 & 0xC0`) with the sell flag is worth 0; modes 3..6 return charges `+0x90 & 0x3F`; mode 0 is 0; mode >= 7 returns an uninitialised local (not modelled). Code-read: Sell needs id < 0x46 and no bit 6 in `+0x90` ("We have no need of this %s!"), confirms "Sell %s for %lu gold?", then adds the price to gold `A4-0x1308` and clears the slot (`OV4+0xF08A`, `0xEFBA`); Buy confirms, pays `R+0x8964(0, price, 0)` and copies the six item bytes to the buyer; repair is `R+0x8964(0, price, 0)` then clears bit 7 of `+0x90`.

### 18.3 Training (harness)
`OV5+0x1C70` returns the XP shortfall while `level < cap` (`u8 A4-0x3AFB + currentMap`, a **per-hall level cap**), 1 when the cap is reached, 0 = may train (offer text with `10*level^2` gold). The level-up block `OV5+0x1EEE`: refused when the shortfall is non-zero, the cast gate blocks, or the gold payment fails; else `XP' = XP - (B7EC(L) - (R+0x88FC - XP))`, level+1, first level-up of each member per visit advances the clock one day (`0x5A0`), HP/SP to maxima.

### 18.4 Traps, thievery, locks
Trap damage `OV4+0xED8E(dmg, kind, target)` (harness, 3,000): kinds 0..7 select cue and element timer (`A4-0x1322/-0x1320/-0x131E/-0x131C` for kinds 2..5); non-zero kinds save with `OV4+0x82DC(char, kind)` repeatedly, each success halving; Power Shield `+0x103` subtracted; kind 7 kills (damage = HP, `+0x120 = 1`). Byte `A4+0x70E0` selects targets: 0 whole party, 1 the given member, 2 the first two members not in 0xC..0xF. **Quirk:** `82DC` with type >= 7 never loads its bonus and uses the caller's `D4` (the victim index) as the save value. Thievery `OV4+0xE65C` (harness): `2*level` + 15 (class 6) / 30 (class 5) + race (1,3: +10; 2: +5; 4: -10) + equipment bonus 10, 0 when `+0x27` is clear, floor 0. Code-read (`OV4+0xE16E`, caller `OV4+0xAED6`): picking a lock chooses a member (`OV4+0xC222`); `rand(1,4) == 1` triggers trap damage (`A4-0xDE+map*0x340+0x31E`, `rand(0,6)`); the pick fails when `thievery + rand(1,20) < byte map+0x312` ("unable to pick the lock"), success gives XP `level * difficulty * 10`.

### 18.5 Run, loader, absence search
**Run command `R+0x11ECC`** (harness, 2,000; battle command 4 and quick-action 3): `rand(1,100) < u8 A4-0xDE+map*0x340+0x307` removes that member from the battle (`A4-0xC81[actor] = 0xFF`, `A4+0x1F74 -= 1`, compaction, turn order rebuilt); when the battle ends the caller discards loot (`R+0x11792`). Command table at `R+0x116xx..0x119BE`: 0 quick action by `+0x7C` (`R+0x11D2C`: attack / cast / block / run), 1 cast, 2 shoot (`OV4+0x13282`), 3 use item (`OV7+0xF1C`), 4 run, 5 block (`R+0x11F28`: sets `A4+0x1F76[actor]`, the defending flag of 10), 6.. delay/order commands, 0xA.. target group. **Battles start automatically** when `OV4+0` finds monster groups in view (modes 1 and 5, `A4-0x33A9 == 0`); there is no random encounter roll. Map loader `OV4+0x14348(map)` (harness, 150): files `maze%02u.bin` (monster x,y,type+facing, terminator 0xFF, 5 resource bytes, 3-byte object records), `.evt`, `text%02u.maz`; type `(b>>2)+0x28` or the per-map default `A4-0x3E9B[map*3+facing]`; start timer `rand(0, A4-0x4210[type])`; HP `A4-0x6120[type]`. Not modelled: > 0xAA monsters, > 0x50 objects, state save of the previous map.
**Absence search:** executable strings (all hunks), the DATA hunk and the decompressed `.cc` text assets contain no surprise/flee/bribe/morale/surrender/reinforce message (hits are lore text only); the only `mode := 1` writers are the battle driver, monster turn, encounter start and loader; no monster routine does anything but `R+0xA1DC`. Status: **absent as far as searched**, not proven (data-driven code reached only through computed jumps was not enumerated). Monster summon/call-for-help/reinforcement: none found.

> **Correction (2026-11-26, pass 4):** 17.4 and TODO said "the player's own run/flee command is not located" and 10.4 hinted flee was absent: the **party** run command exists (18.5); only monster-side flee/morale remain unfound. 17.6 said rest uses `0x1D6` "when `A4-0x3305` is 0": confirmed, and `0x17C` when set. The `A4-0x33A9` flag is the opening-volley gate, not a surprise flag.

## 19. Pass 5 - creation, events, shops, composed units (harness unless stated)

Harness `tools/mm3/rules_oracle/rules5.py`, port `tools/mm3/rules5.ts`, tests `__tests__/rules5.test.ts`. Mid-function entry (`emu.call(regs=, stops=)`) is used for the item command; UI leaves are logged stubs.

### 19.1 Character creation (overlay 6, 6,020 B; `OV6+0x48C`, `0x5FE`, `0x1A0`)
The creation screen (`OV6+0xA1C`, exported through the jump table) is mostly UI. The roster is 20 portrait slots; a free slot fixes race and sex (**race = slot / 4, sex = slot & 1**, code-read at `OV6+0xBDA..0xC1C`).
- **Roll `OV6+0x5FE(stats[7], flags[10])`** (harness, 1,500; null controls: two passes, divisor 9): clear seven attribute bytes (Might, Intellect, Personality, Endurance, Speed, Accuracy, Luck); **three passes over the seven, each adding `rand(10, 0x4F) / 10`** (1..7 per pass, 8 through the `hi+1` overshoot) - totals 3..21 per attribute (24 at the extreme); then the class flags. There is **no race, sex or class adjustment** of the rolled attributes anywhere in creation. The player can swap two attributes (`OV6+0x0`, UI) and re-roll.
- **Class requirements `OV6+0x48C`** (harness, 1,500; null control: unsigned compare): class `k` is offered when every attribute minimum holds (signed byte compares): Knight Might >= 15; Paladin Might, Personality, Endurance >= 13; Archer Intellect, Accuracy >= 13; Cleric Personality >= 13; Sorcerer Intellect >= 13; Robber Luck >= 13; Ninja Speed, Accuracy >= 13; Barbarian Endurance >= 15; Druid Intellect, Personality >= 15; Ranger Intellect, Personality, Endurance, Speed >= 12.
- **Build `OV6+0x1A0(class, race, align, sex, stats*, record*)`** (harness, 1,500; null controls: no class skill, no max HP/SP, no race resistances). Class or alignment `0xFF` -> "Select a Class and Alignment before saving.", return 0; empty name (prompt `R+0xB5CE`, 10 chars) -> 0. Else the 0x130 record is zeroed and: name, `+0x124` = u8 `A4-0x1661`, `+0x10` sex, `+0x11` race, `+0x12` alignment, `+0x13` class, attributes `+0x14,16,..,20` (current; the temporary bytes `+0x15..` stay 0), **level `+0x23` = 1**, the six race resistance bytes `+0x111,+0x107,+0x10B,+0x109,+0x10F,+0x10D` from the 5-entry tables `A4-0x260C,-0x2607,-0x2602,-0x25FD,-0x25F8,-0x25F3` (per-race byte tables, indexed 0..4 = Human, Elf, Gnome, Dwarf, H-Orc; the first one is 7/5/20/0/0, the second 7/0/2/5/10), birth year `+0x12A` = year - 18, `+0x25` = u8 `A4-0x1327` (day), spell flags by class (Cleric, Sorcerer, Druid: `+0x7A` = 1 and the four school flags `+0x53..+0x56` = 1, `+0x7B` = 0; Paladin, Archer, Ranger: `+0x53`, `+0x7A` = 1, `+0x7B` = 0; the rest `+0x7B` = 0xFF = no spells), skill flags `+0x27 + A4-0x3AF5[class]` (Robber and Ninja get index 0 = the thievery byte of 18.4; Knight 1, Paladin 5, Sorcerer 4, Druid 6, Ranger 0xB), `+0x27 + A4-0x3AEB[race]` (Human 14, Gnome 16, Dwarf 17), `+0x53 + A4-0x3AE6[class]`, then **starting HP `+0x126` = `R+0xAD56`** and **SP `+0x128` = `R+0xAC46`** (the verified level-1 maxima).
- **Not found:** starting gold, gems or food - the record has no gold field and creation touches no party pool; the new-game initial state is not located (open).

### 19.2 Map event executor `OV4+0xE16E(code0, p0, code1, p1, code2, p2, extra)` (harness, 2,500; null controls: no thievery term, no XP)
Called by the square-action processor `OV4+0x9B86` (`OV4+0xAED6`) with up to three action records. **Lock gate:** object index `A4-0x1044` != 0 and `A4+0x70E2 == 0`; the object's kind (word `A4-0x1046 + 12*i`) 4, 0xC, 0x12, 0x14, 0x17, 0x21, 0x26, 0x28 is a lock (cue 0x14, 0x2A, 0x2A, 0x14, 0x14, 0x2B, 0x14, 0x2B), any other kind skips the gate. A lock bumps `+0x70E2`, sets the object word `A4-0x1048 + 12*i` to 1 and, unless kind 0x14, asks which member picks (`OV4+0xC222`; cancel -> `+0x70E2 = 0xFF`, return 1). `rand(1,4) == 1` springs the trap `OV4+0xED8E(map byte +0x31E, rand(0,6), member)`. The pick succeeds when `thievery(member) + rand(1,20) >= map byte +0x312` (18.4): mode 7, "%s picks the lock!", the member gains **`10 * level * difficulty` XP**. Failure: "%s was unable to pick the lock!", `+0x70E2 = 0xFF`, return 1. **Actions** (code, param): 0x15 append item id (param byte) to the reward list (`+0x709B` count, cap 10; arrays `+0x70A4/AE/B8/C2/CC/D6` = the six item bytes), 0x22 gold += param (u32 `+0x70A0`), 0x23 gems += param (u32 `+0x709C`), 0x42 generate an item of grade `param` with `R+0xB83A` into `A4-0x2F8` and append it, anything else runs the script executor `OV4+0xCB20`; a non-zero result returns 1, and after a 0x43 action a zero result returns 0. **Quirk (kept):** the count byte is re-read before every array write; a count above 0x7F (negative) makes the array writes land in front of the arrays, even on the count itself. **No door bash exists** (19.7).

### 19.3 Shop flows (OV7 item command `OV7+0x3FE2`, venue entries; harness 3,500; null controls: sell flag, broken bit, charge cap)
`c` = character, `slot` = backpack slot, `mode` = price mode (the command's `d7`). Item bytes per slot: `+0x90` (bit 6 cursed/sticky, bit 7 broken, 0x3F charges), `+0xA3`, `+0xB6`, `+0xC9`, `+0xDC` id, `+0xEF`.
- **Sell (`0x4506`)**: id < 0x46 and not bit 6 -> price `OV7+0x3CC(mode, 0x80 | (+0x2F == 0))` (18.2), "Sell %s for %lu gold?", yes -> remove the item, **gold `A4-0x1308` += price**; else "We have no need of this %s!".
- **Repair (`0x45C4`)**: needs bit 7 ("That item is not broken!"); price text `OV7+0x7E0` (sel 0, flags `$C(a5)`), yes and `R+0x8964(0, price, 0)` pays -> bit 7 cleared. **Identify (`0x462A`)**: same with sel 1; paid -> `OV7+0x4E08` builds the "Identify Item" class list.
- **Buy (`0x46EA`)**: into the character `u32 A4+0x3270`; its last slot must be empty (`+0xED`, else "%s's backpack is full."); price mode d7 flags 0; yes and paid -> the six item bytes are copied to the buyer's slot 17, removed from the seller.
- **Discard (`0x4408`)**: refused for the 16 "necessary" ids `A4-0x55CE[16]` and for bit 6; else "Permanently discard %s?" (mode 8 returns 2).

### 19.4 Item-command spells (same unit, harness)
Spell handlers 4, 55, 57, 66 call `OV7+0xF1C(char, mode)`; the mode is the item command's. **Mode 4 Recharge (`0x47F6`)**: ids <= 0x47 with a non-zero `+0xEF` byte gain `rand(1,6)` charges (`+0x90 & 0x3F`, saturating at 0x3F with bits 6/7 kept), cue 0x14; otherwise "Not Rechargeable", cue 0x15. **Mode 5 Duplication (`0x48A8`)**: needs an empty last slot ("Backpack Full"); refuses ("Item too Powerful", cue 0x15) when `+0xC9` is in {9,10,17,18,25,26,33,34,39,40,45,46,50,51,56,57,61,62,71,72}, `+0xA3` in {7,8,14,15,19,20,24,25,32,33,36}, `+0xB6 > 0x11`, `+0xEF > 0x37` or id > 0x48; else the six bytes are copied to slot 17 with the charge bits cleared (`+0x90 & 0xC0`), cue 0x14. **Mode 6 Enchant Item (`0x4A7E`)** (harness, 2,000; null control: no cap): only an item with no enchantment bytes (`+0xA3/B6/C9/EF` all 0) and id <= 0x47 ("Not Enchantable", cue 0x15); the item is regenerated by the real generator `R+0xB83A(grade, record, slot)` with **grade = rand(1, casterLevel/10 + 1) capped at 5** (caster = `u32 A4+0x3270`), the id is restored, cue 0x14. Mode 3 Detect Magic changes no state (display).

### 19.5 Damage to a monster with the real item generator (harness, 3,000; null control: generator skipped)
`OV4+0x136E2` now runs with `R+0xB83A` real: the loot roll, the generator's RNG draws and the six item bytes written to `A4-0x2F8` match the game byte for byte through `rules2.ts` `generateItem` (pass 2 had a fixed-pattern stub).

### 19.6 Encounter-start volley and weapon breaking (harness)
**`R+0xC5FA`** (2,500; null controls: no wipe test, no mode restore, always identity order): picture class = `A4-0x53C8[A4-0x5D42[id]]` of the first listed monster whose class is not 0xC (0xC = the shared picture `u32 A4-0x1676`); the resource is cached in `A4+0xDCA/+0xC22` while `A4+0x21F8` is unchanged; cue `A4-0x53C1[type]`; the redraw loop; party order reset to the identity unless mode 2; one `R+0xA1DC(id)` per listed monster; flags `A4-0x33A9/-0x33AA` cleared; wiped test; mode 5 -> 1 when any member is awake and able (see the correction in 8). **`R+0x122DE(char)`** (1,000): every slot with id < 0x1E and a non-zero equipped byte `+0x7D` gets bit 7 (broken) set - the reaction when the monster id 0x19 is hit.

### 19.7 Search for absent mechanisms, and what stays unexplained
**Method.** A linear scan of all nine code hunks (every word-aligned opcode, independent of control flow, so code reached only through computed jumps and jump tables is included) for any `d16(A4)`, `lea d16(A4)` or `pea d16(A4)` whose displacement falls in the monster slot arrays: ids `A4+0x173A`, status `A4+0x188E`, HP `A4+0x1492`. Any monster behaviour (flee, morale, summon, spell, reinforcement) must read or write these arrays, so the census is closed for direct references (it cannot see an access through a pointer to the array, which the compiler does not emit for these globals). The scan returns 20 hit regions, two of them false positives (OV5 `0xAC` and OV8 `0x2486`: a single hit each, on the displacement word of a `jsr -N(A4)`, not an instruction start), so **18 real regions**: root `R+0x9754` (visible-group builder), `R+0xA1DC` (monster turn), `R+0x11502` (battle start and command dispatch; `R+0x11506` sets mode 2), `R+0x11F42` (an HP-at-maximum test of a monster slot); OV4 `0x3314` and `0x50B2` (**animation timers**: `A4+0x1096[i]` restarts at `rand(0, A4-0x4210[type])`, display only), `0x9B86` (square-action processor; contains an **event action that resets a monster slot** - status 0, timer, HP `A4-0x6120[type]` - at `0xAA9A..0xAB50`), `0x108EC`, `0x11754`, `0x11FF2`, `0x126E2` (**display-list builders** of the monster view), `0x12C38` (party hit), `0x1307C` (initiative), `0x13B36` (**slot creation**: writes the id, `rand(0, A4-0x4210[type])` timer and default type tables `A4-0x3DCE`/`-0x3E9B` for a new monster slot - part of the map loader), `0x13E14` and `0x14AB4` (loader and a slot loop after it); OV5 `0x27C8` (**The Arena**: monsters from `%s.mon` files); OV8 `0xCB0` (spell 24 display). None is a monster flee, morale, summon or spell routine. **Result: absent by this census, still not a proof** - unclassified: the exact opcode of the event monster-reset, the Arena picker, `OV4+0x14AB4`'s loop.
**Spells 24 (Identify Monster, `OV8+0xCB0`) and 37 (Detect Monster, `OV8+0x140A`)** are display screens: they read monster tables/positions and draw through the text/window buffers (`A4-0x1A86`, `A4+0x21FE`); no rules content. **Door bash:** an earlier string search found none and called it absent; it is the panel's Bash button (45.16).

### 19.8 Blocked / not derived
Starting party gold/food (20.2: BSS zero, file-borne, blocked); (skills: see 20.1); the item-picker screen `OV7+0xF1C` and the player-command dispatcher are UI-bound (the rule effects are entered directly, 19.3/19.4); the Arena and the event monster-reset opcode are located only.



## 20. Pass 6 (2026-11-26) - skills, starting state, the absent list from the footprint side

### 20.1 The party skill check `OV4+0x102B6(k)` (jump-table stub `OV4_2B6`; harness, 3,000 vectors, `rules6.py` / `rules6.ts partySkill` / `__tests__/rules6.test.ts`; null controls: all-skills as any, two-skills as any)
The skill bytes are `+0x27+k` of the character record (18 skills, k = 0..17; the Skills screen `OV7+0x3294` lists them and `OV7+0x9E8` counts them: display). **Every skill other than thievery is a *party-level* test**: `partySkill(k)` scans party slots `0..size-1` directly (character index, not the order table), counts members whose byte is non-zero, and answers by the skill's group rule, fixed by a jump table at `OV4+0x10302`:
- **any member** (returns 1 at the first one): 0, 1, 2, 3, 4, 6, 7, 8, 12, 13, 15, 16, 17;
- **two members** (returns 1 when the running count is exactly 2): **9, 10, 11**;
- **every member** (returns 1 when the count equals the party size at that member): **5, 14**;
- `k >= 0x12`: never (the member byte is still read first, as `movea.w` sign-extends `k`).
Callers (code, from the listings): `k = 6` (root `+0x8716`, `+0x9D6A`, `+0x1017E`, `+0x1067E`, `+0x10BC4`) selects the facing indicator in the HUD display list (`0xF + facing`, else the "unknown" icon `0xE`); `k = 0x10` (root `+0x87A4`, only when `A4+0xD3E`) and `k = 0x11` (`+0x87FA`, only when `A4-0x330B`) draw the animated Spot-Secret-Door and Danger-Sense indicators; `k = 4` (root `+0xC940`) gates a display feature (Cartographer, **hyp**: automap); **`k = 0xE`, `9`, `0xB`** (OV4 `+0x789A`, `+0x7946`, `+0x7958`) are the **movement gate** of the party step: the terrain code of the target square (walk test `OV4+0x3DA(x, y)`, jump table at `OV4+0x7966`, 12 terrain codes) lets the party onto the three terrain classes whose branches are guarded by the skill - the Swimmer branch (every member needs it), the Mountaineer branch (two members) and the Path Finder branch (two members); which terrain code is water / mountain / forest-like is **hyp** (names inferred from the skill, not from a string); otherwise the step is refused with cue 9 (`R+0x971C(9)`). The skills 1, 2, 3, 7, 8, 12, 13, 15 and 5 have **no consumer** other than the group count (code; their effect, if any, is through the event engine `OV4+0xCB20`, section 20.3). Thievery (0) keeps its own harnessed roll (18.4).
> **Correction (2026-11-26):** 19.8 and the TODO said "no consumer found beyond creation flags" for the other skills. The consumer is this one routine, called from 11 places; its group rule differs per skill (the earlier census looked for per-skill reads, which do not exist).

### 20.2 New-game starting gold / gems / food (code; still **open** as a value)
The three party pools are the globals `u32 A4-0x1308` (gold), `u32 A4-0x1304` (gems), `u16 A4-0x1318` (food); they lie in the **BSS tail** of the DATA hunk (DATA offsets `0x6CF6/0x6CFA/0x6CE6`, beyond the 25,156 stored bytes), i.e. **0 at program start**. A sweep of all nine code hunks for any instruction that writes an immediate or a clear to those displacements finds none (`move.l #imm`, `move.w #imm`, `clr`), and the only writers are: the shops / bank / training payments (harnessed, 15, 19.3), the kill rewards (12), the event stat engine (`OV4+0xD940/0xD948/0xDA30`, 20.3) and the pool edit of OV8 (`OV8+0x5A2/0x5FC`). The save-game and roster files (`MM3-GAMES:save%02d.mm3`, the roster file, `OV3+0x75A` load screen, `OV3+0x1560` save) are read into the global block wholesale, so a *new* party's pools are either 0 or come from a file the retail corpus does not contain (the installer writes `MM3-GAMES:`). **Blocked** on that file; smallest next step: one fresh-game memory snapshot (or the installer's `MM3-GAMES` directory) read at `A4-0x1308/-0x1304/-0x1318`. Not guessed.

> **Correction (2026-12-26):** the new-game pools are not missing from the corpus. `global.cc` holds the current-game
> directory `mm3.cur` as one of its entries (section 21.4); its `maze.pty` is the party block `A4-0x1672`, gold, gems
> and food included. The values are read from the user's file and are not written here.

### 20.3 The event stat engine `OV4+0xCB20(id, value, id2, value2, who)` (located, not harnessed)
A two-phase routine (about 5.5 KB, up to `OV4+0xE16E`): phase 1 jump table `OV4+0xD02E` (95 ids) takes `value` **away** (HP `+0x128`, the 1-byte stats `+0x22/+0x24/+0x26`, a skill `+0x27+n` / resist `+0x39+n` cleared, gold `+0x12C`, the word `A4-0x131C` ...), phase 2 table `OV4+0xD766` (indexed by `id2`) **gives or sets** `value2` (the same fields; sets use `move.b d4,...` = `+0x10..+0x13`, adds on `+0x126/+0x128/+0x22/+0x24/+0x26`, the pools `A4-0x1308/-0x1304/-0x1318` at `+0xD940/+0xD948/+0xDA30`). It is the effect side of the map-event "trade" opcodes; the lock/reward part is harnessed (19.2). Not ported: ~190 handlers, none with rules beyond the field arithmetic shown.

### 20.4 The absent list, from the footprint side (harness-derived audit, `tools/mm3/rules_oracle/audit_monster_reads.py`)
19.7's census is static and closed for direct references. This audit is the **dynamic complement**: every vector records the exact bytes the real routine read before writing, so the union over a unit's vectors is the set of monster-side state that unit can depend on at all. Over the full sets (about 143,000 vectors):
- the **whole turn pipeline** - the monster's turn `R+0xA1DC` (3,000 vectors over all 90 ids), the round loop `R+0x11FA0` (1,227 reading vectors, 2,500 total), the encounter volley `R+0xC5FA`, the run command, turn order `OV4+0x1307C` and the attack `R+0x9E02` - **never reads a monster's current HP** (`A4+0x1492`: read only by damage-to-monster `mondmg`/`mondmgfull` and spell-vs-monster `spellhit`), so no HP-threshold flee, morale or surrender decision can exist inside it; its monster reads are the id and status words (`A4+0x173A`, `A4+0x188E`) and the tables `Spd`, `AttP`, `NumA`, `HitB`, `DmgN/S/T`, `Spec`;
- **`MonRang` is read by no harnessed routine** (the doc's single position-routine reader `R+0x9754` is not in a unit); **`MonMagi` is a magic *resistance*** (read by `element`, `mondmg*`, `spellhit`), not a monster spell set - so the only monster "spell-like" content is the special-attack type `MonSpec` (the 16 effects of 5.3) and `AttP`/`DmgT`;
- the ranged-attack list `A4+0x1F4E` is read only by the volley;
- a surprise decision would have to read something before the volley's first monster turn; the volley reads the list, `DmgT`, the picture class and the party order only.
Together with the static census (no other code references the slot arrays) this closes the *absent* items for the pipeline as exercised: **monster-side surprise, flee/morale, monster spells and call-for-help are absent from every harnessed path and from every code reference to the slot arrays** (still not a proof for code that reaches the arrays through a computed pointer, which this compiler does not emit for these globals). Door **bash** exists after all (45.16): that census followed the monster arrays, which it does not touch. Re-run: `python3 tools/mm3/rules_oracle/audit_monster_reads.py`.

### 20.5 What stays open, and the smallest next step
- **Starting gold/gems/food:** closed 2026-12-26 (20.2 correction, 21.4).
- **Event stat engine `OV4+0xCB20`** (20.3): ~190 field handlers in two jump tables (`0xD02E`, `0xD766`); a harness is straightforward (stub nothing but the prompt `0xC678` and the UI) but the TS port is a 190-case table; it adds field arithmetic only. Smallest step: harness the engine for the pool ids first (gold, gems, food, HP, conditions) and port those cases.
- **Party step terrain gate** (`OV4+0x7300..0x7A00`, 20.1): the gate uses the harnessed `partySkill`; the rest of the step (walk test `0x3DA`, the 12-way terrain jump table at `0x7966`) is not harnessed. Smallest step: harness the step function entry with the walk test stubbed per terrain code.
- **Arena `OV5+0x27C8`**: a file picker and menu (`%s.mon`), UI. **Event monster-reset** (`OV4+0xAA9A..0xAB50`): a handler inside the unharnessed square-action processor `0x9B86`; mid-function entry is the way (as MM2's Hall).
- **Spells 24 and 37:** display screens (19.7); not rules.

## 21. Main loop, walking and the indoor view (2026-12-26)

Harness: `rules_oracle/rules7.py`; ports `tools/mm3/walk.ts`, `view.ts`; tests `__tests__/walk.test.ts`
(strict footprint, null controls). Full sets: view 1,500, walk 6,000, map edges 3,000, block loader 600, start square
200; the user's maps 1..40, 1,920 views, draw list equal by hash. Views and walks are on made-up maps.

### 21.1 The loop (code)
The main loop is `OV4+0x722E`: key wait `0x72A8` (`R+0x6F46`), dispatch `0x7C52`, after the command `0x7D2E`: if
`A4-0x32E1` is set, the square's events (`OV4+0x9B86`, preceded by the edge crossing `0x98B4`), then `OV4+0x4AB4`.
Movement codes: `0xF0` turn left, `0xF1` right, `0xF2` forward, `0xF3` back, `0xF4` / `0xF5` strafe, `0x20` wait.
Facing 0 north (y+1), 1 south, 2 east (x+1), 3 west.

### 21.2 Walking (harness)
Turns set the facing and the events flag. A step tests one wall mask per facing and direction, runs the clock tick
and moves. A side is four bits: bit 3 blocks, the low three are the kind. Forward into a blocking side of kind 2 indoors is a **locked door**: a member is picked (`OV4+0xC222`; 0 for a party of
one), 1 in 4 a trap, then thievery + rand(1,20) against the block's byte `+0x311`; success gives level x difficulty x
10 experience and writes value 6 (open) on both sides. So a lock can be picked by walking into it (forcing it is
the Bash button, 45.16). Outdoors, blocked terrain classes are opened by party skills, swimming by skill 14; `A4-0x165D` bypasses.
One map (`A4+0x241` = 0x16) has two guarded halls that send the party back while their monsters live.
Coverage in the vectors: 23 opened locks, 8 failed, 7 nobody picked, 11 traps, 10 skill passes, 50 hall turn-backs.

### 21.3 View (harness for the list, code for the blit)
`OV4+0xAE0` samples 44 wall values ahead into flag bytes; `OV4+0x3314` and `0x2ACE` decide from them which sheet,
frame, position and flags go to the draw list at `A4+0x21FE`. The decisions are transcribed by
`rules_oracle/gen_view_tables.py` into `view-tables.ts`; the vectors reach 636 of 638 graph nodes and all 308 sample
values. Sheet slot `A4+0xC6A + 4(n-1)` holds `<series>wl<n>.vga`; the sky is `day.vga` / `night.vga` (day is minutes
`0x12C..0x4EB`). A list entry is x, y, flags, frame; a header is a negative word and a sheet pointer, 0 ends.
`R+0x2398` draws it (section 24). Not ported: monsters, objects, effects, the
outdoor composer `OV4+0x5068`.

### 21.4 The starting state (code)
`global.cc` entry with key `0x27E1` is a nested directory of 241 files, the game's `mm3.cur`: `maze<NN>.dat`
(832 bytes), `.bin`, `.evt`, `maze.pty` (918 bytes, loaded whole to `A4-0x1672`: party count, roster numbers
`-0x1670`, facing `-0x1668`, x, y, map, town, time, food, gold, gems), `maze.chr` (30 records of 304 bytes) and
`maze.nam` (`R+0x7F3E..0x7FBE`). Party slot *i* is the roster record named by the party block.


## 22. Square events (2026-12-26)

Method as before (`tools/mm3/rules_oracle/rules8.py`: every callee a logging stub with a scripted answer, all scripts, text, tables and party bytes made up; a service stub also sets the record count to 0 so the rescan ends). Ports: `tools/mm3/events.ts`, `stats.ts`; tests `__tests__/events.test.ts`.

### 22.1 Files and index (harness for the index, 40 vectors; code for the loading)
`maze<N>.evt` (mm3.cur) is a run of records `[size][x][y][side][line][opcode][params]`, `size` + 1 bytes long; `text<N>.maz` (global.cc) is NUL-separated strings; `N` is the party's map byte (the loader is called with map - 1 and adds one). `OV4+0x8158` builds the index at `A4+0x5C22` (10 bytes: x, y, side, line, data offset; filled with 0x80 first) and the string offsets at `A4+0x5B96` (70 words, entry 0 = 0; the index starts right behind them).

### 22.2 The runner `OV4+0x9B86` (harness, 3,000; null controls: no side test 1,065, parameters read unsigned 52, no call stack 115)
Lines of the party's square run in order: side 4 matches any facing; a handler may set the line (the scan then restarts from the top of the index). Parameter bytes are **signed**, except the bytes of a 2- or 4-byte value (field types 0x19/0x23 and 0x10/0x22). Opcodes: 1 / 0x20 message (0x20 puts the chosen member's name in), 2-4 sign, 5 speaker (`OV5+0x23B2`; yes/no when its second argument is 0, code), 6 sound, 7 / 0x1F teleport (0x1F then runs the new square; map 0 = the destination of the last typed word), 8-0x0A field test with jump, 0x0B move or toggle an object, 0x0C / 0x1C / 0x1D / 0x21 take and give, 0x0E use the square up, 0x0F choose a member, 0x10 place a monster, 0x11 service 0-8, 0x12 stop, 0x13 set a wall, 0x14 gated chest (`OV4+0xE16E`), 0x15 typed answer, 0x16 trap, 0x17 random jump, 0x18 change another line's opcode, 0x19 / 0x1A call and return, 0x1B set fields, 0x1E ending gate. On leaving: a spent object (kinds 4, 5, 12, 18, 20, 23, 33, 38, 40) is used up, a waiting reward goes to `OV4+0x13E14`, result 1 (after a service) restarts the scan.

### 22.3 Field routines (harness, 2,500 each; null controls differ)
One field number 0..0x63 for test `OV4+0xDBBA(field, value, mode >= / == / <=, member)`, take then give `OV4+0xCB20(field, value, field, value, member)` and set `OV4+0xD83E`. Quirks kept: the test compares whatever the caller held in D4 for fields it does not read; give of field 0x15 or 0x42 tests one member's slot on every pass of its loop.

### 22.4 What the engine answers (code)
`remake/squares.ts`. Wired: text windows, signs, yes/no, member and typed input (the command is replayed with the answer), fields, wall edits, teleports and map changes, traps, chests (`eventActions`), gold and gems rewards. Said to the player as missing: the services behind opcode 0x11, found items, pack changes, the ending. Typed answers are compared in memory with the line's strings or the 13 words at `A4-0x46EA` of the user's executable; none is stored or shown. A census run of every scripted record of the 66 maps (11,030 arrivals, yes answered at first then no) ended without an exception.

## 23. The loop around the map loader (2026-12-26)

The map loader (section 21, `rules4.ts` `loadMap`) now runs in the remake on every map change. Ported for it
(`tools/mm3/loop.ts`, `rules_oracle/rules9.py`, made-up state; each test has a null control):

| Routine | What it does | Grade |
|---|---|---|
| `OV4+0x14AB4`, after each command | a monster with a held state (`A4+0x188E`) clears it when `rand(1, type + 50) <= type` | harness, 600 |
| `OV4+0xB64A(keep)`, at dawn | ends 19 effect bytes of every member, five party timers and three party flags | harness, 400 |
| `OV4+0x10346` | the maps whose sky changes with the hour: 0-5, 0x18-0x1C, and above 0x28 except 0x69 and 0x6A | harness, all 256 |
| the start of `OV4+0x8460` | `A4-0x1044` = index + 1 of the object on the party's square (what a square's lock event names); objects with picture 0x15 or 0x38 start a sound | harness, 1,200 |

`OV4+0xC704` (also at dawn) walks the party for roster numbers 20 and up, the hirelings, and takes their pay (code; not
ported). `OV4+0xBFB2` loads the day or night sky (code). The rest of `OV4+0x8460` and `OV4+0x8AEE` fill the view's
object and monster slots; `8AEE` also counts the monsters on the party's square into `A4+0x1F73`, which the main loop
(root `+0x11A44`) reads before going on (code; not ported).

In the remake, monsters do not move (`R+0x98CA` is not ported), a monster on the party's square is only named once, and
what a map held was kept by a rule of the remake (the program's own save of it has since been ported, section 42).

## 24. The sprite painter `R+0x2398` (2026-12-26)

`R+0x2398` walks the draw list (header: marker word, sheet pointer; item: x, y, flags, frame); `R+0x249A` paints one
sprite. A picture file is a 2-byte head, then per frame two cell offsets (the second an overlay); a cell is x, y,
height, width (words) and its planes: a mask plane, then five colour planes.

| Flags | Meaning |
|---|---|
| high byte 0x80 | six raw planes |
| high byte 0x40 | one mask row for every line, five planes; never mirrors |
| high byte 0..3 | run-length planes (a count of words to copy, or its complement to skip, 0xFFFF ends; the overlay goes on top), drawn at full, 3/4, 1/2 or 1/4 size. 3/4 keeps three rows of four and packs four bytes into three through tables in the data segment (`+0xE20`..), 1/2 keeps every other row (`+0xD20`), 1/4 every fourth (`+0x920`..) |
| low bit 0 | mirrored: rows reversed, then moved left by (row bytes x 8 - full width), also when shrunk |
| low bits 0..6, any | clipped to columns 8..223; rows are never clipped |
| low bit 7 | when this header names the same file as the one before it (a header with no item under it counts, e.g. a splat with nothing showing): draw the cell prepared last |

Grade: **harness** by pixels (`rules_oracle/paint.py`, `paint.ts`, `__tests__/paint.test.ts`): 700 made-up sprites in
all six modes, and 480 views of the user's indoor maps (walls and sky only, compared by hash, never committed). The
harness has its own model of the area blitter; it is not compared with a real machine.

Not compared, because the program's result is not a picture of the sprite:
- a clipped sprite wholly outside columns 8..223 blits with width 0, which the hardware takes as 64 words: the port
  draws nothing;
- 3/4 size on a cell of 16 columns or fewer: the table index keeps high bits from the byte before and reads past the
  tables, into bytes that depend on where the program sits in memory. The port reads the stored data.

## 25. Objects in the indoor view (2026-12-26)

`OV4+0x8460` gives each object a place: the party's square (`A4-0x1044`) or one of eleven cells ahead, each a cell from
the facing's offset tables plus tests of the view's wall flags; the flag (`A4+0x3265..0x326F`) holds index + 1
(`object-tables.ts`, generated by `rules_oracle/gen_object_tables.py`). Each of the four layers starts with its objects:

| Layer | Places | Row | Size and clip bits |
|---|---|---|---|
| `+0x10922`, after the ground | 5 (0x3265..0x3269) | 0x30 | quarter |
| `+0x11754`, after the middle scenery | 3 (0x326A..0x326C) | 0x1C | half |
| `+0x11FF2`, inside the wall builder | 3 (0x326D..0x326F) | 0x0D / 0x0E | three quarters |
| `+0x126E2`, last | the party's square, only when `A4+0x6FDC` = the facing | 0x08 | full |

An item is the picture of the object's kind (`A4+0xC4A[rec+4]`), the object's extra flags (`rec+10`), the reuse bit
once an object of the layer has been drawn, and frame `u8 A4-0x331D[rec+6]`. The composer first steps `rec+6` modulo
`u8 A4-0x3EDA[rec+8]` for every object (not the one being opened, `A4-0x104A` = 7), and every free monster's counter
likewise. A placement file's three-byte object records start right after the five picture bytes and one more byte.

Grade: **harness**, 1,500 made-up views (200 committed, `rules_oracle/rules10.py`, `__tests__/objects.test.ts`;
the same vectors replace the earlier object-less view vectors), and the user's maps painted by pixels (section 24;
hashes only). The remake plays the composer's redraws as the animation; how often the program redraws when idle is not
known (ours: 5 a second).

## 26. Monsters in the view and their movement (2026-12-27)

**Seen and engaged, `OV4+0x8AEE`** (`tools/mm3/monsters-view.ts`, tables generated into `monster-tables.ts`; harness).
Flags `A4+0x324E..0x3264`, `A4-0x1BA`, `A4-0x1B9`, `A4+0x1F73` are cleared, then every monster (count `A4+0x1F72`) is
tested against 12 cells (entries of the offset tables `A4-0x25E4` x / `A4-0x252C` y). A cell with view flags that open
it marks the monster seen (`A4+0x133E[i] = 1`) and gives it the first free of up to three slots (flag = index + 1).
The first entry is the party's own cell: its slots `A4+0x1F73`, `-0x1BA`, `-0x1B9` are the engaged monsters A, B, C.

**Drawing** (the four monster parts of `OV4+0x10922`, `+0x11754`, `+0x11FF2`, `+0x126E2`; harness). Each occupied slot
adds one item from picture slot `A4+0xC5E[A4+0x11EA[i]]`: frame `A4-0x3328[A4+0x1096[i]]`, position by slot (some
slots move when a neighbour is taken). Kinds with `u8 A4-0x3D93[type]` also bob by `A4-0x334F` / `-0x333D` indexed by
the counters `A4-0x332B/-0x332A/-0x3329`. A splat counter `A4+0x1E8C+n` adds a miss (`A4+0x713C+n`) and a hit
(`A4+0x1E98+n`) picture from `charpow.icn` (`A4+0xCAA`) and counts down. Monster pictures are `<name>.mon` by the
three numbers of the map in `A4-0x3E9B` through the pointer table `A4-0x4D2E`.
One name in that table (picture number 41, maps 5, 27, 54) matches no file of the archive: **open**.

**Movement, `CODE+0x98CA`** (`tools/mm3/monsters-move.ts`; harness). Seen monsters in the 7 by 7 cells around the
party take one step towards it, in two passes: facing north or east tries the diagonal table first, south or west the
straight one. A cell holds monsters of total size below 4 (`A4-0x5628[type]`); held ones stay. The wall test
`OV4+0x3DA` starts its block search at block 0. A kind with `u8 A4-0x5C34[type]` in line with the party calls
`CODE+0xC522(type, x, y)` (a shot): **not ported**, returned as a list.

The main loop runs it after a map load; after a party step `OV4+0x108EC` sets `A4-0x32E0 = 3` and the third redraw of
the sampler runs it (code). The engine runs it once right after the step.

**Verification.** 2,000 made-up views with objects and monsters (200 committed): 0 differences. 3,000 made-up
movement cases (300 committed): 0 differences, shots included. Null controls (no monsters, animation offsets changed,
no walls, every monster too big, facing reversed) differ.

## 27. The battle command dispatcher `R+0x115F0..0x119BE` (2026-12-27, code)

`jt -0x7F0E` returns a code; the chain from `R+0x118C6` dispatches it. Read from the targets, not run.

| Code (key) | Target | Command |
|---|---|---|
| 0, 70 `F` | `R+0x11D2C` | fight: the member's quick action (`+0x7C`): melee `OV4+0x13282` or cast |
| 1, 67 `C` | `OV8+0x252E`, then `F_C166` | cast (rules harnessed) |
| 2, 65 `A` | `OV4+0x13282` mode 0 | attack (harnessed) |
| 3, 85 `U` | `OV7+0x0F1C` | use an item (picker, code only) |
| 4, 82 `R` | `R+0x11ECC` | run (harnessed) |
| 5, 66 `B` | `R+0x11F28` | block: sets `A4+0x1F76[member]` |
| 6, 79 `O` | `R+0x1235C` | choose the quick action (hyp) |
| 7, 73 `I` | `OV4+0xBE26` | information (date and time) |
| 8, 81 `Q` | `R+0xA698` | quick reference |
| 9 | `OV4+0xB90C` | control panel (45.13; an earlier reading, "character page", was wrong) |
| 10-18, 49-51 `1`-`3` | | choose the target monster (`A4-0x3F2B`, `A4+0x715C`) |
| 201-208 | `OV7+0x0A96` | open member n (F1-F8, hyp) |
| 240, 241 | | turn left / right |

After a command `R+0x12150` says whether the round is over. `R+0x11B6E` writes the panel naming the engaged monsters.

## 28. A fight as a whole `R+0x11502` (2026-12-27, harness)

Entered by the redraw (`OV4+0x001E..0x004C`) when a monster is engaged, mode `A4-0x104A` 2. Ported in
`tools/mm3/fight.ts`; whole made-up fights with scripted command codes compared under Unicorn
(`rules_oracle/rules12.py`, `__tests__/fight.test.ts`).

- **Start:** mode 2, order list and done / block flags cleared, order = party order, initiative, the round loop up to
  the first member; pending monster movement, then the wait.
- **Each wait** (`+0x115F0`): initiative again, and the target mark `A4+0x715C` chooses `A4-0x3F2B`.
- **Commands:** fight (quick action `+0x7C`: 0 blows, 1 cast, 2 block, 3 run), attack, block, run, target 1-3, turn.
  A turn does not use up the member's turn; monsters whose move is pending take it.
- **Run:** if the run ends the fight (mode 1), the finds are cleared and the party is put at the map's way in
  (`OV4+0x0060`, block byte `+0x313`).
- **Round over** (`+0x119BE`): flags cleared, initiative, round loop, type 0x37 restored to full, held monsters
  recover, monsters move and shoot, the redraw, one minute passes.
- **End:** no monster engaged (after one more minute and redraw), or the party wiped, or mode left 2. If some ran and
  the rest then fell, the party is put at the way in and those in conditions 8, 11, 12, 14, 15 are marked dead.
  `A4-0x3307` set = game over (the main loop returns at `R+0x707A`).
- **Finds** `OV4+0x13E14`: gold `A4+0x70A0` and gems `+0x709C` join `A4-0x1308` / `-0x1304` (code); the item hand-out
  is not ported.
- **Quirk:** the monster's choice of another target indexes the order list twice; after members ran it can read past
  the party, and past the data segment if that byte of the first record is large. The vectors keep it small.
- `CODE+0x122DE` (monster type 0x19): a blow against it marks equipped items of kinds below 0x1E broken (code).

Not compared: the panel, messages and sounds (the remake's own words), casting, items, the quick-action chooser,
the information screens, the volley inside these vectors (`+0xC5FA` is stubbed there; section 19 has it).

## 29. Casting in a fight and the hand-out (2026-12-27, harness)

Compared as part of whole made-up fights (`rules_oracle/rules12.py`): the casting screen, spell list, pickers,
quick-action chooser and hand-out run for real, fed from one script of keys. 1,500 fights:
1,454 equal, 46 no verdict (a quirk aiming past the data, or a spell the port does not carry out), 1 more left out
by the harness (instruction cap); 170 committed. The hand-out also alone: `OV4+0x13E14` on 300 made-up cases, all equal.
**Stale damage (harness):** a combat spell that sets no damage for its kind hands the resolver its caller's register,
in practice 1 once another monster has been struck (a disintegrate that became plain harm).

- **Casting screen `OV8+0x252E(0)`** (code 1 / 67): 0 or 67 casts the chosen spell (`+0x7B`, below 77), 1 or 78 opens
  the list, 2 or 27 leaves. Asleep or condition 11..15 cannot cast. A spell not paid for, or refused in battle, shows
  a message that waits for a key (the screen stays open). A cast, even one cancelled at a picker, uses the turn.
- **Quick action 1** (`OV8+0x252E(1)`): no condition test and no message wait, except the battle refusal message
  of the handlers; a failed quick cast falls through to blows.
- **Spell list `OV4+0xF5B6`** with `OV4+0xF178` (casting mode): only for a member with maximum spell points (`R+0xAC46`).
  School by class: 1, 3 -> 0; 2, 4 -> 1; 8, 9 -> 2. Groups of places: 17 (15 for classes 8, 9), sizes at `A4-0x42AF`
  (17 a school); the spell of a place at `A4-0x427C` (36 a school); known flags `+0x53`. Keys: 0 / 1 and 242 / 243
  scroll a line, 222 / 223 (and 14) ten; 2..11 or the digits choose a row, again to unmark; 13, 15, 83 take it;
  12, 27 leave. A digit past the last shown row but inside the list length takes the school's first spell.
  In a fight the list runs in the game's mode, so the party's number keys (another member's book) do nothing.
- **Quick-action chooser `R+0x1235C`** (code 6 / 79): 1 or 78 steps `+0x7C` through 0..3, 201.. another member,
  0, 13, 27 leave. Does not use the turn.
- **Combat spells:** `OV4+0xE6EA` with each hit resolved by `OV4+0x13282` and `+0x136E2`; its last call is the
  hand-out below. The hit animation that keeps the far ranks reachable (`A4+0xDCA`) is taken as still loaded (hyp).
- **Hand-out `OV4+0x13E14`** (`tools/mm3/loot.ts`): waits while any monster is in any visible rank (mode 9 apart).
  Each found item goes into the last slot (`+0xED` and its six companions) of the first member with that slot empty
  who is not asleep or worse, else of anyone with it empty; the pack is then closed up (`OV4+0xEFBA`). With every
  pack full, items not in the 16 needed ones (`A4-0x55CE`) are lost; a needed one opens the item screen
  `OV7+0x0F1C` (not ported: the remake leaves the finds). If in that case no slot anywhere could be emptied, the
  program fills every member's 16 condition bytes with 1. Then gold and gems join the purse.

(Correction 2026-12-27: the item screen is now ported for modes 0 and 7, section 30; the full-pack case of the
hand-out, which opens it in mode 8, is still not wired.)

Not compared, and not carried out by the port: spells 24 and 37 (their lists) and 4, 55, 57, 66 (the item overlay);
a fight that reaches one gives no verdict, and the remake says so and takes no cost.

## 30. The item screen and using items (2026-12-27)

**Item screen `OV7+0x0F1C(member, mode)`, command `OV7+0x3FE2`** (harness: 2,500 made-up runs with scripted keys,
500 committed; `rules_oracle/rules13.py`, `tools/mm3/items.ts`). Mode 0 is the member page's screen, mode 7 the
fight's use command (mode 0 with the member keys off).

- Keys: `E` wear, `R` take off, `U` use, `D` throw away (buttons 0-3); digits 1-9 or a row choose a slot, again
  lets it go, an empty row does nothing; key 4 leaves as Esc does; 242 / 243 change page; 201-208 show another member, or give the chosen
  item to that party record (not a cursed one; the receiver's slot 17 must be empty); Esc leaves.
- **Wear** (`+0x289C`): refused if a like item (all five property bytes) is worn; places by item number; the class
  rule `+0x087A` (`A4-0x26EE[item] & A4-0x3C92[class-2]`, classes 0 and 1 free) is asked only up to item 0x2A;
  medals stop at 10, rings at 4; numbers above 0x47 cannot be worn.
- **Throw away:** not the 16 needed items or a cursed one; `R+0x8A40` takes Y / button 0 or N / Esc / button 1 and
  ignores every other key.
- **Use:** not on map 0, not in conditions 8 or 11-15 (9 and 10 may), not from the member page during a fight
  (`A4-0x33A5`). The item must be worn, or be 0x46-0x48, 0x63 or 0x64; not broken or cursed; it needs a power byte
  (`+0xEF`) unless 0x48, 0x63, 0x64. One charge is taken; an item at 0 is removed and the pack closed up **before**
  the power is read, so the last charge casts the power of whatever slid into the slot (read from the program).
- **Item power `OV7+0x0000`:** powers 1-75 call cast-spell handlers in an order of their own (table `+0x316`,
  the same order as bytes at `A4-0x3CE0`, read from the user's executable: `itemPowerSpell` in `rules3.ts`); barred spells are refused in a fight as the cast command refuses them; 76 is a
  handler of its own (`OV8+0x2518`, not ported); 77 sets `A4-0x339E`, acted on when the member page closes (code).
- In a fight the turn is spent only when an item was used. Whole fights with scripted item use are part of the
  comparison of section 28: 1,500 made-up fights, 1,410 equal, 90 with no verdict (a spell or item power that is not
  ported, or an aim past the data segment), 0 differ.
- Two messages wait for a key that the port does not ask for: `OV8+0x0000` (a spell failed) and those of the
  hand-out. The comparison answers them outside the script; the remake logs them and goes on.
- The item screen's own messages (`R+0xBEF6`, mode `0xFF` while waiting) are compared key by key.

## 31. Out of a fight (2026-12-27)

- **Casting screen `OV8+0x252E(0)`** (code; the handlers and the fight's screen are harness): the caster is the last
  one chosen (`A4-0x33A4`), else the last member with a spell book; 201-208 changes member; a spell cast closes it.
  `OV4+0x97E6(n)`, asked by the travel spells, puts the party on map n (`tools/mm3/remake/engine.ts`).
- **Member page `OV7+0x0A96` keys** (harness: 300 made-up scripts with the item screen stood in for): `I` (or button
  20) opens the item screen for the member shown, in the game's own mode with `A4-0x33A5` set in a fight; 201-208
  another member (by the order list in a fight); the member the item screen ends on is the one the next `I` opens;
  an item used closes the page; Esc leaves. Keys 0-19 open a stat box. The stat boxes, quick reference (`Q`) and exchanging places (`E`) are not ported.
- **Rest** `R+0xFEA6` is the section 18.1 port; the remake runs the monsters in its ten ticks and breaks the rest off
  when one reaches the party (the engine's own wiring, not compared).

## 32. Town services (2026-12-27)

Event opcode 0x11 asks for a service: 0 bank (`OV5+0x7B2`), 1 smithy (`+0x219E`), 2 guild (`+0xC72`), 3 inn
(`+0xEF2`), 4 tavern (`+0x1046`), 5 temple (`+0x174C`), 6 training (`+0x1D9C`), 7 (`+0x2858`, not identified),
8 the jester (`+0x27C8`); 7 is the arena (`+0x2858`). Ported: all but 7 (`tools/mm3/services.ts`).

> **Correction (round 11):** round 10 had 8 as the arena and 7 as unidentified. `+0x27C8` shows a random joke from
> `jester.bin`; `+0x2858` loads the arena's text and sets up a fight.

**Harness** (`rules_oracle/rules14.py`: whole screens with scripted keys on made-up state; 1,800 runs, 300 per
service, all equal, 360 committed). Stubbed: drawing and messages, `R+0xB6AA` (number entry), the food yes/no
`OV4+0x13C2E`, the smithy's item screen (compared on its own below). Null controls: temple without the exit
time, bank with the sides swapped, training without the level cost, temple without the turn all differ. A message
routine stubbed here may hold a key wait that is therefore not compared.

- **Door** `OV5+0x206`: keys 0 or `Y` enter; 1, Esc, `N` decline. Keys inside: `OV5+0xAC`.
- **Leaving** `OV5+0x26C4` -> `+0x266E(kind)`, on every way out: the party is put at a square of its own for the
  service (table at `A4-0x3BEB`, read at run time) and facing bit 0 of `A4-0x1668` is flipped.
- **Shut doors** (code, wired): smithy and training at night (`A4+0x715E`), bank outside 09:00-17:00, the tavern is
  open only at night. The party is put outside; the facing bit is not flipped.
- The temple and tavern read their town from separate bytes (`A4+0xDB8`, `A4-0x1665`). The map loader keeps
  `A4+0xDB8` (`R+0x8D58`, `OV4+0x9B70`); the engine now does too, which the shop shelves and temple prices need.
- Levelling calls the clock and the end-of-effects routine before the maxima are read (`rules4.ts` `levelUp`).

**Item screen, modes 1-6 and 8** (harness: `rules13.py --venue`, 3,500 runs, 500 per mode, all equal, 700
committed; a null control that does not put the shop shelves back differs).

- Mode 1 buy (`OV7+0x46EA`, shelves `W` `A` `M`), mode 2 sell / repair / identify (`+0x44F0`; `S` `F` `I`), mode 3
  Detect Magic (no command), 4 Recharge (`+0x47F6`), 5 Duplicate (`+0x48A8`), 6 Enchant (`+0x4A7E`), mode 8 the
  full-pack screen (only throwing away; Esc does not leave).
- Shop shelves are six tables of the party block, `town*27 + category*9 + i`, shown through a pseudo-record at
  `A4-0x2F8` (`+0x54DE` out, `+0x53E8` back). Identify waits for a key after showing.
- Spells 4, 55, 57, 66 open modes 3, 4, 5, 6 on the picked member. With them ported, 1,500 made-up fights give
  1,470 equal, 30 with no verdict (spells 24 / 37 or a power that is not ported, or an aim past the data segment),
  0 differ; the item screen was opened in 36 / 37 / 33 / 35 of the compared runs for modes 3 / 4 / 5 / 6. One
  difference found on the way: a spell blow of 0 damage leaves the monster's hit points unread.
- The hand-out with full packs (`OV4+0x13FD0`) calls mode 8 on the first member (code); the remake does so for
  finds handed out inside a command; elsewhere they are left.

**In the engine (code grade):** the screens' words and layout are ours; the inn signs the party in, keeps the map
and puts it outside at the inn's own door; the arena says it is not in yet and puts the party outside.

### 32.1 Guild, jester, shop restocking (2026-12-27)

**Harness** (`rules14.py`: 2,700 runs, 300 for each of the nine entries, 0 left out, all equal; 540 committed).

- **Guild** (`OV5+0xC72`) is open only while the night flag `A4+0x715E` is set (the other way round from the
  smithy). Keys: 1 or `G` the guild's description (members only), 2 or `B` buy (members, not in conditions 8 or
  11-15), 3 or `S` read about spells (anyone). Membership is the character's byte `+0x38 + town`.
- **The list** (`OV4+0xF5B6` / `+0xF178`): the school's groups up to the character's level, capped per map
  (`A4-0x3AB4`), 15 for the third school. `B` shows unknown spells, `S` all. Rows 1-9 and 0; keys 0 / 242 and
  1 / 243 scroll, 222 / 223 / 14 page, 13 / `S` page back with the shift byte `A4-0x1C4` held and do nothing without it (corrected 2026-12-27, 45.8).
- **Price** `+0xF13E(spell, flag)`: the flag is set for classes 1, 2 and 9 only (the two jump tables), which pay
  double.
- **Quirks of the program, kept:** a yes (button 0 or `Y`) while only reading buys the spell all the same, members or
  not; one with a spell school but no spell points is told he casts nothing and can still buy by row.
- **Jester:** `rand(0, 94)` picks the line.
- **Restocking** `R+0xC1E6`: clears the six shelf tables; a slot with a fixed item (`A4-0x3FB6`) is copied from
  the program's tables, any other gets `generateItem` at the town's level and then a random item number for its
  category. The remake runs it on the clock's signal; it does so after the clock's other work, so the dice may be
  taken in another order than the program's (code, not compared).

### 32.2 The inn's way back (code)

The inn sets the party's town bytes, a day, and `A4-0x1665 = 0`, then leaves (`+0x26C4`, which with map 0 reads two
bytes before the inn's table as the new x, y). The roster screen `OV3+0x77A` follows. Its exit (`+0xDC8`) needs one
able member and writes only the party list and `A4-0x1665 = A4-0x1661`; no position. Whether something later moves
the party was not traced, and the program was not watched doing it. The remake does not have the roster screen and
puts the party at the inn's own door.

## 33. The outdoor view (2026-12-27)

**Redraw** (harness). The program's one redraw `OV4+0x0000` takes `OV4+0x5068` when `A4-0x3305` is set (every map above
number 40 but two, `OV4+0x97EA`), and the same test for a fight follows both. The outdoor redraw clears the view flags,
takes the light and the object / monster places as indoors, moves the monsters when their turn is pending, and composes
(`OV4+0x50B2`). No walls are sampled.

**Composer** (harness, `tools/mm3/view.ts` `composeOutdoor`). One routine with a single exit: animation counters, the
list's head with the sky, then a straight run of squares, each one wall word read at one of the sampler's offsets (one
read is at the party's own square), with the four object and monster layers (`+0x10922`, `+0x11754`, `+0x11FF2`,
`+0x126E2`, the indoor ones) between. Two forms: **ground** (bits 4-6, always drawn) and **standing** (bits 0-2, drawn
when not 0). The order, offsets and positions are generated from the user's executable by
`rules_oracle/gen_view_tables.py` (`OUTDOOR`, 52 rows); no decision graph is needed. The composer draws nothing from the
game's dice (`R+0x14C22` in it is a remainder for the frame counters). The loops over the eight missile slots are not
ported.

**Pictures** (code for the loader `R+0x8D3E`, harness by pixels for the result). Indoors the loader takes four wall
sets; outdoors it takes up to seven pictures named by bytes `0x300..0x306` of the map's record, through its name table,
into `A4+0xC6A..0xC82`, and one water picture into `A4+0xC8A`. A ground kind k takes picture k, kind 0 the water. One of
the names is absent from the list of file names used by the extractor and is found by its hash.

**Checks** (harness): 1,500 made-up states (objects, monsters, wall words, counters, both of the map groups the reader
treats as empty) equal in every write of the view's ranges, 200 committed; null controls (ground always water, nothing
standing) differ on more than half. 2,520 views of the maps above 40 equal by the list's hash. 864 views of the 24
outdoor maps with their objects and monsters, composed and painted by the program, equal by pixels (hashes, not
committed; our own blitter model, section 24); null control: the ground pictures shifted one slot.

**Fights out of doors** (harness): the fight engine (sections 27-29) repeated with the outdoor flag set and ground words
under the party, 600 made-up fights equal, 100 committed. Monsters' walking was already compared on outdoor cases
(section 26, about a quarter of its cases).

**Engine** (code). `engine.ts` takes the outdoor redraw by the flag, meets fights in both, and names the ground
pictures from the record. A placement file may name a picture slot it does not fill: the program then reads a byte past
its data segment, which is unknown; the remake reads 0 and puts such an object out of sight (ours).

## 34. What the play audit found (2026-12-27)

A bot with a new game's party and a player's keys (`tools/mm3/remake/longplay.ts`) found these; all were faults of the
remake, not rules of the game.

- **Items given by a square were lost.** The script's reward call is the hand-out `OV4+0x13E14` (section 29; the
  harness of the event runner names the same address). The engine now runs the port after a square. A random item among
  them (`R+0xB83A`) is now made where the program makes it, before it is read into the finds (the earlier port only
  logged the call, so the harness could not see it).
- **A spell offered by a square** (`OV4+0xC382`, harness, `tools/mm3/stats.ts` `learnSpell`): if no present member's
  school list holds the spell the party is told; else yes / no, then who, again while the one picked cannot (-1
  leaves); the pick's flag for that place of the list is set. 500 made-up cases equal (questions, result, marks); null
  control: a port that lets any class learn differs.
- **The script's `OV4+0xFE5C`** is the clock routine already ported (`advanceClock`); it is now called, as are the
  pack's tidying (`+0xEFBA`) and item removal (`+0xF08A`).
- **A rest that may kill** (a member with an attribute below 1) asks first (code, the rest routine's port); the engine
  had answered no by itself. An arrival after a rest can ask its own question, which threw.
- **Quick reference** (in a fight, Q): a page of our own from the ported numbers (code; the program's page is not
  ported).

## 35. The play screen (2026-12-27)

The screen is the picture `back.raw` (320x200, five planes one after another, the game palette), with draw lists painted over
it by the sprite painter of section 24. All offsets are root-hunk offsets unless a hunk is named. Sheets are `.icn` / `.fac`
files (same cell format as monsters).

| Part | Where | Grade |
|---|---|---|
| Control panel: the list at `A4-0x2AD4` (stored in the data segment): `global.icn` frame 0 at (232,77), then nine buttons of the button sheet, frames 0,2,..16, three by three at x 234/261/288, y 77/98/119. The sheet is `main.icn`, in a fight `combat.icn` (`R+0x1231E`) | `OV4+0xB8C8` | code |
| Party strip: faces, spell-effect marks (`protect.icn`, member bytes `+0x102..0x105`), empty places (`restore.icn`), health bars (`hpbars.icn`) | `R+0xD1AE` | harness |
| Portrait files: roster place < 20 = one of five names and a number 1-4, else `hire<n>.fac`; a face frame above 4 is `dse.fac` frame - 5 | `R+0x8C20`, `R+0xD1AE` | harness (names), code (load) |
| Button and portrait hit tests; the far edge of an area is outside it | `R+0x7712`, `R+0x78D0` | harness |
| Six movement areas on the view (not in a fight) | `R+0x7102` | code |
| Main table `-0x3238` (x words), `-0x321C` (y), `-0x320F` (width), `-0x3202` (height): nine buttons, one area on the view, three bars (targets in a fight) | `R+0x12506` | code |
| The buttons outside a fight stand for the letters S C R / B D V / M I Q; in a fight the button number is the command | `OV4+0x7C52` | code |
| Text: AmigaOS disk font `mm3.font`, sizes 8 and 9; a window starts with 9 | `OV1+0x28C`, `R+0x494` | code |

Health bar frame: current < 1: 4; above the maximum: 3; equal: 0; at least a quarter (maximum >> 2): 1; else 2.

Oracle: `rules_oracle/rules17.py` -> `vectors/frame.json.gz` (400 made-up parties with random tables and sheet marks, 1,500
hit-test cases, 30 roster places); port `tools/mm3/frame.ts`, test `__tests__/frame.test.ts` (400/400, 1,500/1,500, 30/30;
null control: sheet marks shifted by one give under 10 matches). The maximum-hit-point routine is stubbed in the harness
with made-up values. The text interpreter and window borders are in 45, the frame's
figures (`*.brd`) in 45.17.

## 36. Information screen, exchange of places, fight reports (2026-12-27)

**Information** (`OV4+0xBE26`, effects `OV4+0x92D2`): the day's name (table `A4-0x4422` by day mod 10), the time on a
12-hour clock, day and year, then the effects in force in this order: the words at `A4-0x1324`, `-0x1322`, `-0x1320`,
`-0x131E`, `-0x131C`, the byte at `-0x1660` (each with its value) and the flag at `-0x165D`. Harness:
`rules_oracle/rules18.py` (300 made-up states: the values handed to the formatting routine; `tools/mm3/info.ts`; null
control: values read one byte off, 0 equal). The window and the labels are the remake's.

**Member page** (`OV7+0x0A96`): beyond section 28, keys `E` and 22 exchange places (`OV7+0x24F6`), `Q` and 21 the quick
reference, 0..19 a stat box (waits for a key of its own; not ported), 23 and Esc leave. The exchange takes a key 201..208
(Esc or 6 cancels) and swaps the two records (0x130 bytes), roster places (`A4-0x1670`) and portrait addresses by place
number, in a fight too. Harness: `rules13.py --exchange` (400 key scripts; records marked at both ends;
`__tests__/items.test.ts`; null control: 0 equal).

**Fight reports.** No string of the executable reports a blow, hit or miss (searched by pattern; grade code): the results
show on the monsters and the strip. The remake's one-line report is its own and goes after 2 s.


## 37. Missiles in the view; item power 76 (2026-12-27)

**Slots** (confirmed). Eight bytes at `A4+0x21E8`: 0 = free, else the step of a flight, 1..4. Each composer first
copies `step - 1` to `A4+0x333A` (bytes), which names the depth: 0 the party's square, 3 the farthest. Flags:
`A4-0x33A9` set = the flight comes toward the party (monsters' shots), clear = it goes out (the party's shots and
spells); `A4-0x351A` (word) set = drawn as arrows.

**Drawing** (confirmed). Each composer draws depth 3, 2, 1, 0 in that order, straight after that depth's objects and
monsters and before the wall or ground sheet of the next nearer depth: indoors `OV4+0x4654`, `0x4E3A`, `0x2ECC`,
`0x3216`; out of doors `0x628E`, `0x6714`, `0x6AAC`, `0x6F94`. An item is the sheet header `A4+0xDCA` and one entry:

| Field | Value |
|---|---|
| x, y | byte tables at `A4-0x3361-18k` and `A4-0x3358-18k` (k = depth), indexed by slot |
| flags | `k << 8`, plus `slot % 2` unless drawn as arrows |
| frame | `k % 3`, or `(slot % 2) * 3 + k % 3` for arrows |

An outgoing flight ends where it is blocked, without being drawn: indoors by the wall flags of that depth (`A4+0x707F`
and `0x7032` for the party's square, then `0x7084`/`0x7035`, `0x708B`/`0x7038`, `0x7094`/`0x703D`); out of doors by the
wall kinds 1, 3, 5, 6, 7, 8, 11 of the nearer of two squares ahead, or raised ground on the farther (`A4-0x33A6` says
the party already stands high). One that is drawn moves on: out 1, 2, 3, 4, gone; in down to 0. When no slot is left
and `A4+0xDCA` holds a picture, the composer frees it and clears `A4-0x33AB`. Each slot stopped that way
asks for sound 9 once (four places indoors, four out of doors), an incoming flight never. **harness** (round 37: the
sounds of 240 made-up views equal; muted, the comparison fails). The engine plays it when the flight has been shown that
far; the other uses of sound 9 are blocked steps, already in.

**Pictures** (code). `pow<n>.icn`: a monster's shot by its class (`A4-0x53C8` over `A4-0x5D42`), class 12 the shared
`pow12.icn`; the party's arrows `pow11.icn`; a spell by its animation number. `pow11` and `pow12` are loaded with the
fight's pictures (`A4-0x167A`, `-0x1676`). `A4+0x21F8`/`0xC22` keep the last one loaded.

**The program waits** (code). The volley `R+0xC5FA` redraws until the picture is freed, and only then gives each shooter
its turn. The fight's spell and shot engine `OV4+0xE6EA` redraws once before the first rank ahead and once before each
further one, and stops when the picture is gone, so a wall ends a party's shot short of the ranks behind it.

**Outside a fight** (code). Key S runs `R+0x114E4`: `A4+0x332C` = 2, `0x332E` = 0, the engine with animation 11, then
the tick `OV4+0x108EC`.

**Item power 76** (confirmed). `OV8+0x2518` adds 5 (a byte) to the user's record at `+0x15`.

Checks: `rules_oracle/rules19.py`, `__tests__/missiles.test.ts` (120 made-up views each indoors and out: same list,
slots, picture handle; 12 cases of power 76). Null controls: direction turned round, and arrows taken for the other
kind, each leave under 30 of 120 equal. By pixels, `paint.py missileviews` / `missileoutviews` (hashes, in
`generated/`, never committed) against the port's painter: every recorded view of the user's maps equal; with the
missiles left out more than half differ. The made-up states pair arrow frames with `pow11` / `pow12` only, as the
program does; pairing them with other pictures reads past the picture and gives no verdict.

> **Correction:** the committed `outview.json.gz` (section 33) did not hold up by itself: the scrub took the made-up
> x/y tables for the program's constants and refilled them from the executable, so 198 of 200 rows failed wherever
> `generated/outview.json` was absent. `rules7.scrub` now removes a byte only when it equals the file's.
> `MM3_COMMITTED=1` runs the tests on the committed sets alone, as a fresh checkout does.

## 38. The inn's roster screen and creation as screens (2026-12-27)

`OV3+0x776` (the screen) and `OV6+0xA1C` (creation), run whole with scripted keys on made-up state
(`rules_oracle/rules21.py`, ports `tools/mm3/roster.ts`). Grade **harness**: what was asked and shown (by the place of
its format string), the roster, party, pools and flags, and for creation the dice, equal on 400 roster screens (7,015
keys) and 368 creation screens (10,328 keys); 32 more creation cases have no verdict (below). Four null controls differ.

- **List:** hirelings (places 20-29) of this town whose flag at `A4-0x1331` is set, then the own characters (0-19) of
  this town; four on view, up and down move by four. A party leaving needs one member who is not a hireling.
- **Adding:** clicks 7-10 or keys 49-52. At most 8, of them 6 own. A hireling is priced at 20 x (level + bonus)
  squared in the question, but 100 x level gold is taken. A seventh member who is a hireling is refused only when every
  one of the seven is a hireling.
- **Removing** (by party place) writes the party back to the roster first. **Deleting** refuses a hireling and a
  character carrying one of the sixteen needed items, asks, clears the record and writes the roster.
- **Creation:** a free place fixes race (place / 4) and sex (place & 1). Keys: roll, create, back, previous / next
  portrait, Tab (other column), Enter (take), arrows, a letter per attribute then a second letter (the two are
  exchanged, classes worked out anew, choices dropped), or a click. A created character goes into the roster only.
- **Not reproduced:** with no class offered the program's cursor is 0xFF and "up" scans on past the ten classes into
  its own stack frame (no verdict for the 32 cases that reach it; the port does nothing there).
- **Not traced:** `OV4+0x14B04` at sign-in (the remake writes the party into the roster there, code grade). The member
  page reached from the roster screen is `OV7+0xA96`; the remake shows its own summary.

## 39. Smaller routines, the two display spells, the arena and the ending (2026-12-27)

Routines run whole on made-up state (`rules_oracle/rules22.py`, ports `tools/mm3/rules7.ts` and `arena.ts`,
`__tests__/rules7.test.ts`): 2,700 cases (456 committed), all equal, none without a verdict. Grade **harness** for
what each routine writes and asks to be shown; drawing, files and messages are stubbed, and every table of words is
made up. Each of the nine units has at least one null control that differs.

- **Hirelings' pay** (`OV4+0xC704`, at dawn): for each member from roster place 20 up, 20 x level squared. One who is
  dead, stone or gone is counted as paid and costs nothing. One who cannot be paid leaves: the party closes up
  (`R+0xBE54`), the count drops and the record goes to the place behind the last member. Nothing happens in mode 9.
- **Save** (`OV4+0x14B04`; sign-in, the save command and the ending): the members go into the roster; those in places
  from the count up to the count left at the roster screen (`A4-0x1671`) go in with the last town as theirs and are
  struck from the party list. The files and the map state it also writes are stubbed and not ported.
- **Guarded halls' next wave** (`OV4+0x13D44(second, group)`): the group's slots take a new type, a new timer and full
  hit points; status is cleared, places stay. The caller loads three new monster pictures (code).
- **Spell 24** (`OV8+0x0CB0`): fails with a message when nothing is engaged; else shows each engaged group's hit
  points, armour class, attacks and special. **Spell 37** (`OV8+0x140A`): a 7 x 7 map about the party, the monsters on
  each square counted up to three, the party's arrow; the icon list is left at `A4+0x21FE` (compared by the cast
  vectors). This corrects 19.7's "no rules content" only in that both are now ported.
- **Stat boxes** (`OV7+0x2F42(member, 0..19)`): keys 0..19 on the member page. Compared as the list of text calls
  (format by its place in the overlay, arguments); the remake prints them with the program's own strings
  (`remake/statbox-text.ts`, code grade).
- **Arena** (`OV5+0x2858`): with monsters left alive, the party goes to the map's entrance; with all of them dead,
  every member's win count (`+0x4E`) goes up by one and experience by 1,000 x that, and the party leaves. With no
  monsters it asks at the door, then places one monster of type number `wins + 5` in a list read from the data segment
  and two groups of 1..party-size monsters of lower types (the second group's list place halved).
- **Ending:** the gate (`OV4+0xEBCC`, event opcode 0x1E) wants more than five of six item numbers (table
  `A4-0x3D99`, repeats counted) in the packs. A typed-word square (opcode 0x15) reaches the same end for one of its
  words. Then (`OV4+0xB306..0xB3C6`): save, two flags, score = (mean total experience / 10,000) x 100,000 + hours x 100
  + minutes of the time played, and the program returns to the ending film (`OV2+0x2BA`, section 41) and then the
  title picture and menu.

The time played is `A4-0x1300` plus the seconds since the session's start (`R+0x6900`); the save (`R+0x7B0E`) stores
the sum and starts the session again (read). The remake counts it the same way by the wall clock (2026-12-27).

**In the remake, ours:** the
game goes on where the party stands instead of at the title menu (the film has since been ported, section 41), the windows of the two spells, the letters for the twenty boxes, and the reload of a second wave's pictures
when a map is entered again. Spell-driven map changes (returning to the entrance, travel to another map, the rest of
Super Shelter) were recorded by the ports and ignored by the engine until now; they are answered (code grade). The one
question a rest may ask is answered yes inside Super Shelter. A square's find with every pack full now opens the item
screen (mode 8, verified) instead of dropping the find.

## 40. What the scripts need and give (2026-12-27)

`remake/questgraph.ts` (grade **code**: our reading of the verified runner of 22.2, run symbolically over the user's
event files; counts only). Things a reader of the scripts must know:

- A test "at least nothing" is the scripts' plain jump (numbers are compared unsigned).
- A speaker (opcode 5) whose fourth parameter is zero asks, and a yes jumps.
- Records off the map, and north at (0,0), run only when another line calls them.
- Fields 0x5F to 0x62 read awards 18, 7, 9 and 8, which scripts raise by one each time: some lines ask for a count.
  A script may raise the count and test it in the same run.
- A flag set by one line is often taken back by the next square's script.
- A line's object is asked about the way the party came in (`A4+0x6FDC`): an object square runs its lines only when
  walked into facing the right way.

Counts for the user's files: 65 of 106 maze records are entered by scripts or map edges (the other 41 are the quarter
records around the large maps, filler, and one map with events that no script leads into: how it is entered is not
established); every fact a line asks for is given by some square or held by the new game; 21 of the map edges between
scripted maps cannot be stepped over from any square with every skill (walk ports, harness), so the maps behind them are
entered by script. Following those, the gate stands on 16 things and 33 maps, not only on the six items it tests.


## 41. The ending film (2026-12-27)

`OV2+0x2BA` (argument: the score) with its helpers `+0x0` (a room), `+0xCA` (caption), `+0x152` (turning picture) and
`+0x190` (speech with a moving mouth). Its only caller is the main loop (`R+0xFC16`): the play loop returns 0xFF
(after the save and the score of section 39), the overlays are unloaded, the film runs, its result is ignored, and the
program goes back to the title picture and menu (`OV3+0x314`, `+0x776`; code). The film saves nothing.

Its script is in the instructions themselves, the DATA hunk (layers, tables, five palettes, five captions) and the
overlay (file names, captions). It waits on the frame counter `A4+0x7220`, reads keys through `R+0x6AD4` (also a
console of six keys compared with numbers in the code), and prints five pages from text files.

| What | Grade | Evidence |
|---|---|---|
| the order of every request (pictures, redraws, fades, texts, sounds, samples, waits, keys, random numbers) | harness | `rules_oracle/rules23.py`, `finale.ts`: 60 made-up cases, 30,746 requests (16 give up at the console), and 24 cases on the user's numbers by digest, 41,245 requests; no case without verdict; null controls (two constants, the step, the score, the last request) |
| the two painters on the film's pictures: `R+0x1F64` (redraw over a kept rectangle), `R+0x2398` | harness | `rules_oracle/rules24.py`: 170 made-up sheets and all 366 frame paints of the user's pictures, by pixels |
| the window printer `R+0x3BC`: line breaks, a space counted as 4, runs' places, new line (10: a row and a pixel, two rows less while `A4-0x35A2` is set, none once the window is full), home (13 in a window of style -4), left and centred | harness | `rules_oracle/rules26.py`, `printer.ts`: 536 made-up runs of 600 (64 did not return in the instruction budget: no verdict), no difference; null controls (window width, the flag). Right-aligned, tab, line position, sprites and justification not compared |
| fades (16 steps), sample playback, how long a redraw takes | code / hyp | the remake's own; not compared |

All five pages fit their window (looked at). An earlier overrun was the remake's own: it read code 13 as a new line.

In the remake (`remake/film.ts`, `view-factory.ts`): `Mm3State.film` holds the score until the film has been seen (also
over a save); other commands wait. The files come from `film.json` (`npm run mm3:extract`, names read from the user's
executable). Ours: the console's six buttons for the mouse, Escape to leave the film, the mute switches stay as the
player set them (the program turns both on), and play goes on afterwards because the title picture and menu are not in.

## 42. What is kept of a map (2026-12-27)

Before it loads another map, and at its save, the program writes into its working directory (`OV4+0x14992`, only with a
map loaded and `A4-0x3398`, which starts as 1): the square events as they stand (`maze<map>.evt`), the loaded maze
blocks (`R+0x7EDC`, `maze<id>.dat`; the block loader `OV4+0x9618` calls it first too) and the placement file with the
monsters' and objects' places written over it (`maze<map>.bin`). Monsters' hit points are not written. The restock
routine `R+0xC1E6` touches no map file.

| What | Grade | Evidence |
|---|---|---|
| which files, which bytes (`keep.ts`) | harness | `rules_oracle/rules25.py`: 80 made-up states, 254 writes, none without a write in 10; null controls (a monster's place, a block byte) |
| when it is written | code | the two callers of `+0x14992`, the three of `R+0x7EDC` |

What it changes for the player, against the remake before: an event a script has used up stays used when the party
comes back; a square changed in a maze block stays changed; a slain monster stays slain and others and objects stay
where they were left (as before); a wounded monster is whole again (before, it stayed wounded); and nothing returns at
the restock (before, the remake brought every map back then).

Ours: monsters that a fight added beyond the placement file's own are not written (the program would write their places
over the file's end mark; not run). Saves from before hold only the monsters' and objects' arrays, which are still put
back once.

## 43. The title, the start of a game and a lost party (2026-12-27)

The main loop (`R+0xFBC8`) calls the title `OV3+0x314`, then the inn's roster screen `OV3+0x776` (which goes straight on
while the party is on a map, `A4-0x1665` non-zero, as in the shipped state), then the play loop `OV4+0x722E`. The loop's
answer 2 goes back to the roster screen, 0xFF to the ending film and then the title, anything else to the title (code).

**Title.** `control.raw` with the theme song, fade in, a key; a window with the copyright notice, a key; the check out of
the manual (`OV3+0x40`, once a run; not ported, not read); the menu in the same window: the two buttons of `start.icn`
(draw list at `A4-0x3ADC`, areas `A4-0x3AC0..`), answers 0 and 1 by mouse or two letters; a third key leaves the
program. Start: at most ten saved games, a name (`+0x1442`), the new game is written and dated (day and year set by
constants). Load: none -> a message and back to the menu; one -> loaded; more -> the picker `R+0xAE44` (not ported).

**Lost party** (`OV4+0x7D9E..0x7FDC`). Two layers of `death.vga` (rows set at the play loop's start, `+0x724C`) move
towards each other, the current song cut, `jaws.mx` loaded for its instruments only and notes of them sounded on every
fifth, seventh, ninth and eleventh count; two last notes, the closed picture, a delay, fade out, and the theme named
as the song again. It is skipped when the last square script's answer is still 1 (its value before any script has
answered), and the loop's answers 1 and 0xFF take the same way past it (read, not run).

| What | Grade | Evidence |
|---|---|---|
| the title's requests in order, every branch but the protection check (`title.ts`) | harness | `rules_oracle/rules27.py`: 120 made-up runs, 3,047 requests, no difference; null controls (a window width, the games' limit) |
| the scene's requests in order (`death.ts`) | harness | the same: 30 runs, 3,266 requests; null controls (a note's divisor, the last row) |
| when the scene plays, what follows the play loop | code | `R+0xFBC8..0xFC20`, `OV4+0x7D2E..0x7D9E` |
| the windows' frames, the rows of their lines (the printer's codes 11 and 9), the list of games, fade pace | hyp / ours | looked at; not compared with a running game |

In the remake (`remake/title.ts`, `view-factory.ts`): a new game opens on the title (`?mm3start=town` skips it; any
command played passes it, so tests and bots need nothing). The shell's save slots stand for the program's files: the
title keeps the names it has given (ten, the oldest dropped: ours, the program refuses an eleventh), offers the shell's
`autosave` and `slot` beside them, and saves under the game's name at the start and at each sign-in. The program's
leave key starts the title again (and the shell does not forward Ctrl chords). After the film and after the scene comes
the title; Start then begins a new game. Escape leaves the film or the scene (ours).


## 44. What play without aids found (2026-12-27)

`tools/mm3/remake/player.ts` plays from a new game by a player's keys (its two shortcuts are named in the file) and
saves, loads and gets on. Two things it met were taken back to the program:

- **A fight can open with the turn on a monster's place.** When the members able to act are asleep at their turns and
  are then woken by blows, the opening round loop returns with the round used up, and the program waits for a command
  all the same: the turn `A4-0x3309` names a monster, whose place in the party order holds no member (read,
  `R+0x115A6..0x115BC`: no round-over test before the first wait). Met after a rest was broken off. Harness: the
  program, started at `R+0x11502` on the data segment of that play state, waits with the same turn, order, done flags,
  members, monsters' hit points and dice state (one state; null control, nobody asleep: the turn differs). What the
  program's command then does with the record far past its data cannot be known. The port leaves out the member's part
  of such a command (attack, quick action, cast, use, quick-action screen) and the engine says nothing of a member
  there is not; before the fix the remake threw. Run and block were already as the program's.
- **Ground that lets the party in and not out** is the program's own rule, not a fault: on an outdoor square, a step
  forward from it may want a skill that the step onto it did not, and back and sideways steps are refused. Harness:
  the program's walk (`OV4+0x72AE`) on the play state refuses all four facings and the three other steps, allows the
  step that led there, and allows the way back when the square's wall word is zeroed (null control).

## 45. The program's windows (2026-12-27)

### 45.1 How a window works

- Open `R+0x188A(x, y, w, h, pen, bpen, style, frame, text)`: a record of 0x2C bytes at `A4-0x1CB4` (count at `A4-0x33B4`). Styles -2 to -4 do not save what is under the window; the others do, and the close puts it back. A frame word of 0xFFFF draws no frame. Then the text is printed and the page flipped. **harness** (the calls of the open), except the saving and restoring: **code**.
- Close `R+0x1B50(n)` closes the newest `n`. **code**.
- Frame `R+0x15FC`: 20 tiles of `scroll.dat`, 8 pixels square, five planes and a mask; corners, then four tiles cycling along each side; the inside is filled with pen 17. **harness** (calls; tiles by pixels).
- Printer `R+0x3BC`: font, inset off (with or without the region written into the window), centre, left, right, dimming of the view, field wipe, draw list, rub out, tab, new line, line position, colour, new page. **harness** (drawing calls on made-up text). The dimming patterns and their anchoring are **code**.
- Vectors: `rules_oracle/rules28.py`, `vectors/window.json.gz` (made-up data): 588 print sessions equal, 175 frames equal, 140 tiles equal by pixels, 112 runs without a verdict (instruction limit: the program wraps for ever in a window narrower than a word). Null controls (a wider window, the tight flag flipped, another window number, a changed frame and tile) fail. Port: `tools/mm3/printer.ts`, `window.ts`.

### 45.2 The list

84 calls of `R+0x188A`. Sizes are x, y, width, height in hex. "In" = the remake draws the program's window; "ours" = our own plain panel with our wording or layout. Which routine shows what is read from the call and its neighbourhood (**code**), not seen in play.

| Kind | Where | Place | Waits for | Remake |
|---|---|---|---|---|
| Square event text | `OV4+0x9B86` | 0,8F,140,38 | nothing of its own; the script's condition | in |
| Speaker with face and frame | `OV5+0x23B2` | 8,8,D8,84 | yes / no buttons, or any key | in |
| Yes / no or key wait of a script | `OV4+0x13C2E` | two buttons in the panel | Y, N, Esc; or any key | in |
| Member picker of a script | `OV4+0xC222` | E7,4A,56,48 | F1 to F8, 1 to 8, Esc | in |
| Typed answer | `OV4+0x13B36` | the bottom box | a line of text | in (echo and cursor ours) |
| Sign (not a window: printed on the view with a board) | redraw, `OV4+0x71B4` | view | nothing | in |
| Arrival and departure line | `OV4+0x9B86` | bottom box, closed at once | nothing | in as text, gone at once like the program's |
| Title, notice, menu, name | `OV3+0x314` | several | keys and buttons | in |
| Ending film pages | `OV2` | 50,0,A1,84, no frame | keys | printer in (section 41) |
| Spell offered by a square | `OV4+0xC382` | bottom box, E7,4A | yes / no, member pick, any key | in (45.10) |
| Lock report | `OV4+0xE16E` | bottom box, or the notice | key | in (45.10) |
| Loot hand-out | `OV4+0x13E14` | E2,0,5D,92 | one key at the end; the warnings | in (45.9) |
| Town services (door, bank, tavern, temple, training, smithy, jester, rumour) | `OV5` (about 14 calls) | bottom box and E2,.. columns | keys, buttons | in (45.4) |
| Guild and its spell list | `OV5+0xB4E`, `OV4+0xF5B6` | 1B,6,B4,88 and a column | keys | in (45.8); the casting screen's use of the list in (45.11) |
| Fight panel, quick fight options | root `0x115E8`, `0x123F2` | E7,1,59,48; E2,0,5D,92 | keys | in (45.12) |
| Quick reference | `R+0xA698` | 0,0,140,92 | any key | in (45.8) |
| Item screen | `OV7+0x0F1C` | 0,0,140,6C and 0,65,140,2D | keys, buttons, rows | in (45.6) |
| Member page, stat boxes, exchange of places | `OV7+0x0A96`, `+0x2F42`, `+0x2660` | 0,0,140,92; 8F wide boxes; 32,70,D8,24 | keys, places | in (45.7) |
| Information page | `OV4+0xBE26` | 58,1C,A0, height by the effects | any key | in (45.8) |
| Control panel (load, save, music, effects, delay, quit, the wizard's help) | `OV4+0xB90C` | 50,1C,B0,78 | keys, buttons | in (45.13) |
| Casting screen and the spells' own windows | `OV8` (about 10 calls) | E2,0,5D,92 and others | keys | in (45.11) |
| Roster, creation | `OV3+0x776`, `OV6+0xA1C` | several | keys, places | in (45.14) |
| Short notices (not enough, warnings, whom, hirelings' pay) | root `0xBEF6`, `OV4+0x808E`, `+0xB6F8`, `+0xC704`, `OV7` | 32,4C,D8,30 and near | key | item screen, not-enough, shut door and full packs (45.5), rest, pay and turned back (45.15) in; dismissing a member in (45.16); what is left is the program's own debug and file-error messages |
| Confirm dialog | `R+0x8A40` | 4B,24,AA,7E or 63,3B,8A,52 | Y, N, Esc | the item screen's (45.5), the control panel's (45.13) and the rest's (45.15) in |
| Load-game picker | root, `OV4+0xC068` | | keys, places | in (45.16) |
| Arena | `OV5+0x2858` | 8,8,D8,84 | yes / no, any key | in (45.18) |
| Memory, error and debug screens | root, `OV4+0xC9FA` | | | no counterpart |
| Check out of the manual | `OV3+0x40` | | | left out on purpose, never read |

### 45.3 In the engine

`remake/squares.ts` keeps the windows the squares open (`st.shown`, saved, read by no rule), `remake/boxes.ts` paints them from the user's files and the program's format strings. A key wait takes any key or click; a two-way question has the program's buttons and Y / N. The sign's text is kept in the program's buffer `A4+0x3274`, cleared by a step and a change of map (**code**), and hidden while a monster is engaged. While a question is open the view keeps the draw list of the moment it was asked: the engine's state goes back to before the command, and the view had shown the previous square (that the program has redrawn by then is **code**). Not compared: the windows on screen against the running game.

### 45.4 The town services (round 27)

- A door (`OV5+0x206`): the picture named by the data table `A4-0x436E` with `.out`, frame at (8,8) of the view; the two buttons in the panel; the bottom box with the square's string whose number is the place (training 0, smithy 1, temple 2, tavern 3, inn 4, guild 5, bank 6). The program then animates the picture (45.18).
- The column (0xE2,0,0x5D,0x92) holds one composed page: training, temple, smithy, bank, tavern. The bank's deposit and withdraw stand in a second window (0xE2,0x1A,0x5D,0x78) with its three buttons moved up (`OV5+0x4FE`). A sum of a million or more is printed in millions (`OV5+0x2618`). This program's `sprintf` takes every argument as a long.
- Click areas: x, y, width, height tables at `A4-0x31BE` (training), `-0x31F4` (bank), `-0x3182` (the others); the area's number is the key code. **code**.
- Compared (`rules29.py`, made-up strings): 300 whole runs, 4,300 waits (3,815 before round 37), windows (all eight words) and their words equal, 0 different; null controls (another member, a moved window, a changed string) fail. **harness** for training, temple, smithy, bank, tavern menu and its three replies. Since round 37 also the food question, the tavern's tip and rumour boxes and the jester's window. Pictures, buttons and click areas are **code** grade; none was compared with the running game.
- The food question closes the column and stands alone in the bottom box with the two buttons in the panel; under a tip the column still shows the gold from before it was paid. Port: `tools/mm3/service-windows.ts`, `remake/town-windows.ts`.

### 45.5 Notices and the item screen's questions (round 28)

- `R+0xBEF6(text)`: window (0x2A,0x4C,0xE0,0x30; 1, 0x96, 4, 0x18) opened with a fixed root string and the text printed into it; any key. `OV4+0xB6F8(what, side, how)`: window (0x32,0x4C,0xD8,0x30), "not enough" (`how` 0) or "nothing to move" (1), words from two data-segment lists. `R+0x8A40(text, 0)`: window (0x63,0x3B,0x8A,0x52), a list of two answer buttons named in the string; Y, N, Esc or a button.
- Item screen (overlay 7): the item's name `OV7+0x05CC`; "which item?" (0x32,0x67,0xD8,0x24), words by command and mode (`A4-0x455E`, 7 counts as 0); class refusal `OV7+0x087A` and worn-thing clashes `OV7+0x2764` in their own 0x32 window; the sell, buy, repair, identify and discard questions; the other messages through `R+0xBEF6`. A not-enough notice waits for its own key inside a deal.
- Compared (`rules30.py`, every string overwritten by made-up text of the same length): 220 whole item screens, 1,157 windows at a key wait, all eight open words and the texts, 0 different; 12 short notices equal. Null controls (every string changed, another member) fail. **harness**. Correction: the item screen port went on after a not-enough notice without its key; `rules13.py --venue` now runs the notice and the vectors are regenerated.
- In play: the smithy's and every item screen's notices and questions, a service's not-enough and nothing-to-move notices (now a key wait), shut bank, tavern, guild, training hall and smithy, and full food packs (the choice of these strings by service is **code**). Click places of the two answers are **code**. Under them the list of things is still our panel.
- Under them the page is now the program's (45.6).

> **Correction (round 37):** the string at `OV5+0x203A` belongs to the training hall (`OV5+0x1DAA`), not to the temple, which
> never shuts. Until now the training hall at night showed our own words and waited for nothing.

### 45.6 The item screen's page (round 29)

- Two windows: the button panel (0,0x65,0x140,0x2D, style 1) and the list (0,0,0x140,0x6C, style -1). The panel's buttons come from the sheet of the mode (`A4-0x44CE`, "%s.icn") through the draw list `A4-0x2D84`, its four command words from the table at `A4-0x455E`; the two paging arrows are frames of the same sheet at (0x0F,0x6D) and (0x35,0x6D) (`OV7+0x0788`). **harness**.
- The list: a heading by mode (member and class; shelf and gold; gold and cost or charges) and nine rows, each with an icon of `equip.icn` in its own draw list at y = 9 * row + 10. The icon's frame is the worn code (1 and 2 give frame 1, 13 gives 2, 2 is mirrored); on the shelves it shows the kind for the buyer (`OV7+0x55D4`). The chosen row is printed in colour 0x1F. **harness**.
- The page is drawn when a command is asked for and stands under the questions and notices that follow. The mark on the chosen row is kept apart from the choice: a refused give of a cursed item, or a change of member or buyer, clears the mark only. **harness**.
- Program quirks, kept: each row is composed at 100 bytes times its number, so a longer row is printed again together with the next one; in the window of an identified item three of the values have 10 bytes each and a longer one runs into the next line's value. **harness** (whether the program's own item names are long enough is not checked).
- What an identified item does: `OV7+0x4E08` composes eight lines (classes, to hit, damage, elemental damage and resistance, armour class, attribute, power) and `OV7+0x4666` puts them in the window (0,7,0x140,0x83). **harness**; the step from the price question to this window is **code**.
- Click places (`R+0x7712`): the five buttons (`A4-0x2FE4` and on) give 0 to 4, a second table (`A4-0x2FC8` and on) the two arrows and the nine rows, 5 to 15. **harness**. In the remake a click anywhere answers a notice, and the row prompt's Esc button has a click place of ours.
- Vectors: `rules_oracle/rules31.py`, `vectors/item-page.json.gz` (made-up strings, names and price tables): 1,497 pages at key waits of 160 whole screens, 300 identified items, 400 click points, 0 different. Null controls (every string changed, another member, icons moved by one, another slot, the point moved) fail. Port: `tools/mm3/item-page.ts`, `item-windows.ts`, `remake/item-boxes.ts`.
- Seen in the browser (member page, then I): the page, a chosen row, the throw-away question, the row prompt, the DOS pictures. The shelves, deals and the identified window were not seen on screen.

### 45.7 The member page (round 30)

- The page: window (0,0,0x140,0x92; pen 1, 0x96, style -1) holding one format of the overlay with the draw list `A4-0x2E50` (24 icons of `view.icn`) and the page's text (`+0x1DF2`). Values go in as words without their sign, hit points and spell points with it; the colour of a value is `+0x09AA` (under 1, above the usual, at it, at least a quarter, less). The fourth column shows the party's gold for a roster place under 20, else level squared times 20. **harness**.
- The page is printed again after the item screen, the quick reference, the awards and a change of member (the change prints the page's text alone, over the standing window). It is not printed again after a stat box, a key that means nothing or an exchange of places. **harness**.
- Stat boxes: style 4, 0x8F wide, at the places of `A4-0x3D09` (x) and `-0x3CF5` (y). Heights by box: 52 (seven attributes), 53, 53, 42, 42, 42, 80, skills and condition 9 a line plus 26 (moved up half the lines, kept above 199), 43 four times. The awards take a window of the page's size (style -3). An award that needs two of three quest flags and has not got them leaves its line empty (`+0x2DC4`). The condition box counts the sixteen conditions, the four protections and the "all well" line. **harness**.
- Exchange: window (0x32,0x70,0xD8,0x24), style 4, with `esc.icn`; its click place (0xEB,0x78). **harness** for the window, **code** for the button and place.
- Cursor: the box at `A4-0x1049`, frame 49 of `view.icn` at `A4-0x3C87[box / 5]`, `-0x3C83[box % 5]`; the key reader (`R+0x76CE`) moves it with 240 / 241 (a column) and 242 / 243 (a box) and answers Enter with it. The mark on the strip is `global.icn` frame 2 at (38 n + 10, 0x94). Click places of the page are tables `A4-0x30EE` and on, 24 areas whose number is the key. **code**.
- Quirk kept: in a fight the exchange takes a place for a record number, and the page's roster place is asked for the record at that place.
- Vectors: `rules_oracle/rules32.py`, `vectors/member-page.json.gz` (made-up strings and names): 60 whole runs, 949 key waits, 307 stat boxes, 88 exchange waits, 0 different; the 160-run set in `generated/`: 2,444 key waits, 815 stat boxes, 201 exchange waits, 0 different. Null controls (every string changed, another member) fail. Port: `tools/mm3/member-windows.ts`, `cformat.ts`, `member.ts`, `remake/member-boxes.ts`.
- Looked at (shell view without a browser, both picture sets): the page, stat boxes, the awards, the exchange question, another member. The item screen was also looked at inside a fight and making room with full packs.
- Not ported: the quick reference (the key does nothing here). Not compared with the running game.

### 45.8 The guild, the information page and the quick reference (round 31)

**Guild** (harness, made-up strings; `rules_oracle/rules33.py`, `__tests__/guild-windows.test.ts`: 510 screens, 8,335
key waits, 0 different; null controls on member, window and string). The column's gold is a snapshot taken at the door,
on a change of member and after a purchase, so it does not move while the list is read. The line for a member who
cannot cast is written over the first row even when there are rows, and shows only on the first page. Browsing leaves
the menu beneath the list, buying closes it. Correction to 32.1: keys 13 and `S` page back only with the shift byte
held. Click areas, the door picture and the button pictures are code grade.

**Information page and quick reference** (harness, made-up strings and names; `rules_oracle/rules34.py`,
`__tests__/pages-windows.test.ts`: 1,400 pages, 0 different; null controls on a value, the window and the strings).

- The information page grows by nine lines of the screen and a gap when effects are in force; the first effect's line
  is led by a new line, the others by an empty code.
- The quick reference composes its rows 100 bytes apart. A long row runs into the next place, and all eight places are
  printed, so what ran over from the last member's row shows again behind it.
- With the word at `A4-0x35A0` set (it is set on the member page) the reference has a frame and saves what is under it;
  otherwise neither.
- Both wait for one key and take no turn. Reached by the panel's buttons 7 and 8, `I` and `Q`; on a member page by `Q`.
  The engine's stat box keys were moved so that `Q` is free there (ours).

### 45.9 The hand-out of finds (round 32)

- One window (0xE2,0,0x5D,0x92; pen 1, 0x96, style 4) opened with the gold and gems (`+0x14252`; a sum of a million or more in millions, `OV5+0x2618`). Each thing is then printed into it (`+0x142E2`: the same heading, who takes it, the item's plain name), with a pause `R+0x7ABC` before and after; `+0x14328` and one key wait follow the last. With money only there is no page, just the last line and the wait. **harness**.
- Every pack full: the notice `+0x14281` first (any key); for a needed thing the notice `+0x142B0` and the item screen (mode 8). If nothing in any pack can be thrown away either, the window closes without a wait. Cues `R+0x971C`: 0x36 where there is money only, 0x24 before each thing. **harness**. A key ends the pause `R+0x7ABC` (**code**); it lasts half the setting `A4-0x1662` in redraws, whose length is not known.
- The chest animation and the object swap at the routine's end are behind mode 9, which the routine has left by then (**code**).
- Vectors: `rules_oracle/rules35.py`, `vectors/finds-windows.json.gz` (made-up strings, names, parties and finds): 200 whole runs, 289 key waits, 0 different; 1,000 in `generated/`: 1,420 waits, 0 different; party records, finds and purse equal too. Null controls (money, window, strings, another member) fail. Port: `tools/mm3/loot-windows.ts`, `loot.ts` (`LootView`), `remake/finds-boxes.ts`.
- In the engine the one wait is a command waiting (`ask` or a fight's screen of kind `key`, any command answers it): as with the other waits the state goes back and the command is played again, so nothing is applied until the key. The things' pages appear one by one while that wait stands (presentation; a key or click shows them all), 400 ms a page (**hyp**). The view shown is the one after the fallen are gone.
- In a fight the commands open the item screen for a needed thing, as the program does (`__tests__/finds-full-engine.test.ts`: opens for a needed thing, not for an ordinary one). Ours still: a hand-out that would come from a fight's opening or from the monsters' turn, outside a command, leaves the finds.

### 45.10 A lock's report and an offered spell (round 32)

- Lock (`OV4+0xE2C6`): opened, `+0xE5FE` in the bottom box and `OV4+0x13C2E(1)` (any key); not opened, `+0xE627` through the notice `R+0xBEF6`. Both come before the script's actions. A trap has no window of its own (**code**: `OV4+0xED8E` prints nothing). **harness**.
- Offered spell (`OV4+0xC382`): nobody can hold it: the string at `A4-0x46F6`, any key. Else `A4-0x46F2` with the spell's name and the panel's two buttons; then the member pick; who cannot is told (`A4-0x46EE`, any key) and the pick comes back; who learns it is told (`+0xC656`, any key). **harness** (the buttons themselves **code**).
- Vectors: `rules_oracle/rules36.py`, `vectors/learn-windows.json.gz` (made-up strings and names): 200 runs, 263 waits, 0 different; 1,000 in `generated/`: 1,344 waits, 0 different. Null controls (window, strings, the name) fail. Port: `tools/mm3/learn-windows.ts`, `remake/squares.ts`; `__tests__/waits-engine.test.ts` plays the waits of 45.9 and 45.10 in the engine.
- Looked at (shell view without a browser, both picture sets): the hand-out after a fight and on a square, the full-pack notice, a picked and a failed lock, an offered spell. Not tried in a browser, not compared with the running game.

### 45.11 The casting screen and the spells' own windows (round 33)

- Casting screen `OV8+0x252E`: window E2,0,5D,92 (style 4) with the draw list at `A4-0x31E2`, member, spell, spell and gem cost, current spell points. The list `OV4+0xF5B6` under "New" is window 1B,6,B4,88 (style -1) with its own page and row formats; the chosen row has the other colour. **harness**.
- Spells' windows: element, "on who", not enough points, can't cast while engaged, spell failed (`OV8+0x0000`, 17 call places), blocked caster (`OV4+0xB840`), identify, detect, the beacon, the typed number (one digit), town portal. **harness** for the words and places as composed at each key wait; which frames and click areas go with each is **code**.
- The failed and blocked notices are key waits in the program and now in the engine. The number entry had accepted up to three digits (a port fault); it takes one.
- Vectors: `rules_oracle/rules37.py`, `vectors/cast-windows.json.gz` (made-up strings and names): 220 runs, about 2,160 key waits, 0 different; 1,500 in `generated/`: 14,129 waits, 0 different. In 5 of the 220 (25 of the 1,500) the run reaches the item screen and is compared up to there. One generated run has no verdict. Null controls (another member, a changed window, a changed string) fail. Final spell points, chosen spell, caster and gems compared too.
- The harness always has at least one member with spell points: with none the program takes the record before the first, which the port does not copy.
- Port: `tools/mm3/cast-windows.ts`, `remake/cast-boxes.ts`, `fight.ts`, `rules3.ts`. Needs four more sheets in the export (`cast.icn`, `element.icn`, `lloyds.icn`, `detctmon.icn`): re-run `npm run mm3:extract` and `mm3:extract:vga`.
- Looked at (shell view without a browser, both picture sets): casting screen, list, element, who, not enough, detect, beacon, teleport, town portal, identify, can't cast engaged. Not looked at: spell failed, blocked caster. Clicks tried in the shell view's pointer (not a browser): quick Next / Exit and the casting screen's "New". Not compared with the running game.

### 45.12 The fight panel and the quick fight options (round 33)

- Panel `R+0x11B6E`: window E7,1,59,48; the three engaged, each coloured by health (unhurt, at least a quarter, less), and a mark list (`A4-0x3C7E`) at the target's row, the first row when the target's place is empty. The party strip's mark is on whose turn it is. The text and the mark's height are **harness**; the window's place and the strip mark **code**.
- Quick fight options `R+0x1235C`: window E2,0,5D,92, the member, the chosen action, Next and Exit. Words at every key wait and the stored action **harness**; click areas **code**.
- Vectors: `rules_oracle/rules38.py`, `vectors/panel-windows.json.gz`: 300 panels, 150 quick screens (604 key waits), 0 different; the changed-string control fails on every one. No full set.
- Port: `tools/mm3/panel-windows.ts`, `remake/cast-boxes.ts` (`panelBox`). Blows still have no window: the program holds no text for them; our message line stays. Whether block and run draw anything of their own was not traced.

### 45.13 The control panel `OV4+0xB90C` (round 35)

> **Correction:** sections 27 and 45.2 called this a character page; round 34 read it from the code only.

Ported in `tools/mm3/control-panel.ts`, drawn by `remake/control-boxes.ts`.

- Window (0x50,0x1C,0xB0,0x78) with the buttons of `cpanel.icn`; click places from four data tables; a place's number
  is its key, and E, M, D, L, S, Q, W stand for the seven. G and R leave it open (they belong to a hidden letter
  sequence, which is not ported); every other key closes it.
- Music and effects flip their switch and restart the song. The delay steps 0 to 9 and round.
- Load and save are refused in a fight by a notice. Load with one saved game loads it, with more asks which, with none
  closes the window and goes on waiting.
- Save (`OV4+0x14B04` with argument 0): a map whose record byte `+0x30C` is zero refuses with a notice; else a window
  says it is saving, then that the game is saved, and waits for a key. The inn's sign-in calls the same routine with
  argument 1, which shows neither window and does not test the map: **the program has no sign-in message**.
- Quit and the wizard's help ask first (`R+0x8A40`); only the two buttons, Y, N and Esc are taken. The wizard's help
  plays cue 0x33, takes the party to map 1's entrance (the calls of the Town Portal spell) and takes one level from
  each member above level 1.
- The delay setting `A4-0x1662` is read by `R+0x7ABC` only (half the value, in view redraws, a key ends it), whose two
  callers are in the finds hand-out. The length of a redraw is not set by the code.

Compared (`rules40.py`, made-up strings and names): 300 committed and 3,000 generated whole runs (11,771 key waits in the
larger set), 0 different, 0 without verdict; a changed string fails every run, a changed first key most. **harness**.
The byte `A4-0x32DD` is not ported or compared. What the remake does with load, save (the shell's slots), quit (the
title) and the switches is ours.

### 45.14 The roster screen and creation (round 34)

- What both screens draw at every wait is composed by `tools/mm3/roster-windows.ts`: window opens (all eight words),
  prints, sprite draws, the full-screen picture of creation, the askers and notices, and the faces and button lists.
- Compared (`rules39.py`: the whole screens run with made-up strings and names, drawing recorded at each key wait):
  committed 30 roster runs (596 waits) and 29 creation runs (719 waits, 1 run without verdict); generated 200 roster
  runs (4,177 waits) and 181 creation runs (4,948 waits, 19 without verdict); 0 different. Without verdict = the
  program's class cursor ran past the ten classes. Null controls (a changed string, another face) fail. **harness**.
- Not compared: the pictures' pixels against the running game; the click places (read from the data tables, **code**);
  the dice (`R+0xAA80`, **code**, at a rate of ours); the dimming on the way out of the inn (not ported).
- In play (`remake/inn.ts`, `remake/inn-screen.ts`): the program's pages with clicks and keys; a member's page, its
  boxes, the item screen and the quick reference open from the roster as in the program (`OV7+0x0A96`); using a thing
  there does nothing (ours). Creation's typed name takes ten letters.
- **Browser pass (round 34):** one headless Chromium, mouse and keys, both picture sets: the roster, creation, member
  page and its boxes (with a click on another portrait while it is up), quick reference, information, the smithy and
  its item screen, temple, training, casting in and out of a fight, the fight panel and quick fight options. 154 steps,
  each also played in node: the save made in the browser restored to the same command state every time, no console
  error. It found nothing of ours to fix in these screens (the differences met first were the script's own: clicks
  below the visible page). Not covered by it: the guild, finds and locks (looked at earlier through the view host).

### 45.15 Rest, pay and the places that turn the party back (round 35)

- Rest (`R+0xFEA6`): three windows, the refusal (notice), the question when a member may die of it (asker) and the
  night's report (notice with the food eaten). Hirelings' pay at dawn (`OV4+0xC704`): one page at (8,8,0xD8,0x84) with
  a line for each, seven at most, then a key. Compared (`rules41.py`, made-up strings and names): 150 committed and
  2,000 generated runs of each routine, windows and words equal at every key wait, 0 different; a changed string fails
  every run that shows a window. **harness** (`tools/mm3/notice-windows.ts`).
- The two guarded halls, the gate that asks for things before the ending, and the save refusal hand a string of overlay
  4 to the notice routine: **code**.
- In the engine these wait for a key as the program does. Our log line for them is marked and not drawn on the picture.
- **Browser pass (round 35):** headless Chromium, keys and some clicks: control panel (both picture sets), the picture
  button, rest report, guild door, finds, a chest's lock and an offered spell (the last two on made-up squares); no
  console error. A door picked by walking into it has the program's prompt since round 36 (45.16).

### 45.16 The panel's other buttons, the choice of a member, the picker of saved games (round 36)

Outside a fight (dispatcher `OV4+0x7C52`, **code**): Bash 3 / B, Dismiss 4 / D, View 5 / V, Map 6 / M; the first two
take the minute of a step first, and after Bash the square's events run.

- **Bash** (`OV4+0x7B7C`, `R+0x10E44`): with nothing in the way it is a forward step. Else, indoors only: the first two
  members whose worst condition is not 8 or 11 to 15 take 2 points each; unless the square behind is solid, their might
  plus rand(1,30) is tried against the block's byte `+0x31B` (side of kind 2), `+0x31C` (kind 4) or `+0x31D` (any other);
  at or above it the side becomes kind 5, which nothing keeps a step from, on both squares. With nobody fit the program
  works on the record in front of the first member's; so does the port.
- **Dismiss** (`R+0x10C82`): refused where the block's byte `+0x30F` is 0, for a party of one, and for the last member who
  is no hireling. Else the list closes up and the record stays behind its new end, where the next save finds it.
- **View** (`R+0x11146`): the user's `corak.bin` page for the map, then the texts of `quest.bin` that the party's flags
  call for, five to a page.
- **Map** (`R+0x10158`): 16 by 16 squares around the party from the wall words, only those marked; name, place, and the
  facing with the skill for directions. A mark is a bit of the maze block's 32 bytes at `+0x320`, set on every arrival by
  `R+0xC934` if the party has the skill of cartography, so it goes with the block when a map is kept.
- **Wizard Eye** (spell 23, flag `A4-0x165E`, `R+0xC934`, outdoors `OV4+0xFF38`): 7 by 7 squares, marked or not, in the
  place of the fight's panel, until the flag goes.
- **Choice of a member** (`OV4+0xC222`: a locked door, squares, spells offered): a party of one is not asked; who cannot
  act gets a notice and it asks again. The remake had let such a member try.
- **Saved games** (`R+0xAE44`): ten rows with the highest level in each; a row is marked first (again: unmarked), then
  taken with Enter or S.

Compared (`rules42.py`, the data segment blanked and filled with made-up maps, tables, names and strings; every window,
print, draw list, sound, changed byte and return value): generated 400 runs each of bash (176 broken open), dismiss
(206 dismissed), choice, view and saved games, 200 each of map and little map; committed 40 and 20. 0 different, 0
without verdict. Null controls (changed string, key, walls, might, harm, skills) fail as they should. **harness**
(`tools/mm3/{panel-buttons,automap,save-picker}.ts`). Not reached: a list past 1,999 words, where the program shows a
message of its makers and runs on past its buffer; the longest made-up map had 1,672.
Ours: X for Dismiss (D is a side step here); the shell's slots in the picker, a level only for games saved from inside,
the slot's name on the file line; two lines of report after a bash.

### 45.17 The frame round the view and the portraits (round 36)

- **Frame** (`R+0x86A8`, with every redraw): two edges, the compass with a needle for a party that knows directions, three
  figures of twelve steps (levitation in force; a wall that gives way ahead and the skill to see it; monsters near and
  the skill to feel them), and four gems for the protections against fire, electricity, cold and poison or acid (`A4-0x1322` on).
  400 made-up states equal as lists, 0 different. **harness** (`frame.ts` `borderList`). The remake had shown the bare
  frame until now. The steps are not counted in memory here; 200 ms each is ours.
- **Portraits:** `charpow.icn` on a member who is hurt, a frame for each kind of harm (`OV4+0xEF38`, `R+0x9F20`, bash);
  `spfx9.icn` on one who is healed, four frames with a redraw each (`OV8+0x8C`). 400 traps and 400 healings equal in place,
  frame and order. **harness** (`splats.ts`); for a monster's blow the place and frame were in the older vectors. They
  stand 400 ms and 120 ms a frame (ours) and are never state.
- With this no picture of a spell is known to be missing: missiles and bursts are in section 37, the little maps in 45.11
  and 45.16. That is a reading of the program's file names and their loaders, not a proof.
- **Browser pass (round 36):** headless Chromium, both picture sets: every button by mouse and by key, dismissing with an F
  key, save, picker from the panel and from the title; no console error. The locked door and its refusal were looked at
  through the view host only.
- **Fault mended:** some outdoor lists name a picture that is empty or missing in its sheet. Mirrored, such an empty picture made our painter
  loop for ever, which froze the page; it depended on the step of the animation being drawn. It is left out now (`paint.ts`;
  what the program's blitter does with one is not known).

### 45.18 The arena, the doors' pictures, a pack changed by a square (round 37)

- **Arena** (`OV5+0x2858`): the door is the service door's routine in its form for place 7: window (8,8,0xD8,0x84) with the
  picture in its frame, the square's question and the two buttons. Yes and no are each answered by words in the same window
  and a key; a fight left unfinished and a won one by the speaker's window (`OV5+0x23B2`) and a key. Compared
  (`rules43.py`, made-up state and strings): 1,000 whole runs, 2,042 waits, windows, words and picture lists equal, 0
  different; 120 of them committed. Null controls (words, window, picture place, number of wins, the answer) fail.
  **harness** (`arena-windows.ts`, `remake/arena-boxes.ts`). After a win the program brings the view back in five steps of a
  print; not ported (presentation).
- **The arena's words** come from a text file the archive holds without a listed name; the extractor had left it out, so
  the windows stood empty. It is found by its hash now, like the pictures (`extract.py`).
- **Doors' pictures** (`OV5+0x0000`, **code**): each pass of the wait loop draws the figures on the frame and the next
  frame of the picture, from a table of the data segment with 8 to 19 entries (`A4-0x3BAF`, `-0x3BA7`, `-0x3B94`,
  `-0x3B87`, `-0x3B7A`, `-0x3B6F`; the smithy counts 0 to 11, the arena keeps each of four frames four passes). The guild is
  heard (sound 0x18) at two of its steps. The tables are read from the user's program; 200 ms a step is ours, as for the
  figures. Speakers' faces stand still, in the program too.
- **Pack changes in square scripts**: `OV4+0xF08A` (clear a place) and `OV4+0xEFBA` (close the gaps) equal the program on
  1,000 made-up records, **harness**. They were ports from the listing before.
- All callers of the notice, the asker and the second notice (`R+0xBEF6`, `R+0x8A40`, `OV4+0xB6F8`) are now either in or
  the program's own debug, memory and file-error messages (census of the listing, **code**).

# Might & Magic II (Amiga) — Game Rules

Logic foundation for a browser remake's rules core, derived from the game's own 68000 code: the retail `mm2` executable (`data/mm2/amiga/data/mm2`, 181,524 B). No other port and no third-party reference code was used for any rule below; `docs/mm2/amiga/data-structure.md` (format work ported from Vairn/MM2) is used only for field *meanings*, and where the code disagrees with it this document says so (section 8). Written 2026-11-25; pass 2 (encounters, turn order, monster side, equipment, treasure, training, gates) and pass 3 (spells, item use, equip rules, clock) the same day.

**Method.** Single real routines run in a Unicorn 68000 core (`tools/mm2/rules_oracle/`, no OS/disk/chipset emulation; UI, text and key-wait callees are replaced by logging stubs) on synthetic state. Per call the harness records every byte the routine read before writing (the input footprint), every byte it wrote, the return value and each logged stub call. `tools/mm2/rules.ts` is a TypeScript port written from the disassembly; `tools/mm2/__tests__/rules.test.ts` runs it against a *strict* sparse memory seeded with only that footprint, so a port that reads state the game did not read, writes a different byte, draws the RNG in a different order or returns a different value fails. Every check has a **null control**: a deliberately wrong variant of the port must disagree with the vectors on at least one case.

**Address conventions.**
- `CODE+0xNNNN` = offset into the root CODE hunk (0x2593C bytes; = file offset − 0x28). The executable is an overlay file: root hunks CODE (153,916 B), DATA (8,604 B), BSS; the 15,544 B overlay hunk after `HUNK_OVERLAY` (file `0x28854`) holds the `spells.dat`/`items.dat` loader strings (SAS/C code calling the root hunk's libc through the A4 jump table) and is **not** loaded by the harness (13.9).
- `A4` = DATA base + 0x7FFE (SAS/C small data; set by `LEA SECSTRT_1+32766,A4` at CODE+0x24920). `-N(A4)` is a global. The window `A4-0x7FFE .. A4` is the DATA hunk followed *contiguously* by the zero-cleared BSS (CODE+0x248B0 clears 0x16D8 longs from `A4-24162`); everything the rules touch lives in it. Calls such as `JSR -31668(A4)` go through a jump table of `JMP abs.l` stubs at the start of DATA: target = `u32` at DATA + (0x7FFE + disp) + 2. `tools/mm2/rules_oracle/resolve_asm.py` annotates the IRA listing with the resolved targets (`=> F_22BC6`).
- Ints are 16 bit; C arguments are pushed right to left, the callee returns D0, the caller pops.
- Character records are 130 (0x82) bytes at `A4-10814`, **big-endian words in memory** (little-endian on disk; swapped on load). `charPtr(slot)` = CODE+0x477E = `A4-10814 + slots[slot]*130` with the party table `slots` = 8 × `u16` at `A4-31082` (`0xFFFF` empty), party size `u16` at `A4-31066`.

**Evidence grades.**
- **harness** — diffed against the game's real routine in Unicorn (vector counts below), with null controls.
- **code** — read from the disassembly at the stated address; not executed.
- **hyp** — inference; **open** — not derived (smallest next step in section 9).

Reproduce: `tools/mm2/rules_oracle/gen_vectors.sh` (needs a venv with `unicorn`; full vector sets go to the gitignored `tools/mm2/rules_oracle/generated/`, small committed subsets to `tools/mm2/rules_oracle/vectors/`); `npx vitest run tools/mm2/__tests__/rules.test.ts` uses the full sets when present and the committed subsets otherwise.

## MM2 rules status (build guide, updated 2026-12-05, pass 16)

What a remake rules core can take **as is**. Each unit is a real routine run in Unicorn and diffed against a TypeScript port with strict read/write-footprint parity and a null control; section numbers point to the rule text, vector counts are full sets (small subsets are committed in `tools/mm2/rules_oracle/vectors/`, about 200,000 vectors over 5 passes).

| Area | Verified (harness) | Where |
|---|---|---|
| RNG, `rand(lo,hi)` | LCG, hi+1 overshoot | 2 |
| Monster record | unpack (all 256 retail + synthetic), ability uses, initiative | 3.1, 10 |
| Encounter | group sizes, reinforcement pick, budget, generation loop, **call for help** | 10.1, 13.5 |
| Encounter prompt | surprise roll, Hide, Run, Bribe (Food/Gold/Gems) odds | 10.2 |
| Turn order / round | actor selection, ties, status decay, battle-over test, a member running | 10.3 |
| Monster turn | flee/morale, ability gate, melee vs ranged vs advance vs spell decision, target picks | 11.1-11.2, 4.1, 4.5 |
| Monster hits party | hit roll, damage, saves, death, all 30 special/condition effects; monster spell **verb table** | 4.1, 4.3, 11.3, 13.5 |
| Party hits monster | attack roll, crits, immunity, damage, death, removal, queue XP, quest flag, kill reward, XP award | 4.2, 4.6, 4.7, 11.4 |
| **Party spells** | cast command, dispatch (96 spells -> 43 non-combat + 53 combat handlers), `partyEffect` engine (resist / immunity / save / damage / condition / kill), dice and group-size helpers, **51 combat and 25 non-combat handlers** (damage, conditions, buffs, heals, cures, party edits) | 13.1-13.4 |
| Characters | stat bonus/sync, luck save, spell level/SP, training HP, XP needed per level, training cost, rest, **world clock and ageing** | 5, 12.2, 13.7 |
| Equipment | equip/unequip, AC; **equip command (class mask, alignment, cursed flag, 0xF0), compatibility, item use (charges, free cast, stat boost)** | 12.1, 13.6 |
| Treasure | treasure count, item roll, charges, use power | 12.3 |
| **Main loop (pass 11)** | the command dispatch, the loop head (wandering roll, water monsters, water hazard) and tail; step / turn / passability with the movement skills, borders, view cells, page cache; the rest command (pay, ambush, time, era return); search, the chest screen, trap pick, hand-over | 20 |
| **Sound and battle sub-screens (pass 14)** | the audio start-up, the sound player and note routines as audio.device request streams (no samples: a computed wave), the title tune; the battle menu's character sheet, quick reference, spell book and options screen with both pages | 23 |
| **Own screens (pass 15)** | every town service of opcode 0x0E and the explore commands C D E M Q / digit run whole (nothing quiet but the OS), both pages at every key wait; run at run time on the remake's own 68000 interpreter (`m68k.ts`, `cpu.ts`) | 24 |
| **View, sounds, host calls (pass 16)** | the view redraw CODE+0x53A0 (dark view, indoor / overland composers) with its clip blits and their picture handles; the battle rules' sound calls checked on the interpreter against eight battle units; the explore routines' map-loader calls applied | 25 |
| Spell gates and data | SP cost, gem gate, SP gate, combat-class gate, location gate; spells.dat vs dispatch tables (retail data); **paying the cost after a cast** | 6, 12.4, 13.8, 14.5 |
| **Overlay hunk (pass 4)** | mapped in the harness (A4 jump table already in DATA; file read and alloc stubbed); items/spells/monsters table loaders; **character creation** (free slot, class eligibility, stat roll, record build with HP/SP/age/food/start item, the whole race/alignment/sex/name dialogue); per-screen attrib record (source of the per-map bytes) | 14.1-14.3 |
| **World (pass 4)** | door unlock and bash; shop price and buy; 16 more non-combat spell handlers (Detect Magic, Location, Jump, Beacon, Fly, Teleport, Recharge, Duplication, Etherealize, Enchant, Restore Alignment, Surface, Rejuvenate, Town Portal, Resurrection, Uncurse) | 14.4-14.6 |
| **Pass 5** | Nature's Gate (57), Raise Dead (87); **undead engine** CODE+0xC028 for Turn Undead (54) and Holy Word (93) with the real monster_dies; the four monster spell leaves (spray1 0x1F414, hit1 0x1F632, cond 0x1F72E, cond2 0x1F896) with real damage/save/special; monster advance 0x10118; shop sell 0x1BC26 and paid examine 0x1B6E0; party pool payments (gold/gems/food 0x6ACE/0x6B9A/0x6C66) and sharing (0x7BBE/0x7CB0/0x7D3E); Hall of Training eligibility by a mid-function entry (CODE+0x20A54); null controls for every non-combat handler and every previously bare unit | 15 |

**Pass 6 (2026-11-26, `rules7.py` / `rules5.ts` additions, 14.2, 14.7, 15.6, 15.7):** exchange-stats OVL+0x201A (3,000), roster-screen party add/remove CODE+0x6E0 (3,000), chest disarm CODE+0x1AEC2 / 0x1AF6E (3,000 each), trap damage on the party CODE+0x1A90E with the real `damage_char` (3,000). Closed by census: starting gold = 0, roster-full is a message, no roster delete exists (corrected in pass 10: the viewer deletes, 19.4), food is consumed only by rest, the thief byte `+0x1E` has four readers (unlock, party average, disarm, display).

**Pass 7 (2026-12-04, `rules8.py` / `rules7.ts`, section 16): the event.dat script interpreter.** The cell trigger CODE+0x175E2 with the record parser, the handler runner (segment skip, era gate, opcode loop), all 51 opcode routines and their helpers, the deferred handlers of the location 60..70 records (loaded by the real CODE+0x92F2) and the no-match fight: `evcell` 2,987 vectors (synthetic event files, every opcode, every host call; 277 committed) and `evretail` 2,730 (every triplet of the user's event.dat, never committed), null controls (facing bit, era gate, token length table, the battle continuation).

**Pass 8 (2026-12-04, `rules9.py` / `rules8.ts`, section 17): the town services of opcode 0x0E.** Inn (1), Hall of Training (2), temple (4), mage guild (5) and blacksmith (6) run whole in Unicorn with key scripts (`svcinn` 600, `svctrain` / `svctemple` / `svcguild` / `svcshop` 3,000 each): door prompt, prices (heal, alignment, donation kept to 16 bits, spell offers per town and class), the blessing roll, free care for hirelings, guild membership, the four stock lists (list 2's plus counts by the calendar day), sell / examine, every key consumed. Null controls for each. The tavern, the special halls, vendors, traps and the control room are located (17.6), not harnessed.

**Pass 9 (2026-12-04, `rules10.py` / `tools/mm-classic/mm2/screen.ts`, section 18): the play screen.** The frame, status line, party lines, right panel (options / protection) and message line routines run whole with the graphics.library calls recorded as a 40 x 24 cell picture (`uiscreen` 2,000, synthetic inputs, hashes and pens only); the port reproduces every picture cell for cell from the same bytes and the executable's own strings. Code-read with it: the text-screen geometry (cell top at 8 row + 8, the font, the pens, the screen palette from `nwcp.32`), the explore key map (CODE+0x1482, cursor keys and keypad via CODE+0x22586), the encounter screen (CODE+0x12C6E). Open: the battle screen, the protection picture, the monster picture's placement, event-text windows (`mm-ui-layout-capture`).

**Pass 10 (2026-12-04, `rules11.py` / `rules9.ts`, section 19): the front end.** The roster screen CODE+0x826 with the character page, the inn's hand-over CODE+0x1A1F8, character creation OVL+0x277E (the whole screen: roll, exchange, the class / race / alignment / sex / name dialogue, the animation), the title menu loop OVL+0x2DDA, its three text pages, the roster viewer OVL+0x37FE (with delete and rename), the title animation OVL+0x2AC0 and the globe.32 unpack, run whole with key scripts and the **two drawing pages** recorded as cell pictures, a picture hash at every key wait (`feroster` / `fecreate` / `feview` 3,000 each, `feinn` / `feintro` 1,000, `femenu` 500, `fetext` 300, `feglobe` 60). Corrections: a roster delete exists (19.4); the roster screen's digits pick a town; numbers of ten digits and more print through a power table whose eleventh entry wraps (19.1). The copy-protection step is described (19.6), not run.

**Pass 11 (2026-12-04, `rules12.py` / `rules10.ts`, section 20): the main loop and the world round.** The main loop CODE+0xF1C run whole from its key read with key scripts (`mainloop` 3,000), passability with mountaineering / pathfinding / walk on water CODE+0x9424 (`mlpass` 3,000), the view cells CODE+0x19D6 (`mlcells` 2,000), the page cache CODE+0x2546 (`mlpages` 300), the rest command CODE+0x19E20 with the hirelings' pay, the ambush and `advance_time(0x55)` (`mlrest` 3,000), search and the chest screen CODE+0x1B19C with the trap pick and the hand-over (`mlchest` 3,000). The wandering roll is `rand(1, attrib +0x09) == 1`, void after a step; the rest's roll is the return to the present era, not an encounter (20.4); a fight's treasure waits in the found buffer for Search (20.5). Code: the map loader's area bytes (20.6). Open: the battle command menu CODE+0x119C2, the map loader whole.

**Pass 12 (2026-12-04, `rules13.py` / `rules14.py` / `rules11.ts` / `rules12.ts`, section 21): the party command menu and the town services II.** The party's battle command menu CODE+0x119C2 run whole for one member's turn with key scripts and the text screen recorded as a cell picture (`bcmenu` 3,000: footprint, keys, polls, host calls, the picture at every key wait and at the end; 3,000 / 3,000 agree), with its prompt, key filter, target prompt, spell picker and gates, item use, exchange pop-up (window layer and save-under), protection page, monster list and party lines. The services of opcode 0x0E not covered by pass 8, all harnessed whole with key scripts: tavern (3), skills (7), arena (8), the well (100), the trap and found-item squares 126..131, quests 201 / 202, the vendors 203..207, 226 and the control room's guardians (253) (`svc*` 1,000-3,000 each, 18 null controls). The remake's battle goes through the menu (`battleKey`), the services run in the 'service' mode.

**Pass 13 (2026-12-04, `rules15.py` / `rules13.ts`, section 22): the control room and the map loader.** The control room CODE+0x14EA4 after the guardians of service 253 run whole with raw-key scripts, idle polls and the picture at every key wait (`ctlroom` 300; the two constant words synthetic in every vector), the map loader CODE+0x1B2A run whole (`mlgoto` 3,000 synthetic, `mlgotoretail` 1,000 on the user's attrib.dat); the interpreter's tail after 253 and the game-over routine are code. The remake runs both (the 'control' mode, every screen change) and waits at the water hazard's key.

**Pass 14 (2026-12-04, `rules16.py` / `rules14.ts` / `rules15.ts`, section 23): sound and the battle menu's sub-screens.** The sound player CODE+0x6FB8 with CODE+0x77AA / CODE+0x76AC / CODE+0x738C / CODE+0x7532 and the audio start-up CODE+0x7070 / CODE+0x766E run whole with audio.device and dos recorded as a request log (`sndinit` 50, `sndplay` 3,000 synthetic, `sndretail` 400 on the game's own ten scripts, committed as request-stream hashes only); the title tune OVL+0x2AC0 mode 0 (`sndtune` 300, `sndtuneretail` 25). **The game has no sample bank**: every sound is a note script played on a waveform it computes. The character sheet CODE+0x907A and the options screen CODE+0x13CCE run whole from the battle menu (`bcsheet` 600, `bcopts` 600) with the picture on both pages at every key wait. The remake plays the sounds and the tune on the shell's audio stream and runs both screens in battle. Correction: the event opcode 0x1D's host call CODE+0x6798 is a timed wait, not a tune (23.1).

**Pass 15 (2026-12-05, `rules17.py` / `m68k.ts` / `cpu.ts`, section 24): the services' and explore commands' own screens.** The 21 service routines of opcode 0x0E (`pic*`) and the five explore commands (`exp*`: options, dismiss, exchange, M, sheet / quick reference) run whole with the window and text layers as the game's code and synthetic str.dat; 4,897 vectors, both pages at every key wait. The remake runs them on its own 68000 interpreter, which reproduces every vector (footprint, keys, calls, pictures); the engine draws the services' screens, the explore commands and the main loop's message line with the user's executable at run time.

**Pass 16 (2026-12-05, `rules18.py` / `sound-calls.ts` / `__tests__/rules18.test.ts`, section 25): the view, the battle's sounds, the explore commands' host calls.** The view redraw CODE+0x53A0 run whole with its clip blits logged with the whole frame (`view3d` 3,000, synthetic handles; 45 committed); the remake draws its 3D view from these blits and the user's `.32` pictures. The sound calls of the ported battle rules (CODE+0x6FB8 directly, or through the messages CODE+0xCB52 / CODE+0xD29C that sound 9) are marked in the ports and checked against the game's code on the interpreter over the existing battle units (21,900 vectors, 12,368 with a sound). The explore routines' map-loader calls (a spell cast from the sheet) run the verified loader inside the routine. Code: M is the auto-map (25.5), the search and rest messages (25.2).

**Open after pass 6:**
- `mm2-rules-world`: the party command menu CODE+0x119C2 (UI; key map recorded in 14.7) and the main command loop CODE+0xF1C; trap animation/picker are UI.
- `mm2-rules-chargen`: none.
- Party-attack target prompt (target 0xFF) and ranged/melee mode selection are UI.
- Not a gap: every spell handler of the 96 is now harnessed (combat 53, non-combat 43).

Corrections made in passes 2 to 5 are in sections 8, 11, 13, 14 and 15 (`> **Correction (date):**`).

## 1. Status summary

The status block at the top lists what is verified and what is open. Vector counts (full sets): pass 1 rng 4,008, monunpack 856 (256 retail + 600 synthetic records), bonus 256, luck 3,000, dmgchar 3,000, melee 3,000, pmelee 3,000, monspecial 2,000, killreward 2,000, partystrength 1,000, mspelldmg 2,000, sync 100, spelllevel 3,000, xpaward 1,500, train 3,000, rest 2,000, spellcost 3,006 = 36,726; pass 2 63,500 (sections 10-12: encgroup 3,000, moninit 1,500, battleover 1,500, encpick 3,000, encbudget 2,000, encgen 1,500, charflee 2,000, round 2,000, driver 2,000, mondeath / mondamage / questkill / resolve / tgtranged / tgtmelee / monturn 2,000 each, setcond 4,000, monspecial2 3,000, spellgate 3,000, equip / unequip / ac / lootitem / treasure / xpneed / traincost 3,000 each); pass 3 31,206 (section 13). Total 131,432.

## 2. Foundations (harness)

**RNG** — CODE+0x24048 `rand15()`: `seed = seed*0x41C64E6D + 0x3039 (mod 2^32)`, result `(seed >> 16) & 0x7FFF`; the seed is the `u32` at `A4-24802`. CODE+0x2407C `srand(w)` stores the zero-extended 16-bit `w`. This is the SAS/C runtime's generator, so a remake that seeds it identically reproduces the game's draws.

**`rand(lo, hi)`** — CODE+0x22BC6 (called 109 times; arguments pushed hi first, so `lo` is at `8(A5)`): if `hi <= lo` return `lo` **without drawing**; else `r = rand15()`, `k = 0x8000 / (hi-lo+1)` (unsigned 16-bit division), result `lo + r / k`. Because `k` is truncated the result can exceed `hi`: whenever `r >= k*(hi-lo+1)` (at most `hi-lo` values of `r` in 32,768, e.g. 0.2% for 1..100) it returns `hi+1`. Verified with 8 directed seeds per run whose first draw is >= 32760. Preconditions inherited from the 68k code: `0 < hi-lo+1 <= 0x8000`.

Several rules write `rand(10, 1009) / 10` (signed 16-bit divide, truncating) as a percentile d100 (1..100); others use `rand(1,100)` directly. Both appear below; they are not the same stream of values.

## 3. Monsters

### 3.1 Record unpack — CODE+0x4C8E `unpack_monster(slot)` (harness: 856 vectors, all 256 retail records)

`slotType[slot]` (`A4-4574`, `u8[11]`) is the `monsters.dat` record index of the monster in battle slot `slot`; the record (26 B) is fetched by CODE+0x99C4 from the loaded `monsters.dat` (pointer `u32` at `A4-30658`). The routine clears 0x38 bytes at `A4-4562` and decodes (record offset → working field; `inc` = the byte at that address is incremented, starting from 0):

| Record | Meaning | Working fields |
|---|---|---|
| 0x00..0x0D | name, each `& 0x7F` | `A4-4562..-4549` |
| 0x0E hp | `((c&0x3F)+1) * mul[c>>6]`, `mul` = `u16[4]` at `A4-29804` = {1,10,100,1000}, truncated to 16 bits | `u16 A4-4512` |
| 0x0F xp | `((c&0x1F)+1) * mul[(c&0x60)>>5]`, x1000 if `c >= 0x80` | `u32 A4-4510` |
| 0x10 treasure | bit7/6/5/2 -> inc `-4544/-4545/-4546/-4542`; `c&3` -> `-4541`; `(c>>3)&3` -> `-4543` | |
| 0x11 pabil | `c&0x1F` -> `-4540`; `tier[(c&0xE0)>>4]` -> `-4539`, tier = `u8[8]` at `A4-29796` = {0,10,20,35,50,75,90,100} | group-attack verb, ability chance % |
| 0x12 sabil | bit7/6/5 -> inc `-4525/-4526/-4536`; `c&0x1F` -> `-4537` | single-attack effect |
| 0x13 oabil | bit7 -> inc `-4513`; `(c&0x0F)+1` -> `-4535`, x10 (byte-truncated) if bit4; `(c>>5)&3` -> `-4534` | reinforcements |
| 0x14 speed | `c&0x0F`+1 -> `-4530` **(attacks per round)**; `c>>4`+1 -> `-4538` | |
| 0x15 picture | `c & 0x7F` -> `-4533` | |
| 0x16 ac | bit7/6 -> inc `-4524/-4523`; `(c&0x1F)+1` -> `-4532`, x10 **truncated to a byte** if bit5 | AC |
| 0x17 damage | bit7/6 -> inc `-4521/-4522`; `(c&0x1F)+1` -> `-4531`; if bit5: `250` when the value is > 25, else x10 | damage die |
| 0x18 speed2 | bit7/6 -> inc `-4519/-4520`; same decode -> `-4529` | initiative |
| 0x19 mres | bit0/1/2 -> inc `-4517/-4518/-4516`; `(c>>3)&3` -> `-4528`; `tier[c>>5]` -> `-4527` | |

Checked against `tools/mm2/monsters.ts` on all 256 retail records: hp, xp, ac, damage and initiative agree. Differences only on synthetic records: `monsters.ts` caps AC at 250 where the game does not (it x10-truncates to a byte: code 0x3F -> 64, not 250), and the game caps damage/initiative to 250 only when the base value is > 25. Retail never exercises either (no retail record has bit5 set with a base value > 25), so this is a codec-edge correction, not a data error.

Byte `0x14`'s low nibble is the attack count the melee roll loops over (section 4.1) — the data-structure note that it is "untraced" is now resolved.

## 4. Melee

### 4.1 Monster attacks a party member — CODE+0x10478 (harness: 3,000)

State: acting character slot `u8 A4-1272`; acting monster slot `u8 A4-1271`; `tierThr` = `u8[16]` at `A4-28438` = {40,45,50,55,60,65,70,75,80,90,100,120,150,250,100,200}; per-slot status `u8[11]` at `A4-1305`.
1. `dmg = 0; hits = 0; n = attacks per round (A4-4530)`.
2. `T = tierThr[recordIndex >> 4]` where `recordIndex = slotType[slot]` (so the threshold climbs with the monster's index, 16 monsters per tier).
3. `v = (AC <= T) ? T - AC : 5` with `AC` = character `+0x24`; **status bit 3 halves `v`**.
4. For each of the `n` attacks: `d = rand(10,1009)/10`; if `v > d` the attack hits: `hits++`, `dmg += rand(1, damage die (A4-4531))`.
5. **Status bit 2 halves the total damage.**
6. The routine then calls CODE+0xFF42 (UI text + damage application; reported by the port as `applyHit [dmg, hits]`). That routine also draws `rand(1,8)` to pick the attack verb string. (Superseded detail: the damage application is 4.3 and the special attack / condition path is 11.3; they were verified in passes 1-2.)

So a monster's chance to hit is `v` percent per attack (`T - AC`, or a flat 5% when the character's AC exceeds the tier threshold) — AC is a *positive-is-good* byte here.

### 4.2 Party member attacks a monster — CODE+0x111DA `partyAttack(target)` (harness: 3,000)

`mode = A4-24114` (0 melee, 1 ranged); candidate group size = `A4-1316` (melee) or `A4-30654` (ranged), capped at 10; if <= 1 the target is forced to 0 (target `0xFF` opens the interactive target prompt — not modelled). The target is unpacked (section 3.1). With `c` = the acting character (`A4-1269` slot), class `+0x0F`, level `+0x71`:
- `bonusToHit = level / u8[class]@A4-28478` {1,1,1,3,4,2,2,1}; `attacks = level / u8[class]@A4-28470 + 1`, {4,4,5,7,10,5,5,4} levels per extra attack.
- weapon bytes: damage die = `+0x4C` (melee) or `+0x4E` (ranged); a weapon bonus byte = `+0x4D` (melee) or `+0x4F` (ranged) feeds *both* totals below. An Archer (class 2) firing ranged keeps the `+0x4C` die and starts its damage bonus at `rand(1, min(level,100))`.
- accuracy `= weaponBonus + stat_bonus(+0x6F) + A4-31133`; damage bonus `= weaponBonus (+ the Archer roll) + stat_bonus(+0x6B)` (stat_bonus: section 5.1).
- per attack: `d = rand(1,100)`. `d < 6` hits, `d < 9` misses outright. Otherwise `t = (condition bit 0 of +0x26) ? 3 : 25`, `r = rand(1, min(t + bonusToHit, 250))`, `s = r + accuracy` (16 bit): `s > 255` hits, `s <= 10` misses, `((s&255) - A4-31141)` outside `0..127` (16-bit unsigned) misses, otherwise it hits iff `(s & 255) >= monsterAC`.
- hit: `dmg = (rand(1, weaponDie) + damageBonus) & 255`, a result `> 250` becomes 1; `hits++` and the total (16 bit) accumulates. After the loop the total gains `A4-31129` if anything hit.
- **Melee only** (`mode == 0`): `d = rand(1, 100 + min(+0x72, 100))`. Robber (class 5): `d > 90 or d < 5` doubles the total and sets crit=1. Ninja (class 6): `d > 94 or d < 5` quadruples the total and sets crit=2.
- Then CODE+0x11040 (messages + application) receives `[damage, hits, crit]`. Return value 1.

### 4.3 Damage to a character — CODE+0x4952 `damage_char(ch, dmg, pB, pA, pC)` (harness: 3,000 vectors: 662 conscious -> unconscious, 190 alive -> dead, 1,419 with no state change, 729 on an already dead/out character)

- Condition byte `+0x26 >= 0x80` (dead/stoned/...): nothing happens (no RNG).
- `*pA != 0`: `t = A4-31146 + char[+0x16]`; if `t >= rand(1,100)` the hit is negated entirely (the routine returns, *pA unchanged); else `*pA = 0`.
- `*pB != 0`: `luck_save(ch)` true -> damage / 2.
- `*pC` (damage type; `3` and `0xFF` mean none): `resist = A4-31145 + char[+0x17]` (type 1), `[+0x1C]` (2), `[+0x18]` (0) or `[+0x11+type]` otherwise; `resist >= rand(1,100)` -> damage / 4, else `*pC = 0`.
- damage > 0: clear the asleep bit (0x10); if the character is already unconscious (0x40) the condition becomes **0x81 (dead)**; else if `dmg < hp (+0x5E)`, `hp -= dmg`; else condition `|= 0x40` (unconscious) and `hp = 0`.
- the final reduced damage is always left in `A4-3852` (also for 0).

### 4.4 Luck save — CODE+0x48BA `luck_save(ch)` (harness: 3,000)

`r = rand(1,100)`: `r <= 5` fails, `r >= 95` passes. Otherwise `d = rand(1, level + 20)` (level = `+0x20`) and the save passes iff `stat_bonus(+0x15 luck) + level >= d` (a sum that wrapped below `level`, i.e. a negative bonus, becomes 2).

### 4.5 Monster ability gate — CODE+0x105B6 (harness: 2,000)

Returns 1 (and spends one use) iff status bit 6 is clear, uses left (`u8[11]` `A4-1283`) > 0 and `rand(1,100) <= abilityChance` (`A4-4539`, section 3.1, pabil bits 5-7).

### 4.6 Kill reward — CODE+0x10B70 (harness: 2,000)

For the monster in `A4-1309` that just died, using the unpacked treasure bytes:
- `A4-4542` set: gems (`u16 A4-16146`) `+= rand(1,10)`.
- `A4-4543 = k != 0`: `b = recordIndex`; `k==2`: `b >>= 4`; `k >= 3`: `b >>= 1`; `b += rand(1,b)` (byte); `bonus = rand(1,50) + 6`; `k==1` zeroes `b`; gold (`u32 A4-16144`) `+= bonus + (b << 8)` (the shift is 16-bit).
- `A4-4541 = t != 0` and `t >= best-so-far (A4-24105)`: `A4-24104 = recordIndex >> 4`, `A4-24105 = t` (the loot tier for the treasure roll).
- XP pool (`u32 A4-28614`) `+= unpacked XP (A4-4510)`.

### 4.7 End of battle XP — CODE+0x12430 (harness: 1,500; the non-UI part)

Sets `A4-30653 = 1`, `A4-31052 = 0`; runs the treasure award CODE+0x123B0 when `A4-24105 | A4-24104 != 0`. The pool is divided (unsigned, truncating) by the number of members with condition `< 0x80` and that share is added to the `u32` at `+0x62` of each such member. The pool variable is *overwritten with the share*.

### 4.8 Party power for encounters — CODE+0x11E58 (harness: 1,000)

Sum of every member's `u16 +0x74` (effective max HP) / 8, then by the byte at `A4-31150`: `0` -> /4, `1` -> /2, `3` -> x2 (`2` unchanged); `A4-28610` receives half the highest member level (`+0x71 >> 1`). Feeds encounter generation (consumers CODE+0x11F0A, hyp: the byte at `A4-31150` is a difficulty setting).

### 4.9 Monster-cast spell damage dice — CODE+0x1F6DC (harness: 2,000)

Adds `recordIndex >> 4` dice `rand(1, n)` to the accumulator `A4-3852` (not cleared first), then `x2 + 1`. Used by the monster spell dispatcher; the dice count is the monster's tier, not a caster level.

## 5. Characters

### 5.1 Stat bonus — CODE+0x4442 (harness: all 256 inputs)

`bonus(v) = -3 + #{ i : v > T[i] }` over the byte table `T` at `A4-29830` = {4,6,9,13,15,17,19,22,26,30,45,60,75,90,105,120} (a stat <= 4 is -3, 5-6 is -2 ... 121+ is +13), returned as a byte (0xFD = -3). Inputs > 120 read past the 16 listed entries (the following data bytes), which is part of the vector footprint.

### 5.2 Stat sync — CODE+0x4476 (harness: 100)

Copies stored stats into the working copies combat reads: `+0x6B <- +0x10` (might), `+0x6F <- +0x14` (accuracy), `+0x6D <- +0x12`, `+0x6C <- +0x11`, `+0x71 <- +0x20` (level), `+0x72 <- +0x23` (spell level), `+0x6E <- +0x13`.

### 5.3 Spell level and spell points — CODE+0x20064 `learn_spell_level(slot)` (harness: 3,000, 702 successes)

`w = level (+0x20)` for Cleric(3)/Sorcerer(4), `level - 5` for the other classes, then `w = w / 2` (arithmetic shift, only if `w > 0`). Refused unless `1 <= w <= 10` and `w > current spell level (+0x23)`; Paladin(1)/Archer(2) cap `w` at 7. On success: `+0x23 = +0x72 = w`; the first four entries of tier `w` of the clerical table (`A4-25762`, Paladin/Cleric) or sorcerous table (`A4-25794`, Archer/Sorcerer) — 4 bytes per tier, `0x80` = none, `> 0x2F` -> `-0x30` — are OR-ed into the spell book at `+0x51 + (n>>3)` with mask `1 << (n&7)`; **SP = (stat_bonus(INT for Sorcerer/Archer, else PERSONALITY) + 3) * w**, a bonus byte `>= 0xF2` counting as 0, stored in `+0x58` and `+0x5A`.

### 5.4 Hall of Training — CODE+0x20232 `train(slot, cost)` (harness: 3,000)

Hall index `u8 A4-31218`. Refused when the condition byte is non-zero or `cost > gold (+0x66)`. `cost == 0` instead grants `gold += gold/2` (cap 50,000), no payment. Else `gold -= cost`. Then `+0x20` and `+0x71` gain 1 level (saturating at 255); Robber/Ninja with `+0x1E != 0` gain 1 there too. **HP gain** = `classDie[class] * hallMul[hall] / hallDiv[hall]` (16-bit; tables `u16` at `A4-25818` = {12,10,10,8,6,8,8,15} for Knight..Barbarian, `A4-25838` = {1,5,2,3,2,2,5,3,4,3}, `A4-25828` = {2,5,3,4,3,12,10,10,8,6}), **+1 if the division left a remainder** (not for Cleric/Robber/Ninja), **+ endurance bonus** (`stat_bonus(+0x27)`, a byte `>= 0xF0` counting as 0), added to HP (`+0x5E`), base max (`+0x60`) and max (`+0x74`). Paladin/Archer/Cleric/Sorcerer then run 5.3. The XP requirement for training is *not* in this routine (open, section 9).

### 5.5 Rest — CODE+0x19B28 (harness: 2,000; the non-UI part)

Clears 13 per-rest flag bytes (`A4-31147..-31135`); then each member with condition `< 0x80`: condition `&= 0x0D`; age (`+0x21`) `>= 0x50` and `rand(1,100) < 50` -> dies of old age (0x81); HP 0 becomes 1; effective max HP (`+0x74`) = base (`+0x60`), or half of itself with condition bit 3; **only a member with food (`+0x25 != 0`) is processed further**: food -1; unless condition bit 2, HP = max HP; a member with a spell level gets SP (`+0x5A`) `= (stat_bonus(INT/PERSONALITY) + 3) * level (+0x20)`; stat sync (5.2); `+0x73 = +0x27`, `+0x70 = +0x15`, `+0x58 = +0x5A`. After the party: unless `A4-31158 == 9`, `rand(1,60) < 10` interrupts the rest (`A4-31158 = 9`, flags `A4-31058 = A4-31204 = 1`, redraw call).

Note the rest SP formula uses *level* (`+0x20`) where 5.3 uses the new spell level `w`; so the SP pool is `(bonus+3) * level` after any rest and `(bonus+3) * spellLevel` right after training.

## 6. Spells

Spell data in memory: 2-byte records at `A4-11006`, index = Sorcerer 0..47 then Cleric 48..95 (`CODE+0x79C6` computes the index from the chosen level/number via `u8[10]` tables at `A4-29662`/`A4-29653`).

**SP cost** — CODE+0x4BBC (harness: 3,000 mixed): let `b1` = record byte 1. Flat cost `b1 & 0x0F` if non-zero. Else `mult = (b1 & 0x30) >> 4`: `mult != 0` -> `level (+0x71) * mult`; `mult == 0` -> `8` (`10` if `b1 & 0x40`) `+ monster count (A4-30654, capped at 10 except for records 42 and 46 — A4-10922 / A4-10914 — which use it uncapped)`. Result in `u16 A4-16138`.

**Gem gate** — CODE+0x795C: gems needed = `byte0 & 0x3F`, `> 50` means 100 (`u16 A4-16136`); fails (UI message 5, return 0) when `+0x5C` is lower.

**SP gate** — CODE+0x79A0: current SP `+0x58` must be `>=` the cost in `A4-16138` (UI message 6 otherwise).

The remaining gates the cast command checks (CODE+0x78A8 combat class, CODE+0x790E map-flag gate) are harness-verified in 12.4; the cast command itself, the spell dispatch and the effects are section 13.

## 7. What a rules core can take from this

Combat round skeleton (all of it harness-verified): encounter generation and the prompt (10.1-10.2) -> turn order and round loop (10.3) -> per actor either the monster turn (11.1: flee, ability gate, melee 4.1 / ranged / advance / spell 13.5) with `damage_char` (4.3) and the 30 special effects (11.3), or the party action: attack (4.2), cast (13.1-13.4) or use an item (13.6) -> damage to monsters, death, removal and the kill reward (11.4, 4.6) -> end of battle XP (4.7) and treasure (12.3). Out of combat: rest (5.5), training (5.4, 12.2), spell level (5.3), the clock (13.7), equipment (12.1, 13.6). Not yet derived: the party command menu CODE+0x119C2 (stubbed), shops, doors/traps/food/skills, character creation, and the open spell handlers (status block).

## 8. Corrections to earlier claims

> **Correction (2026-11-25):** `docs/mm2/amiga/data-structure.md` section 5 / `tools/mm2/roster.ts` label the HP fields `+$5E` "HP max", `+$60` "HP temp", `+$74` "HP current" and `+$58` "SP max", `+$5A` "SP cur". The game's code uses them the other way round: damage subtracts from `+0x5E` (4.3), rest copies `+0x74` into `+0x5E` (5.5), training adds to all three (5.4) and `+0x60` is the base maximum that rest copies into `+0x74`; the SP gate spends `+0x58` and rest sets `+0x58 = +0x5A`. Correct reading: **`+0x5E` HP current, `+0x60` base max HP, `+0x74` effective max HP (halved by condition bit 3); `+0x58` SP current, `+0x5A` SP max.** Fresh starters have them equal so the roster fixture cannot tell them apart. `roster.ts` field names are left as the format codec's (on-disk) names; its docs should be read through this correction.

> **Correction (2026-11-25):** `+0x62` is experience (XP award 4.7 adds the share there) and `+0x66` is gold (training reads and charges it); the previously parenthesised "XP / gold" order is right. The routine at CODE+0x1456E (x3 move of `+0x66` into `+0x62`) was not traced here; it is *not* an XP split.

> **Correction (2026-11-25):** the monster record's `0x14` low nibble is not "untraced": `+1` it is the number of attacks per round the melee roll loops over (3.1, 4.1). `0x14`'s high nibble +1 is stored in `A4-4538` (consumer still unidentified).

> **Correction (2026-11-25):** `tools/mm2/monsters.ts` `decodeMonsterStat` (AC/damage/initiative) caps every value at 250; the game truncates AC x10 to a byte and caps damage/initiative at 250 only when the base value is > 25 (3.1). Identical on all retail records.

> **Correction (2026-11-25):** the roster/in-memory record carries working copies at `+0x6B..+0x73` that combat reads (stat sync 5.2), and the weapon bytes the attack roll uses are `+0x4C..+0x4F` — inside the range data-structure.md labels "spellbook bitmask `$4C..$57`". The spell book written by 5.3 lands at `+0x51..`, so those four weapon bytes overlap the first bytes of that range as documented; one of the two readings is wrong (hyp: the weapon bytes are derived equipment values, recomputed when equipment changes; the spell book then starts at `+0x51` rather than `+0x4C`). **Resolved in pass 2 (12.1): confirmed (harness).**

> **Correction (2026-11-25, pass 3):** the pass-1/2 pointer "party cast handlers ~CODE+0x1AB0C / 0x1AC94" was wrong: CODE+0x1AB0C is the "pack is full / you found ..." routine that files rolled treasure into the backpack (12.3), not a spell handler. The cast handlers are CODE+0xA812..0xC9B6 (13.4), reached through the dispatchers CODE+0xCD90 / 0xCFD0. Likewise `special` CODE+0x1042C is a monster special-attack message leaf and `advance` CODE+0x10118 is the monster's step forward, neither is a spell routine.

> **Correction (2026-11-25, pass 3):** `tools/mm2/spells.ts` decoded `spells.dat` byte0 as "bit 0x10 special cost, low nibble gems" and byte1 bits 6-4 as the SP multiplier. The game uses `byte0 & 0x3F` gems (above 50 = 100; retail has 20, 50 and 63 = 100) and byte1 bits 5-4 as the multiplier with bit 6 choosing the monster-scaled base; `spells.ts` is fixed and its item "use power" boost table gained alignment (selector 4) and SP (7). The boost amount is also the slot's enchant byte plus the nibble (13.6).

## 9. Open (TODO ids in `docs/mm2/TODO.md`) — pass 1 list, superseded by the status block at the top

- `mm2-rules-initiative` — turn order (`A4-1294[slot]`, party initiative) and the round loop (CODE+0x12A22, 0x12C6E); flee/surprise odds.
- `mm2-rules-monster-special` — monster special attacks and status effects: CODE+0xFD8C (`monster_special`, sabil effect roll with `u8[16]` at `A4-28422`), CODE+0x1F27E (set condition), the group-ability handlers; condition-bit meanings beyond 0x10/0x40/0x80.
- `mm2-rules-monster-damage` — applying damage to a monster (CODE+0x10EAC), death handling (0x10E5E, 0x10CCE compaction), the message/application routine CODE+0x11040 (`resolve`).
- `mm2-rules-encounter` — encounter generation: group count (CODE+0x11D0C), monster pick and reinforcement (CODE+0x11F0A), tier tables.
- `mm2-rules-spell-effects` — per-spell effects (monster dispatcher CODE+0x1FB4E, party handlers around CODE+0x1AB0C/0x1AC94), combat/outdoor gates, spell list cross-check against `tools/mm2/spells.ts`.
- `mm2-rules-training-gate` — XP needed for each level and who calls CODE+0x20232 (event VM / Hall scripts), and the XP table.
- `mm2-rules-equipment` — derivation of `+0x4C..+0x4F` and `+0x24` (AC) from items, item use/charges, curse/class restrictions; the `+0x4C..+0x57` overlap (section 8).
- `mm2-rules-treasure` — CODE+0x123B0 treasure roll from the tier recorded by 4.6.
- `mm2-rules-world` — traps, door bash/unlock (Vairn cites CODE+0x9C2A/0x20D6E), food consumption, skills; overland passability is `mm2-overland-passability-0x9424`.
- `mm2-rules-chargen` — character creation and the overlay hunk (not loaded by the harness).

## 10. Encounters, initiative and the round loop (pass 2)

Ports: `tools/mm2/rules2.ts`; vectors `tools/mm2/rules_oracle/{encgroup,moninit,battleover,encpick,encbudget,encgen,charflee,round,driver}`; tests `tools/mm2/__tests__/rules2.test.ts`. Same strict-footprint method and null controls as passes 1; the harness gained stub *write recording* (a stub's side effects are part of the write footprint) and quiet stubs (UI calls that are not logged).

Per-slot monster arrays (11 slots, set by CODE+0x11C2C `init_slot`): status `u8 A4-1305`, initiative `u8 A4-1294` (record byte 0x18 decode), **ability uses left `u8 A4-1283` = record speed byte high nibble + 1** (the `A4-4538` field of 3.1, now identified; 4.5 spends it), hit points `u16 A4-1338` (record hp). Acted flags: monsters `u8 A4-24138[10]`, party `u8 A4-24128[8]`. Party working initiative = character `+0x6E` (stock `+0x13`, stat sync 5.2).

### 10.1 Encounter generation (harness)

- **Budget** CODE+0x12072 (harness: 2,000): complete (`A4-28609 = 1`) when `sum >= partyPower` (`A4-28618`, 4.8) where each monster adds `(recordIndex >> 4) + 1` (monsters beyond the 10 visible slots each add slot 10's value), or the monster count `>= A4-22032` (a map byte: the map's monster limit, hyp), or `>= 250`.
- **Add a group** CODE+0x11F0A (harness: 3,000): `a = u8[4]@A4-28608[difficulty A4-31150] + partyHalfLevel (A4-28610) + 1 + (d100 < 61 ? 0 : < 81 ? 1 : < 96 ? 2 : 3)`, `a = min(a, 14)`, `a = rand(1, a)`, clamped to the map's tier range `[A4-22030, A4-22031]`, **record index = (a-1)*16 + rand(1,16) - 1**; the record's reinforcement count (`oabil`, `A4-4535`) gives `n = rand(1, count)` copies placed in free slots (< 11); the surplus is added to the monster count anyway (queued, cap 0xF0, wrap to 0xFA).
- **Generate** CODE+0x1213E (harness: 1,500): add a group, re-check the budget, until complete.
- **Group sizes** CODE+0x11D0C (harness: 3,000): melee group `A4-1316` = (if unset) indoor/dungeon (`A4-31202 == 0`) `3 + rand(10,39)/10`, else `partySize/2 + rand(10,69)/10`; surprise 2 halves it, surprise 3 doubles it; capped to the monster count and 10. Party front rank `A4-24141`: dungeon `(3 + rand(10,79)/10) >> 1`, else party size (and for 6+ members `rand(10,39)/20 + party - 2`); surprise 3 x2; surprise 2 `(party < 2 ? 2 : party) - 1`; capped to party size.
- **Slot init** CODE+0x11C82 (harness: 1,500): clears the four per-slot arrays, then `init_slot` for slots `0..min(count,10)` (a count above 10 initialises all 11).

### 10.2 Encounter prompt, surprise, hide, run, bribe (harness: 2,000 with 300+ bribe attempts)

CODE+0x12C6E: the prompt is `A-Attk  B-Bribe  H-Hide  R-Run` (in-game strings). The monster list is the leading non-zero entries of the slot table (id 0 terminates; a non-zero slot 10 adds the queued count); unless `A4-31083 >= 0x80` (scripted encounter, the bit is stripped) the list is topped up by 10.1. Messages "You surprised the monsters!" / "The monsters surprised you!".
- **Surprise roll** (only when `A4-31083 == 0`): `d = rand(1,100)`; `d <= 40 and d <= avgThief` -> **2 = the party surprises** (monster melee group halves); else unless the "no ambush" flag `A4-31142` is set and `d >= 90` -> **3 = the monsters surprise** (no prompt, the fight starts at once, melee group doubles). `avgThief` = CODE+0x4B60: party average of character byte `+0x1E` (16-bit sum / party size, capped 255) kept in `A4-24142`.
- **Hide (H)**: `d < avgThief` -> the encounter is avoided (`A4-30653 = 1`), else the party must Attack.
- **Run (R)**: always succeeds after surprise 2; otherwise `rand(1,100) < A4-22029` (a per-map byte, hyp: loaded with the map); success calls CODE+0x11646 (`retreat`: moves the party back, members with condition `>= 0x10` become dead 0x81 unless `A4-1315`), failure forces Attack.
- **Bribe (B)**: sub-key 1 Food / 2 Gold / 3 Gems, then a number prompt `v`. Food and Gems require `lowbyte(v) >= recordIndex of the first monster`; Gold uses `lowbyte(v) + highbyte(v)` (computed but not compared). Success needs the first monster's matching treasure flag (record `0x10` bits 5/6/7 -> `A4-4546 / -4545 / -4544`, 3.1), `d >= A4-22025` (map bribe threshold, hyp) and the payment routine (CODE+0x6C66 food with the low byte, 0x6ACE gold with `v`, 0x6B9A gems with `v`) accepting; the fight is avoided. Failure falls to Attack. The payment routines are stubs here: their own rules are **open** (`mm2-rules-treasure`).

### 10.3 Turn order and the round loop (harness: 2,000 with scripted action effects)

CODE+0x12A22 `fight()`. Setup: group sizes (10.1), slot init (10.1), the acting character `A4-1272 = rand(1, partySize) - 1`. **Each round**: clear all acted flags; for each monster `i < min(count,10)` with any status bit besides bit 0: `status = status & ((rand(1, recordIndex) & 0xFE) ^ 0xFE)` — a status bit survives a round only while the matching bit of a `rand(1, recordIndex)` roll is clear, so statuses wear off faster on higher-tier monsters, and bit 0 never survives. **Actor selection**: the unacted monster with the highest initiative `A4-1294[i]` (first wins ties, must be > 0) and the unacted party member with the highest `+0x6E` (first wins ties, must be > 0); the **party acts when its initiative is >= the best monster's** (ties go to the party), else the monster acts; when neither exists the round ends. After every action the battle-over test (CODE+0x13282: no monsters, empty party, `A4-1315` set, or no member with condition `<= 0x10`) runs; at the end of the round it runs again and a new round starts if it is clear. Order within a round is therefore deterministic from stats; the only randomness is the status decay. The real action routines (party CODE+0x119C2, monster CODE+0x1064C) are **stubs** in the vectors: a stub models only the acted flag (the monster action also sets `A4-1309`) plus one scripted effect (flag, kill, status, initiative edit); everything an action does beyond that is open (monster turn: see section 11, party commands: `mm2-rules-spell-effects`). After the loop: no monsters -> the XP/treasure end (CODE+0x12430, 4.7); else if `A4-24140` (a member ran) or `A4-1315` -> `retreat` (10.2).
- **A member runs** CODE+0x116B0 (harness: 2,000): `rand(1,100) < A4-22029` -> `A4-24140 = 1`, party size -1, the last member (slot and acted flag) moves into the runner's slot, `A4-24141` clamped, acting character reset.

## 11. Monster side: turn, targeting, special attacks, damage and death (pass 2)

Ports: `tools/mm2/rules3.ts`; vectors `mondeath, mondamage, questkill, resolve, tgtranged, tgtmelee, monturn, setcond, monspecial2`; tests in `rules2.test.ts` (same method as section 10: UI is stubbed, never the rules).

### 11.1 The monster's turn — CODE+0x1064C (harness: 2,000; the leaf actions are logged stubs)

`slot = A4-1271`; its acted flag is set, the record is unpacked, then:
1. `status & 0x30` (asleep 0x10 / held 0x20): the monster does nothing.
2. `status >= 0x80`: applies the lingering party effect `A4-1313` (tables `A4-28454` u16[] / `A4-28446` u8[]), no attack. (`partyEffect`, CODE+0x10894, open.)
3. `status & 0x40`: does nothing (message).
4. **Flee** (unless `A4-1314`): `fleeThr = u8[4]@A4-28442[record oabil bits 5-6 (A4-4534)]`; if `fleeThr < partyHalfLevel (A4-28610)` and `rand(1,100) <= 50` the monster **leaves the fight** (removed from the slot table, no XP/loot, 11.4).
5. Otherwise the **ability gate** (4.5: needs uses > 0, status bit 6 clear, `rand(1,100) <= pabil chance`; spends one use) decides: **gate fails** -> if `slot < A4-1316` (inside the melee group) a **melee attack** (target pick 11.2, roll 4.1); else if the record's sabil bit 6 (`A4-4526`) and `rand(1,100) <= 80` a **ranged attack** (target pick 11.2, roll 4.1 with `A4-24114 = 1`); else it **advances** (CODE+0x10118: may call reinforcements — once per battle (`A4-24139`) a monster of the same kind as slot 10 with the reinforcement bit (`A4-4513`) and `10 < count < 110` adds `count - 10` more). **Gate passes** -> the record's group verb `v = A4-4540` (0..31; names in the game's own table at `A4-28246`: sprays poison, sprays acid, casts a curse, breathes fire/lightning/cold/energy/gas/acid, explodes, gazes, drains magic, drains spell level, vaporizes valuables, juggles party, energy blast, sleep, lightning bolts, fireballs, fingers of death, disintegrate, super shock, dancing sword, incinerate, and invokes power, implosion, inferno, pain, silence, frenzies, paralyze): `v < 0x0F`, `0x1D` or `>= 0x1F` cast through the spell dispatcher (CODE+0x1FB4E, open); other `v` run CODE+0x1042C (`special`, open) when `status & 2`, else the spell dispatcher too.

### 11.2 Who a monster hits (harness: 2,000 each)

- **Melee target** CODE+0x103BA: rotates the acting-character pointer `A4-1272` through the front rank `A4-24141` (the number of exposed members, set by 10.1), growing the rank by one (cap party size) each time the walk has gone round it, until it lands on a member with neither the unconscious (0x40) nor dead (0x80) bit.
- **Ranged/spell target** CODE+0x10332: `rand(1, partySize) - 1`, then the next living member scanning forward. **Quirk (code bug, reproduced):** when the scan wraps past the last slot the dead/alive test still uses the *stale pointer* of the slot that was one past the end, so slot 0 can be returned while dead (and after a wrap the loop re-enters with `r = 0`). It also resets `A4-1272` to 0 whenever it is >= party size.

### 11.3 Special attack effects — CODE+0x0FD8C and CODE+0x1F27E (harness: 3,000 + 4,000)

After a melee hit (not ranged, not when `A4-1270`, target not dead): hit chance `tier + u8[16]@A4-28422[tier] >= d100` (`tier = recordIndex >> 4`, byte add); sabil bit 5 (`A4-4536`) gives the target a luck save (4.4) that cancels it; effect id `A4-4537` (record sabil low 5 bits) `>= 0x20` does nothing, `0x1F` becomes `rand(1,30)`. A target already unconscious or dead widens the front rank. The effect then goes through `set_condition` (also the target of spell effects on party members); **all 30 effects are harness-verified**:

| id | message | rule |
|---|---|---|
| 1 | lost gold | roster index < 24 only; save +0x1E; `+0x66` (u32) -= 0x10000 / 0x100 / 1 by magnitude |
| 2 | lost gems | save +0x1E; `+0x5C` -= 0x100 or 1 |
| 3 | is poisoned | save +0x1C; cond \|= 0x08 |
| 4 | is diseased | save +0x1C; cond \|= 0x04 |
| 5 | falls asleep | save +0x1B; cond \|= 0x10 |
| 6 | is cursed | save +0x16; cond \|= 0x01 |
| 7 | is silenced | save +0x16; cond \|= 0x02 |
| 8 | is paralyzed | save +0x1C; cond \|= 0x20 |
| 9 | collapses | save +0x1C; cond \|= 0x40 (unconscious) |
| 10 / 11 / 12 | dies / turns to stone / is eradicated | no save; cond = 0x81 / 0x82 / 0xFF |
| 13 | lost item | save +0x1E; first non-empty backpack slot cleared, the rest shift down (three 6-byte arrays at `+0x3A`, `+0x40`, `+0x46`) |
| 14 | lost backpack | save +0x1E; all 6 slots cleared |
| 15 / 16 | lost food / all food | save +0x1E; `+0x25` halved / zeroed |
| 17 / 18 | lost all gold / gems | as 1 / 2, zeroed |
| 19 | lost valuables | food, gems, gold (three separate saves) |
| 20 / 21 | is aged | `+0x21` += 1 / 5, cap 200, no save |
| 22 / 23 | lost statistics | working stats (`+0x6B..+0x71`, via table `A4-26232`) -= 2 / halved; an underflow kills |
| 24 | lost statistics | one random base stat `+0x10..+0x15` -= 1 (dies at 0) |
| 25 / 26 | lost level | working level `+0x71` -= 2 / half |
| 27 | lost experience | `+0x62` -= rand(1,80)+20 (floor 0) |
| 28 | items scrambled | save +0x1E; each backpack item id below 0xD0 is replaced by `rand(1,0xCF)` |
| 29 | lost spell points | save +0x1A; `+0x58` = 0 |
| 30 | is assassinated | save +0x1E; HP (`+0x5E`) = 0 and cond \|= 0x40 |

A save succeeds (the effect takes) when `d100 >= resist byte`, so a *high* byte protects; byte 0 always takes. The condition bit meanings (0x01 cursed, 0x02 silenced, 0x04 diseased, 0x08 poisoned, 0x10 asleep, 0x20 paralyzed, 0x40 unconscious, 0x80+ dead/stone/eradicated) come from the game's own message strings paired with the harness-verified masks; rest (5.5) clears 0x02/0x10/0x20/0x40 and keeps 0x01/0x04/0x08.

### 11.4 Applying damage to monsters and death (harness: 2,000 each)

- **Party hit applied** CODE+0x11040: immune (no damage) if the monster's record byte `0x19` field `A4-4528` is non-zero and `A4-4528 - 1 == attacker sex byte (+0x0C)` (field 1 = male attackers have no effect, 2 = female, 3 = none), or the mres bit 2 `A4-4516` is set; otherwise a non-zero total goes to damage.
- **Damage** CODE+0x10EAC: status byte wiped unless `> 0x80`, then bit 4 cleared and bit 0 set; `hp > damage` -> `hp -= damage`, else the monster **dies at damage >= hp** and `A4-3852` becomes 0xFFFF.
- **Death** CODE+0x10E5E: quest bookkeeping (CODE+0x10C66: a party member whose `+0x78` equals the victim's record index and whose `+0x7C` bit 0 is set gets `+0x7C` bit 1 set; hyp: quest target), kill reward (4.6), removal CODE+0x10CCE (count -1, melee group clamped, per-slot arrays shift down), and for slot 10 (the aggregate of queued monsters) the XP of all `count - 9` queued monsters is awarded at once and the count reset to 10.

> **Correction (2026-11-25):** section 3.1 / the record decode: the speed byte `0x14` high nibble + 1 (`A4-4538`) is the monster's **ability uses per battle** (copied to `A4-1283[slot]` at battle start, spent by the gate in 4.5), not an unidentified field.

> **Correction (2026-11-25):** the surprise odds in section 7 ("`rand(1,100) <= 0x28` and `<= A4-24142` -> surprise 2, `>= 0x5A` -> 3, hyp") are now harness-verified (10.2) with the missing pieces: `A4-24142` is the party average of character byte `+0x1E`, 2 means *the party* surprises, 3 means the monsters surprise (suppressed by `A4-31142`).

> **Correction (2026-11-25):** the "monster call-for-help/morale" gap: MM2 does have a morale check (11.1 step 4) and a once-per-battle reinforcement call (11.1 step 5).

## 12. Equipment, treasure, training, spell gates (pass 2)

### 12.1 Equipment (harness: equip 3,000 / unequip 3,000 / AC 3,000; items synthetic)

Character item layout (`+0x28..+0x4B`, three 6-byte arrays per group): **equipped** ids `+0x28`, `+0x2E` (second array), enchant/flags `+0x34` (`& 0x3F` = enchant); **backpack** ids `+0x3A`, `+0x40`, `+0x46`. The items.dat record table is `A4-16126` (256 x 20 B: `+0x0E` bonus byte = stat index (high nibble) and amount (low nibble), `+0x0F` use power, `+0x10` damage / armour value). **Item classes by id**: 1..0x5B melee weapons, 0x5C..0x72 ranged weapons, 0x73..0x9F armour.
- CODE+0xF36C `equip_item(ch, slot)`: melee weapon -> `+0x4C` = record `+0x10`, `+0x4D` = enchant; ranged -> `+0x4E` / `+0x4F`; armour -> the AC accumulator `+0x1F` gains enchant and record `+0x10` (saturating at 255); then the item's stat bonus (record `+0x0E`: stat `+0x10 + type` and its working copy `+0x6B + type` for type <= 5, by `enchant + amount`, saturating) and the AC recalculation. CODE+0xF270 `unequip_item` clears the weapon bytes, subtracts the armour (floor 0) and removes the stat bonus (CODE+0xF110).
- CODE+0x67E6 `recalc_ac`: for every member **AC (`+0x24`) = clamp(stat_bonus(`+0x13`, a negative counted as 0) + `+0x1F`, 0..255)**. A positive-is-good byte (4.1).

> **Correction (2026-11-25):** the overlap question in section 8 is resolved: `+0x4C..+0x4F` are the derived weapon bytes (rewritten at equip); the spell book is **6 bytes at `+0x51..+0x56`** (48 spells; section 5.3 writes `+0x51 + (n>>3)`, `n < 48`), so data-structure.md's "`$4C..$57` spellbook" was too wide. `+0x50` and `+0x57` are not traced.

### 12.2 Hall of Training

- **XP needed** CODE+0x20796 (harness: 3,000): for the next level `L = level + 1` (cap 255), Paladin/Archer/Sorcerer/Ninja use the second row of `u32[2][9]` at `A4-25998` (levels 2..10), the others the first; above level 10 the requirement grows by 0x2EE00 per level (11-13), 0x5DC00 (14-15), 0xBB800 per level for 16-20, 0x177000 for 21-30, 0x2EE000 for 31-50, 0x190000 for 51-75 and 0x5DC000 per level above 75 (the table is cumulative). Training is allowed when `+0x62 (XP) >= XP needed` (CODE+0x20988, **code**).
- **Cost** CODE+0x2073A (harness: 3,000): 0 for roster index >= 24 (hirelings), else `hallMul[hall A4-31218] * (level+1) * 50` gold; then `train` (5.4) charges it and grants the level.

### 12.3 Treasure (harness: loot item 3,000, treasure 3,000; items synthetic)

CODE+0x123B0: `d = rand(1,100)`: `< 11` -> 3 items, `< 46` -> 2, `< 91` -> 1, else none. Each item lowers the loot tier `A4-24105` (set by the kill reward, 4.6) by one while it is above 0, then CODE+0x12206 rolls it: tier capped at 2; `d100` picks the first row of the `u8[7]` thresholds at `A4-28118`; item id = row base `u8@A4-28108[k*4]` + `rand(1, u8@A4-28108[k*4 + tier + 1])`. Charges: items whose bonus byte is not 0xF0, with the kill tier index `A4-24104 >= 2`, roll `rand(1,7)` (replaced by `rand(1, tierIndex)` for 2..12, `rand(1,21)+11` for 13); a result `>= 5` gets flag bits (`d100 < 41` -> 0x80, `< 71` -> 0x40, else 0xC0). Use power: `u8@A4-28111[tier]` when the record's `+0x0F` is non-zero. Results land in `A4-16156[i]` (ids), `A4-16153[i]` (charges/flags), `A4-16150[i]` (use power), where the chest/treasure UI picks them up (**open**).

### 12.4 Spell gates (harness: 3,000)

- CODE+0x78A8: spells.dat byte0 bits 6-7 = 0 anywhere, 1 combat only (`A4-31154 == 2` is "in combat"; set by the round loop), 2 non-combat only, 3 never (messages 3 / 2).
- CODE+0x790E: byte1 >= 0x80 spells are allowed when `A4-31202 == 1` (hyp: overland), otherwise only when the map's 16x16 bit map at `A4-22010` (bit `x & 7` of byte `y*2 + (x > 7)`, party position `A4-31217`/`A4-31216`) is clear (message 4 otherwise). The flagged spells are the outdoor family (Eagle Eye, Fly, Walk on Water, the Transmutations, Nature's Gate, Sand Storm, Meteor Shower, Star Burst, Moon Ray), so `tools/mm2/spells.ts`'s "outdoor-only" label for byte1 bit 7 is right in spirit but the rule is a per-square map flag, not an absolute ban.

## 13. Spells, item use, equip rules and the clock (pass 3)

Ports: `tools/mm2/rules4.ts`; vectors `tools/mm2/rules_oracle/rules4.py` (units below, full sets in the gitignored `generated/`, ~230 KB of subsets committed in `vectors/`); tests `tools/mm2/__tests__/rules4.test.ts` (28, each unit with a null control). Method as before: the real routine under Unicorn, UI/key leaves stubbed (quiet or logged with scripted answers stored in the vector), strict read/write footprint. Everything the handlers do to monsters goes through the **real** `partyEffect` / `unpack_monster` / RNG; only `damage_monster` (CODE+0x10EAC) and `monster_dies` (0x10E5E, both verified in 11.4) are logged stubs here, with the kill outcome scripted.

Vector counts (full sets): castdisp 206, anywhere 2,000, dicedmg 2,000, maxtargets 2,000, castroute 2,000, partyeffect 2,000, cbspell 3,000, ncspell 3,000, monspell 2,000, itemuse 2,000, canequip 2,000, equipcmd 3,000, clock 3,000, callhelp 3,000 = **31,206**; with passes 1-2: 131,432.

### 13.1 Dispatch (harness)

A spell is a number 0..95: Sorcerer 0..47, Cleric 48..95 in `spells.ts` order (verified: the handler of every spell does what its name says, table below). Two 16-bit-relative jump tables select the handler:

- **Combat dispatcher** CODE+0xCFD0: spells 2..93 through the table at CODE+0xD186 (92 words; the index is `spell - 2`, anything else does nothing).
- **Non-combat dispatcher** CODE+0xCD90: spells 0..95 through the table at CODE+0xCEF6 (96 words; the default target CODE+0xCFCC does nothing).

Each spell has a handler in **exactly one** table (43 non-combat + 53 combat = 96; harness: 206 vectors incl. out-of-range numbers). The assignment is the spells.dat class (byte0 bits 7-6, 12.4): class 1 ("combat only", 53 spells) is in the combat table; class 2 (31, "outside combat only") and class 0 (12, "anywhere") are in the non-combat table. Class-0 spells stay on the non-combat handlers even in a fight: CODE+0x13708 (harness 2,000) returns 1 when the spell is one of the 12 words at `A4-28040`, and the cast command picks the dispatcher with it. With the retail `spells.dat` the test asserts the partition (class counts 12 / 53 / 31 / 0).

**Cast command** CODE+0x13AE2 `cast(ch, spellByte)` (harness 2,000): `spell = (spellByte & 0x7F) - 1` (so an item's use power 0x81 = spell 0); the combat gate and location gate of 12.4 run (messages 3/2/4); then `A4-18380 = ch` (the caster every handler reads), `A4-16140 = 1`, `A4-31209 = 1`, `A4-1342 = 0`, `A4-1339 = 0`; the dispatcher runs; then `A4-16140 = A4-31064` and `A4-31209 = 0`. **`A4-31064` = 1 means "the spell happened"**: every handler sets it on success, the pickers clear it first. `A4-16140 != 0` makes every confirm prompt auto-accept (`A4-16138` / `A4-16136` hold the pending SP and gem cost from the gates of section 6; the non-combat member picker zeroes both on cancel, so cancelling is free (**code**); the code that finally charges them was not traced).

### 13.2 Effect engine `partyEffect(count, firstGroup, element)` — CODE+0x10894 (harness 2,000)

The state it reads is in globals the handler filled: mode `A4-1339` (0 damage, 1 condition, 2 = a monster's lingering effect, treated as 0), damage `u16 A4-1342`, condition `u8 A4-1340`, extend flag `A4-1312`. For up to `count` monster slots from `firstGroup` (count capped by the monster count `A4-30654`; stops at slot 10, 11 with `A4-1312`, or at the monster count):

1. unpack the slot's record (3.1).
2. If `A4-1307 == 0` (set by the sacrifice spell 76 so its blow cannot be resisted): **magic resistance** — if the record's mres tier `A4-4527` is non-zero, `d = rand(casterLevel, 90)`, resisted when `d < tier`; then **element immunity** — `element != 0` and `A4-4522[element-1]` set (fire/electric/cold/acid are the flags unpacked from the damage and initiative bytes, element 5 and 6 from the mres bits 1 and 0, 7 = mres bit 2; names hyp from the spells that use them) resists; then a **save** — `rand(1,191) <= slotType[slot]` (the record index of the monster in that slot!, so later monsters save more often): damage is **halved** (unsigned), a condition below 9 **resists**, a condition of 9 or more is turned into 50 damage.
3. Not resisted and damage 0: nothing happens. Damage: `damage_monster` with the damage; a killing blow (A4-3852 = 0xFFFF) re-visits the same slot (the queue shifted). Condition: `cond - 1` below 7 ORs the status bit `A4-28462[cond-1]` into the slot's status byte (`A4-1305`, bit meanings as in 4.1/11.1); 7 or more kills the monster outright (`monster_dies` with `A4-1310 = 1`).
4. Damage and mode are restored from the entry values after every monster.

### 13.3 Shared helpers (harness)

- **dice(sides, bonus)** CODE+0x1338E (2,000): `A4-1342 = sum over the caster's level (+0x71) of (rand(1,sides) if sides != 0) + bonus` — "5d(1..5)+level" style, e.g. Energy Blast = L x (rand(1,5) + 1); `dice(0, n)` is a flat `n x level` (Cold Beam 6/L, Super Shock 20/L).
- **group count** CODE+0x1333A (2,000): caster level + 4 below level 7; else 10, plus one when the level is at least the monster count (capped at 10).
- **pickers** (real code, key input scripted; harness inside the handler vectors): CODE+0xD43C monster group (a single group is confirmed, otherwise a letter A..: an invalid key asks again; ESC = 0x1B), CODE+0xD390 "everything" confirm, CODE+0xD2EA party member (combat); CODE+0xCC18 member and CODE+0xCCE8 confirm (non-combat). Every picker clears `A4-31064`, sets it on a pick, and turns the pick into a cancel when the square's antimagic flag (`A4-21974` bit 1) is set. Group-area spells 18, 22, 26, 33, 62, 68 additionally refuse a target index below the melee group size `A4-1316`.

### 13.4 Handler table

Element ids are the `partyEffect` element (1 fire, 2 electric, 3 cold, 4 acid, 5 sleep-type, 6 mind-type; names hyp), "cond n" a condition for the mode-1 path, "all" = 10 groups. **harness** unless marked OPEN; the 20 OPEN rows are handlers with big UI flows or helpers not yet harnessed (smallest next step in 13.9).

| # | Spell | Class | Handler | Effect (grade harness unless OPEN) |
|---|---|---|---|---|
| 0 | Awaken | anywhere | 0x0C740 | Awaken: clear 0x90 bits of every living member |
| 1 | Detect Magic | outside | 0x0A812 | harness (pass 4, 14.6) |
| 2 | Energy Blast | combat | 0x0B644 | dice(5,1) x L, 1 group, e0 |
| 3 | Flame Arrow | combat | 0x0B684 | rand(1,5)+3, 1 monster, e1 |
| 4 | Light | outside | 0x0A8CA | Light counter A4-31147 +1 |
| 5 | Location | outside | 0x0A8FA | harness (pass 4, 14.6) |
| 6 | Sleep | combat | 0x0B6CC | cond 4 (sleep), maxTargets groups, e5 |
| 7 | Eagle Eye | outside | 0x0A91C | Eagle Eye counter A4-31136 += 5/L (cap 250/255) |
| 8 | Electric Arrow | combat | 0x0B718 | rand(1,9)+7, 1, e2 |
| 9 | Identify Monster | combat | 0x0B760 | show monster record (key wait) |
| 10 | Jump | outside | 0x0A974 | harness (pass 4, 14.6) |
| 11 | Levitate | outside | 0x0AAAE | Levitate counter A4-31144 +1 |
| 12 | Lloyd's Beacon | outside | 0x0AADC | harness (pass 4, 14.6) |
| 13 | Protection from Magic | anywhere | 0x0C7A2 | A4-31146 = level + 10 |
| 14 | Acid Stream | combat | 0x0B982 | dice(5,3), 1, e4 |
| 15 | Fly | outside | 0x0ABCC | harness (pass 4, 14.6) |
| 16 | Invisibility | combat | 0x0B9C4 | party flag A4-31132 +1 |
| 17 | Lightning Bolt | combat | 0x0B9EE | dice(5,1), 4 groups, e2 |
| 18 | Web | combat | 0x0BA30 | cond 5, maxTargets, e6; target >= melee group |
| 19 | Wizard Eye | outside | 0x0AD22 | Wizard Eye counter A4-31135 (as Eagle Eye) |
| 20 | Cold Beam | combat | 0x0BA8C | dice(0,6) = 6/L, 1, e3 |
| 21 | Feeble Mind | combat | 0x0BACC | cond 6, 5 groups, e0 |
| 22 | Fire Ball | combat | 0x0BB0A | dice(5,1), 6 groups, e1; target >= melee group |
| 23 | Guard Dog | outside | 0x0AD7A | Guard Dog counter A4-31142 +1 |
| 24 | Shield | combat | 0x0BB5C | party flag A4-31131 +1 |
| 25 | Time Distortion | combat | 0x0BB86 | party flag A4-1315 +1 (refused when A4-22016 bit 3) |
| 26 | Disrupt | combat | 0x0BBB2 | 100 dmg, 1, e0; target >= melee group |
| 27 | Fingers of Death | combat | 0x0BBFA | cond 8, 3 groups, e6 |
| 28 | Sand Storm | combat | 0x0BC3A | dice(7,1), 10 groups, e0 |
| 29 | Shelter | outside | 0x0ADA8 | Shelter counter A4-31084 +1 |
| 30 | Teleport | outside | 0x0ADD6 | harness (pass 4, 14.6) |
| 31 | Disintegration | combat | 0x0BC7A | cond 9, 3 groups, e0 |
| 32 | Entrapment | combat | 0x0BCB8 | party flag A4-1314 +1 (refused when A4-22016 bit 0) |
| 33 | Fantastic Freeze | combat | 0x0BCE4 | dice(0,10) = 10/L, 3, e3; target >= melee group |
| 34 | Recharge Item | outside | 0x0AEAC | harness (pass 4, 14.6) |
| 35 | Super Shock | combat | 0x0BD34 | dice(0,20) = 20/L, 1, e2 |
| 36 | Dancing Sword | combat | 0x0BD74 | dice(11,1), all, e0 |
| 37 | Duplication | outside | 0x0AF02 | harness (pass 4, 14.6) |
| 38 | Etherealize | outside | 0x0AFFA | harness (pass 4, 14.6) |
| 39 | Prismatic Light | combat | 0x0BDA6 | cond rand(1,9) (7 also sets A4-1313 = rand(1,4)), all, e0 |
| 40 | Incinerate | combat | 0x0BE02 | dice(21,19), 1, e1 |
| 41 | Mega Volts | combat | 0x0BE44 | dice(9,7), all, e2 |
| 42 | Meteor Shower | combat | 0x0BE78 | rand(1,21)+24, all (extends past 10), e0 |
| 43 | Power Shield | combat | 0x0BEBA | party flag A4-31130 +1 |
| 44 | Implosion | combat | 0x0BEE4 | 1000 dmg, 1, e0 |
| 45 | Inferno | combat | 0x0BF1C | dice(16,4), all, e1 |
| 46 | Star Burst | combat | 0x0BF50 | rand(1,161)+39, all (extends past 10), e0 |
| 47 | Enchant Item | outside | 0x0B050 | harness (pass 4, 14.6) |
| 48 | Apparition | combat | 0x0BF92 | cond 3, all, e6 |
| 49 | Awaken | anywhere | 0x0C740 | Awaken (same handler) |
| 50 | Bless | combat | 0x0BFC4 | party flag A4-31133 +1 |
| 51 | First Aid | anywhere | 0x0C7D0 | heal 8 (member prompt) |
| 52 | Light | outside | 0x0A8CA | Light (same handler) |
| 53 | Power Cure | anywhere | 0x0C7E2 | heal sum of rand(1,10) over level |
| 54 | Turn Undead | combat | 0x0BFEE | OPEN (Turn Undead engine CODE+0xC028) |
| 55 | Cure Wounds | anywhere | 0x0C822 | heal 15 |
| 56 | Heroism | combat | 0x0C12A | +6 level on one member |
| 57 | Nature's Gate | outside | 0x0B0EA | OPEN |
| 58 | Pain | combat | 0x0C162 | rand(1,12)+3, 1, e0 |
| 59 | Protection From Elements | anywhere | 0x0C834 | A4-31145 = level + 20 |
| 60 | Silence | combat | 0x0C1A8 | cond 1, maxTargets, e6 |
| 61 | Weaken | combat | 0x0C1F4 | cond 2, all, e0 |
| 62 | Cold Ray | combat | 0x0C224 | 25 dmg, 5, e3; target >= melee group |
| 63 | Create Food | outside | 0x0B1BE | caster +0x25 += 8 below 0x28 |
| 64 | Cure Poison | anywhere | 0x0C862 | cure bit 0x08 |
| 65 | Immobilize | combat | 0x0C26E | cond 5, 5, e6 |
| 66 | Lasting Light | outside | 0x0B1F2 | Lasting Light: A4-31147 += 20 (255 cap) |
| 67 | Walk on Water | outside | 0x0B22C | flag A4-31143 = 1 |
| 68 | Acid Spray | combat | 0x0C2AE | rand(1,49)+11, 3, e4; target >= melee group |
| 69 | Air Transmutation | outside | 0x0B250 | flag A4-31139 = 1 |
| 70 | Cure Disease | anywhere | 0x0C8BC | cure bit 0x04 |
| 71 | Restore Alignment | outside | 0x0B26A | harness (pass 4, 14.6) |
| 72 | Surface | outside | 0x0B2B2 | harness (pass 4, 14.6) |
| 73 | Holy Bonus | combat | 0x0C308 | party flag A4-31129 += level/2 |
| 74 | Air Encasement | combat | 0x0C332 | cond 7 effect 1 (lingering), 1, e0 |
| 75 | Deadly Swarm | combat | 0x0C376 | rand(1,33)+7, all, e0 |
| 76 | Frenzy | combat | 0x0C3AE | sacrifice one member (HP 0, cond 0x40, +0x73 -1) -> 2 x (+0x4C + +0x4D + 10) to all; once per fight (A4-1308) |
| 77 | Paralyze | combat | 0x0C462 | cond 5, all, e6 |
| 78 | Remove Condition | anywhere | 0x0C916 | clear condition |
| 79 | Earth Transmutation | outside | 0x0B318 | flag A4-31137 = 1 |
| 80 | Rejuvenate | outside | 0x0B332 | harness (pass 4, 14.6) |
| 81 | Stone to Flesh | anywhere | 0x0C96E | Stone to Flesh (cond 0x82 -> 0) |
| 82 | Water Encasement | combat | 0x0C494 | cond 7 effect 2, 1, e3 |
| 83 | Water Transmutation | outside | 0x0B3B2 | flag A4-31140 = 1 |
| 84 | Earth Encasement | combat | 0x0C4DA | cond 7 effect 3, 1, e4 |
| 85 | Fiery Flail | combat | 0x0C520 | rand(255,400), 1, e1 |
| 86 | Moon Ray | combat | 0x0C566 | rand(1,91)+9 to all monsters and heals each living member the same way |
| 87 | Raise Dead | anywhere | 0x0C9B6 | OPEN |
| 88 | Fire Encasement | combat | 0x0C620 | cond 7 effect 4, 1, e1 |
| 89 | Fire Transmutation | outside | 0x0B3CC | flag A4-31138 = 1 |
| 90 | Mass Distortion | combat | 0x0C666 | half of the target group HP, 2 groups, e0 |
| 91 | Town Portal | outside | 0x0B3E6 | harness (pass 4, 14.6) |
| 92 | Divine Intervention | combat | 0x0C6AE | once per fight (A4-1306): caster ages 5 years, everyone cond 0 (0xFF kept) and full HP |
| 93 | Holy Word | combat | 0x0C72A | OPEN (CODE+0xC028 with A4-1312 = 1) |
| 94 | Resurrection | outside | 0x0B492 | harness (pass 4, 14.6) |
| 95 | Uncurse Item | outside | 0x0B524 | harness (pass 4, 14.6) |

### 13.5 Monster spells — CODE+0x1FB4E `monster_spell(verb)` (harness 2,000)

The verb is the monster's pabil/sabil spell number. It copies three per-verb bytes (`A4-26218/-26186/-26154`, the last minus 0x11) to the message state `A4-22064..-22062`. Verbs 0-1, 3-8, 0x18 and 0x1F are **breaths**: damage = the monster's current HP (`A4-1338[slot]`), halved when its record index is below 0xB3, minimum 1, to one member (`spray1`). The other verbs are a table over 2..30: 2 counts up `A4-31141` (max 255); 9, 11-14, 29 call unexamined effect leaves; 10 / 16 / 28 / 30 apply condition 0x82 / 0x10 / 0x02 / 0x20 to the party (`cond`); 19 / 20 apply 0x81 / 0xFF (`cond2`); 15, 21, 23, 27 (and 25 = 1000) are damage to **every** member (`sprayAll`: 15 = 6, 21 = 0x28, 23 = 0x32 dice with `monsterSpellDamage`, 27 = rand(1,15)+1); 17, 18, 22 (0xC), 26 (0x14) are damage to one member. The leaves `spray1` (CODE+0x1F414), `sprayAll` (0x1F632), `cond` (0x1F72E), `cond2` (0x1F896) and the others are logged stubs here: **their bodies are open** (they apply `damage_char` / the 30 special effects to chosen members, built from verified pieces).

**Reinforcements** CODE+0x10082 (harness 3,000): once per battle (`A4-24139` clear), a monster whose record has the call-for-help bit (`A4-4513`, oabil bit 7) in a battle with 11..0x6D monsters including queued ones, whose slot's record index equals `A4-4564`, adds `count - 10` to the count (the queued group joins) and sets the flag; one `rand(1,100)` is always burned. CODE+0x10118 (`advance`, stubbed in `monturn`): the acting monster moves forward through the formation, swapping the per-slot arrays (hp, status, initiative, uses...) with the slots ahead; read (**code**) but **not harnessed** (open).

### 13.6 Item use and equip rules (harness)

- **Use** CODE+0x137E0 (backpack: ids `+0x3A`, charges `+0x40`, flags `+0x46`) and CODE+0x13896 (equipped: `+0x28`, `+0x2E`, `+0x34`) (2,000): no charges: message 0x10. Otherwise one charge is spent; at zero the item vanishes (id 0xFF, flag 0). An **equipped** item's last charge only destroys it (quirk, no effect). Then the record's use power (items.dat `+0x0F`): `>= 0x80` casts spell `(power & 0x7F) - 1` through 13.1 (no message); below 0x80 is a stat boost: byte selected by bits 4-6 of the power = `+0x75, +0x6B, +0x6E, +0x6F, +0x6A, +0x71, +0x72, +0x58` (max-HP low byte, Might working copy, speed, accuracy, alignment, level, spell level, current SP) gains (the slot's enchant byte + the low nibble), saturating at 255; then message 0x11 and `A4-16140 = 1`.
- **Equip command** CODE+0xED9C (3,000): asks for a backpack letter A-F (ESC cancels, an empty slot asks again), takes the first free equipped slot (none: message 2). **Cursed**: a backpack flag byte of 0xFF sets condition bit 0 on the member (message 3). Otherwise errors, later overriding earlier: forbidden-class mask (record `+0x0D` AND `u8[8]@A4-28626` indexed by class `+0x0F` = `{0x80,0x40,0x20,0x10,0x08,0x04,0x02,0x01}` = Knight .. Barbarian, matching `items.ts`) -> message 4; alignment tag (flag byte bits 7-6, 0 = none) mapped by `u8[4]@A4-28630 = {0,2,0,1}` must equal the member's alignment `+0x6A` -> message 5; record bonus byte 0xF0 -> message 14. Then `canEquip`, the three bytes move, `equip_item` (12.1), the backpack closes up, AC is recomputed.
- **Compatibility** CODE+0xEC02 (2,000): classes by item id A 1..0x41, B 0x42..0x5B (both melee), R 0x5C..0x72, C 0x73..0x7E, D 0x7F..0x9A, E 0x9B..0x9F. One melee weapon (A or B, message 6); a B weapon excludes any C item (12) and a C item a B weapon (13); one R (7), one C (8), one D (9), one E (10). B = two-handed and C = shield (hyp, from the exclusion).

### 13.7 The world clock — CODE+0x69DC `advance_time(ticks)` (harness 3,000)

`ticks == 1` on a dark square (`A4-21974` bit 5) with a lit torch spends one unit of the light counter `A4-31147`. The sub-day counter `A4-31156` gains the ticks; at 256 it keeps its low byte and a **day** passes: the calendar word `A4-31198[A4-31158]` +1, every member ages (`+0x22` day byte +1; at 181 the age `+0x21` +1 and the day byte restarts at 1, a year = 180 days), the day counters 60 / 120 / 180 clear the per-period flags `A4-31116`, `A4-31117` (hyp: food/rest used), and day 181 wraps to 1 with the year word `A4-31178[...]` +1 (max 999) and `A4-31126` cleared. (The 68k divides a register whose upper half is leftover from the previous call; the vectors run with it 0 — the low byte is kept.)

### 13.8 Spell data (retail `spells.dat`, code-verified)

`spells.ts` was corrected against the executable: **gems = `byte0 & 0x3F`, above 50 = 100** (retail values 0..10, 20 for Star Burst and Divine Intervention, 50 for Enchant Item and Uncurse Item, 63 = 100 for Duplication; the old "bit 0x10 special, low nibble" read mis-decoded those five), the SP multiplier is bits 5-4 only (bit 6 selects the monster-scaled base 10 instead of 8), and the item use selectors 4 (alignment) and 7 (SP) were missing. The spell order of `spells.ts` is confirmed by the behaviour of all 96 handlers.

### 13.9 Open after pass 3 (TODO ids) — superseded by 14.7; the overlay loader and the 18 OPEN rows' non-combat part were closed in pass 4

- `mm2-rules-spell-effects` (remainder): the 20 OPEN rows of 13.4 — non-combat 1 (Detect Magic), 5 (Location), 10, 12, 15, 30, 34, 37, 38, 47, 57, 71, 72, 80, 87, 91, 94, 95 and combat 54 (Turn Undead), 93 (Holy Word) with the CODE+0xC028 engine; the monster leaves of 13.5; `advance` CODE+0x10118; the spell cost charge after the handler (the code that reads `A4-16138` / `A4-16136`). Smallest next step: copy `gen_ncspell` for 71 / 72 / 38 (pickers already real) and add stubs for CODE+0x5692 and the item picker CODE+0xB56E.
- Overlay loader (`spells.dat` / `items.dat` read in the overlay hunk): **blocked** — the overlay is SAS/C code that calls the root hunk's libc through the A4 jump table (open/read/close/AllocMem); a harness needs those stubs and the overlay entry points. The tables were checked instead against the real files (spells.dat class bits vs the dispatchers, class/alignment tables vs `items.ts`).
- `mm2-rules-equipment` (remainder): shop buy/sell prices were **not** located in this pass.

## 14. The overlay hunk, character creation and world rules (pass 4)

Written 2026-11-26. The overlay is **not** loaded by the old harness; this pass maps it (`emu.Emu.load_overlay`, file `0x28854`, `0xF2E` longs, position independent, no relocations, mapped at `0x300000`; overlay offsets are written `OVL+0xNNNN`). It is the startup / main-menu / character-creation module: one huge startup function `OVL+0x242..0xF04` (libraries, screen, buffers, the table loaders, str.dat unpack, a copy-protection screen at `OVL+0x1288` that this document does not describe), the menu strings and the creation screen. It reaches the root hunk's libc **through the A4 jump table**, which the DATA hunk already holds (`JMP abs.l`), so nothing needs linking; only the root routines that talk to AmigaDOS/exec are replaced by Python models (`Emu.stub_libc`: `read_file(name, buf, offset, len)` CODE+0x2117E = Open/Seek/Read/Close, `alloc(len)` CODE+0x23E5C). UI callees are logged stubs as before. Port: `tools/mm2/rules5.ts`; tests `tools/mm2/__tests__/rules5.test.ts`; generators `tools/mm2/rules_oracle/rules5.py`.

### 14.1 Table loaders (harness: 60 vectors, 3 kinds)

Fragments of the startup function run with the libc layer stubbed (`Emu.call_range`):
- `items.dat` OVL+0x6C4: `read_file("items.dat", A4-0x3EFE, 0, 0x1400)` (256 records x 20 B), then for every record the two bytes of the word at `+0x12` are swapped through CODE+0x8192 (the file is little-endian there: this **is** the gold word, `items.ts` field `gold`, which cross-confirms the shop price below).
- `spells.dat` OVL+0x712: `read_file("spells.dat", A4-0x2AFE, 0, 0xC0)` raw (96 x 2 B).
- `monsters.dat` OVL+0xD1C: `alloc(0x1A00)` (256 x 26 B), pointer stored at `A4-30658`, `read_file` into it, raw.
(attrib/map/event are read the same way under memory-size gates `A4-0x618C >= 0x20/0x3E/0x9C...`; str.dat is XOR-unpacked at OVL+0x7F4 and already covered by `str.ts`.)

### 14.2 Character creation (harness: slot 3,000, eligibility 3,000, roll 3,000, build 3,000, whole dialogue 3,000)

Stat order in the working array (and the record bytes it fills): `s[0]=+0x6B, s[1]=+0x6C, s[2]=+0x6D, s[3]=+0x73, s[4]=+0x6E, s[5]=+0x6F, s[6]=+0x70` (the order the game also uses for its race-modifier table; the on-disk Might/Intellect/... mapping is `roster.ts`).
- **First free slot** OVL+0x181E: 24 records of 0x82 B at `A4-10814`, in use = byte `+0x0B != 0`; 0xFFFF when full (the dialogue does not check this: a full roster would write at record -1; the menu entry (OVL+0x1C0E) prints `*** Roster is Full ***` and the creation key loop calls the slot test before OVL+0x214E).
- **Eligibility** OVL+0x1DF4 (signed byte compares): class 0 `s0>=15`; 1 `s0,s2,s3>=13`; 2 `s1,s5>=13`; 3 `s2>=13`; 4 `s1>=13`; 5 `s6>=13`; 6 `s4,s5>=13`; 7 `s3>=15` (class numbering as the roster `+0x0F`).
- **Roll** OVL+0x1F84: clear 7 bytes, then **three** passes over the 7 stats each adding `rand(10,79)/10` (low byte, unsigned divide), i.e. every stat is the sum of three 1..7 draws, 3..21. Then the eligibility flags and the display.
- **Build** OVL+0x185A `build_character(class, race, alignment, sex, name*, stats*)`: clears record `slot` (0x82 B), copies the 11 name bytes, `+0x0B = 1`, `+0x0C` sex, `+0x0E` race, `+0x0F` class, `+0x0D` and `+0x6A` alignment, the 7 stats to both their `+0x10..+0x15,+0x27` and working `+0x6B..+0x73` slots, level `+0x71 = +0x20 = 1`, eight per-race bytes `+0x16..+0x1D = tab[A4-0x77A2 + 5*i + race]`, `+0x1E = tab[A4-0x777A + class]` (the thief-skill seed the unlock command reads, 14.4), **HP** `+0x5E = +0x60 = +0x74 = u16[A4-0x7772 + 2*class] + u16[A4-0x7762 + 2*(s3-2)]` (class base + the endurance bonus word; the same bonus table indexes the luck-based starting item), Paladin/Cleric-type casters (classes 3 and 4): spell level `+0x72 = +0x23 = 1`, **SP** `+0x58 = +0x5A = u16[A4-0x7736 + 2*(stat-2)]` with `stat = s2` for class 3 and `s1` for class 4 and the first spell byte `+0x51 = 0x5C` (class 3) / `0x3A` (class 4); age `+0x21 = 0x12` (18), AC-ish byte `+0x24 = tab[A4-0x770A + (s4-1)]`, food `+0x25 = 10`, starting item `+0x3A = 1` when `bonus(luck) == 0` else `tab[A4-0x76F4 + (bonus-1)*8 + class]`, condition `+0x26 = 0`. (The routine also writes a UI scratch word `A4-31054 = ((rec[0x0B]<<7)*rec[0x25]>>2) + rec[0x21] = 338`; the name-length cost the dialogue subtracts from it, 23 per character, is a menu parameter, not gold: **starting gold is not set here**.)
- **Dialogue** OVL+0x214E: backup the stats; if `flags[class]` is 0 do nothing; race key `'1'..'5'` (ESC aborts) and add that race's 7 stat modifiers (`byte tab[A4-0x7698 + 7*race + i]`); alignment `'1'..'3'`; sex `'1'..'2'`; name (an empty name aborts; a name is padded with blanks to 10). Success builds the record and **rerolls** the stats for the next character; any abort after the modifiers restores the 7 stats from the backup.
- **Exchange stats** OVL+0x201A `(index.b, stats*, flags*)` (**harness**, pass 6, 3,000 vectors, `rules7.py` `cgxchg` / `exchangeStats` in `rules5.ts`): the prompt reads a letter through the key reader `CODE+0x42AA(0x41,0x67)` and the C-library `toupper` (`CODE+0x2408E`, a-z only); ESC leaves, a value above `0x47` asks again, the same stat leaves, otherwise `stats[k]` and `stats[index]` are swapped (index sign-extended), the class flags are recomputed by `0x1DF4` and the stats screen is redrawn (UI). It does **not** cost anything and does not touch the roster: the rolled stats are a scratch array. Null controls: no toupper, no flag recompute.
- **Roster screen: add / remove a party member** CODE+0x6E0 `toggle(idx)` (**harness**, pass 6, 3,000 vectors, `partytoggle` / `rosterToggle` + `partyRemove` in `rules5.ts`; the screen itself is `CODE+0x826`, keys: letter = view/toggle, `Space` = other page of 24, `1`-`5` = another town's roster (corrected 19.4), `Z` = done, ESC = exit prompt). Index 0..23 = roster characters (`A4-10814 + 130*i`), 24..47 = hirelings. A member already in the party table (8 words at `A4-31082`, `0xFFFF` empty) is **removed** (`CODE+0x362C`: the later entries move up, the last word is set to `0xFFFF`, size `A4-31066` -1). Otherwise a **character** joins when `u8 A4-24162` (characters in the party) is below **6** and characters + hirelings (`u8 A4-24161`) is not 8; a **hireling** joins when that total is not 8 and its slot flag `u8 A4-31115[idx-24]` is non-zero. A joiner is appended at `party[size]`, size +1. Null controls: limit 7 characters, no hireling flag, no shift-down.
- **Starting gold = 0** (**harness**, from the 100 committed `cgbuild` vectors, re-read for this pass): the build routine's record clear writes the u32 gold at `+0x66` in all 100 (non-zero before in 96) and every final value is 0; a sweep of every instruction of the overlay hunk with a `$66(An)` operand finds no write (the only `+0x66` writers in the root hunk are shops, the Hall, loot, thief/gold-loss effects, the pool payments and the share routines, all with a character already in play). So a new character has **no gold**, 10 food (14.2 build) and the class's starting item; the hall of training cost and shop prices are then paid from found treasure. (Older text "location open" is superseded.)
- **Roster full** is not a flow with rules: when the free-slot scan (`0x181E`, harnessed above) finds none, the create screen prints `*** Roster is Full ***` and carries on (code, `OVL+0x1C16..0x1C32`). **Roster delete:** ~~no delete routine or string exists~~ superseded: the title menu's roster viewer deletes (OVL+0x371C) and renames (OVL+0x3650), harness, 19.4; the roster screen CODE+0x826 itself only views, adds to or removes from the *party*.
- Not harnessed: the copy-protection screen (deliberately not analysed).

> **Correction (2026-11-26):** game-rules 13.9 and the TODO said the overlay hunk was "blocked on libc stubs". It needed only two stubbed root routines (file read, alloc): the A4 jump table is in the DATA hunk, which the harness already loaded.

### 14.3 Per-screen bytes: where `A4-22025`, `-22029`, `-22030..-22032` come from (harness: 400)

CODE+0x923E copies the 64-byte `attrib.dat` record of screen `A4-31218` (record = `screen << 6`) to `A4-22042`, from the resident table `A4-31222` or, when that pointer is 0, from the file. So the globals are attrib record bytes: `A4-22032 = +0x0A` (monster-count limit, 10.1), `-22031 = +0x0B` (tier ceiling), `-22030 = +0x0C` (tier floor), `-22029 = +0x0D` (run chance %, also a member's chance of running), `-22025 = +0x11` (bribe threshold), `-22024 = +0x12` door strength, `-22023 = +0x13` door trap. The "hyp: map header" of pass 2 is therefore **confirmed**, and `data-structure.md`'s "observed only" attrib bytes `0x0A..0x0D` and `0x11` now have roles. The per-map bytes `A4-22016` (+0x1A flags: bit 4 no teleport, bit 5 no etherealize, bit 6 no jump/portal/surface), `-22020` (+0x16 recall coord) and `-22018` (+0x18 recall screen) arrive the same way.

### 14.4 Doors (harness: unlock 3,000, bash 3,000)

Both read the facing map cell `A4-21946 + (y<<4) + x` (`y = A4-31216`, `x = A4-31217`) through the mask `A4-21976` and shift `A4-21975`; the effect picker (CODE+0x1A9A6), the damage application (0x1A90E) and the redraw are stubs, the open-door edit CODE+0x4B06 and the message routine CODE+0x5918 (which sets `A4-31205`) are real.
- **Unlock** CODE+0x20CA2 (not 0x20D6E, which is its trap half): needs `A4-31202 == 0`, door field `(cell & mask) >> shift == 2` (locked) and `((cell & mask) >> 1) & A4-21974 != 0` (message 3 otherwise). A member is picked (ESC cancels); `d = rand(1,100)`; the door opens (0x4B06, message 4) when **`d < 0x60` and the member's `+0x1E >= d`** (the thief skill byte; creation seeds it per class). Otherwise `d2 = rand(1,100)`: **trap strength `A4-22023 < d2` springs the trap** (effect picker, apply, `A4-31056 = 3`), else message 2.
- **Bash** CODE+0x9B48: refused (message 0xF2 + one tick) unless `A4-31202 != 1`, door field `(cell >> shift) & 3 != 0` and `(A4-21974 & mask & 0x55) != 0`. A field other than 2 gives message 1. Strength = Might (`+0x6B`) of the first two members (byte sum) `+ q`, `q = rand(10,109)/10`; **`q == 5` always breaks the door**, otherwise it breaks when `sum >= A4-22024`; no break = message 2. A broken door: `rand(1,100) < 0x33` springs the trap, else it opens (0x4B06) and costs a tick.

### 14.5 Paying for a cast (harness: 1,500) and the shop (price 3,000, buy 3,000)

- CODE+0x6DC6: after the handler the caster `A4-18380` loses gems `+0x5C -= A4-16136` unconditionally and SP `+0x58 -= A4-16138` only when `SP >= cost`; both cost words are cleared. It is called by the cast menu (CODE+0x6E08..0x6EA0) and by the combat cast (0x11AEC) **only when the cast set `A4-31064`** (the 'spell took effect' byte every handler's `done` sets), which is why a cancelled or refused cast is free. (The costs themselves are computed before: 12.4.)
- **Shop price** CODE+0x1BF16 `price(slot)`: not stocked (`A4-23052[slot]` = item id 0) = 0; mode 6 (`A4-23248`, flat list) = 10 or `count*100`; else the items.dat gold word (`+0x12`), doubled when the stock's plus count (`A4-23070[slot] & 0x3F`) is non-zero (one count spent), +1000 per remaining count; the buyer's `+0x50` nibbles are compared with 10 (CODE+0x45C4, 0..2 matches): mode 5 (selling) halves, and halves again when there is **no** match; every other mode halves when there is a match. The shop draws this table into `A4-23094` (6 longs) whenever it is shown.
- **Buy** CODE+0x1BE44: the buyer is `A4-23102`; condition `+0x26 != 0` refuses (message 8); the first zero of the six pack ids at `+0x3A` is the free slot (none: message 2); the price **paid is the displayed table entry** `A4-23094[slot]`; gold is the long at `+0x66`, paid only when `gold >= price` (CODE+0x1BDD6; else message 4); the stock id (`A4-23052`), charges (`A4-23064`) and flags (`A4-23070`) are copied to `+0x3A/+0x40/+0x46 + k` (message 0). Sell (CODE+0x1BC26) and the flat list (CODE+0x1B6E0) are located, not harnessed.

### 14.6 The remaining non-combat spell handlers (harness: 4,500 vectors through the real dispatcher)

Pickers are real (member pick CODE+0xCC18 and confirm CODE+0xCCE8 as in 13.4); key input (CODE+0x42AA) and the item picker's key (CODE+0x22586) are scripted. The item picker CODE+0xB56E takes `A..F` (case folded) naming a non-empty pack slot of the caster, ESC cancels and zeroes both costs.

| # | Spell | Handler | Effect |
|---|---|---|---|
| 1 | Detect Magic | 0x0A812 | confirm, show the charges, any key, done |
| 5 | Location | 0x0A8FA | confirm, show position (CODE+0x223A, UI), reload flags; no done flag |
| 10 | Jump | 0x0A974 | fails when `A4-31202 == 1`, the current cell is walled/blocked or the next cell's wall layer (`A4-21946`, `A4-21690`) blocks; else moves 2 squares forward |
| 12 | Lloyd's Beacon | 0x0AADC | key 1 stores screen `A4-31128` and position `A4-31127`; key 2 returns to it; refused when `A4-22016` bit 6 |
| 15 | Fly | 0x0ABCC | letter `A..E` then `1..4`: screen = `A4-28976[(letter*4) + n]`, position (0xFF,0xFF) |
| 30 | Teleport | 0x0ADD6 | key `1..9` squares ahead, no wall test; refused when `A4-22016` bit 4; reload flags only on success |
| 34 | Recharge Item | 0x0AEAC | item picker; charges (`+0x40`) must be non-zero; `+= rand(1,6)` (byte, can wrap) |
| 37 | Duplication | 0x0AF02 | item picker; id `< 0xD0`; copies id/charges/flags into the first free pack slot |
| 38 | Etherealize | 0x0AFFA | refused when `A4-22016` bit 5; steps one square in the facing |
| 47 | Enchant Item | 0x0B050 | item picker; plus count (flags `+0x46` low 6 bits) +1 (a count of 0x3F wraps into bit 6); cost `50*count` -> `A4-16138`, needs `SP >=` it |
| 71 | Restore Alignment | 0x0B26A | picked member's `+0x6A := +0x0D` |
| 72 | Surface | 0x0B2B2 | recall to `A4-22020` (x = low nibble, y = high nibble) on screen `A4-22018`; refused when `A4-22016` bit 6 or the coordinate is 0 |
| 80 | Rejuvenate | 0x0B332 | `r1 = rand(1,10)`, `r2 = rand(1,100)`: `r2 < 50` and age `>= 18` = age `-= r1`; else age `+= r1` (cap 200) and the spell fails |
| 91 | Town Portal | 0x0B3E6 | key `1..5` = screen `key-0x31`, position (0xFF,0xFF); refused when `A4-22016` bit 6 |
| 94 | Resurrection | 0x0B492 | target must be dead (`+0x26 >= 0x80`); caster ages 1, target 5; Endurance `+0x27` must be non-zero and drops by 1 (also `+0x73`); condition cleared |
| 95 | Uncurse Item | 0x0B524 | item picker; flag byte `+0x40+slot == 0xFF` fails, else becomes 1 |

Still OPEN: non-combat 57 (Nature's Gate, 0x0B0EA: a calendar table walk) and 87 (Raise Dead, 0x0C9B6); combat 54 (Turn Undead 0x0BFEE) and 93 (Holy Word 0x0C72A) with the engine CODE+0xC028 (unpack each monster, undead flag `A4-4525`, `rand(1,chance)` against the slot's record index `A4-4574`, kill via CODE+0x10E5E: read, not harnessed).

### 14.7 Open after pass 4

- Pools: CODE+0x6ACE / 0x6B9A / 0x6C66 pay gold / gems / food out of the whole party's pool (event costs: they are in the opcode jump table at CODE+0x25AC8..) and even the remainder out through CODE+0x7BBE / 0x7CB0 / 0x7D3E; located and read, not harnessed.
- **Food outside rest (pass 6, code census, closed):** every write to the character's food byte `+0x25` in the root hunk (`ADD/SUB/MOVE/CLR ...,37(An)`) and in the overlay hunk: `CODE+0x19C12` (the rest decrement, **harnessed**: `-1` per member per rest while food > 0 and the member is not in 0xD..0xF), `0x6D00` and `0x7D94/0x7DC2` (the pool pay/share routines, harnessed 15.2), `0xB1CE/0xB1DA` (Create Food: `+8`, capped at `0x28`), `0x1EFEC/0x1F006` (the monster special effect that eats the food, harnessed 11.3) and `OVL+0x185A` (creation: 10). There is **no per-step, hourly or daily food consumption**: `advance_time` (harnessed `clock`) touches no `+0x25`, and no other instruction writes it. So the only food sink is rest (and monsters, and the event costs through 15.2). (An access through a computed pointer would not appear in this census; the harnessed `clock` footprints show none.)
- **Thief skill byte `+0x1E`: all readers accounted for (pass 6, closed census):** the door unlock roll (14.4), the party average `CODE+0x4B60` (`A4-24142`: surprise and Hide, 10.2), the chest disarm (15.6), the character sheet (display `0x3C42`). There is no other thief-skill use.
- > **Correction (2026-12-04, pass 12):** the menu is harnessed whole (section 21). ESC is not the member picker: the menu polls the port for an ESC first (CODE+0x11A02) and an ESC does nothing (the prompt is asked again); CODE+0x1175C is the key filter. `D` is the options screen, `F` / `S` ask for the target (CODE+0x111DA with 0xFF), `0x01` is a quick attack on target A (shoot when allowed, else melee).
- **The party command menu CODE+0x119C2 (code-read, key map; not harnessed, UI):** per member (`A4-1269` = current member, `A4-24128[member]` counts its turns; a member with condition `+0x26 >= 0x10` is skipped) a key is read (`0x22586`, ESC = the member picker `0x1175C`) and dispatched by a subtract chain at `0x11BD0`: key `0x01` -> `0x11610(0)` (rows 1/2 of the quick action, first branch `A4-24117`, else `A4-24118`), `A` -> `0x1162C(0)`, `B` -> just advance, `C` -> **cast** (`0x79C6` spell picker, then `0xCD90` combat / `0xCFD0` non-combat cast by `0x13708`'s class test), `D` -> `0x13CCE`, `E` -> `0x20FF2` (party order exchange over `A4-31082`/`A4-24128`), `F` -> `0x1162C(0xFF)`, `P` -> `0x133EC` + `0x129CC`, `Q`/`V` -> `0x907A` (view), `R` -> `0x116B0`, `S` -> `0x11610(0xFF)`, `U` -> `0x1394A`. Every branch ends in a routine this document already harnesses (melee, cast, hide, run, equip) or in display; the menu only chooses. Handler **names** per key are **hyp** (not read from a string). **Blocked** only as a harness unit: ~12 UI callees and the per-key scripts; smallest next step: run `0x119C2` with the key script `[A]`/`[B]`/`[C, ESC]` and the UI stubs of `gen_make`, diffing the written planner bytes (`A4-1342..-1283`, per-member action words) - the planner/driver units (10.3) already cover what those bytes do.
- The monster leaves CODE+0x1F414 / 0x1F632 / 0x1F72E / 0x1F896 and `advance` CODE+0x10118; training eligibility CODE+0x20988 (the Hall UI loop).

## 15. Pass 5: undead engine, monster leaves, pool, shop sell, Hall eligibility (harness; `rules6.py` / `rules6.ts` / `__tests__/rules6.test.ts`)

### 15.1 Spells
- **Nature's Gate (57)** CODE+0xB0EA (harness: ~290 vectors through the real dispatcher, `ncspell2`): confirm; fails when `A4-22016` bit 6 or the mode word `A4-31158 != 9`; else the calendar word `A4-31180`: when its bit 0 is set the index walks the 13 thresholds `u16 A4-28956[i]` (signed, first `d < thr`), else 12; `d >= 0x96` sets the mode word to 8 and index 11; the gate is screen `A4-28930[i]`, position `A4-28917[i]` (x = low, y = high nibble), flags `A4-31056 = A4-31210 = 1`.
- **Raise Dead (87)** CODE+0xC9B6 (~310 vectors): picked member must have condition exactly `0x81`; caster and target age 1 year; `d100 < 11` fails (a roll of 10 erases the body: `0xFF`); else condition 0 and HP (+0x5E) 1.
- **Undead engine** CODE+0xC028 (`undead`, 3,000 vectors, real `monster_dies`): see `rules6.ts undeadEngine`. Turn Undead (0xBFEE) passes limit = level*16 (level < 16, byte) or the level, Holy Word (0xC72A) sets `A4-1312` and passes 0 (no roll: kills every undead). Per slot: unpack, undead flag `A4-4525`, roll `rand(1, limit)` (255 when no roll), kill when `roll >= A4-4574[slot]`, the slot is revisited after a kill (table compacts). Once per fight (`A4-1311`).
- **Monster leaves** (`monleaf`, 3,000 vectors, real `damage_char`, saves and `monster_special`): `hit` 0x1F55E (damage halved by `A4-31130`, again by `A4-31131` unless ranged, flags `A4-22064/-22063/-22062` = luck / percentage / type for damage_char, then `A4-1270 = 1` and the special attack); `spray1` 0x1F414 (rand(1,4)+3 minus the dead, capped at party and >= 1; rotation table `A4-26110` start 0/8/16/24 by d100 thresholds 40/60/80); `hit1` 0x1F632 (ranged target pick then one hit); `cond` 0x1F72E (every member) and `cond2` 0x1F896 (one random living member) through 0x1F796 with the saves 0x1F64E (percentage `+0x16 + A4-31146`, luck save, resist byte `member[A4-22062] + A4-31145`; the effect bits are OR-ed into +0x26 when none held).
- **Advance** CODE+0x10118 (`advance`, 3,000): swaps the actor's six per-slot values with the first other slot whose unpacked record has `A4-4523 == 0`, the actor follows (`A4-1271`); otherwise the reinforcement routine 0x10082 runs.

### 15.2 Party pool (harness: 3,000 each)
`pay_gold/gems/food` (0x6ACE/0x6B9A/0x6C66): the real members' (roster < 24) pooled gold (long +0x66) / gems (word +0x5C) / food (byte +0x25, byte-wide sum) must be `>=` the amount (unsigned, own width); the rest goes to the first real member, the others drop to 0, then `share_*` (0x7BBE/0x7CB0/0x7D3E) evens it out: gold among real members only, gems and food among everybody (hirelings included); the remainder lands on the first member. Returns 1/0 in `A4-31057`.

### 15.3 Shop (harness: 3,000 each)
`sell` CODE+0x1BC26: refused (message 8) with a condition on the buyer, message 6 for an empty slot; else the displayed price `A4-23094[slot]` is **added** to gold and the pack closes the gap (CODE+0x46F0; slot 5 cleared). `examine` 0x1B6E0 (the flat list's paid identify screen): same gates, then pays the displayed price (message 4 when short) and only draws.

### 15.4 Hall of Training eligibility (harness: 3,000, mid-function entry)
Entered at CODE+0x20A54 on a fake frame (`-6 = 1`, `-4 = member`) and run to the epilogue 0x20C2A with scripted keys: the member is eligible iff **XP (+0x62, unsigned long) >= xp_needed(level+1)**; the cost is computed for an eligible member only; `T` trains (5.4) and redraws, `1`-`6` pick a party slot, `G` shows the sheet (real characters), ESC leaves. `Emu.call_range(frame=...)` and `Rec.run(call_fn=...)` make this possible.

### 15.6 Chest / trap disarm (harness, pass 6: `disarm` 3,000 + `disarm2` 3,000; `rules7.py`, `rules5.ts disarm/pickAndDisarm`; null control: no `0x60` cap)
The chest screen (`CODE+0x1B3F2` loop on keys `1`..`4`) calls `CODE+0x1AEC2 disarm(effect.b)` for key `1`, `CODE+0x1AF6E pickAndDisarm(effect.b)` for key `2` (key `3` tests the party for a spell, `4` leaves; `effect` = the chest's trap id, byte `-12(A5)` of the caller). `disarm`: effect `0xFF` skips the pick and the roll; else a party slot is picked (picker `0x1AE2E`, ESC = cancel, return 0), `d = rand(1,100)` (low byte), **the disarm works iff `d <= 0x60` and `d <= member byte +0x1E`** (the thief skill, same cap as the door unlock, 14.4); on failure a **non-zero** trap id is applied to that member (`CODE+0x1AA70`: animation + the damage/condition routine `LAB_115A`; stubbed and logged as `effect [id, slot]`, its content is the trap table of 14.x / 4.3 only through that routine); then, when any member is able to act (`0x47A2`: a member with `+0x26 & 0xE0 == 0`), the open-chest screen is drawn. Returns 1. `pickAndDisarm` always picks and rolls, then runs `disarm(0xFF)`. Both vectors cover ESC (return 0), `0xFF`, `0`, the cap (skill bytes above 0x60 never beat a roll above 0x60).

### 15.7 Trap effect on the party (harness, pass 6: `trapfx` 3,000; `rules5.ts trapEffect/trapHit`; null controls: no doubling, no extra hit; real `damage_char` 0x4952)
`CODE+0x1A90E trap(effect.b, slot.w)` is the damage half of every trap that goes through the effect picker (the chest disarm failure, 15.6, and the door unlock trap, 14.4, which stubbed it): `kind = effect - 1` (byte). The picked member is hit **once more** when its class (`+0x0F`) is **5 or 6** (the two thief-type classes of the roster numbering), then **every party member** is hit once. One hit (`CODE+0x1A8A4`): danger index `i` from the area-type byte `A4-31203` (**0 -> 0, 3 -> 1, 1 -> 2, 4 or 6 -> 3, other -> 4**, `CODE+0x1B112`), base damage = word `A4-26892[i]`, **doubled `u8 A4-22022` times** (16-bit wrap), applied through `damage_char(member, dmg, luck-save on, percentage-save on, type = kind)` (4.1: percentage save negates it, luck save halves it, the type's resist can quarter it, dead members are skipped). So a trap hurts the *whole party*, the picker is the only one hurt more. The picker `CODE+0x1A9A6` (random kind text) and the animation `0x1AA70` are UI (stubbed in the other units); `A4-22022` and `A4-26892` are map/level data (their loader is the per-screen attrib record, 14.3 - `hyp`).

### 15.5 Located, not harnessed
The main command loop CODE+0xF1C dispatches the keys (move: step handler `LAB_036D(dir)` then `advance_time(1)` = the per-step tick, 14.x clock); `advance_time` is also called by door bash and rest only. The chest disarm (15.6) and the closed food/thief censuses (14.7) replace the earlier 'not found' note; the trap damage (0x1A90E) is harnessed in 15.7 and only the animation/picker (UI) remain stubs; exchange-stats OVL+0x201A and the roster delete/full flows are overlay UI loops that need the same mid-function method.

> **Correction (2026-11-26):** the pass-4 vectors for the Beacon, Fly, Teleport and Town Portal handlers scripted a confirm key even when the cast skipped the confirm (`A4-16140 != 0`), so the *direction/spot key* those handlers read was the confirm key: their success paths were barely exercised. `ncspell2` now scripts the prompt only when it occurs; the ports passed unchanged.
> **Correction (2026-11-26):** harness trap: Unicorn does not apply hooks added after a block was translated; a setup that ran game code left that code unrecorded (missing reads in the footprint). `Rec.run` now flushes translated blocks after the setup.

## 16. Pass 7: the event.dat script interpreter (harness; `rules8.py` / `rules7.ts` / `__tests__/rules7.test.ts`)

Unit `evcell`: CODE+0x175E2 `run_cell_events()` run whole on a party, a position, a facing and a resident event file (synthetic files for the committed subset; the user's own file for the gitignored full set and the `evretail` sweep of all 2,730 triplets of screens 0..59). Real callees: `char_ptr`, `damage_char`, the able tests 0x47A2 / 0x47EC, the title count 0x4614, the pack remove 0x46F0, `pay_gold` / `pay_gems` (15.2), `in_range` 0x63CC, `rand`, the record loader 0x92F2. Logged stubs (they become the engine's host calls): the three key readers (0x97A2, 0x1E9CE, 0x22586), the line input 0x3E32, sound 0x6FB8, the audio wait 0x6798, the sign picture calls 0x3266 / 0x316E, the map loader 0x1B2A, the battle routine 0x51C2, and the 24 service routines of opcode 0x0E. Text, windows and redraws are quiet. A vector whose script ran the program counter out of the A4 window (a runaway token skip, undefined memory in the game) is dropped.

**Memory.** The current location's record is copied into the buffer `A4-18376` (at most 0x8AC bytes) by CODE+0x92F2 from the resident file (pointer `A4-4360`; location `A4-31218`, 6-byte big-endian header entries). The map loader sets `A4-31060 = 0xFFFF` so the next trigger parses the record (CODE+0x1754A: the triplets up to `00 00 00`, then `A4-31060` = the string table = the word's position + the little-endian word, `A4-23620` = the first script). Program counter `A4-31062` (a signed index into the buffer), abort byte `A4-31210`, condition byte `A4-31057`, redraw flags `A4-31056` (bit 0 status, 1 text window, 2 view), text buffer `A4-23868`.

**Trigger** (CODE+0x175E2; the main loop calls it while the cell byte `A4-21974` has bit 7 and `A4-31058` is set, clearing `A4-31058` first; a step and the map loader set it, CODE+0x1372 / 0x1CE0, code). Facing bit = `u8[]@A4-27622[A4-21975]` = 0x10 / 0x20 / 0x40 / 0x80. The triplets are walked from the start; the first `(y << 4) | x` match whose condition byte has the facing bit runs its handler and ends the walk; matches with the wrong facing still count as matches. Then a **deferred handler** (`A4-23878 != 0xFF`, set by opcode 0x0E) runs on the location 60..70 record left in the buffer (`A4-31060` = its first little-endian word, program counter 2), after which the screen's own record is reloaded and re-parsed. **An event cell with no triplet at all fights**: the monster slots `A4-4574[0..10]`, the count `A4-30654` and `A4-31083` are cleared and the battle routine runs (it generates a random encounter, 10.1); afterwards, if the party is still on the cell, the cell's event bit is cleared in both the cell byte and the collision page (one fight per cell), otherwise `A4-31058 = 1`.

**Handler** (CODE+0x17262 `run(h)`): skip `h` 0xFF-terminated segments; if the program counter is not below the string table, only the end test runs. **Era gate:** the handler runs only when its first opcode is 0x22 (the era range test) or the screen's era byte `A4-22027` (from the attrib record) equals the current era `A4-31157` (the low byte of `A4-31158`); otherwise it returns without the cleanup. The loop executes opcodes while the next byte is not 0xFF and the abort byte is clear; at a 0xFF with no abort the cleanup CODE+0x171AC runs (sign off, `A4-21960 = 0xFF`, redraws by `A4-31056`, bit 2 also clears `A4-30046`; `A4-31056 = 0`). Opcode 0x00 and any opcode >= 0x33 set the abort byte.

**Opcodes** (operand counts as `event-vm.ts`; every one harness-verified; `cond` = `A4-31057`):

| Op | Routine | Behaviour |
|---|---|---|
| 01-06 | 0x15924..0x15AEE | text string `k` of the location (the k-th 0xFF-terminated string from `A4-31060`) copied to `A4-23868`, bit 7 dropped, `@` -> line break; 01 sets flag bit 0, 02 bit 1, 03 bits 0-1; 04-06 draw nothing when `A4-31201` is set; 06 replaces `-` by `{` (scanning one byte past an empty string, as the game does) |
| 07 / 08 | 0x15CE6 | wait for Space (07 reads keys with 0x1E9CE when `A4-31202` is 0, else 0x22586; 08 sets `A4-29148 = 0xFD` and reads 0x97A2) |
| 09 / 0A | 0x15D3C | `cond = 0`; read keys (same readers) until Y or N after `toupper`; Y -> `cond = 1` |
| 0B | 0x15DB0 | sign picture: `A4-21960` = 75 for an operand >= 0x80, else a byte of one of five tables chosen by the area type `A4-31203` (0..6); flag bit 2 |
| 0C | 0x15E12 | map transition: screen operand bit 6 -> `rand(1,20)+5` (+0x10 when >= 0x11, bit 7 set); bit 7 -> the square is `rand(1,255)`; `A4-31217/-31216` = the square, the loader runs with `screen & 0x3F`, the script ends (abort + cleanup) and `A4-31058 = 1` |
| 0D / 1D | | sound id / audio wait `n*7+1` (host) |
| 0E | 0x160C2 | abort set, `A4-31046 = 2`; selector 1 (`A4-31046 = 1`), 2-8, 100, 126-131, 201-207, 226 run a service routine; 253 runs one whose answer in the abort byte selects two follow-ups (2: `A4-31218 = A4-31148`, 3: another routine; else abort 1); any other selector in the ranges 9-16, 17-55, 56-75, 76-84, 86-91, 92-94, 101-105, 106-124, 151-152, 227-243, 244-251 loads location 60..70 (CODE+0x92F2 with `A4-31218` swapped) and sets the deferred handler `selector - base` (bases 8, 16, 55, 75, 85, 91, 100, 105, 150, 226, 243). A selector outside them uses an uninitialised local in the game (retail has one such selector, on screen 23: open) |
| 0F / 29 / 14 | | end (abort + cleanup) / abort only / end and clear the cell's event bit (page and cell byte) |
| 10 / 11 / 2B | 0x157FC | skip `n` tokens when cond != 0 / cond == 0 / the latch `A4-30653` != 0; a token's length is the word table `A4-27848[opcode]` (entry 0 is 0) |
| 12 / 13 | 0x16300 | fight: ten monster bytes to `A4-4574`; 12 (fixed, `A4-31083 = 0x80`) also slot 10 `A4-4564` and the count `A4-30654`, 13 (random) clears both; `A4-20302 = 0`; battle; the script ends (abort, no cleanup); a party still able to act re-runs the cell when `A4-30653` or `A4-20302` is set |
| 15 / 18 | 0x16426 | member field test / masked write: member spec (0 = everyone, 1..party, 9 = the picked member, bit 7 = use the old condition as the value), field selector `A4-23870` (the low byte: the member-field table below), mask; test ORs `field & mask` (mask 0 = the whole byte) into cond, write stores `(field & mask) | value` |
| 16 / 28 | 0x16520 / 0x16C86 | item scan (pack +0x3A or equipped +0x28, count matches of the first member that has any) / remove the first pack copy (CODE+0x46F0) |
| 17 / 1A | 0x15620 | load / store a script variable: ids 0-23 `A4-31115+id`, 0x23 `-31144`, 0x27-0x2A `-31140..`, 0x2B `-31136`, 0x2C `-31135`, 0x32 `-31126`, 0x33 `-31120`, 0x3B-0x3E `-31119..-31116`, 0x80-0x83 `-31125..`, 0x84 the era byte `-31157`; any other id sets flag bit 0 and points at address 0 |
| 19 | 0x165D8 | give item (id, charges, flags; bit 7 of the member spec = the id is cond; the spec is otherwise ignored): the first free pack slot of the first member with one, else the first free of the three found-item slots `A4-16156/-16153/-16150` and `A4-31052 = 0xFF` |
| 1B / 1C | | cond < n -> 0 / cond = `rand(1, n)` |
| 1E | | wait up to n polls of key reader 0x22586 (any key ends it) |
| 1F / 20 | 0x1690E (field update 0x167B0) | add (saturating at the field's width) / subtract (refused below zero: cond 0, nothing written for this and later members) a 24-bit value (or cond, bit 7) to the member field, writing the low `op` bytes (3 counts as 4) through the field pointer `A4-1192` |
| 21 | | patch the square (y, x nibble byte): visual page `A4-21946`, collision page `A4-21690`; flag bit 2 |
| 22 / 23 | | cond = era in [lo, hi] / day gate: 0xB5 odd, 0xB6 even, else [lo, hi] on the calendar byte `A4-31198[era]+1` |
| 24 / 25 | | pay gold (little-endian word) / gems (big-endian word) from the party pool (15.2); cond = paid |
| 26 / 27 | 0x16BC0 | pick a member (a digit 1..party with condition < 0x81; ESC ends the script): cond = `A4-23874` = `A4-23871` = the member |
| 2A | | the found-item buffer: gold (24 bit) `A4-16144`, gems `A4-16146`, three items; `A4-31052 = 0xFF` |
| 2C | | `A4-31160 += n`, flag bit 0 |
| 2D | 0x16DBA | class (+0x0F), race (+0x0C, bit 6) or sex (+0x0E, bit 7) equal to one of two values: every member (bit 5 clear) or any (bit 5) |
| 2E | | OR a value into byte `81 + (operand - 0x6E)` of members whose class is 4 / 2 (or 3 / 1, operand bit 7) |
| 2F / 30 | 0x16FEA / 0x17034 | a typed answer of up to 10 characters (space padded) / compare it, upper-cased, with ten stored bytes `0x11A - c` (cond = all equal). The stored bytes are copy-protection or riddle answers: never written down |
| 31 | 0x170BC | damage (little-endian word, or cond) one member, the picked one or everyone through `damage_char` with no saves; the script aborts when nobody can act |
| 32 | 0x17190 | cond = the title-nibble count (CODE+0x4614) |

**Member field** CODE+0x17766 (selector byte, bit 7 = the low byte of a word / long field): selector 0 = the roster index of the record (CODE+0x181B0), 1 = the same with hirelings as 0x80, 2 = byte +0; 3..127 map to fixed record offsets (the 128-entry table, `rules7.ts FIELD`); width word for 0x20, 0x28, 0x35, 0x38, 0x3A, 0x3C, long for 0x31, 0x3E. The value is read into `A4-1194` / `A4-1196` / `A4-1200`.

**Battle continuation.** Everything the routine does after the battle routine returns is fixed (the fight opcodes end their script; the no-match path only clears or re-arms the cell), so a turn-based host can stop at the battle and finish later: `resumeAfterBattle` (verified against the uninterrupted vectors, with a null control). The engine passes the latch bytes back as the real encounter rule (10.2) left them.

**Grades of what remains:** the map loader CODE+0x1B2A beyond the event state (pages, attrib, the screen's area checks) is the engine's `enterScreen` (code); the services behind opcode 0x0E are separate screens (roles read from their screen text: inn, training, tavern, temple, mage guild, blacksmith, two special halls, rest, vendors, trap and found-item handlers, a control room); **pass 8 harnesses the inn, training, temple, guild and blacksmith (section 17)**, the rest are located (17.6); the sign pictures and sounds are not drawn or played; selector 254 on screen 23 is undefined in the game.


## 17. Pass 8: the town services of opcode 0x0E (harness; `rules9.py` / `rules8.ts` / `__tests__/rules8.test.ts`)

Method: each service routine is run **whole**, from its entry to its RTS, on a synthetic party (1..6 members, at least one real; hirelings by roster index >= 24), a town screen 0..4 (training: 0..9), synthetic item records and a random key script. The one key reader CODE+0x97A2 serves everything the service waits on (its menu, the door's yes / no CODE+0x15D9A, the messages that wait for a key, the key after a training, the examine page) and records every key it hands out, so a vector holds **exactly the keys consumed**; the port must consume the same keys, read only what the game read, write the same bytes and log the same host calls. Real: the yes / no prompt, the end-of-script cleanup CODE+0x171AC, char_ptr, rand, the long multiply, toupper, the services' helpers and the already harnessed routines they call (training 5.4, eligibility and cost 12.2 / 15.4, shop price / buy / sell / examine 14.5 / 15.3). Quiet (UI): text, windows, numbers, the character sheet CODE+0x7F68, the text-block loaders CODE+0x9666 / 0x976E (they read a file; the pointer tables they fill are text only) and the text setup CODE+0x1E8B0. Vectors: `svcinn` 600, `svctrain` 3,000, `svctemple` 3,000, `svcguild` 3,000, `svcshop` 3,000 (12,600; subsets of 40 / 150 / 200 / 150 / 200 committed). Null controls: training eligibility with XP strictly above the need, a donation that always blesses, hirelings not healed for free, everyone a guild member, list 2 without the calendar plus counts.

Every service begins the same way (harness): `A4-29148 = 0xFD`, the redraw flags `A4-31056 |= 6` (the inn sets it to 6), the town's door text, the yes / no; **N leaves through the cleanup with nothing changed**; Y sets flag bit 0 and opens the screen. Every service ends through the cleanup (sign off, `A4-21960 = 0xFF`, `A4-30046 = 0` when flag bit 2, flags cleared). The service screens act for one member at a time: the first party member whose roster index is below 24 (a real character), others picked with the digit keys.

### 17.1 Inn (selector 1, CODE+0x1A132; harness)
Y: every party member's town byte `+0x0B` := screen + 1, `A4-31148` := screen, then the roster save CODE+0x339C (it byte-swaps the records for the disk and writes them) and the roster screen CODE+0x1A1F8 (the front end's party selection; both logged stubs here). The engine reports both and keeps the party (the roster screen is the front-end round).

### 17.2 Hall of Training (selector 2, CODE+0x20988; harness)
The door, then the hall loop of 15.4 from member 0 (eligible iff XP >= the need, the cost of 12.2, T trains through 5.4, digits pick a member, G the sheet, ESC leaves). **A training always ends on one key** (the routine's own wait after its message, every path). Which towns have a hall is the event file's (the opcode 0x0E selector 2 cells); the old engine assumption "screens 0..9" is replaced by the event cells.

### 17.3 Temple (selector 4, CODE+0x1E2A6; harness)
Per real member (CODE+0x1DD8E) the routine computes and stores four prices and three spell offers; the town's rate is the word `A4-26388[screen]`:
- **heal** (CODE+0x1DCA2) `A4-22206`: condition 0xFF (eradicated) 1000, condition >= 0x80 100, any other condition or HP `+0x5E` below the base `+0x60` 10, else 0; times the level byte `+0x71` when not 0, times the rate. Buying (key A, only when the price is not 0): pays it (gold `+0x66` >= price), restores HP (`+0x5E` and `+0x74` := `+0x60` when below), condition 0, message 16;
- **restore alignment** (CODE+0x1DC3A) `A4-22202`: 0 when the current alignment `+0x6A` equals the original `+0x0D`, else 100 times the level byte (when not 0) times the rate; key B: `+0x6A := +0x0D`, message 20;
- **donation** (CODE+0x1DC1A) `A4-22198`: the rate times 100, **kept to 16 bits** (a word move after MULU; harmless for the retail rates); key C: pays, ORs the town's bit (`A4-26289[screen]`) into `A4-31134`, draws `rand(1,100)`; when all five town bits are set (`0x1F`) the found-item buffer gets item 0xD4 (`A4-16156`, `A4-31052 = 0xFE`) and the bits clear; a roll **above 90** blesses the party: the 13 per-rest effect bytes `A4-31147..-31135` := 200, 60, 60, 1, 1, 1, 0, 1 (x4), 200, 200 and `A4-22384 += 1` (message 0); otherwise message 4. After the screen closes, a blessing clears `A4-31154`;
- **three clerical spells** (keys D, E, F; CODE+0x1DAC6): spell id = `A4-26378[screen*4 + i] - 0x30`, price code `A4-26358[...]`; the price is 0 unless the member is a Cleric or Paladin (class 3 / 1), its spell-level cap `+0x23` reaches the spell's level (CODE+0x6484: the first `l` of 1..8 with `spell < A4-29662[l]`, else 9) and its book lacks the spell (CODE+0x458A); else the code's low 5 bits, x10 for bit 5, x100 for bit 6, x1000 for bit 7. Buying (CODE+0x1D872): no price message 24, a condition message 8, too poor message 12, else the book bit (`+0x51 + spell/8 |= A4-26289[spell & 7]`) and message 4.
- Every action ends on its message's key and redraws the member; a digit picks another member, G the sheet, ESC leaves. **Hirelings** (roster >= 24, CODE+0x1E116) are served **free**: condition cleared, HP restored, alignment restored, then a digit or ESC.

### 17.4 Mage guild (selector 5, CODE+0x1E3E6; harness)
Membership: the first party member whose byte `+0x79` has the town's bit `A4-26281[screen]` makes the party members (the scan stops there). Non-members see the screen and can do nothing. Members: four sorcerous spells per town (CODE+0x1D97A: id `A4-26338[screen*4 + i]` as is, price code `A4-26318[...]`, classes Sorcerer and Archer, 4 / 2), bought with A..D as at the temple (17.3). Quirk: after D the routine does not reset the shown member (`A4-22386`), so the gold line is not redrawn; no other effect. Digits pick another real member, G the sheet, ESC leaves.

### 17.5 Blacksmith (selector 6, CODE+0x1C54A; harness)
Menu: A..D the four stock lists, E sell, F examine, G the sheet, digits pick a real member (the buyer `A4-23102` = charPtr(`A4-23098`)), ESC leaves. A list (CODE+0x1C25A) **restocks on every redraw** (CODE+0x1C00E), so the stock is unlimited:
- lists 1..4: item ids and plus counts from tables of 6 bytes per town (`screen * 6`): list 1 `A4-26862` / `-26832`, list 2 `A4-26682` (the same table for both, then the plus counts are replaced), list 3 `A4-26802` / `-26772`, list 4 `A4-26742` / `-26712`; **list 2's plus counts** are one byte for all six slots chosen by the calendar day `d` (`A4-31198[era]`): `d % 30 == 29` -> `A4-26652[d / 30]`, else `A4-26646[d % 30]`; **list 4** moves its counts into the charge bytes (and clears the plus counts); in town 1 slots 2 and 4 then get charges 5 and 2;
- sell (E) and examine (F) mirror the buyer's pack (CODE+0x1B646: ids, charges, flags);
- then each slot's price (14.5) into `A4-23094` and the record's class mask (`+13`) into `A4-23058` (display: a '-' marks an item the buyer's class cannot use).
A..F in a list buy (14.5), sell (15.3) or examine (15.3: paid, then the item page until ESC) slot A..F; each message waits for a key.

### 17.6 Located, not harnessed (the other selectors; `mm2-remake-services-2`)
> **Correction (2026-12-04, pass 12):** all of these are now harnessed (section 21.7); the roles below were partly wrong (129..131 are one found-item routine with an argument, 201 / 202 one quest routine, 203..207 experience, hit-point and era vendors, 253 a guardians' fight).
- **Tavern** (selector 3, CODE+0x1D208, helpers CODE+0x1C902..0x1D1E0; code-read only): food for the whole party at the word price `A4-26434[screen]` (each member's food `+0x25` raised to 40 when below), drinks / tips from a six-entry price table `A4-26424` and a per-town table `A4-26412`, rumours by the calendar (CODE+0x1C962: day 180 -> 3, day a multiple of 30 -> day / 30, else the parity). Not harnessed.
- Selectors 7 (CODE+0xA62C), 8 (0x9D76), 100 (0xDF04), the trap and found-item handlers 126..131 (0xD576, 0xD634, 0xD6A4, 0xD89C with an argument), 201 / 202 (0x19AB4 / 0x19AC4 -> CODE+0x1980A with 0 / 1: a lettered choice A..D whose outcome can put the party at (9,10), or (3,5) for 1, and reload the screen; code-read only), the vendors 203..207 (0x1445A..0x1480A), 226 (0x18204) and the control room 253 (0x1493C and its follow-ups 0x1A1F8 / 0x5376). Roles are read from their screens (not quoted) and are `hyp` until harnessed.

## 18. Pass 9: the play screen (harness; `rules10.py` / `tools/mm-classic/mm2/screen.ts` / `screen.test.ts`)

Not a rule of play but the layer the original-mode remake draws with (docs/mm-classic-ui-design.md phase A). Method: the draw routines run **whole** in Unicorn; the SAS/C glue stubs of graphics.library that they reach through the A4 jump table (Move CODE+0x257BA, Draw 0x25778, Text 0x25828, SetAPen 0x257E8, SetBPen 0x257F8, SetDrMd 0x25808; BltBitMap 0x25728 and the others are not reached by these routines) are replaced by a recorder that keeps the text screen as a 40 x 24 cell picture: per cell the character code, the foreground pen, the background pen and the draw mode of the Text() call that wrote it, and the cells a Move/Draw fill covered. The windows are made as the overlay's start-up makes them (OVL+0x618..0x65E: text window (0, 0)-(39, 23) -> `A4-31302`, pixel window (0, 0)-(319, 191) -> `A4-31294`). Vectors: `uiscreen` 2,000 (120 committed), synthetic inputs only (party slots, names of random letters, conditions, hit points, the calendar, the mode byte, the facing letter, the protection bytes, a message), the picture as an FNV-1a hash of each row's 40 codes plus the pens and draw modes as hex digits; the strings the routines print come from the executable and are part of the hash, never stored. The TypeScript port reads them from the user's `mm2` at the same call sites (`Mm2Exe.peaString`, the option pointer table `A4-29722`) and reproduces **2,000 / 2,000 pictures cell for cell** and the mode byte after; null controls: no condition highlight (disagrees on > 1/3), party column 21 instead of 20 (> 1/2).

### 18.1 The text screen (code-read primitives, harness-verified composition)
- **Geometry.** Screen 320 x 200, 5 planes (start-up `InitBitMap(bm, 5, 320, 200)` OVL+0x48E). The font is the user's `fonts/mm2/8` (8 x 8, baseline 6, codes 0-127; codes 1-21 are the frame, rule and popup-box glyphs) set on the rastport at start-up (OVL+0x47A). A cell (col, row) is drawn by `Move(8 col, 8 row + 14)` + `Text()` (CODE+0x221DC), so its top-left pixel is (8 col, 8 row + 8): the 192-row pixel window starts at y = 8 (its fills draw from y = 8). Rows 0-7 of the screen are not drawn by the text layer.
- **Window record** (CODE+0x21624 makes one; the current one is `A4-24984`): x0, y0, x1, y1 (cells), cursor x, y, pen, fill pen, type (+8), flags (+10: bit 3 inverse video, bits 0-1 = 2 centre each line). `gotoxy` CODE+0x22108 (clamped to 39 / 23 by CODE+0x21524), `pen` 0x22076, `inverse` 0x220BE, `putc` 0x218EA (0x100 clears the window; CR / LF; else one cell, then the cursor advances when `A4-24966` is set and wraps past x1 - x0; a cursor below the window scrolls it), `puts` 0x22376 (one Text() per line; LF; centring), the number printer 0x22480 -> 0x2249C (right-aligned in a width of at most 24, padded with the given character), the cell clear 0x042DC (fill with the window's fill pen), the box 0x0410A (corners, edges; the last corner without advancing), the rules 0x04032 (glyphs 6, 5..., 7) and 0x04088 (9, 11..., 8). Draw mode: JAM2, JAM2 | INVERSVID for the inverse flag, JAM1 when the fill pen is 0xFF (the rastport's BPen then keeps its last value).
- **Pens.** Frame `A4-31313` (2), text `A4-31314` (1), popup box `A4-31312` (8), popup fill default `A4-31308` (14). The screen palette is the last image palette loaded: the image loader (22C24 command 0x10, CODE+0x23322) reads an image file's 32 words into `A4-1264` and CODE+0x23ED2 loads them with `LoadRGB4`; the start-up's last load before the main loop is `nwcp.32` (OVL+0x688, after `sky.32` at OVL+0x660), so the text pens are `nwcp.32`'s palette (**code**; whether a later image load replaces it during play is not traced).

### 18.2 The explore screen (harness)
- **Frame** CODE+0x60F4: box glyphs 1, 2, 3, 4 / 5 / 11 round the screen, rules on rows 16 and 18, the rule in column 27 from row 0 to 16, the status separators in columns 12, 21, 31 (CODE+0x60B6). **The 3D view** is the frame's interior, cells 1-26 x 1-15 = pixels (8, 16)-(215, 135), 208 x 120: the size the frustum renderer draws (`tools/walker-mm`, `VIEW_W` / `VIEW_H`; its origin (8, 8) is in pixel-window coordinates) (**code**: the interior; the view routine's own blit was not traced).
- **Status line** CODE+0x560A (separators, then CODE+0x62C8): the right-panel key (mode `A4-31154` 0 -> the protection key, 1 -> the options key, other values print nothing), the day `A4-31198[A4-31158]` (width 3), the year `A4-31178[...]` (width 4), the facing letter `A4-31153` (a byte >= 0x80 is printed as itself); it clears `A4-31205`.
- **Party lines** CODE+0x6150: eight slots `A4-31082`, two per row on rows 19-22 in columns 1 and 20; an empty slot (0xFFFF) clears 19 cells; else " n) " + the name (the record's NUL-terminated bytes) + " " in **inverse video when the condition byte +0x26 is not 0**, then "/" and the hit points `+0x5E` (left-aligned in 3 cells; above 999 the executable's 3-character string at CODE+0x625A). There is no other column (no SP, AC or condition text) on the play screen.
- **Right panel** (cells 28-38 x 1-15): the options list CODE+0x5D54 (15 strings from the pointer table `A4-29722`, rows 1-15; from another mode it redraws the status line, puts the protection key back and sets the mode 0) or the protection panel CODE+0x5E28 (light, magic and force protection with the numbers `A4-31147..-31145`, levitate / guard dog / walk on water when `A4-31144..-31142`; mode 1 and the options key). The panel's picture (cells 28-38 x 1-8, CODE+0x1E74 drawn off screen and copied in by CODE+0x21ED8 from `nwcp.32`, a hyp from the call's rectangle (224, 8)-(301, 71)) is a stub in the harness and is open (`mm-ui-protect-picture`).
- **Message line** CODE+0x54F2: the status separators give way to the rule (unless `A4-31205`), the status row is cleared and the message centred on it; the next status redraw restores the separators.

### 18.3 Keys and the other screens (code-read, not harnessed)
- **Explore keys** (main loop CODE+0xF1C, the upper-cased key dispatched by the subtract chain CODE+0x1482): 0x11 (Ctrl-Q) quit prompt, B bash (0x9B48), C controls (0x13CCE), D dismiss (0x141F4), E exchange (0x20F58), M (0x0223A, role open), O options panel, P protection panel, Q quick reference (0x907A), R rest (0x19E20), S search (LAB_02D3), U unlock (0x20CA2), 1-8 view a member (0x907A). The key reader CODE+0x22586 turns raw keys into 0xF0-0xF3: cursor left / keypad 4 -> 0xF0, right / 6 -> 0xF1, up / 8 -> 0xF2, down / 2 -> 0xF3 (CODE+0x22698); 0xF0 / 0xF1 turn (LAB_0370), 0xF2 / 0xF3 step (LAB_036D + `advance_time(1)`).
- **Encounter** CODE+0x51C2: the encounter banner on the message line (the string at its call site CODE+0x51CE), sound 2, then CODE+0x12C6E: the monster list window (22, 1)-(38, n + 2 + 3 when more than ten), boxed in the popup pen, one monster name per row (CODE+0x5070), "+N" with the string at CODE+0x12E5E and the eleventh's name; the surprise messages (CODE+0x12F30 / 0x12F44 by `A4-31083` 2 / 3), then the options row (CODE+0x12F74; 'S' is read as 'X'), B opens the bribe menu (CODE+0x12FBC: 1 food, 2 gold, 3 gems, ESC).
- **Popup box** glyphs (CODE+0x0425A): 0x10 / 0x11 / 0x12 / 0x13 corners, 0x0E top, 0x0F bottom, 0x14 left, 0x15 right; a window is cleared when made current (CODE+0x21B9A -> putc 0x100). The message box CODE+0x6732 is the window (10, 7)-(29, 19) with the popup fill pen, closed by ESC.
- **Monster pictures**: the encounter loads `NN.anm` through 22C24 command 0x16 and animates it with 0x17 (CODE+0x316E, 0x23C8C); the picture's position and which sequence block plays when are not traced (the remake centres it in the view window and loops the first block: **hyp**, `mm-ui-layout-capture`).
- **Party command menu** CODE+0x119C2: key map in 14.7; its per-key dispatch is still not harnessed (`mm2-remake-command-menu`), and the battle screen's own layout (what the menu prints where) is not traced.

## 19. Pass 10: the front end (harness; `rules11.py` / `tools/mm2/rules9.ts` / `__tests__/rules9.test.ts`)

The screens before play and the inn's party screen: the title with its menu, the menu's text pages, the roster viewer, character creation, the start-up's roster screen and the inn's hand-over to it. Method: pass 8's (whole routines, scripted keys) plus pass 9's picture recorder extended to the game's **two drawing pages**. The graphics driver CODE+0x22C24 runs for real: command 1 (CODE+0x22CCC) picks the rastport the text layer draws on (page 0 `A4-1152`, page 1 `A4-1004`; the page word `A4-24974` is written by CODE+0x21EAE), command 8 (CODE+0x21ED8 -> 0x22EAA) copies a pixel rectangle from one page to the other and command 9 (CODE+0x21F5E -> 0x22F88) a whole page; only BltBitMap (CODE+0x25728) is modelled, as a copy of the cells whose top-left pixel lies in the source rectangle. At every raw key read (CODE+0x22586, the one reader under CODE+0x42AA, 0x428A, 0x3D8C and the line input 0x3E32) the visible page is hashed (`pics`: FNV-1a over the codes, pens and draw modes of the 960 cells), so a port must show the same screen at **every** key, not only at the end; `rows` is the final picture per row (pass 9's digest), `keys` the keys consumed, `calls` the logged host calls, `init` / `wpre` / `fin` the A4-window footprint without the text layer's own bookkeeping bytes (`TEXT_LAYER` in `rules11.py`: pen caches, the cursor-advance word, the current window and rastport pointers, the window records). Inputs are synthetic (roster records with random-letter names, items with random-letter names, a globe.32 text of random letters); the executable's own strings are part of the hashes and are never stored. Vectors: `feroster` 3,000, `feinn` 1,000, `fecreate` 3,000, `feview` 3,000, `femenu` 500, `fetext` 300, `feintro` 1,000, `feglobe` 60 (subsets of 150 / 60 / 150 / 150 / 40 / 30 / 60 / 3 committed). The port (`rules9.ts`) reproduces every footprint, key count, host call and picture; null controls: no town check on the roster keys, two roll passes instead of three, no race modifiers, names not padded, plain decimal numbers (no power-table quirk, 19.1), the bottom rows not restored from page 1.

### 19.1 The text layer, completed (harness through the pictures)
- **Two pages.** Page 0 is the one on screen. Most screens are built on page 1 and shown with a whole-page copy, and a character page is drawn over a page-0 copy kept on page 1, then put back with the reverse copy (CODE+0x21F5E(0, 1) ... (1, 0)). The page copy from page 1 first reads and clears two redraw flags (`A4-30046`, `A4-30155`).
- **Pens per rastport.** Text() (CODE+0x221DC) sets the draw mode on both rastports, the BPen on both only when the window's fill pen differs from the cache `A4-854` (0xFF draws without background), and the APen on the current one only when the window's pen differs from the pixel window's fill-pen byte (+0x12, set by CODE+0x21704 with driver command 2 on both rastports). A cell clear (CODE+0x42DC) goes through the pixel window and puts that pen back after.
- **Numbers.** CODE+0x2249C counts digits against the power table `A4-0x616A`, whose eleventh entry is 10^10 mod 2^32 (1,410,065,408): any value from there up prints eleven characters, the first being value / 1,410,065,408 + '0' (so 4,000,000,000 prints '2' followed by the ten digits of the remainder). The roster screen's experience and gold fields show it.
- **Backspace** CODE+0x2215E: a blank without advancing, then one cell back; from column 0 to the previous row at column y1 - y0 (the routine subtracts the window's row bytes, not its column bytes; kept as the game does it). **Line input** CODE+0x3E32(buf, max): the blinking-cursor key CODE+0x3D8C, Backspace / 0xF0 rub out, 0x20-0x7F append up to max, Esc erases the line and returns 0, Enter ends.
- **Key routines**: CODE+0x42AA(lo, hi) reads until Esc or a key in lo..hi (unsigned bytes), CODE+0x428A(k) until k; the C library's `toupper` (CODE+0x2408E) where letters are compared.

### 19.2 The roster screen CODE+0x826 and the inn's hand-over CODE+0x1A1F8 (harness)
- **Screen.** Boxed page 0 with the town's name centred on the top rule (the five town names, `A4-0x793C`), the counts of characters and hirelings in the party (rows 1-2), the list (CODE+0x448: 24 records of the current page in two columns of 12, a tick glyph 0x17 for those in the party, name + class letters of the town's own characters, every record in use when the town argument is 0), a full-party line in inverse video when characters + hirelings = 8, the bottom prompt (or the 'Esc to go back' line in mode 2 of `A4-31202`) and the page word.
- **Keys** (CODE+0x42AA(1, 0x7A) + `toupper`): **A-X** shows that record's character page (CODE+0x398C) when it belongs to this town (town byte +0x0B = town + 1; on the hireling page also its hire flag `A4-31115`), with V for the spell list (CODE+0x6732, a host call here) and Esc back; **Ctrl-A..X** adds or removes it (CODE+0x6E0, the 15.6 rule, with the tick drawn or blanked); **Space** the other page of 24; **1-5** switch to another town's roster (the party is emptied, its size set to 0); **Z** with a party leaves (the return value counts these); **Esc** (outside mode 2) asks to quit, Y quits the game (CODE+0x5360), N redraws.
- **Leaving.** `A4-31148` (the inn's town) := the town; the party's x / y bytes (`A4-31217` / `-31216`) and facing letter (`A4-31153`) from the per-town tables `A4-0x7670` / `-0x766B` / `-0x7666`; CODE+0x5636 sets the facing mask / shift bytes from the letter (N 0xC0 / 6, E 0x30 / 4, S 0x0C / 2, W 0x03 / 0).
- **Character page** CODE+0x398C: name, sex, alignment, race, class ('+' after it when byte +0x79 has bit 7), 24 labelled fields placed by the tables `A4-0x7520` / `-0x7508` with labels `A4-0x74F0` (level, hit points, maximum, age, the stats, spell points, experience, gold, gems, food, thievery %, the two skill names `A4-0x78E0` by the nibbles of +0x50, the condition word by CODE+0x36AE: 0 none, 0x81 / 0x82 / other high values the three death words, else the lowest set bit + 1), two extra labels for hirelings, the six equipped and six pack items with their plus counts (`&0x3F`).
- **Inn** CODE+0x1A1F8 (opcode 0x0E selector 1 after the sign-in, 17.1): the roster screen, then the explore frame and a message drawn on page 1 and shown, the mode byte put back, `A4-31206` / `-31218` := 0xFF, `A4-31203` := 7, the map loader CODE+0x1B2A(`A4-31148`, x, y) (a host call), the party counted again, the events re-armed.

### 19.3 Character creation OVL+0x277E (harness, the whole screen)
- Page 1 cleared and boxed, the bottom line, shown; the header; the labels (OVL+0x1C0E: the roster-full line when no slot is free, the seven stat names `A4-0x76B4`, the eight classes, two help lines), the animation (OVL+0x175A: eleven clips of throw.32 blitted on page 1 at `A4-0x6344` - 1 / `A4-0x632E` + 8, the band (8, 8)-(0x137, 0x4F) cleared first and copied to page 0 after each), then the loop OVL+0x26C0: the 14.2 roll (stats printed two wide), **A-G** exchange (OVL+0x201A, 14.2), **1-8** make a character of that class when a slot is free (OVL+0x214E: the class name, the race list and prompt, the alignment and sex lists, the name prompt with line input of 10; the 14.2 dialogue rules), **Space** the animation then a reroll, **Enter** a reroll, **Esc** leaves. A made character is built (14.2), the roster saved (CODE+0x339C, host call), the labels redrawn, the animation played, the stats rerolled and `A4-31054` lowered by 23 x the name length.

### 19.4 The title menu OVL+0x2DDA, its pages and the roster viewer (harness)
- **Menu strip** (Intuition, built by the routine: three menus at x = 0, 0x38, 0x70, two items each, 0x0B high; labels at the LEA sites listed in `tools/mm-classic/mm2/front-screen.ts`): menu 0 = the about page (OVL+0x3550) and the way into the game; menu 1 = two setup text pages (OVL+0x3AD2, 0x3BDE); menu 2 = the roster viewer (OVL+0x37FE) and creation (OVL+0x3AC6 -> 0x277E). A pick is `MENUNUM | ITEMNUM << 5` (OVL+0x282C; 0xFFFF = none: one animation step). Each handler runs with the strip removed (OVL+0x28DC) and put back after (0x299A). The way into the game leaves the loop and divides `A4-31304` by 28 (used by the copy-protection step, 19.6); on leaving, the animation is stopped (mode 2) and the strip removed.
- **Text pages**: page 1 boxed with an any-key line, shown; the about page prints the 14 centred lines of the globe.32 table at `A4-4288`; the two setup pages a centred title and 14 / 9 lines from column 1 (tables `A4-4132`, `A4-4004`); the page then waits for a click or key (OVL+0x28CC, **code**).
- **Roster viewer** OVL+0x37FE: header, list of every record in use with its town number, A-X opens a character page; on the characters' page **Ctrl-D deletes** the record after a Y (OVL+0x371C: town byte cleared, the party emptied, the roster saved with `A4-31054` set to 0x152 around the save) and **Ctrl-N renames** it (OVL+0x3650: line input of 10, padded with blanks, the roster saved); hirelings are view only (any key but Esc is ignored).

> **Correction (2026-12-04):** 14.2 said no roster delete exists. It does, in the roster viewer of the title menu (OVL+0x371C, Ctrl-D, harness `feview`), with a rename beside it (OVL+0x3650). The earlier census searched for a delete *string*; the prompt is a globe.32 string, not in the executable. Also 14.2's "`1`-`5` = pick a save-slot set": the digits switch the roster screen to another **town's** roster (19.2).

### 19.5 The title animation OVL+0x2AC0 and the globe.32 text (harness)
- **Mode 0** resets the clip state (`A4-22058` script pointer, `-22054` / `-22050` saved areas, `-22060` count) and plays the tune: 0xC5 bytes at `A4-0x6285` as (note + 0x10, duration index into the words `A4-0x61BC`, 0 counted as 1) through CODE+0x77AA, stopped by any input (OVL+0x2876). **Mode 1** is one step: with no script running, `rand(1, 100)` picks one of eight clip scripts by range (0-49, 50-53, 54-55, 56-57, 58-59, 62-63, 64-65, 66-67; the others pick none); a script byte 0-10 blits clip n of introclips.32 at its rectangle (`A4-0x6318` / `-0x6302` + 3 / `-0x62EC` / `-0x62D6` + 3), saving the area under it first for the first two clips of the script (driver 0x0B); 0x10 waits; 0x20 / 0x40 put the first / second saved area back (0x0C); 0x7F ends the script (the second area is freed without being put back). **Mode 2** frees what is left and copies `A4-31212` to `-31214`. Placement on screen (**measured**): the clips agree with intro.32 underneath (72% of their opaque pixels, against at most 32% at other offsets) when the picture sits 3 pixel-window lines above the clip rectangles, i.e. intro.32 at screen line 11 under Intuition's 11-line title bar.
- **globe.32** (OVL+0x7F4..0x9A2): read whole (0xBE1 bytes) into an allocated buffer, XOR'd with the 5-byte key at `A4-0x7675`, then seven pointer tables (`A4-4288` 14, `-4232` 18, `-4160` 7, `-4132` 15, `-4072` 17, `-4004` 10, `-3964` 23 strings) are filled by walking the NUL-terminated strings. The start-up re-packs and frees it after the copy-protection step (OVL+0xA8A..0xC0A).

### 19.6 The start-up between the menu and play (code)
After the menu loop: the copy-protection screen (OVL+0x1288: three tries, a question picked at random, a typed answer reduced to a number and compared with `A4-31304`; a failure plays a sound) - described here only; the remake does not run it and no answer is recorded anywhere. Then the optional resident loads (by free memory), then `A4-31218` := the inn town `A4-31148`, page 1 cleared and shown, `A4-31202` := 0, the roster screen until it returns non-zero, the pen bytes `A4-31308` := 0x16 and `A4-31312` := 0x12, the party counted. Where `A4-31148` comes from on a fresh start is open (DATA holds 0; the roster file's tail is not traced).

### 19.7 In the remake
`tools/mm2/remake/front.ts` runs these routines in a 'front' mode (keys replayed from the screen's snapshot, saved with the game); a new game in the shell starts at the title (`?front=0` skips it); the view (`tools/mm-classic/mm2/front-screen.ts`, `front-view.ts`) replays the same routine onto a text screen for the picture, draws intro.32 with the clip animation on a private copy of the memory, the menu strip and the creation band. The tune plays since pass 14 (23.5). Open: the spell list key (CODE+0x6732) is a host call, the copy-protection screen is skipped, the palettes per screen are hyp (intro.32 for the title and its pages, throw.32 for creation, nwcp.32 for the roster screen), `A4-31148` on a fresh start.

## 20. Pass 11: the main loop and the world round (harness; `rules12.py` / `tools/mm2/rules10.ts` / `__tests__/rules10.test.ts`)

The explore-mode main loop CODE+0xF1C and what it reaches between two keys: the step and turn handlers, passability with the movement skills, the screen borders and view cells, the page cache, the wandering roll, the water hazard, rest, search and the chest screen. Method: pass 8's (whole routines with key scripts) on a coherent random world state (`world_state()`: party, pages, neighbours, attrib bytes, found buffer, flags). The main loop itself is entered at its key read (CODE+0x1288) and runs until the key script is exhausted; text, windows and drawing are quiet stubs, and the stubs that read state now count those reads in the footprint (`emu.py` `on_read`, `harness.py` `track_reads`). Host calls logged in order: `battle` (the 11 monster slot bytes, `A4-30654`, `A4-31083`), `events`, `gameover`, `rest`, `search`, `bash`, `unlock`, `controls`, `dismiss`, `exchange`, `mkey`, `view`, `goto` (the map loader CODE+0x1B2A), `sound`, `pic`.

| Unit | Routine | Vectors (full / committed) | Null control |
|---|---|---|---|
| `mlpass` | passability CODE+0x9424 | 3,000 / 200 | one skilled member enough (`noSkillGate`) |
| `mlcells` | view-cell refresh CODE+0x19D6 | 2,000 / 100 | - |
| `mlpages` | page cache CODE+0x2546 | 300 / 8 | - |
| `mlrest` | rest command CODE+0x19E20 | 3,000 / 200 | a rest that takes no time (`restNoClock`) |
| `mlchest` | search CODE+0x4800 + chest screen CODE+0x1B19C | 3,000 / 250 | trap level without the low-richness roll (`plainChest`) |
| `mainloop` | CODE+0xF1C from its key read, whole | 3,000 / 250 | the wandering roll counted after a move (`rollWhileMoving`) |

The committed subsets keep the first vectors of each rare branch (battle, goto, events, search, rest, pic, a sprung trap, each passability result).

### 20.1 The loop (harness, `mainloop`)
- **Head** (LAB_00FB..LAB_010D): the party-dead test (host `gameover` when nobody can act); the redraw's state when `A4-31204` is set and `A4-31056` clear (the dark flag `A4-31201` from no light `A4-31147` and the map flag `A4-22016` bit 7 or the cell's bit 5, `A4-31200`, the auto-map mark for a member of skill 3). Then, **unless the last key was C, M, O, P or Q** (after those the loop goes straight back to the key), the wandering roll and the hazard (20.2), then the tail.
- **Tail** (LAB_010D..LAB_010F): while the party's collision byte `A4-21974` has bit 7 and `A4-31058` is set: `A4-31058 = 0`, the events (CODE+0x175E2, section 16). Then a found item marked 0xFE (the temple's gift, 17.3) becomes 0xFF and the search runs.
- **Command** (LAB_010F..LAB_012C): `A4-31210 = 0`, `A4-20302 = 0`; when someone can act, `A4-31204 = 0`, a key (0 is skipped), `toupper`, the end-of-script cleanup CODE+0x171AC when `A4-31056` is set, the dispatch; then (LAB_012B) a party that moved (`A4-20302`) and can act re-arms the events (`A4-31058 = 1`).
- **Dispatch** CODE+0x1482 by subtraction: Ctrl-Q the quit prompt (Y / N, Esc = N); B bash; C controls; D dismiss; E exchange; M; O / P the right panel (options / protection: `A4-31154` 0 / 1, the status line first when it changes); Q quick reference; R rest, then the full redraw, `A4-31058 = 1`, `A4-31205 = 1`; S search; U unlock; 0xF0 / 0xF1 turn (and `A4-31058 = 1`: a turn re-runs the square's events); 0xF2 / 0xF3 step forward / back then **`advance_time(1)` whether or not the step happened**; a digit 1..party size views that member.
- `advance_time` (13.7) as the loop calls it adds one thing the 13.7 unit stubbed: a one-tick call on a dark square (cell bit 5) that burns a unit of light (`A4-31147`) shows the protection panel (CODE+0x69DC -> CODE+0x5E28).

### 20.2 Wandering encounters and the water hazard (harness, `mainloop`)
- Off an event square (`A4-21974 < 0x80`): `r = rand(1, A4-22033)`; `A4-22033` is the **attrib record's byte +0x09** (60 retail values: 50..250, mostly 100). `r == 1` is an encounter, **void when the party moved this turn (`A4-20302`) or won / avoided a fight (`A4-30653`)**: the roll is drawn either way (it moves the RNG), so a wandering fight only comes after a command that did not move the party (turn, rest, search, a blocked step, a view, the panels...).
- On the overland (`A4-31202 == 1`) of a screen whose graphics set `A4-30304` is 10 the roll only counts on water (terrain class 4 of the party's visual byte) and brings `6 - r` monsters of id `0xE1 + r`, `r = rand(1,5)`, into the slots (`A4-4574`); otherwise a random encounter with the slots, `A4-30654` and `A4-31083` cleared. Either way the host `battle` (CODE+0x51C2), then the tail.
- **Water hazard:** without an encounter, on the overland of another screen, on water (class 4) with nobody of skill 12 in the party, `rand(1,60) < 10` shows a message, waits for a key and puts the party on the attrib entry square (`A4-22028`, through the border test CODE+0x1D0A and a full redraw).

### 20.3 Moving (harness, `mlpass`, `mlcells`, `mlpages`, `mainloop`)
- **Passability** CODE+0x9424 returns 0xFFFF (go) or a message number. The collision byte's bit for the facing (`A4-21974 & A4-21976 & 0x55`) clear: go. Indoors a set bit blocks with the wall code of the party's visual byte for the facing (`A4-21972 >> A4-21975`, 3 counted as 1). On the overland the bit only marks special terrain: the visual bytes ahead (`A4-21972[1]`) then here (`[0]`) are classed by the 32-byte table `A4-29194` (low five bits): **class 1 needs two members of skill 11 (mountaineering), class 3 two of skill 13 (pathfinding), else 5; class 4 on a screen whose `A4-30304` is 10 needs walk on water (`A4-31143`), else 6**; any other class goes. The skill count is rules7 `titleCount` (16).
- **Step forward** LAB_0363 CODE+0x56FC: blocked -> the message (pointer `A4-29750[r]`, `A4-31205 = 1`, sound 1); else the step counters CODE+0x4672 (the indoor `A4-31135` or overland `A4-31136` counter - 1 while not 0; with walk on water / levitate / guard `A4-31143 / -31144 / -31142` or that counter running, the options panel gives way to the protection panel), the delta by the facing letter `A4-31153` (E +x, N +y, S -y, W -x), the border test, `A4-31204 = 1`, then the move's bookkeeping: `A4-20302 = 1`, `A4-30653 = 0`, the found buffer emptied (CODE+0x63EE: gold `A4-16144`, gems `-16146`, the three items), sound 0.
- **Step back** LAB_0367 CODE+0x5762: the counters first, the facing reversed, the masks, the border test and the passability on the reversed facing; a success moves with `A4-31204 = 2` then 1; a blocked step back shows no message.
- **Turn** LAB_0370 CODE+0x5838: 0xF1 right (N E S W), 0xF0 left; the masks CODE+0x5636 (N 0xC0 / 6, E 0x30 / 4, S 0x0C / 2, W 0x03 / 0), sound 0, the view cells (or a border), `A4-31204 = 1`.
- **Border** CODE+0x1D0A: a position byte at 0x10 / 0xFF crosses into the attrib neighbour (x: `A4-22036` / `-22034`, y: `A4-22037` / `-22035`); a real one (not 0xFF) masks the position to 0..15 and calls the map loader, else the view cells are refreshed.
- **View cells** CODE+0x19D6: three rows of four visual bytes (`A4-21972` / `-21968` / `-21964`) by the facing's six-byte table (`A4-30278` N, `-30272` S, `-30266` E, `-30260` W: the row step and the two row origins), read through LAB_0159 which takes a coordinate 0x10..0x12 or above 0xFC from the neighbour's visual page; then the party's collision byte `A4-21974`.
- **Page cache** CODE+0x2546: when the screen `A4-31218` is not the cached one `A4-31206`, its collision and visual pages and the four neighbours' visual pages (into `A4-21434` / `-21178` / `-20922` / `-20666`) from the resident map (pointer `A4-4364`, 512 bytes a screen).

### 20.4 Rest (harness, `mlrest`)
CODE+0x19E20: `A4-31056 = 1`; a square with collision bit 3 refuses (message); a Y / N; the hirelings' pay CODE+0x19AD6 (the sum of their `+0x66` longs through the pool payment CODE+0x6ACE, 15.2; unpaid: no rest); **the ambush** CODE+0x19D64: off an event square, without the guard `A4-31142` and unless `A4-31084` was set (it is cleared), `rand(1,50) == 2` puts every living member to sleep (condition bit 4), `A4-31083 = 3` (the monsters surprise the party) and starts a fight; otherwise the rest CODE+0x19B28 (5.5) with what that unit stubbed: the AC recalculation CODE+0x67E6 (every member: `+0x24` = stat bonus of speed `+0x13` (0 when >= 0xF0) + base `+0x1F`, at most 255) and **`advance_time(0x55)`** after the party, and the roll at its end.

> **Correction (2026-12-04):** 5.5 calls the `rand(1,60) < 10` roll at the end of the rest an interruption. It is the **return to the present era**: unless the era word `A4-31158` is already 9, it sets 9 and calls the map loader for screen 0 at its entry square (CODE+0x1B2A(0, 0xFF, 0xFF)). The remake's engine had read it as an encounter. A rest also takes time (0x55 ticks), which the 5.5 unit could not see.

### 20.5 Search, the chest screen and the hand-over (harness, `mlchest`)
- **Search** LAB_02D3 CODE+0x4800: nothing in the found buffer (no item, no gold, no gems): `A4-31205 = 1`; else the chest screen.
- **Chest screen** CODE+0x1B19C with `A4-31052 == 0`: the trap level from the richness `n` (the non-zero high three bytes of the gold, the two bytes of the gems, at least 1; +1 when an item's plus count is above 1; + the highest plus count / 4; at most 8): a level below 4 becomes `rand(1,100)` when that is 30 or more, else 0. The picture by the area type `A4-31203` (0..6 -> 0x46, 0x48, 0x47, 0x49, 0x4A, 0x47, 0x4A; 7 and up reads an uninitialised local, so the harness keeps `A4-31203` in 0..6), sound 5, then keys: **1 open** CODE+0x1AEC2 (with a level other than 0xFF a member is picked and rolls: `rand(1,100) <= 0x60` and `<=` the thief byte `+0x1E`; a failed roll on a trapped chest springs it; then, when someone can act, the hand-over and one key), **2 disarm** CODE+0x1AF6E (always picks and rolls, then opens as level 0xFF), **3 detect** CODE+0x1AFE8 (text only: magic items inside, trapped or not), **4 leave**. The member picker CODE+0x1AE2E takes a digit for a member able to act or Esc.
- **The trap** CODE+0x1AA70: its kind is `rand(1,100) % 4` (CODE+0x1A9A6: the text by the area's danger index `A4-27060`, sounds 0, 1, 0), then CODE+0x1A90E (15.7) which opens with the same three sounds and a timed wait (CODE+0x6798, UI) before the hits. The chest's own level only decides that there is a trap. This closes the trap picker that 15.7 left as UI.
- **Hand-over** CODE+0x1AC94: the found gold divided among the real members (roster < 24, unsigned division), the gems among everybody (16 bit), then the three items through CODE+0x1AB0C (the first member with a free pack slot; id `+0x3A`, charges `+0x40` from `A4-16150`, flags `+0x46` from `A4-16153`, sound 9; nobody with room: `A4-23250 + 1`, `A4-31052 = 0xFF` and the item waits). With `A4-31052 != 0` the screen is skipped: an id other than 0xFF goes into slot 0 first, then the hand-over.
- **Writers of `A4-31052`**: the end of a won fight clears it (CODE+0x12430, in rules `xpAward`), so the fight's gold, gems and items wait in the found buffer as a chest until the party searches; event opcodes 0x19 / 0x2A set 0xFF; the hand-over sets 0xFF when an item does not fit; the temple sets 0xFE (taken by the loop's tail, 20.1). **A step empties the buffer.**

> **Correction (2026-12-04):** pass 6 treated CODE+0x1AC94 as UI around the disarm. It is the hand-over of the found gold, gems and items to the party, and the only way treasure reaches the party after a fight.

### 20.6 The map loader's area bytes (code)
> **Update (2026-12-04):** the loader is now run whole (22.2, harness); the rules below hold.

CODE+0x1B2A(screen, x, y) (not run whole: it loads pictures and files) sets, besides the pages (20.3), the attrib record (14.3) and the event record (16): the area type `A4-31203` = LAB_0155 CODE+0x18AE (seven screen ranges from the executable: low bounds `A4-30292`, high bounds `A4-30285`, types `A4-30299`; 7 when none matches) and **`A4-31202` = 1 (the overland) for area types 3, 4 and 6**; the overland graphics set `A4-30304` (CODE+0x163C: the attrib byte +4 low nibble `A4-22038`, for screens 41..44 the byte `A4-30303[screen - 41]`). With the retail tables the overland is screens 5-16, 33-40 and 41-44; the earlier engine rule "attrib byte +4 non-zero" (hyp) missed 41-44.

### 20.7 In the remake
`tools/mm2/remake/engine.ts` runs the loop's pieces on the live memory: a move or turn is the dispatch (CODE+0x1482) followed by the loop head; the head's fight goes through the engine's prompt and battle modes and the tail (the events, the temple's gift) runs after it; R is `restCommand` answered Y (an ambush fights first, then the rest's tail and the head); S (`search`) opens a 'chest' mode that replays its keys from a snapshot (saved with the game). The walker's Vairn-derived collision and the per-step percentage option are gone; the save format is version 2 (version 1 still loads). The water hazard's key wait is collapsed into an event (`swept`) (since 22.4: it waits). Open: where the chest screen puts its text and picture (`mm-ui-layout-capture`).


## 21. Pass 12: the party command menu and the town services II (harness; `rules13.py` / `rules14.py` / `tools/mm2/rules11.ts` / `rules12.ts`)

### 21.1 Method
`rules13.py` (unit `bcmenu`) runs CODE+0x119C2 for one member's turn on a synthetic battle (a party of 1..8 with random-letter names and the fields the menu reads in range, 1..14 synthetic monsters, the round's bytes) with a key script; the graphics glue is the `rules11.py` cell-picture recorder. The menu's sub-screens that are their own units are logged host calls with their arguments: the hit application CODE+0x11040 (`resolve` [damage, hits, crit]), the spell dispatchers CODE+0xCFD0 / 0xCD90 (`castCB` / `castNC` [spell, outcome]: the outcome is scripted into A4-31064), the character sheet CODE+0x907A (`view` [key]), the options screen CODE+0x13CCE, the item message CODE+0x1374A (`imsg` [n]), the sound CODE+0x6FB8, and the window layer's save-under (graphics driver commands 0x0B / 0x0C, `save` [x0, y0, x1, y1] / `restore`, modelled on the cell picture). AvailMem (CODE+0x25526) answers 0x80000. The window pools (A4-996, A4-914) and their bookkeeping bytes (A4-24972, -24971, -24894) are left out of the footprint with the text layer's own bytes. The menu's timed wait CODE+0x6798 is quiet (in the game it polls the keys: hyp that nothing else happens). All strings are in the code hunk (pointer tables in DATA), so no retail text is in a vector; three of them are patched by the routine (a letter, a digit) and the port keeps the patch as an overlay. Port: `tools/mm2/rules11.ts` `commandMenu`; test `__tests__/rules11.test.ts` (3,000 / 3,000: footprint, keys, polls, host calls, picture at every key wait and at the end; null controls: shoot from the front rank, a cast that did not happen ending the turn, the party lines without the front-rank mark).

### 21.2 The menu (CODE+0x119C2; harness)
The member's turn count A4-24128[member] goes up first; a member with condition +0x26 >= 0x10 is done. Then, until an order ends the turn: the prompt (if needed), a poll of the input port (only an ESC is taken there; it does nothing), else a key through the filter, and the dispatch:
- `0x01` (Ctrl-A): shoot at target A when shooting is allowed, else attack A when melee is; ends the turn. `A`: melee at target A; ends. `B`: block; ends.
- `C`: the spell picker (21.4), then the test CODE+0x13708 (a spell that works anywhere goes to the non-combat dispatcher, the rest to the combat one) with A4-1342 = 0, A4-1339 = 0, A4-31209 = 1, A4-18380 = the caster; if the handler left A4-31064 set, the cost is paid (CODE+0x6DC6) and the party lines redrawn, and the turn ends; otherwise the menu asks again.
- `D` the options screen, `Q` / `V` the character sheet (V for the member itself), `P` the protection page then the monster list, `E` exchange (21.5): none ends the turn.
- `F` / `S`: the target prompt (21.3); the turn ends unless it was cancelled. `R`: run (CODE+0x116B0 = `characterFlee`, harness 10.3), the party lines when the party changed; ends. `U`: use an item (21.6); ends when the item did something (A4-16140).

### 21.3 Prompt, key filter, attack (harness)
The prompt CODE+0x11866 clears A4-24115..-24118, writes the member's name on row 16 and decides what the member may do: **melee** (A, F) for a member in the front rank (index < A4-24141); **shoot** (S) for an Archer (class 2) or a member behind the front rank, with a missile weapon (+0x4E); **cast** (C) with spell levels (+0x72), spell points (+0x58) and not silenced (condition bit 1). The labels come from a table at A4-28572 placed by A4-28500 / A4-28491. The filter CODE+0x1175C (A4-29148 = 0xFD) reads keys, case folded, until one of B D P Q V U E R 0x01 or an allowed A / F / S / C. The attack CODE+0x111DA: the reach is the monster count (shoot) or the melee count A4-1316, at most 10; with one monster the target is A without a prompt; target 0xFF asks for a letter A..reach (the prompt's last letter is patched into the string) or ESC; then `partyAttack` (harness 4.2) and the hit application.

### 21.4 Spell picker CODE+0x79C6 (harness)
A level 1..(+0x72), then a number 1..7 among the level's entries (counts A4-29653, bases A4-29662) that the caster's book (+0x51.., masks A4-29644) holds; an unknown or out-of-range number is asked again. Archers and Sorcerers pick from the first 48 spells, the others from the second 48. Then the cost (CODE+0x4BBC) and the four gates (combat, location, gems, spell points; harness 12.4), each refusal with its message on the message line (CODE+0x64F8: row 15 in battle). ESC at either prompt cancels.

### 21.5 Exchange CODE+0x20FF2 and the window layer (harness)
A pop-up window (9, 8)-(30, 13) of the save-under type: opening it (CODE+0x21624: clamp, pens 1 / 0, level 0x80) and selecting it (CODE+0x21B9A: the screen under it is saved, level = 1 + the windows open, cleared) then a box and two prompts; the first place is the member, the second a digit 1..party (ESC cancels); closing (CODE+0x21C1E) puts the screen back and selects the highest window left. A done exchange swaps the two party slots (A4-31082) and their turn counts and redraws the party lines; it does not end the turn.

### 21.6 Use CODE+0x1394A, protection page CODE+0x133EC, monster list CODE+0x129CC, party lines CODE+0x12848 (harness)
Use: A-F a pack slot, 1-6 an equipped one (an empty slot is not taken), ESC; an item with no use power shows item message 15; otherwise the item routines (harness 13.6) and the cast routine CODE+0x13AE2 with the dispatcher. The protection page lists the active protections (A4-31133..), the two resistances (A4-31146 / -31145, in %) and the monsters' armour penalty A4-31141, until ESC. The monster list draws eleven lines from column 16 (a mark for the monsters in melee reach, the letter, the name, or with a condition the name, dots and the condition word of its highest status bit; line 10 sums up the monsters past the tenth). The party lines: two columns on rows 19..22, a mark for the front rank, inverse names for a member with a condition, the hit points.

### 21.7 Town services II (harness; `rules14.py` / `rules12.ts` / `__tests__/rules12.test.ts`)
Every selector of opcode 0x0E not covered by section 17, run whole with key scripts (one script feeds the raw readers CODE+0x97A2, 0x1E9CE, 0x22586 and 0x3D8C; the range readers and Y / N prompts run for real; a second script feeds the typed number CODE+0x3EE0, a third the fight's outcome A4-30653). Text routines are quiet (the port reports them through `ui`).
- **Tavern** (3, CODE+0x1D208): a door prompt; food for the party at A4-26434[screen] (each member's food raised to at least 40); six drinks at A4-26424[i] whose counter A4-22398[i] must reach A4-26412[i] before the drink raises a stat by A4-26400[i] (below a cap A4-26394[i], no wrap; speed then drops by 2) with a chance of poison; three tips at A4-26464 with a chance of disease, else a flag in +0x76; a rumour (1 gold, by the calendar: day 180 -> 3, a multiple of 30 -> day / 30, else the parity) and the calendar talk; a digit switches the member (the drink counters are cleared, not inside the tips screen).
- **126** two typed numbers set x and y (each asked again while above 15), the border test and the cleanup. **127** one monster per member of type rand(1, 16) - 1 + 16 * y, then the fight. **128** on one of ten table squares only: the square's bit goes, the party moves, a key, and every member's stats, levels and spell points are halved. **129..131** one routine with an argument 0..2: a random item of a range into the first free pack slot.
- **Vendors 203..207**: 203 one member's gold into experience (not a hireling), 204 every real member's gold x 3, 205 gems x 10 (no hireling check), 206 the hit points from the endurance bonus and the class table x level when the member has 0xF0000 gold (the gold is not taken, no message, no cleanup), 207 a time door (needs a member with +0x80 bit 1; digits 1..8, 5..8 also set the era).
- **7** on screen 0 the skill take-back (Y / N, a member, both skill nibbles of +0x50 taken back; the 100 gold is never taken); elsewhere the member's resistances. **8** the arena: a ticket item 0xD0..0xD3, the fight, a won fight pays the prize to the first real member and sets a quest bit for every member; a lost one sets A4-31210. **100** a well: Y / N, then digits until ESC (a stat + 10 for members with +0x7D bit 1, else a chance of item 0xDA). **201 / 202** one quest routine (items / monsters): great tasks paid first, then each member's own quest, else a new quest (A..C) or the great task (D); N / ESC puts the party out. **226** a text of the day until Space. **253** a key, then the guardians' fight; won: the control room (host call), lost: A4-31210 = 1.
- Corrections to 17.6: see its note. Two game quirks kept: the weighted quest pick (CODE+0x18EC0) compares with entry n but subtracts entry n + 1; the great-task count (CODE+0x193AC) is never reset, so later qualifying members are paid too.

### 21.8 In the remake
- Battle: `{ kind: 'battleKey', key }` feeds the menu; the engine replays the round from its start (snapshot) with the keys so far, through `battleRound` (round.ts) with the menu for the party and the monster turn for the monsters, and waits at the first key the script lacks (the view's `battle.menu`: member, prompt, allowed orders); saved with the game (no version bump: the fields are optional, an older battle save asks the first member again). The menu's host calls run the verified rules (the hit application, the spell handlers with their target prompts reading the same keys); the character sheet and options screens run whole since pass 14 (23.4); the cast handlers' "on everything" confirm is answered Y (hyp: rules4 `confirmAll`). The `round` command (remake shortcut) feeds the menu each member's order as keys (attack / fight / shoot / cast / run / wait) and B where the member may not. Front-rank and missile-weapon rules now apply to the party (the old stand-in let every member swing).
- Original-mode view: the battle text is the round replayed onto the screen with the game's routines (monster list, party lines, prompt, pop-ups); where the battle screen sits over the monster picture is hyp (`mm-ui-layout-capture`).
- Services II run in the 'service' mode at their 0x0E call (keys and typed numbers replayed from the snapshot; the debug `visit` command opens one directly). A service's fight stops the interpreter (`ServiceBattle` -> `BattleSuspend` tagged 'service'), the engine's battle plays it, then the service's rest (rules12 `serviceAfterBattle`) and the interpreter's (the script ends); the rest's press-a-key wait is answered by the remake. The control room after 253 runs since pass 13 (22.4).


## 22. Pass 13: the control room and the map loader (harness; `rules15.py` / `tools/mm2/rules13.ts` / `__tests__/rules13.test.ts`)

### 22.1 The control room CODE+0x14EA4 (harness)
**Method.** `rules15.py` unit `ctlroom` runs the routine whole after a won fight of service 253 (21.7) on a synthetic party, with a raw-key script that also counts idle polls of the input port (CODE+0x22586 from the two polling sites CODE+0x14C24 and CODE+0x15464), the `rules11.py` / `rules13.py` cell-picture recorder with the window layer's save-under, and logged host calls: the image load (CODE+0x21F9E, `load` [the file name's CODE offset]) and release (`free`), the clip blit (CODE+0x2367C, `blit` [clip, x, y]), the end-of-script cleanup CODE+0x171AC (`cleanup`, rules10 `cleanup`), the right panel CODE+0x1E74 (`panel1e74`) and the roster save CODE+0x339C (`save`). **The two constant words the room compares with are overwritten with random synthetic words in the harness's copy of the code before every run**; the vectors carry those synthetic words, never the game's. Port `controlRoom` (rules13.ts), test `__tests__/rules13.test.ts`: footprint, keys and idle polls consumed, host calls, the picture at every key and at the end (with the user's executable), the three endings covered; null controls: no party bit needed, the word not upper-cased, a countdown of 50 a poll, the experience paid again to a member who had it.

**Rules.**
- The picture: endgame.32 (the pointer A4-30674's name) loaded, clip 0 blitted at (0x40, 0x20); colours 18..31 copied from the screen's colour map (`[[A4-1268] + 48] + 4`) to A4-1264.
- **The word.** A line (the line editor, at most 10 letters, upper-cased, padded with spaces to 10) compared with a 10-byte constant of the executable, **and** some member of the party must carry the bit +0x81 bit 5 (set by an earlier quest). Otherwise a message, the party is put at x = y = 0 of the screen (the border test, rules10 `mapCross`), A4-31056 = 7, the cleanup, page 0 selected, and the right panel when A4-31154 = 1: the room ends (`wrong`; the interpreter then sets the abort byte to 1).
- **The substitution.** A random permutation of the 26 letters into A4-23914 (CODE+0x14D42: each letter draws rand(0, 26) until an unused slot; the draw 26 (the overshoot, section 2) reads the routine's own local, which is non-zero, so it is drawn again). Lines of the str.dat block 3 text tables (filled by service 253 before its fight, CODE+0x1493C; tables A4-24102, -24086, -24070, -24014, -23998, -23954) are printed through it (CODE+0x14DB8: the ctype table A4-24744, index + 1, bit 0 upper case, bit 1 lower case).
- **The timed prompt.** The wanted word = a fixed 8-byte constant of the executable (through A4-27852) passed through the same substitution, kept at A4-23888. A countdown A4-31050 = 900,000 units, minus 75 per poll of the input port (CODE+0x14C12), drawn at (15, 0) as minutes : seconds : tenths (CODE+0x14B00; 60,000 units a minute), with a blinking cursor (glyphs A4-30652, index A4-30644). The check CODE+0x14E66: the clock at 0 -> 2 (time out); a line not 8 long -> 0 (asked again); equal -> 1. A time out sets A4-31210 = 3.
- **The win.** Each member whose +0x81 bit 3 is clear gets it set and +0x62 (experience) += 50,000,000 (so only once per character). The closing screen: the text tables A4-23998 (11 lines) and A4-23954 (10), the numbers A4-31088, A4-31086 and their sum in a window (1, 1)-(13, 12) boxed with glyphs 0x10..0x15; page 1 copied to page 0; then clips 0..11 of endgame.32 at (0x11, 0x0C) / (0x11, 0x2C) in turn until a key is polled; the roster save; A4-31210 = 2. Every ending frees the picture and clears the clock.
- **After the room (code, CODE+0x161B6, the interpreter's tail of selector 253):** abort 2 -> the screen byte A4-31218 = the home town A4-31148, A4-31046 = 1, the inn's hand-over CODE+0x1A1F8 (harness 19); abort 3 -> CODE+0x5376 -> the game-over routine CODE+0x14106 (code: A4-31090 + 1, a text window from A4-28000, sound 7, a wait for Enter, the screen = home, the roster read back from disk CODE+0x3290, the inn's hand-over); else abort = 1.

The checks are described here abstractly on purpose: the constant words, the str.dat texts and the closing numbers' meaning are the user's data and are not quoted anywhere in this repository.

### 22.2 The map loader CODE+0x1B2A (harness)
**Method.** Unit `mlgoto` runs CODE+0x1B2A(screen, x, y) whole on a coherent random state (a synthetic attrib table, a resident map of 0x10200 bytes from a 6-value palette, the page and position bytes); the callees that load files or draw are logged host calls, those that read state count their reads (`harness.py` `track_reads`): the animation reset CODE+0x3266(-1, 0, 0) (`anim`, it clears A4-31230), the message CODE+0x54F2 (`msg`), image release / load (`free` / `load`), the event record (`evrec`), the frame / status / party lines / right panels (`frame`, `status`, `lines`, `panel0`, `panel1`, with rules12's state writes), the 3D draw CODE+0x2ECE / 0x18870 (`draw3d` [0] / [1]), the view (`view`). Unit `mlgotoretail` uses the user's attrib.dat (generated/ only). Port `mapLoader` (rules13.ts); null controls: the overland only for area types 3 and 4, the graphics set without the table for screens 41..44.

**Rules** (supersedes the code-read 20.6, which it confirms):
- The area type A4-31203 = CODE+0x18AE (20.6); the overland flag A4-31202 = 1 for types 3, 4 and 6; for a new screen the message CODE+0x54F2 with the string at CODE+0x1CFA.
- Images: CODE+0x158A releases the loaded ones; CODE+0x173C loads by area type through a jump table (types 0..6 -> cases 0, 1, 2, 3, 3, 2, 3), four or five files.
- The attrib record CODE+0x923E (resident at A4-31222); the overland graphics set A4-30304 (CODE+0x163C: the attrib byte +4 low nibble A4-22038, for screens 41..44 the byte A4-30303[screen - 41]); sets 9 / 11 / 12 / 10 load one more file (names A4-30690, -30678, -30682, -30686).
- The event record CODE+0x92F2, the page cache CODE+0x2546 (20.3); the position: x = 0xFF takes the attrib entry square A4-22028 (low nibble x, high nibble y).
- The explore screen: frame, status line, party lines, the view cells, the dark view CODE+0x53A0 (the 3D draw), the right panel by A4-31154; A4-31056 = 0, A4-31058 = 1 (the square's events re-armed), A4-31046 = 2.
- The same screen again: only the position and the redraw (no `free` / `load` / `evrec`).

### 22.3 The water hazard's wait (harness, 20.2)
The loop head's hazard prints the string at CODE+0x121C on the message line (CODE+0x54F2) and waits for a non-zero key (CODE+0x22586) before putting the party on the attrib entry square and running the border test. The remake now waits there too (below).

### 22.4 In the remake
- Every screen change of the engine (new game, border, event transition, the era door, restore) runs `mapLoader` on the live memory; the resident map and attrib.dat sit in the flat memory (`RES_BASE`, `ATT_BASE`, `remake/image.ts`), file loads return handles (no pictures are loaded by the engine). The first load of a new game starts with the screen byte and A4-31206 at 0xFF (hyp: the start-up's own first load is in the front end, not harnessed whole). Saves stay loadable (version 2; the maps are restored into the resident buffer).
- The control room runs in a 'control' mode after the guardians' fight of 253 (`serviceAfterBattle` -> `openControl`): `{ kind: 'ctlKey', key }` types, `{ kind: 'ctlWait', polls }` lets the clock run (hyp: the remake's clock advances only by these polls; the original-mode view sends one poll per 75 ms of real time); the room is replayed from its snapshot with the keys and idle polls so far, saved with the game. The constant words are read from the user's executable at load (`Mm2World.secret`), the text tables from the user's str.dat when present (filled when the room opens, not before the fight as the game does: hyp, nothing in the fight reads them). Endings: `game-won` (the experience, `roster-saved`, the home town, the inn's hand-over in the front end), `control-timeout` (the game-over routine's death counter and home town; the roster read back from disk is not modelled: the party stays as it is), `control-wrong` (the party at (0, 0), exploring). The OS colour map the routine reads is a zero stand-in (`OS_BASE`, hyp). Debug: `{ kind: 'controlRoom' }` opens it directly.
- The water hazard waits in the 'event' mode (`view().event.hazard`), the key replays the loop head from its memory; the original mode shows the game's message on the status row.
- Eras: the time door (207, 21.7) sets the era byte, the rest returns to the present (20.4), the interpreter's era gate is section 16; nothing else in the endgame touches the era.


## 23. Pass 14: sound and the battle menu's sub-screens (harness; `rules16.py` / `tools/mm2/rules14.ts` / `rules15.ts` / `__tests__/rules14.test.ts` / `rules15.test.ts`)

### 23.1 What the game plays: no samples, audio.device only (harness)
**Finding.** MM2 holds no sample bank and never writes Paula's registers: every sound, and the title tune, is a script of (note, duration) pairs played through `audio.device` on one waveform the game computes at start-up. The observable of the harness is therefore the device request stream, not a DMA trace: BeginIO (CODE+0x25532, the device vector -30 off `io_Device`), CheckIO (CODE+0x2553E, exec -468), WaitIO (CODE+0x25710, exec -474) with every request field the call left in memory, dos `Delay(1)` (CODE+0x25470, one tick = 1/50 s), the raw key reader CODE+0x22586 (polled), the input flush CODE+0x22958; at start-up AllocMem (CODE+0x25650), CreatePort (CODE+0x25566), OpenDevice (CODE+0x256BC). Unit vectors log those calls in order with the request's fields; the port (`rules14.ts`) must issue the same stream with strict read / write footprint parity.

> **Correction (2026-12-04):** the event interpreter's opcode 0x1D (section 16) calls CODE+0x6798, which the pass 7 harness stub named `tune`. It is a **timed wait**: n / 2 (at least 1) + 1 polls of the key reader with a `Delay(1)` after each empty one, cut short by a key (code). The engine now reports it as `event-wait` (ticks), not as a sound.

### 23.2 Start-up and the sound player (harness)
- **CODE+0x7070** (`sndinit`, 50): one allocation of 680 bytes (flags 0x10001) = ten 68-byte IOAudio requests at A4-3848. Block 0 opens `audio.device` with the allocation map A4-29544 (one byte, 0x0F: all four voices) and is afterwards the PERVOL request (A4-3840, command 0x0C); block 9 is the FINISH request (A4-3844, command 0x0B); blocks 1..4 and 5..8 are each voice's two write requests (A4-3836[v] "old", A4-3820[v] "new"), the reply ports created from the name table A4-29436. The failure exits (CODE+0x72A6 cases 1..4) are not ported.
- **CODE+0x766E** the wave: AllocMem(1024, MEMF_CHIP) into A4-3802, not cleared; CODE+0x75E2 writes a 256-byte sawtooth (byte i = i), CODE+0x760A six copies each decimated by 2 from the previous (offsets 256, 384, 448, 480, 496, 504). Bytes 508..1023 are never written (chip memory as found; the remake uses zeros, hyp; no retail note reaches them: the retail scripts use octaves 0..4).
- **CODE+0x6FB8(id)** (`sndplay` 3,000 synthetic scripts and tables, `sndretail` 400: the ten retail ids under four key-abort patterns and random prior voice state): ids >= 10 do nothing; id 0 (the step) plays only when A4-31151 is set, the others only when A4-31152 is set; the input is flushed; then pairs (note + 0x10, duration index into the word table A4-29266) from the script A4-29234[id] until 0xFF; **before each note the key reader is polled and a key (consumed) ends the sound**. Each pair goes to CODE+0x77AA.
- **CODE+0x77AA(note, ticks)**: voices 0 and 1 play note - 12 (skipped when negative), voices 2 and 3 the note, all at volume 32; each tick one `Delay(1)`, the volume falling by 6, 4, 2, then 1 a tick while above 10, then 1 on odd ticks; at the end note 100 on all four voices (silence).
- **CODE+0x76AC(note, voice, volume)**: the unit A4-29526 = the voice's mask from A4-29542 (1, 2, 4, 8). Note >= 100: PERVOL(period 200, volume 0) when the voice is active (A4-29522[v]). Otherwise octave = note / 12 selects the wave copy (offsets A4-29514, lengths A4-29496) and semitone the period A4-29478 (428 .. 226); the same copy as the voice's last (A4-29452[v]) -> one PERVOL (CODE+0x7532); a different one -> CODE+0x738C: FINISH and WaitIO on the old request when the voice is active, a new looping write (command 3, flags 0x11, cycles 0) BeginIO'd, CheckIO into A4-3804 and WaitIO when it is already done, the voice marked active, old and new swapped.
- Null controls (`rules14.test.ts`): no volume decay, no octave-down voices, a write for every note (instead of PERVOL on the same copy) each disagree with the game.

### 23.3 The title tune (harness)
OVL+0x2AC0 mode 0 (19.5) clears the clip state (A4-22058 / -22054 / -22050 longs, A4-22060 word), then plays the 0xC5 bytes at A4-0x6285 as (note + 0x10, duration index into A4-0x61BC, signed) through CODE+0x77AA, polling the input (OVL+0x2876) before each note: any input ends it; then the drain CODE+0x22B7A. Units `sndtune` (300 synthetic tune bytes and durations) and `sndtuneretail` (25 runs of the retail tune under key-abort patterns, committed as hashes). Port `playTune` / `tuneNotes` (rules14.ts).

### 23.4 The battle menu's character sheet and options screen (harness)
**Method.** `rules16.py` units `bcsheet` / `bcopts` run CODE+0x907A(key) and CODE+0x13CCE whole in the battle mode (A4-31154 = 2, the rules13 battle state with in-range record fields) with a key script, the cell-picture recorder on both drawing pages (start pages filled by an LCG over the vector's seed, rebuilt by the test) and the window layer's save-under; host calls logged: the map loader `goto`, `reenter`, the right panel `panel1`, `sound`. Port `characterSheet` / `optionsScreen` (rules15.ts), test `rules15.test.ts`: footprint, keys, calls and both pages at every key wait and at the end; null controls: Q not ending a member's sheet, the spell book without its marks, the options without the wraps.

**Rules.**
- **CODE+0x907A(key)**: page 0 copied to page 1; Q (0x51) draws the quick reference CODE+0x595C (every member's hit points / max, spell points / max, level, spell level, AC, age, speed, gems, condition) and reads a key in 1..q; a member digit runs that member's sheet CODE+0x8C8A, whose ending key comes back (a digit opens that member's sheet next, Q the quick reference); until Esc. Outside battle the screen / position checks with the map loader and the right panel follow (code, not exercised: battle never changes them); page 1 is put back on page 0.
- **CODE+0x8C8A(member)** in battle: the character page CODE+0x398C (section 19), then the prompt on row 21 and a key in 1..v, upper-cased: Esc, Q or a member digit end the sheet; V clears the prompt row and opens the spell book CODE+0x6732: a save-under window (10, 7)-(29, 19) whose record address is kept at A4-31298, the book page CODE+0x65FA with a mark (glyph 0x17) for every spell of each level's range (bases A4-29662, counts A4-29653) the member's book holds (CODE+0x659A: the bytes +0x51.. against the eight masks A4-29644), until Esc.
- **CODE+0x13CCE**: a save-under window (9, 3)-(30, 20); 1 flips the sounds switch A4-31152, 2 the step sound A4-31151 (the two gates of 23.2), 3 steps the encounter difficulty A4-31150 (above 3 -> 0; the byte of 10.1 and 10.3), 4 the delay A4-31149 (above 9 -> 0), each choice shown inverse; Esc closes the window; page 1 is selected after.

> **Correction (2026-12-04), section 18.1:** the text routine CODE+0x221DC sets the window pen as the rastport's APen only when it differs from the pixel window's fill pen (+0x12) **and puts the fill pen back after the Text() call** (CODE+0x2232C). `textscreen.ts` lacked the second half; the sheet vectors (a quick reference drawn after a character page) caught it.

### 23.5 In the remake
- Sound (`tools/mm2/remake/sound.ts`): `Mm2Sound` runs the start-up and the player (rules14) on a private memory made from the user's executable's DATA hunk; each sound returns its request stream. `Mm2Mixer` plays streams on the shell's audio stream (`ShellAudio.stream`, no shell change): a write starts its bytes looping on the voices of its unit, PERVOL changes period and volume at once, FINISH stops; voices 0 / 3 left, 1 / 2 right; the requests of a tick apply at its start (the device's timing within a tick is hyp). The original-mode view plays the engine's `sound` events (main loop, chest, event opcode 0x0D) with the switches read from the engine's memory, the title tune when the title opens, and cuts on a key or click (hyp: the game stops at the next note's poll).
- Battle: the menu's V / Q run the character sheet and D the options screen on the round's keys (prompts `sheet`, `book`, `options`; the adapter offers the digits, V, Q, Esc and 1..4); the options' switches stay in the game memory (they gate the sounds) and an `options` event reports them.
- Open: the sound calls inside the ported battle rules (rules2 / rules3 / rules4 stub them quietly; the battle plays no sound yet), the sheet outside battle (its other commands, the screen checks), the never-written wave bytes, the A500 output filter.


## 24. Pass 15: the services' and explore commands' own screens, on the remake's 68000 interpreter (harness; `rules17.py` / `tools/mm2/m68k.ts` / `cpu.ts` / `__tests__/rules16.test.ts`)

### 24.1 Method (harness)
Passes 8 and 12 (sections 17, 21.7) ran the town services with the text routines quiet, so their rules are verified but not their screens. `rules17.py` runs every service of opcode 0x0E **whole, with nothing quiet but the operating system**: the window layer, the text routines and the services' text set-up CODE+0x1E8B0 (CODE+0x9666 / 0x976E load str.dat block 4 into A4-3794 when A4-3798 is 0; each byte + 0x1C, 0x1D ends a string) run as the game's code. The graphics glue (Move 0x257BA, Draw 0x25778, Text 0x25828, SetAPen 0x257E8, SetBPen 0x257F8, SetDrMd 0x25808, BltBitMap 0x25728, ScrollRaster 0x257CC) draws into the two-page 40 x 24 cell model of passes 9-14, both pages hashed at every key wait and kept at the end; save-under / restore (0x2303A / 0x231F6) and the bitmap blit 0x2367C are logged host calls. The start-up's two windows (0x21624 (0, 0, 39, 23) into A4-31302, 0x2145E (0, 0, 319, 191) into A4-31294, then 0x21B1E and 0x21B9A) are made by the game's code in the set-up. str.dat is **synthetic** in every vector (`synth_strdat`: an LCG over the seed, letters, spaces and newlines in the game's encoding), so no retail text is read or committed. The stubs' own reads count in the footprint.

Units and vectors (full sets in `generated/`, 14-16 committed each): `picinn` 200, `pictrain` 200, `pictemple` 200, `picguild` 200, `picshop` 150, `pictavern` 198, and 150 each for `pictele`, `picfight`, `picportal`, `picitem`, `picxp1`, `picxp2`, `picgems`, `pichp`, `picera`, `picskill`, `picarena`, `picjoke`, `picctl`, `picwell`, `picquest` (set-ups of rules9 / rules14); `expopts`, `expdismiss`, `expexchange`, `expmkey` 300 each and `expsheet` 299 (24.3). A vector whose run reads an address outside the mapped memory (the tavern's calendar index of a random state, the sheet's AC recalculation on an out-of-range record) or runs away is skipped, not recorded.

**The TypeScript side is not a port: it is an interpreter.** `tools/mm2/m68k.ts` is an original 68000 interpreter (the instruction set the game's code uses, no supervisor state, no address errors, CLR / Scc / MOVE without a read cycle, as the oracle's core). `cpu.ts` relocates the user's executable (root hunks and the overlay), maps the game memory through the remake's `Mem` (strict in the tests), keeps a copy-on-write code image, puts the stubs above at their addresses, and draws with `GfxPages` (the port of the Python cell model, with an operation log for replay). Test (`rules16.test.ts`): every vector of all 26 units agrees in its read / write footprint, keys, host calls, the picture hash at every key wait, both final pages and the return value. Null controls on `pictemple`: a changed first key, pen changes ignored, and the zero flag flipped every 1,000 instructions each break more than half of the vectors.

### 24.2 The services' screens in the engine (code)
The engine keeps the services' state with the ported routines (rules8 / rules12, harness 17 / 21.7). At every wait of a service it runs the service's routine of the user's executable on the interpreter from the service's entry, on a copy of the memory at the entry, with the answers so far (keys, typed numbers), and keeps the drawing as an operation list (`SvcWait.gfx`, saved with the game); `gfxOk` records that the interpreter stopped at the same wait as the port (same kind, every answer consumed). The original-mode view replays the list over the explore screen. The provisional popup remains for a missing executable only. A typed number (service 126) keeps the remake's entry line under the routine's screen (hyp: where the game echoes it). Tested with the retail files (`remake/svctext.test.ts`): ten services keyed through their screens with `gfxOk` at every wait; the interpreter run straight through ends with the port's memory where the port writes (temple, tavern, shop); a save inside a service keeps its screen. The tavern is playable in original mode.

### 24.3 The explore commands (harness)
The main loop's dispatch CODE+0x1482 (20.1) hands C, D, E, M and Q / a member digit to routines: **C** the options screen CODE+0x13CCE (23.4, now outside battle), **D** dismiss CODE+0x141F4, **E** exchange CODE+0x20F58, **M** CODE+0x223A (a full-screen page drawn with bitmap blits; identified in 25.5: the auto-map), **Q** and a **digit** the sheet CODE+0x907A(key) in the explore mode (the screen / position checks and the right panel that 23.4 left unexercised now run; the member's sheet takes its commands: equip, remove, drop, trade, share, gather, use, cast). Units `exp*` run each whole from the explore mode (A4-31154 = 0) with key scripts over the rules13 party state with randomised conditions, switches and screen bytes, as in 24.1. The engine (`exploreCmd` / `runCmd`) runs the dispatch (rules10, harness), then the command's routine on the interpreter from the memory after the dispatch with the keys so far: a key wait is the new `command` mode (`cmdKey`, the picture in `view().command`, saved), the end commits the routine's memory and runs the command's end and the loop head (20.1). A routine that stops on a fight or an interpreter error leaves the memory as before the command (`command-error`). The host calls the routines make (the map loader, the roster save) are logged, not applied (open: `mm2-remake-explore-hostcalls`).

> **Correction (2026-12-05):** the map loader calls are now applied inside the routine and `command-error` is left for interpreter errors; a census shows the explore routines reach no fight and no roster save (25.1).

### 24.4 The main loop's message line (harness for the routines)
A blocked step forward runs LAB_0380 CODE+0x5918(r) (20.3: the string `A4-29750[r]` through CODE+0x54F2, `A4-31205 = 1`, sound 1) and the water hazard CODE+0x54F2 with the string at CODE+0x121C (20.2). The engine runs these on the interpreter from the memory before the step / loop head and keeps the drawing (`st.line`); the view shows it while `A4-31205` stands, which the next command's status redraw clears (`statusIfFlag`, 20.1), as the game does. These two routines are the 24.1 text layer and the passes 9 / 11 units; their message-line pictures are not a separate harness unit (code for the wiring).

## 25. Pass 16: the view, the battle's sounds and the explore commands' host calls (harness / code; `rules18.py` / `sound-calls.ts` / `__tests__/rules18.test.ts` / `remake/gaps.test.ts`)

### 25.1 The explore routines' host calls (code; the loader is harness 22.2)
A closed call-graph census from the five explore routines (CODE+0x13CCE, 0x141F4, 0x20F58, 0x223A, 0x907A; the spell dispatchers' 16-bit jump tables resolved into their handlers) reaches three host calls: the map loader CODE+0x1B2A, the message routine CODE+0x54F2 (drawn by the routine itself) and the sound player. **No explore routine reaches the fight CODE+0x51C2 or the roster save CODE+0x339C** (code). The loader is called from the sheet CODE+0x907A and from its cast routine CODE+0x6E08: when a cast changed the screen (Town Portal, Surface, Lloyd's Beacon, Fly, Teleport and the like, 14.5 / 15) the routine sets A4-31218 to the new screen, calls the loader with (screen, x, y), then sets A4-20302 = 1 and A4-30653 = 0 (code). The sheet calls the loader a second time after the cast returns, with the position the first call produced.

The remake applies the loader **inside the routine's run** (`cpu.ts` host `onCall`, `runPicture` option `onCall`): at each call the live pages of the screen loaded so far go back to the engine's live map, then the verified loader port (rules13 `mapLoader`, harness 22.2) runs on the routine's memory, so the rest of the routine sees the new screen as the game does. At the end the engine takes the loaded screen, the facing letter and the square (`command-goto`), and clears the event text of the old screen. A roster save call, if one ever came, keeps the roster bytes at the call (`command-rsave`; unreachable by the census). `command-error` is left for an interpreter error or a fight (unreachable). Test (`remake/gaps.test.ts`, retail files): a Town Portal cast from the sheet changes the screen through the loader, a save in the middle of the command agrees byte for byte; null control: Esc at the town key leaves the screen.

### 25.2 The message line of search and rest (code; the routines are harness 20)
Search CODE+0x4800 draws its own text and sets A4-31205 = 1 when the found buffer is empty (20.5). The rest command CODE+0x19E20 draws through CODE+0x54F2 at CODE+0x19E3E (a no-rest square), 0x19E4A (the question) and 0x19EA4 (the hirelings unpaid), and CODE+0x19D3C prints the rest's result; the dispatch then sets A4-31205 = 1 (20.4). The engine runs each routine whole on the interpreter on a copy of the memory before the command, with the same answer (Y for the rest), and keeps the drawing as the message line (`st.line`); an ambush goes on to the fight. The rest routine's own full redraw (the party lines) is also in that drawing, so the original-mode screen takes **only the message line, text row 17**, from it (`screens.ts` `MSG_ROW`; the blocked step and the water hazard draw on the same row). The line stays while A4-31205 stands. The loader's area message (CODE+0x1BF2) and the quit prompt are not drawn (open, low).

### 25.3 The battle's sounds (harness, on the interpreter)
The battle rules were harnessed with the sound player quiet, so their sounds were not in the ports. The call points are now marked in the ports (`sound-calls.ts` `soundCall(id)`, a no-op without a sink, so the footprints are unchanged):
- the spell messages CODE+0xCB52 ('spell failed') and CODE+0xD29C ('cannot') each play **sound 9**; every combat and non-combat handler branch that calls them (rules4 / rules5) calls `soundCall(9)` there, including the pickers' antimagic refusal;
- the monster's special CODE+0xFD8C: sound 6 in its target >= 0x40 branch (CODE+0xFE08) and sound 9 after the condition (CODE+0xFF14);
- the monster's removal CODE+0x10CCE: sound 8 at its end; the XP award CODE+0x12430: sound 3.

Check (`__tests__/rules18.test.ts`): every vector of the units `cbspell` (3,000), `ncspell` (3,000), `ncspell2` (5,400), `mondeath` (2,000), `mondamage` (2,000), `resolve` (2,000), `monspecial2` (3,000) and `xpaward` (1,500) runs again as **the game's code on the remake's 68000 interpreter**, with that unit's quiet stubs but the sound player logged and strict memory from the vector's footprint; the interpreter must write exactly the vector's bytes, and the sound ids it plays must equal, in order, what the port gives its sink. All agree; 12,368 vectors play at least one sound. Null controls: a port without the calls, and sound 9 in place of 8 at the removal, each disagree with most `mondeath` vectors. The engine runs the round, the XP award and the party's casts with a sink that emits `sound` events (replays dedupe them). Code, not harnessed: sound 2 when a fight starts (CODE+0x51C2, after its message) and the open monster special CODE+0x1042C's sound 9 (its message is not modelled, 11.1).

### 25.4 The 3D view (harness)
The view redraw LAB_0343 CODE+0x53A0 (the auto-map mark and dark flag of 20.1, rules10 `darkView`, then the dark view's drawing, or the indoor composer CODE+0x2ECE, or the overland composer CODE+0x18870) draws the view window with **clip blits** of the area's pictures: CODE+0x2203C(handle, clip, x, y) -> driver CODE+0x22C24 command 0x13 -> CODE+0x2367C, which adds 8 to y (the screen's title row). The ground (the area's floor picture, clip 0 at (8, 68)) comes first, then the sky / ceiling from A4-31234 at (8, 8) (the clip LAB_01E7 picks: 0 in the town and overland samples, 1 in the cave sample), then walls, features and the overland's terrain bands, chosen by CODE+0x2900 from the view cells A4-21990 .. A4-21947 (20, `mlcells`). The handles are the area slots A4-31266 .. A4-31226 the map loader fills (CODE+0x5080 / 22) and A4-31234, which the start-up loads from the name at A4-30774 (OVL+0x660 .. 0x66A, code). The oracle's `blit` call log kept three words of the frame ([handle low word, clip, x]); `rules18.py` logs the whole frame (handle, clip, x, y).

Unit `view3d` (3,000 vectors, 45 committed): the redraw run whole over the rules13 party, random view cells, map pages, screen, position, facing letter, overland flag, area type, light and map flags, with **synthetic handles**; 0 to 10 blits per vector, the dark views drawing with the graphics glue instead. The remake's interpreter reproduces every vector: footprint, calls, the blits with their handles, both final pages (`rules16.test.ts`, unit `view3d`). Null control: another facing letter in the footprint breaks most vectors with more than two blits.

The engine (`viewPicture`) runs CODE+0x53A0 on the interpreter over a copy of the explore memory (cached per tick) and returns the blits; its handles are `0x3C0000` + the CODE offset of the picture's file name (the loader's `load` host call, 22.2), so each names a `.32` file of the user's. The original-mode view (`tools/mm-classic/mm2/view3d.ts`, `view.ts`) paints each clip from that file at (x, y + 8) inside the view window. Hyp: each clip in its own file's palette, pen 0 transparent (the game loads one screen palette; `mm-ui-layout-capture`). The walker view is kept only for a state the interpreter cannot run. Renders in Node (gitignored `build/mm2-gaps/`): the town start square (floor, sky, the front wall with its door, torches), the overland (sky over water bands), a cave, and M's map.

### 25.5 M: the auto-map (code)
**M** CODE+0x223A is the auto-map screen (the Location spell's handler CODE+0xA8FA calls it too). It clears the screen, prints the position, and for a 16 x 16 grid draws one tile per marked square with CODE+0x2203C(handle A4-31258, tile, x, y): x from 0x108 down by 14 per column, y from 0xAC down by 11 per row; the walls from the screen's map page A4-21946 (bits & 3 through the table A4-30158) only indoors; the party's square with tiles 0x20 .. 0x23 by facing. A square is marked in A4-20300 (one bit per square, 32 bytes per screen) by the view redraw when a member has skill 3 (20.1). Unmarked squares draw no tile. The engine keeps the routine's blits at its key wait (`view().command.blits`) and the original-mode view paints them over the text layer (hyp: layering); M has no key in the original mode, as before (the shell keeps M for its map). Test: a fully marked screen draws more than 256 tiles from one area picture, all on the grid; an unmarked one draws none.


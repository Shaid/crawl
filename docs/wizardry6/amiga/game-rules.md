# Wizardry 6 (Amiga) — Game Rules

Logic foundation for the browser remake, derived from the game's own code (`Bane`, disassembly `data/wizardry6/amiga/disasm/Bane.asm`). The SNES and DOS ports were not used. Written 2026-11-23 following the method of `docs/blackcrypt/amiga/game-rules.md`.

**Address conventions.** `CODE+0xNNNN` = offset in `Bane`'s CODE hunk (the hex column of `Bane.asm`). `A4` = DATA hunk base + 0x7FFE; `-N(A4)` is a SAS/C small-data global. The party's four-to-six character records are 432-byte (`0x1B0`) `pcfile` records, record *i* at `A4-17922 + i*0x1B0` (record offset = displacement + 17922; e.g. `-17886(A4)` = `+36`). Jump-table calls `JSR -N(A4)` go through the 6-byte `JMP.L` entries at `A4-32766..-31926`; the ones used below: `-32652` = `Random` (`CODE+0xb9c`), `-32664` = `ReadSection` (`CODE+0x9fc`), `-32676` = `GetMessage` (`CODE+0x872`), `-32058` = 32-bit signed divide helper (`CODE+0x554d0`).

**Evidence grades** (as in the Black Crypt document):
* **harness** — diffed against the game's real routine run in the Unicorn single-routine core (`tools/wizardry6/oracle/rules.py`, vectors in `tools/wizardry6/oracle/rules-vectors.json`, TypeScript port `tools/wizardry6/rules.ts`, test `tools/wizardry6/__tests__/rules.test.ts`, each with a null control).
* **code** — read from the disassembly with the address given; not executed. The formula is as written in the code; a variable's *name* may still be a hypothesis (stated).
* **data** — checked against the shipped data files.
* **hyp** — inference; **open** — not derived (smallest next step given).

Exported tables (`buildAssets`, `tools/wizardry6/rules-tables.ts`): `public/assets/wizardry6/amiga/data/rules-tables.json` and `messages-full.json`.

## 2026-11-23 status summary

| Area | Solved (grade) | Open |
|---|---|---|
| 0 Foundations | random generator (harness); the real message framing, 5,164 strings, so every class/race/skill/spell/status name is now readable (data + code) | — |
| 1 Character state | record field map for ~45 fields (code); 11 races, 14 classes: base attributes, minimums, HP dice, ranks, XP table mapping (code/data); creation: bonus pool, cap, class eligibility, gender rule, profession change (code); level-up: XP threshold and multi-level loop, HP/stamina, attribute raise, spell tier (harness) | new-character starting HP/stamina/skills, level-up message/skill hooks (`LAB_16AC`, `LAB_16C0`), the unmapped record spans |
| 2 Combat | victory flow: XP pool, share, gold, loot (code, data); treasure-record format (data + code); per-round action planner reads (code); party spell cost/chance formulas (code) | melee to-hit/damage (`CODE+0x1f33e`, 2015 lines), monster attack/AI, order of play, flee/morale, status application, resistance/armour scaling, encounter start |
| 3 Spells and skills | 82-row spell table (realm, level, SP cost, caster mask) and who-can-learn mask (code + data); caster groups; spell tier from skill (`skill/18+1`); SP pools per realm; known-spell bitset; skill array offsets and the 30 skill names | per-spell effects (`CODE+0x289a4`, `0x27b26`, `0x2ebb6`, `0x2ef36`), skill use and skill-point award, mapping of class to caster group |
| 4 World | chest trap names, loot table drives chest contents (code/data) | rest, food, poison, doors/traps beyond movement, the 19 stubbed entity kinds, scripted events (section 6) |

## 2026-12-23 status summary (pass 37)

Every sound and delay call of a combat round is made by the ports and equals the game's, down to the scene step each sound falls on (section 45). The chest after a fight, treasure spots and the level-up screens were checked in a browser (45.4). The round's pictures are drawn while it plays (section 46).

## 2026-12-14 status summary (pass 24)

Spells and items can be used outside combat (section 29): the options menu's SPELL / USE path, `LAB_1DA6` -> `LAB_1F67` (cast) / `LAB_1F42` (use) with the camp member pick, KNOCK-KNOCK, key items, level keys and the result line, is harness-verified (90 synthetic vectors with 58 effect cases + 30 retail-hash vectors, all equal) and runs in the engine's `camp` mode. Correction: `LAB_1D0D` / `LAB_1CCB` are the chest menu's SPELL, not the camp's. Open: none of the two left then: the options menu is section 30, WIZARD EYE's map section 43.

Pass 23: Fights now have their round sounds, and the NPC meeting's scene draws on the meeting's generator (section 28).

* **Round sounds:** the attack, weapon effects, status line, spell damage, executor and round driver make their sound and delay calls at the game's points, with the game's arguments. They equal the game's call stream on all 414 combat vectors re-run under Unicorn. The engine sends them as timed sound events (step length hyp); the shell plays them.
* **Meeting scene:** the engine runs the scene's routines on the meeting's memory and generator. Whole meetings with the scene live under Unicorn give the same generator at every wait (40 vectors).
* The spell, breath and item routines' own calls: done in pass 37, section 45.

## 2026-12-14 status summary (pass 22)

The sound player is harness-verified and played (section 27). Every sound in the game goes through one audio.device request: the player JT -32634 = CODE+0xc86 takes sound record n (scenario.dbs section 9, 12 bytes: alias slot, file length, rate word, volume, flags), applies the options' sound setting (A4-29902: six values; sounds 10..12 are the setting's second half) and starts the request (CODE+0x286e), aborting the one in flight, or skipping itself while one plays (flag bit 1), and waiting for its end (flag bit 0). `SOUND<NN>.SND` are headerless unsigned 8-bit PCM, loaded whole into chip memory with the bias removed; there are no built-in sounds. Sounds 0..13 are loaded at start-up; 14 and up load into slot 14 on demand through four identical loaders. The TypeScript port (`sound.ts`) reproduces the call stream of every vector; the shell plays the engine's sound events, the message box's `~` codes, the row-18 lines, the door opening and the combat and NPC scenes through it from the user's files (`remake/sound.ts`). Open: the combat round's presentation sounds are not in the round ports (`w6-sound-combat-calls`; closed in pass 23, section 28).

## 2026-12-14 status summary (pass 20)

The NPC module's fourth round (section 25): TRADE (buy from the NPC's stock with its picker and class check, sell with the offer and refusals, give typed gold and an item), STEAL (chance, roll, gold or an item, caught: attitude and event 10), SPELL (the combat pick with a member pick, points, stamina, the 18 meeting effects including charm and identify) and USE are harness-verified whole and ported (`npc-trade.ts`, `npc-magic.ts`). Found: the actions' small frame buffers and the 22-word spell array sit before window pointers (25.4). The remake runs them in the meeting; open: the picture, scene frames, greeting box, scene end, the pauses' timing (round 5).

## 2026-12-14 status summary (pass 19)

The NPC module's third round (section 24): the talk unit is harness-verified and ported (`npc-talk.ts`): its tables (`LAB_1B2C`), the TALK option `LAB_1B35` whole (typed line, punctuation, synonym pass, word classes, the fixed answers, ten verbs, the topic replies with `$` scripts, rumours, the word-wrapping printer and scroll) and the script-case-6 question `LAB_1B2D` (a keyword table of code bytes). Mechanisms only: no word or reply of the user's is written anywhere; vectors are synthetic or hashes with made-up typed words. Found: `LAB_1B35`'s prompt shares its frame with the line's position word (a long prompt prints into the line, modelled); answer 0x647 is dead code. The remake types lines in the meeting (`line` / `more` waits) and runs case-6 questions; trade, spell, use, steal stay open (rounds 4-5).

## 2026-12-14 status summary (pass 18)

The NPC module's second round (section 23): the script processor `LAB_1848` (all 45 cases, with the item give / take helpers and the closing text `LAB_1835`), the event triggers `LAB_18A5` and the member pick `LAB_17D9` are harness-verified and ported (`npc-script.ts`, `npc.ts` `memberPick`); a census of the user's section 6 (counts only) finds 39 cases in use. A script that runs all 8 entries returns its last case's left-over D0 (23.3). The remake runs the scripts and the pick; talk, trade, spell, use and steal stay open (rounds 3-5).

## 2026-12-14 status summary (pass 17)

The NPC module behind state 0x12 is mapped (section 22) and its first round is harness-verified and ported (`npc.ts`): the meeting's set-up (`LAB_1A13`: scene list, the NPC record of scenario section 5, the NPC's saved word; `LAB_1A0D`: the stock roll from section 7 and the item cache from section 1), the meeting loop `LAB_19EB` (always-run scripts, the eight options, pool, the fight and leave exits, the closing event), the option menu `LAB_17BB` with its input wait `LAB_178E` and the screens (name window, row-18 line). Fight versus peace is decided by the player's FIGHT option and by the NPC's scripts, never by a reaction roll: the hostile roll after each action is dead code (`TST.W` then `BCC`, 22.4). Correction: kind 5's operand is the NPC's index, not a monster id. The remake runs the meeting in an `npc` mode (menu keys and clicks replayed and saved; a fight goes to the NPC's monster). Open: the member pick, the script processor `LAB_1848` with its 45 cases and the event triggers `LAB_18A5` (round 2), talk (typed keywords), trade, spell, use, steal (rounds 3-5).

## 2026-12-14 status summary (pass 16)

The 3D view draws from live memory (section 21). A census of what the view renderer `LAB_0554` reads (harness) finds no input beyond the pose, the level, the maze block in memory, the torch frame `-11736` and the door-opening frame `-11728`: the kind-7 door states `-18146` are movement only, and a door the party passed is never drawn open (wall code 3 stays a closed leaf). The remake's view rebuilds its planes from the maze block in memory (walls, feature, orientation, flagP / flagQ: entity kinds 10, 21, 23 now show), takes both frames, and equals `LAB_0554` under Unicorn on 4,949 cases (2,000 synthetic block edits, 532 door frames, 95 torch frames, 2,322 poses after the 167 map-editing slots' handlers ran in the engine). Correction: the alt floor's mirror parity is (pose parity + torch frame) mod 2, so it shimmers with the torch. The shell plays the door opening (two frames, 200 ms each, code) and flips the torch frame from the exploration loop's tick counter (code; the redraw's length hyp).

## 2026-12-14 status summary (pass 15)

The entity kinds pass 7 left stubbed are harnessed and wired (section 20): pushers / spinners (2), the scouting check (8), pits and hazards (9), wall and feature changers (10, 23), flag gates and switches (11, 22, 24), gates (21), fountains (25), and the treasure spot's after-step `LAB_1D52`. Corrections: kind 3's state 0x15 is the treasure step (a chest from the section-7 record, then the roll), not a shop; kind 2 is a pusher, not a message. NPC talk and trade are the module `LAB_1811` behind kind 5's state 0x12 (entry only). Open: kinds 12 and 13 (puzzles), the NPC module.

## 2026-12-14 status summary (pass 13)

The party's combat order menu `LAB_0C05` is harness-verified whole (section 18): the initiative and attack rolls, the options each member gets, the option / attack-mode / parry menus, the group and member picks, backup / cancel / confirm, the order written to the pseudo-record, the targeted-member table and the click regions. The engine takes the player's keys and clicks through it (`menuKey` / `menuClick`, replayed from a snapshot, saved), and the shell draws it and routes clicks to its regions. The spell and item picks `LAB_0B92` / `LAB_0BE4` with the blink `LAB_0AFA` are harness-verified too (section 19, pass 14), so a fight's spells and item uses are given through the game's own windows.

## 2026-12-14 status summary (pass 11)

The message window's text is harness-verified (section 16): the event message box `LAB_05B1` (line loop, control characters, centring, five-line pages, the blinking key wait `LAB_0595`, the box's removal), the row-18 line `LAB_07A9` / `LAB_078D` and the top strip `LAB_054D` (six party-effect cels from `mazedata.ega`). The shell plays the engine's message, zone and bump events through them (`remake/msg-layer.ts`). Open: the combat screen (traced in 16.6), the roster / creation screens, the options menu, sounds.

## 2026-12-14 status summary (pass 10)

The play screen is harness-verified as a picture (section 15): Bane's text-cell window system (windows, priorities, the owner map, deferred drawing, the flush) and the routines that build the exploration screen (the startup windows, `LAB_03C7`'s bottom and command window, the member boxes `LAB_03D8` with portraits, status icons, hands and the two bars `LAB_03D1`) give the same 320x200 display under Unicorn and in `tools/wizardry6/screen.ts`. The remake's shell view now draws that screen with the 3D view in its window, and the command window's icons take clicks (regions read from the exploration loop, **code**). Open: the message window's text, the top strip `LAB_054D`, monsters in the view, the combat, roster and creation screens.

## 2026-12-14 status summary (pass 9)

The EQUIP command `LAB_15F5` (`CODE+0x3b966`) is harness-verified whole (section 14): the derived stats it rebuilds (resistances, strikes per hand, initiative, bare-hand blocks, base armour), the category lists, the weapon blocks and the body armour. The party's armour in combat is record `+352..+359`; the member struct's `+0x26` starts every fight at 0. Corrections: the `+240` "equip copy" was wrong (the block is built field by field); `+425/+426` are strike maxima, not encumbrance counts. The game never equips a new character's items. Open: the profession change around its EQUIP call, the screen's drawing.

## 2026-12-14 status summary (pass 8)

Character creation (`LAB_123C` whole), the PCFILE roster save and party formation from the roster are harness-verified (section 13); new characters' starting HP / stamina / skills are now known. Correction: `CODE+0x2ebb6` / `0x2ef36` are creation routines, not spell effects. Open: equipment-derived AC, who equips a new character's items, rename / portrait change.

## 2026-11-25 status summary (pass 5)

Item use, party swap, post-combat outcome, the per-step world tick (hunger, regeneration, poison, forced camp, wipe), camp, the random-encounter pick and the chest-disarm decision are harness-verified (section 10); two earlier claims were corrected (the "call for help" action is a banner; the `+412` "engaged" flag is a name-identification flag).

## 2026-11-24 status summary (pass 2: combat)

Pass 2 solved the attack resolver and the status machinery by running the game's own routines in the Unicorn core against synthetic state and diffing **every byte written, every logged call and the generator state** against a TypeScript port. Details in section 7.

| Area | Solved (grade) | Open |
|---|---|---|
| 7.2 Attack resolver `LAB_0CD0` (`CODE+0x1f33e`) | to-hit, AC, fatigue, encumbrance, surprise, strike count, attack kinds, damage, body part, sleep counter, skill-use gain, kill, cast-instead-of-hit (**harness**, 3,000 vectors) | thrown/shot item removal (`CODE+0x22278`), spell effect call (`CODE+0x24ea0`) are recorded, not executed |
| 7.3 Weapon effects `LAB_0CBB`, ApplyStatus `LAB_0E45`, SetStatus `LAB_0E3D`, kill cleanup (**harness**, 3,000 + 1,500 vectors) | status counters, drains, instant death, XP pool credit, kill counter, formation grid | names of the state values; the UI side |
| 7.4 Spell damage engine `LAB_0E4F` (`CODE+0x23366`) (**harness**, 1,500 vectors); dispatcher id to engine map for 35 spells with arguments plus about 25 more routed by engine (**code**) | area selection `CODE+0x23758`, status engines `0x238ac`/`0x23aa0`, healing and buff engines, spell strength | per-spell dice, healing, buffs, duration |
| 7.5 Monster side | record fields the resolver reads (**harness**), XP pool credit (**harness**) | monster AI, flee/morale, encounter generation, group formation |
| 7.6 Skills | skill-use gain rule and the weapon-subtype to skill map (**harness**) | skill points, thief skills |
| 7.7 Simulator | `combat-sim.ts` composes the verified chain; round loop is **hyp** | order of play, targeting, spells, flee |

## 0. Foundations

### 0.1 Random generator (**harness**)
`CODE+0x1728` holds three 16-bit words. `LAB_0148` (`CODE+0x21b6`) advances them as a Wichmann-Hill combiner in 68000 word arithmetic: for each word `s`: `new = 171*(s mod 177) - 2*(s / 177)` (and `172*(s mod 176) - 35*(s/176)`, `170*(s mod 178) - 63*(s/178)`), `+30269 / +30307 / +30323` when negative. `LAB_0147` (`CODE+0x2138`) steps it and returns `(t1 + t2 + t3) & 0x7FFFF`, where each `t` is built from `(s mod m)*10000 / m` with the DIVU remainder's low three bits placed at bit 16. `Random(n)` (`CODE+0xb9c`) returns 0 for `n <= 0`, else `raw % n` taken as a signed-word remainder. Because the three terms are each below about 10,000, the low word is always below 30,000 (never negative) and the distribution is the sum of three uniforms (triangular-like), not flat. TypeScript `W6Rng` matches the game on 30 seeds x 8 raw outputs and 40 seeds x 14 `Random(n)` calls (n in 1..300, 0, -3) including the final state, with a null control. Seed source: **open** (the state lives in the CODE hunk; its initial words and any reseed were not traced; the smallest next step is to grep for writes to `CODE+0x1728`).

### 0.2 Message framing — **Correction (2026-11-23)**
`messages.json` (from `decode-msg-text.ts`) is wrong for most strings. `GetMessage` (`CODE+0x872`) looks an id up in `msg.hdr` (`CODE+0x730`, 6-byte records `firstId, offsetInPage, word`), where the word's high byte is the count of *additional consecutive ids* and its low byte is the page. In the 1024-byte page the strings are packed as `[n][L][n-1 Huffman bytes]`, so the next id is `n+1` bytes on. The old decoder read `n` as the decoded length and `L` as a "mystery compressed length", so it decoded only the first string of each record and cut it at `n` characters (`STRENGTH` came out as `STRENG`). `tools/wizardry6/rules-tables.ts` `decodeAllMessages` follows the game's framing and yields 5,164 strings (`messages-full.json`); `messages.json` is left in place for its consumers but should not be used for text. Three ids (10891, 15672, 16146) decode to control-code runs, which is expected.

Useful id ranges (all **data**): 100-110 races, 120-133 classes, 140-141 gender, 200-217 stat labels, 800-939 rank names (class*10+0..9), 3000-3010 combat menu, 3200-3226 spell/status flavour, 3470-3498 status results, 3700-3710 breath types, 3950-3957 realm names and "COST", 4000-4081 spell names, 5000-5014 victory/level-up text, 5050-5057 attribute names, 5200-5235 chest, 5250-5275 status/drain, 5300-5315 trap names, 5500-5530 skill names.

## 1. Character state

### 1.1 Record (432 bytes, `A4-17922 + i*0x1B0`)
Combines `data-structure.md` §7.3 with this pass. Only offsets this pass confirmed or revised are listed with a grade; the rest of §7.3 stands.

| Off | Size | Meaning | Evidence |
|---|---|---|---|
| +0 | str | name | §7.3 |
| +8 | long | age in days (`/365` shown) | §7.3 (hyp) |
| +12 | long | experience points | code `CODE+0x3ebda`, `0x502d6` adds the victory share |
| +20 | long | gold; each living member gets `gold_pool / living` | code `CODE+0x502e4` |
| +24 / +26 | word | HP current / max; level-up adds the same gain to both | harness |
| +28 / +30 | word | stamina current / max; same | harness |
| +32 / +34 | word | carried weight / capacity (50% and 66% tiers set penalties `+425/+426`; but see the §14.4 correction: `+425/+426` are strike maxima) | §7.3 |
| +36 | word | level (no cap; XP loop continues past 16) | harness |
| +40..+63 | 6 x (word cur, word max) | **spell points per realm**: realm *r* current at `+40+4r`, max at `+42+4r`; a cast subtracts `spPerPower*power` from the spell's realm | code `CODE+0x275ac..0x275c4`, `0x35938` |
| +64..+71 | 8 B slots | equipment slot cache (§7.3) | §7.3 |
| +300..+307 | 8 bytes | **attributes** STR INT PIE VIT DEX SPD PER KAR (names msg 5050-5057). Level-up raises one of the first seven. Creation cap 18 | harness (level-up), code (creation) |
| +308..+337 | 30 bytes | **skills**, skill *k* at `+308+k` (names msg 5500+k; see 3.3) | code `CODE+0x356c0`; consistent with §7.3's "homogeneous array" at +316/+320/+321/+323/+333/+337 |
| +392..+402 | 82 bits | **spells known**, bit = spell id (TestBit/SetBit helpers `-32490/-32496`) | code `CODE+0x356c0..0x35816` |
| +412 | byte | portrait (WPORT) | §7.3 |
| +413 | byte | **race** 0..10: passed to the race-apply routine `LAB_14C3` (11 cases) at `CODE+0x38240` | code. **Revises** §7.3 (`+413` "small enum") |
| +414 | byte | gender (0 male, 1 female per msg 140/141) | §7.3, code (`CODE+0x2d732` rule) |
| +415 | byte | **class** 0..13 (= msg 120+class = XP table index) | §7.3; code `CODE+0x3eb44..0x3eb5e` |
| +416 | byte | spell tier counter (0..7), raised by level-up (1.5); consumer not found | harness (writer), open (reader) |
| +417 | byte | condition: 0 = healthy; nonzero is excluded from XP/gold shares and from the "anyone alive" test | code `CODE+0x4ff80`, `0x502ba`. **Revises** §7.3's "race" guess |
| +431 | byte | level held before a profession change; while `level < +431` level-ups give a fixed +1 HP/+1 stamina; cleared when reached | harness + code `CODE+0x381ba..0x381de` |

### 1.2 Races (11) — base attributes (**code**: inline 8-letter strings, `letter - 'A'`, switch at `CODE+0x2d60a`, strings `CODE+0x2d6ce..`)
| id | Race | base STR INT PIE VIT DEX SPD PER KAR | sum |
|---|---|---|---|
| 0 | HUMAN | 9 8 8 9 9 8 8 0 | 59 |
| 1 | ELF | 7 10 10 7 9 9 8 0 | 60 |
| 2 | DWARF | 11 6 10 12 7 7 7 0 | 60 |
| 3 | GNOME | 10 7 13 10 8 6 6 0 | 60 |
| 4 | HOBBIT | 8 7 6 9 10 7 13 0 | 60 |
| 5 | FAERIE | 5 11 6 6 10 14 12 0 | 64 |
| 6 | LIZARDMAN | 12 5 5 14 8 10 3 0 | 57 |
| 7 | DRACON | 10 7 6 12 10 8 6 0 | 59 |
| 8 | FELPURR | 7 10 7 7 10 12 10 0 | 63 |
| 9 | RAWULF | 8 6 12 10 8 8 10 0 | 62 |
| 10 | MOOK | 10 10 6 10 7 7 9 0 | 59 |

The rule `LAB_1198` (`CODE+0x2d732`): when its argument is 1 (gender = female) STR -2, PER +1, KAR +1 (**code**; the gender meaning of the argument is **hyp**). The attribute *maximums* per race were not found; creation uses one cap (1.4).

### 1.3 Classes (14) (**code/data**)
Class byte = the section-0 XP table index (so the long-open class mapping is solved: `ReadSection(0, class)` at `CODE+0x3eb5e`). Class minimum attributes are inline strings at `CODE+0x2d3a4..0x2d419`, switch `CODE+0x2d238`; VALKYRIE additionally requires the gender byte (`-10038(A4)`) = 1 (`CODE+0x2d2d8`). HP per level = `Random(die)+bonus` from the jump table `CODE+0x3dc50` (harness-checked all 14 classes). Rank names are msg `800 + 10*class + n` (n = 0 is NONE).

| id | Class | XP to leave L1 (table[0]) | L15->16 (table[14]) | table[15] | HP/level | min attributes (STR INT PIE VIT DEX SPD PER KAR) | ranks (msg 800+10*id) |
|---|---|---|---|---|---|---|---|
| 0 | FIGHTER | 1000 | 1792000 | 2048000 | Random(5)+6 | 12 0 0 0 0 0 0 0 | JOURNEYMAN, WARRIOR, MARAUDER, GLADIATOR, SWORDSMAN, WARLORD, CONQUERER, *R.GARLAND |
| 1 | MAGE | 1250 | 2515000 | 2890000 | Random(3)+2 | 0 12 0 0 0 0 0 0 | MAGICIAN, CONJURER, WARLOCK, SORCERER, NECROMNCER, WIZARD, MAGUS, *BLK.CLAW |
| 2 | PRIEST | 1250 | 2515000 | 2890000 | Random(4)+4 | 0 0 12 0 0 0 8 0 | ACOLYTE, HEALER, CURATE, DRUID, HIGHPRIEST, PATRIARCH, SAINT, *HOLYCROSS |
| 3 | THIEF | 900 | 1585800 | 1810800 | Random(4)+3 | 0 0 0 0 12 8 0 0 | ROGUE, TRICKSTER, HIWAYMAN, BUSHWACKER, PIRATE, MS.SHADOWS, GUILDMASTE, *EMR.LATCH |
| 4 | RANGER | 1400 | 2791800 | 3206800 | Random(5)+6 | 10 8 8 11 10 8 8 0 | WOODSMAN, SCOUT, ARCHER, PATHFINDER, WEAPONEER, OUTRIDER, RANGERLORD, *ZYNN BOW |
| 5 | ALCHEMIST | 1100 | 2123200 | 2435200 | Random(4)+4 | 0 13 0 0 13 0 0 0 | HERBALIST, PHYSICIAN, ADEPT, SHAMAN, EVOCATUR, MS.ELIXERS, ENCHANTER, *MS.AIR |
| 6 | BARD | 1250 | 2515000 | 2890000 | Random(3)+3 | 0 10 0 0 12 8 12 0 | MINSTREL, CANTOR, SONNETEER, TROUBADOR, POET, MS.LUTES, MUSE, *CP.APOLLO |
| 7 | PSIONIC | 1250 | 2515000 | 2890000 | Random(3)+3 | 10 14 0 14 0 0 10 0 | PSYCHIC, SOOTHSAYER, VISIONIST, ILLUSIONST, MYSTIC, ORACLE, PROPHET, *PSI.CRYS |
| 8 | VALKYRIE (female only) | 1100 | 2123200 | 2435200 | Random(5)+5 | 10 0 11 11 10 11 8 0 | LANCER, WARRIOR, CAVALIER, CHEVALIER, CHAMPION, HEROINE, OLYMPIAN, *DV.AESIR |
| 9 | BISHOP | 1500 | 2993000 | 3438000 | Random(3)+3 | 0 15 15 0 0 0 8 0 | FRIAR, VICAR, CANON, MAGISTRATE, DIOCESAN, CARDINAL, PONTIFF, *DV.MYRMID |
| 10 | LORD | 1400 | 2791800 | 3206800 | Random(5)+6 | 12 9 12 12 9 9 14 0 | SQUIRE, GALLANT, KNIGHT, CHEVALIER, PALADIN, CRUSADER, MONARCH, *R.GARETTE |
| 11 | SAMURAI | 1400 | 2791800 | 3206800 | Random(5)+5 | 12 11 0 9 12 14 8 0 | BLADESMAN, SHUGENJA, HATAMOTO, DAISHOMASTE, DAIMYO, WARLORD, SHOGUN, *MS.SWORDS |
| 12 | MONK | 1400 | 2791800 | 3206800 | Random(4)+4 | 13 8 13 0 10 13 8 0 | INITIATE, BROTHER, DISCIPLE, APOSTLE, MASTER, IMMACULATE, GRANDMASTER, *MS.FLOWER |
| 13 | NINJA | 1500 | 3143000 | 3618000 | Random(5)+4 | 12 10 10 12 12 12 0 0 | GENIN, EXECUTIONER, ASSASSIN, CHUNIN, MASTER, JONIN, GRANDFATHER, *MS.SMOKE |

XP tables are shared: FIGHTER alone (1000..); MAGE = PRIEST = BARD = PSIONIC (1250..); THIEF (900..); RANGER = LORD = SAMURAI = MONK (1400..); ALCHEMIST = VALKYRIE (1100..); BISHOP (1500.. / 2,993,000 at index 14); NINJA (1500.. / 3,143,000).

### 1.4 Creation (**code**, `CODE+0x2fb10` `LAB_123C`)
* Attributes start at the race base (plus the 1.2 gender rule). A **bonus pool** `Random(6)+5` (5..10) is rolled, plus **+8 for each of two independent `Random(20)==0`** rolls (so about a 9.8% chance of at least one +8, 0.25% of both). When flag `-10456(A4) == 1` the pool is fixed at 21 (`0x15`); the flag is **hyp** (a debug/cheat or easy setting; its writer was not traced).
* Each click adds 1 to an attribute only if it is below **18** and the pool is above 0 (`CODE+0x2def2..0x2df28`); removing is allowed only down to what the player added (`CODE+0x2de3e..0x2de6c`), so no attribute can be set below the race base. Cap and per-click rule: **code**.
* Class eligibility (`LAB_1158`, `CODE+0x2d1ac`): for each attribute below the class minimum the deficit is charged to the pool (1 point each); the class is selectable when the pool does not go negative. In apply mode it raises those attributes and spends the pool.
* **Change profession** (`CODE+0x38100..0x3828c`): sets the class byte, stores the old level in `+431` (only when it was below 250), then level = 1, spell tier = 0, XP = 0 and calls the race (`LAB_14C3`) and class (`LAB_14B0`) apply routines. The two apply routines both end in `LAB_1492(char, 8-letter string, mode)` (`CODE+0x37986`, loops the first seven attributes at `rec+300+i`): **mode 1 (race, strings = the 1.2 base values)** sets any attribute *above* the string value down to it; **mode 0 (class, strings = the 1.3 minimums)** raises any attribute *below* the string value up to it (**code**). So a profession change clamps every attribute to at most the race base and then lifts it to the new class minimum. HP and stamina are not touched by this path.
* Where a brand-new character's starting HP/stamina/skills are written was **not** found (**open**; smallest next step: find the writers of `rec+24` outside level-up, e.g. grep `-17898(A4)` stores).

### 1.5 Level-up (**harness**)
`CheckLevelUp` (`LAB_16FE`, `CODE+0x3eade`) loops: while `XP >= threshold(level)` it calls `LevelUp` (`LAB_16F9`, `CODE+0x3e930`), which increments the level. Threshold: for `level < 16`, the class table entry `table[level-1]`; for `level >= 16`, `table[15] + (level-16)*(table[15]-table[14])` (32-bit multiply). The harness ran the real loop through the game's own `ReadSection` with `LevelUp` replaced by a counter: **300/300** (class, level, XP) cases match `levelsGained` (including 30+ levels gained at once and levels past 16), with a null control (an off-by-one table index fails).

`LevelUp` then does, in order (each piece checked as indicated):
1. **HP and stamina** (`LAB_16B3`, `CODE+0x3db86`, **harness 840/840** across all classes, VIT 3..24, with RNG state): `hp = Random(die)+bonus` (class table, 1.3); `stamina = Random(4) + (STR+VIT)/6` (integer division); HP -1 if VIT < 8, +1 if VIT > 15, +1 more if VIT > 17, minimum 1. If the new level is below the saved `+431`, both gains are 1. Both are added to the current and maximum values. The two random draws are always consumed.
2. **Attribute raise** (`LAB_16EA`, `CODE+0x3e688`, **harness 120/120**): up to three `Random(7)` tries to find an attribute (STR..PER; never KAR) that is below 18 and not already raised this level; raise it by 1; then `Random(2)`: nonzero starts another raise (the already-raised list persists). The number of raise rounds is geometric (each round continues with probability 1/2), mean 2 when attributes are below the cap, and fewer when they are near it.
3. **Spell tier** (`LAB_16F1`, `CODE+0x3e86e`, **harness 117/117**): the record's tier byte `+416` becomes the number of thresholds `{2,4,7,10,14,18,24}` that the level has reached, never decreasing.
4. Message and bookkeeping calls: `LAB_16AC` (`CODE+0x3d818`), `LAB_16C0` (`CODE+0x3df40`), `LAB_16D7`: **open** (not read; these may include the skill-point award; see 3.3).

Level-drain is not implemented in this routine; the drain statuses (msg 5265-5269) are read in combat code (open, section 2).

## 2. Combat

### 2.1 What is solved
**Victory flow** (**code**: `CODE+0x503e6` victory entry, `CODE+0x5031a` XP split, `CODE+0x4fdd0` loot). The encounter start (`CODE+0x17fde`) clears the XP pool `-15300(A4)` and loads the group's treasure id from the monster record byte **+162** (`CODE+0x18024`; **harness**: `-15296 = u8(ReadSection(1-record base) + (-15100) + 162)`, read inside the real `LAB_0A31` run of `encounter.ts`/`encounter-vectors.json`, and consumed as the `ReadSection(7, id)` treasure id by `LAB_1D76`/`LAB_1DA4` in 12.5; the record is the first group's monster record, id `-15102`). Each monster removed from a group 1..5 adds its record's `+64` (u32) to the pool (`CODE+0x22e9a`; known). On victory:
* `living` = characters whose `+417` is 0. If the pool is above 0, every living character gets `XP += pool / living` (signed 32-bit divide, `-32058`) and the text `EVERY SURVIVOR EARNS $ EXP` (msg 5001). The loot step sets game state 8 (`-18610(A4)`) when nobody is living (`CODE+0x4ffa2`).
* Then, if the treasure id is not -1, the treasure record (`ReadSection(7, id)`, 40 bytes) is rolled (2.2). Gold and bonus XP are totalled; each living character gets `gold/living` added to `+20` (`EACH SHARE OF LOOT WORTH $ GOLD`, msg 5002) and the full bonus XP added to `+12` (`EVERYONE RECEIVES A $ EXP BONUS`, msg 5003). Items go to the loot-divvy screen (msg 5101-5107).

### 2.2 Treasure record (scenario.dbs section 7: 200 x 40 bytes) (**data + code**)
Six entries of `{u16 A, u16 B, u8 type, u8 pct}` then a four-byte tail. For each entry in order, with `Random(100) < pct`:
* type 1 **gold**: `Random(A-B) + B` (so `A` is the maximum and `B` the minimum; `A == B` is a fixed amount, e.g. `(300,300)`).
* type 2 **item**: item catalogue id `A + Random(B)` (`B` = size of a consecutive id range; `B = 1` is a fixed item).
* type 4 **bonus XP**: `A * B` to each living character.
Across all 200 records: 478 item entries, 86 gold, 11 bonus-XP, `pct` 2..100, no other type values (**data**). Type 3 is never present. The tail byte 39 (1 or 2 on 47 records) gates a pre-step (`LAB_1D5C`, `CODE+0x4fdd0` first lines) that runs before the roll (hyp: chest/trap setup; bytes 36-38 open).

### 2.3 Per-round action planner (**code**, `LAB_0C63` `CODE+0x1e21a`)
Structures: `A4-15266[g]` is a pointer to group *g*'s array of 44-byte member structs (g 0 = party, 1..5 = monster groups); `A4-15294[g]` points to the group's 222-byte monster record (the catalogue entry, see §7.1). Per member: `roll = Random(10) + info.byte[211] + member.signedbyte[41]`, minimum 1; `perAttack = roll / info.byte[213]` (the record's attack count); up to four attack slots `member[24+k]` receive the remaining roll (low byte), each slot reduced by `perAttack`; members that are asleep/paralysed (`member[34] >= 2`) or have `member[16]`/`member[17]` set get zero. Monster spell and breath selection use record bytes `+168` (spell chance percent, tested against `Random(100)`) and `+170` (breath chance percent). A spell is picked by a `Random(100)` roll walked down the monster's spell list at record `+138+i` with cumulative thresholds 5, 10, 15, 25, 35, 45, 55, 70, ... (first entry whose threshold exceeds the roll wins). Its power: `power = clamp(w - spellLevel + 1, 1, 6)` with `w` = the member struct's first word, then decayed by `while Random(w)+1 < power: power--`; the result is stored as the **action word** `(power << 8) + spellId` at member `+10`, which is exactly what the party cast routine (2.4) unpacks. The record offsets `+211`, `+213`, `+138..` match the §7.1 TODO row's "special-attack and spell gates"; the field *names* are **hyp**.

### 2.4 Spell cast resolution (**code**, `LAB_0F72` `CODE+0x27132`; used for both sides)
Action word at `action+10`: `power = word / 256`, `spell id = word % 256`. Cost (party only): realm pool `rec[+40+4*realm] -= spell.spPerPower * power` (`CODE+0x275ac..0x275c4`); the routine returns `Random(power) + spell.level + power` as spell strength. Two flags are built: **fizzle** `F` (`-10482(A4)`) and **backfire** `B` (`-10484(A4)`).
* Gate 1 (both sides): `Random(g + w0 + 1) < g` sets `F`, where `g` = byte `+401` of the actor group struct and `w0` = the action's first word (hyp: an anti-magic/dispel counter; names open).
* Party chance (`CODE+0x2728a..0x272c2`): `chance = 90 + skillByte/3 - spell.level*power`, with `skillByte = rec[+333]` (ALCHEMY) for classes ALCHEMIST(5), RANGER(4), NINJA(13) and `rec[+321]` for all other classes (the +321 slot is skill 13, labelled ORATORY by 3.3; treat that mapping as **hyp**). `Random(100) <= chance` succeeds; otherwise `Random(36)`: if it exceeds `rec[+307] (KAR) + 18` then `B` is set (and `F` cleared), else `F` is set. With KAR >= 17 a failed cast can therefore only fizzle, never backfire (**code**, arithmetic).
* Monster chance (`CODE+0x27376..0x273ca`): `chance = 88 + 3*w - spell.level*power` with `w` = the first word of the member struct; on failure `Random(7) == 0` sets `B` (clearing `F`) else `F` is set.
* Spell-table bits (`CODE+0x2747a..0x274aa`): if `B` is set but `spell.b3` bit 1 is clear, `B` becomes a fizzle; if `F` is set but `b3` bit 0 is clear, `F` is cleared. So **`b3` bit0 = the spell can fizzle, bit1 = it can backfire** (**code**).
* Outcome: if the caster is silenced (`action+14` nonzero, except for the three half-caster classes 4/5/13 which clear that check) message 3200 SILENCED!; else `F` gives 3201 FIZZLE!, else `B` gives 3202 BACKFIRE!, else the effect dispatcher `LAB_0F06` (`CODE+0x24ea0`, 2774 lines: **open**) is run with `(action, spell, power)`.

> **Correction (2026-11-24):** this section (and 2.3's reading of `-15138/-15136(A4)`) had the roles of the two sides backwards. The resolver's **first parameter is the ATTACKER's 44-byte member struct**; its `+0x1f/+0x20` bytes name the **target** group and member. The attacker's own group and index are the globals `-15138(A4)` / `-15136(A4)`. Section 7 supersedes the speculation below; the arithmetic that was read here (`-90`, `-92`, `-94`, `-88`) is real but belongs to different terms than named.

### 2.5 Armour class reads (known) and unresolved melee
Monster AC is record `+190` (signed) per `data-structure.md` §7.1. The resolver `LAB_0CD0` (`CODE+0x1f33e`, 2015 lines, six `Random` calls) is the attack routine for both sides (a side flag at `-78(A5)`). Facts read so far (**code**): it copies a per-hand 16-byte weapon block from `rec+240+16*hand` (`-17682(A4)`) and reads `rec+254+16*hand` (`-17668(A4)`); for the defender it computes `-90(A5)` from the member struct's byte `+38` and a rank/position term, adds the party-wide value `-18124(A4)` when `-18126(A4) > 0`, then `-92(A5) = record.signedbyte[190] + (-90)` and `-94(A5) = record.byte[198 + bodyPart] + (-90)` (per-body-part AC, `CODE+0x1fce2`, `0x1fd08`); the attacker term `-88(A5)` sums several byte terms including `5 * action.byte[39]`. Later in the routine a strike count is drawn: `clamp(Random(rec212 - member.sbyte[41]/10) + 1, 1, 4)` into `-102(A5)` (`CODE+0x2005e..0x200c4`; `rec212` = the group's record byte `+212`, the 4-tier level class of §7.1; which side's struct is meant depends on `-15138(A4)`, hyp), followed by a jump on the attack kind (`14(A5)`: 4 = bash/thrust-style, 8 = ranged, per the case blocks at `CODE+0x200d4..0x20110`) that adjusts `-92/-94(A5)` by -2/-4 and `+1/+2`. The comparison against a `Random` draw, the damage dice (`+20..+23` bonus/count/sides of the weapon) and resistance scaling were **not** decoded. **Open.**

### 2.6 Open (smallest next steps)
1. **Melee/ranged to-hit and damage** — build a combat-state fixture for the harness (fill `A4-15266`/`A4-15294` with one party member and one monster loaded through `LoadMonsterIntoSlot`, `CODE+0x15fee`) and run `LAB_0CD0` with a fixed RNG and UI stubs, logging every `Random` argument and compare; then derive the formula by varying one input at a time.
2. **Order of play and flee/morale** — find the writers of `member[16]/[17]/[34]` and the `RUN`/`HIDE` handlers (msg 3007/3006).
3. **Status application and resistances** — the attack record's seven percentage fields (§7.1) feed a status roll vs the member's resistance bytes; trace `member[34]` writers.
4. **Monster AI** — decide targets and movement (`LAB_0C5B`, `LAB_0C5F` called from 2.3).
5. **Encounter start** — kind 5 entity handler and `-15102(A4)` (the encounter id) setter.

## 3. Spells and skills

### 3.1 Spell table (**code + data**, 82 entries x 6 bytes at `A4-31698` = DATA+0x42c; names msg 4000+id)
Fields: `realm` (0 FIRE, 1 WATER, 2 AIR, 3 EARTH, 4 MENTAL, 5 MAGIC; msg 3950-3955), `level` 1..7, `spPerPower` (SP per power step, 3.2), `b3` (bit0 = may fizzle, bit1 = may backfire, 2.4; the other bits are unused in the 82 rows: values are 0..3), `b4` (0/1/2; semantics open), `casterMask` (who may learn it: 1 alchemist, 2 psionic, 4 priest, 8 mage, per the cast menu at `CODE+0x356c0`: group 0 -> mask 8 THAUMATURGY, group 1 -> 4 THEOLOGY, group 2 -> 1 ALCHEMY, group 3 -> 2 THEOSOPHY, matching msg 704-707 MAGE/PRIEST/ALCHEMIST/PSIONIC). Ids 79-81 (HOLY WATER, HELPFOOD, MAGICFOOD) have level 0 and are item effects. Full machine-readable table: `rules-tables.json` `spells`. Layout by realm and level (SP per power step, casters Ma/Pr/Al/Ps):

FIRE: L1 Energy Blast 2 Ma; L2 Blinding Flash 3 Al; L3 Fireball 6 Ma, Fire Shield 8 Ma; L4 Fire Bomb 8 Al; L5 Lightning 8 Pr, Prismic Missile 9 Ma; L6 Firestorm 12 Ma; L7 Nuclear Blast 16 Ma.
WATER: L1 Chilling Touch 2 Ma, Stamina 2 Pr/Al/Ps, Terror 3 Ma/Ps; L2 Weaken 4 Ma/Ps, Slow 4 Pr/Ps; L3 Haste 5 Pr/Ps, Cure Paralysis 6 Pr/Al/Ps, Ice Shield 8 Ma; L4 Iceball 8 Ma, Paralyze 5 Pr/Ps; L5 Deep Freeze 6 Ma.
AIR: L1 Poison 2 Al; L2 Missile Shield 5 Ma; L3 Stink Bomb 4, Air Pocket 8 (Ma/Al), Silence 4 Pr/Ps; L4 Poison Gas 7 Al, Cure Poison 8 Pr/Al, Whirlwind 8 Pr; L5 Purify Air 10 Pr/Al, Deadly Poison 8 Al, Levitate 12 Ma; L6 Toxic Vapors 8 Al, Noxious Fumes 10 Ma/Al, Asphyxiation 12 Ma/Al; L7 Deadly Air 16 Al.
EARTH: L1 Acid Splash 2 Al, Itching Skin 2 Al, Armor Shield 2 Ma, Direction 3 Ma; L2 Knock-Knock 6 Ma/Ps; L3 Blades 6 Pr/Ps, Armorplate 6 Pr, Web 7 Ma/Al; L4 Acid Bomb 8 Al, Armormelt 8 Ma/Ps; L5 Create Life 10 Al; L6 Cure Stone 18 Pr/Al.
MENTAL: L1 Mental Attack 3 Ps, Sleep 3 Ma/Al/Ps, Bless 4 Pr/Ps, Charm 5 Pr/Al/Ps; L2 Cure Lesser Cnd 4 Pr/Al/Ps, Divine Trap 4 Pr/Ps, Detect Secret 5 Ma/Ps, Identify 8 Pr/Ps; L3 Hold Monsters 6 Pr/Ps, Mindread 8 Ps, Sane Mind 10 Pr/Ps; L4 Psionic Blast 8 Ps, Illusion 10 Ps, Wizard Eye 10 Ma/Ps; L5 Death 10 Pr/Ps; L6 Locate Object 8 Pr/Ps; L7 Mind Flay 18 Ps.
MAGIC: L1 Heal Wounds 4 Pr/Al/Ps, Make Wounds 3 Pr; L2 Magic Missile 4 Ma, Dispel Undead 7 Pr, Enchanted Blade 4 Pr; L3 Blink 7 Ma/Ps; L4 Magic Screen 8 Ma, Conjuration 10 Ma/Pr; L5 Anti-Magic 7 Ma, Remove Curse 10 Pr; L6 Lifesteal 12 Pr/Ps, Astral Gate 8 Ma/Pr; L7 Word of Death 18 Pr, Resurrection 20 Ma/Pr/Ps, Death Wish 20 Pr.

### 3.2 Casting and learning model (**code**)
* SP are per realm (six pools, 1.1). A spell of power `p` costs `spPerPower * p` SP of its realm; `p` is the high byte of the action word (2.4). Spell strength returned is `Random(p) + level + p` (`CODE+0x275c8..0x275e8`).
* **Learn/scribe eligibility** (the new-spell routine `CODE+0x356c0`, group argument 0..3, message 702 `YOU LEARNED A NEW $ SPELL!`, and the spell-list builder `CODE+0x2ccf8`, same filter): spell *i* (0..81) is offered when `casterMask(i) & groupMask != 0`, `level(i) <= tier`, and it is not already in the known set `rec+392`. **tier = skill/18 + 1, forced to 7 when the group's skill byte is 98 or more** (`CODE+0x3577a..0x357a0`). Groups: 0 MAGE -> mask 8, skill THAUMATURGY `rec+336`; 1 PRIEST -> mask 4, THEOLOGY `rec+334`; 2 ALCHEMIST -> mask 1, ALCHEMY `rec+333`; 3 PSIONIC -> mask 2, THEOSOPHY `rec+335`. The scribe screen temporarily sets all six SP pools to 999 for display and restores them (`CODE+0x35938..0x35968`).
* The per-class mapping of who has which group (is it the class, or the skill value?) and what consumes `+416` (the level-based tier of 1.5) were **not** found: **open**; smallest next step: find the callers of `CODE+0x356c0` (its group argument).
* Failure/fizzle/backfire: 2.4.

### 3.3 Skills (**code/data**)
Thirty skills at `rec+308+k`: 0 WAND&DAGGER, 1 SWORD, 2 AXE, 3 MACE&FLAIL, 4 POLE&STAFF, 5 THROWING, 6 SLING, 7 BOWS, 8 SHIELD, 9 HANDS&FEET, 10 SWIMMING, 11 SCOUTING, 12 MUSIC, 13 ORATORY, 14 LEGERDEMAIN, 15 SKULDUGGERY, 16 NINJUTSU, 17 DEFENSE, 18 SPEED, 19 MOVEMENT, 20 AIM, 21 POWER, 22 ARTIFACTS, 23 MYTHOLOGY, 24 SCRIBE, 25 ALCHEMY, 26 THEOLOGY, 27 THEOSOPHY, 28 THAUMATURGY, 29 KIRIJUTSU (msg 5500+k, **data**; the byte offset mapping is **code** for 25..28 only and consistent with the other offsets named in §7.3). A "skill points" pool is shown (msg 5530) and "YOU EARNED A SKILL BONUS!" (msg 605) appears in the skill screen; the award rule and the per-skill use (hit bonus, thief skills, swimming) are **open**: read the skill screen routine (msg 600-610 users) and `LAB_16C0`/`LAB_16AC`.

## 4. World rules

Solved by earlier passes and stays valid: movement, doors, teleports, stairs (`data-structure.md` §4.7.10, parity-tested). New here: chest trap names (msg 5300-5315: NO TRAP, VORPAL BLADES, CLOUD OF FEAR, GUARD ALARM, POISON DAGGER, PRISMIC MISSILE, RAY OF ENFEEBLE, FIZZLE FIELD, ENERGY DRAIN, DIMENSION DOOR, CURSE OF MEDUSA, ARMOR MELT, PHANTASMAL HAND, NOXIOUS VAPORS, FIRE BOMB, KISS OF DEATH), the chest menu (INSPECT / DISARM / OPEN / SPELL / LEAVE, msg 5200-5235) and the loot formula (2.2).

**2026-11-25 update (section 10):** camp, hunger, the per-step clock, poison/disease/regeneration, wandering encounters and the chest-disarm decision are now **harness**; the remainder below still stands.

**Open** (none traced this pass, apart from the part moved to section 10): rest, food and poison; disease; the 19 stubbed entity kinds (`OTHER_KIND_HANDLERS` in the oracle) and what scripted events (section 6) trigger; chest trap selection and disarm chance; hunger (the old records `+52/+54/+56` belong to Black Crypt, not this game). Smallest next steps: for rest, grep for the `REST` action (msg 2011) handler; for entities, extend `tools/wizardry6/oracle/oracle.py` `OTHER_KIND_HANDLERS` one kind at a time starting with the messages kind.

## 5. Tooling, vectors and parity

* `tools/wizardry6/oracle/rules.py` — Unicorn harness for the rule routines: `rules.py vectors OUT.json`. UI callees (window/text helpers) are replaced by no-ops; the generator, the 432-byte records, `ReadSection` and the level-up arithmetic are the game's own code.
* `tools/wizardry6/oracle/rules-vectors.json` — committed output: 30 raw-generator seeds, 40 x 14 `Random(n)` calls, 840 HP/stamina level-ups, 120 attribute raises, 117 spell-tier points, 300 `CheckLevelUp` cases.
* `tools/wizardry6/oracle/combat.py`, `tools/wizardry6/combat.ts`, `tools/wizardry6/combat-sim.ts` and `__tests__/combat*.test.ts`: the combat harness, port and simulator (section 7); committed vector subsets in `oracle/combat-*-vectors.json`.
* `tools/wizardry6/rules.ts` and `tools/wizardry6/__tests__/rules.test.ts` — 11 tests, every group with a null control; `rules-tables.test.ts` checks the extractor against the retail data (skips without it).
* `tools/wizardry6/rules-tables.ts` — exporter wired into `tools/shared/game-config.ts` `buildAssets` (wizardry6/amiga).

## 7. Combat resolution, pass 2 (2026-11-24)

Method: `tools/wizardry6/oracle/combat.py` loads `Bane`, replaces presentation, sound, window and delay callees by recording no-ops (the list is `UI_FUNCS`/`LOGGED` in that file), builds a random but plausible party/monster state in the game's own memory layout and runs the real routine. Per vector it records the **input footprint** (every data/heap byte the routine read, with its first value), **every byte written**, the **effect log** (stack arguments of the stubbed logic callees) and the **generator state after**. `tools/wizardry6/combat.ts` is run on a byte map seeded with exactly that footprint and **throws on any read outside it**; its writes, effects and generator state must equal the game's. The game's message buffers (`-10836..-10596(A4)`) are ignored (text, not rules). Null controls change the seed, the dice count or an armour byte and must fail.

### 7.1 Memory model (**harness**: every field below is read by a verified routine)
* `-15266(A4)[g]` -> group *g*'s **member array** of 44-byte structs (g 0 = party, 1..5 = monster groups), with group fields after the nine members: `+0x18c` (byte, used by `LAB_0F06`), `+0x18e` (byte: percent chance a missile at this group is dodged), `+0x19c` (monster record index), `+0x19d` (area-spell target cap).
* `-15294(A4)[g]` -> the group's 222-byte **record** (party group 0: a pseudo record whose resist table is refilled from the member being hit).
* Member struct (offsets in hex): `+0` word (a level-like strength: feeds `pow = word/3 + 1` in weapon effects, `word/4` in the defend case, the resist modifier), `+2` HP, `+4` second HP word (**hyp**: max or temp; `LAB_0CBB` case 11 lowers it with HP), `+6/+8` stamina current/max, `+0xa` word chosen action, `+0xe..+0x15` status counters (slot = `+0xe+k`, capped 250, `0xff` permanent), `+0x10 +0x11 +0x12 +0xf +0x16 +0x17` status bytes tested by the resolver (`+0x11` is a counter that each hit reduces by `Random(3)+2`), `+0x18..+0x1b` attack slots, `+0x1e` stance (1 = defending, 7 = another special), `+0x1f/+0x20` target group/member, `+0x22` state (0 ok, 1-2 impaired, 3 dead; semantic names **open**), `+0x23` magic-type byte, `+0x26` armour byte (signed), `+0x27` to-hit mod (x5), `+0x28` damage mod, `+0x29` signed byte (strikes), `+0x2a` formation cell (`0xff` none), `+0x2b` surprise flag (0, 1, `0xff` = consumed).
* Monster record fields the resolver reads: `+0x40` XP (u32), `+0x44+16h` attack block h (word base, byte dice count, byte sides, bytes `+4..+11` eight proc percents, byte `+12`, byte `+14` signed to-hit bonus), `+0x80+h` slot-valid byte (< 4), `+0x83+h` attack kind byte (`0x20` = casts the word at block `+2`), `+0x86` attack bonus (>15: +1, >17: +2 damage), `+0x87..+0x89` power bytes (their sum difference / 2 shifts to-hit), `+0x94+i` resist percentages (**harness**: indices 4, 6, 9, 11, 13 used by weapon effects; 0..13 by spells), `+0xa1` life-drain gate, `+0xae` / `+0xb6` eight body-part weights (monster's own / used when it hits a party member), `+0xbe` base AC (signed), `+0xc6+k` per attack-kind AC adjustment (signed), `+0xd0` special type (`0x16` = only item 458 hurts it, **harness**), `+0xd9` drain type (3 stamina, 11 life), `+0xda/+0xdc` unique-monster slain bit, `+0xd4` (212) level class (strike count).
* Party record fields (A4 displacements from game-rules 1.1 plus): `+32/+34` carried weight / capacity, `+240` weapon block hand 0, `+256` hand 1 (= the missile/ammo block), `+254` / `+270` / `+430` signed to-hit bonuses, `+272/+273` equipped item slots (0xff none), items at `+64+8s` (word id, `+4` type byte, `+5` subtype byte, `+6` quantity byte), `+308+k` skills, `+338..+351` the member's resist bytes, `+425/+426` encumbrance counts (clamped by the tier; corrected in §14.4: strike maxima per hand), `+428` item count.

### 7.2 The attack resolver, `LAB_0CD0` (`CODE+0x1f33e`) (**harness**)
Signature `Attack(A: member*, hand: word, kind: word)`. `kind`: 0 swings, 1 thrusts, 2 bashes, 3 melees, 4 throws, 5 punches, 6 kicks, 7 lashes, 8 shoots (messages 3350-3358). Let `ag/ai` = attacker group/index, `tg/ti` = `A[0x1f]/A[0x20]`, `D` = defender struct, `MR(g)` = record, `rnd(n)` = `Random(n)`. All arithmetic is signed 16-bit.

1. `-10488(A4) = 4`. **Surprise text**: if `A[0x2b] != 0` and `kind` is not 4/8, `rnd(2)` is drawn (BACKSTAB / SURPRISE, messages 3385/3386); this consumes the generator. A party attacker with kind 4 reads the item's cast word (scenario section 1 record, word at `+28`; **harness**); non-zero makes the attack cast that spell instead of hitting. A monster attacker whose `+0x83+h` is `0x20` casts word `block[+2..+3]` for kinds 4 and 8. The cast word is `(power << 8) + spellId`.
2. `d = trunc((sum(MR(tg)+0x87..0x89) - sum(MR(ag)+0x87..0x89)) / 2)`; `dmg_bonus = A[0x28]` (signed); `fa = Fatigue(0, A[6], A[8])`.
3. **To-hit threshold `T`** (a *miss* threshold: higher is worse for the attacker):
   * monster attacker: `T = d + MR(ag)[0x52+16h] + 5*A[0x27] + fa`; damage block = `MR(ag)+0x44+16h`; if kind 4/8 the damage bonus is 0.
   * party attacker: skill index `s` = 5 for kind 4, 9 (HANDS&FEET) with no weapon, else `WeaponSkill(item.subtype)` (7.6). `SkillUse(ai, s, 2)` runs first unless `s == 9` and HANDS&FEET is 0 and the class is not 12/13. `T = pen + d + rec[254+16h] + rec[430] + 5*A[0x27] + fa - skill[s]/3`, where `pen` is the encumbrance penalty for the hand (7.3). A kind-8 shot with a type-4 ammo item in slot `+273` uses the hand-1 block, adds `rec[270]` to `T`, zeroes the damage bonus and records `use_ammo`; a kind-4 throw marks the thrown item's quantity (`+6` = 1 for types 14 or below 12 except 2), zeroes the bonus and records `use_ammo`.
4. **Defender armour**: `ac0 = Fatigue(1, D[6], D[8]) + D[0x26]`; for a party defender and a monster attacker `ac0 -= word(-18132(A4))` when `-18134(A4) > 0`, for a party attacker `ac0 += word(-18124(A4))` when `-18126(A4) > 0` (party-wide armour effects, writers **open**); a party defender also adds the encumbrance armour term. `AC = ac0 + MR(tg)[0xbe]`, `AC2 = ac0 (+ MR(tg)[0xc6+k] for a monster defender)`.
5. **Shared modifiers**, in order: surprise (`A[0x2b] != 0`): `AC = max(AC, 10)`, damage x2. `A[0x12] != 0`: `T = max(T, 90)`, `AC = min(AC, 0)`. `A[0x16] || A[0x0f] || A[0x17]`: `T += 25`. Defender with a status byte set (`D[0x12] || D[0x10] || D[0x11] || D[0x22] == 2`; the names of these bytes are open): `AC = 15`, x2. `D[0x16] || D[0x0f]`: `AC += 4`. Attacker record `+0x86` bonus added to the damage bonus. **Strike count** `n = clamp(rnd(MR(ag)[212] - trunc(D[41]/10)) + 1, 1, 4)`. By kind: 1: `AC -= 2`, `AC2 += 1`, dmg +1; 2: `AC2 -= 2`, dmg += bonus+2; 3: `AC -= 4`, `AC2 -= 4`, x2; 4: one strike, x1, `AC -= 1`, `AC2 += 1`; 5: `AC += 1`, `AC2 -= 1`; 6: `AC -= 2`, dmg += bonus+2; 7: `AC += 2`, `AC2 -= 2`, x1; 8: one strike, x1, `AC2 += 2`. Defender stance 7: `AC = max(AC, 10)`, x2. Defender with no status and stance 1 (defending): action 0 lowers AC by its Defense/shield skill `/10 + 1` (party, and trains SHIELD, `SkillUse(ti, 8, 2)`) or by `word0/4 + 1` (monster) and cancels doubling; action 1 lowers AC by 2; action 2 ends the stance (rebuilds the member's next action from the lowest set bit of the action mask, party `rec+255`, monster `rec+83`); action 3 sets AC 15.
6. **Per strike** while `D[0x22] < 3`: `r = rnd(100)` (0 if `-18606(A4) != 0`), then a **body part** `part = BodyPart(weights)` (`Random(100)` walked down eight weights, default 4); `AC3 = AC2 + MR(tg)[0xbe+part]` (0 if the defender is state 2 and `AC3 > 0`). If the defender is type `0x16` and the attack is physical: a party attacker needs item 458 (and `-15126(A4) != 0`) else `r = 0` (so it misses); monsters always miss it. A missile (kind 4/8) is first dodged if `rnd(100) < MB(tg)[0x18e]`. **Miss** if `r < 5` or (`r < 95` and `r <= T - 5*AC` and the attack is physical). Otherwise a hit: if `A[0x2b] == 1` it becomes `0xff`; `damage = (dmgBonus + Dice(block)) * mult`; a **glancing blow** (no damage) if `damage < 1` or (`r < 95` and `r <= T - 5*AC3`). A damaging hit: `HP -= damage`, `D[0x10] = 0`, `D[0x11] = max(0, D[0x11] - (rnd(3)+2))`; `HP < 1` calls SetStatus(3) and sets `A[0x2b] = 1` if it was `0xff`, else the weapon effects run (7.3) unless the defender is type `0x16`. Spell attacks call `24ea0(A, id, power)` after setting `-10484(A4) = 1`. After the loop `A[0x2b] == 0xff` becomes 0.

So a physical blow connects when `r >= 5` and (`r >= 95` or `r > T - 5*AC`); with Random(100) roughly uniform that is a 5 percent floor miss, a 5 percent always-hit, and a threshold that moves by 5 percentage points per armour point and 1 point per `T` point. **Grade: harness**, 3,000 random states over party-vs-monster, monster-vs-party and monster-vs-monster, all nine kinds, 0 mismatches.

### 7.3 Helpers and status machinery (**harness** unless stated)
* **Fatigue** `LAB_0CA3` (`CODE+0x1eba2`): `f = 100 - cur*100/max` (signed divide); `f <= 50`: 0; to-hit penalty (`flag 0`) 5, 10, 20, 40 at `f <= 66, 75, 90, above`; AC penalty (`flag 1`) 0, 1, 2, 4. Applies to the **attacker's** stamina as a to-hit penalty and the **defender's** as an armour penalty.
* **Encumbrance** `LAB_0CB1` (`CODE+0x1ec26`): `pct = weight*100/capacity` (record `+32/+34`): `<= 50` none; `<= 66` hand-0/hand-1 to-hit penalty 5/10; `<= 75` armour 1, penalty 10/20; `<= 90` armour 2, 20/40; above armour 4, 40/80. Also writes seven words at `-30370(A4)` (clamped carry counts, `weight/100|50|25`).
* **SkillUse** `LAB_0E28` (`CODE+0x22b90`): `if skill < 100 and Random(skill) - level*mult <= 0 then skill += 1` (level = record `+36`). Called with mult 2 on every attack with the weapon's skill, with 2 for a defender's SHIELD skill when its action is Defend, and with 0 when it holds a type-11 item.
* **Dice** `LAB_0D66` (`CODE+0x20b9e`): `base + n x (Random(sides)+1)`, base a signed word. `LAB_0D69` first writes `(c, a, b)` into `-30356(A4)`.
* **Weapon effects** `LAB_0CBB` (`CODE+0x1ede0`): for each of eight bytes `p[k]` at block `+4+k`, if `Random(100) < p[k]` the effect fires, with `pow = word0(A)/3 + 1` and resist modifier `mod = (word0(A) - word0(D)) * 3`. 0: status slot 2 (resist 9, dice `pow + pow x (Random(2)+1)`); 1: slot 3 (resist 4, `2*pow^2` dice of 5); 2: slot 5 (resist 6, base block `+12`, `pow*10` dice of 2; sets `D[0x23]`); 3: SetStatus state 2 vs resist 11; 4: nothing; 5 (monster attackers only): stamina drain (record `+0xd9 == 3`: `3*pow + 2*pow` d5, stamina floors at 0) or life drain (`== 11` and `Random(100) > rec[+0xa1]` of the **defender's** record, corrected in section 46.3: d4 off HP and `+4`, `+4` floors at 1, party HP copied back to the record); SetStatus 3 if HP <= 0; 6: instant death if `Random(100) > resist[11 or 13] - mod`; 7: slot 2 (resist 9, `2*pow` dice of 3).
* **ApplyStatus** `LAB_0E45` (`CODE+0x23154`): skip if the defender is state >= 2 or flagged; `mag = Dice`, then **ResistScale** `LAB_0E3A`: `v = clamp(mag*(resist-mod)/100, 0, mag)`, `mag' = mag - Random(v+1)`; if `mag' > 0` and `Random(100) > resist - mod` the counter `D[0xe+slot]` rises by `mag'` (cap 250; base `0xff` = permanent). (For a party defender the member's resist bytes are first copied into the pseudo record.)
* **SetStatus** `LAB_0E3D` (`CODE+0x2300c`): `(grp, idx, msg, resist, state, mod, ...)`: unless the defender is already at `state` or higher or flagged, a nonzero resist index needs `Random(100) > resist - mod` to land; then `D[0x22] = state`, and state >= 3 runs the **kill cleanup** (`CODE+0x22c36`): for a monster credit the attacker's kill counter (`rec -17906(A4)+i*432`, long), set the unique-monster bit (`-30150(A4)`, bit = record `+0xda`, LSB first), clear its cell in the formation grids (`-15160`, `-15124`, `-15114`, `-10478`, `-11734(A4)`), add record `+0x40` to the XP pool `-15300(A4)`; always zero HP/stamina and the four action slots, `D[0x2a] = 0xff`, state 3.
* **Spell damage engine** `LAB_0E4F` (`CODE+0x23366`): `(grp, idx, dice1, sides, dice2, resist, mod)`: skip dead/flagged; `total = sum of dice2 x dice1 dice`; if `Random(100) <= resist - mod` the target saves for 0, else `ResistScale(total)`; `HP -= result`; HP <= 0: SetStatus 3.

### 7.4 Spells: dispatcher map (**code**, except the engine above)
The dispatcher `LAB_0F06` (`CODE+0x24ea0`, `(A, spellId, power)`) is a switch on spell id. It does not hold 82 formulas; it routes to a handful of generic engines with fixed arguments. `local_e = Level-gap + (word0(A) - word0(target))`-style spell strength is computed first (`CODE+0x22c08` table at `-31699(A4)+..` plus the caster/target word0 difference); that, the dice arguments and the area selection (`CODE+0x23758`: negative target = an area of `min(|n|, MB[0x19d])` targets starting at a random one) are **open**. The id to engine map with arguments for 35 of the 82 spells is exported as `combat.spellEngines` in `rules-tables.json`; the rest are listed below:
* single/area **damage** through `0x23758` (calls `0x23366` per target), resist index in brackets: ENERGY BLAST [7], FIREBALL [5], FIRE BOMB [3], LIGHTNING [10], FIRESTORM [4], CHILLING TOUCH [6], ICEBALL [4], DEEP FREEZE [10], WHIRLWIND [7], ACID SPLASH [7], BLADES [4], ACID BOMB [6], MAKE WOUNDS [8], MAGIC MISSILE [7]; LIFESTEAL calls `0x23366` directly [4].
* **status / kill with a save** through `0x238ac` (ids 1, 11, 18, 24, 36, 42, 48, 50, 55, 61, 67, 75) and `0x23aa0` (20, 22, 25, 29, 31, 32, 47, 58): these end in SetStatus or ApplyStatus (7.3).
* `0x23ff0` (the **group-buff engine**, writes group bytes `+0x18c..+0x196`): FIRE SHIELD 3, HASTE 14, ICE SHIELD 16, MISSILE SHIELD 21, AIR POCKET 23, ARMOR SHIELD 37, ARMORPLATE 41, ARMORMELT 44, BLESS 49, DETECT SECRET 53, ENCHANTED BLADE 68, MAGIC SCREEN 70, ANTI-MAGIC 72 (**code**; ARMORMELT also calls `0x22f9e`). Their per-id arguments are **open**.
* `0x23d38` (element, power; **hyp**: a whole-group drain/kill): NUCLEAR BLAST 8 (element 5), DEADLY AIR 34, MIND FLAY 63, WORD OF DEATH 76 (element 4). `0x24054`: WEAKEN 12, SLOW 13. `0x244ae`: PRISMIC MISSILE 6. `0x24940` (animation heavy): CREATE LIFE 45, ILLUSION 59, CONJURATION 71. Dice healing handlers: STAMINA 10 (`dice(8)` onto stamina, capped at max), HEAL WOUNDS 64, HELPFOOD 80, MAGICFOOD 81. These are **open** apart from the dispatch itself.

### 7.5 Monster side
Solved (**harness**): everything in 7.1 that a monster record contributes to an attack, the proc-block meaning, the drain/death branches, XP pool credit and unique-monster bit. **Open**: choosing the action (`LAB_0C63` planner is partly read in 2.3), the AI that picks targets and spells, group formation and encounter generation (`CODE+0x17fde`), flee and morale, treasure choice (2.2). The scenario monster table is documented in `data-structure.md` 7.1.

### 7.6 Skills (**harness** for what is listed)
`SkillUse` (7.3) is the whole advancement rule for a skill used in combat: chance about `level*2/skill`, +1 per success, hard cap 100. The weapon subtype (item byte `+5`) to skill index map (`WeaponSkill`, `combat.weaponSkillBySubtype`): subtype 0, 18, 89 -> 0 WAND&DAGGER; 1, 14, 15, 16, 51, 53, 55, 58, 59 -> 1 SWORD; 2, 3, 20 -> 2 AXE; 4, 5, 6, 52, 54, 56, 98 -> 3 MACE&FLAIL; 7, 8, 9, 10, 17, 19, 57, 90 -> 4 POLE&STAFF; 11, 12 -> 7 BOWS; 13 -> 6 SLING; 24, 38 -> 8 SHIELD; anything else -> 0. Kind 4 (throw) always trains THROWING (5). The skill's to-hit value is `skill/3` (higher skill lowers `T`). **Open**: skill points, scouting/music/legerdemain/skulduggery/ninjutsu uses, swimming, the skill screen award.

### 7.7 The simulator and how to build the remake's combat core
`tools/wizardry6/combat-sim.ts` (`CombatWorld`) builds a party and monster groups into the game's memory layout (`Mem` in `combat.ts`, `LAYOUT` constants) and runs the verified chain through `resolveAttack(..., {exec: true})`, which executes weapon effects, SetStatus and the kill cleanup inline so the shared random stream is consumed in the game's order. Tests (`__tests__/combat-sim.test.ts`): determinism (same seed, same fight byte for byte), a null control (another seed differs), a strong party wins and the XP share equals `pool / living`, a weak party loses, skill-use gains over many attacks, and a composition check replaying 90 recorded game states through the same inline path. The **round loop is hyp**: order is `Random(10)+1` descending, party members swing at the first living monster, monsters at a random party member; spells, defend, run and the real planner are not wired.

To build the remake's combat core: keep state in the game's layout (or a typed view over it), call `resolveAttack` for every blow and `spellDamage` for a damage spell target, feed it the one shared `W6Rng` (a different generator breaks every verified ordering), and put the planner, targeting and AI on top once they are harnessed. Presentation is entirely the callees listed as `UI_FUNCS` in `combat.py`.

### 7.8 Parity and how to rerun
| Check | Vectors (generated) | Mismatches | Committed subset |
|---|---|---|---|
| attack resolver (`combat.py vectors`, seed 7) | 3,000 | 0 | `oracle/combat-vectors.json` (110) |
| weapon effects + ApplyStatus (`proc`, seed 9) | 3,000 | 0 | `combat-proc-vectors.json` (80) |
| SetStatus + kill cleanup (`setstatus`, seed 3) | 1,500 | 0 | `combat-setstatus-vectors.json` (60) |
| spell damage engine (`spelldmg`, seed 5) | 1,500 | 0 | `combat-spelldmg-vectors.json` (60) |
| composed chain, game runs it all for real (`vectors --full`, seed 11) | 3,000 | 0 | `combat-full-vectors.json` (90) |

Generate big sets into a gitignored place and point the test at them: `python3 -m venv /tmp/w6venv && /tmp/w6venv/bin/pip install unicorn numpy`, then `/tmp/w6venv/bin/python tools/wizardry6/oracle/combat.py vectors OUT.json --n 3000 --seed 7` and `W6_COMBAT_VECTORS=OUT.json npx vitest run tools/wizardry6/__tests__/combat.test.ts` (likewise `W6_PROC_VECTORS`, `W6_SETSTATUS_VECTORS`, `W6_SPELLDMG_VECTORS`, `W6_FULL_VECTORS`). The vectors are random but structured; they do not reach every state (for example the stance-reset branch is hit about 0.2 percent of the time, spell-casting weapons about 1 percent), see 7.9.

### 7.9 Not verified
* The round loop of the simulator and everything it stands in for (7.7).
* Spell strength, dice and area selection of the spell dispatcher (7.4), healing, buffs, duration and decay.
* Thrown/shot item removal `CODE+0x22278` and the party UI sync after a hit are logged, not executed.
* Random state coverage: fixtures randomise the fields the routines read but not the whole game state (for example items flagged cursed, real equipment).
* Evidence grade for `+4`, state names, stance names: **hyp**.

> **Correction (2026-11-24, pass 3):** items 1, 2 and 4 below are now done (section 8); the planner, spell engines and item removal are harness-verified. Items 3 (flee, hide, morale) and the encounter start remain.

### 7.10 Smallest next steps
1. Harness the planner `LAB_0C63` (`CODE+0x1e21a`): it decides order of play and the action word; its inputs are all in the member structs this pass mapped.
2. Harness `LAB_0F06` per engine with the fixture generator in `combat.py` (`run_call` already runs any routine): start with `0x23758` (area selection), then `0x238ac`/`0x23aa0`, then spell strength (`CODE+0x22c08`).
3. Find the flee (`RUN`, msg 3007) and hide handlers, then morale; then the monster AI callees `LAB_0C5B`/`LAB_0C5F`.
4. Port `CODE+0x22278` (item removal) so `use_ammo` can execute; then a spell-casting round in the simulator.

## 8. Combat, pass 3 (2026-11-24): planner, round, spells, cast gate, item removal

Method as in section 7 (footprint-diff parity under Unicorn: the TS port runs on exactly the bytes the game read, throws on any other read, and the writes, logged calls and RNG state are diffed; every test has null controls). All new routines live in `tools/wizardry6/`; generator `oracle/combat3.py <planner|monsters|round|spells|engines|cast|remove>`.

| System | Code | Grade | Parity (generated, 0 mismatches) | Committed subset |
|---|---|---|---|---|
| Monster round planner `LAB_0C63` (`CODE+0x1e21a`) with `LAB_0C5B/0C5F/0C00` | `planner.ts` `planGroup` | **harness** | 3,000 | `planner-vectors.json` (60) |
| Round entry `LAB_0C96` (`CODE+0x1e96c`): which group a monster group targets, ally group | `planMonsters` | **harness** | 1,500 | `planner-monsters-vectors.json` (25) |
| Round driver `LAB_102D` (100-tick order of play) + executor `LAB_0FF9` + retargeting `LAB_0FE6/0FEE`, action callees logged | `round.ts` | **harness** | 1,500 | `round-vectors.json` (14) |
| Spell dispatcher `LAB_0F06`: id -> engine calls, strength = d + 3(level-1) + 3(power-1), buffs, clouds, heals | `spells.ts` `castEffect`, `spell-recipes.json` | **harness** (calls and bytes); recipes fitted from the game's own call log | 3,000 | `spell-vectors.json` (158) |
| Area/status engines `LAB_0E6C/0E7C/0E90`, shield trim `LAB_0E62/0E66`, group wrappers `LAB_0EA8/0EAD/0EB5` | `engines.ts` | **harness**, SetStatus and kill cleanup real | 2,000 | `engine-vectors.json` (100) |
| Cast gate `LAB_0F72` (`CODE+0x27132`): anti-magic, success chance, fizzle/backfire, silence, SP cost, stamina | `spells.ts` `castSpell` | **harness** | 3,000 | `cast-vectors.json` (60) |
| Item removal `LAB_0DE6` (`CODE+0x22278`) | `inventory.ts` | **harness** | 500 | `remove-vectors.json` (45) |

### 8.1 Planner (harness)
`planGroup(c, g, tg)` gives every member: initiative `roll = max(1, Random(10) + R[211] + s8(A[41]))`, attack times `A[24..27]` (roll, then minus `roll / R[213]` per further attack), two distinct attack slots `A[28]/A[29]`, a target (retry while the target state is >= 3), then in order: spell (`Random(100) < R[168]`; spell picked by a rising threshold ladder 5,10,15,25..55,70,85 over `R[138..]`, a heal spell with nothing wounded falls back), breath (`Random(100) < R[170]`), melee (reach from the attack record: 3 front, 6 deep, 9 for allies, capped by group size; `A[30]` = action 0, kind mask via `LAB_0C00`). `A[10]/A[12]` are the action words (kind, or `(power<<8)+spell`). The round driver then fires an action when `A[24+A[33]]` equals the current tick; blink (`A[36]/A[37]/A[43]`) delays it.

### 8.2 Round driver and executor (harness)
Ticks 100..1; per tick groups 0..6, members in order. Executor pre-checks (paralysis, sleep, fear, charm...: status bytes `A[15..22]`) can swallow the action or turn it on the actor; a dead or blinked target is retargeted; the party pseudo-record is synced; then the action dispatch (0 attack, 1 rest, 2 equip, 3 cast, 4 use item, 5 swap, 6 hide, 7 run, 8 breath) and a stamina cost. Lingering group clouds (firestorm, poison gas, toxic vapors, acid) fire at their stored tick. Combat ends when game state `-18610(A4)` leaves 0xd. Callees not ported (hide, run, swap, equip, use item, breath) are logged with their exact stack words.

### 8.3 Spells (harness for the dispatch, engines and gate)
`castEffect` reproduces the dispatcher's engine calls for 79 of 82 ids; summon spells 45, 59 and 71 throw (not harnessed). Group trailer bytes written: `+396..401` shields/buffs (fire, cold, ?, air, all, anti-magic), `+402..405` cloud durations, `+406..409` cloud ticks. Engines: area damage picks `min(|t|, count)` consecutive members from a random start for a negative target; shield trim (`LAB_0E62`: with probability s/10 reduce the dice by `val*s/100` coin flips, min 1). Cast gate: the anti-magic byte (`+401`) can fizzle first, then the caster's chance `skill/3 + 90 - level*power` (party; casters of class 4, 5, 13 use another skill byte) or `3*level + 88 - level*power` (monsters); failure splits into backfire (aimed at the caster) or fizzle by the spell's flag bits; party casters pay `SP per power * power`; the return is the stamina cost `Random(power) + level + power`. Recipes are exported in `rules-tables.json` (`spellEffectRecipes`).

### 8.4 The simulator now runs the game's round
`CombatWorld.enableGameRound()` + `gameRound()`/`runGame()` run `planMonsters`, then `runRound` with attacks executed inline through `resolveAttack` (shared `W6Rng`), replacing the `Random(10)+1` stand-in (which stays as `round()`). The party plan is a policy (the game reads it from the menus). `__tests__/combat-playthrough.test.ts` is a scripted multi-round reference fight (4 fighters vs two kobold groups, plus a losing control); it pins composition behaviour, it is not a game recording.

### 8.5 Not verified after this pass
* Engines `LAB_0EC0` (weaken/slow) and `LAB_0ED3` (prismic missile); summon spells 45, 59, 71; recipe cases for non-affine ids were written by hand from the call logs.
* Action callees not ported: use item `LAB_0F8A`, breath `LAB_0FB1`, equip `LAB_0FC4`, hide `LAB_0FC5`, run `LAB_0FD2`, swap `LAB_0FDB`; monster spell/breath rounds are not wired into the sim (`gameRound` casts nothing).
* Encounter start (`CODE+0x17fde`: surprise, formation, group count, tables, XP and loot), flee/morale, resting, food and time, chest traps, searching, find traps, pick locks, per-turn status effects and cloud decay: untouched this pass (priorities 3 to 6).
* The party's plan and the real UI order are a policy; the pseudo-record write-back only in the cases the vectors reach.

### 8.6 Can the combat core be built from the spec?
For fights in which the party attacks and monsters melee: yes. Keep state in the game's layout, call `planMonsters`, then `runRound(ctx, ret, on)` with `on` executing `attack` effects through `resolveAttack` and `cast` effects through `castSpell(c, A, effect)` + `castEffect` + `engines.ts` (set `ret.cast` from `castSpell`'s return before the stamina charge, as `gameRound` does for attacks). Everything shares one `W6Rng`. The open list in 8.5 is what remains before a complete remake loop.

### 8.7 Rerun
`W6_PLANNER_VECTORS`, `W6_ROUND_VECTORS`, `W6_SPELL_VECTORS`, `W6_ENGINE_VECTORS`, `W6_CAST_VECTORS`, `W6_REMOVE_VECTORS` point the tests at large sets generated with `combat3.py ... --n 3000`.

## 9. Combat, pass 4 (2026-11-24): casts in the sim, summons, hide/run, breath, encounter start

Method as before: the routine runs under Unicorn on synthetic state, the TypeScript port runs on exactly the bytes the game read (any other read throws), and writes, logged calls and RNG state are diffed. Every check has a null control.

### 9.1 Status

| System | Port | Grade | Parity |
|---|---|---|---|
| Casting in the round (`castSpell` + `castEffect` through `gameRound`, cost charged after `ret.cast`) | `spellrun.ts`, `combat-sim.ts` | harness parts + sim tests | 9 sim tests (damage, status, group buffs, fizzle, anti-magic, silence, SP exhaustion) |
| Group weaken/slow `LAB_0EC0`, prismic missile `LAB_0ED3` | `engines.ts` | **harness** | 2,800 vectors, 0 mismatches (committed subset 140 over 7 engines) |
| Summon `LAB_0EEE` (CODE+0x24940) behind spells 45, 59, 71 | `encounter.ts` `summon`, `spells.ts` | **harness** | 2,500 vectors, 0 mismatches; spell dispatcher 3,000 vectors incl. 45/59/71, 0 mismatches |
| Hide and run (`hide`, `run`) | `flee.ts` | **harness** | flee vectors, 0 mismatches (committed subset 60) |
| Breath (twelve types) | `breath.ts` | **harness** | breath vectors, 0 mismatches (subset 42) |
| Encounter start `LAB_0A31` (CODE+0x17fde): group clear, add-group, companion chain, party structs, evasion | `encounter.ts` | **harness** | encounter vectors, 0 mismatches (subset 14); loader, formation and picture are replayed from the game's logged results |

### 9.2 Rules recovered

* **Companion chain** (**harness**): group g gets a companion only if `g < min(5, (level+1)/2 + 1 (+1 if scripted))`. Candidates k = 0, 1 try monster id `rec[164+k]` with percent `rec[166+k]`; the first success wins.
* **Group size**: dice in the record at `+0x74`, clamped 1..9. Member HP dice `+0x78`, stamina dice `+0x7c`. Treasure id is record `+162`, XP is `+0x40`.
* **Evasion** (LAB_09D0, **harness** for the arithmetic, name **hyp**): `skill23 - 3*level` compared unsigned; a group that fails is left unengaged (`+412 = 0`).
* **Hide** (**harness**): party member chance `P+36 + P+324 + 50 - sum over monster groups (count + rec[122] + rec[135])`; monster chance `word0*5 + 50 - sum over the first three party members (P+36 + P+301)`. Success sets member `+43 = 1` (party members also train skill 16).
* **Run** (**harness**): chance `word0 + 90 - sum (rec[122]*count + 2*(rec[137] - rec_ag[137]))`; zero when the "cannot flee" flag `-15128` is 1. Success sets `+43 = 2`; when all of the party has fled game state is 0x17 (the sim reports `winner: fled`).
* **Breath** (**harness**): strength K = number of doublings of 25 against the breather's HP scaled by stamina/max, clamped 1..6; magnitude 4K. Twelve types map to the area damage / status / status2 engines. Types 10-12 are silence gated.
* **Summons** (**harness**): six candidate ids and the power n. The run counter grows while n stays above 0 and Random(3) is 0 (max 3); the candidate is `ids[n]` (ids[0] when n >= 6). Party side summons use the single ally group 6 and are refused while it is occupied; monster side adds a group (max five). Candidate lists: 45 party 0xd4..0xd9, monster by dungeon level 10/11/12; 59 party 0xda..0xdf, monster levels 9..12; 71 party random half (0xc8..0xcd or 0xce..0xd3), monster levels 9..12, or a single 0xd3 when the summoner is monster 0x96 or 0x99. Other levels call the routine with all zero arguments (a no-op).
* **XP pool and treasure**: unchanged from section 2.1 (pool from each kill, divided by living characters; treasure record per section 2.2).

### 9.3 The simulator

`CombatWorld.fromEncounter(party, id, seed, {scenario, level, scripted})` runs the verified encounter start on real `scenario.dbs` monster records. `gameRound` handles party plans attack/cast/run/hide, monster casts and breath, and summons (through `EncounterIO`). `encounter-playthrough.test.ts` (skips without the data file) pins a fixed-seed timeline: encounter generation, party casts, monster casts and breath, a party run.

### 9.4 Not verified or not found

* Monster AI beyond the planner: the "call for help" action (message 3512 near CODE+0x19542 inside LAB_0AB5) and monster flee/morale were **not** located or harnessed (open).
* The use-item (`LAB_0F8A`, CODE+0x275f0), swap (`LAB_0FDB/0FDA`), equip (`LAB_0FC4`) action callees and the party-order sort in `LAB_0A03`: not ported; the sim treats them as no-ops.
* Surprise determination and where the encounter id comes from (a map script operand): open. Loot award beyond the XP pool and treasure record: not harnessed.
* World rules (rest and healing, food and time, chest traps and disarm, searching, thief skills, per-turn status ticks, cloud decay): **not started** this pass; the section 4 status stands.
* The evasion check semantics and the formation slots are presentation or **hyp**.

### 9.5 Can the combat core be built from the spec?

For a fight the player starts and drives through attack, cast, hide, run and ammo use: yes. Every routine on that path has a verified port, and the sim composes them on real monster records. The remake still needs: monster AI extras (call for help, morale/flee), the item swap/equip/use actions (inventory UI semantics), surprise and the encounter-table source, and loot distribution. Until then use the sim's attack/cast/breath choices as the monster policy.

### 9.6 Rerun

Large vector sets are not committed. Generate with `tools/wizardry6/oracle/combat3.py <maker> out.json --n N --seed S` for makers `summon`, `flee`, `encounter`, `breath`, `engine`, `spells`, then run the tests with `W6_SUMMON_VECTORS`, `W6_FLEE_VECTORS`, `W6_ENCOUNTER_VECTORS`, `W6_BREATH_VECTORS`, `W6_ENGINE_VECTORS`, `W6_SPELL_VECTORS` set to the file. Encounter sets are large (about 40 KB per vector); generate in the background.

## 10. Pass 5 (2026-11-25): item actions, party order, the world clock, camp, wandering encounters, chest disarm

Method as before (`oracle/combat4.py`): the routine runs under Unicorn on synthetic state with presentation stubbed and the C-runtime exchange helper (`-32124(A4)`) and the bit-field reader (`-32478(A4)`) running for real; the TypeScript port (`itemuse.ts`, `randenc.ts`) runs on exactly the bytes the game read and throws on any other read; writes, logged callees and the generator state are diffed. Every group has null controls. Where a routine is only half harnessable (the front half is a menu), the harness enters it mid-function with a fake `LINK` frame (`run_mid`) and says so.

> ### W6 rules status (2026-11-25, after pass 6; the clean build guide for sections 7-11)
> **Verified against the game (harness: the real routine run under Unicorn, a TypeScript port diffed on bytes, RNG state and logged calls, null controls):** the random generator; character record, level-up, creation arithmetic; attack resolver, weapon effects, SetStatus and kill cleanup; monster planner, round driver and executor; the cast gate and all spell engines (82 of 82 ids, 79 with a combat effect); summons; hide, run, breath; encounter start (group build, companion chain); use item, party swap; **end of fight** (party upkeep with poison deaths, group compaction with monster regeneration, buff and cloud decay, record write-back, XP split, treasure roll, item list: section 11); the world clock, camp, hunger, wandering encounters; the **scripted-spot trigger** (region flood, exploration entry and per-move test, entity kinds 4 and 5, zone indicator: section 11); chest disarm decision.
> **Pass 7 (2026-11-26, section 12):** the chest trap effects, damage / status / condition helpers, the trap picker, chest inspect, can-act, the pick-lock tumbler game and thief-skill training are harness-verified.
> **Read from code, not executed:** the chest menu, the out-of-combat cast LAB_1D0D, the pre-roll chest step LAB_1D5C, group renumbering and the mist transformation in LAB_09DC, thief skills other than disarm, inspect.
> **Established absent (code census, 11.3):** monster flee, monster morale, encounter-start surprise rolls, monsters using hide or run.
> **Open:** map-side cloud decay; the generator seed (the hand-out screen is done, section 41). TODO ids: `w6-world-rules`, `w6-rng-seed`. All entity kinds are ported (sections 12, 20, 44).

### 10.1 Status

| System | Code | Grade | Vectors generated (0 mismatches) | Committed subset |
|---|---|---|---|---|
| Use item `LAB_0F8A` (`CODE+0x275f0`) | `itemuse.ts` `useItem` | **harness** | 300 | `useitem-vectors.json` (90) |
| Party swap `LAB_0FDB` / `LAB_0FDA` (`CODE+0x286c0` / `0x285be`) | `swapParty` | **harness** | 300 | `swap-vectors.json` (24) |
| Post-combat sort and outcome `LAB_0A03` (`CODE+0x17814`) | `postCombat` | **harness** | 300 | `postcombat-vectors.json` (24) |
| Member time tick `LAB_07FA` (`CODE+0x120da`) | `tickMember` | **harness** | 400 | `tick-vectors.json` (60) |
| Camp `LAB_0808` (`CODE+0x12456`) with `LAB_07A0` (minute timers) | `restParty`, `tickTimers` | **harness** (the tick inside is the verified one) | 200 | `rest-vectors.json` (20) |
| Per-step world tick, `LAB_08AE`..`LAB_08BD` (`CODE+0x13d60`..`0x13f1c`, entered mid-function) | `stepTick` | **harness** | 300 | `steptick-vectors.json` (24) |
| Random-encounter pick `LAB_0732` / `LAB_072E` (`CODE+0x1017a` / `0x1010a`) | `randenc.ts` | **harness** | 400 | `encpick-vectors.json` (60) |
| Chest disarm decision (`LAB_1C5B` from `CODE+0x4ca82`, entered mid-function) | `disarmChest` | **harness** | 300 | `disarm-vectors.json` (40) |

Null controls (all in `__tests__/itemuse.test.ts`, `randenc.test.ts`): another generator state, a wrong item kind, a wrong swap target, an unsorted party, a different elapsed time, another class slot, another level or tier threshold. Each fails as it should. The simulator also takes the actions: `PartyPlan` `useitem` and `swap` (`item-sim.test.ts`, with nulls: an inert item, no swap), and `hasFled()` now runs the verified `postCombat`.

### 10.2 Item and order actions (**harness**)
* **Use item.** Only a party member does anything (a monster's use is a delay). The item id is the member's slot `A[10]`. Item record (scenario section 1, 74 bytes at `0x380 + id*74`, **data**): word `+28` = `(power << 8) | spell`, byte `+60` = kind, byte `+69` = subkind. Word 0: nothing happens (message only, the item stays). Otherwise the item is **always used up** (`use_ammo`, `inventory.ts` `removeItem`). Kind 13 casts with training skill `0x18`; kinds 12 and 16 cast untrained; any other kind with a spell id below `0x50`: a non-zero power byte casts trained on skill `0x16`; a zero power byte lets a class-6 member derive `power = skill(+320)/15 + 2 - spell level` (clamped 0..6, trains skill 12 x1), anyone else gets power 0 (no cast). Subkind 7 sets `-15126 = 1` and cancels the training. Cast roll `r = Random(level*10 + power*5) - 10` (unsigned word: a negative value always counts as above the skill); trained skill `S` (record `+308+k`): `r > S` then `Random(36) > luck(+307) + 18` is a backfire (`-10484 = 1`), otherwise a fizzle (`-10482 = 1`); the spell row's flag byte (`+3`) bit 1 lets a backfire stand (else it becomes a fizzle) and bit 0 lets a fizzle stand (else it is forgiven). A fizzle ends it; a backfire retargets the user; then `LAB_0F06(A, spell, power)` (`castEffect`).
* **Swap `LAB_0FDB(a, b)`.** Moves member `a` to position `b` by exchanging records two places apart (rows alternate by index parity) plus one neighbour exchange when the parities differ. `LAB_0FDA(x, y)` swaps the 432-byte record, the 44-byte combat struct and the two word tables at `-15330` / `-15318`.
* **Equip `LAB_0FC4`** is only a screen change (game state `0x11`, return `0xd`); the executor already does that. **code**: no rule.
* **Post-combat `LAB_0A03`.** Sorts the party ascending by record byte `+417` (condition; exchange sort, records, structs and word tables together), then: every member `>= 2` sets `-18608 = 8` (the party is lost); otherwise any combat struct `+43 == 2` (a successful run) sets `0x17`; both set `-15130 = 1`.

### 10.3 The world clock, hunger, camp (**harness**)
* **`tickMember(i, hpDie, stamMult, dt, spFlag)`** (`LAB_07FA`): skipped at condition `>= 3`. `HP += Random(hpDie) + regen(+418)*dt - poison(+419)*dt - disease(+420)*dt`, capped at max (`+26`); `HP <= 0` kills (condition 3, stamina 0, game message). `stamina <= 0` sets the exhaustion counter `+292 = Random(6)+6`. With `stamMult > 0`: `v = max(+30) * stamMult / 100`, stamina `+= Random(v/2) + v/2 + 1`, capped. The ten status timers `+290..+299` fall by `dt` (255 = permanent, floored at 0). Disease byte `+420` and `+295` clear together when either is 0. With `spFlag`, each of six spell-point pools gains `Random(rate(+284+k) + 1)`, capped at its max.
* **Per step `stepTick`**: the clock `-18302` advances 1. At `clock % 10 == 5` every living member ticks (dt 1, no dice) and the one whose index equals `(clock % 60) / 10` also pays hunger (stamina `-= encumbrance byte(+421) + 1`, floored 0) and regains spell points. No member at condition 0: state 8 (the party is lost). Every member with an exhaustion counter (`+292` or `+293`): the party camps by force (`restParty`); an interrupted camp starts an encounter. Otherwise **`Random(1000) >= 995` (0.5 percent per step) starts a wandering encounter** (the id from 10.4, `-15100 = 0`, state 10).
* **Camp `restParty`**: up to 8 rest minutes. Each: exhaustion counters set to 10, the clock `+60`, the six party-wide minute timers (`-18138 + 4k`: light and the like; the paired word at `-18136 + 4k` clears at 0 for `k > 0`) fall by 60, every member ticks (dt 6, spell points on, stamina regeneration = record `+423` percent, hit-point die = `+422 + 1` only while "4-minute chunks" owed since the last camp remain: `acc += clock - lastClock`, one chunk per 240 of `acc/60 >= 4`), exhaustion counter re-rolled `Random(5)`, disease `-1`, one random member's counter zeroed; then **`Random(1000) >= 975` (2.5 percent) interrupts the camp** (returns 1). At the end a member above 3/4 of max stamina loses the exhaustion counter. A key press aborts in the game; the harness holds the key check at "none".

### 10.4 Random encounters (**harness** for the pick, **code** for the trigger)
* **Pick.** `LAB_0732(level)`: `pick = Random(100) >= chance(level)` (byte `block+1334+level`); the group nibble is 4-bit field `level*2 + pick` of the array at `block+1322` (packed little-endian, `getField`). `LAB_072E(group)`: column `Random(100) % 4`, tier by `Random(100)` (`< 74` tier 0, `< 92` tier 1, else 2); monster id = `block[group*12 + column*3 + tier]`. The block is the level table behind `-18462(A4)` (`data-structure.md` already locates these fields). Wandering encounters write the id to the word the pointer at `-18306(A4)` names, with `-15100 = 0` (not scripted).
* **Scripted spots (code).** At level load (`LAB_073F`, `CODE+0x103e8`) the bit-map at `-18018(A4)` is cleared and each of five per-level spots (3-bit x/y fields at block `+1274` / `+1298`) arms a region by flood fill (`LAB_0735`, over open edges, `CODE+0x101ca`). After a step (`LAB_08A7`, `CODE+0x13c54`) the cell's bit starting an encounter uses the same pick with `-15100 = 1` (scripted). **Resolved in pass 6 (section 11.2, harness):** the clear at `CODE+0x13ca4` is an entry action; the bit test at `0x13ce8` repeats in the exploration loop after every move.

### 10.5 Chest disarm (**harness** for the decision)
The player names the trap among a menu of 16 (`LAB_1C5B`, the menu is UI); a wrong name springs it. Otherwise chance `= level(+36) + (+323)/2 + (+304)/2 - 2*dungeon level`, `+ (+304)*3` for class 3 (trains skill 15 x3) or `+ (+304)*2` for classes 4, 6, 13 (trains skill 15 x2), clamped 5..95. `Random(100)`: below the chance, disarmed; above `100 - (100 - chance)/3`, the trap goes off; between, nothing (retry). **Open:** the trap effect on opening (`LAB_1D0D`) and the trap types' effects (names in section 4), inspect.

### 10.6 Corrections (2026-11-25)
> **Correction (2026-11-25):** section 9.4 said message 3512 ("CALLS FOR HELP!", `CODE+0x19542`) was a monster **call-for-help action**. It is not. It is the banner `LAB_0AB5` (`CODE+0x1934a`) prints when a fight starts with more than one group and the return state `-18608` is `0x12` (a maze-launched encounter): "<first group> CALLS FOR HELP!" announces the companion groups, which `LAB_0A31`'s companion chain (section 9.2, **harness**) already creates. No separate monster AI exists there; the call also sets presentation flags `-10862 = (state != 0x12)`, `-10840 = (state == 0x12)`. **code**.
> **Correction (2026-11-25):** group trailer byte `+412` (called the "engaged flag" in section 9.2 and `encounter.ts`) is an **identified flag**: every consumer (`CODE+0x1999a`, `0x1ad02`, `0x21c34`, `0x173fe`, `0x197ce`) uses it as `record + (flag << 5) + (count == 1 ? 0 : 16)`, the name string to display (unidentified vs real, singular vs plural). `LAB_09D0` is therefore the party's **monster-identification check**; groups it leaves at 0 still fight. The simulator's `evaded` field is that set. The arithmetic stays **harness**.
> **Correction (2026-11-25):** member byte `+0x2b` (section 7.1 "surprise flag"): the same byte is the hide / run / blink state used by the executor (`+43`: 1 hidden, 2 fled, 3 blinked) and the attack resolver's "surprise" bonus is the **hidden attacker** bonus (value 1 is consumed to `0xff` by the attack and restored to 1 afterwards, `CODE+0x208c2`, `0x20a72`). No party-surprised / monsters-surprised roll was found at encounter start; none exists in `LAB_0A31`, `LAB_09D0` or `LAB_0AB5` (**code**, absence argued from those three routines). `hasFled()` is now the harness-verified `postCombat`.
> **Correction (2026-11-25):** section 8.2 listed "hide, run, swap, equip, use item" as not ported: hide and run were ported in pass 4, and use item and swap now are; equip is a screen change.

### 10.7 Morale, flee, loot (**open**)
No HP-based monster morale or flee exists in the harnessed planner (`LAB_0C63`/`0C96`), executor (`LAB_0FF9`) or round driver (`LAB_102D`); monsters leave only by death, by the mist transformation (record `+220` bit 2 against a statused target, message 3218) and by the status effects. **Established absent in pass 6 by a writer census (section 11.3); loot is harness-verified (11.4).**

### 10.8 Not done
* Searching, thief skills (inspect, pick locks, find traps), per-turn status effects beyond `tickMember`, cloud decay on the map, doors and traps beyond movement (TODO `w6-world-rules`).
* The hand-written non-affine spell cases in `spells.ts` remain code, not exported tables (superseded: all are data since 12.6) (`rules-tables.ts` exports the affine recipes only).
* (Pass 6: the scripted-spot trigger and the zone code are done, section 11.)

### 10.9 Rerun
`tools/wizardry6/oracle/combat4.py <useitem|swap|postcombat|tick|rest|steptick|encpick|disarm> out.json --n N --seed S`, then the tests with `W6_USEITEM_VECTORS`, `W6_SWAP_VECTORS`, `W6_POSTCOMBAT_VECTORS`, `W6_TICK_VECTORS`, `W6_REST_VECTORS`, `W6_STEPTICK_VECTORS`, `W6_ENCPICK_VECTORS`, `W6_DISARM_VECTORS`. Use item needs the scenario file (read through the game's `ReadSection` by the harness).

## 11. Pass 6 (2026-11-25): the scripted trigger, absence of morale and surprise, the end of a fight, loot, the world remainder

> ### W6 rules status (pass 6): see the block at the top of section 10. This section adds what pass 6 verified or established.

Method as passes 2-5 (`oracle/combat5.py`, same footprint rule: the port throws on a read outside what the game read; every group has null controls). `-18330(A4)` is the **region** (a 0-based 8 x 8 window, 12 per level) inside the loaded level `-18340(A4)`; `-18334` / `-18332` are the party x / y inside the region. Earlier sections called `-18330` the level.

### 11.1 Status

| System | Code | Grade | Vectors generated (0 mismatches) | Committed subset |
|---|---|---|---|---|
| Region set / clear flood `LAB_0735` (`CODE+0x101ca`) | `scripted.ts` `setRegion` | **harness** | 300 | `region-vectors.json` (40) |
| Exploration entry `LAB_08A7` (`CODE+0x13c54`..`0x13d26`) | `exploreEntry` | **harness** | 300 | `entry-vectors.json` (40) |
| Per-move scripted test `LAB_08AA` (`CODE+0x13cc4`) | `scriptedTest` | **harness** | 300 | `loop-vectors.json` (40) |
| Entity kind 4 `LAB_062F` (`CODE+0xcf1c`) | `entityKind4` | **harness** | 300 | `kind4-vectors.json` (40) |
| Entity kind 5, inline in `LAB_06B6` (`CODE+0xea30`) | `entityKind5` | **harness** | 300 | `kind5-vectors.json` (40) |
| Zone indicator after `LAB_08BD` (`CODE+0x13f1c`..`0x13fde`) | `zoneIndicator` | **harness** | 300 | `zone-vectors.json` (40) |
| Member upkeep `LAB_09BA` (`CODE+0x1693e`) | `endcombat.ts` `memberUpkeep` | **harness** | 300 | `upkeep-vectors.json` (40) |
| Group compaction `LAB_09C8` (`CODE+0x16be2`) | `compactGroup` | **harness** | 300 | `compact-vectors.json` (16) |
| Buff and cloud decay `LAB_0AA2` (`CODE+0x19144`) | `decayBuffs` | **harness** | 300 | `decay-vectors.json` (20) |
| Record write-back `LAB_0A02` (`CODE+0x1775e`) | `writeBack` | **harness** | 300 | `writeback-vectors.json` (20) |
| Post-combat `LAB_0A03` with the real `LAB_09BA` / `LAB_0A02` | `postCombatFull` | **harness** | 300 | `postfull-vectors.json` (10) |
| Victory XP split `LAB_1D9A` (`CODE+0x5031a`) | `xpSplit` | **harness** | 300 (vectors with nobody living are skipped: the game divides by zero) | `xpsplit-vectors.json` (30) |
| Treasure roll `LAB_1D76` from `CODE+0x4fe28` | `lootRoll` | **harness** | 300 | `loot-vectors.json` (40) |
| Spell dispatcher after moving the hand cases into `spell-cases.json` | `spells.ts` | **harness** | 1,500 fresh + the committed set | `spell-vectors.json` |

Null controls (`scripted.test.ts`, `endcombat.test.ts`, `spell-tables.test.ts`): clearing with the wrong value or the wrong cell; testing the spot before the clear; ignoring the 0x17 skip; another generator state; forcing the group pick for entity kind 4; a wrong cursor; another map number; no poison; keeping the dead; a flat buff decay; another member; the wrong divisor; an inverted treasure percentage. Each fails as it should. The simulator has `CombatWorld.finishFight` (`finish-sim.test.ts`) composing the end-of-fight pieces on a won fight.

### 11.2 The scripted-spot trigger (**harness**) - resolves `w6-encounter-trigger`
The region clear at `CODE+0x13ca4` does precede the armed-bit test, and that is the design. The state machine runs `LAB_0722` for the states 5, 6 and 0x17 (switch table at `CODE+0x1528`). `LAB_08A7` is the **whole exploration routine**, not a post-step hook: its first half (`CODE+0x13c54..0x13cc2`) runs once on entry, then a loop starts at `LAB_08AA` (`CODE+0x13cc4`), and every movement or turn command branches to `LAB_08CD`, which jumps back to `LAB_08AA` while the state is still 5 (`CODE+0x14292`). So:
* **Entry** (arrival on a level, return from a fight, a spell, a menu): raise `-18148` to the region's first entity index (`block B + 1728 + region`); unless the return state `-18608` is 0x17, `LAB_0735(region, x, y, 0)` clears the bit of the party's region and erases every scripted spot (block `+1274` / `+1298`, five 3-bit x/y fields per region) on the cell; redraw; set `-18608 = -18610 = 5`.
* **Per move** (`LAB_08AA`..`LAB_08AB`, no clear): bit `region*64 + y*8 + x` of the bit-map at `-18018(A4)` (96 bytes). Set: pick `group = encounterGroup(region)`, `id = encounterMonster(group)` (`randenc.ts`), store `id` through the pointer at `-18306(A4)` (which is `-15102(A4)`, the encounter id word), `-15100 = 1` (scripted), `-15128 = 0`, state 10.
* The bits are armed at level load (`LAB_073F`, `CODE+0x103e8`): bit-map zeroed, then `LAB_0735(region, x, y, 1)` for each spot with `x + y > 0`, flooding over open edges (the 2-bit edge fields at block `+96` and `+288`: field 0 = open; recursion south / east / north / west, bounded by 8). A scripted fight fires once: after it, the next entry clears the region and its spots.
* **Why 0x17 matters:** return state 0x17 is a successful flee (`LAB_0A03` sets it; the retreat `LAB_08E4` walks the party back along its path). The entry then skips the clear so the retreating party does not erase the region it fled from, and the per-move test can fire again. In all other states a region's bits survive only until the next entry; the harness shows: entry fires only from 0x17 or never at the entry itself (the bit is cleared first), while the loop test fires from any state.
* The earlier reading "after a step `LAB_08A7` ..." was imprecise: the clear is an *entry* action.
**Encounter id sources (code, kinds 4 and 5 harness):** a wandering encounter (0.5 percent per step, camp interruptions) uses the random pick (10.4). A scripted spot uses the same pick with the scripted flag. **Entity kinds 4 and 5** (the arrival dispatcher `LAB_06B6`, jump table `CODE+0xeafc`; kind = byte `+864` of the level block, cursor `-18148` = entity index) carry the id in their **operand byte** (`B + 1584 + index`, `B` = `-18458(A4)`): kind 4 (`LAB_062F`) uses it as a monster id, or as a group for the random pick when bit 3 of the entity word `B + 576 + 2*index` is set; it shows message `(word >> 4) & 3`, sets `-15100 = 1`, `-15128 = 1` (no fleeing), state 10 and advances the cursor. Kind 5 writes the operand to the same word, sets `-15100 = 1`, state 0x12 and advances the cursor; state 0x12 is the NPC module, which reads the word as the NPC's index (scenario section 5), not a monster id (**correction, pass 17, section 22**). Others that set `-15102`: the NPC module's fight exits (byte `-8824(A4)` = NPC record `+134`, the NPC's monster; state 10, return state 0x12): the script processor's attack case (`CODE+0x422a6`) and the FIGHT option (`CODE+0x47594`). The third site `0x476f6` is in dead code (22.4) and never runs. The "map-script operand" of the old TODO is this operand byte.

> **Correction to the engine (2026-12-24, code):** `LAB_062F` calls the mark routine `LAB_05CD((word >> 4) & 3)` itself (`CODE+0xcfb4`), before it moves the cursor on.
> The harness stubs that call and the port only logs it, and the engine did not make it, so every set-piece fight came again on each visit. The engine now calls
> `markFired` there (test: `remake/longplay.test.ts`). Bits 4-5 are the mark mode, not a message number.


### 11.3 Monster morale, flee and surprise: established absent (**code**, whole-code census)
Done as a census of every writer of the relevant bytes in `Bane.asm` (grep of the displacement forms plus the block copies) rather than a search by name. Findings:
* **Member state byte `+34`** (0 ok, 1-2 impaired, 3 dead): writers are `CODE+0x16a46` (death in the upkeep `LAB_09BA`), `0x22dc6` (kill cleanup), `0x230d8` (SetStatus with its argument), `0x28d32` (the executor's **mist transformation**: a monster whose record `+220` bit 2 is set that acts against a statused target removes *itself* afterwards, state 3 and its formation cell freed; the one way a monster leaves without being killed, already in 10.7) and the party-record load `0x164c4` (record `+417` to the member); every other write is a 44-byte block copy (compaction, swap). There is **no fled state**.
* **Hide / run byte `+43`** (1 hidden, 2 fled, 3 blinked): set at `0x28418` (hide), `0x2857c` (run), `0x28b84` and `0x2978a` (blink); consumed and restored by the resolver (`0x208c2`, `0x20a72`, `0x20b84`); cleared at `0x16bd6`, `0x2980c`, `0x2988a`. Hide and run are executor actions 6 and 7 (`A[30]`); the only writers of `A[30]` are the party command code (`0x1dc6a`, `0x1e012` = 7) and the monster planner `LAB_0C63` (`0x1e47e` = 3 spell, `0x1e61a` = 8 breath, and 0 = melee). **Monsters never plan hide or run.**
* **Group count `+413`** (members present): writers are the group build (`0x160d8`), the clears at encounter start and group removal (`0x15e6a`, `0x16f62`), the party count, the summons (`0x24b06`..`0x24b60`, clamped 1..9) and **the compaction `LAB_09C8` (`0x16cd6`), which keeps only members below state 3**. Nothing decrements it for a monster that left alive.
* **Initiative byte `+41`**: writers are the per-fight decay (`0x16bb0`) and two spell engines (`0x24316`, `0x25330`). No surprise write exists; `LAB_0A31`, `LAB_09D0` and `LAB_0AB5` (encounter start) contain no surprise roll (also section 10.6).
* Monster HP (`+2`) is written by the resolver and kill path, the upkeep `LAB_09BA` (regeneration, poison) and healing spells; no routine compares a monster's HP with a fraction of its maximum to change its behaviour.
Conclusion: **the game has no monster flee, morale or surprise rule**; a remake must not invent one. The 100 percent evidence for the compaction and upkeep is the harness in 11.4; the census itself is **code** (static, complete for the displacement forms searched; computed addressing through an index register would not show up, which is why the group-count and state writers were cross-checked through the compaction).

### 11.4 The end of a fight (**harness**)
> **Correction (pass 35):** `LAB_0AB0` runs after every round, not once per fight, so "once per member per fight" below is once per round (section 42). The screens around the split and the roll, and the hand-out, are section 41.

The victory handler `LAB_0AB0` (`CODE+0x192c2`) runs: `LAB_0A03` (party), `LAB_09DC` (monster groups 1..), `LAB_09C8(6)` (allies), `LAB_0AA2` (decay), the death handlers when the party fled or lost (`-15130 = 1`), else state 0xb; the victory screen then runs `LAB_1DA1` (XP split, treasure).
* **Member upkeep `LAB_09BA(group, i, a, b)`, once per member per fight** (party in `LAB_0A03` with `a = record +418`, `b = record +419`; monsters in `LAB_09C8` with `a = monster record +215`, `b = 0`): while the exhaustion counter `+16` is set, stamina regenerates `Random(max*5/100) + 1` (capped); stamina at or below 0 becomes 0 and sets `+16 = Random(6) + 6`; HP changes by `a - b - poison(+35)`, capped at the maximum; at or below 0 the member dies (HP 0, stamina 0, state 3, returns 1). A dead monster frees its formation cell (`+42`: three tables at `-15124`, `-15114`, `-15160`) and, if its record's `+220` bit 0 is set, sets the unique-slain bit `record[+218]` in the array at `-30150(A4)`. Then the ten status counters `+14..+23` fall by one (0xff permanent), poison `+35` clears when counter `+19` is 0, initiative `+41` moves one step to 0, blink `+36` falls, hide state 3 clears. **Monster record `+215` is a per-fight hit point regeneration** (open item `+0xd7` of `monster-stat-block` answered); poison and the party's `+418` / `+419` drains are applied here for a whole fight at once.
* `LAB_0A03` (`postCombatFull`): upkeep for every member below state 3, the death handler `LAB_0A1E` for those that died (UI, recorded), write-back `LAB_0A02` for all, then the sort and the wiped (8) / fled (0x17) decision of 10.2. A poison death after the last blow can therefore wipe the party.
* `LAB_09C8` (`compactGroup`): upkeep of every member below 3, then the survivors are packed to the front in order and `+413` is the new count.
* `LAB_0AA2` (`decayBuffs`): group trailer `+396..+401` lose `max(1, v / d)` with `d` = 10, 10, 12, 12, 20 and a flat 1; `+402..+405` (clouds) lose 1; `-18120` follows the party's `+400` while `-18122 > 0`.
* `LAB_0A02`: HP `+2` to record `+24`, stamina `+6` to `+28`, state `+34` to `+417`, counters `+14..+23` to `+290..+299`, poison `+35` to `+420`.
* **XP split `LAB_1D9A`:** pool `-15300` divided (signed 32-bit) by the number of members with `+417 == 0`; each gets it added at `+12`. No living member divides by zero (not reached in play after the wipe check, except an all-impaired party: unverified).
* **Treasure roll `LAB_1D76`:** after the chest pre-step `LAB_1D5C` (UI), the record (`ReadSection(7, id)`, 40 bytes: six `{A u16, B u16, type u8, pct u8}`) is rolled per entry with `Random(100) < pct`: type 1 gold `Random(A - B) + B`, type 2 item `A + Random(B)` (kept when > 0), type 4 bonus XP `A * B`, anything else nothing. Nobody living: state 8. Gold is divided among the living (signed); each listed item reads its record (`ReadSection(1)`): kinds the table at `-31716(A4)` marks 1 roll `base + count` dice of `sides` (bytes `+20..+23`) for a quantity, else 1; per item `-8674` quantity, `-3112` quantity times the record word `+30` (weight in tenths; earlier called value), `-8464` record byte `+61`, `-3100` record bit 1 of `+59`; the living gain the bonus XP at `+12` and the gold share at `+20`. The loot-divvy screen `LAB_1D2D` (giving items to characters) is section 41.2.
* **Not ported:** `LAB_09DC`'s second half (moving later groups down when a group empties, and the formation-cell values 0x0b / 0x0c that become 3 / 4 and set `-15154` / `-15152`: the mist transformation bookkeeping, **code**), and `LAB_1DA4`, the chest variant of the treasure routine (return state 0x15, raises `-18148`).

### 11.5 World rules, what is read and what is open
* **Zone indicator (harness):** on level 5, and level 12 above region 8, a set bit at the party's cell in the zone bit array (block `+1082`) shows message 2023 and sets `-10894 = 1`; on level 8 with `-18136 = 1` (flying, set by the water-crossing state) message 2054; otherwise the flag clears. The bit-map clear and flood is 11.2.
* **Chest menu (code):** `CODE+0x4fb10` (open), `0x4fb60` (inspect: trap id `-3236(A4)` shown through `LAB_1D56`, then `LAB_1C4B`), `0x4fbc4` (disarm; decision in 10.5), `0x4fd08` (cast a spell: `LAB_1D0D`). `-3132 = 1` after a spell means opened, `-1` means the trap fired.
* **Correction (pass 6): `LAB_1D0D` (`CODE+0x4e870`) is not a trap effect.** It is the out-of-combat cast: the chosen spell (`LAB_1CCB`) costs the caster `spPerPower * power` of the pool at record `+40+4*realm`, runs the effect through `LAB_1C80`, then charges stamina `Random(power) + spellLevel + power` (an exhaustion counter `+292 = Random(6) + 6` when it falls below 0). It repeats the cast gate's cost rules.
* **Chest trap effects (code, `LAB_1C0D` at `CODE+0x4ba56`, called with the trap id from `-3236(A4)` and the opener):** 15 types, each an animation id (`LAB_1C0B`) and presentation helpers `LAB_1BFC(member, dice, sides)` (damage), `LAB_1C02(member, msg, ...)` (status application with percentages 50 / 10 / 10), `LAB_1BF8(member, msg, kind, n)` (instant condition). By id: 1 every member takes `(level + 1)d8`; 2 paralysis gas (message 5253) on all; 3 and 9 nothing (alarm-class); 4 poison needle on the opener (1d6 and POISONED); 5 a per-member crossbow: blinding and damage; 6 weakness (a strength point lost, 75 + record `+x` percent); 7 no effect beyond the animation; 8 vitality or hit point loss `Random(4) + 1`; 10 petrification of all (message 5263); 11 animation only; 12 the phantasmal hand: one random member beaten for `(level + 1)d8` twice, a choke message; 13 every member `(level + 1)d8` and nauseated (5275); 14 `(level + 1)d10` to all; 15 everyone slain (message 5260, kind 3). This was a **code** catalogue; **harness-verified in pass 7 with corrections: see 12.2** (several lines above are superseded).
* **Open, with the smallest next step:** (thief skills and pick locks: **done in pass 7, 12.3**); the 19 other entity kinds of `LAB_06B6` (kinds 1, 2, 3 teleport / stairs / messages: `LAB_05D4`, `LAB_05BB`, `LAB_05DA`; kind 6 `LAB_05EA`...) - each is a mid-function harness like kind 4; cloud decay on the map (no routine found: the clouds the game decays are the group clouds of 11.4); per-turn status effects other than the ones in the upkeep and `tickMember` (none found beyond them).

### 11.6 Spell tables
The hand-written cases of the dispatcher that only write state are now data: `tools/wizardry6/spell-cases.json` (ordered operations per spell id; the same file `spells.ts` interprets), exported in `rules-tables.json` as `spellDirectCases` next to `spellEffectRecipes`. 28 ids are table data (3, 7, 10, 14, 15, 16, 21, 23, 25, 30, 31, 37, 38, 41, 43, 49, 51, 53, 57, 64, 67, 68, 70, 72, 75, 80, 81 plus the recipe spells); eight remain code because they depend on engine results or several unrelated writes (26 poison and disease, 28 dispel clouds, 29, 44, 54, 69, 74, 79). `spell-tables.test.ts` pins that every id is a recipe, a data case, a summon, a no-effect id or one of the eight.

### 11.7 Corrections
> **Correction (2026-11-25, pass 6):** `LAB_09BA` is **not** a portrait redraw (section 10.2/`itemuse.ts` comments, pass 5). It is the per-member upkeep (11.4). Pass 5's `postCombat` harness stubbed it with return 0, so the poison-death branch of `LAB_0A03` was never exercised; `postCombatFull` runs it for real. The pass-5 `postCombat` and its vectors stay as the stubbed variant.
> **Correction (2026-11-25, pass 6):** the 10.4 remark that `LAB_08A7` runs "after a step" and that the clear "precedes" the test as an unresolved ordering was wrong: the clear is an entry action and the test is repeated in a loop (11.2). `-18330(A4)` is the region, not the level.
> **Correction (2026-11-25, pass 6):** `LAB_1D0D` is the out-of-combat cast, not the chest trap effect (11.5); the trap effects are `LAB_1C0D`.
> **Correction (2026-11-25, pass 6):** section 10.7 said monster morale and flee were "not proven absent in the 80 KB of code": 11.3 now establishes it by writer census.

### 11.8 Rerun
`tools/wizardry6/oracle/combat5.py <region|entry|loop|kind4|kind5|zone|upkeep|compact|decay|writeback|xpsplit|loot|postfull> out.json --n N --seed S`, then the tests with `W6_REGION_VECTORS`, `W6_ENTRY_VECTORS`, `W6_LOOP_VECTORS`, `W6_KIND4_VECTORS`, `W6_KIND5_VECTORS`, `W6_ZONE_VECTORS`, `W6_UPKEEP_VECTORS`, `W6_COMPACT_VECTORS`, `W6_DECAY_VECTORS`, `W6_WRITEBACK_VECTORS`, `W6_XPSPLIT_VECTORS`, `W6_LOOT_VECTORS`, `W6_POSTFULL_VECTORS`. The loot maker reads the scenario file through the game's own `ReadSection`.

## 12. Pass 7 (2026-11-26): chest traps and the remaining world rules

Method as passes 2-6 (`oracle/combat6.py`, same footprint rule: the TypeScript port throws on a read outside what the game read, writes, logged presentation calls in order and the generator state are diffed, every group has null controls). Large vector sets go to the scratchpad / `W6_*_VECTORS`, committed subsets stay below 100 KB per file.

### 12.1 Status

| System | Code | Grade | Vectors generated (0 mismatches) | Committed subset |
|---|---|---|---|---|
| Chest trap effects `LAB_1C0D` (`CODE+0x4ba56`), all 15 ids, the no-trap id and ids past the table | `traps.ts` `chestTrap` | **harness** | 1,500 | `trap-vectors.json` (90) |
| Member damage `LAB_1BFC` (`CODE+0x4b760`) | `damageMember` | **harness** | 1,500 | `dmg-vectors.json` (30) |
| Status counter application `LAB_1C02` (`CODE+0x4b88a`) | `applyStatus` | **harness** | 1,500 | `status-vectors.json` (40) |
| Instant condition / death `LAB_1BF8` (`CODE+0x4b66a`) | `instantCond` | **harness** | 1,500 | `cond-vectors.json` (30) |
| Trap picker `LAB_1C31` (`CODE+0x4c2f0`) | `pickTrap` | **harness** | 1,500 | `pick-vectors.json` (30) |
| Chest inspect `LAB_1C4B` + letter game `LAB_1C36` (`CODE+0x4c5e8` / `0x4c372`), strlen and strchr running for real | `thief.ts` `inspectChest` | **harness** | 1,500 | `inspect-vectors.json` (50) |
| Can-act test `LAB_1D56` (`CODE+0x4f7aa`) | `canAct` | **harness** | 1,500 | `canact-vectors.json` (30) |
| Pick-lock tumbler game `LAB_06F9` (`CODE+0xf63a`) with the real unlock `LAB_06DB`, jam `LAB_06DA`, field clear `LAB_06C4` and training; key / timer polls scripted | `pickLock`, `unlockEntity`, `jamEntity` | **harness** | 1,500 | `picklock-vectors.json` (60) |
| Thief-skill training `LAB_0584` (`CODE+0xb348`) | `trainSkill` | **harness** | 1,500 | `train-vectors.json` (80) |
| Entity dispatcher `LAB_06B6` (`CODE+0xe9be`), 25-kind table, all handlers stubbed and logged, `FindEntitySlot` (jt -32382) and TestBit real | `entities.ts` `dispatchEntities`, `findEntity` | **harness** | 1,500 | `dispatch-vectors.json` (60) |
| Entity kind 3 `LAB_05DA` (`CODE+0xbe60`) | `entityKind3` | **harness** | 1,500 | `k3-vectors.json` (40) |
| Entity kind 16 `LAB_062B` (`CODE+0xce4a`) | `entityKind16` | **harness** | 1,500 | `k16-vectors.json` (40) |
| Entity kind 6 `LAB_0685` (`CODE+0xdf76`) with trigger flip `LAB_066D` | `entityKind6`, `flipTriggers` | **harness** | 1,500 | `k6-vectors.json` (40), `trig-vectors.json` (40) |
| Mark fired `LAB_05CD` (`CODE+0xbc34`) | `markFired` | **harness** | 1,500 | `mark-vectors.json` (40) |

### 12.2 Chest traps (**harness**) - resolves the "code catalogue" of 11.5
`LAB_1C0D(trap, who)` is called from the chest menu (open `CODE+0x4fb50`, spell-open `0x4fca6`, `0x4fd8a`) with the trap id `-3236(A4)` and the opener (`who`). It runs the real helpers; only messages, portrait redraws, the delay and the window calls are stubbed (recorded). Ids at or beyond 16, or negative, do nothing after the window set-up; id 0 shows message `0x146c` (no trap). Damage dice are `count` d `sides` with `level` = `-18340(A4)`, applied to every member `i < -15306(A4)`.

| Id | Effect (all numbers from the harness-verified code) |
|---|---|
| 1 | every member `(level+1)d8` damage |
| 2 | every member: status counter 3 (`+293`), duration `50 + 10d10`, resist byte index 10 |
| 3, 9 | animation only (alarm class) |
| 4 | the opener: `1d6` damage, then counter 5 (`+295`, poison) with duration `50 + (level+2)d10` and **poison level byte `+420` = level + 2**, no resist roll |
| 5 | per member: skipped when `Random(100) <= byte(+340)`; else `Random(6)`: 0 damage `(level+1)d8`, 1 counter 4 (resist 2), 2 counter 2 (resist 9), 3 counter 3 (resist 4), 4 condition 3 (death), resist `+349`, 5 condition 2, resist `+349` |
| 6 | per member: counter 9 (resist 11, `50 + 10d10`), then one stat point is lost from attribute `+300`, or failing that from `+303`, when `Random(100) > byte(+349) + 75`, the attribute is above 3 and the member is not dead (a failed first test falls to the second attribute) |
| 7, 11 | animation only |
| 8 | per living member, when `Random(100) > byte(+349) + 50`: maximum HP `-(Random(4)+1)` (minimum 1, current HP capped to it) |
| 10 | every member: condition 2, resist `+349` |
| 12 | a random living member (redraws until `+417 < 3`; the game would loop forever if the whole party is dead): `(level+1)d8`; then, if still alive and `Random(21) > byte(+307)`, `(level+1)*2 d8` more and, on a second `Random(21) > byte(+307)`, condition 3 |
| 13 | every member `(level+1)d8` then counter 8 (resist 5) |
| 14 | every member `(level+1)d10` |
| 15 | every member condition 3 (death), resist `+349` |

**Helpers.** `LAB_1BFC` rolls `count`d`sides` (`Random(sides)+1` each, bytes; **it leaves the packed {base, count, sides} at `-30330(A4)`**, a scratch the status and damage code both write), returns for 0 damage or a dead member (`+417 >= 3`), caps damage at current HP, subtracts, and at 0 HP or less runs `LAB_1BF8(who, msg, 0, 3)`. `LAB_1BF8(who, msg, resist, kind)`: a non-zero `resist` is an index into the byte array at `+338`: `Random(100) <= byte` saves; a condition already at or above `kind` (`+417`, unsigned) is left; else `+417 = kind`; kind 3 or more zeroes HP `+24` and stamina `+28`. `LAB_1C02(who, msg, resist, counter, p16, p18, p20)`: members with `+417 >= 2` are skipped; the duration `p20 + p16 d p18` is rolled **before** the resist test; `p20 == 0xff` sets the counter `+290 + counter` to 0xff (permanent), otherwise the counter is raised by the duration but capped at 250 (the cap arithmetic is on the word, so a negative duration wraps); counter 5 also writes the poison level `+420 = p16`.

**Trap picker `LAB_1C31(chest)`** (called from `LAB_1D5C` before the treasure roll): `-3236 = 0`; `need = Random(100) + 1`; the id advances 1..15 then wraps to 0 (a lap, at most 100) and each id whose bit is set in the 16-bit mask at chest record `+36` (TestBit) takes one off `need`; the id when `need` reaches 0 is the trap. A chest whose mask is empty leaves id 15 / 0 after 100 laps. The text for the chosen id is message `0x14b4 + id`.

> **Correction (2026-11-26, pass 7):** 11.5's "code catalogue" of the trap effects is now harness-verified and several of its details were wrong or vague: trap 4 sets the **poison level** `+420` to level + 2 (not 1d6; the 1d6 is damage); trap 5 is not a "crossbow with blinding" but the six-way roll above (damage, three status counters, death, condition 2); trap 6 reduces attributes `+300` / `+303`, not "weakness at 75 + x percent"; trap 8 reduces **maximum HP** (not vitality); trap 10 is condition 2 on all (the message called it petrification), trap 15 condition 3; ids 3, 7, 9, 11 are animations only.

### 12.3 Thief skills at the chest and the lock (**harness**)
**Inspect does not show the trap id.** `LAB_1C4B(window, who)` works out two numbers and runs the letter game `LAB_1C36` on the trap's **name text** (`-3214(A4)`, loaded by the trap picker): `steps = min(level/5, 6)`, `skill` = SKULDUGGERY (`+323`), `dl` = dungeon level `-18340`. Thieves (class 3): `attempts = skill/10 + steps - dl + 5`, `p = skill/2 + steps + 50 - 2*dl`; classes 4, 6, 13: `attempts = skill/10 + steps - dl + 3`, `p = skill/2 + steps + 35 - 3*dl/2`; everyone else `+1` and `skill/2 + steps + 15 - dl`; then `attempts >= 1`, `5 <= p <= 95`. The game: first every letter already shown (`-3194` bytes, count `-3134`, flag words `-3174`; unflagged ones only) spends an attempt with `Random(100) > 50` and then `Random(100) < p` to confirm it (found in the name: flagged, its slot in the name marked `$`; not found: the letter becomes `*`). Attempts left then each reveal a new letter with `Random(100) < p` (a random unmarked letter of the name, flagged, up to 18) or else, one time in two, add a wrong random letter `A`..`Z` (unflagged). Printing uses colour 6 for confirmed, 12 for unconfirmed letters. Nothing here changes the trap itself; the player learns the name by guessing. The text is retail data and is not committed: the vectors use synthetic names. `LAB_1D56(who)` (can this member act?): `+417 == 0` and the counters `+292`, `+293` both 0, else a refusal sound.

**Pick locks is the tumbler game `LAB_06F9(who, entity)`** (called when the party tries a locked entity; the unlock `LAB_06DB` at `CODE+0xf04c` that `w6-move-runtime-state` listed is its success path). Tumblers `min(d/3 + 1, 6)` with `d` the low 5 bits of the entity's operand byte (`B + 1584 + idx`); `chance = min(level + SKULDUGGERY, 95)`. **Every round re-rolls every tumbler** (`Random(chance)` each; it fails when `<= ` its threshold word `-10916(A4)[i]`, normally 0) while the screen shows them; the player stops it with CR (or the timer poll fires) and **only the last round counts**: the result is 0 (all tumblers held: opened), 1 (some failed) or 2 (some failed and the lock was jammed, field value 2, when the round started: that also forces tumbler `(x + y) mod count` to a threshold of 100 so a jammed lock can never open). Opened: `LAB_06DB` clears the two-bit lock field of the facing in the entity word (`B + 576 + 2*idx`, bit position `2*facing`, big-endian) and the marker word `-18146 + 2*facing`; then classes 3, 6, 13 train skill 15 with amount 4. Failed: classes 3, 6, 13 train with amount 1 (result 1 only), then `Random(3) == 0` jams the lock (`LAB_06DA`: the field becomes 2). The message shown is `0x841 + result`. The key and timer polls are the game's input layer; the harness scripts them (round count, CR or timer exit) and the port takes them as an interface.

**`LAB_0584(who, skill, amount)` thief-skill training:** a skill below 100 gains 1 when `Random(skill) - level*amount <= 0` (a signed word). This is not the combat `SkillUse` rule of 7.3.

### 12.4 The entity kinds of `LAB_06B6` (**harness** for the dispatcher and kinds 1 to 7 and 16; the rest **code**)
**Layout** (level block `B` = `-18458(A4)`): 144 slots, word `+0` (message id / teleport sub-type), word `+288`, word `+576` (packed parameters), kind byte `+864` (0 = empty), x `+1008`, y `+1152`, region `+1296`, operand byte `+1584`, trigger-flag bit index `+1440`. `LAB_06B6` sets `-18312 = -1` and `-10920 = 0`, then loops: `FindEntitySlot` (x, y, region, from `-18148`) returns the first slot at or after the cursor with the party's x, y and region, a kind, and **no fired bit** in the transient table (`-18290 + level*10`, bit = byte `+1440`); the scan stops at the first slot of another region (slots are stored sorted by region). No slot: if `-10920 == 1` a redraw, and return. Else `-10918 = 1`, the kind byte selects the handler, and after it: if the game state `-18610` is not 5 the dispatcher returns (a handler that starts an encounter or event ends the scan); otherwise the cursor advances when `-10918` is still 1 (handlers clear it to rescan the same slot after moving the party).

**Kind table (jump table `CODE+0xeafc`, 25 kinds)**, derived and harness-verified through the dispatcher (stubs logged): 1 teleport `LAB_05D4` (parity-verified earlier, 770 cells) | 2 message `LAB_05BB`, only while `-10896` is set | 3 `LAB_05DA` | 4 scripted encounter `LAB_062F` (11.2) | 5 scripted encounter, inline (11.2) | 6 `LAB_0685` | 7 door state `LAB_05EA` | 8 inline: message box `LAB_05B1(word, 0)` when word `+0` is positive, else `LAB_05E0` | 9 `LAB_061D` | 10 `LAB_05F1` | 11 `LAB_05F6` | 12 `LAB_0674` | 13 `LAB_068C` | 14, 15, 19, 20: **nothing** | 16 `LAB_062B` | 17 `LAB_05EF` and 18 `LAB_05D9`: **empty routines** | 21 `LAB_0643` | 22 `LAB_0664` | 23 `LAB_066A` | 24 `LAB_0695` | 25 `LAB_069B`. Kind 0 and kinds 26+ do nothing.

**Ported and verified:** *Kind 3*: if bit 14 of word `+576` is set the stored direction (bits 12-13) is written to `-18312` and the entity acts only when the party faces it (`-18328`); then the message box when word `+0` is positive; unless bit 8 is set, `-15296` takes the operand byte and the state becomes `0x15` (an event / shop state). *Kind 16*: the same gate with bits 6 and 4-5; bit 3 set ends the scan with state 9; else the message box with bit 2 as its flag, then `markFired(bits 0-1)`. *Kind 6* (a **key-item switch**): any party member carrying, in an item slot whose byte `+7` has bit 0 set, the item id held in word `+0` makes it flip the two trigger flags (word `+288`, operand byte) one way (`LAB_066D`: with the flag 0 the first is cleared and the second set, else the reverse, in both the transient and persistent tables), and only then `markFired(bits 0-1)`. `markFired(mode)` (`LAB_05CD`): mode 1 or more sets the entity's flag bit in the transient table, mode 2 or more in the persistent table too.
**Superseded by section 20 (pass 15) and, for kinds 12 and 13, section 44**; section 20 ports kinds 2, 8, 9, 10, 11, 21-25 and corrects kind 2 (a pusher) and state 0x15 (the treasure step). Original notes: **Not ported (smallest next steps):** 8's `LAB_05E0` (an ambush / random check using `-18130`, `-18128`: reads, per member, skill bytes and `Random(level*10+110)`), 2's `LAB_05BB` (a second message form), 7's door state beyond what `movement.ts` models (parity-verified), 9 `LAB_061D` (a pit / hazard with per-member saves: calls `LAB_060E`, `LAB_060A`, `LAB_0614` presentation + effect routines), 10 `LAB_05F1` (404 bytes, per-level flag arrays), 11 `LAB_05F6`, 12 `LAB_0674` (a code-entry puzzle driven by the menu choice routine `LAB_07D2`), 13 `LAB_068C` (a text riddle: compares the typed answer with message text, retail data), 21 to 25 (shop / healing fountain / party-wide effects: `LAB_069B` heals, drains and cures every member by a table of effect bits, with a member-pick menu `LAB_0768`). All are interleaved with window and text-entry loops that run until `-22718(A4)` (a text-exhausted flag) and need the message text for their result; the harness approach (stub the window calls, set `-22718`) applies unchanged, one maker per handler like `kind4` / `k3`.

### 12.5 Victory loot and the group renumbering (**harness**)
> **Correction (pass 35):** the renumbering runs after every round (section 42). `LAB_1D2D` is now harness-verified whole (section 41.2).

* **`LAB_09DC` renumbering** (`endcombat.ts` `renumberGroups`, with `placeFormation` = `LAB_09B5`; 1,000 vectors, 0 mismatches, subset `oracle/renumber-vectors.json`): each group 1.. is compacted (`LAB_09C8`); a non-empty group moves down into the first free slot (416-byte struct and 222-byte monster record copied, members re-placed by `LAB_09B5`, old count cleared); a group that stays has its mist members (cell 0x0b / 0x0c) turned into cells 3 / 4 once each (`-15154` / `-15152` record the group, `-15148` / `-15146` cleared). `-15140` becomes the groups left; none left sets state 0x0f (unless 8) and `-15130 = 1`. **Quirk:** the occupancy table at `-15160` is words indexed `row*10 + col*2`, the two byte tables `row*5 + col`. `LAB_09B5` frees a member's three grid entries and takes its template cell (`-31734 + row*5 + col`, 0xff = none) when free; the front-left cell (row 1, col 0) draws column `Random(2)+1` of row 1 and falls to the other column if taken. Layout/picture callees (`LAB_09AF`, `LAB_0A87`, `LAB_0973`, `LAB_09D7`) are logged; `LAB_09D0` is `evade` (encounter.ts).
* **Loot hand-out** (`divvy.ts`, vectors give 1,500 / listdel 1,500 / chest1da4 1,500, 0 mismatches): `giveItem` = `LAB_1D12` (+`LAB_1D10` weight): stack on a same-id stackable slot with count + quantity <= 250 (searched from the end of the first area, then the second), else a new slot (first area while under 10, then second area slots 10..21), 22 full = -1; the slot word `+2` takes record `+30`, flag byte `+7` takes bits 8/4/16/32/2 of record `+59` into bits 2/3/4/5/6; weight `+32` rebuilt. `removeListEntry` = `LAB_1D2A` shifts the five parallel lists. `chestTreasureStep` = `LAB_1DA4`: with `-15296` not -1 the state becomes 0x15 and `LAB_1D76` runs; cursor `-18148` advances.
* **`LAB_1D2D` itself** is the screen: list drawing, the cursor (`LAB_1B89` input) and a jump table over the five input results; the party cannot leave while an entry has the must-take flag `-3100[i] == 1` (message 0x13f5; `lootBlocksExit`, code). The key-to-cursor mapping is UI and stays **code**; smallest next step: script `LAB_1B89` returns through the `Scripted` retvals class and run the whole screen.

> **Correction (2026-11-26):** the encounter treasure id source (monster record `+162` -> `-15296` at encounter start, then `ReadSection(7, id)`) was a **hyp**; it is now harness-verified by the existing encounter-start vectors (the whole `LAB_0A31` runs for real) plus the consumers in 12.5.

> **Correction (2026-11-26):** the "Not ported" bullet of 11.4 (`LAB_09DC` second half, `LAB_1DA4`) is now ported and harness-verified as above.

### 12.6 The last eight spell code cases are table data (**harness**)
Spells 26, 28, 29, 44, 54, 69, 74, 79 moved from `switch` cases in `spells.ts` into `spell-cases.json` as nine new documented ops (`engineBuffMembers`, `groupSub`, `allGroupsClear`, `blinkCaster`, `mutualDrain`, `chance`, `engineCall`, `hpRatioDamage`, `healCasterFrac`); `spells.ts` now has no per-spell code, only the op interpreter, summons and recipes. Re-verified against the game with 2,500 fresh vectors (`combat3.py spells`, about 30 per spell), 0 mismatches; the committed subset still has 2 per spell. `spell-tables.test.ts` now requires every id to be a recipe, case, summon or no-effect id.

### 12.7 Rerun
`tools/wizardry6/oracle/combat6.py <trap|dmg|status|cond|pick> out.json --n N --seed S`, then `W6_TRAP_VECTORS=... W6_DMG_VECTORS=... W6_STATUS_VECTORS=... W6_COND_VECTORS=... W6_PICK_VECTORS=... npx vitest run tools/wizardry6/__tests__/traps.test.ts`; makers `dispatch|k3|k16|k6|mark|trig` -> `W6_DISPATCH_VECTORS`, `W6_K3_VECTORS`, `W6_K16_VECTORS`, `W6_K6_VECTORS`, `W6_MARK_VECTORS`, `W6_TRIG_VECTORS` with `__tests__/entities.test.ts`; makers `inspect|canact|picklock|train` -> `W6_INSPECT_VECTORS`, `W6_CANACT_VECTORS`, `W6_PICKLOCK_VECTORS`, `W6_TRAIN_VECTORS` with `__tests__/thief.test.ts`.

## 13. Pass 8 (2026-12-14): character creation, the roster file and party formation

Method as passes 2-7, but the unit is a **whole flow**: `tools/wizardry6/oracle/chargen.py` runs `LAB_123C` (`CODE+0x2fb10`, the create-a-character routine the roster menu calls after the name is accepted) from start to finish under Unicorn. Only presentation and OS callees are stubbed: the mouse menu `CODE+0x29e64` (answers from a script and logs what it offered), the command reader `CODE+0x29bfe` (logs the screen and the command), the spell picker `CODE+0x2c574` (logs the candidates, answers an id), the portrait screen's input `CODE+0x2f69a`, the record read/write wrapper `CODE+0x29b72` (logs record, slot and mode), the item-record reader `CODE+0x9fc` (serves a 74-byte record and logs the id) and `fwrite` `CODE+0x5564a` (logs the header bytes). Text output (`jt -32556`) advances the window cursor (the attribute screen waits on it); the karma screen's stop poll (`jt -32604`) is scripted. The random generator, arithmetic, string compares and every record write run for real. The creation tables (below) are instruction immediates and strings inside `CODE`; the harness writes **synthetic** tables over them (and flushes Unicorn's translation cache), so committed vectors hold no retail bytes. With `--retail` the game's own tables and item records are used; those runs go to `oracle/generated/` only.

### 13.1 Status

| System | Code | Grade | Vectors (0 mismatches) | Committed subset |
|---|---|---|---|---|
| Creation `LAB_123C` whole: race menu and `LAB_1188`/`LAB_1155` (raise to the race's letters), gender `LAB_1198`, bonus pool, class gate `LAB_115F`/`LAB_1158`, class raise `LAB_1175`, attributes `LAB_11A2`, finalise `LAB_123A` (`LAB_1203` vitals, `LAB_11FC` skills, `LAB_121B` realms and picks, `LAB_11D8` resists), karma `LAB_11B8`, `LAB_11C0`, portrait `LAB_122E`, items `LAB_11CD`/`LAB_11C1`, skill screen `LAB_10FE`/`LAB_10A1`, spell picks `LAB_1144`, the save question and the PCFILE write | `chargen.ts` `Creation` | **harness** | 500 + 400 synthetic, 300 on the user's own tables (retail, generated/ only) | `chargen-vectors.json` (60: all 14 classes, 11 races, both genders, spells, skills, the fixed pool, a discard) |
| Roster file header, save, delete, free slot `LAB_1245`, name check `LAB_124A` | `pcSave`, `pcDelete`, `pcFreeSlot`, `pcNameTaken` | **harness** for the save (header and record bytes in every saving vector); **code** for delete / free slot / name check | - | - |
| Party add `LAB_0410` (`CODE+0x8410`) and remove `LAB_0413` (`CODE+0x84cc`), position rule `LAB_037C` | `partyAdd`, `partyRemove`, `freePosition` | **harness** (footprint diff, picker / record read / portrait / redraw stubbed) | 200 | `party-vectors.json` (24) |
| Creation tables read from the user's `Bane` | `readChargenTables` (switch tables at the six sites in `CHARGEN_SWITCHES`) | **harness** (the 300 retail runs replay in TypeScript with the tables read from the file) | - | - |

Correction: `CODE+0x2ebb6` and `CODE+0x2ef36`, listed in the 2026-11-23 summary as "per-spell effects", are creation routines: `LAB_11FC` (starting skills) and `LAB_1203` (age, HP, stamina, carrying capacity). This also closes "new-character starting HP / stamina / skills" in section 1 (**harness**).

### 13.2 The flow (**harness**)

1. The record is cleared and the name copied in (the roster menu's name line `LAB_104D` allows 7 characters; the duplicate check `LAB_124A` compares against every roster slot whose flag is non-zero; the slot is the first free one, `LAB_1245`). `-10456(A4)` (cleared by the menu before the call) forces the bonus pool, see 3.
2. **Race** (11 entries, all offered). Each of the eight attributes (`+300..+307`) is raised to the race's letter value minus `'A'` when it is below it.
3. **Gender** (2). Gender 1 moves STR -2, PER +1, KAR +1. Then the **bonus pool** `-10454(A4)` = `Random(6) + 5`, +8 for each of two `Random(20) == 0`; with `-10456 == 1` the pool is a fixed value (the three rolls are still drawn).
4. **Class**: a class is offered when raising each attribute to the class minimum costs no more than the pool (one point per step); one class is also gated on gender 1. The choice raises the attributes and spends the pool.
5. **Attributes**: a cursor over seven attributes (KAR is not offered) with the command reader: 1 remove a point added here, 2 up, 3 add (below 18 and pool > 0), 4 down, 5 done (only when the pool is spent).
6. **Finalise** `LAB_123A`: `+425`, `+426` = 1, `+427` = SPD + 1, `+430` = 100; `LAB_1203`: `+422` = 1, `+423` = 10, age `+8` (long) = `Random(1000) + 6570`, HP from a per-class die / bonus with VIT adjustments, stamina `3*(2*VIT + STR)` and capacity `3*(2*STR + VIT)` with the VIT / STR > 15 / > 17 steps, one race scaling capacity by 2/3, `LAB_11FC` (skill points `+424` = `Random(9) + 10` and per-class starting skill formulas, called between the HP roll and the formulas); `LAB_121B`: the six realm bytes `+284..+289` (a per-class base plus VIT > 15 and race adjustments, at least 1) and the spell-pick counts `+280..+283`; condition, tier and item counts cleared, level `+36` = 1, `+38` = 1, the eight hand slots `+272..+279` = 0xff; `LAB_11D8`: resistances from the class's letter string, race cases and attribute bonuses, and the bytes `+352..+359`.
7. **Karma** `LAB_11B8`: KAR = `Random(19)` (+1 for gender 1), rolled at least once and again until the player stops; then `LAB_11C0` writes `+360+k` = `40 - 4*(KAR - 9)` for 32 bytes (the routine's absolute value is dead code: the preceding `TST` clears carry).
8. **Portrait** `+412` (42 pictures; 1 previous, 3 next, 5 done).
9. **Items** `LAB_11CD`: the class's starting item ids, each placed by `LAB_11C1` in the next slot `+64+8n` (id; count byte from item bytes 22/23/20; bytes 60/61; word 30; flags from item byte 59) and its weight added to `+32`.
10. **Skills** (only when `+424 > 0`): four pages of 10, 7, 5 and 8 skills; a skill is listed when the class's page string has a '1' there or the skill is already above 0; page 3 (the five special skills) is skipped unless one of them started above 0; commands as the attribute screen (below 100, points left); 5 turns the page and the screen ends when no points remain.
11. **Spells**: for each caster group with picks left, the picker offers the level-1 spells of the group's caster mask the character does not know; a pick sets the known bit and adds its cost to the realm's SP pool (at least the spell's minimum). A group with no candidates would loop forever in the game (no vector; the port skips it).
12. **Save?** (message 0x45a): 0 writes the record to its slot (`LAB_1043` mode 1), sets the slot flag to 1 and writes the 24-byte header back; 1 discards.

### 13.3 The roster file PCFILE.DBS (**data** + **harness**)

24-byte header: record size (word, 432), slot count (word, 16), data offset (long, 24), 16 slot flags (0 free, 1 in the roster, 2 in the party). The header is mirrored in memory at `A4-29130` (flags at `A4-29122`). Records follow at `24 + slot*432`. Party formation (`LAB_0410`): the picker returns a roster list index, the slot `-11472(A4)[idx]` is read, its flag set to 2, the slot and the lowest free position 0..5 (`LAB_037C`) recorded at `-15330` / `-15318`, the record copied to party slot n and the count `-15306` raised; removal (`LAB_0413`) sets the flag back to 1 and moves later members, slots and positions down.

### 13.4 In the remake

`tools/wizardry6/remake/engine.ts`: a new game starts in a `create` mode (the roster screen) unless `start: 'stub'` (or a `party` of templates) asks for the old template party. Commands `cgNew` (name, slot, creation), `cg` (one menu choice / reader command / karma decision / spell id), `partyAdd`, `partyRemove`, `rosterDelete`, `begin`. The roster is kept in PCFILE layout in the save (save version 2; version 1 saves load with the world's roster); a creation in progress is saved as its inputs plus the generator state it started at and replayed on restore. The world reads the creation tables from the user's `Bane` at load and the user's own `pcfile.dbs` when present. Keys (`keys.ts`, also the shell surface's key hook): N new, typed name, Enter; Up/Down + Enter in menus; arrows (Left remove, Right add, Up/Down move) + Enter on the attribute / skill / portrait screens; Space roll again / Enter keep for karma; P add, X remove, Delete delete, B begin.

The screens and the roster menu's other entries came later (sections 35-37; the engine commands `cgNew` / `cg` of this pass are gone). Equipment and armour: section 14 (pass 9).

### 13.5 Rerun
`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/chargen.py vectors tools/wizardry6/oracle/generated/chargen-full.json --n 400 --seed 5`, `... vectors tools/wizardry6/oracle/generated/chargen-retail.json --n 300 --seed 21 --retail`, `... party tools/wizardry6/oracle/generated/party-full.json --n 200 --seed 6`; committed subsets with `chargen.py subset IN OUT --n N`; then `W6_CHARGEN_VECTORS=... W6_PARTY_VECTORS=... npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/chargen.test.ts` (the retail replay runs when `oracle/generated/chargen-retail.json` or `W6_CHARGEN_RETAIL` exists and `data/` is present).

## 14. Pass 9 (2026-12-14): equipment, derived stats and armour

Method as pass 8: `tools/wizardry6/oracle/equip.py` runs the EQUIP command `LAB_15F5` (`CODE+0x3b966`, jump table `-32250(A4)`, `equip(win*, win*, member)`) from start to finish under Unicorn. Stubbed: the region / key reader `jt -32280` (`CODE+0x35d78`; scripted; it logs the category, the list length, the cursor and the list), the yes / no menu `jt -32304` (`CODE+0x30bca`; scripted), ReadSection `CODE+0x9fc` for section 1 (serves a 74-byte item record and logs the id), the sheet `LAB_1519` (`CODE+0x38e96`), a list line `LAB_15F2` (`CODE+0x3b8e8`) and the other window / text routines. Run for real: `LAB_15BC`, `LAB_15A3`, `LAB_15A7`, `LAB_15AF`, `LAB_158C`, `LAB_1583`, the use-a-charge routine `LAB_1313` (`jt -32292`, `CODE+0x32af4`) with `LAB_1305` / `LAB_12FF`, Random, TestBit and the C runtime. The item-name / colour display tables `A4-9758..-9065` and the message buffers are presentation and are left out of footprint and writes. The class tables of `LAB_15BC` (string operands of the switch at `CODE+0x3b09e`, `MOVE.W` immediates of the switch at `CODE+0x3b3a6`) are overwritten with synthetic values stored in the vector, so committed vectors hold no retail bytes; `--retail` keeps the game's tables and item records (generated/ only).

### 14.1 Status

| System | Code | Grade | Vectors (0 mismatches) | Committed subset |
|---|---|---|---|---|
| EQUIP whole: unequip, derived stats, eight category lists, hand blocks, armour, resist bumps, regeneration / drain maxima, the reorder, item powers with their charge | `equip.ts` `equipFlow` | **harness** | 2,000 synthetic, 400 on the user's own tables and item records (retail, generated/ only) | `equip-vectors.json` (60: every category, mouse and key picks, empty lists, powers answered yes) |
| Derived stats `LAB_15BC` (with `LAB_15A7` resists, `LAB_15AF` strikes, the bare-hand blocks, base armour) | `deriveStats` | **harness** (inside every run) | - | - |
| Candidate list `LAB_158C`, reorder `LAB_1583` | inside `equipFlow` | **harness** | - | - |
| Use a charge `LAB_1313`, drop a row `LAB_1305`, reset a hand `LAB_12FF` | `useCharge`, `dropRow` | **harness** through the power path (a power with its last charge drops the row) | - | - |
| Class tables read from the user's `Bane` | `readEquipTables` (`EQUIP_SWITCHES`) | **harness** (the 400 retail runs replay with the tables read from the file) | - | - |
| Callers: the inspect menu (`CODE+0x3892a`, at `0x38ba0`) and the profession change (`CODE+0x38014`, at `0x38284`) | - | **code** (the only two call sites of `jt -32250`); creation (section 13) and party add never call it | - | - |

### 14.2 The flow (**harness**)

1. The eight equipped rows `+272..+279` = 0xff, every carried row's flag bit 0 (equipped) cleared, `+418` / `+419` = 0, resistances `+338..+351` = 0. Then `LAB_15BC` (14.3).
2. For each category `k` = 0..7 (0 main hand, 1 off hand or ammunition, 2 a whole-body item, 3..7 five body parts), `LAB_158C` lists the carried rows (`+428` of them) it may take, by row kind `+4`: kinds 0-3, 12, 16 go to category 0, or to 1 when the row's flag bit 2 is set; 4 and 11 to 1; 5..10 to 2..7; 13-15 to 1 with flag bit 2. For category 1: if the main hand holds a kind-3 row, its subkind `+5` 0x0b needs a candidate of subkind 0x16, 0x0d needs 0x17, 0x0c needs 0x53, and the candidate must be of kind 4 (ammunition for the launcher); with any other main hand, or none, a kind-4 row is not offered. A row already worn in any category is not offered. Last, the item record's class, race and gender bit sets (bytes 54, 56, 58; `TestBit`) must all allow the member. The list's frame holds 10 entries; longer lists run over the caller's locals (no vector; the carried list holds 10).
3. An empty list skips the category. Otherwise the reader is polled: a mouse pick (`-18596` = 1) chooses the line it names (a pick past the list chooses nothing) and ends; key command 2 moves the cursor up, 4 down (from none to the first line, past either end to none), 5 ends; others do nothing.
4. A chosen row: `+272+k` = the row, its flag bit 0 set, the item record read; its power byte 68 is remembered for step 6. For categories 0 and 1 the hand block (`+240` / `+256`) is built field by field: `+353` -= item byte 70; block `+13` = byte 64; the eight proc percents `+4..+11` = bytes 46..53; then KIRIJUTSU (skill 29) / 5 is added to `+10` (plus 5 for classes 12 and 13); `+12` = byte 65; `+14` = `-5 * s8(byte 71)` for an item of byte 60 = 4, else `+14 -= 5 * s8(byte 71)`; the first four bytes (base word, dice count, sides) = bytes 24..27; `+15` = byte 72. For categories 2..7, `+352+k` -= byte 70. Then resistances 1..13 are raised by bytes 33..45 (clamped 0..125), `+418` = max(`+418`, byte 66), `+419` = max(`+419`, byte 67). A main-hand row with flag bit 3 (two-handed) skips category 1. `LAB_1583` then moves the worn rows to the front in category order (the rest keep their order) and renumbers `+272..+279`.
5. The sheet is redrawn (presentation).
6. For each category whose item has a power (byte 68 > 0), the yes / no menu asks; on yes: powers 1..8 raise attribute `power - 1` by one when below 20; 9 / 10 raise `+425` / `+426` to at least 4; 11 clears the condition `+417` and the ten status bytes `+290..+299` and restores HP and stamina to their maxima; 12 takes a year off the age (`+8`, when above 18 years) and raises VIT when below 18; 13 adds `Random(5) + 2` to maximum and current HP. Then `LAB_1313` uses one charge of the row (`+6`); the last charge drops the row (`LAB_1305`: unworn, hand reset or armour byte restored, the list closed up).

### 14.3 Derived stats `LAB_15BC` (**harness**)

* Resistances: for each of the 14, `(letter - 'A') * 4 + (digit - '0') * min(level - 1, 16)` from the class's letter and digit strings (with the level held before a profession change, `+431`, when it is higher), then the race cases (the same as creation's `LAB_11D8`), then VIT > 15: +5 to resists 6 and 11; INT > 15: +5 to 9; SPD > 15: +5 to 7 and 4. Every step is clamped 0..125.
* Strikes per hand `LAB_15AF(cap, a, b, c, d)` per class: `lv` = min(level, 20) (or `+431`); `+425` = DEX/6 + trunc((lv + a - b) / a) - 1 and `+426` = SPD/6 + trunc((lv + c - d) / c) - 1, each at least 1 and at most `cap`; `+427` = SPD + lv. Combat copies `+425 / +426 / +427` into the party pseudo record `+212 / +213 / +211` (round.ts), where the resolver draws the strikes as `Random(+212 - x) + 1`, at most 4 (section 7.2).
* Both hand blocks reset to bare hands: 2d2, base word 0, procs 0, to-hit 0, flags 0x20. HANDS&FEET (skill 9) / 5 = `hf`: classes 12 and 13 get sides `hf/3 + 2` and flag 0x40, and `+10` = KIRIJUTSU/5 + 5; others get sides `hf/4 + 1` and flag 0x40 when `hf > 0`, `+10` = KIRIJUTSU/5 when above 0 (only hand 0 takes the skills; `LAB_12FF` applies the same to one hand). STR > 15 / > 17 add 1 / 2 to the hand-0 base word; DEX > 15 lowers hand 0's to-hit by 5, DEX > 17 by 5 more on both hands.
* Armour: `+352` = 10, -1 for SPD > 15, -1 more for SPD > 17, -2 for race 5; classes 12 and 13 subtract `(level > 20 ? 20 : level/2) + skill(+324)/10`. `+353` = `+354` = 0 and the five body parts `+355..+359` = `+352`.

### 14.4 Armour in combat (**harness** from earlier passes, joined here)

The executor copies `+352..+359` into the party pseudo record `+190..+197` and adds `+353` (hands, a shield) and `+354` (the whole-body item) to the others (`round.ts`, pass 3); the resolver reads the defender's armour as that base plus the hit body part (section 7.2). The member struct's `+0x26` is a different byte: `LAB_0984` zeroes the whole party member array when a fight starts and only spell handlers write it during the fight (`CODE+0x25b3a`, `0x25ce8`, `0x25efe`; **code**). So there is no equipment AC to put into `+0x26`; the remake's earlier constant 5 there was wrong and is removed.

> **Correction (2026-12-14):** sections 7.1 and 1.1 called `+425/+426` "encumbrance counts" set by weight tiers. `LAB_15BC` / `LAB_15AF` write them as strike maxima per hand from DEX / SPD, class and level, and the resolver uses them that way (**harness**); whether a weight tier also lowers them elsewhere was not checked in this pass.
> **Correction (2026-12-14):** `party.ts`'s "equip copy" (item bytes +24..+39 to record +240) was a hypothesis and is wrong: only bytes 24..27 are copied; the other block bytes come from bytes 46..53, 64, 65, 71, 72 and the skills (14.2 step 4).

### 14.5 In the remake

Commands `equip {who, slot, cat?}` (wear carried row `slot`, in the first category that offers it or in `cat`) and `unequip {who, slot}` (category `slot` left empty) in explore mode run `equipFlow` with a list policy: the chosen row where it is offered, otherwise what each category held before when it is still offered; item powers are never invoked (the question is answered no, so no generator use). They are replayable and saved like every command (the memory diff). Keys: I next carried row, X wear it, V take it off; the HUD lists the selected member's rows with their category and the eight armour bytes. A created character starts unequipped, as in the game; the stub party (`start: 'stub'`) is worn through `equipFlow` taking the first row each category offers. Not modelled: invoking powers, the equip screen's drawing, the profession change.

### 14.6 Rerun
`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/equip.py vectors tools/wizardry6/oracle/generated/equip-full.json --n 2000 --seed 9`, `... vectors tools/wizardry6/oracle/generated/equip-retail.json --n 400 --seed 5 --retail`; committed subset with `equip.py subset tools/wizardry6/oracle/generated/equip-full.json tools/wizardry6/oracle/equip-vectors.json --n 60`; then `W6_EQUIP_VECTORS=tools/wizardry6/oracle/generated/equip-full.json npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/equip.test.ts` (the retail replay runs when `oracle/generated/equip-retail.json` or `W6_EQUIP_RETAIL` exists and `data/` is present).

## 15. Pass 10 (2026-12-14): the play screen

Method: `tools/wizardry6/oracle/screen.py` boots `Bane` as `w6.py` does and runs the game's own drawing code from the startup windows to the flush. Stubbed: only the OS (file reads served from the vector, `GetMessage` `CODE+0x872` served the vector's text) and the present blit `LAB_0286` (`CODE+0x40d0`), whose custom-blitter copy is replaced by a byte copy of the window's inner rectangle from the drawing BitMap to the display (**code**: the minterm `0x7CA` copy with edge masks of whole bytes). The display BitMap (`Screen + 184`, plane pointers at `+192`) is read back as one palette index per pixel and hashed (whole picture and each 8-row band). Committed: `oracle/screen-vectors.json` (40 runs on synthetic WFONT / WPORT files, synthetic message text and status tables, stored in the file) and `oracle/screen-retail-vectors.json` (12 runs on the user's files, hashes only; message text from `messages-full.json`); `tools/wizardry6/__tests__/screen.test.ts` with null controls (one HP point, one font byte, another portrait, no exploration bottom).

### 15.1 Status

| System | Code | Grade | Vectors (0 mismatches) |
|---|---|---|---|
| Window system: create `LAB_000E`, insert by priority `LAB_01E7`, fill `LAB_0219`, gotoxy `LAB_001F`, tile / text cells `LAB_013B` / `LAB_0133`, strings `LAB_0144` / `LAB_0141`, begin / end `LAB_0205` / `LAB_0210`, redraw with borders `LAB_01A7`, flush `LAB_019E` | `screen.ts` `W6Screen` | **harness** (inside every run) | 400 synthetic + 200 retail (generated/), 40 + 12 committed |
| Startup windows (`LAB_0300` background at `CODE+0x4de0`, `LAB_032B` at `CODE+0x5816..0x5984`), divider fills `CODE+0xbba` / `0xc10` | `setupWindows`, `fillDivider`, `dividerMark` | **harness** | same |
| Exploration bottom `LAB_03C7` (`CODE+0x7440`): message-window divider, rows 18 / 24, the command window (20,19,20,5) with its icons `LAB_0360` / `LAB_0361` and messages 0x514..0x517 | `exploreScreen` | **harness** | same |
| Member box `LAB_03D8` (`CODE+0x77da`; `LAB_0751` at `CODE+0x10694` is a byte-identical copy, as is the bar `CODE+0x1059a`), bar `LAB_03D1` (`CODE+0x76e0`), portrait install `LAB_0371` (`CODE+0x6692`) | `memberBox`, `bar`, `loadPortrait` | **harness** | same |
| TURN icon toggle (`CODE+0x14124`): A4-18310 flips, the command window's icons switch between turn arrows + TURN and side-step arrows + MOVE | `commandIcons` | **code** | - |
| Exploration pointer regions (`CODE+0x13fde`, five calls of jt -32610) and the switch at `CODE+0x14280` | `EXPLORE_REGIONS`, `exploreRegionAt` | **code** | - |
| The screen's palette = the `.PIC` palette (`palettes/pic.json`) | `SCREEN_PALETTE` | **hyp** (no copper capture in play) | - |
| What the drawing BitMap holds under the background window outside the view (top rows, row 3) at the start of play | - | **hyp** (the harness and the remake use colour 0; the top strip `LAB_054D` draws there and is not ported) | - |

### 15.2 The window system (**harness**)

The screen is a 40 x 25 grid of 8 x 8 cells. A window is a 16-byte header (`+0` w, `+1` h, `+2` x, `+3` y in cells, `+4` priority, `+5` flags: bit 0 deferred, bit 1 raw; `+6` / `+7` cursor; `+8..+15` border tiles TL, T, TR, L, R, BL, B, BR) followed by w x h cells of (character, attribute). Attribute low nibble 0 = a WFONT0 glyph (1 bpp, 8 bytes) in the colour of the high nibble (plane p gets the glyph when bit 4+p is set, else 0; the inverse flag `LAB_00CB`, set by a negative colour, draws one glyph inverted); 1..4 = a 32-byte tile of WFONT1..4 (plane-major). A raw window has no cells and copies the drawing BitMap. Border codes in `LAB_000E`: -1 none, -2 (1b,1b,1c,1b,1c,1b,1b,1c), -3 (1a,1b,1b,1a,1b,1a,1b,1b), -4 right side only (1c), -5 top only (23), `n >= 0` = n..n+7; borders are font-1 tiles outside the window (the outer rectangle grows by one cell on each side that has one).

The window list (`CODE+0x1736`) is kept in descending priority; a new window goes after every window of equal or higher priority. The owner map (one byte per cell, at `LAB_00D4 + 2`) holds the 1-based list place of the cell's owner, bit 7 = not drawn yet. Inserting renumbers the map and claims every cell of the outer rectangle that is free or owned by a later (lower) window. `begin` hands the window's cells back to the windows below it; `end` takes them back (marked, drawn at the next redraw). A cell write draws at once only when the window is not deferred and owns the cell. `redraw` draws the window's marked cells and border; `flush` redraws every window in list order and fills each marked cell nobody owns with colour 8 (planes 0-2 = 0, plane 3 = 0xFF).

### 15.3 The play screen (**harness**)

Windows by priority: row 18 divider (0,18,40,1; 14), right party panel (32,5,7,12; 7, border -3), left party panel (1,5,7,12; 6, border -2), top (2,0,36,3; 5, raw), message window (0,19,40,5; 4, filled with font-3 tile 0x1a), row 24 (0,24,40,1; 3), view (9,4,22,14; 2, raw: the 3D view at pixels (72, 32), 176 x 112), background (0,0,40,25; 1, raw), and in exploration the command window (20,19,20,5; 8). Member i's box is the 7 x 4 cells at row 4(i/2) of the left (even i) or right (odd i) panel: the name (font 3, padded to 7), the portrait (3 x 3 font-2 tiles 72 + 9 * position, installed from WPORT(id/14 + 1) record id mod 14), the hands (font-4 tile = item icon byte `+69` + 1 for a worn row whose item word `+64` is above 0, else font-1 0x25 / 0x26), the class (font-1 0x3a + 2 class, two tiles), the condition icon (font-1 0x25 + table A4-30602[`+417`], raised to 1 / 2 by the counters `+292` / `+293`) and the highest-ranked active status timer `+290..+299` (table A4-30590), and two 3-tile bars: HP (`+24` / `+26`, base 0x56) and stamina (`+28` / `+30`, base 0x63), `n = trunc(trunc(100 cur / max) / 10) + 1`, at most 10, 0 when cur = 0, filled bottom (3 steps), middle (4), top (3). The status tables are read from the user's `Bane` at run time.

### 15.4 In the remake

`tools/wizardry6/remake/screen-view.ts` reads the party from the engine's memory at the game's addresses and the fonts / portraits from the user's files (`W6World.screenFiles`: WFONT0..4.EGA, WPORT1..3.EGA, optional; without them the view falls back to the walker picture). The shell view (`view-factory.ts`) draws the screen, redrawn when a party record changes, and puts the walker's 3D view into the view window. Clicks on the command window: forward = step forward, the arrows turn (or side-step after TURN), TURN toggles the icon set (view state, not saved); the options area (region 4) has no engine command yet. Keys are unchanged; the text HUD stays. The roster / creation screens still show the walker picture. `?w6start=stub` starts with the template party (debug). Member boxes take no clicks: the exploration loop's region table has none.

### 15.5 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/screen.py vectors tools/wizardry6/oracle/generated/screen-full.json --n 400 --seed 21` and `... screen-retail.json --n 200 --seed 9 --retail` (add `--full` for the pictures); committed sets with `--n 40 --seed 11` / `--n 12 --seed 5 --retail` into `oracle/`. Then `W6_SCREEN_VECTORS=tools/wizardry6/oracle/generated/screen-full.json W6_SCREEN_RETAIL=tools/wizardry6/oracle/generated/screen-retail.json npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/screen.test.ts`.

## 16. Pass 11 (2026-12-14): message window text, the row-18 line, the top strip

Method as pass 10: `tools/wizardry6/oracle/screen2.py` builds the play screen with `screen.py`'s set-up (Bane's own window code) and then runs the routine below for real. Stubbed: only input and timing (key-ready `CODE+0x23cc` answers "no key" for the vector's count of polls and then a key, getkey `CODE+0x24fc` answers Return, mouse `CODE+0xeb4` no click, flush-input `CODE+0x253a`), the timed delay `LAB_0784` (`CODE+0x10fb4`, logged with its argument, picture taken), the tick body `LAB_072B` (`CODE+0x100d4`) and the view redraw `LAB_057D` (`CODE+0xb1d6`, picture taken there), the sound player `CODE+0xc86` and the sound loader `LAB_057F` (`CODE+0xb260`, logged; it keeps A4-15098 as the game does), and the message fetch `CODE+0x872` (text from the vector; an id with no record sets the end flag A4-22718 as `LAB_0040` returning 0 does). For the top strip the compose list (`CODE+0x1732`) and maze directory (`CODE+0x1690`) point at synthetic cels; `--retail` loads the user's `mazedata.ega` through the game's loader `LAB_0268`. The whole display is hashed at every key wait, blink, pause and at the end. Committed: `oracle/screen2-{box,strip,top}-vectors.json` (40 each, synthetic fonts / portraits / text / cels) and `oracle/screen2-{box,strip,top}-retail.json` (12 each, hashes only); port `tools/wizardry6/msgwin.ts`, test `tools/wizardry6/__tests__/screen2.test.ts` with null controls (a text byte, the delay setting, the box's removal, an effect word, a cel byte).

### 16.1 Status

| System | Code | Grade | Vectors (0 mismatches) |
|---|---|---|---|
| Message box `LAB_05B1` (`CODE+0xb85a`): the box window, the line loop, the line printer `LAB_05A1` (`CODE+0xb6ce`) with its control characters and centring, the page end `LAB_059E` (`CODE+0xb69c`), the removal `LAB_001B` / `LAB_01F8` (`CODE+0x366` / `0x3238`), clear `LAB_001D` (`CODE+0x38c`) | `msgwin.ts` `messageBox`, `screen.ts` `remove` / `destroy` / `clear` | **harness** | 400 synthetic + 200 retail (generated/), 40 + 12 committed |
| Page wait `LAB_0595` (`CODE+0xb5c0`): the blinking corner mark, the shared tick counter A4-11722 | `PageWait` | **harness** | same |
| Row-18 line `LAB_07A9` (`CODE+0x113a2`) = `LAB_078D` / `LAB_078C` (`CODE+0x11072` / `0x11042`) + centring `LAB_007E` (`CODE+0xd9e`) + divider refill `LAB_0066` | `stripMessage`, `stripTimed`, `stripClear`, `centred` | **harness** | 200 + 100 (generated/), 40 + 12 committed |
| Top strip `LAB_054D` (`CODE+0xa72c`) and the cel copy `LAB_026F` (`CODE+0x3d72`, direct path) | `topStrip`, `drawCel`, `celsFromMazedata` | **harness** | 300 + 100 (generated/), 40 + 12 committed |
| Which step results use the row-18 line and with what sound / pause: bump 0x7e4 (sound 2, pause 2), locked 0x7e5 (sound 2, pause = delay setting / 2), other refusals (sound 0 or 2, pause 2), zone line until a step without it (`CODE+0x13fc4`) | `remake/msg-layer.ts` | **code** | - |
| Tick length: two 10,000 us timer.device requests (`LAB_0172`, `CODE+0x257e`) = 20 ms; one tick in 40 plays an ambient sound instead; the view-redraw ticks take the redraw's time | `TICK_MS` | **code** (20 ms) / **hyp** (redraw ticks taken as 20 ms) | - |
| A4-11736 (the top strip's animation frame) flips in the exploration loop as in the wait loops | `view-factory.ts` | **hyp** | - |

### 16.2 The message box (**harness**)

`LAB_05B1(id, mode)`: begins (defers) the row-18 and row-24 windows, creates the box window (0, 19, 40, 5; priority 20; no border; flushed at once, so the deferred rows show the drawing BitMap), then prints message `id`, `id + 1`, ... one line per id until an id with no record. Per line (`LAB_05A1`), leading control characters from the string `LAB_05B0`: `!` one blank line; `%` a timed pause of A4-18604 x 5 ticks (`LAB_0784`, ended early by Return or a click); `#` skips itself and the next byte; `&` skips itself; `]` clears the box (redrawn) and goes to row 0; `@` key wait, clear, row 0; `~` + byte: a byte below 14 plays that sound, else the sound file of that number is loaded into slot 14 (unless A4-15098 already holds it) and slot 14 plays. Then a sixth row first waits for a key and clears (five lines to a page). The column is `20 - (len + 1) / 2` (C division) of the rest of the line, or 0 after a `$`, or the previous line's column after a `^`; the text is WFONT0 in colour A4-31918 (5; no writer in the code) and wraps inside the box at 40 columns (a line longer than 40 overwrites its own start). At the end, mode 1 pauses (delay setting x 5 ticks) and leaves the text; any other mode waits for a key and clears. The box is then removed without a flush (its last picture stays until the next flush; the windows below have their cells back, marked) and rows 18 / 24 are taken back. After a flush the screen is the one before the box (checked on every vector).

The key wait `LAB_0595`: phase = 3; each pass polls the keyboard (Return ends it, other keys are dropped without a tick) and the mouse (a click ends it); otherwise, when the tick counter A4-11722 is 0 it flips A4-11736, redraws the 3D view and puts in the box's cell (39, 4) a WFONT1 tile 0x7e (phase 2, 3) or a blank in colour 1 (phase 0, 1), phase + 1 mod 4; on other ticks it runs `LAB_072B`; the counter steps mod 10. So the mark shows, hides for two blink periods, shows for two, every 10 ticks.

### 16.3 The row-18 line and the top strip (**harness**)

`LAB_078C(text)`: refills the row-18 divider (`LAB_0066(row18, 1)`, not deferred) and prints the text centred on it (`LAB_007E(row18, text, 0, 0x12)`: WFONT3 tiles, column `20 - (len + 1) / 2`). `LAB_07A9(id, sound, pause)` = that line, flush input, sound, `LAB_0784(pause)`, divider refilled. A pause of 0 does not wait.

`LAB_054D`: six pieces, in this order: compose-list cel 0x169 (+ facing + 1 when on), 0x15d (+ A4-11736 + 1), 0x163 (+ A4-11736 x A4-18308 + 1), 0x15a, 0x160, 0x166 (+ A4-11736 + 1 each); piece k is on when the word A4-18138 + 4k is above 0. Each is copied (mode 0, not ORed) into the drawing BitMap by `LAB_026F(cel, 0, -1)`: compose record (graphic, signed byte column, row, bytes skipped, bytes drawn) and directory record (data pointer, width bytes, rows), the graphic plane-major (plane p row r at `p*w*h + r*w`), destination `((column + skipped) & 0xffff) + row * 40` per plane. Then the top window (2, 0, 36, 3) is presented. `LAB_054D` runs at the end of every 3D view redraw (`CODE+0xb1ce`) and instead of the redraw on the squares the `+1082` bit marks on levels 0, 4 and 5 (`CODE+0xa86c`).

### 16.4 In the remake

`remake/msg-layer.ts` plays the engine's events through these routines on the live play screen: `message` events now carry `routine` ('box' for `LAB_05B1`, with its `mode`; 'strip' for `LAB_078D`); a box holds the shell's input (clicks, Return and Space end a key wait; other keys are taken and dropped) and the screen is not rebuilt under it; the zone line stays until a step without it; bump / locked / bounce show the row-18 line for their pause. The top strip is drawn from the user's `mazedata.ega` (`W6World.screenFiles.mazedata`, optional) with the effect words from the engine memory. Sounds are not played. `window.__w6Shell.showBox(id, mode)` shows a message through the box (debug, view only).

### 16.5 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/screen2.py box tools/wizardry6/oracle/generated/screen2-box-full.json --n 400 --seed 21` (and `--retail --n 200 --seed 9` into `screen2-box-retail.json`); `strip` 200 / 100, `top` 300 / 100 likewise; committed sets with `--n 40 --seed 11` / `--n 12 --seed 5 --retail` into `oracle/screen2-<kind>-{vectors,retail}.json`. Then `W6_SCREEN2_BOX=... W6_SCREEN2_BOX_RETAIL=... W6_SCREEN2_STRIP=... W6_SCREEN2_STRIP_RETAIL=... W6_SCREEN2_TOP=... W6_SCREEN2_TOP_RETAIL=... npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/screen2.test.ts`.

### 16.6 The combat screen: leads corrected (now section 17)

The leads first written here were corrected by pass 12 (section 17):
- The group list is `LAB_0AC4` (`CODE+0x19684`). It is drawn in the combat command window A4-15188 (right, 20, 19, 20, 5), not in the group window. `CODE+0x1ab90` is a different printer.
- The group window A4-15184 (left, 0, 19, 19, 5) holds the party's interactive order menu `LAB_0C05`, which is not ported.
- The view shrinks only when group 6 (allies) has members (`CODE+0x1ea7e`).
- The cel drawer is `LAB_0229` (`CODE+0x35e6`). The scene list is built by `LAB_0A49` and drawn by `LAB_0A54`, under the frame state machine `LAB_0A7C`.

## 17. Pass 12 (2026-12-14): the combat screen

**Method.** As passes 10 and 11. `tools/wizardry6/oracle/screen3.py` (class `Emu3` over `screen.py`'s `ScreenEmu`) builds the play screen with Bane's own window code, then runs the combat routines for real.

Stubbed:
- the timer wait `CODE+0x257e`;
- the sound player `CODE+0xc86` (logged);
- the 3D view redraw `CODE+0xa810`, which writes a synthetic background into the drawing BitMap and sets the rows word A4-15104 from the vector (logged);
- LoadRecord `CODE+0x9fc` for section 8 (from the vector);
- the name fetch `CODE+0xf66`.

Every present of the view window is logged with a hash of the drawing BitMap and the generator's state.

Families:
- **`win`**: the window set-up, the round start, the allies' shrink and restore, the round end and the teardown. The whole display is hashed after each step, and the able counts are recorded.
- **`scene`**: group records, picture slots and the formation state are built from the vector. Then for real: the slot pick `LAB_098A` per group, the formation `LAB_0A69`, optionally the entry animation `LAB_0A89`, and N whole frames `LAB_0A87`. The state after each part is checked, together with the generator and every present.
- **`cel`**: the cel drawer `LAB_0229` on a synthetic or retail picture.

`--retail` loads the user's `MON<NN>.PIC` files, scenario.dbs section 8 and the DATA-hunk tables, and commits hashes only.

Committed:
- `oracle/screen3-{win,scene,cel}-vectors.json`: 40 each, synthetic records, pictures and tables;
- `oracle/screen3-{win,scene,cel}-retail.json`: 12 each, hashes only.

Port: `tools/wizardry6/combat-screen.ts`. Test: `tools/wizardry6/__tests__/screen3.test.ts`, with null controls:
- a name byte;
- a member's state;
- the generator;
- every picture byte;
- section 8 bytes 8..83;
- the cel flags and clip.

### 17.1 Status

| System | Code | Grade | Vectors (0 mismatches) |
|---|---|---|---|
| Combat window set-up (part of `LAB_0AB5`, `CODE+0x1944a`): group window (0, 19, 19, 5; priority 11; border -4) into A4-15184, combat command window (20, 19, 20, 5; priority 10) into A4-15188, both deferred, message window cleared without a redraw | `combatOpen` | **harness** | 300 synthetic + 100 retail (generated/), 40 + 12 committed |
| Round start of `LAB_0C9F` (`CODE+0x1ea22..0x1ea74`): the group list `LAB_0AC4` / `LAB_0AC2` in the command window, both windows shown, divider marks | `roundOpen`, `groupList` | **harness** | same |
| The group line: row-18 header, then per group the count `+413`, the name (record `+32 * (+412)`, singular or plural by count), the able count (state below 2 and no `+16` / `+17` status) at column 19 | `groupList`, `ableCount` | **harness** | same |
| Allies' shrink (`CODE+0x1ea7e..0x1eae0`): the view window becomes (9, 4, 22, 12), and the allies' window (9, 16, 22, 2; priority 16) goes into A4-18470 with their line `LAB_0ACD`. Restore (`CODE+0x1eaf0..0x1eb36`) | `allyShrink`, `allyLine`, `allyRestore` | **harness** | same |
| Round end (`CODE+0x1eb48..0x1eb98`) and teardown `LAB_0A99` (`CODE+0x18fca`): combat windows destroyed, rows 18 / 24 / command window ended, divider refilled, monster slots 4..6 freed | `roundClose`, `combatClose` | **harness** | same |
| Picture slot pick `LAB_098A` (`CODE+0x15ebc`) and load `LAB_097E` (`CODE+0x15cf2`): a slot already holding the picture, else the last free run of slots 4..6. Two-slot pictures are the set `WIDE_PICTURES`. Slot offsets come from `LAB_0222`, the length from record `+4` | `pickSlot`, `loadSlot` | **harness** | same |
| Formation `LAB_0A69` (`CODE+0x18bcc`) with `LAB_0A64` / `LAB_0A5C`: a 2 x 5 grid A4-15160, filled for rows 0..A4-15104 in a random column order, with random jitter (record `+310` / `+311`). Animation set-up `LAB_09AF` | `placeGroups`, `initAnim` | **harness** | same |
| Scene build and draw: `LAB_0A34` (animated parts' cels), `LAB_0A41` (sorted insert), `LAB_0A49` (front row: animated parts; back row: cel `+306`), `LAB_0A54` (draw; pictures 0x14 / 0x23 / 0x36 / 0x39 cel by cel), frame state machine `LAB_0A7C` (-2 redraw, -1 build, entries, -3 present), whole frame `LAB_0A87` | `animCels`, `buildCell`, `drawEntry`, `frameStep`, `frame` | **harness** | same |
| Entry animation `LAB_0A89` (`CODE+0x18e10`): four slide steps (DATA table A4-31724, away from the centre by column), the row-18 entry line (message 0x7e9) when A4-10862 is set, sound | `entrySteps`, `entryAnimation` | **harness** | same |
| Cel drawer `LAB_0229` (`CODE+0x35e6`): composes a slot's cels into the 0x1400-byte work buffer (colour 15 transparent), clipped and optionally mirrored, and copies the result into the drawing BitMap | `drawCels` | **harness** | same |
| A4-10862 / A4-10840 set from the previous state (0x12 = no entry line, front flag set) after `LAB_0A31` | `remake/engine.ts` `beginFight` | **code** | - |
| The rows word A4-15104, as set by the view redraw `LAB_0554` from its depth-0 front-wall test | `frontRows` (raw wall ahead = 0 gives 1) | **hyp** | - |
| The frames run from the game's input-wait loops, so the count and their generator draws depend on the player's timing | view generator and a fixed frame time (120 ms) | **code** (where they run) / **hyp** (rate) | - |

### 17.2 In the remake

**Engine** (`remake/engine.ts`): `beginFight` does what `LAB_0AB5` does before `LAB_0A31`:
- sets up the 12 scene entries (key 0xff);
- frees slots 4..6;
- clears the front row's jitter.

The encounter's `formation` hook is the slot pick, using section 8 at `0x290b4`. After `LAB_0A31` the engine:
- sets A4-10862 / A4-10840;
- sets the rows word;
- runs the formation `LAB_0A69` on the game's generator.

The entry animation and the frames are not run by the engine (see 17.1).

**Shell, play screen** (`remake/screen-view.ts`). In combat the play screen is the exploration screen with:
- the combat windows (`combatOpen`);
- after the entry, the round start (`roundOpen`);
- the allies' shrink when group 6 has members.

The group window held the order menu once pass 13 ported it (section 18). Nothing writes to the engine state: the able counts go to a copy-on-write layer.

**Shell, monsters** (`remake/combat-view.ts` `W6CombatScene`). The monsters are drawn into the drawing BitMap from the user's `MON<NN>.PIC` files (`W6World.screenFiles.pics`, read first in `buildWorld`; optional). The scene:
- runs on an overlay over the engine memory with its own generator;
- gets the walker's 3D view as palette indices for the redraw;
- plays the entry animation with its row-18 line, then whole frames.

After the fight the exploration screen returns unchanged. No click regions were added: the code defines the combat ones only inside `LAB_0C05`.

### 17.3 Open

- ~~The party's order menu `LAB_0C05` in the group window, and its click regions.~~ Done in pass 13 (section 18).
- Mid-fight arrivals: `LAB_0A69` / `LAB_0A89(1)` at `CODE+0x17740` / `0x17598`.
- Key waits with frames (`LAB_0973`).
- The frames at the end of a fight. Endcombat's `placeFormation` logs `LAB_09AF` / `LAB_0A87` only.
- A failed slot pick (0xff, fragmented slots). The game would draw from slot 255; the remake draws nothing for that group.
- The rows word from the real redraw (hyp above).
- The frame rate.
- Sounds.

### 17.4 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/screen3.py <win|scene|cel> tools/wizardry6/oracle/generated/screen3-<kind>-full.json --n 300 --seed 101` (and `--retail --n 100 --seed 102` into `screen3-<kind>-retail-full.json`); committed sets with `--n 40 --seed 11` / `--n 12 --seed 5 --retail` into `oracle/screen3-<kind>-{vectors,retail}.json`. Then `W6_SCREEN3_WIN=... W6_SCREEN3_WIN_RETAIL=... W6_SCREEN3_SCENE=... W6_SCREEN3_SCENE_RETAIL=... W6_SCREEN3_CEL=... W6_SCREEN3_CEL_RETAIL=... npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/screen3.test.ts`.

## 18. Pass 13 (2026-12-14): the party's combat order menu

**Method.** As passes 10 to 12. `tools/wizardry6/oracle/screen4.py` (class `Emu4` over `screen3.py`'s `Emu3`) builds the play screen and the combat windows with Bane's own code (`CODE+0x1944a..0x194c6`, `CODE+0x1ea22..0x1ea74`), writes the party records, the monster groups with their cells, the formation grid A4-15160, the pseudo-records, the column-order table A4-31774, the key map A4-15180 and the input mode A4-18598 from the vector, then calls `LAB_0C05` (`CODE+0x1d1a6`) on the group window and runs it to its end.

Stubbed (only OS-facing calls):
- key ready `CODE+0x23cc`: at every poll with nothing pending, the display hash and the region table A4-18592 are recorded and the scripted agent gives the next key or click;
- getkey `CODE+0x24fc` (pops the key), the timer request `CODE+0x2558`, the frame wait `LAB_0AFD` (`CODE+0x1a4e0`), the blink `LAB_0AFA` (never reached: A4-10596 = -1);
- the spell pick `LAB_0B92` (`CODE+0x1bba8`) and the item pick `LAB_0BE4` (`CODE+0x1cb96`): return a scripted value (-1 or a random word), recorded.

The pointer test `LAB_029F` (`CODE+0x4338`) runs for real: a code hook writes the click flag and position (CODE+0x22b4 / +0x22b6 / +0x22b8) before it, so `LAB_0083` / `LAB_0B09` read the click as they do in the game. The agent clicks inside the recorded regions (more often late in a run), clicks outside them, and presses the six mapped keys and unmapped ones.

Recorded per vector: the script, every wait's display hash and region table, every member's 44-byte pseudo-record after the routine, the 45-byte table A4-10534, the generator and the sounds. `--retail` uses the user's fonts, portraits, message text (message 0xf3c as the key map) and the DATA hunk's A4-31774; it commits hashes and numbers only.

Committed: `oracle/screen4-vectors.json` (80 synthetic: 1,527 waits, 948 keys, 579 clicks, 72 picks) and `oracle/screen4-retail.json` (40, hashes only: 1,026 waits). Full set: `generated/screen4-full.json` (400 synthetic, 8,114 waits). Port: `tools/wizardry6/combat-menu.ts`. Test: `tools/wizardry6/__tests__/screen4.test.ts`. Null controls: every member's initiative base (record `+427`), the generator, a click moved off its region, a select key made an unmapped one. The coverage test asks for both input modes, every prompt (option menu, target, member, spell, item), backup and the confirm menu's go-back.

### 18.1 Status

| System | Code | Grade | Vectors (0 mismatches) |
|---|---|---|---|
| Initiative and attack rolls: per member `roll = max(1, Random(10) + rec+427 + s8(A+41))`; `A+37 = Random(roll/2) + Random(20) + roll/2` when `A+36` is set; `A+28 = 0`, `A+29 = 1`, `A+33 = 0`; `n = clamp(s8(A+41)/10 + rec+426, 1, 4)` rolls into `A+24..+27`, each `roll` less `roll / rec+426` than the one before; none for a member with condition 2 or more or status `+292` / `+293` | `orderMenu` | **harness** | 80 + 40 committed, 400 full |
| Which options a member gets (messages 0xbb8 + index 0..10, three or four rows): index 8 only for race 7; 6 only for classes 3, 4, 6, 12, 13 or a member with skill byte `+324`, and not with `A+43` set; 4 only with items (`+428`); 9 and 10 only from the second able member on; 0 not with a missile weapon (type 3) in the primary hand unless the secondary holds the matching ammunition (subtypes 0x0b / 0x16, 0x0d / 0x17, 0x0c / 0x53), nor for positions 3..5 without reach (`+253`) unless `A+43` = 1 | `orderMenu` | **harness** | same |
| The option menu `LAB_0B11` (`CODE+0x1a662`): offered entries in columns, a region per entry, cursor keys moving by row / column inside the offered count, select; in key mode (A4-18598 = 0) the cursor entry drawn inverse | `Run.menu` | **harness** | same |
| The input wait `LAB_0B09`: a key is its index in the key map A4-15180 (the text of message 0xf3c, which `LAB_0984` (`CODE+0x15e12`) copies there: Esc, then four cursor codes 8..11, then 13), unmapped keys ignored; a click counts only in mouse mode and only inside a region (`LAB_029F`: cells = pixels / 8, inclusive, first match) | `Run.input`, `hitRegion` | **harness** | same |
| Fight: the attack-mode menu (messages 0xbea + bit, from record `+255`'s bits, mode 4 only for positions 3..5 holding a type-2 weapon) when more than one is offered; a missile weapon is mode 8 without a menu; then the group pick, or sound 0 and back to the options for a back-row member without reach | `orderMenu` | **harness** | same |
| Parry: the four parry options (messages 0xc1c + k; option 0 only when the secondary slot holds type 0x0b; the game reads that slot's type even when it is 0xff, i.e. record `+2108`) | `orderMenu` | **harness** | same |
| The group pick `LAB_0B22` (`CODE+0x1aa62`): one group = group 1 without a prompt; else a header (message 0xe10 with 0xe12 or 0xe15 put in), a cancel entry (0xe16), and the first n group lines of the command window as regions, n = 2, 2, 3, 5 by reach 0..3, at most the group count; key mode highlights the line | `Run.target` | **harness** | same |
| The member pick `LAB_0B45` / `LAB_0B44` (`CODE+0x1af74`, for move): a window (0, 19, 19, 5; priority 0x19) with the party's names in two columns and the row-18 line's cancel entry (0xe17 in mouse mode, 0xe18 in key mode) | `Run.moveTo` | **harness** | same |
| Breath: the group pick with reach 1; value 8 | `orderMenu` | **harness** | same |
| Backup (9): the table A4-10534 cleared and re-marked from the members before the previous one (index `A+31 * 9 + A+32`, not the `(g - 1) * 9` that `LAB_0B5C` uses: a quirk of the game, kept); back to the previous able member. Cancel (10): table cleared, back to the first member | `orderMenu`, `remark` | **harness** | same |
| The order (`LAB_0C3F`): `A+10` = the value (attack mode, parry option, spell word, item, member), `A+12` = -1, `A+30` = the option, `A+31` / `A+32` = group and member. The member comes from `LAB_0B5C` (`CODE+0x1b3a4`): the member's own column order (A4-31774 + 5 p) over the formation grid, skipping members already marked unless the count reaches p, else the first unmarked; 10 passes, then the game hangs | `orderMenu`, `Run.memberIn` | **harness** | same |
| The attack kind `A+12` for a fight: bare-handed `LAB_0C00` over `+255`; a secondary of type 2 / 0x0c / 0x10 gives 4; a secondary of type 0 / 1 with `+269` = 1 (or a front member aiming at groups 1..2) draws `LAB_0C00` over `+271` up to 10 times while it gives 4 | `orderMenu`, `pickBit` | **harness** | same |
| The confirm menu (messages 0xdb2 / 0xdb3 + k): accept, go back to the last member (re-mark as backup), restart; then the last pass: a member with `A+15` set runs (`A+30` = 7) when `Random(100) > rec+306 + 80`; parry and move keep only roll 1; non-fight orders and fights without a kind lose rolls 2..4 (fight: rolls 2 and 4) | `orderMenu` | **harness** | same |
| The key map's codes from the Amiga keyboard (cursor keys 8..11, Return 13, Esc 27) | `remake/menu.ts` `MENU_KEYS` | **hyp** | - |
| The input mode A4-18598: set at `CODE+0x4960` / `CODE+0x131b2` from bit 4 of A4-18600 and A4-29898 = 1 (the mouse setting) | engine: mouse mode | **code** (where) / engine choice (value) | - |
| The spell pick `LAB_0B92` and the item pick `LAB_0BE4` | stubbed in this pass's vectors; ported in pass 14 | **harness** (section 19) | `combat-picks.ts` |
| Party record write-back during a fight: `LAB_0DFE` -> `LAB_0D6A` after each party action, after a melee hit on a party member, and in the spell engines | `combat-sim.ts` `gameRound` (`writeBack`) | **code** | - |

### 18.2 In the remake

**Engine** (`remake/engine.ts`, `remake/menu.ts`). A fight opens with `FightInfo.menu = { rng0, inputs, mouse }`, and every round after it opens a new one. `menuKey` (the game's key code) and `menuClick` (pixels) append an input; the routine is replayed from `rng0` on a copy-on-write layer over the engine memory and a copy of the generator, on a screen without fonts built the way `LAB_0C9F` builds it. While it waits, nothing reaches the engine state, and the view shows the wait (`view().fight.menu`: prompt, member, regions). When it ends, its writes (orders, table, generator) are committed and the round runs through `CombatWorld.gameRound({ ordered: true })`, which skips the stand-in party plan. A save holds only `MenuInfo`, so a restore reaches the same wait. An input on which the game would hang (`LAB_0B5C`) is refused. `plan` / `planAll` / `round` remain for tests and debugging; `round` still uses the stand-in plan and then opens a new menu.

**Record write-back (correction to the engine, code).** The menu reads the party records (condition `+417`, statuses), so they must follow the fight. In the game `LAB_0DFE` (`CODE+0x225f8`) starts with `LAB_0D6A` (`CODE+0x20bfa`), which copies a member's combat struct into its record field for field as `LAB_0A02` does (HP, stamina, condition, the ten counters, poison), then redraws the member's box. It is called after every party action (the round's `psync`), at the end of the melee resolver for a party defender (`CODE+0x20b94`), and by the spell engines (e.g. `LAB_0E4F` at `CODE+0x235d8`). `CombatWorld.gameRound` logged these and did not run them, so a member killed in a round still had condition 0 in its record. The party sort after the round (`LAB_0A03`) left the dead in the front rank, and with the menu's reach rules the fight could stall. `gameRound` now runs the write-back (`endcombat.ts` `writeBack`) at all three points, for both the menu and the stand-in plan. Fights against the debug encounters now end sooner, often with a wipe of the template party.

Stand-ins (engine choice):
- the spell pick: the member's first known spell its realm's points pay for, at power 1, aimed at group 1;
- the item pick: none, so the option menu comes back.

**Shell.**
- `screen-view.ts` replays the menu on the live screen after the round start.
- `view-factory.ts` sends a click in a fight to the engine as `menuClick`; `surface.pick` names the menu's region.
- `keys.ts` gives the cursor keys, Return and Esc to the menu as the game's codes; Space and F / H / Z / C stay debug orders.

Browser run (`?w6start=stub`; screenshots in the gitignored `build/w6-screen4/`), with orders given by clicks only:
- Debug M: a goblin fight that wiped the template party in one round (15 clicks).
- Encounter 1, started through `__w6Shell.command`: won in three rounds (47 clicks), back to exploring.
- No console errors.

The group pick lists the first n groups whether or not anyone in them still stands, as the game does. A player who keeps picking an empty group gets rounds with no party attacks.

### 18.3 Open

- ~~The spell pick `LAB_0B92` and the item pick `LAB_0BE4`; the blink `LAB_0AFA`~~: done in pass 14 (section 19). The frames in the menu's waits (`LAB_0AFD`) other than the blink are still not drawn.
- What the pseudo-record's `+15` (the run test in the last pass) and `+43` (the back-row / option-6 flag) mean.
- The real values of A4-18598 from the user's settings; the keyboard's codes (18.1, hyp).

### 18.4 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/screen4.py tools/wizardry6/oracle/generated/screen4-full.json --n 400 --seed 11`; committed sets with `--n 80 --seed 4` into `oracle/screen4-vectors.json` and `--n 40 --seed 5 --retail` into `oracle/screen4-retail.json`. Then `W6_SCREEN4=tools/wizardry6/oracle/generated/screen4-full.json npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/screen4.test.ts`.

## 19. Pass 14 (2026-12-14): the spell pick and the item pick

The order menu `LAB_0C05` calls the spell pick `LAB_0B92` (`CODE+0x1bba8`) for option 3 and the item pick `LAB_0BE4` (`CODE+0x1cb96`) for option 4, both with (the group window A4-15184, the member). Those are their only callers (`CODE+0x1da88`, `CODE+0x1dab2`). Both are harnessed whole under Unicorn (`oracle/screen5.py`: kinds `spell` and `item` call the pick alone, kind `menu` runs `LAB_0C05` with both picks real; screen4.py's `Emu4` now takes `picks=False` to leave them unstubbed) and ported in `tools/wizardry6/combat-picks.ts`. Each vector's script mixes keys, clicks and blink frames; compared at every input wait are the display hash and the region table, and at the end the return value, every member's pseudo-record, the table A4-10534, the blink state A4-10596..-10535 (the window address A4-10594 left out; retail: a hash, the buffers hold message text), the generator and the sounds.

### 19.1 What the game does (harness)

**Spell pick.** Two windows: the realm panel (0, 18, 23 x 7, priority 0x19) and the list (22, 19, 18 x 6). The panel is drawn by `LAB_0B83`: its frame from the 49-entry table A4-31206 (x, y, character, end | direction << 7, written straight into the cells by `LAB_0B7A`), the six realm icons (font 2, characters 0x23..0x28) and the cancel cell (0x22) at (13, 3), each realm's spell points (record `+40 + 4 realm`, 3 wide, in the realm's pen from A4-31916), the power digits 1..6 and the cost label. Then three stages:

1. *Realm.* Regions 0-5 are the icons, 6 the cancel cell. Keys move on a 2 x 3 grid of icons (up / down by 1, left / right by 3, right from the second column goes to the cancel cell). On each new realm the list shows the spells of that realm the member knows (record `+392` bits, in spell-table order, `LAB_0B89`) and the realm's name; a realm with no known spell cannot be taken. Enter (or a click on the current icon) goes on; the cancel cell returns -1.
2. *Spell.* Five rows around the selection (`LAB_0B8C`), the selected row in the realm's pen padded to column 17; the cost (spell-table byte 2 = SP per power level) at (18, 5), or three asterisks when it is above the realm's points. Regions: the six icons (back to stage 1 on that realm), the cancel cell (returns -1), the list's up / down arrows and its middle row (take).
3. *Power.* Power 1..max, max = level `+36` - spell level (table byte 1) + 1, clamped to 1..6; power 0 is the cancel cell. The cost is SP per power x power. A choice is accepted only when the cost of the power shown is within the realm's points (the test uses the cost computed at the top of that pass of the loop).

Then the target, by the spell table's byte 4 (new: the target kind): 1 = a party member (the member pick `LAB_0B45` with message 0xe19, writes `+31` = 0 and `+32` = the member), 2 = a monster group (the group pick `LAB_0B22` with 0xe13, writes `+31`), other values no target. A cancelled target returns -1 (the menu then asks again). The result is (power << 8) + spell; `LAB_0C05` writes it to `+10`.

**Item pick.** A title window (0, 19, 19 x 5) with the cancel entry and a list window (20, 19, 20 x 5). The names are copied on the routine's frame from each slot's item record (LoadRecord section 1, the record's leading text), the count beside a name only when the item's kind is stackable (A4-31716[kind] = 1, record `+70`), and the slot's mark tile (`+69` + 1, font 4) at column 18 (`LAB_0BDB`). Keys: up / down move in the list, left goes to the cancel entry, right comes back; regions: the middle row (take), the arrows, the cancel text. A taken item with a spell word (item record `+28` != 0; spell = word mod 256, the remainder sign as DIVS) asks for its target by the same table byte (0xe1a / 0xe14). Returns the slot, or -1.

**Blink `LAB_0AFA`.** A4-10596 is the phase (-1 = off); the blink writes string A4-10582 + 24 phase in pen A4-10586 + 2 phase (pens >= 16 are tile fonts pen - 15) at (A4-10590, A4-10588) of the window at A4-10594, then flips the phase. `LAB_0B09` (every input wait) runs it once on entry when it is on, and in its loop after `LAB_0AFD` when the frame state A4-15132 is -2 and the frame counter A4-11736 is the one saved on entry. The spell pick sets it on in all three stages (the icon or cancel cell against a 'c' in colour 5, the selected row against blanks, the power digit against a blank) and off at every exit; the item pick does not use it.

### 19.2 Grades

| Area | Grade | Where |
|---|---|---|
| Spell pick `LAB_0B92` with `LAB_0B83`, `LAB_0B7A`, `LAB_0B73`, `LAB_0B76`, `LAB_0B89`, `LAB_0B8C`, the number printer `LAB_0038` | **harness** | `combat-picks.ts` `spellPick`, `putNumber` |
| Item pick `LAB_0BE4` with `LAB_0BDB` | **harness** | `combat-picks.ts` `itemPick` |
| Blink `LAB_0AFA` and its calls in `LAB_0B09` | **harness** (the state and picture after each frame) | `combat-menu.ts` `Run.blinkStep`, input `{ tick }` |
| Order menu `LAB_0C05` with the real picks | **harness** | `combat-menu.ts` `orderMenu` |
| Spell-table byte 4 = target kind (1 member, 2 group) | **harness** | `combat-picks.ts` `aim` |
| The blink's rate in real time (every 2 animation frames, 2 x `FRAME_MS`) | **hyp** | `remake/view-factory.ts` `BLINK_MS` |
| Out-of-combat casting `LAB_1D0D` does not use these picks (it calls its own picker `LAB_1CCB`) | **code** | 19.4 |

Vectors (synthetic fonts, text, tables and item records): `oracle/screen5-{spell,item,menu}-vectors.json`, 40 seeds each; retail (the user's Bane tables, fonts, messages and scenario.dbs items; hashes and numbers only): `screen5-*-retail.json`, 12 each. Null controls in `__tests__/screen5.test.ts`: the spell points, the spell table's realm bytes, an item record, a click moved off its region, and a script with its blink frames removed all change the result.

### 19.3 In the remake

`orderMenu` runs the real picks; `MenuCtx.picks = 'stub'` keeps the pass-13 behaviour for screen4's vectors, and the engine's debug `round` command keeps its stand-in party plan. The engine passes the user's scenario.dbs item records (`menuItem`), so casting and using an item in a fight go through the same `menuKey` / `menuClick` inputs, replayed from the round's snapshot and saved as before (`MenuInfo.inputs`; the spell stand-in in `remake/menu.ts` is gone). Blink frames are never stored: the shell's view counts them since the menu's last input while the wait's prompt is `realm` / `list` / `power` and replays that many (mod 2) after the inputs, for the display only. The round then executes the orders (`gameRound({ ordered: true })`: cast through `castAction`, item use through `useItem`, both harness-verified in earlier passes).

### 19.4 Open

- ~~Out-of-combat casting and item use~~: done in pass 24 (section 29). Correction: `LAB_1D0D` / `LAB_1CCB` (one caller, CODE+0x4fd3c) are the chest menu's SPELL option, not the camp's; that picker is still open (`w6-chest-spell`).
- The frames of `LAB_0AFD` other than the blink, and the blink's true rate.
- The meaning of pseudo `+15` / `+43`; A4-18598 from the user's settings.

### 19.5 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/screen5.py KIND OUT.json [--n N] [--seed S] [--retail]` for KIND in `spell`, `item`, `menu`. Committed: `--n 40 --seed 11` into `oracle/screen5-KIND-vectors.json`, `--n 12 --seed 5 --retail` into `oracle/screen5-KIND-retail.json`. Full sets: `--n 300` into `oracle/generated/screen5-KIND-full.json`, checked with `W6_SCREEN5_KIND=<file> npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/screen5.test.ts` (`W6_SCREEN5_KIND_RETAIL` for retail sets).

## 20. Pass 15 (2026-12-14): the remaining entity kinds, the treasure spot, the NPC entry

The entity kinds that pass 7 (12.4) left stubbed are harnessed one handler at a time under Unicorn (`tools/wizardry6/oracle/entities2.py`, one maker per handler, the world synthetic: random section-3 entity block, random section-2 maze block with 8x8 region origins, random party; no retail byte is in a vector, and a test checks that no footprint address lies in the DATA hunk's initialised part, A4-32766..A4-30374) and ported in `tools/wizardry6/entities2.ts`. Presentation callees are stubbed and logged (the message box `LAB_05B1`, the row-18 line `LAB_078D`, delays `LAB_0784`, portraits `LAB_0751`, the member line `LAB_0600`, the notice window `LAB_05DF`, sound load `LAB_057F`, gate animations `LAB_0638` / `LAB_063F`, the member pick `LAB_0768` (scripted), the fountain's result line `LAB_069A`, the treasure message `LAB_1B83`, and the JT sound / redraw / message-fetch / flush / 3D-view / present calls). Each vector is compared on the bytes written, the logged calls in order and the generator state; every maker has a null control (a perturbed port disagrees) and a branch-coverage check.

### 20.1 Census (scenario.dbs section 3, 14 levels x 144 slots)

Slots per kind (a cell can hold several slots; kind 0 = empty). Kinds 17 and 18 have handlers but no slot; kind 19 has slots but no handler (the dispatcher skips it); 14, 15 and 20 are unused.

| Kind | Slots | Handler | What it does | UI it needs | Status |
|---|---|---|---|---|---|
| 1 | 262 | `LAB_05D4` | teleport | none | harness (earlier) |
| 2 | 27 (L0 4, L1 7, L2 2, L7 1, L8 11, L9 1, L13 1) | `LAB_05BB` | spinner / pusher (20.2) | row-18 line, delays | **harness**, wired |
| 3 | 92 | `LAB_05DA` | treasure spot: state 0x15 (20.3) | message box, then chest / loot screens | harness (pass 7) + 20.3 |
| 4, 5 | 70, 36 | `LAB_062F`, inline | scripted encounter; kind 5 sets state 0x12 (20.4) | encounter / NPC module | harness (pass 6) |
| 6, 7, 16 | 4, 64, 269 | `LAB_0685`, `LAB_05EA`, `LAB_062B` | key switch, door state, flag spot | message box | harness (earlier) |
| 8 | 86 | inline, `LAB_05E0` when word +0 <= 0 | message box, or the scouting check (20.2) | message box / notice window | **harness**, wired |
| 9 | 69 (L0 3, L3 5, L4 29, L6 14, L7 13, L9 3, L11 2) | `LAB_061D` | pit / hazard (20.2) | message window lines, delays | **harness**, wired |
| 10 | 12 (L2 3, L3 2, L4 2, L6 1, L7 2, L9 2) | `LAB_05F1` | wall changer | none (redraw) | **harness**, wired |
| 11 | 145 | `LAB_05F6` | flag gate | none | **harness**, wired |
| 12 | 29 (L0 1, L1 5, L3 5, L6 14, L7 2, L8 2) | `LAB_0674` | a puzzle: picks from a list, on the menu routine `LAB_07D2` | menu prompt | harness (44) |
| 13 | 3 (L0 1, L2 1, L13 1) | `LAB_068C` | a typed-word riddle (typed line `LAB_058B`) | typed line | harness (44) |
| 19 | 98 | none | nothing (no table entry) | - | data |
| 21 | 74 | `LAB_0643` | gate (wall + bars + animation) | animation | **harness**, wired |
| 22 | 20 | `LAB_0664` | random flag clear | delay | **harness**, wired |
| 23 | 102 | `LAB_066A` | feature changer | none (redraw) | **harness**, wired |
| 24 | 18 | `LAB_0695` | global-flag switch | none | **harness**, wired |
| 25 | 11 (L0 1, L1 2, L2 2, L5 1, L8 2, L9 1, L13 2) | `LAB_069B` | fountain (member pick loop) | member pick, result line | **harness** (body), pick wired as a command |

### 20.2 What the handlers do (harness)

Slot fields: W0 = word `+0`, W1 = word `+288`, E = word `+576`, OP = byte `+1584`. `field(v, pos, width)` = JT -32472. Every handler re-reads the slot through the cursor `-18148` at each use: a flag write can land on the cursor word itself (level 12's transient flag table, `-18290 + 120`, runs into `-18148`), and the game then reads the next fields through the changed cursor (found by a vector; the port does the same).

- **Region resolver `LAB_045D`** (JT -32388, `CODE+0x8f14`): absolute cell (X, Y) -> (region, local x, y), trying the given region, then the last one found (`-18342`), then the next ones round to 12; unsigned bounds against the origins at L2 `+480` / `+492`. A start region outside 0..11 loops forever (the harness skips such worlds). `LAB_0632` passes an uninitialised local as the start region; the harness records it, the remake passes the party's region (any 0..11 finds the same cell).
- **Kind 24** `LAB_0695`: the flip of the two trigger flags (W1, OP) with the sense of global flag W0 (table `-30150`), then the fired mark with mode E 0-1.
- **Kind 22** `LAB_0664`: delay 5; `n` = E 0-7; threshold = OP, or `Random(n)` when OP is 0; flag W0 when `Random(n)` is below the threshold, else W1, is cleared (E bit 8: in the persistent table too); mark mode E 9-10.
- **Kind 11** `LAB_05F6`: OP > 0 = a sound; when flags W0 and W1 both equal E bit 15, flag E 0-7 of level E 8-11 is cleared / set / toggled by E 12-13 (3 = left alone) and, with E bit 14, copied to that level's persistent table. No fired mark.
- **Kind 23** `LAB_066A`: cell (E x 0-2, y 3-5, region 6-9) takes feature W0 (4 bits at L2 `+504`) and orientation OP (2 bits at `+888`); E bit 10 = view redraw; W1 > 0 = a sound; mark mode E 11-12.
- **Kind 10** `LAB_05F1`: the same cell's north (`+96`) and east (`+288`) wall fields take OP bits 0-1 and 2-3; the cell below and the cell to the left (resolved, skipped when off the map) take OP bits 4-5 in their north field and 6-7 in their east field; E bit 10 redraw, W0 > 0 a sound, mark mode E 11-12.
- **Kind 21** `LAB_0643`: the edge of the cell on side W1 / 256 (0 N, 1 E, 2 S, 3 W; S and W through the neighbour) becomes 1 (doorway) or, with E bit 11, 2 (wall); with E bit 10 the bars (feature 7, `LAB_0632`) are put on / taken off both cells beside the edge (only over feature 0 / 7). E bit 12 = shown: by the side relative to the facing, the animation `LAB_0638` (facing W1 % 256, picture W0) or `LAB_063F` frames with the 3D view and present calls between; not shown: sound 3 or 4 and delay 2. A non-zero trigger index marks it fired in both tables.
- **Kind 8** with W0 <= 0, `LAB_05E0`: with `-18130` > 0, `Random(100) < -18128` sets `-18308` = 1 (the top strip's eye). Then members in a random order (`Random(party)` redrawn until unvisited); the first one able to act (`+417`, `+292`, `+293` all 0) with `Random(level x 10 + 110) < +319` (scouting, unsigned) gets the notice window `LAB_05DF` and the check ends.
- **Kind 9** `LAB_061D`: type E 8-11 = 4 kills the party (`LAB_078E(0x2710)`: row-18 line, every member condition 3, HP and stamina 0, state 8). Otherwise: `-10920` = 1; OP = a sound (14 and above through the loaded sample, `LAB_057F` when `-15098` differs); W0 > 0 the message box; the window opens. E bit 12 with `-18118` > 0 makes everyone immune to the damage (message 0x808). Per member: a save when `Random(54) <= +304 - E 4-7` (unsigned); a member who fails takes (E 4-7) d (E 0-3) damage unless immune (resist W1: `Random(100) <= +338+W1 - 3 x E 4-7` avoids it; `LAB_060E`, death at 0 HP through `LAB_060A(0x1490, 0, 3)`), then type 1..5 sets condition `type` (`LAB_060A`, message 0x148d + type, resist W1) and types 6..15 raise status counter type-6 by (E 4-7) d 10 + E 4-7, capped at 250 (`LAB_0614`, message 0x147c + type, the resist lowered by 3 x E 4-7; counter 5 also sets `+420`). Mark mode E 13-14. The dice helpers `LAB_05B7` / `LAB_05B4` park {base, count, sides} at `-30374`. These are the chest trap's helpers of 12.2 with the hazard's own resist rule and presentation.
- **Kind 2** `LAB_05BB` (run by the dispatcher only while the moved flag `-10896` is set): W0 > 0 = a row-18 line; W1 = the delay between moves; E 0-7 times: a random allowed direction (E bits 8-11; `LAB_05B8`: `Random(4)`, then the next allowed one); with E bit 12 the party turns step by step towards it (E bit 13 = clockwise, one turn less when OP is 0), then faces it; OP > 0 pushes it OP cells that way (`LAB_07A3`; E bit 14: `Random(OP) + 1`); off the map the party dies (`LAB_078E(0x7e6)`), else the scan restarts on the new cell. **Correction** to 12.4: kind 2 is this spinner / pusher, not a message form.
- **Kind 25** `LAB_069B`: OP is written to `-18312` (the facing gate) and the fountain acts only when the party faces it; W0 > 0 the message box. Then the member pick `LAB_0768(0x7ff, 1)` until it returns -1 (then a flush). For a living member: roll = (W1 / 16) d (W1 % 16) + W1 / 16 once; each set bit k of E: 0 stamina + roll, 1 each spell-point pool + a fresh roll, 2 HP + roll (clamped to the maxima), 3 poison cured, 4 / 6 counters cleared, 5 condition 2 -> 0, 8 stamina - roll (at 0: counter `+292` += `Random(6)` + 6), 9 the pools - fresh rolls, 10 HP - roll (at 0: dead), 11 poison (level W1 / 16), 12 / 14 counters raised to roll, 13 condition raised to 2. The result line is message 0x800 + 1 (any bit 0-6) + 2 (any bit 8-14).

### 20.3 Kind 3 is a treasure spot (correction)

12.4 called state 0x15 "an event / shop state". It is the treasure step. The top-level dispatcher (`CODE+0x1558`, 24 states) sends states 15 and 21 to `LAB_1B3A` (JT -32160): state 0x16, then `LAB_1DA4` (ported as `chestTreasureStep`), which with `-15296` != -1 sets `-18608` = 0x15 and calls `LAB_1D76`: `ReadSection(7, -15296)` (the 40-byte treasure record), `-15296` = -1; when the record's byte 39 is above 0 a chest comes first (`LAB_1D5C`: `-3128` = byte 39 - 1 for 1 and 2, the trap pick `LAB_1C31` of 12.2, the chest screen; leaving returns before the roll); then the roll (11.4), and with `-18608` = 0x15 the spot's after-step **`LAB_1D52`** (harness): W1 > 0 a message (`LAB_1B83`), flag E 0-7 cleared (E bit 11: persistent too), mark mode E 9-10 sets the slot's trigger bit (without the zero test of the usual fired mark). The chain around `LAB_1D52` is **code**; the pieces (`chestTreasureStep`, `pickTrap`, the roll, `LAB_1D52`) are harnessed.

### 20.4 NPC talk and shops: the entry (code)

No entity kind leads to a shop or a talk screen directly. Kind 5 (inline in the dispatcher at `CODE+0xea30`) writes its operand to the encounter id (`-18306`) and sets state **0x12**; the top-level dispatcher sends state 18 to JT -32202 = **`LAB_1811`** (`CODE+0x41ac2`), a module of about 10,400 lines (to `LAB_1B3A`) that reads scenario sections 1, 5, 6 and 7 and sets the state to 10 (a fight), 5 (back to exploring) or 6. This is the NPC meeting (talk, trade, fight or leave), mapped in section 22 (pass 17). The combat entry already treats a fight that comes from state 0x12 differently (no entry line, 17). Since pass 17 the remake runs the meeting (an `npc` mode) instead of a fight. Other top-level states with their own modules: 12 `LAB_0AC0`, 13 `LAB_0DF2`, 16 `LAB_1042`, 17 / 22 `LAB_1294`, 19 / 20 `LAB_1DA6` (JT -32328, -32322, -32316, -32310, -32154); their writers are the main loop's commands (`LAB_089A`..`LAB_089C`), combat and the camp, not entities.

### 20.5 Kinds 12 and 13 (puzzles)

Done in pass 36, section 44.

### 20.6 Grades

| Area | Grade | Where |
|---|---|---|
| Kinds 2, 8 (`LAB_05E0`), 9 (with `LAB_060A` / `LAB_060E` / `LAB_0614` / `LAB_078E`), 10, 11, 21 (with `LAB_0632`), 22, 23, 24, 25 (the loop body, the pick scripted), the resolver `LAB_045D`, the step `LAB_07A3` | **harness** | `entities2.ts`; `oracle/ent-*-vectors.json`, 150 each; `__tests__/entities2.test.ts` |
| Kind 3's after-step `LAB_1D52` | **harness** | `entities2.ts` `treasureSpotTaken` |
| State 0x15 chain `LAB_1B3A` -> `LAB_1DA4` -> `LAB_1D76` -> `LAB_1D5C` / roll / `LAB_1D52` | **code** | 20.3; `remake/engine.ts` `treasureSpot` / `takeTreasure` |
| The turn rescan: turning to face `-18312` sets `-10896` and rewinds the cursor (`CODE+0x140d8`); the level load sets `-18312` = -1 (`LAB_0741`, `CODE+0x1045a`) | **code** | `engine.ts` turn |
| The fountain pick `LAB_0768(0x7ff, 1)` offers every member; the prompt opens after the cell's other slots | **hyp** | `engine.ts` fountain mode (the ported member pick by keys or clicks since 2026-12-24) |
| State 0x12 -> `LAB_1811` = the NPC module | **code** (entry), content **open** | 20.4 |
| Kinds 12, 13 | harness | 44 |

### 20.7 In the remake

`runEntity` runs the ported handlers; their message box and row-18 lines go through the existing message layer, the message-window lines become `message` events with `routine: 'window'` and their `parts` (text and pen; drawn by `msg-layer.ts` since 2026-12-24), the notice an event `notice`. A successful step sets the moved flag `-10896` (so kind 2 runs, as in the game); kind 2's moves and turns are read back into the pose (`pushed`, `spun`). The walls the movement reads are rebuilt from the maze block in memory (`planesOf`, cached per state and level, dropped when a handler changes the block, `map-changed`); saves carry the memory, so the edits persist. The 3D view still draws the level files (TODO `w6-remake-view`). State 8 ends the game (`party-wiped`). The fountain is a mode: `drink` (a member) and `fountainLeave` commands (keys 1-6 + Return, L / Esc). State 0x15 reads the real section-7 record: a chest when byte 39 > 0 (the existing chest commands; opening runs the roll and `LAB_1D52`), else the roll at once. Turning to face a gated entity rescans the cell.

### 20.8 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/entities2.py KIND OUT.json [--n N] [--seed S]` for KIND in `k2 k8 k9 k10 k11 k21 k22 k23 k24 k25 k3post`. Committed: `--n 150 --seed 2` into `oracle/ent-KIND-vectors.json`. Larger sets: write them to a folder as `KIND.json` and run `W6_ENT_DIR=<folder> npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/entities2.test.ts`. Engine checks on the user's files: `npx vitest run --maxWorkers=2 tools/wizardry6/remake/engine.test.ts -t "pass 15"`.

## 21. Pass 16 (2026-12-14): the 3D view on live memory

### 21.1 What the view renderer reads (harness)

`LAB_0554` (`CODE+0xa810`, JT -32364; `LAB_057D` = it plus the present, JT -32358) run under Unicorn on 560 random poses (40 per level) with a read and a write hook on the DATA hunk: every byte read before the routine wrote it is an input. Inputs: the pose words `-18338` / `-18336` (absolute x / y), `-18334` / `-18332` / `-18330` (local x / y, region), `-18328` (facing); the level `-18340`; the window handles `-18502` / `-18466`; the maze block pointer `-18462` and through it the block's wall planes A / B (+96 / +288), region origins (+480 / +492), feature (+504), orientation (+888), flagP (+1082) and flagQ (+1178) (the reads at +1078..+1080 are `GetBitField`'s second byte past the orientation plane, masked off); the torch frame `-11736`; the door-opening frame `-11728`; the resident-picture tables at `-14754..-14684` and `-14438..-14376` (filled when MON01 / MON02 are loaded at start-up) and constant tables in the initialised DATA part. `-18308` and the six effect words `-18138..-18118` are read too, but only by the top strip `LAB_054D` (`CODE+0xa72c`) that `LAB_0554` calls at its end (window `-18466`, outside the viewport). Everything else it reads it wrote itself (the lanes and the deferred queue at `-11440..-11128`, `-10922`). Not read: the kind-7 door states `-18146`, the moved flag `-10896`, levitation `-18136`, the party, the light.

So a door is drawn from its wall code alone: code 3 is a closed leaf before, during and after the party passes it, and the door states `-18146` (set by kind 7, cleared by every step) only decide whether TryMove lets the party through. What the engine changes and the view must show is the maze block (entity kinds 10, 21, 23, section 20.2) and the two frames.

### 21.2 The torch frame (code)

`-11736` is flipped ((f + 1) mod 2) and the view redrawn (`JSR -32358`) on the iteration where the tick counter `-11722` is 0, in every wait loop of the maze: the exploration key wait `LAB_0798` (`CODE+0x1120c`, the main loop's `CODE+0x14086`), `LAB_0784` (`CODE+0x10fb4`), `CODE+0xb3c0`, `CODE+0xb5ce`; the other iterations run `LAB_072B` (20 ms); the counter runs mod 10. The main loop clears `-11722` before the forward move (`CODE+0x1409a`) and before a turn (`CODE+0x140b4`), so the frame flips right after the command. The intro / camp loops at `CODE+0x5b26`, `0x5bbc`, `0x68c8` flip it for `LAB_036C`'s picture, not the maze view. The frame picks the torch cel (`0x9eaa`, `0xa304`: cel + frame) and **phases the alt floor**: its mirror branch is taken when (pose parity `-11434` + `-11736`) mod 2 is 1 (`0x0a11c-0x0a146` in `0x9b58`, `0x0a478-0x0a4a2` in `LAB_0528`). **Correction:** the walker used the pose parity alone (right only at frame 0); `view-model.ts` now adds the frame (harness, below).

### 21.3 The door-opening frame (code; picture harness)

TryMove (`LAB_07C0`, state 0, code 3 straight ahead, `CODE+0x11736`): sound 4, `-11728` = 1, redraw, sound 13, `LAB_005E(2)` (20 x 10 ms timer requests, `LAB_0172`), `-11728` = 2, redraw, `LAB_005E(2)`, `-11728` = 0, the step. In `0x9b58` (code 3, the front column `12(A5) == 1`, depth 0): a frame above 0 pushes MON02 cel 15 + frame (16, 17) as a kind-2 record at the section-8 hotspot instead of the leaf (`0x9c22-0x9c46`); a negative frame pushes nothing (`0x9c56`); in the lateral columns the leaf is pushed only beyond depth 0. `export-dungeon-slots.ts` writes the two cel slots (`cel:2:16:front:0`, `cel:2:17:front:0`) and `buildViewItems(..., torchFrame, doorFrame)` takes the frame.

### 21.4 Parity on live memory (harness)

`oracle.py live` renders `LAB_0554` after reloading the level block and applying bit-field writes (LSB-first, as `GetBitField`), with `-11736` and `-11728` set; `oracle/live-view.ts` renders the same case in the remake (`live-planes.ts` -> `view-model.ts` -> the package) and `oracle/live-view-gen.ts` compares the 176 x 112 viewports. Case classes: **synth** (random poses on all levels, 1-8 random writes to walls, feature, orientation, flagP / flagQ, three quarters on cells in view and the rest anywhere in the block, random torch frame, a quarter with a closed door written straight ahead and a door frame -1..2); **door** (closed doors straight ahead on the static maze, frames 1 and 2); **torch** (poses with a torch lane drawn, frame 1); **entity** (each of the 167 slots of kinds 10, 21, 23 whose handler changes the block, run by the engine with the party on the slot's cell and the cursor on the slot whatever its trigger flags, `runMapEditSlot`; the edited cells in four facings and from one and two cells back). Result:

| Class | Cases | Equal | Null: level-file planes differ | Null: frames 0 differ |
|---|---|---|---|---|
| synth | 2,000 | 2,000 | 902 | 497 of 1,201 with a frame |
| door | 532 | 532 | - | 530 |
| torch | 95 | 95 | - | 95 |
| entity | 2,322 | 2,322 | 1,172 | - |

The engine's own view planes after each handler equal the planes the case renders (167 of 167). Before the alt-floor correction (21.2), 5 of the first 40 synthetic cases differed, all with torch frame 1 on levels 8, 10 and 12.

| Area | Grade | Where |
|---|---|---|
| The view's inputs (21.1) | **harness** (census) | this section |
| Planes from the block in memory; feature / orientation / flags of edited cells; the door-opening cels; the torch frame and the alt-floor phase | **harness** | `live-planes.ts`, `view-model.ts`; `oracle/liveview-vectors.json`; `__tests__/live-view.test.ts` |
| The opening's sequence and its 200 ms holds; the torch flip on the tenth wait-loop iteration and after a move / turn | **code** | 21.2, 21.3 |
| The length of a redraw iteration (taken as one 20 ms tick) and the timer latency; the flip after commands other than forward and turns | **hyp** | `view-factory.ts` |

### 21.5 In the remake

The engine rebuilds every plane from the maze block in memory (`planesOf`, now feature, orientation and the flag planes as well as the walls; `viewPlanes(st)` for the view). The shell's view (`view-factory.ts`) hands the walker renderer (`Wizardry6View.setLive`) the live planes for the level shown, the torch frame and the door frame each frame, so walls, gates and features changed by entities show at once, in exploration and behind the monsters in a fight (the fight's view window is taken from the same picture). A step through a closed door (`door-open`, now with the pose before the step) shows frames 1 and 2 at that pose for 200 ms each, then the new pose; the screen and the command's other events (the arrival's messages, a fight) are held until then, as the game is inside TryMove. The frames are drawn on the planes after the command (an arrival edit on the far side would show one step early; hyp that none matters). The torch flips on the message layer's tenth tick (the `-11722` model) and right after a move or turn. Sounds 4 and 13 of the opening are not played (no W6 sound yet). The view never draws a door open: there is no such picture in the game. Checked in headless Chromium against the dev server (`?launch=wizardry6&w6start=stub`, `window.__w6Shell`): the opening of the level-1 door at (5, 2) east, and slot 42 of level 4 (kind 23) changing the alcove seen from (16, 5) east; no console errors.

### 21.6 Rerun

Re-run `npm run w6:slots` first: the slot table gained the two door-opening cels (an older `slots.json` fails the door vectors). `npx tsx tools/wizardry6/oracle/live-view-gen.ts --synth 2000 --per-level 40 [--commit]` (about 3 minutes; writes `oracle/generated/liveview-full.json`, and with `--commit` the 574-vector subset `oracle/liveview-vectors.json`: 160 synth, 40 door, 40 torch, 2 poses per entity slot; hashes only, entity edits recomputed). Test: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/live-view.test.ts` (committed hashes, null controls, the engine's planes, and a fresh 30-case oracle sample when the venv is there). The census: a read / write hook on `DATA_BASE..DATA_BASE+0x8010` around `render_walker_pose` (as in 21.1).

## 22. Pass 17 (2026-12-14): the NPC meeting module, round 1

### 22.1 The module (code)

State 0x12 (entity kind 5; its operand is in `-15102`) runs JT -32202 = `LAB_1811` (`CODE+0x41ac2`): `-10596 = -1` (no blink), `-8816 = -15102` (the NPC's index n), then `LAB_1A1F` (`CODE+0x47a4a`), and returns 0; the main loop then dispatches on `-18610`. The module proper is `LAB_1811`..`LAB_1A1F` (`CODE+0x41ac2..0x47ade`); `LAB_1A20`..`LAB_1B35` after it is the talk unit (typed keywords, 22.6); the menus and the scene use a helper module `LAB_1709`..`LAB_1810` shared with other screens.

`LAB_1A1F` in order:

| Step | Routine | What it does |
|---|---|---|
| 1 | (inline) | `-7876` (long) = 0, `-8800` = 4 |
| 2 | `LAB_1A13` | message 0x5dc into `-7886` (the menu's key string: the codes of Esc, the four cursor keys, Return); state `-18610` = 5; 12 scene entries of 0x18 bytes allocated into `-15238 + 4k` (byte +20 = 0xff); `-15190` = 0, `-15132` = -2; the 2 x 5 formation grid `-15160` cleared; `-15092..-15090` = 0xff; the 10 x 5 words `-9060` cleared; `-8960` = 0; ReadSection(5, `-8958`, n) (the NPC record); the NPC's saved word `-30142 + 2n` copied to `-8798`; the gift sum `-8812` (long) = 0 |
| 3 | `LAB_194A` | the NPC's picture (`LAB_1764`, record `+135`), its sound (`+140`; 14 and up loads a sample), the scene set-up (not ported) |
| 4 | `LAB_1A0D` | the stock roll (22.3), then `LAB_1982` / `LAB_1985` |
| 5 | JT -32178 `LAB_1B2C` | the talk unit's init: message tables into its own buffers, a few NPC words copied (not ported; no menu state) |
| 6 | (inline) | row 18 refilled, the exploration command window `-18474` deferred, the name window (20, 19, 20, 5, priority 10, border -1) into `-15188`, `LAB_1763` draws the name (record `+0`, colour 14, between two corner glyphs) |
| 7 | `LAB_19EB` | the meeting loop (22.2) |
| 8 | (inline) | the name window closed, row 18 refilled, the command window back, `LAB_1A1A` frees the scene entries and clears the grid |

Records (field = A4 displacement + 8958):

| Section | Size x count | Layout (what the code reads) |
|---|---|---|
| 5 (NPC) | 142 x 32 | `+0` name (16); `+16` 8 event triggers of 6 bytes {word, byte, byte, event, script} (`LAB_18A5`); `+64` 13-word script table (section-6 indices); `+104..+124` words: `+106` greeting message (`LAB_17B4` when > 0), `+114` price percentage, `+116`, `+118`, `+124` (read by trade and the scripts, not decoded); `+126..+133` 8 always-run script numbers; `+134` the monster fought; `+135` picture; `+137`; `+139` the stock record (section 7, 0 = none); `+140` sound; `+141` flags |
| 6 (script) | 32 per record (count open) | 8 entries of 4 bytes {word operand, byte argument, byte case}: `LAB_1848` reads record `+64`[script] and runs the entries in order through a 45-case jump table (`CODE+0x433c4`); read so far: case 2 the attack (message 0x605, fight, return 1), case 3 the leave (message 0x606, `-8806` = 1, state 5, return 1); the rest round 2 |
| 7 (stock) | 40 | 6 entries of 6 bytes {word first item id, word count, byte kind, byte chance}; only kind 2 entries stock items (the same section holds treasure records, 20.3) |
| 1 (item) | 74 | the item record (`+0` name, `+16` price, `+20` word, `+22` / `+23` bytes, `+54..+58`, `+60` kind, `+61`) |

The party's attitude to NPC n is the signed byte `+360 + n` of each character record.

### 22.2 The meeting loop `LAB_19EB` (harness)

`-8806` (the leave flag) and `-8804` cleared; options all offered; the title (message 0x5e6) loaded; the meeting window (0, 19, 19, 5, priority 0x12, border -4) opened; the greeting box when `+106 > 0`. The acting member starts at 0. Each pass:

1. `-8802` = 0; the NPC's sound when `-8814 > 0`.
2. The always-run scripts: for each of the 8 bytes `+126..+133` that is not 0, `LAB_1848(member, script)`; a result of 1 ends the meeting at once (the scene end `LAB_1776(1)` when `-8806` = 1, the window closed, no closing event).
3. The window filled with blanks, the row-18 line (`LAB_1762`: the divider, message 0xdaf at column 22, the title centred on column 10), the member set to -1, flush.
4. The option menu `LAB_17BB(win, 0x5fa, opts, 1, 1, 6, 3, 5, 0, 0)` (22.5): eight options in columns of three.
5. The option (its member pick is `LAB_17D9(prompt, 1)`; a member must pass `LAB_19E6`: condition `+417` = 0 and the exhaustion bytes `+292` / `+293` = 0, else sound 0):

| Option | Prompt | Action |
|---|---|---|
| 0 talk | 0x5e8 | attitude (below) not 0: the talk unit JT -32166; else `LAB_19A0(0x604)` (a timed row-18 message) |
| 1 trade | 0x5dd | the same gate, then `LAB_19C9` |
| 2 spell | 0x5ea | `LAB_1975(win, member)` |
| 3 use | 0x5eb | `LAB_1972(win, member)` |
| 4 pool | 0x5ef | `LAB_175E`: every member's gold (`+20`, long) summed into the member, the others 0 |
| 5 steal | 0x5e7 | `LAB_19D5` |
| 6 fight | none | each member's attitude byte: above 10 divided by 5, then less Random(5) + 5, not below -100; `-15102` = `+134`, `-15100` = 1, `-15128` = 0, `-8806` = 0, state 10, `-18608` = 0x12; the loop ends |
| 7 leave | none | `-8806` = 1; the loop ends (the loop's condition is the option index 7) |
| -1, 8 and up | | nothing |

   The attitude is the 16-bit sum of the signed byte `+360 + n`, the byte `+306` and the word `-8808`; the gate passes when it is not 0 (`TST.W` / `BLS`: zero only).
6. The reaction (`LAB_1A03`): the member is kept when valid and Random(4) is not 0, else Random(party size) picks one; it is the member the next pass's scripts get.

At the end: `LAB_18A5(0, 6, 0, 0, 0)` after a fight (state 10), else `LAB_18A5(0, 7, 0, 0, 0)` (the event triggers of 22.1 with event 6 or 7; their scripts can still act), the scene end when `-8806` = 1, the window closed. `LAB_1811` returns 0; the next state is `-18610`: 10 = the fight (with `-18608` = 0x12, so no entry line, 17), 5 = exploring; whether scripts leave other values (the module's state 6) is round 2.

### 22.3 The stock (harness)

`LAB_1A0D`: when `+139` is not 0, ReadSection(7, +139) into a local; for each of its 6 entries of kind 2 with a first id > 0, while fewer than 29 items are listed and the count is > 0: Random(100) < chance lists the id; the id goes up by one and the count down by one. A 0 ends the list `-8796` (30 words). `LAB_1982` lists the indices of entries > 0 in `-8736` with their count `-8676`. `LAB_1985`, per listed entry i: ReadSection(1, id), the name copied to `-9758 + 16i`, kind to `-8494 + i`, the word `u8(+22) * u8(+23) + word(+20)` to `-8674 + 2i`, the price `+16` (multiplied by that word, signed, when the kind's byte in the table `-31716` is 1: stackable kinds) times the NPC's percentage `+114`, divided by 100 (signed, truncated), to `-8614 + 4i`; bytes `+61`, `+54`/`+55`, `+56`/`+57`, `+58` to `-8464 + i`, `-8434 + 2i`, `-8374 + 2i`, `-8314 + i`.

### 22.4 No reaction roll (code)

After every option the reaction block computes the attitude in D1, then `TST.W D1` / `BCC` (`CODE+0x47646`): `TST` clears carry, so the branch is always taken. The code after it (`CODE+0x4764c..0x4772a`: a Random(100) test against the attitude, then Random(2): an attack with message 0x605 and state 10, or a leave with message 0x606) never runs. Random(4) / Random(party) before it do run. So an NPC turns hostile only through its scripts (`LAB_1848` case 2, from `+126..+133` each pass or from the event triggers) or the player's FIGHT.

### 22.5 The option menu `LAB_17BB` and its wait `LAB_178E` (harness)

`LAB_17BB(win, msgBase, opts, x0, y0, xstep, rows, hi, flag, sel0)`: each offered option k is message msgBase + k in a 15-byte buffer, at (x0 + (j / rows) * xstep, y0 + j % rows) for the j-th offered entry, in font-3 tiles (in keyboard mode, `-18598` = 0, with flag 0, entry sel0 in inverse text, pen -hi); region j covers it (window-relative cells plus the window's position); a 0xff terminator. With flag 1 the cancel entry goes on row 18 at its cursor (message 0x7eb tiles in mouse mode, 0x7ec inverse in keyboard mode), region count, and the selection starts at -1. The wait `LAB_178E`: input flushed, `-18596` = 0; a key (getkey's byte, a..z upper-cased) is looked up in the key string `-7886` (`LAB_028F`); else the pointer test `LAB_0083` on the region table (mouse mode only; a hit sets `-18594` / `-18596` and returns the region); else the scene frame `LAB_1769` (display only). Keys 1-4 move (left: one column back; up: one row up, from the first row to the cancel entry with flag 1; right: one column on; down: from the cancel entry to 0, else one row down inside the column and the list), the old entry redrawn in tiles (`LAB_17BA`); key 5 (Return) chooses; key 0 (Esc) does nothing. A click chooses its region (the cancel region or beyond: -1). Returns -1 or the option's index. The meeting calls it with flag 0 and sel0 0 every pass.

### 22.6 Talk, keywords and the rest (map only)

The talk unit (`LAB_1A20`..`LAB_1B35`; JT -32166, init JT -32178, message routines JT -32184 / -32190 / -32196 / -32172) reads a typed line and compares it with the NPC's keyword messages. Per this project's rule nothing about which word unlocks what is written, decoded or typed: its harness will use made-up words and synthetic records only, and the right path is graded from code reading. Trade `LAB_19C9` uses the stock cache of 22.3 (and section 1 records), steal `LAB_19D5`, spell `LAB_1975` and use `LAB_1972` run in the meeting window. `LAB_1848`'s cases (45) include messages (JT -32184), attack, leave, gifts (event 2 of `LAB_18A5` adds gold to `-8812` and runs a script at its threshold) and state changes.

### 22.7 Grades

| Area | Grade | Where |
|---|---|---|
| `LAB_1811` / `LAB_1A1F` writes, `LAB_1A13`, `LAB_1A0D`, `LAB_1982`, `LAB_1985` | **harness** | `npc.ts` `npcSetup`; `oracle/npc.py setup`, `npc-setup-vectors.json` (50, synthetic records and table) |
| `LAB_19EB` (with `LAB_19E6`, `LAB_175E` real; menu, pick and scripts scripted) | **harness** | `npc.ts` `npcMeeting`; `oracle/npc.py loop`, `npc-loop-vectors.json` (200) |
| The meeting's screen: `LAB_1A1F`'s windows, `LAB_1763`, `LAB_1762` / `LAB_1761`, `LAB_17BB`, `LAB_178E` (picture and regions at every wait) | **harness** | `npc.ts` `npcOpen` / `npcMenu` / `row18Line`; `oracle/npc.py menu`, `npc-menu-vectors.json` (60 synthetic), `npc-menu-retail.json` (30, hashes only) |
| The hostile roll is dead code | **code** | 22.4 |
| Records of sections 5, 6, 7 as the code reads them; the talk unit, trade, steal, spell, use, scripts, event triggers | **code** (map) / **open** (rules) | 22.1, 22.6 |
| `-18474` is the exploration command window | **harness** (the pictures match) | `npcOpen` |

### 22.8 In the remake

State 0x12 opens an `npc` mode (`remake/npc-run.ts`): the set-up and the meeting run on a copy-on-write layer over the engine's memory from the generator state the meeting began in, with the player's inputs so far (`menuKey` / `menuClick` for the menu, `npcPick` for the member pick); nothing reaches the engine state until the loop returns, then its writes and the generator are committed; a save holds the inputs and a restore replays them. State 10 then starts the fight against record `+134` (`-18608` = 0x12: no entry line); otherwise the party is back exploring. The shell draws the meeting on the exploration screen (`screen-view.ts`), routes clicks to the menu's regions and keys (`keys.ts`: the game's codes at the menu, 1-6 / Return / Esc at the member pick). Stubs (round 1): the member pick is the `npcPick` command (the game's `LAB_17D9` window is not drawn), the script processor answers 0 (no script runs or ends a meeting), the closing event does nothing, the NPC picture and scene frames are not drawn; the unported actions are reported as `npc-unported` events. Debug: the command `meet {npc}` does what kind 5 does.

Sub-round plan (TODO `w6-npc-module`): (2) the member pick `LAB_17D9`, the script processor `LAB_1848` (45 cases, census of the section-6 records' cases) and `LAB_18A5`, harnessed with their messages through the message layer; (3) the talk unit's mechanism (typed line, compare, message choice) with made-up words only; (4) trade (buy, sell, the price rules of 22.3, the stock), steal, spell, use; (5) the picture and scene frames `LAB_194A` / `LAB_1769`, the greeting box, `LAB_19A0`'s timed message, sounds.

### 22.9 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/npc.py setup tools/wizardry6/oracle/npc-setup-vectors.json --n 50 --seed 1`, `... loop .../npc-loop-vectors.json --n 200 --seed 2`, `... menu .../npc-menu-vectors.json --n 60 --seed 1`, `... menu .../npc-menu-retail.json --n 30 --seed 7 --retail` (the user's fonts and messages; the file holds hashes and numbers only). Test: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/npc.test.ts tools/wizardry6/remake/npc.test.ts` (larger sets: `W6_NPC_SETUP`, `W6_NPC_LOOP`, `W6_NPC_MENU`, `W6_NPC_MENU_RETAIL`).

## 23. Pass 18 (2026-12-14): the NPC module, round 2 (scripts, member pick, event triggers)

Harness: `tools/wizardry6/oracle/npc.py script` (the script processor and the triggers, footprint family) and `npc.py menu --pick` (the meeting screen with the member pick run as the game's code). Port: `tools/wizardry6/npc-script.ts`, `npc.ts` `memberPick`. Tests: `__tests__/npc-script.test.ts`, `__tests__/npc.test.ts`, `remake/npc.test.ts`.

### 23.1 Section 6 census (data)

400 records of 32 bytes (`scenario.dbs` 0x23f74, before section 7 at 0x27174), each 8 entries {word operand, byte argument, byte case}. Counting the entries before a record's first case 0: 39 of the 45 cases are used; 7, 13, 14, 26 and 28 never appear and nothing is past the table; 7 records have all 8 entries live. The most used: case 1 (message, 174), 15 (level flag, 50), 6 (talk reply, 46), 3 (leave, 37), 20 (gate, 28), 16 (NPC flag, 27), 34 (call, 26). The NPCs' triggers (record +16) use events 1, 2, 3, 4 and 7; none uses 6. Counts only: no record content is reproduced (test `npc-script.test.ts`, skipped without `data/`).

### 23.2 The script processor `LAB_1848(member, script)` (harness)

CODE+0x421ba. `idx` = word `script` of the NPC record's table (+64, `A4-8894`); ReadSection(6, idx); the 8 entries run in order through the jump table at CODE+0x433c4. "Ends" = returns at once; "call" = runs script `arg` (or the reply) with the same member and passes a 1 up (otherwise goes on). After the eighth entry the routine returns whatever D0 last held (23.3).

| Case | Effect |
|---|---|
| 0 | end of script (0) |
| 1 | a message: arg 0 = the talk unit's printer JT -32184 (opening the message window `LAB_182F` / `LAB_1830` around it if `-7876` is 0); else the message box `LAB_17B4(op, arg - 1)` |
| 2 | the NPC attacks: box `0x605`, fight against record +134 (`-15102`, `-15100` = 1, `-15128` = 0, `-8806` = 0, state 10 / after 0x12); ends (1) |
| 3 | the NPC leaves (`-8806` = 1, state 5); arg 0 adds box `0x606`; ends (1) |
| 4 | the scene: operand = y * 256 + x; arg > 0 sets picture arg at column x (`-15160 + 2x` = y, `LAB_1764` / `LAB_1709`), arg 0 clears it; `LAB_1774` |
| 5 | a delay `LAB_1796(arg)` |
| 6 | the talk unit's reply JT -32172(member, op, arg): a script number > 1 is called; else, with the message window open, message op + 1 is loaded to `-10836` and printed (JT -32190) |
| 7 | `LAB_179C` (a wait; unused) |
| 8 | one step back against the facing, turned round (facing + 2), the region resolved (JT -32388) and `-18148` set from the level's region table; state 5; ends (1) |
| 9 | give item op (`LAB_1812`, charges rolled): this member, else the first who has room; none: ends (0); arg 1 adds message `0x60b` with the member's name |
| 10 | take item op from this member (`LAB_1827` find; a stackable kind loses one, `LAB_180D`, else the row goes, `LAB_17FE`) |
| 11 | gold op x arg to the member, out of the NPC's purse (record +122, not below 0) |
| 12 | the member pays op x 10 (0: everyone's gold becomes 0); short, the party's gold is pooled to him (`LAB_175E`); still short: call script arg and end (its 1, else 0) |
| 13 | nothing (unused) |
| 14 / 15 | level flag op (1..78) set to arg (`-18290 + 10 * level`); 15 also the persistent copy (`-30310 + 10 * level`). 14 unused |
| 16 / 17 | the NPC's flag op (1..14) set to arg (`-8798`); 17 also the saved word (`-30142 + 2 * npc`) |
| 18 / 19 | gate: level flag op set (18) / clear (19) ends the script (0) |
| 20 / 21 | the same on the NPC's flag |
| 22 / 23 | gate on item op: arg 0 this member, else anyone; 22 ends without it, 23 ends with it |
| 24 | gate: Random(100) > op ends |
| 25 / 26 | call script arg when the level flag op is clear (25) / set (26); 26 unused |
| 27 / 28 | the same on the NPC's flag; 28 unused |
| 29 | call script arg when Random(100) < op |
| 30 | every member in condition 0: message `0x60c`, byte +297 up by one |
| 31 | members in condition < 3: if one carries item 0xf5 the next script is arg and the loop stops; else message `0x60d`, HP = Random(HP) + 1, max HP down Random(4) + 1 (not below 1), HP capped; then script op (or arg) is called for member 0 |
| 32 | every member: stats op - 1 and arg - 1 (negative: none; above 7: Random(8)) +1 when below 18, with messages `0x1397` and `0x13ba + stat` |
| 33 | stamina: the sum of op rolls of Random(8) taken (arg > 0; below 0: 0 and byte +292 = the sum) or given (capped at the maximum) |
| 34 | call script arg |
| 35 | box `LAB_17B4(op + 2 * Random(arg), 1)` |
| 36 | the party faces op |
| 37 | op steps in direction arg (0 +y, 1 +x, 2 -y, 3 -x), each resolved and shown |
| 38 | the member cannot act (`LAB_19E6`): call script arg |
| 39 | ends (1) |
| 40 | the party is put at a fixed place of level 13 (state 6); ends (1) |
| 41 | the closing text `LAB_1835(op, arg)` (23.4); its return ends the script |
| 42 | the first member carrying item arg loses it and gets item op |
| 43 | word (op % 256) of row (op / 256) of the 10-byte-row table `A4-9060` = arg |
| 44 | `-8960` = arg |
| >= 45 | skipped |

No case reads typed words or numbers: the keyword compare is the talk unit's (JT -32172, round 3), reached by case 6.

### 23.3 The left-over return (harness)

A script that runs all 8 entries without ending returns the D0 of its last case: 0 after the presentation calls, the address arithmetic of the case otherwise (4 x entry for most loops, `bit >> 3` after a flag write, the flag after a gate, the random value after 24 / 29, a count after 22 / 23 / 30 / 32 / 42, the cost after 12). The meeting loop and `LAB_18A5`'s callers test the word for 1, so a full script can end a meeting by accident (case 43 with offset 1, a gate flag of 1). The port keeps the register (`d0`); the presentation callees count as 0, as in the harness, where they are stubs (their real D0 is **hyp**).

### 23.4 The item helpers and the closing text (harness)

`LAB_1812` give (CODE+0x41adc): section 1 record; charges `LAB_17F5` = word +20 + count (byte +22) x (Random(sides, byte +23) + 1); a stack of the same stackable kind (table `A4-31716`) with count + qty <= 250 takes it, else a new row in the first list (10 rows, count +428) or the second (12 rows, count +429); full: -1. The row: id, kind (+60), byte +61, weight word (+30), count, flags from byte +59 (bit 3 -> 2, 2 -> 3, 4, 5, 1 -> 6); the weight word +32 is summed again (`LAB_180F`). `LAB_1827` find, `LAB_17FE` remove (equipment slots pointing at the row reset: the hands through `LAB_17F8`, slot 2 clears +354, 3..7 take +352; later rows and pointers move down), `LAB_180D` use one.

> **Engine (2026-12-24):** `LAB_17FE`'s hand reset `LAB_17F8` is only logged by the harness replays. In play the meeting now runs it (`NpcCtx.hand` -> `bareHand` in
> `camp-magic.ts`, the copy `LAB_1DE6`): an equipped item used up in a meeting or taken by a script leaves a bare hand.

`LAB_1835(msg, arg)` (CODE+0x41fdc): a text window (1, 1, 0x26, 0x17) with messages msg, msg + 1, ... until one is missing, then a blinking marker until a key or click (Return); arg 0..2 sets bit arg of every member's +408, puts the party at a fixed place of level 12 and returns 1 (state 6); arg 3 returns 1; else 0.

> **The ends of the game (2026-12-24, harness + data).** Args 0, 1 and 2 are the game's three endings: there is no other "won" state, picture or module (the graveyard picture
> belongs to a lost party; code). Three persons on level 13 each have one script with such a case 41; it is reached through what is said to them. The text stands on the whole
> screen until Return or a click, every member's +408 gets the ending's bit (the character sheet puts a sign beside the level of a member who has one, CODE+0x31ebe; it is kept in the saved record), and the party
> stands on level 12 outside, free to go on, save or quit. Arg 3 is one person's long text on level 11, with no mark and no move. Case 40 puts the party on level 13.
>
> The picture is harness-verified whole (`npc_scene.py closing`): the window (1, 1, 38 x 23, priority 0x1e, no border) over the play screen, each line by `LAB_1831` (CODE+0x41f62:
> every leading `!` skips a line; the text centred at 19 - (length + 1) / 2, or behind a `^` at the last line's column), the mark at column 37 of row A4-8800 = 0x15: tile 0x7e
> or a blank, first drawn on the eleventh pass and then every eleventh (two drawn, two blank); a pass is two 10 ms waits. Only Return ends it among the keys. No scene step runs meanwhile. The close
> gives rows 18 and 24 back whether or not they had been taken. Port: `npc-talk.ts` `closingScreen`, `npc-script.ts` `closingText`. The remake used to pass over this
> screen at once (its lines only went to the log), so the game's end was not seen.

### 23.5 The event triggers `LAB_18A5(member, event, w, b1, b2)` (harness)

CODE+0x4343c. The NPC record's 8 triggers (+16: word, byte, byte, event, script). Event 2 (a gift) adds (w << 8) + b1 to `-8812` and runs the first event-2 trigger whose threshold (word << 8) + byte it reaches, clearing the sum. Other events run the first trigger whose word, byte and byte equal w, b1, b2 (0 in the call = any; for event 1 a trigger word 0 makes w 0 for the triggers after it). Callers: the meeting's end (6 after FIGHT, 7 otherwise; the return is ignored) and five sites in the action routines not ported yet, passing events 1, 2, 3, 4 and 10 (code; which action passes which is for rounds 3-4). Only the first is reached in this round.

### 23.6 The member pick `LAB_17D9(msg, flag)` (harness)

CODE+0x410cc. With one member it answers 0. Else a window (0, 19, 19, 5) lists the names in two columns as regions 0..n-1, the prompt on row 18 and, with flag 1 (the meeting's call), a cancel entry after it (region n; message `0x7eb` in tiles in mouse mode, `0x7ec` in inverse text in keyboard mode). Input through `LAB_178E` (22.5): keys 1-4 move (left / right within a row, up / down a row; up from the first row goes to the cancel entry, down from it to member 0), 5 chooses, a click chooses its region (beyond the members: -1). Keyboard mode shows the selection in inverse text. Returns the member or -1.

### 23.7 Grades

| Area | Grade | Where |
|---|---|---|
| `LAB_1848`, all 45 cases (with `LAB_1812`, `LAB_1827`, `LAB_17FE`, `LAB_180D`, `LAB_180F`, `LAB_17F5`, `LAB_1835`, `LAB_175E`, `LAB_19E6`, the region resolver, Random, the bit routines real) | **harness** | `npc-script.ts` `runScript`; `npc.py script`, `npc-script-vectors.json` (250, synthetic records made as read; presentation calls and the talk reply stubbed) |
| `LAB_18A5` | **harness** | `eventTrigger`; same file (a quarter of the vectors) |
| The left-over D0 of a full script | **harness** (presentation callees' D0: **hyp**) | 23.3 |
| `LAB_17D9` (picture and regions at every wait, the choice) | **harness** | `npc.ts` `memberPick`; `npc.py menu --pick`, `npc-pick-vectors.json` (60 synthetic), `npc-pick-retail.json` (30, hashes only) |
| Section 6 census | **data** | 23.1 |
| Corrections to data-structure.md (case 3 = leave, case 9 = give) | **harness** | data-structure.md section 6 note |

### 23.8 In the remake

`remake/npc-run.ts` runs the always-run scripts (+126..133) and the closing triggers through the ports on section 6 of the user's `scenario.dbs` (`image.ts` `SEC6`); the member pick is `memberPick` on the meeting's screen, taking the game's keys and clicks (the `npcPick` command is gone; a round-1 save holding picks replays with the old stand-in). After the meeting the party's pose follows the globals a script wrote (cases 8, 36, 37, 40, 41; `npc-moved`, a level change runs the level load). The scripts' messages are reported as `message` events. Engine choices: the talk unit's reply (JT -32172) answered 0 until pass 19 (24.7); `LAB_1835` waits as the game's since 2026-12-24, its mark lit without blinking; a call depth guard of 32 (the game has none); the scene, picture, delay and box calls are not drawn.

Two meetings can end within one command (case 40 puts the party before somebody who speaks, pauses and is done without asking): each is replayed in turn (`npc-view.ts` `MeetingQueue`).

### 23.9 Rerun

The closing text: `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/npc_scene.py closing tools/wizardry6/oracle/npc-scene-closing-vectors.json --n 40 --seed 3`, `... npc-scene-closing-retail.json --n 15 --seed 9 --retail` (made-up text; hashes); a set of 300 (seed 77) was equal too. Test: `__tests__/npc-scene.test.ts` (`W6_NPC_SCENE_CLOSING`), `remake/longplay.test.ts`.

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/npc.py script tools/wizardry6/oracle/npc-script-vectors.json --n 250 --seed 1`, `... menu .../npc-pick-vectors.json --n 60 --seed 7 --pick`, `... menu .../npc-pick-retail.json --n 30 --seed 11 --retail --pick`. Test: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/npc-script.test.ts tools/wizardry6/__tests__/npc.test.ts tools/wizardry6/remake/npc.test.ts` (larger sets: `W6_NPC_SCRIPT`, `W6_NPC_PICK`).

## 24. Pass 19 (2026-12-14): the NPC module, round 3 (the talk unit)

The talk unit is the code from `LAB_1A20` to `LAB_1B35` (which starts at CODE+0x49918) plus the line reader and the window helpers it calls. Its JT entries: -32178 = `LAB_1B2C` (init, CODE+0x496d6, called by `LAB_1A1F` at every meeting), -32166 = `LAB_1B35(member)` (CODE+0x49918, the meeting's TALK), -32172 = `LAB_1B2D(member, op, arg)` (CODE+0x497a8, script case 6), -32184 = `LAB_1AA0(msg)` and -32190 = `LAB_1A8E(text, colour)` (the printers script cases 1 and 6 use). Ported in `tools/wizardry6/npc-talk.ts`; harness `tools/wizardry6/oracle/npc_talk.py`.

**Content rule.** The word lists, topics and keyword tables are the user's game content (some keywords open quests). Nothing below names a word or a reply; the harness and the tests use made-up words and synthetic tables, and runs on the user's files type only made-up words checked (never printed) to be no word of the dictionary, topic or keyword messages.

### 24.1 Tables (`LAB_1B2C`, harness)

- Record words (the NPC record at A4-8958): +104 the NPC's topic base (A4-7858), +108 the reply of verb 0 (A4-7868), +110 the reply of verb 1 (A4-7866, used when > 0), +112 the rumour message (A4-8846, used when > 0). A4-7860 = 0x1f40, the common topic base.
- Topics (`LAB_1B1E`): the NPC's base, base + 5, ... until a missing message (count A4-5788), then 0x1f40, 0x1f45, ... (total A4-5790). Entry i (20 bytes at A4-7790 + 20i): a link word = the message's first byte - 0x20 (negative: the entry answers as entry i + link), then the word from byte 1 with a plural marker: `stem%` (plural stem + S), `word@` (plural the same), `stem^dtail` (singular = stem, plural = stem less its last d characters + tail). Topic i's four replies are messages base + 5i + 1..4 (`LAB_1ACC`).
- Word lists from messages 0x1b58..0x1c1d: ten question words (A4-5786, stride 10, class 1), seven kind words (A4-5686, class 8), two prefix words (A4-3266 class 5, A4-3256 class 6), seven (A4-5616, class 4), five pairs (A4-5546 / -5536, stride 20, class 7; `LAB_1A4D` renames a subject equal to a pair's first word), eleven (A4-5446, class 0 = "it"), ten verbs (A4-5336, class 3), seven (A4-5236, class 2), and 38 synonym lines (A4-5166, stride 50: `canonical/alt/alt/.../`).

### 24.2 `LAB_1B35(member)`: a talk (harness)

Window (0, 19, 40, 5, priority 0x1e, border -1, flush) in A4-7876, rows 18 and 24 deferred; the prompt is message 0x5e9 with `^` = the member's name; the line is at most 37 - prompt length characters. Per turn: the prompt, the line reader, a new line, then:

- `LAB_1A28`: `?` sets A4-7864 (then the question mode A4-7824) and every `? ! . ,` becomes a blank; a blank is appended; `LAB_1A61` rebuilds the line word by word, each word through the synonym lines (a word equal to an alternative becomes the canonical word).
- Each word is classed by `LAB_1A67` in a fixed order (class 2, verbs, kind words, class 4, prefix 5, question words, prefix 6, "it", topics singular then plural, pairs, else 10). A match is exact (the list word followed by a blank), the prefix classes match the start of a word; a matched word is overwritten with `x` (so a later pass cannot match it again). The class of the previous word changes some effects (a question word after class 6, a topic after class 4 / 1 / 6, ...): see `classify` in the port.
- `LAB_1AA3` answers at once: two subjects (0x640 / 0x641), no verb and no subject (0x642 with the question word, else 0x643 / 0x644 at random), two question words (0x645 / 0x646); a bare subject becomes "tell me about it". Message 0x647 is dead code (its branch is taken earlier).
- Else `LAB_1B1A`: a verb without a full question runs `LAB_1AB4` (ten verbs: the two record replies, again (repeats the last question), forget, four fixed replies, an insult that lowers the member's attitude byte by Random(5) + 1 and ends the talk on Random(2) = 1, a compliment that may raise it by Random(3) + 1 below 0x32; verb 1 ends the talk: A4-7810 = 1), then a question about a subject runs `LAB_1ACF`: question word 0..9 times the kind flags F0..F6 pick one of the topic's replies (`LAB_1AC6`: an empty reply prints 0x650 with the fallback's text, a reply starting with `$` runs script byte 1 through `LAB_1848`, 1 ending the talk) or a fixed message (0x651..0x668); question 0 about topic 0 with kind 0 / 1 picks a rumour (`LAB_1A51`: message +112 = two count bytes, then `piece/...`; a piece by Random, which becomes the subject).
- The loop ends when A4-7810 = 1 (verb 1, the insult's roll, or a `$` script returning 1); window destroyed, rows 18 / 24 back.

**Frame quirk (harness).** `LAB_1B35`'s frame holds the prompt at -99, a word at -82 (the line length, then the word position, -1 at the end) and the line at -80. A prompt of 17 characters or more loses its end to that word and runs on into the processed line, and the game prints it so on every later turn. The port models the frame byte for byte. (The user's prompt is short enough not to.) `LAB_1B2D`'s prompt buffer is 20 bytes followed by a pointer; a prompt of 20 characters or more would print pointer bytes: **not modelled** (code).

### 24.3 The line reader `LAB_1781(win, buf, max, colour, mode)` (harness)

CODE+0x403cc. A cursor glyph 0x61 after the line; Return ends (the cursor blanked); Backspace takes the last character back (sound 0 when empty); a character 0x20..0x7f (mode 0; mode 1 digits only) is added below `max`, else sound 0; other keys are read and ignored; clicks are not read (the frame drops them). Keys are getkey's bytes (a..z upper-cased by getkey, as the menu ports model it).

### 24.4 Printers (harness)

`LAB_1A8E(text, colour)`: prefix controls `!` (new line), `%` (delay `LAB_1796`, A4-18604), `@` (key wait `LAB_179C`, then the marker cell (39, 4) blanked and two new lines); then word by word, a word moving to a new line when cursor + length + 1 passes the window's width. `LAB_173F` new line at column A4-7872, scrolling on the last row (`LAB_173C`: deferred row copy, the last row blanked by `LAB_0020`, redraw). `LAB_1AA0(msg)` prints msg, msg + 1, ... until one is missing. `LAB_1A9F(msg, s)`: the message with its first `^` replaced by s.

### 24.5 `LAB_1B2D(member, op, arg)`: the script-case-6 question (harness)

Message `op` is a keyword table: `{code byte}{keyword}/` repeated. Per turn: messages op + 2, op + 3, ... (`LAB_1AA0`), the prompt, the line reader, the synonym pass (no punctuation pass); a keyword found at any position of the line (compared over the keyword's length) returns its code byte; else with arg = 1 it returns 1, else asks again. Script case 6 then runs the code as a script when > 1, else prints op + 1 (pass 18).

### 24.6 Grades

| Area | Grade | Where |
|---|---|---|
| `LAB_1B2C`, `LAB_1B35` whole (line reader, punctuation, synonyms, classes, answers, verbs, rumour, printers, scroll; the pictures at every wait, the talk globals A4-7872..-7792, a hash of the tables A4-7790..-3246, attitude bytes, generator, sounds / delays / scripts / key waits in order) | **harness** | `npc-talk.ts` `talkInit` / `talk`; `npc_talk.py meet`, `npc-talk-vectors.json` (50 kept of 300 runs by the answers they reach: 36 of the 39 reachable answer messages 0x640..0x668; 0x662, 0x667, 0x668 come up in other seeds; synthetic fonts, words, topics, replies), `npc-talk-retail.json` (24, the user's fonts / portraits / messages, made-up words, hashes only) |
| `LAB_1B2D` (pictures, return, log) | **harness** | `talkReply`; `npc_talk.py reply`, `npc-reply-vectors.json` (30 synthetic), `npc-reply-retail.json` (16: made-up keyword table at unused ids over the user's messages, hashes only) |
| The `LAB_1B35` frame quirk | **harness** | 24.2 |
| `LAB_1B2D` prompts of 20+ characters | **code** (not modelled) | 24.2 |
| getkey's upper-casing at the line reader | **code** (the stub folds a..z as the ports do) | 24.3 |
| `LAB_179C` (Return or a click ends it; other keys dropped; its blinking marker not drawn) | **stub** / hyp | harness and port both |
| `LAB_1796` delay | logged only | |
| Message 0x647 dead, 0x65d never loaded | **code** | 24.2 |
| Script cases 1 (`LAB_1AA0`) and 6 (`LAB_182F`, `LAB_1B2D`, `LAB_1A8E` + `LAB_173F`, `LAB_1830`) on the engine's screen | composition of harnessed parts | `npc-script.ts` `runScriptGen` with `ScriptIO.ui` (the pass-18 vectors stub the talk and still pass) |

### 24.7 In the remake

`remake/npc-run.ts` runs `talkInit` after the set-up, TALK through `talk` and script case 6 through `talkReply`; scripts and triggers run as generators (`runScriptGen`, `eventTriggerGen`), so a script's question waits inside the meeting. The new waits are `line` (typed characters; the shell sends `SurfaceKey.key` as `menuKey` with the character code, Backspace 8, Return 13; digits are typed, not member selects) and `more` (Return or a click). Inputs replay from the meeting's generator state and are saved as before. `view().npc.talk` holds the talk window's rows at run time (the user's text, never stored). Some NPCs' always-run scripts now open with a typed question (case 6). Engine choices: `LAB_179C` has no blinking marker; the closing text still does not wait.

Remake addition (owner's decision, 2026-12-24; the game has no such exit): Esc at a typed line sends `npcLeave` (input `{ leave }`). In a talk it goes back to the option menu, as words of leave do. At a script-case-6 question with arg = 1 it is an empty line, the game's own miss. With arg other than 1 (asked again until answered: the opening of 10 of the 32 records) the meeting ends and the party goes back to the square it came from, as after running from a fight, so it never gets past whoever asks; with no such square (a debug warp) the input is refused. The harness vectors never send it.

### 24.8 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/npc_talk.py meet tools/wizardry6/oracle/npc-talk-vectors.json --n 50 --cover 300 --seed 7`, `... reply .../npc-reply-vectors.json --n 30 --seed 3`, `... meet .../npc-talk-retail.json --n 24 --seed 11 --retail`, `... reply .../npc-reply-retail.json --n 16 --seed 12 --retail`. Test: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/npc-talk.test.ts tools/wizardry6/remake/npc.test.ts` (larger sets: `W6_NPC_TALK`, `W6_NPC_REPLY`, `W6_NPC_TALK_RETAIL`, `W6_NPC_REPLY_RETAIL`).

## 25. Pass 20 (2026-12-14): the NPC module, round 4 (TRADE, STEAL, SPELL, USE)

The meeting's four remaining actions (`LAB_19EB`'s options 1, 2, 3, 5), their pickers and messages. Ported in `tools/wizardry6/npc-trade.ts` (TRADE, STEAL, the item pick, the refusal line, the timed box, the member line) and `npc-magic.ts` (SPELL, USE, the effects); harness `tools/wizardry6/oracle/npc_trade.py`: `LAB_1A1F` runs whole on the meeting screen (screen4's play screen, real fonts, windows and text layer) with the four actions for real. Stubs (logged): the scripts `LAB_1848`, the triggers `LAB_18A5` (ported in pass 18; their arguments are compared), the pause `LAB_1796`, the hand reset `LAB_17F8`, the set-up / scene routines, the talk unit.

**Content rule.** No item, NPC, message or price of the user's is written anywhere: the committed vectors use synthetic items, stock, inventories and messages; the retail runs use the user's fonts, portraits, tables and messages with made-up items and stock and store hashes only.

### 25.1 TRADE `LAB_19C9(member)` (harness)

Window (0, 19, 19 x 5, priority 0x14, border -4); row 18 holds message 0x5e4 with `$` = the member's name lowered (`LAB_18B0`); A4-8802 = 1 while it runs, so the member's box (`LAB_1749`) shows the gold (7 cells, colour 5) in place of the name. Its menu is `LAB_17BB(win, 0x5f0, opts, 4, 1, 7, 2, 5, 0, sel0)`: buy, sell, give, leave; buy and sell are not offered when the NPC's flags (+141) have bit 1, buy not when the stock list (`LAB_1982`, rebuilt every turn) is empty; `sel0` is the number of offered entries before the last choice (`LAB_19C3`). An event returning 1 after a sale or a gift ends TRADE.

- **Buy** (`LAB_19A6`): window (0, 19, 40 x 5, priority 0x19); the stock picker `LAB_198A`: row 18 = message 0x5e5 and a cancel entry (0x5e2, chosen 0x5e3); a page (`LAB_1978`) of five rows around the selection: the name (A4-9758), the count for a stacking kind (A4-31716 = 1), the item's mark (font 4, +61 + 1), then the kind's word (0x60e + kind) or 0x61f when the member's class (+415), race (+413) or sex (+414) bit is clear in the item's masks (+54..+58), then the price (A4-8614, 7 cells). Keys: 1 cancel, 2 up, 3 back from cancel, 4 down, 5 take; clicks: the middle row, the two arrows, the cancel. `LAB_19A1`: gold below the price -> 0x5df; the item does not fit (`LAB_1812`) -> 0x5e1; else the gold is paid, the stock word cleared, event 4 (item).
- **Sell** (`LAB_19B4` / `LAB_19A9`): the item pick (0x5ed); the offer = the item's price (+16) x count for a stacking kind, else price x 100 / charges (+22 x +23 + +20, at least 1) x count / 100; then x the NPC's sell percentage (+116) / 100. Refused, in order: item flag bit 1 (+59) unless it is one of the NPC's two items (+118, +120): 0x5f9; no price unless it is the first of them: 0x5ee; a cursed row (+7 bit 0): 0x5f8. Else message 0x5f5 with `$` = the price centred on row 1 and a yes / no menu (0x5f6, starting on no); yes drops the row (`LAB_17FE`), pays, event 3.
- **Give** (`LAB_19B9`): messages 0x62d / 0x62e and a typed amount (`LAB_1781`, digits only, 8 at most); the amount is `atoi`'s low word: below 0 or above the member's gold sounds and asks again; else it moves to the NPC's purse (+122) and the attitude byte rises by (amount / 10) / NPC level (+137), at most 100; event 2 (amount / 256, amount % 256). Then an item (pick 0x62c): cursed 0x5f8; flag bit 1 unless one of the NPC's two items 0x5f9; else the attitude rises by (price / 20) / level, the row is dropped, 0x5e0, event 1.
- **The item pick** `LAB_1957(win, member, msg, slot)`: a list window (20, 19, 20 x 5, border -5) of the member's rows 0.. then 10.. (`LAB_1956` copies each name), the prompt and a cancel entry (0x7f3) in `win`; the same keys and clicks as the stock picker. With no rows it still answers its slot -1 entry (the word before the list, A4-7934): **code** quirk, modelled.
- **The refusal line** `LAB_19A0(msg)`: row 18's divider, the message centred (`LAB_007E`, colour 0x12), sound 0, the pause `LAB_1796(A4-18604)`, the divider back. Also the TALK / TRADE refusal 0x604 (attitude 0).

### 25.2 STEAL `LAB_19D5(member)` (harness)

chance = (level - NPC level) x 5 (MULU of the word) + record +322 / 2; class 3 adds 2 x +304, classes 4, 6, 13 add +304; then + (attitude byte + A4-8808) / 4 (DIVS) + +306 - 10, clamped 0..95. roll = Random(100) + A4-8804, then A4-8804 += Random(10) + 5 (each try in a meeting is harder). The box (`LAB_17B7`: window 0, 19, 40 x 5, text centred on row 1 in colour 5, the pause) shows 0x622 + sex (+414) with `^` = the member's name. Then:

- roll < chance: when the stock is not empty and Random(100) >= 20, a random stock item (`LAB_1812`; 0x627 when it does not fit, else 0x625 and the stock word cleared); else gold: Random(100) x NPC level, at most the purse (+122; the low word when larger), moved to the member: 0x626;
- roll > 2 x chance or roll >= 95: caught: 0x628 (with sound), the attitude byte falls by Random(25) + 25 (at least -100), event 10, and nothing more;
- else 0x624. The last box sounds.

### 25.3 SPELL `LAB_1975(win, member)` and USE `LAB_1972(win, member)` (harness)

`LAB_1908` is the combat spell pick `LAB_0B92` (pass 14, `combat-picks.ts` `spellPick`) instruction for instruction (`LAB_18F9` realm panel, `LAB_18F0` frame, `LAB_18E9` icons, `LAB_18FF` known spells, `LAB_1902` list, the blink `LAB_178B` = `LAB_0AFA`) with the meeting's input `LAB_178E` (key string A4-7886; a click outside the regions runs the scene frame and, with A4-15132 = -2, the blink) and, for a spell of target kind 1 (table byte 4), the member pick `LAB_17D9(0x7ee, 1)` into A4-9760 instead of the combat target. SPELL then charges the points (realm byte 0: SP +40 + 4 realm -= cost byte 2 x power), runs the effect, and takes stamina (+28 -= Random(power) + spell level byte 1 + power; below 0: 0 and the faint timer +292 = Random(6) + 6). USE takes an item with a spell word (section 1 +28: power x 256 + spell; 0 = nothing happens), its target for kind 1 (`LAB_17D9(0x7f0, 1)`), one charge (`LAB_180D`), the effect.

`LAB_18BB(caster, spell, power, target)`: 18 spells do something here, every other spell nothing:

| Spell | On | Effect |
|---|---|---|
| 10 | target | stamina +28 += dice(base p, 2p d8), at most +30 |
| 15, 57 | target | timer +293 / +297 -= 25p, at least 0 |
| 26 | target | +420 -= p (0: +295 = 0 too), then +295 -= 5p (0: +420 = 0 too) |
| 30, 38 | party | A4-18118 += 5p / A4-18138 += 100p |
| 41, 53, 68, 70 | party | a duration word += 50p / 50p / 35p / 50p and its level word raised (`LAB_18B5`) to (p - 1) / 2 + 1, 5p + 70, (p - 1) / 2 + 1, 5p |
| 46 | target | a stoned member (+417 = 2) with 3p > 21 - +303: +303 - 1, then Random(21) > +303 kills (cond 3, HP and stamina 0), else cured |
| 50 | NPC | charm: chance = (level - NPC level) x 5 + 10p + 25; flags bit 2 or Random(100) > chance: 0x608, else 0x607 and A4-8808 += dice(2p, 2p d6) |
| 51 | target | timers +291, +292, +294, +298, +299 -= 2p, at least 0 |
| 56 | NPC | identify: flags bit 3 or Random(level / 2 + 3p) < NPC level: 0x609; else a rumour piece (`LAB_1A51` mode 1, pass 19) in 0x60a's `^`; box and a second pause |
| 64 | target | HP +24 += dice(p, p d7), at most +26 |
| 77 | target | a dead member (+417 = 3) with 3p > 18 - +303: +303 - 1, alive, HP 1, stamina = max / 10, age +38 + 1 |
| 80 | caster | stamina += dice(p, p d8), HP += dice(0, p d2), both capped |
| 81 | caster | every realm's SP += dice(0, p d10), capped |

The target / caster cases redraw the member's box (`LAB_1749` with A4-8802).

### 25.4 Frame buffers (harness, found)

The actions build texts in small frame buffers next to window pointers: `LAB_19C9` the title in 20 bytes and the lowered name in 8 (then the window), `LAB_1957` the cancel label in 10 (then the list window), `LAB_198A` its two labels in 10 each, `LAB_17D9` its two in 10 each, and `LAB_1908` lists a realm's known spells in 22 words before its list window. Longer texts or more than 22 known spells of one realm overwrite the pointer and crash the game; the user's texts and tables stay inside (names are 7 letters at most). The harness keeps its synthetic texts, names and realms inside the same limits; the port does not model the overflow.

### 25.5 Grades

| Area | Grade | Where |
|---|---|---|
| TRADE whole: menu, buy (picker, page, class check, price, gold, item, stock), sell (offer, refusals, yes / no), give (typed amount, attitude, purse, item), the item pick, `LAB_19A0`, `LAB_1749` gold mode; the pictures and regions at every wait, the party and NPC records, the stock words, A4-8808 / -8804 / -8802 / -9760, the generator, the triggers' arguments, item reads, sounds, pauses | **harness** | `npc-trade.ts`; `npc_trade.py`, `npc-trade-vectors.json` (60 synthetic, kept from 220 runs by the features they reach: events 1, 2, 3, 4, 10, stock and effect changes, charm, pauses, both input modes), `npc-trade-retail.json` (24, hashes only) |
| STEAL (chance, roll, gold, item, caught, event 10) | **harness** | same |
| SPELL / USE: `LAB_1908` with the member pick, points, stamina, the 18 effects, charm, identify (rumour), USE's charge | **harness** | `npc-magic.ts`; same vectors, the party-effect words A4-18138..-18118 compared |
| The empty item list answering slot -1 | **code** + harness when reached | 25.1 |
| The frame-buffer overflows | **code** (harness-avoided) | 25.4 |
| `LAB_1796` pause | stub (logged) | engine: ends at once; harnessed and played by the shell in pass 21 (section 26) |

### 25.6 In the remake

`remake/npc-run.ts` gives `npcMeeting` the four actions and the refusal line; their pickers and menus are `menu` waits (menuKey / menuClick), the gift's amount a `line` wait (typed digits, Backspace, Return); the inputs replay from the meeting's generator state and are saved as before. The triggers run the NPC's scripts (`eventTriggerGen`). Gold, items, stock, attitude bytes and party effects are written to the meeting's layer and committed when it ends. Refusals (`LAB_19A0`) and boxes (`LAB_17B9`, the steal and spell messages) are `message` events with the user's text at run time. Engine choice: the timed pause `LAB_1796` ends at once (a 'delay' wait answered with a tick, no input stored).

### 25.7 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/npc_trade.py tools/wizardry6/oracle/npc-trade-vectors.json --n 220 --seed 4 --keep 60` and `... tools/wizardry6/oracle/npc-trade-retail.json --n 24 --seed 5 --retail`. Test: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/npc-trade.test.ts tools/wizardry6/remake/npc.test.ts` (other sets: `W6_NPC_TRADE`, `W6_NPC_TRADE_RETAIL`).

## 26. Pass 21 (2026-12-14): the NPC module, round 5 (picture, scene, greeting box, pauses)

The last round of `w6-npc-module`: the NPC's picture and sound `LAB_194A`, the meeting's scene machinery, the slides `LAB_1776`, the greeting box `LAB_17B4` and the timed pause `LAB_1796`. Harness `oracle/npc_scene.py` (families `scene`, `box`, `pause`); port `tools/wizardry6/npc-scene.ts`; shell `remake/npc-view.ts`.

### 26.1 The meeting's scene is a second copy of the combat scene (harness)

The NPC module does not call the combat scene routines (section 17). It has its own copies on the same A4 tables (scene list -15238, count -15190, phase -15132, grid -15160, jitter -15124 / -15114, animation -11936, slot tables -15096 / -15086, section-8 records -15076, torch -11736, sort keys -31744, slide offsets -31724). The grid word is the picture slot, not a monster group. The differences:

| Routine | Combat counterpart | Difference |
|---|---|---|
| `LAB_1764(pic, slot)` CODE+0x400b2 | `LAB_097E` | loads the section-8 record and `MON<NN>.PIC` (record +4 bytes) every time (no "already loaded" test); marks slots `slot..slot + record[308]` |
| `LAB_1709(slot, col)` CODE+0x3ecf4 | `LAB_0A69` part | only picture 0x36's first part is fixed (sequence 0, frame 0); no 0x24 / 0x2e case |
| `LAB_170F(slot, col)` CODE+0x3eea4 | `LAB_0A5E` | no member-down test; a new sequence is the word A4-9060[slot * 5 + col] when above 0 (script case 43), else random; with A4-8960 = 1 (script case 44) picture 0x28's fifth part shows the fourth's cel + 5 and picture 0x36's first part is hidden; with A4-8960 not 1 picture 0x28's fifth part is hidden |
| `LAB_1724(row, col, xoff)` CODE+0x3f270 | `LAB_0A5F` | the slot comes from the grid; back row cel record[306]; sort key without the group term |
| `LAB_172F` CODE+0x3f4ec | `LAB_0A54` | same code |
| `LAB_1769` / `LAB_1774` CODE+0x401bc / 0x40282 | `LAB_0A87` / frame | same machine on `LAB_1724` / `LAB_172F` |
| `LAB_1A1A` CODE+0x479c4 | | frees the 12 entries, slots 4..6, the grid (round 1's `npcFree`) |

`LAB_170F` reads the previous cel from its output list for picture 0x28's fifth part. When that list is empty it reads a stack word the routine never wrote; the port takes 0 (**hyp**: the vectors never reach it, since part 4 of picture 0x28 always has a cel).

### 26.2 `LAB_194A` and `LAB_1776` (harness)

`LAB_1A1F` calls `LAB_194A` (CODE+0x4520c) after the set-up `LAB_1A13` and before the stock roll `LAB_1A0D`. It does the following:

1. Loads record +135's picture into slot 4 (`LAB_1764`), puts slot 4 in grid cell 0 and calls `LAB_1709(4, 0)`.
2. Chooses the sound from record +140 (signed): 14 and up is a sample. `LAB_1737` (CODE+0x3f848) loads `SOUND<NN>.SND` unless A4-15098 already holds it, and A4-8814 becomes 14. 1..13 is a sound number, and anything else is 0.
3. Calls `LAB_1776(0)`.

`LAB_1776(flag)` (CODE+0x4029c) works as follows:

* Flag 0 first writes message 0x7e9 on row 18 (as the combat entry line).
* It then draws a = Random(2) and b = Random(4).
* For each of four steps:
  * On step b, or when Random(8) = 0, it plays sound A4-8814 if that is above 0.
  * It redraws the view, places grid cell 0 with the offset A4-31724[flag * 4 + step] (negated when a = 0), and runs the frame to its end.

Flag 1 is the slide-out at the end of a meeting the NPC leaves.

### 26.3 The greeting box `LAB_17B4(msg, mode)` (harness)

CODE+0x40944. It clears A4-10900 / -10898, defers rows 18 and 24, opens the window (0, 19, 40, 5, colour 0x1e) and sets A4-8800 = 4. It then prints messages msg, msg + 1, ... until one is missing (A4-22718). Each is a line printed by `LAB_17A7`:

* **Leading controls** (in any number):

  | Control | Effect |
  |---|---|
  | `!` | a line skipped |
  | `%` | a pause |
  | `#` + byte | a picture: `LAB_1764(byte, 4)`, grid cell 0 = 4, `LAB_1709`, a frame |
  | `&` | no picture: grid cell 0 = 0, a frame |
  | `]` | the box cleared |
  | `@` | the end wait |

* **Paging:** a line past A4-8800 runs the end wait first.
* **Column:** centred (20 - (length + 1) / 2). A leading `$` puts it at column 0, and `^` at the last line's column.
* **Colour:** the word A4-31918.

The end `LAB_17A4(mode)` (CODE+0x407a6) depends on mode:

* Mode 1 is the pause `LAB_1796(A4-18604)`.
* Otherwise it is the key wait `LAB_179C` (Return or a click), after which the box is cleared and its line reset.

At the end the window goes, A4-7876 = 0 and the deferral ends.

The meeting opens it at the start when record +106 (A4-8852) is set (mode 0). Script cases 1 (argument not 0) and 35 open it too.

### 26.4 The pause `LAB_1796(n)` (harness, timing code)

CODE+0x406b8. It flushes the input, then runs n x 10 iterations (16-bit; none when not above 0). Each iteration does three things in order:

1. **Mouse test:** a click ends the pause.
2. **Key test:** a ready key is read. Return ends the pause; another key is dropped.
3. **Scene step:** one `LAB_1769` step.

How long a scene step takes:

* **An empty entry:** two timer requests. JT -32514 = CODE+0x257e is a timer.device TR_ADDREQUEST of 10,000 µs on UNIT_MICROHZ, so an empty entry is 20 ms (**code**).
* **The other steps:** their drawing time, which was not measured. `STEP_MS` is **hyp**: redraw 40, build 2, entry 12, present 4 ms.

### 26.5 Grades

| Area | Grade | Where |
|---|---|---|
| `LAB_1764`, `LAB_1709`, `LAB_170F` (forced sequences, A4-8960), `LAB_1724`, `LAB_1769` / `LAB_1774`, `LAB_1776` (both flags, sounds, the row-18 line), `LAB_194A` (picture, sound, sample load) and `LAB_1A1A`, measured by the display after the slide-in, every memory state after each operation, and the drawing BitMap, generator and timer-wait count at every present | **harness** | `npc-scene.ts`; `npc-scene-scene-vectors.json` (40 synthetic), `npc-scene-scene-retail.json` (12, the user's pictures, records and tables; hashes only); 300 + 100 more in generated/ |
| `LAB_17B4` / `LAB_17A7` / `LAB_17A4`: every control, columns, paging, both modes, measured by the display at each wait and pause, the picture calls, the words and the final display | **harness** | `npc-scene-box-vectors.json` (40), `npc-scene-box-retail.json` (12, the user's fonts and colour word, made-up messages); 300 + 100 more in generated/ |
| `LAB_1796`: length, the click / Return end, other keys dropped, the poll order | **harness** | `npc-scene-pause-vectors.json` (40; 300 more in generated/) |
| The timer wait of 10 ms | **code** | 26.4 |
| The drawing times `STEP_MS`, the shell's frame cost | **hyp** | not measured |
| `LAB_170F`'s stack read with an empty list | **hyp** (0) | 26.1 |
| `LAB_179C`'s blinking marker | stub | no marker drawn |
| `LAB_1737`'s file read, the sound player | stub (logged) | reported as `sound` events; harnessed and played in pass 22 (section 27) |

Null controls (in the test): the generator, the picture bytes, the record's sequence bytes, a message byte, the box's mode and the pause's key.

### 26.6 In the remake

* **Engine** (`remake/npc-run.ts`):
  * It runs the greeting box (its key wait is a `more` wait, answered by menuKey Return or a click, replayed and saved) and LAB_194A's sound choice (`npcSound`: A4-8814 / -15098 and the `LAB_1737` effect, reported as a `sound` event).
  * It runs none of the scene routines. The scene is display state, as in combat (section 17).
  * Its pauses end at once (a 'delay' wait answered with a tick, no input stored).
  * The scene's generator draws (`LAB_1709`, `LAB_1776`) are not made on the meeting's generator. This is an engine choice: in the game they come before the stock roll, but the game's idle frames make its generator timing-dependent in any case.
  * **Superseded in pass 23 (section 28.4):** the engine now runs the scene's routines on the meeting's generator, and the pauses at their whole length.
* **Hooks:** `NpcSceneHooks` reports the picture calls in order: open, load, init, frame, slide, pause.
* **Shell** (`remake/npc-view.ts`):
  * It records the calls (`npcTimeline`) and plays them on a copy-on-write layer with its own generator: the slide-in, picture changes, pauses as n x 10 timed steps (a click or Return ends one), then idle steps.
  * The screen is the meeting's replay stopped at the call being played (`playScreenOf(..., npcStop)` / `stopHooks`).
  * A view made mid-meeting plays the earlier calls at once.
  * `npc-left` / `npc-fight` carry the last command's inputs and the bytes the commit overwrote (`replay`), so the shell replays the meeting's end (slide-out, closing pauses) from the memory before the commit, then shows the next screen.

### 26.7 Rerun

`tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/npc_scene.py scene tools/wizardry6/oracle/npc-scene-scene-vectors.json --n 40 --seed 11`, likewise `box ... npc-scene-box-vectors.json --n 40 --seed 12`, `pause ... npc-scene-pause-vectors.json --n 40 --seed 13`, and with `--retail`: `scene ... npc-scene-scene-retail.json --n 12 --seed 5`, `box ... npc-scene-box-retail.json --n 12 --seed 6`. The bigger sets in generated/ use seeds 101-105 (`--n 300` / `--n 100`). Test: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/npc-scene.test.ts tools/wizardry6/remake/npc.test.ts` (other sets: `W6_NPC_SCENE_SCENE`, `W6_NPC_SCENE_BOX`, `W6_NPC_SCENE_PAUSE`, `W6_NPC_SCENE_SCENE_RETAIL`, `W6_NPC_SCENE_BOX_RETAIL`).

## 27. Pass 22 (2026-12-14): the sound player

The remake played no sound before this pass: the engine reported sound calls as events. This pass harnesses the player and its loaders, decodes the sound records, and plays them in the shell. Harness `oracle/sound.py` (families `play`, `open`, `load`, `retail`); port `tools/wizardry6/sound.ts`; test `__tests__/sound.test.ts`; shell `remake/sound.ts`.

### 27.1 The device (code, harness)

The game owns one audio.device request, so one sound plays at a time.

* **Opening** (`LAB_0174` CODE+0x25a6, JT -32508, first call): CreatePort(0, 0); AllocMem(68, MEMF_PUBLIC | MEMF_CLEAR) for the IOAudio; io_Data = the channel map `LAB_0184` = {1, 2, 4, 8}, io_Length 4, ln_Pri 1, the reply port; OpenDevice("audio.device", 0, io, 0). On a failure the parts are freed and the pointers `LAB_0182` (port) / `LAB_0183` (request) stay 0, and every later call does nothing.
* **Channel:** the map lets audio.device give any one channel; with no other user it gives the first free one, channel 0 (**hyp**: the device's choice, not run).
* **Waiting** (`LAB_0174` on later calls): when the playing byte `LAB_0173` is set, it polls CheckIO with Delay(1) (one 50 Hz tick) between polls, then GetMsg on the port and clears the byte.
* The first call is the start-up's table load (CODE+0x4be4: `LAB_02B9(14)` calls `LAB_0174` first).

### 27.2 The sound record (harness, data)

`LAB_02B9(count)` (CODE+0x468a) reads records 0..count-1 of scenario.dbs section 9 (ReadSection(9, A4-29106 + 12 i, i)) into the table at A4-29106. This **corrects** data-structure.md section 7.1, which read the record as an offset, a length and an undecoded tail:

| Offset | Size | Meaning |
|---|---|---|
| +0 | word | not read |
| +2 | word | when +4 is 0: the slot to play (sound n plays sound +2's sample) |
| +4 | long | the length of `SOUND<NN>.SND` (0: no file of its own) |
| +8 | word w | rate in Hz = 0x4000 - (w << 6) (16-bit) |
| +10 | byte | volume 0..255; above 63 plays as 63 |
| +11 | byte | flags: bit 0 = wait for the end; bit 1 = do not cut a sound in flight |

The +0 long of records with a file is the vestigial "offset" chain of section 7.1; only its low word is ever read, and only on the alias records (length 0), where it is the alias. The user's records (counts only): 35 of records 0..39 have files, 5 are aliases (the 5 missing file numbers), 9 carry flag bit 0 (two of them aliases) and 3 (sounds 10, 11, 12) bit 1.

### 27.3 The player JT -32634 = CODE+0xc86 (harness)

`LAB_0073(n)` does the following:

1. Volume = record byte +10.
2. **The setting** A4-29902 (the options' sound line, messages 0x92e + value; it pairs a level for all sounds with one for sounds 10..12):

   | Value | All sounds | Sounds 10..12 |
   |---|---|---|
   | 0 | full | full |
   | 1 | full | volume halved |
   | 2 | full | not played |
   | 3 | volume halved | volume halved |
   | 4 | volume halved | not played |
   | 5 | not played | not played |
   | 6 and up | full | full |

3. The slot is n, or the word +2 when the long +4 is 0.
4. The volume is clamped to 63 after the halving.
5. It calls `LAB_0186(slot, 0x4000 - (w << 6), volume, flags)`.

`LAB_0186` (CODE+0x286e) does the following:

1. Nothing when neither the port nor the request exists.
2. When the playing byte is set:
   * with flags bit 1, CheckIO decides: still busy, the call returns without playing;
   * otherwise AbortIO and WaitIO.
3. The request gets: io_Command 3 (CMD_WRITE), io_Data and io_Length = the slot's buffer and length (slot table `LAB_017D` CODE+0x26b6: 32 x (pointer, length), then a 0xffffffff marker), ioa_Period = 3,579,595 / rate (DIVU, quotient word: the NTSC clock, on PAL machines too), ioa_Volume, ioa_Cycles 1, io_Flags 0x11 (IOF_QUICK | ADIOF_PERVOL).
4. BeginIO, and the playing byte becomes 0xff.
5. With flags bit 0, `LAB_0174` waits for the end.

A rate word whose (w << 6) is 0x4000 makes the rate 0, and DIVU then traps (divide by zero). No user record has one; the port throws.

### 27.4 The sample files and loaders (harness)

`LAB_017E(fh, offset, length, slot)` (CODE+0x27c6, JT -32502) loads a file into a slot:

1. Frees the slot and every later one (`LAB_0121`: FreeMem of each pointer with a length, up to the marker).
2. AllocMem(length, MEMF_CHIP); on a failure it returns 1.
3. Seek(fh, offset, 0): the callers pass 0, so the record's +0 is never an offset.
4. Read(fh, buffer, length): a 16-bit length.
5. Subtracts 0x80 from every byte (DBF on the low word of length - 1).

`SOUND<NN>.SND` is therefore headerless **unsigned 8-bit PCM**. Its rate is the record's (section 27.2), not the 8000 Hz guess of data-structure.md section 8. There are no built-in sounds: every played sample comes from a file.

The callers:

* **Start-up:** `LAB_02B9(14)` loads records 0..13. Each with a length above 0 (signed) opens `SOUND<NN>.SND` (the name built as `MON<NN>.PIC` is) and loads it into its own slot. A missing file or failed allocation takes the fatal exit JT -32760 (codes 10 / 11).
* **Samples (sounds 14 and up):** `LAB_057F` (CODE+0xb260, entities), `LAB_0979` (CODE+0x15c0a, combat set-up), `LAB_1737` (CODE+0x3f848, NPC meetings) and `LAB_1DA9` (CODE+0x5053a) are four byte-identical copies. Each does the following:
  1. Writes A4-15098 = n.
  2. Waits (`LAB_0174`).
  3. Reads record n into record 14 (A4-28938). When its length is 0, it reads record +2's and copies that record's length into record 14, and the file is +2's.
  4. Loads the file into slot 14 (fatal exits 15 / 16).

  Sound 14 then plays it with record n's rate, volume and flags. Loading slot 14 frees slots 15..31 (always empty).
* **The combat set-up** (CODE+0x1607a) loads group 1's section-8 record byte 210 when it is above 0. The combat entry animation plays it as sound 14 (section 17).

### 27.5 Who calls the player (code)

124 call sites. Arguments seen:

| Sound | Where it is played |
|---|---|
| 0 | refusals: a member who cannot act (`LAB_1D56` / `LAB_19E6`), the line reader's full / empty line, trade refusals, traps' failures |
| 2 | LAB_07A9's row-18 lines: a bump with message 0x7e4, the locked door, the other arms; a bump with another message plays 0 (CODE+0x11786-0x11818) |
| 4 | the door opening, before frame 1; a lock opened (`LAB_06DB`) |
| 13 | the door opening, after frame 1 (TryMove CODE+0x11736-0x1174e) |
| 8 + gender byte +414 | a member hurt or killed by traps and pits (sound 9 is an alias of 8) |
| 10..12 | 10 + Random(3) at CODE+0x5064e |
| 14 | a loaded sample: the box `~` code with a byte of 14 and up, pits (kind 9), the NPC's sound, the combat entry |
| any | entity operands (kinds 9, 11, 22, 23) |

The combat round's own sites (CODE+0x205cc-0x235ca) are in the round ports since pass 23 (section 28); the spell, breath and item routines' sites since pass 37 (section 45).

### 27.6 Grades

| Area | Grade | Where |
|---|---|---|
| The player CODE+0xc86 / `LAB_0186`: the setting's arms, slot and alias, volume halving and clamp, rate and period, the abort / WaitIO, the flag-bit-1 CheckIO skip, the flag-bit-0 wait loop (CheckIO, Delay(1), GetMsg), the IOAudio fields at BeginIO, the playing byte | **harness** | `sound.ts` `playSound`; `sound-play-vectors.json` (40 synthetic); 3,000 more in generated/ (seed 101) |
| `LAB_0174`'s device opening and its failure arms | **harness** | `waitSound`; `sound-open-vectors.json` (20); 300 in generated/ |
| `LAB_02B9`, `LAB_017E` (frees, AllocMem, Seek, Read, bias) and the four sample loaders with aliases | **harness** | `loadTable`, `loadSample`, `loadSlot`; `sound-load-vectors.json` (37, made-up records and files); 381 in generated/ |
| The same on the user's section 9 and `SOUND<NN>.SND`: start-up load, sounds 0..13 under each setting, every loader on records 14..39 then sound 14 | **harness** | `sound-retail.json` (138 steps, hashes only) |
| Record layout (+2 alias, +8 rate, +10 volume, +11 flags) | **harness** + data | 27.2 (corrects data-structure.md 7.1) |
| `.SND` = unsigned 8-bit PCM at the record's rate | **harness** (the bias pass) | 27.4 |
| Channel 0 | **hyp** | audio.device's allocation is not run |
| A wait's length = the sample's play time rounded up to a 20 ms poll | **hyp** | the device and Delay are stubs in the harness (the poll count is scripted) |
| Combat round sounds | **harness** since pass 23 (section 28) | 27.5 |

Null controls (in the test): the setting byte, the volume byte, the flags byte and the CheckIO script each change the call stream.

### 27.7 In the remake

* **Engine** (`remake/engine.ts`): every `jt-32634` call and sample loader in the ports' effects becomes a `sound` event, in order: `{ n }` or `{ sample }`. This covers NPC meetings, entities (`entityEvents`), traps, the lock pick, the refusals of `LAB_1D56` and every `emitFx` list. `W6World.sounds` holds the user's `SOUND<NN>.SND`, read at run time.
* **Shell** (`remake/sound.ts` `W6SoundPlayer`): runs the ported routines on an OS model.
  * The device is open, and the start-up `LAB_02B9(14)` runs from the user's section 9 and files.
  * BeginIO becomes a shell voice: the slot's bias-removed bytes, at clock / period of the session's region, volume / 64. A request ends `length / rate` after it starts.
  * A flag-bit-0 wait moves the next start to its end (rounded up to 20 ms). The engine and the view are not stalled (**engine choice**).
  * CheckIO is the request's time, so flag-bit-1 sounds are dropped while one plays.
  * Voices alternate between two shell channels, so a voice scheduled after a wait does not cut the one still playing. The one-request rule is the model's.
  * The pan is the Paula channel 0's (left).
  * The setting byte is read from the engine's A4-29902 at each call. Volume and mute are the shell's.
* **What feeds the player** (`view-factory.ts`):
  * the engine's `sound` events;
  * the door opening (sounds 4, 13);
  * the message layer's `~` codes and sample loads (`msg-layer.ts` `onSound`, A4-15098 from the player);
  * LAB_07A9's sound with the row-18 bump / locked lines;
  * the combat scene (its sample loaded at the scene's start, sound 14 in the entry) and the NPC scene (A4-8814).

  Without the files the player is absent (silent). `__w6Shell.screen().sound` shows the last requests.
* **Browser check** (headless Chromium, `?launch=wizardry6&w6start=stub`, one run): the start-up loaded 12 slots from the user's files. Bumps played sound 2 (3,179 samples at about 10.8 kHz, volume 63/64) on `ShellAudio` (`__crawlAudio.log`: `played`). A wandering fight loaded its sample into slot 14 and the entry played it. No console errors.

### 27.8 Rerun

* Committed sets:
  * `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/sound.py play tools/wizardry6/oracle/sound-play-vectors.json --n 40 --seed 21`;
  * `... open ... sound-open-vectors.json --n 20 --seed 22`;
  * `... load ... sound-load-vectors.json --n 40 --seed 23`;
  * `... retail ... sound-retail.json --seed 7` (the user's files; hashes only).
* Bigger sets in generated/: seeds 101 / 102 / 103 (`--n 3000 / 300 / 400`), checked with `W6_SOUND_PLAY`, `W6_SOUND_OPEN`, `W6_SOUND_LOAD`.
* Tests: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/sound.test.ts tools/wizardry6/remake/sound.test.ts`.

## 28. Pass 23 (2026-12-14): the combat round's sounds and the meeting scene's generator

Two remake gaps closed: fights were silent after the entry animation (`w6-sound-combat-calls`), and the NPC meeting's scene drew from the shell's own generator instead of the meeting's (`w6-npc-scene-rng`).

### 28.1 The round's presentation calls (harness)

The round ports were harnessed with the sound player, the delays and the scene stubbed and not logged, so they left the calls out. The calls are in the code at these points (A = the attacker's struct, D = the defender's, ag / tg = the attacker's / target's group):

| Routine | Calls |
|---|---|
| Attack `LAB_0CD0` (CODE+0x1f33e), preamble | A party member's thrown or shot item (kind 4 or 8) has an animation kind by its item subtype (slot byte +5: 0 -> 5, 6 -> 10, 18 -> 13, 20 -> 11, 21 -> 12, 22 / 83 -> 7, 23 -> 9, 32 / 100 / 101 -> 14, 34 -> 3); a monster's ranged attack by record byte +0x83+hand (2 -> 6, 7 -> 9, 9 / 10 -> 10, 13 / 18 / 19 / 24 -> 8, 28 -> 12, 32 -> 14). With a kind, the missile animation `LAB_0EE1` runs (below) |
| `LAB_0EE1` (CODE+0x24862) -> `LAB_0D9F` (CODE+0x21940) | nothing when A4-10484 is 1, or when a party member aims at the party; else the scene to its frame end, sound A4-10486, three whole frames of 15 steps (**corrected in pass 37**: not three steps), and with the item's spell the hit's burst and `LAB_0E21(2)` |
| Attack, before the strikes (`LAB_0D3E`, CODE+0x20588) | a monster with no animation whose record byte 210 is above 0, not 6 and equal to group 1's: sound 14 (the fight's sample); then `LAB_0E21(A4-18602 / 4)` |
| Attack, each strike | without an animation sound 6; a dodged missile sound 7; a hit sound 7 before the damage dice; a kill `LAB_0E21(w / 4)` then SetStatus; a wound of a party member sound 2, then `LAB_0E21(w / 4)`, then the weapon's effects; after every strike `LAB_0E21(w / 4)` |
| Weapon effects `LAB_0CBB` (CODE+0x1ede0) | case 5 (drain) with damage: `LAB_0E27(4)`, a party member's cry (sound 8 + gender byte +414), `LAB_0E21(w / 2)`; case 6 on a failed save: `LAB_0E27(4)`, `LAB_0E21(w / 4)` |
| SetStatus `LAB_0E3D` (CODE+0x2300c) | the status line `LAB_0E31(tg, ti, msg, 1, snd)` after the state is set (snd = 8 + gender for a party member at state 3 or worse, else 0); on a resisted status with word 9 = 1, `LAB_0E31(.., 0xd8f, 0, 0)` |
| ApplyStatus `LAB_0E45` (CODE+0x23154) | `LAB_0E31` on success, and on a failure when its last word is 1 |
| `LAB_0E31` (CODE+0x22ea6) | `LAB_0E27(2)` when A4-10488 is 2, else `LAB_0E27(4)`; with flag 1, a party member and a sound above 0, that sound; `LAB_0E21(w / 2)` |
| Spell damage `LAB_0E4F` (CODE+0x23366) | `LAB_0E21(1)`; with damage `LAB_0E21(2)`, then a kill `LAB_0E21(w / 4)` + SetStatus, or a party member's wound sound 2 + `LAB_0E21(w / 4)`; `LAB_0E21(w / 4)` at the end |
| Executor `LAB_0FF9` (CODE+0x289a4) | A4-10486 = 6; a status line (stance, the hostage arm) `LAB_0E21(2)` first, then `LAB_0E21(w)` (the hostage) or `LAB_0E21(w / 2)`; a member aiming at itself (message 0xc8b): `LAB_0E21(2)`, sound 0, `LAB_0E21(w / 2)`; each action case `LAB_0E21(2)` before its routine (equip, attack, cast, item, swap, hide, run, breath) |
| Round driver `LAB_102D` (CODE+0x29704) | each stance line `LAB_0E21(2)`, `LAB_0FAA`, `LAB_0E21(w / 2)`; each group cloud `LAB_0E21(2)` first; `LAB_0E21(8)` at the end |

w is A4-18602, the options' delay byte A4-29901 as a word (copied at CODE+0x48d4, 0x70e2, 0x12f1a, 0x131ae; **code**). `LAB_0E21(n)` (CODE+0x22afa) runs n x 10 steps of the round's scene, ended early by a click or Return; `LAB_0E27(n)` (CODE+0x22b52) is a window line and `LAB_0E21(1)`.

`LAB_0FAA` (CODE+0x27a40, the round's message line) has its own calls: with its fourth word 1, `LAB_0E21(2)`, message 0xc80, `LAB_0E21(w / 2)`; else, for a monster whose record byte 210 is group 1's, A4-10486 = 14. The round driver pushes only three words; the fourth is then the driver's own local (**corrected in pass 37**, section 45.2). Only the breath `LAB_0FB1` calls it otherwise.

### 28.2 The harness

`oracle/combat_sound.py` re-runs the committed combat vectors (`combat-vectors.json` attack, `combat-full-vectors.json`, `-proc-`, `-setstatus-`, `-spelldmg-`, `round-vectors.json`) with:

* JT -32634, `LAB_0E21` and `LAB_0E27` stubbed and logged with their arguments;
* `LAB_0EE1`, `LAB_0D9F` and `LAB_0E31` run as the game's code;
* the scene's routines (`LAB_0E1F`, `LAB_0E13`, `LAB_0D78`) stubbed and not logged;
* A4-10484 / -10486 drawn per vector where the old footprint has none (synthetic: the round itself sets 6).

Each replay must give the original vector's generator, its effects (the logged calls aside) and its bytes outside the presentation words. All 414 do. The new vectors are committed as `oracle/sound-combat-<family>-vectors.json`.

### 28.3 In the ports and the remake

* `sound-calls.ts`:
  * `soundCall`, `delayCall` and `delay27` mark the calls.
  * `withPresentation(sink, f)` collects them, with the ports' own logged calls (`note`), into one stream in the game's order.
  * Without a sink nothing is recorded and nothing more is read. The old footprints, effects and tests are unchanged.
* `combat.ts` and `round.ts` call them at the points of 28.1. The sink's stream equals the harness's on every vector (`__tests__/combat-sound.test.ts`, with null controls: no sink, the delay word, the animation sound word, the seed).
* **Engine:**
  * `doRound` runs the round under a sink.
  * It copies A4-29901 to A4-18602, as the game's loader does.
  * It emits each sound as a `sound` event with `routine: 'round'` and `atMs`. `atMs` is the time the delays before it take (`soundTimes`): n x 10 steps, 20 ms a step (**hyp**: the scene's drawing time is not measured), `LAB_0E27` as one step of 10.
  * With the user's delay byte 16, a strike is 800 ms apart and a round 10-20 s.
* **Shell** (`view-factory.ts`): queues the round's sounds by `atMs` on its clock and plays them through `W6SoundPlayer`. `__w6Shell.screen().sound.queued` shows the queue.

### 28.4 The meeting's scene on the meeting's generator (harness)

How the game's input waits use the scene:

* The waits `LAB_178E`, `LAB_179C` and `LAB_177E` test the key first, then the mouse, and only then call `LAB_1769` (CODE+0x40666, 0x40732, 0x403b2).
* A key or click that is there at once costs no scene step.
* A click the wait does not take (outside the regions, or any click in keyboard mode) costs one step.
* An idle wait costs one step per poll, so the game's generator at a wait depends on how long the player takes.

The remake models a player who answers at once:

* **Engine** (`npc-run.ts` `liveScene`): runs the scene's routines on the meeting's memory and generator at the game's points:
  * `LAB_194A` (picture, `LAB_1709`, sound choice, slide-in) between `LAB_1A13` and the stock roll `LAB_1A0D` (`NpcSetupIO.picture`);
  * the box's and the scripts' `LAB_1764` / `LAB_1709` / `LAB_1774`;
  * the slides `LAB_1776`;
  * the pauses `LAB_1796` at their whole n x 10 steps (no input is stored in a pause: **engine choice**);
  * one `LAB_1769` per click a wait does not take (`NpcSceneHooks.step`; `npc.ts` `npcInput` and the spell pick's wait in `npc-magic.ts`).

  Nothing is drawn: there are no picture files and the BitMap is a scratch one. The bytes the routines write do not depend on the pictures.
* **Shell** (`npc-view.ts`): `npcTimeline` records the meeting's generator and written bytes before each scene call. The view restores them before it plays the call, so a slide or pause draws what the engine drew. The view's idle steps between calls are display only.

Harness `oracle/npc_scene.py meeting`:

* The menu family's whole `LAB_1A1F` on the play screen, with `LAB_194A`, `LAB_1769` and `LAB_1776(1)` run as the game's code.
* The member pick and scripts are answered by the agent. Set-up, stock roll, box, talk and the other actions are no-ops.
* 40 synthetic vectors: 440 waits, 3,212 scene steps.

Test `__tests__/npc-meeting-scene.test.ts`. At every wait the generator, the picture and the regions equal the game's; at the end the scene's memory, the state words, the generator and the sound stream do. Null controls: without the scene every vector disagrees, and so does another seed.

### 28.5 Grades

| Area | Grade | Where |
|---|---|---|
| The calls of 28.1 in the attack, the weapon effects, SetStatus / ApplyStatus / `LAB_0E31`, spell damage, the executor and the round driver: sounds 0, 2, 6, 7, 8..12, 14 and every delay with its argument, in order | **harness** | `combat-sound.test.ts`; `sound-combat-*-vectors.json` (414) |
| `LAB_0EE1` / `LAB_0D9F` (the missile animation's sound and delay) | **harness** | the same vectors (the item's subtype tables as code) |
| A4-18602 = A4-29901 | **code** | 28.1 |
| A delay unit = 10 scene steps of 20 ms; `LAB_0E27` = one unit | **hyp** | the scene's drawing time is not measured |
| `LAB_0FAA`'s own calls (fourth word from the caller's stack) | **code**, not emitted | 28.1 |
| The meeting's scene draws on the meeting's generator: slide-in before the stock roll, idle steps for clicks not taken, the slide-out | **harness** | `npc-meeting-scene.test.ts`; `npc-scene-meeting-vectors.json` (40) |
| The scene's calls from the box, the scripts, the talk unit and trade inside a whole meeting | **code** (each harnessed alone: 26, 23-25) | not in the whole-meeting runs |
| A pause at its full length; zero idle steps at an answered wait | **engine choice** | 28.4 |
| The 3D view redraw's write of A4-15104 during the meeting's scene | **hyp** (not read by the meeting) | stubbed in the harness, not made by the engine |

### 28.6 Open

**Pass 37 (section 45) closed this list except the last point and ran the browser check; pass 38 (section 46) closed the round's scene pictures.**

* `w6-sound-combat-calls-2`:
  * the spell dispatcher's 46 `LAB_0EE1` calls (`LAB_0F06`);
  * the breath `LAB_0FB1` with `LAB_0FAA`'s sound 14;
  * the item, hide and run routines' own calls;
  * the vanish animation's sound 5 in the scene step `LAB_0E13` (A4-10458);
  * a click or Return ending a delay early;
  * the round's scene pictures during the delays.
* The browser check of a fight's round sounds on `ShellAudio` was not run this pass.

### 28.7 Rerun

* `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/combat_sound.py <family> IN OUT`, run under bash. The families and their sets:

  | Family | IN | OUT |
  |---|---|---|
  | attack | `combat-vectors.json` | `sound-combat-attack-vectors.json` |
  | full | `combat-full-vectors.json` | `sound-combat-full-vectors.json` |
  | proc | `combat-proc-vectors.json` | `sound-combat-proc-vectors.json` |
  | setstatus | `combat-setstatus-vectors.json` | `sound-combat-setstatus-vectors.json` |
  | spelldmg | `combat-spelldmg-vectors.json` | `sound-combat-spelldmg-vectors.json` |
  | round | `round-vectors.json` | `sound-combat-round-vectors.json` |

  All paths are under `tools/wizardry6/oracle/`. The default seed is 1.
* `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/npc_scene.py meeting tools/wizardry6/oracle/npc-scene-meeting-vectors.json --n 40 --seed 21`.
* Tests: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/combat-sound.test.ts tools/wizardry6/__tests__/npc-meeting-scene.test.ts tools/wizardry6/remake/engine.test.ts tools/wizardry6/remake/npc.test.ts`.
* Other sets: `W6_SOUND_<FAMILY>_VECTORS`, `W6_NPC_SCENE_MEETING`.

## 29. Pass 24 (2026-12-14): SPELL and USE outside combat

**Correction to 19.4.** `LAB_1D0D` / `LAB_1CCB` are not the camp's cast command: their one caller (CODE+0x4fd3c) is the chest loop, so they are the chest menu's SPELL option (**code**). Casting and using outside combat go through the exploration options menu and the main loop's state dispatcher, below.

### 29.1 The path (code)

* The options menu `LAB_0898` (CODE+0x138ce, exploration region 4) offers nine items, messages 0x7d5..0x7dd (search, review, spell, use, open, order, rest, disk, exit).
* SPELL: the member pick `LAB_0768(0x7ed, 1)` into A4-15304, the gate `LAB_081A` (CODE+0x12676: condition byte +417, timers +292 and +293 all 0; else sound 0), then A4-18610 = 0x13 and the menu's return state 5.
* USE: the same, plus the member's record +428 above 0; state 0x14.
* The state dispatcher `LAB_1DA6` (CODE+0x504f8) clears A4-3078 / -3076, sets the blink A4-10596 = -1, calls `LAB_1F67(A4-15304)` (0x13) or `LAB_1F42(A4-15304)` (0x14) and sets the state back to 5.

### 29.2 Cast `LAB_1F67` (CODE+0x54b08), harness

1. Key string message 0x7d1 into A4-3088; A4-11722 = 0; the command window's begin; window (0, 19, 19, 5, priority 10, border -4) filled with 0x20, pen 3.
2. The spell pick `LAB_1EF7`: the combat pick `LAB_1908` / `spellPick` (19.1) with A4-3088 as its key string; a target-kind-1 spell asks the camp member pick `LAB_1DC8(0x7ee)` into A4-9760.
3. Points: record +40 + 4 x realm -= spell byte 2 x power. No fizzle roll.
4. The effect `LAB_1EA4(caster, spell, power, A4-9760)` (CODE+0x524ca): the NPC module's `LAB_18BB` (25.4) without its member lines and spells 50 / 56, plus 39 KNOCK-KNOCK (`LAB_1E0A`), 60 (`LAB_1E58`, the map display) and 62 (nothing).
5. Stamina: record +28 -= Random(power) + spell level + power; below 0 it is 0 and the faint timer +292 = Random(6) + 6.
6. Window destroyed, command window ended, `fillDivider(row 18, 0)`, `dividerMark(row 24, 0)`, and with A4-3078 above 0 the result line `LAB_1E02(A4-3078)`.

KNOCK-KNOCK `LAB_1E0A`: `LAB_1E04` finds, from the block byte 1728 + region, a kind-7 entity on the party's cell whose field (facing x 2, width 2) is 1 or 2. diff = operand & 0x1f; roll = (R(2p) + R(2p) + R(2p) + 3) / 2. Result 1 when roll < diff, 2 when the field is 2 and diff is 0, else 0: `LAB_1E01` clears the door word A4-18146[facing] and the entity's bits and plays sound 4. A4-3078 = 0x841 + result, A4-3076 = result (**harness**).

The camp member pick `LAB_1DC8` (window (0, 19, 19, 5, prio 0x19, -4), tile text 0x7eb, text 0x7ec, the prompt on row 18 at column 10 - (len + 6) / 2, the cancel cell on row 18, start selection -1; key 2: sel >= 2 ? sel - 2 : -1) and the input wait `LAB_1DB4` (keys through A4-3088 via JT -32412, an unmapped key loops with no idle step; clicks through JT -32616; a click that misses, or any click in keyboard mode, runs the idle step: with A4-11722 = 0 the torch frame flips, the view is redrawn (JT -32358) and the blink runs if the frame equals the saved one, else `LAB_1DAE` (Random(40) <= 0: sound Random(3) + 10); then A4-11722 = (A4-11722 + 1) mod 10) are **harness**.

The result line `LAB_1E02`: `fillDivider(row 18)`, flush, the message centred on row 18 in pen 0x12, sound 0 when A4-3076 is set, the pause `LAB_1DBE(A4-18604 / 2)`, `fillDivider` again (**harness**).

### 29.3 Use `LAB_1F42` (CODE+0x5430a), harness

* Windows: title (0, 19, 19, 5, prio 10, -4), list (20, 19, 20, 5, prio 20, -5). Title: message 0x7f1 with '$' replaced by the member's name in lower case, on row 18 at column 10 - (len + 1) / 2; `dividerMark(row 24)`; prompt 0x7f2 at (2, 1) in pen 0x12; the list frame; flush.
* The list: A4-7888 rows, A4-7932 = row -> slot (worn slots, then pack slots + 10); names at A4-9758 + 16 x slot, counts at A4-8674 + 2 x slot from the stackable table A4-31716. Cancel text 0x7f3; regions 0..4; the loop is the combat item pick's (19.2) bounded by A4-7888, rows drawn by `LAB_1F39`.
* On a choice (in this order):
  1. The key-item check `LAB_1ECB`: a kind-0x13 entity whose word 0 is the item id sets the level's flag bits from its operand bytes, then plays its sound (operand >= 14: loads that sample through `LAB_1DA9` unless it is A4-15098 already, then sound 14) and sets A4-18148 = index + 1; a kind-7 door whose word 1 is the item id with field 1 or 2 is unlocked (A4-3078 = 0x841, A4-3076 = 0). Either uses one charge.
  2. An item spell (item word +28 nonzero): a target-kind-1 spell asks the member pick 0x7f0 (cancel ends it); then one charge and the effect `LAB_1EA4`.
  3. A level key (byte +69 = 4, word +24 = the level): set bits on the level's two flag tables (byte +26 cleared, +27 set); one charge.
  4. Kind 5 (+69 = 5): level 8 sets A4-18136 = 1 (levitation); elsewhere A4-3078 = 0x807, A4-3076 = 1.
  5. Else A4-3078 = 0x7fe, A4-3076 = 1.
* The charge routine `LAB_1DFB` is `useOne` (npc-script.ts) and its empty-hand reset `LAB_1DE6` is the NPC module's (**harness**).

### 29.4 The harness

`oracle/camp.py` runs `LAB_1DA6` with the state 0x13 or 0x14, everything below it for real, and stubs only: the view redraw `LAB_057D` (logged), the pause `LAB_1DBE` (logged), WIZARD EYE's map `LAB_1E58` (logged with its power), the sample loader `LAB_1DA9` (logged, writes A4-15098). The world: an entity block with kind-7 doors and kind-0x13 key spots on the party's cell, the pose, level, door words, flag tables, party effects, torch frame and tick. Agents click or type through the picks (repeat clicks on the realm and power, stray clicks for the idle step). Compared: the picture and regions at every wait, the final picture, the generator, the log, the party records, effects, globals (A4-9760, -3078, -3076, -18136, -18148, -15098, -11736, -11722, -10596, -18610, -7888), flag tables, door words and a hash of the entity block.

* Synthetic: 90 vectors kept from 900 (every feature at least once, rarest first), every one equal; 58 effect cases, the four result lines (0x841, 0x842, 0x7fe, 0x807), knock sound 4, key spots with sample loads and sound 14, level keys, levitation, WIZARD EYE, idle steps with view redraws, both input modes, both commands.
* Retail: 30 vectors on the user's fonts, portraits, tables and messages (hashes only), every one equal.
* Null controls: the generator, a spell cost byte, the key string, an item's spell word, the facing (`__tests__/camp.test.ts`).
* Not hit: KNOCK-KNOCK's hard-door line 0x843 (field 2, diff 0) has no vector (**code** only).

### 29.5 In the remake

* `camp-magic.ts`: `campState` (`LAB_1DA6`), `campCast`, `campUse`, `campEffect`, `knock`, `memberPickCamp`, `spellPickCamp`; the combat pick and the NPC module's effect and charge ports are reused.
* Engine (`remake/camp-run.ts`, `engine.ts`): commands `{ kind: 'cast', who }` / `{ kind: 'use', who }` stood in for `LAB_0898`'s SPELL / USE (since pass 25 the options menu leads here, section 30; the commands stay as debug). They test the gate `LAB_081A` (sound 0 and a refusal), USE's +428 test, then enter mode `camp`. `menuKey` / `menuClick` feed the picks. As the NPC meeting, the run replays from its start generator with the inputs so far on a copy-on-write layer; at the end the writes and the generator are committed, the result line goes out as a `message` (`routine: 'strip'`), sounds through `soundFx`, and the mode is back to `explore`. `camp` is saved and restored. Engine choices: mouse mode; the pause and WIZARD EYE store no input (`camp-eye` event); an answered wait runs no idle step.
* Shell: `screen-view.ts` replays the run on the live play screen; `view-factory.ts` sends clicks in `camp` mode as `menuClick`; keys C (cast) and T (use) for the selected member, and the cursor keys / Return / Esc in the picks (`keys.ts`).

### 29.6 Open

* ~~The options menu `LAB_0898` itself~~: done in pass 25 (section 30); the engine reaches SPELL / USE through it.
* WIZARD EYE's map `LAB_1E58`: done in pass 36, section 43.
* The pause `LAB_1DBE`'s frames and the idle step's timing in the shell (the shell does not run idle steps while a pick waits).
* KNOCK-KNOCK's hard-door line 0x843 has no dedicated vector in the committed set.

### 29.7 Rerun

* `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/camp.py tools/wizardry6/oracle/camp-vectors.json --n 900 --seed 5 --keep 90` (about 5 minutes).
* `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/camp.py tools/wizardry6/oracle/camp-retail.json --n 60 --seed 7 --retail --keep 30`.
* Tests: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/camp.test.ts tools/wizardry6/remake/camp.test.ts`. Other sets: `W6_CAMP`, `W6_CAMP_RETAIL`.

## 30. Pass 25 (2026-12-14): the exploration options menu

The options menu `LAB_0898` (CODE+0x138ce) is what the exploration command window's region 4 (and its key) opens. It is run whole under Unicorn and ported (`options-menu.ts`); the engine runs it in an `options` mode, and its SPELL / USE now lead into section 29's camp picks.

### 30.1 The menu `LAB_0898`, harness

1. The command window is deferred (begin), a window (0, 19, 19, 5, priority 20, border -4) is filled with 0x20 in pen 3, row 18 is cleared and marked, the screen is flushed.
2. A4-10890 = 1. The title message 0x7d2 is printed on row 18 at column 3 in pen 0x12.
3. The nine items 0x7d5..0x7dd go through the list menu `LAB_07D2` with three rows to a column and seven columns apart. Item 5 (ORDER) is hidden when the party has fewer than two members.
4. The window is destroyed. The item runs (table below), then the command window ends and row 18 is cleared.

| Item | Routine | What it does | Grade |
|---|---|---|---|
| 0 search | `LAB_06D1` (CODE+0xee54), then `LAB_07A0(1)` | section 31 | harness (pass 26) |
| 1 review | member pick 0x7ea into A4-15304; not -1: `LAB_07A0(1)`, A4-18610 = 0x11, A4-18608 = 5 | state 0x11 runs `LAB_1294` (CODE+0x30b50) from the main loop: the character sheet, section 32 | harness |
| 2 spell | member pick 0x7ed; not -1 and `LAB_081A`: `LAB_07A0(1)`, state 0x13, A4-18608 = 5 | section 29 | harness |
| 3 use | the same with 0x7ef and record +428 above 0; state 0x14 | section 29 | harness |
| 4 open | `LAB_071B` (CODE+0xfee4), then `LAB_07A0(1)` | section 31 | harness (pass 26) |
| 5 order | `LAB_07EF` (CODE+0x11eea) | section 31 | harness (pass 26) |
| 6 rest | `LAB_0808` (rest, itemuse.ts `restParty`, harnessed alone); on 1 (interrupted): the encounter pick `LAB_072E(LAB_0732(A4-18330))` into the word at *A4-18306, A4-15100 = A4-15128 = 0, state 10 | a wandering fight | harness (the pick and the state); the composition with `restParty` is code |
| 7 disk | `LAB_0890` (30.3) | | harness |
| 8 exit | nothing | | harness |

### 30.2 The list menu `LAB_07D2`, the input wait `LAB_0798` and the member pick `LAB_0768`, harness

* `LAB_07D2(win, base, flags, x0, y0, colStep, rows, colour, cancel)` (CODE+0x1188a): the shown items (flag 1; -1 ends the list) are numbered n. Each is message base + index, at ((n / rows) x colStep + x0, n mod rows + y0), drawn with the tile font (pen 3); region n covers its text. In keyboard mode the selection is redrawn in inverse text (pen -colour). Keys from `LAB_0798`: 1 left (one column back), 2 up, 3 right, 4 down, 5 Return; a click chooses its region at once (a click past the items gives -1). With cancel = 1 the menu has a cancel cell on row 18 (messages 0x7eb / 0x7ec) and starts on it; no caller in this pass uses that.
* `LAB_0798(keys, regions)` (CODE+0x1120c) is `LAB_1DB4` (29.2) without the blink. Keys go through the string at A4-10874 (message 0x7d1, written by `LAB_0764` when the play screen is set up). A click in mouse mode that hits a region sets A4-18596 = 1. A miss, or any click in keyboard mode, runs the idle step at CODE+0x11248: with A4-11722 = 0 the torch frame flips and the view is redrawn, else `LAB_072B` (Random(40) <= 0: sound Random(3) + 10); then A4-11722 = (A4-11722 + 1) mod 10.
* `LAB_0768(msg, flag)` (CODE+0x10afc) is the camp pick `LAB_1DC8` (29.2) with these differences: it returns 0 at once for a party of one; its window has priority 0x19; the prompt is centred at 10 - (len + (flag ? 5 : 0) + 1) / 2; the keys are 1 / 3 for the columns and 2 / 4 for the rows (up from the first row goes to the cancel cell).
* `LAB_081A` (CODE+0x12676) is `campGate`: the member may act when record +417, +292 and +293 are all 0; otherwise it plays sound 0.

### 30.3 DISK `LAB_0890` and the configuration `LAB_082B`, harness

* `LAB_0890` (CODE+0x13782): a window (0, 19, 40, 5, priority 20, border -1), rows 18 and 24 cleared, the row-18 line 0x898 (`LAB_078D`), and six items 0x899..0x89e in two columns 20 apart (item 3 is never shown). The items:
  * 0: save, `LAB_0870` (CODE+0x13212, not ported).
  * 1: save, then A4-18610 = 7 (the quit state: `LAB_00AA(1, 0)` and `LAB_0338`) unless the save returned -1.
  * 2: state 7 without saving.
  * 4: the configuration, then the DISK menu again.
  * 5: back.
* `LAB_082B` (CODE+0x12860): a window (0, 19, 40, 5, priority 22, border -1), the row-18 line 0x903, labels 0x8fc..0x902, and eight values printed by `LAB_0820` (CODE+0x126f8). Each value's field is blanked first. The values:

  | Row | Byte | Range | Shown as |
  |---|---|---|---|
  | 0 | A4-29902 (the sound player's setting, section 27) | 0..5, wraps | text 0x92e + v |
  | 1 | A4-29901 (the delay) | 0..255; past an end plays sound 0; A4-18602 follows it at once | the number |
  | 2 | A4-29899 | 0..2, wraps | text 0x935 + v |
  | 3 | A4-29898 (the input mode) | 0..1 | text 0x938 + v |
  | 4 | A4-29897 (the graphics mode) | fixed: sound 0 | text 0x93b + v |
  | 5 | the string A4-29922 | edited with the line editor JT -32352 (CODE+0xb41c), 19 columns | the string |
  | 6, 7 | the strings A4-29982, A4-29962 | fixed: sound 0 | the strings |

  Left and right change the value. Up and down move through the rows and the exit cell on row 18 (0x904 tile / 0x905 text). A click on a value selects it and steps it forward; region 8 (row 1's left half) steps the delay back. The screen ends with Return on the exit cell.
* On leaving:
  1. The sound wait JT -32508.
  2. After any change, the 0x19e bytes at A4-30310 (the scenario header block the game loads at start-up) are written back to the header file (CODE+0x130ce..0x131a8: open, seek 0, write, close; a failed write prints line 0x8d2 through `LAB_081F`). So the settings outlive the session in the game.
  3. A4-18602 = A4-29901.
  4. The input mode is applied as at start-up (CODE+0x4972): with bit 12 of A4-18600 (a mouse is present) and A4-29898 = 1, the pointer goes on and A4-18598 = 1; otherwise the pointer goes off and A4-18598 = 0.
  5. JT -32622 clears the click word A4-18594.
* Census: A4-29899 is read only by this screen (CODE+0x12790 shows it, 0x12f24 changes it; set at load 0x70ca). Nothing in Bane uses its value (**code**).

### 30.4 The harness

`oracle/options.py` runs `LAB_0898` whole on screen4.py's play screen. Everything in 30.1-30.3 runs for real. The stubs are all logged:

* the item routines `LAB_06D1`, `LAB_071B`, `LAB_07EF`;
* REST `LAB_0808` and the save `LAB_0870`, each answering with the agent's value;
* the member box `LAB_0751` and the view redraw `LAB_057D`;
* the line editor and the pointer calls;
* the header write (a hash of the block and A4-29830).

The agent clicks regions or types cursor keys and Return, walks to chosen items, steps settings, and sends stray clicks and unmapped keys. Each vector compares:

* the picture and regions at every wait, and the final picture;
* the generator and the log;
* the party records and the party effects;
* thirteen globals (state, sub-state, member, A4-10890, torch, tick, delay word, input mode, A4-15100 / -15128, A4-10886, the click words);
* the clock longs, the 0x19e-byte block and the encounter word.

* Synthetic: 80 vectors kept from 800 (rarest features first), every one equal. They cover every item; states 5, 7, 10, 0x11, 0x13 and 0x14; every DISK item and the save's three answers; header writes; the line editor; the pointer on and off; idle steps with view redraws and ambient sounds; both input modes; parties of one to six.
* Retail: 60 vectors kept from 300 on the user's fonts, portraits, tables and messages (hashes only; the party, block and world made up), every one equal.
* Null controls (`__tests__/options.test.ts`): the generator, the key string, the party size, a configuration byte, the gate byte.

### 30.5 In the remake

* `options-menu.ts`: `optionsMenu`, `listMenu`, `memberPick`, `canAct`, `diskMenu`, `configMenu`. The waits are the input waits (`menu` / `disk` / `pick` / `config`, with their regions), plus `rest` and `save`.
* Engine (`remake/options-run.ts`, `engine.ts`):
  * Command `options` opens mode `options`, and `menuKey` / `menuClick` feed it. It is replayed from its start generator on a copy-on-write layer and saved mid-menu, as section 29's camp is. At its end the writes and the generator are committed.
  * Then:
    * states 0x13 / 0x14 enter the camp picks for the member;
    * REST's interruption starts the wandering fight;
    * state 7 ends the game (`quit`, mode `over`);
    * REVIEW runs the character sheet (section 32); the save and the line editor emit `not-ported` with their routine and TODO id.
  * REST is answered inside the replay by `restParty` on the layer, the save by -1 (nothing saved).
  * Engine choices:
    * A mouse is present (A4-18600 bit 12 set at the menu's start).
    * The key string A4-10874 is message 0x7d1 (written at the menu's start when empty, as `LAB_0764` would have).
    * The input mode the menu starts in is the last A4-18598 (mouse by default).
  * `cast` / `use` stay as debug commands.
* Configuration: `view().config` gives the six bytes A4-29902..-29897. `options-done` carries them and whether the game would have written its header. The shell keeps them in its per-title store (key `config`) and gives them back at start with command `config`. Sound (A4-29902) and the delay (A4-29901 -> A4-18602) are read by the sound player and the round's delays as before.
* Shell: region 4 and Return open the menu. Clicks and the cursor keys / Return go to it, and `screen-view.ts` replays it on the live play screen.

### 30.6 Open

* REVIEW `LAB_1294` (state 0x11) is done in pass 27 (section 32); SEARCH, OPEN and ORDER in pass 26 (section 31).
* The save `LAB_0870` and the quit state 7: done in pass 33 (section 38).
* The line editor JT -32352 (CODE+0xb41c) for the save-drive string: not ported, no use in a browser (section 38.4).
* The rest screen: done in pass 33 (section 39).
* `LAB_0808`'s own screen (its row-18 line 0x7f4, `LAB_0784` and its key poll) is not harnessed. Only its result is used (`restParty`).
* The list menu's cancel row (cancel = 1) has no caller in this pass.

### 30.7 Rerun

* `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/options.py tools/wizardry6/oracle/options-vectors.json --n 800 --seed 5 --keep 80` (about 4 minutes).
* `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/options.py tools/wizardry6/oracle/options-retail.json --n 300 --seed 7 --retail --keep 60`.
* Tests: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/options.test.ts tools/wizardry6/remake/options.test.ts`. Other sets: `W6_OPTIONS`, `W6_OPTIONS_RETAIL`.

## 31. Pass 26 (2026-12-16): SEARCH, OPEN and ORDER

Harness: `tools/wizardry6/oracle/options2.py` (the same Unicorn run of the user's Bane as `options.py`, with the menu agent weighted toward the new items and the door screen's items; the key, click and timer answers are scripted at each wait). Vectors: `oracle/options2-vectors.json` (80 synthetic worlds) and `oracle/options2-retail.json` (hashes only, no retail bytes); full sets go to `oracle/generated/`. Port: `options-menu.ts` (`searchItem`, `openItem` with `doorScreen`, `orderItem`) and `entities2.ts` helpers; test `__tests__/options2.test.ts` (pictures and regions at every wait, party records, effects, globals, maze and entity blocks, the order arrays, generator state, log; null controls for each of the three).

### 31.1 SEARCH `LAB_06D1`, harness

The party's cell and facing are tested for the secret-door feature, then the entities on the cell are scanned: a hidden door (kind 7, search field 2: `LAB_06C7`) turns the facing's wall into a doorway, takes the secret-door feature away and clears the field; a hidden trigger (kind 8: `LAB_06CE`) sets or clears its flag in the level's transient table and is marked fired. A find plays its sound and a message; nothing found plays the refusal sound. The menu then runs the timer tick `LAB_07A0(1)`.

### 31.2 OPEN `LAB_071B` and the door screen `LAB_070D`, harness

The entities on the party's cell are taken in order. A treasure spot facing the party (`LAB_0717`) sets state 0x15 (the engine then runs the treasure step of section 20). A door whose lock field on the facing side is 1 (locked) or 2 (stuck) opens the door screen: the six tumbler thresholds A4-10916 are rolled from the door's difficulty, a window shows the door, and the items offer the member pick, the tumbler game, the force game or LEAVE; the screen ends on LEAVE or when the door opened. The locked pick `LAB_06F9` was harnessed in pass 7 (`thief.ts` `pickLock`). The force game `LAB_06DD` is new here and ported as `thief.ts` `forceDoor`: the bar needed from the member's strength byte and the door's difficulty, fatigue and exhaustion on the member's stamina, the round measure and the last round counting, unlock or (1 in 3) jam on a miss, a stuck lock always returning 2. Harness: `oracle/combat6.py forcedoor` (60 committed vectors in `oracle/forcedoor-vectors.json`, 1,500 run, key and timer endings, null controls in `__tests__/thief.test.ts`).

### 31.3 ORDER `LAB_07EF`, harness

Five member picks without cancel; each pick takes a member out of the line and puts it in the next place; the last member left goes last. Only the two order arrays (A4-15330, A4-15318) change.

### 31.4 In the remake

The three items run in the engine's `options` mode through `options-run.ts`; the stubs and their `not-ported` events are gone. The door screen's tumbler and force waits are answered by the ports `pickLock` / `forceDoor`; engine choice: the player's CR arrives on the third round (the game's rounds are real time). A SEARCH that opens a wall drops the cached live planes (`mapEdit`). State 0x15 after OPEN runs the engine's treasure spot.

### 31.5 Open

The items listed in 30.6. REVIEW is section 32.

## 32. Pass 27 (2026-12-22): REVIEW, the character sheet

Harness: `tools/wizardry6/oracle/sheet.py`. `LAB_1294` runs whole on the play screen of `screen4.py`. Stubs (logged): the four unported routines, the timed delay `LAB_005E`, the input flush `LAB_0170`, and the key queue. Vectors: `oracle/sheet-vectors.json` (synthetic: fonts, portraits, messages, class tables, item records, parties, stack kinds, pens, recipes) and `oracle/sheet-retail.json` (hashes only; the user's fonts, portraits, tables, messages and class tables with made-up items and parties); full sets go to `oracle/generated/`. Port: `tools/wizardry6/sheet.ts`; test `__tests__/sheet.test.ts` (picture and regions at every wait, final picture, generator, log, party records, globals; null controls).

### 32.1 Dispatch

`LAB_1294` (CODE+0x30b50) sets the blink counter A4-10596 to -1. State 0x11 calls `LAB_14FE` for the member in A4-15304. State 0x16 calls JT -32232 = `LAB_1705` (CODE+0x3ec20): the level-up screens after a fight or a meeting. That is not part of REVIEW and is not ported (`w6-levelup-screen`; the engine applies level-ups without the screen).

### 32.2 The sheet `LAB_14FE`, harness

Three windows: a framed panel (20,4) 20x16 for the lists, the sheet (0,0) 40x20 and the command window (0,20) 40x4. The state word takes A4-18608 (5 from the menu). Before every command `LAB_1446` redraws the sheet:

* frame `LAB_12C1`;
* left side `LAB_12E4`: portrait, identity, the numbers of the record, condition and timer icons, the load line (`LAB_12DB` sums the weights into +32; `LAB_12CF` gives the penalty by load percentage: up to 66 none, to 75, to 90, above; its stamina part is written to +421) and the six spell point pools `LAB_12E0`;
* right column `LAB_1519`: armour class by part and the carried rows, equipped rows marked.

The command list `LAB_1298` shows the items the member can use. Items: EQUIP, SPELL, TRADE, EXAMINE, BAG, COMBINE, USE, DROP, SKILL, EDIT, REVIEW (another member), EXIT. State 4 (A4-18608) and state 13 show a subset; a party of one has no TRADE or REVIEW; an empty inventory removes EXAMINE, USE and DROP; fewer than two rows removes COMBINE; a member with a condition or either of the bytes +292 / +293 has no SPELL or USE.

### 32.3 The commands, harness

* **EQUIP** `LAB_15F5`: section 14's rules with its screen. Each category's candidates are listed on the sheet with a NONE line; the hand icons in the member box follow the picks; after the categories each equipped item with a power asks yes / no.
* **TRADE** `LAB_1453`: pick a member, type an amount of gold (8 digits, asked again until it is 0..gold), then pick rows while the receiver has room. Rows with flag bit 0 or 1 are refused. A stack asks a quantity (3 digits). The row joins the lowest matching stack with room, else takes the next carried row, else the next bag row.
* **Number line** `LAB_1447`: Return ends, Backspace erases, other digits append up to the width; an empty line is 0.
* **EXAMINE** `LAB_1538` with identification level 0: a window of the item's kind, the class / race letters or the spell it casts, whether this member can use it (kinds 0..3), the professions bits, hands or armour class, and the weight. It closes on Return or a click. The identification branches are only reached from spells and are not ported.
* **BAG** `LAB_1331`: the bag window (up to 12 rows 10+); put a carried row in (not an equipped one), take one out, throw one away (not one with flag bit 6).
* **COMBINE** `LAB_1479`: two carried rows, the second not equipped (the pair is swapped if needed). Equal stackables join up to 250; otherwise the nine recipes at A4-30570 (item, item, result) are tried (`LAB_1473`, `LAB_1471`; the result's count is rolled from the item record).
* **DROP** `LAB_1305`: refused when the row's flags have bit 0, 1 or 6.
* **REVIEW** `LAB_1402`: the party's member boxes (the same drawing as `LAB_03D8`), a name list and NONE; the sheet then shows that member.
* **Input** `LAB_13F7`: a key of the string at message 300, or a click on a region.

### 32.4 In the remake

The engine's `options` mode continues into the sheet in the same replay (`options-run.ts`): state 0x11 after `LAB_0898` runs `reviewState`, with the same input list, so a save in the sheet restores. Its writes and the generator are committed when the sheet ends. SKILL and EDIT emit `not-ported` (SPELL and USE run since pass 28) and return to the command list.

### 32.5 Open

* ~~`w6-sheet-spell`, `w6-sheet-use`~~: done in pass 28 (section 33).
* ~~`w6-sheet-skill`, `w6-sheet-edit`, `w6-levelup-screen`~~: done in pass 29 (section 34).

### 32.6 Rerun

* `tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/sheet.py tools/wizardry6/oracle/sheet-vectors.json --n 100 --seed 5 --keep 60`
* the same with `sheet-retail.json --retail --n 45 --seed 7 --keep 30`
* Tests: `npx vitest run --maxWorkers=2 tools/wizardry6/__tests__/sheet.test.ts tools/wizardry6/remake/options.test.ts`. Other sets: `W6_SHEET`, `W6_SHEET_RETAIL`.

## 33. Pass 28: the character sheet's SPELL and USE

Harness: `tools/wizardry6/oracle/sheet.py` (section 32's, with the two stubs removed): `LAB_13F0` and `LAB_142C` run for real inside `LAB_14FE`, everything below them included. Only the skill screen, the edit menu, the delay, the input flush and the key queue stay stubbed. Port: `tools/wizardry6/sheet-magic.ts`; the identification lines are `sheet.ts` `examine` with a level. Sheet `-4(A5)` is the sheet window (the eighth argument of both commands), the panel is A4-9064.

### 33.1 SPELL `LAB_13F0`, harness

A title on the command window, then the pick `LAB_139E`. With `castable` 0 (states 4 and 13) the pick only browses: the chosen spell is returned at once and nothing changes. Else, with a result (power x 256 + spell): the realm points lose cost x power, stamina loses `Random(power) + spell level + power` (below 0: 0 and the faint timer +292 = `Random(6) + 6`), and only then the effect `LAB_1359` runs. There is no fizzle roll. (The camp cast, section 29.2, pays the stamina after the effect.)

### 33.2 The pick `LAB_139E`, harness

It has the combat pick's three stages (section 19.1) with its own windows: a panel (20,4) 20x16 with its frame `LAB_138B` and a list (21,7) 19x8 (`LAB_1388`). The realm is chosen on the sheet's six point pools (the icon blinks) or the panel's cancel cell; the list shows seven rows (`LAB_1398`) of the known spells (`LAB_1395`); the power is 1..(level - spell level + 1, clamped to 6) or 0 = cancel; a cost above the realm's points shows as three stars and is not taken. A target-kind-1 spell asks the member pick `LAB_1402`. Every input wait first draws one blink phase (`LAB_13F4`).

### 33.3 The effects `LAB_1359`, harness

The sheet's copy of the effects. Spells 10, 15, 26, 30, 38, 41, 46, 51, 53, 57, 64, 68, 70, 77, 80, 81 have the camp's arithmetic (section 29.2). After 10, 15, 26, 51, 57, 64, and after 46 / 77 when their condition held, the target's box is drawn in the panel for `LAB_005E(4)` (`LAB_1352`). There is no 39 and no 60 here. Two effects the camp does not have:

* **54**: with anything carried, the input is flushed, the caster picks a carried row and the examine window `LAB_1538` opens with level = power (33.4).
* **73**: every carried row with flag bit 1 is dropped (`LAB_1305`). The loop index goes on after a drop, so the row that moves into the dropped place is not tested.

### 33.4 Identification: `LAB_1538` with a level, harness

The same window and name as EXAMINE. When `3 x level` is not above the item's byte +62, one failure line. Else, by item kind (+60):

* kinds 0..4: bytes +26, +27 and word +24 as a damage line; the signed byte +71 when not 0.
* kinds 0..3, 5..11, 14, 15: when bytes +66 and +67 differ, +66 - +67 with a plus sign (the game's test after `TST` can never take its branch, so a negative difference shows both signs).
* any kind: byte +63 as four glyphs (`LAB_1536`, digits from message 479) when not 0; the spell of word +28 with the row's charges; byte +68 as four glyphs.
* kinds 0..4: the set bytes among +46..+53 as names. Kinds 5..11 instead: six values `(+33+2k + +34+2k) / 2`, at most 99, one per realm.

### 33.5 USE `LAB_142C`, harness

The row picked on the sheet; its item record's byte +69 selects:

| +69 | what happens |
|---|---|
| 0 | the spell word +28 (power x 256 + spell; 0: nothing). Target kind 1 asks `LAB_1402`. The effect, then one charge (`LAB_1313`) |
| 1, 6 | the row is asked **again** (`LAB_1316`); only particular item ids of that second answer (two for 1, one for 6) show a run of text pages |
| 2 | the text pages starting at the message of word +18 |
| 3 | a spell to learn: the member's class bit in +54.., then `2 x spell level <= member level`, else a refusal page; learned: the bit at +392.. is set and the whole row dropped |
| 4 | on the level of word +24: bits +26 (cleared) and +27 (set) on both flag tables, one charge |
| 5 | on level 8 sets A4-18136 (levitation); elsewhere nothing, with no line |
| 7 and up | nothing |

Unlike the camp's USE (section 29.3) there is no key-item check, no "nothing happens" line, and the effect comes before the charge. A charge that reaches 0 drops the row (`LAB_1305`); it does not reset the hand block as the camp's `LAB_1DFB` does.

**Pages `LAB_1424`.** A window (0,4) 40x16; consecutive messages, one per row from row 2, centred, pen A4-31918, until the first missing id. A leading `!` skips a row, `@` starts a new page, `$` puts the line at column 1, `^` at the column of the line before. After row 12 and at the end `LAB_141D` waits for a click or Return.

### 33.6 Vectors

* `oracle/sheet-magic-vectors.json` (synthetic, `--magic`) and `oracle/sheet-magic-retail.json` (hashes only). `sheet-vectors.json` / `sheet-retail.json` were regenerated with the stubs removed.
* Compared besides section 32's: the party effect words, both flag tables (levels 0..13), the member pick's A4-9760.
* Rerun: `sheet.py tools/wizardry6/oracle/sheet-magic-vectors.json --magic --n 400 --seed 11 --keep 90`; the retail set with `--magic --retail --n 80 --seed 13 --keep 30`. Test: `__tests__/sheet.test.ts`; other sets `W6_SHEET_MAGIC`, `W6_SHEET_MAGIC_RETAIL`.

## 34. Pass 29: the sheet's SKILL and EDIT, and the level-up screens

Harness: `tools/wizardry6/oracle/sheet.py` (section 32's). `LAB_143E` and `LAB_14F6` are no longer stubbed, and `--levels` runs `LAB_1294` with state 0x16, which is `LAB_1705` whole. The only stubs are the timed delay `LAB_005E`, the input flush and the key queue; `LoadRecord`'s section 0 serves the vector's XP thresholds. Ports: `sheet-skill.ts`, `sheet-edit.ts`, `levelup.ts`.

### 34.1 The skill pages `LAB_165C`, harness

A window (20,4) 20x16 with its own frame. Four pages of skills (record +308..+337): 0..9, 10..16, 17..21, 22..29. A skill is listed when the class's string for the page has a '1' there (`LAB_162F`; four strings per class, read from the user's `Bane`) or the skill is above 0. Each page has two heading tiles, a title, the rows with their values and the unspent points (+424).

* **SKILL** `LAB_143E`: the pages only looked at. The menu under the sheet offers the other pages and EXIT. The third page is offered only to a member with one of its skills above 0.
* **Spending** `LAB_16A4` / `LAB_1645` (level-up only): the pages in turn (the third skipped by the same rule) until no point is left. On a page: remove, up, add, down, next (keys 1..5 of the key string, or five cells). A skill takes points up to 100. Only points given on the current visit of a page can be taken back.

### 34.2 EDIT `LAB_14F6`, harness

A menu of rename, portrait, profession and EXIT; the sheet is redrawn after each.

* **Rename** `LAB_14F4`: the typed line `LAB_1447` in its text mode (bytes 0x20..0x7F, 7 characters; the game's getkey upper-cases). An empty line keeps the name. Only the typed characters and the terminating 0 are written.
* **Portrait** `LAB_14E8`: previous and next over the 42 portraits (+412), done. The picture is installed in the member's own tiles (`LAB_14DA`).
* **Profession** `LAB_14D3`: the professions whose seven attribute letters (`LAB_149A`) the member meets, the current one left out; one profession is also gated on gender 1. After a choice: +415 = class, +431 = the old level when it is below 250 (else 0), level 1, tier 0, experience 0, the attributes lowered to the race's letters (`LAB_14C3`), then raised to the class's (`LAB_14B0`), the sheet redrawn and the whole EQUIP screen run (`LAB_15F5`). Cancel changes nothing.

This confirms section 1.4's code reading of the change.

### 34.3 The level-up screens `LAB_1705`, harness

`LAB_1705` takes every party member in order, with no condition test. `LAB_16FE` opens the sheet's two windows and, while the experience reaches the threshold of the level (section 1.5), runs one level `LAB_16F9`:

1. level + 1; +431 cleared when the level reaches it; spell tier `LAB_16F1`; the sheet redrawn and a line under it;
2. the attribute raises `LAB_16EA` (section 1.5), each shown before and after its line;
3. hit points and stamina `LAB_16B3`, shown on the sheet;
4. up to level 20 only, `LAB_16C0`: a roll by class (2..5, 1..3, 1..4 or 3..6; one less with DEX below 8; 0 while the level is below +431) comes off the byte +430 (not below 0); the attacks per round are recomputed (`LAB_15AF`, arguments by class); the armour is 10, less 1 for SPD above 15 and again above 17, less 2 for race 5, less (level/2, at most 20) + skill +324 / 10 for classes 12 and 13. When it differs from +352 the difference is also added to +355..+359;
5. skill points `LAB_16AC`: +424 = `Random(6) + 5`. Most classes then raise one or two of their own skills by `Random(die) + attributes/divisor - level/3` (nothing when negative or when the skill is above 50), and those come out of the points (all of them when the total is not below the points);
6. spending (34.1) when points are left;
7. `LAB_16D7`: a casting class at or above its lowest level gets one pick in its group (+280..+283; one class alternates two groups by level), and every realm with a maximum above 0 and a known spell grows its maximum: by 1 below +431, else by `Random(skill/20) + byte +284+realm + 2 x spells known + bonus` (bonus 1 for an attribute average above 13, 2 above 16). Current points do not change;
8. for each pick, `LAB_13E1`: the candidates are the unknown spells of the group's caster mask up to level `skill/18 + 1` (7 from skill 98). With none, the group's picks are cleared. Else the sheet's spell pick (section 33.2, browse mode) runs with the known bits replaced by the candidates and every pool shown as 999; leaving it only asks again. The spell is learned, and its realm gains `2 x spell level + Random(skill/20) + 1` in both maximum and current points (more when needed to reach the spell's minimum).

The line printer under the sheet is `LAB_16A2` (centred, an optional sound, the game's delay). `LAB_0039` replaces only the **first** mark of a line (correction: the port of EQUIP's title replaced every one; the user's text has one).

Corrections to the engine: it applied hit points, stamina, attributes and tier only, and skipped members with a condition.

### 34.4 In the remake

`sheet.ts` runs SKILL and EDIT. After the experience of a fight or a treasure spot the engine opens mode `levelup` when a member is due (`options-run.ts` `runLevelUp`): `menuKey` / `menuClick`, replayed from the start generator, saved; writes and generator are committed at the end, then the loot screen or the map. Without the user's class tables or message file the old immediate level-up is kept. Correction (pass 35): the game opens them last, after the treasure and the hand-out (section 41.1), and the engine now does too.

### 34.5 Vectors

* `oracle/sheet-train-vectors.json` (synthetic, `--train`) and `oracle/sheet-train-retail.json` (hashes only).
* `oracle/levelup-vectors.json` (synthetic, `--levels`) and `oracle/levelup-retail.json` (hashes only; thresholds, parties and items made up).
* `sheet-vectors.json` / `sheet-retail.json` were regenerated with the two stubs removed. `sheet-magic-retail.json` was regenerated too (a vector reaches the two former stubs); the other sets of section 33.6 are unchanged.
* Synthetic runs overwrite the profession, race, class and skill-page strings in `CODE` with the vector's.
* Rerun: `sheet.py oracle/generated/NAME-full.json --train --n 70 --seed 29 --sub oracle/sheet-train-vectors.json --subn 30`; `--levels --n 80 --seed 31 ... levelup-vectors.json --subn 36`; retail: `--train --retail --n 36 --seed 37`, `--levels --retail --n 36 --seed 41`. Tests: `__tests__/sheet.test.ts`; other sets `W6_SHEET_TRAIN`, `W6_LEVELUP`, `W6_SHEET_TRAIN_RETAIL`, `W6_LEVELUP_RETAIL`.

## 35. The party menu (game state 4, `LAB_043B`)

Harness: `tools/wizardry6/oracle/partymenu.py` runs `LAB_043B` (CODE+0x8b32) whole under Unicorn with scripted keys, clicks and idle passes; port `tools/wizardry6/party-menu.ts`. Compared: the 320 x 200 display and the region table at every input wait, the party memory, the roster flags and the final state; for the door opening the display at every frame.

### 35.1 Flow and items

State 4 runs `LAB_0338` and then `LAB_043B`. Eight items; which are shown:

| item | routine | shown when |
|------|---------|------------|
| add | `LAB_0410` | a roster slot has flag 1 and the party has fewer than 6 |
| review | `LAB_041A`, then state 0x11 (the sheet, section 32) | the party is not empty |
| remove | `LAB_041A`, `LAB_0413` | the party is not empty |
| start | `LAB_03CD(0)` (roster flags of the members set to 1 first) | the party has at least 2 |
| resume saved | `LAB_03CD(1)` | the party is empty |
| training | `LAB_0431` (remove all), state 0x10 | always |
| two quit items | remove all, `LAB_0434` / nothing, state 1 / 3 | always |

The cursor starts on add, or on start with a full party (also when the menu is entered again after the sheet). After add it stays on add (start once the party is full); after a cancelled review on review; after remove on remove while anyone is left.

### 35.2 Widgets

* Input loop `LAB_0347`: waits for a key of the key string (message 0x3e8) or, in mouse mode (A4-18598 = 1), a click on a region. A pass with nothing to read, and a missed click, step the picture's clock: every tenth pass the frame flips and the view window is presented.
* List menu `LAB_0351`: items from a base message, four rows to a column; key indices 1..4 move, 5 selects; in mouse mode there is no highlight and a region is an item.
* Add picker `LAB_03F8` (with `LAB_03EB` / `LAB_03ED` / `LAB_03F0`): the free roster characters, five rows around the selection (name, gender, race, class), an exit line below; the pick goes through `partyAdd` (section 13).
* Member pick `LAB_041A` / `LAB_0419`: returns member 0 at once with fewer than two members; else a two-column name window and an escape entry on the divider.
* The member boxes drawn on entry leave their count in A4-15304, the word the member pick later writes.

### 35.3 Picture and door opening

`LAB_0364` loads MON08 into picture slot 4; slot 2 holds MON02 (loaded at start-up by `LAB_032B`). `LAB_036E` draws the background pieces (compose-list cels) and `LAB_036C` one frame: the view rectangle cleared (`LAB_026E`), compose cels direct and mirrored (`LAB_026F` / `LAB_027B`), then picture cels of slots 2 and 4 (`LAB_036B` / `LAB_036A` -> `LAB_0229`) at the places in the pictures' section-8 records (bytes +8 + 2(n-1) and +58 + n-1). Two cels appear on alternate frames; two cels are the doors.

`LAB_036F`: eight frames with sound 3, the two doors moving apart by the word A4-31886 times the frame number, halved; 25 passes of the wait loop; two message lines (0x4bc, 0x4bd) in a window over the bottom rows.

### 35.4 Not ported

`LAB_03CD` puts a manual-lookup question (copy protection) before the first entry to the dungeon. It is not run by the harness and the remake asks nothing. The read of the saved game `LAB_039E` is not ported. The roster maintenance screens (state 0x10) are section 36.

### 35.5 In the remake

A new game starts in mode `create` on this menu (`remake/party-run.ts`): `menuKey` / `menuClick`, replayed from the start generator on a copy-on-write layer, committed each time the menu returns to its head, saved mid-screen. REVIEW runs the sheet in the same run. The training item opens the roster menu (section 36). Engine choices: the two quit items report that the shell does this and stay in the menu (resume reads the saved game since pass 33, section 38); the input mode follows the last input. A save made before this pass stays on the text screen. The shell plays the picture's frames (20 ms a pass, hyp) and the door opening (frame and text times hyp).

### 35.6 Vectors

`oracle/partymenu-vectors.json` (synthetic fonts, portraits, cels, pictures, records, text, roster). Retail-input runs record hashes only and stay in `oracle/generated/`. Test `__tests__/partymenu.test.ts` (`W6_PARTYMENU`, `W6_PARTYMENU_RETAIL` for other sets); engine test `remake/party-menu.test.ts`.

## 36. Roster maintenance (game state 0x10, `LAB_1285`)

Harness: `tools/wizardry6/oracle/training.py` runs `LAB_1285` (CODE+0x308ca) whole under Unicorn with scripted keys and clicks; port `tools/wizardry6/training.ts`. The roster file is held in memory and read and written by the game's own open / seek / read / write calls. Compared: the display and the region table at every wait, the display at each timed pause and at the end, the roster file, the slot flags, the record buffer A4-10452 and the log. Stubs: key queue, input flush, timer requests, sound player, the delay routine CODE+0xb58, and the creation screens `LAB_123C` (logged with name and slot).

### 36.1 Flow

`LAB_1042` runs `LAB_1285` and sets state 4 (the party menu). The party is already empty (section 35.1). The routine makes three windows (the record screen 40 x 20, the command window 40 x 5 under it, a list panel 19 x 13) and repeats: redraw (`LAB_1250`), item menu, action, until the exit item.

| item | routine | shown when |
|------|---------|------------|
| create | `LAB_1251` | a slot is free (`LAB_1245`) |
| view | picker, `LAB_1264` | a slot has flag 1 |
| delete | picker, `LAB_125C` | the same |
| rename | picker, `LAB_125F` | the same |
| portrait | picker, `LAB_1262` | the same |
| exit | | always |

The cursor starts on the exit item each time.

### 36.2 Widgets

* Item menu `LAB_105D` with the input loop `LAB_1047`: the key string of message 0x3e8 (indices 1..4 move, 5 selects), two items to a column; in mouse mode an item is a region and there is no highlight. No idle step (no picture moves here).
* Picker `LAB_126D` / `LAB_1265`: the characters with flag 1, seven rows around the selection (name, gender, race, class; the last two cut to 3 letters), an exit line in the command window. Key 1 moves to the exit line, 3 and 2 / 4 leave it.
* Name line `LAB_104D`: at most 7 characters of 0x20..0x7F, Backspace, Return. The same routine shape as the sheet's `LAB_1447` (section 34.2).

### 36.3 Actions

* **Record screen** `LAB_1256`: frame `LAB_1072`, the character's record read into A4-10452, portrait tiles at position 0, `LAB_1089` (name, gender, race, class), `LAB_108A` (age in years = long +8 / 365, level, rank title message 0x320 + 10 x class + byte +416, experience +12, long +16), the six spell point pools `LAB_1081`, `LAB_1152` (attributes +300.., hit points, stamina; the bonus pool A4-10454 only while it is not negative: -1 here).
* **View**: the record screen until Return, or any click in mouse mode (`LAB_1257`).
* **Delete**: yes / no on the record screen; yes sets the slot's flag to 0 and writes the 24-byte header. The record is not erased.
* **Rename**: an empty line keeps the name. A name held by any used slot (flag > 0, the character itself included; `LAB_124A`) is refused with a line, a beep and the timed pause (`LAB_124F`). Else the record is written and shown until Return.
* **Portrait** `LAB_122E`: previous / next over the 42 portraits, done. The record is written only when the byte +412 changed.
* **Create**: name line, the fixed-pool word A4-10456 cleared, the same name check, then `LAB_123C(name, slot)`; an empty name returns to the menu.

### 36.4 In the remake

`remake/party-run.ts` runs the menu in the engine's `create` mode (`menuKey` / `menuClick`), on a copy-on-write layer and a copy of the roster file, committed each time the menu comes back to its head; a save in the middle of an action restores. Where the game calls `LAB_123C` the run goes into the creation screens (section 37) and returns to this menu. Engine choices: the timed pause lasts until the next input; a typed a..z is upper-cased by the keyboard layer as the game's getkey does. The walker page, which draws no play screen, starts with the template party. A save made before the party menu opens on that menu.

### 36.5 Vectors

`oracle/training-vectors.json` (synthetic fonts, portraits, text, pens, roster) and `oracle/training-retail.json` (hashes only; the user's fonts, portraits, text and pens, made-up characters). Full sets go to `oracle/generated/`. Rerun: `training.py OUT --n 200 --seed 3`, retail with `--retail --n 60 --seed 17 --keep 24`. Test `__tests__/training.test.ts` (`W6_TRAINING`, `W6_TRAINING_RETAIL`); engine test `remake/party-menu.test.ts`.

## 37. The character creation screens `LAB_123C` (pass 32)

Harness: `tools/wizardry6/oracle/creation.py` runs `LAB_1285` whole under Unicorn, as section 36, with the creation routine no longer stubbed: the create item asks for the name and `LAB_123C` draws and reads everything to the end. Port `tools/wizardry6/creation-screens.ts`, which drives the already verified rules (`chargen.ts`, section 13) with the game's inputs. Compared: the display and the region table at every input wait, the display at each pause and at the end, the roster file, the slot flags, the record buffer A4-10452, the generator state and the sound calls. Extra stub: the item record read (section 1) serves the vector's records.

### 37.1 Flow, harness

On the three windows of section 36: the portrait's place blanked (`LAB_1086`), the statistics `LAB_108A` and attributes `LAB_1152` of the empty record; then

1. race `LAB_119A`, gender `LAB_119C`, profession `LAB_119E`: a line in the command window, a title over the screen, the list in the panel (`LAB_105D`, one column). The choice is written into the sheet; the gender's changes are drawn once before the bonus pool is rolled and again with it;
2. attributes `LAB_11A2`: a marker on one of the first seven attributes; commands remove, up, add, down, done. An add or removal redraws the attributes. The done entry is offered only when the pool is exactly 0; the screen is left by the done command with the pool at or below 0;
3. the derived values (`LAB_123A`), drawn with the pool;
4. karma `LAB_11B8`: a loop with no delay that rolls, draws the number and polls for a mouse click anywhere (`LAB_008A`, mouse mode) and then for a key; Return stops it, other keys are swallowed;
5. portrait `LAB_122E` (section 34.2's picker);
6. the starting items, the statistics redrawn;
7. skills `LAB_10FE` when there are points: a window 20 x 16 at (20,4), the pages drawn by `LAB_10B8` (the same picture as the sheet's `LAB_165C`, from the creation's own class strings) and read by `LAB_10A1` (the level-up's `LAB_1645` with other rows for its lines);
8. spell picks `LAB_1144`, one per grant: the line, the six current spell points set to 999, the pick `LAB_111D` (the sheet pick's panel and list `LAB_139E`, without blink, power or cost limit: leaving it only asks again), then the points restored, the spell learned and the pools redrawn (`LAB_1081`);
9. the save question; yes writes the record, the slot flag and the 24-byte header.

### 37.2 Corrections

* The creation spell pick `LAB_111D` is a third copy of the pick, not the level-up's `LAB_139E`.
* A profession whose raise asks for more than its gate counted leaves the pool below zero: the raise redraws the sheet at every point (`LAB_1158`) and draws no pool line below zero, so the line stays at 0; no done region is offered (keys still work). Seen only with synthetic tables.

### 37.3 In the remake

`remake/party-run.ts` passes `creationScreens` to the roster menu, so the whole creation is one run of the menu: `menuKey` / `menuClick`, saved and restored mid-screen as the inputs so far. The text creation and the engine commands `cgNew` / `cg` are gone; a save holding a creation in progress from before drops it. An event-log refusal seen with the text creation ("no command reader at confirm") came from two keys queued within one tick: the second was mapped against the stage before the first had run. The screens' inputs are the same two commands at every stage, so it cannot happen now.

Engine choices: the karma roll runs in the shell, one pass each 20 ms (**hyp**: the game runs it as fast as the machine does), and the input that stops it carries the number of passes (`polls`; 0 headless). A skill page with nothing to list takes only the leave command (the game would use a stale table entry: not modelled). A spell group with no candidate is skipped (the game would not return).

### 37.4 Vectors

`oracle/creation-vectors.json` (synthetic fonts, portraits, text, pens, roster, creation tables, item records) and `oracle/creation-retail.json` (hashes only; the user's fonts, portraits, text, pens, tables and items, made-up characters). Full sets go to `oracle/generated/`. Rerun: `creation.py oracle/generated/creation-full.json --n 160 --seed 3 --keep 0` (committed set: the same with `--keep 22`); retail `--retail --n 80 --seed 17`, committed `--keep 24`. Test `__tests__/creation-screens.test.ts` (`W6_CREATION`, `W6_CREATION_RETAIL`); engine tests `remake/party-menu.test.ts`, `remake/engine.test.ts`.

## 38. Pass 33: the saved game

### 38.1 Save `LAB_0870` (CODE+0x13212), harness

DISK's save items. It draws two row-18 lines (messages 0x8d1, then 0x8d2 on failure), builds the path from the configuration's strings, and opens the file for writing. If the open fails it returns -1 and nothing is changed. Otherwise it first copies the live maze and entity blocks into the level cache and the current level's trigger table (-18290) into the persistent one (-30310), then writes, in order:

| part | size | content |
|---|---|---|
| header | 414 | the block at A4-30310 (trigger tables, configuration bytes, path strings) |
| levels | 16 x (1346 + 1740) | one record per level from the cache; records 14 and 15 are zeros |
| party block | 66 | level, position, facing and other exploration words, the three clocks, the 12 timer words from -18138, the member count |
| members | count x 432 | the character records in memory order |

So a party of 6 gives 52,448 bytes. The sizes of the level records come from `master.hdr`. NEWGAME.DBS has the same layout with no members.

### 38.2 Load `LAB_039E` (CODE+0x6e22), harness

Argument 0 reads NEWGAME.DBS (new game), 1 reads SAVEGAME.DBS (resume). A failed open shows message 0x8d2 and returns -1. It reads the header but keeps the configuration bytes and the four path strings already in memory (and sets the delay word from the kept delay byte), reads the level records (14 are copied to the cache), then the party block. On resume the member count starts at 0 and each record is appended with the next free position, then portraits and member boxes are drawn. A cut file is read as far as it goes.

**What a resume does not restore:** the configuration (kept from memory); ORDER's arrangement (positions are reassigned in record order); the roster slot list; the random generator; anything about NPCs (records, attitude-related globals such as the steal penalty and the gift sum: the game never writes NPC records back and the file does not hold them); and, outside level 8, the word -18136 is cleared by the level load `LAB_073F`.

### 38.3 Callers

* The party menu's resume item (shown with an empty party) calls `LAB_03CD(1)`. That routine first asks the copy-protection question (`LAB_0397`; not run or ported here, and the remake asks nothing), then `LAB_039E`, then state 6. The main loop's state 6 loads the level (`LAB_073F`) and goes to state 5, exploring.
* DISK "save and leave" / "leave" give state 7: `LAB_00AA` (disk handling) then `LAB_0338` / `LAB_0457`, which frees the party and returns to the **party menu** (state 4). Correction to pass 25: the remake used to end the game there.

### 38.4 In the remake

`savegame.ts` (`saveGame`, `loadGame`). DISK save writes the file into the engine state (`W6State.disk`) and reports it (`saved`); the shell keeps it in its title store and hands it back to a new game (`disk` command). The party menu's resume reads it; a new game reads the level blocks of NEWGAME.DBS layout afresh. The user's files are never written. The shell's own save slots are unchanged and hold the game's saved game with the rest of the state. The line editor JT -32352 only edits the save-drive string, which means nothing in a browser: not ported.

### 38.5 Vectors

`oracle/savegame.py` runs both routines whole on the party menu's screen with a disk in memory and seeded level records. Committed: `savegame-vectors.json` (12 saves, 12 loads, synthetic), `savegame-retail.json` (12 + 12, hashes over the user's fonts, portraits and tables). Full sets: `generated/savegame-full.json` (300 + 300), `generated/savegame-retail-full.json` (60 + 60). `__tests__/savegame.test.ts` compares files, screens and memory, with null controls; `remake/savegame.test.ts` covers the engine.

## 39. Pass 33: the rest screen

### 39.1 `LAB_0808` (CODE+0x12456) and its wait `LAB_0784` (CODE+0x10fb4), harness

The row-18 line is message 0x7f4. Up to 8 minutes: each minute marks the members' timer byte, redraws their boxes, and waits `LAB_0784(10)`, 50 passes. A pass ends the rest on a mouse button, else reads a waiting key (Return ends the rest, other keys are lost); else every tenth pass the torch frame flips and the view is redrawn, and the other passes run the ambient step (`LAB_072B`: Random(40) <= 0 plays sound Random(3) + 10). After each minute one more key test. The ambient step draws from the game's generator, so a rest uses more of it than the rules of section 10 alone. A member dying of the tick plays sound byte414 + 8 (this call was missing from the port and is added).

### 39.2 In the remake

`rest-screen.ts` over `restMinutes` (itemuse.ts). In the shell the options menu's rest waits while the passes are played (10 ms a pass, hyp: the game has no timer in the loop) and Return or a click ends it (`restEnd`). Without pacing (tests, headless) it runs through, and the ambient sounds are not reported.

### 39.3 Vectors

`oracle/rest.py`. Committed: `restscreen-vectors.json` (16, synthetic), `restscreen-retail.json` (12, hashes). Full: `generated/restscreen-full.json` (300), `generated/restscreen-retail-full.json` (60). `__tests__/rest.test.ts`.

## 40. Pass 34: the chest screen

### 40.1 Flow, harness

`LAB_1D5C(chest record)` (CODE+0x4f83c), reached through `LAB_1DA4` (a treasure spot) -> `LAB_1D76`. Record byte 39 picks the chest picture (1 or 2; above that the previous kind stays), bytes 36-37 are the trap mask (section 12.2). The trap is drawn first, then two windows open over the bottom of the play screen and the menu `LAB_1BAF` offers five commands: inspect, disarm, open, spell, leave. Result 0 = opened (the treasure step follows), -1 = left.

- Every command but leave asks for a member (`LAB_1BCD`). Disarm, open, spell and inspect then pass the gate `LAB_1D56`.
- Inspect `LAB_1C4B`: once per member per chest (a second try only sounds); the letter game of section 12 draws into the right window.
- Disarm `LAB_1C5B`: with no trap it goes off as "none" at once; else the player walks the list of the mask's traps (`LAB_1C55`, five shown). Right and rolled: opened. A bad failure: the trap goes off, then opened. Else a line and back to the menu.
- Open springs the trap (`LAB_1C0D`, section 12.3; trap 0 does nothing), then the chest is opened. There is no "disarmed" state to test: a successful disarm already opens. (This replaces the earlier hypothesis about opening an armed chest.)
- Spell `LAB_1D0D` (CODE+0x4e870): the pick `LAB_1CCB` (a copy of the combat pick, section 19; a single-target spell then asks the member), points power x base, the effect `LAB_1C80` (the camp effects of section 29, KNOCK-KNOCK `LAB_1C74` on the chest, spell 52 guesses the trap's name), stamina Random(power) + spell level + power.
- KNOCK-KNOCK: chance power x 10 + 50 - 5 x level, clamped 5..95. Under it the chest is opened without the trap; above 100 - (100 - chance) / 3 the trap goes off; else it holds.
- Code path worth knowing: cancelling the member pick of a single-target spell still charges it and runs the effect on member -1. The game does not check.

### 40.2 Picture and waits, harness

The input wait `LAB_1B89` and the pause `LAB_1B62` (n x 5 passes, ended by a click or Return) run the same idle pass: one pass in ten flips the torch frame and draws the next chest picture (`LAB_1B5B`: the 3D view, the chest's cel once it is open, the trap flash from MON*.PIC slot 0, the hit over a member from slots 7-9); the others may play an ambient sound (`LAB_1B3E`), which draws from the game's generator. The slots hold MON07 (chest), MON03 (flash) and MON04-06 (hits).

### 40.3 In the remake

`chest-screen.ts` (the routines as generators; `traps.ts` hands its presentation calls to the screen), `remake/chest-run.ts` (replay on a copy-on-write layer, as camp casting), `remake/chest-view.ts` (the shell plays the pauses at 20 ms a pass and the idle picture). The engine's `chest` mode takes `menuKey` / `menuClick`; a save mid-screen holds the generator words, the inputs and the 40 record bytes. The text HUD chest and its `chestInspect` / `chestDisarm` / `chestOpen` / `chestLeave` commands are gone.

Engine choices: a pause runs all its passes in the engine (a click in the shell only shortens the display); a waiting screen runs no idle pass in the engine, so the picture's frame and ambient draws do not depend on the player's time. The pause setting A4-18604, which the game's start-up sets to 16, is set from the new game on since pass 35 (41.3). Leaving a chest advances the entity cursor as `LAB_1DA4`'s last step (code). Ambient sounds of an idle wait are not played.

### 40.4 Vectors

`oracle/chest.py`. Committed: `chest-screen-vectors.json` (100, synthetic), `chest-screen-retail.json` (30, hashes). Full: `generated/chest-full.json` (600), `generated/chest-retail-full.json` (150). Runs where the synthetic world made the game divide by zero (the member -1 case above, redrawn over zeroed memory) are skipped. `__tests__/chest-screen.test.ts`.

## 41. Pass 35: after a fight, the treasure module

### 41.1 Order, harness

State 0xf (a fight won) and state 0x15 (a treasure spot) both run `LAB_1B3A`, which sets state 0x16 and plays, each with a pause:

1. After a fight: the victory line, then the experience split `LAB_1D9A` over the members at condition 0 and its line.
2. The treasure step `LAB_1D76` (a spot goes through `LAB_1DA4`). If record byte 39 names a chest, the chest screen of section 40 runs first. Leaving the chest ends the step: no items, no gold, no bonus. So the code lets a chest follow a fight. The shipped data does not use it: none of the 250 monster records names a chest treasure in bytes 162 / 163, the two a fight reads (pass 37, a check of the user's file).
3. A treasure spot's own after-step `LAB_1D52` (section 20), with its message box.
4. The roll of section 11.4: one line per found item, then the gold, the bonus experience and the share lines.
5. With at least one item, the hand-out screen `LAB_1D2D`.

Then the level-up screens `LAB_1705` run in every case, for a fight and for a spot, and the state returns to 5 (exploration; the calls after `LAB_1B3A` are code).

### 41.2 The hand-out screen, harness

The found items stand in the right window, the weight of the chosen one (tenths) and the exit in the left. The first click or Return on an item selects it, the second asks who takes it. Any member can be given an item: the game does not test the condition. A member with 22 items is refused. The exit is refused while an entry with the must-take flag is left. Everything else left on the list is lost. Taking an entry shifts the five parallel lists and the 18-byte names at A4-9758.

Nobody at condition 0: the experience split divides by zero (code); the port gives a share of 0. The vectors hold this case with an empty pool only.

### 41.3 In the remake

`victory.ts` (generators over `chest-screen.ts`), `remake/chest-run.ts` (flows `won`, `spot`, `chest`, `handout`), `remake/chest-view.ts` (the pauses). The engine's `chest` mode covers all of it with `menuKey` / `menuClick`, replayed from the generator state and saved in the middle. The commands `take` / `takeAll` / `leaveLoot` and the `loot` mode are gone. Save version 3; versions 1 and 2 load (an open text loot list becomes the hand-out screen). Level-up now comes after the hand-out: the earlier order (level-up first) was wrong.

The pause word A4-18604 is 16 from a new game on, as the game's start-up sets it (CODE+0x48c8); a loaded game with 0 gets 16.

Engine choices: a party wiped by a chest trap ends the game at once.

**Remake addition (user's decision, 2026-12-24), not the game's:** when an item that must be taken fits in nobody's pack or bag, the game has no way out of this screen. There Esc (`lootLeave`)
puts everything back: nothing the screen did is committed, the treasure stays on its square, and the scan goes on behind it. Coming back to the square brings it up again (three squares of the user's data can do this, all tested). Anywhere
else Esc does nothing new. After a won fight it is not offered, since the find could not wait (no monster record in the user's data carries a treasure).

### 41.4 Vectors

`oracle/victory.py`. Committed: `victory-vectors.json` (80, synthetic), `victory-retail.json` (30, hashes; party, treasure and items made up). Full: `generated/victory-full.json` (260), `generated/victory-retail-full.json` (60). `__tests__/victory.test.ts`.

## 42. Pass 35: between two combat rounds

### 42.1 `LAB_0AB0` runs after every round, harness

Correction to 11.4 and 12.5: this is not the end of the fight. State 0xe runs it after each round: member upkeep (regeneration, poison, the status counters), group compaction and renumbering `LAB_09DC`, the picture slots `LAB_09D7`, identification `LAB_09D0`, and the decay of buffs and clouds. Poison, regeneration and spell durations therefore count rounds, not fights. Outcomes: state 8 (every member at condition 2 or worse), 0x17 (fled), 0xf (no monsters left), else 0xb, the next round.

### 42.2 `LAB_0A9E` starts the next round, harness

- The groups may change places (`LAB_09E9`), except before the first round of a fight (A4-10838): each group has a score; from the last group up, `Random(score[g]) > Random(score[g-1])` swaps the two, with a line and sound 0.
- Then the formation, the picture slots and the entry animation, and state 0xc, the order menu.

### 42.3 In the remake

`round-end.ts` (`roundEnd`, `roundStart`), run by the engine after each round. `combat-sim.ts` `endRound` runs the same upkeep without a screen and without the group advance.

Hyp / engine choices: the scene frames' random draws are not taken in play; the advance line and a death between rounds are log entries only, not drawn; a click does not shorten the waits of `LAB_0973`; the shell replays the entry animation at each round.

### 42.4 Vectors

`oracle/roundend.py`: both routines whole on the combat screen. Committed: `roundend-vectors.json` (64, synthetic), `roundend-retail.json` (40, hashes; party and monster bytes made up). Full: `generated/roundend-full.json` (300), `generated/roundend-retail-full.json` (100). `__tests__/roundend.test.ts`.

## 43. Pass 36: WIZARD EYE's map `LAB_1E58`

### 43.1 The routine, harness

`LAB_1E58(power)` (CODE+0x51f78) is reached from one place only: the camp cast's effect `LAB_1EA4`, spell 60 (29.2). The sheet's, the chest's and the NPC module's copies of the effects have no case for it.

- Power 1..3 shows 3 x 3 cells around the party, power 4 and more 5 x 5, in a window over the 3D view (2 text cells per map cell). North is up; the map does not turn with the party.
- The cels come from MON00.PIC, loaded into picture slot 4. The power also chooses which symbols are drawn at all: the symbol words at A4-3074.. are -1 for a kind the power does not show.
- Four 5 x 5 grids (floor, north edge, west edge, corner) are filled from the live maze block and its features. They are cleared once, before the first pass, so a mark a feature leaves on a neighbouring cell stays.
- The loop: flip the torch frame, redraw the 3D view, build and draw the map, then read the input. Return, or a click anywhere in mouse mode, ends it. At the end the window is removed, the view redrawn, the tick A4-11722 cleared and slot 4 marked empty.

### 43.2 In the remake

`wizard-eye.ts` `eyeMap`, called by `camp-magic.ts` case 60 when the caller supplies the picture bank; the engine's `camp` mode replays it as any other wait (`prompt: 'eye'`).

Engine choices (hyp): the game flips the torch at the speed of its own drawing; the shell uses its usual torch rate. The engine marks slot 4 empty at the start of a camp cast, because its new-game memory holds 0 there, which is this picture's own number and would skip the load.

### 43.3 Vectors

`oracle/eye.py`, `LAB_1E58` whole. Committed: `eye-vectors.json` (30, synthetic), `eye-retail.json` (30, hashes only). Full: `generated/eye-full.json` (240). `__tests__/wizard-eye.test.ts`, `remake/camp.test.ts`.

## 44. Pass 36: the puzzle entities, kinds 12 and 13

Both kinds are puzzles of the dungeon (code: they are entity slots of the levels, 20.1). The manual lookup is a different routine on the party menu's path (35.4) and is still not run.

**What is right is in the user's own message data. It is compared in memory by `puzzles.ts` and is not written in this document, the vectors, the tests, events, the view, saves or error messages.** The harness has no mode that reads the user's messages.

### 44.1 Kind 12, `LAB_0674` (CODE+0xdae2), harness

An operand byte above 0 names a message box shown first. Then a list window: the menu routine `LAB_07D2` (30) over the entries that follow the title. Entity word +576:

| Bits | Meaning |
|---|---|
| 0-3 | number of entries |
| 4-7 | number of picks |
| 8-11 | sound of a pick |
| 12 | the picks may come in any order |
| 13 | a single pick that clears a transient flag (two digits per entry in the check text) |
| 14 | a used entry leaves the list |
| 15 | a wrong pick ends the puzzle at once |

The last entry means "leave": with nothing wrong so far, no flag changes. Otherwise the result goes to `LAB_066D`.

### 44.2 Kind 13, `LAB_068C` (CODE+0xe06c), harness

With bit 11 of word +576 set, the party must face side bits 9-10; otherwise the handler only notes the side in A4-18312, and turning there scans the cell again. Then the message box of word 0 and a typed line (`LAB_058B`, 20 characters, upper-cased). The line is compared with a run of messages that starts bits 0-7 after word 0 and ends at the first missing id. A message starting with '$' is right anywhere in the line, another must be the whole line. The result goes to `LAB_066D`; when right, the slot is also marked fired in mode bit 8 + 1.

### 44.3 `LAB_066D(a, b, wrong)`, harness

The shared result routine is `entities.ts` `flipTriggers`: one trigger flag for a right answer, the other for a wrong one. For kind 12 the flags are the low and high byte of word +288; for kind 13 word +288 and the operand byte.

### 44.4 In the remake

`puzzles.ts` (generators), `remake/puzzle-run.ts`, engine mode `puzzle`. The entity scan stops at the puzzle's slot; when the puzzle ends its writes and generator are committed, the scan goes on behind that slot, and the rest of the step (scripted spot, world tick) or of the turn follows. `menuKey` / `menuClick` take the picks and the typed characters. A save holds the player's inputs and the start generator, and a restore replays them. Events: `puzzle` (list or line) and `puzzle-done`, without saying whether it was right; the game's own later effects show that.

Engine choices (hyp): the message box is shown by the shell before the puzzle's window (the engine does not wait for its key); without decoded messages a puzzle stays `entity-unmodelled`.

### 44.5 Vectors

`oracle/puzzle.py`, made-up worlds and text only, right and wrong ways. Committed: `puzzle-k12-vectors.json`, `puzzle-k13-vectors.json` (60 each). Full: `generated/puzzle-k12-full.json`, `generated/puzzle-k13-full.json` (200 each). `__tests__/puzzles.test.ts`; `remake/puzzle.test.ts` (made-up puzzles both ways; the user's own only left or answered with a made-up line).

## 45. Pass 37 (2026-12-23): every sound and delay of the round, with the scene's clock

Section 28 left out the calls of the spells, breath, items, hide, run and the vanish animation. They are now made by the ports and compared with the game with the delays run for real, so the time of each sound in scene steps is compared too. w = A4-18602.

### 45.1 The scene as a clock (harness)

- `LAB_0E13` (CODE+0x229e4) is one scene step. Its phase A4-15132 runs from -3 to 11: 15 steps are a frame.
- Phase -3: plays sound 5 when A4-10458 is 1 and clears it, flips the torch A4-11736, counts A4-11734 modulo 3.
- Phase -1: `LAB_0D90` (CODE+0x216c0) for each of the ten formation cells A4-10478 (2 rows of 5, -1 = nothing). A burst (a monster that vanished, a spell's hit) moves on one picture every third frame, asks for sound 5 at its second, and ends at 7 (row 0) or 5 (row 1).
- `LAB_0E1F` (CODE+0x22ae0) runs the scene to the end of a frame. `LAB_0E21(n)` runs n x 10 steps and sets A4-10480 ("a delay ran").

### 45.2 The calls (harness)

| Routine | Calls |
|---|---|
| Spell dispatcher `LAB_0F06` | A4-10480 cleared; 46 of the 82 spells start with the missile animation `LAB_0EE1`, 21 of them with the hit's burst; spells 8 and 34 aim it at the other side instead of the target group; at the end `LAB_0E21(w / 2)` if no delay ran. Spell 28: `LAB_0E27(3)`, `LAB_0E21(w / 2)` before the clouds, `LAB_0E27(3)` when the shield +399 was up |
| `LAB_0EE1` / `LAB_0D9F` | the frame's end, the sound, three frames; with the burst flag a burst at the first cell of a row (party or allied caster) and `LAB_0E21(2)` |
| Shield line `LAB_0E61` (area damage, area status) | when the shield changed a dice count: `LAB_0E27(2)`, `LAB_0E21(w / 2)` |
| Area status `LAB_0E7C` | passes word 1 to SetStatus / ApplyStatus: a target that resists gets its line; the second form `LAB_0E90` does not |
| `LAB_0EAD` (a target the attack cannot reach) | `LAB_0E27(2)`, `LAB_0E21(w / 2)` |
| `LAB_0EC0` | per target tried `LAB_0E21(1)`, then `LAB_0E21(w / 2)`, hit or resisted |
| `LAB_0ED3` | a spared target: `LAB_0E21(1)`, `LAB_0E21(w / 2)` |
| Summon `LAB_0EEE` | `LAB_0E21(w / 4)` first, then A4-10480 cleared |
| Cast gate `LAB_0F72`, item `LAB_0F8A` | silenced, fizzle, backfire: `LAB_0E21(2)`, `LAB_0E21(w / 2)`; an item without power, or a monster's: `LAB_0E21(w / 2)` |
| Breath `LAB_0FB1` | the line `LAB_0FAA` (silenced: `LAB_0E21(2)`, `LAB_0E21(w / 2)`), the animation (types 1, 3, 8 with the burst), at the end `LAB_0E21(w / 2)` if no delay ran |
| Hide `LAB_0FC5`, run `LAB_0FD2` | `LAB_0E21(w / 4)` before the roll and at the end; no sound |
| Swap `LAB_0FDB` | `LAB_0E21(3)`, `LAB_0E21(3)` after each exchange, `LAB_0E21(w / 2)` |
| Equip `LAB_0FC4` | `LAB_0E21(w / 2)`, then a frame |
| Group cloud `LAB_1029` | a burst for a monster group and a frame, `LAB_0E21(w / 4)` |

A slip of the original: the round driver gives `LAB_0FAA` three words, so its "silenced" flag is the driver's local word, normally the duration of the last group cloud it read. When that is 1, a stance line is followed by the "silenced" line and its delays.

### 45.3 In the ports and the remake

- `sound-calls.ts`: `SceneClock` runs 45.1 on the game's words. With it `withPresentation` gives the whole stream; without it the ports give the set of section 28, so the older vectors stand.
- The engine's `doRound` uses it: each `sound` event's `atMs` is its scene step x 20 ms, and a `round-clock` event carries the round's length and delays.
- Shell: a click or Return ends the delay under way, as `LAB_0E21` does, and everything after it comes earlier.
- Fixed in the shell: the order menu took clicks only. Return ran a debug round and the cursor keys and Esc did nothing; they now reach the menu once the monsters stand.

Engine choices: a new round, or the first input after the fight, drops what is left of the last round's sounds (the game makes the player wait). The engine always runs delays in full.

### 45.4 Browser check

Headless Chromium, original screens, screenshots looked at (gitignored `build/w6-after-fight/`), no console errors.

- **Chest after a won fight:** victory line, experience, chest menu, opening, found items, hand-out, map: right. The treasure had to be set by hand (section 41: the data has no such fight).
- **Treasure spots:** a chest in an alcove on level 0 through the options menu's OPEN, and an open spot on level 8 reached by a step, message box first: right. The party was moved next to them with the debug warp.
- **Level-up after the hand-out:** the last victory lines, then each member's skill pages and spell pick, then the map: right. Experience of two members was set by hand; others levelled from the fight's own.
- **Round sounds** reach `ShellAudio` in the order of the stream.

In these fights the monsters' hit points were set to 1 and the party's to 300.

### 45.5 Grades

| Area | Grade |
|---|---|
| The calls of 45.2, their order and arguments, the scene step of each sound, sound 5 | **harness** |
| A scene step as 20 ms | **hyp** (the drawing time is not measured) |
| The driver's local word before the first cloud or hidden member (not 1) | **hyp** (the harness clears the stack) |
| A click or Return ending a delay | **code**; the harness gives no input |

Section 46 draws the scene's pictures during the delays and takes their random draws (stubbed in this pass's harness).

### 45.6 Vectors

`oracle/combat_sound2.py <family> OUT [--in IN] [--seed N] [--synth]`: 14 families re-run from the earlier passes' vectors. Except for the item and summon families every replay must also give the earlier vector's generator, effects and bytes; those two read made-up item and monster records (`--synth`), and were checked against the earlier vectors without it. Committed: `sound-clock-<family>-vectors.json` (805 vectors). Full: `generated/clock/` (7,410). `__tests__/combat-sound2.test.ts` (`W6_SOUND_CLOCK_DIR` for the full set).

## 46. Pass 38 (2026-12-23): the round is drawn while it plays

The player now sees the round: monster animation, missiles, spell bursts, vanishing monsters, the message lines, the party boxes and the group advance, each at the scene step the game draws it, with the sounds of section 45.

### 46.1 What draws when (harness)

| Where | What |
|---|---|
| Scene step `LAB_0E13`, phase -2 | the 3D view redraw; the entry list is emptied |
| Phase -1 | per formation cell the monster (`LAB_0D80`, the round's copy of the cell builder: no x reset for record byte 309, no clamp), then its burst (`LAB_0D90`) |
| Phase 0..11 | the entry list, drawn entry by entry |
| Missile `LAB_0D9F` | three scene frames with the missile's cel added to the list at phase -2 |
| Strike (`combat.ts`) | who, verb and weapon, then the target; dodge / miss / hit, body part, glance, damage; on-hit status lines |
| Status lines `LAB_0E31`, spell damage `LAB_0E4F` | two or three centred rows |
| Cast gate, item, breath, shields, summon, swap, equip, hide, run, cloud, stance | their lines (`spells.ts`, `engines.ts`, `itemuse.ts`, `breath.ts`, `encounter.ts`, `flee.ts`, `round.ts`) |
| Party write-back `LAB_0DFE` | the member's box is redrawn; a member just struck has the name highlighted |
| Between rounds | `round-end.ts` with its `ui`: the advance line and the slides (the same routines as the start of a fight, section 42) |

With allies in the fight their window goes, the view is whole again and one frame of it runs before the round (the C-series copy of the scene, `LAB_0AFD`), while the order menu's windows are still up; the frame is not presented until the round's first step.

### 46.2 The scene's random draws (harness)

The scene calls `Random` through the same jump-table entry as the rules (CODE+0xb9c): there is **one generator**. Animation picks, idle wobble and burst frames all advance it, so they are part of the rules stream. The engine now runs the real scene in a round, in the round's end and in the round's start, and so takes these draws in the game's order.

Consequences:

- For a given seed a fight now takes another course than in earlier builds. Saves load unchanged (the state holds the generator's words); only what happens after the load differs.
- The committed vectors of earlier passes are unchanged: a port called without a scene takes no scene draw.
- While the order menu waits, the game keeps running frames, so its stream also depends on how long the player thinks. The engine takes **no** idle draw (engine choice: a command-driven engine has no idle time, and saves replay).

### 46.3 Corrections

> **Correction:** earlier builds noted a spell carried by an attack (a thrown item's cast word, item record word +28, or a monster's spell attack) as an effect and never cast it: the engine passed a cast word of 0 and no cast routine. `LAB_0F06` now runs inside the strike.

> **Correction:** the round driver runs each group's lingering clouds (`LAB_0E6C` damage for kinds 0 and 3, `LAB_0E90` damage with a status for kinds 1 and 2) and earlier builds drew nothing and did nothing for them: the port emitted the call and `combat-sim.ts` ignored it, so a cloud never hurt anyone from one round to the next. The driver's own vectors stub these callees.

> **Correction:** the life drain's gate (weapon effect 5, attacker record `+217` = 11) reads byte `+161` of the **defender's** record (CODE+0x1efd8 takes argument `16(A5)`); the port read the attacker's since section 7.3, whose vectors did not tell the two apart.

> **Correction:** the scene's frames between rounds ran only when windows were drawn, and the round's own frames not at all, so their draws were missing from the rules stream (sections 28, 45).

### 46.4 In the ports and the remake

- `combat-screen.ts`: `roundStep`, `buildRound`, `burstEntry`, `missileFrames`.
- `round-text.ts`: the message window, `LAB_0DBD` word wrap and the box redraw.
- `remake/engine.ts`: `doRound` runs the scene without pictures and keeps a copy of the state before the round, outside the state, the events and the saves (`takeRoundSnapshot`).
- `remake/round-view.ts`: `recordRound` runs `doRound` again on that copy with the screen, windows and pictures, and keeps every changed display with its scene step.
- `remake/view-factory.ts`: plays the frames at 20 ms a step. Input is held; a click or Return ends the delay under way (frames and sounds move up together). Every frame is a whole display, so skipping leaves no old picture, and the screen is rebuilt for the next order menu.

### 46.5 Verification

`oracle/roundplay.py` runs the game's own round (`LAB_0C9F`'s end, `LAB_102D`, `LAB_0AB0`, `LAB_0A9E`) under Unicorn, with scene, windows, text, bursts and missiles real, and records at the start of every scene step the generator's words and a hash of the display. The committed `roundplay-vectors.json` holds 38 cases (57 rounds and the second halves of 5 of them, 110,138 compared steps; numbers and hashes), all equal at every step: swords, spells, items, hide, run, swap, summons, group clouds, allies, group advances. An equip order's sheet ends the driver in the middle of a round; its second run is an entry of its own (46.7).

Five more committed cases cover the four cloud kinds and the shield line, and one (case 55 of the list) is the fight that showed the clouds were ignored.

A wider run (pass 38, numbers not committed) covered cases 0..159 of `allCases(w, 120)` (246 rounds, 444,998 steps) and 16 `cloudCases` (17 rounds, 54,576 steps): no difference.

The same harness found, and section 46.3 and the ports now settle: the life drain's gate, the spells carried by attacks, the group clouds and the missing scene draws.

Replaced in the harness: the 3D view redraw (a fixed pattern), the timer, the sound player, record loading, message fetch.

Null controls (`__tests__/roundplay.test.ts`): another view picture changes the trace but not the generator; another seed or other orders change the trace.

Rerun (needs `data/`; venv `oracle/.venv`), from the repo root:

```
npx tsx tools/wizardry6/oracle/roundplay-inputs.ts 24 --also 55 --clouds 5             # oracle/generated/ (gitignored): the committed set
tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/roundplay.py          # writes roundplay-vectors.json (numbers and hashes)
tools/wizardry6/oracle/.venv/bin/python tools/wizardry6/oracle/roundplay.py --check  # compare only
npx vitest run tools/wizardry6/__tests__/roundplay.test.ts
```

A wide check runs as shards, at most four at a time (look at free memory first). A shard of 5 or 6 cases takes one to two minutes:

```
npx tsx tools/wizardry6/oracle/roundplay-inputs.ts 120 --from 0 --to 6 --out DIR      # DIR outside the repository or gitignored
tools/wizardry6/oracle/.venv/bin/python -u tools/wizardry6/oracle/roundplay.py --dir DIR   # compares only
```

`remake/view-factory.test.ts` covers the order menu's keyboard path in the shell and the playback (keys held, Return shortens).

### 46.6 Browser check

Headless Chromium through the shell (`?launch=wizardry6&w6start=stub`), screenshots looked at, no page errors (gitignored `build/w6-round/`): a hit and a death, a thrown missile, a spell burst with status lines, a group advance and the order menu after it. **Forced:** the template party, encounters by the debug command, the party's hit points raised to 300 before each round, monster hit points set to 1 for the death shots, and in the advance run the orders set by the debug command (everyone hides). The frames were reached by waiting, the order menus by Return.

### 46.7 Grades and open

| Area | Grade |
|---|---|
| Display and generator at every scene step for the rounds of 46.5 | **harness** |
| A scene step as 20 ms | **hyp** |
| Lines only the wider run reaches (silenced, summon refused, some item lines, swap) | **harness** (not in the committed set) |
| Lines no run reaches: dodge, one of the shield lines (`0xc8c`), the cloud spell's own two lines, two item lines, the spell's surprise line | **code** |
| No idle draws while the order menu waits | engine choice |
| An equip order: the round driver returns with state 0x11 (the member's sheet), and the driver's second run after it | **harness** (generator and display at every step, 5 cases) |
| The first ~15 scene steps' picture after the sheet | **hyp** (both sides start from the bare view) |
| A click or Return ending a delay | **code** |

Open:

- `w6-menu-idle-frames`: the order menu's idle animation uses the view's own layer and is not compared step by step.

> **Correction (2026-12-24):** earlier builds opened no sheet and dropped every action still due in the round. The main loop (CODE+0x146e) runs `LAB_1294` for state 0x11; `LAB_14FE` copies A4-18608 (0xd) to the state as it opens (CODE+0x38930), offers six commands and leaving in a fight (CODE+0x38a78), and the main loop then calls `LAB_102D` again. The driver starts at tick 100 with the plans and action slots (+33) as they stand, so whoever has acted does not act again; the allies' frame and the planning of `LAB_0C9F` do not run a second time. The engine does the same (`doRound` with `resume`, the sheet in the `options` mode's replay, saved).

## 6. Hypotheses to treat with care
Anything marked **hyp** above (and in section 7: member `+4`, the names of `+0x22` states and `+0x1e` stances, the simulator round loop). In particular: `-10456(A4)` flag, byte meanings of treasure tail bytes 36-38, `+321` skill mapping in 2.4, and the group/member struct field names in 2.3.

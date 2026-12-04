# Might and Magic I vs Might and Magic II: the canonical character import and a rule-by-rule comparison (2026-12-04)

This page does two things.

1. It documents the **canonical import of MM1 characters into MM2**. It exists in the **DOS** release of MM2 (title menu, `1MENU2.OVL`). The earlier census (`docs/mm-classic-ui-design.md` 6.1, `mm2-import-census`) searched only the Amiga MM2 and MM1, and so found nothing. The converter is harness-verified and ported (`tools/mm2/import-mm1.ts`).
2. It compares the two games area by area: the concrete formulas side by side, worked numbers, and what changed for the player. It goes deeper than the verdict table of `docs/mm1/mm2-engine-port-study.md`.

Sources: MM1 = DOS/EGA `MM.EXE` + `.OVR` (`docs/mm1/dosega/game-rules.md`, ports `tools/mm1/`). MM2 = Amiga `mm2` (`docs/mm2/amiga/game-rules.md`, ports `tools/mm2/rules*.ts`), plus the DOS `MM2.EXE` + `.OVL` for the import and the build comparison (section 5).

Section references read "MM1 §n" (MM1 game-rules) and "MM2 §n" (MM2 game-rules).

Grades:
- **harness**: replayed against vectors with a strict read/write footprint and a null control.
- **code**: read from the disassembly.
- **census**: an exhaustive search of the code or strings.

No retail text is quoted. Item, monster and spell names are avoided.

## 0. Answer in short

- **MM2 (DOS) imports MM1 characters; the Amiga MM2 does not.** The DOS title menu has a "transfer characters" entry. It asks for the full path of MM1's `ROSTER.DTA`, and loads it.
  - It then resets roster slots 0..5 to the six stock characters (`DEFAULT.DAT`) and clears slots 6..23.
  - It converts every MM1 record whose town byte is non-zero into slot `6 + record[0x7E]`.
  - After a yes/no prompt it writes `roster.dat`.
  - The Amiga title menu has no such entry. Its filename table still lists the transfer picture, but the file is not shipped, and the Amiga manual says there is no Amiga MM1 to transfer from.
- **The conversion is a rebuild, not a copy.** Carried over:
  - the name, truncated to 10 characters and title-cased;
  - sex, alignment, race and class;
  - the seven **base** stats, capped at 20;
  - seven of the eight resistances, capped at 30;
  - the Robber's thief byte;
  - age, capped at 30.

  Rebuilt or reset:
  - level is capped at **6**, or **7** for a character who finished MM1;
  - XP is set to MM2's threshold for that level;
  - HP and SP are recomputed from small tables;
  - the spell book is filled by spell level;
  - gold = 1,000, gems = 100, food = 40, conditions cleared.

  Dropped: every item, the MM1 gold, gems and XP, current (drained or boosted) stats, the fear resistance, conditions, and all quest and award bytes.
- **"Gates to Another World" in MM1** is a cell on the overland screen B1 (`AREAB1.OVR`, cell (4,7)). It only *shows* the gates, opened (an animation and a sound) when a party member carries the finished bit (+0x7D bit 7).
  - That bit is set by MM1's ending on screen 54 (`ASTRAL.OVR`). The ending also gives the finishing characters 500,000 XP, prints a 24-bit rating number and returns the party to Sorpigal.
  - Nothing in MM1 moves the party anywhere at the Gates. The crossing happens **outside the game**, in MM2's title menu. The only effect of finishing MM1 on the import is the level cap of 7 instead of 6.
- **There is no canonical way back.** `MM.EXE` reads only its own `roster.dta`. MM2 has no export (string and code census). A return trip is new design: `docs/mm-classic-two-worlds.md`.
- **Comparison:** MM2 keeps MM1's design almost entirely:
  - the same 16x16 two-page maps and the same 7 stats, 5 races and 3 alignments;
  - the same 6 base classes, in the same order;
  - the same doubling XP curve to level 8;
  - the same idea for spell levels and SP;
  - the same encounter-budget idea.

  It **rewrote every algorithm**:
  - the RNG;
  - percentile combat instead of d20 THAC0;
  - fixed training HP instead of rolled HP;
  - a world clock with calendar ageing instead of ageing per rest;
  - a bytecode event VM instead of per-map 8086 overlays;
  - a single stat-bonus table instead of one bracket table per use;
  - and new systems: Ninja and Barbarian, hirelings, secondary skills, spell books and time travel.

## 1. Canonical import (MM2 DOS `1MENU2.OVL`)

### 1.1 Where it is and why it was missed

- `MM2.EXE` (DOS) is a Phoenix PLINK overlaid program. The menu code lives in `1MENU2.OVL`, which holds **no strings**. Its texts sit in `MM2.EXE`'s DGROUP and are reached through DS offsets. A string grep of the overlays therefore finds nothing, and a grep of `MM2.EXE` finds the texts but not their code.
- The load model was worked out for this pass. It is documented in `docs/mm2/dosega/data-structure.md` ("Overlays").
  - CS = segment 0 for all code.
  - Overlay region A sits at CS:0x7E10 and region B at CS:0xC130.
  - 12-byte thunks at 0x6BF:0x19A.
  - DGROUP = segment 0xD85, whose bytes are file 0x8630...
- The Amiga build was re-checked:
  - Its title menu lists seven entries: about, go to town, view roster, new characters, disk backups, extra RAM and game setup. There is no transfer entry.
  - The executable's graphics filename table still names the transfer picture (`xfer.32`), but no such file is shipped.
  - The Amiga manual states that there is no Amiga MM1 to transfer from.

  So the absence on the Amiga is deliberate, not a missed string. (census)

### 1.2 UI flow (code: `1MENU2.OVL`, overlay offsets in brackets)

1. **Title menu.** The keys are C (create), V (view), T (transfer) and G (go to town) [0x05F6..0x0690]. T first loads the transfer picture, if it is not loaded yet, then calls the transfer screen [0x18E6].
2. **Transfer screen** [0x18E6, CODE 0x96F6]:
   - a title line;
   - seven lines of instructions (a pointer table at DS:0x0A5A), which ask for the full path of MM1's roster file and give two example paths;
   - an animated picture (6 x 4 frame steps with delays).
3. **Path prompt.** A line input of up to 34 characters.
   - An **empty line leaves** the screen.
   - A DOS find-first (resident 0x010A) checks that the file exists. When it does not, a file-not-found message waits for Enter and the prompt repeats.
4. **Load and convert** [0x1850, CODE 0x9660]:
   - read 2,286 bytes (18 x 127) of `ROSTER.DTA` at offset 0 into DS:0x6052;
   - read 18 bytes at offset 0x8EE (the town bytes) into DS:0x546C;
   - zero 3,120 bytes (24 x 130, roster slots 0..23) at DS:0x7E20;
   - read `DEFAULT.DAT` (780 bytes = 6 records) over slots 0..5. This read is retried until it succeeds (the disk prompt);
   - for i = 0..17, when town byte i != 0, convert record i (section 1.4).
   Hireling slots 24..47 are not touched.
5. **Save confirmation** (a yes/no prompt to write the new roster). Only Y and N are accepted.
   - **Y**:
     - empty the party table (8 words = 0xFFFF);
     - clear the party-state words DS:0x3F6.. and DS:0x416..;
     - clear 60 x 32 bytes of per-screen state at DS:0x968C (one 32-byte block per map screen; a new-game reset of world state);
     - write `roster.dat` (resident 0x2792: delete, then write 6,240 bytes = 48 x 130). When the disk flag DS:0x432 from the start-up disk check (`1MENU1.OVL` CODE 0xC442) is clear, the roster is reloaded instead;
     - reload `roster.dat` (resident 0x276C) and leave.
   - **N**: reload `roster.dat` (resident 0x276C), which discards the import, and return to the path prompt.

So the faithful behaviour is **destructive**: a confirmed import replaces every non-hireling roster character with the six stock characters plus the converted MM1 characters.

### 1.3 Files

| File | Role |
|---|---|
| MM1 `ROSTER.DTA` (2,304 B, any path) | 18 x 127-byte records + 18 town bytes (`docs/mm1/dosega/data-structure.md`). MM2 reads it as is |
| MM2 `DEFAULT.DAT` (780 B) | the six stock MM2 characters, slots 0..5 |
| MM2 `roster.dat` | rewritten on Y: 48 x 130 records, then the global state block |

### 1.4 The converter, field by field (CODE 0x913A = `1MENU2.OVL` + 0x132A; **harness**)

Notation: `S` is the MM1 record and `T` is the MM2 record at `DS:0x7E20 + 0x82 * (6 + S[0x7E])`. MM1 pairs are `(base, current)`; the converter always reads the **base** byte. "Cap n" means `v >= n+1 -> n`. All arithmetic is 8-bit unless stated.

| MM2 field | Rule | MM1 source |
|---|---|---|
| slot | `6 + S[0x7E]` (`S[0x7E]` is the MM1 roster index; the "portrait" label in older notes was wrong) | +0x7E |
| `+0x0B` town | `1` (the first town; not in the party) | none |
| `+0x00..+0x09` name, `+0x0A` = 0 | 10 characters: each is `tolower`, and the first after a blank also `toupper` (C runtime ctype at DS:0x482B); a NUL becomes a blank. A 15-character MM1 name is cut to 10 and title-cased | +0x00..+0x09 |
| `+0x0C` sex | `0 -> 0`; `1, 2 -> 0, 1`; `>= 3 -> 0` | +0x10 |
| `+0x0D`, `+0x6A` alignment | `a-1` for 1..3, else 0. Read from the **creation** alignment, not the current one (+0x12) | +0x11 |
| `+0x0E` race | `r-1` for 1..5, else 0 | +0x13 |
| `+0x0F` class | `c-1` for 1..6, else 0 (Knight .. Robber keep their order; MM2 adds Ninja 6 and Barbarian 7) | +0x14 |
| `+0x10`/`+0x6B` might | cap 20 | +0x17 |
| `+0x11`/`+0x6C` intellect | cap 20 | +0x15 |
| `+0x12`/`+0x6D` personality | cap 20 | +0x19 |
| `+0x13`/`+0x6E` speed | cap 20 | +0x1D |
| `+0x14`/`+0x6F` accuracy | cap 20 | +0x1F |
| `+0x15`/`+0x70` luck | cap 20 | +0x21 |
| `+0x27`/`+0x73` endurance | cap 20 | +0x1B |
| `+0x16` | cap 30 | magic resistance +0x58 |
| `+0x17` | cap 30 | fire +0x5A |
| `+0x18` | cap 30 | cold +0x5C |
| `+0x19` | cap 30 | electricity +0x5E |
| `+0x1A` | `0` | none |
| `+0x1B` | cap 30 | psychic +0x66 |
| `+0x1C` | cap 30 | poison +0x64 |
| `+0x1D` | cap 30 | acid +0x60 (MM1 fear +0x62 is dropped) |
| `+0x1E` thief skill | Robber only (MM2 class 5): `cap30(S[0x6C]) + (level - 1)`; other classes keep the slot's byte (0) | +0x6C |
| `+0x20`/`+0x71` level | `L = S[0x23]`; `0 -> 1`; `L >= 7` -> **7 if `S[0x7D] >= 0x80` (finished MM1), else 6** | +0x23, +0x7D |
| `+0x21` age | cap 30 | +0x25 |
| `+0x22` | 0 | none |
| `+0x25` food, `+0x26` condition | 40, 0 | none |
| `+0x5C` gems (u16) | 100 | none |
| `+0x66` gold (u32) | 1,000 | none |
| `+0x5E` HP, `+0x60`, `+0x74` | `HP += L * u8(hpPerLevel[class] + bonus[END])`, a 16-bit add to the slot's word (0 in the real flow); the max words copy it | none |
| `+0x23`/`+0x72` spell level | casters (Paladin, Archer, Cleric, Sorcerer): `u8(L + 1 - (Paladin or Archer ? 6 : 0))`, 0 if `>= 0x80`, then `>> 1` | none |
| `+0x58`, `+0x5A` SP | when the spell level is > 0: `SP += L * (bonus[stat] + 3)` with **the bonus byte taken unsigned** (stat = personality for Paladin and Cleric, intellect for Archer and Sorcerer); max = SP | none |
| `+0x62` XP (u32) | `xpTable[group][L]`, the XP MM2 asks for level L: group 2 (Paladin, Archer, Sorcerer) = 0, 0, 2000, 4000 .. 64000, group 1 = 0, 0, 1500 .. 48000 | none (the MM1 XP is not read) |
| `+0x1F` | `bonus[T[0x24]]` if `T[0x24] >= 8`, else 0. Always 0 here, because the slot was zeroed | none |
| `+0x51..+0x54` spell book | when the spell level is > 0: four bytes from the cleric tables (Paladin, Cleric) or the sorcerer tables (Archer, Sorcerer), indexed by spell level | none |
| everything else | not written: zero after the slot clear, so **no items** (+0x28..+0x4F), no quest, award or guild bytes, AC byte +0x24 = 0 (recomputed by the game's AC routine later) | none |

The import's own tables in DGROUP:

| Table | Location | Values |
|---|---|---|
| Stat bonus by stat 0..20 | DS:0x0A6C | -3 x4, -2 x2, -1 x2, 0 x7, +1 x2, +2 x2, +3 x2 (0-3, 4-5, 6-7, 8-14, 15-16, 17-18, 19-20) |
| HP per level, Knight .. Robber | DS:0x0A82 | 7, 6, 5, 5, 4, 5 |
| XP rows | DS:0x0A88 / 0x0AA8 | as in the XP row above |
| Caster flags | DS:0x0AC8 | the four classes listed in the spell-level row |
| Late-caster flags | DS:0x0ACE | Paladin, Archer |
| XP group | DS:0x0AD4 | Paladin, Archer, Sorcerer |
| Sorcerer school | DS:0x0ADA | Archer, Sorcerer |
| Spell stat | DS:0x0AE0 | 2 = personality, 1 = intellect |
| Spell-book bytes | DS:0x0AE6.. / 0x0AFE.. | |

The level-1 bytes are 0x5C (cleric) and 0x3A (sorcerer), the same first bytes MM2's own creation writes (MM2 §14.2). The XP rows are truncated copies of MM2's main table (DS:0x2E64 / 0x2E88, identical to the Amiga `A4-25998`).

**Quirks** (all reproduced by the harness):
- **Huge SP for a caster with a low casting stat.** A casting stat of 7 or less has a negative bonus (0xFD..0xFF), and it is added *unsigned* plus 3, so each level adds **256..258** SP. Example: a Sorcerer with intellect 6 at level 5 gets 1,290 SP.
  - MM2's own rules count a bonus byte >= 0xF2 as 0 (MM2 §5.3) and recompute SP at the first rest (MM2 §5.5), so the windfall lasts until the first rest.
  - MM1 floors the casting stat at 3, so the case is reachable only with stats that low.
- **Spell level follows MM1's rule, not MM2's.** The import gives Clerics and Sorcerers `(L+1) >> 1`. That is MM1's progression: levels 3, 5, 7 -> 2, 3, 4 (`tools/mm1/rules.ts:297` `levelUp`).

  MM2 native training gives `L >> 1` (MM2 §5.3), so an imported Cleric at level 7 has spell level 4 where a native one has 3. Paladins and Archers agree in both: `(L-5) >> 1`.
- **Unrealistic inputs.** A class, race, sex or alignment code outside the MM1 range becomes 0 (Knight, Human, male, the first alignment). Stats are capped *down* only.
- **Low HP.** The HP table (7, 6, 5, 5, 4, 5) is about the mean of each class's MM1 hit die, rounded up (12, 10, 10, 8, 6, 8 -> 6.5, 5.5, 5.5, 4.5, 3.5, 4.5), except the Archer (5, not 6). An imported character has fewer HP than MM1 gave it, with no endurance bonus above +3.

### 1.5 Worked examples (synthetic characters; numbers from the port on the user's `MM2.EXE`)

| MM1 input | MM2 result |
|---|---|
| Cleric, female, dwarf, good; base INT 12, MIG 14, PER 15, END 16, SPD 13, ACC 12, LCK 11; level 9, finished (`+0x7D = 0xFF`); age 34; 400,000 XP | class 3, sex 1, race 2, alignment 0; stats (MM2 order might, int, per, spd, acc, lck) 14, 12, 15, 13, 12, 11, END 16; **level 7**; age 30; HP 7 x (5 + 1) = **42**; spell level (7+1)>>1 = **4**; SP 7 x (1 + 3) = **28**; XP **48,000**; spell book bytes 220, 148, 83, 1; gold 1,000, gems 100, food 40 |
| Robber, male, half-orc, evil; base MIG 17, END 19, SPD 21, ACC 23, LCK 25; thief byte 60; level 12, *not* finished (+0x7D = 0x40); age 41 | class 5; stats 17, 9, 6, 20, 20, 20, END 19; **level 6**; thief 30 + 5 = **35**; HP 6 x (5 + 3) = **48**; XP **24,000**; age 30 |
| Sorcerer, elf; base INT 6, END 7; level 5 | class 4; spell level 3; HP 5 x (4 - 1) = 15; **SP 5 x (255 + 3) = 1,290** (the unsigned-bonus quirk) |
| Paladin, human; base PER 14, END 15; level 8, finished | level 7; spell level (7+1-6)>>1 = 1; SP 7 x (0 + 3) = 21; HP 7 x (6 + 1) = 49; XP 64,000 |

### 1.6 Verification

- **Harness:** `tools/mm2/dos_oracle/import_mm1.py`.
  - Unicorn 8086, with `MM2.EXE` and `1MENU2.OVL` loaded per the PLINK layout.
  - The resident `tolower` / `toupper` run for real through their thunks.
  - Synthetic MM1 records: half are realistic codes and stats, half are arbitrary bytes. In 40 % of runs the target slot starts with random bytes, which proves the `+=` updates.
- **Vectors:** 3,000 generated into the gitignored `generated/`. 94 are committed in `vectors/importmm1.json.gz`: the first 40, plus one per (level band, finished bit, class) signature.
- **Port and tests:** `tools/mm2/import-mm1.ts` `convertMm1` over strict memory (`tools/mm1/rules-mem.ts`); `tools/mm2/__tests__/import-mm1.test.ts`.
  - 3,000 / 3,000 vectors equal.
  - Null controls: ignoring the finished bit fails 927 / 3,000, reading the current stat byte 3,000, a signed SP bonus 94.
  - A user-file test converts the real `ROSTER.DTA` when present.
- **Code grade only:** the roster loop and save flow (`importMm1Roster`).

## 2. MM1's "Gates to Another World" and the ending

### 2.1 The Gates cell

**Where:** `AREAB1.OVR`, MAZEDATA screen 18 (overland B1), cell id 116 = (x 4, y 7), all facings. Handler CS:0xF534 (harness exploration, `ovr-events.json`).

**What it does:**
- It always prints the Gates text.
- It then scans the party for a member with **+0x7D bit 7**. When one exists, it draws a gate animation (two rows of a pattern), prints a second text (the gates have opened), plays sound 3 and waits for a key.
- It never moves the party, never writes a character byte and never calls `loadnext`. The two explored outcomes (194 and 106 runs) are exactly these two paths.

### 2.2 The ending (`ASTRAL.OVR`, screen 54, the Inner Sanctum)

Five projector cells (ids 100, 106, 164, 170, 231) each OR one of bits 0..4 (1, 2, 4, 8, 16, from the overlay table at data+0x49F) into **+0x7D of every member**. Each then teleports the party to Sorpigal (screen 0, x 8, y 5).

**The key-card door** (cell 167, facing south, handler 0xF4DF):
- It needs a member carrying item id 0xFD in an equip or pack slot (+0x40..+0x4B).
- It also needs every member to have `+0x7D & 0x1F == 0x1F`.
- Otherwise the party is turned away (one square back).

**The endgame** (cell 118, facing west, handler 0xF5EA) runs for each member:
- **Bit 7 already set:** counted as worthy.
- **Bit 6 set** (set for the whole party by the DEMON screen's handler after its typed-word gate, whose answer is deliberately not recorded): **XP += 500,000** (0x07A120, a 32-bit add at +0x27), `+0x7D = 0xFF`, counted.
- **Otherwise:** not counted.

It then:
- sums the bytes +0x10..+0x7D of every member, plus 1 in the top byte per bit-7 member, into a 24-bit **rating number** and prints it;
- when nobody is worthy, prints the "not yet worthy" text;
- in either case returns the party to Sorpigal (8, 5).

The worthy text names the next assignment: the Gates to Another World.

### 2.3 How this relates to MM2's start

- MM1's ending does not cross anything. It marks characters as finished (+0x7D = 0xFF) and sends them back to Sorpigal.
- The Gates cell is a narrative marker that reacts to the finished bit.
- The crossing is the DOS MM2 title-menu import. It works on **any** MM1 roster, finished or not; the finished bit only raises the level cap from 6 to 7.
- Imported characters arrive in MM2 town 1 (the first town, where the game starts) as roster characters outside the party, with 1,000 gold, 100 gems and no equipment.

### 2.4 A way back?

No canonical evidence exists.
- `MM.EXE` opens only its own `roster.dta` and its data files (string census). Its roster loader reads 127-byte records only.
- MM2 (either build) has no export or "transfer out" text or code (census of both executables).

A return trip is therefore **new design**. `docs/mm-classic-two-worlds.md` proposes one built on shadow records.

## 3. Area by area

Each row gives MM1 then MM2, with the evidence. "Player view" says what a player notices.

### 3.1 Identity, roster and records

| | MM1 (DOS) | MM2 (Amiga; DOS uses the same offsets, section 5) |
|---|---|---|
| Record | 127 B, little endian; `(base, current)` pairs for 7 stats + level, spell level, AC and 8 resistances (`docs/mm1/dosega/data-structure.md`) | 130 B; stored stats `+0x10..+0x15, +0x27` plus working copies `+0x6B..+0x73` (MM2 §5.2), one byte per resistance `+0x16..+0x1D` (MM2 §14.2 build) |
| Roster | 18 characters (+ 18 town bytes) | 24 characters + 24 hirelings (MM2 §14.2 roster screen) |
| Party | 6 | 6 characters + up to 2 hirelings, 8 in total (MM2 §14.2 `toggle`) |
| Classes | 6 (1 Knight .. 6 Robber, 1-based) | 8 (0 Knight .. 5 Robber, 6 Ninja, 7 Barbarian) |
| Races / alignments / sexes | 5 / 3 / 2, 1-based | the same lists, 0-based |
| Secondary skills | none | present (a list of skill titles in the executable); their record bytes are not established in crawl's MM2 docs |

**Player view:** two new classes, hirelings, secondary skills and a bigger roster. A current-vs-base stat split exists in both games, with different mechanics: MM1 pairs; MM2 stored plus working copies re-synced by rest.

### 3.2 Character creation

| | MM1 | MM2 |
|---|---|---|
| Roll | 7 x 3d6, the whole set rerolled until the total is 65..100 (MM1 §0, `tools/mm1/rules.ts:74`) | each stat = three draws of `rand(10,79)/10` (1..7), so 3..21; no total check (MM2 §14.2, `tools/mm2/rules5.ts:48`) |
| Exchange stats | none | free swap of two rolled stats (MM2 §14.2 `exchangeStats`) |
| Race | fixed adjustments after the roll: Elf INT+1 ACC+1 MIG-1 END-1, Dwarf END+1 LCK+1 INT-1 SPD-1, Gnome LCK+2 SPD-1 ACC-1, Half-orc MIG+1 END+1 INT-1 PER-1 LCK-1 (`rules.ts:96`) | 7 modifiers per race from a table (MM2 §14.2 dialogue) |
| Class gate | stat >= 12: Knight MIG; Paladin MIG, PER, END; Archer INT, ACC; Cleric PER; Sorcerer INT; Robber always (`rules.ts:112`) | stat >= 13, or 15 for Knight and Barbarian: Knight MIG 15; Paladin MIG, PER, END 13; Archer INT, ACC; Cleric PER; Sorcerer INT; Robber LCK; Ninja SPD, ACC; Barbarian END 15 (MM2 §14.2 eligibility) |
| Start HP | class value (K 12, P 10, A 10, C 8, S 6, R 8) + END bracket (>= 19 +4 .. < 5 -2) (`rules.ts:145`) | class word + an endurance word table (MM2 §14.2 build) |
| Start SP | `3 + (stat>=13) + (>=15) + (>=17) + (>=19)` (`rules.ts:133`) | a table by stat; equal to MM1 from 13 up, lower below (study 1.2d) |
| Age, food, gold | 18, 10, 0 (`rules.ts:163`) | 18, 10, 0 (MM2 §14.2 build, "starting gold = 0") |
| Thief byte | 1, or 50 for the Robber (`rules.ts:163`) | per-class seed table (MM2 §14.2) |

**Worked example.** With rolled MIG 12, PER 12 and END 12:
- MM1 offers a Paladin (all >= 12); MM2 does not (needs 13).
- MM1's total check rejects very weak or very strong sets.
- MM2's three 1..7 draws give a mean of 12 per stat with no floor on the total.

### 3.3 Stat bonuses

| | MM1 | MM2 |
|---|---|---|
| Shape | one bracket table per use, inclusive (`>=`) cut-offs | one 16-entry table: `bonus(v) = -3 + #{T[i] < v}`, T = 4, 6, 9, 13, 15, 17, 19, 22, 26, 30, 45, 60, 75, 90, 105, 120 (MM2 §5.1, `tools/mm2/rules.ts:219`) |
| SPD -> AC | `resetAc`, +1 at 13 .. +9 at 40; below 9 it subtracts (`rules.ts:207`) | `AC = bonus(SPD) (negative = 0) + armour` (MM2 §12.1, `rules3.ts:492`) |
| ACC -> to-hit | +1 at 13, 16, 19, 24, 30, 35, 40 (`rules.ts:383`) | `bonus(+0x6F)` in accuracy (MM2 §4.2) |
| MIG -> damage | +1 at 13 .. +13 at 40 (`rules.ts:383`) | `bonus(+0x6B)` (MM2 §4.2) |
| END -> HP per level | +1 at 13 .. +10 at 40; below 9 down to -3 (`rules.ts:297`) | `bonus(+0x27)`, a byte >= 0xF0 counted as 0 (MM2 §5.4) |
| INT/PER -> SP per level | +1 at 13, 15, 17, 19, 21, 24, 27, 30, 35, 40; -1/-2/-3 below 9/7/5 (`tools/mm1/world.ts:1090` `maxSp`) | `bonus(stat)`, the same table (MM2 §5.3, §5.5) |

**Worked example, stat 16:**

| Use | MM1 | MM2 |
|---|---|---|
| AC | +2 | +2 |
| To-hit | +2 | +2 |
| Damage | +3 | +2 |
| HP | +2 | +2 |
| SP | +2 | +2 |

**Stat 19:**

| Use | MM1 | MM2 |
|---|---|---|
| AC | +4 | +3 |
| To-hit | +3 | +3 |
| Damage | +6 | +3 |
| HP | +4 | +3 |
| SP | +4 | +3 |

**Player view:** MM2's single table is flatter in the 13-20 range, where most characters live, and keeps growing to +13 at 121 (stats can go far above 20 in MM2). MM1's might bracket was the steepest.

### 3.4 Experience and training

| | MM1 | MM2 |
|---|---|---|
| XP to reach level L+1 | base 1500 (Knight, Cleric, Robber) or 2000 (Paladin, Archer, Sorcerer), doubled for each level 2..8, then +150,000 / +200,000 per level (`rules.ts:233`) | table for levels 2..10 (the same doubling: 1500 .. 384,000 or 2000 .. 512,000, with Ninja in the 2000 row), then +0x2EE00 (192,000) per level for 11-13, growing in steps to +0x5DC000 above 75 (MM2 §12.2, `rules3.ts:627`) |
| Where | training hall in each town (`x86.ts` replay of 0x1B08, MM1 §5.3) | hall of training via event opcode 0x0E (MM2 §17.2, `rules8.ts:90`) |
| Cost | 7-entry byte tables for levels 1..7, then a flat 4,000 / 3,000 (`rules.ts:233`, `trainGold` `rules.ts:279`) | `hallMul[hall] * (L+1) * 50` gold; free for hirelings (MM2 §12.2, `rules3.ts:648`) |
| HP gain | `random(class die) + END bracket`, at least 1 (die K 12, P 10, A 10, C 8, S 6, R 8, DS:0x1374) (`rules.ts:297`) | **fixed** `classDie * hallMul / hallDiv` (+1 on a remainder, not for Cleric, Robber or Ninja) + `bonus(END)`; dice 12, 10, 10, 8, 6, 8, 8, 15 (MM2 §5.4, `rules.ts:564`) |
| Other effects | age +1 (cap 220); thief byte +2 (`rules.ts:297`) | Robber and Ninja thief byte +1 (MM2 §5.4) |
| Spell level | Paladin / Archer at 7, 9, 11, 13 -> 1..4; Cleric / Sorcerer at 3, 5, 7, 9, 11, 13 -> 2..7 (`rules.ts:297`) | `w = L` (Cleric, Sorcerer) or `L - 5`, then `w >> 1`, only when it rises; 1..10, Paladin / Archer cap 7; new spells OR-ed into the spell book (MM2 §5.3, `rules.ts:490`) |
| Can train when | XP > threshold (a 32-bit borrow) (`rules.ts:267`) | XP >= XP needed (MM2 §12.2, code) |

**Worked example, Knight training to level 9:**
- MM1 needs 1500 x 2^7 + 150,000 = 342,000 XP; MM2 needs 384,000. The values agree up to level 8 (study 1.2b).
- MM1 adds `random(12)` + END bonus HP (mean 6.5 + bonus); MM2 adds a fixed `12 * mul / div` + bonus for the chosen hall.

**Player view:** MM2 HP gains are predictable and depend on *which* hall you train in. MM2 training also ages nobody; ageing comes from the clock (3.8).

### 3.5 Melee

| | MM1 | MM2 |
|---|---|---|
| Party to-hit | d20: 20 hits, 1 misses, else hit when `d20 + THACO >= monsterAC + 10`; THACO = level (halved for classes >= 4, quartered for class 5) + weapon bonus + ACC bracket (`rules.ts:343`, `:383`) | d100: < 6 hits, < 9 misses; else `r = rand(1, min(25 + level/classDiv, 250))` (3 instead of 25 when cursed), hit when `r + accuracy >= monsterAC` with the wrap rules of MM2 §4.2 (`rules.ts:313`) |
| Attacks | `1 + level >> 3` for classes < 4 at level >= 8 (`rules.ts:383`) | `level / perClass + 1`, levels per extra attack 4, 4, 5, 7, 10, 5, 5, 4 (MM2 §4.2) |
| Damage | `d(weapon) + bonus` per hit, total saturating at 255 (`rules.ts:343`) | `rand(1, weapon die) + bonus`; a result > 250 becomes 1; criticals: Robber x2 and Ninja x4 on extreme rolls (MM2 §4.2) |
| Monster to-hit | `THACO = 2 * monsterLevel + 4` (+5 against a character with condition bits 0x23), d20 vs `AC + 10` (`rules.ts:448`) | `v = tierThr[index >> 4] - AC` (5 when AC exceeds the threshold) % per attack (MM2 §4.1, `rules.ts:193`) |
| Damage to a character | subtract; exactly 0 -> unconscious, already down -> dead; the "lost damage" quirk (`rules.ts:471`) | percentage save may negate, luck save halves, the type resist quarters; an unconscious character dies on any further damage (MM2 §4.3, `rules.ts:254`) |

**Worked example, a level-5 monster against a character with AC 10:**
- MM1: THACO = 14, hit on `d20 >= 6`, 15/20 = **75 %** per attack.
- MM2: a tier-5 monster (record index 80..95, threshold 65) against AC 10 gives `v = 55`, hit when `55 > d100`: **54 %**.

**Player view:** MM2's percentile system makes AC matter linearly. Monsters of a higher tier both hit more and resist more (several MM2 rules key on the record index).

### 3.6 Saves, resistances, conditions

| | MM1 | MM2 |
|---|---|---|
| Character save | `d100 <= 4*level + luck` (+20 for class 2), 8-bit; 99 and 100 always fail (`rules.ts:577`) | luck save: <= 5 fails, >= 95 passes, else `rand(1, level+20) <= bonus(LCK) + level` (MM2 §4.4, `rules.ts:230`) |
| Resistance | `d120 < 3` or `d120 >= resistance + party effect` -> affected (`rules.ts:610`) | `resist >= d100` -> damage / 4 (MM2 §4.3); special effects save on `d100 >= resist` (MM2 §11.3) |
| Resistance set | 8 kinds as `(base, current)`: magic, fire, cold, electricity, acid, fear, poison, psychic | 8 bytes `+0x16..+0x1D` by race (MM2 §14.2); the import's mapping in 1.4 names them |
| Monster touch effects | 25 handlers behind a 1-in-n gate that burns 2 extra draws (`rules.ts:641`, MM1 §1) | 30 effects with a tier hit chance and a luck save (MM2 §11.3) |

**Worked example, level 5, luck 15:**
- MM1: 4 x 5 + 15 = 35 -> a **35 %** save.
- MM2: bonus(15) = +1, so pass when `rand(1,25) <= 6` (24 %) on the 89 % middle band, plus 6 % automatic: about **27 %**.

### 3.7 Rounds and encounters

| | MM1 | MM2 |
|---|---|---|
| Round order | two act thresholds start at 40, two d7 rolls shift one side; monsters act when speed >= the threshold; thresholds count down (`rules.ts:564`, `after.ts:420`, `:461`) | each round the unacted actor with the highest initiative acts; the party wins ties; status bits decay by `rand(1, recordIndex)` (MM2 §10.3, `rules2.ts:234`) |
| Monster flight | nerve check against the party's top level: never / 50 % / 75 % / always bands (`after.ts:461`) | `fleeThr < partyHalfLevel` and d100 <= 50 (MM2 §11.1) |
| Encounter budget | half the summed levels of able members (cap 255) + half the top level (`after.ts:203`) | party max HP / 8, scaled by the difficulty byte (MM2 §4.8, `rules.ts:436`) |
| Group level | `random(min(modifier + top/2, map cap))` floored by the map minimum, cap 10; modifier from d100 thresholds 51/71/86/96 -> 0..4; type d16 (`after.ts:203`) | `rand(1, min(14, diff + halfLevel + 1 + mod))` clamped to the map's tier range, modifier thresholds 61/81/96; record `(a-1)*16 + d16 - 1` (MM2 §10.1, `rules2.ts:119`) |
| Greeting | Attack / Retreat / Bribe / Surrender; run, bribe and surrender wipe gold; alignment counter (`world.ts:786`) | Attack / Bribe (food, gold or gems) / Hide (by the party's thief average) / Run (map byte) (MM2 §10.2, `rules2.ts:367`) |
| Run in combat | `d100 <= chance`, else `d100 < round counter`; the chance rises on failure (`after.ts:404`) | `rand(1,100) < map byte` (MM2 §10.3) |
| Wandering encounters | `1 in getod(0x1D)` per step (`world.ts:1130`) | not harnessed in crawl (the remake uses a `wanderPct` option) |

**Player view:** MM2's turn order is deterministic within a round (speed decides), where MM1 randomises which side's threshold is shifted. MM2 adds Hide and pays bribes in kind.

### 3.8 Time, rest and ageing

| | MM1 | MM2 |
|---|---|---|
| Clock | none besides rest; a per-character day counter +0x26 advances **per rest** and rolls into age every 256 rests (`world.ts:1053`) | world clock: 256 ticks = 1 day, 180 days = 1 year (age +1 per year), calendar year up to 999 (MM2 §13.7, `rules4.ts:803`) |
| Other ageing | +1 per training (`rules.ts:297`); temple resurrection +10 (MM1 §5.3) | spells and events (see the handler table, MM2 §13.4) |
| Old age | per rest: `random(70) + 80 < age` -> dead (the roll is 81..150); then, after the reset of current to base, the *current* might, endurance and speed are lowered by 1 at age >= 60 and by 2 at >= 70, with might lowered by 4 at >= 80 (the game hangs when one reaches 0) (`world.ts:1053`, MM1 §4) | per rest: age >= 80 and `rand(1,100) < 50` -> dead (MM2 §5.5, `rules.ts:604`) |
| Rest | ambush roll; current = base for stats and resistances; food -1; HP and SP refilled unless conditions forbid (`world.ts:992`) | food -1; HP = max unless diseased; SP = (bonus + 3) x level; stat sync; interrupted on `rand(1,60) < 10`, 9 in 60 (MM2 §5.5) |
| SP formula | `(bracket + 3) x level`, or level - 6 for Paladin / Archer (`world.ts:1090`) | `(bonus + 3) x level` for every caster (MM2 §5.5) |

**Worked example, age 90:**
- MM1: each rest kills when the roll is 81..89: 9/70 = 12.9 %.
- MM2: each rest kills with probability 49 %.

**SP example:**

| Cleric, level 7, personality 16 | SP |
|---|---|
| MM1 | (2 + 3) x 7 = 35 |
| MM2 native | (2 + 3) x 7 = 35 |
| MM2 just imported | (1 + 3) x 7 = 28, which becomes 35 after the first rest |

**Player view:** MM2 adds a calendar. Time passes as you walk, years matter (MM2's time-travel and year-gated events), and resting is no longer the ageing engine.

### 3.9 Economy

| | MM1 | MM2 |
|---|---|---|
| Starting money | 0 gold (`rules.ts:163`) | 0 gold (MM2 §14.2) |
| Gold width | 24 bits (top byte saturates) (MM1 §4 pooling) | 32 bits (`+0x66`) |
| Gems | u16 | u16 |
| Food | cap 40 (gather, food shop sets 40) | cap 40 (Create Food), creation 10 |
| Monster gold | `d10`, `d100`, or `d4` in the high byte (x256) by treasure bits; gems d6 (`after.ts:15`) | gems `rand(1,10)`; gold `rand(1,50) + 6 + (b << 8)` with `b` from the record index (MM2 §4.6, `rules.ts:408`) |
| Items | five drop chances 11/21/31/41/51 % (`after.ts:51`) | 0..3 items by d100 (< 11 / < 46 / < 91) and a loot tier (MM2 §12.3, `rules3.ts:605`) |
| Services | food, general store, temple, tavern, training, with per-town prices (MM1 §5.3) | inn, training, temple, mage guild, blacksmith through event opcode 0x0E (MM2 §17) |

### 3.10 Doors, traps, thieves

| | MM1 | MM2 |
|---|---|---|
| Thief skill | one byte +0x6C: pick lock `random(100) + 4*getod(0x31)` vs skill; chest disarm (MM1 §6.1, §6.5, `world.ts:1393`) | one byte +0x1E: unlock `d < 0x60 && +0x1E >= d`; disarm `d <= 0x60 && d <= +0x1E`; the party average also drives surprise and Hide (MM2 §14.4, §15.6, §10.2) |
| Bash | party might sum vs an overlay byte (`world.ts:1393`) | the first two members' might + q, where q == 5 always breaks (MM2 §14.4, `rules5.ts:264`) |
| Trap damage | `4 << (L-1)` base, `random(b) + b`, per-band resist tables, whole party (MM1 §5.3) | base word by area, doubled N times, through `damage_char`, whole party plus one extra hit for the thief classes (MM2 §15.7, `rules5.ts:893`) |

**Player view:** MM2's thief skill is capped at 96 % by the `0x60` cut, and it now also helps avoid fights.

### 3.11 Spells

| | MM1 | MM2 |
|---|---|---|
| Count | 94 (47 per school), 7 spell levels; cast by level key x slot key (`tools/mm1/spells.ts:30`) | 96 (48 per school), spell levels up to 10 (Paladin and Archer 7); cast by spell number from a **spell book** (6 bytes `+0x51..+0x56`) (MM2 §5.3, §13) |
| Known spells | every spell of each reachable spell level | only the spells written into the book (by training per spell level, and by guild purchase, MM2 §17.4) |
| Cost | cost byte: bit 7 = SP equals the caster level, low bits = gems (MM1 §3) | the SP formula and gems from `spells.dat` (MM2 §6, §14.5) |
| Gates | combat-only / outside-only flag bits (MM1 §3, §4) | combat / non-combat bits plus a per-square outdoor map (MM2 §12.4) |
| Engines | damage / heal / condition / dispel engines (`spells.ts:97`) | `partyEffect` engine; 53 combat + 43 non-combat handlers (MM2 §13) |

**Player view:** MM2 turns spell knowledge into an inventory you buy or earn. The import pre-fills it by spell level.

### 3.12 Maps, overland, events

| | MM1 | MM2 |
|---|---|---|
| Grid | `MAZEDATA.DTA`: 55 screens x 512 B, two 256-B pages over 16x16 | `map.dat`: 60 screens, the same format (`tools/mm1/map.ts` reuses MM2's cell decoder) |
| Overland | 20 area screens A1..E4 with edge exits | outdoor screens with neighbours in `attrib.dat` (MM2 §14.3) |
| Events | per-screen `.OVR` overlays of **8086 code**: a dispatcher and 628 handlers, run in crawl by `x86.ts` (MM1 §5) | `event.dat` **bytecode** run by an interpreter (MM2 §16) |
| Story state | character bytes (+0x6D, +0x72, +0x75, +0x78, +0x7D ...) and overlay bytes (MM1 §6.6) | character quest and award bytes plus the global block in `roster.dat` |
| Map flags | dark / anti-magic / no-rest layer bits (MM1 §6.4) | attrib flags, e.g. no teleport (+0x1A bit 4) (MM2 §14.3) |

## 4. What MM2 inherited and what it rewrote

**Inherited in design (the same idea, often the same numbers):**
- the 16x16 two-page map format, byte for byte;
- the 6 base classes in order;
- 5 races, 3 alignments, 7 stats;
- `(class, race, alignment, sex)` coded identically up to the 1-based vs 0-based shift;
- the XP curve to level 8 (the same bases and doubling);
- the Paladin / Archer spell-level progression (`(L-5)/2`);
- the SP shape `(bonus + 3) x level`;
- age 18 and food 10 at creation; food capped at 40; gold, gems and food as party resources;
- 16 monsters per level band;
- the encounter-budget structure;
- whole-party traps;
- one thief byte;
- town services;
- a roster outside the party.

**Rewritten:**
- the RNG (shift register -> SAS/C LCG);
- every combat formula (d20 -> d100);
- saves;
- round order;
- training HP (random -> per-hall fixed);
- ageing (per rest -> calendar);
- events (8086 overlays -> bytecode);
- the stat bonus (per-use brackets -> one table);
- spells (implicit by level -> spell book);
- monster records (32 B in the exe -> 26 B packed `monsters.dat`);
- items (24 B x 255 in the exe -> 20 B x 256 `items.dat`).

**New in MM2:** Ninja, Barbarian, hirelings, secondary skills, the world clock and years, Hide, bribe in kind, guild spell purchase, criticals, and the import itself.

## 5. MM2 DOS vs Amiga: evidence of differences

Same:
- **The record layout.** The DOS converter writes exactly the offsets the Amiga creation routine writes (MM2 §14.2: `+0x0B`, `+0x0C..+0x0F`, `+0x10..+0x15`, `+0x27`, `+0x16..+0x1D`, `+0x1E`, `+0x20/+0x71`, `+0x23/+0x72`, `+0x51`, `+0x58/+0x5A`, `+0x5E/+0x60/+0x74`, `+0x66`), and both save 48 x 130-byte records.
- **The core tables.** In the DOS DGROUP: stat bonus thresholds (DS:0x4D84), monster tier thresholds (DS:0x103A), class hit dice (DS:0x2F18), ability tiers (DS:0x4DC0) and the XP rows (DS:0x2E64 / 0x2E88), all byte-identical to the Amiga `A4` tables.
- **Data.** `MAP.DAT` decodes 60/60 screens byte-exact to the Amiga `map.dat`; `MONSTERS.DAT` and `ATTRIB.DAT` decompress byte-exact; `ITEMS.DAT` is byte-identical in size and format (`docs/mm2/dosega/data-structure.md`).

Different:
- **The import (DOS only)**, together with `DEFAULT.DAT` (the stock characters as a separate file).
- **The title menu:** DOS has create / view / transfer / town; the Amiga has about / town / view roster / new characters / disk backups / extra RAM / setup.
- **`STR.DAT`** is a prefix of the Amiga `str.dat` (7,707 vs 7,808 bytes).
- **The `roster.dat` global block** is 2,052 bytes on DOS vs 2,080 on the Amiga.

Not yet checked: whether the DOS rules code matches the Amiga's beyond these tables. No DOS harness exists except the import.

Expect **behaviour** differences anywhere the Amiga ports encode quirks of the 68k code (e.g. the `rand(lo,hi)` overshoot comes from the SAS/C runtime; the DOS build uses a different compiler runtime). A DOS harness of a few core routines (RNG, `damage_char`, melee) would settle it (proposed TODO `mm2-dos-rules-parity`).

## 6. Corrections to earlier notes

- `docs/mm-classic-ui-design.md` 6.1 says a character import from MM1 into MM2 was **not found**. It exists in the DOS build (section 1). Its 6.3 conversion table assumed carried level, XP, gold, gems, items and age; the canonical converter carries none of those as is (section 1.4).
- `docs/mm1/dosega/data-structure.md` named MM1 record `+0x7E` "portrait". It is the record's roster index (0..17). A correction note was added there.
- `tools/mm2/roster.ts` labels `+0x16` "thievery %", `+0x17..+0x19` "secondary skills" and `+0x1A..+0x1F` "quest flags", following Vairn's notes.
  - The game's own creation routine (MM2 §14.2) and the DOS import both write **eight per-race resistance bytes** at `+0x16..+0x1D`, and **the thief skill** at `+0x1E` (MM2 §14.4).
  - The codec still round-trips bytes correctly; only the names are wrong (proposed TODO `mm2-roster-labels`).
- The open question "MM1 roster default-portrait bytes: what they index" (`docs/mm-classic-ui-design.md` section 9) is answered: there are no portrait bytes; `+0x7E` is the roster index.

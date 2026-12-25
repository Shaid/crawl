# Eye of the Beholder (DOS) — game rules from the executable

Source: the user's `data/eotb/dosvga/EOB.EXE` only. ScummVM is not a source; claims elsewhere in `docs/eotb/` that
cite it are not rules until re-derived here. Addresses are `segment:offset` with the image loaded at segment 0
(overlay units are numbered as `rules_oracle/exe.py` places them). `DS:x` = offset in the data segment (0x212e).

**Grades:** *harness* = the TypeScript port and the original routine under Unicorn give the same memory writes, result
and calls on the committed vectors; *code* = read from the disassembly, not run; *hyp* = unconfirmed.

## 1. Executable and oracle

- *code* MZ, Borland C++ large model, VROOMM overlays after the image (`FBOV`, 7 units). Stub segment: `CD 3F`, memory
  pointer, u32 file offset (from `FBOV`+16), u16 code size, u16 fixup bytes, u16 entry count, padded to 32; then 5-byte
  entries `CD 3F ofs 00`.
- *harness* (the loader's output runs) **Overlay fixup words are indexes into Borland's segment table** (value = index x 8,
  table at image +0x20c10, entries `{seg, maxoff, flags, minoff}`), not load-relative segments.
- Oracle: `tools/eotb/rules_oracle/{exe,oracle,level}.py`, `gen_vectors.sh` (needs a venv with `unicorn`; the MM2 one
  serves). State is synthetic, including the small constant tables the units read; no byte of the game is in a vector.
  `vectors/level.json.gz` holds hashes only. **Read footprint is not compared.**
- Tests: `tools/eotb/__tests__/rules.test.ts` (with 7 null controls), `engine.test.ts`.

## 2. Data

| DS offset | Field |
|---|---|
| 0xB894 | 1024 blocks x 9: walls[4] (N E S W), flags u8 (+4; low 3 bits = monster count), item list head u16 (+5), script offset u16 (+7) |
| 0x1879 / 0x18BF / 0x1905 / 0x194B | per wall number (70): view type, has-shape, special (click) type, property flags |
| 0x1790 / 0x547E | per direction: block step s8; side of the target block facing the party |
| 0xFBC8 / 0xFBCA / 0xFBCC | level, party block, facing |
| 0xFBD0 / 0xFBD4+4·level / 0xFC04 | visited-levels mask; level flags u32; global flags u32 |
| 0x8784 / 0x8492 | RNG seed u32; clock u32 |
| 0x8A82 | 30 monsters x 0x1C |
| 0x5BA8 | timer table, 16 bytes an entry; entry 12 (0x5C68) is the door (interval 5) |

## 3. Random numbers, movement, doors, clicks (*harness*)

- RNG (1000:55b7): `s = s·0x15A4E35 + 1`; result `(s >> 16) & 0x7FFF`. Dice (182c:0458): each die
  `r = rand·pips / 0x7FFF + 1`, and `r -= pips` if `r > pips`.
- Step (1d20:009a) `(block + step[dir]) & 0x3FF`. Passable (1d20:0040): the target's facing side has wall flag 1, and
  the target has no monster. Move handlers 1acd:04f8 / 0529 / 05ba / 05ff; blocked 1acd:0008. Turns 1acd:056c / 0593
  run no script. Arrival (222e:0001): script flag 2 on the old block, then flag 1 on the new.
- Doors: open 222e:0154, close 222e:01d9 (not with a monster), toggle 0271, step 2414:03b4 (both faces; wall number
  +/- 1 until flag 0x10 = open or 0x20 = closed; flag 8 marks the door side), arm 055b, disable 05a4.
- Wall click (222e:0933 -> 0896): the block ahead, side `dir ^ 2`, handler by special type (table DS:0x5A18):
  1 button (toggle), 2 script, 3 wall+1 and script, 4 wall-1 and script, 6 stuck door are ported; 5 (force door) and
  10 (niche) are not.
- *hyp* the scheduler runs a timer when `due <= clock`, and one clock step is one BIOS tick.

## 4. Level scripts (*harness*; 222e:1da8, table DS:0x5A4D, 26 opcodes 0xFF..0xE6)

Runs when the block has a script offset and `flags & (((blockflags & 0xF8) >> 3) | 0xE0)`. Trigger flags: 1 enter,
2 leave, 4 item placed/removed, 8 item, 0x10 flying object, 0x20 (*hyp* monster), 0x40 wall click. Other bytes are
skipped. `b`/`to`/`from` = u16 block; `u8`, `u16` little-endian; sub-codes are the byte shown.

| Op | Operands | Effect |
|---|---|---|
| FF set wall | F7 b v / E9 b side v / ED dir | all sides / one side / party facing |
| FE toggle | EA b / F7 b a c | door toggle / swap walls a<->c |
| FD, FC | b | open, close door |
| FB monster | x unit b 6·u8 item1:u16 item2:u16 | create |
| FA teleport | E8 x to / F3 from to / F5 from to / F1 to | party / monsters / items and objects / (no source) |
| F9 take item | char b pos | from a party member to a block |
| F8 message | text NUL c1 c2 | |
| F7 set flag | EF n / F0 n / F3 monster n / E4 | level / global / monster bit / a byte at DS:0xFB76 |
| F6 sound | id b | b = 0: everywhere |
| F5 clear flag | EF n / F0 n | level / global |
| F4 damage | char amount | char 0xFF = all |
| F3 dice damage | char n sides bonus | a single character gets `n`, not the roll (the game's own behaviour) |
| F2 jump | target:u16 | offsets into the decompressed `.INF` |
| F1 end | (none) | |
| F0 return / EF call | / target:u16 | 10 levels |
| EE if | postfix tokens, EE, target:u16 | jumps when the value is 0 |
| ED delete items | mode [b] | FF = the item in hand (no b) |
| EC level | x level b dir | store this level, load the other, move there |
| EB experience | E2 amount:u16 | |
| EA item | proto:u16 b pos | |
| E9 launch | kind what x b dir sub | kind DF = spell |
| E8 rotate | F1 n / F5 n | party / flying objects on the script's block |
| E7 identify | b | |
| E6 special | n | |

`EE` tokens: values >= 0 are literals; FF `=`, FE `!=`, FD `<`, FC `<=`, FB `>`, FA `>=`, F9 and, F8 or;
F7 b (wall of side 0), F5 type b (item count), F3 b (flags & 1), F2 type:u16 b, F1 b (party here), F0 n (global flag),
EF n (level flag), ED (facing), E9 side b (wall), E7 what (item in hand), E0 (trigger flags), DD race, DC class mask,
DB n sides bonus (roll), DA (no member able).

Opcode vectors: at least 10 with an observable effect for each of the 26. 9 generated cases did not return from the
original within the instruction limit and were dropped (not investigated). > **Correction (round 8):** the `FA` monster-move facing was called stack garbage here. The caller pushes four
> words: the record, the square and the record's **quarter** (byte +4), which `18e6:0297` takes as the new facing when
> it is not -1. Ported so; the `vm` vectors were regenerated.

## 5. Level entry (65e5:0a7c)

*harness* (hashes, all 12 levels, fresh visit): maze into the block records, wall tables from the `.INF` records
(`65e5:01c8`; flags stored as `flags ^ 4`), the trailer list `{block, flags OR, script offset}`, the 30 monster records
with their hit-point rolls. *code* the wall tables are **not reset between levels**: records add to what is there.
The new game starts on level 1, block 490, facing north (1acd:1040).

## 6. Not traced

Character creation, experience and spell routines; launchers, thrown weapons, food, potions and scrolls; flying objects.

> **Correction (round 3):** monster turns, melee both ways, the timer scheduler and the clock rate were listed here; they
> are in section 11.

## 7. Not ported in level entry

The reload of a visited level is compared with the original since round 4 (section 12).

## 8. Items (*harness*; `items.ts`, `rules_oracle/items.py`)

Records: 14 bytes at DS:8DD0 (name unidentified, name, flags: 0x20 cursed / 0x40 identified, icon, type, position
0..3 or 8 = niche, block s16: -1 free, -2 quiver, two list links, level, value). A block's list head is the word at
+5 of its record; lists are circular. Types: 16 bytes at DS:A9F0 (+0 slot mask, +5 class usage). Harnessed: place
1bd2:01d0, remove 02b9, count 0385, identify 040e, place behind 0458, delete on block 04aa, copy 089e, destroy in hand
0106, inventory click 0ba0, hand click 0c8e, level link 65e5:0951, floor click 1acd:0644, niche 222e:06d0. The unit
vectors are synthetic. Hand click and niche redraw / recalculation calls are recorded, not executed.

Saved game (65e5:15b9, *code*): 6 x 243 character bytes (DS:F580), 0x40 bytes of party state (DS:FBC8), 500 item
records, 12 x 2040 level bytes, 3 bytes, 0x60 bytes of item types (DS:AD20). The remake takes characters and items only.

## 9. Objects over the walls (*harness*; `scene.ts`, `rules_oracle/scene.py`)

679a:1e18 walks 18 view cells in the order at DS:7278; per cell: column clip (679a:0097) from the walls ahead, then
decorations (1091), floor and niche items (0ad0), door (1411; four drawing kinds by level range). Compared: every draw
and clip call with its arguments on 96 synthetic views over all 12 levels, all tables randomised. A clip equal to the
one in force is ignored: the original re-applies it or not by an unset stack byte. Monsters (0d1b) are ported (below); flying
objects (19c4) and teleporters (1d20) are not.

Monsters (679a:0d1b, *harness*): cells below 15 whose block holds monsters; drawn by quarter in the order at DS:7001,
shrunk once per depth step (27a6:0ffa keeps rows and columns whose index is not 2 modulo 3), mirrored for negative
poses, pose 5/6 while attacking. The recolour of a flashing monster is compared as a call but drawn normally.

Decoration records (65e5:01c8, *harness*): the `.DAT` chain of 52-byte records is copied to DS:E06A, links renumbered,
and `wallShape` keeps the 1-based first slot. Where each picture is cut from (*code*, rendered): `DOOR.CPS` with the
rectangles at DS:6840 (leaf) / 68A0 (button) and button places at DS:6900, indexed by the door bytes at `.INF` +38;
decorations from the CPS named in the `.INF` with the rectangles after the `.DAT` records; floor items from `ITEML1` /
`ITEMS1` with the tables at DS:64F8 / 6534 / 65AC / 65B0 / 65B8.

## 10. Screen buttons (*code*)

Records of 0x3c bytes from DS:3A62: rectangle at +0x1e (x, y, w, h), far callback +0x30, argument +0x38. Used by the
remake for presses: 6-9 floor places, 10-13 portraits, 14-17 hands, 22-46 inventory slots, 49 close, 50-55 movement,
59 wall, 60-61 previous / next member. The original's dispatcher (which list is live on which screen, priority where
rectangles overlap) is not traced. The view is drawn at screen (0, 0).

## 11. Timers, monsters, melee (*harness* unless marked; `monsters.ts`, `combat.ts`, `rules_oracle/monsters.py`)

Unit vectors are synthetic worlds with every table the routines read replaced by random values. Compared: the data
segment below `FE00` and the calls with their arguments. A failed run of the original can write over code, so the
harness starts a new emulator after one. Routines the disassembly lists under segment 19c4 offsets `xxxx` are
`18e6:(xxxx + 0xde0)` and must be run with that code segment, or their near calls go astray.

### 11.1 Clock and scheduler

- **Clock** DS:8492 (u32): counted by the handler at 2d8f:0055 installed on interrupt 1Ch (BIOS tick, 18.2 Hz) while
  bit 1 of DS:849E is set. *code*. This settles the rate that was a hypothesis.
- **Timers**: 16 records of 16 bytes at DS:5BA8: far routine, interval u32, due u32, argument u16, type, active. Count
  at DS:5CA8. 2414:04e7 runs, in table order, each active record whose due time is **below** the clock, then sets due =
  clock + interval if it is still active; after the list, the level's script timer (18e6:1410).
- Records 2..5 run the monster groups (2414:05df -> 18e6:0cc8), 12 the doors (2414:03b4). The `.INF` pairs (picture
  slot, ticks) before the monster records set the intervals of records `2 + 2*slot` and the next; the second of each
  starts half an interval late (65e5, *code*).
- Not ported: records 0, 1, 6..11 (character timers), 13..15.
- Script timer (18e6:1410): mode byte DS:F51B: 1 = after its time, 2 = after its step count, 3 = after the step count
  or *before* its time (as compiled). It runs block 0's script with flags 0x20, and if no monster record is dead,
  removes the first one more than 3 squares away.

### 11.2 Monsters

Record (28 bytes, DS:8A82, 30): +0 type, +1 group, +2 block, +4 quarter (4 = centre), +5 direction, +6 step frame,
+8 mode, +9 wall-follow state, +0xa attack pose, +0xb countdown, +0xc / +0xe hit points maximum / now, +0x10 goal
block, +0x12 / +0x14 carried items, +0x16 flags, +0x18 delay, +0x19 special uses left.

A group's turn (18e6:0cc8), per living member: notice the party (within 3, ahead or adjacent); a hit one in a mode
above 0 turns to hunting; then by mode: 0 hunt (special attack, else strike, else approach, and strike again if its
type flag 8), 1-3 patrol, 5/6 follow a wall, 7 and 10 count down, 4, 8, 9 nothing. Noticing after a party step is
18e6:0150 (*code*).

Special attacks (18e6:0765) are harnessed as calls: spells, thrown items and the party-wide effects are not carried
out by the remake.

### 11.3 Melee on the party (18e6:10f3) and character damage (1de8:09b9)

A character is picked by the tables at DS:324B / 325B / 328B; each of the type's attacks rolls 1d20 against the type's
number less the armour class, damage from the type's dice. -10 hit points is death.

### 11.4 Damage and death of a monster (18e6:0fbe, 0ec3)

At 0 hit points: item +0x12 falls with half chance, item +0x14 always, onto the monster's block; experience is handed
out (routine not ported); the record leaves the map.

### 11.5 Party melee (1bd2:1001 -> 1de8:0763 -> 0359)

Only the two front members reach (-3 otherwise). The target is the monster ahead chosen by the table at DS:329B (a
large one first). To hit: 1d20 (+1 with each of two state bits) against a class-and-level number less the armour class,
strength bonus and, for item kinds 1-3, the item's value. Damage: the type's dice (a second set for large monsters)
plus strength plus item value. With no monster ahead, a wall of special 0xFF is advanced one step (-2). The hand is
then busy; the delay passed to the character timer is 0x12 ticks. The remake keeps that delay itself instead of
porting the timer (*hyp*). Launchers, thrown weapons, scrolls, potions and food are not ported.

Weakest coverage: of 300 attack vectors 60 reach an attack (the rest end in the gates) and 4 kill.

## 12. Round 4 (*harness* unless marked)

**Character timers** (`chars.ts`, `rules_oracle/chars.py`, vectors `chr-*`). Setter 05a4 / 05ed, firing 2414:07ca with the ten slot
codes (hands free again, number on the hand wiped, strength back, poison, paralysis), food 2414:0c82, monster shuffle 2414:0ce7,
party experience 1de8:0c2b and level gain 1de8:0c82. Negative codes hand over to the unported spell expiry (1ef3:0d78).

**Flying things** (`missiles.ts`, `rules_oracle/missiles.py`, `mis-fire|fly|update`). Launch 1bd2:07de, throw and shoot (thrown
weapons; bows and slings take ammunition from hands, quiver or belt), flight 2414:0285, the per-tick update 2414:0d63, hits on
monsters and on the party. Items in flight are not drawn.

> **Correction (round 5):** `advance` (2414:003e) treats a spell's record differently from an item's: it stops at any face
> without wall flag 1 and counts `+0xd` down only when it is not 0xFF. Items and missiles are now drawn (section 13).

**Potions, food, saving throws** (`use.ts`, `mis-drink|eat|status`). Potion 1bd2:0d2d, eating 1acd:07e0 (the plate, button 47),
save 1d1c:059b over the tables at 1a72:0006, status 1de8:101a. The race byte is compared after doubling, so only one of the three
compared values can match: kept as compiled. (Scrolls, wands and spells: section 13.)

**Level revisit** (`level.ts` `storeLevel` / `restoreLevel`, `rules_oracle/revisit.py`, 8 vectors). 65e5:0fd1 keeps the walls (packed
by the game's own compressor) and the 30 monster records, 65e5:109d restores them and counts every record, empty ones too, into
the flags byte of the block it names. Trigger flags come from the fresh load. The port equals this; the engine uses it.

**Screen** (*code*). Compass 679a:1ede: three parts from the DECORATE page, x/y at DS:728a / 7290, row DS:65c3, height DS:65c0,
column 24 x facing. Attack pose (monster byte 0x0a) and hit flash (byte 0x16 bit 2) are shown for 8 and 4 ticks. The flash colour,
the damage and hit marks on the panels and the food bar are the remake's own drawing.

**Floor presses** (*code*, correction). 1acd:0644: the two places ahead exist only when the face of the square ahead has wall flag
1, 2 or 8. Rounds 2 and 3 tested `passable()` of the wrong square as a boolean (it returns 0xFFFF when blocked), so the condition
was always true.


## 13. Round 5

**Spells** (*harness*; `spells.ts`, `rules_oracle/spells.py`, vectors `spl-*`, 1,840 synthetic cases). Unit 1ef3: casting
2676 (the hand/free-hand gate, scroll or wand consumption, the memorised list's shift), the target choice 08cf, scrolls 28ed and
wands 1bd2:0ee8, the routine of each of the 48 spell records (19 bytes from DS:1344: name, target flags, cast, impact and end
routines, sound), the missile launcher 097b over DS:56E7 (also the monsters' spell attacks), the twelve impact routines,
effect ends 0d78, armour class 1de8:0d5e and stoneskin 18a2. Compared: the data segment below `FE00`, the calls both sides
name (sounds, redraws, scripts, wall hits, deaths) and the timer requests. Drawing and messages are not compared.
As compiled, kept: a missile that may not strike monsters in its block goes on to the party test; a burst spell reaching the
quarter table goes on to the two places in front; cone of cold leaves its redraw flag to the caller's DI when nothing is
there; the petrifying beam starts its search one place up. Spells with empty routines (stinking cloud, cloudkill,
protection from lightning) do nothing in the original too.

**Buttons** (*code*; `__tests__/buttons.test.ts`). The static records at DS:3A62 carry id, key (+6), mouse flags (+0x0E:
0x1000 one button, 0x1100 both) and the far callback. The test reads each callback out of the executable and checks that a
press on that record's rectangle ends in the matching command: faces (1acd:0034), hands (0415), floor (0644), thrown item
on the upper view (0494, new), wall (122e:0933), inventory slots (01c0), close (01e3), plate (08d1), neighbours (008c, 00eb),
spell level tabs (1ef3:25bd), spell lines (2929), book close (2541), spell target (08cf). Still not traced: which list is live
on which screen and the order in which overlapping rectangles are tried (the remake's choice: a held item is thrown before
the wall is clicked). Not ported: name swap (264), the second inventory page (018e), camp (2102:0020).

> **Superseded (round 8): the live lists and their order are traced** (*code*; `__tests__/clicks.test.ts` reads the
> lists from the executable). A list is an array of far pointers to the static records, chained by `1cf7:0028..0211`:
> play screen DS:0x506A (38 entries), inventory page DS:0x51D2 (47), member's numbers DS:0x53C6 (32), a second set for
> the keyboard mode at DS:0x5102 / 52DA / 528E, and short lists at DS:0x5446 / 5462. The dispatcher `26a5:00bd` walks
> the chain and stops at the first record whose routine returns nonzero. Record 59 (the wall ahead) heads the three
> main lists: it wins over the floor places and the throw where it takes the press, which it does only for a special
> wall with the pointer on its picture (`222e:0055`, **harness**: `decorationHit` in `rules.ts`, `rules_oracle/deco.py`,
> 600 made-up cases, null control). The inventory lists keep camp, floor, movement and throw and drop the other
> members; the numbers list drops the item slots. The record-to-routine table is unchanged.

**Things in flight** (*harness*; `scene.ts`, 679a:19c4, in the `scene` vectors). One object to a quarter, the last record
wins; item pictures come from the item shapes or, seen end on, from the twelve shapes of `THROWN` (cut by the small items'
rectangles, 6513:0270); bursts are centred in the cell.

**Damage and hand marks** (*code*; `draw.ts`). 2547:0af8 and 0642: the splash shapes are cut from `THROWN` (128,144 40x24 on
a face, 128,168 40x16 on a hand), the number or the executable's own word sits on it, and a blow that could not be made (-3,
-4) gets a plain box. The text font and the box's bevel are the remake's. The monsters' hit flash is still the remake's
wash: the original passes a recolour table to the graphics driver, which is not traced.

**In the engine** (*code*): right click on a book or holy symbol opens the memorised spells at the original's buttons; scrolls
and wands cast from the hand; monsters cast; effects expire; armour class is recomputed after equipment moves. Spell messages
are still the remake's words. Nothing memorises spells until there is a camp, so a party has only what its saved game holds.

## 14. Round 6: camp, messages, creation, force door (*harness* unless marked)

**Camp** (`camp.ts`, `rules_oracle/camp.py`, vectors `camp-{name,who,window,scribe,rest}`): item names
(1bd2:05b5), who may memorise / pray / scribe (62a9:0416), the memorise window (62a9:097a / 00dd / 025d), scribing
(62a9:1691) and resting (6b9b:0000).

- Resting gives one spell a step; a spell of level n needs n-1 further steps. An hour is 6 steps and adds 0x7ff8 to
  the clock. A poisoned member loses 10 an hour. Every 8 hours: 1 hit point, the paladin's healing returns. A
  starving member (food 0) loses 1 every 24 hours. Healers use healing spells themselves when the player agrees.
- The ring test that would take food while camping (`< 0`) can never pass: camping costs no food.
- Monsters nearby stop the rest (code and harness); the engine's camp is closed then.

**Character creation** (`create.ts`, `rules_oracle/chargen.py`, synthetic tables). The two menu limits are *code*, not harnessed: classes offered = race mask
(DS:6081), paladin withheld beside an evil member; alignments = class mask (DS:6099), evil withheld beside a paladin.
The roll is four d6 without the lowest, plus race adjustment, clamped to the class and race limits; a fighter type with
strength 18 gets a percentile. Hit points are 1a72:01ae. Starting gear (6000:26c6), the mages' book `0x26c`
(6000:280d), current = maximum (6000:284a, *code*). The screens and the editor are § 18.

**Force door** (222e:0325, special type 5): the strongest member who is up rolls 1d20 against the table at DS:59B0
by strength. As compiled, the comparison of two members adds the standing best's percentile to both. Special type 6
(a door with no button) stays shut and says so.

**Messages and font** (*code*): the far message list at image 0x20030, data-segment formats read at run time, game
font `FONT6.FNT` with its drop shadow (182c:0898). A struck monster is drawn all colour 15 (679a:0fec).

**Name swap** (1acd:02a8, *code*): press one name, then another; the records change places and the second stands
highlighted. The second side of the inventory page was the
remake's layout until round 20 (§ 25).

## 15. Round 7: resting in time, meetings, message window

**Message window** (*code*: window table entry 7 at DS:00AF): x 8, y 179, 272 x 18: three lines of 6, 45 characters.

**Rest** (*harness* for the steps, *code* for the pace): the routine shows the hour count and waits 10 frames at each
hour (2a16:000b), and asks the keyboard at every step (2aad:038e). It runs no monster turns: a monster stops a rest
only by being near when the routine looks, so one that was not there at the start cannot appear later.

**Meetings** (`meetings.ts`, `rules_oracle/meetings.py`, 480 vectors on made-up parties, templates and answers, two
null controls): script E6 numbers 0..7 (69a0:0924, 0b58, 0eb9, 0f77, 102c, 1087, 10a6, 119e), with the offer to join
(0828), the full party (067b), the joining (070e), the dead and the bones (0bbe, 0c9d, 0dbb), giving and taking items
(08d2, 1d1c:01ca) and dismissal (1d1c:035a). Character templates are 0xf3-byte records at DS:7298; their portrait
numbers are -1..-9 and the faces stand along the foot of OUTTAKE.CPS (y 160). Figures: cells at DS:7B2B, anchored at
their middle and foot in the 3D view (69a0:00a1, *code*); the lower screen is cleared for the words (69a0:021c).
Texts are TEXT.DAT's (word offsets, then strings). Three of 483 generated runs did not return from the original and
were left out. The remake starts a meeting when the script that called for it has run out (the original runs it in the
middle of the script). Numbers 8 and 9 are not ported; 10 is silent.

> **Round 8** (*code*): 8 (`69a0:1204`, through a portal) draws pictures, plays sounds and writes nothing that lasts,
> so the remake does nothing for it, as for 10. 9 (`69a0:17c8`, level 12, block 540) is the last scene: it ends by
> calling the ending `69a0:160a`, which the death of the monster of type 0x15 also calls, and leaves the program. The
> remake shows the ending's story text and takes no further command (`EotbState.won`). The pictures are not drawn.
> With all twelve special quests done the original goes on to a contest screen with a password; that screen is left
> out, and the password is neither worked out nor shown.

## 16. The bot (`remake/longplay.ts`)

Ordinary commands only, map read for path finding, save and load after a death, no typed answers. From a new game
(seeds 1-3, about 200,000 commands each) it never left level 1 (at most 159 squares): no error and no unported call
on the way after the empty pick-up message was fixed. With `--warp N` (a party put on level N at level 1's start
square, so often in rock or beside nothing: a shortcut for finding faults, not play) levels 2-12 showed two unported
calls, both on level 9: `object.spell` (a monster's spell striking an object in flight) and `item.break`.

The long-play bot wanders; it does not work out what a level asks for. Round 8 added a second tool for that.

## 17. The route finder (`remake/solver.ts`), round 8

Best-first search over saved games. Every move is a player's (walk, turn, click with an empty hand or holding an item,
use a niche, set something down ahead, pick up, strike, rest), tried from a saved state, so a winning chain is a
playthrough; it is played again from a new game to check (`__tests__/solver.test.ts`). The party it makes is fighter,
thief, cleric, mage. It reads the maze and scripts to choose what is worth trying and changes neither; no typed answers.
`npx tsx tools/eotb/remake/solver.ts [--to L] [--nodes N] [--seconds N] [--chains FILE] [--hop] [--trace]`.

* **Level 1: solved.** About 1,000-1,500 tries give a chain of 10-11 actions down the stairs; no error and no unported
  call. The engine was not at fault. What the bot lacked: walls that shut behind the party unless another square was
  stepped on first, doors opened by switches elsewhere, weights laid on plates, an item taken into and out of a niche,
  and waiting for a moving door (the game has one door timer and drops a request for a second door).
* **Level 2: solved** (round 9), by the search plus hand-picked steps; 30 actions from the stairs down to the stairs to
  level 3, replayed from a new game. It takes keys, the thief's picks, niches, a thrown item, a plate and teleports;
  the squares are not written down here. Nothing typed, no warp. The route is kept outside the
  repository (`build/eotb-remake/route.json`; `solver.test.ts` replays it when present).
* **What the bot lacked:** keys told apart by their value; trying picks again after a miss; throwing at a plate; a pit
  that is shut is a floor (it stopped every walk there). The engine was not at fault on the way.
* **Level 3: the way on not found** (378 squares within reach over the search). Its first exit found falls to a sealed
  9-square room of level 4 (arrival `957`) with nothing to do in it, which the search now can be told to refuse
  (`descend`'s `avoid`). Levels 4-12 proper have not been reached.
* **Clicks against the original** (*harness*, `222e:0933` on the engine's own states, the user's data, nothing
  committed; the items routines real on both sides): every clickable or scripted face within reach at eight states of
  level 2 and at states of levels 3 and 4, with empty hands and with each sort of item carried: 4,926 clicks, 595
  changing the maze or the hand, no difference after one fix (the mouse cursor's globals `8156..815b` and the icon call
  aside). With the port given an empty hand against the original's item, 61 differ. **The fix:** the niche is type 10
  of the wall click's own handlers, so it runs with the click's flags set and they are cleared behind it; the engine
  called it directly (`engine.ts` `wall.special10`).
* **Scripts against the original** (*harness*, round 8): every scripted block of levels 1-3 under trigger flags 1, 2, 4,
  8 and 0x40, 1,075 runs of `222e:1da8`: no difference.

* **Round 12:** the search now keeps what it has seen and what it has still to try between runs (`--memory FILE`, in
  `build/`; `--avoid L:SQUARE`). Level 3: a further wall-click comparison on seven states from it (*harness*), 1,396
  clicks, 140 changing the maze or the hand, no difference; with the port's hand emptied 27 differ. The search saw 402
  squares and no way down; a resumed run of 37,656 further tries added none, so what is missing is a kind of action the
  search does not try, not more of the same (*hypothesis*: it only picks up item types a script asks to see in the hand).

* **Round 14:** listing level 3's scripted squares and clickable walls never set off showed a fault in the solver, not
  the engine: it looked for stairs and teleports by scanning the bytes after a square's script, so short scripts took on
  the next square's (it now counts an instruction only if the script can reach it). With that, and a thing a script asks
  for counting as progress once carried, the search reaches level 4 by a second way down, into a second sealed 9-square
  room (arrival `787`; no click changes anything there, in `EOB.EXE` too). With both arrivals refused, 413 squares and no
  other way down in one 9-minute run. Compared along the new route (*harness*): 3,184 wall clicks and 1,674 script runs
  (triggers 1, 2, 4, 8, 0x10, 0x40) on its states, no difference.

## 18. Round 10: the creation screens (*harness* unless marked)

`create-draw.ts` ports the screens of unit 6000 as lists of the game's own drawing calls (page copy 29f3:000e, shape
2a29:000f, text 182c:0898 and [80ca], fill 182c:04c4). `rules_oracle/create_screen.py` runs the program with those
recorded, on made-up tables, words and members; `create-draw.test.ts` requires the same calls in the same order and the
same member bytes: buttons 0128 / 037a, box frame 0504, box name 05ba, sheet 065b, stars 1224, prompts 1071 / 10f6,
11ba, the three lists (1f66, 207a, 2238 with 24ef:0154), the face row 0a5e / 0d5b and the editor 1add / 135d.

- Pages: 0 is CHARGEN.CPS, 2 is CHARGENB.CPS with a copy of the empty panel (cells 18..38, lines 64..192) in its
  corner; faces are on CHARGENA. A button's frames and labels are CHARGENB rectangles of the tables at 3080 / 3084 /
  306b (segments of the load image, outside the data segment; 42 press boxes, 16 source rectangles, 17 buttons).
- Text is the 8x8 font (FONT8), the name under a box the 6x6 one (*code*).
- Editor: + and - by press or key; strength above 18 goes into the percentile; hit points are kept between
  1a72:03a4 and 02b3 (the fewest and the most the dice allow), and a new constitution moves them there.
- Order (*code*, 28f9 / 23ec / 0ddc / 0ee5): a box is chosen; race, class, alignment; the roll; a face; the sheet with
  REROLL, MODIFY, FACES, KEEP; the name. A filled box shows its sheet with DELETE and OK. PLAY when all four are full.

Not the game's, or not compared: the mark that shows where the keys stand, the timing of the stars, the saved-party
line, Esc as a step back, the name's cursor and which characters the name takes; the lists' polling (24ef:0274) and
the press routine (26a5) are not ported, and pixels are not compared with a running game.


## 19. Round 11: the camp's windows and the page's bars (*harness* unless marked)

Port `tools/eotb/camp-draw.ts`, vectors `rules_oracle/camp_screen.py` (synthetic tables, words and members), test
`__tests__/camp-draw.test.ts` (call for call, with a null control). The routines are compared as lists of the game's
own drawing calls; pixels are not compared with the running game.

| Routine | What it draws |
|---|---|
| `62a9:1153` / `1551` | a menu's window from the record at `DS:628C + 5n` (title, window, first button, count, title colour); buttons from segment `308E`, nine bytes each |
| `1d1c:0c21` / `182c:09d5` | the two frames of a window or button: top and right in one colour, left and bottom in the other |
| `62a9:13f7`, `243a` | a message in window 11; yes or no (up to the first press) |
| `62a9:097a`, `0881` | memorising and praying: level buttons, the spell lines at `y = 50 + 9i`, what remains |
| `62a9:1691` | the scrolls that may be copied (up to the first press) |
| `62a9:0416` | the member choice: the names of those who cannot are covered; with one able member no window is shown |
| `2547:028c`, `033f`, `04a0` | the character page's bar, hit points and food bar (food colour changes under 33 and under 20) |

The colours are set by `6513:0937`; VGA: face `0x84`, light `0x82`, dark `0x87` (*code*). Camp text is FONT8, the
character page FONT6 (*code*, seen to fit the pictures).

Not from the game: the names of those who cannot are drawn in dark blue (the game covers them with a shape from a
picture page that was not traced), the key mark on a member's box, and the hours' line during a rest.

### 19.1 Preferences and Game Options (round 13; menus *harness* as drawing, actions *code*)

`62a9:1acd` names each menu as it shows it: `Camp:` (message 56), `Game Options:` (58), `Preferences:` (57).
* **Preferences:** four lines written over messages 17-20 with ON (21) or OFF (22): tunes `DS:80E8`, sounds `80E6`,
  bar graphs `F43C`, mouse `814A == 0` (switched only when `8148`, a mouse found). Bar graphs turn the hit points into
  bars on the play screen and the character page (`2547:033f`, *harness*). The remake has no sound, so the first two
  only keep their setting.
* **Game Options:** load (asks, message 55), save (asks, 54; then 14 saved or 15 failed; 16 a failed load), drop a
  character (refused with message 45 for fewer than five; the drop itself is *harness*, `rules_oracle/drop.py`: the
  things fall on the party's square, then the sixth or fifth member takes the place), quit (asks, 46). The game keeps one
  save; here it is the shell's slot `eob save`. A page cannot exit, so quitting says to use New game. No protection
  question stands on these paths.
* Leaving the camp with spells still to be learnt says so (message 44, `62a9:20db`).

## 20. Levels 4 to 12 by debug warp (round 15)

A fault hunt, not a route: each level was entered by a **debug warp** at the squares other levels' scripts send a party
to (55 arrivals), not reached by play. `remake/longplay.ts` walked and fought for 9 s an arrival, mostly with a party
kept alive; many arrivals are small places it does not get out of, so much of these levels was not walked.

- One gap: script command FB, create a monster (18e6:1505 with 18e6:131d), was never ported. Now `createMonster`
  (`level.ts`): none on a square that holds one, else the first record without hit points; *harness*, 80 synthetic cases.
- A save taken during the walks, loaded twice and run on, stayed equal to itself and to the game it was taken from.
- Wall clicks on states of each level: 15,663 cases equal the program. Script runs (every scripted square, triggers
  1, 2, 4, 8, 10h, 40h): 7,872 cases, 7,822 equal the program. The other 50 are stairs run with the level load stubbed
  out, which leaves the old maze in place so the move repeats without end in both; with the load the port returns.
  Those 50 are therefore not compared.
- Special attacks: the program's table handles monster kinds 4, 14, 15, 16, 17 and 21, as the port does.

## 21. Sound (round 16)

**Driver** (`sound/adl-driver.ts`; *harness*). The first code segment: init `3f77`, loader's fix-up `3fa` (adds the
load address to the 150 program and 150 instrument offsets of the data), play `400c` (a 16-entry queue), parameter read
and write `3ca` / `3b0`, timer interrupt `3e66` at PIT divisor 555h (874 Hz; every 12th interrupt one step: queue, ten
channels, the wait counter), 74 script commands, three per-step effects (vibrato, slide, level wave). Port writes and
the driver's memory equal the program's on 40 made-up programs (113,851 writes) and on all 118 sounds of `ADLIB.DAT`
(21,414 writes, 6,000 interrupts each); committed are the made-up data and hashes. Null controls (note table, operator
slot table) fail. Two things the program does that the port keeps: a key released at a set count leaves its register
byte where the count was, which the next test then reads; a program started by another skips the queue's two special
cases. Two made-up inputs the program itself does not survive (a slide to frequency zero, a stop with the count not
zero) are not in the vectors and do not occur in the played sounds.

**Synthesiser** (`sound/opl2.ts`; *our model*). YM3812 from its published description; attack curve, feedback averaging,
modulation depth, noise, rhythm phase mix and output scale are our choices. Tested on hand-worked cases only, never
against a chip or another emulator.

**Playback** (`sound/render.ts`, `remake/sound.ts`; *code*). One clip per program (97 with sound, 4 numbers silent).
A sound takes each voice it uses unless the holder ranks higher; a clip with no voice left stops. Distance is a gain of
0.75 dB per step of the level the driver would add. A clip cannot lose one voice and keep the rest, or restart a
program's loop as the driver would, and sounds that never end stop at 12 s. The camp's "Sounds" switch (DS:80E6) stops
requests. "Music" (DS:80E8) has nothing to switch: no in-game music was found.

**The main loop's part** (*code*, file `0xE3A0`-`0xE43D`): every pass ends with `177d:00f3(0)`, a request for sound 0 at
the party's square. It makes no sound itself but lets out the one stored last, so a sound by distance is heard at the end
of the pass that asked for it, not one request late (`EotbMixer.flush`). Just before it, on levels 1 to 3, sound `1Eh` is
asked for at the party's block + roll(1, 12, -1) whenever the clock passes `fc5a`, which is then set to the clock +
18 x roll(1, 10, 3). Not in the remake yet (`eotb1-remake-ambient`): it draws on the game's own generator.

## 22. The main loop and the host-call census (round 17)

The loop is file `0xE39E`-`0xE43D`. Before the first pass (`0xE35A`) the clock of the first background sound is rolled
(DS:FC5A). Each pass:

| Step | Call | Engine |
|------|------|--------|
| input | near `0xE33C` -> `0xE26D`: nine key commands (steps, turns, a hand, and shortcuts at `0xDDB7` / `0xE076`) | the player's commands; the two shortcuts are not matched to the remake's presses (code) |
| timers, then the script timer | 2414:04e7 -> 18e6:1410 | `runTimers`, `scriptTimer` (harness) |
| view redraw if DS:DF4C | 3116:005c | the view, drawn by the host |
| background sound | `0xE3BE` | `loop.ts` `ambientSound` (harness) |
| let a stored sound out | 277d:00f3(0) | the player's `flush` |
| turning of undead | 1d1c:0a43 | `loop.ts` `turnUndead` (harness) |

- **Background sound** (*harness*): levels 1 to 3; when DS:FC5A is behind the clock it is set 18 x (1d10+3) ticks on and
  sound 1Eh is asked for at the block `party + 1d12 - 1`.
- **Turning** (*harness*): levels 2 and 7, a monster on the block ahead, a member who is present, above 0 hit points,
  not held, a cleric or paladin (two levels less) holding a holy symbol in a hand. One d20 per pass against the row of
  DS:3618 by the monster's kind and the level (to 14): -1 destroys (100 damage), a die at or above the number sends it
  away. Each monster is tried once (flag 0x10). The original passes many times in a tick and the die is cast on each;
  the engine passes once a tick, so the generator does not run in step with the original there.

### Host calls

Every name a port asks its host for is now answered or listed as drawing only; `__tests__/host-calls.test.ts` checks it.
The census found calls the engine dropped that carry rules:

| Call | Routine | Was lost |
|------|---------|----------|
| `2414:0d63` | things in flight, after the party's step | they moved only on their own timer |
| `wall.hit` | 222e:0896, the wall click | thrown things and spells never worked a switch or button |
| `level.leave` | 65e5:19f7 (*harness*) | a level was stored with poses and a half-open door; items in flight were lost |
| `timer.drop` | 2414:0c2d (*harness*) | a cured character's clocks stayed |
| `char.unhide` | 1ef3:12a1 (code) | invisibility outlasted an attack |
| `party.check` | 1de8:093b (code) | a fallen party played on; now the game ends with the program's line |
| `text.show` with a fixed string | 2de7:060a | one monster's announcement |
| `spell.flash` | 1ef3:06e7 (code) | one state bit |

Left to drawing or the machine, judged from the code and not compared: `text.open` / `text.close`, `print.color`,
`char.page`, `char.flash`, `food.redraw`, `spell.cone`, `spell.impact`, `screen.*`, `2aad:0480` (input). The wall
table's types 7 to 9 have null handlers in the program and no level uses them.


## 23. Round 18: the new wiring in play

- `__tests__/wiring.test.ts` and `loop.test.ts` run each newly answered host call in a game; with the engine's branch
  taken out, that call's test fails (tried for all six).
- Seen in the browser from prepared saves: the camp's Sounds switch stops the requests and brings them back; a thing
  thrown at a wall switch moves it; a fallen party gets the program's words in a box over the picture (the box's layout
  is the remake's), from which a new game or a saved one goes on.
- After a game over the shell stops autosaving (`Engine.over`), so the last autosave from before it stays.

## 24. Round 19: what stopped the finder below level 3 (no route is written here)

- The steps on level 3 that the way on needs were done by hand in the engine and in `EOB.EXE` (222e:0933) on the same
  states, item and experience routines live: every byte the click changes agrees, apart from the two the harness's own
  set-up makes. No fault of the port was found there.
- The finder's faults: it counted several identical things a script asks for as one, so gathering them scored nothing;
  it rested once per walk only. Both are changed in `solver.ts`. Its party is also weak by then; the hand-run steps
  were done with hit points topped up, which a player cannot do.
- Level 4's maze-changing scripts agree with the original in 276 runs on varied states. The way down there has not been
  walked; a bounded walk through the engine's commands (220,000 states) did not find it.
  **Correction (round 20):** that walk dropped every state that had changed level, so a way down it found was thrown
  away. See § 26.
- To overlay the port's data segment on the oracle's, poke only the bytes the game changed (the load image holds the
  relocated far pointers) and set the script pointer at DS:8DCA.

## 25. Round 20: the second side of the character page, the pointer

**Second side** (*harness*, `camp_screen.py` unit `info`, 60 made-up members; `camp-draw.ts` `infoPage`): the stretch
at file 0x189C5-0x18D28 of the page routine (the character's far pointer at [bp-4]; DS:FB44 = 1 takes the items
side instead). Three fills (tables DS:5D39 / 5D3F / 5D42 / 5D48) erase the picture's pack in the panel colour DS:FB7B
(set at start-up, B4h in VGA), then class (DS:11DD), alignment (1240), race (11AD), six ability labels (1195) and
values (strength 18 with its percentage, 100 written `00`: 1a72:0468), armour class, and for each class of the
combination (DS:35D4) its name (1219), experience ending at x 0xF7 and level at 0x11E, three pixels a digit each
side. Hit points and the food bar are the same as on the items side.

**Pointer** (*code*): 17a9:010c. The shape table at DS:DDE4 is cut from `ITEMICN` in 16 x 16 cells; with nothing in
hand the pointer is cell 0 (an arrow) held at its corner, with an item its icon held at (8, 8). Not ported: the
other colours of an item found magical (flag 0x80 of the record with DS:FBD2 bit 0). The remake draws it where a
mouse is over the picture; by touch the item in hand stays in the message bar.

## 26. Round 20: the way down from level 4 (no route is written here)

- A walk over the engine's commands that keeps level changes finds it at once. No fault of the engine or of the port
  was found: the answer plays from the arrival state with the whole party standing, and every one of its movement and
  click calls (1acd:04f8 and following, 222e:0933) on the same states, scripts and host calls live, changes the same
  bytes in `EOB.EXE`; the last one reaches the same level store and load with the same arrival square and facing.
- The arrival state itself still comes from level 3 with hit points topped up (§ 24).
- In the harness a movement that draws text needs a `retf` behind the far pointers at DS:8052, 80CA, 806A and 8062,
  and waits for the timer after a level load: stop at 65e5:0a7c.

## 27. Round 21: the walk in the route finder, level 5 on (no route is written here)

- `solver.ts` `walk`: breadth-first over the walls, flags and place, each step taken facing any way; a state that has
  left the level is an outcome with its path, and an action that rolled dice is repeated with other rolls (`follow`
  sets the same roll, which a player only gets by trying again). Monsters are taken out, with their count on each
  square; a path counts only when played.
- Two faults of the walk itself were found on the way: it left the monster count on the squares (blocking them), and it
  saw one outcome of each roll. Both have this shape: the walk reported "nothing more" for its own reason.
- Level 5 has a way on that needs a thing carried and used. Its 42 movement and click actions equal `EOB.EXE` on the
  same states (the item going onto the pointer is the harness's stub; the last reaches the same level store and load,
  arrival square and facing). Played with monsters taken out and hit points topped up, not as a player would.
- The level it arrives on begins in a closed room that the walk exhausts at once and `descend` did not leave in 45 s.


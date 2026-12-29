# Eye of the Beholder II (DOS): rules read from `START.EXE`

Addresses: `0x.....` = place in the loaded image as `tools/eotb/rules_oracle/exe.py` lays it out; `DS:....` = data
segment offset. Port: `tools/eotb2/remake/{rules,level}.ts`; vectors: `tools/eotb2/rules_oracle/` (made-up state
only); tests: `tools/eotb2/__tests__/`. No ScummVM source was used.

## 1. Profile (what differs from the first game)

| Thing | EOB1 | EOB2 |
|-------|------|------|
| level block | 9 bytes at DS:B894 | 10 bytes at DS:A360, flags u16 |
| position, facing | DS:FBCA, FBCC | DS:6DD2, 6DD4 |
| seed, dice divisor | DS:8784, 0x7FFF | DS:6962, 0x8000 |
| wall tables | 70 walls | 80 walls: view type DS:2178, decoration 21C8, special 2218, flags 2268 |
| side met by a step | table | facing xor 2 |

## 2. Movement (harness)

- Passability `0x1E2D1`: the wall's flag 1 and no monster. Wall **0x4A**, asked from the party's own square: if the
  square ahead is one of the five entries (6 bytes each) at DS:9346, `0x243FC` empties its four walls and the entry,
  and the square counts as wall 0. The entries are the party's walls of force: the routine behind `0x243FC` builds
  one on an empty square ahead (code; that routine is not ported, so the list stays empty in the remake).
- Entering a square `0x24F36`: leave script, footfall text every fourth step (DS:5A28), enter script; then a square
  whose first wall is 0x1A loses all four walls.
- A step sets DS:DF2C; turns set DS:DF24, DF2C and D0AA.

## 3. Doors (harness) and the wall ahead

- Three doors can move at once: 3-byte slots (square, direction) at DS:929C. `0x250C9` starts one (with no slot left
  the door jumps to its end); `0x27F68` is the timer's step; `0x252F9` closes unless a monster **or the party** is on
  the square; `0x25326` toggles. The first game has one door at a time.
- Click `0x259E1` -> `0x25941`: handlers by special type at DS:5A75. Ported: 1 (door button), 2-4 and 8 (switches), 6
  (stuck door), 7 and 9 (script), 5 (forcing, 2026-12-26) and 10 (niche, section 11).
- Forcing `0x253DC`: of the members who can act, the one with the highest first strength number tries (as compiled,
  the newcomer's is taken with the standing one's second number); strength counts up to 18; the door opens when
  `roll(1,20)` does not pass the number for that strength in the table at DS:5A2D. 250 made-up cases equal
  (`rules.py`, operation `force`).

## 4. Level entry

See `data-structure.md` § "What the program's loader reads". A new game is level 4, sub-level 0, square 0xAB (11,5),
facing south (`0x1CBA6`, code).

## 5. View and screen

- Wall tile map: compositor at unit 6000 offset 0x4BA, equal to `tools/eotb/renderer.ts` with "wall flags bit 8 is a
  door" (`tools/eotb/view_oracle/walls.py`, `walls2` vectors, earlier round).
- The program's button records are at DS:39B8, 0x3C bytes each; 50-55 (step and turn) and 59 (view) have the
  rectangles of the first game's and lie on the arrows of `PLAYFLD.CPS` (seen in the browser).

## 6. Level scripts (harness)

- Run loop `0x27AA9`: opcodes 0xFF..0xE2, handler table DS:5AB1; other bytes are skipped. A square's script runs
  when the trigger flag is in `(flags >> 3) | 0xE0`. Offsets (square list, jumps, calls) are relative to the script
  data: the part of the `.INF` behind the 30 monsters (14 bytes each, after the slot/ticks pairs) up to the square list
  (`level.ts` `scriptData`, equal to the loader's copy on every level).
- Conditions (0xEE) are postfix up to 0xEE. A literal number is 0xD2 and a word; bytes that name no term push nothing.
- Messages are text number n of a string table; the script data's first word is the table's offset.
- Level change (0xEC 0xE5): level, sub-level, square, facing. Sub-levels of one `.INF` differ in maze, wall set, door
  entries and wall records; script data and square list are shared.
- Ported and compared: walls, doors, teleporting the party, flags, turning, sound, jump / call / return / end,
  conditions on walls, squares, flags, facing, trigger, answer and dice, messages, level change.
- Monsters (§17): the two monster conditions (count on a square; how many of a type are left), create, move and mark.
- Stepped over and reported (they act only on what the remake lacks): things thrown or cast; pictures.
- The script ends and says why (never guessed): a kind of 0xE6 or 0xE2 the port does not know.

> **Correction:** the condition 0xF1 0xF5 was listed as "who stands on a square". It counts the members who carry an
> item of a type and value (two words, 0xFFFF = any; `0x1EDFC`).

Coverage: 763 made-up scripts equal (37 more did not return in the harness). Of the user's scripted squares, run once
each from a fresh entry with trigger-matching flags, two made-up members and the first answer to every question: 983
leave the same walls, flags, party, items and members as the program, 46 stop at something not ported (24 special
scenes, 22 monsters), none differ, and 18 did not return in the harness and are not compared. Most of those that first
did not return were waiting on one of the two clocks (0x667C, the wait instruction; 0x6684, the special scene), which
the harness now advances inside the two waiting routines; what keeps the last 18 has not been looked into beyond the
run loop.

## 7. Door timer

Timer 12 of the program's table (DS:5BFC, 16 bytes each) calls `0x27F68` every 5 clock ticks.

## 8. Doors, decorations and the compass in the view (harness, draw calls)

Object pass: main loop `0x61E44` (cell order DS:0711), column clip `0x6009C`, decorations `0x612E4`, doors `0x6166A`
with the doorway rows `0x602A2`, wall of force (wall 0x4A) `0x61D2A`; compass `0x61F7A`. Ported in
`tools/eotb2/scene.ts`.

- Doors: a wall number's door type (DS:0620) and the cell's depth pick the leaf and button (`type * 3 + 2 - depth`).
  Kind 0 draws one leaf that rises, kind 1 a fixed picture and a rising leaf, kind 2 two halves that part (DS:9366,
  from the level's header). A button is drawn when the wall's decoration byte is 0xFF.
- Pictures: the header's two door entries (65 bytes each: tag, picture page, type, kind, no-button flag, three leaf
  rectangles, two button rectangles with their places) `0x69D15`; decorations from the `.DEC` tables (u16 count, 52-byte
  records chained by byte 10, u16 count, rectangles of four words) `0x69AB8`; wall of force and compass from
  DECORATE.CPS `0x69047`.
- Clicks: a door button is its picture widened by 4 on each side (`0x25568`), a decoration its picture widened by 3
  (`0x24FC8`, only for flags 0x40), a doorway without a button 40..136 x 16..88 (`0x258CD`).

Compared: 200 made-up views and their compass call for call, 100 made-up click tables, the start-up cuts, and 960
views of the user's sixteen levels (first sub-level) facing a door or decoration (2,305 shapes), by hash. Pixels are
not compared with the running game.

## 9. Not established

The storing of a level that is left (the remake keeps walls and square flags; the program's own routine is not ported),
the teleporter's sparkle, fighting with monsters (§17), characters, camp, throwing and things in flight, the keyboard's way of holding an
item, the message the program prints when an item is taken to the pointer (only printed in one display mode, DS:636F = 7).

## 10. Items (harness)

Records, lists and files: `data-structure.md` "Items in memory". Port: `tools/eotb2/items.ts`; the list routines are the
first game's (`tools/eotb/items.ts` under `EOB2_PROFILE`) except the count. Oracle: `rules_oracle/items.py` (5,999 list
calls, 500 floor and niche clicks, the two file loaders by hash), `scene.py`, `script.py`.

| Routine | Where (file image) | What |
|---|---|---|
| list: put / take / count / put behind / delete / copy / identify | segment 1CBE: 01D4 / 02BF / 0387 / 0474 / 04C6 / 092B / 042D | as the first game; **count** ignores places 4 to 7 unless asked |
| link a level | 0x6A6C9 | empties all 1024 heads, then every record with this level and block > 0 |
| floor places | 1BB3:0605 | buttons 6-9: 0, 1 the party's block, 2, 3 the block ahead if its face has flag 1, 2 or 8 |
| niche | 0x2574F (special type 10) | list place 8; the pointer must be on the picture; an item fits if its icon's size class (DS:2590) is over 14 |
| view | 0x60B50, called by the object pass after the decorations, before doors | below |

**View.** For each cell (not behind a wall that hides it) the list is walked from the entry after the head. Places 0-3
and 8 are drawn. Floor: the place seen is `DS:2352[dir*4 + pos]`, the point DS:23EC by cell and place; a niche uses
DS:230C (x by cell) and DS:0488 (y by depth). `DS:0478[depth*4 + place]` says how often the picture is shrunk to two
thirds (negative: not drawn). On a door wall, the two near places are clipped by the columns of the cell `DS:0466` names
and raised 4 rows. The picture is `DS:DE20[DS:2590[icon]]`: 11 from ITEML1, 26 from ITEMS1 at 15 on; x is centred and
scattered by `item & 7`, y by `(item >> 1) & 7` (DS:048E). The routine re-applies the clip on a stack byte it has not
set yet; that changes no pixel.

**Scripts** (all harness): condition -11 counts a block's items (hidden flag, type or any), -14 asks whether one record
lies on a block, -25 asks about the pointer's item (id, type, value, or whether a word is part of one of its names),
-41 about the item that set the script off. Opcode -7 takes a small thing from a member to a block, -19 removes the
pointer's item or a block's items, -22 makes a copy of a record (pointer, underfoot or a block), -25 identifies, -6
with sub -11 / -31 moves items between blocks and levels. **The level byte of -6 is two bytes for another level**
(a marker that is not 0xEB, then the level). -7 with nobody in the party never returns in the program; the port does
nothing.

## 11. Character creation: the rules (harness)

Port `tools/eotb2/create.ts`, oracle `rules_oracle/chargen.py` (made-up tables: 300 rolls, 100 parties' gear, 200 menu
masks; 60 whole parties on the program's tables and the user's items, by hash). The screens are in § 16.

| Step | Where | What |
|---|---|---|
| classes offered | 0x64157 | mask by race (DS:096F); no paladin beside an evil member |
| alignments offered | 0x6432D | mask by class (DS:0987); no evil one beside a paladin |
| roll | 0x63D56 | levels and share of 69,000 experience by class (DS:07E7, 4 bytes); each ability four dice of six less the lowest (0x63252) plus the race's adjustment (DS:079F), held between the higher of class and race minimum (DS:08B3, 0823) and the race maximum (DS:086B; DS:1ED7 lifts strength to 18); strength 18 rolls a percentile |
| hit points | 1B54:01FB, per level and class | die by class (DS:3262, 319A), a fixed number past a level (DS:31A0, 31A6), plus constitution (DS:3319, at most 2 unless the class fights), divided by the number of classes (DS:1EC8), at least 1 |
| gear | 0x64ABA | one of the class's packages of two (far pointers at DS:0AF2, by DS:0B02; a count word, then 12 bytes a package), then a weapon, rations and the class's tools (in the code); identified; hands first, then the pack |
| casters | 0x64D8E | the two spell fields above |
| last | 0x64DF0 | current abilities and hit points become the ones to return to |

It differs from the first game's (`tools/eotb/create.ts`) in record layout, experience, the hit point routine and the
gear, so it is a port of its own.

## 12. The party panel and the character page (harness)

`tools/eotb2/{party,party-draw}.ts` against `rules_oracle/party.py` (`vectors/party.json.gz`: 120 draws with 2,981
calls, 500 clicks, 250 armour classes, made-up members and items). Drawing is compared call by call, not by pixels.

- Data segment: view `EE3A` (0 panel, 1 carried things, 2 figures), current member `9317`, member whose name waits
  for a second click `EE20` (-1 none), hit points as bars `E4C5`.
- Button records at `39B8` (`0x3C` bytes; rectangle `+0x1E`, argument `+0x38`). The lists are far pointers at `5038`:
  entries 0..37 the panel, 92..138 the carried-things page, 139..157 the figures (which list a view uses is code grade;
  54..91 and 158..250 are the lists with a spell book open, not ported).
- Handlers (segment `1BB3`): portrait `003D` opens the page; hand `03CA` (the lower hand from the height in the word
  table `350C`); name `026C` changes two records over whole; `00C9` / `010E` previous / next member; `0195` turns
  between carried things and figures; portrait on the page `01F2` closes; slot `01CE` -> `1CBE:0CB7`.
- Slot rules `1CBE:0B90`: the mask of the item's type (word 0) against the table `2362` for the slot; a cursed item in
  a hand stays; slot 17 asks whether the class may use the item. Slot 16 is the quiver (a list). A hand click on a
  thing that does not fit changes nothing but still recalculates the armour class.
- Armour class `1F55:0CF7`: the dexterity table `32E8` plus 10; armour, shield hand and the fourth slot of the list
  `5540` add their type's modifier less the item's bonus; of the two rings only the better bonus, and only while the
  armour has none; the shield effect (`+145`) caps at its own class or is cleared; `+149` bit 8 caps at 4, bit
  `4000h` adds a third of a level above five (that level routine is not ported); never below -10.
- The box's edge is drawn in solid colour by party and member effects, in dashes when two kinds are on.
- Empty hands are item icons 85 and 86 (103 for the upper hand with a party flag).

Not established: the right button on a hand (using), the box of a member struck (`+14D`, `+14E`: drawn nowhere in the
remake), the button at (236,37) on the page, the spell book pages, the program's tints.

## 13. Starting with a saved party

The remake's new game reads `EOBDATA0.SAV` (`save.ts`, data-structure "Saved game"), keeps the six member records and
copies what they carry into free records of a fresh `ITEM.DAT`, and starts at the new-game square. That is the
remake's choice; the program's own load resumes the whole save including the stored levels, which is not ported.

## 14. Scripts and the members (harness)

`tools/eotb2/member.ts`, compared through the script vectors (made-up members, class, saving throw and experience
tables). Member fields are those of §12.

| Script bytes | Routine | What it does |
|---|---|---|
| condition 0xE8 | | how many members there are |
| condition 0xDF | | the byte at DS:DF2A: the number of the last spell cast (`castSpell` writes it; corrects "nothing writes it") |
| condition 0xDD, race | | a member of that race (`record+0x21 >> 1`) with hit points, looked for from a random place; becomes the script's member (DS:931C) |
| condition 0xDC, mask | | the same for a class whose use byte (DS:1F9A) meets the mask |
| condition 0xCE, portrait | | the same for a portrait number, from place 0 |
| condition 0xDA | | every member has effect bit 0x40 |
| 0xF4: who, amount | `0x20015` | hit points added (signed), up to the maximum; who 0xFF = all |
| 0xF3: who, times, pips, add, flags, save, on-save | `0x2098E` | damage, rolled per member |
| 0xEB 0xE2, word | `0x2015F` | experience |

- Damage (`0x20854`): the dice; a saving throw of the given type unless it is 5 (on a success: on-save 0 or 1 halve,
  3 nothing); flag 4 with a ring of type 0x2F value 3 gives nothing; flag 0x400 gives nothing to a member with effect
  bit 0x2000 and otherwise says a line with the name. Flag 0x100 (damage out of a weapon; a script reaches it with a
  flags byte of 0x80 or more, which is sign-extended): the second dice number is then an item and the dice are that
  weapon's (`0x1F6E5`, no monster), the first is the member whose strength counts when the third is not 0; with flag
  0x10 as well, what is neither thrown nor shot counts 1 (harness, made-up scripts).
- A script's message may name a member (`0x262FD`): the script's member (DS:931C), else the first living one from a
  random place on.
- Saving throw (`0x204DA`): the need comes from the class group's table (pointer DS:3238, level cap DS:3250, levels per
  step DS:3256, step per type DS:325C); some races take a constitution bonus (DS:5545) off; d20 >= need saves.
- Losing hit points (`0x209FF`): at -10 or less the member dies (hp -10, effects, timers and shields cleared, strength
  back to its base).
- Experience: the amount is divided by the members who can take it, then by each member's number of classes; a class
  gains one level when its total is greater than the next threshold (tables at DS:344A), with that class's hit points.

## 15. Conversations (calls: harness; screen and keys: code)

- 0xE3 0xF8: text number, label. A text of `TEXT.DAT` (a table of word offsets from the file's start, then zero-ended
  strings; numbers from 1) with one button.
- 0xE3 0xD8: text number and three labels (0xFFFF = none): the same with two or three answers. The answer (1..3) goes
  where condition 0xE4 reads it. `0x6D573`, keys and clicks in its choice loop: left and right move with wrap, Enter,
  Space and keypad 5 take the marked one, a click takes the button under the pointer. Button columns: DS:1484 entries
  0-1 for two answers, 2-4 for three.
- The remake draws its own box (text position and button row are ours). Because its script VM runs in one piece, a
  command that reaches a question is run again from the state before it once the answer is known.

## 16. Creation screens (drawing calls: harness; order, clicks and keys: code)

Overlay unit `0x62150`; port `tools/eotb2/create-draw.ts` (drawing), `remake/creation.ts` (order), oracle
`rules_oracle/create_screen.py` (made-up tables, words and members). Offsets below are in the unit.

| Routine | What | Grade |
|---|---|---|
| +0x00E3, +0x0335 | a button composed beside the panel; pressed (in, sound, out) | harness |
| +0x04C9, +0x0581 | the four boxes' PLAY button and words; the name under a box (small font) | harness |
| +0x0624 | the sheet, with the buttons of its use (1 keep, 2 delete, 3 editing, 4 none) | harness |
| +0x0A2A, +0x0D43 | the face row and the next face that suits the sex and is nobody's | harness |
| +0x1077, +0x114B, +0x11B6 | the instruction panel; a face in its box; the turning stars | harness |
| +0x1EED, +0x2007, +0x21DD | the race, class and alignment lists with their masks | harness (first draw; the lists' own input loop, unit 0x28A80, is played by the recorder) |
| +0x1A8A, +0x12EF | changing STR, INT, WIS, DEX, CON, CHA and hit points; limits 1B54:034E / 040A | harness |
| +0x0ED3 | a made member's sheet with Delete and OK | harness (both buttons) |
| +0x266F, +0x2392, +0x0DC4 | main loop, one member in order, the sheet's four buttons | code |

- Tables: buttons (17 records of 9 bytes), their source rectangles (16 of 4) and the press boxes (8 bytes: x in cells,
  y, width, height, key), far segments 0x242C, 0x2428, 0x2413 of the program's file.
- Pictures: `CHARGENA.CPS` faces, `CHARGEN.CPS` screen, `CHARGENB.CPS` buttons and stars.
- Order: box, race and sex, class, alignment, roll, face, sheet (roll again / change / faces / keep), name. Delete
  leads straight to the race list for that box. PLAY needs four names.
- Not from the program: the first question (new party or saved), the name's line editor (letters, digits, space, . ' -,
  ten, upper case), the mark that lets the arrows walk the sheet's four buttons, and the shadow of the letters. The
  pictures are drawn in the colours of the level's wall set.

## 17. Monsters: records, view and turn (2026-12-26)

Port `tools/eotb2/monsters.ts`; addresses are linear, load segment 0x1000.

### 17.1 Records and tables (harness: all 16 levels, both sub-levels, by hash)

- 30 records of 30 bytes at DS:6E2A: +0 type, +1 timer group, +2 square, +4 quarter (4 = middle), +5 facing, +6 step
  picture, +7 picture set, +8 mode, +9 wall-follow state, +0xA pose, +0xB pause, +0xC / +0xE hit points, +0x10 goal,
  +0x12 / +0x14 carried items, +0x16 flags, +0x18 spell index, +0x19 spells left, +0x1A frame offset, +0x1B turned with
  its square, +0x1C spell wait, +0x1D sub-level.
- 8 types of 46 bytes at DS:CD1A, filled from the `.INF` header. The square's flags word +4 counts monsters in its low
  three bits.
- Timers 2..5 of the table at DS:5BFC (16 bytes each) are the monster groups; the level gives the ticks per picture set.
  The word DS:EE1E is a step count after which the level's script runs from square 0 with flag 0x20.

### 17.2 View (harness, draw calls; no pixels compared)

`0x60E2A`, with the program's three picture-set routines (`0x6A19A`, `0x6A238`, `0x6A2D6`) and the parts of a `.DCR`
file. Equal on made-up views and on the level views. The colour variants' recolouring (`0x6A0A0`) and the flash and
stone tables are from the code. A call at `0x6576` with the distance, around shrinking a shape, was not traced
(possibly fading with distance).

### 17.3 The turn (harness, 700 made-up states)

`0x1A88C` for a group: noticing (`0x19C1A`: within three squares, not only behind), modes 0 hunt, 1..3 patrol, 5/6
wall following, 7/10 pause; places on a square; doors; the gate of a spell. As compiled: a teleported monster's quarter
is passed as its facing; a door is worked only if its wall has bit 0x20; "monsters of a type left" counts empty records.
Attacks and spell effects are not ported: the port tells the host.

### 17.4 Scripts

The `.INF` data's monsters are placed on a fresh entry; the script instructions create (`0x1B0EE`), move (`0x25FB0`)
and mark monsters. A level left and entered again keeps its records (the remake's own storing, not the program's).
A question a script asks while run by a monster's step is not asked (remake).

## 18. A monster's attack (2026-12-26)

Port `tools/eotb2/blow.ts`, oracle `rules_oracle/blow.py` (600 made-up cases, harness).

- `0x1AEAD`: the party's heading and the monster's facing pick one of four columns (DS:3096), the monster's quarter a
  half (DS:30D6; from the middle a roll). The six members of that order (DS:30A6) are tried: in the party, above -10,
  not stone. A member with effect bit 0x100 or 0x40 is passed over 15 times in 20. The first one is attacked; a type
  with flag 0x4000 goes on to the next.
- `0x1AD07`: the type's attacks (count at type +6, dice at +7) are each rolled to hit; the sum is the damage.
- `0x1AC62`: d20 against type +1 less the armour class; -2 each for effect bits 0x800 and 0x10, -1 for DS:6DDC bit
  0x8000; 20 always hits. **As compiled, the caller passes the number of the attack where the member's number belongs**,
  so attack 0, 1, 2 is tried against the armour class of member 0, 1, 2, whoever is struck.
- With damage: type flag 0x80 knocks a thing from a hand three times in four (`0x1CBE5`); flags 0x10, 0x20, 0x8000 are
  the special touches (`0x20B26`: poison, paralysis, stone). Neither routine is ported.
- `0x209FC`: hit points less the damage, the mark at +0x14D (a timer of 18 ticks removes it); at -10 the member is
  dead. The mark is the red shape at (128, 72), 40 x 24, of `THROWN.CPS`, drawn by the panel routine.
- The game is over when `0x1FF51` finds no member in the party, above 0 hit points and neither held nor turned to
  stone (code).

## 19. The party's blows, the members' clocks, the touches (2026-12-26)

Ports `tools/eotb2/{strike,timers}.ts`, oracle `rules_oracle/strike.py` (1,200 made-up cases, harness).

- Clocks: ten per member (due at +0x113, what at +0x13B), woken by timers 6..11 of the table at DS:5BFC; `0x28227`
  sets one, `0x283F5` runs what is due. 0..5 free a hand (2, 3 then wait 0x24 more ticks, 9 with bit 0 of +0x14B),
  6 removes the hit mark, 7 ends a change of strength, 8 is poison (5 points, again in 0x222 ticks), 9 ends
  paralysis, 11 and 12 end further effects (code). Negative kinds end a spell (not ported).
- `0x1DD20` hand use: the member must be present and not held; a blade strikes only from the two front places. After
  a use the wall ahead runs its script with flag 0x100 (a blade only from the front).
- `0x1F933` melee: whom a member faces (slots by quarter, table DS:30E6); into empty air a wall of special kind -1, 8
  or 9 gives way. `0x1F55F`: d20, 1..20, against the group's attack step less the armour class less bonuses; types with
  flag 0x200 / 0x1000 (+0x10) need an enchantment of 1 / 2.
- `0x20662`: weapon dice (other dice against a large type), strength, enchantment; flag 0x100 halves without an edge
  (**as compiled, the item's number picks the type record asked**), 0x2000 cuts unenchanted blades, magic resistance
  (type +0x2A) stops items 11..17.
- `0x205A0` / `0x1AABE`: hit points, the flash, death with drops, and the type's experience (+0x1A) shared out.
- `0x20B26` touches: poison (no save against type 0), paralysis and stone (save type 2); the save is asked with half
  the race number.
- Not ported here then: throwing and shooting, the knocked-out thing and type flag 0x2000; all in section 20 now.

## 20. Things in flight, throwing, shooting (2026-12-26)

Harness: `rules_oracle/flight.py` (750 made-up states, call for call and byte for byte), `tools/eotb2/flight.ts`.
Reached: 245 flights ending in a step, 71 monsters and 90 members hurt by a step, 40 and 53 by the check after the
monsters' turn, 154 wall hits; 52 + 50 throws, 38 shots, 31 upper-view throws, 39 script throws.

- Ten records of 18 bytes at DS:CC5C: +0 state (1 an item, 2 a spell), +2 not yet out of the square it was let fly in,
  +4 block, +6 quarter, +7 direction, +8 item, +0xA item type, +0xB thrower (-1 nobody), +0xC flags, +0xD range.
- `0x1D44A` lets an item go (into the block's list with its place | 4, range 12, sound 0xB, or 0x1A for kind 7).
  `0x1FB7B` throws (quarter from DS:2342, members 4 and 5 as 2 and 3) and fills the hand from the belt (`0x1FAB6`).
  `0x1FC00` shoots: ammunition by the launcher's type (DS:5531); arrows (0x10) from a hand, else the quiver's list
  (only an item at place 0 is taken); without any the result is -4. `0x1BF7E`: the upper view's halves (button records
  57, 58) let the pointer's item go. Script instruction -23 (`0x25DA2`) makes an item from a prototype and throws it
  with nobody as thrower (its spell branch is not ported); -24 -11 turns what flies over the script's block.
- Timer 1 (interval 3) runs `0x27E31`: the next quarter from DS:5CFF (bit 7: the next square, its script runs with
  flag 0x10). `0x27BC4`: a face without flag 1 stops it (a small item passes flag 2; nothing stops it in the tick it
  was let go); the wall is then struck with click flag 0x10 (`0x25941`), so switches and buttons react.
- `0x27CFB`: monsters on the square at that quarter (or large ones) are tried in record order, else the party. A thing
  still in its own square meets something only when it is the party's and nobody threw it, or monsters stand there and
  a member threw it. `0x28A34` repeats the test after every monsters' turn. `0x27DD1` ends it: item place 0..3,
  script flag 4, sound 0x12. `0x6C2B9`: a level left brings everything down first (code).
- `0x1F8BB` on a monster: a member's throw must hit (`0x1F55F` with dexterity, DS:32D4, instead of strength); damage
  `0x20662` with flags 0x110 / 0x910: no strength, and what is neither thrown nor shot counts 1. Experience is shared
  only if a member threw it.
- `0x1F7CC` on the party: one of the two members of a column by the quarter (DS:2352, 5530); from the back quarters,
  along the party's axis, both. Weapon dice for a weapon, else 1; no roll to hit, no save.
- Drawing `0x618DF` (harness, `scene.py`, draw calls): after the wall of force, for every cell; one per quarter; size
  by DS:0667; a thrown weapon seen head on or from behind uses its THROWN picture (DS:E404, map DS:2601), else its
  floor picture; bottom line 39. Each picture is drawn between two calls of the untraced `0x6576` (size, then 0).
- `0x1CBE5` (type flag 0x80, three times in four): from a random one of 27 places on, the first item whose type's use
  word has bit 0x80 leaves the member. **As compiled it is put nowhere: it is gone.** (harness, `blow.py`: 31 of 600)
- `0x20DA4` (type flag 0x2000): the monster bursts when struck; next to the party all six places take 6d6, save type 1
  for half; then it dies. The picture effect (`0x22D19`) is not ported.


## 21. Camp: resting

Unit at `0x67680` (memory address). Port `tools/eotb2/camp.ts`, harness `rules_oracle/camp.py` (160 made-up states;
monsters' turns, flight, questions, keys and drawing are stubbed and recorded). **Confirmed** for these states unless
marked.

- Member record: `+0x39` and `+0x89` are two lists of 80 bytes, mage spells and priest spells. A positive byte is a
  spell held, a negative one waits for a rest. A rest turns it positive.
- Spell table at segment `0x39A6`: 25 bytes an entry, the name pointer first; priest entries follow at `+0x339`.
  The other fields are not decoded.
- No rest at all when `[0x6DE1]` is set; level 3 shows a scene instead. A rest is broken off when, after five turns of
  the monsters, one of them not in mode 8 stands within one square.
- A step is a sixth of an hour. Each step every member (fed, conscious) counts up from `0x30`; a list entry at index
  `i` is reached after `i / 10` (priest, needs a holy symbol, item type 0x1E) or `i / 6` (mage, needs a book, type
  0x1D) further steps. One spell a step, then the count starts again. Listed types come from the code; that the items
  are symbol and book is read from the program's use of them (**hypothesis** as names).
- Healing while resting (asked once): cures are priest spells 3, 16 and 20 (1d8, 2d8+1, 3d8+3), cast on the member
  with the fewest hit points and then prayed for again. A cure still waiting holds up all later healers.
- Each hour the clock gains `0x7FF8`; a poisoned member takes 10. Every eighth hour a paladin gets spell 28 back and
  a hurt, fed member gains one hit point. Every twenty-fourth hour an unfed member loses one and the player is asked
  whether to go on. The test for a ring that saves food is compiled so that a rest costs no food.
- After a rest of more than four hours the program calls `0x6869A` (a story event, **code** only, not ported).

Not read or not ported: memorise, pray and scribe (unit `0x65020`), the camp's windows and drawing, save and load from
the camp.

## 22. Camp: memorise, pray, scribe

Unit at `0x65020`. Port `tools/eotb2/camp-spells.ts`, harness `rules_oracle/camp_spells.py` (850 made-up cases: 250
choosers, 350 spell windows with key presses, 250 scroll lists; drawing stubbed). **Confirmed** for these cases unless
marked.

- **Who** (`+0x3E4`): memorise and scribe take class flags `DS:1F9A` & 2, praying & 0x14; the member must be fed and
  have hit points. A lone candidate is taken without asking and without the two further tests, which otherwise refuse
  a paladin below level 9 and a mage without a spell book (item type 0x1D).
- **How many** (`+0x9DF`), eight bytes a level: cleric `DS:0C05`, plus `DS:0C8D` by wisdom - 12 (not below 0) where the
  level already has one; paladin `DS:0CCD`; mage `DS:0D55`, with levels 4 and 5 doubled by a ring of value 1.
- **What** may be chosen: a cleric any of 32 spells but the 28th, a paladin the mask `0x0A9BBD1D`, a mage his book.
  **`+0xD9` is the mage's book**, a 32-bit mask: the window lists by it and scribing sets its bits.
- **Fields of a spell this unit reads:** its level (one byte a spell in the strings at `DS:0BBB` mage, `DS:0BDC`
  priest) and its name (far pointers at `DS:1FE1` mage, `DS:2065` priest). It does not read the 25-byte table of
  section 21.
- **The window** (`+0x8C` list, keys, `+0x212` write back): left and right change the level, up, down, Home and End the
  line, Enter takes, 0x42 or 0x69 gives back, one button clears the level. There is a tab for the eighth level, but its
  code is outside the key table, so only seven levels can be opened. On closing, the list is rewritten ten slots a
  level: held spells first, then the ones that wait for a rest, negative. A priest's first slot holds spell 29.
- **Scribe** (`+0x176C`): one scroll (item type 0x22, value the spell + 1) per spell, at most six not yet in the book;
  copying sets the bit, empties the slot and frees the item (block `0xFFFF`).

Not ported: the camp's windows, main menu, preferences, save and load (**code** not read beyond their places).

## 23. The message line's font

`START.EXE` loads `FONT6.FNT` (name at `DS:2FD6`) into the pointer at `DS:9342`, and the end of start-up makes it the
current font (`0x18C62`). The camp's messages set it again before they print in window 7. **Code**, not run; that every
routine which switches to the other font switches back is not checked. `FONT6` has one set of shapes for both cases.

## 24. Camp: the windows

Port `tools/eotb2/camp-draw.ts`, harness `rules_oracle/camp_draw.py` (310 made-up cases: menus, messages, questions,
the spell window over key presses, the chooser, the scroll list, the rest's hours). The **drawing calls** are
**confirmed** for these cases; no pixels are compared.

- Buttons: 10 bytes each at file segment `0x243E` (word id, x, y, width, height, key code, flags). Words: zero-ended
  strings at file segment `0x28F7`, taken by number. Menus: five bytes at `DS:0B98` (title, window, first button, how
  many, title colour). Window places: 16 bytes each at `DS:1CFC`.
- The spell window has level buttons for six levels; the seventh level is reached with the right arrow and its tab
  lies outside the menu's buttons.
- The preferences are two lines, Sounds (`DS:65FA`) and Bar Graphs (`DS:E4C5`).

**Code** only (main loop `0x66BBC`, not harnessed): which button does what, the order of the windows, the message
before leaving with spells still waiting, and the keys. In the remake: a message waits for a press instead of a timed
pause; the member who cannot act has no grey shape; the mark on the member list is ours; dropping a character and
quitting are not ported.

## 25. The spell book and the spells that act at once (2026-12-26)

Port `tools/eotb2/spells.ts` (rules) and `book-draw.ts` (drawing). Harness `rules_oracle/spells.py`: 1,530 cases on
made-up members, items and lists (book open, tab, page, line, close; member choice; end of a spell; the members'
timers; armour class; drawing), with written bytes, strings, sounds and script runs compared. Addresses are memory
addresses of the harness image (file segment + 0x1000).

**The book (confirmed).** A hand's item of use 5 (a mage's book) or 6 (a priest's symbol), on the party panel only,
opens it (0x21D16). Open flag DS:E441, member DS:D0B0, priest DS:E4C6, level DS:CD16, line DS:936A, second six DS:D0AB;
level, line and second six are kept per member at +0x151, +0x150, +0x152. While open, the button lists at DS:5038
are entries 38..91 (party view), 158..217 (a member's page), 218..250 (figures) in place of 0..37, 92..138, 139..157;
their first buttons are the book's: records 62..66 and 94 level tabs, 67..72 the six lines, 95 the arrows (party view
only), 89 the bottom line. The book shuts on a name click, when a page closes it, and when its member falls, is held
or turns to stone. Drawing: 0x21F47 (six tabs, list box, the bottom line, two arrows, six lines, a grid over them
while the member's hands wait, a shape over the arrows when there are no further lines).

**A cast (confirmed, 0x2252E).** Lines do nothing while bit 2 of the member's +0x20 is set. The line's spell (a
priest's number plus 33) has a 25-byte entry at segment 0x39A6: +0 name, +4 routine, +8 flags, +0xA timer record,
+0xE end routine, +0x12 sound, +0x13 effect bit (32 bits). Flags: 0x1 the member's effects, 0x2 armour class, 0x4 the
party's effects (DS:6DDC), 0x8 a timer, 0x10 not twice, 0x20 asks for a member, 0x40 all panels redrawn, 0x80 a flash,
0x100 an attack (it ends invisibility), 0x200 every member, 0x400 a conjured weapon, 0x800 with 0x200 the fallen too.
A cast from the book moves the spell out of its place in the level's ten and puts its negative at place 8 (waiting for
a rest); spell 29 of the priests is not used up. A spell for one member is used up before the member is chosen, and
calling the choice off does not give it back. A spell that finds its mark already there is used up, the hands still
wait. The wait is 72 ticks (a member timer of kind 11). A spell's timer is the record's `B * (A + C * level)` ticks,
a member timer whose kind is the spell's number negated; when it falls due 0x21A8D says so and takes the marks away.
The cast ends by running the square's script with flag 0x800 and the spell's number in DS:CD18.

Program behaviour kept as it is: ending a spell that changes armour class recomputes it for the last spell's member
(DS:CBC2), not the member concerned; a second aid on one member ends the first and gives nothing; neutralize poison
drops the timer of spell 34, which is bless; the vestment effect's level bonus is added to the armour class, so a
higher priest protects less.

**Census of the spells** (mage numbers 1..31, priest 1..31; "ported" = the cast, its routine, its marks and its end):

| Spell (mage / priest) | State | What it still needs |
|---|---|---|
| m1 armour, m5 shield, m7 blur, m10/m16/m21 invisibility (three), m14 haste | ported | - |
| m3, p4 detect magic | ported | (the items' glow is the panel's, already drawn) |
| m9 identify, m12/p11 dispel magic, m22 remove curse, m28 stone to flesh | ported | the screen's flash for dispel is not drawn |
| p1 bless, p5/p18 protection from evil, p12 vestment, p13 prayer, p31 the second defence | ported | p31 is read by the monsters' spell number 63 (section 26) |
| p3/p16/p20 cures, p26 heal, p28 laying on hands, p6 aid, p22 raise dead | ported | - |
| p9 slow poison, p10 create food, p14 remove paralysis, p17 neutralize poison | ported | - |
| m8 detect invisibility, m29/p24 true seeing | not | only what is drawn changes (party bit; DS:21A6) |
| m4, m11, m13, m15, m17, m20, m24, p8, p21 | ported | section 26; the burst's picture |
| m2, m19, m23 | not | hurting the monsters in the squares ahead |
| m6, m18, p7 | not | conjured weapons (item types 0x33..0x39, items 11..17) |
| p2, p15, p19, p23, p25 | not | the touch on the monster ahead (0x20E20+0xDDB) |
| m26, m27, m30, m31 | not | one monster ahead |
| p29 turning the undead | not | the monsters' turning |
| m25 wall of force | not | a wall put on the level, with its end |
| p27 resurrection | not | its entry has no routine and no flags |
| monsters' casting and throwing | ported | section 26 |
| scrolls, wands, potions | not | 0x2252E's other callers (item cast: DS:71C8) |

A spell not ported says so and is not used up (the remake's behaviour, not the program's).

**Not checked.** The book's button rectangles are read from the program's records but the presses were not compared
with its input code; the keyboard's cursor in the book is not ported. The shape laid over the arrows is not known (the
remake draws its own chequer), and the grid over waiting lines is taken to be the one that covers a waiting hand
(hypothesis). Flashes and sounds are not ported. The book's closing on a fall is code grade.

## 26. Spells that fly, and monsters' casting (2026-12-26)

Port `tools/eotb2/burst.ts`; the flight is section 20's. Harness `rules_oracle/burst.py`: 780 cases on made-up
monsters, members, flying records, a made-up launch table and made-up monster types (launch, flight step, the check
after the monsters' turn, monsters' casting), written bytes and calls compared. Addresses as in section 25.

**Launch table (confirmed).** DS:2558, four bytes an entry: spell number, range (0xFF: none), flags, shape. Entries
0..8 carry the spells mage 4, 11, 13, 15 (and priest 8), 17, 20, 24, priest 21 and number 63. A cast sends entry 0..7
from the party's square, in the quarter of the caster's place (DS:E440), the way the party looks (0x2166A: ten records
shared with thrown things, state 2; the record also keeps a far pointer to the spell's routine).

**Flight (confirmed).** A spell's record is in no square's item list. Every step, and after every monsters' turn, the
spell's own routine is asked (0x27CFB calls the pointer); non-zero ends the flight. A wall stops it; with flag 0x20 it
then bursts.

**The harm (confirmed, 0x21735).** Record flags: 0x1 the nearest monster of the square, 0x2 all of them and every
member, 0x4 each must be hit, 0x8 a saving throw of type 4 that halves (without it no saving throw), 0x10 hurts whom
it finds whoever threw it, 0x40 a burst when it has met something. The kind of harm is the spell entry's word +0x17,
with 0x800 (experience shared) when a member cast it. Dice are rolled for each target, times a multiplier.
Monsters (0x20808): the saving throw with the type's level as a fighter's, halved again for types that need a magic
weapon, magic resistance, then the type's immunities. While an area is struck, the monsters hurt in sight fall only
when all have been struck (DS:E5A2). Members (0x2098E): the saving throw, the ring, the damage of section 14. Without
flag 0x2 one member is struck, chosen from the record's quarter; entry 0 (magic missile) is stopped by a shield spell.

| Entry | Spell | Dice x multiplier | Other |
|---|---|---|---|
| 0 | magic missile | 1d4+1 x (level - 1) / 2, at least 1 | |
| 1 | acid arrow | 2d4 x level / 3 | |
| 2 | fireball | 1d6 x level | |
| 3 | hold person | none | monsters of the kind: resistance, then a save, then held; on the party 1d4 members from a random place save against paralysis |
| 4 | lightning | 1d6 x level | goes on after hitting |
| 5 | ice storm | 1d6 x level | and again on the four squares of DS:58A2 |
| 6 | hold monster | none | monsters only |
| 7 | flame strike | 6d8 | |
| 8 | number 63 | 12d10+6 | with the party's second defence up: 4d10+6, and the defence is used up |

The level is the caster's (0x211B0; for a monster 5, or 9 from level 7 on). The multiplied dice are kept in a signed
byte.

**Monsters' casting (confirmed, 0x1A2CC and the end of 0x1A333).** The entry of the type's list that section 17 picks:
negative, a thing is made from that prototype and thrown from the monster's square and quarter; 0 to 19, that entry
of the launch table flies, with its spell's sound; 20, the holding gaze: each member saves against paralysis (save
type 1) or is held. A monster's spell meets nothing on its own square. A type whose caster kind is neither 1 nor 2
takes its list entry from an unset stack word (program behaviour; the remake takes the first).

**Drawing.** A flying spell's missile is drawn by section 20's routine (`scene.py`). Its shapes are the nine of
section 8 and four larger ones (9 to 12, 48 x 32, from x 64 of the THROWN page), cut at 0x68E1A.

**Not ported or not checked.** The burst's picture (0x22D19); the sound of a hold on the party; the message names of
the holds. Spells on the squares ahead, touches, conjured weapons, one-monster spells, turning, wall of force,
scrolls, wands and potions.

## 27. Spells on what is near (2026-12-26)

`tools/eotb2/near.ts`, compared with `START.EXE` under Unicorn on made-up state (`rules_oracle/near.py`, 802 cases;
confidence: confirmed, routines only).

- Area spells on the squares ahead: every monster on a square takes `monsterBlow`; the square's monsters are then
  settled (`0x1AA42`). The one on one square is settled with a register it does not set, which in a cast holds the
  spell's number, so the panels are always marked for drawing; the port keeps that.
- One-monster spells ask for a monster in the front rank facing the caster; most look two squares for the higher
  priest spells and one otherwise, and stop at a wall. The stone spell does not test for the wall.
- Wounding touches need the caster in front, a monster faced and a to-hit roll.
- Conjured weapons (items 11 to 17) need a free hand and no conjured weapon already; their end takes them back, and
  one of them also clips hit points to the maximum.

Not ported: the two seeing spells and resurrection (turning and the wall of force: section 29).

## 28. Using scrolls, wands and potions (2026-12-26)

The hand routine `0x1DD20` switches on the item type's use word (bits 0 to 6). `tools/eotb2/use.ts`, compared with the
program on made-up state (`rules_oracle/use.py`, 700 cases, from `0x1DD20` and from the member choice `0x215FF`;
confirmed, routines only; types and item values made up).

| use | what |
|-----|------|
| 9, 10 | scroll: casts the spell in the item's value through `0x22A93`; not while a character page is shown |
| 14 | potion (`0x1DA2F`): the value picks one of eight; the thing is gone; four of them last (4 + d4) x 546 ticks or set an effect bit |
| 18 | wand (`0x1DC62`): value 0 says it is empty; else the spell from the table at `DS:377E`; value 5 is spell 64 |
| 19 | something read (`0x1DCCC`): a line of text and a sound |
| 20 | two single things (`0x1DEFD`): one hurts its user, the other casts spell 55; both are used up |

A cast from a thing (`DS:71C8` = hand + 1) spends nothing from the lists, uses up the thing (`0x22485`: scrolls go; a
wand's low six bits of item byte 2 are its charges) and ends by busying that hand for 18 ticks and putting the book's
member back (`0x20FFF`). Spells for conjured weapons are refused before anything is spent when the hands are full.

Not ported: use 11 (`0x3AF4:9D`). Use 7 is eating (section 29).

> **Correction:** this section said eating was not a use of a hand. Use 7 calls the eating routine; it acts only in the
> keyboard mode.

Picture of a burst (`0x22D19`): read, not ported. It is a sound, a visibility test per view square and one of four
calls of the particle animation `0x20E2:2117`, which would have to be ported for anything to show.

## 29. Monsters' own spells, turning, wall of force, eating, two scenes (2026-12-26)

Port and harness: `burst.ts`, `near.ts`, `rules_oracle/turn.py` (660 cases), `use.ts`, `rules_oracle/use.py` (now with
80 eating cases). Confirmed on made-up state, routines only.

**Spells 65 to 69** (launch entries 9 to 13; the record's routine is the spell entry's +0xE). All but the first act only
when they reach the party's square.

| Spell | Routine | What |
|---|---|---|
| 65 | `0x24EAD` | 18 points, by the flying harm of section 26 |
| 66 | `0x24CDA` | up to 1d4 members below level 8 lose 300 points, from a place drawn by lot |
| 67 | `0x24C66` | the first member drawn loses 300 points |
| 68 | `0x24D51` | the first member drawn loses 3d8+3 |
| 69 | `0x24DB3` | dice are thrown for every member and nothing follows |

The throw `0x204A0` makes a saving throw and then compares a second d20 with its answer (0 or 1), so it always halves;
spells 67 and 69 use it (as compiled).

**Turning** (`0x24B59`, `0x1EC1F`): the first five monsters on the square ahead whose type has bit 2 of +0x16 and which
were not tried before (+0x16 bit 4). One d20 for all; the need is `DS:346A[14 x type+0x29 + min(level, 14)]`; -1 destroys
(500 points), else they turn away for 0x28.

**Wall of force** (`0x24443`): on an empty square ahead, walls 0x4A on all four sides; five slots at `DS:9346` (square,
clock), the oldest replaced; it lasts half of (mage level x 0x222) plus 0x222 clock ticks; `0x280CE` removes what is past.
Disintegrate clears such a wall through the far pointer `DS:DF10`, for which no writing instruction was found by a search
for its address: not ported.

**Eating** (`0x1C2E1`): the member must be standing; the thing is the pointer's (in keyboard mode, `DS:6655`, the chosen
slot of the member shown); type 0x1F; value -1 is spoiled; food = min(100, food + value); the thing is gone. Reached by
the plate button of the page (button record 47, `0x1C3E6`; the button wiring is code grade) and by hand use 7.

**Scenes.** Instruction 0xE2 kind 0 (`0x278A2`) shakes the view: it writes only the redraw marks (harness). Kind 6
(`0x6A4BE`) plays an animation (read: it writes drawing buffers only). Both are now stepped over and said so. Kinds 1 to
5 change the party and 0xE6 (`0x6D3AE`) is not traced: these still end the script. Of the scripted squares run as in
section 6: 1023 equal, 6 stop (three 0xE6, three 0xE2 of kinds 1, 3 and 4), none differ. The harness stubs what a scene
calls, so for kind 6 this count is not a test of the scene itself.

## 30. A companion joining, the dead raised, and what a first playthrough meets (2026-12-26)

**Taking a companion in** (`0x6CF1B`, harness `rules_oracle/scenes.py`, port `scenes.ts`). The companions stand in the
program's image as member records (file segment 0x247A, one 0x159-byte record each). The record is copied into the first
place with no member (the place's portrait pointer is kept), the armour class is worked out, and the items the record
lists in its first 25 slots are copied into free item records. `0x6CE67` first takes every item of type 0x21 and value
"companion + 1" (the bones) out of the packs and the pointer (`0x1E452`). With six in the party it asks whom to drop
(or turns the companion away, and then nothing is taken).

**Dropping a member** (`0x1E67C`; harness): the member's presence byte is cleared, everything carried falls on the
party's square (the quiver's arrows last; the place on the square by facing, DS:2342, and a die). The camp's Drop
Character (`0x65020`, `0x66F1A`) offers it with five or more in the party, and fills an empty front place with the
sixth member, or the fifth (harness for what changes; the camp's screens are code grade).

**Instruction 0xE6** (`0x6D3AE`): kind 0 to 2 are conversations of the program's own, 0xFF and 0xFE are longer
sequences. Kind 0 (`0x6D16C`): a companion asks to join; on yes the first companion joins and the global flag 0x40 is
set (harness for what changes; which texts are shown, 1 to 3 of `TEXT.DAT`, is code grade). Kind 0xFE
(`0x6DA5A`) is an animation ("The doorway animation" below). Kind 0xFF (`0x695A1`) is the program's check out of the
manual: it is not ported, by rule, and the script goes on as after a passed check. Neither writes game state (read).

Kinds 1 (`0x6D1A2`) and 2 (`0x6D230`) are meetings of the same shape (harness for what changes; texts code grade). Each
opens with a question of the program's. Kind 1: one answer leads to the second companion asking to join, the other sets
global flag 0x20. Kind 2: one answer rolls one die of two sides and either shows a line or has the third companion ask
to join, then sets flag 8; the other turns the party north.

**Instruction 0xE2 kind 3** (`0x6D835`): raising the dead. The list holds the members at exactly -10 hit points, the
bones carried (named from the companion's record) and a line that calls it off. A dead member gets 1 hit point; bones
bring the companion in as above (harness).

**Instruction 0xE2 kinds 1, 2 and 4** (`0x6D41D`, `0x2797D`, `0x27A38`; harness, `vectors/scenes-party.json.gz`).
Kind 1 asks for a living member or nobody and leaves the answer in DS:6D7C (99 for nobody), where the script reads it.
Kind 2 gives the member named there, for each class, the experience still missing for the next level and one more
(a class already past it yields a negative amount, divided with its sign). Kind 4 brings a companion in from the
bones, as above.

**Instruction 0xE2 kind 5** (`0x27A59`): the party loses every item of two fixed type-and-value pairs, by two calls
of `0x1E452` (port `takeAll`, `scenes.ts`). Confirmed: a made-up test, and one script of the user's that uses it run
again in `START.EXE` (equal; `rules_oracle/script.py` now runs `0x1E452` for real).

With kinds 1, 2 and 4 ported, the scripted squares of section 6 give 1029 equal, none stopped, none different.

## 31. Spells cast by a script, wall switches, the other hand uses (2026-12-26)

**A spell cast by a script** (instruction 0xE9 with 0xDF, `0x25E61`): spell, a skipped byte, block, direction, a
quarter. The quarter goes through the table `DS:5A9D` (four per direction) and the spell of the launch table is let fly
by nobody (`0x2166A`). Harness: made-up scripts, and the scripted squares of section 6, whose comparison now includes
the ten flying records (without their far pointers).

**Wall switches.** The handlers of types 2 and 8 (`0x25649`) hand the square's script the value 0x40, whatever hit the
switch. Types 3, 4 (`0x25693`, `0x256F1`), 7 and 9 (`0x25924`) hand on the value that hit. The port handed it on for
types 2 and 8 too, so a thrown thing on such a switch did not do what a hand does.

**Hand uses** (switch at `0x1DE29`): 0 and 16 print the string at `DS:396A`; 4, 8, 12, 13 and 15 that at `DS:3993`; 17
does nothing. Code grade.

**Play compared with the program.** `remake/record.ts` keeps each script run and wall hit of play with the state before
and after; `rules_oracle/replay.py` runs the same with `START.EXE`'s routines from that state. Explorer walks
(`remake/solver.ts --record`), up to 2,500 distinct runs each: no difference. Presses beside a thing are left out, since
the replay answers every rectangle test with yes (those tests have their own vectors).


## 32. Sound (2026-12-26)

**Driver** (*harness*). `START.EXE`'s first code segment is the first game's AdLib driver (`docs/eotb/dosvga/game-rules.md`
section 21): the same 74 commands, its routines and variables 0x87A further on (init 0x47F1, play 0x4886, timer
0x46E0), the program data read to 0x2C6 with 250 program and 250 instrument offsets (turned into addresses at 0x2AA),
priority byte at 0x250. One difference in behaviour: commands 1 (repeat) and 4 (jump) take a signed distance from where
they stand, not an address. `tools/eotb/sound/adl-driver.ts` runs both by a profile. Port writes and the driver's memory
equal the program's on 40 made-up programs (113,851 writes) and on the 649 sound numbers of the ten `*.ADL` files that
name a program (142,386 writes, 2,400 timer interrupts each). Jumps taken as addresses, or a moved note table, fail.

**Files** (*confirmed* by the above). `<set>.ADL`: 120 bytes, sound number to program (0xFA and up: none), then the
program data. A level's set is named in its `.INF` header behind the palette name.

**Requests** (*harness*, 1,800 made-up requests, 1,100 plays). 0x2CA9A plays at once. 0x2A314 takes a square: it plays
the sound stored by the request before it, then stores its own with volume `(15 - distance) << 4` (distance: the longer
of the two differences plus half the shorter); from 16 squares nothing is stored. 0x2A300 is 0x2A314 at the party's
square. Before a stored sound starts, 0x2CAB1 rewrites the program's level byte L and priority from the volume v:
`p = ((L << 2) ^ 0xFF) * v`, level `(p >> 10) ^ 0x3F`, priority `p >> 11`. Nothing is asked for with the Sounds
preference (DS:65FA) off.

**Main loop** (*code*). Each pass ends with a request for sound 0 at the party (0x1CAE8), which lets a stored sound out.
Before it, when a clock time has passed, sound 0x1B or 0x1C is asked for near the party (0x1CA4C); it draws on the dice
(ported since: "Background sound of the main loop" below).

**In the remake** (*code*). `npm run eotb2:sound` renders the seven dungeon sets (164 clips, 32 MB, gitignored);
`remake/sound.ts` mixes them by the first game's voice rules. As there, a clip stands for a program: levels become a
gain of 0.75 dB a step, and the OPL2 model is our own. Seen in a browser: clips of the level's set started and were
pulled by the shell's audio stream. **Nobody has listened.**

## 33. The end of the game (2026-12-26)

**The two stages** (*confirmed*, `rules_oracle/death.py`, 300 made-up records; `removeMonster`). The monster death
routine (starts at 0x1AABE) has the end in it (0x1AB8F): on level 16, sub-level 1, a monster whose type has flag 4 does
not leave the map. A monster of type index 0 gets 150 hit points, its phase (+7) and type index go up by one and
0x68A3E is called (an animation with a sound; only the sound request, 0x38, is in the remake). Any other type ends the
game: the program calls the unit at 0x71070 (entries 0x71070 and 0x72396), then 215F:0000, and exits.

> **Correction** to the first survey of this section: the routine at 0x71070 only frees memory and shows no picture.
> The whole ending is the routine at 0x72396.

**The ending** (`finale.ts`, `remake/ending-data.ts`; rows *confirmed* against 0x72396 under Unicorn by
`rules_oracle/finale.py`: 42,143 page copies, shapes, lines, palette calls, sounds and waits, hashes only):

- A straight script of sound, picture, animation, narration and wait calls (up to the credits' scroller), then the
  scroller (0x712C5) and a last screen with a picture and the face of each member. The extractor reads the script's
  calls out of the user's own unit code, and the animation lists (far pointers at DS:1B22, 11-byte records), shape
  lists (DS:1B76, 6-byte records), picture names (DS:1BAA, 13), windows 0x11 and 0x12 (DS:1CFC + 16 n), face places
  (DS:1BE4), narration strings and credits. All of it goes to gitignored `ending.json`.
- The palette at the start is `FINALE_0` (copied by a memcpy of the destination-first kind), later ones are copied or
  faded in from the eight `FINALE_%d.PAL`; the last picture brings its own colours in its file. The program keeps a
  current buffer and a shadow of what was uploaded, and an upload does not change the current buffer.
- Waits are in clock ticks of 55 ms. With AdLib the script also waits for marks in the music; with another sound device
  it does not. The remake does not wait for them: in up to 200 s of each finale program the driver port wrote no mark,
  which is unexplained (`eotb2-remake-ending`).
- The program cannot be skipped and returns to DOS. The remake's additions: Escape runs to the last screen, and a key
  or click there goes to the shell's start.

*Code* only, not compared: how the screen driver draws what is asked for (the page wipe is a plain copy, fades are
linear), which members get a face (flag byte +1 bit 0), and the picture on screen as a whole.

## Whom a monster goes on striking (2026-12-26)

A member who lies unconscious (0 to -9 hit points) is still struck: `0x1AEAD` passes over only the dead (-10) and the
turned to stone, so a monster keeps at the first fallen member of its order until that one dies. Checked from the
engine's own state in the program: 24 monsters of several levels, four kinds of seeds and states, 432 attacks, the same
member for the same damage in all.

With only the sound and drawing calls stubbed (`2c9f:00aa`, `2901:0af9`, `31b0:0284`) and everything else the
program's own, the 432 states have **no differing byte** in the data segment (*confirmed*, round 30). The 105 states
that differed before came from the comparison: the special touches were stubbed, and the engine's data segment, whose
far pointers are unrelocated, was laid over the loaded one whole, so saving throws read the wrong table. To run the
program on engine state: take the loaded data segment and lay over it only the bytes that differ from the file's.

## The answer buttons and the pointed member (2026-12-26)

**Answer buttons** (*code*): 95 by 9. A single button (`0x6CA2C`) stands at a fixed place, x from DS:147C and y from
DS:1480 (221, 189). Two or three answers (`0x6CC2A`, `0x6CBC3`) hang under the text: y is the line number plus one,
times the font's height (DS:6289, 6 for FONT6), plus the window's top (DS:F106) plus 4; x from DS:1484, y offsets from
DS:1492, rows of three 12 lines apart. The pointed one's words are in colour 9, the others' in 15. The window is number
9 of the table at DS:1CFC (x 8, y 125, 304 by 64 pixels: 50 characters, 10 lines). The remake follows these; how the
program wraps a line is not compared.

**Pointed member** of the camp's choosers (*code*, `0x1E791`): a one-pixel box from the table at DS:545C, its colour
taken from the list at DS:23CC, one entry a tick. The remake draws it in the list's first colour, without flashing.

## Background sound of the main loop (2026-12-26)

`0x1CA4C` (*confirmed*, `rules_oracle/ambient.py`, 300 made-up states, and 60 for the setting before the loop at
`0x1C9DF`): every 4 to 13 seconds sound 0x1B or 0x1C up to eleven squares along the party's row, on every level.
Port `tools/eotb2/loop.ts`. This corrects "not in the remake" in section 32's main-loop note.

## Conversations: pictures and the text window (2026-12-26)

Instruction 0xE3 (`0x276F9`) is the conversation: 0xD5 opens it, 0xD4 closes it, 0xD6 clears the text window, 0xD3
shows a picture, 0xF8 prints a text of TEXT.DAT and, with a label, waits, 0xD8 asks.

**A picture** (`0x6D5DE`; harness `rules_oracle/picture.py`, port `picture.ts`): 13 bytes of file name, a place (0 or
1), then x in columns of 8 pixels, y in pixels and flags, three words. The two places' widths, heights and positions are
the program's table at DS:14B7: place 0 is inside the view window, place 1 is as wide as the screen. A file is loaded
only when its name is not the one already loaded in this conversation; at place 0 a newly loaded one first gets the
frame (`BORDER`, its name at DS:1646) unless flag 1 is set. Flag 2 brings the picture in with a fade. Pictures are
`.CPS` files without colours of their own and are drawn in the level's. Several calls with waits (0xE5) between them
make the moving pictures.

**The text window** (`0x6CB3E`): everything printed during a conversation stays until it is cleared, the script's own
messages as well as the TEXT.DAT ones. Before this the remake showed only the TEXT.DAT lines and lost the rest behind
its own box.

In the remake the pictures, frames and clears are followed; a tick of a wait is taken as 55 ms (assumed); text and buttons
are placed as above.

**The dissolve** (flag 2; *code*, `0x6E080`): the piece's columns and rows are shuffled, then one pass per row puts one
pixel of every column, a row further on in the next column. It has no waits, so its length is the machine's. The remake
draws in that order with its own shuffles over 6 ticks (chosen).

## The doorway animation (0xE6 0xFE, 2026-12-26)

`0x6DA5A`, port `tools/eotb2/portal.ts`. Two pictures of the user's (names at DS:1667 and DS:166F): arch and pillar
shapes cut from the first, ten middle frames of 64 by 77 in the second. A first sight dissolves in over the view, stands
30 ticks, then the pairs listed at DS:1505 (arch frame, middle frame or none) follow at 2 ticks each with their sounds,
until a byte of 0x80 or more. *Confirmed* by the calls (`rules_oracle/portal.py`: 60 made-up lists, and the program's
own by hash). The remake plays it over the view as it is after the script; frames were looked at, and seen in a browser
started by a temporary hook. No playthrough has reached one: its squares ask for things the party must carry.

## Taking over the first game's party (2026-12-29): harness (`rules_oracle/transfer.py`), `tools/eotb2/transfer.ts`

Overlay unit at file offset 0x4C150 of `START.EXE` (segment of the unit; offsets below are inside it). The start menu's
"transfer" line calls +0x0EB4; offsets in the save are those of the first game's `EOBDATA.SAV` (33,101 bytes).

| Step | Where | What | Grade |
|------|-------|------|-------|
| read | +0x0000 | `EOBDATA.SAV`: the six member records (0x5B2), 0x40 bytes not used, the item records (7,000) | code |
| record | +0x0133 | bytes 0..0x1A as they are; 0x1F..0x32 to +0x21; the 27 carried words 0x77 to +0xDD; byte 0x1C sign-extended to the words +0x1D and +0x1B; byte 0x1D to +0x1F; status byte 1 keeps bit 0 only; food 100 | harness |
| face | +0x0133 | a negative portrait number (+0x24) becomes `-n + 0x2B` | harness |
| experience | +0x0133 | for each class of the member (DS:3262) the experience at +0x29 + 4k is cut to the limit at segment 0x2504 | harness |
| spells | +0x00C6 | the mage's known spells (first game +0x73, a bit each) to +0xD9 through the table at segment 0x2500; nothing memorised crosses | harness |
| choice | +0x0C17 | exactly four of those present; the others' records are emptied | screen not ported, rule code |
| items | +0x037F, +0x06D7 | only what the four carry. A type with a 0 at DS:16CE is dropped. The new record is a copy of record 1 of `ITEM.DAT`: flags (identified), icon, type, value; a mage scroll's value through the spell table, a cleric scroll's after adding 0x19 (no spell there: dropped); type 0x30 with value 5 dropped, else value kept and flags `(old & 0x3F) + 3`; type 0x12 gets icon 0x13; type 0x27 value less 1; the magic mark from the item kind (jump at +0x06B3); the name from the first record of `ITEM.DAT` with the same type and icon, else type; none: the item is lost with a message. The quiver's ring is converted thing by thing | harness |
| gift | +0x0FC0 | record 0x5D of `ITEM.DAT` once, to the first free pack place of the first member who has one; all full: the first member's first pack thing is given up | harness |

Vectors: 160 made-up saves with every table overwritten by made-up numbers (hashes of the member records and the item
table); null controls in `__tests__/transfer.test.ts`. 29 of the runs reach the full-pack case.

Remake differences: an item number past the save's records crosses as nothing; a broken quiver ring ends after 500
steps; the program's screen for the choice is replaced by two lists on the new-game screen.

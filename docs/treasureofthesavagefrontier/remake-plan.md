# Treasures of the Savage Frontier: remake plan

Round 1 (2026-12-26): what carries over from the Gateway remake. No remake
code yet.

## Harness

`tools/treasureofthesavagefrontier/oracle/`:

| File | What it does |
|---|---|
| `tsf.py` | Loads the overlay executable: resident root and all six overlay nodes at once, each hunk at its own address; rewrites the 59 overlay call stubs (`BSR.W manager; DC.B node, 0; DC.W offset`, in the data hunk) into `JMP`, in the order the `HUNK_OVERLAY` table gives (**confirmed**: every stub found carries the node number the table says) |
| `match.py` | Matches Gateway's routines to these by instruction shape and pairs their A4 offsets and calls (`build/tsf/match.json`) |
| `shim/gsf.py`, `run.py` | Runs a Gateway oracle unchanged on the Treasures routines and compares its output with Gateway's committed vectors. `TSF_NULL=1` turns the short branches of the routine under test about |

A4 is the data hunk + `0x7FFE`, as in Gateway, but Treasures also addresses
variables **above** A4.

## What carries over

Shape (instructions with all numbers masked), over the 282 Gateway routines
its oracles name: 179 identical, 39 nearly (0.9 and up), 30 loosely (0.7 and
up), 34 weak or not found. **Shape says nothing about behaviour.**

Vectors, the only thing that counts:

| Gateway oracle | Result on Treasures | Null control |
|---|---|---|
| `choice` | same, 600 of 600 | yes: 6 of 600 with branches turned about |
| `scrolls` | same, 500 of 500 | inconclusive (the branch flip changed nothing) |
| `moments` | differs: 155 of 174 | - |
| `monsters` | differs: 60 of 180 | - |
| `song` | differs: 22 of 124 | - |
| all the others (41) | **no verdict**: the harness did not get through | - |

"No verdict" is not "differs". The runs stop on a variable or routine the map
does not hold, or on a pointer the oracle did not set because Treasures keeps
it elsewhere. Each needs its own look.

Per module, routines by shape (identical / nearly / loosely / weak):

| Module | | Module | | Module | |
|---|---|---|---|---|---|
| ai | 41/6/3/6 | combat | 28/2/3/4 | creation | 28/6/2/2 |
| camp | 27/7/5/4 | money | 20/3/4/7 | training | 16/2/1/1 |
| spells | 14/4/3/1 | aim | 13/3/0/0 | temple | 13/3/2/3 |
| vm | 12/2/3/3 | modify | 11/3/3/0 | player | 10/2/0/1 |
| battlefield | 9/3/2/1 | view | 8/1/2/3 | weapon | 8/4/1/1 |
| script memory | 2/0/0/6 | move | 5/1/1/4 | overland | 5/0/0/2 |

## The script address space is different

Grade **code** (the address classifier `0x1A4E4` and the read routine
`0x1ADB4`). Gateway's scripts see words at `0x4B00`, `0x7A00`, `0x7C00` and the
script block at `0x8000`. Treasures accepts `1..0x334`, `0x401..0x800` and
`0x8000..0xB6B0`, and reports anything else. So every party and area word has
another address, and the read and write routines have another shape (6 of the 8
script memory routines match weakly or not at all).

## Round 2 (2026-12-26): script memory, view and step ported

All confirmed against the game's own routines under Unicorn on synthetic data.

- **Script address space** (`script-mem.ts`; `oracle/script_mem.py`,
  `vectors/script-mem.json`): classifier 0x1A4E4, read 0x1ADB4, write 0x1B7FA
  and the string pair. Blocks 1..0x334 (words), 0x401..0x800 (fields of the
  current character, records of 0x1B2 bytes), 0x8000..0xB6B0 (script bytes).
- **View** (`view.ts`; `oracle/view.py`, `vectors/view.json.gz`): 1,200 views
  equal on composer 0x3EA7E, and the wall (0x3E3B6), door (0x3E946) and square
  (0x3E4B4) queries. Gateway's walk over the squares is shared through
  `ViewRules`. Differences: no walls outside the map on any level; a tile is
  bank and index; the far row does not forget a front outside the map; its own
  backdrop (script word 8 is the hour). 240 wall set loads equal 0x3F22C: codes
  are not renumbered.
- **Forward step** (`rules.ts`; `oracle/move.py`, `vectors/move.json.gz`):
  1,500 cases equal 0x346C0 / 0x33ECE and clock 0x19886, only a side reading 1
  being passed (script words 3, 0x19, clock 5..11; position A4-0x2A3C / -0x2A3A,
  facing -0x2A38). Turning is code grade.

Not covered: script word 0x40 set (the composer draws an overhead map), word
0x13 clear (nothing is drawn), the backdrop routine used when A4-0x2A32 is set,
locked doors, the step scripts' exits (the 3A-0x3D readers), pixels.

Next (the shell entry): export art as `gsf:extract` does (`diskb/geo.glb`,
`DiskC/WallDef.glb`, `walls.tlb`, `diska/Walls.tlb`, `Sky.tlb`). Gateway's
palette and colour table are **not** byte-identical anywhere in the first data
hunk, so both must be located. The saved game is shorter than Gateway's (10,221
against 16,621 bytes) and Gateway's reader rejects it; it also opens with a
byte 2 and script words from offset 1, but its party layout is not decoded.

## Round 3 (2026-12-26): shell entry `tsf`, walking

`npm run tsf:extract`, then shell entry `tsf` (`remake/`): 29 dungeon maps,
walking and turning, the 3D view, save and load.

- **Palette** (confirmed, `oracle/palette.py`): 32 colours of 8 bits a gun at
  data A4-0x71D4, screen mode 3.
  > **Correction (round 4):** round 3 used the table at A4-0x7234, which is
  > mode 0's; its pictures had the wrong colours.
- **Sky colour** (confirmed): the 16 bytes at A4-0x7112, indexed by script word
  0x4BFD (open) or 0x4BFE (roofed), in 0x1A2A0; the floor colour is 8.
- **Start** (code): the new game sets x 7, y 13, facing north (0x4D8C4). Which
  map it loads is not traced.
- **Not the game:** the screen layout, the stand-in party, `[` / `]` to change
  maps, noon as the starting time. Sky and roof words are static script reads.
- Seen in the shell in a headless browser (walking and turning on map 16; save
  and load are tested in Node only). Pixels are not compared with the game.

## Round 4 (2026-12-26): colours and the start block

- **Colours.** The wall tiles have 5 planes; the tiles of `walls.tlb` use 26
  colour numbers. The wall set loader selects screen mode 3 (0x10056) and the
  mode switch 0x100C6 loads A4-0x71D4 for it (both run under the harness). The
  tiles were not drawn through the program's own drawing routine.
- **Start block** (code): the run-block routine takes script word 0x16 as the
  block; when it is 0 it loads 16 (0x10), or 4 while the flag at A4-0xF43 is
  set, which the new game clears (0x4D950). Block loader 0x1B006, block number
  in the byte at A4+0x2A0.
- **Not started:** the script commands, and the game's frame and font.

## Round 5 (2026-12-26): the script machine

- **Computing commands** (confirmed; `oracle/vm.py`, `vectors/vm.json.gz`,
  `vm.ts`): Gateway's generator, runner and port, pointed at this game's
  handlers (dispatcher 0x2A108). 29 commands equal: 0x00-0x0A, 0x13, 0x14,
  0x16-0x1B, 0x25, 0x26, 0x2A, 0x2F, 0x30, 0x32, 0x35, 0x3B, 0x3F, 0x40.
  Differences, now handled: an operand of kind 1 is the byte at its address
  (kind 3 the word); a division's remainder goes to script word 0x29; the IF
  commands skip other operand counts (measured; 1 and 25 not sampled).
- **Not ported:** 0x0D writes an engine word here (Gateway has no handler);
  0x2E and 0x31 read unmapped memory in the harness.
- **Static walk** (`census.ts`): 30 blocks from their five entry points, 20,588
  commands reached, none unknown. 13,277 are checked commands and 7,311 are
  not: mostly text (0x11 1,091, 0x12 1,862), wait for Return 0x1D (1,016),
  monsters 0x0B (601), clear-and-stop 0x23 (479), pictures 0x0E (450).
  (Corrected in place in round 8: this read 'party strength' and 'surprise'.)
- **The engine still runs no script.** Whether a protection question lies on
  the start block's way in was not examined.

- **Counted again (2026-12-28)** with the table read from the program: 20,540
  commands, 13,231 checked, 7,309 not. 48 fewer, because 0x20 and 0x23 end a
  script and the walk no longer runs on behind them.

## Round 6 (2026-12-26): scripts in play

`remake/script.ts` runs a block's entry, step and look scripts: on entering a
block entry, step, look; on a forward step the step script, the move, the look
script (Gateway's order; not re-traced here).

- **Run** (code grade unless the command is a checked computing one): print
  0x11, print page 0x12, new line 0x33, picture 0x0E, pause 0x3A, horizontal
  menu 0x2B, load script 0x20, load area 0x42 (the map). 0x31 is not reached by
  the static walk and stops the script.
- **Passed over** with operands taken from the executable's counts
  (goldbox-script.ts), so the script stays in step: 0x0B, 0x0C, 0x0D, 0x1C,
  0x1D (writes 0), 0x21, 0x22, 0x23, 0x24, 0x27, 0x2C, 0x2D, 0x2E, 0x34,
  0x36-0x39, 0x3C-0x3E, 0x41, 0x43. Which way a script goes after one of these
  is therefore not the game's.
- **Typed answers** (0x0F, 0x10): the script stops. Block 16 has none, so no
  protection question lies on the start block's script path; blocks 21 and 24
  ask for typed input (not read). Questions asked by the program itself before
  play are not run.
- **Saves** hold changed script bytes, the non-zero script words and the
  script's place; no text.
- **Seen in the shell** by player keys: text, menus, pictures, and the party
  leaving block 16 for block 51 (the wilderness, not drawn). No stairs to a
  second dungeon map were met.

> **Correction (round 7):** command names in this round and in round 5's count
> came from the other titles' tables. 0x1D is a wait for Return, 0x22 a yes/no
> question and 0x23 clear-and-stop: there is no party strength or surprise
> command among them. 0x2C is a delay, 0x21 loads a map, 0x31 is the second
> menu command, and 0x27 (treasure) was stopping the script, not passed. The
> change to block 51 came from passing over 0x23 and was not the game's.

## Round 7 (2026-12-26): the party, the waits and the colours

- **Commands** (confirmed, `oracle/text.py`, the handlers run by the
  dispatcher): 0x1D waits for Return (0x30F78); 0x22 asks yes or no (0x30E80)
  and sets the flags by comparing the answer with `Y` (corrected in round 8:
  0x1BD74 is the comparison, not a write, so nothing is stored); 0x23 clears the text window,
  redraws and stops. There is no handler for 0x1E, 0x1F, 0x29. The operand
  counts the handlers load agree with `goldbox-script.ts` (0x25-0x27, 0x2B,
  0x31 are lists whose last first operand counts the rest).
- **Colour marks** (confirmed, `oracle/text.py`, routine 0x276B2): `%` and one
  of `0-9A-F` sets the text colour and is not shown; 0 shows as 8, 6 and 7 as
  15, 11 as 3. The number stays for later text (area word +0x72); a new game
  sets 10 (code, 0x4D816).
- **Character record** (0x1B2 bytes; items 0x42, effects 10): the `.guy` files
  and the saved game parse to their exact lengths with Gateway's reader
  (confirmed). Saved game (writer 0x2F8FE): area letter, 0x800, 0x800, the long
  0x0000CA99, 0x668 bytes of script words, 8 + 1 + 1 bytes, 12 bytes of wall
  slots, member count, members (`remake/party.ts`).
- **recalculate** (0x24700, `oracle/items.py`): the program's own routine
  changes no byte of any saved character, so the record offsets and `ITEMS.DAT`
  (16 bytes a type, loaded at A4-0x19A8) are right; without their items the
  item count and weight change. Gateway's `recalculate` agrees in only 389 of
  600 made-up cases (mostly +0x19F; also +0x18A, +0x18B, +0x19E, +0x1A0, the
  damage dice, +0x1AA), so it is not shared; the port is not written, since
  nothing in the engine changes items yet.
- **Seen in the shell:** the saved party's names, armour class (60 - +0x19E)
  and hit points, green script text, a picture with a yes/no question.
- **Not done:** the game's frame and font; a way off block 16 (a search of
  3,800 states from the start reached no other block; it was not exhausted).

## Round 8 (2026-12-26): the commands by their handlers, and the way on

Every command the static walk reaches, from its handler (`commands.ts`; H ran
in a harness, C read from the listing):

| No. | Handler | Command | Operands | What it does | Grade |
|---|---|---|---|---|---|
| 00 | 0x27B40 | stop | 0 | end the script | H |
| 01 | 0x27BBA | goto | 1 | jump | H |
| 02 | 0x27BD6 | gosub | 1 | call | H |
| 03 | 0x27BEA | compare | 2 | set the six flags from two numbers or texts | H |
| 04 | 0x27CA2 | add | 3 | third = first + second | H |
| 05 | 0x27CA2 | subtract | 3 | third = second - first | H |
| 06 | 0x27CA2 | divide | 3 | third = first / second | H |
| 07 | 0x27CA2 | multiply | 3 | third = first * second | H |
| 08 | 0x27D6C | random | 2 | second = 0..first | H |
| 09 | 0x27DBC | store | 2 | write a number or text | H |
| 0A | 0x27E08 | pickMember | 1 | make a member current | H |
| 0B | 0x27FA6 | addMonsters | 3 | load monsters for a fight | C |
| 0C | 0x27E9E | showEncounter | 4 | set the distance and picture of an encounter | C |
| 0D | 0x27F62 | approach | 0 | one square closer, redraw | C |
| 0E | 0x28374 | picture | 1 | show a picture (0xFF: the view) | C |
| 0F | 0x28472 | inputNumber | 2 | typed number to an address | C |
| 10 | 0x284C4 | inputString | 2 | typed text to an address | C |
| 11 | 0x2853E | print | 1 | add to the text window | C |
| 12 | 0x2853E | printPage | 1 | clear the text window and print | C |
| 13 | 0x285E6 | return | 0 | return from a call | H |
| 14 | 0x28624 | compareBoth | 4 | flags from two pairs | H |
| 16 | 0x28692 | ifEqual | 0 | skip the next command unless the flag is set | H |
| 17 | 0x28692 | ifNotEqual | 0 | as above | H |
| 18 | 0x28692 | ifLess | 0 | as above | H |
| 19 | 0x28692 | ifGreater | 0 | as above | H |
| 1A | 0x28692 | ifAtMost | 0 | as above | H |
| 1B | 0x28692 | ifAtLeast | 0 | as above | H |
| 1C | 0x290F0 | clearMonsters | 0 | forget the loaded monsters and the things on the ground | C |
| 1D | 0x2947A | waitReturn | 0 | wait for Return | H |
| 20 | 0x28708 | loadScript | 1 | load another script block | C |
| 21 | 0x28A4C | loadMap | 2 | load a map and its walls | C |
| 22 | 0x29488 | askYesNo | 0 | yes or no; the flags compare the answer with Y | H |
| 23 | 0x29F1E | clearAndStop | 0 | clear the text window, redraw, end | H |
| 24 | 0x290F8 | encounter | 0 | with monsters: fight, treasure screen, flags compare the outcome with 0; without: vault (word 0x31), temple (word 0x14) or treasure screen | H (the fight branch), C |
| 25 | 0x29204 | onGoto | 2 + n | jump by index | H |
| 26 | 0x29204 | onGosub | 2 + n | call by index | H |
| 27 | 0x2928A | treasure | 4 + n | three money amounts, then n item blocks | C |
| 28 | 0x293F8 | rob | 3 | take a share of money and, by chance, items | C |
| 2A | 0x28D18 | readIndexed | 3 | third = value at first + second | H |
| 2B | 0x28F74 | menu | 2 + n | horizontal menu; chosen number to an address | C |
| 2C | 0x29F3E | delay | 1 | wait a while | C |
| 2D | 0x29B5A | engine | 1 | 1: redraw; 2: routine 0x1BE54 | C |
| 2E | 0x295B8 | damage | 5 | harm members | C |
| 2F | 0x28C9A | and | 3 | third = first AND second, flags | H |
| 30 | 0x28C9A | or | 3 | third = first OR second, flags | H |
| 31 | 0x28F74 | menu2 | 2 + n | the same handler as 0x2B | C |
| 32 | 0x294FA | findItem | 4 | does a member carry an item | H |
| 33 | 0x298E2 | newLine | 0 | next text line | C |
| 34 | 0x298A0 | passTime | 2 | advance the clock | C |
| 35 | 0x28DCC | writeIndexed | 3 | write at second + third | H |
| 36 | 0x299F6 | addCompanion | 2 | a companion joins | C |
| 37 | 0x2997E | findCompanion | 2 | place of the companion of a given name (0xFF: none) | C |
| 38 | 0x29B98 | program | 1 | 0: exit menu; 2: end of game; 3, 4: camp screens; 5: drop a member; 9: sheet, stop | C |
| 39 | 0x29948 | askMember | 1 | the player picks a member | C |
| 3A | 0x295AE | pause | 0 | wait by the game speed | C |
| 3B | 0x29A4E | findSpell | 3 | who has a spell memorised | H |
| 3C | 0x29F70 | shop | 1 | a shop with that item block; 0x63: vault, 0x62: temple | C |
| 3D | 0x29908 | repaint | 0 | redraw the party panel and picture | C |
| 3E | 0x29C6E | dropMember | 0 | the current member leaves | C |
| 3F | 0x29C8E | findEffect | 1 | does the current member carry an effect | H |
| 40 | 0x29CE2 | destroyItems | 4 | remove matching items | H |
| 41 | 0x29D80 | awardExperience | 2 | experience to able members, by their number of classes | C |
| 42 | 0x28B78 | loadArea | 4 | load a map and three wall sets | C |
| 43 | 0x294FA | findItem | 4 | the same handler as 0x32 | C |

- **Fight outcome** (confirmed, `oracle/text.py`): after a fight the treasure
  screen runs and the flags compare program word 0x7EC7 with 0; scripts test
  them at once. Vault, temple and treasure screens leave the flags alone.
- **Square stepped from** (code, 0x2A69C): before moving, the forward key
  stores the position in script words 0x17 and 0x18, and scripts put the party
  back from them. The remake now does (it had sent the party to the corner).
- **The way out of the start block** (code): it loads two other blocks. A walk
  toward one of them crosses encounters that put the party back when the fight
  is not won, and a walking search found no way round; the other opens only
  after that one. No typed answer, treasure or other command is involved. So
  **leaving needs fights**. The remake counts a fight as not won and says so.

### What fights need, beside Gateway's modules

Gateway's routines matched by shape in this program (`oracle/match.py`);
"globals" counts the data offsets those routines use and how many already pair
with one offset here. A match is not a passed oracle.

| Gateway oracle (module) | Routines | Same shape | 90 % | 70 % | Weak | Globals paired |
|---|---|---|---|---|---|---|
| addmonsters, monsters (`monsters.ts`) | 14 | 8 | 4 | 1 | 1 | 22 of 25 |
| battlefield | 15 | 9 | 3 | 2 | 1 | 62 of 65 |
| combat | 37 | 28 | 2 | 3 | 4 | 36 of 42 |
| attacks | 2 | 2 | 0 | 0 | 0 | 7 of 9 |
| ai (`turns.ts`, `sight.ts`) | 56 | 41 | 6 | 3 | 6 | 48 of 51 |
| player | 13 | 10 | 2 | 0 | 1 | 21 of 22 |
| choice, weapon | 19 | 11 | 4 | 3 | 1 | 49 of 51 |
| aim | 16 | 13 | 3 | 0 | 0 | 44 of 45 |
| missile | 8 | 6 | 1 | 0 | 1 | 7 of 7 |
| moments, effects, effects2 | 4 | 0 | 0 | 4 | 0 | 4 of 4 |
| spells | 22 | 14 | 4 | 3 | 1 | 38 of 192 |
| turning | 3 | 2 | 1 | 0 | 0 | 3 of 3 |
| after | 14 | 8 | 3 | 3 | 0 | 31 of 39 |
| itemuse | 10 | 5 | 2 | 2 | 1 | 24 of 28 |
| scripthurt | 6 | 5 | 0 | 1 | 0 | 16 of 168 |
| money | 34 | 20 | 3 | 4 | 7 | 23 of 26 |

Order for a first fight: `recalculate` (port), monster loading with MonCha,
battlefield, combat and attacks, the two sides' turns, the aftermath (word
0x7EC7). Spells and effects can follow.

## Round 9 (2026-12-26): the first two steps towards a fight

- **recalculate** (0x24700; `items.ts`; confirmed, `oracle/items.py`, 900
  made-up cases, all equal; the saved characters are left unchanged). A port
  beside Gateway's: it sums seven armour parts by the item's slot (not five),
  gives slots 4, 7 and 8 without protection a zero-base entry, gives no
  dexterity armour when byte +0x74 is 0, doubles or halves movement for effects
  0x27, 0x2A and 0xCE, keeps +0x19F at or above +0x125 and renumbers item types
  0x69 and 0x6A to 0x0C and 0x12. Nothing calls it yet.
- **Monsters** (confirmed, `oracle/monsters.py`: 60 records, 120 items, 80
  whole commands with 2,202 monsters). The stored layouts, the record converter
  and the effects are Gateway's; the item converter carries no name; the command
  0x0B adds: +0x147 is the place of the monsters' picture, from 9 (at most four
  pictures, then nothing loads), script word 0x44 brings monsters in out of
  action, and a size byte (+0xDE) over 4 is cut to 4. Difficulty 5 or more, or
  2, leaves hit points as stored; where the program keeps it is not traced (the
  remake uses 2).
- **In the engine:** 0x0B loads from the user's files, 0x1C, a shop and an
  encounter forget them; saves keep the commands, not the records. The fight is
  still counted as not won.

**Estimate to a first fight:** more than five rounds. About eight: battlefield;
combat and attacks; computer turns; player turns with aiming and weapons; the
aftermath and treasure; the fight screen; wiring and play. Spells, effects and
turning are about three more. This assumes the shape matches above turn into
passing oracles about as these two did; spells (38 of 192 globals) may not.

## Decision

1. **Own modules** for script memory and for whatever reads or writes named
   script words (the script machine's host, the fight's aftermath, training's
   and camp's words). No address table makes Gateway's `script-mem.ts` fit.
2. **Profile, module by module, earned by vectors.** A rules module of
   Gateway's is shared only once its own oracle passes on Treasures with the
   record offsets and table addresses moved; then its numbers go into a
   profile (as `tools/eotb/rules.ts` does) with Gateway's as the default, so
   Gateway's vectors and saves stay as they are. Until then it is a port of its
   own beside Gateway's. Nothing of Gateway's is touched in this round.
3. **Order:** script memory (own harness), script commands (operand counts are
   in `tools/shared/goldbox-script.ts`), the step and doors, the view; then
   shell entry `tsf`.

Not looked at: whether the saved party's record is laid out as Gateway's (the
monster vectors differ, which may be layout or rules).

# Game database, scripts, rooms and picture scripts of Elvira, Elvira II and Waxworks (Amiga)

Readers: `tools/shared/horrorsoft-world.ts` (database, scripts, rooms, mazes, what a room shows)
and `tools/shared/horrorsoft-picture-script.ts` (how a picture is put together); `tools/shared/horrorsoft-maze.ts` makes the walkers' maps of them. Packing and
pixels: `docs/horrorsoft-pkd-format.md`. Harness: `tools/shared/horrorsoft_oracle/`.

Addresses are those of the program `runit` when its hunks are laid one after another from
0x100000, each rounded up to 0x100 bytes (`horrorsoft_oracle/hunk.py`); three addresses are
Elvira / Elvira II / Waxworks. All numbers in the files are big-endian. "Later games" = Elvira II
and Waxworks.

Grades: **confirmed** = equal to the program's own routine under Unicorn; **code** = read from the
instructions; **measured** = true of every file; **hypothesis** = a guess.

## 1. Database (`gameamiga`, packed in Waxworks): confirmed

Loader 10868e / 1082be / 1077de.

1. Longs: number of items, 128, a number not needed here, number of texts, size of the texts; then the texts.
2. The items, numbered from 2. The program makes item 1, the player, itself (1063fc / 106726 / 106078).
3. Scripts up to a word that is not 0.

An item in the file: name (a text number, a long; not in Waxworks), adjective, noun, state, in
Elvira one word more, next item, first item inside, item it is in, 3 words (later games 1), class
bits, then a long that is not 0 when properties follow, each a word with its type, closed by 0.
Items are stored as a long two less than their number, -1 = none.

| Type | Elvira | Later games |
|---|---|---|
| 1 | room: two texts, a word | room: its script, a mask of 2 bits a side (0 no way, 1 open, 2 closed, 3 locked; N E S W up down), then an exit for each side that is not 0 |
| 2 | thing: 3 longs, a text, 3 words | thing: flags (long), text if bit 0, a word for each of bits 1 to 15; Waxworks: one text more |
| 3 | person: 6 words, a long | person: nothing |
| 4 | exits: 6 items, then 6 not used here | Elvira II only, a grid maze: script, width, height, levels, a word a square (2 bits a side, N lowest) |
| 7 | 2 words | - |
| 8 | the other side of a door | partner that gets the same state |
| 9 | 8 words, 4 items | 4 words |
| 255 | look in this item for a property that is missing here | same |

Elvira's exits name a room or a door; the way through a door is the door's own place, open when
its state is 0 (10719e, 107224).

## 2. Scripts: confirmed

A script: word 0, number, lines, a word that is not 0. A line: word 0; three words verb, noun, noun
(Elvira always, later games in script 0 only); commands; end mark (10000 in Elvira, 255 later).
Commands and small operands are words in Elvira and bytes in the later games.

The operands of each command come from a table of letters in the program, which our reader looks
up there: `I` item (kind word 1 subject, 3 object, 5 player, 7 a second person nobody ever sets,
9 the player's place; else an item), `T` text, `N` number, `B`/`F` variable or small number, the rest words. A number
30000 + n, or byte 255 then n, means the value of variable n. Command 198 / 87 / 87 is a remark
with one word, dropped at load.

Later games keep more scripts in `tables*` and `xtable*`. Which file holds which numbers: `tbllist`
(Elvira II: rows of 3 words behind 32 bytes; Waxworks: a name, then pairs of words) and `xtbllist`.

Running a script (1032c2 / 1034aa / 10359a): lines in turn. A command that is a test and fails ends
its line, the next line follows. An end command stops the script. The loop command makes the lines
below it run again for each item; a script called inside a loop ends that loop (code 106c76 and
confirmed). Dispatch 10351a / 1036fe / 1037d2.

### Commands of all three games

| Elvira | Later | What it does | Elvira | Elvira II | Waxworks |
|---|---|---|---|---|---|
| 0 | 1 | the player is in item A | 103990 | 1039e0 | 103ad0 |
| 1 | 2 | not so | 1039be | 103a0e | 103afe |
| 2 | 3 | A is carried or in the player's room | 1039ec | 103a3c | 103b2c |
| 3 | 4 | not so | 103a26 | 103a7e | 103b6e |
| 6 | 5 | A is carried | 103b0a | 103ac0 | 103bb0 |
| 7 | 6 | not so | 103b38 | 103aee | 103bde |
| 8 | 7 | A is in B | 103b66 | 103b1c | 103c0c |
| 9 | 8 | not so | 103b94 | 103b4a | 103c3a |
| 10 | 9 | A and B are in the same place | 103bc2 | 103b78 | 103c68 |
| 11 | 10 | not so | 103be6 | 103b9c | 103c8c |
| 12 | 11 | variable is 0 | 103c0a | 103bc0 | 103cb0 |
| 13 | 12 | not so | 103c26 | 103be0 | 103cd0 |
| 14 | 13 | variable = number | 103c42 | 103c00 | 103cf0 |
| 15 | 14 | not so | 103c6a | 103c30 | 103d20 |
| 16 | 15 | variable > number | 103c92 | 103c60 | 103d50 |
| 17 | 16 | variable < number | 103cba | 103c8c | 103d7c |
| 18 | 17 | two variables equal | 103ce2 | 103cb8 | 103da8 |
| 19 | 18 | not so | 103d10 | 103cee | 103dde |
| 20 | 19 | first variable < second | 103d3e | 103d24 | 103e14 |
| 21 | 20 | first variable > second | 103d6c | 103d5a | 103e4a |
| 22 | 21 | B is inside A, at any depth | 103d9a | 103d90 | 103e80 |
| 23 | 22 | not so | 103db4 | 103dae | 103e9e |
| 29 | 23 | chance in 100 (random) | 103e4e | 103dd6 | 103ec6 |
| 30 | 24 | A has property 3 (a person) | 103e6e | 103df6 | 103ed8 |
| 32 | 25 | A has property 1 (a room) | 103e9c | 103e08 | 103eea |
| 34 | 27 | state of A = number | 103ec0 | 103e2c | 103f0e |
| 47 | 30 | put A in the player's room | 103f98 | 103e84 | 103f66 |
| 48 | 31 | put A nowhere | 103fc2 | 103eae | 103f90 |
| 51 | 33 | put A in B | 104010 | 103f0a | 103fec |
| 56 | 36 | copy a variable | 104094 | 103f96 | 104078 |
| 59 | 39 | one number of A (its property 2) with all that is in it, into a variable | 1040c8 | 103fd0 | 1040b2 |
| 60 | 40 | variable = 255 | 1040ec | 103ffc | 1040de |
| 61 | 41 | variable = 0 | 104100 | 104014 | 1040f6 |
| 64 | 42 | variable = number | 104122 | 10402a | 10410c |
| 65 | 43 | add a number | 10413a | 104048 | 10412a |
| 66 | 44 | subtract a number | 104162 | 104072 | 104154 |
| 67 | 45 | add a variable | 10418a | 10409c | 10417e |
| 68 | 46 | subtract a variable | 1041b8 | 1040d0 | 1041b2 |
| 69 | 47 | multiply by a number | 1041e6 | 104104 | 1041e6 |
| 70 | 48 | divide by a number (0: nothing happens) | 104210 | 104130 | 104212 |
| 71 | 49 | multiply by a variable | 104218 | 104138 | 10421a |
| 72 | 50 | divide by a variable | 104248 | 10416e | 104250 |
| 73 | 51 | remainder of a number | 104250 | 104176 | 104258 |
| 74 | 52 | remainder of a variable | 104258 | 10417e | 104260 |
| 75 | 53 | random number into a variable | 104260 | 104186 | 104268 |
| 77 | 55 | put the player in A | 10428a | 1041ae | 104290 |
| 84 | 58 | put A where B is | 1042d2 | 1041da | 1042bc |
| 85 | 59 | state + 1 | 1042f8 | 104204 | 1042e6 |
| 86 | 60 | state - 1 | 104300 | 10420c | 1042ee |
| 87 | 61 | set the state (0 to 30000) | 104308 | 104214 | 1042f6 |
| 98 | 69 | end, answer 1 | 1043f0 | 1042c6 | 10437e |
| 105 | 71 | run another script | 104412 | 1042d2 | 1043b2 |
| 106 | 72 | run the lines below once for each item in A (with a class bit) | 10441a | 1042da | 1043ba |
| 119 | 76 | wait | 10444a | 1042fa | 1043da |
| 128 | 77 | the subject is set | 10446c | 104314 | 1043f4 |
| 129 | 78 | the object is set | 104490 | 104338 | 104418 |
| 136 | 80 | A and B are the same item | 1044de | 104366 | 104446 |
| 164 | 83 | start the script again | 104578 | 10438e | 10446e |
| 206 | 90 | find the place A is in | 104692 | 10440c | 1044ec |
| 207 | 91 | find the next item beside A | 10469a | 104414 | 1044f4 |
| 208 | 92 | find the first item in A | 1046a2 | 10441c | 1044fc |
| 219 | 94 | find the first item with these words | 1046b2 | 104424 | 104504 |
| 220 | 95 | find the next one after A | 1046ba | 10442c | 10450c |
| 224 | 96 | draw picture N in window W | 1046c2 | 104434 | 104514 |
| 226 | 98 | start an animated figure (number, window, x, y, colours) | 1046d2 | 104444 | 104524 |
| 227 | 99 | stop a figure | 1046da | 10444c | 10452c |
| 228 | 100 | stop all figures | 1046e2 | 104454 | 104534 |
| 243 | 115 | class bit of A is set | 10475a | 1044d6 | 1045d0 |
| 249 | 116 | set a class bit | 104764 | 1044e0 | 1045da |
| 250 | 117 | clear a class bit | 10476c | 1044e8 | 1045e2 |
| 257 | 121 | put A in a slot the picture scripts can ask about | 1047a6 | 104508 | 104602 |
| 260 | 124 | a test on the clock | 1047c6 | 104528 | 104622 |
| 261 | 125 | A is in the player's room | 1047d0 | 104532 | 10462c |
| 265 | 129 | a test on a signal from a figure | 1047f2 | 104554 | 10464e |
| 266 | 130 | set the two words for 94, 95 | 1047fc | 10455e | 104658 |
| 275 | 136 | state of A into a variable | 104844 | 10458e | 104688 |
| 280 | 139 | put A in B | 104880 | 1045d2 | 1046cc |
| 283 | 142 | a test on a click box | 1048b0 | 10460c | 104706 |

### Elvira only

| Command | What it does | Handler |
|---|---|---|
| 54 | word I of A's property 9 into a variable | 104038 |
| 55 | the other way | 104066 |
| 99 | end, answer -1 | 1043f6 |
| 100 | end, answer 1 | 1043fc |
| 135 | the name of A reads like this text (letters' case ignored) | 1044d4 |
| 176 | set the partner item in A's property 9 (one of four places) | 1045f8 |
| 177 | find that partner | 10461a |
| 178 | clear it | 104622 |
| 180 | find the room that way (through an open door only) | 104644 |
| 181 | direction in which door B lies from A | 10464c |
| 203 | negate the next command | 1048b8 |
| 251 | clear a bit of a variable | 104774 |
| 252 | set it | 10477c |
| 253 | it is set | 104784 |

### Later games only

| Command | What it does | Elvira II | Waxworks |
|---|---|---|---|
| 0 | negate the next command | 103704 | 1037d8 |
| 26 | A has property 2 (a thing) | 103e1a | 103efc |
| 28 | a flag of property 2 is set | 103e52 | 103f34 |
| 32 | swap the places of A and B | 103ec0 | 103fa2 |
| 34 | word I of A's property 9 into a variable | 103f26 | 104008 |
| 35 | the other way | 103f5e | 104040 |
| 37 | find the first item with these words | 103fc0 | 1040a2 |
| 38 | the same, in A only | 103fc8 | 1040aa |
| 70 | end, answer -1 (Waxworks: prints) | 1042cc | 104384 |
| 79 | number of A's name (Waxworks: of property 2's text) | 10435c | 10443c |
| 85 | find the room behind side D of A | 1043e4 | 1044c4 |
| 86 | side of A that leads to B | 1043ec | 1044cc |
| 141 | find A | 104604 | 1046fe |
| 143 | run A's own script (property 1, else a maze's) | 104616 | 104710 |
| 144 | open side D of room A, both ways | 10461e | 104718 |
| 145 | close it | 104644 | 10473e |
| 146 | lock it | 10466a | 104764 |
| 147 | close it | 104644 | 10473e |
| 148 | side D is open | 104690 | 10478a |
| 149 | it is closed | 10469a | 104794 |
| 150 | it is locked | 1046a4 | 10479e |
| 151 | keep an item under a number | 1046ae | 1047a8 |
| 152 | find it again | 1046b6 | 1047b0 |
| 153 | set a bit | 1046be | 1047b8 |
| 154 | clear it | 1046f0 | 1047ea |
| 155 | it is clear | 104724 | 10481e |
| 156 | it is set | 10472e | 104828 |
| 157 | value of property 2 into a variable | 104738 | 104832 |
| 158 | the other way | 104740 | 10483a |
| 164 | always false in Waxworks | 104814 | 1048ea |
| 165 | set the maze square | 104826 | 1048f4 |
| 166 | maze square into a variable | 104834 | 1048fc |
| 167 | open a wall of the maze, both sides | 104852 | 104904 |
| 168 | close it | 10488c | 104914 |
| 169 | lock it | 1048c6 | 104924 |
| 170 | close it | 104900 | 104934 |
| 171 | wall is open | 10493a | 104944 |
| 172 | it is closed | 104944 | 10494a |
| 173 | it is locked | 10494e | 104950 |
| 176 | set one side of a wall only | 104970 | 10496e |
| 179 | A has these words | 1049d2 | 1049aa |
| 180 | set a bit of the second set | 1049dc | 1049b4 |
| 181 | clear it | 104a0c | 1049e6 |
| 182 | it is clear | 104a3e | 104a1a |
| 183 | it is set | 104a46 | 104a24 |

In Waxworks 165 to 170 and 176 read their operands and do nothing (code), 143 runs a room's script
only, and 171 to 173 fail without reading theirs (no script uses them). Every other command we met
shows, plays, prints or waits; its operands are stepped over (code).

All the tests and changes above are confirmed except: 29/23, 75/53, 260/124, 265/129 and 283/142,
whose answer needs a running game (code), and the figures' own movement.

## 3. What a room shows: confirmed

- A new game runs script 101 (1093fa / 109452 / 108bf2). It sets the first room: 876, 854, 311.
- Variable 150 is the facing: 0 N, 1 E, 2 S, 3 W; Elvira counts 0, 6, 4, 2.
- Entering or turning runs script 7 (Elvira: 5, then 9). It ends in command 96 / 224 with window 4,
  the scene: the last picture asked for is what is seen, with the variables, bits and slots it had then.
- `roomView` starts from the memory after script 101. `unsure` lists commands whose answer only a
  running game has; they count as failed. `gated`: one of them stood before a picture. `endless`:
  the scripts wait for the player or call each other for ever; the program does the same.

## 4. Grid mazes and doorways (Elvira II)

Two items hold mazes, 744 and 760. Squares count from 1, west to east, north to south, level by
level; the party's square is a word at 10632a, one step at 105a00 (code). A maze runs the same
script 7. The mazes' squares are confirmed (loader).

A room next to a maze has the maze as the exit of one side. The square is only in the scripts: a line
"variable 0 = square, put the player in the room" (commands 13, 55). `doorways()` pairs the two and
finds 23 rooms, 22 with a square. Confirmed: from each of the 22 squares the program's script puts
the player in that room. Measured: each of these squares has exactly one open side, the one facing
away from the room, and the maze has a wall on the room's side until play opens it. For room 452,
above maze 744, no script names a square.

## 5. Picture scripts: confirmed

First file of a zone, unpacked: a long at 8 leads to entries of 20 bytes of which the program uses the
second: number of pictures, number of figures, two table offsets. A row has 8 bytes: script number, fill
colour, offset of the script. Colours: a long at 4, 16 words a bank, 3 bits a colour. The scripts are
words, ended by 0 (measured: with the lengths below every script ends where the next begins).

A picture request (11c8ec / 11b5d2 / 11be2c) fills the window and runs the script (11cc88 / 11b9ce /
11c28e; handlers in tables 11f7a8 / 11ec86 / 11f4e6, lengths in 11f88c / 11ed76 / 11f5e6). The scene
is window 4: 224 x 127 at (48, 3) (windows 11f64e / 11eb08 / 11f390).

Elvira's numbers above 11 are one higher than the later ones, and differ more from 35 on.

| Elvira | Later | Words | What it does | Elvira | Elvira II | Waxworks |
|---|---|---|---|---|---|---|
| 2 | 2 | 1 | run another picture script (Waxworks: also of another zone; negative = the variable's value) | 11e31e | 11d04e | 11d83e |
| 3 | 3 | 5 | start a figure: window, number, x, y, colours | 11e35e | 11d08e | 11d900 |
| 5 | 5 | 2 | go on with the next command only if variable = number | 11e1de | 11cf0e | 11d6e2 |
| 6 | 6 | 1 | ... if the slot's item is where the party is | 11e1f6 | 11cf26 | 11d6fa |
| 7 | 7 | 1 | ... if it is not | 11e208 | 11cf38 | 11d70c |
| 8 | 8 | 2 | ... if the slot's item is in the other slot's item | 11e21a | 11cf4a | 11d71e |
| 9 | 9 | 2 | ... if the slot's item has this state | 11e230 | 11cf60 | 11d734 |
| 10 | 10 | 4 | draw a piece: number (later games: negative = the variable's value), x in 8 pixels, y, flags 1 mirrored, 2 colour 0 too | 11d576 | 11c26e | 11c9d2 |
| 11 | 11 | 1 | start a figure when this one ends | 11e47e | 11d1ae | 11da26 |
| 13 | 12 | 1 | wait | 11e014 | 11cd2a | 11d50a |
| 14 | 13 | 1 | move the figure by x | 11e074 | 11cd96 | 11d576 |
| 15 | 14 | 1 | move it by y | 11e088 | 11cdac | 11d58c |
| 16 | 15 | 1 | send a signal | 11e2d4 | 11d004 | 11d7d8 |
| 17 | 16 | 1 | wait for a signal | 11e2b4 | 11cfe4 | 11d7b8 |
| 18 | 17 | 1 | wait until a figure ends | 11e496 | 11d1c6 | 11da3e |
| 19 | 18 | 1 | jump, in bytes from the next command | 11e25c | 11cf8c | 11d760 |
| 20 | 19 | 0 | start again | 11e038 | 11cd5a | 11d53a |
| 21 | 20 | 2 | begin a loop: the count, and a word the program counts down in | 11e1aa | 11ceda | 11d6ae |
| 22 | 21 | 1 | end of a loop: distance back to its 20 | 11e1ae | 11cede | 11d6b2 |
| 23 | 22 | 1 | colours 0 to 15 from a bank of the file | 11d504 | 11c230 | 11c9a4 |
| 24 | 23 | 1 | order in which the figure is drawn | 11e09e | 11cdc2 | 11d5a2 |
| 25 | 24 | 4 | next picture of the figure: piece, dx, dy, flags | 11dfce | 11ccd0 | 11d4ba |
| 26 | 25 | 0 | the figure disappears | 11e264 | 11cf94 | 11d768 |
| 27 | 26 | 5 | set a window: number, x and width in 16 pixels, y, height | 11e5d2 | 11d302 | 11db7a |
| 28 | 27 | 0 | stop all figures | 11e5ea | 11d31a | 11db92 |
| 32 | 31 | 1 | draw into this window from here on | 11e864 | 11d5a8 | 11dd50 |
| 38 | 35 | 2 | fill a window with a colour | 11e9c4 | 11d6ea | 11de76 |
| 40 | 36 | 2 | run a picture script in a window (no script of the games does) | 11eb30 | 11d86a | 11dff6 |
| 41 | 37 | 2 | set one colour | 11eb44 | 11d87e | 11e00a |
| 51 | 38 | 1 | go on only if the variable is not 0 | 11e1c8 | 11cef8 | 11d6cc |
| 52 | 39 | 2 | set a variable | 11ebd4 | 11d8ec | 11e05a |
| 53 | 40 | 2 | add to it | 11ebde | 11d8f6 | 11e064 |
| 54 | 41 | 2 | subtract from it | 11ebf2 | 11d90a | 11e078 |
| 56 | 42 | 2 | wait until variable = number | 11ec08 | 11d91e | 11e08c |

Later games only:

| Command | Words | What it does | Elvira II | Waxworks |
|---|---|---|---|---|
| 43 | 1 | go on only if the bit is set | 11d94c | 11e0ba |
| 44 | 1 | go on only if it is clear | 11d962 | 11e0d0 |
| 45 | 2 | set the fifth bitplane of a window to 0 or 1: 1 = colours 16 to 31 | 11d98c | 11e0fa |
| 46 | 1 | colours 16 to 31 from a bank of the file | 11da1c | 11e18a |
| 49 | 1 | set a bit | 11d978 | 11e0e6 |
| 50 | 1 | clear a bit | 11d982 | 11e0f0 |
| 55 | 3 | move the next command's x and y when a click box exists | 11dbce | 11e2b4 |
| 56 | 0 | a 320 x 200 picture for the whole screen | 11dbea | 11e2d0 |
| 57 | 0 | its colours | 11dcb4 | 11e39a |
| 58 | 0 | a variable from tables in the program (not looked into) | 11dcd6 | 11e3bc |
| 59 | 0 | never do the next command | 11dd8c | 11e472 |

The rest: 1 and 4 fade (3 words), 28, 29, 51, 52 sound, 30 speed, 32 keep the scene, 33 and 34 the
pointer, 47, 48, 54 nothing, 53 dissolve; Waxworks 60 stop a figure, 61 full-screen pictures, 62 fade
out, 63 nothing (code).

- An empty slot: Waxworks answers yes, the others look at address 0 (code). We say no and note it.
- Command 22 sets Elvira's colours 13 to 15 to three fixed ones unless 1000 is added (11d504). Bit 7
  means a second set used by the fades only (Elvira, Elvira II).
- In Waxworks a piece number 0 leaves the script pointer on the 0, which ends the script (11c9d2).
- 15 Waxworks zones have no second file. The program then takes that of zone 18 for zones below 85,
  of zone 94 above (11aac4, from 11aafa on): `secondFileZone`.
- A script that sets no colours keeps those of the picture before. `ownPalette` is false then, and we
  show the zone's first bank (hypothesis, for looks only).
- After command 36 the program puts a fill (35) off to the next frame; we do it at once.
- Figures are drawn later, by a timer. `drawFigures` shows them as they first appear (code, not
  compared with the program).
- Not composed: full-screen pictures (56, 61), dissolves, fades, the darkening of variable 293 /
  70 and 71 (code 11bfc0).

## 6. Checks

| | Elvira | Elvira II | Waxworks |
|---|---|---|---|
| Items, loader | 875 of 875 | 853 of 853 | 1,759 of 1,759 |
| Database scripts | 357 of 357 | 329 of 329 | 76 of 76 |
| Script files | - | 8 of 8 | 20 of 20 |
| Rooms seen each way | 1,496 of 1,496 | 668 of 668 | 5,513 equal, 1 different, 6 random, 64 endless in both |
| Maze squares seen each way | - | 2,399 of 2,399 (a tenth of all) | - |
| Made-up scripts, 1,500, seed 23 | all equal | all equal | all equal |
| Pictures of rooms and mazes, pixels and colours | 330 of 330 | 2,558 of 2,558 | 2,434 of 2,434 |
| Other picture scripts, all variables 0 | 249 of 249 | 367 of 368 | 1,657 equal, 172 without verdict |
| Made-up picture scripts, 1,500, seed 5 | all equal | all equal | all equal |

- The different room view in Waxworks is the program's own fault. Offsets of properties are 16 bits. A
  property made while script files are loaded lies past 64 KB (offset 12ec8 in this case), is written
  and is lost. Our reader keeps the property; one variable differs, the picture is the same.
- With other made-up scripts (seed 11) one of Elvira II's 1,500 differs: command 85 for a side after the
  last exit reads what lies behind the list. We answer "nowhere".
- Elvira II's one different picture is a full-screen one (9900), which we do not compose.
- Without verdict: Waxworks scripts whose piece numbers sit in variables another script sets. Run
  alone they make the program draw pieces that do not exist, and it stops.
- Random answers, the clock and click boxes are not compared: both sides take them as failed.
- Sound, timing, figures and the running game (screen, pointer) are not compared.

The controls change one thing and must fail: a bit in the database, the facing, a variable, the
scene window moved one row. A few cases pass a control because the change does not reach them (about
one in seven of the made-up scripts).

## 7. How this was made

Looked at: the three `runit` programs (disassembly and runs under Unicorn), the games' database,
script, list and picture files, our own reader of packed files with its page, and a table of hashes
and picture numbers made by our earlier readers, used only to find differences. Where the two
differed the program was run.

Not looked at: the earlier readers, their tests and pages, any other project's code or description of
these formats, manuals or solutions. Commands are named after what their handlers do. The part of the
games that asks a question out of the manual was not traced or run. Texts were compared by the program
or by number and not printed.

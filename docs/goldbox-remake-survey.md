# Gold Box (Amiga): survey for a shared remake engine

2026-12-25. Titles: Champions of Krynn (CoK), Death Knights of Krynn (DKK),
Gateway to the Savage Frontier (GSF), Treasures of the Savage Frontier (TSF),
The Dark Queen of Krynn (DQK). All offsets are file offsets in the game's
executable (`game`, `game`, `GateWay`, `Treasure`, `The Dark Queen of Krynn`).

Grades: **confirmed** = closed data check with a control; **code** = read from
the disassembly; **hyp** = hypothesis. Nothing here has been run in a harness.

## Executables

| Title | Shape |
|---|---|
| CoK | about 100 hunks, one module each; each module loads its own A4 (its string base) |
| DKK | the same layout |
| GSF | one code hunk (272 KB) and data; calls through an A4 jump table |
| TSF | 37 hunks with `HUNK_OVERLAY`; A4 jump table |
| DQK | one code hunk (344 KB) and data; A4 jump table |

## Script language

Each executable has a command dispatcher (opcode to handler) and a separate
skip routine (used when an `IF` is false), each with its own jump table.

| Title | Dispatcher | Operand loader | Skip routine | Skip table |
|---|---|---|---|---|
| CoK | `0x17DCC` | `0x431EC` | `0x45B06` | `0x45A84` |
| DKK | `0x1483E` | `0x3F25E` | `0x41844` | `0x417C2` |
| GSF | `0x1E744` | `0x0BC3E` | `0x0D6FE` | `0x0D67C` |
| TSF | `0x16494` | `0x06A20` | `0x08454` | `0x083CA` |
| DQK | `0x25990` | `0x24CB2` | `0x13F10` | `0x13E8C` |

The tables in `tools/shared/goldbox-ecl-exe.ts` are what the handlers load.
**Confirmed** for CoK, DKK and GSF: every entry point of every script walks
with 0 unknown opcodes and 0 lost jumps, while the previously used table does
not (CoK 34 unknown, 225 lost; DKK 1,402 unknown, 277 lost; GSF 110 lost).
TSF and DQK walk cleanly before and after; their tables are **code**. For DQK
the handler counts equal the skip routine's on every opcode.

Operand counts that differ between titles (`v n`: n fixed operands, the last
one counting a further list; `-`: the handler takes nothing):

| Opcode | CoK | GSF | DKK | TSF | DQK | Name (from the DOS reimplementation, not verified) |
|---|---|---|---|---|---|---|
| `0C` | 3 | 3 | 4 | 4 | 4 | set up monster |
| `15` | v3 | v3 | v3 | v3 | v3 | vertical menu |
| `1D` | 1 | - | - | - | - | party strength |
| `1F` | - | - | 1 | - | 1 | |
| `21` | 3 | 3 | 3 | 2 | 2 | load files |
| `22` / `23` | 2 / 4 | - / - | - / - | - / - | - / - | surprise |
| `27` | 8 | 8 | v4 | v4 | v4 | treasure |
| `29` | 14 | - | - | - | - | encounter menu |
| `2C` | 6 | - | 1 | 1 | 1 | parlay |
| `31` | 0 | - | v2 | v2 | v2 | |
| `32` | 1 | 4 | 1 | 4 | 1 | find item |
| `34` / `36` | 2 / 2 | 2 / 2 | 2 / 2 | 2 / 2 | 2 / 2 | clock / add NPC |
| `37` | 3 | 3 | 3 | 2 | 2 | load wall pieces (CoK, GSF, DKK) |
| `40` | 1 | 4 | 1 | 4 | 1 | destroy items |
| `41` | 2 | | 2 | 2 (`42`-`44`: 4) | 2 | |

The CoK and DKK/GSF skip routines do not agree with their own handlers on
`34`, `36` and some others (an original-game fault that only matters if a
script puts such a command after an `IF`); a port should follow the handlers.

Per-opcode handler offsets for the commands that change the world:

| Opcode (role) | CoK | DKK | GSF | TSF | DQK |
|---|---|---|---|---|---|
| `09` write memory | `4DB8C` | `455EA` | `1CB64` | `14148` | `25072` |
| `0B` load monster | `4DDC4` | `45844` | `1CCF2` | `14332` | `15202` |
| `20` other script | `4E6B4` | `46258` | `1D36E` | `14A94` | `146DC` |
| `24` combat | `1590A` | `130C2` | `1D98C` | `15484` | `25490` |
| `27` treasure | `15D8E` | `13464` | `1DB24` | `15616` | `14A62` |
| `36` add NPC | `176A6` | `13D4A` | `1E2A4` | `15D82` | `1583A` |
| `40` destroy items | `17D08` | `1432E` | `1E6A6` | `1606E` | `15896` |

(all hex file offsets; the role names are the DOS reimplementation's, **hyp**
until each handler is read).

### What a TypeScript VM needs

- One interpreter with a per-title count table (above) and load-wall rule.
- Operand kinds: byte, word, memory reference, packed inline string.
- A 16-bit address space: the block at `0x8000`, plus variables. Reads and
  writes outside the block go through one routine per title that maps
  addresses to engine fields, party and character record included (GSF write:
  `0xC7C0`). This map is **not decoded** and is the main unsolved part.
- Compare flags, the `IF` skip, a call stack, `ON GOTO` tables.
- Host calls: text, menus, number and string input, pictures, monsters,
  combat, treasure, map and script loading.
- Scripts compare typed words in places. Those words are never to be written
  into code, tests or documents.

## Main routines found (code)

| Role | CoK | DKK | GSF | TSF | DQK |
|---|---|---|---|---|---|
| wall load / draw | `14852` / `13BD0` | not traced | not traced | not traced | `42A64` / `42092` |
| save game (file name references) | not found | not found | `23A40`, `23F9A` | `1BA62`, `1C5B4` | `2C5BC` |
| exploration command line | `5A8B6` | `51E76` | not found | not found | not found |
| encounter menu / fight end | `16752` / `1710C` | | | | `26074` (menu) |
| camp message | | | `20F4` | | |

Character records: monster files hold them (`MonCha`: 422 bytes in GSF/TSF,
variable and longer in DQK; CoK 409 and DKK 216 in the DAX files, name at 0).
Field layouts are not decoded. Combat rules, movement rules, spells and
encounters are **not traced** in any title.

## Which title first

**Gateway to the Savage Frontier**, then TSF, then CoK.

- GSF is one C-compiled hunk, so calls and strings are easy to follow; CoK and
  DKK are about 100 Pascal modules each, and TSF uses overlays.
- Its scripts walk cleanly, its maps and wall textures export, its images are
  decoded, records have fixed sizes.
- It shares the container and most of the script language with TSF and with
  the Curse / Secret family.
- Still to prove for GSF: its wall composition from its own draw routine (the
  textures are by analogy), the memory map, character record, combat.

Champions is the other candidate: its walls are now exact and its script
table is v1.1-like, but its module layout makes every trace dearer. DQK is the
hardest (variable maps, packed text, the largest engine).

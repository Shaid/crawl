# Gold Box on the Amiga: `.dax` archives and level scripts

Code: `tools/poolofradiance/amiga/dax-archive.ts`, `tools/shared/goldbox-script.ts`, tests next to them.
Addresses below are in an image of the program's hunks loaded at 0x10000, each hunk rounded up to 16 bytes.
"Harness" means the game's own routine was run under Unicorn and compared; "code" means it was only read.

## Pool of Radiance's `.dax` archives

All numbers big-endian (directory reader 0x23B80 / 0x23BF4).

| Offset | Size | Meaning |
|---|---|---|
| 0 | 2 | length of the directory in bytes (`headerSize`) |
| 2 | 10 each | entry: id (2), offset (4), packed length (2), unpacked length (2) |
| 2 + `headerSize` | | packed blocks; an entry's offset counts from here |

The unpacker (0x51256) works backwards, from the end of the packed block and of the output. The last long is
the unpacked size, the long before it a checksum, and before that come the bit longs. The first bit long is
only partly filled; its highest set bit marks the end. All bit longs XORed with the checksum must give 0.

| Bits | Step |
|---|---|
| `00` + 3 | 1 to 8 literal bytes |
| `01` + 8 | copy 2 bytes, 8-bit distance |
| `100` + 9 | copy 3 bytes |
| `101` + 10 | copy 4 bytes |
| `110` + 8 + 12 | copy count + 1 bytes, 12-bit distance |
| `111` + 8 | count + 9 literal bytes |

Harness: the program's unpacker gives the same bytes as ours for all 843 entries of the user's files and for 400
made-up blocks. Controls: with one expected byte changed 0 of 400 agree, and a changed checksum leaves by the
program's error exit (0x51324).

## Script blocks

Pool of Radiance and Champions skip two bytes in front of every block (0x1881E, 0x4AEB2), and so does Death
Knights (0x488AE). Treasures drops them only if they are 88 13 (0x1B1E0). The others have none.

Addresses in a script count from 0x8000, in Pool of Radiance from 0x9900 (0x1863C). Champions and Death
Knights run with a counter that starts at 0x3500 and take 0x4B00 off every address, which is the same as 0x8000.

A block opens with five one-operand reads, normally four bytes each: three routines the engine calls while the party walks
or camps, one for a broken rest, and the entry point.

### Operands

| Kind | Bytes | Meaning |
|---|---|---|
| 0 | 2 | a byte |
| 1, 3 | 3 | the value at an address |
| 2 | 3 | a word |
| 0x80 | 2 + n | packed text of n bytes |
| 0x81 | 3 | text at an address |

Any other kind is read as two bytes. None occurs in the walked scripts. In Champions and Death Knights the loader also
treats kinds 4 and 5 as text (code); they do not occur either. Jumps use the two address bytes whatever the kind.

### Commands

The operand counts are in the `OPCODE_TABLE_*` constants, one per game. Three points matter to a reader:

- **Counted commands** (menus, jumps by index, the later games' treasure): the last fixed operand says how many
  more follow. The program steps back one byte and calls its operand loader again.
- **IF** (0x16 to 0x1B): when the condition fails, the program jumps over the next command with a second list of
  counts. In all games but Pools of Darkness and Dark Queen this list disagrees with the handlers for some
  commands: menus and jumps by index count 0, "companion joins" 1 instead of 2, and so on (`skip` in the tables).
  Such an IF would land inside a command. **No IF in the user's scripts stands in front of one of them.**
- **Ends of a script:** 0x00, 0x13 (return), and 0x20, which loads another block and stops this one; in Pools of
  Darkness, Dark Queen, Death Knights and Treasures also 0x23. Command 0x38 ends the script for some values of
  its operand; the walk goes on behind it, so it can only reach too much.

Secret and Champions have an empty handler for 0x3C which does not even step on, so the command would hang
the game. It is left out of their tables and not used.

Names in the tables are our own. `command 0xNN` means the length is known and the purpose was not worked out.

Harness, all nine programs, dispatcher, handlers, operand loader and skip routine being the game's and
everything else stubbed:

| | made-up commands | commands out of the user's scripts |
|---|---|---|
| same place afterwards | 15,449 of 15,450 | 6,891 of 6,916 |
| the rest | one 0x38 that ends the script | all 0x38 that end the script |

The made-up commands use every kind of operand and include IFs with the command they jump over. Controls: a place
one byte further on agrees with only that one 0x38, and with the table of Pools of Darkness 39 of 199 commands
go wrong in Curse and 55 of 199 in Gateway.
Only the place after a command and the stop flag were compared, not what commands do.

`readOperandCounts(exe)` derives both lists from the user's program by the shape of its two switches (Curse,
Secret, Pools of Darkness, Dark Queen, Gateway); the tests compare it with the tables. The other four
programs are built differently and rest on the harness.

### The walk

`reachabilityScanWallsets` follows both ways of every IF, every branch of a jump table, and calls. Over all 280
blocks of the nine games it meets no unknown command and never loses its place. In Pool of Radiance a jump table is
sometimes followed by data. The program would run into it only with an index beyond the table, so the walk tries
that way last and drops it if it cannot be script (`dataBehindTables`). That rule is ours, and short data that
happens to look like script would still pass.

### Wall sets

| Games | Command | Operands used |
|---|---|---|
| Pool of Radiance, Curse, Secret, Champions, Death Knights, Gateway | 0x37 | 0, 1, 2 |
| Pools of Darkness, Dark Queen | 0x21 | 1, for all three slots |
| Treasures | 0x42 | 1, 2, 3 |

0xFF and 0x7F are special to the loaders; they are passed on as they are.

`findWallsetBindings` takes the first constant it meets for each slot. A block can load different walls at
different times, so this is a **guess** at a level's walls. Where a block has several, the order of the walk decides.

In Treasures a switch in the program (0x28798) replaces the numbers of 29 maps. `readTreasureWallsets` finds it by
its shape and reads the user's program. Harness: equal for all 256 map numbers; with a neighbouring map's
numbers only 4 of 29 agree. The wall loader then turns number 0x0F into 0x20 (0x3F278, code).

## How this was made

Written from the nine games' own programs, with capstone for reading and Unicorn for running, and from
measurements on the user's files. Our earlier ports of Gateway and Treasures were used, and three of our file
readers for the other archives (`goldbox-glib.ts`, `goldbox-dosdax.ts`, `export-view.ts`).

Not looked at: the older Gold Box modules and pages of this repository, any third-party source or page about
the format, manuals and clue books. One thing to know: the header comments of `goldbox-dosdax.ts` and
`goldbox-glib.ts` outline Pool of Radiance's `.dax` in a few words and name a third-party program. They had been read before
the unpacker was written; every fact above was taken from the addresses given.

The result was compared with hashes of the older code's output, only to find differences.

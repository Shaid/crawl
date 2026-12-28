# MM3.CC, the archive of the DOS version

Reader: `scripts/mm3lib/cc_dos.py`. Tests: `scripts/mm3lib/test_cc_dos.py`.

Addresses are offsets in the program's file segment. That segment starts at 0x124F0 of the load image of `MM3.EXE` after
it has been unpacked. Everything here is read from the program (code) and checked by running it (harness), unless it
says "measured", which means counted on the user's file.

## Directory

All numbers are little endian unless noted.

| Offset | Size | Content |
|---|---|---|
| 0 | 2 | number of entries, plain |
| 2 | 8 per entry | directory, scrambled |

Each byte of the directory is rotated left by 2, then a key is added. The key starts at 0xAC and grows by 0x67 with every
byte (0x1BC).

| Entry offset | Size | Content |
|---|---|---|
| 0 | 2 | hash of the file name |
| 2 | 3 | offset in the file |
| 5 | 2 | size in the file |
| 7 | 1 | not read by the program; 0 in all entries (measured) |

Measured: 558 entries. They lie one after the other in directory order, from the end of the directory to the end of the
file.

## Names

The archive holds no names. The hash (0x28D) starts at 0. For each character: clear bit 7, subtract 0x20 if it is 0x60 or
more, rotate the hash left by 9 bits (a byte swap, then one bit), add the character. The program takes the first entry
with the same hash.

Of the 185 full file names found so far in the program's strings that hash to an entry, chance would explain about two. A
control with a rotation by 8 finds 1. Names built from a format string (numbered files) hit too. The names that miss are
kept in `MM3.CUR`, are files on disk, or are not names at all. About 320 of the 558 entries have a name this way; the
count includes a few chance hits.

## Which archive, and stored or packed

`MM3.CUR` (the running game) has the same directory format. The loader (0x250) picks the archive by the name alone: a name
that starts with `MAZE` is looked up in `MM3.CUR`, every other name in `MM3.CC`.

**The archive has no mark for a stored entry, and the program does not test for one.** Everything from `MM3.CUR` is used as
it is; everything from `MM3.CC` is unpacked.

Two entries of `MM3.CC`, the first two, are plain bytes all the same. Their hashes fit none of the names in the program's
strings. If they are asked for by a made-up name with the right hash, the program unpacks them into nonsense. So the
program most likely never loads them (a guess: names could be built in a way not looked at).

The reader needs a rule of its own. It calls an entry packed when its stream gives exactly the size in its head and ends
there with less than one byte left over. All 556 packed entries fit. The two stored ones run out of data, and none of the
240 entries of `MM3.CUR` is taken for a packed one.

## Packed entry

| Offset | Size | Content |
|---|---|---|
| 0 | 2 | the bytes the window is filled with |
| 2 | 2 | size after unpacking, **big endian** |
| 4 | | stream, bits read from the top of each byte down |

The method is LZSS with an adaptive Huffman code, both published methods.

- Window of 4,096 bytes. Writing starts at place 4,036 (4096 - 60).
- 314 symbols: 0 to 255 are bytes, 256 to 313 are copies of 3 to 60 bytes.
- The tree starts with a count of 1 for every symbol and joins neighbours in order. After each symbol the counts from its
  leaf to the root go up by 1, and a node first changes places with the last node that has a smaller count.
- After a copy symbol comes the distance, minus 1, as 12 bits. Its upper 6 bits have a fixed prefix code. In rising order,
  1 value has a code of 3 bits, 3 have 4, 8 have 5, 12 have 6, 24 have 7 and 16 have 8. The lower 6 bits follow as they
  are. The reader builds the two 256-byte tables from this rule; they equal the program's (0x28DC and 0x27DC).
- The program stops when the size is reached. A copy that runs over it is cut.

The fill is a pair of bytes in the program. Both are the same in all 556 packed entries (measured), so `lzhuf_decompress`
takes one byte, or a number above 255 for a pair.

## The end of a stream

The program does not check for the end. It reads 16 bits at a time, so with an odd number of bytes it fetches one byte that
is not part of the entry. No bit of it is ever needed: 0 to 7 bits are left over in every packed entry (measured), and the
result stays the same with random bytes behind the stream. A good stream does not read past its end, and the reader
raises `EOFError` if one does.

## Limits of the program's own routine

None of these matters for the shipped file.

- The program does not fill the last 60 bytes of the window. They keep what the file before left there. No entry reads them
  (harness, with random bytes there). The reader has fill bytes in these places.
- When the root's count reaches 0x8000, the counts are halved and the tree is built again (0x450). This part of the
  program is broken in two ways. It writes parts of its tables to the segment of the output, because ES is not set back,
  and its first loop runs 1,254 times for 627 nodes, which spoils the tables behind. It would first happen after 32,454
  symbols, and no entry has that many. With both faults mended in the harness, program and reader agree on made-up streams
  that halve once and twice. The reader does the halving as intended.
- The packed bytes are read to the end of the output buffer (size + 16) and unpacked in place, so the program cannot load
  an entry that grew by packing.

## How it was checked

`MM3.EXE` is packed twice. Its own start code was run under Unicorn until it reached the C start-up, at two load addresses,
to get the plain image. Then the program's routines (open 0x146 and 0x149, load 0x250) ran on the user's archives, with
only the DOS calls answered by the harness.

| Check | Result |
|---|---|
| directory after the program's unscrambling | equal |
| 556 packed entries, 7 MB, byte for byte, with random bytes in all stale memory | 556 equal |
| control: one bit changed in each stream | 0 of 278 tried equal |
| hash of 400 made-up names | 400 find their entry |
| `MAZE` files of `MM3.CUR` loaded as they are | 227 of 227 |
| 7 made-up streams, two different fill bytes, with the halving mended as above | 7 equal |
| control: reader without halving | the 3 long ones differ |

The whole archive unpacks in about 6 to 11 seconds in plain Python.

## How this was made

Written from `MM3.EXE`, `MM3.CC` and `MM3.CUR` alone, plus our own reader of the Amiga archives
(`scripts/mm3lib/amiga_cc.py`) as a hint about the family; its hash and packing are different. Not looked at: the older
Python and TypeScript readers in this repository, their notes, any other project's code or page about this format, any
published LZSS or Huffman source, and the PDFs. The result was compared with a list of sizes and hashes of the older
reader's output; it was equal in all 558 entries at the first comparison, so nothing was adjusted to it.

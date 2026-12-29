#!/usr/bin/env python3
"""Ground truth for messages.ts: the game's own message reader (CODE 0x467E33) for every
number its index covers, and some it does not.

  <venv>/bin/python tools/wizardry7/oracle/msg_oracle.py OUT.json

Only numbers and hashes of the destination buffer are written, never text."""

import hashlib
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from w7 import (DATA, MESSAGE_BLOCK_NUMBER, MESSAGE_INDEX, MESSAGE_MISSING,  # noqa: E402
                MODE, READ_MESSAGE, Game)

DEST, SIZE = 0x8A0000, 600


def main():
    game = Game()
    header = (DATA / 'MSG.HDR').read_bytes()
    game.mu.mem_write(MESSAGE_INDEX, header)
    game.w16(MESSAGE_BLOCK_NUMBER, -1)
    game.w16(MODE, 0)
    count = struct.unpack_from('<H', header)[0]
    covered = set()
    for i in range(count):
        first, _offset, extra, _block = struct.unpack_from('<hhBh', header, 2 + 7 * i)
        covered.update(range(first, first + extra + 1))
    absent = sorted({n + d for n in covered for d in (-1, 1)} - covered)
    found, missing = [], []
    for number in sorted(covered) + absent:
        game.mu.mem_write(DEST, b'\xaa' * SIZE)
        game.w16(MESSAGE_MISSING, 0)
        game.call(READ_MESSAGE, number, DEST)
        if game.r16(MESSAGE_MISSING):
            missing.append(number)
        else:
            found.append([number, hashlib.sha1(bytes(game.mu.mem_read(DEST, SIZE))).hexdigest()[:20]])
    Path(sys.argv[1]).write_text(json.dumps({'found': found, 'missing': missing}, separators=(',', ':')))
    print(f'{len(found)} messages read, {len(missing)} numbers not found', file=sys.stderr)


if __name__ == '__main__':
    main()

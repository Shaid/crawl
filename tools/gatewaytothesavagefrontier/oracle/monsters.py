"""The converters of a stored monster (0x32D36) and its items (0x33338) on
made-up bytes. Writes vectors/monsters.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/monsters.py
"""
import gzip
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/monsters.json.gz'


def main():
    g = Gsf()
    r = random.Random(7)
    src, dst = SYN + 0x1000, SYN + 0x3000
    records, items = [], []
    for _ in range(60):
        stored = bytearray(r.randrange(256) for _ in range(422))
        stored[0] = r.randrange(0, 16)
        g.w(src, bytes(stored))
        g.w(dst, bytes(0x1B2))
        g.call(0x32D36, ('l', src), ('w', 0), ('l', dst), count=4_000_000)
        records.append([bytes(stored).hex(), g.r(dst, 0x1B2).hex()])
    for _ in range(120):
        stored = bytearray(r.randrange(256) for _ in range(63))
        stored[0] = r.randrange(0, 0x29)
        g.w(src, bytes(stored))
        g.w(dst, bytes(0x42))
        g.call(0x33338, ('l', src), ('w', 0), ('l', dst), count=4_000_000)
        items.append([bytes(stored).hex(), g.r(dst, 0x42).hex()])
    OUT.write_bytes(gzip.compress(json.dumps({'records': records, 'items': items}, separators=(',', ':')).encode(), mtime=0))
    print(len(records), 'records,', len(items), 'items;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

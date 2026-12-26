"""The dungeon palette and the sky colour, as the program sets them.

The wall set loader and drawer select screen mode 3 (0x10056 sets A4-0x723A).
The mode switch 0x100C6 then loads that mode's 96 bytes with 0x46AEE: mode 0 is
at A4-0x7234, mode 3 (the dungeon) at A4-0x71D4. 0x1A2A0 picks the sky colour
from the 16 bytes at A4-0x7112 by script word 0x4BFD (open square) or 0x4BFE
(roofed). Writes a hash of the loaded dungeon palette and, on a made-up table,
the colours picked.

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/palette.py
"""
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from harness import SYN, Tsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/palette.json'


def main():
    g = Tsf()
    a4 = g.a4
    loaded, square = [], [0]
    g.stub_at(0x46AEE, 'load', 'l', ret=lambda: loaded.append(bytes(g.r(g.calls[-1][1], 96))) or 0)
    for mode, table_at in ((0, 0x7234), (3, 0x71D4)):
        loaded.clear()
        g.w16(a4 - 0x7238, 1)
        g.w16(a4 - 0x723A, mode)
        if mode == 3:
            g.w16(a4 - 0x723A, 0)
            g.call(0x10056)
        g.call(0x100C6)
        assert loaded == [bytes(g.r(a4 - table_at, 96))], mode
    dungeon = loaded[0]

    g.stub_at(0x3E4B4, 'square', 'bb', ret=lambda: square[0])
    g.stub_at(0x3EA7E, 'view', '')
    area, words = SYN + 0x10000, SYN + 0x2000
    g.w32(a4 - 0x2A40, area - 2 * 0x4B00)
    g.w32(a4 - 0x2A5A, words)
    table = bytes((7 * i + 3) % 32 for i in range(16))
    g.w(a4 - 0x7112, table)
    cases = []
    for n in range(64):
        opened, roofed, sq = n % 16, (n * 5 + 2) % 16, 0x80 if n % 3 == 0 else 0x10
        square[0] = sq
        for off, v in ((0x4BE6, 1), (0x4D01, 0), (0x4BFD, opened), (0x4BFE, roofed)):
            g.w16(area + 2 * (off - 0x4B00), v)
        g.w8(a4 - 0x2A42, 0)
        g.w8(a4 - 0x2A44, 0)
        g.call(0x1A2A0)
        cases.append([opened, roofed, sq, g.r(a4 - 0x2A34, 1)[0], g.r(a4 - 0x2A33, 1)[0]])
    OUT.write_text(json.dumps({'palette': hashlib.sha256(dungeon).hexdigest(), 'table': list(table), 'cases': cases}) + '\n')
    print(len(cases), 'cases; mode 3 loads A4-0x71D4')


if __name__ == '__main__':
    main()

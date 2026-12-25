"""The spell list off a party member's scrolls (0x3C8A8, modes 3 and 6), with
made-up members and scrolls. Writes vectors/scrolls.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/scrolls.py
"""
import gzip
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/scrolls.json.gz'
REC, ITEMS, HEAP, OUTS = SYN + 0x1000, SYN + 0x2000, SYN + 0x8000, SYN + 0x100


def main():
    g = Gsf()
    rnd = random.Random(20261226)
    heap, magic = [HEAP], [0]

    def alloc():
        _, ptr, size, _ = g.calls.pop()
        g.w32(ptr, heap[0])
        g.w(heap[0], bytes(size))
        heap[0] += (size + 1) & ~1
        return 0

    def effect():
        g.calls.pop()
        return magic[0]

    g.stub_at(0x38F5E, 'alloc', 'lwl', ret=alloc)
    g.stub_at(0x2A564, 'effect', 'lbl', ret=effect)
    rows = []
    for case in range(500):
        types = bytearray(16 * 24)
        for k in range(24):
            types[16 * k] = k if rnd.random() < 0.4 else rnd.choice([11, 12, 13, 2])
        g.w(g.a4 - 0x225A, bytes(types))
        rec = bytearray(0x200)
        rec[0x10A] = rnd.choice([0, 0, 1, 3, 255])
        rec[0x112] = rnd.choice([0, 0, 2, 5])
        rec[0xE6] = rnd.choice([0, 1, 3, 8])
        items = []
        for _ in range(rnd.choice([0, 1, 2, 2, 3, 4, 6])):
            item = bytearray(0x42)
            item[0x2E] = rnd.randrange(24)
            item[0x36] = rnd.choice([0, 0, 1])
            for at in (0x3F, 0x40, 0x41):
                if rnd.random() < 0.6:
                    item[at] = rnd.choice([1, 3, 4, 9, 15, 34, 47, 51, 79]) | rnd.choice([0, 0, 0x80])
            items.append(item)
        for k, item in enumerate(items):
            item[0x2A:0x2E] = (ITEMS + (k + 1) * 0x80 if k + 1 < len(items) else 0).to_bytes(4, 'big')
            g.w(ITEMS + k * 0x80, bytes(item))
        rec[0x152:0x156] = (ITEMS if items else 0).to_bytes(4, 'big')
        magic[0] = int(rnd.random() < 0.3)
        mode = 3 if case % 2 == 0 else 6
        heap[0] = HEAP
        g.w(REC, bytes(rec))
        g.w32(g.a4 - 0x2A1A, REC)
        g.w16(OUTS, 0)
        g.call(0x3C8A8, ('b', mode), ('l', OUTS), count=5_000_000)
        listed, node = [], g.r32(g.a4 - 0x72)
        ids = bytes(g.r(g.a4 - 0x6E, 84))
        n = 0
        while node:
            if not g.r(node + 0x29, 1)[0]:
                # the mark is the two characters put before the spell's name
                listed.append([ids[n], int(g.r(node + 1, 1)[0] == 0x2A)])
                n += 1
            else:
                listed.append(None)
            node = g.r32(node + 0x2A)
        after = [g.r(ITEMS + k * 0x80 + 0x36, 1)[0] for k in range(len(items))]
        rows.append({'types': types.hex(), 'record': rec.hex(), 'items': [bytes(i).hex() for i in items], 'magic': magic[0],
                     'mode': mode, 'list': listed, 'veils': after})
    # the headings come from the game's table: only where one stands is kept
    OUT.write_bytes(gzip.compress(json.dumps(rows, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'lists,', sum(bool(r['list']) for r in rows), 'not empty;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

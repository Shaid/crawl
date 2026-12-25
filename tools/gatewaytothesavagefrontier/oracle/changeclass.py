"""Change class (0x45B8E) on made-up characters and made-up tables; the list it
offers is read off the game's own menu. Writes vectors/changeclass.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/changeclass.py
"""
import gzip
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402
from training import make_record, make_tables  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/changeclass.json.gz'
CUR, ITEMS, HEAP = SYN + 0x1000, SYN + 0x2000, SYN + 0x8000


def main():
    g = Gsf()
    r = random.Random(20261226)
    heap, state = [HEAP], {}

    def alloc():
        _, ptr, size, _ = g.calls.pop()
        g.w32(ptr, heap[0])
        g.w(heap[0], bytes(size))
        heap[0] += (size + 1) & ~1
        return 0

    def menu():
        call = g.calls.pop()
        head, sel = call[10], call[14]
        rows, node = [], head
        while node:
            if not g.r(node + 0x29, 1)[0]:
                rows.append(node)
            node = g.r32(node + 0x2A)
        state['rows'] = [bytes(g.r(n, 0x29)).split(b'\0')[0] for n in rows]
        if state['take'] is None:
            return 0
        g.w32(sel, rows[state['take'] % len(rows)])
        return ord('S')

    g.stub_at(0x38F5E, 'alloc', 'lwl', ret=alloc)
    g.stub_at(0x36024, 'menu', 'llbbbbbbblblll', ret=menu)
    g.stub_at(0x2C1CC, 'message', 'lbb', ret=0)
    for at in (0x34D32, 0x34B70):
        g.stub_at(at, 'q')
    cases, seen = [], {}
    for cls in range(8):
        ptr = g.call(0x40E42, ('w', cls), count=10_000)
        seen[bytes(g.r(ptr, 0x28)).split(b'\0')[0]] = cls
    tables, extra = None, None
    for n in range(1200):
        if n % 50 == 0:
            tables = make_tables(r)
            extra = {0x6ABA: bytearray(14 * 16), 0x690A: bytearray(6 * 17), 0x68A4: bytearray(12 * 17)}
            for race in range(16):
                ids = r.sample(range(7), r.choice([1, 3, 5, 7]))
                extra[0x6ABA][14 * race] = len(ids)
                extra[0x6ABA][14 * race + 1:14 * race + 1 + len(ids)] = ids
            extra[0x690A][:] = bytes(r.choice([0, 3, 8, 9, 12, 17]) for _ in range(6 * 17))
            for cls in range(17):
                al = r.sample(range(9), r.choice([1, 4, 9]))
                extra[0x68A4][12 * cls] = len(al)
                extra[0x68A4][12 * cls + 2:12 * cls + 2 + len(al)] = al
            for at, b in {**tables, **extra}.items():
                g.w(g.a4 - at, bytes(b))
        values = [int.from_bytes(tables[0x6196][4 * k:4 * k + 4], 'big') for k in range(5)]
        cur = make_record(r, values)
        cur[0x74] = 7
        for k in range(7):
            cur[0x10A + k] = cur[0x112 + k] = 0
        now = r.randrange(7)
        cur[0x10A + now] = r.randrange(1, 12)
        cur[0x75] = now
        cur[0xE5] = cur[0x10A + now]
        cur[0x11C] = r.randrange(9)
        for i in range(0x10, 0x1C):
            cur[i] = r.choice([14, 15, 16, 17, 18, 18, 18])
        types = bytearray(16 * 16)
        for k in range(16):
            types[16 * k + 0xD] = r.choice([0, 1, 2, 4, 8, 16, 32, 64, 0xFF])
        g.w(g.a4 - 0x225A, bytes(types))
        items = []
        for _ in range(r.choice([0, 1, 2, 4])):
            it = bytearray(0x42)
            it[0x2E] = r.randrange(16)
            it[0x35] = r.choice([0, 1, 1])
            it[0x37] = r.choice([0, 0, 1])
            it[0x41] = r.choice([0x81, 0x82, 0x86, 0x8B, 0x87, 6, 0])
            items.append(it)
        for i, it in enumerate(items):
            linked = bytearray(it)
            linked[0x2A:0x2E] = (ITEMS + 0x50 * (i + 1) if i + 1 < len(items) else 0).to_bytes(4, 'big')
            g.w(ITEMS + 0x50 * i, bytes(linked))
        cur_in = bytearray(cur)
        cur_in[0x152:0x156] = (ITEMS if items else 0).to_bytes(4, 'big')
        g.w(CUR, bytes(cur_in))
        g.w32(g.a4 - 0x2A1A, CUR)
        heap[0] = HEAP
        state.update(rows=[], take=None if r.random() < 0.1 else r.randrange(20))
        g.calls.clear()
        g.call(0x45B8E, ('l', CUR), count=6_000_000)
        out = bytearray(g.r(CUR, 0x1B2))
        out[0x152:0x156] = bytes(4)
        # the classes the listed names stand for
        listed = [seen[text] for text in state['rows']]
        cases.append({
            'table': n // 50, 'record': cur.hex(), 'items': [bytes(i).hex() for i in items], 'types': types.hex(),
            'listed': listed, 'take': state['take'], 'out': out.hex(),
            'readied': [g.r(ITEMS + 0x50 * i + 0x35, 1)[0] for i in range(len(items))],
        })
        if n % 50 == 0:
            state.setdefault('tables', []).append({f'{at:x}': bytes(b).hex() for at, b in {**tables, **extra}.items()})
    OUT.write_bytes(gzip.compress(json.dumps({'tables': state['tables'], 'cases': cases}, separators=(',', ':')).encode(), mtime=0))
    print(len(cases), 'changes,', sum(1 for c in cases if c['out'] != c['record']), 'made;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

"""Modify (0x2368C) on made-up characters and tables, run whole with a
scripted keyboard. The name field is passed over. Writes
vectors/modify.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/modify.py
"""
import gzip
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402
from training import make_record, make_tables  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/modify.json.gz'
CUR = SYN + 0x1000
# the start experience a class must still have, by class number
START = [3000] * 8 + [1500, 1000] + [1500] * 5 + [1000, 1500]
SPECIAL = [0x82, 0x85, 0x86, 0x87]
NEXT, PREV, ADD, SUB = 0x4E, 0x50, 0x41, 0x53


def main():
    g = Gsf()
    r = random.Random(20261227)
    state = {}

    def key():
        call = g.calls.pop()
        k = state['keys'].pop(0) if state['keys'] else ord('E')
        state['used'].append(k)
        g.w8(call[-1], int(k >= 0x80))
        return k

    def name_key():
        g.calls.pop()
        return 0x0D

    g.stub_at(0x357F4, 'menu', 'llbbbbbl', ret=key)
    g.stub_at(0x41962, 'key', '', ret=name_key)
    g.stub_at(0x39314, 'pressed', '', ret=1)
    # the clock the blinking name field waits on
    g.stub_at(0x4D1E8, 'ticks', '', ret=1)
    for at in (0x2EFBE, 0x231DA, 0x2BE1A, 0x34B70, 0x357EC, 0x2F4FE, 0x2C1CC, 0x4B58E, 0x4B5CE, 0x419C2, 0x4C6C4, 0x29300, 0x231EE):
        if at not in g.stubs:
            g.stub_at(at, 'q')
    cases, kept_tables = [], []
    for n in range(1500):
        if n % 50 == 0:
            tables = make_tables(r)
            rows = bytearray(16 * 16)
            for race in range(16):
                row = rows[16 * race:16 * race + 16]
                for s in (0, 1):
                    row[s], row[2 + s], row[4 + s] = r.randrange(3, 10), r.randrange(14, 21), r.choice([0, 50, 100])
                for k in range(5):
                    row[6 + 2 * k], row[7 + 2 * k] = r.randrange(3, 10), r.randrange(12, 21)
                rows[16 * race:16 * race + 16] = row
            extra = {0x6B3A: rows, 0x690A: bytearray(r.choice([3, 3, 6, 9, 12]) for _ in range(6 * 17))}
            for at, b in {**tables, **extra}.items():
                g.w(g.a4 - at, bytes(b))
            kept_tables.append({f'{at:x}': bytes(b).hex() for at, b in {**tables, **extra}.items()})
        values = [int.from_bytes(tables[0x6196][4 * k:4 * k + 4], 'big') for k in range(5)]
        cur = make_record(r, values)
        cur[0x74] = r.randrange(8)
        cur[0x11A] = r.randrange(2)
        # with no class at all the game divides by nothing
        if not any(cur[0x10A + k] for k in range(8)):
            cur[0x10A + r.randrange(7)] = r.randrange(1, 9)
        cur[0x75] = r.randrange(18)
        for i in range(0x10, 0x1C, 2):
            cur[i + 1] = r.randrange(5, 19)
            cur[i] = cur[i + 1]
        cur[0x1C] = r.choice([0, 0, 25, 90]) if cur[0x11] == 18 else 0
        xp = START[cur[0x75]] if cur[0x75] < 17 and r.random() < 0.85 else r.choice([0, 999, 1001, 1500, 3000, 1000])
        cur[0x128:0x12C] = xp.to_bytes(4, 'big')
        keys = []
        for _ in range(r.choice([0, 3, 8, 15, 25, 40])):
            k = r.choice([ADD, ADD, SUB, SUB, NEXT, NEXT, PREV, 0x82, 0x86, 0x85, 0x87, 0x0D])
            keys += [k] * r.choice([1, 1, 1, 4, 9])
        keys.append(r.choice([ord('K'), ord('K'), ord('K'), ord('E'), 0]))
        g.w(CUR, bytes(cur))
        g.w32(g.a4 - 0x2A1A, CUR)
        g.w8(g.a4 - 0x4544, 0)
        state.update(keys=list(keys), used=[])
        g.calls.clear()
        g.call(0x2368C, count=8_000_000)
        cases.append({'table': n // 50, 'record': cur.hex(), 'keys': state['used'], 'out': bytes(g.r(CUR, 0x1B2)).hex()})
    OUT.write_bytes(gzip.compress(json.dumps({'tables': kept_tables, 'cases': cases}, separators=(',', ':')).encode(), mtime=0))
    print(len(cases), 'characters,', sum(1 for c in cases if c['out'] != c['record']), 'changed;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

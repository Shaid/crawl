"""The computer's choice of weapon (0x1660A, with the game's own 0x29300 and
0x306BA) on made-up items. Writes vectors/weapon.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/weapon.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from unicorn import UcError  # noqa: E402

import ai  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/weapon.json.gz'
RECORDS = ai.RECORDS
ITEMS = ai.SYN + 0x34000


def main():
    w = ai.World()
    g = w.g
    r = w.r

    def restub(at):
        if at in g.stubs:
            g.uc.hook_del(g.stubs.pop(at))
        g.stub_at(at, 'q')

    # the game's choice itself, not the stand-in of the turns' oracle
    g.uc.hook_del(g.stubs.pop(0x1660A))
    if 0x29300 in g.stubs:
        g.uc.hook_del(g.stubs.pop(0x29300))
    for at in (0x2910E, 0x29B22, 0x29AFA, 0x353C2, 0x2BE1A, 0x2BF46, 0x29D7C, 0x395AE, 0x30352, 0x4580C, 0x1ED54):
        restub(at)
    cases = []
    changed = 0
    skipped = 0
    for case in range(1200):
        v = w.setup()
        i = v['actor']
        rec = RECORDS + i * 0x200
        # a made-up table: weapons, shields and other things
        types = bytearray(128 * 16)
        for t in range(1, 40):
            row = bytearray(16)
            row[0] = r.choice([0, 0, 0, 0, 1, 2, 11])
            row[1] = r.choice([0, 1, 1, 2, 3]) if row[0] < 2 else 0
            row[5] = r.randrange(0, 5)
            row[9] = r.randrange(1, 4)
            row[10] = r.choice([2, 4, 6, 8, 10])
            row[11] = r.choice([0, 0, 1, 2, 255])
            row[12] = r.choice([0, 1, 2, 5, 15])
            row[13] = r.choice([0xFF, 0xFF, 0x08, 0x40])
            row[14] = r.choice([0, 0, 4, 0x04, 0x0A, 0x09, 0x89, 0x14, 0x10, 0x18, 0x01, 0x80]) if row[0] == 0 else 0
            types[t * 16:t * 16 + 16] = row
        for t in (0x49, 0x1C, 0x55):
            types[t * 16:t * 16 + 16] = types[r.randrange(1, 40) * 16:][:16]
        for t in (0x49, 0x1C):
            types[t * 16] = 11
        g.w(g.a4 - 0x225A, bytes(types))
        items = []
        for _ in range(r.randrange(0, 7)):
            item = bytearray(0x42)
            item[0x2E] = r.choice(list(range(1, 40)) + [0x49, 0x1C, 0x55])
            item[0x33] = r.choice([0, 0, 1, 2, 3, 255])
            item[0x35] = r.choice([0, 0, 1])
            item[0x37] = int(r.random() < 0.1)
            item[0x38:0x3A] = r.choice([1, 40, 150, 500]).to_bytes(2, 'big')
            item[0x40] = r.choice([0, 0, 0x53, 2])
            item[0x41] = r.choice([0, 0, 0x84])
            item[0x3A] = r.choice([0, 12])
            items.append(item)
        for k, item in enumerate(items):
            g.w(ITEMS + k * 0x42, bytes(item))
            g.w32(ITEMS + k * 0x42 + 0x2A, ITEMS + (k + 1) * 0x42 if k + 1 < len(items) else 0)
        g.w32(rec + 0x152, ITEMS if items else 0)
        full = bytearray.fromhex(v['f'][i]['record'])
        # not strength 0: what one of those can carry is whatever a register held
        full[0x11] = r.randrange(3, 19)
        full[0x12C] = r.choice([0x08, 0x40, 0x48, 0xFF])
        full[0x11C] = r.randrange(0, 4)
        full[0x74] = r.choice([0, 1, 2])
        for at, val in ((0x11F, r.randrange(1, 3)), (0x120, 1), (0x121, r.choice([2, 4, 6])), (0x122, 0), (0x123, r.choice([0, 1, 3, 255])), (0x124, 0)):
            full[at] = val
        for at in (0x11, 0x17, 0x73, 0x125, 0xE4, 0x12C, 0x11C, 0x74):
            g.w8(rec + at, full[at])
        g.w(rec + 0x11F, bytes(full[0x11F:0x125]))
        g.w(rec + 0x156, bytes(13 * 4))
        no_missiles = int(r.random() < 0.15)
        g.w16(ai.AREA + (0x4CF7 - 0x4B00) * 2, no_missiles)
        # an enemy aimed at, some of them of the kind one weapon is made for
        target = r.choice([None] + [k for k in range(len(v['f'])) if k != i])
        if target is not None:
            g.w8(RECORDS + target * 0x200 + 0xE9, r.choice([0, 1, 200]))
            tr = bytearray.fromhex(v['f'][target]['record'])
            tr[0xE9] = g.r(RECORDS + target * 0x200 + 0xE9, 1)[0]
            v['f'][target]['record'] = tr.hex()
        g.w32(ai.COMBAT + i * 0x20 + 0xC, RECORDS + target * 0x200 if target is not None else 0)
        g.w32(g.a4 - 0x2A1A, rec)
        g.call(0x29300, ('l', rec), count=4_000_000)
        before = g.r(rec, 0x1B2)
        v['f'][i]['record'] = before.hex()
        v.update(types=bytes(types).hex(), items=[bytes(x).hex() for x in items], aimed=target, noMissiles=no_missiles)
        try:
            g.call(0x1660A, ('l', rec), count=40_000_000)
        except UcError:
            # hands over-full with nothing to put away: the game readies "no item"
            skipped += 1
            continue
        after = [g.r(ITEMS + k * 0x42 + 0x35, 1)[0] for k in range(len(items))]
        changed += after != [x[0x35] for x in items]
        v['result'] = {'readied': after, 'record': g.r(rec, 0x1B2).hex(), 'combat': g.r(ai.COMBAT + i * 0x20, 0x18).hex()}
        cases.append(v)
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))
    print(len(cases), 'choices,', skipped, 'skipped,', changed, 'changed what is held;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

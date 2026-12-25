"""A companion joining (0x2E27C with the loader 0x334E6 and 0x34076), a member
leaving (0x2E60A with 0x2B2FA) and engine routine 0x80F (0x36260), on made-up
parties and monsters. File reads, pictures, allocation, redraw and the two
recalculations (checked elsewhere; here recorded) are stubbed. Writes
vectors/companion.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/companion.py
"""
import base64
import gzip
import json
import random
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN  # noqa: E402
from addmonsters import Loader, HEAP  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/companion.json.gz'
PARTY, WORDS = SYN + 0x4000, SYN + 0x20000     # 0x200 a member


def main():
    lo = Loader()
    g = lo.g
    done = []
    for off, name in ((0x7DEE, 'recalc'), (0x78B4, 'levels')):
        g.stub(off, name, 'l', ret=lambda: done.append((g.calls[-1][0], g.calls[-1][1])) or 0)
    for off in (0x7E0C, 0x79BC, 0x7AB2, 0x7854):
        g.stub(off, 'draw')
    r = random.Random(23)

    def party(n):
        out = []
        slots = r.sample(range(9), n)
        for i in range(n):
            b = bytearray(0x1B2)
            for o in r.sample(range(0x1B2), 12) + [0xF7]:
                b[o] = r.randrange(256)
            b[0x147] = slots[i] if r.random() < 0.9 else r.randrange(9)
            b[0x127] = 100 + i
            for o in (0xF2, 0x152, 0x18E, 0x192):
                b[o:o + 4] = bytes(4)
            out.append(b)
        return out

    def place(members, current):
        for i, b in enumerate(members):
            linked = bytearray(b)
            linked[0x18E:0x192] = (PARTY + 0x200 * (i + 1) if i + 1 < len(members) else 0).to_bytes(4, 'big')
            g.w(PARTY + 0x200 * i, bytes(linked))
        g.w32(g.a4 - 0x2A1E, PARTY if members else 0)
        g.w32(g.a4 - 0x2A1A, PARTY + 0x200 * current)
        g.w32(g.a4 - 0x29E8, WORDS)
        g.w16(WORDS + 0xFE7C, len(members))

    def read_back():
        p = g.r32(g.a4 - 0x2A1E)
        current = g.r32(g.a4 - 0x2A1A)
        out, index = [], -1
        while p:
            b = bytearray(g.r(p, 0x1B2))
            word = lambda o: struct.unpack_from('>I', b, o)[0]
            nxt, items, effects = word(0x18E), word(0x152), word(0xF2)
            for o in (0xF2, 0x152, 0x18E, 0x192):
                b[o:o + 4] = bytes(4)
            if p == current:
                index = len(out)
            out.append((p, bytes(b), lo.chain(items, 0x42, 0x2A), lo.chain(effects, 10, 6)))
            p = nxt
        return out, index

    joins = []
    for n in range(120):
        members = party(r.choice([1, 2, 6, 7, 7, 8, 8]))
        current = r.randrange(len(members))
        place(members, current)
        ident = r.randrange(1, 100)
        morale = r.randrange(256)
        cha = bytearray(r.randrange(256) for _ in range(422))
        cha[0] = r.randrange(0, 15)
        if r.random() < 0.5:
            cha[0xF7] = r.choice([0, 0x80, 0xB3, 0x7F])
        files = {'cha': {ident: cha}, 'itm': {}, 'spc': {}}
        if r.random() < 0.6:
            files['itm'][ident] = b''.join(bytes([r.randrange(0x29)]) + bytes(r.randrange(256) for _ in range(62)) for _ in range(r.randrange(1, 4)))
        if r.random() < 0.5:
            files['spc'][ident] = bytes(r.randrange(256) for _ in range(9 * r.randrange(1, 4)))
        lo.files, lo.top, lo.ops = files, HEAP, [ident, morale, 0]
        done.clear()
        g.calls.clear()
        g.call(0x2E27C, count=20_000_000)
        out, index = read_back()
        address = [o[0] for o in out]
        joins.append({
            'party': [m.hex() for m in members], 'current': current, 'id': ident, 'morale': morale,
            'files': {k: base64.b64encode(bytes(v[ident])).decode() if ident in v else None for k, v in files.items()},
            'out': [o[1].hex() for o in out], 'index': index, 'items': [i.hex() for i in out[-1][2]] if len(out) > len(members) else [],
            'effects': [e.hex() for e in out[-1][3]] if len(out) > len(members) else [],
            'done': [[name, address.index(p)] for name, p in done], 'count': g.r16(WORDS + 0xFE7C),
        })

    leaves = []
    for n in range(100):
        members = party(r.randrange(2, 9))
        current = r.randrange(len(members))
        place(members, current)
        g.w16(g.a4 - 0xF6E, 0x8000)
        g.call(0x2E60A, count=2_000_000)
        out, index = read_back()
        leaves.append({'ids': [m[0x127] for m in members], 'current': current, 'out': [o[1][0x127] for o in out], 'index': index, 'count': g.r16(WORDS + 0xFE7C)})

    changes = []
    for n in range(300):
        rates = [r.choice([2, 5, 10, 20, 100]) for _ in range(6)]
        g.w(g.a4 - 0x5DDA, b''.join(v.to_bytes(2, 'big') for v in rates))
        rec = party(1)[0]
        for k in range(5):
            rec[0xFC + 2 * k:0xFE + 2 * k] = r.choice([0, r.randrange(30), r.randrange(1000)]).to_bytes(2, 'big')
        place([rec], 0)
        g.call(0x36260, ('b', 3), count=5_000_000)
        changes.append({'rates': rates, 'record': bytes(rec).hex(), 'out': read_back()[0][0][1].hex()})

    OUT.write_bytes(gzip.compress(json.dumps({'joins': joins, 'leaves': leaves, 'changes': changes}, separators=(',', ':')).encode(), mtime=0))
    print(len(joins), 'joins', sum(len(j['out']) > len(j['party']) for j in joins), 'taken;', len(leaves), 'leaves;', len(changes), 'changes;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

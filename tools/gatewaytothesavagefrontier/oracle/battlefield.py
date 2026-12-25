"""The battlefield of a dungeon fight: the game's own routines on made-up maps
and fighters. Writes vectors/battlefield.json.gz (the made-up inputs in full;
what the routines produced, which depends on the game's tables, as hashes).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/battlefield.py

Stubbed: the map reads 0x441C2 / 0x43BE0 / 0x43CF0 (a made-up map), the random
pick 0x46FA2, the allocator 0x38F5E, recalculation 0x29300 and the removal
0x2B2FA (which here unlinks the entry, as the game's does).
"""
import gzip
import hashlib
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/battlefield.json.gz'
RECORDS, COMBAT, FIELDS, PARTY, AREA = SYN, SYN + 0x10000, SYN + 0x14000, SYN + 0x18000, SYN + 0x1C000
STEP = 0x400


def map_byte(seed, x, y, f, what):
    """the made-up dungeon: the TypeScript test computes the same"""
    h = (seed * 7919 + x * 911 + y * 353 + f * 101 + what * 37) & 0xFFFFFFFF
    h = (h * 2654435761) & 0xFFFFFFFF
    return h >> 24


def main():
    g = Gsf()
    rng = random.Random(7)
    state = {}

    def a4(off):
        return g.a4 - off

    def pick():
        _, n = g.calls.pop()
        v = rng.randrange(n) if n > 1 else 0
        state['picks'].append(v)
        return v

    g.stub_at(0x46FA2, 'pick', 'w', ret=pick)

    def read(kind):
        def ret():
            c = g.calls.pop()
            x, y = c[1], c[2]
            f = c[3] if len(c) > 3 else 0
            v = map_byte(state['seed'], x, y, f, kind)
            if x > 15 or y > 15:
                return 0
            open_ = state['open']
            if kind == 0:       # door bits: 0 = solid
                return 0 if v < 256 * open_[0] else 1
            if kind == 1:       # wall type
                return 3 if v < 256 * open_[1] else 0
            return v
        return ret

    g.stub_at(0x441C2, 'door', 'bbb', ret=read(0))
    g.stub_at(0x43BE0, 'wall', 'bbb', ret=read(1))
    g.stub_at(0x43CF0, 'square', 'bb', ret=read(2))

    def alloc():
        _, at, size, _h = g.calls.pop()
        i = (at - 0x192 - RECORDS) // STEP
        g.w32(at, COMBAT + i * 0x100)
        g.w(COMBAT + i * 0x100, bytes(0x18))
        return 0

    g.stub_at(0x38F5E, 'alloc', 'lwl', ret=alloc)
    for a in (0x29300, 0x419C6):
        g.stub_at(a, 'q')

    def remove():
        g.calls.pop()
        gone = g.r32(a4(0x2A1A))
        state['left'].append((gone - RECORDS) // STEP)
        at = g.r32(a4(0x2A1E))
        if at == gone:
            g.w32(a4(0x2A1E), g.r32(gone + 0x18E))
        else:
            while g.r32(at + 0x18E) != gone:
                at = g.r32(at + 0x18E)
            g.w32(at + 0x18E, g.r32(gone + 0x18E))
        return 0

    g.stub_at(0x2B2FA, 'remove', 'bb', ret=remove)

    cases = []
    for k in range(320):
        state.update(seed=k, picks=[], left=[], open=[rng.choice([0, 0.15, 0.3, 0.5, 0.8]), rng.choice([0, 0.2, 0.6])])
        big = k % 4 == 0
        wild = k >= 260
        px, py = rng.randrange(0, 16), rng.randrange(0, 16)
        e = {'partyX': px, 'partyY': py, 'centreX': px, 'centreY': py, 'facing': rng.choice([0, 2, 4, 6]), 'distance': rng.choice([0, 1, 1, 2]),
             'noRubble': rng.random() < 0.2, 'dungeon': True}
        if wild:
            # kinds inside the feature table; beyond it lie pointers, which differ once loaded
            e.update(dungeon=False, terrain=rng.randrange(40))
        if rng.random() < 0.15:
            e['centreX'], e['centreY'] = max(0, min(15, px + rng.randrange(-2, 3))), max(0, min(15, py + rng.randrange(-2, 3)))
        party = rng.randrange(1, 7)
        n = party + rng.choice([1, 3, 6, 12, 25, 50 if big else 9])
        muster = {'partySize': party, 'morale': rng.randrange(0, 100)}
        fighters = []
        for i in range(n):
            monster = i >= party
            fighters.append({'side': 1 if monster and rng.random() < 0.95 else 0,
                             'on': 1 if rng.random() < 0.9 else 0,
                             'size': rng.choice([1, 1, 1, 2, 3, 4] if big else [1, 1, 1, 1, 2]) if monster else 1,
                             'morale': rng.choice([0, 0x30, 0x66, 0x67, 0x80, 0xE7])})
        g.w32(a4(0x2A1E), RECORDS)
        for i, f in enumerate(fighters):
            r = bytearray(0x1B2)
            r[0x19B], r[0x19C], r[0xDE], r[0xF7] = f['on'], f['side'], f['size'], f['morale']
            r[0x18E:0x192] = (RECORDS + (i + 1) * STEP if i + 1 < n else 0).to_bytes(4, 'big')
            g.w(RECORDS + i * STEP, r)
        g.w(FIELDS, bytes(0x500))
        g.w32(a4(0x2942), FIELDS)
        g.w32(a4(0x29E8), PARTY - 0x7C00 * 2)
        g.w32(a4(0x2A26), AREA - 0x4B00 * 2)
        for a, v in ((0x7EC1, e['distance']), (0x7EC6, muster['morale']), (0x7F3E, party)):
            g.w16(PARTY + (a - 0x7C00) * 2, v)
        g.w16(AREA + (0x4CF7 - 0x4B00) * 2, 1 if e['noRubble'] else 0)
        g.w16(AREA + (0x4BE6 - 0x4B00) * 2, 0 if wild else 1)
        g.w16(AREA + (0x4CA1 - 0x4B00) * 2, e.get('terrain', 0))
        g.w16(a4(0x2806), px)
        g.w16(a4(0x2804), py)
        g.w8(a4(0x456F), e['centreX'])
        g.w8(a4(0x4570), e['centreY'])
        g.w8(a4(0x2802), e['facing'])
        g.w8(a4(0x2425), 0)
        g.w8(a4(0x2424), 0)
        g.w(a4(0x25E4), bytes(6 * 74))
        g.call(0x152E4 if wild else 0x14BC2, count=30000000)      # as 0x15396 chooses
        ground = bytes(g.r(FIELDS + 9, 1250))
        g.call(0x153CC, count=30000000)
        g.call(0x15AE8, count=60000000)
        count = g.r(a4(0x2426), 1)[0]
        placed = []
        for i in range(1, count):
            p = g.r32(a4(0x293C) + 4 * i)
            entry = g.r(a4(0x25E4) + 6 * i, 6)
            who = (p - RECORDS) // STEP if p else -1
            placed.append([who, int.from_bytes(entry[0:2], 'big'), int.from_bytes(entry[2:4], 'big'), entry[5]])
        records = b''.join(g.r(RECORDS + i * STEP + 0xF7, 1) + g.r(COMBAT + i * 0x100, 0x18) for i in range(n))
        h = lambda b: hashlib.sha256(b).hexdigest()[:24]
        cases.append({
            'encounter': e, 'muster': muster, 'fighters': fighters, 'open': state['open'], 'picks': state['picks'],
            'ground': h(ground), 'field': h(bytes(g.r(FIELDS + 9, 1250))), 'placed': h(json.dumps(placed, separators=(',', ':')).encode()),
            'records': h(records), 'left': state['left'], 'bodies': g.r(a4(0x2424), 1)[0],
        })
        if k % 50 == 0:
            print(k, n, len(placed), len(state['left']), len(state['picks']), flush=True)
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))
    print(OUT.stat().st_size, 'bytes')


main()

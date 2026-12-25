"""Unicorn vectors for the item routines of `EOB.EXE` (see oracle.py). All item records, types, lists, block and
character fields and the constant tables are synthetic."""
import gzip, json, os, random, struct, sys
import oracle
from oracle import Emu, poke, w16, block, wall_tables, lin, UcError

oracle.STUBS.clear()
oracle.STUBS.update({
    'script': ('222e:1da8', 2), 'hit': ('182c:0a5d', 0), 'msg': ('2de7:060a', 2), 'msg.name': ('1bd2:05b5', 1),
    'char.redraw': ('2547:0991', 1), 'slot.redraw': ('1bd2:0917', 3), 'char.recalc': ('1de8:0d5e', 1),
    'cursor.a': ('27a6:197e', 7), 'cursor.b': ('2bb1:0002', 4), 'sound': ('277d:0070', 1),
})
W = lambda o, v: w16(o, v)
REC = lambda i: 0x8dd0 + 14 * i
BL = lambda b: 0xb894 + 9 * b + 5
INV = lambda c, s: 0xf580 + 0xf3 * c + 0x77 + 2 * s

def world(r):
    """items in consistent circular lists: some blocks, niches, quivers, hands, the pointer"""
    p = wall_tables(r)
    level = r.randrange(1, 13)
    party, d = r.randrange(64, 960), r.randrange(4)
    ahead = party + (-32, 1, 32, -1)[d]
    blocks = [party, ahead, r.randrange(1024)]
    for b in blocks:
        p.append(block(b, [r.randrange(70) for _ in range(4)], r.choice([0, 1, 8])))
    types = []
    for t in range(32):
        rec = [r.randrange(256) for _ in range(16)]
        rec[0] = r.choice([0xff, 1, 2, 4, 0x20, 0x100, 0x1ff, 0])
        rec[1] = r.choice([0xff, 0, 1])
        types += rec
    p.append(poke(0xa9f0, *types))
    n = 40
    items = {}
    for i in range(0, n + 1):
        items[i] = [r.randrange(20), r.randrange(20), r.choice([0, 0, 0x20, 0x40, r.randrange(256)]), r.randrange(40), r.choice([16, r.randrange(32)]),
                    r.choice([0, 1, 2, 3, 8]), 0, 0, 0, 0, r.choice([level, level, r.randrange(1, 13), 0xff]), r.randrange(256)]
    free = list(range(1, n + 1))
    r.shuffle(free)
    def take(k):
        out = free[:k]
        del free[:k]
        return out
    def link(members, where):
        for k, m in enumerate(members):
            items[m][7:9] = [members[(k - 1) % len(members)], members[(k + 1) % len(members)]]   # +8, +10
            items[m][6] = where
    heads = {}
    def lst(addr, k, where):
        m = take(k)
        link(m, where) if m else None
        p.append(W(addr, m[0] if m else 0))
        heads[addr] = m
    for b in blocks:
        lst(BL(b), r.choice([0, 1, 2, 3, 6]), b)
        for m in heads[BL(b)]:
            items[m][10] = level
    c = r.randrange(6)
    lst(INV(c, 16), r.choice([0, 1, 3]), 0xfffe)
    loose = take(6)
    for m in loose:
        items[m][6] = r.choice([0, 0xffff, r.randrange(1, 1024)])
    for s in range(27):
        if s != 16:
            p.append(W(INV(c, s), r.choice([0, 0, loose[0], loose[1], loose[2]])))
    for i, it in items.items():
        a, b2, f, icon, typ, pos, blk, l1, l2, _, lv, val = it
        p.append(poke(REC(i), a, b2, f, icon, typ, pos, blk & 255, (blk >> 8) & 255, l1 & 255, l1 >> 8, l2 & 255, l2 >> 8, lv, val))
    # records past the synthetic ones are not free
    hand = r.choice([0, 0, loose[3], loose[4], loose[5]])
    p += [W(0xfbc8, level), W(0xfbca, party), W(0xfbcc, d), W(0xfbce, hand), poke(0xa99a, c), poke(0xf51a, r.choice([0, 1, 16])),
          poke(0xfb44, r.choice([0, 1])), W(0x814a, 0), W(0x811f, 0), W(0x8102, 2), W(0xfbd2, 0),
          W(0xefd2, r.choice([0, 0x40, 0xff])), poke(0xa9c6, r.randrange(4)), poke(0xdf4c, 0),
          poke(0x1231, *[r.choice([0, 0xff, r.randrange(256)]) for _ in range(16)]),
          poke(0x181f, *[r.choice([0, 14, 15, 30]) for _ in range(40)]),
          poke(0x1c8d, *sum(([v & 255, v >> 8] for v in [r.choice([0xffff, 1, 2, 4, 0x20, 0x100]) for _ in range(27)]), [])),
          poke(0x36bc, 0xe0, 1, 0x20, 0xff), poke(0x36c0, *[r.choice([0, 1, 2, 3]) for _ in range(16)]),
          poke(0xf580 + 0xf3 * c + 0x20, r.randrange(16))]
    return dict(pokes=p, party=party, dir=d, level=level, blocks=blocks, char=c, heads=heads, loose=loose, hand=hand)

def unit(r, name):
    w = world(r)
    b = r.choice(w['blocks'])
    head = BL(b)
    members = w['heads'][head]
    item = r.choice(members + [w['loose'][0], 0]) if members else r.choice([w['loose'][0], 0])
    extra = []
    if name == 'place':
        blk = r.choice([b, b, 0xfffe])
        item = r.choice([w['loose'][0], w['loose'][1]])
        a = ('1bd2:01d0', [head, oracle.DS, blk, item, r.choice([0, 3, 8])])
        port = ['place', head, blk, item, a[1][4]]
    elif name == 'remove':
        pos = r.choice([0, 1, 2, 3, 8])
        it = r.choice([0xffff, 0xffff, item or 0xffff])
        a = ('1bd2:02b9', [head, oracle.DS, pos, it])
        port = ['remove', head, pos, it]
    elif name == 'count':
        it, typ = r.choice([(0xffff, 0xffff), (0xffff, r.choice([16, r.randrange(32)])), (item or 1, 0xffff)])
        f = r.choice([0, 1])
        a = ('1bd2:0385', [head, oracle.DS, it, typ, f])
        port = ['count', head, it, typ, f]
    elif name == 'identify':
        a = ('1bd2:040e', [head, oracle.DS])
        port = ['identify', head]
    elif name == 'placeEnd':
        item = r.choice([w['loose'][0], w['loose'][1]])
        a = ('1bd2:0458', [b, item, r.choice([0, 3, 8])])
        port = ['placeEnd', b, item, a[1][2]]
    elif name == 'delete':
        typ = r.choice([0xffff, 16, r.randrange(32)])
        a = ('1bd2:04aa', [b, typ])
        port = ['deleteOnBlock', b, typ]
    elif name == 'make':
        proto = r.randrange(1, 41)
        free = r.sample(range(1, 41), r.choice([0, 1, 3]))
        extra = [W(REC(i) + 6, 0xffff) for i in free]
        a = ('1bd2:089e', [proto])
        port = ['make', proto]
    elif name == 'deleteHand':
        slot = r.choice([0xffff, 0, 1, 5, 17])
        a = ('1bd2:0106', [w['char'], slot])
        port = ['deleteHand', w['char'], slot]
    elif name == 'link':
        extra = [W(BL(b2), 0) for b2 in w['blocks']]
        a = ('65e5:0951', [])
        port = ['linkLevelItems']
    elif name == 'inv':
        slot = r.choice([0, 1, 2, 16, 16, 17, 18, 22, 26])
        a = ('1bd2:0ba0', [slot])
        port = ['inventoryClick', slot]
    elif name == 'handSlot':
        slot = r.choice([0, 1])
        a = ('1bd2:0c8e', [w['char'], slot])
        port = ['handSlotClick', w['char'], slot]
    elif name == 'floor':
        sub = r.randrange(4)
        extra = [poke(0x7000, *([0] * 0x38), sub, 0)]
        a = ('1acd:0644', [0x7000, oracle.DS])
        port = ['floorClick', sub]
    elif name == 'niche':
        side = r.randrange(4)
        extra = [W(0x814a, r.choice([0, 0, 0, 1])), poke(0x5b00, 0)]
        a = ('222e:06d0', [b, side])
        port = ['nicheClick', b, side]
    return dict(addr=a[0], args=a[1], pokes=w['pokes'] + extra, rets=[r.choice([0, 1]) for _ in range(4)], port=port)

UNITS = dict(place=90, remove=90, count=90, identify=50, placeEnd=60, delete=90, make=60, deleteHand=60, link=45, inv=200, handSlot=90, floor=160, niche=120)

MSG_STACK = 0xfe00

def main():
    emu = Emu()
    for k, (name, n) in enumerate(UNITS.items()):
        r = random.Random(2000 + k)
        vectors, failed = [], 0
        for i in range(n):
            v = unit(r, name)
            try:
                ax, writes, calls = emu.run(v.pop('addr'), v.pop('args'), v['pokes'], b'', v.get('rets', ()))
            except (UcError, RuntimeError):
                failed += 1
                continue
            # the message text the inventory click builds on its stack is the game's own words: left out, never committed
            writes = [q for q in writes if q[0] < MSG_STACK]
            v.update(ax=ax, writes=writes, calls=calls)
            vectors.append(v)
        out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'vectors', 'item-%s.json.gz' % name)
        with gzip.GzipFile(out, 'wb', mtime=0) as f:
            f.write(json.dumps(vectors, separators=(',', ':')).encode())
        print(name, len(vectors), 'vectors', failed, 'not run', os.path.getsize(out), 'bytes')

if __name__ == '__main__':
    main()

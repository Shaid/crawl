"""Unicorn vectors for character creation: the roll, the starting gear, the first spells, on synthetic tables."""
import gzip, json, random, struct, sys
from oracle import Emu, poke, w16

def le16(*v):
    return struct.pack('<%dH' % len(v), *[x & 0xffff for x in v])

def tables(r):
    """every table the units read, made up, so that no byte of the executable's reaches a vector"""
    p = [poke(0x5ef9, *[x for _ in range(15) for x in [r.randint(1, 3), r.randint(0, 2), r.randint(0, 2), r.randint(1, 3)]]),
         poke(0x5fc5, *le16(*[r.randint(3, 13) for _ in range(90)])), poke(0x5f35, *le16(*[r.randint(3, 11) for _ in range(36)])),
         poke(0x5f7d, *le16(*[r.choice([17, 18, 18, 19, 16]) for _ in range(36)])),
         poke(0x5eb1, *le16(*[r.choice([0, 0, 1, 2, -1, -2]) for _ in range(36)])),
         poke(0x116e, *[r.choice([0, 0, 1]) for _ in range(16)]),
         poke(0x349e, *le16(*[r.randint(-4, 4) for _ in range(32)])),
         poke(0x174b, *[r.choice([4, 6, 8, 10, 12]) for _ in range(15)]),
         poke(0x175a, *[r.choice([0, 0, 4, 6]) for _ in range(15)]),
         poke(0x1769, *[r.choice([0, 0, 0, 4]) for _ in range(15)]),
         poke(0x1778, *[r.choice([0, 1, 2, 3, 4, -1, -2]) & 255 for _ in range(30)])]
    return p

def u_roll(r, e):
    ch, cls, race = r.randrange(6), r.randrange(15), r.randrange(12)
    o = 0xf580 + 0xf3 * ch
    # 1ea9 takes the member from the creation's own cursor (0xdcb0), which stands at the one being rolled
    p = tables(r) + [w16(0xdcb0, ch), poke(o + 0x1f, race), poke(o + 0x20, cls), poke(0x8784, *struct.pack('<I', r.getrandbits(32)))]
    ax, w, calls = e.run('6000:1bf2', [ch], p)
    return dict(ch=ch, pokes=p, writes=w)

def u_gear(r, e):
    p = [w16(0x1788, 0), poke(0x1231, *[r.choice([0, 2, 4, 6]) for _ in range(16)])]
    for c in range(6):
        o = 0xf580 + 0xf3 * c
        p += [poke(o, 0), poke(o + 0x1f, r.randrange(12)), poke(o + 0x20, r.randrange(15)), poke(o + 0x15, r.randint(3, 18), r.randint(3, 18)),
              poke(o + 0x1d, 10), poke(o + 0x73, *([0] * 4)), poke(o + 0x77, *([0] * 54))]
    # gear tables: item list per class, then (prototype, slot) pairs
    p.append(poke(0x6101, *[r.randrange(11) for _ in range(60)]))
    pairs = [(0xffff, 0)] + [(r.choice([5, 1, 2, 3, 4, 6]), r.choice([0xffff, 0xffff, 0, 1, 16, 17])) for _ in range(10)]
    r.shuffle(pairs)
    p.append(poke(0x60d5, *le16(*[x for pair in pairs for x in pair])))
    # item records 1..40 are prototypes (0x24 and 10 and 0x23 among them), the rest free
    for i in range(500):
        rec = 0x8dd0 + 14 * i
        if 0 < i < 40:
            p.append(poke(rec, *[r.randrange(4), r.randrange(4), r.randrange(2), r.randrange(8), r.randrange(1, 6), 0, *le16(0xfffe), 0, 0, 0, 0, 0, r.randrange(3)]))
        else:
            p.append(poke(rec + 6, *le16(0xffff)))
    for t in range(8):
        base = 0xa9f0 + 16 * t
        p += [poke(base + 4, r.choice([0xfd, 0xfe, 0xff, 0]), r.choice([0, 1, 0xff])), poke(base + 0xe, r.choice([0, 0, 1]), 0)]
    ax, w, calls = e.run('6000:26c6', [], p)
    ax2, w2, calls2 = e.run('6000:280d', [], p, keep=True)
    return dict(pokes=p, writes=w + w2)

UNITS = {'roll': (u_roll, 300), 'gear': (u_gear, 80)}

if __name__ == '__main__':
    for name, (fn, n) in UNITS.items():
        if sys.argv[1:] and name not in sys.argv[1:]:
            continue
        r, e = random.Random(91 + len(name)), Emu()
        e.stubs = {}
        out = [fn(r, e) for _ in range(n)]
        with gzip.GzipFile(f'vectors/chargen-{name}.json.gz', 'wb', mtime=0) as f:
            f.write(json.dumps(out, separators=(',', ':')).encode())
        print(name, len(out))

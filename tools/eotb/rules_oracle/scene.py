"""Unicorn vectors for what `EOB.EXE` draws over the walls (decorations, doors, floor items): the draw and clip calls of
overlay unit 679a for synthetic views. Every table the routines read is replaced with random values and every shape is
a made-up header, so no byte or constant of the game reaches a vector."""
import gzip, json, os, random
import oracle
from oracle import Emu, poke, w16, UcError, DS, SCRIPT

SCENE_STUBS = ({'draw': ('182c:063b', 6), 'mirror': ('182c:0681', 6), 'clip': ('2de7:02fe', 5),
                     'scale': ('27a6:0ffa', 4), 'grey': ('182c:06c7', 6), 'greymirror': ('182c:070d', 6),
                     'recolour': ('0000:0500', 2), 'portal': ('679a:1d20', 1)})
TEMP = 0x7000

def s8(r, lo, hi, n):
    return [r.randint(lo, hi) & 255 for _ in range(n)]

def words(vals):
    return [b for v in vals for b in (v & 255, (v >> 8) & 255)]

def far(o, seg):
    return [o & 255, o >> 8, seg & 255, seg >> 8]

SHAPES = 64

def unit(r, level):
    block, d = r.randrange(1024), r.randrange(4)
    p = []
    offsets = s8(r, -100, 100, 72)
    p.append(poke(0x199d, *offsets))
    cells = [(block + ((o ^ 0x80) - 0x80)) & 0x3ff for o in offsets[d * 18:d * 18 + 18]]
    front = [r.randrange(4) for _ in range(12)]
    p.append(poke(0x1991, *front))
    order = list(range(18))
    r.shuffle(order)
    p.append(poke(0x7278, *order))
    n_walls = 40
    walls = list(range(n_walls))
    p.append(poke(0x194b, *[r.choice([0, 0, 0, 8, 8, 0x80, 0x88, 1] if w < 30 else [0, 0, 0x80, 1]) for w in range(70)]))   # doors: walls below 30
    p.append(poke(0x1879, *[r.choice([0, 0, 1, 2]) for _ in range(70)]))
    p.append(poke(0x18bf, *[r.choice([0, 0, 1, 2, 3, 4, 5, 255]) for _ in range(70)]))
    # items: circular lists on some of the visible blocks
    free = list(range(1, 60))
    r.shuffle(free)
    heads = {}
    recs = {}
    for c, b in enumerate(cells):
        if b in heads or r.random() > 0.3 or len(free) < 4:
            continue
        m = [free.pop() for _ in range(r.randrange(1, 4))]
        for k, i in enumerate(m):
            recs[i] = [r.randrange(20), r.randrange(20), r.randrange(256), r.randrange(30), r.randrange(32), r.choice([0, 1, 2, 3, 5, 8]), 0, 0,
                       m[(k + 1) % len(m)], 0, m[(k - 1) % len(m)], 0, 1, 0]
        heads[b] = m[0]
    for i, rec in recs.items():
        p.append(poke(0x8dd0 + 14 * i, *rec))
    for b in set(cells):
        p.append(poke(0xb894 + 9 * b, *[r.randrange(n_walls) for _ in range(4)], r.choice([0, 1, 2]), heads.get(b, 0), 0, 0, 0))
    ptrs = []
    for t in range(36):
        ptrs += far(r.choice([0xa9c6, 0xefb9, 0xefd0]), DS) if r.random() < 0.7 else [0, 0, 0, 0]
    p += [poke(0x7018, *ptrs), poke(0xefb9, r.randrange(4)), poke(0xefd0, r.randrange(4))]
    p.append(poke(0x70cc, *words([r.randint(-160, 160) for _ in range(18)])))
    p.append(poke(0x1d61, *words([r.randint(-150, 150) for _ in range(180)])))
    p.append(poke(0x70a8, *[r.choice([1, -1]) * r.randrange(1, 11) for _ in range(36)]))
    clip_front = [r.choice([0, 3, 8, 15, 22, -5, -12, -40, -41 if r.random() < 0.03 else 5]) for _ in range(18 * 18)]
    p.append(poke(0x6b82, *clip_front))
    p.append(poke(0x6cc6, *[v for _ in range(18 * 18) for v in (r.randrange(0, 8), r.randrange(10, 23))]))
    p.append(poke(0x6f6d, *s8(r, 0, 8, 24)))
    p.append(poke(0x6f4e, *s8(r, 0, 22, 32)))
    p.append(poke(0x1a09, *[r.randrange(3) for _ in range(18)]))
    p.append(poke(0x70f0, *s8(r, -20, 100, 0xb4)))       # the per-depth door tables lie between the two wall tables
    p.append(poke(0x716e, *s8(r, -2, 6, 30)))
    p.append(poke(0x714e, *[r.randrange(0, 40) for _ in range(32)]))
    p.append(poke(0x7106, *words([r.randrange(0, 176) for _ in range(20)])))
    p.append(poke(0xb802 - 4, *[b for _ in range(38) for b in far(8 * r.randrange(SHAPES), SCRIPT)]))
    p.append(poke(0xdcfc, *far(8 * r.randrange(SHAPES), SCRIPT)))
    for o in (0xef, 0xf1, 0xf3, 0xf5):
        p.append(w16(o, r.randrange(0, 120)))
    p.append(poke(0x6f86, *[r.choice([0xff, 0xff, r.randrange(18)]) for _ in range(18)]))
    p.append(poke(0x6f98, *s8(r, -1, 3, 16)))
    p.append(poke(0x6fa8, *words([r.randrange(-20, 110) for _ in range(3)])))
    p.append(poke(0x6fae, *words([r.randrange(-8, 9) for _ in range(8)])))
    p.append(poke(0x19e5, *words([r.randrange(-60, 230) for _ in range(18)])))
    p.append(poke(0x1a2b, *[r.randrange(4) for _ in range(16)]))
    p.append(poke(0x181f, *[r.randrange(0, 12) for _ in range(40)]))
    # monsters on the visible blocks
    p.append(w16(0x8102, 1))
    p.append(poke(0x80d2, 0, 5, 0, 0))
    p.append(poke(0x6fbe, *s8(r, 0, 2, 3)))
    p.append(poke(0x7001, *[v for _ in range(4) for v in r.sample(range(5), 5)]))
    for t in (0x6fc1, 0x6fe1):
        p.append(poke(t, *[r.choice([1, -1]) * r.randrange(1, 5) for _ in range(32)]))
    p.append(poke(0x7015, *s8(r, -9, 9, 3)))
    for t in range(6):
        p.append(poke(0x1a3b + 27 * t + 0xe, r.choice([0, 2, 1])))
        p.append(poke(0x1a3b + 27 * t + 0x15, r.choice([0, 1])))
    mons = [0] * 18
    for i in range(30):
        c = r.randrange(18)
        b = cells[c] if r.random() < 0.6 else r.randrange(1024)
        if b in cells:
            mons[cells.index(b)] += 1
        rec = [r.randrange(6), i, b & 255, b >> 8, r.randrange(5), r.randrange(4), r.randrange(2), r.randrange(2), 0, 0,
               r.choice([0, 0, 0xfe, 0xff]), 0] + [0] * 10 + [r.choice([0, 0, 2]), r.randrange(256)] + [0] * 4
        p.append(poke(0x8a82 + 28 * i, *rec))
    # shapes: headers in a side buffer, pointed at by the tables
    script = bytearray(0x400)
    for i in range(SHAPES):
        script[8 * i:8 * i + 3] = bytes([0, r.randrange(1, 100), r.randrange(1, 12)])
    ptr = lambda: far(8 * r.randrange(SHAPES), SCRIPT)
    p.append(poke(0xefd4, *[b for _ in range(24) for b in ptr()]))
    p.append(poke(0xfb5e - 8, *[b for _ in range(18) for b in ptr()]))        # door shape indices run from -2
    p.append(poke(0xec9a, *[b for _ in range(12 * 4) for b in ptr()]))
    for i in range(-2, 12):
        p.append(poke(0xa99c + 6 * i, *ptr(), r.randrange(256), r.randrange(256)))
    for i in range(8):                                    # decoration records; chains end
        rec = [r.choice([255, r.randrange(24)]) for _ in range(10)] + [r.choice([0, 0, i + 2 if i < 6 else 0]), r.choice([0, 1, 2, 4, 5])]
        rec += words([r.randint(-60, 200) for _ in range(20)])
        p.append(poke(0xe06a + 52 * i, *rec))
    # things in flight: items and spell missiles over the visible blocks
    p.append(poke(0x71a6, *[r.randrange(0, 200) for _ in range(72)]))
    p.append(poke(0x71ee, *s8(r, -20, 100, 16)))
    p.append(poke(0x71fe, *s8(r, -1, 3, 72)))
    p.append(poke(0x7246, *[v for _ in range(4) for v in r.sample(range(5), 5)]))
    p.append(poke(0x725a, *s8(r, 1, 11, 4), *s8(r, -9, 9, 4), *[r.choice([0, 1]) for _ in range(16)]))
    p.append(poke(0x1d07, *[r.choice([255, r.randrange(12)]) for _ in range(90)]))
    p.append(poke(0xf2f8, *[b for _ in range(12 * 4) for b in ptr()]))
    for i in range(10):
        b = cells[r.randrange(18)] if r.random() < 0.8 else r.randrange(1024)
        p.append(poke(0xdd2c + 18 * i, r.choice([0, 1, 2]), 0, 0, 0, b & 255, b >> 8, r.randrange(4), r.randrange(4),
                      *words([r.randrange(1, 60)]), r.randrange(12), 0, r.choice([0, 0x40, 0x41]), 1, 0, 0, 0, 0))
    p += [w16(0xfbc8, level), w16(0xfbca, block), w16(0xfbcc, d)]
    return dict(block=block, dir=d, pokes=p, script=script.hex())

def decor_vectors():
    """65e5:01c8 on a made-up DAT: the record copy and the shape cuts (graphics method at DS:8086 stubbed)"""
    oracle.STUBS.clear()
    oracle.STUBS['cut'] = ('0000:0500', 4)
    emu = Emu()
    emu.uc.mem_write(0x500, b'\xcb')
    r = random.Random(3001)
    out = []
    for i in range(40):
        n = 8
        recs = bytearray()
        for k in range(n):
            recs += bytes(r.choice([255, 255, r.randrange(20)]) for _ in range(10))
            recs += bytes([r.choice([0, 0, r.randrange(k + 1, n)]) if k + 1 < n else 0, r.randrange(8)])
            recs += bytes(r.randrange(256) for _ in range(40))
        dat = bytes([n, 0]) + bytes(recs)
        wall, dec, used = r.randrange(1, 69), r.choice([255] + list(range(n))), r.randrange(0, 40)
        pokes = [w16(0xf538, used), poke(0xdf4e, 0, 0, TEMP & 255, TEMP >> 8), poke(0x8086, 0, 5, 0, 0), w16(0xfbc8, 1),
                 w16(0xe062, 0), w16(0xe064, TEMP + 0x800), poke(0xefd4, *([0] * 96))]
        emu.uc.mem_write(TEMP * 16 + 0x3e80, bytes(recs))        # the DAT records lie 0x3e80 into the temp buffer
        _, _, calls = emu.run('65e5:01c8', [wall, 3, 0xffff if dec == 255 else dec, 5, 1], pokes, rets=[1] * 200)
        ds = bytes(emu.uc.mem_read(DS * 16, 0x10000))
        out.append(dict(wall=wall, dec=dec, used=used, dat=dat.hex(), shapes=sum(1 for c in calls if c[0] == 'cut'),
                        records=ds[0xe06a + 52 * used:0xe06a + 52 * (used + n)].hex(), after=ds[0xf538] | ds[0xf539] << 8,
                        wallShape=ds[0x18bf + wall]))
    return out

def main():
    decor = decor_vectors()
    with gzip.GzipFile(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'vectors', 'decor.json.gz'), 'wb', mtime=0) as f:
        f.write(json.dumps(decor, separators=(',', ':')).encode())
    print('decor', len(decor), 'vectors')
    oracle.STUBS.clear()
    oracle.STUBS.update(SCENE_STUBS)
    emu = Emu()
    r = random.Random(3000)
    out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'vectors', 'scene.json.gz')
    vectors, failed = [], 0
    for i in range(int(os.environ.get('SCENES', '96'))):
        v = unit(r, 1 + i % 12)
        front = emu.run('679a:0000', [v['block'], v['dir']], v['pokes'] + [], bytes.fromhex(v['script']))
        # the side the viewer faces is set by 044b from the direction: done here, as in the port's setupView
        side = next(bytes.fromhex(b) for o, b in v['pokes'] if o == 0x1991)[v['dir']]
        emu.uc.mem_write(DS * 16 + 0xa9c6, bytes([side]))
        emu.uc.mem_write(DS * 16 + 0xf4bc, ((((v['block'] >> 5) + (v['block'] & 0x1f) + v['dir']) & 1)).to_bytes(2, 'little'))
        try:
            _, _, calls = emu.run('679a:1e18', [0], v['pokes'], keep=True)
        except (UcError, RuntimeError):
            failed += 1
            continue
        v['calls'] = [c for c in calls if c[0] in ('draw', 'mirror', 'clip', 'scale', 'grey', 'greymirror')]
        vectors.append(v)
    with gzip.GzipFile(out_path, 'wb', mtime=0) as f:
        f.write(json.dumps(vectors, separators=(',', ':')).encode())
    print('scene', len(vectors), 'vectors', failed, 'not run', os.path.getsize(out_path), 'bytes', sum(len(v['calls']) for v in vectors), 'calls')

if __name__ == '__main__':
    main()

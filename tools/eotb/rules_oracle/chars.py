"""Unicorn vectors for the character timers, food, the monster shuffle and experience (units 2414 and 1de8) on
synthetic worlds; every table read is replaced with random values."""
import gzip, json, os, random
import oracle, monsters
from oracle import poke, w16
from monsters import le, le32, u8s, world

STUBS = {
    'spell.expire': ('1ef3:0d78', 2), 'char.redraw': ('2547:0991', 1), 'food.redraw': ('2547:04a0', 1),
    'text.build': ('1000:57ae', 6), 'text.show': ('2de7:060a', 2), 'sound': ('277d:0070', 1), 'spell.end': ('1ef3:0f86', 2),
    'party.check': ('1de8:093b', 0), 'char.page': ('2547:0544', 1),
    'char.timer': ('2414:05ed', 5),
}

def chars(r, now):
    p = []
    for c in range(6):
        base = 0xf580 + 0xf3 * c
        p.append(poke(base + 1, r.choice([1, 1, 1, 3, 5, 7, 0])))
        p.append(poke(base + 0x1b, r.choice([r.randrange(1, 60), r.randrange(1, 6), 0xfb, 0xf6]), 60))
        p.append(poke(base + 0xd, *u8s(r, 1, 18, 4)))
        p.append(poke(base + 0x17, r.randrange(3, 19)))
        p.append(poke(base + 0x1e, r.randrange(4)))
        p.append(poke(base + 0x23, r.choice([0, 1, 100])))
        p.append(poke(base + 0xe3, r.choice([0, 8, 0x80, 0x88]), 0))
        slots = []
        for i in range(10):
            slots += le32(r.choice([0, 0, 0, now - r.randrange(0, 40), now + r.randrange(1, 90), now]))
        p.append(poke(base + 0xad, *slots))
        p.append(poke(base + 0xd5, *[r.choice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0xfd, 0]) for _ in range(10)]))
        p.append(poke(base + 0x77 + 50, *le(r.choice([0, 1])), *le(r.choice([0, 2]))))
    for i in range(16):
        interval = r.choice([3, 18, 36, 0x222, 1080])
        p.append(poke(0x5ba8 + 16 * i, 0, 5, 0, 0, *le32(interval), *le32(now + r.randint(-9, 60)), *le(r.randrange(8)), 0, r.choice([0, 1])))
    for i in range(1, 3):
        p.append(poke(0x8dd0 + 14 * i + 4, r.choice([0x2f, 5])))
        p.append(poke(0x8dd0 + 14 * i + 0xd, r.choice([2, 1])))
    p += [w16(0x8492, now), w16(0x8494, 0), poke(0xfb44, r.choice([0, 1, 2])),
          w16(0x8784, r.randrange(65536)), w16(0x8786, r.randrange(65536))]
    return p

def u_set(r):
    now = r.randrange(200, 2000)
    ch, delay, code, reuse = r.randrange(6), r.choice([0x12, 0x24, 0x222, 1, 9000]), r.choice([0, 1, 2, 4, 6, 8, 9, 0xfd]), r.choice([0, 1, 1])
    p = chars(r, now)
    if r.random() < 0.3:      # every place taken
        p.append(poke(0xf580 + 0xf3 * ch + 0xad, *sum((le32(now + r.randrange(1, 50)) for _ in range(10)), [])))
    return dict(addr='2414:05ed', args=[ch, delay, 0, code, reuse], pokes=p, port=['charTimer', ch, delay, code, reuse])

def u_fire(r):
    now = r.randrange(200, 2000)
    ch = r.randrange(6)
    return dict(addr='2414:07ca', args=[ch], pokes=chars(r, now), port=['charFire', ch])

def u_food(r):
    return dict(addr='2414:0c82', args=[0], pokes=chars(r, 500), port=['hunger'])

def u_shuffle(r):
    p, *_ = world(r)
    return dict(addr='2414:0ce7', args=[0], pokes=p, port=['shuffle'])

def u_xp(r):
    p = chars(r, 500)
    p.append(poke(0x115f, *[r.choice([1, 1, 2, 3]) for _ in range(16)]))
    p.append(poke(0x35d4, *[r.choice([0, 1, 2, 3, 0xff]) for _ in range(64)]))
    # four threshold tables placed in free memory, with the far pointers to them
    for k in range(4):
        at = 0xd000 + 0x80 * k
        p.append(poke(0x35bc + 4 * k, *le(at), *le(oracle.DS)))
        rows, v = [], 0
        for lv in range(20):
            v += r.choice([1, 100, 1000, 40000])
            rows += le32(v if lv < 14 else 0xffffffff)
        p.append(poke(at, *rows))
    p += [poke(0x174b, *[r.choice([4, 6, 8, 10, 12]) for _ in range(15)], *[r.choice([0, 0, 4, 10]) for _ in range(15)],
               *[r.choice([0, 0, 0, 6]) for _ in range(15)]), poke(0x1778, *u8s(r, -3, 4, 25))]
    for c in range(6):
        base = 0xf580 + 0xf3 * c
        p.append(poke(base + 0x20, r.randrange(15)))
        p.append(poke(base + 0x24, *u8s(r, 1, 9, 3), *sum((le32(r.choice([0, 1, 99, 1000, 70000])) for _ in range(3)), [])))
    amount = r.choice([0, 1, 7, 600, 5000, 30000])
    return dict(addr='1de8:0c2b', args=[amount], pokes=p, port=['experience', amount])

UNITS = dict(set=(u_set, 150), fire=(u_fire, 200), food=(u_food, 40), shuffle=(u_shuffle, 40), xp=(u_xp, 200))

def main():
    here = os.path.dirname(os.path.abspath(__file__))
    for k, (name, (unit, n)) in enumerate(UNITS.items()):
        oracle.STUBS.clear()
        oracle.STUBS.update(STUBS)
        del oracle.STUBS['char.timer']                       # the setter runs inside the other routines
        emu = monsters.fresh()
        r = random.Random(5000 + k)
        vectors, why = [], []
        for i in range(n):
            v = unit(r)
            try:
                ax, writes, calls = emu.run(v.pop('addr'), v.pop('args'), v['pokes'])
            except (oracle.UcError, RuntimeError) as e:
                why.append(str(e))
                emu = monsters.fresh()
                continue
            v.update(writes=[w for w in writes if w[0] < 0xfe00], calls=calls)
            vectors.append(v)
        out = os.path.join(here, 'vectors', f'chr-{name}.json.gz')
        with gzip.GzipFile(out, 'wb', mtime=0) as f:
            f.write(json.dumps(vectors, separators=(',', ':')).encode())
        print('chr', name, len(vectors), 'vectors', len(why), 'not run', sum(len(v['calls']) for v in vectors), 'calls', sorted(set(why))[:3])

if __name__ == '__main__':
    main()

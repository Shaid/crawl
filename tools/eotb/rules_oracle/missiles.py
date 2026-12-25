"""Unicorn vectors for throwing, launching, the flying things, potions, food and saving throws on synthetic worlds."""
import gzip, json, os, random
import oracle, monsters
from oracle import poke, w16
from monsters import TYPES, le, le32, u8s, world

STUBS = {
    'sound': ('277d:0070', 1), 'sound.at': ('277d:0106', 2), 'sound.door': ('277d:00f3', 1), 'script': ('222e:1da8', 2),
    'wall.hit': ('222e:0896', 2), 'spell.impact': ('1ef3:00cd', 2), 'char.redraw': ('2547:0991', 1),
    'char.redraw.b': ('2547:033f', 1), 'food.redraw': ('2547:04a0', 1), 'char.flash': ('1ef3:0665', 1),
    'text.build': ('1000:57ae', 6), 'text.show': ('2de7:060a', 2), 'char.unhide': ('1ef3:12a1', 2),
    'monster.flash': ('18e6:0dca', 2), 'party.xp': ('1de8:0c2b', 1), 'game.end': ('69a0:160a', 0), 'game.end2': ('17c8:058a', 0),
    'party.check': ('1de8:093b', 0), 'char.page': ('2547:0544', 1), 'spell.end': ('1ef3:0f86', 2),
    'char.timer': ('2414:05ed', 5), 'timer.drop': ('2414:0c2d', 2), 'msg.name': ('1d1c:07a7', 3),
    'cursor': ('17a9:010c', 1), 'slot.redraw': ('1bd2:0917', 3),
}
# item types: 1 sword, 2 dart, 3 dagger (thrown), 4 bow, 5 sling, 0x10 arrow, 9 stone, 14 potion, 0x1f food
def items(r, kinds, block=0):
    p = []
    for i in range(1, 13):
        k = r.choice(kinds)
        p.append(poke(0x8dd0 + 14 * i, *u8s(r, 0, 20, 2), r.choice([0, 0, 8, 0x10]), r.randrange(8), k, 0,
                      *le(r.choice([0, 5])), 0, 0, 0, 0, 0, r.randint(-2, 8) & 255))
    return p

def types(r):
    p = []
    for k, use in ((1, 1), (2, 2), (3, 2), (4, 3), (5, 3), (0x10, 0), (9, 0), (14, 14), (0x1f, 7)):
        p.append(poke(0xa9f0 + 16 * k + 5, r.choice([0xff] * 8 + [1]), 0, r.randrange(1, 3), r.randrange(1, 9), r.randrange(3),
                      r.randrange(1, 3), r.randrange(1, 13)))
        p.append(poke(0xa9f0 + 16 * k + 0xe, use, 0))
    p.append(poke(0x552f + 4, 0x10))
    p.append(poke(0x552f + 5, 9))
    p.append(poke(0x181f, *u8s(r, 8, 20, 16)))
    return p

def heroes(r):
    """tables and records the to-hit, damage, throw and save routines read"""
    p = [poke(0x1790, 0xe0, 1, 0x20, 0xff), poke(0x1a1b, *u8s(r, 0, 3, 16)), poke(0x1a2b, *u8s(r, 0, 3, 16))]
    p += [poke(0x3439, *u8s(r, -3, 7, 26)), poke(0x345c, *u8s(r, -3, 7, 26))]
    for steps, values in ((0x3430, 0x3435), (0x3453, 0x3458)):
        p += [poke(steps, *sorted(r.randrange(100) for _ in range(5))), poke(values, *u8s(r, 0, 7, 5))]
    p.append(poke(0x3474, *sum((le(r.randint(-3, 3) & 0xffff) for _ in range(21)), [])))
    p += [poke(0x116e, *u8s(r, 0, 3, 16)), poke(0x3610, *u8s(r, 1, 3, 4), *u8s(r, 1, 4, 4))]
    p.append(poke(0x1231, *[r.choice([0xff] * 12 + [5]) for _ in range(16)]))
    p.append(poke(0x35d4, *[r.choice([0, 1, 2, 3, 4, 5] if i % 4 == 0 else [0, 1, 2, 3, 0xff]) for i in range(64)]))   # every class has a first place
    for t in sorted(set(TYPES)):
        p.append(poke(0x1a3b + 27 * t, r.choice([10, 10, 8, 4, -8]) & 255))
        p.append(poke(0x1a3b + 27 * t + 0xe, r.choice([0, 1, 4])))
    # saving throw tables, their rows placed in free memory
    p += [poke(0x341e, *u8s(r, 3, 14, 6)), poke(0x3424, *u8s(r, 1, 4, 6)), poke(0x342a, *u8s(r, 3, 6, 6)), poke(0x54f6, *u8s(r, -1, 4, 25))]
    for k in range(6):
        at = 0xd400 + 0x80 * k
        p += [poke(0x3406 + 4 * k, *le(at), *le(oracle.DS)), poke(at, *u8s(r, 2, 19, 0x60))]
    for c in range(6):
        base = 0xf580 + 0xf3 * c
        p += [poke(base + 1, r.choice([1] * 20 + [5, 3, 0])), poke(base + 0x1b, r.choice([40] * 12 + [3, 0]), r.randrange(40, 61)),
              poke(base + 0xd, r.randrange(3, 20)), poke(base + 0xf, r.choice([0, 0, 40])), poke(base + 0x15, r.randrange(3, 19)),
              poke(base + 0x17, r.randrange(3, 19)), poke(base + 0x1d, r.randint(-5, 10) & 255), poke(base + 0x1e, r.choice([0] * 12 + [1, 2])),
              poke(base + 0x1f, r.randrange(8)), poke(base + 0x20, r.randrange(15)), poke(base + 0x23, r.choice([0, 50, 90, 100])),
              poke(base + 0x24, r.randrange(1, 15)), poke(base + 0xe3, r.choice([0, 0, 4, 0x80]), 0), poke(base + 0xf4 - 1, 0)]
        inv = [r.choice([0, 0, 0] + list(range(1, 13))) for _ in range(27)]
        p.append(poke(base + 0x77, *sum((le(v) for v in inv), [])))
        p.append(poke(base + 0x97, *le(r.choice([0, 0, 0]))))
    return p

def base_world(r):
    p, party, group, n = world(r)
    p += heroes(r) + types(r)
    p += [poke(0xfb44, r.choice([0] * 10 + [1])), w16(0x814a, 0)]
    return p, party, n

def u_fire(r):
    """1bd2:1001 with a thrown weapon or a launcher in the hand"""
    p, party, n = base_world(r)
    ch, hand, d = r.choice([0, 1, 2, 3, 4]), r.randrange(2), r.randrange(4)
    p += items(r, [2, 3, 4, 5, 0x10, 0x10, 9, 1])
    p += [w16(0xfbcc, d), w16(0xf580 + 0xf3 * ch + 0x77 + 2 * hand, r.randrange(1, 13))]
    if r.random() < 0.3:          # a quiver: one item list of its own
        it = r.randrange(1, 13)
        p += [w16(0xf580 + 0xf3 * ch + 0x97, it), poke(0x8dd0 + 14 * it + 4, 0x10), poke(0x8dd0 + 14 * it + 5, 0),
              w16(0x8dd0 + 14 * it + 8, it), w16(0x8dd0 + 14 * it + 10, it)]
    for i in range(10):
        p.append(poke(0xdd2c + 18 * i, 1 if r.random() < 0.05 else 0))
    return dict(addr='1bd2:1001', args=[ch, hand], pokes=p, port=['useHand', ch, hand])

def flying(r, party, p):
    """flying items, each in the list of its block"""
    d = r.randrange(4)
    p += [w16(0xfbcc, d), poke(0x5cab, *[r.choice([0, 1, 2, 3, 0x80, 0x81, 0x82, 0x83]) for _ in range(16)])]
    lists = {}
    used = 0
    for i in range(10):
        rec = [0] * 18
        if used < 8 and r.random() < 0.3:
            used += 1
            item = used
            px, py = party & 31, party >> 5
            b = r.choice([party, party, ((py + r.randint(-2, 2)) % 32) * 32 + (px + r.randint(-2, 2)) % 32])
            pos, fdir = r.randrange(4), r.randrange(4)
            lists.setdefault(b, []).append((item, pos | 4))
            rec[0], rec[2] = 1, r.choice([0, 0, 0, 1])
            rec[4:6] = le(b)
            rec[6], rec[7] = pos, fdir
            rec[8:10] = le(item)
            rec[0xa] = r.choice([2, 3, 4, 9, 1])
            rec[0xb] = r.choice([0, 1, 2, 0xff])
            rec[0xc] = r.choice([0, 0, 0x20])
            rec[0xd] = r.choice([0, 1, 5, 12, 12])
        p.append(poke(0xdd2c + 18 * i, *rec))
    for b, its in lists.items():
        for j, (item, pos) in enumerate(its):
            nxt, prv = its[(j + 1) % len(its)][0], its[j - 1][0]
            p.append(poke(0x8dd0 + 14 * item + 5, pos, *le(b), *le(nxt), *le(prv), 1))
        p.append(w16(0xb894 + 9 * b + 5, its[0][0]))
    return p, lists

def u_fly(r):
    p, party, n = base_world(r)
    p += items(r, [2, 3, 9, 0x10])
    p, lists = flying(r, party, p)
    return dict(addr='2414:0285', args=[0], pokes=p, port=['flyingStep'])

def u_update(r):
    p, party, n = base_world(r)
    p += items(r, [2, 3, 9, 0x10])
    p, lists = flying(r, party, p)
    return dict(addr='2414:0d63', args=[], pokes=p, port=['flyingUpdate'])

def u_drink(r):
    p, party, n = base_world(r)
    ch, hand = r.randrange(6), r.randrange(2)
    p += items(r, [14]) + [w16(0xf580 + 0xf3 * ch + 0x77 + 2 * hand, 1), poke(0x8dd0 + 14 + 0xd, r.randrange(1, 9))]
    return dict(addr='1bd2:0d2d', args=[ch, hand], pokes=p, port=['drink', ch, hand])

def u_eat(r):
    p, party, n = base_world(r)
    ch = r.randrange(6)
    p += items(r, [0x1f, 0x1f, 0x31, 9])
    p += [w16(0x814a, 0), w16(0xfbce, r.choice([0, 1, 2, 3, 4]))]
    return dict(addr='1acd:07e0', args=[ch], pokes=p, port=['eat', ch])

def u_status(r):
    p, party, n = base_world(r)
    ch, mask, kind, rounds, what, keep = r.randrange(6), r.choice([2, 4]), r.randrange(5), r.choice([1, 5]), r.choice([8, 9]), r.choice([0, 1])
    return dict(addr='1de8:101a', args=[ch, mask, 0x39b0, oracle.DS, kind, rounds, what, keep], pokes=p,
                port=['status', ch, mask, kind, rounds, what, keep])

UNITS = dict(fire=(u_fire, 400), fly=(u_fly, 300), update=(u_update, 150), drink=(u_drink, 120), eat=(u_eat, 60), status=(u_status, 200))

def main():
    here = os.path.dirname(os.path.abspath(__file__))
    for k, (name, (unit, n)) in enumerate(UNITS.items()):
        oracle.STUBS.clear()
        oracle.STUBS.update(STUBS)
        emu = monsters.fresh()
        r = random.Random(6000 + k)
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
        out = os.path.join(here, 'vectors', f'mis-{name}.json.gz')
        with gzip.GzipFile(out, 'wb', mtime=0) as f:
            f.write(json.dumps(vectors, separators=(',', ':')).encode())
        print('mis', name, len(vectors), 'vectors', len(why), 'not run', sum(len(v['calls']) for v in vectors), 'calls', sorted(set(why))[:3])

if __name__ == '__main__':
    main()

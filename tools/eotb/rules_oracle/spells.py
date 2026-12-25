"""Unicorn vectors for casting, the spell routines, spell missiles, effect ends and armour class, on synthetic worlds."""
import gzip, json, os, random
import oracle, monsters, missiles
from oracle import poke, w16
from monsters import TYPES, le, u8s

STUBS = dict(missiles.STUBS)
for k in ('wall.hit', 'char.unhide', 'spell.end', 'timer.drop'):
    del STUBS[k]   # these run as they are
STUBS.update({
    'char.flash': ('1ef3:0665', 1), 'spell.flash': ('1ef3:06e7', 0), 'spell.impact': ('1ef3:00cd', 2), 'wall.hit': ('222e:0896', 2),
    'print': ('2de7:060a', 2), 'msg': ('182c:0b8f', 2), 'sprintf': ('1000:57ae', 6), 'page.a': ('1cf7:0028', 0), 'page.b': ('1cf7:00b4', 0),
    'page.c': ('1cf7:0140', 0), 'cursor': ('17a9:010c', 1), 'cursor.b': ('2bf3:00a8', 2), 'view.draw': ('1d1c:0583', 0),
    'monster.flash': ('18e6:0dca', 2), 'screen': ('679a:1f51', 1), 'screen.b': ('679a:1e18', 1), 'screen.c': ('2bbe:01fe', 4),
    'screen.d': ('2bbe:02c2', 0), 'screen.e': ('1ef3:2ebc', 7), 'spell.close': ('1ef3:2541', 2), 'spell.ask': ('1ef3:059d', 0), 'delay': ('182c:0425', 1),
})
NUMBERS = [n for n in range(1, 50) if n not in (5, 9)]
LAUNCH = [4, 10, 13, 14, 16, 18, 21, 25, 47]

def world(r):
    p, party, n = missiles.base_world(r)
    for t in sorted(set(monsters.TYPES if isinstance(monsters.TYPES, (list, tuple)) else range(8))):
        base = 0x1a3b + 27 * t
        p += [poke(base + 2, r.randrange(1, 12)), poke(base + 0xf, r.randrange(4)), poke(base + 0x1a, r.choice([0, 0, 30, 100]))]
    for c in range(6):
        base = 0xf580 + 0xf3 * c
        p += [poke(base, c)]
        p += [poke(base + 0x20, r.randrange(15)), poke(base + 0x24, *u8s(r, 1, 14, 3)),
              poke(base + 0x37, *[r.choice([0, 1, 4, 13, 25, 0xfc]) for _ in range(60)]),
              poke(base + 0xd5, *[r.choice([0] * 8 + [256 - k for k in (1, 6, 7, 15, 19, 30, 31, 34, 37, 38, 43)]) for _ in range(10)]),
              poke(base + 0xdf, r.choice([0, 0, 9])), poke(base + 0xe0, r.choice([0, 0, 1, 3])), poke(base + 0xe2, r.choice([0, 0, 4])),
              poke(base + 0xe3, *le(r.choice([0, 0, 2, 4, 8, 0x40, 0x80, 0x100, 0x200, 0x106, 0x282]))), poke(base + 0x1f, r.randrange(8))]
        for i in range(10):
            p.append(poke(base + 0xad + 4 * i, *le(r.choice([0, 0, r.randrange(1, 5000)])), 0, 0))
    # items: weapons, armour, rings, a conjured pair, scrolls and a wand
    for i in range(1, 17):
        k = r.choice([1, 2, 9, 0x1b, 0x2f, 0x22, 0x23, 0x30])
        p.append(poke(0x8dd0 + 14 * i, *u8s(r, 0, 20, 2), r.randrange(1, 4), r.randrange(8), k, 0,
                      *le(r.choice([0, 0xfffe])), 0, 0, 0, 0, r.choice([0, 1, 5, 9]), r.choice([0, 0, 1, 2, 5, 0xff])))
    for k in (1, 2, 9, 0x1b, 0x2f, 0x22, 0x23, 0x30):
        p.append(poke(0xa9f0 + 16 * k + 4, r.randint(-6, 0) & 255, r.choice([0xff, 0xff, 1])))
        p.append(poke(0xa9f0 + 16 * k + 0xe, r.choice([0, 0, 1]), 0))
    for i in range(0x33, 0x39):
        p.append(poke(0xa9f0 + 16 * i + 4, r.choice([0xe2, 0xe2, 1])))
    for at in (0x806a, 0x80ae, 0x804e, 0x804a):
        p.append(poke(at, 0x00, 0x05, 0x00, 0x00))
    return p, party, n

def ch_setup(r, p, ch):
    """the caster's variables"""
    p += [poke(0xdf52, ch), poke(0xf43d, r.randrange(2)), poke(0xdcfa, r.randrange(6)), w16(0x8dce, 0),
          poke(0xfbd2, r.choice([0, 0, 0x10, 0x20, 1])), poke(0xf51c, *le(0xf580 + 0xf3 * r.randrange(6)), *le(oracle.DS)),
          w16(0xfb44, 0)]

def spread(r, p, party):
    """the monsters around the party, at most three to a block (a spell's list holds four)"""
    near = [(party + dx + 32 * dy) & 0x3ff for dx in (-1, 0, 1) for dy in (-1, 0, 1) if dx or dy]
    blocks = [b for b in near for _ in range(3)] + [(party + 100 + i) & 0x3ff for i in range(30)]
    r.shuffle(blocks)
    for i in range(30):
        p.append(poke(0x8a82 + 28 * i + 2, *le(blocks[i])))
    for b in set(blocks[:30]):
        p.append(poke(0xb894 + 9 * b + 4, blocks[:30].count(b)))

def ahead(r, p, party):
    """monsters in front of the party more often than chance would put them"""
    spread(r, p, party)
    d = r.randrange(4)
    p.append(w16(0xfbcc, d))
    step = [-32, 1, 32, -1][d]
    if r.random() < 0.7:
        block = (party + step) & 0x3ff
        for i in range(30):
            p.append(poke(0x8a82 + 28 * i + 2, *le((party + 200 + i) & 0x3ff)))
        for i in range(r.randrange(1, 4)):
            p.append(poke(0x8a82 + 28 * i + 2, *le(block), r.choice([0, 1, 2, 3, 4])))
            p.append(poke(0x8a82 + 28 * i + 0xe, *le(r.choice([1, 8, 200]))))
        p.append(poke(0xb894 + 9 * block + 4, 2))

def u_cast(r):
    p, party, n = world(r)
    ch, spell = r.randrange(6), r.choice(NUMBERS)
    ch_setup(r, p, ch)
    ahead(r, p, party)
    p += [poke(0xdd14, *le(0xf580 + 0xf3 * ch + 0x37), *le(oracle.DS)), poke(0xdde2, r.randrange(5)), poke(0xa9c5, r.randrange(6))]
    hand = r.randrange(2)
    if r.random() < 0.3:
        p += [w16(0x8dce, hand + 1), w16(0xf580 + 0xf3 * ch + 0x77 + 2 * hand, r.randrange(1, 11))]
    return dict(addr='1ef3:2676', args=[spell, hand], pokes=p, port=['cast', spell, hand])

def u_target(r):
    p, party, n = world(r)
    ch, spell, to = r.randrange(6), r.choice([1, 8, 12, 22, 27, 30, 31, 34, 36, 37, 40, 42, 45, 48, 49]), r.choice([0, 1, 2, 3, 4, 5, 0xff])
    ch_setup(r, p, ch)
    p += [poke(0xefb8, spell), poke(0xe038, to), poke(0xefba, *le([0xf0b, 0x127f, 0x131a, 0x1b20, 0x1b5a, 0x1ba3, 0x1c75, 0x1ddf, 0x1ecc, 0x1f0b, 0x1fd2, 0x2050, 0x21bc, 0x1865, 0x131a][
        [1, 8, 12, 27, 30, 31, 34, 37, 40, 42, 45, 48, 49, 22, 36].index(spell)]), *le(0x1ef3))]
    return dict(addr='1ef3:08cf', args=[0xe000, oracle.DS], pokes=p, port=['castOn', to])

def u_scroll(r):
    p, party, n = world(r)
    ch, hand, use = r.randrange(6), r.randrange(2), r.choice([9, 10, 18])
    ch_setup(r, p, ch)
    ahead(r, p, party)
    item = r.randrange(1, 11)
    kind = {9: 0x22, 10: 0x23, 18: 0x30}[use]
    value = r.choice({9: [1, 4, 6, 13, 18], 10: [1, 2, 3, 6, 15], 18: [0, 1, 2, 3, 4, 5]}[use])
    p += [w16(0xf580 + 0xf3 * ch + 0x77 + 2 * hand, item), poke(0x8dd0 + 14 * item + 4, kind), poke(0x8dd0 + 14 * item + 0xd, value),
          poke(0x8dd0 + 14 * item + 2, r.choice([1, 2, 5]))]
    if use == 18:
        return dict(addr='1bd2:0ee8', args=[ch, hand], pokes=p, port=['useScroll', ch, hand, use])
    return dict(addr='1ef3:28ed', args=[ch, value + (0x19 if use == 10 else 0), hand], pokes=p, port=['useScroll', ch, hand, use])

def u_monster(r):
    p, party, n = world(r)
    kind, block, pos, d = r.randrange(12), r.randrange(1024), r.randrange(4), r.randrange(4)
    for i in range(10):
        p.append(poke(0xdd2c + 18 * i, r.choice([0, 0, 1])))
    return dict(addr='1ef3:097b', args=[0xff, kind, block, pos, d], pokes=p, port=['launch', 0xff, kind, block, pos, d])

def u_impact(r):
    """spell missiles in flight"""
    p, party, n = world(r)
    ahead(r, p, party)
    p.append(poke(0x5cab, *[r.choice([0, 1, 2, 3, 0x80, 0x81, 0x82, 0x83]) for _ in range(16)]))
    used = 0
    for i in range(10):
        rec = [0] * 18
        if used < 3 and r.random() < 0.3:
            used += 1
            kind = r.randrange(12)
            px, py = party & 31, party >> 5
            b = r.choice([party, party, (party - 32) & 0x3ff, (party + 1) & 0x3ff, ((py + r.randint(-1, 1)) % 32) * 32 + (px + r.randint(-1, 1)) % 32])
            flags = [0x52, 0x49, 0x50, 0x50, 0x12, 0x72, 0x50, 0x12, 0x50, 0x52, 0x10, 0x10]
            rec[0], rec[2] = 2, r.choice([0, 0, 0, 1])
            rec[4:6] = le(b)
            rec[6], rec[7] = r.randrange(4), r.randrange(4)
            rec[8:10] = le(kind)
            rec[0xa] = r.randrange(4)
            rec[0xb] = r.choice([0, 1, 2, 0xff])
            rec[0xc] = r.choice([0, 1, 2, 4, 8, 0x10, 0x20, 0x40, 0x72, 0x5f])
            rec[0xd] = r.choice([0, 1, 5, 12])
            fn = r.choice([0x10f2, 0x12e3, 0x141e, 0x146b, 0x1530, 0x162a, 0x17d8, 0x1a30, 0x2032, 0x208a, 0x20a8, 0x2145])
            rec[0xe:0x12] = le(fn) + le(0x1ef3)
        p.append(poke(0xdd2c + 18 * i, *rec))
    return dict(addr='2414:0285', args=[0], pokes=p, port=['flyingStep'])

def u_expire(r):
    p, party, n = world(r)
    ch, spell = r.randrange(6), r.choice([1, 3, 6, 7, 8, 15, 19, 26, 30, 31, 32, 34, 37, 38, 43])
    ch_setup(r, p, r.randrange(6))
    p += [w16(0xf580 + 0xf3 * ch + 0x77 + 2 * r.randrange(2), r.choice([0xb, 0xc, 3]))]
    return dict(addr='1ef3:0d78', args=[spell, ch], pokes=p, port=['expire', spell, ch])

def u_armor(r):
    p, party, n = world(r)
    ch = r.randrange(6)
    base = 0xf580 + 0xf3 * ch
    for slot in (1, 17, 18, 19, 20, 21, 22, 25, 26):
        p.append(w16(base + 0x77 + 2 * slot, r.choice([0, 0, 1, 2, 3, 4, 5, 6, 7, 8])))
    return dict(addr='1de8:0d5e', args=[ch], pokes=p, port=['armorClass', ch])

def u_absorb(r):
    p, party, n = world(r)
    c = 0xf580 + 0xf3 * r.randrange(6)
    return dict(addr='1ef3:18a2', args=[c, oracle.DS], pokes=p, port=['absorb', c])

UNITS = dict(cast=(u_cast, 700), target=(u_target, 150), scroll=(u_scroll, 150), monster=(u_monster, 40), impact=(u_impact, 500),
             expire=(u_expire, 120), armor=(u_armor, 150), absorb=(u_absorb, 30))

def main():
    import sys
    here = os.path.dirname(os.path.abspath(__file__))
    want = sys.argv[1:] or list(UNITS)
    for k, (name, (unit, n)) in enumerate(UNITS.items()):
        if name not in want:
            continue
        oracle.STUBS.clear()
        oracle.STUBS.update(STUBS)
        emu = monsters.fresh()
        r = random.Random(8000 + k)
        vectors, why = [], []
        for i in range(n):
            v = unit(r)
            try:
                ax, writes, calls = emu.run(v.pop('addr'), v.pop('args'), v['pokes'])
            except (oracle.UcError, RuntimeError) as e:
                why.append(str(e))
                emu = monsters.fresh()
                continue
            v.update(ax=ax, writes=[w for w in writes if w[0] < 0xfe00], calls=calls)
            vectors.append(v)
        with gzip.GzipFile(os.path.join(here, 'vectors', f'spl-{name}.json.gz'), 'wb', mtime=0) as f:
            f.write(json.dumps(vectors, separators=(',', ':')).encode())
        print('spl', name, len(vectors), 'vectors', len(why), 'not run', sum(len(v['calls']) for v in vectors), 'calls', sorted(set(why))[:3])

if __name__ == '__main__':
    main()

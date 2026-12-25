"""Unicorn vectors for the scheduler, the monsters and damage (units 2414 / 18e6, 1de8:09b9) on synthetic worlds.
Every table the routines read is replaced with random values, so no byte of the game reaches a vector; writes in the
stack's range are dropped."""
import gzip, json, os, random
import oracle
from oracle import Emu, poke, w16, UcError

oracle.STUBS.clear()
oracle.STUBS.update({
    'sound': ('277d:0070', 1), 'sound.monster': ('277d:00f3', 1), 'sound.at': ('277d:0106', 2), 'view.draw': ('679a:1f51', 1),
    'monster.spell': ('1ef3:097b', 5), 'monster.throw': ('1bd2:07de', 6), 'char.status': ('1de8:101a', 8),
    'item.break': ('1bd2:000e', 1), 'attack.absorbed': ('1ef3:18a2', 2), 'text.show': ('2de7:060a', 2),
    'text.build': ('1000:57ae', 6), 'party.xp': ('1de8:0c2b', 1), 'objects.update': ('2414:0d63', 0),
    'game.end': ('69a0:160a', 0), 'game.end2': ('17c8:058a', 0), 'spell.end': ('1ef3:0f86', 2), 'party.check': ('1de8:093b', 0),
    'char.page': ('2547:0544', 1), 'char.redraw': ('2547:0991', 1), 'char.timer': ('2414:05ed', 5),
    'monster.flash': ('18e6:0dca', 2), 'char.unhide': ('1ef3:12a1', 2), 'item.ranged.a': ('1de8:0537', 3), 'run': ('222e:1da8', 2), 'timer': ('0000:0500', 1),
})

TYPES = [0, 3, 4, 12, 14, 15, 16, 17, 21]

def le(v):
    return [v & 255, (v >> 8) & 255]

def le32(v):
    return le(v) + le(v >> 16)

def u8s(r, lo, hi, n):
    return [r.randint(lo, hi) & 255 for _ in range(n)]

def world(r):
    px, py = r.randrange(4, 27), r.randrange(4, 27)
    party = py * 32 + px
    d = r.randrange(4)
    p = []
    near = lambda k: ((py + r.randint(-k, k)) % 32) * 32 + ((px + r.randint(-k, k)) % 32)
    p.append(poke(0x1790, *r.choice([[0xe0, 1, 0x20, 0xff], [0x20, 0xff, 0xe0, 1]])))
    p.append(poke(0x7fbc, *[r.choice([0, 1, 2, 3, 4, 5, 6, 7, 2 * r.randrange(4), 0xff]) for _ in range(16)]))
    p += [poke(0x31f2, *u8s(r, 0, 3, 4)), poke(0x31f6, *u8s(r, 0, 3, 8))]
    p += [poke(0x31fe, *sum((le(r.randrange(8)) for _ in range(16)), [])), w16(0x321e, r.randrange(2))]
    p += [poke(0x3220, *u8s(r, 0, 20, 3)), poke(0x3223, *u8s(r, 0, 90, 3)), poke(0x3226, *u8s(r, 0, 20, 9)), poke(0x322f, *u8s(r, 0, 90, 5))]
    p += [poke(0x3234, *u8s(r, -1, 1, 3)), poke(0x3237, *u8s(r, -1, 2, 5))]
    p += [poke(0x323b, *[r.choice([0, 1, 1]) for _ in range(16)]), poke(0x324b, *u8s(r, 0, 3, 16))]
    p += [poke(0x325b, *u8s(r, 0, 5, 48)), poke(0x328b, *u8s(r, 0, 1, 16)), poke(0x1991, *u8s(r, 0, 3, 4))]
    for t in sorted(set(TYPES)):
        rec = [0] * 27
        rec[1] = r.randrange(5, 22)
        rec[3] = r.randrange(0, 4)
        for i in range(3):
            rec[4 + 3 * i:7 + 3 * i] = [r.randrange(0, 4), r.randrange(1, 9), r.randrange(0, 4)]
        rec[0xe] = r.choice([0, 0, 8, 0x40, 0x40, 0x48, 0x80, 0x10, 0x20, 0xf8])
        rec[0x13:0x15] = le(r.randrange(2000))
        rec[0x15] = r.choice([0, 0, 0, 1])
        rec[0x16], rec[0x17] = r.randrange(90), r.randrange(90)
        p.append(poke(0x1a3b + 27 * t, *rec))
    # walls
    p.append(poke(0x194b, *[r.choice([0, 3, 7, 7, 7, 4, 1, r.randrange(256)]) for _ in range(40)]))
    blocks = {}
    for y in range(py - 4, py + 5):
        for x in range(px - 4, px + 5):
            b = (y % 32) * 32 + x % 32
            open_ = r.random() < 0.6
            blocks[b] = [1, 1, 1, 1] if open_ else [r.randrange(40) for _ in range(4)]
    # wall number 1 is an open passage
    p.append(poke(0x194c, 7))
    count, quarters = {}, {}
    n_mon = r.randrange(2, 12)
    group = r.randrange(4)
    for i in range(30):
        rec = [0] * 28
        if i and i <= n_mon:
            b = r.choice([near(1), near(2), near(3), near(1), r.choice([party - 32, party + 32, party - 1, party + 1])])
            used = quarters.setdefault(b, [])
            pos = r.choice([0, 1, 2, 3, 4] if not used else [q for q in range(4) if q not in used] or [0])
            if len(used) < 4 and b != party:
                used.append(pos)
                count[b] = len(used)
                t = r.choice(TYPES)
                rec[0] = t
                rec[1] = r.choice([group, group, r.randrange(4)])
                rec[2:4] = le(b)
                rec[4], rec[5], rec[6] = pos, r.randrange(4), r.randrange(2)
                rec[8] = r.choice([0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
                rec[9] = r.choice([0, 1, 7, 0xff])
                rec[0xb] = r.randrange(0, 3)
                rec[0xc:0x10] = le(r.randrange(1, 60)) + le(r.choice([r.randrange(1, 60), r.randrange(1, 60), 0]))
                rec[0x10:0x12] = le(r.choice([party, near(4)]))
                rec[0x12:0x14] = le(r.choice([0, 1, 2]))
                rec[0x14:0x16] = le(r.choice([0, 0, 3]))
                rec[0x16] = r.choice([0, 1, 4, 5, 8, r.randrange(256)])
                rec[0x18], rec[0x19] = r.choice([0, 0, 2]), r.choice([0, 1, 4, 0xff])
        p.append(poke(0x8a82 + 28 * i, *rec))
    for b, walls in blocks.items():
        p.append(poke(0xb894 + 9 * b, *walls, count.get(b, 0), 0, 0, 0, 0))
    p.append(poke(0xb894, 0, 0, 0, 0, 0, 0, 0, 0, 0))
    # items: a few records to copy, the rest free
    for i in range(12):
        p.append(poke(0x8dd0 + 14 * i, *u8s(r, 0, 30, 6), *le(r.choice([0, 5]) if i else 0), *([0] * 4), 0, 0))
    for i in range(12, 70):
        p.append(poke(0x8dd0 + 14 * i + 6, 0xff, 0xff))
    p.append(poke(0x8dd0 + 14 * 0x3c, *u8s(r, 0, 30, 6), 0, 0, 0, 0, 0, 0, 0, 0))
    for c in range(6):
        base = 0xf580 + 0xf3 * c
        p.append(poke(base + 1, r.choice([1, 1, 1, 5, 0])))
        p.append(poke(base + 0x1b, r.choice([r.randrange(1, 60), r.randrange(1, 12), 0xfb, 0xf6]), 60, r.randint(-5, 10) & 255))
        p.append(poke(base + 0xdf, r.choice([0, 0, 3, 40])))
        p.append(poke(base + 0xe2, r.choice([0, 0, 5]), r.choice([0, 4, 0x200, 0x204, 0x80]) & 255, r.choice([0, 0, 2]), 0, 0))
    p += [w16(0xfbca, party), w16(0xfbcc, d), w16(0xfbd2, r.choice([0, 0x20])), poke(0xfb44, r.choice([0, 1])),
          poke(0xf442, r.choice([0, 0, 1])), w16(0xf518, r.choice([0, 1])), w16(0x849e, r.choice([2, 3])),
          w16(0xfc04, 0), w16(0xfc06, 0), w16(0x8784, r.randrange(65536)), w16(0x8786, r.randrange(65536)),
          w16(0x8492, r.randrange(1000)), w16(0x8494, 0), w16(0xfbc8, 1 + r.randrange(12))]
    seen = [party + o for o in (-64, -32, -33, -31, 0, -1, 1)] + [r.choice(list(blocks)) for _ in range(8)]
    p.append(poke(0xa9c8, *sum((le(b) for b in seen), [])))
    p.append(poke(0xdf4c, 0))
    return p, party, group, n_mon

def u_turn(r):
    p, party, group, _ = world(r)
    return dict(addr='18e6:0cc8', args=[group], pokes=p, port=['monsterTurn', group])

def u_melee(r):
    p, party, group, n = world(r)
    m = 1 + r.randrange(n)
    return dict(addr='18e6:10f3', args=[0x8a82 + 28 * m, oracle.DS], pokes=p, port=['melee', m])

def u_damage(r):
    p, party, group, n = world(r)
    m, amount = 1 + r.randrange(n), r.choice([1, 5, 30, 100])
    return dict(addr='18e6:0fbe', args=[0x8a82 + 28 * m, oracle.DS, amount], pokes=p, port=['damage', m, amount])

def u_char(r):
    p, *_ = world(r)
    c, amount = r.randrange(6), r.choice([1, 3, 9, 40, 200])
    return dict(addr='1de8:09b9', args=[c, amount], pokes=p, port=['damageChar', c, amount])

def u_sched(r):
    p = []
    now = r.randrange(100, 200)
    p += [w16(0x8492, now), w16(0x8494, 0), w16(0x5ca8, 16)]
    for i in range(16):
        interval = r.choice([3, 5, 20, 50, 1080])
        p.append(poke(0x5ba8 + 16 * i, 0, 5, 0, 0, *le32(interval), *le32(now + r.randint(-9, 9)), *le(r.randrange(8)), 0, r.choice([0, 1, 1])))
    return dict(addr='2414:04e7', args=[], pokes=p, port=['timers'])

def u_stimer(r):
    p, party, group, _ = world(r)
    now = r.randrange(100, 200)
    p += [w16(0x8492, now), poke(0xf51b, r.choice([0, 1, 2, 3, 3])), poke(0xf512, *le32(now + r.randint(-2, 2))),
          w16(0xf540, r.randrange(4)), w16(0xfb32, r.randrange(4)), w16(0xf510, r.randrange(1, 900))]
    if r.random() < 0.5:      # every record alive and placed: the far one is removed
        for i in range(1, 30):
            b = r.randrange(1024)
            p.append(poke(0x8a82 + 28 * i + 2, *le(b)))
            p.append(poke(0x8a82 + 28 * i + 0xe, 9, 0))
            p.append(poke(0x8a82 + 28 * i, r.choice(TYPES)))
    return dict(addr='18e6:1410', args=[], pokes=p, port=['scriptTimer'])

def u_attack(r):
    p, party, group, n = world(r)
    px, py = party & 31, party >> 5
    d = r.randrange(4)
    ahead = (party + (-32, 1, 32, -1)[d]) & 0x3ff
    p += [w16(0xfbcc, d), poke(0x1790, 0xe0, 1, 0x20, 0xff), poke(0xa9c6, r.randrange(4))]
    p.append(poke(0x1905, *[r.choice([0, 1, 0xff]) for _ in range(40)]))
    p.append(poke(0x329b, *u8s(r, 0, 3, 32)))
    p += [poke(0x3439, *u8s(r, -3, 7, 26)), poke(0x345c, *u8s(r, -3, 7, 26))]
    for steps, values, at in ((0x3430, 0x3435, 0), (0x3453, 0x3458, 0)):
        p += [poke(steps, *sorted(r.randrange(100) for _ in range(5))), poke(values, *u8s(r, 0, 7, 5))]
    p.append(poke(0x3474, *sum((le(r.randint(-3, 3) & 0xffff) for _ in range(21)), [])))
    p += [poke(0x116e, *u8s(r, 0, 3, 16)), poke(0x3610, *u8s(r, 1, 3, 4), *u8s(r, 1, 4, 4))]
    p.append(poke(0x1231, *[r.choice([0xff] * 24 + [5, 2]) for _ in range(16)]))
    for t in sorted(set(TYPES)):
        p.append(poke(0x1a3b + 27 * t, r.choice([10, 10, 10, 10, 8, 4, -8]) & 255))
        p.append(poke(0x1a3b + 27 * t + 0xe, r.choice([0, 1, 4, 5])))
        p.append(poke(0x1a3b + 27 * t + 0x1a, r.choice([0, 0, 60, 100])))
    # items 1..8 with types of their own; 57 kinds cover the shrugged-off range
    kinds = [r.choice([1, 2, 3, 8, 52, 54, 56]) for _ in range(9)]
    for i in range(9):
        p.append(poke(0x8dd0 + 14 * i, *u8s(r, 0, 9, 2), r.choice([0, 0, 8, 0x10, 0x18]), 0, kinds[i], 0, 5 if i else 0, 0, 0, 0, 0, 0, r.randint(-3, 5) & 255))
    for k in set(kinds):
        p.append(poke(0xa9f0 + 16 * k + 5, r.choice([0xff] * 24 + [1, 4]), r.choice([0] * 15 + [2]), r.randrange(1, 3), r.randrange(1, 9), r.randrange(3),
                      r.randrange(1, 3), r.randrange(1, 13)))
        p.append(poke(0xa9f0 + 16 * k + 0xe, r.choice([1] * 20 + [0x81] * 3 + [0x40]), 0))
    ch = r.choice([0, 1] * 8 + [2, 4])
    hand = r.randrange(2)
    base = 0xf580 + 0xf3 * ch
    p += [poke(base + 1, r.choice([1] * 30 + [5])), poke(base + 0x1b, r.choice([40] * 15 + [126] * 15 + [0])), poke(base + 0xd, r.randrange(3, 20)),
          poke(base + 0xf, r.choice([0, 0, 40, 99])), poke(base + 0x15, r.randrange(3, 19)), poke(base + 0x1e, r.choice([0] * 30 + [1, 2])),
          poke(base + 0x20, r.randrange(16)), poke(base + 0x24, r.randrange(1, 15)), poke(base + 0xe3, r.choice([0, 4, 0x40, 0x44]), 0),
          w16(base + 0x77, r.choice([0, 1, 2, 3, 4, 1, 2, 3, 4])), w16(base + 0x79, r.choice([0, 0, 0, 5, 6, 7, 8]))]
    p += [poke(0xdca4, 0), poke(0xfb44, r.choice([0] * 15 + [1]))]
    # most often somebody stands ahead
    if r.random() < 0.96:
        for i in range(1, r.randrange(2, 4)):
            p.append(poke(0x8a82 + 28 * i + 2, *le(ahead)))
            p.append(poke(0x8a82 + 28 * i + 4, r.choice([4, 4, 0, 1, 2, 3])))
            p.append(poke(0x8a82 + 28 * i + 0xe, r.choice([1, 1, 1, 1, 2, 60]), 0))
    return dict(addr='1bd2:1001', args=[ch, hand], pokes=p, port=['useHand', ch, hand])

def u_break(r):
    """the rusting blow: random packs, a type table where some kinds give way"""
    p, *_ = world(r)
    c = r.randrange(6)
    base = 0xf580 + 0xf3 * c
    p.append(poke(base + 0x1f, r.randrange(4)))
    for i in range(1, 41):
        p.append(poke(0x8dd0 + 14 * i + 4, r.randrange(12)))
    for k in range(12):
        p.append(poke(0xa9f0 + 16 * k + 0xe, r.choice([0, 1, 0x40, 0x80, 0x81]) if r.random() < 0.6 else 0, 0))
    p.append(poke(base + 0x77, *sum((le(r.choice([0, 0, r.randrange(1, 41)])) for _ in range(27)), [])))
    return dict(addr='1bd2:000e', args=[c], pokes=p, port=['breakItem', c])

def u_create(r):
    """the script's monster: free and taken records, free and held blocks"""
    p, party, group, n = world(r)
    for t in sorted(set(TYPES)):
        p.append(poke(0x1a3b + 27 * t + 2, r.choice([1, 2, 5, 9, 0xff])))
        p.append(poke(0x1a3b + 27 * t + 0x18, r.choice([0, 1, 4, 0xff])))
    if r.random() < 0.15:     # no record free
        for i in range(30):
            p.append(poke(0x8a82 + 28 * i + 0xe, 7, 0))
    block = r.choice([(party + r.choice([-32, 32, -1, 1])) & 0x3ff, r.randrange(1, 1024), r.randrange(1, 1024)])
    if r.random() < 0.7:
        p.append(poke(0xb894 + 9 * block + 4, r.choice([0, 0, 8, 16])))
    args = [r.randrange(4), block, r.randrange(5), r.randrange(4), r.choice(TYPES), r.randrange(4), r.randrange(8), r.randrange(3), r.choice([0, 1, 5]), r.choice([0, 3])]
    return dict(addr='18e6:1505', args=args, pokes=p, port=['createMonster', *args])

def u_undead(r):
    """the loop's last call: clerics and paladins turning what stands ahead on levels 2 and 7"""
    p, party, group, n = world(r)
    d = r.randrange(4)
    ahead = (party + (-32, 1, 32, -1)[d]) & 0x3ff
    p += [w16(0xfbcc, d), poke(0x1790, 0xe0, 1, 0x20, 0xff), w16(0xfbc8, r.choice([2, 7, 2, 7, 1, 3, 8]))]
    p.append(poke(0x35d4, *[r.choice([0, 1, 2, 4, 0xff]) for _ in range(64)]))
    p.append(poke(0x3618, *[r.choice([0xff, 0xff, 1, 5, 10, 15, 20, 21]) for _ in range(14 * 16)]))
    for t in sorted(set(TYPES)):
        p.append(poke(0x1a3b + 27 * t + 0xf, r.choice([4, 4, 4, 0, 5, 1]), 0))
        p.append(poke(0x1a3b + 27 * t + 0x19, r.randrange(12)))
    for i in range(1, 6):
        p.append(poke(0x8dd0 + 14 * i + 4, i))
        p.append(poke(0xa9f0 + 16 * i + 0xe, r.choice([6, 6, 1, 0]), 0))
    for c in range(6):
        base = 0xf580 + 0xf3 * c
        p.append(poke(base + 0x20, r.randrange(12)))
        p.append(poke(base + 0x24, r.randrange(0, 18), r.randrange(0, 18), r.randrange(0, 18)))
        p.append(poke(base + 0x77, *le(r.choice([0, 1, 2, 3])), *le(r.choice([0, 0, 4, 5]))))
    block = [0, 0, 0, 0]
    here = 0
    for i in range(1, r.randrange(1, 8)):
        p.append(poke(0x8a82 + 28 * i + 2, *le(ahead)))
        p.append(poke(0x8a82 + 28 * i, r.choice(TYPES)))
        p.append(poke(0x8a82 + 28 * i + 4, r.randrange(4)))
        p.append(poke(0x8a82 + 28 * i + 0x16, r.choice([0, 0, 0, 0x10, 8])))
        p.append(poke(0x8a82 + 28 * i + 0xe, r.choice([1, 30, 99, 101, 250]), 0))
        here += 1
    p.append(poke(0xb894 + 9 * ahead, *block, min(here, 7) | r.choice([0, 0, 8]), 0, 0, 0, 0))
    if r.random() < 0.7:
        p.append(poke(0xa9c8, *le(ahead)))
    return dict(addr='1d1c:0a43', args=[], pokes=p, port=['turnUndead'])

# the background sound and the roll before the loop's first pass are stretches of the main loop, not routines
LOOP = lambda file: 0x10000 + file - 0x2800

def u_ambient(r):
    now = r.choice([100, 0x1fffe, 70000])
    at = now + r.randint(-3, 1)
    party = r.randrange(1024)
    p = [w16(0x8492, now & 0xffff), w16(0x8494, now >> 16), poke(0xfc5a, *le32(at)), w16(0xfbc8, r.choice([0, 1, 2, 3, 4, 5, 12])),
         w16(0xfbca, party), w16(0x8784, r.randrange(65536)), w16(0x8786, r.randrange(65536))]
    start = r.random() < 0.3
    lin = LOOP(0xe35d if start else 0xe3be)
    return dict(addr=f'{lin >> 4:x}:{lin & 15:x}', args=[], until=LOOP(0xe388 if start else 0xe42f), pokes=p, port=['loopStart' if start else 'ambient'])

def u_leave(r):
    """a level is left with monsters posed, things and spells in flight and perhaps a door moving"""
    p, party, group, n = world(r)
    for i in range(30):
        p.append(poke(0x8a82 + 28 * i + 0xa, r.choice([0, 0, 1, 2])))
    for i in range(10):
        p.append(poke(0xdd2c + 18 * i, r.choice([0, 1, 1, 2])))
        p.append(poke(0xdd2c + 18 * i + 8, *le(r.randrange(1, 60))))
    for i in range(60):
        p.append(poke(0x8dd0 + 14 * i + 5, r.randrange(256)))
    b = r.randrange(1024)
    # walls 1..8 are a door's steps; 5 or 8 ends it open, 1 closed
    for w in range(1, 9):
        p.append(poke(0x1903 + 8 + w, 0))
    flags = {70: 0x28, 71: 0, 72: 0, 73: 0x10, 80: 0x20, 81: 8, 82: 8, 83: 0x18}
    for w, f in flags.items():
        p.append(poke(0x1943 + 8 + w, f))
    d = r.choice([1, 0xff])
    door = r.choice([True, False])
    wall = r.choice([81, 82]) if door else r.choice([71, 72])
    other = r.choice([0, 1])
    walls = [wall if door == (s % 2 == 0) else r.choice([0, 1]) for s in range(4)]
    if not door:
        walls = [0, wall, 0, wall]
    p.append(poke(0xb894 + 9 * b, *walls, 0, 0, 0, 0, 0))
    p += [w16(0x5c74, b), poke(0x5c76, d, r.choice([0, 1, 1]))]
    return dict(addr='65e5:19f7', args=[], pokes=p, port=['leaveLevel'])

def u_drop(r):
    p, party, group, n = world(r)
    ch = r.randrange(6)
    what = r.choice([-34 & 0xffff, 8, 7, -34 & 0xffff])
    now = r.randrange(1000, 100000)
    p += [w16(0x8492, now & 0xffff), w16(0x8494, now >> 16)]
    for c in range(6):
        base = 0xf580 + 0xf3 * c
        p.append(poke(base + 1, r.choice([1, 1, 0, 3])))
        for i in range(10):
            p.append(poke(base + 0xd5 + i, r.choice([0, 0, 7, 8, -34 & 255, 3])))
            p.append(poke(base + 0xad + 4 * i, *le32(r.choice([0, now + r.randrange(1, 5000)]))))
    for c in range(16):
        p.append(poke(0x5c08 + 16 * c, *le32(r.randrange(1 << 20)), *le32(r.randrange(1 << 20)), 0, 0, 0, r.choice([0, 1])))
    return dict(addr='2414:0c2d', args=[ch, what], pokes=p, port=['dropTimer', ch, what])

UNITS = dict(breaking=(u_break, 60), turn=(u_turn, 260), melee=(u_melee, 80), damage=(u_damage, 60), char=(u_char, 60), sched=(u_sched, 40), stimer=(u_stimer, 60),
             attack=(u_attack, 500), create=(u_create, 80), undead=(u_undead, 300), ambient=(u_ambient, 100), leave=(u_leave, 120), drop=(u_drop, 120))
# the trigger unit 19c4:0630 and the timer list are units of their own: inside 2414:04e7 the former is stubbed
STUB_EXTRA = {'undead': ('turn.flash', '1ef3:06e7', 0), 'sched': ('script.timer', '19c4:0630', 0), 'breaking': ('item.print', '1bd2:05b5', 1)}

def fresh():
    emu = Emu()
    emu.uc.mem_write(0x500, b'\xcb')      # a far return for stubbed method pointers
    return emu

def main():
    here = os.path.dirname(os.path.abspath(__file__))
    base = dict(oracle.STUBS)
    for k, (name, (unit, n)) in enumerate(UNITS.items()):
        oracle.STUBS.clear()
        oracle.STUBS.update(base)
        if name == 'breaking':
            del oracle.STUBS['item.break']           # the routine under test
        if name in STUB_EXTRA:
            s, a, na = STUB_EXTRA[name]
            oracle.STUBS[s] = (a, na)
        emu = fresh()
        r = random.Random(4000 + (k - 1 if k else 90))      # 'breaking' was added first: the others keep their seeds
        vectors, failed, why = [], 0, []
        for i in range(n):
            v = unit(r)
            v['rets'] = [r.choice([0, 0, 1]) for _ in range(40)]
            try:
                ax, writes, calls = emu.run(v.pop('addr'), v.pop('args'), v['pokes'], b'', v['rets'], until=v.pop('until', None))
            except (UcError, RuntimeError) as e:
                failed += 1
                why.append(str(e))
                emu = fresh()                                # a run that went astray may have written over code
                continue
            v.update(ax=ax, writes=[w for w in writes if w[0] < 0xfe00], calls=calls)
            vectors.append(v)
        out = os.path.join(here, 'vectors', f'mon-{name}.json.gz')
        with gzip.GzipFile(out, 'wb', mtime=0) as f:
            f.write(json.dumps(vectors, separators=(',', ':')).encode())
        print('mon', name, len(vectors), 'vectors', failed, 'not run', os.path.getsize(out), 'bytes', sum(len(v['calls']) for v in vectors), 'calls', sorted(set(why))[:3])

if __name__ == '__main__':
    main()

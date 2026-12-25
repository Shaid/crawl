"""Differential oracle for fight.ts: made-up parties and monsters, the game's melee attack (0x400E) and the
explosion hit (0x8CDC). Inputs are synthetic and written in full; the resulting state is hashed.

  python fight.py --out ../vectors/fight.json.gz
"""
import argparse
import gzip
import hashlib
import json
import random
import struct

import harness

MEMBER_WORDS = dict(hp=0x1042E, cls=0x1040E, hitBonus=0x1055E, damageBonus=0x1058E, defence=0x1056E,
                    resist=0x105AE, recovery=0x1057E)
MELEE = 0x432E


class Game(harness.Machine):
    def __init__(self):
        super().__init__()
        for a in (0x3D1A, 0x6DCC, 0x3B1C, 0x128F0):     # drawing and sound
            self.mu.mem_write(a, b'\x4e\x75')
        self.load_level(1, 1)

    def field(self, table, i):
        return self.r32(table + 4 * i)

    def run(self, v):
        for i, c in enumerate(v['members']):
            for k, t in MEMBER_WORDS.items():
                self.w16(self.field(t, i), c[k])
            self.w32(self.field(0x104BE, i), c['experience'])
            for h in (0, 1):
                self.w16(self.field(0x103EE, i) + 8 + 4 * h, c['hands'][h])
                self.w16(self.field(0x1051E, i) + 2 * h, c['busy'][h])
                self.w16(self.field(0x1052E, i) + 2 * h, c['anim'][h])
                self.w16(self.field(0x105EE, i) + 2 * h, 0)
            self.w16(self.field(0x103CE, i), v['place'][i])
        for k in range(4):
            self.w16(self.field(0x1037E, k), v['order'][k])
        self.w16(0x1072E, v['x'])
        self.w16(0x10730, v['y'])
        self.w16(0x10732, v['facing'])
        grid = self.r32(0x5DC0)
        self.mu.mem_write(grid, bytes(2048))
        for x, y, bits in v['cells']:
            self.w16(grid + 2 * (32 * y + x), bits)
        monsters = self.r32(0x12A2C)
        raw = b''.join(bytes.fromhex(m) for m in v['monsters']) + b'\xff\xff'
        self.mu.mem_write(monsters, raw)
        self.w16(0xE1EC, v['rng'])
        if v['op'] == 'attack':
            self.call(0x400E, d0=v['k'], d2=v['hand'])
        else:
            self.call(0x8CDC, d0=v['tx'], d1=v['ty'], d4=v['damage'], d5=v['quarter'], d6=v['owner'])
        out = bytearray(self.mu.mem_read(monsters, len(raw) - 2))
        words = [self.r16(0xE1EC)]
        for i in range(4):
            e = self.r32(self.field(0x104BE, i))
            words += [self.r16(self.field(0x1042E, i)), e >> 16, e & 0xFFFF]
            for t in (0x1051E, 0x1052E, 0x105EE):
                words += [self.r16(self.field(t, i)), self.r16(self.field(t, i) + 2)]
        out += struct.pack('>%dH' % len(words), *words)
        self.last = bytes(out)
        return hashlib.sha1(bytes(out)).hexdigest()[:12]


def cases(game, rng, count):
    melee = [i for i in range(141) if game.r32(0x40FA + 4 * i) == MELEE]
    none = [i for i in range(141) if game.r32(0x40FA + 4 * i) == 0]     # no attack: nothing may happen
    for n in range(count):
        x, y = rng.randrange(2, 30), rng.randrange(2, 30)
        order = rng.sample(range(4), 4)
        place = rng.sample(range(4), 4)
        members = [dict(hp=rng.choice([0, 3, 20, 200]), cls=rng.randrange(3), hitBonus=rng.randrange(0, 20),
                        damageBonus=rng.choice([0, 2, 9, 65535, 65500]), defence=rng.randrange(0, 20),
                        resist=rng.randrange(0, 16), recovery=rng.randrange(0, 30), experience=rng.randrange(0, 100000),
                        hands=[rng.choice(melee), rng.choice(melee + none[:4])],
                        busy=[rng.choice([0, 0, 0, 5]), rng.choice([0, 0, 0, 30])], anim=[0, 0])
                   for _ in range(4)]
        around = [(x + dx, y + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1) if abs(dx) + abs(dy) == 1]
        cells = [[cx, cy, 8] for cx, cy in around if rng.random() < 0.85] + [[x, y, 2]]
        monsters = []
        for _ in range(rng.choice([0, 6, 16, 28, 28])):
            mx, my = rng.choice(around + [(x, y)])
            r = bytearray(rng.randrange(256) for _ in range(32))
            struct.pack_into('>3H', r, 0, rng.choice([0, 1, 5, 9]), mx, my)
            r[6] = rng.randrange(4)
            r[11] = rng.choice([0, 3, 8, 15, 200, 250, 250])
            struct.pack_into('>H', r, 12, rng.choice([0, 1, 9, 40, 900]))
            r[14] = rng.randrange(16)
            r[15] = rng.choice([0, 1, 1])
            monsters.append(r.hex())
        v = dict(op='attack' if n % 3 else 'blast', x=x, y=y, facing=rng.randrange(4), order=order, place=place,
                 members=members, cells=cells, monsters=monsters, rng=rng.choice([0, 1, rng.randrange(256)]))
        if v['op'] == 'attack':
            v.update(k=rng.randrange(4), hand=rng.randrange(2))
        else:
            tx, ty = rng.choice(around + [(x, y), (x, y)])
            v.update(tx=tx, ty=ty, damage=rng.randrange(0, 300), quarter=rng.randrange(4), owner=rng.randrange(5))
        yield v


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--raw', help='debugging: full output states (keep out of the repository)')
    ap.add_argument('--count', type=int, default=1500)
    a = ap.parse_args()
    game = Game()
    lists = [[i for i in range(141) if game.r32(0x40FA + 4 * i) == handler] for handler in (MELEE, 0)]
    out, raw = [], []
    for v in cases(game, random.Random(11), a.count):
        v['hash'] = game.run(v)
        raw.append(game.last.hex())
        # item codes are the user's: written as places in the lists "melee" (>= 0) and "no attack" (< 0)
        for m in v['members']:
            m['hands'] = [lists[0].index(h) if h in lists[0] else -1 - lists[1].index(h) for h in m['hands']]
        out.append(v)
    if a.raw:
        json.dump(raw, open(a.raw, 'w'))
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps(dict(cases=out), separators=(',', ':')).encode())
    print(len(out), 'cases')


if __name__ == '__main__':
    main()

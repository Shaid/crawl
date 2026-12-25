"""Differential oracle for records.ts: random characters, the game's item-place clicks (0x2F9A..) and the
derived values (0x3414). Inputs are made up and written in full; outputs are hashed (they depend on the
user's tables).

  python records.py --out ../vectors/records.json.gz
"""
import argparse
import gzip
import hashlib
import json
import random
import struct

import harness

CLICK = [0x2F9A, 0x3036, 0x30D6, 0x31B0, 0x31E0, 0x31F0, 0x3200, 0x3210, 0x3220, 0x3230, 0x3240, 0x3250, 0x3260,
         0x3270, 0x3280, 0x3290]
WORDS = dict(extraA=0x1045E, extraB=0x1053E, money=0x1049E, limit=0x1047E, score1=0x104CE, score2=0x104DE,
             score3=0x104EE, base55=0x1054E, base5a=0x1059E)
OUT = dict(s55e=0x1055E, s56e=0x1056E, s58e=0x1058E, s5ae=0x105AE, carried=0x1048E, overloaded=0x105BE,
           recovery=0x1057E)
GLOBALS = dict(blessA=0x8ED2, blessB=0x8ED4, strong=0x8ED6, haste=0x8EDA, penalty=0x76E)


class Game(harness.Machine):
    def __init__(self):
        super().__init__()
        for a in (0x3BC0, 0x3C28, 0x5322):          # drawing
            self.mu.mem_write(a, b'\x4e\x75')

    def field(self, table, member):
        return self.r32(table + 4 * member)

    def run(self, c):
        m = c['member']
        self.w16(0x1072C, m)
        for i, (code, extra) in enumerate(c['slots']):
            self.w16(self.field(0x103EE, m) + 4 * i, code)
            self.w16(self.field(0x103EE, m) + 4 * i + 2, extra)
        for k, t in WORDS.items():
            self.w16(self.field(t, m), c[k])
        for k, t in OUT.items():
            self.w16(self.field(t, m), 0)
        for k, a in GLOBALS.items():
            self.w16(a, c[k])
        self.w16(0x604C, c['held'])
        self.w16(0x604E, c['heldExtra'])
        if c['op'] < 0:
            self.call(0x3414, d6=m)
        else:
            self.call(CLICK[c['op']])
        out = [self.r16(self.field(0x103EE, m) + 2 * i) for i in range(32)]
        out += [self.r16(0x604C), self.r16(0x604E)]
        out += [self.r16(self.field(OUT[k], m)) for k in ('s55e', 's56e', 's58e', 's5ae', 'carried', 'overloaded', 'recovery')]
        return hashlib.sha1(struct.pack('>%dH' % len(out), *out)).hexdigest()[:12]


def listed(game, a):
    out = []
    while game.r8(a) != 0xFF:
        out.append(game.r8(a))
        a += 1
    return out


def item_pool(game):
    return sorted(set(sum((listed(game, a) for a in (0x10D52, 0x10D59, 0x10D60, 0x10D68)), [])))


def cases(game, rng, count):
    # items that matter to some list, so the bonuses are reached
    pool = item_pool(game)

    def item():
        r = rng.random()
        return 0 if r < 0.25 else rng.choice(pool) if r < 0.65 else rng.choice([0x8C, 0x25, 0x27, 0x4F]) if r < 0.75 else rng.randrange(1, 141)
    for i in range(count):
        c = dict(member=rng.randrange(4), op=-1 if i % 4 == 0 else rng.choice([0, 1, 2, 2, rng.randrange(16)]),
                 slots=[[item(), rng.randrange(0, 3000)] for _ in range(16)],
                 extraA=rng.choice([0, 0x4F, item()]), extraB=rng.choice([0, item()]),
                 money=rng.randrange(0, 4000), limit=rng.randrange(0, 1500),
                 score1=rng.randrange(1, 17), score2=rng.randrange(1, 17), score3=rng.randrange(1, 17),
                 base55=rng.randrange(0, 40), base5a=rng.randrange(0, 40),
                 held=item(), heldExtra=rng.randrange(0, 3000),
                 blessA=rng.randrange(2), blessB=rng.randrange(2), strong=rng.randrange(2), haste=rng.randrange(2),
                 penalty=rng.choice([0, 0, rng.randrange(0, 60)]))
        yield c


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--count', type=int, default=600)
    a = ap.parse_args()
    game = Game()
    out = []
    pool = item_pool(game)
    # codes of the user's lists are written as places in the pool (>= 0), other codes as -1 - code
    place = lambda code: pool.index(code) if code in pool else -1 - code
    for c in cases(game, random.Random(7), a.count):
        h = game.run(c)
        c = dict(c, slots=[[place(i), x] for i, x in c['slots']], extraA=place(c['extraA']), extraB=place(c['extraB']),
                 held=place(c['held']))
        out.append(dict(c, hash=h))
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps(dict(cases=out), separators=(',', ':')).encode())
    print(len(out), 'cases')


if __name__ == '__main__':
    main()

"""Combat rules: the game's own routines on made-up fighters. Writes
vectors/combat.json.gz (synthetic values only).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/combat.py

Stubbed: the random pick 0x46FA2 (made up and recorded), effect moments
0x1D9B6, effect lookup/removal 0x1EA2C, "helpless" 0x292BC, distance 0x2A80C,
ammunition lookup 0x2AF70, turn end 0x2A8D2, recalculation 0x29300, spell loss
0x299B0, leaving the fight 0x1EA6A / 0x4278E, sounds and every text routine.
"""
import gzip
import json
import random
import sys
from pathlib import Path

from unicorn.m68k_const import UC_M68K_REG_A7

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/combat.json.gz'

RSIZE, CSIZE, ISIZE = 0x1B2, 0x18, 0x42
RECORDS, COMBAT, ITEMS, PARTY, AREA, OUTP = SYN, SYN + 0x4000, SYN + 0x6000, SYN + 0x10000, SYN + 0x14000, SYN + 0x18000
NTYPES = 128
# the item kinds the made-up weapons use
KINDS = [1, 7, 8, 0x23, 0x25, 0x26, 0x30, 0x61, 0x64]


class World:
    def __init__(self):
        g = self.g = Gsf()
        self.r = random.Random(1)
        self.picks, self.events = [], []
        self.helpless = [False, False]
        self.dist = 0

        def pick():
            _, n = g.calls.pop()
            v = self.r.randrange(n) if n > 1 else 0
            self.picks.append([n, v])
            return v

        g.stub_at(0x46FA2, 'pick', 'w', ret=pick)

        def note(name, args, value=0):
            def ret():
                c = g.calls.pop()
                v = value() if callable(value) else value
                self.events.append([name, *[self.who(x) if x >= SYN else x for x in c[1:]]])
                return v
            g.stub_at(args[0], name, args[1], ret=ret)

        note('moment', (0x1D9B6, 'bl'))
        note('strikes', (0x1EA2C, 'l'))
        note('spell', (0x299B0, 'lb'))
        note('down', (0x1EA6A, 'l'))
        note('remove', (0x4278E, 'l'))
        note('end', (0x2A8D2, 'l'), 1)

        def helpless():
            c = g.calls.pop()
            return 1 if self.helpless[self.who(c[1])] else 0

        g.stub_at(0x292BC, 'helpless', 'l', ret=helpless)
        g.stub_at(0x2A80C, 'distance', 'll', ret=lambda: self.dist)

        def ammo():
            c = g.calls.pop()
            a = self.who(c[1])
            if not self.ammo[a]:
                return 0
            g.w32(c[2], ITEMS + 0x400 + a * 0x80)
            return 1

        g.stub_at(0x2AF70, 'ammo', 'll', ret=ammo)
        for at in (0x29300, 0x3B82E, 0x395AE, 0x29B22, 0x29C26, 0x29C9E, 0x2BF46, 0x2BE1A, 0x2BD48, 0x29BEE, 0x5247A, 0x51DC6, 0x39000, 0x29620, 0x4E74E):
            g.stub_at(at, 'q')
        self.ammo = [False, False]

    def a4(self, off):
        return self.g.a4 - off

    def who(self, ptr):
        return (ptr - RECORDS) // 0x400

    def record(self, i):
        r, rnd = bytearray(RSIZE), self.r
        def put(at, *choices):
            r[at] = rnd.choice(choices) & 0xFF
        r[0x17] = rnd.choice([1, 2, 3, 5, 6, 12, 15, 16, 18, 19, 21, 24, 25, 26])
        put(0x74, 0, 2, 7)
        for k in range(8):
            r[0x10A + k] = rnd.choice([0, 0, 0, 1, 4, 9])
        r[0x110] = rnd.choice([0, 0, 1, 4, 5, 9, 12])
        r[0x118] = rnd.choice([0, 0, 1, 5, 9])
        r[0xE6] = rnd.choice([0, 2, 5])
        put(0x11D, 1, 2, 3, 4, 5)
        put(0x11E, 0, 0, 2, 3)
        put(0xDD, 0, 1, 7)
        put(0xDE, 0, 1, 2, 0x81, 0x82, 0x7F, 0x80)
        for k in range(1, 6):
            r[0xDF + k - 1] = rnd.randrange(1, 22)
        put(0x18B, 0, 0, 1, 2, 0xFF, 0xFE)
        put(0x19A, 0, 0, 0, 1)
        r[0x19B] = rnd.choice([1, 1, 1, 0])
        r[0x19C] = rnd.choice([0, 1])
        r[0x19E] = rnd.randrange(36, 58)
        r[0x19F] = rnd.randrange(40, 66)
        r[0x1A0] = rnd.randrange(38, 62)
        put(0x1A1, 0, 1, 2, 3, 4)
        put(0x1A2, 0, 0, 1, 2)
        put(0x1A3, 1, 2)
        put(0x1A4, 0, 1, 2)
        r[0x1A5] = rnd.choice([2, 4, 6, 8, 10])
        r[0x1A6] = rnd.choice([0, 3, 6])
        r[0x1A7] = rnd.choice([0, 0, 1, 4, 0xFF, 0xFD, 30])
        r[0x1A8] = rnd.choice([0, 1, 0xFF])
        r[0x1A9] = rnd.choice([1, 3, 6, 10, 30, 90, 200])
        r[0x1AA] = rnd.choice([0, 3, 9, 12, 95, 96, 97, 200])
        return r

    def combat(self):
        c, rnd = bytearray(CSIZE), self.r
        c[0] = rnd.choice([0, 0, 15])
        c[1] = rnd.choice([0, 1])
        c[5] = rnd.randrange(0, 12)
        c[6] = 2
        c[0xA] = rnd.choice([0, 0, 1])
        c[0xB] = rnd.randrange(8)
        c[0x11] = rnd.choice([0, 1, 2, 3])
        c[0x14] = rnd.choice([0, 4, 5, 8])
        return c

    def item(self, kind=None):
        it = bytearray(ISIZE)
        it[0x2E] = kind if kind is not None else self.r.choice(KINDS)
        it[0x3A] = self.r.choice([0, 1, 2, 5, 20])
        return it

    def setup(self):
        """Two fighters, the globals and the item kinds: everything made up."""
        g, rnd = self.g, self.r
        types = bytearray(NTYPES * 16)
        for k in KINDS:
            types[k * 16: k * 16 + 16] = bytes([0, 0, rnd.randrange(1, 4), rnd.choice([4, 6, 8]), rnd.choice([0, 1, 0xFF]), rnd.choice([2, 3, 4]),
                                               0, 0, 0, 0, 0, rnd.choice([0, 1, 2]), rnd.choice([0, 1, 2, 10, 22]), 0, 0, 0])
        g.w(self.a4(0x225A), types)
        v = {'types': types.hex(), 'f': [], 'round': rnd.randrange(4), 'mode': rnd.choice([5, 5, 2]), 'counts': [rnd.randrange(1, 9), rnd.randrange(1, 9)],
             'surprise': rnd.choice([0, 0, 1]), 'moveBonus': rnd.choice([0, 0, 2]), 'partyHit': rnd.choice([0, 1, 0xFF]),
             'monsterHit': rnd.choice([0, 1, 0xFE]), 'areaHit': rnd.choice([0, 1, 2, 3, 4, 5])}
        for i in range(2):
            rec, com = self.record(i), self.combat()
            weapon = self.item() if rnd.random() < 0.7 else None
            self.ammo[i] = rnd.random() < 0.5
            ammo = self.item(rnd.choice([0x64, 0x30])) if self.ammo[i] else None
            self.helpless[i] = rnd.random() < 0.12
            x, y = rnd.randrange(0, 30), rnd.randrange(0, 20)
            if i == 1:
                x, y = v['f'][0]['x'] + rnd.randrange(-6, 7), v['f'][0]['y'] + rnd.randrange(-6, 7)
                x, y = max(0, x), max(0, y)
            v['f'].append({'record': rec.hex(), 'combat': com.hex(), 'weapon': weapon.hex() if weapon else None,
                           'ammo': ammo.hex() if ammo else None, 'helpless': self.helpless[i], 'x': x, 'y': y})
            at = RECORDS + i * 0x400
            full = bytearray(rec)
            full[0x156:0x15A] = (ITEMS + i * 0x80 if weapon else 0).to_bytes(4, 'big')
            full[0x18E:0x192] = (RECORDS + 0x400 if i == 0 else 0).to_bytes(4, 'big')
            full[0x192:0x196] = (COMBAT + i * 0x100).to_bytes(4, 'big')
            g.w(at, full)
            g.w(COMBAT + i * 0x100, com)
            if weapon:
                g.w(ITEMS + i * 0x80, weapon)
            if ammo:
                g.w(ITEMS + 0x400 + i * 0x80, ammo)
            g.w32(self.a4(0x293C) + 4 * (i + 1), at)
            g.w(self.a4(0x25E4) + 6 * (i + 1), bytes([0, x, 0, y, 0, 0]))
        g.w8(self.a4(0x2426), 2)
        g.w32(self.a4(0x2A1E), RECORDS)
        g.w8(self.a4(0x29D6), v['mode'])
        g.w8(self.a4(0x2815), v['round'])
        g.w(self.a4(0x2814), bytes(v['counts']))
        g.w32(self.a4(0x29E8), PARTY - 0x7C00 * 2)
        g.w32(self.a4(0x2A26), AREA - 0x4B00 * 2)
        for a, key in ((0x7ECB, 'surprise'), (0x7F72, 'moveBonus'), (0x7F71, 'partyHit'), (0x7F70, 'monsterHit')):
            g.w16(PARTY + (a - 0x7C00) * 2, v[key])
        g.w16(AREA + (0x4CF4 - 0x4B00) * 2, v['areaHit'])
        self.dist = v['distance'] = rnd.randrange(0, 9)
        self.picks.clear()
        self.events.clear()
        g.calls.clear()
        return v

    def after(self, v):
        g = self.g
        for i, f in enumerate(v['f']):
            out = bytearray(g.r(RECORDS + i * 0x400, RSIZE))
            out[0x156:0x15A] = bytes(4)
            out[0x18E:0x196] = bytes(8)
            f['recordAfter'] = out.hex()
            f['combatAfter'] = g.r(COMBAT + i * 0x100, CSIZE).hex()
        v['countsAfter'] = list(g.r(self.a4(0x2814), 2))
        v['picks'] = [list(p) for p in self.picks]
        v['events'] = [list(e) for e in self.events]
        return v


def main():
    w = World()
    g = w.g
    L0, L1 = ('l', RECORDS), ('l', RECORDS + 0x400)
    out = {}

    def run(name, n, call):
        rows = []
        for _ in range(n):
            v = w.setup()
            extra = call(v)
            rows.append({**w.after(v), **extra})
        out[name] = rows
        print(name, n)

    def d0b(x):
        return x & 0xFF

    def rng(v):
        ac = w.r.randrange(40, 66)
        g.w8(OUTP, ac)
        g.call(0x18EF4, L0, L1, ('l', OUTP))
        return {'args': [ac], 'result': g.r(OUTP, 1)[0]}

    run('prepare', 300, lambda v: (g.call(0x1766E, L0), {})[1])

    def turn(v):
        for i in range(2):
            c = bytearray(g.r(COMBAT + i * 0x100, CSIZE))
            c[4], c[5] = 0, w.r.choice([0, 0, 3, 7, 7, 12])
            g.w(COMBAT + i * 0x100, c)
            v['f'][i]['combat'] = bytes(c).hex()
        g.w32(OUTP, 0xFFFFFFFF)
        g.call(0x13440, ('l', OUTP))
        p = g.r32(OUTP)
        return {'result': -1 if p == 0 else w.who(p)}

    run('next', 250, turn)

    def arg(extra_args):
        def call(v):
            values, args = extra_args()
            r = d0b(g.call(values, *args[0], count=2000000))
            return {'args': args[1], 'result': r}
        return call

    def trap():
        bonus = w.r.randrange(0, 70)
        return 0x1E6D4, ([L0, ('b', bonus)], [bonus])

    def hit():
        ac = w.r.randrange(36, 70)
        return 0x1E73C, ([L0, L1, ('b', ac)], [ac])

    def save():
        cls, mod = w.r.randrange(0, 5), w.r.choice([0, 0, 1, 4, 0xFE])
        return 0x1E81C, ([L0, ('b', cls), ('b', mod)], [cls, mod])

    run('trap', 200, arg(trap))
    run('hit', 300, arg(hit))
    run('save', 300, arg(save))

    def harm(v):
        dmg = w.r.choice([0, 1, 2, 3, 5, 9, 10, 11, 12, 30, 90, 255])
        g.call(0x2A5A4, L0, ('b', dmg))
        return {'args': [dmg]}

    run('harm', 300, harm)

    def dmg(v):
        slot = w.r.choice([1, 2])
        g.call(0x177DE, L0, L1, ('b', slot), count=2000000)
        return {'args': [slot], 'result': g.r(w.a4(0x1A42), 1)[0]}

    run('damage', 300, dmg)
    run('backstab', 300, lambda v: {'result': d0b(g.call(0x198AC, L0, L1))})
    run('range', 200, lambda v: rng(v))

    def one_attack(v):
        behind = w.r.choice([0, 0, 0, 1])
        for i in range(2):
            g.w8(RECORDS + i * 0x400 + 0x19B, 1)
            f = bytearray.fromhex(v['f'][i]['record'])
            f[0x19B] = 1
            v['f'][i]['record'] = f.hex()
        g.w32(OUTP, 0)
        g.call(0x1888C, L0, L1, ('b', behind), ('l', OUTP), ('l', ITEMS + 0x400 if w.ammo[0] else 0), count=5000000)
        return {'args': [behind], 'result': g.r(OUTP, 1)[0]}

    run('attack', 900, one_attack)

    def dirs(v):
        rows = []
        for dx in range(-9, 10):
            for dy in range(-9, 10):
                g.w(w.a4(0x25E4) + 6, bytes([0, 12, 0, 12, 0, 0]))
                g.w(w.a4(0x25E4) + 12, bytes([0, 12 + dx, 0, 12 + dy, 0, 0]))
                rows.append([dx, dy, d0b(g.call(0x1994A, L0, L1))])
        return {'rows': rows}

    run('direction', 1, dirs)
    OUT.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    print(OUT.stat().st_size, 'bytes')


main()

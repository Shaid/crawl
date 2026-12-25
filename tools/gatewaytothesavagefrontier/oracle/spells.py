"""Casting in a fight: the game's whole 0x3CFAA with its spell routines, the
saving throw, damage, the effects added and what the listed effects do at
their moments, all in place. The target picker (the routine pointer at
A4-0x293E) is replaced by a made-up choice; drawing, text, sound and the
attribute recalculation are stubbed.

Writes vectors/spells.json.gz (made-up fighters and choices; the game's spell
table is read by the test from the user's file and never stored).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/spells.py
"""
import gzip
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from unicorn import UC_HOOK_CODE  # noqa: E402
from ai import AREA, FIELD, H, RECORDS, RSIZE, COMBAT, CSIZE, W, World  # noqa: E402
from gsf import SYN  # noqa: E402

COMMITTED = 1500
OUT = Path(__file__).resolve().parent.parent / 'vectors/spells.json.gz'

PICKER, EFFECTS, HEAP = SYN + 0x33000, SYN + 0x34000, SYN + 0x36000
SPELLS = [1, 2, 3, 4, 6, 7, 8, 9, 15, 16, 17, 19, 20, 21, 23, 5, 11, 18, 22, 24, 25, 29, 30, 32, 33, 38, 42, 44, 45,
          47, 48, 49, 50, 52, 53, 54, 55, 58, 71, 94, 100,
          31, 37, 39, 40, 41, 46, 12, 13, 14, 35, 51, 34]
# effects put on made-up fighters: the ones whose handlers the port has, and
# the immunities the game's monsters carry
FX = [1, 2, 8, 9, 10, 17, 20, 25, 53, 73, 82, 84, 93, 105, 106, 108, 109, 110, 111, 112, 113, 133,
      21, 28, 29, 33, 36, 37, 39, 41, 42, 45, 46, 49, 63, 101, 119]


class Casting(World):
    bolts = False

    def __init__(self):
        super().__init__(player=True)
        g = self.g
        for at in (0x1D9B6, 0x292BC, 0x2A564, 0x1E2C4, 0x299B0, 0x299EA, 0x1EA2C, 0x38F5E, 0x39286, 0x1E42C):
            if at in g.stubs:
                g.uc.hook_del(g.stubs.pop(at))
        for at in (0x29B22, 0x42466, 0x29D7C, 0x40340, 0x2A3BC, 0x39000):
            if at not in g.stubs:
                g.stub_at(at, 'q')
        g.stub_at(0x420CA, 'q', ret=0)
        # called off: 'give the spell up?' is answered yes (no would ask for targets again)
        g.stub_at(0x34B96, 'q', ret=ord('Y'))
        self.heap = HEAP

        def alloc():
            _, out, size = g.calls.pop()
            g.w32(out, self.heap)
            g.w(self.heap, bytes(size))
            self.heap += size + 2
            return 0

        g.stub_at(0x38F5E, 'alloc', 'lw', ret=alloc)
        g.stub_at(0x39286, 'free')

        def pick_targets():
            _, ident, quick, out = g.calls.pop()
            for k, i in enumerate(self.chosen):
                g.w32(self.a4(0x1A1A) + 4 * (k + 1), RECORDS + i * 0x200)
            g.w8(self.a4(0x1A18), len(self.chosen))
            if self.chosen:
                at = bytes(g.r(self.a4(0x25E4) + 6 * (self.chosen[0] + 1), 6))
                g.w8(self.a4(0x1A1A), at[1])
                g.w8(self.a4(0x1A19), at[3])
                g.w32(self.a4(0x1A16), RECORDS + self.chosen[0] * 0x200)
            g.w8(out, 1 if self.chosen else 0)
            return 0

        g.stub_at(PICKER, 'targets', 'bbl', ret=pick_targets)

        def caught(uc, address, size, user):
            n = g.r(self.a4(0x22A4), 1)[0]
            self.caught = [self.who(g.r32(self.a4(0x1A1A) + 4 * (k + 1))) for k in range(n)]

        # the fireball's own list, taken indoors
        g.uc.hook_add(UC_HOOK_CODE, caught, begin=0x3EE94, end=0x3EE94)
        # the tables of spell and effect routines, as the game fills them
        g.call(0x4042A, count=400000)
        g.call(0x21C74, count=400000)

    def effects_of(self, i):
        g, out = self.g, []
        at = g.r32(RECORDS + i * 0x200 + 0xF2)
        while at:
            raw = bytearray(g.r(at, 10))
            raw[6:10] = bytes(4)
            out.append(raw.hex())
            at = g.r32(at + 6)
        return out

    def items_of(self, i):
        g, out = self.g, []
        at = g.r32(RECORDS + i * 0x200 + 0x152)
        while at:
            raw = bytearray(g.r(at, 0x42))
            at = int.from_bytes(raw[0x2A:0x2E], 'big')
            raw[0x2A:0x2E] = bytes(4)
            out.append(raw.hex())
        return out

    def more(self, v, ident, n, caster):
        """states the spells 10, 26, 27, 28 and 43 look at"""
        g, rnd = self.g, self.r
        for i, f in enumerate(v['f']):
            at = RECORDS + i * 0x200
            put = lambda off, value: g.w8(at + off, value)
            add = []
            if ident == 10:
                put(0x11B, rnd.choice([0, 0, 1, 2, 5]))
                put(0xF7, rnd.choice([0, 0x20, 0x80, 0xB3, 0xB2]))
                put(0xDE, rnd.choice([1, 1, 1, 2, 0x81]))
            if ident == 26:
                put(0x19A, rnd.choice([0, 0, 0, 1, 4, 5]))
                put(0x1A9, rnd.choice([0, 1, 5, 9]))
                if rnd.random() < 0.7:
                    add.append(0x37)
            if ident == 27:
                put(0x11B, rnd.choice([0x0E, 0x0E, 0x0E, 1]))
                put(0x1A9, rnd.choice([1, 3, 8, 20]) if i != caster else rnd.choice([5, 20, 60]))
            if ident == 43:
                if rnd.random() < 0.3:
                    add.append(0x24)
            if add:
                a = EFFECTS + i * 0x100 + 0x80
                g.w(a, bytes([add[0], 0, 0, 3, rnd.randrange(1, 8), 0, 0, 0, 0, 0]))
                g.w32(a + 6, g.r32(at + 0xF2))
                g.w32(at + 0xF2, a)
                f['effects'] = [bytes(g.r(a, 6)).hex() + '00000000'] + f['effects']
            if ident in (28, 43):
                # a pack of made-up things; nothing in the hands to begin with
                for off in range(0x156, 0x18A, 4):
                    g.w32(at + off, 0)
                for key in ('weapon', 'arrows', 'bolts'):
                    f[key] = None
                items = []
                count = rnd.choice([0, 1, 2, 2, 3, 16] if ident == 28 else [0, 1, 2, 3])
                for k in range(count):
                    it = bytearray(0x42)
                    it[0x2E] = 0x14
                    it[0x32] = rnd.choice([0, 0xF3 if ident == 28 else 0, 5])
                    it[0x34] = rnd.randrange(3)
                    it[0x35] = rnd.choice([0, 0, 1])
                    if ident == 43:
                        it[0x37] = rnd.choice([0, 1])
                    items.append(it)
                base = SYN + 0x3C000 + i * 0x500
                for k, it in enumerate(items):
                    w = bytearray(it)
                    w[0x2A:0x2E] = (base + (k + 1) * 0x44 if k + 1 < len(items) else 0).to_bytes(4, 'big')
                    g.w(base + k * 0x44, bytes(w))
                g.w32(at + 0x152, base if items else 0)
                put(0x150, len(items))
                put(0x12C, rnd.choice([0, 0xFF, 0xFF]))
                f['items'] = [it.hex() for it in items]
            f['record'] = bytearray(g.r(at, RSIZE)).hex()
        if ident in (28, 43):
            # the item type of them all (the hammer's), made up
            row = bytes([0, 1, 1, 4, 1, 1, 4, 0, 0, 1, 2, 4, 1, 0xFF, 0, 0])
            g.w(self.a4(0x225A) + 0x14 * 16, row)
            types = bytearray.fromhex(v['types'])
            types += bytes(max(0, 0x15 * 16 - len(types)))
            types[0x140:0x150] = row
            v['types'] = types.hex()
            v['itemTypes'] = v['types']
            # recalculation, stubbed for the other spells, runs here; the
            # casters' records start recalculated
            if 0x29300 in g.stubs:
                g.uc.hook_del(g.stubs.pop(0x29300))
            for i, f in enumerate(v['f']):
                at = RECORDS + i * 0x200
                g.call(0x29300, ('l', at), count=400000)
                f['record'] = bytearray(g.r(at, RSIZE)).hex()
        elif 0x29300 not in g.stubs:
            g.stub_at(0x29300, 'q')

    def case(self, ident, then=None):
        g, rnd = self.g, self.r
        v = self.setup()
        n, caster = len(v['f']), v['actor']
        self.heap = HEAP
        for i, f in enumerate(v['f']):
            at = RECORDS + i * 0x200
            put = lambda off, value: g.w8(at + off, value)
            put(0x11C, rnd.randrange(9))
            put(0x11B, rnd.choice([0, 0, 0, 1, 2, 3]))
            put(0x74, rnd.choice([0, 0, 2, 7]))
            put(0xE5, rnd.choice([0, 0, 1, 3, 4, 5]))
            for k in range(8):
                put(0x10A + k, rnd.choice([0, 0, 1, 3, 5, 9]) if i == caster else 0)
                put(0x112 + k, 0)
            for k in range(84):
                put(0x1E + k, 0)
            if i == caster:
                for k in rnd.sample(range(84), 3):
                    put(0x1E + k, rnd.choice([ident, ident, 7]))
            if ident in (12, 13, 14, 35):
                base = rnd.choice([3, 9, 15, 17, 18, 18, 19])
                for off, value in ((0x10, base), (0x11, base), (0x1A, base), (0x1B, base), (0x1C, rnd.choice([0, 50, 100])), (0x1D, rnd.choice([0, 30, 100]))):
                    put(off, value)
                if i != caster:
                    for k in rnd.sample([0, 2, 3, 4, 5, 6], rnd.randrange(1, 3)):
                        put(0x10A + k, rnd.randrange(1, 9))
            fx = [e for e in FX if rnd.random() < (0.02 if i == caster else 0.06)]
            if i == caster and rnd.random() < 0.05:
                fx.append(0x4A)
            # what the cures look for, and effects of many levels for dispel
            if ident in (37, 39):
                fx += [e for e in (33, 34, 43, 44, 31, 50, 57) if rnd.random() < 0.3 and e not in fx]
            if ident == 13 and rnd.random() < 0.5:
                fx.append(0x0C)
            rows = []
            for k, e in enumerate(fx):
                level = rnd.choice([0xFF, rnd.randrange(1, 16), rnd.randrange(1, 16)]) if ident in (41, 46) else rnd.randrange(1, 8)
                rows.append(bytes([e, 0, 0, rnd.choice([0, 3]), level, 0, 0, 0, 0, 0]))
            prev = at + 0xF2
            g.w32(prev, 0)
            for k, row in enumerate(rows):
                a = EFFECTS + i * 0x100 + k * 10
                g.w(a, row)
                g.w32(prev, a)
                prev = a + 6
            f['record'] = bytearray(g.r(at, RSIZE)).hex()
            f['effects'] = [r.hex() for r in rows]
        # who is chosen: sleep and the party-wide ones take many
        others = [i for i in range(n)]
        few = lambda k: rnd.randrange(1, min(k, n) + 1)
        many = {1: n, 2: n, 21: few(n), 23: few(4), 49: few(4), 94: few(4), 9: 1, 42: n, 44: few(2),
                47: few(n), 48: n, 55: n, 100: few(3), 41: few(n), 46: few(n)}.get(ident, 1)
        self.chosen = rnd.sample(others, many) if rnd.random() > 0.04 else []
        if ident == 28:
            self.chosen = [caster if rnd.random() < 0.6 else rnd.randrange(n)]
        elif ident in MORE + ITEMS and not self.chosen:
            self.chosen = [rnd.randrange(n)]
        v['spell'], v['chosen'] = ident, list(self.chosen)
        self.caught = None
        for off in (0x2962, 0x2952):
            g.w(self.a4(off), bytes(4))
        g.w16(AREA + (0x4BE6 - 0x4B00) * 2, 0)
        if ident == 51:
            # a dungeon or not; a few whom lightning heals
            v['dungeon'] = rnd.choice([0, 1, 1, 1, 2])
            g.w16(AREA + (0x4BE6 - 0x4B00) * 2, v['dungeon'])
            if self.bolts:
                # walls all about, for it to come back off
                v['dungeon'] = rnd.choice([0, 1, 1, 1, 1, 1])
                g.w16(AREA + (0x4BE6 - 0x4B00) * 2, v['dungeon'])
                m = bytearray.fromhex(v['map'])
                taken = {(f['x'] + dx, f['y'] + dy) for f in v['f'] for dx in (0, 1) for dy in (0, 1)}
                ax, ay = (v['f'][v['chosen'][0]]['x'], v['f'][v['chosen'][0]]['y']) if v['chosen'] else (0, 0)
                if v['chosen']:
                    for _ in range(60):
                        x, y = ax + rnd.randrange(-6, 7), ay + rnd.randrange(-6, 7)
                        if 0 <= x < W and 0 <= y < H and (x, y) not in taken:
                            m[y * W + x] = 1
                g.w(FIELD + 9, bytes(m))
                v['map'] = m.hex()
            for i, f in enumerate(v['f']):
                if rnd.random() < 0.08:
                    g.w(RECORDS + i * 0x200, b'SH')
                    f['record'] = bytearray(g.r(RECORDS + i * 0x200, RSIZE)).hex()
        if ident in MORE:
            self.more(v, ident, n, caster)
        g.w32(self.a4(0x2A1A), RECORDS + caster * 0x200)
        g.w32(self.a4(0x293E), PICKER)
        for off, size in ((0xB36, 4), (0x1A17, 2), (0x1A42, 3), (0xB4E, 4), (0x9F2, 1)):
            g.w(self.a4(off), bytes(size))
        self.picks.clear()
        self.sounds.clear()
        g.calls.clear()
        g.call(0x3CFAA, ('b', ident), ('b', 0), ('b', 1), ('l', SYN + 0x32000), count=20_000_000)
        if then == 'end':
            # the cloud's effect taken off the caster
            who, effect = (self.chosen[0] if ident in (10, 28) and self.chosen else caster), {34: 0x28, 10: 0x0B, 28: 0x17}[ident]
            g.call(0x1E2C4, ('l', RECORDS + who * 0x200), ('b', effect), ('l', 0), count=20_000_000)
        elif then:
            for off, size in ((0xB36, 4), (0x1A42, 3), (0xB4E, 4)):
                g.w(self.a4(off), bytes(size))
            g.w32(self.a4(0x2A1A), RECORDS + caster * 0x200)
            g.call(0x3CFAA, ('b', then), ('b', 0), ('b', 1), ('l', SYN + 0x32000), count=20_000_000)
        if then:
            v['then'] = then
        out = self.after(v)
        if ident in (28, 43):
            for i, f in enumerate(out['f']):
                f['after']['items'] = self.items_of(i)
        if self.caught is not None:
            out['caught'] = self.caught
        for i, f in enumerate(out['f']):
            f['after']['effects'] = self.effects_of(i)
            rec = bytearray.fromhex(f['after']['record'])
            rec[0xF2:0xF6] = bytes(4)
            f['after']['record'] = rec.hex()
            before = bytearray.fromhex(f['record'])
            before[0xF2:0xF6] = bytes(4)
            for off in (0x156, 0x182, 0x186, 0x18E, 0x192):
                before[off:off + 4] = bytes(4)
            f['record'] = before.hex()
        if ident in (28, 43):
            # the game's address of the first item
            for f in out['f']:
                for of, key in ((f, 'record'), (f['after'], 'record')):
                    rec = bytearray.fromhex(of[key])
                    rec[0x152:0x156] = bytes(4)
                    of[key] = rec.hex()
        del out['types']
        return out


def bolts():
    """lightning alone, in walled rooms: vectors/lightning.json.gz"""
    w = Casting()
    w.bolts = True
    rows = [w.case(51) for _ in range(400)]
    out = OUT.parent / 'lightning.json.gz'
    out.write_bytes(gzip.compress(json.dumps({'casts': rows}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'bolts;', out.stat().st_size, 'bytes')


MORE = (10, 26, 27, 28, 43)
# what only items (and, the last, the outdoors) bring
ITEMS = (87, 99, 31)


def of_items():
    w = Casting()
    rows = [w.case(ITEMS[k % 3]) for k in range(180)]
    out = OUT.parent / 'spells-items.json.gz'
    out.write_bytes(gzip.compress(json.dumps({'casts': rows}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'casts;', out.stat().st_size, 'bytes')


def more():
    """charm, slow poison, snake charm, spiritual hammer, remove curse: vectors/spells-more.json.gz"""
    w = Casting()
    rows = []
    for k in range(750):
        ident = MORE[k % 5]
        rows.append(w.case(ident, 'end' if ident in (10, 28) and k % 10 >= 5 else None))
    out = OUT.parent / 'spells-more.json.gz'
    out.write_bytes(gzip.compress(json.dumps({'casts': rows}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'casts;', out.stat().st_size, 'bytes')


def clouds():
    """a cloud laid, then ended or dispelled: vectors/clouds.json.gz"""
    w = Casting()
    rows = [w.case(34, ['end', 41, 46][k % 3]) for k in range(150)]
    out = OUT.parent / 'clouds.json.gz'
    out.write_bytes(gzip.compress(json.dumps({'casts': rows}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'clouds;', out.stat().st_size, 'bytes')


def main():
    if 'items' in sys.argv:
        return of_items()
    if 'more' in sys.argv:
        return more()
    if 'clouds' in sys.argv:
        return clouds()
    if 'bolts' in sys.argv:
        return bolts()
    w = Casting()
    rows, skipped = [], 0
    for case in range(3000):
        ident = SPELLS[case % len(SPELLS)]
        try:
            rows.append(w.case(ident))
            if case % 100 == 0:
                print(case, flush=True)
        except Exception as err:  # noqa: BLE001
            skipped += 1
            print('case', case, ident, err, hex(w.g.uc.reg_read(__import__('unicorn').m68k_const.UC_M68K_REG_PC)))
            if skipped > 5:
                raise
    # the cases go round the spells, so the first of them cover all; the rest is only for a check by hand
    OUT.write_bytes(gzip.compress(json.dumps({'casts': rows[:COMMITTED]}, separators=(',', ':')).encode(), mtime=0))
    print(len(rows), 'casts,', skipped, 'did not return;', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

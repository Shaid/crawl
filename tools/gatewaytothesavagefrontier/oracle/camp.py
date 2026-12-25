"""Camp: resting, memorising, casting outside combat and the end of timed
effects, run by the game's own routines on made-up characters with only the
screen, keys, dice and the heap stubbed. Writes vectors/camp.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/camp.py

rest 0x131A4, time to rest 0x10396, expiry 0x12702, clock 0x1298C, what can be
memorised 0x3C042 / 0x1052E, the memorised list 0x10A72, cast 0x3CFAA.
The spell table (16 bytes a spell) is made up here; only the spell numbers and
the routine each number runs are the game's. No byte of the user's files is
written.
"""
import gzip
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402
from script_mem import Rng  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/camp.json.gz'
REC_LEN = 0x1B2
MEMBER = SYN + 0x10000            # 0x400 apart
EFFECT = SYN + 0x18000            # 10 bytes, 16 apart
AREA, PARTY = SYN + 0x1000, SYN + 0x2000
SPELLS = 0x58DE
ALLOC = SYN + 0x20000

# screen, keys, sound
QUIET = [0x2BF02, 0x2BE1A, 0x2BD48, 0x34B70, 0x28EF0, 0x29BEE, 0x29AFA, 0x29B22, 0x29C26, 0x12B66,
         0x2A654, 0x2AAAE, 0x2ADB0, 0x39000, 0x402DA, 0x3B82E, 0x29CFA, 0x2AE1A, 0x2A3BC]


def synthetic_table():
    """class, level, target kind (byte 7), save kind, save class, effect kind"""
    r, out = Rng(29), bytearray(16 * 128)
    for i in range(1, 128):
        n = lambda k: r.next() % k
        out[16 * i:16 * i + 16] = bytes([n(3), 1 + n(5), n(8), n(8), n(8), n(8), [0, 2, 10, 0xFF][n(4)], [1, 2, 4][n(3)],
                                         0, n(5), [0, 4, 4][n(3)], n(4), n(4), n(4), n(4), n(4)])
    return bytes(out)


def generic_spells(c):
    """numbers whose routine only hands the spell to the common effect routine (0x3CD54)"""
    g, out = c.g, []
    for i in range(1, 101):
        at = g.r32(g.a4 - 0x9B6 + 4 * i)
        if at and g.r16(at) == 0x487A and g.r(at + 4, 10) == bytes([0x42, 0x27] * 4 + [0x1F, 0x2C]):
            out.append(i)
    return out


HEALS = [3, 58, 62, 71]


class Camp:
    def __init__(self, live=False):
        """live: the effect handlers and the attribute recalculation run"""
        g = self.g = Gsf()
        self.data = g.hunks[1][0]
        self.base = g.r(self.data, g.hunks[-1][0] + len(g.hunks[-1][1]) - self.data)
        self.rolls, self.handled, self.cursor, self.pick, self.heap = [], [], 0, 0, 0
        self.said = []
        for a in QUIET:
            g.stub_at(a, 'q')
        g.stub_at(0x39314, 'key', '', ret=0)
        g.stub_at(0x34B96, 'yesno', '', ret=0x59)
        g.stub_at(0x40340, 'says', 'llb', ret=lambda: self.said.append(g.calls[-1][-1]) or 0)
        g.stub_at(0x34B0E, 'choose', '', ret=lambda: self.pick)
        g.stub_at(0x1E8C0, 'dice', 'bb', ret=self.dice)
        if not live:
            g.stub_at(0x1E278, 'handler', 'blll', ret=lambda: self.note('handler'))
            g.stub_at(0x1ED54, 'stat', 'lb', ret=lambda: self.note('stat'))
        g.stub_at(0x39286, 'free', 'lwl')
        g.stub_at(0x38F5E, 'alloc', 'lwl', ret=self.alloc)
        # the spell routines by number: lea x(pc),a0; move.l a0,d16(a4)
        for at in range(0x40400, 0x40900, 2):
            if g.r16(at) == 0x41FA and g.r16(at + 4) == 0x2948:
                target = at + 2 + struct.unpack('>h', g.r(at + 2, 2))[0]
                slot = g.a4 + struct.unpack('>h', g.r(at + 6, 2))[0]
                self.base_patch(slot, target)
        self.base_patch(g.a4 - 0x293E, g.a4 - 0x79EC)
        self.table = synthetic_table()

    def base_patch(self, at, value):
        b = bytearray(self.base)
        b[at - self.data:at - self.data + 4] = struct.pack('>I', value)
        self.base = bytes(b)

    def dice(self):
        _, count, sides = self.g.calls[-1][:3]
        total = 0
        for _ in range(count):
            total += 1 + self.roll.next() % max(1, sides)
        self.rolls.append([count, sides, total & 0xFF])
        return total & 0xFF

    def note(self, kind):
        self.handled.append(list(self.g.calls[-1]))
        return 0

    def alloc(self):
        _, ptr, size, _ = self.g.calls[-1]
        p = ALLOC + 0x40 * self.heap
        self.heap += 1
        self.g.w(p, bytes(0x40))
        self.g.w32(ptr, p)
        return 0

    def reset(self, seed=1):
        g = self.g
        g.w(self.data, self.base)
        g.w(SYN, bytes(0x40000))
        g.w(g.a4 - SPELLS, self.table)
        g.calls.clear()
        self.rolls, self.handled, self.heap, self.said = [], [], 0, []
        self.roll = Rng(seed)
        g.w32(g.a4 - 0x2A26, AREA - 0x4B00 * 2)
        g.w32(g.a4 - 0x29E8, PARTY - 0x7C00 * 2)

    def put(self, members, current=0, state=2):
        """members: {'record': [[offset, value]], 'effects': [[id, turns, data, ends]]}"""
        g = self.g
        for i, m in enumerate(members):
            rec = bytearray(REC_LEN)
            for off, v in m['record']:
                rec[off] = v
            base = MEMBER + 0x400 * i
            effects = m['effects']
            rec[0xF2:0xF6] = struct.pack('>I', EFFECT + 0x100 * i if effects else 0)
            rec[0x18E:0x192] = struct.pack('>I', base + 0x400 if i + 1 < len(members) else 0)
            g.w(base, rec)
            for k, (ident, turns, value, ends) in enumerate(effects):
                at = EFFECT + 0x100 * i + 16 * k
                link = at + 16 if k + 1 < len(effects) else 0
                g.w(at, bytes([ident, 0]) + struct.pack('>H', turns) + bytes([value, ends]) + struct.pack('>I', link))
        g.w32(g.a4 - 0x2A1E, MEMBER)
        g.w32(g.a4 - 0x2A1A, MEMBER + 0x400 * current)
        g.w8(g.a4 - 0x29D6, state)
        g.w16(PARTY + (0x7F3E - 0x7C00) * 2, len(members))

    def take(self, n):
        g, out = self.g, []
        for i in range(n):
            base = MEMBER + 0x400 * i
            rec = g.r(base, REC_LEN)
            effects, p = [], g.r32(base + 0xF2)
            while p and len(effects) < 20:
                e = g.r(p, 10)
                effects.append([e[0], (e[2] << 8) | e[3], e[4], e[5]])
                p = g.r32(p + 6)
            out.append((rec, effects))
        return out

    def changes(self, members):
        out = []
        for m, (rec, effects) in zip(members, self.take(len(members))):
            before = bytearray(REC_LEN)
            for off, v in m['record']:
                before[off] = v
            diff = [[i, rec[i]] for i in range(REC_LEN) if rec[i] != before[i]
                    and not 0xF2 <= i < 0xF6 and not 0x18E <= i < 0x192]
            out.append({'record': diff, 'effects': effects})
        return out

    def spell(self, i):
        return list(self.g.r(self.g.a4 - SPELLS + 16 * i, 16))


def character(r, spells, extra=None):
    n = lambda k: r.next() % k
    pick = lambda v: v[n(len(v))]
    rec = {0x13: 3 + n(16), 0x15: 3 + n(16), 0x74: pick([1, 2, 7]), 0x78: 8 + n(60), 0x76: 0, 0x77: 17 + n(40),
           0x19A: pick([0, 0, 0, 0, 1, 4, 5, 6]), 0x19B: pick([1, 1, 1, 0])}
    rec[0x1A9] = max(0, rec[0x78] - (0 if n(3) == 0 else n(rec[0x78] + 1)))
    for o in range(0x10A, 0x112):
        rec[o] = 1 + n(9) if n(3) == 0 else 0
    for i in range(18):
        rec[0x12E + i] = n(4)
    for k in range(n(6)):
        rec[0x1E + k] = pick(spells) | (0x80 if n(2) else 0)
    rec[0x72] = pick([0, 0, 4, 6])
    if extra:
        rec.update(extra)
    effects = [[pick([1, 5, 6, 0x0E, 0x0C, 0x26, 0x92, 0x0B]), pick([0, 1, 5, 10, 11, 20, 60, 61, 100, 600, 3000]), n(256), n(3) == 0]
               for _ in range(n(4) if n(2) else 0)]
    return {'record': sorted([k, v & 0xFF] for k, v in rec.items() if v), 'effects': [[a, b, c, int(d)] for a, b, c, d in effects]}


def set_clock(c, clock):
    for i, v in enumerate(clock):
        c.g.w16(AREA + (0x4BC6 - 0x4B00) * 2 + 2 * i, v)


def get_clock(c):
    return [c.g.r16(AREA + (0x4BC6 - 0x4B00) * 2 + 2 * i) for i in range(7)]


def random_clock(r):
    return [r.next() % 10, r.next() % 10, r.next() % 6, r.next() % 24, r.next() % 30, r.next() % 12, r.next() % 3]


def expiry(c, count):
    r, out = Rng(3), []
    spells = list(range(1, 60))
    for _ in range(count):
        c.reset()
        members = [character(r, spells) for _ in range(1 + r.next() % 4)]
        c.put(members)
        g = c.g
        for i in range(0x49):
            g.w8(g.a4 - 0x29B8 + i, 1)
        number, unit = 1 + r.next() % 12, 1 + r.next() % 4
        clock = random_clock(r)
        set_clock(c, clock)
        g.call(0x1298C, ('b', number), ('b', unit), count=4000000)
        out.append({'members': members, 'clock': clock, 'count': number, 'unit': unit, 'after': get_clock(c),
                    'out': c.changes(members), 'handled': [h[1:] and [h[0], h[1], h[-1]] for h in c.handled if h[0] == 'handler'],
                    'stats': len([h for h in c.handled if h[0] == 'stat'])})
    return out


def rest(c, count, spells):
    r, out = Rng(7), []
    used = set()
    for case in range(count):
        c.reset(seed=100 + case)
        members = [character(r, spells) for _ in range(1 + r.next() % 3)]
        c.put(members)
        g = c.g
        minutes = [0, 5, 15, 30, 60, 120, 270, 500, 1500, 3000][r.next() % 10]
        digits = [0, minutes % 10, minutes % 60 // 10, minutes // 60 % 24, minutes // 1440, 0, 0]
        for i, v in enumerate(digits):
            g.w16(g.a4 - 0x2A10 + 2 * i, v)
        interval = [0, 3, 12, 60][r.next() % 4]
        chance = [0, 5, 50, 100][r.next() % 4]
        g.w16(PARTY + (0x7ED2 - 0x7C00) * 2, interval)
        g.w16(PARTY + (0x7ED3 - 0x7C00) * 2, chance)
        heal = [0, 100, 287][r.next() % 3]
        g.w16(g.a4 - 0x29D4, heal)
        g.w16(g.a4 - 0x2964, 0)
        clock = random_clock(r)
        set_clock(c, clock)
        study = int(r.next() % 4 != 0)
        g.w8(g.a4 - 0x6F6A, study)
        d0 = g.call(0x131A4, ('b', 0), count=60000000)
        for m in members:
            used.update(v & 0x7F for o, v in m['record'] if 0x1E <= o < 0x72)
        out.append({'members': members, 'study': study, 'digits': digits, 'interval': interval, 'chance': chance, 'heal': heal, 'clock': clock,
                    'interrupted': d0 & 0xFF, 'left': [g.r16(g.a4 - 0x2A10 + 2 * i) for i in range(7)], 'after': get_clock(c),
                    'healAfter': g.r16(g.a4 - 0x29D4), 'dice': c.rolls, 'out': c.changes(members),
                    'memorised': [s for s in c.said]})
    return out, used


def lists(c, count, spells):
    r, out = Rng(13), {'need': [], 'can': [], 'sort': []}
    g = c.g
    used = set()
    for _ in range(count):
        c.reset()
        m = character(r, spells)
        c.put([m])
        out['need'].append({'members': [m], 'minutes': g.call(0x10396, ('l', MEMBER), count=400000) & 0xFFFF, 'out': c.changes([m])})
        used.update(v & 0x7F for o, v in m['record'] if 0x1E <= o < 0x72)

        c.reset()
        extra = {0x10D: r.next() % 2 and 7 + r.next() % 5, 0x10E: r.next() % 2 and 5 + r.next() % 6,
                 0x112: r.next() % 3 == 0, 0x115: r.next() % 2 and 7 + r.next() % 4, 0x116: r.next() % 2 and 5 + r.next() % 6,
                 0x117: r.next() % 2, 0xE6: r.next() % 8, 0x161: r.next() % 2}
        m = character(r, spells, extra)
        state = [2, 5][r.next() % 2]
        c.put([m], state=state)
        ident = spells[r.next() % len(spells)]
        used.add(ident)
        can = g.call(0x3C042, ('l', MEMBER), ('b', ident), count=100000) & 0xFF
        row = c.spell(ident)
        free = g.call(0x1052E, ('b', row[1]), ('b', row[0]), count=200000) & 0xFF if row[0] < 3 and 1 <= row[1] <= 6 else None
        out['can'].append({'members': [m], 'state': state, 'spell': ident, 'can': int(can != 0), 'free': free})

        c.reset()
        m = character(r, spells)
        rec = dict((k, v) for k, v in m['record'])
        for k in range(r.next() % 20):
            rec[0x1E + k] = (1 + r.next() % 100) | (0x80 if r.next() % 3 == 0 else 0)
        m['record'] = sorted([k, v] for k, v in rec.items() if v)
        c.put([m])
        g.call(0x10A72, count=2000000)
        out['sort'].append({'members': [m], 'out': c.changes([m])})
    return out, used


def cast(c, count, castable):
    r, out = Rng(17), []
    g = c.g
    used = set()
    for case in range(count):
        c.reset(seed=500 + case)
        ident = castable[case % len(castable)]
        used.add(ident)
        caster = {0x10A: 1 + r.next() % 9, 0x10F: r.next() % 2 and 1 + r.next() % 9, 0x10D: 0, 0x10E: 0,
                  0x1E: ident, 0x1F: ident, 0x19A: 0, 0x19B: 1}
        members = [character(r, castable, caster)] + [character(r, castable) for _ in range(r.next() % 3)]
        for m in members:
            m['effects'] = [[r.next() % 4 and ident or 0x37, 1 + r.next() % 100, r.next() % 256, 0]] if r.next() % 5 == 0 else []
        target = r.next() % len(members)
        c.put(members)
        c.pick = MEMBER + 0x400 * target
        flag = SYN + 0x30000
        g.call(0x3CFAA, ('b', ident), ('b', 0), ('b', 1), ('l', flag), count=4000000)
        out.append({'members': members, 'spell': ident, 'target': target, 'dice': c.rolls, 'out': c.changes(members),
                    'handled': [[h[0], h[1], h[-1]] for h in c.handled if h[0] == 'handler']})
    return out, used


SCROLL_TYPE = 0x50          # made-up types: scrolls and a thing that is none


def pack(c, r, member, spells, want=0):
    """made-up scrolls for one member; returns them"""
    g = c.g
    for t, cls in ((SCROLL_TYPE, 11), (SCROLL_TYPE + 1, 13), (SCROLL_TYPE + 2, 5)):
        g.w(g.a4 - 0x225A + 16 * t, bytes([cls]) + bytes(15))
    items = []
    for _ in range(r.next() % 4):
        it = bytearray(0x42)
        it[0x2E] = SCROLL_TYPE + [0, 0, 1, 2][r.next() % 4]
        n = 1 + r.next() % 3
        for k in range(n):
            it[0x3F + k] = spells[r.next() % len(spells)] | (0x80 if r.next() % 3 else 0)
        it[0x31] = 0xD1 + n
        if want and r.next() % 2:
            it[0x3F + r.next() % n] = want
        items.append(it)
    base = SYN + 0x24000 + 0x400 * member
    for k, it in enumerate(items):
        w = bytearray(it)
        w[0x2A:0x2E] = (base + 0x80 * (k + 1) if k + 1 < len(items) else 0).to_bytes(4, 'big')
        g.w(base + 0x80 * k, bytes(w))
    g.w32(MEMBER + 0x400 * member + 0x152, base if items else 0)
    return [it.hex() for it in items]


def packed(c, member):
    g, out = c.g, []
    at = g.r32(MEMBER + 0x400 * member + 0x152)
    while at:
        raw = bytearray(g.r(at, 0x42))
        at = int.from_bytes(raw[0x2A:0x2E], 'big')
        raw[0x2A:0x2E] = bytes(4)
        out.append(raw.hex())
    return out


def scribing(count=300):
    """the scribe command, the time to rest and resting with scrolls: vectors/scribe.json.gz"""
    c = Camp()
    g = c.g
    # the routines that take a spell off a scroll run here
    for at in (0x402DA, 0x299EA):
        if at in g.stubs:
            g.uc.hook_del(g.stubs.pop(at))
    pick = {'id': 0}

    def chosen():
        _, mode, _, _, flag = g.calls[-1]
        g.w8(flag, 1 if mode == 3 else 0)
        ident, pick['id'] = (pick['id'], 0) if mode == 3 else (0, pick['id'])
        return ident

    g.stub_at(0x3123E, 'list', 'bbll', ret=chosen)
    r, spells = Rng(23), list(range(1, 57))
    out = {'scribe': [], 'need': [], 'rest': [], 'spells': list(c.table)}
    for case in range(count):
        c.reset(seed=900 + case)
        m = character(r, spells)
        rec = dict((k, v) for k, v in m['record'])
        ident = spells[r.next() % 12]
        rec[0x78 + ident] = int(r.next() % 6 == 0)
        m['record'] = sorted([k, v] for k, v in rec.items() if v)
        c.put([m])
        items = pack(c, r, 0, spells[:12], ident)
        pick['id'] = ident
        g.call(0x10CD0, count=2000000)
        out['scribe'].append({'members': [m], 'spell': ident, 'items': [items], 'after': [packed(c, 0)]})

        c.reset()
        m = character(r, spells)
        c.put([m])
        items = pack(c, r, 0, spells)
        minutes = g.call(0x10396, ('l', MEMBER), count=400000) & 0xFFFF
        out['need'].append({'members': [m], 'items': [items], 'minutes': minutes, 'out': c.changes([m])})

        c.reset(seed=1200 + case)
        members = [character(r, spells) for _ in range(1 + r.next() % 3)]
        c.put(members)
        items = [pack(c, r, i, spells) for i in range(len(members))]
        minutes = [120, 270, 500, 1500][r.next() % 4]
        digits = [0, minutes % 10, minutes % 60 // 10, minutes // 60 % 24, minutes // 1440, 0, 0]
        for i, v in enumerate(digits):
            g.w16(g.a4 - 0x2A10 + 2 * i, v)
        g.w16(PARTY + (0x7ED2 - 0x7C00) * 2, 0)
        g.w16(g.a4 - 0x29D4, 0)
        g.w16(g.a4 - 0x2964, 0)
        clock = random_clock(r)
        set_clock(c, clock)
        g.w8(g.a4 - 0x6F6A, 1)
        g.call(0x131A4, ('b', 0), count=60000000)
        out['rest'].append({'members': members, 'items': items, 'digits': digits, 'clock': clock, 'dice': c.rolls, 'out': c.changes(members),
                            'after': [packed(c, i) for i in range(len(members))]})
    path = OUT.parent / 'scribe.json.gz'
    path.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    print(path.stat().st_size, 'bytes')


# the spells of a fight's own routines that the camp offers too
ROUTINES = [1, 13, 26, 28, 41, 42, 43, 46, 48]


def routines():
    c = Camp(live=True)
    c.reset()
    r, out = Rng(23), []
    g = c.g
    for case in range(60 * len(ROUTINES)):
        c.reset(seed=900 + case)
        ident = ROUTINES[case % len(ROUTINES)]
        caster = {0x10A: 1 + r.next() % 9, 0x10F: r.next() % 2 and 1 + r.next() % 9, 0x10D: 0, 0x10E: 0,
                  0x1E: ident, 0x1F: ident, 0x19A: 0, 0x19B: 1, 0x19C: 0, 0xE5: 1 + r.next() % 8}
        members = [character(r, ROUTINES, caster)] + [
            character(r, ROUTINES, {0x19C: r.next() % 5 == 0, 0xE5: 1 + r.next() % 8, 0x19A: 0, 0x19B: 1}) for _ in range(r.next() % 4)]
        for m in members:
            # enlargement, slow, haste, curse and others, some of them for good
            m['effects'] = [[[0x0C, 39, 42, 0x24, 1, 5, 0x16, 0x17][r.next() % 8], 1 + r.next() % 100, [r.next() % 256, 1 + r.next() % 12, 0xFF][r.next() % 3], 0]
                            for _ in range(r.next() % 4)]
        target = r.next() % len(members)
        c.put(members)
        c.pick = MEMBER + 0x400 * target
        g.call(0x21C74, count=2000000)          # the handler table
        g.call(0x3CFAA, ('b', ident), ('b', 0), ('b', 1), ('l', SYN + 0x30000), count=4000000)
        changed = c.changes(members)
        for o in changed:       # the pointer to the items' list (the hammer makes one)
            o['record'] = [p for p in o['record'] if not 0x152 <= p[0] < 0x156]
        out.append({'members': members, 'spell': ident, 'target': target, 'dice': c.rolls, 'out': changed})
    path = OUT.parent / 'camp-routines.json.gz'
    path.write_bytes(gzip.compress(json.dumps({'cast': out, 'spells': list(c.table)}, separators=(',', ':')).encode(), mtime=0))
    print(len(out), 'casts,', sum(any(o['record'] or o['effects'] != [[e[0], e[1], e[2], e[3]] for e in m['effects']] for m, o in zip(x['members'], x['out'])) for x in out),
          'changed something;', path.stat().st_size, 'bytes')


def main():
    if 'routines' in sys.argv:
        return routines()
    if 'scribe' in sys.argv:
        return scribing()
    c = Camp()
    c.reset()
    spells = list(range(1, 100))
    castable = sorted(set(generic_spells(c) + HEALS + [32]))
    data = {'expiry': expiry(c, 500)}
    data['rest'], a = rest(c, 500, spells)
    lst, b = lists(c, 600, spells)
    data.update(lst)
    data['cast'], d = cast(c, 40 * len(castable), castable)
    data['castable'] = castable
    data['spells'] = list(c.table)
    OUT.write_bytes(gzip.compress(json.dumps(data, separators=(',', ':')).encode(), mtime=0))
    print({k: len(v) for k, v in data.items()}, OUT.stat().st_size)


if __name__ == '__main__':
    main()

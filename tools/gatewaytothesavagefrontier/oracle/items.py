"""The character's derived values and the item commands: the game's own routines
on made-up characters, items and item types. Writes vectors/items.json.gz
(synthetic values only; the item words are made up too).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/items.py

recalculate 0x29300, ready/unready 0x306BA, drop 0x299EA, the carrying test
0x31106, halve 0x308BC, join 0x3094C, the item's name 0x28D70.
"""
import gzip
import json
import sys
from pathlib import Path

from unicorn.m68k_const import UC_M68K_REG_A7

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402
from script_mem import Rng  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/items.json.gz'
REC, ITEMS, ITEM_STEP, WORDS = SYN, SYN + 0x1000, 0x60, SYN + 0x4000
REC_LEN, ITEM_LEN = 0x1B2, 0x42
TABLE = 0x225A


def site(g, at):
    assert g.r16(at) == 0x4EAC, hex(at)
    return g.jt(0x10000 - g.r16(at + 2))


class World:
    def __init__(self):
        g = self.g = Gsf()
        self.data = g.hunks[1][0]
        self.base = g.r(self.data, g.hunks[-1][0] + len(g.hunks[-1][1]) - self.data)
        self.items = 0

    def reset(self):
        g = self.g
        g.w(self.data, self.base)
        g.w(SYN, bytes(0x8000))
        g.calls.clear()

    def put(self, case):
        """the record, the items as its list, the item types they use"""
        g = self.g
        self.reset()
        rec = bytearray(REC_LEN)
        for off, v in case['record']:
            rec[off] = v
        n = len(case['items'])
        rec[0x152:0x156] = (ITEMS if n else 0).to_bytes(4, 'big')
        g.w(REC, rec)
        for i, fields in enumerate(case['items']):
            cell = bytearray(ITEM_LEN)
            for off, v in fields:
                cell[off] = v
            cell[0x2A:0x2E] = (ITEMS + ITEM_STEP * (i + 1) if i + 1 < n else 0).to_bytes(4, 'big')
            g.w(ITEMS + ITEM_STEP * i, cell)
        for t, row in case['types'].items():
            g.w(g.a4 - TABLE + 16 * int(t), bytes(row))
        g.w32(g.a4 - 0x2A1A, REC)
        g.w32(g.a4 - 0x2A1E, REC)

    def index(self, p):
        return (p - ITEMS) // ITEM_STEP if p else -1

    def chain(self):
        g, out, p = self.g, [], self.g.r32(REC + 0x152)
        while p and len(out) < 40:
            out.append(self.index(p))
            p = g.r32(p + 0x2A)
        return out


def gen_case(r, ni=None):
    n = lambda k: r.next() % k
    signed = lambda lo, hi: (lo + n(hi - lo + 1)) & 0xFF
    pick = lambda values: values[n(len(values))]
    rec = {0x17: 3 + n(23), 0x11: 3 + n(23), 0x73: 30 + n(30), 0x74: pick([0, 1, 2, 3, 4, 5, 6, 7, 7]),
           0xE4: pick([3, 6, 9, 12]), 0xE6: n(8), 0x125: 48 + n(14), 0x126: n(3), 0x10C: n(4) and n(12),
           0x114: n(3) and n(12), 0x12C: pick([1, 2, 4, 8, 0x10, 0x20, 0x40, 0x80, 0x21, 0xFF]), 0x78: 1 + n(90)}
    rec[0x1C] = pick([0, 1, 50, 51, 75, 76, 90, 91, 99, 100]) if rec[0x11] == 18 else 0
    for o in range(0x10A, 0x112):
        rec[o] = n(5) if n(3) == 0 else 0
    for o in range(0x112, 0x119):
        rec[o] = n(5) if n(3) == 0 else 0
    for o in (0x11F, 0x120, 0x121, 0x122, 0x123, 0x124):
        rec[o] = n(8)
    for i in range(7):
        coins = n(2000) if n(4) == 0 else n(30)
        rec[0xFC + 2 * i], rec[0xFD + 2 * i] = coins >> 8, coins & 0xFF
    types = {}
    special = [0x1C, 0x49, 0x24, 0x25, 0x29, 0x2A, 0x2C, 0x28, 0x2D, 0x26]
    items = []
    for _ in range(n(8) if ni is None else ni):
        t = pick(special) if n(3) == 0 else 1 + n(120)
        if t not in types:
            slot = pick([0, 0, 0, 1, 2, 2, 3, 6, 8, 9, 9, 10, 11, 4, 5, 7, 12])
            row = [slot, n(3), n(3), n(8), n(8), n(8), pick([0, 0, n(128), 0x80, 0x80 + n(12), 0x81, 0x82]),
                   n(8), n(8), n(4), n(13), n(12), n(8), pick([0xFF, n(256), 0]), pick([0, 1, 2, 3, 4, 5, 6, 7, 0x80, 0x87]), n(256)]
            types[t] = row
        weight = n(1500) if n(5) == 0 else n(120)
        items.append({0x2E: t, 0x2F: n(2) and n(256), 0x30: n(4) and 1 + n(20), 0x31: n(3) and 1 + n(20), 0x32: 1 + n(20),
                      0x33: signed(-3, 5), 0x34: signed(-2, 3), 0x35: n(3) and 1, 0x36: n(8) if n(3) == 0 else 0,
                      0x37: 1 if n(6) == 0 else 0, 0x38: weight >> 8, 0x39: weight & 0xFF,
                      0x3A: 0 if n(3) else 1 + n(40)})
    return {'record': sorted([k, v] for k, v in rec.items() if v),
            'items': [sorted([k, v] for k, v in it.items() if v) for it in items], 'types': types}


def recalculate(w, count):
    g, r, out = w.g, Rng(5), []
    for _ in range(count):
        case = gen_case(r)
        w.put(case)
        before = g.r(REC, REC_LEN)
        g.call(0x29300, ('l', REC), count=400000)
        after = g.r(REC, REC_LEN)
        case['out'] = [[i, after[i]] for i in range(REC_LEN) if after[i] != before[i] and not 0x156 <= i < 0x18A]
        case['slots'] = [w.index(g.r32(REC + 0x156 + 4 * i)) for i in range(13)]
        case['coinWeight'] = g.r16(g.a4 - 0xB18)
        out.append(case)
    return out


def ready(w, count):
    g, r, out = w.g, Rng(11), []
    msg = []

    def message():
        msg.append(1)
        return 0

    for target, name, ret in ((site(g, 0x306DE), 'message', message), (site(g, 0x3080C), 'name', 0),
                              (site(g, 0x30826), 'format', 0), (0x30352, 'effect', 0)):
        g.stub_at(target, name, '', ret=ret)
    for _ in range(count):
        case = gen_case(r, ni=1 + r.next() % 5)
        w.put(case)
        g.call(0x29300, ('l', REC), count=400000)
        which = r.next() % len(case['items'])
        mode = [0, 4, 5][r.next() % 3]
        monster = r.next() % 2
        g.w8(g.a4 - 0x29D6, mode)
        g.w8(REC + 0x19D, monster)
        g.calls.clear()
        item = ITEMS + ITEM_STEP * which
        g.call(0x306BA, ('l', item), count=400000)
        names = [c[0] for c in g.calls]
        # the four messages are told apart by which routine pushed them
        result = 'readied' if g.r(item + 0x35, 1)[0] else 'unreadied'
        if 'format' in names:
            result = 'inUse'
        elif 'message' in names:
            result = 'refused'
        out.append({**case, 'which': which, 'combat': mode == 5, 'monster': monster,
                    'readied': g.r(item + 0x35, 1)[0], 'result': result})
    return out


def listing(w, count):
    """drop, the carrying test, halve and join on the same kind of case"""
    g, r, out = w.g, Rng(23), {'drop': [], 'carry': [], 'halve': [], 'join': []}
    heap = [0]

    def alloc():
        _, ptr, _size, _pool = g.calls.pop()
        p = ITEMS + ITEM_STEP * (w.items + heap[0])
        heap[0] += 1
        g.w32(ptr, p)
        g.w(p, bytes(ITEM_LEN))
        return 0

    g.stub_at(site(g, 0x29A88), 'free', 'lwl')
    g.stub_at(site(g, 0x308EC), 'alloc', 'lwl', ret=alloc)
    g.stub_at(site(g, 0x3092C), 'message', 'l')

    def cells():
        chain = w.chain()
        return [[i, g.r(ITEMS + ITEM_STEP * i + 0x35, 1)[0], g.r(ITEMS + ITEM_STEP * i + 0x3A, 1)[0]] for i in chain]

    for n in range(count):
        case = gen_case(r, ni=1 + r.next() % 6)
        which = r.next() % len(case['items'])
        item = ITEMS + ITEM_STEP * which
        w.items = len(case['items'])

        w.put(case)
        g.call(0x29300, ('l', REC), count=400000)
        g.call(0x299EA, ('l', REC), ('l', item), count=200000)
        out['drop'].append({**case, 'which': which, 'left': cells(),
                            'slots': [w.index(g.r32(REC + 0x156 + 4 * i)) for i in range(13)]})

        more = gen_case(r, ni=1)['items'][0]
        heavy = r.next() % 6000
        more = sorted([k, v] for k, v in {**dict(more), 0x38: heavy >> 8, 0x39: heavy & 0xFF}.items() if v)
        full = gen_case(r, ni=r.next() % 20)
        w.put(full)
        cell = bytearray(ITEM_LEN)
        for off, v in more:
            cell[off] = v
        g.w(SYN + 0x6000, cell)
        # the routine recalculates first, so weight and count come from the list
        over = g.call(0x31106, ('l', REC), ('l', SYN + 0x6000), count=400000) & 0xFF
        out['carry'].append({**full, 'item': more, 'over': over})

        # small sets of items that differ in little, so joining has work to do
        same = gen_case(r, ni=1)
        base = dict(same['items'][0])
        many = []
        for _ in range(2 + r.next() % 4):
            it = dict(base)
            it[0x3A] = [0, 1, 5, 120, 200, 255][r.next() % 6]
            it[0x35] = r.next() % 2
            if r.next() % 4 == 0:
                off = [0x30, 0x31, 0x32, 0x2E, 0x33, 0x34, 0x37, 0x39, 0x3F, 0x40, 0x41][r.next() % 11]
                it[off] = (it.get(off, 0) + 1) & 0xFF
            many.append(sorted([k, v] for k, v in it.items() if v))
        same['items'] = many
        for k in list(same['types']):
            same['types'][k] = same['types'][k]
        which = r.next() % len(many)
        item = ITEMS + ITEM_STEP * which
        for name, routine in (('halve', 0x308BC), ('join', 0x3094C)):
            w.items, heap[0] = len(many), 0
            w.put(same)
            g.call(routine, ('l', item), count=400000)
            out[name].append({**same, 'which': which, 'left': cells()})
    return out


def names(w, count):
    g, r, out = w.g, Rng(31), []
    magic = [0]
    g.stub_at(0x2A564, 'has', '', ret=lambda: magic[0])
    table = g.a4 - 0x516E
    for n in range(count):
        case = gen_case(r, ni=1)
        words = ['', *('W%d%s' % (i, 'abcdefg'[i % 7]) for i in range(1, 21))]
        w.put(case)
        for i in range(20):
            p = WORDS + 16 * i
            g.w(p, words[i + 1].encode() + b'\0')
            g.w32(table + 4 * i, p)
        detect, yes = r.next() % 2, r.next() % 2
        magic[0] = detect
        g.call(0x28D70, ('l', REC), ('l', ITEMS), ('b', 1), ('b', 1), ('b', yes), ('b', 0), count=400000)
        name = g.r(ITEMS, 0x2A).split(b'\0')[0].decode('latin-1')
        out.append({**case, 'detect': detect, 'yes': yes, 'name': name})
    return out


def main():
    w = World()
    data = {'recalculate': recalculate(w, 1500)}
    data['ready'] = ready(World(), 800)
    data.update(listing(World(), 300))
    data['names'] = names(World(), 300)
    OUT.write_bytes(gzip.compress(json.dumps(data, separators=(',', ':')).encode(), mtime=0))
    print({k: len(v) for k, v in data.items()}, OUT.stat().st_size)


if __name__ == '__main__':
    main()

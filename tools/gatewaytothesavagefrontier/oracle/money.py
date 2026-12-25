"""Money and treasure routines against made-up parties, piles and item tables:
the item generator 0x3711A, the script command's handler 0x2DAFC (random
items), pool 0x36798, share 0x36866, take 0x36C86, drop 0x36C02, the guests'
part 0x3AA60, taking an item 0x3B25C and buying 0x3B346. Only drawing, the
heap, recalculation and the pickers are replaced. Writes vectors/money.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/money.py
"""
import gzip
import json
import random
import struct
import sys
from pathlib import Path

from unicorn.m68k_const import UC_M68K_REG_A7

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/money.json.gz'
RECORD, ITEM = 0x1B2, 0x42
RECS, ITEMS, HEAP = SYN + 0x2000, SYN + 0x6000, SYN + 0x10000
PROP, PROPLEN = 0x5DCE, 0x80


def main():
    g = Gsf()
    r = random.Random(20)
    a4 = g.a4
    heap = [HEAP]
    rolls, values = [], []

    def arg(off):
        return g.uc.reg_read(UC_M68K_REG_A7) + off

    def dice():
        n, sides = g.calls[-1][1], g.calls[-1][2]
        v = sum(r.randrange(1, sides + 1) for _ in range(n))
        rolls.append([n, sides, v])
        return v

    def alloc():
        out, size = g.calls[-1][1], g.calls[-1][2]
        p = heap[0]
        heap[0] += (size + 1) & ~1
        g.w(p, bytes(size))
        g.w32(out, p)
        return 0

    def operand():
        return values[g.calls[-1][1] - 1]

    g.stub_at(g.jt(0x7EAE), 'dice', 'bb', ret=dice)
    g.stub_at(0x38F5E, 'alloc', 'lw', ret=alloc)
    for off in (0x7F56, 0x7E12, 0x7DEE, 0x7860, 0x7B72):
        g.stub(off, f's{off:x}')
    g.stub(0x7F44, 'operand', 'b', ret=operand)
    for at in (0x39286, 0x29AFA, 0x2BF46, 0x39000):
        g.stub_at(at, f's{at:x}')
    g.w32(a4 - 0x2A26, SYN + 0x24000)
    # the property records are the user's data: replace them by made-up ones
    prop = bytes(r.randrange(256) for _ in range(PROPLEN))
    g.w(a4 - PROP, prop)

    def chain(head):
        out, p = [], g.r32(head)
        while p and len(out) < 40:
            out.append(g.r(p, ITEM))
            p = g.r32(p + 0x2A)
        return out

    def body(item):
        return (item[:0x2A] + bytes(4) + item[0x2E:]).hex()

    # ---- the generator
    made = []
    for k in range(1600):
        t = k % 0x60 if k < 1200 else r.choice([0x15, 0x3D, 0x3E, 0x47, 0x4D])
        rolls.clear()
        g.w(ITEMS, bytes(r.randrange(256) for _ in range(ITEM)))
        g.call(0x3711A, ('b', t), ('l', ITEMS), count=100000)
        made.append([t, [v for _, _, v in rolls], [[n, s] for n, s, _ in rolls], body(g.r(ITEMS, ITEM))])

    # ---- the script command with random items
    script = []
    for _ in range(150):
        rolls.clear()
        heap[0] = HEAP
        values[:] = [r.choice([0, r.randrange(2000), r.randrange(65536)]) for _ in range(7)]
        kind = r.choice([0x80, 0xFF, 0x80 + r.randrange(1, 9), 0x80 + r.randrange(1, 9), 0x80 + r.randrange(1, 9)])
        values.append(kind)
        g.w(a4 - 0x1A1E, bytes(4))
        g.w(a4 - 0x1A3A, bytes(28))
        g.w32(a4 - 0x2A1E, 0)
        g.call(0x2DAFC, count=2000000)
        script.append([values[:7], kind, [v for _, _, v in rolls],
                       list(struct.unpack('>7i', g.r(a4 - 0x1A3A, 28))),
                       [body(i) for i in chain(a4 - 0x1A1E)]])

    # ---- money
    def member(k):
        rec = bytearray(RECORD)
        struct.pack_into('>7H', rec, 0xFC, *[r.choice([0, r.randrange(30), r.randrange(900), r.randrange(9000)]) if r.random() > 0.02
                                             else r.randrange(65536) for _ in range(7)])
        rec[0xF7] = r.choice([0, 0, 0, 0, 0xB3, 1, 0x40, 0x80, 0x8C])
        rec[0xF8] = r.randrange(16)
        rec[0x19A] = r.choice([0, 0, 0, 1, 7])
        # strength and its percentile, as the capacity reads them
        rec[0x12] = r.randrange(3, 26)
        rec[0x13] = r.randrange(0, 101)
        for at in range(0x10, 0x1E):
            if at not in (0x12, 0x13):
                rec[at] = r.randrange(3, 26)
        rec[0x150] = r.choice([0, 3, 15, 16])
        struct.pack_into('>H', rec, 0x18C, r.choice([r.randrange(200), r.randrange(2500), r.randrange(9000)]))
        return rec

    def party():
        recs = [member(i) for i in range(r.randrange(1, 9))]
        recs[0][0xF7] = 0      # a party always has one of its own
        at = [RECS + 0x200 * i for i in range(len(recs))]
        for i, rec in enumerate(recs):
            struct.pack_into('>I', rec, 0x18E, at[i + 1] if i + 1 < len(recs) else 0)
            g.w(at[i], bytes(rec))
        g.w32(a4 - 0x2A1E, at[0])
        return recs, at

    def pile():
        c = [r.choice([0, 0, r.randrange(40), r.randrange(3000), r.randrange(100000)]) for _ in range(7)]
        g.w(a4 - 0x1A3A, struct.pack('>7i', *c))
        return c

    def coins():
        return list(struct.unpack('>7i', g.r(a4 - 0x1A3A, 28)))

    def clear_link(rec):
        b = bytearray(rec)
        b[0x18E:0x192] = bytes(4)
        b[0x152:0x156] = bytes(4)
        return b.hex()

    ops = []
    for k in range(1200):
        op = ['pool', 'share', 'share', 'take', 'drop', 'cut'][k % 6]
        recs, at = party()
        before = [clear_link(x) for x in recs]
        c = pile()
        extra = []
        if op == 'pool':
            g.call(0x36798, count=200000)
        elif op == 'share':
            g.call(0x36866, count=400000)
        elif op == 'cut':
            g.call(0x3AA60, count=200000)
        else:
            who = r.randrange(len(recs))
            kind = r.randrange(7)
            have = struct.unpack_from('>H', recs[who], 0xFC + 2 * kind)[0]
            amount = r.choice([1, r.randrange(1, 50), r.randrange(1, 5000), c[kind] & 0xFFFF]) if op == 'take' else r.randrange(0, have + 1)
            state = r.choice([1, 6, 8, 2, 4])
            g.w8(a4 - 0x29D6, state)
            g.call(0x36C86 if op == 'take' else 0x36C02, ('l', at[who]), ('w', amount), ('b', kind), count=100000)
            extra = [who, kind, amount, state]
        ops.append([op, before, c, extra, [clear_link(g.r(a, RECORD)) for a in at], coins()])

    # ---- taking and buying an item
    def item():
        it = bytearray(ITEM)
        it[0x2E] = r.randrange(0x5E)
        struct.pack_into('>H', it, 0x38, r.choice([r.randrange(500), r.randrange(65536)]))
        it[0x3A] = r.choice([0, 0, 1, 10, 200])
        struct.pack_into('>H', it, 0x3C, r.choice([0, r.randrange(400), r.randrange(65536)]))
        return it

    pick = {}

    def picker():
        key, sel = g.r32(arg(4)), g.r32(arg(8))
        if pick['left']:
            pick['left'] -= 1
            g.w8(key, ord('B'))
            g.w32(sel, pick['item'])
        else:
            g.w8(key, ord('E'))
        return 0

    g.stub_at(0x3B08C, 'picker', ret=picker)
    buys = []
    for k in range(600):
        recs, at = party()
        rec = recs[0]
        if r.random() < 0.6:
            struct.pack_into('>7H', rec, 0xFC, *[r.randrange(4000) for _ in range(7)])
            struct.pack_into('>H', rec, 0x18C, r.randrange(800))
            rec[0x150] = 0
            g.w(at[0], bytes(rec))
        heap[0] = HEAP
        g.w32(a4 - 0x2A1A, at[0])
        it = item()
        g.w(ITEMS, bytes(it))
        before = clear_link(rec)
        if k % 4 == 0:
            flag = SYN + 0x100
            g.call(0x3B25C, ('l', ITEMS), ('l', flag), count=200000)
            buys.append(['take', before, it.hex(), clear_link(g.r(at[0], RECORD)), len(chain(at[0] + 0x152))])
            continue
        c = pile()
        factor = r.choice([0, 1, 2, 4, 8, 0x20, 0x40, 0x80, 3])
        g.w16(SYN + 0x20000, factor)
        g.w32(a4 - 0x29E8, (SYN + 0x20000 - 0xFEDA) & 0xFFFFFFFF)
        pick.update(left=1, item=ITEMS)
        g.call(0x3B342, count=400000)
        buys.append(['buy', before, it.hex(), clear_link(g.r(at[0], RECORD)), len(chain(at[0] + 0x152)), factor, c, coins()])

    OUT.write_bytes(gzip.compress(json.dumps({'prop': prop.hex(), 'made': made, 'script': script, 'ops': ops, 'buys': buys},
                                             separators=(',', ':')).encode(), mtime=0))
    print(len(made), len(script), len(ops), len(buys), OUT.stat().st_size, 'bytes')
    print('bought', sum(1 for b in buys if b[0] == 'buy' and b[4]), 'of', sum(1 for b in buys if b[0] == 'buy'))




def appraising():
    """0x37926 and 0x30D1E with scripted answers; a second vector file."""
    g = Gsf()
    r = random.Random(22)
    a4 = g.a4
    heap = [HEAP]
    rolls, keys = [], []
    used = []

    def dice():
        n, sides = g.calls[-1][1], g.calls[-1][2]
        v = sum(r.randrange(1, sides + 1) for _ in range(n))
        rolls.append(v)
        return v

    def rand():
        v = r.randrange(g.calls[-1][1])
        rolls.append(v + 1)          # as one die of that many sides
        return v

    def alloc():
        out, size = g.calls[-1][1], g.calls[-1][2]
        p = heap[0]
        heap[0] += (size + 1) & ~1
        g.w(p, bytes(size))
        g.w32(out, p)
        return 0

    def menu():
        k = keys.pop(0) if keys else 'E'
        used.append(k)
        return ord(k)

    g.stub_at(g.jt(0x7EAE), 'dice', 'bb', ret=dice)
    g.stub_at(0x46FA2, 'rand', 'w', ret=rand)
    g.stub_at(0x38F5E, 'alloc', 'lw', ret=alloc)
    g.stub_at(0x35F12, 'menu', ret=menu)
    g.stub_at(0x34B96, 'yes', ret=ord('Y'))
    for off in (0x7E12, 0x7DEE, 0x7860, 0x7B84, 0x7DAC):      # 0x29AFA below is -0x7DBE
        g.stub(off, f's{off:x}')
    g.stub_at(0x39000, 'text', ret=SYN + 0x3F000)      # an empty string
    def digits():                                     # number to text: leaves an empty string
        g.w8(g.calls[-1][2], 0)
        return 0

    g.stub_at(0x39078, 'digits', 'wl', ret=digits)
    for at in (0x39286, 0x29AFA, 0x2BF46, 0x2BF02, 0x2BE1A):
        g.stub_at(at, f's{at:x}')

    def member():
        rec = bytearray(RECORD)
        struct.pack_into('>5H', rec, 0xFC, *[r.randrange(3000) for _ in range(5)])
        struct.pack_into('>2H', rec, 0x106, r.choice([0, 1, 3, 9]), r.choice([0, 1, 2, 5]))
        for at in range(0x10, 0x1E):
            rec[at] = r.randrange(3, 22)
        rec[0x13] = r.randrange(0, 101)
        rec[0x150] = r.choice([0, 3, 15, 16])
        struct.pack_into('>H', rec, 0x18C, r.choice([r.randrange(200), r.randrange(1200, 2200), r.randrange(9000)]))
        return rec

    def chain(head):
        out, p = [], g.r32(head)
        while p and len(out) < 40:
            b = g.r(p, ITEM)
            out.append((b[:0x2A] + bytes(4) + b[0x2E:]).hex())
            p = g.r32(p + 0x2A)
        return out

    def clear(rec):
        b = bytearray(rec)
        b[0x152:0x156] = bytes(4)
        return b.hex()

    stones, sales = [], []
    for _ in range(500):
        rec = member()
        g.w(RECS, bytes(rec))
        g.w32(a4 - 0x2A1A, RECS)
        g.w(a4 - 0x1A3A, bytes(28))
        heap[0] = HEAP
        rolls.clear()
        used.clear()
        keys[:] = [r.choice('GGGJJJKKSSE') for _ in range(r.randrange(1, 24))]
        before = clear(rec)
        g.call(0x37926, ('l', SYN + 0x100), count=4_000_000)
        stones.append([before, list(used), list(rolls), clear(g.r(RECS, RECORD)), chain(RECS + 0x152),
                       list(struct.unpack('>7i', g.r(a4 - 0x1A3A, 28)))])
    for _ in range(500):
        rec = member()
        it = bytearray(ITEM)
        it[0x2E] = r.choice([r.randrange(0x5E), 0x49, 0x1C])
        it[0x3A] = r.choice([0, 1, 2, 10, 40, 200])
        struct.pack_into('>H', it, 0x3C, r.choice([0, 1, r.randrange(400), r.randrange(20000), r.randrange(65536)]))
        g.w(ITEMS, bytes(it))
        struct.pack_into('>I', rec, 0x152, ITEMS)
        g.w(RECS, bytes(rec))
        g.w32(a4 - 0x2A1A, RECS)
        g.w(a4 - 0x1A3A, bytes(28))
        heap[0] = HEAP
        before = clear(rec)
        g.call(0x30D1E, ('l', ITEMS), count=4_000_000)
        sales.append([before, it.hex(), clear(g.r(RECS, RECORD)), len(chain(RECS + 0x152)),
                      list(struct.unpack('>7i', g.r(a4 - 0x1A3A, 28)))])
    path = OUT.with_name('appraise.json.gz')
    path.write_bytes(gzip.compress(json.dumps({'stones': stones, 'sales': sales}, separators=(',', ':')).encode(), mtime=0))
    print(len(stones), 'appraisals,', len(sales), 'sales;', path.stat().st_size, 'bytes;',
          'kept', sum(len(s[4]) for s in stones))


if __name__ == '__main__':
    main()
    appraising()

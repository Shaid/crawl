"""A member's inventory page (overlay unit 2d22): a click on a place, the five values and the page's drawing, on
made-up members, items, kinds and tables. Text, drawing, the hand's setter and the thing's own script are stubs that
note their arguments.

  <python with unicorn> invpage.py              -> vectors/invpage.json.gz
"""
import random
import struct

from oracle import DS, SEGS, Emu, addr, emc_args, save, vector

rnd = random.Random('lol invpage')
UNIT, KINDS, CLASS = 0x57a8 + 0x1000, 0x1000, 0x2000
FS = SEGS['fs'] * 16
LAY = 0x27b1 + 0x1000


def main():
    e = Emu()

    def note(kind):
        def f(emu, a):
            emu.drawn.append([kind, a])
            return 0
        return f

    def string(emu, a):
        return (0x5000 << 16) | a[0]

    def printed(emu, a):
        # (string offset, segment, x, y, fg, bg, flags, value)
        emu.drawn.append(['print', a[:8]])
        return 0

    def hold(emu, a):
        emu.uc.mem_write(DS * 16 + 0x8048, struct.pack('<H', a[0]))
        emu.drawn.append(['hold', a])
        return 0

    e.stub('0845:06f8', None, 1, string)
    e.stub('0845:07b3', None, 8, printed)
    e.stub('0845:01c4', None, 6, note('say'))
    e.stub('0845:0acf', None, 1, hold)
    e.stub('07bc:047f', None, 5, note('script'))
    e.stub('0a21:022b', None, 1)
    e.stub('0a21:05ce', None, 0)
    e.stub('0c59:000d', None, 4, note('icon'))
    e.stub('1fd6:000a', None, 7, note('shape'))
    e.stub('1e59:001d', None, 5, note('fill'))
    e.stub('0845:04ec', None, 2, lambda emu, a: a[0] | (a[1] << 16))
    e.stub('1f36:01e2', None, 2, lambda emu, a: 3 + emu.uc.mem_read(a[1] * 16 + a[0], 1)[0] % 20)
    for where, n in (('1dbc:0017', 0), ('1dbc:0004', 0), ('1e30:0209', 0), ('1e74:000f', 1), ('1ebc:00e7', 0),
                     ('1ebc:00fe', 0), ('0000:4b99', 0), ('2ded:002f', 0)):
        e.stub(where, None, n)
    out, lost = [], 0

    def add(name, where, args, state, ret=True):
        nonlocal lost
        e.calls = []
        v = vector(e, name, where, args, ret, **state)
        if v is None:
            lost += 1
            return
        v['d'] = e.drawn
        out.append(v)

    def member(m, state):
        r = bytearray(rnd.randrange(256) for _ in range(0x82))
        struct.pack_into('<H', r, 0, rnd.choice([1, 0x201, 0x1001, 0x181, rnd.randrange(65536) | 1]))
        r[0x0d] = rnd.randrange(3)
        struct.pack_into('<h', r, 0x0e, rnd.choice([1, -1]) * rnd.randrange(1, 10))
        struct.pack_into('<HH', r, 0x13, CLASS, SEGS['fs'])
        if rnd.random() < .5:
            r[0x17:0x27] = bytes(16)
        for i in range(8):
            if r[0x17 + 2 * i:0x19 + 2 * i] != bytes(2):
                struct.pack_into('<H', r, 0x17 + 2 * i, rnd.randrange(400))
        for o in (0x37, 0x4a, 0x4c):
            struct.pack_into('<H', r, o, rnd.randrange(300))
        for o in (0x46, 0x48):
            struct.pack_into('<H', r, o, rnd.randrange(64, 600))
        for i in range(11):
            struct.pack_into('<H', r, 0x50 + 2 * i, rnd.choice([0, 0, rnd.randrange(1, 30)]))
        for i in range(3):
            r[0x66 + i] = rnd.randrange(1, 9)
            r[0x69 + i] = rnd.randrange(4)
            struct.pack_into('<i', r, 0x6c + 4 * i, rnd.randrange(200000))
        e.poke('fs', 0x362d + 0x82 * m, r)

    def world():
        e.reset()
        e.drawn = []
        m = rnd.randrange(4)
        e.poke('ds', 0x7fe3, [m])
        e.poke16('ds', 0x3649, rnd.choice([0, 2]))
        member(m, {})
        e.poke('fs', CLASS, struct.pack('<10H', *[rnd.randrange(30, 500) for _ in range(10)]))
        # thresholds of the levels, ascending, small and large
        t, total = [0], 0
        for _ in range(12):
            total += rnd.choice([rnd.randrange(1, 900), rnd.randrange(20000, 90000)])
            t.append(total)
        e.poke('fs', 0, struct.pack('<13i', *t))
        # made-up places of the eleven slots, three layouts
        layout = struct.pack('<5H', 0, 1, 2, 0, 1)
        e.uc.mem_write(LAY * 16 + 0x160, layout)
        places = bytes(rnd.choice([rnd.randrange(0, 90), 255 if rnd.random() < .1 else rnd.randrange(90)]) for _ in range(66))
        e.uc.mem_write(LAY * 16 + 0x16a, places)
        state = {'lay': (layout + places).hex()}
        tables = {0xc21: [rnd.randrange(1, 7) for _ in range(10)], 0xc2b: [rnd.randrange(40, 60) for _ in range(11)]}
        for at, b in tables.items():
            e.poke('ds', at, b)
        e.poke('ds', 0xc36, struct.pack('<11H', *[0x4100 + rnd.randrange(60) for _ in range(11)]))
        e.poke('ds', 0xc4d, struct.pack('<8H', 0x80, rnd.randrange(30), 0x1000, rnd.randrange(30), 0x100,
                                        rnd.randrange(30), 0, 0))
        for i in range(60):
            e.poke('fs', 0xa6 + 4 * (i + 0), struct.pack('<HH', 0x4000 + i, SEGS['buf']))
        for i in range(60):
            e.uc.mem_write(SEGS['buf'] * 16 + 0x4000 + i, bytes([i * 7 % 256]))
        return m, state

    for _ in range(120):
        m, state = world()
        add('value', (UNIT, 0), [m, rnd.randrange(5)], state)
    for _ in range(60):
        m, state = world()
        add('page', (UNIT, 0x3cd), [m], state, ret=False)
    for _ in range(300):
        m, state = world()
        kind = rnd.randrange(8)
        k = bytearray(rnd.randrange(256) for _ in range(13))
        struct.pack_into('<H', k, 5, rnd.choice([0, 1 << rnd.randrange(11), rnd.randrange(2048)]))
        e.poke('buf', KINDS + 13 * kind, k)
        e.poke('ds', 0x7fb2, struct.pack('<HH', KINDS, SEGS['buf']))
        held = rnd.choice([0, 50])
        e.poke16('ds', 0x8048, held)
        e.poke16('fs', 0x1cfd + 16 * 50 + 0x0c, kind)
        for i in range(1, 30):
            e.poke16('fs', 0x1cfd + 16 * i + 0x0c, rnd.randrange(8))
        slot = rnd.randrange(11)
        if held and rnd.random() < .6:
            struct.pack_into('<H', k, 5, k[5] | k[6] << 8 | (1 << slot))
            e.poke('buf', KINDS + 13 * kind, k)
        e.poke16('buf', 0x38, slot)
        # the near routines that only draw or count are stubbed for a click
        for o, n in ((0x862, 1), (0xef, 1), (0x237, 1)):
            e.stub((UNIT, o), None, n)
        add('click', (UNIT, 0xa4d), [0, SEGS['buf']], dict(state, slot=slot))
        for o in (0x862, 0xef, 0x237):
            a = UNIT * 16 + o
            e.uc.hook_del(e.hooks.pop(a))
            del e.stubs[a]
    # 07bc:047f: the interpreter's three routines and the mask's byte swap are stubs
    a = addr('07bc:047f')[0] * 16 + addr('07bc:047f')[1]
    e.uc.hook_del(e.hooks.pop(a))
    del e.stubs[a]
    for _ in range(200):
        m, state = world()
        kind = rnd.randrange(8)
        k = bytearray(rnd.randrange(256) for _ in range(13))
        k[7] = rnd.choice([255, rnd.randrange(40), rnd.randrange(40)])
        e.poke('buf', KINDS + 13 * kind, k)
        e.poke('ds', 0x7fb2, struct.pack('<HH', KINDS, SEGS['buf']))
        item = rnd.choice([0, 7, 7, 7])
        e.poke16('fs', 0x1cfd + 16 * 7 + 0x0c, kind)
        flags, mask, steps = rnd.choice([0x80, 0x100, 0x400, 1]), rnd.randrange(65536), rnd.randrange(1, 4)
        ran = [0]

        def start(emu, a):
            emu.drawn.append(['start', [a[2]]])
            emu.uc.mem_write(a[1] * 16 + a[0], struct.pack('<HH', 0x502, SEGS['buf']))

        def step(emu, a):
            vars_ = list(struct.unpack('<5H', emu.uc.mem_read(a[1] * 16 + a[0] + 0x0e, 10)))
            emu.drawn.append(['step', vars_])
            ran[0] += 1
            return 0 if ran[0] >= steps else 1

        e.stub('0f28:032c', None, 4)
        e.stub('0f28:035f', None, 3, start)
        e.stub('0f28:04a0', None, 2, step)
        e.stub('2315:0018', None, 1, lambda emu, a: mask)
        add('script', '07bc:047f', [rnd.randrange(65536), item, flags, rnd.randrange(65536), rnd.randrange(65536)],
            dict(state, mask=mask, steps=steps), ret=False)
    # script functions 19 and 20: the arguments lie on the script's stack
    e.stub('0a21:06fd', 'vital', 4)
    for n in range(600):
        m, state = world()
        setting = n >= 300
        field, i = (n % 17), rnd.randrange(3)
        if field == 10:
            i = rnd.randrange(11)
        if field == 13 and rnd.random() < .3:
            i = 0x80
        args = [m, field, i] + ([rnd.randrange(65536)] if setting else [])
        emc_args(e, args)
        add('set' if setting else 'get', '0fbe:079e' if setting else '0fbe:0677', [0, SEGS['buf']],
            dict(state, sa=args), ret=not setting)
    save('invpage', out, lost)


main()

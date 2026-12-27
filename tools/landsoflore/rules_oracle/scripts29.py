"""Script functions of the later levels (29, 50, 51, 57, 58, 96, 101, 107, 131, 132, 134, 136, 137, 140, 141, 151, 153,
157, 160, 163, 165, 166, 168, 174, 175, 183, 186, the turning numbers of 4) and the monsters' breath (attack code 4,
`2da0:002a`), on made-up state. Drawing and sound are stood in for; what a function does to other ported routines is
recorded as a call.

  <python with unicorn> scripts29.py    -> vectors/scripts29.json.gz
"""
import random

from capstone import Cs, CS_ARCH_X86, CS_MODE_16

from oracle import BUF, SEGS, X, Emu, addr, save

rnd = random.Random('lol later levels')
RECORD, MEMBERS, MONSTERS, ITEMS, ROW, HAND, BLOCKS = 0x82, 0x362d, 0x15fa, 0x1cfd, 0x7fe6, 0x8048, 0x8203
FN = {29: '0fbe:319d', 50: '0fbe:0fe7', 51: '0fbe:313b', 57: '0fbe:11cb', 58: '0fbe:11db', 96: '0fbe:1a93',
      101: '0fbe:334b', 107: '2d2c:00c5', 131: '0fbe:2725', 132: '0fbe:2798', 134: '0fbe:28b5', 136: '0fbe:2922',
      137: '0fbe:29f0', 140: '2d5f:009d', 141: '2d5f:00a2', 151: '0fbe:2a97', 153: '0fbe:2ba4', 157: '0fbe:2c12',
      160: '0fbe:2cf4', 163: '0fbe:2e01', 165: '0fbe:2e3f', 166: '0fbe:2e7d', 168: '0fbe:2ec1', 174: '2d7d:0025',
      175: '2d5f:00d4', 183: '0fbe:3218', 186: '2d5f:0138', 4: '0fbe:0168'}
FRAME = 0x100       # where the script state stands in the scratch segment
CASES = 60


def s16(v):
    return v - 0x10000 if v & 0x8000 else v


def setup(e, k):
    calls, pokes = [], []

    def poke(seg, ofs, data):
        data = bytes(v & 255 for v in data)
        pokes.append([seg, ofs, list(data)])
        e.uc.mem_write(SEGS[seg] * 16 + ofs, data)

    def word(seg, ofs, v):
        poke(seg, ofs, [v, v >> 8])

    def stub(where, nargs, name=None, result=0, effect=None):
        def run(emu, a):
            if name:
                calls.append([name, list(a)])
            if effect:
                effect(a)
            return result
        e.stub(where, None, nargs, run)

    def near(of, ofs, nargs=0):
        """a routine of the same unit, called with `push cs`: stubbed like a far one"""
        s, _ = addr(of)
        e.stub((s, ofs), None, nargs, lambda emu, a: 0)

    def members(absent=0.25, champion=False):
        for m in range(4):
            at = MEMBERS + RECORD * m
            word('fs', at, 0 if rnd.random() < absent else rnd.choice([1, 1, 9, 0x11]))
            word('fs', at + 0x0e, rnd.choice([0xfff7, 0xffff, 0xfff8, 0xfffb]) if champion or rnd.random() < 0.5 else rnd.randrange(8))

    def items(n=16):
        for i in range(1, n):
            word('fs', ITEMS + 16 * i, 0)
            word('fs', ITEMS + 16 * i + 0x0c, rnd.randrange(1, 7))
            word('fs', ITEMS + 16 * i + 7, rnd.choice([0x80, 0x140, 0x1c0, 0x40]))
            word('fs', ITEMS + 16 * i + 9, rnd.choice([0x80, 0x140, 0x1c0, 0x40]))

    def holdings(odds=0.1):
        for i in range(48):
            word('ds', ROW + 2 * i, rnd.randrange(1, 16) if rnd.random() < odds else 0)
        for m in range(4):
            for slot in range(11):
                word('fs', MEMBERS + RECORD * m + 0x50 + 2 * slot, rnd.randrange(1, 16) if rnd.random() < odds else 0)

    drawing = ('1ebc:00e7', '1ebc:00fe', '2279:025b', '1ef2:0075', '1e74:000f', '1e59:001d', '1dbc:0004', '0000:3d12')

    def quiet(*more):
        for where in drawing + more:
            stub(where, 0)

    if k == 29:
        members(champion=rnd.random() < 0.7)
        stub('067a:0401', 2, 'sound')
        return [], calls, pokes
    if k == 174:
        members(champion=rnd.random() < 0.7)
        stub('067a:0401', 2, 'sound')
        quiet('0845:15d9')
        stub('2d28:0034', 4, 'shake')
        s, _ = addr(FN[k])
        e.stub((s, 0), None, 1, lambda emu, a: 0)
        return [rnd.choice([0, 1, 1, 2])], calls, pokes
    if k == 50:
        members()
        items()
        holdings(0.15)
        word('ds', 0x7fb2, 0x2000)
        word('ds', 0x7fb4, BUF)
        for kind in range(1, 7):
            poke('buf', 0x2000 + 13 * kind + 7, [rnd.choice([0, 1, 2, 3, 4, 0xff])])
        return [], calls, pokes
    if k == 51:
        b = rnd.randrange(1024)
        poke('ds', BLOCKS + 10 * b + 9, [rnd.randrange(256)])
        return [b, rnd.choice([0, 1, 5])], calls, pokes
    if k in (57, 58, 166):
        quiet('0845:1430')
        if k == 57:
            s, _ = addr('0845:03d4')
            e.stub((s, 0x1430), None, 2, lambda emu, a: 0)
        word('ds', 0x20d5, rnd.choice([0, 1, 2, 3]))
        word('ds', 0xadea, 0x3000)
        word('ds', 0xadec, BUF)
        word('ds', 0x4edc, 0x4000)
        word('ds', 0x4ede, BUF)
        return [], calls, pokes
    if k == 96:
        word('ds', 0x7fd0, rnd.randrange(1024))
        stub('067a:02f5', 2, 'soundAt')
        return [rnd.randrange(200), rnd.choice([0xffff, rnd.randrange(1024)])], calls, pokes
    if k == 101:
        stub('0845:155d', 1, 'crush')
        return [rnd.randrange(1024)], calls, pokes
    if k == 107:
        poke('ds', 0x81dc, [rnd.choice([0, 1, 3, 0x80, 0xff])])
        stub('0845:035b', 4)
        return [rnd.randrange(8), rnd.choice([0, 1])], calls, pokes
    if k == 131:
        for i in range(30):
            poke('fs', MONSTERS + 0x2e * i + 0x20, [rnd.choice([0, 1, 2, 3, 4, 15, 16, 17])])
            poke('fs', MONSTERS + 0x2e * i + 0x14, [rnd.choice([0, 1, 13, 13, 14, 16])])
        tags = [rnd.randrange(5) for _ in range(rnd.randrange(0, 4))]
        if rnd.random() < 0.15:
            tags += [rnd.choice([15, 16, 17])]
        return [*tags, 0xffff], calls, pokes
    if k == 132:
        n = rnd.randrange(1, 6)
        stub('130a:0360', 3, 'wall')
        return [rnd.randrange(1024), rnd.randrange(4), rnd.choice([rnd.randrange(20), 0xffff]), n,
                *[rnd.randrange(256) for _ in range(n)]], calls, pokes
    if k == 134:
        word('ds', 0x4be0, rnd.randrange(100))
        return [rnd.randrange(100)], calls, pokes
    if k == 136:
        # (the program looks the next one up in the block table by the thing's number; both lists are made up)
        b = rnd.randrange(100, 1000)
        items(10)
        word('ds', BLOCKS + 10 * b + 4, rnd.choice([0, rnd.randrange(1, 10), rnd.randrange(1, 10), 0x8000 | 3]))
        for i in range(0, 12):
            word('ds', BLOCKS + 10 * i + 4, rnd.choice([0, 0, rnd.randrange(i + 1, 12) if i < 11 else 0]))
        cursor = rnd.choice([0xffff, 0, rnd.randrange(1, 10)])
        word('ds', 0x2794, cursor)
        x = rnd.choice([0xffff, 0x80, 0x40, 0x1c0])
        return [b, x, rnd.choice([0xffff, 0x80, 0x40]), 1 if cursor == 0 else rnd.choice([0, 1])], calls, pokes
    if k == 137:
        stub('07bc:0367', 2, 'unlink')
        return [rnd.randrange(1, 399), rnd.randrange(1024)], calls, pokes
    if k in (140, 141):
        def party(emu, a):
            return size
        size = rnd.randrange(1, 5)
        e.stub('2d74:0025', None, 0, party)
        poke('ds', 0x81fe, [rnd.choice([0, 0, 1])])
        poke('fs', 0x45, [rnd.choice([0, 1, 2])])
        poke('fs', 0x46, [rnd.choice([0, 1, 1])])
        word('ds', 0x7fd6, rnd.choice([0, 1, 2, 3, 0x102]))
        poke('ds', 0x384c, [0xff] * 4)
        word('ds', 0x4bf8, 0xffff)
        for m in range(4):
            word('fs', 0x3625 + 2 * m, 40 * m)
        quiet('0bbc:070e', '1f6a:0002', '203b:0007', '2096:014b', '2096:0000', '0845:0008', '0845:00ac', '0845:144e', '0845:114d',
              '1e9a:000b', '14b3:01fa', '14b3:0122', '215f:0003', '215f:001d', '0845:04ec', '0845:0631', '0845:1605',
              '1fd6:000a', '0845:0d5e', '0845:15d9')
        for ofs in (0x1aa1, 0x605):
            s, _ = addr('2d5f:009d')
            e.stub((s, ofs), None, 1, lambda emu, a: 0)
        s, _ = addr('130a:0784')
        e.stub((s, 0x605), None, 0, lambda emu, a: 0)
        return ([rnd.choice([0, 1, 2, 3]), rnd.randrange(0, 4)] if k == 140 else [rnd.choice([0, 1])]), calls, pokes
    if k == 151:
        b = rnd.randrange(1024)
        chain = rnd.sample(range(20), rnd.randrange(0, 4))
        ids = [0x8000 | i for i in chain] + [rnd.choice([0, 5])]
        word('ds', BLOCKS + 10 * b + 4, ids[0])
        for i, at in enumerate(chain):
            word('fs', MONSTERS + 0x2e * at, ids[i + 1])
        return [b, rnd.choice([0xffff, chain[-1] if chain else 3, rnd.randrange(20)])], calls, pokes
    if k == 153:
        return [rnd.randrange(256), rnd.randrange(256), rnd.randrange(4), rnd.choice([0, 1])], calls, pokes
    if k == 157:
        members(0.5)
        word('ds', 0x2796, rnd.choice([0, 1, 2, 3, 4]))
        return [rnd.choice([0, 1])], calls, pokes
    if k == 160:
        items()
        holdings(rnd.choice([0.02, 0.1]))
        members(0.3)
        stub('0c59:0377', 0, 'row')
        return [rnd.randrange(1, 7)], calls, pokes
    if k == 163:
        n = rnd.randrange(4)
        poke('ds', 0x4ef4 + 0xb5 * n, [rnd.choice([0, 1, 7, 0x80, 0xff])])
        return [n], calls, pokes
    if k == 165:
        members(0.3)
        items()
        holdings(rnd.choice([0.02, 0.1]))
        return [rnd.choice([0, 1]), rnd.choice([0xffff, 0xffff, 0, 1, 3]), rnd.randrange(1, 7)], calls, pokes
    if k == 168:
        poke('ds', 0x7fe3, [rnd.choice([0, 1, 2, 3, 0xff])])
        return [], calls, pokes
    if k == 175:
        m, skill = rnd.randrange(4), rnd.randrange(3)
        level = rnd.randrange(1, 8)
        at = MEMBERS + RECORD * m
        poke('fs', at + 0x66 + skill, [level])
        for i in range(1, 12):
            v = 100 * i * i + rnd.randrange(50)
            poke('fs', 4 * i, v.to_bytes(4, 'little'))
        poke('fs', at + 0x6c + 4 * skill, rnd.randrange(0, 100 * level * level).to_bytes(4, 'little'))
        gained = rnd.choice([0, 1, 1, 2])

        def grown(a):
            poke('fs', at + 0x66 + skill, [level + gained])
        stub('070c:00cf', 4, 'experience', effect=grown)
        return [m, skill], calls, pokes
    if k == 183:
        for d in range(4):
            word('ds', 0x2236 + 2 * d, [0xffe0, 1, 32, 0xffff][d])
        return [rnd.randrange(1024), rnd.randrange(4)], calls, pokes
    if k == 186:
        word('ds', 0x806a, rnd.randrange(0x10000))
        word('ds', HAND, 0)
        for ofs in (0x04ec, 0x0631):
            s, _ = addr('0845:09f1')
            e.stub((s, ofs), None, 0, lambda emu, a: 0)
        quiet('1e9f:0002', '0845:0c08')
        word('ds', 0x7fb2, 0x2000)
        word('ds', 0x7fb4, BUF)
        return [rnd.choice([0, 1, 2])], calls, pokes
    # 4, the numbers from 10: turn until facing that way
    word('ds', 0x7fdf, rnd.randrange(4))
    for i, a in enumerate(['09aa:02bb', '09aa:033f']):
        stub(a, 2, ['left', 'right'][i])
    return [rnd.randrange(10, 14)], calls, pokes


def breath(e):
    calls, pokes = [], []

    def poke(seg, ofs, data):
        data = bytes(v & 255 for v in data)
        pokes.append([seg, ofs, list(data)])
        e.uc.mem_write(SEGS[seg] * 16 + ofs, data)

    def word(seg, ofs, v):
        poke(seg, ofs, [v, v >> 8])

    for m in range(8):
        word('fs', MEMBERS + RECORD * m, rnd.choice([0, 1, 1, 9]) if m < 4 else rnd.choice([0, 0, 1]))
    die, level = rnd.randrange(1, 5), rnd.choice([19, 21])
    poke('ds', 0x7fe5, [level])
    word('ds', 0x151e, 1)
    word('ds', 0x7fd0, rnd.randrange(64, 960))
    word('ds', 0x7fdf, rnd.randrange(4))
    for d in range(4):
        word('ds', 0x2236 + 2 * d, [0xffe0, 1, 32, 0xffff][d])
    for r in range(4):
        word('fs', 0x36a2 + 6 * r, 0)
        word('fs', 0x36a2 + 6 * r + 2, 2)
        word('fs', 0x36a2 + 6 * r + 4, 1)
    poke('ds', 0x384c, [0xff] * 4)
    poke('buf', 0x5000, [0] * 16)
    word('buf', 0x5002, 3)
    e.stub('070c:07f5', None, 5, lambda emu, a: calls.append(['hurt', list(a)]) or 0)
    e.stub('0845:0636', None, 2, lambda emu, a: calls.append(['roll', list(a)]) or die)
    e.stub('067a:0401', None, 2, lambda emu, a: calls.append(['sound', [a[0]]]) or 0)
    for where in ('1e74:000f', '1ebc:00e7', '1ebc:00fe', '1ebc:0111', '1ebc:01ec', '2279:025b', '215f:001d', '215f:0003',
                  '1dbc:0004', '2dfd:0025', '2dfd:002a'):
        e.stub(where, None, 0, lambda emu, a: 0)
    e.stub('2dfd:0020', None, 0, lambda emu, a: (BUF << 16) | 0x5000)
    e.stub('2ce1:007f', None, 0, lambda emu, a: 0)
    return die, calls, pokes


def watched(e, k):
    """the bytes a case is about, read back after the run"""
    at = {51: [('ds', BLOCKS + 10 * e.args[0] + 9, 1)] if k == 51 else [], 57: [('ds', 0x20d5, 2)], 58: [('ds', 0x20d5, 2)],
          166: [('ds', 0x20d5, 2)], 107: [('ds', 0x81dc, 1)], 134: [('ds', 0x4be0, 2)], 136: [('ds', 0x2794, 2)],
          140: [('ds', 0x7fd6, 2), ('fs', 0x45, 2)], 141: [('ds', 0x7fd6, 2), ('fs', 0x45, 2)], 157: [('ds', 0x2796, 2)],
          163: [('ds', 0x4ef4 + 0xb5 * e.args[0], 1)] if k == 163 else [], 186: [('ds', 0x806a, 2)],
          160: [('ds', ROW, 96)] + [('fs', MEMBERS + RECORD * m + 0x50, 22) for m in range(4)]}.get(k, [])
    return [[seg, o, list(e.uc.mem_read(SEGS[seg] * 16 + o, n))] for seg, o, n in at]


def main():
    e = Emu()
    out, lost = [], {}
    for k in FN:
        for _ in range(CASES):
            e.reset()
            e.unstub()
            args, calls, pokes = setup(e, k)
            e.args = args
            e.uc.mem_write(BUF * 16 + FRAME, bytes(0x100))
            e.uc.mem_write(BUF * 16 + FRAME + 0x0c, bytes([2, 0]))
            for i, v in enumerate(args):
                e.uc.mem_write(BUF * 16 + FRAME + 0x2c + 4 + 2 * i, bytes([v & 255, v >> 8 & 255]))
            r = e.run(FN[k], [FRAME, BUF])
            if r is None:
                lost[k] = lost.get(k, 0) + 1
                continue
            out.append(dict(fn=k, args=args, pokes=pokes, calls=calls, r=r, after=watched(e, k)))
    for _ in range(CASES * 2):
        e.reset()
        e.unstub()
        die, calls, pokes = breath(e)
        r = e.run('2da0:002a', [])
        if r is None:
            lost['breath'] = lost.get('breath', 0) + 1
            continue
        out.append(dict(fn='breath', args=[], pokes=pokes, calls=calls, die=die, r=0, after=[]))
    print('without verdict', lost)
    save('scripts29', out, sum(lost.values()))


if __name__ == '__main__':
    main()

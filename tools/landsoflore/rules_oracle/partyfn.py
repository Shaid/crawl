"""Script functions about the party, the pack and a wall (4, 76, 90, 103, 104, 110, 133) on made-up state.

  <python with unicorn> partyfn.py    -> vectors/partyfn.json.gz
"""
import random

from oracle import BUF, SEGS, X, Emu, save

rnd = random.Random('lol party functions')
RECORD, MEMBERS, MONSTERS, ITEMS, DIR, ROW, HAND = 0x82, 0x362d, 0x15fa, 0x1cfd, 0x7fdf, 0x7fe6, 0x8048
FN = {4: '0fbe:0168', 76: '0fbe:1870', 90: '0fbe:0110', 103: '0fbe:1e6c', 104: '0fbe:1f05', 110: '0fbe:1f4e', 133: '0fbe:27f6'}
MOVES = ['09aa:0197', '09aa:01e4', '09aa:0219', '09aa:026a', '09aa:02bb', '09aa:033f']


def setup(e, k, extra):
    calls, pokes = [], []

    def poke(seg, ofs, data):
        pokes.append([seg, ofs, list(data)])
        e.poke(seg, ofs, data)

    def word(seg, ofs, v):
        poke(seg, ofs, [v & 255, v >> 8 & 255])

    if k == 4:
        n = rnd.choice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
        word('ds', DIR, rnd.randrange(4))
        for i, a in enumerate(MOVES):
            e.stub(a, None, 2, lambda emu, args, i=i: calls.append(i) or 0)
        return [n], calls, pokes
    if k == 76:
        args = [rnd.randrange(1, 285), rnd.randrange(3), rnd.randrange(3)]
        item, fits = rnd.randrange(1, 399), rnd.randrange(2)
        e.stub('07bc:012d', None, 3, lambda emu, a: calls.append(['make', *a]) or item)
        e.stub('0c59:03a8', None, 1, lambda emu, a: calls.append(['pack', a[0]]) or fits)
        e.stub('07bc:044c', None, 1, lambda emu, a: calls.append(['delete', a[0]]) or 0)
        return args, calls, pokes
    if k == 90:
        b, side = rnd.randrange(1024), rnd.randrange(8)
        wall = rnd.randrange(256)
        poke('ds', 0x8203 + 10 * b + (side & 3), [wall])
        poke('ds', (0x531e + (wall - 256 if wall > 127 else wall)) & 0xffff, [rnd.randrange(256)])
        return [b, side], calls, pokes
    if k == 104:
        for i in range(30):
            word('fs', MONSTERS + 0x2e * i + 0x1d, rnd.choice([0, 0, 1, 40, 0xffff, 0x8000]))
            poke('fs', MONSTERS + 0x2e * i + 0x14, [rnd.choice([0, 1, 13, 13, 14])])
        return [], calls, pokes
    size = rnd.randrange(1, 5)
    for m in range(4):
        word('fs', MEMBERS + RECORD * m, rnd.choice([0, 1, 1, 9, 8, 2, 0x11]))
    if k == 103:
        skill, bonus, die = rnd.randrange(3), rnd.choice([0, 0, 10, 50, -30 & 0xffff]), rnd.randrange(1, 101)
        for m in range(4):
            poke('fs', MEMBERS + RECORD * m + 0x66 + skill, [rnd.choice([0, 1, 2, 3, 5, 9, 0xfe])])
            poke('fs', MEMBERS + RECORD * m + 0x69 + skill, [rnd.choice([0, 0, 1, 0xff])])
        extra.update(size=size, die=die)
        e.stub('2d74:0025', None, 0, lambda emu, a: size)
        e.stub('0845:0636', None, 2, lambda emu, a: calls.append(['roll', *a]) or die)
        return [skill, bonus], calls, pokes
    if k == 110:
        for m in range(4):
            word('fs', MEMBERS + RECORD * m + 0x0e, rnd.randrange(1, 6))
        return [rnd.randrange(1, 6)], calls, pokes
    # 133: a kind in the row, in the hand, or on a member
    kind, want = rnd.randrange(1, 6), rnd.randrange(1, 6)
    for i in range(1, 16):
        word('fs', ITEMS + 16 * i + 0x0c, rnd.randrange(1, 9))
    for i in range(48):
        word('ds', ROW + 2 * i, rnd.randrange(1, 16) if rnd.random() < 0.04 else 0)
    word('ds', HAND, rnd.choice([0, 0, rnd.randrange(1, 16)]))
    for m in range(4):
        for slot in range(11):
            word('fs', MEMBERS + RECORD * m + 0x50 + 2 * slot, rnd.randrange(1, 16) if rnd.random() < 0.06 else 0)
    return [rnd.choice([0xffff, 0, 1, 2, 3]), kind if rnd.random() < 0.5 else want, rnd.choice([0, 0, 1])], calls, pokes


def main():
    e = Emu()
    out, lost = [], 0
    for k in FN:
        for _ in range(40 if k in (76, 90, 104, 110) else 80):
            e.reset()
            e.unstub()
            extra = {}
            args, calls, pokes = setup(e, k, extra)
            e.uc.mem_write(BUF * 16 + 0x100, bytes(0x80))
            e.uc.mem_write(BUF * 16 + 0x100 + 0x0c, bytes([2, 0]))
            for i, v in enumerate(args):
                e.uc.mem_write(BUF * 16 + 0x100 + 0x2c + 4 + 2 * i, bytes([v & 255, v >> 8 & 255]))
            r = e.run(FN[k], [0x100, BUF])
            if r is None:
                lost += 1
                continue
            out.append(dict(fn=k, args=args, pokes=pokes, calls=calls, r=r, **extra))
    save('partyfn', out, lost)


if __name__ == '__main__':
    main()

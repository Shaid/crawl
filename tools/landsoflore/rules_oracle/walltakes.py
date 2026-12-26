"""The click type that takes the thing in the hand (`13e8:0261`): the hit test and the calls it makes (the thing put
down, the hand emptied), on made-up state.

  <python with unicorn> walltakes.py    -> vectors/walltakes.json.gz
"""
import random

from oracle import BUF, DS, SEGS, X, Emu, addr, save

rnd = random.Random('lol wall takes')
BLOCKS, HAND, DIR, SHAPE = 0x8203, 0x8048, 0x7fdf, 0x536e


def main():
    e = Emu()
    out, lost = [], 0
    for k in range(120):
        e.reset()
        e.unstub()
        calls = []
        b, side, d = rnd.randrange(1024), rnd.randrange(4), rnd.randrange(4)
        wall, shape = rnd.randrange(1, 40), rnd.choice([0, 1, 5])
        hand, hit = rnd.choice([0, 3, 9, 200]), rnd.randrange(2)
        e.poke('ds', BLOCKS + 10 * b + side, [wall])
        e.poke('ds', SHAPE + wall, [shape])
        e.poke16('ds', HAND, hand)
        e.poke16('ds', DIR, d)
        e.stub((0x13e8 + X.load, 5), None, 1, lambda emu, a: calls.append(['hit', a[0]]) or hit)
        e.stub('07bc:0272', None, 5, lambda emu, a: calls.append(['drop', *a]))
        e.stub('0845:0acf', None, 1, lambda emu, a: calls.append(['hand', a[0]]))
        r = e.run((0x13e8 + X.load, 0x261), [b, side])
        if r is None:
            lost += 1
            continue
        out.append(dict(b=b, side=side, dir=d, wall=wall, shape=shape, hand=hand, hit=hit, r=r, calls=calls))
    save('walltakes', out, lost)
    locks(e)


def locks(e):
    """script functions 179 and 180 (`2d5f:00e3`, `00e8`) on made-up members"""
    out, lost = [], 0
    for k in range(80):
        e.reset()
        e.unstub()
        e.stub('09aa:0007', None, 2)
        e.stub('0a21:022b', None, 1)
        held = rnd.choice([0, 0, 0, 1, 2])
        e.poke('fs', 0x45, [held])
        e.poke('fs', 0x48, [rnd.randrange(3)])
        members = [rnd.choice([0, 1, 1, 0x2001, 0x2000, rnd.getrandbits(16)]) for _ in range(4)]
        for m, f in enumerate(members):
            e.poke16('fs', 0x362d + 0x82 * m, f)
        free, arg = rnd.random() < 0.4, rnd.choice([0, 1, 2, 3])
        # the script's stack: its index at +0x0c, the words from +0x2c
        e.uc.mem_write(BUF * 16 + 0x100, bytes(0x80))
        e.uc.mem_write(BUF * 16 + 0x100 + 0x0c, bytes([2, 0]))
        e.uc.mem_write(BUF * 16 + 0x100 + 0x2c + 4, bytes([arg, 0]))
        r = e.run('2d5f:00e8' if free else '2d5f:00e3', [0x100, BUF])
        if r is None:
            lost += 1
            continue
        flags = [e.w(SEGS['fs'] * 16 + 0x362d + 0x82 * m) for m in range(4)]
        out.append(dict(held=held, was=e.inputs[1][2], members=members, arg=None if free else arg, r=r, lock=e.uc.mem_read(SEGS['fs'] * 16 + 0x48, 1)[0], flags=flags))
    save('locks', out, lost)


if __name__ == '__main__':
    main()

"""The purse (`2d0e:01e7` receive, `2d0e:0291` pay), the price list (`0fbe:3457`), "is the row full" (`0fbe:22dc`) and
the exchange of a row place with the hand (`0c59:0410`), on made-up state. Sound, waiting, the panel's drawing and the
hand's setter are stubs that note their arguments.

  <python with unicorn> money.py              -> vectors/money.json.gz
"""
import random
import struct

from oracle import BUF, DS, X, Emu, emc_args, save, vector

rnd = random.Random('lol money')
MONEY, PILES, ROW, HAND, ITEMS = 0x81e0, 0x9bc, 0x7fe6, 0x8048, 0x1cfd


def main():
    e = Emu()
    money_unit = X.resolve(0x2d0e + X.load, 0x2f)[0]
    e.stub('067a:0401', None, 2)
    e.stub('0845:0bb6', None, 1)
    e.stub((money_unit, 0), None, 1)

    def take(emu, a):
        emu.uc.mem_write(DS * 16 + HAND, struct.pack('<H', a[0]))
        return 0

    e.stub('0845:0acf', 'hand', 1, take)
    e.stub('0c59:0377', None, 0)
    out, lost = [], 0

    def add(v):
        nonlocal lost
        if v is None:
            lost += 1
        else:
            out.append(v)

    def purse():
        e.reset()
        have = rnd.choice([rnd.randrange(60), rnd.randrange(40, 90), rnd.randrange(3000), 0, 59, 60])
        e.poke16('ds', MONEY, have)
        e.poke('ds', PILES, [rnd.randrange(20) for _ in range(6)])

    for _ in range(150):
        purse()
        add(vector(e, 'receive', '2d0e:002f', [rnd.choice([0, 1, rnd.randrange(80), rnd.randrange(900)]), 1],
                   ret_used=False))
        purse()
        add(vector(e, 'pay', '2d0e:0034', [rnd.choice([0, 1, rnd.randrange(80), rnd.randrange(900), 4000]), 1],
                   ret_used=False))
    for _ in range(60):
        e.reset()
        n = rnd.choice([-1, 1]) * rnd.choice([rnd.randrange(60), rnd.randrange(3000), rnd.randrange(140), 0])
        emc_args(e, [n & 0xffff])
        add(vector(e, 'price', '0fbe:3457', [0, BUF]))
    for _ in range(40):
        e.reset()
        row = [rnd.randrange(1, 400) for _ in range(48)]
        if rnd.random() < .6:
            row[rnd.randrange(48)] = 0
        e.poke('ds', ROW, struct.pack('<48H', *row))
        add(vector(e, 'full', '0fbe:22dc', []))
    for _ in range(60):
        e.reset()
        row = [rnd.choice([0, rnd.randrange(1, 30)]) for _ in range(48)]
        e.poke('ds', ROW, struct.pack('<48H', *row))
        e.poke16('ds', HAND, rnd.choice([0, rnd.randrange(30, 40)]))
        kinds = {i: rnd.randrange(12) for i in set(row) if i}
        for i, k in kinds.items():
            e.poke16('fs', ITEMS + 16 * i + 0x0c, k)
        add(vector(e, 'swap', '0c59:0410', [rnd.randrange(14), rnd.choice([0, 1])]))
    save('money', out, lost)


main()

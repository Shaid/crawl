"""The animation slots' frame runs against the program: start (script function 36), stop (42) and the upkeep
(`130a:028a`, function 95), on made-up slots and entries. Drawing is stood in.

  <python with unicorn> slots.py      -> vectors/slots.json.gz
"""
import random
import struct

from oracle import Emu, emc_args, native_addr, save

rnd = random.Random('lol animation slots')
SLOTS, SIZE = 0x4ee0, 0xb5


def signed_word():
    return rnd.choice([0, 1, 2, 3, 4, 5, 9, 126, 127])


def made_entry():
    first, last = signed_word(), signed_word()
    nxt = rnd.choice([0xffff, 0xffff, rnd.randrange(6)])
    return [first, last, rnd.choice([0, 0, 1, 3, 0xffff]), nxt, rnd.choice([0, 1, 30, 0xfffe]), rnd.choice([0, 1]),
            rnd.choice([0xffff, 0xffff, rnd.randrange(200)]), rnd.choice([first, last, first + 1, rnd.randrange(8)])]


def main():
    e = Emu()
    out, lost = [], 0
    for n in range(900):
        e.reset()
        e.unstub()
        for where, name, nargs in (('2cef:0025', 'a', 2), ('2cef:0020', 'b', 2), ('1ebc:0111', 'c', 4),
                                   ('2dfd:002a', 'd', 7), ('1ebc:01ec', 'e', 0)):
            e.stub(where, name, nargs, lambda emu, a: 0)
        e.stub('067a:0401', 'sound', 2, lambda emu, a: 0)
        op = ('upkeep', 'upkeep', 'upkeep', 36, 42)[n % 5]
        clock = rnd.choice([0, 100, 0x1fff0, rnd.randrange(1 << 24)])
        e.poke('ds', 0x384c, struct.pack('<I', clock))
        e.poke('ds', 0x7fd6, struct.pack('<H', rnd.choice([0, 0, 0, 2, 8])))
        for i in range(6):
            rec = bytearray(SIZE)
            struct.pack_into('<I', rec, 0, rnd.getrandbits(32))
            struct.pack_into('<I', rec, 8, rnd.choice([0, clock, max(clock - 1, 0), clock + 5]))
            rec[0xc] = rnd.choice([0, 1, 1, 1])
            rec[0xd] = rnd.choice([0, 0, 1])
            rec[0xe] = rnd.choice([0, 1, 5, 0xff])
            rec[0xf] = rnd.randrange(6)
            rec[0x11] = rnd.choice([0, 0, 1, 2, 4, 0x7f])
            rec[0x14] = 0xff
            for k in range(6):
                struct.pack_into('<8H', rec, 0x15 + 16 * k, *made_entry())
            run = struct.unpack_from('<8H', rec, 0x15 + 16 * rec[0xf])
            rec[0x10] = rnd.choice([run[0], run[1], run[1], (run[1] - 1) & 0xff, (run[1] + 1) & 0xff]) & 0xff
            e.poke('ds', SLOTS + SIZE * i, rec)
        args = []
        if op == 'upkeep':
            r = e.run('130a:028a', [], count=200000)
        else:
            args = [rnd.randrange(6), rnd.randrange(6)] if op == 36 else [rnd.randrange(6)]
            emc_args(e, args)
            r = e.run(native_addr(op), [0, 0x8000], count=200000)
        if r is None:
            lost += 1
            continue
        out.append(dict(op=op, a=args, i=[p for p in e.inputs if p[0] != 'buf'], w=[c for c in e.changes() if c[0] != 'buf'],
                        s=[c[1][0] for c in e.calls if c[0] == 'sound']))
    save('slots', out, lost)


if __name__ == '__main__':
    main()

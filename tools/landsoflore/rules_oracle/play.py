"""Script functions 30, 68, 72, 85 and 123 against the program, on made-up monsters.

  <python with unicorn> play.py      -> vectors/play.json.gz
"""
import random
import struct

from oracle import DS, SEGS, Emu, X, emc_args, native_addr, save, unit

rnd = random.Random('lol level natives')
MONSTERS, ITEMS = 0x15fa, 0x1cfd
ADD = unit(0x2d74, 0x28)                 # adds the champion of a number (compared in party.py)


def main():
    e = Emu()
    out, lost = [], 0
    for n in range(1080):
        e.reset()
        e.unstub()
        k = [30, 68, 72, 85, 123, 52, 91, 127, 102][n % 9]
        for i in range(30):
            rec = bytearray(0x2e)
            for o in (0x10, 0x17, 0x18):
                rec[o] = rnd.randrange(8)
            struct.pack_into('<HH', rec, 0x0c, rnd.getrandbits(16), rnd.getrandbits(16))
            struct.pack_into('<HH', rec, 7, rnd.choice([0x1080, 0x2040]), rnd.choice([0x1080, 0x2040]))
            rec[0x14] = rnd.choice([0, 1, 1, 2, 7])
            rec[0x20] = rnd.choice([0, 1, 2, 0xff])
            struct.pack_into('<H', rec, 0x28, rnd.choice([0, 0, 3, 4]))
            e.poke('fs', MONSTERS + 0x2e * i, rec)
        for it, nxt in ((3, 0), (4, 3), (9, 7)):
            e.poke('fs', ITEMS + 16 * it, struct.pack('<H', nxt))
        e.poke('ds', 0x3858, struct.pack('<I', rnd.randrange(0, 1 << 20)))
        if k == 52:
            block, side = rnd.randrange(1024), rnd.choice([0, 1, 2, 3, 0xffff])
            pair = rnd.sample(range(0, 100), 2)
            walls = bytearray(rnd.choice(pair + [rnd.randrange(128)]) for _ in range(4))
            e.poke('ds', 0x8203 + 10 * block, walls)
            e.poke('ds', 0x8203 + 10 * block + 9, bytes([rnd.getrandbits(8)]))
            e.poke('ds', 0x7fd0, struct.pack('<H', rnd.choice([block, block + 1])))
            for v in pair:
                e.poke('fs', 0x3835 + v, bytes([rnd.choice([0x11, 0, 5])]))
            e.poke('ds', 0x7fb6, struct.pack('<H', rnd.choice([0, 0, 1])))
        if k in (91, 127):
            blocked = rnd.choice([0, 0, 1])
            e.unstub()
            e.stub('0d6c:0995', 'state', 3, lambda emu, a: 0)
            e.stub('0d6c:059d', 'clear', 5, lambda emu, a: blocked)
            e.stub('0d6c:0742', 'move', 4, lambda emu, a: 0)
        if k == 102:
            block, chain = rnd.randrange(1024), rnd.sample(range(1, 30), rnd.randrange(0, 6))
            ids = [i | rnd.choice([0, 0, 0x8000]) for i in chain]
            e.poke('ds', 0x8207 + 10 * block, struct.pack('<H', ids[0] if ids else 0))
            for i, nxt in zip(ids, ids[1:] + [0]):
                e.poke('fs', (MONSTERS + 0x2e * (i & 0x7fff)) if i & 0x8000 else ITEMS + 16 * i, struct.pack('<H', nxt))
        args = {102: lambda: [block], 91: lambda: [rnd.choice([rnd.randrange(30), rnd.randrange(30) | 0x8000, 0xffff]), rnd.randrange(8),
                             rnd.randrange(1024)], 127: lambda: [rnd.randrange(30) | rnd.choice([0, 0x8000])],
                52: lambda: [block, side, *pair], 30: lambda: [rnd.getrandbits(16)],
                68: lambda: [rnd.randrange(30), rnd.randrange(1024), rnd.choice([0x80, 0x40]), rnd.choice([0x80, 0xc0]), rnd.randrange(4)],
                72: lambda: [rnd.randrange(3), rnd.choice([0, 0, 1, 15, 600])],
                85: lambda: [rnd.choice([rnd.randrange(30), 0xffff]), 9],
                123: lambda: [rnd.choice([0, 1, 2, 3, 0xffff])]}[k]()
        # where the monster already stands, for some of the sendings
        if k == 68 and rnd.random() < 0.3:
            at = e.uc.mem_read(SEGS['fs'] * 16 + MONSTERS + 0x2e * args[0] + 7, 4)
            x, y = struct.unpack('<HH', at)
            args[1:4] = [(y >> 8) * 32 + (x >> 8), x & 0xff, y & 0xff]
        emc_args(e, args)
        r = e.run(native_addr(k), [0, 0x8000], count=300000)
        if r is None:
            lost += 1
            continue
        out.append(dict(k=k, a=args, c=e.calls, x=e.answers, i=[p for p in e.inputs if p[0] != 'buf'], w=[c for c in e.changes() if c[0] != 'buf'], r=r))
    # actions 3 and 4 of the timed scripts (the program's table of actions, DS:1e48)
    for n in range(240):
        e.reset()
        e.unstub()
        e.stub('0c59:0377', None, 0)
        k = 1003 + n % 2
        off, seg = struct.unpack('<HH', bytes(X.image[DS * 16 + 0x1e48 + 4 * (k - 1000) - X.load * 16:][:4]))
        if k == 1003:
            args = [rnd.randrange(1, 200), rnd.getrandbits(13), rnd.choice([0, 0x2000])]
            full = rnd.random() < 0.15
            first = rnd.randrange(48)
            pack = [rnd.randrange(1, 90) if full or rnd.random() < 0.7 else 0 for _ in range(48)]
            e.poke('ds', 0x7fe6, struct.pack('<48H', *pack))
            e.poke('ds', 0x8046, struct.pack('<H', first))
            for i in range(1, 400):
                e.poke('fs', ITEMS + 16 * i + 0x0e, struct.pack('<H', 0x8000 if i % 7 == 3 else rnd.randrange(0x2000)))
        else:
            args = [rnd.randrange(3), rnd.randrange(1024)]
            e.poke('ds', 0x7fd0, struct.pack('<6H', *[rnd.getrandbits(16) for _ in range(6)]))
            e.poke('ds', 0x7fdf, bytes([rnd.getrandbits(8), rnd.getrandbits(8)]))
        e.uc.mem_write(SEGS['buf'] * 16 + 0x100, struct.pack(f'<{len(args)}H', *args))
        r = e.run(X.resolve(seg, off), [0x100, SEGS['buf']], count=300000)
        if r is None:
            lost += 1
            continue
        inputs = [p for p in e.inputs if p[0] != 'buf']
        if k == 1003:      # the 399 words that say which records are free, as one list
            inputs = [p for p in inputs if p[0] != 'fs']
        out.append(dict(k=k, a=args, i=inputs, w=[c for c in e.changes() if c[0] != 'buf'], r=r))
    # function 74: the sound of a swing, by the kind of thing
    for n in range(120):
        e.reset()
        e.unstub()
        e.stub('067a:0401', 'sound', 2, lambda emu, a: 0)
        kind, group = rnd.choice([rnd.randrange(0x44, 0x6c), rnd.randrange(256)]), rnd.getrandbits(8)
        e.poke('buf', 0x4000 + 13 * kind + 9, bytes([group]))
        e.poke('ds', 0x7fb2, struct.pack('<HH', 0x4000, SEGS['buf']))
        emc_args(e, [kind])
        r = e.run(native_addr(74), [0, 0x8000], count=300000)
        if r is None:
            lost += 1
            continue
        out.append(dict(k=74, a=[kind, group], c=e.calls, i=[], w=[], r=r))
    # function 112: a thing is used up, wherever it lies
    for n in range(200):
        e.reset()
        e.unstub()
        e.stub('0845:1343', 'script', 6, lambda emu, a: 0)
        block = rnd.choice([0, rnd.randrange(1, 1024)])
        ids = rnd.sample(range(1, 40), rnd.randrange(1, 6))
        item = rnd.choice(ids)
        for i, nxt in zip(ids, ids[1:] + [0]):
            rec = bytearray(rnd.getrandbits(8) for _ in range(16))
            struct.pack_into('<HHHH', rec, 0, nxt, nxt, rnd.getrandbits(16), block if i == item else rnd.randrange(1024))
            struct.pack_into('<H', rec, 5, block)
            e.poke('fs', ITEMS + 16 * i, rec)
        if block:
            e.poke('ds', 0x8203 + 10 * block, bytes(rnd.getrandbits(8) for _ in range(4)))
            e.poke('ds', 0x8207 + 10 * block, struct.pack('<HH', ids[0], ids[0]))
            e.poke('ds', 0x8203 + 10 * block + 8, bytes([rnd.choice([0, 0, 5])]))
        emc_args(e, [item])
        r = e.run(native_addr(112), [0, 0x8000], count=300000)
        if r is None:
            lost += 1
            continue
        out.append(dict(k=112, a=[item], c=e.calls, i=[p for p in e.inputs if p[0] != 'buf'],
                        w=[c for c in e.changes() if c[0] != 'buf'], r=r))
    # 0845:155d: a wall that crushes: every monster on the block is set to state 14 and taken off the map
    for n in range(150):
        e.reset()
        e.unstub()
        e.stub('0d6c:0995', 'state', 3, lambda emu, a: 0)
        e.stub('0d6c:0742', 'move', 4, lambda emu, a: 0)
        block, chain = rnd.randrange(1024), rnd.sample(range(1, 30), rnd.randrange(0, 7))
        ids = [i | rnd.choice([0, 0x8000, 0x8000]) for i in chain]
        e.poke('ds', 0x8207 + 10 * block, struct.pack('<H', ids[0] if ids else 0))
        for i, nxt in zip(ids, ids[1:] + [0]):
            e.poke('fs', (MONSTERS + 0x2e * (i & 0x7fff)) if i & 0x8000 else ITEMS + 16 * i, struct.pack('<H', nxt))
        r = e.run('0845:155d', [block], count=300000)
        if r is None:
            lost += 1
            continue
        out.append(dict(k=1005, a=[block], c=e.calls, i=[p for p in e.inputs if p[0] != 'buf'], w=[c for c in e.changes() if c[0] != 'buf'], r=r))
    # function 75 as a whole: who leaves; the joining routine is compared in party.py, so here only that it is asked
    for n in range(300):
        e.reset()
        e.unstub()
        e.stub(ADD, 'add', 1, lambda emu, a: 0)
        for where in ('0a21:0a0c', '2ceb:0020', '2d2c:0043'):
            e.stub(where, None, 0, None)
        ids = [rnd.choice([1, 2, 3, 4, 0xfffe]) for _ in range(4)]
        for m in range(4):
            rec = bytearray(rnd.randrange(256) for _ in range(0x10))
            struct.pack_into('<H', rec, 0, rnd.getrandbits(16))
            struct.pack_into('<H', rec, 0x0e, ids[m])
            e.poke('fs', 0x362d + 0x82 * m, rec)
        e.poke('ds', 0x7fe3, bytes([rnd.randrange(4)]))
        e.poke('ds', 0x7fd6, struct.pack('<H', rnd.choice([0, 1])))
        who = rnd.choice([-1, -2, -3, -4, -9, 0, 1, 5])
        emc_args(e, [who & 0xffff])
        r = e.run(native_addr(75), [0, 0x8000], count=300000)
        if r is None:
            lost += 1
            continue
        out.append(dict(k=75, a=[who & 0xffff], c=e.calls, i=[p for p in e.inputs if p[0] != 'buf'], w=[c for c in e.changes() if c[0] != 'buf'], r=r))
    # functions 39 (the screen fades out) and 190 (the language)
    for n in range(80):
        e.reset()
        e.unstub()
        e.stub('0000:3d12', None, 4, None)
        e.stub('1ef2:0075', None, 5, None)
        e.poke('ds', 0x20d5, struct.pack('<H', rnd.getrandbits(16)))
        e.poke('ds', 0x20db, bytes([rnd.getrandbits(8)]))
        k = [39, 190][n % 2]
        emc_args(e, [])
        r = e.run(native_addr(k), [0, 0x8000], count=300000)
        if r is None:
            lost += 1
            continue
        out.append(dict(k=k, a=[], i=[p for p in e.inputs if p[0] != 'buf'], w=[c for c in e.changes() if c[0] != 'buf'], r=r))
    save('play', out, lost)


main()

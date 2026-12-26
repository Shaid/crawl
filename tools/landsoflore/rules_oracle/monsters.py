"""Monsters: a kind's definition (script function 63), the bookkeeping of its shapes (`58bb:0baa`), the frames' colour
variants (`58bb:09cb`), placing (function 56) with the room test (`0d6c:0338`), the state change (`0d6c:0995`) and the
move (`0d6c:0742`), and the view's monster pass (`2cda` +0x120b) by its draw calls. All on made-up kinds, monsters,
blocks, shapes and tables; a level script, the sound, the redraw mark, the file loading and the drawing itself are stubs
that note their arguments.

  <python with unicorn> monsters.py              -> vectors/monsters.json.gz
"""
import random
import struct
from collections import Counter

from oracle import BUF, DS, STACK, SEGS, X, Emu, save

rnd = random.Random('lol monsters')
BLOCKS, ITEMS, MONSTERS, KINDS = 0x8203, 0x1cfd, 0x15fa, 0x1b5e
PARTY, PARTYX, DIR, LEVEL, PFLAGS = 0x7fd0, 0x7fd2, 0x7fdf, 0x7fe5, 0x7fda
FAR = SEGS['fs']
FS = FAR * 16
VIEW, UNIT = 0x6000, 0x68bb                       # the view's and the level unit's overlay segments
PAGE = 0xa000                                     # a made-up page for the strip of colours
SHAPES, STATE, TABLES = 0x1000, 0x3000, 0x4000
FAR_TABLES = {'scale': (0x24dc, 0, 512), 'turn': (0x1afa, 0, 16)}
s8 = lambda v: v - 256 if v > 127 else v


def shape_at(n):
    return (SHAPES + 16 * n) | (BUF << 16)


def main():
    e = Emu()
    byte = lambda o, n=1: bytes(e.uc.mem_read(DS * 16 + o, n))

    def draw(emu, a):
        ptr, x, y, flags = a[1] | (a[2] << 16), a[3], a[4], a[6]
        k, d = 7, {'ptr': ptr, 'x': x, 'y': y, 'flags': flags}
        if flags & 0x8000:
            d['frame'] = a[k] | (a[k + 1] << 16)
            k += 2
        if flags & 0x100:
            d['table'], d['count'] = a[k] | (a[k + 1] << 16), a[k + 2]
            if ptr == emu.blood:                   # the blow's mark makes its table on the stack
                if a[k + 2]:                       # else the table is whatever the stack held, and is not used
                    d['made'] = bytes(emu.uc.mem_read(a[k + 1] * 16 + a[k], 256)).hex()
                d['table'] = 0
            k += 3
        if flags & 0x1000:
            d['ghost'] = [a[k] | (a[k + 1] << 16), a[k + 2] | (a[k + 3] << 16)]
            k += 4
        if flags & 4:
            d['sw'], d['sh'] = a[k], a[k + 1]
            k += 2
        if flags & 0x2000:
            d['shadow'] = a[k] | (a[k + 1] << 16)
        emu.drawn.append(d)

    note = lambda name, pick: lambda emu, a: emu.drawn.append({name: pick(a)})
    e.stub('0845:1343', None, 5, note('script', lambda a: [a[0], a[1], a[3]]))
    e.stub('0845:046c', None, 1)
    e.stub('067a:02f5', None, 2, note('sound', lambda a: [a[0], a[1]]))
    e.stub('0845:04ec', None, 2, lambda emu, a: a[0] | (a[1] << 16))
    e.stub('0845:0631', None, 2)
    e.stub('1fd6:000a', None, 20, lambda emu, a: emu.strip_draw() if emu.strip is not None else draw(emu, a))
    out, lost = [], 0

    def strip_draw():
        for y, row in enumerate(e.strip):
            e.uc.mem_write(PAGE * 16 + 320 * y, bytes(row))
    e.strip_draw = strip_draw

    def far_tables():
        t = {}
        for name, (seg, ofs, n) in FAR_TABLES.items():
            data = (b''.join(struct.pack('<H', rnd.randrange(16, 0x140)) for _ in range(n // 2)) if name == 'scale'
                    else bytes(rnd.randrange(8) for _ in range(n)))
            e.uc.mem_write((seg + X.load) * 16 + ofs, data)
            t[name] = data.hex()
        return t

    def shapes():
        """made-up shape headers: flags, height, width, height, sizes, the colour count"""
        info = {}
        for n in range(48):
            h, wd, count = rnd.randrange(2, 120), rnd.randrange(2, 120), rnd.randrange(1, 40)
            e.uc.mem_write(BUF * 16 + SHAPES + 16 * n, struct.pack('<HBHBHHB', 5, h, wd, h, 0, 0, count))
            info[shape_at(n)] = [wd, h, count]
        return info

    def kind(k):
        at = KINDS + 0x53 * k
        rec = bytearray(rnd.getrandbits(8) for _ in range(0x53))
        rec[0] = rnd.randrange(2)
        rec[1] = rnd.choice([20, 40, 56, 80, 112, 0])
        struct.pack_into('<H', rec, 0x0a, rnd.choice([0x40, 0x100, 0x180, rnd.randrange(1, 0x400)]))
        struct.pack_into('<HH', rec, 0x14, at + 2, FAR)
        struct.pack_into('<H', rec, 0x3a, rnd.choice([1, 10, 200, 1000, rnd.randrange(1, 20000)]))
        struct.pack_into('<H', rec, 0x3e, rnd.getrandbits(16))
        rec[0x50] = rnd.choice([0, rnd.randrange(1, 200)])
        e.poke('fs', at, rec)

    def monster(i, b, state=None, items=()):
        rec = bytearray(rnd.getrandbits(8) for _ in range(0x2e))
        k = rnd.randrange(3)
        struct.pack_into('<HHH', rec, 0, 0, 0, 2)
        struct.pack_into('<H', rec, 5, b)
        struct.pack_into('<HH', rec, 7, ((b & 31) << 8) | rnd.randrange(256), ((b >> 5) << 8) | rnd.randrange(256))
        rec[0x0b] = rnd.choice([0xff, 0, 1, 2, 3])
        rec[0x13] = rnd.randrange(4)
        rec[0x14] = state if state is not None else rnd.choice([0, 1, 1, 2, 3, 4, 5, 7, 8, 11, 13, 14])
        rec[0x15] = rnd.choice([0, 1, 2, 3, 5])
        rec[0x16] = i
        rec[0x17] = rnd.randrange(8)
        rec[0x18] = rnd.randrange(4)
        struct.pack_into('<H', rec, 0x19, rnd.choice([0, 1, 2, 7, 0x20, 0x23, rnd.randrange(64)]))
        struct.pack_into('<H', rec, 0x1b, rnd.choice([0, 0, 0, 1, 5, 300, 0x8005]))
        struct.pack_into('<H', rec, 0x1d, rnd.choice([1, 5, 50, 900, rnd.randrange(1, 20000)]))
        struct.pack_into('<HH', rec, 0x21, KINDS + 0x53 * k, FAR)
        head = 0
        for it in items:
            e.poke('fs', ITEMS + 16 * it, struct.pack('<H', head) + bytes(14))
            head = it
        struct.pack_into('<H', rec, 0x28, head)
        for j in range(4):
            rec[0x2a + j] = rnd.choice([0, 0, 0, 1, 2, 3, 4]) if j == 0 else rnd.choice([0, 1, 2])
        e.poke('fs', MONSTERS + 0x2e * i, rec)

    def world():
        px, py = rnd.randrange(8, 24), rnd.randrange(8, 24)
        party = py * 32 + px
        level = rnd.choice([1, 2, 5, 0x0c, 0x16, 0x1d])
        e.poke('ds', PARTY, struct.pack('<H', party))
        e.poke('ds', PARTYX, struct.pack('<HH', (px << 8) | rnd.randrange(256), (py << 8) | rnd.randrange(256)))
        e.poke('ds', DIR, [rnd.randrange(4)])
        e.poke('ds', LEVEL, [level])
        e.poke('ds', PFLAGS, [rnd.getrandbits(8), 0])
        e.poke('ds', 0x7fd6, [rnd.choice([0, 0, 1]), 0])
        e.poke('ds', 0x3e0c, struct.pack('<I', rnd.getrandbits(32)))
        e.poke('ds', 0x531e, bytes(rnd.choice([0, 0, 1, 2, 4, 8, 0x80]) for _ in range(20)))
        near = [party + 32 * r + c for r in (-1, 0, 1) for c in (-1, 0, 1)]
        for b in near:
            wall = bytes(rnd.choice([0, 0, 0, 0, 0, 0, 0, rnd.randrange(1, 20)]) for _ in range(4))
            e.poke('ds', BLOCKS + 10 * b, wall + struct.pack('<HHBB', 0, 0, rnd.choice([5, 0, 1]), rnd.choice([0] * 12 + [0x10])))
        for k in range(3):
            kind(k)
        e.poke('fs', 0x2c, struct.pack('<4H', *(rnd.choice([0x80, 0x100, 0x200, rnd.randrange(1, 0x300)]) for _ in range(4))))
        for i in range(30):                        # the field a placing reads at a member's place, for any number
            e.poke('fs', 0x3694 + 0x82 * i, [rnd.choice([0, 0, 3, 4, 5, 7, 8, 100, 200])])
        lists = {b: [] for b in near}
        monsters = rnd.sample(range(30), rnd.choice([0, 1, 2, 4, 8]))
        items = rnd.sample(range(1, 40), 8)
        for i in monsters:
            b = rnd.choice(near)
            carried = [items.pop() for _ in range(rnd.choice([0, 0, 1, 2]))] if len(items) > 3 else []
            monster(i, b, items=carried)
            lists[b].append(0x8000 | i)
        for it in items[:2]:
            e.poke('fs', ITEMS + 16 * it, bytes(16))
            lists[rnd.choice(near)].append(it)
        for b, ids in lists.items():
            for n, i in enumerate(ids):
                at = MONSTERS + 0x2e * (i & 0x7fff) if i & 0x8000 else ITEMS + 16 * i
                e.poke('fs', at, struct.pack('<H', ids[n + 1] if n + 1 < len(ids) else 0))
            if ids:
                e.poke('ds', BLOCKS + 10 * b + 4, struct.pack('<H', ids[0]))
        return dict(party=party, near=near, monsters=monsters, level=level)

    def state_of(args):
        state = bytearray(0x100)
        struct.pack_into(f'<{len(args)}H', state, 0x2c, *args)
        e.uc.mem_write(BUF * 16 + STATE, bytes(state))
        return [STATE, BUF]

    plan = ['define'] * 40 + ['shapes'] * 40 + ['variants'] * 60 + ['room'] * 200 + ['state'] * 200 + ['move'] * 120 \
        + ['place'] * 170 + ['draw'] * 180
    for what in plan:
        e.reset()
        e.drawn, e.strip, e.blood = [], None, None
        extra = {}
        count = 2000000
        if what == 'define':
            a = [rnd.randrange(5), rnd.randrange(3)] + [rnd.choice([0, 1, 50, 100, 250, rnd.getrandbits(16)]) for _ in range(40)]
            widths = [rnd.choice([rnd.randrange(1, 120), rnd.randrange(1, 300)]) for _ in range(16)]
            e.poke('fs', KINDS + 0x53 * a[0], bytes(rnd.getrandbits(8) for _ in range(0x53)))
            ptrs = [shape_at(n) for n in range(16)]
            e.poke('fs', 0x4ca + 64 * a[1], b''.join(struct.pack('<I', p) for p in ptrs))
            e.stub('1f36:01e2', None, 2, lambda emu, a2: widths[ptrs.index(a2[0] | (a2[1] << 16))])
            where, args = (UNIT, 0x1980), state_of(a)
            extra = dict(args=a, widths=widths)
        elif what == 'shapes':
            slot, anim = rnd.randrange(3), rnd.randrange(4)
            shapes()
            frames = [shape_at(rnd.randrange(16)) for _ in range(16)]
            heap = {}
            parts = [[shape_at(rnd.randrange(48)), rnd.getrandbits(16), rnd.getrandbits(16)] if rnd.random() < 0.6 else [0, 0, 0]
                     for _ in range(64)]
            variants = []
            e.stub((UNIT, 0x231a), None, 1)
            e.stub('2d46:0020', None, 3)
            e.stub('2d46:003e', None, 3, lambda emu, a2: variants.append(0x5000 + 64 * len(variants) | BUF << 16) or variants[-1])
            e.stub('203b:0007', None, 3, lambda emu, a2: variants.append(0x5000 + 64 * len(variants) | BUF << 16) or variants[-1])
            e.stub('1f36:0064', None, 3, lambda emu, a2: frames[a2[2]])
            e.stub((UNIT, 0x20c1), None, 3,
                   lambda emu, a2: parts[a2[1] - 17][0] if a2[1] >= 17 else (heap.setdefault(a2[1], frames[a2[1]]) if a2[1] < 16 else shape_at(20)))
            e.stub((UNIT, 0x2161), None, 3, lambda emu, a2: parts[a2[1] - 17][3 - a2[2]])
            e.stub((UNIT, 0x09cb), None, 3)
            e.stub('0845:144e', None, 2)
            e.stub('2d46:002a', None, 5)
            where, args = (UNIT, 0x0baa), [0, BUF, slot, anim]
            extra = dict(slot=slot, anim=anim, parts=parts)
        elif what == 'variants':
            slot = rnd.randrange(3)
            colours = rnd.sample(range(1, 256), 40)
            strip = [[0] * 9 for _ in range(64)]
            for y, c in enumerate(rnd.sample(colours, rnd.randrange(1, 40))):
                strip[y] = [c] + [rnd.choice([0, rnd.randrange(1, 256)]) for _ in range(8)]
            records = []
            for i in range(16):
                n = rnd.randrange(1, 30)
                rec = bytes([n]) + bytes(rnd.choice([rnd.choice(colours), rnd.randrange(256)]) for _ in range(n))
                records.append(rec)
                at = SHAPES + 0x200 * i
                e.uc.mem_write(BUF * 16 + at + 0x0a, rec.ljust(256, b'\0'))
                e.poke('fs', 0x4ca + 64 * slot + 4 * i, struct.pack('<HH', at, BUF))
                e.poke('fs', 0x40a + 64 * slot + 4 * i, struct.pack('<HH', TABLES + 0x400 * i, BUF))
            e.strip = strip
            e.poke('ds', 0x364f, struct.pack('<HH', PAGE, PAGE))
            e.poke('ds', 0x7fcc, struct.pack('<HH', 0, PAGE))
            where, args = (UNIT, 0x09cb), [slot, SHAPES, BUF]
            extra = dict(strip=[bytes(r).hex() for r in strip], records=[r.hex() for r in records])
        else:
            info = world()
            extra = dict(far=far_tables())
            party, near, monsters = info['party'], info['near'], info['monsters']
            b = rnd.choice(near)
            x = ((b & 31) << 8) | rnd.randrange(256)
            y = ((b >> 5) << 8) | rnd.randrange(256)
            free = [i for i in range(30) if i not in monsters]
            if what == 'room':
                size = rnd.choice([0, 20, 40, 80, 127, 0xfff0])
                what_, mask = rnd.choice([7, 7, 3, 1, 2, 4, 6]), rnd.choice([7, 1, 0x80, 2])
                where, args = '0d6c:0338', [x, y, size, what_, mask]
            elif what == 'state':
                i = rnd.choice(monsters or [free[0]])
                new = rnd.choice([0, 1, 2, 3, 4, 7, 7, 7, 13, 13, 14])
                if i not in monsters:
                    monster(i, b)
                where, args = '0d6c:0995', [MONSTERS + 0x2e * i, FAR, new]
                extra.update(m=i, state=new)
            elif what == 'move':
                i = rnd.choice(monsters or [free[0]])
                if i not in monsters:
                    monster(i, 0)
                    e.poke('fs', MONSTERS + 0x2e * i + 5, [0, 0])
                if rnd.random() < 0.15:
                    x = y = 0
                where, args = '0d6c:0742', [MONSTERS + 0x2e * i, FAR, x, y]
                extra.update(m=i, x=x, y=y)
            elif what == 'place':
                if rnd.random() < 0.05:
                    for i in free:
                        e.poke('fs', MONSTERS + 0x2e * i + 0x1d, [1, 0])
                a = [b, rnd.randrange(256), rnd.randrange(256), rnd.randrange(4), rnd.randrange(3),
                     rnd.choice([0, 1, 2, 7, 0x20, 0x23]), rnd.choice([0, 1, 2, 3, 4, 7, 14])]
                a += [rnd.choice([0, 1, 2, 3]) for _ in range(4)]
                if rnd.random() < 0.6:           # nothing around: the placing goes through
                    for n in near:
                        e.poke('ds', BLOCKS + 10 * n, bytes(10))
                    b = party + rnd.choice([-33, -32, -31, -1, 1, 31, 32, 33])
                    a[0] = b & 0x3ff
                where, args = '0fbe:1239', state_of(a)
                extra['args'] = a
            else:
                i = rnd.choice(monsters or [free[0]])
                if i not in monsters:
                    monster(i, b)
                e.shape_info = shapes()
                blood = shape_at(47)
                e.blood = blood
                e.poke('fs', 0xbe, struct.pack('<I', blood))
                for slot in range(2):
                    e.poke('fs', 0x53 + slot, [rnd.randrange(4)])
                e.poke('fs', 0x4ca, b''.join(struct.pack('<I', shape_at(rnd.randrange(47))) for _ in range(48)))
                e.poke('fs', 0x40a, b''.join(struct.pack('<HH', rnd.randrange(0x5000, 0xfff0), BUF) for _ in range(48)))
                e.poke('ds', 0x7672, b''.join(struct.pack('<IHH', shape_at(rnd.randrange(47)) if rnd.random() < 0.3 else 0,
                                                          rnd.getrandbits(16), rnd.getrandbits(16)) for _ in range(192)))
                e.poke('ds', 0x7c72, b''.join(struct.pack('<I', n + 1) for n in range(8)))
                e.poke('ds', 0x7c82, struct.pack('<I', rnd.getrandbits(32)))
                e.poke('ds', 0x4bec, struct.pack('<II', rnd.getrandbits(32), rnd.getrandbits(32)))
                e.poke('ds', 0x52f, bytes(rnd.choice([0, 0, 1, 4, 8, 0x10, 0x11, 0x14, 0x18]) for _ in range(16)))
                e.poke('ds', 0x50d, bytes(rnd.choice([0, 0, 8, 16, 248, 240]) for _ in range(20)))
                e.poke('ds', 0xf0, bytes(rnd.randrange(40, 130) for _ in range(30)) + bytes(rnd.randrange(30, 255) for _ in range(30)))
                # mostly ahead of the party, where it can be seen
                px, py = struct.unpack('<HH', byte(PARTYX, 4))
                ahead, side = rnd.randrange(-100, 0x380), rnd.randrange(-0x200, 0x200)
                dx, dy = [(side, -ahead), (ahead, side), (-side, ahead), (-ahead, -side)][byte(DIR)[0]]
                e.poke('fs', MONSTERS + 0x2e * i + 7, struct.pack('<HH', (px + dx) & 0xffff, (py + dy) & 0xffff))
                where, args = (VIEW, 0x120b), [i]
                extra.update(m=i, shapes={k: v for k, v in e.shape_info.items()}, blood=blood)
        e.uc.mem_write(STACK * 16 + 0xc000, bytes(0x3000))
        ax = e.run(where, args, count=count)
        for h in ('1f36:01e2', '1f36:0064', '203b:0007', '2d46:0020', '2d46:003e', '2d46:002a', '0845:144e',
                  (UNIT, 0x231a), (UNIT, 0x20c1), (UNIT, 0x2161), (UNIT, 0x09cb)):
            from oracle import addr
            s, o = addr(h) if isinstance(h, str) else h
            if s * 16 + o in e.hooks:
                e.uc.hook_del(e.hooks.pop(s * 16 + o))
        if ax is None:
            lost += 1
            continue
        changes = [c for c in e.changes() if c[0] == 'fs'
                   or c[0] == 'ds' and (BLOCKS <= c[1] < BLOCKS + 0x2800 or 0x3ff8 <= c[1] < 0x4002 or 0x4d5e <= c[1] < 0x4d62
                                        or 0x7672 <= c[1] < 0x7c72 or 0x3e0c <= c[1] < 0x3e10)]
        if what == 'variants':
            extra['tables'] = [bytes(e.uc.mem_read(BUF * 16 + TABLES + 0x400 * i, 8 * r[0])).hex()
                               for i, r in enumerate(bytes.fromhex(t) for t in extra['records'])]
            changes, inputs = [], []
        out.append(dict(u=what, a=args, i=[] if what == 'variants' else e.inputs, w=changes, c=e.drawn, r=ax & 0xffff, **extra))
    save('monsters', out, lost)
    print(Counter(v['u'] for v in out))
    draws = [v for v in out if v['u'] == 'draw']
    print('draw: something drawn', sum(1 for v in draws if v['c']), 'parts', sum(1 for v in draws if len([c for c in v['c'] if 'ptr' in c]) > 1),
          'variant', sum(1 for v in draws if any('frame' in c for c in v['c'])), 'ghost', sum(1 for v in draws if any('ghost' in c for c in v['c'])),
          'blow', sum(1 for v in draws if any('made' in c for c in v['c'])))
    print('place: placed', sum(1 for v in out if v['u'] == 'place' and v['r'] != 0xffff), 'refused', sum(1 for v in out if v['u'] == 'place' and v['r'] == 0xffff))
    print('room', sorted(Counter(v['r'] for v in out if v['u'] == 'room').items()))
    print('state: drops', sum(1 for v in out if v['u'] == 'state' and any('script' in c for c in v['c'])),
          'sound', sum(1 for v in out if any('sound' in c for c in v['c'])), 'moved script', sum(1 for v in out if v['u'] == 'move' and any('script' in c for c in v['c'])))


if __name__ == '__main__':
    main()

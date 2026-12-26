"""Things on the floor: the block lists (`080e`), dropping and unlinking (`07bc`), placing into a level (`130a:0052`,
script function 17), a level's storing and replacing (`58bb` +0x10d5, +0x1172), the view's item pass (`2cda` +0x1655)
and pick page (+0x23c2) by their draw calls, and the two clicks on the view (`0ca0:07e9`, `0ca0:08af`). All on made-up
blocks, items, monsters, kinds, shapes and tables. A level script, the hand's setter, the monsters' drawer, the window
of a view slot and the drawing itself are stubs that note their arguments.

  <python with unicorn> floor.py              -> vectors/floor.json.gz
"""
import random
import struct

from oracle import BUF, DS, SEGS, X, Emu, save

rnd = random.Random('lol floor')
BLOCKS, ITEMS, MONSTERS = 0x8203, 0x1cfd, 0x15fa
HAND, PARTY, PARTYX, DIR, LEVEL = 0x8048, 0x7fd0, 0x7fd2, 0x7fdf, 0x7fe5
FS = SEGS['fs'] * 16
SHAPES, KINDS, BUTTON, STATE = 0x1000, 0x2000, 0x3000, 0x3100
VIEW = 0x6000                                     # where the loader places the view's overlay unit
LEVELS = 0x68bb                                   # and the unit that stores a level's things
FAR_TABLES = {'scale': (0x24dc, 0, 512), 'picture': (0x27b1, 0x4c, 64), 'record': (0x24dc, 0x82, 120), 'quarter': (0x27dd, 0, 16)}


def main():
    e = Emu()
    w16 = lambda seg, o, v: e.poke16(seg, o, v)
    byte = lambda o: e.uc.mem_read(DS * 16 + o, 1)[0]

    def draw(emu, a):
        ptr, x, y, win, flags = a[1] | (a[2] << 16), a[3], a[4], a[5], a[6]
        k, d = 7, {'ptr': ptr, 'x': x, 'y': y, 'flags': flags}
        if flags & 0x8000:
            d['value'] = byte(0x500)
            k += 2
        if flags & 0x100:
            d['table'] = a[k] | (a[k + 1] << 16)
            k += 3
        if flags & 0x1000:                        # the two tables of a see-through picture
            k += 4
        if flags & 4:
            d['sw'], d['sh'] = a[k], a[k + 1]
        emu.drawn.append(d)

    def pixel(emu, a):
        x, y = (v - 0x10000 if v & 0x8000 else v for v in a[:2])
        return emu.pixels.get((x, y), 0)

    def hand(emu, a):
        emu.uc.mem_write(DS * 16 + HAND, struct.pack('<H', a[0]))
        emu.drawn.append({'hand': a[0]})

    e.stub('0845:1343', None, 5, lambda emu, a: emu.drawn.append({'script': [a[0], a[1], a[3]]}))
    e.stub('0845:046c', None, 1)
    e.stub('0845:04ec', None, 2, lambda emu, a: a[0] | (a[1] << 16))
    e.stub('0845:0631', None, 2)
    e.stub('0845:0acf', None, 1, hand)
    e.stub('2d46:002a', None, 4)
    e.stub('1fd6:000a', None, 20, draw)
    e.stub((VIEW, 0x120b), None, 1, lambda emu, a: emu.drawn.append({'monster': a[0]}))
    e.stub((VIEW, 0x00f3), None, 4, lambda emu, a: emu.drawn.append({'span': a[0]}))
    e.stub((VIEW, 0x0000), None, 2)
    e.stub('1e59:001d', None, 5)
    e.stub('1e74:000f', None, 1)
    e.stub('1e6f:000a', None, 2, pixel)
    e.stub('09aa:0183', None, 2, lambda emu, a: emu.front)
    picks = {}                                    # the pick page's own drawer, stubbed only while the click runs
    out, lost = [], 0

    def far_tables():
        t = {}
        for name, (seg, ofs, n) in FAR_TABLES.items():
            if name == 'scale':
                data = b''.join(struct.pack('<H', rnd.randrange(16, 0x140)) for _ in range(n // 2))
            elif name == 'picture':
                data = bytes(rnd.randrange(1, 12) if i % 2 == 0 else rnd.randrange(256) for i in range(n))
            elif name == 'record':
                # how a kind of thing looks in flight: three shapes by the side it is seen from, then two flag words
                data = b''.join(struct.pack('<5H', *(rnd.randrange(11) for _ in range(3)),
                                            rnd.choice([0, 0, 0x10, 0x20, 0x40]), rnd.choice([0, 0, 0x10, 0x20, 0x40]))
                                for _ in range(n // 10))
            else:
                data = bytes(rnd.randrange(4) for _ in range(n))
            e.uc.mem_write((seg + X.load) * 16 + ofs, data)
            t[name] = data.hex()
        return t

    def world(level=None):
        """a party, a few blocks around it with monsters and items, and every table the routines read"""
        px, py = rnd.randrange(8, 24), rnd.randrange(8, 24)
        party = py * 32 + px
        d = rnd.randrange(4)
        front = (party + [-32, 1, 32, -1][d]) & 0x3ff
        level = level or rnd.randrange(1, 6)
        w16('ds', PARTY, party)
        e.poke('ds', PARTYX, struct.pack('<HH', (px << 8) | rnd.randrange(256), (py << 8) | rnd.randrange(256)))
        e.poke('ds', DIR, [d])
        e.poke('ds', LEVEL, [level])
        e.poke('ds', 0x806a, [0, 2])
        # near the party: the view's two distance tables are short
        near = [party + 32 * r + c for r in (-1, 0, 1) for c in (-1, 0, 1)]
        blocks = [party, front] + rnd.sample([b for b in near if b not in (party, front)], 2)
        lists = {b: [] for b in blocks}
        used = rnd.sample(range(1, 40), rnd.randrange(3, 12))
        monsters = [0x8000 | i for i in rnd.sample(range(1, 20), rnd.randrange(0, 3))]
        objects = {}
        for m in monsters:
            lists[rnd.choice(blocks[:2])].insert(0, m)
        for i in used[:-1]:
            lists[rnd.choice(blocks[:2] + blocks)].append(i)
        free = used[-1]
        for b, ids in lists.items():
            for k, i in enumerate(ids + [free] if b is None else ids):
                rec = bytearray(16)
                rec[0:2] = struct.pack('<H', ids[k + 1] if k + 1 < len(ids) else 0)
                objects[i] = rec
                bx, by = b & 31, b >> 5
                rec[4] = rnd.choice([0, 0, 0, 1, 2, 3])
                rec[5:7] = struct.pack('<H', b)
                rec[7:11] = struct.pack('<HH', (bx << 8) | rnd.randrange(256), (by << 8) | rnd.randrange(256))
        objects[free] = bytearray(16)
        for i, rec in objects.items():
            if not i & 0x8000:
                rec[11] = 0xff
                rec[12:14] = struct.pack('<H', rnd.randrange(1, 30))
                rec[14:16] = struct.pack('<H', rnd.choice([0x4000, 0x4000, 0x4000, 0, 0x8000 | 0x4000]) | rnd.randrange(20))
        sorted_for = {b: rnd.choice([d, 5, (d + 1) & 3]) for b in blocks}
        for b, ids in lists.items():
            # a draw list the program left: either empty and to be sorted, or the list in its own order
            keep = sorted_for[b] != 5 and rnd.random() < 0.7
            head = ids[0] if ids and keep else 0
            if keep:
                for k, i in enumerate(ids):
                    objects[i][2:4] = struct.pack('<H', ids[k + 1] if k + 1 < len(ids) else 0)
            wall = bytes(rnd.choice([0, 0, rnd.randrange(1, 20)]) for _ in range(4))
            e.poke('ds', BLOCKS + 10 * b, wall + struct.pack('<HHBB', ids[0] if ids else 0, head, sorted_for[b], 0))
        for i, rec in objects.items():
            e.poke('fs', (MONSTERS + (i & 0x7fff) * 0x2e) if i & 0x8000 else ITEMS + i * 16, rec)
        kinds = {k: bytes([0, 0, rnd.randrange(1, 12), *struct.pack('<H', rnd.choice([0, 0x40, 0x200, 0x100, 0x1000, 0x1000, 0x1040, 0x1800]))]) + bytes(8)
                 for k in range(1, 30)}
        shapes = {}
        flyers = [k for k, rec in kinds.items() if rec[4] & 0x10] or [1]
        for n in range(1, 12):
            for thrown in (0, 1, 2):
                at = SHAPES + 16 * (n + 12 * thrown)
                h, wd = rnd.randrange(2, 40), rnd.randrange(2, 40)
                e.uc.mem_write(BUF * 16 + at, struct.pack('<HBHB', 2, h, wd, h))
                shapes[at | (BUF << 16)] = h
                pointer = struct.pack('<HH', at, BUF)
                if thrown == 2:                       # pictures of things in flight
                    e.uc.mem_write(DS * 16 + 0x4e54 + 4 * (n - 1), pointer)
                elif thrown:
                    e.uc.mem_write(FS + 0xa6 + 4 * n, pointer)
                else:
                    e.uc.mem_write(DS * 16 + 0x7c92 + 4 * n, pointer)
        for k, rec in kinds.items():
            e.uc.mem_write(BUF * 16 + KINDS + 13 * k, rec)
        e.uc.mem_write(DS * 16 + 0x7fb2, struct.pack('<HH', KINDS, BUF))
        e.poke('ds', 0x7c72, b''.join(struct.pack('<I', i + 1) for i in range(8)))
        e.poke('ds', 0xf0, bytes(rnd.randrange(40, 130) for _ in range(30)) + bytes(rnd.randrange(30, 255) for _ in range(30)))
        e.poke('ds', 0x53f, bytes(rnd.choice([0, 1, 2, 254, 255]) for _ in range(8)))
        e.poke('ds', 0x6e1, bytes(rnd.choice([0, 1, 2, 254, 255]) for _ in range(8)))
        e.poke('ds', 0x6e9, bytes(rnd.sample(range(18), 2)))
        e.poke('ds', 0x23bc, bytes(rnd.choice([0, 1, 255, 2, 254]) for _ in range(42)))
        e.poke('ds', 0x23e6, bytes(rnd.randrange(256) for _ in range(8)))
        flights = bytearray(8 * 17)
        for n in range(8):
            flights[17 * n] = rnd.choice([0, 1, 1, 1])
            who = rnd.choice(used)
            struct.pack_into('<H', flights, 17 * n + 4, who)
            if rnd.random() < 0.6:                          # as a thrown thing is: no 0x4000, a kind that flies
                e.poke('fs', ITEMS + 16 * who + 0x0c, struct.pack('<HH', rnd.choice(flyers), rnd.randrange(20)))
            flights[17 * n + 11] = rnd.randrange(8)
        e.poke('ds', 0x4dcc, flights)
        e.poke('ds', 0x531e, bytes(rnd.choice([0, 0x80, 0x80, 0x82, 2]) for _ in range(20)))
        info = dict(party=party, front=front, dir=d, level=level, blocks=blocks, lists=lists, used=used[:-1], free=free,
                    kinds={k: v.hex() for k, v in kinds.items()}, shapes={p: h for p, h in shapes.items()})
        e.front = front
        return info

    routines = ['insert', 'prepend', 'remove', 'drawInsert', 'drawRemove', 'nth', 'drop', 'unlink', 'place', 'f16', 'f17',
                'store', 'replace', 'items', 'items', 'items', 'pick', 'pick', 'pickUp', 'pickUp', 'putDown', 'putDown']
    for k in range(990):
        what = routines[k % len(routines)]
        e.reset()
        e.drawn, e.pixels = [], {}
        info = world()
        blocks, used, free, d = info['blocks'], info['used'], info['free'], info['dir']
        b = rnd.choice(blocks[:2] + blocks)
        here = [i for i in info['lists'][b]]
        extra = {'far': far_tables()}
        ds, count, args = SEGS['ds'], 400000, []
        if what == 'insert':
            where, args = '080e:005f', [BLOCKS + 10 * b + 4, ds, free]
        elif what == 'prepend':
            where, args = '080e:00b4', [BLOCKS + 10 * b + 4, ds, free]
        elif what == 'remove':
            i = rnd.choice(here or [free])
            where, args = '080e:013c', [BLOCKS + 10 * b + 4, ds, i]
        elif what == 'drawInsert':
            ties = rnd.randrange(2)
            where, args = '080e:0245', [rnd.choice([d, d, d, (d + 1) & 3]), free, BLOCKS + 10 * b, ds, ties]
            e.poke('fs', ITEMS + 16 * free + 4, [rnd.randrange(3)])
            e.poke('fs', ITEMS + 16 * free + 7, struct.pack('<HH', ((b & 31) << 8) | rnd.randrange(256),
                                                            ((b >> 5) << 8) | rnd.randrange(256)))
        elif what == 'drawRemove':
            where, args = '080e:02f5', [BLOCKS + 10 * b, ds, rnd.choice(here or [free])]
        elif what == 'nth':
            where, args = '080e:01a6', [BLOCKS + 10 * b + 6, ds, rnd.randrange(1, 5)]
        elif what == 'drop':
            x = ((b & 31) << 8) | rnd.randrange(256)
            y = ((b >> 5) << 8) | rnd.randrange(256)
            where, args = '07bc:0272', [free, x, y, rnd.choice([0, 0, 1, 3]), rnd.randrange(2)]
        elif what == 'unlink':
            # the program indexes items only here: a monster's number would be taken for an item's
            where, args = '07bc:0367', [rnd.choice([i for i in here if not i & 0x8000] or [free]), b]
        elif what == 'f17':
            spare = rnd.randrange(40, 60)
            e.poke('fs', ITEMS + 16 * spare + 0x0e, struct.pack('<H', 0x8000))
            a = [rnd.randrange(1, 30), rnd.randrange(65536), rnd.choice([0, rnd.randrange(65536)]),
                 rnd.choice([info['level'], info['level'], rnd.randrange(1, 9)]), b,
                 rnd.randrange(256), rnd.randrange(256), rnd.choice([0, 0, 1, 2])]
            state = bytearray(0x80)
            struct.pack_into('<8H', state, 0x2c, *a)
            e.uc.mem_write(BUF * 16 + STATE, bytes(state))
            where, args = '0fbe:03fc', [STATE, BUF]
            extra['args'] = a
        elif what in ('place', 'f16'):
            i = rnd.choice(used + [free, free])
            if rnd.random() < 0.3:
                e.poke('fs', ITEMS + 16 * i + 5, [0, 0])
            a = [i, rnd.choice([info['level'], info['level'], rnd.randrange(1, 9)]), b,
                 rnd.randrange(256), rnd.randrange(256), rnd.choice([0, 0, 1, 2])]
            if what == 'place':
                where, args = '130a:0052', a
            else:
                state = bytearray(0x80)
                struct.pack_into('<6H', state, 0x2c, *a)
                e.uc.mem_write(BUF * 16 + STATE, bytes(state))
                where, args = '0fbe:037f', [STATE, BUF]
                extra['args'] = a
        elif what == 'store':
            where, args, count = (LEVELS, 0x10d5), [0], 3000000
        elif what == 'replace':
            for i in used:
                if rnd.random() < 0.7:
                    e.poke('fs', ITEMS + 16 * i + 0x0b, [info['level']])
                    e.poke('fs', ITEMS + 16 * i + 5, struct.pack('<H', rnd.choice(blocks)))
                    e.poke('fs', ITEMS + 16 * i, [0, 0])
            for block in blocks:
                e.poke('ds', BLOCKS + 10 * block + 4, [0, 0, 0, 0])
            where, args, count = (LEVELS, 0x1172), [], 3000000
        elif what == 'items':
            slot = rnd.choice([0, 3, 13, 14, 15, 16, 17])
            e.poke('ds', 0x4d84 + 4 * slot, struct.pack('<HH', BLOCKS + 10 * b, ds))
            e.poke('ds', LEVEL, [rnd.choice([info['level']] * 4 + [0x16])])
            where, args = (VIEW, 0x1655), [slot]
            extra['slot'] = slot
        elif what == 'pick':
            for n, block in enumerate(blocks[:2]):
                slot = e.uc.mem_read(DS * 16 + 0x6e9 + n, 1)[0]
                e.poke('ds', 0x4d84 + 4 * slot, struct.pack('<HH', BLOCKS + 10 * blocks[1 - n], ds))
            where, args = (VIEW, 0x23c2), []
        elif what == 'pickUp':
            flags = rnd.choice([0, 0, 0, 0, 1])
            held = rnd.choice([0, 0, 0, 0, free])
            w16('ds', 0x7fd6, flags)
            w16('ds', HAND, held)
            mx, my = rnd.randrange(130, 270), rnd.randrange(20, 100)
            e.poke('ds', 0x2f10, struct.pack('<HH', mx, my))
            value = rnd.choice([0] + [rnd.randrange(1, 4), 128 + rnd.randrange(1, 4)] * 3)
            off = lambda n: [v - 256 if v > 127 else v for v in e.uc.mem_read(DS * 16 + 0x23bc + n, 1) + e.uc.mem_read(DS * 16 + 0x23d1 + n, 1)]
            n = rnd.randrange(21)
            dx, dy = off(n)
            e.pixels = {(mx + dx, my + dy): value}
            extra.update(mouse=[mx, my], pixels=[[mx + dx, my + dy, value]])
            where, args = '0ca0:07e9', []
        else:
            flags = rnd.choice([0, 0, 0, 0, 1])
            held = rnd.choice([free, free, free, free, 0])
            w16('ds', 0x7fd6, flags)
            w16('ds', HAND, held)
            quarter = rnd.randrange(4)
            button = bytearray(0x40)
            struct.pack_into('<H', button, 0x38, quarter)
            e.uc.mem_write(BUF * 16 + BUTTON, bytes(button))
            where, args = '0ca0:08af', [BUTTON, BUF]
            extra['quarter'] = quarter
        if what == 'pickUp':
            e.stub((VIEW, 0x23c2), None, 0)
        ax = e.run(where, args, count=count)
        if what == 'pickUp':
            e.uc.hook_del(e.hooks.pop(VIEW * 16 + 0x23c2))
        if ax is None:
            lost += 1
            continue
        info['lists'] = None
        changes = [c for c in e.changes()
                   if c[0] == 'fs' and c[1] >= MONSTERS or c[0] == 'ds' and (BLOCKS <= c[1] < BLOCKS + 0x2800 or c[1] in (HAND, HAND + 1))]
        out.append(dict(u=what, a=args, i=e.inputs, w=changes, c=e.drawn, r=ax & 0xffff, **info, **extra))
    save('floor', out, lost)
    from collections import Counter
    print(Counter(v['u'] for v in out))
    print('drawn', Counter(v['u'] for v in out if any('ptr' in c for c in v['c'])),
          'took/put', Counter(v['u'] for v in out if any('hand' in c for c in v['c'])))


if __name__ == '__main__':
    main()

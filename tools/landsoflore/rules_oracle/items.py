"""The hand and the inventory row: the slot click and the scroll arrows (`0c59` +0x15f, +0xef), the row's drawing
(+0x377), the hand's setter (`0845:0acf`) and the script functions 12, 15, 73 and 18 (`0fbe`), on made-up items, kinds
and rows. Drawing, messages, the pointer and a kind's own script are stubs that note their arguments.

  <python with unicorn> items.py              -> vectors/items.json.gz
"""
import gzip
import json
import random
import struct

from oracle import DS, HERE, SEGS, X, Emu

rnd = random.Random('lol items')
FS, BUF, D = SEGS['fs'] * 16, SEGS['buf'] * 16, DS * 16
ITEMS, PROPS, BUTTON, STATE = 0x1cfd, 0x2000, 0x3000, 0x3100
HAND, ROW, SCROLL = 0x8048, 0x7fe6, 0x8046
RUN = {'click': '0c59:015f', 'arrow': '0c59:00ef', 'row': '0c59:0377', 'hand': '0845:0acf',
       'f12': '0fbe:0322', 'f15': '0fbe:0341', 'f73': '0fbe:181b', 'f18': '0fbe:04a8'}


def main():
    e = Emu()
    w = lambda at, v: e.uc.mem_write(at, struct.pack('<H', v & 0xffff))
    r = lambda at: struct.unpack('<H', e.uc.mem_read(at, 2))[0]
    note = lambda name, *keep: lambda emu, a: emu.calls_log.append([name, *(a[i] for i in keep)])
    for where, name, n, effect in (
            ('07bc:047f', None, 5, note('script', 0, 1)), ('0845:06f8', None, 1, lambda emu, a: 0x66660000 | a[0]),
            ('0845:01c4', None, 5, note('message')), ('0845:04ec', None, 2, lambda emu, a: (a[1] << 16) | a[0]),
            ('0845:0631', None, 2, None), ('1fd6:000a', None, 7, lambda emu, a: emu.calls_log.append(['shape', a[1], a[2], a[3], a[4], a[6]])),
            ('1e9f:0002', None, 4, lambda emu, a: emu.calls_log.append(['pointer', a[2]])),
            ('1ebc:00e7', None, 0, None), ('1ebc:00fe', None, 0, None), ('1ebc:0111', None, 4, None), ('1ebc:01ec', None, 0, None),
            ('09aa:0007', None, 2, None), ('17d6:0006', None, 1, None), ('215f:0003', None, 1, None), ('2279:025b', None, 6, None),
            ('2dfd:0020', None, 9, None), ('2dfd:002a', None, 7, None), ('2dfd:0025', None, 2, None),
            # the merge animation waits for a timer the interrupt would run down
            ('1dbc:0017', None, 8, lambda emu, a: w(D + 0x3850, 0)), ('1dbc:0004', None, 8, lambda emu, a: w(D + 0x3850, 0))):
        e.stub(where, name, n, effect)
    out, lost = {k: [] for k in RUN}, {k: 0 for k in RUN}
    for k in range(1200):
        what = rnd.choice(['click'] * 5 + ['arrow', 'row', 'hand', 'f12', 'f15', 'f73', 'f18', 'f18'])
        e.reset()
        special = [0x119, 0xdc, 0x118]
        kind = lambda: rnd.choice(special) if rnd.random() < 0.25 else rnd.randrange(1, 40)
        count = 30
        items, props = {}, {}
        for i in range(1, count):
            t = kind()
            rec = bytearray(rnd.randrange(256) for _ in range(16))
            rec[12:14] = struct.pack('<H', t)
            rec[14:16] = struct.pack('<H', rnd.randrange(50))
            items[i] = bytes(rec)
            props.setdefault(t, bytes([*struct.pack('<H', rnd.randrange(500)), rnd.randrange(60),
                                       *struct.pack('<H', rnd.choice([rnd.randrange(65536), 0, 0x80, 0x200])),
                                       *(rnd.randrange(256) for _ in range(8))]))
        items_blob = bytes(16) + b''.join(items[i] for i in range(1, count))
        free = b''.join(bytes(14) + struct.pack('<H', 0x8000) for _ in range(count, 400))
        e.uc.mem_write(FS + ITEMS, items_blob + free)
        for t, p in props.items():
            e.uc.mem_write(BUF + PROPS + 13 * t, p)
        w(D + 0x7fb2, PROPS)
        w(D + 0x7fb4, SEGS['buf'])
        row = [rnd.choice([0, 0, rnd.randrange(1, count)]) for _ in range(48)]
        e.uc.mem_write(D + ROW, struct.pack('<48H', *row))
        hand = rnd.choice([0, rnd.randrange(1, count)])
        scroll = rnd.randrange(48)
        flags = rnd.choice([0, 0, 0x200, 0x4000])
        pressed = rnd.randrange(9)
        if what == 'click' and rnd.random() < 0.15:          # the one pair that makes a third thing
            here = rnd.randrange(1, count)
            row[(scroll + pressed) % 48] = here
            hand = rnd.choice([i for i in range(1, count) if i != here])
            for i, t in zip((hand, here), rnd.sample([0x119, 0xdc], 2)):
                items[i] = items[i][:12] + struct.pack('<H', t) + items[i][14:]
                props.setdefault(t, bytes(13))
                e.uc.mem_write(BUF + PROPS + 13 * t, props[t])
            e.uc.mem_write(FS + ITEMS + 16 * hand, items[hand])
            e.uc.mem_write(FS + ITEMS + 16 * here, items[here])
            e.uc.mem_write(D + ROW, struct.pack('<48H', *row))
        w(D + HAND, hand)
        w(D + SCROLL, scroll)
        w(D + 0x806a, flags)
        w(D + 0x3649, 2)
        for i in range(110):                  # short of DS:7fb2 (the kinds), 7fda, the row and the hand
            e.uc.mem_write(D + 0x7d82 + 4 * i, struct.pack('<HH', i + 1, 0x5000))
        e.uc.mem_write(FS + 0xb6, struct.pack('<HH', 5, 0x6000))
        args, call, extra = [], RUN[what], {}
        if what in ('click', 'arrow'):
            button = bytearray(0x40)
            extra = {'k': pressed if what == 'click' else rnd.choice([-1, 1]), 'shift': rnd.choice([0, 0x1000])}
            struct.pack_into('<h', button, 0x38, extra['k'])
            struct.pack_into('<H', button, 0x2e, extra['shift'])
            e.uc.mem_write(BUF + BUTTON, bytes(button))
            args = [BUTTON, SEGS['buf']]
        elif what == 'hand':
            args = [rnd.choice([0, rnd.randrange(1, count)])]
            extra = {'item': args[0]}
        elif what != 'row':
            a = {'f12': [], 'f15': [rnd.randrange(1, 40), rnd.randrange(65536), rnd.choice([0, rnd.randrange(65536)])],
                 'f73': [rnd.randrange(1, 40), rnd.randrange(65536), 0],
                 'f18': [rnd.choice([0, rnd.randrange(1, count), 0xffff]), rnd.choice([rnd.randrange(18), 30])]}[what]
            if what == 'f18' and a[1] in (12, 13, 14):
                pass
            extra = {'args': a}
            state = bytearray(0x80)
            for i, v in enumerate(a):
                struct.pack_into('<H', state, 0x2c + 2 * i, v & 0xffff)
            e.uc.mem_write(BUF + STATE, bytes(state))
            args = [STATE, SEGS['buf']]
        before = bytes(e.uc.mem_read(FS + ITEMS, 6400))
        e.calls_log = []
        ax = e.run(call, args, count=3000000)
        if ax is None:
            lost[what] += 1
            continue
        after = bytes(e.uc.mem_read(FS + ITEMS, 6400))
        out[what].append({'items': {i: items[i].hex() for i in items}, 'props': {t: p.hex() for t, p in props.items()},
                          'row': row, 'hand': hand, 'scroll': scroll, 'flags': flags, **extra,
                          'ax': ax if what.startswith('f') else 0,
                          'after': {'row': list(struct.unpack('<48H', e.uc.mem_read(D + ROW, 96))), 'hand': r(D + HAND), 'scroll': r(D + SCROLL),
                                    'items': [[i, after[16 * i:16 * i + 16].hex()] for i in range(400) if after[16 * i:16 * i + 16] != before[16 * i:16 * i + 16]]},
                          'calls': e.calls_log})
    path = HERE / 'vectors' / 'items.json.gz'
    path.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    print({k: len(v) for k, v in out.items()}, 'without verdict', lost, path.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

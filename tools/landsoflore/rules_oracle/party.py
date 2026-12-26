"""Adding a champion to the party (`2d74` +0x28, with the item maker `07bc:012d`) and the drawing of a member's panel
(`0a21:022b`, with its face, bars and hand icon) on made-up templates, records and items. Drawing, printing and the
face loader are stubs that note their arguments.

  <python with unicorn> party.py              -> vectors/party.json.gz
"""
import gzip
import json
import random
import struct

from oracle import DS, HERE, SEGS, X, Emu, unit

LOAD_SEG = X.load

rnd = random.Random('lol party')
ADD, PANEL = unit(0x2d74, 0x28), '0a21:022b'
FS, BUF = SEGS['fs'] * 16, SEGS['buf'] * 16
TEMPLATES = (LOAD_SEG + 0x2656) * 16
RECORDS, ITEMS, PROPS = 0x362d, 0x1cfd, 0x2000


def noted(name, keep=None):
    return lambda emu, a: emu.calls_log.append([name, *(a if keep is None else [a[i] for i in keep])])


def main():
    e = Emu()
    w = lambda at, v: e.uc.mem_write(at, struct.pack('<H', v & 0xffff))
    for where, n in (('2d46:0034', 2), ('07bc:047f', 5), ('0a21:0a0c', 0), ('0a21:0674', 4)):
        e.stub(where, None, n, noted(where, [0, 1] if where == '2d46:0034' else [0, 1] if where == '07bc:047f' else []))

    out = {'add': [], 'panel': [], 'lost': 0}
    for _ in range(300):
        e.reset()
        seed = rnd.randrange(1 << 32)
        e.uc.mem_write(DS * 16 + 0x3e0c, struct.pack('<I', seed))
        ids = rnd.sample(range(-20, 21), 9)
        templates = []
        for i in range(9):
            r = bytearray(rnd.randrange(256) for _ in range(0x82))
            r[14:16] = struct.pack('<h', ids[i])
            for k in range(11):
                r[0x50 + 2 * k:0x52 + 2 * k] = struct.pack('<H', rnd.choice([0, 0, rnd.randrange(1, 600)]))
            templates.append(bytes(r))
        e.uc.mem_write(TEMPLATES, b''.join(templates))
        party = [rnd.choice([0, 0, 1]) for _ in range(4)]
        for i, p in enumerate(party):
            e.uc.mem_write(FS + RECORDS + i * 0x82, struct.pack('<H', p))
        # 400 item records: the maker takes the first one marked free
        first = rnd.randrange(1, 40)
        free = [i == first or (i > first and rnd.random() < 0.8) for i in range(400)]
        items = b''.join(bytes(14) + struct.pack('<H', 0x8000 if free[i] else 0) for i in range(400))
        e.uc.mem_write(FS + ITEMS, items)
        wanted = rnd.choice([ids[rnd.randrange(9)]] * 9 + [99])
        e.calls_log = []
        r = e.run(ADD, [wanted & 0xffff], count=5000000)
        if r is None:
            out['lost'] += 1
            continue
        after = bytes(e.uc.mem_read(FS + RECORDS, 4 * 0x82))
        table = bytes(e.uc.mem_read(FS + ITEMS, 6400))
        made = [[i, table[16 * i:16 * i + 16].hex()] for i in range(400) if table[16 * i:16 * i + 16] != items[16 * i:16 * i + 16]]
        slot = sum(party)          # the program writes at the count, not at the first free place
        out['add'].append({'seed': seed, 'wanted': wanted, 'party': party, 'first': first, 'free': ''.join('01'[f] for f in free),
                           'templates': [t.hex() for t in templates], 'ax': r & 0xffff if isinstance(r, int) else r,
                           'record': after[slot * 0x82:(slot + 1) * 0x82].hex() if slot < 4 else '', 'slot': slot, 'made': made,
                           'calls': e.calls_log, 'seedAfter': struct.unpack('<I', e.uc.mem_read(DS * 16 + 0x3e0c, 4))[0]})

    e.unstub()
    # page, shape pointer, x, y, window, flags; flag 0x100 brings a shading table and a level
    shape = lambda emu, a: emu.calls_log.append(['shape', a[1], a[2], a[3], a[4], a[9] if a[6] & 0x100 else 0])
    for where, name, n, effect in (
            ('0845:0008', None, 7, noted('box')), ('0845:04ec', None, 2, lambda emu, a: (a[1] << 16) | a[0]),
            ('0845:0631', None, 2, None), ('0845:06f8', None, 1, lambda emu, a: 0x66660000 | a[0]),
            ('1f6c:0006', None, 6, noted('text', [0, 2, 3, 4])), ('1fd6:000a', None, 10, shape),
            ('1e54:0001', None, 5, noted('frame')), ('1e59:001d', None, 5, noted('fill')), ('1e30:0209', None, 5, noted('line')),
            ('1b63:0004', None, 5, noted('dim')), ('0845:07b3', None, 8, noted('number', [2, 3, 4, 7])),
            ('1dbc:0004', None, 8, noted('show', [2, 3, 4, 5])), ('1f2d:0002', None, 2, None), ('1e74:000f', None, 1, None),
            ('1ebc:00e7', None, 0, None), ('1ebc:00fe', None, 0, None),
            ('0845:122b', None, 3, lambda emu, a: emu.level)):
        e.stub(where, name, n, effect)
    for k in range(1800):
        e.reset()
        m = rnd.randrange(4)
        r = bytearray(rnd.randrange(256) for _ in range(0x82))
        r[0:2] = struct.pack('<H', rnd.choice([1, 1, 1, 0, 0x11, 0x81, 0x41, 5, 0x1009, 0x2001, rnd.randrange(65536)]))
        r[0x0d] = rnd.randrange(1, 10)
        r[0x10], r[0x11] = rnd.randrange(0, 12), rnd.choice([0, 0, rnd.randrange(0, 12)])
        top = lambda: rnd.choice([1, 2, 30, 100, rnd.randrange(1, 300), 0])
        for at in (0x39, 0x3d):
            mx = top()
            r[at:at + 4] = struct.pack('<2h', rnd.choice([0, 1, mx, mx // 2, mx // 2 + 1, rnd.randrange(-5, mx + 9)]), mx)
        r[0x41] = rnd.randrange(3)
        r[0x42:0x46] = struct.pack('<2h', rnd.choice([0, 0, rnd.randrange(1, 99)]), rnd.choice([0, 0, rnd.randrange(1, 99)]))
        hands = [rnd.choice([0, 0, rnd.randrange(1, 40)]) for _ in range(2)]
        r[0x50:0x54] = struct.pack('<2H', *hands)
        e.uc.mem_write(FS + RECORDS + m * 0x82, bytes(r))
        items = {}
        props = {}
        for h in hands:
            if h:
                t = rnd.randrange(30)
                items[h] = t
                props[t] = bytes([0, 0, rnd.randrange(40), 0, 0, 0, 0, 0, rnd.choice([0, 0, rnd.randrange(1, 200)]), 0, 0, 0, 0])
        for i, t in items.items():
            w(FS + ITEMS + 16 * i + 0x0c, t)
        for t, p in props.items():
            e.uc.mem_write(BUF + PROPS + 13 * t, p)
        e.uc.mem_write(DS * 16 + 0x7fb2, struct.pack('<HH', PROPS, SEGS['buf']))
        classes = bytes(rnd.choice([0x5a, rnd.randrange(0, 60)]) for _ in range(128))
        e.uc.mem_write((LOAD_SEG + 0x27b1) * 16 + 0x4d, classes)
        for i in range(160):
            e.uc.mem_write(FS + 0xa6 + 4 * i, struct.pack('<HH', i + 1, 0x6000))
        for f in range(28):
            e.uc.mem_write(DS * 16 + 0x4c06 + m * 0x70 + 4 * f, struct.pack('<HH', f + 1, 0x7000 + m))
        positions = [rnd.randrange(0, 260) for _ in range(4)]
        e.uc.mem_write(FS + 0x3625, struct.pack('<4H', *positions))
        state = {'window': rnd.choice([0, 0, 0, 1, 2]), 'current': rnd.randrange(4), 'count': rnd.randrange(1, 4),
                 'casting': rnd.choice([0, 1]), 'school': rnd.randrange(4)}
        w(DS * 16 + 0x7fd6, state['window'])
        e.uc.mem_write(DS * 16 + 0x7fe3, bytes([state['current']]))
        e.uc.mem_write(DS * 16 + 0x7fd9, bytes([0]))
        w(DS * 16 + 0x4d66, state['casting'])
        w(DS * 16 + 0x3649, 2)
        e.level = rnd.randrange(6)
        # the party's size, which the current member's frame asks for
        for i in range(4):
            if i != m:
                e.uc.mem_write(FS + RECORDS + i * 0x82, struct.pack('<H', 1 if (i < state['count']) else 0))
        e.calls_log = []
        if e.run(PANEL, [m], count=5000000) is None:
            out['lost'] += 1
            continue
        out['panel'].append({'member': m, 'record': bytes(r).hex(), 'items': items, 'props': {t: p.hex() for t, p in props.items()},
                             'classes': classes.hex(), 'positions': positions, 'level': e.level, **state, 'ops': e.calls_log,
                             'after': bytes(e.uc.mem_read(FS + RECORDS + m * 0x82 + 0x10, 1))[0]})

    path = HERE / 'vectors' / 'party.json.gz'
    path.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    print('add', len(out['add']), 'panel', len(out['panel']), 'without verdict', out['lost'],
          'drew', sum(bool(c['ops']) for c in out['panel']), path.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

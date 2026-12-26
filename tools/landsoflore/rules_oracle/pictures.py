"""The spells' pictures: the drawing calls of the thrown spell (`2d83:0020`) and the healing one (`2d18:002a`, with
`0845:0d5e` under the first), and the three pixel routines they need that the view does not (`1ddc:0026` with flags 5,
`19c9:1100`, `2ce1:0043`), all on made-up state.

  <python with unicorn> pictures.py        -> vectors/pictures.json.gz

The program's frame tables of the healing and the two see-through tables are overwritten with made-up bytes; no byte of
the user's files is in a vector. The waits' loops are run down as the timer interrupt would, the count noted first."""
import random
import struct

from unicorn import UC_HOOK_CODE

from oracle import BUF, DS, SEGS, X, Emu, addr, save

rnd = random.Random('lol spell pictures')
PIX = 0x7000                    # a made-up segment for pages and pixel tables (not one of the watched ones)
SCREEN, SRC, TABLE1, TABLE2 = 0xa0000, 0xb0000, 0xc8000, 0xca000
RECORDS, RECORD, PANELX = 0x362d, 0x82, 0x3625


def main():
    e = Emu()
    trace = []

    def note(name, pick, ret=None):
        def f(emu, a):
            v = pick(a)
            if v is not None:
                trace.append([name, *v])
            return ret(a) if ret else None
        return f

    out = []

    def s16(v):
        return v - 0x10000 if v & 0x8000 else v

    pages = {0: 0x50000000, 2: 0x52000000}
    kept = 0x54000000

    def copied(a):
        src, dst = a[0] | a[1] << 16, a[2] | a[3] << 16
        if dst == kept:
            assert src == pages[0]
            return ['keep']
        assert src == kept
        trace.append(['back', {v: k for k, v in pages.items()}[dst]])
        return None

    def stubs():
        e.unstub()
        for where in ('1ebc:00e7', '1ebc:00fe', '1ebc:0111', '1ebc:01ec', '0845:15d9', '2dfd:0025'):
            e.stub(where, None, 0)
        e.stub('215f:001d', None, 1, lambda emu, a: pages[a[0]])
        e.stub('215f:0003', None, 1, lambda emu, a: 0x56000000)
        e.stub('0845:04ec', None, 2, lambda emu, a: a[0] | a[1] << 16)
        e.stub('2279:025b', None, 6, lambda emu, a: (lambda v: trace.append(v) if v else None)(copied(a)))
        e.stub('0845:08aa', None, 0, note('view', lambda a: []))
        e.stub('067a:0401', None, 2, note('cry', lambda a: [a[0]]))
        e.stub('1dbc:0004', None, 8, note('copy', lambda a: [s16(a[0]), s16(a[1]), s16(a[2]), s16(a[3]), a[4], a[5], a[6], a[7]]))
        e.stub('1e74:000f', None, 1, note('page', lambda a: [a[0]], lambda a: 0))
        e.stub('1e59:001d', None, 5, note('fill', lambda a: [a[0], a[1], a[2], a[3]]))
        e.stub('0a21:022b', None, 1, note('panel', lambda a: [a[0]]))
        e.stub('0bbc:0365', None, 4, note('cure', lambda a: [(a[0] - RECORDS) // RECORD, a[2], a[3]]))
        e.stub('070c:0a8f', None, 3, note('heal', lambda a: [a[0], s16(a[1])]))

        def animation(emu, a):
            handle, frame, x, y = a[0] | a[1] << 16, a[2], s16(a[3]), s16(a[4])
            assert a[5] == 2 and a[6] == 0x5000, (a[5], hex(a[6]))
            trace.append(['wsa', (handle & 0xffff) // 0x100, frame, x, y])
        e.stub('2dfd:002a', None, 11, animation)
        e.stub('2dfd:0020', None, 6, lambda emu, a: (BUF << 16) | (0x100 if a[0] == 0x126c else 0x200))

        def shape(emu, a):
            page, far, x, y = a[0], a[1] | a[2] << 16, s16(a[3]), s16(a[4])
            if far >> 16 == 0x1111:
                assert page == 2 and a[5] == 0 and a[6] == 0x1000, (page, a[5], a[6])
                trace.append(['shape', (far & 0xffff), x, y])
            else:
                assert far >> 16 == 0x2222 and x == 0 and y == 0 and a[6] == 0
                trace.append(['small', far & 0xffff])
        e.stub('1fd6:000a', None, 7, shape)

        def tinted(emu, a):
            # (page, sx, sy, dst page, x, y, w, h, window, flag, table)
            assert a[1] == 0 and a[2] == 0 and a[3] == 2 and a[8] == 0 and a[10] == 0x50 and a[11] == 0x25fd + X.load
            trace.append(['tint', s16(a[4]), s16(a[5]), a[6], a[7]])
        e.stub('19c9:1100', None, 12, tinted)

    def waited(uc, a, size, ud):
        n = struct.unpack('<I', uc.mem_read(DS * 16 + 0x3850, 4))[0]
        if n:
            trace.append(['wait', n])
            uc.mem_write(DS * 16 + 0x3850, bytes(4))
    for where, at in (('2d83:0020', 0x35e), ('2d18:002a', 0x5b0)):
        a = addr(where)[0] * 16 + at
        e.uc.hook_add(UC_HOOK_CODE, waited, None, a, a)
    s, _ = addr('0845:0d5e')
    e.uc.hook_add(UC_HOOK_CODE, waited, None, s * 16 + 0xecc, s * 16 + 0xecc)

    seg35 = 0x25fd + X.load
    pristine35 = bytes(e.uc.mem_read(seg35 * 16, 0x60))

    def party():
        members = []
        for m in range(4):
            present = m == 0 or rnd.random() < 0.6
            most = rnd.choice([20, 60, 200, 700])
            have = rnd.randrange(-5, most + 1)
            x = rnd.choice([11, 79, 147, 215]) if m else rnd.choice([11, 45, 79])
            e.poke16('fs', RECORDS + RECORD * m, 1 if present else 0)
            e.poke16('fs', RECORDS + RECORD * m + 0x39, have)
            e.poke16('fs', RECORDS + RECORD * m + 0x3b, most)
            e.poke16('fs', PANELX + 2 * m, x)
            members.append(dict(present=present, hp=have, most=most, x=x))
        return members

    lost = 0
    # ---- the healing
    for k in range(70):
        e.reset()
        stubs()
        trace.clear()
        members = party()
        large = [[rnd.randrange(4) for _ in range(16)] for _ in range(2)]
        small = [[rnd.randrange(16) for _ in range(16)] for _ in range(3)]
        e.uc.mem_write(seg35 * 16, bytes(sum(large, []) + sum(small, [])))
        e.poke('ds', 0x0b0a, struct.pack('<H', 1))
        for i in range(4):
            e.poke('ds', 0x0afa + 4 * i, struct.pack('<HH', i, 0x1111))
        for i in range(16):
            e.poke('ds', 0x0aba + 4 * i, struct.pack('<HH', i, 0x2222))
        target = rnd.choice([-1, -1, 0, rnd.randrange(4)])
        power = rnd.choice([0, 1, 2, 3, 3, 9, 30])
        if e.run('2d18:002a', [target, power], 3000000) is None:
            lost += 1
            continue
        out.append(dict(u='heal', target=target, power=power, members=members, large=large, small=small, t=list(trace)))
    e.uc.mem_write(seg35 * 16, pristine35)

    # ---- the thrown spell
    for k in range(120):
        e.reset()
        stubs()
        trace.clear()
        e.poke('ds', 0x4d5a, struct.pack('<I', kept))
        members = party()
        depth, target = rnd.randrange(5), rnd.choice([0xffff, 0x8001, 0x8005])
        e.stub('0845:0c7e', None, 5, lambda emu, a: depth)
        e.stub('070c:027a', None, 2, lambda emu, a: target)
        e.stub('2d8a:0020', None, 4, note('harm', lambda a: []))
        heads = []
        for n in (1, 2):
            head = dict(count=rnd.choice([3, 7, 8, 48]), x=0, y=0, w=rnd.choice([8, 40, 56, 176, 200]), h=rnd.choice([8, 42, 67, 120, 130]))
            e.uc.mem_write(BUF * 16 + 0x100 * n, struct.pack('<6H', 0, head['count'], 0, 0, head['w'], head['h']))
            heads.append(head)
        seed = rnd.randbytes(4)
        e.poke('ds', 0x3e0c, seed)
        caster, power = rnd.randrange(4), rnd.randrange(4)
        if e.run('2d83:0020', [power, caster], 3000000) is None:
            lost += 1
            continue
        out.append(dict(u='spark', caster=caster, power=power, x=members[caster]['x'], depth=depth, struck=target != 0xffff,
                        heads=heads, seed=struct.unpack('<I', seed)[0],
                        after=struct.unpack('<I', e.uc.mem_read(DS * 16 + 0x3e0c, 4))[0], t=list(trace)))

    pixels(e, out)
    save('pictures', out, lost)


def pixels(e, out):
    """the three routines on made-up bytes; the screen begins as (at * 7 + 3) & 255 on both sides"""
    start = bytes((i * 7 + 3) & 255 for i in range(320 * 200))

    def changed():
        now = bytes(e.uc.mem_read(SCREEN, 320 * 200))
        return [[i, now[i]] for i in range(320 * 200) if now[i] != start[i]]

    def setup():
        e.reset()
        e.unstub()
        e.uc.mem_write(SCREEN, start)
        e.uc.mem_write(SCREEN + 320 * 200, bytes(16))
        e.stub('215f:001d', None, 1, lambda emu, a: (SCREEN >> 4) << 16)
        e.poke('ds', 0x1f3b, struct.pack('<4H', 0, 0, 40, 200))
        e.uc.mem_write(SRC + 0x8000, b''.join(struct.pack('<H', y * 320 & 0xffff) for y in range(200)))
        e.poke('ds', 0x3940, struct.pack('<HH', 0x8000, SRC >> 4))

    # 1ddc:0026, flags 5
    for k in range(40):
        setup()
        w, h = rnd.choice([1, 5, 16, 23]), rnd.choice([1, 4, 11])
        x, y = rnd.randrange(0, 320 - w), rnd.randrange(0, 200 - h)
        frame = bytes(rnd.choice([0, 0, rnd.randrange(1, 256)]) for _ in range(w * h))
        rows = 3
        tlc = bytes(rnd.choice([0xff, 0xff, rnd.randrange(rows)]) for _ in range(256)) + rnd.randbytes(256 * rows)
        e.uc.mem_write(SRC, frame)
        e.uc.mem_write(TABLE1, tlc[:256])
        e.uc.mem_write(TABLE2, tlc[256:])
        args = [x, y, w, h, 0, 5, 0, SRC >> 4, 0, 0, TABLE1 >> 4, 0, TABLE2 >> 4]
        if e.run('1ddc:0026', args) is None:
            continue
        out.append(dict(u='blit', x=x, y=y, w=w, h=h, frame=frame.hex(), tlc=tlc.hex(), out=changed()))

    # 19c9:1100
    for k in range(30):
        setup()
        w, h = rnd.choice([8, 32]), rnd.choice([4, 32])
        x, y = rnd.randrange(0, 320 - w), rnd.randrange(0, 200 - h)
        shape = bytes(rnd.choice([0, rnd.randrange(1, 256)]) for _ in range(w * h))
        page = bytearray(320 * h)
        for row in range(h):
            page[320 * row:320 * row + w] = shape[w * row:w * row + w]
        table = rnd.randbytes(256)
        e.uc.mem_write(SRC, bytes(page))
        e.uc.mem_write(TABLE1, table)
        src_page, dst_page = 4, 2
        e.unstub()
        e.stub('215f:001d', None, 1, lambda emu, a: ((SCREEN >> 4) << 16) if a[0] == dst_page else ((SRC >> 4) << 16))
        args = [src_page, 0, 0, dst_page, x, y, w, h, 0, 0, 0, TABLE1 >> 4]
        if e.run('19c9:1100', args) is None:
            continue
        out.append(dict(u='tint', x=x, y=y, w=w, h=h, shape=shape.hex(), table=table.hex(), out=changed()))

    # 2ce1:0043
    for k in range(25):
        setup()
        pal = bytes(rnd.choice([0, 63, rnd.randrange(64)]) for _ in range(768))
        mul, add = rnd.choice([52, 64, 10, rnd.randrange(65)]), [rnd.choice([0, 22, 20, rnd.randrange(40)]) for _ in range(3)]
        e.uc.mem_write(SRC, pal)
        if e.run('2ce1:0043', [0, SRC >> 4, 0, TABLE1 >> 4, mul, *add, 0x100, 1], 3000000) is None:
            continue
        out.append(dict(u='table', palette=pal.hex(), mul=mul, add=add, out=bytes(e.uc.mem_read(TABLE1, 256)).hex()))


if __name__ == '__main__':
    main()

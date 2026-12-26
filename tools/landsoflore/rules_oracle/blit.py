"""The program's painting routines on made-up shapes, tiles and palettes: the shape drawer `1fd6:000a`, the tile
blitter `1aff:00b9` and the shade table routine `1b43:0109`. A vector holds the made-up input and a hash of what the
program painted.

  <python with unicorn> blit.py            -> vectors/blit.json.gz
"""
import gzip
import hashlib
import json
import random
import struct
from pathlib import Path

from unicorn import UC_HOOK_CODE

from oracle import BUF, DS, HERE, X, Emu, addr

SHADOW_AT = 0x8200
SCREEN = 0xa000                  # a made-up page segment
ROWS_AT, SHAPE_AT, SHADE_AT, PAL_AT, OUT_AT = 0x100, 0x1000, 0x8000, 0x9000, 0x9400
TILES = 0x7000                   # segment of the made-up tile pixels
rnd = random.Random('lol blit')


def painter():
    """an emulator set up for the two painters"""
    e = Emu()
    e.uc.mem_write(DS * 16 + 0x364b, struct.pack('<H', SCREEN) * 16)          # the page segments
    e.uc.mem_write(BUF * 16 + ROWS_AT, b''.join(struct.pack('<H', y * 320) for y in range(200)))
    e.uc.mem_write(DS * 16 + 0x3940, struct.pack('<HH', ROWS_AT, BUF))        # the row offsets
    e.stub('226d:0007', None, 2, lambda emu, a: a[0] | (a[1] << 16))          # locking a pointer
    e.stub('226d:004e', None, 2)
    e.calls, e.answers, e.inputs = [], [], []
    return e


def screen(e):
    return bytes(e.uc.mem_read(SCREEN * 16, 64000))


def clear(e, v=0):
    e.uc.mem_write(SCREEN * 16, bytes([v]) * 64000)


def draw_shape(e, shape, x, y, win, mirror, shade, sw, sh):
    """`shape` is the record as it lies in a shape file; `shade` 256 bytes"""
    e.uc.mem_write(BUF * 16 + SHAPE_AT, shape)
    e.uc.mem_write(BUF * 16 + SHADE_AT, shade)
    e.uc.mem_write(DS * 16 + 0x1f3b + 16 * 13, struct.pack('<4H', *(v & 0xffff for v in win)))
    args = [0, SHAPE_AT, BUF, x, y, 13, 0x105 if mirror else 0x104, SHADE_AT, BUF, 1, sw, sh]
    return e.run('1fd6:000a', args, count=3000000)


def draw_item(e, shape, x, y, win, shade, sw, sh, shadow, value, flags=0):
    """an item on the floor: flags 0x2124, or 0xa124 with a table of one colour for the pick page"""
    e.uc.mem_write(BUF * 16 + SHAPE_AT, shape)
    e.uc.mem_write(BUF * 16 + SHADE_AT, shade)
    e.uc.mem_write(BUF * 16 + SHADOW_AT, shadow)
    e.uc.mem_write(DS * 16 + 0x1f3b + 16 * 13, struct.pack('<4H', *(v & 0xffff for v in win)))
    extra = []
    if value is not None:
        e.uc.mem_write(DS * 16 + 0x500, bytes([value]) * 15)
        extra = [0x4ff, DS]
    args = [0, SHAPE_AT, BUF, x, y, 13, 0x2124 | flags | (0x8000 if extra else 0), *extra, SHADE_AT, BUF, 1, sw, sh, SHADOW_AT, BUF]
    return e.run('1fd6:000a', args, count=3000000)


GHOST_ROWS, FRAME_AT = 0xc000, 0xb800


def draw_monster(e, shape, x, y, win, flags, frame, shade, count, ghost, sw, sh, shadow):
    """a monster's body or part: `flags` from the view's pass, with the arguments they ask for"""
    e.uc.mem_write(BUF * 16 + SHAPE_AT, shape)
    e.uc.mem_write(BUF * 16 + SHADE_AT, shade)
    e.uc.mem_write(BUF * 16 + SHADOW_AT, shadow)
    e.uc.mem_write(BUF * 16 + GHOST_ROWS, ghost)
    e.uc.mem_write(DS * 16 + 0x1f3b + 16 * 13, struct.pack('<4H', *(v & 0xffff for v in win)))
    args = [0, SHAPE_AT, BUF, x, y, 13, flags]
    if flags & 0x8000:
        e.uc.mem_write(BUF * 16 + FRAME_AT, frame)
        args += [FRAME_AT, BUF]
    args += [SHADE_AT, BUF, count]
    if flags & 0x1000:
        args += [GHOST_ROWS, BUF, GHOST_ROWS + 256, BUF]
    args += [sw, sh]
    if flags & 0x2000:
        args += [SHADOW_AT, BUF]
    return e.run('1fd6:000a', args, count=3000000)


def monsters(e, out):
    """the flag words of the monster pass"""
    out['monsters'] = []
    for k in range(750):
        shape, record = made_shape()
        if shape['table'] is None:
            continue
        table = bytearray(bytes.fromhex(shape['table']))
        for i in rnd.sample(range(1, 16), rnd.randrange(0, 3)):
            table[i] = rnd.choice([0xff, 0])
        record = record[:10] + bytes(table) + record[26:]
        shape['table'] = table.hex()
        ghosted = k % 3 == 0
        # (no see-through part: with a light table the program's routine for it leaves two words on the stack)
        part = k % 4 == 0 and not ghosted
        count = rnd.choice([1, 1, 0]) if not ghosted else rnd.choice([0, 0, 1])
        flags = (0x104 if part else 0x2124) | (0x1000 if ghosted else 0) | rnd.randrange(2)
        frame = None
        if not part and rnd.random() < 0.4:
            flags |= 0x8000
            frame = bytes([0] + [rnd.randrange(256) for _ in range(15)])
        shade = bytes([0] + [rnd.choice([rnd.randrange(1, 256)] * 9 + [0]) for _ in range(254)] + [255])
        shadow = bytes(rnd.randrange(1, 255) for _ in range(256))
        rows = bytes(rnd.choice([0xff, 0x80, rnd.randrange(20)]) for _ in range(256))
        ghost = rows + bytes(rnd.getrandbits(8) for _ in range(512)) * 10
        sw = sh = rnd.choice([0x100, 0x80, 0xc0, 0x60, 0x40, rnd.randrange(1, 0x180)])
        x, y = rnd.randrange(60, 340), rnd.randrange(-20, 160)
        win = (14, 0, 22, 120)
        clear(e, 9)
        if draw_monster(e, record, x, y, win, flags, frame, shade, count, ghost, sw, sh, shadow) is None:
            out['lost'] += 1
            continue
        p = screen(e)
        out['monsters'].append({**shape, 'x': x, 'y': y, 'win': win, 'flags': flags, 'frame': frame and frame.hex(),
                                'shade': shade.hex(), 'count': count, 'rows': rows.hex(), 'ghost': ghost[256:768].hex(),
                                'shadow': shadow.hex(), 'sw': sw, 'sh': sh, 'n': sum(1 for b in p if b != 9),
                                'r': hashlib.sha1(p).hexdigest()})


def run_tiles(e, words, tiles, base, lut):
    """`words` 660 layer words, `tiles` 32 bytes each, `base` a byte per tile, `lut` 128 bytes"""
    e.uc.mem_write(TILES * 16, tiles)
    e.uc.mem_write(BUF * 16 + OUT_AT, base)
    seg, _ = addr('1aff:0039')
    e.uc.mem_write(seg * 16 + 0x39, lut)
    e.uc.mem_write(DS * 16 + 0x404c, struct.pack('<660H', *words))
    return e.run('1aff:00b9', [0, TILES, 0x404c, DS, OUT_AT, BUF, 0], count=3000000)


def made_shape():
    w, h = rnd.choice([1, 2, 7, 16, 31, 64, 100, 170]), rnd.choice([1, 2, 5, 16, 40, 100])
    table = bytes([0] + [rnd.randrange(1, 256) for _ in range(15)]) if rnd.random() < 0.5 else None
    colours = 16 if table else 256
    data = bytearray()
    for _ in range(h):
        x = 0
        while x < w:
            if rnd.random() < 0.35:
                n = rnd.randrange(1, min(w - x, 60) + 1)
                data += bytes([0, n])
                x += n
            else:
                data.append(rnd.randrange(1, colours))
                x += 1
    flags = 2 | (1 if table else 0)
    body = (table or b'') + bytes(data)
    record = struct.pack('<HBHBHH', flags, h, w, h, 10 + len(body), len(data)) + body
    return {'w': w, 'h': h, 'table': table and table.hex(), 'data': bytes(data).hex()}, record


def main():
    e = painter()
    out = {'shapes': [], 'tiles': [], 'fade': [], 'items': [], 'lost': 0}
    for k in range(1500):
        shape, record = made_shape()
        win = (rnd.choice([14, 14, rnd.randrange(14, 30)]), rnd.choice([0, 0, rnd.randrange(60)]),
               rnd.choice([22, 22, rnd.randrange(-2, 23)]), rnd.choice([120, 120, rnd.randrange(0, 100)]))
        sw, sh = (rnd.choice([0x100, 0x100, 0x80, 0xc0, 0x60, 0x40, rnd.randrange(1, 0x200)]) for _ in 'ab')
        x, y = rnd.randrange(30, 310), rnd.randrange(-60, 130)
        shade = None if rnd.random() < 0.6 else bytes([0] + [rnd.choice([0, rnd.randrange(256)]) if rnd.random() < 0.05
                                                            else rnd.randrange(1, 256) for _ in range(255)])
        mirror = rnd.random() < 0.5
        clear(e)
        if draw_shape(e, record, x, y, win, mirror, shade or bytes(range(256)), sw, sh) is None:
            out['lost'] += 1
            continue
        p = screen(e)
        out['shapes'].append({**shape, 'x': x, 'y': y, 'win': win, 'mirror': mirror, 'shade': shade and shade.hex(),
                              'sw': sw, 'sh': sh, 'n': sum(1 for b in p if b), 'r': hashlib.sha1(p).hexdigest()})
    for k in range(400):
        shape, record = made_shape()
        if shape['table'] is None:
            continue
        table = bytearray.fromhex(shape['table'])
        for i in rnd.sample(range(1, 16), rnd.randrange(0, 4)):
            table[i] = 0xff                          # the colour that darkens
        record = record[:10] + bytes(table) + record[26:]
        shape['table'] = table.hex()
        win = (14, 0, 22, 120)
        sw = sh = rnd.choice([0x100, 0x80, 0xc0, 0x60, 0x40, rnd.randrange(1, 0x140), 0])
        x, y = rnd.randrange(60, 340), rnd.randrange(-20, 160)
        shade = bytes([0] + [rnd.randrange(1, 256) for _ in range(254)] + [255])
        shadow = bytes(rnd.randrange(1, 255) for _ in range(256))
        value = rnd.choice([None, None, rnd.randrange(1, 140)])
        # a thing in flight may be mirrored (1) or upside down (2); taken from the count, not from the generator
        flags = k % 4
        clear(e, 9)
        if draw_item(e, record, x, y, win, shade, sw, sh, shadow, value, flags) is None:
            out['lost'] += 1
            continue
        p = screen(e)
        out['items'].append({**shape, 'x': x, 'y': y, 'win': win, 'shade': shade.hex(), 'shadow': shadow.hex(), 'value': value, 'flags': flags,
                             'sw': sw, 'sh': sh, 'n': sum(1 for b in p if b != 9), 'r': hashlib.sha1(p).hexdigest()})
    for k in range(12):
        n = 24
        tiles = bytes(rnd.choice([0, rnd.randrange(256)]) for _ in range(32 * n))
        base = bytes(rnd.randrange(8) * 16 for _ in range(n))
        lut = bytes([0] + [rnd.choice([0] + [rnd.randrange(128)] * 5) for _ in range(127)])
        words = []
        for i in range(660):
            w = rnd.randrange(n)
            if rnd.random() < 0.4:
                w |= 0x4000
            if i < 330:
                if rnd.random() < 0.4:
                    w = rnd.choice([0, 0, 0x4000])
                elif rnd.random() < 0.3:
                    w |= 0x8000
            words.append(w)
        clear(e, 7)
        if run_tiles(e, words, tiles, base, lut) is None:
            out['lost'] += 1
            continue
        out['tiles'].append({'words': words, 'tiles': tiles.hex(), 'base': base.hex(), 'lut': lut.hex(),
                             'r': hashlib.sha1(screen(e)).hexdigest()})
    for k in range(40):
        pal = bytes(rnd.randrange(64) for _ in range(768))
        colour = rnd.choice([0, rnd.randrange(128)])
        ratio = rnd.choice([0, 255, 0x100, rnd.randrange(256), rnd.randrange(256)])
        e.uc.mem_write(BUF * 16 + PAL_AT - 0x400, pal)
        e.uc.mem_write(BUF * 16 + OUT_AT, bytes(256))
        if e.run('1b43:0109', [PAL_AT - 0x400, BUF, OUT_AT, BUF, colour, ratio], count=3000000) is None:
            out['lost'] += 1
            continue
        out['fade'].append({'pal': pal.hex(), 'colour': colour, 'ratio': ratio,
                            'table': bytes(e.uc.mem_read(BUF * 16 + OUT_AT, 255)).hex()})
    monsters(e, out)
    path = HERE / 'vectors' / 'blit.json.gz'
    path.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    print(f"{len(out['shapes'])} shapes ({sum(1 for v in out['shapes'] if v['n'])} painted something),"
          f" {len(out['items'])} items ({sum(1 for v in out['items'] if v['n'])} painted something), {len(out['monsters'])} monster shapes ({sum(1 for v in out['monsters'] if v['n'])}), {len(out['tiles'])} tile layers, {len(out['fade'])} shade tables, {out['lost']} without verdict,"
          f' {path.stat().st_size} bytes')


if __name__ == '__main__':
    main()

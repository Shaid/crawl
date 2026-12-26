"""The program's tile blitter and shape drawer on the draw lists of the user's levels, against the remake's picture
(`npx tsx tools/landsoflore/paint-census.ts` first). The shade tables are made by the program's routine too. Prints
counts only. `--null` paints every shape one column to the right. `--clear-unpack`
empties the program's unpacking buffer before each shape.

  <python with unicorn> paint_levels.py [--null] [--clear-unpack] [--from N --to M]
"""
import base64
import hashlib
import json
import struct
import sys

from blit import OUT_AT, ROWS_AT, SCREEN, TILES, painter
from oracle import BUF, DS, FAR, HERE, addr

data = json.loads((HERE.parents[2] / 'build/lol-remake/paint-census.json').read_text())
null = '--null' in sys.argv
clear = '--clear-unpack' in sys.argv
arg = lambda name, d: int(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else d
jobs = data['jobs'][arg('--from', 0):arg('--to', len(data['jobs']))]
b = base64.b64decode
SHAPE, UNPACK, PAL, TABLES = 0xb000, 0xc000, 0x9000, 0xd000
e = painter()
e.uc.mem_write(DS * 16 + 0x35ac, struct.pack('<HH', 0, UNPACK))          # the buffer packed shapes are unpacked into
lut_seg = addr('1aff:0039')[0]
loaded, tables = None, {}


def shade_tables(name, palette, colour, weight):
    """the eight tables of a level: 1b43:0109 per level, the percent as 2d2c:062b works it out"""
    e.uc.mem_write(BUF * 16 + PAL, palette + palette)
    out = []
    for level in range(7):
        percent = max(0, 100 - level * weight)
        e.uc.mem_write(BUF * 16 + OUT_AT, bytes(256))
        assert e.run('1b43:0109', [PAL, BUF, OUT_AT, BUF, colour, percent * 255 // 100], count=3000000) is not None
        t = bytearray(e.uc.mem_read(BUF * 16 + OUT_AT, 256))
        out.append(bytes((0 if t[i] == 255 else t[i]) if i < 128 else i for i in range(256)))
    out.append(bytes(range(256)))
    return out


VSEG, ROWS, FRAME = 0xe000, 0xc000, 0xf000     # a free segment: frame records, ghost tables, one variant table
made = {}


def variant_tables(st, file):
    """the program's own routine on a file's sixteen frames and its strip of colours (58bb:09cb)"""
    if file not in made:
        records = [b(r) for r in st['shapes'][file]]
        if len(records) < 17:                        # no strip of colours: a variant is the frame's own colours
            made[file] = [rec[11:11 + rec[10]] * 8 for rec in records]
            return made[file]
        for i in range(16):
            e.uc.mem_write(VSEG * 16 + 0x800 * i, records[i])
            e.uc.mem_write(FAR * 16 + 0x4ca + 4 * i, struct.pack('<HH', 0x800 * i, VSEG))
            e.uc.mem_write(FAR * 16 + 0x40a + 4 * i, struct.pack('<HH', 0x8000 + 0x400 * i, VSEG))
        e.uc.mem_write(SHAPE * 16, records[16])
        e.uc.mem_write(DS * 16 + 0x7fcc, struct.pack('<HH', 0, SCREEN))
        assert e.run((0x68bb, 0x09cb), [0, 0, SHAPE], count=20000000) is not None
        made[file] = [bytes(e.uc.mem_read(VSEG * 16 + 0x8000 + 0x400 * i, 8 * records[i][10])) for i in range(16)]
    return made[file]


equal = different = lost = shapes = 0
bad = set()
kinds = __import__('collections').Counter()
for job in jobs:
    st = data['sets'][job['set']]
    if loaded != job['set']:
        loaded = job['set']
        e.uc.mem_write(TILES * 16, b(st['tiles']))
        e.uc.mem_write(BUF * 16 + OUT_AT + 0x200, b(st['base']))
        e.uc.mem_write(lut_seg * 16 + 0x39, b(st['lut']))
    key = (job['set'], *job['shade'])
    if key not in tables:
        tables[key] = shade_tables(job['set'], b(st['palette']), *job['shade'])
    e.uc.mem_write(TABLES * 16, b''.join(tables[key]))
    for op in job['ops']:                            # first: making the tables clears a page
        if op[0] == 'shape' and op[10]:
            variant_tables(st, op[10][0])
    e.uc.mem_write(SCREEN * 16, bytes(64000))
    e.uc.mem_write(DS * 16 + 0x404c, b(job['words']))
    ok = e.run('1aff:00b9', [0, TILES, 0x404c, DS, OUT_AT + 0x200, BUF, 0], count=3000000) is not None
    window = (14, 0, 22, 120)
    for op in job['ops']:
        if not ok:
            break
        if op[0] == 'clip':
            window = op[1:]
            continue
        _, file, index, x, y, flags, table, sw, sh, count, variant = op
        frame_table = None
        if variant:
            vfile, vframe, at = variant
            record = b(st['shapes'][file][index])
            frame_table = variant_tables(st, vfile)[vframe][at:at + record[10]]
        e.uc.mem_write(SHAPE * 16, b(st['shapes'][file][index]))
        if clear:                                    # else a short stream reads what the last packed shape left there
            e.uc.mem_write(UNPACK * 16, bytes(0x8000))
        e.uc.mem_write(DS * 16 + 0x1f3b + 16 * 13, struct.pack('<4H', *(v & 0xffff for v in window)))
        level = table - 1 if table else 7
        args = [0, 0, SHAPE, x + null, y, 13, flags]
        if frame_table is not None:
            e.uc.mem_write(VSEG * 16 + FRAME, frame_table)
            args += [FRAME, VSEG]
        args += [256 * level, TABLES, 1 if count is None else count]
        if flags & 0x1000:                               # see-through: the level's .TLC
            e.uc.mem_write(VSEG * 16 + ROWS, b(data['tlcs'][str(job['level'])]))
            args += [ROWS, VSEG, ROWS + 256, VSEG]
        args += [sw, sh]
        if flags & 0x2000:                               # on the floor: the table that darkens under it
            args += [256 * 4, TABLES]
        ok = e.run('1fd6:000a', args, count=80000000) is not None
        shapes += 1
    if not ok:
        lost += 1
        continue
    screen = bytes(e.uc.mem_read(SCREEN * 16, 64000))
    picture = b''.join(screen[y * 320 + 112:y * 320 + 288] for y in range(120))
    if hashlib.sha1(picture).hexdigest() == job['r']:
        equal += 1
    else:
        different += 1
        bad.add(job['level'])
        print('different: job', data['jobs'].index(job), 'level', job['level'], flush=True)
        kinds.update(hex(o[5]) + ('v' if o[10] else '') for o in job['ops'] if o[0] == 'shape' and o[9] is not None)
if different:
    print('monster flag words in the different pictures:', dict(kinds))
print(f'pictures: {equal} equal, {different} different, {lost} without verdict ({shapes} shapes painted by the program);'
      f' levels with a difference: {sorted(bad)}')

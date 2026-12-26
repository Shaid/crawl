"""The program's text routines on made-up strings, fonts and windows: unpacking (`212a:00e5`, `212a:0005`), line
drawing (`1f6c:0006`), the printer's line breaking and scrolling (`14b3:0284`; its drawing calls are stubs that are
logged) and the answer buttons' places (`13e8:0903`).

  <python with unicorn> text.py            -> vectors/text.json.gz

The stubbed calls (draw a line, fill, move a block, hide and show the pointer, the reader's "more" routine) only draw
or wait: nothing the printer reads is written by them.
"""
import gzip
import hashlib
import json
import random
import struct

from blit import SCREEN, clear, painter, screen
from oracle import BUF, DS, HERE, addr

FONT, SRC, DST, MORE = 0xb000, 0x2000, 0x3000, (BUF, 0x0f00)
rnd = random.Random('lol text')


def made_font():
    height, top_w = rnd.choice([6, 8, 9]), 8
    widths = [rnd.randrange(1, top_w + 1) for _ in range(128)]
    head = 14 + 16
    info, offs, wid, hts = head, head + 6, head + 6 + 256, head + 6 + 256 + 128
    body = bytearray()
    offsets, heights = [], []
    start = hts + 256
    for c in range(128):
        top = rnd.randrange(0, 3)
        rows = rnd.randrange(0, height - top + 1)
        offsets.append(0 if not rows or rnd.random() < 0.03 else start + len(body))
        heights += [top, rows]
        body += bytes(rnd.randrange(256) for _ in range((widths[c] + 1) // 2 * rows))
    colours = bytes([0, 1] + [rnd.choice([0, rnd.randrange(256)]) for _ in range(14)])
    data = (struct.pack('<7H', start + len(body), 0x0500, info, offs, wid, 0, hts) + colours
            + bytes([0, 0, 0, 0, height, top_w]) + struct.pack('<128H', *offsets) + bytes(widths) + bytes(heights) + body)
    assert len(data) == start + len(body)
    return data


def set_font(e, font, letter, line):
    e.uc.mem_write(FONT * 16, font)
    e.uc.mem_write(DS * 16 + 0x3624, struct.pack('<H', letter))
    e.uc.mem_write(DS * 16 + 0x3626, struct.pack('<H', line))
    assert e.run('1f2d:0002', [0, FONT]) is not None


def words(n):
    out = bytearray()
    for _ in range(n):
        out += bytes(rnd.randrange(97, 123) for _ in range(rnd.choice([1, 2, 3, 4, 5, 6, 8, 12, 30])))
        out += rnd.choice([b' ', b' ', b' ', b' ', b'  ', b'\r', b'.', b', '])
    return bytes(out[:rnd.choice([len(out), len(out), max(1, len(out) - 1)])])


def cstr(e, seg, ofs):
    m = bytes(e.uc.mem_read(seg * 16 + ofs, 600))
    return m[:m.index(0)]


def main():
    e = painter()
    out = {'unpack': [], 'draw': [], 'print': [], 'buttons': [], 'lost': 0}

    for _ in range(300):
        firsts = bytes(rnd.choice([27, rnd.randrange(32, 127)]) if rnd.random() < 0.1 else rnd.randrange(32, 127) for _ in range(16))
        seconds = bytes(rnd.randrange(1, 128) for _ in range(128))
        raw = bytes(rnd.choice([27, rnd.randrange(1, 128), rnd.randrange(128, 256)]) for _ in range(rnd.randrange(1, 60)))
        e.uc.mem_write(DS * 16 + 0x38b0, firsts)
        e.uc.mem_write(DS * 16 + 0x38c0, seconds)
        e.uc.mem_write(BUF * 16 + SRC, raw + bytes(2))
        e.uc.mem_write(BUF * 16 + DST, bytes(400))
        if e.run('212a:00e5', [SRC, BUF, DST, BUF]) is None or e.run('212a:0005', [DST, BUF, DST, BUF]) is None:
            out['lost'] += 1
            continue
        out['unpack'].append({'firsts': firsts.hex(), 'seconds': seconds.hex(), 'raw': raw.hex(), 'out': cstr(e, BUF, DST).hex()})

    for _ in range(220):
        font, letter, line = made_font(), rnd.choice([0, 0, 1, -1 & 0xffff]), rnd.choice([0, 0, 2])
        set_font(e, font, letter, line)
        text = bytes(rnd.choice([13, rnd.randrange(32, 128), rnd.randrange(32, 128), rnd.randrange(32, 128)])
                     for _ in range(rnd.randrange(1, 45))).replace(b'\x7f', b'a')
        x, y = rnd.choice([rnd.randrange(0, 330), rnd.randrange(0, 60)]), rnd.choice([rnd.randrange(0, 200), 190])
        fg, bg = rnd.randrange(1, 256), rnd.choice([0, 0, rnd.randrange(1, 256)])
        e.uc.mem_write(BUF * 16 + SRC, text + bytes(1))
        colours = bytes([0, 0] + [rnd.choice([0, rnd.randrange(256)]) for _ in range(14)])
        table = addr('1e07:000e')[0] * 16 + 0xe                # one row for a low nibble, one column for a high one
        for i in range(2, 16):
            e.uc.mem_write(table + i, colours[i:i + 1])
            e.uc.mem_write(table + 16 * i, colours[i:i + 1])
        clear(e)
        if e.run('1f6c:0006', [SRC, BUF, x, y, fg, bg], count=3000000) is None:
            out['lost'] += 1
            continue
        p = screen(e)
        out['draw'].append({'font': font.hex(), 'letter': (letter ^ 0x8000) - 0x8000, 'line': line, 'text': text.hex(),
                            'colours': colours.hex(), 'x': x, 'y': y, 'fg': fg, 'bg': bg, 'n': sum(1 for b in p if b), 'r': hashlib.sha1(p).hexdigest()})

    e.uc.mem_write(DS * 16 + 0x370d, struct.pack('<HH', MORE[1], MORE[0]))

    def printed(emu, a):
        emu.log.append(['print', cstr(emu, a[1], a[0]).hex(), a[2], a[3], a[4], a[5]])

    def fill(emu, a):
        if not (emu.log and emu.log[-1][0] == 'scroll'):
            emu.log.append(['clear'])

    for name, nargs, effect in (('1f6c:0006', 6, printed), ('1e59:001d', 5, fill), ('234e:0003', 1, None), ('234e:0062', 0, None),
                                ('1dbc:0017', 8, lambda emu, a: emu.log.append(['scroll']))):
        e.stub(name, None, nargs, effect)
    e.stub(MORE, None, 5, lambda emu, a: emu.log.append(['more']))
    for _ in range(600):
        font, letter, line = made_font(), rnd.choice([0, 0, 1]), rnd.choice([0, 0, 1])
        height = font[30 + 4]
        win = [rnd.randrange(0, 20), rnd.randrange(0, 150), rnd.choice([28, rnd.randrange(6, 30)]),
               (height + line) * rnd.randrange(2, 6) + rnd.randrange(0, height), 254, 252,
               rnd.choice([0, 0, rnd.randrange(0, 90)]), rnd.choice([0, 0, 1])]
        asks, more = rnd.random() < 0.7, rnd.choice([0, 7])
        e.log = []
        set_font(e, font, letter, line)
        e.uc.mem_write(DS * 16 + 0x3644, struct.pack('<H', asks))
        e.uc.mem_write(DS * 16 + 0x284f, struct.pack('<H', more))
        e.uc.mem_write(DS * 16 + 0x3649, bytes(2))
        e.uc.mem_write(DS * 16 + 0x1f3b + 16 * 3, struct.pack('<8H', *win))
        assert e.run('14b3:0122', [3]) is not None
        col = rnd.choice([0, 0, 7, 15, 200])      # DS:ab49, the tab column, which outlasts a window
        e.uc.mem_write(DS * 16 + 0xab49, struct.pack('<H', col))
        text = bytearray(words(rnd.randrange(1, 40)))
        # the three control codes the levels use besides the line end: 3, 9 and 27 (with the byte after it)
        for _ in range(rnd.choice([0, 0, 1, 2, 3])):
            at, code = rnd.randrange(len(text) + 1), rnd.choice([3, 9, 27])
            text[at:at] = bytes([code, rnd.randrange(1, 96)]) if code == 27 else bytes([code])
        text = bytes(text)
        e.uc.mem_write(BUF * 16 + SRC, text + bytes(1))
        if e.run('14b3:0284', [SRC, BUF], count=3000000) is None:
            out['lost'] += 1
            continue
        end = struct.unpack('<2H', e.uc.mem_read(DS * 16 + 0x1f3b + 16 * 3 + 12, 4))
        widths = font[30 + 6 + 256:30 + 6 + 256 + 256]      # codes of 128 and up read on into the next table
        out['print'].append({'height': height, 'maxWidth': font[30 + 5], 'widths': widths.hex(), 'letter': letter, 'line': line, 'win': win, 'asks': asks, 'more': more,
                             'col': col, 'text': text.hex(), 'ops': e.log, 'end': end})

    for _ in range(60):
        win = [rnd.randrange(0, 100), rnd.randrange(0, 140), rnd.randrange(80, 240), rnd.randrange(20, 60), 254, 252, 0, 0]
        n = rnd.choice([1, 2, 3])
        e.log = []
        e.uc.mem_write(DS * 16 + 0x1f3b + 16 * 5, struct.pack('<8H', *win))
        e.stub('13e8:05a4', None, 0)
        e.stub('2169:062e', None, 0)
        if e.run('13e8:0903', [n] + [0] * 6, count=3000000) is None:
            out['lost'] += 1
            continue
        r = lambda at: struct.unpack('<H', e.uc.mem_read(DS * 16 + at, 2))[0]
        out['buttons'].append({'win': win[:4], 'n': n, 'step': r(0xab2c), 'y': r(0xab2e), 'x': r(0xab30)})

    path = HERE / 'vectors' / 'text.json.gz'
    path.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    print({k: len(v) for k, v in out.items() if k != 'lost'}, 'without verdict', out['lost'],
          'drawn', sum(1 for v in out['draw'] if v['n']), 'ops', sum(len(v['ops']) for v in out['print']),
          'scrolls', sum(1 for v in out['print'] for o in v['ops'] if o[0] == 'scroll'),
          'more', sum(1 for v in out['print'] for o in v['ops'] if o[0] == 'more'), path.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

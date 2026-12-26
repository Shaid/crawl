"""Runs the drawing and text natives of the user's INTERP.EXE (with the VFX routines inside it) on made-up shapes,
fonts, palettes, strings and calls, and writes what they did to vectors/gfx.json.gz (test tooling only).

The natives are called as the interpreter calls them: cdecl f(argc, a1, ...). Replaced: the resource manager
(0x10d90 gives a handle to a made-up resource, 0x10be0 / 0x10ca0 lock and unlock do nothing), malloc / free
(0x10fa0 / 0x11060), the error printer 0x111b0 (stops the case) and the video driver's entries (a DAC array).
The screen is set up here as init_graphics leaves it (that function loads the driver DLL and is not run).

Run: tools/mm2/rules_oracle/.venv/bin/python tools/eotb3/vm_oracle/gfx.py [cases]
"""
import base64
import gzip
import hashlib
import json
import random
import struct
import sys
from pathlib import Path

from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_32, UC_HOOK_CODE
from unicorn.x86_const import (UC_X86_REG_ESP, UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_EBP, UC_X86_REG_GDTR,
                               UC_X86_REG_CS, UC_X86_REG_DS, UC_X86_REG_ES, UC_X86_REG_SS)

from le import LE

NATIVE_TABLE = {
    'draw_bitmap': 0x16820, 'set_palette': 0x16980, 'assign_window': 0x16f40, 'assign_subwindow': 0x16f70,
    'release_window': 0x16fa0, 'get_x1': 0x16fc0, 'get_x2': 0x16fd0, 'get_y1': 0x16fe0, 'get_y2': 0x16ff0,
    'set_x1': 0x17000, 'set_x2': 0x17010, 'set_y1': 0x17020, 'set_y2': 0x17030, 'wipe_window': 0x17040,
    'fill_rectangle': 0x16770, 'draw_rectangle': 0x16740, 'hash_rectangle': 0x167a0, 'draw_line': 0x16690,
    'refresh_window': 0x164d0, 'get_bitmap_height': 0x167d0, 'text_window': 0x17050, 'text_style': 0x17080,
    'text_xy': 0x17120, 'text_color': 0x171e0, 'get_text_x': 0x17150, 'get_text_y': 0x17170, 'home': 0x17190,
    'text_refresh_window': 0x17230, 'print': 0x17500, 'sprint': 0x175c0, 'crout': 0x17680, 'char_width': 0x176a0,
    'font_height': 0x176f0, 'solid_bar_graph': 0x17720,
}
HANDLE, LOCK, UNLOCK, MALLOC, FREE, ERROR = 0x10d90, 0x10be0, 0x10ca0, 0x10fa0, 0x11060, 0x111b0
HEAP, HEAP_LEN, CSTACK, CSTACK_TOP, STUBS, END = 0x100000, 0x200000, 0x300000, 0x30f000, 0x400000, 0x500000
WINDOWS, PANES, TEXT, LOOKUP = 0x351d0, 0x355b8, 0x3d3e0, 0x3d404
TABLES_AT, TABLES_END = 0x3bf00, 0x3fa00


class Gfx:
    def __init__(self):
        self.le = LE()
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_32)
        uc.mem_map(0x10000, 0x20000)
        uc.mem_map(0x30000, 0x20000)
        for at, n in ((HEAP, HEAP_LEN), (CSTACK, 0x10000), (STUBS, 0x1000), (END, 0x1000), (0x600000, 0x1000), (0xa0000, 0x10000)):
            uc.mem_map(at, n)

        def entry(access):
            return struct.pack('<HHBBBB', 0xffff, 0, 0, access, 0xcf, 0)
        uc.mem_write(0x600000, b'\0' * 8 + entry(0x9b) + entry(0x93))
        uc.reg_write(UC_X86_REG_GDTR, (0, 0x600000, 0x17, 0))
        for reg in (UC_X86_REG_DS, UC_X86_REG_ES, UC_X86_REG_SS):
            uc.reg_write(reg, 0x10)
        uc.reg_write(UC_X86_REG_CS, 0x08)
        for addr in (HANDLE, LOCK, UNLOCK, MALLOC, FREE, ERROR, STUBS, STUBS + 4, STUBS + 8):
            uc.hook_add(UC_HOOK_CODE, self._call, None, addr, addr)
        self.reached = set()
        for name, addr in NATIVE_TABLE.items():
            uc.hook_add(UC_HOOK_CODE, lambda *a, n=name: self.reached.add(n), None, addr, addr)

    def u32(self, a):
        return struct.unpack('<I', bytes(self.uc.mem_read(a, 4)))[0]

    def w32(self, a, v):
        self.uc.mem_write(a, struct.pack('<I', v & 0xffffffff))

    def alloc(self, data):
        at = self.brk
        n = data if isinstance(data, int) else len(data)
        self.uc.mem_write(at, bytes(data))
        self.brk = (at + n + 15) & ~15
        assert self.brk < HEAP + HEAP_LEN
        return at

    def reset(self, resources):
        uc = self.uc
        for base, _vs, _f, _c, mem in self.le.objects:
            uc.mem_write(base, bytes(mem))
        uc.mem_write(HEAP, b'\0' * 0x40000)
        uc.mem_write(STUBS, b'\xc3' * 16)
        self.brk = HEAP
        self.handles = {k: None for k in resources}
        for k, data in resources.items():
            at = self.alloc(data)
            h = self.alloc(4)
            self.w32(h, at)
            self.handles[k] = h
        self.dac = bytearray(768)
        screen = self.alloc(64000)
        for i, v in enumerate((screen, 0, 0, 319, 199)):
            self.w32(WINDOWS + 4 * i, v)
        for i, v in enumerate((WINDOWS, 0, 0, 319, 199)):
            self.w32(PANES + 4 * i, v)
        page = self.alloc(64000)       # init_graphics also makes window 1, the hidden page
        for i, v in enumerate((page, 0, 0, 319, 199)):
            self.w32(WINDOWS + 20 + 4 * i, v)
        for i, v in enumerate((WINDOWS + 20, 0, 0, 319, 199)):
            self.w32(PANES + 20 + 4 * i, v)
        self.w32(0x30f54, -1)
        self.w32(0x36d2c, self.alloc(64000))   # the transform's scratch picture
        self.w32(0x40724, -1)          # draw_bitmap's cached resource
        self.w32(0x408ec, -1)          # no pointer to draw over a refresh
        uc.mem_write(0x406f0, b'wi')
        for i in range(32):
            t = TEXT + 0x124 * i
            self.w32(t + 0x0c, -1)
            self.w32(t + 0x18, 0x3fd90)
            uc.mem_write(LOOKUP + 0x124 * i, bytes(range(256)))
            self.w32(0x3d360 + 4 * i, -1)
        self.w32(0x31b84, STUBS)       # driver: set one DAC entry (index, rgb*)
        self.w32(0x31b74, STUBS + 4)   # driver: wait for retrace
        self.w32(0x31b80, STUBS + 8)   # driver: read one DAC entry

    def _call(self, uc, addr, size, _):
        sp = uc.reg_read(UC_X86_REG_ESP)
        ret = self.u32(sp)
        arg = lambda i: self.u32(sp + 4 + 4 * i)
        value = 0
        if addr == HANDLE:
            value = self.handles[arg(1)]
        elif addr == MALLOC:
            value = self.alloc(arg(0))
        elif addr == ERROR:
            self.error = self.le.cstr(arg(0)) or 'error'
            uc.emu_stop()
            return
        elif addr == STUBS:
            self.dac[3 * arg(0):3 * arg(0) + 3] = bytes(uc.mem_read(arg(1), 3))
        elif addr in (LOCK, UNLOCK, FREE, STUBS + 4, STUBS + 8):
            value = uc.reg_read(UC_X86_REG_EAX)
        uc.reg_write(UC_X86_REG_EAX, value & 0xffffffff)
        uc.reg_write(UC_X86_REG_ESP, sp + 4)
        uc.reg_write(UC_X86_REG_EIP, ret)

    def call(self, name, args):
        """args: ints, or bytes for a pointer to made-up bytes"""
        uc = self.uc
        vals = [self.alloc(a + b'\0') if isinstance(a, bytes) else a for a in args]
        frame = [END, len(vals)] + [v & 0xffffffff for v in vals]
        sp = CSTACK_TOP - 4 * len(frame) - 64
        uc.mem_write(sp, struct.pack(f'<{len(frame)}I', *frame))
        uc.reg_write(UC_X86_REG_ESP, sp)
        uc.reg_write(UC_X86_REG_EBP, 0)
        self.error = None
        uc.ctl_flush_tb()
        uc.emu_start(NATIVE_TABLE[name], END, count=3_000_000)
        if self.error:
            raise RuntimeError(self.error)
        if uc.reg_read(UC_X86_REG_EIP) != END:
            raise RuntimeError('no return')
        return uc.reg_read(UC_X86_REG_EAX)

    def window(self, i):
        buf, x0, y0, x1, y1 = (self.u32(WINDOWS + 20 * i + 4 * k) for k in range(5))
        if not buf:
            return None
        return bytes(self.uc.mem_read(buf, (x1 - x0 + 1) * (y1 - y0 + 1)))

    def state(self):
        """a hash of every window, the DAC, the effect tables and the text positions"""
        h = hashlib.sha1()
        for i in range(6):
            w = self.window(i)
            if w is not None:
                h.update(bytes([i]) + w)
        h.update(self.dac)
        h.update(bytes(self.uc.mem_read(TABLES_AT, 0x3d360 - TABLES_AT)))
        h.update(bytes(self.uc.mem_read(0x3f860, 0x20)))
        for i in range(2):
            h.update(bytes(self.uc.mem_read(TEXT + 0x124 * i + 4, 8)))
        return h.hexdigest()[:12]


# ---------------------------------------------------------------- made-up data

def shape_table(shapes):
    head = 8 + 8 * len(shapes)
    body, offsets = bytearray(), []
    for w, h, rows in shapes:
        offsets.append(head + len(body))
        body += struct.pack('<HHIIIII', h - 1, w - 1, 0, 0, 0, w - 1, h - 1)
        for row in rows:
            x = 0
            while x < w:
                if row[x] is None:
                    n = 1
                    while x + n < w and row[x + n] is None and n < 255:
                        n += 1
                    if x + n < w:
                        body += bytes([1, n])
                    x += n
                    continue
                n = 1
                while x + n < w and row[x + n] == row[x] and n < 127:
                    n += 1
                if n > 2:
                    body += bytes([n << 1, row[x]])
                else:
                    n = 1
                    while x + n < w and row[x + n] is not None and n < 127 and not (x + n + 2 < w and row[x + n] == row[x + n + 1] == row[x + n + 2]):
                        n += 1
                    body += bytes([(n << 1) | 1] + row[x:x + n])
                x += n
            body.append(0)
    out = bytearray(b'1.10' + struct.pack('<I', len(shapes)))
    for o in offsets:
        out += struct.pack('<II', o, 0)
    return bytes(out + body)


def random_shape(rng, colors):
    w = rng.choice([1, 2, 3, 8, 16, 17, 31, rng.randrange(1, 90)])
    h = rng.choice([1, 2, 3, 8, rng.randrange(1, 60)])
    rows = []
    for _ in range(h):
        row, x = [], 0
        while x < w:
            n = rng.randrange(1, 9)
            kind = rng.random()
            if kind < 0.25:
                row += [None] * n
            elif kind < 0.5:
                row += [rng.choice(colors)] * n
            else:
                row += [rng.choice(colors) for _ in range(n)]
            x += n
        rows.append(row[:w])
    return w, h, rows


def palette(rng, count):
    rgb_at = 26
    lists_at = rgb_at + 3 * count
    out = bytearray(struct.pack('<HH', count, rgb_at))
    out += b''.join(struct.pack('<H', lists_at + i * count) for i in range(11))
    out += bytes(rng.randrange(64) for _ in range(3 * count))
    out += bytes(rng.randrange(count) for _ in range(11 * count))
    return bytes(out)


def font(rng, height, back):
    n = 128
    head = bytearray(struct.pack('<IIII', 0, n, height, back))
    body, offsets = bytearray(), []
    for c in range(n):
        w = rng.randrange(1, 9) if c != 32 else rng.randrange(2, 6)
        offsets.append(16 + 4 * n + len(body))
        body += struct.pack('<I', w) + bytes(rng.choice([back, back, 15, 1, 2]) for _ in range(w * height))
    return bytes(head + b''.join(struct.pack('<I', o) for o in offsets) + body)


def words(rng, n, breaks=True):
    out = []
    for _ in range(n):
        out.append(''.join(rng.choice('abcdefgXYZ.,') for _ in range(rng.choice([1, 2, 3, 5, 9, 24]))))
        out.append(rng.choice([' ', ' ', ' ', '  ', '\n'] if breaks else [' ']))
    if rng.random() < 0.7:
        out.pop()
    return ''.join(out)


PAL, FONT, SHAPES, STRING = 100, 200, 300, 400
REGION_COUNT = [0xb0, 16, 32, 32]


def bar(rng):
    low = rng.choice([0, 0, -10, 3])
    high = low + rng.randrange(1, 120)
    return [rng.choice([low - 5, low, low + 1, high, high + 9, rng.randrange(low, high + 1)]), low, rng.randrange(low, high), high]


def make(seed):
    """-> resources, operations. An operation is [name, args...]; a str argument is a pointer to that text."""
    rng = random.Random(seed)
    res = {}
    kind = ['bitmap', 'bitmap', 'bitmap', 'rect', 'text', 'text', 'palette'][seed % 7]
    res[PAL + 0] = palette(rng, 256 if rng.random() < 0.2 else 0xb0)
    for r in (1, 2, 3):
        res[PAL + r] = palette(rng, REGION_COUNT[r])
    ops = [['set_palette', 0, PAL]] + [['set_palette', r, PAL + r] for r in (1, 2, 3)]
    # windows: the screen, one page of the same size, a small part of it
    ops += [['assign_window', 7, 0, 0, 319, 199], ['assign_window', 8, 0, 0, rng.randrange(20, 320), rng.randrange(20, 200)]]
    x0, y0 = rng.randrange(0, 150), rng.randrange(0, 90)
    ops += [['assign_subwindow', 7, 2, x0, y0, x0 + rng.randrange(10, 170), y0 + rng.randrange(10, 110)]]
    pages = [0, 2, 3, 50]

    def pane_op():
        p = rng.choice(pages)
        return rng.choice([['wipe_window', p, rng.randrange(256)], ['set_x1', p, rng.randrange(-4, 120)],
                           ['set_x2', p, rng.randrange(100, 330)], ['set_y1', p, rng.randrange(-4, 80)],
                           ['set_y2', p, rng.randrange(60, 210)], ['refresh_window', p, rng.choice(pages)],
                           [rng.choice(['get_x1', 'get_x2', 'get_y1', 'get_y2']), p]])

    if kind == 'bitmap':
        regions = [rng.randrange(4) for _ in range(3)]
        for t in range(3):
            region = regions[t]
            first = [0, 0xb0, 0xc0, 0xe0][region]
            colors = [first + rng.randrange(REGION_COUNT[region]) for _ in range(12)] + ([0, 255] if region == 0 else [])
            res[SHAPES + t] = shape_table([random_shape(rng, colors) for _ in range(4)])
        ops.append(['wipe_window', 2, 3])
        for _ in range(rng.randrange(12, 30)):
            if rng.random() < 0.15:
                ops.append(pane_op())
                continue
            t, n = rng.randrange(3), rng.randrange(4)
            mode = rng.random()
            scale = 0 if mode < 0.4 else 256 if mode < 0.5 else rng.choice([1, 16, 64, 128, 200, 255, 300, 512, 700, rng.randrange(1, 600)])
            flip = rng.choice([0, 0, 1, 2, 3])
            region = regions[t]
            level = rng.choice([0, 0, rng.randrange(11), rng.randrange(11, 15) if region != 1 else 5])
            ops.append(['draw_bitmap', rng.choice(pages), SHAPES + t, n, rng.randrange(-60, 340), rng.randrange(-40, 220),
                        scale, flip, region, level])
        ops.append(['get_bitmap_height', SHAPES, 2])
    elif kind == 'rect':
        for _ in range(rng.randrange(20, 40)):
            p = rng.choice(pages)
            pt = lambda: [rng.randrange(-20, 340), rng.randrange(-20, 220)]
            a, b = pt(), pt()
            lo, hi = [min(a[0], b[0]), min(a[1], b[1])], [max(a[0], b[0]), max(a[1], b[1])]
            ops.append(rng.choice([
                lambda: ['fill_rectangle', p] + lo + hi + [rng.randrange(256)],
                lambda: ['draw_rectangle', p] + lo + hi + [rng.randrange(256)],
                lambda: ['hash_rectangle', p] + lo + hi + [rng.randrange(256)],
                lambda: ['draw_line', p] + a + b + [rng.randrange(256)],
                pane_op, pane_op,
                lambda: ['solid_bar_graph'] + lo + [hi[0] + 4, hi[1] + 3] + [rng.randrange(1, 255) for _ in range(6)]
                + bar(rng)])())
    elif kind == 'text':
        res[FONT] = font(rng, rng.randrange(3, 10), rng.choice([0, 7, 14]))
        res[FONT + 1] = font(rng, rng.randrange(3, 10), 0)
        ops += [['text_window', 0, rng.choice([2, 3, 50])], ['text_style', 0, FONT, rng.choice([0, 0, 2])],
                ['text_window', 1, rng.choice([0, 50])], ['text_style', 1, FONT + 1, rng.choice([0, 2])], ['home', 0]]
        if rng.random() < 0.5:
            ops.append(['text_refresh_window', 1, 2])
        k = 0
        for _ in range(rng.randrange(8, 24)):
            w = rng.randrange(2)
            c = rng.random()
            if c < 0.12:
                ops.append(['text_color', w, rng.choice([15, 1, 2]), rng.choice([0, 5, 255, rng.randrange(256)])])
            elif c < 0.2:
                ops.append(['text_xy', w, rng.randrange(0, 200), rng.randrange(0, 150)])
            elif c < 0.25:
                ops.append(['home', w])
            elif c < 0.3:
                ops.append([rng.choice(['get_text_x', 'get_text_y', 'font_height']), w])
            elif c < 0.34:
                ops.append(['char_width', w, rng.randrange(32, 127)])
            elif c < 0.42:
                ops.append(['crout', w])
            elif c < 0.55:
                ops.append(['sprint', w, words(rng, rng.randrange(1, 9))])
            else:
                fmt, extra = words(rng, rng.randrange(1, 14)), []
                for _ in range(rng.choice([0, 0, 1, 2, 3])):
                    spec = rng.choice(['d', 'u', 'x', 'c', 'a', 's', str(rng.randrange(10))])
                    at = rng.randrange(len(fmt) + 1)
                    at = next(i for i in range(at, len(fmt) + 1) if i == 0 or fmt[i - 1] == ' ' or i == len(fmt))
                    fmt = fmt[:at] + '%' + spec + fmt[at:]
                for i, ch in enumerate(fmt):
                    if ch != '%' or i + 1 >= len(fmt):
                        continue
                    s = fmt[i + 1]
                    if s in 'du':
                        extra.append(rng.choice([0, 1, -1, 12345, -70000, rng.randrange(-2 ** 31, 2 ** 31)]))
                    elif s == 'x':
                        extra.append(rng.randrange(0, 2 ** 31))
                    elif s == 'c':
                        extra.append(rng.randrange(33, 126))
                    elif s == 'a':
                        extra.append(words(rng, 2, False))
                    elif s == 's':
                        res[STRING + 100 + k] = b'S:' + words(rng, 3).encode() + b'\0'
                        extra.append(STRING + 100 + k)
                        k += 1
                res[STRING + k] = b'S:' + fmt.encode() + b'\0'
                ops.append(['print', w, STRING + k] + extra)
                k += 1
    else:
        res[PAL + 10] = palette(rng, REGION_COUNT[0])
        for r in (1, 2, 3):
            res[PAL + 10 + r] = palette(rng, REGION_COUNT[r])
        for _ in range(rng.randrange(1, 6)):
            r = rng.randrange(4)
            ops.append(['set_palette', r, PAL + 10 + r])
    ops += [['release_window', 50], ['get_x1', 50], ['release_window', 3], ['get_x2', 3]]
    return res, ops


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 210
    m = Gfx()
    cases, failed, calls = [], [], 0
    for seed in range(n):
        res, ops = make(seed)
        m.reset(res)
        steps = []
        try:
            for name, *args in ops:
                r = m.call(name, [a.encode() if isinstance(a, str) else a for a in args])
                steps.append([r if name.startswith(('get_', 'assign_', 'char_', 'font_')) else 0, m.state()])
                calls += 1
        except (UcError, RuntimeError) as e:
            failed.append((seed, len(steps), ops[len(steps)][0], str(e)))
            ops = ops[:len(steps)]
        cases.append({'seed': seed, 'res': {k: base64.b64encode(v).decode() for k, v in res.items()}, 'ops': ops, 'steps': steps})
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).parent / 'vectors' / 'gfx.json.gz'
    with gzip.GzipFile(out, 'wb', mtime=0) as f:
        f.write(json.dumps(cases, separators=(',', ':')).encode())
    print(f'{len(cases)} cases, {calls} calls, {len(failed)} stopped early, {out.stat().st_size} bytes')
    print('natives reached', len(m.reached), 'of', len(NATIVE_TABLE), 'missing', sorted(set(NATIVE_TABLE) - m.reached))
    for f in failed[:8]:
        print('  stopped:', f)


if __name__ == '__main__':
    main()

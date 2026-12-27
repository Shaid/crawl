#!/usr/bin/env python3
"""Check of patch_painter.py on made-up sprites, under Unicorn with the blitter model of the MM3 painter harness.

    tools/mm3/rules_oracle/.venv/bin/python scripts/mm3_aga/verify_painter.py [--n 420] [--seed 1]

Reference: the ORIGINAL 5-plane painter.  A masked blit treats each colour plane by itself, so an 8-plane picture must
come out as two runs of the original over the same mask: one with planes 0..4, one with planes 5..7 (and two empty
planes).  Both are run by the game's own code; the patched code draws the 8-plane sheet on an 8-plane bitmap.
Null controls must fail: the unpatched painter on the 8-plane sheet, and the patch with one plane-count site undone.
The blitter and its BLTSIZV/H registers are our own model, not compared with a real machine.  68000 code on a 68000
model; nothing here was run on an Amiga."""
import argparse, os, random, struct, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(REPO, 'tools', 'mm3', 'rules_oracle'))
import patch_painter                                         # noqa: E402
import emu                                                   # noqa: E402
from paint import Blitter                                    # noqa: E402

CHIP = 0x600000
SCREEN, BITMAP, TEMP, SHEET = CHIP, CHIP + 0x18000, CHIP + 0x20000, CHIP + 0x60000
ROW, ROWS, PLANE = 40, 200, 8000
GUARD = 0x2000


class Aga(Blitter):
    """adds BLTSIZV ($05C) and BLTSIZH ($05E), by running the model in pieces of at most 1023 rows"""
    def write(self, uc, access, addr, size, value, ud):
        if addr - 0xDFF000 == 0x5e:
            rows, width = self.reg.get(0x5c, 0) & 0x7fff, value & 0x7ff
            assert rows and 0 < width < 64
            while rows:
                n = min(rows, 1023)
                self.reg[0x58] = (n << 6) | width
                self.blit()
                rows -= n
            return
        super().write(uc, access, addr, size, value, ud)


class Machine:
    def __init__(self, path, depth):
        real = load_exe
        emu.load_exe = lambda p=path: real(p)
        try:
            self.e = emu.Emu()
        finally:
            emu.load_exe = real
        self.depth = depth
        self.blitter = Aga(self.e.uc)
        self.e.uc.mem_write(emu.DATA_BASE + 0x6572, struct.pack('>I', TEMP))
        bm = struct.pack('>HHBBH', ROW, ROWS, 0, depth, 0) + b''.join(struct.pack('>I', SCREEN + i * PLANE) for i in range(8))
        self.e.uc.mem_write(BITMAP, bm)

    def screen(self, background):
        self.e.uc.mem_write(SCREEN - GUARD, bytes(GUARD))
        self.e.uc.mem_write(SCREEN, background)
        self.e.uc.mem_write(SCREEN + len(background), bytes(GUARD))

    def planes(self, n):
        assert bytes(self.e.uc.mem_read(SCREEN - GUARD, GUARD)) == bytes(GUARD), 'wrote below the screen'
        assert bytes(self.e.uc.mem_read(SCREEN + n * PLANE, GUARD)) == bytes(GUARD), 'wrote past the screen'
        return bytes(self.e.uc.mem_read(SCREEN, n * PLANE))

    def call(self, offset, args):
        self.e.call(emu.CODE_BASE + offset, args, max_insn=40_000_000)

    def load(self, sheet):
        self.e.uc.mem_write(TEMP, bytes(0x30000))
        self.e.uc.mem_write(SHEET, sheet)

    def sprite(self, frame, x, y, flags):
        self.call(0x249a, ((SHEET, 4), (frame, 4), (x & 0xffffffff, 4), (y & 0xffffffff, 4), (flags, 4), (BITMAP, 4)))

    def redraw(self, items):
        """the redraw routine's list: per item a marker word, the sheet, x, y, two flag bytes, the frame; then 0"""
        lst = b''.join(struct.pack('>HIhhBBH', 0x8000, SHEET, x, y, f >> 8, f & 0xff, fr) for fr, x, y, f in items)
        self.e.uc.mem_write(SHEET - 0x1000, lst + b'\0\0')
        self.call(0x1f64, ((SHEET - 0x1000, 4), (BITMAP, 4)))

    def tile(self, index, x, y):
        self.call(0x1436, ((SHEET, 4), (index, 4), (x, 4), (y, 4), (BITMAP, 4)))


load_exe = emu.load_exe


# ── made-up pictures ────────────────────────────────────────────────────────
def planes_of(rnd, h, w, one_mask_row):
    """mask plane and 8 colour planes, `row` bytes a row, nothing right of the width"""
    row = 2 * ((w + 15) // 16)
    inside = ((1 << w) - 1) << (8 * row - w)

    def plane(rows, mask):
        out = bytearray()
        for _ in range(rows):
            bits = rnd.getrandbits(8 * row) | (rnd.getrandbits(8 * row) if mask else 0)
            if rnd.random() < .25:
                bits = 0                                     # empty rows give the run-length form something to skip
            out += (bits & inside).to_bytes(row, 'big')
        return bytes(out)
    return plane(1 if one_mask_row else h, True), [plane(h, False) for _ in range(8)]


def rle(rnd, data, plane=None):
    """the run-length form.  A first cell (on a cleared buffer) skips zero words.  A second cell, drawn over the first,
    must skip the same words of every plane, or the 8-plane file and its two 5-plane halves would not say the same:
    pass the plane's length and the positions to skip are chosen once for all planes."""
    total = len(data) // 2
    if plane is None:
        skipped = [data[2 * i:2 * i + 2] == b'\0\0' for i in range(total)]
    else:
        choose = random.Random(rnd.getrandbits(32))
        pattern = [choose.random() < .4 for _ in range(plane // 2)]
        skipped = [pattern[i % (plane // 2)] for i in range(total)]
    words, i = [], 0
    while i < total:
        j = i
        while j < total and skipped[j] == skipped[i] and j - i < 11:
            j += 1
        if skipped[i]:
            words.append(0xffff & ~(j - i))
        else:
            words.append(j - i)
            words += struct.unpack('>%dH' % (j - i), data[2 * i:2 * j])
        i = j
    words.append(0xffff)
    return b''.join(struct.pack('>H', x) for x in words)


def sheet(cells, kind):
    """cells: [((x, y, h, w), mask, planes)] -> the file's form: a frame count and two offsets per frame"""
    out = bytearray(struct.pack('>H', len(cells)) + bytes(8 * len(cells)))
    for i, pair in enumerate(cells):
        for j, cell in enumerate(pair):
            if cell is None:
                continue
            (x, y, h, w), mask, planes, seed = cell
            struct.pack_into('>I', out, 2 + 8 * i + 4 * j, len(out))
            body = mask + b''.join(planes)
            out += struct.pack('>4H', x, y, h, w)
            out += rle(random.Random(seed), body, len(mask) if j else None) if kind == 'rle' else body
            if len(out) & 1:
                out += b'\0'
    return bytes(out) + bytes(8)


def split(pair, low):
    """the same frame as a 5-plane one: planes 0..4, or planes 5..7 and two empty ones"""
    out = []
    for cell in pair:
        if cell is None:
            out.append(None)
            continue
        head, mask, planes, seed = cell
        empty = bytes(len(planes[0]))
        out.append((head, mask, planes[:5] if low else planes[5:] + [empty, empty], seed))
    return out


def case(rnd, k):
    mode = ['rle', 'rle', 'rle34', 'rle12', 'rle14', 'raw', 'row'][k % 7]
    kind = 'rle' if mode.startswith('rle') else mode
    frames = []
    h = rnd.randrange(8, 140) if rnd.random() < .75 else rnd.randrange(114, 180)        # past 1024 rows x 9 planes
    w = rnd.randrange(17 if mode == 'rle34' else 4, 225)
    for _ in range(2):                                       # two frames of one size; either may be drawn
        def one(h, w):
            mask, planes = planes_of(rnd, h, w, kind == 'row')
            return ((0, 0, h, w), mask, planes, rnd.getrandbits(32))
        first = one(h, w)
        second = one(h, w) if kind == 'rle' and rnd.random() < .3 else None
        frames.append((first, second))
    mirror = 1 if kind != 'row' and rnd.random() < .5 else 0
    # a sprite wholly outside columns 8..223 blits 64 words in the original: keep some of the drawn width inside
    drawn = w if mode in ('rle', 'raw', 'row') else w // 4
    left = 8 - drawn + 20 if drawn > 20 else 8
    x = rnd.choice([rnd.randrange(8, 200), rnd.randrange(left, 60), rnd.randrange(150, 200)])
    y = rnd.randrange(0, max(1, ROWS - h))
    if kind == 'raw':
        flags = 0x8000 | mirror
    elif kind == 'row':
        flags = 0x4000
    else:
        flags = {'rle': 0, 'rle34': 1, 'rle12': 2, 'rle14': 3}[mode] << 8 | mirror
    if kind != 'row' and rnd.random() < .4:
        flags |= 2                                           # any bit of 1..6 asks for clipping to columns 8..223
    if kind == 'row' and rnd.random() < .5:
        flags |= 2
    if not flags & 0x7f:
        x = rnd.randrange(0, 320 - w - 16)                   # unclipped sprites must lie on the screen
    if flags & 1 and drawn != w:                             # the original moves a shrunk mirrored sprite right
        x = min(x, max(8, 190 - (w - drawn)))                # by the width it lost: the same rule applies there
    return mode, kind, frames, x, y, flags


def tile_sheet(tiles, planes_wanted):
    """16x8 tiles: the colour planes one after another, then the mask"""
    return b''.join(b''.join(p[i] for i in planes_wanted) + mask for mask, p in tiles)


def run(n, seed, original, patched):
    """-> {what: [cases, different]}"""
    rnd = random.Random(seed)
    tally = {}
    for k in range(n):
        background = rnd.randbytes(8 * PLANE)
        low_bg, high_bg = background[:5 * PLANE], background[5 * PLANE:] + bytes(2 * PLANE)
        entry = ['sprite', 'sprite', 'sprite', 'redraw', 'tile'][k % 5] if k % 11 else 'sprite'
        if entry == 'tile':
            tiles = [planes_of(rnd, 8, 16, False) for _ in range(4)]
            index, x, y = rnd.randrange(4), rnd.randrange(0, 304), rnd.randrange(0, 192)
            sheets = [tile_sheet(tiles, range(8)), tile_sheet(tiles, range(5)),
                      b''.join(b''.join(p[5:]) + bytes(32) + mask for mask, p in tiles)]
            mode, draw = 'tile', lambda m: m.tile(index, x, y)
        else:
            mode, kind, frames, x, y, flags = case(rnd, k // 5 * 5 + k % 5 + k // 35)
            frame = rnd.randrange(2)
            sheets = [sheet(frames, kind), sheet([split(f, True) for f in frames], kind),
                      sheet([split(f, False) for f in frames], kind)]
            if entry == 'redraw':
                if flags & 0xff00 in (0x100, 0x200, 0x300) or flags & 0x4000 or flags & 0x7f:
                    entry = 'sprite'                         # the redraw routine takes full-size unmirrored cells
                else:
                    x, y = rnd.randrange(8, 120), rnd.randrange(0, 40)
                    mode = 'redraw ' + mode
            if entry == 'redraw':
                draw = lambda m: m.redraw([(frame, x, y, flags)])
            else:
                draw = lambda m: m.sprite(frame, x, y, flags)
                mode += (' mirrored' if flags & 1 else '') + (' clipped' if flags & 2 else '')
        expected = []
        for data, bg in ((sheets[1], low_bg), (sheets[2], high_bg)):
            original.load(data)
            original.screen(bg)
            draw(original)
            expected.append(original.planes(5))
        expected = expected[0] + expected[1][:3 * PLANE]
        patched.load(sheets[0])
        patched.screen(background)
        try:
            draw(patched)
            got = patched.planes(8)
        except Exception as error:                           # a broken patch may fault; that counts as different
            got = repr(error)
        t = tally.setdefault(mode, [0, 0, 0])
        t[0] += 1
        t[1] += got != expected
        t[2] += expected != background
    return tally


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--n', type=int, default=420)
    ap.add_argument('--seed', type=int, default=1)
    a = ap.parse_args()
    exe = open(patch_painter.EXE, 'rb').read()
    good = patch_painter.patch(exe)
    base = patch_painter.hunk0(exe)[0]
    broken = bytearray(good)
    broken[base + 0x29fc:base + 0x29fe] = exe[base + 0x29fc:base + 0x29fe]    # half size still counts 6 planes
    with tempfile.TemporaryDirectory(dir=os.path.join(REPO, 'build', 'mm3-aga')) as tmp:
        paths = {}
        for name, data in (('orig', exe), ('good', good), ('broken', bytes(broken))):
            paths[name] = os.path.join(tmp, name)
            open(paths[name], 'wb').write(data)
        original = Machine(paths['orig'], 5)
        tally = run(a.n, a.seed, original, Machine(paths['good'], 8))
        print('%-22s %6s %10s %s' % ('mode', 'cases', 'different', 'cases that change the screen'))
        for mode in sorted(tally):
            print('%-22s %6d %10d %d' % (mode, *tally[mode]))
        cases, bad = sum(t[0] for t in tally.values()), sum(t[1] for t in tally.values())
        print('patched: %d of %d cases different' % (bad, cases))
        controls = []
        for name, path in (('unpatched painter', paths['orig']), ('half size left at 6 planes', paths['broken'])):
            t = run(min(a.n, 140), a.seed, original, Machine(path, 8))
            d, c = sum(v[1] for v in t.values()), sum(v[0] for v in t.values())
            controls.append(d)
            print('control, %s: %d of %d different (must be above 0)' % (name, d, c))
    sys.exit(0 if bad == 0 and all(controls) else 1)


if __name__ == '__main__':
    main()

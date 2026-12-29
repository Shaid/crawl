"""blitter.h against the Amiga Hardware Reference Manual's description, on made-up
register sets. The reference here is written from the manual, not from the C.

  python3 tools/liberation/cd32/emu/test_blitter.py

Area mode: channel enables, minterm, A first/last word masks, A and B shifts
(ascending and descending), modulos, inclusive and exclusive fill with carry in.
Line mode: the manual's register set-up for a line between two points must draw
the Bresenham line between them (all octants, texture, one-dot-per-row).
Not covered: B's data register path with the B channel off and a shift, the
BZERO flag, DMA cycle timing.
"""
import os
import random
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def memory(seed, zero):
    if zero:
        return bytearray(0x10000)
    out = bytearray(0x10000)
    for a in range(0x10000):
        seed = (seed * 1664525 + 1013904223) & 0xFFFFFFFF
        out[a] = seed >> 24
    return out


def word(m, a):
    return (m[a] << 8) | m[a + 1]


def minterm(lf, a, b, c):
    d = 0
    for bit in range(16):
        k = (((a >> bit) & 1) << 2) | (((b >> bit) & 1) << 1) | ((c >> bit) & 1)
        d |= ((lf >> k) & 1) << bit
    return d


def reference_area(m, k):
    """The manual: each source is a stream of words; A is masked, then A and B are
    delayed by the shift count in the direction of travel."""
    w, h, desc = k['w'], k['h'], k['desc']
    step = -2 if desc else 2
    sign = -1 if desc else 1
    ptr = dict(k['ptr'])
    stream = {'a': [], 'b': []}
    for _row in range(h):
        carry = k['fci']
        for i in range(w):
            raw = {'a': k['adat'], 'b': k['bdat'], 'c': k['cdat']}
            for ch in 'abc':
                if k['use'][ch]:
                    raw[ch] = word(m, ptr[ch])
                    ptr[ch] += step
            if i == 0:
                raw['a'] &= k['afwm']
            if i == w - 1:
                raw['a'] &= k['alwm']
            src = {}
            for ch in 'ab':
                stream[ch].append(raw[ch])
                s = k['ash'] if ch == 'a' else k['bsh']
                prev = stream[ch][-2] if len(stream[ch]) > 1 else 0
                if desc:    # pixels move left; bits come in from the word handled before
                    src[ch] = ((raw[ch] << s) | (prev >> (16 - s))) & 0xFFFF
                else:       # pixels move right
                    src[ch] = ((prev << (16 - s)) | (raw[ch] >> s)) & 0xFFFF
            d = minterm(k['lf'], src['a'], src['b'], raw['c'])
            if k['fill']:
                out = 0
                for bit in range(16):   # right to left
                    one = (d >> bit) & 1
                    v = (carry | one) if k['fill'] == 'inclusive' else (carry ^ one)
                    carry ^= one
                    out |= v << bit
                d = out
            if k['use']['d']:
                m[ptr['d']] = d >> 8
                m[ptr['d'] + 1] = d & 255
                ptr['d'] += step
        for ch in 'abcd':
            if k['use'][ch]:
                ptr[ch] += sign * k['mod'][ch]
    return m


def area_case(rng):
    k = dict(w=rng.randint(1, 5), h=rng.randint(1, 6), desc=rng.random() < 0.5, ash=rng.randrange(16), bsh=rng.randrange(16),
             afwm=rng.choice([0xFFFF, rng.randrange(65536)]), alwm=rng.choice([0xFFFF, rng.randrange(65536)]), lf=rng.randrange(256),
             adat=rng.randrange(65536), bdat=rng.randrange(65536), cdat=rng.randrange(65536), fci=rng.randrange(2),
             fill=rng.choice([None, None, 'inclusive', 'exclusive']))
    k['use'] = {ch: rng.random() < 0.7 for ch in 'abc'}
    k['use']['b'] = k['use']['b'] or k['bsh'] != 0      # see the header: not covered
    k['use']['d'] = True
    k['mod'] = {ch: 2 * rng.randint(-6, 6) for ch in 'abcd'}
    k['ptr'] = {ch: 0x2000 * (1 + 'abcd'.index(ch)) + 0x800 for ch in 'abcd'}
    if rng.random() < 0.3:
        k['ptr']['d'] = k['ptr']['c']   # read-modify-write, as cookie cuts do
    if k['fill']:
        k['desc'] = True                # the manual: fill works in descending mode
    con0 = (k['ash'] << 12) | (k['use']['a'] << 11) | (k['use']['b'] << 10) | (k['use']['c'] << 9) | (1 << 8) | k['lf']
    con1 = (k['bsh'] << 12) | ((k['fill'] == 'exclusive') << 4) | ((k['fill'] == 'inclusive') << 3) | (k['fci'] << 2) | (k['desc'] << 1)
    regs = [0] * 24
    regs[0:4] = [con0, con1, k['afwm'], k['alwm']]
    for n, ch in enumerate('cbad'):
        regs[4 + 2 * n], regs[5 + 2 * n] = 0, k['ptr'][ch]
    for n, ch in enumerate('cbad'):
        regs[16 + n] = k['mod'][ch] & 0xFFFF
    return k, regs + [k['cdat'], k['bdat'], k['adat'], (k['h'] << 6) | k['w']]


def bresenham(x0, y0, x1, y1):
    dx, dy = abs(x1 - x0), abs(y1 - y0)
    sx, sy = (1 if x1 >= x0 else -1), (1 if y1 >= y0 else -1)
    major, minor = max(dx, dy), min(dx, dy)
    pts, err, x, y = [], 4 * minor - 2 * major, x0, y0
    for _ in range(major + 1):
        pts.append((x, y))
        step_minor = err >= 0
        err += 4 * (minor - major) if step_minor else 4 * minor
        if dx >= dy:
            x += sx
            y += sy if step_minor else 0
        else:
            y += sy
            x += sx if step_minor else 0
    return pts


def line_case(rng):
    """The manual's line set-up, in a 320-pixel (40-byte) bitplane at 0x1000."""
    x0, y0, x1, y1 = rng.randrange(8, 312), rng.randrange(8, 180), rng.randrange(8, 312), rng.randrange(8, 180)
    if rng.random() < 0.2:
        y1 = y0
    if rng.random() < 0.2:
        x1 = x0
    dx, dy = abs(x1 - x0), abs(y1 - y0)
    major, minor = max(dx, dy), min(dx, dy)
    xmajor = dx >= dy
    sud = 1 if xmajor else 0
    aul = int(x1 < x0) if xmajor else int(y1 < y0)
    sul = int(y1 < y0) if xmajor else int(x1 < x0)
    sing = int(rng.random() < 0.3)
    texture = rng.choice([0xFFFF, 0xF0F0, 0xAAAA])
    err = 4 * minor - 2 * major
    con0 = ((x0 & 15) << 12) | 0x0B00 | 0xCA
    con1 = (int(err < 0) << 6) | (sud << 4) | (sul << 3) | (aul << 2) | (sing << 1) | 1
    p = 0x1000 + y0 * 40 + 2 * (x0 >> 4)
    regs = [0] * 24
    regs[0:4] = [con0, con1, 0xFFFF, 0xFFFF]
    regs[4:12] = [0, p, 0, 0, 0, err & 0xFFFF, 0, p]
    regs[16:20] = [40, (4 * minor) & 0xFFFF, (4 * (minor - major)) & 0xFFFF, 40]
    k = dict(pts=bresenham(x0, y0, x1, y1), sing=sing, texture=texture)
    return k, regs + [0, texture, 0x8000, ((major + 1) << 6) | 2]


def reference_line(k):
    m = bytearray(0x10000)
    last_row = None
    for i, (x, y) in enumerate(k['pts']):
        if k['sing'] and y == last_row:
            continue
        last_row = y
        # pattern bit 0 first, then 15 downwards: BSH counts down as the line goes
        if (k['texture'] >> (-i % 16)) & 1:
            m[0x1000 + y * 40 + (x >> 3)] |= 0x80 >> (x & 7)
    return m


def main(n_area=1500, n_line=1500):
    rng = random.Random(5)
    with tempfile.TemporaryDirectory() as tmp:
        exe = os.path.join(tmp, 'blt')
        subprocess.run(['gcc', '-O2', '-w', '-I', HERE, '-o', exe, os.path.join(HERE, 'test_blitter.c')], check=True)
        bad = {'area': 0, 'line': 0, 'null': 0}
        for kind, count in (('area', n_area), ('line', n_line)):
            cases = [area_case(rng) if kind == 'area' else line_case(rng) for _ in range(count)]
            seeds = [rng.randrange(1 << 32) for _ in cases]
            text = ''.join(f'{s} {int(kind == "line")} ' + ' '.join(f'{v:x}' for v in regs) + '\n' for s, (_k, regs) in zip(seeds, cases))
            out = subprocess.run([exe], input=text.encode(), capture_output=True, check=True).stdout
            for i, ((k, _regs), seed) in enumerate(zip(cases, seeds)):
                got = out[i * 0x10000:(i + 1) * 0x10000]
                want = reference_area(memory(seed, False), k) if kind == 'area' else reference_line(k)
                if bytes(want) != got:
                    bad[kind] += 1
                    if bad[kind] <= 3:
                        diff = [a for a in range(0x10000) if want[a] != got[a]]
                        print(f'{kind} case {i}: {len(diff)} bytes differ at {diff[:4]}; ' + str({x: v for x, v in k.items() if x != "pts"}))
                # null control: the reference with one setting changed must disagree
                if kind == 'area' and i < 300:
                    other = dict(k, lf=k['lf'] ^ 0xFF)
                    bad['null'] += bytes(reference_area(memory(seed, False), other)) == got
        print(f'area {n_area - bad["area"]}/{n_area} equal, line {n_line - bad["line"]}/{n_line} equal; null control (inverted minterm) equal {bad["null"]}/300')
        return 1 if bad['area'] or bad['line'] else 0


if __name__ == '__main__':
    sys.exit(main())

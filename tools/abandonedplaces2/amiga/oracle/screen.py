"""Differential oracle for screen.ts: the game's redraw of the play screen (flags 0x45DE, redraw 0x1BE2,
compass 0x321C) for made-up parties. The screen bitmap and the sprites are turned into 320 x 200 colour
indices; only their hash is written.

    screen.py --out ../vectors/screen.json.gz
"""
import argparse
import gzip
import hashlib
import importlib.util
import json
import random
import struct
from pathlib import Path

spec = importlib.util.spec_from_file_location('ap2_harness', Path(__file__).resolve().parent / 'harness.py')
h2 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h2)

SCREEN = 0x1060000
SPRITES = (0x53BA, 0x53C2, 0x53CA, 0x53D2, 0x53DA)     # first of each attached pair: compass, four gauges
GAUGE_WORDS = ((0x126, 0x110), (0x124, 0x10E), (0x122, 0x10C), (0x11E, 0x108))


def indices(g):
    raw = bytes(g.mu.mem_read(SCREEN, 48000))
    idx = bytearray(320 * 200)
    for y in range(200):
        for p in range(6):
            row = raw[(y * 6 + p) * 40:(y * 6 + p) * 40 + 40]
            for x in range(320):
                if row[x >> 3] & (0x80 >> (x & 7)):
                    idx[y * 320 + x] |= 1 << p
    for a in SPRITES:
        lo, hi = g.r32(a), g.r32(a + 4)
        pos, ctl = g.r16(lo), g.r16(lo + 2)
        x0 = (((pos & 0xFF) << 1) | (ctl & 1)) - 129
        y0 = ((pos >> 8) | ((ctl >> 2 & 1) << 8)) - 44
        y1 = ((ctl >> 8) | ((ctl >> 1 & 1) << 8)) - 44
        for j in range(y1 - y0):
            w = [g.r16(lo + 4 + 4 * j), g.r16(lo + 6 + 4 * j), g.r16(hi + 4 + 4 * j), g.r16(hi + 6 + 4 * j)]
            for i in range(16):
                v = sum((w[k] >> (15 - i) & 1) << k for k in range(4))
                if v and 0 <= x0 + i < 320 and 0 <= y0 + j < 200:
                    idx[(y0 + j) * 320 + x0 + i] = 16 + v
    return bytes(idx)


class Screen:
    """The game with level 0 loaded and four records at the pointers."""

    def __init__(self):
        g = self.g = h2.Machine()
        g.load_level(0)
        menu = g.files['menu']
        g.mu.mem_write(0x80C2, menu[0x20 + 0x28F0:0x20 + 0x28F0 + 0x130A])
        self.records = [g.alloc() for _ in range(4)]
        for i, p in enumerate(self.records):
            g.w32(0x559E + 4 * i, p)
            g.mu.mem_write(p, bytes(0x28A))

    def portraits(self):
        g = self.g
        for var, name in ((0x5376, 'plheads.ofs'), (0x537A, 'plheads.def'), (0x537E, 'plheads.bpl')):
            g.mu.mem_write(g.r32(var), g.files[name])
        g.call(0x4386)

    def draw(self, facing):
        g = self.g
        g.mu.mem_write(SCREEN, g.files['display.bpl'])
        g.w16(0x80F2, 0)
        g.call(0x45DE)
        g.w16(0x54F2 + 0x20, 0)      # the message ticker and the right panel's text are not composed here
        g.w16(0x54F2 + 0x22, 0)
        g.call(0x1BE2)
        g.call(0x321C, d0=facing)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    s = Screen()
    g = s.g
    desc = g.files['itemdesc.dat']
    descriptions = [i for i in range(1, len(desc) // 76) if any(desc[76 * i:76 * i + 76])]
    rng = random.Random(41)
    cases = []
    for c in range(120):
        things_at = g.r32(0x96B6)
        order = [0, 1, 2, 3]
        rng.shuffle(order)
        for i, v in enumerate(order):
            g.w16(0x8108 + 2 * i, v)
        leader = rng.randrange(4)
        g.w16(0x80F8, leader)
        g.w16(0x8102, leader)
        facing = rng.randrange(4)
        g.w16(0x8B38, facing)
        chars = []
        for i in range(4):
            words = {0: rng.randrange(40), 0x13E: rng.choice([0, 0, 3]), 0x140: rng.choice([0, 0, 7])}
            for now, top in GAUGE_WORDS:
                m = rng.choice([0, 5, 16, 37, 200, 1000])
                words[top] = m
                words[now] = rng.randrange(m + 1)
            if rng.random() < 0.2:
                words[0x11E] = 0
            things = []
            for k, off in enumerate((0x160, 0x162)):
                if rng.random() < 0.3:
                    words[off] = 0
                    things.append(0)
                else:
                    t, n = 1 + 2 * i + k, rng.randrange(len(descriptions))
                    words[off] = t
                    things.append(n)
                    g.mu.mem_write(things_at + 10 * t, struct.pack('>5H', descriptions[n], 0, 0, 0, 0))
            g.mu.mem_write(s.records[i], bytes(0x28A))
            for o, v in words.items():
                g.w16(s.records[i] + o, v)
            chars.append({'words': words, 'things': things})
        s.portraits()
        s.draw(facing)
        cases.append({'order': order, 'leader': leader, 'facing': facing, 'chars': chars,
                      'hash': hashlib.sha1(indices(g)).hexdigest()})
    packs = []
    table = [struct.unpack_from('>HH', g.files['main'], 0x20 + 0x0CC0 + 4 * i) for i in range(25)]
    for c in range(30):
        for i in range(4):
            g.w16(0x8108 + 2 * i, i)
        g.w16(0x80F8, 0)
        g.w16(0x8102, 0)
        words, carried = {}, []
        for k, (offset, place) in enumerate(table):
            if rng.random() < 0.5:
                words[offset] = 0
                carried.append([k, None])
            else:
                t, n = 1 + k, rng.randrange(len(descriptions))
                words[offset] = t
                carried.append([k, n])
                g.mu.mem_write(g.r32(0x96B6) + 10 * t, struct.pack('>5H', descriptions[n], 0, 0, 0, 0))
        g.mu.mem_write(s.records[0], bytes(0x28A))
        for o, v in words.items():
            g.w16(s.records[0] + o, v)
        g.mu.mem_write(SCREEN, g.files['display.bpl'])
        g.w16(0x80EE, 0)
        g.w16(0x80F2, 1)
        g.w16(0x80F6, 0)
        g.call(0x45DE)
        g.w16(0x54F2 + 0x20, 0)
        g.call(0x1BE2)
        full = indices(g)
        area = b''.join(full[320 * y + 192:320 * y + 320] for y in range(135))
        packs.append({'carried': carried, 'hash': hashlib.sha1(area).hexdigest()})
    sheets = []
    for c in range(40):      # a sheet takes a second or two to draw
        order = [0, 1, 2, 3]
        for i in order:
            g.w16(0x8108 + 2 * i, i)
        g.w16(0x80F8, 0)
        g.w16(0x8102, 0)
        g.w16(0x8104, 0)
        big = lambda: rng.choice([0, 0, 1, 5, 12, 99, 1000])
        words = {0xDE: rng.randrange(2), 0xE0: rng.randrange(3), 0x130: rng.randrange(20), 0x280: rng.randrange(22),
                 0x116: rng.randrange(19), 0x11C: rng.randrange(19), 0x27E: rng.choice([0, 3, 4, 29]),
                 0x276: 0, 0x278: big(), 0x27A: rng.choice([0, 1]), 0x27C: big()}
        for at in (0x11E, 0x122, 0x124, 0x126, 0x108, 0x10C, 0x10E, 0x110):
            words[at] = big()
        for base in (0x14, 0x64, 0x8C, 0xB4):
            for k in range(20):
                words[base + 2 * k] = rng.choice([0, 0, 1, 2])
        name = ''.join(rng.choice('abcdefgHIJK .-') for _ in range(rng.randrange(1, 9))).ljust(8)
        worn = []
        for k in range(8):
            offset = struct.unpack_from('>H', g.files['main'], 0x20 + 0x0ED8 + 8 * k + 2)[0]
            if rng.random() < 0.4:
                words[offset] = 0
                worn.append(None)
            else:
                t, n = 1 + k, rng.randrange(len(descriptions))
                words[offset] = t
                worn.append(n)
                g.mu.mem_write(g.r32(0x96B6) + 10 * t, struct.pack('>5H', descriptions[n], 0, 0, 0, 0))
        g.mu.mem_write(s.records[0], bytes(0x28A))
        g.mu.mem_write(s.records[0] + 2, name.encode())
        for o, v in words.items():
            g.w16(s.records[0] + o, v)
        g.mu.mem_write(SCREEN, g.files['display.bpl'])
        g.w16(0x80F2, 0)
        g.w16(0x80EE, 2)
        g.w16(0x80F4, 0)
        g.w16(0x49B4, 0xFF00)       # the sheet has just been opened
        g.call(0x45DE)
        g.call(0x1BE2)
        full = indices(g)
        area = b''.join(full[320 * y:320 * y + 192] for y in range(135))
        sheets.append({'words': words, 'name': name, 'worn': worn, 'hash': hashlib.sha1(area).hexdigest()})
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps({'cases': cases, 'sheets': sheets, 'packs': packs}).encode())
    print(len(cases), len(sheets), len(packs))


if __name__ == '__main__':
    main()

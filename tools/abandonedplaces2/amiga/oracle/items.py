"""Differential oracle for items.ts: random floor, chest and item-place clicks on the game's levels.
Operations are made up (thing numbers, descriptions drawn from the files by rank); per step only a hash of
the state is written.

    items.py --out ../vectors/items.json.gz
"""
import argparse
import gzip
import hashlib
import importlib.util
import json
import random
import struct
from pathlib import Path

import unicorn

spec = importlib.util.spec_from_file_location('ap2_harness', Path(__file__).resolve().parent / 'harness.py')
h2 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h2)

FLOOR = [0x9716, 0x972A, 0x973E, 0x976A]
CHEST_OPEN, CHEST_CLOSE, CHEST_CLICK = 0xFB52, 0xFC0E, 0x0D24
PACK_CLICK, GEAR_CLICK = 0x0C16, 0x0DD4
RECT_PACK, RECT_CHEST, RECT_GEAR = 0x149E4, 0x14AAE, 0x14AE8
DELTA = [(0, -1), (1, 0), (0, 1), (-1, 0)]


class Items:
    def __init__(self):
        self.g = g = h2.Machine()
        self.said = []
        for a in (0x15B2, 0x472C, 0x10330, 0x10354, 0x1090):
            g.mu.mem_write(a, b'\x4e\x75')
        g.mu.hook_add(unicorn.UC_HOOK_CODE, self._say, begin=0x15B2, end=0x15B2)
        self.records = [g.alloc() for _ in range(4)]
        for i, p in enumerate(self.records):
            g.w32(0x559E + 4 * i, p)

    def _say(self, mu, addr, size, _u):
        d0 = mu.reg_read(h2.R.UC_M68K_REG_D0) & 0xFFFF
        d1 = mu.reg_read(h2.R.UC_M68K_REG_D1) & 0xFFFF
        self.said.append((d0, d1 if d0 == 0 else 0))

    def click(self, handler, rects, index):
        g = self.g
        x, y, w, h = struct.unpack('>4h', bytes(g.mu.mem_read(rects + 8 * index, 8)))
        g.w16(0x4A04, x + w // 2)
        g.w16(0x4A06, y + h // 2)
        g.call(handler)

    def load(self, level):
        g = self.g
        g.w16(0x8B3A, 10)
        g.w16(0x8B3C, 15)
        g.load_level(level)
        g.w16(0x8B48, 0)
        g.w16(0x8B4E, 0)
        for i in range(4):
            g.w16(0x8108 + 2 * i, i)
            g.mu.mem_write(self.records[i], bytes(0x28A))
        g.mu.mem_write(0x80C2, bytes(12))
        # the loader marks the party's stale square in the grid: take the file's byte again
        data = g.files[f'dng_{level:02d}.dat']
        width = struct.unpack_from('>H', data, 0)[0]
        grid = struct.unpack_from('>I', data, 4)[0]
        at = 8 * (g.r16(0x8B3C) * width + g.r16(0x8B3A)) + 2
        if grid + at < len(data):
            g.mu.mem_write(g.r32(0x968E) + at, data[grid + at:grid + at + 1])

    def state(self):
        g = self.g
        w, h = g.r16(0x968A), None
        data = g.files[f'dng_{g.r16(0x8B40):02d}.dat']
        h = struct.unpack_from('>H', data, 2)[0]
        parts = [bytes(g.mu.mem_read(g.r32(0x96B6), len(g.files['item.dat']))), bytes(g.mu.mem_read(g.r32(0x968E), 8 * w * h))]
        at = g.r32(0x96AE)
        while not g.r16(at) & 0x8000:
            parts.append(bytes(g.mu.mem_read(at, 12)))
            at += 12
        parts += [bytes(g.mu.mem_read(p, 0x28A)) for p in self.records]
        parts.append(bytes(g.mu.mem_read(0x80C2, 12)))
        parts.append(struct.pack('>H', g.r16(0x8B4E)))
        parts.append(json.dumps(self.said).encode())
        return hashlib.sha1(b''.join(parts)).hexdigest()[:12]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    it = Items()
    g = it.g
    rng = random.Random(11)
    items = g.files['item.dat']
    desc = g.files['itemdesc.dat']
    free = [i for i in range(1, len(items) // 10) if not any(items[10 * i:10 * i + 10])]
    # descriptions by the type nibble of word 0x18, so that worn places get things that fit and that do not
    kinds = [d for d in range(1, len(desc) // 76) if any(desc[76 * d:76 * d + 76])]
    levels = []
    for n in range(28):
        data = g.files[f'dng_{n:02d}.dat']
        w, h = struct.unpack_from('>HH', data, 0)
        offs = struct.unpack_from('>10I', data, 4)
        chests, piles = [], []
        at = offs[8]
        while at + 12 <= len(data) and not data[at] & 0x80:
            t, x, y = struct.unpack_from('>3H', data, at)
            if t:
                chests.append((x, y))
            at += 12
        for i in range(w * h):
            if data[offs[0] + 8 * i + 6] or data[offs[0] + 8 * i + 7]:
                piles.append((i % w, i // w))
        levels.append((chests, piles, w, h))
    cases, seen = [], {}
    for n in range(28):
        chests, piles, w, h = levels[n]
        for c in range(14):
            it.load(n)
            it.said.clear()
            targets = chests if c % 2 == 0 and chests else piles
            if not targets:
                continue
            tx, ty = targets[rng.randrange(len(targets))]
            facing = rng.randrange(4)
            front = c % 2 == 0 and bool(chests) or rng.random() < 0.5
            x, y = (tx - DELTA[facing][0], ty - DELTA[facing][1]) if front else (tx, ty)
            if not (0 <= x < w and 0 <= y < h):
                continue
            for reg, v in ((0x8B3A, x), (0x8B3C, y), (0x8B38, facing)):
                g.w16(reg, v)
            steps, spawned, opened = [], 0, False
            for _ in range(30):
                choice = rng.random()
                held = g.r16(0x8B4E)
                if choice < 0.1 and not held and spawned < 20:
                    thing, d = free[spawned], rng.randrange(len(kinds))
                    spawned += 1
                    op = ['spawn', thing, d]
                    g.mu.mem_write(g.r32(0x96B6) + 10 * thing, struct.pack('>5H', kinds[d], 0, 0, 0, 0))
                    g.w16(0x8B4E, thing)
                elif choice < 0.45:
                    op = ['floor', rng.randrange(4)]
                    g.call(FLOOR[op[1]])
                elif choice < 0.55 and not opened:
                    at = g.r32(0x96AE)
                    key = 0
                    while not g.r16(at) & 0x8000:
                        if g.r16(at) and (g.r16(at + 2), g.r16(at + 4)) == (x + DELTA[facing][0], y + DELTA[facing][1]):
                            key = g.r16(at + 6)
                            break
                        at += 12
                    if key and rng.random() < 0.6 and spawned < 20:
                        # make the key this lock asks for (the description is read, not written here)
                        thing = free[spawned]
                        spawned += 1
                        g.mu.mem_write(g.r32(0x96B6) + 10 * thing, struct.pack('>5H', key, 0, 0, 0, 0))
                        g.w16(0x8B4E, thing)
                        steps.append([['key', thing], it.state()])
                    op = ['open']
                    was = bytes(g.mu.mem_read(0x80C2, 12))
                    g.w16(0x80EE, 0)
                    g.call(CHEST_OPEN)
                    opened = g.r16(0x80EE) == 1
                    del was
                elif choice < 0.7 and opened:
                    op = ['slot', rng.randrange(6)]
                    it.click(CHEST_CLICK, RECT_CHEST, op[1] + 1)
                elif choice < 0.75 and opened:
                    op = ['close']
                    g.call(CHEST_CLOSE)
                    opened = False
                elif choice < 0.87:
                    op = ['pack', rng.randrange(4), rng.randrange(25)]
                    g.w16(0x80F8, op[1])
                    it.click(PACK_CLICK, RECT_PACK, op[2])
                else:
                    op = ['gear', rng.randrange(4), rng.randrange(8)]
                    g.w16(0x80F8, op[1])
                    it.click(GEAR_CLICK, RECT_GEAR, op[2] + 1)
                seen[op[0]] = seen.get(op[0], 0) + 1
                steps.append([op, it.state()])
            cases.append({'level': n, 'x': x, 'y': y, 'facing': facing, 'steps': steps})
        print('level', n, len(cases), flush=True) if n % 7 == 0 else None
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps({'cases': cases}).encode())
    print(len(cases), seen)


if __name__ == '__main__':
    main()

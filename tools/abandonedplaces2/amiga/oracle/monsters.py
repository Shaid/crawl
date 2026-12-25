"""Differential oracle for monsters.ts: the game's monster frame (0xBAC4) run on its levels with a made-up
party (position, values), made-up damage and carried things. Per frame only a hash of the state.

    monsters.py --out ../vectors/monsters.json.gz [--levels a:b]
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

FRAMES = 160


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    g = h2.Machine()
    for at in (0x170DC,):
        g.mu.mem_write(at, b'\x4e\x75')
    records = [g.alloc() for _ in range(4)]
    for i, p in enumerate(records):
        g.w32(0x559E + 4 * i, p)
    dice = g.alloc()
    g.mu.mem_write(dice, g.files['rnd.dat'])
    missiles = g.alloc()
    programs = g.alloc(0x40000)
    g.mu.mem_write(programs, g.files['button.dat'])
    main = g.files['main'][0x20:]
    rng = random.Random(21)
    cases = []
    for level in range(28):
        data = g.files[f'dng_{level:02d}.dat']
        width, height = struct.unpack_from('>HH', data, 0)
        offs = struct.unpack_from('>10I', data, 4)
        monsters = []
        at = offs[1]
        while not data[at] & 0x80:
            if data[at] or data[at + 1]:
                monsters.append(((at - offs[1]) // 30, struct.unpack_from('>HH', data, at + 0x12)))
            at += 30
        if not monsters:
            continue
        for c in range(10):
            g.w16(0x8B3A, 0)
            g.w16(0x8B3C, 0)
            g.load_level(level)
            grid = g.r32(0x968E)
            g.mu.mem_write(grid + 2, data[offs[0] + 2:offs[0] + 3])
            g.w32(0x533E, dice)
            g.w32(0x96D2, programs)
            g.w32(0x96BA, missiles)
            g.mu.mem_write(missiles, bytes(32 * 32) + b'\xff\xff')
            g.w16(0x116E0, struct.unpack_from('>H', main, 0x120EE + 4 * level)[0])
            g.w16(0x116E2, struct.unpack_from('>H', main, 0x120EE + 4 * level + 2)[0])
            # the party stands next to a monster, on a square without a wall
            index, (mx, my) = monsters[rng.randrange(len(monsters))]
            spots = [(mx + dx, my + dy) for dx in range(-3, 4) for dy in range(-3, 4)
                     if 0 < mx + dx < width - 1 and 0 < my + dy < height - 1 and not data[offs[0] + 8 * ((my + dy) * width + mx + dx) + 5] & 0x81]
            if c % 2:
                spots = [s for s in spots if abs(s[0] - mx) + abs(s[1] - my) == 1] or spots
            x, y = spots[rng.randrange(len(spots))]
            facing = rng.randrange(4)
            rnd = rng.randrange(512)
            order = [0, 1, 2, 3]
            rng.shuffle(order)
            for i, v in enumerate(order):
                g.w16(0x8108 + 2 * i, v)
            chars = []
            for i in range(4):
                words = {0x11E: rng.choice([0, 3, 20, 200, 3000]), 0x108: 3000, 0x12A: rng.choice([0, 20, 60, 2000])}
                g.mu.mem_write(records[i], bytes(0x28A))
                for o, v in words.items():
                    g.w16(records[i] + o, v)
                chars.append(words)
            pokes, things = [], []
            mon_at = g.r32(0x9692)
            things_at = g.r32(0x96B6)
            free = [i for i in range(1, len(g.files['item.dat']) // 10) if not any(g.files['item.dat'][10 * i:10 * i + 10])]
            used = 0
            for k, (i, (ax, ay)) in enumerate(monsters):
                if rng.random() < 0.25 and used < 20:
                    pile = free[used:used + rng.randrange(1, 3)]
                    used += len(pile)
                    for j, t in enumerate(pile):
                        words = (1, pile[j - 1] if j else 0, pile[j + 1] if j + 1 < len(pile) else 0, 0, 0)
                        things.append([t, list(words)])
                        g.mu.mem_write(things_at + 10 * t, struct.pack('>5H', *words))
                    pokes.append(['m', i, 0x1C, pile[0]])
                if c % 3 == 0 and rng.random() < 0.5:
                    pokes.append(['m', i, 0x1A, rng.randrange(0, 4)])
                    pokes.append(['c', ay * width + ax, 0, rng.choice([1, 2, 3])])
            for p in pokes:
                if p[0] == 'm':
                    g.w16(mon_at + 30 * p[1] + p[2], p[3])
                else:
                    byte = grid + 8 * p[1] + p[2]
                    g.mu.mem_write(byte, bytes([g.r8(byte) | p[3]]))
            g.w16(0x8B3A, x)
            g.w16(0x8B3C, y)
            g.w16(0x8B38, facing)
            g.w16(0x34F4, rnd)
            mark = grid + 8 * (y * width + x) + 2
            g.mu.mem_write(mark, bytes([g.r8(mark) | 1]))

            def state():
                parts = [bytes(g.mu.mem_read(grid, 8 * width * height))]
                p = mon_at
                while not g.r16(p) & 0x8000:
                    parts.append(bytes(g.mu.mem_read(p, 30)))
                    p += 30
                parts.append(bytes(g.mu.mem_read(things_at, len(g.files['item.dat']))))
                for r in records:
                    parts.append(bytes(g.mu.mem_read(r + 0x11E, 2)))
                    parts.append(bytes(g.mu.mem_read(r + 0x27A, 4)))
                for s in range(32):
                    m = bytes(g.mu.mem_read(missiles + 32 * s, 32))
                    if m[0] or m[1]:
                        parts.append(m)
                parts.append(struct.pack('>H', g.r16(0x34F4)))
                return hashlib.sha1(b''.join(parts)).hexdigest()[:10]

            hashes = []
            for _ in range(FRAMES):
                try:
                    g.call(0xBAC4)
                except RuntimeError:
                    a0 = g.mu.reg_read(h2.R.UC_M68K_REG_A0)
                    print('stuck case level', level, c, 'frame', _, 'record', struct.unpack('>15H', bytes(g.mu.mem_read(mon_at + (a0 - mon_at) // 30 * 30, 30))), hex(a0 - mon_at), flush=True)
                    raise
                hashes.append(state())
            cases.append({'level': level, 'x': x, 'y': y, 'facing': facing, 'rnd': rnd, 'order': order, 'chars': chars,
                          'things': things, 'pokes': pokes, 'hashes': ' '.join(hashes)})
        print('level', level, len(cases), flush=True)
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps({'cases': cases}).encode())
    print(len(cases), len(cases) * FRAMES)


if __name__ == '__main__':
    main()

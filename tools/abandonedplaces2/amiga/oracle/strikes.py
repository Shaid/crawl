"""Differential oracle for combat.ts: right clicks on the hands (0x9BB8..0x9C0C) and the recovery routine
(0xBCE8), with made-up characters facing the monsters of the game's levels. Only close weapons and bare
hands; per step a hash of the state.

    strikes.py --out ../vectors/strikes.json.gz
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

CLICK = [0x9BB8, 0x9BC4, 0x9BD0, 0x9BDC, 0x9BE8, 0x9BF4, 0x9C00, 0x9C0C]
DELTA = [(0, -1), (1, 0), (0, 1), (-1, 0)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    g = h2.Machine()
    for at in (0x170DC, 0x15B2):
        g.mu.mem_write(at, b'\x4e\x75')
    records = [g.alloc() for _ in range(4)]
    for i, p in enumerate(records):
        g.w32(0x559E + 4 * i, p)
    dice = g.alloc()
    g.mu.mem_write(dice, g.files['rnd.dat'])
    main = g.files['main'][0x20:]
    desc = g.files['itemdesc.dat']
    word = lambda i, o: struct.unpack_from('>H', desc, 76 * i + o)[0]
    weapons = [i for i in range(1, len(desc) // 76) if word(i, 0x18) & 0x10 and not word(i, 0x1A)]
    rng = random.Random(31)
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
        for c in range(12):
            g.load_level(level)
            grid, mon_at, things_at = g.r32(0x968E), g.r32(0x9692), g.r32(0x96B6)
            g.w32(0x533E, dice)
            g.w16(0x116E0, struct.unpack_from('>H', main, 0x120EE + 4 * level)[0])
            g.w16(0x116E2, struct.unpack_from('>H', main, 0x120EE + 4 * level + 2)[0])
            index, (mx, my) = monsters[rng.randrange(len(monsters))]
            facing = rng.randrange(4)
            x, y = mx - DELTA[facing][0], my - DELTA[facing][1]
            if not (0 <= x < width and 0 <= y < height):
                continue
            g.w16(0x8B3A, x)
            g.w16(0x8B3C, y)
            g.w16(0x8B38, facing)
            rnd = rng.randrange(512)
            g.w16(0x34F4, rnd)
            order = [0, 1, 2, 3]
            rng.shuffle(order)
            for i, v in enumerate(order):
                g.w16(0x8108 + 2 * i, v)
            # give the monster hit points that a few blows can use up
            hp = rng.randrange(1, 200)
            g.w16(mon_at + 30 * index + 0x1A, hp)
            free = [i for i in range(1, len(g.files['item.dat']) // 10) if not any(g.files['item.dat'][10 * i:10 * i + 10])]
            chars, things = [], []
            for i in range(4):
                words = {0x11E: rng.choice([0, 30, 30, 30]), 0xDE: rng.choice([0, 0, 0, 1]), 0x128: rng.randrange(1, 5), 0x12C: rng.randrange(0, 40), 0x12E: rng.randrange(0, 20)}
                hands = []
                for h in range(2):
                    if words[0xDE] == 0 and rng.random() < 0.4:
                        words[0x160 + 2 * h] = 0
                        hands.append(None)
                    else:
                        t = free[2 * i + h]
                        rank = rng.randrange(len(weapons))
                        words[0x160 + 2 * h] = t
                        things.append([t, rank])
                        g.mu.mem_write(things_at + 10 * t, struct.pack('>5H', weapons[rank], 0, 0, 0, 0))
                g.mu.mem_write(records[i], bytes(0x28A))
                for o, v in words.items():
                    g.w16(records[i] + o, v)
                chars.append(words)

            def state():
                parts = []
                p = mon_at
                while not g.r16(p) & 0x8000:
                    parts.append(bytes(g.mu.mem_read(p, 30)))
                    p += 30
                for r in records:
                    parts.append(bytes(g.mu.mem_read(r, 0x28A)))
                parts.append(struct.pack('>H', g.r16(0x34F4)))
                return hashlib.sha1(b''.join(parts)).hexdigest()[:10]

            steps = []
            for _ in range(40):
                if rng.random() < 0.6:
                    position, hand = rng.randrange(4), rng.randrange(2)
                    op = ['strike', position, hand]
                    g.call(CLICK[2 * position + hand])
                else:
                    op = ['recover']
                    g.call(0xBCE8)
                steps.append([op, state()])
            cases.append({'level': level, 'x': x, 'y': y, 'facing': facing, 'rnd': rnd, 'order': order, 'monster': [index, hp],
                          'chars': chars, 'things': things, 'steps': steps})
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps({'cases': cases}).encode())
    print(len(cases), sum(len(c['steps']) for c in cases))


if __name__ == '__main__':
    main()

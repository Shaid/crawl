"""Vectors of the game's own movement and trigger routines: command scripts and the state after each.

    world.py --out ../vectors/world.json.gz             (all 36 levels, about two minutes)
    world.py --levels 0:12 --out part.json.gz           one dungeon
    world.py --merge a.json.gz b.json.gz --out ...

A script starts on a chosen square of a level (next to a switch, plate, door, teleport ... or at
random) and presses movement buttons, runs frames, clicks the faced switch or plaque, and puts keys
into the hand. After each command the state (pose, level, area, held item, flags, grid words and the
object lists) is hashed. Run from the game: the handlers of the six buttons, the frame routines
0x8004, 0x916E, 0x7342, 0x7246, 0x74BE, the floor places, the niche and the click handlers and everything they call. Replaced by RTS: sound,
screen redraw, the wall launchers 0x7652, the integrity checks 0x7E00 / 0x7EAC and the character
effects 0x3B1C / 0x3B8C. Only hashes of data made from the user's files are stored.
"""
import argparse
import gzip
import hashlib
import json
import random
import struct
import sys
from pathlib import Path

import unicorn
from unicorn import m68k_const as R

sys.path.insert(0, str(Path(__file__).resolve().parent))
import harness as h  # noqa: E402

SIZES = [0xA, 0xE, 0xC, 0xC, 0xA, 0x10, 0xA, 0x40, 0x20, 0x14]
LIST_PTR = [0x12A0C + 4 * i for i in range(10)]
BUTTONS = {'turnL': 0x5BC0, 'fwd': 0x5B3C, 'turnR': 0x5BE4, 'left': 0x5B72, 'back': 0x5B60, 'right': 0x5B4E}
NEIGHBOURS = [(0, -1), (1, 0), (0, 1), (-1, 0)]
DUNGEON = 0x2000000


class Leave(Exception):
    pass


class Game(h.Machine):
    def __init__(self):
        super().__init__()
        for a in (0x128F0, 0x127EA, 0xEE7C, 0xDBA8, 0x7652, 0x7E00, 0x7EAC, 0x3B1C, 0x3B8C):
            self.mu.mem_write(a, b'\x4e\x75')
        self.call(0x11498)
        self.left = False
        self.mu.hook_add(unicorn.UC_HOOK_CODE, self._leave, begin=0x5D02, end=0x5D02)

    def _leave(self, mu, addr, size, _u):
        self.left = True
        mu.reg_write(R.UC_M68K_REG_PC, 0x5D4E)      # leaving: skip the save and `trap #0`, report a bump

    def start(self, dungeon, level, pose, area):
        self.mu.mem_write(0x1072C, b'\0' * 16)
        for a in (0x604C, 0x604E, 0x7748, 0x774A, 0x72C8, 0x74BC, 0x75AA):
            self.w16(a, 0)
        for a in (0x72CA, 0x74B0, 0x74B4, 0x74B8, 0x759E, 0x75A2, 0x75A6):
            self.w32(a, 0)
        self.left = False
        self.load_level(dungeon, level, area, pose=pose)

    def state(self):
        out = bytearray(struct.pack('>7H', self.r16(0x1072E), self.r16(0x10730), self.r16(0x10732),
                                    self.r16(0x10AF2), self.r16(0x604C), 1 if self.left else 0,
                                    self.r16(0x604E)))
        out += self.mu.mem_read(self.r32(0x5DC0), 2048)
        for k, size in enumerate(SIZES):
            p = self.r32(LIST_PTR[k])
            while not self.r8(p) & 0x80:
                out += self.mu.mem_read(p, size)
                p += size
            out += b'\xff\xff'
        return bytes(out)

    def command(self, op):
        if op in BUTTONS:
            self.call(0x7FE2)
            self.call(BUTTONS[op])
        elif op == 'tick':
            for a in (0x8004, 0x916E, 0x7342, 0x7246, 0x74BE):
                self.call(a)
        elif op == 'use':
            if self.r32(0x75A2):
                self.call(self.r32(0x75A2))
        elif op == 'read':
            if self.r32(0x72CA):
                self.call(0x72CE)
        elif op.startswith('floor'):
            self.call([0x5DC4, 0x5DD6, 0x5DE8, 0x5DFA][int(op[5])])
        elif op == 'niche':
            if self.r32(0x74B4):
                self.call(self.r32(0x74B4))
        elif op.startswith('slot'):
            p = self.r32(0x74B0)
            if p and self.r8(p + 7):
                self.call([0x7418, 0x7464][int(op[4])])
        elif op.startswith('lock'):
            self.w16(0x604C, self.files['module'][0x20 + 0x7330 + int(op[4:])])
        elif op.startswith('key'):
            self.w16(0x604C, int(op[3:]))


def lists_of(rec):
    p = 0x900
    out = []
    for size in SIZES:
        L = []
        while not rec[p] & 0x80:
            L.append(rec[p:p + size])
            p += size
        p += 2
        out.append(L)
    return out


def scripts(files, level_index, rng, count):
    """Command scripts for one level, aimed at its triggers."""
    d, lv = level_index // 12 + 1, level_index % 12 + 1
    rec = files[f'dungeon{d}'][(lv - 1) * 0x2AA4:lv * 0x2AA4]
    words = struct.unpack('>1024H', rec[:2048])
    lists = lists_of(rec)
    keys = files['module'][0x20 + 0x7330:0x20 + 0x7342]

    def open_cell(x, y):
        return 0 <= x < 32 and 0 <= y < 32 and not words[y * 32 + x] & 1

    targets = []        # (x, y, facing or None, lock numbers)
    for r in lists[9]:
        t, x, y = struct.unpack('>3H', r[:6])
        if not t:
            continue
        lock = struct.unpack('>H', r[16:18])[0]
        if t in (1, 2):
            targets.append((x, y, r[6] & 3, lock))
        else:
            for f, (dx, dy) in enumerate(NEIGHBOURS):
                if open_cell(x - dx, y - dy):
                    targets.append((x - dx, y - dy, f, lock))
                    break
    for r in lists[7] + lists[6]:
        t, x, y = struct.unpack('>3H', r[:6])
        if not t:
            continue
        for f, (dx, dy) in enumerate(NEIGHBOURS):
            if open_cell(x - dx, y - dy):
                lock = struct.unpack('>H', r[6:8])[0] if len(r) == 64 and t == 4 else 0
                targets.append((x - dx, y - dy, f, lock))
                break
    piles, niches = [], []
    for r in lists[0]:
        t, x, y = struct.unpack('>3H', r[:6])
        if not t:
            continue
        for f, (dx, dy) in enumerate(NEIGHBOURS):
            if open_cell(x - dx, y - dy):
                piles.append((x - dx, y - dy, f))
                break
    for r in lists[5]:
        t, x, y = struct.unpack('>3H', r[:6])
        if t == 3:
            niches.append((x, y, r[6] & 3))
    rng.shuffle(targets)
    rng.shuffle(piles)
    cells = [(x, y) for y in range(32) for x in range(32) if open_cell(x, y)]
    for n in range(count):
        if n < len(targets) and n < count - 6:
            x, y, f, lock = targets[n]
            ops = ['tick']
        else:
            x, y = rng.choice(cells)
            f, lock, ops = rng.randrange(4), 0, []
        key = keys[lock] if lock < len(keys) else 0
        if key and rng.random() < 0.8:
            ops.append(f'lock{lock}')     # the code itself stays in the user's file
        if ops[:1] == ['tick']:
            ops += rng.choice([['use', 'tick', 'tick', 'fwd', 'tick'], ['fwd', 'tick', 'tick', 'back', 'tick'],
                               ['read', 'tick', 'use', 'tick', 'fwd'], ['use', 'tick', 'turnL', 'tick', 'turnR', 'tick', 'use']])
        for _ in range(rng.randrange(20, 40)):
            ops.append(rng.choices(['fwd', 'turnL', 'turnR', 'back', 'left', 'right', 'tick', 'use', 'read'],
                                   [8, 3, 3, 1, 1, 1, 12, 3, 1])[0])
        yield dict(level=level_index, x=x, y=y, facing=f, area=0, ops=ops)
    # items: take, carry, put down; niches opened and emptied
    for x, y, f in piles[:6]:
        ops = ['tick']
        for _ in range(rng.randrange(25, 45)):
            ops.append(rng.choices(['floor0', 'floor1', 'floor2', 'floor3', 'fwd', 'turnL', 'turnR', 'back', 'tick'],
                                   [6, 6, 6, 6, 4, 2, 2, 2, 3])[0])
        yield dict(level=level_index, x=x, y=y, facing=f, area=0, ops=ops)
    for x, y, f in niches[:3]:
        ops = ['tick', 'niche', 'tick']
        for _ in range(rng.randrange(20, 35)):
            ops.append(rng.choices(['slot0', 'slot1', 'niche', 'tick', 'floor2', 'floor3', 'turnL', 'turnR'],
                                   [8, 8, 2, 3, 3, 3, 1, 1])[0])
        yield dict(level=level_index, x=x, y=y, facing=f, area=0, ops=ops)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--levels', default='0:36')
    ap.add_argument('--count', type=int, default=30)
    ap.add_argument('--merge', nargs='*')
    a = ap.parse_args()
    if a.merge:
        cases = []
        for p in a.merge:
            cases += json.loads(gzip.decompress(Path(p).read_bytes()))['cases']
    else:
        lo, hi = map(int, a.levels.split(':'))
        m = Game()
        cases, broken = [], 0
        for i in range(lo, hi):
            for s in scripts(m.files, i, random.Random(i * 131 + 7), a.count):
                m.start(i // 12 + 1, i % 12 + 1, (s['x'], s['y'], s['facing']), 0)
                hashes, done = [], []
                for op in s['ops']:
                    try:
                        m.command(op)
                    except Exception as e:          # noqa: BLE001 (report, cut the script, restart)
                        broken += 1
                        print('stopped', i, op, hex(m.mu.reg_read(R.UC_M68K_REG_PC)), e)
                        m = Game()
                        break
                    done.append(op)
                    hashes.append(hashlib.sha1(m.state()).hexdigest()[:12])
                    if m.left:
                        break
                s['ops'] = ' '.join(done)
                s['hashes'] = ' '.join(hashes)
                cases.append(s)
        print('levels', a.levels, 'broken', broken)
    Path(a.out).write_bytes(gzip.compress(json.dumps({'cases': cases}, separators=(',', ':')).encode(), 9, mtime=0))
    print(len(cases), 'scripts')


if __name__ == '__main__':
    main()

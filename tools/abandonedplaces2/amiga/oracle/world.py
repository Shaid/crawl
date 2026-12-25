"""Differential oracle for world.ts: the game's movement, plate, click, gate, pit, push and program routines
on all 28 levels, driven by made-up command scripts. Per command the whole touched state is hashed.

    world.py --out OUT.json.gz [--levels a:b]; world.py --merge A B ... --out ../vectors/world.json.gz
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
from unicorn import m68k_const as R

spec = importlib.util.spec_from_file_location('ap2_harness', Path(__file__).resolve().parent / 'harness.py')
h2 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h2)

DELTA = [(0, -1), (1, 0), (0, 1), (-1, 0)]
CALLS = dict(plates=0xFCDC, gates=0xC530, pit=0xB8C2, run=0xBA62, push=0xBE98, switch=0xFA0C, keyhole=0xF948,
             lever=0xFA84)
CHAR_BYTES = 0x200


class Game(h2.Machine):
    def __init__(self):
        super().__init__()
        mu = self.mu
        for a in (0x15B2, 0x19FA, 0x12732, 0x170DC, 0xF5BC, 0x1119A, 0x111CC, 0x10330, 0x10354, 0x10378):
            mu.mem_write(a, b'\x4e\x75')
        self.log = []
        for a, kind in ((0x15B2, 'refused'), (0x19FA, 'message'), (0x12732, 'level')):
            mu.hook_add(unicorn.UC_HOOK_CODE, lambda u, ad, s, k: self.log.append((k, u.reg_read(R.UC_M68K_REG_D0) & 0xFFFF)),
                        kind, begin=a, end=a)
        self.programs = self.alloc()
        self.chars = [self.alloc() for _ in range(4)]

    def start(self, level):
        self.load_level(level)
        mu = self.mu
        # the loader marks the party's square for the pose left over from the last script (0x93CC): take
        # the level and the things afresh
        mu.mem_write(self.level_buf, self.files[f'dng_{level:02d}.dat'])
        mu.mem_write(self.r32(0x96CA), self.files['item.dat'])
        self.call(0x9402)
        mu.mem_write(self.programs, self.files['button.dat'])
        self.w32(0x96D2, self.programs)
        for i, a in enumerate(self.chars):
            mu.mem_write(a, bytes(CHAR_BYTES))
            self.w32(0x559E + 4 * i, a)
        mu.mem_write(self.r32(0x533E), self.files['rnd.dat'])
        missiles = self.r32(0x96BA)
        mu.mem_write(missiles, bytes(32 * 32) + b'\xff\xff')
        for a in (0x8B4E, 0x8D62, 0x8D66, 0x34F4, 0x80EE, 0x54E8, 0x8D68):
            self.w16(a, 0)
        mu.mem_write(0x8B50, bytes(128))
        self.log = []

    def setup(self, c):
        self.start(c['level'])
        if 'programs' in c:
            self.mu.mem_write(self.programs, bytes.fromhex(c['programs']))
        self.w16(0x8B3A, c['x']); self.w16(0x8B3C, c['y']); self.w16(0x8B38, c['facing'])
        cell = self.cell_at(c['x'], c['y'])
        self.mu.mem_write(cell + 2, bytes([self.r8(cell + 2) | 1]))
        for who, places in enumerate(c['items']):
            for offset, thing in places:
                self.w16(self.chars[who] + offset, thing)
        for i, v in enumerate(c['order']):
            self.w16(0x8108 + 2 * i, v)
        self.w16(0x8D62, c['levitate'])
        self.push_phase = 0

    def cell_at(self, x, y):
        return self.r32(0x968E) + 8 * (self.r16(0x968A) * y + x)

    def command(self, op):
        self.log = []
        x, y, f = self.r16(0x8B3A), self.r16(0x8B3C), self.r16(0x8B38)
        if op in ('turnL', 'turnR'):
            self.w16(0x8B38, (f + (1 if op == 'turnR' else 3)) & 3)
        elif op.startswith('step'):
            dx, dy = DELTA[(f + int(op[4])) & 3]
            self.call(0x9A12, d0=(x + dx) & 0xFFFF, d1=(y + dy) & 0xFFFF, a0=self.cell_at(x, y))
        elif op.startswith('hold'):
            self.w16(0x8B4E, int(op[4:]))
        elif op == 'tick':
            for name in ('plates', 'gates', 'pit', 'run'):
                self.call(CALLS[name])
            self.push_phase ^= 1
            if not self.push_phase:
                self.call(CALLS['push'])
        else:
            self.call(CALLS[op])

    def state(self):
        level = self.files[f'dng_{self.r16(0x8B40):02d}.dat']
        out = bytearray(struct.pack('>7H', self.r16(0x8B3A), self.r16(0x8B3C), self.r16(0x8B38), self.r16(0x8B4E),
                                    self.r16(0x34F4), 0, 0))
        out += self.mu.mem_read(self.level_buf, len(level))
        out += self.mu.mem_read(0x8B50, 128)
        out += self.mu.mem_read(self.r32(0x96BA), 32 * 32)
        for a in self.chars:
            out += self.mu.mem_read(a, CHAR_BYTES)
        out += self.mu.mem_read(self.r32(0x96CA), len(self.files['item.dat']))
        out += repr(self.log).encode()
        return hashlib.sha1(bytes(out)).hexdigest()[:12]


def scripts(game, level, rng):
    d = game.files[f'dng_{level:02d}.dat']
    w, h = struct.unpack('>HH', d[:4])
    off = struct.unpack('>10I', d[4:44])
    cell = lambda x, y: d[off[0] + 8 * (y * w + x):off[0] + 8 * (y * w + x) + 8]
    free = lambda x, y: 0 <= x < w and 0 <= y < h and not (cell(x, y)[5] & 0x81 or cell(x, y)[3] & 6 or cell(x, y)[1] & 1)

    def recs(n, size):
        p = off[n]
        while not d[p] & 0x80:
            if d[p] | d[p + 1]:
                yield d[p:p + size]
            p += size
    mechs = list(recs(2, 36))
    places = [struct.unpack('>H', game.files['main'][0x20 + 0x11566 + 2 * i:0x22 + 0x11566 + 2 * i])[0] for i in range(16)]
    used = sorted({i for i in range(1, len(game.files['item.dat']) // 10) if game.files['item.dat'][10 * i + 1]})

    def case(x, y, f, ops, keys=()):
        items = [[[o, rng.choice(used)] for o in rng.sample(places, 6)] + [[o, k] for o, k in zip(places[:2], keys)] for _ in range(4)]
        return dict(level=level, x=x, y=y, facing=f, order=rng.sample(range(4), 3), levitate=0, items=items, ops=ops)

    def walk(n, extra):
        weights = dict(step0=8, step1=2, step2=2, step3=2, turnL=3, turnR=3, tick=10)
        weights.update(extra)
        return ['tick'] + rng.choices(list(weights), list(weights.values()), k=n)

    for m in rng.sample(mechs, min(len(mechs), 24)):
        t = struct.unpack('>H', m[:2])[0]
        x, y, side, variant, mask = (struct.unpack('>H', m[o:o + 2])[0] for o in (0x16, 0x18, 0x1A, 0x1C, 0x14))
        key = struct.unpack('>H', m[0x20:0x22])[0]
        # a thing of the key's kind, to hold
        things = [i for i in range(1, len(game.files['item.dat']) // 10)
                  if struct.unpack('>H', game.files['item.dat'][10 * i:10 * i + 2])[0] == key]
        hold = [f'hold{rng.choice(things) if things and rng.random() < 0.7 else rng.choice(used)}']
        if t == 2:
            yield case(x, y, side & 3, hold + ['tick', 'switch', 'keyhole'] + ['tick'] * 6 +
                       walk(30, dict(switch=5, keyhole=4)))
        else:
            near = [(x - dx, y - dy, f) for f, (dx, dy) in enumerate(DELTA) if free(x - dx, y - dy)]
            if not near:
                continue
            px, py, f = rng.choice(near)
            if t == 3:
                yield case(px, py, f, hold + ['tick', 'lever'] + ['tick'] * 10 + walk(30, dict(lever=5)))
            else:
                yield case(px, py, f, ['tick', 'step0'] + ['tick'] * 8 + ['step2'] + ['tick'] * 8 + walk(20, {}))
    # pits, push squares, stairs
    special = [(x, y) for y in range(h) for x in range(w) if cell(x, y)[4] & 0x3C or cell(x, y)[3] & 0xF0]
    for x, y in rng.sample(special, min(len(special), 12)):
        near = [(x - dx, y - dy, f) for f, (dx, dy) in enumerate(DELTA) if free(x - dx, y - dy)]
        if near:
            px, py, f = rng.choice(near)
            c = case(px, py, f, ['step0', 'tick', 'tick', 'tick'] + walk(16, {}))
            c['levitate'] = rng.randrange(2) if cell(x, y)[4] & 4 else 0
            yield c


def synthetic(game, rng, count):
    """Made-up programs for the flag operations the game's own programs hardly reach: every program number
    points to one random straight program that ends in a wait."""
    for _ in range(count):
        level = rng.randrange(24)
        head = 64 * 4
        body = bytearray()
        steps = []
        for _ in range(12):
            op = rng.choice([25, 27, 27, 26, 36, 35, 1, 2, 3])
            if op in (25, 26, 27):
                steps.append((op, rng.randrange(16), rng.randrange(4), 0))
            elif op == 36:
                steps.append((op, rng.randrange(400), rng.randrange(4), 0))
            elif op == 35:
                steps.append((op, rng.randrange(4), 0x8008 + 2 * rng.randrange(4), 0))
            else:
                steps.append((op, rng.randrange(9), 0x8008 + 2 * rng.randrange(4), 0))
        steps += [(14, 2, 0, 0), (29, 0, 0, 0)]
        for st in steps:
            body += struct.pack('>4H', *st)
        programs = struct.pack('>64I', *([head] * 64)) + body
        base = next(scripts(game, level, random.Random(rng.randrange(1 << 30))))
        yield dict(base, ops=['tick'] * 8, programs=programs.hex())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--levels', default='0:28')
    ap.add_argument('--merge', nargs='*')
    ap.add_argument('--synthetic', type=int, default=0, help='this many made-up programs instead of the levels')
    a = ap.parse_args()
    cases = []
    if a.merge:
        for f in a.merge:
            cases += json.loads(gzip.decompress(Path(f).read_bytes()))['cases']
    else:
        game = Game()
        lo, hi = map(int, a.levels.split(':'))
        broken = 0
        groups = [scripts(game, level, random.Random(100 + level)) for level in range(lo, hi)]
        if a.synthetic:
            groups = [synthetic(game, random.Random(5), a.synthetic)]
        for group in groups:
            for c in list(group):
                level = c['level']
                game.setup(c)
                hashes, done = [], []
                for op in c['ops']:
                    try:
                        game.command(op)
                    except Exception as e:          # noqa: BLE001 (report, cut the script, restart)
                        broken += 1
                        print('stopped', level, op, hex(game.mu.reg_read(R.UC_M68K_REG_PC)), e)
                        game = Game()
                        break
                    done.append(op)
                    hashes.append(game.state())
                    if any(k == 'level' for k, _ in game.log):
                        break       # the harness does not load the next level
                cases.append(dict(c, ops=' '.join(done), hashes=' '.join(hashes)))
        print('broken', broken)
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps(dict(cases=cases), separators=(',', ':')).encode())
    print(len(cases), 'scripts')


if __name__ == '__main__':
    main()

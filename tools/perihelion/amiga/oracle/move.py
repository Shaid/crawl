#!/usr/bin/env python3
"""Perihelion dungeon movement oracle: the main program's own routines under Unicorn (68000).

Units (runtime addresses, image loaded at $80000):
  step  the key handlers $BCF26 (w) $BCFDC (s) $BD0A2 (a) $BD150 (d), run to their exit
  tp    the teleport / ladder routine $BDD0E (runs after every action)
  door  the use-command body $BD31C..: lock list scan $BD374, interlock test $BD3CC
Screen, message and sound calls are stubbed.

  oracle/move.py synth   writes move-vectors.json (made-up grids and records, committed)
  oracle/move.py retail  writes move-retail.json (hashes only, over the user's own tables)
"""
import hashlib, json, random, sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_CODE, UC_HOOK_INTR
from unicorn.m68k_const import *
from unicorn.m68k_const import UC_CPU_M68K_M68000

ROOT = Path(__file__).resolve().parents[4]
HERE = Path(__file__).resolve().parent
BASE = 0x80000
IMAGE = ROOT / 'data/perihelion/amiga/PerihelionData/000316B00105D570'
SCRATCH = 0x200000          # synthetic grid / lists live here
STACK = 0x1F0000
STUBS = [0xE9076, 0xEBDD0, 0xEBDB6, 0xBD8C4]
X, Y, FACE, PX, PY = 0xF2C06, 0xF2C0A, 0xF2C0E, 0xF2C08, 0xF2C0C
DNUM, PROG, STEPS, ACT, MODE = 0xF2C1E, 0xF2C1C, 0xF2C04, 0xBDE22, 0xF2C30
STRUCT = 0xC4C86
HANDLER = {'w': 0xBCF26, 's': 0xBCFDC, 'a': 0xBD0A2, 'd': 0xBD150}


class M:
    def __init__(self):
        self.image = IMAGE.read_bytes()
        u = self.u = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        u.ctl_set_cpu_model(UC_CPU_M68K_M68000)
        u.mem_map(0, 0x300000)
        u.mem_write(BASE, self.image)
        for s in STUBS:
            u.mem_write(s, b'\x4e\x75')
        self.stops = set()
        self.hooked = set()
        self.shown = 0
        self.hit = None
        for s in STUBS[:3]:
            u.hook_add(UC_HOOK_CODE, self._msg, begin=s, end=s)

    def _msg(self, u, a, s, d):
        if a != 0xE9076:
            self.shown = 1

    def w(self, a, v):
        self.u.mem_write(a, int(v & 0xFFFF).to_bytes(2, 'big'))

    def l(self, a, v):
        self.u.mem_write(a, int(v).to_bytes(4, 'big'))

    def r(self, a):
        return int.from_bytes(self.u.mem_read(a, 2), 'big')

    def run(self, start, stops):
        """run until the PC reaches one of `stops` (the RTS sentinel included)"""
        u = self.u
        u.reg_write(UC_M68K_REG_A7, STACK)
        self.l(STACK, 0x2F0000)
        self.hit = None
        stops = set(stops) | {0x2F0000}
        for a in stops - self.hooked:
            u.hook_add(UC_HOOK_CODE, self._stop, begin=a, end=a)
            self.hooked.add(a)
        self.stops = stops
        u.emu_start(start, 0, count=200000)
        if self.hit is None:
            raise RuntimeError(f'no stop from ${start:X}, pc ${u.reg_read(UC_M68K_REG_PC):X}')
        return self.hit

    def _stop(self, u, a, s, d):
        if a in self.stops:
            self.hit = a
            u.emu_stop()

    def put(self, grid, width, locks, tps):
        self.u.mem_write(SCRATCH, bytes(grid))
        a = SCRATCH + 0x4000
        self.lock_addr = a
        for rec in locks:
            for v in rec:
                self.w(a, v); a += 2
        self.w(a, 0xFFFF)
        a = SCRATCH + 0x6000
        for rec in tps:
            for v in rec[:9]:
                self.w(a, v); a += 2
            self.l(a, SCRATCH + 0x8000); a += 4
        self.w(a, 0xFFFF)
        self.w(STRUCT, width)
        self.l(STRUCT + 2, SCRATCH)            # list 0: grid
        self.l(STRUCT + 2 + 4 * 4, self.lock_addr)
        self.l(STRUCT + 2 + 4 * 6, SCRATCH + 0x6000)

    def state(self, st):
        for a, k in ((DNUM, 'dungeon'), (PROG, 'progress'), (X, 'x'), (Y, 'y'), (FACE, 'facing'), (MODE, 'mode')):
            self.w(a, st.get(k, 0))
        self.w(PX, st.get('px', st.get('x', 0)))
        self.w(PY, st.get('py', st.get('y', 0)))
        self.w(STEPS, 7)
        self.w(ACT, 0)
        self.w(0xF2C3C, 0)
        self.shown = 0

    def step(self, st, key):
        self.state(st)
        hit = self.run(HANDLER[key], [0xBCBF4, 0xBCD7C, 0xBDF52])
        if hit == 0xBCD7C:   # blocked: the handler's tail restores the previous position
            self.run(0xBCD7C, [0xBCD90])
        return [self.r(X), self.r(Y), self.r(PX), self.r(PY),
                {0xBCBF4: 'ok', 0xBCD7C: 'blocked', 0xBDF52: 'exit'}[hit]]

    def tp(self, st):
        self.state(st)
        self.run(0xBDD0E, [])
        return [self.r(X), self.r(Y), self.r(FACE), self.r(PROG), self.r(STEPS), self.r(ACT), self.shown]

    def door(self, st, grid_len):
        self.state(st)
        hit = self.run(0xBD31C, [0xBD342, 0xBD364, 0xBD44C, 0xBCBF4])
        lock = self.u.reg_read(UC_M68K_REG_D2) & 0xFFFF if hit == 0xBD44C else 0
        out = {0xBD342: 'open', 0xBD364: 'close', 0xBD44C: 'locked', 0xBCBF4: 'none'}[hit]
        return [out, lock, self.r(PROG), self.r(STEPS)]


def synth(seed=1):
    """one made-up world per case batch: random 24x14 grid, random records"""
    rng = random.Random(seed)
    m = M()
    worlds = []
    W, H = 24, 14
    for n in range(12):
        dungeon = n % 5 + 1
        grid = [rng.choice([0, 0, 0, 1, 2, 3, 4, 5, 6]) for _ in range(W * H)]
        # the interlock cells of lock types 6..9
        cells = [(11, 6), (11, 10), (20, 7), (16, 7)]
        for cx, cy in cells:
            grid[cy * W + cx] = rng.choice([2, 3])
        locks = []
        for _ in range(30):
            locks.append([rng.randrange(1, W - 1), rng.randrange(1, H - 1), rng.choice([0, 0, 1, 3, 6, 7, 8, 9, 10, 12]),
                          rng.randrange(0, 10), rng.randrange(8, 30), rng.randrange(0, 40)])
        tps = []
        for _ in range(12):
            tps.append([rng.randrange(W), rng.randrange(H), rng.randrange(W), rng.randrange(H), rng.randrange(4),
                        rng.choice([0, 0, 1, 2]), rng.randrange(0, 10), rng.randrange(8, 30), rng.randrange(0, 40)])
        m.put(grid, W, locks, tps)
        cases = {'step': [], 'tp': [], 'door': []}
        for _ in range(150):
            st = dict(dungeon=dungeon, x=rng.randrange(1, W - 1), y=rng.randrange(1, H - 1), facing=rng.randrange(4),
                      progress=rng.randrange(0, 40), mode=rng.randrange(0, 4))
            st['px'], st['py'] = rng.randrange(W), rng.randrange(H)
            key = rng.choice('wsad')
            cases['step'].append([st, key, m.step(st, key)])
        for rec in tps:
            for prog in (rec[6], rec[7], max(rec[6] - 1, 0), rec[7] + 1):
                st = dict(dungeon=dungeon, x=rec[0], y=rec[1], facing=rng.randrange(4), progress=prog)
                st['px'], st['py'] = rng.randrange(W), rng.randrange(H)
                cases['tp'].append([st, m.tp(st)])
        for _ in range(40):
            st = dict(dungeon=dungeon, x=rng.randrange(W), y=rng.randrange(H), facing=rng.randrange(4), progress=3)
            st['px'], st['py'] = st['x'], st['y']
            cases['tp'].append([st, m.tp(st)])
        for rec in locks:
            for prog in (rec[3], rec[4], rec[4] + 1, rng.randrange(40)):
                f = rng.randrange(4)
                dx, dy = [(0, 1), (-1, 0), (0, -1), (1, 0)][f]
                x, y = rec[0] - dx, rec[1] - dy
                door = rng.choice([2, 2, 3, 0])
                m.u.mem_write(SCRATCH + rec[1] * W + rec[0], bytes([door]))
                st = dict(dungeon=dungeon, x=x, y=y, facing=f, progress=prog, mode=rng.randrange(0, 4))
                g = list(m.u.mem_read(SCRATCH, W * H))
                cases['door'].append([st, door, [g[cy * W + cx] for cx, cy in cells], m.door(st, W * H)])
                m.u.mem_write(SCRATCH + rec[1] * W + rec[0], bytes([grid[rec[1] * W + rec[0]]]))
        worlds.append(dict(width=W, grid=grid, locks=locks, teleports=tps, cases=cases))
    return dict(note='made-up grids and records; outputs of the game routines', worlds=worlds)


def retail():
    """every cell x facing of the five retail dungeons; only SHA-256 of the outputs is kept"""
    m = M()
    img = m.image
    u16 = lambda a: int.from_bytes(img[a - BASE:a - BASE + 2], 'big')
    u32 = lambda a: u16(a) << 16 | u16(a + 2)
    T = 0xC4B8C
    out = {}
    for d in range(5):
        width = u16(T + 2 * d)
        lst = lambda k: u32(T + 10 + 20 * k + 4 * d)
        maps = [u32(T + 10 + 4 * i) for i in range(5)] + [u32(T + 10 + 80)]
        n = maps[d + 1] - maps[d]
        height = n // width
        grid = list(img[maps[d] - BASE:maps[d] - BASE + n])
        locks, a = [], lst(4)
        while u16(a) < 0x8000:
            locks.append([u16(a + 2 * i) for i in range(6)]); a += 12
        tps, a = [], lst(6)
        while u16(a) < 0x8000:
            tps.append([u16(a + 2 * i) for i in range(9)]); a += 22
        m.put(grid, width, locks, tps)
        progs = sorted({p for r in locks for p in (r[3], r[4])} | {p for r in tps for p in (r[6], r[7])} | {0, 60})
        h = {k: hashlib.sha256() for k in ('step', 'tp', 'door')}
        for y in range(height):
            for x in range(width):
                for f in range(4):
                    for p in progs:
                        st = dict(dungeon=d + 1, x=x, y=y, facing=f, progress=p)
                        h['tp'].update(json.dumps(m.tp(st)).encode())
                    if x in (0, width - 1) or y in (0, height - 1):
                        continue
                    st = dict(dungeon=d + 1, x=x, y=y, facing=f, progress=progs[1])
                    for key in 'wsad':
                        h['step'].update(json.dumps(m.step(st, key)).encode())
                    dx, dy = [(0, 1), (-1, 0), (0, -1), (1, 0)][f]
                    if grid[(y + dy) * width + x + dx] in (2, 3):
                        for p in progs:
                            st = dict(dungeon=d + 1, x=x, y=y, facing=f, progress=p)
                            m.u.mem_write(SCRATCH, bytes(grid))
                            h['door'].update(json.dumps(m.door(st, n)).encode())
        out[str(d + 1)] = dict(progs=progs, **{k: v.hexdigest() for k, v in h.items()})
        print('dungeon', d + 1, width, height, 'locks', len(locks), 'teleports', len(tps), file=sys.stderr)
    return out


if __name__ == '__main__':
    if sys.argv[1] == 'synth':
        (HERE / 'move-vectors.json').write_text(json.dumps(synth(), separators=(',', ':')) + '\n')
    else:
        (HERE / 'move-retail.json').write_text(json.dumps(retail(), indent=1) + '\n')

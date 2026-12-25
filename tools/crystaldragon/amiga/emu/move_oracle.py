"""Crystal Dragon move oracle: runs the game's move routine (hunk 0 +0x0E9F6, entered with the
direction in D0 and the target in D2/D3) until it reaches one of its outcomes, and compares it with
`movement.ts`. The sound call is stubbed.

    python move_oracle.py [--lo 0 --hi 23] [--per-level 400] [--seed 1] [--out FILE.json]

Writes the cases (inputs + outcome, no game data) to --out; the TypeScript test replays them.
"""
import argparse, json, random, struct, sys
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import *
from view_oracle import Game, BASE, A5, WORLD, ZERO, STACK, unsf, read, file_name

MOVE = 0x0E9F6
# +0x103A6: the second commit point, for a cell with a floor plate (its action is not run)
ENDS = {0x0F94E: 'moved', 0x103A6: 'moved', 0x0F7D4: 'blocked', 0x0F840: 'blocked', 0x0EB28: 'level'}
SOUND = 0x29CDA
DIRS = [(0, 1), (0, -1), (1, 0), (-1, 0)]


def s16(v):
    return v - 0x10000 if v & 0x8000 else v


class Move(Game):
    def __init__(self):
        super().__init__()
        self.end = None
        self.mu.mem_write(BASE + SOUND, b'\x4e\x75')
        for off, name in ENDS.items():
            self.mu.hook_add(UC_HOOK_CODE, self._end, begin=BASE + off, end=BASE + off)

    def _end(self, mu, addr, size, _):
        self.end = ENDS[addr - BASE]
        mu.emu_stop()

    def step(self, area, x, y, facing, d):
        """(x, y) = the party's cell; `d` = direction of the step."""
        mu = self.mu
        lvl = self.loaded_level
        grid = WORLD + self.ptr[1768]
        for off, v in ((4310, area), (4312, x), (4314, y), (2176, facing), (4308, lvl)):
            self.var(off, v & 0xFFFF)
        # +0x2111 / 5372 / 5373: sound pending and teleport flags
        for off in (2111, 5372, 5373):
            mu.mem_write(A5 + off, b'\0')
        mu.mem_write(ZERO, b'\0' * 0x4000)
        self.var(5388, ZERO, 4)
        # the party's current grid record (4316) as the previous step left it
        cur = 0
        n = self.r16(grid)
        for k in range(1, n + 2):
            off, h, w, y0, x0, aid = struct.unpack('>3H2hH', mu.mem_read(grid - 12 * k, 12))
            if aid == area and 0 <= x - x0 < w and 0 <= y - y0 < h:
                cur = off + 8 * ((y - y0) * w + (x - x0))
                break
        self.var(4316, cur)
        self.var(4318, cur)
        dx, dy = DIRS[d]
        self.end = None
        mu.reg_write(UC_M68K_REG_A7, STACK - 4)
        mu.reg_write(UC_M68K_REG_A5, A5)
        mu.reg_write(UC_M68K_REG_D0, d)
        mu.reg_write(UC_M68K_REG_D2, (x + dx) & 0xFFFF)
        mu.reg_write(UC_M68K_REG_D3, (y + dy) & 0xFFFF)
        # +0x0E634..: the leaving check (+0x0E640) runs first, then +0x0E692 reaches the move
        mu.reg_write(UC_M68K_REG_D2, x & 0xFFFF)
        mu.reg_write(UC_M68K_REG_D3, y & 0xFFFF)
        mu.ctl_flush_tb()
        mu.emu_start(BASE + 0x0E640, BASE + 0x7E0000, count=200000)
        if self.end is None:
            raise RuntimeError('no outcome, pc=+%x' % (mu.reg_read(UC_M68K_REG_PC) - BASE))
        res = {'kind': self.end}
        if self.end == 'moved':
            res.update(area=self.rvar(4310), x=s16(mu.reg_read(UC_M68K_REG_D2) & 0xFFFF),
                       y=s16(mu.reg_read(UC_M68K_REG_D3) & 0xFFFF), facing=self.rvar(2176),
                       teleport=bool(mu.mem_read(A5 + 5372, 1)[0]))
        elif self.end == 'level':
            d5 = mu.reg_read(UC_M68K_REG_D5) & 0xFFFF
            res.update(delta=-1 if d5 & 0x8000 else 1, area=self.rvar(4310),
                       x=s16(mu.reg_read(UC_M68K_REG_D2) & 0xFFFF), y=s16(mu.reg_read(UC_M68K_REG_D3) & 0xFFFF))
        return res


def walkable(level_bytes):
    g = 0x313E
    out = []
    for k in range(1, struct.unpack_from('>H', level_bytes, g)[0] + 2):
        off, h, w, y0, x0, aid = struct.unpack_from('>3H2hH', level_bytes, g - 12 * k)
        for cy in range(h):
            for cx in range(w):
                at = g + off + 8 * (cx + cy * w)
                w0 = struct.unpack_from('>H', level_bytes, at)[0]
                if w0 == 5:
                    continue
                if w0 & 7 == 5:
                    w0 = struct.unpack_from('>H', level_bytes, g + struct.unpack_from('>h', level_bytes, at + 2)[0])[0]
                if w0 & 7 in (0, 2, 4, 6):
                    out.append((aid, x0 + cx, y0 + cy, w0))
    return out


def interesting(level_bytes, cells):
    """Cells next to anything but plain floor or wall."""
    by = {(a, x, y): w for a, x, y, w in cells}
    out = []
    for a, x, y, w in cells:
        near = [w] + [by.get((a, x + dx, y + dy), 1) for dx, dy in DIRS]
        if any(v & 7 not in (0, 1) for v in near):
            out.append((a, x, y, w))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lo', type=int, default=0)
    ap.add_argument('--hi', type=int, default=23)
    ap.add_argument('--per-level', type=int, default=400)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--out')
    a = ap.parse_args()
    rnd = random.Random(a.seed)
    g = Move()
    cases = []
    for level in range(a.lo, a.hi):
        g.load_level(level)
        lv = unsf(read(file_name(level * 9 + 0xCC)))[0]
        cells = walkable(lv)
        special = interesting(lv, cells)
        pick = [c for c in special for _ in range(1)]
        rnd.shuffle(pick)
        rnd.shuffle(cells)
        pick = pick[:a.per_level * 3 // 4] + cells[:a.per_level // 4]
        base = bytes(g.mu.mem_read(WORLD + 0x8000, 0xADE0))
        for area, x, y, _ in pick:
            d, facing = rnd.randrange(4), rnd.randrange(4)
            # door state: as shipped, or every door set to one phase byte
            phase = rnd.choice([None, None, 0, 8, 10, 12, 30])
            g.mu.mem_write(WORLD + 0x8000, base)
            if phase is not None:
                for k in range(32):
                    g.mu.mem_write(WORLD + 0x8000 + 0x1400 + 32 * k + 4, bytes([phase]))
            try:
                r = g.step(area, x, y, facing, d)
            except Exception as e:  # noqa: BLE001
                print('error', level, area, x, y, d, e, file=sys.stderr)
                g = Move()
                g.load_level(level)
                continue
            cases.append([level, area, x, y, facing, d, -1 if phase is None else phase, r])
    kinds = {}
    for c in cases:
        kinds[c[-1]['kind']] = kinds.get(c[-1]['kind'], 0) + 1
    print(len(cases), 'cases', kinds)
    if a.out:
        with open(a.out, 'w') as f:
            json.dump(cases, f, separators=(',', ':'))


if __name__ == '__main__':
    main()

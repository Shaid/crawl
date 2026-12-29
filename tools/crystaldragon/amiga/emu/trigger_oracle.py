"""Crystal Dragon trigger oracle: runs the game's own plate, button, key-slot and tick routines on a
loaded level and hashes the level's record area (+0x360..+0xB140, plus the list of cells to
re-check) after every step. `triggers.ts` must reach the same hashes.

Stubbed: the sound call, the noise routine +0x10B40 (keeps only its `A1 -> 5350(A5)`), the item
hand-over +0x11D5A / +0x11CBE and the wall launchers +0x1DA3A.

    python trigger_oracle.py --lo 0 --hi 8 --out FILE.json     (split the 23 levels over processes)

The output is one combined hash per level; the test enumerates the same records from the user's files.
"""
import argparse, hashlib, json, struct, sys
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import *
from view_oracle import Game, BASE, A5, WORLD, ZERO, STACK, unsf, read, file_name

GRID = 0x313E
AREA = WORLD + 0x8000
ENDS = (0x0F956, 0x0DD40, 0x0DC16, 0x0DAFC, 0x1DFBE)


def u16(d, o):
    return struct.unpack_from('>H', d, o)[0]


def s16(v):
    return v - 0x10000 if v & 0x8000 else v


def cells(lv):
    for k in range(1, u16(lv, GRID) + 2):
        off, h, w, y0, x0, aid = struct.unpack_from('>3H2hH', lv, GRID - 12 * k)
        for cy in range(h):
            for cx in range(w):
                at = GRID + off + 8 * (cx + cy * w)
                w0 = u16(lv, at)
                if w0 == 5:
                    continue
                if w0 & 7 == 5:
                    at = GRID + s16(u16(lv, at + 2))
                yield aid, x0 + cx, y0 + cy, at


def sources(lv):
    """(kind, record offset in the level file, the cell that names it)"""
    seen = {}
    for aid, x, y, at in cells(lv):
        w0, b2, b3 = u16(lv, at), lv[at + 2], lv[at + 3]
        t = w0 & 7
        cell = (aid, x, y)
        if t in (0, 2) and b2 and not b2 & 3:
            seen.setdefault(('plate', 0x360 + 8 * ((b2 & 0xFC) - 4)), cell)
        if t == 6:
            if b3 & 15:
                seen.setdefault(('button', 0x1560 + 32 * ((b3 & 15) - 1)), cell)
            if b3 >> 4:
                seen.setdefault(('key', 0x1360 + 32 * ((b3 >> 4) - 1)), cell)
        refs = []
        if t == 1:
            for f in range(4):
                n = 12 * f
                p = at + 2 + (n >> 3)
                if n & 7:
                    a = ((lv[p] << 2) | (lv[p + 1] >> 6)) & 0x3F
                    b = lv[p + 1] & 0x3F
                else:
                    a = lv[p] >> 2
                    b = ((lv[p] & 3) << 4) | (lv[p + 1] >> 4)
                refs += [a, b]
        elif t == 3:
            refs.append(b2 & 0x3F)
        for r in refs:
            if not r:
                continue
            rec = 0xB60 + 32 * (r - 1)
            kind = {0: 'key', 1: 'button', 2: 'slot', 3: 'button', 4: 'button', 5: 'button', 6: 'button'}.get(lv[rec])
            if kind:
                seen.setdefault((kind, rec), cell)
    return sorted((k, r, c) for (k, r), c in seen.items())


class Trigger(Game):
    def __init__(self):
        super().__init__()
        mu = self.mu
        self.stopped = False
        for off in ENDS:
            mu.hook_add(UC_HOOK_CODE, self._end, begin=BASE + off, end=BASE + off)

    def load_level(self, level, lv=None, objects=None):
        super().load_level(level, lv, objects)
        # the stubs go in after the load, which writes the A5 window (and the code inside it) anew
        mu = self.mu
        sound = struct.unpack('>I', mu.mem_read(BASE + 0x0DD3A + 2, 4))[0]
        mu.mem_write(sound, b'\x4e\x75')
        mu.mem_write(BASE + 0x10B40, b'\x2b\x49\x14\xe6\x4e\x75')
        mu.mem_write(BASE + 0x11D5A, b'\x4e\x75')
        mu.mem_write(BASE + 0x11CBE, b'\x4e\x75')
        mu.mem_write(BASE + 0x1DA3A, struct.pack('>HH', 0x6000, 0x1DB72 - 0x1DA3C))
        mu.ctl_flush_tb()

    def _end(self, mu, addr, size, _):
        self.stopped = True
        mu.emu_stop()

    def run(self, at, **regs):
        mu = self.mu
        self.stopped = False
        mu.reg_write(UC_M68K_REG_A7, STACK - 64)
        mu.reg_write(UC_M68K_REG_A5, A5)
        for k, v in regs.items():
            mu.reg_write(globals()['UC_M68K_REG_' + k.upper()], v)
        mu.ctl_flush_tb()
        mu.emu_start(BASE + at, BASE + 0x7E0000, count=2_000_000)
        if not self.stopped:
            raise RuntimeError('no end, pc=+%x' % (mu.reg_read(UC_M68K_REG_PC) - BASE))

    def reset(self, base, area, x, y):
        mu = self.mu
        mu.mem_write(AREA, base)
        mu.mem_write(ZERO, b'\0' * 0x4000)
        self.var(4310, area)
        self.var(4312, x)
        self.var(4314, y)
        for off in (4520, 4524, 4528):
            self.var(off, 0, 4)
        self.var(5316, 0)
        self.var(5388, ZERO, 4)
        self.var(2182, 0)
        self.var(2090, 0)
        grid = AREA + GRID - 0x360
        cur = 0
        for k in range(1, self.r16(grid) + 2):
            off, h, w, y0, x0, aid = struct.unpack('>3H2hH', mu.mem_read(grid - 12 * k, 12))
            if aid == area and 0 <= x - x0 < w and 0 <= y - y0 < h:
                cur = off + 8 * ((y - y0) * w + (x - x0))
                break
        self.var(4316, cur)
        self.var(8130, 0xFFFF)
        self.var(8140, ZERO + 0x1000, 4)

    def fire(self, kind, rec):
        a = AREA + rec - 0x360
        self.var(8140, ZERO + 0x1000, 4)
        self.var(8130, 0xFFFF)
        if kind == 'plate':
            self.run(0x103AE, d5=(rec - 0x360) // 8 + 4)
        elif kind == 'button':
            self.run(0x0DD08, a3=a + 3)
        else:  # key slot / lock: the game's matching-item path, the item assumed held
            self.run(0x0DBF8, a3=a + 3)

    def tick(self):
        self.var(8140, ZERO + 0x1000, 4)
        self.var(4488, 0, 4)
        self.run(0x1D8CE)

    def pending(self):
        area = self.mu.mem_read(AREA, 0x2000)

        def w(o):
            return u16(area, o - 0x360)
        return (any(w(0x1C80 + 10 * i) for i in range(20)) or any(w(0x1E10 + 2 * i) for i in range(24))
                or struct.unpack('>I', self.mu.mem_read(A5 + 4524, 4))[0] != 0)

    def digest(self):
        h = hashlib.sha256(bytes(self.mu.mem_read(AREA, 0xADE0)))
        n = min(self.r16(A5 + 5316), 64)
        h.update(struct.pack('>H', n) + bytes(self.mu.mem_read(A5 + 5318, n)))
        return h.hexdigest()[:16]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lo', type=int, default=0)
    ap.add_argument('--hi', type=int, default=23)
    ap.add_argument('--ticks', type=int, default=48)
    ap.add_argument('--out')
    a = ap.parse_args()
    g = Trigger()
    cases, levels, errors, changed = [], [], 0, 0
    for level in range(a.lo, a.hi):
        g.load_level(level)
        lv = unsf(read(file_name(level * 9 + 0xCC)))[0]
        base = bytes(g.mu.mem_read(AREA, 0xADE0))
        first, steps_done, h = len(cases), 0, hashlib.sha256()
        for number, (kind, rec, cell) in enumerate(sources(lv)):
            # the party next to the record, or on the first action's target cell (the re-queue paths)
            spots = [cell]
            e = rec + 5
            if lv[e + 1] and lv[e + 1] - 1 < 7:
                spots.append((lv[e + 2], s16(u16(lv, e + 3)), s16(u16(lv, e + 5))))
            area, x, y = spots[number % len(spots)]
            g.reset(base, area, x, y)
            steps = []
            start = bytes(g.mu.mem_read(AREA, 0xADE0))
            try:
                for press in range(3):
                    g.fire(kind, rec)
                    steps.append(['fire', g.digest()])
                    for _ in range(a.ticks):
                        if not g.pending():
                            break
                        g.tick()
                        steps.append(['tick', g.digest()])
            except Exception as err:  # noqa: BLE001
                errors += 1
                print('error', level, kind, hex(rec), err, file=sys.stderr)
                steps.append(['error', ''])
                g = Trigger()
                g.load_level(level)
                base = bytes(g.mu.mem_read(AREA, 0xADE0))
            else:
                changed += bytes(g.mu.mem_read(AREA, 0xADE0)) != start
            cases.append(number)
            steps_done += len(steps)
            h.update(''.join('%s %s\n' % tuple(s) for s in steps).encode())
        levels.append([level, len(cases) - first, steps_done, h.hexdigest()])
    print(len(cases), 'records,', sum(v[2] for v in levels), 'steps,', changed, 'changed the level,', errors, 'errors')
    if a.out:
        with open(a.out, 'w') as f:
            json.dump(levels, f, indent=1)
            f.write('\n')


if __name__ == '__main__':
    main()

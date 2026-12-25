"""Oracle for the Abandoned Places 1 dungeon view: the game's own routines 0xDDE4, 0xAE3A, 0xDF32.

Writes vectors/view.json: each case is a description (which shipped records stand where, pose, flags)
and the SHA-1 of the 144x96 window the game's code draws. No file bytes are written. Scenes:
  real   the shipped level as loaded, seen from squares around its records;
  arena  an empty synthetic room with shipped records moved onto random squares and some record
         bytes overwritten (door state, door orientation, record side), to reach every branch.
The random-number routine 0xE1BA is turned into RTS so that the sampled word is a case input.
Usage: python view.py [--check [--every N]]   (run with the mm2 rules oracle's venv; a full run is
about five minutes, --check --every 10 about half a minute)
"""
import gzip
import hashlib
import json
import random
import struct
import sys
from pathlib import Path

from harness import Machine, window, PLANE

OUT = Path(__file__).resolve().parents[1] / 'vectors/view.json.gz'
SIZES = [0xA, 0xE, 0xC, 0xC, 0xA, 0x10, 0xA, 0x40, 0x20, 0x14]
BITS = [6, 5, 9, 8, 10, 2, 4, 7, 3, 11]
DIRS = [(0, -1), (1, 0), (0, 1), (-1, 0)]


def parse(rec):
    p, lists = 0x900, []
    for s in SIZES:
        out = []
        while not struct.unpack_from('>H', rec, p)[0] & 0x8000:
            out.append(rec[p:p + s]); p += s
        p += 2
        lists.append(out)
    return lists


def shipped(m):
    levels = []
    for f in (1, 2, 3):
        d = m.files[f'dungeon{f}']
        for n in range(12):
            r = d[n * 0x2AA4:(n + 1) * 0x2AA4]
            levels.append(dict(rec=r, lists=parse(r), grid=struct.unpack('>1024H', r[:2048])))
    return levels


def valid_areas(rec):
    return [a for a in range(4) if all(1 <= struct.unpack_from('>H', rec, 0x800 + a * 0x40 + 2 * k)[0] <= 64 for k in range(16))]


def arena_grid():
    g = [0] * 1024
    for i in range(32):
        g[i] = g[31 * 32 + i] = g[i * 32] = g[i * 32 + 31] = 1
    return g


def build(levels, case):
    """The level record a case describes (arena) or the shipped one."""
    base = levels[case['level']]
    if 'place' not in case:
        return base['rec']
    grid = arena_grid()
    for i, v in case.get('cells', []):
        grid[i] = v
    lists = [[] for _ in SIZES]
    for k, lv, idx, x, y, patch in case['place']:
        r = bytearray(levels[lv]['lists'][k][idx])
        r[2:6] = struct.pack('>HH', x, y)
        for at, v in patch:
            r[at] = v
        lists[k].append(bytes(r))
    body = b''.join(b''.join(L) + b'\xff\xff' for L in lists)
    out = bytearray(base['rec'][:0x900])
    out[:2048] = struct.pack('>1024H', *grid)
    out += body
    return bytes(out)


def run(m, levels, case, state):
    key = json.dumps([case['level'], case['area'], case.get('place'), case.get('cells')])
    if state.get('key') != key:
        rec = build(levels, case)
        lv = case['level']
        m.load_level(lv // 12 + 1, lv % 12 + 1, case['area'], record=rec.ljust(0x2AA4, b'\0'))
        state['key'] = key
    m.set_pose(case['x'], case['y'], case['f'])
    m.w16(0x8ED8, case.get('ill', 0))
    m.w16(0x8EC6, case.get('inv', 0))
    m.w16(0xE1EA, case.get('rnd', 0))
    m.w16(0xAF50, 0); m.w16(0xAF52, 0)
    m.w16(0xD848, 0)
    m.mu.mem_write(m.r32(0x174), bytes(PLANE * 5))
    m.call(0xDDE4)
    m.call(0xAE3A)
    m.call(0xDF32)
    return window(m.screen())


def look_at(rng, grid, x, y):
    """A square from which the cell (x, y) is 0..3 ahead and up to 1 aside."""
    for _ in range(30):
        f = rng.randrange(4)
        dx, dy = DIRS[f]
        ahead, side = rng.choice([1, 1, 1, 2, 2, 3, 0]), rng.choice([0, 0, 0, 1, -1])
        px, py = x - dx * ahead + dy * side, y - dy * ahead - dx * side
        if 0 <= px < 32 and 0 <= py < 32 and not grid[py * 32 + px] & 1:
            return px, py, f
    return None


def make_cases(levels):
    rng = random.Random(1992)
    cases = []
    for lv, level in enumerate(levels):
        areas = valid_areas(level['rec'])
        for k, records in enumerate(level['lists']):
            for r in rng.sample(records, min(len(records), 4)):
                t, x, y = struct.unpack_from('>3H', r)
                if not t or x > 31 or y > 31:
                    continue
                p = look_at(rng, level['grid'], x, y)
                if p:
                    cases.append(dict(level=lv, area=rng.choice(areas), x=p[0], y=p[1], f=p[2],
                                      rnd=rng.choice([0, 2, 4, 6]), ill=rng.choice([0, 0, 1]), inv=rng.choice([0, 0, 1])))
    # arena scenes: many records of every list, with patched state bytes
    pool = [(k, lv, i) for lv, l in enumerate(levels) for k, L in enumerate(l['lists']) for i, r in enumerate(L)
            if struct.unpack_from('>H', r)[0]]
    by_list = [[p for p in pool if p[0] == k] for k in range(10)]
    for scene in range(260):
        lv = rng.randrange(36)
        areas = valid_areas(levels[lv]['rec'])
        place = []
        focus = rng.randrange(10)
        for n in range(34):
            k = focus if n < 14 else rng.randrange(10)
            if not by_list[k]:
                continue
            _, slv, i = rng.choice(by_list[k])
            x, y = rng.randrange(9, 16), rng.randrange(9, 16)
            patch = []
            if k == 6:
                patch = [(9, rng.randrange(5)), (8, rng.randrange(2))]
            elif k in (0, 1, 2, 5, 9):
                patch = [(6, rng.randrange(4))]
                if k == 0:
                    patch.append((7, rng.randrange(5)))
                if k == 9:
                    patch += [(9, rng.randrange(3)), (10, rng.randrange(2))]
                if k == 5:
                    patch.append((7, rng.randrange(2)))
            elif k == 7:
                patch = [(7, rng.randrange(4))]
            elif k == 8:
                patch = [(6, rng.randrange(4)), (7, rng.randrange(4)), (8, rng.choice([0, 0, 1, 2, 4])),
                         (0x13, rng.randrange(4)), (0x15, rng.choice([0, 0, 0, 1, 2, 3, 4, 5]))]
            place.append([k, slv, i, x, y, patch])
        cells = [[rng.randrange(9, 16) * 32 + rng.randrange(9, 16), rng.choice([1, 1, 0x2000, 0x4000])] for _ in range(8)]
        area = rng.choice(areas)
        for _ in range(3):
            x, y, f = rng.randrange(8, 17), rng.randrange(8, 17), rng.randrange(4)
            cases.append(dict(level=lv, area=area, place=place, cells=cells, x=x, y=y, f=f,
                              rnd=rng.choice([0, 2, 4, 6]), ill=rng.choice([0, 0, 1]), inv=rng.choice([0, 0, 1])))
    return cases


def main():
    m = Machine()
    m.mu.mem_write(0xE1BA, b'\x4e\x75')
    m.call(0x11498)
    levels = shipped(m)
    check = '--check' in sys.argv
    every = int(sys.argv[sys.argv.index('--every') + 1]) if '--every' in sys.argv else 1
    cases = json.loads(gzip.decompress(OUT.read_bytes()))['cases'][::every] if check else make_cases(levels)
    state, out, bad, failed = {}, [], 0, 0
    for c in cases:
        c = dict(c)
        try:
            h = hashlib.sha1(run(m, levels, c, state)).hexdigest()
        except Exception as e:  # a record the game's own tables cannot draw
            failed += 1
            state.clear()
            if failed < 4:
                print('not drawable:', e)
            continue
        if check and c['sha1'] != h:
            bad += 1
        c['sha1'] = h
        out.append(c)
    print(f'{len(out)} cases, {failed} failed in the harness, {bad} differ')
    if not check:
        OUT.write_bytes(gzip.compress(json.dumps(dict(cases=out), separators=(',', ':')).encode(), 9, mtime=0))


if __name__ == '__main__':
    main()

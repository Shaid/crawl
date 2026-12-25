"""Vectors of the game's own view renderer (0x66CC): pose -> SHA-1 of the 192x135 view (values 0..63).

    view.py --out ../vectors/view.json.gz            generate (all 28 levels, about a minute per 10)
    view.py --levels 0:10 --out part.json.gz         one slice
    view.py --merge a.json.gz b.json.gz --out ...    join slices

Poses are chosen per cell feature (every list and cell bit the renderer reads), standing 0..3 cells
back, plus random open cells. Only hashes of pictures made from the user's files are stored.
"""
import argparse
import gzip
import hashlib
import json
import random
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import importlib.util  # noqa: E402

spec = importlib.util.spec_from_file_location('ap2_harness', Path(__file__).resolve().parent / 'harness.py')
h2 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h2)

DELTAS = [(0, -1), (1, 0), (0, 1), (-1, 0)]
FEATURES = [(0, 1), (0, 2), (1, 1), (3, 2), (3, 8), (4, 4), (4, 8), (4, 0x10), (4, 0x20), (4, 0x40),
            (5, 0x40), (5, 0x80)]


def poses(data, rng, per_feature, random_poses):
    w, h = struct.unpack('>HH', data[:4])
    o = struct.unpack('>I', data[4:8])[0]

    def cell(x, y):
        return data[o + (y * w + x) * 8:o + (y * w + x) * 8 + 8]

    def standable(x, y):
        return 1 <= x < w - 1 and 1 <= y < h - 1 and not cell(x, y)[5] & 3

    groups = []
    for byte, bit in FEATURES:
        groups.append([(x, y) for y in range(h) for x in range(w) if cell(x, y)[byte] & bit])
    groups.append([(x, y) for y in range(h) for x in range(w)
                   if struct.unpack('>H', cell(x, y)[6:8])[0]])
    out = []
    for g in groups:
        rng.shuffle(g)
        n = 0
        for x, y in g:
            f = rng.randrange(4)
            back = rng.choice([1, 1, 2, 2, 3, 0])
            dx, dy = DELTAS[f]
            px, py = x - dx * back, y - dy * back
            if not standable(px, py):
                continue
            out.append((px, py, f))
            n += 1
            if n == per_feature:
                break
    open_cells = [(x, y) for y in range(h) for x in range(w) if standable(x, y)]
    for x, y in rng.sample(open_cells, min(random_poses, len(open_cells))):
        out.append((x, y, rng.randrange(4)))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--levels', default='0:28')
    ap.add_argument('--per-feature', type=int, default=4)
    ap.add_argument('--random', type=int, default=8)
    ap.add_argument('--merge', nargs='*')
    a = ap.parse_args()
    if a.merge:
        cases = []
        for p in a.merge:
            cases += json.loads(gzip.decompress(Path(p).read_bytes()))['cases']
    else:
        lo, hi = map(int, a.levels.split(':'))
        m = h2.Machine()
        cases = []
        for n in range(lo, hi):
            m.load_level(n)
            data = m.files[f'dng_{n:02d}.dat']
            for x, y, f in poses(data, random.Random(n * 977 + 5), a.per_feature, a.random):
                v = m.view(x, y, f)
                cases.append([n, x, y, f, hashlib.sha1(v).hexdigest()])
            print(n, len(cases), flush=True)
    Path(a.out).write_bytes(gzip.compress(json.dumps(
        {'fields': ['level', 'x', 'y', 'facing', 'sha1'], 'cases': cases},
        separators=(',', ':')).encode(), 9, mtime=0))
    print(len(cases), 'cases')


if __name__ == '__main__':
    main()

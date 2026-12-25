"""Differential oracle for records.ts: made-up characters (inputs written in full), the game's derived-value
routines; the whole record is hashed.

    records.py --out ../vectors/records.json.gz
"""
import argparse
import gzip
import hashlib
import importlib.util
import json
import random
from pathlib import Path

spec = importlib.util.spec_from_file_location('ap2_harness', Path(__file__).resolve().parent / 'harness.py')
h2 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h2)

SIZE = 0x28A
CHAIN = [0x104D0, 0x1091A, 0x109C0, 0x109F4, 0x10A4E, 0x10A82, 0x10ADC, 0x10B24, 0x10B56, 0x10BDC]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    g = h2.Machine()
    g.load_level(0)
    record = g.alloc()
    others = [g.alloc() for _ in range(3)]
    for i, p in enumerate([record] + others):
        g.w32(0x559E + 4 * i, p)
    items = g.files['item.dat']
    things = [i for i in range(1, len(items) // 10) if items[10 * i] | items[10 * i + 1]]
    rng = random.Random(3)
    out = []
    for _ in range(800):
        words = {}
        for o in range(0x0A, 0x14, 2):
            words[o] = rng.randrange(0, 18)
        for o in range(0xE2, 0xEC, 2):
            words[o] = rng.randrange(0, 4)
        words[0xF8] = rng.choice([0, 0, 1, 25])
        words[0xDC] = rng.randrange(0, 500)
        words[0xDE] = rng.randrange(2)
        words[0x130] = rng.randrange(1, 20)
        words[0x142] = rng.choice([0, 0, 0xFFFF])
        for o in range(0x236, 0x242, 2):
            words[o] = rng.choice([0, 0, 0, 1])
        for o in range(0x144, 0x196, 2):
            words[o] = 0 if rng.random() < 0.6 else rng.choice(things)
        g.mu.mem_write(record, bytes(SIZE))
        for o, v in words.items():
            g.w16(record + o, v)
        for r in CHAIN:
            g.call(r, d0=0)
        g.call(0xC58E)
        out.append(dict(words={str(k): v for k, v in words.items() if v},
                        hash=hashlib.sha1(bytes(g.mu.mem_read(record, SIZE))).hexdigest()[:12]))
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps(dict(cases=out), separators=(',', ':')).encode())
    print(len(out), 'cases')


if __name__ == '__main__':
    main()

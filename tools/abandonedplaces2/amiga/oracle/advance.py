"""Differential oracle for records.ts `advance`: level (0x10704) and hit points (0x10C08) of made-up
characters; per case the inputs and a hash of the record.

    advance.py --out ../vectors/advance.json.gz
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    g = h2.Machine()
    g.load_level(0)
    for at in (0x15B2, 0x4712):
        g.mu.mem_write(at, b'\x4e\x75')
    record, dice = g.alloc(), g.alloc()
    g.mu.mem_write(dice, g.files['rnd.dat'])
    g.w32(0x533E, dice)
    g.w32(0x559E, record)
    rng = random.Random(4)
    cases = []
    for _ in range(600):
        words = {}
        xp = rng.choice([0, rng.randrange(0, 2000), rng.randrange(0, 200000), rng.randrange(0, 4000000)])
        words[0x27A], words[0x27C] = xp >> 16, xp & 0xFFFF
        words[0xDE] = rng.randrange(2)
        words[0x11C] = rng.randrange(20)
        words[0x130] = rng.randrange(19)
        words[0x24C] = rng.choice([0, 0, 5, 30])
        words[0x25E] = rng.choice([0, 0, 1, 3, 30])
        for i in range(20):
            words[0x14 + 2 * i] = rng.choice([0, rng.randrange(4, 17)])
        rnd = rng.randrange(512)
        g.mu.mem_write(record, bytes(0x28A))
        for o, v in words.items():
            g.w16(record + o, v)
        g.w16(0x34F4, rnd)
        g.call(0x10704, d0=0)
        g.call(0x10C08, d0=0)
        cases.append({'words': words, 'rnd': rnd, 'after': g.r16(0x34F4), 'hash': hashlib.sha1(bytes(g.mu.mem_read(record, 0x28A))).hexdigest()[:12]})
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps({'cases': cases}).encode())
    print(len(cases))


if __name__ == '__main__':
    main()

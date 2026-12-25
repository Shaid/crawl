"""Differential oracle for messages.ts: the game's text splitter (0x4516) over the user's game and play
texts and over made-up ones; only counts and hashes are written for the user's files.

    messages.py --out ../vectors/messages.json.gz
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


def split(g, first, second):
    a, b, dest, table = g.alloc(), g.alloc(), g.alloc(0x40000), g.alloc()
    g.mu.mem_write(a, first)
    g.mu.mem_write(b, second)
    for var, value in ((0x531A, a), (0x531E, b), (0x5322, dest), (0x5326, table)):
        g.w32(var, value)
    g.call(0x4516)
    bounds = [g.r16(0x54DA + 2 * i) for i in range(7)]
    out = []
    bounds.append(g.mu.reg_read(h2.R.UC_M68K_REG_D7) & 0xFFFF)
    for i in range(bounds[-1]):
        at, end = g.r32(table + 4 * i), None
        raw = bytes(g.mu.mem_read(at, 2000))
        k = 0
        while k + 1 < len(raw) and raw[k:k + 2] != b'\\n':
            k += 1
        out.append(raw[:k])
    digest = hashlib.sha1(b'\x00'.join(out)).hexdigest()[:16]
    return {'bounds': bounds, 'count': len(out), 'hash': digest}


def made_up(rng):
    words = ['ab', 'cd', 'efg', 'hij']

    def section(n):
        s = ''
        for _ in range(n):
            for _ in range(rng.randrange(1, 9)):
                s += rng.choice(words) + rng.choice([' ', ' ', '  ', '\n', '\n\n', ' \n ', '\\l', '\\s', '\\p', '\\c3', '\\l\n'])
            s += '\\n' + rng.choice(['', '\n', ' \n'])
        return s + '\\e' + rng.choice(['', '\n', '\n\n'])

    return section(rng.randrange(1, 6)), ''.join(section(rng.randrange(1, 5)) for _ in range(7))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    g = h2.Machine()
    rng = random.Random(5)
    cases = []
    for _ in range(40):
        first, second = made_up(rng)
        cases.append({'first': first, 'second': second, **split(g, first.encode(), second.encode())})
    user = []
    for n in ('00', '01', '02'):
        if f'game_{n}.txt' in g.files:
            user.append({'language': n, **split(g, g.files[f'game_{n}.txt'], g.files[f'play_{n}.txt'])})
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps({'madeUp': cases, 'user': user}).encode())
    print([(u['language'], u['bounds']) for u in user])


if __name__ == '__main__':
    main()

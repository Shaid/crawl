"""Differential oracle for chargen.ts: the generator program's routines under random selections. Names are
made up; per step only a hash of the party and the points left.

    chargen.py --out ../vectors/chargen.json.gz
"""
import argparse
import gzip
import hashlib
import json
import random
import struct
from pathlib import Path

import unicorn
from unicorn import m68k_const as R

CACHE = Path(__file__).resolve().parents[4] / 'build/cache/abandonedplaces2'
STACK, STOP, TEMPLATES, NAMES = 0x100000, 0x110000, 0x200000, 0x210000
PARTY = 0x12CC


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    code = (CACHE / 'chargen').read_bytes()
    n = struct.unpack_from('>I', code, 0x14)[0] * 4
    mu = unicorn.Uc(unicorn.UC_ARCH_M68K, unicorn.UC_MODE_BIG_ENDIAN)
    mu.ctl_set_cpu_model(R.UC_CPU_M68K_M68000)
    mu.mem_map(0, 0x400000)
    mu.mem_write(0, code[0x20:0x20 + n])
    names = bytes(''.join(f'N{i:02d}-made\n' for i in range(33)), 'ascii')
    mu.mem_write(NAMES, names)
    mu.mem_write(0x152, struct.pack('>I', TEMPLATES))
    mu.mem_write(0x16A, struct.pack('>I', NAMES))

    def call(addr):
        mu.reg_write(R.UC_M68K_REG_SR, 0x2700)
        mu.reg_write(R.UC_M68K_REG_A7, STACK)
        mu.mem_write(STACK, struct.pack('>I', STOP))
        mu.emu_start(addr, STOP, count=2_000_000)
        assert mu.reg_read(R.UC_M68K_REG_PC) == STOP, hex(addr)

    def w16(at, v):
        mu.mem_write(at, struct.pack('>H', v))

    def state():
        party = bytes(mu.mem_read(PARTY, 4 * 0x28A))
        left = []
        for i in range(4):
            mu.reg_write(R.UC_M68K_REG_A0, PARTY + 0x28A * i)
            call(0x57E)
            left.append(mu.reg_read(R.UC_M68K_REG_D0) & 0xFFFF)
        return hashlib.sha1(party + struct.pack('>4H', *left)).hexdigest()[:12]

    rng = random.Random(9)
    cases = []
    for _ in range(40):
        call(0x106A)
        steps = [[['start'], state()]]
        for _ in range(120):
            who = rng.randrange(4)
            w16(0x882, who)
            pick = rng.random()
            if pick < 0.2:
                by = rng.choice([1, -1])
                op = ['cycle', who, by]
                call(0xFF2 if by > 0 else 0xFD6)
            else:
                ability, by = rng.randrange(5), 1 if pick < 0.7 else -1
                op = ['adjust', who, ability, by]
                w16(0x8CA, ability)
                call(0xEDE if by > 0 else 0xF4E)
            steps.append([op, state()])
        cases.append(steps)
    with gzip.GzipFile(a.out, 'wb', mtime=0) as f:
        f.write(json.dumps({'cases': cases}).encode())
    print(len(cases), sum(len(c) for c in cases))


if __name__ == '__main__':
    main()

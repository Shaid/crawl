"""Vectors of the game's own movement test (0x9A12): for every cell of every level as a step target,
blocked (0), moved (1) or taken to another level by stairs (level, x, y). One SHA-1 per level.

    move.py --out ../vectors/move.json        (about a minute)
"""
import argparse
import hashlib
import importlib.util
import json
import struct
from pathlib import Path

import unicorn
from unicorn import m68k_const as R

spec = importlib.util.spec_from_file_location('ap2_harness', Path(__file__).resolve().parent / 'harness.py')
h2 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    m = h2.Machine()
    m.load_level(0)
    seen = {}
    mu = m.mu
    mu.mem_write(0x15B2, b'\x4e\x75')      # "you cannot go there"
    mu.mem_write(0x12732, b'\x4e\x75')     # level change: record the level only
    mu.hook_add(unicorn.UC_HOOK_CODE, lambda u, ad, s, _: seen.__setitem__('level', u.reg_read(R.UC_M68K_REG_D0) & 0xFFFF),
                begin=0x12732, end=0x12732)
    mu.ctl_flush_tb()
    here = m.alloc()
    levels = []
    for n in range(28):
        data = m.files[f'dng_{n:02d}.dat']
        mu.mem_write(m.level_buf, data)
        for addr in (0x949A, 0x9402):
            m.call(addr)
        w, h = struct.unpack('>HH', data[:4])
        out = bytearray()
        stairs = 0
        for y in range(h):
            for x in range(w):
                seen.clear()
                m.w16(0x8B3A, 0xFFFF)
                m.w16(0x8B3C, 0xFFFF)
                m.w16(0x80EE, 0)
                m.w16(0x54E8, 0)
                m.w16(0x8D68, 0)
                m.call(0x9A12, d0=x, d1=y, a0=here)
                moved = m.r16(0x8B3A) != 0xFFFF
                if 'level' in seen:
                    stairs += 1
                    out += bytes([2, seen['level'], m.r16(0x8B3A) & 0xFF, m.r16(0x8B3C) & 0xFF])
                else:
                    out.append(1 if moved else 0)
        levels.append(hashlib.sha1(out).hexdigest())
        print(n, stairs, end='; ', flush=True)
    Path(a.out).write_text(json.dumps({'levels': levels}, separators=(',', ':')) + '\n')
    print()


if __name__ == '__main__':
    main()

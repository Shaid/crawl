#!/usr/bin/env python3
"""Generate vectors_wipe.json.gz: the view wipe +0x237E0 (and its flagged entry +0x237CE), run for real in oracle_spell's `script` mode (game-rules 33.6).
  The routine and everything it calls run for real: +0x2030E (A5 / A6), +0x26482 (the view of the back screen saved to the buffer A5+0xAC), +0x249DA / +0x2494A (the view
  copied from the shown screen into the back screen), the buffer swap +0x203A0 / +0x203F8 (its two waits for the vertical blank's clear of A5+0x46D, `+0x203DC` / `+0x203F6`,
  patched to NOP: there is no interrupt in the harness). The custom chips are a block in RAM (token Q): every blit's registers are recorded when BLTSIZE is written.
  Varied: d0 (the routine reads only its low word), the entry, the buffer state A5+0x46C (with the plane tables A5+0x7C / +0x94 and the pointers A5+0x464 / +0x468 set to
  match), the plane addresses, the buffer pointer A5+0xAC and the save offsets A5+0x4B4 / +0x4B8, the flag bytes A5+0x4A7 / +0x4DF / +0x4E0 before the run.
  Out per case: every blit as [BLTCON0, BLTCON1, BLTAFWM, BLTALWM, BLTCPT, BLTBPT, BLTAPT, BLTDPT, BLTSIZE, BLTCMOD, BLTBMOD, BLTAMOD, BLTDMOD, BLTADAT], and after the run
  A5+0x464 / +0x468 / +0x46C / +0x46D / +0x4A7 / +0x4DF / +0x4E0 and the shown plane pointers A5+0x46E (6 longs).
No pixels and no S_1 bytes are stored. Usage: make_vectors_wipe.py <s1.bin> <s2.bin> [out]. Deterministic. Evidence: harness."""
import gzip, json, random, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
S1, S2 = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_wipe.json.gz')
ORACLE = str(here / 'oracle_spell')
BASE = 0x80058
A5 = 0x210000
CUSTOM = 0x3F0000
rnd = random.Random(0x237E0)


def run(lines):
    out = subprocess.run([ORACLE, S1, S2, 'script'], input='\n'.join(' '.join(l) for l in lines) + '\n', capture_output=True, text=True, check=True).stdout
    res = []
    for l in out.split('\n'):
        if not l.startswith('script'): continue
        parts = l.split('|')
        peeks = [int(x) for x in parts[0].split(':')[1].split()]
        m = next((p.split()[1] for p in parts if p.strip().startswith('M ')), '')
        q = next((p.split()[2:] for p in parts if p.strip().startswith('Q ')), [])
        res.append((peeks, bytes.fromhex(m), [[int(v, 16) for v in b.split(',')] for b in q]))
    return res


cases = []
D0S = [0, 1, 0, 1, 0xFFFF, 0x10000, 0x10001, 2, 0x8000, 0]
for i in range(24):
    flagged = i in (3, 9, 15, 21)
    d0 = D0S[i % len(D0S)] if i < 20 else rnd.randrange(1 << 32)
    b46c = rnd.randrange(2)
    p7c = [rnd.randrange(0x40000, 0x1F0000, 2) for _ in range(6)] if i % 4 else [0x240000 + 0x2800 * p for p in range(6)]
    p94 = [rnd.randrange(0x40000, 0x1F0000, 2) for _ in range(6)] if i % 4 else [0x260000 + 0x2800 * p for p in range(6)]
    buf = rnd.randrange(0x280000, 0x2E0000, 2)
    o4b4 = rnd.randrange(0, 0x400, 2) if i % 3 == 2 else 0
    o4b8 = rnd.randrange(0x100, 0x2000, 2) if i % 5 == 3 else 0
    fl = [rnd.randrange(2), rnd.randrange(3), rnd.randrange(3)]
    cur, oth = (A5 + 0x7C, A5 + 0x94) if b46c else (A5 + 0x94, A5 + 0x7C)
    t = ['K', '0x237e0', 'K', '0x237ce', 'K', '0x2030e', 'K', '0x26482', 'K', '0x249da', 'K', '0x2494a', 'K', '0x203a0', 'K', '0x203f8',
         'w', str(BASE + 0x203DC), '0x4e71', 'w', str(BASE + 0x203F6), '0x4e71',
         'l', str(BASE + 0x2099E), str(A5), 'l', str(A5 + 0x50C), hex(CUSTOM)]
    t += sum((['l', str(A5 + 0x7C + 4 * p), hex(p7c[p]), 'l', str(A5 + 0x94 + 4 * p), hex(p94[p])] for p in range(6)), [])
    t += ['l', str(A5 + 0x464), hex(cur), 'l', str(A5 + 0x468), hex(oth), 'b', str(A5 + 0x46C), str(b46c), 'l', str(A5 + 0xAC), hex(buf),
          'l', str(A5 + 0x4B4), hex(o4b4), 'l', str(A5 + 0x4B8), hex(o4b8), 'b', str(A5 + 0x4A7), str(fl[0]), 'b', str(A5 + 0x4DF), str(fl[1]), 'b', str(A5 + 0x4E0), str(fl[2]),
          'r32', str(A5 + 0x464), 'r32', str(A5 + 0x468), 'r8', str(A5 + 0x46C), 'r8', str(A5 + 0x46D), 'r8', str(A5 + 0x4A7), 'r8', str(A5 + 0x4DF), 'r8', str(A5 + 0x4E0),
          'M', str(A5 + 0x46E), '24', 'Q', hex(CUSTOM), 'D', '0', str(d0 - (1 << 32) if d0 >= 1 << 31 else d0), 'C', '0x237ce' if flagged else '0x237e0', '0']
    cases.append(dict(entry=0x237CE if flagged else 0x237E0, d0=d0, b46c=b46c, p7c=p7c, p94=p94, buf=buf, o4b4=o4b4, o4b8=o4b8, flags=fl, t=t))

for c, (pk, m, q) in zip(cases, run([c['t'] for c in cases])):
    del c['t']
    c['blits'] = [[r[0], r[1], r[2], r[3], (r[4] << 16) | r[5], (r[6] << 16) | r[7], (r[8] << 16) | r[9], (r[10] << 16) | r[11], r[12], r[16], r[17], r[18], r[19], r[26]] for r in q]
    c['after'] = dict(p464=pk[0] & 0xFFFFFFFF, p468=pk[1] & 0xFFFFFFFF, b46c=pk[2], b46d=pk[3], b4a7=pk[4], b4df=pk[5], b4e0=pk[6],
                      shown=[int.from_bytes(m[4 * p:4 * p + 4], 'big') for p in range(6)])
    assert len(c['blits']) < 256, 'Q log full'

res = dict(a5=A5, cases=cases)
with gzip.open(OUT, 'wt') as f: json.dump(res, f, separators=(',', ':'))
print(OUT, len(cases), 'cases', [len(c['blits']) for c in cases])

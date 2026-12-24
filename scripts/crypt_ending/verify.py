#!/usr/bin/env python3
"""Check ending.c against the Amiga overlay itself: the -DTRACE build must print, for every input script of `vectors_ending.json.gz` (the retail bcdfu run whole in
musashi: waits, screen and palette hashes, music calls and cues), exactly the recorded trace. Null control: three broken copies of the port must fail."""
import gzip, json, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
AMIGA = ROOT / 'data' / 'blackcrypt' / 'amiga'
NULLS = [('two frames a character', 'tof(); tof(); tof(); }', 'tof(); tof(); }'), ('the ruin keeps plane 4', 'clear(0x7d00, 8000); ', ''), ('no dissolve pattern', 'bl.adat = w16(U + H0 + 0x102c + 2 * s)', 'bl.adat = 0xffff')]


def run(src: str, cases) -> int:
    with tempfile.TemporaryDirectory() as td:
        c, exe = Path(td) / 'e.c', Path(td) / 'e'
        c.write_text(src)
        subprocess.run(['gcc', '-O1', '-fsanitize=address,undefined', '-fno-sanitize-recover', '-DTRACE', str(c), '-o', str(exe)], check=True)
        ok = 0
        for k in cases:
            args = [str(x) for p in k['press'] for x in p[:2]]
            r = subprocess.run([str(exe), str(AMIGA / 'bcdfu'), str(AMIGA / 'bcdfv'), str(k['hz']), *args], capture_output=True, text=True)
            ok += r.returncode == 0 and r.stdout.strip() == k['trace']
            if r.returncode:
                print(r.stderr[:600])
        return ok


def main() -> int:
    if not (AMIGA / 'bcdfu').exists():
        print('skipped: no data/blackcrypt/amiga/bcdfu')
        return 0
    cases = json.loads(gzip.open(ROOT / 'tools/blackcrypt/rules_oracle/vectors_ending.json.gz').read())['cases']
    src = (HERE / 'ending.c').read_text()
    n = run(src, cases)
    print(f'ending.c: {n}/{len(cases)} traces equal to the overlay')
    bad = n != len(cases)
    for name, a, b in NULLS:
        assert src.count(a) == 1, name
        m = run(src.replace(a, b), cases[:1])
        print(f'null control ({name}): {"fails as it should" if m == 0 else "PASSES: the check is blind"}')
        bad |= m != 0
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())

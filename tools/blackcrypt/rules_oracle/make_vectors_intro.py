#!/usr/bin/env python3
"""Generate vectors_intro.json.gz: the bcdfq overlay's entry (the whole intro) run for real in oracle_intro on the user's bcdfq / bcdfr.
One run per input script: the vertical-blank rate (50 / 60) and the tick intervals the left button is held. The trace is every wait the entry makes (WaitTOF, a pass of
a busy-wait loop = one CIA-B tick) with FNV-1a hashes of the 48,000-byte screen and of the shown palette whenever either changed, run-length coded, plus the song start /
stop and the vertical blanks and ticks at the return. No pixels, text or palette values are stored, only hashes and counts.
Usage: make_vectors_intro.py <bcdfq> <bcdfr> [out]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 31."""
import gzip, json, random, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
Q, R = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_intro.json.gz')
ORACLE = str(here / 'oracle_intro')
rnd = random.Random(0x1A7B0)

cases = [
    dict(name='two clicks after the plot text is up (PAL)', hz=50, press=[[900, 903], [1100, 1102]]),
    dict(name='two clicks after the plot text is up (NTSC)', hz=60, press=[[900, 903], [1100, 1102]]),
    dict(name='a click during the logo fade-in', hz=50, press=[[10, 11]]),
    dict(name='a click while the logo shows', hz=50, press=[[200, 201]]),
    dict(name='a click during the title fade', hz=50, press=[[560, 562]]),
    dict(name='a click while the title waits', hz=50, press=[[650, 651]]),
    dict(name='a click during the dissolve', hz=50, press=[[770, 771]]),
    dict(name='held from the start', hz=50, press=[[0, 30000]]),
    dict(name='held through the plot fade', hz=50, press=[[900, 1000]]),
    dict(name='no click (the plot text waits)', hz=50, press=[]),
]
for i in range(6):
    t, pr = 0, []
    for _ in range(rnd.randrange(1, 4)):
        t += rnd.randrange(1, 700); d = rnd.choice([1, 1, 2, 5, 40]); pr.append([t, t + d]); t += d
    pr.append([t + 2000, t + 2001])
    cases.append(dict(name=f'random clicks {i}', hz=rnd.choice([50, 50, 60]), press=pr))

lines = [' '.join([str(c['hz'])] + [f'press {a} {b}' for a, b in c['press']]) for c in cases]
out = subprocess.run([ORACLE, Q, R], input='\n'.join(lines) + '\n', capture_output=True, text=True, check=True).stdout.split('\n')
for c, l in zip(cases, out): c['trace'] = l
with gzip.open(OUT, 'wt') as f: json.dump(dict(cases=cases), f, separators=(',', ':'))
print(OUT, len(cases), 'cases', sum(len(c['trace']) for c in cases), 'trace bytes')

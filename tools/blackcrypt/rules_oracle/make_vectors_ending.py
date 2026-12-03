#!/usr/bin/env python3
"""Generate vectors_ending.json.gz: the whole epilogue overlay (bcdfu hunk 0, its main routine) run for real in oracle_ending on the user's bcdfu / bcdfv.
  cases  one run per input script: the vertical-blank rate (50 / 60) and the intervals (in level-3 interrupts) a mouse button is held. The trace is every wait the
         overlay makes (WaitTOF, WaitBOVP, a pass of a busy-wait loop) with FNV-1a hashes of the 48,000-byte screen and of the shown palette whenever either changed,
         run-length coded, plus the music calls and the cue waits. No pixels, text or palette values are stored, only hashes and counts.
  music  the song start routines and the MED player tick run for real: the CIA timer latch and the tick numbers at which track 3's command byte (the cue wait's
         poll, +0x14D4 + 4) changes, per song and region.
Usage: make_vectors_ending.py <bcdfu> <bcdfv> [out]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md section 24."""
import gzip, json, random, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
U, V = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_ending.json.gz')
ORACLE = str(here / 'oracle_ending')
rnd = random.Random(0xE4D1)

cases = [
    dict(name='no click until the last page (PAL)', hz=50, press=[[14000, 14003, 'L']]),
    dict(name='no click until the last page (NTSC)', hz=60, press=[[16000, 16003, 'L']]),
    dict(name='held from the start', hz=50, press=[[0, 100000, 'L']]),
    dict(name='right button, one click per page', hz=50, press=[[300 + 250 * i, 302 + 250 * i, 'R'] for i in range(60)]),
    dict(name='a click during the credits scroll', hz=50, press=[[13000, 13002, 'L']]),
]
for i in range(6):
    t, pr = 0, []
    for _ in range(rnd.randrange(3, 25)):
        t += rnd.randrange(1, 1500); d = rnd.choice([1, 1, 2, 5, 40])
        pr.append([t, t + d, rnd.choice('LLR')]); t += d
    pr.append([t + 20000, t + 20001, 'L'])
    cases.append(dict(name=f'random clicks {i}', hz=rnd.choice([50, 50, 60]), press=pr))

lines = [' '.join([str(c['hz'])] + [f'press {a} {b} {k}' for a, b, k in c['press']]) for c in cases]
music = [('A', 1, 50, 20), ('B', 3, 50, 20), ('C', 4, 50, 700), ('C', 4, 60, 700)]
lines += [f'music {hz} {s} {n}' for _, s, hz, n in music]
out = subprocess.run([ORACLE, U, V], input='\n'.join(lines) + '\n', capture_output=True, text=True, check=True).stdout.split('\n')
for c, l in zip(cases, out): c['trace'] = l
res = dict(cases=cases, music=[dict(song=n, start=s, hz=hz, ticks=k, trace=out[len(cases) + i]) for i, (n, s, hz, k) in enumerate(music)])
with gzip.open(OUT, 'wt') as f: json.dump(res, f, separators=(',', ':'))
print(OUT, len(cases), 'cases', sum(len(c['trace']) for c in cases), 'trace bytes')

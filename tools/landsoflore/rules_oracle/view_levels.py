"""The program's view routines on the engine's own states of the user's levels, against what the port drew
(`npx tsx tools/landsoflore/view-census.ts` first). Prints counts only. `--null` turns the program's party a quarter
before drawing, which must make nearly every view differ."""
import base64
import json
import struct
import sys
from pathlib import Path

from oracle import BUF, DIR, DS, FAR, PARTY, SHAPES_AT, VMP_AT, X, Emu, shape_args, unit, window_call

turn = 1 if '--null' in sys.argv else 0
data = json.loads((Path(__file__).resolve().parents[3] / 'build/lol-remake/view-census.json').read_text())
e = Emu()
e.stub('1fd6:000a', 'shape', 16)
e.stub('1e9a:000b', 'clip', 5, window_call)
e.stub('0845:04ec', None, 2, lambda emu, a: a[0] | (a[1] << 16))
e.stub('0845:0631', None, 0)
e.stub(unit(0x2cda, 0x22ae), 'things', 2)
e.stub(unit(0x2cda, 0x1655), 'items', 1)
equal = different = lost = shapes = 0
ONLY = next((int(a) for a in sys.argv[1:] if a.isdigit()), 0)
levels = set()
for level in data['levels']:
    if ONLY and level['level'] != ONLY:
        continue
    e.reset()
    for seg, base in (('ds', DS), ('fs', FAR)):
        for at, h in level[seg]:
            e.uc.mem_write(base * 16 + at, bytes.fromhex(h))
    for i, (w, h) in enumerate(level['shapes']):
        e.uc.mem_write(BUF * 16 + SHAPES_AT + 16 * i, bytes([0, 0, h & 255]) + struct.pack('<H', w))
    e.uc.mem_write(BUF * 16 + VMP_AT, base64.b64decode(data['vmps'][level['wallSet']]))
    e.uc.mem_write(DS * 16 + 0x7fc8, struct.pack('<HH', VMP_AT, BUF))
    for pose in level['poses']:
        e.calls, e.answers = [], []
        dirn = (pose['d'] + turn) & 3
        e.uc.mem_write(DS * 16 + PARTY, struct.pack('<H', pose['b']))
        e.uc.mem_write(DS * 16 + DIR, struct.pack('<H', dirn))
        if e.run(unit(0x2cda, 0x472), [pose['b'], dirn]) is None or e.run(unit(0x2cda, 0x1d49), [pose['b'], dirn]) is None:
            lost += 1
            continue
        got = []
        for name, a in e.calls:
            if name == 'shape':
                a = shape_args(a)
                got.append(['shape', [(a[1] - SHAPES_AT) // 16 + 1, a[3], a[4], a[6], a[-2], a[-1]]])
            else:
                got.append([name, a])
        tiles = bytes(e.uc.mem_read(DS * 16 + 0x404c, 1320))
        if got == pose['ops'] and tiles == base64.b64decode(pose['tiles']):
            equal += 1
            shapes += sum(1 for n, _ in got if n == 'shape')
        else:
            different += 1
            if ONLY and different <= 3:                    # where they part, by position and kind only
                k = next((i for i, (a, b) in enumerate(zip(got, pose['ops'])) if a != b), min(len(got), len(pose['ops'])))
                print('differs: calls', len(got), len(pose['ops']), 'at', k, got[k:k + 1], pose['ops'][k:k + 1],
                      'tiles equal', tiles == base64.b64decode(pose['tiles']))
            levels.add(level['level'])
print(f'views: {equal} equal ({shapes} shape calls in them), {different} different, {lost} without verdict;'
      f' levels with a difference: {sorted(levels)}')

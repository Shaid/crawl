"""Pass 18: what the information screen (OV4+0xBE26, OV4+0x92D2) hands its formatting routine, on made-up clock and
effect values. Window, drawing and the key wait are stubbed. Usage: rules18.py OUT.json.gz [--n N]"""
import gzip, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from emu import Emu

# the format strings of the effect lines, by their place in overlay 4, with the number of values each takes
LINES = {0x9474: (-0x1324, 1), 0x948a: (-0x1322, 2), 0x94a0: (-0x1320, 2), 0x94b6: (-0x131e, 2), 0x94cc: (-0x131c, 2), 0x94e4: (-0x1660, 2), 0x94fe: (-0x165d, 1)}

def main():
    rnd = random.Random(18)
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    e = Emu(); calls = []
    def note(e2, sp):
        calls.append([e2.r32(sp + 4 * k) for k in range(8)]); return ()
    e.stub(0x13c10 + 0x100000, 'sprintf', nargs=0, quiet=True, argfn=note)
    for a in (0xe2, 0xbfda, 0xbe2a, 0x188a, 0x3bc, 0x6f46, 0x1b50, 0x794c, 0xc038, 0x81a8):
        e.stub(a + 0x100000, f's{a:x}', nargs=0, quiet=True)
    out = []
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        put = []
        def w(d, v, s):
            (e.w16 if s == 2 else e.w8)(e.g(d), v); put.append([d, v, s])
        w(-0x131a, rnd.choice((0, 59, 60, 719, 720, 779, 780, 1439, rnd.randrange(1440))), 2)
        w(-0x1327, rnd.randrange(1, 101), 1); w(-0x1326, rnd.randrange(65536), 2)
        for d, s in ((-0x1324, 2), (-0x1322, 2), (-0x1320, 2), (-0x131e, 2), (-0x131c, 2), (-0x1660, 1), (-0x165d, 1)):
            w(d, rnd.choice((0, 0, 1, 2, rnd.randrange(1, 256 ** s))), s)
        for k in range(10): e.w32(e.g(-0x4422) + 4 * k, 0x1000 + k)
        calls.clear()
        e.call(e.ov(4, 0xbe26), ())
        head, effects = None, []
        for c in calls:
            fmt = c[1] - e.ov(4, 0)
            if fmt == 0xbf32: head = c[2:8]
            elif fmt in LINES:
                place, count = LINES[fmt]
                # the value is the last argument; the line-break argument stands before it
                effects.append([place, c[2] if place == -0x1324 else None if place == -0x165d else c[3]])
        out.append({'mem': put, 'head': head, 'effects': effects})
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('info', len(out), 'effect lines', sum(len(v['effects']) for v in out))

main()

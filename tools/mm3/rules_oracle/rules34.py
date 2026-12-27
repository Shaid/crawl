# /// The information screen (OV4+0xBE26) and the quick reference (R+0xA698) as the windows standing at their key wait.
"""Both routines with the value routines and the program's `sprintf` run, the window open and close recorded. Every format
string and name is made up (same conversions and control bytes), so the vectors hold none of the program's words.
`rules34.py OUT.json.gz [--n N]`"""
import gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules22 as r22, rules29 as r29, rules30 as r30
from emu import A4V, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules3 import R
from rules2 import CH, sb, sw

STRINGS = {4: (0xbf32, 0x9474, 0x948a, 0x94a0, 0x94b6, 0x94cc, 0x94e4, 0x94fe, 0x9515), 0: (0xa968, 0xa9cf, 0xaa7c, 0xaa7d)}
# the pointer tables the two take words from: (first pointer, how many)
# sixteen conditions and the line that says all is well
TABLES = ((-0x47d2, 17), (-0x483e, 10), (-0x4422, 10))
SPARE = 0x608000
EFFECTS = ((-0x1324, 2), (-0x1322, 2), (-0x1320, 2), (-0x131e, 2), (-0x131c, 2), (-0x1660, 1), (-0x165d, 1))

def addr(overlay, at): return OV_BASE[overlay] + at if overlay else R(at)

class Words:
    def __init__(self, e, rnd):
        self.places, self.ov, self.names, self.tables = [], {}, {}, []
        for overlay, ats in STRINGS.items():
            for at in ats:
                t = r30.fake(rnd, r29.cstr(e, addr(overlay, at)))
                self.places.append((addr(overlay, at), t + b'\0')); self.ov[f'{overlay}:{at:x}'] = t.decode('latin1')
        k = 0
        for first, count in TABLES:
            for i in range(count):
                d = first + 4 * i
                # the reference takes four letters of a condition and three of a class
                t = ''.join(rnd.choice('abcdefgh') for _ in range(rnd.randrange(4, 8)))
                self.names[str(d)] = t; self.places.append((SPARE + 16 * k, t.encode() + b'\0')); self.tables.append((d, SPARE + 16 * k)); k += 1
    def write(self, e):
        for a, t in self.places: e.uc.mem_write(a, t)
        for d, p in self.tables: e.w32(A4V + d, p)

def gen(rnd, n):
    e = r29.build(); r29.record(e, own_sprintf=False); words = Words(e, random.Random(34)); Rc = Rec(e)
    out, failed, pristine = [], [], None
    while len(out) < n:
        screen = 'info' if len(out) % 2 else 'reference'
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        e.shown.clear(); e.waits.clear(); e.keys[:] = [27]
        seed = rnd.randrange(1 << 30)
        box = {}
        def setup(x):
            r = random.Random(seed)
            r22.setup_for(r, 'statbox', {})(x)
            count = x.r8(x.g(-0x1672))
            for k in range(8):
                c = CH + 0x130 * k
                # some names long enough to run a row into the next one's place
                x.uc.mem_write(c, (f'{"abcdefgh"[k]}{k}' + 'n' * r.choice((0, 0, 4, 14))).encode() + b'\0')
                x.w8(c + 0x13, r.randrange(10))
            x.w16(A4V - 0x35a0, r.choice((0, 0, 1)))
            x.w32(A4V - 0x1308, r.choice((0, 7, 2_000_000, r.getrandbits(28)))); x.w32(A4V - 0x1304, r.choice((0, 3, 999, r.getrandbits(20))))
            x.w16(A4V - 0x1318, r.choice((0, 3, count * 3, count * 3 + 2, r.randrange(2000))))
            x.w16(A4V - 0x131a, r.choice((0, 59, 60, 719, 720, 779, 780, 1439, r.randrange(1440))))
            x.w8(A4V - 0x1327, r.randrange(1, 101)); x.w16(A4V - 0x1326, r.randrange(65536))
            for d, size in EFFECTS:
                v = r.choice((0, 0, 1, 2, r.randrange(1, 256 ** size)))
                (x.w16 if size == 2 else x.w8)(A4V + d, v)
            words.write(x)
            # what the port reads to fill the strings
            spans = [(CH + 0x130 * k - A4V, 25) for k in range(8)] + [(-0x1308, 8), (-0x1318, 2), (-0x35a0, 2), (-0x1327, 3), (-0x131a, 2), (-0x165d, 4)]
            spans += [(d, size) for d, size in EFFECTS]
            box['pre'] = {d + i: x.uc.mem_read(A4V + d + i, 1)[0] for d, m in spans for i in range(m)}
        try:
            v = Rc.run(e.ov(4, 0xbe26) if screen == 'info' else R(0xA698), (), setup, max_insn=3_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(f'{screen}: {str(x)[:100]}'); assert len(failed) < 10 + n // 4, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in box.pop('pre').items(): init.setdefault(A4V + d, x)
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        for a, x in init.items():
            if not DATA_BASE <= a < DATA_BASE + DATA_LEN: continue
            if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        assert len(e.waits) == 1, (screen, len(e.waits))
        out.append({'screen': screen, 'own': own, 'ri': sorted(ri), 'window': e.waits[0][1][0]})
    print('pages', len(out), 'no verdict', len(failed), sorted(set(failed))[:6])
    return {'ov': words.ov, 'names': words.names, 'ptr': {str(d): p for d, p in words.tables}, 'a4': A4V, 'runs': out}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    data = json.dumps(gen(random.Random(34), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())

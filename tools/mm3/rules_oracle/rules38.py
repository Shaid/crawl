# /// The fight panel R+0x11B6E and the quick fight options R+0x1235C.
"""The panel's composer run alone on made-up fights (names and hit points of the three engaged, the target mark), and the
quick fight options run whole with scripted keys, windows recorded as in rules37. Strings and names are made up.
`rules38.py OUT.json.gz [--n N]`"""
import gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import rules37 as r37, rules29 as r29, rules30 as r30
from emu import A4V, DATA_BASE, DATA_LEN
from harness import Rec
from rules3 import R
from rules2 import CH

FORMATS = (0x11ce4, 0x11cf2, 0x11d00, 0x11d0e, 0x124ae)
MONSTERS, ACTIONS = [-0x4bea + 4 * n for n in range(90)], [-0x4d5a + 4 * n for n in range(4)]
SPARE = 0x608000

def gen(rnd, n):
    e = r37.build(); r29.record(e, own_sprintf=False); e.keys = []
    # the key stub of rules37's build reads `e.keys`; the recorder has put its own queue there
    e.hooks(R(0x13C10), lambda sp: r29.sprintf(e, sp))
    words = random.Random(38)
    text = {f'{at:x}': r30.fake(words, r29.cstr(e, R(at))) for at in FORMATS}
    word = lambda: ''.join(words.choice('abcdefgh') for _ in range(words.randrange(2, 9)))
    names = {d: word() for d in MONSTERS + ACTIONS}
    Rc = Rec(e); panel, quick, pristine = [], [], None
    def places(x):
        for at in FORMATS: x.uc.mem_write(R(at), text[f'{at:x}'] + b'\0')
        for i, (d, t) in enumerate(names.items()):
            x.uc.mem_write(SPARE + 16 * i, t.encode() + b'\0'); x.w32(A4V + d, SPARE + 16 * i)
    def keep(v, pre):
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in pre.items(): init.setdefault(A4V + d, x)
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        skip = {d + i for d in names for i in range(4)}
        for a, x in init.items():
            if not DATA_BASE <= a < DATA_BASE + DATA_LEN or a - A4V in skip: continue
            if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        return own, sorted(ri)
    def reset():
        nonlocal pristine
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        e.shown.clear(); e.waits.clear(); e.done.clear()
    while len(panel) < n:
        reset()
        def setup(x):
            places(x)
            g = x.g
            m = rnd.randrange(1, 12)
            x.w8(g(0x1f72), m)
            for i in range(m):
                t = rnd.randrange(90); full = rnd.choice((1, 4, 12, 40, 200, 1000, 30000))
                x.w16(g(0x173a) + 2 * i, t); x.w16(g(-0x6120) + 2 * t, full)
                x.w16(g(0x1492) + 2 * i, rnd.choice((full, full // 4, max(0, full // 4 - 1), rnd.randrange(full + 1), full + 3)))
            on = [rnd.randrange(1, m + 1) if rnd.random() < p else 0 for p in (.9, .7, .5)]
            for d, v in zip((0x1f73, -0x1ba, -0x1b9), on): x.w8(g(d), v)
            x.w8(g(0x715c), rnd.choice((0, 1, 2))); x.w8(g(-0x3f2b), rnd.randrange(m))
        v = Rc.run(R(0x11B6E), (), setup, max_insn=200_000)
        own, ri = keep(v, {})
        fin = {int(a) - A4V: x for a, x in v['fin'].items()}
        at = lambda d: fin.get(d, e.r8(A4V + d))
        panel.append({'own': own, 'ri': ri, 'text': r29.cstr(e, A4V - 0x1a86).decode('latin1'),
                      'fin': [at(-0x3c76) * 256 + at(-0x3c75), at(-0x3f2b), at(0x715c)]})
    while len(quick) < n // 2:
        reset()
        keys = [rnd.choice((1, 1, 1, 78, 201, 202, 203, 208, 5, 40, 65)) for _ in range(rnd.randrange(0, 7))] + [rnd.choice((0, 13, 27))]
        e.keys = list(keys)
        start = rnd.randrange(8)
        def setup(x):
            places(x)
            x.w8(A4V + 0x1f74, rnd.choice((1, 2, 4, 6, 8)))
            x.w8(A4V - 0x104a, rnd.choice((1, 2)))
            for k in range(8):
                x.uc.mem_write(CH + 0x130 * k, f'{"abcdefgh"[k]}{rnd.randrange(1000)}'.encode() + b'\0')
                x.w8(CH + 0x130 * k + 0x7c, rnd.randrange(4))
        names_at = [CH + 0x130 * k - A4V + i for k in range(8) for i in range(8)]
        box = {}
        def setup2(x):
            setup(x); box['pre'] = {d: x.uc.mem_read(A4V + d, 1)[0] for d in names_at + [CH + 0x130 * k + 0x7c - A4V for k in range(8)]}
        v = Rc.run(R(0x1235C), ((CH + 0x130 * start, 4),), setup2, max_insn=1_000_000, stops=(0xfffffe,))
        own, ri = keep(v, box['pre'])
        fin = {int(a) - A4V: x for a, x in v['fin'].items()}
        quick.append({'own': own, 'ri': ri, 'keys': keys, 'start': start, 'used': len(e.done),
                      'waits': [[w[:8] + w[8:] for w in shown if isinstance(w[0], int)] for shown in e.waits],
                      'fin': [fin.get(CH + 0x130 * k + 0x7c - A4V, box['pre'][CH + 0x130 * k + 0x7c - A4V]) for k in range(8)]})
    print('panels', len(panel), 'quick option screens', len(quick), 'key waits', sum(len(r['waits']) for r in quick))
    return {'ov': {k: v.decode('latin1') for k, v in text.items()}, 'names': {str(d): t for d, t in names.items()}, 'a4': A4V, 'panel': panel, 'quick': quick}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 200
    data = json.dumps(gen(random.Random(38), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())

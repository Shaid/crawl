# /// The guild (OV5+0xC72) with its spell list (OV4+0xF5B6), description and dialog, as the windows standing at every key.
"""The guild's whole screen of rules14 with the recorder of rules29: window open, prints, close. Every string it composes
from is overwritten by made-up text of the same length with the same conversions and control bytes (overlays 4 and 5, the
dialog's format in the root), and the spells' names and the description file are made up, so the vectors hold none of the
program's words. `rules33.py OUT.json.gz [--n N]`"""
import gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import UC_HOOK_CODE
import rules14 as r14, rules29 as r29, rules30 as r30
from emu import A4V, DATA_BASE, DATA_LEN, OV_BASE
from harness import Rec
from rules3 import R
from rules2 import CH

STRINGS = {5: (0xbb8, 0xc06, 0xc2e, 0x2662, 0x266a),
           4: (0xf4f8, 0xf505, 0xf531, 0xf55c, 0xfcab, 0xfccb, 0xfda5, 0xfdaf, 0xfdb4, 0xfdda, 0xf59f),
           0: (0x8bf8,)}
SPARE, TEXT = 0x608000, 0x60c000

def addr(overlay, at): return OV_BASE[overlay] + at if overlay else R(at)

class Words:
    """the made-up strings, names and description file; `write` puts them where the program looks"""
    def __init__(self, e, rnd):
        self.places, self.ov, self.names, self.about = [], {}, {}, []
        for overlay, ats in STRINGS.items():
            for at in ats:
                t = r30.fake(rnd, r29.cstr(e, addr(overlay, at)))
                self.places.append((addr(overlay, at), t + b'\0')); self.ov[f'{overlay}:{at:x}'] = t.decode('latin1')
        word = lambda lo, hi: ''.join(rnd.choice('abcdefgh') for _ in range(rnd.randrange(lo, hi)))
        self.ptrs = []
        for i, d in enumerate([-0x4a82 + 4 * n for n in range(77)] + [-0x52aa]):
            t = word(2, 8) if d != -0x52aa else word(2, 5) + ' %s ' + word(2, 5)
            self.names[str(d)] = t; self.places.append((SPARE + 32 * i, t.encode() + b'\0')); self.ptrs.append((d, SPARE + 32 * i))
        offset = 0
        for i in range(100):
            # some longer than the 199 characters the program copies
            t = ' '.join(word(1, 7) for _ in range(rnd.choice((2, 6, 12, 60))))[:260]
            self.about.append(t); self.places.append((TEXT + offset, t.encode() + b'\0'))
            self.ptrs.append((0x1f90 + 2 * i, offset.to_bytes(2, 'big'))); offset += len(t) + 1
        self.ptrs.append((0x1f8c, TEXT))
    def write(self, e):
        for a, t in self.places: e.uc.mem_write(a, t)
        for d, p in self.ptrs:
            if isinstance(p, bytes): e.uc.mem_write(A4V + d, p)
            else: e.w32(A4V + d, p)

KEYS = (2, 2, 2, 0x42, 3, 3, 0x53, 1, 0x47, 9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 27, 0x30, 0x31, 0x32, 0x39,
        0x59, 0x59, 0x59, 0, 0x4e, 222, 223, 242, 243, 201, 203, 208)

def gen(rnd, n):
    e = r29.build(); r29.record(e, own_sprintf=False); words = Words(e, random.Random(33)); Rc = Rec(e)
    blocked = []
    def said(uc, a, size, ud): blocked.append((len(e.waits), r29.cstr(e, A4V - 0x1154).decode('latin1')))
    e.uc.hook_add(UC_HOOK_CODE, said, begin=addr(4, 0xb866), end=addr(4, 0xb866))
    out, failed, pristine = [], [], None
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        if pristine is None: pristine = bytes(e.uc.mem_read(DATA_BASE, DATA_LEN))
        e.shown.clear(); e.waits.clear(); e.loaded.clear(); e.fmts.clear(); blocked.clear(); e.events.clear(); e.used = 0; e.back[:] = [0] * 40
        keys = r14.script(rnd, 'guild', n) if rnd.random() < .3 else [0] + [rnd.choice(KEYS) for _ in range(rnd.randrange(4, 40))] + [27] * 4
        e.keys[:] = keys; e.nums[:] = []; e.yes[:] = []
        box = {}
        def setup(x):
            r14.setup_for(rnd, 'guild', {})(x)
            x.w8(A4V + 0x715e, 0 if rnd.random() < .04 else 1)
            for k in range(8):
                x.uc.mem_write(CH + 0x130 * k, f'{"abcdefgh"[k]}{rnd.randrange(1000)}'.encode() + b'\0')
                # membership and a level that reaches somewhere
                if rnd.random() < .6:
                    for off in range(0x39, 0x3e): x.w8(CH + 0x130 * k + off, 1)
                if rnd.random() < .2:
                    for off in range(0x53, 0x53 + 36): x.w8(CH + 0x130 * k + off, 1)
            words.write(x)
            x.w32(A4V + 0xcba, 0x60a000)
            for i in range(8):
                x.w16(A4V + 0x5b96 + 2 * i, 16 * i); x.uc.mem_write(0x60a000 + 16 * i, f'sq{i}'.encode() + b'\0')
            spans = [(CH + 0x130 * k - A4V, 25) for k in range(8)] + [(CH + 0x130 * k + off - A4V, size) for k in range(8) for off, size in ((0x38, 6),)] + [(-0x1310, 16), (-0x1665, 1), (0xdb8, 1)]
            box['pre'] = {d + i: x.uc.mem_read(A4V + d + i, 1)[0] for d, m in spans for i in range(m)}
        try:
            v = Rc.run(e.ov(5, r14.SERVICES['guild']), (), setup, max_insn=4_000_000, stops=(0xfffffe,))
        except Exception as x:
            failed.append(str(x)[:100]); assert len(failed) < 30 + n // 3, failed[:5]; continue
        init = {int(a): x for a, x in v['init'].items()}
        for d, x in box.pop('pre').items(): init.setdefault(A4V + d, x)
        # a byte written without having been read may be left from the run before: kept as 0 unless it is the file's
        for a, x in ((int(a), x) for a, x in v['wpre'].items()):
            if a not in init: init[a] = x if DATA_BASE <= a < DATA_BASE + DATA_LEN and pristine[a - DATA_BASE] == x else 0
        own, ri = {}, []
        for a, x in init.items():
            if not DATA_BASE <= a < DATA_BASE + DATA_LEN: continue
            if pristine[a - DATA_BASE] == x: ri.append(a - A4V)
            else: own[str(a - A4V)] = x
        # the pointers into made-up text stay out: the port is told the words
        for d, _ in words.ptrs:
            for i in range(4): own.pop(str(d + i), None)
        out.append({'own': own, 'ri': sorted(ri), 'keys': keys, 'used': e.used, # every print of these windows is a whole page: the latest one is what stands
                    'waits': [[w[:8] + w[-1:] for w in shown if isinstance(w[0], int)] for _, shown in e.waits], 'blocked': list(blocked)})
    print('guild screens', len(out), 'no verdict', len(failed), sorted(set(failed))[:6], 'key waits', sum(len(r['waits']) for r in out))
    return {'ov': words.ov, 'names': words.names, 'about': words.about, 'a4': A4V, 'runs': out}

if __name__ == '__main__':
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 300
    data = json.dumps(gen(random.Random(33), n), separators=(',', ':'))
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f: f.write(data.encode())

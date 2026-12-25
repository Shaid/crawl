"""Unicorn vectors for the eight meetings (69a0:0924..119e): made-up parties, packs, templates and answers."""
import gzip, json, random, struct, sys
from unicorn import UcError
from unicorn.x86_const import UC_X86_REG_AX, UC_X86_REG_CS, UC_X86_REG_IP
from oracle import poke, w16
import oracle
import camp
from camp import Camp, CHR

ADDR = [0x924, 0xb58, 0xeb9, 0xf77, 0x102c, 0x1087, 0x10a6, 0x119e]
STUBS = {
    'clear': ('69a0:021c', 0), 'say': ('69a0:03a9', 2), 'choose': ('69a0:0455', 4), 'pause': ('69a0:025f', 0),
    'print': ('2de7:060a', 1), 'd.sprintf': ('1000:57ae', 6), 'face': ('69a0:00a1', 1), 'd.all': ('1d1c:0583', 0),
    'd.redraw': ('2547:0991', 1), 'd.slot': ('2547:07e7', 2), 'd.hand': ('1bd2:0917', 3),
    'd.open': ('2bbe:0307', 0), 'd.shut': ('2bbe:0332', 0), 'd.page': ('2a47:0169', 0), 'd.copy': ('29f3:000e', 0),
    'd.free': ('1000:71ee', 2), 'd.far': ('9700:0000', 0),
}
FARS = (0x8082, 0x8086, 0x80ca, 0x806a)      # drawing through far pointers: all aimed at the one stub

class Meet(Camp):
    def __init__(self):
        super().__init__()
        self.stubs = {oracle.lin(a): (n, c) for n, (a, c) in STUBS.items()}

def rnd(r, n):
    return [r.randrange(256) for _ in range(n)]

def world(r):
    p = [w16(0x814a, 1), w16(0x8115, 0), w16(0xfe2c, 0), poke(0xfb44, 0), w16(0xfbca, r.randrange(1024)), w16(0xfbcc, r.randrange(4)),
         poke(0x8784, *rnd(r, 4)), poke(0xa99a, r.randrange(6))]
    for at in FARS:
        p += [w16(at, 0), w16(at + 2, 0x9700)]
    # tables of the executable, replaced so that no byte of them reaches a vector
    p += [poke(0x1a1b, *[r.randrange(4) for _ in range(16)]), poke(0x553e, 17, 18, 19, 20),
          poke(0x349e, *[v for _ in range(32) for v in (r.choice([0, 0xff, 0xfe, 1]), 0)])]
    flags = 0
    for bit in (13, 14, 15, 16, 17, 19, 20, 21, 22, 27):
        if r.random() < 0.3:
            flags |= 1 << bit
    p.append(poke(0xfc04, *struct.pack('<I', flags)))
    # kinds 0..7; kind 5 is bones
    for k in range(8):
        base = 0xa9f0 + 16 * k
        p += [poke(base + 4, r.choice([0xfd, 0, 0xff]), r.choice([0, 1, 0xff])), poke(base + 0xe, 8 if k == 5 else r.choice([1, 2, 0x10]), 0)]
    for k in (0x21, 0x31, 0x35):
        base = 0xa9f0 + 16 * k
        p += [poke(base + 4, 0, 1), poke(base + 0xe, 8 if k == 0x21 else 2, 0)]
    def item(i, kind=None, plus=None, ring=False):
        k = r.choice([0, 1, 2, 3, 5, 6, 0x21, 0x31, 0x35, 4]) if kind is None else kind
        d = r.choice([0, 1, 2, 7, 8, 9, 0xff]) if plus is None else plus
        return poke(0x8dd0 + 14 * i, 0, 0, 0, r.randrange(8), k, r.randrange(4), 0xfe, 0xff, *([i & 255, i >> 8] * 2 if ring else [0] * 4), 0, d)
    for i in range(500):
        if i >= 200:
            p.append(poke(0x8dd0 + 14 * i + 6, 0xff, 0xff))
    for i in range(1, 60):                                   # prototypes and templates' things
        p.append(item(i))
    used = iter(range(60, 200))
    alive = r.choice([2, 4, 4, 5, 6, 6])
    for c in range(6):
        o = CHR(c)
        rec = rnd(r, 0)
        hp_max = r.randint(10, 60)
        p += [poke(o, c, 1 if c < alive else 0), poke(o + 0x1b, r.choice([hp_max, r.randint(1, hp_max), 0xf6, 0xfb, r.randint(1, hp_max)]), hp_max),
              poke(o + 2, *[65 + r.randrange(26) for _ in range(4)], 0), poke(o + 0x22, r.choice([0xf7, 1, 2, 3, 4, 5])),
              poke(o + 0x15, r.randint(3, 18)), poke(o + 0x33, r.randrange(256), r.randrange(8), 0, 0x90), poke(o + 0xe3, *rnd(r, 4)), poke(o + 0xad, *([0] * 40)),
              poke(o + 0xd5, *[r.choice([0, 0xde, 3, 0]) for _ in range(10)]), poke(o + 0x77, *([0] * 54))]
        for s in range(27):
            if s == 16:
                if r.random() < 0.3:
                    i = next(used)
                    p += [item(i, ring=True), w16(o + 0x97, i)]
                continue
            if r.random() < 0.12:
                i = next(used)
                bones = r.random() < 0.25
                p += [item(i, 0x21, r.randrange(1, 9)) if bones else item(i), w16(o + 0x77 + 2 * s, i)]
    for n in range(10):                                       # the people to be met
        t = 0x7298 + 0xf3 * n
        rec = rnd(r, 0xf3)
        rec[1] = 1
        rec[0x77:0x77 + 54] = [0] * 54
        for s in r.sample(range(25), 3):
            rec[0x77 + 2 * s] = r.randrange(1, 40)
        rec[2:13] = [65 + r.randrange(26) for _ in range(10)] + [0]
        p.append(poke(t, *rec))
    for i in range(30):
        p.append(poke(0x8a82 + 28 * i + 8, r.choice([8, 8, 5, 1, 2])))
    return p

def unit(k):
    def run(r, e):
        p = world(r)
        answers = {0: [0, 1, 2], 1: [0, 1, 1], 2: [0, 1, 1, 2], 3: [0, 1, 2], 4: [0, 1, 2], 5: [0], 6: [0, 1], 7: [0, 1, 2]}[k]
        first = [r.choice(answers) for _ in range(6)]
        # later questions of the same meeting: join (yes or no), whom to drop
        rets = [first[0], r.choice([0, 0, 1]), r.choice([0, 0, 1, 6, 3]), r.choice([0, 0, 1, 2, 6]), r.choice([0, 1, 6]), 6]
        if k == 0 and first[0] == 1:
            rets = [1, r.choice([0, 2]), r.choice([0, 1]), r.choice([0, 1, 6]), 0, 0]
        if k == 2 and first[0] == 1:
            rets = [1, r.choice([0, 1]), r.choice([0, 0, 1]), r.choice([0, 3, 6]), 0, 0]
        ax, w, calls = e.go('69a0:%04x' % ADDR[k], [], p, {'choose': list(rets)})
        calls = [c for c in calls if not c[0].startswith('d.')]
        return dict(k=k, pokes=p, rets=rets, writes=w, calls=calls)
    return run

if __name__ == '__main__':
    out, failed = [], 0
    for k in range(8):
        r, e, got = random.Random(700 + k), Meet(), 0
        while got < 60:
            try:
                e.limit = 3000000
                out.append(unit(k)(r, e))
                got += 1
            except (RuntimeError, IndexError, UcError) as x:
                print(k, x, hex(e.uc.reg_read(UC_X86_REG_CS)), hex(e.uc.reg_read(UC_X86_REG_IP)), e.calls[-6:], file=sys.stderr)
                failed += 1
                e = Meet()
                assert failed < 4, (k, x)
    with gzip.GzipFile('vectors/meetings.json.gz', 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('meetings', len(out), 'failed', failed)

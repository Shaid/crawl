"""Vectors for `../near.ts`: START.EXE's routines of the spells that reach what is near (and the ends of the conjured
weapons), under Unicorn on the made-up state of `burst.py`. Drawing and waits are stubbed; lines, sounds, scripts and
ends are recorded as numbers. The order of quarters an area takes and the spells' routines are the executable's.

`python3 -I near.py` writes `vectors/near.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
import exe
import script as S

def local(name):
    spec = importlib.util.spec_from_file_location('eotb2_' + name, os.path.join(HERE, name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
BU = local('burst')
FL, ST = BU.FL, BU.ST

ST.SEEN.update({(0x18d7, 0xbe6): ('print', 1)})
ST.REAL.add((0x27b7, 0xd76))
for q in ((0x18d7, 0x6ee), (0x18d7, 0x6ad), (0x18d7, 0x4d2), (0x20e2, 0x5ea), (0x20e2, 0x2596), (0x338b, 0x206), (0x338b, 0x2ca)):
    ST.QUIET.add(q)
PRIEST = 33
NUMBERS = (2, 6, 18, 19, 23, 26, 27, 30, 31, PRIEST + 2, PRIEST + 7, PRIEST + 15, PRIEST + 19, PRIEST + 23, PRIEST + 25)
ENDS = (6, 18, PRIEST + 7)
STEPS = (-32, 1, 32, -1)

def case(rng, n, end):
    mem, _ = BU.case(rng, 'step')
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    g8 = lambda o: mem.get(o, 0)
    g16 = lambda o: g8(o) | g8(o + 1) << 8
    r, pick = rng.randrange, rng.choice
    party, d = g16(0x6dd2), g16(0x6dd4)
    for i in range(10): w8(0xcc5c + 18 * i, 0)
    one = (party + STEPS[d]) & 0x3ff
    two = (one + STEPS[d]) & 0x3ff
    spots = [one, one, one, two, (two + STEPS[(d + 1) % 4]) & 0x3ff, (two + STEPS[d]) & 0x3ff, party]
    for b in set(spots):
        for k in range(10): w8(0xa360 + 10 * b + k, 0)
        for k in range(4): w8(0xa360 + 10 * b + k, pick((0, 0, 0, 1, 2)))
        w8(0xa360 + 10 * b + 4, 1 if b != party else 0)
    for w in range(1, 8): w8(0x2268 + w, pick((1, 3, 3, 4)))
    w8(0x9444, d ^ 2)
    for i in range(30):
        at = 0x6e2a + 30 * i
        if i and r(2):
            b = pick(spots[:6])
            w16(at + 2, b); w8(at, r(4)); w8(at + 4, pick((0, 1, 2, 3, 4))); w8(at + 5, r(4))
        if g16(at + 2):
            w16(at + 0xc, r(5, 250)); w16(at + 0xe, pick((1, 8, 30, 89, 90, 200))); w8(at + 8, pick((0, 0, 1, 7, 8, 10)))
            w8(at + 0x16, pick((0, 0, 1, 8)))
    for t in range(4):
        at = 0xcd1a + 46 * t
        w16(at + 0x10, pick((0, 0, 0, 1, 2, 4, 8, 0x10, 0x200, 0x2000, r(65536)))); w16(at + 0x16, r(4))
        w8(at + 0x2a, pick((0, 0, 0, 40, 101))); w8(at, r(-10, 11)); w8(at + 1, pick((10, 10, 10, 0, -5)))
    crowd = {}                                                    # (a square holds four: the program's lists are that long)
    for i in range(30):
        at = 0x6e2a + 30 * i
        b = g16(at + 2)
        if b:
            crowd[b] = crowd.get(b, 0) + 1
            if crowd[b] > 4: w16(at + 2, 0)
    c, t = r(6), r(6)
    w8(0xd0b0, c); w8(0xcbc2, t); w16(0xdf38, 0)
    for k in range(6):
        w8(0x56a2 + k, pick((1, 1, 1, 1, 1, 0)))
        at = 0xe608 + 0x159 * k
        w8(at + 0x22, k); w8(at + 0x26, r(1, 14)); w16(at + 0x1d, 40); w16(at + 0x1b, pick((3, 30, 40, 55)))
        for h in range(2):
            w16(at + 0xdd + 2 * h, pick((0, 0, r(1, 10), r(11, 18))) if end else pick((0, 0, r(1, 10))))
    for k in range(18): w8(0x3262 + k, r(5))
    for dirn in range(4):
        w16(0x58d2 + 4 * dirn, 0xf200 + 8 * dirn); w16(0x58d4 + 4 * dirn, 0)
        for k in range(7):
            w8(0xf200 + 8 * dirn + k, pick((STEPS[dirn], 2 * STEPS[dirn], 3 * STEPS[dirn], 2 * STEPS[dirn] + 1, 2 * STEPS[dirn] - 1, 0)))
    for n2 in range(11, 18):                                     # items and item types conjured weapons are made of
        at = 0x71ca + 14 * n2
        for k in range(14): w8(at + k, 0)
        free = r(5) > 0 if not end else False
        w16(at + 6, 0xfffe if free else 0); w8(at + 4, r(0x33, 0x39)); w8(at + 0xc, r(256))
    some = r(6) > 0
    for ty in range(0x33, 0x39):
        for k in range(16): w8(0x946e + 16 * ty + k, 0)
        w8(0x946e + 16 * ty + 4, 0xe2 if some and r(2) else 1)
    w16(0xdf10, 0xf300); w16(0xdf12, 0); w8(0xf300, 0)
    return mem

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    image = S.image_of(x)
    m = FL.Machine(x, image + [(ds * 16, bytes(0x10000))])
    m.unknown = set()
    at = lambda n, field: struct.unpack('<HH', bytes(m.uc.mem_read(0x39a60 + 25 * n + field, 4)))
    rng, out, failed = random.Random(53), [], {}
    jobs = [(n, False) for n in NUMBERS] * 38 + [(n, False) for n in (PRIEST + 2, PRIEST + 15, PRIEST + 19, PRIEST + 25, 26, 30, 31, 19)] * 14 + [(26, False)] * 30 + [(n, True) for n in ENDS] * 30
    for n, end in jobs:
        mem = case(rng, n, end)
        pokes = dict(mem)
        for o in (0x58d4, 0x58d8, 0x58dc, 0x58e0, 0xdf12):       # far pointers into the data segment
            pokes[o], pokes[o + 1] = ds & 0xff, ds >> 8
        who = 0xe608 + 0x159 * mem[0xcbc2]                        # the member the cast points at (DS:E5A8)
        pokes.update({0xe5a8: who & 0xff, 0xe5a9: who >> 8, 0xe5aa: ds & 0xff, 0xe5ab: ds >> 8})
        off, seg = at(n, 0xe if end else 4)
        args = [0xe608 + 0x159 * mem[0xcbc2], ds] if end else []   # (an end takes the member's record)
        try:
            res = m.call(ST.MM.runs(pokes), (seg, off), args)
        except Exception as e:
            from unicorn.x86_const import UC_X86_REG_CS, UC_X86_REG_IP
            failed['%d at %x %s' % (n, m.uc.reg_read(UC_X86_REG_CS) * 16 + m.uc.reg_read(UC_X86_REG_IP), e)] = 1
            continue
        if res is None:
            failed[n] = failed.get(n, 0) + 1
            continue
        out.append(dict(mem=ST.MM.runs(mem), n=n, end=end, written=res, calls=m.calls))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'near.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), 'dropped', failed, 'unmodelled', sorted(m.unknown))
    print(Counter(c[0] for v in out for c in v['calls']))

if __name__ == '__main__':
    main()

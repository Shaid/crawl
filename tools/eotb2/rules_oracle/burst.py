"""Vectors for `../burst.ts` (and the spell records of `../flight.ts`): START.EXE under Unicorn on the made-up state of
`flight.py` with made-up flying spells, a made-up launch table and made-up monsters' casting. The spell table and the
routines a spell's record points to are the executable's; sounds, pictures, panels and lines are recorded as numbers.

`python3 -I burst.py` writes `vectors/burst.json.gz` (needs unicorn and data/eotb2/dosvga)."""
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
FL = local('flight')
ST = FL.ST

SEEN = dict(ST.SEEN)
SEEN.update({(0x2a30, 0x14): ('sound.door', 2)})
ST.QUIET.add((0x1e24, 0x686))
ST.SEEN.clear(); ST.SEEN.update(SEEN)
ST.REAL_SEG = ST.REAL_SEG + (0x20e2, 0x23a7)
# the routine each entry of the launch table ends in, and the spells whose entries carry it (numbers in the table)
ROUTINE = (0x1fa, 0x34d, 0x3a4, 0x3f5, 0x51c, 0x6ab, 0x8b6, 0x1030, 0x13cd)
SPELL = (4, 11, 13, 15, 17, 20, 24, 54, 63)
FLAGS = (0x41, 4, 0x7a, 0x4a, 0x38, 0x7a, 0x4a, 0x4b, 0x4b)
ENTRY = {'launch': (0x20e2, 0x84a), 'cast': (0x1997, 0x9c3), 'step': FL.ENTRY['step'], 'update': FL.ENTRY['update']}
STEPS = (-32, 1, 32, -1)

def case(rng, kind):
    mem, _ = FL.case(rng, 'step')
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    g8 = lambda o: mem.get(o, 0)
    g16 = lambda o: g8(o) | g8(o + 1) << 8
    r, pick = rng.randrange, rng.choice
    party, d = g16(0x6dd2), g16(0x6dd4)
    ahead = (party + STEPS[d]) & 0x3ff
    for i, n in enumerate(SPELL):
        w8(0x2558 + 4 * i, n); w8(0x2559 + 4 * i, pick((0xff, 0xff, 6, 1, 0)))
        w8(0x255a + 4 * i, FLAGS[i] if r(3) else r(128)); w8(0x255b + 4 * i, r(14))
    for k in range(64):
        w8(0x3106 + k, r(5))
    for k, v in enumerate((-32, 32, 1, -1)):
        w8(0x58a2 + k, v)
    w16(0x6dde, pick((0, 0, 2))); w16(0x71c8, 0); w16(0x6dce, pick((3, 9)))
    w16(0xe5a2, 0)
    for k in range(6):                                            # members that can be struck, held or missing
        at = 0xe608 + 0x159 * k
        w8(at + 1, pick((1, 1, 1, 1, 0, 3, 5, 9))); w16(at + 0x1b, pick((3, 9, 30, 90))); w16(at + 0x1d, 90)
        w8(at + 0x26, r(1, 12)); w16(at + 0x149, pick((0, 0, 8, 0x800, 0x2000, 0x10)))
    for i in range(30):                                           # a crowd ahead and about
        at = 0x6e2a + 30 * i
        if g16(at + 2):
            w8(at + 4, pick((0, 1, 2, 3, 4))); w16(at + 0xe, pick((1, 8, 30, 200))); w8(at + 0x16, pick((0, 0, 1, 8)))
    for t in range(4):
        at = 0xcd1a + 46 * t
        w16(at + 0x10, pick((0, 0, 1, 2, 4, 8, 0x10, 0x200, 0x400, 0x800, 0x2000, 0x8000, r(65536))))
        w16(at + 0x12, pick((0, 0, 1, 0x2000))); w16(at + 0x16, r(4)); w8(at + 2, r(1, 16)); w8(at + 0x2a, pick((0, 0, 0, 40, 101)))
    blocks = sorted({g16(0x6e2a + 30 * i + 2) for i in range(30)} - {0}) or [ahead]
    args = [0]
    if kind == 'launch':
        if r(5) == 0:
            for i in range(10): w8(0xcc5c + 18 * i, pick((1, 2)) if r(6) else 0)
        args = [pick((0xff, r(6))), r(9), pick(blocks), r(5), r(4)]
    elif kind in ('step', 'update', 'land'):
        for n in range(r(1, 3)):
            o = 0xcc5c + 18 * r(10)
            i = r(9)
            b = pick((party, ahead, pick(blocks), pick(blocks)))
            if kind == 'step' and r(3):                           # set off one square short of where it will be
                heading = r(4)
                b = (b - STEPS[heading]) & 0x3ff
            else:
                heading = r(4)
            for k in range(18): w8(o + k, 0)
            w8(o, 2); w16(o + 2, pick((0, 0, 0, 1))); w16(o + 4, b); w8(o + 6, r(4)); w8(o + 7, heading); w16(o + 8, i)
            w8(o + 0xa, r(14)); w8(o + 0xb, pick((0xff, 0xff, r(6), r(6)))); w8(o + 0xc, g8(0x255a + 4 * i)); w8(o + 0xd, pick((0xff, 0xff, 1, 3, 0)))
            w16(o + 0xe, ROUTINE[i]); w16(o + 0x10, 0x23a7)
        args = [0]
    elif kind == 'cast':
        m = 0x6e2a + 30 * 1
        h = r(4)
        here = party
        for _ in range(r(1, 3)):
            here = (here - STEPS[h]) & 0x3ff
        for b in (here, (party - STEPS[h]) & 0x3ff, (party - 2 * STEPS[h]) & 0x3ff):
            for k in range(10): w8(0xa360 + 10 * b + k, 0)
        for k in range(10): w8(0xa360 + 10 * party + k, 0)
        for w in range(8): w8(0x2268 + w, 3)
        for k in range(10, 14): pass
        w8(m, 0); w16(m + 2, here); w8(m + 4, r(5)); w8(m + 5, h); w8(m + 0x19, pick((1, 3, 0xff))); w8(m + 0x1c, pick((3, 4, 0)))
        entry = pick((r(9), r(9), r(9), 0x14, -r(1, 16)))
        t = 0xcd1a
        w8(t + 0x22, 1); w8(m + 0x18, 0); w8(t + 0x23, 1); w8(t + 0x24, entry)   # (kind 0 reads an unset number)
        for n in range(100, 104):
            w16(0x71ca + 14 * n + 6, 0xffff)
        args = [m, None]
    return mem, args

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    image = S.image_of(x)
    m = FL.Machine(x, image + [(ds * 16, bytes(0x10000))])
    m.unknown = set()
    # the routines named above are the ones the spell table holds
    for n, off in zip(SPELL, ROUTINE):
        got = struct.unpack('<HH', bytes(m.uc.mem_read(0x39a60 + 25 * n + 0xe, 4)))
        assert got == (off, 0x23a7), (n, got)
    rng, out, failed = random.Random(47), [], {}
    kinds = ('launch',) + ('cast',) * 3 + ('step',) * 10 + ('update',) * 3
    while len(out) < 780:
        kind = rng.choice(kinds)
        mem, args = case(rng, kind)
        res = m.call(ST.MM.runs(mem), ENTRY[kind], [m.ds if a is None else a for a in args])
        if res is None:
            failed[kind] = failed.get(kind, 0) + 1
            continue
        out.append(dict(mem=ST.MM.runs(mem), kind=kind, args=[a for a in args if a is not None], written=res, calls=m.calls))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'burst.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), 'dropped', failed, 'unmodelled', sorted(m.unknown))
    print(Counter(c[0] for v in out for c in v['calls']))

if __name__ == '__main__':
    main()

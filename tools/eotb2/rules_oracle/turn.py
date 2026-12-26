"""Vectors for the monsters' own spells (0x24EAD, 0x24CDA, 0x24C66, 0x24D51, 0x24DB3, and number 63), turning the
dead (0x24B59), the wall of force (0x24443, its expiry 0x280CE) and disintegrate (0x24596), against START.EXE under
Unicorn on the made-up state of `near.py`. The turning table and monster types are made up.

`python3 -I turn.py` writes `vectors/turn.json.gz` (needs unicorn and data/eotb2/dosvga)."""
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
NE = local('near')
NE.ST.REAL.add((0x1e24, 0x9df))
FL, ST = NE.FL, NE.ST

P = 33
RECORD = 0xcc5c
MONSTERS = {65: 9, 66: 10, 67: 11, 68: 12, 69: 13, 63: 8}          # spell: its launch entry
JOBS = ('monster', 'turn', 'wall', 'expire')

def case(rng, job, ds, table):
    mem = NE.case(rng, 2, False)
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    def w32(o, v): w16(o, v); w16(o + 2, v >> 16)
    g8 = lambda o: mem.get(o, 0)
    g16 = lambda o: g8(o) | g8(o + 1) << 8
    r, pick = rng.randrange, rng.choice
    party, facing = g16(0x6dd2), g16(0x6dd4)
    step = (-32, 1, 32, -1)[facing & 3]
    front = (party + step) & 0x3ff
    at = lambda b: (0xa360 + 10 * b) & 0xffff
    clock = 0x100000 + r(0x10000)
    w32(0x6684, clock)
    spell = None
    if job == 'monster':
        spell = pick((65, 66, 66, 66, 67, 67, 68, 68, 69, 69, 63))
        block = party if rng.random() < 0.85 else front
        for k in range(18): w8(RECORD + k, 0)
        w8(RECORD, 2); w16(RECORD + 4, block); w8(RECORD + 6, r(4)); w8(RECORD + 7, r(4))
        w16(RECORD + 8, MONSTERS[spell]); w8(RECORD + 0xb, 0xff); w8(RECORD + 0xc, table[MONSTERS[spell]])
        for c in range(6):
            a = 0xe608 + 0x159 * c
            w8(a + 1, pick((1, 1, 1, 0, 3))); w8(a + 0x26, pick((3, 7, 8, 9, 12))); w16(a + 0x1b, r(5, 80)); w16(a + 0x1d, 80)
        w16(0x6ddc, pick((0, 2)))
    elif job == 'turn':
        for t in range(14 * 14): w8(0x346a + t, pick((-1, 1, 5, 10, 15, 19, 21)))
        types = {g8(0x6e2a + 30 * i) for i in range(30)}
        for t in types:
            a = 0xcd1a + 46 * t
            w16(a + 0x16, pick((4, 4, 4, 0, 5))); w8(a + 0x29, r(12))
        for i in range(30):
            a = 0x6e2a + 30 * i
            if rng.random() < 0.3:
                w16(a + 2, front)
            w8(a + 0x16, pick((0, 0, 0, 0x10)))
        n = 0
        for i in range(30):                                        # (a square's list holds five)
            a = 0x6e2a + 30 * i
            if g16(a + 2) == front:
                n += 1
                if n > 5: w16(a + 2, 0)
        w8(at(front) + 4, pick((1, 1, 1, 0)))
    elif job == 'wall':
        for k in range(4): w8(at(front) + k, 0)
        if rng.random() < 0.25: w8(at(front) + r(4), pick((1, 0x4a)))
        w8(at(front) + 4, pick((0, 0, 0, 0, 1))); w8(at(front) + 5, 0)
        full = rng.random() < 0.4
        for i in range(5):
            w16(0x9346 + 6 * i, 40 + i if full or rng.random() < 0.5 else 0)
            w32(0x9346 + 6 * i + 2, clock + pick((-5, 1, 100, 100, 9000, 20000)) + r(3))
    elif job == 'expire':
        for i in range(5):
            b = pick((0, 50 + i, 60 + i))
            w16(0x9346 + 6 * i, b)
            w32(0x9346 + 6 * i + 2, clock + pick((-70000, -1, 0, 1, 70000)))
            for k in range(4): w8(at(b) + k, 0x4a)
    return mem, spell

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    image = S.image_of(x)
    m = FL.Machine(x, image + [(ds * 16, bytes(0x10000))])
    m.unknown = set()
    at = lambda n, field: struct.unpack('<HH', bytes(m.uc.mem_read(0x39a60 + 25 * n + field, 4)))
    table = [m.uc.mem_read(ds * 16 + 0x2558 + 4 * i + 2, 1)[0] for i in range(14)]
    rng, out, failed = random.Random(61), [], {}
    while len(out) < 640:
        job = pick_job(rng)
        mem, spell = case(rng, job, ds, table)
        pokes = dict(mem)
        for o in (0x58d4, 0x58d8, 0x58dc, 0x58e0, 0xdf12):
            pokes[o], pokes[o + 1] = ds & 0xff, ds >> 8
        args = []
        if job == 'monster':
            off, seg = at(spell, 0xe)
            entry, args = (seg, off), [RECORD, ds]
        elif job == 'expire':
            entry = (0x27b7, 0x280ce - 0x27b70)
        else:
            off, seg = at({'turn': P + 29, 'wall': 25}[job], 4)
            entry = (seg, off)
        try:
            res = m.call(ST.MM.runs(pokes), entry, args)
        except Exception as e:
            failed['%s %s' % (job, e)] = failed.get('%s %s' % (job, e), 0) + 1
            continue
        if res is None:
            failed[job] = failed.get(job, 0) + 1
            if failed[job] > 40: break
            continue
        out.append(dict(mem=ST.MM.runs(mem), job=job, spell=spell, written=res, calls=m.calls))
    from unicorn import UC_HOOK_CODE
    def tick(uc, addr, size, ud):                                 # the shake waits on the clock: let it pass
        v = struct.unpack('<I', uc.mem_read(ds * 16 + 0x6684, 4))[0]
        uc.mem_write(ds * 16 + 0x6684, struct.pack('<I', v + 1))
    m.uc.hook_add(UC_HOOK_CODE, tick, begin=0x27947, end=0x27947)
    for _ in range(20):                                           # instruction 0xE2, kind 0
        mem = {0x6684: rng.randrange(256), 0x6685: rng.randrange(256), 0xd0aa: rng.randrange(2), 0x62a5: rng.randrange(3), 0xf800: 0, 0xf801: 0}
        pokes = dict(mem)
        for at_ in (0x658a, 0x6542):                             # the drivers' routines: a bare return
            for k, b in enumerate(struct.pack('<HH', 0x2bda, 0x24ec)): pokes[at_ + k] = b
        res = m.call(ST.MM.runs(pokes), (0x24ec, 0x29b0), [0xf800, ds])
        out.append(dict(mem=ST.MM.runs(mem), job='shake', spell=None, written=res, calls=[]))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'turn.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), 'dropped', failed, 'unmodelled', sorted(m.unknown))
    print(Counter(c[0] for v in out for c in v['calls']))

def pick_job(rng):
    return rng.choice(('monster', 'monster', 'monster', 'turn', 'turn', 'wall', 'expire'))

if __name__ == '__main__':
    main()

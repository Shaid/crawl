"""Vectors for `../use.ts`: START.EXE's use of a hand (0x1DD20) with scrolls, wands, potions and the other things that
are no weapon, and the choice of a member a thing's spell asks for (0x215FF), under Unicorn on the made-up state of
`near.py`. Item types, what the things hold and the wands' table are made up.

`python3 -I use.py` writes `vectors/use.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import *
import exe
import script as S

def local(name):
    spec = importlib.util.spec_from_file_location('eotb2_' + name, os.path.join(HERE, name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
NE = local('near')
FL, ST = NE.FL, NE.ST
ST.REAL.add((0x18ae, 0x197))

P = 33
# spells a thing can carry here: each is ported
SCROLL = (2, 4, 5, 6, 9, 15, 17, P + 1, P + 2, P + 3, P + 7, P + 22)
WANDS = (4, 17, 23, P + 16, 15)
TYPES = (0x1a, 0x22, 0x23, 0x30, 0x3a, 0x3e, 5)
QUIET_NEAR = (0x21385, 0x2140a, 0x20e26, 0x21f47)

def near(uc, addr, size, ud):                                     # `push cs; call`: a far return
    sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
    ip, cs = struct.unpack('<HH', uc.mem_read(sp, 4))
    uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
    uc.reg_write(UC_X86_REG_CS, cs)
    uc.reg_write(UC_X86_REG_IP, ip)

def case(rng, kind, ds):
    mem = NE.case(rng, 2, False)
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    g8 = lambda o: mem.get(o, 0)
    r, pick = rng.randrange, rng.choice
    c, hand = r(6), r(2)
    at = 0xe608 + 0x159 * c
    w8(at + 1, pick((1, 1, 1, 3))); w16(at + 0x1b, pick((3, 30, 39))); w16(at + 0x1d, 40); w8(at + 0x20, 0)
    w8(at + 0x25, r(100)); w16(at + 0x149, pick((0, 0, 0x40, 0x2000))); w16(at + 0x14b, pick((0, 1)))
    w8(at + 0xd, r(3, 19)); w8(at + 0xe, g8(at + 0xd)); w8(0xee3a, pick((0, 0, 0, 0, 0, 1)))
    w8(0x1f9a + g8(at + 0x22), 0xff)
    n = r(1, 9)
    rec = 0x71ca + 14 * n
    for k in range(14): w8(rec + k, 0)
    t = pick(TYPES)
    use = pick((9, 10, 14, 18, 19, 20))
    value = {9: pick(SCROLL), 10: pick(SCROLL), 14: r(8), 18: r(6), 19: r(1, 5), 20: pick((1, 2))}[use]
    w8(rec + 4, t); w8(rec + 2, pick((1, 2, 5, 0x41))); w8(rec + 0xd, value); w16(rec + 6, 0xfffe)
    for k in range(16): w8(0x946e + 16 * t + k, 0)
    w8(0x946e + 16 * t + 5, 0xff); w16(0x946e + 16 * t + 14, use)
    w16(at + 0xdd + 2 * hand, n)
    w16(at + 0xdd + 2 * (1 - hand), pick((0, 0, 0, n + 1, 12)))
    for i, v in enumerate(WANDS): w8(0x377e + 1 + i, v)
    for i in range(4): w16(0x3786 + 4 * i, 0xf400 + 8 * i); w16(0x3788 + 4 * i, ds)
    w8(0xd0b0, r(6)); w8(0xe4c6, pick((0, 1))); w8(0xe441, 0); w16(0x71c8, 0)
    w16(0x6dd6, 0); w16(0xcc32, 0)
    who = 0xe608 + 0x159 * c
    if kind == 'eat':
        w8(0x6655, pick((0, 0, 1))); w8(0x9317, c); w8(0xe5a4, hand)
        w8(rec + 4, pick((0x1f, 0x1f, 0x1f, 5))); w8(rec + 0xd, pick((10, 40, 90, 127, -1, -20)))
        w8(at + 1, pick((1, 1, 1, 1, 0))); w16(at + 0x1b, pick((30, 30, 30, 0, -12)))
        w16(0x6dd6, pick((n, n, n, 0)))
        return mem, [c], who
    if kind == 'choose':
        spell = pick((P + 3, P + 22, 9))
        w8(0xdf2a, spell); w8(0xd0b0, c); w16(0x71c8, hand + 1); w16(0xef46, r(6)); w16(0xef4a, pick((0, 1)))
        w8(0xe4c6, 1 if spell > P else 0)
        k = pick((0xff, r(6), r(6), r(6)))
        for i in range(0x38): w8(0xf000 + i, 0)                  # a made-up button record with the choice in it
        w16(0xf038, k); w16(0xf03a, 0); w16(0xf03c, 0)
        return mem, [k], who
    return mem, [c, hand], who

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    image = S.image_of(x)
    m = FL.Machine(x, image + [(ds * 16, bytes(0x10000))])
    m.unknown = set()
    for a in QUIET_NEAR:
        m.uc.hook_add(UC_HOOK_CODE, near, begin=a, end=a)
    rng, out, failed = random.Random(59), [], {}
    while len(out) < 700:
        kind = 'choose' if rng.randrange(8) == 0 else 'use'
        if len(out) >= 620: kind = 'eat'
        mem, args, who = case(rng, kind, ds)
        pokes = dict(mem)
        pokes.update({0xe5a8: who & 0xff, 0xe5a9: who >> 8, 0xe5aa: ds & 0xff, 0xe5ab: ds >> 8})
        for o in (0x58d4, 0x58d8, 0x58dc, 0x58e0, 0xdf12):
            pokes[o], pokes[o + 1] = ds & 0xff, ds >> 8
        entry = {'choose': (0x20e2, 0x7df), 'use': (0x1cbe, 0x1140), 'eat': (0x1bb3, 0x7b1)}[kind]
        try:
            res = m.call(ST.MM.runs(pokes), entry, [0xf000, ds] if kind == 'choose' else args)
        except Exception as e:
            failed[str(e)] = failed.get(str(e), 0) + 1
            continue
        if res is None:
            failed[kind] = failed.get(kind, 0) + 1
            continue
        out.append(dict(mem=ST.MM.runs(mem), kind=kind, args=args, written=res, calls=m.calls))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'use.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), 'dropped', failed, 'unmodelled', sorted(m.unknown))
    print(Counter(c[0] for v in out for c in v['calls']))

if __name__ == '__main__':
    main()

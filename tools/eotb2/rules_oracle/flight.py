"""Vectors for `../flight.ts` (and the disarm of `../blow.ts`): START.EXE under Unicorn on the made-up state of
`strike.py` with made-up launchers, ammunition, flying records and flight tables (no byte of the program's data is
committed). Wall handlers, scripts, sounds, pictures and names are stubbed and recorded; no spell record is made.

`python3 -I flight.py` writes `vectors/flight.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn.x86_const import *
import exe
import script as S

def local(name):
    spec = importlib.util.spec_from_file_location('eotb2_' + name, os.path.join(HERE, name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
ST = local('strike')

SEEN = dict(ST.SEEN)
SEEN.update({(0x24ec, 0xa81): ('wall.hit', 2), (0x2a30, 0): ('sound.door', 1), (0x20e2, 0x1ef9): ('burst.show', 1),
             (0x18ae, 0x197): ('item.picked', 1), (0x1cbe, 0x5d1): ('member.disarm', 1)})
ST.SEEN.clear(); ST.SEEN.update(SEEN)
ENTRY = {'hand': (0x1cbe, 0x1140), 'throw': (0x1f55, 0x628), 'shoot': (0x1f55, 0x6ad), 'step': (0x27b7, 0x2c1),
         'update': (0x27b7, 0xec1), 'upper': (0x1bb3, 0x44b), 'script': (0x24ec, 0xee2), 'disarm': (0x1cbe, 5)}
SCRIPT_AT, UPPER_AT, STEPS = 0x8000, 0x39b8 + 0x3c * 57, (-32, 1, 32, -1)

class Machine(ST.Machine):
    def _code(self, uc, addr, size, ud):
        before = len(self.calls)
        ST.Machine._code(self, uc, addr, size, ud)
        if len(self.calls) > before and self.calls[-1][0] == 'item.picked':   # the stubbed routine also sets the word
            uc.mem_write(self.ds * 16 + 0x6dd6, struct.pack('<H', self.calls[-1][1]))
            self.written.update((0x6dd6, 0x6dd7))

def case(rng, kind):
    mem, c = ST.case(rng, 'hand')
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    g8 = lambda o: mem.get(o, 0)
    g16 = lambda o: g8(o) | g8(o + 1) << 8
    r, pick = rng.randrange, rng.choice
    party, d = g16(0x6dd2), g16(0x6dd4)
    near = [party, (party + STEPS[d]) & 0x3ff, party + 2, party + 34]
    more = sorted({(b + s) & 0x3ff for b in near for s in STEPS} - set(near))
    for b in more:
        for k in range(10): w8(0xa360 + 10 * b + k, 0)
        for k in range(4): w8(0xa360 + 10 * b + k, pick((0, 0, 0, 1, 2, 3)))
    for w in range(1, 8):
        w8(0x2268 + w, pick((0, 1, 2, 3, 3, 4)))
    for k in range(9): w8(0x5530 + k, r(6))
    for t in range(17):
        at = 0x946e + 16 * t
        if t == 16:
            for k in range(16): w8(at + k, 0)
            w8(at + 5, 0xff)
            for base in (7, 10): w8(at + base, 1); w8(at + base + 1, r(2, 9)); w8(at + base + 2, r(3))
        if t >= 9 and t < 14:
            w16(at + 14, 3); w8(0x5531 + t, pick((16, 16, 1, 2, 3)))
        elif 1 <= t <= 4:
            w16(at + 14, 2)
        elif t == 14:
            w16(at + 14, 1)
        else:
            w16(at + 14, pick((0, 1, 0x80, 0x81)))
        w8(0x5531 + t, g8(0x5531 + t) if 9 <= t < 14 else g8(0x5531 + t))
    for i in range(1, 16):
        at = 0x71ca + 14 * i
        if g8(at + 4) != 0x2f:
            w8(at + 4, pick((1, 2, 3, 9, 10, 14, 16, 16, r(17))))
    for i in range(16): w8(0x5cff + i, pick((0, 1, 2, 3, 0x80, 0x81, 0x82, 0x83)))
    for i in range(8): w8(0x5a9d + i, r(4))
    for i in range(16): w8(0x2352 + i, r(4))
    for i in range(30): w8(0x32d4 + i, r(-3, 5))
    for k in range(6):
        at = 0xe608 + 0x159 * k
        w8(at + 0x15, r(3, 19))
        if r(3):
            w8(at + 1, 1); w16(at + 0x1b, pick((3, 30, 60))); w16(at + 0x1d, 60)
    at = 0xe608 + 0x159 * c
    pack = list(range(1, 16))
    for s in range(27):
        if s in (0, 1):
            if r(3): w16(at + 0xdd + 2 * s, pick(pack))
        elif s >= 22 or s == 16:
            w16(at + 0xdd + 2 * s, pick((0, 0, pick(pack))) if s != 16 else 0)
    # the quiver: a list of one or two arrows
    if r(2):
        q = [30, 31][:r(1, 3)]
        for i, n in enumerate(q):
            rec = 0x71ca + 14 * n
            for k in range(14): w8(rec + k, 0)
            w8(rec + 4, 16); w16(rec + 8, q[(i + 1) % len(q)]); w16(rec + 10, q[i - 1]); w8(rec + 12, 3)
        w16(at + 0xdd + 32, q[0])
    for i in range(10):
        for k in range(18): w8(0xcc5c + 18 * i + k, 0)
    count = 0
    if kind in ('step', 'update'):
        count = r(1, 5)
    elif r(8) == 0:
        count = pick((10, 10, 3))                                 # sometimes no record is free
    slots = list(range(10))
    rng.shuffle(slots)
    for n in range(count):
        o = 0xcc5c + 18 * slots[n]
        item = 40 + n
        b = pick(near + [party, near[1]])
        rec = 0x71ca + 14 * item
        for k in range(14): w8(rec + k, 0)
        w8(rec + 3, r(16)); w8(rec + 4, pick((1, 2, 3, 14, 16, r(17)))); pos = r(4); w8(rec + 5, pos | 4)
        w16(rec + 6, b); w8(rec + 12, 3); w8(rec + 13, r(-3, 8))
        head = g16(0xa360 + 10 * b + 6)
        if head:
            h = 0x71ca + 14 * head
            last = g16(h + 10)
            w16(rec + 8, head); w16(rec + 10, last); w16(0x71ca + 14 * last + 8, item); w16(h + 10, item)
        else:
            w16(rec + 8, item); w16(rec + 10, item); w16(0xa360 + 10 * b + 6, item)
        w8(o, 1); w16(o + 2, pick((0, 0, 1))); w16(o + 4, b); w8(o + 6, pos); w8(o + 7, r(4)); w16(o + 8, item)
        w8(o + 0xa, g8(rec + 4)); w8(o + 0xb, pick((0xff, c, c, r(6)))); w8(o + 0xd, pick((0, 1, 12, 12, 5)))
    if kind == 'hand':
        item = g16(at + 0xdd)
        if item:
            w8(0x71ca + 14 * item + 4, pick((1, 2, 3, 9, 10, 11)))
        w8(at + 1, 1); w16(at + 0x1b, 30); w8(at + 0x20, 0); w8(0xee3a, 0); w8(0x1f9a + g8(at + 0x22), 0xff)
        args = [c, 0]
    elif kind == 'throw':
        h = r(2)
        item = pick(range(1, 16))
        w16(at + 0xdd + 2 * h, item)
        args = [c, h, item]
    elif kind == 'shoot':
        item = pick(range(1, 16))
        w8(0x71ca + 14 * item + 4, r(9, 14))
        w16(at + 0xdd + 2 * r(2), item)
        args = [c, item]
    elif kind == 'upper':
        side = r(2)
        w16(UPPER_AT + 0x38, side); w16(UPPER_AT + 4, 0)
        w16(0x6dd6, pick((0, pick(range(1, 16)), pick(range(1, 16)))))
        args = [UPPER_AT, None]
    elif kind == 'script':
        for n in range(100, 104):                                 # records free to be made into the thrown thing
            w16(0x71ca + 14 * n + 6, 0xffff)
        for k, v in enumerate((0, r(1, 16), 0, pick(near) & 0xff, 0, r(4), r(2))):
            w8(SCRIPT_AT + k, v)
        w16(SCRIPT_AT + 3, pick(near))
        args = [SCRIPT_AT, None]
    elif kind == 'disarm':
        for s in range(27):
            if r(3) == 0: w16(at + 0xdd + 2 * s, pick(pack))
        args = [c]
    else:
        args = [0]
    return mem, args

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    m = Machine(x, S.image_of(x) + [(ds * 16, bytes(0x10000))])
    m.unknown = set()
    rng, out, failed = random.Random(41), [], {}
    kinds = ('hand',) * 2 + ('throw', 'shoot', 'shoot', 'upper', 'script', 'disarm') + ('step',) * 6 + ('update',) * 2
    while len(out) < 750:
        kind = rng.choice(kinds)
        mem, args = case(rng, kind)
        res = m.call(ST.MM.runs(mem), ENTRY[kind], [m.ds if a is None else a for a in args])
        if res is None:
            failed[kind] = failed.get(kind, 0) + 1
            continue
        out.append(dict(mem=ST.MM.runs(mem), kind=kind, args=[a for a in args if a is not None], written=res, calls=m.calls))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'flight.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), 'dropped', failed, 'unmodelled', sorted(m.unknown))
    print(Counter(c[0] for v in out for c in v['calls']))

if __name__ == '__main__':
    main()

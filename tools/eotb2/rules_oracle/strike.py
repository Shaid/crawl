"""Vectors for `../strike.ts` and `../timers.ts`: START.EXE under Unicorn on made-up members, items, monsters and class
tables (the generators of `script.py`; no byte of the program's data is committed).

  hand    0x1DD20 (member, hand): the hand acts — the blow, the monster's defences, its death, drops and experience
  timers  0x283F5 (member): what runs out
  special 0x20B26: a monster's special touch on a member

`python3 -I strike.py` writes `vectors/strike.json.gz` (needs unicorn and data/eotb2/dosvga)."""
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
MM = local('monsters')

ENTRY = {'hand': (0x1cbe, 0x1140), 'timers': (0x27b7, 0x885), 'special': (0x1f55, 0x15d6)}
REAL_SEG = (0x1000, 0x1cbe, 0x1f55, 0x1b54, 0x1997, 0x2a68, 0x3374, 0x24ec)
REAL = {(0x18d7, 0x505), (0x1e24, 5), (0x1e24, 0x12f), (0x1e24, 0x6e9), (0x1e24, 0x8ae), (0x1e24, 0xa76), (0x1e24, 0x69f),
        (0x1e24, 0x352), (0x1e24, 0x37c), (0x1e24, 0x91), (0x1e24, 0x869), (0x1e24, 0x1be), (0x1e24, 0xbbc), (0x1e24, 0x148),
        (0x20e2, 0x2afb), (0x20e2, 0x44), (0x27b7, 0x6b7), (0x27b7, 0x66d)}
# (segment, offset): name, words recorded
SEEN = {(0x1000, 0x64a1): ('say', 3), (0x31b0, 0x284): ('print', 1), (0x2c9f, 0xaa): ('sound', 1), (0x20e2, 0xc6d): ('spell.end', 3),
        (0x20e2, 0x14a7): ('page.close', 0), (0x20e2, 0xef6): ('item.other', 2), (0x1f55, 0x62b): ('throw', 3), (0x1f55, 0x6b0): ('shoot', 2),
        (0x1f55, 0x1854): ('monster.burst', 0), (0x24ec, 0x2be9): ('script', 2)}
QUIET = {(0x2901, 0xaf9), (0x2901, 0x3a5), (0x2901, 0x5aa), (0x338b, 0x30f), (0x338b, 0x33a), (0x1997, 0x106e), (0x27b7, 0xc75)}

class Machine(MM.Machine):
    def _code(self, uc, addr, size, ud):
        b = bytes(uc.mem_read(addr, 5))
        if b[0] != 0x9a:
            return
        ofs, seg = struct.unpack_from('<HH', b, 1)
        if (seg, ofs) not in SEEN and (seg, ofs) not in QUIET and (seg in REAL_SEG or (seg, ofs) in REAL):
            return
        if (seg, ofs) in SEEN:
            name, n = SEEN[(seg, ofs)]
            sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
            w = list(struct.unpack('<%dH' % n, uc.mem_read(sp, 2 * n)))
            if name == 'say':
                w = w[2:]
            if not (name == 'print' and w == [0xf16e]):
                self.calls.append([name] + w)
        elif (seg, ofs) not in QUIET:
            self.unknown.add('%04x:%04x' % (seg, ofs))
        uc.reg_write(UC_X86_REG_AX, 0)
        uc.reg_write(UC_X86_REG_DX, 0)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)

def case(rng, kind):
    mem = {}
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    def w32(o, v): w16(o, v & 0xffff); w16(o + 2, (v >> 16) & 0xffff)
    r, pick = rng.randrange, rng.choice
    for i, v in enumerate((-32, 1, 32, -1)):
        w16(0x20e9 + 2 * i, v & 0xffff); w8(0x20e9 + i, v)
    w16(0x20e9, 0xffe0); w16(0x20eb, 1); w16(0x20ed, 32); w16(0x20ef, 0xffff)
    px, py = r(5, 26), r(5, 26)
    party, d = py * 32 + px, r(4)
    front = (party + (-32, 1, 32, -1)[d]) & 0x3ff
    blocks = [party, front, party + 2, party + 34]
    for b in blocks:
        for k in range(10):
            w8(0xa360 + 10 * b + k, 0)
        for k in range(4):
            w8(0xa360 + 10 * b + k, pick((0, 0, 1, 2)))
    for w in range(8):
        w8(0x2218 + w, pick((0xff, 0, 8, 9, 3)) if w else 0xff)
        w8(0x2268 + w, pick((0, 1, 4, 7)))
    w16(0x6dd2, party); w16(0x6dd4, d); w8(0x9444, d ^ 2)
    w16(0x6962, r(0x10000)); w16(0x6964, r(0x10000))
    w32(0x6684, r(1000, 100000))
    S.CASE['level'] = 3
    w16(0x6dce, 3)
    S.put_tables(w8, w16)
    S.put_members(rng, w8, w16)
    S.put_items(rng, w8, w16, blocks)
    S.put_monsters(rng, w8, w16, [front, front, front, party + 2])
    for t in range(16):
        at = 0x946e + 16 * t
        for k in range(16): w8(at + k, 0)
        w8(at + 4, r(256)); w8(at + 5, pick((0xff, 0xff, 1, 2, 4))); w8(at + 6, pick((0, 0, 1, 2)))
        for base in (7, 10):
            w8(at + base, r(1, 4)); w8(at + base + 1, r(1, 9)); w8(at + base + 2, r(4))
        w16(at + 14, pick((1, 1, 1, 1, 1, 1, 0, 0x81)))
    for i in range(1, 16):
        w8(0x71ca + 14 * i + 4, r(16) if mem.get(0x71ca + 14 * i + 4) != 0x2f else 0x2f)
        w8(0x71ca + 14 * i + 2, pick((0, 0, 8, 0x10, 0x18)))
    for t in range(4):
        at = 0xcd1a + 46 * t
        w8(at, r(-10, 11)); w8(at + 2, r(1, 9)); w16(at + 0x10, pick((0, 0, 0x100, 0x200, 0x1000, 0x2000, 0x2100, r(65536))))
        w16(at + 0x12, pick((0, 0, 1, 0x2000, 0x2001, 4))); w16(at + 0x1a, pick((0, 120, 650, 4000))); w8(at + 0x2a, pick((0, 0, 30, 100)))
    for i in range(30):
        at = 0x6e2a + 30 * i
        if i and (mem.get(at + 2, 0) or mem.get(at + 3, 0)):
            w16(at + 0xe, pick((1, 3, 8, 30, 90))); w8(at + 0x16, pick((0, 0, 1, 8, 0x40, 0x20)))
            w16(at + 0x12, pick((0, 0, 1, 2))); w16(at + 0x14, pick((0, 0, 3)))
    for i in range(16):
        w8(0x30e6 + 2 * i, r(4)); w8(0x30e6 + 2 * i + 1, r(4))
    for i in range(16):
        w8(0x30e6 + i, r(4))
    for i in range(24):
        w8(0x3298 + i, r(-3, 6)); w8(0x32bb + i, r(-2, 8))
    for i in range(5):
        w8(0x328f + i, 20 * i + 1); w8(0x3294 + i, r(1, 8)); w8(0x32b2 + i, 20 * i + 1); w8(0x32b7 + i, r(1, 8))
    for i in range(4):
        w8(0x3462 + i, r(1, 4)); w8(0x3466 + i, r(1, 4))
    for i in range(6):
        w16(0x5559 + 4 * i, pick((1, 2, 4, 0x100, 0x400, 0x800))) if i < 3 else None
        w16(0x555b + 4 * i, pick((0x200, 0x400, 0x2000, 0x8000))) if i < 3 else None
    w16(0x6ddc, pick((0, 0, 0x400, 0x8000)))
    w16(0xe5a2, pick((0, 1))); w8(0xee3a, pick((0, 0, 0, 1, 2))); w8(0xe441, pick((0, 1))); w8(0xd0b0, r(6))
    w16(0xf098, 0); w16(0xe5a0, 35)
    c = r(2) if kind == 'hand' and r(8) else r(6)
    at = 0xe608 + 0x159 * c
    w8(at + 1, pick((1, 1, 1, 3, 5, 9, 0x41)))
    w16(at + 0x1b, pick((40, 9, 1, 0, -9)) & 0xffff); w16(at + 0x1d, 50)
    w8(at + 0x20, pick((0, 0, 1, 2)))
    w16(at + 0x149, pick((0, 0, 1, 0x40, 0x1000)))
    if kind == 'hand':
        # most cases: a member in front who may swing, and something ahead he can reach
        if r(8):
            w8(at + 1, 1); w16(at + 0x1b, 30); w8(at + 0x20, pick((0, 0, 0, 1))); w8(0xee3a, 0)
            w8(0x1f9a + mem.get(at + 0x22, 0), 0xff)
        for i in range(30):
            mon = 0x6e2a + 30 * i
            if mem.get(mon + 2, 0) | mem.get(mon + 3, 0) << 8 == front:
                t = 0xcd1a + 46 * mem.get(mon, 0)
                w8(t, pick((10, 10, 5, -5))); 
                if r(3): w16(t + 0x10, pick((0, 0, 0x100, 0x2000)))
        items = list(range(1, 16))
        for s in (0, 1):
            w16(at + 0xdd + 2 * s, pick((0, pick(items or [1]), pick(items or [1]), pick(items or [1]))))
    if kind == 'timers':
        for i in range(10):
            due = pick((0, 0, mem_clock(mem) - r(5), mem_clock(mem), mem_clock(mem) + r(1, 500)))
            w32(at + 0x113 + 4 * i, due)
            w8(at + 0x13b + i, pick((0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 0xfe)))
        t = 0x5bfc + 16 * (c + 6)
        w32(t + 4, 50); w32(t + 8, mem_clock(mem)); w8(t + 0xf, 1)
    else:
        for i in range(10):
            if r(3): w32(at + 0x113 + 4 * i, 0)
        t = 0x5bfc + 16 * (c + 6)
        w32(t + 4, 50); w32(t + 8, mem_clock(mem) + r(1, 100)); w8(t + 0xf, pick((0, 1)))
    return mem, c

def mem_clock(mem):
    return sum(mem.get(0x6684 + i, 0) << (8 * i) for i in range(4))

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    m = Machine(x, S.image_of(x) + [(ds * 16, bytes(0x10000))])
    m.unknown = set()
    rng, out, failed = random.Random(23), [], {}
    kinds = ('hand',) * 9 + ('timers',) * 3 + ('special',)
    while len(out) < 1200:
        kind = rng.choice(kinds)
        mem, c = case(rng, kind)
        if kind == 'hand':
            args = [c, rng.randrange(2)]
        elif kind == 'special':
            mask, msg, save, delay, what = rng.choice(((2, 0x317d, 0, 1, 8), (4, 0x3186, 2, 5, 9), (8, 0x3190, 2, 0, 0)))
            args = [c, mask, msg, m.ds, save, delay, 0, what, 1]
        else:
            args = [c]
        res = m.call(MM.runs(mem), ENTRY[kind], args)
        if res is None:
            failed[kind] = failed.get(kind, 0) + 1
            continue
        out.append(dict(mem=MM.runs(mem), kind=kind, args=[a for a in args], written=res, calls=m.calls))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'strike.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), 'dropped', failed, 'unmodelled', sorted(m.unknown))
    print(Counter(c[0] for v in out for c in v['calls']))

if __name__ == '__main__':
    main()

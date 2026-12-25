"""Vectors for `../monsters.ts`: the monsters' turn of `START.EXE` (unit 0x1997) under Unicorn, on made-up monsters,
types, squares and tables (every table the routines read is made up too: no byte of the program's data is committed).

Scripts a move would start, sounds, pictures, the attack (997:153D) and what a spell does are stubbed and recorded.
`python3 -I monsters.py` writes `vectors/monsters.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn.x86_const import *
import exe
import script as S

MON, TYPES = 0x6e2a, 0xcd1a
ENTRY = {'turn': (0x1997, 0xf1c), 'noticeAll': (0x1997, 0x33d), 'add': (0x1997, 0x1642)}
# far calls that run: the C runtime and copy, the script unit (doors), this unit but for the attack, seen and step,
# distance and direction, the dice
REAL_SEG = (0x1000, 0x3374, 0x24ec, 0x1997, 0x2a68)
REAL = {(0x1e24, 5), (0x1e24, 0x12f), (0x18d7, 0x505)}
SEEN = {(0x1997, 0x153d): ('monsters.attack', 0), (0x24ec, 0x2be9): ('script', 2), (0x2a30, 0x14): ('sound.at', 2),
        (0x2a30, 0): ('sound.door', 1), (0x27b7, 0x66d): ('timer.on', 2)}

class Machine(S.Machine):
    def _code(self, uc, addr, size, ud):
        b = bytes(uc.mem_read(addr, 5))
        if b[0] != 0x9a:
            return
        ofs, seg = struct.unpack_from('<HH', b, 1)
        if ((seg in REAL_SEG and (seg, ofs) not in SEEN) or (seg, ofs) in REAL):
            return
        if (seg, ofs) in SEEN and not 0x1a2cc <= addr < 0x1a330:        # the missile's sound: a spell's effect
            sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
            name, n = SEEN[(seg, ofs)]
            self.calls.append([name] + list(struct.unpack('<%dH' % n, uc.mem_read(sp, 2 * n))))
        uc.reg_write(UC_X86_REG_AX, 0)
        uc.reg_write(UC_X86_REG_DX, 0)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)

    def call(self, pokes, entry, args):
        uc = self.uc
        uc.mem_write(self.ds * 16, self.data)
        for o, b in pokes:
            uc.mem_write(self.ds * 16 + o, bytes(b))
        self.calls, self.written = [], set()
        seg, ofs = entry
        sp = 0xf000 - 2 * len(args)
        uc.mem_write(S.STACK * 16 + sp - 4, struct.pack('<HH%dH' % len(args), S.SENT[1], S.SENT[0], *[a & 0xffff for a in args]))
        for reg, val in ((UC_X86_REG_SS, S.STACK), (UC_X86_REG_SP, sp - 4), (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds),
                         (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        uc.emu_start(seg * 16 + ofs, S.SENT[0] * 16 + S.SENT[1], count=400_000)
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != S.SENT[0] * 16 + S.SENT[1]:
            return None
        mem = uc.mem_read(self.ds * 16, 0x10000)
        return [[o, mem[o]] for o in sorted(self.written)]

def case(rng):
    mem = {}
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    r, pick = rng.randrange, rng.choice
    for i, v in enumerate((-32, 1, 32, -1)):
        w8(0x20e9 + i, v)
    for i in range(16): w8(0x6180 + i, r(8))
    for i, v in enumerate(rng.sample([-32, -31, 1, 33, 32, 31, -1, -33], 8)): w8(0x302a + i, v)
    for i in range(16): w8(0x3032 + i, pick((-32, -1, 0, 1, 32)))
    for i in range(16): w16(0x3042 + 2 * i, r(8))
    w16(0x3062, r(2)); w16(0x3064, r(12))
    for i in range(4): w8(0x3066 + i, r(4))
    for i in range(16): w8(0x306a + i, r(4))
    for i in range(10): w8(0x307a + i, pick((-1, -1, 0, 1, 2, 3)))
    for i in range(1, 7): w8(0x3082 + i, pick((-1, 1, 2)))
    for i in range(16): w8(0x3086 + i, r(2))
    for i, v in enumerate(rng.sample(range(4), 4)): w8(0x22b8 + i, v)
    walls = [0, 1, 2, 3, 4, 5]
    for w in range(80):
        w8(0x2268 + w, pick((0, 1, 4, 5, 7, 0x24, 0x20, 0x25, 8, 0x0c)) if w else pick((7, 7, 7, 1)))
        w8(0x21c8 + w, pick((0, 1, 0xff)))
    # a 9x9 patch of squares around the party
    px, py = r(5, 26), r(5, 26)
    squares = [(py + dy) * 32 + px + dx for dy in range(-4, 5) for dx in range(-4, 5)]
    party = py * 32 + px
    for b in squares:
        for k in range(4):
            w8(0xa360 + 10 * b + k, pick(walls) if r(5) == 0 else 0)
        for k in range(4, 10):
            w8(0xa360 + 10 * b + k, 0)
    w16(0x6dd2, party); w16(0x6dd4, r(4))
    w16(0x6962, r(0x10000)); w16(0x6964, r(0x10000))
    w8(0xe4d2, r(2)); w8(0x92a6, r(4))
    w16(0x6e26, 0); w16(0x6e28, 0)
    w16(0x9460, pick(squares))
    for k in range(3):                                   # no door under way
        w16(0x929c + 3 * k, 0); w8(0x929e + 3 * k, 0)
    w8(0x5a2a, 8); w8(0x5a2c, 1)
    ntypes = r(1, 5)
    sizes = []
    for t in range(8):
        at = TYPES + 46 * t
        for k in range(46): w8(at + k, 0)
        size = pick((0, 0, 0, 0, 1, 2))
        sizes.append(size)
        w8(at + 3, r(1, 4)); w8(at + 4, r(1, 9)); w8(at + 5, r(0, 20))
        w16(at + 0x12, pick((0, 0, 8, 0x200, 0x800, 0x1000, 0x1004, 0x1a08)))
        w8(at + 0x1e, size); w8(at + 0x1f, pick((0, 7, 0x30))); w8(at + 0x20, pick((0, 5, 0xfe)))
        w8(at + 0x21, pick((0, 0, 2, 0xff)))
        w8(at + 0x22, pick((1, 2))); w8(at + 0x23, r(1, 5))
        for k in range(5): w8(at + 0x24 + k, pick((-3, 0, 4, 9, 0x14)))
    count = {}
    n = r(1, 9)
    near = [b for b in squares if b != party]
    spots = [pick(near) for _ in range(n)]
    for i in range(30):
        at = MON + 30 * i
        for k in range(30): w8(at + k, 0)
        if i >= n:
            continue
        b = spots[i] if r(4) else spots[0]
        if count.get(b, 0) >= 4:
            b = 0
        count[b] = count.get(b, 0) + 1
        w8(at, r(ntypes)); w8(at + 1, pick((0, 0, 0, 1))); w16(at + 2, b)
        w8(at + 4, r(5)); w8(at + 5, r(4)); w8(at + 6, r(2))
        w8(at + 8, pick((0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)))
        w8(at + 9, pick((0, 0, 1, 0xff))); w8(at + 0xa, pick((0, 0, 0xfe))); w8(at + 0xb, r(0, 4))
        hp = pick((0, 9, 20, 20, 20))
        w16(at + 0xc, 20); w16(at + 0xe, hp)
        w16(at + 0x10, pick((party, pick(near), g_step(b, r(4)))))
        w8(at + 0x16, pick((0, 0, 1, 4, 8, 9, 0x20, 0x40, 0x41)))
        w8(at + 0x18, r(3)); w8(at + 0x19, pick((0, 0, 1, 2, 0xff))); w8(at + 0x1b, pick((0, 0, 0, 1))); w8(at + 0x1c, r(4))
    for b, c in count.items():
        w8(0xa364 + 10 * b, c)
    return mem

def g_step(b, d):
    return (b + (-32, 1, 32, -1)[d]) & 0x3ff

def runs(mem):
    out = []
    for o in sorted(mem):
        if out and out[-1][0] + len(out[-1][1]) == o:
            out[-1][1].append(mem[o])
        else:
            out.append([o, [mem[o]]])
    return out

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    m = Machine(x, S.image_of(x) + [(ds * 16, bytes(0x10000))])     # a blank data segment
    rng, out, failed = random.Random(int(os.environ.get('SEED', '7'))), [], 0
    while len(out) < 700:
        mem = case(rng)
        kind = rng.choice(('turn',) * 10 + ('noticeAll', 'add', 'add'))
        args = []
        if kind == 'turn':
            args = [rng.choice((0, 0, 0, 1))]
        if kind == 'add':
            b = (mem[0x6dd2] | mem[0x6dd3] << 8) + rng.choice((-64, -33, -1, 2, 65))
            args = [rng.randrange(30), rng.randrange(2), rng.choice((b, b, 0)), rng.randrange(5), rng.randrange(4),
                    rng.randrange(4), rng.randrange(2), rng.randrange(11), rng.randrange(5), rng.randrange(600), rng.randrange(600)]
        res = m.call(runs(mem), ENTRY[kind], args)
        if res is None:
            failed += 1
            continue
        out.append(dict(mem=runs(mem), kind=kind, args=args, written=res, calls=m.calls))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'monsters.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('vectors', len(out), 'dropped (did not return)', failed)
    from collections import Counter
    print(Counter(c[0] for v in out for c in v['calls']))

if __name__ == '__main__':
    main()

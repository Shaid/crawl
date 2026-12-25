"""Vectors for `../create.ts`: character creation as `START.EXE` does it, on made-up tables, so that no byte of the
program's reaches a vector. The masks of the race and class menus are caught at the menu routine (28A8:010F).

`python3 chargen.py` -> `vectors/chargen.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, hashlib, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import *
import level as L

STACK, SENT = L.STACK, L.SENT
REC, SIZE = 0xe608, 0x159

class Machine:
    def __init__(self, l):
        self.ds, self.l = l.ds, l
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in l.x.blocks():
            uc.mem_write(base, b)
        uc.hook_add(UC_HOOK_MEM_WRITE, lambda u, a, addr, size, v, d: self.written.update(range(addr - self.ds * 16, addr - self.ds * 16 + size)),
                    begin=self.ds * 16, end=self.ds * 16 + 0xffff)
        self.base = bytes(0x10000)                 # what a run starts from
        self.menu, self.armor = None, []
        uc.hook_add(UC_HOOK_CODE, self._code)

    def _code(self, uc, addr, size, ud):
        b = bytes(uc.mem_read(addr, 5))
        if b[0] != 0x9a:
            return
        ofs, seg = struct.unpack_from('<HH', b, 1)
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        a = struct.unpack('<4H', uc.mem_read(sp, 8))
        if (seg, ofs) == (0x28a8, 0x10f):                         # the menu: its count and the mask of lines shown
            self.menu = [a[0], a[1] | a[2] << 16]
            uc.emu_stop()
        elif (seg, ofs) == (0x1f55, 0xcf7):                       # armour class: not ported
            self.armor.append(a[0] & 255)
            uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)

    def run(self, linear, args, pokes):
        uc = self.uc
        uc.mem_write(self.ds * 16, self.base)
        for o, h in pokes:
            uc.mem_write(self.ds * 16 + o, bytes.fromhex(h))
        self.written, self.menu, self.armor = set(), None, []
        return self.again(linear, args)

    def again(self, linear, args):
        uc = self.uc
        seg, ofs = self.l.cs_of(linear)
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<%dH' % (2 + len(args)), SENT[1], SENT[0], *args))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds),
                         (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        uc.emu_start(seg * 16 + ofs, SENT[0] * 16 + SENT[1], count=400_000)
        assert self.menu or (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == SENT[0] * 16 + SENT[1], hex(linear)

    def writes(self):
        mem = self.uc.mem_read(self.ds * 16, 0x10000)
        out = []
        for o in sorted(self.written):
            if out and out[-1][0] + len(out[-1][1]) // 2 == o:
                out[-1][1] += '%02x' % mem[o]
            else:
                out.append([o, '%02x' % mem[o]])
        return out

def words(*v):
    return struct.pack('<%dH' % len(v), *[x & 0xffff for x in v])

def poke(o, b):
    return [o, bytes(b).hex()]

def roll_case(r):
    ch = r.randrange(6)
    o = REC + SIZE * ch
    p = [poke(0x7e7, [x for _ in range(15) for x in (r.randint(0, 9), r.choice([0, 0, 4, 12]), r.choice([0, 0, 0, 3]), r.randint(1, 3))]),
         poke(0x8b3, words(*[r.randint(3, 13) for _ in range(90)])), poke(0x823, words(*[r.randint(3, 11) for _ in range(36)])),
         poke(0x86b, words(*[r.choice([17, 18, 18, 19, 16]) for _ in range(36)])),
         poke(0x79f, words(*[r.choice([0, 0, 1, 2, -1, -2]) for _ in range(36)])),
         poke(0x1ed7, [r.choice([0, 0, 1]) for _ in range(16)]),
         poke(0x32e8, words(*[r.randint(-4, 4) for _ in range(32)])),
         poke(0x3319, [r.choice([0, 1, 2, 3, 4, -1, -2]) & 255 for _ in range(30)]),
         poke(0x1f9a, [r.randrange(64) for _ in range(16)]),
         poke(0x3262, [r.randrange(6) for _ in range(48)]),
         poke(0x319a, [r.choice([4, 6, 8, 10]) for _ in range(6)]),
         poke(0x31a0, [r.choice([3, 8, 10]) for _ in range(6)]),
         poke(0x31a6, [r.randint(1, 3) for _ in range(6)]),
         poke(0x1ec8, [r.randint(1, 3) for _ in range(16)]),
         poke(0xcb78, words(ch)), poke(0x6962, struct.pack('<I', r.getrandbits(32))),
         poke(o + 0x21, [r.randrange(12), r.randrange(15)])]
    return ch, p

def gear_case(r):
    p = [poke(0x6962, struct.pack('<I', r.getrandbits(32)))]
    for c in range(4):
        o = REC + SIZE * c
        rec = bytearray(SIZE)
        rec[0x21], rec[0x22] = r.randrange(12), r.randrange(15)
        for k in (0xd, 0xf, 0x11, 0x13, 0x15, 0x17, 0x19):
            rec[k], rec[k + 1] = r.randint(3, 18), r.randint(3, 18)
        rec[0x1b:0x1f] = words(r.randint(1, 90), r.randint(1, 90))
        for s in (0, 1, 2):
            if r.random() < 0.1:
                rec[0xdd + 2 * s] = r.randrange(1, 99)
        p.append(poke(o, rec))
    p.append(poke(0x1f9a, [r.randrange(64) for _ in range(16)]))
    # packages: four far pointers into the data segment, each a count and packages of two (prototype, value, slot)
    for i in range(4):
        at = 0x7000 + 0x80 * i
        n = r.randint(1, 3)
        body = bytes([n, r.randrange(256)])
        for _ in range(n):
            for k in range(2):
                body += words(-1 if k and r.random() < 0.3 else r.randint(1, 40), r.choice([-1, 0, 1, 4]), r.choice([0, 1, 2, 3, 16]))
        p += [poke(at, body), poke(0xaf2 + 4 * i, words(at, 0x3b16))]
    p.append(poke(0xb02, words(*[r.randrange(4) for _ in range(15)])))
    # item records 1..99 are prototypes, the rest free
    items = bytearray()
    for i in range(600):
        if 0 < i < 100:
            items += bytes([r.randrange(4), r.randrange(4), r.choice([0, 1]), r.randrange(8), r.randrange(8), 0]) + words(0xfffe, 0, 0) + bytes([0, r.randrange(3)])
        else:
            items += bytes(6) + b'\xff\xff' + bytes(6)
    p.append(poke(0x71ca, items))
    p.append(poke(0x946e, [x for _ in range(8) for x in [0] * 14 + [r.choice([0, 1, 3, 4, 0x81, 9]), 0]]))
    return p

def menu_case(r, kind):
    p = [poke(0x96f, struct.pack('<6I', *[r.randrange(1 << 15) for _ in range(6)])),
         poke(0x987, struct.pack('<15I', *[r.randrange(1 << 9) for _ in range(15)]))]
    for c in range(4):
        o = REC + SIZE * c
        p += [poke(o + 2, [r.choice([0, 65])]), poke(o + 0x22, [r.choice([2, r.randrange(15)]), r.randrange(9)])]
    return p, r.randrange(12) if kind == 'classes' else r.randrange(15)

def retail(m, l, r):
    """whole parties on the program's own tables and the user's items: only a hash of records and items is kept"""
    items = open(os.path.join(L.DATA, 'ITEM.DAT'), 'rb').read()
    types = open(os.path.join(L.DATA, 'ITEMTYPE.DAT'), 'rb').read()
    n = struct.unpack_from('<H', items)[0]
    ds = bytearray(Uc.mem_read(Machine(l).uc, l.ds * 16, 0x10000))
    ds[0x71ca:0x71ca + 8400] = (bytes(6) + b'\xff\xff' + bytes(6)) * 600
    ds[0x71ca:0x71ca + 14 * n] = items[2:2 + 14 * n]
    ds[0x946e:0x946e + len(types) - 2] = types[2:]
    ds[0xe608:0xe608 + 6 * SIZE] = bytes(6 * SIZE)
    m.base = bytes(ds)
    out = []
    for _ in range(60):
        seed = r.getrandbits(32)
        who = [[r.randrange(12), r.randrange(15)] for _ in range(4)]
        m.run(0x63d56, [0], [poke(0x6962, struct.pack('<I', seed)), poke(0xcb78, words(0))]
              + [poke(REC + SIZE * c + 0x21, who[c]) for c in range(4)])
        for c in range(1, 4):
            m.uc.mem_write(l.ds * 16 + 0xcb78, words(c))
            m.again(0x63d56, [c])
        for at in (0x64aba, 0x64d8e, 0x64df0):
            m.again(at, [])
        mem = bytes(m.uc.mem_read(l.ds * 16, 0x10000))
        out.append(dict(seed=seed, who=who, sha=hashlib.sha256(mem[0x71ca:0x946a] + mem[0xe608:0xee1e]).hexdigest()[:16]))
    m.base = bytes(0x10000)
    return out

def main():
    l = L.Loader()
    m = Machine(l)
    r = random.Random('eotb2 chargen')
    out = dict(roll=[], gear=[], menus=[])
    for _ in range(300):
        ch, p = roll_case(r)
        m.run(0x63d56, [ch], p)
        out['roll'].append(dict(ch=ch, pokes=p, writes=m.writes()))
    for _ in range(100):
        p = gear_case(r)
        m.run(0x64aba, [], p)
        m.again(0x64d8e, [])
        m.again(0x64df0, [])
        out['gear'].append(dict(pokes=p, writes=m.writes(), armor=m.armor))
    for _ in range(200):
        kind = r.choice(['classes', 'alignments'])
        p, arg = menu_case(r, kind)
        m.run(0x64157 if kind == 'classes' else 0x6432d, [arg], p)
        out['menus'].append(dict(kind=kind, arg=arg, pokes=p, menu=m.menu))
    out['parties'] = retail(m, l, r)
    path = os.path.join(HERE, 'vectors', 'chargen.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print({k: len(v) for k, v in out.items()}, os.path.getsize(path), 'bytes')

if __name__ == '__main__':
    main()

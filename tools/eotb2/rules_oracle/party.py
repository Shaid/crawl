"""The party panel and character page of `START.EXE` under Unicorn: drawing (0x29B09), the clicks of segment 1BB3 and
the armour class (0x20247), on made-up members and items -> `vectors/party.json.gz`. A case is a list of pokes into the
data segment; the answers are SHA-1 of the drawing calls and of the bytes the routine may change, so no game text is
stored. `python3 party.py [--debug FILE]`."""
import base64, gzip, hashlib, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import level as L

STACK, SENT = L.STACK, L.SENT
FAKE, REC = 0x0500, 0x8000            # segments: fake pointers; the clicked button's record
MEMBERS, ITEMS, TYPES = 0xe608, 0x71ca, 0x946e
DRIVER = {0x65f2: 'text', 0x657a: 'fill', 0x65de: 'tint', 0x6576: 'tintOn', 0x65d2: 'skip', 0x6542: 'skip', 0x6566: 'line'}
TINTS = {0xeee8: 'magic', 0xeee4: 'poison', 0xee30: 'stone', 0xcc26: 'detect'}
s16 = lambda v: v - 0x10000 if v & 0x8000 else v
s8 = lambda v: (v & 0xff) - 0x100 if v & 0x80 else v & 0xff

class Box:
    def __init__(self):
        self.l = L.Loader()
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in self.l.x.blocks():
            uc.mem_write(base, b)
        self.ds = self.l.ds
        self.base = bytes(uc.mem_read(self.ds * 16, 0x10000))
        self.ops, self.draw, self.fmt = [], True, 0
        uc.hook_add(UC_HOOK_CODE, self.code)

    def rd(self, off, n): return bytes(self.uc.mem_read(self.ds * 16 + off, n))
    def wr(self, off, b): self.uc.mem_write(self.ds * 16 + off, bytes(b))
    def text_at(self, seg, off): return bytes(self.uc.mem_read(seg * 16 + off, 90)).split(b'\0')[0].decode('latin1')

    def code(self, u, addr, size, ud):
        b = bytes(u.mem_read(addr, 6))
        if b[0] == 0x9a:
            ofs, seg, n = struct.unpack_from('<H', b, 1)[0], struct.unpack_from('<H', b, 3)[0], 5
        elif b[0] == 0xff and b[1] == 0x1e:
            off = struct.unpack_from('<H', b, 2)[0]
            if off not in DRIVER:
                return
            seg, ofs, n = 'driver', off, 4
        else:
            return
        sp = (u.reg_read(UC_X86_REG_SS) << 4) + u.reg_read(UC_X86_REG_SP)
        a = struct.unpack('<10H', u.mem_read(sp, 20))
        ax, o = 0, self.ops
        if seg == 'driver':
            what = DRIVER[ofs]
            if what == 'text': o.append(['text', self.text_at(a[1], a[0]), s16(a[2]), s16(a[3]), a[4] & 0xff, a[5] & 0xff, 0])
            elif what == 'fill': o.append(['fill', a[0], a[1], a[2], a[3], a[4] & 0xff])
            elif what == 'tint' and a[0] in TINTS: o.append(['tint', TINTS[a[0]]])
            elif what == 'line': o.append(['line', s16(a[0]), s16(a[1]), s16(a[2]), s16(a[3]), a[4] & 0xff])
        elif (seg, ofs) == (0x2d92, 0xa): o.append(['blit', *a[:8]])
        elif (seg, ofs) == (0x18d7, 0x908): o.append(['text', self.text_at(a[1], a[0]), s16(a[2]), s16(a[3]), a[4] & 0xff, a[5] & 0xff, 1])
        elif (seg, ofs) == (0x18d7, 0xa45): o.append(['frame', s16(a[0]), s16(a[1]), s16(a[2]), s16(a[3]), a[4] & 0xff, a[5] & 0xff, a[6] if a[6] == 0xffff else a[6] & 0xff])
        elif (seg, ofs) == (0x18d7, 0x571): o.append(['box', s16(a[0]), s16(a[1]), s16(a[2]), s16(a[3]), a[4] & 0xff])
        elif (seg, ofs) == (0x2da3, 0x4a): o.append(['shape', self.shape(a[2], a[1]), s16(a[3]), s16(a[4])])
        elif (seg, ofs) == (0x3060, 0xe): o.append(['num', s8(a[0]), s16(a[1]), s16(a[2]), a[3] & 0xff, a[4] & 0xff])
        elif (seg, ofs) == (0x3107, 8): o.append(['num', a[0] | a[1] << 16, s16(a[2]), s16(a[3]), a[4] & 0xff, a[5] & 0xff])
        elif seg == 0x338b or (seg, ofs) == (0x3166, 0xa): pass
        elif (seg, ofs) == (0x31b0, 0x284):
            off = a[0] if a[0] != 0xf16e else self.fmt
            self.say.append(off)
        elif (seg, ofs) == (0x1000, 0x64a1):
            self.fmt = a[2]
            return
        elif not self.draw and (seg, ofs) in ((0x2901, 0xaf9), (0x1dfe, 0x2f), (0x1dfe, 0xbd), (0x1dfe, 0x1d9), (0x1e24, 0x40), (0x1e24, 0x686), (0x27b7, 0xc75), (0x27b7, 0x66d)):
            pass
        elif not self.draw and (seg, ofs) == (0x1cbe, 0xb5b): pass
        elif not self.draw and (seg, ofs) == (0x18ae, 0x197):
            self.wr(0x6dd6, struct.pack('<H', a[0]))
        else:
            return
        u.reg_write(UC_X86_REG_AX, ax)
        u.reg_write(UC_X86_REG_DX, 0)
        u.reg_write(UC_X86_REG_IP, u.reg_read(UC_X86_REG_IP) + n)

    def shape(self, seg, off):
        assert seg in (FAKE, FAKE + 1), 'a shape that was not set up: %04x:%04x' % (seg, off)
        if seg == FAKE + 1: return 'icon%d' % off
        return ('portrait%d' % (off - 0x10) if off < 0x20 else {0x30: 'skull', 0x31: 'down', 0x32: 'disabled', 0x33: 'splat'}[off])

    def pointers(self):
        far = lambda off, seg=FAKE: struct.pack('<HH', off, seg)
        for c in range(6): self.wr(MEMBERS + 0x159 * c + 0x35, far(0x10 + c))
        for at, n in ((0xe400, 0x30), (0xcb60, 0x31), (0x71c0, 0x32), (0xdf26, 0x33)): self.wr(at, far(n))
        for i in range(120): self.wr(0xcee6 + 4 * i, far(i, FAKE + 1))
        for off in DRIVER: self.wr(off, far(off, 0x0480))
        for at in TINTS: self.wr(at, far(at))

    def call(self, linear, args=(), seg=None):
        uc = self.uc
        seg_, ofs = self.l.cs_of(linear) if seg is None else (seg, linear - seg * 16)
        frame = struct.pack('<HH%dH' % len(args), SENT[1], SENT[0], *args)
        uc.mem_write(STACK * 16 + 0xf000, frame)
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_BP, 0), (UC_X86_REG_DS, self.ds),
                         (UC_X86_REG_ES, self.ds), (UC_X86_REG_CS, seg_), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        uc.emu_start(seg_ * 16 + ofs, SENT[0] * 16 + SENT[1], count=4_000_000)
        assert (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == SENT[0] * 16 + SENT[1], 'did not return'

def world(r):
    """pokes of a made-up party: [offset, hex]"""
    p = []
    put = lambda off, b: p.append([off, bytes(b).hex()])
    types = [0, 1, 2, 3, 4, 5, 6, 0x1b, 0x39]
    for t in types:
        e = bytearray(r.randrange(256) for _ in range(16))
        e[0] = r.choice([0xff, 8, 1, 0x80, 0]); e[1] = r.choice([0xff, 0, 0])
        e[4] = r.choice([0, 0xfe, 0xfc, 0xf8, 3]); e[5] = r.choice([0x0f, 0xff, 1, 2, 4, 0]); e[6] = r.choice([0, 0, 1, 2])
        e[14] = r.choice([0, 0, 1, 2, 3, 4, 0x80, 5]); e[15] = 0
        put(TYPES + 16 * t, e)
    put(ITEMS, bytes(14))
    n = 60
    for i in range(1, n):
        e = bytearray(14)
        e[2] = r.choice([0, 0x40, 0x20, 0x80, 0xc0, 0]); e[3] = r.randrange(100); e[4] = r.choice(types)
        e[5] = r.choice([0, 1, 2, 5]); e[13] = r.choice([0, 0, 1, 2, 5, 0xff])
        put(ITEMS + 14 * i, e)
    free = list(range(1, n))
    r.shuffle(free)
    for c in range(6):
        m = bytearray(0x159)
        m[0] = c
        m[1] = r.choice([1, 1, 1, 1, 3, 5, 9, 0, 0x81])
        m[2:2 + 5] = b'Syn%d\0' % c
        for o in (0x0d, 0x11, 0x13, 0x15, 0x17, 0x19): m[o] = m[o + 1] = r.randrange(3, 20)
        m[0x0f] = m[0x10] = r.choice([0, 0, 7, 50, 100])
        hp = r.choice([-10, -9, -3, 0, 1, 9, 30, 77, r.randrange(-10, 120)])
        struct.pack_into('<hh', m, 0x1b, hp, max(1, hp + r.choice([0, 3, 40, 100])))
        m[0x1f] = r.randrange(-8, 11) & 0xff
        m[0x20] = r.choice([0, 1, 2, 3])
        m[0x21], m[0x22], m[0x23] = r.randrange(12), r.randrange(15), r.randrange(9)
        m[0x25] = r.choice([0, 10, 19, 20, 32, 33, 80, 100])
        for k in range(3): m[0x26 + k] = r.randrange(1, 15)
        for k in range(3): struct.pack_into('<I', m, 0x29 + 4 * k, r.choice([0, 69000, 1, 123456, r.randrange(3000000)]))
        m[0x145] = r.choice([0, 0, 0, 3])
        struct.pack_into('<H', m, 0x149, r.choice([0, 0, 0, 0x40, 0x100, 0x2000, 8, 0x140, 0x10, 0x800, 0x1000]))
        m[0x146] = r.choice([0, 0, 0, 2])
        m[0x14b] = r.choice([0, 0, 0, 1])
        m[0x14d] = r.choice([0, 0, 0, 7, 12, 0x90])
        for s in range(27):
            if s != 16 and free and r.random() < (0.6 if s < 2 or s >= 17 else 0.3):
                struct.pack_into('<H', m, 0xdd + 2 * s, free.pop())
        ring = [free.pop() for _ in range(min(len(free), r.choice([0, 0, 1, 3, 11])))]
        for k, i in enumerate(ring):
            put(ITEMS + 14 * i + 5, [0])
            put(ITEMS + 14 * i + 6, struct.pack('<HHH', 0xfffe, ring[k - 1], ring[(k + 1) % len(ring)]))
        if ring: struct.pack_into('<H', m, 0xdd + 32, ring[0])
        put(MEMBERS + 0x159 * c, m)
    hand = free.pop() if free and r.random() < 0.5 else 0
    for off, v in ((0xe606, 0xb7), (0xeef0, 0xb5), (0xe5c2, 0xba), (0x6d80, 0xb8), (0x6d81, 0xb7)): put(off, [v])
    put(0x628a, b'\xff\xff')
    put(0x6dd6, struct.pack('<H', hand))
    put(0xe4c5, [r.randrange(2)])
    put(0x6ddc, struct.pack('<I', r.choice([0, 0, 0, 2, 0x20, 0x8000, 0x400, 2 | 0x20])))
    put(0x6e29, [r.choice([0, 0, 0x80])])
    put(0x6e28, [0])
    put(0x6655, [0]); put(0xf0fe, [0, 0]); put(0xe441, [0]); put(0xe5a4, [r.randrange(3)])
    return p

def state(box):
    return hashlib.sha1(box.rd(MEMBERS, 6 * 0x159) + box.rd(ITEMS, 14 * 600) + box.rd(0x6dd6, 2) + box.rd(0xee3a, 1) +
                        box.rd(0x9317, 1) + box.rd(0xee20, 1)).hexdigest()[:16]

def setup(box, pokes, extra):
    box.wr(0, box.base)
    for off, h in pokes + extra:
        box.wr(off, bytes.fromhex(h))
    box.pointers()
    box.ops, box.say = [], []

# the portrait pointers are the program's own addresses: the port's state has zeros there
def clean(box):
    for c in range(6): box.wr(MEMBERS + 0x159 * c + 0x35, bytes(4))

def main():
    box = Box()
    r = random.Random(1203)
    debug = sys.argv[sys.argv.index('--debug') + 1] if '--debug' in sys.argv else None
    out, full = dict(draw=[], click=[], armor=[]), []
    for case in range(120):
        pokes = world(r)
        view, c = r.choice([0, 1, 1, 2]), r.randrange(6)
        extra = [[0xee3a, '%02x' % view], [0x9317, '%02x' % (c if view else r.randrange(6))], [0xee20, '%02x' % r.choice([0xff, 0xff, c])],
                 [0x62a5, '00']]
        setup(box, pokes, extra)
        box.draw = True
        box.call(0x29b09, (c,), seg=0x2901)
        ops = json.dumps(box.ops, separators=(',', ':'))
        out['draw'].append(dict(pokes=pokes, extra=extra, c=c, ops=hashlib.sha1(ops.encode()).hexdigest()[:16], n=len(box.ops)))
        full.append(box.ops)
    kinds = dict(portrait=0x1bb6d, prev=0x1bbfc, next=0x1bc3e, turn=0x1bcc9, slot=0x1bd01, name=0x1bda1, hand=0x1befd)
    for k in kinds:                                                   # each handler starts with its prologue
        head = bytes(box.uc.mem_read(kinds[k] - 8, 16))
        at = [i for i in range(16) if head[i:i + 3] == b'\x55\x8b\xec']
        kinds[k] = kinds[k] - 8 + min(at, key=lambda i: abs(i - 8))
    for case in range(500):
        pokes = world(r)
        kind = r.choice(['slot'] * 6 + ['hand'] * 4 + ['portrait', 'prev', 'next', 'turn', 'name', 'name'])
        view = r.choice([1, 2]) if kind in ('prev', 'next', 'turn', 'slot') else 0
        c = r.randrange(6)
        arg = r.randrange(27) if kind == 'slot' else 1 if kind == 'next' else c
        if kind == 'slot' and r.random() < 0.25: arg = 16
        if kind == 'slot' and r.random() < 0.1: arg = 17
        y = r.randrange(200)
        extra = [[0xee3a, '%02x' % view], [0x9317, '%02x' % c], [0xee20, '%02x' % r.choice([0xff, 0xff, r.randrange(6)])],
                 [0x637b, struct.pack('<H', y).hex()], [0x6385, '0100']]
        if kind == 'name':                                           # names are clicked on members who are there
            pass
        setup(box, pokes, extra)
        box.draw = False
        rec = bytearray(0x3c)
        struct.pack_into('<H', rec, 0x38, arg)
        box.uc.mem_write(REC * 16, bytes(rec))
        box.call(kinds[kind], (0, REC), seg=0x1bb3)
        clean(box)
        out['click'].append(dict(pokes=pokes, extra=extra, kind=kind, arg=arg, c=c, y=y, say=box.say, state=state(box)))
    for case in range(250):
        pokes = world(r)
        c = r.randrange(6)
        setup(box, pokes, [])
        box.draw = False
        box.call(0x20247, (c,), seg=0x1f55)
        out['armor'].append(dict(pokes=pokes, c=c, ac=box.rd(MEMBERS + 0x159 * c + 0x1f, 1)[0], vest=box.rd(MEMBERS + 0x159 * c + 0x145, 1)[0]))
    if debug:
        json.dump(full, open(debug, 'w'))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'party.json.gz'), 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print({k: len(v) for k, v in out.items()}, 'ops', sum(x['n'] for x in out['draw']), os.path.getsize(os.path.join(HERE, 'vectors', 'party.json.gz')))

if __name__ == '__main__':
    main()

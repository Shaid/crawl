"""Vectors of Drop Character (62a9:0000 with 1d1c:035a) on synthetic members: the items fall on the party's square, then
the last member moves into the place left. Placing an item and taking one off the quiver's list are recorded, not run."""
import gzip, json, random, struct, sys
from unicorn.x86_const import *
from oracle import Emu, DS, lin, poke, w16

FAR, BUF = 0x9a00, 0x9b00

class Drop(Emu):
    def __init__(self):
        super().__init__()
        self.ds0 = bytes(0x10000)
        self.stubs = {lin('1bd2:01d0'): ('place', 5), lin('1bd2:02b9'): ('take', 4)}
        for a, n in (('2547:0991', 1), ('1d1c:003f', 1), ('1cf7:0028', 0), ('2414:0b2e', 0), ('2bbe:0307', 0), ('2bbe:0332', 0)):
            self.stubs[lin(a)] = ('draw', n)
        self.stubs[FAR * 16] = ('draw', 5)
        self.quiver = []

    def _code(self, uc, addr, size, ud):
        self.count += 1
        s = self.stubs.get(addr)
        if s is None:
            return
        name, n = s
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        a = [self.rw(sp + 4 + 2 * i) for i in range(n)]
        ax = 0
        if name == 'place':
            self.calls.append(['place', a[0], a[2], a[3], a[4]])
        elif name == 'take':
            ax = self.quiver.pop(0)
            if not self.quiver:                       # the list's head is emptied with its last item
                uc.mem_write(DS * 16 + a[0], b'\0\0')
                self.written.update((a[0], a[0] + 1))
        uc.reg_write(UC_X86_REG_AX, ax)
        ip, cs = self.rw(sp), self.rw(sp + 2)
        uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

def case(r, e):
    ch = r.randrange(6)
    pokes = [w16(0x806a, 0), w16(0x806c, FAR), w16(0xdcfc, 0), w16(0xdcfe, BUF), w16(0x8784, r.randrange(65536)),
             w16(0x8786, r.randrange(65536)), w16(0xfbca, r.randrange(1024)), w16(0xfbcc, r.randrange(4)),
             poke(0xa99a, r.choice([ch, r.randrange(6)])), poke(0x1a1b, *[r.randrange(4) for _ in range(16)])]
    quiver = []
    for c in range(6):
        o = 0xf580 + 0xf3 * c
        rec = [r.randrange(1, 256) for _ in range(0xf3)]
        rec[1] = r.choice([1, 1, 1, 3]) if c == ch or c < 4 else r.choice([1, 1, 0])
        for s in range(27):
            v = r.choice([0, 0, 0, r.randrange(1, 600)])
            rec[0x77 + 2 * s], rec[0x78 + 2 * s] = v & 255, v >> 8
        if c == ch and r.random() < 0.6:
            quiver = [r.randrange(1, 600) for _ in range(r.randrange(1, 5))]
        head = quiver[0] if c == ch and quiver else 0
        rec[0x97], rec[0x98] = head & 255, head >> 8
        pokes.append(poke(o, *rec))
    e.quiver = list(quiver)
    _, writes, calls = e.run('62a9:0000', [ch], pokes)
    return dict(ch=ch, pokes=pokes, quiver=quiver, writes=[w for w in writes if w[0] >= 0x1000], calls=calls)

if __name__ == '__main__':
    r, e = random.Random(4711), Drop()
    out = [case(r, e) for _ in range(80)]
    print(len(out), 'places', sum(len(c['calls']) for c in out), file=sys.stderr)
    with gzip.GzipFile(__file__.rsplit('/', 1)[0] + '/vectors/drop.json.gz', 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())

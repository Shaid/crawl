#!/usr/bin/env python3
"""Unicorn 8086 harness for MM2 DOS's Might and Magic I character import (`1MENU2.OVL`, title menu key T).

Memory model (derived from `MM2.EXE`, see docs/mm1/mm1-vs-mm2.md "Canonical import"):
  * `MM2.EXE` is a Phoenix PLINK overlaid program. MZ header 0x800 bytes, load image = file[0x800:0x8610] (0x7E10 B).
    Image segment 0 is the resident code (CS = segment 0 for everything); 0x6BF:0 holds the overlay table and at
    0x6BF:0x19A the 12-byte call thunks `CALL FAR 077D:0344 / db ovl,0x80 / JMP FAR 0000:target`; ovl 0 = resident code.
  * Overlays are loaded at fixed paragraphs: region A at 0x7E1 (1MENU2, 2COMBAT, 2PLAY), region B at 0xC13 (the rest);
    with CS = 0 their code sits at CS:0x7E10 / CS:0xC130 and their near calls land on the thunks.
  * DGROUP = segment 0xD85 (the four MZ relocations of segment 0); its initial bytes are file[0x8630:].
  * `0x913A` (= 1MENU2.OVL + 0x132A) converts one 127-byte MM1 `ROSTER.DTA` record (argument = its DS pointer) into
    the MM2 roster record at DS:0x812C + 0x82 * rec[0x7E]; it calls only tolower / toupper (resident 0x128 / 0xE8,
    through thunks), which this harness runs for real (ovl-0 thunks are short-circuited to their target).
Vector keys are DS offsets (0..0xEFFF); the stack (SS = DS, SP = 0xFFF0) is not tracked.

usage: import_mm1.py OUT.json --n N [--seed S]        (needs unicorn; reuse tools/mm2/rules_oracle/.venv)
       import_mm1.py subset IN.json OUT.json.gz --n N
Data comes from the user's own data/mm2/dosega/ (MM2.EXE, 1MENU2.OVL); nothing retail is written."""
import gzip, json, os, random, struct, sys
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE
from unicorn.x86_const import *

HERE = os.path.dirname(os.path.abspath(__file__))
D = os.environ.get('MM2_DOS', os.path.join(HERE, '..', '..', '..', 'data', 'mm2', 'dosega'))
CS_SEG = 0x1000
CS_BASE = CS_SEG * 16
DS_SEG = CS_SEG + 0xD85
DS_BASE = DS_SEG * 16
TRACK_END = 0xF000
OVL_A = 0x7E10
CONVERT = 0x913A
SRC = 0x6052            # where the menu reads ROSTER.DTA (18 x 127 B)
ROSTER = 0x7E20         # resident MM2 roster (48 x 130 B); imports land in slots 6..23
SENT = 0xFFF0

def load():
    f = open(os.path.join(D, 'MM2.EXE'), 'rb').read()
    ov = open(os.path.join(D, '1MENU2.OVL'), 'rb').read()
    return f[0x800:0x8610], f[0x8630:], ov

class Emu:
    def __init__(self):
        self.img, self.ds, self.ov = load()
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0x10000, 0x30000)
        self.thunks = {}
        for a in range(0x6D8A, 0x77D0 - 11, 12):
            e = self.img[a:a + 12]
            if e[0] == 0x9A and e[7] == 0xEA:
                self.thunks[a] = (e[5], struct.unpack('<H', e[8:10])[0])
        uc.hook_add(UC_HOOK_CODE, self._code)

    def reset(self):
        uc = self.uc
        uc.mem_write(CS_BASE, bytes(0x10000))
        uc.mem_write(CS_BASE, self.img)
        uc.mem_write(CS_BASE + OVL_A, self.ov)
        uc.mem_write(DS_BASE, (self.ds + bytes(0x10000))[:0x10000])

    def _code(self, uc, addr, size, ud):
        ip = addr - CS_BASE
        if ip == SENT:
            uc.emu_stop(); return
        t = self.thunks.get(ip)
        if t is not None:
            if t[0] != 0: raise RuntimeError('call into overlay %d' % t[0])
            uc.reg_write(UC_X86_REG_IP, t[1])

    def run(self, src_rec, tgt_pre):
        """src_rec: 127 bytes at DS:SRC; tgt_pre: 130 bytes already in the target slot. Returns a vector."""
        uc = self.uc
        self.reset()
        uc.mem_write(DS_BASE + SRC, bytes(src_rec))
        slot = src_rec[0x7E]
        tgt = ROSTER + 0x82 * (6 + slot)
        uc.mem_write(DS_BASE + tgt, bytes(tgt_pre))
        for r, v in ((UC_X86_REG_CS, CS_SEG), (UC_X86_REG_DS, DS_SEG), (UC_X86_REG_ES, DS_SEG), (UC_X86_REG_SS, DS_SEG)):
            uc.reg_write(r, v)
        sp = 0xFFE0
        uc.mem_write(DS_BASE + sp, struct.pack('<HH', SENT, SRC))   # return address, argument
        uc.reg_write(UC_X86_REG_SP, sp)
        for r in (UC_X86_REG_AX, UC_X86_REG_BX, UC_X86_REG_CX, UC_X86_REG_DX, UC_X86_REG_SI, UC_X86_REG_DI, UC_X86_REG_BP):
            uc.reg_write(r, 0)
        init, wpre, written = {}, {}, set()
        def key(a):
            return a - DS_BASE if DS_BASE <= a < DS_BASE + TRACK_END else None
        def rd(u, acc, addr, size, value, ud):
            for a in range(addr, addr + size):
                k = key(a)
                if k is not None and k not in written and k not in init: init[k] = u.mem_read(a, 1)[0]
        def wr(u, acc, addr, size, value, ud):
            for a in range(addr, addr + size):
                k = key(a)
                if k is not None and k not in written:
                    written.add(k); wpre[k] = u.mem_read(a, 1)[0]
        h1 = uc.hook_add(UC_HOOK_MEM_READ, rd); h2 = uc.hook_add(UC_HOOK_MEM_WRITE, wr)
        try:
            uc.emu_start(CS_BASE + CONVERT, CS_BASE + SENT, count=200000)
        finally:
            uc.hook_del(h1); uc.hook_del(h2)
        if uc.reg_read(UC_X86_REG_IP) != SENT: raise RuntimeError('did not return')
        cur = lambda k: uc.mem_read(DS_BASE + k, 1)[0]
        fin = {k: cur(k) for k in sorted(written) if cur(k) != wpre[k]}
        wset = sorted(k for k in written if cur(k) == wpre[k])
        return dict(args=[slot], src=SRC, tgt=tgt, init={str(k): v for k, v in sorted(init.items())},
                    wpre={str(k): v for k, v in sorted(wpre.items())}, fin={str(k): v for k, v in fin.items()}, wset=wset)

LETTERS = b'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
def rand_record(rng):
    r = bytearray(rng.getrandbits(8) for _ in range(127))
    k = rng.random()
    for i in range(16):               # name: mostly letters/spaces/NUL, sometimes any byte
        r[i] = rng.choice(LETTERS + b'   \0') if k < 0.8 else rng.getrandbits(8)
    if k < 0.5:                        # realistic codes / ranges half the time
        r[0x10] = rng.randint(1, 2); r[0x11] = rng.randint(1, 3); r[0x12] = rng.randint(1, 3)
        r[0x13] = rng.randint(1, 5); r[0x14] = rng.randint(1, 6)
        for i in range(8): r[0x15 + 2 * i] = r[0x16 + 2 * i] = rng.randint(3, 40) if i < 7 else rng.randint(1, 30)
        r[0x25] = rng.randint(18, 60)
        for i in range(10): r[0x58 + 2 * i] = rng.randint(0, 80)
        r[0x6C] = rng.randint(0, 120)
        r[0x7D] = rng.choice([0, 0x80, 0xFF, 0x40, 0x1F, rng.getrandbits(8)])
    else:
        for o in (0x10, 0x11, 0x13, 0x14): r[o] = rng.choice([0, 1, 2, 3, 4, 5, 6, 7, 255, rng.getrandbits(8)])
        r[0x23] = rng.choice([0, 1, 6, 7, 8, 255, rng.getrandbits(8)])
    r[0x7E] = rng.randint(0, 17)
    return r

def gen(out, n, seed):
    rng = random.Random(seed); e = Emu(); V = []
    for i in range(n):
        src = rand_record(rng)
        tgt = bytes(130) if rng.random() < 0.6 else bytes(rng.getrandbits(8) for _ in range(130))
        v = e.run(src, tgt); v['args'].append(i); V.append(v)
    json.dump(V, open(out, 'w'))
    print(out, len(V))

def subset(inp, out, n):
    V = json.load(open(inp))
    # keep the first n plus every vector that exercises a rare branch (level cap with +0x7D bit 7, negative stat bonus)
    keep, seen = [], set()
    for v in V:
        src = {int(k) - v['src']: b for k, b in v['init'].items() if v['src'] <= int(k) < v['src'] + 127}
        lv = src.get(0x23, 0); cls = src.get(0x14, 0)
        sig = (min(lv, 8), src.get(0x7D, 0) >> 7 if lv >= 7 else 0, min(cls, 7))
        if sig not in seen or len(keep) < n:
            seen.add(sig); keep.append(v)
    with gzip.open(out, 'wt') as fh: json.dump(keep, fh, separators=(',', ':'))
    print(out, len(keep))

if __name__ == '__main__':
    a = sys.argv[1:]
    if a[0] == 'subset': subset(a[1], a[2], int(a[a.index('--n') + 1]))
    else: gen(a[0], int(a[a.index('--n') + 1]), int(a[a.index('--seed') + 1]) if '--seed' in a else 1)

"""The palette routines, the cross fade's blender and the animation routines of `FINALE.EXE` under Unicorn, on made-up
input, for `tools/landsoflore/finale-fade.ts` and `finale-anim.ts`; and the shared routines the closing program's pictures go through (the picture
difference routine and the two string expanders), run here on the vectors made on `MAIN.EXE`.

  <python with unicorn> tools/landsoflore/rules_oracle/finalefade.py   -> vectors/finalefade.json.gz

Vectors hold seeds and made-up numbers only. The blender's pages and table are too large to store: both sides make them
from a seed and compare a digest of the result. A run that does not end or faults gives no verdict and is counted."""
import gzip
import hashlib
import json
import random
import struct
from pathlib import Path

from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_INSN
from unicorn.x86_const import (UC_X86_INS_IN, UC_X86_INS_OUT, UC_X86_REG_AX, UC_X86_REG_CS, UC_X86_REG_DS, UC_X86_REG_DX,
                               UC_X86_REG_ES, UC_X86_REG_IP, UC_X86_REG_SP, UC_X86_REG_SS)

from finale import CD, DS, LOAD, Program

HERE = Path(__file__).resolve().parent
STACK, SENT, BUF = 0xf000, 0xfff0, 0x8000
# offsets in the load image
RATE, STEP, FADE, BLEND, WAIT = 0xe856, 0xe91e, 0xe79d, 0x8a2a, 0xe830
WSA, UNPACK = 0xe1b1, (0x118bd, 0x1199d)


class Emu:
    def __init__(self, program):
        self.program = program
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        uc.mem_write(LOAD * 16, bytes(program.image))
        self.port, self.bit, self.dac = 0, 0, 0
        uc.hook_add(UC_HOOK_INSN, self._in, None, 1, 0, UC_X86_INS_IN)
        uc.hook_add(UC_HOOK_INSN, self._out, None, 1, 0, UC_X86_INS_OUT)
        uc.hook_add(UC_HOOK_CODE, self._tick, begin=LOAD * 16 + WAIT, end=LOAD * 16 + WAIT)
        self.clock = 0

    def segment(self, at):
        """the code segment the routine at image offset `at` is written for: the one a far call in the image names
        (the blender keeps variables in it)"""
        image = self.program.image
        for i in range(0, len(image) - 4):
            if image[i] == 0x9a:
                ofs, seg = struct.unpack_from('<HH', image, i + 1)
                if seg >= LOAD and (seg - LOAD) * 16 + ofs == at:
                    return seg - LOAD
        return (at >> 4) & 0xf000

    def _in(self, uc, port, size, _):
        self.bit ^= 8                    # the retrace bit, waited for in both states
        return self.bit

    def _out(self, uc, port, size, value, _):
        if port == 0x3c9:
            self.dac += 1

    def _tick(self, *a):
        self.clock += 1
        self.put(DS * 16 + 0x255e, struct.pack('<I', self.clock))

    def put(self, a, b):
        self.uc.mem_write(a, bytes(b))

    def get(self, a, n):
        return bytes(self.uc.mem_read(a, n))

    def run(self, at, args, count=20_000_000):
        """far call of the routine at image offset `at`; `args` are the words, first argument first"""
        uc = self.uc
        frame = struct.pack(f'<{2 + len(args)}H', SENT, LOAD, *[a & 0xffff for a in args])
        sp = 0xf000 - len(frame)
        uc.mem_write(STACK * 16 + sp, frame)
        seg = LOAD + self.segment(at)
        for r, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, sp), (UC_X86_REG_DS, DS), (UC_X86_REG_ES, DS),
                     (UC_X86_REG_CS, seg), (UC_X86_REG_IP, at - (seg - LOAD) * 16)):
            uc.reg_write(r, v)
        try:
            uc.emu_start(LOAD * 16 + at, LOAD * 16 + SENT, count=count)
        except UcError:
            return None
        if uc.reg_read(UC_X86_REG_CS) != LOAD or uc.reg_read(UC_X86_REG_IP) != SENT:
            return None
        return uc.reg_read(UC_X86_REG_AX)


def palettes(rng):
    kind = rng.randrange(5)
    a = bytes(rng.randrange(64) for _ in range(768))
    if kind == 0:
        return a, a
    if kind == 1:
        return a, bytes(768)
    if kind == 2:
        return bytes(768), a
    if kind == 3:                        # close to each other
        return a, bytes(min(63, max(0, v + rng.randrange(-2, 3))) for v in a)
    return a, bytes(rng.randrange(64) for _ in range(768))


def lcg(seed, n):
    """bytes both sides can make"""
    out, x = bytearray(n), seed & 0xffffffff
    for i in range(n):
        x = (x * 1664525 + 1013904223) & 0xffffffff
        out[i] = x >> 24
    return bytes(out)


# the animation routines as the closing program uses them: opened without a buffer of their own (flag 2), so every
# difference is XOR-ed straight onto the page
OPEN, FRAME = 0x18eec, 0x19391
F_OPEN, F_READ, F_SEEK, F_CLOSE, F_FREE_MEM, F_ALLOC, F_PAGE = 0xa90c, 0xb2e3, 0xbb16, 0xafa7, 0x1138f, 0x10fe2, 0x12aaa
HEAP, PAGE_SEG, NAME = 0x4000, 0x6000, 0x8000


def made_delta(rng, size):
    """a difference stream that stays inside a picture of `size` bytes"""
    out, at = [], 0
    for _ in range(rng.randrange(1, 25)):
        kind, n = rng.randrange(6), rng.randrange(1, 40)
        if at + n > size:
            break
        if kind == 0:
            out += [0, n, rng.randrange(256)]
        elif kind == 1:
            out += [n] + [rng.choice([0, rng.randrange(256)]) for _ in range(n)]
        elif kind == 2:
            out += [0x80 + n]
        else:
            w = n if kind == 3 else 0xc000 + n if kind == 4 else 0x8000 + n
            out += [0x80, w & 255, w >> 8]
            if kind == 4:
                out.append(rng.randrange(256))
            if kind == 5:
                out += [rng.randrange(256) for _ in range(n)]
        at += n
    return bytes(out + [0x80, 0, 0])


def lcw(data):
    """the packing of literal runs only"""
    out = bytearray()
    for i in range(0, len(data), 63):
        part = data[i:i + 63]
        out.append(0x80 | len(part))
        out += part
    return bytes(out) + b'\x80'


def made_wsa(rng):
    count, w, h = rng.randrange(2, 9), rng.choice([rng.randrange(4, 120), 320]), rng.randrange(2, 40)
    first, loop = rng.random() < 0.4, rng.random() < 0.7
    flags = rng.choice([0, 2])
    deltas = [made_delta(rng, w * h) for _ in range(count + 1)]
    packed = [lcw(d) for d in deltas]
    offs, at = [], 14 + 4 * (count + 2)
    body = bytearray()
    for k in range(count + 1):
        if (k == 0 and not first) or (k == count and not loop):
            offs.append(at if k else 0)
            continue
        offs.append(at)
        body += packed[k]
        at += len(packed[k])
    offs.append(at if loop else 0)
    head = struct.pack('<7H', count, rng.randrange(0, 321 - w), rng.randrange(0, 40), w, h, max(map(len, deltas)) + 160, flags)
    return head + struct.pack(f'<{count + 2}I', *offs) + bytes(body), count


def anim_cases(program, rng):
    out, lost = [], 0
    for _ in range(120):
        e = Emu(program)
        data, count = made_wsa(rng)
        state = dict(pos=0, heap=HEAP)

        def hook(at, fn):
            def run(uc, *a):
                ssp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
                ip, cs = struct.unpack('<HH', uc.mem_read(ssp, 4))
                r = fn(struct.unpack('<8H', uc.mem_read(ssp + 4, 16))) or 0
                uc.reg_write(UC_X86_REG_AX, r & 0xffff)
                uc.reg_write(UC_X86_REG_DX, (r >> 16) & 0xffff)
                uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
                uc.reg_write(UC_X86_REG_CS, cs)
                uc.reg_write(UC_X86_REG_IP, ip)
            e.uc.hook_add(UC_HOOK_CODE, run, begin=LOAD * 16 + at, end=LOAD * 16 + at)

        def read(a):
            n = a[3] | a[4] << 16
            part = data[state['pos']:state['pos'] + n]
            e.put(a[2] * 16 + a[1], part)
            state['pos'] += len(part)
            return len(part)

        def seek(a):
            n = a[1] | a[2] << 16
            state['pos'] = n if a[3] == 0 else state['pos'] + n if a[3] == 1 else len(data) - n
            return state['pos']

        def alloc(a):
            seg = state['heap']
            state['heap'] += ((a[0] | a[1] << 16) + 31) // 16
            return seg << 16

        hook(F_OPEN, lambda a: 5)
        hook(F_READ, read)
        hook(F_SEEK, seek)
        hook(F_CLOSE, lambda a: 0)
        hook(F_FREE_MEM, lambda a: 0x200000)
        hook(F_ALLOC, alloc)
        hook(F_PAGE, lambda a: (PAGE_SEG + a[0] * 0x1000) << 16)
        e.put(NAME * 16, b'A.B\0')
        handle = e.run(OPEN, [0, NAME, 0, 0, 0, 0, 2, 0, 0])
        if handle is None or not state['heap'] > HEAP:
            lost += 1
            continue
        anim = e.uc.reg_read(UC_X86_REG_DX) << 16 | handle
        seed = rng.randrange(1, 1 << 30)
        page = lcg(seed, 64000)
        e.put(PAGE_SEG * 16, page)
        x, y = rng.randrange(0, 4), rng.randrange(0, 100)
        hx, hy = struct.unpack_from('<2H', data, 2)
        x = min(x, 320 - struct.unpack_from('<H', data, 6)[0] - hx)
        steps = []
        for _ in range(rng.randrange(3, 12)):
            n = rng.randrange(0, count)
            r = e.run(FRAME, [anim & 0xffff, anim >> 16, n, x, y, 0, 0])
            if r is None:
                lost += 1
                break
            steps.append([n, hashlib.sha1(e.get(PAGE_SEG * 16, 64000)).hexdigest()[:16]])
        else:
            out.append(dict(file=data.hex(), seed=seed, x=x, y=y, steps=steps))
    return out, lost


def main():
    program = Program(CD / 'FINALE.EXE')
    rng = random.Random('lol finale fade')
    e = Emu(program)
    ds, buf = DS * 16, BUF * 16
    rate, step, fade, blend, none = [], [], [], [], 0
    e.put(ds + 0x228e, struct.pack('<H', 3))          # the VGA path

    def current(p):
        e.put(ds + 0x1466, p)

    for _ in range(150):
        cur, to = palettes(rng)
        ticks = rng.choice([0, 1, 5, 10, 30, 120, 200, 255, rng.randrange(1, 1000)])
        current(cur)
        e.put(buf, to)
        e.put(buf + 0x1000, bytes(4))
        if e.run(RATE, [0, BUF, ticks, 0x1000, BUF, 0x1002, BUF]) is None:
            none += 1
            continue
        t, n = struct.unpack('<HH', e.get(buf + 0x1000, 4))
        rate.append(dict(cur=cur.hex(), to=to.hex(), ticks=ticks, time=t, step=n))
    for _ in range(150):
        cur, to = palettes(rng)
        delta = rng.choice([1, 2, 3, 7, 40, 63, 64, rng.randrange(1, 100)])
        current(cur)
        e.put(buf, to)
        r = e.run(STEP, [0, BUF, delta])
        if r is None:
            none += 1
            continue
        step.append(dict(cur=cur.hex(), to=to.hex(), delta=delta, changed=r, after=e.get(ds + 0x1466, 768).hex()))
    for _ in range(60):
        cur, to = palettes(rng)
        ticks = rng.choice([1, 5, 10, 30, 120, 200, rng.randrange(1, 400)])
        current(cur)
        e.put(buf, to)
        e.clock = 0
        e.put(ds + 0x255e, bytes(4))
        if e.run(FADE, [0, BUF, ticks, 0, 0]) is None:
            none += 1
            e = Emu(program)
            e.put(ds + 0x228e, struct.pack('<H', 3))
            continue
        fade.append(dict(cur=cur.hex(), to=to.hex(), ticks=ticks, took=e.clock, after=e.get(ds + 0x1466, 768).hex()))
    # the blender: two page descriptors (width, height, far pointer), a 64 KiB table, over a whole page
    SRC, DST, TABLE, OTHER = 0x4000, 0x5000, 0x6000, 0x7000
    e = Emu(program)                                 # a run cut short leaves the emulator unusable
    buf = BUF * 16
    for seed in range(1, 21):
        src, dst, table = lcg(seed, 64000), lcg(seed + 1000, 64000), lcg(seed + 2000, 65536)
        e.put(SRC * 16, src)
        e.put(DST * 16, dst)
        e.put(TABLE * 16, table)
        e.put(OTHER * 16, bytes(range(256)))
        e.put(buf, struct.pack('<4H', 320, 200, 0, SRC))
        e.put(buf + 16, struct.pack('<4H', 320, 200, 0, DST))
        args = [0, BUF, 0, 0, 16, BUF, 0, 0, 320, 200, 2, 0, OTHER, 0, TABLE]
        if e.run(BLEND, args) is None:
            none += 1
            continue
        out = e.get(DST * 16, 64000)
        assert e.get(SRC * 16, 64000) == src
        blend.append(dict(seed=seed, digest=hashlib.sha256(out).hexdigest()))

    # the shared routines, on MAIN.EXE's vectors
    e = Emu(program)
    shared = {}
    wsa = json.loads(gzip.decompress((HERE / 'vectors/wsa.json.gz').read_bytes()))
    equal = different = 0
    for v in wsa:
        before = bytes((i * v['seed']) & 255 for i in range(2048))
        e.put(buf, before)
        e.put(buf + 0x1000, bytes.fromhex(v['d']))
        if e.run(WSA, [0, BUF, 0x1000, BUF]) is None:
            none += 1
            continue
        after = e.get(buf, 2048)
        same = [[i, after[i]] for i in range(2048) if after[i] != before[i]] == v['changed']
        equal, different = equal + same, different + (not same)
    shared['wsa'] = dict(equal=equal, different=different)
    print('shared, picture differences:', shared['wsa'])
    # the expander reads its two letter tables at other places here (DS:25d6, 25e6 for MAIN's 38b0, 38c0)
    text = json.loads(gzip.decompress((HERE / 'vectors/text.json.gz').read_bytes()))['unpack']
    equal = different = 0
    for v in text:
        e.put(ds + 0x25d6, bytes.fromhex(v['firsts']))
        e.put(ds + 0x25e6, bytes.fromhex(v['seconds']))
        e.put(buf, bytes.fromhex(v['raw']) + bytes(2))
        e.put(buf + 0x800, bytes(400))
        if e.run(UNPACK[1], [0, BUF, 0x800, BUF]) is None or e.run(UNPACK[0], [0x800, BUF, 0x800, BUF]) is None:
            none += 1
            continue
        got = e.get(buf + 0x800, 400)
        same = got[:got.index(0)].hex() == v['out']
        equal, different = equal + same, different + (not same)
    shared['unpack'] = dict(equal=equal, different=different)
    print('shared, string expanding:', shared['unpack'])

    anims, lost = anim_cases(program, rng)
    print(f'animations: {len(anims)} cases, {sum(len(a["steps"]) for a in anims)} frames, {lost} without verdict')
    out = HERE / 'vectors/finalefade.json.gz'
    out.write_bytes(gzip.compress(json.dumps(dict(rate=rate, step=step, fade=fade, blend=blend, shared=shared, anims=anims), separators=(',', ':')).encode(), mtime=0))
    print(f'{len(rate)} rates, {len(step)} steps, {len(fade)} fades, {len(blend)} blends; no verdict {none}; {out.stat().st_size} bytes')


if __name__ == '__main__':
    main()

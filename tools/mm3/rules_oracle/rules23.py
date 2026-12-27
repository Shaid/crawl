"""Pass 21: the ending film `OV2+0x2BA` run whole, as the list of requests it makes.

  made    every constant the routine is written with replaced by a made-up one (in the overlay's own instructions), its
          tables and palettes overwritten, keys, dice and "still sounding" scripted. Committed.
  retail  the user's constants and tables; only a digest of the requests is kept (generated/, gitignored).

Drawing, files, sound, the printer and the libraries are stubs that note what they were asked; the film's own
helpers (+0x0, +0xCA, +0x152, +0x190) run. The frame clock at A4+0x7220 gains `step` with every request that takes
time (flip, draw, compose, print, one turn of an empty wait), as the port's caller does.
The places of the constants are read from the port (`k(0x…)` in finale.ts): one the port does not read stays the
user's, and the made-up cases then differ.
Usage: rules23.py made|retail OUT.json.gz [--n N]"""
import gzip, hashlib, json, random, re, struct, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import *
from emu import Emu, A4V, HEAP, STACK_TOP, OV_BASE

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = os.path.join(HERE, '..', 'finale.ts')
OV = OV_BASE[2]
LIB = {'gfx': HEAP + 0x20000, 'dos': HEAP + 0x22000, 'exec': HEAP + 0x24000}
MEMF, VIEW, BM, PICT = HEAP + 0x30000, HEAP + 0x31000, (HEAP + 0x32000, HEAP + 0x33000), 0x1000000

def s16(v): return v - 0x10000 if v & 0x8000 else v
def offsets():
    return sorted({int(m, 16) for m in re.findall(r'(?:\bk|spinFrame)\((?:d\.pal \? )?0x([0-9a-f]+)', open(PORT).read())}
                  | {int(m, 16) for m in re.findall(r'd\.pal \? 0x[0-9a-f]+ : 0x([0-9a-f]+)', open(PORT).read())}
                  | {int(x, 16) for m in re.findall(r'rect\(([^)]*)\)', open(PORT).read()) for x in re.findall(r'0x([0-9a-f]+)', m)}
                  | {int(x, 16) for m in re.findall(r'\[((?:0x[0-9a-f]+, )+0x[0-9a-f]+)\]\.every', open(PORT).read()) for x in re.findall(r'0x([0-9a-f]+)', m)}
                  | {int(x, 16) for m in re.findall(r'samples\((0x[0-9a-f]+)\)', open(PORT).read()) for x in [m]})

def constant(code, at):
    """the constant of the instruction at `at`, and where and how wide it is in it"""
    op = struct.unpack_from('>H', code, at)[0]
    w = lambda: struct.unpack_from('>h', code, at + 2)[0]
    l = lambda: struct.unpack_from('>i', code, at + 2)[0]
    if op & 0xf100 == 0x7000: return struct.unpack_from('>b', code, at + 1)[0], 'q'
    if op & 0xf000 == 0x5000 and op & 0xc0 != 0xc0: return ((op >> 9) & 7) or 8, 'a'
    if op in (0x4878, 0x4868): return w(), 'w'
    if op & 0xf1ff in (0x81fc, 0xc1fc): return w(), 'w'
    if op & 0xff00 in (0x0c00, 0x0600, 0x0400):
        size = (op >> 6) & 3
        return (struct.unpack_from('>b', code, at + 3)[0], 'b') if size == 0 else (w(), 'w') if size == 1 else (l(), 'l')
    if op & 0xf03f == 0x303c: return w(), 'w'
    if op & 0xf03f == 0x203c: return l(), 'l'
    if op & 0xf03f == 0x103c: return struct.unpack_from('>b', code, at + 3)[0], 'b'
    raise ValueError(f'no constant at {at:x}: {op:04x}')

def patch(code, at, v):
    kind = constant(code, at)[1]
    if kind == 'q': code[at + 1] = v & 0xff
    elif kind == 'a':
        assert 1 <= v <= 8
        code[at] = (code[at] & 0xf1) | ((v & 7) << 1)
    elif kind == 'b': code[at + 3] = v & 0xff
    elif kind == 'w': struct.pack_into('>h', code, at + 2, v)
    else: struct.pack_into('>i', code, at + 2, v)

def made_constants(rnd, at_list, succeed):
    R = rnd.randrange
    k = {}
    for at in at_list: k[at] = R(0, 40)
    def rng(places, lo, hi):
        for at in places: assert at in k, hex(at); k[at] = R(lo, hi + 1)
    # places and sizes of rectangles and pictures
    rng([at for at in at_list], -20, 320)
    # how long to wait, in frames
    rng([0x3ee, 0x582, 0x620, 0x7fe, 0x84e, 0x898, 0xeb4, 0xf08, 0x1052, 0x10b2, 0x11b2, 0x154e, 0x84], 0, 14)
    rng([0x6b2, 0x728, 0x74a, 0x900, 0x91c, 0x99e, 0x9ba, 0x9ce, 0x9ea, 0xb42, 0xb5a, 0xc5c], 0, 9)
    # how many times
    rng([0x3e4, 0x62c, 0xa52, 0xaaa, 0x132e, 0x1392, 0x1422, 0x1500, 0x1260, 0xec0], 0, 4)
    rng([0x53e, 0x974, 0xca2], 0, 7); rng([0xb80], 0, 5); rng([0x2ac], 0, 8); rng([0x762], 1, 6)
    rng([0x758], 0, 3); rng([0xe04], 0, 9); rng([0x10be], 0, 4); rng([0x116e], 0, 14); rng([0x15c8], 0, 10); rng([0x1690], 1, 4)
    rng([0x2c6], 1, 3)
    # which of the seven speeches
    rng([0x8c0, 0x910, 0x9ae, 0x9c2, 0x9de, 0xc50], 0, 6)
    # countdowns and counters with ends of their own
    rng([0x7ba], 2, 9); rng([0x80a], -1, 4); rng([0x858], 0, 3); rng([0x8a4], 0, 6)
    rng([0xb9e, 0xbf6], -1, 3); rng([0x1428], 0, 3); rng([0x148e], 0, 5)
    # divisors: the tables they index
    rng([0x168, 0x25a, 0x500, 0x54e, 0x56a, 0x596, 0x5e8, 0x7d4, 0x824, 0x86e, 0x92, 0xd9a, 0xda8, 0xdd8], 1, 12)
    rng([0x1028, 0x1084, 0x1108, 0x119c], 1, 10)
    rng([0x206, 0x232], 20, 90)
    rng([0x274], 27, 27) if False else None
    k[0x274] = 27   # the shape of the speech tables: 7 rows
    # keys: a range of bytes, and six of them that open the console
    lo = R(0x20, 0x50); hi = lo + R(1, 12)
    k[0x6be], k[0x6c4] = lo, hi
    for at in (0x8c8, 0x8d2, 0x8da, 0x8e2, 0x8ea, 0x8f2): k[at] = R(lo, hi + 1) if succeed else R(0, 200)
    k[0x708] = R(0, 100)
    if succeed: k[0x762] = 6
    # the departing picture: it must get there
    k[0xe38] = R(-20, 60); k[0xf12] = R(0, 120); k[0xf34] = R(1, 9); k[0xf38] = R(1, 9)
    for at in (0x50e, 0xacc): k[at] = R(0x20, 0x70)
    return k

class Film:
    def __init__(self):
        e = self.e = Emu()
        self.code = bytearray(e.X['ov'][2])
        uc = e.uc
        for base in LIB.values():
            uc.mem_write(base - 0x400, b'\x4e\x75' * 0x200)
        def ret(value=0):
            sp = uc.reg_read(UC_M68K_REG_A7)
            uc.reg_write(UC_M68K_REG_D0, value & 0xffffffff)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp))
            uc.reg_write(UC_M68K_REG_A7, sp + 4)
        self.ret = ret
        def stub(addr, fn):
            def hook(u, a, size, d):
                sp = u.reg_read(UC_M68K_REG_A7)
                ret(fn(sp + 4) or 0)
            uc.hook_add(UC_HOOK_CODE, hook, begin=addr, end=addr)
        R = lambda o: 0x100000 + o
        w = lambda sp, i=0: s16(e.r16(sp + 2 * i))
        note = self.note
        for o in (0x1d6, 0x9000): stub(R(o), lambda sp, o=o: None)
        def sprintf(sp):
            out, fmt = e.r32(sp), e.r32(sp + 4)
            if fmt == OV + 0x140:
                p = e.r32(sp + 8)
                table = [e.r32(e.g(-0x3732 + 4 * i)) for i in range(5)]
                self.caption = f'c{table.index(p)}' if p in table else 'o%x' % (p - OV)
        stub(R(0x13c10), sprintf)
        stub(R(0x5756), lambda sp: note('disk', w(sp), w(sp, 1)))
        def fade(sp):
            note('fade', w(sp), w(sp, 1), sum(e.r16(e.g(-0x12dc) + 2 * i) for i in range(32)))
        stub(R(0x6550), fade)
        stub(R(0x6106), lambda sp: note('screen', e.r32(sp) - OV))
        def load(sp):
            name = e.r32(sp) - OV; note('load', name); return PICT + name
        stub(R(0x5eb2), load)
        stub(R(0x6346), lambda sp: note('song', e.r32(sp) - OV))
        def text(sp):
            p = e.r32(sp)
            if p == A4V - 0x1280: note('draw', self.layers(e.g(-0x399a)))
            else:
                note('text', self.caption if p == A4V - 0x1a86 else 'p%d' % (p - 0x3000000), s16(e.r16(e.g(-0x35a2))))
            self.time()
        stub(R(0x3bc), text)
        def free(sp):
            p = e.r32(sp)
            note('free', 'last' if STACK_TOP - 0x4000 <= p < STACK_TOP else p - A4V)
        stub(R(0x81a8), free)
        def save(sp):
            bm = e.r32(sp)
            cur = s16(e.r16(e.g(-0x1b5e)))
            src = 'view' if bm == VIEW + 0xb8 else 'page' if bm == BM[cur] else 'other' if bm == BM[1 - cur] else hex(bm)
            note('save', src, w(sp, 2), w(sp, 3), w(sp, 4), w(sp, 5)); return 0x4000000
        stub(R(0x1df2), save)
        stub(R(0x1eec), lambda sp: note('restore', w(sp, 2), w(sp, 3), w(sp, 4), w(sp, 5)))
        def compose(sp):
            note('compose', w(sp, 2), w(sp, 3), w(sp, 4), w(sp, 5), self.layers(e.r32(sp))); self.time()
        stub(R(0x93f4), compose)
        def flip(sp): note('flip'); self.time()
        stub(R(0x9322), flip)
        stub(R(0x9384), lambda sp: note('copy'))
        stub(R(0x971c), lambda sp: note('sound', w(sp)))
        stub(R(0x4bb6), lambda sp: note('note', *[s16(e.r32(sp + 4 * i) & 0xffff) for i in range(5)]))
        def sample(sp):
            h = e.r32(sp)
            note('sample', h, e.r32(sp + 4), s16(e.r32(sp + 8) & 0xffff), s16(e.r32(sp + 12) & 0xffff), s16(e.r32(sp + 16) & 0xffff)); return h
        stub(R(0x4c20), sample)
        def playing(sp):
            note('playing', e.r32(sp)); v = int(self.rnd.random() < .75); self.answers.append(v); return v
        stub(R(0x4d4a), playing)
        def rand(sp):
            lo, hi = w(sp), w(sp, 1); note('rand', lo, hi)
            v = self.rnd.randrange(min(lo, hi), max(lo, hi) + 1); self.answers.append(v); return v & 0xffff
        stub(R(0x64d4), rand)
        def window(sp):
            note('window', *[w(sp, i) for i in range(8)], e.r32(sp + 16))
        stub(R(0x188a), window)
        stub(R(0x1b50), lambda sp: note('close', w(sp)))
        stub(R(0x794c), lambda sp: note('flush'))
        def key(sp):
            note('key'); v = self.key()
            # in the user's runs a key that opens the console is noted as which of the six it is, never as itself
            v, tag = v if isinstance(v, tuple) else (v, v)
            self.answers.append(tag); return v & 0xff
        stub(R(0x6ad4), key)
        def speech(sp):
            p = e.r32(sp)
            if p == e.r32(e.g(-0x35c2)):
                k = self.slot; self.slot += 1
                note('loadSample', e.r8(p + 1), k); return 0x20000 + k
            note('loadSample', 'o%x' % (p - OV), -1); return 0x20000 + 0xff
        stub(R(0x5f8e), speech)
        def page(sp):
            p = e.r32(sp); note('loadText', e.r8(p + 4))
            k = self.pages; self.pages += 1; return 0x3000000 + k
        stub(R(0x5c3a), page)
        # the libraries
        def lib(name, lvo, fn):
            stub(LIB[name] - lvo, lambda sp: fn())
        lib('gfx', 0xe4, lambda: None)
        lib('gfx', 0x156, lambda: note('pen', s16(uc.reg_read(UC_M68K_REG_D0) & 0xffff)))
        lib('gfx', 0x132, lambda: note('fill', *[s16(uc.reg_read(r) & 0xffff) for r in (UC_M68K_REG_D0, UC_M68K_REG_D1, UC_M68K_REG_D2, UC_M68K_REG_D3)]))
        lib('dos', 0xc6, lambda: note('delay', s16(uc.reg_read(UC_M68K_REG_D1) & 0xffff)))
        lib('exec', 0xc6, lambda: MEMF)
        for lvo in (0xa8, 0xae, 0xd2): lib('exec', lvo, lambda: None)
        # the two places where the program only waits
        def idle(u, a, size, d): note('idle'); self.time()
        uc.hook_add(UC_HOOK_CODE, idle, begin=OV + 0x1558, end=OV + 0x1558)

    def note(self, *what):
        self.events.append(list(what))
        if len(self.events) > 60000: raise RuntimeError('too long')
    def time(self):
        self.e.w32(self.e.g(0x7220), (self.e.r32(self.e.g(0x7220)) + self.step) & 0xffffffff)
    def layers(self, at):
        e, out = self.e, []
        while e.r16(at) & 0x8000 and len(out) < 8:
            p = e.r32(at + 2)
            if not p: break
            out.append([p - PICT, s16(e.r16(at + 6)), s16(e.r16(at + 8)), e.r16(at + 10), e.r16(at + 12)])
            at += 14
        return out

    def run(self, rnd, score, step, pal, keys, code, tables):
        e, uc = self.e, self.e.uc
        e.reset(); uc.ctl_flush_tb()
        uc.mem_write(OV, bytes(code))
        uc.mem_write(STACK_TOP - 0x4000, bytes(0x4000))
        self.rnd, self.events, self.answers, self.step, self.slot, self.pages, self.caption, self.key = rnd, [], [], step, 0, 0, '', keys
        e.w32(e.g(-0x1b7c), LIB['gfx']); e.w32(e.g(-0x1a94), LIB['dos']); e.w32(e.g(-0x1cc0), LIB['exec'])
        e.w32(e.g(-0x1a90), VIEW); e.w32(e.g(-0x1cc8), 0); e.w32(e.g(-0x1b5c), BM[0]); e.w32(e.g(-0x1b58), BM[1]); e.w16(e.g(-0x1b5e), 0)
        uc.mem_write(LIB['gfx'] + 0xce, bytes([0, 4 if pal else 1]))
        e.w16(e.g(-0x35ba), 0); e.w16(e.g(-0x35a2), 0)
        for disp, data in tables.items(): uc.mem_write(e.g(disp), data)
        # seven speeches, also when a made-up count loads fewer
        for k in range(7): e.w32(e.g(0x31ba + 4 * k), 0x20000 + k)
        ret = e.call(OV + 0x2ba, [(score, 4)], max_insn=60_000_000)
        return ret & 0xffff

def tables_of(rnd, made):
    """made-up tables, as bytes to lay over the DATA hunk, and what the port is given"""
    R = rnd.randrange
    words = lambda xs: b''.join(struct.pack('>H', x & 0xffff) for x in xs)
    longs = lambda xs: b''.join(struct.pack('>I', x & 0xffffffff) for x in xs)
    t = {
        'list': [dict(picture=0, x=R(-9, 320), y=R(-9, 200), flags=R(4) * 256, frame=R(9)) for _ in range(3)],
        'mouthTime': [rnd.choice((0, 0, 1, 2, 5, 9, 14, 30)) for _ in range(189)], 'mouth': [R(256) for _ in range(189)],
        'sampleLength': [R(1, 90000) for _ in range(7)], 'powers': [R(500, 5000) for _ in range(10)],
        'spin': [R(0, 40) for _ in range(10)], 'dropY': [R(-30, 200) for _ in range(14)], 'dropX': [R(-30, 320) for _ in range(14)],
        'goneX': [R(0, 320) for _ in range(5)], 'goneY': [R(0, 200) for _ in range(5)], 'goneFlags': [R(4) * 256 for _ in range(5)],
        'palettes': [[R(0x1000) for _ in range(32)] for _ in range(5)],
    }
    # the two tables of places are thirteen words apart and read for fourteen: each ends on the next one's first word
    t['dropY'][13] = t['spin'][0]; t['dropX'][13] = t['dropY'][0]
    b = {}
    b[-0x399a] = b''.join(b'\xff\xff' + longs([0]) + words([l['x'], l['y'], l['flags'], l['frame']]) for l in t['list']) + b'\xff\xff' + bytes(12)
    b[-0x396a] = words(t['mouthTime']); b[-0x37f0] = bytes(t['mouth']); b[-0x35de] = longs(t['sampleLength']); b[-0x3a2e] = longs(t['powers'])
    for disp, name in ((-0x39d2, 'spin'), (-0x39ec, 'dropY'), (-0x3a06, 'dropX'), (-0x39be, 'goneX'), (-0x39b2, 'goneY'), (-0x39a6, 'goneFlags')):
        b[disp] = words(t[name])
    for p in range(5): b[-0x371e + 0x40 * p] = words(t['palettes'][p])
    b[-0x3732] = longs([0x73000000 + i for i in range(5)])
    return b, t

def key_source(rnd, lo, hi, wanted, answers):
    """mostly the six that open the console when the case is to get through, else anything"""
    state = {'i': 0}
    def key():
        r = rnd.random()
        if r < .3: return 0
        if r < .4:
            v = rnd.randrange(1, 256)
            # a stray key: inside the range it would count as a press
            if not (wanted and lo <= (v ^ 0x80) - 0x80 <= hi): return v
            return 0
        if wanted:
            v = wanted[state['i'] % 6]; state['i'] += 1
            if answers == 'tag': return v, -((state['i'] - 1) % 6) - 1
        else:
            v = rnd.randrange(lo, hi + 1)
        return v
    return key

def cases(mode, n):
    F = Film()
    at_list = offsets()
    for at in at_list: constant(F.code, at)
    out, failed = [], []
    rnd = random.Random(23 if mode == 'made' else 231)
    case = 0
    while len(out) < n:
        case += 1
        seed = rnd.getrandbits(32); r = random.Random(seed)
        succeed = r.random() < .7
        code = bytearray(F.e.X['ov'][2])
        step = r.randrange(1, 8) if mode == 'made' else r.randrange(2, 12)
        pal = r.random() < .8
        score = r.randrange(0, 9000) if mode == 'made' else r.randrange(0, 2 ** 31)
        if mode == 'made':
            k = made_constants(r, at_list, succeed)
            for at, v in k.items(): patch(code, at, v)
            # as the instructions now hold them: a short one keeps only a byte
            k = {at: constant(code, at)[0] for at in k}
            tables, t = tables_of(r, True)
        else:
            k = {at: constant(code, at)[0] for at in at_list}
            tables, t = {}, None
        lo, hi = k[0x6be], k[0x6c4]
        wanted = [k[a] for a in (0x8c8, 0x8d2, 0x8da, 0x8e2, 0x8ea, 0x8f2)] if succeed else None
        if wanted and any(v < lo or v > hi for v in wanted): wanted = None
        try:
            ret = F.run(r, score, step, pal, key_source(r, lo, hi, wanted, 'tag' if mode == 'retail' else None), code, tables)
        except Exception as x:
            failed.append(str(x)[:100]); assert len(failed) < 25, failed[:5]; continue
        trace = json.dumps(F.events, separators=(',', ':'))
        # for the user's numbers only the digest of the requests is kept
        row = {'score': score, 'step': step, 'pal': pal, 'ret': ret, 'n': len(F.events), 'digest': hashlib.sha1(trace.encode()).hexdigest()[:20], 'answers': F.answers}
        if mode == 'made':
            row['k'] = {str(a): v for a, v in k.items()}; row['tables'] = t
            # a few in full, so that a difference can be read
            if len(out) < 3 and len(F.events) < 2500: row['trace'] = F.events
        # the user's traces only on request, into the gitignored build/, to read a difference
        elif os.environ.get('MM3_FILM_DUMP'):
            with open(os.path.join(os.environ['MM3_FILM_DUMP'], f'trace{len(out)}.json'), 'w') as f: f.write(trace)
        out.append(row)
    print(mode, len(out), 'no verdict', len(failed), sorted(set(failed))[:5])
    print('requests', sum(r['n'] for r in out), 'returned 1:', sum(r['ret'] for r in out), 'places', len(at_list))
    return out

def main():
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 40
    mode, out = sys.argv[1], sys.argv[2]
    data = json.dumps(cases(mode, n), separators=(',', ':'))
    with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(data.encode())

if __name__ == '__main__': main()

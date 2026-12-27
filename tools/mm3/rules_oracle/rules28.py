"""Pass 26: the program's windows. `session` opens a window with `R+0x188A` (frame and printer run by it) and prints
into it again with `R+0x3BC`, every code of the printer in the made-up texts; `frame` runs the frame routine
`R+0x15FC` whole with the tile painter stubbed; `tiles` runs the tile painter `R+0x1436` with our blitter model.
The graphics library is stubbed, every request recorded.   rules28.py OUT.json.gz [--n N]"""
import base64, gzip, hashlib, json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import (UC_M68K_REG_A0, UC_M68K_REG_A1, UC_M68K_REG_A7, UC_M68K_REG_D0, UC_M68K_REG_D1, UC_M68K_REG_D2,
                               UC_M68K_REG_D3, UC_M68K_REG_PC)
from emu import Emu, CODE_BASE

RP, RP2, GFX, FONT, TEXT, LIST = 0x820000, 0x820100, 0x830000, 0x821000, 0x823000, 0x826000
W = -0x1cb4

class Windows:
    def __init__(self):
        self.e = e = Emu()
        uc = self.uc = e.uc
        uc.mem_map(0x820000, 0x20000)
        uc.mem_map(0xDFF000, 0x1000)
        self.st = st = {}
        def reg(r): return uc.reg_read(r)
        def s16(v): return v - 0x10000 if v & 0x8000 else v
        self.s16 = s16
        def string(): return bytes(uc.mem_read(reg(UC_M68K_REG_A0), reg(UC_M68K_REG_D0) & 0xffff)).decode('latin-1')
        def width(s): return sum(st['widths'][(ord(c) - 32) % 96] for c in s)
        def length(e2, sp): return width(string())
        def draw(e2, sp):
            s, rp = string(), reg(UC_M68K_REG_A1)
            x, y = s16(e.r16(rp + 0x24)), s16(e.r16(rp + 0x26))
            if s: st['ops'].append(['text', x, y, st['font'], e.r8(rp + 0x19), s])
            e.w16(rp + 0x24, x + width(s))
        def move(e2, sp):
            rp = reg(UC_M68K_REG_A1); e.w16(rp + 0x24, reg(UC_M68K_REG_D0) & 0xffff); e.w16(rp + 0x26, reg(UC_M68K_REG_D1) & 0xffff)
        def setfont(e2, sp):
            rp, f = reg(UC_M68K_REG_A1), 1 if reg(UC_M68K_REG_A0) == FONT else 2
            if rp != RP: return
            st['font'] = f; h, b = st['fonts'][f]; e.w16(rp + 0x3a, h); e.w16(rp + 0x3e, b)
        def apen(e2, sp): e.w8(reg(UC_M68K_REG_A1) + 0x19, reg(UC_M68K_REG_D0) & 0xff)
        def keep(e2, sp): return reg(UC_M68K_REG_D0)
        def fill(e2, sp):
            rp = reg(UC_M68K_REG_A1)
            op = ['fill', *[s16(reg(r) & 0xffff) for r in (UC_M68K_REG_D0, UC_M68K_REG_D1, UC_M68K_REG_D2, UC_M68K_REG_D3)], e.r8(rp + 0x19)]
            p = e.r32(rp + 8)
            if p: op.append(st['patterns'].index(p) + 1 if p in st['patterns'] else 0)
            st['ops'].append(op)
        for lvo, name, fn in ((-0x36, 'length', length), (-0x3c, 'text', draw), (-0xf0, 'move', move), (-0x42, 'setfont', setfont),
                              (-0x156, 'apen', apen), (-0x15c, 'bpen', keep), (-0x162, 'drmd', keep), (-0x132, 'fill', fill),
                              (-0xe4, 'wait', keep), (-0x1c8, 'own', keep), (-0x1ce, 'disown', keep)):
            e.stub(GFX + lvo, name, fn=fn, nargs=0, quiet=True)
        # presenting, the saved background and the sound flag are not part of the picture
        for at in (0x9322, 0x9384, 0x1df2, 0x6346):
            e.stub(CODE_BASE + at, 'r%x' % at, fn=lambda e2, sp: 0, nargs=0, quiet=True)
        self.stub_frame = True
        def hook(u, a, size, d):
            if not self.stub_frame: return
            sp = reg(UC_M68K_REG_A7)
            st['ops'].append(['frame', *[s16(e.r16(sp + 4 + 2 * i)) for i in range(4)]])
            e.w8(RP + 0x19, 17)
            uc.reg_write(UC_M68K_REG_PC, e.r32(sp)); uc.reg_write(UC_M68K_REG_A7, sp + 4)
        uc.hook_add(UC_HOOK_CODE, hook, begin=CODE_BASE + 0x15fc, end=CODE_BASE + 0x15fc)
        # the draw list's painter: where each cell goes is taken where the program stores it
        def cell(u, a, size, d):
            st['cells'].append([s16(reg(UC_M68K_REG_D1) & 0xffff), s16(reg(UC_M68K_REG_D2) & 0xffff)])
        uc.hook_add(UC_HOOK_CODE, cell, begin=CODE_BASE + 0x242a, end=CODE_BASE + 0x242a)
        e.stub(CODE_BASE + 0x24de, 'paint', fn=lambda e2, sp: 0, nargs=0, quiet=True)

    def setup(self, widths, fonts, tight, region):
        e, uc = self.e, self.uc
        e.reset(); uc.ctl_flush_tb()
        self.st.update(widths=widths, fonts={1: fonts[0], 2: fonts[1]}, ops=[], cells=[], font=1)
        for d in (-0x33b2, -0x350e, -0x359e): e.w16(e.g(d), 0)
        e.w16(e.g(-0x35a2), 1 if tight else 0)
        for d, v in ((-0x1b80, RP), (-0x1b78, RP), (-0x1b74, RP2), (-0x1b7c, GFX), (-0x1b70, FONT), (-0x1b6c, FONT + 0x100),
                     (-0x1a98, 1)): e.w32(e.g(d), v)
        uc.mem_write(RP, bytes(0x80)); uc.mem_write(RP2, bytes(0x80))
        e.w16(RP + 0x3a, fonts[0][0]); e.w16(RP + 0x3e, fonts[0][1])
        for i, d in enumerate((-0x7716, -0x770e, -0x76fe, -0x7706)): e.w16(e.g(d), region[i])
        # a pattern is known to the recorder by where the program points
        self.st['patterns'] = [e.g(d) for d in (-0x76f6, -0x76ee, -0x76e6)]

    def window(self, i):
        e, base = self.e, self.e.g(W) + 0x2c * i
        s = lambda o: self.s16(e.r16(base + o))
        return {'rect': [s(0), s(2), s(4), s(6)], 'mode': s(0x20), 'margin': s(0x22), 'ty': s(0x24), 'tx': s(0x26),
                'font': 1 if e.r32(base + 0x14) == FONT else 2}

def items(rnd):
    return [[rnd.randrange(0, 200), rnd.randrange(0, 100), rnd.randrange(1, 9)] for _ in range(rnd.randrange(0, 4))]

def put_list(uc, cells):
    body = b'\xff\xff' + struct.pack('>I', 0x600000)
    for x, y, f in cells: body += struct.pack('>HHHH', x, y, 0, f)
    uc.mem_write(LIST, body + b'\xff\xff' + bytes(4))

WORDS = 'abcdefghijklmnopqrstuvwxyzABC.,:-%'

def made_text(rnd, rich):
    parts = []
    def word(): return ''.join(rnd.choice(WORDS) for _ in range(rnd.randrange(1, 9)))
    if rnd.random() < .35: parts.append('\r')
    for _ in range(rnd.randrange(1, rich)):
        k = rnd.random()
        if k < .03: parts.append('\n')
        elif k < .045: parts.append('\r')
        elif k < .11: parts.append('\x03' + rnd.choice(('c', 'c', 'l', 'r\t%03d' % rnd.randrange(80, 130), 'r\t%03d' % rnd.randrange(60, 150), 'b', 'd', 'k', 'q', 'f', 'z', 'm%d' % rnd.randrange(0, 5))))
        elif k < .15: parts.append('\x0c' + rnd.choice(('d', '%02d' % rnd.randrange(0, 31))))
        elif k < .18: parts.append(rnd.choice(('\x01', '\x02')))
        elif k < .23: parts.append('\t%03d' % rnd.choice((0, rnd.randrange(0, 90), rnd.randrange(0, 320))))
        elif k < .28: parts.append('\x0b%03d' % rnd.choice((0, rnd.randrange(0, 60), rnd.randrange(0, 200))))
        elif k < .31: parts.append('\x04%03d' % rnd.randrange(0, 100))
        elif k < .34: parts.append('\x08' + rnd.choice((' ', 'a', 'W', '-')))
        elif k < .36: parts.append('\x05%8x' % LIST)
        elif k < .37: parts.append(rnd.choice(('\x06', '\x07', '\x0e')))
        parts.append(word())
        parts.append(rnd.choice((' ', ' ', ' ', '  ', '', '\n' if rnd.random() < .3 else ' ')))
    return ''.join(parts)

def sessions(o, n):
    rnd, cases, failed = random.Random(28), [], 0
    e, uc = o.e, o.uc
    for k in range(n):
        fixed = rnd.choice((0, 0, 4, 8))
        widths = [fixed or rnd.randrange(2, 10) for _ in range(96)]
        fonts = [[9, rnd.choice((6, 7))], [8, 6]]
        tight = rnd.random() < .3
        region = [rnd.choice((0, 0, 8)), rnd.choice((0, 0, 4)), rnd.randrange(150, 230), rnd.randrange(80, 150)]
        o.setup(widths, fonts, tight, region)
        cells = items(rnd); put_list(uc, cells)
        x, y, w, h = rnd.randrange(0, 90), rnd.randrange(0, 60), rnd.randrange(100, 230), rnd.randrange(30, 140)
        pen, style, frame = rnd.choice((0, 1, rnd.randrange(1, 31))), rnd.choice((4, 4, 4, -4, -3, -2)), rnd.choice((0x18, 0x18, 0xffff))
        below = rnd.choice((0, 0, 0, 1))
        e.w16(e.g(-0x33b4), below)
        texts = [made_text(rnd, 40)] + [made_text(rnd, 25) for _ in range(rnd.choice((0, 0, 1, 2)))]
        states, out = [], []
        try:
            uc.mem_write(TEXT, texts[0].encode('latin-1') + b'\0')
            args = [x, y, w, h, pen, 0x96, style & 0xffff, frame]
            e.call(CODE_BASE + 0x188a, args + [(TEXT, 4)], max_insn=600_000)
            index = e.r16(e.g(-0x33b4))
            def take():
                out.append(o.st['ops']); states.append({**o.window(index), 'cells': o.st['cells']})
                o.st['ops'], o.st['cells'] = [], []
            take()
            for t in texts[1:]:
                uc.mem_write(TEXT, t.encode('latin-1') + b'\0')
                e.call(CODE_BASE + 0x3bc, ((TEXT, 4),), max_insn=600_000)
                take()
        except Exception as x_:
            failed += 1
            if os.environ.get('WHY'): print(str(x_)[:80], repr([t[:400] for t in texts][len(out)] if len(out)<len(texts) else ''), file=sys.stderr)
            continue
        cases.append({'win': [x, y, w, h, pen, style, frame != 0xffff], 'index': index, 'widths': widths, 'fonts': fonts, 'tight': tight,
                      'region': region, 'list': cells, 'texts': texts, 'ops': out, 'states': states})
    print('sessions', len(cases), 'no verdict', failed, 'prints', sum(len(c['texts']) for c in cases), 'requests', sum(len(x) for c in cases for x in c['ops']))
    return cases

def frames(o, n):
    """`R+0x15FC` whole: the tile painter stubbed, the fill recorded"""
    rnd, out = random.Random(29), []
    e, uc = o.e, o.uc
    o.stub_frame = False
    def tile(e2, sp):
        o.st['ops'].append(['tile', e.r16(sp + 6), o.s16(e.r16(sp + 10)), o.s16(e.r16(sp + 14))])
    e.stub(CODE_BASE + 0x1436, 'tile', fn=tile, nargs=0, quiet=True)
    for _ in range(n):
        o.setup([8] * 96, [[9, 6], [8, 6]], False, [0, 0, 0, 0])
        a = [rnd.randrange(0, 100), rnd.randrange(0, 60), rnd.randrange(17, 321), rnd.randrange(17, 201)]
        e.call(CODE_BASE + 0x15fc, a, max_insn=600_000)
        out.append({'win': a, 'ops': o.st['ops']})
    print('frames', len(out), 'requests', sum(len(c['ops']) for c in out))
    return out

def tiles(n):
    """`R+0x1436` by pixels on made-up tiles, with paint.py's blitter model"""
    from paint import Painter, CHIP, SCREEN, BITMAP
    p = Painter()
    e, rnd, out = p.e, random.Random(30), []
    sheet_at = CHIP + 0x50000
    sheet = bytearray()
    for _ in range(4):
        planes = [bytes(rnd.getrandbits(8) for _ in range(16)) for _ in range(6)]
        sheet += b''.join(planes)
    for _ in range(n):
        e.reset(); e.uc.ctl_flush_tb()
        fill = rnd.choice((0, 0, 9, 31))
        p.clear(fill)
        e.uc.mem_write(sheet_at, bytes(sheet))
        frame, x, y = rnd.randrange(4), rnd.randrange(0, 300), rnd.randrange(0, 190)
        e.call(CODE_BASE + 0x1436, ((sheet_at, 4), (frame, 4), (x, 4), (y, 4), (BITMAP, 4)), max_insn=2_000_000)
        out.append({'frame': frame, 'x': x, 'y': y, 'fill': fill, 'sha': hashlib.sha1(p.screen()).hexdigest()[:16]})
    print('tiles', len(out))
    return {'sheet': base64.b64encode(bytes(sheet)).decode(), 'cases': out}

def main():
    out, n = sys.argv[1], int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 500
    o = Windows()
    data = {'sessions': sessions(o, n), 'frames': frames(Windows(), max(20, n // 4)), 'tiles': tiles(max(20, n // 5))}
    with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(json.dumps(data, separators=(',', ':')).encode())

if __name__ == '__main__': main()

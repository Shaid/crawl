"""Pass 23: the window printer `R+0x3BC` run whole on made-up text, made-up letter widths and windows; the graphics
library is stubbed and every `Text` call recorded with its place, font and pen.   rules26.py OUT.json.gz [--n N]"""
import gzip, json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_A0, UC_M68K_REG_A1, UC_M68K_REG_D0, UC_M68K_REG_D1
from emu import Emu, CODE_BASE

RP, RP2, GFX, FONT, TEXT = 0x820000, 0x820100, 0x830000, 0x821000, 0x823000

def main():
    out, n = sys.argv[1], int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 600
    e, rnd, cases = Emu(), random.Random(26), []
    uc = e.uc
    uc.mem_map(0x820000, 0x20000)
    st = {}
    def reg(r): return uc.reg_read(r)
    def string(): return bytes(uc.mem_read(reg(UC_M68K_REG_A0), reg(UC_M68K_REG_D0) & 0xffff)).decode('latin-1')
    def width(s): return sum(st['widths'][ord(c) - 32] for c in s)
    def length(e2, sp): return width(string())
    def draw(e2, sp):
        s, rp = string(), reg(UC_M68K_REG_A1)
        if s: st['runs'].append([e.r16(rp + 0x24), e.r16(rp + 0x26), st['font'], e.r8(rp + 0x19), s])     # a call with no letters draws nothing
        e.w16(rp + 0x24, e.r16(rp + 0x24) + width(s))
    def move(e2, sp):
        rp = reg(UC_M68K_REG_A1); e.w16(rp + 0x24, reg(UC_M68K_REG_D0) & 0xffff); e.w16(rp + 0x26, reg(UC_M68K_REG_D1) & 0xffff)
    def setfont(e2, sp):
        rp, f = reg(UC_M68K_REG_A1), 1 if reg(UC_M68K_REG_A0) == FONT else 2
        if rp != RP: return
        st['font'] = f; h, b = st['fonts'][f]; e.w16(rp + 0x3a, h); e.w16(rp + 0x3e, b)
    def pen(e2, sp): e.w8(reg(UC_M68K_REG_A1) + 0x19, reg(UC_M68K_REG_D0) & 0xff)
    def keep(e2, sp): return reg(UC_M68K_REG_D0)
    for lvo, name, fn in ((-0x36, 'length', length), (-0x3c, 'text', draw), (-0xf0, 'move', move), (-0x42, 'setfont', setfont), (-0x156, 'apen', pen),
                          (-0x15c, 'bpen', keep), (-0x162, 'drmd', keep), (-0xe4, 'x1', keep), (-0x1c8, 'x2', keep), (-0x1ce, 'x3', keep), (-0x132, 'fill', keep)):
        e.stub(GFX + lvo, name, fn=fn, nargs=0, quiet=True)

    def made_text():
        parts = []
        if rnd.random() < .4: parts.append('\r')
        if rnd.random() < .5: parts.append(rnd.choice(('\x01', '\x02')))
        for _ in range(rnd.randrange(1, 70)):
            k = rnd.random()
            if k < .03: parts.append('\n')
            elif k < .04: parts.append('\r')
            elif k < .06: parts.append(rnd.choice(('\x03c', '\x03l')))
            elif k < .09: parts.append(rnd.choice(('\x0cd', '\x0c%02d' % rnd.randrange(2, 31))))
            elif k < .10: parts.append(rnd.choice(('\x01', '\x02')))
            parts.append(''.join(rnd.choice('abcdefghijklmnopqrstuvwxyzABC.,') for _ in range(rnd.randrange(1, 11))))
            parts.append(rnd.choice((' ', ' ', ' ', ' ', '  ', '', '\n' if rnd.random() < .3 else ' ')))
        return ''.join(parts)

    for i in range(n):
        e.reset()
        fixed = rnd.choice((0, 0, 4, 8))
        st.update(widths=[fixed or rnd.randrange(2, 10) for _ in range(96)], runs=[], font=0,
                  fonts={1: (9, rnd.choice((6, 7))), 2: (8, 6)})
        x, y, w, h = rnd.randrange(1, 90), rnd.randrange(0, 40), rnd.randrange(110, 220), rnd.randrange(30, 150)
        fpen, start, tight, text = rnd.randrange(1, 31), rnd.choice((1, 2)), rnd.random() < .4, made_text()
        uc.mem_write(TEXT, text.encode('latin-1') + b'\0')
        base = e.g(-0x1cb4) + 0x2c
        for off, v in ((0, x), (2, y), (4, w), (6, h), (0x20, 0), (0x22, x + 8), (0x24, y + 8 + st['fonts'][start][1]), (0x26, x + 8), (0x28, 0), (0x2a, 0xfffc)):
            e.w16(base + off, v)
        e.w32(base + 0x14, FONT if start == 1 else FONT + 0x100); e.w32(base + 0x18, fpen); e.w32(base + 0x1c, 17)
        e.w16(e.g(-0x33b4), 1); e.w16(e.g(-0x33b2), 1); e.w16(e.g(-0x350e), 0); e.w16(e.g(-0x359e), 0); e.w16(e.g(-0x35a2), 1 if tight else 0)
        for d, v in ((-0x1b80, RP), (-0x1b78, RP), (-0x1b74, RP2), (-0x1b7c, GFX), (-0x1b70, FONT), (-0x1b6c, FONT + 0x100)): e.w32(e.g(d), v)
        uc.mem_write(RP, bytes(0x80)); uc.mem_write(RP2, bytes(0x80))
        try: e.call(CODE_BASE + 0x3bc, ((TEXT, 4),), max_insn=400_000)
        except Exception as x_: continue
        cases.append({'text': text, 'win': [x, y, w, h, fpen], 'widths': st['widths'], 'fonts': [list(st['fonts'][1]), list(st['fonts'][2])], 'start': start, 'tight': tight, 'runs': st['runs']})
    with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(json.dumps(cases, separators=(',', ':')).encode())
    print('printer', len(cases), 'of', n, 'runs', sum(len(c['runs']) for c in cases))

if __name__ == '__main__': main()

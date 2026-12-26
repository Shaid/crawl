"""Pass 16: the offer of a spell from a square (OV4+0xC382). The school lists, classes and the player's answers are made
up; drawing, sound and formatting are stubbed. Usage: rules16.py OUT.json.gz [--n N]"""
import gzip, json, random, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from unicorn.m68k_const import UC_M68K_REG_D0
from emu import Emu, A4V

CHARS, SIZE, SCHOOL = -0xc78, 0x130, -0x427c

def jt(e, d): return e.r32(e.g(d) + 2)

def main():
    rnd = random.Random(16)
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 600
    e = Emu(); e.script = {}
    def ask(e2, sp):
        kind = e2.r16(sp)
        e2.asked.append(['yesno', kind] if kind == 0 else ['wait', 0])
        return e2.script['yes'] if kind == 0 else 0
    def pick(e2, sp):
        e2.asked.append(['pick', 0])
        return (e2.script['picks'].pop(0) if e2.script['picks'] else -1) & 0xffff
    e.stub(e.ov(4, 0x13c2e), 'ask', fn=ask, nargs=1)
    e.stub(e.ov(4, 0xc222), 'pick', fn=pick, nargs=0)
    import re, subprocess
    # the drawing and sound helpers, by the slots the listing calls them through
    for name, at in (('window', 0x188a), ('cue', 0x1b50), ('a', 0xbfda), ('b', 0xbe2a), ('c', 0xc038), ('sprintf', 0x13c10)):
        e.stub(at + 0x100000, name, nargs=0, quiet=True)
    out = []
    while len(out) < n:
        e.reset(); e.uc.ctl_flush_tb()
        count = rnd.randrange(1, 9)
        e.w8(e.g(-0x1672), count)
        spell = rnd.randrange(1, 80)
        school = [[rnd.randrange(80) for _ in range(36)] for _ in range(3)]
        for s in school:
            if rnd.random() < .7: s[rnd.randrange(36)] = spell
        for i in range(108): e.w8(e.g(SCHOOL) + i, school[i // 36][i % 36])
        classes = [rnd.randrange(10) for _ in range(8)]
        for i in range(8):
            for off in range(0x53, 0x53 + 36): e.w8(e.g(CHARS) + i * SIZE + off, 0)
            e.w8(e.g(CHARS) + i * SIZE + 0x13, classes[i])
        e.script = {'yes': rnd.choice((0, 1, 1, 1)), 'picks': [rnd.choice((-1, rnd.randrange(count), rnd.randrange(count))) for _ in range(4)]}
        given = list(e.script['picks'])
        e.asked = []
        r = e.call(e.ov(4, 0xc382), ((spell, 2),))
        marks = [[i, k] for i in range(8) for k in range(36) if e.r8(e.g(CHARS) + i * SIZE + 0x53 + k)]
        out.append({'count': count, 'spell': spell, 'school': school, 'classes': classes, 'yes': e.script['yes'], 'picks': given,
                    'ret': e.uc.reg_read(UC_M68K_REG_D0) & 0xffff, 'marks': marks, 'asked': [a for a in e.asked]})
    with gzip.GzipFile(sys.argv[1], 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('learn', len(out), 'learned', sum(1 for v in out if v['ret']))

main()

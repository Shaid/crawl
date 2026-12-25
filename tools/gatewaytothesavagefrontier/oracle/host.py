"""The commands that reach outside the script machine, and the order scripts run
in: the game's own handlers on synthetic values, every screen, file and input
routine a stub. Writes vectors/host.json (synthetic values only).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/host.py
"""
import json
import sys
from pathlib import Path

from unicorn.m68k_const import UC_M68K_REG_A4, UC_M68K_REG_A7

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, STACK_TOP  # noqa: E402
from script_mem import ADDR, REC, Mem  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/host.json'
PC0 = 0x8100
BUF = SYN + 0x20000


def byte(v):
    return [0, v & 0xFF]


def stub_at(g, target, name, args='', ret=0):
    """one stub per routine: the memory model already stubs a few"""
    if target in g.stubs:
        g.uc.hook_del(g.stubs.pop(target))
    g.stub_at(target, name, args, ret)


def site(g, at):
    """the routine the `jsr d16(a4)` at this address calls"""
    assert g.r16(at) == 0x4EAC, hex(at)
    return g.jt(0x10000 - g.r16(at + 2))


def script(M, code):
    g = M.m
    g.w(ADDR['ecl'] + (PC0 - 0x8000), bytes(code))
    g.w16(g.a4 - 0xF6E, PC0)
    g.w8(g.a4 - 0xDE0, code[0])


def word(M, a):
    return M.m.r16(ADDR['words4B' if a < 0x7000 else 'words7C'] + (a - (0x4B00 if a < 0x7000 else 0x7C00)) * 2)


def set_word(M, a, v):
    M.m.w16(ADDR['words4B' if a < 0x7000 else 'words7C'] + (a - (0x4B00 if a < 0x7000 else 0x7C00)) * 2, v)


def run(M, addr, *args):
    return M.m.call(addr, *args, count=2000000)


def loads():
    M = Mem()
    g = M.m
    for target_at, name, args in ((0x2D46C, 'walls', 'bb'), (0x2D40C, 'map', 'b'), (0x2D4FC, 'a', ''),
                                  (0x2D504, 'b', ''), (0x2D508, 'c', '')):
        stub_at(g, site(g, target_at), name, args)
    out = []
    values = [0, 1, 5, 14, 15, 36, 0x7E, 0x7F, 0x80, 0xFF]
    n = 0
    for op in (0x21, 0x37):
        for i in range(120):
            a = [values[(i * 7 + k * 3 + i // 10 * k) % len(values)] for k in range(3)]
            w1, w2 = (i % 3 != 0) * (i % 5), (i % 4 != 0) * 2
            M.reset()
            set_word(M, 0x4BE7, w1)
            set_word(M, 0x4BE8, w2)
            set_word(M, 0x7EC9, 0xFF)
            set_word(M, 0x4BC5, 0x1234)
            for k in range(12):
                g.w8(g.a4 - 0x808 + 4 + k, k + 1)
            script(M, [op] + byte(a[0]) + byte(a[1]) + byte(a[2]))
            run(M, 0x2D3A0)
            out.append({'map': op == 0x21, 'args': a, 'both': [w1, w2], 'calls': [c for c in g.calls if c[0] in ('walls', 'map')],
                        'mapWord': word(M, 0x4BC5), 'block': word(M, 0x7EC9),
                        'slots': [g.r16(g.a4 - 0x808 + 4 + 2 * k) for k in range(6)]})
    return out


def yesno():
    M = Mem()
    g = M.m
    key = [0]
    stub_at(g, site(g, 0x2E424), 'ask', '', ret=lambda: key[0])
    stub_at(g, site(g, 0x2E438), 'clear')
    out = []
    for k in (ord('Y'), ord('N')):
        M.reset()
        key[0] = k
        a = 0x80C
        script(M, [0x2D, 2, a & 0xFF, a >> 8])
        run(M, 0x2E3E0)
        out.append({'key': chr(k), 'flags': list(g.r(g.a4 - 0xE1E, 6))})
    return out


def typed():
    """inputString: the line reader's inner routine hands over made-up text."""
    M = Mem()
    g = M.m
    text = [b'']
    at = 0x2BDA8
    reader = site(g, at)

    def read():
        sp = g.uc.reg_read(UC_M68K_REG_A7)
        g.w(g.r32(sp + 8), text[0] + b'\0')
        return 0

    stub_at(g, reader, 'read', ret=read)
    for addr in (0x2BD72, 0x2BD8A):
        stub_at(g, site(g, addr), 'screen%x' % addr)
    out = []
    for t in (b'', b'abc', b'Zq 9z', b'qqqq wwww', b'MADEUP'):
        M.reset()
        text[0] = t
        a = 0x7A10
        script(M, [0x10] + byte(0) + [1, a & 0xFF, a >> 8])
        run(M, 0x2D10A)
        stored = []
        for i in range(48):
            v = g.r16(ADDR['words7A'] + (a - 0x7A00 + i) * 2)
            if not v:
                break
            stored.append(v & 0xFF)
        out.append({'typed': t.decode(), 'stored': bytes(stored).decode()})
    return out


def menus():
    """menuAcross's key-to-number routine (0x1CF80), the key reader a stub."""
    M = Mem()
    g = M.m
    key = [0]
    for at in (0x1CFE4, 0x1D006):
        stub_at(g, site(g, at), 'keys%x' % at, ret=lambda: key[0])
    stub_at(g, site(g, 0x1CFCA), 'w')
    out = []
    for options, keys in ((['YAW', 'NOB'], 'YN\r'), (['ONE'], 'O\r'), (['AB', 'CD', 'EF', '2G'], 'ACE2\r'), (['XA', 'XB'], 'X\r')):
        line = ' '.join('~' + o for o in options).encode()
        for k in keys:
            M.reset()
            key[0] = ord(k)
            g.w(BUF, line + b'\0')
            g.w(BUF + 0x100, b'\0')
            r = g.call(0x1CF80, ('l', BUF + 0x100), ('l', BUF), ('b', 1), ('b', 1), ('b', 1), ('b', 1), ('b', 0), count=2000000)
            out.append({'options': options, 'key': k, 'index': r & 0xFF})
    return out


def pictures():
    M = Mem()
    g = M.m
    for at, name, args in ((0x2D01C, 'big', 'b'), (0x2D020, 'bigShow', ''), (0x2D038, 'load', ''),
                           (0x2D050, 'draw', ''), (0x2D06A, 'head', 'bb'), (0x2CFD2, 'x', ''), (0x2D094, 'redraw', '')):
        stub_at(g, site(g, at), name, args)
    out = []
    for head in (0xFF, 1, 17):
        for v in (0, 1, 0x77, 0x78, 0x79, 0xFE, 0xFF):
            M.reset()
            set_word(M, 0x7EE1, head)
            script(M, [0x0E] + byte(v))
            run(M, 0x2CFCE)
            out.append({'head': head, 'value': v, 'calls': [c for c in g.calls if c[0] in ('big', 'load', 'head')]})
    return out


def time():
    M = Mem()
    g = M.m
    stub_at(g, site(g, 0x2E1D2), 'clock', 'bb')
    out = []
    for a, u in ((1, 1), (10, 2), (255, 6), (3, 0)):
        M.reset()
        script(M, [0x34] + byte(a) + byte(u))
        run(M, 0x2E1AE)
        out.append({'args': [a, u], 'calls': g.calls[-1][1:]})
    return out


def block_load():
    """0x1C36A: the five header words and what loading a block clears."""
    M = Mem()
    g = M.m
    out = []
    for resume in (0, 1):
        M.reset()
        for name in ('words4B', 'words7C'):
            g.w(ADDR[name], b'\x11' * 0x800)
        head = [0x8123, 0x8234, 0x8345, 0x8456, 0x8567]
        code = []
        for h in head:
            code += [0x00, 2, h & 0xFF, h >> 8]
        g.w(ADDR['ecl'], bytes(code))
        g.w8(g.a4 - 0xE0C, resume)
        M.log.clear()
        run(M, 0x1C36A)
        writes = M.touched('w')
        words = []
        for region, base in (('words4B', 0x4B00), ('words7C', 0x7C00)):
            done = sorted({off // 2 for r, off in writes if r == region})
            words += [[base + i, g.r16(ADDR[region] + 2 * i)] for i in done]
        out.append({'resume': resume, 'head': [g.r16(g.a4 - o) for o in (0xE16, 0xE14, 0xE12, 0xE10, 0xE0E)], 'words': words})
    return out


def order():
    """The run order: 0x2E97C (after a block change) and the forward key inside
    the command loop (0x2EBF4..0x2EC86), the script runner a stub that says on
    which runs a command loaded another block."""
    M = Mem()
    g = M.m
    log, restarts, move = [], set(), [0]
    count = [0]
    runs = {}

    def runner():
        sp = g.uc.reg_read(UC_M68K_REG_A7)
        pc = g.r16(sp + 4)
        log.append(['run', runs[pc]])
        if count[0] in restarts:
            g.w8(g.a4 - 0x3161, 1)
        count[0] += 1
        return 0

    stub_at(g, 0x2E944, 'runner', ret=runner)
    for at, name in ((0x2E980, 'a'), (0x2E9E2, 'sky'), (0x2EC36, 'sky'), (0x2EC62, 'sound'), (0x2EA14, 'panel')):
        stub_at(g, site(g, at), name)

    def mover():
        log.append(['move'])
        g.w16(g.a4 - 0x2806, g.r16(g.a4 - 0x2806) + move[0])
        return 0

    stub_at(g, site(g, 0x2EC32), 'mover', ret=mover)
    out = []
    head = {'step': 0x8111, 'look': 0x8222, 'camp': 0x8333, 'broken': 0x8444, 'entry': 0x8555}
    runs.update({v: k for k, v in head.items()})

    def reset(r):
        M.reset()
        for k, o in zip(('step', 'look', 'camp', 'broken', 'entry'), (0xE16, 0xE14, 0xE12, 0xE10, 0xE0E)):
            g.w16(g.a4 - o, head[k])
        g.w8(g.a4 - 0x9CC, 7)
        g.w8(g.a4 - 0x29D6, 4)
        g.w8(g.a4 - 0xB19, 4)
        set_word(M, 0x4BF2, 3)
        g.w16(g.a4 - 0x2806, 5)
        g.w16(g.a4 - 0x2804, 6)
        log.clear()
        restarts.clear()
        restarts.update(r)
        count[0] = 0

    for r in ([], [0], [1], [2], [0, 1], [2, 3], [3], [1, 2, 3]):
        reset(r)
        g.call(0x2E97C, count=2000000)
        out.append({'from': 'block', 'restarts': r, 'log': [e for e in log], 'level': word(M, 0x4BF2)})
    stub_at(g, 0x2E97C, 'block', ret=lambda: log.append(['block']) or 0)
    for r in ([], [0], [1]):
        for dx in (0, 1):
            reset(r)
            move[0] = dx
            set_word(M, 0x4BF0, 0)
            set_word(M, 0x4BF1, 0)
            g.uc.reg_write(UC_M68K_REG_A7, STACK_TOP - 0x200)
            g.uc.reg_write(UC_M68K_REG_A4, g.a4)
            g.uc.emu_start(0x2EBF4, 0x2EC86, count=200000)
            out.append({'from': 'forward', 'restarts': r, 'moves': dx, 'log': [e for e in log],
                        'was': [word(M, 0x4BF0), word(M, 0x4BF1)]})
    return out


def main():
    data = {'loads': loads(), 'yesNo': yesno(), 'typed': typed(), 'menus': menus(), 'pictures': pictures(),
            'time': time(), 'blockLoad': block_load(), 'order': order()}
    OUT.write_text(json.dumps(data, separators=(',', ':')))
    print({k: len(v) for k, v in data.items()})


if __name__ == '__main__':
    main()

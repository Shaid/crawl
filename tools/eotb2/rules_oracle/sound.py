"""What `START.EXE` does with a request for a sound before the driver gets it (0x2CA9A plain, 0x2A314 by square), under
Unicorn with a made-up table, made-up program bytes and made-up requests. The driver's three entries the routines call
(a program's byte read and written, play) are answered here and each play is recorded with the program's priority (byte 1)
and level (byte 3) at that moment.
`python3 -I sound.py` writes `vectors/sound.json` (needs unicorn and data/eotb2/dosvga)."""
import json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import eotb2_map as E, exe

X = exe.Exe(E.EOB2)
DS = struct.unpack_from('<H', X.image, 1)[0]
SENTSEG, SENT, STACK = 0x9800, 0xfff0, 0x9000
PLAIN, AT = (0x2c9f, 0x00aa), (0x2a30, 0x0014)
GET, SET, PLAY = 0x1027a, 0x10260, 0x14886

class M:
    def __init__(self):
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in X.blocks():
            uc.mem_write(base, b)
        for a in (GET, SET, PLAY):
            uc.hook_add(UC_HOOK_CODE, self._driver, begin=a, end=a)

    def _driver(self, uc, addr, size, ud):
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        ip, cs, a, b, c = struct.unpack('<5H', uc.mem_read(sp, 10))
        if addr == GET:
            uc.reg_write(UC_X86_REG_AX, self.params[a][b])
        elif addr == SET:
            self.params[a][b] = c & 0xff
        else:
            p = a & 0xff
            self.played.append([p, self.params[p][1], self.params[p][3]])
        uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

    def word(self, o, v):
        self.uc.mem_write(DS * 16 + o, struct.pack('<H', v & 0xffff))

    def request(self, to, args):
        uc = self.uc
        uc.mem_write(STACK * 16 + 0xe000, struct.pack('<HH', SENT, SENTSEG) + b''.join(struct.pack('<H', a & 0xffff) for a in args))
        for r, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xe000), (UC_X86_REG_BP, 0), (UC_X86_REG_DS, DS),
                     (UC_X86_REG_ES, DS), (UC_X86_REG_CS, to[0]), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(r, v)
        end = SENTSEG * 16 + SENT
        uc.emu_start(to[0] * 16 + to[1], end, count=100000)
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != end:
            raise RuntimeError('did not return')

def case(m, seed):
    r = random.Random(seed)
    table = [r.choice([255, r.randrange(1, 40)]) if r.random() < 0.2 else r.randrange(1, 40) for _ in range(120)]
    params = [[r.randrange(10), r.randrange(128), 0, r.randrange(64) if r.random() < 0.9 else r.randrange(256)] for _ in range(40)]
    m.params, m.played = {p: list(params[p]) for p in range(40)}, []
    party = 32 * r.randrange(1, 30) + r.randrange(1, 30)
    m.uc.mem_write(DS * 16 + 0xef58, bytes(table))
    for o, v in ((0x65fa, 1), (0x638a, 1), (0x6dd2, party), (0x5e36, 0), (0x5e38, 0), (0x61b4, 0xff)):
        m.word(o, v)
    requests, plays = [], []
    for _ in range(12):
        n = 0 if r.random() < 0.2 else r.randrange(120)
        if r.random() < 0.3:
            req = [n]
            m.request(PLAIN, [n])
        else:
            near = (party + 32 * r.randrange(-6, 7) + r.randrange(-6, 7)) % 1024
            block = 0 if r.random() < 0.1 else r.choice([near, near, r.randrange(1024)])
            req = [n, block]
            m.request(AT, [n, block])
        requests.append(req)
        plays.append(m.played)
        m.played = []
    return dict(table=table, levels=[p[3] for p in params], priorities=[p[1] for p in params], party=party, requests=requests, plays=plays)

def main():
    m = M()
    out = [case(m, 4000 + i) for i in range(150)]
    path = os.path.join(HERE, 'vectors', 'sound.json')
    json.dump(out, open(path, 'w'), separators=(',', ':'))
    print(len(out), 'cases', sum(len(c['requests']) for c in out), 'requests', sum(len(p) for c in out for p in c['plays']), 'plays', os.path.getsize(path), 'bytes')

if __name__ == '__main__':
    main()

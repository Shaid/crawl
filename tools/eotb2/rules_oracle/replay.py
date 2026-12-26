"""Runs again, with START.EXE's own script interpreter (0x27AA9) and wall hit (0x25941), what the port ran in play
(`../remake/record.ts`), from the port's state, and counts where the two leave something else. A run that goes to
another level is compared by the level it asks for only. Level loading, screens, sound and monsters are stubbed.

`python3 -I replay.py RECORDS.json` (needs unicorn and data/eotb2/dosvga). Nothing is written."""
import base64, json, os, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import UcError
from unicorn.x86_const import *
import exe
import level as L
spec = importlib.util.spec_from_file_location('eotb2_script', os.path.join(HERE, 'script.py'))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

STATE = ((0xa360, 0x2800), (0x71ca, 8400), (0x2218, 0xa0), (0x6de1, 1), (0x6de2, 0x48), (0x6dce, 8), (0x6962, 4), (0x6dd6, 2),
         (0x6e2a, 900), (0xe608, 6 * 0x159), (0xcc32, 2), (0xdf2a, 2), (0x946c, 2), (0xe59e, 2), (0xe4d4, 40), (0xcc5c, 180), (0x5a28, 2), (0xe5c8, 2))
IN_RECT = ((0x18d7, 0xad7), (0x3269, 0x213))                     # is the pointer on the thing: it is
SEQUENCES = (0x695a1, 0x6da5a)                                    # instruction 0xE6's two long scenes, shown and left

def compared(o):
    """what both keep the same way: each block's first 8 bytes, the party, flags, items, the item in hand, monsters, the
    flights but for their far pointers, members"""
    if 0xa360 <= o < 0xcb60:
        return (o - 0xa360) % 10 < 8
    if 0xcc5c <= o < 0xcc5c + 180:
        return (o - 0xcc5c) % 18 < 14
    return any(a <= o < a + n for a, n in ((0x6dd2, 4), (0x6de2, 0x48), (0x71ca, 8400), (0x6dd6, 2), (0x6e2a, 900), (0xe608, 6 * 0x159)))

class Machine(S.Machine):
    def _code(self, uc, addr, size, ud):
        if addr in SEQUENCES:                                     # a far routine entered by `push cs; call`
            sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
            ip, cs = struct.unpack('<HH', uc.mem_read(sp, 4))
            uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
            uc.reg_write(UC_X86_REG_CS, cs)
            uc.reg_write(UC_X86_REG_IP, ip)
            return
        b = bytes(uc.mem_read(addr, 5))
        if b[0] == 0x9a and struct.unpack_from('<HH', b, 1)[::-1] in IN_RECT:
            uc.reg_write(UC_X86_REG_AX, 1)
            uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + 5)
            return
        S.Machine._code(self, uc, addr, size, ud)
        if self.calls and self.calls[-1][0] == 'level.load':        # the new level is not read here: the square arrived
            for blk in range(1024):                                 # on must not run the old level's script again
                uc.mem_write(self.ds * 16 + 0xa360 + 10 * blk + 8, bytes(2))

    def hit(self, pokes, script, block, direction):
        uc = self.uc
        uc.mem_write(self.ds * 16, self.data)
        for o, b in pokes:
            uc.mem_write(self.ds * 16 + o, b)
        uc.mem_write(self.ds * 16 + 0x71c4, struct.pack('<HH', 0, S.SCRIPT))
        uc.mem_write(S.SCRIPT * 16, script)
        uc.mem_write(S.STACK * 16 + 0xf000, struct.pack('<HHHH', S.SENT[1], S.SENT[0], block, direction))
        for reg, val in ((UC_X86_REG_SS, S.STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds),
                         (UC_X86_REG_CS, 0x24ec), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        self.written, self.calls, self.answer = set(), [], 1
        try:
            uc.emu_start(0x24ec * 16 + 0xa81, S.SENT[0] * 16 + S.SENT[1], count=400_000)
        except UcError:
            return None
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != S.SENT[0] * 16 + S.SENT[1]:
            return None
        return True, list(self.calls)

def main():
    records = json.load(open(sys.argv[1]))
    x = exe.Exe(os.path.join(L.DATA, 'START.EXE'))
    loader, made = L.Loader(), {}
    same, differ, lost, away = 0, [], 0, 0
    for n_, r in enumerate(records):
        level = r['level']
        if level not in made:
            loader.load(level)
            S.load_items(loader, level)
            snapshot = [(0, bytes(loader.uc.mem_read(0, 0x100000)))]
            made[level] = (Machine(x, snapshot), bytes(loader.uc.mem_read(S.SCRIPT * 16, loader.code)))
        m, script = made[level]
        before = base64.b64decode(r['before'])
        pokes, at = [], 0
        for o, n in STATE:
            pokes.append((o, before[at:at + n]))
            at += n
        if r['kind'] == 'script':
            got = m.run(pokes, None, r['block'], r['arg'], list(r.get('answers') or [r['answer']]))
        else:
            got = m.hit([*pokes, (0xdf4c, struct.pack('<H', r['flags']))], script, r['block'], r['arg'])
        if got is None:
            lost += 1
            if os.environ.get('LOST'):
                print('lost', level, r['kind'], r['to'], hex(m.uc.reg_read(UC_X86_REG_CS)), hex(m.uc.reg_read(UC_X86_REG_IP)), m.calls[-3:])
            continue
        loads = [c for c in m.calls if c[0] == 'level.load']
        if r['to'] is not None or loads:
            if bool(loads) and loads[0][1] == r['to']:
                away += 1
            else:
                differ.append((level, r['kind'], r['block'], r['arg'], 'level'))
            continue
        mem = bytes(m.uc.mem_read(m.ds * 16, 0x10000))
        port, at, off = base64.b64decode(r['after']), 0, []
        for o, n in STATE:
            off += [o + i for i in range(n) if port[at + i] != mem[o + i] and compared(o + i)]
            at += n
        if not off:
            same += 1
        else:
            differ.append((level, r['kind'], r['block'], r['arg'], [hex(o) for o in off[:8]], len(off), 'record %d' % n_))
    kinds = {k: sum(r['kind'] == k for r in records) for k in ('script', 'wall')}
    print('records', len(records), kinds, 'equal', same, 'level changes equal', away, 'differ', len(differ), 'did not return', lost)
    for d in list({(d[0], d[1], d[2], d[3]): d for d in differ}.values())[:12]:
        print(' differs:', d)

if __name__ == '__main__':
    main()

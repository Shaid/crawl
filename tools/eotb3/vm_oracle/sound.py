"""INTERP.EXE's load_sound_block, sound_effect and set_sound_status on made-up sound tables and busy voices:
which resource is started on which voice. The mixer and the resource manager are stubs (gfx.py's machine).

  tools/mm2/rules_oracle/.venv/bin/python tools/eotb3/vm_oracle/sound.py
"""
import gzip
import json
import random
import struct
from pathlib import Path
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_EDX, UC_X86_REG_ECX, UC_X86_REG_ESP, UC_X86_REG_EIP
import gfx

gfx.NATIVE_TABLE.update({'load_sound_block': 0x1a010, 'sound_effect': 0x1a170, 'set_sound_status': 0x1a5e0})
SIZE, LOAD, BUSY, START, MARK, GO, STOP = 0x10800, 0x10cd0, 0x1b200, 0x1b0f0, 0x1b0b0, 0x1b160, 0x1b0d0
BASE = 0x01000000          # where the program's sound memory is said to be


class Sound(gfx.Gfx):
    def __init__(self):
        super().__init__()
        for a in (SIZE, LOAD, BUSY, START, MARK, GO, STOP):
            self.uc.hook_add(UC_HOOK_CODE, self._snd, None, a, a)

    def _snd(self, uc, addr, size, _):
        sp = uc.reg_read(UC_X86_REG_ESP)
        arg = lambda i: self.u32(sp + 4 + 4 * i)
        eax = uc.reg_read(UC_X86_REG_EAX)
        value, pop = 0, 4
        if addr == SIZE:
            self.last = arg(1)
            value = self.sizes[arg(1)]
        elif addr == LOAD:
            self.at[arg(1)] = self.last       # read from where the size was just asked for
        elif addr == BUSY:
            value = 1 if eax in self.taken else 0
        elif addr == START:
            where = BASE + (eax << 16) + uc.reg_read(UC_X86_REG_EDX)
            self.started = [uc.reg_read(UC_X86_REG_ECX), self.at.get(where, -1)]
            pop = 8                           # ret 4
        elif addr == STOP:
            self.stopped.append(eax)
        uc.reg_write(UC_X86_REG_EAX, value)
        uc.reg_write(UC_X86_REG_EIP, self.u32(sp))
        uc.reg_write(UC_X86_REG_ESP, sp + pop)


def main():
    m, cases = Sound(), []
    for seed in range(200):
        rng = random.Random(seed)
        m.reset({})
        m.w32(0x40bc4, BASE)
        m.w32(0x40d0c, BASE)
        m.uc.mem_write(0x31230, struct.pack('<H', 1))
        m.uc.mem_write(0x40c3a, struct.pack('<H', 1))      # as init_sound leaves it
        m.sizes = {i: rng.randrange(1, 30000) for i in range(1, 60)}
        m.at, m.taken, ops = {}, set(), []
        for _ in range(rng.randrange(3, 30)):
            k = rng.random()
            if k < 0.15:
                first = rng.choice([0, 8])      # banks, as the scripts pass them: small numbers
                ids = rng.sample(range(1, 60), rng.randrange(1, 7))
                last = first + len(ids) - 1 + rng.randrange(0, 3)
                table = m.alloc(struct.pack(f'<{len(ids) + 1}I', *ids, 0))
                m.call('load_sound_block', [first, last, table])
                ops.append(['load', first, last, ids])
            elif k < 0.3:
                on = rng.choice([0, 1, 1])
                m.stopped = []
                m.call('set_sound_status', [on])
                ops.append(['status', on, len(m.stopped)])
            else:
                loaded = [(50 if o[1] else 0) + k for o in ops if o[0] == 'load' for k in range(len(o[3]))]
                if not loaded:
                    continue
                n = rng.choice(loaded)
                busy = sorted(rng.sample(range(4), rng.choice([0, 0, 1, 2, 3, 4])))
                m.taken, m.started = set(busy), None
                m.call('sound_effect', [n])
                ops.append(['effect', n, busy, m.started])
        cases.append(ops)
    path = Path(__file__).parent / 'vectors' / 'sound.json.gz'
    path.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), 9, mtime=0))
    eff = [o for c in cases for o in c if o[0] == 'effect']
    print(len(cases), 'runs,', sum(map(len, cases)), 'calls;', len(eff), 'effects,', sum(o[3] is not None for o in eff),
          'started,', sum(o[3] is not None and o[3][1] < 0 for o in eff), 'unmapped;', path.stat().st_size, 'bytes')


main()

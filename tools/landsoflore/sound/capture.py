"""The user's own AdLib driver (ALFX.DRV) under Unicorn, offline: the port writes of one sound of an .ADL file, tick by
tick. Offline tooling for `render.ts` only; the remake never runs the driver. Its input and output are derived from the
user's files and stay in gitignored build/.

  <python with unicorn> capture.py <driver> <jobs.json> <out dir>

jobs.json: [[name, adl file, sound number, seconds], ...]. Writes <out>/<name>.bin (tick u32, register u8, value u8) and
<out>/index.json ({name: ticks}); a sound number that names no program is left out.

The calls are read from the driver (code, not compared with a running game): far call of its first byte with the
function in BX (flags pushed, it returns with IRET): 3 reset, 4 data (DX:AX), 6 play (AX); far call of byte 3 is one
timer tick. A file is 250 words (sound number to program, FFFF none) and then what function 4 is given.
"""
import json
import struct
import sys
from pathlib import Path

from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_INSN
from unicorn.x86_const import (UC_X86_INS_IN, UC_X86_INS_OUT, UC_X86_REG_AX, UC_X86_REG_BX, UC_X86_REG_CS,
                               UC_X86_REG_DS, UC_X86_REG_DX, UC_X86_REG_ES, UC_X86_REG_IP, UC_X86_REG_SP,
                               UC_X86_REG_SS)

DRIVER, DATA, STACK, SENT = 0x1000, 0x2000, 0x7000, 0x8000     # segments
#: ticks a second; the rate the program gives the driver was not traced (hypothesis: the same family's 72.8)
RATE = 1193182 / 0x555 / 12


class Driver:
    def __init__(self, code, data):
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        uc.mem_write(DRIVER * 16, code)
        uc.mem_write(DATA * 16, data)
        uc.mem_write(SENT * 16, b'\xf4')
        uc.hook_add(UC_HOOK_INSN, lambda *a: 0, None, 1, 0, UC_X86_INS_IN)
        uc.hook_add(UC_HOOK_INSN, self._out, None, 1, 0, UC_X86_INS_OUT)
        self.reg, self.tick, self.writes = 0, 0, []

    def _out(self, uc, port, size, value, _):
        if port == 0x388:
            self.reg = value & 0xff
        elif port == 0x389:
            self.writes.append((self.tick, self.reg, value & 0xff))

    def busy(self):
        """any of the ten channel records (their addresses stand at 696h) still has a program to read (+3)"""
        word = lambda at: int.from_bytes(bytes(self.uc.mem_read(DRIVER * 16 + at, 2)), 'little')
        return any(word(word(0x696 + 2 * c) + 3) for c in range(10))

    def call(self, ofs, flags, **regs):
        uc = self.uc
        frame = struct.pack('<HH', 0, SENT) + (struct.pack('<H', 2) if flags else b'')
        sp = 0xf000 - len(frame)
        uc.mem_write(STACK * 16 + sp, frame)
        for r, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, sp), (UC_X86_REG_DS, DRIVER), (UC_X86_REG_ES, DRIVER),
                     (UC_X86_REG_CS, DRIVER), (UC_X86_REG_IP, ofs)):
            uc.reg_write(r, v)
        for name, v in regs.items():
            uc.reg_write({'ax': UC_X86_REG_AX, 'bx': UC_X86_REG_BX, 'dx': UC_X86_REG_DX}[name], v)
        uc.emu_start(DRIVER * 16 + ofs, SENT * 16, count=400000)
        if uc.reg_read(UC_X86_REG_CS) * 16 + uc.reg_read(UC_X86_REG_IP) != SENT * 16:
            raise UcError(0)


def main():
    code = Path(sys.argv[1]).read_bytes()
    jobs = json.loads(Path(sys.argv[2]).read_text())
    out = Path(sys.argv[3])
    out.mkdir(parents=True, exist_ok=True)
    index, failed = {}, []
    for name, path, number, seconds in jobs:
        file = Path(path).read_bytes()
        program = struct.unpack_from('<H', file, 2 * number)[0]
        if program == 0xffff:
            continue
        d = Driver(code, file[500:])
        try:
            d.call(0, True, bx=3)
            d.call(0, True, bx=4, ax=0, dx=DATA)
            d.call(0, True, bx=6, ax=program)
            for d.tick in range(int(seconds * RATE)):
                d.call(3, False)
                if d.tick > 8 and not d.busy():
                    break
        except UcError:
            failed.append(name)
            continue
        with open(out / f'{name}.bin', 'wb') as f:
            for w in d.writes:
                f.write(struct.pack('<IBB', *w))
        index[name] = d.tick
    (out / 'index.json').write_text(json.dumps(dict(rate=RATE, ticks=index)))
    print(f'captured {len(index)} sounds, {len(failed)} failed {failed[:5]}')


if __name__ == '__main__':
    main()

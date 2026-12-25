#!/usr/bin/env python3
"""Vectors for the script instruction split of `decode-emc.ts`, from the game's own step function.

Runs the decoding head of the function at file offset 0x12F20 of the user's `MAIN.EXE` (real mode, Unicorn) over
made-up words and records, for each, the operation number, the parameter and how many words it took. The vectors hold
no byte of the game. Usage: python3 tools/landsoflore/emc_oracle.py [MAIN.EXE]  (needs `unicorn`)
"""
import json
import random
import struct
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_X86, UC_MODE_16
from unicorn.x86_const import (UC_X86_REG_BP, UC_X86_REG_CS, UC_X86_REG_DI, UC_X86_REG_DS, UC_X86_REG_SP,
                               UC_X86_REG_SS)

HERE = Path(__file__).resolve().parent
HEADER = 0x3800                      # MZ header of MAIN.EXE: 0x380 paragraphs
CODE_SEG = (0x12A80 - HEADER) // 16  # the interpreter's unit
STEP = 0x12F20 - HEADER              # the step function
DECODED = 0x12FA7 - HEADER           # both words read, before the dispatch
SWAP_SEG = 0x2315                    # the unit of the byte-swap helper the head calls (no relocation: loaded at 0)
STATE, CODE, STACK = 0x60000, 0x70000, 0x80000


def main() -> None:
    exe = Path(sys.argv[1] if len(sys.argv) > 1 else HERE / '../../data/landsoflore/dosvga/MAIN.EXE').read_bytes()
    assert struct.unpack_from('<H', exe, 8)[0] * 16 == HEADER, 'not the expected MAIN.EXE'
    uc = Uc(UC_ARCH_X86, UC_MODE_16)
    uc.mem_map(0, 0x100000)
    uc.mem_write(0, exe[HEADER:])
    assert bytes(uc.mem_read(SWAP_SEG * 16 + 0x18, 6)) == bytes.fromhex('c80000008b46'), 'swap helper not found'

    rnd = random.Random(1)
    firsts = [0x0000, 0x8000, 0xFFFF, 0x7FFF, 0x4080, 0x407F, 0x40FF, 0x2000, 0x6000, 0xC0FF, 0xA000, 0x1200, 0x1300]
    firsts += [(op << 8) | flags for op in range(32) for flags in (0x0000, 0x0005, 0x2000, 0x4000, 0x40FE, 0x6003, 0x8000)]
    firsts += [rnd.getrandbits(16) for _ in range(2000)]
    vectors = []
    for first in firsts:
        second = rnd.getrandbits(16)
        uc.mem_write(CODE, struct.pack('>HH', first & 0xFFFF, second))
        uc.mem_write(STATE, struct.pack('<HH', 0, CODE // 16))
        sp = 0x1000
        uc.mem_write(STACK + sp, struct.pack('<HHHH', 0, 0, STATE & 0xF, STATE // 16))
        for reg, value in ((UC_X86_REG_CS, CODE_SEG), (UC_X86_REG_SS, STACK // 16), (UC_X86_REG_DS, 0x5000),
                           (UC_X86_REG_SP, sp), (UC_X86_REG_BP, 0)):
            uc.reg_write(reg, value)
        uc.emu_start(STEP, DECODED, count=200)
        bp = uc.reg_read(UC_X86_REG_BP)
        opcode = struct.unpack('<H', uc.mem_read(STACK + bp - 2, 2))[0]
        param = uc.reg_read(UC_X86_REG_DI)
        words = (struct.unpack('<H', uc.mem_read(STATE, 2))[0]) // 2
        vectors.append([first & 0xFFFF, second, opcode, param, words])
    out = HERE / 'vectors' / 'emc-decode.json'
    out.write_text(json.dumps(vectors, separators=(',', ':')) + '\n')
    print(f'{len(vectors)} vectors -> {out}')


if __name__ == '__main__':
    main()

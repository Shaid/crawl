"""Disassembles a routine of the loaded program: `listing.py SEG:OFS [bytes]` with SEG the unit's segment relative to the
load module (a stub segment is followed to its overlay unit). Output is for reading only and is never committed."""
import sys
from capstone import Cs, CS_ARCH_X86, CS_MODE_16
from exe import Exe

X = Exe()


def code_at(seg, ofs, n):
    s, o = X.resolve(seg + X.load, ofs)
    for base, block in X.blocks():
        a = s * 16 + o
        if base <= a < base + len(block):
            return s, o, block[a - base:a - base + n]
    raise ValueError('not loaded')


def name(seg, ofs):
    """a far target as the listing names it: overlay units as their stub segment"""
    for u in X.units:
        if seg - X.load == u['stub']:
            for so, t in u['entries']:
                if so == ofs:
                    return f"{u['stub']:04x}:{ofs:04x}>{t:04x}"
    return f'{seg - X.load:04x}:{ofs:04x}'


if __name__ == '__main__':
    seg, ofs = (int(v, 16) for v in sys.argv[1].split(':'))
    n = int(sys.argv[2], 0) if len(sys.argv) > 2 else 0x100
    s, o, b = code_at(seg, ofs, n)
    print(f'unit seg {s:04x} ofs {o:04x}')
    for i in Cs(CS_ARCH_X86, CS_MODE_16).disasm(b, o):
        op = i.op_str
        if i.mnemonic == 'lcall' and ',' in op:
            a, c = (int(v, 0) for v in op.split(','))
            op = name(a, c)
        print(f'{i.address:04x}: {i.mnemonic} {op}')

"""`START.EXE`'s saved-game loader (0x6BE50, slot number) on the user's `EOBDATA0.SAV`: SHA-256 of what it leaves in
the member records (without the portrait pointers), the party block and the items -> `vectors/save.json`. No bytes of
the save reach the vector. `python3 save.py` (needs unicorn and data/eotb2/dosvga)."""
import hashlib, json, os, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import level as L

STACK, SENT, BUF = L.STACK, L.SENT, 0x8000

def regions(mem):
    members = bytearray(mem[0xe608:0xe608 + 6 * 0x159])
    for c in range(6):
        members[0x159 * c + 0x35:0x159 * c + 0x39] = bytes(4)        # the portrait, a pointer into memory
    return dict(members=bytes(members), party=mem[0x6dce:0x6dce + 92], items=mem[0x71ca:0x71ca + 8400])

def main():
    l = L.Loader()
    uc = Uc(UC_ARCH_X86, UC_MODE_16)
    uc.mem_map(0, 0x100000)
    for base, b in l.x.blocks():
        uc.mem_write(base, b)
    uc.mem_write(l.ds * 16 + 0xdf3a, struct.pack('<HH', 0, BUF))
    files, skipped = [], {}
    def code(u, addr, size, ud):
        b = bytes(u.mem_read(addr, 5))
        if b[0] != 0x9a and not (b[0] == 0xff and (b[1] >> 3 & 7) == 3):
            return
        sp = (u.reg_read(UC_X86_REG_SS) << 4) + u.reg_read(UC_X86_REG_SP)
        a = struct.unpack('<8H', u.mem_read(sp, 16))
        ofs, seg = struct.unpack_from('<HH', b, 1) if b[0] == 0x9a else (0, 0)
        if seg == 0x3374 or (seg == 0x1000 and ofs != 0x7ff2):
            return
        ax = dx = 0
        if (seg, ofs) == (0x2dce, 0x107):                          # open(name, mode)
            name = bytes(u.mem_read(a[1] * 16 + a[0], 20)).split(b'\0')[0].decode('latin1').upper()
            path = l.names.get(name)
            files.append([name, open(path, 'rb').read() if path else b'', 0])
            ax = len(files) - 1
        elif (seg, ofs) == (0x2dce, 0x44e):                        # read(handle, far buffer, long count)
            h, o, s, lo, hi = a[:5]
            data, at = files[h][1], files[h][2]
            chunk = data[at:at + (lo | hi << 16)]
            u.mem_write(s * 16 + o, chunk)
            files[h][2] += len(chunk)
            ax, dx = len(chunk) & 0xffff, len(chunk) >> 16
        else:
            skipped['%04x:%04x' % (seg, ofs)] = 1
        u.reg_write(UC_X86_REG_AX, ax)
        u.reg_write(UC_X86_REG_DX, dx)
        u.reg_write(UC_X86_REG_IP, u.reg_read(UC_X86_REG_IP) + (5 if b[0] == 0x9a else 4 if b[1] >> 6 == 2 or (b[1] & 0xc7) == 6 else 3 if b[1] >> 6 == 1 else 2))
    uc.hook_add(UC_HOOK_CODE, code)
    seg, ofs = l.cs_of(0x6be50)
    uc.mem_write(STACK * 16 + 0xf000, struct.pack('<HHH', SENT[1], SENT[0], 0))
    for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, l.ds), (UC_X86_REG_ES, l.ds),
                     (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
        uc.reg_write(reg, val)
    uc.emu_start(seg * 16 + ofs, SENT[0] * 16 + SENT[1], count=20_000_000)
    assert (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == SENT[0] * 16 + SENT[1]
    assert uc.reg_read(UC_X86_REG_AX) == 1, 'the program did not accept the save'
    got = regions(bytes(uc.mem_read(l.ds * 16, 0x10000)))
    json.dump({k: hashlib.sha256(v).hexdigest() for k, v in got.items()}, open(os.path.join(HERE, 'vectors', 'save.json'), 'w'), indent=1)
    print('opened', [f[0] for f in files], 'skipped', sorted(skipped))
    print('members changed from the file', sum(x != y for x, y in zip(got['members'], files[0][1][20:20 + 2070])))

if __name__ == '__main__':
    main()

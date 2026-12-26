"""Vectors for `../portal.ts`: the animation of script instruction 0xE6 0xFE (START.EXE 0x6DA5A) under Unicorn. The
picture loaders, shape cutting and drawing, page copies, sounds and waits are stubbed and recorded in order. The frame
list at DS:1505 is made up; the program's own list is run once and kept as a hash.

`python3 -I portal.py` writes `vectors/portal.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, hashlib, json, os, random, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import exe
import script as S

UNIT, ENTRY = 0x6c80, 0x6da5a
DRV = 0x9900
# run-time (segment, offset): name, words recorded
SEEN = {(0x2ae3 + 0, 0x3e): None, (0x2ae3, 0x66): None, (0x2ae3, 0x43): None, (0x18d7, 0x657): ('load', 4),
        (0x18d7, 0x5c8): ('load2', 7), (0x2c9f, 0xaa): ('sound', 1), (0x2f3e, 0x9): None, (0x2d92, 0xa): ('copy', 8),
        (0x18d7, 0x4d2): ('wait', 1), (0x3b00, 0x20): ('dissolve', 8), (0x1000, 0x7ff2): None, (0x2da3, 0x4a): ('draw', 6)}
POINTERS = {0x658e: ('cut', 6), 0x658a: ('keep', 6), 0x6542: ('restore', 6)}

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    uc = Uc(UC_ARCH_X86, UC_MODE_16)
    uc.mem_map(0, 0x100000)
    for base, b in x.blocks():
        uc.mem_write(base, b)
    first = bytes(uc.mem_read(ds * 16, 0x10000))
    log, shapes, unknown = [], [], set()

    def words(n):
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        return list(struct.unpack('<%dH' % n, uc.mem_read(sp, 2 * n)))

    def code(uc_, addr, size, ud):
        if addr >> 4 >= DRV and addr < DRV * 16 + 0x100:                  # a drawing call through a data pointer
            name, n = list(POINTERS.values())[(addr - DRV * 16) // 16]
            a = words(2 + n)[2:]
            if name == 'cut':
                shapes.append(a[:4])
                uc_.reg_write(UC_X86_REG_AX, len(shapes) - 1)
                uc_.reg_write(UC_X86_REG_DX, 0x4000)
            else:
                log.append([name] + a[:4])
            return                                                        # the byte there is a far return
        b = bytes(uc_.mem_read(addr, 5))
        if b[0] != 0x9a:
            return
        ofs, seg = struct.unpack_from('<HH', b, 1)
        if (seg, ofs) not in SEEN:
            if seg != 0x1000:
                unknown.add('%04x:%04x' % (seg, ofs))
            else:
                return                                                    # the C library runs
        entry = SEEN.get((seg, ofs))
        if entry:
            name, n = entry
            a = words(n)
            if name == 'draw':                                            # page, shape (far), x, y, flags
                log.append(['draw', shapes[a[1]], a[3], a[4], a[0], a[5]])
            elif name in ('load', 'load2'):
                text = bytes(uc_.mem_read(a[1] * 16 + a[0], 16)).split(b'\0')[0].decode()
                log.append([name, text] + a[2:])
            else:
                log.append([name] + a)
        uc_.reg_write(UC_X86_REG_AX, 0)
        uc_.reg_write(UC_X86_REG_DX, 0)
        uc_.reg_write(UC_X86_REG_IP, uc_.reg_read(UC_X86_REG_IP) + 5)
    uc.hook_add(UC_HOOK_CODE, code)

    def run(table):
        uc.mem_write(ds * 16, first)
        for i, at in enumerate(POINTERS):
            uc.mem_write(ds * 16 + at, struct.pack('<HH', 16 * i, DRV))
            uc.mem_write(DRV * 16 + 16 * i, b'\xcb')
        if table is not None:
            uc.mem_write(ds * 16 + 0x1505, bytes(table))
        log.clear()
        shapes.clear()
        sent = (0x9800, 0xfff0)
        uc.mem_write(0x9000 * 16 + 0xeffc, struct.pack('<HH', sent[1], sent[0]))
        for reg, val in ((UC_X86_REG_SS, 0x9000), (UC_X86_REG_SP, 0xeffc), (UC_X86_REG_DS, ds), (UC_X86_REG_ES, ds),
                         (UC_X86_REG_CS, UNIT), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        try:
            uc.emu_start(ENTRY, sent[0] * 16 + sent[1], count=3_000_000)
        except Exception:
            at = (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP)
            print('stopped at', hex(at), bytes(uc.mem_read(at - 6, 12)).hex(), log[-3:])
            raise
        assert (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == sent[0] * 16 + sent[1], 'did not return'
        return [list(c) for c in log]

    rng, made = random.Random(3), []
    for _ in range(60):
        table = []
        for _ in range(rng.randrange(1, 12)):
            table += [rng.randrange(5), rng.choice((0, 0, 1, 2, 3, 4, 5, 6, 9, 10))]
        table.append(rng.choice((0xff, 0x80)))
        made.append(dict(table=table, calls=run(table)))
    own = run(None)
    digest = hashlib.sha256(json.dumps(own, separators=(',', ':')).encode()).hexdigest()
    out = dict(made=made, own=dict(calls=len(own), sha256=digest))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'portal.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('made-up lists', len(made), 'the program\'s own:', len(own), 'calls; unmodelled', sorted(unknown))
    if '--show' in sys.argv:
        print(json.dumps(own[:14]))

if __name__ == '__main__':
    main()

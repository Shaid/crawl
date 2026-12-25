"""Evil's Doom move oracle: runs each dungeon module's own "may the party step forward" routine
(BEL +0x9BCE; located by pattern in all five) under Unicorn for every cell of every level of the
new-game state (SAVE/Y), and compares with the rule in ../view-model.ts `canEnter`:

    solid (bit 7) blocks unless bit 6; open cell: bit 1 blocks; bit 3 blocks unless the door
    record for (x, y) has byte 3 == $0A.

The message call of the illusory-wall path is stubbed. Needs the unpacked modules in
build/cache/evilsdoom/unpacked/ (the exporter makes them).

    python move_oracle.py
"""
import collections, os, re, struct
from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN
from unicorn.m68k_const import *

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../../..'))
DATA = os.path.join(ROOT, 'data/evilsdoom/amigaaga/data')
CACHE = os.path.join(ROOT, 'build/cache/evilsdoom/unpacked/PRG')
BASE, LIST, STACK, STOP = 0x10000, 0x80000, 0x70000, 0x60000


def u16(d, o):
    return struct.unpack_from('>H', d, o)[0]


def state_base(d, tag):
    for m in re.finditer(re.escape(b'\x26\xbc.' + tag.encode()), d):
        i = m.start()
        if d[i - 4:i - 2] == b'\x41\xee' and d[i + 6:i + 8] == b'\x20\x3c':
            return u16(d, i - 2)


def levels(d, base):
    out = []
    for i in range(0, len(d) - 40, 2):
        if all(d[i + k * 8:i + k * 8 + 2] == b'\x41\xee' and d[i + k * 8 + 4:i + k * 8 + 6] == b'\x2d\x48' for k in range(5)):
            regs = [u16(d, i + k * 8 + 6) for k in range(5)]
            if all(r == regs[0] + 4 * k for k, r in enumerate(regs)):
                out.append([u16(d, i + k * 8 + 2) - base for k in range(5)])
    for i in range(0, len(d) - 60, 2):
        if all(d[i + k * 12:i + k * 12 + 4] == b'\x41\xd6\xd1\xfc' and d[i + k * 12 + 8:i + k * 12 + 10] == b'\x2d\x48' for k in range(5)):
            out.append([struct.unpack_from('>I', d, i + k * 12 + 4)[0] - base for k in range(5)])
    return out


def model(cell, door_state):
    if cell & 0x80:
        return bool(cell & 0x40)
    if cell & 0x02:
        return False
    return not cell & 0x08 or door_state == 0x0A


def main():
    total = bad = null = 0
    norec = collections.Counter()
    for tag in ['CLL', 'BEL', 'MIN', 'MYT', 'IOW']:
        d = bytearray(open(os.path.join(CACHE, tag + '.dat'), 'rb').read())
        i = re.search(rb'\x4d\xfa..\x4e\x75', d, re.S).start()
        a6 = BASE + i + 2 + struct.unpack_from('>h', d, i + 2)[0]
        fwd = re.search(rb'\x41\xee..\x4a\x28\x00\x0b\x6a', d, re.S).start()
        m = re.search(rb'\x41\xee(..)\x4a\x28\x00\x0b\x6a', d, re.S)
        view = struct.unpack('>H', m.group(1))[0]
        word = u16(d, re.search(rb'\x08\x28\x00\x03\x00\x0b\x67.\x30\x2e', d, re.S).start() + 10)
        doors_var = u16(d, re.search(rb'\x20\x6e..\x4a\x50\x6b.\xb0\x50', d, re.S).start() + 2)
        msg = fwd + re.search(rb'\x30\x3c\x01\x46\x61\x00', d[fwd:]).start()
        d[msg + 4:msg + 8] = b'\x4e\x71\x4e\x71'
        base = state_base(d, tag)
        state = open(os.path.join(DATA, 'SAVE/Y/.' + tag), 'rb').read()
        mu = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        mu.ctl_set_cpu_model(UC_CPU_M68K_M68020)
        mu.mem_map(0, 0x100000)
        mu.mem_map(0xDFF000, 0x1000)  # the lookup's miss path flashes COLOR00
        mu.mem_write(BASE, bytes(d))
        for lv in levels(d, base):
            if len(set(lv)) == 1:
                continue
            grid = state[lv[0]:lv[0] + 900]
            recs = {}
            o = lv[2]
            while state[o] < 0x80:
                recs[(state[o], state[o + 1])] = state[o + 3]
                o += 12
            end = o
            for c in range(900):
                x, y, cell = c % 30, c // 30, grid[c]
                norec[cell] += bool(cell & 0x08 and not cell & 0x82 and (x, y) not in recs)
                # doors: as shipped, then opened
                for opened in ([False, True] if (x, y) in recs else [False]):
                    lst = bytearray(state[lv[2]:end + 12])
                    if opened:
                        for k in range(0, end - lv[2], 12):
                            lst[k + 3] = 0x0A
                    mu.mem_write(LIST, bytes(lst))
                    mu.mem_write(a6 + doors_var, struct.pack('>I', LIST))
                    mu.mem_write(a6 + view + 11, bytes([cell]))
                    mu.mem_write(a6 + word, bytes([x, y]))
                    mu.mem_write(STACK, struct.pack('>I', STOP))
                    mu.reg_write(UC_M68K_REG_A7, STACK)
                    mu.reg_write(UC_M68K_REG_A6, a6)
                    mu.emu_start(BASE + fwd, STOP, count=10000)
                    assert mu.reg_read(UC_M68K_REG_PC) == STOP
                    passes = not mu.reg_read(UC_M68K_REG_D0) & 0xFFFF
                    st = 0x0A if opened else recs.get((x, y))
                    total += 1
                    bad += passes != model(cell, st)
                    null += passes != model(cell ^ 0x02, st)
    print('cases', total, 'mismatches', bad, '| null control (bit 1 flipped):', null,
          '| door-bit cells without a record, by cell value:', dict(+norec))


if __name__ == '__main__':
    main()

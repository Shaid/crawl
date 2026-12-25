"""EOB1's committed vector sets on both programs: `EOB.EXE` as they stand, `START.EXE` (EOB2) with every data address
moved to where EOB2 keeps it. A set is listed here only when its EOB2 routine has been read and its addresses are known;
the others are not run (their records and tables are not mapped). The vectors are synthetic. Prints a table, writes
nothing. `python3 eotb2_vectors.py` (needs unicorn and both games' files)."""
import gzip, json, os, struct
from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import *
import exe

HERE = os.path.dirname(os.path.abspath(__file__))
EOB2 = os.path.join(HERE, '..', '..', '..', 'data', 'eotb2', 'dosvga', 'START.EXE')
STACK, SENTSEG, SENT = 0x9000, 0x9800, 0xfff0

# EOB1 data range -> EOB2: (start, length, EOB2 start). Block records grew from 9 to 10 bytes; characters are 0xF3 /
# 0x159 bytes (no set that reads them is run yet); items stay 14 bytes (500 records / 600).
FLAT = [(0x194b, 70, 0x2268), (0x1790, 4, 0x20e9), (0x8492, 4, 0x6684), (0xf540, 2, 0xe5c8),
        (0xfbca, 2, 0x6dd2), (0xfbcc, 2, 0x6dd4), (0xefb2, 1, 0xdf24), (0xdf4c, 1, 0xd0aa), (0x8dd0, 14 * 500, 0x71ca)]
BLOCKS1, BLOCKS2 = 0xb894, 0xa360

def mover(seeds, stride=10):
    """address in EOB1's data segment -> the same thing in EOB2's, or None"""
    def move(o):
        for a, to in seeds.items():
            if a <= o < a + 2:
                return to + o - a
        if BLOCKS1 <= o < BLOCKS1 + 9 * 1024:
            b, k = divmod(o - BLOCKS1, 9)
            return BLOCKS2 + stride * b + k
        for a, n, to in FLAT:
            if a <= o < a + n:
                return to + o - a
        return None
    return move

# set -> the routine of each program it runs, and the calls out that are stubbed: name -> (address, argument words)
# a root routine by its place in the image; `seg` must be one its near calls can reach back in
at = lambda linear, seg=None: '%04x:%04x' % ((linear >> 4, linear & 15) if seg is None else (seg, linear - 16 * seg))
SETS = {
    'rand': (None, None),
    'roll': ('182c:0458', at(0x19275)),
    'pass_': ('1d20:0040', at(0x1e2d1)),
    'move': ({'forward': '1acd:04f8', 'back': '1acd:0529', 'left': '1acd:05ba', 'right': '1acd:05ff'},
             {'forward': at(0x1bfe0, 0x1bb3), 'back': at(0x1c018, 0x1bb3), 'left': at(0x1c0a5, 0x1bb3), 'right': at(0x1c0ed, 0x1bb3)}),
    'turn': ({'left': '1acd:056c', 'right': '1acd:0593'}, {'left': at(0x1c05f, 0x1bb3), 'right': at(0x1c082, 0x1bb3)}),
    'item-make': ('1bd2:089e', at(0x1d50b)),
}
STUBS1 = {'monsters.update': ('18e6:0150', 0), 'print': ('2de7:060a', 2), 'sound': ('277d:0070', 1),
          '2aad:0480': ('2aad:0480', 0), '2414:0d63': ('2414:0d63', 0)}
STUBS2 = {'monsters.update': ('1997:033d', 0), 'print': ('31b0:0284', 2), 'sound': ('2c9f:00aa', 1),
          '2aad:0480': ('3295:0516', 0), '2414:0d63': ('27b7:0ec1', 0), 'script': ('24ec:2be9', 2)}

def lin(a):
    s, o = [int(v, 16) for v in a.split(':')]
    return s * 16 + o

class Run:
    def __init__(self, x, stubs):
        self.x, self.uc = x, Uc(UC_ARCH_X86, UC_MODE_16)
        self.uc.mem_map(0, 0x100000)
        for base, b in x.blocks():
            self.uc.mem_write(base, b)
        self.ds = struct.unpack_from('<H', x.image, 1)[0]
        # each program's own data segment under the made-up words, as the harness that made the sets has it
        self.ds0 = bytes(x.image[self.ds * 16 - x.load * 16:]).ljust(0x10000, b'\0')[:0x10000]
        self.stubs = {lin(a): (n, k) for n, (a, k) in stubs.items()}
        self.uc.hook_add(UC_HOOK_CODE, self._code)
        self.uc.hook_add(UC_HOOK_MEM_WRITE, self._write, begin=self.ds * 16, end=self.ds * 16 + 0xffff)

    def _write(self, uc, access, addr, size, value, ud):
        self.written.update(range(addr - self.ds * 16, addr - self.ds * 16 + size))

    def _code(self, uc, addr, size, ud):
        s = self.stubs.get(addr)
        if s is None:
            return
        name, _ = s
        self.calls.append(name)
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        ip, cs = struct.unpack('<HH', uc.mem_read(sp, 4))
        uc.reg_write(UC_X86_REG_AX, 0)
        uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

    def go(self, addr, args, pokes):
        """(ax, data bytes written, calls), or None when the routine does not come back"""
        uc = self.uc
        uc.mem_write(self.ds * 16, self.ds0)
        for o, b in pokes:
            uc.mem_write(self.ds * 16 + o, b)
        seg, ofs = [int(v, 16) for v in addr.split(':')]
        uc.mem_write(STACK * 16, bytes(0x10000))
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<HH', SENT, SENTSEG) + b''.join(struct.pack('<H', a & 0xffff) for a in args))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds),
                         (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        self.written, self.calls = set(), []
        try:
            uc.emu_start(seg * 16 + ofs, SENTSEG * 16 + SENT, count=200000)
        except UcError:
            return None
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != SENTSEG * 16 + SENT:
            return None
        mem = uc.mem_read(self.ds * 16, 0x10000)
        return uc.reg_read(UC_X86_REG_AX), {o: mem[o] for o in self.written}, list(self.calls)

def resolved(x, a):
    return '%04x:%04x' % x.resolve(*[int(v, 16) for v in a.split(':')])

def seed_address(x, roll):
    """the random number routine the dice call, and the two words of its seed in the order it first reads them"""
    import eotb2_map as E
    m = E.memory(x)
    s, o = x.resolve(*[int(v, 16) for v in roll.split(':')])
    for i in E.md.disasm(bytes(m[s * 16 + o:s * 16 + o + 0x200]), 0):
        if i.mnemonic == 'lcall':
            cs, co = x.resolve(*[int(v, 16) for v in i.op_str.split(', ')])
            return '%04x:%04x' % (cs, co), E.routine(m, cs * 16 + co)[1][:2]

def main():
    one, two = exe.Exe(), exe.Exe(EOB2)
    a, b = Run(one, STUBS1), Run(two, STUBS2)
    rand1, seed1 = seed_address(one, '182c:0458')
    rand2, seed2 = seed_address(two, at(0x19275))
    assert sorted(seed1) == [0x8784, 0x8786]
    seeds = dict(zip(seed1, seed2))
    print(f'{"set":10} {"cases":>5} {"EOB.EXE as recorded":>20} {"START.EXE same as EOB.EXE":>26}  notes')
    # the last line is the null control: passability with EOB2's blocks laid out 9 bytes apart as EOB1's are
    for name, (at1, at2), stride in [(n, v, 10) for n, v in SETS.items()] + [('pass_', SETS['pass_'], 9)]:
        vectors = json.loads(gzip.open(os.path.join(HERE, 'vectors', name + '.json.gz')).read())
        ours = theirs = 0
        notes = {}
        for v in vectors:
            kind = v['port'][1] if len(v['port']) > 1 and isinstance(v['port'][1], str) else None
            x1 = rand1 if name == 'rand' else resolved(one, at1[kind] if isinstance(at1, dict) else at1)
            x2 = rand2 if name == 'rand' else at2[kind] if isinstance(at2, dict) else at2
            args = [0, a.ds] if name in ('move', 'turn') else v['port'][1:]
            pokes = [(o, bytes.fromhex(h)) for o, h in v['pokes']]
            got = a.go(x1, args, pokes)
            ok = got is not None and got[0] == v.get('ax', got[0]) and all(
                got[1].get(o + i, c) == c for o, h in v['writes'] for i, c in enumerate(bytes.fromhex(h)))
            ours += ok
            # both programs are now given the same made-up state; EOB2 has no table of opposite sides (it takes the
            # direction xor 2), so EOB1 is given its own table's true contents instead of the set's random ones
            pokes = [(o, bytes([2, 3, 0, 1]) if o == 0x547e else d) for o, d in pokes]
            got = a.go(x1, args, pokes)
            move = mover(seeds, stride)
            moved = [(move(o + i), bytes([c])) for o, d in pokes for i, c in enumerate(d) if move(o + i) is not None]
            if name in ('move', 'turn'):
                args = [0, b.ds]
            other = b.go(x2, args, moved)
            if got is None or other is None:
                notes['did not return'] = notes.get('did not return', 0) + 1
                continue
            same = name in ('move', 'turn') or got[0] == other[0]       # moves and turns return nothing meant
            for o, c in got[1].items():
                t = move(o)
                if t is None:
                    same = False
                    notes['write with no EOB2 address'] = notes.get('write with no EOB2 address', 0) + 1
                else:
                    same &= other[1].get(t) == c
            if [c for c in other[2] if c != 'script'] != got[2]:
                if same:
                    notes['state alike, calls differ'] = notes.get('state alike, calls differ', 0) + 1
                missing = tuple(sorted(set(got[2]) - set(other[2])))
                if missing:
                    notes['EOB2 does not call ' + '/'.join(missing)] = notes.get('EOB2 does not call ' + '/'.join(missing), 0) + 1
                same = False
            extra = set(other[1]) - {move(o) for o in got[1]}
            if extra:
                key = 'EOB2 also writes ' + ('a block' if any(BLOCKS2 <= o < BLOCKS2 + 10240 for o in extra) else 'other words')
                notes[key] = notes.get(key, 0) + 1
            theirs += same
        label = name if stride == 10 else name + ' (null)'
        print(f'{label:10} {len(vectors):5} {ours:20} {theirs:26}  {notes or ""}')

if __name__ == '__main__':
    main()

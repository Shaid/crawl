"""EOB2's own level loader (`START.EXE`, file-image 0x6B0E5: level, sub-level) run whole under Unicorn on the user's
files, to say what a fresh level entry leaves in memory. Files are served from the game's folder; everything that
draws or loads pictures and sound is skipped. Writes `vectors/level.json`: SHA-256 of each region only, no game data.
`python3 level.py` (needs unicorn and data/eotb2/dosvga); `--calls` lists the skipped calls."""
import hashlib, json, os, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import exe

DATA = os.path.join(HERE, '..', '..', '..', 'data', 'eotb2', 'dosvga')
STACK, SENT = 0x9800, (0x9f00, 0xfff0)
PACKED, OUT, SCRIPT = 0x8000, 0x8800, 0x9000            # segments for the loader's three buffers
SUBS = (1, 3, 7, 8, 11, 16)                             # the levels whose `.INF` chains a second sub-level
SEED = 0x1234
NEW_GAME = dict(level=4, block=0xab, facing=2)          # the new-game routine at 0x1CBA6 (read from the code)

# DS regions compared: name -> (offset, length)
REGIONS = {'walls': None, 'flags': None, 'script': None,
           'wallVmp': (0x2178, 80), 'wallShape': (0x21c8, 80), 'wallSpecial': (0x2218, 80), 'wallFlags': (0x2268, 80)}

class Loader:
    def __init__(self):
        self.x = exe.Exe(os.path.join(DATA, 'START.EXE'))
        self.ds = struct.unpack_from('<H', self.x.image, 1)[0]
        self.names = {n.upper(): os.path.join(DATA, n) for n in os.listdir(DATA)}

    def load(self, level, sub=0):
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in self.x.blocks():
            uc.mem_write(base, b)
        self.files, self.opened, self.skipped, self.missing = [], [], {}, []
        for o, seg in ((0xdf3a, PACKED), (0xd0ac, OUT), (0x71c4, SCRIPT)):
            uc.mem_write(self.ds * 16 + o, struct.pack('<HH', 0, seg))
        uc.hook_add(UC_HOOK_CODE, self._code)
        uc.mem_write(self.ds * 16 + 0x6962, struct.pack('<I', SEED))       # the dice the monsters' hit points use
        sp = 0xf000
        uc.mem_write(STACK * 16 + sp, struct.pack('<HHHH', SENT[1], SENT[0], level, sub))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, sp), (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds),
                         (UC_X86_REG_CS, self.cs_of(0x6b0e5)[0]), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        self.stopped = None
        seg, ofs = self.cs_of(0x6b0e5)
        uc.emu_start(seg * 16 + ofs, SENT[0] * 16 + SENT[1], count=3_000_000)
        at = (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP)
        if at != SENT[0] * 16 + SENT[1]:
            raise RuntimeError('level %d did not return, at %x' % (level, at))
        return bytes(uc.mem_read(self.ds * 16, 0x10000))

    def cs_of(self, linear):
        """the overlay unit's segment, so that its near calls and `push cs` calls stay inside it"""
        for u in self.x.units:
            if u['seg'] * 16 <= linear < u['seg'] * 16 + len(u['code']):
                return u['seg'], linear - u['seg'] * 16
        return linear >> 4, linear & 15

    def real(self, seg, ofs):
        """far targets that run as they are: the C runtime, the far copy, the decompressor, the monster set-up"""
        return seg in (0x1000, 0x3374, 0x33ec) or (seg, ofs) in ((0x3069, 0x186), (0x18d7, 0x505)) or seg == 0x1997

    def _code(self, uc, addr, size, ud):
        b = bytes(uc.mem_read(addr, 5))
        if b[0] == 0x9a:
            ofs, seg = struct.unpack_from('<HH', b, 1)
        elif b[0] == 0xff and (b[1] >> 3 & 7) == 3:          # lcall through a pointer: never ported code here
            ofs, seg = 0, 0
        else:
            return
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        args = struct.unpack('<8H', uc.mem_read(sp, 16))
        if (seg, ofs) == (0x3374, 4) and args[3] == SCRIPT:     # the copy of the script data: its length
            self.code = args[4]
        if self.real(seg, ofs):
            return
        ax = 0
        if (seg, ofs) == (0x2dce, 0x107):                   # open(name, mode)
            name = bytes(uc.mem_read(args[1] * 16 + args[0], 16)).split(b'\0')[0].decode('latin1').upper()
            if name in self.names:
                self.files.append([open(self.names[name], 'rb').read(), 0])
                self.opened.append(name)
                ax = len(self.files) - 1
            else:
                self.missing.append(name)
                ax = 0xffff
        elif (seg, ofs) == (0x2dce, 0x44e):                 # read(handle, buffer, long count)
            h, o, s, lo, hi = args[:5]
            if h < len(self.files):
                data, at = self.files[h]
                n = min(lo | hi << 16, len(data) - at)
                uc.mem_write(s * 16 + o, data[at:at + n])
                self.files[h][1] += n
                ax = n & 0xffff
        else:
            key = '%04x:%04x' % (seg, ofs)
            self.skipped[key] = self.skipped.get(key, 0) + 1
        length = 5 if b[0] == 0x9a else 4 if b[1] >> 6 == 2 or (b[1] & 0xc7) == 6 else 3 if b[1] >> 6 == 1 else 2
        uc.reg_write(UC_X86_REG_AX, ax)
        uc.reg_write(UC_X86_REG_DX, 0)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + length)

def regions(ds):
    block = lambda b: ds[0xa360 + 10 * b:0xa360 + 10 * b + 10]
    out = {'walls': b''.join(block(b)[:4] for b in range(1024)),
           # the low three bits count monsters (their own region)
           'flags': b''.join(bytes([block(b)[4] & 0xf8, block(b)[5]]) for b in range(1024)),
           'script': b''.join(block(b)[8:10] for b in range(1024)),
           'counts': bytes(block(b)[4] & 7 for b in range(1024)),
           'monsters': ds[0x6e2a:0x6e2a + 30 * 30], 'types': ds[0xcd1a:0xcd1a + 8 * 46], 'timers': b''.join(ds[0x5bfc + 16 * i + 4:0x5bfc + 16 * (i + 1)] for i in range(6))}
    for k, v in REGIONS.items():
        if v:
            out[k] = ds[v[0]:v[0] + v[1]]
    return out

def main():
    l = Loader()
    out = []
    for level, sub in [(n, s) for n in range(1, 17) for s in range(2)]:
        if 'LEVEL%d.INF' % level not in l.names or (sub and level not in SUBS):
            continue
        ds = l.load(level, sub)
        r = regions(ds)
        monsters = sum(ds[0xa364 + 10 * b] & 7 for b in range(1024))
        r['code'] = bytes(l.uc.mem_read(SCRIPT * 16, l.code))
        out.append(dict(level=level, sub=sub, sha={k: hashlib.sha256(v).hexdigest() for k, v in r.items()}))
        print(level, 'opened', len(l.opened), 'missing', l.missing, 'squares with a monster count', monsters,
              'scripted squares', sum(1 for b in range(1024) if ds[0xa368 + 10 * b] | ds[0xa369 + 10 * b]))
        if '--calls' in sys.argv:
            print(sorted(l.skipped.items()))
    json.dump(dict(newGame=NEW_GAME, levels=out), open(os.path.join(HERE, 'vectors', 'level.json'), 'w'), indent=1)

if __name__ == '__main__':
    main()

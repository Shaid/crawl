"""Vectors for `../loop.ts`: the main loop's background sound (START.EXE 0x1CA4C to 0x1CAE8) under Unicorn on made-up
clocks, seeds and party squares; the sound request is recorded. Also the first time set before the loop (0x1C9DF).

`python3 -I ambient.py` writes `vectors/ambient.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn.x86_const import *
import exe
import script as S

def local(name):
    spec = importlib.util.spec_from_file_location('eotb2_' + name, os.path.join(HERE, name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
ST = local('strike')
ST.SEEN.update({(0x2a30, 0x14): ('sound.at', 2)})

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    ST.DS = ds
    m = ST.Machine(x, S.image_of(x) + [(ds * 16, bytes(0x10000))])
    m.unknown = set()
    uc, rng, out = m.uc, random.Random(5), []
    for n in range(360):
        start = n >= 300                                       # the setting before the loop's first pass
        at, stop = (0x1c9df, 0x1ca0a) if start else (0x1ca4c, 0x1cae8)
        clock = rng.choice((0, 5, 70000, rng.randrange(1 << 20)))
        due = max(0, clock + rng.choice((-70000, -1, 0, 1, 70000, -rng.randrange(1, 300))))
        pokes = [(0x6684, struct.pack('<I', clock)), (0xef2a, struct.pack('<I', due)),
                 (0x6962, struct.pack('<I', rng.randrange(1 << 32))), (0x6dd2, struct.pack('<H', rng.randrange(1024)))]
        uc.mem_write(ds * 16, m.data)
        for o, b in pokes:
            uc.mem_write(ds * 16 + o, b)
        m.calls, m.written = [], set()
        for reg, val in ((UC_X86_REG_SS, S.STACK), (UC_X86_REG_SP, 0xe000), (UC_X86_REG_BP, 0xf000), (UC_X86_REG_DS, ds),
                         (UC_X86_REG_ES, ds), (UC_X86_REG_CS, 0x1c00), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        uc.emu_start(at, stop, count=100_000)
        assert (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == stop
        now = uc.mem_read(ds * 16, 0x10000)
        out.append(dict(start=start, pokes=[[o, b.hex()] for o, b in pokes], written=[[o, now[o]] for o in sorted(m.written)], calls=m.calls))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'ambient.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    from collections import Counter
    print('vectors', len(out), Counter(c[1] for v in out for c in v['calls']), 'unmodelled', sorted(m.unknown))

if __name__ == '__main__':
    main()

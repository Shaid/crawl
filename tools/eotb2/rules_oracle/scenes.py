"""Vectors for `../scenes.ts`: START.EXE's scene in which a companion asks to join (0x6D16C) and its raising of the dead
(0x6D835), with what both use to take a companion in (0x6CF1B, 0x6CE67), under Unicorn on the made-up state of
`strike.py`. The companions' records, the items and the answers are made up; texts, menus, sounds and pictures are
stubbed and only counted.

`python3 -I scenes.py` writes `vectors/scenes.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import *
import exe
import script as S

def local(name):
    spec = importlib.util.spec_from_file_location('eotb2_' + name, os.path.join(HERE, name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
ST = local('strike')
ST.REAL.update({(0x1e24, 0x6e9), (0x1e24, 0x212)})

UNIT = 0x6c80
JOIN_SCENE, RAISE = 0x6d16c - UNIT * 16, 0x6d835 - UNIT * 16
MEETINGS = {'join': JOIN_SCENE, 'second': 0x6d1a2 - UNIT * 16, 'third': 0x6d230 - UNIT * 16}
MENU, NEAR_QUIET = 0x6cc2a, (0x6c9dd, 0x6cb3e, 0x6ca2c)
# calls of this unit's own scenes into the runtime and the pictures
ST.SEEN.update({(0x2c9f, 0xaa): ('sound', 1)})
ST.QUIET.update({(0x1000, 0x7ff2), (0x18d7, 0x657), (0x18d7, 0x4d2)})
ST.REAL.add((0x18d7, 0x505))                                       # the dice
NPCS = 0x347a0

answer = [0]                                                      # the answers to come, one for each menu
menus = []

def far_return(uc):                                               # `push cs; call`
    sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
    ip, cs = struct.unpack('<HH', uc.mem_read(sp, 4))
    uc.reg_write(UC_X86_REG_SP, uc.reg_read(UC_X86_REG_SP) + 4)
    uc.reg_write(UC_X86_REG_CS, cs)
    uc.reg_write(UC_X86_REG_IP, ip)
    return sp

def quiet(uc, addr, size, ud):
    far_return(uc)

def menu(uc, addr, size, ud):
    sp = far_return(uc)
    base, count = struct.unpack('<HH', uc.mem_read(sp + 4, 4))
    menus.append(count & 0xff)
    uc.reg_write(UC_X86_REG_AX, answer[min(len(menus), len(answer)) - 1])

def companions():
    rng, out = random.Random(7), bytearray()
    for n in range(6):
        rec = bytearray(0x159)
        rec[0] = n; rec[1] = 1
        rec[2:6] = bytes((65 + n, 66, 67, 0))                    # a made-up name
        rec[0x15] = rng.randrange(3, 19)
        struct.pack_into('<hh', rec, 0x1b, 20 + n, 30 + n)
        rec[0x22] = rng.randrange(8); rec[0x24] = 0xff - n
        for s in (rng.randrange(2), 16 + rng.randrange(5)):
            struct.pack_into('<H', rec, 0xdd + 2 * s, rng.choice((0, 41, 42, 43, 44)))
        out += rec
    return bytes(out)

def case(rng, kind):
    mem, _ = ST.case(rng, 'hand')
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    r, pick = rng.randrange, rng.choice
    count = r(1, 6)                                              # never a full party: whom to drop is not ported
    there = rng.sample(range(6), count)
    for c in range(6):
        at = 0xe608 + 0x159 * c
        w8(at + 1, pick((1, 1, 1, 3)) if c in there else 0)
        dead = kind == 'raise' and r(3) == 0
        w16(at + 0x1b, 0xfff6 if dead else pick((3, 30, 0, 0xfffb)))
        for s in range(27): w16(at + 0xdd + 2 * s, 0)
        for s in rng.sample(range(27), r(0, 5)): w16(at + 0xdd + 2 * s, r(1, 40))
        w16(at + 0x35, 0xf800); w16(at + 0x37, ST.DS)
    for i in range(1, 60):
        rec = 0x71ca + 14 * i
        for k in range(14): w8(rec + k, r(256) if k < 2 else 0)
        bones = r(5) == 0
        w8(rec + 4, 0x21 if bones else pick((1, 2, 0x1f)))
        w8(rec + 13, r(1, 7) if bones else r(8))
        w16(rec + 6, 0xffff if i > 44 else 0xfffe)
    # a few records free for the copies, the companions' items among the others
    for i in (41, 42, 43, 44): w16(0x71ca + 14 * i + 6, pick((0xfffe, 0xfffe, 0xfffe, 0xffff)))
    w16(0x6dd4, r(4)); w16(0x6962, r(65536)); w16(0x6964, r(65536))
    w16(0x6dd6, pick((0, 0, r(1, 40)))); w8(0x6655, pick((0, 0, 1)))
    w16(0x6e26, pick((0, 0, 4))); w16(0x6e28, 0); w8(0x62a5, 0)
    w8(0xe5c0, 0)
    return mem

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    ST.DS = ds
    npcs = companions()
    image = S.image_of(x)
    m = ST.Machine(x, image + [(ds * 16, bytes(0x10000)), (NPCS, npcs)])
    m.unknown = set()
    for a in NEAR_QUIET:
        m.uc.hook_add(UC_HOOK_CODE, quiet, begin=a, end=a)
    m.uc.hook_add(UC_HOOK_CODE, menu, begin=MENU, end=MENU)
    # the portraits' loader, through a pointer in the data segment: a bare far return
    m.uc.mem_write(0x90000, b'\xcb')
    rng, out, failed = random.Random(71), [], {}
    while len(out) < 400:
        kind = ('join', 'raise', 'second', 'third')[0 if len(out) < 100 else 1 if len(out) < 240 else 2 if len(out) < 320 else 3]
        mem = case(rng, kind)
        answer[:] = [rng.randrange(4)] if kind == 'raise' else [rng.randrange(2), rng.randrange(2)]
        del menus[:]
        pokes = dict(mem)
        for o in (0x6592,):
            pokes.update({o: 0, o + 1: 0, o + 2: 0x00, o + 3: 0x90})
        try:
            res = m.call(ST.MM.runs(pokes), (UNIT, RAISE if kind == 'raise' else MEETINGS[kind]), [])
        except Exception as e:
            failed[str(e)] = failed.get(str(e), 0) + 1
            continue
        if res is None or (kind == 'raise' and answer[0] >= menus[0]):
            failed[kind] = failed.get(kind, 0) + 1
            continue
        out.append(dict(mem=ST.MM.runs(mem), kind=kind, answer=answer[0], answers=list(answer), menus=list(menus), written=res))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'scenes.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(dict(npcs=list(npcs), cases=out), separators=(',', ':')).encode())
    print('vectors', len(out), 'dropped', failed, 'unmodelled', sorted(m.unknown))

if __name__ == '__main__':
    main()

"""Vectors for `../scenes.ts`: START.EXE's scene in which a companion asks to join (0x6D16C) and its raising of the dead
(0x6D835), with what both use to take a companion in (0x6CF1B, 0x6CE67), under Unicorn on the made-up state of
`strike.py`. The companions' records, the items and the answers are made up; texts, menus, sounds and pictures are
stubbed and only counted. Further: a full party (whom to drop, 0x1E67C), the camp's Drop Character (0x65020), the
choice of a member (0x6D41D), the levels that 0x2797D gives the chosen one and the joining of 0x27A38.

`python3 -I scenes.py` writes `vectors/scenes.json.gz` and `scenes-party.json.gz` (needs unicorn and data/eotb2/dosvga)."""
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
ST.REAL.update({(0x1e24, 0x6e9), (0x1e24, 0x212), (0x1e24, 0x43c), (0x18d7, 0x82f), (0x3af4, 0x34), (0x3af4, 0x4d)})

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

def carried(rng, mem):
    """distinct things for every member, a ring of arrows in some quivers, and a ring on the party's square"""
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    free = list(range(1, 40))
    rng.shuffle(free)
    def ring(items, head, block):
        for n, i in enumerate(items):
            rec = 0x71ca + 14 * i
            w16(rec + 8, items[(n + 1) % len(items)]); w16(rec + 10, items[n - 1]); w16(rec + 6, block)
        w16(head, items[0] if items else 0)
    def take(n):
        return [free.pop() for _ in range(min(n, len(free)))]
    for c in range(6):
        at = 0xe608 + 0x159 * c
        for s in range(27): w16(at + 0xdd + 2 * s, 0)
        for s, i in zip(rng.sample([s for s in range(27) if s != 16], 5), take(rng.randrange(6))):
            w16(at + 0xdd + 2 * s, i); w16(0x71ca + 14 * i + 6, 0xfffe)
        ring(take(rng.choice((0, 0, 1, 2, 3))), at + 0xfd, 0xfffe)
    block = mem[0x6dd2] | mem[0x6dd2 + 1] << 8
    ring(take(rng.choice((0, 0, 1, 2))), 0xa360 + 10 * block + 6, block)
    for k in range(16): w8(0x2342 + k, rng.randrange(4))

def case(rng, kind, count=None):
    mem, _ = ST.case(rng, 'hand')
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    r, pick = rng.randrange, rng.choice
    count = count or r(1, 6)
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

def inside(m, mem, at, stop):
    """a stretch of the scene dispatcher (0x27975 on): from `at` to where its cases meet"""
    uc = m.uc
    uc.mem_write(m.ds * 16, m.data)
    for o, b in ST.MM.runs(mem):
        uc.mem_write(m.ds * 16 + o, bytes(b))
    m.calls, m.written = [], set()
    for reg, val in ((UC_X86_REG_SS, S.STACK), (UC_X86_REG_SP, 0xe000), (UC_X86_REG_BP, 0xf000), (UC_X86_REG_DS, m.ds),
                     (UC_X86_REG_ES, m.ds), (UC_X86_REG_CS, 0x24ec), (UC_X86_REG_EFLAGS, 2)):
        uc.reg_write(reg, val)
    uc.emu_start(at, stop, count=400_000)
    if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != stop:
        return None
    now = uc.mem_read(m.ds * 16, 0x10000)
    return [[o, now[o]] for o in sorted(m.written)]

def party(m, rng, out, failed):
    """the cases of the scenes that need a full party, a choice or experience"""
    rnd, pick = rng.randrange, rng.choice
    plan = [('full', 70), ('raisefull', 50), ('camp', 90), ('choose', 40), ('bless', 90), ('return', 40)]
    for kind, want in plan:
        made = 0
        while made < want:
            mem = case(rng, 'raise' if kind == 'raisefull' else 'join',
                       6 if kind in ('full', 'raisefull') else rnd(1, 7) if kind in ('camp', 'choose', 'bless') else pick((3, 5, 6, 6)))
            def w8(o, v): mem[o] = v & 0xff
            def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
            carried(rng, mem)
            member = None
            for c in range(6):
                at = 0xe608 + 0x159 * c
                if kind in ('choose', 'camp'):
                    w16(at + 0x1b, pick((3, 30, 0, 0xfffb, 0xfff6)))
            if kind == 'raisefull':
                # bones in the first member's pack, so that there is a companion to raise
                bones = 50
                rec = 0x71ca + 14 * bones
                w8(rec + 4, 0x21); w8(rec + 13, rnd(1, 7)); w16(rec + 6, 0xfffe)
                w16(0xe608 + 0xdd + 4, bones)
                w8(0xe609, 1)
            if kind == 'bless':
                member = rnd(6)
                w8(0x6d7c, member)
                at = 0xe608 + 0x159 * member
                w8(at + 1, 1)
                for k in range(3):
                    w8(at + 0x26 + k, rnd(1, 6))
                    w16(at + 0x29 + 4 * k, rnd(65536)); w16(at + 0x2b + 4 * k, pick((0, 0, 0, 1)))
            if kind == 'camp':
                member = rnd(6)
                w16(0xcbc4, 0xf200); w16(0xcbc6, m.ds)
            answer[:] = [rnd(7)] if kind == 'return' else [0, rnd(7)] if kind == 'full' else [rnd(4), rnd(7)] if kind == 'raisefull' else [rnd(7) if kind == 'choose' else 0, rnd(7)]
            del menus[:]
            pokes = dict(mem)
            pokes.update({0x6592: 0, 0x6593: 0, 0x6594: 0, 0x6595: 0x90})
            if kind == 'choose':
                alive = sum(1 for c in range(6) if mem.get(0xe608 + 0x159 * c + 1, 0) & 1 and
                            -10 < struct.unpack('<h', bytes((mem.get(0xe608 + 0x159 * c + 0x1b, 0), mem.get(0xe608 + 0x159 * c + 0x1c, 0))))[0])
                answer[:] = [rnd(alive + 1)]
            try:
                if kind == 'full':
                    res = m.call(ST.MM.runs(pokes), (UNIT, JOIN_SCENE), [])
                elif kind == 'raisefull':
                    res = m.call(ST.MM.runs(pokes), (UNIT, RAISE), [])
                elif kind == 'camp':
                    res = m.call(ST.MM.runs(pokes), (0x6502, 0), [member])
                elif kind == 'choose':
                    res = m.call(ST.MM.runs(pokes), (UNIT, 0x6d41d - UNIT * 16), [])
                elif kind == 'bless':
                    res = inside(m, pokes, 0x2797d, 0x27a8b)
                else:
                    res = inside(m, pokes, 0x27a38, 0x27a8b)
            except Exception as e:
                failed[kind + ' ' + str(e)] = failed.get(kind + ' ' + str(e), 0) + 1
                if sum(failed.values()) > 200: raise
                continue
            if res is None or (kind == 'raisefull' and answer[0] >= menus[0]):
                failed[kind] = failed.get(kind, 0) + 1
                if sum(failed.values()) > 400: raise SystemExit(str(failed))
                continue
            out.append(dict(mem=ST.MM.runs(mem), kind=kind, member=member, answer=answer[0], answers=list(answer), menus=list(menus), written=res))
            made += 1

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
    more = []
    party(m, random.Random(72), more, failed)
    for name, cases in (('scenes', out), ('scenes-party', more)):          # two files, to keep each small
        with gzip.GzipFile(os.path.join(HERE, 'vectors', name + '.json.gz'), 'w', mtime=0) as f:
            f.write(json.dumps(dict(npcs=list(npcs), cases=cases), separators=(',', ':')).encode())
    print('vectors', len(out), len(more), 'dropped', failed, 'unmodelled', sorted(m.unknown))

if __name__ == '__main__':
    main()

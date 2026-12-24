#!/usr/bin/env python3
"""Check the cheat menu's hooks in Unicorn: tools/wizardry6/oracle/.venv/bin/python scripts/crypt_cheats/verify.py <exe before the patch> <exe after it>

1. All cheats off: from every hook to where the original code goes on, random registers and memory; registers, stack and data must end the same as before the patch.
2. Each cheat on: what it should do, and (null control) that it does not happen with the cheat off.
3. The menu itself with scripted clicks. The game's drawing and waiting routines are stand-ins.
"""
import random, struct, sys
from unicorn import Uc, UC_ARCH_X86, UC_MODE_32, UC_HOOK_CODE
from unicorn.x86_const import *

R = {n: globals()['UC_X86_REG_' + n.upper()] for n in ('eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp')}
SP, RET = 0x700800, 0x6FF000


class M:
    def __init__(s, path):
        b = open(path, 'rb').read(); s.u = u = Uc(UC_ARCH_X86, UC_MODE_32); u.mem_map(0x400000, 0x200000); u.mem_map(0x6F0000, 0x20000)
        for i in range(struct.unpack_from('<H', b, 0xE6)[0]):
            vs, va, rs, ro = struct.unpack_from('<4I', b, 0x1E0 + 40 * i)
            u.mem_write(0x400000 + va, b[ro:ro + rs])
        s.stubs, s.log = {}, []; u.hook_add(UC_HOOK_CODE, s.code)
        s.base = bytes(u.mem_read(0x400000, 0x200000))
    def reset(s): s.u.mem_write(0x400000, s.base); s.log = []
    def code(s, u, a, n, _):
        if a in s.stubs:
            e = u.reg_read(UC_X86_REG_ESP); k, fn = s.stubs[a]; args = [s.r32(e + 4 + 4 * i) for i in range(k)]
            s.log.append((hex(a), *args)); v = fn(*args) if fn else 0x5A5A5A5A
            for r in (UC_X86_REG_ECX, UC_X86_REG_EDX): u.reg_write(r, 0xDEAD)
            u.reg_write(UC_X86_REG_EAX, (v or 0) & 0xFFFFFFFF); u.reg_write(UC_X86_REG_EFLAGS, 2)
            u.reg_write(UC_X86_REG_EIP, s.r32(e)); u.reg_write(UC_X86_REG_ESP, e + 4)
    def r32(s, a): return int.from_bytes(s.u.mem_read(a, 4), 'little')
    def r16(s, a): return int.from_bytes(s.u.mem_read(a, 2), 'little', signed=True)
    def w16(s, a, v): s.u.mem_write(a, struct.pack('<H', v & 0xFFFF))
    def run(s, a, stop, regs=None, stack=()):
        for n, r in R.items(): s.u.reg_write(r, (regs or {}).get(n, 0))
        s.u.reg_write(UC_X86_REG_EFLAGS, 2); s.u.mem_write(0x6F0000, bytes(0x20000)); s.u.reg_write(UC_X86_REG_ESP, SP)
        for i, v in enumerate(stack): s.u.mem_write(SP + 4 * i, struct.pack('<I', v & 0xFFFFFFFF))
        s.u.mem_write(RET, b'\x90' * 4); s.stop = None
        hit = []; h = s.u.hook_add(UC_HOOK_CODE, lambda u, a_, n, _: (hit.append(a_), u.emu_stop()) if a_ in stop else None)
        s.u.emu_start(a, 0, count=2_000_000); s.u.hook_del(h); assert hit, f'{a:#x} never got to {[hex(x) for x in stop]}'
        return hit[0]
    def state(s):
        e = s.u.reg_read(UC_X86_REG_ESP)
        return ([s.u.reg_read(r) for r in R.values()], e, bytes(s.u.mem_read(e, 0x80)), bytes(s.u.mem_read(0x430000, 0x49000)), list(s.log))


old, new = M(sys.argv[1]), M(sys.argv[2]); rng = random.Random(7); REC = lambda k: 0x474828 + 0xA8 * k
for m in (old, new): m.stubs = {0x424300: (1, None), 0x402B40: (1, lambda p: 5), 0x416F30: (0, None), 0x423F80: (2, None)}
# hook, where the original goes on
SITES = [(0x402947, {RET}), (0x41BA6E, {0x41BA73}), (0x424360, {0x424367}), (0x415382, {0x415388}), (0x415431, {0x415438}), (0x424BF0, {RET}), (0x411AD0, {0x411AD5}),
         (0x417E00, {0x417E10}), (0x419661, {0x419673}), (0x419F34, {0x419F3C}), (0x42196B, {0x421973}), (0x421BD3, {0x421BDA})]
new.stubs[0x4027D0] = (2, None); n = 0
for a, stop in SITES:
    for t in range(60):
        regs = {r: rng.getrandbits(32) for r in R}
        if a == 0x415431: regs['eax'] = 0xA8 * rng.randrange(4)
        if a in (0x419F34, 0x42196B): regs['ecx'] = regs['eax'] = 5 * rng.randrange(1, 900)
        if a == 0x419F34: regs['ecx'], regs['eax'] = 5 * rng.randrange(1, 900), rng.getrandbits(16)
        if a == 0x421BD3: regs['edi'] = 20 * rng.randrange(1, 900)
        stack = [RET, rng.randrange(4), rng.randrange(-200, 200), rng.randrange(-200, 200), rng.randrange(-200, 200)] if a in (0x424BF0, 0x424360) else [RET] + [rng.getrandbits(32) for _ in range(6)]
        data = bytearray(rng.randbytes(0x2A0))
        for k in range(4):
            struct.pack_into('<hhhhh', data, 0xA8 * k + 0x4E, rng.choice([0, 5, 40]), 60, *(rng.choice([0, 3, 990, 1005, 4990]) for _ in range(3))); data[0xA8 * k + 0x68] = data[0xA8 * k + 0x64] = 12
        res = []
        for m in (old, new):
            m.reset(); m.u.mem_write(0x474828, bytes(data)); m.u.mem_write(0x46BD68, random.Random(t).randbytes(20 * 900)); m.u.mem_write(0x474AFD, bytes([t % 5])); m.w16(0x474800, t % 4)
            m.run(a, stop, regs, stack); st = m.state()
            if a in (0x402947, 0x411AD0): st = (st[0][4:], *st[1:4], [x for x in st[4] if x[0] != '0x4027d0'])        # scratch registers after a call; the new line
            if a == 0x41BA6E: st = ([st[0][0], *st[0][4:]], *st[1:])
            res.append(st)
        assert res[0][1:] == res[1][1:] and res[0][0] == res[1][0], f'{a:#x} differs with the cheats off (try {t})'; n += 1
print(f'cheats off: {n} runs over {len(SITES)} hooks equal to the unpatched program')

# the switches, set through the menu itself
clicks, text = [], []
S = lambda a: bytes(new.u.mem_read(a, 40)).split(b'\0')[0].decode()
new.stubs.update({0x40CC10: (5, None), 0x402800: (2, lambda p, r: text.append((r, S(p)))), 0x4027D0: (2, lambda p, r: text.append((r, S(p)))), 0x402860: (0, None), 0x402880: (0, None), 0x402A90: (1, lambda c: clicks.pop(0)), 0x40CBB0: (1, lambda k: 4)})
def menu(*c):
    """Esc, CHEATS, the clicks, BACK, then RESUME (5)"""
    clicks[:] = [*c, 7]; pages = [7, 5]; text.clear(); new.stubs[0x402B40] = (1, lambda p: pages.pop(0))
    new.run(0x41BA6E, {0x41BA73}, stack=[2]); assert new.u.reg_read(UC_X86_REG_EAX) & 0xFFFF == 5 and not clicks and not pages
def party(m, hp=10):
    for k in range(4):
        r = REC(k); m.u.mem_write(r, bytes(0xA8)); m.u.mem_write(r + 0x4E, struct.pack('<5h', hp if k != 3 else 0, 50, 100, 100, 100)); m.u.mem_write(r + 0x5E, b'\3'); m.u.mem_write(r + 0x67, b'\x0c'); m.u.mem_write(r + 0x97, b'\2\0\0\2')
        m.u.mem_write(r + 0x49, bytes([1, 2, 3, 4, 5]))
def check(name, on, off): assert on is True and off is False, (name, on, off); print(f'{name}: on works, off does not')
def both(name, item, f):
    r = []
    for sw in (True, False):
        new.reset(); party(new)
        if sw: menu(item)
        r.append(f())
    check(name, *r)
both('infinite health, a blow', 1, lambda: new.run(0x424360, {RET, 0x424367}, stack=[RET, 1, 9999, 4, 1]) == RET and new.r16(REC(1) + 0x4E) == 10)
both('infinite health, possession', 1, lambda: new.run(0x415382, {0x41558C, 0x415388}) == 0x41558C)
both('infinite health, stone', 1, lambda: new.run(0x415431, {0x41558C, 0x415438}) == 0x41558C)
both('infinite health, topped up; the dead stay dead', 1, lambda: (new.run(0x411AD0, {0x411AD5}), [new.r16(REC(k) + 0x4E) for k in range(4)])[1] == [50, 50, 50, 0])
both('no food or rest, a loss', 2, lambda: (new.run(0x424BF0, {RET}, stack=[RET, 1, -5, -6, -7]), [new.r16(REC(1) + o) for o in (0x52, 0x54, 0x56)])[1] == [100, 100, 100])
both('no food or rest, topped up', 2, lambda: (new.run(0x411AD0, {0x411AD5}), [new.r16(REC(1) + o) for o in (0x52, 0x54, 0x56)])[1] == [5000, 5000, 10000])
def cast(a, stop, stack=()):
    new.w16(0x474800, 2); new.u.mem_write(0x474AFD, b'\1'); new.w16(0x474ACE, 1); new.run(a, stop, stack=stack); return bytes(new.u.mem_read(REC(2) + 0x49, 5)) == bytes([1, 2, 3, 4, 5])
both('endless spells', 3, lambda: cast(0x417E00, {0x417E66}, [RET, 0]))
both('endless spells, the refresh cast', 3, lambda: cast(0x419661, {RET}, [1, 0x1234, RET]))
for a, stop, reg, idx in ((0x419F34, 0x419F3C, 'eax', 'ecx'), (0x42196B, 0x421973, 'esi', 'eax'), (0x421BD3, 0x421BDA, 'esi', 'edi')):
    def blow():
        o = 0x46BD70 + 20 * 33; new.w16(o, 300); new.run(a, {stop}, {idx: 20 * 33 if idx == 'edi' else 5 * 33, reg: 7}); v = new.r16(o); assert v in (0, 293); return v == 0
    both(f'one hit kills, {a:#x}', 4, blow)
new.reset(); party(new); menu(5); assert [new.r16(REC(k) + 0x4E) for k in range(4)] == [50, 50, 50, 0] and new.u.mem_read(REC(0) + 0x97, 4) == bytes(4); print('heal the party: living members full, poison and disease gone')
new.reset(); party(new); menu(6); r = REC(0); assert new.u.mem_read(r + 0x5E, 1) == b'\4' and new.r32(r + 0xA0) == 1024 and new.r16(r + 0x50) == new.r16(r + 0x4E) + 40 > 57 and new.u.mem_read(REC(3) + 0x5E, 1) == b'\3'; print('gain a level: level 4, the experience for it, more hit points; the dead do not')
new.reset(); menu(1, 1, 2); page = [t for _, t in text[-8:]]; assert [t.split()[-1] for t in page[1:5]] == ['OFF', 'ON', 'OFF', 'OFF'], page
for r, t in text[-8:]: print(f'  row {r:2}: {t}'); assert len(t) <= 24

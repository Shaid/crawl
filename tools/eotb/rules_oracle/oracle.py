"""Unicorn 16-bit oracle for single routines of the retail DOS `EOB.EXE` -> committed vectors.

  EOB_PY=../../mm2/rules_oracle/.venv/bin/python ./gen_vectors.sh
The data segment starts as the file's own DGROUP (constants stay the user's), every state field a unit reads is then
overwritten with synthetic random values; a vector records those values, the script (synthetic), the calls out and the
memory writes. No byte of the user's files is in a vector. Calls into code that is not ported are stubs: they log their
arguments and return the next of the vector's `ret` values."""
import gzip, json, os, random, struct, sys
from unicorn import *
from unicorn.x86_const import *
from exe import Exe

X = Exe()
DS = struct.unpack_from('<H', X.image, 1)[0]
SCRIPT, STACK, SENT = 0x8000, 0x9000, 0xfff0
SENTSEG = 0x9800

# name -> (linear-independent address "seg:ofs" as in the disassembly (root) or unit, number of argument words)
STUBS = {
    'monsters.update': ('18e6:0150', 0), 'monster.move': ('18e6:0297', 4), 'monster.create': ('18e6:1505', 10),
    'items.remove': ('1bd2:02b9', 4), 'items.place': ('1bd2:01d0', 5), 'items.count': ('1bd2:0385', 5),
    'items.make': ('1bd2:089e', 1), 'object.throw': ('1bd2:07de', 6), 'items.deleteHand': ('1bd2:0106', 2),
    'items.delete': ('1bd2:04aa', 2), 'items.identify': ('1bd2:040e', 2), 'object.spell': ('1ef3:097b', 5),
    'screen.closeB': ('1ef3:2541', 2), 'screen.closeA': ('1acd:01e3', 2), 'hand.item': ('1d1c:02dc', 0),
    'char.test': ('1d1c:0163', 2), 'hand.set': ('17a9:010c', 1), 'print': ('2de7:060a', 2),
    'text.open': ('2bbe:0307', 0), 'text.close': ('2bbe:0332', 0), 'sound': ('277d:0070', 1), 'sound.at': ('277d:0106', 2),
    'sound.door': ('277d:00f3', 1), 'damage.a': ('1de8:0adb', 2), 'damage.b': ('1de8:09b9', 2),
    'party.experience': ('1de8:0c2b', 1), 'level.leave': ('65e5:19f7', 0), 'level.store': ('65e5:11af', 1),
    'level.load': ('65e5:0a7c', 1), 'screen.fade': ('182c:051b', 7), 'screen.draw': ('679a:2039', 0),
    '2414:0d63': ('2414:0d63', 0), 'hit': ('182c:0a5d', 0), 'hit.door': ('2a72:02a6', 0),
    '2aad:0480': ('2aad:0480', 0), 'special': ('69a0:1a82', 1),
}

def lin(a):
    s, o = [int(v, 16) for v in a.split(':')]
    return s * 16 + o

class Emu:
    def __init__(self):
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in X.blocks():
            uc.mem_write(base, b)
        base = DS * 16
        self.ds0 = bytes(X.image[base - X.load * 16:]).ljust(0x10000, b'\0')[:0x10000]
        self.stubs = {}
        for name, (addr, n) in STUBS.items():
            self.stubs[lin(addr)] = (name, n)
        self.code_hook = uc.hook_add(UC_HOOK_CODE, self._code)
        uc.hook_add(UC_HOOK_MEM_WRITE, self._write, begin=base, end=base + 0xffff)
        self.hit_shape = 0x10280 if False else None

    def rw(self, lin_):
        return struct.unpack('<H', self.uc.mem_read(lin_, 2))[0]

    def _write(self, uc, access, addr, size, value, ud):
        for i in range(size):
            self.written.add(addr - DS * 16 + i)

    def _code(self, uc, addr, size, ud):
        self.count += 1
        s = self.stubs.get(addr)
        if s is None:
            return
        name, n = s
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        args = [self.rw(sp + 4 + 2 * i) for i in range(n)]
        if name == 'print' and args[1] == STACK:          # a text built on the stack: record its bytes
            raw = bytes(uc.mem_read(STACK * 16 + args[0], 5))     # a colour control string: keep only the two colours
            name, args = 'print.color', [raw[1], raw[3]]
        if name == 'object.spell':
            args[0] &= 0xff                                  # AL only is set by the caller
        self.calls.append([name, args])
        ax = self.rets.pop(0) if self.rets else 0
        uc.reg_write(UC_X86_REG_AX, ax)
        ip, cs = self.rw(sp), self.rw(sp + 2)
        uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
        uc.reg_write(UC_X86_REG_CS, cs)
        uc.reg_write(UC_X86_REG_IP, ip)

    def run(self, addr, args, pokes, script=b'', rets=(), keep=False, until=None, bp=0, stack=()):
        """far call of `addr` with word args; returns (ax, writes, calls)"""
        uc = self.uc
        if not keep:   # keep: a second call on the memory the first one left
            uc.mem_write(DS * 16, self.ds0)
            for o, b in pokes:
                uc.mem_write(DS * 16 + o, bytes.fromhex(b))
            uc.mem_write(SCRIPT * 16, bytes(0x10000))
            uc.mem_write(SCRIPT * 16, script)
        uc.mem_write(STACK * 16, bytes(0x10000))
        before = bytes(uc.mem_read(DS * 16, 0x10000))
        seg, ofs = [int(v, 16) for v in addr.split(':')]
        sp = 0xf000
        frame = struct.pack('<HH', SENT, SENTSEG) + b''.join(struct.pack('<H', a & 0xffff) for a in args)
        uc.mem_write(STACK * 16 + sp, frame)
        uc.reg_write(UC_X86_REG_SS, STACK)
        uc.reg_write(UC_X86_REG_SP, sp)
        for o, b in stack:                     # a stretch of a routine: the locals it was to have set up
            uc.mem_write(STACK * 16 + o, b)
        uc.reg_write(UC_X86_REG_BP, bp)
        uc.reg_write(UC_X86_REG_DS, DS)
        uc.reg_write(UC_X86_REG_ES, DS)
        uc.reg_write(UC_X86_REG_CS, seg)
        uc.reg_write(UC_X86_REG_EFLAGS, 2)
        self.written, self.calls, self.rets, self.count = set(), [], list(rets), 0
        end = SENTSEG * 16 + SENT if until is None else until      # `until`: a stretch of a routine, run to there
        uc.emu_start(seg * 16 + ofs, end, count=getattr(self, "limit", 4000000))
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != end:
            raise RuntimeError('did not return')
        after = bytes(uc.mem_read(DS * 16, 0x10000))
        runs = []
        for o in sorted(self.written):
            if runs and o == runs[-1][0] + len(runs[-1][1]):
                runs[-1][1].append(after[o])
            else:
                runs.append([o, bytearray([after[o]])])
        return uc.reg_read(UC_X86_REG_AX), [[o, bytes(b).hex()] for o, b in runs], self.calls

# ------------------------------------------------------------------ synthetic state
BLOCKS, WF, WS, SHAPE = 0xb894, 0x194b, 0x1905, 0x18bf

def poke(o, *bs):
    return [o, bytes(b & 255 for b in bs).hex()]

def w16(o, v):
    return poke(o, v, v >> 8)

def block(b, walls, flags=0, items=0, script=0):
    return poke(BLOCKS + 9 * b, *walls, flags, items, items >> 8, script, script >> 8)

def wall_tables(r):
    """random property bytes for the 70 wall numbers; flag bits 0 (passable), 3 (door), 4 (open), 5 (closed) matter"""
    flags = [r.choice([0, 1, 2, 3, 7, 8, 9, 0x18, 0x19, 0x28, 0x29, r.randrange(256)]) for _ in range(70)]
    special = [r.choice([0, 0, 1, 2, 3, 4, 6]) for _ in range(70)]
    return [poke(WF, *flags), poke(WS, *special), poke(SHAPE, *[r.randrange(4) for _ in range(70)])]

def world(r, blocks):
    p = wall_tables(r)
    # constant tables of the executable the units read: replaced, so that no byte of them reaches a vector
    p += [poke(0x1790, *[r.choice([0xe0, 1, 0x20, 0xff]) for _ in range(4)]), poke(0x547e, *r.sample([0, 1, 2, 3], 4)),
          poke(0x5a40, *[r.randrange(4) for _ in range(12)]), poke(0x1231, *[r.randrange(64) for _ in range(16)])]
    for b in blocks:
        p.append(block(b, [r.randrange(70) for _ in range(4)], r.choice([0, 0, 0, 1, 2, 4, 8, 0x10, 0xf8, r.randrange(256)])))
    p += [w16(0x8784, r.randrange(65536)), w16(0x8786, r.randrange(65536))]
    p += [w16(0x8492, r.randrange(65536)), w16(0x8494, r.randrange(3))]
    return p

def door_state(r, b):
    busy = r.choice([0, 0, 1])
    return [w16(0x5c6c, 5), w16(0x5c6e, 0), w16(0x5c74, r.choice([b, b, r.randrange(1024)])),
            poke(0x5c76, r.choice([1, 0xff]), busy), poke(0xdf4c, 0),
            poke(0xa9c8, *sum(([v & 255, v >> 8] for v in [r.choice([b, r.randrange(1024)])] + [r.randrange(1024) for _ in range(14)]), []))]

# ------------------------------------------------------------------ units
def u_rand(r):
    return dict(addr='1000:55b7', args=[], pokes=[w16(0x8784, r.randrange(65536)), w16(0x8786, r.randrange(65536))], port=['rand'])

def u_roll(r):
    a = [r.choice([0, 1, 2, 3, 6, 20, 127, 128, 255]), r.choice([0, 1, 4, 6, 8, 20, 100, 127, 200]), r.randrange(256)]
    s = [w16(0x8784, r.randrange(65536)), w16(0x8786, r.randrange(65536))]
    return dict(addr='182c:0458', args=a, pokes=s, port=['roll'] + a)

def u_pass(r):
    b, d = r.randrange(1024), r.randrange(4)
    n = [(b + o) & 0x3ff for o in (-32, 1, 32, -1)]
    p = world(r, n)
    return dict(addr='1d20:0040', args=[b, d], pokes=p, port=['passable', b, d])

def u_move(r):
    how, ofs = r.choice([('forward', '04f8'), ('back', '0529'), ('left', '05ba'), ('right', '05ff')])
    b, d = r.randrange(1024), r.randrange(4)
    p = world(r, [(b + o) & 0x3ff for o in (-32, 1, 32, -1)] + [b])
    # no scripts on these blocks: the interpreter has its own unit
    p += [w16(0xfbca, b), w16(0xfbcc, d), w16(0xf540, r.randrange(65536))]
    return dict(addr='1acd:' + ofs, args=[0, DS], pokes=p, port=['move', how])

def u_turn(r):
    how, ofs = r.choice([('left', '056c'), ('right', '0593')])
    return dict(addr='1acd:' + ofs, args=[0, DS], pokes=[w16(0xfbcc, r.randrange(4))], port=['turn', how])

def u_door(r):
    b = r.randrange(1024)
    what, ofs = r.choice([('openDoor', '222e:0154'), ('closeDoor', '222e:01d9'), ('toggleDoor', '222e:0271'), ('doorStep', '2414:03b4')])
    p = world(r, [b]) + door_state(r, b)
    args = [b]
    if what == 'toggleDoor':
        args.append(r.choice([0xffff, 0, 1, 2, 3]))
    return dict(addr=ofs, args=args, pokes=p, port=[what] + args)

def u_click(r):
    b, d = r.randrange(1024), r.randrange(4)
    t = (b + (-32, 1, 32, -1)[d]) & 0x3ff
    p = world(r, [t]) + door_state(r, t) + [w16(0xfbca, b), w16(0xfbcc, d), w16(0xefd2, 0x40)]
    return dict(addr='222e:0933', args=[0, 0, 0] , pokes=p, rets=[r.randrange(2) for _ in range(3)], port=['click'])

def u_force(r):
    """222e:0325 with a made-up strength table and party"""
    b, side = r.randrange(1024), r.randrange(4)
    p = world(r, [b]) + door_state(r, b) + [w16(0xefd2, r.choice([0x40, 0x40, 1])), poke(0x8784, *[r.randrange(256) for _ in range(4)]),
                                             poke(0x59b0, *[v for _ in range(32) for v in (r.choice([0, 2, 5, 10, 18, 25]), 0)])]
    if r.random() < 0.3:                      # the other sort of stuck wall
        p.append(poke(BLOCKS + 9 * b + side, 0x1e))
    for c in range(6):
        o = 0xf580 + 0xf3 * c
        p += [poke(o + 1, r.choice([0, 1, 1, 1])), poke(o + 0x1b, r.choice([20, 20, 0, 0xfb])), poke(o + 0xd, r.randint(3, 18)), poke(o + 0xf, r.choice([0, 0, 30, 100]))]
    return dict(addr='222e:0325', args=[b, side], pokes=p, rets=[r.randrange(2)], port=['force', b, side])

VM_OPS = list(range(0xe6, 0x100))

def le(v):
    return [v & 255, (v >> 8) & 255]

def gen_eval(r, b):
    """a well formed postfix condition"""
    def operand():
        k = r.choice(['lit', 'lit', 0xf7, 0xf5, 0xf3, 0xf2, 0xf1, 0xf0, 0xef, 0xed, 0xe9, 0xe7, 0xe0, 0xdd, 0xdc, 0xdb, 0xda, 0xf4, 0xe6])
        if k == 'lit':
            return [r.choice([r.randrange(128), r.randrange(3), r.randrange(3)])]   # equal operands must occur
        x = r.choice([b, r.randrange(1024)])
        if k == 0xf7: return [k] + le(x)
        if k == 0xf5: return [k, r.choice([0xff, r.randrange(40)])] + le(x)
        if k == 0xf3: return [k] + le(x)
        if k == 0xf2: return [k] + le(r.randrange(100)) + le(x)
        if k == 0xf1: return [k] + le(x)
        if k in (0xf0, 0xef): return [k, r.randrange(32)]
        if k == 0xe9: return [k, r.randrange(4)] + le(x)
        if k == 0xe7: return [k, r.choice([0xe1, 0xf5, 0x10])]
        if k == 0xdd: return [k, r.randrange(6)]
        if k == 0xdc: return [k, r.randrange(256)]
        if k == 0xdb: return [k, r.randrange(1, 6), r.randrange(1, 20), r.randrange(256)]
        return [k]
    out = operand()
    for _ in range(r.randrange(3)):
        out += operand() + [r.choice([0xff, 0xfe, 0xfd, 0xfc, 0xfb, 0xfa, 0xf9, 0xf8])]
    return out

def instr(r, op, b, base):
    """one instruction at script offset `base`; jump targets stay inside the program's end area"""
    x = r.choice([b, r.randrange(1024)])
    s = lambda *v: list(v)
    if op == 0xff:
        sub = r.choice([0xf7, 0xe9, 0xed, r.randrange(256)])
        if sub == 0xf7: return s(op, sub, *le(x), r.randrange(70))
        if sub == 0xe9: return s(op, sub, *le(x), r.randrange(4), r.randrange(70))
        if sub == 0xed: return s(op, sub, r.randrange(4))
        return s(op, sub)
    if op == 0xfe:
        sub = r.choice([0xea, 0xf7, 0x01])
        if sub == 0xea: return s(op, sub, *le(x))
        if sub == 0xf7: return s(op, sub, *le(x), r.randrange(70), r.randrange(70))
        return s(op, sub)
    if op in (0xfd, 0xfc, 0xe7): return s(op, *le(x))
    if op == 0xfb: return s(op, *[r.randrange(256) for _ in range(14)])
    if op == 0xfa:
        sub = r.choice([0xe8, 0xf3, 0xf5, 0xf1])
        if sub == 0xf1: return s(op, sub, *le(x))
        return s(op, sub, *le(x), *le(r.randrange(1024)))
    if op == 0xf9: return s(op, r.choice([0xff, 0, 1, 2, 3, 4, 5]), *le(x), r.randrange(4))
    if op == 0xf8: return s(op, *[r.randrange(32, 127) for _ in range(r.randrange(12))], 0, r.randrange(256), r.randrange(256))
    if op == 0xf7:
        sub = r.choice([0xef, 0xf0, 0xf3, 0xe4, 0x02])
        if sub in (0xef, 0xf0): return s(op, sub, r.randrange(32))
        if sub == 0xf3: return s(op, sub, r.randrange(30), r.randrange(8))
        return s(op, sub)
    if op == 0xf6: return s(op, r.randrange(256), *le(r.choice([0, x])))
    if op == 0xf5: return s(op, r.choice([0xef, 0xf0, 1]), r.randrange(32))
    if op == 0xf4: return s(op, r.choice([0xff, 0, 1, 5]), r.randrange(256))
    if op == 0xf3: return s(op, r.choice([0xff, 0, 1, 5]), r.randrange(1, 8), r.choice([0, 4, 6, 8]), r.randrange(20))
    if op in (0xf2, 0xef): return s(op, *le(0x300 + r.randrange(4)))
    if op in (0xf1, 0xf0): return s(op)
    if op == 0xee: return s(op, *gen_eval(r, b), 0xee, *le(0x300 + r.randrange(4)))
    if op == 0xed:
        mode = r.choice([0xff, 0xfe, r.randrange(1, 40)])
        if mode == 0xff: return s(op, mode)
        return s(op, mode, *le(x))
    if op == 0xec: return s(op, 0, r.randrange(1, 13), *le(x), r.choice([0xff, 0, 1, 2, 3]))
    if op == 0xeb: return s(op, 0xe2, *le(r.randrange(65536)))
    if op == 0xea: return s(op, *le(r.randrange(400)), *le(r.choice([x, 0xffff])), r.randrange(5))
    if op == 0xe9: return s(op, r.choice([0xdf, 0xec]), r.randrange(40), 0, *le(x), r.randrange(4), r.randrange(2))
    if op == 0xe8: return s(op, r.choice([0xf1, 0xf5, 2]), r.randrange(8))
    if op == 0xe6: return s(op, r.randrange(256))
    raise ValueError(op)

def party_state(r, b):
    p = []
    for c in range(6):
        base = 0xf580 + 0xf3 * c
        p.append(poke(base + 1, 1 if c == 0 else r.choice([0, 1, 1, 3, 2])))
        p.append(poke(base + 0x1f, r.randrange(12), r.randrange(12)))
        p.append(w16(base + 0xe3, r.choice([0, 4, 1])))
        inv = [r.choice([0, 0, r.randrange(1, 60)]) for _ in range(27)]
        p.append(poke(base + 0x77, *sum(([v, 0] for v in inv), [])))
    for i in range(60):
        p.append(poke(0x8dd2 + 14 * i, *[r.randrange(256), r.randrange(30), r.randrange(20), r.randrange(4)] + [r.randrange(256) for _ in range(10)]))
    p.append(poke(0x181f, *[r.choice([0, 15, 20, 1]) for _ in range(40)]))
    for i in range(30):
        p.append(poke(0x8a82 + 0x1c * i, *[r.randrange(256), r.randrange(256)] + le(r.choice([b, r.randrange(1024)])) + [r.randrange(256) for _ in range(24)]))
    for i in range(10):
        p.append(poke(0xdd2c + 0x12 * i, r.choice([0, 1, 2]), 0, 0, 0, *le(r.choice([b, r.randrange(1024)])), 0, r.randrange(4)))
    return p

def u_vm(r, op=None):
    op = op or r.choice(VM_OPS)
    b = r.randrange(1024)
    start = r.randrange(0x40, 0x200)
    prog = instr(r, op, b, start)
    if r.random() < 0.25:
        prog += instr(r, r.choice([0xff, 0xf7, 0xf5, 0xf6, 0xee, 0xef, 0xf8]), b, 0)
    if r.random() < 0.3:
        prog = [r.choice([0x00, 0x41, 0x80, 0xe5, 0xc0])] + prog       # bytes that are not opcodes are skipped
    script = bytearray(0x400)
    script[start:start + len(prog)] = bytes(prog)
    script[start + len(prog)] = 0xf1
    script[0x300:0x304] = b'\xf1\xf1\xf1\xf1'      # jump / call targets end the program
    if op == 0xf0:
        script[start:start + 2] = bytes([0xf0, 0xf1])
    d = r.randrange(4)
    flags = r.choice([1, 2, 4, 8, 0x10, 0x20, 0x40])
    p = world(r, [b] + [r.randrange(1024) for _ in range(3)])
    blockflags = r.randrange(256)
    p.append(block(b, [r.randrange(70) for _ in range(4)], blockflags, 0, start))
    p += door_state(r, b) + [poke(0x811b, r.randrange(256)), poke(0x811d, r.randrange(256))]
    if op in (0xee, 0xf9, 0xe7, 0xfa):
        p += party_state(r, b)
    party = r.choice([b, r.randrange(1024)])
    level = r.randrange(1, 13)
    p += [w16(0xfbc8, level), w16(0xfbca, party), w16(0xfbcc, d), w16(0xfbce, r.choice([0, 1])),
          w16(0xfbd4 + 4 * level, r.randrange(65536)), w16(0xfbd6 + 4 * level, r.randrange(65536)),
          w16(0xfc04, r.randrange(65536)), w16(0xfc06, r.randrange(65536)),
          w16(0xa9ee, r.randrange(3)), w16(0xf50e, r.choice([0, 0, 1, 2, 10]) if op != 0xf0 else r.choice([0, 1])),
          poke(0xfb44, r.choice([0, 0, 1])), poke(0xa99a, r.randrange(6)), poke(0xf3b9, r.choice([0, 1])),
          poke(0xf43d, r.randrange(256)), w16(0xf540, r.randrange(65536))]
    for i in range(12):                                    # return addresses point at an end opcode
        p.append(poke(0xf444 + 4 * i, 0x00, 0x03, SCRIPT & 255, SCRIPT >> 8))
    p += [w16(0x8dca, 0), w16(0x8dcc, SCRIPT)]
    rets = [r.choice([0, 0, r.randrange(1, 60)]) for _ in range(8)]
    if op == 0xfa:                                         # the item list must run out
        rets = [r.randrange(1, 60), 0, 0, 0]
    return dict(addr='222e:1da8', args=[b, flags], pokes=p, script=script.hex(), rets=rets, port=['run', b, flags])

UNITS = dict(rand=u_rand, roll=u_roll, pass_=u_pass, move=u_move, turn=u_turn, door=u_door, click=u_click, vm=u_vm, force=u_force)

def main():
    unit, out, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
    emu = Emu()
    r = random.Random(1000 + list(UNITS).index(unit))
    vectors, failed = [], 0
    for i in range(n):
        v = u_vm(r, VM_OPS[i % len(VM_OPS)]) if unit == 'vm' else UNITS[unit](r)
        try:
            ax, writes, calls = emu.run(v.pop('addr'), v.pop('args'), v['pokes'], bytes.fromhex(v.get('script', '')), v.get('rets', ()))
        except (UcError, RuntimeError) as e:
            failed += 1
            continue
        if unit == 'force':   # the unit builds two lines of the game's text in a scratch buffer: they stay out of the file
            writes = [w for w in writes if not 0xfe6e <= w[0] < 0xfeee]
        v.update(ax=ax, writes=writes, calls=calls)
        vectors.append(v)
    with gzip.GzipFile(out, 'wb', mtime=0) as f:
        f.write(json.dumps(vectors, separators=(',', ':')).encode())
    print(unit, len(vectors), 'vectors', failed, 'not run', os.path.getsize(out), 'bytes')

if __name__ == '__main__':
    main()

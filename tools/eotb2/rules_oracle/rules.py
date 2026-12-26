"""Vectors for `../remake/rules.ts`: EOB2's passability, party steps, turns, doors, door timer and wall clicks, run in
`START.EXE` under Unicorn on made-up state. Calls into graphics, sound, text, scripts, monsters and hit tests are
stubbed and recorded. No game data: `vectors/rules.json.gz` holds only what the script made up and what the routines
wrote. `python3 rules.py` (needs unicorn and data/eotb2/dosvga/START.EXE)."""
import gzip, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
from unicorn import UcError
from unicorn.x86_const import *
import exe
import eotb2_vectors as V

START = os.path.join(HERE, '..', '..', '..', 'data', 'eotb2', 'dosvga', 'START.EXE')
BLOCKS, FLAGS, SPECIAL, SHAPE = 0xa360, 0x2268, 0x2218, 0x21c8
# name -> (far address, argument words); 0x24FC8 is reached by a near call with cs pushed, the same frame
STUBS = {'monsters.update': ('1997:033d', 0), 'print': ('31b0:0284', 2), 'sound': ('2c9f:00aa', 1), 'screen': ('3295:0516', 0),
         'screen.compass': ('27b7:0ec1', 0), 'script': ('24ec:2be9', 2), 'sound.door': ('2a30:0000', 1),
         'timer.on': ('27b7:066d', 2), 'hit': ('24ec:0108', 1), 'hit.button': ('18d7:0ad7', 4), 'hit.door': ('3269:0213', 4)}

class Run(V.Run):
    def __init__(self, x):
        stubs = dict(STUBS)
        super().__init__(x, stubs)
        self.argc = {V.lin(a): k for a, k in stubs.values()}
        # zero but for the click routine's own table of handler addresses, which is code and not part of any vector
        at = self.ds * 16 - x.load * 16 + 0x5a75
        self.ds0 = bytes(0x5a75) + bytes(x.image[at:at + 40]) + bytes(0x10000 - 0x5a75 - 40)
        self.rets = {}
        self.forcing = False

    def _code(self, uc, addr, size, ud):
        s = self.stubs.get(addr)
        if s is None:
            return
        name, k = s
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        words = struct.unpack('<%dH' % (2 + k), uc.mem_read(sp, 4 + 2 * k))
        # only the arguments that say something: not text pointers' segments, not hit-test rectangles
        args = [] if name.startswith('hit.') else [words[2]] if name == 'print' else list(words[2:])
        if self.forcing and name == 'hit.button':
            # forcing asks about the doorway with the other copy of the rectangle test
            name = 'hit.door'
        self.calls.append([name] + args)
        uc.reg_write(UC_X86_REG_AX, self.rets.get(name, 0))
        uc.reg_write(UC_X86_REG_SP, (uc.reg_read(UC_X86_REG_SP) + 4) & 0xffff)
        uc.reg_write(UC_X86_REG_CS, words[1])
        uc.reg_write(UC_X86_REG_IP, words[0])

# wall numbers used by the made-up levels and what each may be
def state(rng, op):
    mem = {}
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    walls = [0, 1, 2, 3, 4, 5, 6, 0x1a, 0x4a, 60, 75]
    flags = {w: rng.randrange(256) for w in walls}
    flags[0] = rng.choice([1, 7, 1, 0])
    door = op in ('open', 'close', 'toggle', 'tick', 'click', 'force')
    if door:
        # walls 10..17: one door's stages, closed to open, as the original chains them
        base = [8 | (0x20 if i == 0 else 0x10 | 1 if i == 4 else 4) for i in range(5)]
        for i, f in enumerate(base):
            flags[10 + i] = f if rng.random() < 0.9 else rng.randrange(256) | 8
            flags[20 + i] = flags[10 + i] & ~8
        flags[9] = 0x20; flags[15] = 0x10 | 1
    for w, f in flags.items():
        w8(FLAGS + w, f)
    w8(0x5a2a, 0x20); w8(0x5a2b, 0); w8(0x5a2c, 0x10)
    for o, v in zip(range(0x20e9, 0x20ed), (-32, 1, 32, -1)):
        w8(o, v)
    party, d = rng.randrange(1024), rng.randrange(4)
    w16(0x6dd2, party); w16(0x6dd4, d)
    step = lambda b, dr: (b + (-32, 1, 32, -1)[dr]) & 0x3ff
    target = step(party, d) if rng.random() < 0.85 else rng.randrange(1024)
    def block(b, ws, mon=0, fl=0):
        for k in range(4):
            w8(BLOCKS + 10 * b + k, ws[k])
        w16(BLOCKS + 10 * b + 4, mon | fl)
        w16(BLOCKS + 10 * b + 8, rng.randrange(1, 4000))
    for dr in range(4):
        t = step(party, dr)
        block(t, [rng.choice(walls) for _ in range(4)], rng.choice([0, 0, 0, 1, 4]), rng.choice([0, 0x80, 0x1f8, 0xff00]))
    block(party, [rng.choice(walls) for _ in range(4)])
    w16(0x5a28, rng.choice([0, 1, 2, 3, 4])); w16(0xe5c8, rng.randrange(0x10000))
    for i in range(5):
        w16(0x9346 + 6 * i, target if rng.random() < 0.15 else 0)
        w16(0x9346 + 6 * i + 2, rng.randrange(0x10000))
    if op in ('pass', 'move') and rng.random() < 0.4:
        dr = rng.randrange(4)
        ws = [0x4a] * 4
        block(step(party, dr), ws)
        if rng.random() < 0.7:
            w16(0x9346 + 6 * rng.randrange(5), step(party, dr))
    args = {}
    if door:
        stage = rng.randrange(10, 15)
        side = rng.randrange(2)
        ws = [rng.choice([1, 2, 3]) for _ in range(4)]
        ws[side] = ws[side ^ 2] = stage
        if side:
            ws[0] = 1; w8(FLAGS + 1, flags[1] & ~8); ws[2] = stage if rng.random() < 0.5 else ws[2]
            ws[side] = ws[side ^ 2] = stage
        if op in ('click', 'force'):
            target = step(party, d)
        block(target, ws, 1 if rng.random() < 0.1 else 0)
        args['block'] = target
        others = [b for b in (rng.randrange(1, 1024) for _ in range(3))]
        for b in others:
            block(b, [rng.randrange(11, 14)] * 4)
        for i in range(3):
            busy = rng.choice([0, 0, target, others[i]])
            if op == 'tick':
                busy = rng.choice([0, target if i == 0 else others[i], others[i]])
            w16(0x929c + 3 * i, busy); w8(0x929e + 3 * i, rng.choice([1, 0xff]))
        for i in range(15):
            w16(0x9446 + 2 * i, target if rng.random() < 0.05 else rng.randrange(1024))
    if op == 'click':
        t = step(party, d)
        if rng.random() < 0.6:
            w = rng.choice([1, 2, 3, 4, 5, 6])
            for k in range(4):
                w8(BLOCKS + 10 * t + k, w)
        else:
            w = mem[BLOCKS + 10 * t + (d ^ 2)]
        w8(SPECIAL + w, rng.choice([0, 1, 1, 2, 3, 4, 6, 7, 8, 9]))
        w8(SHAPE + w, rng.randrange(0, 20))
    if op == 'force':
        # a door without a button (special 5), made-up members, strengths, chances and dice
        t = step(party, d)
        w = mem[BLOCKS + 10 * t + (d ^ 2)]
        w8(SPECIAL + w, 5)
        w8(SHAPE + w, rng.randrange(0, 20))
        if rng.random() < 0.15:
            for k in range(4):
                if mem[BLOCKS + 10 * t + k] == w:
                    w8(BLOCKS + 10 * t + k, 0x33)
            w8(FLAGS + 0x33, flags[w]); w8(SPECIAL + 0x33, 5); w8(SHAPE + 0x33, 1)
        for c in range(6):
            m = 0xe608 + 0x159 * c
            w8(m + 1, rng.choice([1, 1, 1, 0, 9]))
            w16(m + 0x1b, rng.choice([20, 20, 0, -3, -10, 1]))
            w8(m + 0x0d, rng.randrange(3, 22)); w8(m + 0x0f, rng.randrange(0, 100))
        for k in range(19):
            w16(0x5a2d + 2 * k, rng.randrange(0, 21))
        w16(0xdf4c, rng.choice([0x40, 0x10, 0x20]))
        for k in range(4):
            w8(0x6962 + k, rng.randrange(256))
    return mem, args

def runs(mem):
    out = []
    for o in sorted(mem):
        if out and out[-1][0] + len(out[-1][1]) == o:
            out[-1][1].append(mem[o])
        else:
            out.append([o, [mem[o]]])
    return [[o, bytes(b).hex()] for o, b in out]

def main():
    x = exe.Exe(START)
    run = Run(x)
    at = V.at
    ops = {'pass': (at(0x1e2d1), 400), 'move': (None, 400), 'turn': (None, 40), 'open': (at(0x252e6, 0x24ec), 250),
           'close': (at(0x252f9, 0x24ec), 250), 'toggle': (at(0x25326, 0x24ec), 250), 'tick': (at(0x27f68), 200),
           'click': (at(0x259e1, 0x24ec), 500), 'force': (at(0x259e1, 0x24ec), 250)}
    MOVES = {'forward': at(0x1bfe0, 0x1bb3), 'back': at(0x1c018, 0x1bb3), 'left': at(0x1c0a5, 0x1bb3), 'right': at(0x1c0ed, 0x1bb3)}
    out, lost, lostby = [], 0, {}
    for op, (addr, count) in ops.items():
        rng = random.Random('eotb2 ' + op)
        for n in range(count):
            mem, extra = state(rng, op)
            v = dict(op=op)
            run.rets = {k: rng.randrange(2) for k in ('hit', 'hit.button', 'hit.door')} if op in ('click', 'force') else {}
            a, args = addr, []
            run.forcing = op == 'force'
            if op == 'pass':
                d = rng.randrange(4)
                party = mem[0x6dd2] | mem[0x6dd3] << 8
                frm = party if rng.random() < 0.8 else rng.randrange(1024)
                v.update(block=frm, dir=d); args = [frm, d]
            elif op in ('move', 'turn'):
                v['how'] = rng.choice(['forward', 'back', 'left', 'right'] if op == 'move' else ['left', 'right'])
                a = MOVES[v['how']] if op == 'move' else at(0x1c05f if v['how'] == 'left' else 0x1c082, 0x1bb3)
                args = [0, run.ds]
            elif op in ('open', 'close', 'toggle'):
                v['block'] = extra['block']; args = [extra['block'], 0xffff]
            elif op in ('click', 'force'):
                args = [0]
            pokes = runs(mem)
            got = run.go(a, args, [(o, bytes.fromhex(h)) for o, h in pokes])
            if got is None:
                lost += 1
                lostby[op] = lostby.get(op, 0) + 1
                continue
            v.update(pokes=pokes, rets=run.rets, writes=runs(got[1]), calls=got[2])
            if op in ('pass', 'click', 'force'):
                v['ax'] = got[0]
            out.append(v)
    path = os.path.join(HERE, 'vectors', 'rules.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print(lostby, len(out), "vectors,", lost, 'did not return ->', os.path.getsize(path), 'bytes')

if __name__ == '__main__':
    main()

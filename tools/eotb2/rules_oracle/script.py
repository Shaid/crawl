"""Vectors for `../remake/script.ts`: EOB2's script run loop (`START.EXE` 0x27AA9 and its handlers) under Unicorn.

  synthetic  made-up scripts, walls and flags; `vectors/script.json.gz` holds them with what the program wrote
  retail     every scripted square of every level of the user's files, run from a fresh entry; only SHA-256 of the
             state left behind goes to `vectors/script-levels.json`

Items, monsters, characters, damage, sound, pictures and level loading are stubbed (calls recorded). `python3 script.py`
(needs unicorn and data/eotb2/dosvga)."""
import gzip, hashlib, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)                                 # our level.py before the first game's
from unicorn import Uc, UcError, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import *
import exe
import level as L

SCRIPT, STACK, SENT = 0x9000, 0x9800, (0x9f00, 0xfff0)
# far calls that run as they are: the C runtime, the far copy, the interpreter's own unit, step / passable / redraw /
# string table, and the dice
REAL = {(0x1e24, 5), (0x1e24, 0x12f), (0x1e24, 0x91), (0x1e24, 0x869), (0x18d7, 0x505),
        # the item pointer: read, store, put
        (0x1e24, 0x352), (0x1e24, 0x37c), (0x18ae, 0x197)}
REAL |= {(0x1e24, 0x6e9), (0x1e24, 0x1be), (0x1e24, 0xbbc), (0x1e24, 0x148),     # is a member there; rings; who carries
         (0x20e2, 0x2afb), (0x20e2, 0x84a)}                                    # what a death clears; a spell let fly
REAL |= {(0x1e24, 0x212)}                                     # scene kind 5: things leave the party
REAL_SEG = (0x1cbe, 0x1f55, 0x1b54, 0x1997, 0x2a68)            # the item lists; members; class tables; monsters; distance
ASK, SAY = (0x3af4, 0xac), (0x3af4, 0x2f)                     # the two dialogue screens
# calls recorded in a vector: name and how many argument words say something
SEEN = {(0x31b0, 0x284): ('print', 1), (0x2c9f, 0xaa): ('sound', 1), (0x2a30, 0x14): ('sound.at', 2), (0x2a30, 0): ('sound.door', 1),
        (0x27b7, 0x66d): ('timer.on', 2), (0x3ae3, 0x7f): ('level.load', 2), (0x1997, 0x33d): ('monsters.update', 0),
        (0x27b7, 0xec1): ('screen.compass', 0),
        ASK: ('dialogue.ask', 7), SAY: ('dialogue.say', 3)}

class Machine:
    def __init__(self, x, image):
        """`image` = [(linear address, bytes)]: the program, or a level as the loader left it"""
        self.x, self.ds, self.image = x, struct.unpack_from('<H', x.image, 1)[0], image
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        # the program is written once (rewriting code makes the emulator translate it again); each run restores the data
        for base, b in image:
            uc.mem_write(base, b)
        self.data = bytes(uc.mem_read(self.ds * 16, 0x10000))
        uc.hook_add(UC_HOOK_CODE, self._code)
        for low, high in ((0x27659, 0x276a0), (0x27900, 0x27980)):       # the two waits on the clock: let it run there
            uc.hook_add(UC_HOOK_CODE, self._tick, begin=low, end=high)
        uc.hook_add(UC_HOOK_MEM_WRITE, self._write, begin=self.ds * 16, end=self.ds * 16 + 0xffff)

    def _tick(self, uc, addr, size, ud):
        for at in (self.ds * 16 + 0x667c, self.ds * 16 + 0x6684):      # the game clock and the timers' clock
            uc.mem_write(at, ((struct.unpack('<I', uc.mem_read(at, 4))[0] + 1) & 0xffffffff).to_bytes(4, 'little'))

    def _write(self, uc, access, addr, size, value, ud):
        if 0xf16e <= addr - self.ds * 16 < 0xf16e + 80:          # the buffer a message is put together in
            return
        self.written.update(range(addr - self.ds * 16, addr - self.ds * 16 + size))

    def _code(self, uc, addr, size, ud):
        b = bytes(uc.mem_read(addr, 5))
        if b[0] == 0x9a:
            ofs, seg = struct.unpack_from('<HH', b, 1)
            length = 5
        elif b[0] == 0xff and (b[1] >> 3 & 7) == 3:          # through a pointer: the handler table, or a picture routine
            seg, ofs, length = 0, 0, 4 if b[1] >> 6 == 2 or (b[1] & 0xc7) == 6 else 3 if b[1] >> 6 == 1 else 2
        else:
            return
        if seg in (0x1000, 0x3374, 0x24ec) or seg in REAL_SEG or (seg, ofs) in REAL:
            return
        sp = (uc.reg_read(UC_X86_REG_SS) << 4) + uc.reg_read(UC_X86_REG_SP)
        args = struct.unpack('<8H', uc.mem_read(sp, 16))
        if (seg, ofs) in SEEN:
            name, n = SEEN[(seg, ofs)]
            self.calls.append([name] + list(args[:n]))
        uc.reg_write(UC_X86_REG_AX, self.reply() if (seg, ofs) == ASK else 0)
        uc.reg_write(UC_X86_REG_DX, 0)
        uc.reg_write(UC_X86_REG_IP, uc.reg_read(UC_X86_REG_IP) + length)

    def reply(self):
        """the answer to a question: one for every question, or a list of them in order (the last one stays)"""
        if not isinstance(self.answer, list):
            return self.answer
        return self.answer.pop(0) if len(self.answer) > 1 else self.answer[0]

    def run(self, pokes, script, block, flags, answer=1):
        """(data bytes written, calls), or None when the routine does not come back"""
        uc = self.uc
        uc.mem_write(self.ds * 16, self.data)
        for o, b in pokes:
            uc.mem_write(self.ds * 16 + o, b)
        uc.mem_write(self.ds * 16 + 0x71c4, struct.pack('<HH', 0, SCRIPT))
        if script is not None:
            uc.mem_write(SCRIPT * 16, bytes(0x10000))
            uc.mem_write(SCRIPT * 16, script)
        seg, ofs = self.x.resolve(0x24ec, 0x2be9) if hasattr(self.x, 'resolve') else (0x24ec, 0x2be9)
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<HHHH', SENT[1], SENT[0], block, flags))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, self.ds), (UC_X86_REG_ES, self.ds),
                         (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        self.written, self.calls, self.answer = set(), [], answer
        try:
            uc.emu_start(seg * 16 + ofs, SENT[0] * 16 + SENT[1], count=400_000)
        except UcError:
            return None
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != SENT[0] * 16 + SENT[1]:
            return None
        mem = uc.mem_read(self.ds * 16, 0x10000)
        return {o: mem[o] for o in self.written}, list(self.calls)

# ---- made-up scripts ----
def word(v):
    return bytes([v & 0xff, v >> 8 & 0xff])

def expression(rng, blocks, depth=0):
    if depth < 2 and rng.random() < 0.5:
        return expression(rng, blocks, depth + 1) + expression(rng, blocks, depth + 1) + bytes([0x100 - rng.randrange(1, 9)])
    b = rng.choice(blocks)
    if rng.random() < 0.3:
        return character(rng, blocks)
    if rng.random() < 0.3:                                        # questions about items
        word_ = bytes(rng.choice(b'abcde') for _ in range(rng.randrange(1, 3))) + b'\0'
        sub = rng.choice([0x100 - 31, 0x100 - 11, 0x100 - 10, 0x100 - 48, 0x100 - 49, 7])
        held = bytes([0x100 - 25, sub]) + (bytes([len(word_)]) + word_ if sub in (0x100 - 48, 0x100 - 49) else b'')
        return rng.choice([
            bytes([0x100 - 11, rng.choice([0, 1]), rng.choice([0xff, rng.randrange(5)])]) + word(b),
            bytes([0x100 - 14]) + word(rng.randrange(1, 16)) + word(b), held, held,
            bytes([0x100 - 41, rng.choice([0x100 - 11, 0x100 - 31, 0x100 - 10, 0x100 - 36, 7])])])
    return rng.choice([
        bytes([0x100 - 46]) + word(rng.choice([0, 1, 2, 3, b, rng.randrange(0x10000)])),
        bytes([0x100 - 9]) + word(b), bytes([0x100 - 23, rng.randrange(4)]) + word(b),
        bytes([0x100 - 15, rng.randrange(0xf0)]) + word(b), bytes([0x100 - 16, rng.randrange(32)]),
        bytes([0x100 - 17, rng.randrange(32)]), bytes([0x100 - 19]), bytes([0x100 - 28]), bytes([0x100 - 32]),
        bytes([0x100 - 37, rng.randrange(1, 4), rng.randrange(2, 9), rng.randrange(3)]),
        bytes([rng.randrange(100)]) + bytes([0x100 - 19]),       # a small byte pushes nothing
    ])

def instruction(rng, blocks, base, depth):
    """one instruction placed at offset `base` of the script"""
    b = rng.choice(blocks)
    level = lambda: rng.choice([bytes([0xeb]), bytes([0, rng.choice([CASE['level'], CASE['level'], rng.randrange(1, 17)])])])
    if rng.random() < 0.25:                                       # instructions about items
        o2 = rng.choice([7, 19, 22, 22, 25, 6])
        o, w, r = bytes([0x100 - o2]), word(b), rng.randrange
        if o2 == 7:
            return o + bytes([rng.choice([0xff, r(6)])]) + w + bytes([r(4)])
        if o2 == 19:
            return o + rng.choice([bytes([0xff]), bytes([0xfe]) + w, bytes([r(5)]) + w])
        if o2 == 22:
            mask = r(8)
            return (o + word(r(1, 16)) + word(rng.choice([b, 0xffff, 0xfffe])) + bytes([r(4), mask])
                    + bytes(r(20) for _ in range(bin(mask).count('1'))))
        if o2 == 25:
            return o + rng.choice([w, word(CASE['party'])])
        # items never go from a block to itself on this level: the program would not come back
        other = rng.choice([x for x in blocks[:-1] if x != b])
        head = bytes([0x100 - 31]) + word(rng.choice([0xffff, r(5)])) if r(2) else bytes([0x100 - 11])
        return o + head + level() + w + level() + word(other)
    op = rng.choice([1, 1, 2, 2, 3, 4, 5, 6, 6, 8, 9, 9, 10, 11, 11, 12, 13, 18, 18, 18, 20, 20, 21, 23, 24, 27, 28, 29]
                    + ([14, 17] if depth < 2 else []))
    o = bytes([0x100 - op])
    w, r = word(b), rng.randrange
    if op == 1:
        return o + rng.choice([bytes([0x100 - 23]) + w + bytes([r(4), r(1, 7)]), bytes([0x100 - 9]) + w + bytes([r(7)]), bytes([0x100 - 19, r(4)]), bytes([r(100)])])
    if op == 2:
        return o + rng.choice([bytes([0x100 - 23]) + w + bytes([r(4), r(5), r(5)]), bytes([0x100 - 22]) + w, bytes([0x100 - 9]) + w + bytes([r(5), r(5)]), bytes([r(100)])])
    if op in (3, 4):
        return o + w
    if op == 5:                                                   # a monster appears
        return o + bytes([r(256), r(2)]) + w + bytes([r(5), r(4), r(4), r(2), r(11), r(5)]) + word(r(600)) + word(r(600))
    if op == 6:
        return o + rng.choice([bytes([0x100 - 24]) + w + word(rng.choice(blocks[:-2])), bytes([0x100 - 13]) + w + word(rng.choice(blocks[:-2]))])
    if op == 8:
        return o + word(r(4)) + bytes([r(16), r(256)])
    if op == 9:
        return o + rng.choice([bytes([0x100 - 17, r(32)]), bytes([0x100 - 16, r(32)]), bytes([0x100 - 28]), bytes([0x100 - 47]),
                               bytes([0x100 - 13, r(30), r(8)])])
    if op == 10:
        return o + bytes([r(60)]) + rng.choice([word(0), w])
    if op == 11:
        sub = rng.choice([0x100 - 17, 0x100 - 16, 0x100 - 28, 0x100 - 47])
        return o + bytes([sub, r(32)]) if sub in (0x100 - 17, 0x100 - 16) else o + bytes([sub])   # the next byte is read again
    if op == 12:
        return o + bytes([rng.choice([0xff, r(6)]), rng.randrange(-20, 30) & 0xff])
    if op == 13:                                                  # who, dice, flags, saving throw, what a save does
        return o + bytes([rng.choice([0xff, r(6)]), r(1, 5), r(1, 9), r(6), rng.choice([0, 4, 8, 2, 6, 0x80, 0x90, 0x94]), rng.choice([0, 1, 2, 3, 4, 5]), r(4)])
    if op == 14:                                                  # jump over a few bytes that must not run
        junk = bytes([0x100 - 9, 0x100 - 16, r(32)])
        return o + word(base + 3 + len(junk)) + junk
    if op == 17:                                                  # call: the routine sits behind a jump over it
        body = bytes([0x100 - 9, 0x100 - 16, r(32), 0x100 - 16])
        return o + word(base + 6) + bytes([0x100 - 14]) + word(base + 6 + len(body)) + body
    if op == 18:
        e = expression(rng, blocks)
        then = bytes([0x100 - 9, 0x100 - rng.choice([16, 17]), r(32)])
        return o + e + bytes([0x100 - 18]) + word(base + 1 + len(e) + 3 + len(then)) + then
    if op == 20:
        if rng.random() < 0.5:                                    # another level
            return o + bytes([0xe5, r(1, 17), r(2)]) + word(rng.choice(blocks[:-2])) + bytes([rng.choice([0, 1, 2, 3, 0xff])])
        return o + bytes([r(0x80), r(8), r(4)]) + bytes(r(256) for _ in range(13))
    if op == 21:
        return o + rng.choice([bytes([0xe2]) + word(rng.choice([r(5000), r(40000), 0xfff0])), bytes([0xe2]) + word(r(3000)), bytes([r(100)])])
    if op == 23:
        return o + bytes([rng.choice([0xdf, 0xea]), r(40), 0]) + w + bytes([r(4), r(4)])
    if op == 24:
        return o + bytes([rng.choice([0x100 - 15, 0x100 - 11]), r(4)])
    if op == 27:
        return o + word(0)                                        # a wait of no ticks: the clock stands still here
    if op == 28:
        return o
    return o + rng.choice([bytes([0x100 - 43]), bytes([0x100 - 42]), bytes([0x100 - 44]), bytes([0x100 - 45]) + bytes(r(256) for _ in range(20)),
                           bytes([0x100 - 8]) + word(r(100)) + word(r(4)),
                           bytes([0x100 - 40]) + word(r(1, 100)) + word(r(4)) + word(r(4)) + word(rng.choice([0xffff, r(4)]))])

CASE = dict(level=1, party=0)
DGROUP = 0x3b16                                                   # the data segment as loaded
NAMES_AT = 0x37da0                                               # the far segment of the item names, 35 bytes each
NAMES = ['abc', 'deed', 'cab', 'bead', 'ace', 'dab', 'a', '']    # made up

def put_items(rng, w8, w16, blocks):
    """made-up records 1..15: in the lists of the squares, on members, on the pointer, or free"""
    ids = list(range(1, 16))
    rng.shuffle(ids)
    def rec(i, block, pos, level, nxt=0, prev=0):
        at = 0x71ca + 14 * i
        for k, v in enumerate((rng.randrange(len(NAMES)), rng.randrange(len(NAMES)), rng.choice([0, 1, 0x20]), rng.randrange(16),
                               rng.randrange(5), pos)):
            w8(at + k, v)
        w16(at + 6, block); w16(at + 8, nxt); w16(at + 10, prev); w8(at + 12, level); w8(at + 13, rng.randrange(-3, 8))
    for b in blocks:
        chain = [ids.pop() for _ in range(min(len(ids), rng.choice([0, 0, 1, 1, 2, 3])))]
        w16(0xa360 + 10 * b + 6, chain[0] if chain else 0)
        for k, i in enumerate(chain):
            rec(i, b, rng.randrange(9), CASE['level'], chain[(k + 1) % len(chain)], chain[k - 1])
    hand = rng.choice([0, ids.pop() if ids else 0])
    if hand:
        rec(hand, 0, rng.randrange(4), 0)
    w16(0x6dd6, hand)
    w16(0xcc32, rng.randrange(1, 16))
    for c in range(6):
        at = 0xe608 + 0x159 * c
        w8(at + 1, 1 if c == 0 else rng.choice([0, 0, 1]))
        for s in range(27):
            item = 0
            if ids and rng.random() < 0.06:
                item = ids.pop()
                rec(item, 0, 0, 0)
            w16(at + 0xdd + 2 * s, item)
    for i in ids:                                                 # what is left is free to be made into something
        rec(i, rng.choice([0xffff, 0xffff, 0x0007]), 0, rng.choice([CASE['level'], 3]))
    w8(0x9317, rng.randrange(6)); w8(0xee3a, rng.choice([0, 0, 0, 1])); w8(0x6655, 0); w8(0xe5a4, 0)
    for i in range(16):
        w8(0x2590 + i, rng.randrange(24))
        w8(0x2342 + i, rng.randrange(4))
    for t in range(5):
        w8(0x946e + 16 * t + 14, rng.randrange(256))

def put_tables(w8, w16):
    """made-up class, saving throw and experience tables, the same in every case (so that the file packs)"""
    rng = random.Random('eotb2 tables')
    for cls in range(15):
        w8(0x1f9a + cls, rng.randrange(1, 64))
        w8(0x1ec8 + cls, rng.choice([1, 1, 2, 3]))
        w8(0x1ed7 + cls, rng.randrange(4))
        for i in range(3):
            w8(0x3262 + 3 * cls + i, rng.randrange(6) if i == 0 or rng.random() < 0.4 else 0xff)
    for i in range(6):                                            # hit dice per single class
        w8(0x319a + i, rng.randrange(2, 11)); w8(0x31a0 + i, rng.randrange(1, 12)); w8(0x31a6 + i, rng.randrange(1, 4))
    for i in range(30):
        w8(0x3319 + i, rng.randrange(0, 5))                        # constitution bonus
    for g in range(4):
        w16(0x3238 + 4 * g, 0x4000 + 0x80 * g); w16(0x323a + 4 * g, DGROUP)
        w8(0x3250 + g, rng.randrange(8, 22)); w8(0x3256 + g, rng.randrange(1, 5)); w8(0x325c + g, rng.randrange(6, 12))
        for k in range(0x60):
            w8(0x4000 + 0x80 * g + k, rng.randrange(2, 20))
    for c in range(6):
        w16(0x344a + 4 * c, 0x4400 + 0x80 * c); w16(0x344c + 4 * c, DGROUP)
        for k in range(16):
            v = rng.choice([0xffffffff, rng.randrange(1, 40000), rng.randrange(1, 400)])
            w16(0x4400 + 0x80 * c + 4 * k, v & 0xffff); w16(0x4400 + 0x80 * c + 4 * k + 2, v >> 16)
    for i in range(30):
        w8(0x5545 + i, rng.randrange(5))

def put_members(rng, w8, w16):
    """made-up members: what the questions and the instructions about characters read"""
    for c in range(6):
        at = 0xe608 + 0x159 * c
        w8(at + 1, rng.choice([1, 1, 1, 0, 9, 3]))
        w8(at + 0x0d, rng.randrange(3, 19)); w8(at + 0x0e, rng.randrange(3, 19)); w8(at + 0x0f, rng.randrange(100)); w8(at + 0x10, rng.randrange(100))
        w8(at + 0x17, rng.randrange(3, 20))
        hp = rng.choice([rng.randrange(1, 60), rng.randrange(1, 8), 0, -3, -10])
        w16(at + 0x1b, hp & 0xffff); w16(at + 0x1d, max(hp, rng.randrange(1, 90)))
        w8(at + 0x20, rng.randrange(4))
        w8(at + 0x21, rng.randrange(12)); w8(at + 0x22, rng.randrange(15)); w8(at + 0x24, rng.choice([1, 2, 3, 0xfa, 0xff, rng.randrange(40)]))
        w8(at + 0x25, rng.randrange(101))
        for i in range(3):
            w8(at + 0x26 + i, rng.randrange(1, 12))
            v = rng.randrange(0, 3000)
            w16(at + 0x29 + 4 * i, v); w16(at + 0x2b + 4 * i, 0)
        for i in range(10):
            w16(at + 0x113 + 4 * i, rng.choice([0, 0, rng.randrange(65536)])); w16(at + 0x115 + 4 * i, 0)
            w8(at + 0x13b + i, rng.choice([0, 0, 0, 5]))
        for i in range(4):
            w8(at + 0x145 + i, rng.choice([0, 0, 0, rng.randrange(1, 30)]))
        w16(at + 0x149, rng.choice([0, 0x40, 0x2000, 0x2040, rng.randrange(65536)])); w16(at + 0x14b, rng.randrange(65536))
        for i in range(3):
            w8(at + 0x14d + i, rng.randrange(20))
    for s in range(2):                                            # rings of the kind the damage asks about
        item = 1 + rng.randrange(15)
        w8(0x71ca + 14 * item + 4, 0x2f); w8(0x71ca + 14 * item + 13, rng.choice([3, 3, 1]))
        w16(0xe608 + 0x159 * rng.randrange(6) + 0xdd + 2 * rng.choice([25, 26]), item)
    w8(0xdf2a, rng.randrange(256)); w8(0x931c, rng.randrange(6))

def put_monsters(rng, w8, w16, blocks):
    """made-up monsters and their types"""
    r = rng.randrange
    for t in range(4):
        at = 0xcd1a + 46 * t
        for k, v in ((3, r(1, 4)), (4, r(1, 9)), (5, r(20)), (0x1e, rng.choice([0, 0, 0, 1])), (0x21, rng.choice([0, 2]))):
            w8(at + k, v)
    count = {}
    for i in range(30):
        at = 0x6e2a + 30 * i
        for k in range(30):
            w8(at + k, 0)
        if r(3) == 0:
            continue
        b = rng.choice(blocks)
        if count.get(b, 0) >= 4:
            continue
        count[b] = count.get(b, 0) + 1
        w8(at, r(4)); w16(at + 2, b); w8(at + 4, r(5)); w8(at + 5, r(4)); w8(at + 8, r(11))
        w16(at + 0xe, rng.choice([0xffff, 0, 5, 30])); w8(at + 0x16, rng.choice([0, 0x40, 1])); w8(at + 0x1d, r(2))
    for b, c in count.items():
        w8(0xa360 + 10 * b + 4, c)
    w16(0x6dd0, r(2))

def character(rng, blocks):
    """one question about the members"""
    w = word(rng.choice([0xffff, rng.randrange(5)])) + word(rng.choice([0xffff, rng.randrange(1, 4), 3]))
    return rng.choice([
        bytes([0x100 - 24]), bytes([0x100 - 33]), bytes([0x100 - 38]), bytes([0x100 - 35, rng.randrange(6)]),
        bytes([0x100 - 36, rng.randrange(1, 64)]), bytes([0x100 - 50, rng.choice([1, 2, 3, 0xfa, 0xff, rng.randrange(40)])]),
        bytes([0x100 - 15, 0xf5]) + w,
        bytes([0x100 - 13, 0xff]) + word(rng.choice(blocks)),
        bytes([0x100 - 13, rng.randrange(4)]) + bytes(rng.randrange(4) for _ in range(rng.randrange(1, 3))) + b'\xff',
    ])

def case(rng):
    mem = {}
    def w8(o, v): mem[o] = v & 0xff
    def w16(o, v): w8(o, v); w8(o + 1, v >> 8)
    for w in range(8):
        w8(0x2268 + w, rng.randrange(256) if w else rng.choice([1, 7]))
    for w, f in zip(range(10, 15), (0x28, 0x0c, 0x0c, 0x0c, 0x19)):
        w8(0x2268 + w, f)
    w8(0x5a2a, 0x20); w8(0x5a2c, 0x10)
    for o, v in zip(range(0x20e9, 0x20ed), (-32, 1, 32, -1)):
        w8(o, v)
    blocks = rng.sample(range(34, 990), 7)
    for i, b in enumerate(blocks):
        door = i < 2
        for k in range(4):
            w8(0xa360 + 10 * b + k, rng.randrange(10, 15) if door and not k % 2 else rng.randrange(1, 8))
        if door:
            stage = rng.randrange(10, 15)
            w8(0xa360 + 10 * b, stage); w8(0xa360 + 10 * b + 2, stage)
        w16(0xa360 + 10 * b + 4, rng.choice([0, 0x08, 0x38, 0xfff8]))
        w16(0xa360 + 10 * b + 8, 0)
    put_items(rng, w8, w16, blocks)
    put_tables(w8, w16)
    put_members(rng, w8, w16)
    put_monsters(rng, w8, w16, blocks)
    for i in range(40):                                           # a made-up launch table: spell, range, flags, kind
        for k, v in enumerate((rng.randrange(30), rng.randrange(1, 12), rng.randrange(4), rng.randrange(16))):
            w8(0x2558 + 4 * i + k, v)
    for i in range(12):
        w8(0x5a9d + i, rng.randrange(4))
    for i in range(10):                                           # some things already fly
        w8(0xcc5c + 18 * i, rng.choice([0, 0, 0, 1]))
    main = blocks[2]
    party, dr = rng.choice([blocks[3], main, rng.randrange(1024)]), rng.randrange(4)
    CASE['level'] = rng.randrange(1, 17)
    w16(0x6dd2, party); w16(0x6dd4, dr); w16(0x6dce, CASE['level'])
    w16(0x6962, rng.randrange(0x10000)); w16(0x6964, rng.randrange(0x10000))
    w16(0x6e26, rng.randrange(0x10000)); w16(0x6e28, rng.randrange(0x10000))
    for i in range(32):
        w16(0x6de2 + 2 * i, rng.randrange(0x10000))
    CASE.update(party=party)
    w8(0x6de1, rng.randrange(2)); w16(0xe59e, 0); w16(0x946c, 0)
    w16(0x5a28, rng.randrange(5))
    w8(0xe609, 1)                                                 # one member present: "take an item" looks for one
    # the string table at the head of the script, then the squares' own scripts
    texts = bytes([ord('a'), 0] * 6)
    script = bytearray(word(2) + texts)
    def emit(block, lo, hi):
        start = len(script)
        for _ in range(rng.randrange(lo, hi)):
            script.extend(instruction(rng, blocks, len(script), 0))
        script.append(rng.choice([0xf1, 0xf1, 0xf0]))
        w16(0xa360 + 10 * block + 8, start)
    emit(main, 1, 9)
    # where a teleport or a level change of the script can put the party: their own scripts run on leave and enter
    for b in blocks[3:5]:
        if rng.random() < 0.5:
            start = len(script)
            script.extend(bytes([0x100 - 9, 0x100 - 16, rng.randrange(32), 0xf1]))
            w16(0xa360 + 10 * b + 8, start)
    flags = rng.choice([1, 2, 0x20, 0x40, 0x80])
    w16(0xa360 + 10 * main + 4, rng.choice([0x08, 0x10, 0xfff8, 0]))
    other = random.Random(rng.random())                           # damage out of a weapon: dice and strength tables
    for k in range(5):
        for o, v in ((7, other.randrange(1, 4)), (8, other.randrange(2, 9)), (9, other.randrange(4))):
            w8(0x946e + 16 * k + o, v)
    for k in range(-9, 26):
        w8(0x32bb + k, other.randrange(1, 8) if k >= 0 else other.randrange(0, 90) if k < -4 else other.randrange(1, 8))
    return mem, bytes(script), main, flags

def runs(mem):
    out = []
    for o in sorted(mem):
        if out and out[-1][0] + len(out[-1][1]) == o:
            out[-1][1].append(mem[o])
        else:
            out.append([o, [mem[o]]])
    return [[o, bytes(b).hex()] for o, b in out]

def image_of(x):
    return [(base, bytes(b)) for base, b in x.blocks()]

def synthetic(x, count):
    ds = struct.unpack_from('<H', x.image, 1)[0]
    # zero but for the run loop's own table of 30 handler addresses, which is code and not part of any vector
    at = ds * 16 - x.load * 16 + 0x5ab1
    zero = image_of(x) + [(ds * 16, bytes(0x5ab1) + bytes(x.image[at:at + 0x78]) + bytes(0x10000 - 0x5ab1 - 0x78))]
    m = Machine(x, zero + [(NAMES_AT, b''.join(n.encode().ljust(35, b'\0') for n in NAMES))])
    rng = random.Random('eotb2 script')
    out, lost = [], 0
    for _ in range(count):
        mem, script, block, flags = case(rng)
        pokes = runs(mem)
        answer = rng.randrange(1, 4)
        got = m.run([(o, bytes.fromhex(h)) for o, h in pokes], script, block, flags, answer)
        if len(out) % 100 == 99:
            print("at", len(out), "lost", lost, flush=True)
        if got is None:
            lost += 1
            continue
        out.append(dict(names=NAMES, block=block, flags=flags, pokes=pokes, script=script.hex(), writes=runs(got[0]), calls=got[1], answer=answer))
    path = os.path.join(HERE, 'vectors', 'script.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('synthetic:', len(out), 'vectors,', lost, 'did not return ->', os.path.getsize(path), 'bytes')

def load_items(loader, level):
    """ITEM.DAT, ITEMTYPE.DAT and the lists of this level, as the program's loader and linker leave them"""
    uc, base = loader.uc, loader.ds * 16
    items = open(os.path.join(L.DATA, 'ITEM.DAT'), 'rb').read()
    types = open(os.path.join(L.DATA, 'ITEMTYPE.DAT'), 'rb').read()
    n = struct.unpack_from('<H', items)[0]
    uc.mem_write(base + 0x71ca, (bytes(6) + b'\xff\xff' + bytes(6)) * 600)
    uc.mem_write(base + 0x71ca, items[2:2 + 14 * n])
    uc.mem_write(base + 0x946e, types[2:])
    uc.mem_write(NAMES_AT, items[4 + 14 * n:])
    for b in range(1024):
        uc.mem_write(base + 0xa366 + 10 * b, bytes(2))
    level_at = base + 0x6dce
    uc.mem_write(level_at, struct.pack('<H', level))
    for i in range(600):
        rec = bytes(uc.mem_read(base + 0x71ca + 14 * i, 14))
        block = struct.unpack_from('<h', rec, 6)[0]
        if rec[12] != level or block <= 0:
            continue
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<7H', SENT[1], SENT[0], 0xa366 + 10 * block, loader.ds, block, i, rec[5]))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, loader.ds), (UC_X86_REG_CS, 0x1cbe)):
            uc.reg_write(reg, val)
        uc.emu_start(0x1cdb4, SENT[0] * 16 + SENT[1], count=10_000)

def state_of(mem, read):
    block = lambda b: mem[0xa360 + 10 * b:0xa360 + 10 * b + 10]
    return b''.join(block(b)[:8] for b in range(1024)) + b''.join(
        read(o, n) for o, n in ((0x6dd2, 4), (0x6de2, 0x48), (0x71ca, 8400), (0x6dd6, 2), (0x6e2a, 900),
                                *((0xcc5c + 18 * i, 14) for i in range(10))))       # the flights but for their far pointers

def seed_flags(flags16):
    mask = ((flags16 & 0xfff8) >> 3) | 0xe0
    return mask & -mask

def fixed_party():
    """two made-up members for the user's squares, the same in the test (script.test.ts)"""
    out = []
    for c, (race, cls) in enumerate(((0, 0), (3, 4))):
        at = 0xe608 + 0x159 * c
        out += [(at + 1, b'\x01'), (at + 0x17, b'\x0e'), (at + 0x1b, struct.pack('<HH', 50, 50)), (at + 0x21, bytes([race, cls])),
                (at + 0x26, b'\x05\x05\x05')]
    return out
PARTY = fixed_party()

def retail(x):
    loader = L.Loader()
    out, lost = {}, []
    for level in range(1, 17):
        print("level", level, flush=True)
        ds = loader.load(level)
        base = loader.ds * 16
        load_items(loader, level)
        ds = bytes(loader.uc.mem_read(base, 0x10000))
        snapshot = [(0, bytes(loader.uc.mem_read(0, 0x100000)))]
        script = bytes(loader.uc.mem_read(SCRIPT * 16, loader.code))
        m = Machine(x, snapshot)
        rows = {}
        for b in range(1024):
            at = 0xa360 + 10 * b
            if not ds[at + 8] | ds[at + 9]:
                continue
            got = m.run([*PARTY, (0x6962, struct.pack('<I', 1234)), (0x6dd2, struct.pack('<HH', b, 0))], None, b, seed_flags(ds[at + 4] | ds[at + 5] << 8))
            if got is None:
                lost.append((level, b))
                continue
            mem = bytes(m.uc.mem_read(base, 0x10000))
            rows[b] = hashlib.sha256(state_of(mem, lambda o, n: mem[o:o + n]) + mem[0xe608:0xe608 + 6 * 0x159]).hexdigest()[:16]
        out[level] = rows
        assert script
    json.dump(out, open(os.path.join(HERE, 'vectors', 'script-levels.json'), 'w'), separators=(',', ':'))
    print('retail:', sum(len(v) for v in out.values()), 'squares,', len(lost), 'did not return')

def main():
    x = exe.Exe(os.path.join(L.DATA, 'START.EXE'))
    t = __import__("time").time()
    synthetic(x, 800)
    print("synthetic took", __import__("time").time() - t, flush=True)
    retail(x)

if __name__ == '__main__':
    main()

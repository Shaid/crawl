"""`START.EXE`'s take-over of the first game's party (overlay unit at file 0x4C150, entry +0xEB4) under Unicorn ->
`vectors/transfer.json.gz`. Run whole, with the file reading (+0x000; code grade: not run) answered by a made-up save in memory as that routine leaves it and the
choosing screen (+0xC17) by a made-up mask. Every table the routines read is overwritten with made-up numbers first
(item types that cross, spell numbers, experience limits, classes, item kinds), as are the members, the items and the
save, so a vector holds nothing of the user's files but hashes of what the routines made of made-up input. The
eighteen-way jump on the item's kind is code and runs as it is. `python3 transfer.py`."""
import base64, gzip, hashlib, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import level as L

STACK, SENT, BUF = L.STACK, L.SENT, 0x8000
FACES = 0x8c00
UNIT_FILE = 0x4c150
MEMBERS, ITEMS, TYPES, ALLOWED, CLASSES = 0xe608, 0x71ca, 0x946e, 0x16ce, 0x3262
SPELLS, CAPS = 0x2500, 0x2504                  # segments, relative to the load segment
SAVE = 6 * 0xf3 + 0x40 + 500 * 14
# far routines that run as they are: the far copy, memcpy, memset, the long shift, item make / list add / give,
# the classes of a class
REAL = {(0x3374, 4), (0x1000, 0x714a), (0x1000, 0x712b), (0x1000, 0x85ff), (0x1cbe, 0x92b), (0x1cbe, 0x1d4),
        (0x3acd, 0x20), (0x1b54, 0x82)}
ICONS = [3, 4, 5, 6, 7]
KINDS_OF_ITEM = [0, 1, 2, 3, 5, 0x12, 0x22, 0x23, 0x27, 0x30, 9, 11]

class Box:
    def __init__(self):
        self.l = L.Loader()
        uc = self.uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        for base, b in self.l.x.blocks():
            uc.mem_write(base, b)
        self.ds = self.l.ds
        self.base = bytes(uc.mem_read(self.ds * 16, 0x10000))
        self.unit = next(u for u in self.l.x.units if u['file'] == UNIT_FILE)
        self.stubbed = set()
        self.full = 0
        uc.hook_add(UC_HOOK_CODE, self.code)

    def ret_far(self, ax, dx=0):
        u = self.uc
        sp = (u.reg_read(UC_X86_REG_SS) << 4) + u.reg_read(UC_X86_REG_SP)
        ip, cs = struct.unpack('<HH', u.mem_read(sp, 4))
        u.reg_write(UC_X86_REG_SP, u.reg_read(UC_X86_REG_SP) + 4)
        u.reg_write(UC_X86_REG_AX, ax)
        u.reg_write(UC_X86_REG_DX, dx)
        u.reg_write(UC_X86_REG_CS, cs)
        u.reg_write(UC_X86_REG_IP, ip)

    def code(self, u, addr, size, ud):
        start = self.unit['seg'] * 16
        if addr == start + 0x1040:             # counted: every pack was full
            self.full += 1
        if addr == start:                      # reading the save: here it is already in memory
            return self.ret_far(0x5b2, BUF)
        if addr == start + 0xc17:              # the choosing screen
            return self.ret_far(self.chosen)
        b = bytes(u.mem_read(addr, 5))
        if b[0] == 0x9a:
            ofs, seg = struct.unpack_from('<HH', b, 1)
            n = 5
            if (seg, ofs) in REAL:
                return
        elif b[0] == 0xff and b[1] == 0x1e:    # a call through a driver pointer
            seg, ofs, n = 'driver', struct.unpack_from('<H', b, 2)[0], 4
        else:
            return
        if (seg, ofs) == (0x1000, 0x64a1):     # sprintf: only the "no such item" line is made here
            self.failures += 1
        self.stubbed.add('%s:%04x' % (seg if seg == 'driver' else '%04x' % seg, ofs))
        u.reg_write(UC_X86_REG_AX, 0)
        u.reg_write(UC_X86_REG_DX, 0)
        u.reg_write(UC_X86_REG_IP, u.reg_read(UC_X86_REG_IP) + n)

    def run(self, pokes, far, save, chosen):
        uc = self.uc
        uc.mem_write(self.ds * 16, self.base)
        for o, b in pokes:
            uc.mem_write(self.ds * 16 + o, b)
        for seg, b in far:
            uc.mem_write((self.l.x.load + seg) * 16, b)
        # as the reader leaves it: the members, then the items right behind them (the 0x40 bytes between are overwritten)
        uc.mem_write(BUF * 16, save[:0x5b2] + save[0x5f2:])
        uc.mem_write(self.ds * 16 + 0xd0ac, struct.pack('<HH', 0, BUF))
        uc.mem_write(STACK * 16, bytes(0x10000))
        self.chosen, self.failures = chosen, 0
        seg = self.unit['seg']
        uc.mem_write(STACK * 16 + 0xf000, struct.pack('<HH', SENT[1], SENT[0]))
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, self.ds),
                         (UC_X86_REG_ES, self.ds), (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(reg, val)
        uc.emu_start(seg * 16 + 0xeb4, SENT[0] * 16 + SENT[1], count=5_000_000)
        assert (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == SENT[0] * 16 + SENT[1], 'did not return'
        members = bytearray(uc.mem_read(self.ds * 16 + MEMBERS, 6 * 0x159))
        for c in range(6):
            members[0x159 * c + 0x35:0x159 * c + 0x39] = bytes(4)
        return bytes(members), bytes(uc.mem_read(self.ds * 16 + ITEMS, 600 * 14))

def made(r):
    """one made-up case: (pokes into the data segment, far tables, the save, the mask, pack crowded)"""
    word = lambda v: struct.pack('<H', v & 0xffff)
    allowed = bytearray(64)
    for t in KINDS_OF_ITEM:
        allowed[t] = r.random() < 0.85
    types = bytearray()
    for t in range(64):
        types += bytes(r.randrange(256) for _ in range(14)) + word(r.randrange(0, 21))
    classes = bytearray()
    for _ in range(15):
        classes += bytes([r.randrange(6), r.choice([0xff, r.randrange(6)]), 0xff])
    spells = bytes([0] + [r.choice([0, r.randrange(1, 33)]) for _ in range(63)])
    caps = b''.join(struct.pack('<I', r.choice([0x7fffffff, r.randrange(1000, 300000)])) for _ in range(6))
    # this game's item table: a template, the thing given, named records, the rest free
    items = bytearray(600 * 14)
    for i in range(600):
        items[14 * i + 6:14 * i + 8] = word(0xffff)
    def record(i, name, flags, icon, type_, where, level, value):
        items[14 * i:14 * i + 14] = bytes([name & 255, name >> 8 & 255, flags, icon, type_, r.randrange(4)]) \
            + word(where) + word(0) + word(0) + bytes([level, value])
    record(1, r.randrange(65536), r.randrange(256), r.choice(ICONS), r.choice(KINDS_OF_ITEM), 0, 0, r.randrange(256))
    record(0x5d, r.randrange(65536), r.randrange(256), r.choice(ICONS), r.choice(KINDS_OF_ITEM), 5, 0, r.randrange(256))
    for i in r.sample([x for x in range(2, 140) if x != 0x5d], 90) + [0x3c, 0x3e, 0x3f, 0x53]:
        record(i, r.randrange(65536), r.randrange(256), r.choice(ICONS), r.choice(KINDS_OF_ITEM),
               r.choice([0, 7, 0xffff, 0xfffe]), r.choice([0, 0, 0, 1, 0xff]), r.randrange(256))
    # the first game's save
    save = bytearray(SAVE)
    old_items = 6 * 0xf3 + 0x40
    for i in range(1, 160):
        type_ = r.choice(KINDS_OF_ITEM)
        value = r.randrange(0, 39) if type_ in (0x22, 0x23) else r.choice([0, 1, 5, 5, 9, 0xfe, r.randrange(256)])
        save[old_items + 14 * i:old_items + 14 * i + 14] = bytes([r.randrange(256), r.randrange(256), r.randrange(256), r.choice(ICONS), type_,
                                                                  r.randrange(8)]) + word(0) + word(0) + word(0) + bytes([r.randrange(3), value])
    crowded = r.random() < 0.15
    if crowded:                                                    # every item crosses, so the packs stay full
        allowed[9] = 1
        record(150, r.randrange(65536), r.randrange(256), r.choice(ICONS), 9, 0, 0, r.randrange(256))
        for i in range(1, 160):
            save[old_items + 14 * i + 4] = 9
    present = [True] * 4 + [r.random() < 0.6, r.random() < 0.4]
    spare = list(range(1, 160))
    r.shuffle(spare)
    for c in range(6):
        m = bytearray(r.randrange(256) for _ in range(0xf3))
        m[1] = (r.randrange(256) & 0xfe) | present[c]
        m[2:13] = bytes(r.choice(range(65, 91)) for _ in range(5)).ljust(11, b'\0')
        m[0x20] = r.randrange(15)                                  # this game's +0x22, the class
        m[0x22] = r.choice([r.randrange(44), r.randrange(44), 0xff, 0xfd, 0xf5])   # the face
        for k in range(3):
            m[0x27 + 4 * k:0x2b + 4 * k] = struct.pack('<I', r.choice([0, r.randrange(400000), r.randrange(1 << 32)]))
        inv = [0] * 27
        for s in range(27):
            if s != 16 and spare and r.random() < (0.97 if crowded and 2 <= s < 16 else 0.2):
                inv[s] = spare.pop()
        ring = [spare.pop() for _ in range(min(len(spare), r.choice([0, 0, 1, 3, 6])))]
        for k, i in enumerate(ring):
            save[old_items + 14 * i + 8:old_items + 14 * i + 12] = word(ring[k - 1]) + word(ring[(k + 1) % len(ring)])
        inv[16] = ring[0] if ring else 0
        if crowded:
            for s in range(2, 16):
                if not inv[s] and spare:
                    inv[s] = spare.pop()
        m[0x77:0xad] = struct.pack('<27H', *inv)
        save[0xf3 * c:0xf3 * (c + 1)] = m
    mask = 0 if r.random() < 0.08 else sum(1 << c for c in r.sample([c for c in range(6) if present[c]], 4))
    junk = bytearray(r.randrange(256) for _ in range(6 * 0x159))
    for c in range(6):                                             # the portraits' pointers: somewhere harmless
        junk[0x159 * c + 0x35:0x159 * c + 0x39] = struct.pack('<HH', 0x600 * c, FACES)
    pokes = [(MEMBERS, bytes(junk)), (ITEMS, bytes(items)), (TYPES, bytes(types)), (ALLOWED, bytes(allowed)),
             (CLASSES, bytes(classes)), (0x6dce, b'\x01\0')]
    far = [(SPELLS, spells), (CAPS, caps)]
    return pokes, far, bytes(save), mask

def main():
    box = Box()
    exe = open(os.path.join(L.DATA, 'START.EXE'), 'rb').read()
    b64 = lambda v: base64.b64encode(v).decode()
    cases, seen = [], dict(cancel=0, failures=0, quiver=0, full=0)
    for seed in range(160):
        r = random.Random(seed)
        pokes, far, save, mask = made(r)
        members, items = box.run(pokes, far, save, mask)
        seen['cancel'] += not mask
        seen['failures'] += box.failures
        seen['quiver'] += sum(1 for c in range(4) if struct.unpack_from('<H', members, 0x159 * c + 0xdd + 32)[0])
        cases.append(dict(pokes=[[o, b64(v)] for o, v in pokes], far=[[s, b64(v)] for s, v in far], save=b64(save), chosen=mask,
                          members=hashlib.sha1(members).hexdigest(), items=hashlib.sha1(items).hexdigest(), failures=box.failures))
    seen['full'] = box.full
    out = os.path.join(HERE, 'vectors', 'transfer.json.gz')
    with open(out, 'wb') as f:
        f.write(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), 9, mtime=0))
    print(len(cases), 'cases', seen, 'stubbed', sorted(box.stubbed), os.path.getsize(out), 'bytes')

main()

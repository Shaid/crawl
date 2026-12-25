"""Vectors for `../items.ts`: `START.EXE`'s item list routines (segment 1CBE) on made-up records, and its two item file
loaders on the user's files.

  lists  random calls of place / remove / count / place at the end / delete on a block / make / identify / link a level
         -> `vectors/items.json.gz` (made-up records only)
  files  0x68BE2 and 0x68C95 reading ITEM.DAT and ITEMTYPE.DAT: SHA-256 of what they leave -> `vectors/item-files.json`

`python3 items.py` (needs unicorn and data/eotb2/dosvga)."""
import gzip, hashlib, json, os, random, struct, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16, UC_HOOK_CODE
from unicorn.x86_const import *
import level as L

STACK, SENT = L.STACK, L.SENT
RECS, BLOCKS, HEADS = 40, 6, 0x0100          # records used, blocks used, and where a loose list head lies (made up)
ROUTINE = dict(place=0x1d4, remove=0x2bf, count=0x387, identify=0x42d, placeEnd=0x474, delete=0x4c6, make=0x92b)

def machine(l):
    uc = Uc(UC_ARCH_X86, UC_MODE_16)
    uc.mem_map(0, 0x100000)
    for base, b in l.x.blocks():
        uc.mem_write(base, b)
    return uc

def call(uc, ds, seg, ofs, args, count=2_000_000):
    uc.mem_write(STACK * 16 + 0xf000, struct.pack('<%dH' % (2 + len(args)), SENT[1], SENT[0], *[a & 0xffff for a in args]))
    for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_DS, ds), (UC_X86_REG_ES, ds),
                     (UC_X86_REG_CS, seg), (UC_X86_REG_EFLAGS, 2)):
        uc.reg_write(reg, val)
    uc.emu_start(seg * 16 + ofs, SENT[0] * 16 + SENT[1], count=count)
    assert (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) == SENT[0] * 16 + SENT[1], 'did not return'
    return uc.reg_read(UC_X86_REG_AX)

def lists(l, count):
    uc, ds = machine(l), l.ds
    r = random.Random('eotb2 items')
    seg, make = 0x1cbe, ROUTINE['make']
    out = []
    for _ in range(count):
        level = r.randrange(1, 4)
        start = bytearray(14 * RECS)
        for i in range(1, RECS):
            rec = bytearray(r.randrange(256) for _ in range(6))
            rec[4] = r.randrange(5)
            rec[5] = r.randrange(9)
            block = r.choice([0xffff, 0, r.randrange(1, BLOCKS), r.randrange(1, BLOCKS)])
            start[14 * i:14 * i + 14] = rec + struct.pack('<HHHBb', block, 0, 0, r.choice([level, level, level, 4]), r.randrange(-3, 6))
        uc.mem_write(ds * 16, bytes(0x10000))
        uc.mem_write(ds * 16 + 0x71ca, bytes(start))
        for i in range(RECS, 600):
            uc.mem_write(ds * 16 + 0x71ca + 14 * i + 6, b'\xff\xff')
        uc.mem_write(ds * 16 + 0x6dce, struct.pack('<H', level))
        head = lambda b: 0xa366 + 10 * b
        # first link everything that lies on this level, as a level entry does
        lseg, lofs = l.cs_of(0x6a6c9)
        call(uc, ds, lseg, lofs, [])
        inlist = {b: [] for b in range(BLOCKS)}
        for i in range(1, RECS):
            block, lv = struct.unpack_from('<h', start, 14 * i + 6)[0], start[14 * i + 12]
            if lv == level and block > 0:
                inlist[block].append(i)
        free = [i for i in range(1, RECS) if not any(i in v for v in inlist.values())]
        ops = []
        for _ in range(30):
            kind = r.choice(['place', 'placeEnd', 'remove', 'remove', 'count', 'delete', 'make', 'identify'])
            b = r.randrange(1, BLOCKS)
            h = head(b)
            if kind in ('place', 'placeEnd'):
                if not free:
                    continue
                i, pos = free.pop(r.randrange(len(free))), r.randrange(9)
                args = [b, i, pos]
                call(uc, ds, seg, ROUTINE[kind], [h, ds, b, i, pos] if kind == 'place' else args)
                inlist[b].append(i)
                ret = 0
            elif kind == 'remove':
                pos = r.randrange(9)
                item = r.choice([0xffff, r.choice(inlist[b]) if inlist[b] else 7])
                args = [b, pos, item]
                ret = call(uc, ds, seg, ROUTINE[kind], [h, ds, pos, item])
                if ret:
                    inlist[b].remove(ret)
                    free.append(ret)
            elif kind == 'count':
                item = r.choice([0xffff, 0xffff, r.randrange(1, RECS)])
                t = r.choice([0xffff, r.randrange(5)])
                args = [b, item, t, r.randrange(2), r.randrange(2)]
                ret = call(uc, ds, seg, ROUTINE[kind], [h, ds] + args[1:])
            elif kind == 'delete':
                t = r.choice([0xffff, r.randrange(5)])
                args = [b, t]
                call(uc, ds, seg, ROUTINE[kind], args)
                ret = 0
                gone = [i for i in inlist[b] if t == 0xffff or uc.mem_read(ds * 16 + 0x71ca + 14 * i + 4, 1)[0] == t]
                for i in gone:
                    inlist[b].remove(i)
                    free.append(i)
            elif kind == 'make':
                args = [r.randrange(1, RECS)]
                ret = call(uc, ds, seg, make, args)
                if ret >= RECS:                                 # no free record among ours: not compared
                    uc.mem_write(ds * 16 + 0x71ca + 14 * ret, bytes(6) + b'\xff\xff' + bytes(6))
                    continue
            else:
                args = [b]
                call(uc, ds, seg, ROUTINE[kind], [h, ds])
                ret = 0
            ops.append([kind, args, ret])
        after = bytes(uc.mem_read(ds * 16 + 0x71ca, 14 * RECS))
        heads = [struct.unpack('<H', uc.mem_read(ds * 16 + head(b), 2))[0] for b in range(BLOCKS)]
        out.append(dict(level=level, start=start.hex(), ops=ops, after=after.hex(), heads=heads))
    path = os.path.join(HERE, 'vectors', 'items.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('lists', len(out), 'cases', sum(len(v['ops']) for v in out), 'calls', os.path.getsize(path), 'bytes')

def clicks(l, count):
    """the floor places (1BB3:0605) and the niche (0x2574F); the script, the hit test, messages and the pointer's
    picture are stubbed and written down in order"""
    uc, ds = machine(l), l.ds
    calls, hit = [], [1]
    def code(u, addr, size, ud):
        b = bytes(u.mem_read(addr, 5))
        sp = (u.reg_read(UC_X86_REG_SS) << 4) + u.reg_read(UC_X86_REG_SP)
        ret = lambda words: (u.reg_write(UC_X86_REG_SP, u.reg_read(UC_X86_REG_SP) + 2 * words))
        def leave(ax):
            ip, cs = struct.unpack('<HH', u.mem_read(sp, 4))
            u.reg_write(UC_X86_REG_AX, ax)
            ret(2)
            u.reg_write(UC_X86_REG_CS, cs)
            u.reg_write(UC_X86_REG_IP, ip)
        a = struct.unpack('<4H', u.mem_read(sp + 4, 8))
        if addr == 0x27aa9:
            calls.append(['script', a[0], a[1]]); leave(0)
        elif addr == 0x24fc8:
            calls.append(['hit', a[0] & 255]); leave(hit[0])
        elif b[0] == 0x9a:
            ofs, seg = struct.unpack_from('<HH', b, 1)
            a = struct.unpack('<4H', u.mem_read(sp, 8))
            if (seg, ofs) == (0x24ec, 0x2be9):
                return
            if (seg, ofs) == (0x1e24, 0x37c):                    # stores the item: let it run
                calls.append(['picked', a[0]])
                return
            elif (seg, ofs) == (0x31b0, 0x284):
                calls.append(['print', a[0]])
            elif (seg, ofs) in ((0x1cbe, 0x1d4), (0x1cbe, 0x2bf), (0x1e24, 0x352), (0x18ae, 0x197)) or seg in (0x1000, 0x3374):
                return
            elif seg != 0x337d:
                raise RuntimeError('unexpected call %04x:%04x from %x' % (seg, ofs, addr))
            u.reg_write(UC_X86_REG_AX, 0)
            u.reg_write(UC_X86_REG_DX, 0)
            u.reg_write(UC_X86_REG_IP, u.reg_read(UC_X86_REG_IP) + 5)
    for lo, hi in ((0x18c77, 0x18d74), (0x1c135, 0x1c26c), (0x2574f, 0x258cd), (0x27aa9, 0x27aa9), (0x24fc8, 0x24fc8)):
        uc.hook_add(UC_HOOK_CODE, code, begin=lo, end=hi)
    r = random.Random('eotb2 item clicks')
    out = []
    for _ in range(count):
        kind = r.choice(['floor', 'floor', 'niche'])
        d, party = r.randrange(4), r.randrange(64, 960)
        steps = [r.randint(-40, 40) or 1 for _ in range(4)]           # made-up offsets and places
        ahead = (party + steps[d]) & 1023
        pokes = []
        uc.mem_write(ds * 16, bytes(0x10000))
        def put(o, data):
            uc.mem_write(ds * 16 + o, bytes(data))
            pokes.append([o, bytes(data).hex()])
        put(0x3518, [v & 255 for v in steps] + [r.randrange(4) for _ in range(16)])
        put(0x2590, [r.randrange(30) for _ in range(16)])
        put(0x6dd2, struct.pack('<H', party))
        put(0x6dd4, struct.pack('<H', d))
        put(0x6dce, struct.pack('<H', 2))
        put(0x9444, [r.randrange(4)])
        for w in range(1, 6):
            put(0x2268 + w, [r.choice([0, 1, 2, 8, 0x40])])
            put(0x21c8 + w, [r.randrange(1, 9)])
        items = list(range(1, 12))
        r.shuffle(items)
        for i in items:
            put(0x71ca + 14 * i, [0, 0, 0, r.randrange(16), r.randrange(5), 0, 0, 0, 0, 0, 0, 0, 0, 0])
        hand = r.choice([0, 0, items.pop()])
        put(0x6dd6, struct.pack('<H', hand))
        block = ahead if kind == 'niche' else None
        for b in (party, ahead):
            put(0xa360 + 10 * b, [r.randrange(6) for _ in range(4)] + [0] * 6)
            chain = [items.pop() for _ in range(r.randrange(4))]
            for k, i in enumerate(chain):
                put(0x71ca + 14 * i + 5, [8 if kind == 'niche' and r.random() < 0.7 else r.randrange(4)])
                put(0x71ca + 14 * i + 6, struct.pack('<HHHB', b, chain[(k + 1) % len(chain)], chain[k - 1], 2))
            if chain:
                put(0xa366 + 10 * b, struct.pack('<H', chain[0]))
        del calls[:]
        side, sub, hit[0] = r.randrange(4), r.randrange(4), r.choice([1, 1, 1, 0])
        if kind == 'floor':
            uc.mem_write(0x9e000 + 0x38, struct.pack('<H', sub))
            call(uc, ds, 0x1bb3, 0x605, [0, 0x9e00])
            args, res = [sub], 0
        else:
            res = call(uc, ds, 0x24ec, 0x2574f - 0x24ec0, [block, side])
            args = [block, side, hit[0]]
        after = [[o, bytes(uc.mem_read(ds * 16 + o, n)).hex()] for o, n in
                 ((0x71ca, 14 * 12), (0x6dd6, 2), (0xd0aa, 1), (0xa366 + 10 * party, 2), (0xa366 + 10 * ahead, 2))]
        out.append(dict(kind=kind, args=args, ret=res, pokes=pokes, calls=calls[:], after=after))
    path = os.path.join(HERE, 'vectors', 'item-clicks.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('clicks', len(out), 'cases', os.path.getsize(path), 'bytes', sum(1 for v in out if v['calls']), 'did something')

def files(l):
    uc, ds = machine(l), l.ds
    opened = []
    def code(u, addr, size, ud):
        b = bytes(u.mem_read(addr, 5))
        if b[0] != 0x9a and not (b[0] == 0xff and (b[1] >> 3 & 7) == 3):
            return
        sp = (u.reg_read(UC_X86_REG_SS) << 4) + u.reg_read(UC_X86_REG_SP)
        a = struct.unpack('<6H', u.mem_read(sp, 12))
        ofs, seg = struct.unpack_from('<HH', b, 1) if b[0] == 0x9a else (0, 0)
        if seg in (0x1000, 0x3374):
            return
        ax = 0
        if (seg, ofs) == (0x2dce, 0x107):
            name = bytes(u.mem_read(a[1] * 16 + a[0], 16)).split(b'\0')[0].decode('latin1').upper()
            opened.append([name, open(l.names[name], 'rb').read(), 0])
            ax = len(opened) - 1
        elif (seg, ofs) == (0x2dce, 0x44e):
            h, o, s, lo, hi = a[:5]
            name, data, at = opened[h]
            n = min(lo | hi << 16, len(data) - at)
            u.mem_write(s * 16 + o, data[at:at + n])
            opened[h][2] += n
            ax = n & 0xffff
        u.reg_write(UC_X86_REG_AX, ax)
        u.reg_write(UC_X86_REG_DX, 0)
        u.reg_write(UC_X86_REG_IP, u.reg_read(UC_X86_REG_IP) + (5 if b[0] == 0x9a else 4))
    uc.hook_add(UC_HOOK_CODE, code, begin=0x60000, end=0x70000)
    for at in (0x68be2, 0x68c95):
        seg, ofs = l.cs_of(at)
        call(uc, ds, seg, ofs, [])
    mem = bytes(uc.mem_read(ds * 16, 0x10000))
    types = struct.unpack_from('<H', opened[1][1])[0]
    names = struct.unpack_from('<H', mem, 0xe5a0)[0]
    out = dict(records=hashlib.sha256(mem[0x71ca:0x71ca + 8400]).hexdigest(),
               types=hashlib.sha256(mem[0x946e:0x946e + 16 * types]).hexdigest(), nameCount=names)
    json.dump(out, open(os.path.join(HERE, 'vectors', 'item-files.json'), 'w'), indent=1)
    print('files', [n for n, _, _ in opened])

def main():
    l = L.Loader()
    lists(l, 200)
    clicks(l, 500)
    files(l)

if __name__ == '__main__':
    main()

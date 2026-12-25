"""Which routines ported from `EOB.EXE` stand unchanged in EOB2's `START.EXE`?

First a static match: each routine named in the port's comments is disassembled in both programs and compared with the
numbers that name data or other code left out. That only says the instructions are the same. For the two routines with
one data word each (the random numbers and the dice) the harness then settles it: EOB1's vectors are run on START.EXE
with that word moved to where START.EXE keeps it.

Prints a table; writes nothing. `python3 eotb2_map.py [--all]` (needs capstone, unicorn and both games' files)."""
import difflib, gzip, json, os, re, struct, sys
import capstone
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16
from unicorn.x86_const import *
import exe

HERE = os.path.dirname(os.path.abspath(__file__))
EOB2 = os.path.join(HERE, '..', '..', '..', 'data', 'eotb2', 'dosvga', 'START.EXE')
md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_16)

def memory(x):
    m = bytearray(0x100000)
    for base, b in x.blocks():
        m[base:base + len(b)] = b
    return m

def routine(m, at):
    """instructions from `at` to the return that no jump passes over; data words and targets taken out"""
    out, refs, far = [], [], at
    for i in md.disasm(bytes(m[at:at + 0x2400]), at):
        op, mn = i.op_str, i.mnemonic
        if mn.startswith('j') and re.fullmatch(r'0x[0-9a-f]+', op):
            far = max(far, int(op, 16))
            op = 'rel %d' % (int(op, 16) - (i.address + i.size))
        elif mn in ('lcall', 'ljmp'):
            op = 'far'
        elif mn == 'call' and op.startswith('0x'):
            op = 'near'
        else:
            def mem(mo):
                v = int(mo.group(2), 16)
                if 'bp' in mo.group(1) or v < 0x40:
                    return mo.group(0)
                refs.append(v if '-' not in mo.group(1) else (-v) & 0xffff)
                return '[' + re.sub(r'[+-] ?$', '', mo.group(1)).strip() + ' D]'
            op = re.sub(r'\[([^\]]*?)(0x[0-9a-f]+)\]', mem, op)
            op = re.sub(r'(?<![\[D\w])0x[0-9a-f]{3,4}\b(?![\]])', lambda mo: mo.group(0) if '[' in mo.group(0) else 'I', op)
        out.append(mn + ' ' + op)
        if mn in ('retf', 'ret', 'iret') and i.address >= far:
            break
        if len(out) > 1500:
            break
    return out, refs

def starts(m, x):
    spans = [(x.load * 16, len(x.image))] + [(u['seg'] * 16, len(u['code'])) for u in x.units]
    for base, n in spans:
        at = m.find(b'\x55\x8b\xec', base, base + n)
        while at >= 0:
            yield at
            at = m.find(b'\x55\x8b\xec', at + 1, base + n)

def named():
    """address -> the port's words about it, from the comments of the rule modules"""
    root = os.path.join(HERE, '..')
    out = {}
    for f in sorted(os.listdir(root)):
        if not f.endswith('.ts'):
            continue
        for line in open(os.path.join(root, f), encoding='utf-8'):
            mo = re.search(r'(?:/\*\*|//)\s*([0-9a-f]{4}):([0-9a-f]{4})(?![0-9a-f])[:,]?\s*(.*)', line)
            if mo:
                out.setdefault((int(mo.group(1), 16), int(mo.group(2), 16)), (f, mo.group(3).strip(' */')[:60]))
    return out

def run_vectors(x, address, unit, words, keep=None):
    """EOB1's `unit` vectors on the routine at `address` of START.EXE; `words` moves data addresses"""
    vectors = json.loads(gzip.open(os.path.join(HERE, 'vectors', unit + '.json.gz')).read())
    uc = Uc(UC_ARCH_X86, UC_MODE_16)
    uc.mem_map(0, 0x100000)
    for base, b in x.blocks():
        uc.mem_write(base, b)
    DS, STACK, SENT = 0x8000 if x.load * 16 + len(x.image) < 0x80000 else 0x9000, 0x7000, 0x0ff0
    uc.mem_write(0x500 * 16 + SENT, b'\xf4')
    move = lambda o: next((n + o - a for a, n in words.items() if a <= o < a + 2), None)
    good = 0
    for v in vectors:
        uc.mem_write(DS * 16, bytes(0x10000))
        for o, h in v['pokes']:
            for k, c in enumerate(bytes.fromhex(h)):
                uc.mem_write(DS * 16 + move(o + k), bytes([c]))
        sp = 0xf000
        frame = struct.pack('<HH', SENT, 0x500) + b''.join(struct.pack('<H', a) for a in v['port'][1:])
        uc.mem_write(STACK * 16 + sp, frame)
        for reg, val in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, sp), (UC_X86_REG_DS, DS), (UC_X86_REG_CS, address >> 4)):
            uc.reg_write(reg, val)
        uc.emu_start(address, 0x5000 + SENT, count=100000)
        ok = uc.reg_read(UC_X86_REG_AX) == v['ax']
        if keep is not None:
            keep.append(uc.reg_read(UC_X86_REG_AX))
        for o, h in v['writes']:
            for k, c in enumerate(bytes.fromhex(h)):
                if move(o + k) is not None:
                    ok &= uc.mem_read(DS * 16 + move(o + k), 1)[0] == c
        good += ok
    return good, len(vectors)

if __name__ == '__main__':
    one, two = exe.Exe(), exe.Exe(EOB2)
    m1, m2 = memory(one), memory(two)
    theirs = {}
    for at in starts(m2, two):
        r, refs = routine(m2, at)
        theirs.setdefault(tuple(r), []).append((at, refs))
    keys = list(theirs)
    rows, seen = [], set()
    for (seg, ofs), (f, words) in sorted(named().items()):
        s, o = one.resolve(seg, ofs)
        at = s * 16 + o
        if at in seen or m1[at:at + 3] != b'\x55\x8b\xec':
            continue
        seen.add(at)
        r, refs = routine(m1, at)
        hit = theirs.get(tuple(r))
        if hit:
            rows.append(('same', 1.0, seg, ofs, len(r), hit, refs, f, words))
            continue
        # the closest of a like length
        best = max(((difflib.SequenceMatcher(None, r, k, autojunk=False).ratio(), k) for k in keys
                    if 0.6 * len(r) <= len(k) <= 1.7 * len(r)), default=(0.0, None), key=lambda t: t[0])
        rows.append(('close' if best[0] >= 0.85 else 'changed', best[0], seg, ofs, len(r), theirs.get(best[1]) if best[1] else None, refs, f, words))
    count = {k: sum(1 for x in rows if x[0] == k) for k in ('same', 'close', 'changed')}
    print(len(rows), 'routines;', count)
    for kind, ratio, seg, ofs, n, hit, refs, f, words in rows:
        if kind == 'same' or '--all' in sys.argv:
            print(f'{kind:8}{ratio:5.2f}  {seg:04x}:{ofs:04x} -> {hit[0][0]:06x}' if hit else f'{kind:8}{ratio:5.2f}  {seg:04x}:{ofs:04x}', f'{n:4} {f}  {words}')
    # the random number routine has no frame: it is the one the dice call
    def called(x, m, at):
        for i in md.disasm(bytes(m[at:at + 0x200]), at):
            if i.mnemonic == 'lcall':
                seg, ofs = [int(v, 16) for v in i.op_str.split(', ')]
                s, o = x.resolve(seg, ofs)
                return s * 16 + o
    s, o = one.resolve(0x182c, 0x0458)
    dice = theirs.get(tuple(routine(m1, s * 16 + o)[0]))
    if not dice:
        print('dice: no static match, nothing run')
        sys.exit()
    r1, r2 = called(one, m1, s * 16 + o), called(two, m2, dice[0][0])
    a1, b1 = routine(m1, r1)
    a2, b2 = routine(m2, r2)
    print(f'rand: instructions {"the same" if a1 == a2 else "DIFFER"} ({r1:06x} / {r2:06x})')
    # the two words as they are first read; EOB2 stores the pair in the other order, so later places do not pair up
    words = dict(zip(b1[:2], b2[:2]))
    for unit, there in (('rand', r2), ('roll', dice[0][0])):
        if not there:
            print(unit, ': no static match, not run')
            continue
        good, total = run_vectors(two, there, unit, words)
        null, _ = run_vectors(two, there, unit, {a: b + 2 for a, b in words.items()})
        print(f'harness {unit}: {good}/{total} equal on START.EXE at {there:06x}; null control (the words read two bytes on): {null}/{total}')
    # the dice "match" hides one number the comparison leaves out: what the draw is divided by
    def dice_by(v, divisor):
        seed = sum(struct.unpack('<H', bytes.fromhex(h))[0] << (0 if o == 0x8784 else 16) for o, h in v['pokes'])
        s8 = lambda b: b - 256 if b > 127 else b
        times, pips, bonus = [s8(a & 255) for a in v['port'][1:]]
        total = 0
        for _ in range(times if times > 0 and pips > 0 else 0):
            seed = (seed * 0x015a4e35 + 1) & 0xffffffff
            r = ((seed >> 16) & 0x7fff) * pips // divisor + 1
            total += r - pips if r > pips else r
        return (total + bonus) & 0xffff
    theirs_got = []
    run_vectors(two, dice[0][0], 'roll', words, theirs_got)
    vectors = json.loads(gzip.open(os.path.join(HERE, 'vectors', 'roll.json.gz')).read())
    for divisor in (0x7fff, 0x8000):
        print(f'the dice with the draw divided by {divisor:#x}: {sum(dice_by(v, divisor) == g for v, g in zip(vectors, theirs_got))}/{len(vectors)} as START.EXE gives')

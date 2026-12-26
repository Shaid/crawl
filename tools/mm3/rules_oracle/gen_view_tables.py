"""Offline generator of tools/mm3/view-tables.ts from the user's executable (tooling only; nothing here runs in play).

The indoor view is a long, loop-free run of flag tests. This walks its control flow and writes a decision graph per region:
flag tests and runs of drawn items. The sampler (44 wall
samples, each a switch on the 3-bit wall value) becomes one row per sample: which flag each value sets.

Run: tools/mm3/rules_oracle/.venv/bin/python tools/mm3/rules_oracle/gen_view_tables.py"""
import os, re, struct
from capstone import Cs, CS_ARCH_M68K, CS_MODE_BIG_ENDIAN, CS_MODE_M68K_000
from emu import load_exe, jt_target

EXE = load_exe()
b = EXE['ov'][4]
md = Cs(CS_ARCH_M68K, CS_MODE_BIG_ENDIAN | CS_MODE_M68K_000)

def one(pc):
    return next(md.disasm(b[pc:pc + 12], pc, count=1))

def num(s):
    return int(s.replace('#', '').replace('$', '0x'), 0)

def disp(s):
    m = re.match(r'(-?)\$?([0-9a-f]+)\(a4\)', s)
    return (-1 if m.group(1) else 1) * int(m.group(2), 16)

BR = {'bra', 'beq', 'bne'}

def decode(lo, hi):
    """address -> instruction, straight decoding of a region without inline data."""
    ins, pc = {}, lo
    while pc < hi:
        i = one(pc)
        ins[pc] = (i.mnemonic, i.op_str, pc + i.size)
        pc += i.size
    return ins

def succ(ins, pc, hi):
    m, op, nxt = ins[pc]
    k = m.split('.')[0]
    if k == 'bra': return [num(op)]
    if k in ('beq', 'bne'): return [num(op), nxt]
    if k.startswith('b') and k not in ('bset', 'bchg', 'bclr', 'btst'): raise Exception('branch ' + m)
    return [nxt]

def graph(lo, hi):
    """The region as a decision graph: tests of flags and runs of drawn items. Every branch in it goes forward."""
    ins = decode(lo, hi)
    targets = {lo, hi}
    for pc in ins:
        m, op, nxt = ins[pc]
        if m.split('.')[0] in BR:
            targets |= {min(num(op), hi), nxt}
        assert all(t > pc for t in succ(ins, pc, hi)), hex(pc)
    nodes, index = [], {}

    def node(a):
        """index of the node starting at address a; -1 = the end of the region"""
        regs, cond, items = {}, None, []
        pc = a
        while True:
            if pc >= hi: target = None; break
            m, op, nxt = ins[pc]
            k = m.split('.')[0]
            args = [x.strip() for x in op.split(', ')] if op else []
            # drawn items are followed directly by the next condition (not the torch's frame load, which reads below A4)
            if items and (k == 'tst' or (k == 'moveq' and ins[nxt][1].startswith('$'))):
                return put(a, ('draw', items, get(pc)))
            if k == 'moveq': regs[args[1]] = ('k', num(args[0]))
            elif k == 'move' and args[1] in ('d0', 'd1'): regs[args[1]] = ('f', [disp(args[0])])
            elif k == 'and':
                regs[args[1]] = ('f', regs[args[1]][1] + regs[args[0]][1]); cond = regs[args[1]][1]
            elif k == 'tst': cond = [disp(args[0])]
            elif k == 'addq' and args[1] == 'd0': regs['d0'] = ('torch',)
            elif k == 'addq' and args[1] == 'a3': pass
            elif k == 'move' and args[1] == '(a3)':
                s = args[0]
                if s.startswith('#'): items.append(num(s))
                elif s == 'd0': assert regs['d0'] == ('torch',); items.append('torch')
                else: items.append(('sheet', disp(s)))
            elif k == 'clr' and args == ['(a3)']: items.append(0)
            elif k == 'bra':
                pc = num(op); continue
            elif k in ('beq', 'bne'):
                assert not items
                yes, no = (nxt, num(op)) if k == 'beq' else (num(op), nxt)
                return put(a, ('test', cond, get(yes), get(no)))
            else: raise Exception(hex(pc) + ' ' + m + ' ' + op)
            pc = nxt
            if pc in targets and pc < hi and items:
                return put(a, ('draw', items, get(pc)))
        if items: return put(a, ('draw', items, -1))
        index[a] = -1
        return -1

    def get(a):
        a = min(a, hi)
        if a not in index: node(a)
        return index[a]

    def put(a, n):
        index[a] = len(nodes); nodes.append(n); return index[a]

    root = get(lo)
    return root, nodes

def ts_item(it):
    # items are (x, y, flags, frame) quadruples; a sheet token is (marker 0xffff, sheet pointer)
    res, i = [], 0
    while i < len(it):
        if it[i] == 0xffff and isinstance(it[i + 1], tuple):
            res.append('{ sheet: 0x%x }' % it[i + 1][1]); i += 2
        else:
            x, y, f, fr = it[i:i + 4]
            res.append('[%d, %d, 0x%04x, %s]' % ((x ^ 0x8000) - 0x8000, y, f, "'torch'" if fr == 'torch' else fr)); i += 4
    return ', '.join(res)

def ts_graph(name, root, nodes):
    L = ['export const %s: Graph = { root: %d, nodes: [' % (name, root)]
    for n in nodes:
        if n[0] == 'test':
            L.append('  { f: [%s], t: %d, e: %d },' % (', '.join('0x%x' % f for f in n[1]), n[2], n[3]))
        else:
            L.append('  { d: [%s], n: %d },' % (ts_item(n[1]), n[2]))
    L.append('] };')
    return '\n'.join(L)

def sampler():
    """each sample: the jump table after its wall read; value -> flags set"""
    pc, end, rows = 0xae0, 0x2acc, []
    while pc < end:
        try: i = one(pc)
        except StopIteration: pc += 2; continue
        if i.mnemonic == 'cmpi.l' and i.op_str.startswith('#$8, d0'):
            tab, p = pc - 16, pc
            while one(p).mnemonic != 'jmp': p += one(p).size
            base, deflt = p + 2, num(one(pc + 6).op_str)
            vals = []
            for v in range(8):
                t = base + struct.unpack_from('>h', b, tab + 2 * v)[0]
                q, sets, last = t, [], None
                while q < deflt:
                    k = one(q)
                    if k.mnemonic.startswith('bra'):
                        if num(k.op_str) != deflt: q = num(k.op_str); continue
                        break
                    args = [x.strip() for x in k.op_str.split(', ')]
                    if k.mnemonic == 'addq.b': last = disp(args[1]); sets.append(last)
                    elif k.mnemonic == 'move.b': assert disp(args[0]) == last; sets.append(disp(args[1]))
                    else: raise Exception(k.mnemonic)
                    q += k.size
                vals.append(sets)
            rows.append(vals); pc = deflt; continue
        pc += i.size
    assert len(rows) == 44, len(rows)
    return rows

HEAD = '''/**
 * GENERATED by tools/mm3/rules_oracle/gen_view_tables.py from the user's executable; do not edit.
 * The view's decision tables: flag offsets (A4-relative), screen coordinates, draw flags and frame numbers.
 */
export type Item4 = readonly [x: number, y: number, flags: number, frame: number];
export type Item = readonly [x: number, y: number, flags: number, frame: number | 'torch'] | { readonly sheet: number };
/** `want` false = the condition must fail; `flags` all non-zero (ANDed) = the condition */
/** one node: `f` = test (all these flags non-zero -> node `t`, else node `e`); `d` = draw these items, then node `n`; -1 ends the region */
export type Node = { readonly f: readonly number[]; readonly t: number; readonly e: number } | { readonly d: readonly Item[]; readonly n: number };
export interface Graph { readonly root: number; readonly nodes: readonly Node[] }
'''

def outdoor():
    """The outdoor composer `OV4+0x522A..0x7172`: a straight run of squares, each a wall word read at one of the sampler's
    offsets. Two forms (mask 0x70: the ground, always drawn; mask 7: what stands there, drawn when not 0), the four object
    layers between them, and the missile loops (left out: no missiles fly in the remake)."""
    table, pc = [], 0x525a
    cur = None                                  # the square being read
    mask = sample = None
    layers = 0
    def close():
        nonlocal cur
        if cur is None: return
        s_, mask_, tok = cur
        assert tok[:2] == [0xffff, 'D4'], (s_, tok)
        if mask_ == 0x70:
            assert tok[2] == 'C8A' and len(tok) == 7, (s_, tok)
            x, y, f, fr = tok[3:]
            x = (x ^ 0x8000) - 0x8000
            table.append('{ ground: %d, item: [%d, %d, 0x%04x, %d] },' % (s_, x, y, f, fr))
        else:
            rest = tok[2:]
            assert rest and len(rest) % 4 == 0, (s_, tok)
            items = ', '.join('[%d, %d, 0x%04x, %d]' % ((rest[i] ^ 0x8000) - 0x8000, *rest[i + 1:i + 4]) for i in range(0, len(rest), 4))
            table.append('{ thing: %d, items: [%s] },' % (s_, items))
        cur = None
    while pc < 0x7166:
        i = one(pc); m, op = i.mnemonic, i.op_str; nxt = pc + i.size
        args = [a.strip() for a in re.split(r', (?![^(]*\))', op)] if op else []
        if m == 'moveq' and args == ['#$0', 'd6']:            # a missile loop: skip past `cmpi.w #8, d6; blt`
            close()
            q = nxt
            while True:
                k = one(q)
                if k and k.mnemonic == 'cmpi.w' and k.op_str == '#$8, d6': break
                q += 2 if k is None else k.size
            q += one(q).size; pc = q + one(q).size; continue
        if m == 'move.w' and args[1] == '-(a7)' and args[0].startswith('#'): mask = num(args[0])
        elif m == 'move.b' and args[0].endswith('(a0, d0.l)') and args[1] == 'd0':
            o = args[0].split('(')[0]; sample = num(o) if o else 0
        elif m == 'move.w' and args == ['d7', '-(a7)']: sample = -1        # the party's own square
        elif m == 'jsr':
            if cur is not None and len(cur[2]) == 0: raise Exception('unused read %x' % pc)
            d = disp(op) if '(a4)' in op else None
            name = jt_target(EXE, d) if d is not None else None
            if name == 'OV4_3DA':
                close(); cur = (sample, mask, [])
            else:
                assert name in ('OV4_10922', 'OV4_11754', 'OV4_11FF2', 'OV4_126E2'), (hex(pc), op)
                close(); table.append('{ layer: %d },' % layers); layers += 1
        elif m == 'move.w' and args[1] == '(a3)': cur[2].append(num(args[0]))
        elif m == 'clr.w' and args == ['(a3)']: cur[2].append(0)
        elif m == 'move.l' and args[1] == '(a3)': cur[2].append('D4' if args[0].endswith('(a0, d0.l)') else 'C8A')
        pc = nxt
    close()
    assert layers == 4, layers
    return table

def main():
    s = sampler()
    L = [HEAD, '/** sample i, wall value v (0..7) -> the flags set to 1 */', 'export const SAMPLES: readonly (readonly (readonly number[])[])[] = [']
    for vals in s:
        L.append('  [%s],' % ', '.join('[%s]' % ', '.join('0x%x' % f for f in v) for v in vals))
    L.append('];')
    for name, lo, hi in (('GROUND', 0x34aa, 0x4644), ('MIDDLE', 0x4756, 0x4e2a), ('WALLS_FAR', 0x2ae4, 0x2ebc), ('WALLS_NEAR', 0x2fcc, 0x3206)):
        root, nodes = graph(lo, hi)
        L.append(ts_graph(name, root, nodes))
        print(name, len(nodes), 'nodes')
    out_table = outdoor()
    L.append('/** the outdoor composer: squares by the sampler offset read (-1: the party square), in drawing order */')
    L.append('export type Square = { readonly ground: number; readonly item: Item4 } | { readonly thing: number; readonly items: readonly Item4[] } | { readonly layer: number };')
    L.append('export const OUTDOOR: readonly Square[] = [')
    L += ['  ' + row for row in out_table]
    L.append('];')
    print('OUTDOOR', len(out_table), 'rows')
    out = os.path.join(os.path.dirname(__file__), '..', 'view-tables.ts')
    open(out, 'w').write('\n'.join(L) + '\n')
    print('wrote', os.path.abspath(out), os.path.getsize(out))
main()

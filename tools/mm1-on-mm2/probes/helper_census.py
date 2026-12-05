#!/usr/bin/env python3
"""m1m2 probe: the MM.EXE helper vocabulary of the 54 table overlays' handlers (docs/mm1-on-mm2/design.md section 2.2).

Static recursive descent (capstone, 16-bit) from every dispatcher table handler and the shared miss path CS:0xF4B5, following overlay-local
calls and jumps, stopping at ret / a jump into MM.EXE / an indirect jump.  Counts (integers only, no text, no code bytes are written):
  - static call / jump sites per MM.EXE routine (named by MM.RSM)
  - character-record field offsets used through the `mov bp, imm ... [bp + di]` idiom
  - overlay-data reads / writes (getod / putod) and DS globals touched
  - text pointer loads (`mov ax, imm ; mov [0x3bd4], ax`), the stack-discard idiom (`pop ax` / `pop` at handler level), indirect transfers
DEMON.OVR is skipped on purpose (its table-less typed-word gate is never analysed by this project).
usage: helper_census.py MM1_DIR RSM_JSON [OUT.json]"""
import sys, os, json, struct, glob, collections, re
import capstone

mm1, rsm = sys.argv[1], sys.argv[2]
out_path = sys.argv[3] if len(sys.argv) > 3 else None
syms = json.load(open(rsm))
code_sym = {o: n for n, t, o in syms if t == 2}
data_sym = sorted((o, n) for n, t, o in syms if t == 3)
md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_16); md.detail = False
CB, DB, DISPATCH, MISS = 0xF48F, 0xC940, 0xF4A1, 0xF4B5

def dname(a):
    best = None
    for o, n in data_sym:
        if o <= a: best = (o, n)
        else: break
    if not best: return '%#x' % a
    return best[1] if best[0] == a else '%s+%#x' % (best[1], a - best[0])

def layout(c):
    s = c[DISPATCH - CB:]
    if not (s[0] == 0xa0 and s[1] == 0x3a and s[2] == 0x3c and s[3] == 0xbb): return None
    w = lambda i: s[i] | (s[i + 1] << 8)
    i = j = -1
    for k in range(0x60):
        if i < 0 and s[k] == 0x22 and s[k + 1] == 0x87: i = k
        if j < 0 and s[k] == 0x8b and s[k + 1] == 0xbf: j = k
    return {'count': w(16), 'cells': w(8), 'masks': w(i + 2), 'handlers': w(j + 2)}

helpers = collections.Counter(); helper_ovls = collections.defaultdict(set)
fields_r = collections.Counter(); fields_w = collections.Counter()
globals_r = collections.Counter(); globals_w = collections.Counter()
tot = collections.Counter(); per_ovl = {}
for path in sorted(glob.glob(os.path.join(mm1, '*.OVR'))):
    name = os.path.basename(path)[:-4].upper()
    if name == 'DEMON': continue
    d = open(path, 'rb').read()
    magic, cbase, csz, dbase, dsz, bss, entry = struct.unpack_from('<7H', d, 0)
    c, dat = d[14:14 + csz], d[14 + csz:]
    lay = layout(c)
    if not lay: continue
    od = lambda a: dat[a - DB] if 0 <= a - DB < len(dat) else 0
    n = od(lay['count'])
    entries = set()
    for k in range(n):
        h = od(lay['handlers'] + 2 * k) | (od(lay['handlers'] + 2 * k + 1) << 8)
        if CB <= h < CB + csz: entries.add(h)
    nh = len(entries)
    entries.add(MISS)
    seen, subs, work = set(), set(), list(entries)
    o = collections.Counter()
    while work:
        a = work.pop()
        if a in seen or not (CB <= a < CB + csz): continue
        last_bp = None
        for i in md.disasm(c[a - CB:], a):
            if i.address in seen: break
            seen.add(i.address); o['insn'] += 1
            m, ops = i.mnemonic, i.op_str
            if m == 'mov' and re.fullmatch(r'bp, 0x[0-9a-f]+|bp, \d+', ops): last_bp = int(ops.split(', ')[1], 0)
            if '[bp + di]' in ops or '[di + bp]' in ops:
                if last_bp is not None:
                    (fields_w if ops.startswith('byte ptr [bp + di]') or ops.startswith('word ptr [bp + di]') else fields_r)[last_bp] += 1
                o['field'] += 1
            for mm in re.finditer(r'\[(0x[0-9a-f]+)\]', ops):
                addr = int(mm.group(1), 16); dst = ops.startswith(mm.group(0)) or ops.split(', ')[0].endswith(mm.group(0))
                if addr >= DB:
                    o['putod' if dst and m in ('mov', 'inc', 'dec', 'or', 'and', 'add', 'sub', 'xor') else 'getod'] += 1
                else:
                    (globals_w if dst and m != 'cmp' else globals_r)[dname(addr)] += 1
            if m == 'mov' and ops == 'word ptr [0x3bd4], ax': o['textptr'] += 1
            if m == 'pop' and ops in ('ax', 'bx', 'cx', 'dx'): o['pop'] += 1
            if m in ('call', 'jmp') or m.startswith('j') or m == 'loop':
                if ops.startswith('0x'):
                    t = int(ops, 16) & 0xffff
                    if t < CB:
                        nm = code_sym.get(t, '%#x' % t); helpers[(nm, m == 'call')] += 1; helper_ovls[nm].add(name)
                        o['helper'] += 1
                        if m == 'jmp': break
                    else:
                        work.append(t)
                        if m == 'call': subs.add(t)
                        if m == 'jmp': break
                else:
                    o['indirect'] += 1
                    if m == 'jmp': break
            if m in ('ret', 'retf', 'iret'): break
    o['handlers'] = nh; o['subs'] = len(subs); o['cells'] = n
    per_ovl[name] = dict(o); tot.update(o)

res = {
    'overlays': len(per_ovl), 'totals': dict(tot),
    'helpers': sorted(([nm, 'call' if isc else 'jmp', k, len(helper_ovls[nm])] for (nm, isc), k in helpers.items()), key=lambda r: -r[2]),
    'fieldsRead': sorted(([f, k] for f, k in fields_r.items()), key=lambda r: -r[1]),
    'fieldsWrite': sorted(([f, k] for f, k in fields_w.items()), key=lambda r: -r[1]),
    'globalsRead': globals_r.most_common(40), 'globalsWrite': globals_w.most_common(40),
    'perOverlay': per_ovl,
}
if out_path: json.dump(res, open(out_path, 'w'), indent=1)
print('overlays', res['overlays'], 'totals', res['totals'])
print('distinct helpers', len({h[0] for h in res['helpers']}))
for h in res['helpers']: print(' ', h)
print('fields read', res['fieldsRead'][:40]); print('fields write', res['fieldsWrite'][:40])
print('globals read', res['globalsRead'][:25]); print('globals write', res['globalsWrite'][:25])

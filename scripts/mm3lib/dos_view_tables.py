#!/usr/bin/env python3
"""MM3 (DOS): the tables the walker's 3-D views and monster list need, read from the user's own MM3.EXE.

Writes, under the gitignored public/assets/mm3/dosvga/data/:
  indoor-view.json    the 44 wall slots and the chains of draws (see dos_indoor_view.py)
  outdoor-view.json   the facing offsets, terrain names and draw records (see dos_outdoor_view.py)
  monster-names.json  the 90 names, through the program's own table of pointers

The program is packed: tools/mm3_executrix_unpack/run.py unpacks it into build/cache/ by running its own
unpacker. That and this script need `unicorn` and `capstone`; `ensure()` runs them with the Python of
tools/mm2/rules_oracle/.venv when there is one. Offsets below are offsets in the unpacked file; the values
they lead to are read at run time and are not kept in the repository.
"""
import json
import os
import re
import struct
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
UNPACKED = os.path.join(REPO, 'build', 'cache', 'mm3', 'MM3_original_reconstructed.exe')
UNPACKER = os.path.join(REPO, 'tools', 'mm3_executrix_unpack', 'run.py')
OUT = os.path.join(REPO, 'public', 'assets', 'mm3', 'dosvga', 'data')
PATHS = {k: os.path.join(OUT, k + '.json') for k in ('indoor-view', 'outdoor-view', 'monster-names')}
DG = 0x188F0                  # where the data segment starts in the unpacked file
DRIVER_PATTERNS = 0xB6A       # in the `vga` display driver: the four row / column masks of the shrinking blit


def _python() -> str:
    venv = os.path.join(REPO, 'tools', 'mm2', 'rules_oracle', '.venv', 'bin', 'python')
    return venv if os.path.exists(venv) else sys.executable


def ensure() -> dict[str, str]:
    """The three files' paths, making them first if any is missing or older than this script."""
    if not all(os.path.exists(p) and os.path.getmtime(p) >= os.path.getmtime(__file__) for p in PATHS.values()):
        subprocess.run([_python(), os.path.abspath(__file__)], check=True, stdout=sys.stderr)
    return PATHS


def _indoor(D, md):
    BASE = 0xB860
    s8 = lambda v: v - 256 if v > 127 else v
    s16 = lambda v: v - 0x10000 if v & 0x8000 else v

    SPR = {0xC4AA: 'wl1', 0xC4AE: 'wl2', 0xC4B2: 'wl3', 0xC4B6: 'wl4', 0xA742: 'objects'}

    # ---------------------------------------------------------------- FUNC_A
    SLOT_ARMS, SLOT_GEOM = [], []


    def arm_globals(a):
        out = []
        for ins in md.disasm(D[a:a + 32], a):
            b = ins.bytes
            if b[:2] == b'\xfe\x06':
                out.append(struct.unpack_from('<H', b, 2)[0])
            elif b[:1] == b'\xa2':
                out.append(struct.unpack_from('<H', b, 1)[0])
            elif ins.mnemonic in ('jmp', 'ret', 'retf'):
                break
        return out


    for i, m in enumerate(re.finditer(rb'\x2e\xff\xa7', D[0xC395:0xDD3D])):
        a = m.start() + 0xC395
        tf = BASE + struct.unpack_from('<H', D, a + 3)[0]
        SLOT_ARMS.append([arm_globals(BASE + struct.unpack_from('<H', D, tf + 2 * k)[0]) for k in range(7)])
        SLOT_GEOM.append([(s8(D[DG + 0x12C8 + f * 0x2E + i]), s8(D[DG + 0x1380 + f * 0x2E + i]),
                           struct.unpack_from('<H', D, DG + 0x1438 + f * 0x58 + i * 2)[0],
                           D[DG + 0x1598 + f * 0x58 + i * 2]) for f in range(4)])
    NSLOT = len(SLOT_ARMS)

    # ---------------------------------------------------------------- builders
    def unit_at(p):
        """`inc si;inc si; <store word[si]>` -> (kind, value, end)."""
        if D[p:p + 2] != b'\x46\x46':
            return None
        tbl = None
        torch = False
        for ins in md.disasm(D[p + 2:p + 42], p + 2):
            b, o = ins.bytes, ins.op_str
            if ins.mnemonic == 'mov' and o.startswith('word ptr [si],'):
                src = o.split(',', 1)[1].strip()
                if src.startswith('0x') or src.lstrip('-').isdigit():
                    return ('imm', s16(int(src, 0)), ins.address + ins.size)
                if torch:
                    return ('torch', None, ins.address + ins.size)
                if tbl is not None:
                    k = 'pairinv' if b'\xf7\xd8\x1b\xc0\x40' in D[p:ins.address] else 'pair'
                    return (k, (D[DG + tbl], D[DG + tbl + 1]), ins.address + ins.size)
                blob = D[p:ins.address + ins.size]
                if b'\xa0\x85\x01' in blob and b'\xba\x02\x00' in blob:
                    return ('alt2', None, ins.address + ins.size)
                if b'\xa0\x85\x01' in blob:
                    return ('alt', None, ins.address + ins.size)
                return ('expr', None, ins.address + ins.size)
            if b[:2] == b'\x8a\x87':
                tbl = struct.unpack_from('<H', b, 2)[0]
            elif b[:3] == b'\xa0\x5d\x01':
                torch = True
            if ins.mnemonic in ('mov', 'or', 'and', 'add', 'sub', 'xor', 'imul', 'shl',
                                'sar', 'cwde', 'cbw', 'inc', 'dec', 'neg', 'sbb'):
                continue
            if ins.mnemonic == 'jmp' and (tbl is not None or torch) and b[0] == 0xEB:
                # branch merges into a shared `mov ah,0 / mov word[si],ax` tail
                tgt = ins.address + ins.size + s8(b[1])
                r = _tail(tgt)
                if r is None:
                    return None
                end = r
                if torch:
                    return ('torch', None, ins.address + ins.size)
                k = 'pairinv' if b'\xf7\xd8\x1b\xc0\x40' in D[p:ins.address] else 'pair'
                return (k, (D[DG + tbl], D[DG + tbl + 1]), ins.address + ins.size)
            return None
        return None


    def _tail(p):
        for ins in md.disasm(D[p:p + 12], p):
            if ins.mnemonic == 'mov' and ins.op_str.startswith('word ptr [si],'):
                return ins.address + ins.size
            if ins.mnemonic not in ('mov', 'cbw', 'cwde', 'inc'):
                return None
        return None


    def block_at(p):
        """Four units starting at p -> (x, y, flagsSpec, frameSpec, end) or None."""
        vals, q = [], p
        for _ in range(4):
            u = unit_at(q)
            if not u:
                return None
            vals.append((u[0], u[1]))
            q = u[2]
        if vals[0] != ('imm', -1) and vals[0][0] == 'imm' and vals[1][0] == 'imm':
            return (vals[0][1], vals[1][1], vals[2], vals[3], q)
        return None


    def guard_je(p):
        """`cmp byte[G],0 / je` or `mov al,[G]/mov ah,0/or ax,ax/je` ending at p."""
        if D[p - 7:p - 5] == b'\x80\x3e' and D[p - 3] == 0 and D[p - 2] == 0x74:
            return struct.unpack_from('<H', D, p - 5)[0], p - 7
        if D[p - 9] == 0xA0 and D[p - 6:p - 4] == b'\xb4\x00' and D[p - 4:p - 2] == b'\x0b\xc0' and D[p - 2] == 0x74:
            return struct.unpack_from('<H', D, p - 8)[0], p - 9
        return None


    def precond(start, blockstart):
        """Walk back over preceding `jne` tests.

        A `jne` whose target is the block itself is an *OR guard* (any of these
        kinds -> draw); any other `jne` target is an occlusion *precondition*
        (skip the whole slot)."""
        pre, org, p = [], [], start
        while True:
            if D[p - 9] == 0xA0 and D[p - 6:p - 4] == b'\xb4\x00' and D[p - 4:p - 2] == b'\x0b\xc0' and D[p - 2] == 0x75:
                g, tgt, n = struct.unpack_from('<H', D, p - 8)[0], p + s8(D[p - 1]), 9
            elif D[p - 7:p - 5] == b'\x80\x3e' and D[p - 3] == 0 and D[p - 2] == 0x75:
                g, tgt, n = struct.unpack_from('<H', D, p - 5)[0], p + s8(D[p - 1]), 7
            else:
                return pre, org
            (org if tgt == blockstart else pre).append(g)
            p -= n


    # scan both builders for chains: (guardGlobal, block) sequences
    CHAINS = []          # [(spriteName, [ (guard, x,y,flagSpec,frameSpec) ... ], precondList)]
    for lo, hi, spr0 in ((0xE607, 0x105FE, 'wl4'), (0xDD3D, 0xE607, 'wl2')):
        cur, p = spr0, lo
        chain = None
        while p < hi:
            # sprite switch
            if D[p:p + 6] == b'\x46\x46\xc7\x04\xff\xff':
                seg = D[p + 8:p + 22]
                addrs = [struct.unpack_from('<H', seg, i + 1)[0] for i in range(len(seg) - 2) if seg[i] == 0xA1]
                addrs += [struct.unpack_from('<H', seg, i + 2)[0] for i in range(len(seg) - 3) if seg[i:i + 2] == b'\x8b\x16']
                if addrs:
                    cur = SPR.get(min(addrs), 'p%04X' % min(addrs))
                p += 6
                chain = None
                continue
            blk = block_at(p)
            g = guard_je(p) if blk else None
            if blk and g:
                e = blk[4]
                if D[e] == 0xEB:
                    lbl = e + 2 + s8(D[e + 1])
                elif D[e] == 0xE9:
                    lbl = e + 3 + s16(struct.unpack_from('<H', D, e + 1)[0])
                else:
                    lbl = e
                if chain is None or chain['lbl'] != lbl:
                    pre, org = precond(g[1], p)
                    chain = {'spr': cur, 'items': [], 'pre': pre, 'or': org, 'end': None, 'lbl': lbl}
                    CHAINS.append(chain)
                guards = [g[0]] + (chain['or'] if not chain['items'] else [])
                chain['items'].append((guards, blk[0], blk[1], blk[2], blk[3]))
                chain['end'] = blk[4]
                p = blk[4]
                continue
            p += 1

    ids: dict[int, int] = {}
    num = lambda g: ids.setdefault(g, len(ids))
    slots = [{'geom': [list(g) for g in SLOT_GEOM[i]], 'arms': [[num(g) for g in arm] for arm in SLOT_ARMS[i]]}
             for i in range(NSLOT)]

    def spec(s):
        return {'kind': s[0]} if s[1] is None else {'kind': s[0], 'value': list(s[1]) if isinstance(s[1], tuple) else s[1]}

    chains = [{'sprite': c['spr'], 'pre': [num(g) for g in c['pre']],
               'items': [{'guards': [num(g) for g in gs], 'x': x, 'y': y, 'flags': spec(fl), 'frame': spec(fr)}
                         for gs, x, y, fl, fr in c['items']]} for c in CHAINS]
    return {'_meta': {'slotCount': NSLOT, 'facingOrder': ['N', 'S', 'E', 'W'], 'globalCount': len(ids)},
            'slots': slots, 'chains': chains}


def _outdoor(D, md, patterns):
    """The draw records of the outdoor builder (file 0x1065A-0x1269B)."""
    ins = list(md.disasm(D[0x1065A:0x1269C], 0x1065A))
    s16 = lambda v: v - 0x10000 if v >= 0x8000 else v
    s8 = lambda v: v - 256 if v > 127 else v
    starts = [n for n, i in enumerate(ins) if i.mnemonic == 'mov' and i.op_str == 'word ptr [si], 0xffff']
    starts.append(len(ins))
    records = []
    for a, b in zip(starts, starts[1:]):
        blk, pre = ins[a:b], ins[max(0, a - 45):a]
        mask = xtab = None
        for j in range(len(pre) - 1, -1, -1):
            if pre[j].mnemonic == 'lcall' and pre[j].op_str == '0xd76, 0x5b5':       # read a wall word
                w = pre[max(0, j - 26):j]
                imms = [x.op_str.split(', ')[1] for x in w if x.mnemonic == 'mov' and x.op_str.startswith('ax, ')
                        and x.op_str.split(', ')[1][0].isdigit()]
                if imms:
                    mask = int(imms[0], 0)
                tabs = [x for x in w if x.mnemonic == 'mov' and 'byte ptr [bx + ' in x.op_str]
                if len(tabs) >= 2:
                    xtab = int(tabs[-1].op_str.split('+ ')[1].rstrip(']'), 16)
                break
        if mask not in (0x7, 0x70) or not any('[bx - 0x3b58]' in x.op_str for x in blk):
            continue                                                                 # not a terrain record
        fields = []
        for j, x in enumerate(blk):
            if x.mnemonic != 'mov' or not x.op_str.startswith('word ptr [si], '):
                continue
            src = x.op_str.split('word ptr [si], ')[1]
            if src in ('dx', '0xffff'):
                continue
            if src != 'ax':
                fields.append(('imm', s16(int(src, 0))))
                continue
            prev = [y.op_str for y in blk[max(0, j - 5):j] if y.mnemonic == 'mov']
            tbl = [p for p in prev if 'byte ptr [bx + ' in p]
            if tbl:
                fields.append(('pair', int(tbl[-1].split('+ ')[1].rstrip(']'), 16)))
            else:
                assert any('[0x185]' in p for p in prev), 'unread field'
                fields.append(('alt', None))
        assert fields and len(fields) % 4 == 0, 'unread record'
        for t in range(0, len(fields), 4):
            x, y, fl, fr = fields[t:t + 4]
            frame = {'values': [D[DG + fr[1]], D[DG + fr[1] + 1]]} if fr[0] == 'pair' else fr[1]
            records.append({'layer': 'ground' if mask == 0x70 else 'overlay',
                            'slot': None if xtab is None else xtab - 0x12C8, 'x': x[1], 'y': y[1],
                            'flags': 'ALT' if fl[0] == 'alt' else fl[1], 'frame': frame})
    offsets = lambda base: [[s8(D[DG + base + f * 0x2E + i]) for i in range(46)] for f in range(4)]
    # the terrain names: 18 near pointers into the data segment, after the entry that means "none"
    terrain = [None] + [_string(D, struct.unpack_from('<H', D, DG + 0x5A48 + 2 * k)[0]) for k in range(18)]
    return {'_meta': {'recordCount': len(records), 'facingOrder': 'N, S, E, W'}, 'terrain': terrain,
            'pat': patterns, 'clip': {'x0': 8, 'y0': 8, 'x1': 223, 'y1': 138},
            'dxt': offsets(0x12C8), 'dyt': offsets(0x1380), 'records': records}


def _string(D, at):
    return D[DG + at:D.index(0, DG + at)].decode('latin-1')


def _patterns(cc_dos) -> list[int]:
    """The shrinking blit's masks, from the display driver inside the user's MM3.CC."""
    data = open(os.path.join(REPO, 'data', 'mm3', 'dosvga', 'MM3.CC'), 'rb').read()
    entry = {e.hash: e for e in cc_dos.parse(data)[0]}[cc_dos.hash_filename('vga')]
    return list(struct.unpack_from('<4H', cc_dos.extract_entry(data, entry)[0], DRIVER_PATTERNS))


def main():
    from capstone import Cs, CS_ARCH_X86, CS_MODE_16
    sys.path.insert(0, os.path.join(REPO, 'scripts'))
    from mm3lib import cc_dos
    if not os.path.exists(UNPACKED):
        subprocess.run([sys.executable, UNPACKER], check=True)
    D = open(UNPACKED, 'rb').read()
    md = Cs(CS_ARCH_X86, CS_MODE_16)
    patterns = _patterns(cc_dos)
    out = {
        'indoor-view': _indoor(D, md),
        'outdoor-view': _outdoor(D, md, patterns),
        # 90 near pointers, one per monster number
        'monster-names': [_string(D, struct.unpack_from('<H', D, DG + 0x5632 + 2 * k)[0]) for k in range(90)],
    }
    os.makedirs(OUT, exist_ok=True)
    for name, value in out.items():
        json.dump(value, open(PATHS[name], 'w'))
        print('wrote', os.path.relpath(PATHS[name], REPO))


if __name__ == '__main__':
    main()

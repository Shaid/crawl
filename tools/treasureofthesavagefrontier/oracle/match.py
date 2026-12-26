"""Map from Gateway's routines to Treasures', by the shape of their code.

A routine is matched on its instructions with every number masked. From the
instructions that align, the map also takes the pairs of A4 data offsets and of
called routines, and lists the other numbers that differ. A match says nothing
about behaviour: run.py asks the vectors. Writes build/tsf/match.json.

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/match.py
"""
import bisect
import collections
import difflib
import json
import re
import struct
import sys
from pathlib import Path

import capstone

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
GSF_ORACLE = ROOT / 'tools/gatewaytothesavagefrontier/oracle'
OUT = ROOT / 'build/tsf/match.json'
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(GSF_ORACLE))
import tsf  # noqa: E402
import gsf  # noqa: E402

NUM = re.compile(r'-?\$[0-9a-f]+|#-?\d+|\b\d+\b')


A4_OPERAND = re.compile(r'(-?)\$([0-9a-f]+)\(a4')


def a4_off(m):
    """An A4 displacement counted downwards: most are negative in the code."""
    return int(m[2], 16) if m[1] else -int(m[2], 16)


class Image:
    def __init__(self, hunks, code, data_at, stubs):
        self.md = md = capstone.Cs(capstone.CS_ARCH_M68K, capstone.CS_MODE_M68K_000)
        md.skipdata = True
        self.ins = {}
        for a, h in code:
            for i in md.disasm(bytes(h), a):
                self.ins[i.address] = (i.mnemonic, i.op_str)
        self.code = code
        self.a4 = data_at[0] + 0x7FFE
        data = data_at[1]
        # strings between routines put the linear sweep out of step: decode again from every call target
        seeds = {struct.unpack_from('>I', data, o + 2)[0] for o in range(0, len(data) - 5, 2) if data[o:o + 2] == b'\x4e\xf9'}
        seeds |= set(stubs.values())
        for _ in range(3):
            for a in sorted(seeds):
                self.resync(a)
            seeds = set()
            for a, (m, op) in list(self.ins.items()):
                x = re.fullmatch(r'\$([0-9a-f]+)(\(pc\))?(\.[lw])?', op)
                if x and m in ('jsr', 'bsr', 'bsr.b', 'bsr.w'):
                    seeds.add(int(x[1], 16))
        self.order = sorted(self.ins)
        self.jt = {}  # a4 offset -> target
        for o in range(0, len(data) - 5, 2):
            if data[o:o + 2] == b'\x4e\xf9':
                t = struct.unpack_from('>I', data, o + 2)[0]
                if t in self.ins:
                    self.jt[0x7FFE - o] = t
        self.jt.update({k: v for k, v in stubs.items()})
        starts = {t for t in self.jt.values() if t in self.ins}
        prev = None
        for a in self.order:
            m, op = self.ins[a]
            t = self.target(a)
            if t is not None and m in ('jsr', 'bsr', 'bsr.b', 'bsr.w') and t in self.ins:
                starts.add(t)
            if prev == 'rts' and (m.startswith('link') or (m.startswith('movem') and '-(a7)' in op)):
                starts.add(a)
            prev = m
        self.starts = sorted(starts)
        self.index = {a: i for i, a in enumerate(self.order)}

    def resync(self, a):
        """Decode from `a` until the sweep agrees again; false if `a` is not code."""
        if a in self.ins or a & 1:
            return a in self.ins
        for lo, h in self.code:
            if lo <= a < lo + len(h):
                break
        else:
            return False
        for i in self.md.disasm(bytes(h[a - lo:]), a):
            if i.address in self.ins:
                break
            for k in range(i.address + 2, i.address + i.size, 2):
                self.ins.pop(k, None)
            self.ins[i.address] = (i.mnemonic, i.op_str)
        # the instruction that ran over `a` is not one
        for k in range(a - 2, a - 12, -2):
            self.ins.pop(k, None) if k in self.ins and self.md_size(lo, h, k) > a - k else None
        return True

    def md_size(self, lo, h, k):
        return next((i.size for i in self.md.disasm(bytes(h[k - lo:k - lo + 12]), k)), 0)

    def target(self, a):
        """The address a call goes to, through the jump table or directly."""
        m, op = self.ins[a]
        if m not in ('jsr', 'bsr', 'bsr.b', 'bsr.w', 'jmp'):
            return None
        x = re.fullmatch(r'(-?)\$([0-9a-f]+)\(a4\)', op)
        if x:
            return self.jt.get(a4_off(x))
        x = re.fullmatch(r'\$([0-9a-f]+)(\(pc\))?(\.[lw])?', op)
        return int(x[1], 16) if x else None

    def opens(self, a):
        for lo, h in self.code:
            if lo <= a < lo + len(h) - 4 and not a & 1:
                head = bytes(h[a - lo:a - lo + 2])
                return head in (b'\x4e\x55', b'\x48\xe7') or bytes(h[a - lo - 2:a - lo]) == b'\x4e\x75'
        return False

    def body(self, start):
        j = bisect.bisect_right(self.starts, start)
        end = self.starts[j] if j < len(self.starts) else 1 << 31
        i = self.index[start]
        out = []
        while i < len(self.order) and self.order[i] < end and len(out) < 3000:
            out.append(self.order[i])
            i += 1
        # trailing data after the last return or jump
        for k in range(len(out) - 1, -1, -1):
            if self.ins[out[k]][0] in ('rts', 'rte', 'jmp', 'bra', 'bra.b', 'bra.w'):
                return out[:k + 1]
        return out

    def token(self, a):
        m, op = self.ins[a]
        if self.target(a) is not None and m != 'jmp':
            return 'call'
        if m.startswith('b') or m.startswith('db'):
            return m.split('.')[0]
        return m + ' ' + NUM.sub('N', op)


def gsf_image():
    hunks = gsf.load_hunks()
    return Image(hunks, hunks[:1], hunks[1], {})


def tsf_image():
    hunks, stubs, d = tsf.load()
    return Image(hunks, [h for i, h in enumerate(hunks) if i != d and h[1]], hunks[d], stubs)


def wanted(g):
    """Every Gateway routine an oracle names."""
    out = collections.defaultdict(set)
    for f in sorted(GSF_ORACLE.glob('*.py')):
        text = f.read_text()
        for x in re.finditer(r'0x([0-9A-Fa-f]{4,5})\b', text):
            v = int(x[1], 16)
            # a routine only called from where no start was seen: it follows a return or a jump
            # a routine that no call seen reaches: it opens with a frame or follows a return
            if v not in g.starts and v >= gsf.BASE and g.opens(v):
                g.resync(v)
                g.order = sorted(g.ins)
                g.index = {a: i for i, a in enumerate(g.order)}
                bisect.insort(g.starts, v)
            if v in g.starts:
                out[v].add(f.stem)
            if v in g.jt:
                out[g.jt[v]].add(f.stem)
    return out


def grams(toks):
    return collections.Counter(zip(toks, toks[1:], toks[2:])) if len(toks) > 2 else collections.Counter(toks)


def main():
    g, t = gsf_image(), tsf_image()
    tbody = {s: t.body(s) for s in t.starts if s in t.index}
    ttok = {s: [t.token(a) for a in b] for s, b in tbody.items()}
    tgr = {s: grams(v) for s, v in ttok.items()}
    todo = wanted(g)
    for im in (g, t):
        im.order = sorted(im.ins)
        im.index = {a: i for i, a in enumerate(im.order)}
        im.starts = [a for a in im.starts if a in im.ins]
    result = {}
    inside = {}
    todo = {k: v for k, v in todo.items() if k in g.ins}
    # calls made by a matched routine are worth matching too
    # every routine is matched, for the data offsets and calls it pairs; the named ones are reported
    queue = sorted(set(todo) | set(g.starts))
    for start in queue:
        body = g.body(start)
        toks = [g.token(a) for a in body]
        gg = grams(toks)
        near = sorted(tbody, key=lambda s: -sum((gg & tgr[s]).values()) / (1 + max(len(toks), len(ttok[s]))))[:12]
        best, score, sm_best = None, 0.0, None
        for s in near:
            sm = difflib.SequenceMatcher(None, toks, ttok[s], autojunk=False)
            r = sm.ratio()
            if r > score:
                best, score, sm_best = s, r, sm
        entry = {'oracles': sorted(todo.get(start, [])), 'len': len(toks), 'to': best, 'tlen': len(ttok.get(best, [])),
                 'score': round(score, 4), 'a4': [], 'calls': [], 'numbers': []}
        if best is not None and score > 0.5:
            tb = tbody[best]
            for i, j, n in sm_best.get_matching_blocks():
                for k in range(n):
                    a, b = body[i + k], tb[j + k]
                    inside.setdefault(a, b)
                    if toks[i + k] == 'call':
                        entry['calls'].append([g.target(a), t.target(b)])
                        continue
                    if g.ins[a][0].startswith(('b', 'db')) and not g.ins[a][0].startswith(('bset', 'bclr', 'btst', 'bchg')):
                        continue
                    x, y = g.ins[a][1], t.ins[b][1]
                    for p, q in zip(x.split(', '), y.split(', ')):
                        m1, m2 = A4_OPERAND.search(p), A4_OPERAND.search(q)
                        if m1 and m2:
                            entry['a4'].append([a4_off(m1), a4_off(m2)])
                        elif p != q:
                            entry['numbers'].append([hex(a), g.ins[a][0], p, q])
        entry['named'] = start in todo
        result[start] = entry
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({'routines': result, 'inside': inside, 'gsf_jt': g.jt, 'tsf_jt': t.jt}))
    bands = collections.Counter()
    for e in (e for k, e in result.items() if k in todo):
        bands['same shape' if e['score'] == 1 else '>=0.9' if e['score'] >= 0.9 else '>=0.7' if e['score'] >= 0.7 else 'weak'] += 1
    print(len(todo), 'routines named by the oracles;', dict(bands))


if __name__ == '__main__':
    main()

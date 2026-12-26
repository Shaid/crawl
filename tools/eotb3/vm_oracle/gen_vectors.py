"""Random made-up AESOP programs, run on the shipped interpreter (harness.py).
The committed vectors hold only our own bytecode and state.

  tools/mm2/rules_oracle/.venv/bin/python tools/eotb3/vm_oracle/gen_vectors.py
"""
import base64
import gzip
import json
import random
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from harness import Machine  # noqa: E402

OPS = ('BRT BRF BRA CASE PUSH DUP NOT SETB NEG ADD SUB MUL DIV MOD EXP BAND BOR XOR BNOT SHL SHR LT LE EQ NE GE GT '
       'INC DEC SHTC INTC LNGC RCRS CALL SEND PASS JSR RTS AIM AIS LTBA LTWA LTDA LETA LAB LAW LAD SAB SAW SAD LABA LAWA LADA '
       'SABA SAWA SADA LEAA LSB LSW LSD SSB SSW SSD LSBA LSWA LSDA SSBA SSWA SSDA LESA LXB LXW LXD SXB SXW SXD LXBA LXWA LXDA '
       'SXBA SXWA SXDA LEXA SXAS LECA SOLE END BRK').split()
O = {n: i for i, n in enumerate(OPS)}

MAIN, BASE, OTHER = 10, 11, 12
STATIC = 48          # bytes per class block
TABLE = 64           # bytes of code table
AUTO = 40            # auto area; THIS at offset 2
LONG_L, WORD_L, BYTE_L = 6, 8, 9
ARR, ARR_LEN = 26, 16   # bytes: offsets 26..11


class Asm:
    def __init__(self):
        self.b = bytearray()
        self.fix = []
        self.labels = {}

    def op(self, name, *operands):
        self.b.append(O[name])
        for kind, v in operands:
            if kind == 'b':
                self.b.append(v & 0xff)
            elif kind == 'w':
                if isinstance(v, str):
                    self.fix.append((len(self.b), v))
                    v = 0
                self.b += struct.pack('<H', v & 0xffff)
            else:
                self.b += struct.pack('<I', v & 0xffffffff)

    def const(self, v):
        if 0 <= v < 256 and random.random() < 0.8:
            self.op('SHTC', ('b', v))
        elif 0 <= v < 65536 and random.random() < 0.6:
            self.op('INTC', ('w', v))
        else:
            self.op('LNGC', ('d', v))

    def label(self, name):
        self.labels[name] = len(self.b)

    def done(self):
        for at, name in self.fix:
            struct.pack_into('<H', self.b, at, self.labels[name])
        return bytes(self.b)


class Gen:
    """One class's code: a header, a table, handlers and procedures."""

    def __init__(self, cls, imports, procs):
        self.a = Asm()
        self.a.b += bytes(14)
        self.a.label('table')
        self.a.b += bytes(random.randrange(256) for _ in range(TABLE))
        self.cls, self.imports, self.procs, self.n = cls, imports, procs, 0
        self.in_proc = False
        self.params = cls != BASE

    def lab(self):
        self.n += 1
        return f'L{self.n}'

    def index(self, limit, depth):
        """an index 0..limit-1 (limit a power of two) in the top slot"""
        a = self.a
        if random.random() < 0.6:
            a.const(random.randrange(limit))
        else:
            self.expr(depth - 1)
            a.op('PUSH'); a.const(limit - 1); a.op('BAND')
        if random.random() < 0.15:   # high bits the array forms do not use
            a.op('PUSH'); a.const(0x10000 * random.randrange(1, 9)); a.op('ADD')

    def signed_index(self, lo, hi):
        v = random.randrange(lo, hi)
        a = self.a
        a.const(abs(v))
        if v < 0:
            a.op('NEG')

    def obj(self):
        self.a.const(2)
        if random.random() < 0.1:
            self.a.op('PUSH'); self.a.const(0x10000); self.a.op('ADD')

    def pointer(self, depth):
        a = self.a
        k = random.choice(['LEAA', 'LESA', 'LECA', 'LETA', 'LEXA'])
        if k == 'LEAA':
            a.op(k, ('w', ARR))
        elif k == 'LESA':
            a.op(k, ('w', random.randrange(STATIC - 4)))
        elif k in ('LECA', 'LETA'):
            a.op(k, ('w', 'table'))
        else:
            self.obj(); a.op('LEXA', ('w', random.choice(self.imports['x'])))

    def args(self, n, depth):
        for _ in range(n):
            self.a.op('PUSH')
            self.expr(depth - 1)

    def expr(self, depth):
        """emit code leaving a value in the current top slot"""
        a = self.a
        leaf = ['const', 'const', 'local', 'param', 'static', 'table', 'extern']
        inner = ['sarr', 'aarr', 'xarr', 'tarr', 'unary', 'binary', 'binary', 'binary', 'aim', 'call', 'peek', 'send', 'jsr', 'sole', 'dup']
        k = random.choice(leaf if depth <= 0 else leaf + inner)
        if k == 'jsr' and not self.procs:
            k = 'const'
        if k == 'const':
            a.const(random.choice([0, 1, 2, 3, 7, 255, 256, 0x7fff, 0x8000, 0xffff, 0x10000, 0x7fffffff, -1, -2,
                                   random.randrange(-0x80000000, 0x80000000), random.randrange(200)]))
        elif k == 'local':
            n, off = random.choice([('LAB', BYTE_L), ('LAW', WORD_L), ('LAD', LONG_L), ('LAB', LONG_L), ('LAW', LONG_L)])
            a.op(n, ('w', off))
        elif k == 'param':
            if self.in_proc or not self.params:   # no parameter was passed: the core would read its caller's stack
                a.const(0); return
            a.op('LAD', ('w', random.choice([0, 0xfffc])))
        elif k == 'static':
            a.op(random.choice(['LSB', 'LSW', 'LSD']), ('w', random.randrange(STATIC - 4)))
        elif k == 'sarr':
            self.index(8, depth)
            a.op(random.choice(['LSBA', 'LSWA', 'LSDA']), ('w', random.randrange(STATIC - 12)))
        elif k == 'aarr':
            self.signed_index(-4, 5)
            a.op(random.choice(['LABA', 'LAWA', 'LADA']), ('w', ARR - 6))
        elif k == 'table':
            a.const(random.randrange(TABLE - 4))
            a.op(random.choice(['LTBA', 'LTWA', 'LTDA']), ('w', 'table'))
        elif k == 'tarr':
            self.signed_index(-8, 9)
            a.op(random.choice(['LTBA', 'LTWA', 'LTDA']), ('w', 14 + TABLE // 2))
        elif k == 'extern':
            self.obj(); a.op(random.choice(['LXB', 'LXW', 'LXD']), ('w', random.choice(self.imports['x'])))
        elif k == 'xarr':
            self.obj(); a.op('PUSH'); self.index(8, depth); a.op('SXAS')
            a.op(random.choice(['LXBA', 'LXWA', 'LXDA']), ('w', random.choice(self.imports['x'])))
        elif k == 'unary':
            self.expr(depth - 1)
            a.op(random.choice(['NOT', 'SETB', 'NEG', 'BNOT', 'INC', 'DEC']))
        elif k == 'binary':
            op = random.choice(['ADD', 'SUB', 'MUL', 'DIV', 'MOD', 'EXP', 'BAND', 'BOR', 'XOR', 'SHL', 'SHR',
                                'LT', 'LE', 'EQ', 'NE', 'GE', 'GT'])
            self.expr(depth - 1)
            if op in ('DIV', 'MOD'):
                # keep the dividend non-negative here; negative ones have their own cases
                a.op('PUSH'); a.const(0x7fffffff); a.op('BAND')
                a.op('PUSH'); a.const(random.randrange(1, 40))
                if random.random() < 0.2:
                    a.op('NEG')
            elif op == 'EXP':
                a.op('PUSH'); a.const(random.randrange(0, 6))
            elif op in ('SHL', 'SHR'):
                a.op('PUSH'); a.const(random.choice([0, 1, 4, 15, 31, 32, 33, 40, random.randrange(70)]))
            else:
                a.op('PUSH')
                if random.random() < 0.25:
                    a.const(random.randrange(4))
                else:
                    self.expr(depth - 1)
            a.op(op)
        elif k == 'aim':
            self.expr(depth - 1); a.op('PUSH')
            if random.random() < 0.5:
                a.const(random.choice([0, 1, 5, 0x1000, 0x8000, 0xffff, random.randrange(100)]))
            else:
                self.expr(depth - 1)
            if random.random() < 0.5:
                a.op('AIM', ('w', random.choice([1, 3, 26, 0x20, 0x100, 0xffff])))
            else:
                a.op('AIS', ('b', random.randrange(8)))
        elif k == 'call':
            fn = random.choice([0, 2, 3])
            n = random.randrange(0, 6)
            a.op('RCRS', ('w', self.imports['r'][fn])); self.args(n, depth); a.op('CALL', ('b', n))
        elif k == 'peek':
            a.op('RCRS', ('w', self.imports['r'][1])); a.op('PUSH'); self.pointer(depth); a.op('CALL', ('b', 1))
        elif k == 'send':
            a.const(random.choice([2, 2, 2, 2, 3, 1, 4095]))
            if random.random() < 0.05:
                a.op('PUSH'); a.const(1); a.op('NEG'); a.op('BOR')
            msg = random.choice([2, 2, 2, 3, 3, 9])
            n = random.randrange(0, 4) if msg == 2 else 0
            if msg == 2:
                n = max(n, 2)
            self.args(n, depth); a.op('SEND', ('b', n), ('w', msg))
        elif k == 'jsr':
            a.op('JSR', ('w', random.choice(self.procs)))
        elif k == 'sole':
            a.const(random.choice([1, 2, 3, 100])); a.op('SOLE'); a.op('PUSH'); a.const(1); a.op('NEG')
            a.op(random.choice(['EQ', 'NE']))
        elif k == 'dup':
            self.expr(depth - 1); a.op('DUP'); a.op(random.choice(['ADD', 'MUL', 'XOR', 'EQ']))

    def stmt(self, depth):
        a = self.a
        k = random.choice(['local', 'arr', 'static', 'sarr', 'extern', 'xarr', 'if', 'case', 'bra', 'expr', 'ptr'])
        if depth <= 0 and k in ('if', 'case', 'bra'):
            k = 'local'
        if k == 'local':
            n, off = random.choice([('SAB', BYTE_L), ('SAW', WORD_L), ('SAD', LONG_L), ('SAB', LONG_L), ('SAW', LONG_L)])
            self.expr(depth); a.op(n, ('w', off))
        elif k == 'arr':
            self.signed_index(-4, 5); a.op('PUSH'); self.expr(depth - 1)
            a.op(random.choice(['SABA', 'SAWA', 'SADA']), ('w', ARR - 6))
        elif k == 'static':
            self.expr(depth); a.op(random.choice(['SSB', 'SSW', 'SSD']), ('w', random.randrange(STATIC - 4)))
        elif k == 'sarr':
            self.index(8, depth); a.op('PUSH'); self.expr(depth - 1)
            a.op(random.choice(['SSBA', 'SSWA', 'SSDA']), ('w', random.randrange(STATIC - 12)))
        elif k == 'extern':
            self.obj(); a.op('PUSH'); self.expr(depth - 1)
            a.op(random.choice(['SXB', 'SXW', 'SXD']), ('w', random.choice(self.imports['x'])))
        elif k == 'xarr':
            self.obj(); a.op('PUSH'); self.index(8, depth); a.op('SXAS'); a.op('PUSH'); self.expr(depth - 1)
            a.op(random.choice(['SXBA', 'SXWA', 'SXDA']), ('w', random.choice(self.imports['x'])))
        elif k == 'if':
            end = self.lab()
            self.expr(depth - 1); a.op(random.choice(['BRT', 'BRF']), ('w', end))
            self.stmt(depth - 1); self.stmt(0)
            a.label(end)
        elif k == 'case':
            end, dflt = self.lab(), self.lab()
            values = random.sample([0, 1, 2, 3, -1, 100], random.randrange(0, 5))
            if random.random() < 0.6:
                a.const(random.choice(values or [5]) & 0xffffffff)
            else:
                self.expr(depth - 1)
            arms = [self.lab() for _ in values]
            a.op('CASE', ('w', len(values)))
            for v, arm in zip(values, arms):
                a.b += struct.pack('<i', v)
                a.fix.append((len(a.b), arm)); a.b += b'\0\0'
            a.fix.append((len(a.b), dflt)); a.b += b'\0\0'
            for arm in arms:
                a.label(arm); self.stmt(0); a.op('BRA', ('w', end))
            a.label(dflt); self.stmt(0)
            a.label(end)
        elif k == 'bra':
            end = self.lab()
            a.op('BRA', ('w', end)); self.stmt(0); a.label(end)
        elif k == 'expr':
            self.expr(depth)
        elif k == 'ptr':
            a.op('RCRS', ('w', self.imports['r'][1])); a.op('PUSH'); self.pointer(depth); a.op('CALL', ('b', 1))
            a.op('SSD', ('w', random.randrange(STATIC - 4)))

    def body(self, statements, depth, end='END', tail=None):
        a = self.a
        self.in_proc = end == 'RTS'
        at = len(a.b)
        a.b += struct.pack('<H', AUTO)
        for off, n in ((BYTE_L, 'SAB'), (WORD_L, 'SAW'), (LONG_L, 'SAD')):
            a.const(random.randrange(1000)); a.op(n, ('w', off))
        for i in range(ARR_LEN // 4):
            a.const(i); a.op('PUSH'); a.const(random.randrange(0x80000000)); a.op('SADA', ('w', ARR - i * 3))
        for _ in range(statements):
            self.stmt(depth)
        if tail:
            tail()
        else:
            self.expr(depth)
        a.op(end)
        return at

    def code(self):
        return self.a.done()


def make_case(seed):
    random.seed(seed)
    imports = {}
    x_ops, spec = [], {}
    op = 0
    for cls in (OTHER, OTHER, OTHER, OTHER):
        off = random.randrange(STATIC - 12)
        spec[op] = ['x', cls, off]
        x_ops.append(op)
        op += 2
    op = 64
    r_ops = {}
    for fn in range(4):
        spec[op] = ['r', fn]
        r_ops[fn] = op
        op += 4
    imports = {'x': x_ops, 'r': r_ops}

    classes = []
    # the other class: handler 2 (returns something made from its arguments)
    g = Gen(OTHER, imports, [])
    h2 = g.body(2, 1)
    classes.append({'id': OTHER, 'parent': -1, 'staticSize': STATIC, 'code': g.code(), 'handlers': {2: h2}, 'imports': spec})

    # the parent of the main class: inherited handler 3, and sometimes handler 1 (for PASS)
    g = Gen(BASE, imports, [])
    g.params = False
    hand = {3: g.body(2, 1)}
    has_super = random.random() < 0.7
    if has_super:
        hand[1] = g.body(1, 1)
    classes.append({'id': BASE, 'parent': -1, 'staticSize': STATIC, 'code': g.code(), 'handlers': hand, 'imports': spec})

    g = Gen(MAIN, imports, [])
    procs = []
    for i in range(random.randrange(0, 3)):
        procs.append(g.body(2, 2, end='RTS'))
    g.procs = procs
    a = g.a

    def passing():
        n = random.randrange(0, 3) if has_super else random.randrange(1, 3)
        a.op('PUSH'); g.args(n, 2); a.op('PASS', ('b', n))

    tail = passing if random.random() < 0.25 else None
    h1 = g.body(random.randrange(3, 9), 3, tail=tail)
    classes.append({'id': MAIN, 'parent': BASE, 'staticSize': STATIC, 'code': g.code(), 'handlers': {1: h1}, 'imports': spec})

    objects = [{'index': 1, 'cls': MAIN, 'statics': bytes(random.randrange(256) for _ in range(2 * STATIC))},
               {'index': 2, 'cls': OTHER, 'statics': bytes(random.randrange(256) for _ in range(STATIC))}]
    if random.random() < 0.02:
        objects.append({'index': 3, 'cls': BASE, 'statics': bytes(STATIC)})
    args = [random.randrange(-1000, 100000), random.randrange(-1000, 100000)]
    return {'seed': seed, 'classes': classes, 'objects': objects, 'send': [1, 1, args]}


def fault_cases():
    """Small fixed programs for the edges: division, shifts, the absent object."""
    out = []
    values = [(-10, 3), (-1, 2), (-7, -2), (-10, 1), (10, 0), (-2147483648, -1), (7, -2), (-1, 0x7fffffff), (-5, -5)]
    for i, (x, y) in enumerate(values):
        for name in ('DIV', 'MOD'):
            a = Asm()
            a.b += bytes(14)
            h = len(a.b)
            a.b += struct.pack('<H', 2)
            a.op('LNGC', ('d', x)); a.op('PUSH'); a.op('LNGC', ('d', y)); a.op(name); a.op('END')
            out.append({'seed': f'{name}{i}', 'classes': [{'id': MAIN, 'parent': -1, 'staticSize': 4, 'code': a.done(),
                                                           'handlers': {1: h}, 'imports': {}}],
                        'objects': [{'index': 1, 'cls': MAIN, 'statics': b''}], 'send': [1, 1, []]})
    for obj, msg in ((3, 1), (-1, 1), (1, 9), (1, 1)):
        a = Asm()
        a.b += bytes(14)
        h = len(a.b)
        a.b += struct.pack('<H', 2)
        a.op('LNGC', ('d', obj)); a.op('SEND', ('b', 0), ('w', msg)) if obj != 1 or msg != 1 else a.op('SHTC', ('b', 5))
        a.op('END')
        out.append({'seed': f'send{obj}:{msg}', 'classes': [{'id': MAIN, 'parent': -1, 'staticSize': 4, 'code': a.done(),
                                                             'handlers': {1: h}, 'imports': {}}],
                    'objects': [{'index': 1, 'cls': MAIN, 'statics': b''}], 'send': [1, 1, []]})
        out.append({**out[-1], 'seed': f'top{obj}:{msg}', 'send': [obj, msg, []]})
    return out


def b64(b):
    return base64.b64encode(b).decode()


def run(case, machine):
    machine.build(case)
    res = machine.send(*case['send'])
    if 'fault' not in res:
        res['statics'] = {str(i): b64(s) for i, s in machine.statics().items()}
        res['calls'] = machine.calls
    else:
        res = {'fault': 1}
    return res


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 700
    machine = Machine()
    cases = fault_cases() + [make_case(s) for s in range(n)]
    out, faults = [], 0
    for c in cases:
        expect = run(c, machine)
        faults += 'fault' in expect
        out.append({
            'seed': c['seed'],
            'classes': [{**k, 'code': b64(k['code'])} for k in c['classes']],
            'objects': [{**o, 'statics': b64(o['statics'])} for o in c['objects']],
            'send': c['send'],
            'expect': expect,
        })
    missed = [OPS[i] for i in range(88) if i not in machine.reached]
    doc = {'opcodes': sorted(OPS[i] for i in machine.reached), 'cases': out}
    path = HERE / 'vectors' / 'interp.json.gz'
    path.parent.mkdir(exist_ok=True)
    path.write_bytes(gzip.compress(json.dumps(doc, separators=(',', ':')).encode(), 9, mtime=0))
    print(f'{len(out)} cases ({faults} end in a fault), opcodes reached {len(machine.reached)}/88, missed {missed}, '
          f'{path.stat().st_size} bytes')


if __name__ == '__main__':
    main()

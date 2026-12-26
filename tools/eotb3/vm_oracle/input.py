"""INTERP.EXE's mouse, button and timer handlers on made-up panes, notifications and input, under events.py's
machine; what is left in the event queue is compared with tools/eotb3/remake/input.ts (input.test.ts).

  tools/mm2/rules_oracle/.venv/bin/python tools/eotb3/vm_oracle/input.py
"""
import gzip
import json
import random
import struct
from pathlib import Path
from unicorn.x86_const import UC_X86_REG_ESP, UC_X86_REG_EIP
from harness import END, CSTACK_TOP
from events import Events, FN, INIT, QUEUE, HEAD, TAIL, CODE

HERE = Path(__file__).resolve().parent
HANDLERS = {'move': 0x15cc0, 'buttons': 0x15e60, 'timer': 0x15bf0}
FN.update(HANDLERS)
PANES, WINDOW = 0x355b8, 0x351d0
# the BIOS keyboard's head and tail, which the timer handler looks at: kept equal here (no key)
BIOS = 0x71f000


class Input(Events):
    def assemble(self, ops):
        out = bytearray()
        for op in ops:
            if op[0] in HANDLERS:
                args = op[1:]
                for w in reversed(args):
                    out += b'\x68' + struct.pack('<i', w)
                out += b'\xb8' + struct.pack('<I', HANDLERS[op[0]]) + b'\xff\xd0'
                if args:
                    out += b'\x81\xc4' + struct.pack('<I', 4 * len(args))
            else:
                out += super().assemble([op])[:-1]
        return bytes(out) + b'\xc3'

    def run(self, panes, ops):
        uc = self.uc
        uc.mem_write(0x30000, self.pristine[0x30000])
        uc.mem_write(0x36000, b'\0' * 0x8000)
        for i, p in panes:
            uc.mem_write(PANES + 20 * i, struct.pack('<5i', WINDOW, *p))
        uc.mem_write(BIOS, b'\0' * 16)
        for at, v in ((0x30fa4, BIOS), (0x30fa8, BIOS + 2), (0x3bf50, 0), (0x3bf58, 0), (0x3bfc8, 0), (0x3bfcc, 0),
                      (0x30fb0, 0), (0x30fb4, 0), (0x3bfb8, 0), (0x3bf78, 160), (0x3bf84, 100)):
            uc.mem_write(at, struct.pack('<I', v))
        head = b''.join(b'\xb8' + struct.pack('<I', f) + b'\xff\xd0' for f in INIT)
        head += b'\xc7\x05' + struct.pack('<II', 0x3bf3c, 1)          # input is being taken
        uc.mem_write(CODE, head + self.assemble(ops))
        uc.mem_write(CSTACK_TOP - 16, struct.pack('<I', END))
        uc.reg_write(UC_X86_REG_ESP, CSTACK_TOP - 16)
        uc.ctl_flush_tb()
        uc.emu_start(CODE, END, count=3_000_000)
        assert uc.reg_read(UC_X86_REG_EIP) == END, 'did not return'
        head_i, tail_i, queue = self.rd32(HEAD), self.rd32(TAIL), []
        while head_i != tail_i:
            queue.append(list(struct.unpack('<iii', bytes(uc.mem_read(QUEUE + 12 * head_i, 12)))))
            head_i = (head_i + 1) % 128
        return queue


def make(seed):
    rng = random.Random(seed)
    panes = []
    for i in range(2, 2 + rng.randrange(1, 6)):
        x, y = rng.randrange(0, 200), rng.randrange(0, 120)
        panes.append([i, [x, y, x + rng.randrange(1, 119), y + rng.randrange(1, 79)]])
    notes = []
    for _ in range(rng.randrange(1, 14)):
        typ = rng.choice([1, 3, 4, 11, 12, 13, 14, 15, 16])
        notes.append([rng.choice([5, 1000]), rng.choice([2, 9]), typ, rng.choice(panes)[0]])
    steps, at, left, right = [], (160, 100), 0, 0
    for _ in range(rng.randrange(4, 30)):
        k = rng.random()
        if k < 0.45:
            box = rng.choice(panes)[1]
            x = rng.choice([box[0], box[2], box[0] - 1, box[2] + 1, rng.randrange(320)])
            y = rng.choice([box[1], box[3], box[1] - 1, box[3] + 1, rng.randrange(200)])
            x, y = max(0, min(319, x)), max(0, min(199, y))
            if (x, y) != at:
                at = (x, y)
                steps.append(['move', x, y])
        elif k < 0.75:
            left, right = (1 - left, right) if rng.random() < 0.6 else (left, 1 - right)
            steps.append(['buttons', left, right])
        else:
            steps.append(['timer'])
    return panes, notes, steps


def main():
    m, cases, skipped = Input(), [], 0
    for seed in range(300):
        panes, notes, steps = make(seed)
        ops = [['notify', *n] for n in notes]
        for s in steps:
            ops += [['timer'], ['timer']] if s[0] == 'timer' else [s]    # the program counts every second call
        try:
            queue = m.run(panes, ops)
        except Exception as e:
            skipped += 1
            print('seed', seed, 'no verdict:', e)
            continue
        if len(queue) < 120:          # past the ring's size the two would drop the same, but keep them short
            cases.append({'seed': seed, 'panes': panes, 'notes': notes, 'steps': steps, 'queue': queue})
    path = HERE / 'vectors' / 'input.json.gz'
    path.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), 9, mtime=0))
    kinds = {}
    for c in cases:
        for t, _o, _p in c['queue']:
            kinds[t] = kinds.get(t, 0) + 1
    print(len(cases), 'cases,', skipped, 'without verdict,', path.stat().st_size, 'bytes; events by type', sorted(kinds.items()))


main()

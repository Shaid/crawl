"""Random made-up sequences of event calls on the shipped natives of INTERP.EXE
(notify, cancel, post_event, flush_event_queue, flush_input_events,
dispatch_event, drain_event_queue, and the removal made when an object goes).

The message send is replaced: it records (client, message, parameter, owner)
and then runs that delivery's own made-up list of calls, so that handlers that
post, cancel or dispatch again are covered.  The input poll is a bare `ret`.

  tools/mm2/rules_oracle/.venv/bin/python tools/eotb3/vm_oracle/events.py
"""
import gzip
import json
import random
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from unicorn import UC_HOOK_CODE  # noqa: E402
from unicorn.x86_const import UC_X86_REG_ESP, UC_X86_REG_EIP  # noqa: E402
from harness import Machine, END, CSTACK_TOP, CORE  # noqa: E402

FN = {'notify': 0x15870, 'cancel': 0x15890, 'post': 0x15a80, 'flush': 0x15ad0, 'flushin': 0x15af0,
      'dispatch': 0x15900, 'drain': 0x15a60}
INIT = (0x150f0, 0x15530)
DROP, PUSH_ARGS, POLL = 0x15410, 0x1c2d1, 0x1af00
QUEUE, HEAD, TAIL = 0x36d30, 0x3bf30, 0x3bf34
CODE = 0x700000


class Events(Machine):
    def __init__(self):
        super().__init__()
        uc = self.uc
        uc.mem_map(CODE, 0x20000)
        uc.mem_write(POLL, b'\xc3')
        uc.hook_add(UC_HOOK_CODE, self._push, None, PUSH_ARGS, PUSH_ARGS)
        uc.hook_add(UC_HOOK_CODE, self._send, None, CORE, CORE)
        uc.mem_write(PUSH_ARGS, b'\xc3')
        self.pristine = {a: bytes(uc.mem_read(a, 0x15000 if a == 0x30000 else 0x12000)) for a in (0x30000,)}

    def assemble(self, ops):
        """x86 making these calls (cdecl f(argc, ...)), then `ret`"""
        code = bytearray()
        for op in ops:
            name, args = op[0], op[1:]
            if name == 'drop':
                target, words = DROP, args
            else:
                target, words = FN[name], [len(args), *args]
            for w in reversed(words):
                code += b'\x68' + struct.pack('<i', w)
            code += b'\xb8' + struct.pack('<I', target) + b'\xff\xd0'     # mov eax, f; call eax
            if words:
                code += b'\x81\xc4' + struct.pack('<I', 4 * len(words))   # add esp, n
        return bytes(code) + b'\xc3'

    def _push(self, uc, addr, size, _):
        sp = uc.reg_read(UC_X86_REG_ESP)
        at = self.rd32(sp + 4) & 0xffffffff
        self.pending = [self.rd32(at), self.rd32(at + 4)]

    def _send(self, uc, addr, size, _):
        sp = uc.reg_read(UC_X86_REG_ESP)
        client, msg = self.rd32(sp + 4), self.rd32(sp + 8)
        k = len(self.sends)
        self.sends.append([client, msg, *self.pending])
        ops = self.scripts[k] if k < len(self.scripts) else []
        uc.reg_write(UC_X86_REG_EIP, self.blocks[k] if ops else self.ret)

    def case(self, main, scripts):
        uc = self.uc
        uc.mem_write(0x30000, self.pristine[0x30000])
        uc.mem_write(0x36000, b'\0' * 0x8000)   # the queue, the lists and their counters (BSS)
        self.sends, self.scripts, self.blocks = [], scripts, []
        at = CODE
        self.ret = at
        uc.mem_write(at, b'\xc3')
        at += 16
        for ops in scripts:
            blob = self.assemble(ops)
            uc.mem_write(at, blob)
            self.blocks.append(at)
            at += len(blob) + 16
        head = b''.join(b'\xb8' + struct.pack('<I', f) + b'\xff\xd0' for f in INIT)
        uc.mem_write(at, head + self.assemble(main))
        uc.mem_write(CSTACK_TOP - 16, struct.pack('<I', END))
        uc.reg_write(UC_X86_REG_ESP, CSTACK_TOP - 16)
        uc.ctl_flush_tb()
        uc.emu_start(at, END, count=3_000_000)
        assert uc.reg_read(UC_X86_REG_EIP) == END, 'did not return'
        head_i, tail_i = self.rd32(HEAD), self.rd32(TAIL)
        queue = []
        while head_i != tail_i:
            t, o, p = struct.unpack('<iii', bytes(uc.mem_read(QUEUE + 12 * head_i, 12)))
            queue.append([t, o, p])
            head_i = (head_i + 1) % 128
        return {'sends': self.sends, 'queue': queue}


def random_op(nested):
    client = lambda: random.choice([0, 5, 1000, 2001])
    msg = lambda: random.choice([2, 9, 40])
    typ = lambda: random.choice([1, 2, 9, 17, 40, 41, 200])
    param = lambda: random.choice([-1, 0, 1, 2, 3])
    k = random.choices(['notify', 'cancel', 'post', 'flush', 'flushin', 'dispatch', 'drain', 'drop'],
                       [8, 4, 9, 2, 1, 2 if nested else 6, 0 if nested else 1, 1])[0]
    if k == 'notify':
        return [k, client(), msg(), typ(), param()]
    if k == 'cancel':
        return [k, client(), random.choice([-1, 2, 9, 40]), random.choice([-1, typ(), typ()]), param()]
    if k == 'post':
        return [k, client(), typ(), random.choice([0, 1, 2, 3, 100])]
    if k == 'flush':
        return [k, random.choice([-1, client()]), random.choice([-1, typ()]), param()]
    if k == 'drop':
        return [k, random.choice([-1, client()])]
    return [k]


def make(seed):
    random.seed(seed)
    if seed % 40 == 39:     # the ring overflows
        main = [['notify', 5, 9, 40, -1]] + [['post', 5, 40, i] for i in range(random.randrange(120, 150))] + [['drain']]
        return main, []
    main = [random_op(False) for _ in range(random.randrange(20, 70))]
    scripts = [[random_op(True) for _ in range(random.choice([0, 0, 1, 2, 4]))] for _ in range(12)]
    # a drain whose handlers post for ever would not end; only the first deliveries have a list
    return main, scripts


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 400
    m = Events()
    cases, skipped, sends = [], 0, 0
    for seed in range(n):
        ops, scripts = make(seed)
        try:
            expect = m.case(ops, scripts)
        except Exception as e:      # no verdict: recorded, not compared
            skipped += 1
            print('seed', seed, 'no verdict:', e)
            continue
        sends += len(expect['sends'])
        cases.append({'seed': seed, 'ops': ops, 'scripts': scripts, 'expect': expect})
    path = HERE / 'vectors' / 'events.json.gz'
    path.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), 9, mtime=0))
    print(f'{len(cases)} cases, {sends} deliveries, {skipped} without verdict, {path.stat().st_size} bytes')


if __name__ == '__main__':
    main()

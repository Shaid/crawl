"""INTERP.EXE's party-file natives (open_transfer_file, player_attrib, item_attrib, arrow_count) on made-up files,
made-up special names and a made-up slot table (both tables are overwritten before a run, so none of the program's
is in a vector). The file functions are stubs that hand over the made-up bytes.

  tools/mm2/rules_oracle/.venv/bin/python tools/eotb3/vm_oracle/transfer.py
"""
import gzip
import json
import random
import struct
from pathlib import Path
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_ESP, UC_X86_REG_EIP
import gfx

gfx.NATIVE_TABLE.update({'open_transfer_file': 0x13ba0, 'player_attrib': 0x13e30, 'item_attrib': 0x13e80, 'arrow_count': 0x13f30})
SIZE_OF, ALLOC, READ, FREE = 0x11770, 0x10a00, 0x117d0, 0x10a50
NAMES, SLOTS = (0x30514, 0x30520, 0x30528, 0x30530, 0x30538, 0x30540), 0x30f1c
REC, ITEMS = 0x159, 0x886
LENGTH = ITEMS + 600 * 14


class Transfer(gfx.Gfx):
    def __init__(self):
        super().__init__()
        for a in (SIZE_OF, ALLOC, READ, FREE):
            self.uc.hook_add(UC_HOOK_CODE, self._file, None, a, a)

    def _file(self, uc, addr, size, _):
        sp = uc.reg_read(UC_X86_REG_ESP)
        value = {SIZE_OF: len(self.file), ALLOC: self.handle, READ: self.buffer, FREE: 0}[addr]
        uc.reg_write(UC_X86_REG_EAX, value)
        uc.reg_write(UC_X86_REG_EIP, self.u32(sp))
        uc.reg_write(UC_X86_REG_ESP, sp + 4)


def made_name(r):
    return ''.join(r.choice('abcdefgABCDEFG  -\'.') for _ in range(r.randint(1, 10))).strip() or 'Zed'


def main():
    m, out = Transfer(), []
    for seed in range(150):
        r = random.Random(seed)
        m.reset({})
        names = [made_name(r)[:4] + 'qz'[i % 2] for i in range(6)]
        for at, n in zip(NAMES, names):
            m.uc.mem_write(at, n.encode() + b'\0')
        slots = r.sample(range(26), 26)
        m.uc.mem_write(SLOTS, struct.pack('<26H', *slots))
        patches = []
        for p in range(6):
            o = 0x14 + REC * p
            name = r.choice(names) if r.random() < 0.25 else made_name(r)
            if r.random() < 0.2:
                name = name.upper()
            patches.append([o + 2, (name.encode() + b'\0').hex()])
            patches.append([o + 0x38, bytes([r.choice([0, 1, 0x50, 0x56, 0x57, 0x7f, 0x80, 0xff, r.randrange(256)])]).hex()])
            patches.append([o + 13, bytes(r.randrange(256) for _ in range(30)).hex()])
            inv = [r.choice([0, 0, r.randint(1, 599), 0xffff]) for _ in range(26)]
            patches.append([o + 0xdd, struct.pack('<26H', *inv).hex()])
            if r.random() < 0.7:           # a ring of arrows in the quiver
                ring = r.sample(range(1 + 90 * p, 91 + 90 * p), r.randint(1, 8))
                patches.append([o + 0xfd, struct.pack('<H', ring[0]).hex()])
                for k, it in enumerate(ring[:-1] if r.random() < 0.2 else ring):
                    nxt = ring[(k + 1) % len(ring)] if k + 1 < len(ring) or r.random() < 0.8 else 0
                    patches.append([ITEMS + 14 * it + 10, struct.pack('<H', nxt).hex()])
        for _ in range(200):
            it = r.randrange(599)
            patches.append([ITEMS + 14 * it + 2, bytes(r.randrange(256) for _ in range(8)).hex()])
            patches.append([ITEMS + 14 * it + 13, bytes([r.randrange(256)]).hex()])
        data = bytearray(LENGTH + 14)
        for o, h in patches:
            data[o:o + len(h) // 2] = bytes.fromhex(h)
        m.file = bytes(data)
        m.buffer = m.alloc(bytes(data))
        m.handle = m.alloc(4)
        m.w32(m.handle, m.buffer)
        m.call('open_transfer_file', [b'MADEUP.SAV'])
        after = bytes(m.uc.mem_read(m.buffer, len(data)))
        changed = [[o, after[o]] for o in range(len(data)) if after[o] != data[o]]
        calls = []
        for _ in range(60):
            p = r.randrange(6)
            k = r.random()
            if k < 0.4:
                args = [p, r.randrange(2, 0x150), r.choice([0, 1, 2, 3])]
                name = 'player_attrib'
            elif k < 0.85:
                args = [p, r.randrange(26), r.choice([0, 1, 2, 3])]
                name = 'item_attrib'
            else:
                args, name = [p], 'arrow_count'
            value = m.call(name, args)
            calls.append([name, args, value & 0xffffffff])
        out.append(dict(names=names, slots=slots, patches=patches, changed=changed, calls=calls))
    path = Path(__file__).parent / 'vectors' / 'transfer.json.gz'
    path.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), 9, mtime=0))
    calls = [c for o in out for c in o['calls']]
    print(len(out), 'files,', len(calls), 'calls;', sum(len(o['changed']) for o in out), 'bytes changed at opening;',
          {n: len({c[2] for c in calls if c[0] == n}) for n in ('player_attrib', 'item_attrib', 'arrow_count')}, 'distinct results;',
          path.stat().st_size, 'bytes')


main()

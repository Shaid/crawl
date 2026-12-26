"""The AdLib driver (first code segment of EOB.EXE) under Unicorn: init, play and the timer interrupt, with every port
write recorded. Two sets of runs:
  made   made-up programs and instruments (committed: the program data, the script of calls, hashes of the results)
  user   the user's ADLIB.DAT, each sound number played (hashes only)
No byte of the game reaches the file: the results are SHA-256 of the port writes and of the driver's memory."""
import gzip, hashlib, json, os, random, struct, sys
from unicorn import *
from unicorn.x86_const import *
CS, SENTSEG, SENT, STACK = 0x1000, 0x9800, 0xfff0, 0x9000
HERE = os.path.dirname(os.path.abspath(__file__))
CHUNK = 200      # interrupts per hash

def image(*path):
    b = open(os.path.join(HERE, '..', '..', '..', 'data', *path), 'rb').read()
    return b[struct.unpack_from('<H', b, 8)[0] * 16:]

# this program's driver: where things are. The second game's (tools/eotb2/rules_oracle/adl.py) replaces it.
P = dict(exe=('eotb', 'dosvga', 'EOB.EXE'), shift=0, data=0x416, programs=150, fixup=0x3fa, relative=False, silent=150)

class Drv:
    def __init__(self, data):
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_16)
        uc.mem_map(0, 0x100000)
        k = P['shift']
        uc.mem_write(CS * 16, image(*P['exe'])[:0x10000])      # the driver is the first code segment
        for delay in (0x4cd0, 0x4ce0):             # the chip's settling loops only read the status port
            uc.mem_write(CS * 16 + delay + k, b'\xc3')
        uc.mem_write(CS * 16 + P['data'], data)
        self.ports = bytearray()
        uc.hook_add(UC_HOOK_INSN, self._out, None, 1, 0, UC_X86_INS_OUT)
        uc.hook_add(UC_HOOK_INSN, lambda *a: 0, None, 1, 0, UC_X86_INS_IN)
        uc.hook_add(UC_HOOK_INTR, lambda *a: None)     # DOS: get and set the timer vector
        self.call(0x3f77 + k)
        self.call(P['fixup'])                      # as after loading: the two tables' offsets become addresses
        uc.mem_write(CS * 16 + 0x3b66 + k, struct.pack('<HH', SENT, SENTSEG))   # where the BIOS timer is chained to

    def _out(self, uc, port, size, value, ud):
        if port in (0x388, 0x389):
            self.ports += bytes((port & 1, value & 0xff))

    def call(self, ofs, args=(), interrupt=False):
        uc = self.uc
        frame = struct.pack('<HHH', SENT, SENTSEG, 2) + b''.join(struct.pack('<H', a & 0xffff) for a in args)
        if not interrupt:
            frame = struct.pack('<HH', SENT, SENTSEG) + frame[6:]
        uc.mem_write(STACK * 16 + 0xf000, frame)
        for r, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xf000), (UC_X86_REG_BP, 0), (UC_X86_REG_DS, 0x312e),
                     (UC_X86_REG_ES, 0x312e), (UC_X86_REG_CS, CS), (UC_X86_REG_EFLAGS, 2)):
            uc.reg_write(r, v)
        end = SENTSEG * 16 + SENT
        uc.emu_start(CS * 16 + ofs, end, count=2000000)
        if (uc.reg_read(UC_X86_REG_CS) << 4) + uc.reg_read(UC_X86_REG_IP) != end:
            raise RuntimeError('did not return')

    def state(self):
        """the driver's variables (without the saved vectors) and the program data"""
        k = P['shift']
        m = bytes(self.uc.mem_read(CS * 16, 0x3e31 + k))
        pr = 0x250 if k else 0x3a0
        return m[pr:pr + 1] + m[P['data']:0x3b66 + k] + m[0x3b6e + k:0x3e31 + k]

def run(data, script, ticks, trace=False):
    """script: [tick, program] pairs in tick order; -> one hash per CHUNK interrupts and the writes counted"""
    d = Drv(data)
    pending, hashes, writes = list(script), [], 0
    h = hashlib.sha256(bytes(d.ports))
    d.ports.clear()
    full = []
    for t in range(ticks):
        while pending and pending[0][0] == t:
            d.call(0x400c + P['shift'], [pending.pop(0)[1]])
        d.call(0x3e66 + P['shift'], interrupt=True)
        if d.ports:
            h.update(struct.pack('<I', t) + bytes(d.ports))
            writes += len(d.ports) // 2
            if trace:
                full.append((t, d.ports.hex()))
            d.ports.clear()
        if t % CHUNK == CHUNK - 1 or t == ticks - 1:
            h.update(d.state())
            hashes.append(h.hexdigest()[:24])
    return (hashes, writes, full) if trace else (hashes, writes)

# ------------------------------------------------------------------ made-up programs
PROGRAMS, INSTRUMENTS = 40, 30

def program(r, me, base):
    """a channel, a priority and a stream of commands; `base` is where the stream starts"""
    channel = me % 10
    out = bytearray()
    at = lambda: base + 2 + len(out)
    dur = lambda: r.choice([1, 2, 3, 4, 6, 8, 12, 24, r.randrange(1, 40)])
    cmd = lambda n, *a: out.extend([0x80 | n, *[v & 0xff for v in a]])
    note = lambda: (r.randrange(8) << 4) | r.randrange(12)
    modulated = r.random() < 0.25      # its notes then carry one byte more, so it is set before the first note
    def play():
        out.extend([note(), dur() if r.random() < 0.95 else 0])
        if modulated:
            out.append(r.randrange(256))
    cmd(16, r.randrange(INSTRUMENTS))
    if modulated:
        cmd(73, r.randrange(1, 4), r.randrange(4))
    subs = []
    for _ in range(r.randrange(4, 26)):
        k = r.randrange(34)
        if k < 8: play()
        elif k == 8:
            cmd(0, r.randrange(1, 4)); back = at(); play()
            to = back - (at() + 3) if P['relative'] else back
            cmd(1, to & 255, (to >> 8) & 255)
        elif k == 9:
            cmd(3, r.randrange(4))
            to = 2 if P['relative'] else at() + 5      # a jump over two bytes that are never read
            cmd(4, to & 255, to >> 8); out.extend([0x88, 0xff])
        elif k == 10: cmd(5, 0); out.pop(); subs.append(len(out)); out.extend([0, 0])
        elif k == 11: cmd(7, r.choice([0, 0x10, 0xf0])); cmd(12, r.choice([0, 1, 5, -3, -11]))
        elif k == 12: cmd(9, r.choice([0, dur()]))
        elif k == 13: cmd(10, r.randrange(256), r.randrange(256))
        elif k == 14: cmd(11, note(), dur())
        elif k == 15: cmd(13, r.randrange(1, 256), r.randrange(1, 8), r.choice([0x40, 0x43]), 0x20, r.randrange(4, 12)); play()
        elif k == 16:          # a larger step can run the frequency to nothing, which the driver itself does not survive
            up = r.random() < 0.5
            cmd(17, r.randrange(20, 256), 0 if up else 0xff, r.randrange(1, 40) if up else r.randrange(216, 256)); play()
        elif k == 17: cmd(21, r.randrange(30, 256), r.randrange(1, 8), r.randrange(1, 12), r.randrange(4)); play()
        elif k == 18: cmd(r.choice([18, 39, 54, 58, 59]))
        elif k == 19: cmd(19, r.randrange(30)); cmd(36, r.randrange(8))
        elif k == 20: cmd(26, r.randrange(128)); cmd(28, r.randrange(2, 9)); cmd(29, r.choice([1, 2, 4]))
        elif k == 21: cmd(30, r.randrange(64)); cmd(48, r.randrange(-8, 9))
        elif k == 22: cmd(32, r.choice([0, dur()]))
        elif k == 23: cmd(33, r.choice([0, dur()]))
        elif k == 24: cmd(38, r.choice([0xff, 0x80, 0x40, 0x23]))
        elif k == 25: cmd(r.choice([41, 61]), r.choice([0x20, 0x80, 0xff, 0xf0, 0x10]))
        elif k == 26: cmd(43, r.randrange(32)); cmd(r.choice([44, 45]), r.randrange(10), r.randrange(32))
        elif k == 27: cmd(r.choice([46, 47]), r.randrange(2))
        elif k == 28: cmd(53, r.randrange(2), r.randrange(256)); cmd(57, r.choice([0, 1, 4, 20, -1, -4, -20]))
        elif k == 29: cmd(60, r.choice([0, 1, 3, 7])); play()
        elif k == 30: cmd(63, r.choice([0, 1, 2]), r.randrange(3)) if r.random() < 0.5 else cmd(64)
        elif k == 31:
            cmd(65, r.randrange(INSTRUMENTS), r.randrange(INSTRUMENTS), r.randrange(INSTRUMENTS), *[r.randrange(256) for _ in range(6)])
            for _ in range(r.randrange(1, 4)):
                cmd(r.choice([68, 69, 70]), r.randrange(32), r.randrange(64))
                cmd(66, r.randrange(32))
            if r.random() < 0.4: cmd(67)
        elif k == 32: cmd(71, r.randrange(256)); cmd(72, r.randrange(2)); play()
        else:
            # never one for the channel it runs on: a stop after that leaves the channel reading from address 0,
            # which is the driver's own code with the load address in it
            if r.random() < 0.5: cmd(2, r.choice([0xff, r.choice([p for p in range(PROGRAMS) if p % 10 != channel])]))
            else: cmd(r.choice([14, 51]), r.randrange(10))
    play()
    cmd(60, 0); cmd(32, 0)             # the count at nothing before the stop, as above
    cmd(8, 0)
    for s in subs:                         # subroutines lie behind the end: two notes and a return
        here = at()
        out[s:s + 2] = struct.pack('<H', here)
        play(); play()
        cmd(6)
    return bytes([channel, r.randrange(1, 128)]) + bytes(out)

def made(seed):
    r = random.Random(seed)
    n, DATA = P['programs'], P['data']
    data = bytearray(4 * n)
    for i in range(INSTRUMENTS):
        struct.pack_into('<H', data, 2 * n + 2 * i, len(data))
        data += bytes(r.randrange(256) for _ in range(11))
    for i in range(PROGRAMS):
        base = DATA + len(data)
        struct.pack_into('<H', data, 2 * i, len(data))
        data += program(r, i, base)
    assert len(data) <= 13000, len(data)
    script, t = [], 0
    for _ in range(14):
        script.append([t, r.randrange(PROGRAMS)])
        t += r.choice([0, 1, 12, 40, 150, 300])
    return bytes(data), script, t + 1200

def pak_files():
    """Westwood PAK (remake/pak.ts): u32 offset, then (name NUL, u32 next offset)..."""
    out, d = {}, os.path.join(HERE, '..', '..', '..', 'data', 'eotb', 'dosvga')
    for name in sorted(os.listdir(d)):
        if not name.upper().endswith('.PAK'):
            continue
        b = open(os.path.join(d, name), 'rb').read()
        start, pos = struct.unpack_from('<I', b)[0], 4
        first = start
        while pos < len(b):
            z = b.index(0, pos)
            entry, pos = b[pos:z].decode('latin1').upper(), z + 1
            if not entry:
                break
            end = struct.unpack_from('<I', b, pos)[0]
            pos += 4
            if not end or pos == first:
                end = len(b)
            out[entry] = b[start:end]
            if end == len(b):
                break
            start = end
    return out

def made_runs():
    out = []
    for seed in range(40):
        data, script, ticks = made(9000 + seed)
        hashes, writes = run(data, script, ticks)
        out.append(dict(data=data.hex(), script=script, ticks=ticks, hashes=hashes, writes=writes))
    return out

def main():
    out = {'made': made_runs(), 'user': []}
    f = pak_files()['ADLIB.DAT']
    table, data = f[:120], f[120:120 + 13000]
    for n in range(120):
        if table[n] >= 150:
            continue
        hashes, writes = run(data, [[0, table[n]]], 6000)
        out['user'].append(dict(sound=n, hashes=hashes, writes=writes))
    path = os.path.join(HERE, 'vectors', 'adl.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as g:
        g.write(json.dumps(out, separators=(',', ':')).encode())
    for k, v in out.items():
        print(k, len(v), 'runs', sum(x['writes'] for x in v), 'port writes')
    print(os.path.getsize(path), 'bytes')

if __name__ == '__main__':
    main()

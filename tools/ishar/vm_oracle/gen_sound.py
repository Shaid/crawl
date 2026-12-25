"""
Vectors for the sound driver: the user's interpreter under Unicorn, driven call by call on made-up state, made-up
tables, made-up samples and made-up pattern data. Each step records the sound chip's registers it wrote and the
memory it changed. No byte of the game is in the output.

    python gen_sound.py                      # writes ../vm/__tests__/sound-vectors.json.gz
"""
import gzip
import json
import random
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn import m68k_const as R

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from hunk import load  # noqa: E402

EXE = HERE.parents[2] / "data/ishar/amigaaga/T.X"
OUT = HERE.parent / "vm/__tests__/sound-vectors.json.gz"
SIZE = 0x40000                       # the memory the vectors cover
CUSTOM, CIA = 0xDFF000, 0xBFD000
DONE, STACK, EXEC = 0x7F000, 0x7E000, 0x60000
SOUND_DATA, SAMPLES = 0x20000, 0x30000
CHANNELS, SAMPLE_FLAGS, BLOCKS = 0xF70C, 0x3672, [0xECCC, 0xECEC, 0xED0C, 0xED2C]


class Machine:
    def __init__(self):
        uc = self.uc = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        uc.ctl_set_cpu_model(R.UC_CPU_M68K_M68000)
        uc.mem_map(0, 0x80000)
        uc.mem_map(CIA, 0x2000)
        uc.mem_map(CUSTOM, 0x1000)
        uc.mem_write(0, bytes(load(str(EXE), 0)[0]))
        uc.mem_write(4, EXEC.to_bytes(4, "big"))
        for at in (EXEC - 0x96, EXEC - 0x9C):
            uc.mem_write(at, b"\x4e\x75")
        self.writes, self.changed, self.timer = [], set(), False
        uc.hook_add(UC_HOOK_MEM_WRITE, self.chip, begin=CUSTOM, end=CUSTOM + 0x1FF)
        uc.hook_add(UC_HOOK_MEM_WRITE, self.cia, begin=CIA, end=CIA + 0x1FFF)
        uc.hook_add(UC_HOOK_MEM_WRITE, self.memory, begin=0, end=SIZE - 1)
        self.pokes = []

    def chip(self, uc, access, address, size, value, user):
        reg, value = address - CUSTOM, value & ((1 << (8 * size)) - 1)
        # the interrupt request register, and the enable bits of the timer interrupt, are not the sound's
        if reg == 0x9C or (reg == 0x9A and value & 0x2000):
            return
        self.writes.append([reg, size, value])

    def cia(self, uc, access, address, size, value, user):
        if address == 0xBFDE00 and value == 0x11:
            self.timer = True

    def memory(self, uc, access, address, size, value, user):
        self.changed.update(range(address, address + size))

    def poke(self, at, data):
        self.uc.mem_write(at, bytes(data))
        self.pokes.append([at, bytes(data).hex()])

    def run(self, at, regs=(), until=DONE):
        uc = self.uc
        uc.reg_write(R.UC_M68K_REG_SR, 0x2700)
        for reg, v in regs:
            uc.reg_write(reg, v)
        uc.mem_write(STACK, DONE.to_bytes(4, "big"))
        uc.reg_write(R.UC_M68K_REG_A7, STACK)
        uc.emu_start(at, until, count=200_000)
        if uc.reg_read(R.UC_M68K_REG_PC) != until:
            raise RuntimeError("did not return from %x (pc %x)" % (at, uc.reg_read(R.UC_M68K_REG_PC)))

    def step(self, name, arg=None):
        self.writes, self.changed = [], set()
        if name == "effects":
            self.run(0xAD72)
        elif name == "start":
            for c in (3, 2, 1, 0):
                self.run(0x14A8, [(R.UC_M68K_REG_D3, c)])
        elif name == "music":
            self.timer = False
            self.run(0xE466)
            if self.timer:
                # two timer interrupts, each run up to its `rte`
                self.run(0xE7E4, until=0xE802)
                self.run(0xE804, until=0xE892)
        elif name == "sample":
            self.run(0xE0BE, [(R.UC_M68K_REG_A3, CHANNELS + 16 * arg)])
        elif name == "interrupt":
            self.run(0xE368, [(R.UC_M68K_REG_D3, arg), (R.UC_M68K_REG_A1, SAMPLE_FLAGS + 2),
                              (R.UC_M68K_REG_A3, CHANNELS + 16 * arg)])
        else:
            self.run({"stopSamples": 0xE3B0, "musicStart": 0xE3FC, "musicStop": 0xE596, "musicFade": 0xE40C,
                      "musicVolume": 0xE432, "musicTempo": 0xE448}[name])
        uc = self.uc
        # the timer's vector and the saved copy of it are not the driver's state
        cells = sorted(a for a in self.changed if a < SIZE and not 0x78 <= a < 0x7C and not 0xED48 <= a < 0xED4C)
        runs = []
        for a in cells:
            v = uc.mem_read(a, 1)[0]
            if runs and runs[-1][0] + len(runs[-1][1]) // 2 == a:
                runs[-1][1] += "%02x" % v
            else:
                runs.append([a, "%02x" % v])
        return {"do": name, **({"arg": arg} if arg is not None else {}), "writes": self.writes, "memory": runs}


def be(v, n):
    return (v & ((1 << (8 * n)) - 1)).to_bytes(n, "big")


def world(m, r):
    """made-up tables, pointers and pattern data"""
    m.poke(0x1526, bytes(r.randrange(64) for _ in range(64)))
    m.poke(0xE17E, b"".join(be(r.randrange(124, 4000), 2) for _ in range(20)))
    m.poke(0xEA08, bytes(r.randrange(256) for _ in range(32)))
    m.poke(0xEA72, bytes(r.choice([0, 1, 2]) for _ in range(32)))
    periods, p = [], 900
    for _ in range(36):
        periods.append(p)
        p -= r.randrange(5, 30)
    m.poke(0xEC76, b"".join(be(x, 2) for x in periods + [0] * 24))
    m.poke(0xE16E, b"".join(be(b, 4) for b in BLOCKS))
    for i, block in enumerate(BLOCKS):
        m.poke(block - 4, bytes(32))
        m.poke(block + 0x1A, be(1 << i, 2))
    m.poke(0x366A, be(0x2F000, 4) + be(0x2F004, 4))
    for i in range(32):
        at = SAMPLES + 0x400 * i + 0x40
        length = r.randrange(0x20, 0x200) & ~1
        loop = r.choice([0, 0, r.randrange(2, length, 2)])
        end = r.randrange(loop + 2, length + 2, 2)
        m.poke(at - 0x0E, be(length + 0x10, 4))
        m.poke(at - 8, be(loop, 4) + be(end, 4))
        m.poke(at, bytes(r.randrange(256) for _ in range(8)))
        m.poke(0x897E + 8 * i, be(at, 4) + be(r.randrange(65536), 2))
    orders = [r.randrange(2) for _ in range(8)]
    m.poke(SOUND_DATA, bytes([r.randrange(2, 8), r.randrange(2)] + orders))
    for pattern in range(2):
        for row in range(64):
            cells = b""
            for c in range(4):
                period = r.choice([0, 0, r.randrange(114, 857)])
                sample = r.choice([0, 0, r.randrange(1, 32)])
                effect = r.choice([0, 0, 1, 2, 3, 4, 5, 6, 10, 12, 13 if r.random() < 0.3 else 0,
                                   11 if r.random() < 0.2 else 0, 14, 15, 7])
                value = r.choice([0, r.randrange(256), r.randrange(16), r.randrange(32)])
                if effect == 15:
                    value = r.randrange(1, 17)   # a larger speed counts ticks past the arpeggio table, into code
                cells += bytes([(sample & 0xF0) | (period >> 8), period & 0xFF, ((sample & 15) << 4) | effect, value])
            m.poke(SOUND_DATA + 0x86 + pattern * 0x400 + row * 16, cells)


def effect_channel(m, r, c):
    m.poke(CHANNELS + 16 * c, bytes([r.choice([0, 2, 2, 0x80]), r.randrange(256), r.choice([0, 1, 1, 2, 3])]) + b"\0"
           + be(r.randrange(0, 40), 2) + be(r.choice([r.randrange(0, 0x7FFF), r.randrange(0xFF00, 0x10000)]), 2)
           + be(r.choice([0, -r.randrange(1, 3000), r.randrange(1, 3000)]), 2) + be(r.randrange(0, 0x8100), 2)
           + be(r.choice([0, r.randrange(-500, 500)]), 2) + be(r.randrange(65536), 2))


def sample_vars(m, r):
    m.poke(0xB602, bytes([r.randrange(256)]))
    m.poke(0xB60A, bytes([r.randrange(256)]))
    # rate 20 reads past the table into the code behind it
    m.poke(0xB643, bytes([r.choice([r.randrange(21, 256), r.randrange(0, 20)])]))
    m.poke(0xB644, be(r.choice([0, 1, 1, 3, 0xFFFF]), 2))
    m.poke(0xB646, be(SAMPLES + 0x400 * r.randrange(32) + 0x40, 4) + be(r.randrange(2, 4000), 4))


def scenario(kind, seed):
    r = random.Random(seed)
    m = Machine()
    world(m, r)
    steps = []

    def note_pokes():
        # pokes made between steps travel with the next step
        out, m.pokes = m.pokes, []
        return out

    pending = note_pokes()

    def do(name, arg=None):
        nonlocal pending
        pending += note_pokes()
        out = m.step(name, arg)
        out["pokes"], pending = pending, []
        steps.append(out)

    m.poke(0xB640, bytes([1 if kind == "off" else 0]))
    if kind in ("effects", "off"):
        for i in range(60):
            if r.random() < 0.2:
                effect_channel(m, r, r.randrange(4))
            do("effects")
            do("start")
    elif kind == "samples":
        for i in range(60):
            what = r.random()
            if what < 0.3:
                sample_vars(m, r)
                do("sample", r.randrange(4))
            elif what < 0.45:
                do("interrupt", r.randrange(4))
            elif what < 0.5:
                do("stopSamples")
            elif what < 0.6:
                effect_channel(m, r, r.randrange(4))
            do("effects")
            do("start")
    else:
        m.poke(0xB61E, be(SOUND_DATA, 4))
        m.poke(0xB611, bytes([r.randrange(20, 60)]))  # speed stays inside the arpeggio table
        m.poke(0xB614, bytes([r.randrange(20, 128)]))
        m.poke(0xB622, be(r.choice([0, 1, r.randrange(1, 30)]), 2))
        m.poke(0xB626, be(r.choice([0, r.randrange(1, 40), 2000]), 2))
        m.poke(0xB624, be(r.choice([1, r.randrange(1, 60), 2000, 0]), 2))
        do("musicStart")
        for i in range(400):
            what = r.random()
            if what < 0.004:
                m.poke(0xB614, bytes([r.randrange(128)]))
                do("musicVolume")
            elif what < 0.006:
                m.poke(0xB611, bytes([r.randrange(1, 61)]))
                do("musicTempo")
            elif what < 0.008:
                m.poke(0xB624, be(r.choice([0, r.randrange(1, 50)]), 2))
                do("musicFade")
            elif what < 0.02:
                sample_vars(m, r)
                do("sample", r.randrange(4))
            elif what < 0.025:
                do("stopSamples")
            elif what < 0.035:
                do("interrupt", r.randrange(4))
            do("music")
            if i % 3 == 0:
                do("start")
        do("musicStop")
    return {"kind": kind, "seed": seed, "steps": steps}


def main():
    plan = [("effects", 6), ("off", 1), ("samples", 6), ("music", 12)]
    out = [scenario(kind, 1000 * i + len(kind)) for kind, n in plan for i in range(n)]
    total = sum(len(s["steps"]) for s in out)
    writes = sum(len(x["writes"]) for s in out for x in s["steps"])
    print("scenarios %d, steps %d, register writes %d" % (len(out), total, writes))
    with open(OUT, "wb") as f:
        with gzip.GzipFile(fileobj=f, mode="wb", mtime=0) as z:
            z.write(json.dumps({"size": SIZE, "scenarios": out}, separators=(",", ":")).encode())


if __name__ == "__main__":
    main()

"""Single-instruction harness for the ALIS interpreter in Ishar 1's T.X (Unicorn, 68000).

One run = one pass through the original dispatcher on a synthetic machine state. Recorded: the bytes the
instruction read before writing them, the final value of every byte it wrote, registers, and the calls it made
out of the interpreter. Jump tables stay out of the record; the two other constant tables the interpreter reads are
overwritten with random bytes first, so no recorded byte comes from the game. Addresses are those of Ishar 1.
"""
import random
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_CODE, UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE, UcError
from unicorn import m68k_const as R

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from hunk import load  # noqa: E402

EXE = ROOT / "data/ishar/amigaaga/T.X"
MEM = 0x200000
STACK, STACK_TOP, SENTINEL = 0x2F000, 0x2FF00, 0x2E000
DISPATCH = 0x4D88
ERROR, KILLED_SELF, EXIT = 0xB01E, 0x4CAC, 0x4C32
CODE = 0x40000
# jump tables (opcodes, operand readers, store and add targets)
TABLES = [(0x493E, 0x4B0A), (0x4B0A, 0x4BB4), (0x4BB4, 0x4C2C)]
POWERS = (0x54B6, 0x54DE)

# external routine -> (name, argument registers)
CALLS = {
    0x1E94: ("consoleChar", "d0b"), 0x1FA8: ("consoleLocate", "d0 d1"), 0x1D1A: ("plot", "d0 d1"),
    0x1D40: ("line", "d0 d1 d2 d3"), 0x1D7C: ("boxFill", "d0 d1 d2 d3"), 0x1DF4: ("ink", "d0"),
    0x1E1C: ("paper", "d0"), 0x1E44: ("plotMode", "d0"), 0x2054: ("setMouse", "d0 d1"),
    0x1CAC: ("setPalette", ""), 0x1CAE: ("setPalette", ""), 0xD886: ("blit", "a0"), 0xC1FA: ("clearRect", ""),
    0xC102: ("presentRect", ""), 0xE3B0: ("stopSound", ""), 0xE0BE: ("sample", ""), 0xE3FC: ("music", ""),
    0xE40C: ("musicFade", ""), 0xE432: ("musicVolume", ""), 0xE448: ("musicTempo", ""), 0x118E: ("linePalette", ""),
    0x56C4: ("starsInit", ""), 0x1670: ("setTime", "d0 d1 d2"), 0xB85A: ("cursorShape", ""),
    0x179E: ("scriptLoaded", ""), 0x1688: (None, ""), 0x1686: (None, ""), 0xB7EA: ("cursorSave", ""),
    0xBC9C: ("cursorErase", ""), 0xB81E: ("cursorDraw", ""), 0xBD66: ("copyRect", ""), 0x1270: ("flip", ""),
    0x1250: ("waitBeam", ""), 0x3210: ("vsync", ""), 0x26B0: ("driverPoll", ""), 0x2EB6: ("scrollPage", ""),
}
# external routines that answer: name(s) and the registers the answers come back in
QUERIES = {
    0x20A8: [("inkey", "d0")], 0x21EE: [("joy", "d0")], 0x216C: [("shiftKey", "d0")], 0x1E76: [("getKey", "d0")],
    0x2266: [("joyKey", "d0")], 0x1C9C: [("randomSeed", "d0")], 0x2066: [("mouseX", "d0"), ("mouseY", "d1"), ("mouseButtons", "d2")],
    0x1672: [("hours", "d0"), ("minutes", "d1"), ("seconds", "d2")],
}
REGS = {"d0": R.UC_M68K_REG_D0, "d1": R.UC_M68K_REG_D1, "d2": R.UC_M68K_REG_D2, "d3": R.UC_M68K_REG_D3,
        "d4": R.UC_M68K_REG_D4, "d5": R.UC_M68K_REG_D5, "d6": R.UC_M68K_REG_D6, "d7": R.UC_M68K_REG_D7,
        "a0": R.UC_M68K_REG_A0, "a2": R.UC_M68K_REG_A2, "a3": R.UC_M68K_REG_A3, "a4": R.UC_M68K_REG_A4,
        "a5": R.UC_M68K_REG_A5, "a6": R.UC_M68K_REG_A6, "sp": R.UC_M68K_REG_A7, "pc": R.UC_M68K_REG_PC}


# the OS calls under the interpreter's file routines: close, read d1 bytes to a1, write d1 bytes from a1
F_CLOSE, F_READ, F_WRITE = 0x2326, 0x2416, 0x2438
# open, create, delete (a0 = name) and the existence test, which answers through the condition codes
F_OPEN, F_CREATE, F_DELETE, F_EXISTS = 0x22A6, 0x23BA, 0x23F0, 0x22DC
HANDLE = 5
YES, NO = 0x1FF000, 0x1FF004


class Harness:
    def __init__(self):
        img = load(str(EXE), 0)[0]
        self.image = bytes(img)

    def run(self, regs, fill, pokes, answers, entry=DISPATCH, seed=0, limit=60000):
        """fill: [(lo, hi)] regions of random bytes; pokes: [(addr, bytes)]; answers: name -> list of values."""
        uc = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        uc.ctl_set_cpu_model(R.UC_CPU_M68K_M68000)
        uc.mem_map(0, MEM)
        uc.mem_write(0, self.image)
        rnd = random.Random(seed)
        synthetic = bytearray(MEM // 8)

        def poke(a, data):
            uc.mem_write(a, bytes(data))
            for i in range(a, a + len(data)):
                synthetic[i >> 3] |= 1 << (i & 7)

        uc.mem_write(YES, bytes.fromhex("70004e75" "70ff4e75"))
        for lo, hi in fill:
            poke(lo, rnd.randbytes(hi - lo))
        for a, data in pokes:
            poke(a, data)

        init, written, calls, queries, bad = {}, set(), [], [], []
        excluded = TABLES + [POWERS, (STACK, STACK + 0x1000)]

        def skip(a):
            return any(lo <= a < hi for lo, hi in excluded)

        def on_read(uc, access, a, size, value, user):
            for i in range(a, a + size):
                if i in written or i in init or skip(i):
                    continue
                if i < len(self.image) and not synthetic[i >> 3] & (1 << (i & 7)):
                    bad.append(i)
                init[i] = uc.mem_read(i, 1)[0]

        def on_write(uc, access, a, size, value, user):
            for i in range(a, a + size):
                if not skip(i):
                    written.add(i)

        state = {"stop": False, "end": False, "first": True, "signal": None}

        def ret(uc):
            sp = uc.reg_read(REGS["sp"])
            pc = int.from_bytes(uc.mem_read(sp, 4), "big")
            uc.reg_write(REGS["sp"], sp + 4)
            uc.reg_write(REGS["pc"], pc)

        def on_entry(uc, a, size, user):
            # the instruction's `rts` comes back to the dispatcher
            if not state["first"]:
                state["end"] = True
                uc.emu_stop()
            state["first"] = False

        def on_code(uc, a, size, user):
            if a == SENTINEL:
                state["stop"] = state["end"] = True
                uc.emu_stop()
            elif a in (ERROR, KILLED_SELF, EXIT):
                if a == ERROR:
                    state["signal"] = ["error", uc.reg_read(REGS["d0"]) & 0xFFFF]
                elif a == KILLED_SELF:
                    state["signal"] = ["killedSelf", uc.reg_read(REGS["d3"]) & 0xFFFF]
                else:
                    state["signal"] = ["exit", 0]
                state["end"] = True
                uc.emu_stop()
            elif a in CALLS:
                name, args = CALLS[a]
                if name:
                    vals = []
                    for r in args.split():
                        v = uc.reg_read(REGS[r[:2]])
                        vals.append(v & 0xFF if r.endswith("b") else v & 0xFFFF if r[0] == "d" else v)
                    calls.append([name, *vals])
                ret(uc)
            elif a in (F_OPEN, F_CREATE, F_DELETE):
                at = uc.reg_read(REGS["a0"])
                if a == F_DELETE:
                    calls.append(["fileDelete", at])
                    uc.reg_write(REGS["d0"], 0)
                else:
                    name = ""
                    while len(name) < 200:
                        i = at + len(name)
                        c = uc.mem_read(i, 1)[0]
                        if i not in written and i not in init and not skip(i):
                            init[i] = c
                        if not c:
                            break
                        name += chr(c)
                    calls.append(["fileOpen", name, int(a == F_CREATE)])
                    uc.reg_write(REGS["d0"], HANDLE)
                ret(uc)
            elif a == F_EXISTS:
                v = answers["fileExists"].pop(0)
                queries.append(["fileExists", v])
                uc.reg_write(REGS["pc"], YES if v == 0 else NO)
            elif a in (F_CLOSE, F_READ, F_WRITE):
                n, at = uc.reg_read(REGS["d1"]) & 0xFFFFFFFF, uc.reg_read(R.UC_M68K_REG_A1)
                if a == F_CLOSE:
                    calls.append(["fileClose"])
                    uc.reg_write(REGS["d0"], 0)
                else:
                    if n > 0x400:
                        state["end"] = True
                        state["signal"] = ["big", n]
                        uc.emu_stop()
                        return
                    if a == F_READ:
                        data = bytes(answers["fileData"][:n])
                        uc.mem_write(at, data)
                        written.update(range(at, at + n))
                        calls.append(["fileRead", n])
                    else:
                        for i in range(at, at + n):
                            if i not in written and i not in init and not skip(i):
                                init[i] = uc.mem_read(i, 1)[0]
                        calls.append(["fileWrite", bytes(uc.mem_read(at, n)).hex()])
                    uc.reg_write(REGS["d0"], n)
                ret(uc)
            elif a in QUERIES:
                for name, r in QUERIES[a]:
                    v = answers[name].pop(0)
                    uc.reg_write(REGS[r], v & 0xFFFFFFFF)
                    queries.append([name, v])
                ret(uc)

        uc.hook_add(UC_HOOK_MEM_READ, on_read)
        uc.hook_add(UC_HOOK_MEM_WRITE, on_write)
        for at in [*CALLS, *QUERIES, F_CLOSE, F_READ, F_WRITE, F_OPEN, F_CREATE, F_DELETE, F_EXISTS, SENTINEL, ERROR, KILLED_SELF, EXIT]:
            uc.hook_add(UC_HOOK_CODE, on_code, begin=at, end=at)
        uc.hook_add(UC_HOOK_CODE, on_entry, begin=entry, end=entry)
        uc.reg_write(R.UC_M68K_REG_SR, 0x2700)
        for name, v in regs.items():
            uc.reg_write(REGS[name], v & 0xFFFFFFFF)
        sp = STACK_TOP - 4
        uc.mem_write(sp, SENTINEL.to_bytes(4, "big"))
        uc.reg_write(REGS["sp"], sp)
        try:
            uc.emu_start(entry, MEM, count=limit)
        except UcError as e:
            return {"fault": str(e), "pc": uc.reg_read(REGS["pc"])}
        if not state["end"]:
            return {"fault": "did not finish", "pc": uc.reg_read(REGS["pc"])}
        if bad:
            return {"fault": "read of game bytes at %x" % bad[0]}
        out = {name: uc.reg_read(REGS[name]) for name in ("a3", "a4", "a6", "d4", "d5", "d6", "d7")}
        wr = {a: uc.mem_read(a, 1)[0] for a in written}
        return {"init": init, "wr": wr, "regs": out, "stop": state["stop"], "calls": calls, "queries": queries,
                "signal": state["signal"]}


def runs(cells):
    """{addr: byte} -> [[addr, hex]]"""
    out = []
    for a in sorted(cells):
        if out and out[-1][0] + len(out[-1][1]) // 2 == a:
            out[-1][1] += "%02x" % cells[a]
        else:
            out.append([a, "%02x" % cells[a]])
    return out

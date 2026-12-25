"""
One whole frame of the original interpreter from a given memory image: every entity's scripts and the redraw, with
only the routines outside the interpreter stubbed. Compares the resulting memory and the calls with the VM's.
Driven by lockstep.ts; images hold the user's data and stay in the scratch directory it names.

    python lockstep.py <dir>     # reads <dir>/frame.json, pre.gz, post.gz; prints a JSON verdict
"""
import gzip
import json
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_CODE, UcError
from unicorn import m68k_const as R

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from harness import CALLS, QUERIES, REGS  # noqa: E402

MEM, STACK_TOP = 0x800000, 0x7F0000
LOOP_HEAD, FRAME_DONE, ERROR, EXIT = 0x4CA2, 0x4CBE, 0xB01E, 0x4C32
# file and path routines of the OS: a frame that reaches one is not compared
OS_FILES = [0x22A6, 0x22D8, 0x22DC, 0x2326, 0x23B4, 0x23BA, 0x23F0, 0x2416, 0x2438, 0x271E, 0x278C, 0x2CE0]
# routines of the machine that change nothing the interpreter reads
# where the frame waits for the mouse pointer's two locks (B534, B535); on the machine the vertical blank frees them
LOCKS, LOCK = [0x65E8, 0x65F0, 0x66DA, 0x6C94], (0xB534, 0xB535)
QUIET = [0x1C8A, 0x1C90, 0x1C96, 0x1F9A, 0x1566, 0x338A]


def main(where):
    d = Path(where)
    frame = json.loads((d / "frame.json").read_text())
    pre = gzip.decompress((d / "pre.gz").read_bytes())
    post = gzip.decompress((d / "post.gz").read_bytes())
    uc = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
    uc.ctl_set_cpu_model(R.UC_CPU_M68K_M68000)
    uc.mem_map(0, MEM)
    uc.mem_write(0, pre)
    calls, state = [], {"why": None}
    values = frame["inputs"]

    def ret(u):
        sp = u.reg_read(REGS["sp"])
        u.reg_write(REGS["pc"], int.from_bytes(u.mem_read(sp, 4), "big"))
        u.reg_write(REGS["sp"], sp + 4)

    def stop(u, why):
        state["why"] = why
        u.emu_stop()

    def on_lock(u, a, size, user):
        u.mem_write(LOCK[0], b"\xff\x00")

    def on_code(u, a, size, user):
        if a == FRAME_DONE:
            return stop(u, "done")
        if a in (ERROR, EXIT):
            return stop(u, "error %d" % (u.reg_read(REGS["d0"]) & 0xFFFF))
        if a in OS_FILES:
            return stop(u, "files %x" % a)
        if a in CALLS:
            name = CALLS[a][0]
            if name in ("blit", "clearRect"):
                c = [name]
                if name == "blit":
                    c.append(u.reg_read(REGS["a0"]))
                calls.append(c)
        elif a in QUERIES:
            for name, r in QUERIES[a]:
                u.reg_write(REGS[r], values.get(name, 0))
        ret(u)

    for at in [FRAME_DONE, ERROR, EXIT, *OS_FILES, *QUIET, *CALLS, *QUERIES]:
        uc.hook_add(UC_HOOK_CODE, on_code, begin=at, end=at)
    for at in LOCKS:
        uc.hook_add(UC_HOOK_CODE, on_lock, begin=at, end=at)
    uc.reg_write(R.UC_M68K_REG_SR, 0x2700)
    for name, v in (("a2", 0x493E), ("a5", 0x4B0A), ("a7", STACK_TOP), ("d6", frame["d6"]), ("d7", frame["d7"])):
        uc.reg_write(REGS["sp" if name == "a7" else name], v & 0xFFFFFFFF)
    try:
        uc.emu_start(LOOP_HEAD, MEM, count=30_000_000)
    except UcError as e:
        state["why"] = "fault %s at %x" % (e, uc.reg_read(REGS["pc"]))
    out = {"end": state["why"] or "did not finish (pc %x)" % uc.reg_read(REGS["pc"])}
    if out["end"] == "done":
        mine = frame["calls"]
        out["calls"] = len(calls)
        out["callsEqual"] = calls == mine
        if calls != mine:
            i = next((i for i, (a, b) in enumerate(zip(calls, mine)) if a != b), min(len(calls), len(mine)))
            out["firstCall"] = [i, calls[i:i + 2], mine[i:i + 2], len(mine)]
        after = bytes(uc.mem_read(0, len(post)))
        diff = [i for i in range(len(post)) if after[i] != post[i] and i not in LOCK] if after != post else []
        out["differ"] = len(diff)
        out["at"] = ["%x" % i for i in diff[:8]]
        out["changed"] = sum(1 for x, y in zip(pre, post) if x != y)
    print(json.dumps(out))


if __name__ == "__main__":
    main(sys.argv[1])

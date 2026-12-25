"""
One whole frame of the original interpreter from a given memory image: every entity's scripts and the redraw, with
only the routines outside the interpreter stubbed. Compares the resulting memory and the calls with the VM's.
Driven by lockstep.ts; images hold the user's data and stay in the scratch directory it names.

    python lockstep.py <dir>     # reads <dir>/frame.json, pre.gz, post.gz; prints a JSON verdict
"""
import base64
import gzip
import json
import os
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_CODE, UcError
from unicorn import m68k_const as R

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from harness import CALLS, QUERIES, REGS  # noqa: E402

# the disk-drive question the save screen asks (operand a0)
QUERIES = {**QUERIES, 0x278C: [("drive", "d0")]}

MEM, STACK_TOP = 0x800000, 0x7F0000
LOOP_HEAD, FRAME_DONE, ERROR, EXIT = 0x4CA2, 0x4CBE, 0xB01E, 0x4C32
# the OS calls under the interpreter's file routines, served here from the user's directory and the files the game
# has written: open, exists, create, delete, close, read, write
OPEN, EXISTS, CREATE, DELETE, CLOSE, READ, WRITE = 0x22A6, 0x22DC, 0x23BA, 0x23F0, 0x2326, 0x2416, 0x2438
FILE_CALLS = [OPEN, EXISTS, CREATE, DELETE, CLOSE, READ, WRITE]
# disk presence checks
DISK_CHECKS = [0x271E, 0x2CE0]
# `moveq #0,d0 ; rts` and `moveq #-1,d0 ; rts`: the existence test answers through the condition codes
YES, NO = 0x7E0000, 0x7E0004
# the pointer to the unpacker's read buffer, which the start-up code allocates; here it gets room of its own
BUFFER_AT, BUFFER = 0x365A, 0x7C0000
# where the frame waits for the mouse pointer's two locks (B534, B535); on the machine the vertical blank frees them
LOCKS, LOCK = [0x65E8, 0x65F0, 0x66DA, 0x6C94], (0xB534, 0xB535)
# the sound driver's entries: not stubbed here, the original's own driver runs in the pass and its variables are
# compared with the port's. Its two system calls (supervisor state on and off) return at once;
# what it saves of them (B5A0) and of the timer's vector is not compared.
for _driver in (0xE3B0, 0xE0BE, 0xE3FC, 0xE40C, 0xE432, 0xE448):
    CALLS.pop(_driver)
EXEC = 0x7E1000
QUIET = [0x1C8A, 0x1C90, 0x1C96, 0x1F9A, 0x1566, 0x338A, *DISK_CHECKS]


def runs(diff):
    out = []
    for i in diff:
        if out and i <= out[-1][1] + 16:
            out[-1][1] = i
        else:
            out.append([i, i])
    return ["%x-%x" % (a, b) for a, b in out[:12]]


def main(where):
    d = Path(where)
    frame = json.loads((d / "frame.json").read_text())
    pre = gzip.decompress((d / "pre.gz").read_bytes())
    post = gzip.decompress((d / "post.gz").read_bytes())
    uc = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
    uc.ctl_set_cpu_model(R.UC_CPU_M68K_M68000)
    uc.mem_map(0, MEM)
    # the sound driver runs in the pass as on the machine; what it writes to the chip and the timer goes nowhere
    uc.mem_map(0xDFF000, 0x1000)
    uc.mem_map(0xBFD000, 0x2000)
    uc.mem_write(0, pre)
    uc.mem_write(BUFFER_AT, BUFFER.to_bytes(4, "big"))
    uc.mem_write(4, EXEC.to_bytes(4, "big"))
    for vector in (EXEC - 0x96, EXEC - 0x9C):
        uc.mem_write(vector, bytes.fromhex("4e75"))
    uc.mem_write(YES, bytes.fromhex("70004e75" "70ff4e75"))
    calls, state = [], {"why": None, "files": 0}
    values = frame["inputs"]

    data_dir = Path(frame["dir"])
    on_disk = {p.name.upper(): p for p in data_dir.iterdir()}
    written = {k: bytearray(base64.b64decode(v)) for k, v in frame["files"].items()}
    handle = dict(frame["open"]) if frame["open"] else None
    if handle:
        handle["data"] = bytearray(base64.b64decode(handle["data"]))

    def name_at(u, at):
        raw = bytes(u.mem_read(at, 128)).split(b"\0")[0].decode("latin-1")
        return raw.replace("\\", "/").replace(":", "/").split("/")[-1].upper()

    def contents(n):
        if n in written:
            return written[n]
        return bytearray(on_disk[n].read_bytes()) if n in on_disk else None

    def file_call(u, a):
        nonlocal handle
        a0, a1 = u.reg_read(REGS["a0"]), u.reg_read(R.UC_M68K_REG_A1)
        d1 = u.reg_read(REGS["d1"]) & 0xFFFF
        d0 = 0
        if a == EXISTS:
            sp = u.reg_read(REGS["sp"])
            u.reg_write(REGS["pc"], YES if contents(name_at(u, a0)) is not None else NO)
            return
        if a in (OPEN, CREATE):
            n = name_at(u, a0)
            data = bytearray() if a == CREATE else contents(n)
            if a == CREATE:
                written[n] = data
            handle = None if data is None else {"name": n, "data": data, "at": 0}
            d0 = 1 if handle else 0xFFFFFFFF
        elif a == DELETE:
            written.pop(name_at(u, a0), None)
        elif a == CLOSE:
            handle = None
        elif a == READ:
            chunk = bytes(handle["data"][handle["at"] : handle["at"] + d1])
            u.mem_write(a1, chunk)
            handle["at"] += len(chunk)
            d0 = len(chunk)
        else:
            chunk = bytes(u.mem_read(a1, d1))
            handle["data"][handle["at"] : handle["at"] + d1] = chunk
            handle["at"] += d1
            written[handle["name"]] = handle["data"]
            d0 = d1
        u.reg_write(REGS["d0"], d0)
        ret(u)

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
        if a in FILE_CALLS:
            state["files"] += 1
            return file_call(u, a)
        if a in CALLS:
            name = CALLS[a][0]
            if name in ("blit", "clearRect"):
                c = [name]
                if name == "blit":
                    c.append(u.reg_read(REGS["a0"]))
                calls.append(c)
        elif a in QUERIES:
            # the answers the VM's pass got, in order; the last one holds
            for name, r in QUERIES[a]:
                queue = values.get(name) or [0]
                u.reg_write(REGS[r], (queue.pop(0) if len(queue) > 1 else queue[0]) & 0xFFFFFFFF)
        ret(u)

    for at in [FRAME_DONE, ERROR, EXIT, *FILE_CALLS, *QUIET, *CALLS, *QUERIES]:
        uc.hook_add(UC_HOOK_CODE, on_code, begin=at, end=at)
    for at in LOCKS:
        uc.hook_add(UC_HOOK_CODE, on_lock, begin=at, end=at)
    uc.reg_write(R.UC_M68K_REG_SR, 0x2700)
    for name, v in (("a2", 0x493E), ("a5", 0x4B0A), ("a7", STACK_TOP), ("d6", frame["d6"]), ("d7", frame["d7"])):
        uc.reg_write(REGS["sp" if name == "a7" else name], v & 0xFFFFFFFF)
    trail = []
    if os.environ.get("TRAIL"):
        uc.hook_add(UC_HOOK_CODE, lambda u, a, n, x: trail.append(a))
    ops = []
    if os.environ.get("OPS"):
        uc.hook_add(UC_HOOK_CODE, lambda u, a, n, x: ops.append("%x" % u.reg_read(REGS["a3"])), begin=0x4D8E, end=0x4D8E)
    watch = os.environ.get("WATCH")
    if watch:
        from unicorn import UC_HOOK_MEM_WRITE
        def seen(u, t, at, size, value, user):
            a3 = u.reg_read(REGS["a3"])
            sys.stderr.write("orig write %x=%x size %d pc %x a3 %x op %02x\n" % (at, value & 0xffffffff, size, u.reg_read(REGS["pc"]), a3, u.mem_read(a3, 1)[0]))
        for w in watch.split(","):
            uc.hook_add(UC_HOOK_MEM_WRITE, seen, begin=int(w, 16), end=int(w, 16))
    cost = [0, 0]
    if os.environ.get("COST"):
        # instructions executed in the pass (the stubbed draw routines not counted) and ALIS opcodes dispatched
        uc.hook_add(UC_HOOK_CODE, lambda *a: cost.__setitem__(0, cost[0] + 1))
        uc.hook_add(UC_HOOK_CODE, lambda *a: cost.__setitem__(1, cost[1] + 1), begin=0x4D8E, end=0x4D8E)
    try:
        uc.emu_start(LOOP_HEAD, MEM, count=30_000_000)
    except UcError as e:
        state["why"] = "fault %s at %x" % (e, uc.reg_read(REGS["pc"]))
    if ops:
        (d / "ops.txt").write_text(" ".join(ops))
    if trail:
        sys.stderr.write("trail %s\n" % " ".join("%x" % a for a in trail[-60:]))
    out = {"end": state["why"] or "did not finish (pc %x)" % uc.reg_read(REGS["pc"])}
    if out["end"] == "done":
        mine = frame["calls"]
        out["fileCalls"] = state["files"]
        out["calls"] = len(calls)
        out["callsEqual"] = calls == mine
        if calls != mine:
            i = next((i for i, (a, b) in enumerate(zip(calls, mine)) if a != b), min(len(calls), len(mine)))
            out["firstCall"] = [i, calls[i:i + 2], mine[i:i + 2], len(mine)]
        after = bytes(uc.mem_read(0, len(post)))
        diff = [i for i in range(len(post)) if after[i] != post[i] and i not in LOCK and not 4 <= i < 8 and not EXEC - 0x100 <= i < EXEC
                and not 0x78 <= i < 0x7C and not 0xED48 <= i < 0xED4C
                and not 0xB5A0 <= i < 0xB5A4 and not BUFFER_AT <= i < BUFFER_AT + 4] if after != post else []
        # what a script load leaves behind that the VM does not imitate (see lockstep.ts)
        loose = frame["scratch"] if state["files"] else []
        hit = [i for i in diff if any(a <= i < b for a, b in loose)]
        diff = [i for i in diff if i not in set(hit)]
        out["scratch"] = len(hit)
        out["differ"] = len(diff)
        out["at"] = ["%x" % i for i in diff[:8]]
        out["where"] = runs(diff)
        if os.environ.get("TRAIL"):
            sys.stderr.write("diff %s\n" % " ".join("%x:%02x/%02x/%02x" % (i, pre[i], after[i], post[i]) for i in diff[:40]))
        out["changed"] = sum(1 for x, y in zip(pre, post) if x != y)
    if os.environ.get("COST"):
        sys.stderr.write("cost instr %d opcodes %d draws %d\n" % (cost[0], cost[1], sum(1 for c in calls if c[0] == "blit")))
    print(json.dumps(out))


if __name__ == "__main__":
    main(sys.argv[1])

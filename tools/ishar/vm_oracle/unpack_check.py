"""
Checks the extracted scripts against the original unpacker: runs the interpreter's own routine on each packed file
of the user's Ishar and compares the bytes with public/assets/ishar/amigaaga/vm/scripts.json. Prints counts only.

    python unpack_check.py
"""
import base64
import json
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_CODE
from unicorn import m68k_const as R

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from hunk import load  # noqa: E402

UNPACK, READ, BUF_PTR, TYPE = 0xA44A, 0x2416, 0x365A, 0xB4E4
SENTINEL, BUF, OUT, STACK = 0x2E000, 0x30000, 0x100000, 0x2FF00


def unpack(image, packed, header, stale=0):
    uc = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
    uc.ctl_set_cpu_model(R.UC_CPU_M68K_M68000)
    uc.mem_map(0, 0x400000)
    uc.mem_write(0, image)
    stream = [packed[header:]]
    size = int.from_bytes(packed[0:4], "big") & 0xFFFFFF

    def on_read(u, a, s, x):
        n, at = u.reg_read(R.UC_M68K_REG_D1), u.reg_read(R.UC_M68K_REG_A1)
        data, stream[0] = stream[0][:n], stream[0][n:]
        u.mem_write(at, data)
        u.reg_write(R.UC_M68K_REG_D0, len(data))
        sp = u.reg_read(R.UC_M68K_REG_A7)
        u.reg_write(R.UC_M68K_REG_PC, int.from_bytes(u.mem_read(sp, 4), "big"))
        u.reg_write(R.UC_M68K_REG_A7, sp + 4)

    uc.hook_add(UC_HOOK_CODE, on_read, begin=READ, end=READ)
    uc.mem_write(BUF, bytes([stale]) * 0x4000)
    uc.mem_write(TYPE, packed[0:1])
    uc.mem_write(BUF_PTR, BUF.to_bytes(4, "big"))
    uc.mem_write(STACK - 4, SENTINEL.to_bytes(4, "big"))
    uc.reg_write(R.UC_M68K_REG_SR, 0x2700)
    uc.reg_write(R.UC_M68K_REG_A7, STACK - 4)
    uc.reg_write(R.UC_M68K_REG_A1, OUT)
    uc.reg_write(R.UC_M68K_REG_D1, size - header)
    uc.emu_start(UNPACK, SENTINEL, count=50_000_000)
    return bytes(uc.mem_read(OUT, size - header))


def main():
    image = bytes(load(str(ROOT / "data/ishar/amigaaga/T.X"), 0)[0])
    scripts = json.loads((ROOT / "public/assets/ishar/amigaaga/vm/scripts.json").read_text())["scripts"]
    same, differ, stored, tails = 0, [], 0, 0
    for path in sorted((ROOT / "data/ishar/amigaaga").iterdir()):
        name = path.stem.upper()
        if path.suffix.lower() not in (".do", ".co", ".ao"):
            continue
        packed = path.read_bytes()
        header = 22 if scripts[name]["isMain"] else 6
        if packed[0] < 0x80:
            stored += 1
            continue
        a, b = unpack(image, packed, header, 0x00), unpack(image, packed, header, 0xFF)
        mine = base64.b64decode(scripts[name]["data"])
        # where the two runs disagree the routine read past the end of the file: those bytes are undefined
        loose = [i for i in range(len(a)) if a[i] != b[i]]
        if len(mine) == len(a) and all(a[i] == mine[i] for i in range(len(a)) if a[i] == b[i]) and len(loose) <= 8 \
                and all(i >= len(a) - 8 for i in loose):
            same += 1
            tails += len(loose)
        else:
            differ.append(name)
    print("same %d, differ %d %s, stored (nothing to unpack) %d, undefined tail bytes %d" % (same, len(differ), differ[:8], stored, tails))


if __name__ == "__main__":
    main()

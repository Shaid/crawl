"""
The original's bitmap drawing: its load-time conversion (routine 0x17A4) and its element draw routine (0xD886) under
Unicorn, with the blitter they drive modelled from its hardware description (area mode only). Driven by blit.ts,
which compares the picture with our renderer's.

    python blit.py <exe> < cases.json     # [{"data": path, "cases": [[slot, x, y, mirrored], ...]}]
    -> [[sha1 of the 320x200 picture or "error ...", ...], ...]
"""
import hashlib
import json
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, UC_HOOK_MEM_WRITE, UcError
from unicorn import m68k_const as R

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from hunk import load  # noqa: E402

CUSTOM = 0xDFF000
# everything the blitter reaches is below 2 MB, as chip memory is
SCRIPT, PLANES, PLANE_TABLE, TEMPS, ELEMENT, STACK, DONE = 0x100000, 0x180000, 0x1A0000, 0x200000, 0x1F0000, 0x1EF000, 0x1FF000
CONVERT, DRAW = 0x17A4, 0xD886
PLANE_BYTES, ROW = 0x4000, 40
BACKGROUND = 0xA5   # a colour the picture starts with, so that transparency shows
# variables: the plane table, the window's origin and row width, the clip words
SCREEN_TABLE, ORIGIN_X, ORIGIN_Y, ROW_BYTES, CLIP = 0xB68E, 0xB692, 0xB694, 0xB69A, 0xB588
# the plane pointers of the conversion's work buffers, and the pointer to the mask buffer: allocated at start-up
TEMP_TABLE_AT, MASK_AT, MASK = 0x3650, 0x36F6, 0x1C8000


class Blitter:
    def __init__(self, uc):
        self.uc = uc
        self.regs = {}
        # the B data register goes through its shifter as it is written, with the shift in force then
        self.held_b, self.old_b = 0, 0

    def write(self, uc, access, address, size, value, user):
        reg = address - CUSTOM
        value &= (1 << (8 * size)) - 1
        for i in range(0, size, 2):
            word = (value >> (8 * (size - 2 - i))) & 0xFFFF
            self.regs[reg + i] = word
            if reg + i == 0x072:
                con1 = self.regs.get(0x042, 0)
                if con1 & 2:
                    self.held_b = (((word << 16) | self.old_b) << (con1 >> 12) >> 16) & 0xFFFF
                else:
                    self.held_b = (((self.old_b << 16) | word) >> (con1 >> 12)) & 0xFFFF
                self.old_b = word
            if reg + i == 0x058:
                self.blit(word)

    def long(self, reg):
        return ((self.regs.get(reg, 0) << 16) | self.regs.get(reg + 2, 0)) & 0x1FFFFE

    def signed(self, reg):
        v = self.regs.get(reg, 0) & 0xFFFE
        return v - 0x10000 if v & 0x8000 else v

    def blit(self, size):
        g = self.regs.get
        con0, con1 = g(0x040, 0), g(0x042, 0)
        if con1 & 1:
            raise RuntimeError("line mode")
        height, width = (size >> 6) or 1024, (size & 63) or 64
        use = [bool(con0 & bit) for bit in (0x800, 0x400, 0x200, 0x100)]
        down = bool(con1 & 2)
        step = -2 if down else 2
        ash, bsh = con0 >> 12, con1 >> 12
        pt = [self.long(0x050), self.long(0x04C), self.long(0x048), self.long(0x054)]
        mod = [self.signed(0x064), self.signed(0x062), self.signed(0x060), self.signed(0x066)]
        a, b, c = g(0x074, 0), g(0x072, 0), g(0x070, 0)
        fwm, lwm = g(0x044, 0xFFFF), g(0x046, 0xFFFF)
        lf = con0 & 0xFF
        lo = min(p for p, u in zip(pt, use) if u) if any(use) else 0
        mem = self.uc.mem_read
        prev_a = prev_b = 0

        def shift(cur, prev, n):
            if down:
                return (((cur << 16) | prev) << n >> 16) & 0xFFFF
            return (((prev << 16) | cur) >> n) & 0xFFFF

        held_b = self.held_b
        for _ in range(height):
            for col in range(width):
                if use[0]:
                    a = int.from_bytes(mem(pt[0], 2), "big")
                    pt[0] += step
                if use[1]:
                    b = int.from_bytes(mem(pt[1], 2), "big")
                    pt[1] += step
                if use[2]:
                    c = int.from_bytes(mem(pt[2], 2), "big")
                    pt[2] += step
                masked = a
                if col == 0:
                    masked &= fwm
                if col == width - 1:
                    masked &= lwm
                sa = shift(masked, prev_a, ash)
                prev_a = masked
                if use[1]:
                    sb = shift(b, prev_b, bsh)
                    prev_b = b
                else:
                    sb = held_b
                d = 0
                for term in range(8):
                    if lf & (1 << term):
                        d |= (sa if term & 4 else ~sa) & (sb if term & 2 else ~sb) & (c if term & 1 else ~c)
                if use[3]:
                    self.uc.mem_write(pt[3] & 0x1FFFFE, (d & 0xFFFF).to_bytes(2, "big"))
                    pt[3] += step
            for k in range(4):
                if use[k]:
                    pt[k] += -mod[k] if down else mod[k]
        for reg, p in zip((0x050, 0x04C, 0x048, 0x054), pt):
            self.regs[reg], self.regs[reg + 2] = (p >> 16) & 0xFFFF, p & 0xFFFF


class Original:
    def __init__(self, exe):
        self.image = bytes(load(exe, 0)[0])

    def machine(self):
        uc = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        uc.ctl_set_cpu_model(R.UC_CPU_M68K_M68000)
        uc.mem_map(0, 0x240000)
        uc.mem_map(CUSTOM, 0x1000)
        uc.mem_write(0, self.image)
        blitter = Blitter(uc)
        uc.hook_add(UC_HOOK_MEM_WRITE, blitter.write, begin=CUSTOM, end=CUSTOM + 0x1FF)
        return uc

    def call(self, uc, at, regs):
        uc.reg_write(R.UC_M68K_REG_SR, 0x2700)
        for reg, v in regs.items():
            uc.reg_write(reg, v)
        uc.mem_write(STACK, DONE.to_bytes(4, "big"))
        uc.reg_write(R.UC_M68K_REG_A7, STACK)
        uc.emu_start(at, DONE, count=20_000_000)
        if uc.reg_read(R.UC_M68K_REG_PC) != DONE:
            raise RuntimeError("did not return (pc %x)" % uc.reg_read(R.UC_M68K_REG_PC))

    def convert(self, data):
        """the script's bitmaps as the loader leaves them"""
        uc = self.machine()
        uc.mem_write(SCRIPT, data)
        for i in range(8):
            uc.mem_write(TEMP_TABLE_AT, TEMPS.to_bytes(4, "big"))
        uc.mem_write(TEMPS, b"".join((TEMPS + 0x100 + i * 0x4000).to_bytes(4, "big") for i in range(8)))
        self.call(uc, CONVERT, {R.UC_M68K_REG_A1: SCRIPT})
        return bytes(uc.mem_read(SCRIPT, len(data)))

    def draw(self, uc, slot, x, y, mirrored):
        for p in range(8):
            uc.mem_write(PLANES + p * PLANE_BYTES, bytes([0xFF if BACKGROUND >> p & 1 else 0]) * PLANE_BYTES)
        uc.mem_write(ELEMENT, bytes(36))
        uc.mem_write(ELEMENT + 8, (((1 if mirrored else 0) << 24) | (SCRIPT + slot)).to_bytes(4, "big"))
        uc.mem_write(ELEMENT + 0x0C, (x & 0xFFFF).to_bytes(2, "big") + (y & 0xFFFF).to_bytes(2, "big"))
        self.call(uc, DRAW, {R.UC_M68K_REG_A0: ELEMENT})
        planes = [int.from_bytes(uc.mem_read(PLANES + p * PLANE_BYTES, ROW * 200), "big") for p in range(8)]
        out = bytearray(320 * 200)
        for p, bits in enumerate(planes):
            text = format(bits, "0%db" % (320 * 200))
            for i, ch in enumerate(text):
                if ch == "1":
                    out[i] |= 1 << p
        return bytes(out)


def main():
    orig = Original(sys.argv[1])
    out = []
    for script in json.load(sys.stdin):
        data = Path(script["data"]).read_bytes()
        results = []
        try:
            converted = orig.convert(data)
        except (UcError, RuntimeError) as e:
            out.append(["error convert: %s" % e] * len(script["cases"]))
            continue
        for case in script["cases"]:
            # a machine per case: a draw can leave state that needs buffers the game sets up at start-up
            uc = orig.machine()
            uc.mem_write(SCRIPT, converted)
            uc.mem_write(MASK_AT, MASK.to_bytes(4, "big"))
            # the other buffers of the draw routines (mirroring), also set up at start-up
            for at, buffer in ((0x36FA, 0x160000), (0x36FE, 0x168000), (0x3702, 0x170000)):
                uc.mem_write(at, buffer.to_bytes(4, "big"))
            uc.mem_write(PLANE_TABLE, b"".join((PLANES + p * PLANE_BYTES).to_bytes(4, "big") for p in range(8)))
            for at, v, n in ((SCREEN_TABLE, PLANE_TABLE, 4), (ORIGIN_X, 0, 2), (ORIGIN_Y, 0, 2), (ROW_BYTES, ROW, 2),
                             (CLIP, 0, 2), (CLIP + 2, 0, 2), (CLIP + 4, 319, 2), (CLIP + 6, 199, 2)):
                uc.mem_write(at, v.to_bytes(n, "big"))
            try:
                picture = orig.draw(uc, *case)
                results.append(hashlib.sha1(picture).hexdigest())
                if script.get("dump") is not None and len(results) - 1 == script["dump"]:
                    Path(script["out"]).write_bytes(picture)
            except (UcError, RuntimeError) as e:
                results.append("error %s" % e)
        out.append(results)
    print(json.dumps(out))


if __name__ == "__main__":
    main()

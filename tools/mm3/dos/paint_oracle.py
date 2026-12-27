"""Oracle for tools/mm3/dos/paint.ts: the user's own VGA driver (`MM3.CC` entry `vga`) under Unicorn, 16-bit.

Run from the repo root with a Python that has unicorn:
  tools/mm2/rules_oracle/.venv/bin/python tools/mm3/dos/paint_oracle.py          made-up sheets -> vectors/paint.json.gz
  tools/mm2/rules_oracle/.venv/bin/python tools/mm3/dos/paint_oracle.py retail   the user's sheets -> build/mm3-dos/retail-paint.json.gz

The committed file holds only made-up sheets and hashes of what the driver drew. The driver reads its four shrink
patterns from its own image; the file records them nowhere: the replay takes them from the user's extracted assets, or
skips the shrunk cases.
"""
import base64, gzip, hashlib, json, os, random, struct, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'scripts'))
from mm3lib.dos_cc import parse, extract_entry, hash_filename  # noqa: E402
from unicorn import Uc, UC_ARCH_X86, UC_MODE_16                # noqa: E402
from unicorn.x86_const import *                                # noqa: E402,F403

CS, DS, ES, SS = 0x1000, 0x3000, 0x5000, 0x7000
BLIT, STOP = 0x1d70, 0xfff0


def cc():
    data = open(os.path.join(REPO, 'data', 'mm3', 'dosvga', 'MM3.CC'), 'rb').read()
    entries, _ = parse(data)
    return data, {e.hash: e for e in entries}


def named(data, by_hash, name):
    e = by_hash.get(hash_filename(name))
    return None if e is None else extract_entry(data, e)[0]


class Driver:
    def __init__(self, image):
        self.mu = mu = Uc(UC_ARCH_X86, UC_MODE_16)
        mu.mem_map(0, 0x100000)
        mu.mem_write(CS * 16, image)
        # the parts the driver sets up when it starts: the screen's segment and the offset of each of 200 rows
        mu.mem_write(CS * 16 + 0x9f8, struct.pack('<H', ES))
        mu.mem_write(CS * 16 + 0x69c, struct.pack('<200H', *[320 * y for y in range(200)]))
        mu.mem_write(CS * 16 + STOP, b'\xf4')

    def draw(self, sheet, frame, x, y, flags):
        mu = self.mu
        mu.mem_write(DS * 16, bytes(0x10000))
        mu.mem_write(DS * 16, sheet[:0x10000])
        mu.mem_write(ES * 16, bytes([0xee]) * 0x10001)
        mu.mem_write(SS * 16 + 0xfffc, struct.pack('<H', STOP))
        for reg, v in ((UC_X86_REG_CS, CS), (UC_X86_REG_DS, DS), (UC_X86_REG_ES, ES), (UC_X86_REG_SS, SS), (UC_X86_REG_SP, 0xfffc),
                       (UC_X86_REG_SI, 2 + 4 * frame), (UC_X86_REG_CX, x & 0xffff), (UC_X86_REG_BX, y & 0xffff),
                       (UC_X86_REG_DI, flags), (UC_X86_REG_EFLAGS, 2)):
            mu.reg_write(reg, v)
        mu.emu_start(CS * 16 + BLIT, CS * 16 + STOP, count=4_000_000)
        if mu.reg_read(UC_X86_REG_IP) != STOP:
            raise RuntimeError('the driver did not return: ip %x cs %x x %d y %d flags %x' % (mu.reg_read(UC_X86_REG_IP), mu.reg_read(UC_X86_REG_CS), x, y, flags))
        if mu.mem_read(ES * 16 + 0x10000, 1) != b'\xee':
            # a word stored at offset 0xFFFF: Unicorn writes past the segment, a real machine would not; no verdict
            raise RuntimeError('a word straddled the end of the screen segment')
        return bytes(mu.mem_read(ES * 16, 0x10000))


def digest(seg):
    return hashlib.sha1(seg).hexdigest()


def made_row(rng, width):
    ops, x = bytearray(), 0
    skip = rng.choice([0, 0, rng.randrange(0, max(1, width // 3))])
    x = skip
    while x < width:
        left = width - x
        kind = rng.randrange(3)
        if kind == 0:
            n = rng.randint(1, min(left, rng.choice([3, 8, 128])))
            ops.append(n - 1)
            ops += bytes(rng.randrange(256) for _ in range(n))
        elif kind == 1:
            n = rng.randint(1, min(left, 64))
            ops.append(0x80 | (n - 1))
        else:
            if left < 3:
                continue
            n = rng.randint(3, min(left, 66))
            ops += bytes([0xc0 | (n - 3), rng.randrange(256)])
        x += n
        if rng.random() < 0.08:
            break
    body = struct.pack('<H', skip) + ops
    return struct.pack('<H', len(body)) + body


def made_sheet(rng, big):
    width = rng.choice([rng.randint(1, 40), rng.randint(40, 200), rng.randint(200, 320 if big else 250)])
    cells = []
    over = rng.random() < 0.3
    for _ in range(2 if over else 1):
        xo, yo, h = rng.choice([0, rng.randrange(30)]), rng.choice([0, rng.randrange(30)]), rng.randint(1, 24 if rng.random() < 0.8 else 70)
        body = bytearray(struct.pack('<HHHH', xo, width, yo, h))
        for _y in range(h):
            body += b'\0\0' if rng.random() < 0.1 else made_row(rng, width)
        cells.append(bytes(body))
    head = 2 + 4
    offs = [head, head + len(cells[0]) if over else 0]
    return struct.pack('<HHH', 1, *offs) + b''.join(cells)


def made_call(rng):
    flags = rng.choice([0, 1, 2, 3]) | rng.choice([0, 0, 0, 1, 2, 3]) << 8
    if rng.random() < 0.06:
        flags = 0x8000 | rng.choice([0, 0x4000]) | rng.choice([0, 1, 2])
    x = rng.choice([rng.randrange(0, 230), rng.randrange(-60, 340), 8, 200])
    y = rng.choice([rng.randrange(0, 150), rng.randrange(-60, 230)])
    return x, y, flags


def main():
    data, by_hash = cc()
    drv = Driver(named(data, by_hash, 'vga'))
    if 'retail' in sys.argv:
        names = [l.strip() for l in open(os.path.join(REPO, 'scripts', 'mm3lib', 'dos_filenames.txt'), encoding='latin-1') if l.strip()]
        rng = random.Random(7)
        out, refused = [], 0
        for name in names:
            if name.rsplit('.', 1)[-1].lower() not in ('vga', 'mon', 'fac', 'icn', 'pic', 'out', 'til', 'brd', 'sky'):
                continue
            sheet = named(data, by_hash, name)
            if sheet is None or len(sheet) < 6 or len(sheet) > 0x10000:
                refused += 1
                continue
            frames = struct.unpack_from('<H', sheet, 0)[0]
            for _ in range(4):
                frame = rng.randrange(frames)
                x, y, flags = made_call(rng)
                flags &= 0x303
                try:
                    out.append([name.lower(), frame, x, y, flags, digest(drv.draw(sheet, frame, x, y, flags))])
                except Exception:
                    refused += 1
                    drv = Driver(named(data, by_hash, 'vga'))
        path = os.path.join(REPO, 'build', 'mm3-dos', 'retail-paint.json.gz')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with gzip.open(path, 'wt') as f:
            json.dump(out, f)
        print('retail: %d draws, %d files or draws without verdict -> %s' % (len(out), refused, path))
        return
    rng = random.Random(3)
    sheets, cases, refused = [], [], 0
    for s in range(260):
        sheet = made_sheet(rng, s % 10 == 0)
        sheets.append(base64.b64encode(sheet).decode())
        for _ in range(8):
            x, y, flags = made_call(rng)
            if flags & 0x8000:
                # the enlarging path keeps the high byte of the left edge in its count of literal bytes, so it only
                # works with a left edge of 0..255; outside that it runs away, and no such case is made
                xo = struct.unpack_from('<H', sheet, struct.unpack_from('<H', sheet, 2)[0])[0]
                x = rng.randrange(0, 256 - 3 * 30)
                over = struct.unpack_from('<H', sheet, 4)[0]
                if over and x + 3 * struct.unpack_from('<H', sheet, over)[0] > 255:
                    continue
            try:
                cases.append([s, x, y, flags, digest(drv.draw(sheet, 0, x, y, flags))])
            except RuntimeError as e:
                if 'straddled' not in str(e):
                    raise
                refused += 1
    path = os.path.join(os.path.dirname(__file__), 'vectors', 'paint.json.gz')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as f:
        f.write(json.dumps({'sheets': sheets, 'cases': cases}).encode())
    print('%d sheets, %d cases, %d without verdict, %d bytes' % (len(sheets), len(cases), refused, os.path.getsize(path)))


main()

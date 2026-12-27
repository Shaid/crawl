"""Pass 22: the pictures of the ending film, by pixels. The film paints with two routines: `R+0x1F64` (the composed
redraws, over a kept rectangle) and `R+0x2398` (the printed list). Both run on a one-item list with our own model of
the blitter (paint.py).

  made OUT.gz [--n N]   made-up run-length sheets (committed)
  film OUT.gz           every frame of every picture of the user's film (needs `npm run mm3:extract`; hashes only,
                        into the gitignored generated/)
"""
import base64, gzip, hashlib, json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
from emu import CODE_BASE, DATA_BASE
from paint import Painter, CHIP, SHEET, BITMAP, cell, sheet

LIST = CHIP + 0x3F000
ROUTINES = {'compose': 0x1f64, 'draw': 0x2398}

def run(p, routine, data, frame, x, y, flags, fill):
    e = p.e
    e.reset(); e.uc.ctl_flush_tb()
    e.uc.mem_write(DATA_BASE + 0x6572, struct.pack('>I', CHIP + 0x10000))
    e.uc.mem_write(CHIP + 0x10000, bytes(0x30000))
    p.clear(fill); p.load(data)
    e.uc.mem_write(LIST, b'\xff\xff' + struct.pack('>IhhHH', SHEET, x, y, flags, frame) + b'\xff\xff' + bytes(4))
    e.call(CODE_BASE + ROUTINES[routine], ((LIST, 4), (BITMAP, 4)), max_insn=60_000_000)
    return p.screen()

def rows(out, p, routine, name, data, frame, x, y, flags, fill):
    px = run(p, routine, data, frame, x, y, flags, fill)
    out.append({'routine': routine, 'sheet': name, 'frame': frame, 'x': x, 'y': y, 'flags': flags, 'fill': fill,
                'sha': hashlib.sha1(px).hexdigest()[:16], 'ink': sum(1 for v in px if v != fill)})

def made(p, n):
    rnd, out = random.Random(24), []
    while len(out) < n:
        routine = rnd.choice(('compose', 'draw'))
        raw = routine == 'compose' and rnd.random() < .2
        kind = 'raw' if raw else 'rle'
        w = rnd.choice((16, 48, 64, 320, rnd.randrange(1, 200)))
        h = rnd.randrange(1, 40)
        cx, cy = rnd.randrange(0, 12), rnd.randrange(0, 12)
        if w == 320: cx = 0
        a = cell(rnd, cx, cy, h, w, kind)
        b = cell(rnd, cx, cy, h, w, kind) if not raw and rnd.random() < .25 else b''
        s = sheet(rnd, [(a, b)])
        x = 0 if w == 320 else rnd.randrange(0, max(1, 300 - w - cx))
        # the composed redraw cuts rows above and below the picture; the printed one does not
        # (a picture wholly above or below would make the program blit a wild number of rows: never made, never in the film)
        y = rnd.choice((rnd.randrange(1 - cy - h, 200 - cy), rnd.randrange(0, 140))) if routine == 'compose' else rnd.randrange(0, 140)
        scale = 0
        if routine == 'draw' and rnd.random() < .5 and w > 16 and h >= 4: scale = rnd.randrange(1, 4)
        flags = 0x8000 if raw else scale << 8
        rows(out, p, routine, base64.b64encode(s).decode(), s, 0, x, y, flags, rnd.choice((0, 0, 10, 31)))
    return out

def film(p):
    repo = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
    files = json.load(open(os.path.join(repo, 'public', 'assets', 'mm3', 'amiga', 'engine', 'film.json')))['files']
    rnd, out, skipped = random.Random(25), [], []
    for name, text in sorted(files.items()):
        if not name.endswith(('.vga', '.clp')): continue
        data = base64.b64decode(text)
        frames = struct.unpack_from('>H', data, 0)[0]
        for f in range(frames):
            at = struct.unpack_from('>I', data, 2 + 8 * f)[0]
            ox, oy, h, w = struct.unpack_from('>hhHH', data, at)
            x = 0 if w + ox >= 300 else rnd.randrange(0, 300 - w - ox)
            y = rnd.randrange(0, max(1, 200 - h - oy))
            for routine in ROUTINES:
                flags = 0
                # the departing pictures are printed smaller, step by step
                if routine == 'draw' and f % 3 == 0 and w > 16 and h >= 4: flags = rnd.randrange(1, 4) << 8
                try: rows(out, p, routine, name, data, f, x, y, flags, rnd.choice((0, 10)))
                except Exception as e: skipped.append(f'{name} {f} {routine}: {str(e)[:60]}')
    print('film frames painted', len(out), 'no verdict', len(skipped), skipped[:4])
    return out

def main():
    mode, out = sys.argv[1], sys.argv[2]
    n = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 160
    p = Painter()
    res = made(p, n) if mode == 'made' else film(p)
    print(mode, len(res), 'empty', sum(1 for r in res if not r['ink']))
    with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(json.dumps(res, separators=(',', ':')).encode())

if __name__ == '__main__': main()

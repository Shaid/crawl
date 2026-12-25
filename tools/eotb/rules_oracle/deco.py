"""Unicorn vectors for the pointer test of wall decorations (222e:0055), on made-up records, shapes and pointers."""
import gzip, json, os, random
import oracle
from oracle import Emu, poke, w16

oracle.STUBS.clear()           # the rectangle test under it (182c:0a5d) runs too

def le(v):
    return [v & 255, (v >> 8) & 255]

SHAPES = 0x9000                # where the made-up shape headers go (data segment offsets)

def case(r):
    p, chain = [], r.sample(range(1, 7), r.randrange(1, 4))
    for n in range(12):
        p.append(poke(SHAPES + 4 * n, 0, r.randrange(1, 80), r.randrange(1, 9), 0))
        p.append(poke(0xefd4 + 4 * n, *le(SHAPES + 4 * n), *le(oracle.DS)))
    boxes = []
    for k, i in enumerate(chain):
        rec = [0] * 52
        rec[1] = r.randrange(12)
        rec[0xa] = chain[k + 1] if k + 1 < len(chain) else 0
        rec[0xb] = r.choice([0, 0, 1])
        x, y = r.randrange(0, 120), r.randrange(0, 90)
        rec[0xe:0x10], rec[0x22:0x24] = le(x), le(y)
        p.append(poke(0xe06a + 52 * (i - 1), *rec))
        boxes.append((x, y, rec[0xb]))
    # the pointer: about the edges of one of the pictures, or anywhere
    x, y, flip = r.choice(boxes)
    mx = r.choice([x - 4, x - 3, x, x + r.randrange(80), r.randrange(200)])
    if flip and r.random() < 0.7:
        mx = 0xb0 - mx - r.choice([0, 3, 6])
    my = r.choice([y - 4, y - 3, y, y + r.randrange(90), r.randrange(140)])
    mx, my = max(mx, 0), max(my, 0)
    p += [w16(0x8140, mx), w16(0x8142, my), w16(0xefd2, 0x40)]
    return dict(addr='222e:0055', args=[chain[0]], pokes=p, port=['deco', chain[0], mx, my])

def main():
    here = os.path.dirname(os.path.abspath(__file__))
    emu, r, out = Emu(), random.Random(91), []
    for i in range(600):
        v = case(r)
        ax, writes, calls = emu.run(v.pop('addr'), v.pop('args'), v['pokes'], b'', [])
        v['ax'] = 1 if ax else 0
        out.append(v)
    path = os.path.join(here, 'vectors', 'deco.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('deco', len(out), 'vectors', sum(v['ax'] for v in out), 'hits', os.path.getsize(path), 'bytes')

if __name__ == '__main__':
    main()

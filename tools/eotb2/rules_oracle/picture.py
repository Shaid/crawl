"""Vectors for `../picture.ts`: the drawing calls of START.EXE's routine that shows a script's picture (0x6D5DE, reached
by instruction 0xE3 with 0xD3), under Unicorn with made-up names, places and flags. The picture loader and the two copy
routines are stubbed and recorded.

`python3 -I picture.py` writes `vectors/picture.json.gz` (needs unicorn and data/eotb2/dosvga)."""
import gzip, json, os, random, struct, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle'))
sys.path.insert(0, HERE)
import exe
import script as S

def local(name):
    spec = importlib.util.spec_from_file_location('eotb2_' + name, os.path.join(HERE, name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
ST = local('strike')
UNIT, SHOW = 0x6c80, 0x6d5de
NAME, LAST = 0xf800, 0xf820
ST.SEEN.update({(0x18d7, 0x5c8): ('load', 7), (0x2d92, 0xa): ('copy', 8), (0x3b00, 0x20): ('dissolve', 8)})

def main():
    x = exe.Exe(os.path.join(S.L.DATA, 'START.EXE'))
    ds = struct.unpack_from('<H', x.image, 1)[0]
    ST.DS = ds
    m = ST.Machine(x, S.image_of(x) + [(ds * 16, bytes(0x10000))])
    m.unknown = set()
    rng, out = random.Random(9), []
    text = lambda mem, o: ''.join(chr(c) for c in iter(lambda it=iter(mem[o + k] for k in range(16)): next(it), 0))
    words = ['ant', 'owl', 'Owl', 'newt', 'newts', 'kettle']
    while len(out) < 240:
        name, last = rng.choice(words), rng.choice(words + [None, None])
        if rng.random() < 0.3:
            last = name
        place, sx, sy, flags = rng.randrange(2), rng.choice([0, 20]), rng.choice([0, 96]), rng.randrange(4)
        pokes = [(NAME, name.encode() + b'\0'), (LAST, (last or '').encode() + b'\0'),
                 (0x6d74, struct.pack('<HH', LAST, ds) if last else bytes(4))]
        # the program's table of the two places (widths, heights, where): made-up values
        table = [rng.randrange(1, 40) for _ in range(8)]
        pokes.append((0x14b7, struct.pack('<8H', *table)))
        res = m.call(pokes, (UNIT, SHOW - UNIT * 16), [NAME, ds, place, sx, sy, flags])
        if res is None:
            raise SystemExit('did not return')
        calls = []
        for c in m.calls:
            if c[0] == 'load':
                calls.append(['load', 'frame' if c[1] == 0x1646 else 'picture'])
            else:
                calls.append(c)
        out.append(dict(name=name, last=last, place=place, x=sx, y=sy, flags=flags, table=table, calls=calls))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'picture.json.gz'), 'w', mtime=0) as f:
        f.write(json.dumps(out, separators=(',', ':')).encode())
    print('vectors', len(out), 'unmodelled', sorted(m.unknown))

if __name__ == '__main__':
    main()

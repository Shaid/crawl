"""Pass 23: what is written of a map when it is left (`OV4+0x14992` with `R+0x7EDC`), on made-up state.
Stubbed: sprintf (formats the name), the file load (hands out a made-up placement file) and the file write (records
name and bytes).   rules25.py OUT.json.gz [--n N]"""
import base64, gzip, json, os, random, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
from emu import Emu
from rules7 import jt

def cstr(e, a):
    b = bytes(e.uc.mem_read(a, 40)); return b[:b.index(0)].decode('latin-1')

def main():
    out, n = sys.argv[1], int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 80
    e, rnd, cases = Emu(), random.Random(25), []
    FILE, EVENTS = 0x800000, 0x810000
    e.uc.mem_map(0x800000, 0x20000)
    state = {}
    def sprintf(e2, sp):
        dst, fmt, num = e2.r32(sp), e2.r32(sp + 4), e2.r32(sp + 8)
        e2.uc.mem_write(dst, (cstr(e2, fmt) % num).encode() + b'\0')
    def load(e2, sp):
        return FILE
    def write(e2, sp):
        name, ptr = cstr(e2, e2.r32(sp)), e2.r32(sp + 4)
        size = {'evt': state['len'], 'dat': 0x340, 'bin': len(state['bin'])}[name[-3:]]
        state['written'].append([name, base64.b64encode(bytes(e2.uc.mem_read(ptr, size))).decode()])
    for d, name, fn in ((-0x7c98, 'sprintf', sprintf), (-0x7f6e, 'load', load), (-0x7f8c, 'write', write), (-0x7ec6, 'free', None)):
        e.stub(jt(e, d), name, fn=fn, nargs=0, quiet=True)
    for i in range(n):
        e.reset()
        nm = rnd.choice((0, 1, 3, rnd.randrange(0, 40)))
        no = rnd.choice((0, 1, rnd.randrange(0, 20)))
        ids = [rnd.choice((0xff, rnd.randrange(1, 100))) for _ in range(4)]
        if i % 3 == 0: ids = [rnd.randrange(1, 100)] + [0xff] * 3
        mapn, length = rnd.randrange(1, 100), rnd.randrange(0, 600)
        loaded, live = rnd.random() < .9, rnd.random() < .93
        state.update(len=length, written=[])
        state['bin'] = bytes(rnd.randrange(256) for _ in range(rnd.choice((0, 7)) + 3 * nm + 6 + 3 * no + 1))
        if rnd.random() < .1: state['bin'] = state['bin'][:rnd.randrange(1, len(state['bin']) + 1)]
        # the program writes past a short file into the buffer's tail: only the file's own length is kept
        e.uc.mem_write(FILE, state['bin'] + bytes(0x1000))
        pokes = []
        def poke(disp, b):
            e.uc.mem_write(e.g(disp), b); pokes.append([disp, base64.b64encode(b).decode()])
        rb = lambda k: bytes(rnd.randrange(256) for _ in range(k))
        poke(0x1f72, bytes([nm])); poke(0x3344, bytes([no])); poke(0xdb8, bytes([mapn])); poke(-0x3398, bytes([1 if live else 0]))
        poke(-0x3f2f, bytes(ids)); poke(-0xde, rb(4 * 0x340)); poke(0xf42, rb(2 * nm + 2)); poke(0xdee, rb(2 * nm + 2))
        poke(-0x1042, rb(12 * no + 12)); poke(0x334c, struct.pack('>H', length))
        events = rb(length)
        e.uc.mem_write(EVENTS, events + bytes(16))
        e.w32(e.g(0xcb6), EVENTS if loaded else 0)
        e.call(e.ov(4, 0x14992), ())
        cases.append({'pokes': pokes, 'events': base64.b64encode(events).decode(), 'loaded': loaded, 'bin': base64.b64encode(state['bin']).decode(), 'written': state['written']})
    with gzip.GzipFile(out, 'w', mtime=0) as f: f.write(json.dumps(cases, separators=(',', ':')).encode())
    print('keep', len(cases), 'writes', sum(len(c['written']) for c in cases), 'with none', sum(not c['written'] for c in cases))

if __name__ == '__main__': main()

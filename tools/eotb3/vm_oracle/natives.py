"""Second set of native comparisons: grid steps, spell lists, the field frame and the two particle effects, run in
the user's INTERP.EXE on made-up arguments (gfx.py's machine). The particle effects are not ported: what is compared
is that the page is the same after them as before.
usage: python3 natives.py [out.json.gz]"""
import base64, gzip, json, random, struct, sys
from pathlib import Path
from unicorn import UcError, UC_HOOK_MEM_WRITE
from unicorn.x86_const import UC_X86_REG_EIP
import gfx

gfx.NATIVE_TABLE.update({
    'step_X': 0x17890, 'step_Y': 0x17930, 'step_FDIR': 0x179d0, 'step_square_X': 0x17a10, 'step_square_Y': 0x17a50,
    'step_region': 0x17ab0, 'distance': 0x17ad0, 'seek_direction': 0x17b20, 'spell_request': 0x17b80,
    'string_len': 0x12870, 'string_compare': 0x12890, 'strval': 0x128a0,
    'spell_list': 0x17bf0, 'magic_field': 0x17ca0, 'do_dots': 0x17ef0, 'do_ice': 0x18410,
})


def i32(v):
    return v - (1 << 32) if v >= 1 << 31 else v


def main():
    rng = random.Random(3)
    m = gfx.Gfx()
    pure, fields, effects, failed = [], [], [], []

    def run(name, args, raw=None):
        m.reset({})
        return m.call(name, args)

    r = rng.randrange
    for _ in range(300):
        for name, args in (('distance', [r(32), r(32), r(32), r(32)]), ('seek_direction', [r(32), r(32), r(32), r(32)]),
                           ('step_X', [r(32), r(4), r(10), r(5)]), ('step_Y', [r(32), r(4), r(10), r(5)]),
                           ('step_FDIR', [r(4), r(5)]), ('step_square_X', [r(32), r(4), r(5)]),
                           ('step_square_Y', [r(32), r(4), r(5)]), ('step_region', [r(8), r(5)])):
            v = i32(run(name, args))
            if name in ('seek_direction', 'distance', 'step_region', 'step_FDIR'):
                v = v if v == -1 else v & 0xff
            pure.append([name, args, v])
    # spell arrays: the second block of spells starts 0x6e bytes in, the first 10
    for _ in range(200):
        a = bytearray(rng.choice([0, 0, 0, 1, 2, 3, 0xff]) for _ in range(220))
        b = bytearray(a) if rng.random() < 0.6 else bytearray(rng.choice([0, 1, 2, 0xff]) for _ in range(220))
        if rng.random() < 0.5:
            b[r(10, 220)] = r(4)
        flag, n = r(2), r(0, 90)
        v = run('spell_request', [bytes(a), bytes(b), flag, n])
        pure.append(['spell_request', [base64.b64encode(a).decode(), base64.b64encode(b).decode(), flag, n], v])
    for _ in range(200):
        a = bytearray(rng.choice([0, 0, 0, 1, 2, 3, 0xff]) for _ in range(220))
        flag, level, most = r(2), r(1, 10), r(1, 24)
        m.reset({})
        out = m.alloc(bytes(64))
        v = m.call('spell_list', [bytes(a), flag, level, out, most])
        pure.append(['spell_list', [base64.b64encode(a).decode(), flag, level, most], v,
                     list(m.uc.mem_read(out, 32))])
    letters = b'abAB zZ019-+x_[^@.'
    word = lambda: bytes(rng.choice(letters) for _ in range(r(0, 7)))
    number = lambda: rng.choice([b'', b' ', b'  ']) + rng.choice([b'', b'-', b'+']) + rng.choice([b'', b'', b'0x', b'0b', b"'"]) + bytes(rng.choice(b'0123456789') for _ in range(r(0, 6))) + rng.choice([b'', b'a', b' 4', b'F', b'g'])
    for _ in range(300):
        a = word()
        b = a.swapcase() if rng.random() < 0.3 else word()
        pure.append(['string_compare', [base64.b64encode(a + b'\0').decode(), base64.b64encode(b + b'\0').decode()], i32(run('string_compare', [a, b]))])
        pure.append(['string_len', [base64.b64encode(a + b'\0').decode()], run('string_len', [a])])
        n = number()
        pure.append(['strval', [base64.b64encode(n + b'\0').decode()], i32(run('strval', [n]))])
    for _ in range(60):
        args = [r(6), r(2), r(2), rng.choice([-1, 0, 1, 2, 3])]
        m.reset({})
        m.call('magic_field', args)
        fields.append([args, __import__('hashlib').sha1(m.window(0) + m.window(1)).hexdigest()[:12]])
    for k in range(40):
        name = ('do_dots', 'do_ice')[k % 2]
        m.reset({})
        noise = bytes(r(256) for _ in range(64000))
        screen = m.u32(gfx.WINDOWS)
        m.w32(0x30f18, 1)                      # rnd: already seeded (else it reads the BIOS tick)
        m.uc.mem_write(screen, noise)
        colors = bytes(r(1, 255) for _ in range(16))
        if name == 'do_dots':
            args = [0, 0, r(40, 280), r(30, 170), r(1, 3), r(8, 64), r(1, 60), r(4, 40), r(0, 3), colors]
        else:
            args = [0, 0, r(1, 60), r(1, 8), r(1, 8), r(1, 8), colors]
        wrote = []                              # the control: the effect did draw on the page meanwhile
        hook = m.uc.hook_add(UC_HOOK_MEM_WRITE, lambda *a: wrote.append(1), None, screen, screen + 63999)
        try:
            m.call(name, args)
        except (UcError, RuntimeError) as e:
            failed.append((name, args[:-1], str(e), hex(m.uc.reg_read(UC_X86_REG_EIP))))
            continue
        finally:
            m.uc.hook_del(hook)
        after = m.window(0)
        effects.append([name, sum(x != y for x, y in zip(noise, after)), len(wrote)])
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / 'vectors' / 'natives.json.gz'
    with gzip.GzipFile(out, 'wb', mtime=0) as f:
        f.write(json.dumps({'pure': pure, 'fields': fields}, separators=(',', ':')).encode())
    print(len(pure), 'calls,', len(fields), 'fields,', out.stat().st_size, 'bytes')
    for name in ('do_dots', 'do_ice'):
        d = [e for e in effects if e[0] == name]
        print(name, 'ran', len(d), 'pixels left changed', sum(e[1] for e in d), 'runs that drew', sum(e[2] > 0 for e in d), 'writes', sum(e[2] for e in d))
    print('failed', failed[:6], len(failed))


main()

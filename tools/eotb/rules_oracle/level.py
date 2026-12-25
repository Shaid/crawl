"""Run the original level load (65e5:0a7c) on the user's twelve levels, file reads served from the extracted data
(public/assets/eotb/dosvga/engine/levels.json), graphics routines patched out. Records only SHA-256 hashes of the
resulting tables -> vectors/level.json.gz."""
import base64, gzip, hashlib, json, os, struct
from unicorn.x86_const import *
import oracle
from oracle import Emu, X, DS, lin, w16, poke

HERE = os.path.dirname(os.path.abspath(__file__))
LEVELS = os.path.join(HERE, '..', '..', '..', 'public', 'assets', 'eotb', 'dosvga', 'engine', 'levels.json')
TEMP, VMPBUF, SCRIPT = 0x7000, 0x7800, 0x8000

def main():
    levels = [(base64.b64decode(l['inf']), base64.b64decode(l['maz'])) for l in json.load(open(LEVELS))['levels']]
    oracle.STUBS.clear()
    files = {}
    emu = Emu()
    uc = emu.uc
    # graphics, sound and heap routines: return at once
    patched = ['65e5:03a2', '65e5:004f', '65e5:07a5', '182c:0ae8', '182c:051b', '277d:0070', '2b82:0009', '1000:71ee', '2c0e:03bb']
    base = DS * 16
    for i in range(3):   # the monster shape loaders, a table of far pointers at DS:6a80
        o, s = struct.unpack_from('<HH', emu.ds0, 0x6a80 + 4 * i)
        patched.append('%04x:%04x' % X.resolve(s, o))
    for a in patched:
        uc.mem_write(lin(a), b'\xcb')
    uc.mem_write(0x500, b'\xcb')   # target for the graphics method called through DS:8086

    def serve(name, args):
        inf, maz = files['level']
        if name == 'open':
            raw = bytes(uc.mem_read(args[1] * 16 + args[0], 32)).split(b'\0')[0].decode('latin1').lower()
            data = maz if raw.endswith('.maz') else (struct.pack('<H', len(inf)) + inf if raw.endswith('.inf') else bytes(0x2000))
            files['open'] = [data, 0]
            return 5
        if name == 'read':
            data, pos = files['open']
            n = args[3] | (args[4] << 16)
            uc.mem_write(args[2] * 16 + args[1], data[pos:pos + n])
            files['open'][1] = pos + n
            return n
        uc.mem_write(args[3] * 16 + args[2], inf)   # 'unpack': the level script is already unpacked
        return 0

    handlers = {'2c0e:00db': ('open', 3), '2c0e:0400': ('read', 5), '2b82:00c7': ('unpack', 4)}
    for a, (name, n) in handlers.items():
        emu.stubs[lin(a)] = (name, n)
    plain_code = emu._code
    from unicorn import UC_HOOK_CODE

    def hook(u, addr, size, ud):
        s = emu.stubs.get(addr)
        if s:
            sp = (u.reg_read(UC_X86_REG_SS) << 4) + u.reg_read(UC_X86_REG_SP)
            emu.rets = [serve(s[0], [emu.rw(sp + 4 + 2 * i) for i in range(s[1])]) & 0xffff]
        plain_code(u, addr, size, ud)
    # replace the hook installed by Emu (stubs are looked up in emu.stubs, so wrapping the method is enough)
    emu.uc.hook_del(emu.code_hook)
    emu.code_hook = uc.hook_add(UC_HOOK_CODE, hook)

    out = []
    for level, (inf, maz) in enumerate(levels, 1):
        files['level'] = (inf, maz)
        seed = 0x1234 + level
        pokes = [w16(0x8784, seed), w16(0x8786, 0), w16(0x8492, 0), w16(0x8494, 0),
                 w16(0xdf4e, 0), w16(0xdf50, TEMP), w16(0xf43e, 0), w16(0xf440, VMPBUF),
                 w16(0x8dca, 0), w16(0x8dcc, SCRIPT), w16(0x8086, 0), w16(0x8088, 0x50)]
        emu.run('65e5:0a7c', [level], pokes)
        d = bytes(uc.mem_read(base, 0x10000))
        out.append(dict(level=level, seed=seed, **hashes(d)))
    with gzip.GzipFile(os.path.join(HERE, 'vectors', 'level.json.gz'), 'wb', mtime=0) as f:
        f.write(json.dumps(out).encode())
    print('level', len(out), 'vectors')

def hashes(d):
    h = lambda b: hashlib.sha256(b).hexdigest()
    shape = bytes(1 if v else 0 for v in d[0x18bf:0x18bf + 70])
    return dict(blocks=h(d[0xb894:0xb894 + 0x2400]), walls=h(d[0x1879:0x1879 + 70] + d[0x1905:0x1905 + 70] + d[0x194b:0x194b + 70] + shape),
                monsters=h(d[0x8a82:0x8a82 + 0x348]), vars=h(d[0xf51b:0xf51c] + d[0xf510:0xf516] + d[0xfb32:0xfb34] + d[0xf540:0xf542] + d[0x8784:0x8788]))

if __name__ == '__main__':
    main()

"""Elvira, Elvira II, Waxworks: the program's own picture-script interpreter and drawing under Unicorn,
compared by pixels and colours with horrorsoft-picture-script.ts.

  python picture.py GAME FOLDER PART PARTS [made-up] [control]

FOLDER comes from pictures.ts, the made-up scripts in it from made-up-pictures.ts. Prints counts only.
"""
import hashlib
import json
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hunk import BASE, image  # noqa: E402
from unicorn import UC_ARCH_M68K, UC_MODE_BIG_ENDIAN, Uc, UcError  # noqa: E402
from unicorn.m68k_const import (UC_CPU_M68K_M68000, UC_M68K_REG_A7, UC_M68K_REG_D0, UC_M68K_REG_D1,  # noqa: E402
                                UC_M68K_REG_PC, UC_M68K_REG_SR)

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..')
# stubs: command number -> operand words, for commands that reach the Amiga's libraries or its sound.
GAMES = {
    'elvira': dict(draw=0x11C8EC, which=0x11F52F, timers=0x11F900, tick=0x11D170, table=0x11F7A8, zones=0x121786, screens=(0x10F950, 0x10F954), backdrop=0x12171A,
                   colours=(0x11F538,), windows=0x11F64E, variables=0x105680, base=0x106CAC, me=0x105A84,
                   slots=0x105400, stride=18, rows=True, stubs={29: 4, 30: 0}),
    'elvira2': dict(draw=0x11B5D2, which=0x11E9CF, timers=0x11EDFC, tick=0x11BE2E, table=0x11EC86, zones=0x120D08, screens=(0x10E250, 0x10E254), backdrop=0x120C76,
                    colours=(0x11E9DA, 0x11EA7A), windows=0x11EB08, variables=0x10552C, bits=0x10572A, base=0x106EB0,
                    me=0x105904, slots=0x105400, stride=18, stubs={28: 4, 29: 0, 51: 1, 52: 1, 53: 2, 55: 3}),
    'waxworks': dict(draw=0x11BE2C, which=0x11F2BB, timers=0x11F674, tick=0x11C602, table=0x11F4E6, zones=0x121588, screens=(0x10DA50, 0x10DA54), backdrop=0x1214EE,
                     colours=(0x11F2C2, 0x11F302), windows=0x11F390, variables=0x10552C, bits=0x10572A, base=0x106776,
                     me=0x1057AA, slots=0x105400, stride=16, stubs={28: 4, 29: 0, 51: 1, 52: 1, 53: 2, 55: 3, 62: 0}),
}
SCREEN, BACK, ITEMS, STUBS, ZONES = 0x20000, 0x40000, 0x60000, 0x80000, 0x200000
MADE_UP, STACK, RETURN = 0xE00000, 0xFF0000, 0xFF8000
UNSET = 0xEEEE
SPREAD = [int(''.join('%02x' % (b >> (7 - i) & 1) for i in range(8)), 16).to_bytes(8, 'big') for b in range(256)]


class Pictures:
    def __init__(self, game, folder, zones):
        a = self.a = GAMES[game]
        u = self.uc = Uc(UC_ARCH_M68K, UC_MODE_BIG_ENDIAN)
        u.ctl_set_cpu_model(UC_CPU_M68K_M68000)
        u.mem_map(0, 0x1000000)
        # The libraries' addresses are 0 here: every call into one lands on an rts.
        u.mem_map(0xFFFF0000, 0x10000)
        u.mem_write(0xFFFF0000, b'\x4e\x75' * 0x8000)
        u.mem_write(BASE, image(os.path.join(ROOT, 'data', game, 'amiga', 'data', 'runit')))
        self.put(a['screens'][0], SCREEN)
        self.put(a['screens'][1], SCREEN + 0x10000)
        self.put(a['backdrop'], BACK)
        self.put(a['base'], ITEMS)
        self.put(a['me'], ITEMS + a['stride'])
        # The timer that redraws the figures is started with the program; the drawing looks for it.
        u.mem_write(a['timers'], struct.pack('>HIIH', 1, a['tick'], 0, 0))
        at = STUBS
        for command, words in a['stubs'].items():
            u.mem_write(at, struct.pack('>HHH', 0x41E8, 2 * words, 0x4E75))  # lea n(a0),a0; rts
            self.put(a['table'] + 4 * command, at)
            at += 6
        at, places = ZONES, {}
        for zone, second in zones:
            for name in ('%d.1' % zone, '%d.2' % second):
                path = os.path.join(folder, name)
                if name not in places and os.path.exists(path):
                    data = open(path, 'rb').read()
                    u.mem_write(at, data)
                    places[name] = at
                    at += (len(data) + 3) & ~3
                    assert at < MADE_UP
            u.mem_write(a['zones'] + 12 * zone, struct.pack(
                '>3I', places.get('%d.1' % zone, 0), places.get('%d.2' % second, 0), 0))
        # Elvira and Elvira II look at address 0 for an empty slot; what is there is not theirs.
        self.put(10, UNSET, 2)
        self.clean = bytes(u.mem_read(BASE, 0x30000))
        self.places, self.firsts = places, {}

    def put(self, at, value, size=4):
        self.uc.mem_write(at, (value & ((1 << 8 * size) - 1)).to_bytes(size, 'big'))

    def run(self, job, spoil=False):
        u, a = self.uc, self.a
        u.mem_write(BASE, self.clean)
        # Scripts count in their own text: give each zone its first file back.
        zone = job['picture'] // 100
        name = '%d.1' % zone
        if 'first' in job:
            u.mem_write(MADE_UP, bytes.fromhex(job['first']))
            self.put(self.a['zones'] + 12 * zone, MADE_UP)
        elif name not in self.firsts:
            size = 0x40000
            self.firsts[name] = bytes(u.mem_read(self.places[name], size))
        else:
            u.mem_write(self.places[name], self.firsts[name])
        u.mem_write(SCREEN, bytes(0x20000))
        u.mem_write(BACK, bytes(0x10000))
        u.mem_write(ITEMS, bytes(0x10000))
        for at in a['colours']:
            u.mem_write(at, struct.pack('>H', UNSET) * 16)
        for n, v in job['vars']:
            self.put(a['variables'] + 2 * n, v, 2)
        words = {}
        for b in job['bits']:
            words[b >> 4] = words.get(b >> 4, 0) | 1 << (b & 15)
        for n, v in words.items():
            self.put(a['bits'] + 2 * n, v, 2)
        stride = a['stride']
        self.put(ITEMS + stride, job['room'] * stride, 2)
        for slot, item, parent, state in job['slots']:
            at = ITEMS + stride * item
            self.put(a['slots'] + 4 * slot, at)
            self.put(at, parent * stride, 2)
            self.put(at + 10, state, 2)
        if spoil:  # one window row lower
            self.put(a['windows'] + 4 * 8 + 2, 4, 2)
        sp = STACK - 4
        self.put(sp, RETURN)
        u.reg_write(UC_M68K_REG_SR, 0x2700)
        u.reg_write(UC_M68K_REG_A7, sp)
        u.reg_write(UC_M68K_REG_D0, job['picture'])
        u.reg_write(UC_M68K_REG_D1, 4)
        u.emu_start(a['draw'], RETURN, count=5_000_000 if 'first' in job else 60_000_000)
        if u.reg_read(UC_M68K_REG_PC) != RETURN:
            raise RuntimeError('did not come back')
        planes = u.mem_read(SCREEN + 0x10000 * (u.mem_read(a['which'], 1)[0] & 1), 40000)
        out = bytearray()
        for y in range(3, 130):
            row = 0
            for p in range(4 if a.get('rows') else 5):
                at = 160 * y + 40 * p if a.get('rows') else 8000 * p + 40 * y
                part = b''.join(SPREAD[b] for b in planes[at + 6:at + 34])
                row |= int.from_bytes(part, 'big') << p
            out += row.to_bytes(224, 'big')
        colours = [c for at in a['colours'] for c in struct.unpack('>16H', u.mem_read(at, 32))]
        return bytes(out), colours


def main():
    game, folder, part, parts = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    spoil = 'control' in sys.argv
    data = json.load(open(os.path.join(folder, 'made-up.json' if 'made-up' in sys.argv else 'jobs.json')))
    p = Pictures(game, folder, data['zones'])
    count = {}
    failed = []
    for job in data['jobs'][part::parts]:
        if job['picture'] // 100 not in dict(data['zones']):
            continue
        try:
            pixels, colours = p.run(job, spoil)
        except (UcError, RuntimeError) as e:
            key = 'stopped: ' + str(e)
        else:
            key = 'pixels equal' if hashlib.sha256(pixels).hexdigest() == job['sha'] else 'pixels different'
            same = all(c == UNSET or c & 0xFFF == own for c, own in zip(colours, job['palette']))
            key += ', colours equal' if same else ', colours different'
        kind = (job['from'], key)
        count[kind] = count.get(kind, 0) + 1
        if 'equal, colours equal' not in key:
            failed.append((job['picture'], job['from'], key[:18], job['unmodelled']))
    print(game, part, '/', parts, 'CONTROL' if spoil else '', {' '.join(k): v for k, v in sorted(count.items())})
    if not spoil:
        for f in failed[:40]:
            print('  ', *f)


if __name__ == '__main__':
    main()

"""The target picker of a fight: 0x192B2 (with 0x1911C, the computer's choice)
and the player's aiming cursor 0x1A3E8, on the made-up fights of oracle/ai.py
with made-up spell rows. Writes vectors/aim.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/aim.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import ai  # noqa: E402
from ai import FIELD, H, RECORDS, RSIZE, W, World  # noqa: E402
from gsf import SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/aim.json.gz'
OUTP, PHANTOM = SYN + 0x34000, SYN + 0x35000
IDS = [3, 0x4F, 0x53, 10, 20, 30, 40]


def main():
    w = World(player=True)
    g = w.g
    a4 = w.a4
    for at in (0x4E74E, 0x353C2, 0x357EC, 0x34B94, 0x419C2, 0x41C9C, 0x2BF02, 0x2BE1A, 0x29AFA, 0x2910E):
        if at not in g.stubs:
            g.stub_at(at, 'q')
    g.stub_at(0x35B6C, 'aimkey', 'q', ret=0x54)
    state = {}

    def aimed():
        _, caster, reach, _, single, allow, flag, out = g.calls.pop()
        a = state['script'].pop(0) if state['script'] else None
        state['asked'].append([reach, single, allow])
        g.w8(flag, int(a is not None))
        g.w(out, bytes(10))
        if a is not None:
            if a[2] >= 0:
                g.w32(out, RECORDS + a[2] * 0x200)
            g.w16(out + 4, a[0])
            g.w16(out + 6, a[1])
        return 0


    def prepare(v):
        """made-up spell rows and caster levels"""
        rnd = w.r
        rows = {}
        for i in IDS:
            row = bytearray(16)
            row[0], row[1], row[2], row[3] = rnd.randrange(3), rnd.randrange(1, 6), rnd.choice([0, 1, 2, 4, 9, 255]), rnd.choice([0, 0, 1, 2])
            row[6] = rnd.choice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15, 15, 0x13, 0x25, 0x40, 0])
            row[0xA] = rnd.choice([0, 7, 51, 52, 53, 31])
            row[0xE] = rnd.choice([0, 1, 1])
            g.w(a4(0x58DE) + 16 * i, bytes(row))
            rows[i] = row.hex()
        v['rows'] = rows
        for i, f in enumerate(v['f']):
            at = RECORDS + i * 0x200
            for off in (0x10D, 0x10E):
                g.w8(at + off, 0)
            for k in range(8):
                g.w8(at + 0x10A + k, rnd.choice([0, 1, 3, 5, 9]))
                g.w8(at + 0x112 + k, 0)
            g.w8(at + 0xE5, rnd.choice([0, 0, 1, 2, 3, 4, 7]))
            f['record'] = bytearray(g.r(at, RSIZE)).hex()
        g.w8(a4(0x9F2), 0)

    def square(v, caster):
        f = v['f'][caster]
        x, y = f['x'] + w.r.randrange(-6, 7), f['y'] + w.r.randrange(-4, 5)
        return max(0, min(W - 1, x)), max(0, min(H - 1, y))

    def fallen(v, caster):
        """some of the fighters lie on the ground: off the field, in the body list"""
        rnd, bodies = w.r, []
        m = bytearray.fromhex(v['map'])
        for i, f in enumerate(v['f']):
            if i == caster or rnd.random() > 0.25:
                continue
            pos = a4(0x25E4) + 6 * (i + 1)
            g.w8(pos + 5, 0)
            status = rnd.choice([0, 1, 4, 5, 6, 7, 8])
            g.w8(RECORDS + i * 0x200 + 0x19A, status)
            g.w8(RECORDS + i * 0x200 + 0x19B, 0)
            f['record'] = bytearray(g.r(RECORDS + i * 0x200, RSIZE)).hex()
            f['size'] = 0
            bodies.append([i, f['x'], f['y']])
            m[f['y'] * W + f['x']] = 0x1F
        g.w(FIELD + 9, bytes(m))
        v['map'] = m.hex()
        for k, (i, x, y) in enumerate(bodies):
            at = a4(0x242C) + 10 * (k + 1)
            g.w32(at, RECORDS + i * 0x200)
            g.w16(at + 4, x)
            g.w16(at + 6, y)
        g.w8(a4(0x2424), len(bodies))
        v['bodies'] = bodies
        # occupancy made up again
        g.call(0x41D6E, count=5_000_000)

    cursor, picker, skipped = [], [], 0
    for case in range(500):
        v = w.setup()
        prepare(v)
        caster, n = v['actor'], len(v['f'])
        fallen(v, caster)
        rnd = w.r
        if rnd.random() < 0.65:
            t = rnd.randrange(n)
            x, y = v['f'][t]['x'], v['f'][t]['y']
        else:
            x, y = square(v, caster)
        reach, single, allow = rnd.choice([1, 2, 3, 6, 12]), int(rnd.random() < 0.5), int(rnd.random() < 0.85)
        g.w32(a4(0x293C) + 4 * (n + 1), PHANTOM)
        g.w(a4(0x25E4) + 6 * (n + 1), bytes([0, x, 0, y, 0, 0]))
        g.w8(a4(0x2426), n + 1)
        g.w8(OUTP, 0)
        g.w(OUTP + 8, bytes(10))
        g.call(0x1A3E8, ('l', RECORDS + caster * 0x200), ('l', PHANTOM), ('b', reach), ('b', 0), ('b', single), ('b', allow),
               ('l', OUTP), ('l', OUTP + 8), count=20_000_000)
        done = g.r(OUTP, 1)[0]
        who = int.from_bytes(g.r(OUTP + 8, 4), 'big')
        g.w8(a4(0x2426), n)
        w.after(v)
        cursor.append({**v, 'at': [x, y], 'reach': reach, 'single': single, 'allow': allow,
                       'got': [g.r16(OUTP + 12), g.r16(OUTP + 14), w.who(who) if who else -1] if done else None})

    for case in range(900):
        quick = case % 2
        v = w.setup()
        prepare(v)
        caster, n = v['actor'], len(v['f'])
        fallen(v, caster)
        rnd = w.r
        ident = IDS[(case // 2) % len(IDS)]
        state.update(script=[], asked=[])
        if not quick:
            for _ in range(rnd.choice([0, 1, 1, 2, 3, 5, 8])):
                if rnd.random() < 0.15:
                    state['script'].append(None)
                elif rnd.random() < 0.15:
                    x, y = square(v, caster)
                    state['script'].append([x, y, -1])
                else:
                    t = rnd.randrange(n)
                    state['script'].append([v['f'][t]['x'], v['f'][t]['y'], t])
            # the game only hands back a fighter where one must be aimed at
            if (bytes.fromhex(v['rows'][ident])[6] & 0xF) < 8:
                state['script'] = [a for a in state['script'] if a is None or a[2] >= 0]
            if 'aim' not in real_hooks:
                real_hooks['aim'] = g.stub_at(0x1AA78, 'aim', 'lbbbbll', ret=aimed)
        elif 0x1AA78 in g.stubs:
            g.uc.hook_del(g.stubs.pop(0x1AA78))
            real_hooks.clear()
        script = [a for a in state['script']]
        g.w32(a4(0x2A1A), RECORDS + caster * 0x200)
        g.w8(a4(0x1A18), 0)
        g.w(a4(0x1A1A) + 4, bytes(4 * 12))
        g.w8(OUTP, 0)
        try:
            g.call(0x192B2, ('b', ident), ('b', quick), ('l', OUTP), count=40_000_000)
        except AssertionError:
            skipped += 1
            continue
        ok = g.r(OUTP, 1)[0]
        count = g.r(a4(0x1A18), 1)[0]
        targets = [w.who(g.r32(a4(0x1A1A) + 4 * (k + 1))) for k in range(count)]
        xy = [g.r(a4(0x1A1A), 1)[0], g.r(a4(0x1A19), 1)[0]]
        w.after(v)
        picker.append({**v, 'spell': ident, 'quick': quick, 'script': script, 'asked': state['asked'],
                       'got': {'ok': ok, 'targets': targets, 'at': xy}})
    OUT.write_bytes(gzip.compress(json.dumps({'cursor': cursor, 'picker': picker}, separators=(',', ':')).encode(), mtime=0))
    print(len(cursor), 'cursor,', len(picker), 'picks,', skipped, 'did not return;', OUT.stat().st_size, 'bytes')


real_hooks = {}

if __name__ == '__main__':
    main()

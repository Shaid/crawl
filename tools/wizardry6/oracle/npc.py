"""Wizardry 6 (Amiga) pass-17 oracle: the NPC meeting module LAB_1811 (CODE+0x41ac2, top-level state 0x12), run as the game's own code under
Unicorn with the footprint method of combat.py / entities2.py (every byte the routine read, every byte it wrote, the logged calls in order, the
generator after).

Makers:
  setup   the meeting's data set-up: LAB_1811's two writes and LAB_1A1F's first two, then LAB_1A13 (CODE+0x4788c: the scene list, the formation
          grid, ReadSection(5) of the NPC record into A4-8958, the NPC's word from A4-30142 into A4-8798) and LAB_1A0D (CODE+0x4778e: the
          stock roll from scenario section 7, then LAB_1982 / LAB_1985: the stock list and each item's cached name, kind, damage, price)
          (a trampoline at CODE+0x5e000 runs them in that order, as LAB_1811 -> LAB_1A1F does, without the picture and window calls between)
  loop    the meeting loop LAB_19EB (CODE+0x471cc) whole, with the option menu LAB_17BB, the member pick LAB_17D9 and the script processor
          LAB_1848 answered from a script, the actions (talk JT -32166, trade LAB_19C9, spell LAB_1975, use LAB_1972, steal LAB_19D5) and the
          presentation (LAB_17B4, LAB_17B9, LAB_19A0, LAB_1762, LAB_18A5, LAB_1776, windows, sound, LoadMessage) logged; the pool LAB_175E and
          the able test LAB_19E6 run for real
  menu    the meeting's screen: LAB_1A1F whole on the play screen (screen4.py's set-up) with the real window code, LAB_19EB, LAB_17BB and
          LAB_178E; the display's sha and the region table at every input wait (synthetic fonts / text, or --retail: hashes only)

ReadSection (CODE+0x9fc) is replaced by synthetic records stored in the vector (sections 5, 7 and 1), written into the destination as the game's
read would (the bytes count as written by the routine). The stackable-kind table A4-31716 (initialised DATA) is overwritten with synthetic
bytes stored in the vector. No retail byte is in a vector.

Usage: npc.py <setup|loop|menu> OUT.json [--n N] [--seed S] [--retail (menu only)]
"""
import json, os, struct, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(__file__))
import combat as C
from combat import Combat, RNG_ADDR, CODE_BASE   # noqa: E402
from emu import Emu, install_cfunc, REPO               # noqa: E402
from combat3 import pack                           # noqa: E402
from combat4 import c_off, argv                    # noqa: E402
from combat6 import Scripted, rbytes               # noqa: E402

REC = -17922
TRAMP = 0x5e000
STACK_TABLE = -31716
SEC_SIZE = {1: 74, 5: 142, 7: 40}


def setup():
    c = Combat()
    c.call = lambda off, args=(), **kw: Emu.call(c, off, args, max_insn=8_000_000)
    c.sections = {}

    def read_section(e, ap):
        cat, buf, idx = c.r16(ap), c.r32(ap + 2), c.r16(ap + 6)
        data = c.sections.get((cat, idx))
        if data is None:
            raise RuntimeError(f'ReadSection({cat}, {idx}) not in the vector')
        if c.tracking:
            c.effects.append(['read', struct.pack('>HH', cat, idx).hex()])
            for a in range(buf, buf + len(data)):     # the stack is not tracked (as the memory hooks)
                if (C.DATA_BASE <= a < 0x1E0000 or C.HEAP_BASE <= a < C.HEAP_END) and a not in c.written: c.written[a] = c.r8(a)
        c.uc.mem_write(buf, bytes(data))
        return 0
    install_cfunc(c, 0x9fc, read_section)
    return c


def stub_loop(c):
    """LAB_19EB's callees: logged stubs, scripted returns"""
    for nm, lg in (('LAB_17BB', 6), ('LAB_17D9', 4), ('LAB_1848', 4), ('LAB_17B4', 4), ('LAB_17B9', 4), ('LAB_19A0', 2), ('LAB_1762', 0),
                   ('LAB_18A5', 10), ('LAB_1776', 2), ('LAB_19C9', 2), ('LAB_1975', 6), ('LAB_1972', 6), ('LAB_19D5', 2)):
        c._stub(c_off(nm), nm, log=lg)
    for d, lg in ((-32748, 16), (-32742, 6), (-32442, 10), (-32466, 0), (-32634, 2), (-32676, 2), (-32166, 2)):
        c._stub(c.jt[d], 'jt%d' % d, log=lg)


def stub_setup(c):
    c._stub(c.jt[-32676], 'jt-32676', log=2)


def tramp(c):
    lab = lambda n: CODE_BASE + c_off(n)
    code = bytes.fromhex('397cffffd69c' '396cc502dd90' '42ace13c' '397c0004dda0')
    code += b'\x4e\xb9' + struct.pack('>I', lab('LAB_1A13')) + b'\x4e\xb9' + struct.pack('>I', lab('LAB_1A0D')) + b'\x4e\x75'
    c.uc.mem_write(CODE_BASE + TRAMP, code)


def party(c, rng, n, npc):
    """party records: the bytes the meeting reads get structured values, the rest small random bytes"""
    A4 = c.A4
    writes = [(A4 - 15306, struct.pack('>h', n))]
    for i in range(6):
        rec = bytearray(rbytes(rng, 0x1b0, 40))
        rec[417] = rng.choice([0, 0, 0, 0, 1, 3])
        rec[292] = rng.choice([0, 0, 0, 0, 2]); rec[293] = rng.choice([0, 0, 0, 0, 1])
        rec[306] = rng.choice([0, 0, 0, 5, 20, rng.randrange(256)])
        for k in range(32):
            rec[360 + k] = rng.choice([0, 0, 1, 5, 11, 30, 100, 127, 0xff, 0xf6, 0x9c, 0x80]) if k == npc or rng.random() < .3 else rng.randrange(256)
        rec[20:24] = struct.pack('>I', rng.choice([0, 0, rng.randrange(1, 5000), rng.randrange(1 << 32)]))
        writes.append((A4 + REC + i * 0x1b0, bytes(rec)))
    return writes


def item_rec(rng):
    r = bytearray(rbytes(rng, 74))
    n = rng.randrange(0, 16)                       # a name of up to 15 characters, NUL-terminated (LAB_1985 copies it with strcpy)
    r[0:n] = bytes(rng.randrange(0x20, 0x5b) for _ in range(n)); r[n] = 0
    r[60] = rng.choice([0, 1, 2, 3, 5, 7, 9, 12, rng.randrange(256)])
    r[16:20] = struct.pack('>I', rng.choice([0, 1, 10, 250, 1000, 25000, rng.randrange(1 << 20), rng.randrange(1 << 32)]))
    r[20:22] = struct.pack('>h', rng.choice([0, 1, 5, -3, rng.randrange(-200, 2000)]))
    return bytes(r)


def make_setup(n, seed):
    rng = pyrandom.Random(seed); c = setup(); stub_setup(c); tramp(c); out = []
    A4 = c.A4
    while len(out) < n:
        npc = rng.randrange(32)
        stock = rng.choice([0, 0, rng.randrange(1, 200), rng.randrange(1, 200), rng.randrange(1, 256)])
        rec5 = bytearray(rbytes(rng, 142))
        rec5[139] = stock
        rec5[114:116] = struct.pack('>h', rng.choice([100, 120, 150, 200, 0, -50, rng.randrange(-32768, 32768)]))
        rec7 = bytearray(40)
        for k in range(6):
            kind = rng.choice([0, 2, 2, 2, 1, 4, rng.randrange(256)])
            ident = rng.choice([0, rng.randrange(1, 480), rng.randrange(-5, 5) & 0xffff, rng.randrange(1 << 16)])
            cnt = rng.choice([0, 1, 2, 5, 12, 40, rng.randrange(-3, 3) & 0xffff])
            rec7[6 * k:6 * k + 6] = struct.pack('>HHBB', ident, cnt, kind, rng.choice([0, 30, 60, 100, 101, 255, rng.randrange(256)]))
        rec7[36:40] = rbytes(rng, 4)
        c.sections = {(5, npc): bytes(rec5)}
        if stock: c.sections[(7, stock)] = bytes(rec7)
        # every item id the roll can pick (consecutive ids from each kind-2 entry)
        items = {}
        for k in range(6):
            ident, cnt, kind, _ = struct.unpack_from('>HHBB', rec7, 6 * k)
            if kind == 2 and (ident & 0x8000) == 0 and ident > 0:
                for j in range(min(cnt if cnt < 0x8000 else 0, 30)):
                    items[(ident + j) & 0xffff] = item_rec(rng)
        # stale stock entries from an earlier meeting (LAB_1982 reads all 30 words)
        old = [rng.choice([0, 0, rng.randrange(1, 480), rng.randrange(1 << 16)]) for _ in range(30)]
        for k, ident in enumerate(old):
            if ident and ident < 0x8000: items.setdefault(ident, item_rec(rng))
        for ident, data in items.items(): c.sections[(1, ident)] = data
        table = bytes(rng.choice([0, 0, 0, 1, 1, 2]) for _ in range(256))
        writes = [(A4 - 15102, struct.pack('>h', npc)), (A4 - 30142, rbytes(rng, 64)), (A4 - 8796, b''.join(struct.pack('>H', x) for x in old)),
                  (A4 + STACK_TABLE, table), (A4 - 8819, bytes([0]))]
        c.apply(writes)
        seed3 = [rng.randrange(1, 30000) for _ in range(3)]
        c.apply([(RNG_ADDR, bytes(6))])
        try:
            res = c.run_call(TRAMP, [], seed3)
        except RuntimeError as e:
            print('skip', str(e)[-100:], file=sys.stderr); continue
        allocs = [c.r32(A4 - 15238 + 4 * k) for k in range(12)]
        v = pack(c, res, {'seed': seed3, 'npc': npc, 'allocs': allocs, 'sections': {f'{k[0]}:{k[1]}': d.hex() for k, d in c.sections.items()}, 'stackTable': table.hex()})
        out.append(v)
    return out


def make_loop(n, seed):
    rng = pyrandom.Random(seed); c = setup(); stub_loop(c); out = []
    A4 = c.A4
    while len(out) < n:
        np_ = rng.randrange(1, 7)
        npc = rng.randrange(32)
        writes = party(c, rng, np_, npc)
        rec5 = bytearray(rbytes(rng, 142))
        for k in range(8):
            rec5[126 + k] = rng.choice([0, 0, 0, 1, rng.randrange(1, 13)]) if rng.random() < .5 else 0
        rec5[106:108] = struct.pack('>h', rng.choice([0, 0, -1, rng.randrange(1, 20000)]))
        writes += [(A4 - 8958, bytes(rec5)), (A4 - 8816, struct.pack('>h', npc)),
                   (A4 - 8814, struct.pack('>h', rng.choice([0, 0, 3, 14, -1]))), (A4 - 8808, struct.pack('>h', rng.choice([0, 0, 1, -1, 50, -200]))),
                   (A4 - 18610, struct.pack('>h', 5)), (A4 - 18608, struct.pack('>h', 5)), (A4 - 8806, struct.pack('>h', 7)), (A4 - 8804, struct.pack('>h', 9))]
        c.apply(writes)
        # the script: options until a fight or leave; picks; script returns (a 1 ends the meeting)
        k = rng.randrange(0, 7)
        menu = [rng.choice([0, 1, 2, 3, 4, 5, 5, -1, 8, 0, 1]) for _ in range(k)] + [rng.choice([6, 7, 7])]
        picks = [rng.choice([0, 1, 2, np_ - 1, -1, 5, 7]) for _ in range(12)]
        scripts = [rng.choice([0, 0, 0, 0, 2, 1]) for _ in range(40)]
        w = lambda L: [x & 0xffff for x in L]
        c.retvals = Scripted({'LAB_17BB': w(menu), 'LAB_17D9': w(picks), 'LAB_1848': w(scripts)})
        seed3 = [rng.randrange(1, 30000) for _ in range(3)]
        c.apply([(RNG_ADDR, bytes(6))])
        try:
            res = c.run_call(c_off('LAB_19EB'), [], seed3)
        except RuntimeError as e:
            print('skip', str(e)[-100:], file=sys.stderr); continue
        v = pack(c, res, {'seed': seed3, 'npc': npc, 'menu': menu, 'picks': picks, 'scripts': scripts})
        out.append(v)
    return out


# ---------------------------------------------------------------------------------------------------------------------------------
# menu: the meeting's screen. The play screen as screen4.py builds it, then LAB_1A1F (CODE+0x47a4a) whole on Bane's own window code, with
# its set-up (LAB_1A13, LAB_194A, LAB_1A0D, JT -32178) and end (LAB_1A1A) as no-ops (the vector puts the NPC record and the key string in
# memory), LAB_19EB, LAB_17BB, LAB_178E, LAB_1762 / LAB_1761 / LAB_1763, LAB_19E6, LAB_175E real; the idle frame LAB_1769 a no-op (a click
# in keyboard mode is dropped there, as screen4.py's frame), the member pick LAB_17D9 and the script processor LAB_1848 answered by the
# agent, the other actions and presentation (LAB_17B4, LAB_18A5, LAB_1776, LAB_19A0, LAB_19C9, LAB_1975, LAB_1972, LAB_19D5, the talk
# unit) no-ops. Recorded at every input wait: the display's sha and the region table; at the end the display, the state words, the party's
# attitude bytes and gold, the generator.
MENU_TEXT = [0x5e6, 0xdaf] + list(range(0x5fa, 0x602))


def menu_run(v, files, agent):
    from screen4 import Emu4, setup4, Abort, sha
    from screen import FLUSH
    e = setup4(v, files, emu=lambda f, msgs: Emu4(f, msgs, picks=False))
    e.call(FLUSH)
    for nm in ('LAB_1A13', 'LAB_194A', 'LAB_1A0D', 'LAB_1B2C', 'LAB_1A1A', 'LAB_17B4', 'LAB_18A5', 'LAB_1776', 'LAB_19A0', 'LAB_19C9',
               'LAB_1975', 'LAB_1972', 'LAB_19D5', 'LAB_1B35'):
        install_cfunc(e, c_off(nm), lambda e_, ap: 0)
    install_cfunc(e, c_off('LAB_1769'), e._frame)

    def pick(e_, ap):
        val = agent(e, {'pick': e.r16(ap)})
        e.events.append({'p': val})
        return val & 0xffff

    def script(e_, ap):
        val = agent(e, {'script': e.r16(ap + 2)})
        e.events.append({'s': val})
        return val & 0xffff
    install_cfunc(e, c_off('LAB_17D9'), pick)
    install_cfunc(e, c_off('LAB_1848'), script)
    rec = bytes.fromhex(v['record'])
    e.uc.mem_write(e.a4(-8958), rec)
    e.w16(e.a4(-8816), v['npc']); e.w16(e.a4(-8808), v['bonus'] & 0xffff); e.w16(e.a4(-8814), 0)
    km = v['keys'] if v.get('keys') is not None else [ord(ch) for ch in v['msgs'].get(str(0x5dc), '')]
    e.uc.mem_write(e.a4(-7886), bytes(km) + b'\0')
    e.w16(e.a4(-10596), 0xffff); e.w16(e.a4(-15132), 0xfffe)
    e.w16(e.a4(-18598), v['mouse']); e.mouse = v['mouse']
    e.w16(e.a4(-18610), 5); e.w16(e.a4(-18608), 5)
    e.set_rng(v['rng'])
    e.agent = agent
    e.log = []
    try:
        e.call(c_off('LAB_1A1F'), [], max_insn=400_000_000)
    except RuntimeError:
        if e.abort: raise Abort(e.abort)
        raise
    if e.abort: raise Abort(e.abort)
    n = len(v['party'])
    P = lambda i: e.a4(-17922) + i * 0x1b0
    return {'events': e.events, 'waits': e.waits, 'final': sha(e.picture()), 'rng_out': e.rng(),
            'state': [e.r16(e.a4(d)) for d in (-18610, -18608, -8806, -15102)],
            'att': [e.r8(P(i) + 360 + v['npc']) for i in range(n)], 'gold': [e.r32(P(i) + 20) for i in range(n)]}


def make_menu_agent(r, keys):
    seq = []

    def agent(e, w):
        if 'pick' in w:
            np_ = e.r16(e.a4(-15306))
            return r.choice([-1, 0, 0, r.randrange(np_), np_ - 1, np_])
        if 'script' in w:
            return 1 if r.random() < 0.03 else 0
        n = len(e.events)
        late = n > 25
        regs = w['regions']
        if late:
            if e.mouse and regs and r.random() < 0.9:
                k = r.choice([6, 7, 7]) if len(regs) > 7 else len(regs) - 1
                x0, y0, x1, y1 = regs[k]
                return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}
            if not seq: seq.extend([3, 3, 4, 4, 5])
            return {'k': keys[seq.pop(0)]}
        if e.mouse and regs and r.random() < 0.5:
            k = r.randrange(len(regs))
            x0, y0, x1, y1 = regs[k]
            return {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}
        if r.random() < 0.06:
            return {'c': [r.randrange(0, 320), r.randrange(0, 200)]}
        x = r.random()
        if x < 0.05: return {'k': r.choice([0x20, 0x41, 0x7f, 0x30])}
        if x < 0.1: return {'k': keys[0]}
        if x < 0.35: return {'k': keys[5]}
        return {'k': keys[r.randrange(1, 5)]}
    return agent


def menu_vector(r, retail):
    from screen import make_vector
    from screen4 import synth_text
    v = make_vector(r, retail)
    v['explore'] = True
    npc = r.randrange(32)
    for m in v['party']:
        f = {417: r.choice([0, 0, 0, 0, 1, 3]), 292: r.choice([0] * 8 + [1]), 293: r.choice([0] * 8 + [2]),
             306: r.choice([0, 0, 5, r.randrange(256)]), 360 + npc: r.choice([0, 0, 1, 11, 50, 0xff, 0xf6, 0x9c, r.randrange(256)])}
        for k, b in enumerate(struct.pack('>I', r.choice([0, r.randrange(1, 5000), r.randrange(1 << 32)]))): f[20 + k] = b
        m['menu'] = {str(k): x for k, x in f.items()}
        m['cond'] = f[417]; m['c292'] = f[292]; m['c293'] = f[293]
    rec = bytearray(rbytes(r, 142))
    name = synth_text(r, 15)
    rec[0:16] = name.encode('latin1').ljust(16, b'\0')[:16]
    rec[126:134] = bytes(r.choice([0, 0, 0, r.randrange(1, 13)]) if r.random() < 0.3 else 0 for _ in range(8))
    v['record'] = bytes(rec).hex()
    v['npc'] = npc
    v['bonus'] = r.choice([0, 0, 1, -1, 30])
    v['mouse'] = r.choice([0, 1, 1])
    v['rng'] = [r.randrange(1, 30000) for _ in range(3)]
    if not retail:
        v['keys'] = r.sample(range(1, 0x20), 6)
        v['msgs'].update({str(i): synth_text(r, 13) for i in MENU_TEXT})
        v['msgs'][str(0xdaf)] = synth_text(r, 17)
    return v


def make_menu(n, seed, retail=False):
    from screen import synth_files, retail_files
    from screen4 import Abort
    import base64
    r = pyrandom.Random(seed)
    files = retail_files() if retail else synth_files(r)
    msgs_all = {}
    if retail:
        p = os.path.join(REPO, 'public', 'assets', 'wizardry6', 'amiga', 'data', 'messages-full.json')
        msgs_all = json.load(open(p))['messages']
    V = []
    while len(V) < n:
        v = menu_vector(r, retail)
        if retail:
            v['msgs'] = {str(i): msgs_all.get(str(i), '') for i in [0x514, 0x515, 0x516, 0x517, 0x5dc] + MENU_TEXT}
            keys = [ord(ch) for ch in v['msgs'][str(0x5dc)]]
        else:
            keys = v['keys']
        try:
            res = menu_run(v, files, make_menu_agent(pyrandom.Random(r.getrandbits(32)), keys))
        except Abort as ex:
            print('abort', ex, file=sys.stderr); continue
        out = dict(v, **res)
        if retail: del out['msgs']
        V.append(out)
    head = {'retail': retail}
    if not retail: head['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    return dict(head, vectors=V)


MAKERS = {'setup': make_setup, 'loop': make_loop}

if __name__ == '__main__':
    kind, outp = sys.argv[1], sys.argv[2]
    if kind == 'menu':
        out = make_menu(argv('--n', 40), argv('--seed', 1), '--retail' in sys.argv)
        print(len(out['vectors']), 'vectors')
    else:
        out = MAKERS[kind](argv('--n', 150), argv('--seed', 1))
        print(len(out), 'vectors')
    json.dump(out, open(outp, 'w'), separators=(',', ':'))

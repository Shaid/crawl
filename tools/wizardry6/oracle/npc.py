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
from emu import Emu, install_cfunc, REPO
from unicorn import UC_HOOK_CODE               # noqa: E402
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
PICK_TEXT = [0x5e8, 0x5dd, 0x5ea, 0x5eb, 0x5ef, 0x5e7, 0x7eb, 0x7ec]     # LAB_17D9's prompts and its cancel entry (pass 18)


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
    if not v.get('pickReal'): install_cfunc(e, c_off('LAB_17D9'), pick)     # pass 18 (--pick): LAB_17D9 runs as the game's code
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


def make_menu(n, seed, retail=False, pick_real=False):
    from screen import synth_files, retail_files
    from screen4 import Abort, synth_text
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
        extra = PICK_TEXT if pick_real else []
        if pick_real:
            v['pickReal'] = True
            if not retail: v['msgs'].update({str(i): synth_text(r, 9) for i in PICK_TEXT})
        if retail:
            v['msgs'] = {str(i): msgs_all.get(str(i), '') for i in [0x514, 0x515, 0x516, 0x517, 0x5dc] + MENU_TEXT + extra}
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


# ---------------------------------------------------------------------------------------------------------------------------------
# script: the script processor LAB_1848 (CODE+0x421ba) and the event triggers LAB_18A5 (CODE+0x4343c), pass 18. The routine runs whole with
# every logic callee for real (LAB_1812 give, LAB_1827 find, LAB_17FE remove, LAB_180D use one, LAB_180F, LAB_17F5, LAB_175E pool,
# LAB_19E6 able, LAB_1835 the closing text and its switch, the recursion; JT -32496 / -32490 bits, -32388 the region resolver, -32064 the
# long multiply, -32142 strlen, Random) and the presentation stubbed and logged (message boxes LAB_17B4 / LAB_17B7 / LAB_17B9, the scene
# LAB_1764 / LAB_1709 / LAB_1774, delays and waits LAB_1796 / LAB_179C, the message window LAB_182F / LAB_1830 / LAB_173F / LAB_1831,
# member lines LAB_1749, the hand reset LAB_17F8, the talk unit's JT -32184 / -32190 / -32172, LoadMessage, the window and key JTs of
# LAB_1835). The talk unit's reply (JT -32172) and LAB_1835's key polls are scripted; a message id at or past the vector's `msgEnd` is
# "not found" (A4-22718 set by the LoadMessage stub, as the game's message reader does). Sections 6 and 1 are synthetic records made as the
# run asks for them and stored in the vector; the stackable-kind table A4-31716 is synthetic (stored).
SCRIPT_LOGGED = {'LAB_17B4': 4, 'LAB_17B7': 6, 'LAB_17B9': 4, 'LAB_1764': 4, 'LAB_1709': 4, 'LAB_1774': 0, 'LAB_1796': 2, 'LAB_179C': 0,
                 'LAB_182F': 0, 'LAB_1830': 0, 'LAB_173F': 4, 'LAB_1749': 4, 'LAB_17F8': 4, 'LAB_1831': 0}
SCRIPT_JT = {-32184: 2, -32190: 6, -32172: 6, -32676: 2, -32682: 10, -32634: 2, -32748: 16, -32742: 6, -32526: 0, -32730: 8,
             -32562: 8, -32556: 8, -32514: 0, -32604: 0, -32538: 2, -32532: 2}
# the census of the user's section-6 records (counts of live entries per case; tools/wizardry6/npc-script.ts) weights the case draw
CASE_W = {1: 30, 2: 6, 3: 10, 4: 8, 5: 6, 6: 14, 8: 6, 9: 10, 10: 8, 11: 8, 12: 10, 15: 10, 16: 10, 17: 8, 18: 6, 19: 6, 20: 10, 21: 6,
          22: 8, 23: 6, 24: 6, 25: 6, 27: 4, 29: 4, 30: 5, 31: 5, 32: 5, 33: 5, 34: 8, 35: 5, 36: 5, 37: 6, 38: 5, 39: 3, 40: 3, 41: 5,
          42: 5, 43: 6, 44: 4, 7: 3, 13: 2, 14: 6, 26: 4, 28: 4, 0: 4, 45: 1, 200: 1}
ITEM_POOL = [3, 17, 40, 41, 120, 0xf5, 300, 301]


def script_setup():
    saved = set(C.KEEP_JT)
    C.KEEP_JT.update({-32388, -32142, -32064})
    try:
        c = Combat()
        c.call = lambda off, args=(), **kw: Emu.call(c, off, args, max_insn=8_000_000)
    finally:
        C.KEEP_JT.clear(); C.KEEP_JT.update(saved)
    for nm, lg in SCRIPT_LOGGED.items(): c._stub(c_off(nm), nm, log=lg)
    for d, lg in SCRIPT_JT.items(): c._stub(c.jt[d], 'jt%d' % d, log=lg)
    c.lazy = None

    def read_section(e, ap):
        cat, buf, idx = c.r16(ap), c.r32(ap + 2), c.r16(ap + 6)
        if (cat, idx) not in c.sections:
            if c.lazy is None: raise RuntimeError(f'ReadSection({cat}, {idx}) not in the vector')
            c.sections[(cat, idx)] = c.lazy(cat, idx)
        data = c.sections[(cat, idx)]
        if c.tracking:
            c.effects.append(['read', struct.pack('>HH', cat, idx).hex()])
            for a in range(buf, buf + len(data)):
                if (C.DATA_BASE <= a < 0x1E0000 or C.HEAP_BASE <= a < C.HEAP_END) and a not in c.written: c.written[a] = c.r8(a)
        c.uc.mem_write(buf, bytes(data))
        return 0
    install_cfunc(c, 0x9fc, read_section)
    c.B = c.alloc(2048); c.L2 = c.alloc(2048)
    # a script that calls itself without end overflows the game's stack: such runs are dropped (the count of LAB_1848 entries)
    c.entries = 0
    def ent(uc, a, size, ud):
        c.entries += 1
        if c.entries > 120: uc.emu_stop()
    c.uc.hook_add(UC_HOOK_CODE, ent, begin=CODE_BASE + c_off('LAB_1848'), end=CODE_BASE + c_off('LAB_1848'))
    return c


def script_rec(rng, nscripts):
    """one synthetic section-6 record: 8 entries {word operand, byte argument, byte case}"""
    cases, weights = zip(*CASE_W.items())
    r = bytearray(32)
    n = rng.choice([1, 2, 3, 3, 4, 5, 8])
    R = rng.randrange
    for k in range(8):
        cs = rng.choices(cases, weights)[0] if k < n else (0 if rng.random() < .9 else rng.choices(cases, weights)[0])
        sub = R(nscripts)
        op, arg = R(1 << 16), R(256)
        if cs in (1, 6, 35, 41):
            op = R(0x600, 0x700); arg = rng.choice([0, 0, 1, 2, 3])
            if cs == 35: arg = rng.choice([1, 2, 3, 4])
            if cs == 41: arg = rng.choice([0, 1, 2, 3, 4, 7])
        elif cs == 4: op = R(0, 5) * 256 + R(0, 10); arg = rng.choice([0, 0, 1, 3, 9])
        elif cs == 5: arg = R(0, 4)
        elif cs in (9, 10, 22, 23, 42): op = rng.choice(ITEM_POOL); arg = rng.choice([0, 1, 1, 2, sub]); arg = rng.choice(ITEM_POOL[:6]) if cs == 42 else arg
        elif cs == 11: op = rng.choice([0, 1, 5, 100, -3, R(1 << 16)]) & 0xffff; arg = rng.choice([0, 1, 10, 255])
        elif cs == 12: op = rng.choice([0, 1, 3, 10, 50, 300]); arg = sub
        elif cs in (14, 15, 18, 19): op = rng.choice([0, 1, 5, 40, 77, 78, 79, 0xffff]); arg = rng.choice([0, 1, 1, sub])
        elif cs in (16, 17, 20, 21): op = rng.choice([0, 1, 3, 9, 14, 15, 0xffff]); arg = rng.choice([0, 1, 1, sub])
        elif cs in (25, 26): op = rng.choice([1, 5, 40, 77]); arg = sub
        elif cs in (27, 28): op = rng.choice([1, 3, 9, 14]); arg = sub
        elif cs in (24, 29): op = rng.choice([0, 1, 50, 99, 100]); arg = sub
        elif cs in (34, 38): arg = sub
        elif cs == 31: op = R(nscripts); arg = sub
        elif cs == 32: op = R(0, 10); arg = R(0, 10)
        elif cs == 33: op = R(0, 6); arg = R(0, 2)
        elif cs == 36: op = R(0, 4)
        elif cs == 37: op = R(0, 4); arg = R(0, 5)
        elif cs == 43: op = R(0, 10) * 256 + R(0, 5); arg = R(256)
        r[4 * k:4 * k + 4] = struct.pack('>HBB', op & 0xffff, arg, cs & 0xff)
    return bytes(r)


def script_item(rng, ident):
    r = bytearray(rbytes(rng, 74))
    r[20:22] = struct.pack('>h', rng.choice([0, 1, 5, -2]))
    r[22] = rng.choice([0, 0, 1, 2, 3]); r[23] = rng.choice([1, 2, 6, 10])
    r[30:32] = struct.pack('>h', rng.choice([0, 1, 5, 30, 250]))
    r[60] = rng.choice([0, 1, 2, 3, 5, 7, 9, 12]); r[59] = rng.randrange(256)
    return bytes(r)


def script_world(c, rng):
    A4 = c.A4
    np_ = rng.randrange(1, 7)
    npc = rng.randrange(32)
    writes = [(A4 - 15306, struct.pack('>h', np_))]
    for i in range(6):
        rec = bytearray(rbytes(rng, 0x1b0, 40))
        rec[417] = rng.choice([0, 0, 0, 0, 1, 2, 3, 5])
        rec[292] = rng.choice([0, 0, 0, 0, 2]); rec[293] = rng.choice([0, 0, 0, 0, 1])
        rec[20:24] = struct.pack('>I', rng.choice([0, 5, 30, 200, 5000, rng.randrange(1 << 20)]))
        mx = rng.randrange(1, 120); rec[24:26] = struct.pack('>h', rng.randrange(0, mx + 1)); rec[26:28] = struct.pack('>h', mx)
        sm = rng.randrange(1, 120); rec[28:30] = struct.pack('>h', rng.randrange(-2, sm + 3)); rec[30:32] = struct.pack('>h', sm)
        for k in range(300, 308): rec[k] = rng.choice([3, 10, 17, 18, 19, rng.randrange(25)])
        n1, n2 = rng.choice([0, 1, 3, 6, 9, 10, 10]), rng.choice([0, 0, 2, 5, 11, 12])
        rec[428], rec[429] = n1, n2
        for s in range(22):
            row = bytearray(rbytes(rng, 8))
            used = s < n1 or (10 <= s < 10 + n2)
            row[0:2] = struct.pack('>H', rng.choice(ITEM_POOL) if used and rng.random() < .6 else rng.randrange(1, 480))
            row[4] = rng.choice([0, 1, 2, 3, 5, 7, 9, 12]); row[6] = rng.choice([0, 1, 1, 2, 5, 249, 250])
            rec[64 + 8 * s:72 + 8 * s] = row
        for k in range(8): rec[272 + k] = rng.choice([0xff, 0xff, rng.randrange(0, max(1, n1))])
        writes.append((A4 + REC + i * 0x1b0, bytes(rec)))
    rec5 = bytearray(rbytes(rng, 142))
    ns = 13
    rec5[64:90] = b''.join(struct.pack('>H', rng.randrange(400)) for _ in range(13))
    for t in range(8):
        rec5[16 + 6 * t:22 + 6 * t] = struct.pack('>HBBBB', rng.choice([0, 0, 1, 3, rng.randrange(1 << 16)]), rng.choice([0, 0, 1, 7]),
                                                  rng.choice([0, 0, 2, 9]), rng.choice([0, 1, 2, 3, 4, 6, 7]), rng.randrange(ns))
    rec5[122:126] = struct.pack('>i', rng.choice([0, 10, 500, rng.randrange(1 << 20)]))
    blk, l2 = bytearray(rbytes(rng, 2048)), bytearray(rbytes(rng, 2048))
    for r in range(12):
        l2[480 + r] = (r % 4) * 8 + 2; l2[492 + r] = (r // 4) * 8 + 2
    region = rng.randrange(12)
    ax, ay = l2[480 + region] + rng.randrange(8), l2[492 + region] + rng.randrange(8)
    lv = rng.randrange(0, 14)
    buf = bytes(rng.randrange(0x41, 0x5b) for _ in range(rng.choice([0, 0, 3, 9]))) + b'\0'
    table = bytes(rng.choice([0, 0, 0, 1, 1, 2]) for _ in range(256))
    writes += [(A4 - 8958, bytes(rec5)), (A4 - 8816, struct.pack('>h', npc)), (A4 - 8798, rbytes(rng, 2)), (A4 - 30142, rbytes(rng, 64)),
               (A4 - 8812, struct.pack('>i', rng.choice([0, 0, 100, 5000, -3]))), (A4 - 8802, struct.pack('>h', rng.choice([0, 0, 1]))),
               (A4 - 7876, struct.pack('>I', rng.choice([0, 0, 0x1234]))), (A4 - 8800, struct.pack('>h', 4)),
               (A4 - 18458, struct.pack('>I', c.B)), (A4 - 18462, struct.pack('>I', c.L2)), (c.B, bytes(blk)), (c.L2, bytes(l2)),
               (A4 - 18340, struct.pack('>h', lv)), (A4 - 18330, struct.pack('>h', region)), (A4 - 18342, struct.pack('>h', rng.randrange(12))),
               (A4 - 18338, struct.pack('>h', ax)), (A4 - 18336, struct.pack('>h', ay)), (A4 - 18334, struct.pack('>h', ax - l2[480 + region])),
               (A4 - 18332, struct.pack('>h', ay - l2[492 + region])), (A4 - 18328, struct.pack('>h', rng.randrange(4))),
               (A4 - 18610, struct.pack('>h', 5)), (A4 - 18608, struct.pack('>h', 5)), (A4 - 8806, struct.pack('>h', 0)),
               (A4 - 18604, struct.pack('>h', 3)), (A4 - 10836, buf), (A4 + STACK_TABLE, table), (A4 - 22718, struct.pack('>h', 0))]
    writes += [(A4 - 18290 + k * 10, rbytes(rng, 10)) for k in range(14)] + [(A4 - 30310 + k * 10, rbytes(rng, 10)) for k in range(14)]
    return writes, np_, npc, ns, table


def make_script(n, seed):
    rng = pyrandom.Random(seed); c = script_setup(); out = []
    A4 = c.A4
    tries = 0
    while len(out) < n and tries < n * 10:
        tries += 1
        writes, np_, npc, ns, table = script_world(c, rng)
        c.apply(writes)
        c.sections = {}
        c.lazy = lambda cat, idx: script_rec(rng, ns) if cat == 6 else script_item(rng, idx) if cat == 1 else None
        msg_end = rng.choice([0x600, 0x640, 0x680, 0x700])
        hits = {'n': 0}

        def lm(e, sp, msg_end=msg_end):
            idx = e.r16(sp + 4)
            e.uc.mem_write(A4 - 22718, struct.pack('>h', 1 if idx >= msg_end else 0))
        c.side = {'jt-32676': lm}
        c.retvals = Scripted({'jt-32172': [rng.choice([0, 0, 1, 2, rng.randrange(ns)]) for _ in range(6)],
                              'jt-32604': [rng.choice([0, 0, 0, 1]) for _ in range(rng.randrange(1, 40))] + [1],
                              'jt-32538': [rng.choice([0, 0, 1]) for _ in range(30)], 'jt-32532': [rng.choice([0x0d, 0x20, 0x0d]) for _ in range(30)]})
        entry = 'event' if rng.random() < .25 else 'script'
        who = rng.randrange(np_)
        if entry == 'script':
            args = [who, rng.choice([rng.randrange(ns), rng.randrange(ns), rng.randrange(ns), 13, 20])]
            fn = 'LAB_1848'
        else:
            ev = rng.choice([1, 2, 3, 4, 6, 7, 7])
            args = [who, ev, rng.choice([0, 0, 1, 3, rng.randrange(1 << 16)]), rng.choice([0, 0, 2, 9]), rng.choice([0, 0, 1, 7])]
            fn = 'LAB_18A5'
        seed3 = [rng.randrange(1, 30000) for _ in range(3)]
        c.apply([(RNG_ADDR, bytes(6))])
        c.entries = 0
        try:
            res = c.run_call(c_off(fn), args, seed3)
        except RuntimeError as e:
            print('skip', str(e)[-100:], file=sys.stderr); continue
        if c.entries > 120:
            print('skip: endless script recursion', file=sys.stderr); continue
        rv = c.retvals.seq
        v = pack(c, res, {'seed': seed3, 'entry': entry, 'args': args, 'ret': res['ret'], 'msgEnd': msg_end, 'npc': npc,
                          'sections': {f'{k[0]}:{k[1]}': d.hex() for k, d in c.sections.items()}, 'stackTable': table.hex(),
                          'talk': rv['jt-32172'], 'polls': {k: rv[k] for k in ('jt-32604', 'jt-32538', 'jt-32532')}})
        out.append(v)
    return out


MAKERS = {'setup': make_setup, 'loop': make_loop, 'script': make_script}

if __name__ == '__main__':
    kind, outp = sys.argv[1], sys.argv[2]
    if kind == 'menu':
        out = make_menu(argv('--n', 40), argv('--seed', 1), '--retail' in sys.argv, '--pick' in sys.argv)
        print(len(out['vectors']), 'vectors')
    else:
        out = MAKERS[kind](argv('--n', 150), argv('--seed', 1))
        print(len(out), 'vectors')
    json.dump(out, open(outp, 'w'), separators=(',', ':'))

"""Wizardry 6 (Amiga) pass-35 oracle: the victory screen, run as the game's own code under Unicorn on the play screen of screen4.py.

LAB_1B3A (CODE+0x49b78) whole, from game state 0xf (a won fight: LAB_1DA1, CODE+0x503e6) or 0x15 (a treasure spot: LAB_1DA4, CODE+0x50488),
everything below it for real: the victory line, the experience split LAB_1D9A with its line, the treasure step LAB_1D76 (the record of
section 7, the chest screen LAB_1D5C when its byte 39 is set, the spot's after-step LAB_1D52 with its message box LAB_1B83, the roll, a line
per item found, the gold and bonus lines), the hand-out screen LAB_1D2D (list, cursor, member pick LAB_1BCD, LAB_1D12, LAB_1D2A, the full
pack and must-take lines), the last chest frame and pause.

Set-up, stubs, script and the recorded values are chest.py's; added: LoadRecord serves sections 1 (made-up items) and 7 (the made-up
treasure), the page wait LAB_1B6A of the message box is a wait, and the state words, the found lists and the trigger tables are recorded.

Committed vectors are synthetic; --retail runs on the user's fonts, portraits, messages and chest pictures (hashes only; party, items,
treasure and level block made up).
Usage: victory.py OUT.json [--n N] [--seed S] [--keep K] [--retail] | victory.py --subset FULL.json OUT.json K (a subset by the rarest features)
"""
import json, os, random as pyrandom, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import chest as C                                   # noqa: E402
from combat4 import c_off                           # noqa: E402
from unicorn import UC_HOOK_CODE                    # noqa: E402
from unicorn.m68k_const import UC_M68K_REG_A7       # noqa: E402

SEC1, BLOCK = 74, 0x900
_vector, _make_agent, _run = C.vector, C.make_agent, C.run        # chest.py's own; main() puts this file's in their place
LISTS = ((-5446, 14), (-8674, 14), (-3112, 14), (-8464, 14), (-3100, 14))
STATE = (-18610, -18608, -15296, -18148, -3114, -7872)
MSGS = [0x1388, 0x1389, 0x138a, 0x138b, 0x138c, 0x138d, 0x138e, 0x138f, 0x1390, 0x13ed, 0x13ee, 0x13ef, 0x13f0, 0x13f1, 0x13f4, 0x13f5]
BOX = 0x7000


def emu_class():
    Base = C.emu_class()

    class EmuVictory(Base):
        def _load(self, e, ap):
            cat, dest, idx = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
            if cat == 7:
                self.uc.mem_write(dest, self.treasure)
                self.log.append(['read7', idx])
                return 0
            return super()._load(e, ap)

        def at_input(self, uc, a, size, ud):
            super().at_input(uc, a, size, ud)
            ret = self.r32(uc.reg_read(UC_M68K_REG_A7)) - self.code(0)
            if c_off('LAB_1D2D') <= ret < c_off('LAB_1D52'): self.ctx = 'loot'

        def at_page(self, uc, a, size, ud):
            self.pause = None
            self.ctx = 'box'
    return EmuVictory


def run(v, files, agent, pics, sec8):
    L = c_off

    def body(e, rec):
        a = e.code(L('LAB_1B6A')); e.uc.hook_add(UC_HOOK_CODE, e.at_page, begin=a, end=a)
        e.treasure = bytes.fromhex(v['chest'])[:40]
        e.items = {int(k): bytes.fromhex(x) for k, x in v['items'].items()}
        blk = e.alloc(BLOCK)
        cur = v['cursor']
        e.w16(blk + 288 + 2 * cur, v['w1']); e.w16(blk + 576 + 2 * cur, v['e']); e.w8(blk + 1440 + cur, v['trig'])
        e.w32(e.a4(-18458), blk)
        e.w16(e.a4(-18148), cur)
        e.uc.mem_write(e.a4(-18290), bytes.fromhex(v['trans'])); e.uc.mem_write(e.a4(-30310), bytes.fromhex(v['pers']))
        e.w32(e.a4(-15300), v['pool']); e.w16(e.a4(-15296), v['treasure'])
        e.w16(e.a4(-18610), v['state']); e.w16(e.a4(-18608), v['state0'])
        e.w8(e.a4(-18592), 0xff)                                     # no click region yet
        for d, n in LISTS: e.uc.mem_write(e.a4(d), bytes(n))
        e.uc.mem_write(e.a4(-9758), bytes(126)); e.w16(e.a4(-3114), 0); e.w16(e.a4(-7872), 0)
        return e.call(L('LAB_1B3A'), max_insn=2_000_000_000)

    def extra(e):
        return {'state_out': [e.r16(e.a4(d)) for d in STATE], 'lists': [bytes(e.uc.mem_read(e.a4(d), n)).hex() for d, n in LISTS],
                'trans_out': bytes(e.uc.mem_read(e.a4(-18290), 140)).hex(), 'pers_out': bytes(e.uc.mem_read(e.a4(-30310), 140)).hex(),
                'names': C.sha(bytes(e.uc.mem_read(e.a4(-9758), 108)))}
    return _run(v, files, agent, pics, sec8, emu=emu_class(), body=body, extra=extra)


def make_agent(r, v):
    base = _make_agent(r, v)
    st = {'q': [], 'n': 0}

    def agent(e, w):
        if 'n' in w or e.ctx not in ('loot', 'box'): return base(e, w)
        if e.ctx == 'box':
            if r.random() < 0.3: return {'t': r.choice([1, 3, 10, 21, 40])}
            if r.random() < 0.1: return {'k': r.choice([0x41, 0x20])}
            return {'k': 13} if not e.mouse or r.random() < 0.5 else {'c': [r.randrange(320), r.randrange(200)]}
        if st['q']: return st['q'].pop(0)
        st['n'] += 1
        tired = st['n'] > 40
        K = lambda i: {'k': v['keys'][i]}
        if r.random() < 0.08: return {'t': r.choice([1, 2, 10, 11, 23])}
        if r.random() < 0.04: return {'k': r.choice([0x7f, 0x41, 0x61, 0x0d])}
        regs = w['regions']
        if e.mouse and regs:
            if r.random() < 0.05: return {'c': [r.randrange(320), r.randrange(200)]}
            k = r.randrange(len(regs)) if r.random() < 0.9 else len(regs) - 1
            x0, y0, x1, y1 = regs[k]
            c = {'c': [r.randrange(x0 * 8, max(x0, x1) * 8 + 8), r.randrange(y0 * 8, y1 * 8 + 8)]}
            if k < len(regs) - 1 and (tired or r.random() < 0.7): st['q'] = [c]
            return c
        st['q'] = [K(r.choice([1, 2, 3, 4, 4, 4])) for _ in range(r.choice([0, 0, 1, 2]))] + [K(5)]
        return st['q'].pop(0)
    return agent


def item(r):
    b = bytearray(r.randrange(256) for _ in range(SEC1))
    nm = C.text(r, 13).encode('latin1')
    b[:20] = nm.ljust(20, b'\0')
    struct.pack_into('>H', b, 20, r.choice([0, 1, 5, 20])); b[22] = r.choice([0, 1, 2, 4]); b[23] = r.choice([1, 4, 6, 20])
    struct.pack_into('>H', b, 30, r.randrange(400))
    b[59] = r.choice([0, 0x2, 0x4, 0x8, 0x10, 0x20, 0x3d, 0x3d]) if r.random() < .8 else r.randrange(256)
    b[60] = r.choice([12, 13, 16, r.randrange(18), r.randrange(18)]); b[61] = r.randrange(126)
    return bytes(b)


def box_lines(r, m):
    """the spot's message: consecutive ids from BOX with control characters"""
    for k in range(r.choice([1, 1, 2, 3, 6, 7])):
        t = ''.join(r.choice(['!', '%', '#x', '&', ']', '@']) for _ in range(r.choice([0, 0, 0, 1, 2]))) + r.choice(['', '', '$', '^']) + C.text(r, 30)
        m[str(BOX + k)] = t


def vector(r, retail, pics):
    v = _vector(r, retail, pics)
    v['state'] = r.choice([0xf, 0xf, 0x15])
    v['state0'] = r.choice([5, 0xf, 0x12])
    v['pool'] = r.choice([0, 1, 77, 5000, 123456])
    v['treasure'] = r.choice([r.randrange(200)] * 7 + [0xffff])
    v['cursor'] = r.randrange(100)
    v['w1'] = r.choice([0, BOX])
    v['e'] = r.randrange(80) | (r.randrange(4) << 9) | (r.randrange(2) << 11) if not retail else r.randrange(80)
    v['trig'] = r.randrange(80)
    v['trans'] = bytes(r.randrange(256) for _ in range(140)).hex(); v['pers'] = bytes(r.randrange(256) for _ in range(140)).hex()
    ch = bytearray.fromhex(v['chest'])
    ch[39] = r.choice([0, 0, 0, 1, 1, 2, 3])
    v['items'] = {}
    for k in range(6):
        t = r.choice([1, 2, 2, 2, 2, 4, 0, 3])
        a, b = (r.randrange(10, 400), r.randrange(0, 10)) if t == 1 else (r.randrange(1, 440), r.choice([1, 1, 3])) if t == 2 else (r.randrange(1, 200), r.choice([1, 10])) if t == 4 else (r.randrange(500), r.randrange(500))
        if t == 2:
            for i in range(a, a + b): v['items'].setdefault(str(i), item(r).hex())
        struct.pack_into('>HHBB', ch, 6 * k, a, b, t, r.choice([0, 30, 70, 100, 100, 100]))
    v['chest'] = bytes(ch).hex()
    full = r.random() < 0.25
    for m in v['party']:
        if full: m['menu']['428'], m['menu']['429'] = 10, r.choice([12, 12, 11])
        else: m['menu']['428'], m['menu']['429'] = r.choice([0, 3, 8, 9, 10]), r.choice([0, 0, 1, 12])
        m['menu']['417'] = m['cond'] = r.choice([0] * 9 + [1, 2, 3])
        for o in (12, 13, 20, 21): m['menu'][str(o)] = 0
        for o in (14, 22): m['menu'][str(o)] = r.randrange(200)
        # stacks to add to
        if r.random() < .5 and v['items']:
            iid = int(r.choice(list(v['items']))); it = bytes.fromhex(v['items'][str(iid)])
            s = r.randrange(10)
            for o, x in zip(range(64 + 8 * s, 72 + 8 * s), (iid >> 8, iid & 255, it[30], it[31], it[60], it[61], r.choice([1, 100, 245]), 0)): m['menu'][str(o)] = x
    if r.random() < 0.04:
        for m in v['party']: m['menu']['417'] = m['cond'] = r.choice([1, 2, 3])
        v['pool'] = 0
    if not retail:
        m = v['msgs']
        m.update({str(i): C.text(r, 14) for i in MSGS})
        m[str(0x1388)] = C.text(r, 38)
        for i in (0x1389, 0x138a, 0x138b): m[str(i)] = C.text(r, 10) + r.choice([' $ ', '$', ' $ $ ', ' ']) + C.text(r, 10)
        m[str(0x138c)] = C.text(r, 8) + r.choice([' % @', ' %@', ' % ', ' @ %  ', ' Q '])
        m[str(0x138d)] = r.choice(['^', '^', '^ $', '$ ^', 'QQ'])
        m[str(0x13ed)] = C.text(r, 18); m[str(0x13ef)] = C.text(r, 10)
        box_lines(r, m)
    return v


def features(v):
    f = {'mouse%d' % v['mouse'], 'state%d' % v['state'], 'out%d' % v['state_out'][0], 'left%d' % v['state_out'][4], 'pool%d' % min(1, v['pool'])}
    f |= {'ctx%s' % c for c in v.get('ctxs', [])} | {'sound%d' % s for s in v['sounds']}
    if v['pers_out'] != v['pers']: f.add('pers')
    f |= {'found%d' % sum(1 for k in range(0, 28, 4) if v['lists'][0][k:k + 4] != '0000'), 'treasure%d' % (v['treasure'] == 0xffff)}
    return f


def run_probe(v, files, agent, pics, sec8, seen):
    def probe(e, w):
        seen['ctxs'].add(e.ctx)
        return agent(e, w)
    return run(v, files, probe, pics, sec8)


if __name__ == '__main__':
    C.vector, C.make_agent, C.features, C.run_probe = vector, make_agent, features, run_probe
    if sys.argv[1] == '--subset':
        d = json.load(open(sys.argv[2]))
        k = int(sys.argv[4])                                       # half of them with the hand-out screen
        V = [[v for v in d['vectors'] if ('loot' in v['ctxs']) == x] for x in (True, False)]
        d['vectors'] = C.pick_rich(V[0], k - k // 2) + C.pick_rich(V[1], k // 2)
        json.dump(d, open(sys.argv[3], 'w'), separators=(',', ':'))
    else:
        C.main()

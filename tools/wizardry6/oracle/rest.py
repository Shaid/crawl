"""Wizardry 6 (Amiga) pass-33 oracle: the rest screen, LAB_0808 (CODE+0x12456) with its wait LAB_0784 (game-rules section 39).

LAB_0808 runs whole under Unicorn on screen4.py's play screen: the row-18 line, the member boxes LAB_0751, the timer tick LAB_07A0, the member tick
LAB_07FA, the ambient sound LAB_072B and the generator are the game's. Replaced: the mouse-button test, key ready / get key (scripted), input flush,
the view redraw JT -32358 (logged) and the sound player (logged). The player ends the rest at a scripted pass: a click, Return, or another key.

Usage: rest.py OUT.json [--n N] [--seed S] [--retail] [--keep K]
"""
import base64, hashlib, json, os, sys
import random as pyrandom
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from emu import install_cfunc
from combat4 import c_off
from screen import ScreenEmu, FLUSH, REC, NREC, TABLES, FONT_LOAD, PORTRAIT_LOAD, EXPLORE, MEMBER, synth_files, member_bytes
from screen4 import synth_menu_fields, sha
from screen3 import Emu3
from w6 import ASSETS

MESSAGES = os.path.join(ASSETS, 'data', 'messages-full.json')
GLOBALS = (-10886, -11736, -11722, -18610)
LONGS = (-18302, -18298, -18294)


def make_vector(r, retail):
    from screen import make_vector as screen_vector
    v = screen_vector(r, retail)
    v['explore'] = True
    for i, m in enumerate(v['party']):
        f = synth_menu_fields(r, i)
        f[417] = r.choice([0, 0, 0, 0, 1, 3]); f[292] = r.choice([0, 0, 3]); f[293] = r.choice([0] * 6 + [2])
        for k in (420, 422, 423): f[k] = r.choice([0, 1, 2, 5])
        m['menu'] = {str(k): x for k, x in f.items()}
        m['st'] = r.randrange(1, 200); m['stMax'] = r.randrange(1, 200); m['hp'] = r.randrange(1, 100); m['hpMax'] = m['hp'] + r.randrange(100)
    v['msgs'][str(0x7f4)] = ''.join(r.choice('ABCDEFGHIJ ') for _ in range(r.randrange(4, 30)))
    v['rng'] = [r.randrange(1, 30000) for _ in range(3)]
    base = r.randrange(6000, 100000)
    v['clock'] = [base, base - r.choice([0, 30, 250, 500, 2000]), r.randrange(0, 300)]
    v['effects'] = [r.choice([0, 0, 1, 40, 200]) for _ in range(11)]
    v['tick'] = r.randrange(10); v['torch'] = r.randrange(2)
    # where the player ends it: a count of the wait-loop passes and the per-minute key tests, or never
    v['at'] = None if r.random() < 0.45 else r.choice([0, 1, 9, 10, 49, 50, 51, r.randrange(408), r.randrange(408), r.randrange(8) * 51 + 50])
    v['how'] = r.choice(['return', 'return', 'click', 'other'])
    return v


class Emu(ScreenEmu):
    rng = Emu3.rng
    set_rng = Emu3.set_rng


def setup(v, files, msgs):
    """screen4.setup4's play screen on the plain screen emulator (its input hooks are installed here)"""
    e = Emu(files, msgs)
    if v.get('tables') is not None:
        for k, w in enumerate(v['tables']):
            e.w16(e.a4(TABLES) + 2 * k, w)
    for k in range(5):
        e.call(FONT_LOAD, [(e.cstr(f'WFONT{k}.EGA'), 4), k])
    e.run_range(0x4de0, 0x4e06)
    e.run_range(0x5816, 0x5984)
    e.w16(e.a4(-15306), len(v['party']))
    for i, m in enumerate(v['party']):
        b = bytearray(member_bytes(m))
        for off, val in m['menu'].items():
            b[int(off)] = val
        e.uc.mem_write(e.a4(REC) + i * NREC, bytes(b))
        e.w16(e.a4(-15318) + 2 * i, v['pos'][i])
        e.call(PORTRAIT_LOAD, [m['portrait'], v['pos'][i]])
    e.call(EXPLORE)
    for i in range(len(v['party'])):
        e.call(MEMBER, [i])
    return e


def run(v, files, retail):
    # retail messages are the game's text: handed to the emulator here and never stored in the vector
    msgs = json.load(open(MESSAGES))['messages'] if retail else v['msgs']
    e = setup(v, files, msgs)
    e.call(FLUSH)
    e.log = []
    n = {'i': 0, 'minutes': []}
    state = {'key': None}

    def click(e_, ap):
        # only the wait loop's mouse test (the return address inside LAB_0784)
        if v['at'] == n['i'] and v['how'] == 'click' and e_.code(c_off('LAB_0784')) <= e_.r32(ap - 4) < e_.code(c_off('LAB_078C')):
            n['i'] += 1
            return 1
        return 0

    def keyready(e_, ap):
        hit = v['at'] == n['i'] and v['how'] != 'click'
        n['i'] += 1
        if hit:
            state['key'] = 13 if v['how'] == 'return' else 0x41
            return 1
        return 0
    install_cfunc(e, 0x257e, lambda e_, ap: 0)          # timer waits
    install_cfunc(e, 0x2558, lambda e_, ap: 0)
    install_cfunc(e, 0xeb4, click)
    install_cfunc(e, 0x23cc, keyready)
    install_cfunc(e, 0x24fc, lambda e_, ap: state['key'])
    install_cfunc(e, 0x253a, lambda e_, ap: 0)
    install_cfunc(e, 0xb1d6, lambda e_, ap: e.log.append(['view']) and 0)
    install_cfunc(e, 0xc86, lambda e_, ap: e.log.append(['sound', e.r16(ap)]) and 0)
    from unicorn import UC_HOOK_CODE
    from unicorn.m68k_const import UC_M68K_REG_A7
    a = e.code(c_off('LAB_0784'))

    def minute(uc, a_, s_, u_):
        if e.r16(uc.reg_read(UC_M68K_REG_A7) + 4) == 10:
            n['minutes'].append(sha(e.picture()))
    e.uc.hook_add(UC_HOOK_CODE, minute, begin=a, end=a)
    for k, x in enumerate(v['effects']): e.w16(e.a4(-18138) + 2 * k, x)
    for d, x in zip(LONGS, v['clock']): e.w32(e.a4(d), x)
    e.w16(e.a4(-11722), v['tick']); e.w16(e.a4(-11736), v['torch']); e.w16(e.a4(-18610), 5); e.w16(e.a4(-10886), 0)
    e.set_rng(v['rng'])
    ret = e.call(c_off('LAB_0808'), [], max_insn=900_000_000) & 0xffff
    e.call(FLUSH)
    party = len(v['party'])
    P = lambda i: e.a4(REC) + i * NREC
    v['out'] = {'ret': ret, 'pic': sha(e.picture()), 'minutes': n['minutes'], 'passes': n['i'], 'rng': e.rng(), 'log': e.log,
                'party': [sha_(e.uc.mem_read(P(i), NREC)) for i in range(party)],
                'globals': [e.r16(e.a4(d)) for d in GLOBALS], 'longs': [e.r32(e.a4(d)) for d in LONGS],
                'effects': [e.r16(e.a4(-18138) + 2 * k) for k in range(11)]}
    return v


def sha_(b): return hashlib.sha256(bytes(b)).hexdigest()[:16]


def features(v):
    o = v['out']
    return {'ret%d' % o['ret'], 'n%d' % len(v['party']), 'how%s%d' % (v['how'], v['at'] is None), 'min%d' % len(o['minutes']),
            'snd%d' % any(x[0] == 'sound' and x[1] >= 10 for x in o['log']), 'at%s' % ('x' if v['at'] is None else v['at'] % 51 == 50)}


def main():
    a = sys.argv[1:]
    opt = lambda k, d: int(a[a.index(k) + 1]) if k in a else d
    n, seed, keep = opt('--n', 40), opt('--seed', 1), opt('--keep', 0)
    retail = '--retail' in a
    res = {'retail': retail, 'rest': []}
    if retail:
        from screen import retail_files
        files = retail_files()
    else:
        files = synth_files(pyrandom.Random(seed))
        res['files'] = {k: base64.b64encode(b).decode() for k, b in sorted(files.items())}
    for k in range(n):
        r = pyrandom.Random(seed * 100003 + k)
        v = make_vector(r, retail)
        if retail:
            del v['msgs']
        res['rest'].append(run(v, files, retail))
    if keep:
        chosen, have, pool = [], set(), list(res['rest'])
        while len(chosen) < keep and pool:
            best = max(pool, key=lambda v: len(features(v) - have))
            chosen.append(best); have |= features(best); pool.remove(best)
        res['rest'] = chosen
    json.dump(res, open(a[0], 'w'), separators=(',', ':'))
    print(len(res['rest']), 'kept of', n, 'interrupted', sum(v['out']['ret'] for v in res['rest']))


if __name__ == '__main__':
    main()

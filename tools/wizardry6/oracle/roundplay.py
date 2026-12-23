"""Wizardry 6 (Amiga) pass-38 oracle: whole combat rounds with their pictures, run under Unicorn.

Each input (roundplay-inputs.ts, from the engine and the user's files) is the game's memory and generator as a round starts, the party's orders
already in the combat structs. The game's own code then runs: the screen as LAB_0C9F leaves it (with the allies' shrunken view and its restore),
the monsters' planning, the round driver LAB_102D, the round's end LAB_0AB0 and the next round's start LAB_0A9E; scene, windows, text, bursts
and missiles all real. At the start of every scene step (LAB_0E13, LAB_0A7C, LAB_0AFD) the generator and the display's hash are recorded and
compared with the TypeScript recording of the same round.

Replaced (OS / timing / I/O only): the 3D view redraw (a fixed pattern into the view window), the timer wait, the sound player, LoadRecord
(sections 1, 4, 8 from the scenario), the message fetch, the sample loader, the memory free; no key and no click arrive.
The committed file holds numbers and hashes only.
Usage: roundplay.py [--check] [--only I] [--from I] [--to I] [--dir DIR]   (writes oracle/roundplay-vectors.json unless --check)
"""
import argparse, hashlib, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from screen import retail_files, FONT_LOAD, PORTRAIT_LOAD, EXPLORE, MEMBER, FLUSH, REC, NREC   # noqa: E402
from screen3 import Emu3, retail_pool   # noqa: E402
from combat4 import c_off               # noqa: E402
from w6 import *                        # noqa: E402,F401,F403
from unicorn import UC_HOOK_CODE        # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
SECTIONS = {1: (0x380, 74), 4: (0x154e8, 222), 8: (0x290b4, 314)}
FREE = -32034
STEPS = (0x229e4, 0x18d30, 'LAB_0AFD')
SCENARIO = open(os.path.join(DATA, 'scenario.dbs'), 'rb').read()


class EmuPlay(Emu3):
    def __init__(self, files, msgs, view):
        super().__init__(files, msgs)
        self.view = view
        install_cfunc(self, 0x23cc, lambda e, ap: 0)
        install_cfunc(self, 0xeb4, lambda e, ap: 0)
        install_cfunc(self, c_off('LAB_0979'), lambda e, ap: self.w16(self.a4(-15098), self.r16(ap)) or 0)
        install_cfunc(self, self.r32(self.a4(FREE) + 2) - self.code(0), lambda e, ap: 0)
        self.trace = []
        self.recording = False
        for off in STEPS:
            a = self.code(c_off(off) if isinstance(off, str) else off)
            self.uc.hook_add(UC_HOOK_CODE, self._step, begin=a, end=a)

    def _load(self, e, ap):
        cat, dest, idx = self.r16(ap), self.r32(ap + 2), self.r16(ap + 6)
        off, size = SECTIONS[cat]
        self.uc.mem_write(dest, SCENARIO[off + idx * size: off + (idx + 1) * size].ljust(size, b'\0'))
        return 0

    def paint_view(self):
        for p in range(4):
            for y in range(112):
                self.uc.mem_write(self.screen + p * 0x2000 + (32 + y) * 40 + 9, bytes((x * 7 + p * 13 + y * 3 + self.view * 31) & 0xff for x in range(22)))

    def _redraw(self, e, ap):
        self.paint_view()
        rows = 0 if not self.r16(self.a4(-15140)) else self.rows_of()
        self.w16(self.a4(-15104), rows)
        return 0

    def rows_of(self):
        return self.front_rows

    def display(self):
        return b''.join(bytes(self.uc.mem_read(self.disp + p * 0x2000, 8000)) for p in range(4))

    def disphash(self):
        return hashlib.sha256(self.display()).hexdigest()[:16]

    def _step(self, uc, a, size, ud):
        if self.recording:
            self.trace.append([*self.rng(), self.disphash()])
            if self.keep is not None: self.keep.append(self.display())


def run(inp, files, msgs, keep=None):
    e = EmuPlay(files, msgs, inp['view'])
    e.keep = keep
    e.sec8 = {}
    for k in range(5):
        e.call(FONT_LOAD, [(e.cstr(f'WFONT{k}.EGA'), 4), k])
    e.run_range(0x4de0, 0x4e06)
    e.run_range(0x5816, 0x5984)

    def load():
        for a, hx in inp['mem']:
            e.uc.mem_write(a, bytes.fromhex(hx))
    load()
    e.front_rows = e.r16(e.a4(-15104))
    used = [e.r8(e.a4(-15086) + s) for s in range(10)]
    pic = [e.r8(e.a4(-15096) + s) for s in range(10)]
    e.uc.mem_write(e.a4(-15096), b'\xff' * 10)
    for s in range(10):
        if used[s] and not (s and used[s - 1] and pic[s - 1] == pic[s]):
            e.call(0x15cf2, [pic[s], s])
    load()
    n = e.r16(e.a4(-15306))
    for i in range(n):
        e.call(PORTRAIT_LOAD, [e.r8(e.a4(REC) + i * NREC + 412), e.r16(e.a4(-15318) + 2 * i)])
    slots = [(e.a4(off), bytes(e.uc.mem_read(e.a4(off), 10))) for off in (-15096, -15086)]
    e.call(EXPLORE)
    for at, b in slots:                                                     # building the exploring screen releases the monsters' picture slots
        e.uc.mem_write(at, b)
    for i in range(n):
        e.call(MEMBER, [i])
    e.paint_view()
    view = e.r32(e.a4(-18502))
    e.call(0x40d0, [(view, 4)])
    allies = e.r8(e.r32(e.a4(-15266) + 24) + 413) > 0
    e.run_range(0x1944a, 0x194c6)
    e.run_range(0x1ea22, 0x1ea74)
    if allies:
        e.run_range(0x1ea7e, 0x1eae0)
    e.call(FLUSH)
    e.set_rng(inp['rng'])
    e.recording = True
    if allies:
        e.run_range(0x1eaf0, 0x1eb48)
    e.run_range(0x1eb48, 0x1eb98)
    e.w16(e.a4(-18610), 0xd)                                                 # the last store of LAB_0C9F
    return drive(e), e


def drive(e):
    """the main loop's state 0xd: the round driver, then the round's end unless an equip order asks for a sheet (state 0x11)"""
    e.call(c_off('LAB_102D'), max_insn=4_000_000_000)
    state = e.r16(e.a4(-18610))
    if state == 0xe:
        e.call(c_off('LAB_0AB0'), max_insn=2_000_000_000)
        e.call(FLUSH)
        if e.r16(e.a4(-18610)) == 0xb:
            e.call(c_off('LAB_0A9E'), max_insn=2_000_000_000)
    e.call(FLUSH)
    return {'steps': e.trace, 'end': {'rng': list(e.rng()), 'disp': e.disphash(), 'state': e.r16(e.a4(-18610))}}


def all_files():
    f = retail_files()
    pics, _ = retail_pool()
    for p, b in pics.items():
        f['mon%02d.pic' % p] = b
    md = [n for n in os.listdir(DATA) if n.lower() == 'mazedata.ega']
    if md: f['mazedata.ega'] = open(os.path.join(DATA, md[0]), 'rb').read()
    return f


SHEET = 0x11


def resume(e):
    """after an equip order's sheet: LAB_14FE sets the state back to 0xd as it opens (CODE+0x38930), so the main loop runs the driver again. The sheet itself is not run
    here (its own harness is sheet.py): the engine's side leaves it at once, which writes nothing the driver reads. What the sheet leaves in the 3D window until the
    first scene frame is presented is therefore not measured: both sides start from the bare view (hyp, about 15 steps)"""
    e.recording = False
    e.paint_view()
    e.call(0x40d0, [(e.r32(e.a4(-18502)), 4)])
    e.call(FLUSH)
    e.recording = True
    e.w16(e.a4(-18610), 0xd)
    e.trace = []
    return drive(e)


def first_diff(a, b):
    for k, (x, y) in enumerate(zip(a['steps'], b['steps'])):
        if x != y:
            return k, 'rng' if x[:3] != y[:3] else 'picture'
    if len(a['steps']) != len(b['steps']):
        return min(len(a['steps']), len(b['steps'])), 'count %d/%d' % (len(a['steps']), len(b['steps']))
    if a['end'] != b['end']:
        return len(a['steps']), 'end ' + ','.join(k for k in a['end'] if a['end'][k] != b['end'][k])
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true'); ap.add_argument('--only', type=int); ap.add_argument('--update', help='rerun these cases (numbers, comma separated) and replace them in the committed file'); ap.add_argument('--from', dest='first', type=int, default=0); ap.add_argument('--to', dest='last', type=int)
    ap.add_argument('--dir', help='directory of roundplay-in.json (a shard); such a run only compares')
    args = ap.parse_args()
    J = json.load(open(os.path.join(args.dir or os.path.join(HERE, 'generated'), 'roundplay-in.json')))
    if args.dir: args.check = True
    files = all_files()
    update = [int(x) for x in args.update.split(',')] if args.update else None
    out, bad, total, steps = [], 0, 0, 0
    for k0, c in enumerate(J['cases']):
        i = c.get('index', k0)
        if (args.only is not None and i != args.only) or i < args.first or (args.last is not None and i >= args.last): continue
        if update is not None and i not in update: continue
        rounds, mach = [], None
        for k, r in enumerate(c['rounds']):
            total += 1
            try:
                if r['input'].get('resume'): got = resume(mach)
                else: got, mach = run(r['input'], files, J['msgs'])
            except RuntimeError as ex:
                print(f'case {i} round {k}: {ex}'); bad += 1; continue
            d = first_diff(got, r['trace'])
            steps += len(got['steps'])
            if d:
                bad += 1
                print(f'case {i} round {k}: first difference at step {d[0]}/{len(got["steps"])}: {d[1]}', flush=True)
            rounds.append({'steps': len(got['steps']), 'trace': hashlib.sha256(json.dumps(got['steps'], separators=(',', ':')).encode()).hexdigest()[:16], 'end': got['end']})
        out.append({'case': c['case'], 'rounds': rounds})
        if update is not None: out[-1]['at'] = k0
    print(f'{total} rounds, {steps} steps, {bad} differ')
    path = os.path.join(HERE, 'roundplay-vectors.json')
    if update is not None and not args.check:
        have = json.load(open(path))
        assert len(have) == len(J['cases']), 'generate the committed case list first'
        for o in out:
            assert have[o['at']]['case'] == o['case']
            have[o.pop('at')] = o
        json.dump(have, open(path, 'w'), separators=(',', ':'))
        return
    if not args.check and args.only is None and not args.first and args.last is None:
        json.dump(out, open(os.path.join(HERE, 'roundplay-vectors.json'), 'w'), separators=(',', ':'))


if __name__ == '__main__':
    main()

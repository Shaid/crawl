"""The damage command as a whole: handler, dice 0x1E8C0, saving throw 0x1E81C,
attack roll 0x1E6D4 and harm 0x1D76E all run, on synthetic scripts and parties,
some of them with effects heard at the save and at the roll. Only the die 0..n-1 and the screen are stubs. Writes
vectors/script-hurt.json.gz (synthetic values only).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/scripthurt.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from script_mem import Rng  # noqa: E402
from vm import MEMBERS, Vm, make_case  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/script-hurt.json.gz'
OP = 0x2E
# what the saving throw (moment 12) and the attack roll (moment 16) ask for
HEARD = [8, 9, 10, 17, 20, 33, 36, 61, 111, 125, 97, 50, 54, 148, 25, 71, 37, 47, 48, 89, 4]


def main():
    vm = Vm()
    g = vm.M.m
    for off in (0x7EAE, 0x7EB4, 0x7EC0, 0x7EDE):
        g.uc.hook_del(g.stubs.pop(g.jt(off)))
    g.stub_at(0x2BF02, 'wipe')
    # outside a fight a member has no combat block: handlers that look there
    # read low memory, which the game's machine has
    g.uc.mem_map(0, 0x1000)
    # the effect handlers' table
    vm.prepare = lambda: g.call(0x21C74, count=400000)
    cases = []
    for n in range(600):
        case = make_case(OP, 1000 + n)
        r = Rng(5000 + n)
        for m in case['members']:
            pick = lambda values: values[r.next() % len(values)]
            m['rec'] = [[0x19A, pick([0, 0, 0, 1, 4, 5, 6])], [0x1A9, pick([0, 1, 3, 8, 20, 40, 90])],
                        [0x19F, 40 + r.next() % 21], [0x18B, pick([0, 0, 1, 2, 0xFF])],
                        *[[0xDF + k, 2 + r.next() % 18] for k in range(5)],
                        [0x11C, r.next() % 9], [0x74, pick([0, 2, 7])],
                        # no weapon in hand and no combat block
                        *[[k, 0] for k in (*range(0x156, 0x18E), *range(0x192, 0x196))]]
            m['effects'] = [[e, pick([1, 3, 0x12, 0x21])] for e in HEARD if r.next() % 16 == 0]
        want = vm.run(case)
        # the records as left, at the bytes the three rules touch
        after = [list(g.r(MEMBERS + 0x400 * i + 0x19A, 2)) + [g.r(MEMBERS + 0x400 * i + 0x1A9, 1)[0]]
                 for i in range(len(case['members']))]
        for m in case['members']:
            m['spells'] = [[i, v] for i, v in enumerate(m['spells']) if v]
        case['want'] = {'calls': want['calls'], 'writes': want['writes'], 'after': after, 'pc': want['pc']}
        cases.append(case)
    OUT.write_bytes(gzip.compress(json.dumps(cases, separators=(',', ':')).encode(), mtime=0))
    hurt = sum(any(a[2] != dict(m['rec'])[0x1A9] for m, a in zip(c['members'], c['want']['after'])) for c in cases)
    print(f'{len(cases)} cases, {hurt} with someone hurt -> {OUT.stat().st_size} bytes')


if __name__ == '__main__':
    main()

"""The shop's identifying (0x30F0A) on made-up members and piles: the yes or no,
the money and the item's hidden byte. Writes vectors/identify.json (synthetic).

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/identify.py
"""
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import Gsf, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/identify.json'
CUR, ITEM, CHANGED = SYN + 0x2000, SYN + 0x6000, SYN + 0x7000


def main():
    g = Gsf()
    r = random.Random(11)
    a4, state = g.a4, {}
    for at in (0x28D70, 0x39000, 0x2BF46, 0x29AFA):
        g.stub_at(at, f's{at:x}')
    g.stub_at(0x34B96, 'yesno', '', ret=lambda: state['key'])
    values = [int.from_bytes(g.r(a4 - 0x6196 + 4 * k, 4), 'big') for k in range(5)]
    cases = []
    for _ in range(300):
        own = [r.choice([0, 0, 1, 7, 40, 300, 1200]) for _ in range(5)]
        pool = [r.choice([0, 0, 0, 3, 50, 500, 2000]) for _ in range(5)]
        hidden = r.choice([0, 6, 4, 2, 7])
        yes = r.random() < 0.85
        for k in range(5):
            g.w16(CUR + 0xFC + 2 * k, own[k])
            g.w32(a4 - 0x1A3A + 4 * k, pool[k])
        g.w32(a4 - 0x2A1A, CUR)
        g.w(ITEM, bytes(0x42))
        g.w8(ITEM + 0x36, hidden)
        g.w16(CHANGED, 0)
        state['key'] = 0x59 if yes else 0x4E
        g.calls.clear()
        g.call(0x30F0A, ('l', ITEM), ('l', CHANGED), count=2_000_000)
        cases.append({'own': own, 'pool': pool, 'hidden': hidden, 'yes': yes,
                      'ownAfter': [g.r16(CUR + 0xFC + 2 * k) for k in range(5)],
                      'poolAfter': [g.r32(a4 - 0x1A3A + 4 * k) for k in range(5)],
                      'hiddenAfter': g.r(ITEM + 0x36, 1)[0], 'changed': g.r16(CHANGED)})
    OUT.write_text(json.dumps({'values': values, 'cases': cases}, separators=(',', ':')))
    print(len(cases), 'askings,', sum(bool(c['changed']) for c in cases), 'identified,', OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()

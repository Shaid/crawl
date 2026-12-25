"""Which effects the game asks for at each moment (0x1D9B6). Writes
vectors/moments.json: moment -> effect numbers in the order asked, run with the
routine that looks an effect up (0x1D88A) stubbed.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/moments.py
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from gsf import SYN, Gsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/moments.json'


def main():
    g = Gsf()
    g.stub_at(0x1D88A, 'ask', 'lb')
    out = {}
    for moment in range(32):
        g.calls.clear()
        g.call(0x1D9B6, ('b', moment), ('l', SYN), count=200000)
        assert all(c[1] == SYN for c in g.calls)
        out[moment] = [c[2] for c in g.calls]
        print(moment, len(out[moment]))
    OUT.write_text(json.dumps(out, separators=(',', ':')) + '\n')


main()

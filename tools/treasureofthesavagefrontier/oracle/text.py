"""The colour marks in script text (0x276B2) and the three commands without
operands that the scripts use for waiting, asking and leaving (0x1D, 0x22,
0x23), under Unicorn. Writes vectors/text.json (synthetic).

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/text.py
"""
import json
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from harness import SYN, Tsf  # noqa: E402

OUT = HERE.parent / 'vectors/text.json'
MARK, INDEX, PEN, AREA = 0x276B2, 0xA3C, 0xA3E, 0x2A5A
PC, DISPATCH, OPCODE = 0x21FC, 0x2A108, 0x207E
TEXT, STRUCT = SYN, SYN + 0x200


def marks(g):
    out = []
    texts = [f'%{c}' for c in '0123456789ABCDEFGHaf/: %'] + ['ab', '%', 'x%1', '1%']
    for text in texts:
        raw = text.encode()
        g.w(TEXT, raw + bytes(8))
        g.w(STRUCT, bytes(0x80))
        g.w32(g.a4 - AREA, STRUCT)
        g.w(g.a4 + INDEX, struct.pack('>HH', 0, 0xFF))
        hit = g.call(MARK, ('w', len(raw)), ('l', TEXT)) & 0xFF
        out.append({'text': text, 'hit': hit, 'index': g.r16(g.a4 + INDEX), 'stored': g.r16(STRUCT + 0x72), 'pen': g.r16(g.a4 + PEN)})
    return out


def commands(g):
    """What each handler calls and writes: the key wait, the question, the window clear and stop."""
    for at, name, args, ret in (
        (0x30F78, 'waitReturn', '', 0),
        (0x30E5A, 'redrawText', '', 0),
        (0x30E80, 'askYesNo', 'lwww', None),
        (0x1BD74, 'compare', 'ww', 0),
        (0x2766E, 'clearWindow', 'wwww', 0),
        (0x29AF8, 'redraw', '', 0),
        (0x27B40, 'stop', '', 0),
    ):
        g.stub_at(at, name, args, ret=(lambda: ask[0]) if ret is None else ret)
    # the fight branch of the encounter command, its screens stubbed
    for at, name in ((0x4B72E, 'overlay'), (0x4EE04, 'fight'), (0x57CB8, 'treasureScreen'), (0x1B29C, 'view'), (0x4B71A, 'fill'), (0x26024, 'panel')):
        g.stub_at(at, name, '', ret=0)
    g.w32(g.a4 - 0x2A5A, SYN + 0x1000)
    g.w32(g.a4 - 0x2A70, SYN + 0x20000 - 0xF800)
    out = []
    for op, answer in ((0x1D, 0), (0x22, 0x59), (0x22, 0x4E), (0x23, 0), (0x24, 0), (0x24, 1)):
        ask[0] = answer
        g.w(SYN + 0x20000 - 0xF800 + 0xFD8E, struct.pack('>H', answer if op == 0x24 else 0))
        g.w(g.a4 + 0x299, bytes([1]))
        g.calls.clear()
        g.w(g.a4 - PC, struct.pack('>H', 0x8100))
        g.w(g.a4 - OPCODE, bytes([op]))
        g.call(DISPATCH)
        calls = [[c[0], *([c[1], c[2]] if c[0] == 'compare' else [])] for c in g.calls]
        out.append({'op': op, 'answer': answer, 'pc': g.r16(g.a4 - PC), 'calls': calls})
    return out


ask = [0]


def main():
    g = Tsf()
    out = {'marks': marks(g), 'commands': commands(g)}
    OUT.write_text(json.dumps(out, separators=(',', ':')))
    print(json.dumps(out['commands']))
    for m in out['marks']:
        print(repr(m['text']), m['hit'], m['index'], m['stored'], m['pen'])


if __name__ == '__main__':
    main()

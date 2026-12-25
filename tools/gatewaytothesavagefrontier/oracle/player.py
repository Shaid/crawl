"""The player's turn: the game's own 0x14050 -> 0x13DFC with the menus
answered by a made-up script, on the fights of oracle/ai.py; and the attack
from the aiming screen 0x1A3E8. Writes vectors/player.json.gz.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/player.py
"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import ai  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/player.json.gz'
RECORDS = ai.RECORDS
OUTP = ai.SYN + 0x34000


def main():
    w = ai.World(player=True)
    g = w.g
    state = {}

    def answer(kind, value):
        state['asked'].append(kind)
        return value

    def command():
        g.calls.pop()
        if state['commands']:
            key = state['commands'].pop(0)
            # the menu reader notes that a direction key, not a letter, answered
            g.w8(g.a4 - 0x2818, int(key >= 0x81))
            return answer('command', key)
        g.w8(g.a4 - 0x2818, 0)
        # nothing left: "done", then guard or quit
        state['out'] += 1
        assert state['out'] < 30, 'the script never ends the turn'
        return 0x44

    def done_menu():
        g.calls.pop()
        return answer('done', state['done'].pop(0) if state['done'] else 0x51)

    def walk_key():
        g.calls.pop()
        return answer('walk', state['walk'].pop(0) if state['walk'] else 0x44)

    def yes_no():
        g.calls.pop()
        return answer('yesno', state['yes'].pop(0) if state['yes'] else 0x4E)

    g.stub_at(0x134A4, 'command', 'l', ret=command)
    g.stub_at(0x35F12, 'donemenu', 'q', ret=done_menu)
    g.stub_at(0x3592C, 'walkkey', 'q', ret=walk_key)
    g.stub_at(0x34B96, 'yesno', 'q', ret=yes_no)
    g.stub_at(0x35B6C, 'aimkey', 'q', ret=lambda: (g.calls.pop(), 0x54)[1])
    for at in (0x4E74E, 0x353C2, 0x357EC, 0x34B94, 0x419C2):
        if at not in g.stubs:
            g.stub_at(at, 'q')

    def build(rnd):
        walk = [rnd.choice([0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x81, 0x83, 0x85, 0x87, 0x55, 0x44, 0x0D]) for _ in range(rnd.randrange(1, 9))]
        commands = []
        for _ in range(rnd.randrange(1, 4)):
            commands.append(rnd.choice([0x4D, 0x4D, 0x4D, 0x81, 0x83, 0x85, 0x87, 0x82, 0x20, 0x44, 0x51]))
        return {'commands': commands, 'walk': walk, 'done': [rnd.choice([0x47, 0x44, 0x51, 0x42])], 'yes': [rnd.choice([0x59, 0x4E]) for _ in range(3)]}

    def prepare(v):
        """make the actor a member of the party under the player's hand"""
        i = v['actor']
        rec = RECORDS + i * 0x200
        side = 0 if w.r.random() < 0.85 else 1
        ai_flag = 0
        g.w8(rec + 0x19C, side)
        g.w8(rec + 0x19D, ai_flag)
        full = bytearray.fromhex(v['f'][i]['record'])
        full[0x19C], full[0x19D] = side, ai_flag
        v['f'][i]['record'] = full.hex()
        unasked = 1 if w.r.random() < 0.15 else 0
        g.w16(ai.AREA + (0x4D01 - 0x4B00) * 2, unasked)
        v['noWayBack'] = unasked
        g.w16(ai.PARTY + (0x7F33 - 0x7C00) * 2, 0)
        return rec

    turns, aims = [], []
    for case in range(900):
        v = w.setup()
        rec = prepare(v)
        script = build(w.r)
        state.update({k: list(x) for k, x in script.items()}, out=0, asked=[])
        try:
            g.call(0x14050, ('l', rec), count=40_000_000)
        except AssertionError:
            print('case', case, script, state['asked'], v['actor'], v['f'][v['actor']]['combat'])
            raise
        w.after(v)
        v['script'] = script
        v['asked'] = state['asked']
        v['friends'] = g.r16(ai.PARTY + (0x7F33 - 0x7C00) * 2)
        turns.append(v)

    for case in range(1200):
        v = w.setup()
        rec = prepare(v)
        n = len(v['f'])
        target = (v['actor'] + 1 + w.r.randrange(n - 1)) % n
        com = ai.COMBAT + v['actor'] * 0x20
        answered = w.r.choice([0x59, 0x4E])
        state.update(commands=[], walk=[], done=[], yes=[answered], out=0, asked=[])
        held = bytes.fromhex(v['f'][v['actor']]['weapon'] or '')
        types = bytes.fromhex(v['types'])
        reach = (types[held[0x2E] * 16 + 0xC] - 1) & 0xFF if held else 1
        if reach in (0, 0xFF):
            reach = 1
        g.w8(OUTP, 0)
        g.w(OUTP + 8, bytes(10))
        g.call(0x1A3E8, ('l', rec), ('l', RECORDS + target * 0x200), ('b', reach), ('b', 1), ('b', 0), ('b', 1), ('l', OUTP), ('l', OUTP + 8), count=40_000_000)
        w.after(v)
        v['aim'] = {'target': target, 'reach': reach, 'answer': answered, 'done': g.r(OUTP, 1)[0]}
        v['asked'] = state['asked']
        v['yes'] = state['yes']
        v['friends'] = g.r16(ai.PARTY + (0x7F33 - 0x7C00) * 2)
        aims.append(v)
    OUT.write_bytes(gzip.compress(json.dumps({'turns': turns, 'aims': aims}, separators=(',', ':')).encode(), mtime=0))
    print(len(turns), 'turns,', len(aims), 'aims;', OUT.stat().st_size, 'bytes')


main()

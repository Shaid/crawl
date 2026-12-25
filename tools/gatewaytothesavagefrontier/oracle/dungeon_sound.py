"""The sounds of one command in the dungeon: the game's loop from 0x2EB2E (the
command read) through the step 0x38BD8 and the comparison of 0x2EC3C to the
next command read, with the sound call and the pause recorded; and the script's
sound command 0x2E3E0. Synthetic states; writes vectors/sound-loop.json.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/dungeon_sound.py
"""
import json
import random
import sys
from pathlib import Path

from unicorn.m68k_const import UC_M68K_REG_A7, UC_M68K_REG_PC

sys.path.insert(0, str(Path(__file__).parent))
from gsf import STOP, SYN, Gsf  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/sound-loop.json'
AREA, SEARCH = SYN + 0x100, SYN + 0x1000


def main():
    g = Gsf()
    a4 = g.a4
    state = {'reads': 0}
    out = []

    def sound():
        out.append(['sound', g.calls.pop()[1]])
        return 0

    def delay():
        out.append(['delay', g.calls.pop()[1]])
        return 0

    def command():
        g.calls.pop()
        state['reads'] += 1
        if state['reads'] > 1:
            # the loop has come round: stop here
            g.uc.emu_stop()
        return ord('F')

    def door():
        g.calls.pop()
        return state['door']

    def script():
        g.calls.pop()
        dx, dy = state['script']
        g.w16(a4 - 0x2806, (g.r16(a4 - 0x2806) + dx) & 15)
        g.w16(a4 - 0x2804, (g.r16(a4 - 0x2804) + dy) & 15)
        return 0

    g.stub_at(0x3B82E, 'sound', 'w', ret=sound)
    g.stub_at(0x395AE, 'delay', 'w', ret=delay)
    g.stub_at(0x388FC, 'command', ret=command)
    g.stub_at(0x441C2, 'door', ret=door)
    g.stub_at(0x1B75A, 'script', ret=script)
    for at in (0x2E944, 0x2E97C, 0x44E10, 0x442FA, 0x2ABD8, 0x1298C, 0x39718, 0x39758):
        g.stub_at(at, 'quiet', ret=0)

    r = random.Random(5)
    loop = []
    for _ in range(300):
        x, y = r.randrange(16), r.randrange(16)
        v = {'x': x, 'y': y, 'facing': r.choice([0, 2, 4, 6]), 'open': r.random() < 0.7,
             'script': r.choice([[0, 0], [0, 0], [0, 0], [1, 0], [0, 1], None])}
        step = {0: (0, -1), 2: (1, 0), 4: (0, 1), 6: (-1, 0)}[v['facing']]
        # None: the script puts the party back where it stood
        v['script'] = [-step[0], -step[1]] if v['script'] is None else v['script']
        state.update(reads=0, door=int(v['open']), script=v['script'])
        g.w16(a4 - 0x2806, x)
        g.w16(a4 - 0x2804, y)
        g.w8(a4 - 0x2802, v['facing'])
        g.w32(a4 - 0x2A26, AREA - 0x97E0)
        g.w32(a4 - 0x29E8, SEARCH - 0xFD90)
        g.w(AREA, bytes(16))
        g.w(SEARCH, bytes(16))
        g.w8(a4 - 0x29D6, 4)
        for off in (0x17A7, 0x3161, 0x0E0C):
            g.w8(a4 - off, 0)
        out.clear()
        g.calls.clear()
        sp = 0x200000 - 0x400
        g.w32(sp, STOP)
        g.uc.reg_write(UC_M68K_REG_A7, sp)
        g.uc.reg_write(__import__('unicorn').m68k_const.UC_M68K_REG_A4, a4)
        g.uc.emu_start(0x2EB2E, STOP, count=200000)
        assert state['reads'] == 2, (hex(g.uc.reg_read(UC_M68K_REG_PC)), state, out)
        v['out'] = list(out)
        v['moved'] = [g.r16(a4 - 0x2806), g.r16(a4 - 0x2804)] != [x, y]
        loop.append(v)

    # the script's sound command: the engine routine 0xB200 with the word at -0xDF4
    for at in (0x1BC16,):
        g.stub_at(at, 'quiet', ret=0)
    g.stub_at(0x1B838, 'routine', ret=lambda: (g.calls.pop(), 0xB200)[1])
    script_rows = []
    for word in [0, 1, 7, 8, 9, 10, 11, 12, 255, 0x800, 0x1234]:
        g.w16(a4 - 0x0DF4, word)
        out.clear()
        g.calls.clear()
        g.call(0x2E3E0, count=200000)
        script_rows.append({'word': word, 'out': list(out)})

    OUT.write_text(json.dumps({'loop': loop, 'script': script_rows}, separators=(',', ':')))
    print(len(loop), 'commands;', len(script_rows), 'script words;', OUT.stat().st_size, 'bytes')


main()

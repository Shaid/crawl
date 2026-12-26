"""The program's timed-script loop (`0638:01e5`) and its commands (segment 057f) on made-up scripts. What leaves the
script (pictures, sound, lines, buttons, the update, the reader's answer, `rand`) is a stub that is logged; the update
stub moves the clock one tick. A vector holds the made-up script, the stubs' answers, the calls and the end state.

  <python with unicorn> tim.py            -> vectors/tim.json.gz

Stub audit: the stubbed calls draw, play or wait; the picture loader also fills the program's own picture record,
which only the stubbed drawing reads; `13e8:06a1` and `13e8:0903` keep the buttons' state to themselves.
"""
import gzip
import json
import random
import struct

from oracle import BUF, DS, HERE, Emu, X, addr

S = 0x2000                       # where the made-up script structure lies in BUF
FUNCS, SLOTS, CODE = 0x0e, 0xfe, 0x176
EXEC = (BUF, 0x0f00)             # the script's own command table points here
rnd = random.Random('lol tim')

MAIN = {2: 6, 3: 1, 6: 2, 14: 1, 15: 0, 16: 0, 17: 0, 18: 1, 19: 0, 22: 1, 23: 0, 24: 0, 25: 4, 7: 1, 10: 2, 12: 0}


def command(op, args, delay):
    return [3 + len(args), delay & 0xffff, op] + [a & 0xffff for a in args]


def plain(others):
    op = rnd.choice(list(MAIN) + [6, 6, 25] + ([4, 5] if others else []))
    if op in (4, 5):
        return op, [rnd.choice(others)]
    if op == 22:
        return op, [rnd.randrange(10)]
    if op == 29:
        raise AssertionError
    return op, [rnd.randrange(0, 4) for _ in range(MAIN[op])]


def made_script():
    """ten functions; the first ends the script, others loop or stop when told"""
    buttons = rnd.random() < 0.4
    side = rnd.sample(range(1, 10), rnd.randrange(0, 4))
    funcs = {}
    delay = lambda: rnd.choice([0, 1, 2, 3, 5, 9, 20, rnd.randrange(0, 40)])
    first = []
    if rnd.random() < 0.3:
        first.append((0, []))
    for _ in range(rnd.randrange(1, 9)):
        first.append(plain(side))
    for n in side:
        first.insert(rnd.randrange(1 if first and first[0][0] == 0 else 0, len(first) + 1), (4, [n]))
    if buttons:
        count = rnd.randrange(0, 4)
        first.append((29, [count] + [rnd.choice([rnd.randrange(1, 90), 0xffff]) for _ in range(3)]))
        if count:
            first.append((20, []))
            first += [plain(side) for _ in range(rnd.randrange(0, 3))]
            first.append((21, [rnd.choice([0, 0, rnd.randrange(1, 50)])]))
        else:
            first.append((28, []))
    first.append((1, []))
    funcs[0] = first
    for n in side:
        others = [m for m in side if m != n]
        body = [plain(others) for _ in range(rnd.randrange(1, 6))]
        body = [(20, [])] + body + [(21, [rnd.choice([0, rnd.randrange(1, 50)])])]
        funcs[n] = body
    code = [0] * 10
    for n, body in funcs.items():
        code[n] = len(code)
        for i, (op, args) in enumerate(body):
            d = delay()
            if op == 20 and n:
                d = max(1, d)
            if op == 21:
                d = max(1, d)
            code += command(op, args, d)
        code += [0, 0, 0]
    return code


def main():
    e = Emu()
    ds = lambda at, n: e.uc.mem_read(DS * 16 + at, n)
    log, answers, rolls = [], [], []

    def clock():
        return struct.unpack('<I', ds(0x384c, 4))[0]

    def update(emu, a):
        log.append(['u'])
        emu.uc.mem_write(DS * 16 + 0x384c, struct.pack('<I', clock() + 1))

    def answer(emu, a):
        log.append(['d'])
        return answers.pop(0) if len(answers) > 1 else answers[0]

    def roll(emu, a):
        log.append(['r'])
        v = rnd.randrange(0x8000)
        rolls.append(v)
        return v

    def call(name, n, pick=None):
        def effect(emu, a):
            log.append([name, pick(a) if pick else a])
        return effect

    out, lost, reached = [], 0, {}
    e.stub('0845:093a', None, 0, update)
    e.stub('13e8:06a1', None, 0, answer)
    e.stub('154c:000f', None, 1, call('stopSpeech', 1, lambda a: []))
    e.stub('0000:0a6a', None, 0, roll)
    talk = []                               # how many times more the speech routine says a line is playing

    def speaking(emu, a):
        log.append(['s'])
        talk[0] -= 1
        return 2 if talk[0] >= 0 else 0

    e.stub('154c:0136', None, 0, speaking)
    for where, name, n, pick in (('178d:0091', 'loadSound', 1, None), ('178d:015e', 'stopMusic', 0, None),
                                 ('17d6:0006', 'playMusic', 1, None), ('17d6:0123', 'fadeMusic', 0, None)):
        e.stub(where, None, n, call(name, n, pick))
    # the picture loader: (slot, name far, x, y, 10, flags); the drawing: (slot's handle far, frame, x, y, flags, far)
    e.stub('2d5f:0084', None, 7, call('open', 7, lambda a: [a[0], a[1], a[3], a[4], a[6]]))
    e.stub('2d5f:008e', None, 1, call('close', 1))
    for where, n in (('2cef:0020', 2), ('2cef:0025', 2), ('1ebc:0111', 4), ('1ebc:01ec', 0)):
        e.stub(where, None, n, None)
    e.stub('2dfd:002a', None, 7, call('frame', 7, lambda a: [a[2]]))
    e.stub(EXEC, None, 2, call('exec', 2, lambda a: list(struct.unpack('<4H', e.uc.mem_read(a[1] * 16 + a[0] - 2, 8)))))
    e.stub('0845:06f8', None, 1, lambda emu, a: a[0] | (0x1234 << 16))
    e.stub('13e8:0903', None, 7, call('buttons', 7, lambda a: [a[0]] + [a[i] if a[i + 1] else 0xffff for i in (1, 3, 5)]))
    e.stub('2169:062e', None, 0, None)
    e.stub('163d:0004', None, 0, None)

    for k in range(700):
        e.reset()
        code = made_script()
        text = struct.pack('<4H', 8, 10, 12, 14) + b'a\0b\0c\0d\0'
        start = rnd.randrange(1, 1000)
        answers[:] = [0] * rnd.randrange(0, 12) + [rnd.randrange(1, 4)]
        given = list(answers)
        log.clear()
        rolls.clear()
        head = bytearray(CODE)
        struct.pack_into('<6H', head, 0, 0, 0xffff, 0, FUNCS, SLOTS, CODE)
        struct.pack_into('<H', head, 12, CODE + 2 * len(code))
        struct.pack_into('<HH', head, FUNCS + 0x14, S + CODE + 2 * code[0], BUF)
        e.uc.mem_write(BUF * 16 + S, bytes(head) + struct.pack(f'<{len(code)}H', *code) + text)
        e.uc.mem_write(DS * 16 + 0x384c, struct.pack('<I', start))
        e.uc.mem_write(DS * 16 + 0x4bb2, struct.pack('<HH', 0, 0xffff))
        e.uc.mem_write(DS * 16 + 0x213c, bytes(4))
        speech = rnd.choice([None, rnd.randrange(0, 60)])     # speech off, or how long the line lasts
        talk[:] = [speech or 0]
        e.uc.mem_write(DS * 16 + 0x81ff, bytes([speech is not None]))
        e.uc.mem_write(DS * 16 + 0x1e48, struct.pack('<HH', EXEC[1], EXEC[0]) * 17)
        result = e.run('0638:01e5', [S, BUF, 1], count=2000000)
        if result is None or len(log) > 1500:
            lost += 1
            continue
        for n in range(10):
            p = code[n]
            while p and code[p]:
                reached.setdefault(code[p + 2], set()).add(k)
                p += code[p]
        state = bytes(e.uc.mem_read(BUF * 16 + S, CODE))
        out.append({'code': code, 'start': start, 'answers': given, 'speech': speech, 'rolls': list(rolls), 'log': list(log), 'result': result,
                    'end': clock(), 'proc': list(struct.unpack_from('<2H', state, 2))})
    path = HERE / 'vectors' / 'tim.json.gz'
    path.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    names = {}
    for v in out:
        for entry in v['log']:
            names[entry[0]] = names.get(entry[0], 0) + 1
    print(f'{len(out)} scripts, {lost} without verdict, {path.stat().st_size} bytes')
    print('calls', names)
    print('scripts that hold each command', {op: len(s) for op, s in sorted(reached.items())})


if __name__ == '__main__':
    main()

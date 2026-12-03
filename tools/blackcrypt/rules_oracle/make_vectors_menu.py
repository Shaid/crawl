#!/usr/bin/env python3
"""Generate vectors_menu.json.gz: the BlackCrypt main executable's menu screen routines run for real in oracle_menu on the user's BlackCrypt.
  menu   LAB_005F(n) for the menus 1, 2, 3 (the save-slot menu), 4, 6 with the configuration byte 0 / 1: clear, the menu's lines, the border, the fade in, the click wait
         LAB_0057 fed with batches of IntuiMessages (left / right button codes at random positions, item rows and the gaps between them), the fade out, the clear.
  page   LAB_008A (message 10's page) with synthetic text lines, the message word 0 / 1 / 2 and the text passed in the message or as the argument.
  seq    the ending's order: the page (word 1), then menu 3, on one machine (the fade's working palette carries over).
  chain  the game menu's orders (game-rules 28): menus 2 / 3 / 4 / 6 / 1 and pages with word 0 (the click prompt) / 1 on one machine.
The trace is every WaitTOF with FNV-1a hashes of the 48,000-byte bitmap and the shown palette when either changed, the batches Wait() took and the return value: no
pixels, text or colours of the game are stored (the page lines are synthetic).
Usage: make_vectors_menu.py <BlackCrypt> [out]. Deterministic. Evidence: harness. See docs/blackcrypt/amiga/game-rules.md sections 26 and 28."""
import gzip, json, random, re, struct, subprocess, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
EXE = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else str(here / 'vectors_menu.json.gz')
ORACLE = str(here / 'oracle_menu')
rnd = random.Random(0x3E70)

b = open(EXE, 'rb').read()
code = b[40:40 + (struct.unpack('>I', b[20:24])[0] & 0x3fffffff) * 4]
def one(pat):
    m = [x.start() for x in re.finditer(pat, code, re.S)]
    assert len(m) == 1, (pat, m); return m[0]
o00D7 = one(rb'\x41\xFA..\x21\x40\x00\x08\x21\x41\x00\x04\x21\x42\x00\x00\x4E\x75')
o008A = one(rb'\x4E\x55\x00\x00\x48\xE7\x20\x30\x26\x6D\x00\x08')
i = one(rb'\x30\x2D\x00\x08\x60')
while code[i:i + 2] != b'\x4e\x55': i -= 2
o005F = i

def batches(final):
    out = []
    for _ in range(rnd.randrange(0, 5)):
        bt = []
        for _ in range(rnd.choice([1, 1, 1, 2, 3])):
            x = rnd.choice([rnd.randrange(0, 320), rnd.randrange(64, 260)]); y = rnd.choice([rnd.randrange(0, 200), 8 * rnd.randrange(8, 26) + rnd.randrange(8)])
            bt.append((x, y, rnd.choice([0x68, 0x68, 0x68, 0xE8, 0x69])))
        out.append(bt)
    out.append([final]); return out
def bt_str(bs): return ' '.join('B ' + ' '.join(f'{x}:{y}:{c:#x}' for x, y, c in bt) for bt in bs)
def lines():
    return [''.join(rnd.choice('ABCDEFGHIJKLMNOPQRSTUVWXYZ .,!?0123456789') for _ in range(rnd.randrange(1, 32))) for _ in range(rnd.randrange(0, 12))]
def page(word, ptr, ls, bs): return f'page {word} {ptr} ' + ' '.join('L' + s.encode().hex() for s in ls) + ' ' + bt_str(bs)

cases = []
for n in (1, 2, 3, 4, 6):
    for cfg in (0, 1):
        for _ in range(12 if n == 3 else 4):
            row = 8 + 2 * rnd.randrange(0, 6)
            bs = batches((rnd.randrange(72, 256), 8 * row + rnd.randrange(8), 0x68))
            cases.append(dict(kind='menu', menu=n, cfg=cfg, batches=bs, line=f'menu {n} {cfg} ' + bt_str(bs)))
for word in (0, 1, 2):
    for ptr in (0, 1):
        for _ in range(4):
            ls = lines(); bs = batches((rnd.randrange(0, 320), rnd.randrange(0, 200), 0x68))
            cases.append(dict(kind='page', word=word, ptr=ptr, lines=ls, batches=bs, line=page(word, ptr, ls, bs)))
for _ in range(8):
    ls = lines(); b1 = batches((rnd.randrange(0, 320), rnd.randrange(0, 200), 0x68)); cfg = rnd.choice([0, 1])
    b2 = batches((rnd.randrange(72, 256), 8 * (8 + 2 * rnd.randrange(0, 6)) + rnd.randrange(8), 0x68))
    cases.append(dict(kind='seq', cfg=cfg, lines=ls, batches=b1, batches2=b2, line=page(1, 0, ls, b1) + f' ; menu 3 {cfg} ' + bt_str(b2)))

# chain: the game menu's sequences on one machine (game-rules 28): menu 2 -> menu 3 -> the resume page (word 1); menu 2 -> menu 4 -> a failure page (word 0, the prompt)
# -> menu 4 -> menu 2; menu 2 -> the refused-resume page (word 0) -> menu 2; the party dead: menu 6 -> menu 1 -> menu 4 -> the begin page (word 1). Answers are random items.
def pick(n, cfg):
    cnt = {1: 4, 2: 6, 3: 3 if cfg == 0 else 6, 4: 3 if cfg == 0 else 6, 6: 10}[n]
    return batches((rnd.randrange(72, 256), 8 * (8 + 2 * rnd.randrange(0, min(cnt, 6))) + rnd.randrange(8), 0x68))
def any_click(): return batches((rnd.randrange(0, 320), rnd.randrange(0, 200), 0x68))
SHAPES = [['m2', 'm3', 'p1'], ['m2', 'm4', 'p0', 'm4', 'm2'], ['m2', 'p0', 'm2'], ['m6', 'm1', 'm4', 'p1'], ['m6', 'm1', 'm4', 'p0', 'm4', 'p1'], ['m2', 'm3', 'm2', 'm4', 'p1']]
for k in range(24):
    cfg = rnd.choice([0, 1]); calls = []
    for step in SHAPES[k % len(SHAPES)]:
        if step[0] == 'm': calls.append(dict(kind='menu', menu=int(step[1]), cfg=cfg, batches=pick(int(step[1]), cfg)))
        else: calls.append(dict(kind='page', word=int(step[1]), ptr=0, lines=lines(), batches=any_click()))
    line = ' ; '.join(f"menu {c['menu']} {c['cfg']} " + bt_str(c['batches']) if c['kind'] == 'menu' else page(c['word'], 0, c['lines'], c['batches']) for c in calls)
    cases.append(dict(kind='chain', calls=calls, line=line))

out = subprocess.run([ORACLE, EXE, hex(o00D7), hex(o005F), hex(o008A)], input='\n'.join(c['line'] for c in cases) + '\n', capture_output=True, text=True, check=True).stdout.split('\n')
for c, l in zip(cases, out): c['trace'] = l; del c['line']
with gzip.open(OUT, 'wt') as f: json.dump(dict(offsets=dict(lab00D7=o00D7, lab005F=o005F, lab008A=o008A), cases=cases), f, separators=(',', ':'))
print(OUT, len(cases), 'cases', sum(len(c['trace']) for c in cases), 'trace bytes')

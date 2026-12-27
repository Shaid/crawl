"""The monsters' turn as whole timer runs: `0bbc:000a` over thirty records (`0d6c:189f` and everything under it but the
blow itself and what a ranged attack sends out), many runs one after another on the same memory with the party moving
in between. The blocks, walls, kinds and monsters are made up; the program's own constant tables (directions, offsets,
the view's column tables) stay in its image and are read from the user's file on both sides, so none is in a vector.
Calls out (level script, sounds, a door, a blow, a shot) are stubs that note their arguments.

  <python with unicorn> turns.py [worlds]              -> vectors/turns.json.gz
  <python with unicorn> turns.py fights [worlds]       -> vectors/fights.json.gz

`fights` also has the party strike: clicks on a member's weapon (`0ca0:0012`) with made-up item scripts that the
program's own loader and interpreter run (`07bc:047f`, script functions 64, 65, 92, 108, 109, 113), made-up kinds of
thing, experience near the next level and monsters that carry things.

`fights` adds a made-up party and lets the blows through to the program's own routines (to hit, damage, the member's
hit points, falling, the special effects), with the members' timed effects (`0bbc:0143`) run in between and the test
for a lost party (`2cf4` +0x01ba) after each run. One change to the program: `0a21:06fd`'s bar animation, which waits
for a timer interrupt, is jumped over (the test for a conversation at +0x07b3 is made to succeed always).
"""
import os
import random
import gzip
import json
import struct
import sys
from pathlib import Path
from collections import Counter

from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_SI, UC_X86_REG_DS, UC_X86_REG_BP, UC_X86_REG_BX, UC_X86_REG_SP, UC_X86_REG_SS, UC_X86_REG_CS, UC_X86_REG_IP

from oracle import HERE, BUF, DS, SEGS, STACK, X, Emu, addr, emc_args, native_addr, save

rnd = random.Random('lol monster turns')
BLOCKS, ITEMS, MONSTERS, KINDS = 0x8203, 0x1cfd, 0x15fa, 0x1b5e
PARTY, PARTYX, DIR, LEVEL = 0x7fd0, 0x7fd2, 0x7fdf, 0x7fe5
# what of the data segment is compared
DS_PARTS = [(0x1f3b + 16 * 13, 0x1f3b + 16 * 14), (0x20d3, 0x20d5), (0x247d, 0x2481), (0x3842, 0x3845), (0x3e0c, 0x3e10),
            (0x4004, 0x4060), (0x4a9c, 0x4ae4), (0x4d5e, 0x4d62), (0x4d84, 0x4dcc), (BLOCKS, BLOCKS + 0x2800)]
STATES = [0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5, 6, 7, 7, 7, 7, 7, 8, 9, 10, 11, 12, 13, 14, 16]
ROUTINES = dict(tohit='070c:044a', harm='070c:06a3', hurt='070c:07f5', down='070c:0664', special='0d6c:0acc',
                timed='0bbc:0744', poison='0a21:0997', paralyse='54bd:0000', afflict='54bd:007b', notice='0d6c:0109', steer='0d6c:05f4', walk='0d6c:089e', clear='0d6c:059d', move='0d6c:0742',
                attack='0d6c:0f1e', flanked='0d6c:0fea', sidestep='0d6c:1050', chase='0d6c:1183', idle='0d6c:129f',
                standing='0d6c:12fc', fall='0d6c:1354', guard='0d6c:13c5', wander='0d6c:1419', sight='0d6c:156b',
                ranged='0d6c:1630', state='0d6c:0995', click='0ca0:0012', reach='070c:027a', struck='0d6c:0d2a',
                experience='070c:00cf', alarm='0d6c:1383')


CLASS = 0x3000


def main():
    # `items`: fights with the user's own item scripts (from build/, the output goes there too: it holds their bytes)
    own = start_file = None
    if sys.argv[1:2] == ['start']:
        # `start FILE [runs]`: a fight from a state the remake was in (build/, the user's bytes), with other dice
        start_file = json.loads(Path(sys.argv[2]).read_text())
        sys.argv = [sys.argv[0], 'items', *sys.argv[3:]]
    if sys.argv[1:2] == ['items']:
        own = json.loads((HERE.parents[2] / 'build/lol-remake/r17/iteminf.json').read_text())
    # `magic`: fights in which the members also cast
    # `spells`: the same, with the later spells in the list (`SPELLS=2,6`), their own drawing stubbed by name only
    spells = sys.argv[1:2] == ['spells']
    taught = [int(v) for v in os.environ.get('SPELLS', '2,6,5,4,8,9,3').split(',')]
    magic = spells or sys.argv[1:2] == ['magic']
    # `flying`: fights in which things fly: monsters' ranged attacks, throws, script launches and function 117
    flying = sys.argv[1:2] == ['flying']
    fights = own is not None or magic or flying or sys.argv[1:2] == ['fights']
    args = sys.argv[2 if sys.argv[1:2] in (['fights'], ['items'], ['magic'], ['spells'], ['flying']) else 1:]
    worlds = int(args[0]) if args else (90 if flying else 300 if fights else 400)
    e = Emu()
    reached, states, effects, answers = Counter(), Counter(), Counter(), Counter()

    def note(name, pick):
        return lambda emu, a: emu.drawn.append([name, *pick(a)])

    e.stub('0845:046c', None, 1)              # a mark for the picture: the remake redraws every frame
    # (a call with flag 0x400 is the block script being told of a blow: all six arguments matter)
    e.stub('0845:1343', None, 6, lambda emu, a: emu.drawn.append(['blockBlow', *a] if a[1] == 0x400 else ['script', a[0], a[1], a[3]]))
    e.stub('067a:02f5', None, 2, note('sound', lambda a: [a[0], a[1]]))
    e.stub('067a:0401', None, 2, note('cry', lambda a: [a[0]]))
    if fights:
        e.stub('154c:0057', None, 3)
        e.stub('0a21:022b', None, 1)
        e.stub('0845:08a5', None, 6)
        e.stub('0bbc:06d1', None, 3)
        e.stub('0bbc:070e', None, 2)
        e.stub('0a21:05ce', None, 0)
        e.stub(addr_of('2d22:0034'), None, 2)
        e.stub('0845:03d4', None, 1)
        e.stub(addr_of('2d5f:0075'), None, 4)
        e.stub(addr_of('2d56:0034'), None, 0)
        if not spells:
            e.stub(addr_of('2d1b:0043'), None, 0, note('timedEnd', lambda a: []))
        e.stub('067a:027f', None, 2, note('hitSound', lambda a: [a[0], a[1]]))
        if not spells:
            e.stub(addr_of('2d1b:0052'), None, 2, note('barrier', lambda a: []))

        def told(uc, a, size, ud):      # an item's script is being asked: who, which thing, which event
            sp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
            m, item, flags = struct.unpack('<HHH', uc.mem_read(sp + 4, 6))
            e.drawn.append(['itemScript', m, item, flags])
        s, o = addr('07bc:047f')
        e.uc.hook_add(UC_HOOK_CODE, told, None, s * 16 + o, s * 16 + o)
        if flying:      # records are really freed: a note on the way through
            def freed(uc, a, size, ud):
                sp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
                e.drawn.append(['delete', struct.unpack('<H', uc.mem_read(sp + 4, 2))[0]])
            s, o = addr('07bc:044c')
            e.uc.hook_add(UC_HOOK_CODE, freed, None, s * 16 + o, s * 16 + o)
        else:
            e.stub('07bc:044c', None, 1, note('delete', lambda a: [a[0]]))
        s, o = addr('0a21:07b3')
        assert e.uc.mem_read(s * 16 + o, 1) == b'\x74'
        e.uc.mem_write(s * 16 + o, b'\x90\x90')
    else:
        e.stub('070c:044a', None, 3, note('blow', lambda a: [a[0] & 0x7fff]))
    e.stub('13e8:03e9', None, 2, note('door', lambda a: [a[0]]))
    e.stub('0845:04ec', None, 2, lambda emu, a: a[0] | (a[1] << 16))
    e.stub('0845:0631', None, 2)
    # a ranged attack: each kind's first call out names it
    if not flying:
        e.stub('07bc:012d', None, 3, note('shot', lambda a: [a[0]]))
    e.stub('0845:06f8', None, 1)
    e.stub('0845:01c4', None, 3, None if fights else note('shot', lambda a: [3]))
    e.stub('17d6:0006', None, 1, note('shot', lambda a: [1]))
    e.stub(addr_of('2d28:0034'), None, 4)
    if not fights:
        e.stub(addr_of('2d46:0048'), None, 3)
    if not fights:
        e.stub('070c:07f5', None, 5)
    e.stub(addr_of('2da0:002a'), None, 0, note('shot', lambda a: [4]))

    if magic:
        e.stub(addr_of('2ceb:0020'), None, 0)
        e.stub(addr_of('2ceb:0034'), None, 1, note('levels', lambda a: [a[0]]))
        e.stub(addr_of('2ceb:0039'), None, 0, note('pick', lambda a: []))
        # only the lines of the magic routines are recorded (the blows' own lines are not ported)
        def line(emu, a):
            if a[0] in (0x4029, 0x402a, 0x402b, 0x402c, 0x4040, 0x4041, 0x4043, 0x4179, 0x4257, 0x42d0):
                emu.drawn.append(['msg', a[0]])
        e.stub('0845:06f8', None, 1, line)
        e.stub('2169:0945', None, 1)                      # a mouse button put back in the queue
        e.stub(addr_of('2d86:002a'), None, 3)             # the picture of a spell learnt
        # the pictures: screen pages, the animation file, the shapes and the waits between frames
        for where in ('1ebc:00e7', '1ebc:00fe', '1ebc:0111', '1ebc:01ec', '215f:001d', '215f:0003', '2279:025b',
                      '0845:0d5e', '0845:15d9', '0845:08aa', '1dbc:0004', '1e74:000f', '1e59:001d', '1fd6:000a'):
            e.stub(where, None, 1)
        e.stub(addr_of('2dfd:0020'), None, 0, lambda emu, a: (BUF << 16) | 0x5000)
        e.stub(addr_of('2dfd:0025'), None, 0)
        e.stub(addr_of('2dfd:002a'), None, 0)

        # the line for too little magic is shown when the voice says to (no voice is played)
        e.stub('154c:0057', None, 3, lambda emu, a: 1)

        def ticked(uc, a, size, ud):    # the timer interrupt's count of ticks to wait is run down at once
            uc.mem_write(DS * 16 + 0x3850, bytes(4))
        for unit_call, at in (('2d83:0020', 0x35e), ('2d18:002a', 0x5b0), ('2cef:002a', 0x20c)):
            a = addr_of(unit_call)[0] * 16 + at
            e.uc.hook_add(UC_HOOK_CODE, ticked, None, a, a)

    if spells:
        # what the spells' own routines draw with: screen, palettes and files. Only the calls that say what is shown are
        # noted: the file asked for, and each run of an animation or fade (0845:0d5e)
        for where in ('1ef2:001c', '1ef2:02c0', '0845:02c6', '0845:1430', '1dbc:0017', '231c:0008', '231c:0048', '203b:0203'):
            e.stub(where, None, 1)
        e.stub('067a:02c7', None, 0)

        def framed(emu, a):     # a frame drawn by hand (spells 8 and 9)
            if ours(emu):
                emu.drawn.append(['frame', a[2], a[3]])
        e.stub(addr_of('2dfd:002a'), None, 4, framed)
        cloud = addr_of('2d07:0020')[0] * 16 + 0x12c
        e.uc.hook_add(UC_HOOK_CODE, lambda uc, a, size, ud: uc.mem_write(DS * 16 + 0x3850, bytes(4)), None, cloud, cloud)
        for where in ('2d46:0020', '2d46:0025'):
            e.stub(addr_of(where), None, 0, lambda emu, a: BUF << 16)

        def cstring(seg, ofs):
            return bytes(e.uc.mem_read(seg * 16 + ofs, 16)).split(b'\0')[0].decode('latin1')

        # (the two first spells use the same players; only the later spells' own units are noted here)
        units = {addr_of(w)[0] for w in ('2d1b:0020', '2d28:0020', '2d4d:0020', '2d15:0020', '2d07:0020', '2d03:002a')}

        def ours(emu):
            sp = emu.uc.reg_read(UC_X86_REG_SS) * 16 + emu.uc.reg_read(UC_X86_REG_SP)
            return struct.unpack('<H', emu.uc.mem_read(sp + 2, 2))[0] in units

        def loaded(emu, a):
            if ours(emu):
                emu.drawn.append(['load', cstring(a[1], a[0]).lower()])
            return (BUF << 16) | 0x5000
        e.stub(addr_of('2dfd:0020'), None, 2, loaded)

        def shown(emu, a):
            if not ours(emu):
                return
            if a[0] or a[1]:        # an animation: frames to `to`, ticks a frame, place, whether it is taken away after
                emu.drawn.append(['anim', a[2], a[3], a[4], a[5], a[6], a[14]])
            else:                   # a fade of the palette over a number of ticks
                emu.drawn.append(['fade', a[13]])
        e.stub('0845:0d5e', None, 15, shown)

        # spell 3 (unit 2d03): it makes a thing of kind 9 (the program's own routine then), loads eight shapes, takes
        # three small records and draws them itself
        third = addr_of('2d03:002a')[0]

        def from_third(uc):
            sp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
            return struct.unpack('<H', uc.mem_read(sp + 2, 2))[0] == third
        s, o = addr('07bc:012d')
        make = s * 16 + o
        e.uc.hook_del(e.hooks.pop(make))
        plain = e.stubs.pop(make)

        def making(uc, a, size, ud):
            if not from_third(uc):
                e.stubs[make] = plain
                e._stub(uc, a, size, ud)
        e.uc.hook_add(UC_HOOK_CODE, making, None, make, make)
        inner = e.stubs[(lambda p: p[0] * 16 + p[1])(addr('0845:1343'))][2]

        def told_block(emu, a):
            if from_third(emu.uc) and a[1] == 0x20:
                emu.drawn.append(['magicOn', a[0], a[2], a[3]])
            else:
                inner(emu, a)
        e.stub('0845:1343', None, 6, told_block)

        def shape_file(emu, a):
            if from_third(emu.uc):
                emu.drawn.append(['load', cstring(a[1], a[0]).lower()])
        e.stub(addr_of('2ded:002f'), None, 4, shape_file)
        shapes_at = addr_of('2d46:0025')
        e.stub(shapes_at, None, 3, lambda emu, a: (BUF << 16) | (0x7000 + 16 * a[1]))
        taken = []

        def taken_room(emu, a):
            taken.append(0)
            return (BUF << 16) | (0x7400 + 16 * (len(taken) % 3))
        e.stub('203b:0007', None, 3, taken_room)
        e.stub('19c9:0c8e', None, 2, lambda emu, a: emu.drawn.append(['flip']) if from_third(emu.uc) else None)

        def ball(emu, a):
            if not from_third(emu.uc):
                return
            flags = a[6]
            sw, sh = (a[11], a[12]) if flags & 0x1000 else (a[7], a[8])
            emu.drawn.append(['ball', (a[1] - 0x7000) // 16, *[v - 0x10000 if v & 0x8000 else v for v in (a[3], a[4])],
                              flags, sw, sh])
        e.stub('1fd6:000a', None, 13, ball)

        def later(uc, a, size, ud):     # a tick passes while spell 3 waits for it
            at = DS * 16 + 0x384c
            uc.mem_write(at, struct.pack('<I', (struct.unpack('<I', uc.mem_read(at, 4))[0] + 1) & 0xffffffff))
        e.uc.hook_add(UC_HOOK_CODE, later, None, third * 16 + 0x529, third * 16 + 0x529)
        sine_at = addr('19c9:121b')[0] * 16 + 0x530

    for name, where in ROUTINES.items():
        s, o = addr(where)
        e.uc.hook_add(UC_HOOK_CODE, lambda uc, a, size, n: reached.update([n]), name, s * 16 + o, s * 16 + o)
    ends, stray, dropped = Counter(), [], 0
    if flying:
        def hooked(where, fn):
            s, o = addr(where)
            e.uc.hook_add(UC_HOOK_CODE, lambda uc, a, size, ud: fn(uc), None, s * 16 + o, s * 16 + o)

        def stacked(uc, i):
            sp = uc.reg_read(UC_X86_REG_SS) * 16 + uc.reg_read(UC_X86_REG_SP)
            return struct.unpack('<H', uc.mem_read(sp + 4 + 2 * i, 2))[0]
        hooked('0b6b:032f', lambda uc: ends.update(['launch type %d by %s' % (stacked(uc, 0), 'nobody' if stacked(uc, 7) == 0xffff else 'monster' if stacked(uc, 7) & 0x8000 else 'member')]))
        hooked('0b6b:0272', lambda uc: ends.update(['ends by %d' % stacked(uc, 4)]))
        hooked('07bc:047f', lambda uc: ends.update(['item told of flight']) if stacked(uc, 2) == 0x8000 else None)
        # the sum of the eight harms for nobody reads stray memory, which the port cannot reproduce: no verdict
        hooked('070c:0793', lambda uc: stray.append(1) if stacked(uc, 0) == 0xffff else None)
    s, o = addr('0d6c:0b0e')          # the special effect's jump: the kind's number less one is in BX
    e.uc.hook_add(UC_HOOK_CODE, lambda uc, a, size, ud: effects.update([uc.reg_read(UC_X86_REG_BX) + 1]), None,
                  s * 16 + o, s * 16 + o)
    s, o = addr('0d6c:0d72')          # what a kind does when struck: its number less one is in BX
    e.uc.hook_add(UC_HOOK_CODE, lambda uc, a, size, ud: answers.update([uc.reg_read(UC_X86_REG_BX) + 1]), None,
                  s * 16 + o, s * 16 + o)
    s, o = addr_of('2cf4:0025')       # a level is gained (the unit's +0x4b)
    o += 0x4b
    e.uc.hook_add(UC_HOOK_CODE, lambda uc, a, size, ud: answers.update(['level']), None, s * 16 + o, s * 16 + o)
    s, o = addr('0d6c:19a0')

    def at_switch(uc, a, size, ud):
        ss = uc.reg_read(UC_X86_REG_SS) * 16
        bp = uc.reg_read(UC_X86_REG_BP)
        ofs, seg = struct.unpack('<HH', uc.mem_read(ss + bp + 6, 4))
        states.update([uc.mem_read(seg * 16 + ofs + 0x14, 1)[0]])
    e.uc.hook_add(UC_HOOK_CODE, at_switch, None, s * 16 + o, s * 16 + o)

    def kind(k):
        at = KINDS + 0x53 * k
        rec = bytearray(0x53)
        rec[0] = rnd.randrange(2)
        rec[1] = rnd.choice([20, 40, 40, 56, 80])
        struct.pack_into('<H', rec, 0x0a, rnd.choice([0x40, 0x100, 0x180, rnd.randrange(8, 0x400)]))
        struct.pack_into('<HH', rec, 0x14, at + 2, 0x2803 + X.load)
        struct.pack_into('<H', rec, 0x3a, rnd.choice([10, 200, 1000]))
        rec[0x3c] = rnd.choice([0, 0, 1, 1, 2, 3])
        bits = sum(b for b, p in ((1, .25), (2, .3), (8, .08), (0x10, .3), (0x40, .25), (0x80, .5), (0x100, .4),
                                  (0x400, .08), (0x1000, .2)) if rnd.random() < p)
        if flying and rnd.random() < 0.5:       # one that stays where it is and shoots
            bits |= 0x400
        struct.pack_into('<H', rec, 0x3e, bits)
        struct.pack_into('<H', rec, 0x44, rnd.randrange(1, 4))
        for j in range(5):
            struct.pack_into('<H', rec, 0x46 + 2 * j, rnd.choice(
                [0x8005, 0x8006, 0x4007, 0x4008, 0xc009, 0x800a, 0x400b, 0x2001, 1, 3, 4] if flying else
                [0x8005, 0x4007, 0x2001, 1, 4, 7] if fights else [0x8005, 0x4007, 0x2001, 1, 3, 4, 7]))
        rec[0x50] = rnd.choice([0, 5, 9])
        rec[0x51] = rnd.randrange(1, 100)
        if fights:
            # the kind's figures: attack and the share that multiplies a kind of harm, its guard; the eight harms
            for o, choices in ((2, [0x40, 0x100, 0x200]), (4, [0x40, 0x100, 0x200]), (8, [0x40, 0x80, 0x100])):
                struct.pack_into('<H', rec, o, rnd.choice(choices))
            for j in range(8):
                struct.pack_into('<H', rec, 0x18 + 2 * j, rnd.choice([0, 0, 0, 2, 5, 12, 30]))
                struct.pack_into('<H', rec, 0x28 + 2 * j, rnd.choice([0x100, 0x100, 0x80, 0x200, 0, 0xff00, 0xff80]))
            struct.pack_into('<H', rec, 0x38, rnd.choice([0, 5, 20, 200]))
            rec[0x3d] = rnd.choice([0, 5, 20, 100])
            rec[0x4c] = rnd.choice([40, 100, 100, 100])
            rec[0x4d] = rnd.randrange(0, 12)
            rec[0x4e] = rnd.choice([0, 40, 100, 100])
            rec[0x4f] = rnd.randrange(1, 7)
            rec[0x52] = rnd.randrange(1, 100)
        e.poke('fs', at, rec)

    def party():
        if flying:          # every item record free but those given out below
            e.poke('fs', ITEMS, (bytes(15) + b'\x80') * 400)
            for i in range(30):
                it = e.w(SEGS['fs'] * 16 + MONSTERS + 0x2e * i + 0x28)
                if 0 < it < 400:
                    e.poke('fs', ITEMS + 16 * it, bytes(16))
        threshold = lambda level: struct.unpack('<i', bytes(e.uc.mem_read(SEGS['fs'] * 16 + 4 * level, 4)))[0]
        for k in range(4):
            cls = bytearray(0x24)
            struct.pack_into('<HHHHH', cls, 0, 0x100, 0x100, rnd.choice([0x40, 0x100, 0x200]),
                             rnd.choice([0, 20, 100, 400]), rnd.choice([0x40, 0x100, 0x180]))
            e.poke('fs', CLASS + 0x30 * k, cls)
        here = rnd.choice([1, 1, 2, 3, 4])
        items = rnd.sample(range(40, 120), 44)
        for m in range(4):
            r = bytearray(0x82)
            if m < here:
                struct.pack_into('<H', r, 0, 1 | rnd.choice([0, 0, 0, 0, 8, 0x80, 0x100, 0x1000, 0x40, 4]))
            r[0x0d] = rnd.randrange(4)
            r[0x10] = rnd.randrange(8)
            r[0x11] = rnd.choice([0, 0, 2, 6])
            r[0x12] = rnd.randrange(1, 90)
            struct.pack_into('<HH', r, 0x13, CLASS + 0x30 * m, 0x2803 + X.load)
            hp = rnd.choice([1, 8, 25, 60, 200])
            for o, v in ((0x37, rnd.choice([0, 10, 80, 300])), (0x39, hp if rnd.random() < 0.9 else 0), (0x3b, hp + rnd.choice([0, 20])),
                         (0x3d, rnd.choice([0, 5, 30])), (0x3f, 40), (0x44, rnd.choice([0, 0, 0, 3])),
                         *((0x27 + 2 * j, rnd.choice([0x100, 0x100, 0x80, 0x200, 0, 0xff00, 0xff80])) for j in range(8)),
                         (0x46, 0x100), (0x48, rnd.choice([0x80, 0x100, 0x200])), (0x4c, rnd.choice([0, 5, 40]))):
                struct.pack_into('<H', r, o, v)
            for i in range(11):
                if rnd.random() < (0.45 if i < 4 else 0.35):
                    it = items.pop()
                    struct.pack_into('<H', r, 0x50 + 2 * i, it)
                    rec = bytearray(16)
                    struct.pack_into('<H', rec, 0x0c, rnd.choice([1, 7, 30, 0xe1, 0xe5, 0xe6]) if rnd.random() < 0.3 else rnd.randrange(1, 60))
                    if own and rnd.random() < 0.8:
                        struct.pack_into('<H', rec, 0x0c, rnd.choice(own['weapons']))
                    e.poke('fs', ITEMS + 16 * it, rec)
            r[0x67] = rnd.choice([0, 2, 5, 9])
            for i in range(3):                  # skills, their additions and the experience towards the next level
                level = rnd.randrange(0, 8)
                r[0x66 + i] = level if i != 1 else r[0x67] % 8
                r[0x69 + i] = rnd.choice([0, 0, 1, 4])
                struct.pack_into('<i', r, 0x6c + 4 * i, threshold(r[0x66 + i]) - rnd.choice([1, 5, 40, 100000]))
            for i in range(5):
                if rnd.random() < 0.25:
                    r[0x7d + i] = rnd.randrange(1, 9)
                    r[0x78 + i] = rnd.choice([1, 2, 3, 6])
            e.poke('fs', 0x362d + 0x82 * m, r)
        e.poke('fs', 0x32, struct.pack('<4H', *(rnd.choice([0x80, 0x100, 0x200]) for _ in range(4))))
        e.poke('fs', 0x3e, struct.pack('<4H', *(rnd.choice([0x80, 0x100, 0x200]) for _ in range(4))))
        e.poke('ds', 0x20d1, struct.pack('<H', 0xffff))
        # the kinds of thing: which script function (+7) and what a monster's skin may answer to (+10)
        kinds = bytearray(13 * 256)
        for k in range(256):
            kinds[13 * k + 7] = rnd.choice([0, 0, 1, 1, 0xff])
            kinds[13 * k + 10] = rnd.randrange(8) | rnd.choice([0, 0x40])
            if own:
                u = own['kinds'][k] if k < len(own['kinds']) else [0xff, 0]
                kinds[13 * k + 7], kinds[13 * k + 10] = (u[0] if u[0] in own['fits'] else 0xff), u[1]
        if flying:          # what a kind does in the air: 0x1000 its own pictures, 0x4000 it reaches everyone
            for k in range(256):
                struct.pack_into('<H', kinds, 13 * k + 3, rnd.choice([0, 0, 0x1000, 0x1000, 0x4000, 0x5000, 0x180a, 0x40, 8]))
        e.poke('buf', 0x4000, kinds)
        e.poke('ds', 0x7fb2, struct.pack('<HH', 0x4000, BUF))
        # the items' scripts, loaded as the program holds them (the structure at fs:35fd)
        code, order = [], []
        for fn in range(4):
            if fn == 2:
                order.append(0xffff)
                continue
            order.append(len(code))
            code += weapon(len(code), flying and fn == 1)
        e.poke('buf', 0x1000, struct.pack(f'>{len(code)}H', *code))
        e.poke('buf', 0x3000, struct.pack('<4H', *order))
        e.poke('fs', 0x35fd + 4, struct.pack('<HHHH', 0x1000, BUF, 0x3000, BUF))
        e.poke('fs', 0x35fd + 0xe, struct.pack('<HH', 0x600, BUF))
        natives = bytearray(4 * 192)
        if own:
            code = list(struct.unpack(f'>{len(own["code"]) // 4}H', bytes.fromhex(own['code'])))
            order = own['order']
            e.poke('buf', 0x1000, struct.pack(f'>{len(code)}H', *code))
            e.poke('buf', 0x3000, struct.pack(f'<{len(order)}H', *order))
            e.poke('fs', 0x35fd + 4, struct.pack('<HHHH', 0x1000, BUF, 0x3000, BUF))
        for k in (3, 12, 18, 19, 20, 64, 65, 74, 87, 92, 108, 109, 113, 181) if own else (64, 65, 92, 108, 109, 113):
            seg, off = native_addr(k)
            struct.pack_into('<HH', natives, 4 * k, off, seg)
        e.uc.mem_write(BUF * 16 + 0x600, bytes(natives))
        extra = dict(flags=[struct.unpack_from('<H', kinds, 13 * k + 3)[0] for k in range(256)]) if flying else {}
        return dict(**extra, kinds=[[kinds[13 * k + 7], kinds[13 * k + 10]] for k in range(256)], code=struct.pack(f'>{len(code)}H', *code).hex(),
                    order=order)

    def weapon(start, plain=False):
        """a made-up script of a weapon: its event word, a roll to hit, some harm and the hurt"""
        push = lambda v: [0x2300, v]
        var = lambda i: [0x4500 | i]
        call = lambda n, args: [0x4e00 | n, 0x4c00 | args]
        ret, store = [0x4200], lambda i: [0x4900 | i]
        skill, kind = rnd.randrange(3), rnd.choice([0, 1, 2, 2, 3, 3, 4, 0x80, 0x83, 0x84, 0x87])
        out = [rnd.choice([0x8400] * 8 + [0x400, 0x8000] if flying else [0x400] * 9 + [0x80])]
        out += push(skill) + var(3) + var(1) + call(64, 3) + ret + store(10) + var(10)
        jump = len(out)
        out += [0x2f00, 0]
        # `plain`: no sum of the eight harms, which for nobody's attacker reads stray memory
        how = rnd.randrange(2, 5) if plain else rnd.randrange(5)
        # in flight the target can be a member, whose number a monster's field would take for an empty slot
        how = 4 if flying and how == 3 else how
        if how <= 1:                                        # as the game's scripts have it
            out += var(10) + var(3) + var(1) + call(108, 3) + ret + call(109, 1) + ret + store(11)
        elif how == 2:
            out += var(10) + push(rnd.choice([0, 1, 5, 7, 0x80])) + push(rnd.choice([5, 30, 200])) + var(3) + var(1) + call(113, 5) + ret + store(11)
        elif how == 3:                                      # a monster's field stands for the harm
            out += push(rnd.randrange(10)) + var(3) + call(92, 2) + ret + store(11)
        else:
            out += push(rnd.choice([0, 1, 3, 20, 400, 0xfffb])) + store(11)
        target = var(3) if rnd.random() < 0.9 else push(rnd.choice([0, 0xffff]))
        out += push(kind) + push(skill) + var(1) + var(11) + target + call(65, 5)
        out[jump + 1] = start + len(out)
        return out + [0x4202]

    def face_a_monster():
        here = e.w(DS * 16 + PARTY)
        for d in rnd.sample(range(4), 4):
            ahead = (here + e.w(DS * 16 + 0x2236 + 2 * d)) & 0x3ff
            if e.w(DS * 16 + BLOCKS + 10 * ahead + 4) & 0x8000:
                return e.poke('ds', DIR, [d])

    def point(bx, by):
        pick = lambda: rnd.choice([0x80, 0x80, 0x80, 0x40, 0xc0, 0x60, 0xa0, 0x00])
        return ((bx & 31) << 8) | pick(), ((by & 31) << 8) | pick()

    def place_party(px, py):
        e.poke('ds', PARTY, struct.pack('<H', py * 32 + px))
        x, y = ((px << 8) | rnd.choice([0x80, 0x80, 0x40, 0xc0])), ((py << 8) | rnd.choice([0x80, 0x80, 0x40, 0xc0]))
        e.poke('ds', PARTYX, struct.pack('<HH', x, y))

    def walls_of(b, odds):
        wall = bytes(rnd.randrange(1, 12) if rnd.random() < odds else 0 for _ in range(4))
        e.poke('ds', BLOCKS + 10 * b, wall)

    def world():
        px, py = rnd.randrange(8, 24), rnd.randrange(8, 24)
        place_party(px, py)
        e.poke('ds', DIR, [rnd.randrange(4)])
        e.poke('ds', LEVEL, [rnd.choice([1, 2, 5, 0x1d])])
        e.poke('ds', 0x7fda, [rnd.getrandbits(8), 0])
        e.poke('ds', 0x7fd6, [rnd.choice([0, 0, 1]), 0])
        e.poke('ds', 0x3e0c, struct.pack('<I', rnd.getrandbits(32)))
        e.poke('ds', 0x3842, bytes(rnd.getrandbits(8) for _ in range(3)))
        e.poke('ds', 0x247d, struct.pack('<HH', rnd.randrange(2), rnd.randrange(11)))
        for w in range(12):
            e.poke('ds', 0x531e + w, [0 if not w else rnd.choice([1, 2, 3, 3, 8, 9, 0x10, 0x23, 0x21, 0x20])])
            e.poke('ds', 0x53be + w, [0 if not w else rnd.choice([0, 1, 1, 2])])
            e.poke('ds', 0x536e + w, [rnd.choice([0, 0, 0, 1])])
            e.poke('fs', 0x56 + w, [rnd.choice([0, 5, 5, 1])])
        # what the party's last view left in the column cache
        e.poke('ds', 0x4ae8, struct.pack('<H', rnd.randrange(4)))
        cache = b''.join(struct.pack('<HH', rnd.randrange(0, 12), rnd.randrange(8, 23)) if rnd.random() < 0.15 else b'\xff\xff\0\0'
                         for _ in range(18))
        e.poke('ds', 0x4a9c, cache)
        odds = rnd.choice([0, 0, 0, 0, 0.03, 0.15] if flying else [0, 0, 0.03, 0.1, 0.2])
        area = [(py + r) * 32 + px + c for r in range(-3, 4) for c in range(-3, 4)]
        for b in area:
            if rnd.random() < 0.6:
                walls_of(b, odds)
        e.poke('fs', 0x2c, struct.pack('<4H', *(rnd.choice([0x80, 0x100, 0x200]) for _ in range(4))))
        e.poke('fs', 0x38, struct.pack('<4H', *(rnd.choice([0x80, 0x100, 0x200]) for _ in range(4))))
        for k in range(3):
            kind(k)
        lists = {}
        n = rnd.choice([1, 2, 3, 4, 6, 8, 10])
        chosen = rnd.sample(range(30), n)
        for i in range(30):
            if i not in chosen:
                e.poke('fs', MONSTERS + 0x2e * i + 0x14, [0x10])
        hunting = rnd.random() < (0.85 if fights else 0.4)
        items = rnd.sample(range(1, 40), 10)
        for i in chosen:
            bx, by = px + rnd.randrange(-3, 4), py + rnd.randrange(-3, 4)
            if flying and rnd.random() < 0.5:                     # down a line from the party, out of reach of a blow
                bx, by = rnd.choice([(px, py + rnd.choice([-3, -2, 2, 3])), (px + rnd.choice([-3, -2, 2, 3]), py)])
            elif rnd.random() < (0.7 if fights else 0.35):
                bx, by = px + rnd.choice([0, 0, 1, -1]), py + rnd.choice([1, -1, 0, 0])
                if rnd.random() < 0.7 and bx != px and by != py:
                    by = py
            if (bx, by) == (px, py):
                by += 1
            b = by * 32 + bx
            rec = bytearray(0x2e)
            x, y = point(bx, by)
            struct.pack_into('<HHH', rec, 0, 0, 0, 2)
            near = abs(bx - px) + abs(by - py) == 1
            face = {(0, 1): 0, (-1, 0): 2, (0, -1): 4, (1, 0): 6}.get((bx - px, by - py))
            if near and rnd.random() < 0.5:
                x = (x & 0xff00) | rnd.choice([0x80, 0x80, 0xc0 if bx < px else 0x40])
                y = (y & 0xff00) | rnd.choice([0x80, 0x80, 0xc0 if by < py else 0x40])
            struct.pack_into('<HHH', rec, 5, b, x, y)
            line = None
            if flying and (b % 32 == px or b // 32 == py):
                line = {(0, 1): 0, (-1, 0): 2, (0, -1): 4, (1, 0): 6}[((bx > px) - (bx < px), (by > py) - (by < py))]
            struct.pack_into('<HH', rec, 0x0c, *(point(bx, by) if rnd.random() < 0.5 else point(bx + rnd.randrange(-2, 3), by + rnd.randrange(-2, 3))))
            if rnd.random() < 0.3:
                struct.pack_into('<HH', rec, 0x0c, x, y)
            state = 7 if hunting and rnd.random() < 0.7 else rnd.choice(STATES)
            if near and rnd.random() < 0.3:
                state = rnd.choice([5, 8])
            if fights and near and rnd.random() < 0.6:
                state = 7
            rec[0x10] = rnd.randrange(8)
            rec[0x0b] = rnd.randrange(4)
            rec[0x13] = rnd.randrange(4)
            rec[0x14] = state
            rec[0x15] = rnd.choice([0, 0, 1, 2, 3, 6, 13])
            rec[0x16] = i
            rec[0x17] = rnd.randrange(8) if rnd.random() < 0.4 else rnd.choice([0, 2, 4, 6])
            rec[0x18] = rec[0x17] >> 1 if rnd.random() < 0.8 else rnd.randrange(4)
            if near and rnd.random() < (0.9 if fights else 0.6):
                rec[0x17] = face
                rec[0x18] = face >> 1
            if line is not None and rnd.random() < 0.8:       # it looks along the line to the party
                rec[0x14], rec[0x17], rec[0x18] = 7, line, line >> 1
            struct.pack_into('<H', rec, 0x19, rnd.choice([0, 0, 0, 0, 2, 8, 0x10, 0x20, 0x23]))
            struct.pack_into('<H', rec, 0x1b, rnd.choice([0, 0, 0, 0, 5, 0x8005]))
            struct.pack_into('<H', rec, 0x1d, rnd.choice([1, 5, 50, 900]))
            rec[0x1f] = rnd.randrange(3)
            struct.pack_into('<HH', rec, 0x21, KINDS + 0x53 * rnd.randrange(3), 0x2803 + X.load)
            rec[0x25] = rnd.choice([0, 2, 5, 0xff, 0xff] if flying else [0, 0, 0, 0, 1, 2, 3, 0xff])
            rec[0x26] = rnd.randrange(3)
            rec[0x27] = rnd.choice([0, 0, 1, 2])
            if rnd.random() < 0.3 and items:
                it = items.pop()
                e.poke('fs', ITEMS + 16 * it, bytes(16))
                struct.pack_into('<H', rec, 0x28, it)
            e.poke('fs', MONSTERS + 0x2e * i, rec)
            lists.setdefault(b, []).append(i)
        for b, ids in lists.items():
            for k, i in enumerate(ids):
                e.poke('fs', MONSTERS + 0x2e * i, struct.pack('<H', 0x8000 | ids[k + 1] if k + 1 < len(ids) else 0))
            e.poke('ds', BLOCKS + 10 * b + 4, struct.pack('<HHBB', 0x8000 | ids[0], 0, 5, 0))
        return px, py, area, odds

    def begin(made):
        """the state itself over the party just made: the bytes it has changed from the program's file"""
        e.reset()
        kinds = bytearray(13 * 256)
        for k, (fn, byte) in enumerate(start_file['kinds'][:256]):
            kinds[13 * k + 7], kinds[13 * k + 10] = fn, byte
        party_kinds = start_file['kinds']
        e.poke('buf', 0x4000, kinds)
        e.poke('buf', 0x1000, struct.pack(f'>{len(own["code"]) // 4}H', *struct.unpack(f'>{len(own["code"]) // 4}H', bytes.fromhex(own['code']))))
        e.poke('buf', 0x3000, struct.pack(f'<{len(own["order"])}H', *own['order']))
        for seg, ofs, h in start_file['state']:
            e.poke(seg, ofs, bytes.fromhex(h))
        e.poke('ds', 0x7fb2, struct.pack('<HH', 0x4000, BUF))
        e.poke('fs', 0x35fd + 4, struct.pack('<HHHH', 0x1000, BUF, 0x3000, BUF))
        e.poke('fs', 0x35fd + 0xe, struct.pack('<HH', 0x600, BUF))
        # the members' class pointers hold the file's segment numbers in the remake; the loader would add its own
        for at in [0x362d + 0x82 * m + 0x15 for m in range(4)]:
            seg = e.w(SEGS['fs'] * 16 + at)
            if seg:
                e.poke('fs', at, struct.pack('<H', seg + X.load))
        e.poke('ds', 0x3842, bytes(rnd.getrandbits(8) for _ in range(3)))     # the two generators
        e.poke('ds', 0x3e0c, bytes(rnd.getrandbits(8) for _ in range(4)))
        natives = bytearray(4 * 192)
        for k in (3, 12, 18, 19, 20, 64, 65, 74, 87, 92, 108, 109, 113, 181):
            seg, off = native_addr(k)
            struct.pack_into('<HH', natives, 4 * k, off, seg)
        e.uc.mem_write(BUF * 16 + 0x600, bytes(natives))
        made['members'] = 1
        made['kinds'] = party_kinds

    out, lost = [], 0
    for _ in range(worlds):
        e.reset()
        e.drawn = []
        if start_file:
            made = party()
            px = py = area = odds = None
            begin(made)
        else:
            px, py, area, odds = world()
            made = party() if fights else {}
            if spells:      # the palettes the freeze swaps, kept out of the way
                e.poke('ds', 0x4bcc, struct.pack('<HH', 0x6000, BUF))
                e.poke('ds', 0xadea, struct.pack('<HH', 0x6400, BUF))
                e.poke('ds', 0x540e, struct.pack('<HH', 0x6800, BUF))
                made['spells'] = 1
                # free records for the thing spell 3 makes
                for i in range(200, 260):
                    e.poke('fs', ITEMS + 16 * i, bytes(15) + b'\x80')
                # spell 3's harm, sounds and bursting frames, the sine table and the heads of its shapes: all made up
                sine = [rnd.randrange(-32767, 32768) for _ in range(256)]
                e.uc.mem_write(sine_at, struct.pack('<256h', *sine))
                made['sine'] = struct.pack('<256h', *sine).hex()
                heads = [[rnd.randrange(8, 120), rnd.randrange(8, 200)] for _ in range(8)]
                for i, (hh, ww) in enumerate(heads):
                    e.uc.mem_write(BUF * 16 + 0x7000 + 16 * i, struct.pack('<HBH', 0, hh, ww))
                made['heads'] = heads
                # the program's tables of these spells are written over with made-up numbers, so that no vector holds
                # a number of the user's program: harm, dice, the freeze's time, sounds, frames of the pictures
                w16 = lambda values: struct.pack(f'<{len(values)}H', *values)
                e.poke('ds', 0x08c6, w16([rnd.randrange(1, 200) for _ in range(4)]))
                e.poke('ds', 0x08be, w16([rnd.randrange(1, 200) for _ in range(4)]))
                frame = lambda: rnd.choice([0xff] + list(range(8)))
                e.poke('ds', 0x08ae, [frame() for _ in range(6)])
                e.poke('ds', 0x08b4, [frame() for _ in range(6)])
                e.poke('ds', 0x0b46, w16([rnd.randrange(1, 90) for _ in range(3)]))
                e.poke('ds', 0x0b4e, [rnd.randrange(1, 120) for _ in range(4)])
                e.poke('ds', 0x0b53, [rnd.randrange(1, 9) for _ in range(4)])
                e.poke('ds', 0x0b58, [rnd.randrange(2, 30) for _ in range(4)])
                e.poke('ds', 0x0b5d, [rnd.randrange(0, 60) for _ in range(4)])
                e.poke('ds', 0x0c8a, w16([rnd.randrange(1, 200) for _ in range(4)]))
                e.poke('ds', 0x0ff8, w16([rnd.randrange(1, 250) for _ in range(4)]))
                e.poke('ds', 0x0a66, w16([rnd.randrange(1, 200) for _ in range(2)]))
                for k in range(4):
                    e.poke('ds', 0x0a54 + 4 * k, w16([rnd.randrange(30), rnd.randrange(30)]))
                    e.poke('ds', 0x0c70 + 4 * k, [rnd.randrange(1, 12), 0])
                    e.poke('ds', 0x0c72 + 4 * k, w16([rnd.randrange(1, 200)]))
                    e.poke('ds', 0x0fc4 + 10 * k, w16([rnd.randrange(30) for _ in range(4)] + [rnd.randrange(1, 200)]))
        if fights:
            made['members'] = sum(1 for m in range(4) if e.w(SEGS['fs'] * 16 + 0x362d + 0x82 * m) & 1)
        start = [p for p in e.inputs if p[0] != 'buf']
        known = (taught + [0, 1] if spells else [0, 1])[:7]
        if magic:       # the two spells the first levels give, and the healing pictures taken as loaded
            e.poke('ds', 0x81f2, (known + [0xff] * 7)[:7])
            e.poke('ds', 0x0b0a, struct.pack('<H', 1))
            e.uc.mem_write(BUF * 16 + 0x5000, struct.pack('<6H', 0, 7, 0, 0, 32, 32))
            start = [p for p in e.inputs if p[0] != 'buf']
        steps, first, waiting, walled = [], rnd.randrange(2), False, None
        for t in range(int(os.environ.get("STEPS", 420)) if start_file else 96 if flying else 48 if fights else 24):
            e.inputs, e.drawn = [], []
            if t and not start_file and rnd.random() < 0.2:
                dx, dy = rnd.choice([(1, 0), (-1, 0), (0, 1), (0, -1)])
                px, py = min(30, max(1, px + dx)), min(30, max(1, py + dy))
                place_party(px, py)
                e.poke('ds', DIR, [rnd.randrange(4)])
            if not start_file and rnd.random() < 0.05:
                walls_of(rnd.choice(area), 0.5)
            arg = (first + t) & 1
            if fights and t % 5 == 4:
                arg = 2
            if flying:
                arg = rnd.choice([first, 1 - first] * 4 + [13] * 14 + [14] * 4 + [4] * 2 + [15] * 2 + [16, 17, 2])
            member = None
            if start_file:      # as the clock has them: the two monster timers every 6 ticks, the members' every 15
                arg = (0, 1, 0, 1, 2, 0, 1, 0, 1, 0, 1, 2, 4)[t % 13]
            if start_file and t % 13 == 12:
                arg, member = 4, 0
                e.poke('buf', 0x238, struct.pack('<H', member))
            elif fights and not start_file and (arg == 4 if flying else t % 3 == 1):
                arg, member = 4, rnd.randrange(made['members'])
                at = 0x362d + 0x82 * member
                flags = e.w(SEGS['fs'] * 16 + at)
                if rnd.random() < 0.8:
                    e.poke('fs', at, struct.pack('<H', flags & ~0x314c))
                if rnd.random() < 0.85:
                    face_a_monster()
                e.poke('buf', 0x238, struct.pack('<H', member))
            how = None
            if walled:                          # the wall of the step before is taken away again
                e.poke('ds', walled[0], walled[1])
                walled = None
            if magic and waiting:               # the choice of who is healed, or giving it up
                member = None
                if rnd.random() < 0.75:
                    arg, how = 7, [rnd.randrange(made['members'])]
                    e.poke('buf', 0x238, struct.pack('<H', how[0]))
                else:
                    arg, how = 7, [-1]
                waiting = False
            elif magic and arg == 4 and rnd.random() < (0.75 if spells else 0.65):
                arg = 6 if rnd.random() < 0.75 else 8
                power, at = rnd.randrange(4), 0x362d + 0x82 * member
                line = rnd.randrange(2)
                if spells:
                    line = rnd.randrange(len(taught)) if rnd.random() < 0.85 else rnd.randrange(len(known))
                    if rnd.random() < 0.7:
                        face_a_monster()
                e.poke('ds', 0x7fd9, [line])
                e.poke('ds', 0x2f12, struct.pack('<H', 0x90 + 8 * power + rnd.randrange(8)))
                e.poke('fs', at + 0x3d, struct.pack('<HH', rnd.choice([0, 8, 15, 30, 80, 200, 200] if spells else [0, 3, 5, 12, 30, 70, 200]), rnd.choice([30, 80, 200])))
                how = [member, power]
                if spells:
                    how.append(known[line])
                if rnd.random() < 0.15:         # a mark that stops a spell stands on the block ahead
                    ahead = (e.w(DS * 16 + PARTY) + e.w(DS * 16 + 0x2236 + 2 * e.w(DS * 16 + DIR) % 8)) & 0x3ff
                    at9 = BLOCKS + 10 * ahead + 9
                    walled = (at9, bytes(e.uc.mem_read(DS * 16 + at9, 1)))
                    e.poke('ds', at9, [walled[1][0] | 0x10])
                member = None
            if spells and rnd.random() < 0.05:        # the dark level, and the two other levels the spells ask about
                e.poke('ds', LEVEL, [rnd.choice([0x0b, 0x0b, 0x0b, 0x16, 0x1d, 2])])
            if spells and rnd.random() < 0.08:        # a freeze about to end
                at = 0x362d + 0x82 * rnd.randrange(made['members'])
                e.poke('fs', at + 0x7d, [8])
                e.poke('fs', at + 0x78, [1])
                e.poke('ds', 0x8080, [rnd.choice([0, 4, 4, 5]), 0])
                arg = 2
                member = how = None
            if spells and arg == 4 and rnd.random() < 0.15:        # a blow at a mark on the square ahead
                ahead = (e.w(DS * 16 + PARTY) + e.w(DS * 16 + 0x2236 + 2 * e.w(DS * 16 + DIR) % 8)) & 0x3ff
                at9 = BLOCKS + 10 * ahead + 9
                e.poke('ds', at9, [e.uc.mem_read(DS * 16 + at9, 1)[0] | 0x10])
            e.uc.mem_write(STACK * 16 + 0xc000, bytes(0x3000))
            run = (lambda: e.run('0ca0:06cb', [0x200, BUF], count=3000000)) if arg == 6 else (
                lambda: e.run('0ca0:0662', [0x200, BUF], count=3000000)) if arg == 8 else (
                lambda: e.run(addr_of('2d8a:0034') if how[0] >= 0 else addr_of('2d8a:002f'), [0x200, BUF], count=3000000)) if arg == 7 else (
                lambda: e.run('0ca0:0012', [0x200, BUF], count=3000000)) if arg == 4 else (
                lambda: e.run('0bbc:0143', [], count=3000000)) if arg == 2 else (lambda: e.run('0bbc:000a', [arg], count=3000000))
            if arg == 13:
                run = lambda: e.run('0bbc:040b', [], count=3000000)
            elif arg in (14, 15, 16, 17):
                run = lambda: special(e, arg, made, px, py, area, how)
                if arg == 14:       # something in the hand, and somebody shown
                    item = fresh_item(e)
                    e.poke('ds', 0x8048, struct.pack('<H', item if rnd.random() < 0.9 else 0))
                    e.poke('ds', 0x7fe3, [rnd.randrange(made['members'])])
                    e.poke('ds', DIR, [rnd.randrange(4)])
                    e.poke('ds', 0x7fd6, [rnd.choice([0] * 9 + [1]), 0])
                elif arg == 15:
                    b = rnd.choice(area)
                    way = rnd.randrange(4)
                    if rnd.random() < 0.6:      # down a line at the party, from a few squares off
                        here = e.w(DS * 16 + PARTY)
                        b = (here - rnd.choice([1, 2, 3]) * struct.unpack('<h', bytes(e.uc.mem_read(DS * 16 + 0x2236 + 2 * way, 2)))[0]) & 0x3ff
                    who = rnd.choice(['member', 'monster', 0xffff, 0xffff])
                    how = [rnd.randrange(2), fresh_item(e, who == 0xffff), b, rnd.choice([0x80, 0x40, 0xc0, rnd.randrange(256)]),
                           rnd.choice([0x80, 0x40, 0xc0, rnd.randrange(256)]), rnd.choice([0, 8, 12, 12]),
                           way, 0, who]
                    # an owner that is there: a to-hit roll divides by its figure
                    if how[8] == 'member':
                        how[8] = rnd.randrange(made['members'])
                    elif how[8] == 'monster':
                        how[8] = 0x8000 | rnd.choice([i for i in range(30) if e.w(SEGS['fs'] * 16 + MONSTERS + 0x2e * i + 0x21)])
                elif arg == 16:
                    full = [b for b in area if e.w(DS * 16 + BLOCKS + 10 * b + 4)]
                    how = [rnd.choice(full or area), rnd.choice(area), rnd.choice([e.uc.mem_read(DS * 16 + LEVEL, 1)[0]] * 3 + [7]),
                           rnd.randrange(2), rnd.randrange(2), rnd.choice([1, 1, 0])]
                run = lambda: special(e, arg, made, px, py, area, how)
            stray.clear()
            if run() is None:
                if magic or flying:
                    print('no verdict at', arg, how, hex(e.uc.reg_read(UC_X86_REG_CS) - X.load), hex(e.uc.reg_read(UC_X86_REG_IP)), getattr(e, 'why', None))
                lost += 1
                break
            if stray:
                dropped += 1
                break
            parts = DS_PARTS + ([(0x20d1, 0x20d3), (0x7fe3, 0x7fe4)] if fights else [])
            if flying:
                parts += [(0x4dcc, 0x4e54), (0x8048, 0x804a), (0x7fb6, 0x7fb8)]
            if magic:
                parts += [(0x23ba, 0x23bc), (0x4d78, 0x4d84), (0x81f2, 0x81f9)]
                waiting = arg == 6 and any(c[0] == 'pick' for c in e.drawn)
            if spells:
                parts += [(0x0b44, 0x0b46), (0x8080, 0x8082), (0x0c6e, 0x0c70), (0x0a6c, 0x0a6e), (0x0ff6, 0x0ff8), (0x2144, 0x2146), (0x7fb6, 0x7fb8), (0x4b02, 0x4b12), (0x08ba, 0x08bc)]
            w = [c for c in e.changes() if c[0] == 'fs' or c[0] == 'ds' and any(a <= c[1] < b for a, b in parts)]
            step = dict(a=arg, i=[p for p in e.inputs if p[0] != 'buf'], w=w, c=e.drawn)
            if member is not None:
                step['m'] = member
            if how is not None:
                step['h'] = how
            if fights:
                e.drawn = []
                step['lost'] = e.run(addr_of('2cf4:0020'), [0], count=300000)
                assert step['lost'] is not None
                if step['lost']:
                    steps.append(step)
                    break
            steps.append(step)
            if magic and not spells and t % 5 == 2:
                # a script function of a thing's script, with made-up values
                e.inputs, e.drawn = [], []
                k, m = rnd.choice([97, 97, 171, 173, 173, 84, 167]), rnd.randrange(made['members'])
                held = [e.w(SEGS['fs'] * 16 + 0x362d + 0x82 * m + 0x50 + 2 * j) for j in range(11)]
                values = {97: [m if rnd.random() < 0.8 else 0xffff, rnd.choice([0, 1, 2, 3, 5, 30, 200]), rnd.randrange(2), rnd.randrange(2)],
                          171: [rnd.choice([i for i in held if i] + [0, 0xffff, 5]), rnd.choice([4, 15, 15, 2]), rnd.randrange(0x10000)],
                          173: [m if rnd.random() < 0.6 else 0x10000 - 1 - m, rnd.randrange(2), rnd.randrange(4)],
                          84: [m, rnd.randrange(8), rnd.randrange(4)],
                          167: [rnd.randrange(1024), rnd.randrange(4)]}[k]
                if k == 171 and values[1] == 4:     # a kind the made-up table has
                    values[2] = rnd.randrange(1, 60)
                if values[0] == 0xffff and k == 97 and not values[3]:
                    values[0] = m
                e.poke('fs', 0x362d + 0x82 * m + 0x3d, struct.pack('<H', rnd.choice([0, 5, 30, 90])))
                emc_args(e, values)
                pokes = [p for p in e.inputs if p[0] != 'buf']
                e.uc.mem_write(STACK * 16 + 0xc000, bytes(0x3000))
                r = e.run(native_addr(k), [0, BUF], count=3000000)
                assert r is not None, (k, values)
                w = [c for c in e.changes() if c[0] == 'fs' or c[0] == 'ds' and any(a <= c[1] < b for a, b in parts)]
                steps.append(dict(a=11, h=[k, *values], r=r, i=pokes, w=w, c=e.drawn, lost=0))
            if magic and not spells and t % 5 == 0:
                # the functions of a thing's script that answer about or change a member or a square
                e.inputs, e.drawn = [], []
                k, m = rnd.choice([62, 115, 150, 158, 158, 170]), rnd.randrange(made['members'])
                at = 0x362d + 0x82 * m
                alive = [i for i in range(30) if e.w(SEGS['fs'] * 16 + MONSTERS + 0x2e * i + 0x21)]
                full = [b for b in range(1024) if e.w(DS * 16 + 0x8207 + 10 * b)]
                first = rnd.randrange(1, 8)
                values = {62: [rnd.randrange(65536)],
                          115: [m, first, first + rnd.randrange(8 - first)],
                          150: [rnd.choice(full + [rnd.randrange(1024)]), 0xffff if rnd.random() < 0.6 or not alive else rnd.choice(alive)],
                          158: [m, rnd.choice([0x40, 0x80, 0x80, 0x1000, 2]), rnd.choice([0, 0, 8, 0x88, 0x48]), rnd.choice([0, 30, 100, 100]), rnd.randrange(2)],
                          170: [rnd.randrange(4), m]}[k]
                if k == 170:
                    e.poke('fs', at + 0x39, struct.pack('<H', rnd.choice([0, 1, 5, 40, 0xfff0])))
                if k in (115, 158, 170) and rnd.random() < 0.6:
                    e.poke('fs', at, struct.pack('<H', e.w(SEGS['fs'] * 16 + at) & ~8 | rnd.choice([0, 4, 0x40, 0x80, 0x1000, 0x108])))
                    e.poke('fs', at + 0x7d, bytes(rnd.sample(range(8), 5)))
                emc_args(e, values)
                pokes = [p for p in e.inputs if p[0] != 'buf']
                e.uc.mem_write(STACK * 16 + 0xc000, bytes(0x3000))
                r = e.run(native_addr(k), [0, BUF], count=3000000)
                assert r is not None, (k, values)
                w = [c for c in e.changes() if c[0] == 'fs' or c[0] == 'ds' and any(a <= c[1] < b for a, b in parts)]
                steps.append(dict(a=11, h=[k, *values], r=r, i=pokes, w=w, c=e.drawn, lost=0))
            if magic and not spells and t % 9 == 4:
                # a spell is learnt into a made-up list (`2d86:0647`), and the strength buttons are closed (`0ca0:079a`)
                e.inputs, e.drawn = [], []
                known = rnd.sample(range(10), rnd.randrange(8))
                if rnd.random() < 0.15:
                    known = rnd.sample(range(2, 9), 7)
                e.poke('ds', 0x81f2, (known + [0xff] * 7)[:7])
                spell, who = rnd.randrange(3), rnd.randrange(made['members'])
                flags = e.w(SEGS['fs'] * 16 + 0x362d + 0x82 * who)
                e.poke('fs', 0x362d + 0x82 * who, struct.pack('<H', flags | 0x10))
                e.poke('ds', 0x23ba, struct.pack('<H', who))
                e.uc.mem_write(STACK * 16 + 0xc000, bytes(0x3000))
                pokes = [p for p in e.inputs if p[0] != 'buf']
                here = addr_of('2d86:002a')
                assert e.run((here[0], 0x647), [spell, 0], count=200000) is not None
                kept = lambda: [c for c in e.changes() if c[0] == 'fs' or c[0] == 'ds' and any(a <= c[1] < b for a, b in parts)]
                w = kept()                              # (`changes` speaks of the last run only)
                assert e.run('0ca0:079a', [0x200, BUF], count=200000) is not None
                w += kept()
                steps.append(dict(a=9, h=[spell], i=pokes, w=w, c=e.drawn, lost=0))
                e.poke('ds', 0x81f2, [0, 1, 0xff, 0xff, 0xff, 0xff, 0xff])
                steps.append(dict(a=10, i=[['ds', 0x81f2, '0001ffffffffff']], w=[], c=[], lost=0))
            if magic and not spells and t % 5 == 4:
                # the thing in hand used on a member (`0ca0:04dc`), with the kind's flags made up
                e.inputs, e.drawn = [], []
                m = rnd.randrange(made['members'])
                held = [e.w(SEGS['fs'] * 16 + 0x362d + 0x82 * m + 0x50 + 2 * j) for j in range(11)]
                item = rnd.choice([i for i in held if i] + [0])
                flags = rnd.choice([0, 1, 1, 1, 1, 0x21, 8, 0x10, 9, 0x18])
                e.poke('ds', 0x8048, struct.pack('<H', item))
                table = struct.unpack('<HH', bytes(e.uc.mem_read(DS * 16 + 0x7fb2, 4)))
                of = e.w(SEGS['fs'] * 16 + 0x1cfd + 16 * item + 0x0c)
                rec = table[1] * 16 + table[0] + 13 * of
                was = bytes(e.uc.mem_read(rec, 13))
                e.uc.mem_write(rec + 3, struct.pack('<H', flags))
                e.uc.mem_write(rec + 7, b'\xff')         # no script of its own here: who is told what is the point
                at = 0x362d + 0x82 * m
                if rnd.random() < 0.3:
                    e.poke('fs', at, struct.pack('<H', e.w(SEGS['fs'] * 16 + at) | 8))
                e.poke('buf', 0x238, struct.pack('<H', m))
                pokes = [p for p in e.inputs if p[0] != 'buf']
                e.uc.mem_write(STACK * 16 + 0xc000, bytes(0x3000))
                assert e.run('0ca0:04dc', [0x200, BUF], count=3000000) is not None
                e.uc.mem_write(rec, was)
                w = [c for c in e.changes() if c[0] == 'fs' or c[0] == 'ds' and any(a <= c[1] < b for a, b in parts)]
                steps.append(dict(a=12, h=[m, flags], i=pokes, w=w, c=e.drawn, lost=0))
            if fights and not start_file and not flying and t % 7 == 3:
                # a blow's special effect on its own (`0d6c:0acc`), so that each kind of it has many cases
                alive = [i for i in range(30) if e.w(SEGS['fs'] * 16 + MONSTERS + 0x2e * i + 0x21)]
                n, m = rnd.choice(alive), rnd.randrange(made['members'])
                how = [n, m, rnd.choice([0, 1, 7, 40])]
                e.inputs, e.drawn = [], []
                e.uc.mem_write(STACK * 16 + 0xc000, bytes(0x3000))
                assert e.run('0d6c:0acc', [MONSTERS + 0x2e * n, 0x2803 + X.load, m, how[2]], count=1000000) is not None
                steps.append(dict(a=5, h=how, i=[p for p in e.inputs if p[0] != 'buf'], w=[c for c in e.changes() if c[0] == 'fs' or c[0] == 'ds' and any(a <= c[1] < b for a, b in parts)], c=e.drawn, lost=0))
            if fights and not start_file and not flying and t % 11 == 7:
                # `0a21:06fd` as a script function calls it (a step of its own)
                how = [rnd.randrange(4), rnd.randrange(2), rnd.choice([0, 1, 5, 30, 0xffff, 0xfff0, 300]), rnd.choice([0, 0, 1, 2])]
                e.uc.mem_write(STACK * 16 + 0xc000, bytes(0x3000))
                assert e.run('0a21:06fd', how, count=300000) is not None
                e.drawn = []
                steps.append(dict(a=3, h=how, i=[], w=[c for c in e.changes() if c[0] == 'fs' or c[0] == 'ds' and any(a <= c[1] < b for a, b in parts)], c=[], lost=0))
        if steps:
            if flying:
                made['flying'] = 1
            out.append(dict(i=start, s=steps, **made))
    if start_file:
        (HERE.parents[2] / 'build/lol-remake/r18/play.json.gz').write_bytes(gzip.compress(json.dumps(out).encode(), mtime=0))
        print('from the state:', len(out), 'fights,', sum(len(v['s']) for v in out), 'runs,', lost, 'without verdict')
    elif own:
        (HERE.parents[2] / 'build/lol-remake/r17/itemfights.json.gz').write_bytes(gzip.compress(json.dumps(out).encode(), mtime=0))
        print('item fights:', len(out), 'worlds,', sum(len(v['s']) for v in out), 'runs,', lost, 'without verdict;', 'clicks', sum(1 for v in out for s in v['s'] if s['a'] == 4))
        return
    if not start_file:
        save('flying' if flying else 'spells' if spells else 'magic' if magic else 'fights' if fights else 'turns', out, lost)
    if flying:
        tally(out)
        print('worlds cut short, nobody\'s sum of harms (no verdict from there on):', dropped)
        print('flights', sorted(ends.items()))
    if spells:
        casts = [s for v in out for s in v['s'] if s['a'] == 6]
        paid = [s for s in casts if any(c[0] in ('cry', 'load') for c in s['c'])]
        print('casts by (spell, strength)', sorted(Counter((s['h'][2], s['h'][1]) for s in casts).items()))
        print('came off', sorted(Counter((s['h'][2], s['h'][1]) for s in paid).items()))
        print('monsters harmed or felled', sorted(Counter((s['h'][2], s['h'][1]) for s in paid if any(c[0] == 'fs' and 0x15fa <= c[1] < 0x1b5e for c in s['w'])).items()))
        runs = [s for v in out for s in v['s']]
        print('drawing calls', dict(Counter(c[0] + (':' + c[1] if c[0] == 'load' else '') for s in runs for c in s['c'] if c[0] in ('load', 'anim', 'fade', 'frame'))),
              'blows at ice', sum(1 for s in runs if s['a'] == 4 and any(c[0] == 'load' for c in s['c'])),
              'thaws', sum(1 for s in runs if s['a'] == 2 and any(c[0] == 'fs' and c[1] > 0x362d for c in s['w']) and any(c[0] == 'ds' and c[1] == 0x8080 for c in s['w'])))
    if magic:
        casts = [(s, {c[0] for c in s['c']}) for v in out for s in v['s'] if s['a'] in (6, 7, 8)]
        print('strength buttons', sum(1 for s, _ in casts if s['a'] == 6), 'struck', sum(1 for s, k in casts if s['a'] == 6 and 'cry' in k),
              'asked who', sum(1 for _, k in casts if 'pick' in k), 'chosen', sum(1 for s, _ in casts if s['a'] == 7 and s['h'][0] >= 0),
              'given up', sum(1 for s, _ in casts if s['a'] == 7 and s['h'][0] < 0), 'magic buttons', sum(1 for s, _ in casts if s['a'] == 8),
              'lines', dict(Counter(c[1] for s, _ in casts for c in s['c'] if c[0] == 'msg')))
    if fights:
        print('special effects by number', sorted(effects.items()))
        print('answers to a blow by number, levels', answers.most_common())
        deaths = sum(1 for v in out for s in v['s'] for c in s['c'] if c[0] == 'script' and c[1] == 0x404)
        print('clicks', sum(1 for v in out for s in v['s'] if s['a'] == 4), 'deaths told', deaths)
        print('worlds lost', sum(1 for v in out if v['s'][-1]['lost']), 'timer runs', sum(1 for v in out for s in v['s'] if s['a'] == 2))
    print('runs', sum(len(v['s']) for v in out))
    print('states at the switch', sorted(states.items()))
    print('routines entered', dict(reached))
    print('calls out', dict(Counter(c[0] for v in out for s in v['s'] for c in s['c'])))


def fresh_item(e, nobody=False):
    """a record given out: a made-up kind, in no place; `nobody`: a kind that may fly with no attacker"""
    kinds = [k for k in (5, 6, 7, 8, 9, 10, 11, 3) if not nobody or e.uc.mem_read(BUF * 16 + 0x4000 + 13 * k + 7, 1)[0] != 0]
    for i in rnd.sample(range(150, 300), 40):     # (the made-up classes lie above 300)
        if e.uc.mem_read(SEGS['fs'] * 16 + ITEMS + 16 * i + 15, 1)[0] & 0x80:
            rec = bytearray(16)
            rec[0x0b] = 0xff
            struct.pack_into('<HH', rec, 0x0c, rnd.choice(kinds), rnd.choice([0, 0x4000]))
            e.poke('fs', ITEMS + 16 * i, rec)
            return i
    raise ValueError('no free record')


def special(e, arg, made, px, py, area, how):
    """the steps that are not a timer: a throw, script functions 114 and 117, and leaving the level"""
    if arg == 14:
        return e.run('0ca0:01cf', [0x200, BUF], count=3000000)
    if arg in (15, 16):
        emc_args(e, how)
        return e.run(native_addr(114 if arg == 15 else 117), [0, BUF], count=3000000)
    # the part of the level change that brings the thrown things down (`2d2c:1e72` to `1eb8`)
    seg = next(u for u in X.units if u['stub'] == 0x2d2c)['seg']
    uc = e.uc
    for reg, v in ((UC_X86_REG_SS, STACK), (UC_X86_REG_SP, 0xe000), (UC_X86_REG_BP, 0xe800), (UC_X86_REG_DS, DS),
                   (UC_X86_REG_CS, seg), (UC_X86_REG_SI, 0)):
        uc.reg_write(reg, v)
    e.written = {}
    uc.emu_start(seg * 16 + 0x1e72, seg * 16 + 0x1eb8, count=3000000)
    at = uc.reg_read(UC_X86_REG_CS) * 16 + uc.reg_read(UC_X86_REG_IP)
    return 0 if at == seg * 16 + 0x1eb8 else None


def tally(out):
    """how often each kind of thing was taken"""
    steps = [s for v in out for s in v['s']]
    n = Counter(s['a'] for s in steps)
    print('monster turns', n[0] + n[1], 'flight steps', n[13], 'throws', n[14], 'script launches', n[15], 'moves', n[16], 'levels left', n[17], 'clicks', n[4])


def addr_of(spec):
    s, o = (int(v, 16) for v in spec.split(':'))
    return X.resolve(s + X.load, o)


if __name__ == '__main__':
    main()

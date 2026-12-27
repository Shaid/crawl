#!/usr/bin/env python3
"""Timing copy of the program (original or AGA): counts how often its drawing routines run and how long they take.

    python3 scripts/mm3_aga/timing.py PROGRAM [OUT]       # rewrites PROGRAM in place without OUT; test copies only

Each routine is entered through a stub that reads the system's EClock (709,379 a second on a PAL machine), and
left through a second one.  The totals are kept in memory and read from outside by emu.py (step p:NAME); the longword
at chip address $3F0 (an unused user vector) holds their address.  Time spent in interrupts (music) is included.
A profiling copy is for measuring only and is never installed."""
import os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.append(HERE)
import patch_game as G                                              # noqa: E402

POINTER = 0x3f0
# name, offset in the first code hunk, bytes of the start that move into the stub (0: reached through the A4 jump table)
ROUTINES = (('flip', 0x9322, 0), ('copy', 0x9384, 0), ('rect', 0x1eec, 0), ('list', 0x2398, 12), ('one', 0x249a, 0),
            ('redraw', 0x1f64, 0), ('tile', 0x1436, 8), ('text', 0x3bc, 0))
MAGIC = 0x50524f46                                                  # 'PROF'
SLOTS = 2 * len(ROUTINES)                                           # total lines, calls
# block: magic, freeze, snapshot time, snapshot[SLOTS], live[SLOTS], timer base, EClock, second stack


def build(b):
    L = G.layout(b)
    code, data = L['root'][0], L['root'][1]
    c, d = code['data'], data['data']
    out = bytearray(b)
    reloc_longs = {struct.unpack_from('>I', b, p)[0]: p for _, p in code['relocs']}
    reloc_to = {struct.unpack_from('>I', b, p)[0]: t for t, p in code['relocs']}
    to_data = []
    table = {struct.unpack_from('>I', b, d + struct.unpack_from('>I', b, p)[0])[0]: struct.unpack_from('>I', b, p)[0]
             for t, p in data['relocs']
             if t == 0 and b[d + struct.unpack_from('>I', b, p)[0] - 2:d + struct.unpack_from('>I', b, p)[0]] == b'\x4e\xf9'}
    org = code['size']
    a = G.Asm(org)

    for i, (name, site, moved) in enumerate(ROUTINES):
        a.label(name)
        # routines nest and recurse: (return address, start, routine) go on a second stack of our own
        a(0x48e7, 0xc0c0)                               # movem.l d0-d1/a0-a1,-(sp)
        a.rel(G.BSR, 'clock')
        a.rel(G.LEA_A0, 'depth')
        a(0x2250)                                       # movea.l (a0),a1
        a(0x22ef, 16)                                   # move.l 16(sp),(a1)+
        a(0x22c0)                                       # move.l d0,(a1)+
        a(0x2089)                                       # move.l a1,(a0)
        a.rel(G.LEA_A1, name + '_exit')
        a(0x2f49, 16)                                   # move.l a1,16(sp)
        a(0x4cdf, 0x0303)                               # movem.l (sp)+,d0-d1/a0-a1
        if moved:
            head = b[c + site:c + site + moved]
            assert head[:2] == b'\x48\xe7', name
            inside = [r for r in reloc_longs if site <= r < site + moved]
            for k in range(0, moved, 2):
                if site + k in inside:
                    (to_data if reloc_to[site + k] == 1 else a.relocs).append(a.here())
                    a.raw(head[k:k + 4])
                elif not any(r < site + k < r + 4 for r in inside):
                    a.raw(head[k:k + 2])
            a.absolute(0x4ef9, site + moved)
        else:
            a.absolute(0x4ef9, site)
        a.label(name + '_exit')
        a(0x598f)                                       # subq.l #4,sp : room for the return address
        a(0x48e7, 0xc0c0)
        a.rel(G.BSR, 'clock')
        a.rel(G.LEA_A0, 'depth')
        a(0x2250)                                       # movea.l (a0),a1
        a(0x90a1)                                       # sub.l -(a1),d0
        a(0x2f61, 16)                                   # move.l -(a1),16(sp)
        a(0x2089)                                       # move.l a1,(a0)
        a.rel(G.LEA_A0, 'live', 8 * i)
        a(0xd198)                                       # add.l d0,(a0)+
        a(0x5290)                                       # addq.l #1,(a0)
        if name == 'flip':
            a.rel(G.BSR, 'snapshot')
        a(0x4cdf, 0x0303)
        a(0x4e75)

    a.label('clock')                                    # -> d0 = EClock count (timer.device ReadEClock, 709 kHz)
    a(0x48e7, 0x40e2)                                   # movem.l d1/a0-a2/a6,-(sp)
    a.rel(G.LEA_A2, 'timer')
    a(0x2012)                                           # move.l (a2),d0
    a.rel(G.BNE, 'have')
    a(0x2c78, 0x0004)
    a(0x41ee, 0x015e)                                   # lea DeviceList(a6),a0
    a.rel(G.LEA_A1, 'timername')
    a(0x4eae, -276)                                     # FindName (the timer is always there: no open needed)
    a(0x2480)                                           # move.l d0,(a2)
    a.label('have')
    a(0x2c40)                                           # movea.l d0,a6
    a.rel(G.LEA_A0, 'eclock')
    a(0x4eae, -60)                                      # ReadEClock
    a.rel(G.LEA_A0, 'eclock', 4)
    a(0x2010)                                           # move.l (a0),d0
    a(0x4cdf, 0x4702)                                   # movem.l (sp)+,d1/a0-a2/a6
    a(0x4e75)

    a.label('snapshot')                                 # d0/d1/a0/a1 free
    a.rel(G.LEA_A0, 'block')
    a(0x21c8, POINTER)                                  # move.l a0,($3f0).w
    a(0x4aa8, 4)                                        # tst.l 4(a0)
    a.rel(G.BNE, 'frozen')
    a.rel(G.BSR, 'clock')
    a(0x2140, 8)                                        # move.l d0,8(a0)
    a.rel(G.LEA_A0, 'live')
    a.rel(G.LEA_A1, 'copy_to')
    a(0x7200 | (SLOTS - 1))                             # moveq #n,d1
    a.label('each')
    a(0x22d8)                                           # move.l (a0)+,(a1)+
    a(0x51c9)
    a.fix.append((len(a.b), 'each', 0))
    a(0)
    a.label('frozen')
    a(0x4e75)

    while len(a.b) & 3:
        a(0x4e71)
    a.label('block')
    a.long(MAGIC, 0, 0)
    a.label('copy_to')
    a.long(*[0] * SLOTS)
    a.label('live')
    a.long(*[0] * SLOTS)
    a.label('timer')
    a.long(0)
    a.label('eclock')
    a.long(0, 0)
    a.label('timername')
    a.raw(b'timer.device\0\0\0\0')
    a.label('depth')
    a.relocs.append(a.here())
    stack_fix = len(a.b)
    a.long(0)
    a.label('stack')
    a.long(*[0] * 128)
    new = bytearray(a.finish())
    struct.pack_into('>I', new, stack_fix, a.labels['stack'])

    for name, site, moved in ROUTINES:
        if moved:
            out[c + site:c + site + moved] = G.w(0x4ef9) + G.l(a.labels[name]) + G.w(0x4e71) * ((moved - 6) // 2)
            dead = [r for r in reloc_longs if site - 3 <= r < site + moved]
            assert len(dead) <= 1
            for r in dead:                              # the old entry would relocate the jump: turn it onto a
                assert moved >= 12                      # place behind the jump, which nothing reaches
                struct.pack_into('>I', out, reloc_longs[r], site + 8)
            a.relocs.append(site + 2)
        else:
            entry = table[site]
            struct.pack_into('>I', out, d + entry, a.labels[name])
    return G.grow(b, L, out, bytes(new), a.relocs, to_data)[0]


def main():
    src = sys.argv[1]
    dst = sys.argv[2] if len(sys.argv) > 2 else src
    repo = os.path.abspath(os.path.join(HERE, '..', '..'))
    if not os.path.abspath(dst).startswith(os.path.join(repo, 'build', 'mm3-aga') + os.sep):
        sys.exit('profiling copies go under build/mm3-aga/ only')
    out = build(open(src, 'rb').read())
    G.layout(out)
    open(dst, 'wb').write(out)


if __name__ == '__main__':
    main()

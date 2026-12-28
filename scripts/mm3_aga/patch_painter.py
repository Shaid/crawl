#!/usr/bin/env python3
"""AGA study, proof step: widen the program's own sprite painter and tile blit from 5 colour planes to 8, in place.

    python3 scripts/mm3_aga/patch_painter.py          # reads the user's executable, writes build/mm3-aga/painter-test.bin

THE OUTPUT IS NOT A PLAYABLE GAME and must not be run: only the drawing routines are changed (screen memory, unpack
buffer, palette and pictures are still the 5-plane ones), so it would write past its own memory.  It exists for
verify_painter.py, which runs the changed routines under Unicorn.

Nothing moves: every change stays inside the routine it replaces, the file keeps its length (so the overlay table
stays right), and relocation entries that pointed into replaced instructions are turned onto unreachable bytes behind
the new code.  All offsets are offsets in the first code hunk (docs/mm3/amiga/aga-study.md, "Proof").  The new
instructions below are this project's own; no instruction bytes of the game are written in this script."""
import hashlib, os, struct, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
EXE = os.path.join(REPO, 'data', 'mm3', 'amiga', 'Might&MagicIII')
OUT = os.path.join(REPO, 'build', 'mm3-aga', 'painter-test.bin')
SHA256 = '9241236a231e45ea820bd7823b219bb6d123d7f3de33b009400ef1ee51da1a4e'    # the copy this was worked out on
COLOUR_PLANES = 8


def w(*words):
    return b''.join(struct.pack('>H', x & 0xffff) for x in words)


def hunk0(b):
    """(file offset of the first code hunk's data, its length, file offsets of its relocation entries)"""
    u32 = lambda p: struct.unpack_from('>I', b, p)[0]
    p = 0
    assert u32(p) == 0x3f3
    p += 4
    while u32(p):
        p += 4 + 4 * u32(p)
    p += 4
    p += 12 + 4 * (u32(p + 8) - u32(p + 4) + 1)
    assert u32(p) & 0x3fffffff == 0x3e9
    start, size = p + 8, 4 * u32(p + 4)
    p = start + size
    assert u32(p) == 0x3ec
    p += 4
    entries = []
    while u32(p):
        n = u32(p)
        entries += [p + 8 + 4 * i for i in range(n)]
        p += 8 + 4 * n
    return start, size, entries


def blit_loop(b_each_plane, planes=COLOUR_PLANES):
    """one masked blit for each colour plane.  A = a3 (mask, rewritten each time), B = a4 (rewritten and stepped by
    d5 where the routine did that itself, else written once and left to run on), C = D = a5 from the bitmap's plane
    list (a2)+ plus d0; a5 holds the first plane on entry."""
    once = b'' if b_each_plane else w(0x2d4c, 0x004c)                   # move.l a4,$4c(a6)
    step = w(0x2a5a, 0xdbc0)                                            # movea.l (a2)+,a5 ; adda.l d0,a5
    if b_each_plane:
        step += w(0xd9c5)                                               # adda.l d5,a4
    wait = w(0x0839, 0x0006, 0x00df, 0xf002) * 2 + w(0x66f6)            # btst #6,DMACONR twice ; bne back
    body = w(0x2d4b, 0x0050)                                            # move.l a3,$50(a6)
    if b_each_plane:
        body += w(0x2d4c, 0x004c)
    body += w(0x2d4d, 0x0048, 0x2d4d, 0x0054, 0x3d47, 0x0058)           # a5 -> C and D ; move.w d7,$58(a6)
    head = once + w(0x7200 | (planes - 1))                              # moveq #7,d1
    head += w(0x6000 | len(step + wait))                                # bra.s body
    loop = step + wait + body
    return head + loop + w(0x51c9, -(len(loop) + 2))                    # dbf d1,loop


def patch(b, planes=COLOUR_PLANES):
    """8 planes: everything.  6 planes (patch_ehb.py): the 68000 build has its own clear and sprite blits, so those stay"""
    assert planes in (6, 8)
    out = bytearray(b)
    base, size, relocs = hunk0(b)

    def region(start, end, code, leave):
        """put `code` at start, then `leave` ('rts' or a branch target); fixups inside are moved behind it"""
        tail = w(0x4e75) if leave == 'rts' else w(0x6000, leave - (start + len(code) + 2))
        code += tail
        dead = start + len(code)
        assert dead + 4 <= end, 'no room at %X' % start
        inside = [p for p in relocs if start - 3 <= struct.unpack_from('>I', b, p)[0] < end]
        assert all(start <= struct.unpack_from('>I', b, p)[0] <= end - 4 for p in inside)
        out[base + start:base + end] = code + bytes(end - start - len(code))
        for p in inside:
            struct.pack_into('>I', out, p, dead)

    def words(at, old, new):
        assert out[base + at:base + at + len(old)] == old, 'unexpected instruction at %X' % at
        out[base + at:base + at + len(new)] = new

    # the four blit sequences: one blit per plane, written out five times in the original
    region(0x14da, 0x15f6, blit_loop(True, planes), 0x15f6)          # tile blit (window frames)
    region(0x2232, 0x238a, blit_loop(True, planes), 0x238a)          # redraw over a kept rectangle (R+0x1F64)
    if planes == 8:
        region(0x2ede, 0x2fe4, blit_loop(False), 'rts')      # sprite painter, whole sprite
        region(0x3374, 0x347a, blit_loop(False), 'rts')      # sprite painter, clipped / one-row mask

    # tile blit: the mask follows the planes, a tile is 9 (7) planes of 16 bytes
    words(0x14d4, w(0x0005), w(planes))
    words(0x1446, w(0x0060), w(16 * (planes + 1)))

    # clearing the unpack buffer: (mask + planes) x height can pass 1024 rows, so use AGA/ECS BLTSIZV and BLTSIZH
    for at, or_at, size_at in ((0x2036, 0x204a, 0x206c), (0x2586, 0x259a, 0x25bc)) if planes == 8 else ():
        # move.w d0,d1 ; lsl.w #3,d0 ; add.w d1,d0 ; move.w d0,BLTSIZV
        out[base + at:base + at + 12] = w(0x3200, 0xe748, 0xd041, 0x33c0, 0x00df, 0xf05c)
        words(or_at, w(0x8041), w(0x3001))                   # d0 = the width alone
        words(size_at, w(0x3d40, 0x0058), w(0x3d40, 0x005e))  # ... into BLTSIZH

    # mirroring walks every row of every plane: h x 9 (h x 7) instead of h x 6
    # (two places: cells mirrored before drawing when raw, and when unpacked from run lengths)
    for at in (0x2654, 0x2c58):
        words(at, w(0xd241, 0xd241), w(0xe749, 0x4e71))      # lsl.w #3,d1 ; nop
        words(at + 10, w(0xd279), w(0x4a79))                 # the second add.w h,d1 becomes a tst
        if planes == 6:
            words(at + 4, w(0xd279), w(0x9279))              # and the first a sub.w: 8h - h
    # the three shrink loops count planes
    for at in (0x27e2, 0x29fc, 0x2b06):
        words(at, w(0x7606), w(0x7600 | (planes + 1)))

    assert len(out) == len(b)
    return bytes(out)


def main():
    b = open(EXE, 'rb').read()
    if hashlib.sha256(b).hexdigest() != SHA256:
        sys.exit('not the executable these offsets were worked out on; nothing written')
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    open(OUT, 'wb').write(patch(b))
    print('wrote %s (%d bytes; drawing routines only, do not run it as the game)' % (os.path.relpath(OUT, REPO), len(b)))


if __name__ == '__main__':
    main()

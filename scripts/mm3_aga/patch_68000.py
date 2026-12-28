#!/usr/bin/env python3
"""Faster drawing for the original 32-colour program on any Amiga (68000 instructions only), as a patch of the user's
own copy.  The pictures are the program's own, made by its own unpacker, shrinkers and mirroring.

    python3 scripts/mm3_aga/patch_68000.py        # writes build/mm3-aga/install-68000 (needs nothing converted)

  * a page is shown and copied once a redraw, not twice (see patch_game.py R_PRINTED)
  * the page flip pokes the copper list (ScrollVPort, Kickstart 2 and later) instead of building it anew
  * the page copy is one plain blit
  * pictures that had to be unpacked, shrunk or mirrored are kept in chip memory when there is plenty (cache_code)
  * the last plane of a picture is drawn while the next one is looked up, and the blitter gets every memory cycle
    while the processor only waits for it
OV3 (the title with the check out of the manual) is not touched.  Checks: verify_68000.py.  Notes: aga-study.md."""
import hashlib, os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import patch_game as G                                              # noqa: E402
from patch_game import w, l, BSR, BNE, BEQ, BCC, BRA, LEA_A0        # noqa: E402

STORE = 160 * 1024                          # chip memory for prepared pictures
STORE_FROM = STORE + 160 * 1024             # taken only when this much chip memory is free
STORE_LEAVE = 96 * 1024                     # given back when less than this is left
SAMPLE_EVERY = 15                           # free memory is asked for at every 16th page (mask)
LEA_A5 = LEA_A0 | 0x0a00
R_CELL_END, R_RAW_MIRRORED, R_MIRROR_END, R_AGAIN_LAST = 0x2702, 0x26a6, 0x2ca8, 0x3038
R_PREPARED = 0x1474                         # an unused long among the painter's variables: where the picture lies
R_CLEARED = 0x25c0                          # behind the painter's clear
R_CLIPPED = 0x2cc2                          # the painter from 'mirrored' on


def new_code(org, heads, planes=5, room=(STORE, STORE_FROM, STORE_LEAVE)):
    """`planes`: 5, or 6 for the 64-colour build (patch_ehb.py), which also needs a clear and a shrinker of its own"""
    a = G.Asm(org)
    all_planes = {5: (0x2200, 0xd080, 0xd081, 0xd080), 6: (0x2200, 0xe788, 0x9081)}[planes]     # d0 x (planes + 1); uses d1

    def var(opcode, at, *first):
        a(opcode, *first)
        a.data_long(at)

    # ── the page flip.  a0 = the screen, whose RasInfo already points at the new BitMap
    a.label('show_page')
    a(0x2c6c, G.GFX, 0x0c6e, 36, 0x0014)    # cmpi.w #36,lib_Version(a6)
    a.rel(0x6500, 'show_old')               # bcs
    a(0x41e8, 0x002c, 0x4eae, -588)         # ScrollVPort(&screen->ViewPort)
    a(0x2c6c, G.GFX, 0x4eae, -270, 0x4e75)  # WaitTOF
    a.label('show_old')
    a(0x2c6c, G.INTUITION, 0x4eae, -378)    # MakeScreen
    a(0x2c6c, G.INTUITION, 0x4eae, -390, 0x4e75)               # RethinkDisplay

    # ── copy the shown page to the hidden one: 40,000 (48,000) bytes in one piece, 625 (750) rows of 32 words
    a.label('copy_page')
    a(0x48e7, 0x2022)                       # movem.l d2/a2/a6,-(sp)
    a(0x2c6c, G.GFX, 0x4eae, -456, 0x4eae, -228)               # OwnBlitter ; WaitBlit
    a(0x302c, G.PAGE_INDEX, 0x48c0, 0xe580) # d0 = index * 4
    a(0x41ec, G.BITMAPS, 0x2270, 0x0800, 0x2269, 0x0008)       # a1 = the hidden page
    a(0x7204, 0x9280, 0x2070, 0x1800, 0x2068, 0x0008)          # a0 = the shown page
    a(0x45f9, 0x00df, 0xf000)
    a(0x2548, 0x0050, 0x2549, 0x0054, 0x257c)
    a.long(0x09f00000)
    a(0x0040, 0x70ff, 0x2540, 0x0044, 0x7000, 0x2540, 0x0064)
    a(0x357c, 0x8400, 0x0096)               # the blitter gets every cycle: there is nothing else to do
    a(0x357c, 125 * planes * 64 + 32, 0x0058)
    G.wait_blit(a, 'copy_wait')             # some callers use the hidden page as a buffer next: it must be done
    a(0x357c, 0x0400, 0x0096)
    a(0x4eae, -462, 0x4cdf, 0x4404, 0x4e75) # DisownBlitter

    # ── a picture that has to be prepared (in front of the clear): is it kept?
    # a0 = sheet, a2 = address of the cell's second offset, a3 = the packed or plain picture
    a.label('prepare')
    a.rel(LEA_A5, 'cache')
    a(0x42ad, G.C_KEY, 0x426d, G.C_HIT)     # nothing to be kept so far
    var(0x23f9, G.R_BUFFER)                 # move.l buffer,prepared
    a.data_long(R_PREPARED)
    a(0x4a95)                               # tst.l arena(a5)
    a.rel(BEQ, 'prepare_it')
    a(0x7400)
    var(0x1439, G.R_PICTURE_FORM)           # move.b form,d2
    a(0xe14a, 0x7001)
    var(0xc039, G.R_PICTURE_FORM + 1)       # moveq #1,d0 ; and.b flags,d0
    a(0x8440)                               # d2 = form << 8 | mirror bit
    a.rel(BSR, 'cache_slot')                # a4 = the first of the four places it can be in
    a(0x7603)
    a.label('look_slot')
    a(0xb5d4)                               # cmpa.l (a4),a2
    a.rel(BNE, 'other_slot')
    a(0xb46c, G.S_MODE)
    a.rel(BNE, 'other_slot')
    a(0x49ec, G.S_SAMPLE, 0x222a, -4, 0xb29c)                   # is the source still the same?
    a.rel(BNE, 'stale')
    a(0x2212, 0xb29c)
    a.rel(BNE, 'stale')
    for at in (-8, -4, 0):
        a(0x222b, at, 0xb29c)
        a.rel(BNE, 'stale')
    for _ in range(2):
        a(0x225c, 0x2211, 0xb29c)
        a.rel(BNE, 'stale')
    a(0x49ec, G.S_VARS - G.S_SAMPLE - 36)
    for at in (G.R_OFFSET_X, G.R_OFFSET_Y, G.R_PICTURE_ROWS, G.R_ROW_BYTES, G.R_PAD):
        var(0x33dc, at)                     # move.w (a4)+,variable
    a(0x226c, G.S_DATA - G.S_VARS - 10)     # a1 = the picture
    var(0x23c9, R_PREPARED)
    a(0x526d, G.C_HIT, 0x52ad, G.C_HITS)
    a(0x7000, 0x7200, 0x7400, 0x7c00, 0x7e00)                   # the painter counts with whole registers
    a.rel(BRA, 'before_draw')
    a.label('stale')
    a(0x280c, 0x0284)
    a.long(0xffffffff & -G.SLOT)
    a(0x2844, 0x4294)
    a.label('other_slot')
    G.next_place(a, 'look', 3, 4)
    a.dbf(3, 'look_slot')
    a(0x52ad, G.C_MISSES)
    a(0x2b4a, G.C_KEY, 0x2b4b, G.C_SOURCE, 0x3b42, G.C_MODE)
    var(0x2039, G.R_PLANE_BYTES)            # where a picture of stored planes ends: a3 + mask and planes
    a(*all_planes, 0xd08b, 0x2b40, G.C_STOP)
    a.label('prepare_it')
    G.wait_blit(a, 'prepare_wait')          # the last plane may still be read from the buffer
    a(0x7200, 0x7400, 0x7600, 0x7800)       # moveq #0 to d1-d4
    var(0x3039, G.R_PICTURE_ROWS)           # move.w rows,d0 : the displaced instruction
    if planes == 5:
        a.absolute(0x4ef9, G.R_CLEAR + 6)
    else:
        a.rel(BSR, 'clear')
        a.absolute(0x4ef9, R_CLEARED)

    a.label('cell_end')                     # a3 = the end of the first packed cell
    a.rel(LEA_A5, 'cache')
    a(0x2b4b, G.C_STOP, 0x2012)             # move.l (a2),d0
    a.rel(BEQ, 'one_cell')
    a(0x2648)                               # movea.l a0,a3
    a.absolute(0x4ef9, R_CELL_END + 6)
    a.label('one_cell')
    a.absolute(0x4ef9, G.R_SHRINKERS)

    # ── the picture is ready to be drawn from the buffer: put a copy into the store
    a.label('before_draw')                  # not mirrored, or straight from the sheet
    a.rel(BSR, 'keep_plain')
    G.wait_blit(a, 'draw_wait')
    a.raw(heads['draw'])
    a.absolute(0x4ef9, G.R_DRAW + 6)
    a.label('raw_mirrored')
    a.raw(heads['raw_mirrored'])
    a.rel(BSR, 'keep')
    var(0x3e39, G.R_ROW_BYTES)
    a.absolute(0x4ef9, R_RAW_MIRRORED + 10)
    a.label('mirror_end')
    a.raw(heads['mirror_end'])
    a.rel(BSR, 'keep')
    a.label('mirror_kept')
    var(0x3e39, G.R_ROW_BYTES)
    a.absolute(0x4ef9, R_MIRROR_END + 10)
    a.label('mirror')                       # a kept picture is kept mirrored
    a(0x4a79)
    a.relocs.append(a.here())
    fix_hit = len(a.b)
    a.long(0)                               # tst.w hit
    a.rel(BNE, 'mirror_kept')
    a.raw(heads['mirror'])
    a.absolute(0x4ef9, G.R_MIRROR + 6)

    a.label('keep_plain')                   # keeps every register
    a(0x48e7, 0xc004)                       # movem.l d0-d1/a5,-(sp)
    a.rel(LEA_A5, 'cache')
    a(0x4aad, G.C_KEY)
    a.rel(BEQ, 'not_now')
    a(0x082d, 0x0000, G.C_MODE + 1)         # btst #0,mode : the mirroring is still to come
    a.rel(BNE, 'not_now')
    a.rel(BSR, 'keep')
    a.label('not_now')
    a(0x4cdf, 0x2003, 0x4e75)
    a.label('keep')                         # keeps every register
    a(0x48e7, 0xc0e4)                       # movem.l d0-d1/a0-a2/a5,-(sp)
    a.rel(LEA_A5, 'cache')
    a(0x4aad, G.C_KEY)
    a.rel(BEQ, 'kept')
    var(0x3039, G.R_ROW_BYTES)
    var(0xd079, G.R_PAD)                    # add.w pad,d0
    var(0xc0f9, G.R_PICTURE_ROWS)           # mulu.w rows,d0
    a(*all_planes)                          # d0 = mask and planes
    a.rel(BEQ, 'nothing')
    a(0x2f00)
    a.rel(BSR, 'cache_space')               # a1 = memory or 0
    a(0x201f, 0x2209)
    a.rel(BEQ, 'nothing')
    var(0x2079, G.R_BUFFER)                 # movea.l buffer,a0
    a(0x2449, 0x2200, 0xea89)               # a2 = a1 ; d1 = pieces of 32 bytes
    a.rel(BRA, 'copy_next')
    a.label('copy_32')
    a(*[0x24d8] * 8)                        # move.l (a0)+,(a2)+
    a.label('copy_next')
    a.dbf(1, 'copy_32')
    a(0x0240, 0x001f, 0xe248)               # what is left, in words
    a.rel(BRA, 'word_next')
    a.label('copy_word')
    a(0x34d8)
    a.label('word_next')
    a.dbf(0, 'copy_word')
    a.rel(BSR, 'cache_enter')
    a.label('nothing')
    a(0x42ad, G.C_KEY)
    a.label('kept')
    a(0x4cdf, 0x2703, 0x4e75)

    # ── the same picture again: from where it was prepared
    a.label('before_again')
    G.wait_blit(a, 'again_wait')
    a.raw(heads['again'])
    a.absolute(0x4ef9, G.R_AGAIN + 6)
    a.label('again_last')
    a.raw(heads['again_last'])
    var(0x2279, R_PREPARED)
    a.absolute(0x4ef9, R_CLIPPED)
    G.wait_blit(a, 'list_end')
    a(0x4cdf, 0x7cfc, 0x4e75)

    # ── a masked blit a plane; the mask is read anew for each, the picture runs on
    a.label('blits')
    a(0x2d4c, 0x004c)                       # move.l a4,BLTBPT
    a(0x3d7c, 0x8400, 0x0096)
    a(0x7200 | (planes - 2))
    a.rel(BRA, 'blit_first')
    a.label('blit_next')
    a(0x2a5a, 0xdbc0)                       # movea.l (a2)+,a5 ; adda.l d0,a5
    G.wait_blit(a, 'blit_wait')
    a.label('blit_first')
    a(0x2d4b, 0x0050, 0x2d4d, 0x0048, 0x2d4d, 0x0054, 0x3d47, 0x0058)
    a.dbf(1, 'blit_next')
    a(0x2a5a, 0xdbc0)
    G.wait_blit(a, 'blit_last')
    a(0x3d7c, 0x0400, 0x0096)
    a(0x2d4b, 0x0050, 0x2d4d, 0x0048, 0x2d4d, 0x0054, 0x3d47, 0x0058)
    a(0x4e75)

    if planes == 6:
        # clear 7 x rows, in two goes: one would pass the old blitter's 1,023.  d0 = rows ; -> a1, a6, d1, d7 as the
        # original's clear leaves them
        a.label('clear')
        G.wait_blit(a, 'clear_idle')
        var(0x2279, G.R_BUFFER)             # movea.l buffer,a1
        a(0x2c7c, 0x00df, 0xf000, 0x4287)
        var(0x3239, G.R_ROW_BYTES)
        a(0xe249)                           # lsr.w #1,d1
        a(0x3d47, 0x0066, 0x3d7c, 0x0100, 0x0040, 0x3d47, 0x0042, 0x2d49, 0x0054)
        a(0x3e00, 0xe14f, 0x8e41, 0x3d47, 0x0058)               # rows * 4
        G.wait_blit(a, 'clear_half')
        a(0x3e00, 0xde47, 0xde40, 0xed4f, 0x8e41, 0x3d47, 0x0058, 0x4287, 0x4e75)       # rows * 3
        # the 3/4 shrinker's last two bytes of a row.  The original leaves a bit in d0 that spoils the next row of a
        # picture of 16 pixels or less
        a.label('last_two')
        a(0xe348, 0x1233, 0x0000, 0x8319, 0x1233, 0x0001, 0x12c1, 0x4280, 0x4e75)

    # ── hooks: page flip, the program's free routine
    a.label('flip_hook')
    a(*G.SAVE_ALL)
    a.rel(LEA_A0, 'flips')
    a(0x5290, 0x2010, 0x0200, SAMPLE_EVERY) # addq.l #1,(a0) ; move.l (a0),d0 ; andi.b
    a.rel(BNE, 'flip_on')
    a.rel(BSR, 'sample')
    a.rel(BSR, 'cache_get')
    a.label('flip_on')
    a(*G.LOAD_ALL)
    a.raw(heads['flip'])
    a.absolute(0x4ef9, G.R_FLIP + 8)
    a.label('free_hook')
    a(0x48e7, 0xc0c0)
    a(0x206f, 20, 0x2010)                   # the block to be freed
    a.rel(BEQ, 'nothing_freed')
    a(0x5980, 0x2240, 0x2211, 0xd280)       # d0 = its start, d1 = its end
    a.rel(BSR, 'cache_forget')
    a.label('nothing_freed')
    a(0x4cdf, 0x0303)
    a.raw(heads['free'])
    a.absolute(0x4ef9, G.R_FREE + 8)
    a.label('close_screen')                 # the replaced 'if screen: CloseScreen'
    a.rel(BSR, 'cache_release')
    a(0x202c, G.SCREEN)
    a.rel(BEQ, 'no_screen')
    a(0x2040, 0x2c6c, G.INTUITION, 0x4eae, -66)
    a.label('no_screen')
    a(0x4e75)
    a.label('sample')                       # little chip memory left: give the store back
    a(0x2c78, 0x0004, 0x7202, 0x4eae, -216, 0x0c80)            # AvailMem(MEMF_CHIP)
    a.long(room[2])
    a.rel(BCC, 'enough')
    a.rel(BSR, 'cache_release')
    a.label('enough')
    a(0x4e75)

    G.cache_code(a, room[0], room[1], R_PREPARED, places=4)
    while len(a.b) & 3:
        a(0x4e71)
    a.label('flips')
    a.long(0)
    a.label('cache')
    a.long(*[0] * G.C_LONGS)
    struct.pack_into('>I', a.b, fix_hit, a.labels['cache'] + G.C_HIT)
    return a, a.finish()


def patch(b, store=True, planes=5, widen=None, room=(STORE, STORE_FROM, STORE_LEAVE)):
    """-> (the new executable, facts for the checks).  `widen(out, L)` changes the places that count planes first"""
    L = G.layout(b)
    code = L['root'][0]
    c = code['data']
    out = widen(b, L) if widen else bytearray(b)
    entries = {struct.unpack_from('>I', b, p)[0]: p for _, p in code['relocs']}
    head = lambda at, n: bytes(b[c + at:c + at + n])
    heads = {'draw': head(G.R_DRAW, 6), 'again': head(G.R_AGAIN, 6), 'again_last': head(R_AGAIN_LAST, 6),
             'raw_mirrored': head(R_RAW_MIRRORED, 4), 'mirror_end': head(R_MIRROR_END, 4), 'mirror': head(G.R_MIRROR, 6),
             'flip': head(G.R_FLIP, 8), 'free': head(G.R_FREE, 8)}
    a, new = new_code(code['size'], heads, planes, room)
    changed, relocs = [], list(a.relocs)

    def jump(site, opcode, label, n, old):
        assert head(site, 2 * len(old)) == w(*old), 'unexpected bytes at %X' % site
        assert not any(site - 3 <= r < site + 6 for r in entries), 'relocation at %X' % site
        out[c + site:c + site + n] = w(opcode) + l(a.labels[label]) + w(0x4e71) * ((n - 6) // 2)
        relocs.append(site + 2)
        changed.append((site, n))

    # the page shown and copied once
    old = head(G.R_PRINTED, 36)
    flip, copy, inset, nested = old[6:10], old[10:14], old[14:18], old[0:4]
    assert inset == w(0x4a6c, -0x350e) and nested == w(0x4a6c, -0x33b2) and old[20:22] == w(0x4eba)
    assert old[28:32] == flip == w(0x4eac, -0x7e6c) and old[32:36] == copy == w(0x4eac, -0x7e66)
    assert not any(G.R_PRINTED - 3 <= r < G.R_PRINTED + 36 for r in entries)
    restore = G.R_PRINTED + 22 + struct.unpack('>h', old[22:24])[0]
    out[c + G.R_PRINTED:c + G.R_PRINTED + 36] = (
        inset + w(0x670a) + w(0x4eba, restore - (G.R_PRINTED + 8)) + old[24:28] + w(0x6006) +
        nested + w(0x660e) + flip + copy + w(0x4e71) * 3)
    changed.append((G.R_PRINTED, 36))

    jmp, jsr = 0x4ef9, 0x4eb9
    jump(G.R_SHOW, jsr, 'show_page', 16, (0x2c6c, G.INTUITION, 0x4eae, -378))
    jump(G.R_COPY, jmp, 'copy_page', 8, (0x48e7,))
    jump(G.R_CLOSE, jsr, 'close_screen', 18, (0x4aac, G.SCREEN))
    if store:
        # the clear: the relocation of its first instruction moves to the bytes left over at R_SHOW, jumped over there
        assert head(G.R_CLEAR, 6) == w(0x3039) + l(G.R_PICTURE_ROWS)
        out[c + G.R_SHOW + 6:c + G.R_SHOW + 8] = w(0x6008)
        struct.pack_into('>I', out, entries.pop(G.R_CLEAR + 2), G.R_SHOW + 10)
        for site, op, label, n, old in (
                (G.R_CLEAR, jmp, 'prepare', 6, (0x3039,)), (R_CELL_END, jmp, 'cell_end', 6, (0x2012, 0x6720, 0x2648)),
                (G.R_DRAW, jmp, 'before_draw', 6, (0x2c7c, 0x00df, 0xf000)),
                (G.R_AGAIN, jmp, 'before_again', 6, (0x2c7c, 0x00df, 0xf000)),
                (R_AGAIN_LAST, jmp, 'again_last', 6, (0x4285, 0x3a03, 0xcac4)),
                (R_RAW_MIRRORED, jmp, 'raw_mirrored', 6, (0x4cdf, 0x7f1f, 0x3e39)),
                (R_MIRROR_END, jmp, 'mirror_end', 6, (0x4cdf, 0x0f1f, 0x3e39)),
                (G.R_MIRROR, jmp, 'mirror', 6, (0x48e7, 0xf8f0, 0x2049)),
                (G.R_LIST_END, jmp, 'list_end', 6, (0x4cdf, 0x7cfc, 0x4e75)),
                (G.R_BLITS[0], jmp, 'blits', 6, (0x2d4b, 0x0050, 0x2d4c, 0x004c)),
                (G.R_BLITS[1], jmp, 'blits', 6, (0x2d4b, 0x0050, 0x2d4c, 0x004c)),
                (G.R_ALLOC, jsr, 'get_memory', 8, (0x2c6c, G.EXEC, 0x4eae, -198)),
                (G.R_FLIP, jmp, 'flip_hook', 8, (0x48e7,)), (G.R_FREE, jmp, 'free_hook', 8, (0x48e7,))):
            jump(site, op, label, n, old)
        for site in G.R_LIST_WAITS:                                 # the painter's waits around each picture
            assert head(site, 8) == w(0x0839, 0x000e, 0x00df, 0xf002) and head(site + 38, 2) == w(0x66ea)
            out[c + site:c + site + 2] = w(0x6026)
            changed.append((site, 2))
    if planes == 6:
        for site in (0x2842, 0x28b6, 0x2928):
            jump(site, jsr, 'last_two', 14, (0xe348, 0x1233, 0x0000, 0x8319, 0x1233, 0x0001, 0x12c1))
        # the other clear, in the redraw routine: its two relocations go to the bytes left over here, jumped over
        assert head(0x2036, 4) == w(0x3200, 0xd040) and head(0x2042, 2) == w(0x3239) and head(0x204c, 2) == w(0x2279)
        spare = iter((0x2040, 0x2044))
        for r in sorted(r for r in entries if 0x2036 <= r < 0x2070):
            struct.pack_into('>I', out, entries.pop(r), next(spare))
        out[c + 0x2036:c + 0x2070] = w(jsr) + l(a.labels['clear']) + w(0x6000, 0x2070 - 0x203e) + bytes(0x2070 - 0x2040)
        relocs.append(0x2038)
        changed.append((0x2036, 0x2070 - 0x2036))
    result, delta, L2 = G.grow(b, L, out, new, relocs, a.data_relocs)
    G.layout(result)
    return result, {'labels': a.labels, 'new_org': code['size'], 'new_len': len(new), 'new_relocs': relocs,
                    'data_relocs': a.data_relocs, 'delta': delta, 'changed': changed, 'overlays': L2}


def build(store=True):
    b = open(G.EXE, 'rb').read()
    if hashlib.sha256(b).hexdigest() != G.patch_painter.SHA256:
        sys.exit('not the executable these offsets were worked out on; nothing written')
    return patch(b, store)


def main():
    import install
    program, facts = build()
    target = os.path.join(install.BUILD, 'install-68000')
    install.copy_game(target)
    with open(os.path.join(target, install.PROGRAM), 'wb') as f:
        f.write(program)
    print('ready: %s (program +%d bytes)' % (os.path.relpath(target, G.REPO), facts['delta']))


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""AGA version, round 1: make a 256-colour (8 bitplane) copy of the user's Might and Magic III executable.

    python3 scripts/mm3_aga/patch_game.py       # writes build/mm3-aga/Might&MagicIII.aga

Use install.py to get a ready folder: the patched program only works with the converted archives (convert_cc.py).
The pictures are still the Amiga ones.  Nothing here has run on an Amiga or on an emulator of one.

What is changed (R+x = offset in the first code hunk, OV1+x in overlay 1; see docs/mm3/amiga/aga-study.md):
  * the painter, redraw and tile blit work on 8 colour planes (patch_painter.py)
  * screen memory, bitmaps, screen depth, full-screen save files, window save-under, unpack buffer: 8-plane sizes
  * new code appended to the first code hunk: machine check before anything else, OpenScreenTagList, 256-colour
    palette and fades through LoadRGB32, and a small report file (free chip memory, display fetch width)
The appended code moves every overlay in the file, so the offsets in the overlay table are rewritten.
Only the few bytes needed to recognise a place are written here; displaced instructions are copied from the user's file.
"""
import hashlib, os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import patch_painter                                              # noqa: E402

REPO = patch_painter.REPO
EXE = patch_painter.EXE
OUT = os.path.join(REPO, 'build', 'mm3-aga', 'Might&MagicIII.aga')

SCREEN_BYTES = 8 * 8000                 # one page: 8 planes of 320x200
UNPACK_BYTES = 72000                    # mask + 8 planes of a full screen
REPORT_PATH = 'PROGDIR:mm3aga.txt'
REPORT_STEP = 16384                     # write again when free chip memory drops by this much
REFUSAL = ('MM3 AGA version: this needs the AGA chip set, a 68020 or better and Kickstart 3.\n'
           'On an A1200 run SetPatch first (the normal Workbench start-up does).\n')

# A4-relative variables of the program (the names are ours)
SCREEN, NEWSCREEN, INTUITION, PALETTE = -0x1a90, -0x350c, -0x1cbc, -0x12dc
GFX, DOS, FADED = -0x1b7c, -0x1a94, -0x1a88

# places in the first code hunk
R_DELAY, R_FADE, R_PALETTE, R_FLIP, R_FREE, R_START_JMP = 0x6524, 0x6550, 0x92fe, 0x9322, 0x81a8, 0x18


def w(*words):
    return b''.join(struct.pack('>H', x & 0xffff) for x in words)


def l(*longs):
    return b''.join(struct.pack('>I', x & 0xffffffff) for x in longs)


# ── the file ────────────────────────────────────────────────────────────────
def layout(b):
    """positions in the executable: root hunks, their relocation blocks, the overlay table, each overlay's code"""
    u = lambda p: struct.unpack_from('>I', b, p)[0]

    def header(p):
        assert u(p) == 0x3f3
        p += 4
        while u(p):
            p += 4 + 4 * u(p)
        p += 4
        first, last = u(p + 4), u(p + 8)
        return p + 12 + 4 * (last - first + 1), p + 12

    L = {'root': [], 'ov': []}
    p, L['sizes'] = header(0)
    while p < len(b):
        t = u(p) & 0x3fffffff
        if t in (0x3e9, 0x3ea):
            n = 4 * u(p + 4)
            hunk = {'len': p + 4, 'data': p + 8, 'size': n, 'reloc_end': None, 'relocs': []}
            (L['root'] if 'table' not in L else L['ov']).append(hunk)
            p += 8 + n
        elif t == 0x3eb:
            p += 8
        elif t == 0x3ec:
            hunk = (L['ov'] or L['root'])[-1]
            p += 4
            while u(p):
                n, target = u(p), u(p + 4)
                hunk['relocs'] += [(target, p + 8 + 4 * i) for i in range(n)]
                p += 8 + 4 * n
            hunk['reloc_end'] = p
            p += 4
        elif t in (0x3f2, 0x3f6):
            p += 4
        elif t == 0x3f5:
            n = u(p + 4)
            L['table'], L['table_longs'] = p + 8, n + 1
            p += 8 + 4 * (n + 1)
        elif t == 0x3f3:
            p, _ = header(p)
        else:
            raise ValueError('unexpected hunk %X at %X' % (t, p))
    return L


def overlay_offset_slots(b, L):
    """file positions of the overlay table longs that are file offsets of overlays"""
    starts = []
    for i in range(L['table_longs']):
        at = L['table'] + 4 * i
        v = struct.unpack_from('>I', b, at)[0]
        if 0x10000 <= v <= len(b) - 4 and v % 4 == 0 and struct.unpack_from('>I', b, v)[0] == 0x3f3:
            starts.append(at)
    return starts


# ── a very small assembler for the new code ─────────────────────────────────
class Asm:
    def __init__(self, org):
        self.org, self.b, self.labels, self.fix, self.relocs = org, bytearray(), {}, [], []

    def here(self):
        return self.org + len(self.b)

    def label(self, name):
        assert name not in self.labels
        self.labels[name] = self.here()

    def __call__(self, *words):
        self.b += w(*words)

    def long(self, *longs):
        self.b += l(*longs)

    def raw(self, data):
        self.b += data

    def rel(self, opcode, name, add=0):
        """an instruction with a 16-bit PC-relative displacement: branches, lea d16(pc)"""
        self(opcode)
        self.fix.append((len(self.b), name, add))
        self(0)

    def absolute(self, opcode, target):
        """jsr / jmp to an offset in the first code hunk; gets a relocation entry"""
        self(opcode)
        self.relocs.append(self.here())
        self.long(target)

    def finish(self):
        for at, name, add in self.fix:
            d = self.labels[name] + add - (self.org + at)
            assert -0x8000 <= d < 0x8000, name
            struct.pack_into('>h', self.b, at, d)
        while len(self.b) & 3:
            self(0x4e71)
        return bytes(self.b)


BRA, BSR, BNE, BEQ, BCC, BPL, BLS, BLT, BLE = 0x6000, 0x6100, 0x6600, 0x6700, 0x6400, 0x6a00, 0x6300, 0x6d00, 0x6f00
LEA_A0, LEA_A1, LEA_A2 = 0x41fa, 0x43fa, 0x45fa
SAVE_ALL, LOAD_ALL = (0x48e7, 0xfffe), (0x4cdf, 0x7fff)          # d0-d7/a0-a6
SAVE, LOAD = (0x48e7, 0x3f3e), (0x4cdf, 0x7cfc)                  # d2-d7/a2-a6

# the variables of the report, in longs from 'vars'
V_START, V_FIRST, V_LOW, V_LARGE_AT_LOW, V_MIN_LARGE, V_FLIPS, V_WRITTEN, V_FETCH = range(0, 32, 4)
FIELDS = (('display fetch width in bits (want 64): ', V_FETCH),
          ('free chip before the screen opened:   ', V_START),
          ('free chip at the first picture:       ', V_FIRST),
          ('lowest free chip seen:                ', V_LOW),
          ('largest free block at that moment:    ', V_LARGE_AT_LOW),
          ('smallest largest-block seen:          ', V_MIN_LARGE),
          ('pictures shown (page flips):          ', V_FLIPS))


def new_code(org, start_target, flip_prologue, free_prologue):
    a = Asm(org)

    # ── before anything else: is this an AGA machine with a 68020? (68000 instructions only up to the answer)
    a.label('check')
    a(*SAVE_ALL)
    a(0x2c78, 0x0004)                       # movea.l 4.w,a6
    a(0x7202)                               # moveq #MEMF_CHIP,d1
    a(0x4eae, -216)                         # AvailMem
    a.rel(LEA_A0, 'vars', V_START)
    a(0x2080)                               # move.l d0,(a0)
    a(0x082e, 0x0001, 0x0129)               # btst #AFB_68020,AttnFlags+1(a6)
    a.rel(BEQ, 'refuse')
    a.rel(LEA_A1, 'gfxname')
    a(0x7027)                               # moveq #39,d0
    a(0x4eae, -552)                         # OpenLibrary
    a(0x4a80)                               # tst.l d0
    a.rel(BEQ, 'refuse')
    a(0x2240)                               # movea.l d0,a1
    a(0x0829, 0x0002, 0x00ec)               # btst #GFXB_AA_ALICE,ChipRevBits0(a1)
    a.rel(BEQ, 'refuse_close')
    a(0x0829, 0x0003, 0x00ec)               # btst #GFXB_AA_LISA
    a.rel(BEQ, 'refuse_close')
    a(0x4eae, -414)                         # CloseLibrary
    a(*LOAD_ALL)
    a.absolute(0x4ef9, start_target)        # on into the program
    a.label('refuse_close')
    a(0x4eae, -414)
    a.label('refuse')
    a(0x93c9)                               # suba.l a1,a1
    a(0x4eae, -294)                         # FindTask
    a(0x2440)                               # movea.l d0,a2
    a(0x4aaa, 0x00ac)                       # tst.l pr_CLI(a2)
    a.rel(BNE, 'cli')
    a(0x41ea, 0x005c)                       # lea pr_MsgPort(a2),a0      (started from Workbench)
    a(0x4eae, -384)                         # WaitPort
    a(0x41ea, 0x005c)
    a(0x4eae, -372)                         # GetMsg
    a(0x2640)                               # movea.l d0,a3
    a(0x4eae, -132)                         # Forbid
    a(0x224b)                               # movea.l a3,a1
    a(0x4eae, -378)                         # ReplyMsg
    a.rel(BRA, 'leave')
    a.label('cli')
    a.rel(LEA_A1, 'dosname')
    a(0x7000)                               # moveq #0,d0
    a(0x4eae, -552)
    a(0x4a80)
    a.rel(BEQ, 'leave')
    a(0x2c40)                               # movea.l d0,a6
    a(0x4eae, -60)                          # Output
    a(0x2200)                               # move.l d0,d1
    a.rel(BEQ, 'closedos')
    a.rel(LEA_A0, 'refusal')
    a(0x2408)                               # move.l a0,d2
    a(0x263c)
    a.long(len(REFUSAL))                    # move.l #len,d3
    a(0x4eae, -48)                          # Write
    a.label('closedos')
    a(0x224e)                               # movea.l a6,a1
    a(0x2c78, 0x0004)
    a(0x4eae, -414)
    a.label('leave')
    a(*LOAD_ALL)
    a(0x7014, 0x4e75)                       # moveq #20,d0 ; rts

    # ── replaces the palette load; its first call (no screen yet) opens the screen instead
    a.label('palette')
    a(0x4aac, SCREEN)                       # tst.l screen(a4)
    a.rel(BNE, 'load_palette')
    a(*SAVE)
    a(0x41ec, NEWSCREEN)                    # lea NewScreen(a4),a0
    a.rel(LEA_A1, 'tags')
    a(0x2c6c, INTUITION)
    a(0x4eae, -612)                         # OpenScreenTagList -> d0
    a(*LOAD)
    a(0x4e75)
    a.label('load_palette')
    a(*SAVE)
    a(0x7c00, 0x7e00)                       # moveq #0,d6 ; moveq #0,d7
    a.rel(BSR, 'send')
    a(*LOAD)
    a(0x4e75)

    # send 256 colours.  d6 = 0: each component minus d7 (not below 0); d6 = 1: each component at most d7
    a.label('send')
    a.rel(LEA_A2, 'table')
    a(0x24fc)
    a.long(256 << 16)                       # LoadRGB32 header: 256 colours from 0
    # colours 0..31, then 32..63 the same again: the program's 3/4 shrinker spills bits of a cell of 16 pixels or less
    # into the following plane; on 8 planes the spill of the fifth plane is stored, and must not change the colour
    for bank in ('low', 'twin'):
        a(0x41ec, PALETTE)                  # lea palette(a4),a0         the game's 32 colours, 4 bits each
        a(0x7a1f)                           # moveq #31,d5
        a.label(bank)
        a(0x3818)                           # move.w (a0)+,d4
        a(0x3204, 0xe049)                   # move.w d4,d1 ; lsr.w #8,d1
        a.rel(BSR, 'comp4')
        a(0x3204, 0xe849)                   # lsr.w #4,d1
        a.rel(BSR, 'comp4')
        a(0x3204)
        a.rel(BSR, 'comp4')
        a(0x51cd)
        a.fix.append((len(a.b), bank, 0))
        a(0)                                # dbf d5
    a.rel(LEA_A0, 'upper')
    a(0x3a3c, 192 * 3 - 1)                  # move.w #n,d5               colours 64..255, 8 bits each
    a.label('high')
    a(0x7200, 0x1218)                       # moveq #0,d1 ; move.b (a0)+,d1
    a.rel(BSR, 'comp8')
    a(0x51cd)
    a.fix.append((len(a.b), 'high', 0))
    a(0)
    a(0x429a)                               # clr.l (a2)+
    a(0x206c, SCREEN)                       # movea.l screen(a4),a0
    a(0x41e8, 0x002c)                       # lea sc_ViewPort(a0),a0
    a.rel(LEA_A1, 'table')
    a(0x2c6c, GFX)
    a(0x4eae, -882)                         # LoadRGB32
    a(0x4e75)
    a.label('comp4')
    a(0x0241, 0x000f, 0xc2fc, 0x0011)       # andi.w #15,d1 ; mulu.w #17,d1
    a.label('comp8')
    a(0x4a46)                               # tst.w d6
    a.rel(BNE, 'least')
    a(0x9247)                               # sub.w d7,d1
    a.rel(BPL, 'keep')
    a(0x7200)
    a.rel(BRA, 'keep')
    a.label('least')
    a(0xb247)                               # cmp.w d7,d1
    a.rel(BLS, 'keep')
    a(0x3207)                               # move.w d7,d1
    a.label('keep')
    a(0x0281, 0x0000, 0x00ff)               # andi.l #255,d1
    a(0x4c3c, 0x1000, 0x0101, 0x0101)       # mulu.l #$01010101,d1
    a(0x24c1, 0x4e75)                       # move.l d1,(a2)+ ; rts

    # ── replaces the fade: same arguments (mode, speed), same 16 steps, same "already dark" flag
    a.label('fade')
    a(*SAVE)
    a(0x302f, 48)                           # move.w mode(sp),d0
    a(0x342f, 50, 0x48c2)                   # move.w speed(sp),d2 ; ext.l d2
    a(0x4a40)                               # tst.w d0
    a.rel(BEQ, 'out')
    a(0x5340)                               # subq.w #1,d0
    a.rel(BEQ, 'in')
    a.rel(BRA, 'faded')
    a.label('out')
    a(0x0c2c, 0x0001, FADED)                # cmpi.b #1,faded(a4)
    a.rel(BEQ, 'faded')
    a(0x197c, 0x0001, FADED)
    a(0x7c00)                               # moveq #0,d6
    a.rel(BRA, 'steps')
    a.label('in')
    a(0x4a2c, FADED)                        # tst.b faded(a4)
    a.rel(BEQ, 'faded')
    a(0x422c, FADED)
    a(0x7c01)
    a.label('steps')
    a(0x7601)                               # moveq #1,d3
    a.label('step')
    a(0x3e03, 0xcefc, 0x0011)               # move.w d3,d7 ; mulu.w #17,d7
    a.rel(BSR, 'send')
    a(0x2f02)                               # move.l d2,-(sp)
    a.absolute(0x4eb9, R_DELAY)             # the program's own step delay
    a(0x584f)                               # addq.w #4,sp
    a(0x5243, 0x0c43, 0x0010)               # addq.w #1,d3 ; cmpi.w #16,d3
    a.rel(BLE, 'step')
    a.label('faded')
    a(*LOAD)
    a(0x4e75)

    # ── hooks for the report
    a.label('flip_hook')
    a.rel(BSR, 'flip_sample')
    a.raw(flip_prologue)                    # the two displaced instructions, copied from the user's file
    a.absolute(0x4ef9, R_FLIP + 8)
    a.label('free_hook')
    a.rel(BSR, 'sample')
    a.raw(free_prologue)
    a.absolute(0x4ef9, R_FREE + 8)

    a.label('sample')                       # keeps every register
    a(*SAVE_ALL)
    a(0x2c78, 0x0004)
    a(0x7202, 0x4eae, -216, 0x2800)         # d4 = AvailMem(MEMF_CHIP)
    a(0x223c, 0x0002, 0x0002, 0x4eae, -216, 0x2a00)    # d5 = AvailMem(MEMF_CHIP | MEMF_LARGEST)
    a.rel(LEA_A2, 'vars')
    a(0xb8aa, V_LOW)                        # cmp.l low,d4
    a.rel(BCC, 'not_low')
    a(0x2544, V_LOW, 0x2545, V_LARGE_AT_LOW)
    a.label('not_low')
    a(0xbaaa, V_MIN_LARGE)
    a.rel(BCC, 'not_min')
    a(0x2545, V_MIN_LARGE)
    a.label('not_min')
    a(*LOAD_ALL)
    a(0x4e75)

    a.label('flip_sample')                  # keeps every register
    a(*SAVE_ALL)
    a.rel(BSR, 'sample')
    a.rel(LEA_A2, 'vars')
    a(0x52aa, V_FLIPS)                      # addq.l #1,flips
    a(0x0caa, 0x0000, 0x0001, V_FLIPS)      # cmpi.l #1,flips
    a.rel(BNE, 'later')
    a(0x2c78, 0x0004, 0x7202, 0x4eae, -216)
    a(0x2540, V_FIRST)
    a.rel(BRA, 'flipped')
    a.label('later')
    a(0x202a, V_WRITTEN, 0x90aa, V_LOW)     # d0 = written - low
    a(0x0c80)
    a.long(REPORT_STEP)
    a.rel(BLT, 'flipped')
    a(0x256a, V_LOW, V_WRITTEN)
    a.rel(BSR, 'fetch')
    a.rel(BSR, 'report')
    a.label('flipped')
    a(*LOAD_ALL)
    a(0x4e75)

    # the display fetch width the system chose: the last FMODE move of the live copper list (a2 = vars)
    a.label('fetch')
    a(0x7400)                               # moveq #0,d2                 0 = none found
    a(0x206c, GFX)
    a(0x2028, 0x0022)                       # gb_ActiView
    a.rel(BEQ, 'fetched')
    a(0x2040, 0x2028, 0x0004)               # v_LOFCprList
    a.rel(BEQ, 'fetched')
    a(0x2040, 0x2268, 0x0004)               # a1 = start
    a(0x3228, 0x0008)                       # d1 = MaxCount
    a.label('copper')
    a(0x4a41)
    a.rel(BLE, 'fetched')
    a(0x2019)                               # move.l (a1)+,d0
    a(0x0c80, 0xffff, 0xfffe)
    a.rel(BEQ, 'fetched')
    a(0x2600, 0x4843)                       # d3 = the register half
    a(0x0c43, 0x01fc)
    a.rel(BNE, 'next_move')
    a(0x0240, 0x0003)
    a(0x7410)                               # 16
    a(0x4a40)
    a.rel(BEQ, 'next_move')
    a(0x7420)                               # 32
    a(0x0c40, 0x0003)
    a.rel(BNE, 'next_move')
    a(0x7440)                               # 64
    a.label('next_move')
    a(0x5341)
    a.rel(BRA, 'copper')
    a.label('fetched')
    a(0x2542, V_FETCH)
    a(0x4e75)

    a.label('report')                       # a2 = vars
    for i, (_, var) in enumerate(FIELDS):
        a(0x202a, var)
        a.rel(LEA_A0, 'field%d' % i, 8)
        a.rel(BSR, 'decimal')
    a(0x2c6c, DOS)
    a.rel(LEA_A0, 'path')
    a(0x2208)                               # move.l a0,d1
    a(0x243c, 0x0000, 1006)                 # MODE_NEWFILE
    a(0x4eae, -30)                          # Open
    a(0x2800)
    a.rel(BEQ, 'reported')
    a(0x2200)
    a.rel(LEA_A0, 'text')
    a(0x2408, 0x263c)
    a.fix_len = len(a.b)
    a.long(0)                               # length, filled below
    a(0x4eae, -48)                          # Write
    a(0x2204)
    a(0x4eae, -36)                          # Close
    a.label('reported')
    a(0x4e75)

    a.label('decimal')                      # d0 right-justified into the 8 characters ending at a0
    a(0x7407)
    a.label('blank')
    a(0x113c, 0x0020, 0x51ca)
    a.fix.append((len(a.b), 'blank', 0))
    a(0)
    a(0x5048)                               # addq.w #8,a0
    a.label('digit')
    a(0x4c7c, 0x0001, 0x0000, 0x000a)       # divul.l #10,d1:d0
    a(0x0601, 0x0030, 0x1101)               # '0' + rest -> -(a0)
    a(0x4a80)
    a.rel(BNE, 'digit')
    a(0x4e75)

    # ── data
    for name, value in (('gfxname', 'graphics.library'), ('dosname', 'dos.library'), ('path', REPORT_PATH)):
        a.label(name)
        a.raw(value.encode() + b'\0')
        if len(a.b) & 1:
            a.raw(b'\0')
    a.label('refusal')
    a.raw(REFUSAL.encode())
    if len(a.b) & 1:
        a.raw(b'\0')
    a.label('text')
    start = len(a.b)
    a.raw(b'MM3 AGA round 1 report\n')
    for i, (caption, _) in enumerate(FIELDS):
        a.raw(caption.encode())
        a.label('field%d' % i)
        a.raw(b'       0\n')
    struct.pack_into('>I', a.b, a.fix_len, len(a.b) - start)
    while len(a.b) & 3:
        a.raw(b'\0')
    a.label('tags')
    a.long(0x80000032, 0, 0x80000025, 8, 0, 0)     # SA_DisplayID lores, SA_Depth 8, TAG_DONE
    a.label('vars')
    a.long(0, 0, 0x7fffffff, 0, 0x7fffffff, 0, 0x7fffffff, 0)
    a.label('upper')
    a.raw(bytes(192 * 3))                   # colours 64..255: black until there are pictures that use them
    a.label('table')
    a.raw(bytes(4 + 256 * 12 + 4))
    return a, a.finish()


# ── the patch ───────────────────────────────────────────────────────────────
def patch(b):
    """-> (the new executable, facts for the checks)"""
    L = layout(b)
    code, data = L['root'][0], L['root'][1]
    out = bytearray(patch_painter.patch(b))             # 8-plane painter, redraw, tiles; same length
    changed = {'root': [], 'ov1': [], 'data': []}

    def put(area, base, at, old, new):
        p = base + at
        assert bytes(out[p:p + len(old)]) == old, 'unexpected bytes at %s+%X' % (area, at)
        out[p:p + len(new)] = new
        changed[area].append((at, len(new)))

    c, ov1, d = code['data'], L['ov'][0]['data'], data['data']
    old_screen, new_screen = l(5 * 8000), l(SCREEN_BYTES)
    for at, op in ((0x19f0, 0x263c), (0x1c4a, 0x263c), (0x921c, 0x203c), (0x922e, 0x203c)):
        put('root', c, at, w(op) + old_screen, w(op) + new_screen)          # screen save file, FreeMem sizes
    put('root', c, 0x1e20, w(0x2200, 0xe588, 0xd081), w(0xe788, 0x4e71, 0x4e71))    # save-under: x8, not x5
    put('root', c, 0x1e54, w(0x177c, 0x0005), w(0x177c, 0x0008))            # ... BitMap depth
    put('root', c, 0x1e7e, w(0x0c85, 0x0000, 0x0005), w(0x0c85, 0x0000, 0x0008))    # ... plane pointers
    for at in (0x2ce, 0x2e8):
        put('ov1', ov1, at, w(0x7005), w(0x7008))                           # InitBitMap depth
    for at in (0x2fc, 0x326):
        put('ov1', ov1, at, w(0x203c) + old_screen, w(0x203c) + new_screen)  # AllocMem
    put('ov1', ov1, 0x380, w(0x0c44, 0x0005), w(0x0c44, 0x0008))            # plane pointers
    # unpack buffer: moveq #CHIP ; push ; push.l #size ; alloc ; keep ; keep the end too
    at = 0xdc
    old = bytes(out[ov1 + at:ov1 + at + 30])
    assert old[:8] == w(0x4878, 0x0002, 0x4878, 0x56b8) and old[20:22] == w(0x0680), 'unpack allocation not found'
    new = w(0x7002, 0x2f00, 0x2f3c) + l(UNPACK_BYTES) + old[8:16] + w(0x0680) + l(UNPACK_BYTES) + old[26:30] + w(0x4e71)
    put('ov1', ov1, at, old, new)
    # OpenScreen: through the palette routine, which opens the screen when there is none
    old = bytes(out[ov1 + 0x39c:ov1 + 0x3a8])
    assert old[:4] == w(0x41ec, NEWSCREEN) and old[8:] == w(0x4eae, -0xc6), 'OpenScreen not found'
    put('ov1', ov1, 0x39c, old, w(0x4eac, -0x7e72) + w(0x4e71) * 4)
    put('data', d, 0x7ffe + NEWSCREEN + 8, w(5), w(8))                      # NewScreen.Depth

    # the new code
    new_org = code['size']
    start_target = struct.unpack_from('>I', b, c + R_START_JMP + 2)[0]
    assert b[c + R_START_JMP:c + R_START_JMP + 2] == w(0x4ef9)
    flip_prologue = b[c + R_FLIP:c + R_FLIP + 8]
    free_prologue = b[c + R_FREE:c + R_FREE + 8]
    assert flip_prologue[:2] == w(0x48e7) and free_prologue[:2] == w(0x48e7)
    reloc_at = {struct.unpack_from('>I', b, p)[0] for _, p in code['relocs']}
    a, new = new_code(new_org, start_target, flip_prologue, free_prologue)

    new_relocs = list(a.relocs)
    put('root', c, R_START_JMP + 2, l(start_target), l(a.labels['check']))  # already a relocated jmp
    for site, label, pad in ((R_PALETTE, 'palette', 0), (R_FADE, 'fade', 0), (R_FLIP, 'flip_hook', 1),
                             (R_FREE, 'free_hook', 1)):
        length = 6 + 2 * pad
        assert not any(site - 3 <= r < site + length for r in reloc_at), 'relocation inside %X' % site
        head = bytes(out[c + site:c + site + length])
        assert head[:2] in (w(0x48e7), w(0x4e55)), 'not a routine start at %X' % site
        put('root', c, site, head, w(0x4ef9) + l(a.labels[label]) + w(0x4e71) * pad)
        new_relocs.append(site + 2)

    # rebuild: header size, code length, appended code, extra relocations, the rest moved
    grown = code['size'] + len(new)
    group = l(len(new_relocs), 0, *new_relocs)
    end = code['reloc_end']
    head = bytearray(out[:c + code['size']])
    struct.pack_into('>I', head, L['sizes'], grown // 4)
    struct.pack_into('>I', head, code['len'], grown // 4)
    result = bytearray(head + new + out[c + code['size']:end] + group + out[end:])
    delta = len(new) + len(group)
    L2 = layout_moved(b, L, delta)
    for slot in overlay_offset_slots(b, L):
        v = struct.unpack_from('>I', b, slot)[0]
        struct.pack_into('>I', result, slot + delta, v + delta)
    facts = {'labels': a.labels, 'new_org': new_org, 'new_len': len(new), 'new_relocs': new_relocs, 'delta': delta,
             'changed': changed, 'overlays': L2}
    return bytes(result), facts


def layout_moved(b, L, delta):
    return [struct.unpack_from('>I', b, s)[0] + delta for s in overlay_offset_slots(b, L)]


def build():
    b = open(EXE, 'rb').read()
    if hashlib.sha256(b).hexdigest() != patch_painter.SHA256:
        sys.exit('not the executable these offsets were worked out on; nothing written')
    out, facts = patch(b)
    assert len(facts['overlays']) == 8, 'overlay table not understood'
    layout(out)                                                  # must still parse
    return out, facts


def main():
    out, facts = build()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    open(OUT, 'wb').write(out)
    print('wrote %s: %d bytes (+%d), %d overlays moved; needs the converted archives' %
          (os.path.relpath(OUT, REPO), len(out), facts['delta'], len(facts['overlays'])))


if __name__ == '__main__':
    main()

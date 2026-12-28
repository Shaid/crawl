#!/usr/bin/env python3
"""AGA version: make a 256-colour (8 bitplane) copy of the user's Might and Magic III executable.

    python3 scripts/mm3_aga/patch_game.py       # writes build/mm3-aga/Might&MagicIII.aga

Use install.py to get a ready folder: the patched program only works with the converted archives (convert_cc.py).
It has run in Amiberry, never on a real Amiga.

What is changed (R+x = offset in the first code hunk, OV1+x in overlay 1; see docs/mm3/amiga/aga-study.md):
  * the painter, redraw and tile blit work on 8 colour planes (patch_painter.py)
  * screen memory, bitmaps, screen depth, full-screen save files, window save-under, unpack buffer: 8-plane sizes
  * new code appended to the first code hunk: machine check before anything else, OpenScreenTagList, 256-colour
    palette and fades through LoadRGB32, and a small report file (free chip memory, display fetch width)
  * faster drawing: page copy and flip, unpacker and shrinkers (speed_code), prepared pictures kept in chip memory
    (prepare_code, cache_code), one showing of the page a printed text instead of two (speed_patches)
The appended code moves every overlay in the file, so the offsets in the overlay table are rewritten.
Only the few bytes needed to recognise a place are written here; displaced instructions are copied from the user's file.
"""
import hashlib, os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.append(HERE)                                          # not in front: emu.py here is the runner, not the harness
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
GFX, DOS, EXEC, FADED = -0x1b7c, -0x1a94, -0x1cc0, -0x1a88

# places in the first code hunk
R_DELAY, R_FADE, R_PALETTE, R_FLIP, R_FREE, R_START_JMP = 0x6524, 0x6550, 0x92fe, 0x9322, 0x81a8, 0x18
# speed (round 2): the page copy, the two calls that rebuild the display after a flip, the screen's closing, the clear
# before unpacking and the unpack loops
R_COPY, R_SHOW, R_CLOSE, R_CLEAR, R_UNPACK, R_SHRINKERS, R_REDRAWN = 0x9384, 0x9368, 0x9266, 0x2580, 0x26c4, 0x2726, 0x26be
R_DRAW = 0x2b9a                                         # the painter from 'buffer ready' on
R_PICTURE_FORM, R_PICTURE_ROWS, R_BUFFER = 0x143c, 0x1442, 0x6572     # data-hunk variables of the painter
R_ROW_BYTES, R_PAD, R_PLANE_BYTES, R_OFFSET_X, R_OFFSET_Y = 0x1462, 0x1464, 0x1466, 0x143e, 0x1440
# round 3: the end of the text printer, the painter's waits, its mirroring, the program's memory request
R_PRINTED, R_LIST_WAITS, R_LIST_END, R_AGAIN, R_AGAIN_FROM = 0x119c, (0x2436, 0x2464), 0x2494, 0x2ff0, 0x3040
R_BLITS, R_MIRROR_RAW, R_MIRROR, R_MIRRORED, R_ALLOC = (0x2ede, 0x3374), 0x25cc, 0x2c4c, 0x2cac, 0x678a
R_PREPARED = 0x1430                                     # a scratch long of the old shrinkers: the prepared picture
CACHE_BYTES = 256 * 1024                # chip memory for prepared pictures, and the free chip memory that must be left:
CACHE_FROM = CACHE_BYTES + 256 * 1024   # it is only taken when this much is free,
CACHE_LEAVE = 192 * 1024                # and given back when less than this is left (or when the program gets a 'no')
COPY_CPU = 299                          # of the page's 64,000 bytes the processor copies this many times 64
SLOTS, SLOT = 128, 64                   # the table of prepared pictures
BITMAPS, PAGE_INDEX = -0x1b5c, -0x1b5e                  # the two BitMap pointers, the word that says which is which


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
        self.data_relocs = []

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

    def data_long(self, offset):
        """an absolute long that points into the data hunk; gets its own relocation entry"""
        self.data_relocs.append(self.here())
        self.long(offset)

    def dbf(self, register, name):
        self(0x51c8 | register)
        self.fix.append((len(self.b), name, 0))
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
BCS, BMI = 0x6500, 0x6b00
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
# the kept pictures' state, from 'cache' (they follow the report's longs, so the report can show them)
(C_ARENA, C_END, C_HEAD, C_LIMIT, C_TOP, C_TABLE, C_BASE, C_KEY, C_SOURCE, C_STOP, C_KEPT, C_HITS, C_MISSES, C_GIVEN,
 C_MODE) = range(0, 60, 4)
C_HIT, C_LONGS = C_MODE + 2, 15
V_CACHE = 32
FIELDS += (('pictures taken ready from memory:     ', V_CACHE + C_HITS),
           ('pictures prepared anew:               ', V_CACHE + C_MISSES),
           ('picture memory given back (times):    ', V_CACHE + C_GIVEN))
# one slot of the table: the picture's key (address of its second cell offset in the sheet), the prepared data, form
# and mirror bit, the painter's five variables, and a sample of the source, checked at every use
S_KEY, S_DATA, S_MODE, S_VARS, S_SAMPLE = 0, 4, 8, 10, 20


def new_code(org, start_target, flip_prologue, free_prologue, mirror_start, colours):
    a = Asm(org)
    a.mirror_start = mirror_start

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
    a(0x41ec, PALETTE)                      # lea palette(a4),a0         the game's 32 colours, 4 bits each
    a(0x7a1f)                               # moveq #31,d5
    a.label('low')
    a(0x3818)                               # move.w (a0)+,d4
    a(0x3204, 0xe049)                       # move.w d4,d1 ; lsr.w #8,d1
    a.rel(BSR, 'comp4')
    a(0x3204, 0xe849)                       # lsr.w #4,d1
    a.rel(BSR, 'comp4')
    a(0x3204)
    a.rel(BSR, 'comp4')
    a.dbf(5, 'low')
    a.rel(LEA_A0, 'upper')
    a(0x3a3c, 224 * 3 - 1)                  # move.w #n,d5               colours 32..255, 8 bits each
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
    a(0x48e7, 0xc0c0)                       # movem.l d0-d1/a0-a1,-(sp)
    a(0x206f, 20, 0x2010)                   # movea.l 20(sp),a0 ; move.l (a0),d0      the block to be freed
    a.rel(BEQ, 'nothing_freed')
    a(0x5980, 0x2240, 0x2211, 0xd280)       # subq.l #4,d0 ; movea.l d0,a1 ; move.l (a1),d1 (its length) ; add.l d0,d1
    a.rel(BSR, 'cache_forget')
    a.label('nothing_freed')
    a(0x4cdf, 0x0303)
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
    a(0x0c84)
    a.long(CACHE_LEAVE)                     # cmpi.l #n,d4
    a.rel(BCC, 'enough')
    a.rel(BSR, 'cache_release')
    a.label('enough')
    a(*LOAD_ALL)
    a(0x4e75)

    a.label('flip_sample')                  # keeps every register
    a(*SAVE_ALL)
    a.rel(LEA_A2, 'vars')
    a(0x52aa, V_FLIPS)                      # addq.l #1,flips
    a(0x202a, V_FLIPS, 0x5580, 0xb0bc)      # the first two pictures and then every 16th: asking takes time
    a.long(0xffffffff)                      # d0 = flips - 2 ; cmp.l #-1,d0
    a.rel(BEQ, 'look')
    a(0x0200, 0x000f)                       # andi.b #15,d0
    a.rel(BNE, 'flipped')
    a.label('look')
    a.rel(BSR, 'sample')
    a.rel(BSR, 'cache_get')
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

    speed_code(a)
    cache_code(a)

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
    a.raw(b'MM3 AGA round 3 report\n')
    for i, (caption, _) in enumerate(FIELDS):
        a.raw(caption.encode())
        a.label('field%d' % i)
        a.raw(b'       0\n')
    struct.pack_into('>I', a.b, a.fix_len, len(a.b) - start)
    while len(a.b) & 3:
        a.raw(b'\0')
    a.label('tags')
    a.long(0x80000032, 0, 0x80000025, 8, 0, 0)     # SA_DisplayID lores, SA_Depth 8, TAG_DONE
    a.label('dbuf')
    a.long(0, 0)                            # the DBufInfo, its reply port
    a.label('vars')
    a.long(0, 0, 0x7fffffff, 0, 0x7fffffff, 0, 0x7fffffff, 0)
    assert len(a.b) - (a.labels['vars'] - org) == V_CACHE
    a.label('cache')
    a.long(*[0] * C_LONGS)
    a.label('upper')
    a.raw(colours)                          # colours 32..255: the DOS pictures' (black with the Amiga pictures)
    a.label('table')
    a.raw(bytes(4 + 256 * 12 + 4))
    struct.pack_into('>I', a.b, a.fix_hit, a.labels['cache'] + C_HIT)
    return a, a.finish()


def wait_blit(a, name):
    a.label(name)
    a(0x0839, 0x0006, 0x00df, 0xf002)       # btst #6,DMACONR     (twice: the first reading can be stale)
    a(0x0839, 0x0006, 0x00df, 0xf002)
    a.rel(BNE, name)


def speed_code(a):
    """round 2: faster page copy, page flip and unpacking (68020, AGA, graphics 39)"""
    # ── copy the shown page to the hidden one.  The 8 planes are one block of 64,000 bytes: the blitter copies the
    # upper part while the processor copies the lower one
    assert COPY_CPU % 3 == 2                                    # 48 bytes a pass and 32 left over
    a.label('copy_page')
    a(0x48e7, 0x3f3e)                       # movem.l d2-d7/a2-a6,-(sp)
    a(0x2c6c, GFX)
    a(0x4eae, -456)                         # OwnBlitter
    a(0x4eae, -228)                         # WaitBlit
    a(0x302c, PAGE_INDEX, 0x48c0)           # move.w index(a4),d0 ; ext.l d0
    a(0x41ec, BITMAPS)                      # lea bitmaps(a4),a0
    a(0x2270, 0x0c00)                       # movea.l (a0,d0.l*4),a1       the hidden page's BitMap
    a(0x2269, 0x0008)                       # movea.l Planes[0](a1),a1
    a(0x7201, 0x9280)                       # moveq #1,d1 ; sub.l d0,d1
    a(0x2070, 0x1c00)                       # movea.l (a0,d1.l*4),a0       the shown page's
    a(0x2068, 0x0008)                       # movea.l Planes[0](a0),a0
    a(0x2448, 0x2649)                       # movea.l a0,a2 ; movea.l a1,a3
    a(0x4bf9, 0x00df, 0xf000)               # lea $dff000,a5
    a(0x41e8, 64 * COPY_CPU, 0x43e9, 64 * COPY_CPU)             # lea n(a0),a0 ; lea n(a1),a1
    a(0x2b48, 0x0050, 0x2b49, 0x0054)       # move.l a0,BLTAPT ; move.l a1,BLTDPT
    a(0x2b7c)
    a.long(0x09f00000)
    a(0x0040)                               # A -> D
    a(0x70ff, 0x2b40, 0x0044)               # first and last word masks
    a(0x7000, 0x2b40, 0x0064)               # no modulo
    a(0x3b7c, 1000 - COPY_CPU, 0x005c)      # BLTSIZV: the rest of the 1,000 rows
    a(0x3b7c, 32, 0x005e)                   # BLTSIZH: of 32 words; starts
    a(0x2f0c)                               # move.l a4,-(sp)
    a(0x4bea, 64 * COPY_CPU - 32)           # lea n(a2),a5
    a.label('copy_cpu')
    a(0x4cda, 0x53ff)                       # movem.l (a2)+,d0-d7/a0-a1/a4/a6
    a(0x48d3, 0x53ff)                       # movem.l d0-d7/a0-a1/a4/a6,(a3)
    a(0x47eb, 0x0030)                       # lea 48(a3),a3
    a(0xb5cd)                               # cmpa.l a5,a2
    a.rel(BCS, 'copy_cpu')
    a(0x4cda, 0x00ff, 0x48d3, 0x00ff)       # the last 32 bytes
    a(0x285f)                               # movea.l (sp)+,a4
    a(0x2c6c, GFX)
    a(0x4eae, -228)                         # WaitBlit
    a(0x4eae, -462)                         # DisownBlitter
    a(0x4cdf, 0x7cfc)
    a(0x4e75)

    # ── show the new page: a0 = the screen, whose RasInfo already points at the new BitMap.  ChangeVPBitMap only
    # pokes the copper list; MakeScreen and RethinkDisplay built it anew every time
    a.label('show_page')
    a(0x48e7, 0x0030)                       # movem.l a2-a3,-(sp)
    a(0x2648)                               # movea.l a0,a3
    a.rel(LEA_A2, 'dbuf')
    a(0x4a92)                               # tst.l (a2)
    a.rel(BNE, 'show_fast')
    a(0x4aaa, 0x0004)                       # tst.l 4(a2)              a reply port already?
    a.rel(BNE, 'have_port')
    a(0x2c78, 0x0004, 0x4eae, -666)         # CreateMsgPort
    a(0x2540, 0x0004)                       # move.l d0,4(a2)
    a.rel(BEQ, 'show_slow')
    a.label('have_port')
    a(0x2c6c, GFX, 0x41eb, 0x002c)
    a(0x4eae, -966)                         # AllocDBufInfo
    a(0x2480)                               # move.l d0,(a2)
    a.rel(BEQ, 'show_slow')
    a(0x2040, 0x216a, 0x0004, 0x0016)       # movea.l d0,a0 ; dbi_SafeMessage.mn_ReplyPort = the port
    a.label('show_fast')
    a(0x2c6c, GFX)
    a(0x41eb, 0x002c)                       # the ViewPort
    # the program has already put the new BitMap into RasInfo; ChangeVPBitMap then finds nothing to change.  So it
    # gets the old one back for the call, and the new one again afterwards
    a(0x2452)                               # movea.l (a2),a2
    a(0x2268, 0x0024, 0x2269, 0x0004)       # a1 = RasInfo->BitMap, the new one
    a(0x202c, BITMAPS, 0xb3c0)              # move.l bitmaps(a4),d0 ; cmpa.l d0,a1
    a.rel(BNE, 'old_found')
    a(0x202c, BITMAPS + 4)
    a.label('old_found')
    a(0x2409)                               # move.l a1,d2
    a(0x2268, 0x0024, 0x2340, 0x0004)       # RasInfo->BitMap = old
    a(0x2242)                               # movea.l d2,a1
    a(0x4eae, -942)                         # ChangeVPBitMap
    a(0x206b, 0x0050, 0x2142, 0x0004)       # movea.l sc_ViewPort+RasInfo(a3),a0 ; move.l d2,4(a0)
    # the system answers the message when the old page is off the screen and may be written
    a.label('show_wait')
    a(0x2c78, 0x0004)
    a.rel(LEA_A2, 'dbuf')
    a(0x206a, 0x0004, 0x4eae, -384)         # WaitPort
    a(0x206a, 0x0004, 0x4eae, -372)         # GetMsg
    a(0x4a80)
    a.rel(BEQ, 'show_wait')
    a.rel(BRA, 'shown')
    a.label('show_slow')                    # no memory for the port or the DBufInfo: as before
    a(0x204b, 0x2c6c, INTUITION, 0x4eae, -378)
    a(0x2c6c, INTUITION, 0x4eae, -390)
    a.label('shown')
    a(0x4cdf, 0x0c00)
    a(0x4e75)

    a.label('close_screen')                 # the replaced 'if screen: CloseScreen', with the DBufInfo freed first
    a.rel(BSR, 'cache_release')
    a(0x48e7, 0x0020)                       # movem.l a2,-(sp)
    a.rel(LEA_A2, 'dbuf')
    a(0x2012)                               # move.l (a2),d0
    a.rel(BEQ, 'no_dbuf')
    a(0x4292)                               # clr.l (a2)
    a(0x2240, 0x2c6c, GFX, 0x4eae, -972)    # FreeDBufInfo
    a.label('no_dbuf')
    a(0x202a, 0x0004)                       # move.l 4(a2),d0
    a.rel(BEQ, 'no_port')
    a(0x42aa, 0x0004)                       # clr.l 4(a2)
    a(0x2040, 0x2c78, 0x0004, 0x4eae, -672) # DeleteMsgPort
    a.label('no_port')
    a(0x4cdf, 0x0400)                       # movem.l (sp)+,a2
    a(0x202c, SCREEN)
    a.rel(BEQ, 'no_screen')
    a(0x2040, 0x2c6c, INTUITION, 0x4eae, -66)
    a.label('no_screen')
    a(0x4e75)

    # ── a picture that has to be prepared: look for it among the kept ones first (cache_code)
    prepare_code(a)

    # ── the run-length unpacker, long words at a time.  a3 = stream, a4 = buffer (a1), (a2) = offset of a second
    # cell, a0 = sheet; d0, d1 free; leaves d1 = 0.  Skipped words are zeros in the first cell, kept in the second
    a.label('unpack')
    wait_blit(a, 'unpack_wait')
    for n in ('1', '2'):
        a.label('cell' + n)
        a(0x321b)                           # move.w (a3)+,d1
        a.rel(BMI, 'skip' + n)
        a(0x200c, 0x0800, 0x0001)           # move.l a4,d0 ; btst #1,d0
        a.rel(BEQ, 'aligned' + n)
        a(0x38db, 0x5341)                   # one word to a long boundary of the buffer ; subq.w #1,d1
        a.rel(BEQ, 'cell' + n)
        a.label('aligned' + n)
        a(0x3001, 0xe249)                   # move.w d1,d0 ; lsr.w #1,d1
        a.rel(BEQ, 'tail' + n)
        a(0x5341)                           # subq.w #1,d1
        a.label('long' + n)
        a(0x28db)                           # move.l (a3)+,(a4)+
        a.dbf(1, 'long' + n)
        a.label('tail' + n)
        a(0x0800, 0x0000)                   # btst #0,d0
        a.rel(BEQ, 'cell' + n)
        a(0x38db)                           # move.w (a3)+,(a4)+
        a.rel(BRA, 'cell' + n)
        a.label('skip' + n)
        a(0x4641)                           # not.w d1
        a.rel(BEQ, 'done' + n)
        if n == '2':
            a(0x7000, 0x3001, 0xd9c0, 0xd9c0)   # moveq #0,d0 ; move.w d1,d0 ; adda.l d0,a4 (twice)
        else:
            a(0x3001, 0xe249)               # move.w d1,d0 ; lsr.w #1,d1
            a.rel(BEQ, 'zerotail')
            a(0x5341)
            a.label('zero')
            a(0x429c)                       # clr.l (a4)+
            a.dbf(1, 'zero')
            a.label('zerotail')
            a(0x0800, 0x0000)
            a.rel(BEQ, 'cell1')
            a(0x425c)                       # clr.w (a4)+
        a.rel(BRA, 'cell' + n)
        a.label('done' + n)
        if n == '1':
            a(0x2b4b, C_STOP)               # move.l a3,stop(a5)       where the packed picture ended
            a(0x2012)                       # move.l (a2),d0
            a.rel(BEQ, 'done2')
            a(0x2648, 0xd7c0, 0x508b)       # movea.l a0,a3 ; adda.l d0,a3 ; addq.l #8,a3
            a(0x2849)                       # movea.l a1,a4
    a(0x7200)                               # moveq #0,d1
    a.rel(BRA, 'shrink')
    shrink_code(a)


# the packing of 4 source bytes (in d0) into fewer: the pixels each scale of the program keeps
def keep_3_of_4(a):                         # bits 7,6,5 and 3,2,1 of every byte -> 24 bits from the top
    a(0xe288, 0x0280, 0x7777, 0x7777)       # lsr.l #1,d0 ; andi.l
    a(0x2200, 0x0281, 0x7070, 0x7070)       # the upper three of each byte down to the lower three
    a(0xb380, 0xe289, 0x8081)               # eor.l d1,d0 ; lsr.l #1,d1 ; or.l d1,d0
    a(0x2200, 0x0281, 0x3f00, 0x3f00)       # move.l d0,d1 ; andi.l
    a(0xb380, 0xe489, 0x8081)               # eor.l d1,d0 ; lsr.l #2,d1 ; or.l d1,d0
    a(0xe948, 0xe988)                       # lsl.w #4,d0 ; lsl.l #4,d0


def keep_1_of_2(a):                         # bits 7,5,3,1 of every byte -> d0.w
    a(0xe288, 0x0280, 0x5555, 0x5555)
    for shift, mask in ((0xe289, 0x3333), (0xe489, 0x0f0f)):    # lsr.l #1,d1 / #2
        a(0x2200, shift, 0x8081, 0x0280, mask, mask)
    a(0x2200, 0xe889, 0x8081, 0x0280, 0x00ff, 0x00ff)           # lsr.l #4,d1
    a(0x2200, 0xe089, 0x8041)               # lsr.l #8,d1 ; or.w d1,d0


def keep_1_of_4(a):                         # bits 4 and 0 of every byte -> d0.b
    a(0x0280, 0x1111, 0x1111)
    a(0x2200, 0xe689, 0x8081, 0x0280, 0x0303, 0x0303)           # lsr.l #3,d1
    a(0x2200, 0xec89, 0x8081)               # lsr.l #6,d1
    a(0x2200, 0xe089, 0xe889, 0x8081)       # lsr.l #8,d1 ; lsr.l #4,d1


def shrink_code(a):
    """the 3/4, 1/2 and 1/4 shrinkers, four source bytes at a time in registers instead of a table lookup a byte.
    Same rows and columns as the program's, shrunk in place in the unpack buffer, 9 planes.  (The program's 3/4 routine
    leaves the high byte of its table index set for cells 16 pixels wide or less and garbles them from the second row
    on; that is not reproduced.)"""
    def word(opcode, at):
        a(opcode)
        a.data_long(at)

    a.label('shrink')
    word(0x1039, R_PICTURE_FORM)            # move.b form,d0
    a.rel(BNE, 'shrunk_form')
    a.rel(BSR, 'cache_enter')
    a.label('to_draw')                      # the painter counts with whole registers: leave no upper words behind
    a(0x7000, 0x7200, 0x7400, 0x7c00, 0x7e00)                   # moveq #0 to d0, d1, d2, d6, d7
    a.absolute(0x4ef9, R_DRAW)
    a.label('shrunk_form')
    a(0x0c00, 0x0001)
    a.rel(BEQ, 'shrink1')
    a(0x0c00, 0x0002)
    a.rel(BEQ, 'shrink2')
    for n in (3, 1, 2):                     # 3 = quarter (any other value), 1 = three quarters, 2 = half
        name = 'shrink%d' % n
        a.label(name)
        word(0x3839, R_PICTURE_ROWS)        # move.w rows,d4
        if n == 1:
            a(0x3004, 0xd040, 0xd044, 0xe448, 0x3800)           # d4 = d4 * 3 >> 2
        elif n == 2:
            a(0xe24c)                       # lsr.w #1,d4
            a.rel(BCC, name + 'even')
            a(0x5244)
            a.label(name + 'even')
        else:
            a(0xe44c)                       # lsr.w #2,d4
        word(0x33c4, R_PICTURE_ROWS)
        a(0x7000)
        word(0x3039, R_ROW_BYTES)           # move.w bytes,d0
        a(0x2640)                           # movea.l d0,a3           source bytes a row
        a(0x3400, 0xe44a, 0x5342)           # d2 = long words a row - 1
        a(0x3200, 0x0241, 0x0002, 0x3a41)   # a5 = 2 bytes left over
        if n == 1:
            a(0x3200, 0xe449, 0xc2fc, 0x0003, 0xd24d)           # d1 = bytes / 4 * 3 + left over
        elif n == 2:
            a(0x3200, 0xe249)
        else:
            a(0x3200, 0xe449, 0x300d)
            a.rel(BEQ, name + 'new')
            a(0x5241)
            a.label(name + 'new')
        word(0x33c1, R_ROW_BYTES)
        a(0x7001, 0xc041)                   # d0 = new bytes odd: one pad byte
        word(0x33c0, R_PAD)
        a(0x3c40)                           # movea.w d0,a6
        word(0x2479, R_BUFFER)              # movea.l buffer,a2
        a(0xd041, 0xc0c4)                   # add.w d1,d0 ; mulu.w d4,d0          bytes of a shrunk plane
        a(0x2200, 0xe788, 0xd081)           # d0 = 9 of them
        a.rel(BSR, 'cache_space')           # a1 = where to keep it, or 0
        a(0x2209)                           # move.l a1,d1
        a.rel(BNE, name + 'kept')
        a(0x224a)                           # movea.l a2,a1            shrink inside the buffer
        a.label(name + 'kept')
        word(0x23c9, R_PREPARED)            # move.l a1,prepared
        word(0x2e39, R_PLANE_BYTES)         # move.l plane,d7
        a(0x7c08)                           # moveq #8,d6             9 planes
        a(0x4a44)
        a.rel(BEQ, name + 'out')
        a.label(name + 'plane')
        a(0x204a, 0x3844, 0x7603)           # a0 = plane ; a4 = rows ; d3 = 3
        a.label(name + 'row')
        a(0x3a02)                           # move.w d2,d5
        a.rel(BMI, name + 'rest')
        a.label(name + 'long')
        a(0x2018)                           # move.l (a0)+,d0
        (keep_3_of_4, keep_1_of_2, keep_1_of_4)[n - 1](a)
        if n == 1:
            a(0x2280, 0x5689)               # move.l d0,(a1) ; addq.l #3,a1
        elif n == 2:
            a(0x32c0)                       # move.w d0,(a1)+
        else:
            a(0x12c0)                       # move.b d0,(a1)+
        a.dbf(5, name + 'long')
        a.label(name + 'rest')
        a(0x320d)                           # move.w a5,d1
        a.rel(BEQ, name + 'pad')
        a(0x3018, 0x4840, 0x4240)           # move.w (a0)+,d0 ; swap ; clr.w
        (keep_3_of_4, keep_1_of_2, keep_1_of_4)[n - 1](a)
        if n == 1:
            a(0x4840, 0x32c0)               # swap d0 ; move.w d0,(a1)+
        elif n == 2:
            a(0xe048, 0x12c0)               # lsr.w #8,d0 ; move.b d0,(a1)+
        else:
            a(0x12c0)
        a.label(name + 'pad')
        a(0x320e)                           # move.w a6,d1
        a.rel(BEQ, name + 'next')
        a(0x4219)                           # clr.b (a1)+
        a.label(name + 'next')
        a(0x534c, 0x300c)                   # subq.w #1,a4 ; move.w a4,d0
        a.rel(BEQ, name + 'done')
        if n == 1:
            a(0x5343)
            a.rel(BNE, name + 'row')
            a(0x7603, 0xd1cb)               # every fourth row left out
        else:
            a(*[0xd1cb] * (1 if n == 2 else 3))
        a.rel(BRA, name + 'row')
        a.label(name + 'done')
        a(0xd5c7)                           # adda.l d7,a2
        a.dbf(6, name + 'plane')
        a.label(name + 'out')
        for at, label in ((R_OFFSET_X, 'x'), (R_OFFSET_Y, 'y')):
            a(0x7000)
            word(0x3039, at)
            if n == 1:
                a(0x3200, 0xd040, 0xd041, 0xe448)
            elif n == 2:
                a(0xe248)
                a.rel(BCC, name + label)
                a(0x5240)
                a.label(name + label)
            else:
                a(0xe448)
            word(0x33c0, at)
        word(0x2279, R_PREPARED)            # movea.l prepared,a1
        a.rel(LEA_A0 | 0x0a00, 'cache')     # lea cache(pc),a5
        a.rel(BSR, 'cache_enter')
        a.rel(BRA, 'to_draw')


def prepare_code(a):
    """instead of the clear in front of the unpacker.  a0 = sheet, a2 = address of the cell's second offset, a3 = the
    packed or plain picture behind its 8-byte head.  Everything is free but these; leaves a5 = the cache's state"""
    def var(opcode, at, *first):
        a(opcode, *first)
        a.data_long(at)

    a.label('prepare')
    a.rel(LEA_A0 | 0x0a00, 'cache')         # lea cache(pc),a5
    a(0x7400)                               # moveq #0,d2
    var(0x1439, R_PICTURE_FORM)             # move.b form,d2
    a(0xe14a)                               # lsl.w #8,d2
    a(0x7001)
    var(0xc039, R_PICTURE_FORM + 1)         # moveq #1,d0 ; and.b flags,d0            the mirror bit
    a(0x8440)                               # or.w d0,d2
    a(0x426d, C_HIT, 0x42ad, C_KEPT)        # clr.w hit(a5) ; clr.l kept(a5)
    a(0x4a95)                               # tst.l arena(a5)
    a.rel(BEQ, 'in_buffer')
    a.rel(BSR, 'cache_slot')                # a4 = the first of the two places it can be in
    a(0x7601)                               # moveq #1,d3
    a.label('look_slot')
    a(0xb5d4)                               # cmpa.l (a4),a2
    a.rel(BNE, 'other_slot')
    a(0xb46c, S_MODE)                       # cmp.w mode(a4),d2
    a.rel(BNE, 'other_slot')
    a(0x49ec, S_SAMPLE)                     # lea sample(a4),a4         is the source still the same?
    a(0x222a, -4, 0xb29c)                   # move.l -4(a2),d1 ; cmp.l (a4)+,d1
    a.rel(BNE, 'stale')
    a(0x2212, 0xb29c)
    a.rel(BNE, 'stale')
    for at in (-8, -4, 0):
        a(0x222b, at, 0xb29c)               # move.l at(a3),d1 ; cmp.l (a4)+,d1
        a.rel(BNE, 'stale')
    for _ in range(2):
        a(0x225c, 0x2211, 0xb29c)           # movea.l (a4)+,a1 ; move.l (a1),d1 ; cmp.l (a4)+,d1
        a.rel(BNE, 'stale')
    a(0x49ec, S_VARS - S_SAMPLE - 36)       # lea back to the variables(a4),a4
    for at in (R_OFFSET_X, R_OFFSET_Y, R_PICTURE_ROWS, R_ROW_BYTES, R_PAD):
        var(0x33dc, at)                     # move.w (a4)+,variable
    a(0x226c, S_DATA - S_VARS - 10)         # movea.l data(a4),a1
    var(0x23c9, R_PREPARED)                 # move.l a1,prepared
    a(0x526d, C_HIT, 0x52ad, C_HITS)        # addq.w #1,hit(a5) ; addq.l #1,hits(a5)
    a.rel(BRA, 'to_draw')
    a.label('stale')                        # cannot happen while every free is seen; then it is prepared anew
    a(0x280c, 0x0284)
    a.long(0xffffffff & -SLOT)              # move.l a4,d4 ; andi.l
    a(0x2844, 0x4294)                       # movea.l d4,a4 ; clr.l (a4)
    a.label('other_slot')
    a(0x280c, 0x0844, 6, 0x2844)            # move.l a4,d4 ; bchg #6,d4 ; movea.l d4,a4
    a.dbf(3, 'look_slot')
    a(0x52ad, C_MISSES)
    a(0x2b4a, C_KEY, 0x2b4b, C_SOURCE, 0x3b42, C_MODE)          # move.l a2,key ; move.l a3,source ; move.w d2,mode
    a(0x4a42)                               # tst.w d2
    a.rel(BMI, 'keep_whole')
    a(0x0c42, 0x0100)                       # cmpi.w #$100,d2           a shrunk one: the shrinker asks for its place
    a.rel(BCC, 'in_buffer')
    a.label('keep_whole')
    var(0x2039, R_PLANE_BYTES)
    a(0x2200, 0xe788, 0xd081)               # d0 = 9 planes
    a.rel(BSR, 'cache_space')
    a(0x2209)                               # move.l a1,d1
    a.rel(BNE, 'have_place')
    a.label('in_buffer')
    var(0x2279, R_BUFFER)                   # movea.l buffer,a1
    a.label('have_place')
    var(0x23c9, R_PREPARED)
    a(0x4a42)
    a.rel(BMI, 'plain_mirrored')
    a(0x2c7c, 0x00df, 0xf000, 0x7e00)       # movea.l #$dff000,a6 ; moveq #0,d7
    a.absolute(0x4ef9, R_REDRAWN)
    a.label('plain_mirrored')               # stored planes, mirrored: every byte is written, nothing to clear
    var(0x2039, R_PLANE_BYTES)
    a(0x2200, 0xe788, 0xd081, 0xd08b)       # d0 = 9 planes + a3
    a(0x2b40, C_STOP)
    a.rel(BSR, 'cache_enter')
    a(0x7000, 0x7200, 0x7400, 0x7c00, 0x7e00)                   # the painter counts with whole registers
    a.absolute(0x4ef9, R_MIRROR_RAW)

    a.label('mirror')                       # a kept picture is kept mirrored
    a(0x4a79)
    a.relocs.append(a.here())
    a.fix_hit = len(a.b)
    a.long(0)                               # tst.w hit
    a.rel(BNE, 'mirrored')
    a.raw(a.mirror_start)                   # the displaced instructions, copied from the user's file
    a.absolute(0x4ef9, R_MIRROR + 6)
    a.label('mirrored')
    a.absolute(0x4ef9, R_MIRRORED)

    # ── the painter waited for the blitter after every picture; now it waits when it needs the registers, so the last
    # plane is still being drawn while the next picture is looked up
    for name, back in (('before_draw', R_DRAW + 6), ('before_again', R_AGAIN + 6)):
        wait_blit(a, name)
        a(0x2c7c, 0x00df, 0xf000)
        a.absolute(0x4ef9, back)
    wait_blit(a, 'list_end')
    a(0x4cdf, 0x7cfc, 0x4e75)

    # one masked blit a plane, as blit_loop(False) of patch_painter.py, but the blitter gets every memory cycle
    # (BLTPRI) while the processor could only wait for it
    a.label('blits')
    a(0x2d4c, 0x004c)                       # move.l a4,BLTBPT
    a(0x3d7c, 0x8400, 0x0096)               # move.w #$8400,DMACON
    a(0x7206)                               # moveq #6,d1
    a.rel(BRA, 'blit_first')
    a.label('blit_next')
    a(0x2a5a, 0xdbc0)                       # movea.l (a2)+,a5 ; adda.l d0,a5
    wait_blit(a, 'blit_wait')
    a.label('blit_first')
    a(0x2d4b, 0x0050, 0x2d4d, 0x0048, 0x2d4d, 0x0054, 0x3d47, 0x0058)
    a.dbf(1, 'blit_next')
    a(0x2a5a, 0xdbc0)
    wait_blit(a, 'blit_last')
    a(0x3d7c, 0x0400, 0x0096)
    a(0x2d4b, 0x0050, 0x2d4d, 0x0048, 0x2d4d, 0x0054, 0x3d47, 0x0058)
    a(0x4e75)


def next_place(a, name, count, spare):
    """a4 = the next of a picture's four places; `count` (a register that runs 3, 2, 1, 0) says which bit changes:
    place, ^64, ^192, ^128 and back to the first.  `spare`: a register to use"""
    a(0x200c | spare << 9)                  # move.l a4,dn
    a(0x0800 | count, 0x0000)               # btst #0,count
    a.rel(BNE, name + '_64')
    a(0x0840 | spare, 7)                    # bchg #7,dn
    a.rel(BRA, name + '_next')
    a.label(name + '_64')
    a(0x0840 | spare, 6)
    a.label(name + '_next')
    a(0x2840 | spare)                       # movea.l dn,a4


def cache_code(a, size=CACHE_BYTES, wanted=CACHE_FROM, prepared=R_PREPARED, places=2):
    """prepared pictures in one block of chip memory, used round and round: a new one takes the place of the oldest.
    In front of every picture a long with its length and one with its place in the table.  `places`: how many a picture
    can be in (2 or 4; found one from the other by next_place)"""
    def var(opcode, at, *first):
        a(opcode, *first)
        a.data_long(at)

    a.label('cache_slot')                   # a2 = key, d2 = mode -> a4 = place; d0, d1 lost
    a(0x200a, 0xe688, 0x2200, 0xee89, 0xb380)                   # d0 = a2 >> 3 ; d0 ^= d0 >> 7
    a(0x3202, 0xea49, 0xb340)               # d0 ^= mode >> 5
    a(0x3202, 0xe949, 0xb340)               # d0 ^= mode << 4
    a(0x0280)
    a.long(SLOTS - 1)
    a(0xed88, 0x286d, C_TABLE, 0xd9c0, 0x4e75)                  # lsl.l #6,d0 ; a4 = table + d0

    a.label('cache_space')                  # d0 = bytes -> a1 = memory in the block, or 0; d0, d1 lost
    a(0x48e7, 0x20a8)                       # movem.l d2/a0/a2/a4,-(sp)
    a.rel(LEA_A0, 'cache')
    a(0x93c9, 0x4a90)                       # suba.l a1,a1 ; tst.l arena
    a.rel(BEQ, 'no_space')
    a(0x740f, 0xd082, 0x0280)
    a.long(0xfffffff8)                      # moveq #15,d2 ; d0 = bytes + 8, rounded up to 8
    a(0x0c80)
    a.long(size // 2)
    a.rel(BCC, 'no_space')
    a(0x2268, C_HEAD, 0x2209, 0xd280)       # a1 = head ; d1 = its end
    a(0xb2a8, C_END)                        # cmp.l end(a0),d1
    a.rel(BLS, 'room')
    a(0x7200)                               # moveq #0,d1               round again: what is left of the last round goes
    a(0x4681)                               # not.l d1
    a.rel(BSR, 'cache_drop')
    a(0x2168, C_HEAD, C_TOP)
    a(0x2268, C_BASE, 0x2149, C_LIMIT)
    a(0x2209, 0xd280)
    a.label('room')
    a.rel(BSR, 'cache_drop')
    a(0x2141, C_HEAD)
    a(0xb2a8, C_LIMIT)                      # cmp.l limit(a0),d1
    a.rel(BLS, 'limit_kept')
    a(0x2141, C_LIMIT)
    a.label('limit_kept')
    a(0x22c0, 0x4299)                       # move.l d0,(a1)+ ; clr.l (a1)+
    a.label('no_space')
    a(0x2149, C_KEPT)
    a(0x4cdf, 0x1504, 0x4e75)

    a.label('cache_drop')                   # forget the pictures of the last round that start below d1; a2, a4 lost
    a(0x2468, C_LIMIT)                      # movea.l limit(a0),a2
    a.label('drop')
    a(0xb5c1)                               # cmpa.l d1,a2
    a.rel(BCC, 'dropped')
    a(0xb5e8, C_TOP)                        # cmpa.l top(a0),a2
    a.rel(BCC, 'dropped')
    a(0x242a, 4)                            # move.l 4(a2),d2           its place in the table
    a.rel(BEQ, 'dropped_one')
    a(0x2842, 0x240a, 0x5082)               # movea.l d2,a4 ; d2 = a2 + 8
    a(0xb4ac, S_DATA)                       # cmp.l data(a4),d2         still its own?
    a.rel(BNE, 'dropped_one')
    a(0x4294)
    a.label('dropped_one')
    a(0xd5d2)                               # adda.l (a2),a2
    a.rel(BRA, 'drop')
    a.label('dropped')
    a(0x214a, C_LIMIT, 0x4e75)

    a.label('cache_enter')                  # a5 = cache: put the prepared picture into the table; keeps a1
    a(0x202d, C_KEPT)
    a.rel(BEQ, 'entered')
    a(0x48e7, 0x2078)                       # movem.l d2/a1-a4,-(sp)
    a(0x2240)                               # movea.l d0,a1
    a(0x246d, C_KEY, 0x266d, C_SOURCE, 0x342d, C_MODE)
    a.rel(BSR, 'cache_slot')
    if places == 4:
        a(0x7003)                           # moveq #3,d0
        a.label('enter_look')
        a(0x4a94)
        a.rel(BEQ, 'enter_here')
        next_place(a, 'enter', 0, 1)
        a.dbf(0, 'enter_look')              # all taken: back at the first one
    else:
        a(0x4a94)                               # tst.l (a4)
        a.rel(BEQ, 'enter_here')
        a(0x200c, 0x0840, 6, 0x2840, 0x4a94)    # the other one of the pair
        a.rel(BEQ, 'enter_here')
        a(0x200c, 0x0840, 6, 0x2840)            # both taken: the first
    a.label('enter_here')
    a(0x234c, -4)                           # move.l a4,-4(a1)
    a(0x28ca, 0x28c9, 0x38c2)               # key, data, mode
    for at in (R_OFFSET_X, R_OFFSET_Y, R_PICTURE_ROWS, R_ROW_BYTES, R_PAD):
        var(0x38f9, at)                     # move.w variable,(a4)+
    a(0x28ea, -4, 0x28d2, 0x28eb, -8, 0x28eb, -4, 0x28d3)       # both offsets, the head, the first long
    a(0x202d, C_STOP, 0x5d80)               # d0 = stop - 6
    a(0x2240, 0x28c0, 0x28d1)               # its address and what is there
    a(0x908b, 0xe288, 0x0280)
    a.long(0xfffffffe)                      # half way: d0 = (d0 - a3) / 2, even
    a(0xd08b, 0x2240, 0x28c0, 0x28d1)
    a(0x4cdf, 0x1e04)
    a.label('entered')
    a(0x4e75)

    a.label('cache_forget')                 # the memory from d0 to d1 is freed: forget what was prepared from it
    a(0x48e7, 0x20c0)                       # movem.l d2/a0-a1,-(sp)
    a.rel(LEA_A0, 'cache')
    a(0x4a90)
    a.rel(BEQ, 'forgotten')
    a(0x2068, C_TABLE, 0x747f)              # movea.l table(a0),a0 ; moveq #127,d2
    assert SLOTS == 128
    a.label('forget')
    a(0xb090)                               # cmp.l (a0),d0
    a.rel(0x6200, 'forget_next')            # bhi
    a(0xb290)                               # cmp.l (a0),d1
    a.rel(BLS, 'forget_next')
    a(0x4290)
    a.label('forget_next')
    a(0x41e8, SLOT)
    a.dbf(2, 'forget')
    a.label('forgotten')
    a(0x4cdf, 0x0304, 0x4e75)

    a.label('cache_get')                    # take the memory if there is plenty; d0-d2/a0-a1/a5-a6 lost
    a.rel(LEA_A0 | 0x0a00, 'cache')
    a(0x4a95)
    a.rel(BNE, 'got')
    a(0x2c78, 0x0004, 0x7202, 0x4eae, -216) # AvailMem(MEMF_CHIP)
    a(0x0c80)
    a.long(wanted)
    a.rel(BCS, 'got')
    a(0x203c)
    a.long(size)
    a(0x7202, 0x4eae, -198)                 # AllocMem(n, MEMF_CHIP)
    a(0x4a80)
    a.rel(BEQ, 'got')
    a(0x2040)
    a.label('cache_init')                   # a0 = the block
    a.rel(LEA_A0 | 0x0a00, 'cache')
    a(0x2a88, 0x2008, 0x2200, 0x0681)       # arena ; d1 = its end
    a.long(size)
    a(0x2b41, C_END)
    a(*((0x727f,) if places == 2 else (0x7200, 0x123c, 0x00ff)), 0xd081, 0x0280)
    a.long(0x100000000 - 64 * places)       # d0 = the next multiple of 128 (or 256)
    a(0x2040, 0x2b48, C_TABLE)
    a(0x323c, SLOTS * SLOT // 4 - 1)
    a.label('empty_table')
    a(0x4298)
    a.dbf(1, 'empty_table')
    for at in (C_BASE, C_HEAD, C_LIMIT, C_TOP):
        a(0x2b48, at)                       # move.l a0,at(a5)
    a.label('got')
    a(0x4e75)

    a.label('cache_release')                # give the memory back; keeps every register
    a(*SAVE_ALL)
    a.rel(LEA_A0 | 0x0a00, 'cache')
    a(0x2415)                               # move.l arena(a5),d2
    a.rel(BEQ, 'released')
    wait_blit(a, 'release_wait')            # the last plane may still be read from it
    a(0x4295, 0x52ad, C_GIVEN, 0x42ad, C_KEPT)
    var(0x23f9, R_BUFFER)                   # move.l buffer,prepared
    a.data_long(prepared)
    a(0x2242, 0x203c)
    a.long(size)
    a(0x2c78, 0x0004, 0x4eae, -210)         # FreeMem
    a.label('released')
    a(*LOAD_ALL)
    a(0x4e75)

    a.label('get_memory')                   # the program's AllocMem: a 'no' takes the kept pictures' memory first
    a(0x48e7, 0xc000)                       # movem.l d0-d1,-(sp)
    a(0x2c6c, EXEC, 0x4eae, -198)
    a(0x4a80)
    a.rel(BNE, 'got_memory')
    a.rel(BSR, 'cache_release')
    a(0x4cd7, 0x0003)                       # movem.l (sp),d0-d1
    a(0x4eae, -198)
    a.label('got_memory')
    a(0x508f, 0x4e75)


def wide_screens(put, out, L, planes, unpack):
    """screen memory, bitmaps, save-under and unpack buffer for `planes` planes"""
    c, ov1 = L['root'][0]['data'], L['ov'][0]['data']
    old_screen, new_screen = l(5 * 8000), l(planes * 8000)
    for at, op in ((0x19f0, 0x263c), (0x1c4a, 0x263c), (0x921c, 0x203c), (0x922e, 0x203c)):
        put('root', c, at, w(op) + old_screen, w(op) + new_screen)          # screen save file, FreeMem sizes
    put('root', c, 0x1e20, w(0x2200, 0xe588, 0xd081), w(0xe788, 0x4e71, 0x4e71) if planes == 8 else w(0xc0fc, planes, 0x4e71))   # save-under: not x5
    put('root', c, 0x1e54, w(0x177c, 0x0005), w(0x177c, planes))            # ... BitMap depth
    put('root', c, 0x1e7e, w(0x0c85, 0x0000, 0x0005), w(0x0c85, 0x0000, planes))    # ... plane pointers
    for at in (0x2ce, 0x2e8):
        put('ov1', ov1, at, w(0x7005), w(0x7000 | planes))                           # InitBitMap depth
    for at in (0x2fc, 0x326):
        put('ov1', ov1, at, w(0x203c) + old_screen, w(0x203c) + new_screen)  # AllocMem
    put('ov1', ov1, 0x380, w(0x0c44, 0x0005), w(0x0c44, planes))            # plane pointers
    # unpack buffer: moveq #CHIP ; push ; push.l #size ; alloc ; keep ; keep the end too
    at = 0xdc
    old = bytes(out[ov1 + at:ov1 + at + 30])
    assert old[:8] == w(0x4878, 0x0002, 0x4878, 0x56b8) and old[20:22] == w(0x0680), 'unpack allocation not found'
    new = w(0x7002, 0x2f00, 0x2f3c) + l(unpack) + old[8:16] + w(0x0680) + l(unpack) + old[26:30] + w(0x4e71)
    put('ov1', ov1, at, old, new)


# ── the patch ───────────────────────────────────────────────────────────────
def patch(b, colours=None):
    """-> (the new executable, facts for the checks).  `colours`: 224 x 3 bytes for palette entries 32..255"""
    colours = colours or bytes(224 * 3)
    assert len(colours) == 224 * 3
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
    wide_screens(put, out, L, 8, UNPACK_BYTES)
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
    a, new = new_code(new_org, start_target, flip_prologue, free_prologue,
                      b[c + R_MIRROR:c + R_MIRROR + 6], colours)

    new_relocs = list(a.relocs)
    speed_patches(b, L, out, a, changed, new_relocs)
    put('root', c, R_START_JMP + 2, l(start_target), l(a.labels['check']))  # already a relocated jmp
    for site, label, pad in ((R_PALETTE, 'palette', 0), (R_FADE, 'fade', 0), (R_FLIP, 'flip_hook', 1),
                             (R_FREE, 'free_hook', 1)):
        length = 6 + 2 * pad
        assert not any(site - 3 <= r < site + length for r in reloc_at), 'relocation inside %X' % site
        head = bytes(out[c + site:c + site + length])
        assert head[:2] in (w(0x48e7), w(0x4e55)), 'not a routine start at %X' % site
        put('root', c, site, head, w(0x4ef9) + l(a.labels[label]) + w(0x4e71) * pad)
        new_relocs.append(site + 2)

    result, delta, L2 = grow(b, L, out, new, new_relocs, a.data_relocs)
    facts = {'labels': a.labels, 'new_org': new_org, 'new_len': len(new), 'new_relocs': new_relocs, 'data_relocs': a.data_relocs, 'delta': delta,
             'changed': changed, 'overlays': L2}
    return result, facts


def speed_patches(b, L, out, a, changed, new_relocs):
    """the jumps from the program into speed_code"""
    code = L['root'][0]
    c = code['data']
    entries = {struct.unpack_from('>I', b, p)[0]: (hunk, p) for hunk, p in code['relocs']}

    def jump(site, opcode, label, length, old=None):
        head = bytes(out[c + site:c + site + length])
        assert old is None or head.startswith(old), 'unexpected bytes at %X' % site
        out[c + site:c + site + length] = w(opcode) + l(a.labels[label]) + w(0x4e71) * ((length - 6) // 2)
        new_relocs.append(site + 2)
        changed['root'].append((site, length))

    def no_reloc(start, end):
        assert not any(start - 3 <= r < end for r in entries), 'relocation inside %X' % start

    for site, length in ((R_COPY, 8), (R_SHOW, 16), (R_CLOSE, 18), (R_UNPACK, 6)):
        no_reloc(site, site + length)
    jump(R_COPY, 0x4ef9, 'copy_page', 8, w(0x48e7))
    jump(R_SHOW, 0x4eb9, 'show_page', 16, w(0x2c6c, INTUITION, 0x4eae, -0x17a))
    jump(R_CLOSE, 0x4eb9, 'close_screen', 18, w(0x4aac, SCREEN))
    jump(R_UNPACK, 0x4ef9, 'unpack', 6, w(0x0839))
    # the clear: its first instruction holds a relocation, which is moved onto the now unreachable old unpack loop
    hunk, at = entries[R_CLEAR + 2]
    assert hunk == 1 and struct.unpack_from('>I', b, c + R_CLEAR + 2)[0] == R_PICTURE_ROWS
    dead = R_UNPACK + 8
    assert not any(dead - 3 <= r < dead + 4 for r in entries)
    struct.pack_into('>I', out, at, dead)
    jump(R_CLEAR, 0x4ef9, 'prepare', 6, w(0x3039))

    # ── round 3
    for site, label, length, old in ((R_DRAW, 'before_draw', 6, w(0x2c7c, 0x00df, 0xf000)),
                                     (R_AGAIN, 'before_again', 6, w(0x2c7c, 0x00df, 0xf000)),
                                     (R_LIST_END, 'list_end', 6, w(0x4cdf, 0x7cfc, 0x4e75)),
                                     (R_MIRROR, 'mirror', 6, w(0x48e7)),
                                     (R_BLITS[0], 'blits', 6, w(0x2d4c, 0x004c)),
                                     (R_BLITS[1], 'blits', 6, w(0x2d4c, 0x004c))):
        no_reloc(site, site + length)
        jump(site, 0x4ef9, label, length, old)
    no_reloc(R_ALLOC, R_ALLOC + 8)
    jump(R_ALLOC, 0x4eb9, 'get_memory', 8, w(0x2c6c, EXEC, 0x4eae, -198))
    for site in R_LIST_WAITS:                                   # the painter's waits around each picture
        old = w(0x0839, 0x000e, 0x00df, 0xf002)
        assert out[c + site:c + site + 8] == old and out[c + site + 38:c + site + 40] == w(0x66ea)
        no_reloc(site, site + 40)
        out[c + site:c + site + 2] = w(0x6026)                  # bra.s behind the wait
        changed['root'].append((site, 2))
    # the picture drawn again from the buffer: from where it was prepared
    assert entries[R_AGAIN_FROM][0] == 1 and struct.unpack_from('>I', out, c + R_AGAIN_FROM)[0] == R_BUFFER
    struct.pack_into('>I', out, c + R_AGAIN_FROM, R_PREPARED)
    changed['root'].append((R_AGAIN_FROM, 4))
    # the printer showed the page and copied it, and did both again when the text had switched the inset off: between
    # the two it only puts the window's record back (R+0x314).  Now once in either case
    old = bytes(out[c + R_PRINTED:c + R_PRINTED + 36])
    flip, copy = old[6:10], old[10:14]
    inset, nested = old[14:18], old[0:4]
    assert inset == w(0x4a6c, -0x350e) and nested == w(0x4a6c, -0x33b2) and old[20:22] == w(0x4eba)
    assert old[28:32] == flip and old[32:36] == copy and flip == w(0x4eac, -0x7e6c) and copy == w(0x4eac, -0x7e66)
    no_reloc(R_PRINTED, R_PRINTED + 36)
    restore = R_PRINTED + 22 + struct.unpack('>h', old[22:24])[0]
    new = (inset + w(0x670a) + w(0x4eba, restore - (R_PRINTED + 8)) + old[24:28] + w(0x6006) +      # beq A ; ... ; bra B
           nested + w(0x660e) + flip + copy + w(0x4e71) * 3)                                        # A: bne out ; B:
    assert len(new) == 36
    out[c + R_PRINTED:c + R_PRINTED + 36] = new
    changed['root'].append((R_PRINTED, 36))


def grow(b, L, out, new, new_relocs, to_data=()):
    """`out` (the file `b` changed in place) with `new` appended to the first code hunk -> (file, bytes by which the
    overlays moved, their new offsets).  `new_relocs`: offsets in that hunk of longs that point into it; `to_data`:
    of longs that point into the data hunk."""
    code = L['root'][0]
    c = code['data']
    size = code['size'] + len(new)
    group = b''.join(l(len(r), hunk, *r) for hunk, r in enumerate((new_relocs, to_data)) if r)
    end = code['reloc_end']
    head = bytearray(out[:c + code['size']])
    struct.pack_into('>I', head, L['sizes'], size // 4)
    struct.pack_into('>I', head, code['len'], size // 4)
    result = bytearray(head + new + out[c + code['size']:end] + group + out[end:])
    delta = len(new) + len(group)
    for slot in overlay_offset_slots(b, L):
        v = struct.unpack_from('>I', b, slot)[0]
        struct.pack_into('>I', result, slot + delta, v + delta)
    return bytes(result), delta, layout_moved(b, L, delta)


def layout_moved(b, L, delta):
    return [struct.unpack_from('>I', b, s)[0] + delta for s in overlay_offset_slots(b, L)]


def build(colours=None):
    b = open(EXE, 'rb').read()
    if hashlib.sha256(b).hexdigest() != patch_painter.SHA256:
        sys.exit('not the executable these offsets were worked out on; nothing written')
    out, facts = patch(b, colours)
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

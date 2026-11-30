#!/usr/bin/env python3
"""Extract the Black Crypt (Amiga) adventure-screen UI by the game's own blit descriptors and draw tables.

The remake's party panel (`tools/blackcrypt/remake/panel.ts`) draws the 320x200 screen around the 208x140 viewport from what this writes:

  sprites/adventure-ui.{png,json}   every 28-byte blit descriptor the panel routines use (slot $00 = bcdfa entry 0, the UI panel bank;
                                    slot $04 = bcdfa entry 1, the equipment-panel stream), decoded as the blitter reads them: flags 0x0000 = mask
                                    plane at `src` then 6 colour planes, 0x0200 = 6 colour planes at `src` and the mask at the descriptor's `maskSrc`,
                                    0x0100 = mask only. Frame names are `d<S_1 offset of the descriptor, hex>`. Plus the stone side panel
                                    (entry 5 +0x3480, 112x141) and the spell book background (entry 5 +0x0000, 320x56), both opaque.
  data/adventure-ui.json            the positions the code draws them at, read from the user's decompressed bcdft S_1 (never committed):
                                    the bottom-strip draw list (+0x2333A), the stone panel copy (+0x25C76), gem stone (+0x23D0C), the skull
                                    states (+0x23D3A), the arrow pad / options descriptors' own dest, the active-character marker table
                                    (+0x234F4), the character tabs (+0x23530), the spell book (+0x246E6, data-structure.md "Spell Book"),
                                    the scroll menu (`scroll`: the reader +0x10BCE / +0x24428 / +0x24468; frames scroll_piece, scroll_top; S_1 text offsets of
                                    the line names via the S_2 table A4-0x7DAA, game-rules 21.7).

Every immediate is read at its instruction and the opcode checked, so a different build fails loudly instead of drawing at a wrong place.
Requires build/cache/blackcrypt/bcdft_decompressed.bin (scripts/decompress_bcdft.py). Output is gitignored retail art.
"""
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np
import bclib
from extract_items import ui_palette

# descriptor tables the panel code addresses (S_1 offsets of 28-byte records; ranges are walked while the record self-validates)
DESC_RANGES = [(0x209A2, 0x21112), (0x2325E, 0x232EA), (0x23530, 0x23610), (0x2369E, 0x2369E), (0x23EB2, 0x23EB2), (0x2484A, 0x2490E)]
SLOT_BANK = {0x00: 0x0000, 0x04: 0x0004}
DESC_BASE = 0x1D9E6          # draw-list entries are word offsets from here (+0x2321A LEA)


def desc(s1, o):
    slot, src, bpp, msk, bs, mod, x, y, fl, w, h = struct.unpack_from('>HIIIHHhhHHH', s1, o)
    return dict(off=o, slot=slot, src=src, bpp=bpp, msk=msk, bltsize=bs, x=x, y=y, flags=fl, w=w, h=h)


def valid(d):
    w, h = d['w'], d['h']
    return w and h and w % 16 == 0 and w <= 320 and h <= 200 and d['bpp'] == (w // 8) * h and d['slot'] in SLOT_BANK


def decode(d, bank):
    w, h, bpp, src = d['w'], d['h'], d['bpp'], d['src']
    if d['flags'] & 0x0100:
        mask = bclib.decode_planar(bank[src:src + bpp], w, h, 1)
        return np.zeros((h, w), dtype=np.uint8), mask
    if d['flags'] & 0x0200:
        idx = bclib.decode_planar(bank[src:src + 6 * bpp], w, h, 6)
        mask = bclib.decode_planar(bank[d['msk']:d['msk'] + bpp], w, h, 1)
        return idx, mask
    mask = bclib.decode_planar(bank[src:src + bpp], w, h, 1)
    idx = bclib.decode_planar(bank[src + bpp:src + 7 * bpp], w, h, 6)
    return idx, mask


def op(s1, at, opcode, mask=0xFFFF):
    got = struct.unpack_from('>H', s1, at)[0]
    if got & mask != opcode:
        raise ValueError(f'S_1 +0x{at:05X}: opcode {got:04X}, expected {opcode:04X} (different build?)')
    return got


def imm_w(s1, at, opcode):      # move.w #imm,Dn / move.w #imm,-(a7): word after the opcode
    op(s1, at, opcode)
    return struct.unpack_from('>h', s1, at + 2)[0]


def moveq(s1, at, reg):          # moveq #imm,Dreg
    v = op(s1, at, 0x7000 | (reg << 9), 0xFF00)
    return struct.unpack('b', bytes([v & 0xFF]))[0]


def lea_pc(s1, at):              # lea d16(pc),a0 -> target
    op(s1, at, 0x41FA)
    return at + 2 + struct.unpack_from('>h', s1, at + 2)[0]


def lea_pc_a1(s1, at):           # lea d16(pc),a1 -> target
    op(s1, at, 0x43FA)
    return at + 2 + struct.unpack_from('>h', s1, at + 2)[0]


def lea_pc_an(s1, at, reg):      # lea d16(pc),An -> target
    op(s1, at, 0x41FA | (reg << 9))
    return at + 2 + struct.unpack_from('>h', s1, at + 2)[0]


def mode1_gradient(s1):
    """Screen mode 1's copper sub-list (+0x1E33E..+0x1E3AE): two bands of 24 lines (WAIT line from MOVE.W #line,D1, MOVEQ #$17,D0), each line
    writes COLOR26 (0x1B4) and COLOR27 (0x1B6) from two 24-word tables, and on its first 6 lines (D0 >= $12) COLOR19 (0x1A6) from a third.
    Display line -> screen row: mode 3's list shows bitplane row 144 (+$1680) from its WAIT line $B8 (+0x1E50E / +0x1E52A)."""
    op(s1, 0x1E50E, 0x24FC)
    wait3 = s1[0x1E510]
    op(s1, 0x1E52A, 0x0682)
    row3 = struct.unpack_from('>I', s1, 0x1E52C)[0] // 40
    line0 = wait3 - row3
    bands = []
    for lea1, lea3, lea4, mv in ((0x1E33E, 0x1E342, 0x1E346, 0x1E34A), (0x1E378, 0x1E37C, 0x1E380, 0x1E384)):
        t26, t27, t19 = lea_pc_a1(s1, lea1), lea_pc_an(s1, lea3, 3), lea_pc_an(s1, lea4, 4)
        n = moveq(s1, mv + 4, 0) + 1
        bands.append({'y': imm_w(s1, mv, 0x323C) - line0,
                      'c26': list(struct.unpack_from(f'>{n}H', s1, t26)), 'c27': list(struct.unpack_from(f'>{n}H', s1, t27)),
                      'c19': list(struct.unpack_from(f'>{n - 0x12}H', s1, t19))})
    return {'line0': line0, 'bands': bands}


def row_words(base, grad, y):
    """the 32 colour words in force on screen row y (mode 1)"""
    w = list(base)
    for b in grad['bands']:
        i = y - b['y']
        if 0 <= i < len(b['c26']):
            w[26], w[27] = b['c26'][i], b['c27'][i]
            if i < len(b['c19']):
                w[19] = b['c19'][i]
    return w


def render_rows(idx, mask, y0, base, grad):
    out = np.zeros((idx.shape[0], idx.shape[1], 4), dtype=np.uint8)
    for r in range(idx.shape[0]):
        pal = bclib.ehb_palette(row_words(base, grad, y0 + r))
        out[r] = bclib.to_rgba(idx[r:r + 1], pal, mask=mask[r:r + 1].astype(bool))[0]
    return out


def fills(s1, p):
    """a +0x21388 fill list: 10-byte records {x, y, w, h, colour}, ended by a negative word"""
    out = []
    while True:
        x, y, w, h, c = struct.unpack_from('>5h', s1, p)
        out.append({'x': x, 'y': y, 'w': w, 'h': h, 'colour': c})
        p += 10
        if struct.unpack_from('>h', s1, p)[0] < 0:
            return out


def draw_list(s1, p):
    """a +0x23212 draw list: word offset from +0x1D9E6 to a descriptor, x, y; 0-terminated"""
    out = []
    while True:
        w = struct.unpack_from('>H', s1, p)[0]
        if not w:
            return out
        x, y = struct.unpack_from('>hh', s1, p + 2)
        out.append({'frame': f'd{DESC_BASE + w:05X}', 'x': x, 'y': y})
        p += 6


def sil(s1, p):
    """+0x2435C: (icon of item bank 0, x, y) triples, ended by a negative word"""
    out = []
    while struct.unpack_from('>h', s1, p)[0] >= 0:
        out.append(list(struct.unpack_from('>3h', s1, p)))
        p += 6
    return out


def clear_rect(s1, at_moveq, at_lea, at_size):
    """+0x24ADE / +0x24B2E: a blitter fill of colour MOVEQ #c,D1 from plane offset LEA d(A1) with BLTSIZE MOVE.W #s,$58(A6)"""
    c = moveq(s1, at_moveq, 1)
    op(s1, at_lea, 0x43E9)
    off = struct.unpack_from('>H', s1, at_lea + 2)[0]
    op(s1, at_size, 0x3D7C)
    size = struct.unpack_from('>H', s1, at_size + 2)[0]
    return {'x': off % 40 * 8, 'y': off // 40, 'w': (size & 63) * 16, 'h': size >> 6, 'colour': c}


def abs_l(s1, at, opcode):       # pea / lea xxx.l: the long after the opcode, as an S_1 offset (S_1 is linked at 0x80058)
    op(s1, at, opcode)
    return struct.unpack_from('>I', s1, at + 2)[0] - 0x80058


def scroll_menu(s1, s2_path, descs):
    """The scroll reader's screen, read at its instructions (S_1 +0x10BCE draw part, +0x24428 parchment, +0x24468 rollers / unroll, +0x15C14 centring)."""
    # +0x24428: 84 rows (MOVEQ #$53,D0 + 1) of the 84-byte parchment row (entry 5 + ADDI.L #$6DEC) from screen offset MOVE.W #$4A2,D2
    op(s1, 0x24434, 0x0683)
    piece_src = struct.unpack_from('>I', s1, 0x24436)[0]
    body_off = imm_w(s1, 0x2443A, 0x343C)
    body_rows = moveq(s1, 0x2443E, 0) + 1
    # +0x24468: the top roller copy descriptor (LEA +0x24484 -> slot, src, bytes-1, rows-1, ..., dest offset), the bottom roller descriptor (LEA +0x24492)
    # at x MOVE.W #$D0,D0, the unroll y from MOVEQ #$1D,D3 by the step bytes at LEA +0x244A2, switching to LEA +0x244B4 once y >= d0 + 6 (ADDQ.W #6,D2)
    top = lea_pc(s1, 0x24484)
    t_slot, t_src, t_bytes, t_rows = struct.unpack_from('>HIhh', s1, top)
    t_dest = struct.unpack_from('>h', s1, top + 0x10)[0]
    assert t_slot == bclib.SLOT_TEXT_RESOURCE and t_bytes + 1 == 14
    bottom = lea_pc(s1, 0x24492)
    bottom_x = imm_w(s1, 0x2448C, 0x303C)
    y0 = moveq(s1, 0x244A8, 3)
    add_d2 = (op(s1, 0x24472, 0x5042, 0xF1FF) >> 9) & 7 or 8   # ADDQ.W #n,D2
    def steps(at):
        out, p = [], at
        while s1[p]:
            out.append(s1[p]); p += 1
        return out
    a_at = lea_pc_an(s1, 0x244A2, 2); b_at = lea_pc_an(s1, 0x244B4, 2)
    # the reader calls +0x24468 with MOVEQ #$4D,D0 (+0x10E5A) when it opened from screen mode 1
    switch_d0 = moveq(s1, 0x10E5A, 0)
    # +0x15C14: x = MOVEQ #$31 - 2 * strlen + ADDI.W #$D8; rows MOVEA.W #$25 (+0x10C94) step ADDA.W #$E (+0x10CF2); heading MOVEA.W #$5D (+0x10CFA), level line ADDQ.W #7;
    # colour MOVEQ #$21,D3 (+0x10CDE); strings: the S_2 pointer table A4-0x7DAA (LEA +0x10CAC) by line id, the heading PEA +0x10CFE, the level suffix PEA +0x10E0C
    centre = moveq(s1, 0x15C18, 0) + imm_w(s1, 0x15C2E, 0x0640)
    op(s1, 0x10C94, 0x347C); row0 = struct.unpack_from('>h', s1, 0x10C96)[0]
    op(s1, 0x10CF2, 0xD4FC); step = struct.unpack_from('>h', s1, 0x10CF4)[0]
    op(s1, 0x10CFA, 0x347C); head_y = struct.unpack_from('>h', s1, 0x10CFC)[0]
    level_dy = (op(s1, 0x10D2A, 0x504A, 0xF1FF) >> 9) & 7 or 8
    colour = moveq(s1, 0x10CDE, 3)
    op(s1, 0x10CAC, 0x41EC); table = 0x7FFE + struct.unpack_from('>h', s1, 0x10CAE)[0]
    s2 = s2_path.read_bytes()
    line_off = [struct.unpack_from('>I', s2, table + 4 * i)[0] - 0x80058 for i in range(31)]
    return {
        'pieceSrc': piece_src, 'piece': 'scroll_piece', 'body': {'x': body_off % 40 * 8, 'y': body_off // 40, 'rows': body_rows},
        'topSrc': t_src, 'top': {'frame': 'scroll_top', 'x': t_dest % 40 * 8, 'y': t_dest // 40, 'h': t_rows + 1},
        'bottom': {'frame': f'd{bottom:05X}', 'x': bottom_x, 'h': descs[bottom]['h']},
        'unroll': {'y0': y0, 'switchAt': switch_d0 + add_d2, 'a': steps(a_at), 'b': steps(b_at)},
        'text': {'centre': centre, 'y0': row0, 'step': step, 'headY': head_y, 'levelDy': level_dy, 'colour': colour},
        'lineOff': line_off, 'headOff': abs_l(s1, 0x10CFE, 0x4879), 'levelOff': abs_l(s1, 0x10E0C, 0x4879),
    }


def one_fill(s1, p):
    x, y, w, h, c = struct.unpack_from('>5h', s1, p)
    return {'x': x, 'y': y, 'w': w, 'h': h, 'colour': c}


def picker_panel(s1, s2_path):
    """The character picker's screen (+0x10852 draw part; the panel +0x2364C), read at the instructions."""
    s2 = s2_path.read_bytes()
    op(s1, 0x108A0, 0x41EC); box = 0x7FFE + struct.unpack_from('>h', s1, 0x108A2)[0]          # LEA d16(A4),A0 -> +0x214E2: one fill record in S_2
    x, y, w, h, c = struct.unpack_from('>5h', s2, box)
    # +0x236BA(MOVEQ #$B,D0 at +0x2367E): the blank strip (entry 5 +0x62C4, MOVEQ #$16 + 1 rows) at that row, then the stone panel's rows 0x444 / 14 on (MOVEQ #$3E + 1 rows) below it
    strip_rows = moveq(s1, 0x236CA, 1) + 1
    op(s1, 0x23702, 0x343C); stone_from = struct.unpack_from('>H', s1, 0x23704)[0] // 14
    return {
        'clear': clear_rect(s1, 0x24AE2, 0x24B12, 0x24B1A),
        'fills': [one_fill(s1, lea_pc(s1, 0x23658)), one_fill(s1, lea_pc(s1, 0x23660))],
        'plate': {'frame': f'd{lea_pc(s1, 0x23668):05X}', 'x': imm_w(s1, 0x2366C, 0x303C), 'y': moveq(s1, 0x23670, 1)},
        'own': f'd{lea_pc(s1, 0x23676):05X}',
        'stone': {'row': moveq(s1, 0x2367E, 0), 'stripRows': strip_rows, 'stoneFrom': stone_from, 'stoneRows': moveq(s1, 0x23706, 1) + 1},
        'box': {'x': x, 'y': y, 'w': w, 'h': h, 'colour': c},
        # per position (the mode-4 list records 0..3): fill (x - 1, y - 1, 0x21, 0x1A, 0x16) (+0x108D8), the face +0x2482A at (x, y), or an item word: colour-0 fill (+0x10950) and the icon +0x3EBE at
        # (x + ADDQ 3, y); a state without bit 1: the stipple +0x23E9C at (x, y) and (x + ADDQ 6, y)
        'slot': {'w': imm_w(s1, 0x108E0, 0x3F3C), 'h': imm_w(s1, 0x108DC, 0x3F3C), 'colour': imm_w(s1, 0x108D8, 0x3F3C), 'iconDx': (op(s1, 0x10974, 0x5040, 0xF1FF) >> 9) & 7 or 8,
                 'ghostDx': (op(s1, 0x109B4, 0x5040, 0xF1FF) >> 9) & 7 or 8},
        # the prompt (A4+0x1A00: three strings): first row MOVEQ #$10 / #$D / #9 (+0x109CA..), step ADDQ 7 (+0x10A50), shadows colour MOVEQ #$15 at (x + 1, y - 1) / (x + 2, y - 1), ink MOVEQ #$18
        'prompt': {'y': [moveq(s1, 0x109CA, 3), moveq(s1, 0x109D0, 3), moveq(s1, 0x109D8, 3)], 'step': (op(s1, 0x10A50, 0x5043, 0xF1FF) >> 9) & 7 or 8,
                   'shadow': moveq(s1, 0x10A00, 3), 'ink': moveq(s1, 0x10A3C, 3)},
    }


def main():
    amiga = bclib.data_dir('blackcrypt', 'amiga')
    s1_path = bclib.cache_dir('blackcrypt') / 'bcdft_decompressed.bin'
    if not (amiga / 'bcdfa').exists() or not (amiga / 'bcdfq').exists():
        print(f'No Amiga data at {amiga} — nothing to do')
        return
    if not s1_path.exists():
        print(f'No {s1_path} — run scripts/decompress_bcdft.py first')
        return
    s1 = s1_path.read_bytes()
    s2_path = bclib.cache_dir('blackcrypt') / 'bcdft_s2_data.bin'
    chunks = bclib.read_container_chunks(s1, (amiga / 'bcdfa').read_bytes(), bclib.rle_decompress)
    ehb = bclib.ehb_palette(ui_palette((amiga / 'bcdfq').read_bytes()))

    descs = {}
    for lo, hi in DESC_RANGES:
        for o in range(lo, hi + 1, 28):
            d = desc(s1, o)
            if valid(d):
                descs[o] = d
    sprites, frames = [], {}
    for o, d in sorted(descs.items()):
        idx, mask = decode(d, chunks[SLOT_BANK[d['slot']]])
        name = f'd{o:05X}'
        sprites.append((name, bclib.to_rgba(idx, ehb, mask=mask.astype(bool))))
        frames[name] = {k: d[k] for k in ('slot', 'w', 'h', 'x', 'y', 'flags')}

    res = chunks[bclib.SLOT_TEXT_RESOURCE]
    # stone side panel: +0x25C76 copies 141 rows (MOVE.W #$8C,D1) of 14 bytes from entry 5 +0x3480 to screen byte 26 (MOVEQ #$1A,D4), row 0
    assert struct.unpack_from('>H', s1, 0x25C84)[0] == 0x3480
    rows = imm_w(s1, 0x25C86, 0x323C) + 1
    stone_x = moveq(s1, 0x25C8A, 4) * 8
    stone = bclib.decode_planar(res[0x3480:0x3480 + 14 * rows * 6], 112, rows, 6)
    sprites.append(('stone_panel', bclib.to_rgba(stone, ehb)))
    # spell book: screen mode 3's copper (+0x1E4CE) loads COLOR00-15 from the 16 words at +0x1E560 (LEA at +0x1E4FA) before the 6-plane band
    # that shows the book from row 144, so the book is drawn with the game palette's 0-15 replaced (EHB halves follow)
    warm_at = lea_pc_a1(s1, 0x1E4FA)
    words = list(ui_palette((amiga / 'bcdfq').read_bytes()))
    words[:16] = struct.unpack_from('>16H', s1, warm_at)
    book = bclib.spell_book_background(res)
    sprites.append(('spell_book', bclib.to_rgba(book, bclib.ehb_palette(words))))
    # the inventory's three vitals bars (+0x24142): per row one byte per plane from an 8-byte pattern (+0x241A0 + 8 bar; empty +0x241B6)
    def pattern(at):
        return np.array([[sum(((s1[at + p] >> (7 - x)) & 1) << p for p in range(6)) for x in range(8)]], dtype=np.uint8)
    bar_tab, bar_empty = 0x24150 + struct.unpack('b', s1[0x24151:0x24152])[0], lea_pc_an(s1, 0x2415E, 3)
    op(s1, 0x2414E, 0x45FB)   # lea d8(pc,d0.w),a2
    for b in range(3):
        sprites.append((f'bar{b}', bclib.to_rgba(pattern(bar_tab + 8 * b), ehb)))
    sprites.append(('barE', bclib.to_rgba(pattern(bar_empty), ehb)))
    bar_off = imm_w(s1, 0x24146, 0x343C)
    vitals = {'x': bar_off % 40 * 8, 'y': bar_off // 40, 'h': moveq(s1, 0x24152, 3) + 1, 'step': 8, 'frames': ['bar0', 'bar1', 'bar2'], 'empty': 'barE'}
    # the inventory's big chest box: +0x23EFC copies 24 rows of 6 bytes from entry 5 +0x75E0 (open: +0x360 more) to screen offset $1B32
    assert struct.unpack_from('>H', s1, 0x23F1A)[0] == 0x75E0 and struct.unpack_from('>H', s1, 0x23F22)[0] == 0x360
    for n, off in ((0, 0x75E0), (1, 0x75E0 + 0x360)):
        sprites.append((f'chest{n}', bclib.to_rgba(bclib.decode_planar(res[off:off + 6 * 24 * 6], 48, 24, 6), ehb)))

    # bottom strip: the descriptor list +0x2333A (word offset from +0x1D9E6, x, y; 0-terminated), walked by +0x23212
    assert lea_pc(s1, 0x23318) == 0x2333A
    strip, p = [], 0x2333A
    while True:
        w = struct.unpack_from('>H', s1, p)[0]
        if not w:
            break
        x, y = struct.unpack_from('>hh', s1, p + 2)
        strip.append({'frame': f'd{DESC_BASE + w:05X}', 'x': x, 'y': y})
        p += 6
    # gem stone at (MOVE.W #x,D0; MOVEQ #y,D1) +0x23D0C, descriptor LEA +0x23D12
    gem = {'frame': f'd{lea_pc(s1, 0x23D12):05X}', 'x': imm_w(s1, 0x23D0C, 0x303C), 'y': moveq(s1, 0x23D10, 1)}
    # skull: descriptor 0x20A4A + 28 * state (+0x23D24, table +0x21222), position table +0x23D3A (state 0..4)
    skull_base = lea_pc(s1, 0x23D24)
    skull = [{'frame': f'd{skull_base + 28 * i:05X}', 'x': struct.unpack_from('>h', s1, 0x23D3A + 4 * i)[0], 'y': struct.unpack_from('>h', s1, 0x23D3C + 4 * i)[0]} for i in range(5)]
    # arrow pad / options panel: drawn at their descriptors' own dest by +0x23324 / +0x2332C (BSR +0x24C76)
    arrows = lea_pc(s1, 0x23324); options = lea_pc(s1, 0x2332C)
    # active-character marker: +0x234C8, descriptor off / on, position table +0x234F4 by screen slot
    marker = {'off': f'd{lea_pc(s1, 0x234D0):05X}', 'on': f'd{lea_pc(s1, 0x234D8):05X}', 'pos': [dict(zip('xy', struct.unpack_from('>hh', s1, 0x234F4 + 4 * i))) for i in range(4)]}
    # character tabs (top strip): +0x23504, descriptor 0x23530 + 28 * ((char - 1) * 3 + state), drawn at own dest
    tab_base = lea_pc(s1, 0x2351E)
    tabs = [[f'd{tab_base + 28 * (c * 3 + s):05X}' for s in range(3)] for c in range(3)]

    # the strip pieces sit inside the two gradient bands: pre-render each placement with the colours of its own rows
    grad = mode1_gradient(s1)
    base_words = list(ui_palette((amiga / 'bcdfq').read_bytes()))
    for i, p in enumerate(strip):
        d = descs[int(p['frame'][1:], 16)]
        idx, mask = decode(d, chunks[SLOT_BANK[d['slot']]])
        name = f'strip{i:02d}'
        sprites.append((name, render_rows(idx, mask, p['y'], base_words, grad)))
        p['frame'] = name

    # the scroll menu (the reader +0x10BCE, screen mode 10): parchment row, top roller, the bottom roller descriptor, the unroll steps, the text placement
    scroll = scroll_menu(s1, s2_path, descs)
    sprites.append(('scroll_piece', bclib.to_rgba(bclib.decode_planar(res[scroll['pieceSrc']:scroll['pieceSrc'] + 6 * 14], 112, 1, 6), ehb)))
    sprites.append(('stone_strip', bclib.to_rgba(bclib.decode_planar(res[0x62C4:0x62C4 + 6 * 14 * 23], 112, 23, 6), ehb)))
    top_src = scroll.pop('topSrc')
    sprites.append(('scroll_top', bclib.to_rgba(bclib.decode_planar(res[top_src:top_src + 6 * 14 * scroll['top']['h']], 112, scroll['top']['h'], 6), ehb)))

    sheet, packed = bclib.pack_atlas(sprites, max_width=512)
    bclib.write_atlas('adventure-ui', sheet, packed)
    layout = {
        'source': 'scripts/extract_adventure_ui.py from the user\'s decompressed bcdft S_1 (not committed)',
        'frames': frames,
        'stonePanel': {'frame': 'stone_panel', 'x': stone_x, 'y': 0},
        'spellBook': {'frame': 'spell_book', 'x': 0, 'y': 0x1680 // 40},
        'strip': strip, 'gem': gem, 'skull': skull,
        'arrows': {'frame': f'd{arrows:05X}', 'x': descs[arrows]['x'], 'y': descs[arrows]['y']},
        'options': {'frame': f'd{options:05X}', 'x': descs[options]['x'], 'y': descs[options]['y']},
        'marker': marker, 'tabs': tabs,
        'bookDivider': {'y': 0x1680 // 40 - 2, 'h': 2, 'rgb': bclib.amiga12_to_rgb(struct.unpack_from('>H', s1, warm_at + 2)[0])},
        # item icon index by gfx number: the 236-byte LUT the icon blitter +0x20674 indexes (LEA at +0x20682), icon = 432-byte record of slot $D8
        'iconLut': list(s1[lea_pc_a1(s1, 0x20682):lea_pc_a1(s1, 0x20682) + 236]),
        'gradient': grad,
        # status-icon bar +0x245E2(slot, mask): icon i (descriptor +0x20FDE + 28 i) where bit i is set, else the empty box (+0x210A2; slot 4 = the
        # inventory's, +0x210BE), at the 6 (x, y) pairs of table +0x24650 + 24 * slot; bit 6 draws +0x21086 over pair 5 (+0x14 / +0x16)
        'status': {
            'icons': [f'd{lea_pc(s1, 0x2461A) + 28 * i:05X}' for i in range(6)], 'bit6': f'd{lea_pc(s1, 0x2463A):05X}',
            'empty': [f'd{lea_pc_an(s1, 0x245EC, 3):05X}', f'd{lea_pc_an(s1, 0x245F6, 3):05X}'],
            'pos': [[list(struct.unpack_from('>hh', s1, lea_pc_an(s1, 0x24602, 2) + 24 * k + 4 * i)) for i in range(6)] for k in range(5)],
        },
        # screen mode 2 (+0x14DAC -> +0x23F5C): clears, frames and fills, crest / face / book, tab highlight, page crest, empty-slot silhouettes,
        # the 16 pack cells and the stipple over the cells a container does not have
        'inv': {
            'clear': [clear_rect(s1, 0x24AE2, 0x24B12, 0x24B1A), clear_rect(s1, 0x24B32, 0x24B60, 0x24B68)],
            'fills': fills(s1, lea_pc(s1, 0x23F6E)) + fills(s1, lea_pc(s1, 0x23F86)),
            'frames': draw_list(s1, lea_pc(s1, 0x23F76)) + draw_list(s1, lea_pc(s1, 0x23F7E)),
            'crest': {'base': f'd{lea_pc(s1, 0x241C4):05X}', 'x': imm_w(s1, 0x241CC, 0x303C), 'y': moveq(s1, 0x241D0, 1)},
            'face': {'x': imm_w(s1, 0x241E6, 0x303C), 'y': moveq(s1, 0x241EA, 1)},
            'book': f'd{lea_pc(s1, 0x241F0):05X}',
            'tabFrames': draw_list(s1, lea_pc(s1, 0x24230)),
            'tabMark': {'frame': f'd{lea_pc(s1, 0x24246):05X}', 'x': list(struct.unpack_from('>4h', s1, lea_pc_a1(s1, 0x2423A))), 'y': moveq(s1, 0x24244, 1)},
            'page': f'd{lea_pc(s1, 0x24348):05X}',
            'silhouettes': [sil(s1, lea_pc_an(s1, 0x24362, 2)), sil(s1, lea_pc_an(s1, 0x2436C, 2))],
            'cells': draw_list(s1, lea_pc(s1, 0x24278)),
            'ghost': [list(struct.unpack_from('>hh', s1, lea_pc_an(s1, 0x24284, 2) + 4 * i)) for i in range(16)],
            'vitals': vitals,
            # chest armour box: +0x2080A draws chest-armour record LUT[gfx] (+0x270CA, 0 = the empty silhouette) of slot $DC; page 2 draws the item icon at
            # (MOVE.W #x,D0; MOVEQ #y,D1) +0x20736 instead
            'armourLut': list(s1[lea_pc_a1(s1, 0x20818):lea_pc_a1(s1, 0x20818) + 236]),
            'page2Icon': {'x': imm_w(s1, 0x20736, 0x303C), 'y': moveq(s1, 0x2073A, 1)},
            'chest': {'x': 0x1B32 % 40 * 8, 'y': 0x1B32 // 40, 'frames': ['chest0', 'chest1']},
        },
        'faces': [f'd{0x2484A + 28 * i:05X}' for i in range(8)],
        'scroll': scroll,
        'picker': picker_panel(s1, s2_path),
    }
    bclib.write_json(bclib.asset_dir('data') / 'adventure-ui.json', layout, pretty=True)
    print(f'  sprites/adventure-ui: {len(packed)} frames ({sheet.shape[1]}x{sheet.shape[0]}); data/adventure-ui.json: {len(strip)} strip pieces')


if __name__ == '__main__':
    main()

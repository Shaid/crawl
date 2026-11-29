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
                                    (+0x234F4), the character tabs (+0x23530), the spell book (+0x246E6, data-structure.md "Spell Book").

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
    }
    bclib.write_json(bclib.asset_dir('data') / 'adventure-ui.json', layout, pretty=True)
    print(f'  sprites/adventure-ui: {len(packed)} frames ({sheet.shape[1]}x{sheet.shape[0]}); data/adventure-ui.json: {len(strip)} strip pieces')


if __name__ == '__main__':
    main()

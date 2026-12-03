/**
 * The magic field and the teleporter as the 3D view draws them (game-rules 29). Renderer code of S_1, ported for the remake's view:
 *
 *   +0x224C  the structure drawer: type 0x10 with word +0xC = 2 (the magic field) -> `+0x21504(depth, lateral)`; type 0x12 with word +0x10 = 1 (a teleporter) ->
 *            `+0x214F4(depth, lateral)`, the same routine with A5+0x4E0 = 1; word +0x10 = 2 / 3 (stairs) -> `+0x251FE`. The builder skips a record with word +0xA != 0.
 *   +0x21504 A5+0x4E0 = 0 (+0x214F4: 1); depth 0 draws nothing; else A5+0x4DF = depth and the piece list of (depth, lateral) from the table at `+0x21556` (9 word
 *            offsets from `+0x21568`): three header bytes (height, colour, y), then x bytes until 0xFF, each `+0x21236(x, y, height, colour)`.
 *   +0x21236 one piece: 12 blits on the six planes (A5+0x464), D = (A AND B) OR (NOT A AND C) (BLTCON0 0x3CA | x << 12), A = the constant 0xAAAA on the even rows,
 *            0x5555 on the odd ones (+40 bytes), B = 0xFFFF or 0 by the colour's plane bit, 2 words wide (BLTAFWM 0xFFFF, BLTALWM 0: a 16-pixel span at x), height / 2
 *            rows every other line (modulo 0x4C): a 16 x height checkerboard of the colour, the other pixels untouched.
 *   copper   the vertical blank (+0x1EA18) moves a band of 25 copper WAIT / MOVE pairs when A5+0x4DF (the last field drawn) changes: depth 1 from display line 0x33 every
 *            4 lines, 2 from 0x3D every 3, 3 from 0x42 every 2, each MOVE to COLOR19 (+0x1EB50..+0x1EB86); every vertical blank (+0x1ECC2, while A5+0x4DE != 0) the
 *            25 colours are T[s + k] with s the next byte of the cycle at +0x1ED04 (until a negative byte) and T the table at +0x1E178 (+0x1E240 when A5+0x4E0 is set).
 *            So the field shimmers in horizontal bands; at depth 3 its colour 51 is COLOR19's half-bright.
 * Harness: `rules_oracle/make_vectors_field.py` (`vectors_field.json.gz`: the drawer's piece calls and A5 bytes, the structure drawer's routing, the piece's blitter
 * registers). Code: the copper band and cycle (vertical-blank routines, read), the blitter's pixel rule (the hardware's), the builder subset. Hyp: the remake paints the
 * fields over the walker's picture, so its draw order and occlusion are approximated (`fieldsInView`); COLOR19's band reaches only the field's own pixels here (in the
 * game every colour-19 pixel of those lines takes it).
 * The table, the band constants and the colours are read from the user's S_1 (`extractFieldTables`, rules-tables.json `field`); nothing of the game is in this file.
 */
import { A4Mem } from './rules-spell';
import { OBJ, CELL } from './rules-spell9';
import { DIRS } from './bc-sim';

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;

export interface FieldPiece { h: number; colour: number; y: number; xs: number[] }
export interface FieldTables {
  /** (depth - 1) * 3 + lateral + 1 */ pieces: FieldPiece[];
  /** depth 1..3 -> first display line, lines per band */ band: { line: number; step: number }[];
  bands: number; register: number; diw: number;
  /** the cycle's start indices, one per vertical blank */ seq: number[];
  /** the colour tables: [field, teleporter] */ colours: number[][];
}

/** read the tables from the user's S_1, each through the instruction that uses it; null when the image is not the one the port knows */
export function extractFieldTables(s1: Uint8Array): FieldTables | null {
  if (s1.length < 0x21600) return null;
  // +0x21526 LEA d16(PC),A0 (offsets); +0x2152A LEA d16(PC),A2 (base); ADDA.W (A0,D0.W),A2
  if (u16(s1, 0x21526) !== 0x41fa || u16(s1, 0x2152a) !== 0x45fa || u16(s1, 0x2152e) !== 0xd4f0) return null;
  const offs = 0x21528 + s16(s1, 0x21528), base = 0x2152c + s16(s1, 0x2152c);
  const pieces: FieldPiece[] = [];
  for (let i = 0; i < 9; i++) {
    let p = base + s16(s1, offs + 2 * i); const h = s1[p], colour = s1[p + 1], y = s1[p + 2]; p += 3;
    const xs: number[] = []; while (s1[p] !== 0xff && xs.length < 32) xs.push(s1[p++]);
    pieces.push({ h, colour, y, xs });
  }
  // +0x1EB50.. MOVEQ #line,D0; MOVEQ #step,D1 per depth; +0x1EB68 MOVE.L #$01A60000,D2 (MOVE to COLOR19); +0x1EB6E MOVEQ #24,D3
  const band: { line: number; step: number }[] = [];
  for (const o of [0x1eb50, 0x1eb56, 0x1eb5c]) { if ((u16(s1, o) & 0xff00) !== 0x7000 || (u16(s1, o + 2) & 0xff00) !== 0x7200) return null; band.push({ line: s1[o + 1], step: s1[o + 3] }); }
  if (u16(s1, 0x1eb68) !== 0x243c || (u16(s1, 0x1eb6e) & 0xff00) !== 0x7600) return null;
  const register = (u16(s1, 0x1eb6a) - 0x180) >> 1, bands = s1[0x1eb6f] + 1;
  // the copper list's DIWSTRT (+0x1E806 MOVE.L #$008E....,(A2)+): the first display line of the picture
  if (u16(s1, 0x1e806) !== 0x24fc || u16(s1, 0x1e808) !== 0x008e) return null;
  const diw = s1[0x1e80a];
  // +0x1ECD8 LEA seq(PC),A1; +0x1ECE4 LEA field(PC),A1; +0x1ECEE LEA teleporter(PC),A1
  if (u16(s1, 0x1ecd8) !== 0x43fa || u16(s1, 0x1ece4) !== 0x43fa || u16(s1, 0x1ecee) !== 0x43fa) return null;
  const seqAt = 0x1ecda + s16(s1, 0x1ecda), tA = 0x1ece6 + s16(s1, 0x1ece6), tB = 0x1ecf0 + s16(s1, 0x1ecf0);
  const seq: number[] = []; for (let p = seqAt; s1[p] < 0x80 && seq.length < 1024; p++) seq.push(s1[p]);
  const n = Math.max(...seq) + bands;
  const colours = [tA, tB].map(t => Array.from({ length: n }, (_, i) => u16(s1, t + 2 * i)));
  return { pieces, band, bands, register, diw, seq, colours };
}

/** +0x21504 (`alt` = +0x214F4): the piece calls [x, y, height, colour] and the A5 bytes it leaves (+0x4DF: null = untouched, +0x4E0) */
export function fieldDrawer(T: FieldTables, depth: number, lateral: number, alt: boolean): { calls: [number, number, number, number][]; f4df: number | null; f4e0: number } {
  const d = depth & 0xff;
  if (d === 0) return { calls: [], f4df: null, f4e0: alt ? 1 : 0 };
  const p = T.pieces[(d - 1) * 3 + (lateral + 1)];
  return { calls: p.xs.map(x => [x, p.y, p.h, p.colour] as [number, number, number, number]), f4df: d, f4e0: alt ? 1 : 0 };
}

/** what the structure drawer `+0x224C` calls for a type-0x10 / 0x12 record (the field drawers and the stairs drawer +0x251FE; other routes return []) */
export function structureRoute(type: number, c: number, w10: number): number[] {
  if (type === 0x10) return (c & 0xffff) === 2 ? [0x21504] : [];
  if (type === 0x12) { const w = w10 & 0xffff; return w === 1 ? [0x214f4] : w === 2 || w === 3 ? [0x251fe] : []; }
  return [];
}

/** one blit as the vectors keep it: BLTCON0, BLTCON1, BLTAFWM, BLTALWM, BLTDPT, BLTSIZE, BLTCMOD, BLTDMOD, BLTBDAT, BLTADAT */
export type Blit = [number, number, number, number, number, number, number, number, number, number];
/** +0x21236(x, y, height, colour) on the six planes `planes` (A5+0x464): its 12 blits */
export function pieceBlits(x: number, y: number, h: number, colour: number, planes: readonly number[]): Blit[] {
  const size = ((((h & 0xffff) >>> 1) << 6) + 2) & 0xffff;
  const at = ((((y & 0xffff) * 40) & 0xffff) + ((x & 0xffff) >>> 3)) & 0xffff;
  const con0 = ((((x & 0xffff) >>> 4 | (x & 0xffff) << 12) & 0xf000) | 0x3ca) & 0xffff;
  const out: Blit[] = [];
  for (const [adat, extra] of [[0xaaaa, 0], [0x5555, 0x28]] as const) {
    let c = colour & 0xff;
    for (let p = 0; p < 6; p++) { const b = c & 1 ? 0xffff : 0; c >>= 1; out.push([con0, 0, 0xffff, 0, (planes[p] + (((at << 16) >> 16) + extra)) >>> 0, size, 0x4c, 0x4c, b, adat]); }
  }
  return out;
}

/** the blitter's A-channel pixels of one blit (USEA off: BLTADAT, masked by the first / last word masks, shifted by BLTCON0's ASH with the previous word's bits): the
 *  pixels D takes from B, as screen (x, y) on a 40-byte-wide plane starting at `plane` (DMA addresses ignore bit 0). Hardware behaviour, the shift-in at the very first
 *  word taken as 0 (with BLTALWM = 0, every later line starts from a 0 word) */
export function blitPixels(b: Blit, plane: number): [number, number][] {
  const [con0, , afwm, alwm, dpt, size, , dmod, , adat] = b;
  const w = (size & 63) || 64, h = (size >>> 6) || 1024, ash = con0 >>> 12;
  let addr = ((dpt - plane) & ~1), prev = 0;
  const out: [number, number][] = [];
  for (let r = 0; r < h; r++) {
    for (let k = 0; k < w; k++, addr += 2) {
      let a = adat; if (k === 0) a &= afwm; if (k === w - 1) a &= alwm;
      const shifted = ((((prev << 16) | a) >>> ash) & 0xffff); prev = a;
      for (let bit = 0; bit < 16; bit++) if (shifted & (0x8000 >>> bit)) { const o = addr + (bit >> 3), px = (o % 40) * 8 + (bit & 7); out.push([px, Math.floor(o / 40)]); }
    }
    addr += dmod;
  }
  return out;
}

/** the pixels of one piece in the piece's colour (the plane-0 blits; the six planes share the A pattern): [x, y] */
export function piecePixels(x: number, y: number, h: number, colour: number): [number, number][] {
  const bl = pieceBlits(x, y, h, colour, [0, 0x2000, 0x4000, 0x6000, 0x8000, 0xa000]);
  return [...blitPixels(bl[0], 0), ...blitPixels(bl[6], 0)];
}

/** COLOR19 on picture row `row` with the band of `depth` (A5+0x4DF) at vertical blank `frame` (the cycle index), `alt` = A5+0x4E0; null above the band (the static colour) */
export function bandColour(T: FieldTables, depth: number, alt: boolean, frame: number, row: number): number | null {
  if (depth < 1 || depth > 3) return null;
  const { line, step } = T.band[depth - 1], dl = row + T.diw - line;
  if (dl < 0) return null;
  const k = Math.min(T.bands - 1, Math.floor(dl / step)), s = T.seq[((frame % T.seq.length) + T.seq.length) % T.seq.length];
  return T.colours[alt ? 1 : 0][s + k] ?? null;
}

/** a field the redraw draws: square (depth, lateral) and whether it is the teleporter's (+0x214F4) */
export interface FieldInView { depth: number; lateral: number; alt: boolean; obj: number }
/**
 * The fields of the view: the builder subset (squares depth 0..3 along the facing, lateral -1 / 0 / 1; objects of category nibble 0, not monsters, word +0xA = 0; type 0x10
 * with word +0xC = 2, type 0x12 with word +0x10 = 1: code), then the remake's occlusion (hyp: a front wall of a nearer square on the centre line hides it; a lateral one is
 * also hidden by the side wall of the centre square in front of it). Sorted far to near (hyp: the list draws the nearest last, so its depth and kind set the band).
 */
export function fieldsInView(a: A4Mem): FieldInView[] {
  // facing f steps DIRS[f]; the right-hand side is DIRS[f + 1] (a right turn), screen-left lateral -1 is DIRS[f + 3]
  const x0 = a.w(0x1742), y0 = a.w(0x1740), f = a.w(0x1744) & 3, [fx, fy] = DIRS[f], [rx, ry] = DIRS[(f + 1) & 3];
  const cell = (x: number, y: number) => (x < 0 || y < 0 || x > 63 || y > 63 ? 0x0ff00000 : ((a.w(CELL(x, y)) << 16) | a.w(CELL(x, y) + 2)) >>> 0);
  const wall = (x: number, y: number, side: number) => (cell(x, y) & (0x1000 << side)) !== 0;
  const out: FieldInView[] = [];
  for (let d = 3; d >= 1; d--) for (const l of [-1, 1, 0]) {
    const x = x0 + d * fx + l * rx, y = y0 + d * fy + l * ry;
    if (x < 0 || y < 0 || x > 63 || y > 63) continue;
    let hidden = false;
    for (let k = 0; k < (l === 0 ? d : d - 1); k++) if (wall(x0 + k * fx, y0 + k * fy, f)) hidden = true;
    if (l !== 0 && wall(x0 + (d - 1) * fx, y0 + (d - 1) * fy, l < 0 ? (f + 3) & 3 : (f + 1) & 3)) hidden = true;
    if (hidden) continue;
    let id = cell(x, y) & 0xfff;
    for (let guard = 0; id && guard < 4096; guard++, id = a.w(OBJ(id) + 0x12)) {
      const o = OBJ(id);
      if (a.b(o) & 0x80 || a.b(o + 4) & 0xf0 || a.w(o + 0xa) !== 0) continue;
      const r = structureRoute(a.b(o + 5), a.w(o + 0xc), a.w(o + 0x10));
      if (r[0] === 0x21504 || r[0] === 0x214f4) out.push({ depth: d, lateral: l, alt: r[0] === 0x214f4, obj: id });
    }
  }
  return out;
}

/** one frame of the fields: pixel runs [x, y, rgb] (12-bit Amiga colour, already halved for a half-bright colour) for the remake's painter; `frame` = vertical blanks so far,
 *  `staticRgb(index)` = the picture's palette for a row above the band */
export function fieldFrame(T: FieldTables, fields: readonly FieldInView[], frame: number, staticRgb: (index: number) => number): { x: number; y: number; rgb: number }[] {
  if (!fields.length) return [];
  const last = fields[fields.length - 1];
  const out: { x: number; y: number; rgb: number }[] = [];
  for (const fl of fields) for (const [x, y, h, colour] of fieldDrawer(T, fl.depth, fl.lateral, fl.alt).calls) {
    for (const [px, py] of piecePixels(x, y, h, colour)) {
      if (px >= 320 || py >= 200) continue;
      let rgb = (colour & 31) === T.register ? bandColour(T, last.depth, last.alt, frame, py) : null;
      if (rgb === null) rgb = staticRgb(colour & 31);
      if (colour & 32) rgb = (((rgb >> 8) & 15) >> 1) << 8 | (((rgb >> 4) & 15) >> 1) << 4 | ((rgb & 15) >> 1);
      out.push({ x: px, y: py, rgb });
    }
  }
  return out;
}

/**
 * Might & Magic II (Amiga): the 3D view redraw LAB_0343 CODE+0x53A0 as a TypeScript port over the game's memory and the memory-faithful text layer
 * (docs/remake-runtime-interpreter-inventory.md phase M5, R5; game-rules 25.4). It replaces the 68000 interpreter the engine ran it on: the dark view
 * (CODE+0x5312's rectangle 8 cleared, the word at (10, 8)), the indoor composer CODE+0x2ECE (the floor, the sky / ceiling clip LAB_01E7, the night sky
 * CODE+0x687C, the view-cell sorter CODE+0x2900, the side / front pieces LAB_01F0 / LAB_01F9 / LAB_01EC, the feature list CODE+0x1EA02 .. 0x1EC12) and the
 * overland composer CODE+0x18870 (the terrain classes CODE+0x9544, the bands CODE+0x182D8, the near terrain CODE+0x1877A). Every clip blit goes through
 * the layer's CODE+0x2203C, so the blit list (handle, clip, x, y) is the routine's; the drawing the routine does itself (the dark view's text, the night sky's
 * fill and stars) goes to the oracle's cell model.
 *
 * Checked against the whole-routine vectors (`rules18.py` `view3d`, `rules23.py` `viewsweep` / `viewmap`): strict reads, the same writes, blits, host calls,
 * both pages and D0 (`__tests__/viewdraw.test.ts`). Registers: the indoor sorter CODE+0x2900 saves D4 / D5 in A4-30150 / -30146; the oracle and the engine
 * enter the redraw with them 0, so 0 is written.
 *
 * Retail text and tables are never in this file: the word comes from the user's executable (`FeText`), the tables from the game's memory.
 */
import { g, type Mem } from './rules-mem.ts';
import { titleCount } from './rules7.ts';
import type { TextLayer } from './textlayer.ts';
import type { FeText } from './rules9.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
/** LSR.B / LSL.B by a register count (mod 64; 8 and more leave 0) */
const lsr = (v: number, c: number) => { c &= 63; return c >= 8 ? 0 : (v & 0xff) >>> c; };
const lsl = (v: number, c: number) => { c &= 63; return c >= 8 ? 0 : ((v & 0xff) << c) & 0xff; };

/** what the redraw needs: the memory, the text layer drawing into it, the executable's strings. The night sky's stars (graphics.library WritePixel CODE+0x2584A,
 * driver command 3, on the current rastport at (x, y + 8), in the APen CODE+0x21704 set) are a logged host call `pixel` [x, y + 8] (the oracle's stub, rules23.py;
 * a point is below the cell model's resolution) */
export interface Vd { m: Mem; t: TextLayer; s: FeText;
  /** each star with its pen (the APen CODE+0x21704 set before it), for a view that paints them (`View3d.stars`) */
  onPixel?: (x: number, y: number, pen: number) => void }

const w16 = (m: Mem, d: number, i: number) => m.r16(A(d) + 2 * i);
const blit = (X: Vd, hd: number, clip: number, x: number, y: number) => { X.t.blit(X.m.r32(A(hd)), clip & 0xffff, x & 0xffff, y & 0xffff); return 0; };

// ---- the dark view ---------------------------------------------------------------------------------------------------------------------------------------------------------
/** LAB_01C6 CODE+0x28CE: the party's square marked on the auto-map (the word A4-20300[screen * 16 + y] |= the bit word A4-30190[x]) */
function automapMark(m: Mem) {
  const a = A(-20300) + m.r8(A(-31218)) * 32 + m.r8(A(-31216)) * 2;
  m.w16(a, m.r16(a) | m.r16(A(-30190) + m.r8(A(-31217)) * 2));
}

// ---- the indoor composer CODE+0x2ECE ----------------------------------------------------------------------------------------------------------------------------------------
/** LAB_01E7 CODE+0x2BCC: the sky clip of the party's square: bit (x & 7) (mask A4-30142) of the attrib byte A4-22010[y * 2 + (x > 7)] */
function skyClip(m: Mem): number {
  const x = m.r8(A(-31217)), b = m.r8(A(-22010) + m.r8(A(-31216)) * 2 + (x > 7 ? 1 : 0));
  return (b & m.r8(A(-30142) + (x & 7))) ? 1 : 0;
}
/** CODE+0x0687C: the night sky (A4-31156 >= 0x80, an open sky): the sky rectangle (8, 8)-(215, 67) filled in pen 0, then seven stars from the tables
 * A4-29608 / -29576 (16 a night, by the facing's quarter: N 0, W 4, S 8, else 12; the fifth on 12 columns right), alternating the pens A4-31309 / -31314. D0 */
function nightSky(X: Vd): number {
  const { m, t } = X;
  let d = 3, n = 0;
  t.fillPen(0);
  t.fill(8, 8, 0xd7, 0x43);
  let pen = m.r8(A(-31309));
  const f = m.r8(A(-31153));
  if (f === 0x4e) d = 0; else if (f === 0x57) d = 1; else if (f === 0x53) d = 2;
  d = s16(d * 4);
  do {
    let x = w16(m, -29608, s16(d + n));
    const y = w16(m, -29576, s16(d + n));
    if (s16(n) >= 4) x = (x + 0x0c) & 0xffff;
    t.fillPen(pen);
    plot(X, ((x << 3) + 8) & 0xffff, y, pen);
    n++;
    if (s16(d + n) >= 0x10) d = 0;
    pen = m.r8(A(-31309)) === pen ? m.r8(A(-31314)) : m.r8(A(-31309));
  } while (n !== 7);
  return pen;
}
/** CODE+0x21CE8(x, y): a point of the pixel window: its pen position (+8 / +10) = (x, y), the point made absolute and clamped (CODE+0x21728), driver command 3
 * (CODE+0x22D40: WritePixel on the current rastport at (x, y + 8)) */
function plot(X: Vd, x: number, y: number, pen: number) {
  const { m, t } = X, pw = m.r32(A(-24988));
  m.w16(pw + 8, x); m.w16(pw + 10, y);
  const p = t.clipPoint(x, y);
  t.h.calls.push(['pixel', [p[0] & 0xffff, (p[1] + 8) & 0xffff]]);
  X.onPixel?.(s16(p[0]), s16(p[1] + 8), pen);
}

/** CODE+0x02900 (a register routine): the view cells A4-21976 .. -21961 sorted into the 20 piece bytes A4-3872 .. -3853 (rows near to far; left / right walls,
 * the side faces, the front). Returns D0's low byte (the last shift count it loaded) */
function sortCells(m: Mem): number {
  const r8 = (d: number) => m.r8(A(d)), w8 = (d: number, v: number) => m.w8(A(d), v);
  m.w32(A(-30150), 0); m.w32(A(-30146), 0);   // MOVE.L D4 / D5 (the caller's: 0 on every run the oracle and the engine make)
  let d0 = 2, d2: number;
  let d3 = r8(-21976);
  d2 = 0xc0; if (d3 !== 3) d2 = lsr(d3, d0);
  w8(-30153, d2);
  d2 = 3; if (d3 !== 0xc0) d2 = lsl(d3, d0);
  w8(-30154, d2);
  d2 = r8(-21975); d3 = (d2 + 2) & 7; w8(-30152, d3);
  d3 = 6; if (d2 !== 0) d3 = (d2 - 2) & 0xff;
  w8(-30151, d3);
  const d4 = r8(-30154), d5 = r8(-30153), d1 = r8(-21976);
  const sh = (d: number) => { d0 = r8(d); return d0; };
  /** one row: the left wall (D4 mask, shift A4-30152) else the left side face of the row's far neighbour, the right likewise; the front (D1) */
  const row = (cell: number, near: number, far: number, l: number, lf: number, r: number, rf: number, front: number, l2?: [number, number], r2?: [number, number]): boolean => {
    d2 = r8(cell) & d4;
    if (d2) { w8(l, lsr(d2, sh(-30152))); } else { d2 = r8(near) & d1; if (d2) w8(lf, lsr(d2, sh(-21975))); }
    d2 = r8(cell) & d5;
    if (d2) { w8(r, lsr(d2, sh(-30151))); } else { d2 = r8(far) & d1; if (d2) w8(rf, lsr(d2, sh(-21975))); }
    d2 = r8(cell) & d1;
    if (!d2) return false;
    w8(front, lsr(d2, sh(-21975)));
    if (l2) { if (r8(l) === 0 && r8(lf) === 0) { d2 = r8(l2[0]) & d1; if (d2) w8(l2[1], lsr(d2, d0)); } }
    if (r2) { if (r8(r) === 0 && r8(rf) === 0) { d2 = r8(r2[0]) & d1; if (d2) w8(r2[1], lsr(d2, sh(-21975))); } }
    return true;
  };
  // the explicit -21975 load at the row-1 left-of-front check (0x2A7C) and the D0 already holding it at row 0's (0x29DA): the same value either way
  if (!row(-21972, -21968, -21964, -3872, -3860, -3868, -3856, -3864, [-21967, -3859], [-21963, -3855])
    && !row(-21971, -21967, -21963, -3871, -3859, -3867, -3855, -3863, [-21966, -3858], [-21962, -3854])
    && !row(-21970, -21966, -21962, -3870, -3858, -3866, -3854, -3862)) {
    row(-21969, -21965, -21961, -3869, -3857, -3865, -3853, -3861);
  }
  // LAB_01E2: a wall beside a near row turns the next row's open side face (3) into a closed one (1)
  if (r8(-3872) !== 0 && r8(-3859) === 3) w8(-3859, 1);
  if (r8(-3868) !== 0 && r8(-3855) === 3) w8(-3855, 1);
  if (r8(-3871) !== 0 && r8(-3858) === 3) w8(-3858, 1);
  if (r8(-3867) !== 0 && r8(-3854) === 3) w8(-3854, 1);
  m.r32(A(-30150)); m.r32(A(-30146));
  return d0 & 0xff;
}

// the feature list (A4-31200 = the last index; clip A4-20362, x A4-20342, y A4-20322), drawn last from the picture A4-31262
function feature(m: Mem, clip: number, x: number, y: number) {
  m.w16(A(-31200), m.r16(A(-31200)) + 1);
  const i = s16(m.r16(A(-31200)));
  m.w16(A(-20362) + 2 * i, clip); m.w16(A(-20342) + 2 * i, x); m.w16(A(-20322) + 2 * i, y);
}
/** CODE+0x1EA66(d): a door in the front wall at depth d */
const featFront = (m: Mem, d: number) => feature(m, (d * 3 + 0x12) & 0xffff, w16(m, -26276, d), w16(m, -26270, d));
/** CODE+0x1EACC(d): a door in a left wall */
const featLeft = (m: Mem, d: number) => feature(m, (d * 3) & 0xffff, w16(m, -26264, d), w16(m, -26258, d));
/** CODE+0x1EB2E(d): a door in a right wall */
const featRight = (m: Mem, d: number) => feature(m, (d * 3 + 9) & 0xffff, (w16(m, -26264, d) + w16(m, -26246, d)) & 0xffff, w16(m, -26258, d));
/** CODE+0x1EBA6(d) / 0x1EC12(d): a door in a left / right side face (not at depth 0) */
const featLeftFace = (m: Mem, d: number) => { if (d & 0xff) feature(m, (d * 3 + 0x12) & 0xffff, w16(m, -26252, d), w16(m, -26270, d)); };
const featRightFace = (m: Mem, d: number) => { if (d & 0xff) feature(m, (d * 3 + 0x12) & 0xffff, w16(m, -26240, d), w16(m, -26270, d)); };
/** CODE+0x1EA02(n): the features, clip + n, from the picture A4-31262. D0 */
function features(X: Vd, n: number, d0: number): number {
  const { m } = X;
  if (s16(m.r16(A(-31200))) < 0) return d0;
  let i = 0;
  for (; i <= s16(m.r16(A(-31200))); i++) blit(X, -31262, w16(m, -20362, i) + n, w16(m, -20342, i), w16(m, -20322, i));
  return i & 0xffff;
}

/** LAB_01EC CODE+0x2C1A(b, depth): the front wall piece at depth - 1 (a door (3) away from the near row adds the front feature, clip depth (+0x10 for kind 2)) */
function front(X: Vd, b: number, depth: number) {
  const { m } = X;
  const d = (depth - 1) & 0xff;
  if (d !== 3 && b === 3) { b = 1; featFront(m, d); }
  const clip = b === 2 ? (d + 0x10) & 0xff : d;
  return blit(X, -31238, clip, w16(m, -30134, d), w16(m, -30126, d));
}
/** LAB_01F0 CODE+0x2C9A / LAB_01F9 CODE+0x2DB4(b, depth): a left / right piece at depth - 1 (bit 7 of depth: the side face of the next square, else the wall) */
function side(X: Vd, b: number, depth: number, right: boolean) {
  const { m } = X;
  const raw = (depth - 1) & 0xff, d = raw & 0x7f;
  if (d !== 3 && b === 3) {
    b = 1;
    if (raw < 0x80) { if (right) featRight(m, d); else featLeft(m, d); }
    else if (right) featRightFace(m, d); else featLeftFace(m, d);
  }
  let clip: number, x: number, y: number;
  if (raw < 0x80) {
    clip = ((b === 2 ? (d + 0x10) & 0xff : d) + (right ? 8 : 4)) & 0xff;
    x = w16(m, right ? -30078 : -30114, d); y = w16(m, right ? -30070 : -30106, d);
  } else {
    clip = (m.r8(A(right ? -30082 : -30118) + d) + (b === 2 ? 0x10 : 0)) & 0xff;
    x = w16(m, right ? -30062 : -30098, d); y = w16(m, right ? -30054 : -30090, d);
  }
  return blit(X, -31238, clip, x, y);
}
/** the composer's order: far to near, each row its left wall, left face, right wall, right face, front ([piece byte, depth code, kind]) */
const PIECES: [number, number, 'l' | 'r' | 'f'][] = [];
for (const [row, l, lf, r, rf, f] of [[4, -3869, -3857, -3865, -3853, -3861], [3, -3870, -3858, -3866, -3854, -3862], [2, -3871, -3859, -3867, -3855, -3863],
  [1, -3872, -3860, -3868, -3856, -3864]]) {
  PIECES.push([l, row, 'l'], [lf, row | 0x80, 'l'], [r, row, 'r'], [rf, row | 0x80, 'r'], [f, row, 'f']);
}
/** LAB_0202 CODE+0x2ECE: the indoor view. D0 */
function indoor(X: Vd): number {
  const { m, t } = X;
  m.w16(A(-31200), 0xffff);
  t.page(1);
  let d0 = blit(X, -31266, 0, 8, 0x44);
  const sky = skyClip(m);
  d0 = blit(X, -31234, sky, 8, 8);
  if (s16(m.r16(A(-31156))) >= 0x80 && sky === 0) d0 = nightSky(X);
  for (let a = -3872; a <= -3853; a++) m.w8(A(a), 0);
  d0 = (d0 & ~0xff) | sortCells(m);
  for (const [a, depth, kind] of PIECES) {
    const b = m.r8(A(a));
    if (!b) continue;
    d0 = kind === 'f' ? front(X, b, depth) : side(X, b, depth, kind === 'r');
  }
  d0 = features(X, 0, d0);
  m.w8(A(-30046), m.r8(A(-30046)) + 1);
  return d0;
}

// ---- the overland composer CODE+0x18870 ----------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x9524: the terrain class of a visual byte (the table A4-29194 by its low five bits) */
const terrainClass = (m: Mem, v: number) => m.r8(A(-29194) + (v & 0x1f));
/** LAB_055A CODE+0x9544: the three rows' terrain classes (A4-21958 / -21954 / -21950); a near class 1..3 spreads to the side rows through the collision byte
 * A4-21974's direction bits, and goes when the way ahead is not marked */
function terrainRows(m: Mem) {
  let a = m.r8(A(-21976));
  const b = a === 0xc0 ? 3 : (a << 2) & 0xff;
  a = a === 3 ? 0xc0 : a >> 2;
  for (let i = 0; i < 4; i++) {
    m.w8(A(-21958) + i, terrainClass(m, m.r8(A(-21972) + i)));
    m.w8(A(-21954) + i, terrainClass(m, m.r8(A(-21968) + i)));
    m.w8(A(-21950) + i, terrainClass(m, m.r8(A(-21964) + i)));
  }
  const c = m.r8(A(-21958));
  if (c < 1 || c > 3) return;
  if ((m.r8(A(-21974)) & b) & 0x55) m.w8(A(-21954), c);
  if ((m.r8(A(-21974)) & a) & 0x55) m.w8(A(-21950), c);
  if (!((m.r8(A(-21974)) & m.r8(A(-21976))) & 0x55)) m.w8(A(-21958), 0);
}
/** LAB_0ED8 CODE+0x182D8: the far bands: for each distance a class above 3 ahead / left / right draws a band of the picture A4-31242 at row 0x80 - A4-27606[i] */
function bands(X: Vd) {
  const { m } = X;
  for (let i = 0; i < 4; i++) {
    const y = (0x80 - w16(m, -27606, i)) & 0xffff;
    const a = m.r8(A(-21958) + i) > 3, b = m.r8(A(-21954) + i) > 3, c = m.r8(A(-21950) + i) > 3;
    if (a) {
      m.w8(A(-21958) + i, 0);
      blit(X, -31242, i, 8, y);
      if (b) blit(X, -31242, i + 0x0c, 8, y);
      if (c) blit(X, -31242, i + 0x10, w16(m, -27614, i), y);
    } else {
      if (b) blit(X, -31242, i + 4, 8, y);
      if (c) blit(X, -31242, i + 8, 0x70, y);
    }
    if (a) m.w8(A(-21958) + i, 0);
    if (b) m.w8(A(-21954) + i, 0);
    if (c) m.w8(A(-21950) + i, 0);
  }
}
const handle = (k: number) => -31254 + 4 * k;
/** LAB_0EE2 CODE+0x1844C(n): the terrain ahead at distance n (picture A4-31254[class - 1]) */
function ahead(X: Vd, n: number) {
  const { m } = X, k = m.r8(A(-23258) + n);
  if (k === 0xff) return;
  blit(X, handle(k), m.r8(A(-27598) + n), w16(m, -27594, n), w16(m, -27586, n));
}
/** LAB_0EE4 CODE+0x184B8(k, i) / LAB_0EED CODE+0x18620(k, i): the terrain left / right at distance k (i = the nearest distance with terrain ahead) */
function beside(X: Vd, k: number, i: number, right: boolean) {
  const { m } = X, row = right ? -23262 : -23266;
  const flag = k !== 0 && k === i && m.r8(A(-23258) + k) !== 0xff;
  if (flag && m.r8(A(row) + k - 1) !== 0xff) m.w8(A(row) + k, 0xff);
  if (m.r8(A(row) + k) === 0xff) return;
  let c: number, x: number, y: number;
  if (!right) { c = w16(m, -27578, k); x = w16(m, -27570, k); y = w16(m, -27562, k); }
  else { c = m.r8(A(-27554) + k); x = w16(m, -27550, k); y = w16(m, -27542, k); }
  if (flag && m.r8(A(row) + i) !== 0xff) {
    if (!right) { c = w16(m, -27578, i - 1); x = w16(m, -27570, i - 1); }
    else { c = m.r8(A(-27554) + i - 1); x = w16(m, -27550, i - 1); }
    y = w16(m, -27586, i);
  }
  if (!right) {
    if (k === 1 && m.r8(A(row)) === 0xff) x = 8;
    if (k === 1 || (k === 2 && k === i)) x = 8;
  } else if (k === 1 && m.r8(A(row)) === 0xff) x = k === i ? 0xb0 : 0x98;
  blit(X, handle(m.r8(A(row) + k)), c, x, y);
}
/** LAB_0EF5 CODE+0x1877A: the near terrain: the classes - 1 (A4-23266 left, -23262 right, -23258 ahead), the nearest distance with terrain ahead (3 when none) */
function nearTerrain(X: Vd) {
  const { m } = X;
  for (let i = 0; i < 4; i++) {
    m.w8(A(-23266) + i, m.r8(A(-21954) + i) - 1);
    m.w8(A(-23262) + i, m.r8(A(-21950) + i) - 1);
    m.w8(A(-23258) + i, m.r8(A(-21958) + i) - 1);
  }
  let i = 0;
  while (m.r8(A(-23258) + i) === 0xff) { i++; if (i >= 4) break; }
  const j = i;
  if (i === 4) i = 3;
  if (j !== 4) ahead(X, j);
  for (let k = i; k >= 0; k--) beside(X, k, i, false);
  for (let k = i; k >= 0; k--) beside(X, k, i, true);
}
/** LAB_0EFF CODE+0x18870: the overland view. D0 (the page call's 1) */
function overland(X: Vd): number {
  const { m, t } = X;
  terrainRows(m);
  t.page(1);
  blit(X, -31266, 0, 8, 0x44);
  if (s16(m.r16(A(-31156))) >= 0x80) nightSky(X); else blit(X, -31234, 0, 8, 8);
  bands(X);
  nearTerrain(X);
  t.page(1);
  m.w8(A(-30046), m.r8(A(-30046)) + 1);
  return 1;
}

// ---- LAB_0343 CODE+0x53A0 ---------------------------------------------------------------------------------------------------------------------------------------------------
/** the view redraw: page 1; the auto-map mark when a member has skill 3 (CODE+0x4614); the dark flag A4-31201 (no light A4-31147 and the map flag A4-22016
 * bit 7 or the cell's bit 5); dark: the rectangle 8 of CODE+0x5312 cleared and the word at (10, 8), A4-31200 = 0xFFFF; else the indoor or overland view. D0 */
export function viewRedraw(X: Vd): number {
  const { m, t } = X;
  t.page(1);
  if (titleCount(m, 3) !== 0) automapMark(m);
  m.w8(A(-31201), 0);
  if (!m.r8(A(-31147))) {
    if (m.r8(A(-22016)) >= 0x80) m.w8(A(-31201), m.r8(A(-31201)) + 1);
    else if (m.r8(A(-21974)) & 0x20) m.w8(A(-31201), m.r8(A(-31201)) + 1);
  }
  if (m.r8(A(-31201))) {
    const b = (d: number) => m.r8(A(d) + 8);
    t.clear(b(-29788), b(-29779), b(-29770), b(-29761));
    t.gotoxy(10, 8);
    const d0 = t.puts(X.s.pea(0x5406));
    m.w16(A(-31200), 0xffff);
    return d0;
  }
  return !m.r8(A(-31202)) ? indoor(X) : overland(X);
}

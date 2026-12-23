/**
 * WIZARD EYE's map, LAB_1E58 (CODE+0x51f78; game-rules section 43): the cells around the party (3 x 3 for power 1..3, 5 x 5 above) drawn with the
 * cels of MON00.PIC over the live 3D view, until Return or a click. Harness-checked against the game's own code (oracle/eye.py,
 * __tests__/wizard-eye.test.ts). Reached from the camp cast only (LAB_1EA4 case 60, camp-magic.ts).
 *
 * Every pass of the game's loop flips the torch frame, redraws the 3D view and builds the map again; `eyeMap` yields once per pass, after the
 * pass is on the display. The four grids are set once, before the first pass: what a feature marks on a neighbouring cell stays.
 */
import type { Effect } from './combat';
import { drawCels, loadSlot, D, type W6Bytes, type W6PicBank, type W6SceneCtx } from './combat-screen';
import { MD, type MenuInput } from './combat-menu';
import { resolveRegion } from './entities2';
import { getField } from './randenc';
import { testBit } from './planner';
import { PLANE, type W6PlayWindows, type W6Screen, type W6Win } from './screen';

/** A4 offsets: the grids (5 x 5 words, x * 5 + y), the symbol words, the window's place, the maze block, the party's place */
export const ED = {
  floor: -3038, north: -2988, west: -2938, corner: -2888, sym: -3074, winX: -2838, winY: -2836,
  maze: -18462, x: -18338, y: -18336, lx: -18334, ly: -18332, region: -18330, level: -18340, party: -15306,
  torch: -11736, tick: -11722, clicked: -18594, regions: -18592,
} as const;
/** symbol words, by their offset (cel numbers; -1 = not drawn at this power) */
const S = {
  corner: -3074, northA: -3072, north1: -3070, north3: -3068, northF: -3066, westA: -3064, west1: -3062, west3: -3060, westF: -3058,
  floor: -3056, void: -3054, over13: -3052, over14: -3050, up: -3048, down: -3046, edge: -3044, party: -3042, bit: -3040,
} as const;
/** the picture (MON00.PIC) and the slot it is drawn from */
export const EYE_PIC = 0, EYE_SLOT = 4;

export interface EyeCtx {
  s: W6Screen; ws: W6PlayWindows; m: W6Bytes; a4: number; fx: Effect[];
  bank: W6PicBank;
  /** LoadRecord(8, 0) and MON00.PIC from the user's files (absent: nothing is drawn, the rules' bytes are the same) */
  section8?: (pic: number) => Uint8Array | undefined;
  picFile?: (pic: number) => Uint8Array | undefined;
  /** LAB_0554: the 3D view into the drawing BitMap */
  view?: () => void;
}
export interface EyeWait { kind: 'input'; prompt: 'eye'; member: -1; regions: number[][] }

const s16 = (v: number) => (v << 16) >> 16;
const G = (c: EyeCtx, d: number) => c.a4 + d;
const W = (c: EyeCtx, d: number) => s16(c.m.u16(G(c, d)));
const Wr = (c: EyeCtx, d: number, v: number) => c.m.w16(G(c, d), v & 0xffff);
const cell = (g: number, x: number, y: number) => g + 10 * x + 2 * y;

/** LAB_1E58's symbol words by power */
function symbols(c: EyeCtx, power: number): void {
  const basic = power === 1 || power === 4, mid = power === 2 || power === 5, full = power === 3 || power === 6;
  const by = (m: number, f: number) => (basic ? -1 : mid ? m : f);
  const put: [number, number][] = [
    [S.corner, by(1, 1)], [S.northA, by(5, 5)], [S.north1, by(5, 6)], [S.north3, by(5, 7)], [S.northF, by(5, 8)],
    [S.westA, by(9, 9)], [S.west1, by(9, 10)], [S.west3, by(9, 11)], [S.westF, by(9, 12)],
    [S.floor, 13], [S.void, 14], [S.over13, 15], [S.over14, 16], [S.up, full ? 17 : 13], [S.down, full ? 18 : 13], [S.edge, 19], [S.bit, 16], [S.party, 20],
  ];
  for (const [d, v] of put) Wr(c, d, v);
}

/** LAB_1E17: a stair's mark on the cell its direction points to */
function mark(c: EyeCtx, dir: number, sym: number, x: number, y: number): void {
  if (dir === 0) y--; else if (dir === 1) x++; else if (dir === 2) y++; else x--;
  if (x >= 0 && x < 5 && y >= 0 && y < 5) Wr(c, cell(ED.floor, x, y), W(c, sym));
}

/** the floor symbol a cell with the bit of +1082 gets, by level (the jump table LAB_1E30); null = left as it is */
function bitFloor(level: number, region: number): number | null {
  switch (level) {
    case 12: return region < 9 ? S.over13 : S.bit;
    case 0: case 4: case 5: return S.bit;
    case 1: case 2: case 3: case 6: case 11: return S.over14;
    case 8: case 10: return S.over13;
    default: return null;
  }
}

/** LAB_1E23 (CODE+0x517a0): the symbols of absolute cell (X, Y) into place (x, y) of the grids */
function readCell(c: EyeCtx, X: number, Y: number, x: number, y: number): void {
  const { m } = c, ctx = { m, a4: c.a4 } as never, L = m.u32(G(c, ED.maze)), level = W(c, ED.level);
  const at = resolveRegion(ctx, W(c, ED.region), X & 0xffff, Y & 0xffff);
  if (!at) {
    if (level === 10 || level === 12) { Wr(c, cell(ED.floor, x, y), W(c, S.over13)); return; }
    Wr(c, cell(ED.floor, x, y), W(c, S.void)); Wr(c, cell(ED.north, x, y), W(c, S.northA)); Wr(c, cell(ED.west, x, y), W(c, S.westA));
    return;
  }
  const k = at.r * 64 + at.y * 8 + at.x, field = (off: number, w: number, i = k) => getField(ctx, L + off, i, w);
  const feature = field(504, 4), dir = field(888, 2);
  let over: number | null = null;
  if (feature === 1) mark(c, dir, S.up, x, y);
  else if (feature === 2) mark(c, dir, S.down, x, y);
  else if (feature === 13) over = S.over13;
  else if (feature === 14) over = S.over14;
  const bit = testBit(m as never, L + 1082, k);
  if (bit) over = S.bit;
  if (testBit(m as never, L + 1178, k)) over = S.void;
  if (bit) over = bitFloor(level, at.r) ?? over;
  if (over !== null) Wr(c, cell(ED.floor, x, y), W(c, over));

  /** a wall field's symbol; -1 (no wall, or not shown at this power) leaves the grid as it is */
  const wall = (w: number, one: number, two: number, three: number) => (w === 1 ? W(c, one) : w === 2 ? W(c, two) : w === 3 ? W(c, three) : -1);
  let n = wall(field(96, 2), S.north1, S.northA, S.north3);
  if (feature === 7 && dir === 0) n = W(c, S.northF);
  if (n !== -1) Wr(c, cell(ED.north, x, y), n);

  // LAB_046D: the wall on the west side is the east field of the cell to the west (outside the map: 2, on levels 10 and 12 none)
  const w = resolveRegion(ctx, at.r, (X - 1) & 0xffff, Y & 0xffff);
  const ew = w ? field(288, 2, w.r * 64 + w.y * 8 + w.x) : level === 10 || level === 12 ? 0 : 2;
  n = wall(ew, S.west1, S.westA, S.west3);
  if (feature === 7 && dir === 3) n = W(c, S.westF);
  if (n !== -1) Wr(c, cell(ED.west, x, y), n);
}

/** LAB_1E47: the corner post at a cell's top left from the walls that meet there */
function corner(c: EyeCtx, x: number, y: number): void {
  const g = (d: number, a: number, b: number) => W(c, cell(d, a, b)) !== -1;
  let hit = false, a = 1, b = 2;
  if (g(ED.north, x, y)) hit = true;
  if (g(ED.west, x, y)) { hit = true; b = 0; }
  if (x > 0 && g(ED.north, x - 1, y)) { hit = true; a = 0; }
  if (y > 0 && g(ED.west, x, y - 1)) hit = true;
  if (!hit) return;
  const v = W(c, S.corner);
  if (v !== -1) Wr(c, cell(ED.corner, x, y), v + a + b);
}

/** LAB_026E: the window's rectangle of the drawing BitMap cleared */
function clearDraw(c: EyeCtx, win: W6Win): void {
  for (let p = 0; p < 4; p++) for (let y = 8 * win.y; y < 8 * (win.y + win.h); y++) c.s.draw.fill(0, p * PLANE + y * 40 + win.x, p * PLANE + y * 40 + win.x + win.w);
}

/** LAB_1E55 / LAB_1E50 / LAB_1E51 / LAB_1E4D: the edge, the floors, the walls, the party's marks */
function draw(c: EyeCtx, n: number, half: number): void {
  const X = W(c, ED.winX) * 8, Y = W(c, ED.winY) * 8;
  const cel = (v: number, x: number, y: number, c0: number, c1: number) => drawCels(c.bank, EYE_SLOT, x, y, c0, c1, 0, [v & 0xff], c.s.draw, PLANE);
  const edge = W(c, S.edge);
  for (let i = 0; i < 2 * n; i++) { cel(edge, X + 8 * i, Y - 1, 0x48, 0xf8); cel(edge, X + 8 * i, Y + 16 * n, 0x48, 0xf8); }
  const each = (f: (x: number, y: number) => void) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) f(x, y); };
  each((x, y) => cel(W(c, cell(ED.floor, x, y)), X + 16 * x, Y + 16 * y, X + 1, 0xef));
  each((x, y) => {
    const px = X + 16 * x, py = Y + 16 * y, at = (d: number, dx: number, dy: number) => { const v = W(c, cell(d, x, y)); if (v !== -1) cel(v, px + dx, py + dy, X + 1, 0xef); };
    at(ED.north, 3, 0); at(ED.west, 0, 2); at(ED.corner, 0, 0);
  });
  const px = X + 16 * half, py = Y + 16 * half;
  for (let i = 0; i < W(c, ED.party); i++) cel(W(c, S.party) + (i >> 1), px, py, px, px + 16 - ((i + 1) % 2) * 6);
}

/** LAB_1E58(power): one wait per pass; Return, or in mouse mode any click, ends the map */
export function* eyeMap(c: EyeCtx, power: number): Generator<EyeWait, void, MenuInput> {
  const { m, s } = c, n = power > 3 ? 5 : 3, half = power > 3 ? 2 : 1;
  Wr(c, ED.winX, 30 - 2 * n); Wr(c, ED.winY, 5);
  symbols(c, power);
  for (let k = 0; k < 25; k++) { Wr(c, ED.floor + 2 * k, W(c, S.floor)); for (const g of [ED.north, ED.west, ED.corner]) Wr(c, g + 2 * k, -1); }
  loadSlot({ m, a4: c.a4, bank: c.bank, draw: s.draw, io: { section8: c.section8 ?? (() => undefined), picFile: c.picFile ?? (() => undefined) } } as unknown as W6SceneCtx, EYE_PIC, EYE_SLOT);
  const win = s.create(W(c, ED.winX), W(c, ED.winY), 2 * n, 2 * n, 0x14, -1, 2, 0);
  for (let run = true; run;) {
    Wr(c, ED.torch, (W(c, ED.torch) + 1) % 2);
    c.view?.();
    clearDraw(c, win);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) readCell(c, W(c, ED.x) + x - half, W(c, ED.y) - y + half, x, y);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) corner(c, x, y);
    draw(c, n, half);
    s.present(c.ws.view);
    const mouse = W(c, MD.mouse) === 1;
    if (mouse) [0, 0, 0x27, 0x18, 0xff, 0, 0, 0].forEach((b, k) => m.w8(G(c, ED.regions) + k, b));   // LAB_008A: the whole screen
    const inp = yield { kind: 'input', prompt: 'eye', member: -1, regions: mouse ? [[0, 0, 0x27, 0x18]] : [] };
    const click = mouse && 'click' in inp;
    if (mouse) Wr(c, ED.clicked, click ? 1 : 0);
    if (click || ('key' in inp && (inp.key & 0xff) === 13)) run = false;
  }
  s.destroy(win, 0);
  c.fx.push(['jt-32358', '']);
  c.view?.();
  s.present(c.ws.view);
  Wr(c, ED.tick, 0);
  m.w8(G(c, D.slotPic) + EYE_SLOT, 0xff); m.w8(G(c, D.slotUsed) + EYE_SLOT, 0);
}

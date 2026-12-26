/**
 * The objects in the indoor view: where each one is seen (`OV4+0x8460`), its place in the draw list (the object parts of
 * the four layers `OV4+0x10922`, `+0x11754`, `+0x11FF2`, `+0x126E2`) and the animation counters the composer steps.
 * Verified under Unicorn (rules_oracle/rules10.py, __tests__/objects.test.ts). The layers' monsters follow their objects (`monsters-view.ts`).
 */
import { g, type Mem } from './rules-mem';
import { PLACES, type Place } from './object-tables';
import { objectHere } from './loop';

const s8 = (v: number) => (v << 24) >> 24;
const u8 = (m: Mem, d: number) => m.r8(g(d));
const record = (i: number) => g(-0x1042) + 12 * i;

function holds(m: Mem, p: Place): boolean {
  for (let n = p.root; ;) {
    if (n < 0) return n === -2;
    const node = p.nodes[n]!;
    n = node.f.reduce((all, f) => all & u8(m, f), 0xff) ? node.t : node.e;
  }
}

/** `OV4+0x8460`: the object on the party's square and those in the eleven places ahead (each flag = index + 1) */
export function objectsSeen(m: Mem): void {
  for (let d = 0x3265; d <= 0x326f; d++) m.w8(g(d), 0);
  objectHere(m);
  const x = u8(m, -0x1667), y = u8(m, -0x1666), f = u8(m, -0x1668) * 0x2e;
  for (let i = 0; i < u8(m, 0x3344); i++) {
    for (const p of PLACES) {
      if (((y + s8(u8(m, -0x252c + f + p.at))) >>> 0) !== m.r16(record(i))) continue;
      if (((x + s8(u8(m, -0x25e4 + f + p.at))) >>> 0) !== m.r16(record(i) + 2)) continue;
      if (holds(m, p)) m.w8(g(p.flag), i + 1);
    }
  }
}

/** one object in the list: the flag that names it, where it is drawn, and the size and clip bits of that distance */
export type Spot = readonly [flag: number, x: number, y: number, bits: number];
export const FAR: readonly Spot[] = [[0x3269, 0x64, 0x30, 0x300], [0x3268, 0x37, 0x30, 0x300], [0x3267, 0x8e, 0x30, 0x300], [0x3266, -2, 0x30, 0x302], [0x3265, 0xc5, 0x30, 0x302]];
export const MID: readonly Spot[] = [[0x326c, 0x52, 0x1c, 0x200], [0x326b, 0x0a, 0x1c, 0x200], [0x326a, 0x9a, 0x1c, 0x200]];
export const NEAR: readonly Spot[] = [[0x326f, 0x41, 0x0d, 0x100], [0x326e, -0x23, 0x0e, 0x102], [0x326d, 0xa5, 0x0e, 0x102]];
/** the party's square, drawn only from the side it was last dealt with (`A4+0x6FDC`) */
export const HERE: Spot = [-0x1044, 0x2f, 0x08, 0];

export interface Writer { word(v: number): void; long(v: number): void }

/** the objects of one layer, appended to the list; `A4-0x35A8` = "same picture as before may be reused" */
export function objectLayer(m: Mem, list: Writer, spots: readonly Spot[]): void {
  for (const [flag, x, y, bits] of spots) {
    const n = u8(m, flag);
    if (!n || (flag === HERE[0] && u8(m, 0x6fdc) !== u8(m, -0x1668))) continue;
    const rec = record(n - 1);
    list.word(0xffff);
    list.long(m.r32(g(0xc4a) + 4 * m.r16(rec + 4)));
    list.word(x);
    list.word(y);
    list.word(m.r16(rec + 10) | m.r16(g(-0x35a8)) | bits);
    list.word(u8(m, -0x331d + m.r16(rec + 6)));
    m.w16(g(-0x35a8), 0x80);
  }
}

/** the composer's first loops: every object's picture, and every free monster's, moves on one frame */
export function stepFrames(m: Mem): void {
  for (let i = 0; i < u8(m, 0x1f72); i++) {
    if (m.r16(g(0x188e) + 2 * i)) continue;
    const t = (m.r16(g(0x1096) + 2 * i) + 1) & 0xffff, n = u8(m, -0x4210 + m.r16(g(0x173a) + 2 * i));
    m.w16(g(0x1096) + 2 * i, n ? t % n : 0);
  }
  for (let i = 0; i < u8(m, 0x3344); i++) {
    if (u8(m, -0x104a) === 7 && i === u8(m, -0x1044) - 1) continue;     // a chest being opened holds still
    const t = (m.r16(record(i) + 6) + 1) & 0xffff, n = u8(m, -0x3eda + m.r16(record(i) + 8));
    m.w16(record(i) + 6, n ? t % n : 0);
  }
}

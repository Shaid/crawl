/**
 * The monsters' movement (`CODE+0x98CA`, called by the main loop as jt `-0x7E48`) and its wall test (`OV4+0x3DA`).
 * Monsters in the 7 by 7 cells around the party that have been seen step towards it, one cell a call; a kind that
 * shoots and stands in line with the party fires. Verified under Unicorn (rules_oracle/rules11.py,
 * __tests__/monsters.test.ts). The shot itself (`CODE+0xC522`, `+0xC5FA`) is not ported: it is returned as a call.
 */
import { g, type Mem } from './rules-mem';

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
const u8 = (m: Mem, d: number) => m.r8(g(d));
const w16 = (m: Mem, d: number) => m.r16(g(d));
const fill = (m: Mem, d: number, n: number, v = 0) => { for (let i = 0; i < n; i++) m.w8(g(d + i), v); };

const NONE = 0x1111;
/** `OV4+0x0E2`: which of the four loaded maze blocks holds map `v` */
function block(m: Mem, v: number): number {
  for (let i = 0; i < 4; i++) if (u8(m, -0x3f2f + i) === v) return i;
  return NONE;
}

/** `OV4+0x3DA`: the wall word of the cell at `x`, `y` (from the current block's corner) under `mask`; nonzero blocks */
export function wallAt(m: Mem, x: number, y: number, mask: number): number {
  const cur = s8(u8(m, 0xdb9)) & 0xffff;
  const off = () => (u8(m, -0x3305) ? 0 : NONE);
  const bx = s16(x + u8(m, -0x3da1 + s16(cur))), by = s16(y + u8(m, -0x3d9d + s16(cur)));
  if (bx < 0 || by < 0 || bx > 31 || by > 31) return off();
  let b = 0;   // the search starts at block 0 whatever the current one is
  if (by > 15) { b = block(m, u8(m, -0xde + b * 0x340 + 0x308)); if (b === NONE) return off(); }
  if (bx > 15) { b = block(m, u8(m, -0xde + b * 0x340 + 0x309)); if (b === NONE) return off(); }
  if (u8(m, -0x3305)) {
    const here = u8(m, -0x3f2f + s16(cur)), there = u8(m, -0x3f2f + b);
    if (here >= 0x2d && here <= 0x30 && there >= 0x31 && there <= 0x34) return off();
    if (here >= 0x31 && here <= 0x34 && there <= 0x30) return off();
  }
  return w16(m, -0xde + b * 0x340 + (by & 15) * 32 + (bx & 15) * 2) & mask;
}

/** `CODE+0x9754`: put monster `i` one step off, if the cell has room for its size; held monsters stay */
function step(m: Mem, i: number, dx: number, dy: number): void {
  const ny = s16(w16(m, 0xdee + 2 * i) + dy), nx = s16(w16(m, 0xf42 + 2 * i) + dx);
  if (ny < 0 || ny > 31 || nx < 0 || nx > 31) throw new Error('monster stepped off the map');
  const size = u8(m, -0x5628 + w16(m, 0x173a + 2 * i));
  const to = 0x19e2 + ny * 32 + nx;
  if (u8(m, to) + size >= 4) return;
  if (!w16(m, 0x188e + 2 * i) && u8(m, -0x3304)) {
    m.w8(g(to), (u8(m, to) + size) & 255);
    const from = 0x19e2 + w16(m, 0xdee + 2 * i) * 32 + w16(m, 0xf42 + 2 * i);
    m.w8(g(from), (u8(m, from) - size) & 255);
    m.w16(g(0xdee + 2 * i), ny & 0xffff);
    m.w16(g(0xf42 + 2 * i), nx & 0xffff);
    m.w8(g(0x1de2 + i), 1);
  }
  m.w8(g(-0x330b), 1);
}

/** a shot the program would start here: `CODE+0xC522(type, x, y)` */
export interface Shot { type: number; x: number; y: number; monster: number }

/** `CODE+0x98CA` */
export function monstersMove(m: Mem): Shot[] {
  const shots: Shot[] = [];
  m.w8(g(-0x32e0), 0);
  if (u8(m, -0x33ab)) { m.w8(g(-0x33aa), 1); return shots; }
  fill(m, 0x19e2, 0x400); fill(m, 0x1e8c, 12); fill(m, 0x1e98, 12); fill(m, 0x1de2, 0xaa); fill(m, 0x1ea4, 0xaa); fill(m, 0x1f4e, 0x24, 0xff);
  m.w8(g(-0x330b), 0);
  const px = u8(m, -0x1667), py = u8(m, -0x1666), turned = u8(m, -0x1668) >> 1, count = u8(m, 0x1f72);
  for (let i = 0; i < count; i++) {
    const y = w16(m, 0xdee + 2 * i);
    if ((y & 255) >= 32) continue;
    const at = 0x19e2 + y * 32 + w16(m, 0xf42 + 2 * i);
    m.w8(g(at), (u8(m, at) + u8(m, -0x5628 + w16(m, 0x173a + 2 * i))) & 255);
  }
  for (let pass = 0; pass < 2; pass++) {
    let cell = -1;
    for (let dy = 3; dy > -4; dy--) for (let dx = -3; dx < 4; dx++) {
      cell++;
      const x = s16(px + dx), y = s16(py + dy);
      for (let i = 0; i < count; i++) {
        if (w16(m, 0xdee + 2 * i) !== (y >>> 0) || w16(m, 0xf42 + 2 * i) !== (x >>> 0)) continue;
        if ((!w16(m, 0x133e + 2 * i) && u8(m, -0x104a) !== 5) || u8(m, 0x1de2 + i)) continue;
        const type = w16(m, 0x173a + 2 * i);
        if ((x === px || y === py) && u8(m, -0x5c34 + type) && !u8(m, 0x1ea4 + i) && u8(m, 0x1f73) !== i + 1
          && u8(m, -0x1ba) !== i + 1 && u8(m, -0x1b9) !== i + 1 && !w16(m, 0x188e + 2 * i)) {
          shots.push({ type, x: x & 0xffff, y: y & 0xffff, monster: i });
          m.w8(g(0x1ea4 + i), 1);
        }
        const open = (table: number) => !wallAt(m, x, y, w16(m, -0x32fa + 2 * u8(m, table + cell)));
        const diagonal = () => step(m, i, s16(w16(m, -0x55be + 2 * cell)), s16(w16(m, -0x555c + 2 * cell)));
        const straight = () => {
          const v = s16(w16(m, -0x54fa + 2 * cell));
          if (cell >= 0x15 && cell <= 0x1b) step(m, i, v, 0); else step(m, i, 0, v);
        };
        if (turned === 0) { if (open(-0x5498)) diagonal(); else if (open(-0x5467)) straight(); }
        else if (turned === 1) { if (open(-0x5467)) straight(); else if (open(-0x5498)) diagonal(); }
      }
    }
  }
  return shots;
}

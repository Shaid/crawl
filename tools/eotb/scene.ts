/**
 * What `EOB.EXE` draws over the walls of the first-person view: decorations, door leaves and buttons, floor items,
 * with the game's own order, placement and column clipping (overlay unit 679a: main loop 1e18, clip 0097, door clip
 * 021e, items 0ad0, decorations 1091, doors 1411). Every table is read from the data segment at run time. Checked
 * against the original's draw calls under Unicorn (`rules_oracle/scene.py`). Teleporters are not ported.
 *
 * Coordinates are view pixels (176 x 120). A shape is named by the far pointer the game would hold; `header` gives the
 * three bytes of its header the placement code reads.
 */
import type { Game } from './rules.ts';

export type DrawOp =
  | { op: 'shape'; ptr: number; x: number; y: number; mirror: boolean; /** times the picture is shrunk to 2/3 */ scale?: number; grey?: boolean }
  | { op: 'clip'; x: number; y: number; w: number; h: number };
/** bytes +1 (height) and +2 (width in 8-pixel columns) of a shape header */
export interface ShapeHeader { h: number; w: number }
export type Headers = (ptr: number, scale?: number) => ShapeHeader;

export const S = {
  cellOfs: 0x199d, frontSide: 0x1991, order: 0x7278, sidePtrs: 0x7018,
  blockNums: 0xa9c8, side: 0xa9c6, cellX: 0x70cc, altX: 0x1d61, shapeSel: 0x70a8,
  clipFront: 0x6b82, clipSide: 0x6cc6, doorClipL: 0x6f6d, doorClipR: 0x6f79, doorClipX: 0x6f4e,
  depth: 0x1a09, doorType: 0x716e, doorBase: 0x714e, parity: 0xf4bc,
  decor: 0xe06a, decorSize: 52,
  decorShapes: 0xefd4, doorShapes: 0xfb5e, buttons: 0xa99c, itemShapes: 0xec9a, monsterShapes: 0xb7fe,
  monsters: 0x8a82, types: 0x1a3b, typeSize: 27,
  // things in flight (679a:19c4)
  flying: 0xdd2c, flyShapes: 0xf2f8, flyQuarter: 0x7246, flyX: 0x71a6, flyY: 0x71ee, flyView: 0x71fe, flyWide: 0x725a, flyNudge: 0x725e, flyMirror: 0x7262, flySide: 0x1d07,
} as const;

const sx = (v: number) => (v << 16) >> 16;
const far = (g: Game, a: number) => g.u32(a);

/** 679a:0000 and the first lines of 044b: the 18 visible blocks and the side facing the viewer */
export function setupView(g: Game, block: number, dir: number): void {
  g.w8(S.side, g.u8(S.frontSide + dir));
  g.w16(S.parity, ((block >> 5) + (block & 0x1f) + dir) & 1);
  for (let c = 0; c < 18; c++) g.w16(S.blockNums + 2 * c, (block + g.s8(S.cellOfs + dir * 18 + c)) & 0x3ff);
}

export function drawObjects(g: Game, headers: Headers): DrawOp[] {
  const ops: DrawOp[] = [];
  const side = g.s8(S.side);
  const blockOf = (c: number) => g.block(g.u16(S.blockNums + 2 * c));
  const wallOf = (c: number, s: number) => g.s8(blockOf(c) + s);
  const depth = (c: number) => g.s8(S.depth + c);
  const cache = new Map<number, [number, number]>();
  const range: [number, number] = [0, 22];

  const setClip = (x1: number, y1: number, x2: number, y2: number) =>
    ops.push({ op: 'clip', x: sx(x1), y: sx(y1 << 3), w: sx(x2 - x1), h: sx((y2 - y1) << 3) });
  const shape = (ptr: number, x: number, y: number, mirror = false, scale = 0, grey = false) =>
    ops.push({ op: 'shape', ptr, x: sx(x), y: sx(y), mirror, ...(scale ? { scale } : {}), ...(grey ? { grey } : {}) });

  /** 679a:0097: the columns (of 22) of cell `c` that the walls in front leave visible */
  const clip = (c: number) => {
    let x1 = 0, x2 = 22;
    const have = cache.get(c);
    if (have) [x1, x2] = have;
    else {
      for (let k = 0; k < 18; k++) {
        const w = wallOf(k, side);
        if (!(g.s8(0x194b + w) & 8)) {
          const d = g.s8(S.clipFront + c * 18 + k);
          if (!g.u8(0x1879 + w) || d === -40) continue;
          if (d === -41) { x1 = 22; x2 = 0; break; }
          if (d > 0 && x2 > d) x2 = d;
          if (d < 0 && -d > x1) x1 = -d;
        } else {
          const j = (c * 18 + k) * 2;
          if (g.s8(S.clipSide + j) > x1) x1 = g.s8(S.clipSide + j);
          if (g.s8(S.clipSide + j + 1) < x2) x2 = g.s8(S.clipSide + j + 1);
        }
        if (x2 < x1) break;
      }
      cache.set(c, [x1, x2]);
    }
    range[0] = x1; range[1] = x2;
    setClip(x1, 0, x2, 15);
  };

  /** 679a:021e: the clip of a doorway (its rows depend on the level and the depth) */
  const doorClip = (c: number) => {
    const level = g.u16(0xfbc8);
    const l = g.s8(S.doorClipL + level), r = g.s8(S.doorClipR + level);
    const a = g.s8(S.doorClipX + l + depth(c)), b = g.s8(S.doorClipX + r + depth(c));
    ops.push({ op: 'clip', x: sx(g.u16(0xef)), y: a, w: sx(g.u16(0xf3)), h: sx(b - a) });
  };

  /** 679a:1091 */
  const decorations = (c: number) => {
    for (const role of [1, 0]) {
      const t = 2 * c + role;
      const p = far(g, S.sidePtrs + 4 * t);
      if (!p) continue;
      const w = wallOf(c, g.s8(p & 0xffff));
      let n = g.s8(0x18bf + w);
      for (let guard = 0; n > 0 && guard < 80; guard++) {
        const rec = S.decor + S.decorSize * (n - 1);
        const flags = role ? 0 : g.s8(rec + 11);
        let ix = g.s8(S.shapeSel + t);
        if (!role && (flags & 1 || (flags & 2 && g.u16(S.parity)))) ix = -ix;
        const k = (Math.abs(ix) - 1) & 0xff;
        const idx = g.u8(rec + k);
        if (idx !== 0xff) {
          const ptr = far(g, S.decorShapes + 4 * idx);
          const px = g.s16(rec + 12 + 2 * k);
          let x: number;
          if (role) x = ix >= 0 ? px : 176 - px - (headers(ptr).w << 3);
          else {
            const off = flags & 4 ? g.s16(S.altX + (c * 5 + 4) * 4) : g.s16(S.cellX + 2 * c);
            x = ix >= 0 ? px + off : 176 - px + off - (headers(ptr).w << 3);
          }
          shape(ptr, x, g.s16(rec + 32 + 2 * k), ix < 0);
        }
        n = g.s8(rec + 10);
      }
    }
  };

  /** 679a:0ad0 */
  const items = (c: number, head: number) => {
    const w = wallOf(c, side);
    const wf = c === 0x10 ? 0x80 : g.s8(0x194b + w);
    if (g.u8(0x1879 + w) && !(wf & 0x80)) return;
    const rec = (i: number) => (0x8dd0 + 14 * i) & 0xffff;
    let item = g.u16(rec(head) + 8);
    const first = item;
    // the cell whose clip was borrowed; kept until the next floor item. The original leaves it unset until then; an
    // item behind the block's centre that comes first can only re-apply the clip already in force
    let other = 0xff;
    for (let guard = 0; guard < 500; guard++) {
      const r = rec(item);
      const niche = g.u8(r + 5) === 8;
      if (niche || g.s8(r + 5) < 4) {
        other = 0xff;
        const d = niche ? 4 : g.s8(0x1a2b + g.u16(0xfbcc) * 4 + (g.s8(r + 5) & 3));
        const j = (c * 5 + d) * 2;
        let x = sx(g.u16(S.altX + j * 2) + 0x58);
        let y: number;
        const col = niche ? 0 : d;
        if (niche) {
          x = g.s16(0x19e5 + 2 * c);
          y = g.s16(0x6fa8 + 2 * depth(c));
        } else y = sx(g.u16(S.altX + 2 + j * 2) + 0x7c);
        const view = g.s8(0x6f98 + depth(c) * 4 + col);
        if (wf & 8 && col < 2 && view !== 0) {
          other = g.u8(0x6f86 + c);
          if (other !== 0xff) clip((other << 24) >> 24);
          y -= 4;
        }
        if (view >= 0) {
          const ptr = far(g, S.itemShapes + 16 * g.s8(0x181f + g.s8(r + 3)) + 4 * view);
          const hd = headers(ptr);
          x -= ((hd.w << 3) << 16 >> 16) >> 1;
          x += g.s16(0x6fae + 2 * (item & 7)) << 1;
          y -= hd.h;
          y += g.s16(0x6fae + 2 * ((item >> 1) & 7));
          shape(ptr, x, y);
        }
      }
      item = g.u16(r + 8);
      if (other !== 0xff) clip(c);
      if (item === first) break;
    }
  };

  /** 679a:19c4: the things in flight over the cell, one to a quarter (the last record wins), back quarters first */
  const flying = (c: number) => {
    const block = g.u16(S.blockNums + 2 * c), w = wallOf(c, side), dir = g.u16(0xfbcc);
    if (g.u8(0x1879 + w) && !(g.s8(0x194b + w) & 0x80)) return;
    const slots: (number | undefined)[] = [];
    for (let i = 0; i < 10; i++) {
      const o = S.flying + 0x12 * i;
      if (g.u8(o) && g.u16(o + 4) === block) slots[g.s8(S.flyQuarter + dir * 5 + (g.s8(o + 6) & 3))] = o;
    }
    for (let k = 0; k < 5; k++) {
      const o = slots[k];
      if (o === undefined) continue;
      const col = g.s8(0x1a2b + 4 * dir + (g.s8(o + 6) & 3));
      let x = g.u8(S.flyX + c * 4 + col), y = g.s8(S.flyY + depth(c) * 4 + col);
      const view = g.s8(S.flyView + c * 4 + col);
      if (view < 0) continue;
      const turned = g.s8(S.flyMirror + g.s8(o + 7) * 4 + g.s8(o + 6));
      let ptr: number, mirror: boolean;
      if (g.u8(o) === 1) {                                        // an item
        const item = (0x8dd0 + 14 * g.u16(o + 8)) & 0xffff, kind = g.s8(0x181f + g.s8(item + 3)), way = g.s8(o + 7);
        const r = way === dir ? 0 : way === (dir ^ 2) ? 1 : -1;
        const along = r === -1 ? 0xff : g.u8(S.flySide + r * 45 + kind);
        if (along !== 0xff) { ptr = far(g, S.flyShapes + 16 * ((along << 24) >> 24) + 4 * view); mirror = !!turned; }
        else { ptr = far(g, S.itemShapes + 16 * kind + 4 * view); mirror = way === ((dir + 1) & 3); }
        if (headers(ptr).w === g.s8(S.flyWide + view)) x += g.s8(S.flyNudge + view);
      } else {                                                    // a spell's missile
        ptr = far(g, S.flyShapes + 16 * g.s8(o + 0xa) + 4 * view);
        mirror = !!turned;
        if (g.u8(o + 0xc) & 0x40) {                               // bursts: in the middle of the cell
          const hd = headers(ptr);
          x = sx(g.u16(S.altX + (c * 5 + 4) * 4) + 0x58) - (sx((hd.w << 3) & 0xffff) >> 1);
          y = 0x2c - (hd.h >> 1);
        }
      }
      shape(ptr, x, y, mirror);
    }
  };

  /** 679a:1411 */
  const door = (c: number) => {
    const d = depth(c);
    const wall = wallOf(c, side);
    const idx = sx(g.s8(S.doorType + wall) + 2 - d);
    const leaf = far(g, S.doorShapes + 4 * idx + 0), leaf2 = far(g, S.doorShapes + 4 * idx + 12);
    const x0 = g.s16(S.altX + (c * 5 + 4) * 4);
    let cx = sx(x0 + 0x58);
    const level = g.u16(0xfbc8);
    if (level < 7 || level > 9) doorClip(c);
    const byte = g.s8(blockOf(c) + side);
    const sunk = (table: number, rest: number, restDepth = d) =>
      byte < 30 ? sx((wall - g.s8(S.doorBase + wall)) * g.s8(table + d)) : g.s8(rest + restDepth);
    const half = (p: number) => sx(headers(p).w << 3) >> 1;
    const button = (dx: number) => {
      if (g.s8(0x18bf + wall) !== -1) return;
      const b = S.buttons + 6 * idx;
      shape(far(g, b), x0 + g.u8(b + 4) - dx, g.u8(b + 5));
    };
    if (level === 1 || level === 2 || level === 3 || level === 12) {
      const y = g.s8((level === 12 ? 0x7102 : 0x70f0) + d) - headers(leaf).h - sunk(0x718e, 0x7192);
      shape(leaf, cx - half(leaf), y);
      button(0);
    } else if (level >= 4 && level <= 6) {
      const y = g.s8(0x70f4 + d) - headers(leaf).h;
      let a = g.s16(0x7106 + 4 * c) >> 3, b = g.s16(0x7108 + 4 * c) >> 3;
      if (range[0] > a) a = range[0];
      if (range[1] < b) b = range[1];
      ops.push({ op: 'clip', x: a, y: sx(g.u16(0xf1)), w: sx(b - a), h: sx(g.u16(0xf5)) });
      let t = sx(-sunk(0x7196, 0x719a));
      const width = headers(leaf).w << 3;
      t = sx(t - width);
      shape(leaf, cx + t, y);
      t = sx(t + width);
      shape(leaf, cx - t, y, true);
      button(t);
    } else if (level >= 7 && level <= 9) {
      let y = g.s8(0x70f8 + d);
      const dx = cx - half(leaf2);
      cx -= half(leaf);
      shape(leaf2, dx, y - headers(leaf2).h);
      doorClip(c);
      y = g.s8(0x70f8 + d) - sunk(0x718e, 0x7192);
      shape(leaf, cx, y);
      button(0);
    } else if (level === 10 || level === 11) {
      let v = sx(-sunk(0x719e, 0x71a2));
      cx -= half(leaf);
      shape(leaf, cx, g.s8(0x70fc + d) + v);
      v = (v >> 2) + (v >> 3);
      shape(leaf2, cx, g.s8(0x70ff + d) - v);
      button(0);
    }
    setClip(range[0], 0, range[1], 15);
  };

  /** 679a:0d1b: up to five monsters of the cell, back ones first; further ones are the near picture shrunk */
  const monsters = (c: number) => {
    const scale = g.s8(0x6fbe + depth(c)), dir = g.u16(0xfbcc);
    const block = (g.u16(0xfbca) + g.s8(S.cellOfs + dir * 18 + c)) & 0x3ff;
    const slots: (number | undefined)[] = [];
    for (let i = 0; i < 30; i++) {
      const m = S.monsters + 0x1c * i;
      if (g.u16(m + 2) === block) slots[g.s8(0x7001 + dir * 5 + g.s8(m + 4))] = m;
    }
    for (let k = 0; k < 5; k++) {
      const m = slots[k];
      if (m === undefined) continue;
      const type = S.types + S.typeSize * g.s8(m);
      const facing = (g.s8(m + 6) << 4) + dir * 4 + g.s8(m + 5);
      let pose = g.s8((g.u8(type + 0xe) & 2 ? 0x6fc1 : 0x6fe1) + facing);
      if (scale === 0) {
        if (g.u8(m + 0xa) === 0xfe) pose = 5;
        else if (g.u8(m + 0xa) === 0xff) pose = 6;
      }
      const which = Math.abs(pose);
      const ptr = far(g, S.monsterShapes + 4 * (which + (g.u8(m + 7) ? 18 : 0)));
      const times = Math.max(0, scale);
      const sub = g.u8(m + 4) === 4 ? 4 : g.s8(0x1a2b + dir * 4 + g.s8(m + 4));
      const j = (c * 5 + sub) * 2;
      let x = sx(g.u16(S.altX + 2 * j) + 0x58);
      let y = sx(g.u16(S.altX + 2 + 2 * j) + 0x7f);
      if (g.u8(type + 0x15) === 1 && (which === 1 || which > 3)) y += g.s8(0x7015 + scale);
      const hd = headers(ptr, times);
      x -= ((hd.w << 3) << 16 >> 16) >> 1;
      y -= hd.h;
      x += g.u8(m + 0x17) >> 4;
      y += g.u8(m + 0x17) & 0xf;
      shape(ptr, x, y, pose < 0, times, !!(g.u8(m + 0x16) & 2));
    }
  };

  for (let i = 0; i < 18; i++) {
    const c = g.s8(S.order + i);
    clip(c);
    if (range[1] < range[0]) continue;
    decorations(c);
    const wall = wallOf(c, side);
    const head = g.u16(blockOf(c) + 5);
    if (head) items(c, head);
    if (c < 15 && g.u8(0x194b + wall) & 8) door(c);
    if (c < 15 && g.u8(blockOf(c) + 4) & 7) monsters(c);
    flying(c);
  }
  return ops;
}

/**
 * What `START.EXE` (EOB2) draws over the walls of the view (decorations, door leaves and buttons, the wall of force)
 * and its compass, ported from overlay unit at 0x60000: main loop 0x61E44, column clip 0x6009C, decorations 0x612E4,
 * floor and niche items 0x60B50, things in flight 0x618DF,
 * doors 0x6166A with the doorway clip 0x602A2, monsters 0x60E2A, wall of force 0x61D2A, compass 0x61F7A. Every table is read from the
 * data segment. Compared with the program's draw calls under Unicorn (`rules_oracle/scene.py`). The teleporter's sparkle is
 * not ported.
 *
 * Coordinates are view pixels (176 x 120); the compass is in screen pixels.
 */
import { shrunk } from '../eotb/remake/play.ts';
import type { DrawOp } from '../eotb/scene.ts';
import { M, T } from './monsters.ts';
import { B, type Game2 } from './remake/rules.ts';

export type { DrawOp };
/** a monster's picture may be drawn flashed (`hit`), in stone, or with the colour table of its variant (`pal`, the
 * offset in the table at DS:9318) */
export type MonsterOp = DrawOp & { tint?: 'hit' | 'stone'; pal?: number };
export interface ShapeHeader { h: number; w: number }
export type Headers = (ptr: number) => ShapeHeader;

export const V = {
  cellOfs: 0x22c4, frontSide: 0x22b8, side: 0x9444, blockNums: 0x9446, order: 0x711, sidePtrs: 0x50b, shapeSel: 0x59b,
  cellX: 0x5bf, altX: 0x23ec, aheadX: 0x2500, clipFront: 0x92, clipSide: 0x1d6, parity: 0xe54c, depth: 0x2330,
  decor: 0xd1cc, decorSize: 52, decorShapes: 0xdf50,
  doorType: 0x620, doorBase: 0x5eb, doorKind: 0x9366, noButton: 0xee34, doorShapes: 0xef06, buttons: 0x931e,
  doorY: 0x5e3, splitY: 0x5e7, sunk: 0x655, sunkSplit: 0x65d, sunkExtra: 0x661, doorRowTop: 0x45e, doorRowEnd: 0x462,
  /** window 5, the one the view is drawn in: column, row, columns, rows */
  window: 0x1cfc + 5 * 16,
  monsterScale: 0x4ae, frames: 0x4d1, framesAlt: 0x4b1, monsterSlot: 0x4f1, lift: 0x505, liftOff: 0x508,
  monsterShapes: 0xa2d0, parts: 0x936c, viewParty: 0x6ddc,
  forceKind: 0x6fd, forceAcross: 0x700, forceTop: 0x703, forceShape: 0x706, forceX: 0x6d9, forceFrame: 0x6d7e, forceShapes: 0xcc40,
  /** which button record a click on a door wall is tested against */
  hitButton: 0x5a55,
  compass: 0x92a8, compassX: 0x723, compassY: 0x729,
  items: 0x71ca, itemSize: 14, iconSize: 0x2590, itemShapes: 0xde20,
  flying: 0xcc5c, flyOrder: 0x6af, flyShrink: 0x667, flyShapes: 0xe404, flyWay: 0x2601, flyMirror: 0x6c3,
  floorPlace: 0x2352, floorXY: 0x23ec, nicheX: 0x230c, nicheY: 0x488, itemScale: 0x478, itemDoorClip: 0x466, scatter: 0x48e,
} as const;

const sx = (v: number) => (v << 16) >> 16;

/** 0x60000: the 18 visible blocks and the side of them that faces the viewer */
export function setupView(g: Game2, block: number, dir: number): void {
  g.w8(V.side, g.u8(V.frontSide + dir));
  g.w16(V.parity, ((block >> 5) + (block & 0x1f) + dir) & 1);
  for (let c = 0; c < 18; c++) g.w16(V.blockNums + 2 * c, (block + g.s8(V.cellOfs + dir * 18 + c)) & 0x3ff);
}

export function drawObjects(g: Game2, headers: Headers): DrawOp[] {
  const ops: DrawOp[] = [];
  const side = g.s8(V.side);
  const blockOf = (c: number) => g.block(g.u16(V.blockNums + 2 * c));
  const wallOf = (c: number, s: number) => g.s8(blockOf(c) + s);
  const shape = (ptr: number, x: number, y: number, mirror = false, scale = 0) =>
    ops.push({ op: 'shape', ptr, x: sx(x), y: sx(y), mirror, ...(scale ? { scale } : {}) });
  const cache = new Map<number, [number, number]>();
  /** the rows of a cell seen through a doorway that is not wide open */
  const rows = new Map<number, [number, number]>();
  const range: [number, number] = [0, 22];

  /** 310c:0009 on window 5: the clip is that window */
  const window = (x: number, y: number, w: number, h: number) => {
    [x, y, w, h].forEach((v, i) => g.w16(V.window + 2 * i, v));
    ops.push({ op: 'clip', x: sx(x), y: sx(y), w: sx(w), h: sx(h) });
  };
  const columns = () => window(range[0], 0, range[1] - range[0], 120);

  /** 0x6009C: the columns (of 22) of cell `c` that the walls in front leave visible */
  const clip = (c: number) => {
    let x1 = 0, x2 = 22;
    const have = cache.get(c);
    if (have) [x1, x2] = have;
    else {
      let y1 = 0, y2 = 120;
      const through = () => { const a = g.s8(V.depth + c), i = a === 3 ? a : a + 1; y1 = g.s8(V.doorRowTop + i); y2 = g.s8(V.doorRowEnd + i); };
      for (let k = 0; k < 18; k++) {
        const w = wallOf(k, side), j = c * 18 + k;
        if (!(g.u8(B.wallFlags + w) & 8)) {
          const d = g.s8(V.clipFront + j);
          if (!g.u8(B.wallVmp + w) || d === -40) continue;
          if (d === -41) { x1 = 22; x2 = 0; break; }
          if (d > 0 && x2 > d) x2 = d;
          if (d < 0 && -d > x1) x1 = -d;
        } else {
          const open = g.u8(B.wallFlags + w) & 0x10;
          if (g.s8(V.clipSide + 2 * j) > x1) { x1 = g.s8(V.clipSide + 2 * j); if (!open) through(); }
          if (g.s8(V.clipSide + 2 * j + 1) < x2) { x2 = g.s8(V.clipSide + 2 * j + 1); if (!open) through(); }
        }
        if (x2 < x1) break;
      }
      cache.set(c, [x1, x2]);
      rows.set(c, [y1, y2]);
    }
    range[0] = x1; range[1] = x2;
    columns();
  };

  /** 0x612E4: first what hangs on the side wall, then on the wall across */
  const decorations = (c: number) => {
    for (const role of [1, 0]) {
      const t = 2 * c + role;
      const p = g.u32(V.sidePtrs + 4 * t);
      if (!p) continue;
      let n = g.s8(B.wallShape + wallOf(c, g.s8(p & 0xffff)));
      for (let guard = 0; n > 0 && guard < 80; guard++) {
        const rec = V.decor + V.decorSize * (n - 1);
        const flags = role ? 0 : g.u8(rec + 11);
        let ix = g.s8(V.shapeSel + t);
        if (!role && (flags & 1 || (flags & 2 && g.u16(V.parity)))) ix = -ix;
        const k = (Math.abs(ix) - 1) & 0xff;
        const idx = g.u8(rec + k);
        if (idx !== 0xff) {
          const ptr = g.u32(V.decorShapes + 4 * idx);
          const px = g.s16(rec + 12 + 2 * k);
          const off = role ? 0 : flags & 4 ? g.s16(V.altX + (c * 5 + 4) * 4) : g.s16(V.cellX + 2 * c);
          const x = ix >= 0 ? px + off : 176 - px + off - (headers(ptr).w << 3);
          shape(ptr, x, g.s16(rec + 32 + 2 * k), ix < 0);
        }
        n = g.s8(rec + 10);
      }
    }
  };

  /** 0x60B50: the items on a block's floor and in its niche, in the order of its list from the one after the head */
  const items = (c: number, head: number) => {
    const wall = wallOf(c, side), flags = c === 0x10 ? 0x80 : g.u8(B.wallFlags + wall);
    if (g.u8(B.wallVmp + wall) && !(flags & 0x80)) return;
    const rec = (i: number) => V.items + V.itemSize * i;
    let item = g.u16(rec(head) + 8);
    const first = item;
    // the cell whose clip was borrowed; kept until the next item that is looked at. The program leaves it unset
    // until then, which can only matter for an item behind the block's middle that comes first
    let other = 0xff;
    for (let guard = 0; guard < 600; guard++) {
      const r = rec(item), niche = g.u8(r + 5) === 8;
      if (niche || g.s8(r + 5) < 4) {
        other = 0xff;
        const a = g.s8(V.depth + c);
        let place = niche ? 4 : g.s8(V.floorPlace + g.u16(B.dir) * 4 + (g.s8(r + 5) & 3));
        const xy = V.floorXY + 4 * (c * 5 + place);
        let x = sx(g.u16(xy) + 0x58), y = sx(g.u16(xy + 2) + 0x7c);
        if (niche) { x = g.s16(V.nicheX + 2 * c); y = g.s16(V.nicheY + 2 * a); place = 0; }
        const dist = g.s8(V.itemScale + a * 4 + place);
        if (flags & 8 && place < 2 && dist !== 0) {
          other = g.u8(V.itemDoorClip + c);
          if (other !== 0xff) clip((other << 24) >> 24);
          y -= 4;
        }
        if (dist >= 0) {
          const ptr = g.u32(V.itemShapes + 4 * g.s8(V.iconSize + g.u8(r + 3)));
          // the video overlay's shrink to two thirds, `dist` times: the same sizes as the first game's
          const head = shrunk(headers(ptr), dist);
          x += g.s16(V.scatter + 2 * (item & 7)) * 2 - ((head.w * 8) >> 1);
          y -= head.h;
          if (!niche) y += g.s16(V.scatter + 2 * ((item >> 1) & 7));
          shape(ptr, x, y, false, dist);
        }
      }
      item = g.u16(r + 8);
      if (other !== 0xff) clip(c);
      if (item === first) break;
    }
  };

  /** 0x618DF: the things in flight over the cell's square, one to a quarter (the last record wins), farther first */
  const flying = (c: number) => {
    const wall = wallOf(c, side), dir = g.u16(B.dir), block = g.u16(V.blockNums + 2 * c);
    if (g.u8(B.wallVmp + wall) && !(g.u8(B.wallFlags + wall) & 0x80)) return;
    const slots: (number | undefined)[] = [];
    for (let i = 0; i < 10; i++) {
      const o = V.flying + 0x12 * i;
      if (g.u8(o) && g.u16(o + 4) === block) slots[g.s8(V.flyOrder + dir * 5 + (g.s8(o + 6) & 3))] = o;
    }
    for (let k = 0; k < 5; k++) {
      const o = slots[k];
      if (o === undefined) continue;
      const pos = g.s8(o + 6) & 3, place = g.s8(V.floorPlace + dir * 4 + pos);
      const times = g.s8(V.flyShrink + c * 4 + place);
      if (times < 0) continue;
      const way = g.s8(o + 7);
      let x = sx(g.u16(V.floorXY + 4 * (c * 5 + place)) + 0x58), bottom = 0x27, ptr: number, mirror: boolean, middle = false;
      if (g.u8(o) === 1) {
        const item = (V.items + V.itemSize * g.u16(o + 8)) & 0xffff, size = g.s8(V.iconSize + g.s8(item + 3));
        const turn = way === dir ? 0 : way === (dir ^ 2) ? 1 : -1;
        if (turn !== -1 && g.s8(V.flyWay + size) !== -1) {       // seen from behind or head on
          ptr = g.u32(V.flyShapes + 4 * (g.s8(V.flyWay + size) + turn));
          mirror = !!g.s8(V.flyMirror + way * 4 + g.s8(o + 6));
        } else {
          ptr = g.u32(V.itemShapes + 4 * size);
          mirror = way === ((dir + 1) & 3);
        }
      } else {                                                   // a spell's missile
        ptr = g.u32(V.flyShapes + 4 * g.s8(o + 0xa));
        mirror = !!g.s8(V.flyMirror + way * 4 + g.s8(o + 6));
        if (g.u8(o + 0xc) & 0x40) { x = sx(g.u16(V.floorXY + 4 * (c * 5 + 4)) + 0x58); bottom = 0x2c; middle = true; }
      }
      const head = shrunk(headers(ptr), times);
      x -= (((head.w << 24) >> 24) * 8) >> 1;
      const h = (head.h << 24) >> 24;
      shape(ptr, x, bottom - (middle ? h >> 1 : h), mirror, times);
    }
  };

  /** 0x6166A */
  const door = (c: number) => {
    const wall = wallOf(c, side), type = g.s8(V.doorType + wall), d = g.s8(V.depth + c);
    const idx = sx(type * 3 + 2 - d);
    const x0 = g.s16(V.altX + (c * 5 + 4) * 4);
    const cx = sx(x0 + 0x58);
    // 0x602A2: the doorway's rows, within the columns the window has
    const y1 = g.s8(V.doorRowTop + d), y2 = g.s8(V.doorRowEnd + d);
    window(g.u16(V.window), y1, g.u16(V.window + 4), y2 - y1);
    const leaf = g.u32(V.doorShapes + 4 * idx), second = g.u32(V.doorShapes + 4 * idx + 12);
    const kind = g.u16(V.doorKind + 2 * type);
    const risen = sx((wall - g.s8(V.doorBase + wall)) * g.s8((kind === 2 ? V.sunkSplit : V.sunk) + d));
    if (kind === 0 || kind === 1) {
      let y = g.s8(V.doorY + d) - headers(leaf).h;
      const x = cx - ((headers(leaf).w << 3) >> 1);
      let ptr = leaf;
      if (kind === 1) { shape(leaf, x, y); ptr = second; }
      y -= risen;
      if (g.u8(B.wallSpecial + wall) === 5) y -= g.s8(V.sunkExtra + idx);
      shape(ptr, x, y);
    } else if (kind === 2) {
      const x = cx - ((headers(leaf).w << 3) >> 1);
      shape(leaf, x, g.s8(V.splitY + d) - risen);
      shape(second, x, g.s8(V.doorY + d) - headers(second).h + sx((risen >> 1) - 1));
    }
    if (g.s8(B.wallShape + wall) === -1 && !g.u16(V.noButton + 2 * type)) {
      const b = V.buttons + 6 * idx;
      shape(g.u32(b), x0 + g.u8(b + 4), g.u8(b + 5));
    }
    columns();
  };

  /** 0x60E2A: the monsters standing on the cell's square, the farther places first */
  const monsters = (c: number) => {
    const a = g.s8(V.depth + c), dist = g.s8(V.monsterScale + a), block = g.u16(V.blockNums + 2 * c);
    if (!block) return;
    const dir = g.u16(B.dir);
    const slots: (number | undefined)[] = [];
    for (let i = 0; i < M.count; i++) {
      const m = M.base + M.size * i;
      if (g.u16(m + 2) === block) slots[g.s8(V.monsterSlot + dir * 5 + g.s8(m + 4))] = m;
    }
    const draw = (ptr: number, x: number, y: number, mirror: boolean, flags: number, pal: number) => {
      const tint = flags & 2 ? 'hit' : flags & 0x20 ? 'stone' : undefined;
      const op: MonsterOp = { op: 'shape', ptr, x: sx(x), y: sx(y), mirror, ...(dist ? { scale: dist } : {}), ...(tint ? { tint } : {}) };
      if (!tint && pal !== -1) op.pal = pal;
      ops.push(op);
    };
    for (let k = 0; k < 5; k++) {
      const m = slots[k];
      if (m === undefined) continue;
      const t = T.base + T.size * g.s8(m), kind = g.u16(t + 0x12);
      if (kind & 0x100 && !(g.u16(V.viewParty) & 0x220) && !(g.u8(m + 0x16) & 2)) continue;    // not to be seen
      let f = g.s8((kind & 2 ? V.framesAlt : V.frames) + g.s8(m + 6) * 16 + dir * 4 + g.s8(m + 5));
      if (!dist && g.s8(m + 0xa) < 0) f = g.s8(m + 0xa) + 7;              // the two pictures of an attack
      const n = Math.abs(f), set = g.u8(m + 7) ? 18 : 0, variant = g.s8(m + 0x1a);
      const pal = variant ? (((set ? n + 5 : n - 1) << 5) + ((variant - 1) << 4)) & 0xffff : -1;
      const ptr = g.u32(V.monsterShapes + 4 * (set + n - 1));
      const place = g.s8(m + 4) === 4 ? 4 : g.s8(V.floorPlace + dir * 4 + g.s8(m + 4));
      const at = V.floorXY + 4 * (c * 5 + place);
      let x = g.s16(at) + 0x58, y = g.s16(at + 2) + 0x7f;
      if (g.u8(t + 0x1e) === 1) {
        if (n === 1 || n > 3) {
          y += g.s16(V.floorXY + 4 * c * 5 + 2) - g.s16(at + 2) + g.s8((place === 4 ? V.lift : V.liftOff) + dist);
        } else x += g.s16(V.floorXY + 4 * (c * 5 + 4)) - g.s16(at);
      }
      const head = shrunk(headers(ptr), dist), width = ((head.w << 24) >> 24) * 8;
      const shift = g.s8(m + 0x17);
      x += -(width >> 1) + ((shift & 0xf0) >> 4);
      y += -((head.h << 24) >> 24) + (shift & 0xf);
      const flags = g.u8(m + 0x16);
      draw(ptr, x, y, f < 0, flags, pal);
      // up to three things worn or carried, drawn over it
      for (let o = 0; o < 3; o++) {
        const part = g.s8(t + 0x2b + o);
        if (!part) continue;
        const e = V.parts + 6 * (set + (part - 1) * 6 + n - 1), p = g.u32(e);
        if (!p) continue;
        let dx = g.s8(e + 4), dy = g.s8(e + 5);
        for (let i = 0; i < dist; i++) { dx = Math.trunc((dx * 2) / 3); dy = Math.trunc((dy * 2) / 3); }
        const over = shrunk(headers(p), dist);
        draw(p, f >= 0 ? x + dx : x + width - dx - over.w * 8, y + dy, f < 0, flags, -1);
      }
    }
  };

  /** 0x61D2A: wall 0x4A, a grid of pictures that swaps with its neighbour frame */
  const force = (c: number) => {
    const a = g.s8(V.depth + c), rows = g.s8(V.forceKind + a), across = g.s8(V.forceAcross + a);
    let y = g.s8(V.forceTop + a), idx = g.s8(V.forceShape + a) + g.u16(V.forceFrame);
    const head = headers(g.u32(V.forceShapes + 4 * idx));
    for (let row = 0; row < rows; row++) {
      let x = g.s16(V.forceX + 2 * c);
      for (let k = 0; k < across; k++) { shape(g.u32(V.forceShapes + 4 * idx), x, y); x += head.w << 3; }
      y += head.h;
      idx ^= 1;
    }
  };

  for (let i = 0; i < 18; i++) {
    const c = g.s8(V.order + i);
    clip(c);
    if (range[1] < range[0]) continue;
    decorations(c);
    const head = g.u16(blockOf(c) + 6);
    if (head) items(c, head);
    const wall = wallOf(c, side);
    if (c < 15 && g.u8(B.wallFlags + wall) & 8) door(c);
    if (c < 15 && g.u16(blockOf(c) + 4) & 7) {
      const [y1, y2] = rows.get(c)!;
      window(g.u16(V.window), y1, g.u16(V.window + 4), y2 - y1);
      monsters(c);
      const [x1, x2] = cache.get(c)!;
      window(x1, 0, x2 - x1, 120);
    }
    if (c < 15 && wall === 0x4a) force(c);
    flying(c);
  }
  return ops;
}

/**
 * The colours of a monster's variant (0x6A0A0, from the code): the picture page's column 302 + 3 x picture, rows 184
 * to 199, names the colours to change, the next two columns what they become for the first and second variant.
 * Returns the page with the picture at `src` so changed.
 */
export function recolour(page: Uint8Array, src: { x: number; y: number; w: number; h: number }, pal: number): Uint8Array {
  const x = 302 + 3 * ((pal >> 5) % 6), variant = ((pal >> 4) & 1) + 1;
  const to = new Map<number, number>();
  for (let row = 184; row < 200; row++) if (page[row * 320 + x]) to.set(page[row * 320 + x]!, page[row * 320 + x + variant]!);
  const out = page.slice();
  for (let y = src.y; y < src.y + src.h; y++) for (let i = src.x; i < src.x + src.w; i++) out[y * 320 + i] = to.get(page[y * 320 + i]!) ?? page[y * 320 + i]!;
  return out;
}

/** 0x61F7A: the three pieces of the compass for the facing, in screen pixels */
export function drawCompass(g: Game2): { ptr: number; x: number; y: number }[] {
  const dir = g.u16(B.dir);
  return [0, 1, 2].map(i => ({ ptr: g.u32(V.compass + 4 * (dir + 4 * i)), x: g.s16(V.compassX + 2 * i), y: g.s16(V.compassY + 2 * i) }));
}

/** corners, both edges inside (3269:0213) */
export type Rect = [x1: number, y1: number, x2: number, y2: number];
export const inside = (r: Rect, x: number, y: number) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];

/** 0x24FC8: where a click must be to touch the decoration chain that starts with record `first` (1-based) */
export function decorationRects(g: Game2, first: number, headers: Headers): Rect[] {
  const out: Rect[] = [];
  let n = first;
  for (let guard = 0; n > 0 && guard < 80; guard++) {
    const rec = V.decor + V.decorSize * (n - 1), head = headers(g.u32(V.decorShapes + 4 * g.u8(rec + 1)));
    const w = head.w * 8 + 6, h = head.h + 6, y = g.s16(rec + 0x22) - 3;
    let x = g.s16(rec + 0xe) - 3;
    if (g.u8(rec + 0xb) & 1) x = 176 - x - w;
    out.push([x, y, sx(x + w), sx(y + h)]);
    n = g.s8(rec + 0xa);
  }
  return out;
}

/** 0x25568: the button of a door straight ahead (`wall` as the party sees it) */
export function buttonRect(g: Game2, wall: number, headers: Headers): Rect {
  const b = V.buttons + 6 * g.s8(V.hitButton + wall), head = headers(g.u32(b));
  const x = sx(g.u8(b + 4) + g.u16(V.aheadX) - 4), y = g.u8(b + 5) - 4;
  return [x, y, sx(x + head.w * 8 + 8), y + head.h + 8];
}
/** 0x258CD: the middle of a doorway without a button */
export const DOORWAY: Rect = [40, 16, 136, 88];

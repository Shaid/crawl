/**
 * Gateway to the Savage Frontier (Amiga): the 3D dungeon view.
 *
 * Port of the map queries (image 0x43BB0..0x442FA), the view composer
 * (0x442FA), its slice drawer (0x440A4), the backdrop (0x43EC6) and the tile
 * number lookup (0x40BEE). The draw list is checked against the game's own
 * routines under Unicorn (oracle/view.py, vectors/view.json.gz). Screen
 * coordinates are the game's: an 8-pixel cell grid; the view is the 11x11
 * cells from cell (2, 2). Evidence:
 * docs/gatewaytothesavagefrontier/amiga/data-structure.md, section 9.
 */

/** facing: 0 north, 2 east, 4 south, 6 west */
export type Facing = 0 | 2 | 4 | 6;

export const STEP: Readonly<Record<Facing, readonly [number, number]>> = {
  0: [0, -1], 2: [1, 0], 4: [0, 1], 6: [-1, 0],
};

/** a 16x16 GEO map: four planes of 256 bytes (walls N/E, walls S/W, square byte, doors) */
export interface ViewMap {
  planes: Uint8Array;
  /** script block number; 0 and 10 do not wrap at the edges */
  level: number;
}

export const inMap = (x: number, y: number) => x >= 0 && x <= 15 && y >= 0 && y <= 15;

/** the game's treatment of a square outside the map: nothing on levels 0 and 10, else the other side */
function cell(map: ViewMap, x: number, y: number): number | null {
  if (!inMap(x, y) && (map.level === 0 || map.level === 10)) return null;
  const wrap = (v: number) => (v > 15 ? 0 : v < 0 ? 15 : v);
  return wrap(y) * 16 + wrap(x);
}

/** wall type 0..15 on the given side of a square */
export function wallAt(map: ViewMap, x: number, y: number, facing: Facing): number {
  const at = cell(map, x, y);
  if (at === null) return 0;
  const byte = map.planes[(facing < 4 ? 0 : 0x100) + at];
  return facing === 0 || facing === 4 ? byte >> 4 : byte & 0xf;
}

/** the third plane's byte of a square (above 0x7F: under a roof) */
export function squareAt(map: ViewMap, x: number, y: number): number {
  if (!inMap(x, y) && map.level === 0) return 0;
  const clamp = (v: number) => (v > 15 ? 0 : v < 0 ? 15 : v);
  return map.planes[0x200 + clamp(y) * 16 + clamp(x)];
}

/**
 * The two door bits of a side: 0 closed by a wall or nothing there, the values
 * are those of the fourth plane. A side without a wall reads 1.
 */
export function doorAt(map: ViewMap, x: number, y: number, facing: Facing, dungeon = true): number {
  if (!inMap(x, y) && map.level === 0) return 0;
  const clamp = (v: number) => (v > 15 ? 0 : v < 0 ? 15 : v);
  const cx = clamp(x);
  const cy = clamp(y);
  if (wallAt(map, cx, cy, facing) === 0 && dungeon) return 1;
  return (map.planes[0x300 + cy * 16 + cx] >> facing) & 3;
}

/** offset into a 156-byte wall definition, width, height, and the screen column and row of the ten views */
export const VIEWS = [
  [0, 1, 2, 5, 4], [2, 1, 4, 4, 3], [6, 1, 4, 6, 3], [10, 3, 4, 4, 3], [22, 2, 8, 2, 1],
  [38, 2, 8, 7, 1], [54, 7, 8, 2, 1], [110, 2, 11, 0, 0], [132, 2, 11, 9, 0], [154, 1, 2, 5, 4],
] as const;

export type DrawOp =
  | { kind: 'fill'; x: number; y: number; width: number; height: number; colour: number }
  /** `cellX`, `cellY` on the screen grid; `tile` is the game's tile number */
  | { kind: 'tile'; cellX: number; cellY: number; tile: number }
  /** image `index` of Sky.tlb at a screen cell */
  | { kind: 'sky'; cellX: number; cellY: number; index: number };

export interface ViewScene {
  map: ViewMap;
  x: number;
  y: number;
  facing: Facing;
  /** wall definitions of the three slots, 780 bytes each */
  walls: Uint8Array;
  /** per slot 1..3: the set is a large one with its own tile numbering */
  large: readonly boolean[];
  /** palette index of the sky (9: daylight out of doors) and of the floor */
  sky: number;
  floor: number;
  /** the line between them (0 in the shipped program) */
  horizon?: number;
  /** hour of the day, for the sun and moon */
  hour: number;
}

/** which tile bank (0 universal, 1..3 the wall sets, 4 the sky tiles) and which tile in it */
export function tileRef(tile: number): { bank: number; index: number } | null {
  const ranges: readonly [last: number, bank: number, first: number][] = [
    [0x2d, 0, 0x01], [0x73, 1, 0x2e], [0xb9, 2, 0x74], [0xff, 3, 0xba], [0x127, 4, 0x100],
    [0x155, 0, 0x129], [0x227, 1, 0x156], [0x255, 0, 0x229], [0x327, 2, 0x256], [0x355, 0, 0x329],
    [0x427, 3, 0x356],
  ];
  // the game keeps the index in a byte: a large set with code 0 would wrap to 255
  for (const [last, bank, first] of ranges) if (tile <= last) return { bank, index: (tile - first) & 0xff };
  return null;
}

export interface WallSlots {
  /** wall definitions of the three slots, 780 bytes each */
  walls: Uint8Array;
  large: boolean[];
}

export const newWallSlots = (): WallSlots => ({ walls: new Uint8Array(3 * 780), large: [false, false, false] });

/**
 * Put wall set `set` (its block of 780-byte parts from WallDef.glb) into slot
 * 1..3, as 0x44AE8 does. Returns the tile blocks of Walls.tlb to load: block
 * id and bank. Outdoors (word 0x4BE6 = 0) sets 19..29 stand for sets 31
 * higher.
 */
export function loadWallSet(
  slots: WallSlots, set: number, slot: number, block: (set: number) => Uint8Array, dungeon = true,
): [block: number, bank: number][] {
  if (slot < 1 || slot > 3) return [];
  if (!dungeon) return [[set > 0x12 && set < 0x1e ? set + 0x1f : set, slot]];
  const data = block(set);
  const parts = Math.ceil(data.length / 780);
  slots.walls.set(data.subarray(0, (4 - slot) * 780), (slot - 1) * 780);
  const loads: [number, number][] = [];
  for (let part = 1; part <= parts; part++) {
    const bank = slot + part - 1;
    if (bank < 1 || bank > 3) continue;
    loads.push([parts > 1 ? (set * 10 + part) & 0xff : set, bank]); // a byte in the game
    slots.large[bank - 1] = set === 15 || set >= 30;
    if (slots.large[bank - 1]) continue;
    // codes from 45 on count in the slot's own tiles (45 itself is the last universal one)
    const from = (slot - 1 + part - 1) * 780;
    for (let i = from; i < from + 780; i++) if (slots.walls[i] >= 45) slots.walls[i] += 70 * (slot - 1); // by the slot asked for, for every part
  }
  return loads;
}

/** draw one view of a wall type with its top left at view cell (col, row) */
function slice(rules: ViewRules, scene: ViewScene, out: DrawOp[], col: number, row: number, type: number, view: number): void {
  const slot = Math.floor((type - 1) / 5) + 1;
  const [offset, width, height] = VIEWS[view];
  const base = scene.large[slot - 1] ? (slot << 8) + 0x28 : 0;
  let at = (type - 1) * 156 + offset;
  for (let r = row; r < row + height; r++) {
    for (let c = col; c < col + width; c++, at++) {
      if (r < 0 || r > 10 || c < 0 || c > 10) continue;
      const code = scene.walls[at];
      if (code) out.push({ kind: 'tile', cellX: c + 2, cellY: r + 2, tile: rules.tile(code, slot, base) });
    }
  }
}

function backdrop(scene: ViewScene, out: DrawOp[]): void {
  out.push({ kind: 'fill', x: 16, y: 16, width: 88, height: 44, colour: scene.sky });
  out.push({ kind: 'fill', x: 16, y: 60, width: 88, height: 2, colour: scene.horizon ?? 0 });
  out.push({ kind: 'fill', x: 16, y: 62, width: 88, height: 42, colour: scene.floor });
  if (squareAt(scene.map, scene.x, scene.y) < 0x80 && scene.sky === 9) {
    const h = scene.hour;
    const body = (cellX: number, cellY: number) => out.push({ kind: 'sky', cellX, cellY, index: 1 });
    if (h >= 1 && h <= 5) {
      if (scene.facing === 2) body(9, 7 - h);
      else if (scene.facing === 4 && h > 2) body(h - 1, 7 - h);
    } else if (h >= 13 && h <= 18) {
      if (scene.facing === 6) body(2, h - 11);
      else if (scene.facing === 4 && h < 16) body(h - 6, h - 11);
    }
    if (scene.facing === 0) out.push({ kind: 'sky', cellX: 2, cellY: 2, index: 0 });
  }
  out.push({ kind: 'sky', cellX: 2, cellY: 7, index: 2 });
}

/**
 * Where a title's composer differs from this one (Treasures of the Savage
 * Frontier: tools/treasureofthesavagefrontier/view.ts). The walk over the
 * squares is shared.
 */
export interface ViewRules {
  wallAt(map: ViewMap, x: number, y: number, facing: Facing): number;
  /** the number a drawn tile goes by, from its code, the wall set slot (1..3) and Gateway's offset for large sets */
  tile(code: number, slot: number, base: number): number;
  backdrop(scene: ViewScene, out: DrawOp[]): void;
  /** along the far row, a square outside the map with no side wall forgets the front before it */
  forgetsOutside: boolean;
}

export const VIEW_RULES: ViewRules = { wallAt, tile: (code, _slot, base) => code + base, backdrop, forgetsOutside: true };

/** the whole view, in the order the game paints it */
export function composeView(scene: ViewScene, rules: ViewRules = VIEW_RULES): DrawOp[] {
  const out: DrawOp[] = [];
  rules.backdrop(scene, out);
  const { map, facing } = scene;
  const left = ((facing + 6) % 8) as Facing;
  const right = ((facing + 2) % 8) as Facing;
  const behind = ((facing + 4) % 8) as Facing;
  // the game's coordinates are signed words and are not wrapped while walking the view
  const wall = (x: number, y: number, f: Facing) => rules.wallAt(map, (x << 24) >> 24, (y << 24) >> 24, f);
  const inside = (x: number, y: number) => inMap((x << 24) >> 24, (y << 24) >> 24);
  let bx = scene.x + 2 * STEP[facing][0];
  let by = scene.y + 2 * STEP[facing][1];

  for (let depth = 2; depth >= 0; depth--) {
    if (depth === 2) {
      // fronts of the far row, outwards to each side, filling the gap between neighbours
      for (const [dir, sign] of [[left, -1], [right, 1]] as const) {
        let x = bx;
        let y = by;
        let offset = 0;
        let previous = 0;
        for (let n = 0; n < 4; n++) {
          const front = wall(x, y, facing);
          if (rules.forgetsOutside && !inside(x, y) && wall(x, y, sign === -1 ? right : left) === 0) previous = 0;
          if (front) {
            if (previous) slice(rules, scene, out, VIEWS[9][3] + offset - sign, VIEWS[9][4], previous, 9);
            previous = front;
            slice(rules, scene, out, VIEWS[0][3] + offset, VIEWS[0][4], front, 0);
          } else if (previous) {
            if (wall(x - STEP[dir][0], y - STEP[dir][1], dir)) {
              slice(rules, scene, out, VIEWS[9][3] + offset - sign, VIEWS[9][4], previous, 9);
            }
            previous = 0;
          }
          offset += 2 * sign;
          x += STEP[dir][0];
          y += STEP[dir][1];
        }
      }
      // their receding sides
      for (const [dir, sign, view] of [[left, -1, 1], [right, 1, 2]] as const) {
        let x = bx;
        let y = by;
        let offset = 0;
        for (let n = 0; n < 3; n++) {
          const side = wall(x, y, dir);
          if (side) slice(rules, scene, out, VIEWS[view][3] + offset + (n ? sign : 0), VIEWS[view][4], side, view);
          offset += 2 * sign;
          x += STEP[dir][0];
          y += STEP[dir][1];
        }
      }
    } else {
      const [near, front, leftView, rightView, spread, count] = depth === 1
        ? [2, 3, 4, 5, 3, 3] : [1, 6, 7, 8, 7, 2];
      for (const [from, dir, sign] of [[left, right, -1], [right, left, 1]] as const) {
        let x = bx + near * STEP[from][0];
        let y = by + near * STEP[from][1];
        let offset = sign * spread * (depth === 1 ? 2 : 1);
        const view = sign < 0 ? leftView : rightView;
        for (let n = 0; n < count; n++) {
          const ahead = wall(x, y, facing);
          if (ahead) slice(rules, scene, out, VIEWS[front][3] + offset, VIEWS[front][4], ahead, front);
          const side = wall(x, y, from);
          if (side) slice(rules, scene, out, VIEWS[view][3] + offset, VIEWS[view][4], side, view);
          offset -= sign * spread;
          x += STEP[dir][0];
          y += STEP[dir][1];
        }
      }
    }
    bx += STEP[behind][0];
    by += STEP[behind][1];
  }
  return out;
}

/** the view window on the game's screen */
export const WINDOW = { x: 16, y: 16, width: 88, height: 88 } as const;

export interface PaintSources {
  /** how a title names a tile (default: `tileRef`) */
  ref?: (tile: number) => { bank: number; index: number } | null;
  /** 64 colour indices of a tile in bank 0..4, 0xFF transparent */
  tile(bank: number, index: number): Uint8Array | undefined;
  /** image of Sky.tlb: drawn at (x - hotX, y - hotY) */
  sky(index: number): { width: number; height: number; x: number; y: number; pixels: Uint8Array } | undefined;
}

/**
 * Paint a draw list into the 88x88 view window (colour indices). The order and
 * places are the game's; clipping to the window is ours.
 */
export function paintView(ops: readonly DrawOp[], sources: PaintSources): Uint8Array {
  const { width, height } = WINDOW;
  const out = new Uint8Array(width * height);
  const put = (x: number, y: number, colour: number) => {
    if (colour !== 0xff && x >= 0 && x < width && y >= 0 && y < height) out[y * width + x] = colour;
  };
  const blit = (x0: number, y0: number, w: number, h: number, pixels: Uint8Array) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(x0 + x, y0 + y, pixels[y * w + x]);
  };
  for (const op of ops) {
    if (op.kind === 'fill') {
      for (let y = 0; y < op.height; y++) {
        for (let x = 0; x < op.width; x++) put(op.x - WINDOW.x + x, op.y - WINDOW.y + y, op.colour);
      }
    } else if (op.kind === 'tile') {
      const ref = (sources.ref ?? tileRef)(op.tile);
      const pixels = ref && sources.tile(ref.bank, ref.index);
      if (pixels) blit(op.cellX * 8 - WINDOW.x, op.cellY * 8 - WINDOW.y, 8, 8, pixels);
    } else {
      const image = sources.sky(op.index);
      if (image) blit(op.cellX * 8 - image.x - WINDOW.x, op.cellY * 8 - image.y - WINDOW.y, image.width, image.height, image.pixels);
    }
  }
  return out;
}

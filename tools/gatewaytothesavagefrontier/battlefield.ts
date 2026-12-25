/**
 * Gateway to the Savage Frontier (Amiga): the battlefield of a fight in a
 * dungeon. Ports of the game's routines, checked against them under Unicorn
 * (oracle/battlefield.py, `__tests__/battlefield.test.ts`): the 50 x 25 ground
 * 0x14BC2 (walls 0x1468A, floor and wall pieces 0x14700 / 0x147A4 / 0x14830 /
 * 0x14A02, rubble 0x143E0), the members' start 0x153CC, the placing 0x15AE8
 * (0x15614, 0x154D4) and the occupancy map 0x41D6E. Outdoors the ground is
 * the wilderness field 0x152E4 (0x14D1E, 0x14E22, 0x1515A).
 */
import { COMBAT_SIZE, C, dice, type Fighter } from './combat.ts';

export const FIELD = { width: 50, height: 25 };

/** the tables of the executable the routines read (never committed) */
export interface FieldTables {
  /** the eight steps and "none": x and y */
  dx: Int8Array;
  dy: Int8Array;
  /** 4 bytes a ground tile: cost, .., .., kind */
  tiles: Uint8Array;
  /** 8 bytes a size: up to four cells (x, y) a combatant covers; a negative x: none */
  cover: Int8Array;
  /** the 72 bytes from A4-0x6F68: facing order, try order, front, two start tables */
  place: Int8Array;
  /** 12 bytes a shape: the first and last column of each of 6 rows */
  shapes: Int8Array;
  /** the four neighbours of a square for rubble: x and y, entries 1..4 */
  nx: Int8Array;
  ny: Int8Array;
  /** one byte of features a terrain type */
  terrain: Uint8Array;
}

/** where the tables lie below A4 in the data hunk */
export const TABLE_PLACES = {
  dx: [0x6134, 9], dy: [0x612b, 9], tiles: [0x6046, 0x60 * 4], cover: [0x5e94, 64], place: [0x6f68, 0x34], shapes: [0x6f34, 72], nx: [0x6ef8, 5], ny: [0x6ef3, 5], terrain: [0x6eee, 40],
} as const;

export function readTables(data: Uint8Array): FieldTables {
  const out = {} as Record<string, Uint8Array | Int8Array>;
  for (const [name, [below, size]] of Object.entries(TABLE_PLACES)) {
    // a copy: the data may be a Buffer, whose slice shares memory
    const bytes = new Uint8Array(data.subarray(0x7ffe - below, 0x7ffe - below + size));
    out[name] = name === 'tiles' || name === 'terrain' ? bytes : new Int8Array(bytes.buffer);
  }
  return out as unknown as FieldTables;
}

export interface FieldEnv {
  tables: FieldTables;
  pick(n: number): number;
  /** the dungeon square's side: door bits (0 solid), wall type, and the square's third-plane byte */
  door(x: number, y: number, facing: number): number;
  wall(x: number, y: number, facing: number): number;
  square(x: number, y: number): number;
}

export interface Encounter {
  /** the party's square and the square the field is built around */
  partyX: number;
  partyY: number;
  centreX: number;
  centreY: number;
  /** 0, 2, 4, 6 */
  facing: number;
  /** squares to the other side (party word 0x7EC1) */
  distance: number;
  /** area word 0x4CF7 set: no rubble */
  noRubble: boolean;
  /** area word 0x4BE6: in a dungeon */
  dungeon: boolean;
  /** the low byte of area word 0x4CA1: the kind of country, outdoors */
  terrain?: number;
}

const s8 = (v: number) => (v << 24) >> 24;
const at = (x: number, y: number) => y * FIELD.width + x;
const inField = (x: number, y: number) => x >= 0 && x < FIELD.width && y >= 0 && y < FIELD.height;

/** 0x14618 / 0x1468A: 0 open, 1 solid, 3 a door, seen from both squares */
function side(env: FieldEnv, e: Encounter, x: number, y: number, facing: number): number {
  const one = (cx: number, cy: number, f: number) => {
    if (cx < 0 || cx > 15 || cy < 0 || cy > 15) return cy === e.partyY && (f === 2 || f === 6) ? 0 : 1;
    if (!env.door(cx, cy, f)) return 1;
    return env.wall(cx, cy, f) ? 3 : 0;
  };
  return one(x, y, facing) | one(s8(x + env.tables.dx[facing]), s8(y + env.tables.dy[facing]), (facing + 4) % 8);
}

/** 0x14BC2: the ground, row by row; a tile is kept as its number plus one, 0 is off the field */
export function buildField(env: FieldEnv, e: Encounter): Uint8Array {
  if (!e.dungeon) return wildField(env, e.terrain ?? 0);
  const map = new Uint8Array(FIELD.width * FIELD.height);
  for (let oy = -2; oy <= 2; oy++) {
    for (let ox = -6; ox <= 6; ox++) {
      const x = s8(e.centreX + ox), y = s8(e.centreY + oy);
      const w = side(env, e, x, y, 6), n = side(env, e, x, y, 0), east = side(env, e, x, y, 2), s = side(env, e, x, y, 4);
      const left = oy * 5 + ox * 6 + 0x15, top = oy * 5 + 10;
      const put = (a: number, b: number, tile: number) => {
        if (inField(left + a, top + b)) map[at(left + a, top + b)] = tile + 1;
      };
      /** by wall kind: open, solid, door */
      const by = (v: number, open: number, solid: number, door: number) => (v === 0 ? open : v === 1 ? solid : door);

      // the floor and the west wall
      for (let b = 2; b <= 4; b++) for (let a = 0; a <= 5; a++) put(a, b, 0x16);
      if (w === 1) {
        for (let b = 2; b <= 4; b++) {
          put(b - 1, b, 4);
          put(b, b, 3);
          put(b + 1, b, 0xd);
        }
      } else if (w === 3) {
        put(1, 2, 8);
        put(5, 4, 0);
      }
      // the north wall
      for (const a of [3, 4]) {
        put(a, 0, n === 1 ? 5 : 0x16);
        put(a, 1, n === 1 ? 0xa : 0x16);
      }
      // the north-west corner
      const openNw = !side(env, e, x, s8(y - 1), 6) && !side(env, e, s8(x - 1), y, 0);
      put(1, 0, n === 0 ? by(w, 0x16, openNw ? 0 : 0xd, 0xd) : w === 0 ? (openNw ? 0xf : 5) : openNw ? 0x12 : 2);
      put(2, 0, by(n, 0x16, 5, 0x11));
      put(1, 1, by(w, n === 0 ? 0x16 : openNw ? 0x10 : 0xa, openNw ? 1 : 3, openNw ? 0x14 : 7));
      put(2, 1, w === 1 ? by(n, 0xd, 6, 0x15) : by(n, 0x16, 0xa, 0x17));
      // the north-east corner
      const above = side(env, e, x, s8(y - 1), 2), beside = side(env, e, s8(x + 1), y, 0);
      const openNe = !above && !beside;
      put(5, 0, by(n, above === 1 ? 4 : 0x16, 5, 0xf));
      let p: number;
      if (n !== 0) p = east ? 9 : beside ? 5 : openNe ? 0x11 : 0x13;
      else p = above === 0 ? 0x16 : above === 1 ? (east ? 3 : beside ? 0xb : 7) : !east && beside ? 0x18 : 1;
      put(6, 0, p);
      put(5, 1, by(n, 0x16, 0xa, 0x10));
      put(6, 1, n !== 0 ? (east ? 0xe : beside ? 0xa : 0x17) : above === 0 ? 0x16 : east ? 4 : beside ? 0xc : 8);

      const roofed = (env.square(x, y) & 0x40) !== 0;
      if (!e.noRubble) rubble(env, map, { left, top, roofed, n, e: east, s, w });
    }
  }
  return map;
}

/** 0x152E4: open country, by the features of its kind */
function wildField(env: FieldEnv, terrain: number): Uint8Array {
  const { width, height } = FIELD;
  const map = new Uint8Array(width * height).fill(0x17);
  // a kind past the table reads other data in the game; here: no features
  const f = env.tables.terrain[terrain & 0xff] ?? 0;
  const has = (bit: number) => (f & bit) !== 0;
  const roll = (sides: number) => dice(env, 1, sides);
  // cells are reached as the game reaches them: by offset, running on into the next row
  const put = (row: number, col: number, v: number) => { if (row * width + col < map.length) map[row * width + col] = v; };

  // a slanting stream
  const stream = has(0x10) ? 0x4b : has(0x20) ? 0x23 : 0;
  if (roll(100) <= stream) {
    let col = 0x22 - dice(env, 5, 4);
    while ((col + 2) % 7 > 0) col--;
    for (let row = 0; row <= 0x18; row++) {
      if (col > 0x31) continue;
      put(row, col, 0x3b + roll(2));
      if (col < 0x31) put(row, col + 1, 0x3d + roll(2));
      if (roll(20) === 1) {
        // a crossing
        if (col < 0x31) put(row, col + 1, 0x40);
        if (row < 0x18 && col < 0x31) put(row + 1, col + 1, 0x41);
      }
      col++;
    }
  }

  const floor = (i: number) => env.tables.tiles[map[i] * 4 + 3] === 0x16;

  // trees, one row high or two
  if (!has(0x80)) {
    let chance = 10 - (has(2) ? 5 : 0) - (has(4) ? 2 : 0) + (has(0x40) ? 5 : 0) + (has(8) ? 10 : 0);
    if (chance < 0) chance = 1;
    for (let col = 0; col <= 0x31; col++) {
      for (let row = 1; row <= 0x18; row++) {
        if (!floor(row * width + col) || !floor((row - 1) * width + col) || roll(100) > chance) continue;
        if (roll(100) <= chance) put(row, col, 0x29 + roll(2));
        else {
          put(row - 1, col, 0x1f + roll(5));
          put(row, col, 0x24 + roll(5));
        }
      }
    }
  }

  // small things on the open ground
  const rough = 50 + (has(0x10) ? 10 : 0) + (has(0x20) ? 30 : 0) + (has(0x40) ? 20 : 0) - (has(4) ? 10 : 0) - (has(2) ? 20 : 0) - (has(0x80) ? 50 : 0);
  /** of a d100, in turn: chances and (first tile less one, how many) */
  const kinds = [[0x39, 2], [0x2f, 2], [0x2b, 4], [0x36, 3], [0x31, 4]];
  const chances = rough <= 9 ? [0, 0, 0, 30, 15] : rough <= 29 ? [0, 1, 5, 20, 10] : rough <= 69 ? [0, 2, 5, 10, 5]
    : rough <= 89 ? [10, 2, 10, 10, 1] : rough <= 110 ? [15, 5, 15, 10, 1] : null;
  if (rough < -30 || !chances) return map;
  for (let col = 0; col <= 0x31; col++) {
    for (let row = 0; row <= 0x18; row++) {
      if (!floor(row * width + col)) continue;
      const d = roll(100);
      let upTo = 0;
      for (let k = 0; k < kinds.length; k++) {
        upTo += chances[k];
        if (d <= upTo) {
          put(row, col, kinds[k][0] + roll(kinds[k][1]));
          break;
        }
      }
    }
  }
  return map;
}

/** 0x143E0: rubble on the open floor of some roofed squares */
function rubble(env: FieldEnv, map: Uint8Array, q: { left: number; top: number; roofed: boolean; n: number; e: number; s: number; w: number }): void {
  const { n, e, s, w } = q;
  const room = (n === 1 || e === 1 || s === 1 || w === 1)
    && !(n === 1 && s === 1 && !(e === 1 && w === 1))
    && !(e === 1 && w === 1 && !(n === 1 && s === 1))
    && n !== 3 && e !== 3 && s !== 3 && w !== 3;
  const d10 = () => dice(env, 1, 10);
  const floor = (i: number) => env.tables.tiles[map[i] * 4 + 3] === 0x16;
  for (let i = 2; i <= 3; i++) {
    for (let j = 2; j <= 4; j++) {
      const x = q.left + j + i, y = q.top + j;
      if (!inField(x, y) || !floor(at(x, y)) || !q.roofed || !room || d10() > 5) continue;
      map[at(x, y)] = 0x1a;
      for (let k = 1; k <= 4; k++) {
        const cx = s8(x + env.tables.nx[k]), cy = s8(y + env.tables.ny[k]);
        if (inField(cx, cy) && floor(at(cx, cy)) && d10() <= 9) map[at(cx, cy)] = 0x1b;
      }
    }
  }
}

export interface Placed {
  fighter: Fighter;
  /** size class of the record; 0 once it is down: covers no cell */
  size: number;
}

export interface Field {
  map: Uint8Array;
  /** entry i is combatant i + 1 of the game */
  combatants: Placed[];
  /** 0: empty, else combatant number */
  occupancy: Uint8Array;
  /** party members lying dead on the field, and the tile under each */
  bodies: { fighter: Fighter; x: number; y: number; tile: number }[];
  /** combatants that found no room and were taken out */
  left: Fighter[];
}

/** 0x41D6E */
export function occupancy(tables: FieldTables, combatants: Placed[]): Uint8Array {
  const out = new Uint8Array(FIELD.width * FIELD.height);
  combatants.forEach((c, i) => {
    if (!c.size) return;
    for (const [dx, dy] of covered(tables, c.size)) {
      const k = (c.fighter.y + dy) * FIELD.width + c.fighter.x + dx;
      if (k >= 0 && k < out.length) out[k] = i + 1;
    }
  });
  return out;
}

/** 0x419EC: the cells a size covers */
export function covered(tables: FieldTables, size: number): [number, number][] {
  const out: [number, number][] = [];
  if (size & 7) {
    for (let k = 0; k < 4; k++) {
      const dx = tables.cover[(size & 7) * 8 + 2 * k], dy = tables.cover[(size & 7) * 8 + 2 * k + 1];
      if (dx >= 0) out.push([dx, dy]);
    }
  }
  return out;
}

/** 0x42618 as placing uses it: every covered cell free, on the field and passable */
export function room(tables: FieldTables, map: Uint8Array, occupied: Uint8Array, self: number, x: number, y: number, size: number): boolean {
  let other = 0, tile = 0x17, cost = 1;
  for (const [dx, dy] of covered(tables, size)) {
    const cx = s8((x & 0xff) + dx), cy = s8((y & 0xff) + dy);
    const inside = inField(cx, cy);
    const who = inside ? occupied[at(cx, cy)] : 0, under = inside ? map[at(cx, cy)] : 0;
    if (who && who !== self) other = who;
    if (!under || !tile) tile = 0;
    else if (under !== 0x1c && under !== 0x1e && tables.tiles[under * 4] >= cost) {
      cost = tables.tiles[under * 4];
      tile = under;
    }
  }
  return !other && tile > 0 && tables.tiles[tile * 4] !== 0xff;
}

export interface Muster {
  /** party size (party word 0x7F3E): later entries are monsters and followers */
  partySize: number;
  /** party word 0x7EC6: the morale given to those that have none */
  morale: number;
}

/** 0x153CC (without the recalculation of each record) */
export function muster(e: Encounter, m: Muster, fighters: Fighter[]): void {
  const facing = [7, 2, 3, 6];
  fighters.forEach((f, i) => {
    const r = f.record;
    f.combat = new Uint8Array(COMBAT_SIZE);
    if (i + 1 > m.partySize) f.combat[0x15] = 1;
    let look = facing[e.facing >> 1];
    if (r[0x19c] === 1) look = (look + 4) % 8;
    f.combat[C.facing] = look;
    const morale = r[0xf7] & 0x7f;
    if (!r[0x19c] && f.combat[0x15] === 1 && (!morale || morale > 0x66)) r[0xf7] = (m.morale + 0x80) & 0xff;
  });
}

/** 0x15AE8: stand everybody on the field */
export function placeAll(env: FieldEnv, e: Encounter, map: Uint8Array, fighters: Fighter[]): Field {
  const T = env.tables;
  const ax = [s8(e.partyX - e.centreX), 0], ay = [s8(e.partyY - e.centreY), 0];
  ax[1] = s8(T.dx[e.facing] * e.distance + ax[0]);
  ay[1] = s8(T.dy[e.facing] * e.distance + ay[0]);
  const look = [e.facing >> 1, ((e.facing + 4) % 8) >> 1];
  const count = [0, 0];
  for (const f of fighters) if (f.record[0x19b]) count[f.record[0x19c] & 1]++;
  const half = count.map((n) => (n + 1) >> 1);

  // which cells of the 11 x 6 patch each side may use, for each of its four squares
  const allowed = [0, 1].map((s) => [0, 1, 2, 3].map((d) => {
    const shape = d === 1 ? 4 : look[s];
    return Array.from({ length: 6 }, (_, row) => Array.from({ length: 11 }, (_, col) => !(col < T.shapes[shape * 12 + row * 2] || col > T.shapes[shape * 12 + row * 2 + 1])));
  }));

  const field: Field = { map, combatants: [], occupancy: new Uint8Array(FIELD.width * FIELD.height), bodies: [], left: [] };

  /** 0x15614: one combatant, the next number `number` */
  const place = (fighter: Fighter, size: number): boolean => {
    const s = fighter.record[0x19c] & 1;
    const self = field.combatants.length + 1;
    const t58 = 16, t48 = 32, t44 = 36, t3c = 44, t68 = 0;
    let anchorX = ax[s], anchorY = ay[s];
    let first = true, failed = false, state = 1, line = 0, tried = 0;
    let baseX = 0, baseY = 0, x = 0, y = 0, offset = 0, step = 0, fx = 0, fy = 0, done = false;
    const solid = (dir: number) => e.dungeon && side(env, e, s8(ax[s] + e.centreX), s8(ay[s] + e.centreY), dir) === 1;
    let spins = 0;
    for (;;) {
      // a guard of ours: the game has none
      if (++spins > 5000) throw new Error('battlefield: the search for room does not end');
      const d5 = T.place[t58 + look[s] * 4 + tried] >> 1;
      if (state === 1) {
        const f = T.place[t48 + ((d5 + 2) % 4)];
        fx = T.dx[f];
        fy = T.dy[f];
        baseX = s8(fx * line + T.place[t44 + (tried > 0 ? 4 : 0) + d5]);
        baseY = s8(fy * line + T.place[t3c + (tried > 0 ? 4 : 0) + d5]);
        x = baseX;
        y = baseY;
        offset = 1;
        state = 2;
        step = 1;
      } else {
        const f = T.place[t48 + ((d5 + (state === 2 ? 1 : 3)) % 4)];
        x = s8(T.dx[f] * offset + baseX);
        y = s8(T.dy[f] * offset + baseY);
        if (state === 3) offset++;
        state = state === 2 ? 3 : 2;
        step = (step + 1) & 0xff;
      }
      const outside = !(x >= 0 && y >= 0 && x <= 10 && y <= 5);
      // 0x154A8: true when the cell is off the patch both ways
      const lost = () => (x < 0 || x >= 11) && (y < 0 || y >= 6);
      let next = outside && !lost();
      if (!next) next = first ? s8(step) >= s8(half[s]) : step > 11;
      if (next) {
        line++;
        if (!s && look[0] & 1 && !tried && line === 1) {
          let clear = false;
          for (let k = 1; k <= 3; k++) if (!solid(T.place[t68 + look[s] * 4 + k])) clear = true;
          if (clear) line++;
        }
        state = 1;
        first = false;
      }
      if (outside && lost()) {
        state = 0;
        while (tried < 3 && state !== 1) {
          tried++;
          const dir = T.place[t68 + look[s] * 4 + tried];
          if (solid(dir)) continue;
          anchorX = s8(ax[s] + T.dx[dir]);
          anchorY = s8(ay[s] + T.dy[dir]);
          line = 0;
          state = 1;
        }
        if (state !== 1) failed = true;
      }
      if (!outside && allowed[s][tried]?.[y]?.[x]) {
        const col = x + anchorX * 6 + anchorY * 5 + 0x16, row = anchorY * 5 + y + 10;
        fighter.x = col;
        fighter.y = row;
        done = room(T, map, field.occupancy, self, col, row, size);
      }
      if (done || failed) break;
    }
    return !failed;
  };

  for (const fighter of fighters) {
    const size = fighter.record[0xde] & 7;
    if (place(fighter, size)) {
      const c: Placed = { fighter, size };
      field.combatants.push(c);
      if (!fighter.record[0x19b]) {
        c.size = 0;
        if (!fighter.combat[0x15]) {
          const k = at(fighter.x & 0xff, fighter.y & 0xff);
          field.bodies.push({ fighter, x: fighter.x, y: fighter.y, tile: map[k] });
          map[k] = 0x1f;
        }
      }
      field.occupancy = occupancy(T, field.combatants);
    } else if (fighter.combat[0x15] === 1) field.left.push(fighter);
    else field.combatants.push({ fighter, size: 0 });
  }
  return field;
}

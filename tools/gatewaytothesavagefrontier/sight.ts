/**
 * Gateway to the Savage Frontier (Amiga): who can reach whom on the
 * battlefield. Ports of the game's line trace 0x343FC (stepper 0x34270 /
 * 0x342D2), quarter test 0x34552, list of reachable combatants 0x34832 /
 * 0x34142, opposing list 0x2A732, distance 0x2A80C and footprint 0x42618,
 * checked against them under Unicorn (oracle/ai.py, `__tests__/turns.test.ts`).
 */
import { covered, FIELD, type FieldTables, type Placed } from './battlefield.ts';
import { type Fighter } from './combat.ts';

/** the tables of these routines below A4 in the data hunk */
export const TURN_PLACES = { stepDir: [0x616a, 9], tries: [0x6ece, 48] } as const;

export interface TurnTables extends FieldTables {
  /** direction of a line step by (dy + 1) * 3 + (dx + 1) */
  stepDir: Int8Array;
  /** 6 turns to try, one row a mood 0 .. 7 */
  tries: Int8Array;
}

export function readTurnTables(data: Uint8Array, field: FieldTables): TurnTables {
  const out = { ...field } as unknown as Record<string, unknown>;
  for (const [name, [below, size]] of Object.entries(TURN_PLACES)) {
    out[name] = new Int8Array(new Uint8Array(data.subarray(0x7ffe - below, 0x7ffe - below + size)).buffer);
  }
  return out as unknown as TurnTables;
}

export interface Ground {
  tables: TurnTables;
  map: Uint8Array;
  /** entry i is combatant i + 1 */
  combatants: Placed[];
  occupancy: Uint8Array;
}

/** one stinking cloud on the field: its square and the three east and south of it */
export interface Cloud {
  owner: Fighter;
  /** which of its owner's clouds this is */
  index: number;
  x: number;
  y: number;
  /** the ground under the four squares */
  saved: number[];
  /** false: the square took no cloud (a wall, off the field) */
  on: boolean[];
  /** dispel magic has failed on it: it is not tried again */
  held: boolean;
}

const s8 = (v: number) => (v << 24) >> 24;
export const inField = (x: number, y: number) => x >= 0 && x < FIELD.width && y >= 0 && y < FIELD.height;
export const tileAt = (g: Ground, x: number, y: number) => (inField(x, y) ? g.map[y * FIELD.width + x] : 0);

export interface Stepper {
  x: number;
  y: number;
  /** straight step 2, diagonal 3 */
  length: number;
  /** direction code of the last step */
  dir: number;
  step(): boolean;
}

/** 0x34270 / 0x342D2 */
export function stepper(tables: TurnTables, x1: number, y1: number, x2: number, y2: number): Stepper {
  const adx = Math.abs(x2 - x1), ady = Math.abs(y2 - y1);
  const sx = Math.sign(x2 - x1), sy = Math.sign(y2 - y1);
  let err = 0;
  const s: Stepper = {
    x: x1, y: y1, length: 0, dir: 0,
    step() {
      let ox = 1, oy = 1, moved = false;
      if (adx >= ady) {
        if (s.x !== x2) {
          s.x += sx;
          ox = sx + 1;
          err += 2 * ady;
          s.length = (s.length + 2) & 0xff;
          if (err >= adx) {
            err -= 2 * adx;
            s.y += sy;
            oy = sy + 1;
            s.length = (s.length + 1) & 0xff;
          }
          moved = true;
        }
      } else if (s.y !== y2) {
        s.y += sy;
        oy = sy + 1;
        err += 2 * adx;
        s.length = (s.length + 2) & 0xff;
        if (err >= ady) {
          err -= 2 * ady;
          s.x += sx;
          ox = sx + 1;
          s.length = (s.length + 1) & 0xff;
        }
        moved = true;
      }
      s.dir = tables.stepDir[oy * 3 + ox];
      return moved;
    },
  };
  return s;
}

export interface Trace {
  ok: boolean;
  /** line length walked (half squares) */
  range: number;
  /** where it was stopped */
  x: number;
  y: number;
}

/** 0x343FC: a straight line over the ground, stopped by tall tiles unless `through`, and by `range` */
export function trace(g: Ground, x1: number, y1: number, x2: number, y2: number, range: number, through = false): Trace {
  const t = g.tables.tiles;
  const height = t[tileAt(g, x1, y1) * 4 + 1];
  const limit = (range * 2 + 1) & 0xffff;
  const line = stepper(g.tables, x1, y1, x2, y2);
  for (;;) {
    if ((!through && t[tileAt(g, line.x, line.y) * 4 + 2] > height) || line.length > limit) {
      return { ok: false, range: line.length, x: line.x, y: line.y };
    }
    if (!line.step()) return { ok: true, range: line.length, x: x2, y: y2 };
  }
}

/** 0x34552: is (tx, ty) in the quarter that opens from (x, y) towards `dir` (8 or 255: any) */
export function inArc(tables: TurnTables, x: number, y: number, tx: number, ty: number, dir: number): boolean {
  if (!inField(x, y) || !inField(tx, ty)) return false;
  if (dir === 0xff) dir = 8;
  const X = s8(x + tables.dx[dir]), Y = s8(y + tables.dy[dir]);
  if ((x === tx && y === ty) || (X === tx && Y === ty)) return true;
  switch (dir) {
    case 0: return (tx >= X && X - tx + Y >= ty) || (tx <= X && tx - X + Y >= ty);
    case 1: return (tx >= X && X - tx + Y >= ty) || (X + Y - ty <= tx && ty <= Y);
    case 2: return (X + Y - ty <= tx && ty <= Y) || (X + ty - Y <= tx && ty >= Y);
    case 3: return (X + ty - Y <= tx && ty >= Y) || (tx >= X && tx - X + Y <= ty);
    case 4: return (tx >= X && tx - X + Y <= ty) || (tx <= X && X - tx + Y <= ty);
    case 5: return (tx <= X && X - tx + Y <= ty) || (X + Y - ty >= tx && ty >= Y);
    case 6: return (X + Y - ty >= tx && ty >= Y) || (X + ty - Y >= tx && ty <= Y);
    case 7: return (X + ty - Y >= tx && ty <= Y) || (tx <= X && tx - X + Y >= ty);
    case 8: return true;
    default: return false;
  }
}

/** the size a combatant has on the field; 0 once it is gone */
export function sizeOf(g: Ground, f: Fighter): number {
  return g.combatants.find((c) => c.fighter === f)?.size ?? 0;
}

export interface Reach {
  /** combatant number */
  id: number;
  range: number;
  dir: number;
}

/** 0x34832 and the sort 0x34142: everybody a line reaches from a footprint of `size` at (x, y) */
export function reachList(g: Ground, x: number, y: number, size: number, range: number, dir: number, through = false): Reach[] {
  const own = covered(g.tables, size).map(([dx, dy]) => [s8(x + dx), s8(y + dy)]);
  const out: Reach[] = [];
  g.combatants.forEach((c, i) => {
    if (!c.size) return;
    let best = 0xffff, found = false, from = own[0], to: number[] = [];
    for (const [dx, dy] of covered(g.tables, c.size)) {
      const tx = s8(c.fighter.x + dx), ty = s8(c.fighter.y + dy);
      if (tx < 0) continue;
      for (const [cx, cy] of own) {
        if (cx < 0 || !inArc(g.tables, cx, cy, tx, ty, dir)) continue;
        const line = trace(g, cx, cy, tx, ty, range, through);
        if (!line.ok) continue;
        found = true;
        if (line.range < Math.min(best, 0xff)) {
          best = line.range;
          from = [cx, cy];
          to = [tx, ty];
        }
      }
    }
    if (!found) return;
    let look = dir;
    if (dir >= 8) {
      look = 0;
      // the game reads stale bytes if no line was shorter than 255; no field is that large
      while (to.length && !inArc(g.tables, from[0], from[1], to[0], to[1], look)) look++;
    }
    out.push({ id: i + 1, range: best & 0xff, dir: look });
  });
  for (let i = 0; i < out.length - 1; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      if (b.range < a.range || (b.range === a.range && b.dir < a.dir && b.dir % 2 <= a.dir % 2)) {
        out[i] = b;
        out[j] = a;
      }
    }
  }
  return out;
}

/** 0x2A732: the combatant numbers of the other side that `f` reaches within `range` */
export function opponents(g: Ground, f: Fighter, range: number, through = false): number[] {
  const side = f.record[0x19c] === 0 ? 1 : 0;
  return reachList(g, f.x, f.y, sizeOf(g, f), range & 0xff, 0xff, through)
    .filter((e) => g.combatants[e.id - 1].fighter.record[0x19c] === side)
    .map((e) => e.id);
}

/** 0x2A80C: the distance in squares, walls ignored */
export function distance(g: Ground, a: Fighter, b: Fighter): number {
  const list = reachList(g, a.x, a.y, sizeOf(g, a), 0xff, 0xff, true);
  const e = list.find((r) => g.combatants[r.id - 1].fighter === b) ?? list[list.length - 1];
  return e ? e.range >> 1 : 0;
}

export interface Footprint {
  /** another combatant standing there (number), 0 none */
  occupant: number;
  /** the costliest ground under the footprint; 0: off the field */
  tile: number;
  /** the two kinds of cloud: ground 0x1E (a save) and 0x1C (weak creatures) */
  cloudA: boolean;
  cloudB: boolean;
}

/** 0x42618: what `f` would stand on after a step in `dir` (8: where it is) */
export function footprint(g: Ground, f: Fighter, dir: number): Footprint {
  const out: Footprint = { occupant: 0, tile: 0x17, cloudA: false, cloudB: false };
  const self = g.combatants.findIndex((c) => c.fighter === f) + 1;
  let cost = 1;
  for (const [dx, dy] of covered(g.tables, sizeOf(g, f))) {
    const x = s8(f.x + dx + g.tables.dx[dir]), y = s8(f.y + dy + g.tables.dy[dir]);
    const inside = inField(x, y);
    const who = inside ? g.occupancy[y * FIELD.width + x] : 0, under = inside ? g.map[y * FIELD.width + x] : 0;
    if (who && who !== self) out.occupant = who;
    if (!under || !out.tile) out.tile = 0;
    else if (under === 0x1e) out.cloudA = true;
    else if (under === 0x1c) out.cloudB = true;
    else if (g.tables.tiles[under * 4] >= cost) {
      cost = g.tables.tiles[under * 4];
      out.tile = under;
    }
  }
  return out;
}

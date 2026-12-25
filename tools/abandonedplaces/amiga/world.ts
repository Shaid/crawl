/**
 * Abandoned Places 1 (Amiga): the party's movement and the dungeon's triggers, a port of `module`.
 *
 * Covered (checked step by step against the game's routines, amiga/oracle/world.py):
 *   turns and steps (0x5B3C..0x5C04), the step test and teleports / stairs (0x5C0C), doors moving
 *   (0x8004), timed list 7 records (0x916E), the plaque / lock in front (0x7246, 0x72CE), and wall
 *   switches, keyholes and floor plates with their actions (0x74BE and the handlers at 0x774C..0x7E72).
 * Items: piles on the floor (0x5DC4..0x5F48) and the two places of a wall niche (0x7342, 0x7418, 0x7464).
 * Not covered: monsters, missiles (a launcher plate only creates the record; wall launchers, list 9
 * type 6, are not run), damage, the effects of actions 9 to 12 on the characters,
 * and actions 3/4 of keyed switches and 13..16 of plates (not ported).
 * Spec: docs/abandonedplaces/amiga/data-structure.md section 9. Pure: no DOM, no fs.
 */
import { LIST_SIZES, makeScene, rd16, type Scene } from './draw.ts';

/** Party commands in the order of the game's six movement buttons (handler table 0xA4A). */
export type Move = 'turnL' | 'fwd' | 'turnR' | 'left' | 'back' | 'right';
const STEP: Record<string, [number, number][]> = {
  // per facing 0..3 (tables 0xAD62 / 0xAD72 / 0xAD82 / 0xAD92)
  fwd: [[0, -1], [1, 0], [0, 1], [-1, 0]],
  right: [[1, 0], [0, 1], [-1, 0], [0, -1]],
  back: [[0, 1], [-1, 0], [0, -1], [1, 0]],
  left: [[-1, 0], [0, -1], [1, 0], [0, 1]],
};

export interface LevelSource { words: ArrayLike<number>; records: Uint8Array[][] }

/** What a command did, for the caller: a level change needs other art, leaving ends the dungeon. */
export type Event = 'bump' | 'locked' | 'area' | 'level' | 'leave' | 'sound';

interface Lists { scene: Scene; raw: Uint8Array[] }

/** Slots the game reserves per list (0x10D88): records of the level, then empty ones, then 0xFFFF. */
export const LIST_CAPACITY = [192, 16, 32, 128, 16, 56, 32, 72, 24, 64];

/** Copy a level's lists into one buffer per list, records as views of it. */
function buildLists(words: ArrayLike<number>, records: Uint8Array[][]): Lists {
  const raw: Uint8Array[] = [];
  const views = records.map((list, k) => {
    const size = LIST_SIZES[k];
    const slots = Math.max(LIST_CAPACITY[k], list.length);
    const b = new Uint8Array(slots * size + 2);
    list.forEach((r, i) => b.set(r, i * size));
    b.set([0xff, 0xff], slots * size);
    raw.push(b);
    return Array.from({ length: slots }, (_, i) => b.subarray(i * size, (i + 1) * size));
  });
  return { scene: makeScene(words, views), raw };
}

const w16 = (r: Uint8Array, o: number, v: number): void => { r[o] = (v >> 8) & 0xff; r[o + 1] = v & 0xff; };
const live = (r: Uint8Array): boolean => rd16(r, 0) !== 0;
const at = (r: Uint8Array, x: number, y: number): boolean => rd16(r, 2) === x && rd16(r, 4) === y;

/** Words of the level grid that survive leaving it: rock, illusory wall, monster barrier (0x11286). */
const KEPT_BITS = 0x6001;

/**
 * 0x10DC2: the lists as they are written back to the level's record when the party leaves it, `n[k]`
 * records per list. Item lists are regrouped by item class (table 0x1613E), lists 3 and 7 move running
 * timers to the end and drop types they do not know; unfilled places are zero.
 */
function saveBack(lists: Uint8Array[][], n: number[], itemClass: ArrayLike<number>): Uint8Array[][] {
  return lists.map((list, k) => {
    const live_ = list.filter((r) => live(r));
    const timer = (r: Uint8Array): boolean => !(rd16(r, 6) & 0x8000);
    let order: Uint8Array[];
    if (k < 2) order = [0, 1, 2, 3].flatMap((c) => live_.filter((r) => itemClass[rd16(r, 0)] === c));
    else if (k === 3 || k === 7) {
      const known = (t: number): boolean => (k === 3 ? t === 3 || t === 4 : t >= 2 && t <= 7);
      const counts = (t: number): boolean => (k === 3 ? t === 1 || t === 2 : t === 1);
      const first = live_.filter((r) => known(rd16(r, 0)) || (counts(rd16(r, 0)) && !timer(r)));
      const second = live_.filter((r) => counts(rd16(r, 0)) && timer(r));
      order = [...first, ...second];
    } else order = list;
    return Array.from({ length: n[k] }, (_, i) => (order[i] ? order[i].slice() : new Uint8Array(LIST_SIZES[k])));
  });
}

type Action = { code: number; table: 'switch' | 'keyed' | 'lock' | 'button'; rec: Uint8Array };

export class World {
  scene!: Scene;
  private raw: Uint8Array[] = [];
  private readonly saved = new Map<number, LevelSource>();
  private counts: number[] = [];
  x: number;
  y: number;
  facing: number;
  level: number;
  area: number;
  /** Code of the key or other carried item that locks ask for (0 = empty hand), 0x604C. */
  held = 0;
  /** The carried item's second word (payload), 0x604E. */
  heldExtra = 0;
  private niche: Uint8Array | null = null;
  private dirtyNiche = false;
  /** What a click on the niche does, as of the last frame (the pointer at 0x74B4). */
  private nicheOpens = false;
  /** Set once the party has left the dungeon. */
  gone = false;
  private latchX = 0;
  private latchY = 0;
  private frontPlaque: Uint8Array | null = null;
  private frontSwitch: Action | null = null;
  private dirtyFront = false;
  private dirtySwitch = false;
  private events: Event[] = [];
  private readonly source: (level: number) => LevelSource;
  private readonly keys: ArrayLike<number>;
  private readonly itemClass: ArrayLike<number>;

  /**
   * `source(n)` returns level n (1..12) of the current dungeon; `keys` is the table at 0x7330
   * (lock number -> item code), `itemClass` the one at 0x1613E.
   */
  constructor(source: (level: number) => LevelSource, keys: ArrayLike<number>, itemClass: ArrayLike<number>, pose: { level: number; x: number; y: number; facing: number; area: number }) {
    this.source = source;
    this.keys = keys;
    this.itemClass = itemClass;
    this.x = pose.x;
    this.y = pose.y;
    this.facing = pose.facing;
    this.area = pose.area;
    this.level = 0;
    this.load(pose.level);
  }

  /** 0x10D76: the level left is written back, then the new one read (from what was written, if seen before). */
  private load(level: number): void {
    if (this.level) {
      this.saved.set(this.level, {
        words: this.scene.grid.map((v) => v & KEPT_BITS),
        records: saveBack(this.scene.lists, this.counts, this.itemClass),
      });
    }
    const src = this.saved.get(level) ?? this.source(level);
    const lists = buildLists(src.words, src.records);
    this.scene = lists.scene;
    this.raw = lists.raw;
    this.counts = src.records.map((l) => l.length);
    this.level = level;
  }

  private list(k: number): Uint8Array[] { return this.scene.lists[k]; }
  private find(k: number, x: number, y: number): Uint8Array | undefined {
    return this.list(k).find((r) => live(r) && at(r, x, y));
  }
  private bit(x: number, y: number, set: number, clear: number, flip = 0): void {
    const i = ((y * 32 + x) & 0xffff);
    if (i < 1024) this.scene.grid[i] = ((this.scene.grid[i] | set) & ~clear) ^ flip;
  }
  private word(x: number, y: number): number { return this.scene.grid[y * 32 + x] ?? 0; }
  private front(): [number, number] { return [this.x + STEP.fwd[this.facing][0], this.y + STEP.fwd[this.facing][1]]; }
  /** 0x7FE2: the next frame looks at the switches and plaques again. */
  private refresh(): void { this.dirtyFront = true; this.dirtySwitch = true; this.dirtyNiche = true; }

  /** A switch, button, keyhole or plaque is in front of the party (something to click). */
  faced(): boolean { return this.frontSwitch !== null || this.frontPlaque !== null; }
  /** Item code the faced lock asks for, 0 when there is none. */
  wanted(): number {
    const a = this.frontSwitch;
    const lock = a && (a.table === 'keyed' || a.table === 'lock') ? rd16(a.rec, 16)
      : this.frontPlaque ? rd16(this.frontPlaque, 6) : 0;
    return lock ? this.keys[lock] ?? 0 : 0;
  }

  /** Events since the last call. */
  take(): Event[] { const e = this.events; this.events = []; return e; }

  /** A press of one of the six movement buttons. */
  move(m: Move): void {
    if (this.gone) return;
    this.refresh();
    if (m === 'turnL') { this.facing = (this.facing + 3) & 3; return; }
    if (m === 'turnR') { this.facing = (this.facing + 1) & 3; return; }
    const [dx, dy] = STEP[m][this.facing];
    const to = this.enter(this.x + dx, this.y + dy);
    if (!to) return;
    this.bit(to[0], to[1], 2, 0);
    const ox = this.x, oy = this.y;
    this.x = to[0];
    this.y = to[1];
    this.bit(ox, oy, 0, 2);
  }

  /** 0x5C0C: the square the party ends on when it steps to (x,y), or null when the step fails. */
  private enter(x: number, y: number): [number, number] | null {
    const v = this.word(x, y);
    if (v & 0x09) { this.events.push('bump'); return null; } // rock, monster
    if (v & 0x80) {
      for (const r of this.list(7)) {
        if (!live(r) || !at(r, x, y) || (rd16(r, 0) !== 5 && rd16(r, 0) !== 6)) continue;
        const dx = rd16(r, 8), dy = rd16(r, 10), turn = rd16(r, 12), area = rd16(r, 14), level = rd16(r, 16);
        if (turn !== 4) this.facing = turn;
        if (level & 0x8000) {
          if (this.held) { this.events.push('locked'); continue; }
          this.gone = true;
          this.events.push('leave');
          return null;
        }
        if (level) { this.load(level); this.events.push('level'); }
        this.area = area;
        this.events.push('area');
        return [dx, dy];
      }
      this.events.push('bump');
      return null;
    }
    if (v & 0x10) {
      const door = this.find(6, x, y);
      if (door && (door[9] & 7) < 2) { this.events.push('bump'); return null; }
    }
    return [x, y];
  }

  /** One frame of the dungeon: doors, timers, then what is in front of and under the party. */
  tick(): void {
    if (this.gone) return;
    for (const d of this.list(6)) {
      if (!live(d)) continue;
      let s = d[9] & 7;
      if (d[8] & 2) { if (s !== 4) s++; } else if (s) s--;
      d[9] = (d[9] & 0xf8) | (s & 7);
    }
    for (const r of this.list(7)) {
      const t = rd16(r, 0);
      if (t < 1 || t > 3) continue;
      const n = rd16(r, 6);
      if (n & 0x8000) continue;
      w16(r, 6, n - 1);
      if (((n - 1) & 0xffff) === 0) { this.bit(rd16(r, 2), rd16(r, 4), 0, 0x80); w16(r, 0, 0); }
    }
    this.wallNiche();
    this.plaque();
    this.switches();
  }

  /** 0x7342: list 5 type 3 is a niche in the wall face the party looks at; it shuts when the party moves. */
  private wallNiche(): void {
    if (this.dirtyNiche) {
      this.dirtyNiche = false;
      if (this.niche) this.niche[7] = 0;
    }
    this.niche = this.list(5).find((r) => rd16(r, 0) === 3 && at(r, this.x, this.y) && r[6] === this.facing) ?? null;
    this.nicheOpens = !!this.niche && !this.niche[7];
  }
  /** The niche in front: null, shut or open. */
  nicheState(): 'open' | 'shut' | null { return this.niche ? (this.niche[7] ? 'open' : 'shut') : null; }
  /** Open or shut the niche (0x73FE / 0x740C). */
  toggleNiche(): void { if (this.niche) this.niche[7] = this.nicheOpens ? 1 : 0; }
  /** Swap the hand with one of the open niche's two places (0x7418 / 0x7464). */
  swapNiche(slot: 0 | 1): void {
    const r = this.niche;
    if (!r || !r[7]) return;
    const o = slot ? 12 : 8;
    const item = rd16(r, o), extra = rd16(r, o + 2);
    if (this.held) {
      w16(r, o, this.held);
      w16(r, o + 2, this.heldExtra);
    } else w16(r, o, 0);
    this.held = item;
    this.heldExtra = extra;
  }

  /**
   * A click on one of the four floor places (0x5DC4..0x5DFA): 0 and 1 lie on the square ahead, 2 and 3 on
   * the party's own. `quads` is the table at 0x5E1C (place, facing) -> quarter of the square. An empty hand
   * takes the top of the pile, a full one adds to it.
   */
  floor(spot: 0 | 1 | 2 | 3, quads: ArrayLike<number>): void {
    if (this.gone) return;
    const quad = quads[spot * 4 + this.facing];
    const [x, y] = spot < 2 ? this.front() : [this.x, this.y];
    if (!this.held) this.pickUp(x, y, quad);
    else if (spot >= 2 || !(this.word(x, y) & 0x81)) this.putDown(x, y, quad);
  }
  /** 0x5EDC. */
  private pickUp(x: number, y: number, quad: number): void {
    let count = 0, top = 0;
    let found: Uint8Array | null = null;
    for (const r of this.list(0)) {
      if (!live(r) || !at(r, x, y)) continue;
      count++;
      if (r[6] === quad && r[7] > top) { top = r[7]; found = r; }
    }
    if (!found) return;
    this.held = rd16(found, 0);
    this.heldExtra = rd16(found, 8);
    w16(found, 0, 0);
    if (count === 1) this.bit(x, y, 0, 0x40);
  }
  /** 0x5F48: at most 19 things per quarter, then the next quarter. */
  private putDown(x: number, y: number, quad: number): void {
    // 0x5FF2: an open hole (list 3 type 3 on a square with grid bit 8) passes the thing on
    if (this.word(x, y) & 0x100) {
      const hole = this.list(3).find((r) => live(r) && at(r, x, y) && rd16(r, 0) === 3);
      if (hole) [x, y] = [rd16(hole, 6), rd16(hole, 8)];
    }
    let q = quad, tries = 0, height = 0;
    for (;;) {
      height = 0;
      for (const r of this.list(0)) if (live(r) && at(r, x, y) && r[6] === q && r[7] > height) height = r[7];
      height++;
      if (height !== 20) break;
      if (++tries === 4) { q = (q + 1) & 3; height = 1; break; }
      q = (q + 1) & 3;
    }
    const free = this.list(0).find((r) => !live(r));
    if (!free) return;
    w16(free, 0, this.held);
    w16(free, 2, x);
    w16(free, 4, y);
    free[6] = q;
    free[7] = height;
    w16(free, 8, this.heldExtra);
    this.held = 0;
    this.bit(x, y, 0x40, 0);
  }

  private plaque(): void {
    if (this.dirtyFront) {
      this.dirtyFront = false;
      if (this.frontPlaque) w16(this.frontPlaque, 8, 0);
    }
    const [fx, fy] = this.front();
    this.frontPlaque = this.list(7).find((r) => rd16(r, 0) === 4 && at(r, fx, fy)) ?? null;
  }

  private switches(): void {
    if (!this.dirtySwitch) return;
    this.dirtySwitch = false;
    const px = this.x, py = this.y, facing = this.facing;
    const [fx, fy] = this.front();
    if (px !== this.latchX || py !== this.latchY) this.latchX = this.latchY = 0;
    this.frontSwitch = null;
    for (const r of this.list(9)) {
      const t = rd16(r, 0);
      if (!t) continue;
      if (at(r, fx, fy) && (t === 4 || t === 5)) {
        this.frontSwitch = { code: 0, table: t === 4 ? 'lock' : 'button', rec: r };
        return;
      }
      if (!at(r, px, py)) continue;
      if (t === 3) this.plate(r);
      else if (r[6] === facing && (t === 1 || t === 2)) {
        this.frontSwitch = { code: r[8], table: t === 1 ? 'switch' : 'keyed', rec: r };
        return;
      }
    }
  }

  /** One-shot records (byte 7) die when used; byte 10 flips the picture. */
  private used(r: Uint8Array): void {
    if (r[7]) w16(r, 0, 0);
    r[10] = ~r[10] & 0xff;
  }
  /** The record's target square (words 12, 14). */
  private target(r: Uint8Array): [number, number] { return [rd16(r, 12), rd16(r, 14)]; }

  private wall(r: Uint8Array): void {
    this.used(r);
    const [x, y] = this.target(r);
    this.events.push('sound');
    this.bit(x, y, 0, 0, 0x01);
    for (const q of this.list(8)) {
      if (!live(q) || !at(q, x, y) || !q[15]) continue;
      q[15] = q[16] = q[20] = 0;
      q[8] &= 0xfc;
    }
    this.refresh();
  }
  private door(r: Uint8Array): void {
    this.used(r);
    const [x, y] = this.target(r);
    const d = this.find(6, x, y);
    if (d) { this.events.push('sound'); d[8] ^= 2; }
    this.refresh();
  }
  private barrier(r: Uint8Array): void {
    this.used(r);
    const [x, y] = this.target(r);
    this.bit(x, y, 0, 0, 0x4000);
  }
  private removeObjects(r: Uint8Array): void {
    this.used(r);
    const [x, y] = this.target(r);
    this.bit(x, y, 0, 0x8000);
    // 0x7AD2 walks list 7 in steps of 10 bytes, not its record size of 64 (the game's own slip)
    const l = this.raw[7];
    for (let p = 0; p + 6 <= l.length && !(l[p] & 0x80); p += 10) {
      if (rd16(l, p) && rd16(l, p + 2) === x && rd16(l, p + 4) === y) w16(l, p, 0);
    }
    this.refresh();
  }
  private send(r: Uint8Array): void {
    this.bit(this.x, this.y, 0, 2);
    [this.x, this.y] = this.target(r);
    if (r[11] !== 4) this.facing = r[11];
    this.used(r);
    this.bit(this.x, this.y, 2, 0);
    this.events.push('sound');
    this.area = rd16(r, 18);
    this.events.push('area');
    this.refresh();
  }
  private latch(): boolean {
    if (this.latchX || this.latchY) return false;
    this.latchX = this.x;
    this.latchY = this.y;
    return true;
  }
  private turn(r: Uint8Array): void {
    this.used(r);
    this.facing = (this.facing + ((r[9] << 24) >> 24)) & 3;
    this.refresh();
  }
  private shoot(r: Uint8Array): void {
    this.used(r);
    const l = this.list(2);
    const slot = l.find((m) => rd16(m, 0) === 0);
    if (slot) {
      // the fields are copied from the plate's record, which `used` has already marked (0x7C50)
      w16(slot, 0, rd16(r, 16));
      w16(slot, 2, rd16(r, 12));
      w16(slot, 4, rd16(r, 14));
      slot[6] = r[6];
      slot[7] = r[11];
      slot[8] = r[9];
      slot[9] = 2;
      slot[10] = 5;
      slot[11] = 2;
      this.bit(rd16(slot, 2), rd16(slot, 4), 0x200, 0);
      this.refresh();
    }
  }

  /** A floor plate (list 9 type 3), run as soon as the party's square is looked at. */
  private plate(r: Uint8Array): void {
    switch (r[8]) {
      case 0: if (this.latch()) this.wall(r); else this.refresh(); break;
      case 1: if (this.latch()) this.door(r); else this.refresh(); break;
      case 2: this.barrier(r); break;
      case 3: this.removeObjects(r); break;
      case 4: this.send(r); break;
      case 5: if (this.latch()) this.shoot(r); else this.refresh(); break;
      case 6: if (this.latch()) { this.used(r); this.events.push('sound'); } this.refresh(); break;
      case 7: if (this.latch()) this.turn(r); else this.refresh(); break;
      case 8: this.turn(r); break;
      case 9: case 10: case 11: case 12: this.used(r); this.refresh(); break; // effects on the characters
      default: break;
    }
  }

  /** Spend the carried item on the lock word at `o` of the record, if it is the one asked for. */
  private unlock(r: Uint8Array, o: number): boolean {
    if (!this.held || this.keys[rd16(r, o)] !== this.held) return false;
    this.held = 0;
    w16(r, o, 0);
    return true;
  }

  /** A click on the wall switch, button or keyhole the party faces (0x75A2). */
  use(): void {
    const a = this.frontSwitch;
    if (this.gone || !a) return;
    const r = a.rec;
    const lock = rd16(r, 16);
    const keyed = (run: () => void): void => {
      if (!lock) { this.refresh(); return; }
      if (!this.unlock(r, 16)) { this.events.push('locked'); return; }
      run();
    };
    if (a.table === 'button') this.door(r);
    else if (a.table === 'lock') keyed(() => this.door(r));
    else if (a.table === 'switch') {
      if (a.code === 0) this.wall(r);
      else if (a.code === 1) this.door(r);
      else if (a.code === 2) this.barrier(r);
      else if (a.code === 3) this.removeObjects(r);
      else if (a.code === 4) this.send(r);
    } else if (a.code === 0) {
      // the keyed wall switch refreshes on an empty lock, else stays silent on a wrong key
      keyed(() => this.wall(r));
    } else if (a.code === 1) keyed(() => this.door(r));
    else if (a.code === 2) keyed(() => this.send(r));
  }

  /** A click on the plaque or lock in front (list 7 type 4, 0x72CE). */
  read(): void {
    const r = this.frontPlaque;
    if (this.gone || !r || rd16(r, 8)) return;
    if (!rd16(r, 6) || this.unlock(r, 6)) w16(r, 8, 1);
    else this.events.push('locked');
  }
}

/** The state the oracle hashes: pose words, grid words, then each list up to its end word. */
export function snapshot(w: World, level: number): Uint8Array {
  const out: number[] = [];
  const word = (v: number): void => { out.push((v >> 8) & 0xff, v & 0xff); };
  for (const v of [w.x, w.y, w.facing, level, w.held, w.gone ? 1 : 0, w.heldExtra]) word(v);
  for (const v of w.scene.grid) word(v);
  w.scene.lists.forEach((list, k) => {
    for (const r of list) {
      if (r[0] & 0x80) break;
      for (let i = 0; i < LIST_SIZES[k]; i++) out.push(r[i]);
    }
    out.push(0xff, 0xff);
  });
  return Uint8Array.from(out);
}

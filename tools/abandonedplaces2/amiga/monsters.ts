/**
 * Abandoned Places 2 (Amiga): the monsters' frame (`main` 0xBAC4, every second frame): fire and water under
 * them, their programs from `button.dat` (movement, watching the party, attacking, dying), and what those
 * write into the level and the characters. Checked against the routine (`__tests__/monsters.test.ts`,
 * vectors from `oracle/monsters.py`).
 *
 * A monster record is 30 bytes: word 0 type (1 or 2, the level's two kinds), 2 program (0 = the kind's),
 * 4 next step, 6 delay, 0x10 flags, 0x12 x, 0x14 y, 0x16 facing, 0x18 quarter of the square, 0x1A hit
 * points, 0x1C carried pile. The kind table (24 bytes a kind) is at `main` 0x11B1C, the two kinds of each
 * level at 0x120EE.
 */
import type { Ap2World } from './world.ts';
import { THING_BYTES } from './records.ts';

const HUNK = 0x20;
export const KINDS = 0x11b1c, KIND_BYTES = 0x18, LEVEL_KINDS = 0x120ee;
export const DEATH_PROGRAM = 46;
const DELTA: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
/** record offsets of a character: experience, current hit points, the value an attack has to reach */
export const CHARACTER_XP = 0x27a, CHARACTER_HP = 0x11e, CHARACTER_ARMOUR = 0x12a;
const STEP_LIMIT = 1000;

const rd = (b: Uint8Array, o: number): number => (b[o]! << 8) | b[o + 1]!;
const wr = (b: Uint8Array, o: number, v: number): void => { b[o] = (v >>> 8) & 0xff; b[o + 1] = v & 0xff; };
const s16 = (v: number): number => (v << 16) >> 16;

export type MonsterEvent = { kind: 'hit'; who: number; damage: number } | { kind: 'miss'; who: number };

class Frame {
  readonly w: Ap2World;
  readonly events: MonsterEvent[] = [];
  private readonly kinds: [number, number];
  constructor(w: Ap2World, level: number) {
    this.w = w;
    this.kinds = [this.word(LEVEL_KINDS + 4 * level), this.word(LEVEL_KINDS + 4 * level + 2)];
  }
  private word(a: number): number { return rd(this.w.files.main, HUNK + a); }
  private byte(a: number): number { return (this.w.files.main[HUNK + a]! << 24) >> 24; }
  /** word at offset `o` of the kind of monster type `type` */
  private kind(type: number, o: number): number { return this.word(KINDS + KIND_BYTES * this.kinds[type === 2 ? 1 : 0] + o); }
  private monsters(): Uint8Array[] { return this.w.monsterRecords(); }
  private thing(n: number): Uint8Array { return this.w.items.subarray(THING_BYTES * n, THING_BYTES * n + THING_BYTES); }

  /** 0xF806: everything in that quarter of the square takes `amount`. */
  private burn(x: number, y: number, amount: number, fireQuarter: number, quarter: number): void {
    for (const m of this.monsters()) {
      const type = rd(m, 0);
      if (!type || rd(m, 0x12) !== x || rd(m, 0x14) !== y) continue;
      if (quarter !== 4 && rd(m, 0x18) !== quarter) continue;
      let damage = amount;
      if (this.w.random(16) <= this.kind(type, 0x0a)) damage >>= 1;
      if (fireQuarter !== 4) {
        const c = this.w.party.characters[fireQuarter]!;
        const xp = (((rd(c, CHARACTER_XP) << 16) | rd(c, CHARACTER_XP + 2)) + this.kind(type, 0x12) * damage) >>> 0;
        wr(c, CHARACTER_XP, xp >>> 16);
        wr(c, CHARACTER_XP + 2, xp & 0xffff);
      }
      const hp = rd(m, 0x1a);
      wr(m, 0x1a, hp - damage);
      if (hp < damage && rd(m, 2) !== DEATH_PROGRAM) {
        wr(m, 2, DEATH_PROGRAM);
        wr(m, 4, 0);
        wr(m, 6, 0);
      }
    }
  }

  /** 0xBBBE: what the square does to the monster on it. */
  private sense(m: Uint8Array): void {
    const x = rd(m, 0x12), y = rd(m, 0x14), c = this.w.cell(x, y);
    const by = 4;
    if (c[0]! & 1) {
      // the list of fires lit by spells (0x12172); none are made here
      this.burn(x, y, 2, by, rd(m, 0x18));
    }
    if (c[0]! & 2) this.burn(x, y, 1, by, rd(m, 0x18));
  }

  /** the next quarter going `facing` from `quarter`, and the square that lies in (tables 0x1160A, 0x1161A) */
  private ahead(x: number, y: number, facing: number, quarter: number): { x: number; y: number; quarter: number } {
    const next = this.byte(0x1160a + 4 * facing + quarter) & 0xffff, dir = this.byte(0x1161a + 4 * facing + quarter);
    if (dir === 4) return { x, y, quarter: next };
    return { x: (x + DELTA[dir]![0]) & 0xffff, y: (y + DELTA[dir]![1]) & 0xffff, quarter: next };
  }
  private occupied(x: number, y: number, quarter: number): boolean {
    // the game's loop skips type 0 records
    return this.monsters().some((o) => rd(o, 0) && rd(o, 0x12) === x && rd(o, 0x14) === y && rd(o, 0x18) === quarter);
  }

  /** May the monster step into quarter `to`? (0xD84C..0xDB4A) */
  private blocked(m: Uint8Array, to: { x: number; y: number; quarter: number }): boolean {
    const c = this.w.cell(to.x, to.y);
    const rules = this.kind(rd(m, 0), 6);
    const bit = (byte: number, b: number, rule: number): boolean => !!(c[byte]! & (1 << b)) && !!(rules & (1 << rule));
    if (bit(5, 0, 0) || bit(4, 0, 1) || bit(4, 1, 2) || bit(3, 2, 3) || bit(1, 0, 3) || bit(4, 3, 4) || bit(3, 1, 5) || bit(2, 0, 6) || bit(5, 1, 7) || bit(2, 2, 8)) return true;
    if (bit(5, 7, 9) && this.occupied(to.x, to.y, to.quarter)) return true;
    if (bit(4, 6, 10) && to.x === rd(m, 0x12) && to.y === rd(m, 0x14)) {
      const plane = this.byte(0x1163a + 4 * rd(m, 0x16) + rd(m, 0x18));
      if (plane >= 0) {
        const gate = this.w.gateAt(to.x, to.y);
        if (gate && rd(gate, 8) === plane && !(rd(gate, 6) & 1)) return true;
      }
    }
    if (bit(0, 0, 11) || bit(0, 1, 12)) return true;
    return !!(c[4]! & 0x30);
  }

  private advance(m: Uint8Array, delay: number): void {
    const x = rd(m, 0x12), y = rd(m, 0x14);
    const to = this.ahead(x, y, rd(m, 0x16), rd(m, 0x18));
    if (this.blocked(m, to)) { m[0x10] = 0xff; return; }
    this.w.cell(to.x, to.y)[5]! |= 0x80;
    if (to.x !== x || to.y !== y) {
      if (this.monsters().filter((o) => rd(o, 0) && rd(o, 0x12) === x && rd(o, 0x14) === y).length === 1) this.w.cell(x, y)[5]! &= ~0x80;
    }
    wr(m, 0x12, to.x);
    wr(m, 0x14, to.y);
    wr(m, 0x18, to.quarter);
    wr(m, 0x10, 0);
    wr(m, 6, delay);
  }

  /** 0xDBAA, 0xDC2E, 0xDDB0: is the party `steps` quarters ahead, with nothing in between? */
  private watch(m: Uint8Array, steps: number): void {
    const facing = rd(m, 0x16);
    let at = { x: rd(m, 0x12), y: rd(m, 0x14), quarter: rd(m, 0x18) };
    for (let i = 0; i < steps; i++) {
      at = this.ahead(at.x, at.y, facing, at.quarter);
      if (steps > 1 && this.occupied(at.x, at.y, at.quarter)) { m[0x10] = 0xff; return; }
    }
    if (this.w.cell(at.x, at.y)[2]! & 1) wr(m, 0x10, 0);
    else m[0x10] = 0xff;
  }

  /** 0xE336: a blow at the character who stands on this side. */
  private attack(m: Uint8Array): void {
    const type = rd(m, 0), p = this.w.party;
    let damage = this.kind(type, 0x0c);
    let strength = this.kind(type, 0x10);
    damage = (damage + this.w.random(this.kind(type, 0x0e))) & 0xffff;
    strength = (strength + this.w.random(8)) & 0xffff;
    const side = this.byte(0x1160a + 4 * rd(m, 0x16) + rd(m, 0x18));
    let who = p.order[this.byte(0x1162a + 4 * p.facing + side)]!;
    let c = p.characters[who]!;
    if (!rd(c, CHARACTER_HP)) {
      let other = who;
      // 0xE44E: draw until it is someone else
      for (let n = 0; other === who && n < STEP_LIMIT; n++) other = this.w.random(4) - 1;
      who = other;
      c = p.characters[who]!;
      if (!rd(c, CHARACTER_HP)) { this.w.random(1); return; }
    }
    if (s16(strength) < s16(rd(c, CHARACTER_ARMOUR))) this.events.push({ kind: 'miss', who });
    else if (damage && rd(c, CHARACTER_HP)) {
      const left = s16(rd(c, CHARACTER_HP) - damage);
      wr(c, CHARACTER_HP, left < 0 ? 0 : left);
      this.events.push({ kind: 'hit', who, damage });
    }
    this.w.random(1); // the sound of the blow takes a random byte
  }

  /** 0xE13A: put the last carried thing on the floor. */
  private drop(m: Uint8Array): void {
    let n = rd(m, 0x1c);
    if (!n) { wr(m, 0x10, 0); return; }
    for (let g = 0; rd(this.thing(n), 4) && g < 4096; g++) n = rd(this.thing(n), 4);
    const t = this.thing(n);
    if (rd(t, 2)) wr(this.thing(rd(t, 2)), 4, 0);
    else wr(m, 0x1c, 0);
    wr(t, 6, rd(m, 0x18));
    const cell = this.w.cell(rd(m, 0x12), rd(m, 0x14));
    let last = rd(cell, 6);
    for (let g = 0; last && rd(this.thing(last), 4) && g < 4096; g++) last = rd(this.thing(last), 4);
    if (last) {
      const at = this.thing(last);
      const after = rd(at, 4);
      wr(at, 4, n);
      wr(t, 2, last);
      wr(t, 4, after);
    } else {
      wr(cell, 6, n);
      wr(t, 2, 0);
      wr(t, 4, 0);
    }
    m[0x10] = 0xff;
  }

  private operation(m: Uint8Array, s: Uint8Array): void {
    const op = rd(s, 0), a1 = rd(s, 2), a2 = rd(s, 4);
    const res = (v: number): number => (v & 0x8000 ? rd(m, v & 0x7fff) : v);
    const set = (v: number, x: number): void => wr(m, v & 0x7fff, x);
    const get = (v: number): number => rd(m, v & 0x7fff);
    const jumpTo = (): void => wr(m, 4, (res(a1) - 1) & 0xffff);
    this.w.ran.add(op);
    switch (op) {
      case 7: set(a2, get(a1)); break;
      case 9: set(a2, (get(a1) + get(a2)) & 0xffff); break;
      case 32: if (!m[0x11]) jumpTo(); break;
      case 54: this.advance(m, res(a1)); break;
      case 55: case 56: wr(m, 6, res(a1)); wr(m, 0x16, (rd(m, 0x16) + (op === 55 ? 3 : 1)) & 3); break;
      case 57: this.watch(m, 1); break;
      case 58: this.watch(m, 2); break;
      case 59: this.watch(m, 3); break;
      case 60: {
        const x = rd(m, 0x12), y = rd(m, 0x14), p = this.w.party;
        let way: number, other = 4;
        if (p.x === x) way = y >= p.y ? 0 : 2;
        else if (p.y === y) way = x >= p.x ? 3 : 1;
        else if (x >= p.x) [way, other] = [y >= p.y ? 0 : 2, 3];
        else [way, other] = [y >= p.y ? 0 : 1, y >= p.y ? 1 : 2];
        if (other !== 4 && this.w.randomByte() < 0x80) way = other;
        set(a1, way);
        break;
      }
      case 61: if (res(a1) === rd(m, 0x16)) wr(m, 0x10, 0); else m[0x10] = 0xff; break;
      case 62: {
        const turn = this.byte(0xe12a + 4 * rd(m, 0x16) + res(a1));
        if (!turn) break;
        if (turn === 2 || (turn !== 1 && this.w.randomByte() < 0x80)) m[0x10] = 0xff;
        else wr(m, 0x10, 0);
        break;
      }
      case 63: this.drop(m); break;
      case 65: {
        wr(m, 0, 0);
        const x = rd(m, 0x12), y = rd(m, 0x14);
        if (!this.monsters().some((o) => rd(o, 0) && rd(o, 0x12) === x && rd(o, 0x14) === y)) this.w.cell(x, y)[5]! &= ~0x80;
        break;
      }
      case 66: this.attack(m); break;
      case 67: set(a1, rd(m, 0x12)); set(a2, rd(m, 0x14)); break;
      case 68: set(a1, rd(m, 0x18)); break;
      case 69: set(a1, rd(m, 0x16)); break;
      default: this.w.operation(m, s);
    }
  }

  run(): void {
    const p = this.w.party, code = this.w.files.programs;
    const x0 = Math.max(0, p.x - 7), y0 = Math.max(0, p.y - 7), x1 = p.x + 7, y1 = p.y + 7;
    for (const m of this.monsters()) {
      if (!rd(m, 0)) continue;
      this.sense(m);
      const x = rd(m, 0x12), y = rd(m, 0x14);
      if (x < x0 || x >= x1 || y < y0 || y >= y1) continue;
      for (let n = 0; ; n++) {
        if (rd(m, 6)) { wr(m, 6, rd(m, 6) - 1); break; }
        if (n > STEP_LIMIT) throw new Error(`monster program ${rd(m, 2)} does not wait`);
        const program = rd(m, 2) || this.kind(rd(m, 0), 8);
        const at = rd(code, 4 * program) * 0x10000 + rd(code, 4 * program + 2) + 8 * rd(m, 4);
        this.operation(m, code.subarray(at, at + 8));
        wr(m, 4, (rd(m, 4) + 1) & 0xffff);
      }
    }
  }
}

/** One monster frame on the level `level` the world holds. */
export function monsterFrame(w: Ap2World, level: number): MonsterEvent[] {
  const f = new Frame(w, level);
  f.run();
  return f.events;
}

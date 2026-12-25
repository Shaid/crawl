/**
 * Abandoned Places 2 (Amiga): movement, pits, push squares, gates, wall mechanisms and their programs, on
 * the game's own level data. Ports of `main`, checked against it command by command
 * (`__tests__/world.test.ts`, vectors from `oracle/world.py`). All data (level, programs, items, tables)
 * comes from the user's files at run time.
 *
 * Mechanisms (level list offs[2], 36 bytes): word 0 type (1 plate, 2 wall switch, 3 lever, 5), word 2
 * program number in `button.dat`, word 4 next step, word 6 delay, bytes 16/17 compare results, byte 18
 * bits 0 down, 1 handled, 2 changed; word 0x14 plate condition bits (bit 4 also: needs a key), words 0x16,
 * 0x18 square, 0x1A wall side, 0x1C variant, 0x1E plate weight, 0x20 key item, 0x22 missile kind. Programs
 * read and write the record's words as variables. Each step is 8 bytes: operation and three operands, an
 * operand with bit 15 naming a variable.
 *
 * Items and chests are in items.ts, monsters in monsters.ts. Not covered: missile flight (a program may create one), damage,
 * fall damage, the party's characters beyond their item places.
 */

export interface Ap2Files {
  level: Uint8Array;     // dng_NN.dat
  programs: Uint8Array;  // button.dat
  items: Uint8Array;     // item.dat, 10 bytes per thing: description, ?, next, quadrant; changed in place
  itemDesc: Uint8Array;  // itemdesc.dat, 76 bytes per description, word 8 weight
  random: Uint8Array;    // rnd.dat
  main: Uint8Array;      // hunk file (for two tables)
}
/** What belongs to the party rather than to the level. */
export interface Party {
  x: number; y: number; facing: number;
  held: number;          // thing number on the pointer, 0 none
  levitating: boolean;
  flags: Uint16Array;    // 64 words of game flags (0x8B50)
  characters: Uint8Array[]; // four records; item places are word offsets listed at 0x11566 and on
  order: number[];       // the three words at 0x8108
  rnd: number;
}
export type Ap2Event =
  | { kind: 'level'; level: number } | { kind: 'message'; id: number } | { kind: 'refused'; id: number }
  | { kind: 'special'; what: 'teleporter-flag' }
  /** a message with a parameter (items.ts) */
  | { kind: 'say'; id: number; param: number };

const rd = (b: Uint8Array, o: number): number => (b[o] << 8) | b[o + 1];
const rd32 = (b: Uint8Array, o: number): number => rd(b, o) * 0x10000 + rd(b, o + 2);
const wr = (b: Uint8Array, o: number, v: number): void => { b[o] = (v >>> 8) & 0xff; b[o + 1] = v & 0xff; };
const DELTA: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const MECHANISM_BYTES = 36;
/** A program that never waits would hang the game. */
const STEP_LIMIT = 1000;

export class Ap2World {
  readonly files: Ap2Files;
  readonly party: Party;
  readonly level: Uint8Array;
  readonly w: number;
  readonly h: number;
  private readonly off: number[];
  readonly items: Uint8Array;
  /** Missiles the programs started, 32 bytes each (the game's list at 0x96BA). */
  readonly missiles: Uint8Array;
  events: Ap2Event[] = [];
  /** Program operations run so far (for test coverage). */
  readonly ran = new Set<number>();
  /** push squares act every second frame */
  pushPhase = 0;

  constructor(files: Ap2Files, party: Party, missileSlots = 32) {
    this.files = files;
    this.party = party;
    this.level = files.level.slice();
    this.items = files.items; // changed in place: the things are one store for all levels
    this.w = rd(this.level, 0);
    this.h = rd(this.level, 2);
    this.off = Array.from({ length: 10 }, (_, i) => rd32(this.level, 4 + 4 * i));
    this.missiles = new Uint8Array(32 * missileSlots + 2);
    wr(this.missiles, 32 * missileSlots, 0xffff);
    this.enter();
  }

  /** 0x9402: what the level reader resets, on every entry. */
  enter(): void {
    for (const m of this.mechanisms()) {
      if (rd(m, 0) !== 5) continue;
      m[18] = (m[18] & ~5) | 2;
      wr(m, 4, 0);
      wr(m, 6, 0);
    }
  }

  private *records(list: number, size: number): Generator<Uint8Array> {
    for (let at = this.off[list]; ; at += size) {
      const type = rd(this.level, at);
      if (type & 0x8000) return;
      yield this.level.subarray(at, at + size);
    }
  }
  /** Live views of the level for drawing: the grid and the gate records. */
  grid(): Uint8Array { return this.level.subarray(this.off[0], this.off[0] + 8 * this.w * this.h); }
  gateRecords(): Uint8Array[] { return [...this.records(4, 10)].filter((g) => rd(g, 0)); }
  mechanisms(): Uint8Array[] { return [...this.records(2, MECHANISM_BYTES)]; }
  monsterRecords(): Uint8Array[] { return [...this.records(1, 30)]; }
  chestRecords(): Uint8Array[] { return [...this.records(8, 12)]; }
  cell(x: number, y: number): Uint8Array {
    const at = this.off[0] + 8 * (((y << 16 >> 16) * this.w + (x << 16 >> 16)));
    return this.level.subarray(at, at + 8);
  }

  /** 0x34C6: the next byte of `rnd.dat`. */
  randomByte(): number {
    this.party.rnd = (this.party.rnd + 1) & 0x1ff;
    return this.files.random[this.party.rnd];
  }
  /** 1..n */
  random(n: number): number {
    return ((this.randomByte() * n) >>> 8) + 1;
  }

  // ---- movement ----
  turn(by: 1 | -1): void { this.party.facing = (this.party.facing + by) & 3; }
  /** The movement buttons: forward, back, strafe (`rel` = 0, 2, 3, 1 quarter turns from the facing). */
  step(rel: 0 | 1 | 2 | 3): void {
    const [dx, dy] = DELTA[(this.party.facing + rel) & 3];
    this.stepTo(this.party.x + dx, this.party.y + dy);
  }
  /** 0x9A12. */
  stepTo(x: number, y: number): void {
    const p = this.party;
    const from = this.cell(p.x, p.y), to = this.cell(x, y);
    const refuse = (): void => { this.events.push({ kind: 'refused', id: 4 }); };
    if (to[5] & 0x81 || to[3] & 6 || to[1] & 1) return refuse();
    if (to[4] & 0x30) {
      const kind = to[4] & 0x10 ? 2 : 1;
      for (const s of this.records(7, 12)) {
        if (rd(s, 0) !== kind || rd(s, 2) !== x || rd(s, 4) !== y) continue;
        this.travel(from, rd(s, 6), rd(s, 8), rd(s, 10));
        return;
      }
      return;
    }
    if (to[4] & 0x40) {
      for (const g of this.records(4, 10)) {
        if (!rd(g, 0) || rd(g, 2) !== x || rd(g, 4) !== y) continue;
        if (!(g[7] & 1)) return refuse();
        break;
      }
    }
    from[2] &= ~1;
    to[2] |= 1;
    p.x = x;
    p.y = y;
  }
  /** Stairs and pits: the other level is loaded, then the party stands on its square there. */
  private travel(from: Uint8Array, x: number, y: number, level: number): void {
    from[2] &= ~1;
    this.events.push({ kind: 'level', level });
    this.cell(x, y)[2] |= 1;
    this.party.x = x;
    this.party.y = y;
  }
  /** 0xBE98, run every second frame: a push square moves the party on (byte 3 bits 4..7 = N, E, S, W). */
  push(): void {
    const c = this.cell(this.party.x, this.party.y);
    const dir = [0x10, 0x20, 0x40, 0x80].findIndex((bit) => c[3] & bit);
    if (dir < 0) return;
    this.stepTo(this.party.x + DELTA[dir][0], this.party.y + DELTA[dir][1]);
  }
  /** 0xB8C2: a floor pit under the party, or, while levitating, a hole above it. */
  pit(): void {
    const p = this.party;
    const c = this.cell(p.x, p.y);
    const type = p.levitating ? 2 : 1;
    if (!(c[4] & (type === 1 ? 8 : 4))) return;
    for (const r of this.records(6, 14)) {
      if (rd(r, 0) !== type || rd(r, 2) !== p.x || rd(r, 4) !== p.y) continue;
      if (type === 1) this.random(20); // the fall damage roll (not applied here)
      this.travel(c, rd(r, 6), rd(r, 8), rd(r, 10));
      return;
    }
  }
  /** 0xC530: a moving gate counts its animation frame (high byte of the state word). */
  gates(): void {
    for (const g of this.records(4, 10)) {
      if (!rd(g, 0)) continue;
      let frame = g[6];
      if (!frame) continue;
      if (g[7] & 1) frame = frame + 1 < 9 ? frame + 1 : 0;
      else frame = Math.max(0, frame - 1);
      g[6] = frame;
    }
  }

  // ---- mechanisms ----
  private thing(n: number): number { return 10 * n; }
  /** 0x11482: weight of a pile. */
  private weight(n: number): number {
    let w = 0;
    for (let guard = 0; n && guard < 4096; guard++) {
      const at = this.thing(n);
      w = (w + rd(this.files.itemDesc, 76 * rd(this.items, at) + 8)) & 0xffff;
      n = rd(this.items, at + 4);
    }
    return w;
  }
  /** 0xFD42 for every plate: is it pressed, and did that change. */
  plates(): void {
    for (const m of this.records(2, MECHANISM_BYTES)) {
      if (rd(m, 0) !== 1) continue;
      const c = this.cell(rd(m, 0x16), rd(m, 0x18));
      const mask = rd(m, 0x14);
      let down = false;
      if (mask & 1 && !this.party.levitating && c[2] & 1) down = true;
      if (mask & 2 && c[5] & 0x80) down = true;
      if (mask & 4 && this.weight(rd(c, 6)) >= rd(m, 0x1e)) down = true;
      if (mask & 8 && c[3] & 4) down = true;
      if (mask & 16) {
        for (let n = rd(c, 6), g = 0; n && g < 4096; n = rd(this.items, this.thing(n) + 4), g++) {
          if (rd(this.items, this.thing(n)) === rd(m, 0x20)) down = true;
        }
      }
      if (mask & 32 && c[5] & 0x10) {
        for (let at = 0; !(this.missiles[at] & 0x80); at += 32) {
          const r = this.missiles.subarray(at, at + 32);
          if (rd(r, 0) && rd(r, 0x12) === rd(m, 0x16) && rd(r, 0x14) === rd(m, 0x18) && rd(r, 0) === rd(m, 0x22)) down = true;
        }
      }
      if (mask & 64 && c[5] & 0x20) down = true;
      if (mask & 128 && c[5] & 1) down = true;
      if (down) {
        if (!(m[18] & 1)) m[18] |= 1 | 4;
      } else if (m[18] & 1) m[18] = (m[18] & ~1) | 4;
    }
  }
  private toggle(m: Uint8Array): void { m[18] = (m[18] | 4) ^ 1; }
  private ahead(): [number, number] {
    const [dx, dy] = DELTA[this.party.facing];
    return [(this.party.x + dx) & 0xffff, (this.party.y + dy) & 0xffff];
  }
  private keyFits(m: Uint8Array): 'yes' | 'none' | 'wrong' {
    const p = this.party;
    if (!p.held) return 'none';
    if (rd(this.items, this.thing(p.held)) !== rd(m, 0x20)) return 'wrong';
    p.held = 0;
    wr(m, 0x20, 0);
    return 'yes';
  }
  /** A click on a plain wall switch (0xFA0C): on the party's square, facing it. */
  clickSwitch(): void {
    const p = this.party;
    for (const m of this.records(2, MECHANISM_BYTES)) {
      if (rd(m, 0) === 2 && rd(m, 0x16) === p.x && rd(m, 0x18) === p.y && rd(m, 0x1a) === p.facing && rd(m, 0x1c) === 0) {
        this.toggle(m);
        return;
      }
    }
  }
  /** A click on a keyhole switch (0xF948, variant 1). */
  clickKeyhole(): void {
    const p = this.party;
    for (const m of this.records(2, MECHANISM_BYTES)) {
      if (!(rd(m, 0) === 2 && rd(m, 0x16) === p.x && rd(m, 0x18) === p.y && rd(m, 0x1a) === p.facing && rd(m, 0x1c) === 1)) continue;
      if (rd(m, 0x14) & 16) {
        const fit = this.keyFits(m);
        if (fit === 'wrong') this.events.push({ kind: 'refused', id: 2 });
        if (fit !== 'yes') return;
      }
      this.toggle(m);
      return;
    }
  }
  /** A click on a gate lever in front (0xFA84). */
  clickLever(): void {
    const [x, y] = this.ahead();
    for (const m of this.records(2, MECHANISM_BYTES)) {
      if (!(rd(m, 0) === 3 && rd(m, 0x16) === x && rd(m, 0x18) === y)) continue;
      if (rd(m, 0x14) & 16) {
        const fit = this.keyFits(m);
        if (fit === 'wrong') this.events.push({ kind: 'refused', id: 2 });
        if (fit !== 'yes') return;
      }
      this.toggle(m);
      return;
    }
  }

  // ---- programs (0xBA62) ----
  run(): void {
    const code = this.files.programs;
    for (const m of this.records(2, MECHANISM_BYTES)) {
      if (!rd(m, 0)) continue;
      for (let n = 0; ; n++) {
        if (rd(m, 6)) { wr(m, 6, rd(m, 6) - 1); break; }
        if (n > STEP_LIMIT) throw new Error(`program ${rd(m, 2)} does not wait`);
        const at = rd32(code, 4 * rd(m, 2)) + 8 * rd(m, 4);
        this.operation(m, code.subarray(at, at + 8));
        wr(m, 4, rd(m, 4) + 1);
      }
    }
  }

  /** One program step on a record (a mechanism, or a monster: monsters.ts). */
  operation(m: Uint8Array, s: Uint8Array): void {
    const op = rd(s, 0), a1 = rd(s, 2), a2 = rd(s, 4), a3 = rd(s, 6);
    const res = (v: number): number => (v & 0x8000 ? rd(m, v & 0x7fff) : v);
    this.ran.add(op);
    const set = (v: number, x: number): void => wr(m, v & 0x7fff, x);
    const get = (v: number): number => rd(m, v & 0x7fff);
    const compare = (d0: number, d1: number): void => { m[16] = d0 !== d1 ? 0xff : 0; m[17] = d0 < d1 ? 0xff : 0; };
    const jump = (): void => wr(m, 4, (res(a1) - 1) & 0xffff);
    const p = this.party;
    switch (op) {
      case 1: set(a2, a1); break;
      case 2: compare(get(a2), a1); break;
      case 3: set(a2, (get(a2) + a1) & 0xffff); break;
      case 8: compare(get(a2), get(a1)); break; // the operands the other way round
      case 13: wr(m, 0, 0); wr(m, 6, 1); break;
      case 14: wr(m, 6, res(a1)); break;
      case 15: set(a2, this.random(res(a1)) & 0xffff); break;
      case 16: {
        if (!(m[18] & 4)) { wr(m, 4, (rd(m, 4) - 1) & 0xffff); wr(m, 6, 1); m[18] &= ~2; break; }
        m[18] = (m[18] & ~4) | 2;
        let v = res(a1);
        if (m[18] & 1) v = a2 & 0x8000 ? get(a2) : a2;
        wr(m, 4, (v - 1) & 0xffff);
        break;
      }
      case 20: set(a1, rd(m, 0x16)); set(a2, rd(m, 0x18)); break;
      case 25: m[16] = p.flags[res(a2)] & (1 << (res(a1) & 31)) ? 0xff : 0; break;
      case 26: p.flags[res(a2)] &= ~(1 << (res(a1) & 31)); break;
      case 27: p.flags[res(a2)] |= 1 << (res(a1) & 31); break;
      case 29: jump(); break;
      case 30: if (!m[16]) jump(); break;
      case 31: if (m[16]) jump(); break;
      case 33: if (m[17]) jump(); break;
      case 35: set(a2, p.flags[res(a1)]); break;
      case 36: p.flags[res(a2)] = res(a1); break;
      case 39: case 45: case 46: {
        const c = this.cell(res(a1), res(a2));
        const [byte, bit] = op === 39 ? [5, 1] : op === 45 ? [0, 1] : [0, 2];
        const mode = res(a3);
        if (mode === 0) c[byte] &= ~bit;
        else if (mode === 1) c[byte] |= bit;
        else if (mode === 2) c[byte] ^= bit;
        break;
      }
      case 47: this.gate(res(a1), res(a2), res(a3)); break;
      case 48: case 49: {
        const c = this.cell(res(a1), res(a2));
        c[1] &= ~0x0e;
        if (op === 49) { c[1] &= ~1; break; }
        c[1] |= 1 | ((res(a3) & 7) << 1);
        break;
      }
      case 51: this.missile(res(a1), res(a2), res(a3)); break;
      case 80:
        if (p.x === res(a1) && p.y === res(a2)) {
          const how = res(a3);
          p.facing = (p.facing + (how === 0 ? 2 : how === 1 ? 1 : 3)) & 3;
        }
        break;
      case 81: {
        if (rd(m, 0x16) !== p.x || rd(m, 0x18) !== p.y) break;
        this.cell(p.x, p.y)[2] &= ~1;
        const x = res(a1), y = res(a2), facing = res(a3);
        p.x = x;
        p.y = y;
        this.cell(x, y)[2] |= 1;
        if (facing !== 4) p.facing = facing;
        break;
      }
      case 83: this.events.push({ kind: 'message', id: res(a1) }); break;
      case 84: {
        const found = this.find(res(a1), res(a2));
        if (found) wr(m, 16, 0);
        else m[16] = 0xff;
        break;
      }
      case 85: {
        const who = res(a1);
        const found = this.find(who, res(a2));
        if (!found) break;
        const c = p.characters[who];
        const thing = rd(c, found.offset);
        wr(c, found.offset, 0);
        this.items.fill(0, this.thing(thing), this.thing(thing) + 10);
        break;
      }
      case 86: this.events.push({ kind: 'special', what: 'teleporter-flag' }); break;
      default: throw new Error(`program operation ${op} is not ported`);
    }
  }
  /** 0x114EA: the first of a character's places that holds a thing with that description. */
  private find(who: number, description: number): { offset: number } | null {
    const main = this.files.main;
    for (let at = 0x20 + 0x11566; !(main[at] & 0x80); at += 2) {
      const offset = rd(main, at);
      const thing = rd(this.party.characters[who], offset);
      if (description ? rd(this.items, this.thing(thing)) === description : !thing) return { offset };
    }
    return null;
  }
  /** The gate record standing on a square. */
  gateAt(x: number, y: number): Uint8Array | null {
    return this.gateRecords().find((g) => rd(g, 2) === x && rd(g, 4) === y) ?? null;
  }
  private gate(x: number, y: number, mode: number): void {
    for (const g of this.records(4, 10)) {
      if (!rd(g, 0) || rd(g, 2) !== x || rd(g, 4) !== y) continue;
      let low = g[7] & 15, frame = g[6];
      const open = low & 1;
      const close = mode === 0 || (mode === 3 && open);
      if (mode > 3 || (close ? !open : open)) return;
      if (close) { frame = frame || 8; if (!g[6]) low |= 0x10; low &= ~1; } else { frame = frame || 1; low |= 1; }
      g[6] = frame;
      g[7] = low;
      return;
    }
  }
  /** 0x11020: a program starts a missile. */
  private missile(x: number, y: number, how: number): void {
    const kind = (how & 0xf0) >> 4;
    const t = this.files.main.subarray(0x20 + 0x11d12 + 0x1a * kind);
    for (let at = 0; ; at += 32) {
      if (this.missiles[at] & 0x80) return;
      const r = this.missiles.subarray(at, at + 32);
      if (rd(r, 0)) continue;
      r.fill(0, 4, 0x12);
      wr(r, 0, kind);
      wr(r, 2, rd(t, 0x12));
      [x, y, how & 3, (how & 0xc) >> 2].forEach((v, i) => wr(r, 0x12 + 2 * i, v));
      wr(r, 0x1a, rd(t, 0x14));
      wr(r, 0x1c, rd(t, 0x16));
      wr(r, 0x1e, 4);
      this.cell(x, y)[5] |= 0x10;
      return;
    }
  }

  /** One frame, in the order of the game's loop; push squares act every second frame. */
  tick(stopAtTravel = false): void {
    this.plates();
    this.gates();
    this.pit();
    // the game loads the new level inside the pit routine, so the rest of its frame runs there
    if (stopAtTravel && this.events.some((e) => e.kind === 'level')) return;
    this.run();
    this.pushPhase ^= 1;
    if (!this.pushPhase) this.push();
  }
}

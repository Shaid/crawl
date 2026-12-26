/**
 * The rules of the character maker, `CHARGEN/CHGEN.EXE` (a real-mode program of its own): what the race, class and
 * alignment menus offer, the dice, the ability editor's bounds, the gear and spells a party starts with, and the party
 * file it writes (CREATE.SAV, which the game reads with its party-file natives). Every function works on a byte image
 * of that program's data segment at its own offsets and is compared with it under Unicorn
 * (`chargen_oracle/chargen.py`). The tables come from the user's program at export; none is written here.
 */
export const DS = {
  raceAdjust: 0x13e, classLevels: 0x186, raceMin: 0x1c2, raceMax: 0x20a, classMin: 0x252, raceMask: 0x30e,
  classMask: 0x326, gearPointers: 0x496, gearList: 0x4a6, slotOrder: 0x600, header: 0x62e, hpShare: 0x868,
  strMaxed: 0x877, classFlags: 0x93a, dieFaces: 0x15d8, dieLimit: 0x15de, dieFixed: 0x15e4, classDie: 0x16a0,
  dexAc: 0x1726, conBonus: 0x1757, xpPointers: 0x1888, seed: 0x1ca6, types: 0x311b, items: 0x3527,
  records: 0x5912, gap: 0x58b6, max: 0x6128, min: 0x6148, member: 0x6168,
} as const;
export const REC = 0x159, MEMBERS = 6, ITEMS = 600, ITEM = 14;
/** offsets in a member's record; abilities and hit points are kept twice */
export const C = {
  number: 0, flags: 1, name: 2, str: 0x0d, strPercent: 0x0f, int: 0x11, con: 0x17, hp: 0x1b, hpMax: 0x1d, ac: 0x1f,
  sexRace: 0x21, cls: 0x22, alignment: 0x23, portrait: 0x24, food: 0x25, level: 0x26, xp: 0x29,
  clericSpells: 0x89, mageSpells: 0xd9, inventory: 0xdd,
} as const;

export class Maker {
  readonly m: Uint8Array;
  private readonly d: DataView;
  constructor(memory: Uint8Array) { this.m = memory; this.d = new DataView(memory.buffer, memory.byteOffset, memory.byteLength); }
  u8(a: number): number { return this.m[a]!; }
  s8(a: number): number { return this.d.getInt8(a); }
  u16(a: number): number { return this.d.getUint16(a, true); }
  s16(a: number): number { return this.d.getInt16(a, true); }
  u32(a: number): number { return this.d.getUint32(a, true); }
  w8(a: number, v: number): void { this.m[a] = v & 0xff; }
  w16(a: number, v: number): void { this.d.setUint16(a, v & 0xffff, true); }
  w32(a: number, v: number): void { this.d.setUint32(a, v >>> 0, true); }
  at(c: number): number { return DS.records + REC * c; }

  /** Borland's rand */
  rand(): number {
    const s = Number((BigInt(this.u32(DS.seed)) * 0x15a4e35n + 1n) & 0xffffffffn);
    this.w32(DS.seed, s);
    return (s >>> 16) & 0x7fff;
  }
  /** 1a38:0522: `times` rolls of 1..pips plus `bonus`, all signed bytes; the dice divide by 0x8000 */
  roll(times: number, pips: number, bonus: number): number {
    times = (times << 24) >> 24; pips = (pips << 24) >> 24; bonus = (bonus << 24) >> 24;
    let sum = 0;
    if (times > 0 && pips > 0) for (let i = 0; i < times; i++) {
      let r = Math.trunc((this.rand() * pips) / 0x8000) + 1;
      if (pips < r) r -= pips;
      sum = (sum + r) & 0xffff;
    }
    return (sum + bonus) & 0xffff;
  }

  /** 6000:2037: the classes (a bit each) a sex-and-race number may take; beside an evil member no paladin */
  classesFor(sexRace: number): number {
    const evil = [0, 1, 2, 3].some(c => this.u8(this.at(c) + C.name) !== 0 && this.s8(this.at(c) + C.alignment) >= 6);
    return (this.u32(DS.raceMask + 4 * (sexRace >> 1)) & (evil ? 0xfffffffb : 0xffffffff)) >>> 0;
  }
  /** 6000:220e: the alignments of a class; beside a paladin no evil one */
  alignmentsFor(cls: number): number {
    const paladin = [0, 1, 2, 3].some(c => this.u8(this.at(c) + C.name) !== 0 && this.u8(this.at(c) + C.cls) === 2);
    return (this.u32(DS.classMask + 4 * cls) & (paladin ? 0xfffffe3f : 0xffffffff)) >>> 0;
  }

  /** 6000:1e52: the current member's ability limits, into the program's two tables */
  limits(): void {
    const o = this.at(this.u16(DS.member)), race = this.s8(o + C.sexRace) >> 1, cls = this.s8(o + C.cls);
    for (let k = 0; k < 6; k++) {
      const byRace = this.s16(DS.raceMin + 12 * race + 2 * k), byClass = this.s16(DS.classMin + 12 * cls + 2 * k);
      this.w16(DS.min + 2 * k, byClass > byRace ? byClass : byRace);
      this.w16(DS.max + 2 * k, this.u16(DS.raceMax + 12 * race + 2 * k));
      if (this.u8(DS.strMaxed + cls)) this.w16(DS.max, 0x12);
    }
  }

  /** 1af9:007c: the die of a class's n-th level column, 0xff for none */
  private die(cls: number, n: number): number { return this.s8(DS.classDie + 3 * cls + n); }
  private conBonus(cls: number, con: number): number {
    let b = this.s8(DS.conBonus + con);
    if (b > 2 && !(this.u8(DS.classFlags + cls) & 0x31)) b = 2;
    return b;
  }
  /** 1af9:05da: the experience for a level; the tables lie where the program's far pointers say (`far`) */
  private experience(cls: number, column: number, level: number, far: (seg: number, off: number) => number): number {
    const die = this.die(cls, column);
    if (die === -1) return 0xffffffff;
    const p = DS.xpPointers + 4 * die, seg = this.u16(p + 2), off = (this.u16(p) + 4 * level - 4) & 0xffff;
    let v = 0;
    for (let i = 3; i >= 0; i--) v = v * 256 + far(seg, (off + i) & 0xffff);
    return v >>> 0;
  }
  /** 1af9:02c1: the hit points the columns in `mask` give at the n-th time a level is counted */
  private levelHits(c: number, mask: number, n: number): number {
    const o = this.at(c), cls = this.s8(o + C.cls), bonus = this.conBonus(cls, this.s8(o + C.con));
    let sum = 0;
    for (let i = 0; i < 3; i++) {
      if (!(mask & (1 << i))) continue;
      const die = this.die(cls, i);
      sum = (sum + (this.s8(DS.dieLimit + die) >= ((n << 24) >> 24)
        ? this.roll(1, this.u8(DS.dieFaces + die), 0) : this.s8(DS.dieFixed + die)) + bonus) & 0xffff;
    }
    sum = Math.trunc(((sum << 16) >> 16) / this.s8(DS.hpShare + cls));
    return sum < 1 ? 1 : sum;
  }

  /** 6000:1bcd: roll member `c`, whose sex-and-race and class are set (`limits` goes by the current member) */
  rollCharacter(c: number, far: (seg: number, off: number) => number): void {
    const o = this.at(c), cls = this.s8(o + C.cls), race = this.s8(o + C.sexRace) >> 1;
    for (let i = 0; i < 3; i++) {
      this.w8(o + C.level + i, this.u8(DS.classLevels + 4 * cls + i));
      this.w32(o + C.xp + 4 * i, this.experience(cls, i, this.s8(o + C.level + i), far));
    }
    this.limits();
    const v: number[] = [];
    for (let k = 0; k < 6; k++) {
      let low = 10, sum = 0;
      for (let i = 0; i < 4; i++) {
        const d = this.roll(1, 6, 0);
        sum += d;
        if (d < low) low = d;
      }
      let a = ((((sum - low) << 24) >> 24) + this.u16(DS.raceAdjust + 12 * race + 2 * k)) & 0xffff;
      const s16 = (x: number): number => (x << 16) >> 16;
      if (s16(a) < this.s16(DS.min + 2 * k)) a = this.u16(DS.min + 2 * k);
      if (k === 0 && a === 0x12) a = (a | (this.roll(1, 100, 0) << 8)) & 0xffff;
      if (s16(a) > this.s16(DS.max + 2 * k)) a = this.u16(DS.max + 2 * k);
      v.push(a);
    }
    for (const at of [C.str, C.str + 1]) this.w8(o + at, v[0]!);
    for (const at of [C.strPercent, C.strPercent + 1]) this.w8(o + at, v[0]! >> 8);
    for (let k = 1; k < 6; k++) for (const at of [C.int + 2 * (k - 1), C.int + 2 * (k - 1) + 1]) this.w8(o + at, v[k]!);
    this.w8(o + C.ac, this.u8(DS.dexAc + 2 * ((v[3]! << 24) >> 24)) + 10);
    this.w16(o + C.hp, 0);
    for (let i = 0; i < 3; i++) for (let n = 0; n < this.s8(o + C.level + i); n++) this.w16(o + C.hp, this.u16(o + C.hp) + this.levelHits(c, 1 << i, n));
    this.w16(o + C.hpMax, this.u16(o + C.hp));
  }

  /** 1af9:0413 (`most`) and 1af9:04ce: the bounds the ability editor keeps hit points between */
  hitBounds(cls: number, con: number, levels: number[], most: boolean): number {
    const bonus = this.conBonus(cls, (con << 24) >> 24);
    let sum = 0;
    for (let i = 0; i < 3; i++) {
      const die = this.die(cls, i);
      if (die === -1) continue;
      const level = (levels[i]! << 24) >> 24, limit = this.s8(DS.dieLimit + die), n = limit <= level ? limit : level;
      let h = most ? n * this.s8(DS.dieFaces + die) : n;
      if (level > n) h += this.s8(DS.dieFixed + die) * (level - n);
      if (most || bonus > 0) h += level * bonus;
      sum = (sum + h) & 0xffff;
    }
    return (Math.trunc(((sum << 16) >> 16) / this.s8(DS.hpShare + cls))) & 0xffff;
  }

  /** 62fa:025c: a free item record with a copy of record `proto`; 0 when there is none */
  private copyItem(proto: number): number {
    const empty = (i: number): boolean => this.s16(DS.items + ITEM * i + 6) === -1;
    if (empty(proto)) return 0;
    for (let i = 1; i < ITEMS; i++) if (empty(i)) {
      this.m.copyWithin(DS.items + ITEM * i, DS.items + ITEM * proto, DS.items + ITEM * (proto + 1));
      return i;
    }
    return 0;
  }
  private type(item: number): number { return DS.types + 16 * this.s8(DS.items + ITEM * item + 4); }
  /** 6286:00a8: give a member an identified copy of `proto`; `value` -1 keeps its own; into `slot`, else the pack */
  private give(c: number, proto: number, value: number, slot: number): void {
    if (proto <= 0) return;
    const item = this.copyItem(proto), r = DS.items + ITEM * item;
    this.w8(r + 2, this.u8(r + 2) | 0x40);
    if (value !== -1) this.w8(r + 13, value);
    if ((this.u16(this.type(item) + 10) & 0x7f) < 4 && value !== 0) this.w8(r + 2, this.u8(r + 2) | 0x80);
    const at = (s: number): number => this.at(c) + C.inventory + 2 * s;
    if (!this.u16(at(slot))) this.w16(at(slot), item);
    else for (let s = 2; s < 16; s++) if (!this.u16(at(s))) { this.w16(at(s), item); break; }
  }

  /** 62fa:0000 */
  private allowed(c: number, item: number): number {
    return item ? this.u8(this.type(item) + 1) & this.u8(DS.classFlags + this.s8(this.at(c) + C.cls)) : 1;
  }
  /** 62fa:004b with its second argument set: whether what the second hand holds counts */
  private shieldCounts(c: number): boolean {
    const o = this.at(c) + C.inventory, right = this.u16(o), left = this.u16(o + 2);
    if (right && this.s8(this.type(right) + 2) === 2) return false;
    if (!left) return true;
    const kind = this.u16(this.type(left) + 10) & 0x7f;
    if (kind > 0 && kind < 4 && this.s8(this.type(left) + 2) !== 0) return false;
    return this.allowed(c, left) !== 0;
  }
  /** 62fa:02d7: the armour class of what a member wears */
  armorClass(c: number): void {
    const o = this.at(c), inv = (s: number): number => this.u16(o + C.inventory + 2 * s);
    this.w8(o + C.ac, this.u16(DS.dexAc + 2 * this.s8(o + 0x15)) + 10);
    for (let i = 0; i < 4; i++) {
      const item = inv(this.s8(DS.slotOrder + i));
      if (!item || (i === 2 && !this.shieldCounts(c))) continue;
      const t = this.type(item), type = this.s8(DS.items + ITEM * item + 4);
      if (this.u16(t + 10) & 0x7f) continue;
      if (!(this.u8(t + 1) & this.u8(DS.classFlags + this.s8(o + C.cls)))) continue;
      if (i >= 1 && i <= 2 && type !== 0x1b && type !== 0x39) continue;
      this.w8(o + C.ac, this.u8(o + C.ac) + this.u8(t) - this.u8(DS.items + ITEM * item + 13));
    }
    if (this.u8(DS.items + ITEM * inv(17) + 13) === 0) {
      const ring = (item: number): number => (item && !(this.u16(this.type(item) + 10) & 0x7f) ? this.s8(DS.items + ITEM * item + 13) : 0);
      this.w8(o + C.ac, this.u8(o + C.ac) - Math.max(ring(inv(25)), ring(inv(26))));
    }
    if (this.s8(o + C.ac) < -10) this.w8(o + C.ac, 0xf6);
  }

  /** 6286:016c: what a party of four sets out with */
  startingGear(far: (seg: number, off: number) => number): void {
    for (let c = 0; c < 4; c++) {
      const o = this.at(c), cls = this.s8(o + C.cls);
      this.w8(o + C.flags, 1);
      this.w8(o + C.food, 100);
      this.w8(o + C.number, c);
      const pointer = DS.gearPointers + 4 * this.u16(DS.gearList + 2 * cls), seg = this.u16(pointer + 2);
      let p = this.u16(pointer);
      const word = (a: number): number => ((far(seg, a) | (far(seg, a + 1) << 8)) << 16) >> 16;
      const pick = (this.roll(1, far(seg, p), -1) << 16) >> 16;
      p += 2 + 12 * pick;
      for (let i = 0; i < 2 && word(p) !== -1; i++, p += 6) this.give(c, word(p), word(p + 2), word(p + 4));
      const flags = this.s8(DS.classFlags + cls), coin = this.roll(1, 2, -1) !== 0, dwarf = (this.s8(o + C.sexRace) >> 1) === 3;
      let weapon: number, plus = 0;
      if (flags & 0x31) {
        if (dwarf) { weapon = 0x16; plus = 1; } else if (coin) weapon = 0x22; else { weapon = 5; plus = 1; }
      } else if (flags & 4) { weapon = 0x1a; if (coin) plus = 1; }
      else if (flags & 8) { plus = 1; weapon = dwarf ? 0x16 : 5; }
      else if (coin) { weapon = 4; plus = 1; }
      else weapon = 3;
      this.give(c, weapon, plus || 1, 0);
      this.give(c, 10, -1, 2);
      this.give(c, 10, -1, 2);
      this.give(c, 0x18, 2, 2);
      if (flags & 2) { this.give(c, 7, -1, 1); this.give(c, 0x15, 4, 2); this.give(c, 0x15, 0xd, 2); }
      if (flags & 0x14) { this.give(c, cls === 2 ? 0x1b : 8, -1, 1); this.give(c, 0x14, 0x31, 1); }
      if (flags & 8) this.give(c, 6, -1, 1);
      if (c === 0) this.give(c, 0x5d, -1, 2);
      this.armorClass(c);
    }
  }
  /** 6286:0454: the spells a caster starts with */
  firstSpells(): void {
    for (let c = 0; c < 4; c++) {
      const o = this.at(c), flags = this.u8(DS.classFlags + this.s8(o + C.cls));
      if (flags & 2) this.w32(o + C.mageSpells, 0x00081cb6);
      if (flags & 0x14) this.w8(o + C.clericSpells, 0x1d);
    }
  }
  /** 6286:04b4: abilities and hit points as rolled become the ones to return to */
  settle(): void {
    for (let c = 0; c < 4; c++) {
      const o = this.at(c);
      for (let k = C.str; k <= 0x19; k += 2) this.w8(o + k + 1, this.u8(o + k));
      this.w16(o + C.hpMax, this.u16(o + C.hp));
    }
  }

  /**
   * 62fa:074d: the party file as far as the game's natives read it (header, six records, a gap of 0x5c, the items).
   * The program writes more behind the items, which nothing in the game reads; the remake writes none of it.
   */
  partyFile(): Uint8Array {
    const parts = [[DS.header, 0x14], [DS.records, REC * MEMBERS], [DS.gap, 0x5c], [DS.items, ITEM * ITEMS]] as const;
    const out = new Uint8Array(parts.reduce((n, p) => n + p[1], 0));
    let at = 0;
    for (const [from, n] of parts) { out.set(this.m.subarray(from, from + n), at); at += n; }
    return out;
  }
}

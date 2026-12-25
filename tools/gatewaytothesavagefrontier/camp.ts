/**
 * Gateway to the Savage Frontier (Amiga): camp. Ports of the clock with its
 * effect expiry (image 0x1298C, 0x12702), resting (0x131A4), the time a rest
 * needs (0x10396), what can be memorised (0x3C042, 0x1052E, the sorted list
 * 0x10A72) and casting outside combat (0x3CFAA with the healing routines and the
 * common effect routine 0x3CD54), checked against the game's own routines under
 * Unicorn (oracle/camp.py, vectors/camp.json.gz). Evidence and the limits:
 * docs/gatewaytothesavagefrontier/amiga/data-structure.md, section 13.
 *
 * Not ported: what an effect does when it starts or ends (only that routine's
 * call is reported), the recalculation of an attribute after some effects,
 * saving throws, spells with their own routine.
 */
import { castInFight, type Spellbook } from './casting.ts';
import { recalculate } from './items.ts';
import type { Fighter } from './combat.ts';
import { recalcStat, strengthen } from './recalc.ts';
import { oldClassActive } from './script-mem.ts';
import { advanceClock } from './rules.ts';
import { isScroll } from './itemuse.ts';

export interface Member {
  record: Uint8Array;
  items: Uint8Array[];
  /** 10 bytes each: id, -, turns (word, 0 = lasting), data, "has an end routine", link */
  effects: Uint8Array[];
}

/** something the game does that is not ported */
export interface Unported { member: number; effect: number; what: 'effect end' | 'effect start' | 'attribute' }

export type Dice = (count: number, sides: number) => number;

const s8 = (v: number) => (v << 24) >> 24;
const STATE = 0x19a;
const HP = 0x1a9;
const MAX_HP = 0x78;
const MEMORISED = 0x1e;
const SLOTS = 0x54;
const PREPARE = 0x72;

/** 16 bytes a spell: 0 class, 1 level, 4 and 5 duration, 7 whom it can be cast on, 8 save, 10 effect */
export const spellRow = (table: Uint8Array, id: number) => table.subarray((id & 0x7f) * 16, (id & 0x7f) * 16 + 16);

export const turnsOf = (e: Uint8Array) => (e[2] << 8) | e[3];
const setTurns = (e: Uint8Array, v: number) => { e[2] = (v >> 8) & 0xff; e[3] = v & 0xff; };

export function makeEffect(id: number, turns: number, data: number, ends = 0): Uint8Array {
  return Uint8Array.from([id, 0, (turns >> 8) & 0xff, turns & 0xff, data & 0xff, ends, 0, 0, 0, 0]);
}

/** 0x1E2C4: take one effect off */
function removeEffect(c: Member, effect: Uint8Array, member: number, log: Unported[]): void {
  const id = effect[0];
  if (effect[5]) log.push({ member, effect: id, what: 'effect end' });
  c.effects = c.effects.filter((e) => e !== effect);
  if (id === 0x0e || id === 0x0c || id === 0x26 || id === 0x92) log.push({ member, effect: id, what: 'attribute' });
}

const RADICES = [10, 10, 6, 24, 30, 12, 256];

/** 0x12702: time passing over the timed effects; `count` steps of clock digit `unit` */
export function expireEffects(members: Member[], count: number, unit: number, log: Unported[] = []): void {
  let left = count;
  for (let k = unit; k > 1; k--) left = ((left & 0xffff) * RADICES[k - 1]) & 0xffff;
  const due = members.map(() => true);
  while (left > 0) {
    const step = Math.min(left, 10);
    members.forEach((c, i) => {
      if (!due[i]) return;
      due[i] = false;
      // the game's walk: after taking off the second effect it starts again
      // at the first, which so loses the step twice
      const last = c.effects[c.effects.length - 1];
      for (let at = 0; at < c.effects.length;) {
        const e = c.effects[at];
        const turns = turnsOf(e);
        if (turns && turns <= step) {
          removeEffect(c, e, i, log);
          if (at === 1) at = 0;
        } else {
          if (turns) setTurns(e, turns - step);
          at++;
        }
        if (e === last) break;
      }
      due[i] = c.effects.some((e) => turnsOf(e) > 0);
    });
    left = left > 10 ? left - 10 : 0;
  }
}

/** 0x1298C: advance the clock (ages the party when the year turns) and the effects */
export function passClock(clock: number[], count: number, unit: number, members: Member[], log: Unported[] = []): void {
  const years = advanceClock(clock, count, unit);
  for (const c of members) {
    const age = (((c.record[0x76] << 8) | c.record[0x77]) + years) & 0xffff;
    c.record[0x76] = age >> 8;
    c.record[0x77] = age & 0xff;
  }
  expireEffects(members, count, unit, log);
}

/** 0x1F86A: give hit points; false when nothing was done */
export function heal(r: Uint8Array, amount: number, onlyIfHurt = false): boolean {
  if (![0, 1, 4, 5].includes(r[STATE])) return false;
  if (onlyIfHurt && r[HP] >= r[MAX_HP]) return false;
  r[HP] = (r[HP] + amount) & 0xff;
  if (r[HP] > r[MAX_HP]) r[HP] = r[MAX_HP];
  if (!r[0x19b] && r[STATE] === 5) r[STATE] = 4;
  return true;
}

/** a scroll keeps up to three spells in bytes +0x3F..+0x41; bit 7: waiting to be scribed */
const SCROLL_SPELLS = [0x3f, 0x40, 0x41];

export type ScribeResult = 'marked' | 'known' | 'already' | 'full' | 'none' | 'unfit';

/**
 * The scribe command (0x10CD0) once a spell is picked: mark it on a scroll, to
 * be learned at the next rest. `known` is the flag byte record +0x78 + spell.
 */
export function scribe(r: Uint8Array, items: readonly Uint8Array[], id: number, table: Uint8Array, types: Uint8Array): ScribeResult {
  if (r[STATE] === 1 || !r[0x19b]) return 'unfit';
  if (r[0x78 + id]) return 'known';
  if (items.some((i) => isScroll(types, i) && SCROLL_SPELLS.some((o) => i[o] > 0x7f && (i[o] & 0x7f) === id))) return 'already';
  const [cls, level] = spellRow(table, id);
  if (!r[0x12e + cls * 6 + level - 1]) return 'full';
  // the game does not ask here whether it is a scroll
  for (const item of items) {
    const at = SCROLL_SPELLS.find((o) => item[o] === id);
    if (at !== undefined) {
      item[at] |= 0x80;
      return 'marked';
    }
  }
  return 'none';
}

/** 0x104C8: give up what is marked on the scrolls */
export function forgetScribing(items: readonly Uint8Array[], types: Uint8Array): void {
  for (const item of items) if (isScroll(types, item)) for (const o of SCROLL_SPELLS) item[o] &= 0x7f;
}

/**
 * 0x12F70: the first marked spell is written into the book and comes off its
 * scroll (the scroll goes with its last one); returns the level of the next,
 * and in `done` whether one was learned (then none is memorised in this turn).
 */
function scribeNext(c: Member, i: number, table: Uint8Array, types: Uint8Array, learned: Learned[], done: boolean): { level: number; done: boolean } {
  if (!c.record[0x19b]) return { level: 0, done };
  for (const item of [...c.items]) {
    if (!isScroll(types, item)) continue;
    for (const o of SCROLL_SPELLS) {
      if (item[o] <= 0x80) continue;
      const id = item[o] & 0x7f;
      if (done) return { level: spellRow(table, id)[1], done };
      c.record[0x78 + id] = 1;
      // 0x402DA: the last slot that holds it
      const at = SCROLL_SPELLS.filter((k) => (item[k] & 0x7f) === id).pop()!;
      item[at] = 0;
      item[0x31]--;
      if (item[0x31] < 0xd2) c.items.splice(c.items.indexOf(item), 1);
      learned.push({ member: i, spell: id, scribed: true });
      done = true;
    }
    // a scroll thrown away has lost its link: the game's walk ends there
    if (!c.items.includes(item)) break;
  }
  return { level: 0, done };
}

/** 0x10396: hours of preparation (stored in the record) and the minutes a rest needs for the pending spells */
export function timeToRest(r: Uint8Array, table: Uint8Array, items: readonly Uint8Array[] = [], types?: Uint8Array): number {
  let top = 0;
  let sum = 0;
  for (let i = 0; i < SLOTS; i++) {
    if (r[MEMORISED + i] <= 0x7f) continue;
    const level = spellRow(table, r[MEMORISED + i])[1];
    if (level > top) top = level;
    sum = (sum + level) & 0xff;
  }
  let scrollTop = 0;
  let scrolls = 0;
  for (const item of types ? items : []) {
    if (!isScroll(types!, item)) continue;
    for (const o of SCROLL_SPELLS) {
      if (item[o] <= 0x7f) continue;
      const level = spellRow(table, item[o] & 0x7f)[1];
      if (level > scrollTop) scrollTop = level;
      scrolls = (scrolls + level) & 0xffff;
    }
  }
  const hours = top > 2 || scrollTop > 2 ? 6 : sum || scrolls ? 4 : 0;
  r[PREPARE] = hours;
  return (hours * 60 + (sum + scrolls) * 15) & 0xffff;
}

export interface Learned { member: number; spell: number; scribed?: boolean }

/**
 * 0x12EC0: memorise the first pending spell (not when `done` already, as after
 * the hours of preparation) and return the level of the next one
 */
function memoriseNext(c: Member, i: number, table: Uint8Array, learned: Learned[], done: boolean): number {
  for (let k = 0; k < SLOTS; k++) {
    const spell = c.record[MEMORISED + k];
    if (spell <= 0x7f) continue;
    if (done) {
      const level = spellRow(table, spell)[1];
      if (level) return level;
      continue;
    }
    c.record[MEMORISED + k] = spell - 0x80;
    learned.push({ member: i, spell: spell - 0x80 });
    done = true;
  }
  return 0;
}

export interface RestContext {
  members: Member[];
  table: Uint8Array;
  /** the item types, to know scrolls by; without them nothing is scribed */
  types?: Uint8Array;
  /** time to rest: seven digits as the clock's (digit 1: minutes, 2: tens, 3: hours, 4: days) */
  time: number[];
  clock: number[];
  /** A4-0x29D4: five-minute steps since the last healing */
  healCounter: number;
  /**
   * A4-0x2964: steps since the last check for an interruption. It is carried from
   * one rest to the next; only starting or loading a game clears it.
   */
  checkCounter?: number;
  /** script words 0x7ED2 (steps between checks) and 0x7ED3 (chance in 100 of an interruption) */
  interval: number;
  chance: number;
  /** A4-0x6F6A: spells may be memorised during this rest */
  study: boolean;
  dice: Dice;
}

export interface RestResult { interrupted: boolean; learned: Learned[]; healed: boolean; log: Unported[] }

/** 0x12956: carry the digits of the time left; days stop at 99 */
function normalise(t: number[]): void {
  for (let i = 0; i < 6; i++) {
    if (t[i] >= RADICES[i]) { t[i + 1]++; t[i] -= RADICES[i]; }
  }
  if (t[5] > 0) {
    t[4] = (t[4] + RADICES[4] * t[5]) & 0xffff;
    t[5] = 0;
    if (t[4] > 99) t[4] = 99;
  }
}

/** 0x12A30: five minutes off the time left */
function countDown(t: number[]): void {
  if (!t[1] && !t[2] && !t[3] && !t[4]) return;
  let take = 5;
  for (;;) {
    if (take <= t[1]) {
      t[1] -= take;
      normalise(t);
      return;
    }
    let from = 2;
    while (!t[from] && from < 5) from++;
    if (from === 5) {
      t.fill(0);
      take = 0;
      continue;
    }
    for (let d = from; d >= 2; d--) {
      t[d]--;
      t[d - 1] += RADICES[d - 1];
    }
  }
}

/**
 * 0x131A4 without the player: rest in five-minute steps until the time is up or
 * something interrupts. `ctx.time`, `ctx.clock` and `ctx.healCounter` are
 * updated in place.
 */
export function rest(ctx: RestContext): RestResult {
  const { members, table, time: t } = ctx;
  const out: RestResult = { interrupted: false, learned: [], healed: false, log: [] };
  const counters = members.map(() => 0);
  let tick = 0;
  const study = (c: Member, i: number, prepared: boolean) => {
    if (!c.record[0x19b] || !ctx.study) return;
    // scrolls first: while one is waiting, no spell is memorised
    const scroll = ctx.types ? scribeNext(c, i, table, ctx.types, out.learned, prepared) : { level: 0, done: prepared };
    counters[i] = ((scroll.level || memoriseNext(c, i, table, out.learned, scroll.done)) * 3) & 0xff;
  };
  while (!out.interrupted && (t[4] || t[3] || t[2] || t[1])) {
    countDown(t);
    passClock(ctx.clock, 5, 1, members, out.log);
    if (++ctx.healCounter >= 0x120) {
      ctx.healCounter = 0;
      for (const c of members) if (heal(c.record, 1)) out.healed = true;
    }
    members.forEach((c, i) => {
      if (counters[i]) counters[i]--;
      if (!counters[i] && !c.record[PREPARE]) study(c, i, false);
    });
    if (++tick >= 12) {
      tick = 0;
      members.forEach((c, i) => {
        if (s8(c.record[PREPARE]) <= 0) return;
        if (--c.record[PREPARE]) return;
        study(c, i, true);
      });
    }
    if (ctx.interval > 0 && (ctx.checkCounter = ((ctx.checkCounter ?? 0) + 1) & 0xffff) >= ctx.interval) {
      ctx.checkCounter = 0;
      if (ctx.dice(1, 100) <= ctx.chance) out.interrupted = true;
    }
  }
  return out;
}

/** 0x3C042: may this character memorise the spell (`fighting`: in a battle) */
export function canMemorise(r: Uint8Array, id: number, table: Uint8Array, fighting = false): boolean {
  const level = (i: number) => s8(r[0x10a + i]);
  const former = (i: number) => (oldClassActive(r) ? s8(r[0x112 + i]) : 0);
  const armour = () => r[0x74] !== 7 || !(r[0x15e] || r[0x15f] || r[0x160] || r[0x161]) || !fighting;
  switch (spellRow(table, id)[0]) {
    case 0: return r[0x15] > 8 && (level(0) > 0 || former(0) > 0 || level(3) > 8 || former(3) > 8);
    case 1: return r[0x15] > 8 && (level(4) > 6 || former(4) > 6);
    case 2:
      if (r[0x13] <= 8) return false;
      // only the magic-user's own levels are stopped by armour
      return level(4) > 8 || former(4) > 8 || ((level(5) > 0 || former(5) > 0) && armour());
    default: return false;
  }
}

/** 0x1052E: how many more spells of this level and class can be memorised */
export function freeSlots(r: Uint8Array, level: number, cls: number, table: Uint8Array): number {
  let used = 0;
  for (let i = 0; i < SLOTS; i++) {
    const spell = r[MEMORISED + i];
    if (!spell) continue;
    const row = spellRow(table, spell);
    if (row[1] === level && row[0] === cls) used++;
  }
  return (r[0x12e + cls * 6 + level - 1] - used) & 0xff;
}

/** 0x10A72: the memorised list in order of spell number (empty places first) */
export function sortMemorised(r: Uint8Array): void {
  for (let a = 0; a < SLOTS - 1; a++) {
    for (let b = a; b < SLOTS; b++) {
      if ((r[MEMORISED + a] & 0x7f) > (r[MEMORISED + b] & 0x7f)) {
        const keep = r[MEMORISED + a];
        r[MEMORISED + a] = r[MEMORISED + b];
        r[MEMORISED + b] = keep;
      }
    }
  }
}

/** choose a spell to memorise at the next rest (the game's write at 0x10BF4) */
export function memorise(r: Uint8Array, id: number): boolean {
  const at = r.subarray(MEMORISED, MEMORISED + SLOTS).indexOf(0);
  if (at < 0) return false;
  r[MEMORISED + at] = id | 0x80;
  sortMemorised(r);
  return true;
}

/** forget the choices not yet memorised (0x10496) */
export function forgetPending(r: Uint8Array): void {
  for (let i = 0; i < SLOTS; i++) if (r[MEMORISED + i] > 0x7f) r[MEMORISED + i] = 0;
  r[PREPARE] = 0;
}

/** 0x2A936: the level a caster casts the spell at (0: no such level) */
export function casterLevel(r: Uint8Array, id: number, table: Uint8Array, item = false): number {
  // out of an item everything below class 3 is cast at level 6
  if (item && spellRow(table, id)[0] !== 3) return 6;
  if (!r[0x10a] && !r[0x10f] && s8(r[0x10d]) < 9 && s8(r[0x10e]) < 8) return 6;
  const old = oldClassActive(r);
  const sum = (i: number, less = 0) => (old * s8(r[0x112 + i]) + s8(r[0x10a + i]) - less) & 0xff;
  const larger = (a: number, b: number) => (s8(a) > s8(b) ? a : b);
  switch (spellRow(table, id)[0]) {
    case 0: return larger(sum(0), sum(3, 8));
    case 1: { const v = sum(4, 7); return s8(v) > 0 ? v : 0; }
    case 2: return larger(sum(5), sum(4, 8));
    case 3: return 12;
    default: return 0;
  }
}

/** 0x3CC3E: how long the spell lasts, in the units of the effect's count */
export function duration(r: Uint8Array, id: number, table: Uint8Array, dice: Dice, item = false): number {
  switch (id) {
    case 0x28: return dice(1, 6) * 10;
    case 0x39: case 0x3d: return dice(5, 4);
    case 0x3b: return dice(1, 4) * 10 + 40;
    case 0x3f: return dice(1, 10) * 10 + 100;
    case 0x43: return 1440;
    default: {
      const row = spellRow(table, id);
      return (s8(casterLevel(r, id, table, item)) * row[5] + row[4]) & 0xffff;
    }
  }
}

/** the healing spells and their dice: count, sides, added */
export const HEALING: Record<number, [number, number, number]> = { 3: [1, 8, 0], 58: [2, 8, 1], 62: [2, 4, 2], 71: [3, 8, 3] };

/**
 * The spells whose routine only hands on to the common effect routine
 * (0x3CD54): every such number in the game's table of spell routines.
 */
export const EFFECT_SPELLS = new Set([5, 6, 7, 8, 11, 16, 17, 18, 19, 22, 24, 25, 29, 30, 31, 33, 38, 44, 45, 50, 52, 53, 54, 63, 69, 77, 80, 100]);

export interface CastResult {
  /** false: the spell is for battle only, or has a routine of its own that is not ported */
  done: boolean;
  miscast?: boolean;
  log: Unported[];
}

/** whom the spell can be cast on outside combat (byte 7) */
export const targetKind = (table: Uint8Array, id: number): 'none' | 'self' | 'one' | 'party' => {
  const k = spellRow(table, id)[7];
  return k === 1 ? 'self' : k === 2 ? 'one' : k === 4 ? 'party' : 'none';
};

/** enlarge, strength, friends and the two cures: the routines of casting.ts, on the camp's people */
const OWN_ROUTINE = new Set([12, 14, 35, 37, 39]);

/** bless, reduce, haste, slow, dispel, remove curse and the like: casting.ts's routines (oracle/camp.py routines); the hammer (28) needs the item types */
export const FIGHT_ROUTINES = new Set([1, 13, 26, 28, 41, 42, 43, 46, 48]);

export const castSupported = (table: Uint8Array, id: number) =>
  targetKind(table, id) !== 'none' && (id in HEALING || id === 32 || EFFECT_SPELLS.has(id) || OWN_ROUTINE.has(id) || FIGHT_ROUTINES.has(id));

/** one of those, on the camp's people */
function castRoutine(members: Member[], caster: number, targets: number[], id: number, table: Uint8Array, dice: Dice, fromItem: boolean, limits: Uint8Array, out: CastResult, itemTypes?: Uint8Array): CastResult {
  const fighters = members.map((m) => ({ record: m.record, combat: new Uint8Array(0x20), weapon: null, arrows: null, bolts: null, ammo: null, x: 0, y: 0 } as Fighter));
  const of = (f: Fighter) => members[fighters.indexOf(f)];
  const book: Spellbook = {
    env: { pick: (n: number) => dice(1, n) - 1, inFight: false, itemTypes } as unknown as Spellbook['env'],
    table, fromItem, limits, lostWhenDown: new Uint8Array(20),
    items: (f) => of(f).items,
    rearm: (f) => { if (itemTypes) recalculate(f.record, of(f).items, itemTypes); },
    effects: (f) => of(f).effects,
    setEffects: (f, list) => { of(f).effects = list; },
    adjacent: () => 0,
    remove: () => {},
    unported: (effect) => { out.log.push({ member: caster, effect, what: 'effect end' }); },
  };
  if (!castInFight(book, fighters[caster], id, targets.map((i) => fighters[i])).cast) out.miscast = true;
  return out;
}

/**
 * 0x3CFAA outside combat: `caster` casts memorised spell `id` (its slot is then
 * marked to be memorised again). `target` is used when the spell is for one.
 */
export function cast(members: Member[], caster: number, target: number, id: number, table: Uint8Array, dice: Dice, fromItem = false, limits: Uint8Array = new Uint8Array(8).fill(255), itemTypes?: Uint8Array): CastResult {
  const out: CastResult = { done: false, log: [] };
  if (!castSupported(table, id) || (id === 28 && !itemTypes)) return out;
  const c = members[caster];
  const r = c.record;
  out.done = true;
  if (FIGHT_ROUTINES.has(id)) {
    const how = targetKind(table, id);
    return castRoutine(members, caster, how === 'self' ? [caster] : how === 'one' ? [target] : members.map((_, i) => i), id, table, dice, fromItem, limits, out, itemTypes);
  }
  if (c.effects.some((e) => e[0] === 0x4a) && dice(1, 2) === 1) {
    out.miscast = true;
    return out;
  }
  for (const e of c.effects.filter((x) => x[0] === 0x19)) removeEffect(c, e, caster, out.log);
  // out of an item nothing memorised is used up
  for (let i = 0; i < SLOTS && !fromItem; i++) {
    if (r[MEMORISED + i] === id) { r[MEMORISED + i] = id | 0x80; break; }
  }
  const kind = targetKind(table, id);
  const targets = kind === 'self' ? [caster] : kind === 'one' ? [target] : members.map((_, i) => i);
  if (id in HEALING) {
    const [count, sides, plus] = HEALING[id];
    const amount = (dice(count, sides) + plus) & 0xff;
    // a spell of this kind goes to the one chosen (the last of the party for none)
    heal(members[kind === 'one' ? target : caster].record, amount);
    return out;
  }
  if (id === 12 || id === 35) {
    strengthen(members[target], id, casterLevel(r, id, table, fromItem), () => duration(r, id, table, dice, fromItem), dice, limits);
    return out;
  }
  if (id === 37 || id === 39) {
    const to = members[target];
    const cure = (effect: number) => {
      const e = to.effects.find((x) => x[0] === effect);
      if (e) removeEffect(to, e, target, out.log);
      return !!e;
    };
    if (id === 37) cure(0x21);
    else {
      cure(0x22);
      if (cure(0x2b)) { cure(0x2c); cure(0x1f); }
      if (cure(0x32)) cure(0x39);
    }
    return out;
  }
  if (id === 14) {
    const charm = dice(2, 4);
    c.effects = [...c.effects, makeEffect(0x0e, duration(r, id, table, dice, fromItem), charm, 1)];
    recalcStat(c, 5, limits);
    return out;
  }
  const row = spellRow(table, id);
  // spell 32 keeps a count of 1 to 4 beside the level in the effect's data
  const data = id === 32 ? ((dice(1, 4) << 4) | casterLevel(r, id, table, fromItem)) & 0xff : casterLevel(r, id, table, fromItem);
  for (const i of targets) {
    const to = members[i];
    if (!row[10]) continue;
    const turns = duration(r, id, table, dice, fromItem);
    for (const old of to.effects.filter((e) => e[0] === row[10]).slice(0, 1)) {
      if (turnsOf(old)) removeEffect(to, old, i, out.log);
    }
    to.effects = [...to.effects, makeEffect(row[10], turns, data)];
  }
  return out;
}

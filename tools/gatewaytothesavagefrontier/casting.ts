/**
 * Casting in a fight: 0x3CFAA, the common spell routine 0x3CD54, damage
 * 0x1F488, adding an effect 0x1F79A and the routines of the level 1 and 2
 * combat spells. Choosing the targets (0x192B2) is the caller's.
 */
import { heal, casterLevel, duration, makeEffect, spellRow, turnsOf } from './camp.ts';
import { C, harm, savingThrow, toHit, type CombatEnv, type Fighter } from './combat.ts';
import { moment, working, type EffectEnv, type Working } from './effects.ts';

export interface Spellbook {
  env: CombatEnv;
  /** 16 bytes a spell */
  table: Uint8Array;
  /** ids cleared when somebody goes down (A4-0x6E30, places 1..19) */
  lostWhenDown: Uint8Array;
  effects(f: Fighter): Uint8Array[];
  setEffects(f: Fighter, list: Uint8Array[]): void;
  /** opponents next to a combatant (0x2A732 with range 1) */
  adjacent(f: Fighter): number;
  /** recalculate after an attack-roll spell (0x29300) */
  recalc?(f: Fighter): void;
  /** leave the field (0x4278E) */
  remove(f: Fighter): void;
  say?(what: 'unaffected' | 'hurt' | 'down' | 'lost' | 'fizzle' | 'healed' | 'held', f: Fighter, amount?: number): void;
  unported?(effect: number): void;
  hears?(effect: number): boolean;
}

/** the spells ported here */
export const COMBAT_SPELLS = new Set([1, 2, 3, 4, 6, 7, 8, 9, 15, 16, 17, 19, 20, 21, 23]);

const s8 = (v: number) => (v << 24) >> 24;
const has = (book: Spellbook, f: Fighter, id: number) => book.effects(f).some((e) => e[0] === id);
const removeAll = (book: Spellbook, f: Fighter, id: number) => book.setEffects(f, book.effects(f).filter((e) => e[0] !== id));
const dice = (env: CombatEnv, count: number, sides: number) => {
  let sum = 0;
  for (let i = 0; i < count; i++) sum += sides ? (env.pick(sides) % sides) + 1 : 0;
  return sum & 0xff;
};

/** one casting's working values and what the effects may look at */
interface Cast {
  book: Spellbook;
  id: number;
  caster: Fighter;
  w: Working;
  env: CombatEnv;
  effects: EffectEnv;
}

function start(book: Spellbook, caster: Fighter, id: number): Cast {
  const w = working();
  w.spell = id;
  const c = { book, id, caster, w } as Cast;
  c.effects = {
    pick: (n) => book.env.pick(n),
    actor: () => caster,
    hasEffect: (f, e) => has(book, f, e),
    save: (f, cls, mod) => savingThrow(c.env, f, cls, mod),
    spellSaves: (spell) => !!spellRow(book.table, spell)[8],
    casterLevel: (spell) => casterLevel(caster.record, spell, book.table),
    unported: (e) => book.unported?.(e),
    hears: book.hears && ((e) => book.hears!(e)),
  };
  // the rules run with the effects heard at their moments
  c.env = {
    ...book.env,
    moment: (f, when) => {
      if (when === 0xc) moment(c.effects, w, f, when);
      else if (when === 0xa || when === 0x10) moment(c.effects, w, f, when);
      else book.env.moment?.(f, when);
    },
    vars: w,
  };
  return c;
}

/** 0x1F488: damage from a spell; `kind` 1: a made save negates it, 2: halves */
function damage(c: Cast, t: Fighter, amount: number, kind: number, saved: boolean): void {
  const { w, book } = c;
  w.damage = amount;
  moment(c.effects, w, t, 6);
  if (saved) {
    if (kind === 1) w.damage = 0;
    else if (kind === 2) w.damage >>= 1;
  } else moment(c.effects, w, t, 0x14);
  if (!w.damage) return;
  harm(c.env, t, w.damage);
  book.say?.('hurt', t, w.damage);
  t.combat[C.mayCast] = 0;
  if (t.combat[C.spell]) {
    book.say?.('lost', t);
    forget(t, t.combat[C.spell]);
    t.combat[C.spell] = 0;
  }
  if (t.record[0x19b]) return;
  book.say?.('down', t);
  fallen(book, t);
  moment(c.effects, w, t, 0xd);
  if (!t.record[0x19b]) book.remove(t);
}

/** 0x1EA6A: what going down ends */
export function fallen(book: Pick<Spellbook, 'effects' | 'setEffects' | 'lostWhenDown'>, f: Fighter): void {
  for (let i = 1; i < 20; i++) {
    const id = book.lostWhenDown[i];
    const at = book.effects(f).findIndex((e) => e[0] === id);
    if (at >= 0) book.setEffects(f, book.effects(f).filter((_, k) => k !== at));
  }
}

/** 0x299B0: the first memorised copy is marked used */
export function forget(f: Fighter, spell: number): void {
  for (let i = 0; i < 84; i++) {
    if (f.record[0x1e + i] === spell) {
      f.record[0x1e + i] = spell | 0x80;
      return;
    }
  }
}

/** 0x1F79A: put an effect on, unless it is turned away */
function addEffect(c: Cast, t: Fighter, effect: number, turns: number, level: number, ends: number, kind: number, saved: boolean): void {
  const { w, book } = c;
  w.adding = effect;
  moment(c.effects, w, t, 9);
  if (!w.adding || (saved && kind === 1)) {
    book.say?.('unaffected', t);
    return;
  }
  const old = book.effects(t).find((e) => e[0] === effect);
  if (old && turnsOf(old)) book.setEffects(t, book.effects(t).filter((e) => e !== old));
  book.setEffects(t, [...book.effects(t), makeEffect(effect, turns, level, ends)]);
  book.say?.('held', t);
}

/** 0x3CD54: every chosen target saves, may be missed, is hurt, gains the spell's effect */
function common(c: Cast, list: (Fighter | null)[], opts: { damage?: number; type?: number; level?: number; ends?: number } = {}): void {
  const { book, id, w, env } = c;
  const row = spellRow(book.table, id);
  let amount = opts.damage ?? 0;
  w.kind = amount ? opts.type ?? 0 : 0;
  if (!list.length) return;
  const level = opts.level || casterLevel(c.caster.record, id, book.table);
  let missed = false;
  for (const t of list) {
    if (!t) continue;
    let saved = row[8] ? savingThrow(env, t, row[9], 0) : false;
    // a touch spell must hit; a miss counts for the rest of the casting
    if (row[2] === 0xff) {
      book.recalc?.(t);
      moment(c.effects, w, t, 0xb);
      if (!toHit(env, c.caster, t, t.record[0x19f])) { amount = 0; missed = true; }
    }
    if (missed) saved = true;
    if (amount) damage(c, t, amount, row[8], saved);
    if (s8(row[10]) > 0) addEffect(c, t, row[10], duration(c.caster.record, id, book.table, (n, s) => dice(env, n, s)), level, opts.ends ?? 0, row[8], saved);
  }
  w.kind = 0;
}

/** the routines by spell number (table at A4-0x9B6) */
function routine(c: Cast, chosen: Fighter[]): void {
  const { book, id, caster, env } = c;
  const list: (Fighter | null)[] = chosen.slice();
  const level = () => casterLevel(caster.record, id, book.table);
  switch (id) {
    case 1: case 2: {
      // bless the own side (not those in melee), curse the other
      const side = id === 1 ? caster.record[0x19c] : caster.record[0x19c] ? 0 : 1;
      common(c, chosen.map((t) => (t.record[0x19c] !== side || (id === 1 && book.adjacent(t) > 0) ? null : t)));
      return;
    }
    case 3: {
      if (!chosen.length) return;
      const amount = dice(env, 1, 8);
      if (heal(chosen[0].record, amount)) book.say?.('healed', chosen[0], amount);
      return;
    }
    case 4: c.w.dice = 1; common(c, list, { damage: dice(env, 1, 8), type: 8 }); return;
    case 9: common(c, list, { damage: level(), type: 9 }); return;
    case 15: {
      const n = (level() + 1) & 0xff, count = n >> 1;
      c.w.dice = count;
      common(c, list, { damage: (dice(env, count, 4) + count) & 0xff, type: 8 });
      return;
    }
    case 20: {
      c.w.dice = 1;
      const d = dice(env, 1, 8);
      common(c, list, { damage: (d + level()) & 0xff, type: 0xc });
      return;
    }
    case 21: {
      // sleep: 4d4 levels' worth, the dear ones cost more
      let budget = dice(env, 4, 4);
      common(c, chosen.map((t) => {
        const hd = s8(t.record[0xe5]);
        const cost = hd === 0 || hd === 1 ? 1 : hd === 2 ? 2 : hd === 3 ? 4 : hd === 4 ? 6 : hd === 5 && !t.record[0x74] ? 10 : 20;
        if (t.record[0x19a] === 1 || has(book, t, 0x35) || budget < cost) return null;
        budget -= cost;
        return t;
      }));
      return;
    }
    case 23: {
      // hold: the fewer chosen, the harder to save against; last chosen first
      const mod = [undefined, -2, -1, 0, 0][chosen.length] ?? 0;
      const row = spellRow(book.table, id);
      for (let i = chosen.length - 1; i >= 0; i--) {
        const t = chosen[i];
        let saved = savingThrow(env, t, row[9], mod);
        if (t.record[0x11b] > 1 || t.record[0xde] > 1) saved = true;
        addEffect(c, t, row[10], duration(caster.record, id, book.table, (n, s) => dice(env, n, s)), level(), 0, row[8], saved);
      }
      return;
    }
    default: common(c, list);
  }
}

export interface Casting {
  /** false: no spell came of it (nothing chosen, or it failed) */
  cast: boolean;
}

/**
 * 0x3CFAA in a fight. `chosen` is what the picker gave (empty: called off);
 * `spend` whether calling off still uses the spell up.
 */
export function castInFight(book: Spellbook, caster: Fighter, id: number, chosen: Fighter[], spend = false): Casting {
  const env = book.env;
  if (has(book, caster, 0x4a) && dice(env, 1, 2) === 1) {
    book.say?.('fizzle', caster);
    return { cast: false };
  }
  if (!chosen.length) {
    if (spend) forget(caster, id);
    return { cast: false };
  }
  removeAll(book, caster, 0x19);
  forget(caster, id);
  routine(start(book, caster, id), chosen);
  return { cast: true };
}

export interface Choosing {
  env: CombatEnv;
  table: Uint8Array;
  /** the area flag word -$23D1: something makes even the fearful cast */
  forced: boolean;
  /** how many stand on each side (party, others), as counted */
  sides: [number, number];
  /** the other side within `range` squares and in sight (0x2A732), nearest first */
  opponents(range: number): Fighter[];
  /** 0x18F6C: somebody to heal */
  someoneHurt(): boolean;
  /** 0x160E0: friends stand where the spell would go off around `at` */
  friendsNear(at: Fighter, id: number): boolean;
}

/** 0x3CB96: how far a spell reaches, in squares */
export function rangeOf(table: Uint8Array, caster: Uint8Array, id: number): number {
  const row = spellRow(table, id);
  const v = (row[3] * casterLevel(caster, id, table) + row[2]) & 0xff;
  return !v && row[6] ? 1 : v === 0xff ? 1 : v;
}

/** 0x161BA: would this spell do, at this level of urgency? */
function fits(c: Choosing, caster: Fighter, id: number, urgency: number): boolean {
  const row = spellRow(c.table, id);
  if (row[0xd] < urgency) return false;
  if (id === 3 || !row[0xe]) return id !== 3 || c.someoneHurt();
  const found = c.opponents(rangeOf(c.table, caster.record, id));
  if (!found.length) return false;
  return !row[0xf] || found.every((t) => !c.friendsNear(t, id));
}

/** 0x16394: the spell a computer-run combatant casts this turn (0: none) */
export function chooseSpell(c: Choosing, caster: Fighter): number {
  const r = caster.record;
  const known: number[] = [];
  if (caster.combat[C.mayCast]) for (let i = 1; i < 84; i++) if (r[0x1e + i] && r[0x1e + i] < 0x54) known.push(r[0x1e + i]);
  // at most this many levels of urgency are tried, from 7 down
  const tries = dice(c.env, 1, 7);
  if (!known.length || (r[0xf7] <= 0x7f && !c.forced) || !c.sides[r[0x19c] ? 0 : 1]) return 0;
  for (let round = 1, urgency = 7; round <= tries; round++, urgency--) {
    for (let k = 1; k < 4; k++) {
      const id = known[(dice(c.env, 1, known.length) - 1) & 0xff];
      if (fits(c, caster, id, urgency)) return id;
    }
  }
  return 0;
}

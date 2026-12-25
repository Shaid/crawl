/**
 * Casting in a fight: 0x3CFAA, the common spell routine 0x3CD54, damage
 * 0x1F488, adding an effect 0x1F79A and the routines of the level 1 and 2
 * combat spells. Choosing the targets (0x192B2) is aim.ts.
 */
import { ready, recalculate } from './items.ts';
import { oldClassActive } from './script-mem.ts';
import { FIELD } from './battlefield.ts';
import { footprint, inField, stepper, type Cloud, type Ground } from './sight.ts';
import { recalcAll, recalcAfter, recalcStat, strengthen, type Recalc } from './recalc.ts';
import { heal, casterLevel, duration, makeEffect, spellRow, turnsOf } from './camp.ts';
import { C, harm, savingThrow, toHit, type CombatEnv, type Fighter } from './combat.ts';
import { applyEffect, moment, working, type EffectEnv, type EffectWorld, type Working } from './effects.ts';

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
  /** 0x29300 and the weapons in hand, after the items changed */
  rearm?(f: Fighter): void;
  morale?(value: number): void;
  /** the field, for what flies across it; `dungeon`: walls throw a bolt back (area word 0x4BE6 is 1) */
  field?: { ground: Ground; dungeon: boolean; clouds?: Cloud[]; bodies?: readonly { x: number; y: number }[] };
  /** 0x1ED54 and what it needs (recalc.ts): the combatant's items and the class limits */
  items?(f: Fighter): Uint8Array[];
  limits?: Uint8Array;
  /** leave the field (0x4278E) */
  remove(f: Fighter): void;
  say?(what: 'unaffected' | 'hurt' | 'down' | 'lost' | 'fizzle' | 'healed' | 'held', f: Fighter, amount?: number): void;
  /** the spell comes out of an item (-$9F2): nothing is forgotten, level 6 */
  fromItem?: boolean;
  unported?(effect: number): void;
  hears?(effect: number): boolean;
  /** every combatant, in the game's list order */
  all?(): Fighter[];
  /** 0x34832 from one square: who is within `radius` of it (indoors) */
  around?(x: number, y: number, radius: number): Fighter[];
  /** 0x34832: everybody a line reaches within `radius` of `from`, itself too */
  reaches?(from: Fighter, radius: number): Fighter[];
  /** whom a combatant has picked (combat block +0x0C) */
  target?(f: Fighter): Fighter | null;
  setTarget?(f: Fighter, t: Fighter | null): void;
  countSides?(): void;
  /** 0x1E1A8 with status 6 took `f` down: the sides are counted again */
  kill?(f: Fighter): void;
  /** 0x2A8D2 */
  endTurn?(f: Fighter): void;
  /** record +0x156 + 4 * slot */
  readied?(f: Fighter, slot: number): Uint8Array | null;
  /** an effect that kills when it runs out took `f` */
  expired?(f: Fighter): void;
  /** 0x18C90: a whole attack of one combatant on another */
  strike?(a: Fighter, t: Fighter): void;
  /** 0x1E998 with status 4 */
  surrender?(f: Fighter): void;
  /** 0x1F908: up again where they stand */
  standUp?(f: Fighter, hp: number): boolean;
  tell?(what: 'grabs' | 'acid' | 'diseased' | 'weakened' | 'charmed' | 'rises', f: Fighter, t?: Fighter): void;
}

/** what the effect handlers find of the fight, over a spell book */
export function effectWorld(book: Spellbook, actor: () => Fighter | null, hear: (f: Fighter, when: number) => void): EffectWorld {
  const weapon = () => {
    const a = actor(), w = a?.weapon;
    if (!a || !w) return null;
    const flags = book.env.itemTypes[w[0x2e] * 16 + 0xe];
    let out: Uint8Array | null | undefined = flags & 0x10 ? w : null;
    if (flags & 8 && flags & 1) out = a.arrows;
    if (flags & 8 && flags & 0x80) out = a.bolts;
    return !book.env.noCount && out ? out : w;
  };
  return {
    weapon,
    hand: () => actor()?.weapon ?? null,
    itemTypes: book.env.itemTypes,
    distance: (a, b) => book.env.distance(a, b),
    data: (f, id) => book.effects(f).find((e) => e[0] === id) ?? null,
    remove: (f, id) => {
      const at = book.effects(f).findIndex((e) => e[0] === id);
      if (at < 0) return;
      const gone = book.effects(f)[at];
      book.setEffects(f, book.effects(f).filter((_, k) => k !== at));
      if (gone[5]) effectGone(book, f, gone);
    },
    // silence, the circles and prayer: the first holder near enough (0x1D88A)
    held: (f, id) => {
      for (const holder of book.all?.() ?? []) {
        const record = book.effects(holder).find((e) => e[0] === id);
        if (record && book.reaches!(holder, id === 49 ? 6 : 1).includes(f)) return record;
      }
      return null;
    },
    target: (f) => book.target?.(f) ?? null,
    number: book.all ? (f) => book.all!().indexOf(f) + 1 : undefined,
    nth: book.all ? (n) => book.all!()[n - 1] ?? null : undefined,
    // the items' places are those of recalculate(): slot 2 is the third readied one
    readied: (f, slot) => book.readied?.(f, slot) ?? null,
    strike: (a, t) => book.strike?.(a, t),
    round: () => book.env.round,
    // only one badly hurt, with no more than one left on their side (0x21B96)
    surrender: (f) => {
      const r = f.record;
      if (r[0x19b] && r[0x1a9] < 20 && book.env.counts[r[0x19c]] <= 1) book.surrender?.(f);
    },
    standUp: book.standUp ? (f, hp) => book.standUp!(f, hp) : undefined,
    tell: (what, f, t) => book.tell?.(what, f, t),
    sound: (n) => { if (book.env.inFight) book.env.sound?.(n); },
    recalc: (f) => book.recalc?.(f),
    add: (f, id, turns, level, ends) => book.setEffects(f, [...book.effects(f), makeEffect(id, turns, level, ends)]),
    hurt: (t, amount) => wound(book, t, amount, hear),
    setTarget: (f, t) => book.setTarget?.(f, t),
    reached: (f) => book.reaches?.(f, 0xff) ?? [],
    items: (f) => book.items?.(f) ?? [],
    hammer: (f) => hammer({ book, env: book.env } as unknown as Cast, f),
    countSides: () => book.countSides?.(),
    kill: (f, status = 6) => {
      const r = f.record;
      if (r[0x19a] >= 6 && r[0x19a] <= 8) return;
      r[0x19a] = status;
      r[0x19b] = 0;
      r[0x1a9] = 0;
      fallen(book, f);
      hear(f, 0xd);
      if (!r[0x19b]) book.remove(f);
      book.kill?.(f);
    },
    spellLevel: (id) => spellRow(book.table, id)[1],
    endTurn: (f) => book.endTurn?.(f),
  };
}

/** a combatant as the recalculation sees it, and its effects written back */
function withAttributes<T>(book: Spellbook, f: Fighter, run: (c: Recalc, limits: Uint8Array) => T): T {
  const c: Recalc = { record: f.record, items: book.items?.(f) ?? [], effects: book.effects(f) };
  const out = run(c, book.limits ?? NO_LIMITS);
  book.setEffects(f, c.effects);
  return out;
}
const NO_LIMITS = new Uint8Array(8).fill(255);

/** 0x1E2C4: one effect off, and what it carried (an attribute, a cloud) undone */
export function takeOff(book: Spellbook, f: Fighter, e: Uint8Array): void {
  book.setEffects(f, book.effects(f).filter((x) => x !== e));
  effectGone(book, f, e);
}

/** berserk or charm over: back to the side of before */
function restoreSide(f: Fighter, e: Uint8Array): void {
  if (e[0] === 0x89) {
    if (f.record[0xf7] === 0xb3) f.record[0xf7] = 0;
    f.record[0x19c] = e[4];
  }
  if (e[0] === CHARMED) {
    f.record[0x19c] = (e[4] & 0x40) >> 6;
    if (f.record[0xf7] === 0xb3) f.record[0xf7] = 0;
  }
}

/** a hold that ends lets the held one go (only one put on to be undone) */
function release(book: Pick<Spellbook, 'effects' | 'setEffects' | 'all'>, e: Uint8Array): void {
  if ((e[0] !== 139 && e[0] !== 144 && e[0] !== 150 && e[0] !== 156) || !e[5]) return;
  const held = book.all?.()[e[4] - 1];
  if (held) book.setEffects(held, book.effects(held).filter((x) => x[0] !== 58 && !(e[0] === 139 && x[0] === 13)));
}

/** what an effect carried, once it is off the list (taken or run out) */
export function effectGone(book: Spellbook, f: Fighter, e: Uint8Array): void {
  withAttributes(book, f, (c, limits) => recalcAfter(c, e[0], limits));
  restoreSide(f, e);
  if (e[0] === HAMMER) {
    const items = book.items?.(f);
    const at = items?.findIndex(isHammer) ?? -1;
    if (at >= 0) {
      items!.splice(at, 1);
      book.rearm?.(f);
    }
  }
  if (e[0] === 0x28) endCloud(book, f, e);
  release(book, e);
  // up again only for so long (0x5F)
  if (e[0] === 95 && e[5] && f.record[0x19b]) book.expired?.(f);
}

/**
 * 0x3EFDC and 0x3F0BA: a bolt of lightning. It strikes where it was aimed, runs
 * on away from the caster for seven squares, striking whoever it passes, and in
 * a dungeon comes back off a wall.
 */
function bolt(c: Cast, aim: { x: number; y: number }, amount: number): void {
  const { book, caster, env, w } = c;
  const field = book.field;
  if (!field) return;
  const g = field.ground;
  const cell = (x: number, y: number) => {
    const inside = inField(x, y);
    return { occ: inside ? g.occupancy[y * FIELD.width + x] : 0, tile: inside ? g.map[y * FIELD.width + x] : 0 };
  };
  const cost = (tile: number) => g.tables.tiles[tile * 4];
  /** what is on a square is struck; true: it is a wall that throws the bolt back */
  const zap = (x: number, y: number, last: number, bounced: boolean) => {
    const { occ, tile } = cell(x, y);
    const back = !!tile && cost(tile) === 0xff && field.dungeon && !bounced;
    if (occ && occ !== last) {
      const t = g.combatants[occ - 1].fighter;
      w.kind = 0xc;
      // a creature whose name begins "SH" (the game's test) is healed by it
      if (t.record[0] === 0x53 && t.record[1] === 0x48) heal(t.record, amount);
      else damage(c, t, amount, 2, savingThrow(env, t, 4, 0));
      w.kind = 0;
    }
    return back;
  };
  zap(aim.x, aim.y, 0, false);
  const from = { x: caster.x, y: caster.y };
  if (from.x === aim.x && from.y === aim.y) return;
  let { x: ax, y: ay } = aim;
  let { occ: last, tile } = cell(ax, ay);
  let occ = last, used = 0, sign = 1, mayStretch = true, bounced = false, left = 14;
  const s16 = (v: number) => (v << 16) >> 16;
  while (left > 0) {
    const tx = s16((ax - from.x) * sign * left + ax), ty = s16((ay - from.y) * sign * left + ay);
    const line = stepper(g.tables, ax, ay, tx, ty);
    for (;;) {
      if (!(line.x === tx && line.y === ty)) {
        for (;;) {
          const moved = line.step();
          ({ occ, tile } = cell(line.x, line.y));
          if (cost(tile) === 1) bounced = false;
          if (!moved || (occ && occ !== last) || !tile || cost(tile) > 1 || line.length >= left) break;
        }
      }
      if (!tile) left = 0;
      bounced = zap(line.x, line.y, last, bounced);
      last = occ;
      if (bounced) {
        ax = line.x;
        ay = line.y;
        const home = stepper(g.tables, ax, ay, from.x, from.y);
        while (home.step());
        // thrown back close to the caster it goes further
        if (mayStretch && home.length <= 8) line.length = (line.length + 8) & 0xff;
        sign = -sign;
        mayStretch = false;
        last = 0;
      }
      const delta = (line.length - used) & 0xff;
      left = delta >= left ? 0 : left - delta;
      used = line.length;
      if (bounced || !left) break;
    }
  }
}

/** the four squares of a cloud, from its own: here, east, south-east, south */
const CLOUD_AT: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
const CLOUD = 0x1e, BODY = 0x1f, CLOUDING = 0x28;

const squares = (cloud: Cloud) => CLOUD_AT.map(([dx, dy]) => ({ x: cloud.x + dx, y: cloud.y + dy }));

/**
 * 0x204F6, the end of effect 0x28: its cloud goes, the ground comes back (a
 * body where one lies) and the other clouds are laid down again.
 */
export function endCloud(book: Pick<Spellbook, 'field'>, owner: Fighter, effect: Uint8Array): void {
  const field = book.field;
  if (!field?.clouds) return;
  const at = field.clouds.findIndex((c) => c.owner === owner && c.index === effect[4] >> 4);
  if (at < 0) return;
  const map = field.ground.map;
  const gone = field.clouds[at];
  squares(gone).forEach((s, k) => {
    if (!gone.on[k]) return;
    map[s.y * FIELD.width + s.x] = field.bodies?.some((b) => b.x === s.x && b.y === s.y) ? BODY : gone.saved[k];
  });
  field.clouds.splice(at, 1);
  for (const other of field.clouds) {
    squares(other).forEach((s, k) => { if (other.on[k]) map[s.y * FIELD.width + s.x] = CLOUD; });
  }
}

/**
 * 0x1E42C: somebody stands in a stinking cloud. A made save leaves them
 * coughing for the turn, a failed one helpless for 1d4 + 1 rounds.
 */
export function inCloud(book: Spellbook, f: Fighter): void {
  const field = book.field;
  if (!field || !f.record[0x19b]) return;
  const under = footprint(field.ground, f, 8);
  if (under.cloudB) book.unported?.(0x5b);
  if (!under.cloudA || [0x1f, 0x20, 0x6f, 0x7d].some((e) => has(book, f, e))) return;
  // whose cloud it is: its moments are judged by them
  const owner = field.clouds?.find((c) => squares(c).some((s, k) => c.on[k] && s.x === f.x && s.y === f.y))?.owner ?? f;
  const c = start(book, owner, 34);
  const saved = savingThrow(c.env, f, 0, 0);
  const effect = saved ? 0x1e : 0x1f;
  addEffect(c, f, effect, saved ? 1 : (dice(c.env, 1, 4) + 1) & 0xff, 0xff, 0, 0, saved);
  if (has(book, f, effect)) applyEffect(c.effects, c.w, effect, f);
}

/** 0x3E1B0: the cloud laid where it was aimed, and everybody under it */
function stinkingCloud(c: Cast, aim: { x: number; y: number }): void {
  const { book, caster } = c;
  const field = book.field;
  if (!field?.clouds) return;
  const g = field.ground, clouds = field.clouds;
  const level = casterLevel(caster.record, c.id, book.table, book.fromItem);
  const index = clouds.filter((x) => x.owner === caster).length & 0xff;
  book.setEffects(caster, [...book.effects(caster), makeEffect(CLOUDING, level, (level + (index << 4)) & 0xff, 1)]);
  const cloud: Cloud = { owner: caster, index, x: aim.x, y: aim.y, saved: [], on: [], held: false };
  const stands: number[] = [];
  clouds.push(cloud);
  squares(cloud).forEach((s, k) => {
    const inside = inField(s.x, s.y);
    const at = s.y * FIELD.width + s.x;
    let under = inside ? g.map[at] : 0;
    stands.push(inside ? g.occupancy[at] : 0);
    cloud.on[k] = under > 0 && g.tables.tiles[under * 4] < 0xff;
    if (under === CLOUD) {
      // the ground another cloud keeps for this square
      for (const other of clouds) {
        if (other === cloud) continue;
        squares(other).forEach((o, j) => { if (other.on[j] && o.x === s.x && o.y === s.y && other.saved[j] !== CLOUD) under = other.saved[j]; });
      }
    } else if (under === BODY) {
      const body = field.bodies?.find((b) => b.x === s.x && b.y === s.y) as { tile?: number } | undefined;
      if (body?.tile !== undefined) under = body.tile;
    }
    cloud.saved[k] = under;
    if (cloud.on[k]) g.map[at] = CLOUD;
  });
  for (const n of new Set(stands)) if (n) inCloud(book, g.combatants[n - 1].fighter);
}

/**
 * The end of 0x3E988 (dispel magic on the field): each cloud on the nine
 * squares round the aim may go, by its owner's level against the dispeller's.
 */
function dispelClouds(c: Cast, aim: { x: number; y: number }, mine: number): void {
  const { book, env, caster } = c;
  const clouds = book.field?.clouds;
  if (!clouds) return;
  for (const [dx, dy] of [[0, 0], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]) {
    for (const cloud of [...clouds]) {
      const x = aim.x + dx, y = aim.y + dy;
      if (book.field!.ground.map[y * FIELD.width + x] !== CLOUD) continue;
      if (cloud.held || !squares(cloud).some((s, k) => cloud.on[k] && s.x === aim.x + dx && s.y === aim.y + dy)) continue;
      const r = cloud.owner.record;
      const theirs = ((oldClassActive(caster.record) ? 1 : 0) * s8(r[0x117]) + s8(r[0x10f])) & 0xff;
      const chance = (mine > theirs ? (mine - theirs) * 5 + 50 : mine < theirs ? 50 - (theirs - mine) * 2 : 50) & 0xff;
      if (dice(env, 1, 100) > chance) { cloud.held = true; continue; }
      const e = book.effects(cloud.owner).find((x) => x[0] === CLOUDING && x[4] >> 4 === cloud.index);
      if (e) takeOff(book, cloud.owner, e);
    }
  }
}

const CHARMED = 0x0b, HAMMER = 0x17, SLOWED_POISON = 0x0f, SLOW_POISON = 0x4e, POISONED = 0x37, CURSED = 0x24;
const ITEM_SIZE = 0x42;

/**
 * 0x1FB92: a charmed creature fights for the caster's side; its own side is
 * kept in the effect for when the charm ends.
 */
function charmed(book: Spellbook, f: Fighter, e: Uint8Array): void {
  const r = f.record;
  if (!(e[4] & 0x20)) e[4] = (e[4] + (r[0x19c] << 6) + 0x20) & 0xff;
  r[0x19c] = e[4] >> 7;
  r[0x19d] = 1;
  if (r[0xf7] <= 0x7f) r[0xf7] = 0xb3;
  f.combat.fill(0, 0xc, 0x10);
  book.kill?.(f);
  book.morale?.(100);
}

/** 0x1FE12 with its flag: the hammer goes with the effect that made it */
const isHammer = (item: Uint8Array) => item[0x2e] === 0x14 && item[0x32] === 0xf3;

/** 0x1FE12: a hammer into the hand (or the pack) of who was chosen */
function hammer(c: Cast, t: Fighter): void {
  const { book, env } = c;
  const items = book.items?.(t);
  if (!items) return;
  if (!items.some(isHammer) && items.length < 16) {
    const item = new Uint8Array(ITEM_SIZE);
    item[0x2e] = 0x14;
    item[0x31] = 0x14;
    item[0x32] = 0xf3;
    item[0x33] = 1;
    item[0x40] = 0x17;
    item[0x41] = 0x89;
    items.push(item);
    ready(t.record, item, env.itemTypes, recalculate(t.record.slice(), items, env.itemTypes).slots, true);
  }
  book.rearm?.(t);
}

/** the spells ported here */
export const COMBAT_SPELLS = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 29, 30, 32, 33, 38, 42, 44, 45, 47, 48, 49, 50, 52, 53, 54, 55, 87, 99, 31,
  58, 71, 94, 100, 10, 26, 27, 28, 43, 34, 51, 12, 13, 14, 35, 31, 37, 39, 40, 41, 46,
]);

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
    casterLevel: (spell) => casterLevel(caster.record, spell, book.table, book.fromItem),
    unported: (e) => book.unported?.(e),
    hears: book.hears && ((e) => book.hears!(e)),
  };
  c.effects.world = effectWorld(book, () => caster, (f, when) => moment(c.effects, w, f, when));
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

/** a healing or a lifting, told with its burst (0x2A3BC, sound 4 in a fight) */
function healed(book: Spellbook, t: Fighter, amount?: number): void {
  if (book.env.inFight) book.env.sound?.(4);
  book.say?.('healed', t, amount);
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
  wound(book, t, w.damage, (f, when) => moment(c.effects, w, f, when), c.env);
}

/** what is left of damage, done: harm, a spell being cast is lost, and one who goes down */
function wound(book: Spellbook, t: Fighter, amount: number, hear: (f: Fighter, when: number) => void, env: CombatEnv = book.env): void {
  if (!amount) return;
  if (env.inFight) env.sound?.(3);
  harm(env, t, amount);
  book.say?.('hurt', t, amount);
  t.combat[C.mayCast] = 0;
  if (t.combat[C.spell]) {
    book.say?.('lost', t);
    forget(t, t.combat[C.spell]);
    t.combat[C.spell] = 0;
  }
  if (t.record[0x19b]) return;
  book.say?.('down', t);
  fallen(book, t);
  hear(t, 0xd);
  if (!t.record[0x19b]) book.remove(t);
}

/** 0x1EA6A: what going down ends */
export function fallen(book: Pick<Spellbook, 'effects' | 'setEffects' | 'lostWhenDown' | 'field' | 'all'>, f: Fighter): void {
  for (let i = 1; i < 20; i++) {
    const id = book.lostWhenDown[i];
    const at = book.effects(f).findIndex((e) => e[0] === id);
    if (at < 0) continue;
    const gone = book.effects(f)[at];
    book.setEffects(f, book.effects(f).filter((_, k) => k !== at));
    if (id === CLOUDING) endCloud(book, f, gone);
    release(book, gone);
    restoreSide(f, gone);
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
  if (book.env.inFight) book.env.sound?.(4);
  book.say?.('held', t);
}

/** 0x3CD54: every chosen target saves, may be missed, is hurt, gains the spell's effect */
function common(c: Cast, list: (Fighter | null)[], opts: { damage?: number; type?: number; level?: number; ends?: number } = {}): void {
  const { book, id, w, env } = c;
  const row = spellRow(book.table, id);
  let amount = opts.damage ?? 0;
  w.kind = amount ? opts.type ?? 0 : 0;
  if (!list.length) return;
  const level = opts.level || casterLevel(c.caster.record, id, book.table, book.fromItem);
  for (const t of list) {
    if (!t) continue;
    let saved = row[8] ? savingThrow(env, t, row[9], 0) : false;
    // a touch spell must hit; a miss counts for the rest of the casting
    if (row[2] === 0xff) {
      book.recalc?.(t);
      moment(c.effects, w, t, 0xb);
      if (!toHit(env, c.caster, t, t.record[0x19f])) { amount = 0; saved = true; }
    }
    if (amount) damage(c, t, amount, row[8], saved);
    if (s8(row[10]) > 0) addEffect(c, t, row[10], duration(c.caster.record, id, book.table, (n, s) => dice(env, n, s), book.fromItem), level, opts.ends ?? 0, row[8], saved);
  }
  w.kind = 0;
}

/** the routines by spell number (table at A4-0x9B6) */
function routine(c: Cast, chosen: Fighter[], spot: { x: number; y: number }): void {
  const { book, id, caster, env } = c;
  const list: (Fighter | null)[] = chosen.slice();
  const level = () => casterLevel(caster.record, id, book.table, book.fromItem);
  switch (id) {
    case 1: case 2: {
      // bless the own side (not those in melee), curse the other
      const side = id === 1 ? caster.record[0x19c] : caster.record[0x19c] ? 0 : 1;
      common(c, chosen.map((t) => (t.record[0x19c] !== side || (id === 1 && book.adjacent(t) > 0) ? null : t)));
      return;
    }
    // cure light, serious and critical wounds: the first one chosen
    case 3: case 58: case 71: {
      if (!chosen.length) return;
      const amount = id === 3 ? dice(env, 1, 8) : id === 58 ? (dice(env, 2, 8) + 1) & 0xff : (dice(env, 3, 8) + 3) & 0xff;
      if (heal(chosen[0].record, amount)) book.say?.('healed', chosen[0], amount);
      return;
    }
    // two spells items alone carry: a blast and a heal (the third, 98, asks a line routine: not ported)
    case 87: common(c, list, { damage: dice(env, 3, 10), type: 10 }); return;
    case 99:
      if (!chosen.length) return;
      if (heal(chosen[0].record, (dice(env, 2, 4) + 2) & 0xff)) book.say?.('healed', chosen[0]);
      return;
    // knock: a word and nothing more
    case 31: common(c, list); return;
    // mirror images: 1d4 of them kept above the caster's level
    case 32: {
      const images = dice(env, 1, 4);
      common(c, list, { level: ((images << 4) | level()) & 0xff });
      return;
    }
    // prayer remembers whose side it is on
    case 42: common(c, list, { level: (level() + (caster.record[0x19c] << 4)) & 0xff }); return;
    // fireball: a die of six a level
    case 47: {
      const n = level();
      if (book.env.noCount) return;
      c.w.dice = n;
      c.w.area = true;
      // indoors the game takes everybody round the aimed square itself
      common(c, book.around?.(spot.x, spot.y, 2) ?? list, { damage: dice(env, n, 6), type: 9 });
      return;
    }
    // haste and slow: as many of one side as the caster has levels; the opposite spell is only ended
    case 48: case 55: {
      const side = id === 48 ? caster.record[0x19c] : caster.record[0x19c] ? 0 : 1;
      const opposite = id === 48 ? 42 : 39;
      let room = level();
      c.w.area = true;
      const kept = chosen.map((t) => {
        if (t.record[0x19c] !== side || !room) return null;
        room--;
        if (!has(book, t, opposite)) return t;
        book.say?.('healed', t);
        const at = book.effects(t).findIndex((e) => e[0] === opposite);
        book.setEffects(t, book.effects(t).filter((_, k) => k !== at));
        return null;
      });
      common(c, kept);
      for (const t of kept) if (t) moment(c.effects, c.w, t, 0x12);
      return;
    }
    // cause disease: its effect has something to do when it ends
    case 40: common(c, list, { ends: 1 }); return;
    // cure blindness, cure disease: each takes one effect of its kind from the first chosen
    case 37: case 39: {
      const t = chosen[0];
      if (!t) return;
      const cure = (effect: number) => {
        const list = book.effects(t);
        const at = list.findIndex((e) => e[0] === effect);
        if (at < 0) return false;
        if (list[at][5]) book.unported?.(effect);
        book.setEffects(t, list.filter((_, k) => k !== at));
        return true;
      };
      let any = false;
      if (id === 37) any = cure(0x21);
      else {
        any = cure(0x22);
        if (cure(0x2b)) { any = true; cure(0x2c); cure(0x1f); }
        if (cure(0x32)) { any = true; cure(0x39); }
      }
      if (any && id === 37) healed(book, t);
      else if (any) book.say?.('healed', t);
      return;
    }
    // enlarge and strength: the first one chosen
    case 12: case 35: {
      const t = chosen[0];
      if (!t) return;
      const turns = () => duration(caster.record, id, book.table, (n, s) => dice(env, n, s), book.fromItem);
      const done = withAttributes(book, t, (w, limits) => strengthen(w, id, level(), turns, (n, s) => dice(env, n, s), limits));
      book.say?.(done ? 'held' : 'unaffected', t);
      return;
    }
    // reduce: a failed save ends an enlargement
    case 13: {
      const t = chosen[0];
      if (!t || savingThrow(env, t, 4, 0)) return;
      const e = book.effects(t).find((x) => x[0] === 0x0c);
      if (!e) return;
      takeOff(book, t, e);
      book.say?.('healed', t);
      return;
    }
    // friends: 2d4 more charisma for the caster, carried by the effect
    case 14:
      common(c, list, { level: dice(env, 2, 4), ends: 1 });
      withAttributes(book, caster, (w, limits) => recalcStat(w, 5, limits));
      return;
    // lightning: a die of six a level, at whoever was aimed at
    case 51: {
      const at = chosen[0];
      if (!at) return;
      const n = level();
      bolt(c, at, dice(env, n, 6));
      return;
    }
    // dispel magic: every effect that is not for good may go, by the two levels
    case 41: case 46: {
      const mine = level();
      // the game's quirk: it goes over the first one chosen once for every one chosen
      for (let n = 0; n < chosen.length; n++) {
        const t = chosen[0];
        let any = false;
        for (const e of [...book.effects(t)]) {
          if (e[4] === 0xff) continue;
          const theirs = e[4] & 0x0f;
          const chance = (mine > theirs ? (mine - theirs) * 5 + 50 : mine < theirs ? 50 - (theirs - mine) * 2 : 50) & 0xff;
          if (dice(env, 1, 100) > chance) continue;
          if (e[5] && ![0x0c, 0x0e, 0x26, 0x28, 0x92].includes(e[0])) book.unported?.(e[0]);
          takeOff(book, t, e);
          any = true;
        }
        if (any) healed(book, t);
      }
      dispelClouds(c, spot, mine);
      return;
    }
    // charm: a person, no more than one hit die's worth over it
    case 10: {
      const t = chosen[0];
      if (!t) return;
      if (t.record[0x11b] > 1 || t.record[0xde] > 1) {
        book.say?.('unaffected', t);
        return;
      }
      common(c, list, { level: (level() + (caster.record[0x19c] << 7)) & 0xff, ends: 1 });
      const e = book.effects(t).find((x) => x[0] === CHARMED);
      if (e) charmed(book, t, e);
      return;
    }
    // slow poison: nothing for the dead proper
    case 26: {
      const t = chosen[0];
      if (!t || t.record[0x19a] === 1 || !has(book, t, POISONED)) return;
      const r = t.record;
      if (!r[0x1a9]) r[0x1a9] = 1;
      common(c, list, { level: 0xff, ends: 1 });
      // 0x20C74 -> 0x1F908: on their feet again where they stand
      const under = book.field && footprint(book.field.ground, t, 8);
      if (under && !under.occupant && under.tile && book.field!.ground.tables.tiles[under.tile * 4] < 0xff) {
        r[0x19a] = 0;
        r[0x19b] = 1;
        book.kill?.(t);
      } else book.unported?.(SLOW_POISON);
      book.setEffects(t, [...book.effects(t), makeEffect(SLOWED_POISON, 10, 0xff, 1)]);
      return;
    }
    // snake charm: as many hit points of snakes as the caster has
    case 27: {
      let left = caster.record[0x1a9];
      const snakes = (book.all?.() ?? []).filter((t) => {
        if (t.record[0x11b] !== 0x0e || left < t.record[0x1a9]) return false;
        left -= t.record[0x1a9];
        return true;
      });
      common(c, snakes);
      return;
    }
    // spiritual hammer
    case 28: {
      common(c, list, { ends: 1 });
      if (chosen[0]) hammer(c, chosen[0]);
      return;
    }
    // remove curse: the spell first, else the first cursed thing carried
    case 43: {
      const t = chosen[0];
      if (!t) return;
      const curse = book.effects(t).find((e) => e[0] === CURSED);
      if (curse) {
        takeOff(book, t, curse);
        healed(book, t);
        return;
      }
      const item = book.items?.(t).find((i) => i[0x37]);
      if (!item) return;
      item[0x35] = 0;
      if (item[0x41] > 0x7f) {
        book.unported?.(item[0x41]);
        withAttributes(book, t, (m, limits) => recalcAll(m, limits));
      }
      return;
    }
    case 34: {
      stinkingCloud(c, spot);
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
    case 23: case 49: case 94: {
      // hold: the fewer chosen, the harder to save against; last chosen first
      const mod = [undefined, id === 23 ? -2 : -3, -1, 0, 0][chosen.length] ?? 0;
      c.w.area = true;
      const row = spellRow(book.table, id);
      for (let i = chosen.length - 1; i >= 0; i--) {
        const t = chosen[i];
        // 0x3D75C: a flash (and its sound) to each after the first
        if (i < chosen.length - 1 && env.inFight) env.sound?.(2);
        let saved = savingThrow(env, t, row[9], mod);
        if ((t.record[0x11b] > 1 || t.record[0xde] > 1) && id !== 94) saved = true;
        addEffect(c, t, row[10], duration(caster.record, id, book.table, (n, s) => dice(env, n, s), book.fromItem), level(), 0, row[8], saved);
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
 * 0x3CFAA in a fight. `chosen` is what the picker gave and `spot` the square
 * it aimed at (nobody and no square: called off); `spend` whether calling off
 * still uses the spell up.
 */
export function castInFight(book: Spellbook, caster: Fighter, id: number, chosen: Fighter[], spend = false, spot?: { x: number; y: number }): Casting {
  const env = book.env;
  if (has(book, caster, 0x4a) && dice(env, 1, 2) === 1) {
    book.say?.('fizzle', caster);
    return { cast: false };
  }
  if (!chosen.length && !spot) {
    if (spend && !book.fromItem) forget(caster, id);
    return { cast: false };
  }
  removeAll(book, caster, 0x19);
  if (!book.fromItem) forget(caster, id);
  if (env.inFight) env.sound?.(id === 0x2f ? 11 : id === 0x33 ? 8 : 2);
  routine(start(book, caster, id), chosen, spot ?? chosen[0]);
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

/**
 * 0x160E0: would the spell catch a friend? `caught` is who stands within the
 * table's radius (byte 15) of where it would go off. Every friend among them
 * rolls a save against it (at -2 for the party, +8 for the others), unless a
 * save only negates; one failure and the spell is not chosen.
 */
export function endangersFriends(env: CombatEnv, table: Uint8Array, caster: Fighter, id: number, caught: Fighter[]): boolean {
  const row = spellRow(table, id), side = caster.record[0x19c];
  let out = false;
  for (const t of caught) {
    if (t.record[0x19c] === (side ? 0 : 1) || row[8] === 1) continue;
    if (!savingThrow(env, t, row[9], side ? 8 : -2)) out = true;
  }
  return out;
}

/** 0x3CB96: how far a spell reaches, in squares */
export function rangeOf(table: Uint8Array, caster: Uint8Array, id: number, item = false): number {
  const row = spellRow(table, id);
  const v = (row[3] * (item ? 6 : casterLevel(caster, id, table)) + row[2]) & 0xff;
  return !v && row[6] ? 1 : v === 0xff ? 1 : v;
}

/** 0x161BA: would this spell do, at this level of urgency? */
export function fits(c: Choosing, caster: Fighter, id: number, urgency: number): boolean {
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

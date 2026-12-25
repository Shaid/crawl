/**
 * A fight in the remake: sets the verified parts up (monsters.ts,
 * battlefield.ts, turns.ts, player.ts, fight.ts, weapon.ts) and runs the
 * game's round order (0x1428C), stopping where the player has to answer. The
 * whole fight is plain data, so a save can be made at any stop.
 *
 * Ours: the menus' wording and keys, the list of targets to aim at, how the
 * spell cursor steps from one to the next (who and what a spell may be aimed
 * at is the game's picker, aim.ts), the treasure page
 * (share / take) and the log lines. Spells: those of casting.ts, out of the
 * memory or out of items; turning undead. Not ported: the other spells, the
 * the other clouds (0x1C), the game speed.
 */
import { hitDiceLimits } from '../recalc.ts';
import { addPick, aimAt, aimShape, beginPicks, computerAim, pickTargets, type Aim, type Picked } from '../aim.ts';
import { buildField, muster, placeAll, readTables, type Encounter, type FieldEnv } from '../battlefield.ts';
import { C, dice, movement, nextActor, prepare, savingThrow, type CombatEnv, type Fighter } from '../combat.ts';
import { casterLevel, expireEffects, spellRow } from '../camp.ts';
import { castInFight, chooseSpell, effectWorld, endangersFriends, fits, forget, fallen, inCloud, effectGone, rangeOf, COMBAT_SPELLS, type Spellbook } from '../casting.ts';
import { moment as effectsAt, working, type EffectEnv } from '../effects.ts';
import { endOfRound, settle, AFTER_EFFECTS, type Result } from '../fight.ts';
import { itemName, recalculate, sheetValues, tooMuch } from '../items.ts';
import { chooseItem, isScroll, itemSpell, scrollSpells, useItem } from '../itemuse.ts';
import { monsterEffects, monsterItems, monsterRecord, scale } from '../monsters.ts';
import * as player from '../player.ts';
import { footprint, inField, opponents, reachList, sizeOf, readTurnTables, distance, type Cloud, type TurnTables } from '../sight.ts';
import * as turns from '../turns.ts';
import { mayTurn, turnUndead } from '../turning.ts';
import { arm, chooseWeapon } from '../weapon.ts';
import { fromBase64, toBase64, type GameJson } from './data.ts';
import { nameOf, type Character } from './party.ts';

export interface Side extends Character {
  /** not one of the party */
  monster: boolean;
  /** a monster's picture in Cpic */
  picture?: number;
}

export type Asking = 'turn' | 'move' | 'done' | 'aim' | 'ally' | 'flee' | 'goOn' | 'after' | 'treasure' | 'spell' | 'target' | 'use' | 'scroll';

export interface Fight {
  /** rounds ended since the engine last moved the clock on (a minute each) */
  minutes?: number;
  /** stinking clouds lying on the field */
  clouds?: Cloud[];
  /** the game's data the fight runs on (not saved) */
  json?: GameJson;
  who: Side[];
  fighters: Fighter[];
  battle: turns.Battle;
  asking: Asking;
  /** whose turn it is (place in `who`), -1 between turns */
  actor: number;
  /** what the walk started from */
  from: player.MoveStart | null;
  /** the direction a question is about, or the target aimed at */
  pending: { dir?: number; aim?: number };
  target: number;
  log: string[];
  /** the numbers of the game's sound calls not yet played (not saved) */
  sounds: number[];
  result: Result | null;
  /** party words 0x7EE6 and 0x7EE3, and the effects that end with a fight */
  ground: { revive: boolean; noItems: boolean; partySize: number };
  /** an outdoor fight: the other ground pictures */
  wild: boolean;
  ending: number[];
  words: Setting['words'];
  /** those the player set to Quick this round (ours: the game keeps them so until Space) */
  quick: number[];
  /** a spell being aimed by the player; `item`: its place in the actor's pack when it comes out of one */
  casting: { id: number; chosen: number[]; pending: boolean; item?: number; left: number; size: number } | null;
  /** the square a spell is being aimed at */
  cursor?: { x: number; y: number };
  /** the scroll chosen to read from */
  reading?: number;
}

export interface Setting {
  json: GameJson;
  members: Character[];
  pick(n: number): number;
  monsters: { id: number; count: number; picture: number }[];
  /** map square the party is on, the square the field is built around, facing 0/2/4/6, squares to the other side */
  place: Pick<Encounter, 'partyX' | 'partyY' | 'centreX' | 'centreY' | 'facing' | 'distance' | 'noRubble' | 'dungeon' | 'terrain'>;
  door: FieldEnv['door'];
  wall: FieldEnv['wall'];
  square: FieldEnv['square'];
  /** script words: difficulty 4CF4, no missiles 4CF7, no way back 4D01, surprise 7ECB, morale 7EC6, bonuses 7F72/71/70 */
  words: { noMagic?: number; difficulty: number; noMissiles: number; noWayBack: number; surprise: number; morale: number; moveBonus: number; partyHit: number; monsterHit: number };
  ground: { revive: boolean; noItems: boolean };
}

const DATA = new WeakMap<GameJson, { data: Uint8Array; tables: TurnTables; types: Uint8Array; spells?: Uint8Array }>();
function fixed(json: GameJson) {
  let v = DATA.get(json);
  if (!v) {
    const data = fromBase64(json.exeData);
    DATA.set(json, v = { data, tables: readTurnTables(data, readTables(data)), types: fromBase64(json.itemTypes) });
  }
  return v;
}

const say = (f: Fight, line: string) => {
  f.log.push(line);
  if (f.log.length > 40) f.log.splice(0, f.log.length - 40);
};
export const nameIn = (f: Fight, x: Fighter) => nameOf(x.record) || `no. ${f.fighters.indexOf(x) + 1}`;
const who = (f: Fight, x: Fighter) => f.who[f.fighters.indexOf(x)];

const NOTES: Record<turns.Note['kind'], string> = {
  forced: 'runs', panic: 'panics', surrender: 'gives up', away: 'got away', blocked: 'cannot get away', bandage: 'is bandaged',
  sweep: 'sweeps', guard: 'guards', move: '', leaves: 'leaves',
};

/** the facts the combat rules read, over a fight's own people */
function environment(f: Fight, json: GameJson, pick: (n: number) => number, words: Setting['words'], round: number, counts: [number, number]): CombatEnv & turns.TurnHooks {
  const { data, types } = fixed(json);
  const helpless = Array.from({ length: 4 }, (_, i) => data[0x7ffe - 0x5f3f + 1 + i]);
  const has = (x: Fighter, id: number) => who(f, x).effects.some((e) => e[0] === id);
  const recalc = (x: Fighter) => {
    arm(f.battle.env, x, recalculate(x.record, who(f, x).items, types).slots);
  };
  const values = working();
  const table = spellsOf(json);
  const actor = () => (f.actor < 0 ? null : f.fighters[f.actor]);
  const heard: EffectEnv = {
    pick,
    actor,
    hasEffect: has,
    save: (x, cls, mod) => savingThrow(f.battle.env, x, cls, mod),
    spellSaves: (spell) => !!spellRow(table, spell)[8],
    casterLevel: (spell) => casterLevel(actor()?.record ?? new Uint8Array(0x1b2), spell, table),
  };
  const hear = (x: Fighter, when: number) => {
    heard.world ??= effectWorld(book(f, json), actor, hear);
    effectsAt(heard, values, x, when);
  };
  return {
    // what an effect does to a blow or a save
    vars: values,
    moment: hear,
    loseSpell: (x, spell) => { forget(x, spell); say(f, `${nameIn(f, x)} loses the spell`); },
    castSpell: (x) => computerCast(f, json, x),
    useItem: (x) => computerUse(f, json, x),
    turnUndead: (x) => {
      if (!mayTurn(x) || !undead(f, x)) return false;
      doTurn(f, json, x);
      return true;
    },
    castPending: (x, spell) => {
      x.combat[C.spell] = 0;
      cast(f, json, x, spell, computerPick(f, json, x, spell), true);
    },
    clouds: (x) => inCloud(book(f, json), x),
    pick, itemTypes: types, counts, inFight: true, round, surprise: words.surprise, moveBonus: words.moveBonus,
    partyHit: words.partyHit, monsterHit: words.monsterHit, areaHit: words.difficulty, distance: () => 0,
    helpless: (x) => helpless.some((id) => has(x, id)),
    hasEffect: has,
    removeEffect: (x, id) => { const w = who(f, x); w.effects = w.effects.filter((e) => e[0] !== id); },
    recalc,
    chooseWeapon: (x) => {
      const target = x.combat[0xf] ? f.fighters[x.combat[0xf] - 1] : null;
      chooseWeapon(f.battle.env, {
        fighter: x, items: who(f, x).items, target, noMissiles: f.battle.areaNoCount,
        pressed: () => opponents(f.battle, x, 1).length > 0,
      });
    },
    dropAmmo: (x, item) => { const w = who(f, x); w.items = w.items.filter((i) => i !== item); recalc(x); },
    // 0x1EA2C: whoever strikes is seen again
    strikes: (x) => {
      const w = who(f, x);
      for (const e of w.effects.filter((i) => i[0] === 0x19)) {
        w.effects = w.effects.filter((i) => i !== e);
        effectGone(book(f, json), x, e);
      }
    },
    blow: (b) => say(f, `${nameIn(f, b.attacker)} ${b.hit ? `hits ${nameIn(f, b.target)} for ${b.damage}` : `misses ${nameIn(f, b.target)}`}${b.backstab ? ' from behind' : ''}`),
    down: (x) => {
      say(f, `${nameIn(f, x)} falls`);
      fallen(book(f, json), x);
    },
    note: (n) => { if (NOTES[n.kind]) say(f, `${nameIn(f, n.who)} ${NOTES[n.kind]}`); },
    sound: (n) => { f.sounds.push(n); },
  };
}

// ---- spells

const spellsOf = (json: GameJson) => {
  const v = fixed(json);
  return (v.spells ??= fromBase64(json.spells));
};
const spellName = (json: GameJson, id: number) => json.words.spells[id] || `spell ${id}`;
function book(f: Fight, json: GameJson): Spellbook {
  const { data, types } = fixed(json);
  const rearm = (x: Fighter) => { arm(f.battle.env, x, recalculate(x.record, who(f, x).items, types).slots); };
  return {
    env: f.battle.env,
    recalc: rearm,
    rearm,
    morale: (value) => { f.battle.moraleNow = value; },
    field: { ground: f.battle, dungeon: !f.wild, clouds: (f.clouds ??= []), bodies: f.battle.bodies },
    table: spellsOf(json),
    items: (x) => who(f, x).items,
    limits: hitDiceLimits(fromBase64(json.exeData)),
    lostWhenDown: data.subarray(0x7ffe - 0x6e30, 0x7ffe - 0x6e30 + 20),
    effects: (x) => who(f, x).effects,
    setEffects: (x, list) => { who(f, x).effects = list; },
    adjacent: (x) => opponents(f.battle, x, 1).length,
    all: () => f.fighters,
    setTarget: (x, t) => turns.setTarget(f.battle, x, t),
    countSides: () => player.countSides(f.battle),
    reaches: (x, radius) => reachList(f.battle, x.x, x.y, sizeOf(f.battle, x), radius, 0xff).map((e) => f.battle.combatants[e.id - 1].fighter),
    around: (x, y, radius) => reachList(f.battle, x, y, 1, radius, 0xff).map((e) => f.battle.combatants[e.id - 1].fighter),
    target: (x) => turns.targetOf(f.battle, x),
    endTurn: (x) => turns.endTurn(x),
    kill: () => player.countSides(f.battle),
    readied: (x, slot) => recalculate(x.record, who(f, x).items, types).slots[slot] ?? null,
    strike: (a, t) => { turns.strike(f.battle, a, t, false, null); },
    surrender: (x) => {
      say(f, `${nameIn(f, x)} gives up`);
      turns.leave(f.battle, x, 4);
      if (x.record[0x19c] === 1) f.battle.fled++;
    },
    standUp: (x, hp) => {
      if (!turns.standUp(f.battle, x, hp)) return false;
      player.countSides(f.battle);
      return true;
    },
    expired: (x) => {
      x.record[0x19a] = 6;
      x.record[0x19b] = 0;
      x.record[0x1a9] = 0;
      player.countSides(f.battle);
      say(f, `${nameIn(f, x)} falls dead`);
      fallen(book(f, json), x);
      turns.remove(f.battle, x);
    },
    tell: (what, x, t) => say(f, `${nameIn(f, x)} ${{
      grabs: 'takes hold of', acid: 'spits acid at', diseased: 'spreads sickness to', weakened: 'grows weak', charmed: 'bends the will of', rises: 'gets up again',
    }[what]}${t ? ` ${nameIn(f, t)}` : ''}`),
    remove: (x) => turns.remove(f.battle, x),
    say: (what, x, amount) => say(f, `${nameIn(f, x)} ${{ unaffected: 'shrugs it off', hurt: `takes ${amount}`, down: 'falls', lost: 'loses a spell', fizzle: 'fumbles the spell', healed: 'is healed', held: 'is under a spell' }[what]}`),
  };
}

const undead = (f: Fight, x: Fighter) => opponents(f.battle, x, 0xff)
  .some((n) => { const t = f.battle.combatants[n - 1].fighter; return !t.combat[0x12] && t.record[0xe9] > 0 && t.record[0xe9] < 13; });

function doTurn(f: Fight, json: GameJson, x: Fighter): void {
  say(f, `${nameIn(f, x)} calls on the gods against the undead`);
  // the game's table, with the row before it (see turning.ts)
  const out = turnUndead(f.battle, x, fixed(json).data.subarray(0x7ffe - 0x6ea4 - 10));
  for (const t of out) say(f, `${nameIn(f, t.who)} ${t.destroyed ? 'crumbles to dust' : 'flees the holy sign'}`);
  if (!out.length) say(f, 'The dead pay no heed.');
}

const friendsCaught = (f: Fight, json: GameJson, x: Fighter, at: Fighter, spell: number) => {
  const table = spellsOf(json);
  const list = reachList(f.battle, at.x, at.y, 1, spellRow(table, spell)[0xf], 0xff).map((e) => f.battle.combatants[e.id - 1].fighter);
  return endangersFriends(f.battle.env, table, x, spell, list);
};

/** memorised spells a member can cast here: byte 11 of the spell table and the ports we have */
export function castable(_f: Fight, json: GameJson, x: Fighter): number[] {
  if (!x.combat[C.mayCast]) return [];
  const table = spellsOf(json);
  const ids = Array.from(x.record.subarray(0x1e, 0x1e + 84)).filter((id) => id && id < 0x54 && COMBAT_SPELLS.has(id) && spellRow(table, id)[0xb]);
  return [...new Set(ids)];
}

/** the computer's (and Quick's) choice: the game's picker (aim.ts) */
function computerPick(f: Fight, json: GameJson, x: Fighter, id: number, item = false): Picked | null {
  const table = spellsOf(json), env = f.battle.env;
  return pickTargets(f.battle, x, id, {
    table, item, computer: true, dice: (n, sides) => dice(env, n, sides),
    aim: () => computerAim(f.battle, x, table, id, item),
  });
}

const near = (f: Fight, from: Fighter, range: number) =>
  reachList(f.battle, from.x, from.y, sizeOf(f.battle, from), range, 0xff, false)
    .map((e) => f.battle.combatants[e.id - 1].fighter).filter((t) => t.record[0x19b]);

/** cast now; `spend`: called off still uses it up */
function cast(f: Fight, json: GameJson, x: Fighter, id: number, picked: Picked | null, spend = false): void {
  say(f, `${nameIn(f, x)} casts ${spellName(json, id)}`);
  castInFight(book(f, json), x, id, picked?.targets ?? [], spend, picked ?? undefined);
  player.countSides(f.battle);
}

/** true when it takes a while: it goes off when the caster's next turn comes */
function delayed(f: Fight, json: GameJson, x: Fighter, id: number): boolean {
  const time = Math.trunc(spellRow(spellsOf(json), id)[0xc] / 3);
  if (!time) return false;
  const at = C.initiative, left = (x.combat[at] << 8) | x.combat[at + 1];
  const rest = time < left ? left - time : 1;
  x.combat[at] = rest >> 8;
  x.combat[at + 1] = rest & 0xff;
  x.combat[C.spell] = id;
  say(f, `${nameIn(f, x)} starts a spell`);
  return true;
}

const readMagic = (f: Fight, x: Fighter) => who(f, x).effects.some((e) => e[0] === 0x10);

/** the spells a readied item would give here: its own, or what its scroll shows */
function itemSpells(f: Fight, x: Fighter, item: Uint8Array): number[] {
  const types = f.battle.env.itemTypes;
  if (!item[0x35]) return [];
  const list = isScroll(types, item) ? scrollSpells(x.record, readMagic(f, x), types, item.slice()) : itemSpell(item) ? [itemSpell(item)] : [];
  return list.filter((id) => COMBAT_SPELLS.has(id));
}

/** places in the pack of the items 'Use' offers */
const usableItems = (f: Fight, x: Fighter) => who(f, x).items.map((_, i) => i).filter((i) => itemSpells(f, x, who(f, x).items[i]).length);

/** 0x30A88 in a fight: the casting, and what it costs */
function useNow(f: Fight, json: GameJson, x: Fighter, item: Uint8Array, spell: number, picked: Picked | null): void {
  const side = who(f, x), env = f.battle.env, table = spellsOf(json);
  say(f, `${nameIn(f, x)} calls on ${itemName(item, json.words.items, false, false).trim()}`);
  const out = useItem({
    types: env.itemTypes, record: x.record, items: side.items, item, chosen: spell, inFight: true,
    fightSpell: (s) => !!spellRow(table, s)[0xb],
    cast: (s) => {
      castInFight({ ...book(f, json), fromItem: true }, x, s, picked?.targets ?? [], false, picked ?? undefined);
      return false;
    },
    endTurn: () => turns.endTurn(x), pick: env.pick,
  });
  side.items = out.items;
  if (!out.cast) say(f, 'The writing means nothing to them.');
  arm(env, x, recalculate(x.record, side.items, env.itemTypes).slots);
  player.countSides(f.battle);
  turns.endTurn(x);
}

/** 0x162BA: the computer takes an item when one suits (its choice of targets is ours) */
function computerUse(f: Fight, json: GameJson, x: Fighter): boolean {
  const b = f.battle, table = spellsOf(json);
  const item = chooseItem({
    env: b.env, types: b.env.itemTypes, items: who(f, x).items, may: !!x.combat[2],
    others: b.env.counts[x.record[0x19c] ? 0 : 1], noMagic: !!f.words.noMagic,
    fits: (spell, urgency) => fits({
      env: b.env, table, forced: false, sides: b.env.counts,
      opponents: (range) => opponents(b, x, range).map((n) => b.combatants[n - 1].fighter),
      someoneHurt: () => near(f, x, 1).some((t) => t.record[0x19c] === x.record[0x19c] && t.record[0x1a9] < t.record[0x78]),
      friendsNear: (at, id) => friendsCaught(f, json, x, at, id),
    }, x, spell, urgency),
  });
  if (!item) return false;
  const spell = itemSpell(item);
  if (!COMBAT_SPELLS.has(spell)) return false;
  const picked = computerPick(f, json, x, spell, true);
  if (!picked) return false;
  useNow(f, json, x, item, spell, picked);
  return true;
}

function computerCast(f: Fight, json: GameJson, x: Fighter): boolean {
  const b = f.battle, table = spellsOf(json);
  const id = chooseSpell({
    env: b.env, table, forced: false, sides: b.env.counts,
    opponents: (range) => opponents(b, x, range).map((n) => b.combatants[n - 1].fighter),
    someoneHurt: () => near(f, x, 1).some((t) => t.record[0x19c] === x.record[0x19c] && t.record[0x1a9] < t.record[0x78]),
    friendsNear: (at, spell) => friendsCaught(f, json, x, at, spell),
  }, x);
  if (!id || !COMBAT_SPELLS.has(id)) return false;
  const picked = computerPick(f, json, x, id);
  if (!picked) return false;
  if (delayed(f, json, x, id)) return true;
  cast(f, json, x, id, picked);
  turns.endTurn(x);
  return true;
}

/** the player's spell is on its way; null: called off */
function release(f: Fight, json: GameJson, x: Fighter, id: number, picked: Picked | null): void {
  const { pending, item } = f.casting!;
  f.casting = null;
  f.cursor = undefined;
  if (item !== undefined) {
    useNow(f, json, x, who(f, x).items[item], id, picked);
    return advance(f);
  }
  if (!pending && delayed(f, json, x, id)) return advance(f);
  x.combat[C.spell] = 0;
  cast(f, json, x, id, picked, pending);
  turns.endTurn(x);
  advance(f);
}

/** what the game allows the cursor to take where it stands */
function aimed(f: Fight, x: Fighter, at = f.cursor!): Aim | null {
  const c = f.casting!, table = spellsOf(f.json!);
  return aimAt(f.battle, x, at.x, at.y, rangeOf(table, x.record, c.id, c.item !== undefined), aimShape(table, c.id).kind === 'area', c.id !== 0x53);
}

/** those the cursor may jump to, nearest first (the stepping is ours) */
function candidates(f: Fight, x: Fighter): { x: number; y: number; who: number }[] {
  const lying = f.battle.bodies.map((d) => ({ x: d.x, y: d.y, who: f.fighters.indexOf(d.fighter) }));
  const standing = f.fighters.map((t, who) => ({ x: t.x, y: t.y, who })).filter((t) => f.battle.combatants[t.who].size);
  return [...standing, ...lying]
    .filter((t) => !f.casting!.chosen.includes(t.who) && aimed(f, x, t)?.target === f.fighters[t.who])
    .sort((a, b) => distance(f.battle, x, f.fighters[a.who]) - distance(f.battle, x, f.fighters[b.who]) || a.who - b.who);
}

function moveCursor(f: Fight, x: Fighter, at: { x: number; y: number }): void {
  f.cursor = { x: at.x, y: at.y };
  const t = aimed(f, x)?.target;
  f.target = t ? f.fighters.indexOf(t) : -1;
  turns.recentre(f.battle, at.x, at.y, 3);
}

function aimSpell(f: Fight, json: GameJson, x: Fighter, id: number, pending: boolean, item?: number): void {
  const table = spellsOf(json), env = f.battle.env;
  const need = beginPicks({ table, item: item !== undefined, dice: (n, sides) => dice(env, n, sides) }, x, id);
  f.casting = { id, chosen: [], pending, left: need.left, size: 0, ...(item === undefined ? {} : { item }) };
  if (aimShape(table, id).kind === 'self') return release(f, json, x, id, { targets: [x], x: x.x, y: x.y });
  f.asking = 'target';
  // a spell the table marks as seeking an opponent starts the cursor on one
  const seeks = !!spellRow(table, id)[0xe];
  f.cursor = { x: x.x, y: x.y };
  const list = candidates(f, x);
  moveCursor(f, x, (seeks ? list.find((t) => f.fighters[t.who].record[0x19c] !== x.record[0x19c]) : list.find((t) => f.fighters[t.who] === x)) ?? list[0] ?? x);
}

/** the player's answer while aiming a spell (0x192B2) */
function aimChoice(f: Fight, json: GameJson, x: Fighter, label: string): void {
  const c = f.casting!, table = spellsOf(json), shape = aimShape(table, c.id);
  const chosen = () => c.chosen.map((i) => f.fighters[i]);
  const picked = (targets: Fighter[]): Picked => {
    const last = targets[targets.length - 1] ?? x;
    return { targets, x: last.x, y: last.y };
  };
  if (label === 'Next' || label === 'Prev') {
    const list = candidates(f, x);
    const at = list.findIndex((t) => t.x === f.cursor!.x && t.y === f.cursor!.y);
    const k = at < 0 ? (label === 'Next' ? 0 : list.length - 1) : (at + (label === 'Next' ? 1 : list.length - 1)) % list.length;
    if (list[k]) moveCursor(f, x, list[k]);
    return;
  }
  if (label === 'Pick') {
    const aim = aimed(f, x)!;
    if (shape.kind === 'area' || shape.kind === 'one') {
      return release(f, json, x, c.id, pickTargets(f.battle, x, c.id, { table, computer: false, dice: () => 0, aim: () => aim }));
    }
    const picks = { targets: chosen(), x: x.x, y: x.y, left: c.left, size: c.size, done: false };
    addPick(table, picks, c.id, aim, false);
    c.chosen = picks.targets.map((t) => f.fighters.indexOf(t));
    c.left = picks.left;
    c.size = picks.size;
    const more = candidates(f, x);
    if (picks.done || !more.length) return release(f, json, x, c.id, picked(picks.targets));
    moveCursor(f, x, more[0]);
    return;
  }
  // Done or Exit: whatever was chosen goes off; the sleep kind goes off even on nobody
  if (c.chosen.length || shape.kind === 'weak') return release(f, json, x, c.id, picked(chosen()));
  // breaking off still costs the item its turn and charge
  if (c.pending || c.item !== undefined) return release(f, json, x, c.id, null);
  f.casting = null;
  f.cursor = undefined;
  turns.recentre(f.battle, x.x, x.y, 0);
  f.asking = 'turn';
}

const copyOf = (c: Character): Character => ({ record: c.record.slice(), items: c.items.map((i) => i.slice()), effects: c.effects.map((e) => e.slice()) });

/** the monsters named by the script, as records, items and effects */
export function loadMonsters(json: GameJson, list: Setting['monsters'], difficulty: number): Side[] {
  const out: Side[] = [];
  let slot = 8;
  const bytes = (from: Record<string, string>, id: number) => (from[String(id)] ? fromBase64(from[String(id)]) : undefined);
  for (const m of list) {
    const stored = bytes(json.monsters.cha, m.id);
    if (!stored) continue;
    const record = monsterRecord(stored);
    scale(record, difficulty);
    record[0x147] = slot;
    const base: Character = { record, items: monsterItems(bytes(json.monsters.itm, m.id)), effects: monsterEffects(bytes(json.monsters.spc, m.id)) };
    // the game's limit of combatants of the other side
    // every copy after the first gets its items and effects in reverse order (0x2CE6A prepends them)
    for (let i = 0; i < m.count && out.length < 63; i++) {
      const c = copyOf(base);
      if (i) { c.items.reverse(); c.effects.reverse(); }
      out.push({ ...c, monster: true, picture: m.picture });
    }
    slot++;
  }
  return out;
}

export function startFight(s: Setting): Fight {
  const { tables, types } = fixed(s.json);
  const party: Side[] = s.members.map((c, i) => {
    // the party's records are the ones fought with: what happens to them stays
    c.record[0x147] = i;
    return Object.assign(c, { monster: false }) as Side;
  });
  const people = [...party, ...loadMonsters(s.json, s.monsters, s.words.difficulty)];
  const fighters: Fighter[] = people.map((p) => ({ record: p.record, combat: new Uint8Array(0x18), weapon: null, ammo: null, x: 0, y: 0 }));
  const env: FieldEnv = { tables, pick: s.pick, door: s.door, wall: s.wall, square: s.square };
  const map = buildField(env, s.place as Encounter);
  muster(s.place as Encounter, { partySize: party.length, morale: s.words.morale }, fighters);
  const field = placeAll(env, s.place as Encounter, map, fighters);

  const f: Fight = { who: people, fighters, battle: null as unknown as turns.Battle, asking: 'turn', actor: -1, from: null, pending: {}, target: -1, log: [], sounds: [255, 14, 18], result: null,
    ground: { ...s.ground, partySize: party.length }, words: s.words, quick: [], casting: null, wild: !s.place.dungeon,
    ending: Array.from(fixed(s.json).data.subarray(AFTER_EFFECTS, AFTER_EFFECTS + 20)),
    json: s.json,
  };
  // those with no room are taken out of the fight
  const placed = field.combatants.map((c) => c.fighter);
  f.who = placed.map((x) => people[fighters.indexOf(x)]);
  f.fighters = placed;
  const counts: [number, number] = [0, 0];
  f.battle = turns.battle({
    tables, map: field.map, combatants: field.combatants, view: { x: 0, y: 0 }, facing: s.place.facing, enemyShare: 100,
    morale: s.words.morale, env: environment(f, s.json, s.pick, s.words, 0, counts),
  });
  f.battle.bodies = field.bodies;
  f.battle.noWayBack = s.words.noWayBack === 1;
  f.battle.areaNoCount = f.battle.env.noCount = s.words.noMissiles !== 0;
  for (const x of f.fighters) {
    if (who(f, x).monster) x.record[0x19d] = 1;
    arm(f.battle.env, x, recalculate(x.record, who(f, x).items, types).slots);
    // a monster's own choice of weapon comes with its turn
  }
  const lead = f.fighters.find((x) => x.record[0x19b]) ?? f.fighters[0];
  turns.recentre(f.battle, lead.x, lead.y, 0);
  player.countSides(f.battle);
  turns.countEnemies(f.battle);
  say(f, 'A fight!');
  newRound(f);
  advance(f);
  return f;
}

function newRound(f: Fight): void {
  for (const i of f.quick) f.fighters[i].record[0x19d] = 0;
  f.quick = [];
  for (const x of f.fighters) prepare(f.battle.env, x);
  // the surprise counts for the first round only
  f.battle.env.surprise = 0;
}

/** run on until the player is asked something */
export function advance(f: Fight): void {
  const b = f.battle;
  for (let guard = 0; guard < 4000; guard++) {
    f.actor = -1;
    player.countSides(b);
    const x = b.gotAway ? null : nextActor(b.env, f.fighters);
    if (!x) {
      let asked = false;
      roundPasses(f, f.json!);
      const end = endOfRound(b, () => { asked = true; return false; });
      if (end.dying) say(f, 'A comrade is dying');
      if (end.over) {
        if (asked) { f.asking = 'goOn'; return; }
        finish(f);
        return;
      }
      newRound(f);
      continue;
    }
    if (!turns.beginTurn(b, x)) continue;
    if (x.record[0x19d]) {
      f.actor = f.fighters.indexOf(x);
      turns.computerTurn(b, x);
      continue;
    }
    if (!x.record[0x19b]) { turns.endTurn(x); continue; }
    f.actor = f.fighters.indexOf(x);
    f.asking = 'turn';
    f.target = -1;
    // a spell begun earlier is aimed now
    if (x.combat[C.spell]) aimSpell(f, f.json!, x, x.combat[C.spell], true);
    return;
  }
  // a guard of ours
  say(f, 'The fight breaks off.');
  finish(f);
}

/**
 * The clock step the end of a round begins with (0x1298C: one turn off every
 * timed effect), and what an effect that ran out leaves behind.
 */
function roundPasses(f: Fight, json: GameJson): void {
  const before = f.who.map((w) => [...w.effects]);
  f.minutes = (f.minutes ?? 0) + 1;
  expireEffects(f.who, 1, 1);
  const spells = book(f, json);
  f.who.forEach((w, i) => {
    for (const e of before[i]) if (!w.effects.includes(e)) effectGone(spells, f.fighters[i], e);
  });
}

function finish(f: Fight): void {
  for (const i of f.quick) f.fighters[i].record[0x19d] = 0;
  f.quick = [];
  const list = f.fighters.map((fighter, i) => ({ fighter, items: f.who[i].items }));
  const result = settle(list, f.ground, (fighter, index) => {
    const w = who(f, fighter);
    w.effects = w.effects.filter((e) => e[0] !== f.ending[index]);
  });
  f.result = result;
  f.actor = -1;
  f.asking = 'after';
  if (result.lost) say(f, 'The fight is lost.');
  else if (result.fled) say(f, 'You got away.');
  else {
    say(f, 'Victory.');
    say(f, `${result.experience} experience for everyone.`);
  }
}

export const hasTreasure = (r: Result) => r.coins.some((c) => c) || r.treasure.length > 0;

/** the enemies of the one aiming, nearest first (ours) */
function targets(f: Fight): number[] {
  const me = f.fighters[f.actor];
  return f.fighters.map((_, i) => i)
    .filter((i) => f.fighters[i].record[0x19b] && f.fighters[i].record[0x19c] !== me.record[0x19c])
    .sort((a, b) => distance(f.battle, me, f.fighters[a]) - distance(f.battle, me, f.fighters[b]) || a - b);
}

export function options(f: Fight): string[] {
  const b = f.battle, x = f.actor < 0 ? null : f.fighters[f.actor];
  switch (f.asking) {
    case 'turn': return [...(x!.combat[C.movement] ? ['Move'] : []), 'Aim', ...(castable(f, f.json!, x!).length ? ['Cast'] : []), ...(mayTurn(x!) ? ['Turn'] : []), ...(usableItems(f, x!).length ? ['Use'] : []), 'Done', 'Quick'];
    case 'use': return [...usableItems(f, x!).map((i, k) => `${String.fromCharCode(65 + k)} ${itemName(who(f, x!).items[i], f.json!.words.items, false, false).trim()}`), 'Exit'];
    case 'scroll': return [...itemSpells(f, x!, who(f, x!).items[f.reading!]).map((id, i) => `${String.fromCharCode(65 + i)} ${spellName(f.json!, id)}`), 'Exit'];
    case 'spell': return [...castable(f, f.json!, x!).map((id, i) => `${String.fromCharCode(65 + i)} ${spellName(f.json!, id)}`), 'Exit'];
    case 'target': return ['Next', 'Prev', ...(aimed(f, x!) && !f.casting!.chosen.includes(f.target) ? ['Pick'] : []), ...(f.casting!.chosen.length ? ['Done'] : []), 'Exit'];
    case 'move': return ['Undo', 'Done'];
    case 'done': return [
      ...(!ranged(f, x!) ? ['Guard'] : []), 'Delay', 'Quit', ...(turns.bandage(b, false) ? ['Bandage'] : []), 'Exit',
    ];
    case 'aim': return ['Next', 'Prev', ...(f.target >= 0 && player.mayAim(b, x!, f.fighters[f.target]) ? ['Target'] : []), 'Exit'];
    case 'ally': case 'flee': case 'goOn': return ['Yes', 'No'];
    case 'after': return [];
    case 'treasure': return [...(f.result!.coins.some((c) => c) ? ['Share'] : []), ...(f.result!.treasure.length ? ['Take'] : []), 'Exit'];
  }
}

const ranged = (f: Fight, x: Fighter) => {
  const t = x.weapon ? f.battle.env.itemTypes.subarray(x.weapon[0x2e] * 16, x.weapon[0x2e] * 16 + 16) : null;
  return !!t && t[0xc] > 1 && (t[0xe] & 0x14) !== 0x14;
};

export function question(f: Fight): string {
  switch (f.asking) {
    case 'ally': return 'Strike a friend?';
    case 'flee': return 'Run off the field?';
    case 'goOn': return 'Fight on?';
    case 'spell': case 'scroll': return 'Which spell?';
    case 'use': return 'Which item?';
    case 'target': {
      const name = spellName(f.json!, f.casting!.id);
      if (f.target >= 0) return `${name} on ${nameIn(f, f.fighters[f.target])}`;
      return aimed(f, f.fighters[f.actor]) ? `${name} on this square` : `${name}: cannot be aimed there`;
    }
    case 'aim': return f.target < 0 ? 'No target' : `Target: ${nameIn(f, f.fighters[f.target])}`;
    case 'move': return `Steps left: ${f.fighters[f.actor].combat[C.movement] >> 1}`;
    default: return '';
  }
}

class Need extends Error {
  readonly what: 'ally' | 'flee';
  constructor(what: 'ally' | 'flee') { super(what); this.what = what; }
}

/** the turn went on without ending: back to the walk or the menu */
function stay(f: Fight, mode: 'turn' | 'move'): void {
  const x = f.fighters[f.actor];
  if (f.battle.show) turns.recentre(f.battle, x.x, x.y, 2);
  if (mode === 'move' && !player.canWalk(x)) {
    player.endMove(x);
    mode = 'turn';
  }
  f.asking = mode;
}

function walk(f: Fight, dir: number, answer: { ally?: boolean; flee?: boolean }): void {
  const x = f.fighters[f.actor];
  const ask = {
    ally: () => { if (answer.ally === undefined) throw new Need('ally'); return answer.ally; },
    flee: () => { if (answer.flee === undefined) throw new Need('flee'); return answer.flee; },
  };
  let got: player.Stepped;
  try {
    got = player.moveStep(f.battle, x, dir, ask);
  } catch (e) {
    if (!(e instanceof Need)) throw e;
    f.pending = { dir };
    f.asking = e.what;
    return;
  }
  if (got === 'blocked') say(f, 'The way is blocked.');
  if (got === 'refused' && answer.ally === undefined) say(f, 'Not with that weapon.');
  if (got === 'done' || !x.record[0x19b]) advance(f);
  else stay(f, 'move');
}

/** a direction key: walking, or starting to */
export function direct(f: Fight, dir: number): boolean {
  if (f.asking === 'target') {
    // the eight directions move the aim
    const at = { x: f.cursor!.x + f.battle.tables.dx[dir], y: f.cursor!.y + f.battle.tables.dy[dir] };
    if (inField(at.x, at.y)) moveCursor(f, f.fighters[f.actor], at);
    return true;
  }
  if (f.asking === 'turn') {
    const x = f.fighters[f.actor];
    if (!x.combat[C.movement]) return false;
    f.from = player.beginMove(x);
  } else if (f.asking !== 'move') return false;
  f.asking = 'move';
  walk(f, dir, {});
  return true;
}

/** false when the fight is over and closed */
export function choose(f: Fight, label: string, member = 0): boolean {
  const b = f.battle, x = f.actor < 0 ? null : f.fighters[f.actor];
  if (f.asking === 'after') {
    if (f.result && !f.result.lost && !f.result.fled && hasTreasure(f.result)) {
      f.asking = 'treasure';
      return true;
    }
    return false;
  }
  if (!options(f).includes(label)) return true;
  switch (f.asking) {
    case 'turn':
      if (label === 'Move') {
        f.from = player.beginMove(x!);
        f.asking = 'move';
      } else if (label === 'Aim') {
        const list = targets(f);
        f.target = list.length ? list[0] : -1;
        if (f.target >= 0) player.lookAt(b, f.fighters[f.target]);
        f.asking = 'aim';
      } else if (label === 'Cast') f.asking = 'spell';
      else if (label === 'Use') f.asking = 'use';
      else if (label === 'Turn') {
        doTurn(f, f.json!, x!);
        advance(f);
      }
      else if (label === 'Done') f.asking = 'done';
      else {
        f.quick.push(f.actor);
        player.quick(b, x!);
        advance(f);
      }
      break;
    case 'spell': {
      if (label === 'Exit') f.asking = 'turn';
      else aimSpell(f, f.json!, x!, castable(f, f.json!, x!)[label.charCodeAt(0) - 65], false);
      break;
    }
    case 'use': {
      if (label === 'Exit') { f.asking = 'turn'; break; }
      const at = usableItems(f, x!)[label.charCodeAt(0) - 65], item = who(f, x!).items[at];
      const types = b.env.itemTypes;
      if (isScroll(types, item)) {
        // looking at the writing unveils it
        scrollSpells(x!.record, readMagic(f, x!), types, item);
        f.reading = at;
        f.asking = 'scroll';
      } else aimSpell(f, f.json!, x!, itemSpell(item), false, at);
      break;
    }
    case 'scroll': {
      if (label === 'Exit') f.asking = 'turn';
      else aimSpell(f, f.json!, x!, itemSpells(f, x!, who(f, x!).items[f.reading!])[label.charCodeAt(0) - 65], false, f.reading);
      break;
    }
    case 'target':
      aimChoice(f, f.json!, x!, label);
      break;
    case 'move':
      if (label === 'Undo') player.undoMove(b, x!, f.from!);
      player.endMove(x!);
      stay(f, 'turn');
      break;
    case 'done':
      if (label === 'Exit') {
        f.asking = 'turn';
        break;
      }
      if (label === 'Guard') player.guard(b, x!);
      else if (label === 'Delay') player.delay(x!);
      else {
        if (label === 'Bandage') turns.bandage(b);
        turns.endTurn(x!);
      }
      advance(f);
      break;
    case 'aim': {
      if (label === 'Exit') {
        turns.recentre(b, x!.x, x!.y, 0);
        f.asking = 'turn';
        break;
      }
      const list = targets(f), at = list.indexOf(f.target);
      if (label !== 'Target') {
        f.target = list[(at + (label === 'Next' ? 1 : list.length - 1)) % list.length] ?? -1;
        if (f.target >= 0) player.lookAt(b, f.fighters[f.target]);
        break;
      }
      const done = player.aimAttack(b, x!, f.fighters[f.target], () => false);
      if (done === null) break;
      if (done || !x!.record[0x19b]) advance(f);
      else stay(f, 'turn');
      break;
    }
    case 'ally':
    case 'flee': {
      const mode = f.asking;
      walk(f, f.pending.dir!, mode === 'ally' ? { ally: label === 'Yes' } : { flee: label === 'Yes' });
      break;
    }
    case 'goOn':
      if (label === 'Yes') {
        newRound(f);
        advance(f);
      } else finish(f);
      break;
    case 'treasure': {
      const r = f.result!;
      if (label === 'Exit') return false;
      const party = f.fighters.map((fighter, i) => ({ fighter, w: f.who[i] })).filter((p) => !p.w.monster && !r.removed.includes(p.fighter));
      if (label === 'Share') {
        r.coins.forEach((total, k) => {
          party.forEach((p, i) => {
            const rec = p.fighter.record, at = 0xfc + 2 * k;
            const has = (rec[at] << 8) | rec[at + 1];
            const got = Math.min(0xffff, has + Math.floor(total / party.length) + (i < total % party.length ? 1 : 0));
            rec[at] = got >> 8;
            rec[at + 1] = got & 0xff;
          });
          r.coins[k] = 0;
        });
        say(f, 'The money is shared out.');
      } else {
        const to = party.find((p) => f.fighters.indexOf(p.fighter) === member) ?? party[0];
        const item = r.treasure[0];
        if (to.w.items.length >= 16 || tooMuch(to.fighter.record, item)) say(f, `${nameIn(f, to.fighter)} cannot carry more.`);
        else {
          to.w.items.push(item);
          r.treasure.shift();
          recalculate(to.fighter.record, to.w.items, b.env.itemTypes);
          say(f, `${nameIn(f, to.fighter)} takes something.`);
        }
      }
      if (!hasTreasure(r)) return false;
      break;
    }
  }
  return true;
}

/** squares of the window, in the game's 7 x 7 */
export const WINDOW_SQUARES = 7;

export interface Figure {
  x: number;
  y: number;
  /** turned to the left half */
  left: boolean;
  /** a monster's Cpic number, else the party's body and head */
  monster?: number;
  body?: number;
  head?: number;
  /** pairs: colour in the picture, colour shown */
  colours?: [number, number][];
}

export interface FightView {
  /** where it is fought: the ground's colour goes by it */
  dungeon: boolean;
  flooded: boolean;
  /** picture numbers of the ground, 7 x 7 row by row, -1 off the field */
  ground: number[];
  /** those in the window: place in squares and the pictures that make them */
  figures: Figure[];
  /** the square the menu's line is about */
  mark: { x: number; y: number } | null;
  panel: { name: string; hp: number; ac: number; hands: string } | null;
  log: string[];
  question: string;
  /** a list to show beside the field (the spells) */
  list: string[];
  asking: Asking;
  round: number;
}

/** 0x32930: which pictures a party member is made of and their colours */
function figure(f: Fight, i: number, x: number, y: number, data: Uint8Array): Figure {
  const person = f.who[i], r = f.fighters[i].record, left = f.fighters[i].combat[C.facing] > 3;
  if (person.monster || person.picture !== undefined) return { x, y, left, monster: person.picture };
  return { x, y, left, ...figureParts(r, data) };
}

/** 0x32930: a character's two pictures and the colours changed in them */
export function figureParts(r: Uint8Array, data: Uint8Array): { body: number; head: number; colours: [number, number][] } {
  // the pictures of the taller ones ("T") follow 64 later
  const tall = data[0x7ffe - 0x5de5 + r[0x148]] === 'T'.charCodeAt(0) ? 64 : 0;
  const colours: [number, number][] = [];
  for (let k = 0; k < 6; k++) {
    const from = data[0x7ffe - 0x6dba + k], to = data[0x7ffe - 0x6dba + 6 + k];
    colours.push([from, r[0x149 + k]], [to, r[0x1ab + k]]);
  }
  return { body: r[0x146] + tall, head: r[0x145] + tall, colours };
}

export function fightView(f: Fight, json: GameJson): FightView {
  const b = f.battle, v = b.view;
  const ground: number[] = [];
  for (let row = 0; row < WINDOW_SQUARES; row++) {
    for (let col = 0; col < WINDOW_SQUARES; col++) {
      const x = v.x + col, y = v.y + row;
      const kind = x >= 0 && x < 50 && y >= 0 && y < 25 ? b.map[y * 50 + x] : 0;
      const tile = kind ? b.tables.tiles[kind * 4 + 3] : -1;
      // outdoors the slots below RandCom's 34 hold WildCom (0x15396), exported at 100 up
      ground.push(f.wild && tile >= 0 && tile < 34 ? tile + 100 : tile);
    }
  }
  const figures: FightView['figures'] = [];
  f.fighters.forEach((x, i) => {
    if (!b.combatants[i].size || !x.record[0x19b]) return;
    const col = x.x - v.x, row = x.y - v.y;
    if (col < 0 || row < 0 || col >= WINDOW_SQUARES || row >= WINDOW_SQUARES) return;
    figures.push(figure(f, i, col, row, fixed(json).data));
  });
  const at = f.asking === 'target' && f.cursor ? f.cursor : f.asking === 'aim' && f.target >= 0 ? f.fighters[f.target] : f.actor >= 0 ? f.fighters[f.actor] : null;
  const me = f.actor >= 0 ? f.fighters[f.actor] : null;
  return {
    dungeon: !f.wild, flooded: !!f.words.noMissiles,
    ground, figures,
    mark: at ? { x: at.x - v.x, y: at.y - v.y } : null,
    panel: me ? { name: nameIn(f, me), hp: me.record[0x1a9], ac: sheetValues(me.record).armourClass, hands: me.weapon ? 'armed' : '' } : null,
    log: f.log.slice(-10), question: question(f), list: ['spell', 'use', 'scroll'].includes(f.asking) ? options(f) : [], asking: f.asking, round: b.env.round,
  };
}

export const movementLeft = (f: Fight, x: Fighter) => movement(f.battle.env, x);
export const occupantAt = (f: Fight, x: Fighter, dir: number) => footprint(f.battle, x, dir).occupant;

/** the fight as plain data */
export function saveFight(f: Fight, members: Character[]): unknown {
  const b = f.battle;
  const at = (x: Fighter) => f.fighters.indexOf(x);
  return {
    // the party's own are kept with the party, a monster whole
    who: f.who.map((w) => (w.monster ? { record: toBase64(w.record), items: w.items.map(toBase64), effects: w.effects.map(toBase64), picture: w.picture } : { member: members.indexOf(w) })),
    fighters: f.fighters.map((x, i) => ({
      combat: toBase64(x.combat), x: x.x, y: x.y, size: b.combatants[i].size,
      // which of its own items are in its hands
      held: [x.weapon, x.arrows, x.bolts, x.ammo].map((it) => (it ? f.who[i].items.indexOf(it) : -1)),
    })),
    battle: {
      map: toBase64(b.map), view: b.view, show: b.show, facing: b.facing, enemyShare: b.enemyShare, morale: b.morale,
      bodies: b.bodies.map((d) => ({ who: at(d.fighter), x: d.x, y: d.y, tile: d.tile })), fled: b.fled, exit: b.exit,
      swings: b.swings, walk: b.walk, ran: b.ran, moraleNow: b.moraleNow, areaNoCount: b.areaNoCount, noWayBack: b.noWayBack,
      turnedOnFriends: b.turnedOnFriends, gotAway: b.gotAway, quietEnd: b.quietEnd, round: b.env.round, surprise: b.env.surprise,
      counts: b.env.counts,
    },
    asking: f.asking, actor: f.actor, from: f.from, pending: f.pending, target: f.target, log: f.log,
    result: f.result && { ...f.result, treasure: f.result.treasure.map(toBase64), removed: f.result.removed.map(at) },
    clouds: (f.clouds ?? []).map((c) => ({ ...c, owner: at(c.owner) })),
    ground: f.ground, ending: f.ending, words: f.words, quick: f.quick, casting: f.casting, cursor: f.cursor, reading: f.reading, wild: f.wild,
  };
}

/** `members`: the party's characters as loaded, which the fight goes on changing */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function restoreFight(j: any, json: GameJson, members: Character[], pick: (n: number) => number): Fight {
  const { tables } = fixed(json);
  const people: Side[] = j.who.map((w: { member?: number; record: string; items: string[]; effects: string[]; picture?: number }) => (w.member !== undefined
    ? Object.assign(members[w.member], { monster: false })
    : { record: fromBase64(w.record), items: w.items.map(fromBase64), effects: w.effects.map(fromBase64), monster: true, picture: w.picture }));
  const fighters: Fighter[] = j.fighters.map((x: { combat: string; x: number; y: number; held: number[] }, i: number) => {
    const [weapon, arrows, bolts, ammo] = x.held.map((k) => (k >= 0 ? people[i].items[k] : null));
    return { record: people[i].record, combat: fromBase64(x.combat), weapon, arrows, bolts, ammo, x: x.x, y: x.y };
  });
  const f: Fight = {
    who: people, fighters, battle: null as unknown as turns.Battle, asking: j.asking, actor: j.actor, from: j.from, pending: j.pending,
    target: j.target, log: j.log, sounds: [], result: j.result && { ...j.result, treasure: j.result.treasure.map(fromBase64), removed: j.result.removed.map((i: number) => fighters[i]) },
    ground: j.ground, ending: j.ending, words: j.words, quick: j.quick, casting: j.casting ?? null, cursor: j.cursor ?? undefined, reading: j.reading ?? undefined, wild: !!j.wild, json,
  };
  const s = j.battle;
  f.battle = turns.battle({
    tables, map: fromBase64(s.map), combatants: fighters.map((fighter, i) => ({ fighter, size: j.fighters[i].size })),
    view: s.view, facing: s.facing, enemyShare: s.enemyShare, morale: s.morale,
    env: environment(f, json, pick, f.words, s.round, [s.counts[0], s.counts[1]]),
  });
  const b = f.battle;
  b.env.surprise = s.surprise;
  Object.assign(b, {
    show: s.show, fled: s.fled, exit: s.exit, swings: s.swings, walk: s.walk, ran: s.ran, moraleNow: s.moraleNow,
    areaNoCount: s.areaNoCount, noWayBack: s.noWayBack, turnedOnFriends: s.turnedOnFriends, gotAway: s.gotAway, quietEnd: s.quietEnd,
    bodies: s.bodies.map((d: { who: number; x: number; y: number; tile: number }) => ({ fighter: fighters[d.who], x: d.x, y: d.y, tile: d.tile })),
  });
  b.env.noCount = s.areaNoCount;
  f.clouds = (j.clouds ?? []).map((c: Omit<Cloud, 'owner'> & { owner: number }) => ({ ...c, owner: fighters[c.owner] }));
  return f;
}

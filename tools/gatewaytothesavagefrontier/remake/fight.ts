/**
 * A fight in the remake: sets the verified parts up (monsters.ts,
 * battlefield.ts, turns.ts, player.ts, fight.ts, weapon.ts) and runs the
 * game's round order (0x1428C), stopping where the player has to answer. The
 * whole fight is plain data, so a save can be made at any stop.
 *
 * Ours: the menus' wording and keys, the list of targets to aim at, the
 * treasure page (share / take) and the log lines. Not ported: spells (see
 * spellsInFight), what effects do at their moments, turning undead, using
 * items, the clouds, the game speed.
 */
import { buildField, muster, placeAll, readTables, type Encounter, type FieldEnv } from '../battlefield.ts';
import { C, movement, nextActor, prepare, type CombatEnv, type Fighter } from '../combat.ts';
import { endOfRound, settle, AFTER_EFFECTS, type Result } from '../fight.ts';
import { recalculate, sheetValues, tooMuch } from '../items.ts';
import { monsterEffects, monsterItems, monsterRecord, scale } from '../monsters.ts';
import * as player from '../player.ts';
import { footprint, opponents, readTurnTables, distance, type TurnTables } from '../sight.ts';
import * as turns from '../turns.ts';
import { arm, chooseWeapon } from '../weapon.ts';
import { fromBase64, toBase64, type GameJson } from './data.ts';
import { nameOf, type Character } from './party.ts';

export interface Side extends Character {
  /** not one of the party */
  monster: boolean;
  /** a monster's picture in Cpic */
  picture?: number;
}

export type Asking = 'turn' | 'move' | 'done' | 'aim' | 'ally' | 'flee' | 'goOn' | 'after' | 'treasure';

export interface Fight {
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
  result: Result | null;
  /** party words 0x7EE6 and 0x7EE3, and the effects that end with a fight */
  ground: { revive: boolean; noItems: boolean; partySize: number };
  ending: number[];
  words: Setting['words'];
  /** those the player set to Quick this round (ours: the game keeps them so until Space) */
  quick: number[];
}

export interface Setting {
  json: GameJson;
  members: Character[];
  pick(n: number): number;
  monsters: { id: number; count: number; picture: number }[];
  /** map square the party is on, the square the field is built around, facing 0/2/4/6, squares to the other side */
  place: Pick<Encounter, 'partyX' | 'partyY' | 'centreX' | 'centreY' | 'facing' | 'distance' | 'noRubble' | 'dungeon'>;
  door: FieldEnv['door'];
  wall: FieldEnv['wall'];
  square: FieldEnv['square'];
  /** script words: difficulty 4CF4, no missiles 4CF7, no way back 4D01, surprise 7ECB, morale 7EC6, bonuses 7F72/71/70 */
  words: { difficulty: number; noMissiles: number; noWayBack: number; surprise: number; morale: number; moveBonus: number; partyHit: number; monsterHit: number };
  ground: { revive: boolean; noItems: boolean };
}

const DATA = new WeakMap<GameJson, { data: Uint8Array; tables: TurnTables; types: Uint8Array }>();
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
  return {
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
    blow: (b) => say(f, `${nameIn(f, b.attacker)} ${b.hit ? `hits ${nameIn(f, b.target)} for ${b.damage}` : `misses ${nameIn(f, b.target)}`}${b.backstab ? ' from behind' : ''}`),
    down: (x) => say(f, `${nameIn(f, x)} goes down`),
    note: (n) => { if (NOTES[n.kind]) say(f, `${nameIn(f, n.who)} ${NOTES[n.kind]}`); },
  };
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
    for (let i = 0; i < m.count && out.length < 63; i++) out.push({ ...copyOf(base), monster: true, picture: m.picture });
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

  const f: Fight = { who: people, fighters, battle: null as unknown as turns.Battle, asking: 'turn', actor: -1, from: null, pending: {}, target: -1, log: [], result: null,
    ground: { ...s.ground, partySize: party.length }, words: s.words, quick: [],
    ending: Array.from(fixed(s.json).data.subarray(AFTER_EFFECTS, AFTER_EFFECTS + 20)),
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
      turns.computerTurn(b, x);
      continue;
    }
    if (!x.record[0x19b]) { turns.endTurn(x); continue; }
    f.actor = f.fighters.indexOf(x);
    f.asking = 'turn';
    f.target = -1;
    return;
  }
  // a guard of ours
  say(f, 'The fight breaks off.');
  finish(f);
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
    if (!hasTreasure(result)) say(f, 'Nothing to pick up.');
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
    case 'turn': return [...(x!.combat[C.movement] ? ['Move'] : []), 'Aim', 'Done', 'Quick'];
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
      } else if (label === 'Done') f.asking = 'done';
      else {
        f.quick.push(f.actor);
        player.quick(b, x!);
        advance(f);
      }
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
  /** picture numbers of the ground, 7 x 7 row by row, -1 off the field */
  ground: number[];
  /** those in the window: place in squares and the pictures that make them */
  figures: Figure[];
  /** the square the menu's line is about */
  mark: { x: number; y: number } | null;
  panel: { name: string; hp: number; ac: number; hands: string } | null;
  log: string[];
  question: string;
  asking: Asking;
  round: number;
}

/** 0x32930: which pictures a party member is made of and their colours */
function figure(f: Fight, i: number, x: number, y: number, data: Uint8Array): Figure {
  const person = f.who[i], r = f.fighters[i].record, left = f.fighters[i].combat[C.facing] > 3;
  if (person.monster) return { x, y, left, monster: person.picture };
  // the pictures of the taller ones ("T") follow 64 later
  const tall = data[0x7ffe - 0x5de5 + r[0x148]] === 'T'.charCodeAt(0) ? 64 : 0;
  const colours: [number, number][] = [];
  for (let k = 0; k < 6; k++) {
    const from = data[0x7ffe - 0x6dba + k], to = data[0x7ffe - 0x6dba + 6 + k];
    colours.push([from, r[0x149 + k]], [to, r[0x1ab + k]]);
  }
  return { x, y, left, body: r[0x146] + tall, head: r[0x145] + tall, colours };
}

export function fightView(f: Fight, json: GameJson): FightView {
  const b = f.battle, v = b.view;
  const ground: number[] = [];
  for (let row = 0; row < WINDOW_SQUARES; row++) {
    for (let col = 0; col < WINDOW_SQUARES; col++) {
      const x = v.x + col, y = v.y + row;
      const kind = x >= 0 && x < 50 && y >= 0 && y < 25 ? b.map[y * 50 + x] : 0;
      ground.push(kind ? b.tables.tiles[kind * 4 + 3] : -1);
    }
  }
  const figures: FightView['figures'] = [];
  f.fighters.forEach((x, i) => {
    if (!b.combatants[i].size || !x.record[0x19b]) return;
    const col = x.x - v.x, row = x.y - v.y;
    if (col < 0 || row < 0 || col >= WINDOW_SQUARES || row >= WINDOW_SQUARES) return;
    figures.push(figure(f, i, col, row, fixed(json).data));
  });
  const at = f.asking === 'aim' && f.target >= 0 ? f.fighters[f.target] : f.actor >= 0 ? f.fighters[f.actor] : null;
  const me = f.actor >= 0 ? f.fighters[f.actor] : null;
  return {
    ground, figures,
    mark: at ? { x: at.x - v.x, y: at.y - v.y } : null,
    panel: me ? { name: nameIn(f, me), hp: me.record[0x1a9], ac: sheetValues(me.record).armourClass, hands: me.weapon ? 'armed' : '' } : null,
    log: f.log.slice(-10), question: question(f), asking: f.asking, round: b.env.round,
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
    ground: f.ground, ending: f.ending, words: f.words, quick: f.quick,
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
    target: j.target, log: j.log, result: j.result && { ...j.result, treasure: j.result.treasure.map(fromBase64), removed: j.result.removed.map((i: number) => fighters[i]) },
    ground: j.ground, ending: j.ending, words: j.words, quick: j.quick,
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
  return f;
}

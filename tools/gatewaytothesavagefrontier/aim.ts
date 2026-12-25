/**
 * Gateway to the Savage Frontier (Amiga): who and what a spell is aimed at in a
 * fight. Ports of the target picker 0x192B2, the computer's choice in 0x1911C
 * (with 0x18F6C, somebody to heal) and the tests of the player's aiming cursor
 * 0x1A3E8. Checked against them under Unicorn (oracle/aim.py,
 * `__tests__/aim.test.ts`). Which keys move the cursor and how the list of
 * fighters is stepped through are ours.
 */
import { FIELD } from './battlefield.ts';
import { casterLevel, spellRow } from './camp.ts';
import { rangeOf } from './casting.ts';
import type { Fighter } from './combat.ts';
import { inField, reachList, trace } from './sight.ts';
import { choose, seesFighter, targetOf, type Battle } from './turns.ts';

/** somewhere on the field, and whoever is there (standing or lying) */
export interface Aim { x: number; y: number; target: Fighter | null }

const s8 = (v: number) => (v << 24) >> 24;
/** the holding spell effects: a spell giving one of them passes by the helpless */
const HELD = [51, 52, 53, 31];

/** how the spell picks (row byte 6, low four bits) */
export function aimShape(table: Uint8Array, id: number): { kind: 'self' | 'weak' | 'count' | 'area' | 'one'; count: number; radius: number } {
  const byte = spellRow(table, id)[6], low = byte & 0xf;
  if (low === 0) return { kind: 'self', count: 1, radius: 0 };
  if (low === 5) return { kind: 'weak', count: 0, radius: 0 };
  if (low >= 8 && low <= 0xe) return { kind: 'area', count: 1, radius: byte & 7 };
  if (low === 0xf) return { kind: 'one', count: 1, radius: 0 };
  return { kind: 'count', count: (byte & 3) + 1, radius: 0 };
}

/** the one lying on a square, when nobody stands there */
const lying = (b: Battle, x: number, y: number) => {
  let out: Fighter | null = null;
  for (const d of b.bodies) if (d.x === x && d.y === y) out = d.fighter;
  return out;
};

/**
 * 0x1A3E8 for a spell: may `caster` aim at this square? `square`: an empty one
 * will do; `fighters`: somebody may be aimed at (false for spell 0x53).
 */
export function aimAt(b: Battle, caster: Fighter, x: number, y: number, reach: number, square: boolean, fighters: boolean): Aim | null {
  const line = trace(b, caster.x, caster.y, x, y, 0xff);
  if (!line.ok) return null;
  const at = inField(x, y) ? y * FIELD.width + x : -1;
  const who = at < 0 ? 0 : b.occupancy[at];
  const target = who ? b.combatants[who - 1].fighter : at >= 0 && b.map[at] === 0x1f ? lying(b, x, y) : null;
  const under = at < 0 ? 0 : b.map[at];
  if (reach < line.range >> 1 || b.tables.tiles[under * 4] === 0xff) return null;
  if (target ? !seesFighter(b, caster, target) || !fighters : !square) return null;
  return { x, y, target };
}

/** 0x18F6C: a hurt one beside the caster (or the caster), else a fallen one */
export function healTarget(b: Battle, caster: Fighter): Fighter | null {
  let best = 0xff;
  let found: Fighter | null = null;
  let body: Fighter | null = null;
  for (let dir = 0; dir <= 8; dir++) {
    const x = s8(caster.x + b.tables.dx[dir]), y = s8(caster.y + b.tables.dy[dir]);
    const inside = inField(x, y);
    const who = inside ? b.occupancy[y * FIELD.width + x] : 0;
    if (who) {
      const t = b.combatants[who - 1].fighter, r = t.record;
      if (r[0x19c] !== caster.record[0x19c] || r[0x1a9] >= r[0x78]) continue;
      if (r[0x1a9] < best || (t === caster && s8(r[0x78]) / 2 > r[0x1a9])) {
        found = t;
        best = r[0x1a9];
      }
    } else if (inside && b.map[y * FIELD.width + x] === 0x1f) {
      for (const d of b.bodies) if (![6, 7, 8].includes(d.fighter.record[0x19a]) && d.x === x && d.y === y) body = d.fighter;
    }
  }
  return best < 8 || !body ? found : body;
}

/** 0x1911C for a combatant the computer runs: null when nothing will do */
export function computerAim(b: Battle, caster: Fighter, table: Uint8Array, id: number, item = false): Aim | null {
  const row = spellRow(table, id);
  let target: Fighter | null = caster;
  if (row[0xe]) {
    if (!choose(b, caster, rangeOf(table, caster.record, id, item), false, true)) return null;
    target = targetOf(b, caster);
    if (!target || (HELD.includes(row[0xa]) && (b.env.helpless?.(target) ?? false))) return null;
  } else if (id === 3) target = healTarget(b, caster);
  return target && { x: target.x, y: target.y, target };
}

export interface Picking {
  table: Uint8Array;
  /** 2d4 and the like */
  dice(count: number, sides: number): number;
  item?: boolean;
  /** what a single aim gave: the player's cursor or `computerAim`; `square`: an empty one will do */
  aim(square: boolean): Aim | null;
  /** the computer is choosing: a repeat uses up a choice */
  computer: boolean;
  /** told of a repeat (the player) */
  again?(): void;
}

export interface Picked { targets: Fighter[]; x: number; y: number }

/** what a spell has so far, and whether it takes more */
export interface Picks extends Picked { left: number; size: number; done: boolean }

/** the sleep spell's count of an opponent's size (0x4F counts by body) */
const weigh = (id: number, r: Uint8Array) => {
  if (id === 0x4f) return [0, 1, 2, 2, 4][r[0xde]] ?? 0;
  const v = r[0xe5];
  return v < 2 ? 1 : v === 2 ? 2 : v === 3 ? 4 : 8;
};

export function beginPicks(p: Pick<Picking, 'table' | 'dice' | 'item'>, caster: Fighter, id: number): Picks {
  const shape = aimShape(p.table, id);
  const left = shape.kind !== 'weak' ? shape.count : id === 0x4f ? casterLevel(caster.record, id, p.table, p.item) : p.dice(2, 4);
  return { targets: [], x: caster.x, y: caster.y, left, size: 0, done: false };
}

/** one aimed fighter into a list of several (kinds 1..7); false: had already */
export function addPick(table: Uint8Array, picks: Picks, id: number, aim: Aim, computer: boolean): boolean {
  const weak = aimShape(table, id).kind === 'weak';
  const t = aim.target!;
  if (picks.targets.includes(t)) {
    if (computer) picks.left--;
  } else {
    picks.targets.push(t);
    picks.x = aim.x;
    picks.y = aim.y;
    if (weak) {
      // the one who goes over the budget is still taken
      picks.size += weigh(id, t.record);
      if (picks.targets.length > 1 && picks.size > picks.left) picks.done = true;
    } else picks.left--;
    if (picks.left <= 0) picks.done = true;
    return true;
  }
  if (picks.left <= 0) picks.done = true;
  return false;
}

/** 0x192B2: the whole choice; null when the casting is called off */
export function pickTargets(b: Battle, caster: Fighter, id: number, p: Picking): Picked | null {
  const shape = aimShape(p.table, id);
  if (shape.kind === 'self') return { targets: [caster], x: caster.x, y: caster.y };
  if (shape.kind === 'area' || shape.kind === 'one') {
    const a = p.aim(shape.kind === 'area');
    if (!a) return null;
    // a picked fighter alone, else whoever is in reach of the square
    const picked = shape.kind === 'one' ? (p.computer ? targetOf(b, caster) : a.target) : null;
    const targets = picked ? [picked]
      : reachList(b, a.x, a.y, 1, shape.radius, 0xff).map((e) => b.combatants[e.id - 1].fighter);
    return { targets, x: a.x, y: a.y };
  }
  const picks = beginPicks(p, caster, id);
  // the sleep kind asks once even with nothing to spend
  do {
    const a = p.aim(false);
    if (!a?.target) break;
    if (!addPick(p.table, picks, id, a, p.computer)) p.again?.();
  } while (!picks.done && picks.left > 0);
  // the sleep kind is cast even on nobody
  if (!picks.targets.length) return shape.kind === 'weak' ? { targets: [], x: caster.x, y: caster.y } : null;
  const last = picks.targets[picks.targets.length - 1];
  return { targets: picks.targets, x: last.x, y: last.y };
}


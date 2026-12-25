/**
 * Gateway to the Savage Frontier (Amiga): what the player can do in a turn.
 * Ports of the player's turn 0x13DFC: walking 0x137C2 (with the attack by
 * walking into somebody 0x1372C and the question at the edge), aiming
 * 0x1A3E8 / 0x1A2BE with the question before hitting a friend 0x19E38, the
 * "done" menu 0x13C80 and quick 0x13DC4. Checked against them under Unicorn
 * (oracle/player.py, `__tests__/player.test.ts`). The menus themselves and the
 * aiming cursor are ours.
 */
import { occupancy } from './battlefield.ts';
import { C, isRanged, type Fighter } from './combat.ts';
import { distance, footprint, opponents, trace } from './sight.ts';
import {
  ammunition, computerTurn, endTurn, flee, freeBlows, noteAttack, recentre, seesFighter, setTarget,
  standFast, step, strike, sweep, targetOf, thrown, turnTo, type Battle,
} from './turns.ts';

export interface MoveStart { x: number; y: number; facing: number; moves: number }

const hit = (f: Fighter) => f.record[0x19b] !== 0;
const helpless = (b: Battle, f: Fighter) => b.env.helpless?.(f) ?? false;

/** 0x19E38: may `a` strike `t`? `ask` is the player's answer when `t` is a friend. */
export function mayStrike(b: Battle, a: Fighter, t: Fighter, ask: () => boolean): boolean {
  if (a.record[0x19c] === (t.record[0x19c] === 0 ? 1 : 0) || a.record[0x19d]) return true;
  if (!ask()) return false;
  // those who only follow the party turn against it
  b.turnedOnFriends = true;
  for (const c of b.combatants) {
    const f = c.fighter;
    if (f.record[0x19a] === 0 && f.record[0xf7] > 0x7f) {
      f.record[0x19c] = 1;
      f.combat[0xf] = 0;
    }
  }
  countSides(b);
  return true;
}

/** 0x2A6FA */
export function countSides(b: Battle): void {
  const n: [number, number] = [0, 0];
  for (const c of b.combatants) {
    if (c.fighter.record[0x19b]) n[c.fighter.record[0x19c] & 1] = (n[c.fighter.record[0x19c] & 1] + 1) & 0xff;
  }
  b.env.counts[0] = n[0];
  b.env.counts[1] = n[1];
}

/** 0x1372C: walking into somebody. False: not with that weapon. True: the turn is over. */
export function walkInto(b: Battle, a: Fighter, t: Fighter, ask: () => boolean): 'refused' | 'struck' | 'done' {
  if (isRanged(b.env, a) && !thrown(b.env, a)) return 'refused';
  if (!mayStrike(b, a, t, ask)) return 'refused';
  setTarget(b, a, t);
  if (sweep(b, a, t)) return 'done';
  noteAttack(a, t);
  return strike(b, a, t, false, null) ? 'done' : 'struck';
}

export const beginMove = (f: Fighter): MoveStart => ({ x: f.x, y: f.y, facing: f.combat[C.facing], moves: f.combat[C.movement] });

export type Stepped = 'moved' | 'attacked' | 'refused' | 'blocked' | 'stayed' | 'done';

/** one direction key of the walking mode (0x137C2) */
export function moveStep(b: Battle, f: Fighter, dir: number, ask: { flee(): boolean; ally(): boolean }): Stepped {
  turnTo(b, f, dir);
  const at = footprint(b, f, dir);
  if (at.occupant) {
    const r = walkInto(b, f, b.combatants[at.occupant - 1].fighter, ask.ally);
    return r === 'done' ? 'done' : r === 'struck' ? 'attacked' : 'refused';
  }
  if (!at.tile) {
    if (b.noWayBack) return flee(b, f, dir) ? 'done' : 'stayed';
    if (!ask.flee()) return 'stayed';
    return flee(b, f, dir) ? 'done' : 'stayed';
  }
  const c = b.tables.tiles[at.tile * 4];
  const need = c === 0xff ? 0xff : (c * (dir & 1 ? 3 : 2)) & 0xff;
  if (need > f.combat[C.movement]) return 'blocked';
  let done = false;
  freeBlows(b, f, dir);
  if (!hit(f)) done = !!endTurn(f);
  else {
    if (f.combat[C.movement]) step(b, f, dir);
    if (!hit(f)) done = !!endTurn(f);
    b.env.clouds?.(f);
    if (helpless(b, f)) done = !!endTurn(f);
  }
  return done ? 'done' : 'moved';
}

/** the walking mode goes on while there is more than half a square of movement */
export const canWalk = (f: Fighter) => f.combat[C.movement] > 1;

/** take the walk back (no free blows are undone) */
export function undoMove(b: Battle, f: Fighter, from: MoveStart): void {
  f.combat[C.movement] = from.moves;
  f.x = from.x;
  f.y = from.y;
  b.occupancy = occupancy(b.tables, b.combatants);
  recentre(b, from.x, from.y, 0);
  f.combat[C.facing] = from.facing;
}

/** leaving the walking mode */
export function endMove(f: Fighter): void {
  if (f.combat[C.movement] < 2) f.combat[C.movement] = 0;
}

/** the reach of what is held, in squares (1 with nothing that flies) */
export function reachOf(b: Battle, f: Fighter): number {
  const r = f.weapon ? (b.env.itemTypes[f.weapon[0x2e] * 16 + 0xc] - 1) & 0xff : 1;
  return !r || r === 0xff ? 1 : r;
}

/** the aiming screen brings what the cursor is on into the window */
export const lookAt = (b: Battle, t: Fighter) => recentre(b, t.x, t.y, 3);

/** 0x1A3E8: may `f` strike or shoot at `t` from where it stands */
export function mayAim(b: Battle, f: Fighter, t: Fighter): boolean {
  if (t === f) return false;
  const line = trace(b, f.x, f.y, t.x, t.y, 0xff);
  if (!line.ok || reachOf(b, f) < line.range >> 1) return false;
  const under = b.map[(t.y & 0xff) * 50 + (t.x & 0xff)];
  if (b.tables.tiles[under * 4] === 0xff) return false;
  if (!seesFighter(b, f, t)) return false;
  if (!b.occupancy[(t.y & 0xff) * 50 + (t.x & 0xff)] && under === 0x1f) return false;
  if (isRanged(b.env, f)) {
    if (!ammunition(b, f).ok) return false;
    if (opponents(b, f, 1).length && !thrown(b.env, f)) return false;
  }
  return true;
}

/** 0x1A2BE: the attack from the aiming screen. True: the turn is over; null: not done. */
export function aimAttack(b: Battle, f: Fighter, t: Fighter, ask: () => boolean): boolean | null {
  if (!mayStrike(b, f, t, ask)) return null;
  recentre(b, b.view.x + 3, b.view.y + 3, 3);
  if (sweep(b, f, t)) return !!endTurn(f);
  noteAttack(f, t);
  let ammo: Uint8Array | null = null;
  if (isRanged(b.env, f)) {
    const got = ammunition(b, f);
    if (got.ok) {
      ammo = got.item;
      if (thrown(b.env, f) && distance(b, f, t) === 1) ammo = null;
    }
  }
  return strike(b, f, t, false, ammo);
}

/** the "done" menu: wait to the end of the round */
export function delay(f: Fighter): void {
  f.combat[C.initiative] = 0;
  f.combat[C.initiative + 1] = 1;
}

/** 0x2A904 */
export const guard = (b: Battle, f: Fighter) => {
  endTurn(f);
  f.combat[9] = 1;
  b.env.note?.({ kind: 'guard', who: f });
};

export { endTurn as quit, standFast };

/** 0x13DC4 then 0x174A2: the computer plays this one from now on */
export function quick(b: Battle, f: Fighter): void {
  f.record[0x19d] = 1;
  const t = targetOf(b, f);
  if (t && t.record[0x19c] === f.record[0x19c]) f.combat[0xf] = 0;
  computerTurn(b, f);
}


/**
 * Gateway to the Savage Frontier (Amiga): the turns of a fight. Ports of the
 * computer's turn 0x174A2 with its morale 0x17334, target choice 0x1ADF2,
 * attack run 0x16FDA, walk 0x16CB0 / 0x16A78 / 0x17C2A, flight 0x181EC /
 * 0x1E998, the free blows 0x17DFE and 0x17B86, the sweep 0x183FA, the attack
 * wrapper 0x18C90 / 0x18C20 and the view the fight keeps (0x4219E, 0x420CA,
 * the missile flight 0x29D7C): checked against them under Unicorn on made-up
 * fights (oracle/ai.py, `__tests__/turns.test.ts`).
 */
import { FIELD, occupancy } from './battlefield.ts';
import { attack, C, dice, direction, isRanged, movement, word, type CombatEnv, type Fighter } from './combat.ts';
import { distance, footprint, inArc, opponents, sizeOf, stepper, trace, type Ground } from './sight.ts';

/** what the turns raise that is not ported here */
export interface TurnHooks {
  /** record +0xF2: the running effects */
  hasEffect?(f: Fighter, id: number): boolean;
  removeEffect?(f: Fighter, id: number): void;
  /** 0x1EAC4: the effects that made it flee are taken off */
  clearFear?(f: Fighter): void;
  /** 0x18554: does `a` see `t` (only effects can say no) */
  sees?(a: Fighter, t: Fighter): boolean;
  /** 0x29300: the record is worked out again from what is held */
  recalc?(f: Fighter): void;
  /** 0x1660A: the computer picks its weapon */
  chooseWeapon?(f: Fighter): void;
  /** 0x162BA: true when an item was used. The game draws a d7 first. */
  useItem?(f: Fighter): boolean;
  /** 0x16394: true when a spell was begun. The game draws a d7 first. */
  castSpell?(f: Fighter): boolean;
  /** 0x3CFAA: the spell begun in an earlier turn goes off */
  castPending?(f: Fighter, spell: number): void;
  /** 0x16090 / 0x18606 */
  turnUndead?(f: Fighter): boolean;
  /** 0x1E42C: clouds on the cell just entered */
  clouds?(f: Fighter): void;
  /** the last missile is gone: the game moves the item to the ground or drops it (0x299EA) */
  dropAmmo?(f: Fighter, ammo: Uint8Array): void;
  /** our own log, never the game's words */
  note?(n: Note): void;
}

export interface Note { kind: 'forced' | 'panic' | 'surrender' | 'away' | 'blocked' | 'bandage' | 'sweep' | 'guard' | 'move' | 'leaves'; who: Fighter }

export interface Battle extends Ground {
  /** the combat rules; `battle()` fills distance, remove, endTurn and swing */
  env: CombatEnv & TurnHooks;
  /** field struct +2, +4: the corner of the 7 x 7 window */
  view: { x: number; y: number };
  /** -$2816: this turn is shown (the window follows) */
  show: boolean;
  /** -$2802: the party's facing when the fight began */
  facing: number;
  /** -$1A49: hit points the monsters have left, in twentieths times five */
  enemyShare: number;
  /** party word 0x7EC6: the morale of those that have none */
  morale: number;
  /** combatants carried off: who and the ground under the body */
  bodies: { fighter: Fighter; x: number; y: number; tile: number }[];
  /** monsters that fled off the field (area word 0x4D03) */
  fled: number;
  /** the side of the field the party left by (area word 0x4CF9) */
  exit: number;
  /** attacks made by hand 1 and 2 in the last attack (-$1A3C) */
  swings: [number, number, number];
  /** the walk's memory: last direction, refusals */
  walk: { last: number; refused: number };
  /** -$1A46: the attack run has a target (then: whether there was ammunition) */
  ran: boolean;
  /** -$1A4A: the morale last worked out */
  moraleNow: number;
  /** area word 0x4CF7: a missile weapon is never reported as loaded */
  areaNoCount: boolean;
  /** area word 0x4D01: stepping off the field leaves at once, unasked */
  noWayBack: boolean;
  /** party word 0x7C66 set by striking a friend */
  turnedOnFriends: boolean;
  /** -$2812: somebody got away from a field there is no way back onto */
  gotAway: boolean;
  /** -$2811: the fight breaks off at this round if nobody strikes */
  quietEnd: number;
}

const s8 = (v: number) => (v << 24) >> 24;
const hit = (f: Fighter) => f.record[0x19b] !== 0;
const setWord = (f: Fighter, at: number, v: number) => {
  f.combat[at] = (v >> 8) & 0xff;
  f.combat[at + 1] = v & 0xff;
};

export function battle(init: Omit<Battle, 'swings' | 'walk' | 'occupancy' | 'bodies' | 'fled' | 'exit' | 'show' | 'ran' | 'moraleNow' | 'areaNoCount' | 'noWayBack' | 'turnedOnFriends' | 'gotAway' | 'quietEnd'> & Partial<Battle>): Battle {
  const b: Battle = {
    swings: [0, 0, 0], walk: { last: 8, refused: 0 }, bodies: [], fled: 0, exit: 0, show: false, ran: false, moraleNow: 0, areaNoCount: false, noWayBack: false, turnedOnFriends: false, gotAway: false, quietEnd: 15,
    ...init,
    occupancy: occupancy(init.tables, init.combatants),
  };
  const env = b.env;
  env.distance = (a, t) => distance(b, a, t);
  env.remove = (f) => remove(b, f);
  env.endTurn = endTurn;
  env.swing = (hand) => b.swings[hand]++;
  b.env.noCount = b.areaNoCount;
  return b;
}

/** combatant number (1 based) */
export const numberOf = (b: Battle, f: Fighter) => b.combatants.findIndex((c) => c.fighter === f) + 1;
const fighter = (b: Battle, id: number) => b.combatants[id - 1].fighter;
const rebuild = (b: Battle) => {
  b.occupancy = occupancy(b.tables, b.combatants);
};
const helpless = (b: Battle, f: Fighter) => b.env.helpless?.(f) ?? false;
export const seesFighter = (b: Battle, a: Fighter, t: Fighter) => a === t || (b.env.sees?.(a, t) ?? true);
const note = (b: Battle, kind: Note['kind'], who: Fighter) => b.env.note?.({ kind, who });

/** 0x2A8D2 */
export function endTurn(f: Fighter): number {
  setWord(f, C.initiative, 0);
  f.combat[C.spell] = 0;
  f.combat[9] = 0;
  f.combat[C.movement] = 0;
  return 1;
}

// ---- the view

const inWindow = (x: number, y: number) => x >= 0 && x <= 6 && y >= 0 && y <= 6;

/** 0x4219E: move the window so that (x, y) is within `margin` of its middle (0xff: onto it) */
export function recentre(b: Battle, x: number, y: number, margin: number): void {
  const m = margin === 0xff ? 0 : margin;
  let cx = s8(b.view.x + 3), cy = s8(b.view.y + 3);
  x = s8(x);
  y = s8(y);
  if (margin !== 0xff && x >= s8(cx - m) && x <= s8(cx + m) && y >= s8(cy - m) && y <= s8(cy + m)) return;
  if (x < s8(cx - m)) {
    while (x < cx && cx > 3) cx--;
  } else if (x > s8(cx + m)) {
    while (cx < x && cx < 46) cx++;
  }
  if (y < s8(cy - m)) {
    while (y < cy && cy > 3) cy--;
  } else if (y > s8(cy + m)) {
    while (cy < y && cy < 21) cy++;
  }
  b.view = { x: cx - 3, y: cy - 3 };
}

/** 0x420CA: is any (or, with `whole`, every) cell of `f` in the window */
export function onScreen(b: Battle, f: Fighter, whole = false): boolean {
  const size = sizeOf(b, f);
  if (!size) return false;
  let seen = true;
  for (let k = 0; k < 4; k++) {
    const dx = b.tables.cover[(size & 7) * 8 + 2 * k], dy = b.tables.cover[(size & 7) * 8 + 2 * k + 1];
    if (!(size & 7) || dx < 0) continue;
    seen = inWindow(f.x - b.view.x + dx, f.y - b.view.y + dy);
    if (seen !== whole) return seen;
  }
  return seen;
}

const centreOn = (b: Battle, f: Fighter, margin: number, dir = 8) => recentre(b, f.x + b.tables.dx[dir], f.y + b.tables.dy[dir], margin);

/** 0x42466 */
export function turnTo(b: Battle, f: Fighter, dir: number): void {
  if (!onScreen(b, f, true) && b.show) centreOn(b, f, 3);
  f.combat[C.facing] = dir;
}

/** the second sound of 0x19B5C by the item's type */
function missileSound(type: number): number {
  if ([9, 21, 28, 31, 73, 100].includes(type)) return 12;
  if (type === 85 || type === 86 || type === 47 || type === 98 || type === 101) return 6;
  return 9;
}

/** 0x29D7C as far as the window goes: a missile or a weapon flying from `a` to `t` */
export function missile(b: Battle, a: Fighter, t: Fighter, item: number): void {
  // 0x19B5C: one sound as it is let fly, one by what it is
  b.env.sound?.(12);
  b.env.sound?.(missileSound(item));
  const T = b.tables;
  const line = stepper(T, a.x * 3, a.y * 3, t.x * 3, t.y * 3);
  const codes: number[] = [];
  let more = true;
  while (more) {
    more = line.step();
    codes.push(line.dir);
  }
  const count = codes.length - 2;
  if (count < 2) return;
  const src = { x: a.x, y: a.y };
  const dx = t.x - a.x, dy = t.y - a.y;
  const visible = (x: number, y: number) => inWindow(x - b.view.x, y - b.view.y);
  let near = true;
  let cx = b.view.x + 3, cy = b.view.y + 3;
  if (!(visible(a.x, a.y) && visible(t.x, t.y))) {
    if (Math.abs(dx) <= 6 && Math.abs(dy) <= 6) {
      cx = a.x + Math.trunc(dx / 2);
      cy = a.y + Math.trunc(dy / 2);
    } else near = false;
  }
  recentre(b, cx, cy, 0xff);

  let i = 0, mx = 0, my = 0;
  /** the flight through the window; `sign` -1 walks it backwards from the target */
  const walk = (sign: 1 | -1): void => {
    // a later pass starts with the part-squares the walk back left
    let px = (src.x - b.view.x) * 3 + mx, py = (src.y - b.view.y) * 3 + my;
    for (let guard = 0; guard < 1000; guard++) {
      const ax = sign * T.dx[codes[i] ?? 8], ay = sign * T.dy[codes[i] ?? 8];
      px += ax;
      py += ay;
      if (sign === 1) i++;
      else {
        if (px > 18) src.x = b.view.x + 6;
        else if (px < 0) src.x = b.view.x;
        if (py > 18) src.y = b.view.y + 6;
        else if (py < 0) src.y = b.view.y;
      }
      const out = px < 0 || px > 18 || py < 0 || py > 18;
      if (!out && (sign === -1 || i < count)) {
        mx += ax;
        my += ay;
        if (Math.abs(mx) === 3) {
          src.x += Math.sign(mx);
          mx = 0;
        }
        if (Math.abs(my) === 3) {
          src.y += Math.sign(my);
          my = 0;
        }
      }
      // the step that leaves the window is not taken back
      if (sign === -1 && !out) i = (i - 1) & 0xff;
      if (out || (sign === 1 && i >= count)) return;
    }
    throw new Error('turns: a missile that never lands');
  };

  for (let guard = 0; guard < 8; guard++) {
    walk(1);
    if (i >= count) {
      if (!visible(t.x, t.y)) recentre(b, t.x, t.y, 3);
      return;
    }
    // it left the window: look at the target and find where it comes in
    mx = 0;
    my = 0;
    src.x = t.x;
    src.y = t.y;
    const ox = t.x + 3 > 49 ? t.x - 49 : t.x < 3 ? 3 - t.x : 0;
    const oy = t.y + 3 > 24 ? t.y - 24 : t.y < 3 ? 3 - t.y : 0;
    recentre(b, t.x + ox, t.y + oy, 0xff);
    i = count;
    walk(-1);
    if (near) return;
  }
  // the game goes round for ever on some long flights; here the view ends on the target (our change)
  if (!visible(t.x, t.y)) recentre(b, t.x, t.y, 3);
}

// ---- leaving the field

/** 0x4278E: the fallen leave the field */
export function remove(b: Battle, f: Fighter): void {
  if (b.bodies.some((d) => d.fighter === f)) return;
  b.env.sound?.(5);
  if (!onScreen(b, f, true)) centreOn(b, f, 3);
  if (!f.combat[0x15]) {
    const k = (f.y & 0xff) * FIELD.width + (f.x & 0xff);
    b.bodies.push({ fighter: f, x: f.x, y: f.y, tile: b.map[k] });
    if (b.map[k] !== 0x1e) b.map[k] = 0x1f;
  }
  const c = b.combatants[numberOf(b, f) - 1];
  if (c) c.size = 0;
  rebuild(b);
  recentre(b, b.view.x + 3, b.view.y + 3, 3);
  endTurn(f);
}

/** 0x1E998: fled (status 3) or given up (4) */
export function leave(b: Battle, f: Fighter, status: number): void {
  if (!hit(f)) return;
  if (b.show) centreOn(b, f, 3);
  const r = f.record;
  r[0x19b] = 0;
  r[0x19a] = status;
  if (status !== 3) r[0x1a9] = 0;
  const c = b.combatants[numberOf(b, f) - 1];
  if (c) c.size = 0;
  rebuild(b);
  note(b, 'leaves', f);
  if (endTurn(f)) b.env.down?.(f);
}

/** 0x1F908: on their feet again where they lie, with `hp`; false with no room there */
export function standUp(b: Battle, f: Fighter, hp: number): boolean {
  const c = b.combatants[numberOf(b, f) - 1];
  if (!c) return false;
  const gone = !c.size;
  if (gone) {
    c.size = f.record[0xde] & 7;
    rebuild(b);
  }
  const at = footprint(b, f, 8);
  if (at.occupant || !at.tile) {
    if (gone) {
      c.size = 0;
      rebuild(b);
    }
    return false;
  }
  // the body is taken off the ground
  const k = b.bodies.findIndex((d) => d.fighter === f);
  if (k >= 0) {
    const [body] = b.bodies.splice(k, 1);
    if (!b.bodies.some((d) => d.x === body.x && d.y === body.y)) b.map[(body.y & 0xff) * FIELD.width + (body.x & 0xff)] = body.tile;
  }
  f.record[0x19a] = 0;
  f.record[0x19b] = 1;
  f.record[0x1a9] = hp;
  return true;
}

// ---- blows

/** 0x18C20: `t` is being attacked by `a` */
export function noteAttack(a: Fighter, t: Fighter): void {
  t.combat[C.attacked]++;
  let d = (direction(t, a) - t.combat[C.facing] + 8) % 8;
  if (d > 4) d = 8 - d;
  t.combat[C.turned] = (t.combat[C.turned] + d) % 8;
}

/** 0x18C90: face each other, send the missile, strike, spend the ammunition. True: the turn is over. */
export function strike(b: Battle, a: Fighter, t: Fighter, fromBehind: boolean, ammo: Uint8Array | null): boolean {
  const env = b.env, r = a.record;
  b.show = true;
  b.quietEnd = (env.round + 15) & 0xff;
  let look = 0;
  if (t.combat[C.attacked] < 2 && !fromBehind) {
    look = direction(t, a);
    t.combat[C.facing] = (look + 4) % 8;
  } else if (onScreen(b, t)) {
    look = t.combat[C.facing];
    if (!fromBehind) t.combat[C.facing] = (look + 4) % 8;
  }
  if (onScreen(b, t)) turnTo(b, t, look);
  turnTo(b, a, direction(a, t));
  setTarget(b, a, t);
  if (ammo) missile(b, a, t, ammo[0x2e]);
  const held = a.weapon?.[0x2e];
  if (held === 0x2f || held === 0x65) missile(b, a, t, held);
  let done = 1;
  if (r[0x1a1] || r[0x1a2]) {
    b.swings = [0, 0, 0];
    done = attack(env, a, t, fromBehind, ammo);
    if (ammo) {
      if (ammo[0x3a] > 0) ammo[0x3a] -= b.swings[1];
      if (!ammo[0x3a]) env.dropAmmo?.(a, ammo);
      env.recalc?.(a);
    }
  }
  if (done) done = endTurn(a);
  if (onScreen(b, a)) turnTo(b, a, a.combat[C.facing]);
  return done !== 0;
}

/** +0xC of the combat block, the combatant aimed at; ours keeps its number in the last byte */
export const targetOf = (b: Battle, f: Fighter) => (f.combat[0xf] ? fighter(b, f.combat[0xf]) : null);
export function setTarget(b: Battle, f: Fighter, t: Fighter | null): void {
  f.combat[0xf] = t ? numberOf(b, t) : 0;
}

/** 0x17B86: those on guard next to `mover` strike */
function guards(b: Battle, mover: Fighter): void {
  for (const id of opponents(b, mover, 1)) {
    if (!hit(mover)) continue;
    const g = fighter(b, id);
    if (!g.combat[9] || helpless(b, g)) continue;
    centreOn(b, mover, 2);
    g.combat[9] = 0;
    note(b, 'guard', g);
    noteAttack(g, mover);
    strike(b, g, mover, false, null);
  }
}

/** 0x17DFE: whoever is left behind by the next step strikes at the back */
export function freeBlows(b: Battle, mover: Fighter, dir = mover.combat[C.facing]): void {
  const before = opponents(b, mover, 1);
  if (!before.length) return;
  const { x, y } = mover;
  mover.x = x + b.tables.dx[dir];
  mover.y = y + b.tables.dy[dir];
  const still = opponents(b, mover, 1);
  mover.x = x;
  mover.y = y;
  for (const id of before) {
    if (still.includes(id) || !hit(mover)) continue;
    b.show = true;
    const a = fighter(b, id);
    if (helpless(b, a) || !seesFighter(b, a, mover) || b.env.hasEffect?.(a, 0x4b) || b.env.hasEffect?.(a, 0x4a)) continue;
    const facing = a.combat[C.facing];
    for (let look = facing + 6; look <= facing + 10; look++) {
      if (word(a, C.initiative) <= 0 && a.combat[C.attacked] && !inArc(b.tables, a.x, a.y, mover.x, mover.y, look % 8)) continue;
      const r = a.record;
      let hand = r[0x11d] ? 1 : 2;
      for (let k = 1; k <= 2; k++) if (r[0x1a0 + k]) hand = k;
      if (!r[0x1a0 + hand]) r[0x1a0 + hand] = 1;
      a.combat[C.slot] = hand;
      const saved = targetOf(b, a);
      strike(b, a, mover, true, null);
      setTarget(b, a, saved);
      break;
    }
  }
}

/** 0x17C2A: one step */
export function step(b: Battle, f: Fighter, dir: number): void {
  const x = s8(f.x + b.tables.dx[dir]), y = s8(f.y + b.tables.dy[dir]);
  const under = x >= 0 && x < FIELD.width && y >= 0 && y < FIELD.height ? b.map[y * FIELD.width + x] : 0;
  const cost = (b.tables.tiles[under * 4] * (dir & 1 ? 3 : 2)) & 0xff;
  f.combat[C.movement] = cost > f.combat[C.movement] ? 0 : f.combat[C.movement] - cost;
  const margin = f.record[0x19d] ? 3 : 1;
  // only for the computer's: the game tests the cell stepped to and then centres on the one being left
  if (f.record[0x19d] && !inWindow(x - b.view.x, y - b.view.y) && b.show) recentre(b, f.x, f.y, 2);
  f.x = x;
  f.y = y;
  rebuild(b);
  if (b.show) recentre(b, x, y, margin);
  f.combat[C.attacked] = 0;
  f.combat[C.turned] = 0;
  note(b, 'move', f);
  b.env.sound?.(10);
  guards(b, f);
  if (!hit(f) || helpless(b, f)) f.combat[C.movement] = 0;
}

/** 0x19DE6: the best half movement of the other side */
function fastestEnemy(b: Battle, f: Fighter): number {
  const side = f.record[0x19c] === 0 ? 1 : 0;
  let best = 0;
  for (const c of b.combatants) {
    if (c.fighter.record[0x19c] !== side || !hit(c.fighter)) continue;
    best = Math.max(best, movement(b.env, c.fighter) >> 1);
  }
  return best;
}

/** 0x18122: which edge of the field a party member left by */
function exitOf(f: Fighter, dir: number): number {
  let d = dir & 6;
  if (dir === 1 && f.y !== 0) d = 2;
  if (dir === 3 && f.x >= 0x30) d = 2;
  else if (dir === 3) d = 4;
  if (dir === 5 && f.x === 0) d = 6;
  if (dir === 7 && f.y === 0) d = 0;
  return d;
}

/** 0x181EC: run off the field */
export function flee(b: Battle, f: Fighter, dir: number): number {
  let away = !opponents(b, f, 0xff).length;
  if (!away) {
    const own = movement(b.env, f) >> 1;
    const theirs = fastestEnemy(b, f);
    away = theirs < own || (theirs === own && dice(b.env, 1, 2) === 1);
  }
  if (away) {
    if (!f.record[0x19c]) b.exit = exitOf(f, dir);
    note(b, 'away', f);
    const side = f.record[0x19c];
    leave(b, f, 3);
    if (side === 1) b.fled++;
    if (b.noWayBack) b.gotAway = true;
  } else note(b, 'blocked', f);
  return endTurn(f);
}

/** 0x16A78: may `f` try the `n`th turn of its mood from `dir` */
function mayStep(b: Battle, f: Fighter, n: number, dir: number): { ok: boolean; off: boolean } {
  const to = (dir + b.tables.tries[f.combat[0x17] * 6 + n]) % 8;
  const at = footprint(b, f, to);
  const no = { ok: false, off: false };
  if (!at.tile) return { ok: false, off: true };
  const cost = b.tables.tiles[at.tile * 4];
  if (cost === 0xff) return no;
  let need = (cost * (to & 1 ? 3 : 2)) & 0xff;
  const moves = f.combat[C.movement];
  if (at.occupant || need >= moves) return no;
  const has = (ids: number[]) => ids.some((id) => b.env.hasEffect?.(f, id));
  if (at.cloudA && !has([0x20, 0x1e, 0x6f, 0x7d, 0x81, 0x3f]) && !f.combat[0x12]) {
    let roll = dice(b.env, 1, 20);
    const made = roll !== 1 && (roll === 20 || ((roll = (roll + s8(f.record[0x18b])) & 0xff), b.env.moment?.(f, 0xc), roll >= f.record[0xdf]));
    if (!made) need = (moves + 1) & 0xff;
  }
  if (at.cloudB && s8(f.record[0xe5]) < 7 && !has([0x81, 0x6f, 0x85]) && !f.combat[0x12] && !has([0x7d])) need = (moves + 1) & 0xff;
  return { ok: moves >= need, off: false };
}

/** 0x164B2: stand and guard, or just end */
export function standFast(b: Battle, f: Fighter): number {
  if (helpless(b, f) || isRanged(b.env, f) || !word(f, C.initiative)) return endTurn(f);
  endTurn(f);
  f.combat[9] = 1;
  note(b, 'guard', f);
  return 1;
}

/** 0x16CB0: one step towards the target, or away */
function walk(b: Battle, f: Fighter): void {
  const env = b.env, r = f.record, c = f.combat;
  if (c[C.movement] >> 1 <= 0 || word(f, C.initiative) <= 0) {
    standFast(b, f);
    return;
  }
  if (r[0xf7] >= 0x80) {
    const roll = dice(env, 1, 100);
    if (roll + b.moraleNow < b.enemyShare && r[0x19c] !== 1) {
      standFast(b, f);
      return;
    }
  }
  if (!c[0x16] && !(r[0x15e] | r[0x15f] | r[0x160] | r[0x161]) && r[0x75] === 5) {
    standFast(b, f);
    return;
  }
  let dir: number;
  if (!c[0x16]) dir = direction(f, targetOf(b, f) ?? f);
  else {
    c[0x17] = dice(env, 1, 2);
    dir = (b.facing - Math.trunc(((b.facing + 2) % 4) / 2)) & 0xff;
    if (!r[0x19c]) dir = (dir + 4) & 0xff;
    dir %= 8;
  }
  let fled = 0, n = 1;
  for (; n < 6 && !fled;) {
    const s = mayStep(b, f, n, dir);
    if (s.ok) break;
    if (c[0x16] && s.off) fled = flee(b, f, dir);
    else n++;
  }
  let stop = 0, to = 0;
  if (fled) {
    c[C.movement] = 0;
    c[0x16] = 0;
    stop = endTurn(f);
  } else {
    to = (b.tables.tries[c[0x17] * 6 + n] + dir) % 8;
    if (n === 6 || (to + 4) % 8 === b.walk.last) {
      b.walk.refused++;
      c[0x17] = (c[0x17] % 6) + 1;
      if (b.walk.refused > 1) {
        setTarget(b, f, null);
        if (b.walk.refused > 2) {
          c[C.movement] = 0;
          stop = 1;
        } else if (!choose(b, f, 0xff, true, false)) stop = standFast(b, f);
      }
    }
    if (n < 6) b.walk.last = to;
    else stop = 1;
  }
  if (stop) return;
  b.show = b.ran || onScreen(b, f) || !r[0x19c];
  turnTo(b, f, to);
  freeBlows(b, f);
  if (!hit(f)) endTurn(f);
  else if (c[C.movement] > 0) step(b, f, c[C.facing]);
  if (!hit(f)) endTurn(f);
  b.env.clouds?.(f);
}

/**
 * 0x1ADF2: keep the target aimed at, or pick one at random from those reached
 * within `range`; a second look ignores walls unless `keep` is refused.
 */
export function choose(b: Battle, f: Fighter, range: number, throughOk: boolean, drop: boolean): boolean {
  let t = targetOf(b, f);
  if (!drop && t && !(t.record[0x19c] !== f.record[0x19c] && hit(t) && seesFighter(b, f, t))) t = null;
  if (drop) t = null;
  setTarget(b, f, t);
  let found = !!t, through = false;
  for (let pass = 0; pass < 2 && !found; pass++) {
    if (pass && !drop) through = true;
    const list = opponents(b, f, range, through);
    let left = list.length, tries = 20;
    while (tries > 0 && !found && left > 0) {
      tries--;
      const k = dice(b.env, 1, left) - 1;
      if (!list[k]) continue;
      const other = fighter(b, list[k]);
      if ((throughOk && through) || seesFighter(b, f, other)) {
        found = true;
        setTarget(b, f, other);
      } else {
        list[k] = 0;
        if (!list.slice(0, left).some(Boolean)) left = 0;
      }
    }
  }
  return found;
}

/** 0x183FA: a fighter fells several weak ones standing round */
export function sweep(b: Battle, a: Fighter, t: Fighter): boolean {
  const r = a.record;
  if (r[0x1a1] >= a.combat[C.b7] || t.record[0xe5] || distance(b, a, t) !== 1) return false;
  const list = opponents(b, a, 1);
  let weak = list.filter((id) => !fighter(b, id).record[0xe5]).length;
  if (weak <= r[0x1a1]) return false;
  weak = Math.min(weak, a.combat[C.b7]);
  note(b, 'sweep', a);
  const at = list.findIndex((id) => fighter(b, id) === t);
  if (at > 0) {
    list[at] = list[0];
    list[0] = numberOf(b, t);
  }
  for (const id of list) {
    const x = fighter(b, id);
    if (weak <= 0 || x.record[0xe5]) continue;
    noteAttack(a, x);
    r[0x1a1] = 1;
    strike(b, a, x, false, null);
    weak--;
  }
  return true;
}

/** 0x2B1F2: a party member who is dying is bandaged instead */
export function bandage(b: Battle, act = true): boolean {
  let found = false;
  for (const c of b.combatants) {
    const f = c.fighter;
    if (f.combat[0x15] || f.record[0x19c] || f.record[0x19a] !== 5) continue;
    found = true;
    if (!act) continue;
    f.record[0x19a] = 4;
    f.combat[C.dying] = 0;
    note(b, 'bandage', f);
    act = false;
  }
  return found;
}

/** 0x16FDA: walk up to the target and strike. True: the turn is over. */
export function attackRun(b: Battle, f: Fighter): boolean {
  const env = b.env, r = f.record, c = f.combat;
  b.walk = { last: 8, refused: 0 };
  let going = true, done = false, rounds = 0;
  env.moment?.(f, 0xe);
  if (!r[0x19c] && bandage(b)) setWord(f, C.initiative, 0);
  if (!word(f, C.initiative)) going = false;
  for (let guard = 0; !done && going; guard++) {
    if (guard > 500) throw new Error('turns: an attack run that does not end');
    if (c[0x16]) {
      for (let n = 0; c[C.movement] > 0 && word(f, C.initiative) > 0 && word(f, C.initiative) < 20; n++) {
        if (n > 500) throw new Error('turns: a flight that does not end');
        walk(b, f);
      }
    }
    const init = word(f, C.initiative);
    if (!init || init === 20) going = false;
    else done = false;
    if (done || !going) break;
    if (++rounds > 20) {
      done = true;
      going = !standFast(b, f);
    }
    b.ran = false;
    let range = 1;
    if (f.weapon) range = (env.itemTypes[f.weapon[0x2e] * 16 + 0xc] - 1) & 0xff;
    if (!range || range === 0xff) range = 1;
    let t = targetOf(b, f);
    if (t && !(hit(t) && t.record[0x19c])) t = null;
    if (t && seesFighter(b, f, t)) {
      const line = trace(b, f.x, f.y, t.x, t.y, range);
      if (line.ok && line.range >> 1 <= range) b.ran = true;
    }
    if (!b.ran) {
      const list = opponents(b, f, range);
      if (!list.length) {
        if (choose(b, f, 0xff, false, false)) walk(b, f);
        else done = !!standFast(b, f);
      } else {
        t = fighter(b, list[dice(env, 1, list.length) - 1]);
        if (isRanged(env, f) && !thrown(env, f) && opponents(b, f, 1).length) {
          env.chooseWeapon?.(f);
          done = true;
        } else if (distance(b, f, t) === 1 || seesFighter(b, f, t)) b.ran = true;
      }
    }
    if (!b.ran || !t) continue;
    centreOn(b, f, 2, direction(f, t));
    if (sweep(b, f, t)) {
      done = !!endTurn(f);
      continue;
    }
    noteAttack(f, t);
    let ammo: Uint8Array | null = null;
    if (isRanged(env, f)) {
      const got = ammunition(b, f);
      b.ran = got.ok;
      ammo = got.item;
      if (thrown(env, f) && distance(b, f, t) === 1) ammo = null;
    }
    if (strike(b, f, t, false, ammo)) going = false;
    else if (!hit(t)) done = true;
  }
  return !going;
}

/** 0x2AF2E: a weapon that is thrown */
export function thrown(env: CombatEnv, f: Fighter): boolean {
  return isRanged(env, f) && (env.itemTypes[f.weapon![0x2e] * 16 + 0xe] & 0x14) === 0x14;
}

/** 0x2AF70: what a missile weapon shoots; `ok` false when it needs ammunition it has none of */
export function ammunition(b: Battle, f: Fighter): { ok: boolean; item: Uint8Array | null } {
  if (!f.weapon) return { ok: false, item: null };
  const flags = b.env.itemTypes[f.weapon[0x2e] * 16 + 0xe];
  let item: Uint8Array | null = null;
  if (flags & 0x10) item = f.weapon;
  if (flags & 8) {
    if (flags & 1) item = f.arrows ?? null;
    if (flags & 0x80) item = f.bolts ?? null;
  }
  return { ok: !b.areaNoCount && (!!item || flags === 0xa), item };
}

/** 0x17334: a monster that has had enough flees or surrenders. True: its turn is over. */
export function morale(b: Battle, f: Fighter): boolean {
  const env = b.env, r = f.record;
  f.combat[0x16] = 0;
  env.clearFear?.(f);
  if (f.combat[0x12]) {
    f.combat[0x16] = 1;
    note(b, 'forced', f);
    return false;
  }
  if (r[0xf7] <= 0x7f) return false;
  let m = ((r[0xf7] & 0x7f) * 2) & 0xff;
  if (m > 0x66) m = 0;
  b.moraleNow = m;
  env.moment?.(f, 0x11);
  m = b.moraleNow;
  if (100 - Math.trunc((r[0x1a9] * 100) / r[0x78]) <= m && m) return false;
  b.moraleNow = b.enemyShare;
  env.moment?.(f, 0x11);
  m = b.moraleNow;
  if (!(m < ((100 - b.morale) & 0xffff)) && m && r[0x19c]) return false;
  const theirs = fastestEnemy(b, f);
  if (movement(env, f) >> 1 >= theirs) {
    f.combat[0x16] = 1;
    env.removeEffect?.(f, 0x4a);
    env.removeEffect?.(f, 0x4b);
    return false;
  }
  if (r[0x13] <= 5) return false;
  note(b, 'surrender', f);
  leave(b, f, 4);
  endTurn(f);
  return true;
}

/** 0x174A2: the computer plays one combatant */
export function computerTurn(b: Battle, f: Fighter): void {
  const env = b.env, c = f.combat;
  let done = false;
  if (!hit(f)) done = !!endTurn(f);
  let mood = c[0x17];
  if (!(mood >= 1 && mood <= 4 && dice(env, 1, 4) !== 1)) {
    mood = dice(env, 1, 8);
    mood = mood === 8 ? dice(env, 1, 2) + 4 : dice(env, 1, 4);
  }
  c[0x17] = mood;
  if (!done) done = morale(b, f);
  if (c[0x16] && !c[0x12]) note(b, 'panic', f);
  if (done) return;
  if (env.useItem) {
    if (env.useItem(f)) {
      endTurn(f);
      return;
    }
  } else dice(env, 1, 7);
  if (c[C.spell]) {
    env.castPending?.(f, c[C.spell]);
    endTurn(f);
    return;
  }
  if (env.turnUndead?.(f)) {
    endTurn(f);
    return;
  }
  if (env.castSpell) {
    if (env.castSpell(f)) return;
  } else dice(env, 1, 7);
  env.chooseWeapon?.(f);
  for (let guard = 0; !done; guard++) {
    if (guard > 100) throw new Error('turns: a turn that does not end');
    done = choose(b, f, 0xff, true, false) && word(f, C.initiative) > 0 && hit(f) ? attackRun(b, f) : !!standFast(b, f);
  }
}

/** 0x14050: the start of a turn; false when this combatant does not act */
export function beginTurn(b: Battle, f: Fighter): boolean {
  const env = b.env, c = f.combat;
  c[C.attacked] = 0;
  c[C.turned] = 0;
  c[9] = 0;
  env.moment?.(f, 7);
  if (word(f, C.initiative) <= 0) return false;
  if (word(f, C.initiative) === 20) setWord(f, C.initiative, 19);
  b.show = !f.record[0x19c] || onScreen(b, f);
  if (b.show) centreOn(b, f, 2);
  env.recalc?.(f);
  env.moment?.(f, 0xf);
  if (!c[C.spell]) env.moment?.(f, 0x15);
  return word(f, C.initiative) > 0;
}

/** 0x19D84: the share of hit points the monsters have left */
export function countEnemies(b: Battle): void {
  let max = 0, now = 0;
  for (const cb of b.combatants) {
    const r = cb.fighter.record;
    if (r[0x19c] !== 1) continue;
    if (r[0x19b]) now = (now + r[0x1a9]) & 0xffff;
    max = (max + r[0x78]) & 0xffff;
  }
  if (max) b.enemyShare = (Math.trunc(((now * 20) & 0xffff) / max) * 5) & 0xff;
}

/** how many of the other side stand next to a combatant (0x2A732, range 1) */
export const adjacentTo = (b: Battle, f: Fighter): number => opponents(b, f, 1).length;

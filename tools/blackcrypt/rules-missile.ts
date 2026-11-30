/**
 * Black Crypt (Amiga): the weapon-box click `+0x13768(position)` WHOLE (dispatch, every kind's path and the common tail), the quiver / belt refill `+0x12E20`, the
 * flight / landing / hit routine `+0x13F10`, the scroll reader `+0x10BCE` and the three scroll-only routines `+0x641E` / `+0x62D0` / `+0x61B0`. Original TypeScript.
 * HARNESS: rules_oracle/make_vectors_missile.py (families click / scroll / fx: the real routines in musashi on synthetic worlds, every changed A4 byte, the hooked
 * calls and the RNG state compared; rules-missile.test.ts). game-rules section 21.
 *
 * There is no flying object: a shot or a throw is resolved at the click. `+0x13F10` marches the facing line with the ray march `+0x435C` (mode = the
 * character's side), plays the flight animation (UI, with sfx 11 for an arrow or a type-0x28 item whose word +0xE is 1), puts the item on the landing square
 * (or into the carried chain of the monster an arrow hits) and resolves a hit with the missile's own to-hit / damage roll and the death routine `+0x7ED0`.
 */
import { type A4Mem, stepPos } from './rules-spell';
import { OBJ, CELL, freeObj, adjustWeight, itemWeight, adjustVitals, lookupType, recastCancel, revive } from './rules-spell9';
import { useKind } from './rules-attack';
import { ray as marchRay, MoveWorld } from './rules-move';
import { weaponInfo, type BcRng, type RuleTables, type WeaponBase } from './rules';

const CH = (k: number) => 0x1758 + 0xa8 * k;
const getL = (a: A4Mem, o: number) => ((a.w(o) << 16) | a.w(o + 2)) >>> 0;
const setL = (a: A4Mem, o: number, v: number) => { a.setW(o, (v >>> 16) & 0xffff); a.setW(o + 2, v & 0xffff); };
const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const u16 = (v: number) => v & 0xffff;
const isMon = (a: A4Mem, id: number) => (a.b(OBJ(id)) & 0x80) !== 0;
const partyCell = (a: A4Mem) => getL(a, CELL(a.w(0x1742), a.w(0x1740)));
const wallAhead = (a: A4Mem) => (partyCell(a) & ((0x1000 << a.w(0x1744)) >>> 0)) !== 0;

/** the calls the routines make that are not part of this port (each harnessed elsewhere or UI); `site` = the S_1 offset of the call */
export interface MissileHooks {
  /** PlaySfx +0x4AE(id, 0, 0, 0) */
  sfx(id: number, site: number): void;
  /** the event scheduler +0x5EA(type, due, a1, a2, a3, a4, word) */
  sched(type: number, due: number, a1: number, a2: number, a3: number, a4: number, wd: number): void;
  /** the death routine +0x7ED0(P, x, y, 0) after a missile hit (the click's own death call; harnessed as rules-death.ts monsterDeath) */
  death(P: number, x: number, y: number): void;
  /** the melee +0x1451E(item, ch, first, position, cooldown) of kinds 1 / 2 (the sim's melee) */
  melee?(item: number, ch: number, first: number, pos: number, cooldown: number): void;
  /** the item use +0x12FEA(ch, item) of kind 3 (rules-item.ts); its signed result */
  useItem?(ch: number, item: number): number;
  /** the scroll reader +0x10BCE(item) of kind 5 (scrollRead below); its result */
  scroll?(item: number): number;
  /** UI only: the flight animation (+0x21A78 kind 0 arrow / 1 dagger, +0x219B6 any other item by gfx), the hit number, the cursor clear +0x1FAC4, the refusal message */
  ui?(what: 'flight' | 'hit' | 'cursor' | 'refused', args: Record<string, number>): void;
}

/** +0x12E20(ch, hand, sx, sy, row, type, flag), the state part: the item word +0x16 + 2 hand is replaced by the head of the container in equipment word +0x3A + 2 row when
 * that container has contents and is a quiver (word 0 == 5) for type 0x25 or a belt (word 0 == 0x1C) for type 0x28 (the head leaves the container), else by 0; the
 * carried weight long +0xA4 loses the leaving item's weight (+0x11992, unsigned word, no clamp). sx / sy / flag only steer the redraw. */
export function refillHand(a: A4Mem, ch: number, hand: number, row: number, type: number): number {
  const c = CH(ch), q = a.w(c + 0x3a + 2 * row);
  let d2 = 0;
  if (q !== 0 && a.w(OBJ(q) + 0xc) !== 0 && ((type === 0x25 && a.w(OBJ(q)) === 5) || (type === 0x28 && a.w(OBJ(q)) === 0x1c))) {
    d2 = a.w(OBJ(q) + 0xc);
    a.setW(OBJ(q) + 0xc, a.w(OBJ(d2) + 0x12));
    a.setW(OBJ(d2) + 0x12, 0);
  }
  const wt = itemWeight(a, a.w(c + 0x16 + 2 * hand))[0];
  setL(a, c + 0xa4, (getL(a, c + 0xa4) - wt) >>> 0);
  a.setW(c + 0x16 + 2 * hand, d2);
  return d2;
}

/** the A4 image seen as a MoveWorld for the harnessed ray march (rules-move.ts ray, +0x435C) */
function memWorld(a: A4Mem): MoveWorld {
  const w = Object.create(MoveWorld.prototype) as MoveWorld;
  w.cell = (x: number, y: number) => getL(a, CELL(x, y));
  w.w = (id: number, off: number) => a.w(OBJ(id) + off);
  w.b = (id: number, off: number) => a.b(OBJ(id) + off);
  return w;
}

export interface MissileOut { ret: number; range: number; steps: number; blocked: number; hit: number; x: number; y: number; landed: boolean; stuck: boolean; dmg: number; depth: number }
/**
 * +0x13F10(item, ch, side, bonus): the flight. range = 7 - clamp(((weight * 7) & 0xFFFF) / STR >> 4, 1, 6) (divu by the signed STR byte); the item's byte +4 keeps its class
 * nibble and gets 0x10 << facing; the march (mode = ((side + 1) & 3) > 1, the uninitialised object register = the caller's character) returns the squares walked, the
 * blocker and (x, y). 0 squares: nothing more (the item is lost). The cursor routine runs when the item is the cursor item. The flight animation plays when A4+0x1E5E != 0
 * and the party square is not dark (cell bit 29 with light word 0): sfx 11 for type 0x25, or 0x28 with word +0xE == 1.
 * An arrow (0x25) that stopped at a monster goes into its carried chain (head of +0xA) and hurts it. Anything else lands: a non-monster blocker of type 0x12 with
 * word +0x10 == 1 moves the landing to its (+0xC, +0xE); then, repeatedly, a type-0x14 object on the landing square with +0x10 == 0 and +0xA == 0 moves it to its (+0xC, +0xE);
 * the item goes to the END of the final square's chain, its byte +4 gets the corner bits (0x10 << ((d + 3) & 3)) + (0x10 << d), d = (side' + facing) & 3, side' = 3 - side
 * when stopped by an object. A type-0x28 item that stopped at a monster then hurts it too. Hit: the monster's secondary byte +0x12 += 1; weapon lookup +0xBDE8;
 * thr = clamp(7 - ((level - 1) >> 1) - T1[STR] - 2 * b6C + monster byte +2, 2, 20); roll = rand8(20) + bonus + arg + 1; roll >= thr and base != -1:
 * dmg = max(1, rand16(sides) + base + T1[STR] + bonus + arg), hp -= dmg, the death routine (P, x, y), returns dmg + 0x100; else 1. Returns 1 after a plain landing.
 */
export function missile(a: A4Mem, rng: BcRng, t: RuleTables, wb: WeaponBase, item: number, ch: number, side: number, bonus: number, h: MissileHooks): MissileOut {
  const o = OBJ(item), c = CH(ch), f = a.w(0x1744);
  let x = a.w(0x1742), y = a.w(0x1740);
  const str = s16(s8(a.b(c + 0x64))) & 0xffff;
  const q = Math.floor(u16(a.w(o + 8) * 7) / str) & 0xffff;
  let d0 = q >>> 4; if (d0 > 6) d0 = 6; if (d0 < 1) d0 = 1;
  const range = 7 - d0;
  a.setB(o + 4, (a.b(o + 4) & 0xf) + u16(0x10 << f));
  const mode = ((side + 1) & 3) > 1 ? 1 : 0;
  const r = marchRay(memWorld(a), range, f, mode, x, y, ch);
  const out: MissileOut = { ret: 0, range, steps: r.steps, blocked: r.blocked, hit: r.hit, x: r.x, y: r.y, landed: false, stuck: false, dmg: 0, depth: 0 };
  if (r.steps === 0) return out;
  x = r.x; y = r.y;
  let d4 = Math.min(r.steps, 3);
  d4 = d4 < range ? (d4 - 1) * 2 + r.blocked : (d4 - 1) * 2 + 2;
  out.depth = Math.max(1, Math.min(6, d4));
  if (a.w(0x1a22) === item) h.ui?.('cursor', { item });
  const dark = ((partyCell(a) >>> 29) & 1) === 1 && a.w(0x1754) === 0;
  const typ = a.b(o + 5);
  if (a.w(0x1e5e) !== 0 && !dark) {
    if (typ === 0x25) { h.sfx(0xb, 0x140a4); h.ui?.('flight', { kind: 0, depth: out.depth, side: mode }); }
    else if (typ === 0x28 && a.w(o + 0xe) === 1) { h.sfx(0xb, 0x140dc); h.ui?.('flight', { kind: 1, depth: out.depth, side: mode }); }
    else h.ui?.('flight', { gfx: a.w(o), depth: out.depth, side: mode });
  }
  const hit = r.hit;
  if (isMon(a, hit) && typ === 0x25) {
    a.setW(o + 0x12, a.w(OBJ(hit) + 0xa)); a.setW(OBJ(hit) + 0xa, item); out.stuck = true;
  } else {
    if (!isMon(a, hit) && a.b(OBJ(hit) + 5) === 0x12 && a.w(OBJ(hit) + 0x10) === 1) { x = a.w(OBJ(hit) + 0xc); y = a.w(OBJ(hit) + 0xe); }
    let tail = 0;
    for (let again = true, guard = 0; again && guard < 256; guard++) {
      again = false; tail = 0;
      for (let id = getL(a, CELL(x, y)) & 0xfff, nx = 0; id !== 0; id = nx) {
        const so = OBJ(id);
        nx = a.w(so + 0x12);
        if (a.b(so + 5) === 0x14 && a.w(so + 0x10) === 0 && a.w(so + 0xa) === 0) { again = true; x = a.w(so + 0xc); y = a.w(so + 0xe); }
        tail = id;
      }
    }
    a.setW(o + 0x12, 0);
    if (tail === 0) setL(a, CELL(x, y), ((getL(a, CELL(x, y)) & 0xfffff000) + item) >>> 0);
    else a.setW(OBJ(tail) + 0x12, item);
    const s2 = r.blocked === 1 ? 3 - mode : mode, d = (s2 + f) & 3;
    a.setB(o + 4, (a.b(o + 4) & 0xf) + u16((0x10 << ((d + 3) & 3)) + (0x10 << d)));
    out.landed = true; out.x = x; out.y = y;
    if (!(isMon(a, hit) && typ === 0x28)) { out.ret = 1; return out; }
  }
  // the hit (+0x14386)
  const S = a.w(OBJ(hit) + 0x10);
  a.setB(OBJ(S) + 0x12, a.b(OBJ(S) + 0x12) + 1);
  const it36 = a.w(CH(a.w(0x1a24)) + 0x36);   // +0xBFD4: the 0x80B1 rule reads the ACTIVE character's (A4+0x1A24) item word +0x36, not the shooter's
  const info = weaponInfo({ cls: a.w(c), level: a.b(c + 0x5e), gfx: a.w(o), extra: a.w(o + 0xc), monType: a.b(OBJ(hit) + 1), activeItem36Gfx: it36 ? a.w(OBJ(it36)) : 0 }, wb);
  const strB = s16(t.statBonusT1[s8(a.b(c + 0x64))]);
  let thr = s16(7 - ((a.b(c + 0x5e) - 1) >> 1) - strB - 2 * s8(a.b(c + 0x6c)) + a.b(OBJ(hit) + 2));
  if (thr < 2) thr = 2; else if (thr > 20) thr = 20;
  if (!info) { out.ret = 1; return out; }   // a gfx with no weapon entry: the routine reads uninitialised locals (never generated; hyp: a miss)
  const roll = s16(rng.rand8(20) + info.bonus + bonus + 1);
  if (roll < thr || info.base === -1) { out.ret = 1; return out; }
  let dmg = s16(rng.rand16(info.sides) + info.base + strB + info.bonus + bonus);
  if (dmg < 1) dmg = 1;
  a.setW(OBJ(hit) + 8, a.w(OBJ(hit) + 8) - dmg);
  out.dmg = dmg;
  h.death(hit, x, y);
  out.ret = u16(dmg + 0x100);
  return out;
}

export interface ClickOut { kind: number; ch: number; item: number; first: number; act: 'none' | 'wall' | 'melee' | 'zap' | 'bow' | 'throw' | 'scroll'; done: boolean; cooldown: number; tail: boolean; missile?: MissileOut; msgs: number[] }
/**
 * The weapon-box click +0x13768(position), whole. Up to the dispatch as rules-attack.ts attackGate (the hand, the use kind, the back-row rule); then the cooldown
 * c = item ? max(5, weight / 23 + T3[DEX]) : 5 and the action flag = 1, and:
 *  - a wall ahead and a kind other than 3 / 5: kinds 0..2 sfx 9 (+0x13E84); no action, but the TAIL still runs (a blow into the wall costs the swing);
 *  - 1 / 2 the melee +0x1451E(item, ch, first, position, c);
 *  - 3 the item use +0x12FEA(ch, item): a negative result clears the flag;
 *  - 4 the bow: the arrows in +0x1C (type 0x25), no wall, busy byte 0, else the flag is cleared; refill (+0x1C from the quiver, row 2, type 0x25), the flight with
 *    side = A4+0x19F8[ch] and bonus = the bow's word +0xC; a hit: word +0x58 + 2 first = damage & 0xFF, event 0x15 at tick + 3 (ch, 0, first, 0); c = 3;
 *  - 5 the scroll reader: result 1: an emptied scroll (+0xC == +0xE == 0) is freed (+0x46), its weight removed (+0x126D2), the hand word +0x16 + 2 (3 - first) cleared;
 *    c = 12; another result clears the flag;
 *  - 6 the throw: refill (+0x1A from the belt, row 3, type 0x28), the flight with side = A4+0x19F8[ch] and bonus 0; a hit: the hit word as above, event 0x15 at tick + c.
 * The tail (flag set): haste (A4+0x1E2E != 0) makes c = (c >> 1) + 1; event 0x14 at tick + c (ch, 0, first, 2 - first); busy byte += 2 - first; AdjustVitals(ch, -4, -2, -1).
 */
export function weaponBoxClick(a: A4Mem, rng: BcRng, t: RuleTables, wb: WeaponBase, pos: number, button: number, h: MissileHooks): ClickOut {
  const ch = a.w(0x1e74 + 2 * (pos & 3)), c = CH(ch), msgs: number[] = [];
  const out: ClickOut = { kind: 0, ch, item: 0, first: 0, act: 'none', done: false, cooldown: 0, tail: false, msgs };
  if (a.b(c + 0x5f) === 3 || a.w(c + 0x4e) === 0) return out;
  const frontDead = pos >= 2 ? a.sw(CH(a.w(0x1e74 + 2 * (pos === 2 ? 1 : 0))) + 0x4e) <= 0 : false;
  const first = a.b(c + 0x5f) === 1 ? 0 : 1;
  let d5 = a.w(c + (first ? 0x1a : 0x1c));
  out.first = first; out.item = d5;
  const kind = useKind(a, d5, ch, first, button, msgs);
  out.kind = kind;
  for (const m of msgs) h.ui?.('refused', { why: m });
  if (kind === 0 || (kind <= 2 && pos > 1 && !frontDead)) return out;
  let cd = 5;
  if (d5 !== 0) { cd = s16(Math.floor(a.w(OBJ(d5) + 8) / 0x17) + s16(t.speedT3[s8(a.b(c + 0x68))])); if (cd < 5) cd = 5; }
  let flag = true;
  const tick = getL(a, 0x1750);
  const hitWord = (r: number) => { a.setW(c + 0x58 + 2 * first, r & 0xff); h.ui?.('hit', { ch, dmg: r & 0xff }); };
  if (wallAhead(a) && kind !== 3 && kind !== 5) {
    out.act = 'wall';
    if (kind <= 2) h.sfx(9, 0x13e84);
  } else if (kind <= 2) {
    out.act = 'melee'; out.done = true;
    h.melee?.(d5, ch, first, pos, cd);
  } else if (kind === 3) {
    out.act = 'zap'; out.done = true;
    if (s16(h.useItem ? h.useItem(ch, d5) : 0) < 0) flag = false;
  } else if (kind === 4) {
    out.act = 'bow';
    const bow = d5;
    d5 = a.w(c + 0x1c);
    if (d5 !== 0 && a.b(OBJ(d5) + 5) === 0x25 && !wallAhead(a) && a.b(c + 0x5f) === 0) {
      out.done = true;
      refillHand(a, ch, 3, 2, 0x25);
      const m = missile(a, rng, t, wb, d5, ch, a.w(0x19f8 + 2 * ch), a.w(OBJ(bow) + 0xc), h);
      out.missile = m;
      if (m.ret & 0x100) { hitWord(m.ret); h.sched(0x15, (tick + 3) >>> 0, ch, 0, first, 0, 0); }
      cd = 3;
    } else flag = false;
  } else if (kind === 5) {
    out.act = 'scroll';
    const s = scrollReturn(a, t, ch, first, d5, h.scroll ? h.scroll(d5) : 0, cd, h);
    out.done = s.done; out.tail = s.tail; out.cooldown = s.cooldown;
    return out;
  } else {
    out.act = 'throw';
    if (!wallAhead(a)) {
      out.done = true;
      refillHand(a, ch, 2, 3, 0x28);
      const m = missile(a, rng, t, wb, d5, ch, a.w(0x19f8 + 2 * ch), 0, h);
      out.missile = m;
      if (m.ret & 0x100) { hitWord(m.ret); h.sched(0x15, (tick + cd) >>> 0, ch, 0, first, 0, 0); }
    } else flag = false;
  }
  if (flag) { cd = clickTail(a, t, ch, first, cd, tick, h); out.tail = true; }
  out.cooldown = cd;
  return out;
}

/** the click's tail (+0x13E92..): haste (A4+0x1E2E != 0) makes c = (c >> 1) + 1; event 0x14 at tick + c (ch, 0, first, 2 - first); busy byte += 2 - first; AdjustVitals(ch, -4, -2, -1). Returns c */
function clickTail(a: A4Mem, t: RuleTables, ch: number, first: number, cd: number, tick: number, h: Pick<MissileHooks, 'sched'>): number {
  const c = CH(ch);
  if (a.w(0x1e2e) !== 0) cd = s16(s16(cd) >> 1) + 1;
  h.sched(0x14, (tick + s16(cd)) >>> 0, ch & 0xff, 0, first, 2 - first, 0);
  a.setB(c + 0x5f, a.b(c + 0x5f) + (2 - first));
  adjustVitals(a, t.statBonusT1, ch, 0xfffc, 0xfffe, 0xffff);
  return cd;
}

/**
 * The weapon-box click up to its dispatch, without a side effect (the gates of `weaponBoxClick`: character state / hp, the hand, `useKind`, the back-row rule): what the click
 * would do now. `kind` 0 = nothing (refused or gated). The remake opens the scroll menu on kind 5 before it runs the reader (`scrollReturn` finishes the click afterwards).
 */
export function clickPreview(a: A4Mem, t: RuleTables, pos: number, button: number): { kind: number; ch: number; first: number; item: number; cd: number } {
  const ch = a.w(0x1e74 + 2 * (pos & 3)), c = CH(ch);
  const none = { kind: 0, ch, first: 0, item: 0, cd: 5 };
  if (a.b(c + 0x5f) === 3 || a.w(c + 0x4e) === 0) return none;
  const frontDead = pos >= 2 ? a.sw(CH(a.w(0x1e74 + 2 * (pos === 2 ? 1 : 0))) + 0x4e) <= 0 : false;
  const first = a.b(c + 0x5f) === 1 ? 0 : 1, item = a.w(c + (first ? 0x1a : 0x1c));
  const kind = useKind(a, item, ch, first, button);
  if (kind === 0 || (kind <= 2 && pos > 1 && !frontDead)) return { ...none, first, item };
  let cd = 5;
  if (item !== 0) { cd = s16(Math.floor(a.w(OBJ(item) + 8) / 0x17) + s16(t.speedT3[s8(a.b(c + 0x68))])); if (cd < 5) cd = 5; }
  return { kind, ch, first, item, cd };
}

/**
 * The scroll path of the click after the reader +0x10BCE returned `ret` (+0x13C26..): 1 = an emptied scroll (+0xC == +0xE == 0) is freed (+0x46), its weight removed
 * (+0x126D2), the hand word +0x16 + 2 (3 - first) cleared, c = 12 and the tail runs (tick read NOW: the game reads A4+0x1750 after the reader returns, +0x13EB6); another
 * result clears the flag (no tail, c stays `cd0`).
 */
export function scrollReturn(a: A4Mem, t: RuleTables, ch: number, first: number, item: number, ret: number, cd0: number, h: Pick<MissileHooks, 'sched' | 'ui'>): { done: boolean; tail: boolean; cooldown: number } {
  if (ret !== 1) return { done: false, tail: false, cooldown: cd0 };
  if (a.w(OBJ(item) + 0xc) === 0 && a.w(OBJ(item) + 0xe) === 0) {
    freeObj(a, item); if (!adjustWeight(a, ch, 0, item)) h.ui?.('refused', { why: 3 }); a.setW(CH(ch) + 0x16 + 2 * (3 - first), 0);
  }
  return { done: true, tail: true, cooldown: clickTail(a, t, ch, first, 12, getL(a, 0x1750), h) };
}

/** the scroll's lines as the reader builds them (+0x10C20): for bit 0..14, word +0xC bit (line = bit) then word +0xE bit (line = 16 + bit) */
export function scrollLines(a: A4Mem, item: number): number[] {
  const o = OBJ(item), lines: number[] = [];
  for (let b = 0; b < 15; b++) {
    if (a.w(o + 0xc) & (1 << b)) lines.push(b);
    if (a.w(o + 0xe) & (1 << b)) lines.push(b + 16);
  }
  return lines;
}

/** the routine each scroll line calls (+0x11068 jump table, 31 entries by line id = bit of word +0xC, or 16 + bit of word +0xE); `arg` = the scroll's level word +0x10 where the routine takes one */
export const SCROLL_LINE: { off: number; spell: number | null; arg: 'level' | 'none' | 'two' | 'ray' }[] = (() => {
  const g: [number, number | null, 'level' | 'none' | 'two' | 'ray', number][] = [
    [0x4c46, 22, 'level', 3], [0x5cfa, 4, 'none', 3], [0x4e0a, 21, 'level', 3], [0x5070, 9, 'two', 3], [0x641e, 19, 'level', 3], [0, null, 'none', 1],
    [0x52d6, 5, 'none', 3], [0x6d9a, null, 'ray', 1], [0x60be, 41, 'none', 3], [0x62d0, null, 'none', 3], [0x61b0, null, 'none', 3], [0x6af0, 18, 'none', 2]];
  const out: { off: number; spell: number | null; arg: 'level' | 'none' | 'two' | 'ray' }[] = [];
  for (const [off, spell, arg, n] of g) for (let i = 0; i < n; i++) out.push({ off, spell, arg });
  return out;
})();
/** the ray of line 19: +0x6D9A(10, 100, 38, 0x66, 1) (the item effect 0x89's constants) */
export const SCROLL_RAY = { mag: 10, dmg: 100, base: 38, pre: 0x66, range: 1 };

export interface ScrollOut { ret: number; lines: number[]; pick: number; line: number | null; called: number | null; result: number | null; antimagic: boolean; cleared: boolean }
/**
 * The scroll reader +0x10BCE(item). Words: A4+0x1EBA = 1; the screen mode A4+0x174A = 10 while the menu is up (1 after; when it was not 1 the adventure screen is set up
 * first). The lines: for bit 0..14, word +0xC bit first (line = bit), then word +0xE bit (line = 16 + bit): at most 4 fit the routine's buffer. The level = word +0x10; its
 * menu text (the level with its ordinal suffix) is built in the text buffer A4+0x1A28 + 0x385.. (UI, not ported). The menu: region 0..2 picks that line (when it exists), 4 leaves.
 * A picked line: on an anti-magic party square (bit 30) a message and result 1; else the line's routine (SCROLL_LINE); result > 0: the line's bit is cleared from the
 * scroll; result <= 0: the pick becomes 4. Returns 1 when the pick <= the line count, else 0 (so leaving, or a routine that failed, returns 0 unless the scroll has 4 lines).
 * `call(off, arg)` runs the line's routine and returns its result.
 */
export function scrollRead(a: A4Mem, item: number, pick: number, call: (line: number, off: number, arg: number) => number, msg: (off: number) => void = () => {}): ScrollOut {
  const o = OBJ(item);
  a.setW(0x1eba, 1);
  if (a.w(0x174a) !== 1) a.setW(0x174a, 1);
  a.setW(0x174a, 10);
  const lines = scrollLines(a, item);
  const n = lines.length, level = a.w(o + 0x10);
  a.setB(0x1e9e, 0);
  let d2 = pick === 4 || (pick <= 2 && pick <= n - 1) ? pick : 4;
  const out: ScrollOut = { ret: 0, lines, pick: d2, line: null, called: null, result: null, antimagic: false, cleared: false };
  if (d2 <= n) {
    let d4: number;
    if ((partyCell(a) & 0x40000000) !== 0) { msg(0x1d39e); d4 = 1; out.antimagic = true; }
    else {
      const line = lines[d2] ?? 0xffff;   // d2 == n (4 lines, leaving) reads past the buffer: not generated (hyp: no routine)
      out.line = line;
      const e = SCROLL_LINE[line];
      if (line < 31 && e && e.off) {
        out.called = e.off;
        d4 = s16(call(line, e.off, e.arg === 'level' ? level : e.arg === 'two' ? 2 : 0));
      } else d4 = 0;
    }
    out.result = d4;
    if (d4 > 0) {
      const line = lines[d2];
      if (line < 15) a.setW(o + 0xc, u16(a.w(o + 0xc) - (1 << line)));
      else a.setW(o + 0xe, u16(a.w(o + 0xe) - (1 << (line & 0xf))));
      out.cleared = true;
    } else d2 = 4;
  }
  a.setW(0x174a, 1);
  out.pick = d2;
  out.ret = d2 <= n ? 1 : 0;
  return out;
}

/** +0x641E(level), DETECT (the spell 19 body): event 0x23 at tick + (level * 360 & 0xFFFF); every living character's counter +0x84 += 1 and A4+0x1E2C += 1 for each; sfx 0 (+0x64DE). Returns 1 */
export function detectRoutine(a: A4Mem, level: number, h: Pick<MissileHooks, 'sfx' | 'sched'>): number {
  h.sched(0x23, (getL(a, 0x1750) + u16(level * 0x168)) >>> 0, 0, 0, 0, 0, 0);
  for (let k = 0; k < 4; k++) if (a.sw(CH(k) + 0x4e) > 0) { a.setB(CH(k) + 0x84, a.b(CH(k) + 0x84) + 1); a.setW(0x1e2c, a.w(0x1e2c) + 1); }
  h.sfx(0, 0x64de);
  return 1;
}
/** +0x62D0, STONE TO FLESH (scroll only): no wall ahead and a statue (type 0x2F, +0x27D28) on the front square with signed word +0xE <= 3 and state +0xA == 0: the character
 * +0xE is revived (+0x5C06, rules-spell9.ts revive), the statue's +0xE = 4 and +0xA = 1. sfx 0 (+0x63CA) on every path. Returns 1 */
export function stoneToFlesh(a: A4Mem, t1: number[], h: Pick<MissileHooks, 'sfx'>): { ret: number; revived: number | null } {
  let revived: number | null = null;
  if (!wallAhead(a)) {
    const [x, y] = stepPos(a.w(0x1742), a.w(0x1740), a.w(0x1744));
    const s = lookupType(a, x, y, 0x2f);
    if (s !== 0 && a.sw(OBJ(s) + 0xe) <= 3 && a.w(OBJ(s) + 0xa) === 0) {
      revived = a.w(OBJ(s) + 0xe);
      revive(a, t1, revived);
      a.setW(OBJ(s) + 0xe, 4); a.setW(OBJ(s) + 0xa, 1);
    }
  }
  h.sfx(0, 0x63ca);
  return { ret: 1, revived };
}
/** +0x61B0, the possession ward (scroll only): the character picker (+0x10852); a pick >= 4: -2. Else the character in that position: the recast cancel +0x49B4(ch, 0x1E, 0x0D)
 * (rules-spell9.ts recastCancel); sfx 7 (+0x621E); no older ward found: byte +0x8F += 1; event 0x1E at tick + 1800 (ch, 0x0D, 1, 0). Returns 2 */
export function possessionWard(a: A4Mem, pick: number, h: Pick<MissileHooks, 'sfx' | 'sched'>): number {
  a.setB(0x1a05, 0);   // the picker's state byte (the prompt pointer A4+0x1A00 is UI)
  if ((pick & 0xffff) >= 4) return -2;
  const ch = a.w(0x1e74 + 2 * pick);
  const found = recastCancel(a, ch, 0x1e, 0x0d);
  h.sfx(7, 0x621e);
  if ((found & 0xff) === 0) a.setB(CH(ch) + 0x8f, a.b(CH(ch) + 0x8f) + 1);
  h.sched(0x1e, (getL(a, 0x1750) + 0x708) >>> 0, ch, 0x0d, 1, 0, 0);
  return 2;
}

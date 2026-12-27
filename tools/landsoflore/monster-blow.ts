/**
 * A monster's blow and what it does to a member in Lands of Lore: whom it strikes (`070c:03b1`), to hit (`044a`), the
 * damage (`0793` with `06a3`, `000a` and `07e3`), the hurt (`07f5`), hit points and magic (`0a21:06fd`), falling
 * (`070c:0664` with `0bbc:0365`), the special effects (`0d6c:0acc`), the members' timed effects (`0bbc:0744`, `0143`)
 * and the lost party (`2cf4` +0x01ba). Compared with the program in whole runs with the monsters' turns
 * (`rules_oracle/turns.py fights`).
 */
import { drop } from './floor.ts';
import { direction, monsterAt, setState } from './monsters.ts';
import type { TurnHost, TurnMemory } from './monster-turn.ts';

export interface BlowHost extends TurnHost {
  /** the word at `at` of the member's class record (the far pointer at +0x13) */
  classWord(member: number, at: number): number;
  /** `07bc:047f`: an item's own script, told that it was taken off */
  memberItemScript(member: number, item: number, event: number): void;
  /** a byte of a thing's kind (the 13-byte records of ITEM.INF's table) */
  kindByte(kind: number, at: number): number;
  /** `07bc:044c` */
  deleteItem(item: number): void;
  /** `2d1b:0043`: the end of the eighth timed effect (`thaw`) */
  timedEnd?(member: number): void;
  /** `067a:027f`: a sound at a place */
  soundAt?(id: number, block: number): void;
  /** `067a:0401` for a member's level gained */
  levelGained?(member: number, skill: number): void;
  /** the far segment's constant tables, for the monster's change of state when it dies */
  far(seg: number, ofs: number): number;
}

const RECORDS = 0x362d, RECORD = 0x82, ITEMS = 0x1cfd;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const at = (m: number) => RECORDS + m * RECORD;
const w = (g: TurnMemory, a: number, v: number) => { g.fw8(a, v); g.fw8(a + 1, v >> 8); };
const flag = (g: TurnMemory, m: number, set: number, clear = 0) => w(g, at(m), (g.f16(at(m)) & ~clear) | set);
const difficulty = (g: TurnMemory) => (g.u16(0x7fda) & 0x30) >> 4;
/** `1aff:0420` */
const mul256 = (a: number, b: number) => (((a & 0xffff) * (b & 0xffff)) >>> 8) & 0xffff;
/** `1aff:03fd`: by the factor's size, then its sign */
const mulSigned = (a: number, b: number) => {
  const f = s16(b), r = mul256(a, Math.abs(f) & 0xffff);
  return f < 0 ? -r & 0xffff : r;
};

/** a fighter's id: a member's number, or bit 15 and a monster's */
const monster = (id: number) => monsterAt(id & 0x7fff);
const kindOfMonster = (g: TurnMemory, id: number) => g.f16(monster(id) + 0x21);

/** a fighter's own words, from the pointer `070c:01b6` returns: a member's record from +0x13, a kind's from +0x14 (so
 *  the eight harms are at +4 and the eight guards at +0x14 of it) */
function own(g: TurnMemory, id: number, o: number): number {
  return id & 0x8000 ? g.f16(kindOfMonster(g, id) + 0x14 + o) : g.f16(at(id) + 0x13 + o);
}

/** what that pointer points at: a member's class record, or the kind's shares (through the kind's own pointer) */
function figure(g: TurnMemory, id: number, o: number, h: BlowHost): number {
  return id & 0x8000 ? g.f16(g.f16(kindOfMonster(g, id) + 0x14) + o) : h.classWord(id, o);
}

/** `070c:03b1`: the member standing nearest to a place, or -1 */
export function nearest(g: TurnMemory, x: number, y: number): number {
  let count = 0;
  for (let m = 0; m < 4; m++) if (g.f16(at(m)) & 1) count++;
  let best = 0x7fff, found = -1;
  for (let m = 0; m < 4; m++) {
    if (!(g.f16(at(m)) & 1) || s16(g.f16(at(m) + 0x39)) <= 0) continue;
    // a member's place in the party's square, turned with the party (`1aff:03b4`)
    let px = g.u8(0x1f12 + 4 * count + m), py = 0x80;
    const dir = g.u16(0x7fdf);
    if (dir) {
      if (dir & 1) [px, py] = [py, px];
      if (dir !== 1) py = (0x100 - py) & 0xffff;
      if (dir !== 3) px = (0x100 - px) & 0xffff;
    }
    px |= g.u16(0x7fd2) & 0xff00; py |= g.u16(0x7fd4) & 0xff00;
    const d = (Math.abs(s16(px - x)) + Math.abs(s16(py - y))) & 0xffff;
    if (s16(d) < best) { best = s16(d); found = m; }
  }
  return found;
}

/** `070c:044a`: 0 missed, 1 hit, 2 a hit nothing guards against. `skill` is the member's skill used */
export function toHit(g: TurnMemory, attacker: number, target: number, skill: number, h: BlowHost): number {
  if (target === 0xffff || target === -1) return 0;
  if (attacker === 0xffff) return 1;
  if (target & 0x8000 && s8(g.f8(monster(target) + 0x14)) >= 13) return 0;
  let sure: number;
  if (attacker & 0x8000) sure = 100 - s8(g.f8(kindOfMonster(g, attacker) + 0x3d));
  else {
    const have = s8(g.f8((at(attacker) + 0x66 + skill) & 0xffff)), extra = s8(g.f8((at(attacker) + 0x69 + skill) & 0xffff));
    sure = 100 - (have + (skill === 1 ? 3 : 1) * extra);
  }
  if (target & 0x8000) w(g, monster(target) + 0x19, g.f16(monster(target) + 0x19) | 0x10);
  const roll = g.roll(1, 100);
  if (s16(roll) >= s16(sure & 0xffff)) return 2;
  const v = mul256(figure(g, target, 6, h), g.f16(0x3e + 2 * difficulty(g)));
  const of = figure(g, attacker, 0, h);
  const need = of ? Math.floor((v * 256) / of) & 0xffff : 0;
  return s16(roll) < s16(need) ? 0 : 1;
}

/** `070c:000a`: what a fighter's armour turns away */
export function protection(g: TurnMemory, id: number, h: BlowHost): number {
  if (id & 0x8000) {
    const k = g.f16(monsterAt(id & 0x7fff) + 0x21);
    return mul256(g.f16(k + 0x38), g.f16(k + 6));
  }
  return mul256(mul256((g.f16(at(id) + 0x37) + g.f16(at(id) + 0x4c)) & 0xffff, h.classWord(id, 4)), g.f16(at(id) + 0x48));
}

/** `070c:06a3`: one kind of harm of one fighter against another. `type` chooses the guard (bit 0x80: the ninth) */
export function harmOne(g: TurnMemory, attacker: number, target: number, value: number, type: number, hit: number, h: BlowHost): number {
  let v = mul256(value, attacker === 0xffff ? 0x100 : figure(g, attacker, 2, h));
  if (!v) return 0;
  if (!(attacker & 0x8000)) v = mul256(v, g.f16((at(attacker) + 0x46) & 0xffff));
  if (!v) return 0;
  v = mulSigned(v, own(g, target, type & 0x80 ? 0x22 : (0x14 + 2 * type) & 0xffff));
  if (hit !== 2 && v) {
    // (the product is taken as a signed word before it is divided)
    const part = s16((protection(g, target, h) << 7) & 0xffff);
    let q = s16(Math.trunc(part / s16(v)));
    if (q > 0xd9) q = 0xd9;
    v = mulSigned(v, (0x100 - q) & 0xffff);
    if (s16(v) < 2) v = 2;
  }
  return v === 1 ? 2 : v;
}

/** `070c:0793`: the eight kinds of harm of one fighter against another */
export function harm(g: TurnMemory, attacker: number, target: number, hit: number, h: BlowHost): number {
  let sum = 0;
  for (let i = 0; i < 8; i++) sum = (sum + harmOne(g, attacker, target, own(g, attacker, 4 + 2 * i), i, hit, h)) & 0xffff;
  return sum;
}

/** `0a21:06fd`: hit points or magic, set (mode 0), changed (1) or set from the most (2); no points left: down */
export function changePoints(g: TurnMemory, m: number, magic: boolean, delta: number, mode: number): void {
  if (!(g.f16(at(m)) & 1)) return;
  const field = at(m) + (magic ? 0x3d : 0x39), most = g.f16(field + 2);
  let v = (mode === 1 ? g.f16(field) + delta : mode === 2 ? most + delta : delta) & 0xffff;
  if (s16(v) >= s16(most)) v = most;
  if (s16(v) <= 0) v = 0;
  w(g, field, v);
  if (!magic && s16(v) < 1) flag(g, m, 8);
}

/** `0bbc:0744`: a timed effect of a kind, in one of five places; `renew`: the place of the same kind is taken again */
export function timed(g: TurnMemory, m: number, kind: number, time: number, renew: boolean): void {
  for (let i = 0; i < 5; i++) {
    const have = g.f8(at(m) + 0x7d + i);
    if (have && !(renew && s8(have) === kind)) continue;
    g.fw8(at(m) + 0x7d + i, kind); g.fw8(at(m) + 0x78 + i, time);
    return;
  }
}

/** `0a21:0674`: the face a member shows, for a while */
export function face(g: TurnMemory, m: number, frame: number, time: number): void {
  g.fw8(at(m) + 0x11, frame);
  if (frame && time) timed(g, m, 6, time, true);
}

/** `070c:0664`: the member is down; the effects of kinds 1 to 5 end (`0bbc:0365`) */
export function fallDown(g: TurnMemory, m: number, why: number): void {
  w(g, at(m) + 0x39, 0);
  flag(g, m, 8);
  endKinds(g, m, 1, 5);
  g.w16(0x20d1, why);
}

/** `0bbc:0365`: the marks and the timed effects of the kinds from `first` to `last` end */
export function endKinds(g: TurnMemory, m: number, first: number, last: number): void {
  const clear = [0x4, 0, 0x40, 0x80, 0x100, 0, 0x1000];
  for (let kind = first; kind <= last; kind++) {
    if (kind === 2) w(g, at(m) + 0x42, 0);
    else flag(g, m, 0, clear[kind - 1] ?? 0);
    if (kind === 1) w(g, at(m) + 0x44, 0);
    for (let i = 0; i < 5; i++) if (s8(g.f8(at(m) + 0x7d + i)) === kind) { g.fw8(at(m) + 0x7d + i, 0); g.fw8(at(m) + 0x78 + i, 0); }
  }
}

/** `0a21:0997`: does the member wear or hold a thing of a kind? */
export function wears(g: TurnMemory, m: number, kind: number): boolean {
  for (let i = 0; i < 11; i++) {
    const item = g.f16(at(m) + 0x50 + 2 * i);
    if (item && g.f16(ITEMS + 16 * item + 0x0c) === kind) return true;
  }
  return false;
}

/** `070c:00cf` with `2cf4:0025`: experience for a member's skill, and the levels it brings */
export function experience(g: TurnMemory, m: number, skill: number, amount: number, h: BlowHost): void {
  if (m & 0x8000 || g.f16(at(m)) & 8) return;
  const dword = (a: number) => g.f16(a) | (g.f16(a + 2) << 16);
  const slot = (at(m) + 0x6c + 4 * skill) & 0xffff;
  const sum = (dword(slot) + amount) | 0;
  w(g, slot, sum); w(g, slot + 2, sum >>> 16);
  const add = (field: number, v: number) => w(g, at(m) + field, g.f16(at(m) + field) + v);
  for (let n = 0; n < 200; n++) {
    const level = s8(g.f8(at(m) + 0x66 + skill));
    // the experience each level asks for stands at the start of the far segment
    if (dword((4 * level) & 0xffff) > dword(slot)) return;
    g.fw8(at(m) + 0x66 + skill, g.f8(at(m) + 0x66 + skill) + 1);
    flag(g, m, (0x200 << skill) & 0xffff);
    let points = 0;
    if (skill === 0) points = g.roll(4, 6);
    else if (skill === 2) {
      const magic = mul256(g.roll(1, 8) + 0x11, h.classWord(m, 0x0c));
      add(0x3d, magic); add(0x3f, magic);
      points = g.roll(1, 6);
    } else if (skill === 1) points = g.roll(2, 6);
    if (skill <= 2) { add(0x39, points); add(0x3b, points); }
    h.levelGained?.(m, skill);
  }
}

/** `0d6c:1383` */
function alarm(g: TurnMemory, a: number, time: number, h: BlowHost): void {
  w(g, a + 0x19, g.f16(a + 0x19) | 8);
  g.fw8(a + 0x17, direction(h.far, g.f16(a + 7), g.f16(a + 9), g.u16(0x7fd2), g.u16(0x7fd4)) ^ 4);
  setState(g, a, 9, h.far, h);
  g.fw8(a + 0x15, time);
}

/** `0d6c:0d2a`: what a kind does when a member hurts it, by a chance in a hundred */
function struck(g: TurnMemory, a: number, m: number, type: number, skill: number, damage: number, h: BlowHost): void {
  const k = g.f16(a + 0x21);
  if (s16(g.roll(1, 100)) > s8(g.f8(k + 0x4e))) return;
  const heal = () => {
    w(g, a + 0x1d, g.f16(a + 0x1d) + damage);
    if (s16(g.f16(a + 0x1d)) >= s16(g.f16(k + 0x3a))) w(g, a + 0x1d, g.f16(k + 0x3a));
  };
  const how = s8(g.f8(k + 0x4f));
  switch (how) {
    case 1: case 2: {                                    // keeps (1) or spoils (2) the weapon
      if ((type & 0x3f) === 2 || skill) return;
      for (let i = 0; i < 3; i++) {
        const item = g.f16(at(m) + 0x50 + 2 * i);
        if (!item || (h.kindByte(g.f16(ITEMS + 16 * item + 0x0c), 0x0a) & 0x3f) !== type) continue;
        // (the thing taken off is the first of any place; the one kept or destroyed is the one that matched)
        take(g, m, 0x7ff, h);
        if (s8(g.f8(k + 0x4f)) === 1) carry(g, a, item);
        else h.deleteItem(item);
      }
      break;
    }
    case 3: if (type & 0x80) alarm(g, a, 0x1e, h); break;
    case 4: if (type === 3) heal(); break;
    case 5: if (type & 0x80) heal(); break;
    case 6: if ((type & 0x84) === 0x84) g.fw8(a + 0x25, g.f8(a + 0x25) + 1); break;
  }
}

/** `070c:07f5`: a member or a monster is hurt. `skill`: the attacker's skill that earns the experience. Returns the
 *  damage done, 0 for one not there, down or dying */
export function hurt(g: TurnMemory, target: number, damage: number, attacker: number, skill: number, type: number, h: BlowHost): number {
  if (target & 0x8000) {
    const a = monster(target);
    if (s8(g.f8(a + 0x14)) >= 13) return 0;
    const most = () => g.f16(g.f16(a + 0x21) + 0x3a);
    if (s16(damage) > 0) {
      w(g, a + 0x1d, g.f16(a + 0x1d) - damage);
      w(g, a + 0x1b, 0x8000 | damage);
      w(g, a + 0x19, g.f16(a + 0x19) | 0x10);
      g.fw8(a + 0x11, g.roll(1, 24) - 12);
      g.fw8(a + 0x12, g.roll(1, 24) - 12);
      if (s16(g.f16(a + 0x1d)) >= s16(most())) w(g, a + 0x1d, most());
      if (s16(g.f16(a + 0x1d)) <= 0) w(g, a + 0x1d, 0);
      if (!(attacker & 0x8000)) struck(g, a, attacker, type, skill, damage, h);
      h.soundAt?.(g.f8(g.f16(a + 0x21) + 0x52), g.f16(a + 5));
      h.redraw?.(g.f16(a + 5));
      if (s16(g.f16(a + 0x1d)) <= 0) {
        w(g, a + 0x1d, 0);
        if (!(attacker & 0x8000)) experience(g, attacker, skill, s16(most()), h);
        setState(g, a, 13, h.far, h);
      }
    } else {
      w(g, a + 0x1d, g.f16(a + 0x1d) - damage);
      damage = 0;
      if (s16(g.f16(a + 0x1d)) >= s16(most())) w(g, a + 0x1d, most());
      if (s16(g.f16(a + 0x1d)) <= 1) w(g, a + 0x1d, 1);
    }
  } else {
    const flags = g.f16(at(target));
    if (!(flags & 1) || flags & 8) return 0;
    if (!(flags & 0x1000)) h.cry?.(s8(g.f8(at(target) + 0x12)) & 0xffff);
    face(g, target, 6, 4);
    if (type === 4 && wears(g, target, 0xe5)) damage = (s16(damage) >> 2) & 0xffff;
    changePoints(g, target, false, -damage & 0xffff, 1);
    if (s16(g.f16(at(target) + 0x39)) <= 0) fallDown(g, target, type);
    else {
      w(g, at(target) + 0x42, damage);
      timed(g, target, 2, 4, true);
    }
  }
  if (!(attacker & 0x8000)) {
    if (!skill) w(g, at(attacker) + 0x44, g.f16(at(attacker) + 0x44) + damage);
    experience(g, attacker, skill, s16(damage), h);
  }
  return damage;
}

/** `2d46:0048` +0x0564: the first thing in one of the places of a mask is taken from the member */
function take(g: TurnMemory, m: number, mask: number, h: BlowHost): number {
  for (let i = 0; i < 11; i++) {
    if (!(mask & (1 << i))) continue;
    const slot = at(m) + 0x50 + 2 * i, item = g.f16(slot);
    if (!item) continue;
    w(g, slot, 0);
    h.memberItemScript(m, item, 0x100);
    return item;
  }
  return 0;
}

/** `58bb:1d11`: a monster takes a thing, at the end of what it carries */
function carry(g: TurnMemory, a: number, item: number): void {
  let link = a + 0x28;
  for (let n = 0; g.f16(link) && n < 400; n++) link = ITEMS + 16 * g.f16(link);
  w(g, link, item); w(g, ITEMS + 16 * item, 0);
}

/** `2d00:0025` +0x007b: a condition takes hold of a member, by a chance in a hundred. 1 when it did; with the lowest
 *  bit of `show` the member's panel is redrawn and the answer is 0, as the program has it */
export function afflict(g: TurnMemory, m: number, kind: number, unless: number, chance: number, show = 0): number {
  if (!(g.f16(at(m)) & 1) || g.f16(at(m)) & unless) return 0;
  if (s16(g.roll(1, 100)) > s16(chance)) return 0;
  if (kind === 0x40) { timed(g, m, 3, 0x10, true); flag(g, m, 0x40); }
  else if (kind === 0x80) {
    if (wears(g, m, 0xe1)) return 0;
    flag(g, m, 0x80); timed(g, m, 4, 10, true);
  } else if (kind === 0x1000) { flag(g, m, 0x1000); timed(g, m, 7, 0x78, true); }
  else return 0;
  return show & 1 ? 0 : 1;
}

/** `0d6c:0acc`: what a kind's blow may do besides */
export function special(g: TurnMemory, monster: number, m: number, damage: number, h: BlowHost): void {
  const a = monsterAt(monster), k = g.f16(a + 0x21);
  if (s16(g.roll(1, 100)) > s8(g.f8(k + 0x4c))) return;
  const heal = (v: number) => {
    w(g, a + 0x1d, g.f16(a + 0x1d) + v);
    if (s16(g.f16(a + 0x1d)) >= s16(g.f16(k + 0x3a))) w(g, a + 0x1d, g.f16(k + 0x3a));
  };
  switch (s8(g.f8(k + 0x4d))) {
    case 1: {                                            // takes a thing and keeps it
      const item = take(g, m, 0x7ff, h);
      if (item) carry(g, a, item);
      break;
    }
    case 2: afflict(g, m, 0x80, 0x88, 100); break;
    case 3: { const item = take(g, m, 0x20, h); if (item) h.deleteItem(item); break; }
    case 4: {                                            // knocks a thing out of the hands
      const item = take(g, m, 0xf, h);
      if (item) drop(g, item, g.f16(a + 7), g.f16(a + 9), 0, true, h);
      break;
    }
    case 6: {                                            // drinks the member's magic
      const magic = g.f16(at(m) + 0x3d);
      if (s16(magic) <= 0) break;
      w(g, a + 0x1d, g.f16(a + 0x1d) + magic);
      w(g, at(m) + 0x3d, 0);
      break;
    }
    case 8: if (g.f16(at(m)) & 1 && !(g.f16(at(m)) & 0x108)) { flag(g, m, 0x100); timed(g, m, 5, 0x14, true); } break;
    case 9: heal(damage); break;
    case 10: for (let n = 0; n < 4; n++) afflict(g, n, 0x40, 0x48, 100); break;
  }
}

/** `0d6c:1630`'s first special attack: everyone loses what is in the hands (it falls where the party is) and is hurt */
export function shockAll(g: TurnMemory, h: BlowHost): void {
  for (let m = 0; m < 4; m++) {
    if (!(g.f16(at(m)) & 1)) continue;
    const item = take(g, m, 0xf, h);
    if (item) drop(g, item, g.u16(0x7fd2), g.u16(0x7fd4), 0, true, h);
    hurt(g, m, 0x14, 0x8000, 0, 2, h);
  }
}

/** `0d6c:0f1e` between the attack's cry and the wait: the whole blow of monster record `rec` */
export function monsterBlow(g: TurnMemory, rec: number, h: BlowHost): void {
  const n = s8(g.f8(rec + 0x16)), m = nearest(g, g.f16(rec + 7), g.f16(rec + 9));
  const by = 0x8000 | n, hit = toHit(g, by, m, 0, h);
  if (!hit) return;
  const damage = g.roll(2, harm(g, by, m, hit, h));
  hurt(g, m, damage, 0x8000, 0, 0, h);
  special(g, n, m, damage, h);
}

/** `070c:012a` for a member: the wait until the hands are ready again */
export function recovery(g: TurnMemory, m: number, v: number, h: BlowHost): number {
  const of = h.classWord(m, 8);
  let out = of ? Math.floor((v * 256) / of) & 0xffff : 0;
  out = mul256(out, g.f16(0x32 + 2 * difficulty(g)));
  const field = s8(g.f8(at(m) + 0x67));
  if (field > 7) out = (out - (s16(out) >> 1)) & 0xffff;
  else if (field > 3) out = (out - (s16(out) >> 2)) & 0xffff;
  return out;
}

/** `0bbc:0143`: one tick of the members' timed effects (timer record 3, period 15) */
export function timedTick(g: TurnMemory, h: BlowHost): void {
  for (let m = 0; m < 4; m++) {
    if (!(g.f16(at(m)) & 1)) continue;
    for (let i = 0; i < 5; i++) {
      const kindAt = at(m) + 0x7d + i, timeAt = at(m) + 0x78 + i, kind = s8(g.f8(kindAt));
      if (!kind) continue;
      g.fw8(timeAt, g.f8(timeAt) - 1);
      if (s8(g.f8(timeAt)) > 0) continue;
      switch (kind) {
        case 1:
          if (g.f16(at(m) + 0x44)) { w(g, at(m) + 0x44, 0); g.fw8(timeAt, recovery(g, m, 6, h)); }
          else flag(g, m, 0, 4);
          break;
        case 2: w(g, at(m) + 0x42, 0); break;
        case 3: flag(g, m, 0, 0x40); break;
        case 4:                                          // poison: a little harm, and again
          if (hurt(g, m, g.roll(1, 2), 0x8000, 0, 0x80, h)) g.fw8(timeAt, 10);
          break;
        case 5: flag(g, m, 0, 0x100); break;
        case 6: face(g, m, 0, 0); break;
        case 7: flag(g, m, 0, 0x1000); break;
        case 8: h.timedEnd?.(m); break;
      }
      if (s8(g.f8(timeAt)) <= 0) g.fw8(kindAt, 0);
    }
  }
}

/** `2cf4` +0x01ba: is nobody of the party standing? (The program then leaves play for its menu.) */
export function partyLost(g: TurnMemory): boolean {
  let present = false;
  for (let m = 0; m < 4; m++) {
    if (!(g.f16(at(m)) & 1)) continue;
    present = true;
    if (s16(g.f16(at(m) + 0x39)) > 0) return false;
  }
  return present;
}

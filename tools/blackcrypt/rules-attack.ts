/**
 * Black Crypt (Amiga): the portrait weapon-box click `+0x13768(position)` up to its dispatch, and the use-kind classifier it calls. Original TypeScript,
 * HARNESS: rules_oracle/make_vectors_spellsfx.py family `attack` runs the real `+0x13768` with `+0x12BE0` / `+0x12B8C` real and every path's first callee hooked
 * (rules-attack.test.ts). game-rules 20.6.
 *
 *   +0x12B8C(char, item)       1 when the item's class mask (byte +4) has the bit of the character's class (word +0), else 0
 *   +0x12BE0(item, char, first) the use kind, by the button of the click (A4+0x1EB2: 2 = left press, 4 = right press) and the item type (byte +5):
 *       first == 0 (the second hand) of any character but 0: 0.
 *       left:  no item: first ? 1 (bare hand) : 0; types 0 / 1: 2; 2 / 3: first ? 2 : 0; 4: first ? 5 (scroll) : 0; 0x0D with word +0xC == 2 and +0xE >= 0x80 (signed): first ? 3 (zap) : 0;
 *              0x24: first ? 4 (bow) : 0; 0x25 / 0x28: first ? 6 (throw) : 0; 0x29: first ? 3 : 0. A zap with no charges (byte +7 == 0) prints a message and stays 0.
 *       right: no item: 0; types 0..3 and 0x29 with word +0xE >= 0x80 (signed) and first: 3 (no charges: message, 0); else 0.
 *       A non-zero kind the character's class cannot use (+0x12B8C) prints a message and becomes 0.
 *   +0x13768(position): ch = formation[position]; nothing when its busy byte +0x5F == 3 or its HP word is 0. The hand: busy byte == 1 -> item word +0x1C, first = 0;
 *       else +0x1A, first = 1. Nothing for kind 0, nor for kinds 1 / 2 from the back row (position 2 / 3) unless the front character of the other column
 *       (formation[1] for 2, formation[0] for 3) is dead (HP <= 0). Then, a wall on the party square in the facing direction and a kind other than 3 / 5:
 *       no action, kinds 0..2 play the swing sound sfx 9 (`+0x13E84`); else the kind's path: 1 / 2 melee `+0x1451E` (which plays sfx 9 first), 3 the item use `+0x12FEA`,
 *       4 the bow (only with arrows, type 0x25, in the item word +0x1C and the busy byte 0) and 6 the throw (both `+0x12E20` first), 5 the scroll menu (`+0x20674`, `+0x10BCE`).
 * The paths themselves and the click's tail (which also runs after a blow into a wall) are rules-missile.ts weaponBoxClick (harness, game-rules 21); bc-sim uses that.
 */
import type { A4Mem } from './rules-spell';
import { OBJ, CELL } from './rules-spell9';

const CH = (k: number) => 0x1758 + 0xa8 * k;
const getL = (a: A4Mem, o: number) => ((a.w(o) << 16) | a.w(o + 2)) >>> 0;
const s16 = (v: number) => (v << 16) >> 16;

export function canUse(a: A4Mem, ch: number, item: number): boolean {
  const cls = a.w(CH(ch));
  return (a.b(OBJ(item) + 4) & (cls < 16 ? 1 << cls : 0)) !== 0;   // asl.w by the class word: 0 from 16 on
}

/** +0x12BE0; `msgs` counts the refusal messages (no charges, wrong class) */
export function useKind(a: A4Mem, item: number, ch: number, first: number, button: number, msgs: number[] = []): number {
  if (first === 0 && ch !== 0) return 0;
  const o = OBJ(item), t = a.b(o + 5);
  const zap = () => { if (a.b(o + 7) !== 0) return 3; msgs.push(1); return 0; };
  let d2 = 0;
  if (button === 2) {
    if (item === 0) return first === 1 ? 1 : 0;
    if (t === 0 || t === 1) d2 = 2;
    else if (t === 2 || t === 3) d2 = first === 1 ? 2 : 0;
    else if (t === 4) d2 = first === 1 ? 5 : 0;
    else if (t === 0x0d) { if (a.w(o + 0xc) === 2 && s16(a.w(o + 0xe)) >= 0x80 && first === 1) d2 = zap(); }
    else if (t === 0x24) d2 = first === 1 ? 4 : 0;
    else if (t === 0x25 || t === 0x28) d2 = first === 1 ? 6 : 0;
    else if (t === 0x29) { if (first === 1) d2 = zap(); }
  } else {
    if (item === 0) return 0;
    if (t <= 3 || t === 0x29) { if (s16(a.w(o + 0xe)) >= 0x80 && first === 1) d2 = zap(); }
  }
  if (d2 !== 0 && !canUse(a, ch, item)) { msgs.push(2); d2 = 0; }
  return d2;
}

export type AttackAct = 'none' | 'wall' | 'melee' | 'zap' | 'missile' | 'scroll';
export interface AttackGate { act: AttackAct; kind: number; ch: number; item: number; first: number; /** sfx 9 at the click itself (+0x13E84; the melee's own sfx 9 is `+0x1453C`) */ wallSound: boolean; msgs: number[] }

/** +0x13768(position) up to its dispatch */
export function attackGate(a: A4Mem, pos: number, button: number): AttackGate {
  const ch = a.w(0x1e74 + 2 * (pos & 3)), c = CH(ch), msgs: number[] = [];
  const out: AttackGate = { act: 'none', kind: 0, ch, item: 0, first: 0, wallSound: false, msgs };
  if (a.b(c + 0x5f) === 3 || a.w(c + 0x4e) === 0) return out;
  const frontDead = pos >= 2 ? a.sw(CH(a.w(0x1e74 + 2 * (pos === 2 ? 1 : 0))) + 0x4e) <= 0 : false;
  out.first = a.b(c + 0x5f) === 1 ? 0 : 1;
  out.item = a.w(c + (out.first ? 0x1a : 0x1c));
  out.kind = useKind(a, out.item, ch, out.first, button, msgs);
  if (out.kind === 0) return out;
  if (out.kind <= 2 && pos > 1 && !frontDead) return out;
  const wall = (getL(a, CELL(a.w(0x1742), a.w(0x1740))) & ((0x1000 << a.w(0x1744)) >>> 0)) !== 0;
  if (wall && out.kind !== 3 && out.kind !== 5) { out.act = 'wall'; out.wallSound = out.kind <= 2; return out; }
  // the bow (+0x13A54) shoots only with arrows (type 0x25) in the item word +0x1C and the busy byte 0; else nothing (no cooldown either)
  if (out.kind === 4) { const am = a.w(c + 0x1c); if (am === 0 || a.b(OBJ(am) + 5) !== 0x25 || a.b(c + 0x5f) !== 0) return out; }
  out.act = out.kind <= 2 ? 'melee' : out.kind === 3 ? 'zap' : out.kind === 5 ? 'scroll' : 'missile';
  return out;
}

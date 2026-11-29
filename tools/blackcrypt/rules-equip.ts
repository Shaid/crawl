/**
 * Black Crypt (Amiga): the EQUIPMENT-EFFECT RECOMPUTE `+0x18088(char, page, slot, flag)`. HARNESS (pass 12, family `equip`, rules_oracle/make_vectors_equip.py): the real routine runs in musashi on synthetic
 * A4 images and every changed byte is compared with `equipEffect` below (test `rules-equip.test.ts`, null controls).
 *
 * The item in word `+0x16 + 12 page + 2 slot` of the character counts only if its class byte (+5) equals the box's class in S_2 (`SLOT_CLASS`, byte 6 page + slot), or the box is the 0xFE hand box (page 0, slot 3)
 * and the class is 8, or the class is <= 3, or 0x24. The class then picks which record words carry the effect (read by the cascade at `+0x181B8`):
 *   classes 0-3, 0x24:                  effect = word +0xE, amount = 1, byte +7 = "active" flag;
 *   classes 7-11, 0x15, 0x19-0x1C, 0x2A, 0x2D: AC term = word +0xC, effect = word +0xE, amount = word +0x10, active = byte +7;
 *   class 13 (0xD):                     only when word +0xC / 10 == page and word +0xC % 10 == slot (signed divide); effect = +0xE, amount = +0x10, active = +7 (no AC term);
 *   other classes: no effect.
 * flag 1 = remove (AC bytes +0x62 and +0x63 lose the AC term, then the effect is undone), 2 = remove without the AC term, 0 = apply (AC terms added). Nothing else happens when the active byte is 0.
 * Effect table (word `d2`, `+0x18364` remove / `+0x184F0` apply, 0x23 entries, >= 0x23 nothing): 0-3, 5-9 stat byte `+0x64 + id` -/+= amount; 4 = DEX (`+0x68`): the DEX AC term (word T1[DEX], S_2 `+0x2E4`) comes out of
 * both AC bytes, DEX changes, the term goes back in for the NEW DEX; 0x14 = AC buff: counter +0x82 (remove: only if > 0; apply: += 1) and AC bytes +- amount (the remove path, flag 2 included, subtracts the byte AMOUNT, the apply adds it);
 * 0x15-0x1C, 0x1E-0x22: counter byte `+0x82 + (id - 20)` -1 (if > 0) / +1; 0xA-0x13 and 0x1D nothing. Afterwards id 0x17 (wizard sight) moves A4+0x1E2A (remove: -1 if > 0; apply +1, then the automap refresh `+0x382A`) and id 0x16
 * (detect trap) A4+0x1E2C (-1 without a floor / +1).
 */
import { A4Mem } from './rules-spell';
import { OBJ } from './rules-spell9';
import { SLOT_CLASS } from './rules-inventory';

const CH = (k: number) => 0x1758 + 0xa8 * k;
/** byte store of a word-sized sum (ext.w then move.b) */
const addB = (a: A4Mem, o: number, d: number) => a.setB(o, a.sb(o) + d);

export interface EquipHooks { /** `+0x382A`: the automap refresh (UI side) */ automap?: () => void; slotClass?: number[] }

export function equipEffect(a: A4Mem, t1: number[], ch: number, page: number, slot: number, flag: number, h: EquipHooks = {}): void {
  const c = CH(ch), item = a.w(c + 0x16 + 12 * page + 2 * slot);
  if (item === 0) return;
  const o = OBJ(item), cls = a.b(o + 5), tbl = h.slotClass ?? SLOT_CLASS;
  let d2 = 0xffff, d3 = 0, d4 = 0, d5 = 0;
  const box = tbl[6 * page + slot];
  const counts = box === cls || (box === 0xfe && page === 0 && slot === 3 && cls === 8) || cls <= 3 || cls === 0x24;
  if (counts) {
    if (cls <= 3 || cls === 0x24) { d2 = a.w(o + 0xe); d5 = a.b(o + 7); d3 = 1; }
    else if ([7, 8, 9, 10, 11, 0x15, 0x19, 0x1a, 0x1b, 0x1c, 0x2a, 0x2d].includes(cls)) { d4 = a.w(o + 0xc); d2 = a.w(o + 0xe); d3 = a.w(o + 0x10); d5 = a.b(o + 7); }
    else if (cls === 13) {
      const v = a.sw(o + 0xc), q = Math.trunc(v / 10), r = v - q * 10;
      if ((q & 0xffff) === page && (r & 0xffff) === slot) { d2 = a.w(o + 0xe); d3 = a.w(o + 0x10); d5 = a.b(o + 7); }
    }
  }
  const remove = flag === 1 || flag === 2;
  const sgn = remove ? -1 : 1;
  if (flag === 1 || flag === 0) { addB(a, c + 0x62, sgn * d4); addB(a, c + 0x63, sgn * d4); }
  if (d5 === 0) return;
  const dexTerm = () => t1[a.sb(c + 0x68)] | 0;
  if (d2 < 0x23) {
    if (d2 === 4) {
      addB(a, c + 0x62, -dexTerm()); addB(a, c + 0x63, -dexTerm());
      addB(a, c + 0x64 + d2, sgn * d3);
      addB(a, c + 0x62, dexTerm()); addB(a, c + 0x63, dexTerm());
      if (!remove) { /* same order as the remove path: the apply path mirrors it */ }
    } else if (d2 <= 9) addB(a, c + 0x64 + d2, sgn * d3);
    else if (d2 === 0x14) {
      if (remove) { if (a.b(c + 0x82) > 0) a.setB(c + 0x82, a.b(c + 0x82) - 1); addB(a, c + 0x62, -(d3 & 0xff)); }
      else { a.setB(c + 0x82, a.b(c + 0x82) + 1); addB(a, c + 0x62, d3 & 0xff); }
    } else if (d2 >= 0x15 && d2 !== 0x1d) {
      const k = c + 0x82 + (d2 - 20);
      if (remove) { if (a.b(k) > 0) a.setB(k, a.b(k) - 1); } else a.setB(k, a.b(k) + 1);
    }
  }
  const e = (d2 - 20) & 0xffff;
  if (remove) {
    if (e === 3 && a.w(0x1e2a) > 0) a.setW(0x1e2a, a.w(0x1e2a) - 1);
    if (e === 2) a.setW(0x1e2c, a.w(0x1e2c) - 1);
  } else {
    if (e === 3) { a.setW(0x1e2a, a.w(0x1e2a) + 1); h.automap?.(); }
    if (e === 2) a.setW(0x1e2c, a.w(0x1e2c) + 1);
  }
}

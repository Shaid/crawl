/**
 * Black Crypt (Amiga): the FLOOR / ALCOVE item clicks of the adventure screen. HARNESS (pass 11, family `floor`, rules_oracle/make_vectors_items.py): the real routines run in musashi on synthetic worlds
 * and every byte they change in the A4 segment, the hooked TriggerActionsAt calls (+0xCF34) and the message calls are compared with this port.
 *
 *  +0x11ADA (quadrant 0..3): the four floor boxes of the viewport (region ids 0x65 0x66 0x68 0x67 -> q = 0 1 2 3, game-rules 17.2). q = 0, 1 act on the square the party stands on; q = 2, 3 on the square in front:
 *     wall bit (0x1000 << facing) on the party square -> nothing; with an EMPTY cursor a monster on the front square that is not a flyer (monster byte +3 bit 7) blocks the click (target pick +0xB308);
 *     then PutTake with the side mask ((1 << ((c + 3) & 3)) + (1 << c)) << 4, c = (facing + q) & 3, mode 0xFD.
 *  +0x11BE6 (alcove, region 0x69): needs the wall bit in front; the cursor item of type word 0x1A is refused ("too big"); the structure of class 0x16 on the party square whose position nibble equals 0x10 << facing is the
 *     alcove; PutTake with mask 0x10 << facing, mode 0x16, that structure.
 *  +0x11502 PutTake(mask, x, y, mode, alcove): walks the chain of (x, y): the LAST item whose position byte high nibble == mask and whose class (+5) is not 0x16 is the candidate; the last class-0x14 object with +0x10 == 0 and
 *     +0xA == 0 (an open floor pit) is remembered. Empty cursor and a candidate: PICK UP (unlink, next = 0, cursor = id, AdjustVitals(active, -1, 0, 0), result 1). Non-empty cursor: DROP at the end of the chain of
 *     (x, y) - or of the pit's destination (words +0xC, +0xE) - with the high nibble of byte +4 replaced by the mask, cursor cleared, AdjustVitals(active, -1, 0, 0), result 2; a drop that is not into a pit with an item whose
 *     weight word (+0x11992) is >= 300 sets A4+0x1748 and fires TriggerActionsAt(x, y, 0x1E) (a weight plate) when the mode is 0xFD. Mode 0x16 with a result: the alcove structure (words +0xC and +0xE non-zero) fires
 *     TriggerActionsAt(party x, party y, 0x16) when taken and +0xE == 3, or +0xE == 4 and the structure's byte +7 equals the item's word 0; when put and +0xE == 1, or +0xE == 2 with the same match.
 * UI calls (palette +0x2D46, redraws +0x4130 / +0x203A0 / +0x249DA / +0x1FAC4) are reported through `ui`.
 */
import { A4Mem } from './rules-spell';
import { OBJ, CELL, adjustVitals, itemWeight, pickTargetsMem, scheduleEvent, QN } from './rules-spell9';

const getL = (a: A4Mem, o: number) => ((a.w(o) << 16) | a.w(o + 2)) >>> 0;
const setL = (a: A4Mem, o: number, v: number) => { a.setW(o, (v >>> 16) & 0xffff); a.setW(o + 2, v & 0xffff); };
const step = (x: number, y: number, f: number): [number, number] => f === 0 ? [x, y + 1] : f === 1 ? [x + 1, y] : f === 2 ? [x, y - 1] : [x - 1, y];

export interface ItemHooks {
  /** TriggerActionsAt (+0xCF34) */
  trigger?: (x: number, y: number, type: number) => void;
  /** UI / message call (S_1 offset + the arguments the port knows) */
  ui?: (off: number, args: number[]) => void;
}

/** +0x714 (type, a1, a2, a3; 0xFF = any): unlink EVERY active event node that matches (the loop goes on after a match) and push it on the free list. */
export function cancelMatching(a: A4Mem, type: number, a1: number, a2: number, a3: number): void {
  let d2 = a.b(0x173f), d3 = 0x96;
  while (d2 !== 0x96) {
    const d4 = a.b(QN(d2) + 9);
    if (a.b(QN(d2) + 4) === type && (a.b(QN(d2) + 5) === a1 || a1 === 0xff) && (a.b(QN(d2) + 6) === a2 || a2 === 0xff) && (a.b(QN(d2) + 7) === a3 || a3 === 0xff)) {
      if (d3 === 0x96) a.setB(0x173f, a.b(QN(d2) + 9)); else a.setB(QN(d3) + 9, a.b(QN(d2) + 9));
      a.setB(QN(d2) + 9, a.b(0x173e)); a.setB(0x173e, d2);
    } else d3 = d2;
    d2 = d4;
  }
}

/** +0x4130 (arg): "the cursor item changed". Always ends with AdjustVitals(active, -1, -1, -1) (the cost of any item click); a cursor item of class 0x2C first cancels the events (type 0x0B, 0, 0, 0) and schedules one at tick + 1.
 * The item-name message in between is UI. HARNESS (it runs for real in every family of this file). */
export function cursorChanged(a: A4Mem, t1: number[], h: ItemHooks = {}): void {
  const cur = a.w(0x1a22);
  if (cur === 0) h.ui?.(0x1fac4, [0]);
  else if (a.b(OBJ(cur) + 5) === 0x2c) {
    cancelMatching(a, 0x0b, 0, 0, 0);
    scheduleEvent(a, 0x0b, ((((a.w(0x1750) << 16) | a.w(0x1752)) >>> 0) + 1) >>> 0, 0, 0, 0, 0, 0);
  }
  adjustVitals(a, t1, a.w(0x1a24), 0xffff, 0xffff, 0xffff);
}

/** +0x11502; returns the result (0 nothing, 1 picked up, 2 put down) */
export function putTake(a: A4Mem, t1: number[], mask: number, x: number, y: number, mode: number, alcove: number, h: ItemHooks = {}): number {
  const ui = h.ui ?? (() => {}), trigger = h.trigger ?? (() => {});
  let d6 = x, d7 = y;
  let d2 = getL(a, CELL(x, y)) & 0xfff, d5 = 0, a3 = 0, d3 = 0, d4 = 0, res = 0;
  while (d2 !== 0) {
    const o = OBJ(d2);
    if ((a.b(o + 4) & 0xf0) === mask && a.b(o + 5) !== 0x16) { d3 = d2; a3 = d4; }
    if (a.b(o + 5) === 0x14 && a.w(o + 0x10) === 0 && a.w(o + 0xa) === 0) d5 = d2;
    d4 = d2; d2 = a.w(o + 0x12);
  }
  const act = a.w(0x1a24);
  if (d3 !== 0 && a.w(0x1a22) === 0) {
    if (a3 !== 0) a.setW(OBJ(a3) + 0x12, a.w(OBJ(d3) + 0x12));
    else setL(a, CELL(x, y), ((getL(a, CELL(x, y)) & 0xfffff000) + a.w(OBJ(d3) + 0x12)) >>> 0);
    a.setW(OBJ(d3) + 0x12, 0);
    a.setW(0x1a22, d3);
    ui(0x2d46, [1]); cursorChanged(a, t1, h); ui(0x203a0, []); ui(0x249da, []);
    adjustVitals(a, t1, act, 0xffff, 0, 0);
    res = 1;
  } else if (a.w(0x1a22) !== 0) {
    const cur = a.w(0x1a22);
    if (d5 !== 0) { d6 = a.w(OBJ(d5) + 0xc); d7 = a.w(OBJ(d5) + 0xe); }
    d2 = getL(a, CELL(d6, d7)) & 0xfff; d4 = 0;
    while (d2 !== 0) { d4 = d2; d2 = a.w(OBJ(d2) + 0x12); }
    if (d4 !== 0) a.setW(OBJ(d4) + 0x12, cur);
    else setL(a, CELL(d6, d7), ((getL(a, CELL(d6, d7)) & 0xfffff000) + cur) >>> 0);
    a.setW(OBJ(cur) + 0x12, 0);
    a.setB(OBJ(cur) + 4, (a.b(OBJ(cur) + 4) & 0xf) + mask);
    d3 = cur; a.setW(0x1a22, 0);
    if (d5 === 0) {
      const wgt = itemWeight(a, d3)[0];
      ui(0x2d46, [1]); ui(0x1fac4, [0]); ui(0x203a0, []); ui(0x249da, []);
      if (wgt >= 0x12c && mode === 0xfd) { a.setB(0x1748, 1); trigger(d6, d7, 0x1e); }
    } else ui(0x1fac4, [0]);
    adjustVitals(a, t1, act, 0xffff, 0, 0);
    res = 2;
  }
  if (mode === 0x16 && res !== 0) {
    const ao = OBJ(alcove), e = a.w(ao + 0xe);
    if (e !== 0 && a.w(ao + 0xc) !== 0) {
      const match = a.b(ao + 7) === a.w(OBJ(d3));
      const fire = res === 1 ? (e === 3 || (e === 4 && match)) : (e === 1 || (e === 2 && match));
      if (fire) trigger(a.w(0x1742), a.w(0x1740), 0x16);
    }
  }
  return res;
}

/** +0x11ADA(q) */
export function floorQuadrant(a: A4Mem, t1: number[], q: number, h: ItemHooks = {}): void {
  let x = a.w(0x1742), y = a.w(0x1740);
  const f = a.w(0x1744);
  if (q > 1) {
    if ((getL(a, CELL(x, y)) & ((0x1000 << f) >>> 0)) !== 0) return;
    [x, y] = step(x, y, f);
    if (a.w(0x1a22) === 0) {
      for (const m of pickTargetsMem(a, x, y)) if (m !== 0 && (a.b(OBJ(m) + 3) & 0x80) === 0) return;
    }
  }
  const c = (f + q) & 3;
  const mask = ((1 << ((c + 3) & 3)) + (1 << c)) << 4;
  putTake(a, t1, mask, x, y, 0xfd, 0, h);
}

/** +0x11BE6 */
export function alcoveClick(a: A4Mem, t1: number[], h: ItemHooks = {}): void {
  const x = a.w(0x1742), y = a.w(0x1740), f = a.w(0x1744);
  if ((getL(a, CELL(x, y)) & ((0x1000 << f) >>> 0)) === 0) return;
  const cur = a.w(0x1a22);
  if (cur !== 0 && a.w(OBJ(cur)) === 0x1a) { h.ui?.(0x1f3a8, [0x1d729]); return; }
  const d4 = (0x10 << f) & 0xff;
  let d2 = getL(a, CELL(x, y)) & 0xfff, found = false;
  while (d2 !== 0 && !found) {
    if (a.b(OBJ(d2) + 5) === 0x16 && (a.b(OBJ(d2) + 4) & 0xf0) === d4) found = true; else d2 = a.w(OBJ(d2) + 0x12);
  }
  if (!found) return;
  putTake(a, t1, d4, x, y, 0x16, d2, h);
}

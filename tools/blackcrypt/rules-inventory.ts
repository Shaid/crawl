/**
 * Black Crypt (Amiga): the INVENTORY SCREEN (screen mode 2) clicks. HARNESS (pass 11, family `inv`, rules_oracle/make_vectors_inv.py): the game's own mode-2 click handler `+0xF0D6` (id = A4+0x1EB4) runs in musashi
 * with the sub-handlers real and every UI / not-yet-ported callee hooked and logged; all changed A4 bytes and the hooked calls are compared with `inventoryClick` below (test `rules-inventory.test.ts`, null controls).
 *
 * Routing (jump table at +0xF330, the same handler also serves ids that fall through to the viewport handler +0xDC70):
 *   0..3 character tab: current character (A4+0x1A16) = id if that character's hp > 0 and it differs; redraw `+0x14DAC(0, 1)` (UI).
 *   6    equipment page flip: page (char byte +0x45) = (page + 1) % 3 of the CURRENT character, copied to all four; redraw.
 *   0xA..0xF equipment box i: `equipClick(current, page, i)` (+0xE56A, also the mode-1 hand boxes with page 0, slot 2 / 3).
 *   0x11 mouth: `eatClick` (+0xECF0).   5 face (spell page `+0xF3A0`), 7 (`+0x154C2`), 0x10 (`+0x16502`): UI / spell-page learning, hooked (open).
 *   0x14..0x18 container box k: `slotClick(k)` (+0x12128) unless the character is busy (byte +0x5F).
 *   0x1E..0x2D cell: `cellClick(id)` (+0x11D04) unless busy or no container is open (byte +0x44 == 0xFF).
 * Item record words used: +0 type word, +4 byte "who can use" (low nibble class mask) / position (high nibble), +5 class, +6 cell index inside a container, +7 byte (charges / accepted class of a container, 0xFE = any),
 * +8 weight, +0xA second weight, +0xC first child (containers) / +0xE value, +0x10 capacity (cells) or portions, +0x12 next.
 * Character words: +0x16 equipment (3 pages x 6), +0x3A the five container words, +0x44 open container index (0xFF none), +0x45 page.
 */
import { A4Mem } from './rules-spell';
import { OBJ, adjustVitals, adjustWeight, itemWeight, freeObj } from './rules-spell9';
import { cursorChanged, type ItemHooks } from './rules-floor';

const CH = (k: number) => 0x1758 + 0xa8 * k;
const u16 = (v: number) => v & 0xffff;
/** S_2 +0: the item class each equipment box takes (3 pages x 6; 0xFE = anything; class 0x2A = the two-box bracers). Verified against the user's S_2 in the test when the data is present. */
export const SLOT_CLASS = [11, 10, 254, 254, 7, 9, 255, 28, 42, 42, 255, 27, 255, 25, 21, 21, 45, 26];
export interface InvHooks extends ItemHooks {
  /** equipment-effect recompute +0x18088 (character, page, slot, 1 = remove the old item / 0 = apply the new one): NOT ported (open) */
  equipEffect?: (ch: number, page: number, slot: number, flag: number) => void;
  /** +0xF3A0 the spell-page learner (rules-learn.ts); without it the call is only reported through `ui`. */
  learn?: () => void;
  /** +0x12FEA item use for the potion / water class */
  useItem?: (ch: number, item: number) => void;
  /** messages (offset of the text, UI) */
  msg?: (off: number) => void;
  slotClass?: number[];
}
const nx = (a: A4Mem, id: number) => a.w(OBJ(id) + 0x12);
const shl16 = (n: number) => { const c = n & 63; return c >= 16 ? 0 : (1 << c) & 0xffff; };

/** +0x12818 (container, add, rem): the container's volume word +0xE must hold the second weights of its contents + add - rem; refused with a message otherwise */
export function containerFit(a: A4Mem, c: number, add: number, rem: number, h: InvHooks): boolean {
  let d3 = 0;
  for (let d2 = a.w(OBJ(c) + 0xc); d2 !== 0; d2 = nx(a, d2)) d3 = u16(d3 + itemWeight(a, d2)[1]);
  const sa = add ? itemWeight(a, add)[1] : 0, sr = rem ? itemWeight(a, rem)[1] : 0;
  if (a.w(OBJ(c) + 0xe) < u16(d3 + sa - sr)) { h.msg?.(0x1d74d); return false; }
  return true;
}

/** +0x11FDC: when the open container's word is empty, the open index becomes 0xFF */
function refreshOpen(a: A4Mem, ch: number) {
  const d3 = a.b(CH(ch) + 0x44);
  const d6 = d3 === 0xff ? 0 : a.w(CH(ch) + 0x3a + 2 * d3);
  if (d6 === 0) a.setB(CH(ch) + 0x44, 0xff); else a.setB(CH(ch) + 0x44, d3);
}

/** +0x11D04: a cell of the open container */
export function cellClick(a: A4Mem, t1: number[], id: number, h: InvHooks = {}): void {
  const d3 = u16(id - 0x1e), ch = a.w(0x1a16), cur = a.w(0x1a22);
  const d4 = a.w(CH(ch) + 0x3a + 2 * a.b(CH(ch) + 0x44));
  if (a.w(OBJ(d4) + 0x10) <= (d3 & 7)) return;
  if (cur !== 0 && a.b(OBJ(d4) + 7) !== 0xfe && a.b(OBJ(d4) + 7) !== a.b(OBJ(cur) + 5)) { h.msg?.(0x1d74d); return; }
  let d2 = a.w(OBJ(d4) + 0xc), d6 = 0;
  while (d2 !== 0 && a.b(OBJ(d2) + 6) !== d3) { d6 = d2; d2 = nx(a, d2); }
  if (!containerFit(a, d4, cur, d2, h)) return;
  if (!adjustWeight(a, ch, cur, d2)) return;
  if (d2 !== 0) { if (d6 === 0) a.setW(OBJ(d4) + 0xc, nx(a, d2)); else a.setW(OBJ(d6) + 0x12, nx(a, d2)); a.setW(OBJ(d2) + 0x12, 0); }
  if (cur !== 0) {
    a.setB(OBJ(cur) + 6, d3);
    a.setW(OBJ(cur) + 0x12, a.w(OBJ(d4) + 0xc)); a.setW(OBJ(d4) + 0xc, cur);
    adjustVitals(a, t1, a.w(0x1a24), 0xffff, 0, 0);
  }
  a.setW(0x1a22, d2);
  cursorChanged(a, t1, h);
}

/** +0x128F6 (k): put the cursor item into the first free cell of container k */
export function putInContainer(a: A4Mem, t1: number[], k: number, h: InvHooks = {}): void {
  const ch = a.w(0x1a16), cur = a.w(0x1a22);
  const d4 = a.w(CH(ch) + 0x3a + 2 * k);
  if (a.b(OBJ(d4) + 7) !== 0xfe && a.b(OBJ(d4) + 7) !== a.b(OBJ(cur) + 5)) { h.msg?.(0x1d74d); return; }
  let d3 = 0xffff;
  if (!containerFit(a, d4, cur, 0, h)) return;
  for (let d2 = a.w(OBJ(d4) + 0xc); d2 !== 0; d2 = nx(a, d2)) d3 = u16(d3 - shl16(a.b(OBJ(d2) + 6)));
  const cap = a.w(OBJ(d4) + 0x10);
  for (let d2 = cap; d2 < 8; d2++) { d3 = u16(d3 - shl16(d2)); d3 = u16(d3 - shl16(d2 + 8)); }
  let d2 = 0;
  while ((d3 & 1) === 0 && d2 < 16) { d2++; d3 >>= 1; }
  if (cap > (d2 & 7) && d2 < 16) {
    if (!adjustWeight(a, ch, cur, 0)) return;
    a.setW(OBJ(cur) + 0x12, a.w(OBJ(d4) + 0xc)); a.setB(OBJ(cur) + 6, d2); a.setW(OBJ(d4) + 0xc, cur);
    a.setW(0x1a22, 0);
    adjustVitals(a, t1, a.w(0x1a24), 0xffff, 0, 0);
  } else h.msg?.(0x1d7a1);
}

/** +0x12128 (k): the five container boxes (word +0x3A + 2k of the current character; slot 4 only takes class-0xAA / 0x1A quivers) */
export function slotClick(a: A4Mem, t1: number[], k: number, h: InvHooks = {}): void {
  const ch = a.w(0x1a16), c = CH(ch), open = a.b(c + 0x44), cur = a.w(0x1a22), word = c + 0x3a + 2 * k;
  const isContainerItem = cur !== 0 && (a.b(OBJ(cur) + 5) === 0x13 || a.b(OBJ(cur) + 5) === 0x23);
  const swapIn = (): boolean => {
    const w0 = a.w(OBJ(cur));
    const quiver = w0 === 0xaa || w0 === 0x1a;
    if ((quiver && k !== 4) || (!quiver && k === 4)) { h.msg?.(0x1d761); return false; }
    if (!adjustWeight(a, ch, cur, a.w(word))) return false;
    const old = cur; a.setW(0x1a22, a.w(word)); a.setW(word, old);
    return true;
  };
  if (k === open) {
    if (isContainerItem) { if (!swapIn()) return; refreshOpen(a, ch); cursorChanged(a, t1, h); }
    else if (cur !== 0) putInContainer(a, t1, k, h);
    else {
      adjustWeight(a, ch, 0, a.w(word));
      a.setW(0x1a22, a.w(word)); a.setW(word, 0); a.setB(c + 0x44, 0xff);
      cursorChanged(a, t1, h);
    }
  } else if (isContainerItem) {
    if (!swapIn()) return;
    a.setB(c + 0x44, k); h.ui?.(0x15102, [0]); cursorChanged(a, t1, h);
  } else if (cur !== 0) { if (a.w(word) !== 0) putInContainer(a, t1, k, h); }
  else if (a.w(word) !== 0) { a.setB(c + 0x44, k); h.ui?.(0x15102, [0]); }
}

/** +0x12B8C (character, item): the item's "who can use" byte (+4) has the bit of the character's class word */
export function canUse(a: A4Mem, ch: number, item: number): boolean { return (a.b(OBJ(item) + 4) & (1 << (a.w(CH(ch)) & 15))) !== 0; }

/** +0xE56A (character, page, slot): an equipment box (page of six words at +0x16) or a hand box (page 0, slots 2 / 3) swaps with the cursor item. Mode-2 clicks may move to another page that takes the cursor item's class. */
export function equipClick(a: A4Mem, t1: number[], ch: number, page: number, slot: number, h: InvHooks = {}): void {
  const tbl = h.slotClass ?? SLOT_CLASS;
  let d3 = page, d2 = slot;
  const cur = () => a.w(0x1a22);
  if (cur() !== 0 && (a.b(OBJ(cur()) + 5) === 0x2c || a.w(OBJ(cur())) === 0xaa || a.w(OBJ(cur())) === 0x1a)) { h.msg?.(0x1d5df); return; }
  if (cur() !== 0 && !(d3 === 0 && (d2 === 3 || d2 === 2)) && !canUse(a, ch, cur())) { h.msg?.(0x1d5fe); return; }
  let saved = 0;
  if (tbl[d3 * 6 + d2] === 0x2a) { saved = d2; d2 = 2; }
  const c = CH(ch);
  if (a.w(c + 0x4e) === 0 || a.b(c + 0x5f) !== 0) return;
  const wordOf = (p: number, s: number) => c + 0x16 + 12 * p + 2 * s;
  if (cur() === 0 && a.w(wordOf(d3, d2)) === 0) return;
  const mode = a.w(0x174a);
  let d6 = 0;
  if (mode === 2) {
    if (cur() !== 0) {
      d6 = 3;
      for (let a3 = 0; a3 < 3 && d6 === 3; a3++) {
        const k = tbl[((a3 + d3) % 3) * 6 + d2];
        if (k === a.b(OBJ(cur()) + 5) || k === 0xfe) d6 = a3;
      }
      if (d6 === 3) return;
      d3 = (d6 + d3) % 3;
    }
  }
  if (tbl[d3 * 6 + d2] === 0x2a) d2 = 2; else if (saved !== 0) d2 = saved;
  const old = a.w(wordOf(d3, d2));
  if (!adjustWeight(a, ch, cur(), old)) return;
  h.equipEffect?.(ch, d3, d2, 1);
  a.setW(wordOf(d3, d2), cur()); a.setW(0x1a22, old);
  h.equipEffect?.(ch, d3, d2, 0);
  if (tbl[d3 * 6 + d2] === 0x2a) a.setW(c + 0x1c + 12 * d3, 0);
  if (mode !== 1 && d6 !== 0) { for (let k = 0; k < 4; k++) a.setB(CH(k) + 0x45, d3); h.ui?.(0x14dac, [1, 0]); }
  cursorChanged(a, t1, h);
  adjustVitals(a, t1, a.w(0x1a24), 0xfffe, 0, 0xffff);
}

/** +0xECF0: the mouth box: food (class 0x0E) and drink / potion (class 5) are consumed by the current character */
export function eatClick(a: A4Mem, t1: number[], h: InvHooks = {}): void {
  const cur = a.w(0x1a22); if (cur === 0) return;
  const ch = a.w(0x1a16), c = CH(ch), o = OBJ(cur), cls = a.b(o + 5);
  const consumed = () => { freeObj(a, cur); a.setW(0x1a22, 0); h.ui?.(0x1fac4, [0]); };
  if (cls === 0x0e) {
    if (a.sw(c + 0x52) > 0x1324) { h.msg?.(0x1d60f); return; }
    a.setW(c + 0x52, a.w(c + 0x52) + 2 * a.w(o + 0xe));
    if (a.sw(c + 0x52) > 0x1388) a.setW(c + 0x52, 0x1388);
    a.setW(o + 0x10, a.w(o + 0x10) - 1);
    if (a.w(o + 0x10) === 0) consumed(); else cursorChanged(a, t1, h);
    if (a.w(0x174a) === 2) h.ui?.(0x170a8, [ch, 1]); else h.ui?.(0x154c2, [1]);
  } else if (cls === 5) {
    if (a.sw(c + 0x54) > 0x1324 && a.w(o + 0xe) === 0x9e) { h.msg?.(0x1d60f); return; }
    if (a.b(o + 7) > 0) h.useItem?.(ch, cur);
    if (a.b(o + 7) === 0 && a.w(o) !== 0x12) consumed(); else cursorChanged(a, t1, h);
  } else if (cls === 0x18) { if (a.w(0x174a) === 2) h.ui?.(0x163e6, []); }
}

/** +0xF0D6: the mode-2 region handler. Returns false when the id falls through to the viewport handler +0xDC70 (not handled here). */
export function inventoryClick(a: A4Mem, t1: number[], id: number, h: InvHooks = {}): boolean {
  const cur = a.w(0x1a16), c = CH(cur);
  a.setW(0x1eb4, id);
  if (id <= 3) {
    if (a.sw(CH(id) + 0x4e) > 0 && cur !== id) { a.setW(0x1a16, id); h.ui?.(0x14dac, [0, 1]); }
  } else if (id === 5) {
    // +0xF122: the face box. Character 0 (the fighter) has no spell book: nothing. A class-0x0C cursor item for this very character is a spell page (+0xF3A0, hooked: open, bc-learn-page), for another one a message.
    if (cur !== 0) {
      const it = a.w(0x1a22);
      if (it !== 0 && a.b(OBJ(it) + 5) === 0x0c) { if (a.w(OBJ(it) + 0xe) === cur) { if (h.learn) h.learn(); else h.ui?.(0xf3a0, []); } else h.msg?.(0x1d69c); }
      else h.ui?.(0x1546c, [0, 1]);
    }
  }
  else if (id === 6) {
    const p = (a.b(c + 0x45) + 1) % 3;
    a.setB(c + 0x45, p);
    for (let k = 0; k < 4; k++) a.setB(CH(k) + 0x45, a.b(c + 0x45));
    h.ui?.(0x14dac, [0, 0]);
  } else if (id === 7) h.ui?.(0x154c2, [0]);
  else if (id >= 0xa && id <= 0xf) equipClick(a, t1, cur, a.b(c + 0x45), id - 0xa, h);
  else if (id === 0x10) h.ui?.(0x16502, []);
  else if (id === 0x11) eatClick(a, t1, h);
  else if (id >= 0x14 && id <= 0x18) { if (a.b(c + 0x5f) === 0) slotClick(a, t1, id - 0x14, h); }
  else if (id >= 0x1e && id <= 0x2d) { if (a.b(c + 0x5f) === 0 && a.b(c + 0x44) !== 0xff) cellClick(a, t1, id, h); }
  else return false;
  return true;
}

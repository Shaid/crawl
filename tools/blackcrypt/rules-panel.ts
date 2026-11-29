/**
 * Black Crypt (Amiga): the two state-changing VIEWPORT HOTSPOT handlers beyond the door / alcove / floor ones. HARNESS (pass 12, family `panel`, rules_oracle/make_vectors_panel.py): the real routines run in
 * musashi on synthetic A4 images; every changed A4 byte and the hooked call order are compared with this port (test `rules-panel.test.ts`, null controls).
 *
 *  +0xDD8E FOUNTAIN / RECEPTACLE (hotspot 0x6E): the structure of type 0x1F on the square in front (step +0x2B4), only with an item on the cursor. A structure with word +0xE == 0 and byte +7 != 0 is a
 *    fountain: a cursor item whose type word is 0x12 (the flask) takes its own byte +0xD as its charges (+7; the code indexes both operands with the cursor item, so the fountain's +0xD is unused) and word +8 as its effect (+0xE); `+0x4130(0)`, message; byte +7 of the fountain
 *    loses one unless it is 0xFF, and at zero it becomes 0xFF with word +8 = 0x9E (water). Any other structure is a receptacle: a cursor item of class 0x2B whose word +0xC equals the structure's word +0xE
 *    (and the structure's word +0xC is not 0) sets bit (item word +0xE) of the structure's byte +7, is freed, the cursor empties, palette `+0x2D46(1)`, `+0x4130(0)`, redraws and
 *    TriggerActionsAt(front x, front y, 0x1F).
 *  +0x15D82(arg) PLAQUE (hotspot 0x6A, arg 0; 0x6F is `+0x15F4C`, the typed-answer plate, not ported): the type-0x20 structure on the PARTY square. The reader (A4+0x1A24) may read it when the character's
 *    level (byte +0x5E) >= the structure's word +0xE, or its word +0x38 (the 18th equipment word) is an item of type word 0x5C, or arg != 0; and then the item in word +0x38 must have word +0x10 <= 0 or equal to the reader.
 *    Otherwise a message (name + a fixed refusal) is printed and nothing else happens. When allowed: arg != 0 sets word +0xE = 0 and word +0x10 = A4+0x1A14; the text index is word +0xC - 1 into the table at A4-0x7B90
 *    (6 bytes: word line count, long pointer); `+0x15C36(0, ptr, count)` shows it (UI, the retail text) and byte A4+0x1A26 = 1 (a modal dialog is up).
 */
import { A4Mem, stepPos } from './rules-spell';
import { OBJ, freeObj, lookupType } from './rules-spell9';
import { cursorChanged, type ItemHooks } from './rules-floor';

const CH = (k: number) => 0x1758 + 0xa8 * k;
const TXT = (t: number) => -0x7b90 + 6 * t;

export function fountainClick(a: A4Mem, t1: number[], h: ItemHooks = {}): void {
  const ui = h.ui ?? (() => {});
  const [fx, fy] = stepPos(a.w(0x1742), a.w(0x1740), a.w(0x1744));
  const s = lookupType(a, fx, fy, 0x1f);
  if (s === 0 || a.w(0x1a22) === 0) return;
  const cur = a.w(0x1a22), S = OBJ(s), I = OBJ(cur);
  if (a.w(S + 0xe) === 0 && a.b(S + 7) !== 0) {
    if (a.w(I) === 0x12) {
      a.setB(I + 7, a.b(I + 0xd)); a.setW(I + 0xe, a.w(S + 8));   // sic: both byte offsets are the CURSOR item's (the code indexes both operands with the cursor)
      cursorChanged(a, t1, h); ui(0x1f3a8, [0x1d588, 2]);
      if (a.b(S + 7) !== 0xff) {
        a.setB(S + 7, a.b(S + 7) - 1);
        if (a.b(S + 7) === 0) { a.setB(S + 7, 0xff); a.setW(S + 8, 0x9e); }
      }
    }
    return;
  }
  if (a.b(I + 5) !== 0x2b || a.w(I + 0xc) !== a.w(S + 0xe) || a.w(S + 0xc) === 0) return;
  a.setB(S + 7, a.b(S + 7) | ((1 << (a.w(I + 0xe) & 15)) & 0xff));
  freeObj(a, cur); a.setW(0x1a22, 0);
  ui(0x2d46, [1]); cursorChanged(a, t1, h); ui(0x203a0, []); ui(0x249da, []);
  h.trigger?.(fx, fy, 0x1f);
}

export function plaqueClick(a: A4Mem, arg: number, h: ItemHooks = {}): void {
  const ui = h.ui ?? (() => {});
  const s = lookupType(a, a.w(0x1742), a.w(0x1740), 0x20);
  if (s === 0) return;
  const S = OBJ(s), ch = a.w(0x1a24), c = CH(ch), amulet = a.w(c + 0x38);
  let ok = a.sw(S + 0xe) <= a.b(c + 0x5e) || (amulet !== 0 && a.w(OBJ(amulet)) === 0x5c) || arg !== 0;
  if (ok) { const v = a.sw(OBJ(amulet) + 0x10); if (v > 0 && v !== ch) ok = false; }
  if (!ok) { ui(0x1f3a8, [0x1d843, 1, ch]); return; }   // the reader's name + the refusal text
  if (arg !== 0) { a.setW(S + 0xe, 0); a.setW(S + 0x10, a.w(0x1a14)); }
  const t = (a.w(S + 0xc) - 1) & 0xffff;
  const hi = a.w(TXT(t) + 2), lo = a.w(TXT(t) + 4);
  ui(0x15c36, [0, hi, lo, a.w(TXT(t)), t]);
  a.setB(0x1a26, 1);
}

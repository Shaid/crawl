/**
 * The character sheet from the explore screen as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4; docs/mm1/remake-plan.md "Run-time ports, P4").
 *
 * `viewmo` 0x6E40 (AL = the member's number 1..n): `viewch` 0x6A2D (the sheet: 0x67EF the name line, the stats, `prhex`, `pdec`, the condition words 0x694B,
 * `btmview` 0x6CFD with `getinf` 0x46CB for each item), 0x6DEB (the four option lines), then `getviewo`'s key wait 0x6E49. Its keys: Esc (`pnames2`, `setgraph`,
 * `wait1`), Q (`quickr`, the wait 0x6EB2, a member digit back to `viewmo`), a member digit (`viewmo` again), C / D / E / G / R / S / T / U (cast, discard, equip, gather,
 * remove, share, trade, use: sheet-items.ts, back through `backview` 0x74B6), any other
 * key waits again. The sheet's own lines are screen furniture (the runtime's FURNITURE range 0x67EF..0x6DEB): not logged; the option lines are.
 * Every instruction is the listing's (mm.lst), checked against the image run by `mainloop.test.ts`.
 */
import type { Host } from './battle-driver.ts';
import { callPort, prhex, condText, quickr, waitBegin, type MlRegs, type MlStop } from './mainloop.ts';
import { sheetCmd } from './sheet-items.ts';

/** the key waits: the sheet's command wait 0x6E49 and its quick reference 0x6EB2 */
export const SHEET_WAITS = { sheet: 0x6e49, quickref: 0x6eb2 } as const;
/** the sheet's commands' entries (ported in sheet-items.ts) */
export const SHEET_CMDS: Record<number, number> = { 0x43: 0x8794, 0x44: 0x7428, 0x45: 0x7a67, 0x47: 0x74bc, 0x52: 0x7e7b, 0x53: 0x7763, 0x54: 0x8027, 0x55: 0x8619 };
const lo = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
type Ml = { wait1(h: Host, r: MlRegs): MlStop };

/** `call viewmo` / `jmp viewmo` already counted by the caller; AL = the member's number */
export function viewmo(h: Host, r: MlRegs, n: number): MlStop {
  h.charge(1); viewch(h, r, n);
  h.charge(1); options(h, r);
  return sheetWait(h, r);
}
export function sheetWait(h: Host, r: MlRegs): MlStop { h.charge(1); waitBegin(h); return { t: 'wait', at: SHEET_WAITS.sheet, regs: r }; }
function quickWait(h: Host, r: MlRegs): MlStop { h.charge(1); waitBegin(h); return { t: 'wait', at: SHEET_WAITS.quickref, regs: r }; }

/** 0x6DEB: the option lines (rows 0x15..0x18; logged) */
function options(h: Host, r: MlRegs) {
  const m = h.m;
  for (const [row, t] of [[0x15, 0x2810], [0x16, 0x2839], [0x17, 0x2861], [0x18, 0x2889]]) {
    m.w8(0x3bdd, row); m.w8(0x3bdc, 0); m.w16(0x3bd4, t); r.bx = 0; h.charge(4);
    callPort(h, r, x => x.ptext());
  }
  h.charge(1);                                               // ret
}

/** `viewch` 0x6A2D (its `call` counted by the caller) */
export function viewch(h: Host, r: MlRegs, n: number) {
  const m = h.m, q = true;
  m.w8(0x3bb8, n); h.charge(1);
  callPort(h, r, x => x.home(), q);
  m.w8(0x3bdc, 0); m.w8(0x3bdd, 0); r.bx = 0; h.charge(3);
  callPort(h, r, x => x.settext(), q);
  m.w8(0x2686, n); lo(r, n); h.charge(2);
  prhex(h, r, n, q);
  const k = (n - 1) & 0xff; m.w8(0x3bb8, k);
  const bp = (k << 1) & 0xff; m.w8(0x3bd6, m.r8(bp + 0x3ca8)); m.w8(0x3bd7, m.r8(bp + 0x3ca9));
  r.bp = bp + 1; lo(r, m.r8(bp + 0x3ca9)); h.charge(11);
  notparty(h, r);                                            // fallen into
}

/** `notparty` 0x6A6C (fallen into from `viewch`; `call`ed by view all, which counts the call): the sheet of the record at DS:[0x3BD6], `btmview`'s `ret` ends it */
export function notparty(h: Host, r: MlRegs) {
  const m = h.m, q = true;
  const di = () => m.r16(0x3bd6);
  const nl = () => { m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0); r.bx = 0; h.charge(1 + 4); };   // call 0x6A21
  const col = (c: number) => { m.w8(0x3bdc, c); lo(r, c); h.charge(2); };                            // mov al, c; mov [3BDC], al
  const text = (t: number) => { m.w16(0x3bd4, t); h.charge(1); callPort(h, r, x => x.ptext(), q); };
  const cout = (c: number) => { lo(r, c); h.charge(1); callPort(h, r, x => x.cout(c), q); };
  const num = (o: number, bytes = 1) => {
    const d = di();
    for (let k = 0; k < bytes; k++) m.w8(0x3c14 + k, m.r8((o + k + d) & 0xffff));
    r.bp = o + bytes - 1; r.di = d; lo(r, m.r8((o + bytes - 1 + d) & 0xffff)); h.charge(4 + 3 * (bytes - 1));
    callPort(h, r, x => x.pdec(), q);
  };
  h.charge(1); nameLine(h, r);
  nl(); text(0x2749); num(0x16); col(8); text(0x274e); num(0x24); col(0x12); text(0x2755); num(0x25); col(0x1b); text(0x275a); num(0x27, 4);
  col(0); m.w8(0x3bdd, 2); lo(r, 2); h.charge(2); nl(); text(0x275f); num(0x18); col(0); nl();
  text(0x2764); num(0x1a); col(8); text(0x2769); num(0x2b, 2); col(0x10); cout(0x2f); num(0x2d, 2); col(0x16); cout(0x28); num(0x30); col(0x18); cout(0x29);
  col(0x1a); text(0x276d); num(0x31, 2);
  col(0); m.w8(0x3bdd, 4); lo(r, 4); h.charge(2); nl(); text(0x2773); num(0x1c); col(0); nl();
  text(0x2778); num(0x1e); col(8); text(0x277d); num(0x33, 2); col(0x10); cout(0x2f); num(0x37, 2); col(0x1a); text(0x2781); num(0x39, 3);
  col(0); m.w8(0x3bdd, 6); lo(r, 6); h.charge(2); nl(); text(0x2787); num(0x20); col(0); nl();
  text(0x278c); num(0x22); col(8); text(0x2791); num(0x3d); col(0x1a); text(0x2795); num(0x3e); col(0); nl(); nl();
  h.charge(1); condText(h, r);
  btmview(h, r);
}

/** `btmview` 0x6CFD (fallen into from `viewch`; `call`ed by the trade's member pick, which counts the call): the slot numbers 1..6 and 7..12 (as ASCII 0x31..
 *  and 0x41..), then the equipped items (0x40..0x45) and the pack (0x46..0x4B) by name; screen furniture */
export function btmview(h: Host, r: MlRegs) {
  const m = h.m, q = true;
  const di = () => m.r16(0x3bd6);
  const nl = () => { m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0); r.bx = 0; h.charge(1 + 4); };   // call 0x6A21
  const text = (t: number) => { m.w16(0x3bd4, t); h.charge(1); callPort(h, r, x => x.ptext(), q); };
  const cout = (c: number) => { lo(r, c); h.charge(1); callPort(h, r, x => x.cout(c), q); };
  m.w8(0x3bdd, 0x0c); m.w8(0x3bdc, 0); lo(r, 0); h.charge(4); text(0x279b);
  m.w8(0x3bdc, 0); m.w8(0x3bdd, 0x0d); h.charge(5);
  for (let b = 0x31; b < 0x37; b++) {
    r.bp = b; r.ax = b; h.charge(1); callPort(h, r, x => x.cout(b), q);
    cout(0x29);
    m.w8(0x3bdc, 0x14); r.bx = 0x14; h.charge(2);
    r.ax = b; lo(r, b + 0x10); h.charge(3); callPort(h, r, x => x.cout(b + 0x10), q);
    cout(0x29);
    nl();
    r.bp = b + 1; r.cx = b + 1; h.charge(5);
  }
  m.w8(0x3bdd, 0x0d); m.w8(0x3bdc, 3); r.bx = 3; h.charge(5);
  const items = (from: number, to: number, c: number) => {
    for (let o = from; o < to;) {
      const d = di(), it = m.r8((o + d) & 0xffff);
      r.bp = o; r.di = d; lo(r, it); h.charge(4);
      if (it) {
        r.cx = o; m.w8(0x280e, o); h.charge(2);
        h.charge(1); getinf(h, r, it);
        m.w16(0x3bd4, 0x3cda); h.charge(1); callPort(h, r, x => x.ptext(), q);
        m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, c); r.bx = c; r.bp = m.r8(0x280e); h.charge(5 + 1);
      }
      o++; r.bp = o; r.cx = o; h.charge(5);
    }
  };
  items(0x40, 0x46, 3);
  m.w8(0x3bdd, 0x0d); m.w8(0x3bdc, 0x17); r.bx = 0x17; h.charge(4);
  items(0x46, 0x4c, 0x17);
  h.charge(1 + 1);                                           // jmp 0x6DEA; ret
}

/** 0x67EF (its `call` counted by the caller): the member's name, then sex, alignment, race and class as words */
function nameLine(h: Host, r: MlRegs) {
  const m = h.m, q = true;
  const d = () => m.r16(0x3bd6);
  m.w8(0x3bdc, m.r8(0x3bdc) + 1);
  r.ax = m.r16(0x3bd6); m.w16(0x3bd4, r.ax); h.charge(4);
  callPort(h, r, x => x.ptext(), q);
  m.w8(0x3bdc, 0x11); r.bx = 0x11; lo(r, 0x3a); h.charge(3); callPort(h, r, x => x.cout(0x3a), q);
  m.w8(0x3bdc, m.r8(0x3bdc) + 1); h.charge(1);
  // sex 0x10: 1 'M', 2 'F', else 'O'
  { const v = m.r8((0x10 + d()) & 0xffff); r.bp = 0x10; r.di = d(); h.charge(5);
    const c = v === 1 ? 0x4d : (h.charge(2), v === 2 ? 0x46 : 0x4f);
    lo(r, c); h.charge(1); callPort(h, r, x => x.cout(c), q); if (c !== 0x46) h.charge(1); }   // mov al, c; call cout (+ jmp 0x6836)
  m.w8(0x3bdc, m.r8(0x3bdc) + 1); h.charge(1);
  /** a word picked by the byte at `o` from `table` (values 1..n), else 0x2687; its compares counted as the listing's chain */
  const pick = (o: number, table: number[]) => {
    const v = m.r8((o + d()) & 0xffff); r.bp = o; r.di = d(); lo(r, v); h.charge(3);
    let i = table.findIndex((_, k) => v === k + 1);
    if (i < 0) { h.charge(2 * table.length); m.w16(0x3bd4, 0x2687); h.charge(1); }
    else { h.charge(2 * (i + 1)); m.w16(0x3bd4, table[i]); h.charge(2); }
    callPort(h, r, x => x.ptext(), q);
  };
  pick(0x12, [0x268c, 0x2691, 0x2696]);
  m.w8(0x3bdc, 0x1a); r.bx = 0x1a; h.charge(2);
  pick(0x13, [0x269b, 0x26a1, 0x26a5, 0x26ab, 0x26b1]);
  m.w8(0x3bdc, 0x20); r.bx = 0x20; h.charge(2);
  pick(0x14, [0x26b7, 0x26be, 0x26c6, 0x26cd, 0x26d4, 0x26dd]);
  const bl = m.r8(0x3bdc); r.bx = (r.bx & 0xff00) | bl; h.charge(3);
  if (bl === 0) { m.w8(0x3bdd, m.r8(0x3bdd) - 1); h.charge(1); }
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0); h.charge(1 + 4);   // call 0x6A21
  m.w8(0x3bdc, 0); r.bx = 0; h.charge(3);                    // mov bx, 0; mov [3BDC], bl; ret
}

/** `getinf` 0x46CB (its `call` counted by the caller): item AL's 0x18-byte record (DS:0x917A, from 0x56 on DS:0x9972) into DS:0x3CDA as a name line */
export function getinf(h: Host, r: MlRegs, al: number) {
  const m = h.m;
  h.charge(2);                                               // cmp al, 56h; jae
  let n: number, base: number;
  if (al < 0x56) { n = al; base = 0x917a; r.ax = 0x917a; h.charge(4); } else { n = (al - 0x55) & 0xff; base = 0x9972; h.charge(7); }
  const k = (n - 1) & 0xff;                                  // `dec bl; je` ends at 0: AL 0 would go round 255 times
  const rec = (base + 0x18 * k) & 0xffff;
  m.w16(0x3bd4, rec); h.charge(4 * k + 2);
  for (let bp = 0; bp < 0x0e; bp++) m.w8(0x3cda + bp, m.r8((rec + bp) & 0xffff));
  h.charge(1 + 8 * 0x0e);
  m.w8(0x3cda + 0x0e, 0); h.charge(2);
  for (let bp = 0x0e; bp < 0x19; bp++) m.w8(0x3cda + bp + 1, m.r8((rec + bp) & 0xffff));
  r.bx = 0; r.bp = 0x19; r.cx = 0x19; r.di = rec; lo(r, m.r8((rec + 0x18) & 0xffff)); h.charge(8 * 11 + 1);
}

/** a key at the sheet's wait 0x6E49 (`wait_`'s end has run; AL = the key) */
export function sheetKey(h: Host, r: MlRegs, al: number, ml: Ml): MlStop {
  const m = h.m;
  const able = () => { const d = m.r16(0x3bd6), c = m.r8((0x3f + d) & 0xffff) & 0xe1; r.bp = 0x3f; r.di = d; lo(r, c); h.charge(5); return c === 0; };
  const chain = [0x43, 0x44, 0x45, 0x47, 0x52, 0x53, 0x54, 0x55];
  const i = chain.indexOf(al);
  if (i >= 0) {
    h.charge(2 * (i + 1));
    if ((al === 0x43 || al === 0x55) && !able()) return sheetWait(h, r);
    h.charge(1);                                             // jmp the command
    return sheetCmd(h, r, al);
  }
  h.charge(2 * 8 + 2);                                       // past the commands; cmp 1Bh, jne
  if (al === 0x1b) return leave(h, r, ml);
  h.charge(2);                                               // cmp 51h; jne
  if (al === 0x51) { h.charge(1); quickr(h, r); return quickWait(h, r); }
  h.charge(2);                                               // cmp 31h; jae
  if (al < 0x31) { h.charge(1); return sheetWait(h, r); }    // jmp getviewo
  const d = (al - 0x31) & 0xff; lo(r, d); h.charge(5);       // stc; cmc; sbb; cmp; jb
  if (d >= m.r8(0x3bc0)) { h.charge(1); return sheetWait(h, r); }
  lo(r, d + 1); h.charge(3);                                 // clc; adc al, 1; jmp viewmo
  return viewmo(h, r, d + 1);
}
/** 0x6E9F: Esc leaves the sheet */
function leave(h: Host, r: MlRegs, ml: Ml): MlStop {
  callPort(h, r, x => x.pnames2());
  callPort(h, r, x => x.setgraph());
  return ml.wait1(h, r);
}
/** a key at the sheet's quick reference 0x6EB2 */
export function sheetQuickKey(h: Host, r: MlRegs, al: number, ml: Ml): MlStop {
  h.charge(2);                                               // cmp 1Bh; je
  if (al === 0x1b) return leave(h, r, ml);
  h.charge(2); if (al < 0x31) return quickWait(h, r);
  const d = (al - 0x31) & 0xff; lo(r, d); h.charge(6);       // stc; cmc; sbb; clc; cmp; jae
  if (d >= h.m.r8(0x3bc0)) return quickWait(h, r);
  lo(r, d + 1); h.charge(3);
  return viewmo(h, r, d + 1);
}

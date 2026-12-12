/**
 * The battle's command keys whose screens the game draws itself, as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, fifth piece; docs/mm1/remake-plan.md
 * "Run-time ports, P4 fifth piece"). Until now the battle driver (battle-driver.ts) handed these keys to the image at `getcharg`'s dispatch 0x980C (the last image
 * run of a battle).
 *
 * From 0x980C with AL = the key (`wait_` has run in the driver): the compare chain (`cmp al, 1`, the music word restore `call 0xA22C`, A / F / S / C / D), then
 * - P: `call protect` 0x48C0 (explore-keys.ts; its key wait 0x498E sits inside the call, return address 0x9904), then `jmp retfvqr`;
 * - Q: `doqr` 0xC198: `quickr` 0x6649 (mainloop.ts), the key wait 0xC19E: a member's digit -> `doview`, any other key -> `retfvqr`;
 * - 1..6 (a member): `doview` 0xC1B8: `viewch` 0x6A2D (sheet.ts), "of n" when the party is more than one, `escleft`, the key wait 0xC1F1: Q -> `doqr`, Esc -> `retfvqr`,
 *   a member's digit -> `doview`, anything else waits again;
 * - U: `useitem` 0xC5FD: the member's sheet (`viewch`), the item prompt (`clrtext4`, `escl`), the key wait 0xC651 (1..6 worn, A..F carried, Esc -> `retfvqr`), the
 *   three refusals (`clropt`, `stars` 0xCB6F, `delay` 0xC219, the prompt again), and the two ways on: an item that raises a member byte (the byte, `c773` 0xC773 the
 *   charge, `viewch` again, `jmp 0xCA6E` the cast's success tail) or an item that casts (DS:0x3987..0x3989, `retfvqr2` 0xC5E7, `escl`, `jmp 0xC95F` the cast's tail).
 * Where the code goes back into the round (`retfvqr` 0xC5E1, 0xC95F, 0xCA6E) the battle driver takes over (`BStop` 'back'; the cast's tail and success tail are the
 * driver's verified ports, spells.ts `ComCast`). Ctrl+A (key 1) is the round driver's (round.ts `getcharg`): it is rule code.
 *
 * Every block is the listing's (mm.lst) with its instruction count (`I(h, address, count)`), checked against the image run by `battle-sub.test.ts`.
 */
import type { Host } from './battle-driver.ts';
import { waitBegin, waitEnd, quickr, zeroRegs, type MlRegs, type MlStop } from './mainloop.ts';
import { viewch, getinf } from './sheet.ts';
import { protect, EK_WAITS } from './explore-keys.ts';
import { CS } from '../rules-mem.ts';
import { SOUND } from './sound.ts';
import type { Scr } from '../screen.ts';

/** the key waits of the sub-run (the return addresses of their `call wait_`); protect's sits inside `call protect` (return address 0x9904) */
export const BSUB_WAITS = { view: 0xc1f1, quick: 0xc19e, use: 0xc651, protect: EK_WAITS.protect } as const;
/** the return address of the battle's `call protect` */
export const PROTECT_RET = 0x9904;
/** where the sub-run goes back into the round: `retfvqr` 0xC5E1, the cast's tail 0xC95F, its success tail 0xCA6E */
export const BSUB_BACK = { retfvqr: 0xc5e1, useTail: 0xc95f, useDone: 0xca6e } as const;
export type BStop = Extract<MlStop, { t: 'wait' }> | { t: 'back'; at: number };

/** tests: a block hook (first instruction, count) and how often each branch ran */
export const bsubDbg: { on?: (a: number, n: number) => void; /** null control: instructions added at every wait */ extra?: number } = {};
export const bsubCover: Record<string, number> = {};
const hit = (k: string) => { bsubCover[k] = (bsubCover[k] ?? 0) + 1; };

function I(h: Host, a: number, n: number) { bsubDbg.on?.(a, n); h.charge(n); }
const AL = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
/** a screen port `call`ed at `a` */
function cp(h: Host, r: MlRegs, a: number, f: (x: Scr) => void) {
  I(h, a, 1);
  const x = h.scr(); f(x); h.charge(x.n);
  for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) if (x.out[k] !== undefined) r[k] = x.out[k]! & 0xffff;
  if (x.out.al !== undefined) AL(r, x.out.al);
}
/** `call wait_` at `at - 3`: the game stops to ask */
function ask(h: Host, r: MlRegs, at: number, ret?: number[]): BStop {
  I(h, at - 3, 1); waitBegin(h);
  if (bsubDbg.extra) h.charge(bsubDbg.extra);
  return ret ? { t: 'wait', at, regs: r, ret } : { t: 'wait', at, regs: r };
}
const back = (at: number): BStop => ({ t: 'back', at });
const D = (h: Host) => h.m.r16(0x3bd6);

/** the sub-run from `getcharg`'s 0x980C with AL = the (upper-cased) key the driver handed over: P, Q, U or a member's digit */
export function bsubStart(h: Host, key: number): BStop {
  const r = zeroRegs(); r.ax = key & 0xff;
  const al = key & 0xff;
  I(h, 0x980c, 2);                                           // cmp al, 1; je (key 1 is the round driver's)
  I(h, 0x9810, 1); musicRestore(h, r);                       // call 0xA22C
  I(h, 0x9813, 2); I(h, 0x9843, 2); I(h, 0x9859, 2); I(h, 0x986f, 2); I(h, 0x9873, 1); I(h, 0x98f6, 2); I(h, 0x98fd, 2);
  if (al === 0x50) { hit('protect'); I(h, 0x9901, 1); return protectRun(h, r); }
  I(h, 0x9907, 2);
  if (al === 0x51) { I(h, 0x990b, 1); return doqr(h, r); }
  I(h, 0x990e, 2);
  if (al === 0x55) { I(h, 0x9912, 1); return useitem(h, r); }
  I(h, 0x9915, 2); I(h, 0x9919, 2);
  const d = (al - 0x31) & 0xff;
  if (al < 0x31 || al >= 0x37 || d >= h.m.r8(0x3bc0)) throw new Error(`battle sub-run: key ${al.toString(16)} is not handed over`);
  AL(r, d); I(h, 0x991d, 6);                                 // stc; cmc; sbb; clc; cmp; jae
  r.bx = d + 1; AL(r, d + 1); I(h, 0x9928, 4);               // mov bl, al; inc bl; mov al, bl; jmp doview
  return doview(h, r, d + 1);
}

/** 0xA22C (its `call` counted by the caller): a music word left by Ctrl+A (DS:0x2E7E) goes back into the player's flag and mute bytes */
function musicRestore(h: Host, r: MlRegs) {
  const m = h.m;
  if (m.r8(0x2e7e) === 0) { I(h, 0xa22c, 2); I(h, 0xa241, 1); return; }
  hit('musicRestore');
  const cx = m.r16(0x2e7c); r.cx = cx;
  I(h, 0xa22c, 4);                                           // cmp, je, mov cx, mov cs:[1878], cx (the runtime's FLAG_RESTORE watch)
  if (!(cx & 255)) h.sink.stop();
  m.w8(CS + SOUND.FLAG, cx & 0xff); m.w8(CS + SOUND.MUTE, cx >> 8);
  m.w8(0x2e7e, 0); I(h, 0xa23c, 2);                          // mov [2E7E], 0; ret
}

/** `protect` 0x48C0 as the explore screen runs it, its key wait carrying the battle's return address */
const BML = {
  wait1: () => { throw new Error('battle protect: no wait1'); },
  inwait: () => { throw new Error('battle protect: no inwait'); },
  sharedWait: () => { throw new Error('battle protect: no shared wait'); },
  waitAt: (h: Host, r: MlRegs, at: number): MlStop => { h.charge(1); waitBegin(h); if (bsubDbg.extra) h.charge(bsubDbg.extra); return { t: 'wait', at, regs: r, ret: [PROTECT_RET] }; },
};
function protectRun(h: Host, r: MlRegs): BStop { return protect(h, r, BML) as BStop; }

/** `doqr` 0xC198 (reached by `jmp`) */
function doqr(h: Host, r: MlRegs): BStop {
  hit('doqr');
  I(h, 0xc198, 1); quickr(h, r);
  return ask(h, r, BSUB_WAITS.quick);
}
/** `doview` 0xC1B8 with AL = the member's number */
function doview(h: Host, r: MlRegs, n: number): BStop {
  const m = h.m;
  hit('doview');
  I(h, 0xc1b8, 1); viewch(h, r, n);
  const np = m.r8(0x3bc0); AL(r, np); I(h, 0xc1bb, 3);       // mov al, [3BC0]; cmp al, 1; je
  if (np !== 1) {
    hit('doviewOf');
    m.w8(0x3bdd, 0x15); m.w8(0x3bdc, 0x0c); m.w16(0x3bd4, 0x3748); r.bx = 0x0c; I(h, 0xc1c2, 5);
    cp(h, r, 0xc1d6, x => x.ptext());
    m.w8(0x3c14, m.r8(0x3bc0)); AL(r, m.r8(0x3bc0)); I(h, 0xc1d9, 2);
    cp(h, r, 0xc1df, x => x.pdec());
    m.w16(0x3bd4, 0x374e); I(h, 0xc1e2, 1);
    cp(h, r, 0xc1e8, x => x.ptext());
  } else hit('doviewOne');
  cp(h, r, 0xc1eb, x => x.escleft());
  return ask(h, r, BSUB_WAITS.view);
}

/** `useitem` 0xC5FD (reached by `jmp`): the acting member's number from the party table, the sheet, the prompt */
function useitem(h: Host, r: MlRegs): BStop {
  const m = h.m;
  hit('useitem');
  r.bx = 0; r.bp = 0; I(h, 0xc5fd, 2);
  let bx = 0, bp = 0, found = false;
  for (;;) {
    const a = m.r8(bx + 0x3ca8); AL(r, a); I(h, 0xc603, 3);
    if (a === m.r8(0x3bd6)) { const b = m.r8(bx + 0x3ca9); AL(r, b); I(h, 0xc60d, 3); if (b === m.r8(0x3bd7)) { found = true; break; } }
    bx = (bx + 2) & 0xff; bp = (bp + 1) & 0xff; r.bx = bx; r.bp = bp; r.cx = bp; I(h, 0xc617, 7);
    if (bp >= m.r8(0x3bc0)) break;
  }
  if (!found) { hit('useNotFound'); bp = 0; r.bp = 0; I(h, 0xc628, 1); }
  bp = (bp + 1) & 0xff; r.bp = bp; r.ax = bp; I(h, 0xc62b, 3);
  I(h, 0xc632, 1); viewch(h, r, bp);
  return usePrompt(h, r);
}
/** 0xC635: the item prompt and its key wait */
function usePrompt(h: Host, r: MlRegs): BStop {
  const m = h.m;
  cp(h, r, 0xc635, x => x.clrtext4());
  cp(h, r, 0xc638, x => x.escl());
  m.w8(0x3bdc, 7); m.w8(0x3bdd, 0x14); m.w16(0x3bd4, 0x393c); AL(r, 0x14); I(h, 0xc63b, 5);
  cp(h, r, 0xc64b, x => x.ptext());
  return ask(h, r, BSUB_WAITS.use);
}
/** a key at the item prompt 0xC651 */
function useKey(h: Host, r: MlRegs, al: number): BStop {
  const m = h.m;
  I(h, 0xc651, 2);
  if (al === 0x1b) { hit('useEsc'); I(h, 0xc655, 1); return back(BSUB_BACK.retfvqr); }
  I(h, 0xc658, 2);
  if (al < 0x31) { hit('useIgnored'); return ask(h, r, BSUB_WAITS.use); }
  I(h, 0xc65c, 2);
  if (al < 0x37) {
    hit('useWorn');
    m.w8(0x3c86, al - 0x31); m.w8(0x3939, 0x40); m.w8(0x393a, 0x46); AL(r, 0x46); I(h, 0xc67c, 8);
  } else {
    I(h, 0xc660, 2);
    if (al < 0x41) { hit('useIgnored'); return ask(h, r, BSUB_WAITS.use); }
    I(h, 0xc664, 2);
    if (al >= 0x47) { hit('useIgnored'); return ask(h, r, BSUB_WAITS.use); }
    hit('usePack');
    m.w8(0x3c86, al - 0x41); m.w8(0x3939, 0x46); m.w8(0x393a, 0x4c); AL(r, 0x4c); I(h, 0xc668, 9);
  }
  // 0xC68D: the k-th non-empty slot of the range
  let bp = m.r16(0x3939) & 0xff, bl = 0; r.bp = bp; r.bx = 0; I(h, 0xc68d, 3);
  let it = 0;
  for (;;) {
    const d = D(h); it = m.r8((bp + d) & 0xffff); r.di = d; AL(r, it); I(h, 0xc698, 4);
    if (it) {
      I(h, 0xc6b1, 2);
      if (bl === m.r8(0x3c86)) break;
      bl = (bl + 1) & 0xff; r.bx = (r.bx & 0xff00) | bl; I(h, 0xc6b7, 2);
    }
    bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, 0xc6a2, 5);
    if (bp >= m.r8(0x393a)) { hit('useEmpty'); I(h, 0xc6af, 1); return ask(h, r, BSUB_WAITS.use); }
  }
  // 0xC6BB: the item, its slot, its charge slot and charge
  m.w8(0x3c86, it); r.cx = bp; m.w8(0x3c87, bp);
  const cs = (bp + 0x0c) & 0xff; m.w8(0x3c89, cs); r.bp = cs; r.di = D(h);
  m.w8(0x3c88, m.r8((cs + D(h)) & 0xffff)); r.ax = cs; AL(r, it); I(h, 0xc6bb, 13);
  I(h, 0xc6de, 1); getinf(h, r, it);
  const sp = m.r8(0x3cec); AL(r, sp); I(h, 0xc6e1, 3);
  if (sp === 0) { hit('useNoMagic'); return useBad(h, r, 0xc6e8, 0x3957, false); }
  const v = m.r8(0x3cea); AL(r, v); I(h, 0xc704, 3);
  if (v !== 1) {
    const s = m.r8(0x3c87); AL(r, s); I(h, 0xc70b, 3);
    if (s >= 0x46) { hit('useNotWorn'); return useBad(h, r, 0xc712, 0x3978, true); }
  }
  const ch = m.r8(0x3c88); AL(r, ch); I(h, 0xc71d, 3);
  if (ch === 0) { hit('useNoCharge'); return useBad(h, r, 0xc724, 0x3968, true); }
  m.w8(0x393b, m.r8(0x393b) + 1); AL(r, sp); I(h, 0xc72f, 4);   // inc [393B]; mov al, [3CEC]; cmp al, 0FFh; je
  if (sp !== 0xff) {
    // a member byte raised by the item's value, the charge, the sheet again, then the cast's success tail
    hit('useStat');
    const t = r.ax & 0xff, d = D(h), val = (m.r8(0x3ced) + m.r8((t + d) & 0xffff)) & 0xff;
    m.w8((t + d) & 0xffff, val); r.bp = t; r.di = d; AL(r, val); I(h, 0xc73a, 8);
    I(h, 0xc750, 1); c773(h, r);
    const pos = m.r8(0x2686); AL(r, pos); I(h, 0xc753, 1);
    I(h, 0xc756, 1); viewch(h, r, pos);
    I(h, 0xc759, 1);
    return back(BSUB_BACK.useDone);
  }
  // the item casts its spell: the spell index, no spell point or gem cost, the battle screen back, then the cast's tail
  hit('useSpell');
  m.w8(0x3987, m.r8(0x3ced)); m.w8(0x3988, 0); m.w8(0x3989, 0); AL(r, 0); I(h, 0xc75c, 5);
  I(h, 0xc76a, 1); retfvqr2(h, r);
  cp(h, r, 0xc76d, x => x.escl());
  I(h, 0xc770, 1);
  return back(BSUB_BACK.useTail);
}
/** a refusal: `call clropt` at `a`, the message, (`jmp 0xC6F1`), its place, `stars`, `delay`, the prompt again */
function useBad(h: Host, r: MlRegs, a: number, msg: number, jmp: boolean): BStop {
  const m = h.m;
  cp(h, r, a, x => x.clropt());
  m.w16(0x3bd4, msg); I(h, a + 3, 1);
  if (jmp) I(h, a + 9, 1);
  m.w8(0x3bdd, 0x15); m.w8(0x3bdc, 8); AL(r, 8); I(h, 0xc6f1, 4);
  I(h, 0xc6fb, 1); stars(h, r);
  cp(h, r, 0xc6fe, x => x.delay(r.ax, r.bx, r.bp));
  I(h, 0xc701, 1);
  return usePrompt(h, r);
}
/** `stars` 0xCB6F (its `call` counted by the caller): the message four columns right, stars either side, sound 2 */
function stars(h: Host, r: MlRegs) {
  const m = h.m;
  const c = m.r8(0x3bdc); m.w8(0x3bb8, c); const c4 = (c + 4) & 0xff; m.w8(0x3bdc, c4); AL(r, c4); I(h, 0xcb6f, 5);
  cp(h, r, 0xcb7b, x => x.ptext());
  m.w8(0x3bdc, m.r8(0x3bdc) + 1); I(h, 0xcb7e, 1);
  I(h, 0xcb82, 1); star(h, r);
  AL(r, m.r8(0x3bb8)); m.w8(0x3bdc, m.r8(0x3bb8)); I(h, 0xcb85, 2);
  I(h, 0xcb8b, 1); star(h, r);
  AL(r, 2); I(h, 0xcb8e, 2); h.sink.noises(m, 2);
  I(h, 0xcb93, 1);
}
/** 0xCB94: the stars string at the cursor */
function star(h: Host, r: MlRegs) { h.m.w16(0x3bd4, 0x39de); I(h, 0xcb94, 1); cp(h, r, 0xcb9a, x => x.ptext()); I(h, 0xcb9d, 1); }
/** 0xC773 (its `call` counted): an item's charge down by one; a spent item in the pack becomes 0xFF with no charge */
function c773(h: Host, r: MlRegs) {
  const m = h.m;
  const f = m.r8(0x393b); AL(r, f); I(h, 0xc773, 3);
  if (f === 0) { I(h, 0xc77a, 1); return; }
  const bp = m.r8(0x3c89); let bl = m.r8(0x3c88); r.bp = bp; r.bx = bl; I(h, 0xc77b, 6);
  if (bl !== 0) {
    bl = (bl - 1) & 0xff; m.w8((bp + D(h)) & 0xffff, bl); r.bx = bl; r.di = D(h); AL(r, bl); I(h, 0xc78d, 6);
    if (bl !== 0) { hit('chargeLeft'); I(h, 0xc79b, 1); return; }
  }
  const s = m.r8(0x3c87); AL(r, s); I(h, 0xc79c, 3);
  if (s < 0x46) { hit('spentWorn'); I(h, 0xc7c3, 1); return; }
  hit('spentPack');
  m.w8((s + D(h)) & 0xffff, 0xff); m.w8((m.r8(0x3c89) + D(h)) & 0xffff, 0); r.bp = m.r8(0x3c89); r.di = D(h); AL(r, 0); I(h, 0xc7a3, 10);
  I(h, 0xc7c3, 1);
}
/** `retfvqr2` 0xC5E7 (its `call` counted): the battle screen redrawn */
function retfvqr2(h: Host, r: MlRegs) {
  cp(h, r, 0xc5e7, x => x.home()); cp(h, r, 0xc5ea, x => x.pdatal()); cp(h, r, 0xc5ed, x => x.pround()); cp(h, r, 0xc5f0, x => x.pmonst());
  cp(h, r, 0xc5f3, x => x.pinit()); cp(h, r, 0xc5f6, x => x.pcharn()); cp(h, r, 0xc5f9, x => x.pnums());
  I(h, 0xc5fc, 1);
}

/** the key at a sub-run wait: `wait_`'s end, then the code after it */
export function bsubKey(h: Host, at: number, r: MlRegs, key: number, polls: number, onKey?: () => void): BStop {
  const al = waitEnd(h, key, polls, onKey);
  r.ax = al; r.bp = 0;
  const m = h.m, np = m.r8(0x3bc0);
  if (at === BSUB_WAITS.protect) {
    I(h, 0x498e, 2);                                         // cmp al, 1Bh; jne 0x498B
    if (al !== 0x1b) return BML.waitAt(h, r, at) as BStop;
    hit('protectEsc');
    I(h, 0x4992, 1); I(h, PROTECT_RET, 1);                    // ret; jmp retfvqr
    return back(BSUB_BACK.retfvqr);
  }
  if (at === BSUB_WAITS.quick) {
    I(h, 0xc19e, 2);
    if (al < 0x31) { hit('quickLeave'); I(h, 0xc195, 1); return back(BSUB_BACK.retfvqr); }
    I(h, 0xc1a2, 2);
    if (al >= 0x37) { hit('quickLeave'); I(h, 0xc195, 1); return back(BSUB_BACK.retfvqr); }
    const d = (al - 0x31) & 0xff; AL(r, d); I(h, 0xc1a6, 5);    // stc; cmc; sbb; cmp; jae
    if (d >= np) { hit('quickLeave'); I(h, 0xc195, 1); return back(BSUB_BACK.retfvqr); }
    hit('quickView');
    r.bx = d + 1; AL(r, d + 1); I(h, 0xc1b0, 4);              // mov bl, al; mov bh, 0; inc bl; mov al, bl (falls into doview)
    return doview(h, r, d + 1);
  }
  if (at === BSUB_WAITS.view) {
    I(h, 0xc1f1, 2);
    if (al === 0x51) { hit('viewQuick'); return doqr(h, r); }
    I(h, 0xc1f5, 2);
    if (al === 0x1b) { hit('viewEsc'); I(h, 0xc1f9, 1); return back(BSUB_BACK.retfvqr); }
    I(h, 0xc1fc, 2);
    if (al < 0x31) { hit('viewIgnored'); return ask(h, r, BSUB_WAITS.view); }
    I(h, 0xc200, 2);
    if (al >= 0x37) { hit('viewIgnored'); return ask(h, r, BSUB_WAITS.view); }
    const d = (al - 0x31) & 0xff; AL(r, d); I(h, 0xc204, 6);    // stc; cmc; sbb; clc; cmp; jae
    if (d >= np) { hit('viewIgnored'); return ask(h, r, BSUB_WAITS.view); }
    hit('viewOther');
    r.bx = d + 1; AL(r, d + 1); I(h, 0xc20f, 5);              // mov bl, al; mov bh, 0; inc bl; mov al, bl; jmp doview
    return doview(h, r, d + 1);
  }
  if (at === BSUB_WAITS.use) return useKey(h, r, al);
  throw new Error(`battle sub-run: no wait at ${at.toString(16)}`);
}

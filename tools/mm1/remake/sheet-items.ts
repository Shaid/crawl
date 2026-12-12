/**
 * The character sheet's item commands as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, fourth piece; docs/mm1/remake-plan.md "Run-time ports, P4").
 *
 * From the sheet's key wait 0x6E49 (sheet.ts): D `discard` 0x7428, G `gather` 0x74BC (gems 0x756E, gold `gatgold` 0x7636, food; `maxf` 0x7558), S `share` 0x7763
 * (gems 0x781F, gold `shrgold` 0x790C, food; `divide` 0x8386), E `equip` 0x7A67 (`doneequ` 0x7DBD: `resetres` 0x73C2, `resetsts` 0x72DD, `resetac` 0x732A),
 * R `remove` 0x7E7B, T `trade` 0x8027 (the member pick 0x82B2 / `withwhop22` 0x82C8, `namestxt` 0x83F0, the typed amount 0x8472 and its value 0x84FC), U `use`
 * 0x8619 (the charge 0x8747, the stat item's success tail 0x8A37 with `resallac` 0x73DF), C `qcast` 0x8794 (level, number, the cost / gem / flag gates, the target,
 * the payment), and their shared ends: `backview` 0x74B6 (`viewmo` again), `getviewo` 0x6E46, `ddal` 0x899C, `esctext` 0x832B, `pall` 0x833F.
 * What stays the image's (X1): a cast's spell handler, from its `call di` 0x8A35 (with the registers the port left; the handler, the success tail 0x8A37 and
 * `backview` run there).
 *
 * Every block is the listing's (mm.lst) with its instruction count (`I(h, address, count)`: the address is the block's first instruction), checked against
 * the image run by `mainloop.test.ts`. A key wait inside a subroutine (the member pick, the typed amount) carries its caller's return address (`MlStop.ret`).
 * The leaves the image path stubs are called as it stubs them: `delayt` / `dl1` (the call and the delay's frame and time only), `noises` (the clip sink).
 */
import type { Host } from './battle-driver.ts';
import { waitBegin, type MlRegs, type MlStop } from './mainloop.ts';
import { viewmo, sheetWait, getinf, btmview } from './sheet.ts';
import type { Scr } from '../screen.ts';
import { spellCall } from './cast.ts';

/** tests: a block hook (first instruction, count) for tracing; how often each branch ran */
export const itemDbg: { on?: (a: number, n: number) => void } = {};
export const itemCover: Record<string, number> = {};
const hit = (k: string) => { itemCover[k] = (itemCover[k] ?? 0) + 1; };

/** `n` instructions from `a` (the listing's) */
function I(h: Host, a: number, n: number) { itemDbg.on?.(a, n); h.charge(n); }
const AL = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
const BL = (r: MlRegs, v: number) => { r.bx = (r.bx & 0xff00) | (v & 0xff); };
/** a screen port `call`ed at `a` */
function cp(h: Host, r: MlRegs, a: number, f: (x: Scr) => void, quiet = false) {
  I(h, a, 1);
  const x = h.scr(quiet); f(x); h.charge(x.n);
  for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) if (x.out[k] !== undefined) r[k] = x.out[k]! & 0xffff;
  if (x.out.al !== undefined) AL(r, x.out.al);
}
const D = (h: Host) => h.m.r16(0x3bd6);
/** `call wait_` at `a - 3`: the game stops to ask (`ret` = the return addresses of the subroutines it sits in) */
function ask(h: Host, r: MlRegs, at: number, ret?: number[]): MlStop {
  I(h, at - 3, 1); waitBegin(h);
  return ret ? { t: 'wait', at, regs: r, ret } : { t: 'wait', at, regs: r };
}

/** the key waits of this module (the return addresses of their `call wait_`) */
export const ITEM_WAITS = {
  discard: 0x7460, gather: 0x74db, share: 0x7782, equip: 0x7a9f, remove: 0x7eb3, whom: 0x82e4, trade: 0x806b, tradeItem: 0x80d0, num: 0x84a9, numEnd: 0x84e9,
  use: 0x863a, castLevel: 0x87e0, castNumber: 0x881e, castGo: 0x89e3,
} as const;
const WAITS = new Set<number>(Object.values(ITEM_WAITS));
/** a cast's spell handler: the image from its `call di` */
export const CAST_HANDLER = 0x8a35;

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// shared ends

/** `backview` 0x74B6: `mov al, [2686]; jmp viewmo` */
export function backview(h: Host, r: MlRegs): MlStop {
  const al = h.m.r8(0x2686);
  AL(r, al); I(h, 0x74b6, 2);
  return viewmo(h, r, al);
}
/** a `jmp getviewo` (the sheet's key wait 0x6E46 again) at `a` */
function getviewo(h: Host, r: MlRegs, a: number): MlStop { I(h, a, 1); return sheetWait(h, r); }
/** `esctext` 0x832B (its `call` at `a`) */
export function esctext(h: Host, r: MlRegs, a: number) {
  I(h, a, 1);
  const m = h.m;
  m.w8(0x3bdd, 0x18); m.w8(0x3bdc, 0); m.w16(0x3bd4, 0x2b05); AL(r, 0); I(h, 0x832b, 5);
  cp(h, r, 0x833b, x => x.ptext());
  I(h, 0x833e, 1);
}
/** `pall` 0x833F (its `call` at `a`) */
function pall(h: Host, r: MlRegs, a: number) {
  I(h, a, 1);
  const m = h.m;
  m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 0x14); m.w16(0x3bd4, 0x2b16); AL(r, 0x14); I(h, 0x833f, 5);
  cp(h, r, 0x834f, x => x.ptext());
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0x14); m.w16(0x3bd4, 0x2b1e); AL(r, 0x14); I(h, 0x8352, 4);
  cp(h, r, 0x8361, x => x.ptext());
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0x14); m.w16(0x3bd4, 0x2b26); AL(r, 0x14); I(h, 0x8364, 4);
  cp(h, r, 0x8373, x => x.ptext());
  I(h, 0x8376, 1);
}
/** `call delayt` 0x8377 at `a` (a stubbed leaf in the engine's runs: the call, then 3 x DS:0x2A8A `machdelay` units) */
function delayt(h: Host, a: number) { I(h, a, 1); h.delayLeaf((3 * h.m.r16(0x2a8a)) & 0xffff, 'delayt'); }
/** `call dl1` 0x837A at `a` with BL (a stubbed leaf: BL x DS:0x2A8A units) */
function dl1(h: Host, r: MlRegs, a: number) { I(h, a, 1); h.delayLeaf(((r.bx & 0xff) * h.m.r16(0x2a8a)) & 0xffff, 'dl1'); }
/** `mov al, n; call noises` at `a` */
function noises(h: Host, r: MlRegs, a: number, al: number) { AL(r, al); I(h, a, 2); h.sink.noises(h.m, al); }
/** `ddal` 0x899C: the message (DS:0x3BD4 at the cursor), sound 2, the delay, `backview` */
export function ddal(h: Host, r: MlRegs): MlStop {
  hit('ddal');
  cp(h, r, 0x899c, x => x.ptext());
  noises(h, r, 0x899f, 2);
  delayt(h, 0x89a4);
  I(h, 0x89a7, 1);
  return backview(h, r);
}
/** `call clrtext4` at `a`, then the message at (col, row) and `ddal` (the movs counted from `b` to `e`, then the jmp) */
function fail(h: Host, r: MlRegs, a: number, msg: number, col: number, row: number, b: number, n: number): MlStop {
  cp(h, r, a, x => x.clrtext4());
  const m = h.m; m.w16(0x3bd4, msg); m.w8(0x3bdc, col); m.w8(0x3bdd, row); AL(r, col); I(h, b, n);
  return ddal(h, r);
}

/** the slot whose item is the `k`-th non-empty one in [from, to): the loop the commands share (`mov bp, from; mov bx, 0` counted by the caller).
 *  `loop` = the `mov di` of the scan, `next` = its `inc bp`, `hitAt` = its `cmp bl, [3C86]`; returns the slot, or -1 when the scan ran out
 *  (the `jmp` after it counted by the caller). The slot loops' shapes: mov di / mov al / or / jne (4); inc bp / and / mov cx / cmp / jb (5); cmp / je (2); inc / jmp (2). */
function pick(h: Host, r: MlRegs, from: number, to: number, k: number, loop: number, next: number, hitAt: number): number {
  const m = h.m;
  let bp = from, bl = 0;
  for (;;) {
    const d = D(h), it = m.r8((bp + d) & 0xffff);
    r.di = d; AL(r, it); I(h, loop, 4);
    if (it) {
      I(h, hitAt, 2);
      if (bl === k) { r.bp = bp; BL(r, bl); return bp; }
      bl = (bl + 1) & 0xff; BL(r, bl); I(h, hitAt + 6, 2);
    }
    bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, next, 5);
    if (bp >= to) return -1;
  }
}
/** the first empty slot from `from` to `to` (mov di / mov al / or / je (4); inc bp / and / mov cx / cmp / jb (5)); -1 when full (the `jmp` counted by the caller) */
function empty(h: Host, r: MlRegs, from: number, to: number, loop: number, di: () => number): number {
  const m = h.m;
  for (let bp = from; ;) {
    const d = di(), it = m.r8((bp + d) & 0xffff);
    r.di = d; AL(r, it); r.bp = bp; I(h, loop, 4);
    if (!it) return bp;
    bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, loop + 10, 5);
    if (bp >= to) return -1;
  }
}
/** the letter / digit range test after a key (cmp lo / jb, cmp hi / jae at `a`); false = wait again */
function inRange(h: Host, a: number, al: number, lo: number, hi: number): boolean {
  I(h, a, 2); if (al < lo) return false;
  I(h, a + 4, 2); return al < hi;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// the commands' entries (the sheet's `jmp` counted by sheet.ts)

/** the sheet command `al` (C D E G R S T U) from its entry */
export function sheetCmd(h: Host, r: MlRegs, al: number): MlStop {
  switch (al) {
    case 0x43: return qcast(h, r);
    case 0x44: return discard(h, r);
    case 0x45: return equip(h, r);
    case 0x47: return gather(h, r);
    case 0x52: return remove(h, r);
    case 0x53: return share(h, r);
    case 0x54: return trade(h, r);
    default: return use(h, r);
  }
}

/** `discard` 0x7428 */
function discard(h: Host, r: MlRegs): MlStop {
  hit('discard');
  r.bp = 0x46; I(h, 0x7428, 1);
  if (empty2(h, r, 0x46, 0x4c, 0x742b) < 0) return getviewo(h, r, 0x7441);
  cp(h, r, 0x7444, x => x.clrtext4());
  const m = h.m;
  m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 0); m.w16(0x3bd4, 0x2922); AL(r, 0); I(h, 0x7447, 5);
  cp(h, r, 0x7457, x => x.ptext());
  esctext(h, r, 0x745a);
  return ask(h, r, 0x7460);
}
/** the first item from `from` (the commands' "anything to act on" scan: mov di / mov al / or / jne (4); inc bp / and / mov cx / cmp / jb (5)); -1 = none */
function empty2(h: Host, r: MlRegs, from: number, to: number, loop: number): number {
  const m = h.m;
  for (let bp = from; ;) {
    const d = D(h), it = m.r8((bp + d) & 0xffff);
    r.di = d; AL(r, it); r.bp = bp; I(h, loop, 4);
    if (it) return bp;
    bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, loop + 10, 5);
    if (bp >= to) return -1;
  }
}
function discardKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x7460, 2); if (al === 0x1b) return backview(h, r);
  if (!inRange(h, 0x7464, al, 0x41, 0x47)) return ask(h, r, 0x7460);
  const k = (al - 0x41) & 0xff; AL(r, k); m.w8(0x3c86, k); I(h, 0x746c, 4);
  r.bp = 0x46; r.bx = 0; I(h, 0x7473, 2);
  const bp = pick(h, r, 0x46, 0x4c, k, 0x7479, 0x7483, 0x7491);
  if (bp < 0) { I(h, 0x748f, 1); return ask(h, r, 0x7460); }
  hit('discarded');
  const d = D(h), bp2 = (bp + 0x0c) & 0xff;
  m.w8((bp + d) & 0xffff, 0); m.w8((bp2 + d) & 0xffff, 0);
  r.ax = 0; r.bp = bp2; r.di = d; I(h, 0x749b, 11);
  return backview(h, r);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// gather and share

/** `gather` 0x74BC */
function gather(h: Host, r: MlRegs): MlStop {
  hit('gather');
  const m = h.m;
  cp(h, r, 0x74bc, x => x.clrtext4());
  m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 7); m.w16(0x3bd4, 0x2b2e); AL(r, 7); I(h, 0x74bf, 5);
  cp(h, r, 0x74cf, x => x.ptext());
  pall(h, r, 0x74d2);
  esctext(h, r, 0x74d5);
  return ask(h, r, 0x74db);
}
function gatherKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m, n = m.r8(0x3bc0);
  I(h, 0x74db, 2); if (al === 0x1b) { I(h, 0x74df, 1); return backview(h, r); }
  I(h, 0x74e1, 2); if (al === 0x31) { I(h, 0x74e5, 1); return gatherGems(h, r); }
  I(h, 0x74e8, 2); if (al === 0x32) { I(h, 0x74ec, 1); gatgold(h, r); I(h, 0x74ef, 1); return backview(h, r); }
  I(h, 0x74f1, 2); if (al !== 0x33) return ask(h, r, 0x74db);
  hit('gatherFood');
  m.w16(0x290a, 0x3ca8); m.w16(0x290e, 0x3ca8); m.w8(0x3c86, 0); r.ax = 0x3c00; r.bx = 0; r.bp = 0x3e; I(h, 0x74f5, 7);
  let bl = 0;
  for (;;) {
    const p = m.r16(0x290a), si = m.r16(p), s = m.r8((0x3e + si) & 0xffff) + m.r8(0x3c86);
    m.w8(0x3c86, s & 0xff); r.di = p; r.si = si; AL(r, s); I(h, 0x7509, 7);
    if (s > 0xff) return maxf(h, r);
    I(h, 0x751b, 2); if ((s & 0xff) >= 0x29) return maxf(h, r);
    m.w16(0x290a, (p + 2) & 0xffff); bl++; BL(r, bl); I(h, 0x751f, 5);
    if (bl >= n) break;
  }
  AL(r, 0); r.bx = 0; bl = 0; I(h, 0x752f, 2);
  for (;;) {
    const p = m.r16(0x290e), si = m.r16(p);
    m.w8((0x3e + si) & 0xffff, 0); m.w16(0x290e, (p + 2) & 0xffff); bl++; BL(r, bl); r.di = p; r.si = si; I(h, 0x7534, 8);
    if (bl >= n) break;
  }
  const t = m.r8(0x3c86), d = D(h); AL(r, t); r.di = d; m.w8((0x3e + d) & 0xffff, t); I(h, 0x754c, 4);
  return backview(h, r);
}
/** `maxf` 0x7558: the party's food would pass 40 */
function maxf(h: Host, r: MlRegs): MlStop {
  hit('maxf');
  cp(h, r, 0x7558, x => x.clrtext4());
  const m = h.m; m.w8(0x3bdd, 0x15); m.w8(0x3bdc, 0x0b); m.w16(0x3bd4, 0x293f); AL(r, 0x0b); I(h, 0x755b, 6);
  return ddal(h, r);
}
/** 0x756E: the gems (a word at +0x31) */
function gatherGems(h: Host, r: MlRegs): MlStop {
  hit('gatherGems');
  const m = h.m, n = m.r8(0x3bc0);
  m.w8(0x3c86, 0); m.w8(0x3c87, 0); for (const a of [0x2920, 0x291e, 0x291c, 0x291a]) m.w16(a, 0x3ca8);
  r.bx = 0; r.ax = 0x3ca8; r.bp = 0x31; I(h, 0x756e, 9);
  let bl = 0;
  for (;;) {
    const p = m.r16(0x2920), si = m.r16(p), s = m.r8((0x31 + si) & 0xffff) + m.r8(0x3c86);
    m.w8(0x3c86, s & 0xff); r.di = p; r.si = si; AL(r, s); I(h, 0x758b, 7);
    if (s > 0xff) { m.w8(0x3c87, m.r8(0x3c87) + 1); I(h, 0x759d, 1); }
    m.w16(0x2920, (p + 2) & 0xffff); bl++; BL(r, bl); I(h, 0x75a1, 5);
    if (bl >= n) break;
  }
  r.bp = 0x32; r.bx = 0; bl = 0; I(h, 0x75b1, 3);
  let full = false;
  for (;;) {
    const p = m.r16(0x291e), si = m.r16(p), s = m.r8((0x32 + si) & 0xffff) + m.r8(0x3c87);
    m.w8(0x3c87, s & 0xff); r.di = p; r.si = si; AL(r, s); I(h, 0x75b9, 7);
    if (s > 0xff) { full = true; break; }
    m.w16(0x291e, (p + 2) & 0xffff); bl++; BL(r, bl); I(h, 0x75cb, 5);
    if (bl >= n) break;
  }
  if (full) { m.w8(0x3c87, 0xff); AL(r, 0xff); I(h, 0x75de, 2); } else I(h, 0x75db, 1);
  AL(r, 0); r.bx = 0; r.bp = 0x31; bl = 0; I(h, 0x75e3, 3);
  for (;;) {
    const p1 = m.r16(0x291c), s1 = m.r16(p1); m.w8((0x31 + s1) & 0xffff, 0);
    const p2 = m.r16(0x291a), s2 = m.r16(p2); m.w8((0x32 + s2) & 0xffff, 0);
    m.w16(0x291c, (p1 + 2) & 0xffff); m.w16(0x291a, (p2 + 2) & 0xffff); bl++; BL(r, bl); r.di = p2; r.si = s2; I(h, 0x75eb, 17);
    if (bl >= n) break;
  }
  const d = D(h); m.w8((0x31 + d) & 0xffff, m.r8(0x3c86)); m.w8((0x32 + d) & 0xffff, m.r8(0x3c87));
  AL(r, m.r8(0x3c87)); r.bp = 0x32; r.di = d; I(h, 0x761d, 9);
  return backview(h, r);
}
/** `gatgold` 0x7636 (its `call` counted by the caller): the gold (three bytes at +0x39) */
export function gatgold(h: Host, r: MlRegs) {
  hit('gatherGold');
  const m = h.m, n = m.r8(0x3bc0);
  m.w8(0x3c86, 0); m.w8(0x3c87, 0); m.w8(0x3c88, 0);
  for (const a of [0x2918, 0x2916, 0x2914, 0x290c, 0x2910, 0x2912]) m.w16(a, 0x3ca8);
  r.bx = 0; r.ax = 0x3ca8; r.bp = 0x39; I(h, 0x7636, 12);
  let bl = 0;
  for (;;) {
    const p = m.r16(0x2918), si = m.r16(p), s = m.r8((0x39 + si) & 0xffff) + m.r8(0x3c86);
    m.w8(0x3c86, s & 0xff); r.di = p; r.si = si; AL(r, s); I(h, 0x765d, 7);
    if (s > 0xff) {
      const v = (m.r8(0x3c87) + 1) & 0xff; m.w8(0x3c87, v); AL(r, v); I(h, 0x766f, 4);
      if (v === 0) { m.w8(0x3c88, m.r8(0x3c88) + 1); I(h, 0x767a, 1); }
    }
    m.w16(0x2918, (p + 2) & 0xffff); bl++; BL(r, bl); I(h, 0x767e, 5);
    if (bl >= n) break;
  }
  r.bx = 0; r.bp = 0x3a; bl = 0; I(h, 0x768e, 3);
  for (;;) {
    const p = m.r16(0x2916), si = m.r16(p), s = m.r8((0x3a + si) & 0xffff) + m.r8(0x3c87);
    m.w8(0x3c87, s & 0xff); r.di = p; r.si = si; AL(r, s); I(h, 0x7696, 7);
    if (s > 0xff) { m.w8(0x3c88, m.r8(0x3c88) + 1); I(h, 0x76a8, 1); }
    m.w16(0x2916, (p + 2) & 0xffff); bl++; BL(r, bl); I(h, 0x76ac, 5);
    if (bl >= n) break;
  }
  r.bx = 0; r.bp = 0x3b; bl = 0; I(h, 0x76bc, 3);
  let full = false;
  for (;;) {
    const p = m.r16(0x2914), si = m.r16(p), s = m.r8((0x3b + si) & 0xffff) + m.r8(0x3c88);
    m.w8(0x3c88, s & 0xff); r.di = p; r.si = si; AL(r, s); I(h, 0x76c4, 7);
    if (s > 0xff) { full = true; break; }
    m.w16(0x2914, (p + 2) & 0xffff); bl++; BL(r, bl); I(h, 0x76d6, 5);
    if (bl >= n) break;
  }
  if (full) { m.w8(0x3c88, 0xff); AL(r, 0xff); I(h, 0x76e9, 2); } else I(h, 0x76e6, 1);
  AL(r, 0); r.bx = 0; r.bp = 0x39; bl = 0; I(h, 0x76ee, 3);
  for (;;) {
    let si = 0, p = 0;
    for (const [a, o] of [[0x290c, 0x39], [0x2910, 0x3a], [0x2912, 0x3b]]) { p = m.r16(a); si = m.r16(p); m.w8((o + si) & 0xffff, 0); }
    for (const a of [0x290c, 0x2910, 0x2912]) m.w16(a, (m.r16(a) + 2) & 0xffff);
    bl++; BL(r, bl); r.di = p; r.si = si; I(h, 0x76f6, 26);
    if (bl >= n) break;
  }
  const d = D(h);
  m.w8((0x39 + d) & 0xffff, m.r8(0x3c86)); m.w8((0x3a + d) & 0xffff, m.r8(0x3c87)); m.w8((0x3b + d) & 0xffff, m.r8(0x3c88));
  AL(r, m.r8(0x3c88)); r.bp = 0x3b; r.di = d; I(h, 0x7742, 13);
}

/** `share` 0x7763 */
function share(h: Host, r: MlRegs): MlStop {
  hit('share');
  const m = h.m;
  cp(h, r, 0x7763, x => x.clrtext4());
  m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 8); m.w16(0x3bd4, 0x2953); AL(r, 8); I(h, 0x7766, 5);
  cp(h, r, 0x7776, x => x.ptext());
  pall(h, r, 0x7779);
  esctext(h, r, 0x777c);
  return ask(h, r, 0x7782);
}
/** `divide` 0x8386 (its `call` at `a`): DS:0x3C86..0x3C89 / DS:0x3C8C (word); the quotient in 0x3C86.., the remainder in 0x3C8A / 0x3C8B */
function divide(h: Host, r: MlRegs, a: number) {
  I(h, a, 1);
  const m = h.m;
  m.w8(0x3c8a, 0); m.w8(0x3c8b, 0); AL(r, 0); I(h, 0x8386, 5);
  const dv = m.r8(0x3c8c) | (m.r8(0x3c8d) << 8);
  for (let bp = 0x20; bp > 0;) {
    // shl [3C86]; rcl [3C87] .. [3C8B]: the 48 bits one to the left (the top bit falls out)
    let c = 0;
    for (let i = 0; i < 6; i++) { const v = m.r8(0x3c86 + i); m.w8(0x3c86 + i, ((v << 1) | c) & 0xff); c = v >> 7; }
    const rem = m.r8(0x3c8a) | (m.r8(0x3c8b) << 8), lo = (m.r8(0x3c8a) - m.r8(0x3c8c)) & 0xff, b0 = m.r8(0x3c8a) < m.r8(0x3c8c) ? 1 : 0;
    const hi = (m.r8(0x3c8b) - m.r8(0x3c8d) - b0) & 0xff;
    r.bx = lo; AL(r, hi); I(h, 0x8392, 15);
    if (rem >= dv) { m.w8(0x3c8a, lo); m.w8(0x3c8b, hi); m.w8(0x3c86, m.r8(0x3c86) + 1); I(h, 0x83c0, 3); }
    bp--; r.bp = bp; I(h, 0x83cb, 4);
  }
  I(h, 0x83d4, 2);
}
function shareKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m, n = m.r8(0x3bc0);
  I(h, 0x7782, 2); if (al === 0x1b) { I(h, 0x7786, 1); return backview(h, r); }
  I(h, 0x7789, 2); if (al === 0x31) { I(h, 0x778d, 1); return shareGems(h, r); }
  I(h, 0x7790, 2); if (al === 0x32) { I(h, 0x7794, 1); return shrgold(h, r); }
  I(h, 0x7797, 2); if (al !== 0x33) return ask(h, r, 0x7782);
  hit('shareFood');
  m.w16(0x2908, 0x3ca8); for (let i = 0; i < 4; i++) m.w8(0x3c86 + i, 0);
  r.bx = 0; r.ax = 0x3c00; r.bp = 0x3e; I(h, 0x779b, 9);
  let bl = 0;
  for (;;) {
    const p = m.r16(0x2908), si = m.r16(p), s = m.r8((0x3e + si) & 0xffff) + m.r8(0x3c86);
    m.w8(0x3c86, s & 0xff); r.di = p; r.si = si; AL(r, s); I(h, 0x77b5, 7);
    if (s > 0xff) { m.w8(0x3c87, m.r8(0x3c87) + 1); I(h, 0x77c7, 1); }
    bl++; BL(r, bl); m.w16(0x2908, (p + 2) & 0xffff); I(h, 0x77cb, 5);
    if (bl >= n) break;
  }
  m.w8(0x3c8c, n); m.w8(0x3c8d, 0); AL(r, 0); I(h, 0x77db, 4);
  divide(h, r, 0x77e6);
  const q = m.r8(0x3c86);
  m.w16(0x2906, 0x3ca8); r.bx = 0; r.ax = 0x3c00 | q; r.bp = 0x3e; bl = 0; I(h, 0x77e9, 5);
  for (;;) {
    const p = m.r16(0x2906), si = m.r16(p);
    m.w8((0x3e + si) & 0xffff, q); m.w16(0x2906, (p + 2) & 0xffff); bl++; BL(r, bl); r.di = p; r.si = si; I(h, 0x77f8, 8);
    if (bl >= n) break;
  }
  const d = D(h), s = m.r8(0x3c8a) + m.r8((0x3e + d) & 0xffff);
  m.w8((0x3e + d) & 0xffff, s & 0xff); AL(r, s); r.di = d; I(h, 0x7810, 6);
  return backview(h, r);
}
/** 0x781F: the gems shared */
function shareGems(h: Host, r: MlRegs): MlStop {
  hit('shareGems');
  const m = h.m, n = m.r8(0x3bc0);
  m.w16(0x2904, 0x3ca8); m.w16(0x2902, 0x3ca8); for (let i = 0; i < 4; i++) m.w8(0x3c86 + i, 0);
  r.bx = 0; r.ax = 0x3c00; r.bp = 0x31; I(h, 0x781f, 10);
  let bl = 0;
  for (;;) {
    const p = m.r16(0x2904), si = m.r16(p), s = m.r8((0x31 + si) & 0xffff) + m.r8(0x3c86);
    m.w8(0x3c86, s & 0xff); r.di = p; r.si = si; AL(r, s); I(h, 0x783c, 7);
    if (s > 0xff) {
      const v = (m.r8(0x3c87) + 1) & 0xff; m.w8(0x3c87, v); I(h, 0x784e, 3);
      if (v === 0) { m.w8(0x3c88, m.r8(0x3c88) + 1); I(h, 0x7855, 1); }
    }
    const p2 = m.r16(0x2902), s2 = m.r16(p2), t = m.r8((0x32 + s2) & 0xffff) + m.r8(0x3c87);
    m.w8(0x3c87, t & 0xff); r.di = p2; r.si = s2; AL(r, t); I(h, 0x7859, 9);
    if (t > 0xff) { m.w8(0x3c88, m.r8(0x3c88) + 1); I(h, 0x7870, 1); }
    m.w16(0x2904, (p + 2) & 0xffff); m.w16(0x2902, (p2 + 2) & 0xffff); bl++; BL(r, bl); I(h, 0x7874, 9);
    if (bl >= n) break;
  }
  m.w8(0x3c8c, n); m.w8(0x3c8d, 0); AL(r, 0); I(h, 0x7891, 4);
  divide(h, r, 0x789c);
  m.w16(0x2900, 0x3ca8); m.w16(0x28fe, 0x3ca8);
  const q0 = m.r8(0x3c86), q1 = m.r8(0x3c87);
  r.bx = 0; r.ax = 0x3c00 | q0; r.bp = 0x31; bl = 0; I(h, 0x789f, 6);
  for (;;) {
    const p = m.r16(0x2900), si = m.r16(p);
    m.w8((0x31 + si) & 0xffff, q0); m.w16(0x2900, (p + 2) & 0xffff); bl++; BL(r, bl); r.di = p; r.si = si; I(h, 0x78b1, 8);
    if (bl >= n) break;
  }
  r.bp = 0x32; r.bx = 0; AL(r, q1); bl = 0; I(h, 0x78c9, 4);
  for (;;) {
    const p = m.r16(0x28fe), si = m.r16(p);
    m.w8((0x32 + si) & 0xffff, q1); m.w16(0x28fe, (p + 2) & 0xffff); bl++; BL(r, bl); r.di = p; r.si = si; I(h, 0x78d4, 8);
    if (bl >= n) break;
  }
  const d = D(h), s = m.r8(0x3c8a) + m.r8((0x31 + d) & 0xffff);
  m.w8((0x31 + d) & 0xffff, s & 0xff); AL(r, s); r.bp = 0x31; r.di = d; I(h, 0x78ec, 7);
  if (s > 0xff) {
    const v = m.r8((0x32 + d) & 0xffff) + 1; m.w8((0x32 + d) & 0xffff, v & 0xff); AL(r, v); r.bp = 0x32; I(h, 0x78fd, 6);
  }
  I(h, 0x7909, 1);
  return backview(h, r);
}
/** `shrgold` 0x790C: the gold shared */
function shrgold(h: Host, r: MlRegs): MlStop {
  hit('shareGold');
  const m = h.m, n = m.r8(0x3bc0);
  m.w16(0x295e, 0x3ca8); m.w16(0x2960, 0x3ca8); m.w16(0x2962, 0x3ca8); for (let i = 0; i < 4; i++) m.w8(0x3c86 + i, 0);
  r.bx = 0; r.ax = 0x3c00; r.bp = 0x39; I(h, 0x790c, 11);
  let bl = 0;
  const inc = (a: number) => { const v = (m.r8(a) + 1) & 0xff; m.w8(a, v); return v; };
  for (;;) {
    const p = m.r16(0x295e), si = m.r16(p), s = m.r8((0x39 + si) & 0xffff) + m.r8(0x3c86);
    m.w8(0x3c86, s & 0xff); r.di = p; r.si = si; AL(r, s); I(h, 0x792c, 7);
    if (s > 0xff) {
      I(h, 0x793e, 3);
      if (inc(0x3c87) === 0) { I(h, 0x7945, 2); if (inc(0x3c88) === 0) { inc(0x3c89); I(h, 0x794b, 1); } }
    }
    const p2 = m.r16(0x2960), s2 = m.r16(p2), t = m.r8((0x3a + s2) & 0xffff) + m.r8(0x3c87);
    m.w8(0x3c87, t & 0xff); r.di = p2; r.si = s2; AL(r, t); I(h, 0x794f, 9);
    if (t > 0xff) { I(h, 0x7966, 2); if (inc(0x3c88) === 0) { inc(0x3c89); I(h, 0x796c, 1); } }
    const p3 = m.r16(0x2962), s3 = m.r16(p3), u = m.r8((0x3b + s3) & 0xffff) + m.r8(0x3c88);
    m.w8(0x3c88, u & 0xff); r.di = p3; r.si = s3; AL(r, u); I(h, 0x7970, 9);
    if (u > 0xff) { inc(0x3c89); I(h, 0x7987, 1); }
    for (const a of [0x295e, 0x2960, 0x2962]) m.w16(a, (m.r16(a) + 2) & 0xffff);
    bl++; BL(r, bl); r.bp = 0x39; I(h, 0x798b, 13);
    if (bl >= n) break;
    I(h, 0x79b5, 1);
  }
  m.w8(0x3c8c, n); m.w8(0x3c8d, 0); AL(r, 0); I(h, 0x79b8, 4);
  divide(h, r, 0x79c3);
  for (const a of [0x2964, 0x2966, 0x2968]) m.w16(a, 0x3ca8);
  r.bx = 0; r.ax = 0x3c00 | m.r8(0x3c86); r.bp = 0x39; I(h, 0x79c6, 7);
  const put = (o: number, q: number, wp: number, loop: number, end: number) => {
    let b = 0;
    for (;;) {
      const p = m.r16(wp), si = m.r16(p);
      m.w8((o + si) & 0xffff, q); m.w16(wp, (p + 2) & 0xffff); b++; BL(r, b); r.di = p; r.si = si; I(h, loop, end);
      if (b >= n) break;
    }
  };
  put(0x39, m.r8(0x3c86), 0x2964, 0x79db, 8);
  r.bp = 0x3a; r.bx = 0; AL(r, m.r8(0x3c87)); I(h, 0x79f3, 4);
  put(0x3a, m.r8(0x3c87), 0x2966, 0x79fe, 8);
  r.bp = 0x3b; r.bx = 0; AL(r, m.r8(0x3c88)); I(h, 0x7a16, 4);
  put(0x3b, m.r8(0x3c88), 0x2968, 0x7a21, 8);
  const d = D(h), s = m.r8(0x3c8a) + m.r8((0x39 + d) & 0xffff);
  m.w8((0x39 + d) & 0xffff, s & 0xff); AL(r, s); r.bp = 0x39; r.di = d; I(h, 0x7a39, 7);
  if (s > 0xff) {
    const t = m.r8((0x3a + d) & 0xffff) + 1; m.w8((0x3a + d) & 0xffff, t & 0xff); AL(r, t); r.bp = 0x3a; I(h, 0x7a4a, 7);
    if (t > 0xff) { const u = m.r8((0x3b + d) & 0xffff) + 1; m.w8((0x3b + d) & 0xffff, u & 0xff); AL(r, u); r.bp = 0x3b; I(h, 0x7a58, 6); }
  }
  I(h, 0x7a64, 1);
  return backview(h, r);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// equip and remove

/** `equip` 0x7A67 */
function equip(h: Host, r: MlRegs): MlStop {
  hit('equip');
  r.bp = 0x46; I(h, 0x7a67, 1);
  if (empty2(h, r, 0x46, 0x4c, 0x7a6a) < 0) return getviewo(h, r, 0x7a80);
  cp(h, r, 0x7a83, x => x.clrtext4());
  const m = h.m;
  m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 0); m.w16(0x3bd4, 0x2a6f); AL(r, 0); I(h, 0x7a86, 5);
  cp(h, r, 0x7a96, x => x.ptext());
  esctext(h, r, 0x7a99);
  return ask(h, r, 0x7a9f);
}
/** the equip checks' messages (0x7DC9..0x7E47): the text and its column, then 0x7E52 (the item back in its pack slot) and `ddal` */
const EQ_FAIL: Record<number, [number, number]> = {
  0x7dc9: [0x2a43, 9], 0x7dd7: [0x2a5b, 0x0a], 0x7de5: [0x296a, 6], 0x7df3: [0x2986, 3], 0x7e01: [0x29a9, 7], 0x7e0f: [0x29c4, 5], 0x7e1d: [0x29e2, 1],
  0x7e2b: [0x2a08, 8], 0x7e39: [0x2a21, 0x0e], 0x7e47: [0x2a2e, 0x0a],
};
function eqFail(h: Host, r: MlRegs, at: number): MlStop {
  hit(`eqFail${at.toString(16)}`);
  const m = h.m, [t, c] = EQ_FAIL[at];
  m.w16(0x3bd4, t); m.w8(0x3bdc, c); I(h, at, at === 0x7e47 ? 2 : 3);
  const d = D(h), bp1 = m.r8(0x3c88), bp2 = m.r8(0x3c89);
  m.w8((bp1 + d) & 0xffff, m.r8(0x3c86)); m.w8((bp2 + d) & 0xffff, m.r8(0x3c87));
  AL(r, m.r8(0x3c87)); r.bp = bp2; r.di = d; I(h, 0x7e52, 9);
  cp(h, r, 0x7e70, x => x.clrtext4());
  m.w8(0x3bdd, 0x15); I(h, 0x7e73, 2);
  return ddal(h, r);
}
/** the equipped slots 0x40..0x45 scanned for an item in [lo, hi) (the loop at `L`: mov di / mov al / cmp lo / jb; cmp hi / jae; jmp `to`; inc bp ... jb): the
 *  check's message, or undefined when none is (the `mov bp, 40h` before it counted by the caller) */
function worn(h: Host, r: MlRegs, L: number, lo: number, hi: number, to: number): MlStop | undefined {
  const m = h.m;
  for (let bp = 0x40; ;) {
    const d = D(h), al = m.r8((bp + d) & 0xffff);
    r.di = d; r.bp = bp; AL(r, al); I(h, L, 4);
    if (al >= lo) { I(h, L + 0x0a, 2); if (al < hi) { I(h, L + 0x0e, 1); return eqFail(h, r, to); } }
    bp++; r.bp = bp; r.cx = bp; I(h, L + 0x11, 5);
    if (bp >= 0x46) return undefined;
  }
}
function equipKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x7a9f, 2); if (al === 0x1b) { I(h, 0x7aa3, 1); return backview(h, r); }
  if (!inRange(h, 0x7aa6, al, 0x41, 0x47)) return ask(h, r, 0x7a9f);
  const k = (al - 0x41) & 0xff; AL(r, k); m.w8(0x3c86, k); I(h, 0x7aae, 4);
  r.bp = 0x46; r.bx = 0; I(h, 0x7ab5, 2);
  const bp = pick(h, r, 0x46, 0x4c, k, 0x7abb, 0x7ac5, 0x7ad3);
  if (bp < 0) { I(h, 0x7ad1, 1); return ask(h, r, 0x7a9f); }
  // 0x7ADD: the item out of its pack slot (id in 3C86, charges in 3C87, slots in 3C88 / 3C89)
  const d = D(h), it = m.r8((bp + d) & 0xffff), bp2 = (bp + 0x0c) & 0xff;
  m.w8(0x3c86, it); m.w8((bp + d) & 0xffff, 0); m.w8(0x3c88, bp); m.w8(0x3c89, bp2); m.w8(0x3c87, m.r8((bp2 + d) & 0xffff)); m.w8((bp2 + d) & 0xffff, 0);
  r.ax = it; r.bp = bp2; r.cx = bp2; r.di = d; I(h, 0x7add, 18);
  I(h, 0x7b0b, 1); getinf(h, r, it);
  // the class may use it (byte +0x14: the item's class bits DS:0x3CE9)
  const cls = m.r8((0x14 + D(h)) & 0xffff); r.bp = 0x14; r.di = D(h); AL(r, cls); I(h, 0x7b0e, 3);
  const cbits = [0x20, 0x10, 8, 4, 2, 1];
  let i = cls >= 1 && cls <= 6 ? cls - 1 : -1;
  for (let j = 0; j <= (i < 0 ? 5 : i); j++) I(h, 0x7b17 + 9 * j, 2);
  if (i < 0) { I(h, 0x7b4d, 1); return eqFail(h, r, 0x7dd7); }
  AL(r, cbits[i]); I(h, 0x7b1b + 9 * i, 2);
  let v = cbits[i] & m.r8(0x3ce9); AL(r, v); I(h, 0x7b50, 2);
  if (v) { I(h, 0x7b56, 1); return eqFail(h, r, 0x7dd7); }
  // the alignment (+0x12)
  const ali = m.r8((0x12 + D(h)) & 0xffff); r.bp = 0x12; AL(r, ali); I(h, 0x7b59, 3);
  const abits = [0x80, 0xc0, 0x40];
  i = ali >= 1 && ali <= 3 ? ali - 1 : -1;
  for (let j = 0; j <= (i < 0 ? 2 : i); j++) I(h, 0x7b62 + 9 * j, 2);
  if (i < 0) { I(h, 0x7b7d, 1); return eqFail(h, r, 0x7dc9); }
  AL(r, abits[i]); I(h, 0x7b66 + 9 * i, 2);
  v = abits[i] & m.r8(0x3ce9); AL(r, v); I(h, 0x7b80, 2);
  if (v) { I(h, 0x7b86, 2); if (v !== 0xc0) { I(h, 0x7b8a, 1); return eqFail(h, r, 0x7dc9); } }
  const e = m.r8(0x3cea); AL(r, e); I(h, 0x7b8d, 3);
  if (e === 1) { I(h, 0x7b94, 1); return eqFail(h, r, 0x7e47); }
  // the item's kind by id: what may not be worn with it
  const id = m.r8(0x3c86); AL(r, id); I(h, 0x7b97, 3);
  let f: MlStop | undefined;
  const oneHand = () => { I(h, 0x7bc7, 1); return worn(h, r, 0x7bca, 1, 0x3d, 0x7de5) ?? (I(h, 0x7be7, 1), worn(h, r, 0x7bea, 0x56, 0x79, 0x7de5) ?? (I(h, 0x7c07, 1), undefined)); };
  if (id < 0x3d) { I(h, 0x7b9e, 1); f = oneHand(); }
  else {
    I(h, 0x7ba1, 2);
    if (id < 0x56) { I(h, 0x7ba5, 1); I(h, 0x7c0a, 1); f = worn(h, r, 0x7c0d, 0x3d, 0x56, 0x7df3) ?? (I(h, 0x7c2a, 1), undefined); }
    else {
      I(h, 0x7ba8, 2);
      if (id < 0x79) { I(h, 0x7bac, 1); I(h, 0x7c2d, 1); f = worn(h, r, 0x7c30, 0x9c, 0xab, 0x7e01); if (!f) { I(h, 0x7c4d, 1); f = oneHand(); } }
      else {
        I(h, 0x7baf, 2);
        if (id < 0x9c) { I(h, 0x7bb3, 1); I(h, 0x7c50, 1); f = worn(h, r, 0x7c53, 0x79, 0x9c, 0x7e0f) ?? (I(h, 0x7c70, 1), undefined); }
        else {
          I(h, 0x7bb6, 2);
          if (id < 0xab) {
            I(h, 0x7bba, 1); I(h, 0x7c73, 1);
            f = worn(h, r, 0x7c76, 0x56, 0x79, 0x7e1d) ?? (I(h, 0x7c93, 1), worn(h, r, 0x7c96, 0x9c, 0xab, 0x7e2b) ?? (I(h, 0x7cb3, 1), undefined));
          } else {
            I(h, 0x7bbd, 2);
            if (id === 0xff) { I(h, 0x7bc4, 1); return eqFail(h, r, 0x7e47); }
            I(h, 0x7bc1, 1); I(h, 0x7cb6, 1);
            for (let bp = 0x40; ;) {
              const dd = D(h), al2 = m.r8((bp + dd) & 0xffff);
              r.di = dd; r.bp = bp; AL(r, al2); I(h, 0x7cb9, 4);
              if (al2 === id) { I(h, 0x7cc5, 1); return eqFail(h, r, 0x7e2b); }
              bp++; r.bp = bp; r.cx = bp; I(h, 0x7cc8, 5);
              if (bp >= 0x46) break;
            }
          }
        }
      }
    }
  }
  if (f) return f;
  // 0x7CD4: a free equipped slot
  r.bp = 0x40; r.bx = 0; I(h, 0x7cd4, 2);
  let slot = -1;
  for (let bp = 0x40, bl = 0; ;) {
    const dd = D(h), al2 = m.r8((bp + dd) & 0xffff);
    r.di = dd; r.bp = bp; AL(r, al2); I(h, 0x7cda, 4);
    if (!al2) { slot = bp; break; }
    bl++; BL(r, bl); bp++; r.bp = bp; r.cx = bp; I(h, 0x7ce4, 6);
    if (bp >= 0x46) break;
  }
  if (slot < 0) { I(h, 0x7cf2, 1); return eqFail(h, r, 0x7e39); }
  hit('equipped');
  const dd = D(h), s2 = (slot + 0x0c) & 0xff;
  m.w8((slot + dd) & 0xffff, id); m.w8((s2 + dd) & 0xffff, m.r8(0x3c87));
  r.ax = (slot & 0xff00) | m.r8(0x3c87); r.bp = s2; r.di = dd; I(h, 0x7cf5, 10);
  // the item's special: +0x3CEA = the member byte it raises by DS:0x3CEB (1 = cursed, 0xFF = none)
  const sp = m.r8(0x3cea); r.bp = sp; I(h, 0x7d0e, 3);
  if (sp) {
    r.cx = sp; I(h, 0x7d18, 3);
    if (sp === 1) { I(h, 0x7d1f, 1); return eqFail(h, r, 0x7e47); }
    I(h, 0x7d22, 3);
    if (sp !== 0xff) { const t = (m.r8((sp + dd) & 0xffff) + m.r8(0x3ceb)) & 0xff; m.w8((sp + dd) & 0xffff, t); AL(r, t); I(h, 0x7d29, 5); }
  }
  // the weapon's damage (+0x68 / +0x6A) or the armour class (+0x3C) by the item's id
  const w = (o: number, a: number) => {
    m.w8((o + dd) & 0xffff, m.r8(0x3cf1)); m.w8((o + 1 + dd) & 0xffff, m.r8(0x3cf2)); AL(r, m.r8(0x3cf2)); r.bp = o + 1; I(h, a, 9);
  };
  AL(r, id); I(h, 0x7d36, 3);
  if (id >= 1) {
    I(h, 0x7d3d, 2);
    if (id < 0x3d) w(0x68, 0x7d41);
    else {
      I(h, 0x7d5a, 2);
      if (id < 0x56) w(0x6a, 0x7d5e);
      else {
        I(h, 0x7d77, 2);
        if (id < 0x79) w(0x68, 0x7d7b);
        else {
          I(h, 0x7d94, 2);
          const ac = () => { const t = (m.r8(0x3cf2) + m.r8((0x3c + dd) & 0xffff)) & 0xff; m.w8((0x3c + dd) & 0xffff, t); AL(r, t); r.bp = 0x3c; };
          if (id < 0x9c) { ac(); I(h, 0x7d98, 7); }
          else { I(h, 0x7daa, 2); if (id < 0xab) { ac(); I(h, 0x7dae, 6); } }
        }
      }
    }
  } else {
    // AL < 1 (never an item): 0x7D5A's chain
    I(h, 0x7d5a, 2); w(0x6a, 0x7d5e);
  }
  return doneequ(h, r);
}
/** `doneequ` 0x7DBD: the resistances, statistics and armour class from their bases, then `backview` */
function doneequ(h: Host, r: MlRegs): MlStop {
  I(h, 0x7dbd, 1); resetres(h, r);
  I(h, 0x7dc0, 1); resetsts(h, r);
  I(h, 0x7dc3, 1); resetac(h, r);
  I(h, 0x7dc6, 1);
  return backview(h, r);
}
/** `resetsts` 0x72DD: current = base for the seven statistics and the level */
export function resetsts(h: Host, r: MlRegs) {
  const m = h.m, d = D(h);
  for (const o of [0x15, 0x17, 0x19, 0x1b, 0x1d, 0x1f, 0x21, 0x23, 0x2f]) m.w8((o + 1 + d) & 0xffff, m.r8((o + d) & 0xffff));
  r.di = d; r.bp = 0x30; AL(r, m.r8((0x2f + d) & 0xffff)); I(h, 0x72dd, 38);
}
/** `resetres` 0x73C2: current = base for the eight resistances */
export function resetres(h: Host, r: MlRegs) {
  const m = h.m;
  r.bp = 0x58; I(h, 0x73c2, 1);
  for (let bp = 0x58; bp < 0x68; bp += 2) {
    const d = D(h), v = m.r8((bp + d) & 0xffff); m.w8((bp + 1 + d) & 0xffff, v);
    r.di = d; AL(r, v); r.bp = bp + 2; r.cx = bp + 2; I(h, 0x73c5, 10);
  }
  I(h, 0x73de, 1);
}
/** `resetac` 0x732A: the armour class = the equipment's (+0x3C) plus the speed's bonus (+0x1E) */
export function resetac(h: Host, r: MlRegs) {
  const m = h.m, d = D(h);
  let ac = m.r8((0x3c + d) & 0xffff);
  const spd = m.r8((0x1e + d) & 0xffff);
  r.di = d; r.bp = 0x1e; AL(r, spd); I(h, 0x732a, 6);
  const T = [0x28, 0x23, 0x1e, 0x19, 0x15, 0x13, 0x11, 0x0f, 0x0d];
  const i = T.findIndex(t => spd >= t);
  for (let j = 0; j <= (i < 0 ? 8 : i); j++) I(h, 0x733b + 4 * j, 2);
  if (i >= 0) { I(h, 0x7366 + 4 * i, 9 - i); ac = (ac + 9 - i) & 0xff; I(h, 0x738a, 1); }
  else {
    I(h, 0x735f, 2);
    if (spd >= 9) I(h, 0x7363, 1);
    else {
      let bl = ac; r.bx = bl; I(h, 0x738d, 4);
      if (bl) {
        bl--; I(h, 0x7397, 3);
        if (bl) { I(h, 0x739f, 2); if (spd < 7) { bl--; I(h, 0x73a3, 3); if (bl) { I(h, 0x73ab, 2); if (spd < 5) { bl--; I(h, 0x73af, 2); } } } }
        ac = bl; r.bx = bl;
      }
    }
  }
  m.w8(0x3c86, ac);
  m.w8((0x3d + d) & 0xffff, ac); AL(r, ac); r.bp = 0x3d; I(h, 0x73b5, 5);
}
/** `resallac` 0x73DF: `resetac` for every member (the current one kept in DS:0x3BB8 / 0x3BB9) */
function resallac(h: Host, r: MlRegs) {
  const m = h.m, n = m.r8(0x3bc0);
  m.w8(0x3bb8, m.r8(0x3bd6)); m.w8(0x3bb9, m.r8(0x3bd7)); r.bx = 0; AL(r, m.r8(0x3bd7)); I(h, 0x73df, 5);
  for (let bl = 0; ;) {
    const bp = (bl << 1) & 0xff;
    m.w8(0x3bd6, m.r8(bp + 0x3ca8)); m.w8(0x3bd7, m.r8(bp + 0x3ca9)); m.w8(0x3bba, bl); AL(r, m.r8(bp + 0x3ca9)); r.bp = bp; I(h, 0x73ee, 9);
    I(h, 0x740a, 1); resetac(h, r);
    bl = (m.r8(0x3bba) + 1) & 0xff; r.bx = bl; I(h, 0x740d, 5);
    if (bl >= n) break;
  }
  m.w8(0x3bd6, m.r8(0x3bb8)); m.w8(0x3bd7, m.r8(0x3bb9)); AL(r, m.r8(0x3bb9)); I(h, 0x741b, 5);
}

/** `remove` 0x7E7B */
function remove(h: Host, r: MlRegs): MlStop {
  hit('remove');
  r.bp = 0x40; I(h, 0x7e7b, 1);
  if (empty2(h, r, 0x40, 0x46, 0x7e7e) < 0) return getviewo(h, r, 0x7e94);
  cp(h, r, 0x7e97, x => x.clrtext4());
  const m = h.m;
  m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 0); m.w16(0x3bd4, 0x2aa1); AL(r, 0); I(h, 0x7e9a, 5);
  cp(h, r, 0x7eaa, x => x.ptext());
  esctext(h, r, 0x7ead);
  return ask(h, r, 0x7eb3);
}
function removeKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x7eb3, 2); if (al === 0x1b) { I(h, 0x7eb7, 1); return backview(h, r); }
  if (!inRange(h, 0x7eba, al, 0x31, 0x37)) return ask(h, r, 0x7eb3);
  const k = (al - 0x31) & 0xff; AL(r, k); m.w8(0x3c86, k); I(h, 0x7ec2, 4);
  r.bp = 0x40; r.bx = 0; I(h, 0x7ec9, 2);
  const bp = pick(h, r, 0x40, 0x46, k, 0x7ecf, 0x7ed9, 0x7ee7);
  if (bp < 0) { I(h, 0x7ee5, 1); return ask(h, r, 0x7eb3); }
  const d = D(h), it = m.r8((bp + d) & 0xffff), bp2 = (bp + 0x0c) & 0xff;
  m.w8(0x3c86, it); m.w8(0x3c87, bp); m.w8(0x3c89, bp2); m.w8(0x3c88, m.r8((bp2 + d) & 0xffff));
  r.ax = it; r.bp = bp2; r.cx = bp; r.di = d; I(h, 0x7ef1, 13);
  I(h, 0x7f14, 1); getinf(h, r, it);
  const e = m.r8(0x3cea); AL(r, e); I(h, 0x7f17, 3);
  if (e === 0xff) {
    hit('removeCursed'); I(h, 0x7f1e, 1);
    return fail(h, r, 0x7ffb, 0x2a92, 0x0d, 0x15, 0x7ffe, 6);
  }
  r.bp = 0x46; I(h, 0x7f21, 1);
  const slot = empty(h, r, 0x46, 0x4c, 0x7f24, () => D(h));
  if (slot < 0) { hit('removeFull'); I(h, 0x7f3a, 1); return fail(h, r, 0x8011, 0x2a21, 0x0e, 0x15, 0x8014, 6); }
  hit('removed');
  const s2 = (slot + 0x0c) & 0xff, dd = D(h);
  m.w8((slot + dd) & 0xffff, it); m.w8((s2 + dd) & 0xffff, m.r8(0x3c88));
  m.w8((m.r8(0x3c87) + dd) & 0xffff, 0); m.w8((m.r8(0x3c89) + dd) & 0xffff, 0);
  const n = m.r8(0x3ceb); AL(r, n); r.bp = m.r8(0x3c89); r.di = dd; I(h, 0x7f3d, 20);
  if (n) {
    const o = m.r8(0x3cea), v = m.r8((o + dd) & 0xffff), t = v >= n ? v - n : 0;
    r.bp = o; I(h, 0x7f73, 7);
    if (v < n) I(h, 0x7f85, 1);
    m.w8((o + dd) & 0xffff, t); AL(r, t); I(h, 0x7f87, 2);
  }
  const z = (o: number, a: number) => { m.w8((o + dd) & 0xffff, 0); m.w8((o + 1 + dd) & 0xffff, 0); AL(r, 0); r.bp = o + 1; I(h, a, 8); };
  AL(r, it); I(h, 0x7f8d, 3);
  if (it < 0x3d) z(0x68, 0x7f94);
  else {
    I(h, 0x7fa9, 2);
    if (it < 0x56) z(0x6a, 0x7fad);
    else {
      I(h, 0x7fc2, 2);
      if (it < 0x79) z(0x68, 0x7fc6);
      else {
        I(h, 0x7fdb, 2);
        if (it < 0xab) {
          const v = m.r8((0x3c + dd) & 0xffff), w = m.r8(0x3cf2), t = v >= w ? v - w : 0;
          r.bp = 0x3c; I(h, 0x7fdf, 7);
          if (v < w) I(h, 0x7ff0, 1);
          m.w8((0x3c + dd) & 0xffff, t); AL(r, t); I(h, 0x7ff2, 2);
        }
      }
    }
  }
  I(h, 0x7ff8, 1);
  return doneequ(h, r);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// trade

/** `trade` 0x8027 */
function trade(h: Host, r: MlRegs): MlStop {
  hit('trade');
  const m = h.m, n = m.r8(0x3bc0);
  AL(r, n); I(h, 0x8027, 3);
  if (n < 2) { I(h, 0x802e, 1); return backview(h, r); }
  I(h, 0x8031, 1);
  // 0x82B2: the member to trade with
  cp(h, r, 0x82b2, x => x.clrtext4());
  namestxt(h, r, 0x82b5);
  m.w16(0x3bd4, 0x2af3); m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 0x0a); AL(r, 0x0a); I(h, 0x82b8, 5);
  return whom(h, r, [0x8034]);
}
/** `withwhop22` 0x82C8 (the text at DS:0x3BD4 set by the caller): "1-n?" and the key wait; `ret` = the caller's return */
function whom(h: Host, r: MlRegs, ret: number[]): MlStop {
  const m = h.m;
  cp(h, r, 0x82c8, x => x.ptext());
  const c = (m.r8(0x3bc0) + 0x30) & 0xff; AL(r, c); I(h, 0x82cb, 3);
  cp(h, r, 0x82d1, x => x.cout(c));
  AL(r, 0x27); I(h, 0x82d4, 1); cp(h, r, 0x82d6, x => x.cout(0x27));
  AL(r, 0x3f); I(h, 0x82d9, 1); cp(h, r, 0x82db, x => x.cout(0x3f));
  esctext(h, r, 0x82de);
  return ask(h, r, 0x82e4, ret);
}
function whomKey(h: Host, r: MlRegs, al: number, ret: number[]): MlStop {
  const m = h.m;
  I(h, 0x82e4, 2);
  if (al === 0x1b) {
    I(h, 0x82e8, 1); cp(h, r, 0x83ec, x => x.clr13to19()); I(h, 0x83ef, 1);
    I(h, 0x82eb, 1); btmview(h, r);
    I(h, 0x82ee, 2);
    return whomRet(h, r, ret, true);
  }
  if (!inRange(h, 0x82f0, al, 0x31, 0x37)) return ask(h, r, 0x82e4, ret);
  const k = (al - 0x31) & 0xff; AL(r, k); I(h, 0x82f8, 5);
  if (k >= m.r8(0x3bc0)) return ask(h, r, 0x82e4, ret);
  hit('whom');
  r.bx = k + 1; r.bp = 0; AL(r, k + 1); I(h, 0x8302, 5);
  for (let bl = k + 1; ;) {
    bl--; I(h, 0x830c, 2);
    if (bl === 0) break;
    r.bp += 2; I(h, 0x8310, 5);
  }
  r.bx = 0;
  const p = m.r16(r.bp + 0x3ca8); m.w16(0x3cb6, p); r.ax = p; I(h, 0x831c, 2);
  I(h, 0x8323, 1); cp(h, r, 0x83ec, x => x.clr13to19()); I(h, 0x83ef, 1);
  I(h, 0x8326, 1); btmview(h, r);
  I(h, 0x8329, 2);
  return whomRet(h, r, ret, false);
}
/** the member pick's return (`cf` = Esc) */
function whomRet(h: Host, r: MlRegs, ret: number[], cf: boolean): MlStop {
  if (ret[0] === 0x8034) {
    I(h, 0x8034, 1);
    if (cf) { I(h, 0x8036, 1); return backview(h, r); }
    return tradeMenu(h, r);
  }
  if (ret[0] === 0x89c8) {
    I(h, 0x89c8, 1);
    if (cf) { I(h, 0x89a7, 1); return backview(h, r); }
    I(h, 0x89ca, 1);
    return pay(h, r);
  }
  throw new Error(`member pick: no caller ${ret[0]?.toString(16)}`);
}
/** `namestxt` 0x83F0 (its `call` at `a`): the party's names with their numbers (a '*' before an unable one) */
function namestxt(h: Host, r: MlRegs, a: number) {
  const m = h.m, n = m.r8(0x3bc0), q = true;
  I(h, a, 1);
  I(h, 0x83f0, 1); cp(h, r, 0x83ec, x => x.clr13to19(), q); I(h, 0x83ef, 1);
  m.w16(0x2a90, 0x3ca8); m.w8(0x3bdd, 0x0f); m.w8(0x3bdc, 0); r.bx = 0; r.bp = 0x3f; AL(r, 0); I(h, 0x83f3, 8);
  for (let bl = 0; ;) {
    const p = m.r16(0x2a90), si = m.r16(p), c = m.r8((0x3f + si) & 0xffff);
    r.di = p; r.si = si; AL(r, c); I(h, 0x8409, 5);
    if (c) { AL(r, 0x2a); I(h, 0x8415, 1); cp(h, r, 0x8417, x => x.cout(0x2a), q); m.w8(0x3bdc, m.r8(0x3bdc) - 1); I(h, 0x841a, 1); }
    m.w8(0x3bdc, m.r8(0x3bdc) + 1); const dg = (bl + 0x31) & 0xff; AL(r, dg); I(h, 0x841e, 4);
    cp(h, r, 0x8427, x => x.cout(dg), q);
    AL(r, 0x29); I(h, 0x842a, 1); cp(h, r, 0x842c, x => x.cout(0x29), q);
    m.w8(0x3bdc, m.r8(0x3bdc) + 1);
    const p2 = m.r16(0x2a90), nm = m.r16(p2); m.w16(0x3bd4, nm); r.di = p2; r.ax = nm; I(h, 0x842f, 4);
    cp(h, r, 0x843c, x => x.ptext(), q);
    const col = m.r8(0x3bdc); AL(r, col); I(h, 0x843f, 3);
    if (col === 0 || (I(h, 0x8446, 2), col >= 0x15)) {
      const row = ((bl >> 1) + 0x10) & 0xff;
      m.w8(0x3bdc, 0); m.w8(0x3bdd, row); AL(r, row); I(h, 0x844a, 8);
    } else { m.w8(0x3bdc, 0x15); AL(r, 0x15); I(h, 0x845c, 2); }
    m.w16(0x2a90, (m.r16(0x2a90) + 2) & 0xffff); bl++; BL(r, bl); I(h, 0x8461, 5);
    if (bl >= n) break;
  }
  I(h, 0x8471, 1);
}
/** 0x8039: the trade menu (gems, gold, food, an item) */
function tradeMenu(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  cp(h, r, 0x8039, x => x.clrtext4());
  m.w16(0x3bd4, 0x2ade); m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 6); AL(r, 6); I(h, 0x803c, 5);
  cp(h, r, 0x804c, x => x.ptext());
  pall(h, r, 0x804f);
  esctext(h, r, 0x8052);
  m.w16(0x3bd4, 0x2aeb); m.w8(0x3bdd, 0x17); m.w8(0x3bdc, 0x14); AL(r, 0x14); I(h, 0x8055, 5);
  cp(h, r, 0x8065, x => x.ptext());
  return ask(h, r, 0x806b);
}
function tradeKey(h: Host, r: MlRegs, al: number): MlStop {
  I(h, 0x806b, 2); if (al === 0x1b) { I(h, 0x806f, 1); return trade(h, r); }
  I(h, 0x8071, 2); if (al === 0x31) { I(h, 0x8075, 1); I(h, 0x8152, 1); return nread(h, r, [0x8155]); }
  I(h, 0x8078, 2); if (al === 0x32) { I(h, 0x807c, 1); I(h, 0x81c3, 1); return nread(h, r, [0x81c6]); }
  I(h, 0x807f, 2); if (al === 0x33) { I(h, 0x8083, 1); I(h, 0x824e, 1); return nread(h, r, [0x8251]); }
  I(h, 0x8086, 2); if (al !== 0x34) return ask(h, r, 0x806b);
  // 0x808A: an item: a free pack slot of the other member first
  cp(h, r, 0x808a, x => x.clrtext4());
  const m = h.m;
  r.bp = 0x46; I(h, 0x808d, 1);
  const slot = empty(h, r, 0x46, 0x4c, 0x8090, () => m.r16(0x3cb6));
  if (slot < 0) { hit('tradeFull'); I(h, 0x80a6, 1); return fail(h, r, 0x83d6, 0x2a21, 0x0e, 0x15, 0x83d9, 6); }
  m.w8(0x3c88, slot); m.w8(0x3c89, slot + 0x0c); m.w16(0x3bd4, 0x2a75); m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 0x0a);
  r.cx = slot; r.ax = 0x0a; I(h, 0x80a9, 11);
  cp(h, r, 0x80c7, x => x.ptext());
  esctext(h, r, 0x80ca);
  return ask(h, r, 0x80d0);
}
function tradeItemKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x80d0, 2); if (al === 0x1b) { I(h, 0x80d4, 1); return trade(h, r); }
  if (!inRange(h, 0x80d7, al, 0x41, 0x47)) return ask(h, r, 0x80d0);
  const k = (al - 0x41) & 0xff; AL(r, k); m.w8(0x3c86, k); I(h, 0x80df, 4);
  r.bp = 0x46; r.bx = 0; I(h, 0x80e6, 2);
  const bp = pick(h, r, 0x46, 0x4c, k, 0x80ec, 0x80f6, 0x8104);
  if (bp < 0) { I(h, 0x8102, 1); return ask(h, r, 0x80d0); }
  hit('tradeItem');
  const d = D(h), it = m.r8((bp + d) & 0xffff), bp2 = (bp + 0x0c) & 0xff, ch = m.r8((bp2 + d) & 0xffff);
  m.w8(0x3c86, it); m.w8((bp + d) & 0xffff, 0); m.w8(0x3c87, ch); m.w8((bp2 + d) & 0xffff, 0);
  const o = m.r16(0x3cb6), b1 = m.r8(0x3c88), b2 = m.r8(0x3c89);
  m.w8((b1 + o) & 0xffff, it); m.w8((b2 + o) & 0xffff, ch);
  r.ax = (bp & 0xff00) | ch; r.bp = b2; r.di = o; I(h, 0x810e, 24);
  return backview(h, r);
}
/** 0x8472 (its `call` counted by the caller): the typed amount (up to five digits into DS:0x2B3B..; Backspace starts again, Esc = carry set) */
function nread(h: Host, r: MlRegs, ret: number[]): MlStop {
  const m = h.m;
  AL(r, 0); r.bx = 0; I(h, 0x8472, 2);
  for (let bl = 0; bl < 8; bl++) { m.w8(0x2b3b + bl, 0); r.bx = bl + 1; I(h, 0x8477, 4); }
  cp(h, r, 0x8482, x => x.clrtext4());
  esctext(h, r, 0x8485);
  m.w16(0x3bd4, 0x2b43); m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 0x0a); AL(r, 0x0a); I(h, 0x8488, 5);
  cp(h, r, 0x8498, x => x.ptext());
  m.w8(0x3bdc, m.r8(0x3bdc) - 1); r.bx = 0; m.w8(0x3bba, 0); I(h, 0x849b, 3);
  return ask(h, r, 0x84a9, ret);
}
function numKey(h: Host, r: MlRegs, al: number, ret: number[]): MlStop {
  const m = h.m;
  I(h, 0x84a9, 2); if (al === 0x0d) return numDone(h, r, ret);
  I(h, 0x84ad, 2); if (al === 0x1b) { I(h, 0x84b1, 2); return numRet(h, r, ret, true); }
  I(h, 0x84b3, 2); if (al === 0x08) return nread(h, r, ret);
  I(h, 0x84b7, 2); if (al < 0x30) return ask(h, r, 0x84a9, ret);
  I(h, 0x84bb, 2); if (al > 0x39) return ask(h, r, 0x84a9, ret);
  hit('digit');
  let bl = m.r8(0x3bba); m.w8(0x2b3b + bl, al); r.bx = bl; I(h, 0x84bf, 3);
  cp(h, r, 0x84c9, x => x.cout(al));
  AL(r, 0x5f); I(h, 0x84cc, 1); cp(h, r, 0x84ce, x => x.cout(0x5f));
  m.w8(0x3bdc, m.r8(0x3bdc) - 1); bl = (m.r8(0x3bba) + 1) & 0xff; m.w8(0x3bba, bl); r.bx = bl; I(h, 0x84d1, 7);
  if (bl < 5) return ask(h, r, 0x84a9, ret);
  return ask(h, r, 0x84e9, ret);
}
function numEndKey(h: Host, r: MlRegs, al: number, ret: number[]): MlStop {
  I(h, 0x84e9, 2); if (al === 0x1b) { I(h, 0x84b1, 2); return numRet(h, r, ret, true); }
  I(h, 0x84ed, 2); if (al === 0x08) return nread(h, r, ret);
  I(h, 0x84f1, 2); if (al === 0x0d) return numDone(h, r, ret);
  I(h, 0x84f5, 1); return ask(h, r, 0x84e9, ret);
}
/** 0x84F7: `call 0x84FC` (the digits' value into DS:0x2B40..0x2B42), clc, ret */
function numDone(h: Host, r: MlRegs, ret: number[]): MlStop {
  const m = h.m;
  I(h, 0x84f7, 1);
  r.bx = 5; I(h, 0x84fc, 1);
  let bl = 5;
  for (;;) {
    const v = m.r8(bl + 0x2b3a); AL(r, v); I(h, 0x84ff, 3);
    if (v) break;
    bl--; r.bx = bl; I(h, 0x8507, 2);
    if (bl === 0) { I(h, 0x850b, 1); I(h, 0x84fa, 2); return numRet(h, r, ret, false); }
  }
  m.w8(0x3bba, bl); I(h, 0x850c, 1);
  for (let b = bl; ;) { const v = (m.r8(b + 0x2b3a) - 0x30) & 0xff; m.w8(b + 0x2b3a, v); AL(r, v); b--; r.bx = b; I(h, 0x8510, 8); if (b === 0) break; }
  bl = m.r8(0x3bba); const u = m.r8(bl + 0x2b3a); m.w8(0x2b40, u); AL(r, u); bl--; r.bx = bl; I(h, 0x8522, 6);
  const addDigit = (lo: number, hi: number, a: number, inner: number, hiAt: number) => {
    const v = m.r8(bl + 0x2b3a); AL(r, v); I(h, a, 4);
    if (!v) return;
    r.bp = v; I(h, a + 0x0a, 2);
    for (let bp = v; ;) {
      const s = m.r8(0x2b40) + lo; m.w8(0x2b40, s & 0xff); AL(r, s); I(h, inner, 5);
      if (s > 0xff) { const t = (m.r8(0x2b41) + 1) & 0xff; m.w8(0x2b41, t); I(h, inner + 0x0b, 2); if (t === 0) { m.w8(0x2b42, m.r8(0x2b42) + 1); I(h, inner + 0x11, 1); } }
      if (hi) { const t = m.r8(0x2b41) + hi; m.w8(0x2b41, t & 0xff); AL(r, t); I(h, hiAt, 5); if (t > 0xff) { m.w8(0x2b42, m.r8(0x2b42) + 1); I(h, hiAt + 0x0b, 1); } }
      bp--; r.bp = bp; I(h, hi ? hiAt + 0x0f : inner + 0x15, 4);
      if (bp === 0) break;
    }
  };
  const end = () => { I(h, 0x8618, 1); I(h, 0x84fa, 2); return numRet(h, r, ret, false); };
  if (bl === 0) { I(h, 0x84fb, 1); I(h, 0x84fa, 2); return numRet(h, r, ret, false); }
  addDigit(0x0a, 0, 0x8533, 0x8543, 0);
  bl--; r.bx = bl; I(h, 0x8561, 2);
  if (bl === 0) { I(h, 0x8565, 1); return end(); }
  addDigit(0x64, 0, 0x8568, 0x8578, 0);
  bl--; r.bx = bl; I(h, 0x8596, 2);
  if (bl === 0) return end();
  addDigit(0xe8, 3, 0x859a, 0x85aa, 0x85bf);
  bl--; r.bx = bl; I(h, 0x85d7, 2);
  if (bl === 0) return end();
  addDigit(0x10, 0x27, 0x85db, 0x85eb, 0x8600);
  return end();
}
/** the typed amount's return to trade (`cf` = Esc: trade again) */
function numRet(h: Host, r: MlRegs, ret: number[], cf: boolean): MlStop {
  const at = ret[0];
  I(h, at, 1);
  if (cf) { I(h, at + 2, 1); return trade(h, r); }
  const m = h.m, d = D(h), o = m.r16(0x3cb6);
  const n0 = m.r8(0x2b40), n1 = m.r8(0x2b41), n2 = m.r8(0x2b42);
  const no = (a: number): MlStop => { hit('tradeShort'); I(h, a, 1); return fail(h, r, 0x829c, 0x2abd, 4, 0x15, 0x829f, 6); };
  if (at === 0x8155) {
    // gems (a word at +0x31)
    AL(r, n2); I(h, 0x815a, 3);
    if (n2) return no(0x81c0);
    const g1 = m.r8((0x32 + d) & 0xffff); r.bp = 0x32; r.di = d; AL(r, g1); I(h, 0x8161, 5);
    if (g1 !== n1) { I(h, 0x8170, 1); if (g1 < n1) return no(0x81c0); I(h, 0x8172, 1); }
    else { const g0 = m.r8((0x31 + d) & 0xffff); r.bp = 0x31; AL(r, g0); I(h, 0x8175, 6); if (g0 < n0) return no(0x81c0); }
    hit('tradeGems');
    // the other member's gems: the high byte's add starts with CF cleared by `and bp, 0FFh` (a carry from the low byte is lost)
    const a0 = m.r8((0x31 + o) & 0xffff) + n0; m.w8((0x31 + o) & 0xffff, a0 & 0xff);
    const a1 = m.r8((0x32 + o) & 0xffff) + n1; m.w8((0x32 + o) & 0xffff, a1 & 0xff); I(h, 0x8186, 11);
    const s0 = m.r8((0x31 + d) & 0xffff) - n0; m.w8((0x31 + d) & 0xffff, s0 & 0xff);
    const s1 = m.r8((0x32 + d) & 0xffff) - n1 - (s0 < 0 ? 1 : 0); m.w8((0x32 + d) & 0xffff, s1 & 0xff);
    AL(r, s1); r.bp = 0x32; r.di = d; I(h, 0x81a3, 12);
    return backview(h, r);
  }
  if (at === 0x81c6) {
    // gold (three bytes at +0x39)
    const b = (o2: number) => m.r8((o2 + d) & 0xffff);
    let lt = false;
    AL(r, b(0x3b)); r.bp = 0x3b; r.di = d; I(h, 0x81cb, 5);
    if (b(0x3b) !== n2) { I(h, 0x81da, 1); if (b(0x3b) < n2) lt = true; else I(h, 0x81dc, 1); }
    else {
      AL(r, b(0x3a)); r.bp = 0x3a; I(h, 0x81df, 6);
      if (b(0x3a) !== n1) { I(h, 0x81f0, 1); if (b(0x3a) < n1) lt = true; else I(h, 0x81f2, 1); }
      else { AL(r, b(0x39)); r.bp = 0x39; I(h, 0x81f5, 6); if (b(0x39) < n0) lt = true; }
    }
    if (lt) return no(0x81c0);
    hit('tradeGold');
    let c = 0;
    for (const [k, nk] of [[0x39, n0], [0x3a, n1], [0x3b, n2]]) { const s = m.r8((k + o) & 0xffff) + nk + c; m.w8((k + o) & 0xffff, s & 0xff); c = s >> 8; }
    I(h, 0x8206, 14);
    c = 0;
    for (const [k, nk] of [[0x39, n0], [0x3a, n1], [0x3b, n2]]) { const s = m.r8((k + d) & 0xffff) - nk - c; m.w8((k + d) & 0xffff, s & 0xff); c = s < 0 ? 1 : 0; AL(r, s); }
    r.bp = 0x3b; r.di = d; I(h, 0x8228, 16);
    return backview(h, r);
  }
  // food (+0x3E)
  r.bp = 0x3e; AL(r, n1); I(h, 0x8256, 4);
  if (n1) return no2();
  AL(r, n2); I(h, 0x8260, 3);
  if (n2) return no2();
  const f = m.r8((0x3e + d) & 0xffff); r.di = d; AL(r, f); I(h, 0x8267, 4);
  if (f < n0) return no2();
  const s = (m.r8((0x3e + o) & 0xffff) + n0) & 0xff; r.di = o; AL(r, s); I(h, 0x8273, 6);
  if (s >= 0x29) { I(h, 0x8299, 1); return maxf(h, r); }
  hit('tradeFood');
  m.w8((0x3e + o) & 0xffff, s); const t = (f - n0) & 0xff; m.w8((0x3e + d) & 0xffff, t); AL(r, t); r.di = d; I(h, 0x8282, 9);
  return backview(h, r);
  function no2(): MlStop { hit('tradeShort'); return fail(h, r, 0x829c, 0x2abd, 4, 0x15, 0x829f, 6); }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// use and cast

/** `use` 0x8619 */
function use(h: Host, r: MlRegs): MlStop {
  hit('use');
  const m = h.m;
  cp(h, r, 0x8619, x => x.clrtext4());
  m.w8(0x2b52, 0); m.w8(0x3bdc, 7); m.w8(0x3bdd, 0x14); m.w16(0x3bd4, 0x2b53); AL(r, 0x14); I(h, 0x861c, 7);
  cp(h, r, 0x8631, x => x.ptext());
  esctext(h, r, 0x8634);
  return ask(h, r, 0x863a);
}
function useKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x863a, 2); if (al === 0x1b) { I(h, 0x863e, 1); return backview(h, r); }
  I(h, 0x8641, 2); if (al < 0x31) return ask(h, r, 0x863a);
  I(h, 0x8645, 2);
  let k: number;
  if (al < 0x37) { k = (al - 0x31) & 0xff; m.w8(0x3c86, k); m.w8(0x2b50, 0x40); m.w8(0x2b51, 0x46); AL(r, 0x46); I(h, 0x8665, 8); }
  else {
    if (!inRange(h, 0x8649, al, 0x41, 0x47)) return ask(h, r, 0x863a);
    k = (al - 0x41) & 0xff; m.w8(0x3c86, k); m.w8(0x2b50, 0x46); m.w8(0x2b51, 0x4c); AL(r, 0x4c); I(h, 0x8651, 9);
  }
  const from = m.r8(0x2b50), to = m.r8(0x2b51);
  r.bp = from; r.bx = 0; I(h, 0x8676, 3);
  // the slot loop as `pick`, its end compared with DS:0x2B51
  let bp = from, bl = 0, slot = -1;
  for (;;) {
    const d = D(h), it = m.r8((bp + d) & 0xffff);
    r.di = d; AL(r, it); I(h, 0x8681, 4);
    if (it) {
      I(h, 0x869a, 2);
      if (bl === k) { slot = bp; break; }
      bl = (bl + 1) & 0xff; BL(r, bl); I(h, 0x86a0, 2);
    }
    bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, 0x868b, 5);
    if (bp >= to) break;
  }
  if (slot < 0) { I(h, 0x8698, 1); return ask(h, r, 0x863a); }
  const d = D(h), it = m.r8((slot + d) & 0xffff), s2 = (slot + 0x0c) & 0xff;
  m.w8(0x3c86, it); m.w8(0x3c87, slot); m.w8(0x3c89, s2); m.w8(0x3c88, m.r8((s2 + d) & 0xffff));
  r.ax = it; r.bp = s2; r.cx = slot; r.di = d; I(h, 0x86a4, 13);
  I(h, 0x86c7, 1); getinf(h, r, it);
  const sp = m.r8(0x3cec); AL(r, sp); I(h, 0x86ca, 3);
  if (!sp) {
    hit('useNone'); cp(h, r, 0x86d1, x => x.clrtext4()); m.w16(0x3bd4, 0x2b6e); I(h, 0x86d4, 2);
    return useMsg(h, r);
  }
  const e = m.r8(0x3cea); AL(r, e); I(h, 0x86dd, 3);
  if (e !== 1) {
    AL(r, slot); I(h, 0x86e4, 3);
    if (slot >= 0x46) { hit('useNotWorn'); cp(h, r, 0x86eb, x => x.clrtext4()); m.w16(0x3bd4, 0x2a2e); I(h, 0x86ee, 1); return useMsg(h, r); }
  }
  const ch = m.r8(0x3c88); AL(r, ch); I(h, 0x8701, 3);
  if (!ch) { hit('useEmpty'); cp(h, r, 0x8708, x => x.clrtext4()); m.w16(0x3bd4, 0x2b87); I(h, 0x870b, 2); return useMsg(h, r); }
  m.w8(0x2b52, m.r8(0x2b52) + 1);
  const t = m.r8(0x3cec); AL(r, t); I(h, 0x8713, 4);
  if (t !== 0xff) {
    // a stat item: the member byte +[3CEC] raised by [3CED]
    hit('useStat');
    const dd = D(h), v = (m.r8(0x3ced) + m.r8((t + dd) & 0xffff)) & 0xff; m.w8((t + dd) & 0xffff, v); r.bp = t; r.di = dd; AL(r, v); I(h, 0x871e, 7);
    I(h, 0x8730, 1); charge(h, r);
    I(h, 0x8733, 1);
    return castDone(h, r);
  }
  // the item's spell: the cast path from 0x894F (cost 0, no gems)
  hit('useSpell');
  m.w8(0x3c5a, m.r8(0x3ced)); m.w8(0x3c5b, 0); m.w8(0x3c5c, 0); AL(r, 0); I(h, 0x8736, 6);
  return castFlags(h, r);
}
/** 0x86F4: the message at (9, 0x15), `ddal` */
function useMsg(h: Host, r: MlRegs): MlStop {
  const m = h.m; m.w8(0x3bdc, 9); m.w8(0x3bdd, 0x15); AL(r, 0x15); I(h, 0x86f4, 5);
  return ddal(h, r);
}
/** 0x8747 (its `call` counted by the caller): an item used (DS:0x2B52) loses a charge; at 0 an equipped one becomes 0xFF ... and its charges 0 */
function charge(h: Host, r: MlRegs) {
  const m = h.m;
  const u = m.r8(0x2b52); AL(r, u); I(h, 0x8747, 3);
  if (!u) { I(h, 0x874e, 1); return; }
  const bp = m.r8(0x3c89), bl = m.r8(0x3c88); r.bp = bp; r.bx = bl; I(h, 0x874f, 6);
  if (bl) {
    const v = bl - 1, d = D(h); m.w8((bp + d) & 0xffff, v); r.bx = v; AL(r, v); r.di = d; I(h, 0x8761, 6);
    if (v) { I(h, 0x876f, 1); return; }
  }
  const s = m.r8(0x3c87); AL(r, s); I(h, 0x8770, 3);
  if (s >= 0x46) {
    hit('useSpent');
    const d = D(h); m.w8((s + d) & 0xffff, 0xff); m.w8((m.r8(0x3c89) + d) & 0xffff, 0); AL(r, 0); r.bp = m.r8(0x3c89); r.di = d; I(h, 0x8777, 9);
  }
  I(h, 0x8793, 1);
}
/** 0x8A37: "done": the message, sound 2, every member's armour class, the delay `dl1(2)`, `backview` */
export function castDone(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  cp(h, r, 0x8a37, x => x.clrtext4());
  m.w8(0x3bdd, 0x16); m.w8(0x3bdc, 0x0e); m.w16(0x3bd4, 0x2bbf); AL(r, 0x0e); I(h, 0x8a3a, 5);
  cp(h, r, 0x8a4a, x => x.ptext());
  noises(h, r, 0x8a4d, 2);
  I(h, 0x8a52, 1); resallac(h, r);
  r.bx = 2; I(h, 0x8a55, 1);
  dl1(h, r, 0x8a58);
  I(h, 0x8a5b, 1);
  return backview(h, r);
}

/** `qcast` 0x8794 */
function qcast(h: Host, r: MlRegs): MlStop {
  hit('cast');
  const m = h.m, d = D(h);
  m.w8(0x2b52, 0);
  const lv = m.r8((0x30 + d) & 0xffff); r.bp = 0x30; r.di = d; AL(r, lv); I(h, 0x8794, 7);
  if (lv) {
    const a = m.r8((0x2b + d) & 0xffff); r.bp = 0x2b; AL(r, a); I(h, 0x87a6, 4);
    let ok = a !== 0;
    if (!ok) { const b = m.r8((0x2c + d) & 0xffff); r.bp = 0x2c; AL(r, b); I(h, 0x87af, 5); ok = b !== 0; }
    if (ok) {
      cp(h, r, 0x87c0, x => x.clrtext4());
      esctext(h, r, 0x87c3);
      m.w8(0x3bdc, 7); m.w8(0x3bdd, 0x14); m.w16(0x3bd4, 0x2b9f); AL(r, 0x14); I(h, 0x87c6, 5);
      cp(h, r, 0x87d6, x => x.ptext());
      m.w8(0x3bdc, m.r8(0x3bdc) - 1); I(h, 0x87d9, 1);
      return ask(h, r, 0x87e0);
    }
  }
  hit('castNone');
  return getviewo(h, r, 0x87ba);
}
function castLevelKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x87e0, 2); if (al === 0x1b) { I(h, 0x87bd, 1); return backview(h, r); }
  if (!inRange(h, 0x87e4, al, 0x31, 0x38)) return ask(h, r, 0x87e0);
  const d = D(h), k = (al - 0x31) & 0xff; r.bp = 0x30; r.di = d; AL(r, k); I(h, 0x87ec, 8);
  if (k >= m.r8((0x30 + d) & 0xffff)) return ask(h, r, 0x87e0);
  m.w8(0x3c58, k); AL(r, k + 0x31); I(h, 0x87fc, 3);
  cp(h, r, 0x8802, x => x.cout(k + 0x31));
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0x13); m.w16(0x3bd4, 0x2bb5); AL(r, 0x13); I(h, 0x8805, 4);
  cp(h, r, 0x8814, x => x.ptext());
  m.w8(0x3bdc, m.r8(0x3bdc) - 1); I(h, 0x8817, 1);
  return ask(h, r, 0x881e);
}
function castNumberKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x881e, 2); if (al === 0x1b) { I(h, 0x87bd, 1); return backview(h, r); }
  if (!inRange(h, 0x8822, al, 0x31, 0x39)) return ask(h, r, 0x881e);
  const lvl = m.r8(0x3c58); BL(r, lvl); I(h, 0x882a, 3);
  if (lvl >= 4) { I(h, 0x8833, 2); if (al >= 0x36) return ask(h, r, 0x881e); }
  const k = (al - 0x31) & 0xff; m.w8(0x3c59, k); AL(r, k + 0x31); I(h, 0x8837, 6);
  cp(h, r, 0x8841, x => x.cout(k + 0x31));
  // the spell's number: 0 for a cleric's list ... (class 3 and 5 start at 0x2F), +8 a level up to 4, +5 after
  const d = D(h), cls = m.r8((0x14 + d) & 0xffff); r.bp = 0x14; r.di = d; AL(r, cls); I(h, 0x8844, 5);
  let a: number;
  if (cls === 3) { a = 0x2f; I(h, 0x885a, 1); }
  else { I(h, 0x8851, 2); if (cls === 5) { a = 0x2f; I(h, 0x885a, 1); } else { a = 0; I(h, 0x8855, 2); } }
  a = (a + m.r8(0x3c59)) & 0xff;
  BL(r, lvl); I(h, 0x885c, 5);
  if (lvl) {
    r.bx = 0; I(h, 0x8869, 1);
    let bl = 0;
    for (;;) {
      a = (a + 8) & 0xff; bl++; I(h, 0x886c, 5);
      if (bl === lvl) break;
      I(h, 0x8877, 2);
      if (bl === 4) {
        for (;;) { a = (a + 5) & 0xff; bl++; I(h, 0x887c, 5); if (bl >= lvl) break; }
        break;
      }
    }
    BL(r, bl);
  }
  AL(r, a);
  m.w8(0x3c5a, a); m.w8(0x3c58, lvl + 1); m.w8(0x3c5b, lvl + 1); AL(r, lvl + 1); I(h, 0x8887, 4);
  // the cost: a level-priced spell (bit 7 of DS:0xC63A + spell) costs the caster's level (+0x24)
  const sp = m.r8(0x3c5a), cost = m.r8((sp + 0xc63a) & 0xffff); r.bp = sp; AL(r, cost); I(h, 0x8894, 5);
  if (cost & 0x80) { const l = m.r8((0x24 + d) & 0xffff); m.w8(0x3c5b, l); r.bp = 0x24; AL(r, l); I(h, 0x88a4, 4); }
  const hi = m.r8((0x2c + d) & 0xffff); r.bp = 0x2c; AL(r, hi); I(h, 0x88b0, 5);
  if (!hi) {
    const c2 = m.r8((sp + 0xc63a) & 0xffff); r.bp = sp; AL(r, c2); I(h, 0x88bd, 5);
    let short: boolean;
    if (c2 & 0x80) {
      const l = m.r8((0x24 + d) & 0xffff), spt = m.r8((0x2b + d) & 0xffff); r.bp = 0x2b; AL(r, l); I(h, 0x88cd, 6);
      if (l === spt) short = false; else { I(h, 0x88dd, 1); short = l > spt; if (short) I(h, 0x88df, 1); }
    } else {
      const l = m.r8(0x3c58), spt = m.r8((0x2b + d) & 0xffff); r.bp = 0x2b; AL(r, l); I(h, 0x88e2, 5);
      if (l === spt) short = false; else { I(h, 0x88f0, 1); short = l > spt; }
    }
    if (short) {
      hit('castNoSp');
      cp(h, r, 0x88f2, x => x.clrtext4());
      m.w8(0x3bdc, 5); m.w8(0x3bdd, 0x15); m.w16(0x3bd4, 0x2de6); AL(r, 0x15); I(h, 0x88f5, 6);
      return ddal(h, r);
    }
  }
  // the gems (bits 0..6 of the same byte)
  const gem = m.r8((m.r8(0x3c5a) + 0xc63a) & 0xffff) & 0x7f; m.w8(0x3c5c, gem); r.bp = m.r8(0x3c5a); AL(r, gem); I(h, 0x8908, 6);
  if (gem) {
    const g1 = m.r8((0x32 + d) & 0xffff); r.bp = 0x32; AL(r, g1); I(h, 0x891b, 5);
    if (!g1) {
      const g0 = m.r8((0x31 + d) & 0xffff); r.bp = 0x31; AL(r, g0); I(h, 0x8928, 6);
      if (g0 < gem) {
        hit('castNoGems');
        cp(h, r, 0x8939, x => x.clrtext4());
        m.w8(0x3bdd, 0x15); m.w8(0x3bdc, 9); m.w16(0x3bd4, 0x2e06); AL(r, 9); I(h, 0x893c, 6);
        return ddal(h, r);
      }
    }
  }
  return castFlags(h, r);
}
/** 0x894F: the spell's flags (DS:0xC5DC + spell): 1 = not here (combat only), 0x10 = outdoors only (getod(0) bit 7), 4 = a target member */
function castFlags(h: Host, r: MlRegs): MlStop {
  const m = h.m, sp = m.r8(0x3c5a), fl = m.r8((sp + 0xc5dc) & 0xffff);
  r.bp = sp; AL(r, fl & 1); I(h, 0x894f, 5);
  if (fl & 1) {
    hit('castCombat');
    cp(h, r, 0x895f, x => x.clrtext4());
    m.w8(0x3bdd, 0x15); m.w8(0x3bdc, 0x0a); m.w16(0x3bd4, 0x2e33); AL(r, 0x0a); I(h, 0x8962, 6);
    return ddal(h, r);
  }
  AL(r, fl & 0x10); I(h, 0x8975, 3);
  if (fl & 0x10) {
    const bx = r.bx; r.bx = 0; I(h, 0x897d, 2);
    cp(h, r, 0x8981, x => x.getod(0));
    r.bx = bx; I(h, 0x8984, 1);
    const o = r.ax & 0x80; AL(r, o); I(h, 0x8985, 2);
    if (!o) {
      hit('castOutdoors');
      cp(h, r, 0x8989, x => x.clrtext4());
      m.w8(0x3bdd, 0x15); m.w8(0x3bdc, 0x0a); m.w16(0x3bd4, 0x2e1e); AL(r, 0x0a); I(h, 0x898c, 5);
      return ddal(h, r);
    }
  }
  const fl2 = m.r8((m.r8(0x3c5a) + 0xc5dc) & 0xffff) & 4; AL(r, fl2); I(h, 0x89aa, 3);
  if (fl2) {
    hit('castTarget');
    namestxt(h, r, 0x89b2);
    m.w8(0x3bdc, 0x16); m.w8(0x3bdd, 0x17); m.w16(0x3bd4, 0x2bcc); AL(r, 0x17); I(h, 0x89b5, 5);
    I(h, 0x89c5, 1);
    return whom(h, r, [0x89c8]);
  }
  m.w8(0x3bdc, 0x18); m.w8(0x3bdd, 0x17); m.w16(0x3bd4, 0x2bdb); AL(r, 0x17); I(h, 0x89cd, 5);
  cp(h, r, 0x89dd, x => x.ptext());
  return ask(h, r, 0x89e3);
}
function castGoKey(h: Host, r: MlRegs, al: number): MlStop {
  I(h, 0x89e3, 2); if (al === 0x1b) { I(h, 0x89a7, 1); return backview(h, r); }
  I(h, 0x89e7, 2); if (al !== 0x0d) return ask(h, r, 0x89e3);
  return pay(h, r);
}
/** 0x89EB: the spell points and gems paid, the charge (an item's), the anti-magic test, then the handler (the image) */
function pay(h: Host, r: MlRegs): MlStop {
  const m = h.m, d = D(h);
  const sb = (o: number, v: number) => { const a = m.r8((o + d) & 0xffff) - v; m.w8((o + d) & 0xffff, a & 0xff); const b = m.r8((o + 1 + d) & 0xffff) - (a < 0 ? 1 : 0); m.w8((o + 1 + d) & 0xffff, b & 0xff); return b & 0xff; };
  sb(0x2b, m.r8(0x3c5b)); const g = sb(0x31, m.r8(0x3c5c));
  r.bp = 0x32; r.di = d; AL(r, g); I(h, 0x89eb, 21);
  const sp = m.r8(0x3c5a), di = m.r16((sp << 1) + 0x2beb);
  r.bp = (sp << 1) & 0xffff; r.di = di; I(h, 0x8a17, 6);
  I(h, 0x8a27, 1); charge(h, r);
  r.di = di; I(h, 0x8a2a, 1);
  const am = m.r8(0x3c10) & 2; AL(r, am); I(h, 0x8a2b, 3);
  if (am) {
    hit('castAntimagic'); I(h, 0x8a32, 1);
    cp(h, r, 0x8a5e, x => x.clrtext4());
    m.w8(0x3bdd, 0x16); m.w8(0x3bdc, 5); m.w16(0x3bd4, 0x2e47); AL(r, 5); I(h, 0x8a61, 6);
    return ddal(h, r);
  }
  hit('castHandler');
  return spellCall(h, r);
}

/** a key at one of this module's waits (`wait_`'s end has run; AL = the key); undefined = not one of them */
export function itemKey(h: Host, at: number, r: MlRegs, al: number, ret: number[] | undefined): MlStop | undefined {
  if (!WAITS.has(at)) return undefined;
  const W = ITEM_WAITS, rt = ret ?? [];
  switch (at) {
    case W.discard: return discardKey(h, r, al);
    case W.gather: return gatherKey(h, r, al);
    case W.share: return shareKey(h, r, al);
    case W.equip: return equipKey(h, r, al);
    case W.remove: return removeKey(h, r, al);
    case W.whom: return whomKey(h, r, al, rt);
    case W.trade: return tradeKey(h, r, al);
    case W.tradeItem: return tradeItemKey(h, r, al);
    case W.num: return numKey(h, r, al, rt);
    case W.numEnd: return numEndKey(h, r, al, rt);
    case W.use: return useKey(h, r, al);
    case W.castLevel: return castLevelKey(h, r, al);
    case W.castNumber: return castNumberKey(h, r, al);
    default: return castGoKey(h, r, al);
  }
}

/**
 * The main loop's key reader and command dispatch as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4; docs/mm1/remake-plan.md "Run-time ports, P4").
 *
 * Ported here (listing `wait1` 0x4CD6 / `wait_` 0x4582 / `inwait` 0x4CDC and the handlers named below; every count is read off the listing and checked against the
 * image run's clock by `mainloop.test.ts`):
 * - `wait_` 0x4582 (+ its reseed 0x45B9): a poll that finds no key is 8 instructions (or, js, mov, adc, mov, jmp; then the next poll's inc and call) and moves
 *   DS:0x3C06 by 1 and DS:0x3C07 by 3; the key's poll: or, js, inc [3C07], call 0x45B9; the reseed 29 (+1 when DS:0x3BCF ends at 0); mov al / call mygetch;
 *   the upper-casing cmp / jb (2) (+ cmp / ja when AL >= 0x61, + sub for a..z); push / call Noteoff_; mov cs:[1878], 0 (the playing flag); pop / ret.
 *   AX = the key upper-cased (AH = 0, as `mygetch` returns it), BP = 0 (the reseed's loop counter).
 * - `chkall` 0x50E3 (the party's state before the key wait `wait1`): a member whose condition byte & 0xE1 is 0 ends the scan; none -> `alldead`.
 * - `inwait`'s dispatch for the keys whose handler is ported: V `volume` 0x49F2, S / Del `searchit` 0x4A28 (nothing found, or the chest -> `search` 0x3740, chest.ts), Q (below), and every key the dispatch does not take (it goes back to `wait1`), digits past the party included. Every other key starts the image at
 *   `inwait` 0x4CDC with the registers the ported code left (X1 residue: movement, rest, bash, unlock, order, protect, view character).
 * - the key wait 0x4A19 that `volume` and an empty search share, and what its key does (`clrbtm2`, then `inwait` with it).
 * - Q: `quickr` 0x6649 (the party table: names, hit points, spell points, armour class, level, food, condition 0x694B) and its key loop 0x4D0D (Esc -> `setgraph`,
 *   `wait1`; a member digit -> the digit path 0x4D67 from the image (`viewmo`); any other key waits again).
 *
 * The state at a ported key wait is the engine's (`EventRun.ml`): the memory as the game has it when it stops to ask (the first poll's `inc [3C06]` and its `call`
 * have run, as the image run stops inside that `mykbhit`), with the registers the code there holds (handed to the image when a later key leaves the port).
 */
import type { Host } from './battle-driver.ts';
import type { CpuState } from '../x86.ts';
import { CS } from '../rules-mem.ts';
import { SOUND } from './sound.ts';
import type { Scr } from '../screen.ts';
import { mforward, mback, turn, bash, unlock, order, protect, rest, eKey, EK_WAITS } from './explore-keys.ts';
import { viewmo, sheetKey, sheetQuickKey, SHEET_WAITS } from './sheet.ts';
import { itemKey } from './sheet-items.ts';
import { search, chestKey } from './chest.ts';
import { castKey } from './cast.ts';
import { svcKey } from './services.ts';
import { ovrKey, isOverlayWait } from './ovr-rt.ts';

/** the registers ported code tracks; `sp` = the stack pointer when it is not the main loop's (an image run stopped deeper: load.ts writes it into the overlay's data) */
export type MlRegs = { ax: number; bx: number; cx: number; dx: number; si: number; di: number; bp: number; sp?: number };
export const zeroRegs = (): MlRegs => ({ ax: 0, bx: 0, cx: 0, dx: 0, si: 0, di: 0, bp: 0 });

/** the key waits this module holds as engine state: the return address of their `call wait_` (what `waitOf` reports) */
export const ML_WAITS = { shared: 0x4a1c, quickref: 0x4d10 } as const;
/** the image entry for a key the ported dispatch does not take, and the chest flow */
export const INWAIT = 0x4cdc, SEARCH = 0x3740, ALLDEAD = 0x6555;

/** the instructions of `wait_`'s key poll from its `mykbhit` call to the end of its `Noteoff_` call (`battle-costs.ts` measured 39..40 for upper-case keys:
 *  or, js, inc, call (4), the reseed (29, +1 when the seed byte ends at 0), mov / call mygetch (2), the case test, push / call (2)) */
export function waitKeyInsns(raw: number, seedZero: boolean): number {
  const k = raw & 0xff;
  return 37 + (seedZero ? 1 : 0) + (k < 0x61 ? 2 : k > 0x7a ? 4 : 5);
}
const up = (k: number) => (k >= 0x61 && k <= 0x7a ? k - 0x20 : k);

/** 0x45B9: the seed bytes from the poll counters and the old seed; true when the last seed byte ended at 0 (and was set to 1) */
export function reseed(m: Host['m']): boolean {
  m.w8(0x3bca, m.r8(0x3c06)); m.w8(0x3bcd, m.r8(0x3c07)); m.w8(0x3bcb, m.r8(0x3bd0)); m.w8(0x3bcc, m.r8(0x3bcf));
  for (let bp = 4; bp > 0; bp--) m.w8(0x3bce + bp, m.r8(0x3bca + bp));
  if (m.r8(0x3bcf) !== 0) return false;
  m.w8(0x3bcf, 1);
  return true;
}

/** `wait_` from its entry to the first poll's `mykbhit` call (inc [3C06], call): where the game stops to ask */
export function waitBegin(h: Host): void {
  h.m.w8(0x3c06, h.m.r8(0x3c06) + 1);
  h.charge(2);
}
/** `wait_` from the first poll's `mykbhit` (the stop) to its return, for `key` after `polls` polls without one; `onKey` = the `mygetch` call (the step's sound
 *  origin). Returns AL (AX = AL, BP = 0). */
export function waitEnd(h: Host, key: number, polls: number, onKey?: () => void): number {
  const m = h.m, s = h.sink;
  for (let i = 0; i < polls; i++) {
    s.polls(1); h.charge(6);
    m.w8(0x3c07, m.r8(0x3c07) + 3);
    m.w8(0x3c06, m.r8(0x3c06) + 1); h.charge(2);
  }
  s.polls(1); h.charge(2);                                   // or, js
  m.w8(0x3c07, m.r8(0x3c07) + 1); h.charge(2);               // inc [3C07], call 0x45B9
  const z = reseed(m); h.charge(29 + (z ? 1 : 0));
  h.charge(2); onKey?.();                                    // mov al, 0; call mygetch
  h.charge(waitKeyInsns(key, false) - 37);                   // the case test: cmp, jb (+ cmp, ja; + sub)
  h.charge(2);                                               // push, call Noteoff_
  s.noteoff();
  h.charge(1); m.w8(CS + SOUND.FLAG, 0); s.stop();           // mov cs:[1878], 0
  h.charge(2);                                               // pop, ret
  return up(key & 0xff);
}

/** a screen port called from ported code: `call` (1), the port, its registers as the stub sets them (screen-ports.ts) */
export function callPort(h: Host, r: MlRegs, f: (x: Scr) => void, quiet = false): void {
  h.charge(1);
  const x = h.scr(quiet); f(x); h.charge(x.n);
  for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) if (x.out[k] !== undefined) r[k] = x.out[k]! & 0xffff;
  if (x.out.al !== undefined) r.ax = (r.ax & 0xff00) | (x.out.al & 0xff);
}

/** where ported code leaves the main loop */
export type MlStop =
  /** back at `wait1`'s key wait 0x4CD9 (`chkall` has run): the engine is exploring */
  | { t: 'idle' }
  /** a ported key wait (`ML_WAITS`), registers as they stand */
  | { t: 'wait'; at: number; regs: MlRegs; ret?: number[]; kind?: 'menu' | 'inn' | 'chest' | 'cell' | 'explore' }
  /** the image from `entry` with these registers (X1 residue); `marks` = run marks the ported code passed first (`pblanks`' 'blocked') */
  | { t: 'image'; entry: number; regs: MlRegs; kind: 'explore' | 'chest' | 'cell' | 'menu' | 'inn'; marks?: string[]; /** a generated handler's gate exit: the run goes on from this CPU state (stack included) */ cpu?: CpuState }
  /** `jmp draw` 0xF45: the engine's arrival (the `draw` port, then `stclr` from the image) */
  | { t: 'draw' }
  /** `chkall` found nobody able: `alldead` (dead.ts) */
  | { t: 'dead' }
  /** rest's ageing brought a stat to 0: the game's deliberate endless loop 0x7100 (game over) */
  | { t: 'hang' }
  /** `encountr`'s `jmp encounter` 0x2F87 (arrival.ts): the battle driver */
  | { t: 'encounter' };

/** `jmp wait1` (from the dispatch's fall-through 0x4D7B or a handler) then `chkall` */
export function wait1(h: Host, r: MlRegs): MlStop {
  h.charge(1);                                               // jmp wait1
  return chkall(h, r);
}
/** `call chkall` 0x50E3 (and its return to `wait1`'s `call wait_`, where the engine's explore state is) */
export function chkall(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  h.charge(1 + 2);                                           // call chkall; mov bx, 0; mov bp, 0
  let bl = 0, bp = 0;
  for (;;) {
    m.w8(0x3bd6, m.r8(0x3ca8 + bp)); m.w8(0x3bd7, m.r8(0x3ca9 + bp));
    const di = m.r16(0x3bd6), al = m.r8((0x3f + di) & 0xffff) & 0xe1;
    h.charge(9);
    r.ax = (r.ax & 0xff00) | al; r.bp = 0x3f; r.di = di; r.bx = (r.bx & 0xff00) | bl;
    if (al === 0) { h.charge(1); return { t: 'idle' }; }   // ret
    bl = (bl + 1) & 0xff; bp = (bl << 1) & 0xff;
    r.ax = (r.ax & 0xff00) | bp; r.bp = bp; r.bx = (r.bx & 0xff00) | bl;
    h.charge(7);
    if (bl >= m.r8(0x3bc0)) { h.charge(3); return { t: 'dead' }; }   // pop, pop, jmp alldead
  }
}

/** the keys `inwait` sends elsewhere than `wait1`, in the order it compares them (CODE 0x4CDC..0x4D64) */
const CHAIN = [0x0d, 0xc8, 0xd0, 0x08, 0xcb, 0xcd, 0x51, 0x4f, 0x50, 0x52, 0x53, 0xd3, 0x42, 0x55, 0x56];

/** `inwait` 0x4CDC with AL: a ported handler, `wait1`, or the image from `inwait` */
export function inwait(h: Host, r: MlRegs): MlStop {
  const al = r.ax & 0xff;
  // movement (explore-keys.ts): the chain's compares up to the hit, then its `jmp`
  if (al === 0x0d || al === 0xc8) { h.charge(al === 0x0d ? 3 : 5); return mforward(h, r); }
  if (al === 0xd0) { h.charge(7); return mback(h, r, wait1); }
  if (al === 0x08 || al === 0xcb) { h.charge(al === 0x08 ? 9 : 11); return turn(h, r, true); }
  if (al === 0xcd) { h.charge(13); return turn(h, r, false); }
  // the other explore handlers (explore-keys.ts): order and protect are `call`ed, rest, bash and unlock `jmp`ed
  if (al === 0x4f) { h.charge(2 * 7 + 3); return order(h, r, ML); }
  if (al === 0x50) { h.charge(2 * 8 + 3); return protect(h, r, ML); }
  if (al === 0x52) { h.charge(2 * 9 + 3); return rest(h, r, ML); }
  if (al === 0x42) { h.charge(2 * 12 + 3); return bash(h, r, ML); }
  if (al === 0x55) { h.charge(2 * 13 + 3); return unlock(h, r, ML); }
  if (al === 0x56) { h.charge(2 * 14 + 2 + 1); return volume(h, r); }          // 14 misses (0x53's `je` counted as one compare), the hit, jmp
  if (al === 0x51) { h.charge(2 * 6 + 2 + 1); quickr(h, r); return quickWait(h, r); }   // 6 misses, the hit, call quickr
  if (al === 0x53) { h.charge(2 * 10 + 2 + 1); return searchit(h, r); }         // cmp 0x53, je taken, then jmp
  if (al === 0xd3) { h.charge(2 * 10 + 4 + 1); return searchit(h, r); }         // cmp 0x53 / je, cmp 0xd3 / jne
  if (CHAIN.includes(al)) return { t: 'image', entry: INWAIT, regs: r, kind: 'explore' };
  // no command key: past the chain (14 compares and the je pair: 15 x 2) to the digit test 0x4D67
  h.charge(15 * 2);
  return digit(h, r);
}
/** 0x4D67: a member's digit -> `viewmo` 0x6E40 (the character sheet, sheet.ts), anything else -> `wait1` 0x4D7B */
function digit(h: Host, r: MlRegs): MlStop {
  const al = r.ax & 0xff, d = (al - 0x31) & 0xff;
  h.charge(2);                                                                  // cmp 0x31, jb
  if (al < 0x31) return wait1(h, r);
  h.charge(5);                                                                  // stc, cmc, sbb, cmp, jae
  r.ax = (r.ax & 0xff00) | d;
  if (d >= h.m.r8(0x3bc0)) return wait1(h, r);
  r.ax = (r.ax & 0xff00) | (d + 1); h.charge(3);                                // clc; adc al, 1; jmp viewmo
  return viewmo(h, r, d + 1);
}

/** `volume` 0x49F2: the mute flag CS:0x1879 toggled (muting runs `Noteoff_`), its message, then the shared key wait */
function volume(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  m.w16(0x3bd4, 0x1fd1);
  const mute = m.r8(CS + SOUND.MUTE) ^ 1;
  m.w8(CS + SOUND.MUTE, mute);
  h.charge(3);                                               // mov word, xor cs:, je
  if (mute) { h.charge(1); h.sink.noteoff(); h.charge(1); m.w16(0x3bd4, 0x1fdc); }   // call Noteoff_, mov word
  callPort(h, r, x => x.clrbtm2());
  m.w8(0x3bc3, 0x15); m.w8(0x3bc4, 0); h.charge(2);
  callPort(h, r, x => x.ph2());
  return sharedWait(h, r);
}

/** `searchit` 0x4A28: the message, the chest left by a battle (DS:0x3C7A..0x3C7F) -> `search` 0x3740 (chest.ts), else "nothing" and the shared key wait */
function searchit(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  callPort(h, r, x => x.clrbtm2());
  m.w8(0x3bc3, 0x15); m.w8(0x3bc4, 0); m.w16(0x3bd4, 0x20b1); h.charge(3);
  callPort(h, r, x => x.ph2());
  h.charge(1); r.bx = 0;                                     // mov bx, 0
  let bl = 0;
  for (;;) {
    const al = m.r8(0x3c7a + bl);
    r.ax = (r.ax & 0xff00) | al; h.charge(3);                // mov al, or, jne
    if (al) {
      m.w16(0x3bd4, 0x20c3); h.charge(1);
      callPort(h, r, x => x.ph2());
      r.ax = (r.ax & 0xff00) | 2; h.charge(2);               // mov al, 2; call noises
      h.sink.noises(m, 2);
      h.charge(1);                                           // jmp search
      return search(h, r);
    }
    bl++; r.bx = (r.bx & 0xff00) | bl; h.charge(3);          // inc bl, cmp, jb
    if (bl >= 6) break;
  }
  m.w16(0x3bd4, 0x20bb); h.charge(1);
  callPort(h, r, x => x.ph2());
  h.charge(1);                                               // jmp 0x4A19
  return sharedWait(h, r);
}

/** 0x4A19 `call wait_` (volume's, and an empty search's): the game stops to ask */
export function sharedWait(h: Host, r: MlRegs): MlStop {
  return waitAt(h, r, ML_WAITS.shared);
}
/** `call wait_` returning to `at`: the game stops to ask */
export function waitAt(h: Host, r: MlRegs, at: number): MlStop {
  h.charge(1); waitBegin(h);
  return { t: 'wait', at, regs: r };
}
/** what the handlers in explore-keys.ts call back */
export const ML = { wait1: (h: Host, r: MlRegs) => wait1(h, r), inwait: (h: Host, r: MlRegs) => inwait(h, r), sharedWait: (h: Host, r: MlRegs) => sharedWait(h, r), waitAt: (h: Host, r: MlRegs, at: number) => waitAt(h, r, at) };

/** `prhex` 0x3FF4 (`call` included): a digit 0..9 (else '0') through `cout` */
export function prhex(h: Host, r: MlRegs, al: number, quiet = false) {
  h.charge(1 + 2);                                           // call prhex; cmp al, 0Ah; jb
  const small = (al & 0xff) < 0x0a, c = small ? (al + 0x30) & 0xff : 0;
  h.charge(small ? 1 : 2);                                   // add al, 30h | mov al, 0; jmp cout
  r.ax = (r.ax & 0xff00) | c;
  const x = h.scr(quiet); x.cout(c); h.charge(x.n);
  for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) if (x.out[k] !== undefined) r[k] = x.out[k]! & 0xffff;
  if (x.out.al !== undefined) r.ax = (r.ax & 0xff00) | (x.out.al & 0xff);
}
/** the 8 instructions that load a member word (DS:[DS:0x3BD6] + bp) into DS:0x3C14 / 0x3C15 for `pdec`, then `pdec` */
function pword(h: Host, r: MlRegs, bp: number) {
  const m = h.m, di = m.r16(0x3bd6);
  m.w8(0x3c14, m.r8((bp + di) & 0xffff)); m.w8(0x3c15, m.r8((bp + 1 + di) & 0xffff));
  r.bp = bp + 1; r.di = di; r.ax = (r.ax & 0xff00) | m.r8(0x3c15); h.charge(8);
  callPort(h, r, x => x.pdec());
}
/** 0x6A21: next row, column 0 (`call` included) */
function nextRow(h: Host, r: MlRegs) { h.m.w8(0x3bdd, h.m.r8(0x3bdd) + 1); h.m.w8(0x3bdc, 0); r.bx = 0; h.charge(1 + 4); }
const col = (h: Host, r: MlRegs, c: number) => { h.m.w8(0x3bdc, c); r.ax = (r.ax & 0xff00) | c; };

/** `quickr` 0x6649 (from its `call`'s return on: the caller counts the call) */
export function quickr(h: Host, r: MlRegs): void {
  const m = h.m, n = () => m.r8(0x3bc0);
  callPort(h, r, x => x.home());
  callPort(h, r, x => x.settext());
  m.w16(0x3bd4, 0x27c4); h.charge(1); callPort(h, r, x => x.ptext());
  nextRow(h, r);
  m.w8(0x3bba, 0); r.bx = 0; h.charge(2);
  // 0x6662: one row per member: number, name, hit points / max, spell points / max, armour class
  for (;;) {
    const bl = (m.r8(0x3bba) + 1) & 0xff; r.bx = (r.bx & 0xff00) | bl; h.charge(3);
    prhex(h, r, bl);
    m.w8(0x3bdc, m.r8(0x3bdc) + 1);
    const bx = (m.r8(0x3bba) << 1) & 0xff; r.bx = bx; h.charge(5);
    const lo = m.r8(bx + 0x3ca8), hi = m.r8(bx + 0x3ca9);
    m.w8(0x3bd6, lo); m.w16(0x3bd4, lo | (hi << 8)); m.w8(0x3bd7, hi); r.ax = lo | (hi << 8); h.charge(5);
    callPort(h, r, x => x.ptext());
    col(h, r, 0x12); h.charge(2); pword(h, r, 0x33);
    col(h, r, 0x16); r.ax = (r.ax & 0xff00) | 0x2f; h.charge(3); callPort(h, r, x => x.cout(0x2f));
    pword(h, r, 0x37);
    col(h, r, 0x1c); h.charge(2); pword(h, r, 0x2b);
    col(h, r, 0x20); r.ax = (r.ax & 0xff00) | 0x2f; h.charge(3); callPort(h, r, x => x.cout(0x2f));
    pword(h, r, 0x2d);
    col(h, r, 0x26); h.charge(2);
    { const di = m.r16(0x3bd6); m.w8(0x3c14, m.r8((0x3d + di) & 0xffff)); r.bp = 0x3d; r.di = di; r.ax = (r.ax & 0xff00) | m.r8(0x3c14); h.charge(4); callPort(h, r, x => x.pdec()); }
    const b2 = (m.r8(0x3bba) + 1) & 0xff; m.w8(0x3bba, b2); r.bx = b2; h.charge(6);
    if (b2 === n()) break;
    m.w8(0x3bdd, b2 + 2); m.w8(0x3bdc, 0); r.ax = r.ax & 0xff00; h.charge(7);
  }
  // 0x6747: one row per member: number, name, food, condition
  m.w8(0x3bdd, 9); m.w8(0x3bdc, 0); m.w8(0x3bba, 0); r.ax = r.ax & 0xff00; r.bx = 0; h.charge(6);
  for (;;) {
    const bl = (m.r8(0x3bba) + 1) & 0xff; r.bx = bl; h.charge(4);
    prhex(h, r, bl);
    m.w8(0x3bdc, m.r8(0x3bdc) + 1);
    const bx = (m.r8(0x3bba) << 1) & 0xff; r.bx = bx; h.charge(5);
    m.w8(0x3bd6, m.r8(bx + 0x3ca8)); m.w8(0x3bd7, m.r8(bx + 0x3ca9)); m.w16(0x3bd4, 0x2795); r.ax = (r.ax & 0xff00) | m.r8(0x3bd7); h.charge(5);
    callPort(h, r, x => x.ptext());
    m.w8(0x3bdc, m.r8(0x3bdc) + 1);
    { const di = m.r16(0x3bd6); m.w8(0x3c14, m.r8((0x3e + di) & 0xffff)); r.bp = 0x3e; r.di = di; r.ax = (r.ax & 0xff00) | m.r8(0x3c14); h.charge(5); callPort(h, r, x => x.pdec()); }
    col(h, r, 0x0c); h.charge(2);
    h.charge(1); condText(h, r);
    nextRow(h, r);
    const b2 = (m.r8(0x3bba) + 1) & 0xff; m.w8(0x3bba, b2); r.bx = b2; h.charge(6);
    if (b2 >= n()) break;
  }
  m.w8(0x3bdd, 0x15); col(h, r, 0x0c); m.w16(0x3bd4, 0x27ed); h.charge(5); callPort(h, r, x => x.ptext());
  r.ax = (r.ax & 0xff00) | n(); h.charge(1); prhex(h, r, n());
  m.w16(0x3bd4, 0x27f3); h.charge(1); callPort(h, r, x => x.ptext());
  m.w8(0x3bdd, 0x17); col(h, r, 0x0c); m.w16(0x3bd4, 0x27fd); h.charge(5); callPort(h, r, x => x.ptext());
  h.charge(1);                                               // ret
}
/** 0x694B (its `call` counted by the caller): the member's condition (DS:[DS:0x3BD6] + 0x3F) as words */
export function condText(h: Host, r: MlRegs): void {
  // its printing is screen furniture (the runtime's FURNITURE range 0x67EF..0x6DEB): not in the message log
  const m = h.m, text = (at: number) => { m.w16(0x3bd4, at); h.charge(1); callPort(h, r, x => x.ptext(), true); };
  text(0x2743);
  m.w8(0x3bdc, m.r8(0x3bdc) + 1);
  const di = m.r16(0x3bd6), al = m.r8((0x3f + di) & 0xffff);
  m.w8(0x3bb8, al); r.bp = 0x3f; r.di = di; r.ax = (r.ax & 0xff00) | al; h.charge(7);
  if (al === 0) { text(0x268c); h.charge(1); return; }
  h.charge(2);                                               // or, jns
  let v = al;
  const shl = () => { const cf = (v >> 7) & 1; v = (v << 1) & 0xff; return cf; };
  if (al & 0x80) {
    h.charge(2);                                             // cmp 0FFh, jne
    if (al === 0xff) { text(0x26e4); h.charge(2); return; }  // jmp 0x6971, ret
    shl(); const c6 = shl(); h.charge(3); if (c6) text(0x26ef);
    const c5 = shl(); h.charge(2); if (c5) text(0x26f5);
  } else {
    shl(); const c6 = shl(); h.charge(3); if (c6) text(0x26fc);
    for (const at of [0x2709, 0x2714, 0x271e, 0x2728, 0x2732, 0x273b]) { const c = shl(); h.charge(2); if (c) text(at); }
    h.charge(1);                                             // jmp 0x69A7
  }
  m.w8(0x3bb8, v);
  m.w8(0x3bdc, m.r8(0x3bdc) - 1); r.ax = (r.ax & 0xff00) | 0x20; h.charge(2);
  callPort(h, r, x => x.cout(0x20), true);
  h.charge(2);                                               // jmp 0x6971, ret
}
/** 0x4D0D `call wait_` after the quick reference: the game stops to ask */
function quickWait(h: Host, r: MlRegs): MlStop {
  h.charge(1); waitBegin(h);
  return { t: 'wait', at: ML_WAITS.quickref, regs: r };
}

/** the key at a ported wait: `wait_`'s end, then what the code after it does */
export function mlKey(h: Host, at: number, r: MlRegs, key: number, polls: number, onKey?: () => void, ret?: number[], kind?: string): MlStop {
  return cellKind(mlKeyAt(h, at, r, key, polls, onKey, ret, kind), kind);
}
/** a run from a special cell stays a 'cell' event up to its end (the image run's kind), main-loop waits included */
export function cellKind(s: MlStop, kind?: string): MlStop {
  if (kind === 'cell' && s.t === 'wait' && (!s.kind || s.kind === 'explore')) s.kind = 'cell';
  return s;
}
function mlKeyAt(h: Host, at: number, r: MlRegs, key: number, polls: number, onKey?: () => void, ret?: number[], kind?: string): MlStop {
  const al = waitEnd(h, key, polls, onKey);
  r.ax = al; r.bp = 0;
  // rest's "can't rest here" and "rested" waits run the same code as the shared one (store the key, `clrbtm2`, `inwait`)
  if (at === ML_WAITS.shared || at === EK_WAITS.restNo || at === EK_WAITS.rested) {
    const m = h.m;
    m.w8(0x3bb8, al); h.charge(1);                           // mov [3BB8], al
    callPort(h, r, x => x.clrbtm2());
    r.ax = (r.ax & 0xff00) | m.r8(0x3bb8); h.charge(2);      // mov al, [3BB8]; jmp inwait
    return inwait(h, r);
  }
  if (at === ML_WAITS.quickref) {
    h.charge(2);                                             // cmp 1Bh, jne
    if (al === 0x1b) { callPort(h, r, x => x.setgraph()); return wait1(h, r); }
    h.charge(2);                                             // cmp 31h, jb
    if (al < 0x31) return quickWait(h, r);
    h.charge(5);                                             // push, sub, cmp, pop, jae
    if (((al - 0x31) & 0xff) >= h.m.r8(0x3bc0)) return quickWait(h, r);
    h.charge(1);                                             // jmp 0x4D67: the digit path (`viewmo`)
    return digit(h, r);
  }
  // P5: a key wait inside a generated special-cell handler (overlay code: ovr-rt.ts)
  if (isOverlayWait(at)) return ovrKey(h, at, r, ret, kind);
  if (at === SHEET_WAITS.sheet) return sheetKey(h, r, al, ML);
  if (at === SHEET_WAITS.quickref) return sheetQuickKey(h, r, al, ML);
  const e = eKey(h, at, r, al, ML) ?? itemKey(h, at, r, al, ret) ?? chestKey(h, at, r, al, ret) ?? castKey(h, at, r, al) ?? svcKey(h, at, r, al, kind);
  if (e) return e;
  throw new Error(`main loop: no ported wait at ${at.toString(16)}`);
}

/** a key at `wait1`'s wait 0x4CD9 (the engine's explore state): `call wait_`, then `inwait` */
export function idleKey(h: Host, key: number, polls: number, onKey?: () => void): MlStop {
  const r = zeroRegs();                                      // a run from 0x4CD9 starts with the registers cleared (the image path's `script` at `wait1`)
  h.charge(1); waitBegin(h);
  return mlKey0(h, r, key, polls, onKey);
}
function mlKey0(h: Host, r: MlRegs, key: number, polls: number, onKey?: () => void): MlStop {
  const al = waitEnd(h, key, polls, onKey);
  r.ax = al; r.bp = 0;
  return inwait(h, r);
}

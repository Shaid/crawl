/**
 * The arrival's tail and what it leads to outside a special cell, as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, sixth piece; docs/mm1/remake-plan.md
 * "Run-time ports, P4 sixth piece"):
 * - `stclr` 0x11D3 (after `draw`, or `pblanks`): a special cell (bit 7 of DS:0x3C10) -> `special` 0xD2E from the image (the overlay dispatcher and its handler: X1,
 *   phase P5); else the wandering-encounter flag DS:0x3C18 -> `encountr`; else `wait1` (`chkall`, the main loop's key wait).
 * - `encountr` 0x45FD (from `stclr`, or rest's ambush): `dosound(1)`, three `ph2` lines, `jmp encounter` 0x2F87 (the battle driver, battle-driver.ts).
 * - the door trap `trap` 0x3749 (bash, unlock): DS:0x193E, 0x3A86: the trap's effect 0x3D65 (its message picked by `random(11)` from the list at DS:0x1B0D, its
 *   strength from the door's level DS:0x3C79, the effect and protection tables DS:0x1ACE / 0x1AD9 / 0x1AE4 / 0x1AEF / 0x1AFA, each member's share 0x3EA0: halved for
 *   all but the victim, by the protection, by a saving roll on endurance + level; hit points, the down and dead bits, the condition), the pause 0x3FEA (8 x DS:0x1938
 *   `machdelay` units), `clrtext4`, `chkall` (nobody able -> the death screen), `resgrph` 0x45F7 (`pnames`, `jmp draw`: the engine's arrival).
 * Every block is the listing's (mm.lst) with its instruction count (`I(h, address, count)`), checked against the image run by `arrival.test.ts`.
 */
import type { Host } from './battle-driver.ts';
import { callPort, chkall, wait1, type MlRegs, type MlStop } from './mainloop.ts';
import { rnd } from './explore-keys.ts';
import { special } from './ovr-rt.ts';
import type { Scr } from '../screen.ts';

/** the image entry of a special cell: `special` 0xD2E (the overlay dispatcher) */
export const SPECIAL = 0xd2e;

/** tests: a block hook and how often each branch ran */
export const arrDbg: { on?: (a: number, n: number) => void; extra?: { at: number; n: number } } = {};
export const arrCover: Record<string, number> = {};
const hit = (k: string) => { arrCover[k] = (arrCover[k] ?? 0) + 1; };
function I(h: Host, a: number, n: number) { arrDbg.on?.(a, n); h.charge(n + (arrDbg.extra?.at === a ? arrDbg.extra.n : 0)); }
const AL = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
const BL = (r: MlRegs, v: number) => { r.bx = (r.bx & 0xff00) | (v & 0xff); };
function cp(h: Host, r: MlRegs, a: number, f: (x: Scr) => void) { I(h, a, 0); callPort(h, r, f); }

/** `stclr` 0x11D3 (reached by `jmp`); `kind` = what an image hand-off is logged as (the arrival's 'cell', a refused step's 'explore') */
export function stclr(h: Host, r: MlRegs, kind: 'cell' | 'explore'): MlStop {
  const m = h.m;
  m.w8(0x3c19, 0);
  const c = m.r8(0x3c10), al = (c << 1) & 0xff; AL(r, al); I(h, 0x11d3, 5);   // mov al, 0; mov [3C19], al; mov al, [3C10]; shl al, 1; jae
  // P5: the overlay's dispatcher and handler as generated TypeScript (ovr-rt.ts); the image only for a gate or a handler not generated
  if (c & 0x80) { hit('special'); I(h, 0x11df, 1); return special(h, r, kind) ?? { t: 'image', entry: SPECIAL, regs: r, kind }; }
  const f = m.r8(0x3c18); AL(r, f); I(h, 0x11e2, 3);         // mov al, [3C18]; or al, al; je
  if (f) {
    hit('wander');
    m.w8(0x3c19, m.r8(0x3c19) + 1); m.w8(0x3c18, 0); AL(r, 0); I(h, 0x11e9, 4);   // inc [3C19]; mov al, 0; mov [3C18], al; jmp encountr
    return encountr(h, r);
  }
  hit('idle');
  return wait1(h, r);                                        // jmp wait1 (counted there)
}

/** `encountr` 0x45FD (reached by `jmp`): the sound, the three lines, then the battle driver at `encounter` 0x2F87 */
export function encountr(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('encountr');
  r.ax = 1; I(h, 0x45fd, 2); h.sink.dosound(m, 1);           // mov ax, 1; call dosound
  m.w16(0x3bd4, 0x1ee0); m.w8(0x3bc4, 9); m.w8(0x3bc3, 7); I(h, 0x4603, 3); callPort(h, r, x => x.ph2());
  m.w16(0x3bd4, 0x2116); m.w8(0x3bc4, 9); m.w8(0x3bc3, 6); I(h, 0x4616, 3); callPort(h, r, x => x.ph2());
  m.w8(0x3bc4, 9); m.w8(0x3bc3, 8); I(h, 0x4629, 2); callPort(h, r, x => x.ph2());
  I(h, 0x4636, 1);                                           // jmp encounter
  return { t: 'encounter' };
}

/** `trap` 0x3749 (reached by `jmp`; the victim in DS:0x3BD6, the door's level in DS:0x3C79) */
export function trap(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('trap');
  r.ax = 0x3ca8; m.w16(0x193e, 0x3ca8); I(h, 0x3749, 3);    // mov ax, 3CA8h; mov [193E], ax; jmp 0x3A86
  I(h, 0x3a86, 1); trapEffect(h, r);                             // call 0x3D65
  cp(h, r, 0x3a89, x => x.clrtext4());
  const c = chkall(h, r);                                    // call chkall (its `call` and `ret` counted there)
  if (c.t === 'dead') { hit('trapDead'); return c; }
  I(h, 0x3a8f, 1);                                           // jmp resgrph
  callPort(h, r, x => x.pnames());                           // 0x45F7 call pnames
  I(h, 0x45fa, 1);                                           // jmp draw
  return { t: 'draw' };
}

/** 0x3D65 (its `call` counted by the caller): the door's and the chest's trap */
export function trapEffect(h: Host, r: MlRegs) {
  const m = h.m;
  callPort(h, r, x => x.clrtext4());
  m.w8(0x3bc3, 0x15); m.w8(0x3bc4, 0); m.w16(0x3bd4, 0x1b0d); r.bp = 0; AL(r, 0x0b); I(h, 0x3d68, 7);
  const v = rnd(h, r, 0x0b);
  m.w8(0x3bba, v); r.bx = v; I(h, 0x3d80, 3);                // mov [3BBA], al; mov bl, al; mov bh, 0
  // the v-th message of the list: skip v - 1 strings ended by 0xFF
  for (let bl = v; ;) {
    bl = (bl - 1) & 0xff; BL(r, bl); I(h, 0x3d87, 2);        // dec bl; je
    if (bl === 0) break;
    for (;;) {
      m.w16(0x3bd4, (m.r16(0x3bd4) + 1) & 0xffff);
      const di = m.r16(0x3bd4), c = m.r8(di); r.di = di; AL(r, c); I(h, 0x3d8b, 5);   // inc word [3BD4]; mov di; mov al, [bp+di]; cmp al, 0FFh; jne
      if (c === 0xff) break;
    }
    m.w16(0x3bd4, (m.r16(0x3bd4) + 1) & 0xffff); I(h, 0x3d99, 2);                     // inc word [3BD4]; jmp 0x3D87
  }
  callPort(h, r, x => x.ph2());                              // 0x3D9F
  // the victim, and the trap's strength: 4 doubled by the door's level (bl = level: 1 -> 4, 2 -> 8, 3 -> 8, 4 -> 16 ...)
  m.w8(0x1b04, m.r8(0x3bd6)); m.w8(0x1b05, m.r8(0x3bd7));
  let al = 4, bl = m.r8(0x3c79); r.bx = bl; I(h, 0x3da2, 9);
  if (bl !== 0) {
    for (;;) {
      bl = (bl - 1) & 0xff; I(h, 0x3dba, 2);
      if (bl === 0) break;
      al = (al << 1) & 0xff; bl = (bl - 1) & 0xff; I(h, 0x3dbe, 3);
      if (bl === 0) break;
    }
    BL(r, bl);
  }
  AL(r, al); m.w8(0x1b09, al); I(h, 0x3dc4, 2);              // mov [1B09], al; clc
  rnd(h, r, al);
  const n9 = m.r8(0x1b09); I(h, 0x3dcb, 1);                  // mov al, [1B09]
  const v2 = rnd(h, r, n9);
  const dmg = (v2 + m.r8(0x1b09)) & 0xff; m.w8(0x1b09, dmg); AL(r, dmg); I(h, 0x3dd1, 3);
  // the effect byte (DS:0x1ACE + kind) and the condition it sets by level (DS:0x1AD9 / 0x1AE4 / 0x1AEF)
  const bx = (m.r8(0x3bba) - 1) & 0xff; r.bx = bx;
  m.w8(0x1b07, m.r8(bx + 0x1ace));
  const lv = m.r8(0x3c79); AL(r, lv); I(h, 0x3dd9, 8);
  let cond: number;
  if (lv < 2) { cond = 0; I(h, 0x3e0c, 1); }
  else { I(h, 0x3def, 2);
    if (lv < 6) { cond = m.r8(bx + 0x1ad9); I(h, 0x3e05, 2); }
    else { I(h, 0x3df3, 2);
      if (lv < 0x0a) { cond = m.r8(bx + 0x1ae4); I(h, 0x3dfe, 2); } else { cond = m.r8(bx + 0x1aef); I(h, 0x3df7, 2); } } }
  AL(r, cond);
  m.w8(0x1b06, cond); r.ax = 0x3ca8; m.w16(0x193c, 0x3ca8);
  const k = m.r8(0x3bba); r.bx = k; I(h, 0x3e0e, 7);         // mov [1B06], al; mov ax, 3CA8h; mov [193C], ax; mov bl, [3BBA]; mov bh, 0; cmp bl, 7; jae
  // the protection that counts against it (DS:0x1AFA + index -> the party's DS:0x3C95 + slot): halves the damage on a roll under it
  let pi: number | undefined;
  if (k < 7) {
    const c6 = m.r8(0x1b06); AL(r, c6); I(h, 0x3e22, 3);
    if (c6 === 0x10) { pi = 0; r.bx = 0; I(h, 0x3e30, 2); }
    else { I(h, 0x3e29, 2);
      if (c6 === 0x20) { pi = 1; r.bx = 1; I(h, 0x3e36, 2); } else I(h, 0x3e2d, 1); }
  } else { pi = (k - 5) & 0xff; BL(r, pi); I(h, 0x3e3c, 5); }
  let saved = false;
  if (pi !== undefined) {
    const slot = m.r8((pi + 0x1afa) & 0xffff), pv = m.r8(slot + 0x3c95); r.bx = slot; AL(r, pv); I(h, 0x3e46, 6);
    if (pv) {
      m.w8(0x1b01, pv); AL(r, 0x64); I(h, 0x3e56, 2);
      const roll = rnd(h, r, 0x64); I(h, 0x3e5e, 2);
      if (roll < m.r8(0x1b01)) {
        hit('trapProtected'); saved = true;
        m.w8(0x1b09, m.r8(0x1b09) >> 1); m.w8(0x1b0b, 1); m.w8(0x1b0c, 1); AL(r, 1); I(h, 0x3e64, 5);
      }
    }
  }
  if (!saved) { m.w8(0x1b0c, 0); m.w8(0x1b0b, 0); AL(r, 0); I(h, 0x3e73, 3); }
  // each member
  let n = m.r8(0x3bc0); r.bx = n; I(h, 0x3e7b, 2);
  for (;;) {
    m.w8(0x1b0a, m.r8(0x1b09)); AL(r, m.r8(0x1b09)); I(h, 0x3e81, 2);
    I(h, 0x3e87, 1); member(h, r);
    m.w16(0x193c, (m.r16(0x193c) + 2) & 0xffff); m.w8(0x1b0c, m.r8(0x1b0b)); AL(r, m.r8(0x1b0b));
    n = (n - 1) & 0xff; BL(r, n); I(h, 0x3e8a, 5);
    if (n === 0) break;
  }
  // the pause 0x3FEA: 8 x DS:0x1938 units
  r.bx = 8; I(h, 0x3e99, 1);
  I(h, 0x3e9c, 1);
  const units = (8 * m.r16(0x1938)) & 0xffff; r.ax = units; I(h, 0x3fea, 2);
  I(h, 0x3ff0, 1); h.machdelay(units);
  I(h, 0x3ff3, 1); I(h, 0x3e9f, 1);                          // ret; ret
}

/** 0x3EA0 (its `call` counted): the member at DS:[DS:0x193C] takes DS:0x1B0A, less by the rolls */
function member(h: Host, r: MlRegs) {
  const m = h.m;
  const di0 = m.r16(0x193c), ptr = m.r16(di0); m.w16(0x3bd6, ptr); r.di = di0; r.ax = ptr; I(h, 0x3ea0, 5);   // mov di; mov ax, [di]; mov [3BD6], ax; cmp al, [1B05]; jne
  // (the game compares the pointer's low byte with the victim's high byte, then the low bytes: the victim keeps the whole share only when both hold, which no
  // party copy's address (DS:0x45FC + 0x80 x i) allows: every member, the victim too, takes half; code grade)
  let victim = false;
  if ((ptr & 0xff) === m.r8(0x1b05)) { AL(r, m.r8(0x3bd6)); I(h, 0x3eaf, 3); victim = m.r8(0x3bd6) === m.r8(0x1b04); }
  if (!victim) { m.w8(0x1b0a, m.r8(0x1b0a) >> 1); I(h, 0x3eb8, 1); } else hit('trapVictim');
  const D = () => m.r16(0x3bd6);
  // the member's own resistance to the trap's kind (DS:0x1B07 = an offset into the record): a roll under it halves again
  const o = m.r8(0x1b07); r.bp = o; I(h, 0x3ebc, 3);
  if (o) {
    const res = m.r8((o + D()) & 0xffff); r.di = D(); AL(r, res); I(h, 0x3ec6, 4);
    if (res) {
      m.w8(0x1b08, res); AL(r, 0x64); I(h, 0x3ed0, 2);
      const roll = rnd(h, r, 0x64); I(h, 0x3ed8, 2);
      if (roll < m.r8(0x1b08)) { hit('trapResisted'); m.w8(0x1b0a, m.r8(0x1b0a) >> 1); m.w8(0x1b0c, m.r8(0x1b0c) + 1); I(h, 0x3ede, 2); }
    }
  }
  // the saving roll: endurance + level against random(that + 20)
  const sv = (m.r8((0x22 + D()) & 0xffff) + m.r8((0x24 + D()) & 0xffff)) & 0xff; m.w8(0x1b02, sv);
  const sv2 = (sv + 0x14) & 0xff; m.w8(0x1b03, sv2); r.bp = 0x24; r.di = D(); AL(r, sv2); I(h, 0x3ee6, 11);
  rnd(h, r, sv2);
  I(h, 0x3f05, 1);
  const roll = rnd(h, r, m.r8(0x1b03)); I(h, 0x3f0b, 2);
  if (roll < m.r8(0x1b02)) { hit('trapSaved'); m.w8(0x1b0a, m.r8(0x1b0a) >> 1); m.w8(0x1b0c, m.r8(0x1b0c) + 1); I(h, 0x3f11, 2); }
  const zero = () => { r.bp = 0x34; AL(r, 0); m.w8((0x33 + D()) & 0xffff, 0); m.w8((0x34 + D()) & 0xffff, 0); r.di = D(); I(h, 0x3f26, 9); I(h, 0x3fe9, 1); };
  const down = () => { const c = m.r8((0x3f + D()) & 0xffff) | 0x40; m.w8((0x3f + D()) & 0xffff, c); r.bp = 0x3f; AL(r, c); I(h, 0x3f67, 7); zero(); };
  const c = m.r8((0x3f + D()) & 0xffff); r.bp = 0x3f; r.di = D(); AL(r, c); I(h, 0x3f19, 5);
  if (c & 0x80) { hit('trapAlreadyDead'); zero(); return; }
  I(h, 0x3f3f, 2);
  if (c & 0x40) { hit('trapKilled'); m.w8((0x3f + D()) & 0xffff, 0xc0); AL(r, 0xc0); I(h, 0x3f43, 4); zero(); return; }
  // hit points less the share; below zero -> down (bit 6) and 0 hit points
  const hp = m.r16((0x33 + D()) & 0xffff), nh = hp - m.r8(0x1b0a);
  m.w8((0x33 + D()) & 0xffff, nh & 0xff); m.w8((0x34 + D()) & 0xffff, (nh >> 8) & 0xff); r.bp = 0x34; AL(r, (nh >> 8) & 0xff); I(h, 0x3f4d, 12);
  if (nh < 0) { hit('trapDown'); down(); return; }
  const lo = nh & 0xff; r.bp = 0x33; AL(r, lo); I(h, 0x3f7a, 5);
  if (lo === 0) {
    const hi = (nh >> 8) & 0xff; r.bp = 0x34; AL(r, hi); I(h, 0x3f87, 6);
    if (hi === 0) { hit('trapDownZero'); I(h, 0x3f96, 1); down(); return; }
  }
  // the trap's condition, unless a roll above halved the share: random(endurance + level + 20) >= endurance + level
  const c0 = m.r8(0x1b0c); AL(r, c0); I(h, 0x3f98, 3);
  if (c0) { I(h, 0x3fe9, 1); return; }
  const c6 = m.r8(0x1b06); AL(r, c6); I(h, 0x3f9f, 3);
  if (!c6) { I(h, 0x3fe9, 1); return; }
  const n2 = (m.r8(0x1b02) + 0x14) & 0xff; AL(r, n2); I(h, 0x3fa6, 3);
  const roll2 = rnd(h, r, n2); I(h, 0x3faf, 2);
  if (roll2 < m.r8(0x1b02)) { I(h, 0x3fe9, 1); return; }
  hit('trapCondition');
  AL(r, c6); I(h, 0x3fb5, 3);
  if (c6 >= 0x40) { hit('trapConditionHp'); m.w8((0x33 + D()) & 0xffff, 0); m.w8((0x34 + D()) & 0xffff, 0); r.bp = 0x34; r.di = D(); AL(r, 0); I(h, 0x3fbc, 8); }
  const cc = m.r8((0x3f + D()) & 0xffff); r.bp = 0x3f; r.di = D(); AL(r, cc); I(h, 0x3fd2, 5);
  if (cc & 0x80) { I(h, 0x3fe9, 1); return; }
  const nc = cc | c6; m.w8((0x3f + D()) & 0xffff, nc); AL(r, nc); I(h, 0x3fdf, 3);
  I(h, 0x3fe9, 1);
}

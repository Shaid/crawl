/**
 * The chest flow as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, ninth piece; docs/mm1/remake-plan.md "Run-time ports, P4").
 *
 * From `searchit`'s `jmp search` (mainloop.ts, a chest left by a battle in DS:0x3C7A..0x3C7F):
 * - `search` 0x3740 -> 0x3752: the trap chance (getod(0x30) + the chest's level DS:0x3C79 x 8, 0xFF at most), the trap decided once per chest (DS:0x3C78:
 *   0 = not yet, 1 = trapped, 2 = not), the chest's picture `treaspix`, the level's line, then the menu 0x37C4 and its key wait 0x3801.
 * - Esc 0x3A75: `clr40`, `clrtext4`, `chkall`, `resgrph` (`pnames`, `jmp draw`: the engine's arrival).
 * - 1 force 0x3BAB, 2 disarm 0x3821, 3 detect 0x3BE4: each first picks the member (0x3CC6: the only one, else the question and its key wait 0x3D06; Esc
 *   pops the call and goes back to the menu, an unable member gets the message, the pause and the question again).
 *   Force: a trapped chest springs on random(chance + 5) < chance (the chance uses AH, which the game never loads there: `shl ah, cl` on what AH holds).
 *   Disarm: thievery (+0x6C) under 100 against random(100), else against random(thievery + 5); failing springs the trap. Detect: classes 2 and 4 cannot;
 *   one spell point (+0x2B / +0x2C as a word); "magic" when items or gems are inside, "trapped" when the chest is; the pause; the menu again.
 * - The trap: arrival.ts's effect 0x3D65 (the door trap's), `chkall` (nobody able -> the death screen), then the chest opens.
 * - The chest opens 0x3864: the open picture, the gold DS:0x3C7D..0x3C7E divided by the party (0x3B49: 32-bit / 16-bit by shifts), each member's share on
 *   +0x39..+0x3B (0xFF at the top on a carry), the gems DS:0x3C7F to one member by random(party), sound 5, the pause, then the three items DS:0x3C7A..0x3C7C
 *   each to the first free slot (+0x46..+0x4B) of the first member with one (`getinfo` 0x46CB; charges random(DS:0x3CEE) when the item has them), its line,
 *   sound 5 and the pause each; an item nobody has room for is lost; then the pause 7 and the way out above.
 * Every block is the listing's (mm.lst) with its instruction count (`I(h, address, count)`), checked against the image run by `chest.test.ts`.
 */
import type { Host } from './battle-driver.ts';
import { callPort, chkall, waitBegin, type MlRegs, type MlStop } from './mainloop.ts';
import { rnd } from './explore-keys.ts';
import { trapEffect } from './arrival.ts';
import { getinf } from './sheet.ts';
import type { Scr } from '../screen.ts';

/** tests: a block hook and how often each branch ran */
export const chestDbg: { on?: (a: number, n: number) => void } = {};
export const chestCover: Record<string, number> = {};
const hit = (k: string) => { chestCover[k] = (chestCover[k] ?? 0) + 1; };
function I(h: Host, a: number, n: number) { chestDbg.on?.(a, n); h.charge(n); }
const AL = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
const BL = (r: MlRegs, v: number) => { r.bx = (r.bx & 0xff00) | (v & 0xff); };
/** a screen port `call`ed at `a` (the call counted by `callPort`) */
function cp(h: Host, r: MlRegs, a: number, f: (x: Scr) => void) { I(h, a, 0); callPort(h, r, f); }
const D = (h: Host) => h.m.r16(0x3bd6);

/** the key waits of the chest flow (return addresses of their `call wait_`): the menu, and the member pick inside 0x3CC6 (its caller's return address in `ret`) */
export const CHEST_WAITS = { menu: 0x3804, pick: 0x3d09 } as const;

/** 0x3FEA (`mov bx, n; call 0x3FEA` at `a`): `bx` x DS:0x1938 `machdelay` units */
export function pause(h: Host, r: MlRegs, a: number, bx: number) {
  const m = h.m;
  r.bx = bx; I(h, a, 2);
  const p = bx * m.r16(0x1938);
  r.ax = p & 0xffff; r.dx = (p >>> 16) & 0xffff; I(h, 0x3fea, 3);
  h.machdelay(r.ax);
  I(h, 0x3ff3, 1);
}
/** `call wait_` at `at - 3`: the game stops to ask */
function ask(h: Host, r: MlRegs, at: number, ret?: number[]): MlStop {
  I(h, at - 3, 1); waitBegin(h);
  return ret ? { t: 'wait', at, regs: r, ret, kind: 'chest' } : { t: 'wait', at, regs: r, kind: 'chest' };
}
/** 0x3B97 (its `call` counted by the caller): the line at (0x17, 0) */
function line17(h: Host, r: MlRegs) {
  const m = h.m;
  m.w8(0x3bc4, 0); m.w8(0x3bc3, 0x17); m.w16(0x3bd4, 0x19c3); AL(r, 0x17); I(h, 0x3b97, 5);
  cp(h, r, 0x3ba7, x => x.ph2());
  I(h, 0x3baa, 1);
}
/** `chkall` called inside the flow: nobody able -> the death screen */
function chk(h: Host, r: MlRegs): MlStop | undefined {
  const c = chkall(h, r);
  return c.t === 'dead' ? c : undefined;
}

/** `search` 0x3740 (reached by `searchit`'s `jmp`, counted there) */
export function search(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('search');
  r.ax = 0x3ca8; m.w16(0x193e, 0x3ca8); I(h, 0x3740, 3);
  // 0x3752: the trap chance
  const ah = (m.r8(0x3c79) << 3) & 0xff; r.ax = (ah << 8) | (r.ax & 0xff); r.cx = 3; I(h, 0x3752, 3);
  const bx = r.bx; r.bx = 0x30; I(h, 0x375b, 2);
  cp(h, r, 0x375f, x => x.getod(0x30));
  r.bx = bx;
  const sum = (r.ax & 0xff) + ((r.ax >> 8) & 0xff); AL(r, sum); I(h, 0x3762, 4);
  if (sum > 0xff) { AL(r, 0xff); I(h, 0x3768, 1); }
  m.w8(0x1acd, r.ax & 0xff);
  const t = m.r8(0x3c78); AL(r, t); I(h, 0x376a, 4);
  if (!t) {
    AL(r, 0x64); I(h, 0x3774, 1);
    const v = rnd(h, r, 0x64); I(h, 0x3779, 2);
    if (v < m.r8(0x1acd)) { hit('trapped'); m.w8(0x3c78, 1); AL(r, 1); I(h, 0x3787, 2); }
    else { m.w8(0x3c78, 2); AL(r, 2); I(h, 0x377f, 3); }
  }
  // 0x378C: the closed chest's picture, its level's line (0x1A3D + 13 x level)
  const lv = m.r8(0x3c79); AL(r, lv); r.bx = 2; I(h, 0x378c, 4);
  if (lv < 2) { r.bx = 4; I(h, 0x3796, 1); }
  const pic = r.bx;
  cp(h, r, 0x3799, x => x.treaspix(pic));
  m.w8(0x3bc3, 0x0f); m.w8(0x3bc4, 8); m.w16(0x3bd4, 0x1a3d);
  const lv2 = m.r8(0x3c79); AL(r, lv2); I(h, 0x379c, 8);
  if (lv2) {
    r.bx = lv2; I(h, 0x37b3, 2);
    for (let bl = lv2; bl; ) { m.w16(0x3bd4, (m.r16(0x3bd4) + 0x0d) & 0xffff); bl = (bl - 1) & 0xff; BL(r, bl); I(h, 0x37b7, 4); }
  }
  cp(h, r, 0x37c1, x => x.ph2());
  return menu(h, r);
}

/** 0x37C4: the menu (its three lines and the key wait) */
function menu(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  cp(h, r, 0x37c4, x => x.clrtext4());
  m.w8(0x3bc3, 0x15); m.w8(0x3bc4, 1); m.w16(0x3bd4, 0x197c); AL(r, 1); I(h, 0x37c7, 5);
  cp(h, r, 0x37d7, x => x.ph2());
  m.w8(0x3bc3, m.r8(0x3bc3) + 1); m.w8(0x3bc4, 0x14); m.w16(0x3bd4, 0x199a); AL(r, 0x14); I(h, 0x37da, 4);
  cp(h, r, 0x37e9, x => x.ph2());
  m.w8(0x3bc3, m.r8(0x3bc3) + 1); I(h, 0x37ec, 2);
  line17(h, r);
  m.w8(0x3bc4, 0x14); m.w16(0x3bd4, 0x19ae); AL(r, 0x14); I(h, 0x37f3, 3);
  cp(h, r, 0x37fe, x => x.ph2());
  return ask(h, r, CHEST_WAITS.menu);
}
function menuKey(h: Host, r: MlRegs, al: number): MlStop {
  I(h, 0x3804, 2);
  if (al === 0x1b) { hit('esc'); I(h, 0x3808, 1); return leave(h, r); }
  I(h, 0x380b, 2); if (al < 0x31) return ask(h, r, CHEST_WAITS.menu);
  I(h, 0x380f, 2); if (al >= 0x34) return ask(h, r, CHEST_WAITS.menu);
  I(h, 0x3813, 2); if (al === 0x31) { hit('force'); I(h, 0x3817, 1); I(h, 0x3bab, 1); return pick(h, r, [0x3bae]); }
  I(h, 0x381a, 2); if (al === 0x32) { hit('disarm'); I(h, 0x3821, 1); return pick(h, r, [0x3824]); }
  hit('detect'); I(h, 0x381e, 1); I(h, 0x3be4, 1);
  return pick(h, r, [0x3be7]);
}

/** 0x3CC6 (its `call` counted by the caller; `ret` = its return address): which member */
function pick(h: Host, r: MlRegs, ret: number[]): MlStop {
  const m = h.m;
  const n = m.r8(0x3bc0); AL(r, n); I(h, 0x3cc6, 3);
  if (n === 1) {
    m.w8(0x3bd6, m.r8(0x3ca8)); m.w8(0x3bd7, m.r8(0x3ca9)); AL(r, m.r8(0x3ca9)); I(h, 0x3ccd, 5);
    return picked(h, r, ret[0]);
  }
  cp(h, r, 0x3cda, x => x.clrtext4());
  m.w8(0x3bc3, 0x15); m.w8(0x3bc4, 0x0a); m.w16(0x3bd4, 0x1a2a); AL(r, 0x0a); I(h, 0x3cdd, 5);
  cp(h, r, 0x3ced, x => x.ph2());
  const c = (m.r8(0x3bc0) + 0x30) & 0xff; AL(r, c); I(h, 0x3cf0, 3);
  cp(h, r, 0x3cf6, x => x.ph2one(c));
  AL(r, 0x27); I(h, 0x3cf9, 1); cp(h, r, 0x3cfb, x => x.ph2one(0x27));
  AL(r, 0x3f); I(h, 0x3cfe, 1); cp(h, r, 0x3d00, x => x.ph2one(0x3f));
  I(h, 0x3d03, 1); line17(h, r);
  return ask(h, r, CHEST_WAITS.pick, ret);
}
function pickKey(h: Host, r: MlRegs, al: number, ret: number[]): MlStop {
  const m = h.m;
  I(h, 0x3d09, 2);
  if (al === 0x1b) { hit('pickEsc'); r.ax = ret[0] ?? 0; I(h, 0x3d0d, 2); return menu(h, r); }   // pop ax (the call's return address); jmp 0x37C4
  I(h, 0x3d11, 2); if (al < 0x31) return ask(h, r, CHEST_WAITS.pick, ret);
  const k = (al - 0x31) & 0xff; AL(r, k); I(h, 0x3d15, 5);
  if (k >= m.r8(0x3bc0)) return ask(h, r, CHEST_WAITS.pick, ret);
  const bx = (k << 1) & 0xff; r.bx = bx;
  m.w8(0x3bd6, m.r8(bx + 0x3ca8)); m.w8(0x3bd7, m.r8(bx + 0x3ca9));
  const c = m.r8((0x3f + D(h)) & 0xffff) & 0xe1; r.bp = 0x3f; r.di = D(h); AL(r, c); I(h, 0x3d1f, 12);
  if (!c) { I(h, 0x3d64, 1); return picked(h, r, ret[0]); }
  hit('pickUnable');
  AL(r, 2); I(h, 0x3d40, 2); h.sink.noises(m, 2);
  cp(h, r, 0x3d45, x => x.clrtext4());
  m.w16(0x3bd4, 0x1a12); m.w8(0x3bc3, 0x16); m.w8(0x3bc4, 3); AL(r, 3); I(h, 0x3d48, 5);
  cp(h, r, 0x3d58, x => x.ph2());
  pause(h, r, 0x3d5b, 4);
  I(h, 0x3d61, 1);
  return pick(h, r, ret);
}
/** the pick's `ret`: on to its caller */
function picked(h: Host, r: MlRegs, ret: number): MlStop {
  if (ret === 0x3bae) return force(h, r);
  if (ret === 0x3824) return disarm(h, r);
  return detect(h, r);
}

/** 0x3BAE: force it open */
function force(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  const t = m.r8(0x3c78); AL(r, t); I(h, 0x3bae, 3);
  if (t !== 1) { I(h, 0x3bb5, 1); return open(h, r); }
  // 0x3BB8: `clc; mov al, [3C79]; mov cx, 3; shl ah, cl` (AH, not AL: the level is loaded into AL and overwritten by getod)
  AL(r, m.r8(0x3c79)); r.cx = 3;
  const ah = (((r.ax >> 8) & 0xff) << 3) & 0xff; r.ax = (ah << 8) | (r.ax & 0xff); I(h, 0x3bb8, 4);
  const bx = r.bx; r.bx = 0x30; I(h, 0x3bc1, 2);
  let cf = 0;
  cp(h, r, 0x3bc5, x => { x.getod(0x30); cf = x.out.f?.[0] ?? 0; });
  r.bx = bx;
  const ch = ((r.ax & 0xff) + ah + cf) & 0xff;
  m.w8(0x3bba, ch); AL(r, (ch + 5) & 0xff); I(h, 0x3bc8, 6);
  const v = rnd(h, r, (ch + 5) & 0xff); I(h, 0x3bd5, 2);
  if (v < m.r8(0x3bba)) { const d = spring(h, r, 0x3bdb); if (d) return d; }
  I(h, 0x3be1, 1);
  return open(h, r);
}
/** `call 0x3D65` (the trap's effect) at `a`, then `call chkall` */
function spring(h: Host, r: MlRegs, a: number): MlStop | undefined {
  hit('sprung');
  I(h, a, 1); trapEffect(h, r);
  return chk(h, r);
}
/** 0x3824: disarm */
function disarm(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  const t = m.r8(0x3c78); AL(r, t); I(h, 0x3824, 3);
  if (t !== 1) return open(h, r);
  const sk = m.r8((0x6c + D(h)) & 0xffff); m.w8(0x1acc, sk); r.bp = 0x6c; r.di = D(h); AL(r, sk); I(h, 0x382b, 6);
  if (sk < 0x64) {
    AL(r, 0x64); I(h, 0x383b, 1);
    const v = rnd(h, r, 0x64); I(h, 0x3840, 2);
    if (v < m.r8(0x1acc)) { hit('disarmed'); return open(h, r); }
    const d = spring(h, r, 0x3846); if (d) return d;
    I(h, 0x384c, 1);
    return open(h, r);
  }
  hit('disarmSkilled');
  const n = (m.r8(0x1acc) + 5) & 0xff; AL(r, n); I(h, 0x384f, 3);
  const v = rnd(h, r, n); I(h, 0x3858, 2);
  if (v < m.r8(0x1acc)) { hit('disarmed'); return open(h, r); }
  const d = spring(h, r, 0x385e); if (d) return d;
  return open(h, r);
}
/** 0x3BE7: detect (a spell point) */
function detect(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  const cls = m.r8((0x14 + D(h)) & 0xffff); r.bp = 0x14; r.di = D(h); AL(r, cls); I(h, 0x3be7, 5);
  let no = cls === 2;
  if (!no) { I(h, 0x3bf7, 2); no = cls === 4; }
  if (no) {
    hit('detectClass'); I(h, 0x3bf4, 1);
    cp(h, r, 0x3c8a, x => x.clrtext4());
    m.w8(0x3bc3, 0x16); m.w8(0x3bc4, 6); m.w16(0x3bd4, 0x19e8); AL(r, 6); I(h, 0x3c8d, 5);
    cp(h, r, 0x3c9d, x => x.ph2());
    return noDetect(h, r);
  }
  const a = m.r8((0x2b + D(h)) & 0xffff); r.bp = 0x2b; AL(r, a); I(h, 0x3bfb, 5);
  if (!a) {
    const b = m.r8((0x2c + D(h)) & 0xffff); r.bp = 0x2c; AL(r, b); I(h, 0x3c08, 6);
    if (!b) {
      hit('detectNoSp'); I(h, 0x3c17, 1);
      cp(h, r, 0x3cae, x => x.clrtext4());
      m.w8(0x3bc3, 0x16); m.w8(0x3bc4, 3); m.w16(0x3bd4, 0x19fa); AL(r, 3); I(h, 0x3cb1, 5);
      cp(h, r, 0x3cc1, x => x.ph2());
      I(h, 0x3cc4, 1);
      return noDetect(h, r);
    }
  }
  hit('detectCast');
  // the spell point: +0x2B / +0x2C less 1 as a word
  const d = D(h), lo = m.r8((0x2b + d) & 0xffff), nl = (lo - 1) & 0xff, b = lo === 0 ? 1 : 0;
  m.w8((0x2b + d) & 0xffff, nl);
  const nh = (m.r8((0x2c + d) & 0xffff) - b) & 0xff; m.w8((0x2c + d) & 0xffff, nh);
  r.bp = 0x2c; r.di = d; AL(r, nh); I(h, 0x3c1a, 12);
  cp(h, r, 0x3c31, x => x.clrtext4());
  m.w8(0x3bc4, 5); m.w8(0x3bc3, 0x15); m.w16(0x3bd4, 0x19d4); AL(r, 0x15); I(h, 0x3c34, 5);
  cp(h, r, 0x3c44, x => x.ph2());
  let magic = false;
  for (const [a2, at] of [[0x3c7a, 0x3c47], [0x3c7b, 0x3c4e], [0x3c7c, 0x3c55], [0x3c7f, 0x3c5c]] as const) {
    const v = m.r8(a2); AL(r, v); I(h, at, 3);
    if (v) { magic = true; break; }
  }
  if (magic) { hit('detectMagic'); m.w8(0x3bc4, 0x0c); AL(r, 0x59); I(h, 0x3c66, 3); cp(h, r, 0x3c6d, x => x.ph2one(0x59)); }
  else I(h, 0x3c63, 1);
  const t = m.r8(0x3c78); AL(r, t); I(h, 0x3c70, 3);
  if (t === 1) { hit('detectTrap'); m.w8(0x3bc4, 0x16); AL(r, 0x59); I(h, 0x3c77, 3); cp(h, r, 0x3c7e, x => x.ph2one(0x59)); }
  pause(h, r, 0x3c81, 8);
  I(h, 0x3c87, 1);
  return menu(h, r);
}
/** 0x3CA0: sound 2, the pause 4, the menu */
function noDetect(h: Host, r: MlRegs): MlStop {
  AL(r, 2); I(h, 0x3ca0, 2); h.sink.noises(h.m, 2);
  pause(h, r, 0x3ca5, 4);
  I(h, 0x3cab, 1);
  return menu(h, r);
}

/** 0x3B49 (its `call` counted by the caller): DS:0x3C86..0x3C89 / DS:0x3C8C..0x3C8D by 32 shift-and-subtract steps; quotient in place, remainder in
 *  DS:0x3C8A..0x3C8B */
function divide(h: Host, r: MlRegs) {
  const m = h.m;
  m.w8(0x3c8b, 0); m.w8(0x3c8a, 0); AL(r, 0); r.bp = 0x20; I(h, 0x3b49, 5);
  let bl = r.bx & 0xff, al = 0;
  for (let bp = 0x20; bp; bp--) {
    let c = 0;
    for (let a = 0x3c86; a <= 0x3c8b; a++) { const v = m.r8(a); m.w8(a, ((v << 1) | c) & 0xff); c = v >> 7; }
    const x = m.r8(0x3c8a) - m.r8(0x3c8c), b0 = x < 0 ? 1 : 0;
    bl = x & 0xff;
    const y = m.r8(0x3c8b) - m.r8(0x3c8d) - b0;
    al = y & 0xff; I(h, 0x3b55, 15);
    if (y >= 0) { m.w8(0x3c8a, bl); m.w8(0x3c8b, al); m.w8(0x3c86, m.r8(0x3c86) + 1); I(h, 0x3b83, 3); }
    I(h, 0x3b8e, 3);
  }
  r.bx = bl; AL(r, al); r.bp = 0; I(h, 0x3b95, 2);
}

/** 0x3864: the chest opens: gold, gems, items */
function open(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('open');
  const lv = m.r8(0x3c79); AL(r, lv); r.bx = 1; I(h, 0x3864, 4);
  if (lv < 2) { r.bx = 3; I(h, 0x386e, 1); }
  const pic = r.bx;
  cp(h, r, 0x3871, x => x.treaspix(pic));
  m.w8(0x3bc3, 0x11); AL(r, 0x11); I(h, 0x3874, 2);
  cp(h, r, 0x3879, x => x.clr40()); cp(h, r, 0x387c, x => x.clr40()); cp(h, r, 0x387f, x => x.clr40());
  cp(h, r, 0x3882, x => x.clrtext4());
  m.w8(0x3bc3, 0x11); m.w8(0x3bc4, 0x0f); m.w16(0x3bd4, 0x1941); AL(r, 0x0f); I(h, 0x3885, 5);
  cp(h, r, 0x3895, x => x.ph2());
  m.w8(0x3bc3, m.r8(0x3bc3) + 1); AL(r, m.r8(0x197a)); I(h, 0x3898, 4);
  m.w8(0x3bc3, m.r8(0x3bc3) + 1); m.w8(0x3bc4, 0); m.w16(0x3bd4, 0x1954); AL(r, 0); I(h, 0x38a3, 4);
  cp(h, r, 0x38b2, x => x.ph2());
  // the gold's share: DS:0x3C7D..0x3C7E / party
  m.w8(0x3c8c, m.r8(0x3bc0)); for (const a of [0x3c8d, 0x3c88, 0x3c89, 0x3c8a]) m.w8(a, 0);
  m.w8(0x3c86, m.r8(0x3c7d)); m.w8(0x3c87, m.r8(0x3c7e)); AL(r, m.r8(0x3c7e)); I(h, 0x38b5, 12);
  divide(h, r);
  m.w8(0x3c7d, m.r8(0x3c86)); m.w8(0x3c7e, m.r8(0x3c87)); r.bx = 0;
  m.w8(0x3c14, m.r8(0x3c7d)); m.w8(0x3c15, m.r8(0x3c7e)); m.w8(0x3bdc, m.r8(0x3bc4)); m.w8(0x3bdd, m.r8(0x3bc3)); AL(r, m.r8(0x3bc3)); I(h, 0x38d8, 13);
  cp(h, r, 0x38ff, x => x.pdec());
  m.w8(0x3bc3, m.r8(0x3bdd)); m.w8(0x3bc4, m.r8(0x3bdc) + 1); m.w16(0x3bd4, 0x1969); AL(r, m.r8(0x3bdc)); I(h, 0x3902, 6);
  cp(h, r, 0x3918, x => x.ph2());
  r.bx = 0; I(h, 0x391b, 1);
  for (let bl = 0; ; ) {
    const si = m.r16(0x193e), p = m.r16(si); m.w16(0x3bd6, p); r.si = si; r.ax = p;
    let c = 0;
    for (const [o, add] of [[0x39, m.r8(0x3c7d)], [0x3a, m.r8(0x3c7e)], [0x3b, 0]] as const) {
      const s = m.r8((o + p) & 0xffff) + add + c; m.w8((o + p) & 0xffff, s & 0xff); c = s >> 8; AL(r, s);
    }
    r.bp = 0x3b; r.di = p; I(h, 0x391e, 23);
    if (c) { hit('goldFull'); m.w8((0x3b + p) & 0xffff, 0xff); AL(r, 0xff); I(h, 0x395d, 3); }
    m.w16(0x193e, (m.r16(0x193e) + 2) & 0xffff); bl = (bl + 1) & 0xff; BL(r, bl); I(h, 0x3965, 4);
    if (bl >= m.r8(0x3bc0)) break;
  }
  m.w8(0x3c7d, 0); m.w8(0x3c7e, 0); m.w8(0x3bc3, m.r8(0x3bc3) + 1); m.w8(0x3bc4, 0);
  const gems = m.r8(0x3c7f); AL(r, gems); I(h, 0x3972, 9);
  if (!gems) I(h, 0x398a, 1);
  else {
    hit('gems');
    AL(r, m.r8(0x3bc0)); I(h, 0x398d, 1);
    const v = rnd(h, r, m.r8(0x3bc0));
    const bx = ((v - 1) << 1) & 0xff; r.bx = bx;
    const lo = m.r8(bx + 0x3ca8), hi = m.r8(bx + 0x3ca9);
    m.w8(0x3bd6, lo); m.w8(0x3bd7, hi); r.ax = lo | (hi << 8); m.w16(0x3bd4, r.ax); I(h, 0x3993, 11);
    cp(h, r, 0x39b1, x => x.ph2());
    m.w8(0x3bc4, m.r8(0x3bc4) + 1); m.w16(0x3bd4, 0x196e); I(h, 0x39b4, 2);
    cp(h, r, 0x39be, x => x.ph2());
    r.bx = 0; m.w8(0x3c14, m.r8(0x3c7f)); m.w8(0x3bdc, m.r8(0x3bc4)); m.w8(0x3bdd, m.r8(0x3bc3)); AL(r, m.r8(0x3bc3)); I(h, 0x39c1, 7);
    cp(h, r, 0x39d6, x => x.pdec());
    m.w8(0x3bc3, m.r8(0x3bdd)); m.w8(0x3bc4, m.r8(0x3bdc) + 1); m.w16(0x3bd4, 0x1975); AL(r, m.r8(0x3bdc)); I(h, 0x39d9, 6);
    cp(h, r, 0x39ef, x => x.ph2());
    m.w8(0x3bc4, 0); m.w8(0x3bc3, m.r8(0x3bc3) + 1);
    const d = D(h), s0 = m.r8((0x31 + d) & 0xffff) + m.r8(0x3c7f); m.w8((0x31 + d) & 0xffff, s0 & 0xff);
    const s1 = m.r8((0x32 + d) & 0xffff) + (s0 >> 8); m.w8((0x32 + d) & 0xffff, s1 & 0xff);
    r.bp = 0x32; r.di = d; AL(r, s1); I(h, 0x39f2, 17);
    if (s1 > 0xff) { hit('gemsFull'); m.w8((0x32 + d) & 0xffff, 0xff); AL(r, 0xff); I(h, 0x3a20, 3); }
  }
  m.w8(0x3c7f, 0); r.ax = 5; I(h, 0x3a28, 4); h.sink.dosound(m, 5);
  pause(h, r, 0x3a33, 2);
  return items(h, r);
}
/** 0x3A39: the items, one at a time */
function items(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  for (;;) {
    let it = 0;
    for (const [a, at] of [[0x3c7a, 0x3a39], [0x3c7b, 0x3a4b], [0x3c7c, 0x3a5d]] as const) {
      const v = m.r8(a); AL(r, v); I(h, at, 3);
      if (v) { m.w8(0x197b, v); m.w8(a, 0); AL(r, 0); I(h, at + 7, 4); it = v; break; }
    }
    if (!it) { pause(h, r, 0x3a6f, 7); return leave(h, r); }
    hit('item');
    // 0x3A92: the first member with a free slot (+0x46..+0x4B)
    r.bx = 0; r.ax = 0x3ca8; m.w16(0x193a, 0x3ca8); I(h, 0x3a92, 3);
    let slot = -1;
    for (let bl = 0; ; ) {
      const p = m.r16(m.r16(0x193a)); m.w16(0x3bd6, p); r.ax = p; r.di = m.r16(0x193a); r.bp = 0x46; I(h, 0x3a9b, 4);
      for (let bp = 0x46; ; ) {
        const v = m.r8((bp + p) & 0xffff); r.di = p; AL(r, v); I(h, 0x3aa7, 4);
        if (!v) { slot = bp; break; }
        bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, 0x3ab1, 5);
        if (bp >= 0x4c) break;
      }
      if (slot >= 0) break;
      m.w16(0x193a, (m.r16(0x193a) + 2) & 0xffff); bl = (bl + 1) & 0xff; BL(r, bl); I(h, 0x3abd, 4);
      if (bl >= m.r8(0x3bc0)) break;
    }
    if (slot < 0) { hit('itemLost'); I(h, 0x3aca, 1); pause(h, r, 0x3a6f, 7); return leave(h, r); }
    const d = D(h), id = m.r8(0x197b);
    m.w8((slot + d) & 0xffff, id);
    const cs = (slot + 0x0c) & 0xff; m.w8(0x1940, cs); r.ax = slot; AL(r, id); r.di = d; I(h, 0x3acc, 9);
    getinf(h, r, id);
    const ch = m.r8(0x3cee); AL(r, ch); I(h, 0x3ae3, 3);
    let v = 0;
    if (ch) { hit('itemCharges'); v = rnd(h, r, ch); I(h, 0x3aed, 5); } else I(h, 0x3afe, 5);
    AL(r, v); r.bp = m.r16(0x1940) & 0xff; r.di = D(h); m.w8((r.bp + r.di) & 0xffff, v);
    const lo = m.r8(0x3bd6), hi = m.r8(0x3bd7); r.ax = lo | (hi << 8); m.w16(0x3bd4, r.ax); I(h, 0x3b0e, 3);
    cp(h, r, 0x3b18, x => x.ph2());
    m.w8(0x3bc4, m.r8(0x3bc4) + 1); m.w16(0x3bd4, 0x196e); I(h, 0x3b1b, 2);
    cp(h, r, 0x3b25, x => x.ph2());
    m.w16(0x3bd4, 0x3cda); I(h, 0x3b28, 1);
    cp(h, r, 0x3b2e, x => x.ph2());
    m.w8(0x3bc4, 0); m.w8(0x3bc3, m.r8(0x3bc3) + 1); r.ax = 5; I(h, 0x3b31, 5); h.sink.dosound(m, 5);
    pause(h, r, 0x3b40, 2);
    I(h, 0x3b46, 1);
  }
}
/** 0x3A75: out of the chest (`clr40`, `clrtext4`, `chkall`, `resgrph`) */
function leave(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  m.w8(0x3bc3, 0x14); AL(r, 0x14); I(h, 0x3a75, 2);
  cp(h, r, 0x3a7a, x => x.clr40());
  cp(h, r, 0x3a7d, x => x.clrtext4());
  const d = chk(h, r); if (d) return d;
  I(h, 0x3a83, 1);
  callPort(h, r, x => x.pnames());
  I(h, 0x45fa, 1);
  return { t: 'draw' };
}

/** a key at one of the chest's waits (`wait_`'s end has run; AL = the key); undefined = not one of them */
export function chestKey(h: Host, at: number, r: MlRegs, al: number, ret: number[] | undefined): MlStop | undefined {
  if (at === CHEST_WAITS.menu) return menuKey(h, r, al);
  if (at === CHEST_WAITS.pick) return pickKey(h, r, al, ret ?? [0x3be7]);
  return undefined;
}

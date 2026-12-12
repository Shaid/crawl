/**
 * The main menu and view all as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, seventh piece; docs/mm1/remake-plan.md "Run-time ports, P4 seventh piece"):
 * - `gostart` 0x511C (`jmp 0x5202`): the menu screen 0x5224 (`outline`, eight lines), the party slots DS:0x2395..0x239A cleared (0x51F1), `wait_` 0x5208 (wait
 *   0x520B); C -> character creation 0x530C (create.ts), V -> view all, 1..5 -> the inn `town` 0x6036 (inn.ts), any other key waits again.
 * - `viewall` 0x5CC6: the roster list (the records at DS:0x3CFA + 0x7F x slot whose town byte DS:0x45E8 + slot is set: letter, name, dots, (town), level, class),
 *   an empty roster -> `innoone` 0x60BD (inn.ts); the wait 0x5E79: Esc -> `gostart`, a listed letter -> the record's sheet 0x5EB9 (`home`, `notparty`, two
 *   option lines, `escbtm`, the wait 0x5EFB): Esc -> view all, Ctrl+N -> rename 0x5F12 (the name line DS:0x23C4: 0x20..0x5A, 15 characters, Backspace starts
 *   again, Enter or the 15th character writes it, `saveros`; the wait 0x5F68), Ctrl+D -> delete 0x5FBF (Y clears the record and its town byte, `saveros`;
 *   the wait 0x6002).
 * Every block is the listing's (mm.lst) with its instruction count, checked against the image run by `menu.test.ts`. `saveros` 0x64AC = `writrost_` (the
 * file layer: the engine's roster) + `clc` + `ret`.
 */
import type { Host } from './battle-driver.ts';
import { callPort, prhex, waitBegin, waitEnd, type MlRegs, type MlStop } from './mainloop.ts';
import { notparty } from './sheet.ts';
import { ROSTER, ROSTER_SIZE } from './image.ts';
import { town, innoone, innKey, isInnWait } from './inn.ts';
import { create, createKey, isCreateWait } from './create.ts';

/** the key waits (return addresses of their `call wait_`) */
export const MENU_WAITS = { menu: 0x520b, view: 0x5e79, sheet: 0x5efb, name: 0x5f68, del: 0x6002 } as const;
const WAITS = new Set<number>(Object.values(MENU_WAITS));
export const isMenuWait = (at: number) => WAITS.has(at) || isInnWait(at) || isCreateWait(at);
export const menuDbg: { extra?: { at: number; n: number } } = {};
export const menuCover: Record<string, number> = {};
const hit = (k: string) => { menuCover[k] = (menuCover[k] ?? 0) + 1; };
function I(h: Host, a: number, n: number) { h.charge(n + (menuDbg.extra?.at === a ? menuDbg.extra.n : 0)); }
const AL = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
const BL = (r: MlRegs, v: number) => { r.bx = (r.bx & 0xff00) | (v & 0xff); };
const ptext = (h: Host, r: MlRegs) => callPort(h, r, x => x.ptext());
const cout = (h: Host, r: MlRegs, c: number) => { AL(r, c); callPort(h, r, x => x.cout(c)); };
/** `call wait_` (counted here) at the wait whose return address is `at`: the engine holds it (kind 'menu' or, inside the inn, 'inn': the image run's phase) */
export function waitAt(h: Host, r: MlRegs, at: number, kind: 'menu' | 'inn' = 'menu'): MlStop { I(h, at - 3, 1); waitBegin(h); return { t: 'wait', at, regs: r, kind }; }
const wait = (h: Host, r: MlRegs, at: number) => waitAt(h, r, at);
/** `saveros` 0x64AC (its `call` counted here): `call writrost_` (the engine's roster file), `clc`, `ret` */
export function saveros(h: Host) {
  I(h, 0x64ac, 1);
  const out = new Uint8Array(ROSTER_SIZE); for (let i = 0; i < ROSTER_SIZE; i++) out[i] = h.m.r8(ROSTER + i);
  h.rosterOut = out;
  I(h, 0x64af, 2);
}

/** `gostart` 0x511C reached by `jmp` (its jump counted here) */
export function gostart(h: Host, r: MlRegs): MlStop { I(h, 0x511c, 1); return menuBody(h, r); }

/** 0x5202 (from a `jmp gostart` its caller counted: the death screen's tail) */
export function menuBody(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('menu');
  I(h, 0x5202, 1);                                           // call 0x5224
  callPort(h, r, x => x.outline());
  const line = (row: number, col: number, t: number) => { m.w16(0x3bd4, t); m.w8(0x3bdc, col); m.w8(0x3bdd, row); I(h, 0, 5); ptext(h, r); };
  line(4, 0x0c, 0x2148); r.bx = 4;
  line(6, 6, 0x2158); r.bx = 6;
  line(9, 0x0f, 0x2174); r.bx = 9;
  line(0x0a, 0x0f, 0x217c); r.bx = 0x0a;
  line(0x0c, 5, 0x2184); r.bx = 0x0c;
  line(0x0e, 5, 0x21a4); r.bx = 0x0e;
  line(0x10, 5, 0x21c2); r.bx = 0x10;
  m.w16(0x3bd4, 0x21d7); m.w8(0x3bdc, 4); m.w8(0x3bdd, 0x16); r.bx = 4; AL(r, 0x16); I(h, 0x52c8, 5); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 2); m.w8(0x3bdc, 0x0a); m.w16(0x3bd4, 0x21f8); AL(r, 0x0a); I(h, 0x52dd, 5); ptext(h, r);
  I(h, 0x52f3, 1);                                           // ret
  I(h, 0x5205, 1);                                           // call 0x51F1
  for (let b = 0; b < 6; b++) m.w8(0x2395 + b, 0xff);
  r.bx = 6; AL(r, 0xff); I(h, 0x51f1, 2 + 4 * 6 + 1);
  return wait(h, r, MENU_WAITS.menu);
}

function menuKey(h: Host, r: MlRegs, al: number): MlStop {
  I(h, 0x520b, 2);
  if (al === 0x43) { hit('create'); I(h, 0x520f, 1); return create(h, r); }
  I(h, 0x5212, 2);
  if (al === 0x56) { hit('viewall'); I(h, 0x5216, 1); return viewall(h, r); }
  I(h, 0x5219, 2);
  if (al < 0x31) { hit('menuIgnored'); return wait(h, r, MENU_WAITS.menu); }
  I(h, 0x521d, 2);
  if (al >= 0x36) { hit('menuIgnored'); return wait(h, r, MENU_WAITS.menu); }
  hit('town'); I(h, 0x5221, 1);
  return town(h, r);
}

const TOWN = 0x45e8;
/** `viewall` 0x5CC6 */
function viewall(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('viewList');
  callPort(h, r, x => x.outline());
  m.w8(0x3bdd, 0); m.w8(0x3bdc, 0x0b); m.w16(0x3bd4, 0x21ae); r.bx = 0; AL(r, 0x0b); I(h, 0x5cc9, 5); ptext(h, r);
  m.w8(0x3bdd, 3); r.bx = 0; I(h, 0x5cde, 3);
  let any = false;
  for (let b = 0; b < 0x12; b++) {
    const v = m.r8(TOWN + b); r.bx = b; AL(r, v); I(h, 0x5ce8, 3);
    if (v) { any = true; break; }
    I(h, 0x5cf0, 3);
  }
  if (!any) { hit('viewEmpty'); r.bx = 0x12; I(h, 0x5cf7, 1); return innoone(h, r, 'menu'); }
  I(h, 0x5cfa, 1);
  for (let b = 0; b < 0x12; b++) {
    const v = m.r8(TOWN + b); r.bx = b; AL(r, v); I(h, 0x5cfd, 3);
    if (!v) break;
    I(h, 0x5d05, 3); r.bx = b + 1;
  }
  m.w8(0x3bdc, 3); m.w16(0x3bd6, 0x3cfa); r.bx = 0; r.bp = 0; AL(r, 0x3c); I(h, 0x5d0c, 8);
  let bl = 0;
  const next = (bp: number) => {                             // 0x5D2B
    m.w16(0x3bd6, (m.r16(0x3bd6) + 0x7f) & 0xffff); r.bp = bp + 1; r.cx = bp + 1; I(h, 0x5d2b, 6);
  };
  for (let bp = 0; ;) {
    const v = m.r8(TOWN + bp); r.bp = bp; AL(r, v); I(h, 0x5d23, 3);
    if (v) {
      hit('viewRow');
      r.cx = bp; m.w8(0x3bbb, bp); m.w8(0x3bbc, bl); I(h, 0x5d3f, 5);
      cout(h, r, (bl + 0x41) & 0xff);
      I(h, 0x5d50, 1); cout(h, r, 0x29);
      m.w8(0x3bdc, m.r8(0x3bdc) + 1); r.ax = m.r16(0x3bd6); m.w16(0x3bd4, r.ax); I(h, 0x5d55, 3); ptext(h, r);
      for (;;) {
        const c = m.r8(0x3bdc); AL(r, c); I(h, 0x5d62, 3);
        if (c >= 0x16) break;
        I(h, 0x5d69, 1); cout(h, r, 0x2e); I(h, 0x5d6e, 1);
      }
      I(h, 0x5d70, 1); cout(h, r, 0x28);
      const t = m.r8(TOWN + bp); m.w8(0x3c14, t); AL(r, t); I(h, 0x5d75, 2);
      prhex(h, r, t);
      I(h, 0x5d7f, 1); cout(h, r, 0x29);
      I(h, 0x5d84, 1); cout(h, r, 0x4c);
      const d = m.r16(0x3bd6), lv = m.r8((0x24 + d) & 0xffff); m.w8(0x3c14, lv); r.bp = 0x24; r.di = d; AL(r, lv); I(h, 0x5d89, 4);
      callPort(h, r, x => x.pdec());
      const cl = m.r8((0x14 + d) & 0xffff); m.w8(0x3bdc, 0x1d); r.bp = 0x14; r.di = d; AL(r, cl); I(h, 0x5d98, 5);
      const words = [0x2234, 0x2241, 0x224d, 0x2259, 0x2265, 0x2271];
      let done = false;
      for (let c = 1; c <= 6; c++) {
        I(h, 0x5da6, 2);
        if (cl === c) { m.w16(0x3bd4, words[c - 1]); I(h, 0x5daa, 1); ptext(h, r); I(h, 0x5db3, 1); done = true; break; }
      }
      if (!done) { hit('viewNoClass'); m.w16(0x3bd4, 0x23f0); I(h, 0x5e06, 1); ptext(h, r); }
      bl = (m.r8(0x3bbc) + 1) & 0xff; r.bx = bl;
      const row = (m.r8(0x3bdd) + 1) & 0xff; m.w8(0x3bdd, row); m.w8(0x3bdc, 3); r.cx = 3;
      const nb = m.r8(0x3bbb); I(h, 0x5e0f, 15);
      next(nb); bp = nb + 1;
    } else { next(bp); bp = bp + 1; }
    if (bp >= 0x12) break;
  }
  I(h, 0x5d3c, 1);                                           // jmp 0x5E3E
  bl = (bl - 1) & 0xff; BL(r, bl);
  m.w8(0x3bdd, 0x16); m.w8(0x3bdc, 6); m.w16(0x3bd4, 0x23d4); r.bp = 6; r.cx = 6; I(h, 0x5e3e, 8); ptext(h, r);
  const lim = (bl + 0x41) & 0xff; m.w8(0x3bbb, (lim + 1) & 0xff); I(h, 0x5e5b, 5); cout(h, r, lim);
  m.w16(0x3bd4, 0x23da); I(h, 0x5e6a, 1); ptext(h, r);
  escbtm(h, r);
  return wait(h, r, MENU_WAITS.view);
}

/** `call escbtm` 0x5C98 */
export function escbtm(h: Host, r: MlRegs) {
  const m = h.m;
  m.w8(0x3bdd, 0x18); m.w8(0x3bdc, 0x0c); m.w16(0x3bd4, 0x220c); r.bx = 0x0c; I(h, 0x5c98, 6); ptext(h, r);
  I(h, 0x5caf, 1);
}

function viewKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x5e79, 2);
  if (al === 0x1b) { hit('viewEsc'); I(h, 0x5e7d, 1); return gostart(h, r); }
  I(h, 0x5e80, 2);
  if (al < 0x41) { hit('viewIgnored'); return wait(h, r, MENU_WAITS.view); }
  I(h, 0x5e84, 2);
  if (al >= m.r8(0x3bbb)) { hit('viewIgnored'); I(h, 0x5e8a, 1); return wait(h, r, MENU_WAITS.view); }
  let bl = (al - 0x40) & 0xff; r.bx = bl;
  m.w16(0x3bd6, 0x3cfa); r.bp = 0; AL(r, 0x3c); I(h, 0x5e8c, 10);
  for (let bp = 0; ; bp++) {
    const v = m.r8(TOWN + bp); r.bp = bp; AL(r, v); I(h, 0x5ea1, 3);
    if (v) { bl = (bl - 1) & 0xff; BL(r, bl); I(h, 0x5ea9, 2); if (bl === 0) break; }
    m.w16(0x3bd6, (m.r16(0x3bd6) + 0x7f) & 0xffff); I(h, 0x5ead, 4);
  }
  hit('viewSheet');
  return sheet(h, r);
}

/** 0x5EB9: the record's sheet */
function sheet(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  callPort(h, r, x => x.home());
  m.w8(0x3bdc, 0); m.w8(0x3bdd, 0); r.bx = 0; I(h, 0x5ebc, 3);
  I(h, 0x5ec7, 1); notparty(h, r);
  m.w8(0x3bdc, 6); m.w8(0x3bdd, 0x15); m.w16(0x3bd4, 0x23f5); r.bx = 0x15; I(h, 0x5eca, 5); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 6); m.w16(0x3bd4, 0x2412); r.bx = 6; I(h, 0x5ee1, 4); ptext(h, r);
  escbtm(h, r);
  return wait(h, r, MENU_WAITS.sheet);
}

function sheetKey(h: Host, r: MlRegs, al: number): MlStop {
  I(h, 0x5efb, 2);
  if (al === 0x1b) { hit('sheetEsc'); I(h, 0x5eff, 1); return viewall(h, r); }
  I(h, 0x5f02, 2);
  if (al === 0x0e) { hit('rename'); I(h, 0x5f06, 1); return rename(h, r); }
  I(h, 0x5f09, 2);
  if (al === 0x04) { hit('delete'); I(h, 0x5f0d, 1); return del(h, r); }
  hit('sheetIgnored'); I(h, 0x5f10, 1);
  return wait(h, r, MENU_WAITS.sheet);
}

/** 0x5F12 */
function rename(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  m.w8(0x3bdd, 0x15); m.w8(0x3bdc, 6); m.w16(0x3bd4, 0x2450); r.bx = 6; I(h, 0x5f12, 5); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 6); m.w16(0x3bd4, 0x2384); I(h, 0x5f29, 4); ptext(h, r);
  ptext(h, r);
  m.w8(0x3bdc, 0x0c); m.w8(0x3bdd, 0x15); AL(r, 0); I(h, 0x5f40, 6);
  for (let b = 0; b < 0x0f; b++) m.w8(0x23c4 + b, 0);
  I(h, 0x5f53, 4 * 0x0f);
  r.bx = 0; m.w8(0x3bbb, 0); I(h, 0x5f5e, 2);
  return wait(h, r, MENU_WAITS.name);
}

function nameKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  let bl = m.r8(0x3bbb); r.bx = bl; I(h, 0x5f68, 4);
  if (al === 0x1b) { hit('nameEsc'); I(h, 0x5f72, 1); return sheet(h, r); }
  I(h, 0x5f75, 2);
  if (al !== 0x0d) {
    I(h, 0x5f79, 2);
    if (al === 0x08) { hit('nameBack'); return rename(h, r); }
    I(h, 0x5f7d, 2);
    if (al < 0x20) { hit('nameIgnored'); return wait(h, r, MENU_WAITS.name); }
    I(h, 0x5f81, 2);
    if (al > 0x5a) { hit('nameIgnored'); return wait(h, r, MENU_WAITS.name); }
    hit('nameChar');
    m.w8(0x23c4 + bl, al); I(h, 0x5f85, 1); cout(h, r, al);
    I(h, 0x5f8c, 1); cout(h, r, 0x5f);
    m.w8(0x3bdc, m.r8(0x3bdc) - 1); bl = (bl + 1) & 0xff; BL(r, bl); m.w8(0x3bbb, bl); I(h, 0x5f91, 5);
    if (bl < 0x0f) return wait(h, r, MENU_WAITS.name);
    hit('nameFull');
  } else hit('nameEnter');
  // 0x5FA0: the name into the record, `saveros`, the sheet again
  const d = m.r16(0x3bd6);
  for (let b = 0; b < 0x0f; b++) m.w8((b + d) & 0xffff, m.r8(0x23c4 + b));
  r.bp = 0x0f; r.cx = 0x0f; r.di = d; AL(r, m.r8(0x23c4 + 0x0e)); I(h, 0x5fa0, 1 + 8 * 0x0f);
  I(h, 0x5fb9, 1); saveros(h);
  I(h, 0x5fbc, 1);
  return sheet(h, r);
}

/** 0x5FBF */
function del(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  m.w8(0x3bdd, 0x15); m.w8(0x3bdc, 6); m.w16(0x3bd4, 0x242e); r.bx = 6; I(h, 0x5fbf, 5); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 6); m.w16(0x3bd4, 0x2384); I(h, 0x5fd6, 4); ptext(h, r);
  ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 2); m.w8(0x3bdc, 0x0c); r.bx = 0x0c; I(h, 0x5fed, 4); ptext(h, r);
  return wait(h, r, MENU_WAITS.del);
}

function delKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x6002, 2);
  if (al !== 0x59) { hit('delNo'); I(h, 0x6006, 1); return sheet(h, r); }
  hit('delYes');
  const d = m.r16(0x3bd6);
  for (let b = 0; b < 0x7e; b++) m.w8((b + d) & 0xffff, 0);
  r.bp = 0x7e; r.cx = 0x7e; r.di = d; I(h, 0x6009, 2 + 7 * 0x7e);
  const t = m.r8((0x7e + d) & 0xffff); r.bx = t; AL(r, 0); m.w8(TOWN + t, 0); I(h, 0x6020, 6);
  I(h, 0x6030, 1); saveros(h);
  I(h, 0x6033, 1);
  return viewall(h, r);
}

/** a key at one of the menu's waits (`wait_`'s end, then the code after it) */
export function menuWaitKey(h: Host, at: number, r: MlRegs, key: number, polls: number, onKey?: () => void, kind?: 'menu' | 'inn'): MlStop {
  const al = waitEnd(h, key, polls, onKey);
  r.ax = al; r.bp = 0;
  switch (at) {
    case MENU_WAITS.menu: return menuKey(h, r, al);
    case MENU_WAITS.view: return viewKey(h, r, al);
    case MENU_WAITS.sheet: return sheetKey(h, r, al);
    case MENU_WAITS.name: return nameKey(h, r, al);
    case MENU_WAITS.del: return delKey(h, r, al);
  }
  if (isInnWait(at)) return innKey(h, at, r, al, kind ?? 'inn');
  if (isCreateWait(at)) return createKey(h, at, r, al);
  throw new Error(`menu: no ported wait at ${at.toString(16)}`);
}

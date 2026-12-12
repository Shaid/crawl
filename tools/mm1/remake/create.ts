/**
 * Character creation as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, eighth piece; docs/mm1/remake-plan.md "Run-time ports, P4 eighth piece"):
 * - `create` 0x530C: `cp1` 0x5BCB (the screen: `outline`, the heading, seven stat labels; `chkopen` 0x5CB0: a full roster prints its line; `escbtm`), `rollstat`
 *   0x5A42 (seven stats of three `random(6)` each, again until the total is 65..100; the copy DS:0x23A2), `pstat` 0x5AA7, `pclass` 0x5AE4 (the classes the
 *   stats allow, DS:0x23BD..0x23C2), the wait 0x531B: Esc -> `gostart`, Enter -> roll again, 1..6 an allowed class (and a free roster slot).
 * - the class 0x5352 and the race wait 0x546E (1..5: the race's stat changes, `pstat`), the alignment wait 0x559D (1..3), the sex wait 0x5660 (1..2), the name
 *   0x56D9 (game-rules 13: the wait 0x5737; Backspace starts the name again, 0x20..0x7A kept, the fifteenth character or Enter with one at least goes on; Esc
 *   anywhere from the race on -> `restart` 0x52F4: the rolled stats back from DS:0x23A2, `cp1`, the class wait again), the question 0x57AC (Y saves, N -> `restart`).
 * - the save 0x57B7: the first free roster slot (none -> `gostart`), its town byte 1, the record (name, sex, alignment twice, race, class, the stats twice, level 1,
 *   age 18, hit points by class 0x5982 with the endurance bonus and the speed's armour class, spell points 0x5A00 for clerics and sorcerers, the race's
 *   resistances, food 10, byte 0x46, byte 0x6F from the alignment table DS:0x222E), `saveros`, `jmp create`.
 * Counts are the listing's, checked against the image run by `create.test.ts`.
 */
import type { Host } from './battle-driver.ts';
import { callPort, type MlRegs, type MlStop } from './mainloop.ts';
import { rnd } from './explore-keys.ts';
import { gostart, saveros, waitAt } from './menu.ts';

/** the key waits (return addresses of their `call wait_`) */
export const CREATE_WAITS = { cls: 0x531b, race: 0x546e, align: 0x559d, sex: 0x5660, name: 0x5737, ask: 0x57ac } as const;
const WAITS = new Set<number>(Object.values(CREATE_WAITS));
export const isCreateWait = (at: number) => WAITS.has(at);

export const createDbg: { extra?: { at: number; n: number } } = {};
export const createCover: Record<string, number> = {};
const hit = (k: string) => { createCover[k] = (createCover[k] ?? 0) + 1; };
function I(h: Host, a: number, n: number) { h.charge(n + (createDbg.extra?.at === a ? createDbg.extra.n : 0)); }
const AL = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
const BL = (r: MlRegs, v: number) => { r.bx = (r.bx & 0xff00) | (v & 0xff); };
const bl = (r: MlRegs) => r.bx & 0xff;
const ptext = (h: Host, r: MlRegs) => callPort(h, r, x => x.ptext());
const cout = (h: Host, r: MlRegs, c: number) => { AL(r, c); callPort(h, r, x => x.cout(c)); };
const wait = (h: Host, r: MlRegs, w: number): MlStop => waitAt(h, r, w, 'menu');
const STAT = 0x239b, STAT2 = 0x23a2, TOTAL = 0x23bc, CLASSES = 0x23bd, NAME = 0x23ad, TOWN = 0x45e8;
/** `inc byte [0x3BDD]`, `mov [0x3BDC], bl`, `mov [0x3BD4], t` (3), `call ptext` */
function line(h: Host, r: MlRegs, a: number, t: number, extra = 0) {
  const m = h.m;
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, t); I(h, a, 3 + extra); ptext(h, r);
}

/** `create` 0x530C reached by `jmp` (counted by the caller) */
export function create(h: Host, r: MlRegs): MlStop {
  hit('create');
  I(h, 0x530c, 1); cp1(h, r);
  return roll(h, r);
}
/** 0x530F: `call rollstat`, then 0x5312 */
function roll(h: Host, r: MlRegs): MlStop {
  I(h, 0x530f, 1); rollstat(h, r);
  return shown(h, r);
}
/** 0x5312: `call pstat`, `call pclass`, the class wait */
function shown(h: Host, r: MlRegs): MlStop {
  I(h, 0x5312, 1); pstat(h, r);
  I(h, 0x5315, 1); pclass(h, r);
  return wait(h, r, CREATE_WAITS.cls);
}

/** `cp1` 0x5BCB (its `call` counted by the caller) */
function cp1(h: Host, r: MlRegs) {
  const m = h.m;
  callPort(h, r, x => x.outline());
  m.w8(0x3bdd, 0); m.w8(0x3bdc, 0x0a); r.bx = 0x0a; m.w16(0x3bd4, 0x218e); I(h, 0x5bce, 5); ptext(h, r);
  m.w8(0x3bdc, 3); r.bx = 3; r.bp = 5; r.cx = 5; m.w8(0x3bdd, 5); m.w16(0x3bd4, 0x249c); I(h, 0x5be5, 6); ptext(h, r);
  for (const t of [0x24aa, 0x24b8, 0x24c6, 0x24d4, 0x24f6, 0x2513]) {
    m.w8(0x3bdd, m.r8(0x3bdd) + 2); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, t); I(h, 0x5bfe, 4); ptext(h, r);
  }
  I(h, 0x5c7c, 1);
  if (!chkopen(h, r)) { I(h, 0x5c7f, 1); }
  else {
    hit('cp1Full');
    m.w8(0x3bdc, 9); m.w8(0x3bdd, 0x15); r.bx = 0x15; m.w16(0x3bd4, 0x246f); I(h, 0x5c7f, 1 + 5); ptext(h, r);
  }
  // the body of `escbtm` (reached by `jae` or by falling into it), its `ret` returns from `cp1`
  m.w8(0x3bdd, 0x18); m.w8(0x3bdc, 0x0c); r.bx = 0x0c; m.w16(0x3bd4, 0x220c); I(h, 0x5c98, 5); ptext(h, r);
  I(h, 0x5caf, 1);
}

/** `chkopen` 0x5CB0 (its `call` counted by the caller): true (CF) when the roster has no free slot */
function chkopen(h: Host, r: MlRegs): boolean {
  const m = h.m;
  r.bx = 0; I(h, 0x5cb0, 1);
  for (let b = 0; b < 0x12; b++) {
    const v = m.r8(TOWN + b); BL(r, b); AL(r, v); I(h, 0x5cb3, 3);
    if (!v) { I(h, 0x5cc4, 2); return false; }
    I(h, 0x5cbb, 3);
  }
  BL(r, 0x12); I(h, 0x5cc2, 2);
  return true;
}

/** `rollstat` 0x5A42 (its `call` counted by the caller) */
function rollstat(h: Host, r: MlRegs) {
  const m = h.m;
  for (let g = 0; ; g++) {
    if (g > 0) hit('reroll');
    for (let b = 0; b < 0x28; b++) m.w8(STAT + b, 0);
    BL(r, 0x28); r.bx = 0x28; AL(r, 0); I(h, 0x5a42, 2 + 4 * 0x28);
    r.bx = 0; I(h, 0x5a52, 1);
    for (let b = 0; b < 7; b++) {
      I(h, 0x5a55, 1); m.w8(STAT + b, rnd(h, r, 6)); I(h, 0x5a5a, 1);
      for (let k = 0; k < 2; k++) {
        I(h, 0x5a5e, 1); const v = (rnd(h, r, 6) + m.r8(STAT + b)) & 0xff; m.w8(STAT + b, v); AL(r, v); I(h, 0x5a63, 3);
      }
      const t = (m.r8(STAT + b) + m.r8(TOTAL)) & 0xff; m.w8(TOTAL, t); AL(r, t); I(h, 0x5a7a, 3);
      BL(r, b + 1); I(h, 0x5a82, 3);
    }
    const t = m.r8(TOTAL); AL(r, t); I(h, 0x5a89, 3);
    if (t < 0x41) continue;
    I(h, 0x5a90, 2);
    if (t >= 0x65) continue;
    break;
  }
  r.bx = 0; I(h, 0x5a94, 1);
  for (let b = 0; b < 7; b++) { const v = m.r8(STAT + b); m.w8(STAT2 + b, v); AL(r, v); BL(r, b + 1); I(h, 0x5a97, 5); }
  I(h, 0x5aa6, 1);
}

/** `pstat` 0x5AA7 (its `call` counted by the caller) */
function pstat(h: Host, r: MlRegs) {
  const m = h.m;
  r.bp = 0; m.w8(0x3bdd, 5); r.bx = 5; I(h, 0x5aa7, 3);
  for (;;) {
    m.w8(0x3bdc, 0x11); r.bx = 0x11; I(h, 0x5ab1, 3); cout(h, r, 0x20);
    const v = m.r8(STAT + r.bp); AL(r, v); I(h, 0x5abd, 3);
    if (v >= 0x0a) { hit('pstat2'); m.w8(0x3bdc, m.r8(0x3bdc) - 1); I(h, 0x5ac5, 1); }
    m.w8(0x3c14, v); I(h, 0x5ac9, 1);
    callPort(h, r, x => x.pdec());
    m.w8(0x3bdd, m.r8(0x3bdd) + 2); r.bp = (r.bp + 1) & 0xff; r.cx = r.bp; I(h, 0x5acf, 7);
    if (r.bp >= 7) break;
  }
  I(h, 0x5ae3, 1);
}

/** `pclass` 0x5AE4 (its `call` counted by the caller): each class the stats allow, its name and DS:0x23BD + class - 1 = BL; else a blank (0x5BC1) */
function pclass(h: Host, r: MlRegs) {
  const m = h.m;
  const blank = (a: number) => { hit('classNo'); m.w16(0x3bd4, 0x2388); I(h, a, 1 + 1); ptext(h, r); I(h, 0x5bca, 1); };
  const yes = (a: number, t: number, c: number, jmp: boolean) => { hit('classYes'); m.w16(0x3bd4, t); I(h, a, 1); ptext(h, r); m.w8(c, bl(r)); I(h, a + 9, jmp ? 2 : 1); };
  m.w8(0x3bdc, 0x17); r.bx = 0x17; r.bp = 5; r.cx = 5; m.w8(0x3bdd, 5);
  const s = (i: number) => m.r8(STAT + i);
  AL(r, s(1)); I(h, 0x5ae4, 8);
  if (s(1) < 0x0c) { blank(0x5afb); I(h, 0x5afe, 1); } else yes(0x5b01, 0x2231, CLASSES, false);
  // the checks: each `mov al, [stat]; cmp al, 0Ch; jb` (3); the first after the line's `inc` / `mov` (2)
  const test = (a: number, need: number[]): boolean => {
    m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, bl(r)); I(h, a, 2);
    for (const i of need) { AL(r, s(i)); I(h, a, 3); if (s(i) < 0x0c) return false; }
    return true;
  };
  if (test(0x5b0e, [1, 2, 3])) yes(0x5b2b, 0x223e, CLASSES + 1, true); else blank(0x5b3b);
  if (test(0x5b3e, [0, 5])) yes(0x5b54, 0x224a, CLASSES + 2, true); else blank(0x5b64);
  if (test(0x5b67, [2])) yes(0x5b76, 0x2256, CLASSES + 3, true); else blank(0x5b86);
  if (test(0x5b89, [0])) yes(0x5b98, 0x2262, CLASSES + 4, true); else blank(0x5ba8);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x226e); I(h, 0x5bab, 3); ptext(h, r);
  m.w8(CLASSES + 5, bl(r)); I(h, 0x5bbc, 2);
}

/** `restart` 0x52F4 (reached by `jmp`, counted by the caller) */
function restart(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('restart');
  r.bx = 0; I(h, 0x52f4, 1);
  for (let b = 0; b < 7; b++) { const v = m.r8(STAT2 + b); m.w8(STAT + b, v); AL(r, v); BL(r, b + 1); I(h, 0x52f7, 5); }
  I(h, 0x5306, 1); cp1(h, r);
  I(h, 0x5309, 1);
  return shown(h, r);
}

function clsKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x531b, 2);
  if (al === 0x1b) { hit('clsEsc'); I(h, 0x531f, 1); return gostart(h, r); }
  I(h, 0x5322, 2);
  if (al === 0x0d) { hit('clsRoll'); return roll(h, r); }
  I(h, 0x5326, 2);
  if (al < 0x31) { hit('clsIgnored'); return wait(h, r, CREATE_WAITS.cls); }
  I(h, 0x532a, 2);
  if (al >= 0x37) { hit('clsIgnored'); return wait(h, r, CREATE_WAITS.cls); }
  m.w8(0x3bbb, al); I(h, 0x532e, 2 + 1);                     // mov [3BBB], al; clc; call chkopen
  const full = chkopen(h, r); I(h, 0x5335, 1);
  if (full) { hit('clsFull'); return wait(h, r, CREATE_WAITS.cls); }
  const c = (m.r8(0x3bbb) - 0x30) & 0xff; m.w8(0x3bbb, c); AL(r, c); r.bp = (c - 1) & 0xff;
  const ok = m.r8(CLASSES + r.bp); AL(r, ok); I(h, 0x5337, 10);
  if (!ok) { hit('clsNotAllowed'); return wait(h, r, CREATE_WAITS.cls); }
  hit('cls');
  // 0x5352: the class line, the race list
  m.w8(0x23a9, m.r8(0x3bbb)); m.w8(0x3bdd, 5); m.w8(0x3bdc, 0x16); r.bx = 0x16; m.w16(0x3bd4, 0x227a); I(h, 0x5352, 7); ptext(h, r);
  const k = m.r8(0x23a9); AL(r, k); I(h, 0x536f, 1);
  const names = [0x2234, 0x2241, 0x224d, 0x2259, 0x2265];
  let i = 1;
  for (; i <= 5; i++) { I(h, 0x5372, 2); if (k === i) break; }
  m.w16(0x3bd4, i <= 5 ? names[i - 1] : 0x2271); I(h, 0x5376, i <= 5 ? 2 : 1);
  ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x2388); I(h, 0x53bc, 3); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); BL(r, bl(r) + 1); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x22a9); I(h, 0x53cd, 4); ptext(h, r);
  for (const t of [0x22b6, 0x22c3, 0x22d0, 0x22dd]) line(h, r, 0x53e0, t);
  m.w8(0x3bdd, 0x0d); r.bp = 0x0d; r.cx = 0x0d; BL(r, bl(r) - 1); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x232b); I(h, 0x5424, 6); ptext(h, r);
  m.w8(0x3bdd, 0x11); r.bp = 0x11; r.cx = 0x11; BL(r, bl(r) - 1); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x221d); I(h, 0x543c, 6); ptext(h, r);
  m.w8(0x3bdd, 0x18); m.w8(0x3bdc, 0x0c); r.bx = 0x0c; m.w16(0x3bd4, 0x2384); I(h, 0x5454, 5); ptext(h, r);
  return wait(h, r, CREATE_WAITS.race);
}

/** the race's stat changes (0x54A2..0x5518): race 1 none; 2..5 these increments (stat index, +1 / -1) */
const RACE: [number, number][][] = [[], [[0, 1], [5, 1], [1, -1], [3, -1]], [[3, 1], [6, 1], [0, -1], [4, -1]], [[6, 1], [6, 1], [4, -1], [5, -1]], [[1, 1], [3, 1], [0, -1], [2, -1], [6, -1]]];
const RACE_T = [0x22ac, 0x22b9, 0x22c6, 0x22d3, 0x22e0];

function raceKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x546e, 2);
  if (al === 0x1b) { hit('raceEsc'); I(h, 0x5472, 1); return restart(h, r); }
  I(h, 0x5475, 2);
  if (al < 0x31) { hit('raceIgnored'); return wait(h, r, CREATE_WAITS.race); }
  I(h, 0x5479, 2);
  if (al >= 0x36) { hit('raceIgnored'); return wait(h, r, CREATE_WAITS.race); }
  const k = al - 0x30; m.w8(0x23aa, k);
  m.w8(0x3bdc, 0x16); r.bx = 0x16; m.w8(0x3bdd, 6); r.bp = 6; r.cx = 6; m.w16(0x3bd4, 0x2282); I(h, 0x547d, 8); ptext(h, r);
  AL(r, m.r8(0x23aa)); I(h, 0x549b, 1);
  hit(`race${k}`);
  // the compares: race 1..4 each `cmp, jne` (2) up to its own; race 5 falls through all four
  I(h, 0x549e, 2 * Math.min(k, 4));
  m.w16(0x3bd4, RACE_T[k - 1]);
  for (const [i, d] of RACE[k - 1]) m.w8(STAT + i, m.r8(STAT + i) + d);
  I(h, 0x54a2, 1 + RACE[k - 1].length + (k < 5 ? 1 : 0));
  ptext(h, r);
  I(h, 0x551f, 1); pstat(h, r);
  m.w8(0x3bdc, 0x16); r.bx = 0x16; m.w8(0x3bdd, 7); r.bp = 7; r.cx = 7; m.w16(0x3bd4, 0x2388); I(h, 0x5522, 6); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); BL(r, bl(r) + 1); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x22ea); I(h, 0x553b, 4); ptext(h, r);
  for (const t of [0x22f7, 0x2304, 0x2388]) line(h, r, 0x554e, t);
  m.w8(0x3bdd, m.r8(0x3bdd) + 2); BL(r, bl(r) - 2); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x233a); I(h, 0x5581, 6); ptext(h, r);
  return wait(h, r, CREATE_WAITS.align);
}

function alignKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x559d, 2);
  if (al === 0x1b) { hit('alignEsc'); I(h, 0x55a1, 1); return restart(h, r); }
  I(h, 0x55a4, 2);
  if (al < 0x31) { hit('alignIgnored'); return wait(h, r, CREATE_WAITS.align); }
  I(h, 0x55a8, 2);
  if (al >= 0x34) { hit('alignIgnored'); return wait(h, r, CREATE_WAITS.align); }
  const k = al - 0x30; m.w8(0x23ab, k); hit(`align${k}`);
  m.w8(0x3bdd, 7); r.bp = 7; r.cx = 7; m.w8(0x3bdc, 0x16); r.bx = 0x16; m.w16(0x3bd4, 0x228a); I(h, 0x55ac, 8); ptext(h, r);
  AL(r, k); I(h, 0x55ca, 1);
  if (k === 1) { m.w16(0x3bd4, 0x22ed); I(h, 0x55cd, 2 + 2); }
  else if (k === 2) { m.w16(0x3bd4, 0x22fa); I(h, 0x55cd, 4 + 2); }
  else { m.w16(0x3bd4, 0x2307); I(h, 0x55cd, 4 + 1); }
  ptext(h, r);
  line(h, r, 0x55f0, 0x2388);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); BL(r, bl(r) + 1); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x2311); I(h, 0x5601, 4); ptext(h, r);
  line(h, r, 0x5614, 0x231e);
  m.w8(0x3bdd, 0x0d); r.bp = 0x0d; r.cx = 0x0d; m.w8(0x3bdc, 0x15); r.bx = 0x15; m.w16(0x3bd4, 0x234b); I(h, 0x5625, 6); ptext(h, r);
  // the '2' of the sex question at (29, 15), the cursor kept
  const c = m.r8(0x3bdc), rw = m.r8(0x3bdd), ah = r.ax & 0xff00;
  m.w8(0x3bdc, 0x1d); m.w8(0x3bdd, 0x0f); I(h, 0x563e, 7); cout(h, r, 0x32);
  m.w8(0x3bdd, rw); m.w8(0x3bdc, c); r.ax = ah | c; I(h, 0x5655, 4);
  return wait(h, r, CREATE_WAITS.sex);
}

function sexKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x5660, 2);
  if (al === 0x1b) { hit('sexEsc'); I(h, 0x5664, 1); return restart(h, r); }
  I(h, 0x5667, 2);
  if (al < 0x31) { hit('sexIgnored'); return wait(h, r, CREATE_WAITS.sex); }
  I(h, 0x566b, 2);
  if (al >= 0x33) { hit('sexIgnored'); return wait(h, r, CREATE_WAITS.sex); }
  const k = al - 0x30; m.w8(0x23ac, k); hit(`sex${k}`);
  m.w8(0x3bdc, 0x16); r.bx = 0x16; m.w8(0x3bdd, 8); r.bp = 8; r.cx = 8; m.w16(0x3bd4, 0x2292); I(h, 0x566f, 8); ptext(h, r);
  AL(r, k); I(h, 0x568d, 1);
  if (k === 1) { m.w16(0x3bd4, 0x2314); I(h, 0x5690, 2 + 2); } else { m.w16(0x3bd4, 0x2321); I(h, 0x5690, 2 + 1); }
  ptext(h, r);
  line(h, r, 0x56a6, 0x2388);
  line(h, r, 0x56b7, 0x2388);
  line(h, r, 0x56c8, 0x229a);
  return nameStart(h, r);
}

/** 0x56D9: the name cleared, its line, the cursor */
function nameStart(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  for (let b = 0; b < 0x0f; b++) m.w8(NAME + b, 0);
  r.bx = 0x0f; AL(r, 0); I(h, 0x56d9, 2 + 4 * 0x0f);
  m.w8(0x3bdd, 0x0d); r.bp = 0x0d; r.cx = 0x0d; m.w8(0x3bdc, 0x16); r.bx = 0x16; m.w16(0x3bd4, 0x2384); I(h, 0x56e9, 6); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 2); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x2388); I(h, 0x5702, 4); ptext(h, r);
  m.w8(0x3bdd, 0x0d); r.bp = 0x0d; r.cx = 0x0d; m.w8(0x3bdc, bl(r)); r.bx = 0; m.w8(0x3bbb, 0); I(h, 0x5717, 6);
  return cursor(h, r);
}
/** 0x572B: the cursor '_' and the wait */
function cursor(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  I(h, 0x572b, 1); cout(h, r, 0x5f);
  m.w8(0x3bdc, m.r8(0x3bdc) - 1); I(h, 0x5730, 1);
  return wait(h, r, CREATE_WAITS.name);
}

function nameKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x5737, 2);
  if (al === 0x08) { hit('nameBack'); return nameStart(h, r); }
  I(h, 0x573b, 2);
  if (al === 0x1b) { hit('nameEsc'); I(h, 0x573f, 1); return restart(h, r); }
  I(h, 0x5742, 2);
  if (al !== 0x0d) {
    I(h, 0x5746, 2);
    if (al < 0x20) { hit('nameIgnored'); return wait(h, r, CREATE_WAITS.name); }
    I(h, 0x574a, 2);
    if (al > 0x7a) { hit('nameIgnored'); return wait(h, r, CREATE_WAITS.name); }
    hit('nameChar');
    const b = m.r8(0x3bbb); r.bx = b; m.w8(NAME + b, al); I(h, 0x574e, 4); cout(h, r, al);
    const n = (m.r8(0x3bbb) + 1) & 0xff; BL(r, n); m.w8(0x3bbb, n); I(h, 0x575f, 5);
    if (n !== 0x0f) return cursor(h, r);
    hit('nameFull');
  } else hit('nameEnter');
  // 0x576E
  I(h, 0x576e, 2);
  if (m.r8(0x3bbb) === 0) { hit('nameEmpty'); return wait(h, r, CREATE_WAITS.name); }
  I(h, 0x5775, 1); cout(h, r, 0x20);
  m.w8(0x3bdd, m.r8(0x3bdd) + 2); m.w8(0x3bdc, 0x16); r.bx = 0x16; m.w16(0x3bd4, 0x235c); I(h, 0x577a, 5); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 2); BL(r, bl(r) - 1); m.w8(0x3bdc, bl(r)); m.w16(0x3bd4, 0x236b); I(h, 0x5792, 5); ptext(h, r);
  return wait(h, r, CREATE_WAITS.ask);
}

function askKey(h: Host, r: MlRegs, al: number): MlStop {
  I(h, 0x57ac, 2);
  if (al === 0x59) return save(h, r);
  I(h, 0x57b0, 2);
  if (al !== 0x4e) { hit('askIgnored'); return wait(h, r, CREATE_WAITS.ask); }
  hit('askNo'); I(h, 0x57b4, 1);
  return restart(h, r);
}

/** 0x57B7: the record */
function save(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  r.bx = 0; m.w16(0x3bd6, 0x3cfa); AL(r, 0x3c); I(h, 0x57b7, 5);
  let b = 0;
  for (;; b++) {
    const v = m.r8(TOWN + b); BL(r, b); AL(r, v); I(h, 0x57c4, 3);
    if (!v) break;
    m.w16(0x3bd6, (m.r16(0x3bd6) + 0x7f) & 0xffff); BL(r, b + 1); I(h, 0x57cc, 4);
    if (b + 1 >= 0x12) { hit('saveFull'); I(h, 0x57d8, 1); return gostart(h, r); }
  }
  hit('save');
  m.w8(TOWN + b, 1);
  const d = m.r16(0x3bd6), W = (o: number, v: number) => m.w8((d + o) & 0xffff, v);
  for (let i = 0; i < 0x7e; i++) W(i, 0);
  I(h, 0x57db, 4 + 7 * 0x7e);
  for (let i = 0; i < 0x0f; i++) W(i, m.r8(NAME + i));
  I(h, 0x57f8, 1 + 8 * 0x0f);
  const st = (i: number) => m.r8(STAT + i);
  W(0x10, m.r8(0x23ac)); W(0x11, m.r8(0x23ab)); W(0x12, m.r8(0x23ab)); W(0x13, m.r8(0x23aa)); W(0x14, m.r8(0x23a9));
  for (let i = 0; i < 7; i++) { W(0x15 + 2 * i, st(i)); W(0x16 + 2 * i, st(i)); }
  W(0x23, 1); W(0x24, 1); W(0x25, 0x12);
  I(h, 0x5811, 58);
  W(0x6c, 1);
  const cls = m.r8(0x23a9); I(h, 0x587c, 4);
  let hp: number;
  if (cls === 1) { hp = 0x0c; I(h, 0x5886, 2 + 2); }
  else if (cls === 2) { hp = 0x0a; I(h, 0x5886, 4 + 2); }
  else if (cls === 3) { hp = 0x0a; I(h, 0x5886, 6 + 2); }
  else if (cls === 4) { I(h, 0x5886, 8 + 2); r.di = d; setspell(h, r, st(2)); hp = 8; I(h, 0x58ab, 2); }
  else if (cls === 5) { I(h, 0x5886, 10 + 2); r.di = d; setspell(h, r, st(0)); hp = 6; I(h, 0x58ba, 2); }
  else { hit('classOther'); W(0x6c, 0x32); hp = 8; I(h, 0x5886, 10 + 5); }
  r.di = d; AL(r, hp);
  hpOf(h, r, hp);
  // 0x58CF: the race's resistances
  const race = m.r8(0x23aa); AL(r, race); I(h, 0x58cf, 3);
  r.di = d;
  if (race === 1) { W(0x62, 0x46); W(0x63, 0x46); W(0x66, 0x19); W(0x67, 0x19); r.bp = 0x67; I(h, 0x58d6, 14); }
  else if (race === 2) { W(0x62, 0x46); W(0x63, 0x46); r.bp = 0x63; I(h, 0x58f9, 2 + 8); }
  else if (race === 3) { W(0x64, 0x19); W(0x65, 0x19); r.bp = 0x65; I(h, 0x58f9, 4 + 8); }
  else if (race === 4) { W(0x58, 0x14); W(0x59, 0x14); r.bp = 0x59; I(h, 0x58f9, 6 + 8); }
  else { W(0x66, 0x32); W(0x67, 0x32); r.bp = 0x67; I(h, 0x58f9, 6 + 7); }
  // 0x5956
  W(0x3e, 0x0a); W(0x46, 1);
  const a = m.r8((d + 0x11) & 0xffff), v = m.r8((0x222e + ((a - 1) & 0xff)) & 0xffff);
  W(0x6f, v); r.bx = (a - 1) & 0xff; r.bp = 0x6f; AL(r, v); I(h, 0x5956, 15);
  I(h, 0x597c, 1); saveros(h);
  I(h, 0x597f, 1);
  return create(h, r);
}

/** `setspell` 0x5A00 (its `call` counted by the caller): spell points 3..7 by the stat (13 / 15 / 17 / 19 thresholds) at +0x2B / +0x2D, +0x2F / +0x30 = 1 */
function setspell(h: Host, r: MlRegs, al: number) {
  const m = h.m, d = r.di;
  hit('setspell');
  r.bx = 0; I(h, 0x5a00, 1);
  const k = al >= 0x13 ? 0 : al >= 0x11 ? 1 : al >= 0x0f ? 2 : al >= 0x0d ? 3 : 4;
  const sp = 7 - k;
  I(h, 0x5a03, k < 4 ? 2 * (k + 1) + (7 - k) : 8 + 1 + 3);
  m.w8((d + 0x2b) & 0xffff, sp); m.w8((d + 0x2d) & 0xffff, sp); m.w8((d + 0x2f) & 0xffff, 1); m.w8((d + 0x30) & 0xffff, 1);
  r.bx = sp; AL(r, 1); r.bp = 0x30; I(h, 0x5a24, 14);
}

/** 0x5982 (its `call` counted by the caller): hit points AL with the endurance's bonus at +0x33 / +0x35 / +0x37, then the speed's armour class at +0x3D */
function hpOf(h: Host, r: MlRegs, hp: number) {
  const m = h.m, d = r.di, W = (o: number, v: number) => m.w8((d + o) & 0xffff, v);
  I(h, 0x58cc, 1);
  W(0x33, hp); W(0x35, hp); W(0x37, hp); BL(r, hp);
  const e = m.r8(STAT + 3); AL(r, e); I(h, 0x5982, 11);
  let n = hp, write = true;
  if (e >= 0x13) { n += 4; I(h, 0x5998, 2 + 4 + 1); }
  else if (e >= 0x11) { n += 3; I(h, 0x5998, 4 + 3 + 1); }
  else if (e >= 0x0f) { n += 2; I(h, 0x5998, 6 + 2 + 1); }
  else if (e >= 0x0d) { n += 1; I(h, 0x5998, 8 + 1 + 1); }
  else if (e < 5) { n -= 2; I(h, 0x5998, 10 + 2); }
  else if (e < 8) { n -= 1; I(h, 0x5998, 12 + 1); }
  else { hit('hpPlain'); I(h, 0x5998, 12 + 1); write = false; }
  if (write) { hit('hpBonus'); n &= 0xff; W(0x33, n); W(0x35, n); W(0x37, n); BL(r, n); AL(r, n); r.bp = 0x37; I(h, 0x59c2, 10); }
  // 0x59D5: the speed's armour class
  r.bx = 0; const s = m.r8(STAT + 4); AL(r, s); I(h, 0x59d5, 2);
  let ac: number;
  if (s >= 0x13) { ac = 4; I(h, 0x59db, 2 + 4); }
  else if (s >= 0x11) { ac = 3; I(h, 0x59db, 4 + 3); }
  else if (s >= 0x0f) { ac = 2; I(h, 0x59db, 6 + 2); }
  else if (s >= 0x0d) { ac = 1; I(h, 0x59db, 8 + 1); }
  else { hit('acPlain'); I(h, 0x59db, 8 + 1); return; }
  hit('acBonus');
  W(0x3d, ac); r.bx = ac; AL(r, ac); r.bp = 0x3d; I(h, 0x59f4, 5);
}

/** a key at one of creation's waits (after `wait_`), as menu.ts' `menuWaitKey` dispatches it */
export function createKey(h: Host, at: number, r: MlRegs, al: number): MlStop {
  switch (at) {
    case CREATE_WAITS.cls: return clsKey(h, r, al);
    case CREATE_WAITS.race: return raceKey(h, r, al);
    case CREATE_WAITS.align: return alignKey(h, r, al);
    case CREATE_WAITS.sex: return sexKey(h, r, al);
    case CREATE_WAITS.name: return nameKey(h, r, al);
    case CREATE_WAITS.ask: return askKey(h, r, al);
  }
  throw new Error(`create: no ported wait at ${at.toString(16)}`);
}

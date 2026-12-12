/**
 * The inn as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, eighth piece; docs/mm1/remake-plan.md "Run-time ports, P4 eighth piece"):
 * - `town` 0x6036 (AL = the town digit '1'..'5'): `outline`, the heading, the town's name; the roster scanned for a record of this town (DS:0x45E8 + slot), none ->
 *   `innoone` 0x60BD ("no one here", Esc -> `gostart`, the wait 0x60E8).
 * - the list 0x6104 (re-entered after each add / drop): every record of the town with its letter, '@' when in the party (DS:0x2395..0x239A), two columns of nine;
 *   the option lines (the add / drop letters, X exit when someone is in, the full-party line), `escbtm`, the wait 0x6276.
 * - the wait 0x6276: X -> the exit 0x6368 (nobody in: wait again), Esc -> `gostart` (menu.ts), a listed letter -> the record's sheet 0x62C0 (`home`, `notparty`,
 *   `escbtm`, the wait 0x62D7; Esc -> the inn again by `jmp town`), Ctrl+letter (1..n) -> 0x62F3: the n-th record of the town joins (the first free party slot;
 *   none -> wait again) or leaves (its slot set to 0xFF); any other key waits again.
 * - the exit 0x6368: the party table DS:0x3CA8 (six pointers 0x45FC + 0x80 i), each member's 0x7F-byte record copied from the roster in party-slot order (DS:0x3BC0
 *   counts them), the town's start (square DS:0x3C38 / 0x3C39, the facing masks 0x64B1 / 0x652C / 0x64DA, the screen key AL / BL), then load.ts `innLoad`.
 * Counts are the listing's, checked against the image run by `inn.test.ts`.
 */
import type { Host } from './battle-driver.ts';
import { callPort, type MlRegs, type MlStop } from './mainloop.ts';
import { notparty } from './sheet.ts';
import { gostart, escbtm, waitAt } from './menu.ts';
import { innLoad } from './load.ts';

/** the key waits (return addresses of their `call wait_`) */
export const INN_WAITS = { noone: 0x60e8, roster: 0x6276, sheet: 0x62d7 } as const;
const WAITS = new Set<number>(Object.values(INN_WAITS));
export const isInnWait = (at: number) => WAITS.has(at);

export const innDbg: { extra?: { at: number; n: number } } = {};
export const innCover: Record<string, number> = {};
const hit = (k: string) => { innCover[k] = (innCover[k] ?? 0) + 1; };
function I(h: Host, a: number, n: number) { h.charge(n + (innDbg.extra?.at === a ? innDbg.extra.n : 0)); }
const AL = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
const BL = (r: MlRegs, v: number) => { r.bx = (r.bx & 0xff00) | (v & 0xff); };
const bl = (r: MlRegs) => r.bx & 0xff;
const ptext = (h: Host, r: MlRegs) => callPort(h, r, x => x.ptext());
const cout = (h: Host, r: MlRegs, c: number) => { AL(r, c); callPort(h, r, x => x.cout(c)); };
const at = (h: Host, row: number, col: number) => { h.m.w8(0x3bdd, row); h.m.w8(0x3bdc, col); };
const TOWN = 0x45e8, PARTY = 0x2395;
type Kind = 'inn' | 'menu';
const wait = (h: Host, r: MlRegs, w: number, kind: Kind): MlStop => waitAt(h, r, w, kind);

/** `town` 0x6036 (reached by `jmp`, counted by the caller; or an image run's stop there) with AL = '1'..'5' */
export function town(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('town');
  m.w8(0x3bbc, r.ax & 0xff); I(h, 0x6036, 1);
  callPort(h, r, x => x.outline());
  at(h, 0, 0x0a); r.bx = 0; I(h, 0x603c, 5); cout(h, r, 0x28);
  const d = m.r8(0x3bbc); I(h, 0x604f, 1); cout(h, r, d);
  m.w16(0x3bd4, 0x2607); I(h, 0x6055, 1); ptext(h, r);
  const t = (m.r8(0x3bbc) - 0x30) & 0xff; m.w8(0x3bbc, t); AL(r, t); I(h, 0x605e, 5);
  const names = [0x2611, 0x261a, 0x2624, 0x262b, 0x2630];
  let k = 1;
  for (; k <= 5; k++) { I(h, 0x6068, 2); if (t === k) break; }
  if (k <= 5) { m.w16(0x3bd4, names[k - 1]); I(h, 0x606c, k < 5 ? 2 : 1); } else hit('townOther');
  ptext(h, r);
  r.bx = 0; I(h, 0x60a9, 1);
  for (let b = 0; b < 0x12; b++) {
    const v = m.r8(TOWN + b); BL(r, b); AL(r, v); I(h, 0x60ac, 3);
    if (v === m.r8(0x3bbc)) return listHead(h, r);
    I(h, 0x60b6, 3);
  }
  BL(r, 0x12);
  return innoone(h, r, 'inn');
}

/** `innoone` 0x60BD (falls through from `town`, or `jmp` from view all, counted by the caller) */
export function innoone(h: Host, r: MlRegs, kind: Kind): MlStop {
  const m = h.m;
  hit('innoone');
  at(h, 5, 8); r.bx = 8; I(h, 0x60bd, 5); cout(h, r, 0x4e);
  I(h, 0x60d0, 1); cout(h, r, 0x4f);
  m.w8(0x3bdc, m.r8(0x3bdc) + 1); m.w16(0x3bd4, 0x2639); I(h, 0x60d5, 2); ptext(h, r);
  escbtm(h, r);
  return wait(h, r, INN_WAITS.noone, kind);
}
function nooneKey(h: Host, r: MlRegs, al: number, kind: Kind): MlStop {
  I(h, 0x60e8, 2);
  if (al === 0x1b) { hit('nooneEsc'); I(h, 0x60ec, 1); return gostart(h, r); }
  hit('nooneIgnored');
  return wait(h, r, INN_WAITS.noone, kind);
}

/** 0x60EF: the heading of the list */
function listHead(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  at(h, 3, 0x0a); r.bx = 3; AL(r, 0x0a); m.w16(0x3bd4, 0x2639); I(h, 0x60ef, 5); ptext(h, r);
  return list(h, r);
}

/** 0x6104: the town's records, the option lines, the wait */
function list(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('list');
  m.w16(0x3bd6, 0x3cfa); at(h, 6, 2); r.bx = 0; r.bp = 0; AL(r, 0x3c); I(h, 0x6104, 10);
  for (;;) {
    const v = m.r8((TOWN + r.bp) & 0xffff); AL(r, v); I(h, 0x6122, 3);
    if (v === m.r8(0x3bbc)) {
      hit('listRow');
      r.cx = r.bp; m.w8(0x3bbb, r.bp & 0xff); I(h, 0x6140, 2);
      r.bp = 0; I(h, 0x6146, 1);
      let inParty = false;
      for (;;) {
        const p = m.r8(PARTY + r.bp); AL(r, p); I(h, 0x6149, 3);
        if (p === m.r8(0x3bbb)) { inParty = true; break; }
        r.bp = (r.bp + 1) & 0xff; r.cx = r.bp; I(h, 0x6153, 5);
        if (r.bp >= 6) break;
      }
      if (inParty) { hit('listIn'); I(h, 0x6167, 1); cout(h, r, 0x40); } else { I(h, 0x615f, 1); cout(h, r, 0x20); I(h, 0x6164, 1); }
      I(h, 0x616c, 2); cout(h, r, (bl(r) + 0x41) & 0xff);
      I(h, 0x6173, 1); cout(h, r, 0x29);
      r.ax = m.r16(0x3bd6); m.w16(0x3bd4, r.ax); I(h, 0x6178, 2); ptext(h, r);
      BL(r, bl(r) + 1);
      m.w8(0x3bdd, m.r8(0x3bdd) + 1); const row = m.r8(0x3bdd); AL(r, row); I(h, 0x6181, 5);
      if (row === 0x0f) { hit('listWrap'); m.w8(0x3bdd, 6); AL(r, 6); I(h, 0x618e, 2); }
      I(h, 0x6193, 2);
      const col = bl(r) >= 9 ? 0x14 : 2;
      if (col === 0x14) hit('listCol2');
      m.w8(0x3bdc, col); AL(r, col); r.bp = m.r16(0x3bbb) & 0xff; I(h, 0x6198, 5);
    }
    // 0x612C
    m.w16(0x3bd6, (m.r16(0x3bd6) + 0x7f) & 0xffff); r.bp = (r.bp + 1) & 0xff; r.cx = r.bp; I(h, 0x612c, 6);
    if (r.bp >= 0x12) { I(h, 0x613d, 1); break; }
  }
  // 0x61B7
  const lim = (bl(r) + 0x40) & 0xff; m.w8(0x3bbb, lim); AL(r, lim);
  at(h, 0x13, 0x0d); r.bx = 0x0d; m.w16(0x3bd4, 0x264e); I(h, 0x61b7, 8); ptext(h, r);
  I(h, 0x61d5, 1); cout(h, r, m.r8(0x3bbb));
  m.w16(0x3bd4, 0x2654); I(h, 0x61db, 1); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 6); r.bx = 6; m.w16(0x3bd4, 0x265e); I(h, 0x61e4, 4); ptext(h, r);
  I(h, 0x61f8, 1); cout(h, r, m.r8(0x3bbb));
  m.w16(0x3bd4, 0x266b); I(h, 0x61fe, 1); ptext(h, r);
  m.w8(0x3bdd, m.r8(0x3bdd) + 2); m.w8(0x3bbb, m.r8(0x3bbb) + 1); m.w8(0x3bdc, 0x0d); r.bx = 0; I(h, 0x6207, 6);
  let any = false;
  for (let b = 0; b < 6; b++) {
    const p = m.r8(PARTY + b); BL(r, b); AL(r, p); I(h, 0x621d, 3);
    if (!(p & 0x80)) { any = true; break; }
    I(h, 0x6225, 3);
  }
  if (any) { m.w16(0x3bd4, 0x2678); I(h, 0x6235, 1); } else { hit('listNobody'); BL(r, 6); m.w16(0x3bd4, 0x2384); I(h, 0x622c, 2); }
  ptext(h, r);
  at(h, 0x10, 0x0a); r.bx = 0; I(h, 0x623e, 5);
  let free = false;
  for (let b = 0; b < 6; b++) {
    const p = m.r8(PARTY + b); BL(r, b); AL(r, p); I(h, 0x624f, 3);
    if (p & 0x80) { free = true; break; }
    I(h, 0x6257, 3);
  }
  if (free) { m.w16(0x3bd4, 0x237c); I(h, 0x6267, 1); } else { hit('listFull'); BL(r, 6); m.w16(0x3bd4, 0x25f1); I(h, 0x625e, 2); }
  ptext(h, r);
  escbtm(h, r);
  return wait(h, r, INN_WAITS.roster, 'inn');
}

function rosterKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x6276, 2);
  if (al === 0x58) { I(h, 0x627a, 1); return exit(h, r); }
  I(h, 0x627d, 2);
  if (al === 0x1b) { hit('rosterEsc'); I(h, 0x6281, 1); return gostart(h, r); }
  I(h, 0x6284, 2);
  if (al >= 0x41) {
    I(h, 0x628b, 2);
    if (al >= m.r8(0x3bbb)) { hit('rosterIgnored'); return wait(h, r, INN_WAITS.roster, 'inn'); }
    // a letter: the record's sheet
    hit('rosterSheet');
    r.bx = (al - 0x40) & 0xff; m.w16(0x3bd6, 0x3cfa); r.bp = 0; AL(r, 0x3c); I(h, 0x6291, 10);
    for (;;) {
      const v = m.r8((TOWN + r.bp) & 0xffff); AL(r, v); I(h, 0x62a6, 3);
      if (v === m.r8(0x3bbc)) { BL(r, bl(r) - 1); I(h, 0x62b0, 2); if (bl(r) === 0) break; }
      r.bp = (r.bp + 1) & 0xff; m.w16(0x3bd6, (m.r16(0x3bd6) + 0x7f) & 0xffff); I(h, 0x62b4, 4);
    }
    return sheet(h, r);
  }
  I(h, 0x6288, 1);                                           // jmp 0x62E4
  I(h, 0x62e4, 2);
  if (al < 1) { hit('rosterIgnored'); I(h, 0x62f1, 1); return wait(h, r, INN_WAITS.roster, 'inn'); }
  const a = (al + 0x40) & 0xff; AL(r, a); I(h, 0x62e8, 4);
  if (!(a < m.r8(0x3bbb))) { hit('rosterIgnored'); I(h, 0x62f1, 1); return wait(h, r, INN_WAITS.roster, 'inn'); }
  // 0x62F3: Ctrl+letter n -> the n-th record of the town
  const n = (a - 0x40) & 0xff; m.w8(0x3bbe, n); AL(r, n); r.bx = 0; r.bp = 0; I(h, 0x62f3, 6);
  for (;;) {
    const v = m.r8((TOWN + r.bp) & 0xffff); AL(r, v); I(h, 0x6300, 3);
    if (v === m.r8(0x3bbc)) { BL(r, bl(r) + 1); I(h, 0x630a, 1); }
    r.bp = (r.bp + 1) & 0xff; I(h, 0x630c, 4);
    if (bl(r) === m.r8(0x3bbe)) break;
  }
  r.bp = (r.bp - 1) & 0xff; r.cx = r.bp; m.w8(0x3bbe, r.bp); I(h, 0x6317, 4);
  r.bp = 0; I(h, 0x6322, 1);
  for (;;) {
    const p = m.r8(PARTY + r.bp); AL(r, p); I(h, 0x6325, 3);
    if (p === m.r8(0x3bbe)) {
      hit('drop');
      m.w8(PARTY + r.bp, 0xff); AL(r, 0xff); I(h, 0x635f, 3);
      return list(h, r);
    }
    r.bp = (r.bp + 1) & 0xff; r.cx = r.bp; I(h, 0x632f, 5);
    if (r.bp >= 6) break;
  }
  r.bp = 0; I(h, 0x633b, 1);
  for (;;) {
    const p = m.r8(PARTY + r.bp); AL(r, p); I(h, 0x633e, 3);
    if (p & 0x80) {
      hit('add');
      const s = m.r8(0x3bbe); m.w8(PARTY + r.bp, s); AL(r, s); I(h, 0x6355, 3);
      return list(h, r);
    }
    r.bp = (r.bp + 1) & 0xff; r.cx = r.bp; I(h, 0x6346, 5);
    if (r.bp >= 6) break;
  }
  hit('addFull'); I(h, 0x6352, 1);
  return wait(h, r, INN_WAITS.roster, 'inn');
}

/** 0x62C0: a record's sheet */
function sheet(h: Host, r: MlRegs): MlStop {
  callPort(h, r, x => x.home());
  at(h, 0, 0); r.bx = 0; I(h, 0x62c3, 3);
  I(h, 0x62ce, 1); notparty(h, r);
  escbtm(h, r);
  return wait(h, r, INN_WAITS.sheet, 'inn');
}
function sheetKey(h: Host, r: MlRegs, al: number): MlStop {
  I(h, 0x62d7, 2);
  if (al !== 0x1b) { hit('sheetIgnored'); return wait(h, r, INN_WAITS.sheet, 'inn'); }
  hit('sheetEsc');
  AL(r, (h.m.r8(0x3bbc) + 0x30) & 0xff); I(h, 0x62db, 4);
  return town(h, r);
}

/** the five towns' starts 0x63F5..0x649A: the facing helper, AL / BL the screen key, the square */
const STARTS: { f: 'n' | 'w' | 'e'; al: number; bl: number; x: number; y: number }[] = [
  { f: 'n', al: 4, bl: 6, x: 8, y: 3 }, { f: 'w', al: 3, bl: 0x0c, x: 3, y: 0x0c }, { f: 'w', al: 3, bl: 2, x: 0x0e, y: 0x0d },
  { f: 'e', al: 2, bl: 8, x: 0x0b, y: 8 }, { f: 'n', al: 0x1a, bl: 0x0b, x: 4, y: 4 },
];
/** 0x64B1 (north), 0x652C (west), 0x64DA (east): the eight facing bytes DS:0x3C3D..0x3C44 (each helper 8 x mov al / mov [..], ret) */
const FACE = { n: [0xc0, 0x03, 0x30, 0x0c, 0x10, 0xff, 0x01, 0xf0], w: [0x03, 0x0c, 0xc0, 0x30, 0xff, 0xf0, 0x10, 0x01], e: [0x30, 0xc0, 0x0c, 0x03, 0x01, 0x10, 0xf0, 0xff] } as const;

/** 0x6368: X */
function exit(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  r.bx = 0; I(h, 0x6368, 1);
  let any = false;
  for (let b = 0; b < 6; b++) {
    const p = m.r8(PARTY + b); BL(r, b); AL(r, p); I(h, 0x636b, 3);
    if (!(p & 0x80)) { any = true; break; }
    I(h, 0x6373, 3);
  }
  if (!any) { hit('exitNobody'); BL(r, 6); I(h, 0x637a, 1); return wait(h, r, INN_WAITS.roster, 'inn'); }
  hit('exit');
  for (let i = 0; i < 6; i++) m.w16(0x3ca8 + 2 * i, 0x45fc + 0x80 * i);
  r.ax = 0x45fc + 0x80 * 6; r.di = 0x3ca8 + 12; r.cx = 0; I(h, 0x637d, 3 + 4 * 6);
  m.w16(0x2536, 0x3ca8); r.ax = 0x3ca8; r.bx = 0; I(h, 0x6390, 3);
  for (let b = 0; ;) {
    const p = m.r8(PARTY + b); BL(r, b); AL(r, p); I(h, 0x6399, 3);
    if (!(p & 0x80)) {
      // 0x63AB: the record of roster slot p to the next party copy
      m.w8(0x3bba, b); m.w8(0x3bb8, p); m.w16(0x3bd6, 0x3cfa); r.ax = 0x3cfa; r.bx = 0; I(h, 0x63ab, 5);
      for (let k = 0; ; k++) {
        BL(r, k); I(h, 0x63bb, 2);
        if (k === m.r8(0x3bb8)) break;
        m.w16(0x3bd6, (m.r16(0x3bd6) + 0x7f) & 0xffff); I(h, 0x63c1, 3);
      }
      const di0 = m.r16(0x2536), si = m.r16(di0), di = m.r16(0x3bd6);
      for (let bp = 0; bp < 0x7f; bp++) m.w8((bp + si) & 0xffff, m.r8((bp + di) & 0xffff));
      r.si = si; r.di = di; r.bp = 0x7f; AL(r, m.r8((0x7e + di) & 0xffff)); I(h, 0x63ca, 4 + 5 * 0x7f);
      m.w8(0x3bc0, m.r8(0x3bc0) + 1); m.w16(0x2536, (m.r16(0x2536) + 2) & 0xffff);
      r.bx = m.r8(0x3bba); I(h, 0x63e1, 6);
      b = r.bx;
    }
    // 0x63A1
    b = (b + 1) & 0xff; BL(r, b); I(h, 0x63a1, 3);
    if (b >= 6) { I(h, 0x63a8, 1); break; }
  }
  // 0x63F5: the town's start
  const t = m.r8(0x3bbc); AL(r, t); I(h, 0x63f5, 1);
  let k = 1;
  for (; k <= 5; k++) { I(h, 0x63f8, 2); if (t === k) break; }
  if (k > 5) { hit('exitOther'); I(h, 0x649d, 1); return gostart(h, r); }
  const s = STARTS[k - 1];
  I(h, 0x63fc, 1);                                           // call the facing helper
  FACE[s.f].forEach((v, i) => m.w8(0x3c3d + i, v)); AL(r, FACE[s.f][7]); I(h, 0x64b1, 17);
  AL(r, s.al); BL(r, s.bl); r.bx = s.bl; m.w8(0x3c38, s.x); m.w8(0x3c39, s.y); r.bp = s.y; r.cx = s.y; I(h, 0x63ff, 9);
  return innLoad(h, r);
}

/** a key at one of the inn's waits (after `wait_`), as menu.ts' `menuWaitKey` dispatches it */
export function innKey(h: Host, at: number, r: MlRegs, al: number, kind: Kind): MlStop {
  switch (at) {
    case INN_WAITS.noone: return nooneKey(h, r, al, kind);
    case INN_WAITS.roster: return rosterKey(h, r, al);
    case INN_WAITS.sheet: return sheetKey(h, r, al);
  }
  throw new Error(`inn: no ported wait at ${at.toString(16)}`);
}

/**
 * The town services as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, eleventh piece; docs/mm1/remake-plan.md "Run-time ports, P4").
 *
 * A special cell's handler (overlay code, still run from the image: `rt-port-mm1-overlays`) calls one of MM.EXE's services; the image run stops at the
 * service's first instruction (runtime.ts `SERVICES`) and the engine continues here with the run's registers. Every service leaves through `outbl2` 0x29F4
 * (`clear7`, the party turned round, `pnames`, `jmp draw`), so the image is not needed again:
 * - training 0x1B08 (`right6` 0x2A3A: the next level's experience and fee; the level up with its hit-point roll by endurance and the spell levels),
 * - food 0x1DF3 (Y / N: every member who can pay gets 40 days),
 * - the temple 0x1F2D (`right7` 0x2CC6: heal, uncurse, realign, donate with its 1-in-15 blessing),
 * - the blacksmith 0x2196 (three lists to buy from by the town's tables, sell with the price halved for an item without charges),
 * - the tavern 0x2544 (drink with its drunk roll against endurance, tip for a tip, a rumour),
 * - a statue 0x276C (BP = its number: three lines, a pause, the text, any key).
 * Shared: `twntop` 0x2F3E, the member line 0x249F with `crout` 0x2813, `deduct` 0x2ED7, `nogold` 0x2437 / 0x2459, 0x247D, the pause 0x2461, the item lists
 * 0x2829 / 0x28C2 / 0x28DE / 0x28FA and the class mark 0x2EAB. Each block with the listing's count (mm.lst). Checked against the image run by `services.test.ts`.
 */
import type { Host } from './battle-driver.ts';
import { callPort, waitBegin, type MlRegs, type MlStop } from './mainloop.ts';
import { rnd } from './explore-keys.ts';
import { gatgold } from './sheet-items.ts';
import { getinf } from './sheet.ts';
import type { Scr } from '../screen.ts';

/** tests: a block hook and how often each branch ran */
export const svcDbg: { on?: (a: number, n: number) => void; extra?: (a: number) => number } = {};
export const svcCover: Record<string, number> = {};
const hit = (k: string) => { svcCover[k] = (svcCover[k] ?? 0) + 1; };
function I(h: Host, a: number, n: number) { svcDbg.on?.(a, n); h.charge(n + (svcDbg.extra?.(a) ?? 0)); }
const AL = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
const BL = (r: MlRegs, v: number) => { r.bx = (r.bx & 0xff00) | (v & 0xff); };
function cp(h: Host, r: MlRegs, a: number, f: (x: Scr) => void) { I(h, a, 0); callPort(h, r, f); }
const D = (h: Host) => h.m.r16(0x3bd6);
const rd = (h: Host, o: number) => h.m.r8((o + D(h)) & 0xffff);
const wr = (h: Host, o: number, v: number) => h.m.w8((o + D(h)) & 0xffff, v & 0xff);
const ph2 = (h: Host, r: MlRegs, a: number) => cp(h, r, a, x => x.ph2());
const pdec = (h: Host, r: MlRegs, a: number) => cp(h, r, a, x => x.pdec());
/** row, column, text pointer (DS:0x3BC3 / 0x3BC4 / 0x3BD4) */
function at(h: Host, row: number | undefined, col: number | undefined, text?: number) {
  const m = h.m;
  if (row !== undefined) m.w8(0x3bc3, row);
  if (col !== undefined) m.w8(0x3bc4, col);
  if (text !== undefined) m.w16(0x3bd4, text);
}
/** `mov al, [3BC4]; mov [3BDC], al; mov al, [3BC3]; mov [3BDD], al` (pdec's cursor) */
function cur(h: Host, r: MlRegs) { const m = h.m; m.w8(0x3bdc, m.r8(0x3bc4)); m.w8(0x3bdd, m.r8(0x3bc3)); AL(r, m.r8(0x3bc3)); }
/** and back, the column + `inc` */
function back(h: Host, r: MlRegs, inc: number) { const m = h.m; m.w8(0x3bc3, m.r8(0x3bdd)); m.w8(0x3bc4, m.r8(0x3bdc) + inc); AL(r, m.r8(0x3bdc)); }
function noises(h: Host, r: MlRegs, a: number, n: number) { AL(r, n); I(h, a, 2); h.sink.noises(h.m, n); }

/** the services' entries (the image run stops there: runtime.ts `SERVICES`) and their key waits (return addresses of their `call wait_`) */
export const SVC = { training: 0x1b08, food: 0x1df3, temple: 0x1f2d, blacks: 0x2196, tavern: 0x2544, statue: 0x276c } as const;
export const SVC_WAITS = { training: 0x1b2b, food: 0x1e63, temple: 0x1f50, blacks: 0x21ec, buyA: 0x2247, buyB: 0x227b, sell: 0x22ad, buyC: 0x2361, tavern: 0x256c, statue: 0x27d2 } as const;
const WAITS = new Set<number>(Object.values(SVC_WAITS));
type Kind = 'cell' | 'explore';
let kind0: Kind = 'cell';
function ask(h: Host, r: MlRegs, a: number): MlStop { I(h, a - 3, 1); waitBegin(h); return { t: 'wait', at: a, regs: r, kind: kind0 }; }

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// shared

/** `mov bx, n; call 0x2461` at `a` (or the call alone, counted by the caller): `delay`, a timing leaf of the engine's runs (BX x DS:0xDA4 units) */
function delay(h: Host, r: MlRegs, a: number | undefined, bx: number) {
  r.bx = bx; if (a !== undefined) I(h, a, 2);
  h.delayLeaf((bx * h.m.r16(0xda4)) & 0xffff, 'delay');
}
/** `mov bx, n; call twntop` at `a`: the service's title */
function twntop(h: Host, r: MlRegs, a: number, n: number) {
  const m = h.m;
  r.bx = n; I(h, a, 2);
  r.bx = n * 2; r.ax = m.r16(r.bx + 0x175f); at(h, 0x0f, 0x0a, r.ax); AL(r, 0x0f); I(h, 0x2f3e, 8); ph2(h, r, 0x2f53);
  I(h, 0x2f56, 1);
}
/** `jmp outbl2` 0x29F4 (the jump counted by the caller): `clear7`, the facing and its neighbours turned round, `pnames`, `jmp draw` */
function outbl2(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('out');
  cp(h, r, 0x29f4, x => x.clear7());
  for (const [a, b] of [[0x3c3d, 0x3c40], [0x3c3e, 0x3c3f], [0x3c41, 0x3c44], [0x3c42, 0x3c43]]) { const x = m.r8(a), y = m.r8(b); m.w8(b, x); m.w8(a, y); AL(r, x); r.bx = y; }
  I(h, 0x29f7, 21);
  cp(h, r, 0x45f7, x => x.pnames());
  I(h, 0x45fa, 1);
  return { t: 'draw' };
}
/** `crout` 0x2813 (its call counted by the caller): the next row, column 0, row 24 -> 0 */
function crout(h: Host, r: MlRegs) {
  const m = h.m, v = (m.r8(0x3bc3) + 1) & 0xff; m.w8(0x3bc3, v); m.w8(0x3bc4, 0); AL(r, v); I(h, 0x2813, 6);
  if (v >= 0x18) { m.w8(0x3bc3, 0); AL(r, 0); I(h, 0x2823, 2); }
  I(h, 0x2828, 1);
}
/** 0x249F (call counted by the caller): the member's name, gold, and the menu's line by DS:0x1537 */
function member(h: Host, r: MlRegs) {
  const m = h.m, d = D(h);
  at(h, 0x11, 0, d); r.ax = d; I(h, 0x249f, 6); ph2(h, r, 0x24af);
  I(h, 0x24b2, 1); crout(h, r);
  at(h, undefined, undefined, 0x1500); I(h, 0x24b5, 1); ph2(h, r, 0x24bb);
  r.bp = 0x3b; r.di = d; m.w8(0x3c14, rd(h, 0x39)); m.w8(0x3c15, rd(h, 0x3a)); m.w8(0x3c16, rd(h, 0x3b)); cur(h, r); I(h, 0x24be, 18); pdec(h, r, 0x24f2);
  back(h, r, 0); I(h, 0x24f5, 4); I(h, 0x2501, 1); crout(h, r);
  I(h, 0x2504, 1); crout(h, r);
  const k = m.r8(0x1537); AL(r, k); I(h, 0x2507, 3);
  if (!k) { m.w16(0x3bd4, 0x1507); I(h, 0x2527, 1); ph2(h, r, 0x252d); }
  else {
    I(h, 0x250e, 2);
    if (k === 1) { m.w16(0x3bd4, 0x14d2); I(h, 0x2512, 2); } else { m.w16(0x3bd4, 0x14f0); I(h, 0x251b, 1); }
    ph2(h, r, 0x2521); I(h, 0x2524, 1);
  }
  at(h, 0x17, 0, 0x1526); AL(r, 0); I(h, 0x2530, 5); ph2(h, r, 0x2540);
  I(h, 0x2543, 1);
}
/** `nogold` 0x2437 / the pack full 0x2459 (`text`), from 0x243D: sound 2, the message, a pause; `ret` */
function nogold(h: Host, r: MlRegs, full = false) {
  hit(full ? 'packFull' : 'noGold');
  h.m.w16(0x3bd4, full ? 0x1498 : 0x1475); I(h, full ? 0x2459 : 0x2437, full ? 2 : 1);
  tail243d(h, r);
}
function tail243d(h: Host, r: MlRegs) {
  noises(h, r, 0x243d, 2);
  cp(h, r, 0x2442, x => x.clrtext4());
  at(h, 0x16, 9); AL(r, 9); I(h, 0x2445, 4);
  tail244f(h, r);
}
function tail244f(h: Host, r: MlRegs) { ph2(h, r, 0x244f); delay(h, r, 0x2452, 3); I(h, 0x2458, 1); }
/** `deduct` 0x2ED7 (call counted by the caller): the gold less DS:0x175A (word); false = paid, true = `nogold` (CF) */
function deduct(h: Host, r: MlRegs): boolean {
  const m = h.m, d = D(h);
  const g = rd(h, 0x39) | rd(h, 0x3a) << 8 | rd(h, 0x3b) << 16, c = m.r8(0x175a) | m.r8(0x175b) << 8, v = g - c;
  m.w8(0x175c, v & 0xff); m.w8(0x175d, (v >> 8) & 0xff); m.w8(0x175e, (v >> 16) & 0xff); r.bp = 0x3b; r.di = d; AL(r, (v >> 16) & 0xff); I(h, 0x2ed7, 16);
  const short = v < 0;
  if (!short) { wr(h, 0x39, v); wr(h, 0x3a, v >> 8); wr(h, 0x3b, v >> 16); I(h, 0x2efd, 15); }
  else { I(h, 0x2f38, 1); nogold(h, r); I(h, 0x2f3b, 2); }
  for (const a of [0x175a, 0x175b, 0x175c, 0x175d, 0x175e]) m.w8(a, 0);
  AL(r, 0); I(h, 0x2f26, 7);
  return short;
}
/** the member digits 1..6 (`base` = the `cmp al, 31h` block; `six`: the `cmp al, 37h` test is there): false = not a member, else DS:0x3BD6 = that one */
function pick(h: Host, r: MlRegs, al: number, base: number, six: boolean, sel: number, n: number, tavern = false): boolean {
  const m = h.m;
  I(h, base, 2); if (al < 0x31) return false;
  if (six) { I(h, base + 4, 2); if (al >= 0x37) return false; }
  const k = (al - 0x31) & 0xff; AL(r, k); I(h, base + (six ? 8 : 4), 5);
  if (k >= m.r8(0x3bc0)) return false;
  hit('pick');
  if (tavern) m.w8(0xda7, k);
  r.bx = k * 2; m.w8(0x3bd6, m.r8(r.bx + 0x3ca8)); m.w8(0x3bd7, m.r8(r.bx + 0x3ca9)); AL(r, m.r8(0x3bd7)); I(h, sel, n);
  return true;
}
/** `call 0x7636` at `a` (G: gather the party's gold to this member) */
function gather(h: Host, r: MlRegs, a: number) { hit('gather'); I(h, a, 1); gatgold(h, r); }

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// the entry

/** the service at `entry` with the image run's registers (`kind` = what the run was logged as) */
export function service(h: Host, entry: number, r: MlRegs, kind: Kind): MlStop {
  kind0 = kind;
  hit(entry.toString(16));
  switch (entry) {
    case SVC.training: return training(h, r);
    case SVC.food: return food(h, r);
    case SVC.temple: return temple(h, r);
    case SVC.blacks: return blacks(h, r);
    case SVC.tavern: return tavern(h, r);
    case SVC.statue: return statue(h, r);
  }
  throw new Error(`services: no service at ${entry.toString(16)}`);
}
/** a key at a service's wait; undefined = not one of them */
export function svcKey(h: Host, a: number, r: MlRegs, al: number, kind?: string): MlStop | undefined {
  if (!WAITS.has(a)) return undefined;
  kind0 = kind === 'explore' ? 'explore' : 'cell';
  const W = SVC_WAITS;
  switch (a) {
    case W.training: return trainingKey(h, r, al);
    case W.food: return foodKey(h, r, al);
    case W.temple: return templeKey(h, r, al);
    case W.blacks: return blacksKey(h, r, al);
    case W.buyA: case W.buyB: case W.buyC: return buyKey(h, r, a, al);
    case W.sell: return sellKey(h, r, al);
    case W.tavern: return tavernKey(h, r, al);
    default: I(h, 0x27d2, 1); return outbl2(h, r);
  }
}
const first = (h: Host, r: MlRegs, a: number) => { const m = h.m; m.w8(0x3bd6, m.r8(0x3ca8)); m.w8(0x3bd7, m.r8(0x3ca9)); AL(r, m.r8(0x3ca9)); I(h, a, 4); };

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// food

function food(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  twntop(h, r, 0x1df3, 1);
  cp(h, r, 0x1df9, x => x.clrtext4());
  at(h, 0x15, 0, 0x13db); AL(r, 0); I(h, 0x1dfc, 5); ph2(h, r, 0x1e0c);
  r.bx = 0; I(h, 0x1e0f, 1); cp(h, r, 0x1e12, x => x.getod(0));
  const bl = ((r.ax & 0xff) - 1) & 0xff; r.bx = bl; const p = m.r8(bl + 0x13d6); m.w8(0x13d5, p); m.w8(0x3c14, p); cur(h, r); I(h, 0x1e15, 10); pdec(h, r, 0x1e31);
  back(h, r, 1); m.w16(0x3bd4, 0x13fb); I(h, 0x1e34, 6); ph2(h, r, 0x1e4a);
  at(h, 0x17, 0x0a, 0x1401); AL(r, 0x0a); I(h, 0x1e4d, 5); ph2(h, r, 0x1e5d);
  return ask(h, r, SVC_WAITS.food);
}
function foodKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x1e63, 2);
  if (al !== 0x59) { I(h, 0x1e67, 2); if (al !== 0x4e) return ask(h, r, SVC_WAITS.food); hit('foodNo'); I(h, 0x1e6b, 1); return outbl2(h, r); }
  hit('foodYes');
  r.bx = 0; m.w8(0x13d2, 0); m.w8(0x13d3, 0); m.w8(0x13d4, 0); I(h, 0x1e6e, 4);
  for (let bl = 0; ; ) {
    r.bp = bl * 2; m.w8(0x3bd6, m.r8(r.bp + 0x3ca8)); m.w8(0x3bd7, m.r8(r.bp + 0x3ca9)); AL(r, m.r8(0x3bd7)); I(h, 0x1e7d, 10);
    // 0x1ED0: the gold less the price; paid: +0x3E = 40
    const d = D(h), g = rd(h, 0x39) | rd(h, 0x3a) << 8 | rd(h, 0x3b) << 16, v = g - m.r8(0x13d5);
    m.w8(0x13d2, v & 0xff); m.w8(0x13d3, (v >> 8) & 0xff); m.w8(0x13d4, (v >> 16) & 0xff); r.bp = 0x3b; r.di = d; AL(r, v >> 16); I(h, 0x1ed0, 16);
    if (v < 0) { hit('foodShort'); I(h, 0x1ef4, 1); }
    else { m.w8(0x13d1, m.r8(0x13d1) + 1); wr(h, 0x39, v); wr(h, 0x3a, v >> 8); wr(h, 0x3b, v >> 16); wr(h, 0x3e, 0x28); r.bp = 0x3e; AL(r, 0x28); I(h, 0x1ef5, 20); }
    bl++; BL(r, bl); I(h, 0x1e99, 3);
    if (bl >= m.r8(0x3bc0)) break;
  }
  cp(h, r, 0x1ea1, x => x.clrtext4());
  at(h, 0x16, 0x0a); const n = m.r8(0x13d1); AL(r, n); I(h, 0x1ea4, 7);
  if (!n) { m.w16(0x3bd4, 0x1415); I(h, 0x1eb5, 2); } else { m.w16(0x3bd4, 0x1427); I(h, 0x1ebe, 1); }
  ph2(h, r, 0x1ec4);
  delay(h, r, 0x1ec7, 3);
  I(h, 0x1ecd, 1);
  return outbl2(h, r);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// training

function training(h: Host, r: MlRegs): MlStop {
  twntop(h, r, 0x1b08, 0);
  first(h, r, 0x1b0e);
  return trainTop(h, r);
}
function trainTop(h: Host, r: MlRegs): MlStop {
  h.m.w8(0x1537, 0); AL(r, 0); I(h, 0x1b1a, 2); cp(h, r, 0x1b1f, x => x.clrall7());
  I(h, 0x1b22, 1); member(h, r);
  I(h, 0x1b25, 1); right6(h, r);
  return ask(h, r, SVC_WAITS.training);
}
function trainingKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m, W = SVC_WAITS.training;
  I(h, 0x1b2b, 2); if (al === 0x1b) { I(h, 0x1b2f, 1); return outbl2(h, r); }
  I(h, 0x1b32, 2);
  if (al !== 0x41) {
    I(h, 0x1b36, 2); if (al === 0x47) { gather(h, r, 0x1b3a); I(h, 0x1b3d, 1); return trainTop(h, r); }
    return pick(h, r, al, 0x1b3f, true, 0x1b51, 9) ? trainTop(h, r) : ask(h, r, W);
  }
  const can = m.r8(0x15e5); AL(r, can); I(h, 0x1b68, 3);
  if (!can) return ask(h, r, W);
  const c = rd(h, 0x3f); r.bp = 0x3f; r.di = D(h); AL(r, c); I(h, 0x1b6f, 5);
  if (c) { hit('trainCond'); I(h, 0x1b7c, 1); notWell(h, r); I(h, 0x1b7f, 1); return trainTop(h, r); }
  const pay = m.r8(0x15e4); AL(r, pay); I(h, 0x1b81, 3);
  if (!pay) { I(h, 0x1b88, 1); nogold(h, r); I(h, 0x1b8b, 1); return trainTop(h, r); }
  hit('trained');
  // 0x1B8D: the fee paid, level and its copy up, a year older (at most 220), +0x6C + 2
  wr(h, 0x39, m.r8(0x15e1)); wr(h, 0x3a, m.r8(0x15e2)); wr(h, 0x3b, m.r8(0x15e3));
  wr(h, 0x23, rd(h, 0x23) + 1); wr(h, 0x24, rd(h, 0x24) + 1);
  let age = (rd(h, 0x25) + 1) & 0xff; r.bp = 0x25; AL(r, age); I(h, 0x1b8d, 29);
  if (age >= 0xdc) { age = 0xdc; I(h, 0x1bcf, 1); }
  wr(h, 0x25, age); wr(h, 0x6c, rd(h, 0x6c) + 2);
  let cls = rd(h, 0x14); r.bp = 0x14; AL(r, cls); I(h, 0x1bd1, 12);
  if (!cls) { I(h, 0x1beb, 2); if (cls >= 7) { cls = 6; I(h, 0x1bef, 1); } }
  // 0x1BF1: the hit-point die by class (DS:0x1374), the endurance's bonus
  const bl = (cls - 1) & 0xff; r.bx = bl; AL(r, m.r8(bl + 0x1374)); I(h, 0x1bf1, 4);
  m.w8(0x3bb8, rnd(h, r, m.r8(bl + 0x1374)));
  const e = rd(h, 0x1b); r.bp = 0x1b; AL(r, e); I(h, 0x1bfe, 6);
  const T = [0x28, 0x23, 0x1e, 0x1b, 0x18, 0x15, 0x13, 0x11, 0x0f, 0x0d, 9, 7, 5];
  let j = T.findIndex(t => e >= t); if (j < 0) j = T.length;
  I(h, 0x1c0e, 2 * Math.min(j, T.length - 1));
  if (j < 10) { m.w8(0x3bb8, m.r8(0x3bb8) + 10 - j); I(h, 0x1c53, 10 - j + 1); }
  else if (j > 10) {
    for (let k = 0; k < j - 10; k++) {
      const v = (m.r8(0x3bb8) - 1) & 0xff; m.w8(0x3bb8, v); I(h, 0x1c3e, 2);
      if (!v) { hit('trainHp1'); m.w8(0x3bb8, 1); AL(r, 1); I(h, 0x1c7e, 2); break; }
      if (k === j - 11) I(h, 0x1c50, 1);
    }
  }
  // 0x1C83: max hit points + the roll; current = max
  const x = m.r8(0x3bb8); m.w8(0x137d, x);
  const hp = (rd(h, 0x35) | rd(h, 0x36) << 8) + x;
  wr(h, 0x35, hp); wr(h, 0x36, hp >> 8); wr(h, 0x34, hp >> 8); wr(h, 0x38, hp >> 8); wr(h, 0x33, hp); wr(h, 0x37, hp); r.bp = 0x37; AL(r, hp); I(h, 0x1c83, 24);
  // the spell level by class and level (DS:0x1374's classes 2 / 3: from level 7; 4 / 5: from 3)
  let sl: number | undefined;
  const lv = () => { const v = rd(h, 0x23); r.bp = 0x23; r.di = D(h); AL(r, v); return v; };
  if (bl >= 1) {
    I(h, 0x1cbb, 2);
    if (bl < 3) {
      const v = lv(); I(h, 0x1cc8, 5);
      if (v >= 7) { const k = [7, 9, 0x0b, 0x0d].indexOf(v); I(h, 0x1cd5, 2 * (k < 0 ? 4 : k + 1)); if (k >= 0) { sl = k + 1; I(h, 0x1cd9, 2); } }
    } else {
      I(h, 0x1cc0, 2);
      if (bl < 5) { const v = lv(); I(h, 0x1cf9, 5); const k = [3, 5, 7, 9, 0x0b, 0x0d].indexOf(v); I(h, 0x1d0b, 2 * (k < 0 ? 5 : k)); if (k >= 0) { sl = k + 2; I(h, 0x1d06, 2); } }
      else I(h, 0x1cc5, 1);
    }
  }
  if (sl === undefined) { AL(r, 0); I(h, 0x1d38, 2); }
  else { hit('trainSpell'); wr(h, 0x2f, sl); wr(h, 0x30, sl); r.bp = 0x30; AL(r, sl); I(h, 0x1d3d, 7); }
  m.w8(0x137c, sl ?? 0); I(h, 0x1d51, 1); noises(h, r, 0x1d53, 2);
  cp(h, r, 0x1d59, x2 => x2.clrtext4());
  at(h, 0x14, 0, 0x137e); AL(r, 0); I(h, 0x1d5c, 5); ph2(h, r, 0x1d6c);
  m.w8(0x3c14, rd(h, 0x23)); r.bp = 0x23; cur(h, r); I(h, 0x1d6f, 8); pdec(h, r, 0x1d87);
  at(h, 0x16, 7, 0x13a2); AL(r, 7); I(h, 0x1d8a, 5); ph2(h, r, 0x1d9a);
  m.w8(0x3c14, m.r8(0x137d)); cur(h, r); I(h, 0x1d9d, 6); pdec(h, r, 0x1daf);
  back(h, r, 1); m.w16(0x3bd4, 0x13ae); I(h, 0x1db2, 6); ph2(h, r, 0x1dc8);
  const s = m.r8(0x137c); AL(r, s); I(h, 0x1dcb, 3);
  if (s) { at(h, 0x17, 7, 0x13ba); AL(r, 7); I(h, 0x1dd2, 5); ph2(h, r, 0x1de2); }
  noises(h, r, 0x1de5, 2);
  delay(h, r, 0x1dea, 0x0a);
  I(h, 0x1df0, 1);
  return trainTop(h, r);
}
/** 0x247D (call counted by the caller): not well enough */
function notWell(h: Host, r: MlRegs) {
  cp(h, r, 0x247d, x => x.clrtext4());
  noises(h, r, 0x2480, 2);
  at(h, 0x16, 8, 0x14b1); AL(r, 8); I(h, 0x2485, 5); ph2(h, r, 0x2495);
  delay(h, r, 0x2498, 3);
  I(h, 0x249e, 1);
}
/** `right6` 0x2A3A (call counted by the caller): the experience the next level needs and the fee; DS:0x15E5 = may train, DS:0x15E4 = can pay */
function right6(h: Host, r: MlRegs) {
  const m = h.m;
  at(h, 0x12, 0x12, 0x166d); AL(r, 0x12); I(h, 0x2a3a, 5); ph2(h, r, 0x2a4a);
  const lv = rd(h, 0x23); m.w8(0x15d1, lv); m.w8(0x3c14, lv + 1); r.bp = 0x23; r.di = D(h); cur(h, r); I(h, 0x2a4d, 11); pdec(h, r, 0x2a6f);
  AL(r, lv); I(h, 0x2a72, 3);
  if (lv >= 0xc8) { hit('trainMax'); at(h, 0x14, 0x18, 0x1665); AL(r, 0x18); I(h, 0x2a79, 5); ph2(h, r, 0x2a89); m.w8(0x15e5, 0); AL(r, 0); I(h, 0x2a8c, 3); return; }
  r.bx = 0; AL(r, 0); I(h, 0x2a92, 2);
  for (let b = 0; b < 0x14; b++) { m.w8(0x15d2 + b, 0); I(h, 0x2a97, 4); }
  r.bx = 0x14;
  const cls = rd(h, 0x14); m.w8(0x15d2, cls); r.bp = 0x14; AL(r, cls); I(h, 0x2aa2, 6);
  let low: boolean;
  if (cls === 1) low = false;
  else { I(h, 0x2ab2, 2); if (cls === 4) low = false; else { I(h, 0x2ab6, 2); low = cls !== 6; } }
  // the experience table's base and step, the fee from the level's row (8 and up: the last)
  const [a0, a1, s0, s1, s2, top0, top1, fee0, fee1, blk, t8] = low ? [0xd0, 7, 0x40, 0x0d, 3, 0x0f, 0xa0, 0x15c3, 0x15ca, 0x2aba, 0x2ae2] : [0xdc, 5, 0xf0, 0x49, 2, 0x0b, 0xb8, 0x15b5, 0x15bc, 0x2b04, 0x2b2c];
  m.w8(0x15d3, a0); m.w8(0x15d4, a1); m.w8(0x15db, s0); m.w8(0x15dc, s1); m.w8(0x15dd, s2);
  let bl = m.r8(0x15d1); r.bx = bl; AL(r, s2); I(h, blk, 14);
  if (bl) {
    I(h, blk + 0x23, 2);
    if (bl >= 8) { m.w8(0x15df, top0); m.w8(0x15de, top1); AL(r, top1); I(h, t8, 5); }
    else { bl--; r.bx = bl; m.w8(0x15de, m.r8(bl + fee0)); m.w8(0x15df, m.r8(bl + fee1)); AL(r, m.r8(0x15df)); I(h, t8 + 0x0d, 6); }
  }
  if (low) I(h, 0x2b01, 1);
  // 0x2B4B: the base doubled for each level up to 7, then the step added for each level after
  r.bp = 0; bl = m.r8(0x15d1); r.bx = bl; I(h, 0x2b4b, 3);
  const need = () => m.r8(0x15d3) | m.r8(0x15d4) << 8 | m.r8(0x15d5) << 16 | m.r8(0x15d6) << 24;
  const put = (v: number) => { m.w8(0x15d3, v); m.w8(0x15d4, v >>> 8); m.w8(0x15d5, v >>> 16); m.w8(0x15d6, v >>> 24); };
  let bp = 0, doubling = true;
  for (;;) {
    bl = (bl - 1) & 0xff; BL(r, bl);
    if (doubling) {
      I(h, 0x2b54, 2); if (!bl) break;
      put((need() << 1) >>> 0); bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, 0x2b58, 10);
      if (bp >= 7) doubling = false;
    } else {
      I(h, 0x2b75, 2); if (!bl) break;
      const lo = m.r8(0x15db) + m.r8(0x15d3), mid = m.r8(0x15dc) + m.r8(0x15d4) + (lo >> 8), hi = m.r8(0x15dd) + m.r8(0x15d5) + (mid >> 8), top = m.r8(0x15d6) + (hi >> 8);
      m.w8(0x15d3, lo); m.w8(0x15d4, mid); m.w8(0x15d5, hi); m.w8(0x15d6, top); AL(r, top); I(h, 0x2b79, 14);
    }
  }
  // 0x2BA3: the need less the experience (+0x27..+0x2A)
  const xp = (rd(h, 0x27) | rd(h, 0x28) << 8 | rd(h, 0x29) << 16 | rd(h, 0x2a) << 24) >>> 0, n = need() >>> 0, diff = (n - xp) >>> 0;
  m.w8(0x15d7, diff); m.w8(0x15d8, diff >>> 8); m.w8(0x15d9, diff >>> 16); m.w8(0x15da, diff >>> 24); r.bp = 0x2a; r.di = D(h); AL(r, diff >>> 24); I(h, 0x2ba3, 20);
  if (n >= xp) {
    hit('trainNeedXp');
    I(h, 0x2bd1, 1);
    at(h, 0x14, 0x15, 0x16a1); AL(r, 0x15); I(h, 0x2c5f, 5); ph2(h, r, 0x2c6f);
    for (let i = 0; i < 4; i++) m.w8(0x3c14 + i, m.r8(0x15d7 + i));
    cur(h, r); I(h, 0x2c72, 12); pdec(h, r, 0x2c96);
    back(h, r, 1); m.w16(0x3bd4, 0x16a7); I(h, 0x2c99, 6); ph2(h, r, 0x2caf);
    at(h, 0x16, 0x14, 0x16ac); AL(r, 0x14); I(h, 0x2cb2, 5); ph2(h, r, 0x2cc2);
    I(h, 0x2cc5, 1); return;
  }
  at(h, 0x14, 0x15, 0x1681); AL(r, 0x15); I(h, 0x2bd4, 5); ph2(h, r, 0x2be4);
  m.w8(0x3c14, m.r8(0x15de)); m.w8(0x3c15, m.r8(0x15df)); cur(h, r); I(h, 0x2be7, 8); pdec(h, r, 0x2bff);
  back(h, r, 1); m.w16(0x3bd4, 0x1687); I(h, 0x2c02, 6); ph2(h, r, 0x2c18);
  at(h, 0x16, 0x12, 0x168c); AL(r, 0x12); I(h, 0x2c1b, 5); ph2(h, r, 0x2c2b);
  const g = rd(h, 0x39) | rd(h, 0x3a) << 8 | rd(h, 0x3b) << 16, fee = m.r8(0x15de) | m.r8(0x15df) << 8 | m.r8(0x15e0) << 16, v = g - fee;
  m.w8(0x15e1, v); m.w8(0x15e2, v >> 8); m.w8(0x15e3, v >> 16); r.bp = 0x3b; AL(r, v >> 16); I(h, 0x2c2e, 16);
  if (v >= 0) { m.w8(0x15e4, m.r8(0x15e4) + 1); I(h, 0x2c56, 1); }
  m.w8(0x15e5, m.r8(0x15e5) + 1); I(h, 0x2c5a, 2);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// the temple

function temple(h: Host, r: MlRegs): MlStop {
  twntop(h, r, 0x1f2d, 2);
  first(h, r, 0x1f33);
  return templeTop(h, r);
}
function templeTop(h: Host, r: MlRegs): MlStop {
  h.m.w8(0x1537, 0); AL(r, 0); I(h, 0x1f3f, 2); cp(h, r, 0x1f44, x => x.clrall7());
  I(h, 0x1f47, 1); member(h, r);
  I(h, 0x1f4a, 1); right7(h, r);
  return ask(h, r, SVC_WAITS.temple);
}
/** 0x1FC0-style `clc; jmp top` after a refused `deduct` */
function templeKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m, W = SVC_WAITS.temple;
  I(h, 0x1f50, 2); if (al === 0x1b) { I(h, 0x1f54, 1); return outbl2(h, r); }
  I(h, 0x1f57, 2);
  if (al === 0x41) {
    const lo = m.r8(0x1717); AL(r, lo); I(h, 0x1fa1, 3);
    if (!lo) { const hi = m.r8(0x1718); AL(r, hi); I(h, 0x1fa8, 3); if (!hi) return ask(h, r, W); }
    m.w8(0x175a, m.r8(0x1717)); m.w8(0x175b, m.r8(0x1718)); I(h, 0x1faf, 5);
    if (deduct(h, r)) { I(h, 0x1fbe, 1); I(h, 0x1fc0, 2); return templeTop(h, r); }
    hit('healed');
    I(h, 0x1fbe, 1);
    wr(h, 0x3f, 0); wr(h, 0x33, rd(h, 0x35)); wr(h, 0x34, rd(h, 0x36));
    const er = m.r8(0x1474); AL(r, er); r.bp = 0x34; I(h, 0x1fc4, 19);
    if (er) {
      wr(h, 0x25, rd(h, 0x25) + 0x0a);
      const e = rd(h, 0x1b); r.bp = 0x1b; AL(r, e); I(h, 0x1ffa, 12);
      if (e) { hit('healedEradicated'); wr(h, 0x1b, e - 1); wr(h, 0x1c, e - 1); r.bp = 0x1c; AL(r, e - 1); I(h, 0x2019, 9); }
    }
    I(h, 0x202e, 2); return templeTop(h, r);
  }
  I(h, 0x1f5b, 2);
  if (al === 0x42) {
    I(h, 0x1f5f, 1);
    const lo = m.r8(0x1719); AL(r, lo); I(h, 0x2032, 3);
    if (!lo) { const hi = m.r8(0x171a); AL(r, hi); I(h, 0x2039, 3); if (!hi) { I(h, 0x2040, 1); return ask(h, r, W); } }
    m.w8(0x175a, m.r8(0x1719)); m.w8(0x175b, m.r8(0x171a)); I(h, 0x2043, 5);
    if (deduct(h, r)) { I(h, 0x2052, 1); I(h, 0x2054, 2); return templeTop(h, r); }
    hit('uncursed');
    I(h, 0x2052, 1);
    r.bp = 0x40; m.w8(0x3bb9, 0x40); I(h, 0x2058, 2);
    for (let bp = 0x40; ; ) {
      const it = rd(h, bp); r.di = D(h); AL(r, it); I(h, 0x2060, 4);
      if (it) {
        I(h, 0x206a, 1); getinf(h, r, it);
        const c = m.r8(0x3cea); AL(r, c); I(h, 0x206d, 3);
        if (c === 0xff) { const b = m.r8(0x3bb9); wr(h, b, 0); wr(h, b + 0x0c, 0); r.bp = (b + 0x0c) & 0xff; AL(r, 0); I(h, 0x2074, 13); }
      }
      bp = (m.r8(0x3bb9) + 1) & 0xff; m.w8(0x3bb9, bp); r.bp = bp; r.cx = bp; I(h, 0x2097, 9);
      if (bp >= 0x46) break;
    }
    I(h, 0x20b1, 1); return templeTop(h, r);
  }
  I(h, 0x1f62, 2);
  if (al === 0x43) {
    I(h, 0x1f66, 1);
    const c = m.r8(0x171b); AL(r, c); I(h, 0x20b4, 3);
    if (!c) { I(h, 0x20bb, 1); return ask(h, r, W); }
    m.w8(0x175a, c); m.w8(0x175b, 0); AL(r, 0); I(h, 0x20be, 4);
    if (deduct(h, r)) { I(h, 0x20c9, 1); I(h, 0x20cb, 2); return templeTop(h, r); }
    hit('realigned');
    I(h, 0x20c9, 1);
    const a = rd(h, 0x11); wr(h, 0x12, a); const bl = (a - 1) & 0xff; r.bx = bl; wr(h, 0x6f, m.r8(bl + 0x143e)); r.bp = 0x6f; AL(r, m.r8(bl + 0x143e)); I(h, 0x20cf, 15);
    return templeTop(h, r);
  }
  I(h, 0x1f69, 2);
  if (al === 0x44) {
    I(h, 0x1f6d, 1);
    m.w8(0x175a, m.r8(0x171c)); AL(r, m.r8(0x171c)); I(h, 0x20f9, 3);
    if (deduct(h, r)) { I(h, 0x2102, 1); I(h, 0x2104, 2); return templeTop(h, r); }
    hit('donated');
    I(h, 0x2102, 1);
    const f = rd(h, 0x6e); m.w8(0x3bb8, f); r.bp = 0x6e; const bx0 = r.bx; r.bx = 0; I(h, 0x2108, 6); cp(h, r, 0x2118, x => x.getod(0));
    r.bx = bx0;
    const t = r.ax & 0xff; I(h, 0x211b, 3);
    if (t && (I(h, 0x2120, 2), t < 6)) { r.bx = t; I(h, 0x2124, 3); } else { r.bx = 1; I(h, 0x212b, 1); }
    const bl = (r.bx - 1) & 0xff; r.bx = bl; const v = m.r8(bl + 0x146e) | m.r8(0x3bb8); wr(h, r.bp, v); AL(r, v); I(h, 0x212e, 5);
    cp(h, r, 0x213e, x => x.clrtext4());
    AL(r, 0x0f); I(h, 0x2141, 1);
    const roll = rnd(h, r, 0x0f); I(h, 0x2146, 2);
    if (roll !== 0x0a) {
      at(h, 0x16, 0x0f, 0x1441); AL(r, 0x0f); I(h, 0x214a, 5); ph2(h, r, 0x215a);
      r.bx = 3; I(h, 0x215d, 1);
    } else {
      hit('blessed');
      at(h, 0x15, 0, 0x144c); AL(r, 0); I(h, 0x2166, 5); ph2(h, r, 0x2176);
      noises(h, r, 0x2179, 3);
      r.bx = 0; AL(r, 0x4b); I(h, 0x217e, 2);
      for (let b = 0; b < 0x0d; b++) { m.w8(0x3c95 + b, 0x4b); I(h, 0x2183, 4); }
      r.bx = 0x14; I(h, 0x218e, 4);
    }
    I(h, 0x2160, 1); delay(h, r, undefined, r.bx);
    I(h, 0x2163, 1); return templeTop(h, r);
  }
  I(h, 0x1f70, 2);
  if (al === 0x47) { gather(h, r, 0x1f74); I(h, 0x1f77, 1); return templeTop(h, r); }
  return pick(h, r, al, 0x1f79, true, 0x1f8b, 8) ? templeTop(h, r) : ask(h, r, W);
}
/** `right7` 0x2CC6 (call counted by the caller): the four prices by the town (getod(0)) and the member's state */
function right7(h: Host, r: MlRegs) {
  const m = h.m;
  m.w8(0x1474, 0); at(h, 0x11, 0x15, 0x16be); AL(r, 0x15); I(h, 0x2cc6, 7); ph2(h, r, 0x2cdb);
  r.bx = 0; I(h, 0x2cde, 1); cp(h, r, 0x2ce1, x => x.getod(0));
  let bl = r.ax & 0xff; r.bx = bl; I(h, 0x2ce4, 4);
  if (bl >= 1 && (I(h, 0x2ced, 2), bl < 6)) I(h, 0x2cf2, 1); else { bl = 1; I(h, 0x2cf5, 1); }
  const bx = ((bl - 1) & 0xff) * 2; r.bx = bx;
  m.w16(0x1717, 0); m.w16(0x1719, m.r16(bx + 0x173b)); m.w8(0x171b, m.r8(bx + 0x1745)); m.w8(0x171c, m.r8(bx + 0x174a));
  const c = rd(h, 0x3f); r.bp = 0x3f; r.di = D(h); AL(r, c); I(h, 0x2cf8, 14);
  const heal = (a: number, n: number, tbl: number) => { m.w16(0x1717, m.r16(bx + tbl)); r.ax = m.r16(0x1717); I(h, a, n); };
  if (c === 0xff) { hit('tplEradicated'); heal(0x2d24, 3, 0x1731); m.w8(0x1474, m.r8(0x1474) + 1); I(h, 0x2d2c, 1); }
  else {
    I(h, 0x2d32, 4);
    if (c & 0x80) { hit('tplDead'); heal(0x2d3c, 3, 0x1727); }
    else {
      I(h, 0x2d46, 4);
      if (c) { hit('tplCond'); heal(0x2d50, 3, 0x171d); }
      else {
        const hp = rd(h, 0x33) | rd(h, 0x34) << 8, mx = rd(h, 0x35) | rd(h, 0x36) << 8; r.bp = 0x36; AL(r, rd(h, 0x34)); I(h, 0x2d5a, 16);
        if (hp < mx) { hit('tplHurt'); heal(0x2d50, 3, 0x171d); }
      }
    }
  }
  // 0x2D7A: a cursed item (getinfo's DS:0x3CEA = 0xFF) among the equipped ones keeps the uncurse price
  r.bp = 0x40; I(h, 0x2d7a, 1);
  let cursed = false;
  for (let bp = 0x40; ; ) {
    const it = rd(h, bp); r.di = D(h); AL(r, it); I(h, 0x2d7d, 4);
    if (it) {
      m.w8(0x3bb9, bp); r.cx = bp; I(h, 0x2d87, 3); getinf(h, r, it);
      bp = m.r8(0x3bb9); r.bp = bp; const k = m.r8(0x3cea); AL(r, k); I(h, 0x2d90, 5);
      if (k === 0xff) { cursed = true; break; }
    }
    bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, 0x2d9f, 5);
    if (bp >= 0x46) break;
  }
  if (!cursed) { m.w16(0x1719, 0); r.ax = 0; I(h, 0x2dab, 2); } else hit('tplCursed');
  const price = (row: number, text: number, a: number, w: number, zero: boolean) => {
    at(h, row, 0x12, text); AL(r, 0x12); I(h, a, 5); ph2(h, r, a + 0x10);
    m.w8(0x3bc4, 0x24);
    if (zero) return;
    r.ax = m.r16(w); I(h, a + 0x13, 5);
    if (!r.ax) { I(h, a + 0x1f, 1); none(h, r); I(h, a + 0x22, 1); }
    else { m.w16(0x3c14, r.ax); cur(h, r); I(h, a + 0x25, 6); pdec(h, r, a + 0x22 + 0x10); }
  };
  price(0x13, 0x16d2, 0x2db1, 0x1717, false);
  price(0x14, 0x16e4, 0x2deb, 0x1719, false);
  at(h, 0x15, 0x12, 0x16f5); AL(r, 0x12); I(h, 0x2e25, 5); ph2(h, r, 0x2e35);
  m.w8(0x3bc4, 0x24); const a1 = rd(h, 0x11), a2 = rd(h, 0x12); r.bp = 0x12; AL(r, a1); I(h, 0x2e38, 10);
  if (a1 === a2) { m.w8(0x171b, 0); AL(r, 0); I(h, 0x2e53, 2); I(h, 0x2e58, 1); none(h, r); I(h, 0x2e5b, 1); }
  else { hit('tplAlign'); m.w8(0x3c14, m.r8(0x171b)); cur(h, r); I(h, 0x2e5e, 6); pdec(h, r, 0x2e70); }
  at(h, 0x16, 0x12, 0x1706); AL(r, 0x12); I(h, 0x2e73, 5); ph2(h, r, 0x2e83);
  m.w8(0x3bc4, 0x24); m.w8(0x3c14, m.r8(0x171c)); cur(h, r); I(h, 0x2e86, 8); pdec(h, r, 0x2e9d);
  I(h, 0x2ea0, 1);
}
/** 0x2EA1 (call counted by the caller): the "none" text */
function none(h: Host, r: MlRegs) { h.m.w16(0x3bd4, 0x174f); I(h, 0x2ea1, 1); ph2(h, r, 0x2ea7); I(h, 0x2eaa, 1); }

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// the blacksmith

function blacks(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  twntop(h, r, 0x2196, 3);
  r.bx = 0; I(h, 0x219c, 1); cp(h, r, 0x219f, x => x.getod(0));
  let bl = r.ax & 0xff; r.bx = bl; I(h, 0x21a2, 4);
  if (bl >= 1 && (I(h, 0x21ab, 2), bl < 6)) I(h, 0x21b0, 1); else { bl = 1; I(h, 0x21b3, 1); }
  const bx = ((bl - 1) & 0xff) * 2; r.bx = bx;
  m.w16(0x3c73, m.r16(bx + 0x1538)); m.w16(0x3c75, m.r16(bx + 0x1542)); m.w16(0x3c71, m.r16(bx + 0x154c));
  m.w8(0x3bd6, m.r8(0x3ca8)); m.w8(0x3bd7, m.r8(0x3ca9)); r.ax = m.r16(bx + 0x154c); AL(r, m.r8(0x3ca9)); I(h, 0x21b6, 12);
  return blacksTop(h, r);
}
function blacksTop(h: Host, r: MlRegs): MlStop {
  h.m.w8(0x1537, 0); AL(r, 0); I(h, 0x21db, 2); cp(h, r, 0x21e0, x => x.clrall7());
  I(h, 0x21e3, 1); member(h, r);
  I(h, 0x21e6, 1); right1(h, r);
  return ask(h, r, SVC_WAITS.blacks);
}
function right1(h: Host, r: MlRegs) {
  at(h, 0x12, 0x16, 0x15e6); AL(r, 0x16); I(h, 0x27d5, 5); ph2(h, r, 0x27e5);
  for (const [a, t] of [[0x27e8, 0x15f6], [0x27f6, 0x1604], [0x2804, 0x1611]]) { at(h, undefined, 0x16, t); AL(r, 0x16); I(h, a, 3); ph2(h, r, a + 0x0b); }
  I(h, 0x2812, 1);
}
/** the three buy lists: (`top` block, wait, the list's 0x2829-style header routine, the table pointer, the dispatcher's block for the letter) */
const LISTS = {
  [SVC_WAITS.buyA]: { top: 0x2236, hdr: 0x2829, row: 0x17, text: 0x161e, ptr: 0x3c73, key: 0x2247, sel: 0x2255, again: 0x2268 },
  [SVC_WAITS.buyB]: { top: 0x226a, hdr: 0x28c2, row: 0x18, text: 0x1630, ptr: 0x3c75, key: 0x227b, sel: 0x2287, again: 0x229a },
  [SVC_WAITS.buyC]: { top: 0x2350, hdr: 0x28de, row: 0x18, text: 0x1641, ptr: 0x3c71, key: 0x2361, sel: 0x2370, again: 0x2383 },
} as const;
function listTop(h: Host, r: MlRegs, w: keyof typeof LISTS): MlStop {
  const L = LISTS[w], m = h.m;
  m.w8(0x1537, 1); AL(r, 1); I(h, L.top, 2); cp(h, r, L.top + 5, x => x.clrall7());
  I(h, L.top + 8, 1); member(h, r);
  I(h, L.top + 0x0b, 1);
  // the header, then 0x2842: six rows A..F, the item's name (getinfo), the class mark 0x2EAB, the price
  at(h, 0x11, L.row, L.text); AL(r, L.row); I(h, L.hdr, 5); ph2(h, r, L.hdr + 0x10);
  m.w16(0x15b0, L.ptr); r.ax = L.ptr; I(h, L.hdr + 0x13, L.hdr === 0x2829 ? 2 : 3);
  r.bp = 0; m.w8(0x15b2, 0); I(h, 0x2842, 2);
  for (let i = 0; ; ) {
    at(h, 0x12 + i, 0x11); r.ax = 0x41 + i; I(h, 0x284a, 9); cp(h, r, 0x285c, x => x.ph2one(0x41 + i));
    AL(r, 0x29); I(h, 0x285f, 1); cp(h, r, 0x2861, x => x.ph2one(0x29));
    m.w8(0x3bc4, m.r8(0x3bc4) + 1); r.bp = i; r.di = m.r16(0x15b0); r.si = m.r16(r.di); const it = m.r8((i + r.si) & 0xffff); AL(r, it); I(h, 0x2864, 7); getinf(h, r, it);
    I(h, 0x287b, 1); mark(h, r);
    m.w16(0x3bd4, 0x3cda); I(h, 0x287e, 1); ph2(h, r, 0x2884);
    m.w8(0x3bc4, 0x23); m.w8(0x3c15, m.r8(0x3cef)); m.w8(0x3c14, m.r8(0x3cf0)); cur(h, r); I(h, 0x2887, 10); pdec(h, r, 0x28a4);
    i = (m.r8(0x15b2) + 1) & 0xff; m.w8(0x15b2, i); r.bp = i; r.cx = i; I(h, 0x28a7, 9);
    if (i >= 6) break;
  }
  I(h, 0x28c1, 1);
  return ask(h, r, w);
}
/** 0x2EAB (call counted by the caller): '-' before the price when the member's class may not use the item (getinfo's DS:0x3CE9) */
function mark(h: Host, r: MlRegs) {
  const m = h.m, c = rd(h, 0x14); r.bp = 0x14; r.di = D(h); AL(r, c); I(h, 0x2eab, 5);
  let no = !c;
  if (c) { I(h, 0x2eb8, 2); if (c >= 7) no = true; else { r.bx = c - 1; const v = m.r8(c - 1 + 0x1754) & m.r8(0x3ce9); AL(r, v); I(h, 0x2ebc, 6); if (v) no = true; else { I(h, 0x2ecc, 1); return; } } }
  if (no) hit('markNo');
  m.w8(0x3bc4, m.r8(0x3bc4) - 1); AL(r, 0x2d); I(h, 0x2ecd, 2); cp(h, r, 0x2ed3, x => x.ph2one(0x2d));
  I(h, 0x2ed6, 1);
}
function blacksKey(h: Host, r: MlRegs, al: number): MlStop {
  const W = SVC_WAITS;
  I(h, 0x21ec, 2); if (al === 0x1b) { I(h, 0x21f0, 1); return outbl2(h, r); }
  I(h, 0x21f3, 2); if (al === 0x41) return listTop(h, r, W.buyA);
  I(h, 0x21f7, 2); if (al === 0x42) return listTop(h, r, W.buyB);
  I(h, 0x21fb, 2); if (al === 0x43) { I(h, 0x21ff, 1); return listTop(h, r, W.buyC); }
  I(h, 0x2202, 2); if (al === 0x44) { I(h, 0x2206, 1); return sellTop(h, r); }
  I(h, 0x2209, 2); if (al === 0x47) { gather(h, r, 0x2231); I(h, 0x2234, 1); return blacksTop(h, r); }
  return pick(h, r, al, 0x220d, false, 0x221b, 8) ? blacksTop(h, r) : ask(h, r, W.blacks);
}
function buyKey(h: Host, r: MlRegs, w: keyof typeof LISTS, al: number): MlStop {
  const L = LISTS[w], m = h.m;
  I(h, L.key, 2);
  if (al === 0x1b) { if (w === SVC_WAITS.buyC) I(h, 0x2365, 1); I(h, 0x224b, 1); return blacksTop(h, r); }
  I(h, L.sel - 8, 2); if (al < 0x41) return ask(h, r, w);
  I(h, L.sel - 4, 2); if (al >= 0x47) return ask(h, r, w);
  const k = (al - 0x41) & 0xff; r.bp = k; r.di = m.r16(L.ptr); const it = m.r8((k + r.di) & 0xffff); AL(r, it); I(h, L.sel, 8);
  buy(h, r, it);
  I(h, L.again, 1);
  return listTop(h, r, w);
}
/** 0x2385 (call counted by the caller): buy item `it` into the first empty pack slot (+0x46..+0x4B) with its charges */
function buy(h: Host, r: MlRegs, it: number) {
  const m = h.m;
  m.w8(0x3bb8, it); I(h, 0x2385, 2); getinf(h, r, it);
  r.bp = 0x46; I(h, 0x238b, 1);
  let bp = 0x46;
  for (;;) {
    const v = rd(h, bp); r.di = D(h); AL(r, v); I(h, 0x238e, 4);
    if (!v) break;
    bp++; r.bp = bp; r.cx = bp; I(h, 0x2398, 5);
    if (bp >= 0x4c) { I(h, 0x23a4, 1); nogold(h, r, true); return; }
  }
  m.w8(0x3bb9, bp); r.cx = bp;
  const g = rd(h, 0x39) | rd(h, 0x3a) << 8 | rd(h, 0x3b) << 16, p = m.r8(0x3cf0) | m.r8(0x3cef) << 8, v = g - p;
  m.w8(0x14ae, v); m.w8(0x14af, v >> 8); m.w8(0x14b0, v >> 16); r.bp = 0x3b; AL(r, v >> 16); I(h, 0x23a7, 18);
  if (v < 0) { nogold(h, r); return; }
  hit('bought');
  wr(h, 0x39, v); wr(h, 0x3a, v >> 8); wr(h, 0x3b, v >> 16); wr(h, bp, it); wr(h, bp + 0x0c, m.r8(0x3cee)); r.bp = (bp + 0x0c) & 0xff; AL(r, m.r8(0x3cee)); I(h, 0x23d3, 27);
  cp(h, r, 0x2420, x => x.clrtext4());
  at(h, 0x16, 0x0f, 0x148d); AL(r, 0x0f); I(h, 0x2423, 6);
  tail244f(h, r);
}
function sellTop(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  m.w8(0x1537, 2); AL(r, 2); I(h, 0x229c, 2); cp(h, r, 0x22a1, x => x.clrall7());
  I(h, 0x22a4, 1); member(h, r);
  I(h, 0x22a7, 1);
  // 0x28FA: the pack's items A..F with half their price (a quarter for an item with charges left of a charged kind)
  at(h, 0x11, 0x16, 0x1652); AL(r, 0x11); I(h, 0x28fa, 5); ph2(h, r, 0x290a);
  r.bp = 0; m.w8(0x15b4, 0); m.w8(0x15b3, 0); m.w8(0x15b2, 0); I(h, 0x290d, 4);
  for (let i = 0; ; ) {
    at(h, 0x12 + i, 0x12); r.ax = 0x41 + i; I(h, 0x291f, 9); cp(h, r, 0x2931, x => x.ph2one(0x41 + i));
    AL(r, 0x29); I(h, 0x2934, 1); cp(h, r, 0x2936, x => x.ph2one(0x29));
    const end = m.r8(0x15b3); AL(r, end); I(h, 0x2939, 3);
    let slot = -1;
    if (!end) {
      const s = (m.r8(0x15b2) + 0x46 + m.r8(0x15b4)) & 0xff; AL(r, s); I(h, 0x2940, 6);
      if (s < 0x4c) {
        let bp = s; r.bp = bp; I(h, 0x294e, 2);
        for (;;) {
          const v = rd(h, bp); r.di = D(h); AL(r, v); I(h, 0x2954, 4);
          if (v) { slot = bp; break; }
          m.w8(0x15b4, m.r8(0x15b4) + 1); bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, 0x295e, 6);
          if (bp >= 0x4c) { m.w8(0x15b3, m.r8(0x15b3) + 1); I(h, 0x296e, 1); break; }
        }
      }
    }
    if (slot < 0) I(h, 0x2972, 1);
    else {
      m.w8(0x3bba, slot); r.cx = slot; I(h, 0x2975, 3); getinf(h, r, rd(h, slot));
      m.w16(0x3bd4, 0x3cda); I(h, 0x297e, 1); ph2(h, r, 0x2984);
      m.w8(0x3bc4, 0x23); const o = (m.r8(0x3bba) + 0x0c) & 0xff; r.bp = o; r.di = D(h); const ch = rd(h, o); AL(r, ch); I(h, 0x2987, 11);
      const half = () => { const w = (m.r8(0x3cef) << 8 | m.r8(0x3cf0)) >> 1; m.w8(0x3cef, w >> 8); m.w8(0x3cf0, w); };
      if (!ch) { const c = m.r8(0x3cee); AL(r, c); I(h, 0x29a2, 3); if (c) { hit('sellQuarter'); half(); I(h, 0x29a9, 3); } }
      half(); m.w8(0x3c15, m.r8(0x3cef)); m.w8(0x3c14, m.r8(0x3cf0)); cur(h, r); I(h, 0x29b2, 11); pdec(h, r, 0x29d3);
    }
    i = (m.r8(0x15b2) + 1) & 0xff; m.w8(0x15b2, i); r.bp = i; r.cx = i; I(h, 0x29d6, 9);
    if (i >= 6) break;
    I(h, 0x29f0, 1);
  }
  I(h, 0x29f3, 1);
  return ask(h, r, SVC_WAITS.sell);
}
function sellKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m, W = SVC_WAITS.sell;
  I(h, 0x22ad, 2); if (al === 0x1b) { I(h, 0x224b, 1); return blacksTop(h, r); }
  I(h, 0x22b1, 2); if (al < 0x41) return ask(h, r, W);
  I(h, 0x22b5, 2); if (al >= 0x47) return ask(h, r, W);
  let bl = (al - 0x40) & 0xff; r.bx = bl; r.bp = 0x46; I(h, 0x22b9, 6);
  let bp = 0x46, it = 0;
  for (;;) {
    it = rd(h, bp); r.di = D(h); AL(r, it); I(h, 0x22c4, 4);
    if (it) { bl = (bl - 1) & 0xff; BL(r, bl); I(h, 0x22ce, 2); if (!bl) break; }
    bp++; r.bp = bp; r.cx = bp; I(h, 0x22d2, 5);
    if (bp >= 0x4c) { I(h, 0x22de, 1); return ask(h, r, W); }
  }
  hit('sold');
  m.w8(0x3bb8, it); wr(h, bp, 0); const o = (bp + 0x0c) & 0xff; m.w8(0x3bba, rd(h, o)); wr(h, o, 0); r.bp = o; AL(r, it); I(h, 0x22e0, 17); getinf(h, r, it);
  const half = () => { const w = (m.r8(0x3cef) << 8 | m.r8(0x3cf0)) >> 1; m.w8(0x3cef, w >> 8); m.w8(0x3cf0, w); };
  const ch = m.r8(0x3bba); AL(r, ch); I(h, 0x230d, 3);
  if (!ch) { const c = m.r8(0x3cee); AL(r, c); I(h, 0x2314, 3); if (c) { half(); I(h, 0x231b, 3); } }
  half();
  const g = (rd(h, 0x39) | rd(h, 0x3a) << 8 | rd(h, 0x3b) << 16) + (m.r8(0x3cf0) | m.r8(0x3cef) << 8);
  wr(h, 0x39, g); wr(h, 0x3a, g >> 8); wr(h, 0x3b, g >> 16); r.bp = 0x3b; r.di = D(h); AL(r, g >> 16); I(h, 0x2324, 18);
  return sellTop(h, r);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// the tavern

function tavern(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  twntop(h, r, 0x2544, 4);
  m.w8(0x3bd6, m.r8(0x3ca8)); m.w8(0x3bd7, m.r8(0x3ca9)); m.w8(0xda7, 0); AL(r, 0); I(h, 0x254a, 6);
  return tavTop(h, r);
}
function tavTop(h: Host, r: MlRegs): MlStop {
  h.m.w8(0x1537, 0); AL(r, 0); I(h, 0x255b, 2); cp(h, r, 0x2560, x => x.clear7());
  I(h, 0x2563, 1); member(h, r);
  I(h, 0x2566, 1);
  at(h, 0x12, 0x14, 0x17a6); AL(r, 0x14); I(h, 0x2f57, 5); ph2(h, r, 0x2f67);
  for (const [a, t] of [[0x2f6a, 0x17b7], [0x2f78, 0x17c9]]) { at(h, undefined, 0x14, t); AL(r, 0x14); I(h, a, 3); ph2(h, r, a + 0x0b); }
  I(h, 0x2f86, 1);
  return ask(h, r, SVC_WAITS.tavern);
}
/** 0x2637 (reached by `jmp` or falling in): the message, a pause of `bx` (0x263A: 9), back to the menu */
function tavSay(h: Host, r: MlRegs): MlStop { ph2(h, r, 0x2637); delay(h, r, 0x263a, 9); I(h, 0x2640, 1); return tavTop(h, r); }
function tavernKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m, W = SVC_WAITS.tavern;
  I(h, 0x256c, 2); if (al === 0x1b) { I(h, 0x2570, 1); return outbl2(h, r); }
  I(h, 0x2573, 2);
  const well = (a: number, j: number) => { const c = rd(h, 0x3f); r.bp = 0x3f; r.di = D(h); AL(r, c); I(h, a, 5); if (c) I(h, j, 1); return !c; };
  const pay1 = (a: number, j: number) => { m.w8(0x175a, 1); m.w8(0x175b, 0); AL(r, 0); I(h, a, 5); const s = deduct(h, r); I(h, a + 0x0d, 1); if (s) I(h, j, 1); return !s; };
  if (al === 0x41) {
    if (!well(0x25ba, 0x25c7)) return notWellTav(h, r);
    if (!pay1(0x25ca, 0x25d9)) return tavTop(h, r);
    hit('drink');
    const bx = m.r8(0xda7); r.bx = bx; const n = (m.r8(bx + 0xda8) + 1) & 0xff; m.w8(bx + 0xda8, n); AL(r, n); I(h, 0x25db, 6);
    let drunk = false;
    if (n >= 3) {
      I(h, 0x25ed, 2);
      const v = rnd(h, r, (n + 0x0a) & 0xff); r.bp = 0x1c; r.di = D(h); I(h, 0x25f3, 4);
      if (v >= rd(h, 0x1c)) {
        drunk = true; hit('drunk');
        const c = rd(h, 0x3f); r.bp = 0x3f; AL(r, c); I(h, 0x25fe, 5);
        if (!(c & 0x80)) { wr(h, 0x3f, c | 0x10); AL(r, c | 0x10); I(h, 0x260b, 3); }
      }
    }
    if (drunk) { cp(h, r, 0x2613, x => x.clrtext4()); noises(h, r, 0x2616, 2); m.w16(0x3bd4, 0x0dcc); I(h, 0x261b, 2); }
    else { cp(h, r, 0x2624, x => x.clrtext4()); m.w16(0x3bd4, 0x0dbf); I(h, 0x2627, 1); }
    at(h, 0x16, 0x0d); AL(r, 0x0d); I(h, 0x262d, 4);
    return tavSay(h, r);
  }
  I(h, 0x2577, 2);
  if (al === 0x42) {
    I(h, 0x257b, 1);
    if (!well(0x2643, 0x2650)) return notWellTav(h, r);
    if (!pay1(0x2653, 0x2662)) return tavTop(h, r);
    const bx = m.r8(0xda7); r.bx = bx; const n = m.r8(bx + 0xda8); AL(r, n); I(h, 0x2665, 5);
    if (!n) { hit('tipDry'); cp(h, r, 0x2673, x => x.clrtext4()); at(h, 0x16, 4, 0x0ddc); AL(r, 4); I(h, 0x2676, 6); return tavSay(h, r); }
    cp(h, r, 0x2688, x => x.clrtext4());
    AL(r, 3); I(h, 0x268b, 1);
    const v = rnd(h, r, 3); I(h, 0x2690, 2);
    if (v !== 3) { hit('tipNone'); at(h, 0x16, 3, 0x0dfb); AL(r, 3); I(h, 0x2694, 6); return tavSay(h, r); }
    hit('tip');
    r.bx = 0; I(h, 0x26a6, 1); cp(h, r, 0x26a9, x => x.getod(0));
    let bl = (((r.ax & 0xff) - 1) & 0xff) << 1 & 0xff; m.w16(0x3bd4, m.r16(bl + 0x0e45));
    const k = m.r8(0xda7), d = m.r8(k + 0xda8) >> 2; bl = (d + 1) & 0xff; r.bx = bl; AL(r, d); I(h, 0x26ac, 14);
    return tavText(h, r, bl, 0x0f);
  }
  I(h, 0x257e, 2);
  if (al === 0x43) {
    I(h, 0x2582, 1);
    cp(h, r, 0x270d, x => x.clrtext4());
    const once = m.r8(0x0da6); AL(r, once); I(h, 0x2710, 3);
    if (!once) {
      m.w8(0x0da6, 1); AL(r, 2); I(h, 0x272a, 2);
      const v = rnd(h, r, 2); I(h, 0x2733, 2);
      if (v === 2) {
        hit('rumour');
        m.w16(0x3bd4, 0xc416); AL(r, 0x0d); I(h, 0x2737, 2);
        const n = rnd(h, r, 0x0d); r.bx = n; I(h, 0x2742, 3);
        return tavText(h, r, n, 0x0f);
      }
    } else hit('rumourAgain');
    at(h, 0x16, 0, 0x0dae); AL(r, 0); I(h, 0x2717, 6);
    return tavSay(h, r);
  }
  I(h, 0x2585, 2);
  if (al === 0x47) { gather(h, r, 0x2589); I(h, 0x258c, 1); return tavTop(h, r); }
  return pick(h, r, al, 0x258e, true, 0x25a0, 10, true) ? tavTop(h, r) : ask(h, r, W);
}
/** 0x26CF: `call 0x26DB` (the `bl`-th string from DS:0x3BD4, sound 2, printed at row 22 with '!'), a pause of 15, back to the menu */
function tavText(h: Host, r: MlRegs, bl: number, bx: number): MlStop {
  const m = h.m;
  I(h, 0x26cf, 1);
  for (;;) {
    bl = (bl - 1) & 0xff; BL(r, bl); I(h, 0x26db, 2);
    if (!bl) break;
    for (;;) {
      r.di = m.r16(0x3bd4); const c = m.r8(r.di); AL(r, c); I(h, 0x26df, 4);
      m.w16(0x3bd4, m.r16(0x3bd4) + 1);
      if (!c) { I(h, 0x26ef, 2); break; }
      I(h, 0x26e9, 2);
    }
  }
  noises(h, r, 0x26f5, 2);
  at(h, 0x16, 0); AL(r, 0); I(h, 0x26fa, 4); ph2(h, r, 0x2704);
  AL(r, 0x21); I(h, 0x2707, 1); cp(h, r, 0x2709, x => x.ph2one(0x21));
  I(h, 0x270c, 1);
  delay(h, r, 0x26d2, bx); I(h, 0x26d8, 1);
  return tavTop(h, r);
}
/** 0x2748: not well (sound 2, a pause of 5) */
function notWellTav(h: Host, r: MlRegs): MlStop {
  hit('tavNotWell');
  cp(h, r, 0x2748, x => x.clrtext4());
  at(h, 0x16, 0, 0x0e1d); AL(r, 0x16); I(h, 0x274b, 5); ph2(h, r, 0x275b);
  noises(h, r, 0x275e, 2);
  delay(h, r, 0x2763, 5);
  I(h, 0x2769, 1);
  return tavTop(h, r);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// a statue

function statue(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  let bp = (r.bp << 1) & 0xffff; r.bp = bp; I(h, 0x276c, 2); cp(h, r, 0x276f, x => x.clrtext4());
  at(h, 0x15, 0, 0x1296); AL(r, 0); I(h, 0x2772, 5); ph2(h, r, 0x2782);
  r.bp = bp; r.ax = m.r16((bp + 0x12c1) & 0xffff); m.w16(0x3bd4, r.ax); I(h, 0x2785, 4); ph2(h, r, 0x278e);
  at(h, 0x17, 0, 0x12af); AL(r, 0); I(h, 0x2791, 5); ph2(h, r, 0x27a1);
  delay(h, r, 0x27a4, 0x0b);
  cp(h, r, 0x27aa, x => x.clear7());
  noises(h, r, 0x27ad, 2);
  r.bp = bp; I(h, 0x27b2, 3);
  if (bp >= 0x10) { hit('statueHigh'); bp = 0; r.bp = 0; I(h, 0x27b8, 1); }
  r.ax = m.r16((bp + 0x0e4f) & 0xffff); m.w16(0x3bd4, r.ax); at(h, 0x11, 0); AL(r, 0x11); I(h, 0x27bb, 6); ph2(h, r, 0x27cc);
  return ask(h, r, SVC_WAITS.statue);
}

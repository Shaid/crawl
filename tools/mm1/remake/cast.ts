/**
 * A spell's handler outside combat as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, tenth piece; docs/mm1/remake-plan.md "Run-time ports, P4").
 *
 * The sheet's cast (and an item's spell) ends in `call di` 0x8A35 with DI = the handler from the table DS:0x2BEB (sheet-items.ts `pay`). The handlers a cast
 * outside combat can reach (flag bit 0 of DS:0xC5DC clear) are ported here, each block with the listing's count (mm.lst):
 * - heal 0x8A74 / 0x8B33 (the caster's level x random(10)) / 0x8B63 and their adder 0x8A79 (hit points up to the maximum, the down bit cleared 0x8B10);
 * - the protections and counters 0x8B6B..0x8BCB, 0x8F91, 0x910F, 0x9321, 0x9403, 0x9410, 0x8C77 (a level-based byte in DS:0x3C95..0x3CA1);
 * - light 0x8B27 / 0x8C27 (DS:0x3C9C, then `setgraph` and `draw`), food 0x8BDB, the condition cures 0x8BF5 / 0x8C0E / 0x8C7C / 0x8C95 / 0x8D9F,
 *   0x8C33 (+0x6D cleared for every member), 0x8CAE (+0x12 = +0x11), the age spells 0x8DE4 / 0x8EA3 / 0x8FA9, raise 0x8E3A / 0x8EF8;
 * - the screen's own exits: 0x8CC3 (getod(0x27..0x2B): `loadnext`), town portal 0x8F28 (its key wait, the tables DS:0x2D82..), astral 0x932E (three key
 *   waits, the tables DS:0x2D96..), teleport 0x942E (direction and distance, three key waits), 0x9603 (a fixed `loadnext`), 0x927A (two squares through
 *   a wall), 0x9539 (`mforward` with the cell's flags cleared), 0x941D (`okrest`, rest.ts's), 0x8D11 (dispel: protections cleared, every member's
 *   statistics, armour class and resistances reset);
 * - the screens: detect magic 0x9017 (the pack's items with their charges), location 0x911C, recharge 0x9545 and duplicate 0x9625 (an item letter);
 * - the shared ends: `ret` (to 0x8A37, sheet-items.ts `castDone`), the failure 0x971F (`ddal`), the teleport tail 0x9709 (`setgraph`, `loadnext`).
 * Checked against the image run by `cast.test.ts`.
 */
import type { Host } from './battle-driver.ts';
import { callPort, waitBegin, ML, type MlRegs, type MlStop } from './mainloop.ts';
import { rnd, getodSaved, mforward, okrest } from './explore-keys.ts';
import { backview, castDone, ddal, esctext, resetsts, resetac, resetres } from './sheet-items.ts';
import { getinf } from './sheet.ts';
import { loadnext } from './load.ts';
import type { Scr } from '../screen.ts';

/** tests: a block hook and how often each handler / branch ran */
export const castDbg: { on?: (a: number, n: number) => void } = {};
export const castCover: Record<string, number> = {};
const hit = (k: string) => { castCover[k] = (castCover[k] ?? 0) + 1; };
function I(h: Host, a: number, n: number) { castDbg.on?.(a, n); h.charge(n); }
const AL = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
const BL = (r: MlRegs, v: number) => { r.bx = (r.bx & 0xff00) | (v & 0xff); };
function cp(h: Host, r: MlRegs, a: number, f: (x: Scr) => void) { I(h, a, 0); callPort(h, r, f); }
/** `call cout` at `a` with AL */
function cout(h: Host, r: MlRegs, a: number, c: number) { AL(r, c); cp(h, r, a, x => x.cout(c & 0xff)); }
/** the target member (DS:0x3CB6) and the caster (DS:0x3BD6) */
const T = (h: Host) => h.m.r16(0x3cb6);
const D = (h: Host) => h.m.r16(0x3bd6);
const rd = (h: Host, p: number, o: number) => h.m.r8((o + p) & 0xffff);
const wr = (h: Host, p: number, o: number, v: number) => h.m.w8((o + p) & 0xffff, v & 0xff);

/** the handlers' key waits (return addresses of their `call wait_`) */
export const CAST_WAITS = {
  portal: 0x8f44, magic: 0x906c, location: 0x9272, astralLetter: 0x934a, astralNumber: 0x9382, astralGo: 0x93b0,
  tpDir: 0x944a, tpNum: 0x9483, tpGo: 0x94af, recharge: 0x9561, duplicate: 0x9641,
} as const;
const WAITS = new Set<number>(Object.values(CAST_WAITS));
function ask(h: Host, r: MlRegs, at: number): MlStop { I(h, at - 3, 1); waitBegin(h); return { t: 'wait', at, regs: r }; }

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// shared ends

/** the handler's `ret` (to 0x8A37) */
function done(h: Host, r: MlRegs, a: number): MlStop { I(h, a, 1); return castDone(h, r); }
/** `jmp 0x971F` at `a` (counted when `a` is given): the failure message and `ddal` */
function fail(h: Host, r: MlRegs, a?: number): MlStop {
  hit('fail');
  if (a !== undefined) I(h, a, 1);
  cp(h, r, 0x971f, x => x.clrtext4());
  const m = h.m;
  m.w16(0x3bd4, 0x2e67); m.w8(0x3bdd, 0x16); m.w8(0x3bdc, 0x0a); r.ax = 0x8a0a; I(h, 0x9722, 7);   // pop ax (0x8A37); ...; jmp ddal
  return ddal(h, r);
}
/** 0x9709 (reached by `jmp`): `pop ax`, `setgraph`, `loadnext` with AL = DS:0x3BE8, BL = DS:0x3BE9, BP = DS:0x3BEA */
function teleport(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  r.ax = 0x8a37; I(h, 0x9709, 1);
  cp(h, r, 0x970a, x => x.setgraph());
  AL(r, m.r8(0x3be8)); BL(r, m.r8(0x3be9)); r.bp = m.r8(0x3bea); I(h, 0x970d, 5);
  return loadnext(h, r);
}
/** `pop ax; call setgraph` at `a`, then `jmp draw` */
function redraw(h: Host, r: MlRegs, a: number, pre = 1): MlStop {
  r.ax = 0x8a37; I(h, a, pre);
  cp(h, r, a + pre, x => x.setgraph());
  I(h, a + pre + 3, 1);
  return { t: 'draw' };
}
/** `pop ax; jmp backview` at `a` */
function back(h: Host, r: MlRegs, a: number): MlStop { r.ax = 0x8a37; I(h, a, 2); return backview(h, r); }

/** 0x8A79 (`jmp` or `call`, counted by the caller): the target's hit points + DS:0x2CA7, at most the maximum; 0x8B10 */
function heal(h: Host, r: MlRegs): void {
  const m = h.m, t = T(h);
  let lo = rd(h, t, 0x33) + m.r8(0x2ca7), hi = rd(h, t, 0x34);
  m.w8(0x2ca8, lo); m.w8(0x2ca9, hi); r.bp = 0x34; r.di = t; AL(r, lo); I(h, 0x8a79, 13);
  if (lo > 0xff) {
    hi = (hi + 1) & 0xff; m.w8(0x2ca9, hi); I(h, 0x8a9c, 2);
    if (!hi) { m.w8(0x2ca9, 0xff); hi = 0xff; I(h, 0x8aa2, 1); }
  }
  lo &= 0xff;
  r.bp = 0x38; AL(r, hi); I(h, 0x8aa6, 5);
  const mh = rd(h, t, 0x38);
  let max = false;
  if (hi >= mh) {
    if (hi === mh) { I(h, 0x8ab4, 1); r.bp = 0x37; AL(r, lo); I(h, 0x8ab8, 6); const ml = rd(h, t, 0x37); if (lo >= ml) { I(h, 0x8ac8, 1); max = lo > ml; } }
    else { I(h, 0x8ab4, 1); I(h, 0x8ab6, 1); max = true; }
  }
  if (max) {
    hit('healMax');
    wr(h, t, 0x33, rd(h, t, 0x37)); wr(h, t, 0x34, rd(h, t, 0x38)); r.bp = 0x34; AL(r, rd(h, t, 0x38)); I(h, 0x8aca, 13);
    downOff(h, r); I(h, 0x8af1, 1);
  } else {
    wr(h, t, 0x33, lo); wr(h, t, 0x34, hi); r.bp = 0x34; AL(r, hi); I(h, 0x8af2, 10);
    downOff(h, r); I(h, 0x8b0f, 1);
  }
}
/** 0x8B10: the down bit (6) cleared unless dead (bit 7) */
function downOff(h: Host, r: MlRegs) {
  const t = T(h), c = rd(h, t, 0x3f); r.bp = 0x3f; r.di = t; AL(r, c); I(h, 0x8b10, 5);
  if (c & 0x80) { I(h, 0x8b1d, 1); return; }
  wr(h, t, 0x3f, c & 0xbf); AL(r, c & 0xbf); I(h, 0x8b1e, 4);
}
/** `bp = 0x3F; condition`; a dead target (bit 7) fails, else `mask` is kept */
function cure(h: Host, r: MlRegs, a: number, mask: number): MlStop {
  const t = T(h), c = rd(h, t, 0x3f); r.bp = 0x3f; r.di = t; AL(r, c); I(h, a, 5);
  if (c & 0x80) return fail(h, r, a + 0x0d);
  wr(h, t, 0x3f, c & mask); AL(r, c & mask); I(h, a + 0x10, 4);
  return castDone(h, r);
}
/** `mov bp, 24h; mov di, [3BD6]; mov al, [bp+di]` + `adc al, 14h` -> `dst` */
function level(h: Host, r: MlRegs, a: number, dst: number, add: number, n: number): MlStop {
  const d = D(h), v = (rd(h, d, 0x24) + add) & 0xff; h.m.w8(dst, v); r.bp = 0x24; r.di = d; AL(r, v); I(h, a, n);
  return castDone(h, r);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// the dispatch

/** `call di` 0x8A35 (sheet-items.ts `pay`): the handler DI */
export function spellCall(h: Host, r: MlRegs): MlStop {
  const m = h.m, di = r.di & 0xffff;
  I(h, 0x8a35, 1);
  hit(di.toString(16));
  switch (di) {
    case 0x8a74: m.w8(0x2ca7, 8); AL(r, 8); I(h, 0x8a74, 2); heal(h, r); return castDone(h, r);
    case 0x8b63: m.w8(0x2ca7, 0x10); AL(r, 0x10); I(h, 0x8b63, 3); heal(h, r); return castDone(h, r);
    case 0x8b33: {
      const d = D(h); let bl = rd(h, d, 0x24); m.w8(0x2ca7, 0); r.bp = 0x24; r.di = d; r.bx = bl; AL(r, bl); I(h, 0x8b33, 6);
      for (;;) {
        AL(r, 0x0a); I(h, 0x8b45, 1);
        const v = rnd(h, r, 0x0a) + m.r8(0x2ca7); m.w8(0x2ca7, v); AL(r, v); I(h, 0x8b4a, 4);
        if (v > 0xff) { hit('healCap'); m.w8(0x2ca7, 0xfa); AL(r, 0xfa); I(h, 0x8b5b, 3); break; }
        bl = (bl - 1) & 0xff; BL(r, bl); I(h, 0x8b54, 2);
        if (!bl) { I(h, 0x8b58, 1); break; }
      }
      heal(h, r); return castDone(h, r);
    }
    case 0x8b27: return light(h, r);
    case 0x8c27: { const v = (m.r8(0x3c9c) + 0x13) & 0xff; m.w8(0x3c9c, v); AL(r, v); I(h, 0x8c27, 5); return light(h, r); }
    case 0x8b6b: return level(h, r, di, 0x3c95, 0x14, 7);
    case 0x8b7b: return level(h, r, di, 0x3c96, 0x14, 7);
    case 0x8b8b: return level(h, r, di, 0x3c97, 0x14, 7);
    case 0x8b9b: return level(h, r, di, 0x3c98, 0x14, 7);
    case 0x8bab: return level(h, r, di, 0x3c99, 0x14, 7);
    case 0x8bbb: return level(h, r, di, 0x3c9a, 0x14, 7);
    case 0x8bcb: return level(h, r, di, 0x3c9b, 0x14, 7);
    case 0x910f: return level(h, r, di, 0x3c9d, 0, 5);
    case 0x9321: return level(h, r, di, 0x3c9e, 0, 5);
    case 0x9403: return level(h, r, di, 0x3ca0, 0, 5);
    case 0x9410: return level(h, r, di, 0x3ca1, 0, 5);
    case 0x8c77: m.w8(0x3c9f, m.r8(0x3c9f) + 1); I(h, 0x8c77, 2); return castDone(h, r);
    case 0x8bdb: {
      const d = D(h), f = rd(h, d, 0x3e); r.bp = 0x3e; r.di = d; AL(r, f); I(h, 0x8bdb, 5);
      if (f >= 0x28) return fail(h, r, 0x8be8);
      wr(h, d, 0x3e, f + 6); AL(r, f + 6); I(h, 0x8beb, 5);
      return castDone(h, r);
    }
    case 0x8bf5: return cure(h, r, di, 0xfd);
    case 0x8c0e: return cure(h, r, di, 0xdf);
    case 0x8c7c: return cure(h, r, di, 0xf7);
    case 0x8c95: return cure(h, r, di, 0xef);
    case 0x8c33: {
      // the six party slots unrolled: +0x6D = 0 for each, until the party's count runs out
      let bl = m.r8(0x3bc0); AL(r, 0); r.bp = 0x6d;
      for (let i = 0; ; i++) {
        const p = m.r16(0x3ca8 + 2 * i); wr(h, p, 0x6d, 0); r.di = p;
        if (i === 5) { I(h, 0x8c70, 2); break; }
        bl = (bl - 1) & 0xff; r.bx = bl; I(h, i ? 0x8c48 + 10 * (i - 1) : 0x8c33, i ? 4 : 8);
        if (!bl) break;
      }
      return done(h, r, 0x8c76);
    }
    case 0x8cae: { const t = T(h), v = rd(h, t, 0x11); wr(h, t, 0x12, v); r.bp = 0x12; r.di = t; AL(r, v); I(h, 0x8cae, 8); return castDone(h, r); }
    case 0x8cc3: return surface(h, r);
    case 0x8d11: return dispel(h, r);
    case 0x8d9f: {
      const t = T(h), c = rd(h, t, 0x3f); r.bp = 0x3f; r.di = t; AL(r, c); I(h, 0x8d9f, 5);
      if (c & 0x80) return fail(h, r, 0x8dac);
      wr(h, t, 0x3f, c & 0x80); const hi = rd(h, t, 0x34); r.bp = 0x34; AL(r, hi); I(h, 0x8daf, 8);
      if (!hi) {
        const lo = rd(h, t, 0x33); r.bp = 0x33; AL(r, lo); I(h, 0x8dc4, 6);
        if (!lo) { hit('curedZero'); wr(h, t, 0x33, 1); AL(r, 1); I(h, 0x8dd3, 3); }
      }
      m.w8(0x2ca7, 1); AL(r, 1); I(h, 0x8ddb, 3); heal(h, r);
      return done(h, r, 0x8de3);
    }
    case 0x8de4: {
      const t = T(h), a = rd(h, t, 0x24); r.bp = 0x23; r.di = t; AL(r, a); I(h, 0x8de4, 8);
      if (a >= rd(h, t, 0x23)) return fail(h, r, 0x8dfa);
      AL(r, 5); I(h, 0x8dfd, 1);
      const v = (rnd(h, r, 5) + rd(h, t, 0x24)) & 0xff; r.bp = 0x23; r.di = t; AL(r, v); I(h, 0x8e02, 9);
      if (v < rd(h, t, 0x23)) { wr(h, t, 0x24, v); r.bp = 0x24; I(h, 0x8e19, 5); return castDone(h, r); }
      hit('restoreFull');
      const w = rd(h, t, 0x23); wr(h, t, 0x24, w); r.bp = 0x24; AL(r, w); I(h, 0x8e25, 8); return castDone(h, r);
    }
    case 0x8e3a: return raise(h, r);
    case 0x8ef8: {
      const t = T(h), c = rd(h, t, 0x3f); r.bp = 0x3f; r.di = t; AL(r, c); I(h, 0x8ef8, 5);
      if (c === 0xff) return fail(h, r, 0x8f0b);
      AL(r, c & 0xa0); I(h, 0x8f05, 3);
      if ((c & 0xa0) !== 0xa0) return fail(h, r, 0x8f0b);
      const c2 = rd(h, t, 0x3f); AL(r, c2); I(h, 0x8f0e, 4);
      let v: number;
      if (c2 === 0xe0) { v = 0xc0; I(h, 0x8f1d, 1); } else { v = 0; I(h, 0x8f18, 2); }
      wr(h, t, 0x3f, v); AL(r, v); I(h, 0x8f1f, 3);
      return hp1(h, r);
    }
    case 0x8ea3: return youth(h, r);
    case 0x8fa9: return rejuv(h, r);
    case 0x8f28: return portal(h, r);
    case 0x8f91: {
      const d = D(h), v = (rd(h, d, 0x24) + 0x19) & 0xff; r.bp = 0x24; AL(r, v); I(h, 0x8f91, 7);
      for (let i = 0; i < 6; i++) { m.w8(0x3c95 + i, v); I(h, 0x8fa3, 3); }
      r.di = 0x3c9b; r.cx = 0;
      return done(h, r, 0x8fa8);
    }
    case 0x9017: return magic(h, r);
    case 0x911c: return location(h, r);
    case 0x927a: return through(h, r);
    case 0x932e: return astral(h, r);
    case 0x941d: {
      const f = m.r8(0x3c10) & 8; AL(r, f); I(h, 0x941d, 3);
      if (f) return fail(h, r, 0x9424);
      r.ax = 0x8a37; I(h, 0x9427, 1); cp(h, r, 0x9428, x => x.setgraph());
      I(h, 0x942b, 1);
      return okrest(h, r, ML);
    }
    case 0x942e: return tp(h, r);
    case 0x9539: {
      r.ax = 0x8a37; I(h, 0x9539, 1); cp(h, r, 0x953a, x => x.setgraph());
      m.w8(0x3c10, 0); AL(r, 0); I(h, 0x953d, 3);
      return mforward(h, r);
    }
    case 0x9545: return item(h, r, false);
    case 0x9603: {
      m.w8(0x3be8, 0x1a); m.w8(0x3be9, 0x0b); m.w8(0x3bea, 3); m.w8(0x3c38, 7); m.w8(0x3c39, 0);
      r.bx = 0x0b; r.bp = 3; r.cx = 3; AL(r, 0); I(h, 0x9603, 12);
      return teleport(h, r);
    }
    case 0x9625: return item(h, r, true);
    case 0x8af1: return done(h, r, 0x8af1);
  }
  throw new Error(`cast: no ported handler at ${di.toString(16)}`);
}

/** 0x8B27: DS:0x3C9C + 1, `pop ax`, `setgraph`, `jmp draw` */
function light(h: Host, r: MlRegs): MlStop {
  h.m.w8(0x3c9c, h.m.r8(0x3c9c) + 1); I(h, 0x8b27, 1);
  return redraw(h, r, 0x8b2b);
}
/** 0x8E8A (reached by `jmp`): hit points 1 */
function hp1(h: Host, r: MlRegs): MlStop {
  const t = T(h); wr(h, t, 0x33, 1); wr(h, t, 0x34, 0); r.bp = 0x34; r.di = t; AL(r, 0); I(h, 0x8e8a, 10);
  return castDone(h, r);
}
/** 0x8E3A: raise a dead member (random(100): 100 eradicates, 91 and up fails) */
function raise(h: Host, r: MlRegs): MlStop {
  const m = h.m, t = T(h), c = rd(h, t, 0x3f); r.bp = 0x3f; r.di = t; AL(r, c); I(h, 0x8e3a, 5);
  if (c === 0xff) return fail(h, r, 0x8e4d);
  AL(r, c & 0xc0); I(h, 0x8e47, 3);
  if ((c & 0xc0) !== 0xc0) return fail(h, r, 0x8e4d);
  AL(r, 0x64); I(h, 0x8e50, 1);
  const v = rnd(h, r, 0x64); r.bp = 0x3f; I(h, 0x8e55, 3);
  if (v === 0x64) { hit('eradicated'); wr(h, t, 0x3f, 0xff); r.di = t; AL(r, 3); I(h, 0x8e5c, 5); h.sink.noises(m, 3); return fail(h, r, 0x8e69); }
  I(h, 0x8e6c, 2);
  if (v >= 0x5b) return fail(h, r, 0x8e70);
  hit('raised');
  const c2 = rd(h, t, 0x3f); r.di = t; AL(r, c2); I(h, 0x8e73, 4);
  let w: number;
  if (c2 === 0xe0) { w = 0xa0; I(h, 0x8e7d, 2); } else { w = 0; I(h, 0x8e82, 1); }
  wr(h, t, 0x3f, w); AL(r, w); I(h, 0x8e84, 2);
  return hp1(h, r);
}
/** 0x8EA3: random(100) under 75 takes random(10) years off (not under 18); else ten years on (at most 200) and the failure */
function youth(h: Host, r: MlRegs): MlStop {
  const m = h.m, t = T(h);
  AL(r, 0x64); I(h, 0x8ea3, 1);
  const v = rnd(h, r, 0x64); I(h, 0x8ea8, 2);
  if (v >= 0x4b) {
    hit('aged');
    let a = (0x0a + rd(h, t, 0x25)) & 0xff; r.bp = 0x25; r.di = t; AL(r, a); I(h, 0x8eac, 7);
    if (a >= 0xc9) { a = 0xc8; I(h, 0x8ebc, 1); }
    for (;;) { wr(h, t, 0x25, a); AL(r, a); I(h, 0x8ebe, 4); if (a >= 0x13) break; a = 0xc8; I(h, 0x8ebc, 1); }
    return fail(h, r, 0x8ec8);
  }
  AL(r, 0x0a); I(h, 0x8ecb, 1);
  const y = rnd(h, r, 0x0a); m.w8(0x2cac, y);
  const age = rd(h, t, 0x25), n = age - y; r.bp = 0x25; r.di = t; AL(r, n); I(h, 0x8ed0, 8);
  if (n >= 0) { I(h, 0x8ee4, 2); if ((n & 0xff) >= 0x12) { wr(h, t, 0x25, n); I(h, 0x8ee8, 3); return castDone(h, r); } }
  wr(h, t, 0x25, 0x12); AL(r, 0x12); I(h, 0x8eef, 4);
  return castDone(h, r);
}
/** 0x8FA9: an eradicated member (0xFF) back: ten years on, random(100) under 76, endurance less 1 (not under 1), condition 0, then 1 hit point (0x8A79) */
function rejuv(h: Host, r: MlRegs): MlStop {
  const m = h.m, t = T(h), c = rd(h, t, 0x3f); r.bp = 0x3f; r.di = t; AL(r, c); I(h, 0x8fa9, 5);
  if (c !== 0xff) return fail(h, r, 0x8fb6);
  const s = rd(h, t, 0x25) + 0x0a; let a = s & 0xff; r.bp = 0x25; AL(r, a); I(h, 0x8fb9, 6);
  if (s > 0xff) { a = 0xc8; I(h, 0x8fcb, 1); }
  else { I(h, 0x8fc7, 2); if (a >= 0xc9) { a = 0xc8; I(h, 0x8fcb, 1); } }
  wr(h, t, 0x25, a); AL(r, 0x64); I(h, 0x8fcd, 3);
  const v = rnd(h, r, 0x64); I(h, 0x8fd8, 2);
  if (v >= 0x4c) return fail(h, r, 0x8fdc);
  hit('rejuvenated');
  let e = (rd(h, t, 0x1b) - 1) & 0xff; r.bp = 0x1b; r.di = t; AL(r, e); I(h, 0x8fdf, 8);
  if (!e) { e = 1; AL(r, 1); I(h, 0x8ff0, 1); }
  wr(h, t, 0x1b, e); wr(h, t, 0x1c, e); wr(h, t, 0x3f, 0); m.w8(0x2ca7, 1); r.bp = 0x3f; AL(r, 1); I(h, 0x8ff2, 13);
  heal(h, r);
  return done(h, r, 0x9016);
}
/** 0x8CC3: out of the screen to getod(0x27..0x29)'s screen at getod(0x2A..0x2B), unless getod(0x2E) bit 2 */
function surface(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  const g = getodSaved(h, r, 0x2e) & 4; AL(r, g); I(h, 0x8ccb, 2);
  if (g) return fail(h, r, 0x8ccf);
  m.w8(0x3c38, getodSaved(h, r, 0x2a)); I(h, 0x8cda, 1);
  m.w8(0x3c39, getodSaved(h, r, 0x2b)); r.ax = 0x8a37; I(h, 0x8ce5, 2);
  cp(h, r, 0x8ce8, x => x.setgraph());
  const bx0 = r.bx; r.bx = 0x27; I(h, 0x8cec, 2); cp(h, r, 0x8cf0, x => x.getod(0x27));
  r.bx = bx0; const a27 = r.ax; r.bx = 0x28; I(h, 0x8cf3, 3); cp(h, r, 0x8cf8, x => x.getod(0x28));
  const a28 = r.ax; r.bx = 0x29; r.ax = a27; I(h, 0x8cfb, 5); cp(h, r, 0x8d03, x => x.getod(0x29));
  r.bx = a28; r.bp = r.ax & 0xff; r.ax = a27; I(h, 0x8d06, 5);
  return loadnext(h, r);
}
/** 0x8D11: random(100) against getod(0x26); the protections DS:0x3C95..0x3CA7 cleared; every member's statistics, armour class, resistances reset, and
 *  condition bits 1 and 2 cleared unless dead */
function dispel(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  AL(r, 0x64); I(h, 0x8d11, 1);
  rnd(h, r, 0x64);
  const ax0 = r.ax, bx0 = r.bx; r.bx = 0x26; I(h, 0x8d16, 3); cp(h, r, 0x8d1b, x => x.getod(0x26));
  r.bx = bx0; r.cx = r.ax; r.ax = ax0; I(h, 0x8d1e, 5);
  if ((r.ax & 0xff) < (r.cx & 0xff)) return fail(h, r, 0x8d26);
  hit('dispelled');
  r.bx = 0; AL(r, 0); I(h, 0x8d29, 2);
  for (let b = 0; b < 0x13; b++) { m.w8(0x3c95 + b, 0); I(h, 0x8d2e, 4); }
  r.bx = 0x13;
  m.w8(0x2caa, m.r8(0x3bd6)); m.w8(0x2cab, m.r8(0x3bd7)); r.bp = 0; AL(r, m.r8(0x3bd7)); I(h, 0x8d39, 5);
  for (let bp = 0; ; ) {
    m.w8(0x3bd6, m.r8(bp + 0x3ca8)); m.w8(0x3bd7, m.r8(bp + 0x3ca9)); r.cx = bp; m.w8(0x3bb9, bp); AL(r, m.r8(0x3bd7)); I(h, 0x8d48, 7);
    resetsts(h, r); I(h, 0x8d5f, 1); resetac(h, r); I(h, 0x8d62, 1); resetres(h, r);
    const d = D(h), c = rd(h, d, 0x3f); r.bp = 0x3f; r.di = d; AL(r, c); I(h, 0x8d65, 5);
    if (!(c & 0x80)) { wr(h, d, 0x3f, c & 0xf9); AL(r, c & 0xf9); I(h, 0x8d72, 2); }
    bp = (m.r16(0x3bb9) + 2) & 0xff; r.bp = bp; r.ax = bp >> 1; I(h, 0x8d76, 10);
    if ((bp >> 1) >= m.r8(0x3bc0)) break;
  }
  m.w8(0x3bd6, m.r8(0x2caa)); m.w8(0x3bd7, m.r8(0x2cab)); AL(r, m.r8(0x2cab)); I(h, 0x8d92, 5);
  return castDone(h, r);
}

/** 0x8F28: town portal (a town digit 1..5) */
function portal(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  cp(h, r, 0x8f28, x => x.clrtext4());
  esctext(h, r, 0x8f2b);
  m.w8(0x3bdc, 0x0a); m.w8(0x3bdd, 0x14); m.w16(0x3bd4, 0x2cad); AL(r, 0x14); I(h, 0x8f2e, 5);
  cp(h, r, 0x8f3e, x => x.ptext());
  return ask(h, r, CAST_WAITS.portal);
}
function portalKey(h: Host, r: MlRegs, al: number): MlStop {
  const m = h.m;
  I(h, 0x8f44, 2);
  if (al === 0x1b) return fail(h, r, 0x8f48);
  I(h, 0x8f4b, 2); if (al < 0x31) return ask(h, r, CAST_WAITS.portal);
  I(h, 0x8f4f, 2); if (al >= 0x36) return ask(h, r, CAST_WAITS.portal);
  m.w8(0x3bb8, al); I(h, 0x8f53, 1);
  const g = getodSaved(h, r, 0x2e) & 8; AL(r, g); I(h, 0x8f5e, 2);
  if (g) return fail(h, r, 0x8f48);
  hit('portal');
  const bx = (al - 0x31) & 0xff; r.bx = bx;
  m.w8(0x3be8, m.r8(bx + 0x2d82)); m.w8(0x3be9, m.r8(bx + 0x2d87)); m.w8(0x3bea, 1); m.w8(0x3c38, m.r8(bx + 0x2d8c)); m.w8(0x3c39, m.r8(bx + 0x2d91));
  AL(r, m.r8(bx + 0x2d91)); I(h, 0x8f62, 17);
  return teleport(h, r);
}

/** 0x9017: detect magic: the pack's items (+0x46..+0x4B), magic or not by id, the charges of the magic ones; Esc */
function magic(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  cp(h, r, 0x9017, x => x.clrtext4());
  esctext(h, r, 0x901a);
  m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 1); m.w16(0x3bd4, 0x2cc2); AL(r, 1); I(h, 0x901d, 5);
  cp(h, r, 0x902d, x => x.ptext());
  m.w8(0x3bdc, 0x14); r.bx = 0; r.bp = 0x46; m.w8(0x2cc0, 0); r.cx = 0x46; m.w8(0x2cbf, 0x46); AL(r, 0x14); I(h, 0x9030, 7);
  let bp = 0x46;
  for (;;) {
    const d = D(h), it = rd(h, d, bp); r.di = d; AL(r, it); I(h, 0x9045, 4);
    if (it) {
      m.w8(0x2cc1, it); I(h, 0x9074, 4);
      cout(h, r, 0x907c, ((r.bx & 0xff) + 0x41) & 0xff);
      I(h, 0x907f, 1); cout(h, r, 0x9081, 0x29);
      AL(r, it); I(h, 0x9084, 3);
      const lim = [0x0c, 0x3d, 0x42, 0x56, 0x5d, 0x79, 0x80, 0x9c, 0x9e, 0xff];
      let k = lim.findIndex(x => it < x); if (k < 0) k = lim.length;
      for (let j = 1; j <= Math.min(k, lim.length - 1); j++) I(h, 0x9087 + 4 * j, 2);
      const yes = k < lim.length && k % 2 === 1;
      if (!yes) { hit('magicNo'); I(h, 0x90af, 1); cout(h, r, 0x90b1, 0x4e); I(h, 0x90b4, 1); }
      else {
        hit('magicYes');
        I(h, 0x90b7, 1); cout(h, r, 0x90b9, 0x59);
        m.w8(0x3bdc, m.r8(0x3bdc) + 1); I(h, 0x90bc, 2); cout(h, r, 0x90c2, 0x28);
        const o = (m.r8(0x2cbf) + 0x0c) & 0xff; r.bp = o; r.ax = (r.ax & 0xff00) | o;
        const ch = rd(h, D(h), o); m.w8(0x3c14, ch); r.di = D(h); AL(r, ch); I(h, 0x90c5, 8);
        cp(h, r, 0x90da, x => x.pdec());
        I(h, 0x90dd, 1); cout(h, r, 0x90df, 0x29);
      }
      const col = m.r8(0x3bdc); AL(r, col); I(h, 0x90e2, 3);
      if (col >= 0x1e) { m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0x14); AL(r, 0x14); I(h, 0x90e9, 4); }
      else { m.w8(0x3bdc, 0x1e); AL(r, 0x1e); I(h, 0x90f5, 2); }
      const n = (m.r8(0x2cc0) + 1) & 0xff; m.w8(0x2cc0, n); BL(r, n); I(h, 0x90fa, 5);
      if (n >= 6) { I(h, 0x9109, 1); break; }
      I(h, 0x910c, 1);
    }
    bp = (m.r8(0x2cbf) + 1) & 0xff; m.w8(0x2cbf, bp); r.bp = bp; r.cx = bp; I(h, 0x904f, 9);
    if (bp >= 0x4c) break;
  }
  return ask(h, r, CAST_WAITS.magic);
}

/** 0x911C: location: the area's name or level (getod(0x25)), the map's corner (getod(0x23) / 0x24), the screen's origin (getod(0x2A) / 0x2B, when the
 *  area has a level), the square, the facing; Esc */
function location(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  cp(h, r, 0x911c, x => x.clrtext4());
  m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 0); m.w16(0x3bd4, 0x2cd2); AL(r, 0); I(h, 0x911f, 5);
  cp(h, r, 0x912f, x => x.ptext());
  const a = getodSaved(h, r, 0x25); I(h, 0x913a, 2);
  if (a === 0) { hit('locSurface'); m.w16(0x3bd4, 0x2cf7); I(h, 0x9166, 2); }
  else {
    I(h, 0x913e, 1);
    if (a & 0x80) {
      I(h, 0x9140, 2);
      if (a === 0xff) {
        hit('locFF'); m.w16(0x3bd4, 0x2cdd); I(h, 0x9144, 1); cp(h, r, 0x914a, x => x.ptext()); I(h, 0x914d, 1);
        esctext(h, r, 0x926c);
        return ask(h, r, CAST_WAITS.location);
      }
      I(h, 0x9150, 2);
      if (a === 0xfe) { m.w16(0x3bd4, 0x2ce5); I(h, 0x9154, 2); } else { m.w16(0x3bd4, 0x2ced); I(h, 0x915d, 2); }
    } else {
      hit('locLevel');
      const v = getodSaved(h, r, 0x25); I(h, 0x9177, 2);
      cout(h, r, 0x917a, (v + 0x30) & 0xff);
      m.w16(0x3bd4, 0x2d00); I(h, 0x917d, 1);
    }
  }
  cp(h, r, 0x9183, x => x.ptext());
  m.w8(0x3bdc, 0x15); m.w16(0x3bd4, 0x2d09); AL(r, 0x15); I(h, 0x9186, 3); cp(h, r, 0x9191, x => x.ptext());
  const c1 = getodSaved(h, r, 0x23) & 0x7f; I(h, 0x919c, 1); cout(h, r, 0x919e, c1);
  I(h, 0x91a1, 1); cout(h, r, 0x91a3, 0x2d);
  const c2 = getodSaved(h, r, 0x24) & 0x7f; I(h, 0x91ae, 1); cout(h, r, 0x91b0, c2);
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0x15); m.w16(0x3bd4, 0x2d16); AL(r, 0x15); I(h, 0x91b3, 4); cp(h, r, 0x91c2, x => x.ptext());
  const g = getodSaved(h, r, 0x25); I(h, 0x91cd, 2);
  if (g) {
    hit('locOrigin');
    const x = getodSaved(h, r, 0x2a); AL(r, x);
    m.w8(0x3c14, x); I(h, 0x91d9, 1); cp(h, r, 0x91dc, x2 => x2.pdec());
    r.bx = 0x23; m.w8(0x3bdc, 0x23); AL(r, 0x59); I(h, 0x91df, 3); cp(h, r, 0x91e8, x2 => x2.cout(0x59));
    AL(r, 0x3d); I(h, 0x91eb, 1); cp(h, r, 0x91ed, x2 => x2.cout(0x3d));
    const y = getodSaved(h, r, 0x2b); m.w8(0x3c14, y); I(h, 0x91f8, 1); cp(h, r, 0x91fb, x2 => x2.pdec());
    m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0x16); m.w16(0x3bd4, 0x2d22); AL(r, 0x16); I(h, 0x91fe, 4); cp(h, r, 0x920d, x2 => x2.ptext());
  }
  // 0x9210: the square
  const sx = m.r8(0x3c38); m.w8(0x3c14, sx); AL(r, sx); I(h, 0x9210, 2); cp(h, r, 0x9216, x => x.pdec());
  r.bx = 0x23; m.w8(0x3bdc, 0x23); AL(r, 0x59); I(h, 0x9219, 3); cp(h, r, 0x9222, x => x.cout(0x59));
  AL(r, 0x3d); I(h, 0x9225, 1); cp(h, r, 0x9227, x => x.cout(0x3d));
  const sy = m.r8(0x3c39); m.w8(0x3c14, sy); AL(r, sy); I(h, 0x922a, 2); cp(h, r, 0x9230, x => x.pdec());
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0x16); m.w16(0x3bd4, 0x2d2d); AL(r, 0x16); I(h, 0x9233, 4); cp(h, r, 0x9242, x => x.ptext());
  // 0x9245: the facing's letter
  let f = m.r8(0x3c3d); r.bx = 0xce; I(h, 0x9245, 4);
  let cf = f >> 7; f = (f << 1) & 0xff; I(h, 0x924e, 1);
  if (!cf) {
    r.bx = 0xc5; f = (f << 1) & 0xff; cf = f >> 7; f = (f << 1) & 0xff; I(h, 0x9250, 4);
    if (!cf) {
      r.bx = 0xd3; f = (f << 1) & 0xff; cf = f >> 7; f = (f << 1) & 0xff; I(h, 0x9259, 4);
      if (!cf) { r.bx = 0xd7; I(h, 0x9262, 1); }
    }
  }
  AL(r, f);
  const c = r.bx & 0x7f; I(h, 0x9265, 2); cout(h, r, 0x9269, c);
  esctext(h, r, 0x926c);
  return ask(h, r, CAST_WAITS.location);
}

/** 0x927A: two squares ahead through the wall in front (not past the map's edge 0..15, not into a blocked square) */
function through(h: Host, r: MlRegs): MlStop {
  const m = h.m, dir = m.r8(0x3c3d);
  const w = m.r8(0x3c3c) & dir; AL(r, w); I(h, 0x927a, 3);
  if (w) return fail(h, r, 0x92bb);
  let bp = m.r8(0x3c3a); r.bp = bp;
  const b1 = m.r8(bp + 0x3dfa) & dir & 0x55; AL(r, b1); I(h, 0x9283, 6);
  if (b1) return fail(h, r, 0x92bb);
  const s = (m.r8(0x3c3a) + m.r8(0x3c41)) & 0xff; r.ax = (r.ax & 0xff00) | s; bp = s; r.bp = bp;
  const b2 = m.r8(bp + 0x3cfa) & dir; AL(r, b2); I(h, 0x9297, 8);
  if (b2) return fail(h, r, 0x92bb);
  const b3 = m.r8(bp + 0x3dfa) & dir & 0x55; AL(r, b3); I(h, 0x92af, 4);
  if (b3) return fail(h, r, 0x92bb);
  AL(r, dir); I(h, 0x92be, 3);
  const step = (a: number, at: number, lim: number, up: boolean, n: number): MlStop | undefined => {
    const v = m.r8(at); BL(r, v); I(h, a, 3);
    if (up ? v >= lim : v < lim) return fail(h, r, 0x92bb);
    m.w8(at, (v + (up ? 2 : -2)) & 0xff); I(h, a + (up ? 0x09 : 0x09), n);
    return undefined;
  };
  let e: MlStop | undefined;
  if (dir === 0xc0) { hit('thruN'); e = step(0x92c5, 0x3c39, 0x0e, true, 3); }
  else {
    I(h, 0x92d9, 2);
    if (dir === 0x30) { hit('thruE'); e = step(0x92dd, 0x3c38, 0x0e, true, 3); }
    else {
      I(h, 0x92f1, 2);
      if (dir === 0x0c) { hit('thruS'); e = step(0x92f5, 0x3c39, 2, false, 3); }
      else { hit('thruW'); e = step(0x9309, 0x3c38, 2, false, 2); }
    }
  }
  if (e) return e;
  return redraw(h, r, 0x931a);
}

/** 0x932E: astral (a letter A..E, a digit 1..4, Enter) */
function astral(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  cp(h, r, 0x932e, x => x.clrtext4());
  esctext(h, r, 0x9331);
  m.w8(0x3bdc, 9); m.w8(0x3bdd, 0x14); m.w16(0x3bd4, 0x2d38); AL(r, 0x14); I(h, 0x9334, 5);
  cp(h, r, 0x9344, x => x.ptext());
  return ask(h, r, CAST_WAITS.astralLetter);
}
function astralKey(h: Host, r: MlRegs, at: number, al: number): MlStop {
  const m = h.m, W = CAST_WAITS;
  if (at === W.astralLetter) {
    I(h, 0x934a, 2); if (al === 0x1b) return fail(h, r, 0x934e);
    I(h, 0x9351, 2); if (al < 0x41) return ask(h, r, at);
    I(h, 0x9355, 2); if (al >= 0x46) return ask(h, r, at);
    m.w8(0x3bdc, m.r8(0x3bdc) - 1); m.w8(0x2d36, al); I(h, 0x9359, 2); cp(h, r, 0x9360, x => x.cout(al));
    m.w8(0x2d36, al - 0x41); m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0x10); m.w16(0x3bd4, 0x2d48); AL(r, 0x10); I(h, 0x9363, 9);
    cp(h, r, 0x937c, x => x.ptext());
    return ask(h, r, W.astralNumber);
  }
  if (at === W.astralNumber) {
    I(h, 0x9382, 2); if (al === 0x1b) { I(h, 0x9386, 1); return astral(h, r); }
    I(h, 0x9388, 2); if (al < 0x31) return ask(h, r, at);
    I(h, 0x938c, 2); if (al >= 0x35) return ask(h, r, at);
    m.w8(0x2d37, al); m.w8(0x3bdc, m.r8(0x3bdc) - 1); I(h, 0x9390, 2); cp(h, r, 0x9397, x => x.cout(al));
    m.w8(0x3bdc, 0x18); m.w8(0x3bdd, 0x17); m.w16(0x3bd4, 0x2bdb); AL(r, 0x17); I(h, 0x939a, 5);
    cp(h, r, 0x93aa, x => x.ptext());
    return ask(h, r, W.astralGo);
  }
  I(h, 0x93b0, 2); if (al === 0x1b) { I(h, 0x93b4, 1); return astral(h, r); }
  I(h, 0x93b7, 2); if (al !== 0x0d) return ask(h, r, at);
  hit('astral');
  let bl = (m.r8(0x2d37) - 0x31) & 0xff; r.bx = bl; AL(r, bl); I(h, 0x93bb, 9);
  while (bl) { const v = (5 + m.r8(0x2d36)) & 0xff; m.w8(0x2d36, v); AL(r, v); bl = (bl - 1) & 0xff; BL(r, bl); I(h, 0x93cb, 6); }
  const k = m.r8(0x2d36); r.bx = k;
  m.w8(0x3be8, m.r8(k + 0x2d96)); m.w8(0x3be9, m.r8(k + 0x2daa)); m.w8(0x3c38, m.r8(k + 0x2dbe)); m.w8(0x3c39, m.r8(k + 0x2dd2)); m.w8(0x3bea, 2); AL(r, 2);
  I(h, 0x93d9, 13);
  return teleport(h, r);
}

/** 0x942E: teleport (a direction N E S W, a distance 0..9, Enter) unless getod(0x2E) bit 1; the square moves round the 16 x 16 map */
function tp(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  cp(h, r, 0x942e, x => x.clrtext4());
  esctext(h, r, 0x9431);
  m.w8(0x3bdd, 0x14); m.w8(0x3bdc, 0x0a); m.w16(0x3bd4, 0x2d53); AL(r, 0x0a); I(h, 0x9434, 5);
  cp(h, r, 0x9444, x => x.ptext());
  return ask(h, r, CAST_WAITS.tpDir);
}
function tpKey(h: Host, r: MlRegs, at: number, al: number): MlStop {
  const m = h.m, W = CAST_WAITS;
  if (at === W.tpDir) {
    I(h, 0x944a, 2); if (al === 0x1b) return back(h, r, 0x944e);
    const ds = [0x4e, 0x45, 0x53, 0x57], i = ds.indexOf(al);
    I(h, 0x9452, 2 * (i < 0 ? 4 : i + 1));
    if (i < 0) { I(h, 0x9462, 1); return ask(h, r, at); }
    m.w8(0x2d51, al); m.w8(0x3bdc, m.r8(0x3bdc) - 1); I(h, 0x9464, 2); cp(h, r, 0x946b, x => x.cout(al));
    m.w8(0x3bdd, m.r8(0x3bdd) + 1); m.w8(0x3bdc, 0x0b); m.w16(0x3bd4, 0x2d69); AL(r, 0x0b); I(h, 0x946e, 4);
    cp(h, r, 0x947d, x => x.ptext());
    return ask(h, r, W.tpNum);
  }
  if (at === W.tpNum) {
    I(h, 0x9483, 1);
    if (al === 0x1b) { I(h, 0x9485, 1); return tp(h, r); }
    I(h, 0x9485, 1);
    I(h, 0x9487, 2); if (al < 0x30) return ask(h, r, at);
    I(h, 0x948b, 2); if (al > 0x39) return ask(h, r, at);
    m.w8(0x2d52, al); m.w8(0x3bdc, m.r8(0x3bdc) - 1); I(h, 0x948f, 2); cp(h, r, 0x9496, x => x.cout(al));
    m.w8(0x3bdc, 0x18); m.w8(0x3bdd, 0x17); m.w16(0x3bd4, 0x2bdb); AL(r, 0x17); I(h, 0x9499, 5);
    cp(h, r, 0x94a9, x => x.ptext());
    return ask(h, r, W.tpGo);
  }
  I(h, 0x94af, 2); if (al === 0x1b) { I(h, 0x9485, 1); return tp(h, r); }
  I(h, 0x94b3, 2); if (al !== 0x0d) return ask(h, r, at);
  const g = getodSaved(h, r, 0x2e) & 2; AL(r, g); I(h, 0x94bf, 2);
  if (g) return fail(h, r, 0x94c3);
  hit('teleport');
  const n = (m.r8(0x2d52) - 0x30) & 0xff; m.w8(0x2d52, n);
  const dir = m.r8(0x2d51); AL(r, dir); I(h, 0x94c6, 8);
  const fwd = (a: number, at2: number, end: number) => {
    let v = m.r8(at2) + n; AL(r, v); I(h, a, 5);
    if ((v & 0xff) >= 0x10) { v = (v - 0x10) & 0xff; AL(r, v); I(h, a + 0x0c, 3); }
    m.w8(at2, v); I(h, end, 2);
  };
  const bwd = (a: number, at2: number, end: number, n2: number) => {
    let v = m.r8(at2) - n; AL(r, v); I(h, a, 5);
    if (v < 0) { v = (v + 0x10) & 0xff; AL(r, v); I(h, a + 0x0b, 2); }
    m.w8(at2, v); I(h, end, n2);
  };
  if (dir === 0x4e) fwd(0x94d7, 0x3c39, 0x94e7);
  else {
    I(h, 0x94ed, 2);
    if (dir === 0x45) fwd(0x94f1, 0x3c38, 0x9501);
    else {
      I(h, 0x9507, 2);
      if (dir === 0x53) bwd(0x950b, 0x3c39, 0x9519, 2);
      else bwd(0x951f, 0x3c38, 0x952d, 1);
    }
  }
  r.ax = 0x8a37; I(h, 0x9530, 2);
  cp(h, r, 0x9532, x => x.setgraph());
  I(h, 0x9535, 1);
  return { t: 'draw' };
}

/** 0x9545 recharge / 0x9625 duplicate: the pack's n-th item (a letter A..F) */
function item(h: Host, r: MlRegs, dup: boolean): MlStop {
  const m = h.m, a = dup ? 0x9625 : 0x9545;
  cp(h, r, a, x => x.clrtext4());
  esctext(h, r, a + 3);
  m.w8(0x3bdc, 0x0a); m.w8(0x3bdd, 0x14); m.w16(0x3bd4, 0x2a75); AL(r, 0x14); I(h, a + 6, 5);
  cp(h, r, a + 0x16, x => x.ptext());
  return ask(h, r, dup ? CAST_WAITS.duplicate : CAST_WAITS.recharge);
}
function itemKeyAt(h: Host, r: MlRegs, at: number, al: number): MlStop {
  const dup = at === CAST_WAITS.duplicate, o = dup ? 0x963e - 0x955e : 0;
  I(h, 0x9561 + o, 2);
  if (al === 0x1b) return fail(h, r, dup ? 0x9645 : 0x95d2);
  I(h, 0x9565 + o + (dup ? 3 : 0), 2); if (al < 0x41) return ask(h, r, at);
  I(h, 0x9569 + o + (dup ? 3 : 0), 2); if (al >= 0x47) return ask(h, r, at);
  let bl = (al - 0x40) & 0xff; r.bx = bl; AL(r, bl); let bp = 0x46; r.bp = bp; I(h, dup ? 0x9650 : 0x956d, 6);
  // the bl-th item of the pack
  const d = D(h);
  let found = false;
  for (;;) {
    const v = rd(h, d, bp); r.di = d; AL(r, v); I(h, dup ? 0x965b : 0x9578, 4);
    if (v) { bl = (bl - 1) & 0xff; BL(r, bl); I(h, dup ? 0x9673 : 0x9590, 2); if (!bl) { found = true; break; } }
    bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, dup ? 0x9665 : 0x9582, 5);
    if (bp >= 0x4c) break;
  }
  if (!found) { I(h, dup ? 0x9671 : 0x958e, 1); return ask(h, r, at); }
  return dup ? duplicate(h, r, bp) : recharge(h, r, bp);
}
function recharge(h: Host, r: MlRegs, bp: number): MlStop {
  const m = h.m, d = D(h);
  m.w8(0x2d7e, bp); m.w8(0x2d7f, bp + 0x0c); r.cx = bp; r.ax = bp + 0x0c;
  const id = rd(h, d, bp); AL(r, id); I(h, 0x9594, 9);
  getinf(h, r, id);
  AL(r, 0x64); I(h, 0x95ab, 1);
  const v = rnd(h, r, 0x64); I(h, 0x95b0, 2);
  if (v === 0x64) {
    hit('rechargeLost');
    wr(h, d, m.r8(0x2d7e), 0); wr(h, d, m.r8(0x2d7f), 0); r.bp = m.r8(0x2d7f); r.di = d; AL(r, 0); I(h, 0x95b4, 9);
    return fail(h, r, 0x95d2);
  }
  const o = m.r8(0x2d7f), c = rd(h, D(h), o); r.bp = o; r.di = D(h); AL(r, c); I(h, 0x95d5, 6);
  if (!c) return fail(h, r, 0x95d2);
  hit('recharged');
  AL(r, 4); I(h, 0x95e7, 1);
  const x = rnd(h, r, 4); r.bp = o; r.di = D(h);
  let n = (x + rd(h, D(h), o)) & 0xff; AL(r, n); I(h, 0x95ec, 6);
  if (n >= m.r8(0x3cee)) { n = m.r8(0x3cee); AL(r, n); I(h, 0x95fd, 1); }
  wr(h, D(h), o, n); I(h, 0x9600, 2);
  return castDone(h, r);
}
function duplicate(h: Host, r: MlRegs, src: number): MlStop {
  const m = h.m, d = D(h);
  m.w8(0x2d80, src); r.cx = src; let bp = 0x46; r.bp = bp; I(h, 0x9677, 3);
  for (;;) {
    const v = rd(h, d, bp); r.di = d; AL(r, v); I(h, 0x9680, 4);
    if (!v) break;
    bp = (bp + 1) & 0xff; r.bp = bp; r.cx = bp; I(h, 0x968a, 5);
    if (bp >= 0x4c) return fail(h, r, 0x9696);
  }
  m.w8(0x2d81, bp); r.cx = bp; AL(r, 0x64); I(h, 0x9699, 3);
  const v = rnd(h, r, 0x64); I(h, 0x96a4, 2);
  if (v === 0x64) {
    hit('duplicateLost');
    const s = m.r8(0x2d80); wr(h, d, s, 0); wr(h, d, s + 0x0c, 0); r.ax = (s + 0x0c) & 0xff; r.bp = (s + 0x0c) & 0xff; r.di = d; I(h, 0x96a8, 13);
    return fail(h, r, 0x96cb);
  }
  const s = m.r8(0x2d80), id = rd(h, d, s); r.bp = s; r.di = d; AL(r, id); I(h, 0x96ce, 6);
  if (id >= 0xe6) return fail(h, r, 0x96cb);
  hit('duplicated');
  const t = m.r8(0x2d81); wr(h, d, t, id); m.w8(0x2d80, 0);
  r.ax = (r.ax & 0xff00) | ((t + 0x0c) & 0xff); r.bp = (t + 0x0c) & 0xff; wr(h, d, t + 0x0c, 0); AL(r, 0); I(h, 0x96e0, 15);
  return castDone(h, r);
}

/** a key at one of the handlers' waits (`wait_`'s end has run; AL = the key); undefined = not one of them */
export function castKey(h: Host, at: number, r: MlRegs, al: number): MlStop | undefined {
  if (!WAITS.has(at)) return undefined;
  const W = CAST_WAITS;
  switch (at) {
    case W.portal: return portalKey(h, r, al);
    case W.magic: I(h, 0x906c, 2); if (al !== 0x1b) return ask(h, r, at); return back(h, r, 0x9070);
    case W.location: I(h, 0x9272, 2); if (al !== 0x1b) return ask(h, r, at); return back(h, r, 0x9276);
    case W.astralLetter: case W.astralNumber: case W.astralGo: return astralKey(h, r, at, al);
    case W.tpDir: case W.tpNum: case W.tpGo: return tpKey(h, r, at, al);
    default: return itemKeyAt(h, r, at, al);
  }
}

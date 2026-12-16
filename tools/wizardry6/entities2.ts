/**
 * Wizardry 6 (Amiga) entity-kind handlers of the dispatcher `LAB_06B6` that pass 7 left stubbed (game-rules §20, pass 15). Original TypeScript
 * derived from the disassembly only, diffed against the game under Unicorn (oracle/entities2.py -> oracle/ent-*-vectors.json,
 * __tests__/entities2.test.ts): the same footprint method as the earlier passes (a read outside what the game read throws, the writes, the
 * logged presentation calls in order and the generator state must all match).
 *
 * Entity slot `i` of the level block B (`-18458`): word `+0` = W0, word `+288` = W1, word `+576` = E (packed fields), byte `+1584` = OP.
 * The maze block `-18462` (L2, scenario section 2): 2-bit wall fields at `+96` (north edge) and `+288` (east edge), 4-bit features at `+504`,
 * 2-bit orientations at `+888`, region origins at `+480` (x) / `+492` (y); cell index = region*64 + y*8 + x.
 *
 * Presentation stays effects (the names the oracle logs): `LAB_05B1` message box, `LAB_078D` row-18 line, `LAB_0784` timed delay,
 * `LAB_0751` portrait redraw, `LAB_0600` member line in the message window, `LAB_05DF` "someone notices" window, `LAB_057F` sound load,
 * `LAB_0638` / `LAB_063F` gate animations, `LAB_0768` member pick, `LAB_069A` fountain result line, `LAB_1B83` treasure message,
 * `jt-32634` sound, `jt-32358` view redraw, `jt-32676` message fetch, `jt-32466` flush, `jt-32364` 3D view into the drawing bitmap,
 * `jt-32418` present blit.
 */
import { s16, type Effect } from './combat.ts';
import { flipTriggers, markFired } from './entities.ts';
import { type Ctx, testBit } from './planner.ts';
import { getField } from './randenc.ts';
import { setBit, setField } from './scripted.ts';

const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');
/** JT -32472 (LAB_0191): the `width`-bit field of a word at bit `pos`. */
const fld = (v: number, pos: number, width: number): number => ((v & 0xffff) >> pos) & ((1 << width) - 1);
const P = (c: Ctx, i: number): number => c.a4 - 17922 + s16(i) * 0x1b0;

/** The current slot's fields, read afresh at every use as the game does (a flag write can land on the cursor word -18148). */
function slot(c: Ctx) {
  const { m, a4 } = c;
  const at = (off: number, w: number) => m.u32(a4 - 18458) + off + w * s16(m.u16(a4 - 18148));
  return {
    get B() { return m.u32(a4 - 18458); },
    get i() { return s16(m.u16(a4 - 18148)); },
    w0: () => m.u16(at(0, 2)), w1: () => m.u16(at(288, 2)), e: () => m.u16(at(576, 2)), op: () => m.u8(at(1584, 1)),
  };
}
const trans = (c: Ctx, lv = s16(c.m.u16(c.a4 - 18340))): number => c.a4 - 18290 + lv * 10;
const pers = (c: Ctx, lv = s16(c.m.u16(c.a4 - 18340))): number => c.a4 - 30310 + lv * 10;
const delay = (_c: Ctx, fx: Effect[], n: number): void => { fx.push(['LAB_0784', hex16(n)]); };
const sound = (fx: Effect[], n: number): void => { fx.push(['jt-32634', hex16(n)]); };

/** Hooks for what the game asks a person or leaves to chance outside the rules. */
export interface EntityIO {
  /** the window handle the window-open call returns (the harness's stub returns 0) */
  window?: () => number;
  /** LAB_0768(0x7ff, 1): the fountain's member pick; -1 = leave */
  pick?: () => number;
  /** LAB_0632's start region for the resolver: the game passes an uninitialised local (the harness records it) */
  junk?: () => number;
}

// ---- shared helpers ------------------------------------------------------------------------------------------------------------------------------

/** LAB_045A(r, X, Y) (CODE+0x8e98): r when the absolute cell (X, Y) lies in region r's 8x8 square (unsigned compares), else -1. */
function inRegion(c: Ctx, r: number, X: number, Y: number): number {
  const L2 = c.m.u32(c.a4 - 18462);
  const ox = c.m.u8(L2 + 480 + s16(r));
  if ((X & 0xffff) < ox || (X & 0xffff) > ox + 7) return -1;
  const oy = c.m.u8(L2 + 492 + s16(r));
  if ((Y & 0xffff) < oy || (Y & 0xffff) > oy + 7) return -1;
  return s16(r);
}

/**
 * LAB_045D(&x, &y, &r, X, Y) (CODE+0x8f14, JT -32388): the region holding absolute cell (X, Y), tried in the order r, the last one found
 * (-18342), then r+1, r+2, ... wrapping at 12 and stopping before r again. Found: local x / y, the region and -18342 are written, 0 returned;
 * none: 1, nothing written. (A start region outside 0..11 would loop forever, as in the game.)
 */
export function resolveRegion(c: Ctx, start: number, X: number, Y: number): { r: number; x: number; y: number } | null {
  const { m, a4 } = c;
  const L2 = m.u32(a4 - 18462);
  let d5 = inRegion(c, start, X, Y);
  if (d5 === -1) d5 = inRegion(c, m.u16(a4 - 18342), X, Y);
  if (d5 === -1) {
    let d4 = (s16(start) + 1) % 12;
    for (;;) {
      d5 = inRegion(c, d4, X, Y);
      if (d5 !== -1) break;
      d4 = (d4 + 1) % 12;
      if (s16(start) === d4) return null;
    }
  }
  const x = (X - m.u8(L2 + 480 + d5)) & 0xffff, y = (Y - m.u8(L2 + 492 + d5)) & 0xffff;
  m.w16(a4 - 18342, d5);
  return { r: d5, x, y };
}

/** LAB_05B7 + LAB_05B4 (CODE+0xb934 / 0xb902): {base, count, sides} parked at -30374, then base + count x (Random(sides) + 1); count / sides are bytes. */
function roll(c: Ctx, count: number, sides: number, base: number): number {
  const { m, a4, rng } = c;
  m.w16(a4 - 30374, base); m.w8(a4 - 30372, count); m.w8(a4 - 30371, sides);
  let t = base & 0xffff;
  for (let n = count & 0xff; n > 0; n--) t = (t + rng.random(sides & 0xff) + 1) & 0xffff;
  return t;
}

/** LAB_078E(msg) (CODE+0x11090): the whole party dies (row-18 line, every member condition 3, HP and stamina 0), game state 8. */
export function partyDeath(c: Ctx, msg: number, fx: Effect[]): void {
  const { m, a4 } = c;
  fx.push(['jt-32358', ''], ['LAB_078D', hex16(msg)]);
  for (let i = 0; i < s16(m.u16(a4 - 15306)); i++) {
    const p = P(c, i);
    if (m.u8(p + 417) < 3) sound(fx, m.u8(p + 414) + 8);
    m.w8(p + 417, 3); m.w16(p + 24, 0); m.w16(p + 28, 0);
    fx.push(['LAB_0751', hex16(i)]);
    delay(c, fx, 2);
  }
  delay(c, fx, m.u16(a4 - 18604) << 1);
  m.w16(a4 - 18610, 8);
}

/** LAB_07A3(dir, n) (CODE+0x11304): the party moved; the door states are cleared and the absolute position moves n cells (0 = +y, 1 = +x, 2 = -y, 3 = -x). */
export function stepParty(c: Ctx, dir: number, n: number): void {
  const { m, a4 } = c;
  m.w16(a4 - 10896, 1);
  for (let k = 0; k < 8; k++) m.w8(a4 - 18146 + k, 0);
  m.w16(a4 - 18308, 0);
  switch (s16(dir)) {
    case 0: m.w16(a4 - 18336, m.u16(a4 - 18336) + n); break;
    case 1: m.w16(a4 - 18338, m.u16(a4 - 18338) + n); break;
    case 2: m.w16(a4 - 18336, m.u16(a4 - 18336) - n); break;
    case 3: m.w16(a4 - 18338, m.u16(a4 - 18338) - n); break;
  }
}

// ---- the handlers -------------------------------------------------------------------------------------------------------------------------------

/** Kind 24, LAB_0695 (CODE+0xe26e): a global flag (table -30150, bit W0) sets the sense of the two-flag flip (W1, OP), then the fired mark (E bits 0-1). */
export function entityKind24(c: Ctx): void {
  const s = slot(c);
  const f = testBit(c.m, c.a4 - 30150, s.w0());
  flipTriggers(c, s.w1(), s.op(), f);
  markFired(c, fld(s.e(), 0, 2));
}

/** Kind 22, LAB_0664 (CODE+0xd7ee): clears flag W0 or W1 at random (threshold OP, or a roll when OP is 0, against Random(E bits 0-7)); E bit 8 also in the persistent table. */
export function entityKind22(c: Ctx, fx: Effect[]): void {
  const { rng } = c;
  delay(c, fx, 5);
  const s = slot(c);
  const E = s.e();
  const n = fld(E, 0, 8);
  const op = s.op();
  const thr = op > 0 ? op : rng.random(n);
  const f = s16(rng.random(n)) < s16(thr) ? s.w0() : s.w1();
  setBit(c, trans(c), f, 0);
  if (fld(E, 8, 1) === 1) setBit(c, pers(c), f, 0);
  markFired(c, fld(s.e(), 9, 2));
}

/** Kind 11, LAB_05F6 (CODE+0xc43c): when flags W0 and W1 both equal E bit 15, flag E 0-7 of level E 8-11 is cleared / set / toggled (E 12-13; 3 = left) and, with E bit 14, copied to the persistent table. OP = a sound. */
export function entityKind11(c: Ctx, fx: Effect[]): void {
  const { m } = c;
  const s = slot(c);
  if (s.op() > 0) sound(fx, s.op());
  const E = s.e();
  const want = fld(E, 15, 1);
  if (testBit(m, trans(c), s.w0()) !== want) return;
  if (testBit(m, trans(c), s.w1()) !== want) return;
  const bit = fld(E, 0, 8), lv = fld(E, 8, 4);
  switch (fld(E, 12, 2)) {
    case 0: setBit(c, trans(c, lv), bit, 0); break;
    case 1: setBit(c, trans(c, lv), bit, 1); break;
    case 2: setBit(c, trans(c, lv), bit, (testBit(m, trans(c, lv), bit) + 1) % 2); break;
  }
  if (fld(E, 14, 1) === 1) setBit(c, pers(c, lv), bit, testBit(m, trans(c, lv), bit));
}

/** Kind 23, LAB_066A (CODE+0xd90a): cell (E x 0-2, y 3-5, region 6-9) gets feature W0 and orientation OP; E bit 10 = redraw, W1 > 0 = a sound, mark mode E 11-12. */
export function entityKind23(c: Ctx, fx: Effect[]): void {
  const { m, a4 } = c;
  const s = slot(c);
  const E = s.e();
  const cell = ((fld(E, 6, 4) << 6) + (fld(E, 3, 3) << 3) + fld(E, 0, 3)) & 0xffff;
  setField(c, m.u32(a4 - 18462) + 504, cell, 4, s.w0());
  setField(c, m.u32(a4 - 18462) + 888, cell, 2, s.op());
  if (fld(E, 10, 1) === 1) fx.push(['jt-32358', '']);
  if (s16(s.w1()) > 0) sound(fx, s.w1());
  markFired(c, fld(E, 11, 2));
}

/**
 * Kind 10, LAB_05F1 (CODE+0xc204): the four edges of cell (E x 0-2, y 3-5, region 6-9) take the four 2-bit fields of OP: its north (+96) and
 * east (+288) edges directly, its south and west edges through the neighbours' fields (the cells below and to the left, resolved by
 * LAB_045D, skipped when off the map). E bit 10 = redraw, W0 > 0 = a sound, mark mode E 11-12.
 */
export function entityKind10(c: Ctx, fx: Effect[]): void {
  const { m, a4 } = c;
  const s = slot(c);
  const E = s.e();
  let x = fld(E, 0, 3), y = fld(E, 3, 3), r = fld(E, 6, 4);
  const redraw = fld(E, 10, 1), mark = fld(E, 11, 2);
  const L2 = m.u32(a4 - 18462);
  const ax = (m.u8(L2 + 480 + r) + x) & 0xffff, ay = (m.u8(L2 + 492 + r) + y) & 0xffff;
  const op = s.op();
  const cell = () => ((r << 6) + (y << 3) + x) & 0xffff;
  setField(c, L2 + 96, cell(), 2, fld(op, 0, 2));
  setField(c, L2 + 288, cell(), 2, fld(op, 2, 2));
  let f = resolveRegion(c, r, ax, ay - 1);
  if (f) { ({ r, x, y } = f); setField(c, L2 + 96, cell(), 2, fld(op, 4, 2)); }
  f = resolveRegion(c, r, ax - 1, ay);
  if (f) { ({ r, x, y } = f); setField(c, L2 + 288, cell(), 2, fld(op, 6, 2)); }
  if (redraw === 1) fx.push(['jt-32358', '']);
  if (s16(s.w0()) > 0) sound(fx, s.w0());
  markFired(c, mark);
}

/**
 * Kind 8 with W0 <= 0, LAB_05E0 (CODE+0xbff8): with -18130 above 0, Random(100) < -18128 lights the top strip's eye (-18308 = 1). Then the
 * members in a random order (Random(party) redrawn until unvisited); the first one able to act (condition +417, counters +292 / +293 all 0)
 * whose Random(level x 10 + 110) is below its scouting skill (+319) is named in the "notices" window LAB_05DF, and the search ends.
 */
export function entityKind8(c: Ctx, fx: Effect[]): void {
  const { m, a4, rng } = c;
  if (s16(m.u16(a4 - 18130)) > 0 && s16(rng.random(100)) < s16(m.u16(a4 - 18128))) m.w16(a4 - 18308, 1);
  const np = s16(m.u16(a4 - 15306));
  const seen: number[] = Array(Math.max(0, np)).fill(0);
  for (let n = 0; n < np; n++) {
    let k: number;
    do { k = rng.random(np); } while (seen[k]);
    seen[k] = 1;
    const p = P(c, k);
    if (m.u8(p + 417) !== 0 || m.u8(p + 292) !== 0 || m.u8(p + 293) !== 0) continue;
    if ((rng.random((s16(m.u16(a4 - 18340)) * 10 + 110) & 0xffff) & 0xffff) < m.u8(p + 319)) { fx.push(['LAB_05DF', hex16(k)]); return; }
  }
}

/** LAB_060A(who, msg, resist, kind) (CODE+0xc75e): the hazard's condition (the chest trap's LAB_1BF8 with the hazard's presentation). */
function hazardCond(c: Ctx, who: number, msg: number, resist: number, kind: number, fx: Effect[]): void {
  const { m, a4, rng } = c;
  const p = P(c, who);
  if (s16(resist) !== 0 && rng.random(100) <= m.u8(p + 338 + s16(resist))) return;
  if (m.u8(p + 417) >= (kind & 0xffff)) return;
  m.w8(p + 417, kind);
  if (s16(kind) >= 3) { m.w16(p + 24, 0); m.w16(p + 28, 0); sound(fx, m.u8(p + 414) + 8); }
  fx.push(['jt-32676', hex16(msg)], ['LAB_0600', hex16(who)], ['LAB_0751', hex16(who)]);
  delay(c, fx, m.u16(a4 - 18604));
}

/** LAB_060E(who, count, sides) (CODE+0xc854): the hazard's damage; at 0 HP the member dies (LAB_060A(who, 0x1490, 0, 3)). */
function hazardDamage(c: Ctx, who: number, count: number, sides: number, fx: Effect[]): void {
  const { m, a4 } = c;
  const p = P(c, who);
  let dmg = s16(roll(c, count, sides, 0));
  if (dmg === 0 || m.u8(p + 417) >= 3) return;
  fx.push(['jt-32676', hex16(0x146f)], ['jt-32676', hex16(0x1470)]);
  if (dmg > s16(m.u16(p + 24))) dmg = s16(m.u16(p + 24));
  m.w16(p + 24, m.u16(p + 24) - dmg);
  fx.push(['LAB_0600', hex16(who)], ['LAB_0751', hex16(who)]);
  if (s16(m.u16(p + 24)) > 0) { sound(fx, 2); delay(c, fx, m.u16(a4 - 18604)); }
  else { delay(c, fx, 2); hazardCond(c, who, 0x1490, 0, 3, fx); }
}

/** LAB_0614(who, msg, resist, counter, p16, p18, p20) (CODE+0xc97e): the hazard's status counter (LAB_1C02 with the resist lowered by 3 x p16). */
function hazardStatus(c: Ctx, who: number, msg: number, resist: number, counter: number, p16: number, p18: number, p20: number, fx: Effect[]): void {
  const { m, a4, rng } = c;
  const p = P(c, who);
  if (m.u8(p + 417) >= 2) return;
  let dur = roll(c, p16, p18, p20);
  if (s16(resist) !== 0 && rng.random(100) <= ((m.u8(p + 338 + s16(resist)) - s16(p16) * 3) & 0xffff)) return;
  const ci = s16(counter);
  if ((p20 & 0xffff) === 0xff) m.w8(p + 290 + ci, 0xff);
  else {
    if (((m.u8(p + 290 + ci) + dur) & 0xffff) > 250) dur = 250 - m.u8(p + 290 + ci);
    m.w8(p + 290 + ci, m.u8(p + 290 + ci) + (dur & 0xff));
  }
  if (ci === 5) m.w8(p + 420, p16 & 0xff);
  fx.push(['jt-32676', hex16(msg)], ['LAB_0600', hex16(who)], ['LAB_0751', hex16(who)]);
  delay(c, fx, m.u16(a4 - 18604));
}

/**
 * Kind 9, LAB_061D (CODE+0xcaf0): a pit / hazard. Type E 8-11 = 4 kills the party (LAB_078E(0x2710)). Otherwise: OP = a sound (14 and up
 * through the loaded sample, LAB_057F when not already loaded); W0 > 0 = the message box; the message window opens. E bit 12 with the
 * levitation counter -18118 above 0 makes everyone immune to the damage (message 0x808). Each member saves when Random(54) is not above
 * agility-like byte +304 minus E 4-7 (unsigned); a member who fails takes E 4-7 d E 0-3 damage (resisted with resist W1: Random(100) not above
 * byte +338+W1 minus 3 x E 4-7), then type 1..5 sets condition type (message 0x148d + type), types 6..15 raise status counter type-6 by
 * E 4-7 + E 4-7 d 10 (message 0x147c + type). Mark mode E 13-14.
 */
export function entityKind9(c: Ctx, fx: Effect[], io: EntityIO = {}): void {
  const { m, a4, rng } = c;
  const s = slot(c);
  const E = s.e();
  const type = fld(E, 8, 4);
  if (type === 4) { partyDeath(c, 0x2710, fx); return; }
  m.w16(a4 - 10920, 1);
  const op = s.op();
  if (op > 0) {
    if (op >= 14) { if (op !== s16(m.u16(a4 - 15098))) fx.push(['LAB_057F', hex16(op)]); sound(fx, 14); }
    else sound(fx, op);
  }
  if (s16(s.w0()) > 0) fx.push(['LAB_05B1', hex16(s.w0()) + '0000']);
  m.w32(a4 - 10904, io.window?.() ?? 0);
  const sides = fld(E, 0, 4), count = fld(E, 4, 4);
  let immune = fld(E, 15, 1);
  if (fld(E, 12, 1) !== 0 && s16(m.u16(a4 - 18118)) > 0) {
    immune = 1;
    fx.push(['jt-32676', hex16(0x808)], ['jt-32466', '']);
    sound(fx, 0);
    delay(c, fx, m.u16(a4 - 18604));
  }
  const res = s.w1();
  for (let i = 0; i < s16(m.u16(a4 - 15306)); i++) {
    const p = P(c, i);
    if (rng.random(0x36) <= ((m.u8(p + 304) - count) & 0xffff)) continue;
    if (immune === 0) {
      if (s16(res) === 0 || rng.random(100) > ((m.u8(p + 338 + s16(res)) - count * 3) & 0xffff)) hazardDamage(c, i, count, sides, fx);
    }
    if (type > 0) {
      if (type < 6) hazardCond(c, i, type + 0x148d, res, type, fx);
      else hazardStatus(c, i, type + 0x147c, res, type - 6, count, 10, count, fx);
    }
  }
  markFired(c, fld(s.e(), 13, 2));
}

/**
 * Kind 2, LAB_05BB (CODE+0xb99e; the dispatcher runs it only while -10896, the party-moved flag, is set): a spinner / pusher. W0 > 0 = a
 * row-18 line; W1 = the delay between moves. E 0-7 times: a random allowed direction (E bits 8-11; LAB_05B8: Random(4), then the next
 * allowed one); with E bit 12 the party turns step by step towards it (E bit 13 = clockwise, one turn less when OP is 0), then faces it; OP > 0
 * pushes it OP cells that way (E bit 14: Random(OP) + 1), off the map = the party dies (LAB_078E(0x7e6)), else the scan restarts on the new
 * cell (-10918 = 0, cursor = the region's first slot).
 */
export function entityKind2(c: Ctx, fx: Effect[]): void {
  const { m, a4, rng } = c;
  const s = slot(c);
  if (s16(s.w0()) > 0) { fx.push(['LAB_078D', hex16(s.w0())]); delay(c, fx, m.u16(a4 - 18604)); }
  const dly = s.w1();
  const E = s.e();
  const allow = [0, 1, 2, 3].map((k) => fld(E, k + 8, 1));
  const n = fld(E, 0, 8), op = s.op(), turn = fld(E, 12, 1), sign = fld(E, 13, 1) === 1 ? 1 : -1, rnd = fld(E, 14, 1);
  for (let i = 0; i < n; i++) {
    let d = rng.random(4);
    while (allow[d] === 0) d = (d + 1) % 4;
    if (turn === 1 && d !== s16(m.u16(a4 - 18328))) {
      const face = s16(m.u16(a4 - 18328));
      let t = sign === 1 ? (d - face + 4) % 4 : (face - d + 4) % 4;
      if (op === 0) t--;
      for (let j = 0; j < t; j++) {
        delay(c, fx, dly);
        m.w16(a4 - 18328, (s16(m.u16(a4 - 18328)) + sign + 4) % 4);
        fx.push(['jt-32358', '']);
      }
    }
    delay(c, fx, dly);
    m.w16(a4 - 18328, d);
    if (op > 0) {
      for (const [to, from] of [[-18324, -18338], [-18322, -18336], [-18320, -18334], [-18318, -18332], [-18316, -18330], [-18314, -18328]]) m.w16(a4 + to, m.u16(a4 + from));
      stepParty(c, m.u16(a4 - 18328), rnd === 1 ? rng.random(op) + 1 : op);
      const f = resolveRegion(c, m.u16(a4 - 18330), m.u16(a4 - 18338), m.u16(a4 - 18336));
      if (!f) { partyDeath(c, 0x7e6, fx); return; }
      m.w16(a4 - 18334, f.x); m.w16(a4 - 18332, f.y); m.w16(a4 - 18330, f.r);
      m.w16(a4 - 18148, m.u8(s.B + 1728 + f.r));
      m.w16(a4 - 10918, 0);
    }
    fx.push(['jt-32358', '']);
  }
  delay(c, fx, dly);
}

/** LAB_0632(X, Y, dir, closed, force) (CODE+0xcfc2): the gate's bars, feature 7 with orientation `dir` in the cell at (X, Y), put (closed) when the cell has no feature, taken away when it has the bars; `force` 1 skips the test. */
export function gateBars(c: Ctx, X: number, Y: number, dir: number, closed: number, force: number, io: EntityIO): void {
  const { m, a4 } = c;
  const f = resolveRegion(c, io.junk?.() ?? s16(m.u16(a4 - 18330)), X, Y);
  if (!f) return;
  const L2 = m.u32(a4 - 18462);
  const cell = ((f.r << 6) + (f.y << 3) + f.x) & 0xffff;
  if (closed === 0) {
    if (force === 1 || getField(c, L2 + 504, cell, 4) === 7) { setField(c, L2 + 504, cell, 4, 0); setField(c, L2 + 888, cell, 2, 0); }
  } else if (force === 1 || getField(c, L2 + 504, cell, 4) === 0) { setField(c, L2 + 504, cell, 4, 7); setField(c, L2 + 888, cell, 2, dir); }
}

/**
 * Kind 21, LAB_0643 (CODE+0xd294): a gate. The edge of cell (E x 0-2, y 3-5, region 6-9) on side W1 high byte (0 N, 1 E, 2 S, 3 W) becomes
 * 1 (open doorway) or, with E bit 11, 2 (wall); with E bit 10 the bars (feature 7) are put on or taken off both cells beside that edge
 * (LAB_0632). E bit 12 = it is shown: the animations LAB_0638 / LAB_063F (by the side relative to the facing, W0 = their picture, OP = their
 * sound), else a sound (4, or the bars' 3). A non-zero trigger flag index marks it fired in both tables.
 */
export function entityKind21(c: Ctx, fx: Effect[], io: EntityIO = {}): void {
  const { m, a4 } = c;
  const s = slot(c);
  const E = s.e();
  const w0 = s16(s.w0()), w1 = s16(s.w1());
  const a = Math.trunc(w0 / 256), b = w0 % 256;
  const side = Math.trunc(w1 / 256), fface = w1 % 256;
  let rel = (s16(m.u16(a4 - 18328)) - side + 4) % 4;
  if (rel === 3) rel = -1;
  const snd = s.op();
  let x = fld(E, 0, 3), y = fld(E, 3, 3), r = fld(E, 6, 4);
  const anim = fld(E, 10, 1), closed = fld(E, 11, 1), show = fld(E, 12, 1);
  const L2 = m.u32(a4 - 18462);
  const ax = (m.u8(L2 + 480 + r) + x) & 0xffff, ay = (m.u8(L2 + 492 + r) + y) & 0xffff;
  const val = closed === 0 ? 1 : 2;
  const cell = () => ((r << 6) + (y << 3) + x) & 0xffff;
  const facing = () => s16(m.u16(a4 - 18328));
  if (show !== 0 && anim === 1 && rel === 0 && closed === 1) {
    if (facing() === fface) fx.push(['LAB_0638', '0000' + hex16(a) + hex16(b) + hex16(snd)]);
    else fx.push(['LAB_063F', '0007' + hex16(snd)]);
  }
  switch (side) {
    case 0:
      setField(c, L2 + 96, cell(), 2, val);
      if (anim === 1) { gateBars(c, ax, ay, 0, closed, 0, io); gateBars(c, ax, ay + 1, 2, closed, 0, io); }
      break;
    case 1:
      setField(c, L2 + 288, cell(), 2, val);
      if (anim === 1) { gateBars(c, ax, ay, 1, closed, 0, io); gateBars(c, ax + 1, ay, 3, closed, 0, io); }
      break;
    case 2: {
      if (anim === 1) { gateBars(c, ax, ay, 2, closed, 0, io); gateBars(c, ax, ay - 1, 0, closed, 0, io); }
      const f = resolveRegion(c, r, ax, ay - 1);
      if (f) { ({ r, x, y } = f); setField(c, L2 + 96, cell(), 2, val); }
      break;
    }
    case 3: {
      if (anim === 1) { gateBars(c, ax, ay, 3, closed, 0, io); gateBars(c, ax - 1, ay, 1, closed, 0, io); }
      const f = resolveRegion(c, r, ax - 1, ay);
      if (f) { ({ r, x, y } = f); setField(c, L2 + 288, cell(), 2, val); }
      break;
    }
  }
  const pair = (p: number, q: number) => { fx.push(['jt-32364', ''], ['LAB_063F', hex16(p) + hex16(snd)], ['jt-32418', ''], ['LAB_063F', hex16(q) + hex16(snd)]); };
  if (show !== 0) {
    if (anim === 1) {
      if (rel === 0 && closed === 0) {
        if (facing() === fface) fx.push(['LAB_0638', '0001' + hex16(a) + hex16(b) + hex16(snd)]);
        else fx.push(['LAB_063F', '0007' + hex16(snd)]);
      } else if ((rel === 1 && closed === 0) || (rel === -1 && closed === 1)) pair(1, 6);
      else if ((rel === 1 && closed === 1) || (rel === -1 && closed === 0)) pair(6, 1);
      else if (rel === 2) fx.push(['LAB_063F', '0007' + hex16(snd)]);
    } else {
      fx.push(['jt-32358', '']);
      if (snd > 0) sound(fx, snd);
    }
  } else {
    if (anim === 1) fx.push(['LAB_063F', '0007' + hex16(3)]);
    else sound(fx, 4);
    delay(c, fx, 2);
  }
  if (m.u8(s.B + 1440 + s.i) > 0) markFired(c, 2);
}

/** LAB_0696(v, lo, hi) (CODE+0xe2ea): clamp, signed words. */
const clamp = (v: number, lo: number, hi: number): number => (s16(v) < s16(lo) ? s16(lo) : s16(v) > s16(hi) ? s16(hi) : s16(v));

/** The fountain gate of kind 25, LAB_069B (CODE+0xe3ac): OP = the side the party must face (written to -18312); W0 > 0 = the message box. Returns whether the drink prompt opens. */
export function fountainEnter(c: Ctx, fx: Effect[]): boolean {
  const { m, a4 } = c;
  const s = slot(c);
  const dir = s.op();
  m.w16(a4 - 18312, dir);
  if (dir !== m.u16(a4 - 18328)) return false;
  if (s16(s.w0()) > 0) fx.push(['LAB_05B1', hex16(s.w0()) + '0000']);
  return true;
}

/**
 * One drink of kind 25 (the body of LAB_069B's pick loop): member `who` (the result of the pick LAB_0768(0x7ff, 1), logged by the caller).
 * A living member (condition < 3) rolls W1/16 d W1%16 + W1/16 once, then each set bit k of E applies: 0 stamina +roll, 1 each of the six
 * spell-point pools +roll (rolled again per pool), 2 HP +roll, 3 poison cured (+420, +295), 4 counter +293 cleared, 5 condition 2 -> 0,
 * 6 counters 1, 2, 4, 8, 9 cleared, 8 stamina -roll (at 0: counter +292 += Random(6) + 6), 9 the pools -roll, 10 HP -roll (at 0: dead),
 * 11 poison (level W1/16, counter +295 raised to roll), 12 / 14 counters +293 / +292 raised to roll, 13 condition raised to 2. The result line
 * is message 0x800 + 1 (any of bits 0-6) + 2 (any of bits 8-14).
 */
export function fountainDrink(c: Ctx, who: number, fx: Effect[]): void {
  const { m, rng } = c;
  const s = slot(c);
  const w1 = s16(s.w1());
  const hi = Math.trunc(w1 / 16), lo = w1 % 16;
  const p = P(c, who);
  let good = 0, bad = 0;
  if (m.u8(p + 417) < 3) {
    const r = roll(c, hi, lo, hi);
    const E = s.e();
    for (let k = 0; k < 16; k++) {
      if (fld(E, k, 1) !== 1) continue;
      if (k < 7) good = 1;
      if (k > 7 && k < 15) bad = 2;
      switch (k) {
        case 0: m.w16(p + 28, clamp(m.u16(p + 28) + r, 0, m.u16(p + 30))); break;
        case 1: for (let j = 0; j < 6; j++) { const mx = m.u16(p + 42 + 4 * j); m.w16(p + 40 + 4 * j, clamp(m.u16(p + 40 + 4 * j) + roll(c, hi, lo, hi), 0, mx)); } break;
        case 2: m.w16(p + 24, clamp(m.u16(p + 24) + r, 0, m.u16(p + 26))); break;
        case 3: m.w8(p + 420, 0); m.w8(p + 295, 0); break;
        case 4: m.w8(p + 293, 0); break;
        case 5: if (m.u8(p + 417) === 2) m.w8(p + 417, 0); break;
        case 6: for (const j of [1, 2, 4, 8, 9]) m.w8(p + 290 + j, 0); break;
        case 8:
          m.w16(p + 28, clamp(m.u16(p + 28) - r, 0, m.u16(p + 30)));
          if (s16(m.u16(p + 28)) <= 0) { const d = rng.random(6) + 6; m.w8(p + 292, m.u8(p + 292) + d); }
          break;
        case 9: for (let j = 0; j < 6; j++) { const mx = m.u16(p + 42 + 4 * j); m.w16(p + 40 + 4 * j, clamp(m.u16(p + 40 + 4 * j) - roll(c, hi, lo, hi), 0, mx)); } break;
        case 10:
          m.w16(p + 24, clamp(m.u16(p + 24) - r, 0, m.u16(p + 26)));
          if (s16(m.u16(p + 24)) <= 0) { m.w8(p + 417, 3); m.w16(p + 24, 0); m.w16(p + 28, 0); sound(fx, m.u8(p + 414) + 8); }
          break;
        case 11:
          if (m.u8(p + 420) < (hi & 0xffff)) m.w8(p + 420, hi);
          if (m.u8(p + 295) < (r & 0xffff)) m.w8(p + 295, r);
          break;
        case 12: if (m.u8(p + 293) < (r & 0xffff)) m.w8(p + 293, r); break;
        case 13: if (m.u8(p + 417) < 2) m.w8(p + 417, 2); break;
        case 14: if (m.u8(p + 292) < (r & 0xffff)) m.w8(p + 292, r); break;
      }
    }
  }
  fx.push(['LAB_0751', hex16(who)], ['LAB_069A', hex16(0x800 + good + bad)]);
}

/** Kind 25, LAB_069B, whole: the gate, then drinks until the pick returns -1, then a flush. */
export function entityKind25(c: Ctx, fx: Effect[], io: EntityIO): void {
  if (!fountainEnter(c, fx)) return;
  for (;;) {
    fx.push(['LAB_0768', '07ff0001']);
    const who = io.pick?.() ?? -1;
    if (s16(who) === -1) { fx.push(['jt-32466', '']); return; }
    fountainDrink(c, who, fx);
  }
}

/**
 * LAB_1D52 (CODE+0x4f67c): what a kind-3 treasure spot does once its treasure is taken (state 0x15 -> LAB_1B3A -> LAB_1DA4 -> LAB_1D76,
 * after the chest step and before the roll): W1 > 0 = a message (LAB_1B83); flag E 0-7 is cleared (E bit 11: in the persistent table too);
 * mark mode E 9-10 sets the spot's own trigger bit (without markFired's zero test).
 */
export function treasureSpotTaken(c: Ctx, fx: Effect[]): void {
  const { m } = c;
  const s = slot(c);
  const E = s.e();
  if (s16(s.w1()) > 0) fx.push(['LAB_1B83', hex16(s.w1()) + '0000']);
  const f = fld(E, 0, 8);
  setBit(c, trans(c), f, 0);
  if (fld(E, 11, 1) === 1) setBit(c, pers(c), f, 0);
  const mode = fld(E, 9, 2);
  // the cursor is read again (a flag write above can land on it: level 12's table runs into -18148)
  const trig = () => m.u8(m.u32(c.a4 - 18458) + 1440 + s16(m.u16(c.a4 - 18148)));
  if (mode > 0) {
    setBit(c, trans(c), trig(), 1);
    if (mode > 1) setBit(c, pers(c), trig(), 1);
  }
}

/**
 * Wizardry 6 (Amiga) equipment, game-rules section 14 (pass 9). Ported from Bane's EQUIP command LAB_15F5 (CODE+0x3b966,
 * jump table -32250(A4), `equip(win*, win*, member)`) and everything it runs: the derived-stat routine LAB_15BC
 * (CODE+0x3af7e: resistances LAB_15A7 / LAB_15A3, attacks per round LAB_15AF, bare-hand blocks, base armour), the
 * candidate list LAB_158C (CODE+0x3a85a), the inventory reorder LAB_1583 (CODE+0x3a674) and the use-a-charge routine
 * LAB_1313 (CODE+0x32af4) with LAB_1305 / LAB_12FF. Diffed against the game running the whole command under Unicorn
 * (oracle/equip.py -> oracle/equip-vectors.json, __tests__/equip.test.ts): footprint, writes, logged reader / question /
 * item-record calls and the generator state.
 *
 * Party record fields (offsets from the 432-byte record): inventory rows +64+8s (word id, +4 kind, +5 subkind, +6 charges,
 * +7 flags: bit 0 equipped, bit 2 may go in the off hand, bit 3 two-handed), +428 rows carried (the list holds 10);
 * +272..+279 the eight equipped rows (0xff none; 0 main hand, 1 off hand / ammunition, 2 a whole-body bonus, 3..7 body
 * parts); hand blocks +240 / +256 (word base, count, sides, eight proc percents, +12, +13, +14 to-hit (signed, lower is
 * better), +15 flags); +338..+351 resistances; +352 base armour, +353 armour from the hands (shield), +354 the whole-body
 * bonus, +355..+359 the five body parts (combat copies +352..+359 into the party's pseudo record +190..+197 and adds
 * +353 / +354 to the others, round.ts); +418 / +419 the largest item regeneration / drain; +425 / +426 attacks per round
 * per hand, +427 initiative.
 *
 * The screen (lists, cursor, the sheet) is presentation: the port takes the reader's commands and the yes / no answers
 * through {@link EquipIO} and returns nothing to draw.
 */
import type { Mem } from './combat.ts';
import type { W6Rng } from './rules.ts';
import { caseOperands, switchTargets } from './chargen.ts';

const s8 = (v: number) => ((v & 0xff) ^ 0x80) - 0x80;
const s16 = (v: number) => ((v & 0xffff) ^ 0x8000) - 0x8000;
const tdiv = (a: number, b: number) => Math.trunc(a / b);

export interface EquipCtx { m: Mem; rng: W6Rng; a4: number }

/** the class tables LAB_15BC reads, per class 0..13 (read from the user's Bane by {@link readEquipTables}) */
export interface EquipTables {
  /** 14 resistance letters, `(letter - 'A') * 4` */
  letters: string[];
  /** 14 per-level digits, `(digit - '0') * min(level - 1, 16)` */
  digits: string[];
  /** LAB_15AF arguments [cap, a, b, c, d]: attacks per round = attribute/6 + (level + a - b)/a - 1, clamped 1..cap */
  swing: number[][];
}

export interface EquipIO {
  /** ReadSection(1, id): the 74-byte item record */
  item(id: number): ArrayLike<number>;
  /** the region / key reader on category `k`'s list (`count` lines, cursor `cursor`, -1 none): a command, or a picked line */
  read(k: number, count: number, cursor: number, list: number[]): { cmd: number; mouse: boolean };
  /** "invoke the power of the item in category k?" (1 = yes) */
  ask(k: number): number;
}

/** the equip screen's categories (the eight equipped rows) */
export const EQUIP_CATEGORIES = ['main hand', 'off hand', 'body bonus', 'part 3', 'part 4', 'part 5', 'part 6', 'part 7'] as const;

const REC = -17922, RS = 432;

class Rec {
  readonly P: number;
  readonly c: EquipCtx;
  constructor(c: EquipCtx, ch: number) { this.c = c; this.P = c.a4 + REC + ch * RS; }
  u8(o: number) { return this.c.m.u8(this.P + o); }
  u16(o: number) { return this.c.m.u16(this.P + o); }
  w8(o: number, v: number) { this.c.m.w8(this.P + o, v); }
  w16(o: number, v: number) { this.c.m.w16(this.P + o, v); }
  row(s: number) { return 64 + 8 * s; }
  get cls() { return this.u8(415); }
}

/** LAB_15A3: resistance k += d, clamped 0..125 */
function bump(r: Rec, k: number, d: number): void {
  let v = s16(r.u8(338 + k) + d);
  v = v < 0 ? 0 : v > 125 ? 125 : v;
  r.w8(338 + k, v);
}

/** LAB_15A7: resistances from the class's letter and per-level digit strings */
function classResists(r: Rec, L: string, D: string): void {
  for (let k = 0; k < 14; k++) {
    r.w8(338 + k, 0);
    const lv = r.u16(36), b = r.u8(431);
    const lim = lv >= b ? (s16(lv) > 16 ? 16 : s16(lv - 1)) : (b > 16 ? 16 : b - 1);
    bump(r, k, s16((s8(L.charCodeAt(k)) - 0x41) * 4 + s16((s8(D.charCodeAt(k)) - 0x30) * lim)));
  }
}

/** LAB_15AF: attacks per round per hand (+425 from DEX, +426 from SPD) and initiative +427 */
function swings(r: Rec, cap: number, a: number, b: number, c: number, d: number): void {
  const lv0 = r.u16(36), b431 = r.u8(431);
  const lv = lv0 < b431 ? (b431 > 20 ? 20 : b431) : (s16(lv0) > 20 ? 20 : s16(lv0));
  const one = (off: number, attr: number, x: number, y: number) => {
    r.w8(off, Math.floor(r.u8(attr) / 6) + tdiv(s16(lv + x - y), x) - 1);
    if (r.u8(off) < 1) r.w8(off, 1);
    r.w8(off, r.u8(off) > (cap & 0xffff) ? cap : r.u8(off));
  };
  one(425, 304, a, b);
  one(426, 305, c, d);
  r.w8(427, r.u8(305) + lv);
}

/** LAB_15AF by itself, for the level-up (LAB_16C0) */
export function attacksPerRound(c: EquipCtx, ch: number, cap: number, a: number, b: number, x: number, y: number): void { swings(new Rec(c, ch), cap, a, b, x, y); }

/** the bare-hand block reset shared by LAB_15BC (both hands) and LAB_12FF (one hand) */
function clearHand(r: Rec, h: number): void {
  const o = 240 + 16 * h;
  r.w8(o + 13, 0); r.w8(o + 12, 0);
  for (let j = 0; j < 8; j++) r.w8(o + 4 + j, 0);
  r.w8(o + 14, 0); r.w8(o + 2, 2); r.w8(o + 3, 2); r.w16(o, 0); r.w8(o + 15, 0x20);
}
/** bare hands: HANDS & FEET (skill 9) sets the sides, skill 29 the +10 byte; classes 12 and 13 always */
function bareHand(r: Rec, h: number): void {
  const o = 240 + 16 * h;
  const hf = Math.floor(r.u8(317) / 5), sk = Math.floor(r.u8(337) / 5);
  if (r.cls === 13 || r.cls === 12) {
    r.w8(o + 3, tdiv(hf, 3) + 2); r.w8(o + 15, r.u8(o + 15) | 0x40); r.w8(o + 10, sk + 5);
  } else {
    if (hf > 0) { r.w8(o + 3, tdiv(hf, 4) + 1); r.w8(o + 15, r.u8(o + 15) | 0x40); }
    if (sk > 0) r.w8(o + 10, sk);
  }
}

/** LAB_15BC: every stat the equipment builds on, from class, race, level and attributes */
export function deriveStats(c: EquipCtx, ch: number, t: EquipTables): void {
  const r = new Rec(c, ch);
  if (r.cls < 14) classResists(r, t.letters[r.cls], t.digits[r.cls]);
  const v5 = Math.floor(r.u8(303) / 5) * 5;
  switch (r.u8(413)) {           // the race cases (as creation's LAB_11D8)
    case 0: bump(r, 11, 20); break;
    case 1: bump(r, 9, 20); break;
    case 2: case 4: bump(r, 6, v5); bump(r, 12, Math.floor(r.u8(303) / 5) * 5); break;
    case 3: bump(r, 12, v5); break;
    case 5: for (const k of [12, 4, 7, 10, 11]) bump(r, k, 25); break;
    case 6: case 7: bump(r, 10, 25); bump(r, 8, 10); bump(r, 3, -20); break;
    case 8: bump(r, 7, 15); bump(r, 4, 20); bump(r, 3, 20); break;
    case 9: bump(r, 3, 20); break;
    case 10: bump(r, 12, 25); bump(r, 3, 15); break;
    default: break;
  }
  if (r.u8(303) > 15) { bump(r, 6, 5); bump(r, 11, 5); }
  if (r.u8(301) > 15) bump(r, 9, 5);
  if (r.u8(305) > 15) { bump(r, 7, 5); bump(r, 4, 5); }
  if (r.cls < 14) { const [cap, a, b, cc, d] = t.swing[r.cls]; swings(r, cap, a, b, cc, d); }
  clearHand(r, 0); clearHand(r, 1);
  bareHand(r, 0);
  if (r.u8(300) > 15) r.w16(240, r.u16(240) + 1);
  if (r.u8(300) > 17) r.w16(240, r.u16(240) + 1);
  if (r.u8(304) > 15) r.w8(254, r.u8(254) - 5);
  if (r.u8(304) > 17) { r.w8(254, r.u8(254) - 5); r.w8(270, r.u8(270) - 5); }
  r.w8(352, 10);
  if (r.u8(305) > 15) r.w8(352, r.u8(352) - 1);
  if (r.u8(305) > 17) r.w8(352, r.u8(352) - 1);
  if (r.u8(413) === 5) r.w8(352, r.u8(352) - 2);
  if (r.cls === 13 || r.cls === 12) {
    const lv = s16(r.u16(36));
    const x = (lv > 20 ? 20 : tdiv(lv, 2)) + Math.floor(r.u8(324) / 10);
    r.w8(352, r.u8(352) - (x & 0xff));
  }
  r.w8(353, 0); r.w8(354, 0);
  for (let k = 3; k < 8; k++) r.w8(352 + k, r.u8(352));
}

/**
 * LAB_158C: the rows category `k` may take. Writes the list into `F` (the caller's frame: F[0..9] the list, F[10..15]
 * the caller's locals count, cursor, choice, command, scratch and k, which a list longer than 10 overwrites as in the game).
 */
function candidates(r: Rec, k: number, F: Int16Array, item: (id: number) => ArrayLike<number>): number {
  for (let j = 0; j < 10; j++) F[j] = -1;
  let n = 0;
  for (let s = 0; s < r.u8(428); s++) {
    let cat = -1;
    const t = r.u8(r.row(s) + 4), fl = () => r.u8(r.row(s) + 7);
    switch (t) {
      case 0: case 1: case 2: case 3: case 12: case 16:
        if (k === 0) cat = 0; else if (k === 1 && (fl() & 4)) cat = 1; break;
      case 4: case 11: cat = 1; break;
      case 5: cat = 2; break; case 6: cat = 3; break; case 7: cat = 4; break; case 8: cat = 5; break;
      case 9: cat = 6; break; case 10: cat = 7; break;
      case 13: case 14: case 15: if (fl() & 4) cat = 1; break;
      default: break;
    }
    if (k === 1) {
      const e = r.u8(272);
      if (e !== 0xff) {
        if (r.u8(r.row(e) + 4) === 3) {
          const es = () => r.u8(r.row(e) + 5), cs = () => r.u8(r.row(s) + 5);
          let ok = true;
          if (es() === 0x0b && cs() !== 0x16) ok = false;
          else if (es() === 0x0d && cs() !== 0x17) ok = false;
          else if (es() === 0x0c && cs() !== 0x53) ok = false;
          if (!ok) cat = -1;
          else if (r.u8(r.row(s) + 4) !== 4) cat = -1;
        } else if (r.u8(r.row(s) + 4) === 4) cat = -1;
      } else if (r.u8(r.row(s) + 4) === 4) cat = -1;
    }
    for (let q = 0; q < 8; q++) if (r.u8(272 + q) === s) cat = -1;
    if (cat !== k) continue;
    const it = item(r.u16(r.row(s)));
    const bit = (o: number, i: number) => (it[o + (i >> 3)] >> (i & 7)) & 1;
    if (bit(54, r.cls) === 1 && bit(56, r.u8(413)) === 1 && bit(58, r.u8(414)) === 1) {
      if (n >= 16) throw new Error('equip: candidate list overruns the frame (the game would crash)');
      F[n++] = s;
    }
  }
  return n;
}

/** LAB_1583: move the equipped rows to the front of the inventory, in category order */
function reorder(r: Rec): void {
  let front = 0;
  for (let t = 0; t < 8; t++) {
    const d4 = r.u8(272 + t);
    if (d4 === 0xff) continue;
    const tmp = Array.from({ length: 8 }, (_, b) => r.u8(r.row(d4) + b));
    let i = d4;
    while (s16(i) > s16(front)) {
      for (let b = 0; b < 8; b++) r.w8(r.row(i) + b, r.u8(r.row(i - 1) + b));
      for (let q = t + 1; q < 8; q++) if (r.u8(272 + q) === i - 1) r.w8(272 + q, i);
      i--;
    }
    for (let b = 0; b < 8; b++) r.w8(r.row(front) + b, tmp[b]);
    r.w8(272 + t, front);
    front++;
  }
}

/** LAB_12FF: hand h back to bare fists */
function resetHand(r: Rec, h: number): void { clearHand(r, h); bareHand(r, h); }

/** LAB_1305: drop row `slot` (unequip it, clear it, close the gap) */
export function dropRow(c: EquipCtx, ch: number, slot: number): void {
  const r = new Rec(c, ch);
  for (let t = 0; t < 8; t++) {
    if (r.u8(272 + t) !== slot) continue;
    if (t < 2) resetHand(r, t); else if (t === 2) r.w8(354, 0); else r.w8(352 + t, r.u8(352));
    r.w8(272 + t, 0xff);
  }
  r.w16(r.row(slot), 0);
  r.w8(428, r.u8(428) - 1);
  for (let s = slot; s < r.u8(428); s++) {
    for (let b = 0; b < 8; b++) r.w8(r.row(s) + b, r.u8(r.row(s + 1) + b));
    for (let t = 0; t < 8; t++) if (r.u8(272 + t) === s + 1) r.w8(272 + t, s);
  }
}

/** LAB_1313: use one charge of row `slot`; the last one drops the row */
export function useCharge(c: EquipCtx, ch: number, slot: number): void {
  const r = new Rec(c, ch);
  const q = r.row(slot) + 6;
  if (r.u8(q) === 0) return;
  r.w8(q, r.u8(q) - 1);
  if (r.u8(q) === 0) dropRow(c, ch, slot);
}

/** an item power invoked from the equip screen (item byte +68); returns nothing, the charge is used by the caller */
function invoke(c: EquipCtx, r: Rec, p: number): void {
  if (p < 9) { const a = 300 + p - 1; if (r.u8(a) < 20) r.w8(a, r.u8(a) + 1); return; }
  switch (p - 9) {
    case 0: if (r.u8(425) < 4) r.w8(425, 4); break;
    case 1: if (r.u8(426) < 4) r.w8(426, 4); break;
    case 2:
      r.w8(417, 0);
      for (let j = 0; j < 10; j++) r.w8(290 + j, 0);
      r.w16(24, r.u16(26)); r.w16(28, r.u16(30));
      break;
    case 3: {
      const age = c.m.u32(r.P + 8) | 0;
      if (tdiv(age, 365) > 18) c.m.w32(r.P + 8, age - 365);
      if (r.u8(303) < 18) r.w8(303, r.u8(303) + 1);
      break;
    }
    case 4: {
      const g = c.rng.random(5) + 2;
      r.w16(26, r.u16(26) + g); r.w16(24, r.u16(24) + g);
      break;
    }
    default: break;
  }
}

/** LAB_15F5's start (CODE+0x3b966..0x3ba2c): every row unequipped, the drain / regeneration bytes and the resistances cleared */
export function equipClear(c: EquipCtx, ch: number): void {
  const r = new Rec(c, ch);
  for (let q = 0; q < 8; q++) r.w8(272 + q, 0xff);
  for (let s = 0; s < r.u8(428); s++) r.w8(r.row(s) + 7, r.u8(r.row(s) + 7) & 0xfe);
  r.w8(418, 0); r.w8(419, 0);
  for (let k = 0; k < 14; k++) r.w8(338 + k, 0);
}

/**
 * LAB_158C as the equip screen calls it: the rows category `k` may take. `F` is the command's frame (16 words; F[0..9] the list).
 */
export function equipCandidates(c: EquipCtx, ch: number, k: number, F: Int16Array, item: (id: number) => ArrayLike<number>): number {
  return candidates(new Rec(c, ch), k, F, item);
}

/**
 * Put row `s` into category `k` (CODE+0x3bec6..0x3c260): the hand block or armour byte, resistances, regeneration / drain. Returns the item's power byte
 * (+68) and whether the item takes both hands (the off hand is then not asked). The caller runs LAB_1583 ({@link equipReorder}) next.
 */
export function equipRow(c: EquipCtx, ch: number, k: number, s: number, item: (id: number) => ArrayLike<number>): { power: number; twoHanded: boolean } {
  const r = new Rec(c, ch);
  r.w8(272 + k, s);
  r.w8(r.row(s) + 7, r.u8(r.row(s) + 7) | 1);
  const it = item(r.u16(r.row(s)));
  if (k === 0 || k === 1) {
    const o = 240 + 16 * k;
    r.w8(353, r.u8(353) - it[70]);
    r.w8(o + 13, it[64]);
    for (let j = 0; j < 8; j++) r.w8(o + 4 + j, it[46 + j]);
    const sk = Math.floor(r.u8(337) / 5);
    if (r.cls === 12 || r.cls === 13) r.w8(o + 10, r.u8(o + 10) + sk + 5);
    else if (sk > 0) r.w8(o + 10, r.u8(o + 10) + (sk & 0xff));
    r.w8(o + 12, it[65]);
    if (it[60] === 4) r.w8(o + 14, -(s8(it[71]) * 5));
    else r.w8(o + 14, r.u8(o + 14) - s8(it[71]) * 5);
    for (let j = 0; j < 4; j++) r.w8(o + j, it[24 + j]);
    r.w8(o + 15, it[72]);
  } else r.w8(352 + k, r.u8(352 + k) - it[70]);
  for (let j = 1; j < 14; j++) bump(r, j, it[32 + j]);
  r.w8(418, Math.max(r.u8(418), it[66]));
  r.w8(419, Math.max(r.u8(419), it[67]));
  return { power: it[68], twoHanded: k === 0 && (r.u8(r.row(s) + 7) & 8) !== 0 };
}

/** LAB_1583 */
export function equipReorder(c: EquipCtx, ch: number): void { reorder(new Rec(c, ch)); }

/** the power question answered yes: the effect, then one charge of the equipped row of category `k` (LAB_1313) */
export function equipPower(c: EquipCtx, ch: number, k: number, power: number): void {
  const r = new Rec(c, ch);
  invoke(c, r, power);
  useCharge(c, ch, r.u8(272 + k));
}

/**
 * LAB_15F5: the EQUIP command for party member `ch`. Unequips everything, rebuilds the derived stats (LAB_15BC), then for
 * each of the eight categories offers the rows it may take (LAB_158C) and applies the one picked; finally offers to invoke
 * the power of each equipped item that has one.
 */
export function equipFlow(c: EquipCtx, ch: number, t: EquipTables, io: EquipIO): void {
  const W = new Int16Array(8);
  const F = new Int16Array(16);            // the frame words -32(A5)..-2(A5)
  const K = 15, CNT = 10, CUR = 11, CHO = 12, CMD = 13;
  equipClear(c, ch);
  deriveStats(c, ch, t);
  for (F[K] = 0; F[K] < 8; F[K]++) {
    F[CNT] = equipCandidates(c, ch, F[K], F, io.item);
    if (F[CNT] <= 0) continue;
    F[CUR] = -1;
    do {
      const x = io.read(F[K], F[CNT], F[CUR], Array.from(F.subarray(0, 10)));
      F[CMD] = x.cmd;
      if (x.mouse) { F[CUR] = F[CMD] < F[CNT] ? F[CMD] : -1; F[CMD] = 5; }
      else if (F[CMD] === 2) {
        if (F[CUR] === -1) F[CUR] = 0; else if (F[CUR] - 1 >= 0) F[CUR]--; else F[CUR] = -1;
      } else if (F[CMD] === 4) {
        if (F[CUR] === -1) F[CUR] = 0; else if (F[CUR] + 1 < F[CNT]) F[CUR]++; else F[CUR] = -1;
      }
    } while (F[CMD] !== 5);
    if (F[CUR] === -1) continue;
    F[CHO] = F[F[CUR]];
    const k = F[K];
    const a = equipRow(c, ch, k, F[CHO], io.item);
    W[k] = a.power;
    if (a.twoHanded) F[K]++;
    equipReorder(c, ch);
  }
  for (let k = 0; k < 8; k++) {
    if (W[k] <= 0) continue;
    if (io.ask(k) !== 1) continue;
    equipPower(c, ch, k, W[k]);
  }
}

/** a reader script: answers category k's list with the row `pick(k, list)` returns (-1 = nothing) as one mouse pick */
export function pickBy(pick: (k: number, rows: number[]) => number, item: (id: number) => ArrayLike<number>, ask: (k: number) => number = () => 0): EquipIO {
  return {
    item,
    read: (k, count, _cur, list) => { const row = pick(k, list.slice(0, count)); const i = list.slice(0, count).indexOf(row); return { cmd: i < 0 ? count : i, mouse: true }; },
    ask,
  };
}

// --- tables from the user's Bane -------------------------------------------------------------------------------------
/** switch sites (CODE offsets): the resistance strings (PEA digits, PEA letters) and LAB_15AF's arguments */
export const EQUIP_SWITCHES = { resist: 0x3b09e, swing: 0x3b3a6 } as const;

export function readEquipTables(code: Uint8Array): EquipTables {
  const str = (o: number) => String.fromCharCode(...code.subarray(o, o + 14));
  const rs = switchTargets(code, EQUIP_SWITCHES.resist).map(t => caseOperands(code, t).peas);
  return {
    letters: rs.map(p => str(p[1])),
    digits: rs.map(p => str(p[0])),
    swing: switchTargets(code, EQUIP_SWITCHES.swing).map(t => caseOperands(code, t).imms.slice(0, 5).reverse()),
  };
}

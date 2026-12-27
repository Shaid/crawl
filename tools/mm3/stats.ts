/**
 * The three field routines of the event scripts: test OV4+0xDBBA, take / give OV4+0xCB20 and set OV4+0xD83E. All three
 * take a field number (0..0x63); the number picks a member field or a party word. What they call is the host's, named as
 * in the harness (`rules_oracle/rules8.py`).
 */
import { g, type Mem } from './rules-mem';
import { CHAR0, CHAR_SIZE } from './rules.ts';
import { schoolOf, spellOfSchool } from './spellbook.ts';

export interface FieldHost { call(name: string, args: number[]): number }

const u16 = (v: number) => v & 0xffff;
const s16 = (v: number) => (v << 16) >> 16;
const u32 = (v: number) => v >>> 0;

export const PARTY = { count: -0x1672, records: -0xc78, size: 0x130 } as const;
export const memberBase = (who: number) => g(PARTY.records) + s16(who) * PARTY.size;

/** member bytes by field number (shared by set, take and give; the test reads the same bytes) */
export const BYTE: Record<number, number> = {
  0x03: 0x10, 0x04: 0x11, 0x05: 0x13, 0x06: 0x12, 0x0a: 0x22, 0x0b: 0x24, 0x0c: 0x26, 0x40: 0x23, 0x4d: 0x22,
};
/** 0x25..0x33 are pairs of bytes; give saturates them at 255 */
const PAIRS = [0x15, 0x17, 0x19, 0x1b, 0x1d, 0x1f, 0x21];
PAIRS.forEach((o, i) => { BYTE[0x25 + i] = o; });
[0x14, 0x16, 0x18, 0x1a, 0x1c, 0x1e, 0x20].forEach((o, i) => { BYTE[0x2d + i] = o; });
[0x107, 0x10b, 0x109, 0x10d, 0x10f, 0x111, 0x108, 0x10c, 0x10a, 0x10e, 0x110, 0x112].forEach((o, i) => { BYTE[0x34 + i] = o; });
const SATURATES = (id: number) => (id >= 0x25 && id <= 0x2b) || (id >= 0x2d && id <= 0x33);
/** party words by field number */
const WORD: Record<number, number> = { 0x11: -0x131c, 0x46: -0x1324, 0x47: -0x1322, 0x48: -0x1320, 0x49: -0x131e, 0x55: -0x1326 };
const PARTY_BYTE = -0x1660;
const ALL_WORDS = [-0x1324, -0x1322, -0x1320, -0x131e, -0x131c];

export interface TestOpts { swapModes?: boolean; noSkill?: boolean; zeroUntouched?: boolean }

/** the class of the member decides which of three 36-entry spell lists a spell number is looked up in */
function spellSlot(m: Mem, a3: number, spell: number): number {
  const cls = m.r8(a3 + 0x13);
  const list = cls === 1 || cls === 3 ? 0 : cls === 2 || cls === 4 ? 1 : cls === 8 || cls === 9 ? 2 : -1;
  if (list >= 0) m.w16(g(-0x1c6), list);
  const k = m.r16(g(-0x1c6));
  for (let i = 0; i < 0x24; i++) if (m.r8(g(-0x427c) + k * 0x24 + i) === spell) return i;
  return -1;
}

/**
 * OV4+0xDBBA `(field, value, mode, member)`: compare a field with a value, mode 0 `>=`, 1 `==`, 2 `<=`. The compared
 * number starts as whatever the caller held in D4 (`d4`); fields the routine does not know leave it there.
 */
export function testField(m: Mem, h: FieldHost, id: number, value: number, mode: number, who: number, d4: number, o: TestOpts = {}): number {
  const a3 = memberBase(who), d5 = u32(value), s5 = value | 0;
  let v = o.zeroUntouched ? 0 : u32(d4);
  const ptr = u32(a3);
  if (id in BYTE && id !== 0x0a && id !== 0x0c) v = m.r8(a3 + BYTE[id]);
  else if (id === 0x0a) v = u16(h.call('fade6', [ptr, 0]));
  else if (id === 0x0c) v = u16(h.call('fce8e', [ptr, 0]));
  else if (id >= 0x46 && id <= 0x49 || id === 0x11 || id === 0x55) v = m.r16(g(WORD[id]));
  else switch (id) {
    case 0x08: v = s16(m.r16(a3 + 0x126)); break;
    case 0x09: v = s16(m.r16(a3 + 0x128)); break;
    case 0x0d: if (m.r8(a3 + 0x27 + s5) !== 0) v = d5; break;
    case 0x0f: if (m.r8(a3 + 0x39 + s5) !== 0) v = d5; break;
    case 0x10: v = m.r32(a3 + 0x12c); break;
    case 0x12: if (m.r8(a3 + 0x113 + s5) !== 0 || d5 === 0x10) v = d5; break;
    case 0x13: {
      const i = spellSlot(m, a3, d5);
      if (i >= 0 && m.r8(a3 + 0x53 + i) !== 0) v = d5;
      break;
    }
    case 0x14: v = u16(h.call('flagGet', [u32(g(-0x12fc)), u16(d5)])) !== 0 ? d5 : 0xffffffff; break;
    case 0x15:
      v = 0x64;
      if (d5 === 0x49 && m.r8(g(-0x33a8)) !== 0) v = d5;
      else for (let i = 0; i < 0x12; i++) if (m.r8(a3 + 0xdc + i) === d5) v = d5;
      break;
    case 0x17: if (m.r8(g(-0x1331) + s5) !== 0) v = d5; break;
    case 0x19: v = m.r16(g(-0x131a)); break;
    case 0x22: v = m.r32(g(-0x1308)); break;
    case 0x23: v = m.r32(g(-0x1304)); break;
    case 0x2c: {
      const yes = u16(h.call('yesno', [u16(d5)]));
      v = d5 !== 0 || yes !== 0 ? d5 : 2;
      break;
    }
    case 0x41: v = m.r16(g(-0x1318)); break;
    case 0x45: v = m.r8(g(PARTY_BYTE)); break;
    case 0x4c: v = m.r8(g(-0x1327)); break;
    case 0x4e: v = u16(h.call('fad56', [ptr])) < s16(m.r16(a3 + 0x126)) ? 1 : 0; break;
    case 0x51: v = u16(h.call('fac46', [ptr])) < s16(m.r16(a3 + 0x128)) ? 1 : 0; break;
    case 0x4f: v = m.r8(g(-0x165e)); break;
    case 0x54: v = m.r8(g(-0x1668)); break;
    case 0x56: case 0x57: case 0x58: case 0x59: case 0x5a: case 0x5b: case 0x5c: v = u16(h.call('fd064', [ptr, id - 0x56, 0])); break;
    case 0x5d: v = m.r8(g(-0x1327)) % 10; break;
    case 0x5e: v = m.r8(g(-0x165d)); break;
    case 0x5f: v = m.r8(a3 + 0x4b); break;
    case 0x60: v = m.r8(a3 + 0x40); break;
    case 0x61: v = m.r8(a3 + 0x42); break;
    case 0x62: v = m.r8(a3 + 0x41); break;
    case 0x63: if (!o.noSkill) v = u16(h.call('skill', [u16(d5)])) !== 0 ? d5 : 0xffffffff; break;
  }
  v = u32(v);
  const md = o.swapModes ? (mode === 0 ? 2 : mode === 2 ? 0 : mode) : mode;
  return (md === 0 ? v >= d5 : md === 1 ? v === d5 : md === 2 ? v <= d5 : false) ? 1 : 0;
}

export interface FieldOpts { noSaturate?: boolean; keepTyped?: boolean }

const sub8 = (m: Mem, a: number, v: number) => m.w8(a, m.r8(a) - v);
const add8 = (m: Mem, a: number, v: number) => m.w8(a, m.r8(a) + v);

/** condition bytes at +0x113: 0x10 clears all, 6 is a switch, others count; 13..15 also empty the hit points */
function condition(m: Mem, a3: number, v: number): void {
  if (v === 0x10) for (let i = 0; i < 0x10; i++) m.w8(a3 + 0x113 + i, 0);
  else if (v === 6) m.w8(a3 + 0x113 + 6, 1);
  else add8(m, a3 + 0x113 + (v | 0), 1);
  if (v >= 0xd && v <= 0xf) m.w16(a3 + 0x126, 0);
}

/**
 * OV4+0xCB20 `(takeField, value, giveField, value, who)`. Takes first; a take that cannot be done answers 1 and nothing
 * is given. A take value of 0 asks the player for a number; equal fields and equal values mean "1..value of it, taken".
 */
export function takeGive(m: Mem, h: FieldHost, idA: number, valA: number, idB: number, valB: number, who: number, o: FieldOpts = {}): number {
  let a = u16(idA), b = u16(idB), va = u32(valA), vb = u32(valB), d7 = s16(who);
  if (d7 > 7) { d7 &= 7; a = 0; }
  const a3 = g(PARTY.records) + d7 * PARTY.size, ptr = u32(a3);
  if (a !== 0 && va === 0 && !o.keepTyped) {
    va = u32(h.call('askNumber', []));
    if (va === 0) return 1;
    if (b !== 0 && vb === 0) vb = va;
  } else if (a === b && va === vb) {
    if (vb !== 0) va = u32(h.call('rand', [1, u16(vb)]));
    vb = 0; b = 0;
  }
  const w = (d: number) => g(d);
  // ── take ──
  // fields 3..6 are never taken and are assigned, not added, when given
  if (a in BYTE && !(a >= 3 && a <= 6)) sub8(m, a3 + BYTE[a], va);
  else if (a >= 0x46 && a <= 0x49 || a === 0x11 || a === 0x55) m.w16(w(WORD[a]), m.r16(w(WORD[a])) - va);
  else switch (a) {
    case 0x08: h.call('trap', [u16(va), m.r8(w(0x715f)), u16(d7)]); break;
    case 0x09:
      if (m.r8(a3 + 0x7a) !== 0) {
        m.w16(a3 + 0x128, m.r16(a3 + 0x128) - va);
        if (s16(m.r16(a3 + 0x128)) < 1) m.w16(a3 + 0x128, 0);
      }
      break;
    case 0x0d: m.w8(a3 + 0x27 + (va | 0), 0); break;
    case 0x0f: m.w8(a3 + 0x39 + (va | 0), 0); break;
    case 0x10: m.w32(a3 + 0x12c, u32(m.r32(a3 + 0x12c) - va)); break;
    case 0x12: m.w8(a3 + 0x113 + (va | 0), 0); break;
    case 0x13: { const i = spellSlot(m, a3, va); if (i >= 0) m.w8(a3 + 0x53 + i, 0); break; }
    case 0x14: h.call('flagSet', [u32(w(-0x12fc)), u16(va), 0]); break;
    case 0x15: {
      let i = 0;
      while (i < 0x12 && m.r8(a3 + 0xdc + i) !== va) i++;
      if (i === 0x12) return 1;
      h.call('f08a', [ptr, i]); h.call('efba', [ptr]);
      break;
    }
    case 0x17: m.w8(w(-0x1331) + (va | 0), 0); break;
    case 0x19: h.call('f10386', [u16(va)]); break;
    case 0x22: if (u16(h.call('pay', [0, va, 0])) === 0) return 1; break;
    case 0x23: if (u16(h.call('pay', [1, va, 0])) === 0) return 1; break;
    case 0x41: if (u16(h.call('pay', [2, va, 0])) === 0) return 1; break;
    case 0x45: sub8(m, w(PARTY_BYTE), va); break;
    case 0x4a:
      sub8(m, w(PARTY_BYTE), va);
      for (const d of ALL_WORDS) m.w16(w(d), m.r16(w(d)) - va);
      m.w8(w(-0x165d), 0);
      break;
    case 0x4c: h.call('fc1e2', [u16(Math.imul(va, 0x5a0))]); break;
    case 0x4f: m.w8(w(-0x165e), 0); break;
    case 0x5e: m.w8(w(-0x165d), 0); break;
  }
  // ── give ──
  if (b >= 3 && b <= 6) m.w8(a3 + BYTE[b], vb);
  else if (b in BYTE && b !== 0x0a && b !== 0x0b && b !== 0x0c) {
    const at = a3 + BYTE[b];
    if (SATURATES(b) && !o.noSaturate && u32(m.r8(at) + vb) > 0xff) m.w8(at, 0xff);
    else add8(m, at, vb);
  } else if (b >= 0x46 && b <= 0x49 || b === 0x11 || b === 0x55) m.w16(w(WORD[b]), m.r16(w(WORD[b])) + vb);
  else switch (b) {
    case 0x08: m.w16(a3 + 0x126, m.r16(a3 + 0x126) + vb); break;
    case 0x09: m.w16(a3 + 0x128, m.r16(a3 + 0x128) + vb); break;
    case 0x0a: add8(m, a3 + 0x22, vb); break;
    case 0x0b: add8(m, a3 + 0x24, vb); break;
    case 0x0c: add8(m, a3 + 0x26, vb); break;
    case 0x0d: add8(m, a3 + 0x27 + (vb | 0), 1); break;
    case 0x0f: add8(m, a3 + 0x39 + (vb | 0), 1); break;
    case 0x10: m.w32(a3 + 0x12c, u32(m.r32(a3 + 0x12c) + vb)); break;
    case 0x12: condition(m, a3, vb); break;
    case 0x13: { const i = spellSlot(m, a3, vb); if (i >= 0) m.w8(a3 + 0x53 + i, 1); break; }
    case 0x14: h.call('flagSet', [u32(w(-0x12fc)), u16(vb), 1]); break;
    case 0x15:
      // the program tests and fills the slot of the same member on every turn of its loop
      for (let i = d7; i < m.r8(w(PARTY.count)); i++) {
        if (m.r8(a3 + 0xed) === 0) { m.w8(a3 + 0xed, vb); h.call('efba', [ptr]); return 0; }
      }
      return 1;
    case 0x17: m.w8(w(-0x1331) + (vb | 0), 1); break;
    case 0x19: h.call('fc1e2', [u16(vb)]); break;
    case 0x22: m.w32(w(-0x1308), u32(m.r32(w(-0x1308)) + vb)); break;
    case 0x23: m.w32(w(-0x1304), u32(m.r32(w(-0x1304)) + vb)); break;
    case 0x41: m.w16(w(-0x1318), m.r16(w(-0x1318)) + vb); break;
    case 0x42:
      for (let i = d7; i < m.r8(w(PARTY.count)); i++) {
        if (m.r8(a3 + 0xed) === 0) { h.call('fb83a', [vb & 0xff, ptr, 0x11]); h.call('efba', [ptr]); return 0; }
      }
      return 1;
    case 0x43: if (u16(h.call('fc382', [u16(vb)])) !== 0) return 1; break;
    case 0x45: add8(m, w(PARTY_BYTE), vb); break;
    case 0x4a:
      add8(m, w(PARTY_BYTE), vb);
      for (const d of ALL_WORDS) m.w16(w(d), m.r16(w(d)) + vb);
      m.w8(w(-0x165d), 1);
      break;
    case 0x4c: h.call('ffe5c', [u16(Math.imul(vb, 0x5a0))]); break;
    case 0x4f: m.w8(w(-0x165e), 1); break;
    case 0x52: h.call('trap', [u16(vb), m.r8(w(0x715f)), u16(d7)]); break;
    case 0x5e: m.w8(w(-0x165d), 1); break;
  }
  return 0;
}

/** OV4+0xD83E `(field, value, who)` */
export function setField(m: Mem, h: FieldHost, id: number, value: number, who: number): void {
  const a3 = memberBase(who), v = u32(value), w = (d: number) => g(d);
  if (id in BYTE && id !== 0x0a && id !== 0x0b && id !== 0x0c) { m.w8(a3 + BYTE[id], v); return; }
  if (id >= 0x46 && id <= 0x49 || id === 0x11 || id === 0x55) { m.w16(w(WORD[id]), v); return; }
  switch (id) {
    case 0x08: m.w16(a3 + 0x126, v); break;
    case 0x09: m.w16(a3 + 0x128, v); break;
    case 0x0a: m.w8(a3 + 0x22, v); break;
    case 0x0b: m.w8(a3 + 0x24, v); break;
    case 0x0c: m.w8(a3 + 0x26, v); break;
    case 0x10: m.w32(a3 + 0x12c, v); break;
    case 0x12: condition(m, a3, v); break;
    case 0x19: m.w16(w(-0x131a), v); break;
    case 0x22: m.w32(w(-0x1308), v); break;
    case 0x23: m.w32(w(-0x1304), v); break;
    case 0x41: m.w16(w(-0x1318), v); break;
    case 0x45: m.w8(w(PARTY_BYTE), v); break;
    case 0x4a: {
      const b = v & 0xff;
      m.w8(w(-0x165d), b); m.w16(w(-0x131c), b); m.w8(w(-0x165e), b);
      for (const d of [-0x131e, -0x1320, -0x1322, -0x1324]) m.w16(w(d), b);
      m.w8(w(PARTY_BYTE), b);
      break;
    }
    case 0x4c: m.w8(w(-0x1327), v); break;
    case 0x4d: m.w8(a3 + 0x22, v); break;
    case 0x4f: m.w8(w(-0x165e), 1); break;
    case 0x53: m.w8(w(0x715f), v); break;
    case 0x54: m.w8(w(-0x1668), v); if (m.r16(w(0x7158)) === 0) h.call('fc934', [1]); break;
    case 0x5e: m.w8(w(-0x165d), v); break;
  }
}

/** what the teaching of a spell asks of the player */
export interface LearnHost { nobody(): void; wants(): boolean; pick(): number; cannot(member: number): void; learned(member: number): void }
/**
 * `OV4+0xC382(spell)`: a square offers a spell. If nobody's school holds it, the party is told; else it may take it, and
 * picks who (again while the one picked cannot; -1 leaves). The pick's place in the school's list is marked. 1 = learned.
 */
export function learnSpell(m: Mem, spell: number, h: LearnHost, o: { anySchool?: boolean } = {}): number {
  const count = m.r8(g(-0x1672));
  const place = (i: number): number => {
    const c = g(CHAR0) + i * CHAR_SIZE, cls = m.r8(c + 0x13);
    if (!o.anySchool && ![1, 2, 3, 4, 8, 9].includes(cls)) return -1;
    const school = schoolOf(m, c);
    for (let k = 0; k < 36; k++) if (spellOfSchool(m, school, k) === spell) return k;
    return -1;
  };
  const can = Array.from({ length: 8 }, (_, i) => (i < count ? place(i) : -1));
  if (can.every(k => k < 0)) { h.nobody(); return 0; }
  if (!h.wants()) return 0;
  for (;;) {
    const who = h.pick();
    if (who < 0) return 0;
    if (can[who]! >= 0) { m.w8(g(CHAR0) + who * CHAR_SIZE + 0x53 + can[who]!, 1); h.learned(who); return 1; }
    h.cannot(who);
  }
}


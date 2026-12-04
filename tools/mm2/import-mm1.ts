/**
 * Might and Magic II (DOS) import of Might and Magic I characters: a port of the game's own converter.
 *
 * Source: `1MENU2.OVL` of the DOS release, the title menu's transfer option (key T). The overlay reads MM1's
 * `ROSTER.DTA` (18 x 127-byte records + 18 town bytes, path typed by the player), reloads the six stock characters
 * of `DEFAULT.DAT` into roster slots 0..5 and converts every MM1 record whose town byte is non-zero into roster slot
 * `6 + record[0x7E]` (that byte is the record's own MM1 roster index). See docs/mm1/mm1-vs-mm2.md, "Canonical import".
 *
 * Addressing (DS offsets of MM2.EXE's DGROUP, segment 0xD85; initial bytes = file[0x8630:]):
 *   0x6052  the 18 MM1 records as read from ROSTER.DTA     0x546C  the 18 town bytes
 *   0x7E20  the resident MM2 roster, 48 x 0x82 bytes        0x482B  C runtime ctype table (bit 0 upper, bit 1 lower)
 *   0x0A6C  stat bonus by stat 0..20 (-3..+3)               0x0A82  HP per level by class (6 classes)
 *   0x0A88 / 0x0AA8  XP for level L (u32 x 8), two class groups
 *   0x0AC8 caster, 0x0ACE late caster, 0x0AD4 XP group, 0x0ADA sorcerer school, 0x0AE0 spell stat (1 INT, 2 PER)
 *   0x0AE6.. / 0x0AFE..  spell-book bytes 0..3 by spell level, cleric / sorcerer school
 *
 * `convertMm1` is CODE 0x913A (= 1MENU2.OVL + 0x132A, overlay loaded at CS:0x7E10), harness-verified against the game
 * (tools/mm2/dos_oracle/import_mm1.py, strict read/write footprint, tools/mm2/__tests__/import-mm1.test.ts). The roster
 * loop around it (CODE 0x9660..0x96F5) is code-read. Words are little-endian (8086), as in the DOS roster file.
 */
import type { Mem } from '../mm1/rules-mem.ts';

export const DS_FILE_OFFSET = 0x8630;
export const MM1_RECORDS = 0x6052;
export const MM1_TOWNS = 0x546c;
export const MM2_ROSTER = 0x7e20;
export const MM2_REC = 0x82;
export const MM1_REC = 0x7f;
const CTYPE = 0x482b;
const T_BONUS = 0x0a6c, T_HP = 0x0a82, T_XP_A = 0x0a88, T_XP_B = 0x0aa8;
const T_CASTER = 0x0ac8, T_LATE = 0x0ace, T_XPGRP = 0x0ad4, T_SORC = 0x0ada, T_STAT = 0x0ae0;
const T_BOOK_C = [0x0ae6, 0x0aec, 0x0af2, 0x0af8], T_BOOK_S = [0x0afe, 0x0b04, 0x0b0a, 0x0b10];

/** Null-control switches (each must make the port disagree with the game on some vectors). */
export interface ImportVariant {
  /** cap the level at 6 whatever +0x7D bit 7 says */
  ignoreFinishedBit?: boolean;
  /** read the current (second) byte of each MM1 stat pair instead of the base */
  currentStats?: boolean;
  /** treat a negative stat bonus as signed in the SP loop (the game adds it unsigned) */
  signedSpBonus?: boolean;
}

const u8 = (v: number) => v & 0xff;
const cap = (v: number, lim: number) => (v >= lim + 1 ? lim : v);

function tolower(m: Mem, c: number): number { return m.r8(CTYPE + c) & 1 ? c + 0x20 : c; }
function toupper(m: Mem, c: number): number { return m.r8(CTYPE + c) & 2 ? c - 0x20 : c; }

/** CODE 0x913A: convert the MM1 record at DS:`src` into its MM2 roster slot. Returns the slot's DS address. */
export function convertMm1(m: Mem, src: number, variant: ImportVariant = {}): number {
  const t = (MM2_ROSTER + MM2_REC * (6 + m.r8(src + 0x7e))) & 0xffff;
  m.w8(t + 0x0b, 1); // town 1, not in the party
  m.w8(t + 0x0a, 0); // name terminator
  let prev = 0x20;
  for (let i = 0; i < 10; i++) {
    let c = u8(tolower(m, m.r8(src + i)));
    if (prev === 0x20) c = u8(toupper(m, c));
    if (c === 0) c = 0x20;
    m.w8(t + i, c);
    prev = c;
  }
  let a = m.r8(src + 0x10); // sex 1/2 -> 0/1
  if (a !== 0) a = a >= 3 ? 0 : a - 1;
  m.w8(t + 0x0c, a);
  a = m.r8(src + 0x11); // the alignment chosen at creation (+0x11), not the current one (+0x12)
  if (a !== 0) { a = a - 1; if (a >= 3) a = 0; }
  m.w8(t + 0x0d, a); m.w8(t + 0x6a, a);
  a = m.r8(src + 0x13); // race
  if (a !== 0) { a = a - 1; if (a >= 5) a = 0; }
  m.w8(t + 0x0e, a);
  a = m.r8(src + 0x14); // class
  if (a !== 0) { a = a - 1; if (a >= 6) a = 0; }
  m.w8(t + 0x0f, a);
  const sb = variant.currentStats ? 1 : 0;
  // MM2 stat slot <- MM1 base byte; MM2 order might, int, per, spd, acc, lck, then endurance at +0x27
  const stats: [number, number, number][] = [[0x10, 0x6b, 0x17], [0x11, 0x6c, 0x15], [0x12, 0x6d, 0x19], [0x13, 0x6e, 0x1d],
    [0x14, 0x6f, 0x1f], [0x15, 0x70, 0x21], [0x27, 0x73, 0x1b]];
  for (const [o, w, s] of stats) { const v = cap(m.r8(src + s + sb), 20); m.w8(t + o, v); m.w8(t + w, v); }
  // resistances: MM1 base bytes (magic, fire, cold, electricity, psychic, poison, acid; fear dropped), capped at 30
  const res: [number, number][] = [[0x16, 0x58], [0x17, 0x5a], [0x18, 0x5c], [0x19, 0x5e]];
  for (const [o, s] of res) m.w8(t + o, cap(m.r8(src + s), 30));
  m.w8(t + 0x1a, 0);
  for (const [o, s] of [[0x1b, 0x66], [0x1c, 0x64], [0x1d, 0x60]] as [number, number][]) m.w8(t + o, cap(m.r8(src + s), 30));
  if (m.r8(t + 0x0f) === 5) m.w8(t + 0x1e, cap(m.r8(src + 0x6c), 30)); // Robber: MM1 thief byte
  let lv = m.r8(src + 0x23);
  if (lv === 0) lv = 1;
  if (lv >= 7) lv = !variant.ignoreFinishedBit && m.r8(src + 0x7d) >= 0x80 ? 7 : 6;
  m.w8(t + 0x20, lv); m.w8(t + 0x71, lv);
  if (m.r8(t + 0x0f) === 5) m.w8(t + 0x1e, u8(m.r8(t + 0x1e) + lv - 1));
  m.w8(t + 0x22, 0);
  m.w8(t + 0x21, cap(m.r8(src + 0x25), 30)); // age
  m.w16(t + 0x5c, 100); // gems
  m.w16(t + 0x66, 1000); m.w16(t + 0x68, 0); // gold
  m.w8(t + 0x25, 0x28); // food 40
  m.w8(t + 0x26, 0); // condition
  // HP: level x (class HP + endurance bonus), the sum done in 8 bits, added to the slot's existing word
  {
    let n = m.r8(t + 0x20);
    const bonus = m.r8(T_BONUS + m.r8(t + 0x27));
    const per = u8(m.r8(T_HP + m.r8(t + 0x0f)) + bonus);
    while (n-- > 0) m.w16(t + 0x5e, m.r16(t + 0x5e) + per);
    const hp = m.r16(t + 0x5e);
    m.w16(t + 0x74, hp); m.w16(t + 0x60, hp);
  }
  // spell level and SP
  {
    const cls = m.r8(t + 0x0f);
    if (m.r8(T_CASTER + cls) !== 0) {
      let v = m.r8(t + 0x20);
      const k = m.r8(T_LATE + cls) !== 0 ? 6 : 0;
      v = u8(v + 1 - k);
      if (v >= 0x80) v = 0;
      v >>= 1;
      m.w8(t + 0x72, v); m.w8(t + 0x23, v);
      const sel = m.r8(T_STAT + m.r8(t + 0x0f));
      if (sel !== 0 && m.r8(t + 0x23) !== 0) {
        let stat = m.r8(t + 0x11);
        if (sel === 2) stat = m.r8(t + 0x12);
        const b = m.r8(T_BONUS + stat);
        const add = variant.signedSpBonus ? ((b << 24) >> 24) + 3 : b + 3; // unsigned: a bonus of -3 adds 256
        let n = m.r8(t + 0x20);
        while (n-- > 0) m.w16(t + 0x58, (m.r16(t + 0x58) + add) & 0xffff);
        m.w16(t + 0x5a, m.r16(t + 0x58));
      }
    }
  }
  // XP = the table value for the new level (the MM1 XP is not carried)
  {
    const tab = m.r8(T_XPGRP + m.r8(t + 0x0f)) !== 0 ? T_XP_B : T_XP_A;
    const lvw = m.r16(t + 0x20) & 0xff;
    for (let i = 0; i < 4; i++) m.w8(t + 0x62 + i, m.r8(tab + 4 * lvw + i));
  }
  // +0x1F (the armour accumulator) from the stat bonus of +0x24 when that byte is >= 8: 0 for the zeroed import slots
  {
    const a24 = m.r8(t + 0x24);
    m.w8(t + 0x1f, a24 >= 8 ? m.r8(T_BONUS + a24) : 0);
  }
  // spell book bytes +0x51..+0x54 from the school tables by spell level
  {
    const sl = m.r8(t + 0x23);
    if (sl !== 0) {
      const tabs = m.r8(T_SORC + m.r8(t + 0x0f)) !== 0 ? T_BOOK_S : T_BOOK_C;
      for (let i = 0; i < 4; i++) m.w8(t + 0x51 + i, m.r8(tabs[i] + sl));
    }
  }
  return t;
}

/** Flat little-endian DGROUP image (64 KB) for running the converter outside the harness. */
export class DosDsMem implements Mem {
  readonly b = new Uint8Array(0x10000);
  constructor(exe: Uint8Array) { this.b.set(exe.subarray(DS_FILE_OFFSET, DS_FILE_OFFSET + 0x10000)); }
  r8(a: number) { return this.b[a & 0xffff]; }
  r16(a: number) { return this.r8(a) | (this.r8(a + 1) << 8); }
  w8(a: number, v: number) { this.b[a & 0xffff] = v & 0xff; }
  w16(a: number, v: number) { this.w8(a, v); this.w8(a + 1, v >> 8); }
}

export interface ImportedCharacter {
  /** MM1 roster index 0..17 (record +0x7E) */
  from: number;
  /** MM2 roster slot (6 + from) */
  slot: number;
  /** the 130-byte MM2 record, little-endian (DOS roster byte order) */
  record: Uint8Array;
}

/**
 * The whole transfer as the menu does it (code-read, CODE 0x9660..0x96F5): slots 0..23 cleared, MM1 records with a
 * non-zero town byte converted into slot 6 + record[0x7E]. `DEFAULT.DAT` (slots 0..5) and the hireling slots 24..47
 * are the caller's business. `exe` = the user's MM2.EXE (DOS), `rosterDta` = the user's MM1 ROSTER.DTA (2,304 bytes).
 */
export function importMm1Roster(exe: Uint8Array, rosterDta: Uint8Array): ImportedCharacter[] {
  if (rosterDta.length < 18 * MM1_REC + 18) throw new Error(`ROSTER.DTA: expected 2304 bytes, got ${rosterDta.length}`);
  const out: ImportedCharacter[] = [];
  for (let i = 0; i < 18; i++) {
    if (rosterDta[18 * MM1_REC + i] === 0) continue;
    const m = new DosDsMem(exe);
    m.b.fill(0, MM2_ROSTER, MM2_ROSTER + 24 * MM2_REC);
    m.b.set(rosterDta.subarray(i * MM1_REC, (i + 1) * MM1_REC), MM1_RECORDS + i * MM1_REC);
    const t = convertMm1(m, MM1_RECORDS + i * MM1_REC);
    const from = rosterDta[i * MM1_REC + 0x7e];
    out.push({ from, slot: 6 + from, record: m.b.slice(t, t + MM2_REC) });
  }
  return out;
}

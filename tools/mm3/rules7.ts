/**
 * Smaller routines a player meets, ported for the remake and compared in `rules_oracle/rules22.py`
 * (game-rules section 39): the ending's gate and score, the hirelings' pay, what saving at sign-in puts into the roster,
 * the guarded halls' next wave, the two spells that only show something and the member page's stat boxes.
 */
import { g, type Mem } from './rules-mem';
import { CHAR0, CHAR_SIZE, armourClass, charAge, charLevel, equipBonus, getStat, maxHp, maxSp, randRange, worstCondition, xpNextLevel } from './rules.ts';
import { xpShortfall } from './rules2.ts';
import { flagSet, thievery } from './rules4.ts';

const COUNT = -0x1672, COUNT2 = -0x1671, PARTY = -0x1670, TOWN = -0x1661;
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;

// ---- the ending ----

/** `OV4+0xEBCC`: the party's packs hold more than five of the six items listed at `A4-0x3D99` (repeats count) */
export function endingItems(m: Mem, o: { atLeast?: number } = {}): boolean {
  let n = 0;
  for (let i = 0; i < m.r8(g(COUNT)); i++) {
    for (let slot = 0; slot < 18; slot++) {
      for (let k = 0; k < 6; k++) if (m.r8(chr(i) + 0xdc + slot) === m.r8(g(-0x3d99) + k)) n++;
    }
  }
  return n > (o.atLeast ?? 5);
}

/**
 * `OV4+0xB324..0xB3C2`: the score of a finished game, from the members' total experience and the seconds played
 * (the program's time: now less the session's start plus `A4-0x1300`).
 */
export function endingScore(m: Mem, seconds: number, o: { keepRest?: boolean } = {}): number {
  const n = m.r8(g(COUNT));
  let sum = 0;
  for (let i = 0; i < n; i++) sum = (sum + xpNextLevel(m, chr(i))) >>> 0;
  let score = Math.floor(sum / n);
  if (!o.keepRest) score = Math.imul(Math.floor(score / 10000), 100000) >>> 0;
  const t = seconds >>> 0;
  const rest = (t % 3600) & 0xffff, hours = Math.floor(t / 3600) & 0xffff;
  return (score + ((s16(hours) * 100 + Math.floor(s16(rest) / 60)) | 0)) >>> 0;
}

// ---- hirelings' pay (OV4+0xC704, at dawn) ----

export type Pay = { who: number; /** the member's place in the roster */ id: number; level: number; price: number; how: 'paid' | 'dead' | 'left' };

/**
 * Every member from roster place 20 up wants 20 times the level squared; one who is dead, stone or gone is owed
 * nothing and stays. One who cannot be paid leaves: the party closes up and the record goes behind it, from where
 * the next save puts it back in the roster. Nothing is done in the middle of a square's script (mode 9).
 */
export function payHirelings(m: Mem, o: { freeDead?: boolean } = {}): Pay[] {
  const out: Pay[] = [];
  for (let i = 0; i < m.r8(g(COUNT)); i++) {
    const id = m.r8(g(PARTY) + i);
    if (id < 20 || m.r8(g(-0x104a)) === 9) continue;
    const c = chr(i), w = worstCondition(m, c) & 0xff;
    const dead = w >= 13 && w <= 15;
    const level = m.r8(c + 0x23), price = level * level * 20;
    const pays = !dead || o.freeDead === false;
    const gold = pays ? m.r32(g(-0x1308)) : 0;
    if (dead || gold >= price) {
      if (pays) m.w32(g(-0x1308), (gold - price) >>> 0);
      out.push({ who: i, id, level, price: dead ? 0 : price, how: dead ? 'dead' : 'paid' });
      continue;
    }
    out.push({ who: i, id, level, price, how: 'left' });
    leaveParty(m, i);
    i--;
  }
  return out;
}

/** a member goes: the list closes up, and the record and roster number stay behind its new end, where the next save finds them */
export function leaveParty(m: Mem, i: number): void {
  const id = m.r8(g(PARTY) + i), kept = Array.from({ length: CHAR_SIZE }, (_, k) => m.r8(chr(i) + k));
  m.w8(g(PARTY) + i, 0xff);
  closeUp(m);
  const n = (m.r8(g(COUNT)) - 1) & 0xff;
  m.w8(g(COUNT), n);
  for (let k = 0; k < CHAR_SIZE; k++) m.w8(chr(n) + k, kept[k]!);
  m.w8(g(PARTY) + n, id);
}

/** `R+0xBE54` */
function closeUp(m: Mem): void {
  const n = m.r8(g(COUNT));
  for (let d = 0; d < n; d++) {
    if (m.r8(g(PARTY) + d) !== 0xff) continue;
    for (let s = d + 1; s < n; s++) {
      const id = m.r8(g(PARTY) + s);
      if (id === 0xff) continue;
      m.w8(g(PARTY) + d, id);
      for (let k = 0; k < CHAR_SIZE; k++) m.w8(chr(d) + k, m.r8(chr(s) + k));
      m.w8(g(PARTY) + s, 0xff);
      for (let k = 0; k < CHAR_SIZE; k++) m.w8(chr(s) + k, 0);
      break;
    }
  }
}

// ---- saving (OV4+0x14B04), as sign-in and the ending do ----

/**
 * The part of the program's save that changes what is played on: the members go back into the roster. Those who have
 * left since the roster screen (places from the count up to the count it was left with) are put in the roster with the
 * last town as theirs and struck from the party list.
 */
export function saveParty(m: Mem, roster: number, o: { noLeavers?: boolean } = {}): void {
  const n = m.r8(g(COUNT)), was = m.r8(g(COUNT2));
  for (let i = 0; i < (o.noLeavers ? Math.min(n, was) : was); i++) {
    const at = roster + m.r8(g(PARTY) + i) * CHAR_SIZE;
    if (i >= n) m.w16(chr(i) + 0x124, m.r8(g(TOWN)));
    for (let k = 0; k < CHAR_SIZE; k++) m.w8(at + k, m.r8(chr(i) + k));
    if (i >= n) m.w8(g(PARTY) + i, 0xff);
  }
  m.w8(g(COUNT2), n);
}

// ---- the guarded halls' next wave (OV4+0x13D44) ----

/** the slots of the wave take their new monster types and are made fresh; their places stay as they are */
export function hallWave(m: Mem, second: boolean, group: number): void {
  for (let i = second ? 29 : 1; i < (second ? 56 : 29); i++) {
    if (m.r16(g(0x11ea) + 2 * i) !== group) continue;
    const type = m.r8(g(second ? -0x3dcb : -0x3dce) + group);
    m.w16(g(0x173a) + 2 * i, type);
    m.w16(g(0x1096) + 2 * i, randRange(m, 0, m.r8(g(-0x4210) + type)));
    m.w16(g(0x188e) + 2 * i, 0);
    m.w16(g(0x133e) + 2 * i, 0);
    m.w16(g(0x1492) + 2 * i, m.r16(g(-0x6120) + 2 * type));
  }
}

// ---- Identify Monster (spell 24, OV8+0xCB0) ----

export interface Identified { slot: number; type: number; hp: number; ac: number; attacks: number; special: number }

/** the groups in the fight, or null when nothing is engaged (the program then says the spell failed) */
export function identify(m: Mem): (Identified | null)[] | null {
  const groups = [0x1f73, -0x1ba, -0x1b9];
  if (!groups.some(d => m.r8(g(d)))) return null;
  return groups.map(d => {
    const n = m.r8(g(d));
    if (!n) return null;
    const slot = n - 1, type = m.r16(g(0x173a) + 2 * slot);
    return { slot, type, hp: m.r16(g(0x1492) + 2 * slot), ac: m.r8(g(-0x606c) + type), attacks: m.r8(g(-0x5f04) + type), special: m.r8(g(-0x5c8e) + type) };
  });
}

// ---- Detect Monster (spell 37, OV8+0x140A) ----

/**
 * The program's little map as its list of icons, four words each (x, y, flags, frame): a seven by seven square around the
 * party, north at the top, each monster shown with the number on its square so far (three at most), then the party's
 * arrow and the end mark.
 */
export function detectList(m: Mem, o: { uncapped?: boolean } = {}): number[] {
  const out: number[] = [];
  const count = new Array<number>(49).fill(0);
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 7; col++) {
      for (let i = 0; i < m.r8(g(0x1f72)); i++) {
        if (m.r8(g(-0x1667)) + col - 3 !== m.r16(g(0xf42) + 2 * i) || m.r8(g(-0x1666)) + 3 - row !== m.r16(g(0xdee) + 2 * i)) continue;
        const at = 7 * row + col;
        count[at] = o.uncapped ? count[at]! + 1 : Math.min(3, count[at]! + 1);
        out.push(col * 9 + 5, row * 7 + 25, 0, count[at]!);
      }
    }
  }
  out.push(0x1f, 0x2d, 0, m.r8(g(-0x1668)) + 4, 0xffff);
  return out;
}

// ---- the member page's stat boxes (OV7+0x2F42) ----

/**
 * One call of the box's text routines: where to (`out` the box, `bN` a line at that offset of the frame, `gN` a buffer
 * at that place of the data segment), which of the overlay's format strings (or `copy`), and the arguments: numbers,
 * pointers of the program's tables, or a line's name.
 */
export type Print = [dest: string, fmt: number | 'copy' | 'award' | 'awardfmt', ...args: (number | string)[]];

export const STAT_BOXES = 20;
/** the frame offsets of the eighteen lines, first line first */
const LINE0 = 0x270, line = (i: number) => `b${LINE0 - 30 * i}`;
/** the order the skill page puts its lines in (the program's own argument order) */
const SKILL_ORDER = [0, 1, 2, 3, 4, 5, 17, 6, 7, 8, 9, 10, 11, 12, 13, 16, 14, 15];
/** award number -> where its line starts in the text buffer, from the program's calls */
const AWARD_AT = [0, 0x22, 0x44, 0x66, 0x88, 0xaa, 0xcc, 0xee, 0x110, 0x132, 0x154, 0x176, 0x198, 0x1ba, 0x1dc, 0x1fe, 0x220, 0x242, 0x264, 0x286, 0x2a8, 0x2ca, 0x2ec, 0x30e];
/** the order the program makes the lines in; it prints them in the reverse order */
const AWARD_CALLS = [23, 10, 8, 9, 7, 13, 12, 11, 17, 16, 15, 19, 20, 22, 14, 18, 6, 21, 5, 4, 3, 2, 1, 0];
/** how each award's line is made: its name alone, its name with the count, or with a word of three quest flags */
export type AwardKind = 'name' | 'count' | 'flags';
/** `OV7+0x2D86`'s jump table, read from the user's overlay 7: one word per award, relative to the jump */
export function awardKinds(overlay: Uint8Array): AwardKind[] {
  return AWARD_AT.map((_, a) => {
    const to = 0x2ed6 + s16((overlay[0x2e98 + 2 * a]! << 8) | overlay[0x2e99 + 2 * a]!);
    return to === 0x2d9c ? 'name' : to === 0x2dc4 ? 'flags' : 'count';
  });
}

export interface BoxOpts { swapCurrent?: boolean; noCondition?: boolean }
/** what the awards box needs from the user's executable */
export type BoxData = { awards: readonly AwardKind[] };

/** the box of stat `k` (0..19) of the member at `c`: what the program prints into it */
export function statBox(m: Mem, c: number, k: number, data: BoxData, o: BoxOpts = {}): Print[] {
  const p: Print[] = [];
  const word = (disp: number) => m.r32(g(disp));
  const name = () => word(-0x478e + 4 * k);
  const out = (fmt: number, ...args: (number | string)[]) => { p.push(['out', fmt, name(), ...args]); return p; };
  if (k <= 6) {
    const a = getStat(m, c, k, 0), b = getStat(m, c, k, 1);
    let i = 0;
    while (!(m.r16(g(-0x42f0) + 2 * i) > a)) i++;
    const rating = word(-0x44aa + 4 * i);
    return o.swapCurrent ? out(0x3c12, b, a, rating) : out(0x3c12, a, b, rating);
  }
  switch (k) {
    case 7: {
      const a = charAge(m, c, 0), b = charAge(m, c, 1);
      return out(0x3c4d, a >>> 0, b >>> 0, m.r8(c + 0x25), m.r16(c + 0x12a));
    }
    case 8: {
      const each = Math.floor(charLevel(m, c) / m.r8(g(-0x3d13) + m.r8(c + 0x13))) + 1;
      const plural = each === 1 ? '' : 'o15376';
      return out(0x3c8a, charLevel(m, c), m.r8(c + 0x23), each >>> 0, plural);
    }
    case 9: return out(0x3cf6, armourClass(m, c, 0), armourClass(m, c, 1));
    case 10: return out(0x3cca, s16(m.r16(c + 0x126)) >>> 0, maxHp(m, c) & 0xffff);
    case 11: return out(0x3cf6, s16(m.r16(c + 0x128)) >>> 0, maxSp(m, c) & 0xffff);
    case 12: {
      const r = (kind: number, at: number) => (equipBonus(m, c, kind) + m.r8(c + at) + m.r8(c + at + 1)) >>> 0;
      return out(0x3d23, r(0xb, 0x107), r(0xd, 0x109), r(0xc, 0x10b), r(0xe, 0x10d), r(0xf, 0x10f), r(0x10, 0x111));
    }
    case 13: {
      let n = 0;
      for (let i = 0; i < 18; i++) if (m.r8(c + 0x27 + i)) n++;
      if (n) {
        for (let i = 0; i < 18; i++) {
          if (!m.r8(c + 0x27 + i)) p.push([line(i), 'copy', '']);
          else if (i === 0) p.push([line(0), 0x3d91, word(-0x473e), s16(thievery(m, c)) >>> 0]);
          else p.push([line(i), 0x3d9b, word(-0x473e + 4 * i)]);
        }
      } else {
        p.push([line(0), 'copy', 'o15780']);
        for (let i = 1; i < 18; i++) p.push([line(i), 'copy', '']);
      }
      return out(0x3daf, ...SKILL_ORDER.map(line));
    }
    case 14: {
      const lines: string[] = [];
      for (const a of AWARD_CALLS) {
        if (!m.r8(c + 0x39 + a)) { lines.push(''); continue; }
        const at = `g${0x21fe + AWARD_AT[a]!}`;
        lines.push(at);
        p.push([at, 'award', a]);
        if (data.awards[a] === 'flags') {
          const held = (i: number) => flagSet(m, g(-0x12fc), m.r8(g(-0x3c8a) + i));
          if ([0, 1, 2].filter(held).length !== 2) continue;
          let first = 0;
          while (first < 3 && held(first)) first++;
          p.push([at, 'awardfmt', word(-0x4d46 + 4 * first)]);
        } else if (data.awards[a] === 'count') p.push([at, 'awardfmt', m.r8(c + 0x39 + a)]);
      }
      p.push(['out', 0x3de5, name(), c >>> 0, word(-0x483e + 4 * m.r8(c + 0x13)), ...lines.reverse()]);
      return p;
    }
    case 15: {
      const need = xpShortfall(m, c);
      if (need === 0) p.push(['g-4436', 'copy', 'o16020']);
      else p.push(['g-4436', 0x3ea2, need >>> 0]);
      return out(0x3ea6, xpNextLevel(m, c) >>> 0, 'g-4436');
    }
    case 16: return out(0x3ed9, m.r32(g(-0x1308)), m.r32(g(-0x1310)));
    case 17: return out(0x3ed9, m.r32(g(-0x1304)), m.r32(g(-0x130c)));
    case 18: {
      const food = m.r16(g(-0x1318));
      const days = Math.floor(Math.floor(food / m.r8(g(COUNT))) / 3) & 0xffff;
      return out(0x3f01, food, s16(days) >>> 0, days === 1 ? '' : 'o15376');
    }
    default: {
      for (let i = 0; i < 16; i++) {
        const v = o.noCondition ? 0 : m.r8(c + 0x113 + i);
        if (!v) { p.push([line(i), 'copy', '']); continue; }
        if (i < 12) p.push([line(i), 0x3f2f, word(-0x47d2 + 4 * i), v]);
        else p.push([line(i), 0x3f3e, word(-0x47d2 + 4 * i)]);
      }
      if (worstCondition(m, c) === 0x10) { p.push([line(0), 0x3f47, word(-0x4792)]); }
      for (const at of ['b144', 'b114', 'b84', 'b54']) p.push([at, 'copy', '']);
      const extra = ['b144', 'b114', 'b84', 'b54'];
      [0x3f53, 0x3f67, 0x3f80, 0x3f97].forEach((fmt, i) => { if (m.r8(c + 0x102 + i)) p.push([extra[i]!, fmt, m.r8(c + 0x102 + i)]); });
      return out(0x3fab, ...Array.from({ length: 16 }, (_, i) => line(i)), ...extra);
    }
  }
}

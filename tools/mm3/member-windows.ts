/**
 * The windows of a member's page (`OV7+0x0A96`): the page `+0x1DF2` composes, the twenty stat boxes `+0x2F42` and the
 * question of exchanging places `+0x2660`. Words come from the user's executable; compared with the program on made-up
 * strings (rules_oracle/rules32.py).
 */
import { cformat } from './cformat.ts';
import { armourClass, charAge, charLevel, equipBonus, getStat, maxHp, maxSp, worstCondition, xpNextLevel, CHAR0, CHAR_SIZE } from './rules.ts';
import { g, type Mem } from './rules-mem.ts';
import { statBox, type BoxData, type Print } from './rules7.ts';
import type { ServiceWindow } from './service-windows.ts';

export interface MemberWords {
  /** a string of overlay 7 */
  string(at: number): string;
  /** the string at an address a data-segment pointer table holds */
  pointed(address: number): string;
  /** an award's name */
  award(n: number): string;
  /** an award whose line is made only when two of three quest flags are held */
  flagsAward(n: number): boolean;
  /** what `%8x` prints for a draw list */
  list(disp: number): number;
}

export const PAGE_LIST = -0x2e50, EXCHANGE_LIST = -0x14;
const FRAME_FORMAT = 0xe14, PAGE_FORMAT = 0x22ee, EXCHANGE_FORMAT = 0x274e;
/** the `+` of a protected condition and the empty string, for `+0x102..0x105` (`+0x1DF2`) */
const PLUS = [[0x249e, 0x24a3], [0x24a4, 0x24a9], [0x24aa, 0x24af], [0x24b0, 0x24b5]] as const;

const PAGE_OPEN = [0, 0, 0x140, 0x92, 1, 0x96, 0xffff, 1];
const AWARD_OPEN = [0, 0, 0x140, 0x92, 1, 0x96, 0xfffd, 1];
const EXCHANGE_OPEN = [0x32, 0x70, 0xd8, 0x24, 1, 0x96, 4, 0x18];

const s16 = (v: number) => (v << 16) >> 16;

/** `OV7+0x09AA(now, usual)`: the colour a value is printed in */
export function valueColour(now: number, usual: number): number {
  const a = s16(now), b = s16(usual);
  return a < 1 ? 7 : a > b ? 9 : a === b ? 0x1f : a >= b >> 2 ? 0x1e : 0x0f;
}

const count = (m: Mem, at: number, n: number) => {
  let k = 0;
  for (let i = 0; i < n; i++) if (m.r8(at + i)) k++;
  return k;
};

/** the page's text (`+0x1DF2`): `record` is the member shown, `index` the one whose roster place names the title and the money */
export function pageText(m: Mem, w: MemberWords, record: number, index = record): string {
  const c = g(CHAR0) + record * CHAR_SIZE;
  const name = (disp: number) => w.pointed(m.r32(g(disp)));
  const cond = worstCondition(m, c);
  const days = s16(Math.floor(Math.floor(m.r16(g(-0x1318)) / m.r8(g(-0x1672))) / 3));
  const member = m.r8(g(-0x1670) + index) < 0x14;
  // the routines answer words; those go to `sprintf` without their sign, the two pools with it
  const stat = (k: number) => { const now = getStat(m, c, k, 0); return [valueColour(now, getStat(m, c, k, 1)), now & 0xffff] as const; };
  const pool = (at: number, max: number) => { const now = m.r16(c + at); return [valueColour(now, max), s16(now)] as const; };
  const level = charLevel(m, c), age = charAge(m, c, 0), ac = armourClass(m, c, 0), own = s16(m.r8(c + 0x23));
  let resist = 0;
  for (const kind of [11, 13, 12, 14, 15, 16]) resist += equipBonus(m, c, kind);
  for (let at = 0x107; at <= 0x112; at++) resist += m.r8(c + at);
  let who = '';
  for (let k = 0; k < 24; k++) { const ch = m.r8(c + k); if (!ch) break; who += String.fromCharCode(ch); }
  const plus = PLUS.map(([mark, none], i) => w.string(cond === 0x10 && m.r8(c + 0x102 + i) ? mark : none));
  return cformat(w.string(PAGE_FORMAT), [
    name(-0x4342 + 4 * Number(member)), who,
    name(-0x47ee + 4 * m.r8(c + 0x10)), name(-0x47fa + 4 * m.r8(c + 0x12)), name(-0x4812 + 4 * m.r8(c + 0x11)), name(-0x483e + 4 * m.r8(c + 0x13)),
    ...stat(0), ...stat(5), ...pool(0x126, maxHp(m, c)), xpNextLevel(m, c),
    ...stat(1), ...stat(6), ...pool(0x128, maxSp(m, c)), member ? m.r32(g(-0x1308)) : Math.imul(own, own) * 20,
    ...stat(2), valueColour(age, charAge(m, c, 1)), age & 0xffff, resist, m.r32(g(-0x1304)),
    ...stat(3), valueColour(level, m.r8(c + 0x23)), level & 0xffff, count(m, c + 0x27, 18), days, days === 1 ? 32 : 's'.charCodeAt(0),
    ...stat(4), valueColour(ac, armourClass(m, c, 1)), ac & 0xffff, count(m, c + 0x39, 26),
    m.r8(g(-0x42c0) + cond), name(-0x47d2 + 4 * cond), ...plus,
  ]);
}

export function pageWindow(m: Mem, w: MemberWords, record: number, index = record): ServiceWindow {
  return { open: PAGE_OPEN, texts: [cformat(w.string(FRAME_FORMAT), [w.list(PAGE_LIST), pageText(m, w, record, index)])] };
}

/** the print list of a stat box (`rules7.ts` `statBox`) run through the program's formats: what stands in its buffer */
export function statText(w: MemberWords, prints: readonly Print[], member: { at: number; name: string }): string {
  const buffers = new Map<string, string>();
  const text = (a: number | string): string => typeof a === 'number' ? (a === member.at ? member.name : w.pointed(a))
    : a.startsWith('o') ? w.string(Number(a.slice(1))) : buffers.get(a) ?? '';
  const format = (f: string, args: readonly (number | string)[]) => {
    const kinds = [...f.matchAll(/%[-+]*\d*l?([sudxc%])/g)].map(x => x[1]).filter(k => k !== '%');
    return cformat(f, args.map((a, i) => (kinds[i] === 's' ? text(a) : typeof a === 'number' ? a : 0)));
  };
  for (const [i, [dest, fmt, ...args]] of prints.entries()) {
    if (fmt === 'copy') buffers.set(dest, text(args[0]!));
    else if (fmt === 'award') {
      // `OV7+0x2DC4`: without its two flags the routine writes nothing at all
      const n = Number(args[0]), next = prints[i + 1];
      buffers.set(dest, w.flagsAward(n) && !(next?.[0] === dest && next[1] === 'awardfmt') ? '' : w.award(n));
    }
    else if (fmt === 'awardfmt') buffers.set(dest, format(buffers.get(dest) ?? '', args));
    else buffers.set(dest, format(w.string(fmt), args));
  }
  return buffers.get('out') ?? '';
}

/** each box's height; 13 (skills) and 19 (condition) grow with their lines, 14 (awards) takes the page's place */
const HEIGHTS = [52, 52, 52, 52, 52, 52, 52, 53, 53, 42, 42, 42, 80, 0, 0, 43, 43, 43, 43, 0];

/** the window of stat box `k`; the tables of the boxes' places are the data segment's (`-0x3D09`, `-0x3CF5`) */
export function statWindow(m: Mem, w: MemberWords, data: BoxData, place: number, k: number): ServiceWindow {
  const c = g(CHAR0) + place * CHAR_SIZE;
  let who = '';
  for (let i = 0; i < 24; i++) { const ch = m.r8(c + i); if (!ch) break; who += String.fromCharCode(ch); }
  const text = statText(w, statBox(m, c, k, data), { at: c, name: who });
  if (k === 14) return { open: AWARD_OPEN, texts: [text] };
  const x = m.r8(g(-0x3d09) + k);
  let y = m.r8(g(-0x3cf5) + k), h = HEIGHTS[k]!;
  if (k === 13 || k === 19) {
    let lines = 0;
    if (k === 13) lines = count(m, c + 0x27, 18);
    else {
      // the conditions, the four protections, and the line that says all is well
      lines = count(m, c + 0x113, 16) + count(m, c + 0x102, 4) + Number(worstCondition(m, c) === 0x10);
    }
    if (k === 13) lines = Math.max(1, lines);
    h = lines * 9 + 0x1a;
    y -= ((k === 13 ? lines : lines - 1) >> 1) * 8;
    if (y + h > 0xc7) y = 0xc7 - h;
  }
  return { open: [x, y, 0x8f, h, 1, 0x96, 4, 0x18], texts: [text] };
}

export function exchangeWindow(m: Mem, w: MemberWords): ServiceWindow {
  return { open: EXCHANGE_OPEN, texts: [cformat(w.string(EXCHANGE_FORMAT), [w.pointed(m.r32(g(-0x46b6))), w.list(EXCHANGE_LIST)])] };
}

export interface ReferenceWords {
  /** a string of the root code */
  root(at: number): string;
  pointed(address: number): string;
}
const ROW_FORMAT = 0xa968, REFERENCE_FORMAT = 0xa9cf, ONE_DAY = 0xaa7c, MORE_DAYS = 0xaa7d, ROW = 100;

/**
 * The quick reference (`R+0xA698`): a row a member, composed at 100 bytes times its number as the program does it, so a
 * longer row runs on into the next one's place and is printed with it. Compared with the program on made-up strings
 * (rules_oracle/rules34.py).
 */
export function referenceWindow(m: Mem, w: ReferenceWords): ServiceWindow {
  const count = m.r8(g(-0x1672)), buffer = new Array<string>(9 * ROW).fill('\0');
  const letters = (table: number, i: number, n: number) => {
    const s = w.pointed(m.r32(g(table) + 4 * i));
    return Array.from({ length: n }, (_, k) => s.charCodeAt(k) || 0);
  };
  for (let n = 0; n < count; n++) {
    const c = g(CHAR0) + n * CHAR_SIZE, cond = worstCondition(m, c);
    let who = '';
    for (let k = 0; k < 24; k++) { const ch = m.r8(c + k); if (!ch) break; who += String.fromCharCode(ch); }
    const level = charLevel(m, c) & 0xffff, hp = s16(m.r16(c + 0x126)), sp = s16(m.r16(c + 0x128)), ac = armourClass(m, c, 0) & 0xffff;
    const row = cformat(w.root(ROW_FORMAT), [n * 10 + 24, n + 1, who, ...letters(-0x483e, m.r8(c + 0x13), 3),
      valueColour(level, m.r8(c + 0x23)), level, valueColour(hp, maxHp(m, c)), hp, valueColour(sp, maxSp(m, c)), sp,
      valueColour(ac, armourClass(m, c, 1)), ac, m.r8(g(-0x42c0) + cond), ...letters(-0x47d2, cond, 4)]) + '\0';
    for (let k = 0; k < row.length && n * ROW + k < buffer.length; k++) buffer[n * ROW + k] = row[k]!;
  }
  const all = buffer.join('');
  // all eight places are printed, so what runs over from the last member's row shows again behind it
  const rows = Array.from({ length: 8 }, (_, n) => all.slice(n * ROW, all.indexOf('\0', n * ROW)));
  const days = Math.floor(Math.floor(m.r16(g(-0x1318)) / count) / 3);
  const text = cformat(w.root(REFERENCE_FORMAT), [...rows, m.r32(g(-0x1308)), m.r32(g(-0x1304)), days, w.root(days === 1 ? ONE_DAY : MORE_DAYS)]);
  // with the flag at `-0x35A0`: a frame, and what is under it saved; without it neither (the reference covers the view)
  return { open: m.r16(g(-0x35a0)) ? [0, 0, 0x140, 0x92, 1, 0x11, 0xfffd, 1] : [0, 0, 0x140, 0x92, 1, 0x11, 0xffff, 0xffff], texts: [text] };
}

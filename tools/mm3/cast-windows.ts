/**
 * The casting screen `OV8+0x252E`, the list of spells it opens (`OV4+0xF5B6` with `+0xF178`, casting), and the windows
 * the spells themselves open. Every word is read from the user's executable; compared with the program on made-up
 * strings at every key wait (rules_oracle/rules37.py). Shown, never read by a rule.
 */
import { cformat } from './cformat.ts';
import type { SubScreen } from './fight.ts';
import { detectList, identify } from './rules7.ts';
import { spellCost } from './rules2.ts';
import { maxSp } from './rules.ts';
import { CHAR0, CHAR_SIZE } from './rules.ts';
import { knownSpells, schoolOf, spellOfSchool } from './spellbook.ts';
import { g, type Mem } from './rules-mem.ts';
import type { ServiceWindow } from './service-windows.ts';

export interface CastWords {
  /** a string of the root (0) or of an overlay */
  string(overlay: number, at: number): string;
  /** a string the data segment points at */
  name(disp: number): string;
  /** what stands for a draw list in the text */
  list(disp: number): number;
}

/** the draw lists the windows name: the casting screen's buttons, the elements, the beacon's, the spell list's two */
export const CAST_LIST = -0x31e2, ELEMENT_LIST = -0x3150, BEACON_LIST = -0x31b2, DETECT_LIST = 0x21fe, BOOK_A = -0x32ae, BOOK_B = -0x32d6;
const SPELLS = -0x4a82, COST_WORDS = -0x45aa, DIRECTIONS = -0x47e2, PLACES = -0x4946, MONSTERS = -0x4bea, SPECIALS = -0x45a2;
const FAILED = -0x52a6, BLOCKED = -0x52aa;
/** overlay 8 */
const AT = {
  cast: 0x2d87, element: 0x294, who: 0x3ae, engaged: 0x44e, short: 0x514, row: 0xe22, identify: 0xe44,
  beacon: 0x1297, detect: 0x1629, teleport: 0x1aaa, portal: 0x1d50,
} as const;
/** overlay 4's strings of the list */
const BOOK = { row: 0xf572, none: 0xf582, noCaster: 0xf59f, numbers: 0xfcab, page: 0xfccb, points: 0xfda5 } as const;
/** the head the notice `R+0xBEF6` prints before its text, and the number entry's prompt and echo (`R+0xB6AA`) */
const NOTICE_HEAD = 0xbf76, ENTRY_PROMPT = 0xb7c2, ENTRY_ECHO = 0xb7d0;

/** `R+0x188A`'s eight words */
const COLUMN = [0xe2, 0, 0x5d, 0x92, 1, 0x96, 4, 0x18];
const BOOK_WINDOW = [0x1b, 6, 0xb4, 0x88, 1, 0x96, 0xffff, 1];
const ELEMENT = [0x32, 0x47, 0x84, 0x3a, 1, 0x96, 4, 0x18];
const WHO = [0xe4, 0x6a, 0x5b, 0x28, 1, 0x96, 4, 0x18];
const NOTICE = [0x2a, 0x4c, 0xe0, 0x30, 1, 0x96, 4, 0x18];
const IDENTIFY = [0x14, 0x8e, 0x10e, 0x39, 1, 0x96, 4, 0x18];
const DETECT = [0xe7, 0x30, 0x56, 0x5d, 1, 0x96, 4, 0x18];
const TELEPORT = [0x32, 0x4c, 0xd8, 0x30, 1, 0x96, 4, 0x18];
const PORTAL = [0x48, 0x25, 0xb0, 0x7e, 1, 0x96, 4, 0x18];

const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const memberName = (m: Mem, i: number) => {
  let s = '';
  for (let a = chr(i), k = 0; k < 24 && m.r8(a + k); k++) s += String.fromCharCode(m.r8(a + k));
  return s;
};
const win = (open: number[], ...texts: string[]): ServiceWindow => ({ open, texts });
const spellName = (w: CastWords, spell: number) => w.name(SPELLS + 4 * spell);

/** the casting screen: the member, the spell made ready, its cost and the spell points left */
export function castWindow(m: Mem, w: CastWords, member: number, points?: number): ServiceWindow {
  const c = chr(member), ready = m.r8(c + 0x7b), spell = ready === 0xff ? 77 : ready;
  const cost = spellCost(m, c, spell);
  return win(COLUMN, cformat(w.string(8, AT.cast), [w.list(CAST_LIST), memberName(m, member), spellName(w, spell),
    cost.sp & 0xffff, cost.gems, points ?? m.r16(c + 0x128)]));
}

/**
 * The list of the spells the member knows, ten rows from `page`, the chosen one in the other colour; one line in its
 * place for one with none or who casts nothing. The row numbers are printed only over a list that has rows.
 */
export function bookWindow(m: Mem, w: CastWords, member: number, page: number, chosen: number): ServiceWindow {
  const c = chr(member), places = knownSpells(m, c), school = schoolOf(m, c);
  const rows = places.map(i => {
    const spell = spellOfSchool(m, school, i), cost = spellCost(m, c, spell);
    return cformat(w.string(4, BOOK.row), [spellName(w, spell), cost.sp & 0xffff, cost.gems]);
  });
  const caster = isCaster(m, c);
  if (!caster) rows[0] = w.string(4, BOOK.noCaster);
  else if (!places.length) rows[0] = w.string(4, BOOK.none);
  const lines: (string | number)[] = [];
  for (let k = 0; k < 10; k++) lines.push(page + k === chosen ? 0x1f : 0x1e, rows[page + k] ?? '');
  return win(BOOK_WINDOW, cformat(w.string(4, BOOK.page), [places.length && caster ? w.string(4, BOOK.numbers) : '', w.list(BOOK_A), w.list(BOOK_B),
    memberName(m, member), ...lines, w.string(4, BOOK.points), m.r16(c + 0x128)]));
}

/** `R+0xAC46` answers 0 for the classes with no spells and for a caster whose maximum is nothing */
function isCaster(m: Mem, c: number): boolean {
  const cls = m.r8(c + 0x13);
  return [1, 2, 3, 4, 8, 9].includes(cls) && maxSp(m, c) !== 0;
}

export const elementWindow = (w: CastWords): ServiceWindow => win(ELEMENT, cformat(w.string(8, AT.element), [w.list(ELEMENT_LIST)]));
export const whoWindow = (w: CastWords): ServiceWindow => win(WHO, w.string(8, AT.who));

/** the battle refusal of a spell that only works outside */
export const engagedWindow = (w: CastWords, spell: number): ServiceWindow => win(NOTICE, cformat(w.string(8, AT.engaged), [spellName(w, spell)]));
/** `what`: 1 spell points, 2 gems */
export const shortWindow = (w: CastWords, spell: number, what: number): ServiceWindow =>
  win(NOTICE, cformat(w.string(8, AT.short), [w.name(COST_WORDS - 4 + 4 * what), spellName(w, spell)]));
const notice = (w: CastWords, text: string): ServiceWindow => win(NOTICE, w.string(0, NOTICE_HEAD), text);
export const failedWindow = (w: CastWords): ServiceWindow => notice(w, w.name(FAILED));
export const blockedWindow = (m: Mem, w: CastWords, member: number): ServiceWindow => notice(w, cformat(w.name(BLOCKED), [memberName(m, member)]));

/**
 * The window of Identify Monster: a row for each group in the fight. The program composes each row at 50 bytes times
 * its number, so a longer row is printed again together with what follows it.
 */
export function identifyWindow(m: Mem, w: CastWords): ServiceWindow {
  const buffer = new Array<string>(200).fill('\0');
  for (const [i, f] of (identify(m) ?? []).entries()) {
    if (!f) continue;
    const text = cformat(w.string(8, AT.row), [w.name(MONSTERS + 4 * f.type), f.hp, f.ac, f.attacks, w.name(SPECIALS + 4 * f.special)]) + '\0';
    for (let k = 0; k < text.length; k++) buffer[50 * i + k] = text[k]!;
  }
  const all = buffer.join(''), row = (i: number) => all.slice(50 * i, all.indexOf('\0', 50 * i));
  return win(IDENTIFY, cformat(w.string(8, AT.identify), [row(0), row(1), row(2)]));
}

/** Detect Monster: the little map is a draw list the spell leaves in the program's scratch buffer (`detectDraws`) */
export const detectWindow = (w: CastWords): ServiceWindow => win(DETECT, cformat(w.string(8, AT.detect), [w.list(DETECT_LIST)]));
/** the icons of that map: x, y, flags, frame, the party's arrow last */
export function detectDraws(m: Mem): { x: number; y: number; flags: number; frame: number }[] {
  const list = detectList(m), out = [{ x: 4, y: 0x18, flags: 0, frame: 0 }];
  for (let i = 0; i + 3 < list.length && list[i] !== 0xffff; i += 4) out.push({ x: list[i]!, y: list[i + 1]!, flags: list[i + 2]!, frame: list[i + 3]! });
  return out;
}

export function beaconWindow(m: Mem, w: CastWords): ServiceWindow {
  const c = m.r32(g(0x3270));
  return win(COLUMN, cformat(w.string(8, AT.beacon), [w.list(BEACON_LIST), w.name(PLACES - 4 + 4 * m.r8(c + 0x77)), m.r8(c + 0x78), m.r8(c + 0x79)]));
}

/** Teleport's and Town Portal's number: the window, the entry's prompt, and after each key the digits so far */
export function numberWindow(m: Mem, w: CastWords, spell: number, typed: readonly string[]): ServiceWindow {
  const portal = spell === 53, x = portal ? 0xa0 : 0xc8;
  const head = portal ? cformat(w.string(8, AT.portal), []) : cformat(w.string(8, AT.teleport), [w.name(DIRECTIONS + 4 * m.r8(g(-0x1668)))]);
  return win(portal ? PORTAL : TELEPORT, head, cformat(w.string(0, ENTRY_PROMPT), [x]), ...typed.map(t => cformat(w.string(0, ENTRY_ECHO), [x, t])));
}

/**
 * The windows standing at a wait of the casting screen, the lowest first; null for a screen that is not one of these.
 * A spell cast by the quick action has no casting screen under what it opens.
 */
export function castStack(m: Mem, w: CastWords, s: SubScreen): ServiceWindow[] | null {
  if (s.screen === 'spell') return [castWindow(m, w, s.member)];
  const over = (top: ServiceWindow, under: { member: number; sp: number } | undefined) =>
    under ? [castWindow(m, w, under.member, under.sp), top] : [top];
  switch (s.screen) {
    case 'book': return over(bookWindow(m, w, s.member, s.page, s.chosen), s.under);
    case 'element': return over(elementWindow(w), s.under);
    case 'member': return over(whoWindow(w), s.under);
    case 'number': return over(numberWindow(m, w, s.spell, s.typed), s.under);
    case 'beacon': return over(beaconWindow(m, w), s.under);
    case 'identify': return over(identifyWindow(m, w), s.under);
    case 'detect': return over(detectWindow(w), s.under);
    case 'message': {
      const n = s.note;
      if (!n) return null;
      return over(n.what === 'short' ? shortWindow(w, n.spell, n.which) : n.what === 'engaged' ? engagedWindow(w, n.spell)
        : n.what === 'failed' ? failedWindow(w) : blockedWindow(m, w, n.member), s.under);
    }
    default: return null;
  }
}

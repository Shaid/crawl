/**
 * Abandoned Places 2 (Amiga): the party generator, the separate program `chargen`. It builds 33 ready-made
 * characters from a table and 9-byte names (sixth section of `Gen_xx.txt`), puts four of them in the party,
 * and lets the player change each for another, move ability points and type a name. Checked against its
 * routines (`__tests__/chargen.test.ts`, vectors from `oracle/chargen.py`).
 */
import { CHARACTER_BYTES, FIELD } from './records.ts';

const HUNK = 0x20;
export const TEMPLATES = 33;
export const PARTY = 4;
/** points to spread over the five abilities, and the highest value one can have */
export const POINTS = 100;
export const ABILITY_MAX = 14;
export const NAME_LENGTH = 8;
/** hunk offsets in `chargen` of the tables: the cost of each ability value, three starting words by the word at record 0xE0, the four starting templates, the templates */
export const CHARGEN_TABLES = { cost: 0x5bc, extras: 0x10ec, party: 0x1130, templates: 0x24e4 } as const;
/** record offsets of a template row's ten words */
const ROW = [0, 0x0a, 0x0c, 0x0e, 0x10, 0x12, 0x14, 0xde, 0xe0, 0xdc];

const rd = (b: Uint8Array, o: number): number => (b[o]! << 8) | b[o + 1]!;
const wr = (b: Uint8Array, o: number, v: number): void => { b[o] = (v >>> 8) & 0xff; b[o + 1] = v & 0xff; };

export interface Generator {
  /** the `chargen` program file, or an image with the tables at their places */
  code: Uint8Array;
  templates: Uint8Array[];
}

/** `names`: the sixth section of the user's `Gen_xx.txt`, 9 bytes per template. */
export function generator(code: Uint8Array, names: Uint8Array): Generator {
  const templates = Array.from({ length: TEMPLATES }, (_, i) => {
    const c = new Uint8Array(CHARACTER_BYTES);
    c.set(names.subarray(9 * i, 9 * i + NAME_LENGTH), 2);
    ROW.forEach((o, k) => wr(c, o, rd(code, HUNK + CHARGEN_TABLES.templates + 20 * i + 2 * k)));
    wr(c, 0x27e, 0x1d);
    const extra = HUNK + CHARGEN_TABLES.extras + 8 * rd(c, 0xe0);
    [0x64, 0x8c, 0xb4].forEach((o, k) => wr(c, o, rd(code, extra + 2 * k)));
    return c;
  });
  return { code, templates };
}

/** The sections of a `Gen_xx.txt`: separated by a byte with the high bit set and the one after it. */
export function genSections(text: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i]! < 0x80) continue;
    out.push(text.subarray(from, i));
    from = i + 2;
    i++;
  }
  if (from < text.length) out.push(text.subarray(from));
  return out;
}

export const startingParty = (g: Generator): Uint8Array[] =>
  Array.from({ length: PARTY }, (_, i) => g.templates[rd(g.code, HUNK + CHARGEN_TABLES.party + 2 * i)]!.slice());

/** Replace party member `who` by the previous or next template nobody in the party has. */
export function cycle(g: Generator, party: Uint8Array[], who: number, by: 1 | -1): void {
  const c = party[who]!;
  let n = rd(c, 0);
  for (let guard = 0; guard < TEMPLATES; guard++) {
    n = (n + by + TEMPLATES) % TEMPLATES;
    if (!party.some((o, i) => i !== who && rd(o, 0) === n)) break;
  }
  c.set(g.templates[n]!);
}

/** Points left to spread. */
export function remaining(g: Generator, c: Uint8Array): number {
  let cost = 0;
  for (let a = 0; a < 5; a++) cost += rd(g.code, HUNK + CHARGEN_TABLES.cost + 2 * rd(c, FIELD.abilityBase + 2 * a));
  return ((POINTS - cost) << 16) >> 16;
}

/** Raise or lower ability `a` (0..4): not above 14, not below 0, and not beyond the points. */
export function adjust(g: Generator, c: Uint8Array, a: number, by: 1 | -1): void {
  const at = FIELD.abilityBase + 2 * a, v = rd(c, at);
  if (by < 0) { if (v) wr(c, at, v - 1); return; }
  if (v === ABILITY_MAX) return;
  wr(c, at, v + 1);
  if (remaining(g, c) < 0) wr(c, at, v);
}

/** The party can set out when every character has something in all five abilities. */
export const ready = (party: Uint8Array[]): boolean => party.every((c) => [0, 1, 2, 3, 4].every((a) => rd(c, FIELD.abilityBase + 2 * a) !== 0));

export function nameOf(c: Uint8Array): string {
  let s = '';
  for (let i = 2; i < 2 + NAME_LENGTH && c[i]; i++) s += String.fromCharCode(c[i]!);
  return s.trimEnd();
}
/** A typed name: up to eight characters, padded with spaces. */
export function setName(c: Uint8Array, name: string): void {
  const s = name.replace(/[^0-9A-Za-z ]/g, '').slice(0, NAME_LENGTH).padEnd(NAME_LENGTH, ' ');
  for (let i = 0; i < NAME_LENGTH; i++) c[2 + i] = s.charCodeAt(i);
}

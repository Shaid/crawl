/** A member's inventory page (overlay unit 2d22): a click on one of the eleven places (+0x0a4d with its two lines
 * +0x0980 and +0x0a29), the five values (+0x0000, `070c:000a`) and the page's drawing (+0x03cd, +0x039d, +0x0111,
 * +0x0862, +0x0b8e). Harness: rules_oracle/invpage.py. Page coordinates; the page goes to the screen 112 to the right. */
import { ROW_PLACES } from './inventory.ts';
import { ITEM, ITEMS, RECORD, RECORDS, type ItemKind } from './party.ts';

export interface PageMemory { ds: Uint8Array; fs: Uint8Array }
export type PageOp =
  | { op: 'text'; string: number; x: number; y: number; colour: number; flags: number }
  | { op: 'name'; member: number; x: number; y: number; colour: number; flags: number }
  | { op: 'value'; value: number; x: number; y: number; colour: number; flags: number }
  | { op: 'shape'; shape: number; x: number; y: number }
  | { op: 'icon'; item: number; x: number; y: number }
  | { op: 'fill'; x1: number; y1: number; x2: number; y2: number; colour: number };

/** the eleven places' records from +0x50, the class record's far pointer at +0x13 */
export const WORN = 0x50, PLACES = 11;
const HEADER = 0x3800, BACKDROPS = 0xc21, EMPTY = 0xc2b, PLACE_NAMES = 0xc36, MARKS = 0xc4d;
const LAYOUT = 0x160, LAYOUTS = 0x16a, LAYOUT_SEG = 0x27b1;
/** `ROW_PLACES` is re-exported for callers that lay the page over the row */
export { ROW_PLACES };

const word = (b: Uint8Array, a: number) => b[a]! | (b[a + 1]! << 8);
const long = (b: Uint8Array, a: number) => (word(b, a) | (word(b, a + 2) << 16)) | 0;
const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const rec = (m: number) => RECORDS + m * RECORD;
/** `1aff:0420` */
const scale = (a: number, b: number) => (((a & 0xffff) * (b & 0xffff)) >>> 8) & 0xffff;

/** a word of the member's class record, which lies in the program's image */
export type ClassWord = (member: number, at: number) => number;
export const classFromImage = (g: PageMemory, exe: Uint8Array): ClassWord => (m, at) => {
  const p = HEADER + word(g.fs, rec(m) + 0x15) * 16 + word(g.fs, rec(m) + 0x13) + at;
  return exe[p]! | (exe[p + 1]! << 8);
};

/** 0: might, 1: protection, 2 to 4: the three skills' levels */
export function value(g: PageMemory, m: number, i: number, cls: ClassWord): number {
  const r = rec(m), f = g.fs;
  if (i === 0) {
    let sum = 0;
    for (let k = 0; k < 8; k++) sum = (sum + word(f, r + 0x17 + 2 * k)) & 0xffff;
    // the class's own might stands in for bare hands, and then the addition of +0x4a is left out
    sum = sum ? (sum + word(f, r + 0x4a)) & 0xffff : cls(m, 0x10);
    return scale(scale(sum, cls(m, 2)), word(f, r + 0x46));
  }
  if (i === 1) return scale(scale((word(f, r + 0x37) + word(f, r + 0x4c)) & 0xffff, cls(m, 4)), word(f, r + 0x48));
  if (i <= 4) return (f[r + 0x66 + i - 2]! + f[r + 0x69 + i - 2]!) & 0xffff;
  return 0xffff;
}

export type SlotResult =
  /** the thing in hand does not go there: the program says where it does */
  | { kind: 'wrong'; item: number; lines: number[][] }
  | { kind: 'empty'; lines: number[][] }
  | { kind: 'swap'; taken: number; put: number };

export interface SlotHost {
  kind(n: number): ItemKind | undefined;
  /** `0845:0acf` */
  hold(item: number): void;
  /** `07bc:047f` with flags 0x80 (put on) or 0x100 (taken off) */
  script(member: number, item: number, flags: number): void;
}

/** a click on place `slot` of member `m`'s page; `lines` are the string numbers of what the program says, in order */
export function slotClick(g: PageMemory, m: number, current: number, slot: number, h: SlotHost): SlotResult {
  const held = word(g.ds, 0x8048), worn = (who: number) => rec(who) + WORN + 2 * slot;
  const kind = held ? h.kind(word(g.fs, ITEMS + held * ITEM + 0x0c)) : undefined;
  if (held) {
    const fits = (kind?.[5] ?? 0) | ((kind?.[6] ?? 0) << 8);
    if (!(fits & (1 << slot))) {
      const name = (kind?.[0] ?? 0) | ((kind?.[1] ?? 0) << 8), lines: number[][] = [];
      // only the first place it does go to is named
      const i = [...Array(PLACES).keys()].find(n => fits & (1 << n));
      if (i !== undefined) lines.push([i > 3 ? 0x418b : 0x418a, name, word(g.ds, PLACE_NAMES + 2 * i)]);
      if (!lines.length) lines.push([0x418c, name]);
      return { kind: 'wrong', item: held, lines };
    }
  }
  if (!held && !word(g.fs, worn(current))) return { kind: 'empty', lines: [[word(g.ds, PLACE_NAMES + 2 * slot) + 8]] };
  const taken = word(g.fs, worn(current));
  h.hold(taken);
  g.fs[worn(current)] = held & 0xff; g.fs[worn(current) + 1] = held >> 8;
  // the hand may have been emptied by the thing's own script meanwhile
  if (word(g.ds, 0x8048)) h.script(current, word(g.ds, 0x8048), 0x100);
  if (held) h.script(current, held, 0x80);
  void m;
  return { kind: 'swap', taken, put: held };
}

/** one value's line; `label`: with its name */
function statLine(g: PageMemory, current: number, i: number, label: boolean, v: number, ops: PageOp[]): void {
  const skill = i >= 2, n = skill ? i - 2 : i, y = (skill ? 0x3e : 0x16) + 10 * n;
  const colour = !skill ? 0x9e : word(g.fs, rec(current)) & (0x200 << n) ? 0xfe : 0xb4;
  if (label) ops.push({ op: 'text', string: (skill ? 0x4016 : 0x4014) + n, x: 0x6c, y, colour, flags: 4 });
  ops.push({ op: 'value', value: v, x: 0xc8, y, colour, flags: 6 });
}

/** one of the eleven places: its ground (a silhouette while empty) and the thing in it */
export function drawSlot(g: PageMemory, current: number, slot: number, ops: PageOp[], far: (seg: number, at: number) => number): void {
  const at = (o: number) => far(LAYOUT_SEG, o);
  const layout = at(LAYOUT + 2 * g.fs[rec(current) + 0x0d]!) | (at(LAYOUT + 2 * g.fs[rec(current) + 0x0d]! + 1) << 8);
  const p = LAYOUTS + 22 * layout + 2 * slot;
  let x = s8(at(p)), y = s8(at(p + 1));
  if (x === -1 || y === -1) return;
  const item = word(g.fs, rec(current) + WORN + 2 * slot);
  ops.push({ op: 'shape', shape: item ? (slot < 9 ? 4 : 5) : g.ds[EMPTY + slot]!, x, y });
  if (item) {
    if (slot >= 9) { x -= 5; y -= 5; }
    ops.push({ op: 'icon', item, x: x + 1, y: y + 1 });
  }
}

/** the experience bar of `+0x0b8e` */
function bar(ops: PageOp[], x: number, y: number, w: number, h: number, cur: number, max: number, colour: number): void {
  if (max < 1) return;
  const have = Math.max(0, Math.min(cur, max));
  w--; h--;
  if (!w || !h) return;
  let n = Math.trunc((w * have) / max);
  if (!n && have) n = 1;
  if (n) ops.push({ op: 'fill', x1: x, y1: y, x2: x + n - 1, y2: y + h, colour });
}

/** which backdrop picture (`invent%d.cps`) a member's page stands on */
export function backdrop(g: PageMemory, current: number): number {
  return g.ds[BACKDROPS + Math.abs(s16(word(g.fs, rec(current) + 0x0e)))]!;
}

export function drawPage(g: PageMemory, current: number, cls: ClassWord, far: (seg: number, at: number) => number,
  shapeWidth: (shape: number) => number): PageOp[] {
  const ops: PageOp[] = [{ op: 'name', member: current, x: 0x9d, y: 9, colour: 0xfe, flags: 5 }];
  const r = rec(current);
  for (let i = 0; i < 5; i++) statLine(g, current, i, true, value(g, current, i, cls), ops);
  for (let i = 0; i < PLACES; i++) drawSlot(g, current, i, ops, far);
  ops.push({ op: 'text', string: 0x4033, x: 0xb6, y: 0x67, colour: 0xac, flags: 5 });
  // marks for what ails the member: one shape for each flag that is set, side by side
  let right = 0;
  for (let i = 0; word(g.ds, MARKS + 4 * i); i++) {
    if (!(word(g.fs, r) & word(g.ds, MARKS + 4 * i))) continue;
    const shape = word(g.ds, MARKS + 4 * i + 2);
    ops.push({ op: 'shape', shape, x: 0x6c + right, y: 0x62 });
    right += shapeWidth(shape) + 2;
  }
  const table = (lvl: number) => long(g.fs, 4 * lvl);
  for (let i = 0; i < 3; i++) {
    const lvl = g.fs[r + 0x66 + i]!, base = table(lvl - 1);
    let cur = (long(g.fs, r + 0x6c + 4 * i) - base) | 0, max = (table(lvl) - base) | 0;
    while (max & 0xffff8000) {                           // halved until the span fits a signed word
      max >>= 1;
      const before = cur;
      cur >>= 1;
      if (before && !cur) cur = 1;
    }
    bar(ops, 0x9a, 0x40 + 10 * i, 0x22, 5, s16(cur), s16(max), 0x84);
  }
  return ops;
}

export interface ItemScript {
  /** `0f28:035f`: false when the program has no function of this number */
  start(fn: number): boolean;
  /** the word before the function's start */
  mask(): number;
  setVariable(i: number, v: number): void;
  step(): boolean;
}

/** `07bc:047f`: a kind's own script (in `ITEM.INF`) is run for an item when the function's mask holds the event; an
 * empty hand runs function 3 */
export function runItemScript(g: PageMemory, member: number, item: number, flags: number, a4: number, a5: number,
  kind: (n: number) => ItemKind | undefined, s: ItemScript): void {
  const fn = item ? kind(word(g.fs, ITEMS + item * ITEM + 0x0c))?.[7] ?? 0 : 3;
  if (fn === 0xff || !s.start(fn)) return;
  [flags, member, item, a4, a5].forEach((v, i) => s.setVariable(i, v & 0xffff));
  const mask = s.mask();
  for (let n = 0; n < 20000 && (flags & mask); n++) if (!s.step()) break;
}

const s8word = (v: number) => s8(v) & 0xffff;
const putWord = (f: Uint8Array, a: number, v: number) => { f[a] = v; f[a + 1] = v >> 8; };

/** script function 19 (`0fbe:0677`): one of a member's fields, as worn things' scripts read them */
export function memberField(g: PageMemory, m: number, field: number, i: number): number {
  const f = g.fs, r = rec(m), at = (o: number) => word(f, (r + o) & 0xffff);
  switch (field) {
    case 0: return at(0);
    case 1: return s8word(f[r + 0x0d]!);
    case 5: return at(0x39);
    case 6: return at(0x3b);
    case 7: return at(0x3d);
    case 8: return at(0x3f);
    case 9: return at(0x37);
    case 10: return at(0x50 + 2 * i);
    case 11: return (s8(f[r + 0x66 + i]!) + s8(f[r + 0x69 + i]!)) & 0xffff;
    case 12: return at(0x27 + 2 * i);
    case 13: return i & 0x80 ? at(0x25) : at(0x17 + 2 * i);
    case 14: return s8word(f[r + 0x69 + i]!);
    case 15: return at(0x0e);
    default: return 0;
  }
}

/** script function 20 (`0fbe:079e`): sets one; false for hit points and magic (fields 5 and 7), which the program
 * changes with `0a21:06fd` (`monster-blow.ts` `changePoints`, the caller's part) */
export function setMemberField(g: PageMemory, m: number, field: number, i: number, v: number): boolean {
  const f = g.fs, r = rec(m), put = (o: number) => putWord(f, (r + o) & 0xffff, v);
  switch (field) {
    case 0: put(0); break;
    case 1: f[r + 0x0d] = v; break;
    case 5: case 7: return false;
    case 6: put(0x3b); break;
    case 8: put(0x3f); break;
    case 9: put(0x37); break;
    case 10: put(0x50 + 2 * i); break;
    case 11: f[r + 0x66 + i] = v; break;
    case 12: put(0x27 + 2 * i); break;
    case 13: put(i & 0x80 ? 0x25 : 0x17 + 2 * i); break;
    case 14: f[r + 0x69 + i] = v; break;
  }
  return true;
}

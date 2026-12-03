/**
 * The glyph's rune and the busy word A4+0x1A1A (game-rules 27). Renderer code of S_1, ported for the remake's view:
 *
 *   +0x2D46  the view redraw: clears A4+0x1A1C and **A4+0x1A1A** first, then (view word A4+0x1E5E set) builds the draw list (12-byte entries: kind, sort key, priority,
 *            +4 = depth 0..3, +6 = lateral -1..1, +8 = object; the builder `+0x2E92..+0x343C`, insertion `+0x27D7A`) and walks it (`+0x3440`).
 *   builder  per square, per object of its chain (+0x12 links) with category nibble (byte +4 & 0xF0) 0: type 0x14 / 0x1E -> kind 4; else word +0xA != 0 -> nothing;
 *            else type 0x10 with word +0xC = 1 -> wall pieces; else **kind 0xC** (priority 0x3B). Kinds 4 and 0xC both go to the structure drawer.
 *   +0x224C  the structure drawer (obj, depth, lateral), type 0x10 (+0x231C): word +0xC = 2 -> `+0x21504(depth, lateral)` (a drawn glyph); word +0xC = 3 ->
 *            at depth 1, lateral 0 only: **A4+0x1A1A = obj** (`+0x2348`) and PlayEffect `+0x2558C(word +0x10, byte +7)`; anything else draws nothing.
 *   +0x2558C draws one **group** of a BCSPEED.EFF effect statically: the effect table `+0x2598A` (relocated onto bcdfa entry 6), skip the 4-byte header and `group`
 *            0xFF-terminated record runs, then every 6-byte record (GFK record, frame, PRG offset, x, y, pad) up to the next 0xFF is blitted by `+0x25B06` as a 16 x 16
 *            masked sprite at (x, y) of the screen (offsets A5+0x4D8 / +0x4DA, here 0). No animation, no PRG script: the rune is part of the picture.
 * Harness: `rules_oracle/make_vectors_rune.py` (drawer and group families, `vectors_rune.json.gz`); the builder's subset (which objects reach the drawer at depth 1,
 * lateral 0) is code. A glyph with word +0xC = 3 is otherwise invisible; stepping on it fires it (rules-action.ts `glyphEffect`, which clears the word).
 */
import { A4Mem, stepPos } from './rules-spell';
import { OBJ, CELL } from './rules-spell9';

export interface GlyphRec { c: number; kind: number; b7: number }
/** a call the drawer makes: [S_1 offset, d0, d1] (`+0x2558C` the rune, `+0x21504` the drawn glyph) */
export type DrawerCall = [number, number, number];

/** the structure drawer `+0x224C` on a type-0x10 record: the busy word it writes (null = untouched) and its calls */
export function glyphDrawer(r: GlyphRec, obj: number, depth: number, lateral: number): { busy: number | null; calls: DrawerCall[] } {
  const c = r.c & 0xffff, d = depth & 0xffff, l = lateral & 0xffff;
  if (c === 2) return { busy: null, calls: [[0x21504, d, l]] };
  if (c === 3 && d === 1 && l === 0) return { busy: obj & 0xffff, calls: [[0x2558c, r.kind & 0xffff, r.b7 & 0xff]] };
  return { busy: null, calls: [] };
}

/** PlayEffect `+0x2558C(effect, group)`: the blits of one group, [x, y, GFK record, frame] in order. `bank` = BCSPEED.EFF, `start` = the effect's table offset into it.
 *  A group past the effect's last walks on into the following bytes, as the code does (bytes past the bank read as 0xFF here: the remake stops there) */
export function effectGroup(bank: Uint8Array, start: number, group: number): [number, number, number, number][] {
  const at = (i: number) => (i < bank.length ? bank[i] : 0xff);
  let p = start + 4;
  for (let g = group & 0xffff; g > 0; g--) { while (!(at(p) & 0x80)) p += 6; p += 1; }
  const out: [number, number, number, number][] = [];
  for (let n = 0; !(at(p) & 0x80) && n < 4096; n++, p += 6) out.push([at(p + 3), at(p + 4), at(p), at(p + 1)]);
  return out;
}

/** the busy word and the runes one view redraw leaves (`+0x2D46`: cleared, then set by the drawer for a word-+0xC-3 glyph one square ahead, centre). Last in chain
 *  order wins when a square holds two (hyp: the list's insertion order for equal keys is not traced; the shipped maps have one glyph per square). */
export function renderBusy(a: A4Mem): { busy: number; runes: { obj: number; effect: number; group: number }[] } {
  const [x, y] = stepPos(a.w(0x1742), a.w(0x1740), a.w(0x1744));
  const out = { busy: 0, runes: [] as { obj: number; effect: number; group: number }[] };
  if (x < 0 || y < 0 || x > 63 || y > 63) return out;
  const cell = ((a.w(CELL(x, y)) << 16) | a.w(CELL(x, y) + 2)) >>> 0;
  let id = cell & 0xfff;
  for (let guard = 0; id && guard < 4096; guard++, id = a.w(OBJ(id) + 0x12)) {
    const o = OBJ(id);
    if (a.b(o) & 0x80) continue;                                   // a monster: its own entries (+0x2C16)
    if (a.b(o + 4) & 0xf0) continue;                               // other category branches (not traced for glyphs: hyp)
    const type = a.b(o + 5);
    if (type !== 0x10 || a.w(o + 0xa) !== 0 || a.w(o + 0xc) === 1) continue;
    const r = glyphDrawer({ c: a.w(o + 0xc), kind: a.w(o + 0x10), b7: a.b(o + 7) }, id, 1, 0);
    if (r.busy !== null) { out.busy = r.busy; out.runes.push({ obj: id, effect: r.calls[0][1], group: r.calls[0][2] }); }
  }
  return out;
}

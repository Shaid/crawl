/**
 * The character picker `+0x10852` (S_1), its set-up `+0x100EA` and the overview map pick `+0x3B94` (TELEPORT), ported from the code and checked against the real routines
 * (`rules_oracle/make_vectors_picker.py` -> `vectors_picker.json.gz`, `rules-picker.test.ts`; game-rules 21.8). Pure: A4Mem or plain values, no DOM.
 *
 * Who opens the picker (a census of the absolute `JSR +0x908AA` sites): HEALING `+0x5070(n, text)` (spells 3 / 9 / 53, the scroll's HEALING II line, the healing items
 * 0x84 / 0x86), RESTORE `+0x51DE` (7), CURE POISON `+0x52D6` (5 / 54, the scroll line), CURE DISEASE `+0x540E` (6), the AC buff `+0x54E2(.., text)` (15 / 27),
 * STRENGTH `+0x5710` (20), RAISE DEAD `+0x5CFA` (4, the scroll line, its own set-up), the possession ward `+0x61B0` (the scroll line); and the party reorder
 * (`+0x1017E`, twice, pc-relative). The map pick `+0x3B94` is called by TELEPORT `+0x6AF0` (spell 18 and the scroll line) and by the F5 key (Wizard Sight).
 * Every routine above calls the set-up, then sets its prompt (A4+0x1A00 = the buffer at *(A4-0x7170): two fixed lines and the routine's verb copied to +0x20) and
 * clears A4+0x1A05 before the picker; a pick >= 4 makes it return -2 (CastSpell: no charge spent, +0x4960 only redraws).
 */
import type { A4Mem } from './rules-spell';

const CH = (k: number) => 0x1758 + 0xa8 * k;
const CELL = (x: number, y: number) => -0x37ca + (y << 8) + (x << 2);
const getL = (a: A4Mem, o: number) => ((a.w(o) << 16) | a.w(o + 2)) >>> 0;
const s16 = (v: number) => ((v & 0xffff) ^ 0x8000) - 0x8000;

/** +0x100EA: per screen position k the character in it; alive (hp > 0, signed) -> word A4+0x1A0C+2k = the character, state byte A4+0x1A07+k = 3; else 7 and 0.
 *  A4+0x1A05 = A4+0x1A04 = 1, A4+0x1A06 = 0. Returns the living count. */
export function pickerSetup(a: A4Mem): number {
  let n = 0;
  a.setB(0x1a05, 1); a.setB(0x1a04, 1); a.setB(0x1a06, 0);
  for (let k = 0; k < 4; k++) {
    const ch = a.w(0x1e74 + 2 * k);
    if (a.sw(CH(ch) + 0x4e) > 0) { a.setW(0x1a0c + 2 * k, ch); a.setB(0x1a07 + k, 3); n++; }
    else { a.setW(0x1a0c + 2 * k, 7); a.setB(0x1a07 + k, 0); }
  }
  return n;
}

/** what the picker's loop reads besides the event: the state bytes A4+0x1A07.. (bit 0 = pickable, bit 1 = drawn without the stipple), the hold counter, the key
 *  mode A4+0x1A06 (0 = every key, 2 = only the two turn keys, else none) and the configured turn keys (config block +0x5C / +0x5D) */
export interface PickerState { states: number[]; held: number; keyMode: number; turnKeys: [number, number] }
/** the picker state from the image; `turnKeys` = the configured turn-left / turn-right raw keys (config block +0x5C / +0x5D, outside the A4 image) */
export const pickerStateOf = (a: A4Mem, turnKeys: [number, number]): PickerState => ({ states: [0, 1, 2, 3].map(k => a.b(0x1a07 + k)), held: a.w(0x1756), keyMode: a.b(0x1a06), turnKeys });
export interface PickerCall { off: number; w?: number[] }
/**
 * One event of the picker's loop (+0x10A8A..+0x10B8A): 1 = the tick (+0x8B2, the world runs); 2 = a left press in a region of list A4-0x7200 (mode 4's: the four
 * portraits ids 0-3, the plate id 4, the viewport tail), ignored while the party is held: ids 0-3 pick when that position's state bit 0 is set, 4 cancels, 0x6A is
 * ignored, any other id goes to the viewport handler +0xDC70 when the key mode is 0; 8 = a key: +0xD93E(0) when the key mode is 0, or 2 and the key is one of the two
 * turn keys, and the party is not held; 0x80 = a right press outside every region: cancel; 0x800 timer 1: the key ring +0xD9E0. `pick` = 0..3 / 4, null = stay.
 */
export function pickerEvent(p: PickerState, ev: { code: number; id: number }): { pick: number | null; calls: PickerCall[] } {
  const calls: PickerCall[] = []; let pick: number | null = null;
  switch (ev.code) {
    case 1: calls.push({ off: 0x8b2 }); break;
    case 2:
      if (p.held !== 0) break;
      if (ev.id <= 3) { if (p.states[ev.id] & 1) pick = ev.id; }
      else if (ev.id === 4) pick = 4;
      else if (ev.id !== 0x6a && p.keyMode === 0) calls.push({ off: 0xdc70 });
      break;
    case 8: {
      const key = s16(ev.id);
      const ok = p.keyMode === 0 || (p.keyMode === 2 && (s8(p.turnKeys[0]) === key || s8(p.turnKeys[1]) === key));
      if (ok && p.held === 0) calls.push({ off: 0xd93e, w: [0] });
      break;
    }
    case 0x80: pick = 4; break;
    case 0x800: if (ev.id === 1) calls.push({ off: 0xd9e0 }); break;
    default: break;
  }
  return { pick, calls };
}
const s8 = (v: number) => ((v & 0xff) ^ 0x80) - 0x80;

/** the picker's writes before its loop (+0x1085C..+0x1088A, +0x10A8E): A4+0x1EBA = 1, the mode word 1 when it was not, then 10; A4+0x1E9E = 0. `redraw` = the mode was not 1 */
export function pickerOpen(a: A4Mem): { redraw: boolean } {
  a.setW(0x1eba, 1);
  const redraw = a.w(0x174a) !== 1;
  if (redraw) a.setW(0x174a, 1);
  a.setW(0x174a, 10);
  a.setB(0x1e9e, 0);
  return { redraw };
}
/** after the loop (+0x10B8E..): the mode word 1 (region list A4-0x7652); with a non-zero argument the side panel is redrawn (+0x23736, +0xFDD8(4), the wipe +0x2376C when A4+0x1A05 != 0) */
export function pickerClose(a: A4Mem, arg: number): PickerCall[] {
  a.setW(0x174a, 1);
  if (!arg) return [];
  const c: PickerCall[] = [{ off: 0x23736 }, { off: 0xfdd8, w: [4] }];
  if (a.b(0x1a05) !== 0) c.push({ off: 0x2376c });
  return c;
}

/** the overview's frame (+0x3C16..+0x3CDE): the bounding box of the cells of the party's area (cell bits 16-19) that are not void (bits 20-27 != 0xFF), and the screen origin */
export interface MapFrame { x0: number; y0: number; x1: number; y1: number; ox: number; oy: number; area: number }
export function mapFrame(a: A4Mem): MapFrame {
  const area = getL(a, CELL(a.w(0x1742), a.w(0x1740))) & 0xf0000;
  let x0 = 0x40, y0 = 0x40, x1 = 0, y1 = 0;
  for (let x = 0; x < 0x40; x++) for (let y = 0; y < 0x40; y++) {
    const v = getL(a, CELL(x, y));
    if ((v & 0xf0000) !== area || (v & 0xff00000) === 0xff00000) continue;
    if (x > x1) x1 = x; if (x < x0) x0 = x; if (y > y1) y1 = y; if (y < y0) y0 = y;
  }
  const ox = (0x28 - (((x1 - x0) & 0xffff) >>> 1)) & 0xffff, oy = (0x19 + (((y1 - y0) & 0xffff) >>> 1)) & 0xffff;
  return { x0, y0, x1, y1, ox: s16(ox), oy: s16(oy), area };
}
/** the tiles the overview draws (+0x3CE4..+0x3DC4, +0x1F9FA(col, row, tile)): every square of the frame in the area and not void, tile = cell bits 20-27, at column
 *  ox + dx, row oy - dy (the map's y grows upwards); then the party's arrow, tile 0x11 + facing. One column = 8 hires pixels = 4 low-res, one row = 8 interlaced lines = 4 rows. */
export function mapTiles(a: A4Mem, f = mapFrame(a)): { col: number; row: number; tile: number }[] {
  const out: { col: number; row: number; tile: number }[] = [];
  for (let dy = 0; dy <= ((f.y1 - f.y0) & 0xffff); dy++) for (let dx = 0; dx <= ((f.x1 - f.x0) & 0xffff); dx++) {
    const v = getL(a, CELL((f.x0 + dx) & 0xffff, (f.y0 + dy) & 0xffff));
    if ((v & 0xf0000) !== f.area || (v & 0xff00000) === 0xff00000) continue;
    out.push({ col: s16(dx + f.ox), row: s16(f.oy - dy), tile: (v >>> 20) & 0xff });
  }
  out.push({ col: s16(a.w(0x1742) - f.x0 + f.ox), row: s16(f.oy - (a.w(0x1740) - f.y0)), tile: a.w(0x1744) + 0x11 });
  return out;
}
/** the click (+0x3DFA..+0x3EBC): x = (mouse x >> 2) - ox + x0, y = oy - (mouse y >> 2) + y0 (low-res pixels); (x << 8) | y when 0 < x < 0x3F and 0 < y < 0x3F, else 0 */
export function mapPickAt(f: MapFrame, mx: number, my: number): number {
  const x = s16(((mx & 0xffff) >>> 2) - f.ox + f.x0), y = s16(f.oy - ((my & 0xffff) >>> 2) + f.y0);
  if (x <= 0 || x >= 0x3f || y <= 0 || y >= 0x3f) return 0;
  return ((x << 8) + y) & 0xffff;
}
/** the map pick's last write: the mode word 1 (+0x3E3C) */
export function mapClose(a: A4Mem): void { a.setW(0x174a, 1); }

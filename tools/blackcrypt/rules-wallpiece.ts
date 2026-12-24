/**
 * Wall switches, fountains and special panels in the view (game-rules 37), ported from S_1 (harness: `rules_oracle/make_vectors_wallpiece.py`, `vectors_wallpiece.json.gz`).
 *   +0x2806   kinds 8 / 9, type 0x1D: unless byte +0xB bit 1 is set (hidden), the switch drawer `+0x2040E(gfx, depth, lateral, dir, state word +8)`; dead ahead on the party's
 *             square also the click region 0x6D.
 *   +0x2040E  gfx 0x3D: a small button, only dead ahead at depth 0; 0x3E: depths 0 and 1 on the wall faced; any other (0x3F): the lever, depths 0..2 on the wall faced (a second
 *             piece below it when pressed) and depths 1..3 on the side walls (lateral 0, one drawing for both states).
 *   +0x224C   kinds 4 / 12, type 0x1F, only at depth 1, lateral 0: `+0x25340(word +0xE != 0)` = the header and the fountain or the level's special panel; a panel's
 *             insets `+0x253A6(k)` for each set bit k < 3 of byte +7; a fountain with water (byte +7 != 0) PlayEffect 0x5A group word +0x10 moved right by word +2 - 10, and
 *             A4+0x1A1C = the object (the tick turns its group, `+0x121E`). Then the click region 0x6E.
 * The positions are read from the user's S_1 (`extractWallPieceTables`); none are in this file.
 */
const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;

export interface WallPieceTables {
  /** gfx 0x3D: (x, y), and for the other tilesets */ small: number[][];
  /** gfx 0x3E: [depth 0..1][lateral -1..1] (x, y) bytes, and for the other tilesets; y 0 = not drawn */ button: number[][];
  /** the lever on the wall faced: [depth 0..2][lateral -1..1] (x, y); y < 0 = not drawn */ lever: number[];
  /** how far below it the pressed piece goes, per depth */ below: number[];
  /** the lever on a side wall: [depth 1..3] (x, y) for dir 1, (x, y) for dir 3 */ side: number[];
  /** the 13 levels' tileset index (A5+0x51A): 0 = the first position sets */ tileset: number[];
}
/** descriptor numbers in the table at +0x20D3E = the tileset's button pictures in chunk order */
export const SWITCH_FRAMES = ['secret-button1-out', 'secret-button1-in', 'normal-button1-out', 'normal-button1-in', 'normal-button2-out', 'normal-button2-in', 'special-button1-r', 'special-button1-l',
  'special-button2-r', 'special-button2-l', 'special-button3-r', 'special-button3-l', 'special-button1-rs', 'special-button2-rs', 'special-button3-rs', 'special-button1-ls', 'special-button2-ls', 'special-button3-ls'];

/** read the tables, each through the instruction that uses it; null when the image is not the one the port knows */
export function extractWallPieceTables(s1: Uint8Array): WallPieceTables | null {
  if (s1.length < 0x26000) return null;
  const lea = (at: number, op: number) => (u16(s1, at) === op ? at + 2 + s16(s1, at + 2) : -1);
  const a = lea(0x204a0, 0x43fa), b = lea(0x204aa, 0x43fa), side = lea(0x204fc, 0x43fa), lever = lea(0x2056c, 0x43fa), below = lea(0x20584, 0x43fa), tiles = lea(0x21e8e, 0x41fa);
  if ([a, b, side, lever, below, tiles].some(v => v < 0) || lea(0x2043e, 0x41fa) !== 0x20d3e || u16(s1, 0x2044c) !== 0x303c || s1[0x20450] !== 0x72 || s1[0x20458] !== 0x70 || s1[0x2045a] !== 0x72) return null;
  const bytes = (at: number, n: number) => Array.from(s1.subarray(at, at + n)), words = (at: number, n: number) => Array.from({ length: n }, (_, i) => s16(s1, at + 2 * i));
  return { small: [[u16(s1, 0x2044e), s1[0x20451]], [s1[0x20459], s1[0x2045b]]], button: [bytes(a, 12), bytes(b, 12)], lever: words(lever, 18), below: bytes(below, 3), side: words(side, 12), tileset: words(tiles, 13) };
}

/** one blit of the switch drawer: descriptor number and top-left */
export interface SwitchBlit { desc: number; x: number; y: number }
/** +0x2040E; `alt` = A5+0x51A is not 0 */
export function switchDraw(T: WallPieceTables, gfx: number, depth: number, lateral: number, dir: number, state: number, alt: boolean): SwitchBlit[] {
  if (gfx === 0x3d) { if (depth || lateral || dir) return []; const [x, y] = T.small[alt ? 1 : 0]; return [{ desc: state ? 1 : 0, x, y }]; }
  if (gfx === 0x3e) {
    if (dir || depth > 1) return [];
    const p = depth * 6 + (lateral + 1) * 2, t = T.button[alt ? 1 : 0];
    return t[p + 1] ? [{ desc: 2 + depth * 2 + state, x: t[p], y: t[p + 1] }] : [];
  }
  if (dir === 0) {
    if (depth === 3) return [];
    const p = depth * 6 + (lateral + 1) * 2, x = T.lever[p], y = T.lever[p + 1]; if (y < 0) return [];
    const out = [{ desc: 6 + depth * 2, x, y }]; if (state) out.push({ desc: 7 + depth * 2, x, y: y + T.below[depth] });
    return out;
  }
  if (dir === 2 || lateral || depth < 1) return [];
  const p = (depth - 1) * 4 + (dir === 3 ? 2 : 0);
  return [{ desc: (dir === 3 ? 15 : 12) + depth - 1, x: T.side[p], y: T.side[p + 1] }];
}

export interface PanelDraw { /** false = the fountain */ panel: boolean; insets: number[]; water: { effect: number; group: number; dx: number } | null }
/** what +0x224C draws for a type-0x1F record */
export function panelDraw(rec: { w2: number; b7: number; wE: number; w10: number }, depth: number, lateral: number): PanelDraw | null {
  if (depth !== 1 || lateral !== 0) return null;
  if (rec.wE) return { panel: true, insets: [0, 1, 2].filter(k => (rec.b7 >> k) & 1), water: null };
  return { panel: false, insets: [], water: rec.b7 ? { effect: 0x5a, group: rec.w10, dx: ((rec.w2 - 10) << 16) >> 16 } : null };
}

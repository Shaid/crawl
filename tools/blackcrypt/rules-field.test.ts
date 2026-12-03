import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFieldTables, fieldDrawer, structureRoute, pieceBlits, blitPixels, piecePixels, bandColour, fieldsInView, fieldFrame, type FieldTables, type Blit } from './rules-field';
import { A4Mem } from './rules-spell';
import { OBJ, CELL } from './rules-spell9';

// Harness: rules_oracle/vectors_field.json.gz (make_vectors_field.py: +0x21504 / +0x214F4 with the piece blitter hooked, the structure drawer's routing, the piece blitter's
// registers captured at every BLTSIZE write; numbers only). The drawer cases need the piece table from the user's S_1 and skip without it. game-rules 29.
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_field.json.gz'))).toString()) as {
  planes: number[];
  drawer: { entry: number; depth: number; lat: number; pre: [number, number]; after: [number, number]; calls: number[][] }[];
  route: { type: number; c: number; w10: number; a: number; depth: number; lat: number; calls: number[] }[];
  piece: { x: number; y: number; h: number; colour: number; blits: number[][] }[];
};
const s1Path = [resolve(here, '../../build/cache/blackcrypt/bcdft_decompressed.bin'), resolve(here, '../../data/blackcrypt/extracted/bcdft_decompressed.bin')].find(p => existsSync(p));
const T: FieldTables | null = s1Path ? extractFieldTables(new Uint8Array(readFileSync(s1Path))) : null;
const drawerOk = (Tx: FieldTables, mutate?: (r: ReturnType<typeof fieldDrawer>, c: (typeof V.drawer)[number]) => void) => V.drawer.every(c => {
  const r = fieldDrawer(Tx, c.depth, c.lat, c.entry === 0x214f4); mutate?.(r, c);
  return JSON.stringify(r.calls) === JSON.stringify(c.calls) && (r.f4df ?? c.pre[0]) === c.after[0] && r.f4e0 === c.after[1];
});
const FIELD_CALLS = new Set([0x21504, 0x214f4, 0x251fe]);

describe('the magic field / teleporter drawer (+0x21504 / +0x214F4), game-rules 29', () => {
  it('the vectors are numbers only, every family present', () => {
    expect(V.drawer.length).toBe(48); expect(V.route.length).toBeGreaterThanOrEqual(200); expect(V.piece.length).toBeGreaterThanOrEqual(300);
    expect(V.piece.every(p => p.blits.length === 12)).toBe(true);
  });
  it.skipIf(!T)('every drawer case: the piece calls (x, y, height, colour) and the A5 bytes +0x4DF / +0x4E0 are the routine\'s', () => {
    for (const c of V.drawer) {
      const r = fieldDrawer(T!, c.depth, c.lat, c.entry === 0x214f4);
      expect(r.calls, JSON.stringify(c)).toEqual(c.calls);
      expect([r.f4df ?? c.pre[0], r.f4e0]).toEqual(c.after);
    }
  });
  it.skipIf(!T)('null controls: lateral mirrored, or +0x214F4 leaving A5+0x4E0 clear, disagree', () => {
    expect(drawerOk(T!)).toBe(true);
    expect(drawerOk(T!, (r, c) => { r.calls = fieldDrawer(T!, c.depth, -c.lat, c.entry === 0x214f4).calls; })).toBe(false);
    expect(drawerOk(T!, r => { r.f4e0 = 0; })).toBe(false);
  });
  it('every route case: which drawer +0x224C calls for a type-0x10 / 0x12 record (word +0xA is the builder\'s test, not the drawer\'s)', () => {
    for (const c of V.route) expect(structureRoute(c.type, c.c, c.w10), JSON.stringify(c)).toEqual(c.calls.filter(o => FIELD_CALLS.has(o)));
    // null control: the teleporter read from word +0xC like the field
    expect(V.route.every(c => JSON.stringify(c.type === 0x12 ? ((c.c & 0xffff) === 1 ? [0x214f4] : []) : structureRoute(c.type, c.c, c.w10)) === JSON.stringify(c.calls.filter(o => FIELD_CALLS.has(o))))).toBe(false);
  });
  it('every piece case: the 12 blits of +0x21236 (BLTCON0 / 1, masks, destination, size, modulos, B and A data) are the routine\'s', () => {
    for (const c of V.piece) expect(pieceBlits(c.x, c.y, c.h, c.colour, V.planes), JSON.stringify(c)).toEqual(c.blits);
  });
  it('null controls: the shift taken from x >> 3, or the full height in one blit, disagree', () => {
    const bad1 = (c: (typeof V.piece)[number]) => pieceBlits(c.x, c.y, c.h, c.colour, V.planes).map(b => [((c.x >> 3) & 15) << 12 | 0x3ca, ...b.slice(1)] as Blit);
    const bad2 = (c: (typeof V.piece)[number]) => pieceBlits(c.x, c.y, c.h * 2, c.colour, V.planes);
    expect(V.piece.every(c => JSON.stringify(bad1(c)) === JSON.stringify(c.blits))).toBe(false);
    expect(V.piece.every(c => JSON.stringify(bad2(c)) === JSON.stringify(c.blits))).toBe(false);
  });
  it('the blitter rule: a piece is a 16 x height checkerboard starting at x (also at an odd byte, x = 124)', () => {
    for (const x of [0, 32, 68, 124]) {
      const px = piecePixels(x, 26, 48, 51);
      expect(px.length).toBe(16 * 48 / 2);
      expect(Math.min(...px.map(p => p[0]))).toBe(x); expect(Math.max(...px.map(p => p[0]))).toBe(x + 15);
      expect(Math.min(...px.map(p => p[1]))).toBe(26); expect(Math.max(...px.map(p => p[1]))).toBe(26 + 47);
      expect(px.every(([a, b]) => ((a - x + b - 26) & 1) === 0)).toBe(true);   // even rows from x, odd rows from x + 1
    }
    // null control: with the last-word mask ignored the span runs on into the next word
    const b = pieceBlits(68, 0, 2, 19, [0, 0, 0, 0, 0, 0])[0]; b[3] = 0xffff; expect(blitPixels(b, 0).length).toBeGreaterThan(8);
  });
  it('the copper band: 25 bands from the depth\'s line, the colour cycle advancing one entry per vertical blank (synthetic tables)', () => {
    const S: FieldTables = { pieces: [], band: [{ line: 0x33, step: 4 }, { line: 0x3d, step: 3 }, { line: 0x42, step: 2 }], bands: 25, register: 19, diw: 0x2c, seq: [3, 2], colours: [Array.from({ length: 40 }, (_, i) => i), Array.from({ length: 40 }, (_, i) => 100 + i)] };
    expect(bandColour(S, 1, false, 0, 6)).toBeNull();            // line 0x32: above the band
    expect(bandColour(S, 1, false, 0, 7)).toBe(3);               // first band, cycle entry 0 = 3
    expect(bandColour(S, 1, false, 1, 11)).toBe(2 + 1);          // next blank, second band
    expect(bandColour(S, 1, true, 0, 199)).toBe(100 + 3 + 24);   // past the last band: the last
    expect(bandColour(S, 3, false, 0, 0x42 - 0x2c + 5)).toBe(3 + 2);
  });
});

describe('the fields in the view (builder subset code, occlusion hyp)', () => {
  const world = () => {
    const a = new A4Mem(); a.setW(0x1742, 10); a.setW(0x1740, 10); a.setW(0x1744, 2);    // at (10, 10) facing direction 2 (y - 1; a right turn is direction 3, x - 1, so the left is x + 1)
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { a.setW(CELL(x, y), 0x0ff0); a.setW(CELL(x, y) + 2, 0); }
    const put = (x: number, y: number, id: number, type: number, c: number, w10: number) => { a.setW(CELL(x, y) + 2, (a.w(CELL(x, y) + 2) & 0xf000) | id); const o = OBJ(id); a.setB(o + 5, type); a.setW(o + 0xc, c); a.setW(o + 0x10, w10); a.setW(o + 0x12, 0); };
    return { a, put };
  };
  it('a field two ahead, a teleporter ahead-left; the nearest is drawn last; a wall in between hides the field (null control: without it, it shows)', () => {
    const { a, put } = world();
    put(10, 8, 5, 0x10, 2, 0); put(11, 9, 6, 0x12, 0, 1); put(9, 9, 7, 0x12, 0, 2);   // the stairs at (9, 9) are not a field
    expect(fieldsInView(a).map(f => [f.depth, f.lateral, f.alt, f.obj])).toEqual([[2, 0, false, 5], [1, -1, true, 6]]);
    const c = CELL(10, 9) + 2; a.setW(c, a.w(c) | 0x4000);    // a wall on the facing side (0x1000 << 2) of the square ahead
    expect(fieldsInView(a).map(f => f.obj)).toEqual([6]);
    const c0 = CELL(10, 10) + 2; a.setW(c0, a.w(c0) | 0x2000);   // the party's own left wall (side 1) hides the teleporter ahead-left
    expect(fieldsInView(a)).toEqual([]);
  });
  it('one frame: the pixels of every piece in the band colour of the last field drawn (synthetic tables)', () => {
    const S: FieldTables = { pieces: Array.from({ length: 9 }, (_, i) => ({ h: 4, colour: i >= 6 ? 51 : 19, y: 10, xs: [i * 16] })), band: [{ line: 0x33, step: 4 }, { line: 0x3d, step: 3 }, { line: 0x42, step: 2 }], bands: 25, register: 19, diw: 0x2c, seq: [0], colours: [Array.from({ length: 30 }, () => 0x8a4), Array.from({ length: 30 }, () => 0x48f)] };
    const px = fieldFrame(S, [{ depth: 3, lateral: 0, alt: false, obj: 1 }, { depth: 1, lateral: 0, alt: true, obj: 2 }], 0, () => 0xfff);
    expect(px.length).toBe(2 * 8 * 4 / 2 * 2);
    expect(new Set(px.filter(p => p.x >= 16 * 7).map(p => p.rgb))).toEqual(new Set([0x247]));   // depth 3: colour 51 = half of the teleporter band's 0x48F
    expect(new Set(px.filter(p => p.x < 32).map(p => p.rgb))).toEqual(new Set([0x48f]));
  });
});

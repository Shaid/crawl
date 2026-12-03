import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFloorItemTables, cornerDraw, alcoveDraw, alcoveDir, cornerRoute, cornerEnqueue, resetCounters, darkCell, clearBlits, floorItemsInView, viewCleared, ALCOVE_TYPES,
  type FloorItemTables } from './rules-flooritem';
import { A4Mem } from './rules-spell';
import { OBJ, CELL } from './rules-spell9';

// Harness: rules_oracle/vectors_flooritem.json.gz (make_vectors_flooritem.py: +0x2A0E -> +0x21C84 and +0x2806 -> +0x218FA with the sprite blit +0x24BAE hooked, the corner
// enqueue +0x2B86 with AddRenderItem hooked, the list reset and the dark gate run mid-function, the view clear's blitter registers; numbers only). The drawer cases need the
// tables from the user's S_1 and skip without it. game-rules 33.
const here = dirname(fileURLToPath(import.meta.url));
type Call = number[];
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_flooritem.json.gz'))).toString()) as {
  planes: number[];
  corner: { gfx: number; type: number; w2: number; depth: number; lat: number; dir: number; cnt: number[]; calls: Call[]; after: number[] }[];
  alcove: { gfx: number; type: number; b4: number; facing: number; depth: number; lat: number; pre: number; calls: Call[]; after: number }[];
  enqueue: { dir: number; facing: number; depth: number; lat: number; key: number; calls: number[][] }[];
  reset: { mirror: number; w496: number; after: number[]; w498: number; w494: number }[];
  dark: { cell: number; light: number; calls: number[][] }[];
  clear: { d0: number; blits: number[][] }[];
};
const s1Path = [resolve(here, '../../build/cache/blackcrypt/bcdft_decompressed.bin'), resolve(here, '../../data/blackcrypt/extracted/bcdft_decompressed.bin')].find(p => existsSync(p));
const T: FloorItemTables | null = s1Path ? extractFloorItemTables(new Uint8Array(readFileSync(s1Path))) : null;
const BLIT = 0x24bae;
const blitsOf = (calls: Call[]) => calls.filter(c => c[0] === BLIT).map(c => c.slice(1));

/** the port's view of a corner case: the blits and the counters after */
const cornerPort = (Tx: FloorItemTables, c: (typeof V.corner)[number], draw = cornerDraw) => {
  const cnt = Uint8Array.from(c.cnt);
  const route = cornerRoute(c.type, c.dir);
  const b = route === 'item' ? draw(Tx, c.gfx, c.depth, c.lat, c.dir, cnt) : null;
  return { blits: b ? [[b.x, b.y, b.group * 3 + b.size]] : [], after: Array.from(cnt) };
};
const alcovePort = (Tx: FloorItemTables, c: (typeof V.alcove)[number], gate = (dir: number, depth: number) => dir === 0 && depth < 3) => {
  if (ALCOVE_TYPES.has(c.type) || !gate(alcoveDir(Tx, c.b4, c.facing), c.depth)) return { blits: [] as number[][], after: c.pre };
  const r = alcoveDraw(Tx, c.gfx, c.depth, c.lat, c.pre);
  return { blits: r.blit ? [[r.blit.x, r.blit.y, r.blit.group * 3 + r.blit.size]] : [], after: r.w498 };
};

describe('the floor-item drawers (+0x21C84 corner, +0x218FA alcove), game-rules 33', () => {
  it('the vectors are numbers only, every family present', () => {
    expect(V.corner.length).toBe(600); expect(V.alcove.length).toBe(400); expect(V.enqueue.length).toBe(300); expect(V.dark.length).toBe(200);
    expect(V.corner.filter(c => blitsOf(c.calls).length).length).toBeGreaterThan(200);
    expect(V.alcove.filter(c => blitsOf(c.calls).length).length).toBeGreaterThan(50);
  });
  it.skipIf(!T)('every corner case: the blit (x, y, record) and the 48 scatter counters after are the routine\'s; door types never reach the blit', () => {
    for (const c of V.corner) {
      const r = cornerPort(T!, c);
      expect(r.blits, JSON.stringify({ ...c, cnt: undefined })).toEqual(blitsOf(c.calls));
      expect(r.after).toEqual(c.after);
      if (c.type === 0x22 || c.type === 0x0f) expect(blitsOf(c.calls)).toEqual([]);
    }
  });
  it.skipIf(!T)('null controls: no scatter, the lateral mirrored, or the sprite size taken from the depth alone disagree', () => {
    const ok = (draw: typeof cornerDraw) => V.corner.every(c => JSON.stringify(cornerPort(T!, c, draw).blits) === JSON.stringify(blitsOf(c.calls)));
    expect(ok(cornerDraw)).toBe(true);
    expect(ok((t, g, d, l, dir, cnt) => { const b = cornerDraw(t, g, d, l, dir, cnt); if (b) { const s = cnt[d * 12 + (l + 1) * 4 + dir]; b.x -= t.scatter[2 * s]; b.y -= t.scatter[2 * s + 1]; } return b; })).toBe(false);
    expect(ok((t, g, d, l, dir, cnt) => cornerDraw(t, g, d, -l, dir, cnt))).toBe(false);
    expect(ok((t, g, d, l, dir, cnt) => cornerDraw({ ...t, vd: t.vd.map((_, i) => Math.min(2, i >> 2)) }, g, d, l, dir, cnt))).toBe(false);
  });
  it.skipIf(!T)('every alcove case: dir 0 and depth < 3 reach +0x218FA; the blit and A5+0x498 are the routine\'s', () => {
    for (const c of V.alcove) {
      const r = alcovePort(T!, c);
      expect(r.blits, JSON.stringify(c)).toEqual(blitsOf(c.calls));
      expect(r.after).toBe(c.after);
    }
  });
  it.skipIf(!T)('null controls: the item drawn on every wall (no dir gate), or the scatter on every depth, disagree', () => {
    const ok = (p: (c: (typeof V.alcove)[number]) => { blits: number[][]; after: number }) => V.alcove.every(c => JSON.stringify(p(c)) === JSON.stringify({ blits: blitsOf(c.calls), after: c.after }));
    expect(ok(c => alcovePort(T!, c))).toBe(true);
    expect(ok(c => alcovePort(T!, c, (_d, depth) => depth < 3))).toBe(false);
    expect(ok(c => { const r = alcovePort(T!, { ...c, depth: c.depth }); if (c.depth > 0 && r.blits.length) r.blits[0][1] += T!.scatter[2 * 8 + 1]; return r; })).toBe(false);
  });
  it('every enqueue case: kind = (corner + 4 - facing) & 3, priority 0x46 / 0x32, the near corners of the own square skipped', () => {
    for (const c of V.enqueue) {
      const e = cornerEnqueue(c.dir, c.facing, c.depth);
      expect(e ? [[e.kind, c.key, e.prio]] : [], JSON.stringify(c)).toEqual(c.calls.map(k => k.slice(0, 3)));
    }
    // null control: no own-square gate
    expect(V.enqueue.every(c => c.calls.length === 1)).toBe(false);
  });
  it('the list reset: 48 counters = 0, or 4 with any mirror flag; A5+0x498 = 0, A5+0x494 = A5+0x496', () => {
    for (const c of V.reset) {
      const r = resetCounters(c.mirror);
      expect(Array.from(r.counters)).toEqual(c.after); expect(r.w498).toBe(c.w498); expect(c.w494).toBe(c.w496);
    }
    expect(V.reset.some(c => c.mirror && c.after[0] === 4) && V.reset.some(c => !c.mirror && c.after[0] === 0)).toBe(true);
  });
});

describe('the dark square: the view clear after the list (+0x35AE, +0x230A0)', () => {
  it('every dark case: the clear runs exactly when the party square has cell bit 29 and the light counter is 0', () => {
    for (const c of V.dark) expect(c.calls.length === 1 && c.calls[0][1] === 0, JSON.stringify(c)).toBe(darkCell(c.cell) && c.light === 0);
    expect(V.dark.filter(c => c.calls.length).length).toBeGreaterThan(10);
    // null controls: the light counter ignored, or bit 31 (the water re-tint) read instead
    expect(V.dark.every(c => (c.calls.length === 1) === darkCell(c.cell))).toBe(false);
    expect(V.dark.every(c => (c.calls.length === 1) === (((c.cell >>> 31) & 1) === 1 && c.light === 0))).toBe(false);
  });
  it('the clear: six blits of D = 0 over 13 words x 140 rows, modulo 14, at each plane\'s start (the 208 x 140 view)', () => {
    expect(clearBlits(V.planes)).toEqual(V.clear[0].blits);
    expect(clearBlits(V.planes.map(p => p + 40))).not.toEqual(V.clear[0].blits);
  });
  it('viewCleared reads the party square and A4+0x1754 (null control: a lit square)', () => {
    const a = new A4Mem(); a.setW(0x1742, 5); a.setW(0x1740, 7); a.setW(CELL(5, 7), 0x2000); a.setW(0x1754, 0);
    expect(viewCleared(a)).toBe(true);
    a.setW(0x1754, 120); expect(viewCleared(a)).toBe(false);
    a.setW(0x1754, 0); a.setW(CELL(5, 7), 0x0ff0); expect(viewCleared(a)).toBe(false);
  });
});

describe('the floor items of the view (builder order: code; the drawers: harness)', () => {
  const S: FloorItemTables = {
    groups: Array.from({ length: 512 }, (_, g) => (g < 10 ? g : 0xff)),
    corner: Array.from({ length: 96 }, (_, i) => (i & 1 ? 100 + (i >> 1) : 10 * (i >> 1))),
    vd: [0, 0, 0, 0, 1, 1, 0, 0, 2, 2, 1, 1, 0, 0, 2, 2], reg: Array.from({ length: 768 }, () => 0),
    scatter: [0, 0, -1, 1, 1, -1, 1, 1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1], anchor: Array.from({ length: 18 }, (_, i) => (i & 1 ? 50 : 7)), bit: [0x80, 5, 6, 0x80, 7, 0x80, 0x80, 0x80, 8, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80],
  };
  const world = () => {
    const a = new A4Mem(); a.setW(0x1742, 10); a.setW(0x1740, 10); a.setW(0x1744, 0);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { a.setW(CELL(x, y), 0x0ff0); a.setW(CELL(x, y) + 2, 0); }
    const put = (x: number, y: number, ids: { id: number; gfx: number; b4: number; type?: number }[]) => {
      a.setW(CELL(x, y) + 2, ids[0].id);
      ids.forEach((o, k) => { const p = OBJ(o.id); a.setW(p, o.gfx); a.setB(p + 4, o.b4); a.setB(p + 5, o.type ?? 1); a.setW(p + 0x12, ids[k + 1]?.id ?? 0); });
    };
    return { a, put };
  };
  it('the own square: the far corners only, drawn front-left before back items, the second item on a corner scattered one step further', () => {
    const { a, put } = world();
    // facing 0: corner 0 (W+N, 0x90) is front-left, 1 (0x30) front-right, 2 (0x60) back-right, 3 (0xC0) back-left
    put(10, 10, [{ id: 3, gfx: 1, b4: 0x90 }, { id: 4, gfx: 2, b4: 0x60 }, { id: 5, gfx: 3, b4: 0x90 }]);
    const d = floorItemsInView(S, a);
    expect(d.map(k => [k.obj, k.dir])).toEqual([[3, 0], [5, 0]]);
    // dir 0 of (0, 0): P index 4 -> (40, 104); scatter 8 then 7
    expect(d.map(k => [k.x, k.y])).toEqual([[40 + 0, 104 - 1], [40 + 0, 104 + 1]]);
    // null control: the mirror flag starts the counters at 4
    expect(floorItemsInView(S, a, 4).map(k => [k.x, k.y])).toEqual([[40 + 1, 104 + 1], [40 + 1, 104 - 1]]);
  });
  it('a square ahead: near corners after far ones; turning the party turns the corners', () => {
    const { a, put } = world();
    put(10, 11, [{ id: 3, gfx: 1, b4: 0x60 }, { id: 4, gfx: 2, b4: 0x90 }]);   // facing 0 steps y + 1
    expect(floorItemsInView(S, a).map(k => [k.obj, k.depth, k.lateral, k.dir])).toEqual([[4, 1, 0, 0], [3, 1, 0, 2]]);
    a.setW(0x1744, 2); a.setW(0x1740, 12);   // from (10, 12) facing 2: the same square is ahead again, the corners rotate by two
    expect(floorItemsInView(S, a).map(k => [k.obj, k.dir])).toEqual([[3, 0], [4, 2]]);
  });
  it('an item in the alcove the party faces (one wall bit) is drawn at the anchor; on another wall it is not', () => {
    const { a, put } = world();
    put(10, 10, [{ id: 3, gfx: 4, b4: 0x10 }]);   // the N wall bit, facing 0
    expect(floorItemsInView(S, a).map(k => [k.x, k.y, k.size])).toEqual([[7, 50 - 1, 0]]);
    a.setW(0x1744, 1);
    expect(floorItemsInView(S, a)).toEqual([]);
  });
});

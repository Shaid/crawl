/**
 * The door slide (door-anim.ts): script stepping, the leaf-slice / stencil geometry against a direct emulation of the game's three blits, the frame clock and the
 * view-list rewrite. Pure tests run anywhere; the retail checks need the user's decompressed S_1 (`build/cache/blackcrypt`) and tilesets (`data/blackcrypt/amiga`),
 * and the headless frames the generated assets too (skipped cleanly otherwise); frames go to `build/bc-door/` (gitignored: retail art).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DrawItem } from '@seer-project/dungeon';
import { parseDoorScript, leafItems, DoorSlide, withoutFrontLeaf, stencilBit, type DoorAnimTable } from './door-anim';
import { extractDoorAnim, slot0C, CHUNK_DIRS } from './door-anim-build';
import { slideSkipped } from './live-play';

/** the game's blits on a 1-bit "leaf shows here" plane of the 80x92 rect: restore (all 0), leaf with its own mask from row 92 - rows, stencil puts the background back */
function emulate(mask: (x: number, y: number) => boolean, rows: number, stencil: ArrayLike<number> | null, row0: number, nStencil: number, w = 80, h = 92) {
  const s = new Uint8Array(w * h);
  for (let r = 0; r < rows; r++) for (let x = 0; x < w; x++) if (mask(x, h - rows + r)) s[r * w + x] = 1;
  if (stencil) for (let r = 0; r < nStencil; r++) for (let x = 0; x < w; x++) if (stencilBit(stencil, x, row0 + r)) s[r * w + x] = 0;
  return s;
}
/** what a list of leaf items paints, with the same mask as their bank (frame at (fx, fy) in the bank) */
function paint(items: DrawItem[], mask: (x: number, y: number) => boolean, fx: number, fy: number, dx: number, dy: number, w = 80, h = 92) {
  const s = new Uint8Array(w * h);
  for (const it of items) for (let j = 0; j < it.srcH!; j++) for (let i = 0; i < it.srcW!; i++) {
    if (!mask(it.srcX! - fx + i, it.srcY! - fy + j)) continue;
    const x = it.destX - dx + i, y = it.destY - dy + j; if (x >= 0 && y >= 0 && x < w && y < h) s[y * w + x] = 1;
  }
  return s;
}
const same = (a: Uint8Array, b: Uint8Array) => a.every((v, i) => v === b[i]);

describe('door script stepping (+0x262F4..+0x26426, pure)', () => {
  it('steps, a sound marker (marker >= 0) before the next step, end on a negative marker', () => {
    expect(parseDoorScript([5, 3, 0xff, 0x00, 7, 0xff, 0xff])).toEqual({ rows: [5, 3, 7], soundBefore: [2], bytes: 7 });
    expect(parseDoorScript([0, 0xff, 0xff])).toEqual({ rows: [0], soundBefore: [], bytes: 3 });
  });
  it('only the signs of the marker bytes are tested; after a sound a negative byte ends with no further marker', () => {
    expect(parseDoorScript([2, 0x80, 0x7f, 4, 0xff, 0xfe])).toEqual({ rows: [2, 4], soundBefore: [1], bytes: 6 });
    expect(parseDoorScript([1, 0xff, 0x00, 0xff, 9])).toEqual({ rows: [1], soundBefore: [1], bytes: 4 });
  });
  it('null control: the first byte is a step even when it is 0, and an unterminated script throws', () => {
    expect(parseDoorScript([0, 0, 0, 0xff, 0x80]).rows).toEqual([0, 0, 0]);
    expect(() => parseDoorScript([1, 2, 3])).toThrow(/ran off/);
  });
});

describe('leaf slice + stencil geometry (pure)', () => {
  // a synthetic arch: the leaf is solid except its top-left / top-right corners cut by a 1-px-per-row slope; the stencil is set over the cut, one row per row
  const leafMask = (x: number, y: number) => x >= Math.max(0, 10 - y) && x < 80 - Math.max(0, 10 - y);
  const stencil = new Array(320).fill(0);
  for (let r = 0; r < 32; r++) for (let x = 0; x < 80; x++) if (r < 9 || x < 14 - (r - 9) || x >= 66 + (r - 9)) stencil[r * 10 + (x >> 3)] |= 0x80 >> (x & 7);
  const frame = { x: 300, y: 40, w: 80, h: 92 };
  const run = (rows: number, st: number[] | null) => leafItems({ bank: 'b', frame, frameName: 'door-type0-1', rows, destX: 64, destY: 18, stencil: st, stencilRow0: 9, stencilRows: 23 });
  it('the drawn pixels equal the game\'s restore + leaf + stencil blits at every step height', () => {
    for (const rows of [1, 2, 5, 22, 23, 24, 40, 65, 91, 92]) {
      const got = paint(run(rows, stencil), (x, y) => leafMask(x, y), frame.x, frame.y, 64, 18);
      expect(same(got, emulate(leafMask, rows, stencil, 9, 23)), `rows ${rows}`).toBe(true);
    }
  });
  it('the slice is the BOTTOM rows of the leaf, drawn from the top of the doorway', () => {
    const it0 = run(40, null);
    expect(it0).toHaveLength(1);
    expect(it0[0]).toMatchObject({ srcX: 300, srcY: 40 + 92 - 40, srcW: 80, srcH: 40, destX: 64, destY: 18, depth: -1, blend: 'mask' });
  });
  it('null controls: 0 rows draws nothing; a blank stencil (bcdfx/bcdfy) is one block; without the stencil the arch corners spill', () => {
    expect(run(0, stencil)).toEqual([]);
    expect(run(60, new Array(320).fill(0))).toHaveLength(1);
    const spill = paint(run(30, null), leafMask, frame.x, frame.y, 64, 18), clip = emulate(leafMask, 30, stencil, 9, 23);
    expect(same(spill, clip)).toBe(false);
  });
});

describe('the slide clock (pure)', () => {
  const s = { rows: [92, 90, 50, 0], soundBefore: [2], bytes: 6 };
  it('frame 0 is the click\'s first flip (the door as it was), then one script step per 20 ms vblank; done after the last step\'s vblank', () => {
    const open = new DoorSlide('open', s, 20, { map: 1, x: 0, y: 1, px: 0, py: 0, facing: 0, gfx: 0x35 });
    expect(open.frames).toEqual([92, 92, 90, 50, 0]);
    expect(open.soundAt).toEqual([3]);
    expect(open.rows).toBe(92);
    expect(open.advance(19)).toBe(false); expect(open.index).toBe(0);
    expect(open.advance(1)).toBe(true); expect(open.index).toBe(1);
    open.advance(60); expect(open.rows).toBe(0); expect(open.done).toBe(false);
    expect(open.advance(20)).toBe(true); expect(open.done).toBe(true);
    const close = new DoorSlide('close', { rows: [1, 92], soundBefore: [], bytes: 3 }, 20, open.where);
    expect(close.frames).toEqual([0, 1, 92]);
  });
});

describe('view-list rewrite (pure)', () => {
  const piece = (frame: string, over: Partial<DrawItem> = {}): DrawItem => ({ kind: 'prop', propType: 'door', depth: 1, lateral: 0, cellX: 55, cellY: 5, bank: 'dungeon-bcdfx', frame, destX: 64, destY: 18, blend: 'mask', ...over } as DrawItem);
  it('drops only the front door\'s depth-1 leaf (the saved background is the open view); the doorway frame stays', () => {
    const base = [piece('doorway-1b', { destY: 9 }), piece('door-type0-1'), piece('door-type1-1', { cellY: 9 })];
    const out = withoutFrontLeaf(base, { x: 55, y: 5 });
    expect(out.map(i => i.frame)).toEqual(['doorway-1b', 'door-type1-1']);
  });
  it('null control: no leaf on the cell returns the same list', () => {
    const base = [piece('doorway-1b')];
    expect(withoutFrontLeaf(base, { x: 55, y: 5 })).toBe(base);
  });
  it('skips the slide on a dark party square, on level 5, and on a water square except level 3 (+0x1124C / +0x11258)', () => {
    expect(slideSkipped(0, 1)).toBe(false);
    expect(slideSkipped(1 << 29, 1)).toBe(true);
    expect(slideSkipped(0, 5)).toBe(true);
    expect(slideSkipped(0x80000000, 1)).toBe(true);
    expect(slideSkipped(0x80000000, 3)).toBe(false);
    expect(slideSkipped(1 << 28, 1)).toBe(false);   // null control: the wall bit
  });
});

const ROOT = resolve(__dirname, '../../..');
const S1 = resolve(ROOT, 'build/cache/blackcrypt/bcdft_decompressed.bin'), DATA = resolve(ROOT, 'data/blackcrypt/amiga');
const haveS1 = existsSync(S1) && Object.keys(CHUNK_DIRS).every(t => existsSync(resolve(DATA, t)));

describe.skipIf(!haveS1)('door slide from the retail S_1 and tilesets', () => {
  const s1 = new Uint8Array(readFileSync(S1));
  const ts = Object.fromEntries(Object.keys(CHUNK_DIRS).map(t => [t, new Uint8Array(readFileSync(resolve(DATA, t)))]));
  const t: DoorAnimTable = extractDoorAnim(s1, ts);
  it('open: 33 steps from the full leaf to 0; close: 34 steps from 1 row with one sound marker before the 21st step, ending on the full leaf', () => {
    const o = parseDoorScript(t.open), c = parseDoorScript(t.close);
    expect(o.rows).toHaveLength(33); expect(o.rows[0]).toBe(92); expect(o.rows.at(-1)).toBe(0); expect(o.soundBefore).toEqual([]);
    expect(c.rows).toHaveLength(34); expect(c.rows[0]).toBe(1); expect(c.rows.at(-1)).toBe(92); expect(c.soundBefore).toEqual([20]);
    expect(Math.max(...o.rows, ...c.rows)).toBe(92);
  });
  it('the constants read out of the routine: leaves by gfx 0x35, rect (64,18,80,92), stencil from row 9 for 23 rows', () => {
    expect([t.leaf0x35.gfx, t.leaf0x35.frame, t.leafOther.frame]).toEqual([0x35, 'door-type0-1', 'door-type1-1']);
    expect(t.rect).toEqual({ x: 64, y: 18, w: 80, h: 92 });
    expect([t.leaf0x35.destX, t.leaf0x35.destY]).toEqual([64, 18]);
    expect([t.stencilRow0, t.stencilRows]).toEqual([9, 23]);
  });
  it('stencils: bcdfz carries the arch wedge (48 .. 4 px set over rows 9..31), bcdfx / bcdfy only the solid 9-row cap', () => {
    const count = (st: number[], r: number) => { let n = 0; for (let x = 0; x < 80; x++) if (stencilBit(st, x, r)) n++; return n; };
    for (const name of ['bcdfx', 'bcdfy', 'bcdfz']) for (let r = 0; r < 9; r++) expect(count(t.stencils[name], r)).toBe(80);
    expect(Array.from({ length: 23 }, (_, i) => count(t.stencils.bcdfz, 9 + i))).toEqual(Array.from({ length: 23 }, (_, i) => 48 - 2 * i));
    for (const name of ['bcdfx', 'bcdfy']) for (let r = 9; r < 32; r++) expect(count(t.stencils[name], r)).toBe(0);
  });
  it('null control: the opcode check refuses a patched routine', () => {
    const bad = s1.slice(); bad[0x2638c] ^= 0xff;
    expect(() => extractDoorAnim(bad, ts)).toThrow(/expected instruction/);
  });
  // the leaf masks straight from slot $0C (mask plane first, 10 B/row): the game's blits vs the remake's items on the real art, every step of both scripts
  const leafMaskOf = (chunk: Uint8Array, maskOff: number) => (x: number, y: number) => ((chunk[maskOff + y * 10 + (x >> 3)] >> (7 - (x & 7))) & 1) === 1;
  it('on the real leaves and stencils the items reproduce the blits exactly, including the documented residues (bcdfz Door Type 1, bcdfx Door Type 0)', () => {
    const frame = { x: 0, y: 0, w: 80, h: 92 };
    const spill: Record<string, number> = {};
    for (const name of ['bcdfx', 'bcdfz']) {
      const chunk = slot0C(s1, ts[name], name);
      for (const [type, off] of [[0, 0], [1, 11648]] as const) {
        const m = leafMaskOf(chunk, off), closed = (x: number, y: number) => m(x, y);
        let residue = 0;
        for (const script of [t.open, t.close]) for (const rows of parseDoorScript(script).rows) {
          const items = leafItems({ bank: 'b', frame, frameName: 'f', rows, destX: 64, destY: 18, stencil: t.stencils[name], stencilRow0: 9, stencilRows: 23 });
          const got = paint(items, m, 0, 0, 64, 18), want = emulate(m, rows, t.stencils[name], 9, 23);
          expect(same(got, want), `${name} type ${type} rows ${rows}`).toBe(true);
          // leaf pixels outside the closed door (the closed leaf's own mask at the same place)
          for (let y = 0; y < 92; y++) for (let x = 0; x < 80; x++) if (got[y * 80 + x] && !closed(x, y)) residue++;
        }
        spill[`${name}${type}`] = residue;
      }
    }
    expect(spill.bcdfz0).toBe(0);            // the stencil was cut for this leaf
    expect(spill.bcdfz1).toBeGreaterThan(0); // one stencil for both leaves: Door Type 1 keeps a residue
    expect(spill.bcdfx0).toBeGreaterThan(0); // blank stencil, leaf inset 2 px per side: the small overhang
    expect(spill.bcdfx1).toBe(0);            // square-topped: nothing to clip
  });
});

// ── headless frames: the slide drawn through the walker view (needs the generated assets and door-anim.json too) ──
import { fileSetFromMap } from '../../remake/engine';
import { BcEngine, type BcState } from './engine';
import { rules } from './synth';
import { CELL } from '../rules-spell9';
import { haveAssets, loadViewHeadless, attachLive, renderRGBA, writePng } from './headless';
const DOOR_JSON = resolve(ROOT, 'public/assets/blackcrypt/amiga/data/door-anim.json');
const haveAll = haveS1 && existsSync(resolve(DATA, 'bcdfs')) && haveAssets() && existsSync(DOOR_JSON);

describe.skipIf(!haveAll)('door slide in the headless walker view (frames to build/bc-door/)', () => {
  const OUT = resolve(ROOT, 'build/bc-door');
  const files = fileSetFromMap(new Map(['bcdfs', 'bcdfp', 'bcdft'].map(n => [n, new Uint8Array(readFileSync(resolve(DATA, n)))])));
  const w = BcEngine.withRules(rules).load(files, 'amiga') as ReturnType<typeof BcEngine.load>;
  const D4: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];
  const cellL = (st: BcState, x: number, y: number) => (((st.sim.a.w(CELL(x, y)) << 16) | st.sim.a.w(CELL(x, y) + 2)) >>> 0);
  /** a closed, unlocked door with a free square in front of it on `map` (the first in scan order), or the walker page's map-1 door */
  function doorOn(map: number) {
    const st = BcEngine.newGame(w, 1, { map });
    if (map === 1) return { st, px: 55, py: 4, f: 0 };
    for (let y = 1; y < 63; y++) for (let x = 1; x < 63; x++) {
      const d = BcEngine.entitiesAt(st, x, y).find(e => e.raw[5] === 0x11 && ((e.raw[0xe] << 8) | e.raw[0xf]) === 0);
      if (!d) continue;
      for (let f = 0; f < 4; f++) {
        const px = x - D4[f][0], py = y - D4[f][1], c = cellL(st, px, py);
        if ((c >>> 28) & 0xf) continue;                 // wall / dark / antimagic / water party square
        if ((c & (0x1000 << f)) !== 0) continue;       // a wall between the party and the door
        if (BcEngine.entitiesAt(st, px, py).length) continue;
        return { st, px, py, f };
      }
    }
    return null;
  }
  function run(map: number, tag: string) {
    const d = doorOn(map); if (!d) return null;
    const { st } = d; st.sim.party(d.px, d.py, d.f);
    const pose = { level: map, x: d.px, y: d.py, facing: d.f as 0 | 1 | 2 | 3 };
    const scene = loadViewHeadless(map, pose), live = attachLive(scene, () => st);
    scene.view.setPose(pose); scene.view.refreshLive();
    const shots: Record<string, Uint8Array> = {};
    const shoot = (name: string) => { const r = renderRGBA(scene, 2); writePng(resolve(OUT, `${tag}-${name}.png`), r.rgba, r.width, r.height); shots[name] = renderRGBA(scene, 1).indexed.data.slice(); };
    shoot('0-closed');
    for (const dir of ['open', 'close'] as const) {
      const ev = BcEngine.step(st, [{ kind: 'openDoor' }]);
      live.feed(ev as never); scene.view.refreshLive();
      const what = ev.map(e => e.what);
      expect(what, `${tag} ${dir}`).toContain(dir === 'open' ? 'door open' : 'door close');
      expect(live.animating).toBe(true);
      const n = live.slide!.frames.length;
      for (let i = 0; i < n; i++) {
        if (i % 6 === 3 || i === n - 1) shoot(`${dir}-${String(i).padStart(2, '0')}-r${live.slide!.rows}`);
        if (live.advance(20)) scene.view.refreshLive();
      }
      expect(live.animating).toBe(false);
      scene.view.refreshLive(); shoot(`${dir}-end`);
    }
    return shots;
  }
  /** pixels outside the leaf rect (64..143, 18..109) that differ */
  const outside = (a: Uint8Array, b: Uint8Array, skip?: (x: number, y: number) => boolean) => { let n = 0; for (let y = 0; y < 140; y++) for (let x = 0; x < 208; x++) { if (x >= 64 && x < 144 && y >= 18 && y < 110) continue; if (skip?.(x, y)) continue; if (a[y * 320 + x] !== b[y * 320 + x]) n++; } return n; };
  it('map 1 (bcdfx, the walker page\'s door with a pull chain): the slide only touches the leaf rect, the pulled chain shows during it and the hanging one after', () => {
    const s = run(1, 'map01')!;
    const names = Object.keys(s);
    const mid = names.find(n => n.startsWith('open-15'))!, closeMid = names.find(n => n.startsWith('close-21'))!;
    const chain = (x: number, y: number) => x >= 150 && x < 180 && y >= 40 && y < 100;
    expect(outside(s[mid], s['open-end'], chain)).toBe(0);
    expect(outside(s[mid], s['open-end'])).toBeGreaterThan(0);          // the pulled chain differs from the hanging one
    expect(outside(s[closeMid], s['open-end'], chain)).toBe(0);
    expect(outside(s['close-end'], s['0-closed'])).toBe(0);           // back to the hanging chain after the close
    expect(outside(s['open-end'], s['0-closed'])).toBe(0);
  }, 120_000);
  it('map 6 (bcdfz): frames for a stencilled arch', () => {
    const s = run(6, 'map06');
    expect(s).not.toBeNull();
  }, 120_000);
});

import { describe, it, expect } from 'vitest';
import { PieceBank } from '@seer-project/dungeon';
import { IndexedSurface, compositeDrawList, type DrawItem } from '@seer-project/dungeon';
import { blitFrame, drawShrinkStep } from './monsterfx-view';
import { monsterFrame, withMonsters, inListOrder, bossBackdropItems } from './live-play';
import type { BcState } from './engine';
import { shrinkPlan, shrinkShown, shrinkBlanks, shrinkSchedule, type MonsterFxTables } from '../rules-monsterfx';
import { parseMonsterLevel, type MonsterViewTables } from '../rules-monsterview';
import { A4Mem } from '../rules-spell';
import { OBJ, CELL } from '../rules-spell9';

// The view side of game-rules 35 on synthetic tables and pixels: the shrink's steps drawn from a bank frame (rows sampled by the 16.16 scale, 4 rows lower each step),
// Estoroth's backdrop (the fill, the effect group, his sprite on top). The routines' numbers are harness-verified in rules-monsterfx.test.ts.
const img = () => ({ width: 208, height: 140, data: new Uint8ClampedArray(208 * 140 * 4) }) as unknown as ImageData;
const px = (im: ImageData, x: number, y: number) => Array.from(im.data.subarray(4 * (y * 208 + x), 4 * (y * 208 + x) + 3));

/** a synthetic level: descriptor d (family 0, depth 0, facing 2) a 16 x 32 sprite at src 0 */
function level(h = 32) {
  const b = new Uint8Array(0x57a); const dv = new DataView(b.buffer);
  dv.setUint16(4, 0xb2); dv.setUint16(6, 0xb3);
  for (let i = 0; i < 42; i++) { const o = 10 + 28 * i; dv.setUint16(o, 0x38); dv.setUint32(o + 2, 0x1000 * i); dv.setUint32(o + 6, 2 * h); dv.setUint16(o + 22, 0x0100); dv.setUint16(o + 24, 16); dv.setUint16(o + 26, h); }
  return parseMonsterLevel(b)!;
}
const T: MonsterViewTables = { centre: Array.from({ length: 18 }, (_, i) => (i % 2 ? 40 : 90)), corner: Array.from({ length: 72 }, () => 10), scatter: Array.from({ length: 18 }, () => 0), stone: Array.from({ length: 64 }, (_, i) => i) };
/** a bank whose frame `name` has row r painted in colour (r, 0, 0) */
function bank(name: string, w: number, h: number) {
  const rgba = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { const o = 4 * (r * w + c); rgba[o] = r + 1; rgba[o + 3] = 255; }
  return PieceBank.fromRGBA(rgba, w, h, { width: w, height: h, frames: [{ name, x: 0, y: 0, w, h }] });
}

describe('the shrink on the view (game-rules 35.1)', () => {
  it('step k: rows sampled from the sprite\'s top at the step\'s scale, starting 4k lower, 8 (k + 1) rows fewer', () => {
    const L = level(32), plan = shrinkPlan(T, L, 0x80b2, 1, 4, 2);
    expect(plan.kind).toBe('shrink'); if (plan.kind !== 'shrink') return;
    expect(plan.steps.map(s => s.rows)).toEqual([24, 16, 8]);
    const banks = { monsters: bank(monsterFrame(3, L.desc[plan.desc]), 16, 32) };
    for (let k = 0; k < 3; k++) {
      const im = img();
      expect(drawShrinkStep(im, banks, L, 3, plan, k)).toBe(true);
      const st = plan.steps[k], col = plan.x + 3;
      const reds = Array.from({ length: 140 }, (_, y) => px(im, col, y)[0]);
      const first = reds.findIndex(v => v > 0);
      expect(first).toBe(st.y);
      expect(reds.filter(v => v > 0).length).toBe(st.rows);
      // the source rows are the 16.16 accumulator's high word: the top row first, rows skipped evenly (the truncated scale samples row 3, not 4, at i = 3 of 24)
      expect(reds.slice(first, first + st.rows).map(v => v - 1)).toEqual(Array.from({ length: st.rows }, (_, i) => Math.floor((i * st.scale) / 0x10000)));
      if (k === 0) expect(reds[first + 3] - 1).toBe(3);
    }
    // the timeline (a 16 x 32 sprite): the set-up, the save and step 0 (two whole-view copies) take more than a frame, so the old picture stays two blanks; then a step per
    // blank, one blank more for the A5+0x514 wait, the clean view
    const F: MonsterFxTables = { save: [0, 0, 208, 140], copy: [0, 0, 208, 140], fill: [40, 9, 127, 94, 0], effect: 0x5d, roarKey: 10 };
    const sc = shrinkSchedule(F, L, plan);
    expect(sc).toEqual({ shown: [2, 3, 4], clean: 6 });
    expect([0.5, 1, 2, 3, 4, 5, 6].map(b => shrinkShown(plan, b, sc))).toEqual([-1, -1, 0, 1, 2, 2, 3]);
    expect(shrinkBlanks(plan, sc)).toBe(6);
  });
  it('null control: a mirrored blit or the full-height sprite is not what a step draws', () => {
    const L = level(32), plan = shrinkPlan(T, L, 0x80b2, 1, 4, 2); if (plan.kind !== 'shrink') throw new Error();
    const banks = { monsters: bank(monsterFrame(3, L.desc[plan.desc]), 16, 32) };
    const a = img(), b = img();
    drawShrinkStep(a, banks, L, 3, plan, 0);
    blitFrame(b, banks.monsters, banks.monsters.frame(monsterFrame(3, L.desc[plan.desc])), plan.x, plan.y);
    expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(false);
  });
});

describe('Estoroth\'s stage-4 backdrop in the list (game-rules 35.2, 35.6)', () => {
  const F: MonsterFxTables = { save: [0, 0, 208, 140], copy: [0, 0, 208, 140], fill: [40, 9, 127, 94, 0], effect: 0x5d, roarKey: 10 };
  const world = (stage: number) => {
    const a = new A4Mem();
    a.setW(0x1742, 10); a.setW(0x1740, 10); a.setW(0x1744, 0); a.setW(0x1a1e, stage); a.setW(0x1a20, 1);
    a.setW(OBJ(7), 0x80c5); a.setW(OBJ(7) + 8, 300); a.setW(OBJ(7) + 0x10, 400); a.setB(OBJ(400) + 0xb, 4); a.setB(OBJ(400) + 0xc, 2);
    a.setW(CELL(10, 11) + 2, 7);
    return { map: 13, sim: { a } } as unknown as BcState;
  };
  /** a bank of frames stacked vertically, frame k's row r in colour (16 k + r + 1, 0, 0) */
  function banks(frames: [string, number, number][]) {
    const w = Math.max(...frames.map(f => f[1])), h = frames.reduce((n, f) => n + f[2], 0), rgba = new Uint8Array(w * h * 4), meta: { name: string; x: number; y: number; w: number; h: number }[] = [];
    let y0 = 0;
    frames.forEach(([name, fw, fh], k) => { for (let r = 0; r < fh; r++) for (let c = 0; c < fw; c++) { const o = 4 * ((y0 + r) * w + c); rgba[o] = 16 * k + r + 1; rgba[o + 3] = 255; } meta.push({ name, x: 0, y: y0, w: fw, h: fh }); y0 += fh; });
    return PieceBank.fromRGBA(rgba, w, h, { width: w, height: h, frames: meta });
  }
  const L = level(32), boss = monsterFrame(13, L.desc[24 + 2]);
  const E = { effects: [{ index: 0x5d, groups: [[], [{ gfkRecord: 5, gfkFrame: 0, x: 60, y: 20 }]] }] };
  const M = { tables: T, levels: [...Array(12).fill(null), L] };
  const draw = (stage: number, order: 'list' | 'after' = 'list') => {
    const B = { monsters: banks([[boss, 16, 32], ['near', 8, 8], ['far', 8, 8]]), bcspeed: banks([['gfk05_f0', 16, 16]]) } as Record<string, PieceBank>;
    const it = (frame: string, depth: number, propType: string, x: number, y: number): DrawItem => ({ kind: 'prop', depth, lateral: 0, propType, bank: 'monsters', frame, destX: x, destY: y, blend: 'mask' });
    // an alcove of his own square (drawn before him: priority 0x5A) and an item of the party's own square (depth 0: drawn after his whole square)
    const base = [it('far', 1, 'alcove', 42, 11), it('near', 0, 'floor-item', 120, 80)];
    const st = world(stage);
    const items = inListOrder(withMonsters(base, M, st, B, [], null, order === 'list' ? { tables: F, effects: E } : null));
    const surf = new IndexedSurface(208, 140); surf.clear(9);
    compositeDrawList(surf, B, { staticSlots: [] } as never, items);
    if (order === 'after') {   // the old remake: the rectangle painted over the composed picture, his sprite again on top
      const bd = bossBackdropItems({ tables: F, effects: E }, st.sim.a, B, 1, 0, 10, 11);
      const sprite = items.filter(i => i.frame === boss);
      if (!bd.length) throw new Error('no backdrop');
      compositeDrawList(surf, B, { staticSlots: [] } as never, [...bd, ...sprite].map(i => ({ ...i, depth: 0 })));
    }
    const at = (x: number, y: number) => surf.data[y * 208 + x];
    return { at, items, B };
  };
  it('the fill and the vortex group come right before his sprite; the party square\'s item is drawn over them, his own square\'s alcove under them', () => {
    const { at, items, B } = draw(4);
    const k = (f: string) => items.findIndex(i => i.frame === f);
    expect(k('fill')).toBeGreaterThanOrEqual(0);
    expect(k('fill')).toBeLessThan(k('gfk05_f0')); expect(k('gfk05_f0')).toBeLessThan(k(boss));
    expect(at(41, 10)).toBe(0);                        // the fill (colour 0)
    expect(at(39, 10)).toBe(9);                        // outside it
    expect(at(166, 102)).toBe(0); expect(at(167, 102)).toBe(9); expect(at(166, 103)).toBe(9);   // 127 x 94 from (40, 9)
    expect(at(43, 12)).toBe(0);                        // the alcove item of his square: under the fill
    expect(B.bcspeed.palette[at(61, 21)].r).toBe(2);   // the effect sprite's row 1
    expect(B.monsters.palette[at(92, 45)].r).toBe(6);  // his sprite's row 5 at the centre table's (90, 40), on top
    expect(B.monsters.palette[at(121, 81)].r).toBe(16 + 2);   // the party square's item over the fill
  });
  it('nothing at another stage; null control: the backdrop painted after the whole list covers the nearer item', () => {
    const { at, items } = draw(3);
    expect(items.some(i => i.frame === 'fill')).toBe(false);
    expect(at(41, 10)).toBe(9);
    const old = draw(4, 'after');
    expect(old.at(121, 81)).toBe(0);
  });
});

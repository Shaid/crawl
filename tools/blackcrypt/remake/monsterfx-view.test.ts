import { describe, it, expect } from 'vitest';
import { PieceBank } from '@seer-project/dungeon';
import { blitFrame, drawShrinkStep, drawBossBackdrop } from './monsterfx-view';
import { monsterFrame } from './live-play';
import { shrinkPlan, shrinkShown, shrinkBlanks, type MonsterFxTables } from '../rules-monsterfx';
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
    // the timeline: the old picture for the first blank, a step per blank, then the clean view
    expect([0.5, 1, 2, 3, 4].map(b => shrinkShown(plan, b))).toEqual([-1, 0, 1, 2, 3]);
    expect(shrinkBlanks(plan)).toBe(4);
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

describe('Estoroth\'s stage-4 backdrop on the view (game-rules 35.2)', () => {
  const F: MonsterFxTables = { save: [0, 0, 208, 140], copy: [0, 0, 208, 140], fill: [40, 9, 127, 94, 0], effect: 0x5d, roarKey: 10 };
  const world = (stage: number) => {
    const a = new A4Mem();
    a.setW(0x1742, 10); a.setW(0x1740, 10); a.setW(0x1744, 0); a.setW(0x1a1e, stage); a.setW(0x1a20, 1);
    a.setW(OBJ(7), 0x80c5); a.setW(OBJ(7) + 8, 300); a.setW(OBJ(7) + 0x10, 400); a.setB(OBJ(400) + 0xb, 4); a.setB(OBJ(400) + 0xc, 2);
    a.setW(CELL(10, 11) + 2, 7);
    return a;
  };
  it('the rectangle in colour 0, the group\'s sprites, then his sprite over both; nothing at another stage', () => {
    const L = level(32), name = monsterFrame(13, L.desc[24 + 2]);
    const fx = bank('gfk05_f0', 16, 16);
    const banks = { monsters: bank(name, 16, 32), bcspeed: fx };
    const E = { effects: [{ index: 0x5d, groups: [[], [{ gfkRecord: 5, gfkFrame: 0, x: 60, y: 20 }]] }] };
    const im = img(); im.data.fill(200);
    expect(drawBossBackdrop(im, banks, T, L, F, world(4), 13, E, [0, 0, 0])).toBe(true);
    expect(px(im, 41, 10)).toEqual([0, 0, 0]);          // the fill
    expect(px(im, 39, 10)).toEqual([200, 200, 200]);    // outside it
    expect(px(im, 61, 21)[0]).toBe(2);                  // the effect sprite's row 1
    const sp = 90, sy = 40;                              // the centre table's (90, 40), registration 0
    expect(px(im, sp + 2, sy + 5)[0]).toBe(6);          // his sprite's row 5 on top of the fill
    const im2 = img(); im2.data.fill(200);
    expect(drawBossBackdrop(im2, banks, T, L, F, world(3), 13, E, [0, 0, 0])).toBe(false);
    expect(px(im2, 41, 10)).toEqual([200, 200, 200]);
  });
});

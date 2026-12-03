/**
 * The monster effects of game-rules 35 on the shell's 208 x 140 view, painted into the composed picture (RGBA) after the walker and the panel have drawn:
 *   - DISMISS's shrink (+0x227DA, rules-monsterfx.ts `shrinkPlan`, harness): step k of the plan is the new picture (the view without the monster) with the sprite's rows
 *     (k: `shrinkRow`) at the step's y, the descriptor's raw pixels (no mirror, no x clip in the game: clipped to the view here, hyp), one step per vertical blank (hyp);
 *   - Estoroth's stage-4 backdrop (+0x25B0's calls before his sprite, harness): the rectangle filled with colour 0, group A4+0x1A20 of BCSPEED.EFF effect 0x5D, then his
 *     sprite again on top (the remake paints after the walker, so whatever the list drew over him nearer than his square is covered: hyp).
 * The pixels come from the walker's own banks (the user's monster and BCSPEED atlases, reindexed into the tileset palette: colours 26-31 take the base ramp, hyp).
 */
import type { PieceBank, PieceBankLookup } from '@seer-project/dungeon';
import { shrinkRow, type ShrinkPlan, type MonsterFxTables } from '../rules-monsterfx';
import { monstersInView, type MonsterViewTables, type MonsterLevel, type MonsterBlit } from '../rules-monsterview';
import { monsterFrame, MONSTER_BANK } from './live-play';
import type { A4Mem } from '../rules-spell';
import type { EffectsJson } from './feedback-view';

export const VIEW_W = 208, VIEW_H = 140;

/** copy rows of a bank frame into `img` (masked): output row i of `rows` shows source row `src(i)`, top-left (dx, dy); `mirror` reverses the columns; clipped to the image */
export function blitFrame(img: ImageData, bank: PieceBank, rect: { x: number; y: number; w: number; h: number }, dx: number, dy: number, rows = rect.h, src: (i: number) => number = i => i, mirror = false): void {
  for (let i = 0; i < rows; i++) {
    const y = dy + i, r = src(i);
    if (y < 0 || y >= img.height || r < 0 || r >= rect.h) continue;
    for (let c = 0; c < rect.w; c++) {
      const x = dx + c; if (x < 0 || x >= img.width) continue;
      const sx = rect.x + (mirror ? rect.w - 1 - c : c), si = (rect.y + r) * bank.width + sx;
      if (!bank.mask[si]) continue;
      const p = bank.palette[bank.index[si]]; if (!p) continue;
      const o = 4 * (y * img.width + x);
      img.data[o] = p.r; img.data[o + 1] = p.g; img.data[o + 2] = p.b; img.data[o + 3] = 255;
    }
  }
}

/** the shrink's step `k` drawn onto `img` (the view without the monster); false when the bank lacks the frame */
export function drawShrinkStep(img: ImageData, banks: PieceBankLookup, L: MonsterLevel, map: number, plan: ShrinkPlan, k: number): boolean {
  if (plan.kind !== 'shrink') return false;
  const bank = banks[MONSTER_BANK], name = monsterFrame(map, L.desc[plan.desc]);
  if (!bank || !bank.hasFrame(name)) return false;
  const st = plan.steps[k]; if (!st) return true;
  blitFrame(img, bank, bank.frame(name), plan.x, st.y, st.rows, i => shrinkRow(st, i));
  return true;
}


/** Estoroth's backdrop and sprite over `img` when he stands in front at stage 4 (A4+0x1A1E = 4); false when nothing applies */
export function drawBossBackdrop(img: ImageData, banks: PieceBankLookup, T: MonsterViewTables, L: MonsterLevel, F: MonsterFxTables, a: A4Mem, map: number, effects: EffectsJson | null, colour0: [number, number, number]): boolean {
  const m = monstersInView(T, L, a).find(e => e.boss && e.depth === 1 && e.lateral === 0);
  if (!m) return false;
  const [x0, y0, w, h] = F.fill;
  for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + h); y++) for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + w); x++) {
    const o = 4 * (y * img.width + x); img.data[o] = colour0[0]; img.data[o + 1] = colour0[1]; img.data[o + 2] = colour0[2]; img.data[o + 3] = 255;
  }
  const fx = banks['bcspeed'], g = effects?.effects.find(e => e.index === F.effect)?.groups[a.w(0x1a20)];
  if (fx && g) for (const p of g) {
    const name = `gfk${String(p.gfkRecord).padStart(2, '0')}_f${p.gfkFrame}`;
    if (fx.hasFrame(name)) blitFrame(img, fx, fx.frame(name), p.x & 0xff, p.y & 0xff);
  }
  const bank = banks[MONSTER_BANK];
  for (const b of m.blits as MonsterBlit[]) {
    const name = monsterFrame(map, L.desc[b.desc]);
    if (bank && bank.hasFrame(name)) blitFrame(img, bank, bank.frame(name), b.x, b.y, undefined, undefined, b.mirror);
  }
  return true;
}

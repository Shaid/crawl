/**
 * The monster effects of game-rules 35 on the shell's 208 x 140 view, painted into the composed picture (RGBA) after the walker and the panel have drawn:
 *   - DISMISS's shrink (+0x227DA, rules-monsterfx.ts `shrinkPlan`, harness): step k of the plan is the new picture (the view without the monster) with the sprite's rows
 *     (k: `shrinkRow`) at the step's y, the descriptor's raw pixels (no mirror, no x clip in the game: clipped to the view here, hyp), one step per vertical blank (hyp);
 * (Estoroth's stage-4 backdrop is not painted here any more: it is a set of draw items in his place in the list, live-play.ts `bossBackdropItems`, game-rules 35.6.)
 * The pixels come from the walker's own banks (the user's monster and BCSPEED atlases, reindexed into the tileset palette: colours 26-31 take the base ramp, hyp).
 */
import type { PieceBank, PieceBankLookup } from '@seer-project/dungeon';
import { shrinkRow, type ShrinkPlan } from '../rules-monsterfx';
import type { MonsterLevel } from '../rules-monsterview';
import { monsterFrame, MONSTER_BANK } from './live-play';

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


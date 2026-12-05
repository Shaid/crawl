/**
 * MM1 on the MM2 engine, dev view (round R1): MM1's own walker picture (the EGA wall sets decoded from the user's WALLPIX.DTA, `?game=mm1` in the walker)
 * driven from the MM2 engine's pose; the screen numbers are MM1's, so the walker's MM1 map is the same geometry. No MM2 art is drawn: decision 4 of
 * docs/mm1-on-mm2/design.md (nothing with MM2 art before the user has reviewed the art table, R6). Imported lazily by the entry's `viewFactory`.
 */
import { Mm2Engine, type Mm2State, type Mm2View } from '../mm2/remake/engine';
import { modalKey } from '../mm2/remake/keys';
import { loadMM1View } from '../walker/games-mm';
import { createWalkerSurface } from '../remake/walker-surface';
import type { ViewContext, ViewSurface } from '../remake/registry';

export async function createM1m2View(ctx: ViewContext): Promise<ViewSurface> {
  const poseOf = (v: Mm2View) => ({ level: v.pose.screen, x: v.pose.x, y: v.pose.y, facing: v.pose.facing as 0 | 1 | 2 | 3 });
  const surface = await createWalkerSurface(ctx, poseOf(Mm2Engine.view(ctx.state() as Mm2State)), { poseOf, load: (level, pose) => loadMM1View(ctx.assetBase, level, pose) });
  surface.key = e => {
    if (e.type !== 'down' || e.ctrl || e.meta || e.alt) return false;
    const c = modalKey(e.code, Mm2Engine.view(ctx.state() as Mm2State));
    if (!c) return false;
    if (!e.repeat) ctx.command(c);
    return true;
  };
  ctx.setStatus('MM1 on the MM2 engine (non-canonical, dev): MM1 EGA walls; MM2 rules');
  return surface;
}

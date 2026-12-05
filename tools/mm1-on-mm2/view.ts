/**
 * MM1 on the MM2 engine, dev view (round R1): MM1's own walker picture (the EGA wall sets decoded from the user's WALLPIX.DTA, `?game=mm1` in the walker)
 * driven from the MM2 engine's pose; the screen numbers are MM1's, so the walker's MM1 map is the same geometry. No MM2 art is drawn: decision 4 of
 * docs/mm1-on-mm2/design.md (nothing with MM2 art before the user has reviewed the art table, R6). Imported lazily by the entry's `viewFactory`.
 * R4: a new game goes through MM2's own front end (title, creation, roster screen: the user's choice for this mode); while the engine is in its 'front'
 * mode the view hands the picture and the input to MM2's original-mode surface (tools/mm-classic/mm2/view.ts), which draws the front end from the user's
 * MM2 files. Back in play the MM1 walker picture returns.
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
  let front: ViewSurface | null = null, pending: Promise<unknown> | null = null;
  const inFront = () => (ctx.state() as Mm2State).mode === 'front';
  const frontSurface = () => {
    if (!front && !pending) pending = import('../mm-classic/mm2/view').then(async m => { front = (await m.createMm2OriginalSurface(ctx)).surface; });
    return front;
  };
  const walker = { render: surface.render.bind(surface), key: surface.key, pointer: surface.pointer?.bind(surface), dispose: surface.dispose.bind(surface) };
  return {
    render(v, frame) { if (inFront()) frontSurface()?.render(v, frame); else walker.render(v, frame); },
    key(e) { return inFront() ? (frontSurface()?.key?.(e) ?? false) : walker.key!(e); },
    pointer(e) { if (inFront()) frontSurface()?.pointer?.(e); else walker.pointer?.(e); },
    dispose() { walker.dispose(); front?.dispose(); },
  };
}

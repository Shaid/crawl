/**
 * MM2 remaster mode in the shell (docs/mm-classic-ui-design.md phase A2): the original-mode surface runs as before on a canvas of its own (its sound, its 3D view
 * from the game's routine, the walker fallback, the control room's clock), and the remaster (`remaster.ts`) draws a 960 x 600 screen around that canvas's
 * picture. Keys go to the original surface unchanged; clicks resolve to the adapter's actions (the same `Mm2Presenter.apply` path as a key). F9 or the
 * screen's switch flips between the two presentations (kept in the title store).
 *
 * The backing store is 960 x 600 (the same 16:10 shape the shell lays out for 320 x 200), so the shell's layout and pointer mapping need no change (shell change
 * 7.2a of the design is not needed); the canvas is drawn smoothed while the remaster is up and pixelated again for the original.
 */
import type { Mm2State } from '../../mm2/remake/engine';
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { createMm2OriginalSurface } from './view';
import { fetchRetail, type FetchData } from './presenter';
import { Mm2Remaster } from './remaster';

/** the step / turn animations' setting: `?tweens=0|1` (kept), else the title store's `mmtween` ('off' = off); on by default */
export function wantsTweens(ctx: Pick<ViewContext, 'store'>, search = typeof location !== 'undefined' ? location.search : ''): boolean {
  const q = new URLSearchParams(search).get('tweens');
  if (q === '0' || q === '1') { ctx.store?.set('mmtween', q === '1' ? 'on' : 'off'); return q === '1'; }
  return ctx.store?.get('mmtween') !== 'off';
}
import { drawScene } from '../remaster/canvas';
import { SW, SH } from '../remaster/scene';
import { W, H } from './painter';

export async function createMm2RemasterView(ctx: ViewContext, fetchData: FetchData = fetchRetail): Promise<ViewSurface> {
  const doc = ctx.canvas.ownerDocument;
  const off = doc.createElement('canvas'); off.width = W; off.height = H;
  const { surface: orig, pres } = await createMm2OriginalSurface({ ...ctx, canvas: off }, fetchData);
  const rem = new Mm2Remaster(pres);
  rem.tweens = wantsTweens(ctx);
  // the last frame drawn and, while a tween runs, the frame before the pose changed (view only)
  const mk = () => { const c = doc.createElement('canvas'); c.width = W; c.height = H; return c; };
  const last = mk(), prev = mk(), lastG = last.getContext('2d')!, prevG = prev.getContext('2d')!;
  const g = ctx.canvas.getContext('2d')!;
  const styleWas = ctx.canvas.style.imageRendering;
  let remaster = true;
  const size = () => {
    const [w, h] = remaster ? [SW, SH] : [W, H];
    if (ctx.canvas.width !== w) ctx.canvas.width = w;
    if (ctx.canvas.height !== h) ctx.canvas.height = h;
    ctx.canvas.style.imageRendering = remaster ? 'auto' : styleWas;
  };
  const toggle = () => { remaster = !remaster; ctx.store?.set('mmui', remaster ? 'remaster' : 'original'); rem.hover = null; size(); ctx.setStatus(remaster ? 'remaster screen (F9: original)' : 'original screen (F9: remaster)'); };
  size();
  const send = (id: string) => { const cmd = pres.apply(ctx.state() as Mm2State, id); if (cmd) ctx.command(cmd); };
  (globalThis as unknown as { __mm2Remaster?: unknown }).__mm2Remaster = rem;
  return {
    render(view, frame) {
      orig.render(view, frame);
      size();
      if (!remaster) { g.drawImage(off, 0, 0); lastG.drawImage(off, 0, 0); return; }
      const st = ctx.state() as Mm2State, now = performance.now();
      if (rem.observe(st, now)) prevG.drawImage(last, 0, 0);
      lastG.drawImage(off, 0, 0);
      drawScene(g, rem.compose(st, now), src => (src === 'original' ? off : src === 'prev' ? prev : null));
    },
    key(e) {
      if (e.code === 'F9') { if (e.type === 'down' && !e.repeat) toggle(); return true; }
      if (e.type === 'down') rem.cancelTween();   // a key during an animation ends it; the key itself goes on unchanged
      return orig.key?.(e) ?? false;
    },
    pointer(e) {
      if (!remaster) { orig.pointer?.(e); return; }
      const out = rem.pointer(ctx.state() as Mm2State, e);
      if (out.toggle) toggle();
      if (out.tweens !== undefined) ctx.store?.set('mmtween', out.tweens ? 'on' : 'off');
      if (out.forward) orig.pointer?.({ ...e, x: out.forward.x, y: out.forward.y });
      // a sequence (a drag in the sheet) goes out in order; every id was checked against the list legal now, and the routine waiting takes every key (24.3)
      for (const id of out.send) send(id);
    },
    pick(x, y) { return remaster ? rem.pick(x, y) : orig.pick?.(x, y) ?? null; },
    dispose() { orig.dispose(); ctx.canvas.style.imageRendering = styleWas; },
  };
}

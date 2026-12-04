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
import { drawScene } from '../remaster/canvas';
import { SW, SH } from '../remaster/scene';
import { W, H } from './painter';

export async function createMm2RemasterView(ctx: ViewContext, fetchData: FetchData = fetchRetail): Promise<ViewSurface> {
  const doc = ctx.canvas.ownerDocument;
  const off = doc.createElement('canvas'); off.width = W; off.height = H;
  const { surface: orig, pres } = await createMm2OriginalSurface({ ...ctx, canvas: off }, fetchData);
  const rem = new Mm2Remaster(pres);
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
      if (!remaster) { g.drawImage(off, 0, 0); return; }
      drawScene(g, rem.compose(ctx.state() as Mm2State), src => (src === 'original' ? off : null));
    },
    key(e) {
      if (e.code === 'F9') { if (e.type === 'down' && !e.repeat) toggle(); return true; }
      return orig.key?.(e) ?? false;
    },
    pointer(e) {
      if (!remaster) { orig.pointer?.(e); return; }
      const out = rem.pointer(ctx.state() as Mm2State, e);
      if (out.toggle) toggle();
      if (out.forward) orig.pointer?.({ ...e, x: out.forward.x, y: out.forward.y });
      // a sequence (a drag in the sheet) goes out in order; every id was checked against the list legal now, and the routine waiting takes every key (24.3)
      for (const id of out.send) send(id);
    },
    pick(x, y) { return remaster ? rem.pick(x, y) : orig.pick?.(x, y) ?? null; },
    dispose() { orig.dispose(); ctx.canvas.style.imageRendering = styleWas; },
  };
}

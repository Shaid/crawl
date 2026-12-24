/**
 * MM1 remaster mode in the shell (docs/mm-classic-ui-design.md phase C2): the original-mode surface runs as before on a canvas of its own (the game's EGA
 * screen and the playback of its timed delays), and the remaster (`remaster.ts`) draws a 960 x 600 screen around that canvas's picture. Keys go to the
 * original surface unchanged; clicks resolve to the adapter's actions through the same `Mm1Presenter.apply` path as a key. F9 or the screen's switch flips
 * between the two presentations (kept in the title store as `mmui`, shared with MM2).
 *
 * As for MM2, the 960 x 600 backing store has the 16:10 shape the shell lays out for 320 x 200, so no shell change is needed; the canvas is drawn smoothed
 * while the remaster is up and pixelated again for the original.
 */
import { pollsForWait } from '../../mm1/remake/delay-clock';
import type { Mm1State } from '../../mm1/remake/engine';
import { W, H } from '../../mm1/remake/video';
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { drawScene } from '../remaster/canvas';
import { wantsTweens, wantsAssist } from '../remaster/prefs';
import { SW, SH } from '../remaster/scene';
import { createMm1OriginalSurface } from './view';
import { Mm1Remaster } from './remaster';

export function createMm1RemasterView(ctx: ViewContext): ViewSurface {
  const doc = ctx.canvas.ownerDocument;
  const off = doc.createElement('canvas'); off.width = W; off.height = H;
  const { surface: orig, pres, walked } = createMm1OriginalSurface({ ...ctx, canvas: off });
  const rem = new Mm1Remaster(pres);
  rem.tw.on = wantsTweens(ctx);
  rem.assist = wantsAssist(ctx);
  rem.walked = walked;
  // the last frame drawn and, while a tween runs, the frame before the pose changed (view only, as MM2's)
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
  const toggle = () => { remaster = !remaster; ctx.store?.set('mmui', remaster ? 'remaster' : 'original'); rem.ptr.reset(); size(); ctx.setStatus(remaster ? 'remaster screen (F9: original)' : 'original screen (F9: remaster)'); };
  size();
  const st = () => ctx.state() as Mm1State;
  // pass 6: the player's wait before a key as `wait_`'s poll count (view.ts)
  let lastKey = performance.now();
  const send = (id: string) => {
    const cmd = pres.apply(st(), id);
    if (!cmd) return;
    const now = performance.now(), polls = pollsForWait(now - lastKey); lastKey = now;
    ctx.command(cmd.kind === 'key' || cmd.kind === 'move' || cmd.kind === 'turn' || cmd.kind === 'rest' ? { ...cmd, polls } : cmd);
  };
  (globalThis as unknown as { __mm1Remaster?: unknown }).__mm1Remaster = rem;
  return {
    render(view, frame) {
      orig.render(view, frame);
      size();
      if (!remaster) { g.drawImage(off, 0, 0); lastG.drawImage(off, 0, 0); return; }
      const now = performance.now();
      rem.textScale = ctx.textScale?.() ?? 1;
      if (rem.observe(st(), now)) prevG.drawImage(last, 0, 0);
      lastG.drawImage(off, 0, 0);
      drawScene(g, rem.compose(st(), now), src => (src === 'original' ? off : src === 'prev' ? prev : null));
    },
    key(e) {
      if (e.code === 'F9') { if (e.type === 'down' && !e.repeat) toggle(); return true; }
      if (remaster && e.code === 'Escape' && rem.mapShown(st())) { if (e.type === 'down') rem.mapUp = false; return true; }   // the walked map is the remake's: Esc closes it
      if (e.type === 'down') rem.tw.cancel();   // a key during an animation ends it; the key itself goes on unchanged
      return orig.key?.(e) ?? false;
    },
    pointer(e) {
      if (!remaster) { orig.pointer?.(e); return; }
      const out = rem.pointer(st(), e);
      if (out.toggle) toggle();
      if (out.tweens !== undefined) ctx.store?.set('mmtween', out.tweens ? 'on' : 'off');
      if (out.assist !== undefined) ctx.store?.set('assist', out.assist ? 'on' : 'off');
      // a click during the game's delays ends the delay it falls in, as a key does (presenter.keyDuring, game-rules 12.2)
      if (out.pend) { pres.keyDuring(out.pend); return; }
      if (out.skip) { pres.keyDuring(null); return; }
      // a sequence (a drag at the sheet) goes out in order; every id was checked against the list legal now, and the sheet routine reads each key
      for (const id of out.send) send(id);
    },
    pick(x, y) { return remaster ? rem.pick(x, y) : orig.pick?.(x, y) ?? null; },
    dispose() { orig.dispose(); ctx.canvas.style.imageRendering = styleWas; },
  };
}

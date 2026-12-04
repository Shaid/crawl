/**
 * MM1 original mode in the shell: the surface the entry's `viewFactory` returns. The picture is the game's own EGA screen from the engine state (see
 * `presenter.ts`); nothing is fetched: everything was drawn by the game's code from the user's files the engine loaded.
 */
import type { Mm1State } from '../../mm1/remake/engine';
import { W, H } from '../../mm1/remake/video';
import { Mm1Presenter } from './presenter';
import type { MmAction } from '../model';
import type { ViewContext, ViewSurface } from '../../remake/registry';

export function createMm1ClassicView(ctx: ViewContext): ViewSurface {
  const pres = new Mm1Presenter();
  // `?delays=0` turns the playback off (rounds 1-4: every delay passes at once); `?delays=<ms per unit>` sets its speed
  const dq = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('delays') : null;
  if (dq !== null && Number.isFinite(Number(dq))) pres.msPerUnit = Math.max(0, Number(dq));
  const g = ctx.canvas.getContext('2d')!;
  ctx.canvas.width = W; if (ctx.canvas.height < H) ctx.canvas.height = H;
  const st = () => ctx.state() as Mm1State;
  const send = (a: MmAction | null) => {
    if (!a) return false;
    const cmd = pres.apply(st(), a.id);
    if (cmd) ctx.command(cmd);
    return true;
  };
  let first = true;
  // debug / audit access (as Black Crypt's `__bcShell`): the live engine state and the presenter
  (globalThis as unknown as { __mm1Shell?: unknown }).__mm1Shell = { state: st, presenter: pres, command: ctx.command };
  return {
    render(_v, frame) {
      // round 5: the game's timed delays played back on real time (`Mm1Presenter.advance`), then the picture as it stands
      if (pres.advance(st(), frame?.dtMs ?? 0) || first) { g.putImageData(new ImageData(pres.rgba, W, H), 0, 0); first = false; }
    },
    key(e) {
      if (e.type !== 'down' || e.ctrl || e.meta || e.alt) return false;
      // a key during the playback ends it (the game's delay ends on a key, which it then reads and drops)
      if (pres.playing) { if (!e.repeat) pres.skip(); return true; }
      const a = pres.keyAction(st(), e.code);
      if (!a) return false;
      if (!e.repeat || a.id.startsWith('move.') || a.id.startsWith('turn.')) send(a);
      return true;
    },
    pointer(e) { if (e.type === 'down' && e.button === 'left') { if (pres.skip()) return; send(pres.clickAction(st(), e.x, e.y)); } },
    pick(x, y) { return pres.pick(st(), x, y); },
    dispose() { /* nothing to remove: the canvas is the shell's */ },
  };
}

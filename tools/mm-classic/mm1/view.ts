/**
 * MM1 original mode in the shell: the surface the entry's `viewFactory` returns. The picture is the game's own EGA screen from the engine state (see
 * `presenter.ts`); nothing is fetched: everything was drawn by the game's code from the user's files the engine loaded. The original is the default; the
 * optional remaster (phase C2, `remaster-view.ts`) is chosen with `?mmui=remaster`, the title store's `mmui` or F9 there (shared prefs with MM2).
 */
import { shiftCode, punctCode } from './adapter';
import { pollsForWait } from '../../mm1/remake/delay-clock';
import type { Mm1State } from '../../mm1/remake/engine';
import { W, H } from '../../mm1/remake/video';
import { Mm1Presenter } from './presenter';
import { ClipPlayer, loadedBank } from '../../mm1/remake/clip-player';
import type { MmAction } from '../model';
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { wantsAssist, wantsRemaster } from '../remaster/prefs';
import { createMm1RemasterView } from './remaster-view';
import { WalkedMap } from '../../remake-ui/assist-map';
import { mm1Record } from './game-view';

/** the shell surface: the original-mode screen on the shell's 320 x 200 canvas, or the remaster when chosen */
export function createMm1ClassicView(ctx: ViewContext): ViewSurface {
  if (wantsRemaster(ctx)) return createMm1RemasterView(ctx);
  return createMm1OriginalSurface(ctx).surface;
}

/** the original-mode surface and its presenter (the remaster draws this surface's canvas and shares its adapter and delay playback) */
export function createMm1OriginalSurface(ctx: ViewContext): { surface: ViewSurface; pres: Mm1Presenter; walked: WalkedMap } {
  const pres = new Mm1Presenter();
  // `?delays=0` turns the playback off (rounds 1-4: every delay passes at once); `?delays=<ms per unit>` sets its speed
  const dq = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('delays') : null;
  if (dq !== null && Number.isFinite(Number(dq))) pres.msPerUnit = Math.max(0, Number(dq));
  const g = ctx.canvas.getContext('2d')!;
  ctx.canvas.width = W; if (ctx.canvas.height < H) ctx.canvas.height = H;
  const st = () => ctx.state() as Mm1State;
  // `rt-port-mm1-sound` (game-rules 14): the sounds the game started during the last command (the engine's `clips`: which clip, at which ms) play from the clips the
  // extractor recorded, on the shell's audio service, from the moment the command's delay playback starts; the shell's volume and mute apply. Without the audio
  // service (headless hosts, tests) or the extracted clips (`npm run mm1:sound`) the view is silent.
  const bank = loadedBank();
  const player = ctx.audio && bank ? new ClipPlayer(ctx.audio, bank) : null;
  let sndTick = st().frameTick ?? -1;
  const sound = (dtMs: number) => {
    const s = st();
    if (!player) return;
    if (s.frameTick !== undefined && s.frameTick !== sndTick) {
      sndTick = s.frameTick;
      // nothing silenced and nothing started: whatever plays goes on (a command that read no key)
      if (s.clips && (s.clips.silenced || s.clips.plays.length)) player.load(s.clips);
    } else player.advance(dtMs);
  };
  // pass 6: the player's wait before a key, as `wait_`'s poll count (it reseeds the game's RNG at every key; game-rules 13.2)
  let lastKey = performance.now();
  const send = (a: MmAction | null) => {
    if (!a) return false;
    const cmd = pres.apply(st(), a.id);
    if (cmd) {
      const now = performance.now(), polls = pollsForWait(now - lastKey); lastKey = now;
      ctx.command(cmd.kind === 'key' || cmd.kind === 'move' || cmd.kind === 'turn' || cmd.kind === 'rest' ? { ...cmd, polls } : cmd);
    }
    return true;
  };
  // the walked map (assist only, `game-view.ts`): kept by the remake in the title store; the switch is read as it is now, so it follows the remaster's button
  const walked = new WalkedMap(ctx.store, ctx.gameId?.());
  wantsAssist(ctx);   // `?assist=` is kept
  let first = true;
  // debug / audit access (as Black Crypt's `__bcShell`): the live engine state and the presenter
  // audit 2026-12-13: the clip player too (what it issued to the audio service)
  (globalThis as unknown as { __mm1Shell?: unknown }).__mm1Shell = { state: st, presenter: pres, command: ctx.command, player };
  const surface: ViewSurface = {
    render(_v, frame) {
      sound(frame?.dtMs ?? 0);
      if (ctx.store?.get('assist') === 'on') mm1Record(st(), walked);
      // round 5: the game's timed delays played back on real time (`Mm1Presenter.advance`), then the picture as it stands
      if (pres.advance(st(), frame?.dtMs ?? 0) || first) { g.putImageData(new ImageData(pres.rgba, W, H), 0, 0); first = false; }
      // a key that ended a dosound wait: the sound it would have started is not played (game-rules 14.6)
      for (const ms of pres.takeDrops()) player?.drop(ms);
      // a key typed during an engine hold reaches the game's next key wait once the playback is over (game-rules 12.2)
      const k = pres.takePending();
      if (k) send(pres.keyAction(st(), k));
      // `mm1-remake-title-intro`: a wait the game leaves without a key (the title's poll, a demo page's delay) goes on when its time is up
      else { const w = pres.due(st(), frame?.dtMs ?? 0); if (w) ctx.command(w); }
    },
    key(e) {
      if (e.type !== 'down' || e.meta || e.alt) return false;
      // browser check 2026-12-12: Ctrl+letter is the game's control code (view all's Ctrl+N / Ctrl+D, the battle's Ctrl+A); other Ctrl keys stay the browser's
      if (e.ctrl) {
        if (!/^Key[A-Z]$/.test(e.code)) return false;
        if (pres.playing) { if (!e.repeat) pres.keyDuring(`Ctrl+${e.code}`); return true; }
        const ca = pres.keyAction(st(), `Ctrl+${e.code}`);
        if (!ca) return false;
        if (!e.repeat) send(ca);
        return true;
      }
      // a key during the playback: it ends the game's delay it falls in (read and dropped), or waits for the next poll during an engine hold (game-rules 12.2)
      if (pres.playing) { if (!e.repeat) pres.keyDuring(e.code); return true; }
      // pass 6: a shifted key first (punctuation for the game's text lines: `Shift+Digit1` = '!'), then the plain code (Shift+A = A: the game upper-cases)
      // browser audit 2026-12-05: a punctuation character as the user's layout typed it (`e.key`) first
      const pc = punctCode(e.key);
      const a = (pc ? pres.keyAction(st(), pc) : null) ?? (e.shift ? pres.keyAction(st(), shiftCode(e.code, true)) : null) ?? pres.keyAction(st(), e.code);
      if (!a) return false;
      if (!e.repeat || a.id.startsWith('move.') || a.id.startsWith('turn.')) send(a);
      return true;
    },
    pointer(e) { if (e.type === 'down' && e.button === 'left') { if (pres.keyDuring(null)) return; send(pres.clickAction(st(), e.x, e.y)); } },
    pick(x, y) { return pres.pick(st(), x, y); },
    dispose() { player?.cut(); },
  };
  return { surface, pres, walked };
}

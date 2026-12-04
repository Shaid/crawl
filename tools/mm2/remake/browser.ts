/**
 * Browser shell for the Might & Magic II engine: DOM only. Turn based, so there is no clock: a key becomes one command (`keys.ts`), the engine steps, the HUD and the walker
 * pose are refreshed. Enabled by `?game=mm2&play=1` in the walker page. Dev server only: the retail files are fetched from the Vite `/data/` middleware, never shipped.
 * The walker view draws the static map, so a door opened in play is not drawn open (the engine's map is the truth; the HUD says "ahead: door").
 */
import { Mm2Engine, describeEvent, REQUIRED, OPTIONAL, type Mm2State, type Mm2World } from './engine';
import { Mm2Keys, hudLines } from './keys';
import { fileSetFromMap } from '../../remake/engine';
import { Mm2Presenter, loadAssets, fetchRetail, animFrame, VIEW } from '../../mm-classic/mm2/presenter';
import { blitIndexed } from '../../mm-classic/mm2/painter';
import { composeAnmFrame } from '../anm';
import { paletteWordsToRGB } from '../image32';

interface PoseLike { level: number; x: number; y: number; facing: 0 | 1 | 2 | 3 }
interface ViewLike { setPose(p: PoseLike): void; readonly pose: PoseLike; renderCanvas?(ctx: CanvasRenderingContext2D): void }
export interface PlayHost { getView(): ViewLike; loadMap(level: number, pose: PoseLike): Promise<void>; setStatus(t: string): void }

export async function attachMm2Play(host: PlayHost, level: number) {
  const q = new URLSearchParams(window.location.search);
  const names = [...Object.keys(REQUIRED), ...OPTIONAL];
  const bytes = await Promise.all(names.map(async n => { const r = await fetch(`/data/mm2/amiga/data/${n}`); if (!r.ok) { if (OPTIONAL.includes(n)) return null; throw new Error(`${n}: ${r.status}`); } return new Uint8Array(await r.arrayBuffer()); }));
  const files = fileSetFromMap(new Map(names.flatMap((n, i) => (bytes[i] ? [[n, bytes[i]!] as [string, Uint8Array]] : []))));
  const det = Mm2Engine.detect(files); if (!det) throw new Error('Might and Magic II files not recognised');
  const world = Mm2Engine.load(files, det.variant) as Mm2World;
  const wander = Number(q.get('wander') ?? 5);
  const st: Mm2State = Mm2Engine.newGame(world, q.has('seed') ? Number(q.get('seed')) : Date.now() >>> 0, { screen: level, wanderPct: wander }) as Mm2State;
  const keys = new Mm2Keys();
  const log: string[] = [];
  const hud = document.createElement('pre');
  hud.style.cssText = 'font:12px monospace;margin:0;padding:6px;white-space:pre-wrap;max-height:48vh;overflow:auto;background:#111;color:#ddd';
  // the original-mode screen (tools/mm-classic) with the game's keys; `&hud=1` keeps the debug HUD and the shell-policy keys instead
  const classic = q.get('hud') === '1' ? null : await loadAssets(fetchRetail).then(a => new Mm2Presenter(a)).catch(e => { host.setStatus(`original screen: ${(e as Error).message}`); return null; });
  const screen = document.createElement('canvas'); screen.width = 320; screen.height = 200;
  screen.style.cssText = 'width:640px;max-width:100%;image-rendering:pixelated;display:block';
  const off = document.createElement('canvas'); off.width = 320; off.height = 200;
  if (classic) (document.getElementById('sidebar') ?? document.body).prepend(screen);
  else (document.getElementById('sidebar') ?? document.body).prepend(hud);
  let t = 0;
  const paintClassic = () => {
    if (!classic) return;
    const g = screen.getContext('2d')!;
    classic.update(st);
    g.fillStyle = '#000'; g.fillRect(0, 0, 320, 200);
    const pic = classic.picture(st);
    if (pic === 'view') { const og = off.getContext('2d')!; host.getView().renderCanvas?.(og); g.drawImage(off, VIEW.srcX, VIEW.srcY, VIEW.w, VIEW.h, VIEW.x, VIEW.y, VIEW.w, VIEW.h); }
    else if (typeof pic === 'object') {
      const a = classic.anm(pic.picture);
      if (a) {
        const img = composeAnmFrame(a, animFrame(a, t), a.image.frames[0].width, a.image.frames[0].height), buf = new Uint8ClampedArray(320 * 200 * 4);
        blitIndexed(buf, img, paletteWordsToRGB(a.image.paletteWords), VIEW.x + ((VIEW.w - img.width) >> 1), VIEW.y + ((VIEW.h - img.height) >> 1), { x0: VIEW.x, y0: VIEW.y, x1: VIEW.x + VIEW.w - 1, y1: VIEW.y + VIEW.h - 1 });
        off.getContext('2d')!.putImageData(new ImageData(buf, 320, 200), 0, 0); g.drawImage(off, 0, 0);
      }
    }
    const tc = document.createElement('canvas'); tc.width = 320; tc.height = 200; tc.getContext('2d')!.putImageData(new ImageData(classic.text, 320, 200), 0, 0); g.drawImage(tc, 0, 0);
  };
  /** key codes, mapped to commands when they are played (a pre-queued `&keys=` list must see the mode the earlier keys produced) */
  const queue: string[] = [];
  const draw = () => { if (classic) paintClassic(); else hud.textContent = hudLines(Mm2Engine.view(st), keys, log).join('\n'); };
  window.addEventListener('keydown', ev => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (/^Key|^Arrow|^Space|^Enter|^Digit|^Numpad|^Escape|^F[1-5]$/.test(ev.code)) { queue.push(ev.code); ev.preventDefault(); }
  });
  for (const code of (q.get('keys') ?? '').split(',')) if (code) queue.push(code);
  draw();
  return {
    /** once per animation frame; returns the pose to render when it changed */
    update(dtMs: number): PoseLike | null {
      t += dtMs;
      if (classic && (classic.picture(st) !== 'view')) paintClassic();   // the monster picture animates
      if (!queue.length) { if (classic) paintClassic(); return null; }
      let drawLater = false;
      const before = Mm2Engine.view(st).pose;
      for (const code of queue.splice(0)) {
        // original mode: the adapter's action list (the game's keys); the shell-policy keys (W/S/Q/E, M, F1-F5) still work for what it does not take
        const a = classic?.keyAction(st, code);
        const c = a ? classic!.apply(st, a.id) : keys.key(code, Mm2Engine.view(st));
        if (!c) { drawLater = true; continue; }
        const ev = Mm2Engine.step(st, [c]);
        for (const e of ev) { const t = describeEvent(e); if (t) log.push(`${e.tick} ${t}`); }
        if (keys.sel >= Mm2Engine.view(st).party.length) keys.sel = 0;
      }
      const v = Mm2Engine.view(st), p: PoseLike = { level: v.pose.screen, x: v.pose.x, y: v.pose.y, facing: v.pose.facing as 0 | 1 | 2 | 3 };
      draw(); void drawLater;
      if (v.pose.screen !== before.screen) { void host.loadMap(p.level, p); return null; }
      const cur = host.getView().pose;
      if (cur.x !== p.x || cur.y !== p.y || cur.facing !== p.facing) { host.getView().setPose(p); return p; }
      return null;
    },
  };
}

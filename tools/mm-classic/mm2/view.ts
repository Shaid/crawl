/**
 * MM2 original mode in the shell: the surface the entry's `viewFactory` returns (see `presenter.ts` for what is drawn and from which files). The 3D view is the
 * game's own view redraw (the port `viewdraw.ts` via `viewPicture`, `view3d.ts`) from the user's .32 pictures; the walker's `MM2View` only when that cannot run; the
 * text screen is painted over it.
 */
import type { Mm2State, Mm2View } from '../../mm2/remake/engine';
import { Mm2Engine, viewPicture, viewPictureLit } from '../../mm2/remake/engine';
import { paintBlits, paintView3d } from './view3d';
import { composeAnmFrame } from '../../mm2/anm';
import { paletteWordsToRGB } from '../../mm2/image32';
import { blitIndexed, W, H } from './painter';
import { Mm2Presenter, loadAssets, fetchRetail, animFrame, VIEW, MONSTER_BOX, monsterBox, type FetchData } from './presenter';
import { frontPicture, TitleAnim } from './front-view';
import { frontKey } from './front-keys';
import type { MmAction } from '../model';
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { createWalkerSurface } from '../../remake/walker-surface';
import { loadMM2View } from '../../walker/games-mm';
import type { GameView } from '../../walker/games';
import type { Pose } from '@seer-project/dungeon';
import { Mm2Sound, Mm2Mixer } from '../../mm2/remake/sound';
import type { StreamHandle } from '../../remake/audio';
import { g as A } from '../../mm2/rules-mem';


/** the presentation the player chose (shared with MM1: remaster/prefs.ts) */
export { wantsRemaster } from '../remaster/prefs';
import { wantsRemaster } from '../remaster/prefs';

/** the shell surface: the original-mode screen on the shell's 320 x 200 canvas, or the remaster (remaster-view.ts) when chosen */
export async function createMm2ClassicView(ctx: ViewContext, fetchData: FetchData = fetchRetail): Promise<ViewSurface> {
  if (wantsRemaster(ctx)) return (await import('./remaster-view')).createMm2RemasterView(ctx, fetchData);
  return (await createMm2OriginalSurface(ctx, fetchData)).surface;
}

/**
 * Optional, additive hooks for a mode that plays on MM2's screen with its own pictures (MM1 on the MM2 engine, docs/mm1-on-mm2/design.md 8 R8 note). Absent =
 * plain MM2, unchanged: the game's view redraw, the MM2 walker as its fallback, the encounter's `.anm`.
 */
export interface Mm2OriginalHooks {
  /** the walker GameView the 3D window falls back to (default: MM2's walker) */
  loadWalker?(level: number, pose: Pose): Promise<GameView>;
  /** the 3D window's picture: 'walker' = the fallback walker, a canvas = drawn scaled into the window (VIEW), null = MM2's own view redraw */
  viewPicture?(st: Mm2State): 'walker' | CanvasImageSource & { width: number; height: number } | null;
  /** the encounter / battle picture: a canvas drawn centred (scaled down to fit) in the game's 96 x 96 box, null = the group's `.anm` */
  encounterPicture?(st: Mm2State, ms: number): CanvasImageSource & { width: number; height: number } | null;
}

/** presentation options a host surface sets (view only). `dimDark`: the remaster's non-canonical 'dim darkness' (remaster/prefs.ts `wantsDimDark`), asked each frame;
 * the original screen never sets it */
export interface Mm2SurfaceOptions { dimDark?: () => boolean }

/** the original-mode surface and its presenter (the remaster draws this surface's canvas and shares its adapter) */
export async function createMm2OriginalSurface(ctx: ViewContext, fetchData: FetchData = fetchRetail, hooks: Mm2OriginalHooks = {}, opts: Mm2SurfaceOptions = {}): Promise<{ surface: ViewSurface; pres: Mm2Presenter }> {
  const assets = await loadAssets(fetchData);
  const pres = new Mm2Presenter(assets);
  const doc = ctx.canvas.ownerDocument;
  const mk = () => { const c = doc.createElement('canvas'); c.width = W; c.height = H; return c; };
  const viewCanvas = mk(), textCanvas = mk(), picCanvas = mk(), boxCanvas = mk();
  const bg = boxCanvas.getContext('2d')!;
  const poseOf = (v: Mm2View) => ({ level: v.pose.screen, x: v.pose.x, y: v.pose.y, facing: (v.pose.facing & 3) as 0 | 1 | 2 | 3 });
  const st0 = ctx.state() as Mm2State;
  const walker = await createWalkerSurface({ ...ctx, canvas: viewCanvas }, poseOf(Mm2Engine.view(st0)), { poseOf, load: hooks.loadWalker ?? ((level, pose) => loadMM2View(ctx.assetBase, level, pose)) });
  const g = ctx.canvas.getContext('2d')!;
  ctx.canvas.width = W; if (ctx.canvas.height < H) ctx.canvas.height = H;
  const tg = textCanvas.getContext('2d')!, pg = picCanvas.getContext('2d')!;
  let t = 0, ctlMs = 0;
  const anim = new TitleAnim();
  // sound (game-rules 23): the game's own routines on a private memory (sound.ts `Mm2Sound`, harness) produce audio.device request streams; the mixer plays them
  // on the shell's audio stream from the computed waveform. No sample data is read: the game has none. Without the shell audio service the view is silent
  const snd = ctx.audio ? new Mm2Sound(assets.raw) : null;
  const mixer = snd ? new Mm2Mixer(snd.waveBytes()) : null;
  let stream: StreamHandle | null = null, onTitle = false;
  const play = (ev: ReturnType<Mm2Sound['sound']>) => {
    if (!mixer || !ev.length) return;
    if (!stream?.active) stream = ctx.audio!.stream(mixer, { tag: 'mm2 sound' });
    mixer.push(ev);
  };
  const sounds = (st: Mm2State, events: readonly unknown[]) => {
    if (!snd) return;
    for (const e of events as { what: string; id?: number; kind?: string }[]) {
      if ((e.what === 'sound' || (e.what === 'event-sound' && e.kind === 'sound')) && typeof e.id === 'number') {
        // CODE+0x6FB8 reads the two switches itself (A4-31152 sounds, A4-31151 the step sound); the engine's memory holds them
        play(snd.sound(e.id & 0xffff, { sounds: st.mem.r8(A(-31152)), step: st.mem.r8(A(-31151)) }));
      }
    }
    // the title tune (OVL+0x2AC0 mode 0, harness) as the title opens; leaving the title cuts it
    const title = st.mode === 'front' && Mm2Engine.view(st).front?.screen === 'title';
    if (title && !onTitle) play(snd.tune());
    else if (!title && onTitle) mixer!.cut();
    onTitle = title;
  };
  // a key stops a sound at its next note in the game (the routines poll the keyboard before each note); the remake cuts at once (hyp)
  const hush = () => { if (mixer?.busy) mixer.cut(); };
  const send = (a: MmAction | null) => {
    if (!a) return false;
    const st = ctx.state() as Mm2State;
    const cmd = pres.apply(st, a.id);
    if (cmd) ctx.command(cmd);
    return true;
  };
  // debug / audit access (as MM1's `__mm1Shell`, Black Crypt's `__bcShell`): the live engine state, its view, the presenter and the shell's command queue
  (globalThis as unknown as { __mm2Shell?: unknown }).__mm2Shell = { state: () => ctx.state() as Mm2State, view: () => Mm2Engine.view(ctx.state() as Mm2State), presenter: pres, command: ctx.command };
  const surface: ViewSurface = {
    render(view, frame) {
      const st = ctx.state() as Mm2State;
      t += frame.dtMs;
      sounds(st, frame.events);
      if (pres.update(st)) tg.putImageData(new ImageData(pres.text, W, H), 0, 0);
      g.fillStyle = '#000'; g.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      if (st.mode === 'front') {
        // the front end: the text screen, then the picture layer (the title, or the creation band the game blits after clearing it)
        g.drawImage(textCanvas, 0, 0);
        const buf = frontPicture(pres, st, anim, frame.dtMs);
        if (buf) { pg.putImageData(new ImageData(buf, W, H), 0, 0); g.drawImage(picCanvas, 0, 0); }
        return;
      }
      if (st.mode === 'control') {
        // the control room (game-rules 22.1): the endgame.32 picture (clip 0) under the text screen, the closing animation's clips (1..11, drawn into the closing
        // window) over it; the last clip of each place; hyp: the picture's own palette and these layers (mm-ui-layout-capture).
        // The timed prompt's clock: one poll of the input port per 75 ms of real time (hyp pace), sent every half second
        const eg = pres.image('endgame.32');
        const clips = (top: boolean) => {
          if (!eg || !pres.blits.length) return;
          const buf = new Uint8ClampedArray(W * H * 4), pal = paletteWordsToRGB(eg.paletteWords);
          const last = new Map<string, [number, number, number]>();
          for (const b of pres.blits) last.set(`${b[1]},${b[2]}`, b);
          for (const [c, x, y] of last.values()) { const f = eg.frames[c]; if (f && (c > 0) === top) blitIndexed(buf, f, pal, x, y + 8); }
          pg.putImageData(new ImageData(buf, W, H), 0, 0); g.drawImage(picCanvas, 0, 0);
        };
        clips(false); g.drawImage(textCanvas, 0, 0); clips(true);
        const cv = Mm2Engine.view(st).control;
        if (cv && cv.phase !== 'word') { ctlMs += frame.dtMs; if (ctlMs >= 500) { const polls = Math.floor(ctlMs / 75); ctlMs -= polls * 75; ctx.command({ kind: 'ctlWait', polls }); } }
        return;
      }
      ctlMs = 0;
      const pic = pres.picture(st);
      // the screen palette (game-rules 26.4): the last image the map loader loaded, with an encounter picture's colours 0-17
      const spal = pres.screenPalette(st);
      // the game's own view redraw (CODE+0x53A0 as the port, game-rules 25.4) from the user's .32 pictures; the walker only when it cannot run
      const drawView = () => {
        const own = hooks.viewPicture?.(st) ?? null;
        if (own && own !== 'walker') {
          g.save(); g.imageSmoothingEnabled = false; g.fillStyle = '#000'; g.fillRect(VIEW.x, VIEW.y, VIEW.w, VIEW.h);
          const s = Math.min(VIEW.w / own.width, VIEW.h / own.height), w = own.width * s, h = own.height * s;
          g.drawImage(own, VIEW.x + (VIEW.w - w) / 2, VIEW.y + (VIEW.h - h) / 2, w, h); g.restore();
          return;
        }
        const v3 = own === 'walker' ? null : viewPicture(st);
        if (v3) {
          // the clips, and on a dark square the routine's own cells (pen 0 and the word); the remaster's dim darkness draws the lit view at 5% under the word
          const buf = new Uint8ClampedArray(W * H * 4);
          paintView3d(buf, v3, n => pres.image(n), assets.font, spal, assets.pal, v3.dark && opts.dimDark?.() ? viewPictureLit(st) : null);
          pg.putImageData(new ImageData(buf, W, H), 0, 0); g.drawImage(picCanvas, 0, 0);
        }
        else { walker.render(view, frame); g.drawImage(viewCanvas, VIEW.srcX, VIEW.srcY, VIEW.w, VIEW.h, VIEW.x, VIEW.y, VIEW.w, VIEW.h); }
      };
      if (pic === 'view') drawView();
      else if (typeof pic === 'object') {
        // an encounter's picture (game-rules 26.3, code): over the view, in a 96 x 96 box the game composes at (64, 40) of the view's page and copies to (64, 40)
        // at the prompt or to (16, 20) in battle; the rest of the view window in battle keeps the view (hyp)
        drawView();
        const own = hooks.encounterPicture?.(st, t) ?? null;
        const a = own ? null : pres.anm(pic.picture);
        if (own) {
          const S = MONSTER_BOX.size, box = monsterBox(st.mode === 'battle'), s = Math.min(1, S / own.width, S / own.height), w = Math.round(own.width * s), h = Math.round(own.height * s);
          g.save(); g.imageSmoothingEnabled = false; g.fillStyle = '#000'; g.fillRect(box.x, box.y, S, S);
          g.drawImage(own, box.x + Math.floor((S - w) / 2), box.y + Math.floor((S - h) / 2), w, h); g.restore();
        } else if (a) {
          const f = animFrame(a, t);
          const img = composeAnmFrame(a, f, a.image.frames[0].width, a.image.frames[0].height);
          const S = MONSTER_BOX.size, src = MONSTER_BOX.src, box = monsterBox(st.mode === 'battle');
          const buf = new Uint8ClampedArray(W * H * 4);
          blitIndexed(buf, img, spal ?? paletteWordsToRGB(a.image.paletteWords), src.x + MONSTER_BOX.inset.x, src.y + MONSTER_BOX.inset.y, { x0: src.x, y0: src.y, x1: src.x + S - 1, y1: src.y + S - 1 });
          pg.putImageData(new ImageData(buf, W, H), 0, 0);
          // the view behind the box goes with it (through a copy: the two rectangles overlap)
          if (box.x !== src.x || box.y !== src.y) { bg.clearRect(0, 0, S, S); bg.drawImage(ctx.canvas, src.x, src.y, S, S, 0, 0, S, S); g.drawImage(boxCanvas, 0, 0, S, S, box.x, box.y, S, S); }
          g.drawImage(picCanvas, src.x, src.y, S, S, box.x, box.y, S, S);
        }
      }
      g.drawImage(textCanvas, 0, 0);
      // a command routine's own clip blits over its screen (M: the auto-map's tiles, game-rules 25.5; hyp: drawn over the text layer)
      const cb = st.mode === 'command' ? Mm2Engine.view(st).command?.blits : undefined;
      if (cb?.length) { const buf = new Uint8ClampedArray(W * H * 4); paintBlits(buf, cb, n => pres.image(n), { x0: 0, y0: 0, x1: W - 1, y1: H - 1 }); pg.putImageData(new ImageData(buf, W, H), 0, 0); g.drawImage(picCanvas, 0, 0); }
    },
    key(e) {
      if (e.type === 'down' && !e.repeat) hush();
      if (e.type === 'down' && (ctx.state() as Mm2State).mode === 'front' && Mm2Engine.view(ctx.state() as Mm2State).front?.screen !== 'title') {
        // a front-end screen reads raw keys (CODE+0x22586): every key goes to it as typed, Ctrl-letters included (the roster's add / remove, the viewer's delete / rename)
        const k = frontKey(e.code, { ctrl: !!e.ctrl, shift: !!e.shift }, e.key);
        if (k === null || e.meta || e.alt) return false;
        if (!e.repeat) ctx.command({ kind: 'feKey', key: k });
        return true;
      }
      if (e.type !== 'down' || e.ctrl || e.meta || e.alt) return false;
      const a = pres.keyAction(ctx.state() as Mm2State, e.code);
      if (!a) return false;
      if (!e.repeat || a.id.startsWith('move.') || a.id.startsWith('turn.')) send(a);
      return true;
    },
    // left clicks pick the drawn hotspots; on the title either button works the menu strip (the Amiga's is on the right button)
    pointer(e) { if (e.type === 'down') hush(); if (e.type === 'down' && (e.button === 'left' || (e.button === 'right' && (ctx.state() as Mm2State).mode === 'front'))) send(pres.clickAction(ctx.state() as Mm2State, e.x, e.y)); },
    pick(x, y) { return pres.pick(x, y); },
    dispose() { stream?.stop(); walker.dispose(); },
  };
  return { surface, pres };
}


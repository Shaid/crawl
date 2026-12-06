/**
 * MM1 on the MM2 engine, dev view (round R1): MM1's own walker picture (the EGA wall sets decoded from the user's WALLPIX.DTA, `?game=mm1` in the walker)
 * driven from the MM2 engine's pose; the screen numbers are MM1's, so the walker's MM1 map is the same geometry. Imported lazily by the entry's `viewFactory`.
 * R4: a new game goes through MM2's own front end (title, creation, roster screen: the user's choice for this mode); while the engine is in its 'front'
 * mode the view hands the picture and the input to MM2's original-mode surface (tools/mm-classic/mm2/view.ts), which draws the front end from the user's
 * MM2 files. Back in play the MM1 walker picture returns.
 *
 * R6 (art, design 6): every picture goes through the reviewed-row gate of tables/art.ts (art.ts `gate`; user decision 4):
 * - the view: an area row reviewed with an MM2 pick draws MM2's own view redraw of the square (`viewPicture` on the built world, the `.32` clips with the
 *   picked indoor family substituted, art.ts `familyFile`); otherwise MM1's EGA walker view;
 * - the encounter / battle picture (new in R6): the group's first monster's MM1 picture row; reviewed with an MM2 pick = that `NN.anm`, animated; otherwise
 *   MM1's EGA picture as the game's own `monstpix` draws it (art-pictures.ts). The monster record's byte 0x15 (MM2's slot picture, R4) is never drawn.
 * Pictures are read from the user's files over the dev server (`/data/...`) and kept in memory only; while one loads, the EGA path shows.
 * R5e: F7 at the front end cycles the HP-per-level setting (hp-option.ts; the entry's `m1m2hp` command), kept in the title store and applied to each new game.
 */
import { Mm2Engine, viewPicture, type Mm2State, type Mm2View } from '../mm2/remake/engine';
import { m1m2ModalKey } from './keys';
import { loadMM1View } from '../walker/games-mm';
import { createWalkerSurface } from '../remake/walker-surface';
import type { ViewContext, ViewSurface } from '../remake/registry';
import { decodeImage32, type Image32File } from '../mm2/image32';
import type { AnmParsed } from '../mm2/anm';
import { paintBlits } from '../mm-classic/mm2/view3d';
import { animFrame } from '../mm-classic/mm2/presenter';
import { ART_ROWS } from './tables/art';
import { areaArt, monsterArt, reviewedCount, AREA_OVERLAND, type ArtRow } from './art';
import { egaMonsterPicture, anmPicture, anmFromBytes, mm2ViewPicture, type Rgba } from './art-pictures';
import { MM1_PREFIXES, MM2_PREFIXES, type M1m2World } from './world';
import { HP_SETTINGS, parseHpSetting, hpSettingOf, type HpSetting } from './hp-option';

const ROWS = ART_ROWS as readonly ArtRow[];

/** a file of the user's over the dev server, under the entry's data directories ('' and 'mm1-on-mm2') and each title's prefixes */
function fetcher(prefixes: readonly string[]) {
  const cache = new Map<string, Promise<Uint8Array | null>>();
  return (name: string): Promise<Uint8Array | null> => {
    let p = cache.get(name);
    if (!p) {
      p = (async () => {
        for (const dir of ['/data/', '/data/mm1-on-mm2/']) for (const pre of prefixes) {
          try { const r = await fetch(dir + pre + name); if (r.ok) return new Uint8Array(await r.arrayBuffer()); } catch { /* next */ }
        }
        return null;
      })();
      cache.set(name, p);
    }
    return p;
  };
}

/** a lazily loaded value: null while loading or when missing */
function lazy<K, V>(load: (k: K) => Promise<V | null>) {
  const m = new Map<K, V | null | 'loading'>();
  return (k: K): V | null => {
    const v = m.get(k);
    if (v === undefined) { m.set(k, 'loading'); load(k).then(x => m.set(k, x), () => m.set(k, null)); return null; }
    return v === 'loading' ? null : v;
  };
}

function toCanvas(p: Rgba): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = p.w; c.height = p.h;
  c.getContext('2d')!.putImageData(new ImageData(p.data, p.w, p.h), 0, 0);
  return c;
}

export async function createM1m2View(ctx: ViewContext): Promise<ViewSurface> {
  const poseOf = (v: Mm2View) => ({ level: v.pose.screen, x: v.pose.x, y: v.pose.y, facing: v.pose.facing as 0 | 1 | 2 | 3 });
  const surface = await createWalkerSurface(ctx, poseOf(Mm2Engine.view(ctx.state() as Mm2State)), { poseOf, load: (level, pose) => loadMM1View(ctx.assetBase, level, pose) });
  surface.key = e => {
    if (e.type !== 'down' || e.ctrl || e.meta || e.alt) return false;
    const c = m1m2ModalKey(e.code, Mm2Engine.view(ctx.state() as Mm2State));
    if (!c) return false;
    if (!e.repeat) ctx.command(c);
    return true;
  };
  // R7 (play audit): state hooks for headless checks, as MM2's `__mm2Shell` / MM1's `__mm1Shell` (view only; the command goes through the shell)
  (globalThis as unknown as { __m1m2Shell?: unknown }).__m1m2Shell = { state: () => ctx.state() as Mm2State, view: () => Mm2Engine.view(ctx.state() as Mm2State), command: ctx.command };
  const rc = reviewedCount(ROWS);
  ctx.setStatus(`MM1 on the MM2 engine (non-canonical, dev): MM2 rules; MM2 art: ${rc.mm2} of ${rc.total} picture rows reviewed for MM2 (the rest MM1 EGA)`);
  let front: ViewSurface | null = null, pending: Promise<unknown> | null = null;
  const inFront = () => (ctx.state() as Mm2State).mode === 'front';
  const frontSurface = () => {
    if (!front && !pending) pending = import('../mm-classic/mm2/view').then(async m => { front = (await m.createMm2OriginalSurface(ctx)).surface; });
    return front;
  };
  const walker = { render: surface.render.bind(surface), key: surface.key, pointer: surface.pointer?.bind(surface), dispose: surface.dispose.bind(surface) };

  // ---- R5e: the HP-per-level setting (hp-option.ts), chosen at the front end: `?m1m2hp=` or F7 there, kept in the title store for later new games ----
  const q = parseHpSetting(typeof location !== 'undefined' ? new URLSearchParams(location.search).get('m1m2hp') : null);
  if (q !== null) ctx.store?.set('m1m2hp', HP_SETTINGS[q].id);
  const stored = (): HpSetting => parseHpSetting(ctx.store?.get('m1m2hp')) ?? 0;
  const hpNow = () => hpSettingOf((ctx.state() as Mm2State).ext);
  const hpStatus = (v: HpSetting) => ctx.setStatus(`HP per level: ${HP_SETTINGS[v].label}${inFront() ? ' (F7 at the title changes it for this new game)' : ''}`);
  if (inFront() && hpNow() !== stored()) ctx.command({ kind: 'm1m2hp', setting: stored() });
  const hpKey = (e: Parameters<NonNullable<ViewSurface['key']>>[0]): boolean => {
    if (e.code !== 'F7' || e.type !== 'down' || e.repeat) return false;
    if (!inFront()) { hpStatus(hpNow()); return true; }
    const v = ((hpNow() + 1) % HP_SETTINGS.length) as HpSetting;
    ctx.store?.set('m1m2hp', HP_SETTINGS[v].id);
    ctx.command({ kind: 'm1m2hp', setting: v });
    hpStatus(v);
    return true;
  };

  // ---- R6: the pictures behind the gate ----
  const mm1 = fetcher(MM1_PREFIXES), mm2 = fetcher(MM2_PREFIXES);
  const g = ctx.canvas.getContext('2d')!;
  const pics = lazy<string, Image32File>(async f => { const b = await mm2(f); return b ? decodeImage32(b) : null; });
  const anms = lazy<number, AnmParsed>(async p => { const b = await mm2(`${String(p).padStart(2, '0')}.anm`); return b ? anmFromBytes(b) : null; });
  const dta = lazy<string, Uint8Array>(n => mm1(n));
  const egaPics = new Map<number, HTMLCanvasElement | null>();
  const egaPicture = (exe: Uint8Array, img: number): HTMLCanvasElement | null => {
    if (egaPics.has(img)) return egaPics.get(img)!;
    const monpix = dta('MONPIX.DTA'), wallpix = dta('WALLPIX.DTA');
    if (!monpix || !wallpix) return null;
    let c: HTMLCanvasElement | null = null;
    try { c = toCanvas(egaMonsterPicture(exe, monpix, wallpix, img)); } catch (e) { ctx.setStatus(`art: MM1 picture ${img}: ${(e as Error).message}`); }
    egaPics.set(img, c);
    return c;
  };
  const anmFrames = new Map<string, HTMLCanvasElement>();
  const mm2Picture = (p: number, ms: number): HTMLCanvasElement | null => {
    const a = anms(p); if (!a) return null;
    const k = animFrame(a, ms), key = `${p}/${k}`;
    let c = anmFrames.get(key);
    if (!c) { c = toCanvas(anmPicture(a, k)); anmFrames.set(key, c); }
    return c;
  };
  /** the MM2 view of the square with the picked family, or false when it cannot be drawn yet (the walker draws instead) */
  const views = new WeakMap<object, Map<number, HTMLCanvasElement>>();
  const mm2View = (st: Mm2State, family: number): boolean => {
    const v3 = viewPicture(st);
    if (!v3) return false;
    let byFam = views.get(v3);
    if (!byFam) { byFam = new Map(); views.set(v3, byFam); }
    let c = byFam.get(family);
    if (!c) {
      let missing = false;
      const p = mm2ViewPicture(v3.blits, family === AREA_OVERLAND ? 0 : family, f => { const im = pics(f); if (!im) missing = true; return im; }, (buf, b, im) => { paintBlits(buf, b, im); });
      if (missing) return false;
      c = toCanvas(p); byFam.set(family, c);
    }
    const p = { w: c.width, h: c.height }, s = Math.min(ctx.canvas.width / p.w, ctx.canvas.height / p.h);
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = false; g.fillStyle = '#000'; g.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    g.drawImage(c, (ctx.canvas.width - p.w * s) / 2, (ctx.canvas.height - p.h * s) / 2, p.w * s, p.h * s); g.restore();
    return true;
  };
  const encounterPicture = (st: Mm2State, v: Mm2View) => {
    const id = v.mode === 'prompt' ? v.prompt?.monsters[0]?.id : v.mode === 'battle' ? v.battle?.monsters[0]?.id : undefined;
    if (id === undefined) return;
    const w = st.world as M1m2World, ma = w.mm1 ? monsterArt(ROWS, w.mm1.exe, id) : null;
    if (!ma) return;
    const c = (ma.choice.src === 'mm2' ? mm2Picture(ma.choice.value, performance.now()) : null) ?? egaPicture(w.mm1.exe, ma.img);
    if (!c) return;
    const x = Math.round((ctx.canvas.width - c.width) / 2), y = Math.max(4, Math.round((ctx.canvas.height - c.height) / 2) - 20);
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#000'; g.fillRect(x - 2, y - 2, c.width + 4, c.height + 4);
    g.strokeStyle = '#aaa'; g.strokeRect(x - 2.5, y - 2.5, c.width + 5, c.height + 5); g.drawImage(c, x, y); g.restore();
  };

  return {
    render(v, frame) {
      if (inFront()) { frontSurface()?.render(v, frame); return; }
      const st = ctx.state() as Mm2State, mv = v as Mm2View;
      const area = areaArt(ROWS, mv.pose.screen);
      if (!(area.src === 'mm2' && mm2View(st, area.value))) walker.render(v, frame);
      encounterPicture(st, mv);
    },
    key(e) { if (hpKey(e)) return true; return inFront() ? (frontSurface()?.key?.(e) ?? false) : walker.key!(e); },
    pointer(e) { if (inFront()) frontSurface()?.pointer?.(e); else walker.pointer?.(e); },
    dispose() { walker.dispose(); front?.dispose(); },
  };
}
